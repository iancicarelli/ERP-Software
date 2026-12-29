/**
 * `""` → `null`. El frontend manda cadena vacía en los opcionales sin completar;
 * guardarla haría que `email = ''` y `email IS NULL` fueran cosas distintas.
 *
 * `null` y `undefined` pasan tal cual: el primero borra el dato y el segundo le
 * dice a Prisma que no toque la columna.
 */
export function vacioANull(valor: string | null | undefined): string | null | undefined {
  if (valor === undefined || valor === null) return valor;
  const limpio = valor.trim();
  return limpio === '' ? null : limpio;
}
