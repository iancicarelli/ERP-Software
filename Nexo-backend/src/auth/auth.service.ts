import { randomUUID } from 'node:crypto';

import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import type { Rol, Sesion, Usuario } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import {
  ACCESS_TOKEN,
  AuthenticatedUser,
  JwtClaims,
  JwtPayload,
  REFRESH_TOKEN,
  TokenPair,
  TokenType,
} from './auth.types';
import { verifyPassword, wastePasswordTime } from './password';

/**
 * ============================================================================
 * Emisión y validación de tokens — Fase 3
 * ----------------------------------------------------------------------------
 * Contrato (ROADMAP §3.3), calcado de SimpleJWT:
 *
 *   POST /api/token/          {username, password} → {access, refresh}
 *   POST /api/token/refresh/  {refresh}            → {access, refresh}
 *   POST /api/token/verify/   {token}              → {}
 *   POST /api/token/logout/   {refresh}            → {}
 *
 * TODO lo que falle acá es **401**, nunca 403: `fetch_with_auth()` del frontend
 * dispara el auto-refresh solo con 401 (§3.3). Con 403 el usuario vería
 * pantallas vacías sin entender por qué.
 * ============================================================================
 */
/**
 * Cuánto se sigue aceptando un refresh token ya rotado. Cubre dos pestañas que
 * renuevan a la vez y una respuesta que se perdió en la red.
 */
export const GRACIA_REFRESH_MS = 60_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // `Expiracion` y no `string`: `jsonwebtoken` tipa `expiresIn` como un
  // literal `StringValue` de la librería `ms` ('15m', '7d', …), que no acepta
  // un `string` cualquiera. El valor viene de una variable de entorno, así que
  // el chequeo real es de Joi al arrancar, no del compilador.
  private readonly accessExpiresIn: Expiracion;
  private readonly refreshExpiresIn: Expiracion;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    // Los defaults ya los pone el schema de Joi (`config/env.validation.ts`);
    // los de acá solo cubren un ConfigService sin validar (tests).
    this.accessExpiresIn = config.get<string>(
      'JWT_ACCESS_EXPIRES_IN',
      '15m',
    ) as Expiracion;
    this.refreshExpiresIn = config.get<string>(
      'JWT_REFRESH_EXPIRES_IN',
      '7d',
    ) as Expiracion;
  }

  /** `POST /api/token/` — credenciales por par de tokens. */
  async login(username: string, password: string): Promise<TokenPair> {
    const usuario = await this.prisma.usuario.findUnique({ where: { username } });

    // Sin usuario igual se gasta el tiempo de un verify: si no, el tiempo de
    // respuesta delata qué usernames existen (ver `wastePasswordTime`).
    const valido = usuario
      ? await verifyPassword(usuario.password, password)
      : await wastePasswordTime(password);

    // Un usuario desactivado se trata igual que una credencial mala: no se le
    // dice al que prueba contraseñas que acertó pero la cuenta está apagada.
    if (!usuario || !valido || !usuario.is_active) {
      // Sin caracteres de control: con un salto de línea se podría inventar otra entrada.
      this.logger.warn(`Login fallido para "${username.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')}"`);
      throw new UnauthorizedException(
        'No se encontró una cuenta activa con las credenciales proporcionadas.',
      );
    }

    return this.abrirSesion(usuario);
  }

  /** Entrada sin contraseña de la demo. Quien llama ya comprobó que lo sea. */
  async entrarComo(username: string): Promise<TokenPair> {
    const usuario = await this.prisma.usuario.findUnique({ where: { username } });
    if (!usuario?.is_active) throw new UnauthorizedException('Ese perfil no está disponible.');
    return this.abrirSesion(usuario);
  }

  private async abrirSesion(usuario: Usuario): Promise<TokenPair> {
    // Limpieza de paso: las vencidas ya no sirven y nadie más las borra.
    await this.prisma.sesion.deleteMany({ where: { expira_en: { lt: new Date() } } });

    const id = randomUUID();
    const jti = randomUUID();
    const tokens = await this.firmarPar(usuario, id, jti);

    await this.prisma.sesion.create({
      data: { id, jti, usuario_id: usuario.id, expira_en: this.vence(tokens.refresh) },
    });

    return tokens;
  }

  /**
   * `POST /api/token/refresh/` — rota el refresh token: el que se usó deja de
   * valer y se entrega otro.
   *
   * Si vuelve uno ya rotado fuera del período de gracia, hay dos copias dando
   * vueltas y una puede ser robada. No se sabe cuál, así que se cierra la
   * sesión entera.
   */
  async refresh(refreshToken: string): Promise<TokenPair> {
    const payload = await this.decode(refreshToken, REFRESH_TOKEN);
    let sesion = await this.sesionVigente(payload.sid);

    if (payload.jti === sesion.jti) {
      const jti = randomUUID();
      const tokens = await this.firmarPar(sesion.usuario, sesion.id, jti);

      // El `jti` en el where hace que, de dos pedidos simultáneos, rote uno solo.
      const { count } = await this.prisma.sesion.updateMany({
        where: { id: sesion.id, jti: payload.jti },
        data: {
          jti,
          jti_anterior: payload.jti,
          rotada_en: new Date(),
          expira_en: this.vence(tokens.refresh),
        },
      });
      if (count === 1) return tokens;

      sesion = await this.sesionVigente(payload.sid);
    }

    const enGracia =
      payload.jti === sesion.jti_anterior &&
      sesion.rotada_en !== null &&
      Date.now() - sesion.rotada_en.getTime() < GRACIA_REFRESH_MS;

    // Se entrega el refresh vigente, no uno nuevo: las dos pestañas terminan
    // con el mismo.
    if (enGracia) return this.firmarPar(sesion.usuario, sesion.id, sesion.jti);

    this.logger.warn(
      `Refresh token reutilizado: se cierra la sesión de "${sesion.usuario.username}"`,
    );
    await this.prisma.sesion.deleteMany({ where: { id: sesion.id } });
    throw new UnauthorizedException('La sesión ya no es válida.');
  }

  /**
   * `POST /api/token/logout/` — nunca falla: si el token no sirve o la sesión
   * ya no existe, el resultado que se buscaba ya se cumplió.
   */
  async logout(refreshToken: string): Promise<Record<string, never>> {
    try {
      const { sid } = await this.decode(refreshToken, REFRESH_TOKEN);
      if (sid) await this.prisma.sesion.deleteMany({ where: { id: sid } });
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
    }
    return {};
  }

  /** Access token → usuario vigente. Lo usa el `JwtAuthGuard` en cada request. */
  async autenticar(accessToken: string): Promise<AuthenticatedUser> {
    const payload = await this.decode(accessToken, ACCESS_TOKEN);
    const { id: sid, usuario } = await this.sesionVigente(payload.sid);

    return { id: usuario.id, username: usuario.username, rol: usuario.rol, sid };
  }

  /**
   * `POST /api/token/verify/` — solo importa el status. Acepta los dos tipos de
   * token, igual que SimpleJWT, siempre que la sesión siga abierta.
   */
  async verify(token: string): Promise<Record<string, never>> {
    const { sid } = await this.decode(token);
    await this.sesionVigente(sid);
    return {};
  }

  /**
   * Verifica firma y vencimiento y, si se pide, que el token sea del tipo
   * esperado.
   *
   * El chequeo de `token_type` importa: sin él, un refresh token (7 días)
   * serviría como access token, y el vencimiento corto del access —que es toda
   * su razón de ser— dejaría de significar algo.
   */
  async decode(token: string, expected?: TokenType): Promise<JwtPayload> {
    let payload: JwtPayload;

    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      // El motivo (firma inválida / expirado / malformado) queda adentro: al
      // cliente solo le sirve saber que tiene que renovar o volver a loguear.
      throw new UnauthorizedException('El token es inválido o expiró.');
    }

    if (expected && payload.token_type !== expected) {
      throw new UnauthorizedException(
        `Se esperaba un token de tipo "${expected}".`,
      );
    }

    return payload;
  }

  /** La sesión con su usuario, o 401 si se cerró, venció o lo desactivaron. */
  private async sesionVigente(
    sid: string | undefined,
  ): Promise<Sesion & { usuario: Usuario }> {
    // Los tokens emitidos antes de que existieran las sesiones no traen `sid`.
    const sesion = sid
      ? await this.prisma.sesion.findUnique({
          where: { id: sid },
          include: { usuario: true },
        })
      : null;

    if (!sesion || sesion.expira_en <= new Date() || !sesion.usuario.is_active) {
      throw new UnauthorizedException('La sesión ya no es válida.');
    }

    return sesion;
  }

  private async firmarPar(
    usuario: UsuarioClaims,
    sid: string,
    jti: string,
  ): Promise<TokenPair> {
    return {
      access: await this.sign(usuario, sid, randomUUID(), ACCESS_TOKEN, this.accessExpiresIn),
      refresh: await this.sign(usuario, sid, jti, REFRESH_TOKEN, this.refreshExpiresIn),
    };
  }

  /** El vencimiento de la sesión es el de su refresh token. */
  private vence(refreshToken: string): Date {
    const { exp } = this.jwt.decode<JwtPayload>(refreshToken);
    return new Date(exp * 1000);
  }

  private sign(
    usuario: UsuarioClaims,
    sid: string,
    jti: string,
    token_type: TokenType,
    expiresIn: Expiracion,
  ): Promise<string> {
    const claims: JwtClaims = {
      token_type,
      user_id: usuario.id,
      username: usuario.username,
      rol: usuario.rol,
      sid,
      jti,
    };

    // `expiresIn` es lo que produce el claim `exp` que el frontend decodifica
    // para refrescar antes de tiempo (§3.3). Sin él, `_decode_jwt_exp` devuelve
    // None y el frontend cae al fallback de red en cada verificación.
    return this.jwt.signAsync(claims, { expiresIn });
  }
}

/** El tipo que `jsonwebtoken` acepta en `expiresIn` ('15m', 3600, …). */
type Expiracion = NonNullable<JwtSignOptions['expiresIn']>;

/** Lo mínimo del `Usuario` de Prisma que hace falta para firmar. */
interface UsuarioClaims {
  id: number;
  username: string;
  rol: Rol;
}
