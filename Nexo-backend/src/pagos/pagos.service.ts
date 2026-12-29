import { Readable } from 'node:stream';

import { Injectable } from '@nestjs/common';

import {
  clienteIdDeRut,
  csvComoStream,
  fecha,
  fechaOpcional,
  FilterEngine,
  ImportPagoDto,
  lotesOrdenados,
  mapaDeClientesPorRut,
  PaginationParams,
  porClaveNatural,
  RawQuery,
  ResultadoImport,
  texto,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { COLUMNAS_CSV_PAGOS } from './pagos.csv';
import { PAGO_FILTERS } from './pagos.filters';
import { PAGO_INCLUDE, serializarPago } from './pagos.serializer';

/**
 * ============================================================================
 * Pagos — Fase 8
 * ----------------------------------------------------------------------------
 * **Solo lectura, por decisión (D10).** No hay POST ni PUT y no es un recorte
 * de alcance: el frontend no tiene pantalla de alta ni de edición de pagos
 * —`states/payments/` son un table state y un actions state, nada más—, así
 * que un endpoint de escritura no tendría quién lo llame.
 *
 * De dónde salen los pagos en producción sigue abierto (R3), pero **ya no
 * bloquea**: como el formato del proveedor no se conoce, se definió uno propio
 * y `POST /api/pagos/import/` lo consume (`common/import/import.dto.ts` y
 * `docs/tecnica/formato-ingesta.md`). Conectar el sistema externo pasa a ser escribir un
 * traductor a ese formato, no diseñar la ingesta entera.
 *
 * Sigue sin haber alta ni edición **por pantalla**: importar no es lo mismo que
 * dar de alta a mano, y el frontend sigue sin tener formulario de pago.
 * ============================================================================
 */
@Injectable()
export class PagosService {
  private readonly engine = new FilterEngine(PAGO_FILTERS);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * `POST /api/pagos/import/` — ingesta idempotente (D10).
   *
   * Reimportar el mismo archivo **actualiza** las filas en vez de duplicarlas:
   * la clave natural es `(document_type, folio_number)` y el upsert va contra
   * el índice único que agregó la migración `ingesta_claves_naturales`. Eso es
   * lo que permite reintentar una ingesta que se cortó por la mitad sin tener
   * que averiguar hasta dónde había llegado.
   *
   * Todo el lote va en **una** transacción: media ingesta aplicada es peor que
   * ninguna, porque nadie sabría desde qué fila retomar.
   */
  async importar(recibidos: ImportPagoDto[]): Promise<ResultadoImport> {
    const items = porClaveNatural(recibidos, claveDePago);

    // Una sola query para todos los RUT del lote — ver `common/rut.ts`.
    const porRut = await mapaDeClientesPorRut(
      (ruts) =>
        this.prisma.cliente.findMany({
          where: { rut: { in: ruts } },
          select: { id: true, rut: true },
        }),
      items.map((item) => item.cliente_rut),
    );

    // Las claves que YA existen, en una query: con eso se sabe cuántas se
    // crearon y cuántas se actualizaron sin preguntarle fila por fila a la base
    // ni confiar en el resultado del upsert, que no lo distingue.
    const existentes = await this.prisma.pago.findMany({
      where: {
        OR: items.map(({ document_type, folio_number }) => ({
          document_type,
          folio_number,
        })),
      },
      select: { document_type: true, folio_number: true, cliente_id: true },
    });
    const clienteActual = new Map(
      existentes.map((fila) => [claveDePago(fila), fila.cliente_id]),
    );

    let sinCliente = 0;

    await this.prisma.$transaction(
      items.map((item) => {
        // Un cliente ya asignado no se toca: pudo ponerlo una persona, y el
        // archivo no sabe más que ella.
        const cliente_id =
          clienteActual.get(claveDePago(item)) ??
          clienteIdDeRut(porRut, item.cliente_rut);
        if (cliente_id === null) sinCliente += 1;

        const datos = {
          cliente_id,
          cliente_rut: texto(item.cliente_rut),
          date: fecha(item.date),
          credit: item.credit,
          entry_date: fechaOpcional(item.entry_date),
          entry_user: texto(item.entry_user),
          expiration_date: fechaOpcional(item.expiration_date),
          voucher_rut: texto(item.voucher_rut),
          voucher_type: texto(item.voucher_type),
          voucher_number: item.voucher_number ?? null,
          fiscal_year: item.fiscal_year ?? null,
        };

        return this.prisma.pago.upsert({
          where: {
            document_type_folio_number: {
              document_type: item.document_type,
              folio_number: item.folio_number,
            },
          },
          create: {
            document_type: item.document_type,
            folio_number: item.folio_number,
            ...datos,
          },
          // La clave natural no se toca en el update: es por lo que se encontró
          // la fila.
          update: datos,
        });
      }),
    );

    const actualizados = items.filter((item) =>
      clienteActual.has(claveDePago(item)),
    ).length;

    return {
      // `recibidos` cuenta lo que mandó el cliente, antes de deduplicar: si el
      // archivo traía la misma clave dos veces, el número no cierra con
      // creados + actualizados y eso es exactamente la señal que se quiere ver.
      recibidos: recibidos.length,
      creados: items.length - actualizados,
      actualizados,
      sin_cliente: sinCliente,
    };
  }

  /**
   * Listado paginado. El `orderBy` no es cosmético: sin un orden total,
   * Postgres puede devolver las filas en cualquier orden entre dos consultas y
   * la paginación repetiría u omitiría pagos al cambiar de página.
   *
   * Se ordena por `date desc` —lo último cobrado primero, que es lo que uno
   * quiere ver al abrir la pantalla— con `id desc` de desempate, porque `date`
   * no es única: un día con veinte pagos no define un orden por sí solo.
   */
  async listar(
    query: RawQuery,
    { skip, take }: PaginationParams,
  ): Promise<[number, Record<string, unknown>[]]> {
    const { where } = this.engine.build(query);

    const [count, filas] = await this.prisma.$transaction([
      this.prisma.pago.count({ where }),
      this.prisma.pago.findMany({
        where,
        include: PAGO_INCLUDE,
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
    ]);

    return [count, filas.map(serializarPago)];
  }

  /**
   * `GET /api/pagos/all-ids/` — el MISMO `where` que el listado (§3.8). Si
   * divergieran, "seleccionar todo" marcaría pagos que el usuario no está
   * viendo y la suma de la Fase 9 saldría mal sin que nadie lo note.
   *
   * ⚠️ Sigue sin tope propio: con la tabla llena devuelve decenas de miles de
   * ids. Lo que cierra R7 es el otro extremo — `MAX_SELECCION` en
   * `common/bulk/bulk-action.dto.ts` rechaza la selección al ejecutar la
   * acción, que es donde el volumen se vuelve caro (Fase 9). Acá el costo es
   * un `SELECT id`, y ponerle tope significaría mentirle al frontend sobre
   * cuántas filas matchean.
   */
  async todosLosIds(query: RawQuery): Promise<number[]> {
    const { where } = this.engine.build(query);

    const filas = await this.prisma.pago.findMany({
      where,
      select: { id: true },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
    });

    return filas.map((fila) => fila.id);
  }

  /**
   * `sumar_pagos` — ROADMAP §3.9. Una agregación, sin traer filas.
   *
   * `elementos_seleccionados` sale del COUNT y no de `ids.length`: informa lo
   * que realmente se sumó. Misma decisión que en clientes.
   */
  async sumar(ids: number[]): Promise<Record<string, unknown>> {
    const resumen = await this.prisma.pago.aggregate({
      where: { id: { in: ids } },
      _sum: { credit: true },
      _count: { _all: true },
    });

    const elementos_seleccionados = resumen._count._all;

    return {
      // `_sum` es `null` si no matcheó nada; `PaymentActionsState.result_suma`
      // es un entero pelado y un null lo dejaría en 0 igual, pero sin avisar.
      suma: resumen._sum.credit ?? 0,
      elementos_seleccionados,
      message: `Se sumaron ${elementos_seleccionados} pago(s).`,
    };
  }

  /**
   * `exportar_pagos_csv`. El `orderBy` es el del listado (`date desc, id
   * desc`), así que el archivo sale en el mismo orden que la pantalla.
   */
  exportarCsv(ids: number[]): Readable {
    const orden = [{ date: 'desc' as const }, { id: 'desc' as const }];

    return csvComoStream(
      COLUMNAS_CSV_PAGOS,
      lotesOrdenados(
        async () => {
          const filas = await this.prisma.pago.findMany({
            where: { id: { in: ids } },
            select: { id: true },
            orderBy: orden,
          });
          return filas.map((fila) => fila.id);
        },
        (lote) =>
          this.prisma.pago.findMany({
            where: { id: { in: lote } },
            include: PAGO_INCLUDE,
            orderBy: orden,
          }),
      ),
    );
  }
}

/**
 * `(document_type, folio_number)` como una sola string comparable.
 *
 * El separador es `\u0000` y no un guion o un `|` porque es el único carácter
 * que no puede aparecer en un `VarChar` de Postgres: con cualquier otro,
 * `("BOLETA-A", "1")` y `("BOLETA", "A-1")` colisionarían.
 */
function claveDePago(pago: {
  document_type: string | null;
  folio_number: string | null;
}): string {
  return `${pago.document_type}\u0000${pago.folio_number}`;
}
