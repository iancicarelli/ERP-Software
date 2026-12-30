import { Unidad } from '@prisma/client';

import { Entero, Referencia, SiONo, Texto, UnoDe } from '../common';

/**
 * Sin `stock` ni `costo`: el stock lo cambian las recepciones, los despachos y
 * los ajustes, y el costo sale del promedio de lo recibido.
 */
export class ProductoWriteDto {
  @Texto(40)
  codigo: string;

  @Texto(160)
  nombre: string;

  @Referencia('una categoría')
  categoria: number;

  @Referencia('un proveedor', { opcional: true })
  proveedor?: number | null;

  @Texto(80, { opcional: true })
  marca?: string | null;

  @UnoDe(Object.values(Unidad))
  unidad: Unidad;

  @Entero(0, { mensaje: 'El precio no puede ser negativo.' })
  precio: number;

  @Entero(0, { opcional: true, mensaje: 'El mínimo no puede ser negativo.' })
  stock_minimo?: number;

  @SiONo()
  activo?: boolean;
}
