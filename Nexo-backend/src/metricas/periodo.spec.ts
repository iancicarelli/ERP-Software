import { variacion } from './periodo';

describe('variacion', () => {
  it('es el porcentaje respecto de lo anterior', () => {
    expect(variacion(150, 100)).toBe(50);
    expect(variacion(-50, 100)).toBe(-150);
  });

  // De perder 100 a ganar 50 no es un -150 %: dividir por un negativo da vuelta el signo.
  it.each([0, -100])('G17: contra %s no hay porcentaje', (anterior) => expect(variacion(50, anterior)).toBeNull());
});
