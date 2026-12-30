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

import { AuthenticatedUser, BODEGA, CurrentUser, FINANZAS, Roles, veCostos } from '../auth';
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
import { PrismaService } from '../prisma/prisma.service';
import { AccionCompraDto, CompraWriteDto, RecepcionDto } from './compra.dto';
import { COLUMNAS_COMPRAS, ComprasService } from './compras.service';
import { listadoDeRecepciones } from './recepciones';

/** Quien no ve costos tampoco puede averiguar, filtrando, qué compras se deben. */
const filtrosDe = (query: RawQuery, usuario: AuthenticatedUser): RawQuery =>
  veCostos(usuario) ? query : { ...query, por_pagar: undefined };

/** `/api/compras/`: borrador, enviada, recibida en parte, recibida o anulada. */
@Roles('admin', 'bodega', 'finanzas')
@Controller('compras')
export class ComprasController {
  constructor(private readonly compras: ComprasService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.compras.listado.pagina(filtrosDe(query, usuario), pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery, @CurrentUser() usuario: AuthenticatedUser) {
    return this.compras.listado.ids(filtrosDe(query, usuario));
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
    comoAdjunto(res, nombreConFecha('compras', 'csv'), CSV_CONTENT_TYPE);
    return new StreamableFile(this.compras.listado.csv(dto.selected_ids, COLUMNAS_COMPRAS, usuario));
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.compras.listado.uno(id, usuario);
  }

  @Roles(...BODEGA)
  @Post()
  crear(@Body() dto: CompraWriteDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.compras.crear(dto, usuario);
  }

  @Roles(...BODEGA)
  @Put(':id')
  actualizar(
    @Param('id', IdPipe) id: number,
    @Body() dto: CompraWriteDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.compras.actualizar(id, dto, usuario);
  }

  /** Enviar compromete plata: solo administración. */
  @Roles('admin')
  @Post(':id/accion')
  @HttpCode(200)
  accion(
    @Param('id', IdPipe) id: number,
    @Body() dto: AccionCompraDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.compras[dto.accion](id, usuario);
  }

  @Roles(...BODEGA)
  @Post(':id/recepciones')
  recibir(
    @Param('id', IdPipe) id: number,
    @Body() dto: RecepcionDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.compras.recibir(id, dto, usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number) {
    return this.compras.eliminar(id);
  }
}

/** `/api/recepciones/`: el historial de llegadas. Se crean desde la compra. */
@Roles('admin', 'bodega', 'finanzas')
@Controller('recepciones')
export class RecepcionesController {
  private readonly listado: ReturnType<typeof listadoDeRecepciones>;

  constructor(prisma: PrismaService) {
    this.listado = listadoDeRecepciones(prisma);
  }

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.listado.pagina(query, pagina, usuario);
  }
}
