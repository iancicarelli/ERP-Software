import { Body, ConflictException, Controller, Delete, Get, HttpCode, Module, Param, Post, Put } from '@nestjs/common';
import type { Rol } from '@prisma/client';

import { OFICINA, Roles } from '../auth';
import {
  borrarOExplicar,
  IdPipe,
  paginated,
  Pagination,
  PaginationParams,
  Referencia,
  Texto,
  traducirErrorDePrisma,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';

export class ZonaDto {
  @Texto(120)
  zona: string;
}

export class SectorDto {
  @Texto(120)
  sector: string;

  @Referencia('una zona')
  zona: number;
}

async function guardar<T>(operacion: Promise<T>): Promise<T> {
  try {
    return await operacion;
  } catch (error) {
    throw traducirErrorDePrisma(error);
  }
}

/** Zonas de reparto. */
@Roles(...OFICINA)
@Controller('zonas')
export class ZonasController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(@Pagination() { skip, take }: PaginationParams) {
    const [count, filas] = await this.prisma.$transaction([
      this.prisma.zona.count(),
      this.prisma.zona.findMany({
        include: { sectores: { orderBy: { sector: 'asc' } } },
        orderBy: { zona: 'asc' },
        skip,
        take,
      }),
    ]);
    return paginated(count, filas.map((z) => ({
      id: z.id,
      zona: z.zona,
      comunas: z.sectores.map(({ id, sector }) => ({ id, sector })),
    })));
  }

  @Roles('admin')
  @Post()
  crear(@Body() dto: ZonaDto) {
    return guardar(this.prisma.zona.create({ data: dto }));
  }

  @Roles('admin')
  @Put(':id')
  actualizar(@Param('id', IdPipe) id: number, @Body() dto: ZonaDto) {
    return guardar(this.prisma.zona.update({ where: { id }, data: dto }));
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number) {
    return borrarOExplicar(
      this.prisma.zona.deleteMany({ where: { id } }),
      'No se puede eliminar: la zona tiene comunas.',
    );
  }
}

/** Comunas. En la base y en la API se llaman sectores. */
@Roles(...OFICINA)
@Controller('sectores')
export class SectoresController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listar(@Pagination() { skip, take }: PaginationParams) {
    const [count, filas] = await this.prisma.$transaction([
      this.prisma.sector.count(),
      this.prisma.sector.findMany({ include: { zona: true }, orderBy: { sector: 'asc' }, skip, take }),
    ]);
    return paginated(count, filas.map((s) => ({
      id: s.id,
      sector: s.sector,
      zona: s.zona_id,
      zona_str: s.zona.zona,
    })));
  }

  @Roles('admin')
  @Post()
  crear(@Body() dto: SectorDto) {
    return guardar(this.prisma.sector.create({ data: { sector: dto.sector, zona_id: dto.zona } }));
  }

  @Roles('admin')
  @Put(':id')
  actualizar(@Param('id', IdPipe) id: number, @Body() dto: SectorDto) {
    return guardar(
      this.prisma.sector.update({ where: { id }, data: { sector: dto.sector, zona_id: dto.zona } }),
    );
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  async eliminar(@Param('id', IdPipe) id: number): Promise<void> {
    // La base dejaría la dirección sin comuna y el despacho sin zona.
    if (await this.prisma.direccion.count({ where: { sector_id: id } })) {
      throw new ConflictException('No se puede eliminar: la comuna tiene direcciones de clientes.');
    }
    await this.prisma.sector.deleteMany({ where: { id } });
  }
}

/** Las personas que se eligen en los formularios. Sin datos de su cuenta. */
function personas(ruta: string, rol: Rol) {
  @Roles(...OFICINA)
  @Controller(ruta)
  class PersonasController {
    constructor(private readonly prisma: PrismaService) {}

    @Get()
    async listar() {
      const filas = await this.prisma.usuario.findMany({
        where: { rol, is_active: true },
        select: { id: true, username: true, nombre: true, vehiculo: true },
        orderBy: [{ nombre: 'asc' }, { username: 'asc' }],
      });
      return paginated(
        filas.length,
        filas.map(({ id, username, nombre, vehiculo }) => ({ id, nombre: nombre || username, vehiculo })),
      );
    }
  }
  return PersonasController;
}

@Module({
  controllers: [
    ZonasController,
    SectoresController,
    personas('vendedores', 'vendedor'),
    personas('repartidores', 'repartidor'),
  ],
})
export class ZonasModule {}
