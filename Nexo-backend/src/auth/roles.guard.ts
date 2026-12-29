import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Rol } from '@prisma/client';

import { AuthenticatedUser } from './auth.types';
import { IS_PUBLIC_KEY } from './public.decorator';
import { ROLES_KEY, ROLES_POR_ACCION_KEY, SIN_DEMO_KEY } from './roles.decorator';

/**
 * Guard global de roles. Corre después del `JwtAuthGuard`, que deja el usuario.
 *
 * Acá sí corresponde un **403**: el usuario está identificado pero no tiene
 * permiso, y renovar el token no cambiaría nada.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const leer = <T>(clave: string): T | undefined =>
      this.reflector.getAllAndOverride<T | undefined>(clave, [
        context.getHandler(),
        context.getClass(),
      ]);

    if (leer<boolean>(IS_PUBLIC_KEY)) return true;

    const { user, body } = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser; body?: unknown }>();
    if (!user) throw new UnauthorizedException();

    const roles =
      rolesDeLaAccion(leer<Record<string, Rol[]>>(ROLES_POR_ACCION_KEY), body) ??
      leer<Rol[]>(ROLES_KEY) ??
      [];

    if (!roles.includes(user.rol)) throw new ForbiddenException();
    if (user.sid === null && leer<boolean>(SIN_DEMO_KEY)) {
      throw new ForbiddenException('No disponible en la demostración.');
    }

    return true;
  }
}

/** El guard corre antes que la validación: `body` puede ser cualquier cosa. */
function rolesDeLaAccion(
  porAccion: Record<string, Rol[]> | undefined,
  body: unknown,
): Rol[] | undefined {
  if (!porAccion) return undefined;

  const accion = (body as { action?: unknown } | null | undefined)?.action;
  return typeof accion === 'string' && Object.hasOwn(porAccion, accion)
    ? porAccion[accion]
    : undefined;
}
