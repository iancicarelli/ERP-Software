import { Readable } from 'node:stream';

import { NotFoundException } from '@nestjs/common';

import type { AuthenticatedUser } from '../auth/auth.types';
import { ColumnaCsv, csvComoStream, lotesOrdenados } from './bulk';
import { FilterEngine } from './filters/filter-engine';
import { FilterMap, RawQuery } from './filters/filter-map.types';
import { paginated, PaginatedPayload, PaginationParams } from './pagination/pagination';

type Where = Record<string, unknown>;
type Fila = Record<string, unknown>;

/** Lo que se usa de un modelo de Prisma (`prisma.pedido`, `prisma.cliente`…). */
interface Modelo {
  count(args: { where: Where }): Promise<number>;
  findMany(args: object): Promise<unknown[]>;
  findFirst(args: object): Promise<unknown>;
}

interface Definicion<T> {
  modelo: unknown;
  filtros: FilterMap;
  include?: object;
  orden: object[];
  /** Recibe a quien pregunta: hay columnas que no todos los roles ven. */
  serializar: (fila: T, usuario: AuthenticatedUser) => Fila;
  /** Lo que se calcula para la página completa, con una sola consulta. */
  completar?: (filas: Fila[]) => Promise<Fila[]>;
  /** Sumas del pie de la tabla. */
  totales?: (where: Where, usuario: AuthenticatedUser) => Promise<Record<string, number>>;
}

/**
 * Listar, "seleccionar todo", ver uno y exportar, con los mismos filtros en los
 * cuatro. `alcance` es lo que el rol puede ver (un repartidor, solo lo suyo) y se
 * suma siempre: con un id ajeno se responde 404, igual que si no existiera.
 */
export class Listado<T extends { id: number }> {
  private readonly engine: FilterEngine;
  private readonly modelo: Modelo;

  constructor(private readonly def: Definicion<T>) {
    this.engine = new FilterEngine(def.filtros);
    this.modelo = def.modelo as Modelo;
  }

  private where(query: RawQuery, alcance: Where): Where {
    return { AND: [this.engine.build(query).where, alcance] };
  }

  async pagina(
    query: RawQuery,
    { skip, take }: PaginationParams,
    usuario: AuthenticatedUser,
    alcance: Where = {},
  ): Promise<PaginatedPayload<Fila>> {
    const where = this.where(query, alcance);
    const { include, orden } = this.def;

    const [count, filas, totales] = await Promise.all([
      this.modelo.count({ where }),
      this.modelo.findMany({ where, include, orderBy: orden, skip, take }) as Promise<T[]>,
      this.def.totales?.(where, usuario),
    ]);

    const serializadas = filas.map((fila) => this.def.serializar(fila, usuario));
    return paginated(count, (await this.def.completar?.(serializadas)) ?? serializadas, totales);
  }

  async ids(query: RawQuery, alcance: Where = {}): Promise<{ ids: number[] }> {
    const filas = (await this.modelo.findMany({
      where: this.where(query, alcance),
      select: { id: true },
      orderBy: this.def.orden,
    })) as { id: number }[];
    return { ids: filas.map(({ id }) => id) };
  }

  async uno(id: number, usuario: AuthenticatedUser, alcance: Where = {}): Promise<Fila> {
    const fila = (await this.modelo.findFirst({
      where: { AND: [{ id }, alcance] },
      include: this.def.include,
    })) as T | null;
    if (!fila) throw new NotFoundException('No encontrado.');

    const serializada = this.def.serializar(fila, usuario);
    return (await this.def.completar?.([serializada]))?.[0] ?? serializada;
  }

  /** Exporta lo seleccionado, en el orden de la pantalla. */
  csv(
    ids: number[],
    columnas: ColumnaCsv<Fila>[],
    usuario: AuthenticatedUser,
    alcance: Where = {},
  ): Readable {
    return csvComoStream(
      columnas,
      lotesOrdenados(
        async () => {
          const filas = (await this.modelo.findMany({
            where: { AND: [{ id: { in: ids } }, alcance] },
            select: { id: true },
            orderBy: this.def.orden,
          })) as { id: number }[];
          return filas.map(({ id }) => id);
        },
        async (lote) => {
          const filas = (await this.modelo.findMany({
            where: { id: { in: lote } },
            include: this.def.include,
            orderBy: this.def.orden,
          })) as T[];
          const serializadas = filas.map((fila) => this.def.serializar(fila, usuario));
          return (await this.def.completar?.(serializadas)) ?? serializadas;
        },
      ),
    );
  }
}

/** Columna del CSV que copia una clave de la fila ya serializada. */
export function columna(encabezado: string, clave: string): ColumnaCsv<Fila> {
  return { encabezado, valor: (fila) => fila[clave] as string | number | boolean | null };
}
