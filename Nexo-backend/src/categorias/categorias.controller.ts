import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthenticatedUser, BODEGA, CurrentUser, Roles, VENTAS } from '../auth';
import {
  borrarOExplicar,
  IdPipe,
  Listado,
  Pagination,
  PaginationParams,
  RawQuery,
  SiONo,
  Texto,
  traducirErrorDePrisma,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';

export class CategoriaDto {
  @Texto(80)
  nombre: string;

  @SiONo()
  activo?: boolean;
}

const INCLUDE = { _count: { select: { productos: true } } } satisfies Prisma.CategoriaInclude;
type Fila = Prisma.CategoriaGetPayload<{ include: typeof INCLUDE }>;

/** `/api/categorias/`: el rubro es un dato y se administra en pantalla. */
@Roles(...new Set([...BODEGA, ...VENTAS]))
@Controller('categorias')
export class CategoriasController {
  private readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.categoria,
      filtros: {
        search: { type: 'search', fields: ['nombre'] },
        activo: { type: 'boolean', field: 'activo' },
      },
      include: INCLUDE,
      orden: [{ nombre: 'asc' }],
      serializar: ({ _count, ...categoria }) => ({ ...categoria, productos: _count.productos }),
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
  async crear(@Body() dto: CategoriaDto, @CurrentUser() usuario: AuthenticatedUser) {
    const { id } = await this.guardar(this.prisma.categoria.create({ data: dto }));
    return this.listado.uno(id, usuario);
  }

  @Roles(...BODEGA)
  @Put(':id')
  async actualizar(
    @Param('id', IdPipe) id: number,
    @Body() dto: CategoriaDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    await this.listado.uno(id, usuario);
    await this.guardar(this.prisma.categoria.update({ where: { id }, data: dto }));
    return this.listado.uno(id, usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  async eliminar(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    await this.listado.uno(id, usuario);
    await borrarOExplicar(
      this.prisma.categoria.delete({ where: { id } }),
      'No se puede eliminar: la categoría tiene productos. Puedes desactivarla.',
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
