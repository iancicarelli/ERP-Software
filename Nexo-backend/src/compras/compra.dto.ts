import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, ValidateNested } from 'class-validator';

import { Entero, Fecha, Referencia, Texto, UnoDe } from '../common';

export class LineaCompraDto {
  @Referencia('un producto')
  producto: number;

  @Entero(1, { mensaje: 'La cantidad debe ser 1 o más.' })
  cantidad: number;

  /** Bodega no lo ve ni lo manda: se toma el del producto. De quien sí lo ve, no se acepta un 0. */
  @Entero(0, { opcional: true, mensaje: 'El costo no puede ser negativo.' })
  costo?: number;
}

export class CompraWriteDto {
  @Referencia('un proveedor')
  proveedor: number;

  @Fecha({ opcional: true })
  fecha_esperada?: string | null;

  @Texto(2000, { opcional: true })
  notas?: string | null;

  @IsArray({ message: 'Este campo debe ser una lista.' })
  @ArrayMinSize(1, { message: 'Agrega al menos un producto.' })
  @ArrayMaxSize(200, { message: 'Máximo 200 productos por compra.' })
  @ValidateNested({ each: true })
  @Type(() => LineaCompraDto)
  lineas: LineaCompraDto[];
}

export class AccionCompraDto {
  @UnoDe(['enviar', 'anular'])
  accion: 'enviar' | 'anular';
}

export class LineaRecepcionDto {
  /** Id de la línea de la compra. */
  @Referencia('una línea de la compra')
  linea: number;

  @Entero(1, { mensaje: 'La cantidad debe ser 1 o más.' })
  cantidad: number;
}

export class RecepcionDto {
  @Texto(60, { opcional: true })
  documento?: string | null;

  @Texto(2000, { opcional: true })
  notas?: string | null;

  @IsArray({ message: 'Este campo debe ser una lista.' })
  @ArrayMinSize(1, { message: 'Indica qué llegó.' })
  @ArrayMaxSize(200, { message: 'Máximo 200 productos por recepción.' })
  @ValidateNested({ each: true })
  @Type(() => LineaRecepcionDto)
  lineas: LineaRecepcionDto[];
}
