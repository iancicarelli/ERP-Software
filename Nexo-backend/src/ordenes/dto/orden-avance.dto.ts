import { IsDateString, IsInt, IsOptional, IsString, Min, ValidateIf } from 'class-validator';

/**
 * `PATCH /api/ordenes/{id}/` — solo estos campos. El `PUT` reescribe la orden
 * completa (montos, comisión, asignación…), que un técnico no puede tocar.
 *
 * Lo que no se manda no cambia; el `whitelist` global descarta lo demás.
 */
export class OrdenAvanceDto {
  // `ValidateIf` y no `IsOptional`: este último dejaría pasar un `null`, y una
  // orden no se puede quedar sin estado.
  @ValidateIf((_dto, valor) => valor !== undefined)
  @IsInt({ message: 'Debe seleccionar un estado.' })
  @Min(1, { message: 'Debe seleccionar un estado.' })
  estado?: number;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser un texto.' })
  observacion?: string;

  @IsOptional()
  @IsDateString({}, { message: 'Debe ser una fecha válida.' })
  fecha_programado?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Debe ser una fecha válida.' })
  fecha_instalado?: string | null;
}
