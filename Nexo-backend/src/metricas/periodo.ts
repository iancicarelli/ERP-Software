import { BadRequestException } from '@nestjs/common';

import { ANIOS_CONSULTABLES, esConsultable, hoy, esFechaReal, sumarDias } from '../common';

/** `hasta` es exclusivo: el primer día que ya no entra. */
export interface Periodo {
  desde: Date;
  hasta: Date;
}

export interface Comparacion {
  actual: Periodo;
  anterior: Periodo;
}

/** Lo más largo que se puede pedir de una vez. */
const MAX_ANIOS = 5;

export const PERIODOS = ['mes', 'mes_anterior', 'trimestre', 'anio'] as const;
export type NombreDePeriodo = (typeof PERIODOS)[number];

const mes = (fecha: Date, meses = 0): Date =>
  new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth() + meses, 1));

const enAnios = (fecha: Date, anios: number): Date =>
  new Date(Date.UTC(fecha.getUTCFullYear() + anios, fecha.getUTCMonth(), fecha.getUTCDate()));

/**
 * El período pedido y el anterior con el que se compara.
 *
 * Un período en curso se compara con los mismos días del anterior: el 10 de
 * enero contra los primeros 10 días de diciembre, no contra el mes entero.
 */
export function calcularPeriodo(
  { periodo = 'mes', desde, hasta }: { periodo?: string; desde?: string; hasta?: string },
  dia: Date = hoy(),
): Comparacion {
  const manana = sumarDias(dia, 1);

  if (desde || hasta) {
    if (!esFechaReal(desde) || !esFechaReal(hasta) || desde.length !== 10 || hasta.length !== 10) {
      throw new BadRequestException({ desde: ['Indica las dos fechas, con formato AAAA-MM-DD.'] });
    }
    for (const [campo, valor] of Object.entries({ desde, hasta })) {
      if (!esConsultable(new Date(valor))) throw new BadRequestException({ [campo]: [ANIOS_CONSULTABLES] });
    }
    const actual = { desde: new Date(desde), hasta: sumarDias(new Date(hasta), 1) };
    const dias = Math.round((actual.hasta.getTime() - actual.desde.getTime()) / 86_400_000);
    if (dias < 1) throw new BadRequestException({ hasta: ['Debe ser igual o posterior a la fecha de inicio.'] });
    if (actual.hasta > enAnios(actual.desde, MAX_ANIOS)) {
      throw new BadRequestException({ hasta: [`Elige un período de ${MAX_ANIOS} años o menos.`] });
    }
    return { actual, anterior: { desde: sumarDias(actual.desde, -dias), hasta: actual.desde } };
  }

  if (periodo === 'mes_anterior') {
    return {
      actual: { desde: mes(dia, -1), hasta: mes(dia) },
      anterior: { desde: mes(dia, -2), hasta: mes(dia, -1) },
    };
  }

  const meses = periodo === 'anio' ? 12 : periodo === 'trimestre' ? 3 : periodo === 'mes' ? 1 : 0;
  if (meses === 0) {
    throw new BadRequestException({ periodo: [`Debe ser uno de: ${PERIODOS.join(', ')}.`] });
  }
  const inicio = mes(dia, -(dia.getUTCMonth() % meses));
  const inicioAnterior = mes(inicio, -meses);
  const transcurridos = Math.round((manana.getTime() - inicio.getTime()) / 86_400_000);
  const corte = sumarDias(inicioAnterior, transcurridos);
  return {
    actual: { desde: inicio, hasta: manana },
    anterior: { desde: inicioAnterior, hasta: corte < inicio ? corte : inicio },
  };
}

/** Variación en porcentaje, con un decimal. `null` si antes no había nada o hubo pérdida. */
export const variacion = (actual: number, anterior: number): number | null =>
  anterior <= 0 ? null : Math.round(((actual - anterior) / anterior) * 1000) / 10;
