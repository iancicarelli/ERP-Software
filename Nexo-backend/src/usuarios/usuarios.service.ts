import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthenticatedUser, hashPassword } from '../auth';
import { PaginationParams } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioCreateDto, UsuarioUpdateDto } from './dto/usuario.dto';

/** `select` explícito: el hash de la contraseña no sale nunca de la base. */
const USUARIO_SELECT = {
  id: true,
  username: true,
  email: true,
  rol: true,
  is_active: true,
  date_joined: true,
  tecnico: { select: { id: true, nombre1: true, apellido1: true, apellido2: true } },
} satisfies Prisma.UsuarioSelect;

type UsuarioFila = Prisma.UsuarioGetPayload<{ select: typeof USUARIO_SELECT }>;

@Injectable()
export class UsuariosService {
  constructor(private readonly prisma: PrismaService) {}

  async listar({
    skip,
    take,
  }: PaginationParams): Promise<[number, Record<string, unknown>[]]> {
    const [count, filas] = await this.prisma.$transaction([
      this.prisma.usuario.count(),
      this.prisma.usuario.findMany({
        select: USUARIO_SELECT,
        orderBy: { id: 'asc' },
        skip,
        take,
      }),
    ]);

    return [count, filas.map(serializar)];
  }

  async crear(dto: UsuarioCreateDto): Promise<Record<string, unknown>> {
    const tecnico = dto.rol === 'tecnico' ? await this.tecnicoLibre(dto.tecnico) : null;

    try {
      const usuario = await this.prisma.usuario.create({
        data: {
          username: dto.username,
          email: dto.email || null,
          rol: dto.rol,
          password: await hashPassword(dto.password),
          ...(tecnico && { tecnico: { connect: { id: tecnico } } }),
        },
        select: USUARIO_SELECT,
      });
      return serializar(usuario);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException({ username: ['Ya existe un usuario con ese nombre.'] });
      }
      throw error;
    }
  }

  async actualizar(
    id: number,
    dto: UsuarioUpdateDto,
    actual: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id },
      select: USUARIO_SELECT,
    });
    if (!usuario) throw new NotFoundException('No encontrado.');

    const rol = dto.rol ?? usuario.rol;

    // Alcanza con esto para que siempre quede un administrador: el que hace el
    // cambio lo sigue siendo.
    if (id === actual.id && (rol !== 'admin' || dto.is_active === false)) {
      throw new BadRequestException({
        detail: 'No podés desactivar tu propia cuenta ni quitarte el rol de administrador.',
      });
    }

    const data: Prisma.UsuarioUpdateInput = {
      email: dto.email === undefined ? undefined : dto.email || null,
      rol: dto.rol,
      is_active: dto.is_active,
    };

    if (rol === 'tecnico') {
      if (dto.tecnico !== undefined || dto.rol !== undefined) {
        const tecnico = await this.tecnicoLibre(dto.tecnico ?? usuario.tecnico?.id, id);
        data.tecnico = { connect: { id: tecnico } };
      }
    } else if (usuario.tecnico) {
      data.tecnico = { disconnect: true };
    }

    const [actualizado] = await this.prisma.$transaction([
      this.prisma.usuario.update({ where: { id }, data, select: USUARIO_SELECT }),
      // Sin esto, reactivar la cuenta reviviría las sesiones que tenía abiertas.
      ...(dto.is_active === false
        ? [this.prisma.sesion.deleteMany({ where: { usuario_id: id } })]
        : []),
    ]);

    return serializar(actualizado);
  }

  /** Cierra las demás sesiones de esa cuenta, salvo la de quien hace el cambio. */
  async cambiarPassword(
    id: number,
    password: string,
    actual: AuthenticatedUser,
  ): Promise<void> {
    if (!(await this.prisma.usuario.count({ where: { id } }))) {
      throw new NotFoundException('No encontrado.');
    }

    await this.prisma.$transaction([
      this.prisma.usuario.update({
        where: { id },
        data: { password: await hashPassword(password) },
        select: { id: true },
      }),
      this.prisma.sesion.deleteMany({
        where: { usuario_id: id, ...(actual.sid && { id: { not: actual.sid } }) },
      }),
    ]);
  }

  /** Valida la ficha: el `connect` de Prisma se la quitaría a quien la tenga. */
  private async tecnicoLibre(
    tecnicoId: number | null | undefined,
    usuarioId?: number,
  ): Promise<number> {
    const error = (mensaje: string) => new BadRequestException({ tecnico: [mensaje] });

    if (!tecnicoId) throw error('El rol técnico necesita un técnico asociado.');

    const tecnico = await this.prisma.tecnico.findUnique({
      where: { id: tecnicoId },
      select: { usuario_id: true },
    });
    if (!tecnico) throw error('El técnico indicado no existe.');
    if (tecnico.usuario_id !== null && tecnico.usuario_id !== usuarioId) {
      throw error('Ese técnico ya tiene una cuenta.');
    }

    return tecnicoId;
  }
}

function serializar({ tecnico, ...usuario }: UsuarioFila): Record<string, unknown> {
  return {
    ...usuario,
    tecnico: tecnico?.id ?? null,
    tecnico_str: tecnico
      ? [tecnico.nombre1, tecnico.apellido1, tecnico.apellido2].filter(Boolean).join(' ')
      : null,
  };
}
