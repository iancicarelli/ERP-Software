import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { borrarOExplicar, Listado, traducirErrorDePrisma, vacioANull } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { DireccionWriteDto } from './dto/direccion.dto';

const INCLUDE = {
  cliente: { select: { nombre: true, rut: true } },
  sector: { include: { zona: true } },
} satisfies Prisma.DireccionInclude;
type Fila = Prisma.DireccionGetPayload<{ include: typeof INCLUDE }>;

@Injectable()
export class DireccionesService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.direccion,
      filtros: {
        cliente_id: { type: 'exact', field: 'cliente_id', cast: 'int' },
        activo: { type: 'boolean', field: 'activo' },
      },
      include: INCLUDE,
      orden: [{ principal: 'desc' }, { id: 'asc' }],
      serializar: (d) => ({
        id: d.id,
        cliente: d.cliente_id,
        cliente_str: d.cliente.nombre,
        cliente_rut: d.cliente.rut,
        direccion: d.direccion,
        sucursal: d.sucursal,
        coordenadas: d.coordenadas,
        activo: d.activo,
        principal: d.principal,
        sector: d.sector_id,
        sector_str: d.sector?.sector ?? null,
        sector_zona: d.sector?.zona.zona ?? null,
      }),
    });
  }

  async crear(dto: DireccionWriteDto): Promise<number> {
    return this.guardar(async (tx) => {
      // La primera dirección de un cliente es su principal.
      const primera = (await tx.direccion.count({ where: { cliente_id: dto.cliente } })) === 0;
      const principal = primera || dto.principal === true;
      if (principal) await this.quitarPrincipal(tx, dto.cliente);
      const { id } = await tx.direccion.create({ data: { ...aDatos(dto), principal } });
      return id;
    });
  }

  async actualizar(id: number, dto: DireccionWriteDto): Promise<number> {
    return this.guardar(async (tx) => {
      const actual = await tx.direccion.findUnique({ where: { id } });
      if (!actual) throw new NotFoundException('No encontrado.');
      if (actual.cliente_id !== dto.cliente && (await tx.pedido.count({ where: { direccion_id: id } }))) {
        throw new BadRequestException({
          cliente: ['No se puede cambiar el cliente: la dirección tiene pedidos.'],
        });
      }
      if (actual.cliente_id === dto.cliente) {
        if (dto.principal) await this.quitarPrincipal(tx, dto.cliente, id);
        await tx.direccion.update({ where: { id }, data: aDatos(dto) });
        return id;
      }
      // Donde llega manda la principal que ya haya; donde se va, otra toma su lugar.
      const alla = await tx.direccion.findMany({ where: { cliente_id: dto.cliente }, select: { principal: true } });
      const principal =
        alla.length === 0 || (!alla.some((d) => d.principal) && (dto.principal ?? actual.principal));
      await tx.direccion.update({ where: { id }, data: { ...aDatos(dto), principal } });
      if (actual.principal) await this.nombrarPrincipal(tx, actual.cliente_id);
      return id;
    });
  }

  async eliminar(id: number): Promise<void> {
    if (!(await this.prisma.direccion.count({ where: { id } }))) {
      throw new NotFoundException('No encontrado.');
    }
    await borrarOExplicar(
      this.prisma.direccion.delete({ where: { id } }),
      'No se puede eliminar: la dirección tiene pedidos. Puedes desactivarla.',
    );
  }

  /** El índice único parcial no admite dos ni un instante: primero se quita. */
  private quitarPrincipal(tx: Prisma.TransactionClient, cliente_id: number, salvo?: number) {
    return tx.direccion.updateMany({
      where: { cliente_id, principal: true, ...(salvo && { id: { not: salvo } }) },
      data: { principal: false },
    });
  }

  /** Primero una que se use; entre iguales, la más antigua. */
  private async nombrarPrincipal(tx: Prisma.TransactionClient, cliente_id: number): Promise<void> {
    const otra = await tx.direccion.findFirst({ where: { cliente_id }, orderBy: [{ activo: 'desc' }, { id: 'asc' }] });
    if (otra) await tx.direccion.update({ where: { id: otra.id }, data: { principal: true } });
  }

  private async guardar<T>(operacion: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(operacion);
    } catch (error) {
      throw traducirErrorDePrisma(error);
    }
  }
}

function aDatos(dto: DireccionWriteDto): Prisma.DireccionUncheckedCreateInput {
  return {
    cliente_id: dto.cliente,
    sector_id: dto.sector,
    direccion: dto.direccion,
    activo: dto.activo,
    principal: dto.principal,
    sucursal: vacioANull(dto.sucursal),
    coordenadas: vacioANull(dto.coordenadas),
  };
}
