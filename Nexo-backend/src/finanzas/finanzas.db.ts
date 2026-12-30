import { hoy, sumarDias } from '../common/fechas';
import { crearEntorno, datosBase, Entorno } from '../pruebas/entorno';
import { recalcularPedido } from './saldos';

describe('clientes, cobranza e importación', () => {
  let e: Entorno;
  let d: Awaited<ReturnType<typeof datosBase>>;

  beforeAll(async () => {
    e = await crearEntorno();
    d = await datosBase(e);
    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { stock: 1000 } });
  });
  afterAll(() => e?.cerrar());

  /** Un pedido confirmado de 1.000 por unidad. */
  const pedido = async (cantidad = 5, cliente = d.cliente.id, direccion = d.direccion.id): Promise<number> => {
    const { body } = await e.como.vendedor('POST', '/pedidos/', {
      cliente, direccion, lineas: [{ producto: d.taladro.id, cantidad }],
    });
    await e.como.vendedor('POST', `/pedidos/${body.id}/accion/`, { action: 'confirmar' });
    return body.id;
  };
  const ver = async (id: number) => (await e.como.finanzas('GET', `/pedidos/${id}/`)).body;
  const pagar = (id: number, monto: number) =>
    e.como.finanzas('POST', '/pagos/', { pedido: id, monto, medio: 'Efectivo', fecha: '2026-12-30' });

  it('un pago baja el saldo del pedido y la deuda del cliente', async () => {
    const id = await pedido(5);
    const pago = await pagar(id, 2000);
    expect(pago.status).toBe(201);
    expect(pago.body).toMatchObject({ estado: 'asociado', saldo: 3000, cliente: d.cliente.id, registro: 'Persona finanzas' });
    expect(pago.body.folio).toMatch(/^R-\d{6}$/);
    expect(await ver(id)).toMatchObject({ pagado: 2000, saldo: 3000, pago: 'parcial' });
    const { body } = await e.como.vendedor('GET', `/clientes/${d.cliente.id}/`);
    expect(body).toMatchObject({ deuda: 3000, vencida: 0, comprado: 5000, pedidos: 1, comuna: 'Concepción' });

    expect((await pagar(id, 3001)).body.pedido[0]).toContain('3.000');
    await pagar(id, 3000);
    expect(await ver(id)).toMatchObject({ saldo: 0, pago: 'pagado' });
    expect((await e.como.vendedor('POST', `/pedidos/${id}/accion/`, { action: 'anular' })).body.detail).toMatch(/pagos/);

    expect((await e.como.admin('DELETE', `/pagos/${pago.body.id}/`)).status).toBe(204);
    expect(await ver(id)).toMatchObject({ pagado: 3000 });
  });

  it('dos pagos a la vez no cobran de más', async () => {
    const id = await pedido(5);
    const r = await Promise.all([pagar(id, 4000), pagar(id, 4000)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 400]);
    expect(await ver(id)).toMatchObject({ pagado: 4000 });
  });

  it('una transferencia suelta se sugiere, se asocia y se suelta', async () => {
    const id = await pedido(7);
    const fila = { codigo_transferencia: 'T-1', fecha: '2026-12-29', monto: 7000, rut_transferencia: '55100000-1', nombre: 'C ANDES' };
    const r = await e.como.finanzas('POST', '/transferencias/import/', { items: [{ ...fila, rut_transferencia: '1-9' }] });
    expect(r.body).toEqual({ recibidos: 1, creados: 1, actualizados: 0, sin_cliente: 1 });
    const t = await e.prisma.transferencia.findFirstOrThrow({ where: { codigo_transferencia: 'T-1' } });

    expect((await e.como.finanzas('GET', `/transferencias/${t.id}/`)).body).toMatchObject({ id: t.id, pedido: null });
    const { body } = await e.como.finanzas('GET', `/transferencias/${t.id}/sugerencias/`);
    expect(body[0]).toMatchObject({ pedido: id, saldo: 7000, motivo: 'mismo monto' });

    const asociar = (cuerpo: object) => e.como.finanzas('PATCH', `/transferencias/${t.id}/`, cuerpo);
    expect((await asociar({ pedido: id })).body).toMatchObject({ estado: 'asociado', cliente: d.cliente.id, saldo: 0 });
    expect(await ver(id)).toMatchObject({ pagado: 7000 });

    // Reimportar no le quita el cliente ni el pedido, y un rechazo del banco devuelve la deuda.
    await e.como.finanzas('POST', '/transferencias/import/', { items: [{ ...fila, estado: 'Rechazada' }] });
    expect(await ver(id)).toMatchObject({ pagado: 0 });
    expect((await e.como.finanzas('GET', `/transferencias/?search=T-1`)).body.results[0]).toMatchObject({ pedido: id, estado: 'rechazada' });

    await e.como.finanzas('POST', '/transferencias/import/', { items: [{ ...fila, estado: 'Ok' }] });
    expect(await ver(id)).toMatchObject({ pagado: 7000 });
    expect((await asociar({ pedido: null })).body).toMatchObject({ pedido: null, cliente: d.cliente.id, estado: 'sin_pedido' });
    expect(await ver(id)).toMatchObject({ pagado: 0 });
    expect((await asociar({})).status).toBe(400);
  });

  it('no asocia a un pedido ajeno, sin confirmar o que debe menos', async () => {
    const id = await pedido(2);
    await e.como.finanzas('POST', '/pagos/import/', {
      items: [{ document_type: 'BOL', folio_number: '1', date: '2026-12-01', credit: 3000, cliente_rut: '55.100.000-1' }],
    });
    const pago = await e.prisma.pago.findFirstOrThrow({ where: { folio_number: '1' } });
    expect(pago.cliente_id).toBe(d.cliente.id);
    const asociar = (cuerpo: object) => e.como.finanzas('PATCH', `/pagos/${pago.id}/`, cuerpo);
    expect((await asociar({ pedido: id })).body.pedido[0]).toContain('2.000');
    const borrador = await e.como.vendedor('POST', '/pedidos/', {
      cliente: d.cliente.id, direccion: d.direccion.id, lineas: [{ producto: d.taladro.id, cantidad: 9 }],
    });
    expect((await asociar({ pedido: borrador.body.id })).body.pedido).toBeDefined();
    const grande = await pedido(9);
    const otro = await e.prisma.cliente.create({ data: { rut: '2-7', nombre: 'Otra Persona' } });
    expect((await asociar({ pedido: grande, cliente: otro.id })).body.pedido).toBeDefined();
    expect((await asociar({ pedido: grande })).status).toBe(200);
    // Un importado no se borra a mano: volvería con el próximo archivo.
    expect((await e.como.admin('DELETE', `/pagos/${pago.id}/`)).status).toBe(404);
    // Pasarlo a otra persona suelta el pedido y le devuelve la deuda.
    expect((await asociar({ cliente: otro.id })).body).toMatchObject({ pedido: null, cliente: otro.id });
    expect(await ver(grande)).toMatchObject({ pagado: 0 });
  });

  it('importar dos veces no duplica', async () => {
    const items = Array.from({ length: 300 }, (_, i) => ({
      document_type: 'BOL', folio_number: `L-${i}`, date: '2026-11-01', credit: 100, cliente_rut: i % 2 ? '55100000-1' : '3-5',
    }));
    const enviar = async () => (await e.como.finanzas('POST', '/pagos/import/', { items })).body;
    expect(await enviar()).toEqual({ recibidos: 300, creados: 300, actualizados: 0, sin_cliente: 150 });
    expect(await enviar()).toEqual({ recibidos: 300, creados: 0, actualizados: 300, sin_cliente: 150 });
    const mala = await e.como.finanzas('POST', '/pagos/import/', { items: [{ ...items[0], date: '2026-13-45' }] });
    expect(mala.status).toBe(400);
  });

  it('el RUT se normaliza, no se repite, y un dígito incorrecto solo se avisa', async () => {
    const crear = (rut: string, extra: object = {}) =>
      e.como.vendedor('POST', '/clientes/', { rut, nombre: 'Taller Medina', ...extra });
    const r = await crear('55187972-0');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ rut: '55.187.972-0', vendedor_str: 'Persona vendedor', deuda: 0 });
    expect(typeof r.body.rut_correcto).toBe('boolean');
    expect((await crear('55.187.972-0')).body.rut).toBeDefined();
    expect((await crear('12.345.678-5')).body.rut_correcto).toBe(true);
    expect((await crear('12.345.679-5')).body.rut_correcto).toBe(false);
    expect((await crear('4-0', { nombre: '   ' })).body.nombre).toBeDefined();
    expect((await crear('4-1', { email: 'no-es-correo' })).body.email).toBeDefined();
    for (const [q, cuantos] of [['55187972', 1], ['55.187', 1], ['medina', 3]] as const) {
      expect((await e.como.vendedor('GET', `/clientes/?search=${q}`)).body.count).toBe(cuantos);
    }
    expect((await e.como.admin('GET', '/clientes/?deuda=con_deuda')).body.results.map((c: { id: number }) => c.id)).toEqual([d.cliente.id]);
  });

  it('una sola dirección principal, y con pedidos no cambia de cliente ni se borra', async () => {
    const nueva = await e.como.vendedor('POST', '/direcciones/', { cliente: d.cliente.id, direccion: 'Colón 1', principal: true });
    expect(nueva.body.principal).toBe(true);
    expect(await e.prisma.direccion.count({ where: { cliente_id: d.cliente.id, principal: true } })).toBe(1);
    const otro = await e.prisma.cliente.create({ data: { rut: '7-6', nombre: 'Sin direcciones' } });
    const primera = await e.como.vendedor('POST', '/direcciones/', { cliente: otro.id, direccion: 'Prat 1' });
    expect(primera.body.principal).toBe(true);
    const mover = await e.como.vendedor('PUT', `/direcciones/${d.direccion.id}/`, { cliente: otro.id, direccion: 'x' });
    expect(mover.body.cliente).toBeDefined();
    expect((await e.como.admin('DELETE', `/direcciones/${d.direccion.id}/`)).status).toBe(409);
    expect((await e.como.admin('DELETE', `/clientes/${d.cliente.id}/`)).status).toBe(409);
    expect((await e.como.admin('DELETE', `/clientes/${otro.id}/`)).status).toBe(204);
    expect((await e.como.admin('DELETE', `/sectores/${d.comuna.id}/`)).status).toBe(409);
    expect((await e.como.admin('DELETE', `/zonas/${d.zona.id}/`)).status).toBe(409);
  });

  it('usuarios: no se queda sin administrador ni con despachos sin dueño', async () => {
    const mio = `/usuarios/${e.ids.admin}/`;
    expect((await e.como.admin('PATCH', mio, { rol: 'vendedor' })).status).toBe(400);
    expect((await e.como.admin('PATCH', mio, { is_active: false })).status).toBe(400);
    const id = await pedido(1);
    await e.como.admin('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    expect((await e.como.admin('PATCH', `/usuarios/${e.ids.repartidor}/`, { is_active: false })).body.detail).toMatch(/despacho/);
    const { texto } = await e.como.admin('GET', '/usuarios/');
    expect(texto).not.toContain('password');
    const nuevo = await e.como.admin('POST', '/usuarios/', { username: 'nuevo', password: 'clave-larga', rol: 'bodega', nombre: 'Eva' });
    expect(nuevo.body).toMatchObject({ nombre: 'Eva', rol: 'bodega' });
    expect((await e.anonimo('POST', '/token/', { username: 'nuevo', password: 'clave-larga' })).status).toBe(200);
  });

  it('cinco contraseñas equivocadas bloquean, y en strict la demo no existe', async () => {
    const entrar = (password: string) => e.anonimo('POST', '/token/', { username: 'nuevo', password });
    for (let i = 0; i < 5; i++) expect((await entrar('mala')).status).toBe(401);
    expect((await entrar('clave-larga')).status).toBe(429);
    expect((await e.anonimo('GET', '/demo/perfiles/')).status).toBe(404);
    expect((await e.anonimo('POST', '/demo/entrar/', { perfil: 'demo.admin' })).status).toBe(404);
    expect((await e.anonimo('GET', '/pedidos/')).status).toBe(401);
  });

  it('un pago a mano no puede tener fecha futura; uno importado sí', async () => {
    const id = await pedido(1);
    const registrar = (fecha: string) => e.como.finanzas('POST', '/pagos/', { pedido: id, monto: 10, medio: 'Efectivo', fecha });
    const manana = sumarDias(hoy(), 1).toISOString().slice(0, 10);
    for (const fecha of ['2099-01-01', manana, `${manana}T00:30:00Z`]) {
      const r = await registrar(fecha);
      expect(r.status).toBe(400);
      expect(r.body.fecha).toHaveLength(1);
    }
    expect((await registrar('2026-02-31')).body.fecha).toHaveLength(1);
    expect((await registrar(hoy().toISOString().slice(0, 10))).status).toBe(201);
    const importado = await e.como.finanzas('POST', '/pagos/import/', {
      items: [{ document_type: 'BOL', folio_number: 'FUTURO', date: '2099-01-01', credit: 1 }],
    });
    expect(importado.status).toBe(200);
  });

  it.each(['anular', 'devolver'])('al %s, una transferencia rechazada se suelta y si vale queda por asociar', async (como) => {
    const id = await pedido(3);
    const fila = { codigo_transferencia: `F4-${como}`, fecha: '2026-12-29', monto: 3000 };
    const importar = (estado: string) => e.como.finanzas('POST', '/transferencias/import/', { items: [{ ...fila, estado }] });
    const leer = () => e.prisma.transferencia.findFirstOrThrow({ where: { codigo_transferencia: fila.codigo_transferencia } });
    await importar('Aprobada');
    const { id: t } = await leer();
    expect((await e.como.finanzas('PATCH', `/transferencias/${t}/`, { pedido: id })).status).toBe(200);
    // Un pago importado en 0 tampoco suma: también se suelta.
    const cero = await e.prisma.pago.create({ data: { pedido_id: id, cliente_id: d.cliente.id, date: hoy(), credit: 0 } });

    if (como === 'devolver') {
      await e.como.bodega('POST', `/pedidos/${id}/accion/`, { action: 'preparar' });
      const { body } = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
      for (const accion of ['salir', 'fallar']) {
        await e.como.repartidor('POST', `/despachos/${body.id}/accion/`, { accion, nota: 'x' });
      }
    }
    await importar('Rechazada');
    const r = await e.como.admin('POST', `/pedidos/${id}/accion/`, { action: como });
    expect(r.body.estado).toBe('anulado');
    expect(await leer()).toMatchObject({ pedido_id: null, cliente_id: d.cliente.id });
    expect(await e.prisma.pago.findUniqueOrThrow({ where: { id: cero.id } })).toMatchObject({ pedido_id: null, cliente_id: d.cliente.id });

    await importar('Aprobada');
    expect(await ver(id)).toMatchObject({ estado: 'anulado', pagado: 0 });
    expect((await e.como.finanzas('GET', `/transferencias/${t}/`)).body).toMatchObject({ estado: 'sin_pedido', cliente: d.cliente.id });
  });

  it('S1: un pedido sobrepagado no baja la deuda de otro en el pie de Clientes', async () => {
    const cliente = await e.prisma.cliente.create({
      data: { rut: '8-4', nombre: 'Sobrepago SpA', direcciones: { create: { direccion: 'A 1' } } }, include: { direcciones: true },
    });
    const [pagado] = [await pedido(1, cliente.id, cliente.direcciones[0].id), await pedido(5, cliente.id, cliente.direcciones[0].id)];
    const fila = { document_type: 'BOL', folio_number: 'S1', date: '2026-12-01', credit: 1000 };
    const importar = (credit: number) => e.como.finanzas('POST', '/pagos/import/', { items: [{ ...fila, credit }] });
    await importar(1000);
    const pago = await e.prisma.pago.findFirstOrThrow({ where: { folio_number: 'S1' } });
    expect((await e.como.finanzas('PATCH', `/pagos/${pago.id}/`, { pedido: pagado })).status).toBe(200);
    await importar(4000);
    expect(await ver(pagado)).toMatchObject({ total: 1000, pagado: 4000 });
    const { body } = await e.como.finanzas('GET', '/clientes/?search=Sobrepago');
    expect(body.results[0].deuda).toBe(5000);
    expect(body.totales.por_cobrar).toBe(5000);
  });

  it('S2: eliminar un pago que a la vez se asocia a otro pedido deja bien los dos saldos', async () => {
    const [a, b] = [await pedido(2), await pedido(2)];
    const { body: pago } = await pagar(a, 1500);
    let borrado!: ReturnType<typeof e.anonimo>;
    // La asociación, detenida justo antes de terminar mientras llega el borrado.
    await e.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pagos WHERE id = ${pago.id} FOR UPDATE`;
      borrado = e.como.admin('DELETE', `/pagos/${pago.id}/`);
      await new Promise((listo) => setTimeout(listo, 700));
      await tx.pago.update({ where: { id: pago.id }, data: { pedido_id: b } });
      await recalcularPedido(tx, a);
      await recalcularPedido(tx, b);
    });
    expect((await borrado).status).toBe(204);
    expect(await ver(a)).toMatchObject({ pagado: 0 });
    expect(await ver(b)).toMatchObject({ pagado: 0 });
  });

  it('con Webpay apagado, que es lo normal, el pago en línea no existe', async () => {
    const id = await pedido(1);
    expect(await ver(id)).toMatchObject({ pago_en_linea: false, webpay: [] });
    expect((await e.como.admin('POST', `/pedidos/${id}/enlace-pago/`)).status).toBe(404);
    expect((await e.anonimo('GET', '/pagar/x/')).status).toBe(404);
    expect((await e.anonimo('POST', '/pagar/retorno/', { token_ws: 'x' })).status).toBe(404);
  });
});
