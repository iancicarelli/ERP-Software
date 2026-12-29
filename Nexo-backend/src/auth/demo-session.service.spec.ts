import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';

import { DemoSessionService } from './demo-session.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * ============================================================================
 * Unit del presupuesto de la demo.
 * ----------------------------------------------------------------------------
 * Lo que se prueba es lo único que hace peligroso este servicio: que el corte
 * llegue. Una demo que no caduca es una API abierta.
 * ============================================================================
 */

const CONFIG = {
  AUTH_MODE: 'demo',
  DEMO_USERNAME: 'demo',
  DEMO_SESSION_TTL_MINUTES: 15,
  DEMO_SESSION_MAX_REQUESTS: 3,
};

function servicio(
  overrides: Partial<typeof CONFIG> = {},
  usuarios: Array<{ id: number; username: string; rol: string }> = [
    { id: 2, username: 'demo', rol: 'tecnico' },
  ],
): DemoSessionService {
  const valores = { ...CONFIG, ...overrides };

  const config = {
    get: (clave: keyof typeof CONFIG) => valores[clave],
  } as unknown as ConfigService;

  const prisma = {
    usuario: {
      findUnique: ({ where }: { where: { username: string } }) =>
        Promise.resolve(usuarios.find((u) => u.username === where.username) ?? null),
      findFirst: () => Promise.resolve(usuarios[0] ?? null),
    },
  } as unknown as PrismaService;

  return new DemoSessionService(config, prisma);
}

describe('DemoSessionService', () => {
  describe('habilitado', () => {
    it('sigue a AUTH_MODE', () => {
      expect(servicio().habilitado).toBe(true);
      expect(servicio({ AUTH_MODE: 'strict' }).habilitado).toBe(false);
    });
  });

  describe('presupuesto de requests', () => {
    it('el primer request estrena la sesión', () => {
      expect(servicio().consumir('v1')).toEqual({
        requestsRestantes: 2,
        segundosRestantes: 900,
      });
    });

    it('descuenta uno por request y corta al agotarse', () => {
      const demo = servicio();

      expect(demo.consumir('v1').requestsRestantes).toBe(2);
      expect(demo.consumir('v1').requestsRestantes).toBe(1);
      expect(demo.consumir('v1').requestsRestantes).toBe(0);

      expect(() => demo.consumir('v1')).toThrow(UnauthorizedException);
    });

    it('cada visitante tiene su propio presupuesto', () => {
      const demo = servicio();

      demo.consumir('v1');
      demo.consumir('v1');

      expect(demo.consumir('v2').requestsRestantes).toBe(2);
    });

    it('el 401 explica que se acabó la demo, no que faltan credenciales', () => {
      const demo = servicio({ DEMO_SESSION_MAX_REQUESTS: 1 });
      demo.consumir('v1');

      try {
        demo.consumir('v1');
        fail('tenía que lanzar');
      } catch (error) {
        const cuerpo = (error as UnauthorizedException).getResponse();
        expect((cuerpo as { detail: string }).detail).toContain('demostración');
        expect((cuerpo as { detail: string }).detail).toContain('Iniciá sesión');
      }
    });
  });

  describe('presupuesto de tiempo', () => {
    afterEach(() => jest.useRealTimers());

    it('corta cuando pasan los minutos, aunque sobren requests', () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-09-01T12:00:00Z'));
      const demo = servicio({ DEMO_SESSION_MAX_REQUESTS: 1000 });

      expect(demo.consumir('v1').requestsRestantes).toBe(999);

      jest.setSystemTime(new Date('2026-09-01T12:15:01Z'));

      expect(() => demo.consumir('v1')).toThrow(UnauthorizedException);
    });

    it('el reloj arranca en el primer request y no se renueva', () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-09-01T12:00:00Z'));
      const demo = servicio({ DEMO_SESSION_MAX_REQUESTS: 1000 });

      demo.consumir('v1');
      jest.setSystemTime(new Date('2026-09-01T12:10:00Z'));

      // Si cada request corriera el vencimiento, la demo no caducaría nunca
      // mientras el visitante siguiera navegando.
      expect(demo.consumir('v1').segundosRestantes).toBe(300);
    });
  });

  describe('usuario de la demo', () => {
    it('usa el usuario de `DEMO_USERNAME`', async () => {
      await expect(servicio().usuario()).resolves.toEqual({
        id: 2,
        username: 'demo',
        rol: 'admin',
        sid: null,
      });
    });

    it('cae al primer usuario si no se sembró el de demo', async () => {
      const demo = servicio({}, [{ id: 1, username: 'admin', rol: 'admin' }]);

      await expect(demo.usuario()).resolves.toMatchObject({ username: 'admin' });
    });

    it('sin ningún usuario en la base, 401 que dice correr el seed', async () => {
      const demo = servicio({}, []);

      await expect(demo.usuario()).rejects.toThrow(UnauthorizedException);
    });
  });
});
