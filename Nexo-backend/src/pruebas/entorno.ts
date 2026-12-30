import { randomUUID } from 'node:crypto';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { PrismaClient, Rol } from '@prisma/client';

import { configureDrfLayer } from '../common/drf-layer';

type Cuerpo = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Respuesta {
  status: number;
  body: Cuerpo;
  texto: string;
  headers: Headers;
}

type Llamar = (metodo: string, ruta: string, cuerpo?: unknown) => Promise<Respuesta>;

export interface Entorno {
  prisma: PrismaClient;
  /** Una función por rol, con la sesión ya abierta. */
  como: Record<Rol, Llamar>;
  anonimo: Llamar;
  url: string;
  ids: Record<Rol, number>;
  cerrar: () => Promise<void>;
}

/**
 * La aplicación completa, por HTTP y sobre una base propia recién migrada. Así
 * se prueban juntos permisos, validación, transacciones y restricciones.
 */
export async function crearEntorno(
  variables: Record<string, string> = {},
  sembrar?: (prisma: PrismaClient) => Promise<void>,
): Promise<Entorno> {
  const servidor = process.env.TEST_DATABASE_URL!;
  const nombre = `nexo_prueba_${randomUUID().slice(0, 8)}`;
  const admin = new PrismaClient({ datasourceUrl: servidor });
  // Dos copias a la vez de la misma plantilla fallan: se hacen de a una.
  await admin.$transaction(
    async (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(77)`.then(() => crearBase(servidor, nombre)),
    { maxWait: 20_000, timeout: 20_000 },
  );

  const url = new URL(servidor);
  url.pathname = `/${nombre}`;
  url.search = '';
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    JWT_SECRET: 'secreto-de-prueba-de-mas-de-32-caracteres',
    AUTH_MODE: 'strict',
    ...variables,
  });

  const prisma = new PrismaClient({ datasourceUrl: url.toString() });
  const ids = {} as Record<Rol, number>;
  if (sembrar) await sembrar(prisma);
  else {
    for (const rol of Object.values(Rol)) {
      const usuario = await prisma.usuario.create({ data: { username: rol, nombre: `Persona ${rol}`, rol, password: 'x' } });
      ids[rol] = usuario.id;
    }
  }

  const { AppModule } = await import('../app.module');
  const { AuthService } = await import('../auth');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  app.set('trust proxy', ['loopback']);
  configureDrfLayer(app);
  await app.listen(0, '127.0.0.1');
  const base = `${await app.getUrl()}/api`;

  const llamar =
    (token?: string): Llamar =>
    async (metodo, ruta, cuerpo) => {
      const respuesta = await fetch(`${base}${ruta}`, {
        method: metodo,
        headers: {
          ...(cuerpo !== undefined && { 'content-type': 'application/json' }),
          ...(token && { authorization: `Bearer ${token}` }),
        },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      });
      const texto = await respuesta.text();
      let body: Cuerpo = null;
      try {
        body = JSON.parse(texto);
      } catch {
        // CSV, PDF o vacío: queda en `texto`.
      }
      return { status: respuesta.status, body, texto, headers: respuesta.headers };
    };

  const como = {} as Record<Rol, Llamar>;
  if (!sembrar) {
    for (const rol of Object.values(Rol)) {
      como[rol] = llamar((await app.get(AuthService).entrarComo(rol)).access);
    }
  }

  return {
    prisma,
    como,
    ids,
    url: base,
    anonimo: llamar(),
    cerrar: async () => {
      await app.close();
      await prisma.$disconnect();
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${nombre}" WITH (FORCE)`);
      await admin.$disconnect();
    },
  };
}

async function crearBase(servidor: string, nombre: string): Promise<void> {
  const conexion = new PrismaClient({ datasourceUrl: servidor });
  await conexion.$executeRawUnsafe(`CREATE DATABASE "${nombre}" TEMPLATE "nexo_pruebas_plantilla"`);
  await conexion.$disconnect();
}

/** Lo mínimo para vender: un cliente con dirección y dos productos con stock. */
export async function datosBase({ prisma }: Entorno) {
  const zona = await prisma.zona.create({ data: { zona: 'Centro' } });
  const comuna = await prisma.sector.create({ data: { sector: 'Concepción', zona_id: zona.id } });
  const categoria = await prisma.categoria.create({ data: { nombre: 'Ferretería' } });
  const proveedor = await prisma.proveedor.create({
    data: { rut: '55.700.100-4', nombre: 'Proveedor Norte', condicion_pago: 30 },
  });
  const producto = (codigo: string, precio: number, costo: number, stock: number) =>
    prisma.producto.create({
      data: { codigo, nombre: `Producto ${codigo}`, categoria_id: categoria.id, precio, costo, stock, stock_minimo: 3 },
    });
  const cliente = await prisma.cliente.create({
    data: {
      rut: '55.100.000-1',
      tipo: 'empresa',
      nombre: 'Constructora Andes',
      condicion_pago: 30,
      direcciones: { create: { direccion: 'Maipú 742', sector_id: comuna.id, principal: true } },
    },
    include: { direcciones: true },
  });
  return {
    zona,
    comuna,
    categoria,
    proveedor,
    cliente,
    direccion: cliente.direcciones[0],
    taladro: await producto('TAL', 1000, 600, 10),
    cemento: await producto('CEM', 200, 150, 50),
  };
}
