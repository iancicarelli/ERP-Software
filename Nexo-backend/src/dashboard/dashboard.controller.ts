import { Controller, Get } from '@nestjs/common';

import { Roles } from '../auth';
import { DashboardService, DashboardStats } from './dashboard.service';

/**
 * ============================================================================
 * `/api/dashboard/` — Fase 10
 * ----------------------------------------------------------------------------
 * | Ruta | Método | Status | Consumido por |
 * |------|--------|--------|---------------|
 * | `/dashboard/stats/` | GET | 200 | `IndexState.load_stats()` |
 *
 * **Una ruta, un request, las 37 métricas.** Antes el dashboard hacía ~37
 * requests HTTP en cada carga en frío, uno por número, cada uno pidiendo
 * `?limit=1` a un listado solo para leerle el `count`.
 *
 * ⚠️ **No lo envuelve el `PaginationInterceptor`.** El interceptor solo actúa
 * sobre respuestas que son un array (ver `pagination.interceptor.ts`) y esto es
 * un objeto, así que sale tal cual. Si algún día devolviera una lista, habría
 * que marcarlo para que no se convierta en `{count, next, previous, results}`.
 * ============================================================================
 */
@Roles('admin', 'finanzas', 'vendedor')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('stats')
  stats(): Promise<DashboardStats> {
    return this.dashboard.stats();
  }
}
