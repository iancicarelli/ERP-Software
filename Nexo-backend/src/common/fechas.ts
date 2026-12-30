import { ValidateBy } from 'class-validator';

/**
 * ============================================================================
 * Formateo de fechas para las respuestas de la API
 * ----------------------------------------------------------------------------
 * Prisma devuelve `Date` y `JSON.stringify` lo emitiría como
 * `"2026-08-04T00:00:00.000Z"`. Los inputs del navegador no aceptan ese
 * formato: `<input type="date">` quiere `YYYY-MM-DD` y
 * `<input type="datetime-local">` quiere `YYYY-MM-DDTHH:MM`.
 *
 * El frontend recorta por las suyas (`hook_process_data()` trunca a 10 o a 16
 * según el campo), pero mandar una fecha con hora y zona en un campo que no las
 * tiene es mentir sobre el dato.
 * ============================================================================
 */

const FECHA =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)?)?$/;

/**
 * `AAAA-MM-DD`, con hora y zona opcionales, y que **exista**: `new Date()`
 * convierte el 31 de febrero en 3 de marzo sin avisar, y `@IsDateString()` lo
 * deja pasar.
 */
export function esFechaReal(valor: unknown): valor is string {
  const partes = typeof valor === 'string' ? FECHA.exec(valor) : null;
  if (!partes) return false;

  const [anio, mes, dia] = partes.slice(1, 4).map(Number);
  const diasDelMes = new Date(Date.UTC(2000 + (anio % 400), mes, 0)).getUTCDate();
  return anio >= 1 && mes >= 1 && mes <= 12 && dia >= 1 && dia <= diasDelMes;
}

/** Valida con `esFechaReal()`. Reemplaza a `@IsDateString()`. */
export function IsFechaReal(message: string): PropertyDecorator {
  return ValidateBy(
    { name: 'isFechaReal', validator: { validate: esFechaReal } },
    { message },
  );
}

/** El día escrito no pasa de `hoy()`. De una fecha mal escrita ya avisa `IsFechaReal`. */
export function IsFechaNoFutura(message: string): PropertyDecorator {
  const validate = (valor: unknown) =>
    !esFechaReal(valor) || valor.slice(0, 10) <= hoy().toISOString().slice(0, 10);
  return ValidateBy({ name: 'isFechaNoFutura', validator: { validate } }, { message });
}

/**
 * Fecha del payload → `Date`. Sin zona explícita se lee como **UTC**, que es
 * como la devuelve `fechaHora()`. `new Date("2026-08-11T14:30")` usaría la zona
 * del servidor y correría la hora en cada guardado.
 */
export function aFecha(valor: string | null | undefined): Date | null | undefined {
  if (valor === undefined) return undefined;
  if (valor === null || valor === '') return null;

  const conZona = FECHA.exec(valor)?.[5] !== undefined;
  const soloDia = valor.length === 10;
  return new Date(conZona || soloDia ? valor : `${valor.replace(' ', 'T')}Z`);
}

/** Los años que se pueden consultar. Fuera de ellos la base falla, y nadie vendió nada. */
export const ANIOS_CONSULTABLES = 'Debe estar entre los años 2000 y 2100.';
export const esConsultable = (fecha: Date): boolean =>
  fecha.getUTCFullYear() >= 2000 && fecha.getUTCFullYear() <= 2100;

/** `Date` → `"YYYY-MM-DD"`. Para columnas `@db.Date`. */
export function soloFecha(fecha: Date | null): string | null {
  return fecha ? fecha.toISOString().slice(0, 10) : null;
}

/**
 * `Date` → `"YYYY-MM-DDTHH:MM"`. Para las columnas `@db.Timestamptz` que el
 * frontend renderiza como `datetime-local` (`fecha_programado`) o como `date`
 * truncando (`fecha_instalado`, `kobo_submission_time`).
 *
 * ⚠️ **Se emite en UTC, sin convertir a hora de Chile.** No es un descuido: el
 * `datetime-local` manda de vuelta un string sin zona (`"2026-08-11T14:30"`),
 * que se guarda tal cual, así que lo que el usuario escribe es lo que después
 * lee — el round-trip es exacto. Tratarlo como hora de Chile al leer y no al
 * escribir correría el valor 3 o 4 horas en cada guardado.
 *
 * La contra es que el instante guardado no es el instante UTC real, lo que
 * importa para los filtros por rango de fecha. Es el mismo hueco de zona
 * horaria que ya dejó anotado la Fase 2: se cierra cuando haya datos reales y
 * se decida la zona de toda la aplicación, no campo por campo.
 */
export function fechaHora(fecha: Date | null): string | null {
  return fecha ? fecha.toISOString().slice(0, 16) : null;
}

/** Zona del negocio si no se configura `DASHBOARD_TIMEZONE`. */
export const ZONA_POR_DEFECTO = 'America/Santiago';

/**
 * Qué día de calendario es, en `zona`.
 *
 * Es la definición de "hoy" de toda la aplicación: la usan los períodos del
 * dashboard y la fecha de alta de clientes y órdenes.
 *
 * Se devuelve como un `Date` en **medianoche UTC**, que acá no representa un
 * instante sino un día de calendario: la aritmética de
 * `dashboard.periodos.ts` es de calendario (sumar días, sumar meses) y hacerla en UTC la deja inmune a los
 * cambios de horario de verano, que sí romperían un `Date` local.
 *
 * `en-CA` porque su formato de fecha corta ya es `YYYY-MM-DD`; el locale se fija
 * a mano para no depender del `LANG` del contenedor.
 */
export function diaDeCalendarioEn(zona: string = ZONA_POR_DEFECTO, ahora: Date = new Date()): Date {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora);

  const [anio, mes, dia] = partes.split('-').map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia));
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

/** El día de hoy en `DASHBOARD_TIMEZONE`, como fecha de calendario. */
export function hoy(): Date {
  return diaDeCalendarioEn(process.env.DASHBOARD_TIMEZONE || ZONA_POR_DEFECTO);
}

export function sumarDias(fecha: Date, dias: number): Date {
  const resultado = new Date(fecha);
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado;
}

/** Un instante escrito en hora local, para mostrar: "30-12-2026 15:04". */
export function horaLocal(instante: Date | null): string | null {
  if (!instante) return null;
  const partes = new Intl.DateTimeFormat('es-CL', {
    timeZone: process.env.DASHBOARD_TIMEZONE || ZONA_POR_DEFECTO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instante);
  const p = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value ?? '';
  return `${p('day')}-${p('month')}-${p('year')} ${p('hour')}:${p('minute')}`;
}

/** El instante en que empieza ese día de calendario en `DASHBOARD_TIMEZONE`. */
export function inicioDelDia(dia: Date): Date {
  const zona = process.env.DASHBOARD_TIMEZONE || ZONA_POR_DEFECTO;
  const desfase = (instante: Date): number => {
    const partes = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: zona,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        hourCycle: 'h23',
      })
        .formatToParts(instante)
        .map(({ type, value }) => [type, Number(value)]),
    );
    const local = Date.UTC(partes.year, partes.month - 1, partes.day, partes.hour, partes.minute);
    return local - instante.getTime();
  };
  // Dos pasadas: el desfase puede cambiar entre la medianoche UTC y la local.
  const aproximado = new Date(dia.getTime() - desfase(dia));
  return new Date(dia.getTime() - desfase(aproximado));
}
