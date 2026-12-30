import { BadRequestException } from '@nestjs/common';
import type { EstadoPedido } from '@prisma/client';

/**
 * Borrador → Confirmado → Preparado → Despachado → Entregado, o Anulado.
 *
 * El salto de Preparado a Entregado es el retiro en bodega: no hay despacho.
 *
 * De Despachado a Anulado solo se llega con `devolver()`, que además repone el
 * stock. Por eso no está en la tabla: es lo que impide usar `anular()`.
 */
const SIGUIENTES: Record<EstadoPedido, readonly EstadoPedido[]> = {
  borrador: ['confirmado', 'anulado'],
  confirmado: ['preparado', 'anulado'],
  preparado: ['despachado', 'entregado', 'anulado'],
  despachado: ['entregado'],
  entregado: [],
  anulado: [],
};

export const puedePasar = (de: EstadoPedido, a: EstadoPedido): boolean =>
  SIGUIENTES[de].includes(a);

export function exigirPaso(de: EstadoPedido, a: EstadoPedido): void {
  if (!puedePasar(de, a)) {
    throw new BadRequestException({ detail: `Un pedido ${de} no puede pasar a ${a}.` });
  }
}

/** Estados en los que el pedido tiene productos reservados en bodega. */
export const CON_RESERVA: readonly EstadoPedido[] = ['confirmado', 'preparado'];
