import { ZONA_POR_DEFECTO, zonaHorariaValida } from '../common';
import {
  calcularPeriodos,
  instanteUtc,
} from './dashboard.periodos';

/**
 * ============================================================================
 * Unit de los períodos del dashboard.
 * ----------------------------------------------------------------------------
 * Es la parte de la Fase 10 donde se puede meter un bug silencioso: un límite
 * mal puesto no rompe nada, solo hace que un número esté mal para siempre.
 * ============================================================================
 */

/** Un miércoles, para que el lunes de la semana no coincida con el día. */
const MIERCOLES = new Date('2026-09-16T15:00:00.000Z');

describe('calcularPeriodos', () => {
  describe('límites', () => {
    const p = calcularPeriodos('UTC', MIERCOLES);

    it('`hoy` cubre un solo día, con el límite superior exclusivo', () => {
      expect(p.hoy).toEqual({ desde: '2026-09-16', hasta: '2026-09-17' });
    });

    it('la semana empieza el LUNES, no el domingo', () => {
      expect(p.semana_actual).toEqual({ desde: '2026-09-14', hasta: '2026-09-21' });
    });

    it('el mes va del día 1 al día 1 del siguiente', () => {
      expect(p.mes_actual).toEqual({ desde: '2026-09-01', hasta: '2026-10-01' });
    });

    it('el mes anterior termina donde empieza el actual', () => {
      expect(p.mes_anterior.hasta).toBe(p.mes_actual.desde);
      expect(p.mes_anterior).toEqual({ desde: '2026-08-01', hasta: '2026-09-01' });
    });

    // Sin esto, un cliente creado el día 1 contaría en los dos meses y la suma
    // de "mes actual + mes anterior" no daría el total.
    it('mes actual y mes anterior no se solapan', () => {
      expect(p.mes_anterior.hasta).toBe(p.mes_actual.desde);
    });
  });

  describe('bordes del calendario', () => {
    it('un domingo pertenece a la semana que empezó el lunes anterior', () => {
      // El bug clásico: `getUTCDay()` da 0 para domingo, así que sin convertir
      // a semana ISO el domingo arrancaría su propia semana.
      const p = calcularPeriodos('UTC', new Date('2026-09-20T12:00:00.000Z'));

      expect(p.semana_actual).toEqual({ desde: '2026-09-14', hasta: '2026-09-21' });
    });

    it('un lunes es el primer día de su propia semana', () => {
      const p = calcularPeriodos('UTC', new Date('2026-09-14T12:00:00.000Z'));

      expect(p.semana_actual.desde).toBe('2026-09-14');
    });

    it('la semana puede cruzar el cambio de mes', () => {
      const p = calcularPeriodos('UTC', new Date('2026-10-01T12:00:00.000Z'));

      expect(p.semana_actual).toEqual({ desde: '2026-09-28', hasta: '2026-10-05' });
    });

    it('en enero, el mes anterior es diciembre del año pasado', () => {
      const p = calcularPeriodos('UTC', new Date('2026-01-15T12:00:00.000Z'));

      expect(p.mes_anterior).toEqual({ desde: '2025-12-01', hasta: '2026-01-01' });
    });

    it('en diciembre, el mes actual termina en enero del año siguiente', () => {
      const p = calcularPeriodos('UTC', new Date('2026-12-10T12:00:00.000Z'));

      expect(p.mes_actual).toEqual({ desde: '2026-12-01', hasta: '2027-01-01' });
    });

    it('febrero de un año bisiesto no descoloca al mes siguiente', () => {
      const p = calcularPeriodos('UTC', new Date('2028-02-29T12:00:00.000Z'));

      expect(p.mes_actual).toEqual({ desde: '2028-02-01', hasta: '2028-03-01' });
      expect(p.hoy).toEqual({ desde: '2028-02-29', hasta: '2028-03-01' });
    });
  });

  describe('zona horaria', () => {
    // El motivo de que la zona sea configurable: las columnas son `@db.Date`
    // —días de calendario— y a las 21:00 en Chile, UTC ya está en el día
    // siguiente. Con UTC el dashboard mostraba el día equivocado durante las
    // últimas cuatro horas de cada jornada.
    it('a las 23:00 de Chile, "hoy" sigue siendo el día chileno', () => {
      const instante = new Date('2026-09-17T02:00:00.000Z'); // 23:00 del 16 en Chile

      expect(calcularPeriodos('America/Santiago', instante).hoy.desde).toBe('2026-09-16');
      expect(calcularPeriodos('UTC', instante).hoy.desde).toBe('2026-09-17');
    });

    it('el default es la zona de Chile', () => {
      expect(calcularPeriodos(undefined, MIERCOLES).zona_horaria).toBe(ZONA_POR_DEFECTO);
      expect(ZONA_POR_DEFECTO).toBe('America/Santiago');
    });

    it('informa con qué zona y en qué momento se calculó', () => {
      const p = calcularPeriodos('UTC', MIERCOLES);

      expect(p.zona_horaria).toBe('UTC');
      expect(p.generado).toBe(MIERCOLES.toISOString());
    });

    // Chile cambia de hora en septiembre. La aritmética es de calendario sobre
    // fechas UTC justamente para que un día de 23 h no le coma un día al mes.
    it('un cambio de horario de verano no corre los límites del mes', () => {
      const p = calcularPeriodos('America/Santiago', new Date('2026-09-07T12:00:00.000Z'));

      expect(p.mes_actual).toEqual({ desde: '2026-09-01', hasta: '2026-10-01' });
    });
  });
});

describe('instanteUtc', () => {
  // `fecha_programado` es `Timestamptz`, la única del dashboard. La `Z` es lo
  // que impide que Postgres lo interprete con el TimeZone de la sesión.
  it('convierte un día de calendario en medianoche UTC explícita', () => {
    expect(instanteUtc('2026-09-16')).toBe('2026-09-16T00:00:00.000Z');
  });

  it('coincide con lo que hace el FilterEngine al castear una fecha', () => {
    // `castOne(value, 'date')` hace `new Date("2026-09-16")`, que JS interpreta
    // como UTC. Si esto dejara de coincidir, el dashboard y el listado de
    // órdenes contarían distinto sobre la misma columna.
    expect(new Date(instanteUtc('2026-09-16')).getTime()).toBe(
      new Date('2026-09-16').getTime(),
    );
  });
});

describe('zonaHorariaValida', () => {
  it.each(['UTC', 'America/Santiago', 'Europe/Madrid'])('acepta %s', (zona) => {
    expect(zonaHorariaValida(zona)).toBe(true);
  });

  it.each(['Chile', 'no-existe', ''])('rechaza %s', (zona) => {
    expect(zonaHorariaValida(zona)).toBe(false);
  });
});
