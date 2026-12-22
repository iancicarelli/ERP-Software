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
let pagosExistentes: Array<{ document_type: string; folio_number: string }> = [];
let transferenciasExistentes: Array<{ codigo_transferencia: string }> = [];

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
    findMany: () => Promise.resolve(clientes),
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
      pagosExistentes = [{ document_type: 'BOLETAELEC', folio_number: 'IMP-0001' }];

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
