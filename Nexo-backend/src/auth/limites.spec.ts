import { LimitesService } from './limites';

describe('LimitesService', () => {
  const LIMITE = { que: 'solicitudes', maximo: 3, segundos: 60 };
  let limites: LimitesService;

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
    limites = new LimitesService();
  });
  afterEach(() => jest.useRealTimers());

  it('corta al llegar al máximo, por IP, y se libera al terminar la ventana', () => {
    for (let i = 0; i < 3; i++) limites.usar('a', LIMITE);
    expect(() => limites.usar('a', LIMITE)).toThrow(/1 minuto\./);
    expect(() => limites.usar('b', LIMITE)).not.toThrow();
    jest.advanceTimersByTime(60_000);
    expect(() => limites.usar('a', LIMITE)).not.toThrow();
  });

  it('cinco contraseñas equivocadas bloquean quince minutos', () => {
    for (let i = 0; i < 5; i++) limites.contarIntento('a');
    expect(() => limites.contarIntento('a')).toThrow(/15 minutos/);
    jest.advanceTimersByTime(15 * 60_000);
    expect(() => limites.contarIntento('a')).not.toThrow();
  });

  it('un intento devuelto no cuenta, y no quedan usos a favor', () => {
    for (let i = 0; i < 20; i++) {
      limites.contarIntento('a');
      limites.devolverIntento('a');
    }
    limites.devolverIntento('a');
    for (let i = 0; i < 5; i++) limites.contarIntento('a');
    expect(() => limites.contarIntento('a')).toThrow();
  });

  it('muchas IP distintas no hacen crecer la memoria sin fin', () => {
    for (let i = 0; i < 10_050; i++) limites.usar(`ip-${i}`, LIMITE);
    expect((limites as unknown as { ventanas: Map<string, unknown> }).ventanas.size).toBeLessThanOrEqual(10_000);
  });
});
