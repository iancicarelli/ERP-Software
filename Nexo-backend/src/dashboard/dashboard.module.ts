import { Module } from '@nestjs/common';

import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

/**
 * Dashboard (Fase 10). No declara providers de datos propios: lee las cinco
 * tablas con SQL crudo a través de `PrismaService`, que es global.
 *
 * No reusa los servicios de entidad a propósito. `ClientesService` y compañía
 * construyen un `where` de Prisma a partir del `FilterEngine` y devuelven filas
 * serializadas; acá no hace falta ni una cosa ni la otra —los filtros son fijos
 * y lo único que se devuelve son contadores—, y pasar por ellos habría
 * significado volver a las 37 consultas que esta fase vino a eliminar.
 */
@Module({
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
