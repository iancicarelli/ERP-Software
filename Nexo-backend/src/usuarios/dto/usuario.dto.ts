import { Rol } from '@prisma/client';
import { IsEnum, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

import { Correo, SiONo, Texto } from '../../common';

const ROL_INVALIDO = { message: 'Debe seleccionar un rol.' };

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

  @Texto(160, { opcional: true })
  nombre?: string | null;

  @Correo()
  email?: string | null;

  @IsEnum(Rol, ROL_INVALIDO)
  rol: Rol;

  /** Vehículo habitual. Solo tiene sentido en un repartidor. */
  @Texto(80, { opcional: true })
  vehiculo?: string | null;
}

export class UsuarioUpdateDto {
  @Texto(160, { opcional: true })
  nombre?: string | null;

  @Correo()
  email?: string | null;

  @ValidateIf((_dto, valor) => valor !== undefined)
  @IsEnum(Rol, ROL_INVALIDO)
  rol?: Rol;

  @SiONo()
  is_active?: boolean;

  @Texto(80, { opcional: true })
  vehiculo?: string | null;
}
