import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { INT4_MAX } from '../common/enteros';

/**
 * El único lugar que escribe `pedidos.pagado` y `compras.pagado`. Siempre se
 * vuelve a sumar desde los pagos: así no puede quedar desfasado.
 */

/** Una transferencia rechazada no es plata recibida. `not` excluiría los `null`. */
export const TRANSFERENCIA_VALIDA = {
  OR: [{ estado: null }, { estado: { not: 'Rechazada' } }],
} satisfies Prisma.TransferenciaWhereInput;

/** Pedidos que se cobran: ni borradores ni anulados. */
export const PEDIDOS_VIGENTES = ['confirmado', 'preparado', 'despachado', 'entregado'] as const;

export async function recalcularPedido(tx: Prisma.TransactionClient, id: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM pedidos WHERE id = ${id} FOR UPDATE`;
  const pagos = await tx.pago.aggregate({ where: { pedido_id: id }, _sum: { credit: true } });
  const transferencias = await tx.transferencia.aggregate({
    where: { pedido_id: id, ...TRANSFERENCIA_VALIDA },
    _sum: { monto: true },
  });
  const pagado = (pagos._sum.credit ?? 0) + (transferencias._sum.monto ?? 0);
  await tx.pedido.update({ where: { id }, data: { pagado: Math.min(pagado, INT4_MAX) } });
}

export async function recalcularCompra(tx: Prisma.TransactionClient, id: number): Promise<void> {
  const { _sum } = await tx.pagoProveedor.aggregate({ where: { compra_id: id }, _sum: { monto: true } });
  await tx.compra.update({ where: { id }, data: { pagado: _sum.monto ?? 0 } });
}

/**
 * El pedido que se va a cobrar, bloqueado. Rechaza un borrador, un anulado o un
 * monto mayor que lo que falta.
 */
export async function pedidoPorCobrar(
  tx: Prisma.TransactionClient,
  id: number,
  monto: number,
): Promise<{ id: number; cliente_id: number }> {
  await tx.$queryRaw`SELECT id FROM pedidos WHERE id = ${id} FOR UPDATE`;
  const pedido = await tx.pedido.findUnique({ where: { id } });
  if (!pedido) throw new BadRequestException({ pedido: ['El pedido no existe.'] });
  if (!(PEDIDOS_VIGENTES as readonly string[]).includes(pedido.estado)) {
    throw new BadRequestException({ pedido: ['El pedido no está confirmado.'] });
  }
  const saldo = Math.max(0, pedido.total - pedido.pagado);
  if (monto > saldo) {
    throw new BadRequestException({
      pedido: [`El monto supera lo que falta por cobrar: $${saldo.toLocaleString('es-CL')}.`],
    });
  }
  return pedido;
}

/**
 * Los cobros de un pedido, antes que el pedido mismo: es el orden en que los
 * toman asociar e importar, y así no se bloquean entre sí.
 */
export async function bloquearCobros(tx: Prisma.TransactionClient, pedido_id: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM pagos WHERE pedido_id = ${pedido_id} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM transferencias WHERE pedido_id = ${pedido_id} ORDER BY id FOR UPDATE`;
}

/**
 * Suelta lo que sigue apuntando a un pedido que se anula, sin quitarle el
 * cliente. A esa altura nada suma: son transferencias rechazadas o montos en 0.
 * Si después el banco las da por buenas, aparecen por asociar.
 */
export async function soltarCobros(tx: Prisma.TransactionClient, pedido_id: number): Promise<void> {
  await tx.pago.updateMany({ where: { pedido_id }, data: { pedido_id: null } });
  await tx.transferencia.updateMany({ where: { pedido_id }, data: { pedido_id: null } });
}

/** Suma de líneas que cabe en la base. */
export function totalValido(subtotales: number[]): number {
  const total = subtotales.reduce((suma, s) => suma + s, 0);
  if (total > INT4_MAX) {
    throw new BadRequestException({ lineas: ['El total es demasiado grande.'] });
  }
  return total;
}
