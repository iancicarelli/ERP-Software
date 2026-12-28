/**
 * ============================================================================
 * Seed de desarrollo — orquestador
 * ----------------------------------------------------------------------------
 *   npm run prisma:seed        (o `npx prisma db seed`)
 *   docker compose exec backend npm run prisma:seed
 *
 * Todo lo de acá es idempotente: correrlo N veces deja la base igual que
 * correrlo una.
 *
 * Con `--si-vacia` (así lo llama `docker-entrypoint.sh` en cada arranque) no
 * hace nada si ya hay usuarios. Importa: los catálogos se RECONCILIAN, así que
 * sembrar en cada reinicio borraría los técnicos o sectores agregados a mano.
 *
 * Los clientes, pagos y transferencias de ejemplo no se siembran con
 * NODE_ENV=production y AUTH_MODE=strict: esa es la instalación de una empresa.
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
  if (process.argv.includes('--si-vacia') && (await prisma.usuario.count()) > 0) {
    console.log('· la base ya tiene usuarios: no se siembra');
    return;
  }

  await sembrarCatalogos(prisma);
  await sembrarZonasSectores(prisma);
  // Después de los sectores: los necesita para armar la dirección principal de
  // sus clientes de prueba.
  if (process.env.NODE_ENV !== 'production' || process.env.AUTH_MODE === 'demo') {
    await sembrarPagosTransferencias(prisma);
  }
  // Los usuarios van al final: son la marca que mira `--si-vacia`. Si algo de
  // arriba falla, el próximo arranque vuelve a intentarlo completo.
  await sembrarUsuarioDemo(prisma);
  await sembrarUsuarioAdmin(prisma);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
