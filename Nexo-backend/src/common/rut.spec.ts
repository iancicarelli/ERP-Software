import { clienteIdDeRut, mapaDeClientesPorRut, normalizarRut, variantesDeRut } from './rut';

describe('variantesDeRut', () => {
  it.each(['PASAPORTE X9', ' pasaporte x9 ', 'P.1234 A', '16.204.579-2', '16204579-k'])(
    'incluye el valor que guarda `normalizarRut()`: %j',
    (rut) => {
      expect(variantesDeRut(rut)).toContain(normalizarRut(rut));
    },
  );

  it.each(['', '   ', '-', ' - '])('%j no busca a nadie', (rut) => {
    expect(variantesDeRut(rut)).toEqual([]);
  });
});

describe('clienteIdDeRut', () => {
  it('prefiere la escritura exacta si hay dos fichas parecidas', async () => {
    const clientes = [
      { id: 1, rut: 'PASAPORTEX9' },
      { id: 2, rut: 'PASAPORTE X9' },
    ];

    for (const orden of [clientes, [...clientes].reverse()]) {
      const mapa = await mapaDeClientesPorRut(() => Promise.resolve(orden), ['PASAPORTE X9']);
      expect(clienteIdDeRut(mapa, 'pasaporte x9')).toBe(2);
      expect(clienteIdDeRut(mapa, 'PASAPORTEX9')).toBe(1);
    }
  });
});
