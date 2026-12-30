import { soloFecha } from '../common';

/**
 * ============================================================================
 * Vouchers simulados — cierre de R2 como maqueta
 * ----------------------------------------------------------------------------
 * `generar_voucher` / `eliminar_voucher` deberían emitir y anular documentos
 * tributarios contra un sistema externo de facturación (probablemente
 * Defontana). Ese sistema **no existe todavía**: no hay API documentada, ni
 * credenciales, ni contrato de respuesta. Hasta la Fase 9 las dos acciones
 * respondían 501.
 *
 * Decisión (2026-09-01): para el MVP se simulan acá, con una condición — que
 * **nadie pueda confundir un folio simulado con uno real**. De ahí el prefijo
 * `SIM-` en lo que se persiste y el `(SIMULADO)` en el tipo de documento que
 * ve el usuario en el diálogo. El folio queda marcado en la base, en la tabla,
 * en el CSV exportado y en pantalla: los cuatro lugares donde alguien podría
 * leerlo y creerlo bueno.
 *
 * El día que exista la integración real, este archivo se borra entero y el
 * servicio llama a la API externa. Lo único que sobrevive es la forma de la
 * respuesta, que la fija el frontend (`TransferActionsState`) y está en el
 * ROADMAP §3.9.
 *
 * ── Qué se persiste y qué no ────────────────────────────────────────────────
 * Solo `transferencias.voucher_generado`, que es la única columna cuyo dueño es
 * esta acción (lo dice el schema). `documento_pagado`, `documento_venta` y
 * `documento_vencimiento` **no se tocan**: llegan de la conciliación bancaria y
 * pueden venir cargadas por razones que no tienen nada que ver con el voucher.
 * Un `eliminar_voucher` que las limpiara borraría datos ajenos.
 *
 * Los demás campos del diálogo (tipo, vencimiento, monto) se derivan de la
 * transferencia en cada llamada. Son deterministas: volver a generar el voucher
 * de la misma transferencia muestra exactamente lo mismo.
 * ============================================================================
 */

/** Marca que hace inconfundible un folio de maqueta. */
export const PREFIJO_SIMULADO = 'SIM';

/**
 * Base del correlativo. Solo sirve para que el número no se lea como "el id de
 * la fila": un folio `100003` parece un folio, un folio `3` parece un contador
 * de pruebas.
 *
 * Deriva del id y no de una secuencia porque tiene que ser **estable**: si el
 * número cambiara en cada llamada, regenerar el voucher de una transferencia
 * ya emitida produciría un folio distinto para el mismo documento.
 */
const BASE_CORRELATIVO = 100_000;

/** Días entre la fecha de la transferencia y el vencimiento del documento. */
const DIAS_DE_VENCIMIENTO = 30;

export interface TransferenciaParaVoucher {
  id: number;
  fecha: Date;
  monto: number;
  voucher_generado: string | null;
}

export interface VoucherSimulado {
  /** Lo que se guarda en `transferencias.voucher_generado`. */
  folio: string;
  /** El correlativo pelado — el frontend lo pinta como número. */
  numero: number;
  tipoDeDocumento: string;
  vencimiento: string;
  monto: number;
}

/** `id=3`, fecha 2026-05-04 → `SIM-2026-100003`. */
export function simularVoucher(
  transferencia: TransferenciaParaVoucher,
): VoucherSimulado {
  const numero = BASE_CORRELATIVO + transferencia.id;
  const anio = transferencia.fecha.getUTCFullYear();

  return {
    folio: `${PREFIJO_SIMULADO}-${anio}-${numero}`,
    numero,
    // Va en el tipo y no solo en el folio porque el diálogo del frontend
    // muestra los dos campos, y el tipo es el que se lee como etiqueta.
    tipoDeDocumento: 'BOLETA (SIMULADO)',
    vencimiento: vencimiento(transferencia.fecha),
    monto: transferencia.monto,
  };
}

/**
 * Respuesta de `generar_voucher` — ROADMAP §3.9. Las claves y sus tipos los fija
 * `TransferActionsState._accion_generar_voucher()`: `pay_document_voucher`,
 * `document_number` y `document_amount` se pintan con `.to_string()` sobre un
 * `int`, así que tienen que salir como números y no como texto.
 */
export function respuestaGenerar(
  voucher: VoucherSimulado,
  yaExistia: boolean,
): Record<string, unknown> {
  return {
    message: yaExistia
      ? `La transferencia ya tenía el voucher ${voucher.folio}. Documento simulado: no se emitió nada en el sistema de facturación.`
      : `Voucher ${voucher.folio} generado. Documento simulado: no se emitió nada en el sistema de facturación.`,
    // Texto y no booleano: el diálogo lo pinta tal cual en un `rx.text`.
    pay_document_successful: 'Sí (simulado)',
    pay_document_voucher: voucher.numero,
    document_type: voucher.tipoDeDocumento,
    document_number: voucher.numero,
    document_expiration: voucher.vencimiento,
    document_amount: voucher.monto,
    elementos_seleccionados: 1,
  };
}

/** Respuesta de `eliminar_voucher` — ROADMAP §3.9. */
export function respuestaEliminar(
  folioAnterior: string | null,
): Record<string, unknown> {
  const hubo = folioAnterior !== null && folioAnterior !== '';

  return {
    message: hubo
      ? `Voucher ${folioAnterior} eliminado.`
      : 'La transferencia no tenía voucher.',
    mensaje: hubo
      ? 'Se borró el folio de la transferencia. Al ser un documento simulado, no hay nada que anular en el sistema de facturación.'
      : 'No había ningún folio que borrar.',
    result: hubo ? 'Eliminado' : 'Sin cambios',
    elementos_seleccionados: 1,
  };
}

/**
 * Fecha de la transferencia + 30 días, en UTC.
 *
 * UTC igual que `soloFecha()`: es el mismo hueco de zona horaria que la Fase 2
 * dejó abierto para toda la app y que se cierra de una vez, no campo por campo.
 */
function vencimiento(fecha: Date): string {
  const vence = new Date(fecha);
  vence.setUTCDate(vence.getUTCDate() + DIAS_DE_VENCIMIENTO);
  return soloFecha(vence) ?? '';
}
