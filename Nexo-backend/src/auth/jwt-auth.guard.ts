import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuthService } from './auth.service';
import { ACCESS_TOKEN, AuthenticatedUser } from './auth.types';
import { DemoSessionService } from './demo-session.service';
import { IS_PUBLIC_KEY } from './public.decorator';

interface RequestWithUser {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  user?: AuthenticatedUser;
}

interface ResponseConHeaders {
  setHeader(nombre: string, valor: string | number): unknown;
}

/**
 * ============================================================================
 * Guard global de JWT — Fase 3
 * ----------------------------------------------------------------------------
 * Protege TODA la app salvo lo marcado con `@Public()` (`/api/token/*` y
 * `/api/health`).
 *
 * ⚠️ Nunca devuelve `false`: cuando un guard devuelve `false`, Nest lanza un
 * `ForbiddenException` (**403**) y el auto-refresh del frontend —que se dispara
 * únicamente con **401**— nunca correría (ROADMAP §3.3 y la nota de
 * `DrfExceptionFilter`). Por eso todos los caminos de rechazo lanzan
 * `UnauthorizedException` a mano.
 *
 * ── `AUTH_MODE=demo` ────────────────────────────────────────────────────────
 * Con el modo demo encendido, un request **sin token** no se rechaza: se le
 * abre una sesión de demostración con presupuesto acotado
 * (`DemoSessionService`) y se lo deja pasar como el usuario de demo. Cuando el
 * presupuesto se agota vuelve el 401 de siempre y el frontend manda a `/login`.
 *
 * Un token **inválido o vencido sigue siendo un 401 aun en modo demo**: si
 * quien manda un Bearer roto cayera en la sesión anónima, el auto-refresh del
 * frontend nunca se dispararía —el request "funcionaría"— y el usuario logueado
 * pasaría a ver la app como visitante sin enterarse.
 * ============================================================================
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly demo: DemoSessionService,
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
      if (this.demo.habilitado) {
        return this.dejarPasarComoDemo(context, request);
      }

      // Mismo texto que DRF cuando no llega el header. El frontend no lo
      // muestra, pero aparece en los logs y en curl.
      throw new UnauthorizedException(
        'Las credenciales de autenticación no se proveyeron.',
      );
    }

    // `ACCESS_TOKEN` explícito: un refresh token (7 días) no autoriza requests.
    const payload = await this.auth.decode(token, ACCESS_TOKEN);

    request.user = {
      id: payload.user_id,
      username: payload.username,
      is_staff: payload.is_staff,
    };

    return true;
  }

  /**
   * Camino sin token con `AUTH_MODE=demo`. Gasta un request del presupuesto del
   * visitante —si se acabó, `consumir()` lanza el 401— y publica lo que queda
   * en dos headers de respuesta.
   *
   * Los headers son informativos: sirven para ver el contador desde `curl -i`
   * sin instrumentar nada, y para que el frontend pueda avisar "te quedan X"
   * el día que se quiera mostrar. Van con prefijo `X-Demo-` para que nadie los
   * confunda con parte del contrato DRF.
   */
  private async dejarPasarComoDemo(
    context: ExecutionContext,
    request: RequestWithUser,
  ): Promise<boolean> {
    const restante = this.demo.consumir(claveDeVisitante(request));

    const response = context.switchToHttp().getResponse<ResponseConHeaders>();
    response.setHeader('X-Demo-Requests-Restantes', restante.requestsRestantes);
    response.setHeader('X-Demo-Segundos-Restantes', restante.segundosRestantes);

    request.user = await this.demo.usuario();
    return true;
  }
}

/**
 * Identidad del visitante anónimo en modo demo.
 *
 * El header lo genera el frontend por navegador (`localStorage`). La IP es solo
 * el fallback para quien pegue a mano: **no alcanza como identidad** porque
 * Reflex llama a la API desde el servidor y todos los navegadores llegarían con
 * la IP del contenedor `frontend` compartiendo un mismo presupuesto.
 */
function claveDeVisitante(request: RequestWithUser): string {
  const crudo = request.headers?.['x-demo-session'];
  const header = Array.isArray(crudo) ? crudo[0] : crudo;

  if (typeof header === 'string' && header.trim()) {
    // Se recorta para que un header enorme no se convierta en una clave enorme
    // dentro del Map de sesiones.
    return `s:${header.trim().slice(0, 100)}`;
  }

  return `ip:${request.ip ?? 'desconocida'}`;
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
