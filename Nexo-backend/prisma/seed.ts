/**
 * ============================================================================
 * Seed de desarrollo — orquestador
 * ----------------------------------------------------------------------------
 *   npm run prisma:seed        (o `npx prisma db seed`)
 *   docker compose exec backend npm run prisma:seed
 *
 * Todo lo de acá es idempotente: correrlo N veces deja la base igual que
 * correrlo una. Se puede encadenar detrás de `prisma migrate` sin pensarlo.
 *
 *   · usuario admin y demo       (Fase 3 / AUTH_MODE=demo)
 *   · catálogos                  (Fase 4a) — datos reales de `config/utils/`
 *   · zonas y sectores           (Fase 4a) — Biobío y Araucanía, ver el archivo
 *   · pagos y transferencias     (Fase 8)  — D10: la fase es solo lectura, sin
 *                                            estas filas no hay nada que leer
 *
 * El volumen de prueba (~1000 clientes) llega en la Fase 11.
 * ============================================================================
 */
import { PrismaClient } from '@prisma/client';

import { sembrarCatalogos } from './seeds/catalogos';
import { sembrarPagosTransferencias } from './seeds/pagos-transferencias';
import { sembrarUsuarioAdmin, sembrarUsuarioDemo } from './seeds/usuario-admin';
import { sembrarZonasSectores } from './seeds/zonas-sectores';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  await sembrarUsuarioAdmin(prisma);
  await sembrarUsuarioDemo(prisma);
  await sembrarCatalogos(prisma);
  await sembrarZonasSectores(prisma);
  // Va último: necesita los sectores ya sembrados para armar la dirección
  // principal de sus clientes de prueba.
  await sembrarPagosTransferencias(prisma);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
