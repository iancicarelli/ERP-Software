import { Global, INestApplication, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { PagosModule } from '../../pagos/pagos.module';
import { PrismaService } from '../../prisma/prisma.service';
import { TransferenciasModule } from '../../transferencias/transferencias.module';
import { configureDrfLayer } from '../drf-layer';
import { MAX_FILAS_IMPORT } from './import.dto';

/**
 * ============================================================================
 * Ingesta sobre HTTP — D10
 * ----------------------------------------------------------------------------
 * Un solo archivo para pagos y transferencias, misma razón que en
 * `bulk-action.integration.spec.ts`: lo que se prueba es el **formato**, que es
 * uno solo para las dos entidades (`common/import/import.dto.ts`). Partirlo en
 * dos garantizaría que las dos mitades se desincronicen.
 *
 * Lo que importa acá y no se ve en un unit: que la validación reporte la fila
 * que falló, y que el upsert vaya contra la clave natural y no contra el id.
 * ============================================================================
 */

const CLIENTE = { id: 42, rut: '16.204.579-2' };

/** Lo que devuelven los `findMany`; cada test lo ajusta. */
let clientes: Array<{ id: number; rut: string }> = [CLIENTE];
let pagosExistentes: Array<{
  document_type: string;
  folio_number: string;
  cliente_id: number | null;
}> = [];
let transferenciasExistentes: Array<{
  codigo_transferencia: string;
  cliente_id: number | null;
}> = [];

/** Los `upsert` que se ejecutaron, en orden. */
let upserts: Array<{ entidad: string; args: Record<string, unknown> }> = [];

function registrarUpsert(entidad: string) {
  return (args: Record<string, unknown>) => {
    upserts.push({ entidad, args });
    return Promise.resolve({ id: upserts.length });
  };
}

const prismaFalso = {
  cliente: {
    findMany: ({ where }: { where: { rut: { in: string[] } } }) =>
      Promise.resolve(clientes.filter(({ rut }) => where.rut.in.includes(rut))),
  },
  pago: {
    findMany: () => Promise.resolve(pagosExistentes),
    upsert: registrarUpsert('pago'),
  },
  transferencia: {
    findMany: () => Promise.resolve(transferenciasExistentes),
    upsert: registrarUpsert('transferencia'),
  },
  $transaction: (arg: unknown) =>
    Array.isArray(arg) ? Promise.all(arg) : (arg as (tx: unknown) => Promise<unknown>)(prismaFalso),
} as unknown as PrismaService;

@Global()
@Module({
  providers: [{ provide: PrismaService, useValue: prismaFalso }],
  exports: [PrismaService],
})
class PrismaFalsoModule {}

@Module({ imports: [PrismaFalsoModule, PagosModule, TransferenciasModule] })
class AppDeTestModule {}

const PAGO = {
  document_type: 'BOLETAELEC',
  folio_number: 'IMP-0001',
  date: '2026-08-20',
  credit: 24990,
};

const TRANSFERENCIA = {
  codigo_transferencia: 'IMP-T001',
  fecha: '2026-08-22',
  monto: 24990,
};

describe('ingesta sobre HTTP', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    app = await NestFactory.create(AppDeTestModule, { logger: false });
    app.setGlobalPrefix('api');
    configureDrfLayer(app);

    await app.listen(0);
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    clientes = [CLIENTE];
    pagosExistentes = [];
    transferenciasExistentes = [];
    upserts = [];
  });

  const importar = async (
    entidad: 'pagos' | 'transferencias',
    items: unknown[],
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await fetch(`${baseUrl}/api/${entidad}/import/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    const texto = await response.text();
    return {
      status: response.status,
      body: texto ? (JSON.parse(texto) as Record<string, unknown>) : {},
    };
  };

  // ── Contrato de la respuesta ──────────────────────────────────────────────

  describe('respuesta', () => {
    it('200 y no 201: la respuesta es un resumen del lote, no un recurso creado', async () => {
      const { status, body } = await importar('pagos', [PAGO]);

      expect(status).toBe(200);
      expect(body).toEqual({
        recibidos: 1,
        creados: 1,
        actualizados: 0,
        sin_cliente: 1,
      });
    });

    it('distingue creados de actualizados por la clave natural', async () => {
      pagosExistentes = [
        { document_type: 'BOLETAELEC', folio_number: 'IMP-0001', cliente_id: null },
      ];

      const { body } = await importar('pagos', [
        PAGO,
        { ...PAGO, folio_number: 'IMP-0002' },
      ]);

      expect(body).toMatchObject({ recibidos: 2, creados: 1, actualizados: 1 });
    });
  });

  // ── Vínculo con el cliente ────────────────────────────────────────────────

  describe('resolución del cliente por RUT', () => {
    it('vincula el pago aunque el RUT venga escrito distinto', async () => {
      // El archivo trae el RUT sin puntos; en `clientes` está con puntos.
      const { body } = await importar('pagos', [{ ...PAGO, cliente_rut: '16204579-2' }]);

      expect(body.sin_cliente).toBe(0);
      expect(upserts[0].args.create).toMatchObject({ cliente_id: 42 });
    });

    it('un documento que no es RUT se vincula aunque tenga espacios', async () => {
      // La base solo devuelve lo que se le pide, como el `IN` de verdad.
      clientes = [{ id: 9, rut: 'PASAPORTE X9' }];

      const pagos = await importar('pagos', [{ ...PAGO, cliente_rut: 'pasaporte x9' }]);
      const transferencias = await importar('transferencias', [
        { ...TRANSFERENCIA, rut_transferencia: 'PASAPORTE X9' },
      ]);

      expect(pagos.body.sin_cliente).toBe(0);
      expect(transferencias.body.sin_cliente).toBe(0);
    });

    it('un RUT que no existe no es un error: la fila entra sin cliente', async () => {
      const { status, body } = await importar('pagos', [
        { ...PAGO, cliente_rut: '99.999.999-9' },
      ]);

      expect(status).toBe(200);
      expect(body).toMatchObject({ creados: 1, sin_cliente: 1 });
      expect(upserts[0].args.create).toMatchObject({
        cliente_id: null,
        cliente_rut: '99.999.999-9',
      });
    });

    it('en transferencias, el RUT del banco sirve para vincular', async () => {
      // El banco informa quién transfirió y casi siempre ES el cliente:
      // aprovecharlo evita mandar a asignación manual filas que se resuelven
      // solas.
      const { body } = await importar('transferencias', [
        { ...TRANSFERENCIA, rut_transferencia: '16.204.579-2' },
      ]);

      expect(body.sin_cliente).toBe(0);
      expect(upserts[0].args.create).toMatchObject({ cliente_id: 42 });
    });
  });

  // ── Reimportar no deshace una asignación ──────────────────────────────────

  describe('una fila que ya tiene cliente lo conserva', () => {
    const PAGO_EXISTENTE = {
      document_type: PAGO.document_type,
      folio_number: PAGO.folio_number,
    };
    const TRANSFERENCIA_EXISTENTE = {
      codigo_transferencia: TRANSFERENCIA.codigo_transferencia,
    };

    it.each([
      ['el archivo no trae RUT', {}],
      ['el RUT no está en clientes', { cliente_rut: '99.999.999-9' }],
      ['el RUT es de otro cliente', { cliente_rut: CLIENTE.rut }],
    ])('pago: %s', async (_caso, extra) => {
      pagosExistentes = [{ ...PAGO_EXISTENTE, cliente_id: 7 }];

      const { body } = await importar('pagos', [{ ...PAGO, ...extra }]);

      expect(upserts[0].args.update).toMatchObject({ cliente_id: 7 });
      expect(body).toMatchObject({ actualizados: 1, sin_cliente: 0 });
    });

    it.each([
      ['el archivo no trae RUT', {}],
      ['el RUT no está en clientes', { rut_transferencia: '99.999.999-9' }],
      ['el RUT es de otro cliente', { rut_transferencia: CLIENTE.rut }],
    ])('transferencia: %s', async (_caso, extra) => {
      transferenciasExistentes = [{ ...TRANSFERENCIA_EXISTENTE, cliente_id: 7 }];

      const { body } = await importar('transferencias', [{ ...TRANSFERENCIA, ...extra }]);

      expect(upserts[0].args.update).toMatchObject({ cliente_id: 7 });
      expect(body).toMatchObject({ actualizados: 1, sin_cliente: 0 });
    });

    it('si la fila no tenía cliente, la vincula por RUT', async () => {
      pagosExistentes = [{ ...PAGO_EXISTENTE, cliente_id: null }];
      transferenciasExistentes = [{ ...TRANSFERENCIA_EXISTENTE, cliente_id: null }];

      const pagos = await importar('pagos', [{ ...PAGO, cliente_rut: CLIENTE.rut }]);
      const transferencias = await importar('transferencias', [
        { ...TRANSFERENCIA, rut_transferencia: CLIENTE.rut },
      ]);

      expect(upserts[0].args.update).toMatchObject({ cliente_id: 42 });
      expect(upserts[1].args.update).toMatchObject({ cliente_id: 42 });
      expect(pagos.body.sin_cliente).toBe(0);
      expect(transferencias.body.sin_cliente).toBe(0);
    });

    it('`sin_cliente` cuenta solo las que quedan sin cliente', async () => {
      pagosExistentes = [
        { ...PAGO_EXISTENTE, cliente_id: 7 },
        { ...PAGO_EXISTENTE, folio_number: 'IMP-0002', cliente_id: null },
      ];

      const { body } = await importar('pagos', [
        PAGO,
        { ...PAGO, folio_number: 'IMP-0002' },
        { ...PAGO, folio_number: 'IMP-0003' },
      ]);

      expect(body).toMatchObject({ creados: 1, actualizados: 2, sin_cliente: 2 });
    });

    it('un `cliente_rut` vacío no tapa el RUT del banco', async () => {
      const { body } = await importar('transferencias', [
        { ...TRANSFERENCIA, cliente_rut: '', rut_transferencia: CLIENTE.rut },
      ]);

      expect(upserts[0].args.create).toMatchObject({ cliente_id: 42 });
      expect(body.sin_cliente).toBe(0);
    });
  });

  // ── Idempotencia ──────────────────────────────────────────────────────────

  describe('idempotencia', () => {
    it('el upsert va contra la clave natural, nunca contra el id', async () => {
      await importar('pagos', [PAGO]);

      expect(upserts[0].args.where).toEqual({
        document_type_folio_number: {
          document_type: 'BOLETAELEC',
          folio_number: 'IMP-0001',
        },
      });
    });

    it('la clave natural no se toca en el update: es por lo que se encontró la fila', async () => {
      await importar('pagos', [PAGO]);

      expect(upserts[0].args.update).not.toHaveProperty('document_type');
      expect(upserts[0].args.update).not.toHaveProperty('folio_number');
    });

    it('una clave repetida en el lote se escribe una sola vez, gana la última', async () => {
      const { body } = await importar('transferencias', [
        TRANSFERENCIA,
        { ...TRANSFERENCIA, monto: 31000 },
      ]);

      expect(upserts).toHaveLength(1);
      expect(upserts[0].args.create).toMatchObject({ monto: 31000 });
      // `recibidos` cuenta lo que mandó el cliente: que no cierre con
      // creados + actualizados es la señal de que el archivo traía duplicados.
      expect(body).toMatchObject({ recibidos: 2, creados: 1 });
    });

    it('`voucher_generado` no se importa ni se pisa', async () => {
      await importar('transferencias', [
        { ...TRANSFERENCIA, voucher_generado: 'FALSIFICADO-1' },
      ]);

      expect(upserts[0].args.create).not.toHaveProperty('voucher_generado');
      expect(upserts[0].args.update).not.toHaveProperty('voucher_generado');
    });
  });

  // ── Validación ────────────────────────────────────────────────────────────

  describe('validación', () => {
    it('el error dice QUÉ FILA falló', async () => {
      const { status, body } = await importar('pagos', [
        PAGO,
        { ...PAGO, folio_number: 'IMP-0002', date: '20/08/2026' },
      ]);

      expect(status).toBe(400);
      expect(body).toHaveProperty(['items.1.date']);
    });

    it.each(['2026-02-31', '2026-13-45', '2025-02-29', '2026-00-10', '0000-01-01'])(
      'rechaza la fecha inexistente %s en todos los campos de fecha',
      async (mala) => {
        const pagos = await importar('pagos', [
          { ...PAGO, date: mala, entry_date: mala, expiration_date: mala },
        ]);
        const transferencias = await importar('transferencias', [
          { ...TRANSFERENCIA, fecha: mala },
        ]);

        expect(pagos.status).toBe(400);
        expect(Object.keys(pagos.body).sort()).toEqual([
          'items.0.date',
          'items.0.entry_date',
          'items.0.expiration_date',
        ]);
        expect(transferencias.status).toBe(400);
        expect(Object.keys(transferencias.body)).toEqual(['items.0.fecha']);
        expect(upserts).toHaveLength(0);
      },
    );

    it('acepta el 29 de febrero de un año bisiesto', async () => {
      const { status } = await importar('pagos', [{ ...PAGO, date: '2028-02-29' }]);

      expect(status).toBe(200);
    });

    it('nada se escribe si una sola fila es inválida', async () => {
      await importar('pagos', [PAGO, { ...PAGO, folio_number: '' }]);

      // Media ingesta aplicada es peor que ninguna: nadie sabría desde qué
      // fila retomar.
      expect(upserts).toHaveLength(0);
    });

    it('exige la clave natural: sin ella no hay idempotencia', async () => {
      const { status, body } = await importar('pagos', [
        { date: '2026-08-20', credit: 100 },
      ]);

      expect(status).toBe(400);
      expect(body).toHaveProperty(['items.0.document_type']);
      expect(body).toHaveProperty(['items.0.folio_number']);
    });

    it('rechaza montos con decimales — CLP no tiene centavos (D5)', async () => {
      const { status, body } = await importar('pagos', [{ ...PAGO, credit: 24990.5 }]);

      expect(status).toBe(400);
      expect(String(body['items.0.credit'])).toContain('entero');
    });

    it('un lote vacío es un 400, no un 200 que no hizo nada', async () => {
      const { status } = await importar('pagos', []);

      expect(status).toBe(400);
    });

    it(`rechaza más de ${MAX_FILAS_IMPORT} filas`, async () => {
      const muchas = Array.from({ length: MAX_FILAS_IMPORT + 1 }, (_, i) => ({
        ...PAGO,
        folio_number: `IMP-${i}`,
      }));

      const { status, body } = await importar('pagos', muchas);

      expect(status).toBe(400);
      expect(String(body.items)).toContain('Partí el archivo');
    });

    it('descarta claves que no están en el formato en vez de rechazar el archivo', async () => {
      // `whitelist: true` del pipe global: un export con columnas de más
      // —`id`, `cliente_str`, `cliente_existe`— tiene que poder reimportarse.
      const { status } = await importar('pagos', [
        { ...PAGO, id: 999, cliente_str: 'Juan Pérez', cliente_existe: true },
      ]);

      expect(status).toBe(200);
      expect(upserts[0].args.create).not.toHaveProperty('id');
    });
  });

  // ── Normalización ─────────────────────────────────────────────────────────

  describe('normalización', () => {
    it('`""` se guarda como null, no como texto vacío', async () => {
      // Un CSV convertido a JSON llena de cadenas vacías las celdas en blanco.
      await importar('transferencias', [{ ...TRANSFERENCIA, banco_origen: '  ' }]);

      expect(upserts[0].args.create).toMatchObject({ banco_origen: null });
    });

    it('las fechas se guardan a medianoche UTC, para que el round-trip cierre', async () => {
      await importar('pagos', [PAGO]);

      const { date } = upserts[0].args.create as { date: Date };
      expect(date.toISOString()).toBe('2026-08-20T00:00:00.000Z');
    });
  });
});
