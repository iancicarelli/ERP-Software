import { PrismaClient } from '@prisma/client';

import { hashPassword } from '../../src/auth/password';

/**
 * Usuarios del sistema (Fase 3, ampliado con el modo demo).
 *
 * Idempotente y **no destructivo**: si el usuario ya existe no se toca, así que
 * correr el seed dos veces no pisa una contraseña que alguien haya cambiado.
 */
const DEFAULT_USERNAME = 'admin';
/** Solo para desarrollo — en producción `ADMIN_PASSWORD` es obligatoria. */
const DEFAULT_PASSWORD = 'admin';

export async function sembrarUsuarioAdmin(prisma: PrismaClient): Promise<void> {
  const username = process.env.ADMIN_USERNAME?.trim() || DEFAULT_USERNAME;
  const email = process.env.ADMIN_EMAIL?.trim() || null;
  const password = process.env.ADMIN_PASSWORD?.trim();

  if (!password && process.env.NODE_ENV === 'production') {
    throw new Error(
      'ADMIN_PASSWORD es obligatoria con NODE_ENV=production: el seed no crea ' +
        'un admin con contraseña por defecto en producción.',
    );
  }

  const existente = await prisma.usuario.findUnique({ where: { username } });
  if (existente) {
    console.log(`· usuario "${username}" ya existe (id=${existente.id}) — sin cambios`);
    return;
  }

  const usuario = await prisma.usuario.create({
    data: {
      username,
      email,
      password: await hashPassword(password ?? DEFAULT_PASSWORD),
      is_active: true,
      is_staff: true,
    },
  });

  console.log(`· usuario "${usuario.username}" creado (id=${usuario.id})`);
  if (!password) {
    console.warn(
      `  ⚠ contraseña por defecto "${DEFAULT_PASSWORD}". Definí ADMIN_PASSWORD ` +
        'en el .env antes de exponer esto fuera de tu máquina.',
    );
  }
}

/**
 * Usuario de la demostración (`AUTH_MODE=demo`).
 *
 * **No es un lujo: es una FK.** `notas_orden.added_by_id` referencia
 * `usuarios.id`, y el guard en modo demo pone este usuario en `request.user`
 * para que `@CurrentUser()` tenga algo real que devolver. Sin la fila, agregar
 * una nota desde la demo fallaría con un error de Prisma incomprensible.
 *
 * Que las notas de la demo queden firmadas "demo" y no "admin" también es
 * deliberado: al mirar el historial de una orden se distingue de un vistazo lo
 * que escribió alguien logueado de lo que escribió un visitante de paso.
 *
 * `is_staff: false` — hoy **nada** en la app mira ese flag, así que la demo ve
 * la aplicación entera igual. Es el lugar donde revisar el día que existan
 * roles: un visitante anónimo no debería heredar permisos de administrador.
 */
const DEMO_USERNAME = 'demo';
const DEMO_PASSWORD = 'demo';

export async function sembrarUsuarioDemo(prisma: PrismaClient): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    console.log('· usuario "demo" omitido (NODE_ENV=production)');
    return;
  }

  const username = process.env.DEMO_USERNAME?.trim() || DEMO_USERNAME;

  const existente = await prisma.usuario.findUnique({ where: { username } });
  if (existente) {
    console.log(`· usuario "${username}" ya existe (id=${existente.id}) — sin cambios`);
    return;
  }

  const usuario = await prisma.usuario.create({
    data: {
      username,
      email: null,
      // Tiene contraseña para poder entrar por `/login` como usuario de demo,
      // no solo por la sesión anónima del guard.
      password: await hashPassword(process.env.DEMO_PASSWORD?.trim() || DEMO_PASSWORD),
      is_active: true,
      is_staff: false,
    },
  });

  console.log(`· usuario "${usuario.username}" creado (id=${usuario.id}) — modo demo`);
}
