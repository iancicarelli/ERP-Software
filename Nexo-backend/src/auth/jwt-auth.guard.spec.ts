import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuthService } from './auth.service';
import { ACCESS_TOKEN, AuthenticatedUser, JwtPayload } from './auth.types';
import { DemoSessionService } from './demo-session.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Public } from './public.decorator';

/**
 * ============================================================================
 * Unit del guard: parseo del header y política de rechazo.
 * ----------------------------------------------------------------------------
 * La verificación real del token la cubre `auth.integration.spec.ts` sobre
 * HTTP; acá el `AuthService` es un doble para poder probar los bordes sin
 * firmar tokens de verdad.
 * ============================================================================
 */

const PAYLOAD: JwtPayload = {
  token_type: 'access',
  user_id: 7,
  username: 'admin',
  is_staff: true,
  jti: 'jti-1',
  iat: 0,
  exp: 0,
};

class ControladorProtegido {
  handler(): void {}
}

@Public()
class ControladorPublico {
  handler(): void {}
}

interface RequestDouble {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  user?: AuthenticatedUser;
}

/** Headers que el guard escribe en la respuesta (solo los usa el modo demo). */
let headersDeRespuesta: Record<string, string | number>;

function contextoDe(
  request: RequestDouble,
  controlador: new () => { handler(): void } = ControladorProtegido,
): ExecutionContext {
  const response = {
    setHeader: (nombre: string, valor: string | number) => {
      headersDeRespuesta[nombre] = valor;
    },
  };

  return {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    getHandler: () => controlador.prototype.handler,
    getClass: () => controlador,
  } as unknown as ExecutionContext;
}

const USUARIO_DEMO: AuthenticatedUser = { id: 2, username: 'demo', is_staff: false };

describe('JwtAuthGuard', () => {
  let decode: jest.Mock;
  let consumir: jest.Mock;
  let demoHabilitado: boolean;
  let guard: JwtAuthGuard;

  /** Doble del `DemoSessionService`: `habilitado` es un getter en el real. */
  function demoDoble(): DemoSessionService {
    return {
      get habilitado() {
        return demoHabilitado;
      },
      consumir,
      usuario: () => Promise.resolve(USUARIO_DEMO),
    } as unknown as DemoSessionService;
  }

  beforeEach(() => {
    headersDeRespuesta = {};
    demoHabilitado = false;
    decode = jest.fn().mockResolvedValue(PAYLOAD);
    consumir = jest
      .fn()
      .mockReturnValue({ requestsRestantes: 299, segundosRestantes: 900 });
    guard = new JwtAuthGuard(new Reflector(), { decode } as unknown as AuthService, demoDoble());
  });

  describe('rutas públicas', () => {
    it('`@Public()` pasa sin token y sin verificar nada', async () => {
      const contexto = contextoDe({ headers: {} }, ControladorPublico);

      await expect(guard.canActivate(contexto)).resolves.toBe(true);
      expect(decode).not.toHaveBeenCalled();
    });
  });

  describe('token válido', () => {
    it('deja el usuario en `request.user`', async () => {
      const request: RequestDouble = {
        headers: { authorization: 'Bearer abc.def.ghi' },
      };

      await expect(guard.canActivate(contextoDe(request))).resolves.toBe(true);
      expect(request.user).toEqual({ id: 7, username: 'admin', is_staff: true });
    });

    it('exige que el token sea de tipo `access`', async () => {
      await guard.canActivate(
        contextoDe({ headers: { authorization: 'Bearer abc.def.ghi' } }),
      );

      expect(decode).toHaveBeenCalledWith('abc.def.ghi', ACCESS_TOKEN);
    });

    it('acepta el esquema en cualquier capitalización', async () => {
      const contexto = contextoDe({ headers: { authorization: 'bearer t' } });

      await expect(guard.canActivate(contexto)).resolves.toBe(true);
    });

    it('tolera espacios de más alrededor', async () => {
      const contexto = contextoDe({ headers: { authorization: '  Bearer   t  ' } });

      await expect(guard.canActivate(contexto)).resolves.toBe(true);
    });
  });

  describe('rechazos — siempre 401, nunca 403', () => {
    // Si alguno de estos devolviera `false`, Nest respondería 403 y el
    // auto-refresh del frontend no se dispararía (ROADMAP §3.3).
    const headersInvalidos: Array<[string, Record<string, unknown>]> = [
      ['sin header', {}],
      ['header vacío', { authorization: '' }],
      ['sin el esquema Bearer', { authorization: 'abc.def.ghi' }],
      ['con otro esquema', { authorization: 'Basic YWRtaW46YWRtaW4=' }],
      ['Bearer sin token', { authorization: 'Bearer' }],
      ['con basura después del token', { authorization: 'Bearer a b' }],
      ['header repetido (array)', { authorization: ['Basic x', 'Bearer y'] }],
    ];

    it.each(headersInvalidos)('%s → 401', async (_caso, headers) => {
      const contexto = contextoDe({ headers } as RequestDouble);

      await expect(guard.canActivate(contexto)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(decode).not.toHaveBeenCalled();
    });

    it('propaga el 401 del servicio cuando el token no verifica', async () => {
      decode.mockRejectedValue(new UnauthorizedException('El token es inválido o expiró.'));
      const contexto = contextoDe({ headers: { authorization: 'Bearer roto' } });

      await expect(guard.canActivate(contexto)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('AUTH_MODE=demo', () => {
    beforeEach(() => {
      demoHabilitado = true;
    });

    it('sin token deja pasar como usuario de demo', async () => {
      const request: RequestDouble = { headers: {} };

      await expect(guard.canActivate(contextoDe(request))).resolves.toBe(true);
      expect(request.user).toEqual(USUARIO_DEMO);
      expect(decode).not.toHaveBeenCalled();
    });

    it('publica el presupuesto restante en los headers de respuesta', async () => {
      await guard.canActivate(contextoDe({ headers: {} }));

      expect(headersDeRespuesta).toEqual({
        'X-Demo-Requests-Restantes': 299,
        'X-Demo-Segundos-Restantes': 900,
      });
    });

    it('identifica al visitante por `X-Demo-Session`, no por IP', async () => {
      await guard.canActivate(
        contextoDe({ headers: { 'x-demo-session': 'abc-123' }, ip: '10.0.0.9' }),
      );

      expect(consumir).toHaveBeenCalledWith('s:abc-123');
    });

    it('cae a la IP cuando no llega el header', async () => {
      await guard.canActivate(contextoDe({ headers: {}, ip: '10.0.0.9' }));

      expect(consumir).toHaveBeenCalledWith('ip:10.0.0.9');
    });

    it('propaga el 401 cuando el presupuesto se agotó', async () => {
      consumir.mockImplementation(() => {
        throw new UnauthorizedException({ detail: 'La sesión de demostración terminó.' });
      });

      await expect(guard.canActivate(contextoDe({ headers: {} }))).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    // El borde importante: si un Bearer roto cayera en la sesión anónima, el
    // request "funcionaría", el auto-refresh del frontend nunca se dispararía y
    // el usuario logueado pasaría a ver la app como visitante sin enterarse.
    it('un token inválido sigue siendo 401 — no cae en la sesión anónima', async () => {
      decode.mockRejectedValue(new UnauthorizedException('El token es inválido o expiró.'));

      await expect(
        guard.canActivate(contextoDe({ headers: { authorization: 'Bearer roto' } })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(consumir).not.toHaveBeenCalled();
    });
  });
});
