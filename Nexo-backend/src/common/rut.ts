/**
 * ============================================================================
 * RUT — normalización y búsqueda
 * ----------------------------------------------------------------------------
 * Vivía en `ordenes.service.ts`, donde nació con D9 (resolver `cliente_id` por
 * RUT en cada escritura de orden). Se mudó acá cuando la ingesta de pagos y
 * transferencias (D10) necesitó exactamente lo mismo: los tres módulos reciben
 * un RUT como texto libre y tienen que encontrar al cliente sin poder confiar
 * en cómo está escrito.
 * ============================================================================
 */

/** Parte un RUT en cuerpo y dígito verificador, o `null` si no tiene esa forma. */
function partirRut(rut: string): { cuerpo: string; dv: string } | null {
  const partes = /^0*(\d+)-?([\dK])$/.exec(rut.replace(/[.\s]/g, '').toUpperCase());
  return partes && { cuerpo: partes[1], dv: partes[2] };
}

function conPuntos(cuerpo: string): string {
  return cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * La única forma en que se guarda `clientes.rut`: `"16.204.579-K"`. Sin esto,
 * "1234567-8" y "1.234.567-8" esquivan el índice único y crean dos fichas.
 *
 * No comprueba el dígito verificador, y lo que no tiene forma de RUT se guarda
 * como vino (sin espacios en los bordes y en mayúscula).
 */
export function normalizarRut(rut: string): string {
  const partes = partirRut(rut);
  return partes ? `${conPuntos(partes.cuerpo)}-${partes.dv}` : rut.trim().toUpperCase();
}

/**
 * Los textos que hay que buscar para que un RUT, o un pedazo de RUT, aparezca
 * tanto si está guardado con puntos como sin ellos.
 *
 * De un pedazo no se sabe dónde caen los puntos ("1620" es parte de
 * "16.204.579-2"), así que se prueban las tres posiciones posibles.
 */
export function fragmentosDeRut(valor: string): string[] {
  const limpio = valor.replace(/[.\s]/g, '').toUpperCase();
  const partes = /^(\d+)(-?)([\dK]?)$/.exec(limpio);
  if (!partes) return [valor];
  // "08.291.711-K" se guarda sin el cero.
  if (/^0\d+-/.test(limpio)) {
    const sinCeros = partirRut(limpio) ? normalizarRut(limpio) : limpio.replace(/^0+(?=\d)/, '');
    return [...new Set([valor, ...fragmentosDeRut(sinCeros)])];
  }

  const fragmentos = new Set([valor, limpio]);
  if (valor.includes('.')) return [...fragmentos];

  const [, digitos, guion, dv] = partes;
  if (guion || dv === 'K') {
    fragmentos.add(`${digitos}-${dv}`);
    fragmentos.add(`${conPuntos(digitos)}-${dv}`);
    return [...fragmentos];
  }

  for (const cola of [0, 1, 2]) {
    const corte = limpio.length - cola;
    if (corte <= 0) continue;
    const resto = limpio.slice(corte);
    fragmentos.add(conPuntos(limpio.slice(0, corte)) + (resto && `.${resto}`));
  }
  // Completo y sin guion: el último dígito es el verificador.
  if (limpio.length >= 8) {
    const cuerpo = limpio.slice(0, -1);
    fragmentos.add(`${cuerpo}-${limpio.slice(-1)}`);
    fragmentos.add(`${conPuntos(cuerpo)}-${limpio.slice(-1)}`);
  }
  return [...fragmentos];
}

/**
 * Las formas en que el mismo RUT puede estar escrito en `clientes.rut`:
 * `"16204579-2"` y `"16.204.579-2"`, con el dígito verificador en mayúscula.
 *
 * De lo que no tiene forma de RUT, el valor que guarda `normalizarRut()` primero y
 * después el texto sin puntos ni espacios.
 *
 * No se inventan más variantes: alcanza con las dos que produce el frontend
 * (el formulario de cliente acepta las dos) y ambas entran por el índice único.
 * Un `replace()` en SQL sobre cada fila haría un seq scan de toda la tabla.
 */
export function variantesDeRut(rut: string): string[] {
  const partes = partirRut(rut);
  if (partes) {
    const { cuerpo, dv } = partes;
    return [`${cuerpo}-${dv}`, `${conPuntos(cuerpo)}-${dv}`];
  }

  // Pasaportes y similares: `normalizarRut()` les deja los espacios y los puntos.
  const limpio = rut.replace(/[.\s]/g, '').toUpperCase();
  if (limpio === '' || limpio === '-') return [];
  return [...new Set([normalizarRut(rut), limpio])];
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

  const clientes = await buscar([...candidatos]);
  for (const cliente of clientes) {
    for (const variante of variantesDeRut(cliente.rut)) mapa.set(variante, cliente.id);
  }
  // La escritura exacta manda: "AB1" y "A B1" pueden ser dos fichas.
  for (const cliente of clientes) mapa.set(cliente.rut, cliente.id);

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

/**
 * Si el dígito verificador corresponde. `null` cuando no tiene forma de RUT.
 * Solo sirve para avisar: un RUT con el dígito incorrecto se guarda igual.
 */
export function digitoVerificadorCorrecto(rut: string): boolean | null {
  const partes = partirRut(rut);
  if (!partes) return null;

  let suma = 0;
  [...partes.cuerpo].reverse().forEach((digito, i) => {
    suma += Number(digito) * (2 + (i % 6));
  });
  const resto = 11 - (suma % 11);
  const esperado = resto === 11 ? '0' : resto === 10 ? 'K' : String(resto);
  return esperado === partes.dv;
}
