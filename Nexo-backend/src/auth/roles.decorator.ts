import { SetMetadata } from '@nestjs/common';
import { Rol } from '@prisma/client';

export const ROLES_KEY = 'nexo:roles';
export const ROLES_POR_ACCION_KEY = 'nexo:roles_por_accion';
export const SIN_DEMO_KEY = 'nexo:sin_demo';

/** Para lo que necesita cualquiera que haya entrado, como los catálogos. */
export const TODOS_LOS_ROLES = Object.values(Rol);

/**
 * Quién puede usar un handler, o todos los de un controlador. El del handler
 * reemplaza al de la clase.
 *
 * Es obligatorio: una ruta sin `@Roles()` ni `@Public()` responde 403 a todos.
 */
export const Roles = (...roles: Rol[]) => SetMetadata(ROLES_KEY, roles);

/**
 * Para `bulk-action`, donde una misma ruta suma, exporta o imprime según
 * `body.action`. Una acción que no esté acá usa los roles de `@Roles()`, y el
 * handler la rechaza con el 400 de siempre.
 */
export const RolesPorAccion = (roles: Record<string, Rol[]>) =>
  SetMetadata(ROLES_POR_ACCION_KEY, roles);

/** Exige una cuenta: el visitante anónimo de `AUTH_MODE=demo` recibe 403. */
export const SinDemo = () => SetMetadata(SIN_DEMO_KEY, true);
