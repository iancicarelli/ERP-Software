import { Global, INestApplication, Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';

import { configureDrfLayer } from '../common/drf-layer';
import { PrismaService } from '../prisma/prisma.service';
import { DashboardModule } from './dashboard.module';

/**
 * ============================================================================
 * `/api/dashboard/stats/` sobre HTTP — Fase 10
 * ----------------------------------------------------------------------------
 * Lo que se prueba acá es el **contrato** y la **forma de consultar**: que sea
 * un request, cinco consultas y una transacción, y que la respuesta salga sin
 * envolver. Que los números sean los correctos se verificó contra la base real
 * comparando las 37 métricas con los listados que reemplaza — un doble de
 * Prisma no puede probar eso, porque probaría el doble y no el SQL.
 * ============================================================================
 */

/** Cada `$queryRaw` que ejecutó el servicio, en orden. */
let consultas: Array<{ sql: string; valores: unknown[] }> = [];
/** Cuántas veces se abrió una transacción. */
let transacciones = 0;

interface FragmentoSql {
  strings: string[];
  values: unknown[];
}

/**
 * ⚠️ **`Prisma.Sql` no existe en runtime** — el cliente generado lo exporta
 * solo como tipo, así que `valor instanceof Prisma.Sql` no da `false`: tira
 * `TypeError: Right-hand side of 'instanceof' is not an object`. Se reconoce
 * un fragmento por su forma (`strings` + `values`), que es lo único garantizado.
 */
function esFragmento(valor: unknown): valor is FragmentoSql {
  return (
    typeof valor === 'object' &&
    valor !== null &&
    Array.isArray((valor as FragmentoSql).strings) &&
    Array.isArray((valor as FragmentoSql).values)
  );
}

/**
 * Aplana los parámetros de un template de `$queryRaw`. Los fragmentos que arma
 * el servicio traen sus propios valores adentro, así que hay que bajar
 * recursivamente para ver las fechas que llegan a la consulta.
 */
function valoresDe(valores: unknown[]): unknown[] {
  return valores.flatMap((valor) =>
    esFragmento(valor) ? valoresDe(valor.values) : [valor],
  );
}

/** Reconstruye el texto de la consulta, con `?` donde van los parámetros. */
function textoDe(strings: TemplateStringsArray, valores: unknown[]): string {
  return strings
    .map((parte, i) => {
      const valor = valores[i];
      return parte + (esFragmento(valor) ? textoDeFragmento(valor) : '');
    })
    .join('');
}

function textoDeFragmento(fragmento: FragmentoSql): string {
  return fragmento.strings
    .map((parte, i) => {
      const valor = fragmento.values[i];
      if (valor === undefined) return parte;
      return parte + (esFragmento(valor) ? textoDeFragmento(valor) : '?');
    })
    .join('');
}

const FILA_VACIA = { total: 0 };

const prismaFalso = {
  $queryRaw: (strings: TemplateStringsArray, ...valores: unknown[]) => {
    consultas.push({ sql: textoDe(strings, valores), valores: valoresDe(valores) });
    return Promise.resolve([FILA_VACIA]);
  },
  $transaction: (arg: unknown) => {
    transacciones += 1;
    return Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => Promise<unknown>)(prismaFalso);
  },
} as unknown as PrismaService;

@Global()
@Module({
  providers: [{ provide: PrismaService, useValue: prismaFalso }],
  exports: [PrismaService],
})
class PrismaFalsoModule {}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({
      DASHBOARD_TIMEZONE: 'UTC',
    })] }),
    PrismaFalsoModule,
    DashboardModule,
  ],
})
class AppDeTestModule {}

describe('/api/dashboard/stats/ sobre HTTP', () => {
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
    consultas = [];
    transacciones = 0;
  });

  const pedir = async (): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await fetch(`${baseUrl}/api/dashboard/stats/`);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  describe('contrato', () => {
    it('200 con las cinco secciones y los períodos', async () => {
      const { status, body } = await pedir();

      expect(status).toBe(200);
      expect(Object.keys(body).sort()).toEqual([
        'clientes',
        'ordenes',
        'pagos',
        'periodos',
        'servicios',
        'transferencias',
      ]);
    });

    // El interceptor solo envuelve arrays, pero conviene fijarlo: si esto
    // devolviera `{count, next, previous, results}`, el frontend leería `count`
    // como si fuera una métrica.
    it('NO lo envuelve el PaginationInterceptor', async () => {
      const { body } = await pedir();

      expect(body).not.toHaveProperty('results');
      expect(body).not.toHaveProperty('count');
    });

    it('los períodos dicen con qué zona y cuándo se calcularon', async () => {
      const { body } = await pedir();
      const periodos = body.periodos as Record<string, unknown>;

      expect(Object.keys(periodos).sort()).toEqual([
        'generado',
        'hoy',
        'mes_actual',
        'mes_anterior',
        'semana_actual',
        'zona_horaria',
      ]);
      expect(periodos.zona_horaria).toBe('UTC');
    });
  });

  describe('cómo consulta', () => {
    // El punto entero de la Fase 10: antes eran ~37 requests HTTP y 37 scans.
    it('una consulta por tabla — cinco en total, no 37', async () => {
      await pedir();

      expect(consultas).toHaveLength(5);
    });

    it('las cinco van en UNA transacción, para que los paneles no se contradigan', async () => {
      await pedir();

      expect(transacciones).toBe(1);
    });

    it('cada consulta toca una sola tabla', async () => {
      await pedir();

      const tablas = ['clientes', 'ordenes_trabajo', 'servicios', 'pagos', 'transferencias'];
      tablas.forEach((tabla, i) => {
        expect(consultas[i].sql).toContain(`FROM ${tabla}`);
      });
    });

    it('usa `COUNT(*) FILTER` y no un count por métrica', async () => {
      await pedir();

      for (const consulta of consultas) {
        expect(consulta.sql).toContain('count(*) FILTER');
      }
    });

    it('los totales por plan cuentan solo servicios activos', async () => {
      await pedir();

      const { sql } = consultas[2];
      const porPlan = sql.match(/count\(\*\) FILTER \(WHERE [^)]*elemento = [^)]*\)/g);

      expect(porPlan).toHaveLength(8);
      for (const contador of porPlan ?? []) expect(contador).toContain('s.activo AND');
    });

    // `count(*)` devuelve bigint y `JSON.stringify` no serializa BigInt.
    it('castea los contadores a int', async () => {
      await pedir();

      for (const consulta of consultas) {
        expect(consulta.sql).toContain('::int');
      }
    });
  });

  describe('parámetros', () => {
    it('las fechas viajan como parámetros, no interpoladas en el SQL', async () => {
      await pedir();

      const fechas = consultas.flatMap((c) =>
        c.valores.filter((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)),
      );

      expect(fechas.length).toBeGreaterThan(0);
      // Si alguna fecha estuviera pegada al texto, aparecería acá.
      for (const consulta of consultas) {
        expect(consulta.sql).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      }
    });

    it('los nombres de estado y de plan también son parámetros', async () => {
      await pedir();

      const [, ordenes, servicios] = consultas;

      expect(ordenes.valores).toEqual(
        expect.arrayContaining(['Por instalar', 'Factibilidad', 'Programado']),
      );
      expect(servicios.valores).toEqual(
        expect.arrayContaining(['PLAN DUO CLASICO', 'TV ANALOGO']),
      );
    });

    it('la única columna Timestamptz se compara con un instante UTC explícito', async () => {
      await pedir();

      const [, ordenes] = consultas;

      expect(ordenes.sql).toContain('::timestamptz');
      expect(ordenes.valores).toEqual(
        expect.arrayContaining([expect.stringMatching(/T00:00:00\.000Z$/)]),
      );
    });
  });
});
