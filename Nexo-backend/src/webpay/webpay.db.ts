import type { EstadoWebpay } from '@prisma/client';

import { crearEntorno, datosBase, Entorno } from '../pruebas/entorno';
import { TransbankSimulado } from '../pruebas/transbank';

describe('pago en línea con Webpay', () => {
  let e: Entorno;
  let d: Awaited<ReturnType<typeof datosBase>>;
  const tbk = new TransbankSimulado().instalar();

  beforeAll(async () => {
    e = await crearEntorno({ WEBPAY_AMBIENTE: 'integracion', URL_PUBLICA: 'http://localhost:3000/' });
    d = await datosBase(e);
    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { stock: 1000 } });
  });
  beforeEach(async () => {
    tbk.limpiar();
    // Los límites son por IP y aquí todo viene de la misma.
    const { LimitesService } = await import('../auth');
    jest.spyOn(LimitesService.prototype, 'usar').mockImplementation(() => undefined);
  });
  afterAll(async () => {
    tbk.quitar();
    await e?.cerrar();
  });

  const accion = (id: number, action: string) => e.como.admin('POST', `/pedidos/${id}/accion/`, { action });
  const ver = async (id: number) => (await e.como.finanzas('GET', `/pedidos/${id}/`)).body;
  const abrir = async (codigo: string, orden = '') => (await e.anonimo('GET', `/pagar/${codigo}/?orden=${orden}`)).body;
  const estado = async (orden: string): Promise<EstadoWebpay> =>
    (await e.prisma.transaccionWebpay.findUniqueOrThrow({ where: { orden } })).estado;

  /** Un pedido confirmado de 1.000 por unidad, y su enlace. */
  const pedido = async (cantidad = 5) => {
    const { body } = await e.como.vendedor('POST', '/pedidos/', {
      cliente: d.cliente.id, direccion: d.direccion.id, notas: 'Portón azul', lineas: [{ producto: d.taladro.id, cantidad }],
    });
    await accion(body.id, 'confirmar');
    const r = await e.como.vendedor('POST', `/pedidos/${body.id}/enlace-pago/`);
    return { id: body.id as number, codigo: (r.body.enlace as string).split('/pagar/')[1] };
  };
  const iniciar = async (codigo: string) => {
    const { body, status } = await e.anonimo('POST', `/pagar/${codigo}/iniciar/`);
    expect(status).toBe(200);
    return { token: body.token as string, orden: tbk.transacciones.get(body.token)!.orden };
  };
  const destino = (codigo: string, orden: string) => ({ destino: `http://localhost:3000/pagar/${codigo}?orden=${orden}` });
  const volver = (cuerpo: object) => e.anonimo('POST', '/pagar/retorno/', cuerpo);
  /** Completa el formulario y vuelve. */
  const pagar = (token: string) => {
    tbk.pagar(token);
    return volver({ token_ws: token });
  };
  const pagado = async (cantidad = 5) => {
    const p = await pedido(cantidad);
    const t = await iniciar(p.codigo);
    await pagar(t.token);
    const pago = await e.prisma.pago.findFirstOrThrow({ where: { pedido_id: p.id } });
    return { ...p, ...t, pago: pago.id };
  };
  /** Como si hubiera pasado el tiempo. */
  const envejecer = (orden: string, minutos: number) =>
    e.prisma.transaccionWebpay.update({
      where: { orden }, data: { intento_en: new Date(Date.now() - minutos * 60_000), revisada_en: null },
    });
  const revisar = async () => {
    const { WebpayService } = await import('./webpay.service');
    const { Transbank } = await import('./transbank');
    const { ConfiguracionWebpay } = await import('./configuracion');
    const { ConfigService } = await import('@nestjs/config');
    const config = new ConfiguracionWebpay(new ConfigService());
    await new WebpayService(e.prisma as never, new Transbank(config), config).revisarPendientes();
  };

  it('el enlace no se adivina, no cambia y solo existe para un pedido vigente con saldo', async () => {
    const { id, codigo } = await pedido();
    expect(codigo).toMatch(/^[\w-]{32}$/);
    const otra = await e.como.finanzas('POST', `/pedidos/${id}/enlace-pago/`);
    expect(otra.body.enlace).toBe(`http://localhost:3000/pagar/${codigo}`);
    expect(await ver(id)).toMatchObject({ pago_en_linea: true });

    for (const malo of [String(id), 'x', `${codigo.slice(0, -1)}`, '%00', 'a'.repeat(300)]) {
      expect((await e.anonimo('GET', `/pagar/${malo}/`)).status).toBe(404);
      expect((await e.anonimo('POST', `/pagar/${malo}/iniciar/`)).status).toBe(404);
    }
    const borrador = await e.como.vendedor('POST', '/pedidos/', {
      cliente: d.cliente.id, direccion: d.direccion.id, lineas: [{ producto: d.taladro.id, cantidad: 1 }],
    });
    expect((await e.como.vendedor('POST', `/pedidos/${borrador.body.id}/enlace-pago/`)).status).toBe(400);
    expect((await e.como.bodega('POST', `/pedidos/${id}/enlace-pago/`)).status).toBe(403);
    expect((await e.anonimo('POST', `/pedidos/${id}/enlace-pago/`)).status).toBe(401);
  });

  it('la página pública no muestra datos del cliente, costos ni notas', async () => {
    const { id, codigo } = await pedido();
    const { texto, body } = await e.anonimo('GET', `/pagar/${codigo}/`);
    expect(body).toEqual({
      pedido: id, ambiente: 'integracion', estado: 'por_pagar', total: 5000, saldo: 5000, intento: null,
      lineas: [{ producto: 'Producto TAL', unidad: 'unidad', cantidad: 5, subtotal: 5000 }],
    });
    for (const privado of ['Andes', '55.100', 'Maipú', 'Portón', 'costo', '600']) expect(texto).not.toContain(privado);
  });

  it('aprobado: crea el pago una sola vez, aunque se recargue o se abra dos veces', async () => {
    const { id, codigo } = await pedido();
    const { token, orden } = await iniciar(codigo);
    expect(orden).toMatch(/^NX[0-9a-f]{24}$/);
    expect(tbk.transacciones.get(token)).toMatchObject({ monto: 5000, retorno: 'http://localhost:3000/pagar/retorno' });

    const vueltas = await Promise.all([1, 2, 3, 4].map(() => pagar(token)));
    for (const v of vueltas) expect(v).toMatchObject({ status: 200, body: destino(codigo, orden) });
    await pagar(token);
    expect(tbk.veces('confirmar')).toBe(1);

    const p = await ver(id);
    expect(p).toMatchObject({ pagado: 5000, saldo: 0, pago: 'pagado', pago_en_linea: false });
    expect(p.pagos).toMatchObject([{ medio: 'Webpay', monto: 5000 }]);
    expect((await abrir(codigo, orden))).toMatchObject({
      estado: 'pagado', saldo: 0,
      intento: { estado: 'aprobada', monto: 5000, autorizacion: '1213', tarjeta: '6623', tipo: 'Crédito sin cuotas' },
    });
    // El simulador entrega el número completo, como a un comercio autorizado.
    expect(JSON.stringify(await e.prisma.transaccionWebpay.findMany())).not.toContain('405188');
    expect((await e.anonimo('POST', `/pagar/${codigo}/iniciar/`)).status).toBe(400);
  });

  it('rechazado: no paga nada y se puede intentar de nuevo', async () => {
    const { id, codigo } = await pedido();
    tbk.aprueba = false;
    const { token, orden } = await iniciar(codigo);
    await pagar(token);
    expect(await abrir(codigo, orden)).toMatchObject({ estado: 'por_pagar', saldo: 5000, intento: { estado: 'rechazada' } });
    tbk.aprueba = true;
    await pagar((await iniciar(codigo)).token);
    expect(await ver(id)).toMatchObject({ saldo: 0 });
  });

  it('anulado o sin tiempo: no se confirma, ni volviendo después con el mismo token', async () => {
    const { id, codigo } = await pedido();
    const a = await iniciar(codigo);
    // Con los dos, manda TBK_TOKEN.
    const r = await volver({ token_ws: a.token, TBK_TOKEN: a.token, TBK_ORDEN_COMPRA: a.orden, TBK_ID_SESION: a.orden });
    expect(r.body).toEqual(destino(codigo, a.orden));
    expect(await estado(a.orden)).toBe('anulada');
    const b = await iniciar(codigo);
    expect((await volver({ TBK_ORDEN_COMPRA: b.orden, TBK_ID_SESION: b.orden })).body).toEqual(destino(codigo, b.orden));
    expect(await estado(b.orden)).toBe('vencida');
    for (const { token } of [a, b]) await volver({ token_ws: token });
    expect(tbk.veces('confirmar')).toBe(0);
    expect(await ver(id)).toMatchObject({ pagado: 0 });
  });

  it('dos pestañas con el mismo saldo: se confirma una sola', async () => {
    const { id, codigo } = await pedido();
    const pestañas = [await iniciar(codigo), await iniciar(codigo)];
    await Promise.all(pestañas.map(({ token }) => pagar(token)));
    expect((await Promise.all(pestañas.map((p) => estado(p.orden)))).sort()).toEqual(['aprobada', 'descartada']);
    expect(tbk.veces('confirmar')).toBe(1);
    expect(await ver(id)).toMatchObject({ pagado: 5000 });
  });

  it('si el saldo bajó o el pedido se anuló antes de volver, no se confirma', async () => {
    const a = await pedido();
    const conAbono = await iniciar(a.codigo);
    await e.como.finanzas('POST', '/pagos/', { pedido: a.id, monto: 1000, medio: 'Efectivo', fecha: '2026-12-01' });
    await pagar(conAbono.token);
    const b = await pedido();
    const anulado = await iniciar(b.codigo);
    expect((await accion(b.id, 'anular')).status).toBe(200);
    await pagar(anulado.token);

    expect([await estado(conAbono.orden), await estado(anulado.orden)]).toEqual(['descartada', 'descartada']);
    expect(tbk.veces('confirmar')).toBe(0);
    expect(await abrir(b.codigo, anulado.orden)).toMatchObject({ estado: 'no_vigente', saldo: 0, intento: { estado: 'descartada' } });
    // El siguiente intento es por lo que de verdad falta.
    const { token } = await iniciar(a.codigo);
    expect(tbk.transacciones.get(token)!.monto).toBe(4000);
  });

  it('mientras Transbank confirma, el pedido no se anula ni recibe otro pago', async () => {
    const { id, codigo } = await pedido();
    const { token } = await iniciar(codigo);
    const intentos: { status: number; texto: string }[] = [];
    tbk.mientras = async (llamada) => {
      if (llamada !== 'confirmar') return;
      intentos.push(await accion(id, 'anular'));
      intentos.push(await e.como.finanzas('POST', '/pagos/', { pedido: id, monto: 10, medio: 'Efectivo', fecha: '2026-12-01' }));
      intentos.push(await e.anonimo('POST', `/pagar/${codigo}/iniciar/`));
      expect(await abrir(codigo)).toMatchObject({ estado: 'comprobando' });
    };
    await pagar(token);
    expect(intentos.map((i) => i.status)).toEqual([400, 400, 400]);
    expect(intentos[0].texto).toMatch(/Webpay/);
    expect(await ver(id)).toMatchObject({ estado: 'confirmado', pagado: 5000 });
  });

  it('en paralelo, anular o devolver contra pagar: nunca queda un pago en un pedido anulado', async () => {
    const enRuta = async (id: number) => {
      await accion(id, 'preparar');
      const { body } = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
      for (const paso of ['salir', 'fallar']) await e.como.repartidor('POST', `/despachos/${body.id}/accion/`, { accion: paso, nota: 'x' });
    };
    const finales = { anulado: 0, pagado: 0 };
    for (let i = 0; i < 24; i++) {
      const { id, codigo } = await pedido(1);
      if (i % 2) await enRuta(id);
      const { token, orden } = await iniciar(codigo);
      const [quitar, vuelta] = await Promise.all([
        new Promise((r) => setTimeout(r, (i % 6) * 3)).then(() => accion(id, i % 2 ? 'devolver' : 'anular')),
        pagar(token),
      ]);
      expect(vuelta.status).toBe(200);
      expect([200, 400]).toContain(quitar.status);
      const p = await ver(id);
      const cobrado = tbk.transacciones.get(token)!.estado === 'AUTHORIZED';
      expect({ i, estado: p.estado, pagado: p.pagado, transaccion: await estado(orden) }).toEqual(
        quitar.status === 200
          ? { i, estado: 'anulado', pagado: 0, transaccion: 'descartada' }
          : { i, estado: i % 2 ? 'despachado' : 'confirmado', pagado: 1000, transaccion: 'aprobada' },
      );
      expect(cobrado).toBe(quitar.status !== 200);
      finales[quitar.status === 200 ? 'anulado' : 'pagado'] += 1;
    }
    expect(finales.anulado + finales.pagado).toBe(24);
  });

  it('un monto o una orden distintos no se registran: quedan por revisar', async () => {
    for (const cambio of [{ amount: 1 }, { buy_order: 'NXotra' }]) {
      const { id, codigo } = await pedido();
      const { token, orden } = await iniciar(codigo);
      tbk.alterar = (r) => Object.assign(r, cambio);
      await pagar(token);
      expect(await estado(orden)).toBe('por_revisar');
      expect(await ver(id)).toMatchObject({ pagado: 0, webpay: [{ estado: 'por_revisar', monto: 5000 }] });
      expect((await accion(id, 'anular')).status).toBe(400);
      tbk.alterar = undefined;
    }
  });

  it('se corta después de confirmar: la consulta lo resuelve en la misma vuelta', async () => {
    const { id, codigo } = await pedido();
    const { token, orden } = await iniciar(codigo);
    tbk.cortes.confirmar = 'despues';
    await pagar(token);
    expect(await estado(orden)).toBe('aprobada');
    expect(await ver(id)).toMatchObject({ pagado: 5000 });
  });

  it('si tampoco responde la consulta, queda por revisar y se resuelve al volver a abrir', async () => {
    const { id, codigo } = await pedido();
    const { token, orden } = await iniciar(codigo);
    tbk.cortes.confirmar = 'despues';
    tbk.cortes.consultar = 'antes';
    await pagar(token);
    expect(await abrir(codigo, orden)).toMatchObject({ estado: 'comprobando', intento: { estado: 'por_revisar' } });
    delete tbk.cortes.consultar;
    // Recargar sin parar no se traduce en consultas a Transbank.
    const antes = tbk.veces('consultar');
    await Promise.all([abrir(codigo, orden), abrir(codigo, orden)]);
    expect(tbk.veces('consultar')).toBe(antes);
    await envejecer(orden, 1);
    expect(await abrir(codigo, orden)).toMatchObject({ estado: 'pagado', intento: { estado: 'aprobada' } });
    expect((await ver(id)).pagos).toHaveLength(1);
  });

  it('si Nexo se cae entre la confirmación y el registro, se resuelve al arrancar', async () => {
    const { id, codigo } = await pedido();
    const { token, orden } = await iniciar(codigo);
    tbk.transacciones.get(token)!.estado = 'AUTHORIZED';
    await e.prisma.transaccionWebpay.update({ where: { orden }, data: { estado: 'confirmando', intento_en: new Date() } });
    await revisar();
    // Recién tomada: otra solicitud puede estar en eso.
    expect(await estado(orden)).toBe('confirmando');
    await envejecer(orden, 3);
    await Promise.all([revisar(), revisar()]);
    expect(await ver(id)).toMatchObject({ pagado: 5000, pagos: [{ monto: 5000 }] });
  });

  it('si la confirmación nunca llegó, espera y después libera el pedido', async () => {
    const { id, codigo } = await pedido();
    const { token, orden } = await iniciar(codigo);
    tbk.cortes.confirmar = 'antes';
    await pagar(token);
    await envejecer(orden, 5);
    await revisar();
    expect(await estado(orden)).toBe('por_revisar');
    await envejecer(orden, 16);
    await revisar();
    expect(await estado(orden)).toBe('descartada');
    expect((await accion(id, 'anular')).status).toBe(200);
  });

  it('volver sin haber pagado no bloquea el pedido', async () => {
    const { id, codigo } = await pedido();
    const { token, orden } = await iniciar(codigo);
    expect((await volver({ token_ws: token })).body).toEqual(destino(codigo, orden));
    expect(await estado(orden)).toBe('descartada');
    expect(await abrir(codigo, orden)).toMatchObject({ estado: 'por_pagar', saldo: 5000 });
    expect((await accion(id, 'anular')).status).toBe(200);

    // Aunque después complete el formulario que dejó abierto.
    await pagar(token);
    expect(tbk.veces('confirmar')).toBe(1);
    expect(tbk.transacciones.get(token)!.estado).toBe('INITIALIZED');
    expect(await ver(id)).toMatchObject({ estado: 'anulado', pagado: 0 });
  });

  it('volver sin haber pagado, con el enlace abierto en otra parte, tampoco lo bloquea', async () => {
    const { id, codigo } = await pedido();
    const { token, orden } = await iniciar(codigo);
    // La página pública también consulta lo pendiente: no puede quitarle el turno.
    tbk.mientras = async (llamada) => {
      if (llamada === 'consultar' && tbk.veces('consultar') === 1) await abrir(codigo, orden);
    };
    await volver({ token_ws: token });
    expect(await estado(orden)).toBe('descartada');
    expect(tbk.veces('consultar')).toBe(1);
    expect((await accion(id, 'anular')).status).toBe(200);
  });

  it('sin pagar, pero sin poder saberlo, sigue por revisar', async () => {
    const consultaCortada = await pedido();
    const a = await iniciar(consultaCortada.codigo);
    tbk.cortes.consultar = 'antes';
    await volver({ token_ws: a.token });
    delete tbk.cortes.consultar;
    // Otra solicitud la tiene tomada: puede estar confirmándola.
    const tomada = await pedido();
    const b = await iniciar(tomada.codigo);
    tbk.cortes.confirmar = 'bloqueada';
    await volver({ token_ws: b.token });

    expect([await estado(a.orden), await estado(b.orden)]).toEqual(['por_revisar', 'por_revisar']);
    for (const { id } of [consultaCortada, tomada]) expect((await accion(id, 'anular')).status).toBe(400);
  });

  it('un retorno que no está en la base responde sin fallar', async () => {
    const nada = { destino: 'http://localhost:3000/pagar/sin-registro' };
    for (const cuerpo of [{}, { token_ws: '01abffff' }, { TBK_TOKEN: 'x', TBK_ORDEN_COMPRA: 'NX1' }, { TBK_ORDEN_COMPRA: 'NX1' }, { token_ws: 'a\u0000b' }]) {
      expect(await volver(cuerpo)).toMatchObject({ status: 200, body: nada });
    }
    expect(tbk.llamadas).toEqual([]);
  });

  it('si Webpay no responde al empezar, lo dice y no deja nada a medias', async () => {
    const { id, codigo } = await pedido();
    tbk.cortes.crear = 'antes';
    expect(await e.anonimo('POST', `/pagar/${codigo}/iniciar/`)).toMatchObject({ status: 503 });
    expect(await e.prisma.transaccionWebpay.count({ where: { pedido_id: id } })).toBe(0);
  });

  it('un pago Webpay no se elimina, no cambia de pedido ni lo pisa un archivo', async () => {
    const { id, pago } = await pagado();
    const otro = await pedido();
    expect((await e.como.admin('DELETE', `/pagos/${pago}/`)).status).toBe(400);
    for (const cuerpo of [{ pedido: null }, { pedido: otro.id }, { cliente: null }]) {
      expect((await e.como.finanzas('PATCH', `/pagos/${pago}/`, cuerpo)).body.detail).toMatch(/Webpay/);
    }
    const { folio_number } = await e.prisma.pago.findUniqueOrThrow({ where: { id: pago } });
    const items = [{ document_type: 'WEBPAY', folio_number, date: '2026-12-01', credit: 1 }];
    expect((await e.como.finanzas('POST', '/pagos/import/', { items })).status).toBe(400);
    expect((await e.como.finanzas('POST', '/pagos/', { pedido: otro.id, monto: 1, medio: 'Webpay', fecha: '2026-12-01' })).status).toBe(400);
    expect(await ver(id)).toMatchObject({ pagado: 5000 });
  });

  it('reembolso: quita el pago una sola vez, deja rastro y permite anular', async () => {
    const { id, pago, orden } = await pagado();
    expect((await accion(id, 'anular')).status).toBe(400);
    expect((await e.como.vendedor('POST', `/pagos/${pago}/reembolso/`)).status).toBe(403);
    const r = await Promise.all([1, 2, 3].map(() => e.como.finanzas('POST', `/pagos/${pago}/reembolso/`)));
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
    expect(tbk.veces('reembolsar')).toBe(1);
    expect(await ver(id)).toMatchObject({
      pagado: 0, saldo: 5000, pagos: [], webpay: [{ estado: 'reembolsada', orden, monto: 5000, reembolso_por: 'Persona finanzas' }],
    });
    const actividad = await e.prisma.actividad.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(actividad).toMatchObject({ usuario_id: e.ids.finanzas, texto: expect.stringContaining('reembolsó con Webpay $5.000') });
    expect((await accion(id, 'anular')).body.estado).toBe('anulado');
    const manual = await e.como.finanzas('POST', '/pagos/', { pedido: (await pedido()).id, monto: 10, medio: 'Efectivo', fecha: '2026-12-01' });
    expect((await e.como.finanzas('POST', `/pagos/${manual.body.id}/reembolso/`)).status).toBe(400);
  });

  it('reembolso rechazado deja todo igual; cortado, se resuelve consultando', async () => {
    const a = await pagado();
    tbk.rechazaReembolsos = true;
    expect((await e.como.admin('POST', `/pagos/${a.pago}/reembolso/`)).body.detail).toMatch(/no aceptó/);
    expect([await estado(a.orden), (await ver(a.id)).pagado]).toEqual(['aprobada', 5000]);
    tbk.rechazaReembolsos = false;

    tbk.cortes.reembolsar = 'despues';
    expect((await e.como.admin('POST', `/pagos/${a.pago}/reembolso/`)).status).toBe(200);
    expect([await estado(a.orden), (await ver(a.id)).pagado]).toEqual(['reembolsada', 0]);

    const b = await pagado();
    tbk.cortes.consultar = 'antes';
    expect((await e.como.admin('POST', `/pagos/${b.pago}/reembolso/`)).body.detail).toMatch(/seguirá comprobando/);
    expect([await estado(b.orden), (await ver(b.id)).pagado]).toEqual(['reembolsando', 5000]);
    delete tbk.cortes.consultar;
    await envejecer(b.orden, 3);
    await revisar();
    expect([await estado(b.orden), (await ver(b.id)).pagado]).toEqual(['reembolsada', 0]);
  });

  it('un pedido entregado que no llegó se devuelve a bodega después del reembolso', async () => {
    const { id, pago } = await pagado(2);
    await accion(id, 'preparar');
    const { body } = await e.como.bodega('POST', '/despachos/', { pedido: id, repartidor: e.ids.repartidor, fecha: '2026-12-30' });
    for (const paso of ['salir', 'fallar']) await e.como.repartidor('POST', `/despachos/${body.id}/accion/`, { accion: paso, nota: 'x' });
    expect((await accion(id, 'devolver')).body.detail).toMatch(/reembólsalos/);
    await e.como.finanzas('POST', `/pagos/${pago}/reembolso/`);
    expect((await accion(id, 'devolver')).body).toMatchObject({ estado: 'anulado', devuelto: true });
  });

  it('lo público tiene límite por IP', async () => {
    jest.restoreAllMocks();
    const { codigo } = await pedido();
    const r = [];
    for (let i = 0; i < 11; i++) r.push((await e.anonimo('POST', `/pagar/${codigo}/iniciar/`)).status);
    expect(r.filter((s) => s === 200)).toHaveLength(10);
    expect(r.at(-1)).toBe(429);
  });
});
