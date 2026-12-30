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

  /** Deja un pedido en la calle, con la entrega fallida. */
  const sinEntregar = async (cantidad: number, extra: object = {}) => {
    const id = await nuevo(cantidad, extra);
    await accion('vendedor', id, 'confirmar');
    await accion('bodega', id, 'preparar');
    const guia = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    const ruta = `/despachos/${guia.body.id}/`;
    await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'salir' });
    const fallo = await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'fallar', nota: 'No lo quiso' });
    expect(fallo.body.estado).toBe('no_entregado');
    return { id, ruta };
  };

  describe('devolver a bodega', () => {
    it('vuelve el stock, baja la deuda y deja de estar pendiente', async () => {
      const deuda = async () => (await e.como.admin('GET', `/clientes/${d.cliente.id}/`)).body.deuda;
      const ventas = async () => (await e.como.admin('GET', '/metricas/resumen/')).body.cifras.ventas;
      const antes = { deuda: await deuda(), ventas: await ventas() };
      const cemento = await producto(d.cemento.id);
      const { id, ruta } = await sinEntregar(4, {
        lineas: [{ producto: d.cemento.id, cantidad: 5 }, { producto: d.taladro.id, cantidad: 4 }],
      });
      // Otro pedido reservado y un costo nuevo: la devolución no toca ninguno.
      const otro = await nuevo(2);
      await accion('vendedor', otro, 'confirmar');
      await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { costo: 777 } });
      expect(await producto(d.taladro.id)).toMatchObject({ stock: 6, reservado: 2 });
      expect((await e.como.vendedor('GET', `/pedidos/${id}/`)).body).toMatchObject({ estado: 'despachado', devuelto: false });

      const r = await accion('bodega', id, 'devolver');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ estado: 'anulado', devuelto: true, saldo: 0, pago: null, despacho: { estado: 'anulado' } });
      expect(await producto(d.taladro.id)).toMatchObject({ stock: 10, reservado: 2, costo: 777 });
      expect(await producto(d.cemento.id)).toMatchObject({ stock: cemento.stock, reservado: cemento.reservado });
      expect(await e.prisma.movimientoStock.findMany({ where: { pedido_id: id, tipo: 'entrada' }, orderBy: { producto_id: 'asc' } })).toEqual([
        expect.objectContaining({ producto_id: d.taladro.id, cantidad: 4, stock_resultante: 10, usuario_id: e.ids.bodega, motivo: `Devolución del pedido ${id}` }),
        expect.objectContaining({ producto_id: d.cemento.id, cantidad: 5, motivo: `Devolución del pedido ${id}` }),
      ]);
      expect((await e.como.admin('GET', '/inicio/')).body.actividad[0].texto).toBe(`devolvió a bodega el pedido ${id}`);

      expect(await deuda()).toBe(antes.deuda + 2000);
      expect(await ventas()).toBe(antes.ventas + 2000);
      const inicio = (await e.como.admin('GET', '/inicio/')).body;
      expect(inicio.despachar.map((x: { pedido: number }) => x.pedido)).not.toContain(id);
      expect(inicio.por_cobrar.map((x: { id: number }) => x.id)).not.toContain(id);
      expect((await e.como.bodega('PUT', ruta, { repartidor: e.ids.repartidor, fecha: '2026-12-31' })).status).toBe(400);
    });

    it('dos a la vez devuelven una sola', async () => {
      const { id } = await sinEntregar(4);
      const r = await Promise.all([accion('bodega', id, 'devolver'), accion('admin', id, 'devolver')]);
      expect(r.map((x) => x.status).sort()).toEqual([200, 400]);
      expect(await producto(d.taladro.id)).toMatchObject({ stock: 10, reservado: 0 });
    });

    it('solo con la entrega fallida, y solo bodega o administración', async () => {
      const borrador = await nuevo(1);
      const r = await accion('bodega', borrador, 'devolver');
      expect(r.status).toBe(400);
      expect(r.body.detail).toMatch(/no se pudo entregar/);

      const { id, ruta } = await sinEntregar(2);
      expect((await accion('vendedor', id, 'devolver')).status).toBe(403);
      // Anular sigue sin servir para algo que ya salió de bodega.
      expect((await accion('admin', id, 'anular')).status).toBe(400);
      await e.como.bodega('PUT', ruta, { repartidor: e.ids.repartidor, fecha: '2026-12-31' });
      expect((await accion('bodega', id, 'devolver')).body.detail).toMatch(/no se pudo entregar/);
      await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'salir' });
      expect((await accion('bodega', id, 'devolver')).body.detail).toMatch(/no se pudo entregar/);
      await e.como.repartidor('POST', `${ruta}accion/`, { accion: 'entregar' });
      expect((await accion('bodega', id, 'devolver')).status).toBe(400);
      expect(await producto(d.taladro.id)).toMatchObject({ stock: 8 });
    });

    it('con pagos se niega igual que al anular, y no mueve nada', async () => {
      const { id } = await sinEntregar(3);
      const pago = await e.como.finanzas('POST', '/pagos/', { pedido: id, monto: 500, medio: 'Efectivo', fecha: '2026-12-30' });
      const r = await accion('bodega', id, 'devolver');
      expect(r.status).toBe(400);
      expect(r.body.detail).toBe('El pedido tiene pagos asociados. Quítalos o reembólsalos antes de anularlo.');
      expect(await producto(d.taladro.id)).toMatchObject({ stock: 7 });
      await e.como.admin('DELETE', `/pagos/${pago.body.id}/`);
      expect((await accion('bodega', id, 'devolver')).status).toBe(200);
    });

    it('en las métricas de bodega no se suma con lo recibido de compras', async () => {
      const { id } = await sinEntregar(4);
      await accion('bodega', id, 'devolver');
      const { movimientos, proveedores } = (await e.como.admin('GET', '/metricas/bodega/?periodo=anio')).body;
      expect(movimientos).toEqual([
        { tipo: 'devolucion', cantidad: 4, veces: 1 },
        { tipo: 'salida', cantidad: -4, veces: 1 },
      ]);
      expect(proveedores).toEqual([]);
    });
  });

  it('un cliente desactivado no compra, pero lo confirmado sigue su curso', async () => {
    const activar = (activo: boolean) => e.prisma.cliente.update({ where: { id: d.cliente.id }, data: { activo } });
    const cuerpo = { cliente: d.cliente.id, direccion: d.direccion.id, lineas: [{ producto: d.taladro.id, cantidad: 1 }] };
    const [borrador, confirmado] = [await nuevo(1), await nuevo(2)];
    await accion('vendedor', confirmado, 'confirmar');
    await activar(false);
    try {
      for (const r of [
        await e.como.vendedor('POST', '/pedidos/', cuerpo),
        await e.como.vendedor('PUT', `/pedidos/${borrador}/`, cuerpo),
        await accion('vendedor', borrador, 'confirmar'),
      ]) {
        expect(r.status).toBe(400);
        expect(r.body.cliente[0]).toMatch(/desactivado/);
      }
      expect(await producto(d.taladro.id)).toMatchObject({ reservado: 2 });

      expect((await accion('bodega', confirmado, 'preparar')).status).toBe(200);
      const guia = await e.como.bodega('POST', '/despachos/', { pedido: confirmado, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
      for (const paso of ['salir', 'entregar']) {
        expect((await e.como.repartidor('POST', `/despachos/${guia.body.id}/accion/`, { accion: paso })).status).toBe(200);
      }
      const pago = await e.como.finanzas('POST', '/pagos/', { pedido: confirmado, monto: 2000, medio: 'Efectivo', fecha: '2026-12-30' });
      expect(pago.status).toBe(201);
    } finally {
      await activar(true);
    }
  });

  it('el vendedor es una cuenta activa que vende', async () => {
    const cuerpo = (vendedor?: number) => ({
      cliente: d.cliente.id, direccion: d.direccion.id, vendedor, lineas: [{ producto: d.taladro.id, cantidad: 1 }],
    });
    const crear = (vendedor: number) => e.como.vendedor('POST', '/pedidos/', cuerpo(vendedor));
    const cuenta = await e.prisma.usuario.create({ data: { username: `ven${Date.now()}`, password: 'x', rol: 'vendedor' } });

    for (const id of [e.ids.repartidor, e.ids.bodega, e.ids.finanzas, 999999]) {
      const r = await crear(id);
      expect(r.status).toBe(400);
      expect(r.body.vendedor[0]).toMatch(/vendedor/);
    }
    expect((await crear(e.ids.admin)).body.vendedor).toBe(e.ids.admin);
    const { body: pedido } = await crear(cuenta.id);
    expect(pedido.vendedor).toBe(cuenta.id);

    await e.prisma.usuario.update({ where: { id: cuenta.id }, data: { is_active: false } });
    expect((await crear(cuenta.id)).status).toBe(400);
    const editar = (vendedor?: number) => e.como.vendedor('PUT', `/pedidos/${pedido.id}/`, cuerpo(vendedor));
    expect((await editar(cuenta.id)).body.vendedor).toBe(cuenta.id);
    expect((await editar()).body.vendedor).toBe(cuenta.id);
    expect((await editar(e.ids.repartidor)).status).toBe(400);
    expect((await editar(e.ids.vendedor)).body.vendedor).toBe(e.ids.vendedor);
  });

  it('F9: sin vendedor elegido, queda el del cliente si vende y está activo; si no, quien lo crea', async () => {
    const suyo = await e.prisma.usuario.create({ data: { username: `suyo${Date.now()}`, password: 'x', rol: 'vendedor' } });
    const cliente = await e.prisma.cliente.create({
      data: { rut: '9-2', nombre: 'Con vendedor', vendedor_id: suyo.id, direcciones: { create: { direccion: 'A 1' } } },
      include: { direcciones: true },
    });
    const crear = async (vendedor?: number | null) =>
      (await e.como.admin('POST', '/pedidos/', {
        cliente: cliente.id, direccion: cliente.direcciones[0].id, vendedor, lineas: [{ producto: d.taladro.id, cantidad: 1 }],
      })).body.vendedor;

    expect(await crear()).toBe(suyo.id);
    expect(await crear(null)).toBe(suyo.id);
    expect(await crear(e.ids.vendedor)).toBe(e.ids.vendedor);
    await e.prisma.usuario.update({ where: { id: suyo.id }, data: { is_active: false } });
    expect(await crear()).toBe(e.ids.admin);
    await e.prisma.usuario.update({ where: { id: suyo.id }, data: { is_active: true, rol: 'bodega' } });
    expect(await crear()).toBe(e.ids.admin);
    await e.prisma.cliente.update({ where: { id: cliente.id }, data: { vendedor_id: null } });
    expect(await crear()).toBe(e.ids.admin);
  });

  it('G5: si el despacho se reasigna mientras el repartidor anterior lo entrega, no se acepta', async () => {
    const otro = await e.prisma.usuario.create({ data: { username: 'otro-reparto', rol: 'repartidor', password: 'x' } });
    const id = await nuevo(1);
    await accion('vendedor', id, 'confirmar');
    await accion('bodega', id, 'preparar');
    const { body: despacho } = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    const ruta = `/despachos/${despacho.id}/accion/`;
    await e.como.repartidor('POST', ruta, { accion: 'salir' });

    let entrega!: ReturnType<typeof e.anonimo>;
    await e.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pedidos WHERE id = ${id} FOR UPDATE`;
      entrega = e.como.repartidor('POST', ruta, { accion: 'entregar', recibe: 'Marco Leal' });
      await new Promise((listo) => setTimeout(listo, 700));
      await tx.despacho.update({ where: { id: despacho.id }, data: { repartidor_id: otro.id } });
    });
    expect((await entrega).status).toBe(404);
    expect(await e.prisma.despacho.findUniqueOrThrow({ where: { id: despacho.id } })).toMatchObject({ estado: 'en_ruta' });
  });

  it('G12: no se vende hacia una dirección en desuso ni se confirma un producto desactivado', async () => {
    const enUso = (activo: boolean) => e.prisma.direccion.update({ where: { id: d.direccion.id }, data: { activo } });
    const crear = () => e.como.vendedor('POST', '/pedidos/', {
      cliente: d.cliente.id, direccion: d.direccion.id, lineas: [{ producto: d.taladro.id, cantidad: 1 }],
    });
    const [borrador, confirmado] = [await nuevo(1), await nuevo(1)];
    await accion('vendedor', confirmado, 'confirmar');

    await enUso(false);
    const conDireccion = await crear();
    const alConfirmar = await accion('vendedor', borrador, 'confirmar');
    await enUso(true);
    for (const r of [conDireccion, alConfirmar]) {
      expect(r.status).toBe(400);
      expect(r.body.direccion[0]).toContain('Maipú 742');
    }

    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { activo: false } });
    const r = await accion('vendedor', borrador, 'confirmar');
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('Producto TAL está desactivado');
    expect(await producto(d.taladro.id)).toMatchObject({ reservado: 1 });
    // Lo ya confirmado sigue su curso.
    expect((await accion('bodega', confirmado, 'preparar')).status).toBe(200);
  });
});
