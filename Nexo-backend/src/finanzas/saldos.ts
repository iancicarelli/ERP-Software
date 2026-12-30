import { BadRequestException } from '@nestjs/common';
import { EstadoWebpay, Prisma } from '@prisma/client';

import { INT4_MAX } from '../common/enteros';
import { texto } from '../common/import/coercion';

/**
 * El único lugar que escribe `pedidos.pagado` y `compras.pagado`. Siempre se
 * vuelve a sumar desde los pagos: así no puede quedar desfasado.
 */

/** Así se guarda siempre un rechazo, y así lo busca todo lo que suma. */
export const RECHAZADA = 'Rechazada';

/** El estado que informa el banco, con el rechazo escrito siempre igual. */
export function estadoDelBanco(valor: string | null | undefined): string | null {
  const estado = texto(valor);
  return estado?.toLowerCase() === 'rechazada' ? RECHAZADA : estado;
}

/** Una transferencia rechazada no es plata recibida. `not` excluiría los `null`. */
export const TRANSFERENCIA_VALIDA = {
  OR: [{ estado: null }, { estado: { not: RECHAZADA } }],
} satisfies Prisma.TransferenciaWhereInput;

/** Pedidos que se cobran: ni borradores ni anulados. */
export const PEDIDOS_VIGENTES = ['confirmado', 'preparado', 'despachado', 'entregado'] as const;

/** Siempre en orden de número, para que dos operaciones no se traben entre sí. */
export async function bloquearPedidos(tx: Prisma.TransactionClient, ids: Iterable<number | null | undefined>): Promise<void> {
  const numeros = [...ids].filter((id): id is number => typeof id === 'number');
  if (numeros.length === 0) return;
  await tx.$queryRaw`SELECT id FROM pedidos WHERE id = ANY(${numeros}) ORDER BY id FOR UPDATE`;
}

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
  const en_curso = await cobrosEnCurso(tx, id);
  const saldo = Math.max(0, pedido.total - pedido.pagado - en_curso);
  if (monto > saldo && en_curso > 0) {
    throw new BadRequestException({ pedido: ['Hay un pago con Webpay confirmándose. Espera un momento.'] });
  }
  if (monto > saldo) {
    throw new BadRequestException({
      pedido: [`El monto supera lo que falta por cobrar: $${saldo.toLocaleString('es-CL')}.`],
    });
  }
  return pedido;
}

/** Webpay ya los está confirmando: esa plata puede haber entrado aunque todavía no esté en `pagado`. */
export const WEBPAY_EN_CURSO: EstadoWebpay[] = ['confirmando', 'por_revisar'];

/** Lo que Webpay está cobrando de un pedido. Llamarla con el pedido ya bloqueado. */
export async function cobrosEnCurso(tx: Prisma.TransactionClient, pedido_id: number): Promise<number> {
  const { _sum } = await tx.transaccionWebpay.aggregate({
    where: { pedido_id, estado: { in: WEBPAY_EN_CURSO } },
    _sum: { monto: true },
  });
  return _sum.monto ?? 0;
}

/**
 * Los cobros de un pedido, antes que el pedido mismo: es el orden en que los
 * toman asociar e importar, y así no se bloquean entre sí.
 */
export async function bloquearCobros(tx: Prisma.TransactionClient, pedido_id: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM pagos WHERE pedido_id = ${pedido_id} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM transferencias WHERE pedido_id = ${pedido_id} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM transacciones_webpay WHERE pedido_id = ${pedido_id} ORDER BY id FOR UPDATE`;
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
