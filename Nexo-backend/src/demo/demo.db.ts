import type { PrismaClient } from '@prisma/client';

import { crearEntorno, Entorno } from '../pruebas/entorno';
import { sembrarDemo, reiniciarDemo } from './reinicio';

type Fila = Record<string, unknown>;

describe('demo y métricas', () => {
  let e: Entorno;
  let entrar: (perfil: string) => (metodo: string, ruta: string, cuerpo?: unknown) => Promise<{ status: number; body: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const tokens: Record<string, string> = {};
  let base = '';

  beforeAll(async () => {
    e = await crearEntorno(
      { AUTH_MODE: 'demo', WEBPAY_AMBIENTE: 'integracion', URL_PUBLICA: 'http://localhost:3000' },
      sembrarDemo,
    );
    for (const perfil of ['admin', 'vendedor', 'bodega', 'repartidor', 'finanzas']) {
      const r = await e.anonimo('POST', '/demo/entrar/', { perfil: `demo.${perfil}` });
      expect(r.status).toBe(200);
      tokens[perfil] = r.body.access;
    }
    base = e.url;
    entrar = (perfil) => async (metodo, ruta, cuerpo) => {
      const r = await fetch(`${base}${ruta}`, {
        method: metodo,
        headers: { authorization: `Bearer ${tokens[perfil]}`, 'content-type': 'application/json' },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
  }, 60_000);
  afterAll(() => e?.cerrar());

  it('ofrece los cinco perfiles y nada más se abre sin sesión', async () => {
    expect((await e.anonimo('GET', '/demo/perfiles/')).body.perfiles.map((p: Fila) => p.rol)).toEqual([
      'admin', 'vendedor', 'bodega', 'repartidor', 'finanzas',
    ]);
    expect((await e.anonimo('POST', '/demo/entrar/', { perfil: 'carla.munoz' })).status).toBe(400);
    for (const ruta of ['/pedidos/', '/usuarios/', '/inicio/', '/metricas/resumen/']) {
      expect((await e.anonimo('GET', ruta)).status).toBe(401);
    }
  });

  it('los perfiles no se pueden cambiar ni bloquear', async () => {
    const { body } = await entrar('admin')('GET', '/usuarios/');
    const perfil = body.results.find((u: Fila) => u.username === 'demo.vendedor');
    expect((await entrar('admin')('PATCH', `/usuarios/${perfil.id}/`, { is_active: false })).status).toBe(403);
    expect((await entrar('admin')('POST', `/usuarios/${perfil.id}/password/`, { password: 'otra-clave' })).status).toBe(403);
  });

  it('cada rol encuentra trabajo en su Inicio', async () => {
    const claves = { admin: ['despachar', 'preparar', 'recibir', 'por_cobrar', 'por_reponer', 'actividad'], vendedor: [], bodega: ['preparar', 'recibir', 'por_reponer'], repartidor: ['despachar'], finanzas: ['por_cobrar', 'por_pagar', 'sin_cliente'] };
    for (const [perfil, bloques] of Object.entries(claves)) {
      const { body } = await entrar(perfil)('GET', '/inicio/');
      for (const bloque of bloques) expect([perfil, bloque, body[bloque].length > 0]).toEqual([perfil, bloque, true]);
    }
    expect((await entrar('repartidor')('GET', '/inicio/')).body.por_cobrar).toBeUndefined();
  });

  it('las métricas coinciden con los pedidos', async () => {
    const { body } = await entrar('finanzas')('GET', '/metricas/resumen/?periodo=mes_anterior');
    const pedidos = await e.prisma.pedido.findMany({
      where: {
        estado: { notIn: ['borrador', 'anulado'] },
        fecha: { gte: new Date(body.desde), lte: new Date(body.hasta) },
      },
      include: { lineas: true },
    });
    const ventas = pedidos.reduce((s, p) => s + p.total, 0);
    const costo = pedidos.flatMap((p) => p.lineas).reduce((s, l) => s + l.cantidad * l.costo, 0);
    expect(ventas).toBeGreaterThan(0);
    expect(body.cifras).toMatchObject({ ventas, ganancia: ventas - costo, pedidos: pedidos.length });
    const suma = (filas: Fila[]) => filas.reduce((s, f) => s + (f.ventas as number), 0);
    for (const bloque of ['vendedores', 'categorias', 'zonas']) expect(suma(body[bloque])).toBe(ventas);
    expect(body.meses.at(-2)).toMatchObject({ ventas, costo });
    expect(body.sin_movimiento.length).toBeGreaterThan(0);
  });

  it('todas las secciones responden con datos y solo a quien corresponde', async () => {
    for (const seccion of ['resumen', 'ventas', 'productos', 'bodega', 'despachos', 'finanzas']) {
      for (const periodo of ['periodo=mes', 'periodo=trimestre', 'periodo=anio', 'desde=2026-01-01&hasta=2026-12-31']) {
        expect((await entrar('admin')('GET', `/metricas/${seccion}/?${periodo}`)).status).toBe(200);
      }
      expect((await entrar('vendedor')('GET', `/metricas/${seccion}/`)).status).toBe(403);
    }
    expect((await entrar('admin')('GET', '/metricas/otra/')).status).toBe(404);
    expect((await entrar('admin')('GET', '/metricas/ventas/?periodo=siglo')).status).toBe(400);
    expect((await entrar('admin')('GET', '/metricas/ventas/?desde=2026-02-31&hasta=2026-03-01')).status).toBe(400);
    const { body } = await entrar('admin')('GET', '/metricas/finanzas/');
    const deuda = await e.prisma.$queryRaw<{ d: number }[]>`
      SELECT sum(total - pagado)::float8 AS d FROM pedidos WHERE estado NOT IN ('borrador', 'anulado')`;
    expect(body.por_cobrar.total).toBe(deuda[0].d);
  });

  it('el reinicio restaura los datos y conserva la sesión abierta', async () => {
    const antes = await e.prisma.pedido.count();
    await e.prisma.usuario.create({ data: { username: 'intruso', password: 'x' } });
    await e.prisma.categoria.updateMany({ data: { activo: false } });
    await e.prisma.pedido.deleteMany();
    await reiniciarDemo(e.prisma);
    expect(await e.prisma.pedido.count()).toBe(antes);
    expect(await e.prisma.categoria.count({ where: { activo: false } })).toBe(0);
    expect(await e.prisma.usuario.count({ where: { username: 'intruso' } })).toBe(0);
    expect((await entrar('admin')('GET', '/inicio/')).status).toBe(200);
    // Las secuencias siguen después de lo cargado.
    expect((await entrar('admin')('POST', '/categorias/', { nombre: 'Nueva' })).status).toBe(201);
  }, 60_000);

  it('el reinicio también borra los pagos en línea, y quien vuelve de Webpay después no ve un error', async () => {
    const { id } = await e.prisma.pedido.findFirstOrThrow();
    const token = 'token-de-antes';
    await e.prisma.transaccionWebpay.create({
      data: { pedido_id: id, orden: 'NXantes', token, ambiente: 'integracion', monto: 1, estado: 'por_revisar' },
    });
    await reiniciarDemo(e.prisma);
    expect(await e.prisma.transaccionWebpay.count()).toBe(0);
    expect((await e.anonimo('POST', '/pagar/retorno/', { token_ws: token })).body.destino).toMatch(/sin-registro$/);
  }, 60_000);

  it('se niega a borrar una base sin la marca, y tampoco la convierte en demo', async () => {
    await e.prisma.instalacion.update({ where: { id: 1 }, data: { demo: false } });
    const antes = await e.prisma.cliente.count();
    await expect(reiniciarDemo(e.prisma)).rejects.toThrow(/no es una demo/);
    await e.prisma.instalacion.deleteMany();
    await expect(sembrarDemo(e.prisma)).rejects.toThrow(/no está vacía/);
    expect(await e.prisma.cliente.count()).toBe(antes);
  }, 60_000);
});

describe('una base con datos de una empresa', () => {
  it('no arranca con AUTH_MODE=demo', async () => {
    await expect(
      crearEntorno({ AUTH_MODE: 'demo' }, async (prisma) => {
        await prisma.cliente.create({ data: { rut: '1-9', nombre: 'Cliente real' } });
      }),
    ).rejects.toThrow(/AUTH_MODE=strict/);
  });
});

describe('una siembra que se corta', () => {
  const pedidosTrasArrancar = async (sembrar: (prisma: PrismaClient) => Promise<void>) => {
    const e = await crearEntorno({ AUTH_MODE: 'demo' }, sembrar);
    try {
      expect((await e.anonimo('POST', '/demo/entrar/', { perfil: 'demo.admin' })).status).toBe(200);
      expect(await e.prisma.instalacion.findMany()).toMatchObject([{ id: 1, demo: true }]);
      return await e.prisma.pedido.count();
    } finally {
      await e.cerrar();
    }
  };

  it('no deja la base marcada, y al repetirla termina', async () => {
    const pedidos = await pedidosTrasArrancar(async (prisma) => {
      await prisma.$executeRaw`ALTER TABLE actividades ADD CONSTRAINT corte CHECK (id < 0)`;
      await expect(sembrarDemo(prisma)).rejects.toThrow(/corte/);
      expect(await prisma.instalacion.count()).toBe(0);
      expect(await prisma.usuario.count()).toBe(0);
      await prisma.$executeRaw`ALTER TABLE actividades DROP CONSTRAINT corte`;
      await sembrarDemo(prisma);
    });
    expect(pedidos).toBeGreaterThan(0);
  }, 60_000);

  it('una base que ya quedó marcada y vacía se recupera sola', async () => {
    const pedidos = await pedidosTrasArrancar(async (prisma) => {
      await prisma.instalacion.create({ data: { id: 1, demo: true } });
      await sembrarDemo(prisma);
      // Con datos sigue prohibido, aunque tenga la marca.
      await expect(sembrarDemo(prisma)).rejects.toThrow(/no está vacía/);
    });
    expect(pedidos).toBeGreaterThan(0);
  }, 60_000);
});
