import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';

import { AuthenticatedUser, hashPassword } from '../auth';
import { PaginationParams, vacioANull } from '../common';
import { esPerfilDemo } from '../demo/perfiles';
import { PrismaService } from '../prisma/prisma.service';
import { UsuarioCreateDto, UsuarioUpdateDto } from './dto/usuario.dto';

// `select` explícito: el hash de la contraseña no sale nunca.
const USUARIO_SELECT = {
  id: true,
  username: true,
  nombre: true,
  email: true,
  rol: true,
  vehiculo: true,
  is_active: true,
  date_joined: true,
} satisfies Prisma.UsuarioSelect;

@Injectable()
export class UsuariosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async listar({ skip, take }: PaginationParams) {
    const [count, filas] = await this.prisma.$transaction([
      this.prisma.usuario.count(),
      this.prisma.usuario.findMany({ select: USUARIO_SELECT, orderBy: { id: 'asc' }, skip, take }),
    ]);
    return [count, filas] as const;
  }

  async crear(dto: UsuarioCreateDto) {
    try {
      return await this.prisma.usuario.create({
        data: {
          username: dto.username,
          nombre: vacioANull(dto.nombre),
          email: dto.email || null,
          rol: dto.rol,
          vehiculo: vacioANull(dto.vehiculo),
          password: await hashPassword(dto.password),
        },
        select: USUARIO_SELECT,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new BadRequestException({ username: ['Ya existe un usuario con ese nombre.'] });
      }
      throw error;
    }
  }

  async actualizar(id: number, dto: UsuarioUpdateDto, actual: AuthenticatedUser) {
    const usuario = await this.buscarEditable(id);
    const rol = dto.rol ?? usuario.rol;

    // Sin esto, el único administrador puede dejar el sistema sin administrador.
    if (id === actual.id && (rol !== 'admin' || dto.is_active === false)) {
      throw new BadRequestException({
        detail: 'No puedes desactivar tu propia cuenta ni quitarte el rol de administrador.',
      });
    }
    // Un despacho pendiente sin repartidor no lo vería nadie.
    if (usuario.rol === 'repartidor' && (rol !== 'repartidor' || dto.is_active === false)) {
      const pendientes = await this.prisma.despacho.count({
        where: { repartidor_id: id, estado: { in: ['programado', 'en_ruta', 'no_entregado'] } },
      });
      if (pendientes > 0) {
        throw new BadRequestException({
          detail: `Tiene ${pendientes} despacho(s) sin entregar. Asígnalos antes a otra persona.`,
        });
      }
    }

    const [actualizado] = await this.prisma.$transaction([
      this.prisma.usuario.update({
        where: { id },
        data: {
          nombre: vacioANull(dto.nombre),
          email: dto.email === undefined ? undefined : dto.email || null,
          rol: dto.rol,
          vehiculo: vacioANull(dto.vehiculo),
          is_active: dto.is_active,
        },
        select: USUARIO_SELECT,
      }),
      ...(dto.is_active === false ? [this.prisma.sesion.deleteMany({ where: { usuario_id: id } })] : []),
    ]);
    return actualizado;
  }

  /** Cierra las demás sesiones de esa cuenta. */
  async cambiarPassword(id: number, password: string, actual: AuthenticatedUser): Promise<void> {
    await this.buscarEditable(id);
    await this.prisma.$transaction([
      this.prisma.usuario.update({
        where: { id },
        data: { password: await hashPassword(password) },
        select: { id: true },
      }),
      this.prisma.sesion.deleteMany({ where: { usuario_id: id, id: { not: actual.sid } } }),
    ]);
  }

  /** En la demo, los perfiles son de todos los visitantes: no se tocan. */
  private async buscarEditable(id: number) {
    const usuario = await this.prisma.usuario.findUnique({ where: { id }, select: USUARIO_SELECT });
    if (!usuario) throw new NotFoundException('No encontrado.');
    if (this.config.get('AUTH_MODE') === 'demo' && esPerfilDemo(usuario.username)) {
      throw new ForbiddenException('Los perfiles de la demo no se pueden modificar.');
    }
    return usuario;
  }
}
