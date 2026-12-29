import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';

import { ZONA_POR_DEFECTO } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import {
  calcularPeriodos,
  instanteUtc,
  Periodo,
  Periodos,
} from './dashboard.periodos';

/**
 * ============================================================================
 * `/api/dashboard/stats/` — Fase 10
 * ----------------------------------------------------------------------------
 * Reemplaza los **~37 requests HTTP** que el dashboard hacía en cada carga en
 * frío (9 clientes + 9 órdenes + 9 servicios + 5 pagos + 5 transferencias),
 * estrangulados por un `asyncio.Semaphore(10)` que ya había sido subido de 5 a
 * 10 como parche.
 *
 * ── Por qué SQL crudo y no 37 `prisma.count()` ──────────────────────────────
 * Juntar los 37 counts en un `$transaction` habría dejado un solo request HTTP
 * pero **37 consultas** a Postgres, cada una con su propio scan. Con
 * `COUNT(*) FILTER (WHERE …)` son **cinco consultas, una por tabla**, y cada
 * una recorre su tabla una sola vez calculando todos sus contadores a la vez.
 * Ese es el punto de la fase: el cuello de botella no era el número de
 * conexiones HTTP, era la cantidad de trabajo repetido.
 *
 * `FILTER` es estándar SQL desde 2003 y Postgres lo soporta desde la 9.4; no
 * hay nada específico de Postgres acá salvo el `::int`.
 *
 * ── Los `::int` ─────────────────────────────────────────────────────────────
 * `count(*)` devuelve `bigint`, que Prisma mapea a `BigInt` de JS, que
 * `JSON.stringify` **no serializa** (tira `TypeError`). Es el mismo motivo por
 * el que las PK del schema son `Int` y no `BigInt` (ver la cabecera de
 * `schema.prisma`). Se castea en SQL en vez de convertir en JS para que el
 * problema no exista, en vez de arreglarlo 37 veces.
 *
 * ── Por qué las cinco consultas van en una transacción ──────────────────────
 * Sin ella, un alta de cliente entre la consulta 1 y la 5 dejaría el panel de
 * clientes contando un mundo y el de servicios contando otro. Es un panel de
 * lectura: la coherencia entre sus números importa más que los microsegundos.
 *
 * ── Qué NO hace ─────────────────────────────────────────────────────────────
 * No cachea. El cache SWR de 120 s sigue viviendo en el frontend
 * (`IndexState`), donde ya sabe invalidarse solo cuando alguien muta una de las
 * cinco entidades (`CacheSignalState`). Duplicarlo acá agregaría una segunda
 * fuente de verdad sobre cuán viejo es un número.
 * ============================================================================
 */

/**
 * Los ocho planes que el dashboard desglosa, con el nombre **exacto** con el
 * que están en `elementos` (MAYÚSCULAS, ver `prisma/seeds/catalogos.ts`).
 *
 * Es la misma lista que estaba hardcodeada en `index_service_state.py`, movida
 * acá. Sigue siendo una lista de presentación —el catálogo tiene 24 elementos y
 * el panel muestra 8—, así que **agregar un plan al catálogo no lo agrega al
 * dashboard**: hay que sumarlo acá y a la tarjeta del frontend. Antes pasaba
 * exactamente lo mismo, solo que la lista estaba del otro lado.
 */
const PLANES_DEL_PANEL = {
  plan_duo_clasico: 'PLAN DUO CLASICO',
  plan_duo_premium: 'PLAN DUO PREMIUM',
  plan_duo_superior: 'PLAN DUO SUPERIOR',
  internet_clasico: 'INTERNET CLASICO',
  internet_premium: 'INTERNET PREMIUM',
  internet_superior: 'INTERNET SUPERIOR',
  tv_fibra_optica: 'TV FIBRA OPTICA',
  tv_analogo: 'TV ANALOGO',
} as const;

/** Los tres estados de orden que el panel destaca. Mismo criterio que arriba. */
const ESTADOS_DEL_PANEL = {
  por_instalar: 'Por instalar',
  factibilidad: 'Factibilidad',
  programado: 'Programado',
} as const;

export interface DashboardStats {
  periodos: Periodos;
  clientes: Record<string, number>;
  ordenes: Record<string, number>;
  servicios: Record<string, number>;
  pagos: Record<string, number>;
  transferencias: Record<string, number>;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async stats(): Promise<DashboardStats> {
    const periodos = calcularPeriodos(
      this.config.get<string>('DASHBOARD_TIMEZONE') ?? ZONA_POR_DEFECTO,
    );

    const [clientes, ordenes, servicios, pagos, transferencias] =
      await this.prisma.$transaction([
        this.contarClientes(periodos),
        this.contarOrdenes(periodos),
        this.contarServicios(),
        this.contarPagos(periodos),
        this.contarTransferencias(periodos),
      ]);

    return {
      periodos,
      clientes: unaFila(clientes),
      ordenes: unaFila(ordenes),
      servicios: unaFila(servicios),
      pagos: unaFila(pagos),
      transferencias: unaFila(transferencias),
    };
  }

  /**
   * `morosos` cruza `moroso AND activo` — no es "todos los morosos" sino "los
   * morosos que siguen siendo clientes". Es lo que contaba
   * `IndexClientState` (`fetch({moroso: 'true', activo: 'true'})`) y lo que
   * tiene sentido en un panel: un moroso dado de baja ya no es cobrable.
   */
  private contarClientes(periodos: Periodos) {
    const mes = periodos.mes_actual;
    const previo = periodos.mes_anterior;

    return this.prisma.$queryRaw`
      SELECT
        (count(*) FILTER (WHERE activo))::int                AS activos,
        (count(*) FILTER (WHERE por_instalar))::int          AS por_instalar,
        (count(*) FILTER (WHERE moroso AND activo))::int     AS morosos,
        ${enRango('fecha_creacion', mes)}                    AS creados_mes_actual,
        ${enRango('moroso_desde', mes)}                      AS morosos_mes_actual,
        ${enRango('fecha_de_baja', mes)}                     AS bajas_mes_actual,
        ${enRango('fecha_creacion', previo)}                 AS creados_mes_anterior,
        ${enRango('moroso_desde', previo)}                   AS morosos_mes_anterior,
        ${enRango('fecha_de_baja', previo)}                  AS bajas_mes_anterior
      FROM clientes
    `;
  }

  /**
   * El `LEFT JOIN` a `estados_orden` es lo que permite contar los tres estados
   * en la misma pasada. Es LEFT y no INNER porque `estado_id` es nullable
   * (`onDelete: SetNull`): con un INNER, una orden sin estado desaparecería
   * también de los contadores por fecha, que no tienen nada que ver con el
   * estado.
   *
   * ⚠️ `fecha_programado` es la única columna `Timestamptz` del dashboard —el
   * resto son `Date`— y por eso se compara con `instanteUtc()`. Ver la nota en
   * `dashboard.periodos.ts`.
   */
  private contarOrdenes(periodos: Periodos) {
    const mes = periodos.mes_actual;
    const previo = periodos.mes_anterior;

    return this.prisma.$queryRaw`
      SELECT
        ${estadoEs(ESTADOS_DEL_PANEL.por_instalar)}   AS por_instalar,
        ${estadoEs(ESTADOS_DEL_PANEL.factibilidad)}   AS factibilidad,
        ${estadoEs(ESTADOS_DEL_PANEL.programado)}     AS programado,
        ${enRango('o.fecha_ingreso', mes)}            AS ingresos_mes_actual,
        ${enRangoInstante('o.fecha_programado', mes)} AS programados_mes_actual,
        ${enRango('o.fecha_contrato', mes)}           AS contratos_mes_actual,
        ${enRango('o.fecha_ingreso', previo)}            AS ingresos_mes_anterior,
        ${enRangoInstante('o.fecha_programado', previo)} AS programados_mes_anterior,
        ${enRango('o.fecha_contrato', previo)}           AS contratos_mes_anterior
      FROM ordenes_trabajo o
      LEFT JOIN estados_orden e ON e.id = o.estado_id
    `;
  }

  /**
   * Sin períodos: los servicios no se cuentan por fecha. Los totales por plan
   * son de servicios ACTIVOS, igual que `activos`: uno dado de baja ya no se
   * presta.
   */
  private contarServicios() {
    const porPlan = Object.entries(PLANES_DEL_PANEL).map(
      ([alias, elemento]) =>
        Prisma.sql`(count(*) FILTER (WHERE s.activo AND e.elemento = ${elemento}))::int AS ${Prisma.raw(alias)}`,
    );

    return this.prisma.$queryRaw`
      SELECT
        (count(*) FILTER (WHERE s.activo))::int AS activos,
        ${Prisma.join(porPlan, ', ')}
      FROM servicios s
      JOIN elementos e ON e.id = s.elemento_id
    `;
  }

  /**
   * `cliente_existe` es el mismo predicado calculado que usa el filtro del
   * listado: `cliente_id IS NOT NULL`. No es una columna.
   *
   * Los tres contadores de fecha van sobre `entry_date` —la fecha de carga en
   * el sistema origen— y no sobre `date`, que es la del documento. Es lo que
   * miraba `IndexPaymentState` (`entryDate_after` / `entryDate_before`): el
   * panel responde "cuánto entró hoy", no "cuánto se emitió hoy".
   */
  private contarPagos(periodos: Periodos) {
    return this.prisma.$queryRaw`
      SELECT
        ${enRango('entry_date', periodos.hoy)}           AS hoy,
        ${enRango('entry_date', periodos.semana_actual)} AS semana_actual,
        ${enRango('entry_date', periodos.mes_actual)}    AS mes_actual,
        (count(*) FILTER (WHERE cliente_id IS NOT NULL))::int AS clientes_existentes,
        (count(*) FILTER (WHERE cliente_id IS NULL))::int     AS sin_cliente_registrado
      FROM pagos
    `;
  }

  private contarTransferencias(periodos: Periodos) {
    return this.prisma.$queryRaw`
      SELECT
        ${enRango('fecha', periodos.hoy)}           AS hoy,
        ${enRango('fecha', periodos.semana_actual)} AS semana_actual,
        ${enRango('fecha', periodos.mes_actual)}    AS mes_actual,
        (count(*) FILTER (WHERE cliente_id IS NOT NULL))::int AS con_cliente,
        (count(*) FILTER (WHERE cliente_id IS NULL))::int     AS sin_cliente_registrado
      FROM transferencias
    `;
  }
}

/**
 * `count(*) FILTER (WHERE col >= desde AND col < hasta)` para una columna
 * `@db.Date`.
 *
 * El límite superior es **exclusivo**, igual que el `_before` de los filtros de
 * listado (ROADMAP §4): así "mes actual" y "mes anterior" no se pisan en el
 * día 1 y un pago no cuenta en los dos.
 *
 * `Prisma.raw` sobre el nombre de columna es seguro porque **nunca viene de
 * afuera**: son literales de este archivo. Las fechas, que sí son datos, van
 * como parámetros interpolados y no como texto en la consulta.
 */
function enRango(columna: string, periodo: Periodo): Prisma.Sql {
  return Prisma.sql`(count(*) FILTER (
    WHERE ${Prisma.raw(columna)} >= ${periodo.desde}::date
      AND ${Prisma.raw(columna)} <  ${periodo.hasta}::date
  ))::int`;
}

/**
 * Lo mismo para una columna `Timestamptz`. El literal lleva la `Z` explícita
 * para que Postgres no lo interprete con el `TimeZone` de la sesión, que
 * depende de cómo esté configurado el servidor.
 */
function enRangoInstante(columna: string, periodo: Periodo): Prisma.Sql {
  return Prisma.sql`(count(*) FILTER (
    WHERE ${Prisma.raw(columna)} >= ${instanteUtc(periodo.desde)}::timestamptz
      AND ${Prisma.raw(columna)} <  ${instanteUtc(periodo.hasta)}::timestamptz
  ))::int`;
}

function estadoEs(estado: string): Prisma.Sql {
  return Prisma.sql`(count(*) FILTER (WHERE e.estado = ${estado}))::int`;
}

/**
 * Las cinco consultas son agregados sin `GROUP BY`, así que devuelven
 * **exactamente una fila** — incluso sobre una tabla vacía, donde todos los
 * contadores valen 0. El `?? {}` es por si alguien agrega un `GROUP BY` sin
 * mirar esto.
 */
function unaFila(filas: unknown): Record<string, number> {
  return (filas as Record<string, number>[])[0] ?? {};
}
