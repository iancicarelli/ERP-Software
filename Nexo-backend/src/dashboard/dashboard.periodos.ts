/**
 * ============================================================================
 * Períodos del dashboard — Fase 10
 * ----------------------------------------------------------------------------
 * Las 37 métricas del dashboard se agrupan en cuatro ventanas de tiempo: hoy,
 * la semana en curso, el mes en curso y el mes anterior. Este archivo las
 * calcula, y es el único lugar del backend que decide qué día es "hoy".
 *
 * ── Por qué se calculan acá y no en el frontend ─────────────────────────────
 * Antes las calculaban los cinco sub-states del dashboard, cada uno por su
 * cuenta, con `datetime.date.today()` del contenedor `frontend`. Eso tenía dos
 * problemas: **cinco copias** de la misma aritmética de calendario (que ya
 * habían divergido — ver más abajo), y el día lo definía la zona horaria del
 * contenedor, que es UTC.
 *
 * ── Zona horaria ────────────────────────────────────────────────────────────
 * Todas las columnas contra las que se filtra son `@db.Date` salvo una: son
 * **días de calendario, sin hora ni zona**. Preguntar "qué pagos entraron hoy"
 * es una pregunta sobre el calendario del negocio, no sobre UTC: a las 21:00 en
 * Chile, UTC ya está en el día siguiente y el dashboard mostraba el día
 * equivocado durante las últimas cuatro horas de cada jornada.
 *
 * Por eso el día sale de `DASHBOARD_TIMEZONE` (default `America/Santiago`) y no
 * del reloj del proceso. Esto **no** cierra el hueco de zona horaria que la
 * Fase 2 dejó abierto para los `Timestamptz` de toda la app — ese sigue
 * pendiente y se cierra de una vez, no campo por campo. Acá el alcance es
 * chico y bien definido: qué día de calendario es hoy.
 *
 * ── Un desvío deliberado respecto del comportamiento anterior ───────────────
 * Los cinco sub-states no coincidían entre sí. `IndexPaymentState` definía la
 * semana como lunes→lunes siguiente y el mes como día 1→día 1 del mes que
 * viene; `IndexTransferState` cerraba las dos ventanas en **mañana**. O sea:
 * "Este Mes" contaba cosas distintas en el panel de pagos y en el de
 * transferencias.
 *
 * Acá hay una sola definición, la que promete la etiqueta: la semana es la
 * semana completa y el mes es el mes completo. La diferencia solo se nota si
 * hay filas con fecha futura dentro del período — que en tablas de
 * conciliación sería un dato erróneo de por sí.
 * ============================================================================
 */

/** Rango `[desde, hasta)` — el límite superior es EXCLUSIVO, como el `_before`
 *  de los filtros de listado (ROADMAP §4). */
export interface Periodo {
  /** `YYYY-MM-DD`, inclusive. */
  desde: string;
  /** `YYYY-MM-DD`, **exclusivo**. */
  hasta: string;
}

export interface Periodos {
  hoy: Periodo;
  semana_actual: Periodo;
  mes_actual: Periodo;
  mes_anterior: Periodo;
  /** Con qué zona horaria se decidió qué día es hoy. */
  zona_horaria: string;
  /** Instante en que se calcularon, para que el cliente sepa qué tan fresco es. */
  generado: string;
}

export const ZONA_POR_DEFECTO = 'America/Santiago';

/**
 * Los cuatro períodos, con el día de hoy leído en `zona`.
 *
 * `ahora` es inyectable para que los tests no dependan del reloj.
 */
export function calcularPeriodos(
  zona: string = ZONA_POR_DEFECTO,
  ahora: Date = new Date(),
): Periodos {
  const hoy = diaDeCalendarioEn(zona, ahora);

  // Lunes de la semana en curso. `getUTCDay()` da 0 para domingo; se convierte
  // a la semana ISO (lunes = 0) para que la semana no empiece en domingo.
  const diaDeLaSemana = (hoy.getUTCDay() + 6) % 7;
  const lunes = sumarDias(hoy, -diaDeLaSemana);

  const primeroDelMes = new Date(
    Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1),
  );
  const primeroDelSiguiente = sumarMeses(primeroDelMes, 1);
  const primeroDelAnterior = sumarMeses(primeroDelMes, -1);

  return {
    hoy: { desde: iso(hoy), hasta: iso(sumarDias(hoy, 1)) },
    semana_actual: { desde: iso(lunes), hasta: iso(sumarDias(lunes, 7)) },
    mes_actual: { desde: iso(primeroDelMes), hasta: iso(primeroDelSiguiente) },
    mes_anterior: { desde: iso(primeroDelAnterior), hasta: iso(primeroDelMes) },
    zona_horaria: zona,
    generado: ahora.toISOString(),
  };
}

/**
 * Un `YYYY-MM-DD` cualquiera → el instante UTC de su medianoche.
 *
 * Hace falta para la única columna del dashboard que **no** es `@db.Date`:
 * `ordenes_trabajo.fecha_programado` es `Timestamptz`. Se compara contra
 * medianoche UTC y no contra medianoche local a propósito — es exactamente lo
 * que hace el `FilterEngine` con un `_after` / `_before` (`castOne(…, 'date')`
 * construye un `Date` desde el string, que JS interpreta como UTC). Cambiarlo
 * acá haría que el dashboard y el listado de órdenes contaran distinto.
 */
export function instanteUtc(fecha: string): string {
  return `${fecha}T00:00:00.000Z`;
}

/**
 * Qué día de calendario es, en `zona`.
 *
 * Se devuelve como un `Date` en **medianoche UTC**, que acá no representa un
 * instante sino un día de calendario: toda la aritmética de abajo es de
 * calendario (sumar días, sumar meses) y hacerla en UTC la deja inmune a los
 * cambios de horario de verano, que sí romperían un `Date` local.
 *
 * `en-CA` porque su formato de fecha corta ya es `YYYY-MM-DD`; el locale se fija
 * a mano para no depender del `LANG` del contenedor.
 */
function diaDeCalendarioEn(zona: string, ahora: Date): Date {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora);

  const [anio, mes, dia] = partes.split('-').map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia));
}

function sumarDias(fecha: Date, dias: number): Date {
  const resultado = new Date(fecha);
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado;
}

/**
 * Suma meses conservando el día 1. Solo se usa sobre el primero del mes, así que
 * no hace falta el manejo de "31 de enero + 1 mes".
 */
function sumarMeses(primeroDeMes: Date, meses: number): Date {
  return new Date(
    Date.UTC(primeroDeMes.getUTCFullYear(), primeroDeMes.getUTCMonth() + meses, 1),
  );
}

function iso(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

/** `true` si la zona la entiende `Intl` — lo usa la validación del entorno. */
export function zonaHorariaValida(zona: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zona });
    return true;
  } catch {
    return false;
  }
}
