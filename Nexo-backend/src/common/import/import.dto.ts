import { applyDecorators } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { IsEntero } from '../enteros';
import { IsFechaReal } from '../fechas';

/**
 * ============================================================================
 * Formato estándar de ingesta — D10
 * ----------------------------------------------------------------------------
 * Pagos y transferencias no se dan de alta por formulario: llegan de la
 * conciliación (banco, sistema de facturación). D10 dejó la ingesta como
 * entregable aparte "en cuanto se conozca el formato"; el formato real sigue sin
 * conocerse, así que se **define uno** y se documenta en `docs/tecnica/formato-ingesta.md`.
 *
 * Las tres reglas que lo hacen un formato y no un capricho:
 *
 *   1. **Los nombres de campo son los mismos que devuelve la API.** Lo que sale
 *      por `GET /api/pagos/` entra por `POST /api/pagos/import/` sin renombrar
 *      nada. Un export es un archivo de ingesta válido.
 *   2. **Fechas ISO `YYYY-MM-DD`**, montos **enteros** en CLP (D5, sin
 *      centavos), textos vacíos equivalentes a ausentes.
 *   3. **Clave natural obligatoria** — `document_type` + `folio_number` en
 *      pagos, `codigo_transferencia` en transferencias. Es lo que permite que
 *      reimportar el mismo archivo actualice en vez de duplicar. Sin clave no
 *      hay idempotencia, así que sin clave no hay importación.
 *
 * El día que aparezca el formato del proveedor real, lo que cambia es un
 * traductor de entrada; estos DTOs son el destino, no el origen.
 * ============================================================================
 */

/**
 * Tope de filas por request.
 *
 * La ingesta escribe de a una fila por `upsert` dentro de una transacción: un
 * archivo de 100.000 líneas tendría la transacción abierta minutos y bloquearía
 * la tabla que el dashboard consulta. 5.000 entra cómodo en el `statement
 * timeout` por defecto y obliga a que un volcado histórico se parta en trozos,
 * que es lo que uno quiere igual para poder reintentar sin repetir todo.
 */
export const MAX_FILAS_IMPORT = 5_000;

/** `"2026-08-14"`. El mismo formato en el que la API las devuelve. */
export const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

export const MENSAJE_FECHA =
  'Debe ser una fecha que exista, con el formato YYYY-MM-DD.';

/** Sin espacios en los bordes: " GM3 " y "GM3" son el mismo registro. */
function ClaveNatural(maximo: number): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value)),
    IsString({ message: 'Este campo debe ser texto.' }),
    MaxLength(maximo, { message: `No puede tener más de ${maximo} caracteres.` }),
    Matches(/\S/, { message: 'La clave natural no puede estar vacía.' }),
  );
}

/** Con el formato exacto y que exista en el calendario. */
function IsFechaDeIngesta(): PropertyDecorator {
  return applyDecorators(
    Matches(FECHA_ISO, { message: MENSAJE_FECHA }),
    IsFechaReal(MENSAJE_FECHA),
  );
}

/**
 * Campos que comparten pago y transferencia: el RUT del cliente como
 * **snapshot**.
 *
 * `cliente_id` NO se acepta del archivo. Quien exporta desde el banco no
 * conoce los ids de esta base, y aceptarlo permitiría colgar un pago del
 * cliente equivocado con un número. El vínculo lo resuelve el backend por RUT,
 * best-effort, igual que D9 en órdenes: si no matchea, la fila se importa con
 * `cliente_id = null` y queda para el diálogo de asignación.
 */
export abstract class FilaConClienteDto {
  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(20, { message: 'El RUT no puede tener más de 20 caracteres.' })
  cliente_rut?: string;
}

export class ImportPagoDto extends FilaConClienteDto {
  // ── Clave natural ─────────────────────────────────────────────────────────
  /** `RECIBO` es el de los pagos escritos a mano en Nexo: un archivo los pisaría. */
  @ClaveNatural(40)
  @Matches(/^(?!recibo$)/i, {
    message: 'RECIBO está reservado para los pagos registrados a mano en Nexo: no se importan.',
  })
  document_type: string;

  @ClaveNatural(40)
  folio_number: string;

  // ── Datos del pago ────────────────────────────────────────────────────────
  @IsFechaDeIngesta()
  date: string;

  @IsEntero({ message: 'El monto debe ser un número entero de pesos (sin decimales).' })
  @Min(0, { message: 'El monto no puede ser negativo.' })
  credit: number;

  @IsOptional()
  @IsFechaDeIngesta()
  entry_date?: string;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(150, { message: 'No puede tener más de 150 caracteres.' })
  entry_user?: string;

  @IsOptional()
  @IsFechaDeIngesta()
  expiration_date?: string;

  // ── Voucher del sistema de facturación ────────────────────────────────────
  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(20, { message: 'No puede tener más de 20 caracteres.' })
  voucher_rut?: string;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(20, { message: 'No puede tener más de 20 caracteres.' })
  voucher_type?: string;

  @IsOptional()
  @IsEntero({ message: 'Este campo debe ser un número entero.' })
  voucher_number?: number;

  @IsOptional()
  @IsEntero({ message: 'Este campo debe ser un número entero.', smallint: true })
  fiscal_year?: number;
}

export class ImportTransferenciaDto extends FilaConClienteDto {
  // ── Clave natural ─────────────────────────────────────────────────────────
  @ClaveNatural(80)
  codigo_transferencia: string;

  // ── Datos de la transferencia ─────────────────────────────────────────────
  @IsFechaDeIngesta()
  fecha: string;

  @IsEntero({ message: 'El monto debe ser un número entero de pesos (sin decimales).' })
  @Min(0, { message: 'El monto no puede ser negativo.' })
  monto: number;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(20, { message: 'No puede tener más de 20 caracteres.' })
  rut_transferencia?: string;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(200, { message: 'No puede tener más de 200 caracteres.' })
  nombre?: string;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(120, { message: 'No puede tener más de 120 caracteres.' })
  banco_origen?: string;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(60, { message: 'No puede tener más de 60 caracteres.' })
  cuenta_destino?: string;

  @IsOptional()
  @IsString({ message: 'Este campo debe ser texto.' })
  @MaxLength(40, { message: 'No puede tener más de 40 caracteres.' })
  estado?: string;

  /**
   * `voucher_generado` **no se importa**: lo produce `generar_voucher`
   * (`transferencias.voucher.ts`). Aceptarlo del archivo dejaría entrar folios
   * de cualquier origen en la columna donde la app promete que solo hay folios
   * que emitió ella.
   */
}

/**
 * Cuerpo de `POST /api/{pagos|transferencias}/import/`.
 *
 * Va envuelto en `{ items: [...] }` y no como array pelado a propósito: deja
 * lugar para metadatos del lote (origen del archivo, período conciliado, modo
 * de prueba) sin romper a nadie el día que hagan falta. Un array pelado en la
 * raíz no se puede extender.
 *
 * Los errores salen con la ruta del elemento —`items.3.credit`—, que es lo que
 * hace `flattenValidationErrors()` con los DTO anidados: quien manda un archivo
 * de 500 filas necesita saber cuál falló.
 */
export class ImportPagosDto {
  @IsArray({ message: 'Este campo debe ser una lista.' })
  @ArrayMinSize(1, { message: 'El archivo no trae ninguna fila.' })
  @ArrayMaxSize(MAX_FILAS_IMPORT, {
    message: `No se pueden importar más de ${MAX_FILAS_IMPORT} filas por vez. Partí el archivo.`,
  })
  @ValidateNested({ each: true })
  @Type(() => ImportPagoDto)
  items: ImportPagoDto[];
}

export class ImportTransferenciasDto {
  @IsArray({ message: 'Este campo debe ser una lista.' })
  @ArrayMinSize(1, { message: 'El archivo no trae ninguna fila.' })
  @ArrayMaxSize(MAX_FILAS_IMPORT, {
    message: `No se pueden importar más de ${MAX_FILAS_IMPORT} filas por vez. Partí el archivo.`,
  })
  @ValidateNested({ each: true })
  @Type(() => ImportTransferenciaDto)
  items: ImportTransferenciaDto[];
}

/**
 * Respuesta de las dos rutas de ingesta.
 *
 * `sin_cliente` es el número que le importa a operaciones: son las filas que
 * quedaron sin vincular porque su RUT no está en `clientes`. No es un error
 * —la fila se guardó igual— pero es trabajo pendiente en la pantalla de
 * asignación, y sin este contador nadie se enteraría de que existe.
 */
export interface ResultadoImport {
  recibidos: number;
  creados: number;
  actualizados: number;
  sin_cliente: number;
}
