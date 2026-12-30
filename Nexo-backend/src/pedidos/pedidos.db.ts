import { crearEntorno, datosBase, Entorno } from '../pruebas/entorno';

describe('del pedido a la entrega', () => {
  let e: Entorno;
  let d: Awaited<ReturnType<typeof datosBase>>;

  beforeAll(async () => {
    e = await crearEntorno();
    d = await datosBase(e);
  });
  afterAll(() => e?.cerrar());

  const producto = (id: number) => e.prisma.producto.findUniqueOrThrow({ where: { id } });
  const nuevo = async (cantidad: number, extra: object = {}): Promise<number> => {
    const r = await e.como.vendedor('POST', '/pedidos/', {
      cliente: d.cliente.id,
      direccion: d.direccion.id,
      lineas: [{ producto: d.taladro.id, cantidad }],
      ...extra,
    });
    expect(r.status).toBe(201);
    return r.body.id;
  };
  const accion = (rol: 'admin' | 'vendedor' | 'bodega', id: number, action: string) =>
    e.como[rol]('POST', `/pedidos/${id}/accion/`, { action });
  /** Vuelve el taladro a su stock original y saca los pedidos de la prueba anterior. */
  beforeEach(async () => {
    await e.prisma.movimientoStock.deleteMany();
    await e.prisma.pago.deleteMany();
    await e.prisma.pedido.deleteMany();
    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { stock: 10, reservado: 0, costo: 600, precio: 1000, activo: true } });
  });

  it('confirmar reserva, salir descuenta y entregar cierra el pedido', async () => {
    const id = await nuevo(4);
    expect(await producto(d.taladro.id)).toMatchObject({ stock: 10, reservado: 0 });

    const confirmado = await accion('vendedor', id, 'confirmar');
    expect(confirmado.body).toMatchObject({ estado: 'confirmado', total: 4000, saldo: 4000, pago: 'pendiente' });
    expect(await producto(d.taladro.id)).toMatchObject({ stock: 10, reservado: 4 });

    const guia = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    expect(guia.status).toBe(201);
    const ruta = `/despachos/${guia.body.id}/accion/`;
    expect((await e.como.repartidor('POST', ruta, { accion: 'salir' })).body.detail).toMatch(/preparar/);

    expect((await accion('bodega', id, 'preparar')).status).toBe(200);
    expect((await e.como.repartidor('POST', ruta, { accion: 'salir' })).body.estado).toBe('en_ruta');
    expect(await producto(d.taladro.id)).toMatchObject({ stock: 6, reservado: 0 });
    expect(await e.prisma.movimientoStock.findFirst({ where: { pedido_id: id } })).toMatchObject({
      tipo: 'salida', cantidad: -4, stock_resultante: 6, usuario_id: e.ids.repartidor,
    });

    const entregado = await e.como.repartidor('POST', ruta, { accion: 'entregar', recibe: 'Marco Leal' });
    expect(entregado.body).toMatchObject({ estado: 'entregado', recibe: 'Marco Leal', pedido_estado: 'entregado' });
  });

  it('no confirma sin stock, y no reserva la parte que sí alcanzaba', async () => {
    const id = await nuevo(1, {
      lineas: [{ producto: d.cemento.id, cantidad: 5 }, { producto: d.taladro.id, cantidad: 11 }],
    });
    const r = await accion('vendedor', id, 'confirmar');
    expect(r.status).toBe(400);
    expect(r.body.detail).toContain('pide 11 y hay 10');
    expect(await producto(d.cemento.id)).toMatchObject({ reservado: 0 });
    expect((await e.prisma.pedido.findUniqueOrThrow({ where: { id } })).estado).toBe('borrador');
  });

  it('dos confirmaciones a la vez no venden dos veces lo mismo', async () => {
    const [a, b] = [await nuevo(7), await nuevo(7)];
    const r = await Promise.all([accion('vendedor', a, 'confirmar'), accion('vendedor', b, 'confirmar')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 400]);
    expect(await producto(d.taladro.id)).toMatchObject({ stock: 10, reservado: 7 });
  });

  it('confirmar dos veces el mismo pedido reserva una sola', async () => {
    const id = await nuevo(3);
    const r = await Promise.all([accion('vendedor', id, 'confirmar'), accion('vendedor', id, 'confirmar')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 400]);
    expect(await producto(d.taladro.id)).toMatchObject({ reservado: 3 });
  });

  it('anular libera la reserva y anula el despacho', async () => {
    const id = await nuevo(4);
    await accion('vendedor', id, 'confirmar');
    const guia = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    expect((await accion('vendedor', id, 'anular')).body.estado).toBe('anulado');
    expect(await producto(d.taladro.id)).toMatchObject({ stock: 10, reservado: 0 });
    expect((await e.como.admin('GET', `/despachos/${guia.body.id}/`)).body.estado).toBe('anulado');
    expect((await e.como.repartidor('GET', `/despachos/${guia.body.id}/`)).status).toBe(404);
  });

  it('despachado no se anula ni se edita', async () => {
    const id = await nuevo(2);
    await accion('vendedor', id, 'confirmar');
    await accion('bodega', id, 'preparar');
    const guia = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    await e.como.repartidor('POST', `/despachos/${guia.body.id}/accion/`, { accion: 'salir' });
    expect((await accion('admin', id, 'anular')).status).toBe(400);
    const editar = await e.como.vendedor('PUT', `/pedidos/${id}/`, {
      cliente: d.cliente.id, direccion: d.direccion.id, lineas: [{ producto: d.taladro.id, cantidad: 1 }],
    });
    expect(editar.status).toBe(400);
  });

  it('un segundo intento de entrega no descuenta el stock otra vez', async () => {
    const id = await nuevo(4);
    await accion('vendedor', id, 'confirmar');
    await accion('bodega', id, 'preparar');
    const guia = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-29' });
    const ruta = `/despachos/${guia.body.id}/`;
    await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'salir' });
    expect((await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'fallar' })).body.nota).toBeDefined();
    const fallo = await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'fallar', nota: 'No había nadie' });
    expect(fallo.body).toMatchObject({ estado: 'no_entregado', pedido_estado: 'despachado' });
    expect(fallo.body.notas[0]).toMatchObject({ nota: 'No había nadie', usuario: 'Persona repartidor' });

    await e.como.bodega('PUT', ruta, { repartidor: e.ids.repartidor, fecha: '2026-12-31' });
    expect((await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'salir' })).status).toBe(200);
    expect(await producto(d.taladro.id)).toMatchObject({ stock: 6, reservado: 0 });
  });

  it('el retiro en bodega no lleva dirección ni despacho', async () => {
    const id = await nuevo(2, { retiro: true, direccion: null });
    await accion('vendedor', id, 'confirmar');
    const guia = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    expect(guia.body.pedido).toBeDefined();
    expect((await accion('bodega', id, 'entregar')).status).toBe(400);
    await accion('bodega', id, 'preparar');
    expect((await accion('bodega', id, 'entregar')).body.estado).toBe('entregado');
    expect(await producto(d.taladro.id)).toMatchObject({ stock: 8, reservado: 0 });
  });

  it('guarda el precio y el costo del momento', async () => {
    const id = await nuevo(1);
    await accion('vendedor', id, 'confirmar');
    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { precio: 9999, costo: 9000 } });
    const { body } = await e.como.admin('GET', `/pedidos/${id}/`);
    expect(body).toMatchObject({ total: 1000, ganancia: 400, margen: 40 });
    expect(body.lineas[0]).toMatchObject({ precio: 1000, costo: 600 });
  });

  it('ni el vendedor ni bodega ven costo o ganancia', async () => {
    const id = await nuevo(1);
    for (const rol of ['vendedor', 'bodega'] as const) {
      for (const ruta of [`/pedidos/${id}/`, '/pedidos/', `/productos/${d.taladro.id}/`, '/productos/', '/inicio/']) {
        const { texto, status } = await e.como[rol]('GET', ruta);
        expect(status).toBe(200);
        expect(texto).not.toMatch(/"(costo|ganancia|margen|al_costo)"/);
      }
    }
  });

  it('rechaza una dirección ajena, un producto repetido y uno desactivado', async () => {
    const otro = await e.prisma.cliente.create({
      data: { rut: `9-${Date.now() % 1000}`, nombre: 'Otro', direcciones: { create: { direccion: 'X 1' } } },
      include: { direcciones: true },
    });
    const enviar = (extra: object) =>
      e.como.vendedor('POST', '/pedidos/', {
        cliente: d.cliente.id, direccion: d.direccion.id, lineas: [{ producto: d.taladro.id, cantidad: 1 }], ...extra,
      });
    expect((await enviar({ direccion: otro.direcciones[0].id })).body.direccion).toBeDefined();
    expect((await enviar({ direccion: null })).body.direccion).toBeDefined();
    const linea = { producto: d.taladro.id, cantidad: 1 };
    expect((await enviar({ lineas: [linea, linea] })).body.lineas).toBeDefined();
    expect((await enviar({ lineas: [] })).status).toBe(400);
    expect((await enviar({ lineas: [{ producto: d.taladro.id, cantidad: 0 }] })).status).toBe(400);
    expect((await enviar({ lineas: [{ producto: d.taladro.id, cantidad: 2147483647 }] })).status).toBe(400);
    expect((await enviar({ cliente: 999999 })).status).toBe(400);
    expect((await enviar({ fecha_comprometida: '2026-02-31' })).body.fecha_comprometida).toBeDefined();
    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { activo: false } });
    expect((await enviar({})).status).toBe(400);
  });

  it('un repartidor solo alcanza sus despachos', async () => {
    const otro = await e.prisma.usuario.create({ data: { username: `rep${Date.now()}`, password: 'x', rol: 'repartidor' } });
    const id = await nuevo(1);
    await accion('vendedor', id, 'confirmar');
    const guia = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: otro.id, fecha: '2026-12-30' });
    const ruta = `/despachos/${guia.body.id}/`;
    expect((await e.como.repartidor('GET', ruta)).status).toBe(404);
    expect((await e.como.repartidor('GET', `${ruta}guia/`)).status).toBe(404);
    expect((await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'salir' })).status).toBe(404);
    expect((await e.como.repartidor('POST', `${ruta}notas/`, { nota: 'hola' })).status).toBe(404);
    expect((await e.como.repartidor('GET', '/despachos/all-ids/')).body.ids).not.toContain(guia.body.id);
    const csv = await e.como.repartidor('POST', '/despachos/bulk-action/', { action: 'guias_pdf', selected_ids: [guia.body.id] });
    expect(csv.status).toBe(404);
  });

  it('la guía sale en PDF y la planilla en CSV', async () => {
    const id = await nuevo(1);
    await accion('vendedor', id, 'confirmar');
    const { body } = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    const pdf = await e.como.repartidor('GET', `/despachos/${body.id}/guia/`);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.texto.startsWith('%PDF')).toBe(true);
    const csv = await e.como.admin('POST', '/pedidos/bulk-action/', { action: 'exportar_csv', selected_ids: [id] });
    expect(csv.texto).toContain('Constructora Andes');
    expect((await e.como.vendedor('POST', '/pedidos/bulk-action/', { action: 'exportar_csv', selected_ids: [id] })).status).toBe(403);
  });

  it('filtra por estado, cliente, pago y búsqueda, y un valor raro no da 500', async () => {
    const id = await nuevo(1);
    await accion('vendedor', id, 'confirmar');
    const contar = async (q: string) => (await e.como.admin('GET', `/pedidos/?${q}`)).body?.count;
    expect(await contar('estado=confirmado')).toBe(1);
    expect(await contar('estado=nada')).toBe(0);
    expect(await contar(`cliente_id=${d.cliente.id}`)).toBe(1);
    expect(await contar('cliente_id=99999999999')).toBe(0);
    expect(await contar('pago=impago')).toBe(1);
    expect(await contar('pago=pagado')).toBe(0);
    expect(await contar('pago=vencido')).toBe(0);
    for (const q of [String(id), 'andes', '55100000', '55.100', 'Producto TAL']) {
      expect(await contar(`search=${encodeURIComponent(q)}`)).toBe(1);
    }
    expect(await contar('zona=Centro')).toBe(1);
    expect(await contar('por_preparar=true')).toBe(1);
    expect(await contar('sin_despacho=true')).toBe(1);
  });
});
