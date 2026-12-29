import { Prisma } from '@prisma/client';

import { AuthenticatedUser } from '../auth';

/**
 * Qué órdenes alcanza a ver cada uno: el técnico, solo las que tiene asignadas;
 * el resto, todas. Un técnico sin ficha en `tecnicos` no ve ninguna.
 *
 * Toda consulta de órdenes a la que llegue un técnico tiene que pasar por acá.
 */
export function alcanceDeOrdenes(
  usuario: AuthenticatedUser | undefined,
): { tecnico?: Prisma.TecnicoNullableScalarRelationFilter } {
  return usuario?.rol === 'tecnico' ? { tecnico: { is: { usuario_id: usuario.id } } } : {};
}

/** El `where` de los filtros más el alcance, sin que uno pueda pisar al otro. */
export function conAlcance(
  where: Prisma.OrdenTrabajoWhereInput,
  usuario: AuthenticatedUser | undefined,
): Prisma.OrdenTrabajoWhereInput {
  return usuario?.rol === 'tecnico' ? { AND: [where, alcanceDeOrdenes(usuario)] } : where;
}
