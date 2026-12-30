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

import { AuthenticatedUser, CurrentUser, FINANZAS, Roles, VENTAS } from '../auth';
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
import { COLUMNAS_CLIENTES, ClientesService } from './clientes.service';
import { ClienteWriteDto } from './dto/cliente.dto';

/** `/api/clientes/`: personas y empresas. */
@Roles(...new Set([...VENTAS, ...FINANZAS]))
@Controller('clientes')
export class ClientesController {
  constructor(private readonly clientes: ClientesService) {}

  @Get()
  listar(
    @Query() query: RawQuery,
    @Pagination() pagina: PaginationParams,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.clientes.listado.pagina(query, pagina, usuario);
  }

  @Get('all-ids')
  ids(@Query() query: RawQuery) {
    return this.clientes.listado.ids(query);
  }

  /** Son datos personales de toda la cartera: no lo exporta cualquiera. */
  @Roles(...FINANZAS)
  @Post('bulk-action')
  @HttpCode(200)
  exportar(
    @Body() dto: BulkActionDto,
    @CurrentUser() usuario: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (dto.action !== 'exportar_csv') throw accionNoSoportada(dto.action);
    comoAdjunto(res, nombreConFecha('clientes', 'csv'), CSV_CONTENT_TYPE);
    return new StreamableFile(this.clientes.listado.csv(dto.selected_ids, COLUMNAS_CLIENTES, usuario));
  }

  @Get(':id')
  obtener(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.clientes.listado.uno(id, usuario);
  }

  @Roles(...VENTAS)
  @Post()
  crear(@Body() dto: ClienteWriteDto, @CurrentUser() usuario: AuthenticatedUser) {
    return this.clientes.crear(dto, usuario);
  }

  @Roles(...VENTAS)
  @Put(':id')
  actualizar(
    @Param('id', IdPipe) id: number,
    @Body() dto: ClienteWriteDto,
    @CurrentUser() usuario: AuthenticatedUser,
  ) {
    return this.clientes.actualizar(id, dto, usuario);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  eliminar(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.clientes.eliminar(id, usuario);
  }
}
