import { PrismaClient } from '@prisma/client';

import { CATEGORIAS, ZONAS } from '../src/demo/catalogo';
import { reiniciarDemo, sembrarDemo } from '../src/demo/reinicio';
import { sembrarUsuarioAdmin } from './seeds/usuario-admin';

/**
 * Datos iniciales.
 *
 *   --si-vacia        Solo si no hay usuarios. Es lo que corre al arrancar.
 *   --reiniciar-demo  Vuelve la demo a su estado original. Se niega si la base no
 *                     se creó como demo.
 *
 * Con AUTH_MODE=demo se crea la distribuidora de ejemplo. Con strict, solo lo
 * mínimo para empezar: zonas, comunas, categorías y el primer administrador.
 */
const prisma = new PrismaClient();

async function main(): Promise<void> {
  if (process.argv.includes('--reiniciar-demo')) {
    await reiniciarDemo(prisma);
    console.log('· demo reiniciada');
    return;
  }
  if (process.argv.includes('--si-vacia') && (await prisma.usuario.count()) > 0) {
    console.log('· la base ya tiene usuarios: no se siembra');
    return;
  }
  if (process.env.AUTH_MODE === 'demo') {
    await sembrarDemo(prisma);
    console.log('· base creada como demo, con un año de datos ficticios');
    return;
  }

  for (const [zona, comunas] of ZONAS) {
    const { id } = await prisma.zona.upsert({ where: { zona }, create: { zona }, update: {} });
    for (const sector of comunas) {
      await prisma.sector.upsert({ where: { sector }, create: { sector, zona_id: id }, update: {} });
    }
  }
  for (const nombre of CATEGORIAS) {
    await prisma.categoria.upsert({ where: { nombre }, create: { nombre }, update: {} });
  }
  console.log('· zonas, comunas y categorías iniciales');
  await sembrarUsuarioAdmin(prisma);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
