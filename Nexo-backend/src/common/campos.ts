import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { IsEntero } from './enteros';
import { IsFechaNoFutura, IsFechaReal } from './fechas';
import { normalizarRut } from './rut';

/**
 * Los campos que se repiten en todos los DTO, con el mismo mensaje en todos.
 * Un campo opcional acepta también `null`. En un número o una lista de valores
 * equivale a no mandarlo: esas columnas no admiten nulos.
 */
interface Opciones {
  opcional?: boolean;
}

const siOpcional = (opcional?: boolean) => (opcional ? [IsOptional()] : []);

const nuloEsAusente = () =>
  Transform(({ value }: { value: unknown }) => (value === null ? undefined : value));

/** Texto sin espacios en los bordes. Obligatorio salvo `opcional`. */
export function Texto(maximo: number, { opcional }: Opciones = {}): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    ...siOpcional(opcional),
    IsString({ message: 'Este campo debe ser un texto.' }),
    MaxLength(maximo, { message: `Máximo ${maximo} caracteres.` }),
    ...(opcional ? [] : [IsNotEmpty({ message: 'Este campo es obligatorio.' })]),
  );
}

export function Rut(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? normalizarRut(value) : value,
    ),
    IsString({ message: 'Este campo debe ser un texto.' }),
    IsNotEmpty({ message: 'Este campo es obligatorio.' }),
    MaxLength(20, { message: 'Máximo 20 caracteres.' }),
  );
}

/** Vacío o ausente se acepta: el correo nunca es obligatorio. */
export function Correo(): PropertyDecorator {
  return applyDecorators(
    ValidateIf((_dto, valor) => valor !== undefined && valor !== null && valor !== ''),
    IsEmail({}, { message: 'Debe ser un correo válido.' }),
    MaxLength(254, { message: 'Máximo 254 caracteres.' }),
  );
}

export function Entero(
  minimo: number,
  { opcional, mensaje }: Opciones & { mensaje?: string } = {},
): PropertyDecorator {
  return applyDecorators(
    ...(opcional ? [nuloEsAusente(), IsOptional()] : []),
    IsEntero({ message: 'Debe ser un número entero.' }),
    Min(minimo, { message: mensaje ?? `Debe ser ${minimo} o más.` }),
  );
}

/** El id de otro registro. */
export function Referencia(que: string, { opcional }: Opciones = {}): PropertyDecorator {
  return applyDecorators(
    ...siOpcional(opcional),
    IsEntero({ message: `Debe seleccionar ${que}.` }),
    Min(1, { message: `Debe seleccionar ${que}.` }),
  );
}

export function SiONo(): PropertyDecorator {
  return applyDecorators(
    ValidateIf((_dto, valor) => valor !== undefined),
    IsBoolean({ message: 'Este campo debe ser verdadero o falso.' }),
  );
}

/** `hastaHoy`: de algo que ya pasó, como un pago. */
export function Fecha({ opcional, hastaHoy }: Opciones & { hastaHoy?: boolean } = {}): PropertyDecorator {
  return applyDecorators(
    ...siOpcional(opcional),
    IsFechaReal('Debe ser una fecha que exista, con formato AAAA-MM-DD.'),
    ...(hastaHoy ? [IsFechaNoFutura('No puede ser posterior a hoy.')] : []),
  );
}

export function UnoDe(
  valores: readonly string[],
  { opcional }: Opciones = {},
): PropertyDecorator {
  return applyDecorators(
    ...(opcional ? [nuloEsAusente(), IsOptional()] : []),
    IsIn(valores, { message: `Debe ser uno de: ${valores.join(', ')}.` }),
  );
}
