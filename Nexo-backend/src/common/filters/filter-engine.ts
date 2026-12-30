import { BadRequestException } from '@nestjs/common';

import { INT4_MAX, INT4_MIN, SMALLINT_MAX, SMALLINT_MIN } from '../enteros';
import { ANIOS_CONSULTABLES, esConsultable, inicioDelDia, sumarDias } from '../fechas';
import { fragmentosDeRut } from '../rut';
import {
  CountFilterRequest,
  FilterCast,
  FilterMap,
  FilterResult,
  FilterScope,
  RawQuery,
} from './filter-map.types';

/**
 * ============================================================================
 * FilterEngine — traduce el query crudo de una request al `where` de Prisma.
 * ----------------------------------------------------------------------------
 * Un solo motor para las 5 entidades. Lo reusan el listado, `all-ids` y
 * `bulk-action`, que por contrato deben aplicar EXACTAMENTE los mismos filtros
 * (ROADMAP §3.8).
 *
 * Uso:
 *   const engine = new FilterEngine(CLIENTE_FILTERS);
 *   const { where, counts } = engine.build(req.query);
 *
 * Ver `filter-map.types.ts` para la regla de nombres y la notación de rutas.
 *
 * COMPORTAMIENTO ANTE ENTRADA INVÁLIDA: un valor que no castea (un `id=abc`
 * con `cast: 'int'`, una fecha malformada) se DESCARTA en silencio y la
 * consulta sigue sin ese filtro. Es lo que hace django-filter, que es contra
 * lo que está escrito el frontend. No se devuelve 400: un listado no debería
 * romperse porque el usuario tipeó una letra en un campo numérico.
 *
 * Una fecha bien escrita pero fuera de los años 2000 a 2100 sí es un 400: con
 * ella la base falla, y descartarla traería la tabla entera.
 *
 * Un entero bien escrito pero que no entra en la columna es otro caso: no hay
 * fila que pueda tenerlo, así que el filtro se aplica y no trae NINGUNA.
 * ============================================================================
 */
export class FilterEngine {
  constructor(private readonly map: FilterMap) {}

  build(query: RawQuery): FilterResult {
    const clauses: Record<string, unknown>[] = [];
    const counts: CountFilterRequest[] = [];

    for (const [key, def] of Object.entries(this.map)) {
      switch (def.type) {
        case 'exact': {
          const values = allValues(query[key]);
          if (values.length === 0) break;
          const { valores } = def;
          const casted = castAll(values, def.cast ?? 'string');
          if (casted.length === 0) break;
          const leaf = valores
            ? { in: casted.filter((valor) => valores.includes(valor as string)) }
            : igualAAlguno(casted, def.cast);
          clauses.push(nest(def.field, leaf, def.scope));
          break;
        }

        case 'relation': {
          const values = allValues(query[key]);
          if (values.length === 0) break;
          const casted = castAll(values, def.cast ?? 'string');
          if (casted.length === 0) break;
          const leaf = igualAAlguno(casted, def.cast);
          clauses.push(nest(def.path, leaf, def.scope));
          break;
        }

        case 'icontains': {
          const value = firstValue(query[key]);
          if (value === undefined) break;
          clauses.push(nest(def.field, insensitiveContains(value), def.scope));
          break;
        }

        case 'rut': {
          const value = firstValue(query[key]);
          if (value === undefined) break;
          const opciones = rutContains(def.field, value, def.scope);
          clauses.push(opciones.length === 1 ? opciones[0] : { OR: opciones });
          break;
        }

        case 'boolean': {
          const value = castOne(firstValue(query[key]), 'boolean');
          if (value === undefined) break;
          clauses.push(nest(def.field, value, def.scope));
          break;
        }

        case 'daterange': {
          const dia = (parametro: string, ultimo = 0): unknown => {
            const fecha = castOne(firstValue(query[parametro]), 'date') as Date | undefined;
            if (fecha && !esConsultable(sumarDias(fecha, -ultimo))) {
              throw new BadRequestException({ [parametro]: [ANIOS_CONSULTABLES] });
            }
            return fecha && def.instante ? inicioDelDia(fecha) : fecha;
          };
          const after = dia(`${key}_after`);
          if (after !== undefined) {
            clauses.push(nest(def.field, { gte: after }, def.scope));
          }
          // Límite superior EXCLUSIVO — ver DateRangeFilterDef.
          const before = dia(`${key}_before`, 1);
          if (before !== undefined) {
            clauses.push(nest(def.field, { lt: before }, def.scope));
          }
          break;
        }

        case 'numrange': {
          const cast = def.cast ?? 'int';
          const exact = castOne(firstValue(query[key]), cast);
          if (exact !== undefined) {
            clauses.push(
              nest(def.field, entra(exact, cast) ? { equals: exact } : NINGUNO, def.scope),
            );
          }
          const min = castOne(firstValue(query[`${key}_min`]), cast);
          if (min !== undefined && !quedaDebajo(min, cast)) {
            clauses.push(
              nest(def.field, entra(min, cast) ? { gte: min } : NINGUNO, def.scope),
            );
          }
          const max = castOne(firstValue(query[`${key}_max`]), cast);
          if (max !== undefined && !quedaEncima(max, cast)) {
            clauses.push(
              nest(def.field, entra(max, cast) ? { lte: max } : NINGUNO, def.scope),
            );
          }
          break;
        }

        case 'countrange': {
          const equals = conteo(firstValue(query[key]));
          const min = conteo(firstValue(query[`${key}_min`]));
          const max = conteo(firstValue(query[`${key}_max`]));
          if (equals === undefined && min === undefined && max === undefined) break;
          counts.push({
            relation: {
              table: def.relation.table,
              groupBy: def.relation.groupBy,
              targetField: def.relation.targetField ?? 'id',
            },
            ...(equals !== undefined ? { equals } : {}),
            ...(min !== undefined ? { min } : {}),
            ...(max !== undefined ? { max } : {}),
          });
          break;
        }

        case 'exclude': {
          const values = allValues(query[key]);
          if (values.length === 0) break;
          const casted = castAll(values, def.cast ?? 'string');
          const posibles = casted.filter((valor) => entra(valor, def.cast));
          // Excluir algo que no puede existir no excluye nada.
          if (posibles.length === 0) break;
          const leaf = igualAAlguno(posibles, def.cast);
          clauses.push({ NOT: nest(def.path, leaf, def.scope) });
          break;
        }

        case 'not': {
          const value = castOne(firstValue(query[key]), def.cast ?? 'string');
          if (value === undefined || !entra(value, def.cast)) break;
          clauses.push(nest(def.field, { not: value }, def.scope));
          break;
        }

        case 'search': {
          const value = firstValue(query[key]);
          if (value === undefined) break;
          clauses.push({
            OR: [
              ...def.fields.map((field) =>
                nest(field, insensitiveContains(value), def.scope),
              ),
              ...(def.rutFields ?? []).flatMap((field) =>
                rutContains(field, value, def.scope),
              ),
            ],
          });
          break;
        }

        case 'computed': {
          const value = castOne(firstValue(query[key]), def.cast ?? 'boolean');
          if (value === undefined) break;
          const clause = def.apply(value);
          if (clause) clauses.push(clause);
          break;
        }
      }
    }

    return {
      where: clauses.length > 0 ? { AND: clauses } : {},
      counts,
    };
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Una condición que ninguna fila cumple. */
const NINGUNO = { in: [] };

const LIMITES: Partial<Record<FilterCast, [min: number, max: number]>> = {
  int: [INT4_MIN, INT4_MAX],
  smallint: [SMALLINT_MIN, SMALLINT_MAX],
};

function quedaDebajo(valor: unknown, cast: FilterCast = 'string'): boolean {
  const limites = LIMITES[cast];
  return limites !== undefined && (valor as number) < limites[0];
}

function quedaEncima(valor: unknown, cast: FilterCast = 'string'): boolean {
  const limites = LIMITES[cast];
  return limites !== undefined && (valor as number) > limites[1];
}

/** Si la columna puede guardar ese valor. */
function entra(valor: unknown, cast?: FilterCast): boolean {
  return !quedaDebajo(valor, cast) && !quedaEncima(valor, cast);
}

/** Recibe al menos un valor; los que la columna no puede guardar se descartan. */
function igualAAlguno(valores: unknown[], cast?: FilterCast): unknown {
  const posibles = valores.filter((valor) => entra(valor, cast));
  return valores.length === 1 && posibles.length === 1 ? posibles[0] : { in: posibles };
}

/** Un conteo no se compara contra una columna: alcanza con recortarlo. */
function conteo(value: string | undefined): number | undefined {
  const valor = castOne(value, 'int') as number | undefined;
  return valor === undefined ? undefined : Math.min(Math.max(valor, INT4_MIN), INT4_MAX);
}

function insensitiveContains(value: string): Record<string, unknown> {
  return { contains: value, mode: 'insensitive' };
}

function rutContains(
  field: string,
  value: string,
  scope?: FilterScope,
): Record<string, unknown>[] {
  return fragmentosDeRut(value).map((fragmento) =>
    nest(field, insensitiveContains(fragmento), scope),
  );
}

/**
 * Arma el objeto anidado que corresponde a una ruta.
 *
 *   nest('rut', {contains:'x'})                    → { rut: { contains:'x' } }
 *   nest('sector.zona.zona', 'Sur')                → { sector: { zona: { zona:'Sur' } } }
 *   nest('direcciones[].sector.sector', 'Centro',
 *        { direcciones: { principal: true } })
 *     → { direcciones: { some: { principal:true, sector:{ sector:'Centro' } } } }
 */
export function nest(
  path: string,
  leaf: unknown,
  scope?: FilterScope,
): Record<string, unknown> {
  const segments = path.split('.');
  let acc: unknown = leaf;

  for (let i = segments.length - 1; i >= 0; i--) {
    const raw = segments[i];
    const isMany = raw.endsWith('[]');
    const name = isMany ? raw.slice(0, -2) : raw;

    acc = isMany
      ? { [name]: { some: { ...(scope?.[name] ?? {}), ...(acc as object) } } }
      : { [name]: acc };
  }

  return acc as Record<string, unknown>;
}

/**
 * Primer valor utilizable de un query param. Descarta vacíos y el literal
 * `"None"`, que es lo que manda el frontend cuando un select se limpia.
 */
export function firstValue(raw: unknown): string | undefined {
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const value = firstValue(item);
      if (value !== undefined) return value;
    }
    return undefined;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed === '' || trimmed === 'None' ? undefined : trimmed;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return undefined;
}

/** Todos los valores utilizables (el param puede venir repetido → `in`/`notIn`). */
export function allValues(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((item) => allValues(item));
  }
  const value = firstValue(raw);
  return value === undefined ? [] : [value];
}

/** Castea o devuelve `undefined` si el valor no es representable. */
export function castOne(
  value: string | undefined,
  kind: FilterCast,
): unknown | undefined {
  if (value === undefined) return undefined;

  switch (kind) {
    case 'string':
      return value;

    // Que el número entre en la columna lo mira quien arma la cláusula: acá
    // descartarlo borraría el filtro y traería la tabla entera.
    case 'int':
    case 'smallint':
      // Rechaza "12abc" y "1.5": Number() es estricto, parseInt no.
      return /^[+-]?\d+$/.test(value) ? Number(value) : undefined;

    case 'float': {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    }

    case 'boolean': {
      const normalized = value.toLowerCase();
      if (['true', '1', 'si', 'sí', 'yes'].includes(normalized)) return true;
      if (['false', '0', 'no'].includes(normalized)) return false;
      return undefined;
    }

    case 'date': {
      // `YYYY-MM-DD` se interpreta como medianoche UTC, que es lo que quiere
      // Prisma para columnas `@db.Date`.
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? undefined : parsed;
    }
  }
}

function castAll(values: string[], kind: FilterCast): unknown[] {
  return values
    .map((value) => castOne(value, kind))
    .filter((value) => value !== undefined);
}
