import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Response } from 'express';

import { AuthenticatedUser, CurrentUser, FINANZAS, Roles } from '../auth';
import {
  accionNoSoportada,
  BulkActionDto,
  comoAdjunto,
  CSV_CONTENT_TYPE,
  IdPipe,
  ImportPagosDto,
  ImportTransferenciasDto,
  nombreConFecha,
  Pagination,
  PaginationParams,
  RawQuery,
} from '../common';
import { AsociarDto, PagoCreateDto, PagoProveedorDto } from './cobro.dto';
import { COLUMNAS_PAGOS_PROVEEDOR, PagosProveedoresService } from './pagos-proveedores.service';
import { COLUMNAS_PAGOS, PagosService } from './pagos.service';
import { COLUMNAS_TRANSFERENCIAS, TransferenciasService } from './transferencias.service';

/** `/api/pagos/`: lo que entró y a qué pedido corresponde. */
@Roles(...FINANZAS)
@Controller('pagos')
export class PagosController {
  constructor(private readonly pagos: PagosService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.pagos.listado.pagina(query, pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery) {
    return this.pagos.listado.ids(query);
  }

  @Post()
  registrar(@Body() dto: PagoCreateDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.pagos.registrar(dto, usuario);
  }

  @Post('import')
  @HttpCode(200)
  importar(@Body() dto: ImportPagosDto) {
    return this.pagos.importar(dto.items);
  }

  @Post('bulk-action')
  @HttpCode(200)
  exportar(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.action !== 'exportar_csv') throw accionNoSoportada(dto.action);
    comoAdjunto(res, nombreConFecha('pagos', 'csv'), CSV_CONTENT_TYPE);
    return new StreamableFile(this.pagos.listado.csv(dto.selected_ids, COLUMNAS_PAGOS, usuario));
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.pagos.listado.uno(id, usuario);
  }

  @Get(':id/sugerencias')
  sugerencias(@Param('id', IdPipe) id: number) {
    return this.pagos.sugerencias(id);
  }

  @Patch(':id')
  asociar(
    @Param('id', IdPipe) id: number,
    @Body() dto: AsociarDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.pagos.asociar(id, dto, usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number) {
    return this.pagos.eliminar(id);
  }
}

/** `/api/transferencias/`: llegan del banco por importación. */
@Roles(...FINANZAS)
@Controller('transferencias')
export class TransferenciasController {
  constructor(private readonly transferencias: TransferenciasService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.transferencias.listado.pagina(query, pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery) {
    return this.transferencias.listado.ids(query);
  }

  @Post('import')
  @HttpCode(200)
  importar(@Body() dto: ImportTransferenciasDto) {
    return this.transferencias.importar(dto.items);
  }

  @Post('bulk-action')
  @HttpCode(200)
  bulkAction(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    switch (dto.action) {
      case 'exportar_csv':
        comoAdjunto(res, nombreConFecha('transferencias', 'csv'), CSV_CONTENT_TYPE);
        return new StreamableFile(
          this.transferencias.listado.csv(dto.selected_ids, COLUMNAS_TRANSFERENCIAS, usuario),
        );
      case 'generar_voucher':
        return this.transferencias.generarVoucher(unSoloId(dto));
      case 'eliminar_voucher':
        return this.transferencias.eliminarVoucher(unSoloId(dto));
      default:
        throw accionNoSoportada(dto.action);
    }
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.transferencias.listado.uno(id, usuario);
  }

  @Get(':id/sugerencias')
  sugerencias(@Param('id', IdPipe) id: number) {
    return this.transferencias.sugerencias(id);
  }

  @Patch(':id')
  asociar(
    @Param('id', IdPipe) id: number,
    @Body() dto: AsociarDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.transferencias.asociar(id, dto, usuario);
  }
}

/** `/api/pagos-proveedores/`: lo que se paga por las compras. */
@Roles(...FINANZAS)
@Controller('pagos-proveedores')
export class PagosProveedoresController {
  constructor(private readonly pagos: PagosProveedoresService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.pagos.listado.pagina(query, pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery) {
    return this.pagos.listado.ids(query);
  }

  @Post()
  registrar(@Body() dto: PagoProveedorDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.pagos.registrar(dto, usuario);
  }

  @Post('bulk-action')
  @HttpCode(200)
  exportar(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.action !== 'exportar_csv') throw accionNoSoportada(dto.action);
    comoAdjunto(res, nombreConFecha('pagos_a_proveedores', 'csv'), CSV_CONTENT_TYPE);
    return new StreamableFile(this.pagos.listado.csv(dto.selected_ids, COLUMNAS_PAGOS_PROVEEDOR, usuario));
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number) {
    return this.pagos.eliminar(id);
  }
}

function unSoloId(dto: BulkActionDto): number {
  if (dto.selected_ids.length !== 1) {
    throw new BadRequestException({
      selected_ids: [`Esta acción procesa una transferencia por vez. Seleccionaste ${dto.selected_ids.length}.`],
    });
  }
  return dto.selected_ids[0];
}
