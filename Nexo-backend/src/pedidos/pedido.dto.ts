import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, ValidateNested } from 'class-validator';

import { Entero, Fecha, Referencia, SiONo, Texto, UnoDe } from '../common';

export class LineaPedidoDto {
  @Referencia('un producto')
  producto: number;

  @Entero(1, { mensaje: 'La cantidad debe ser 1 o más.' })
  cantidad: number;

  /** Si falta, se usa el precio actual del producto. */
  @Entero(0, { opcional: true, mensaje: 'El precio no puede ser negativo.' })
  precio?: number;
}

export class PedidoWriteDto {
  @Referencia('un cliente')
  cliente: number;

  /** Obligatoria, salvo que se retire en bodega. */
  @Referencia('una dirección', { opcional: true })
  direccion?: number | null;

  @SiONo()
  retiro?: boolean;

  @Referencia('un vendedor', { opcional: true })
  vendedor?: number | null;

  @Fecha({ opcional: true })
  fecha_comprometida?: string | null;

  @Texto(2000, { opcional: true })
  notas?: string | null;

  @IsArray({ message: 'Este campo debe ser una lista.' })
  @ArrayMinSize(1, { message: 'Agrega al menos un producto.' })
  @ArrayMaxSize(200, { message: 'Máximo 200 productos por pedido.' })
  @ValidateNested({ each: true })
  @Type(() => LineaPedidoDto)
  lineas: LineaPedidoDto[];
}

export const ACCIONES_PEDIDO = ['confirmar', 'preparar', 'entregar', 'anular', 'devolver'] as const;

export class AccionPedidoDto {
  /** El guard elige los roles por este campo: ver `@RolesPorAccion`. */
  @UnoDe(ACCIONES_PEDIDO)
  action: (typeof ACCIONES_PEDIDO)[number];
}
