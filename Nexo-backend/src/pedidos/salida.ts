import { Prisma } from '@prisma/client';

import { bloquearProductos, moverStock } from '../inventario/stock';

/** Los productos salen de bodega: baja el stock y se libera la reserva. */
export async function descontarPedido(
  tx: Prisma.TransactionClient,
  pedido_id: number,
  usuario_id: number,
  motivo: string,
): Promise<void> {
  const lineas = await tx.lineaPedido.findMany({ where: { pedido_id }, orderBy: { producto_id: 'asc' } });
  const productos = await bloquearProductos(tx, lineas.map((l) => l.producto_id));
  for (const { producto_id, cantidad } of lineas) {
    await moverStock(
      tx,
      productos.get(producto_id)!,
      -cantidad,
      { tipo: 'salida', motivo, usuario_id, pedido_id },
      { liberar: cantidad },
    );
  }
}

/**
 * Lo que no se pudo entregar vuelve a bodega. La reserva se liberó al salir y el
 * costo promedio no cambia: son los mismos productos.
 */
export async function reponerPedido(
  tx: Prisma.TransactionClient,
  pedido_id: number,
  usuario_id: number,
): Promise<void> {
  const lineas = await tx.lineaPedido.findMany({ where: { pedido_id }, orderBy: { producto_id: 'asc' } });
  const productos = await bloquearProductos(tx, lineas.map((l) => l.producto_id));
  const motivo = `Devolución del pedido ${pedido_id}`;
  for (const { producto_id, cantidad } of lineas) {
    await moverStock(tx, productos.get(producto_id)!, cantidad, { tipo: 'entrada', motivo, usuario_id, pedido_id });
  }
}
