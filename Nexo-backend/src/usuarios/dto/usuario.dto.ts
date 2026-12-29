import { Rol } from '@prisma/client';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { IsEntero } from '../../common';

const ROL_INVALIDO = { message: 'Debe seleccionar un rol.' };

/** El tope evita que alguien mande megabytes a argon2. */
export class PasswordDto {
  @IsString({ message: 'Este campo debe ser un texto.' })
  @MinLength(8, { message: 'Mínimo 8 caracteres.' })
  @MaxLength(128, { message: 'Máximo 128 caracteres.' })
  password: string;
}

export class UsuarioCreateDto extends PasswordDto {
  @IsString({ message: 'Este campo debe ser un texto.' })
  @MaxLength(150, { message: 'Máximo 150 caracteres.' })
  @Matches(/^[\w.@+-]+$/, {
    message: 'Solo letras sin tilde, números y los signos . @ + - _',
  })
  username: string;

  /** `""` es lo que manda el frontend si el campo queda vacío. */
  @ValidateIf((_dto, valor) => valor !== undefined && valor !== null && valor !== '')
  @IsEmail({}, { message: 'Debe ser un correo válido.' })
  @MaxLength(254, { message: 'Máximo 254 caracteres.' })
  email?: string | null;

  @IsEnum(Rol, ROL_INVALIDO)
  rol: Rol;

  /** Ficha de `tecnicos` que le corresponde. Obligatoria con rol `tecnico`. */
  @IsOptional()
  @IsEntero({ message: 'Debe seleccionar un técnico.' })
  @Min(1, { message: 'Debe seleccionar un técnico.' })
  tecnico?: number | null;
}

/**
 * Lo que no se manda no cambia. El nombre de usuario no se edita y la
 * contraseña tiene su propia ruta.
 */
export class UsuarioUpdateDto {
  @ValidateIf((_dto, valor) => valor !== undefined && valor !== null && valor !== '')
  @IsEmail({}, { message: 'Debe ser un correo válido.' })
  @MaxLength(254, { message: 'Máximo 254 caracteres.' })
  email?: string | null;

  @ValidateIf((_dto, valor) => valor !== undefined)
  @IsEnum(Rol, ROL_INVALIDO)
  rol?: Rol;

  @ValidateIf((_dto, valor) => valor !== undefined)
  @IsBoolean({ message: 'Este campo debe ser verdadero o falso.' })
  is_active?: boolean;

  @IsOptional()
  @IsEntero({ message: 'Debe seleccionar un técnico.' })
  @Min(1, { message: 'Debe seleccionar un técnico.' })
  tecnico?: number | null;
}
