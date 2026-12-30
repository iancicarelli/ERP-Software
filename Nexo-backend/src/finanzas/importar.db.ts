import { MAX_FILAS_IMPORT } from '../common/import/import.dto';
import { crearEntorno, datosBase, Entorno } from '../pruebas/entorno';

/** El formato de los archivos del banco y del sistema de boletas. */
describe('importar pagos y transferencias', () => {
  let e: Entorno;
  let cliente: { id: number; rut: string };
  let otro: { id: number };

  const PAGO = { document_type: 'BOLETAELEC', folio_number: 'IMP-1', date: '2026-08-20', credit: 24990 };
  const TRANSFERENCIA = { codigo_transferencia: 'IMP-T1', fecha: '2026-08-22', monto: 24990 };

  beforeAll(async () => {
    e = await crearEntorno();
    ({ cliente } = await datosBase(e));
    otro = await e.prisma.cliente.create({ data: { rut: 'PASAPORTE X9', nombre: 'De paso' } });
  });
  afterAll(() => e?.cerrar());
  beforeEach(async () => {
    await e.prisma.pago.deleteMany();
    await e.prisma.transferencia.deleteMany();
  });

  const importar = (que: 'pagos' | 'transferencias', items: unknown[]) =>
    e.como.finanzas('POST', `/${que}/import/`, { items });
  const pago = () => e.prisma.pago.findFirstOrThrow();
  const transferencia = () => e.prisma.transferencia.findFirstOrThrow();

  it('vincula por RUT aunque venga escrito distinto, también un pasaporte', async () => {
    await importar('pagos', [{ ...PAGO, cliente_rut: '55100000-1' }]);
    expect((await pago()).cliente_id).toBe(cliente.id);
    await importar('transferencias', [{ ...TRANSFERENCIA, cliente_rut: '', rut_transferencia: 'pasaporte x9' }]);
    expect((await transferencia()).cliente_id).toBe(otro.id);
  });

  it.each([
    ['no trae RUT', undefined],
    ['trae uno desconocido', '99.999.999-9'],
    ['trae el de otro cliente', 'PASAPORTE X9'],
  ])('reimportar conserva el cliente cuando el archivo %s', async (_caso, rut) => {
    await importar('pagos', [{ ...PAGO, cliente_rut: cliente.rut }]);
    await importar('transferencias', [{ ...TRANSFERENCIA, rut_transferencia: cliente.rut }]);
    const pagos = await importar('pagos', [{ ...PAGO, cliente_rut: rut }]);
    const transferencias = await importar('transferencias', [{ ...TRANSFERENCIA, rut_transferencia: rut }]);
    for (const { body } of [pagos, transferencias]) expect(body).toMatchObject({ actualizados: 1, sin_cliente: 0 });
    expect((await pago()).cliente_id).toBe(cliente.id);
    expect((await transferencia()).cliente_id).toBe(cliente.id);
  });

  it('la fila que no tenía cliente se vincula al reimportar', async () => {
    expect((await importar('pagos', [PAGO])).body).toMatchObject({ creados: 1, sin_cliente: 1 });
    expect((await importar('pagos', [{ ...PAGO, cliente_rut: cliente.rut }])).body).toMatchObject({ sin_cliente: 0 });
    expect((await pago()).cliente_id).toBe(cliente.id);
  });

  it('de una clave repetida en el archivo queda la última', async () => {
    await importar('pagos', [PAGO, { ...PAGO, credit: 5 }]);
    expect(await e.prisma.pago.count()).toBe(1);
    expect((await pago()).credit).toBe(5);
  });

  it.each(['2026-02-31', '2026-13-45', '2025-02-29', '2026-00-10', '0000-01-01', '20/08/2026'])(
    'rechaza la fecha %s, dice en qué fila y no escribe nada',
    async (mala) => {
      const pagos = await importar('pagos', [PAGO, { ...PAGO, folio_number: '2', date: mala }]);
      expect(pagos.status).toBe(400);
      expect(Object.keys(pagos.body)).toEqual(['items.1.date']);
      const transferencias = await importar('transferencias', [{ ...TRANSFERENCIA, fecha: mala }]);
      expect(Object.keys(transferencias.body)).toEqual(['items.0.fecha']);
      expect(await e.prisma.pago.count()).toBe(0);
    },
  );

  it('rechaza sin clave, con decimales, vacío o demasiado largo', async () => {
    const sinClave = await importar('pagos', [{ date: '2026-08-20', credit: 100 }]);
    expect(Object.keys(sinClave.body).sort()).toEqual(['items.0.document_type', 'items.0.folio_number']);
    expect(String((await importar('pagos', [{ ...PAGO, credit: 1.5 }])).body['items.0.credit'])).toContain('entero');
    expect((await importar('pagos', [])).status).toBe(400);
    const muchas = Array.from({ length: MAX_FILAS_IMPORT + 1 }, (_, i) => ({ ...PAGO, folio_number: `${i}` }));
    expect(String((await importar('pagos', muchas)).body.items)).toContain('archivo');
  });

  it('acepta un bisiesto, ignora columnas de más y guarda vacío como null', async () => {
    const r = await importar('pagos', [{ ...PAGO, id: 999, cliente_str: 'x', date: '2028-02-29', voucher_type: ' ' }]);
    expect(r.status).toBe(200);
    const fila = await pago();
    expect(fila.id).not.toBe(999);
    expect(fila.voucher_type).toBeNull();
    expect(fila.date.toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });
});
