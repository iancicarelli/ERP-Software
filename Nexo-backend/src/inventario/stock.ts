import { BadRequestException } from '@nestjs/common';
import { Prisma, TipoMovimiento } from '@prisma/client';

import { INT4_MAX } from '../common/enteros';

/**
 * El único lugar que cambia `productos.stock` y `productos.reservado`.
 *
 *   disponible = stock - reservado
 *
 * Primero se bloquean los productos (`SELECT … FOR UPDATE`) y después se decide:
 * dos personas que confirman a la vez el último producto no lo venden dos veces.
 */
export interface ProductoBloqueado {
  id: number;
  codigo: string;
  nombre: string;
  stock: number;
  reservado: number;
  costo: number;
  activo: boolean;
}

export interface Cantidad {
  producto_id: number;
  cantidad: number;
}

/** Siempre en orden de id, para que dos transacciones no se bloqueen entre sí. */
export async function bloquearProductos(
  tx: Prisma.TransactionClient,
  ids: number[],
): Promise<Map<number, ProductoBloqueado>> {
  if (ids.length === 0) return new Map();
  const filas = await tx.$queryRaw<ProductoBloqueado[]>`
    SELECT id, codigo, nombre, stock, reservado, costo, activo
    FROM productos WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  return new Map(filas.map((fila) => [fila.id, fila]));
}

/** Los productos que no alcanzan, con el detalle para mostrar. */
export function faltantes(
  productos: Map<number, ProductoBloqueado>,
  lineas: Cantidad[],
): string[] {
  return lineas.flatMap(({ producto_id, cantidad }) => {
    const producto = productos.get(producto_id);
    const disponible = producto ? producto.stock - producto.reservado : 0;
    return disponible >= cantidad
      ? []
      : [`${producto?.nombre ?? 'Producto'}: pide ${cantidad} y hay ${disponible} disponibles.`];
  });
}

/** Reserva (`signo` 1) o libera (`signo` -1). No mueve el stock. */
export async function reservar(
  tx: Prisma.TransactionClient,
  lineas: Cantidad[],
  signo: 1 | -1,
): Promise<void> {
  const productos = await bloquearProductos(tx, lineas.map((l) => l.producto_id));
  if (signo === 1) {
    const sinStock = faltantes(productos, lineas);
    if (sinStock.length > 0) {
      throw new BadRequestException({ detail: `No alcanza el stock. ${sinStock.join(' ')}` });
    }
  }
  for (const { producto_id, cantidad } of lineas) {
    await tx.producto.update({
      where: { id: producto_id },
      data: { reservado: { increment: signo * cantidad } },
    });
  }
}

interface Origen {
  tipo: TipoMovimiento;
  motivo: string;
  usuario_id: number;
  compra_id?: number;
  pedido_id?: number;
}

/**
 * Suma `cantidad` (con signo) al stock y lo anota en el historial. Con
 * `liberar`, descuenta también la reserva: es la salida de un pedido.
 */
export async function moverStock(
  tx: Prisma.TransactionClient,
  producto: ProductoBloqueado,
  cantidad: number,
  origen: Origen,
  { liberar = 0, costo = producto.costo }: { liberar?: number; costo?: number } = {},
): Promise<void> {
  const stock = producto.stock + cantidad;
  const reservado = producto.reservado - liberar;

  if (stock < reservado || stock < 0) {
    throw new BadRequestException({
      cantidad: [
        `${producto.nombre}: hay ${producto.stock} en bodega y ${producto.reservado} reservados.`,
      ],
    });
  }
  if (stock > INT4_MAX) {
    throw new BadRequestException({ cantidad: ['El stock quedaría fuera del rango permitido.'] });
  }

  await tx.producto.update({ where: { id: producto.id }, data: { stock, reservado, costo } });
  await tx.movimientoStock.create({
    data: { producto_id: producto.id, cantidad, stock_resultante: stock, ...origen },
  });
  Object.assign(producto, { stock, reservado, costo });
}

/**
 * Promedio ponderado entre lo que había y lo que llega, en pesos enteros. Un costo
 * 0 es uno que no se conoce: no se promedia, o abarataría lo que llega.
 */
export function costoPromedio(
  stock: number,
  costo: number,
  recibido: number,
  costoRecibido: number,
): number {
  const total = stock + recibido;
  return total <= 0 || costo === 0 ? costoRecibido : Math.round((stock * costo + recibido * costoRecibido) / total);
}
