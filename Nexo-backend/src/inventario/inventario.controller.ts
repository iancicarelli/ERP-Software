import { Body, Controller, Get, HttpCode, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { Response } from 'express';

import { AuthenticatedUser, BODEGA, CurrentUser, Roles, VENTAS } from '../auth';
import {
  accionNoSoportada,
  BulkActionDto,
  comoAdjunto,
  CSV_CONTENT_TYPE,
  nombreConFecha,
  Pagination,
  PaginationParams,
  RawQuery,
} from '../common';
import { AjusteDto } from './ajuste.dto';
import { COLUMNAS_MOVIMIENTOS, InventarioService } from './inventario.service';

/** `/api/movimientos/`: cada entrada, salida y ajuste de bodega. */
@Roles(...new Set([...BODEGA, ...VENTAS]))
@Controller('movimientos')
export class InventarioController {
  constructor(private readonly inventario: InventarioService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.inventario.listado.pagina(query, pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery) {
    return this.inventario.listado.ids(query);
  }

  @Roles(...BODEGA)
  @Post()
  ajustar(@Body() dto: AjusteDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.inventario.ajustar(dto, usuario);
  }

  @Roles(...BODEGA)
  @Post('bulk-action')
  @HttpCode(200)
  exportar(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.action !== 'exportar_csv') throw accionNoSoportada(dto.action);
    comoAdjunto(res, nombreConFecha('movimientos', 'csv'), CSV_CONTENT_TYPE);
    return new StreamableFile(
      this.inventario.listado.csv(dto.selected_ids, COLUMNAS_MOVIMIENTOS, usuario),
    );
  }
}
