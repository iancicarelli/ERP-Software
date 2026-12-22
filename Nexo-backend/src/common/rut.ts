/**
 * ============================================================================
 * RUT — normalización para búsquedas
 * ----------------------------------------------------------------------------
 * Vivía en `ordenes.service.ts`, donde nació con D9 (resolver `cliente_id` por
 * RUT en cada escritura de orden). Se mudó acá cuando la ingesta de pagos y
 * transferencias (D10) necesitó exactamente lo mismo: los tres módulos reciben
 * un RUT como texto libre y tienen que encontrar al cliente sin poder confiar
 * en cómo está escrito.
 * ============================================================================
 */

/**
 * Las formas en que el mismo RUT puede estar escrito en `clientes.rut`:
 * `"16204579-2"` y `"16.204.579-2"`, con el dígito verificador en mayúscula.
 *
 * No se inventan más variantes: alcanza con las dos que produce el frontend
 * (el formulario de cliente acepta las dos) y ambas entran por el índice único.
 * Un `replace()` en SQL sobre cada fila haría un seq scan de toda la tabla.
 */
export function variantesDeRut(rut: string): string[] {
  const limpio = rut.replace(/[.\s]/g, '').toUpperCase().trim();
  if (limpio === '' || limpio === '-') return [];

  const [cuerpo, dv] = limpio.split('-');
  if (!dv || !/^\d+$/.test(cuerpo)) return [limpio];

  const conPuntos = cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  return [limpio, `${conPuntos}-${dv}`];
}

/**
 * Resuelve muchos RUT de una sola vez: `rut escrito como venga` → `cliente_id`.
 *
 * **Una query para todo el lote, no una por fila.** Un archivo de ingesta de
 * 5.000 pagos haría 5.000 SELECT si se reusara el `resolverClienteId()` de
 * órdenes, que está pensado para el alta de a una.
 *
 * El mapa se indexa por **todas** las variantes de cada RUT encontrado, así que
 * después se puede consultar con el texto crudo del archivo sin normalizarlo de
 * nuevo. Un RUT que no matchea simplemente no está en el mapa: la fila se
 * importa igual con `cliente_id = null` y su snapshot `cliente_rut` intacto —
 * es el caso de un pago de alguien que todavía no está dado de alta.
 */
export async function mapaDeClientesPorRut(
  buscar: (ruts: string[]) => Promise<Array<{ id: number; rut: string }>>,
  ruts: Array<string | null | undefined>,
): Promise<Map<string, number>> {
  const candidatos = new Set<string>();
  for (const rut of ruts) {
    if (rut) for (const variante of variantesDeRut(rut)) candidatos.add(variante);
  }

  const mapa = new Map<string, number>();
  if (candidatos.size === 0) return mapa;

  for (const cliente of await buscar([...candidatos])) {
    for (const variante of variantesDeRut(cliente.rut)) mapa.set(variante, cliente.id);
  }

  return mapa;
}

/** Busca el id de un cliente en el mapa, probando las dos escrituras del RUT. */
export function clienteIdDeRut(
  mapa: Map<string, number>,
  rut: string | null | undefined,
): number | null {
  if (!rut) return null;

  for (const variante of variantesDeRut(rut)) {
    const id = mapa.get(variante);
    if (id !== undefined) return id;
  }

  return null;
}
