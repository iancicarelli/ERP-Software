import { INestApplication } from '@nestjs/common';

import { DrfExceptionFilter } from './errors/drf-exception.filter';
import { createDrfValidationPipe } from './errors/drf-validation.pipe';
import { PaginationInterceptor } from './pagination/pagination.interceptor';

/**
 * Registra la capa de compatibilidad DRF completa (Fase 2).
 *
 * Está en una función y no suelto en `main.ts` para que el test de integración
 * (`drf-layer.integration.spec.ts`) monte EXACTAMENTE la misma configuración:
 * si alguien agrega o saca un interceptor acá, el test lo cubre solo.
 *
 * Ninguna de las tres piezas necesita inyección de dependencias, por eso van
 * como instancias y no como providers `APP_FILTER` / `APP_PIPE`.
 */
export function configureDrfLayer(app: INestApplication): void {
  // ── Tamaño máximo del cuerpo ──────────────────────────────────────────────
  // El default de Express es **100 kB**, y con eso el tope de
  // `MAX_FILAS_IMPORT` de la ingesta (D10) era una promesa que el servidor no
  // podía cumplir: un archivo de 5.000 pagos pesa ~700 kB y moría en el
  // body-parser, con un 500, antes de que la validación llegara a mirarlo.
  //
  // 8 MB deja holgura sobre ese tope sin volverse un vector de abuso: el
  // `ArrayMaxSize` del DTO sigue siendo el límite real, y este número solo
  // existe para que ese límite sea alcanzable.
  const app_ = app as INestApplication & {
    useBodyParser?: (tipo: string, opciones: { limit: string }) => void;
  };
  app_.useBodyParser?.('json', { limit: LIMITE_CUERPO });
  app_.useBodyParser?.('urlencoded', { limit: LIMITE_CUERPO });

  // Errores con forma DRF: `{campo: [msgs]}` en validación, `{detail}` en el resto.
  app.useGlobalFilters(new DrfExceptionFilter());
  // Validación que emite ese mismo shape en vez del `{message, error, statusCode}`.
  app.useGlobalPipes(createDrfValidationPipe());
  // Listados envueltos en `{count, next, previous, results}`.
  app.useGlobalInterceptors(new PaginationInterceptor());
}

/**
 * Holgado sobre el peso de un lote de `MAX_FILAS_IMPORT` filas (~700 kB con las
 * columnas de pago). Se deja como constante para que se lea al lado del tope
 * que justifica el número.
 */
const LIMITE_CUERPO = '8mb';
