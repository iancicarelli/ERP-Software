import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthenticatedUser, BODEGA, CurrentUser, Roles, veCostos } from '../auth';
import {
  borrarOExplicar,
  Correo,
  digitoVerificadorCorrecto,
  Entero,
  IdPipe,
  Listado,
  Pagination,
  PaginationParams,
  RawQuery,
  Rut,
  SiONo,
  Texto,
  traducirErrorDePrisma,
  vacioANull,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';

export class ProveedorDto {
  @Rut()
  rut: string;

  @Texto(160)
  nombre: string;

  @Texto(120, { opcional: true })
  giro?: string | null;

  @Texto(120, { opcional: true })
  contacto?: string | null;

  @Correo()
  email?: string | null;

  @Texto(30, { opcional: true })
  tel?: string | null;

  @Entero(0, { opcional: true, mensaje: 'Los días no pueden ser negativos.' })
  condicion_pago?: number;

  @SiONo()
  activo?: boolean;
}

const INCLUDE = {
  compras: {
    where: { estado: { in: ['enviada', 'parcial', 'recibida'] } },
    select: { total: true, pagado: true },
  },
} satisfies Prisma.ProveedorInclude;
type Fila = Prisma.ProveedorGetPayload<{ include: typeof INCLUDE }>;

@Roles('admin', 'bodega', 'finanzas')
@Controller('proveedores')
export class ProveedoresController {
  private readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.proveedor,
      filtros: {
        search: { type: 'search', fields: ['nombre', 'contacto', 'email'], rutFields: ['rut'] },
        activo: { type: 'boolean', field: 'activo' },
      },
      include: INCLUDE,
      orden: [{ nombre: 'asc' }, { id: 'asc' }],
      serializar: ({ compras, created_at, updated_at, ...p }, usuario) => ({
        ...p,
        rut_correcto: digitoVerificadorCorrecto(p.rut),
        compras: compras.length,
        ...(veCostos(usuario) && {
          por_pagar: compras.reduce((s, c) => s + Math.max(0, c.total - c.pagado), 0),
        }),
      }),
    });
  }

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.listado.pagina(query, pagina, usuario);
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.listado.uno(id, usuario);
  }

  @Roles(...BODEGA)
  @Post()
  async crear(@Body() dto: ProveedorDto, @CurrentUser() usuario: AuthenticatedUser) {
    const { id } = await this.guardar(this.prisma.proveedor.create({ data: aDatos(dto) }));
    return this.listado.uno(id, usuario);
  }

  @Roles(...BODEGA)
  @Put(':id')
  async actualizar(
    @Param('id', IdPipe) id: number,
    @Body() dto: ProveedorDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    await this.listado.uno(id, usuario);
    await this.guardar(this.prisma.proveedor.update({ where: { id }, data: aDatos(dto) }));
    return this.listado.uno(id, usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  async eliminar(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    await this.listado.uno(id, usuario);
    await borrarOExplicar(
      this.prisma.proveedor.delete({ where: { id } }),
      'No se puede eliminar: el proveedor tiene compras. Puedes desactivarlo.',
    );
  }

  private async guardar<T>(operacion: Promise<T>): Promise<T> {
    try {
      return await operacion;
    } catch (error) {
      throw traducirErrorDePrisma(error);
    }
  }
}

function aDatos(dto: ProveedorDto): Prisma.ProveedorCreateInput {
  return {
    ...dto,
    giro: vacioANull(dto.giro),
    contacto: vacioANull(dto.contacto),
    email: vacioANull(dto.email),
    tel: vacioANull(dto.tel),
  };
}
