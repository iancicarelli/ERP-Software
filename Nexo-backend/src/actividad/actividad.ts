import type { Prisma } from '@prisma/client';

/** Deja constancia de quién hizo qué, en la misma transacción que lo hizo. */
export async function registrarActividad(
  tx: Prisma.TransactionClient,
  /** `null` cuando no lo hizo una cuenta de Nexo. */
  usuario_id: number | null,
  texto: string,
  ruta?: string,
): Promise<void> {
  await tx.actividad.create({ data: { usuario_id, texto: texto.slice(0, 240), ruta } });
}
