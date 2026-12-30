import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res, StreamableFile } from '@nestjs/common';
import { Response } from 'express';

import { AuthenticatedUser, BODEGA, CurrentUser, Roles, RolesPorAccion } from '../auth';
import {
  accionNoSoportada,
  BulkActionDto,
  comoAdjunto,
  CSV_CONTENT_TYPE,
  IdPipe,
  nombreConFecha,
  Pagination,
  PaginationParams,
  RawQuery,
} from '../common';
import { AccionDespachoDto, DespachoCreateDto, DespachoUpdateDto, NotaDespachoDto } from './despacho.dto';
import { alcance, COLUMNAS_DESPACHOS, DespachosService } from './despachos.service';
import { numeroDeGuia } from './guia';

/** `/api/despachos/`. Un repartidor solo alcanza los suyos: lo ajeno es 404. */
@Roles('admin', 'bodega', 'vendedor', 'repartidor')
@Controller('despachos')
export class DespachosController {
  constructor(private readonly despachos: DespachosService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.despachos.listado.pagina(query, pagina, usuario, alcance(usuario));
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery, @CurrentUser() usuario: AuthenticatedUser) {
    return this.despachos.listado.ids(query, alcance(usuario));
  }

  @RolesPorAccion({ exportar_csv: BODEGA })
  @Post('bulk-action')
  @HttpCode(200)
  async exportar(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.action === 'guias_pdf') {
      const pdf = await this.despachos.guias(dto.selected_ids, usuario);
      comoAdjunto(res, nombreConFecha('guias', 'pdf'), 'application/pdf');
      return new StreamableFile(pdf);
    }
    if (dto.action !== 'exportar_csv') throw accionNoSoportada(dto.action);
    comoAdjunto(res, nombreConFecha('despachos', 'csv'), CSV_CONTENT_TYPE);
    return new StreamableFile(this.despachos.listado.csv(dto.selected_ids, COLUMNAS_DESPACHOS, usuario));
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.despachos.listado.uno(id, usuario, alcance(usuario));
  }

  @Get(':id/guia')
  async guia(
    @Param('id', IdPipe) id: number,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pdf = await this.despachos.guias([id], usuario);
    comoAdjunto(res, `guia_${numeroDeGuia(id)}.pdf`, 'application/pdf');
    return new StreamableFile(pdf);
  }

  @Roles(...BODEGA)
  @Post()
  programar(@Body() dto: DespachoCreateDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.despachos.programar(dto, usuario);
  }

  @Roles(...BODEGA)
  @Put(':id')
  reprogramar(
    @Param('id', IdPipe) id: number,
    @Body() dto: DespachoUpdateDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.despachos.reprogramar(id, dto, usuario);
  }

  @Roles('admin', 'bodega', 'repartidor')
  @Post(':id/accion')
  @HttpCode(200)
  accion(
    @Param('id', IdPipe) id: number,
    @Body() dto: AccionDespachoDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.despachos.accion(id, dto, usuario);
  }

  @Post(':id/notas')
  anotar(
    @Param('id', IdPipe) id: number,
    @Body() dto: NotaDespachoDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.despachos.anotar(id, dto.nota, usuario);
  }
}
