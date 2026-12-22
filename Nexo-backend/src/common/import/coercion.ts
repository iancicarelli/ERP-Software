/**
 * ============================================================================
 * Del formato de ingesta a las columnas — D10
 * ----------------------------------------------------------------------------
 * Tres conversiones, las mismas que hace cualquier write del sistema: `""` →
 * `null` en los textos opcionales, string ISO → `Date` en las fechas, y ausente
 * → `null`.
 * ============================================================================
 */

/**
 * `""` y `"  "` valen lo mismo que ausente.
 *
 * Un CSV convertido a JSON llena de cadenas vacías las celdas en blanco. Sin
 * esto, `banco_origen: ""` se guardaría como texto vacío y el filtro
 * `banco_origen` lo ofrecería como si fuera un banco.
 */
export function texto(valor: string | null | undefined): string | null {
  const limpio = valor?.trim();
  return limpio ? limpio : null;
}

/**
 * `"2026-08-14"` → `Date` a medianoche **UTC**.
 *
 * El `T00:00:00.000Z` es explícito: `new Date("2026-08-14")` ya interpreta UTC,
 * pero `new Date("2026-08-14 00:00")` interpreta hora local, y la diferencia
 * entre las dos formas corre la fecha un día para Chile. Las columnas son
 * `@db.Date` y `soloFecha()` las devuelve leyendo UTC, así que escribirlas en
 * UTC es lo que cierra el round-trip.
 */
export function fecha(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

export function fechaOpcional(iso: string | null | undefined): Date | null {
  return iso ? fecha(iso) : null;
}

/**
 * Se queda con la ÚLTIMA aparición de cada clave natural dentro del lote.
 *
 * Un archivo con la misma clave dos veces no es raro —un volcado que incluye
 * una corrección posterior— y sin deduplicar el `$transaction` haría dos upsert
 * sobre la misma fila: el resultado sería correcto, pero el conteo de
 * creados/actualizados mentiría. "La última gana" es además la semántica que
 * uno espera de un archivo leído de arriba abajo.
 */
export function porClaveNatural<T>(items: T[], clave: (item: T) => string): T[] {
  const ultimos = new Map<string, T>();
  for (const item of items) ultimos.set(clave(item), item);
  return [...ultimos.values()];
}
