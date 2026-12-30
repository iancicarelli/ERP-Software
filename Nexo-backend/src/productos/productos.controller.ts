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

import { AuthenticatedUser, BODEGA, CurrentUser, Roles, VENTAS, veCostos } from '../auth';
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
import { ProductoWriteDto } from './producto.dto';
import {
  COLUMNAS_PRODUCTOS,
  COLUMNAS_PRODUCTOS_CON_COSTO,
  ProductosService,
} from './productos.service';

/** `/api/productos/`: el catálogo, con su stock. */
@Roles(...new Set([...BODEGA, ...VENTAS]))
@Controller('productos')
export class ProductosController {
  constructor(private readonly productos: ProductosService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.productos.listado.pagina(query, pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery) {
    return this.productos.listado.ids(query);
  }

  @Post('bulk-action')
  @HttpCode(200)
  exportar(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.action !== 'exportar_csv') throw accionNoSoportada(dto.action);
    comoAdjunto(res, nombreConFecha('productos', 'csv'), CSV_CONTENT_TYPE);
    const columnas = veCostos(usuario) ? COLUMNAS_PRODUCTOS_CON_COSTO : COLUMNAS_PRODUCTOS;
    return new StreamableFile(this.productos.listado.csv(dto.selected_ids, columnas, usuario));
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.productos.listado.uno(id, usuario);
  }

  @Roles(...BODEGA)
  @Post()
  crear(@Body() dto: ProductoWriteDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.productos.crear(dto, usuario);
  }

  @Roles(...BODEGA)
  @Put(':id')
  actualizar(
    @Param('id', IdPipe) id: number,
    @Body() dto: ProductoWriteDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.productos.actualizar(id, dto, usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.productos.eliminar(id, usuario);
  }
}
