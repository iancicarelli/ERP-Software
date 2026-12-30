import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser } from '../auth';
import { columna, fecha, Listado, soloFecha, vacioANull } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { PagoProveedorDto } from './cobro.dto';
import { recalcularCompra } from './saldos';

const INCLUDE = {
  usuario: { select: { username: true, nombre: true } },
  compra: { include: { proveedor: { select: { nombre: true, rut: true } } } },
} satisfies Prisma.PagoProveedorInclude;
type Fila = Prisma.PagoProveedorGetPayload<{ include: typeof INCLUDE }>;

export const COLUMNAS_PAGOS_PROVEEDOR = [
  columna('Pago', 'id'),
  columna('Fecha', 'fecha'),
  columna('Proveedor', 'proveedor_str'),
  columna('RUT', 'proveedor_rut'),
  columna('Compra', 'compra'),
  columna('Medio', 'medio'),
  columna('Referencia', 'referencia'),
  columna('Monto', 'monto'),
  columna('Saldo de la compra', 'saldo'),
  columna('Registró', 'usuario'),
];

@Injectable()
export class PagosProveedoresService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.pagoProveedor,
      filtros: {
        search: {
          type: 'search',
          fields: ['referencia', 'compra.proveedor.nombre'],
          rutFields: ['compra.proveedor.rut'],
        },
        medio: { type: 'exact', field: 'medio' },
        proveedor: { type: 'relation', path: 'compra.proveedor.nombre' },
        fecha: { type: 'daterange', field: 'fecha' },
      },
      include: INCLUDE,
      orden: [{ fecha: 'desc' }, { id: 'desc' }],
      serializar: (p) => ({
        id: p.id,
        fecha: soloFecha(p.fecha),
        compra: p.compra_id,
        proveedor_str: p.compra.proveedor.nombre,
        proveedor_rut: p.compra.proveedor.rut,
        medio: p.medio,
        referencia: p.referencia,
        monto: p.monto,
        saldo: Math.max(0, p.compra.total - p.compra.pagado),
        usuario: p.usuario?.nombre || p.usuario?.username || '',
      }),
      totales: async (where) => {
        const { _sum } = await prisma.pagoProveedor.aggregate({ where, _sum: { monto: true } });
        return { total: _sum.monto ?? 0 };
      },
    });
  }

  async registrar(dto: PagoProveedorDto, usuario: AuthenticatedUser) {
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM compras WHERE id = ${dto.compra} FOR UPDATE`;
      const compra = await tx.compra.findUnique({ where: { id: dto.compra } });
      if (!compra) throw new BadRequestException({ compra: ['La compra no existe.'] });
      if (compra.estado === 'borrador' || compra.estado === 'anulada') {
        throw new BadRequestException({ compra: ['Solo se paga una compra enviada.'] });
      }
      const saldo = Math.max(0, compra.total - compra.pagado);
      if (dto.monto > saldo) {
        throw new BadRequestException({
          monto: [`Supera lo que falta por pagar: $${saldo.toLocaleString('es-CL')}.`],
        });
      }
      const pago = await tx.pagoProveedor.create({
        data: {
          compra_id: compra.id,
          fecha: fecha(dto.fecha.slice(0, 10)),
          monto: dto.monto,
          medio: dto.medio,
          referencia: vacioANull(dto.referencia),
          usuario_id: usuario.id,
        },
      });
      await recalcularCompra(tx, compra.id);
      await registrarActividad(tx, usuario.id, `pagó al proveedor la compra ${compra.id}`, `/compras/${compra.id}`);
      return pago.id;
    });
    return this.listado.uno(id, usuario);
  }

  async eliminar(id: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const pago = await tx.pagoProveedor.findUnique({ where: { id } });
      if (!pago) throw new NotFoundException('No encontrado.');
      await tx.$queryRaw`SELECT id FROM compras WHERE id = ${pago.compra_id} FOR UPDATE`;
      // Mientras esperaba, otra persona pudo borrarlo.
      const { count } = await tx.pagoProveedor.deleteMany({ where: { id } });
      if (count === 0) throw new NotFoundException('No encontrado.');
      await recalcularCompra(tx, pago.compra_id);
    });
  }
}
