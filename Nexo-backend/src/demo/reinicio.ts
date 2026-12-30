import { randomBytes } from 'node:crypto';

import { Prisma, PrismaClient } from '@prisma/client';

import { hashPassword } from '../auth/password';
import { hoy } from '../common/fechas';
import { DatosDemo, generarDatos } from './generador';

/** Todo lo que se vacía. `usuarios` no: sus sesiones siguen abiertas. */
const TABLAS = [
  'transacciones_webpay', 'actividades', 'movimientos_stock', 'pagos_proveedor', 'lineas_recepcion', 'recepciones', 'lineas_compra',
  'compras', 'notas_despacho', 'despachos', 'pagos', 'transferencias', 'lineas_pedido', 'pedidos', 'direcciones',
  'clientes', 'productos', 'categorias', 'proveedores', 'sectores', 'zonas',
];

/** Si la base se puede vaciar. La marca la escribe solo `sembrarDemo`. */
export async function esBaseDemo(prisma: Prisma.TransactionClient | PrismaClient): Promise<boolean> {
  return (await prisma.instalacion.findUnique({ where: { id: 1 } }))?.demo === true;
}

/** Cargar un año de datos puede no caber en los 5 s de Prisma. */
const LIMITE = { maxWait: 10_000, timeout: 120_000 };

/**
 * Primera vez: marca la base, que tiene que estar vacía, y la llena. Todo junto:
 * si se corta, no queda marcada. Una que ya quedó marcada y vacía se completa.
 */
export async function sembrarDemo(prisma: PrismaClient): Promise<void> {
  const contenido = await preparar();
  await prisma.$transaction(async (tx) => {
    if ((await tx.usuario.count()) > 0 || (await tx.cliente.count()) > 0) {
      throw new Error('La base no está vacía: no se puede convertir en una demo.');
    }
    await tx.instalacion.upsert({ where: { id: 1 }, create: { id: 1, demo: true }, update: { demo: true } });
    await rellenar(tx, contenido);
  }, LIMITE);
}

/**
 * Vuelve todo a su estado original, en una sola transacción: si algo falla,
 * quedan los datos anteriores. Se niega a correr sobre una base sin la marca.
 */
export async function reiniciarDemo(prisma: PrismaClient): Promise<void> {
  const contenido = await preparar();
  await prisma.$transaction(async (tx) => {
    if (!(await esBaseDemo(tx))) {
      throw new Error('Esta base no es una demo: el reinicio borraría datos reales.');
    }
    await rellenar(tx, contenido);
  }, LIMITE);
}

interface Contenido {
  datos: DatosDemo;
  password: string;
}

async function preparar(): Promise<Contenido> {
  return {
    datos: generarDatos(hoy(), new Date()),
    // Nadie entra con esta contraseña: en la demo se entra por perfil.
    password: await hashPassword(randomBytes(32).toString('hex')),
  };
}

async function rellenar(tx: Prisma.TransactionClient, { datos, password }: Contenido): Promise<void> {
  await tx.$executeRawUnsafe(`TRUNCATE ${TABLAS.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`);
  await cargar(tx, datos, password);
  await tx.instalacion.update({ where: { id: 1 }, data: { reiniciada_en: new Date() } });
}

async function cargar(tx: Prisma.TransactionClient, datos: DatosDemo, password: string): Promise<void> {
  // Las cuentas conservan su id entre reinicios, y con él la sesión abierta.
  const ids = new Map<number, number>();
  for (const { id, ...u } of datos.usuarios) {
    const cuenta = { ...u, email: `${u.username}@example.com`, is_active: true, password };
    const { id: real } = await tx.usuario.upsert({
      where: { username: u.username },
      create: cuenta,
      update: cuenta,
    });
    ids.set(id, real);
  }
  await tx.usuario.deleteMany({ where: { id: { notIn: [...ids.values()] } } });

  const claves = ['usuario_id', 'vendedor_id', 'repartidor_id', 'solicitada_por_id', 'enviada_por_id'];
  const conCuenta = <T extends object>(filas: T[]): T[] =>
    filas.map((fila) => {
      const copia = { ...fila } as Record<string, unknown>;
      for (const clave of claves) {
        if (typeof copia[clave] === 'number') copia[clave] = ids.get(copia[clave]);
      }
      return copia as T;
    });

  await tx.zona.createMany({ data: datos.zonas });
  await tx.sector.createMany({ data: datos.sectores });
  await tx.categoria.createMany({ data: datos.categorias });
  await tx.proveedor.createMany({ data: datos.proveedores });
  await tx.producto.createMany({ data: datos.productos });
  await tx.cliente.createMany({ data: conCuenta(datos.clientes) });
  await tx.direccion.createMany({ data: datos.direcciones });
  await tx.compra.createMany({ data: conCuenta(datos.compras) });
  await tx.lineaCompra.createMany({ data: datos.lineas_compra });
  await tx.recepcion.createMany({ data: conCuenta(datos.recepciones) });
  await tx.lineaRecepcion.createMany({ data: datos.lineas_recepcion });
  await tx.pagoProveedor.createMany({ data: conCuenta(datos.pagos_proveedor) });
  await tx.pedido.createMany({ data: conCuenta(datos.pedidos) });
  await tx.lineaPedido.createMany({ data: datos.lineas_pedido });
  await tx.despacho.createMany({ data: conCuenta(datos.despachos) });
  await tx.notaDespacho.createMany({ data: conCuenta(datos.notas_despacho) });
  await tx.pago.createMany({ data: datos.pagos });
  await tx.transferencia.createMany({ data: datos.transferencias });
  await tx.movimientoStock.createMany({ data: conCuenta(datos.movimientos) });
  await tx.actividad.createMany({ data: conCuenta(datos.actividades) });

  // Se cargaron con id propio: las secuencias tienen que seguir después del último.
  for (const tabla of TABLAS) {
    await tx.$executeRawUnsafe(
      `SELECT setval(pg_get_serial_sequence('"${tabla}"', 'id'), coalesce((SELECT max(id) FROM "${tabla}"), 0) + 1, false)`,
    );
  }
}
