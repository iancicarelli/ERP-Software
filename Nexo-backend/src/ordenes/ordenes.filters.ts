import { FilterMap } from '../common';

/**
 * ============================================================================
 * Filtros de `/api/ordenes/` — Fase 7
 * ----------------------------------------------------------------------------
 * FUENTE: `Nexo-frontend/Nexo/config/order/order_filter_config.py`, que declara
 * **52 query params**. Es el config más grande de los cinco.
 *
 * Recordatorio de la regla de nombres (`common/filters/filter-map.types.ts`):
 * la clave ES el param, salvo en `daterange` (genera `_after`/`_before`) y
 * `numrange` (genera la clave pelada, `_min` y `_max`).
 *
 * El mismo mapa lo usan el listado y `all-ids`, que por contrato tienen que
 * aplicar exactamente los mismos filtros (§3.8).
 * ============================================================================
 */
export const ORDEN_FILTERS: FilterMap = {
  // ── Texto libre ───────────────────────────────────────────────────────────
  // Busca sobre el SNAPSHOT de la orden, no sobre el cliente relacionado (D9):
  // una orden con `cliente_id` en null igual tiene que aparecer.
  search: {
    type: 'search',
    fields: ['nombre1', 'apellido1', 'apellido2'],
    rutFields: ['rut'],
  },
  rut: { type: 'rut', field: 'rut' },
  id: { type: 'exact', field: 'id', cast: 'int' },
  // No sale del config: lo manda la ficha del cliente para su tabla de órdenes.
  cliente_id: { type: 'exact', field: 'cliente_id', cast: 'int' },

  // ── Fechas ────────────────────────────────────────────────────────────────
  // Las cinco son `daterange`: cada una consume `<key>_after` y `<key>_before`,
  // con el límite superior EXCLUSIVO (ver `DateRangeFilterDef`).
  fecha_ingreso: { type: 'daterange', field: 'fecha_ingreso' },
  fecha_contrato: { type: 'daterange', field: 'fecha_contrato' },
  fecha_pago: { type: 'daterange', field: 'fecha_pago' },
  fecha_programado: { type: 'daterange', field: 'fecha_programado' },
  fecha_instalado: { type: 'daterange', field: 'fecha_instalado' },

  // ── Catálogos relacionados ────────────────────────────────────────────────
  // Llegan como NOMBRE, no como id: los tres son `rx.select` poblados con
  // etiquetas.
  //
  // `estado_estado` va como `relation` (igualdad exacta) porque la lista del
  // frontend (`config/utils/estado_config.py`) coincide **carácter por
  // carácter** con las 8 filas de `estados_orden`. Verificado contra la base.
  estado_estado: { type: 'relation', path: 'estado.estado' },

  // `servicio_servicio` y `causa_causa` **también son `relation`** desde que se
  // cerró R9 (2026-09-01). Hasta entonces iban como `icontains`, mitigando a
  // medias que el frontend poblara esos dos selects con catálogos que no eran
  // los de la tabla contra la que filtran (`ELEMENTOS` en MAYÚSCULAS y
  // `CAUSAS_BAJA`, las causas de baja de un CLIENTE).
  //
  // Ahora el frontend ofrece `causas_orders_config.py` y
  // `elementos_orders_config.py`, que son **la fuente literal** de la que salió
  // el seed de `causas_orden` y `servicios_orden` (`prisma/seeds/catalogos.ts`):
  // las etiquetas calzan carácter por carácter, igual que `estado_estado`.
  //
  // ⚠️ Y volver a exacto no es cosmético, **arregla un segundo bug**: con
  // `icontains`, elegir "Plan Duo Clasico" traía también las órdenes de "Plan
  // Duo Clasico + Anexo", porque el nombre de un servicio es prefijo de otro.
  // El usuario veía filas que no había pedido y ninguna señal de por qué.
  servicio_servicio: { type: 'relation', path: 'servicio.servicio' },
  causa_causa: { type: 'relation', path: 'causa.causa' },

  // ── Ubicación ─────────────────────────────────────────────────────────────
  // A diferencia de clientes (D4), la orden SÍ tiene `zona_id` y `sector_id`
  // propios: no hay que resolverlos por la dirección, y por eso no hace falta
  // `scope`.
  sector_sector: { type: 'relation', path: 'sector.sector' },
  zona_zona: { type: 'relation', path: 'zona.zona' },
  zona_exclude: { type: 'exclude', path: 'zona.zona' },

  // ── Flags (15) ────────────────────────────────────────────────────────────
  contrato_nuevo: { type: 'boolean', field: 'contrato_nuevo' },
  modificacion_plan: { type: 'boolean', field: 'modificacion_plan' },
  migracion: { type: 'boolean', field: 'migracion' },
  traslado: { type: 'boolean', field: 'traslado' },
  pago_instalacion: { type: 'boolean', field: 'pago_instalacion' },
  medidor_luz: { type: 'boolean', field: 'medidor_luz' },
  ducto: { type: 'boolean', field: 'ducto' },
  poda: { type: 'boolean', field: 'poda' },
  vecino: { type: 'boolean', field: 'vecino' },
  postacion: { type: 'boolean', field: 'postacion' },
  abierto: { type: 'boolean', field: 'abierto' },
  evaluacion: { type: 'boolean', field: 'evaluacion' },
  bienvenida: { type: 'boolean', field: 'bienvenida' },
  comision: { type: 'boolean', field: 'comision' },
  comision_pagada: { type: 'boolean', field: 'comision_pagada' },

  // ── Cantidades ────────────────────────────────────────────────────────────
  // Cada una consume tres params: exacto, `_min` y `_max`. Ojo con el par
  // `anexos_extras` / `anexos_extras_exterior`: son claves distintas y el motor
  // hace lookup exacto, así que `anexos_extras_exterior_min` no lo captura el
  // rango de `anexos_extras`.
  anexos_extras: { type: 'numrange', field: 'anexos_extras' },
  anexos_extras_exterior: { type: 'numrange', field: 'anexos_extras_exterior' },
  sintonizadores: { type: 'numrange', field: 'sintonizadores' },
  extensores_wifi: { type: 'numrange', field: 'extensores_wifi' },

  // ── Personas (D8) ─────────────────────────────────────────────────────────
  // `icontains`, no `exact`: es lo que hace que el corte de los nombres
  // compuestos deje de importar. Buscar "Juan" en `tecnico_nombre1` encuentra a
  // "Juan Carlos" igual, así que un corte discutible no le cambia el resultado
  // al usuario. Sin esto, D8 habría quedado bloqueada esperando a negocio.
  vendedor_nombre1: { type: 'icontains', field: 'vendedor.nombre1' },
  vendedor_apellido1: { type: 'icontains', field: 'vendedor.apellido1' },
  vendedor_apellido2: { type: 'icontains', field: 'vendedor.apellido2' },
  tecnico_nombre1: { type: 'icontains', field: 'tecnico.nombre1' },
  tecnico_apellido1: { type: 'icontains', field: 'tecnico.apellido1' },
  tecnico_apellido2: { type: 'icontains', field: 'tecnico.apellido2' },
};

/**
 * ✅ **R9 cerrado el 2026-09-01.** `causa_causa` y `servicio_servicio` ofrecían
 * opciones que no salían de la tabla contra la que filtran:
 *
 * | Filtro | Opciones que mostraba | Tabla real | Solapamiento |
 * |--------|-----------------------|------------|--------------|
 * | `causa_causa` | `CAUSAS_BAJA` (6 causas de baja de cliente) | `causas_orden` (9) | **ninguno** |
 * | `servicio_servicio` | `ELEMENTOS` (24, MAYÚSCULAS) | `servicios_orden` (17, Capitalizado) | parcial |
 *
 * El backend filtraba bien; lo que estaba mal era de dónde sacaba las etiquetas
 * el `rx.select`. La corrección fue del lado del frontend
 * (`config/order/order_filter_config.py` ahora importa
 * `utils/orders/causas_orders_config.py` y
 * `utils/orders/elementos_orders_config.py`), y acá los dos filtros volvieron a
 * `relation`.
 *
 * **La pregunta de negocio sigue abierta**: cuáles son las causas correctas de
 * una orden de trabajo. Lo que se resolvió es que el filtro ofrezca las causas
 * que existen en `causas_orden` en vez de las de baja de un cliente; si negocio
 * decide otra lista, se cambia el catálogo —seed y tabla— y estos dos filtros
 * no se tocan.
 */
