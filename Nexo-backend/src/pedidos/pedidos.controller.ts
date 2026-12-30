import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Response } from 'express';

import {
  AuthenticatedUser,
  BODEGA,
  CurrentUser,
  FINANZAS,
  OFICINA,
  Roles,
  RolesPorAccion,
  VENTAS,
} from '../auth';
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
import { AccionPedidoDto, PedidoWriteDto } from './pedido.dto';
import { COLUMNAS_PEDIDOS, PedidosService } from './pedidos.service';

/** `/api/pedidos/`: desde que el cliente pide hasta que recibe. */
@Roles(...OFICINA)
@Controller('pedidos')
export class PedidosController {
  constructor(private readonly pedidos: PedidosService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.pedidos.listado.pagina(query, pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery) {
    return this.pedidos.listado.ids(query);
  }

  @Roles(...FINANZAS)
  @Post('bulk-action')
  @HttpCode(200)
  exportar(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.action !== 'exportar_csv') throw accionNoSoportada(dto.action);
    comoAdjunto(res, nombreConFecha('pedidos', 'csv'), CSV_CONTENT_TYPE);
    return new StreamableFile(this.pedidos.listado.csv(dto.selected_ids, COLUMNAS_PEDIDOS, usuario));
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.pedidos.listado.uno(id, usuario);
  }

  @Roles(...VENTAS)
  @Post()
  crear(@Body() dto: PedidoWriteDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.pedidos.crear(dto, usuario);
  }

  @Roles(...VENTAS)
  @Put(':id')
  actualizar(
    @Param('id', IdPipe) id: number,
    @Body() dto: PedidoWriteDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.pedidos.actualizar(id, dto, usuario);
  }

  /** Vender es de ventas; preparar y recibir de vuelta, de bodega. */
  @Roles('admin')
  @RolesPorAccion({ confirmar: VENTAS, anular: VENTAS, preparar: BODEGA, entregar: BODEGA, devolver: BODEGA })
  @Post(':id/accion')
  @HttpCode(200)
  accion(
    @Param('id', IdPipe) id: number,
    @Body() dto: AccionPedidoDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.pedidos[dto.action](id, usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number) {
    return this.pedidos.eliminar(id);
  }
}
