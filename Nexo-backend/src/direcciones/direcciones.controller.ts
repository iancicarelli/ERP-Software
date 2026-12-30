import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';

import { AuthenticatedUser, CurrentUser, FINANZAS, Roles, VENTAS } from '../auth';
import { IdPipe, Pagination, PaginationParams, RawQuery } from '../common';
import { DireccionesService } from './direcciones.service';
import { DireccionWriteDto } from './dto/direccion.dto';

/** `/api/direcciones/`: a dónde se entrega. */
@Roles(...new Set([...VENTAS, ...FINANZAS]))
@Controller('direcciones')
export class DireccionesController {
  constructor(private readonly direcciones: DireccionesService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.direcciones.listado.pagina(query, pagina, usuario);
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.direcciones.listado.uno(id, usuario);
  }

  @Roles(...VENTAS)
  @Post()
  async crear(@Body() dto: DireccionWriteDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.direcciones.listado.uno(await this.direcciones.crear(dto), usuario);
  }

  @Roles(...VENTAS)
  @Put(':id')
  async actualizar(
    @Param('id', IdPipe) id: number,
    @Body() dto: DireccionWriteDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.direcciones.listado.uno(await this.direcciones.actualizar(id, dto), usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number) {
    return this.direcciones.eliminar(id);
  }
}
