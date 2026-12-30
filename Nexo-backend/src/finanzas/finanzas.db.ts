import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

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

  const importarPagos = (items: object[]) => e.como.finanzas('POST', '/pagos/import/', { items });
  const importarTransferencias = (items: object[]) => e.como.finanzas('POST', '/transferencias/import/', { items });
  const transferenciaDe = (codigo: string) =>
    e.prisma.transferencia.findUniqueOrThrow({ where: { codigo_transferencia: codigo } });
  /** Hace `cambio` con esas filas retenidas, mientras `llamar` ya espera por ellas. */
  const conRetencion = async <T,>(
    tabla: 'pagos' | 'transferencias' | 'pedidos',
    ids: number[],
    llamar: () => Promise<T>,
    cambio: (tx: Prisma.TransactionClient) => Promise<unknown> = async () => undefined,
  ): Promise<T> => {
    let respuesta!: Promise<T>;
    await e.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM ${tabla} WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`, ids);
      respuesta = llamar();
      await new Promise((listo) => setTimeout(listo, 700));
      await cambio(tx);
    });
    return respuesta;
  };

  it.each(['RECIBO', ' recibo '])('G1: un archivo no trae recibos escritos a mano (%s)', async (document_type) => {
    const id = await pedido(3);
    const { body: pago } = await pagar(id, 1000);
    const r = await importarPagos([{ document_type, folio_number: pago.folio, date: '2026-12-01', credit: 9 }]);
    expect(r.status).toBe(400);
    expect(r.body['items.0.document_type'][0]).toMatch(/RECIBO/);
    expect(await e.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } })).toMatchObject({ credit: 1000 });
  });

  describe('G2: una transferencia rechazada, escrita como venga', () => {
    it.each(['RECHAZADA', ' rechazada '])('%s no se asocia ni cuenta como cobrada', async (estado) => {
      const id = await pedido(3);
      const cobrado = async () => (await e.como.finanzas('GET', '/metricas/finanzas/?desde=2026-11-03&hasta=2026-11-03')).body.cobrado;
      const antes = await cobrado();
      const codigo = `G2-${estado.trim()}`;
      const fila = { codigo_transferencia: codigo, fecha: '2026-11-03', monto: 1000 };
      await importarTransferencias([{ ...fila, estado }]);
      const t = await transferenciaDe(codigo);
      const { body } = await e.como.finanzas('GET', `/transferencias/${t.id}/`);
      expect(body.estado).toBe('rechazada');
      expect((await e.como.finanzas('PATCH', `/transferencias/${t.id}/`, { pedido: id })).status).toBe(400);
      expect(await cobrado()).toBe(antes);
      const inicio = await e.como.finanzas('GET', '/inicio/');
      expect(inicio.status).toBe(200);
      expect(inicio.texto).not.toContain(codigo);
      // Y si ya estaba asociada, el rechazo devuelve la deuda.
      await importarTransferencias([{ ...fila, estado: 'Ok' }]);
      await e.como.finanzas('PATCH', `/transferencias/${t.id}/`, { pedido: id });
      expect(await ver(id)).toMatchObject({ pagado: 1000 });
      await importarTransferencias([{ ...fila, estado }]);
      expect(await ver(id)).toMatchObject({ pagado: 0 });
    });

    it('la migración corrige lo guardado: rechazos, saldos y claves con espacios', async () => {
      const id = await pedido(3);
      await e.prisma.transferencia.createMany({
        data: [
          { codigo_transferencia: 'G2-V', fecha: new Date('2026-11-01'), monto: 2000, estado: 'RECHAZADA', pedido_id: id },
          { codigo_transferencia: 'G2-W', fecha: new Date('2026-11-01'), monto: 500, estado: 'Ok', pedido_id: id },
          { codigo_transferencia: ' G6-V ', fecha: new Date('2026-11-01'), monto: 1 },
          { codigo_transferencia: 'G6-X ', fecha: new Date('2026-11-01'), monto: 1 },
          { codigo_transferencia: 'G6-X', fecha: new Date('2026-11-01'), monto: 2 },
        ],
      });
      await e.prisma.pago.create({
        data: { document_type: 'BOL ', folio_number: ' G6-P', date: new Date('2026-11-01'), credit: 300, pedido_id: id },
      });
      await e.prisma.pedido.update({ where: { id }, data: { pagado: 2800 } });

      const carpeta = join(__dirname, '../../prisma/migrations/20261230230000_normalizar_cobros/migration.sql');
      for (const sql of readFileSync(carpeta, 'utf8').split(/;\s*$/m)) {
        if (sql.replace(/^--.*$/gm, '').trim()) await e.prisma.$executeRawUnsafe(sql);
      }

      expect(await transferenciaDe('G2-V')).toMatchObject({ estado: 'Rechazada', pedido_id: id });
      expect(await ver(id)).toMatchObject({ pagado: 800, saldo: 2200 });
      expect(await transferenciaDe('G6-V')).toMatchObject({ monto: 1 });
      expect(await e.prisma.pago.count({ where: { document_type: 'BOL', folio_number: 'G6-P' } })).toBe(1);
      // Sin el espacio chocaría con otra: las dos se quedan como estaban.
      expect(await transferenciaDe('G6-X')).toMatchObject({ monto: 2 });
      expect(await transferenciaDe('G6-X ')).toMatchObject({ monto: 1 });
    });
  });

  it('G3: importar un pago mientras alguien lo asocia no le quita el cliente y recalcula', async () => {
    const id = await pedido(3);
    const fila = { document_type: 'BOL', folio_number: 'G3-P', date: '2026-12-01', credit: 1000 };
    await importarPagos([fila]);
    const pago = await e.prisma.pago.findFirstOrThrow({ where: { folio_number: 'G3-P' } });
    const r = await conRetencion('pagos', [pago.id], () => importarPagos([{ ...fila, credit: 700 }]), async (tx) => {
      await tx.pago.update({ where: { id: pago.id }, data: { cliente_id: d.cliente.id, pedido_id: id } });
      await recalcularPedido(tx, id);
    });
    expect(r.body).toMatchObject({ actualizados: 1, sin_cliente: 0 });
    expect(await e.prisma.pago.findUniqueOrThrow({ where: { id: pago.id } })).toMatchObject({
      cliente_id: d.cliente.id, pedido_id: id, credit: 700,
    });
    expect(await ver(id)).toMatchObject({ pagado: 700 });
  });

  it('G3: lo mismo con una transferencia', async () => {
    const id = await pedido(3);
    const fila = { codigo_transferencia: 'G3-T', fecha: '2026-12-01', monto: 1000 };
    await importarTransferencias([fila]);
    const t = await transferenciaDe('G3-T');
    await conRetencion('transferencias', [t.id], () => importarTransferencias([{ ...fila, monto: 700 }]), async (tx) => {
      await tx.transferencia.update({ where: { id: t.id }, data: { cliente_id: d.cliente.id, pedido_id: id } });
      await recalcularPedido(tx, id);
    });
    expect(await transferenciaDe('G3-T')).toMatchObject({ cliente_id: d.cliente.id, pedido_id: id, monto: 700 });
    expect(await ver(id)).toMatchObject({ pagado: 700 });
  });

  it('G4: dos cobros que se cruzan entre dos pedidos no se traban', async () => {
    const [a, b] = [await pedido(3), await pedido(3)];
    const [x, y] = [(await pagar(a, 1000)).body.id, (await pagar(b, 500)).body.id];
    const mover = (pago: number, hacia: number) => e.como.finanzas('PATCH', `/pagos/${pago}/`, { pedido: hacia });
    const r = await conRetencion('pedidos', [a, b], () => Promise.all([mover(x, b), mover(y, a)]));
    expect(r.map((uno) => uno.status)).toEqual([200, 200]);
    expect(await ver(a)).toMatchObject({ pagado: 500 });
    expect(await ver(b)).toMatchObject({ pagado: 1000 });
  });

  it('G4: dos archivos con los pedidos en distinto orden no se traban', async () => {
    const [a, b] = [await pedido(3), await pedido(3)];
    const fila = (folio: string, credit: number) => ({ document_type: 'BOL', folio_number: folio, date: '2026-12-01', credit });
    await importarPagos(['G4-1', 'G4-2', 'G4-3', 'G4-4'].map((folio) => fila(folio, 100)));
    for (const [folio, hacia] of [['G4-1', a], ['G4-2', b], ['G4-3', b], ['G4-4', a]] as const) {
      await e.prisma.pago.updateMany({ where: { folio_number: folio }, data: { pedido_id: hacia } });
    }
    const r = await conRetencion('pedidos', [a, b], () =>
      Promise.all([importarPagos([fila('G4-1', 200), fila('G4-2', 200)]), importarPagos([fila('G4-3', 300), fila('G4-4', 300)])]),
    );
    expect(r.map((uno) => uno.status)).toEqual([200, 200]);
    for (const id of [a, b]) expect(await ver(id)).toMatchObject({ pagado: 500 });
  });

  it('G6: los espacios en los bordes de la clave no crean otro registro', async () => {
    const fila = { fecha: '2026-12-01', monto: 1000 };
    expect((await importarTransferencias([{ ...fila, codigo_transferencia: ' GM3 ' }])).body).toMatchObject({ creados: 1 });
    expect((await importarTransferencias([{ ...fila, codigo_transferencia: 'GM3' }])).body).toMatchObject({ creados: 0, actualizados: 1 });
    const pago = { date: '2026-12-01', credit: 1000 };
    await importarPagos([{ ...pago, document_type: ' BOL', folio_number: 'GM3 ' }]);
    expect((await importarPagos([{ ...pago, document_type: 'BOL', folio_number: 'GM3' }])).body).toMatchObject({ creados: 0, actualizados: 1 });
  });

  it.each(['012-', '0012-', '012'])('G7: buscar un pedazo de RUT que empieza en cero (%s) no falla', async (texto) => {
    expect((await e.como.admin('GET', `/clientes/?search=${texto}`)).status).toBe(200);
    expect((await e.como.admin('GET', `/proveedores/?search=${texto}`)).status).toBe(200);
  });

  it('G8: un null en un campo opcional vale lo mismo que no mandarlo', async () => {
    const cliente = await e.como.vendedor('POST', '/clientes/', {
      rut: '8-8', nombre: 'Con nulos', tipo: null, giro: null, contacto: null, email: null, tel: null,
      condicion_pago: null, vendedor: null, notas: null,
    });
    expect(cliente.status).toBe(201);
    const editado = await e.como.vendedor('PUT', `/clientes/${d.cliente.id}/`, {
      rut: d.cliente.rut, nombre: d.cliente.nombre, tipo: null, condicion_pago: null,
    });
    expect(editado.body).toMatchObject({ tipo: 'empresa', condicion_pago: 30 });
    const proveedor = await e.como.admin('POST', '/proveedores/', {
      rut: '9-9', nombre: 'Con nulos', giro: null, contacto: null, email: null, tel: null, condicion_pago: null,
    });
    expect(proveedor.status).toBe(201);
    const producto = await e.como.admin('POST', '/productos/', {
      codigo: 'NULO', nombre: 'Con nulos', categoria: d.categoria.id, unidad: 'unidad', precio: 1,
      proveedor: null, marca: null, stock_minimo: null,
    });
    expect(producto.status).toBe(201);
    const borrador = await e.como.vendedor('POST', '/pedidos/', {
      cliente: d.cliente.id, direccion: d.direccion.id, vendedor: null, fecha_comprometida: null, notas: null,
      lineas: [{ producto: d.taladro.id, cantidad: 1, precio: null }],
    });
    expect(borrador.status).toBe(201);
    const compra = await e.como.admin('POST', '/compras/', {
      proveedor: d.proveedor.id, fecha_esperada: null, notas: null,
      lineas: [{ producto: d.taladro.id, cantidad: 1, costo: null }],
    });
    expect(compra.status).toBe(201);
    const direccion = await e.como.vendedor('POST', '/direcciones/', {
      cliente: cliente.body.id, direccion: 'Prat 9', sector: null, sucursal: null, coordenadas: null,
    });
    expect(direccion.status).toBe(201);
    // Un sí o no, en cambio, se rechaza y dice cuál.
    for (const [ruta, cuerpo, campo] of [
      ['/clientes/', { rut: '8-9', nombre: 'x', activo: null }, 'activo'],
      ['/direcciones/', { cliente: cliente.body.id, direccion: 'x', principal: null }, 'principal'],
      ['/categorias/', { nombre: 'x', activo: null }, 'activo'],
    ] as const) {
      const r = await e.como.admin('POST', ruta, cuerpo);
      expect([r.status, Object.keys(r.body)]).toEqual([400, [campo]]);
    }
  });

  it('G9: borrar lo mismo a la vez responde 404 a los que llegan tarde', async () => {
    const cliente = await e.prisma.cliente.create({ data: { rut: '10-1', nombre: 'Para borrar' } });
    const clientes = await Promise.all(Array.from({ length: 6 }, () => e.como.admin('DELETE', `/clientes/${cliente.id}/`)));
    expect(clientes.map((r) => r.status).sort()).toEqual([204, 404, 404, 404, 404, 404]);

    const { body: compra } = await e.como.admin('POST', '/compras/', {
      proveedor: d.proveedor.id, lineas: [{ producto: d.taladro.id, cantidad: 1, costo: 500 }],
    });
    await e.como.admin('POST', `/compras/${compra.id}/accion/`, { accion: 'enviar' });
    const { body: pago } = await e.como.admin('POST', '/pagos-proveedores/', {
      compra: compra.id, monto: 200, medio: 'Efectivo', fecha: '2026-12-01',
    });
    const pagos = await Promise.all(Array.from({ length: 6 }, () => e.como.admin('DELETE', `/pagos-proveedores/${pago.id}/`)));
    expect(pagos.map((r) => r.status).sort()).toEqual([204, 404, 404, 404, 404, 404]);
  });

  it('G10: las fechas fuera de rango son un 400', async () => {
    const metricas = (desde: string, hasta: string) => e.como.finanzas('GET', `/metricas/bodega/?desde=${desde}&hasta=${hasta}`);
    for (const [desde, hasta] of [['0001-01-01', '9999-12-31'], ['1999-12-31', '2000-01-10'], ['2100-12-01', '2101-01-01'], ['2020-01-01', '2025-01-01']]) {
      expect((await metricas(desde, hasta)).status).toBe(400);
    }
    expect((await metricas('2020-01-01', '2024-12-31')).status).toBe(200);
    expect((await metricas('2096-01-01', '2100-12-31')).status).toBe(200);
    for (const ruta of ['/movimientos/', '/pedidos/', '/recepciones/', '/pagos/']) {
      const r = await e.como.admin('GET', `${ruta}?fecha_after=0001-01-01`);
      expect([ruta, r.status, Object.keys(r.body)]).toEqual([ruta, 400, ['fecha_after']]);
      expect((await e.como.admin('GET', `${ruta}?fecha_before=9999-12-31`)).status).toBe(400);
      // "Hasta el 31-12-2100" llega como el día siguiente.
      expect((await e.como.admin('GET', `${ruta}?fecha_after=2000-01-01&fecha_before=2101-01-01`)).status).toBe(200);
    }
    expect((await e.como.admin('GET', '/movimientos/all-ids/?fecha_after=0001-01-01')).status).toBe(400);
  });

  it('G11: una dirección principal que cambia de cliente deja a los dos con una sola', async () => {
    const cliente = (rut: string, direcciones: string[]) =>
      e.prisma.cliente.create({
        data: { rut, nombre: rut, direcciones: { create: direcciones.map((direccion, i) => ({ direccion, principal: i === 0 })) } },
        include: { direcciones: { orderBy: { id: 'asc' } } },
      });
    const principales = async (cliente_id: number) =>
      (await e.prisma.direccion.findMany({ where: { cliente_id, principal: true } })).map((x) => x.direccion);
    const origen = await cliente('11-1', ['Uno', 'Dos', 'Tres']);
    const destino = await cliente('12-2', ['Cuatro']);
    const vacio = await cliente('13-3', []);
    await e.prisma.direccion.update({ where: { id: origen.direcciones[1].id }, data: { activo: false } });
    const mover = (direccion: { id: number; direccion: string }, hacia: number, extra: object = {}) =>
      e.como.vendedor('PUT', `/direcciones/${direccion.id}/`, { cliente: hacia, direccion: direccion.direccion, ...extra });

    const r = await mover(origen.direcciones[0], destino.id);
    expect([r.status, r.body.principal]).toEqual([200, false]);
    expect(await principales(destino.id)).toEqual(['Cuatro']);
    // Pasa a serlo una que se use, antes que una en desuso.
    expect(await principales(origen.id)).toEqual(['Tres']);

    // La ficha manda `principal: true` porque ahí lo era.
    expect((await mover(origen.direcciones[2], destino.id, { principal: true })).body.principal).toBe(false);
    expect(await principales(destino.id)).toEqual(['Cuatro']);
    expect(await principales(origen.id)).toEqual(['Dos']);
    // A un cliente sin direcciones llega como principal.
    expect((await mover(origen.direcciones[1], vacio.id, { principal: false })).body.principal).toBe(true);
    expect(await principales(origen.id)).toEqual([]);
  });

  it('G13: el vendedor de un cliente es una cuenta activa que vende', async () => {
    const crear = (vendedor: number) => e.como.admin('POST', '/clientes/', { rut: '14-4', nombre: 'Con vendedor', vendedor });
    for (const vendedor of [e.ids.repartidor, 999_999]) {
      const r = await crear(vendedor);
      expect([r.status, Object.keys(r.body)]).toEqual([400, ['vendedor']]);
    }
    const { body } = await crear(e.ids.vendedor);
    const editar = (vendedor: number) => e.como.admin('PUT', `/clientes/${body.id}/`, { rut: '14-4', nombre: 'Con vendedor', vendedor });
    expect((await editar(e.ids.bodega)).status).toBe(400);
    // El que ya tenía se conserva, aunque su cuenta se haya desactivado.
    await e.prisma.usuario.update({ where: { id: e.ids.vendedor }, data: { is_active: false } });
    const igual = await editar(e.ids.vendedor);
    await e.prisma.usuario.update({ where: { id: e.ids.vendedor }, data: { is_active: true } });
    expect(igual.status).toBe(200);
  });

  it('G14: el filtro rechazada trae solo las rechazadas, y no se les genera voucher', async () => {
    const fila = { fecha: '2026-10-05', monto: 1000 };
    await importarTransferencias([
      { ...fila, codigo_transferencia: 'G14-mala', estado: 'Rechazada' },
      { ...fila, codigo_transferencia: 'G14-buena', estado: 'Ok' },
      { ...fila, codigo_transferencia: 'G14-sin-estado' },
    ]);
    const filtrar = async (estado: string): Promise<string[]> =>
      (await e.como.finanzas('GET', `/transferencias/?search=G14&estado=${estado}`)).body.results.map((t: { codigo: string }) => t.codigo).sort();
    expect(await filtrar('rechazada')).toEqual(['G14-mala']);
    // Los demás filtros dicen lo mismo que muestra la fila.
    expect(await filtrar('sin_cliente')).toEqual(['G14-buena', 'G14-sin-estado']);

    const { id } = await transferenciaDe('G14-mala');
    const r = await e.como.finanzas('POST', '/transferencias/bulk-action/', { action: 'generar_voucher', selected_ids: [id] });
    expect(r.status).toBe(400);
    expect(await transferenciaDe('G14-mala')).toMatchObject({ voucher_generado: null });
  });

  describe('G18: probar contraseñas', () => {
    const entrar = async (ip: string, username: string, password: string) =>
      (
        await fetch(`${e.url}/token/`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
          body: JSON.stringify({ username, password }),
        })
      ).status;

    it('en ráfaga se revisan cinco, no todas las que alcancen a llegar', async () => {
      // Cada contraseña revisada deja un aviso, también si al final se respondió 429.
      const avisos = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const rafaga = () => Promise.all(Array.from({ length: 30 }, () => entrar('10.0.0.1', 'admin', 'mala')));
      const r = [...(await rafaga()), ...(await rafaga())];
      const revisadas = avisos.mock.calls.length;
      avisos.mockRestore();
      expect(revisadas).toBe(5);
      expect(r.filter((status) => status === 429)).toHaveLength(55);
    });

    it('acertar devuelve el intento', async () => {
      const clave = 'clave-de-prueba';
      await e.como.admin('POST', '/usuarios/', { username: 'g18', password: clave, rol: 'bodega' });
      for (let i = 0; i < 7; i++) expect(await entrar('10.0.0.2', 'g18', clave)).toBe(200);
      for (let i = 0; i < 4; i++) expect(await entrar('10.0.0.2', 'g18', 'mala')).toBe(401);
      expect(await entrar('10.0.0.2', 'g18', clave)).toBe(200);
      expect(await entrar('10.0.0.2', 'g18', 'mala')).toBe(401);
      expect(await entrar('10.0.0.2', 'g18', clave)).toBe(429);
    });

    it('un usuario o una contraseña enormes se rechazan sin revisarlos', async () => {
      expect(await entrar('10.0.0.3', 'x'.repeat(151), 'mala')).toBe(400);
      expect(await entrar('10.0.0.3', 'admin', 'x'.repeat(201))).toBe(400);
      expect(await entrar('10.0.0.3', 'x'.repeat(150), 'x'.repeat(200))).toBe(401);
    });

    it('un usuario con saltos de línea no escribe otra línea en el registro', async () => {
      const avisos = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      await entrar('10.0.0.4', 'ana\r\n[Nest] LOG Entró admin\u2028otra', 'mala');
      const escrito = avisos.mock.calls.map(([mensaje]) => String(mensaje));
      avisos.mockRestore();
      expect(escrito).toHaveLength(1);
      expect(escrito[0]).toContain('ana');
      expect(escrito[0]).not.toMatch(/[\r\n\u2028\u2029]/);
    });
  });
});
