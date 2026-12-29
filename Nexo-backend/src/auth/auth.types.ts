import type { Rol } from '@prisma/client';

/**
 * ============================================================================
 * Claims y tipos del JWT — Fase 3
 * ----------------------------------------------------------------------------
 * El payload imita el de SimpleJWT (`token_type`, `user_id`, `jti`) porque el
 * frontend viene de un backend Django y el contrato del ROADMAP §3.3 está
 * escrito contra esa forma. Lo único que el frontend LEE del token es `exp`
 * (`AuthState._decode_jwt_exp`), pero el resto se mantiene para que un token
 * de Nexo sea indistinguible de uno de SimpleJWT si algún día hay que
 * convivir con ambos.
 * ============================================================================
 */

/** `access` autoriza requests; `refresh` solo sirve para pedir otro `access`. */
export type TokenType = 'access' | 'refresh';

export const ACCESS_TOKEN: TokenType = 'access';
export const REFRESH_TOKEN: TokenType = 'refresh';

/** Claims propios. `iat` y `exp` los agrega `JwtService` al firmar. */
export interface JwtClaims {
  token_type: TokenType;
  user_id: number;
  username: string;
  /**
   * Solo para que el frontend sepa qué menús mostrar. El backend NO lo usa para
   * autorizar: el guard relee el rol de la base en cada request.
   */
  rol: Rol;
  /** Sesión (`sesiones.id`) a la que pertenece el token. */
  sid: string;
  /** Identificador único del token (ver `Sesion.jti`). */
  jti: string;
}

/** Lo mismo, ya firmado y verificado: `JwtService` agrega los tiempos. */
export interface JwtPayload extends JwtClaims {
  iat: number;
  exp: number;
}

/**
 * Lo que el `JwtAuthGuard` deja en `request.user`. Se lee con `@CurrentUser()`.
 * Sale de la base, no del token: siempre es el rol vigente.
 */
export interface AuthenticatedUser {
  id: number;
  username: string;
  rol: Rol;
  /** `null` para el visitante anónimo de `AUTH_MODE=demo`. */
  sid: string | null;
}

/** Respuesta de `POST /api/token/` y de `POST /api/token/refresh/`. */
export interface TokenPair {
  access: string;
  refresh: string;
}
