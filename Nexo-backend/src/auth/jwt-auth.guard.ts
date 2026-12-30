import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuthService } from './auth.service';
import { AuthenticatedUser } from './auth.types';
import { IS_PUBLIC_KEY } from './public.decorator';

interface RequestWithUser {
  headers: Record<string, string | string[] | undefined>;
  user?: AuthenticatedUser;
}

/**
 * ============================================================================
 * Guard global de JWT — Fase 3
 * ----------------------------------------------------------------------------
 * Protege TODA la app salvo lo marcado con `@Public()` (`/api/token/*`,
 * `/api/demo/*` y `/api/health`).
 *
 * ⚠️ Nunca devuelve `false`: cuando un guard devuelve `false`, Nest lanza un
 * `ForbiddenException` (**403**) y el auto-refresh del frontend —que se dispara
 * únicamente con **401**— nunca correría (ROADMAP §3.3 y la nota de
 * `DrfExceptionFilter`). Por eso todos los caminos de rechazo lanzan
 * `UnauthorizedException` a mano.
 *
 * En la demo también hace falta una sesión: se obtiene en `/api/demo/entrar/`.
 * ============================================================================
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = extractBearer(request.headers?.authorization);

    if (!token) {
      throw new UnauthorizedException(
        'Las credenciales de autenticación no se proveyeron.',
      );
    }

    request.user = await this.auth.autenticar(token);
    return true;
  }
}

/**
 * `Authorization: Bearer <token>`. El esquema se compara sin distinguir
 * mayúsculas (httpx no lo normaliza y algún proxy podría reescribirlo).
 */
function extractBearer(header: string | string[] | undefined): string | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== 'string') return null;

  const [scheme, token, ...resto] = raw.trim().split(/\s+/);
  if (resto.length > 0) return null;
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;

  return token;
}
