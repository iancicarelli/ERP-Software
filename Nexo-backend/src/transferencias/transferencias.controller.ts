import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';

import { Roles } from '../auth';
import {
  accionNoSoportada,
  BulkActionDto,
  ImportTransferenciasDto,
  paginated,
  Pagination,
  PaginationParams,
  RawQuery,
} from '../common';
import { AsignarClienteDto } from './dto/transferencia.dto';
import { TransferenciasService } from './transferencias.service';

/**
 * ============================================================================
 * `/api/transferencias/` — Fase 8
 * ----------------------------------------------------------------------------
 * | Ruta | Método | Status | Consumido por |
 * |------|--------|--------|---------------|
 * | `/transferencias/` | GET | 200 | `TransferTableState`, `IndexTransferState` |
 * | `/transferencias/all-ids/` | GET | 200 | selección masiva |
 * | `/transferencias/bulk-action/` | POST | 200 | vouchers simulados (`TransferActionsState`) |
 * | `/transferencias/import/` | POST | 200 | ingesta (D10) — nadie del frontend |
 * | `/transferencias/{id}/` | PATCH | 200 | `TransferAssignClientState.save_assignment()` |
 * | `/transferencias/{id}/` | PUT | 200 | mismo handler — ver abajo |
 *
 * ⚠️ **PATCH y PUT hacen lo mismo, y eso es intencional.** El ROADMAP §3.7
 * anota la ruta como `PUT`, pero el frontend manda `PATCH`
 * (`method="PATCH"` en `transfer_assign_client_state.py`). Implementar solo el
 * PUT del papel dejaría el diálogo de asignar cliente contra un 404, y solo el
 * PATCH dejaría el contrato escrito sin cumplir.
 *
 * PATCH es además el verbo correcto: el cuerpo trae un solo campo y el resto de
 * la transferencia —importe, fecha, banco— se conserva. El PUT queda como alias
 * para no romper el contrato documentado; cuando se corrija el ROADMAP se borra
 * el decorador y nada más.
 *
 * `bulk-action` tiene dos acciones, `generar_voucher` y `eliminar_voucher`, y
 * las dos **simulan** el documento: no hay sistema externo de facturación que
 * llamar (R2). Los folios salen marcados con `SIM-` para que nadie los confunda
 * con un documento tributario real — ver `transferencias.voucher.ts`.
 *
 * ⚠️ `all-ids` va ANTES que `:id`: si no, Nest intentaría parsear "all-ids"
 * como entero. Hoy no colisiona —`:id` solo tiene PATCH/PUT— pero el orden se
 * respeta igual para que agregar un `GET /:id` mañana no rompa la selección
 * masiva de golpe.
 * ============================================================================
 */
@Roles('admin', 'finanzas', 'vendedor')
@Controller('transferencias')
export class TransferenciasController {
  constructor(private readonly transferencias: TransferenciasService) {}

  @Get()
  async listar(@Query() query: RawQuery, @Pagination() pagina: PaginationParams) {
    const [count, resultados] = await this.transferencias.listar(query, pagina);
    return paginated(count, resultados);
  }

  @Get('all-ids')
  async todosLosIds(@Query() query: RawQuery) {
    return { ids: await this.transferencias.todosLosIds(query) };
  }

  /**
   * `POST /api/transferencias/import/` — ingesta idempotente (D10).
   *
   * Ver la nota gemela en `pagos.controller.ts`: mismo formato, mismo 200,
   * misma respuesta de resumen. Va **antes** que `:id` por la razón de siempre
   * (si no, Nest intentaría parsear "import" como entero).
   */
  @Roles('admin', 'finanzas')
  @Post('import')
  @HttpCode(HttpStatus.OK)
  importar(@Body() dto: ImportTransferenciasDto) {
    return this.transferencias.importar(dto.items);
  }

  /**
   * `POST /api/transferencias/bulk-action/` — ROADMAP §3.9.
   *
   * Las dos acciones producen documentos **simulados**: no existe la
   * integración con el sistema externo de facturación (R2), así que el folio lo
   * inventa el backend con un prefijo `SIM-` que lo delata en la base, en la
   * tabla, en el CSV y en el diálogo. La justificación completa está en
   * `transferencias.voucher.ts`.
   *
   * El día que exista la API externa, esta ruta no cambia de forma: cambia de
   * dónde sale el folio.
   */
  @Roles('admin', 'finanzas')
  @Post('bulk-action')
  @HttpCode(HttpStatus.OK)
  async bulkAction(@Body() dto: BulkActionDto): Promise<Record<string, unknown>> {
    if (dto.action === 'generar_voucher') {
      return this.transferencias.generarVoucher(unSoloId(dto));
    }

    if (dto.action === 'eliminar_voucher') {
      return this.transferencias.eliminarVoucher(unSoloId(dto));
    }

    throw accionNoSoportada(dto.action);
  }

  @Roles('admin', 'finanzas')
  @Patch(':id')
  asignarCliente(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AsignarClienteDto,
  ) {
    return this.transferencias.asignarCliente(id, dto);
  }

  /**
   * Alias del PATCH de arriba, para cumplir el `PUT` del ROADMAP §3.7.
   *
   * Va como método propio y no como un segundo decorador sobre `asignarCliente`:
   * apilar `@Patch(':id')` y `@Put(':id')` en el mismo handler **no registra las
   * dos rutas** —Nest guarda un solo verbo por método y el segundo decorador
   * pisa al primero—, así que el PUT quedaría devolviendo 404 sin que nada lo
   * avise. Se verificó leyendo las rutas que mapea Nest al arrancar.
   */
  @Roles('admin', 'finanzas')
  @Put(':id')
  asignarClientePut(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AsignarClienteDto,
  ) {
    return this.transferencias.asignarCliente(id, dto);
  }
}

/**
 * Las dos acciones de voucher operan sobre **una** transferencia (ROADMAP §3.9)
 * y el frontend ya lo exige antes de llamar ("Seleccioná exactamente un
 * registro"). Se vuelve a validar acá porque el backend no puede confiar en esa
 * comprobación: con dos ids seleccionados, procesar solo el primero emitiría un
 * documento a espaldas del usuario y le diría que salió todo bien.
 *
 * 400 por campo, como el resto de los errores de cuerpo de la capa DRF.
 */
function unSoloId(dto: BulkActionDto): number {
  if (dto.selected_ids.length !== 1) {
    throw new BadRequestException({
      selected_ids: [
        'Esta acción procesa una sola transferencia por vez. ' +
          `Seleccionaste ${dto.selected_ids.length}.`,
      ],
    });
  }

  return dto.selected_ids[0];
}
