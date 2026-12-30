import {
  Controller,
  Get,
  Global,
  INestApplication,
  Logger,
  Module,
  Post,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Rol } from '@prisma/client';

import { configureDrfLayer } from '../common/drf-layer';
import { PrismaService } from '../prisma/prisma.service';
import { AuthModule } from './auth.module';
import { GRACIA_REFRESH_MS } from './auth.service';
import { AuthenticatedUser, JwtPayload } from './auth.types';
import { CurrentUser } from './current-user.decorator';
import { LimitesService } from './limites';
import { hashPassword } from './password';
import { Public } from './public.decorator';
import { Roles, RolesPorAccion, TODOS_LOS_ROLES } from './roles.decorator';

/**
 * ============================================================================
 * Test de integración del auth sobre HTTP real — Fase 3
 * ----------------------------------------------------------------------------
 * Monta el `AuthModule` de verdad (guard global incluido) sobre la misma
 * `configureDrfLayer()` de `main.ts`, con un `PrismaService` de mentira y dos
 * controladores descartables: uno protegido y uno `@Public()`.
 *
 * Lo que se verifica es el contrato del ROADMAP §3.3, que es lo que el
 * frontend ya implementa:
 *   - status 200 exacto en los tres endpoints de `/token/` (no el 201 de Nest),
 *   - `{access, refresh}` y `{access}` como cuerpos,
 *   - claim `exp` presente (el frontend lo decodifica solo),
 *   - **401 y nunca 403** ante token ausente, inválido, expirado o del tipo
 *     equivocado — de eso depende el auto-refresh.
 * ============================================================================
 */

const PASSWORD_ADMIN = 'clave-de-prueba';
const SECRETO = 'secreto-de-test-largo-y-aburrido';

interface UsuarioFalso {
  id: number;
  username: string;
  password: string;
  is_active: boolean;
  rol: Rol;
}

interface SesionFalsa {
  id: string;
  usuario_id: number;
  jti: string;
  jti_anterior: string | null;
  rotada_en: Date | null;
  expira_en: Date;
}

const usuarios: UsuarioFalso[] = [];
let sesiones: SesionFalsa[] = [];

const prismaFalso = {
  usuario: {
    findUnique: ({ where }: { where: { username?: string; id?: number } }) =>
      Promise.resolve(
        usuarios.find(
          (u) =>
            (where.username !== undefined && u.username === where.username) ||
            (where.id !== undefined && u.id === where.id),
        ) ?? null,
      ),
  },
  sesion: {
    create: ({ data }: { data: Omit<SesionFalsa, 'jti_anterior' | 'rotada_en'> }) => {
      sesiones.push({ jti_anterior: null, rotada_en: null, ...data });
      return Promise.resolve();
    },
    findUnique: ({ where }: { where: { id: string } }) => {
      const sesion = sesiones.find((s) => s.id === where.id);
      return Promise.resolve(
        sesion
          ? { ...sesion, usuario: usuarios.find((u) => u.id === sesion.usuario_id) }
          : null,
      );
    },
    updateMany: ({ where, data }: { where: { id: string; jti: string }; data: object }) => {
      const sesion = sesiones.find((s) => s.id === where.id && s.jti === where.jti);
      if (sesion) Object.assign(sesion, data);
      return Promise.resolve({ count: sesion ? 1 : 0 });
    },
    deleteMany: ({ where }: { where: { id?: string; expira_en?: { lt: Date } } }) => {
      sesiones = sesiones.filter((s) =>
        where.id ? s.id !== where.id : s.expira_en >= where.expira_en!.lt,
      );
      return Promise.resolve();
    },
  },
};

@Global()
@Module({
  providers: [{ provide: PrismaService, useValue: prismaFalso }],
  exports: [PrismaService],
})
class PrismaFalsoModule {}

@Roles(...TODOS_LOS_ROLES)
@Controller('privado')
class PrivadoController {
  @Get()
  yo(@CurrentUser() user: AuthenticatedUser | undefined) {
    return { username: user?.username ?? null, rol: user?.rol ?? null };
  }

  @Roles('admin')
  @Get('admin')
  soloAdmin() {
    return { ok: true };
  }
}

/** Sin `@Roles()`: el descuido que el guard tiene que cerrar. */
@Controller('olvidado')
class OlvidadoController {
  @Get()
  ver() {
    return { ok: true };
  }
}

@Roles('admin', 'vendedor')
@RolesPorAccion({ exportar: ['admin'] })
@Controller('acciones')
class AccionesController {
  @Post()
  ejecutar() {
    return { ok: true };
  }
}

@Public()
@Controller('abierto')
class AbiertoController {
  @Get()
  ok() {
    return { ok: true };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Sin esto, un `.env` del desarrollador podría pisar el secreto de test.
      ignoreEnvFile: true,
      load: [
        () => ({
          JWT_SECRET: SECRETO,
          JWT_ACCESS_EXPIRES_IN: '15m',
          JWT_REFRESH_EXPIRES_IN: '7d',
        }),
      ],
    }),
    PrismaFalsoModule,
    AuthModule,
  ],
  controllers: [PrivadoController, OlvidadoController, AccionesController, AbiertoController],
})
class AppDeTestModule {}

describe('Autenticación JWT sobre HTTP', () => {
  jest.setTimeout(30_000); // argon2: ~40 ms por hash, y acá se hashea varias veces.

  let app: INestApplication;
  let baseUrl: string;
  let jwt: JwtService;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const hash = await hashPassword(PASSWORD_ADMIN);
    usuarios.push(
      { id: 1, username: 'admin', password: hash, is_active: true, rol: 'admin' },
      { id: 2, username: 'dado_de_baja', password: hash, is_active: false, rol: 'admin' },
      { id: 3, username: 'vende', password: hash, is_active: true, rol: 'vendedor' },
    );

    app = await NestFactory.create(AppDeTestModule, { logger: false });
    app.setGlobalPrefix('api');
    configureDrfLayer(app);

    await app.listen(0);
    baseUrl = await app.getUrl();
    jwt = app.get(JwtService);
  });

  // Acá se falla la contraseña a propósito más veces de las que se permiten.
  beforeEach(() => app.get(LimitesService).olvidar());

  afterAll(async () => {
    await app?.close();
    usuarios.length = 0;
    jest.restoreAllMocks();
  });

  // ── helpers ───────────────────────────────────────────────────────────────

  interface Cuerpo {
    access?: string;
    refresh?: string;
    detail?: string;
    username?: string[] | string | null;
    password?: string[];
    rol?: string | null;
    ok?: boolean;
  }

  const post = (path: string, body: unknown): Promise<Response> =>
    fetch(`${baseUrl}/api${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const get = (path: string, token?: string): Promise<Response> =>
    fetch(`${baseUrl}/api${path}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });

  const cuerpoDe = async (res: Response): Promise<Cuerpo> =>
    (await res.json()) as Cuerpo;

  const login = async (
    username = 'admin',
    password = PASSWORD_ADMIN,
  ): Promise<{ access: string; refresh: string }> => {
    const body = await cuerpoDe(await post('/token/', { username, password }));
    return { access: body.access as string, refresh: body.refresh as string };
  };

  /**
   * Decodifica el payload sin verificar firma — exactamente lo que hace
   * `AuthState._decode_jwt_exp` en el frontend. Si esto se rompe, se rompe el
   * refresh preventivo de los 5 minutos.
   */
  const payloadDe = (token: string): JwtPayload =>
    JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8'),
    ) as JwtPayload;

  // ── POST /api/token/ ──────────────────────────────────────────────────────

  describe('POST /api/token/', () => {
    it('credenciales válidas → 200 con `{access, refresh}`', async () => {
      const response = await post('/token/', {
        username: 'admin',
        password: PASSWORD_ADMIN,
      });
      const body = await cuerpoDe(response);

      // 200 exacto: el frontend compara `status_code == 200`, y Nest responde
      // 201 a los POST si no se le dice lo contrario.
      expect(response.status).toBe(200);
      expect(Object.keys(body).sort()).toEqual(['access', 'refresh']);
    });

    it('el access token lleva `exp` legible sin verificar firma', async () => {
      const { access, refresh } = await login();

      const ahora = Math.floor(Date.now() / 1000);
      expect(payloadDe(access).exp).toBeGreaterThan(ahora);
      // 15m de config, con margen para la latencia del test.
      expect(payloadDe(access).exp - ahora).toBeLessThanOrEqual(15 * 60);
      expect(payloadDe(refresh).exp - ahora).toBeGreaterThan(6 * 24 * 3600);
    });

    it('los claims imitan a SimpleJWT y distinguen el tipo', async () => {
      const { access, refresh } = await login();

      expect(payloadDe(access)).toMatchObject({
        token_type: 'access',
        user_id: 1,
        username: 'admin',
        rol: 'admin',
      });
      expect(payloadDe(access).jti).toEqual(expect.any(String));
      expect(payloadDe(refresh).token_type).toBe('refresh');
    });

    it('contraseña incorrecta → 401 con `{detail}`', async () => {
      const response = await post('/token/', {
        username: 'admin',
        password: 'no-es',
      });

      expect(response.status).toBe(401);
      expect((await cuerpoDe(response)).detail).toEqual(expect.any(String));
    });

    it('usuario inexistente → 401', async () => {
      const response = await post('/token/', {
        username: 'nadie',
        password: PASSWORD_ADMIN,
      });

      expect(response.status).toBe(401);
    });

    it('usuario inactivo → 401 aunque la contraseña sea correcta', async () => {
      const response = await post('/token/', {
        username: 'dado_de_baja',
        password: PASSWORD_ADMIN,
      });

      expect(response.status).toBe(401);
    });

    it('el mensaje no distingue "no existe" de "contraseña mala"', async () => {
      const inexistente = await cuerpoDe(
        await post('/token/', { username: 'nadie', password: 'x' }),
      );
      const malaClave = await cuerpoDe(
        await post('/token/', { username: 'admin', password: 'x' }),
      );

      expect(inexistente.detail).toBe(malaClave.detail);
    });

    it('body incompleto → 400 con forma DRF `{campo: [mensajes]}`', async () => {
      const response = await post('/token/', { username: 'admin' });
      const body = await cuerpoDe(response);

      expect(response.status).toBe(400);
      expect(Object.keys(body)).toEqual(['password']);
      expect(Array.isArray(body.password)).toBe(true);
    });
  });

  // ── POST /api/token/refresh/ ──────────────────────────────────────────────

  describe('POST /api/token/refresh/', () => {
    it('refresh válido → 200 con un par nuevo', async () => {
      const { refresh } = await login();

      const response = await post('/token/refresh/', { refresh });
      const body = await cuerpoDe(response);

      expect(response.status).toBe(200);
      expect(Object.keys(body).sort()).toEqual(['access', 'refresh']);
      expect(body.refresh).not.toBe(refresh);
      expect(payloadDe(body.access as string).token_type).toBe('access');
    });

    it('el access nuevo abre una ruta protegida', async () => {
      const { refresh } = await login();
      const { access } = await cuerpoDe(await post('/token/refresh/', { refresh }));

      expect((await get('/privado/', access)).status).toBe(200);
    });

    it('mandar un access token en vez de un refresh → 401', async () => {
      const { access } = await login();

      // Sin el chequeo de `token_type`, el access de 15 min serviría de refresh
      // y el vencimiento corto dejaría de significar algo.
      expect((await post('/token/refresh/', { refresh: access })).status).toBe(401);
    });

    it('token basura → 401', async () => {
      expect((await post('/token/refresh/', { refresh: 'no.es.jwt' })).status).toBe(
        401,
      );
    });

    it('dos pestañas a la vez: las dos siguen, y con el mismo refresh vigente', async () => {
      const { refresh } = await login();

      const respuestas = await Promise.all([
        post('/token/refresh/', { refresh }),
        post('/token/refresh/', { refresh }),
      ]);
      const [a, b] = await Promise.all(respuestas.map(cuerpoDe));

      expect(respuestas.map((r) => r.status)).toEqual([200, 200]);
      expect(payloadDe(a.refresh!).jti).toBe(payloadDe(b.refresh!).jti);
    });

    it('reusar uno viejo pasada la gracia → 401 y cierra la sesión entera', async () => {
      const { refresh } = await login();
      const nuevo = await cuerpoDe(await post('/token/refresh/', { refresh }));

      const sesion = sesiones.find((x) => x.id === payloadDe(refresh).sid)!;
      sesion.rotada_en = new Date(Date.now() - GRACIA_REFRESH_MS - 1);

      expect((await post('/token/refresh/', { refresh })).status).toBe(401);
      expect((await post('/token/refresh/', { refresh: nuevo.refresh })).status).toBe(401);
      expect((await get('/privado/', nuevo.access)).status).toBe(401);
    });

    it('si el usuario se desactiva, su refresh deja de servir', async () => {
      const { refresh } = await login();
      const admin = usuarios.find((u) => u.username === 'admin')!;

      admin.is_active = false;
      try {
        expect((await post('/token/refresh/', { refresh })).status).toBe(401);
      } finally {
        admin.is_active = true;
      }
    });
  });

  // ── POST /api/token/verify/ ───────────────────────────────────────────────

  describe('POST /api/token/verify/', () => {
    it('access válido → 200 con `{}`', async () => {
      const { access } = await login();

      const response = await post('/token/verify/', { token: access });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({});
    });

    it('acepta también el refresh, como SimpleJWT', async () => {
      const { refresh } = await login();

      expect((await post('/token/verify/', { token: refresh })).status).toBe(200);
    });

    it('token expirado → 401', async () => {
      const vencido = await jwt.signAsync(
        { token_type: 'access', user_id: 1, username: 'admin', rol: 'admin', jti: 'x' },
        { expiresIn: '-10s' },
      );

      expect((await post('/token/verify/', { token: vencido })).status).toBe(401);
    });

    it('token firmado con otro secreto → 401', async () => {
      const ajeno = await new JwtService({ secret: 'otro-secreto-cualquiera' }).signAsync(
        { token_type: 'access', user_id: 1, username: 'admin', rol: 'admin', jti: 'x' },
        { expiresIn: '15m' },
      );

      expect((await post('/token/verify/', { token: ajeno })).status).toBe(401);
    });
  });

  // ── POST /api/token/logout/ ───────────────────────────────────────────────

  describe('POST /api/token/logout/', () => {
    it('anula al instante el access y el refresh de esa sesión, y solo de esa', async () => {
      const una = await login();
      const otra = await login();

      expect((await post('/token/logout/', { refresh: una.refresh })).status).toBe(200);

      expect((await get('/privado/', una.access)).status).toBe(401);
      expect((await post('/token/refresh/', { refresh: una.refresh })).status).toBe(401);
      expect((await post('/token/verify/', { token: una.access })).status).toBe(401);
      expect((await get('/privado/', otra.access)).status).toBe(200);
    });

    it('con un token que ya no sirve responde 200 igual', async () => {
      expect((await post('/token/logout/', { refresh: 'no.es.jwt' })).status).toBe(200);
    });
  });

  // ── Roles ─────────────────────────────────────────────────────────────────

  describe('roles', () => {
    it('sin permiso → 403 con `{detail}`; con permiso → 200', async () => {
      const vende = await login('vende');
      const denegado = await get('/privado/admin/', vende.access);

      expect(denegado.status).toBe(403);
      expect((await cuerpoDe(denegado)).detail).toEqual(expect.any(String));
      expect((await get('/privado/', vende.access)).status).toBe(200);
      expect((await get('/privado/admin/', (await login()).access)).status).toBe(200);
    });

    it('una ruta sin `@Roles()` se niega incluso al admin', async () => {
      expect((await get('/olvidado/', (await login()).access)).status).toBe(403);
    });

    it('en una acción masiva manda el permiso de la acción', async () => {
      const { access } = await login('vende');
      const ejecutar = async (body: unknown) =>
        (
          await fetch(`${baseUrl}/api/acciones/`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${access}` },
            body: JSON.stringify(body),
          })
        ).status;

      expect(await ejecutar({ action: 'exportar' })).toBe(403);
      expect(await ejecutar({ action: 'sumar' })).toBe(201);
      expect(await ejecutar({ action: 'constructor' })).toBe(201);
      expect(await ejecutar({})).toBe(201);
    });

    it('cambiar el rol o desactivar rige con el token que ya estaba emitido', async () => {
      const { access } = await login();
      const admin = usuarios.find((u) => u.username === 'admin')!;

      try {
        admin.rol = 'vendedor';
        expect((await get('/privado/admin/', access)).status).toBe(403);
        admin.is_active = false;
        expect((await get('/privado/', access)).status).toBe(401);
      } finally {
        admin.rol = 'admin';
        admin.is_active = true;
      }
    });
  });

  // ── Guard global ──────────────────────────────────────────────────────────

  describe('guard global', () => {
    it('ruta protegida con access válido → 200 y sabe quién pide', async () => {
      const { access } = await login();

      const response = await get('/privado/', access);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ username: 'admin', rol: 'admin' });
    });

    const rechazos: Array<[string, () => Promise<string | undefined>]> = [
      ['sin token', () => Promise.resolve(undefined)],
      ['token basura', () => Promise.resolve('no.es.jwt')],
      [
        'token expirado',
        () =>
          jwt.signAsync(
            { token_type: 'access', user_id: 1, username: 'admin', rol: 'admin', jti: 'x' },
            { expiresIn: '-10s' },
          ),
      ],
      ['refresh token', async () => (await login()).refresh],
    ];

    // 401 y NO 403: un 403 no dispara `fetch_with_auth`, el usuario ve la
    // pantalla vacía y nunca se entera de que tenía que renovar el token.
    it.each(rechazos)('%s → 401, nunca 403', async (_caso, tokenDe) => {
      const response = await get('/privado/', await tokenDe());

      expect(response.status).toBe(401);
      expect((await cuerpoDe(response)).detail).toEqual(expect.any(String));
    });

    it('las rutas `@Public()` siguen abiertas', async () => {
      const response = await get('/abierto/');

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
    });

    it('`/api/token/` es público (si no, no habría forma de loguearse)', async () => {
      expect((await post('/token/', { username: 'admin', password: 'x' })).status).toBe(
        401, // 401 por credenciales, no por falta de token: el guard lo dejó pasar.
      );
    });
  });
});
