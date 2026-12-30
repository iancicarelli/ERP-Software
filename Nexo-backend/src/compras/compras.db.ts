import { crearEntorno, datosBase, Entorno } from '../pruebas/entorno';

describe('compras, recepción e inventario', () => {
  let e: Entorno;
  let d: Awaited<ReturnType<typeof datosBase>>;

  beforeAll(async () => {
    e = await crearEntorno();
    d = await datosBase(e);
  });
  afterAll(() => e?.cerrar());

  const taladro = () => e.prisma.producto.findUniqueOrThrow({ where: { id: d.taladro.id } });
  const nueva = async (cantidad = 30, costo = 1000) => {
    const r = await e.como.admin('POST', '/compras/', {
      proveedor: d.proveedor.id, lineas: [{ producto: d.taladro.id, cantidad, costo }],
    });
    expect(r.status).toBe(201);
    return r.body;
  };
  const accion = (id: number, cual: string, rol: 'admin' | 'bodega' = 'admin') =>
    e.como[rol]('POST', `/compras/${id}/accion/`, { accion: cual });

  beforeEach(() => e.prisma.producto.update({ where: { id: d.taladro.id }, data: { stock: 10, reservado: 0, costo: 600 } }));

  it('el stock sube al recibir, por lo que llegó, y el costo se promedia', async () => {
    const compra = await nueva();
    const linea = compra.lineas[0].id;
    const recibir = (cantidad: number) =>
      e.como.bodega('POST', `/compras/${compra.id}/recepciones/`, { documento: 'F-1', lineas: [{ linea, cantidad }] });

    expect((await recibir(10)).status).toBe(400);
    const enviada = await accion(compra.id, 'enviar');
    expect(enviada.body).toMatchObject({ estado: 'enviada', total: 30_000, pago: 'pendiente' });
    expect(await taladro()).toMatchObject({ stock: 10, costo: 600 });

    expect((await recibir(10)).body).toMatchObject({ estado: 'parcial', recibido: 10 });
    // (10 x 600 + 10 x 1000) / 20
    expect(await taladro()).toMatchObject({ stock: 20, costo: 800 });

    expect((await recibir(21)).body.lineas[0]).toMatch(/faltan 20/);
    expect((await recibir(20)).body.estado).toBe('recibida');
    expect(await taladro()).toMatchObject({ stock: 40, costo: 900 });
    expect((await recibir(1)).status).toBe(400);
    expect((await accion(compra.id, 'anular')).status).toBe(400);
    expect((await e.como.bodega('GET', '/recepciones/')).body.count).toBe(2);
  });

  it('dos recepciones a la vez no reciben más de lo pedido', async () => {
    const compra = await nueva(10);
    await accion(compra.id, 'enviar');
    const recibir = () =>
      e.como.bodega('POST', `/compras/${compra.id}/recepciones/`, { lineas: [{ linea: compra.lineas[0].id, cantidad: 7 }] });
    const r = await Promise.all([recibir(), recibir()]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 400]);
    expect(await taladro()).toMatchObject({ stock: 17 });
  });

  it('bodega prepara el borrador sin ver ni fijar costos, y no lo envía', async () => {
    const r = await e.como.bodega('POST', '/compras/', {
      proveedor: d.proveedor.id, lineas: [{ producto: d.taladro.id, cantidad: 2, costo: 1 }],
    });
    expect(r.status).toBe(201);
    expect(r.texto).not.toMatch(/"(costo|total|saldo|subtotal|pagos)"/);
    expect((await accion(r.body.id, 'enviar', 'bodega')).status).toBe(403);
    const { body } = await e.como.admin('GET', `/compras/${r.body.id}/`);
    expect(body).toMatchObject({ total: 1200, solicitada_por: 'Persona bodega' });

    // El administrador ajusta el costo y bodega edita después: se conserva.
    const lineas = [{ producto: d.taladro.id, cantidad: 2, costo: 700 }];
    await e.como.admin('PUT', `/compras/${body.id}/`, { proveedor: d.proveedor.id, lineas });
    await e.como.bodega('PUT', `/compras/${body.id}/`, { proveedor: d.proveedor.id, lineas: [{ producto: d.taladro.id, cantidad: 3 }] });
    expect((await e.como.admin('GET', `/compras/${body.id}/`)).body.total).toBe(2100);
  });

  it('se paga por partes, sin pasarse', async () => {
    const compra = await nueva(10, 1000);
    const pagar = (monto: number) =>
      e.como.finanzas('POST', '/pagos-proveedores/', { compra: compra.id, monto, medio: 'Transferencia', fecha: '2026-12-30' });
    expect((await pagar(100)).body.compra).toBeDefined();
    await accion(compra.id, 'enviar');
    expect((await pagar(4000)).status).toBe(201);
    expect((await e.como.admin('GET', `/compras/${compra.id}/`)).body).toMatchObject({ pagado: 4000, saldo: 6000, pago: 'parcial' });
    expect((await pagar(6001)).body.monto[0]).toContain('6.000');
    expect((await accion(compra.id, 'anular')).body.detail).toMatch(/pagos/);
    const ultimo = await pagar(6000);
    expect((await e.como.admin('GET', '/compras/?por_pagar=true')).body.results.map((c: { id: number }) => c.id)).not.toContain(compra.id);
    expect((await e.como.admin('DELETE', `/pagos-proveedores/${ultimo.body.id}/`)).status).toBe(204);
    expect((await e.como.admin('GET', `/compras/${compra.id}/`)).body.pagado).toBe(4000);
  });

  it('un ajuste exige motivo y no puede dejar menos de lo reservado', async () => {
    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { reservado: 4 } });
    const ajustar = (cantidad: number, motivo = 'Conteo') =>
      e.como.bodega('POST', '/movimientos/', { producto: d.taladro.id, cantidad, motivo });
    expect((await ajustar(1, '  ')).body.motivo).toBeDefined();
    expect((await ajustar(0)).status).toBe(400);
    expect((await ajustar(-7)).status).toBe(400);
    expect((await ajustar(-6)).body).toMatchObject({ stock: 4 });
    expect((await e.como.vendedor('POST', '/movimientos/', { producto: d.taladro.id, cantidad: 1, motivo: 'x' })).status).toBe(403);
    const { body } = await e.como.vendedor('GET', '/movimientos/?tipo=ajuste');
    expect(body.results[0]).toMatchObject({ cantidad: -6, stock_resultante: 4, motivo: 'Conteo' });
    expect((await e.como.vendedor('GET', '/movimientos/?tipo=raro')).body.count).toBe(0);
  });

  it('el producto muestra lo que viene en camino y si hay que reponerlo', async () => {
    await e.prisma.compra.updateMany({ data: { estado: 'anulada' } });
    const compra = await nueva(30);
    await accion(compra.id, 'enviar');
    await e.prisma.producto.update({ where: { id: d.taladro.id }, data: { stock: 3 } });
    const { body } = await e.como.bodega('GET', '/productos/?stock=reponer');
    expect(body.results).toEqual([expect.objectContaining({ id: d.taladro.id, por_llegar: 30, por_reponer: true, disponible: 3 })]);
    const inicio = await e.como.bodega('GET', '/inicio/');
    expect(inicio.body.por_reponer[0]).toMatchObject({ stock: 3, minimo: 3, por_llegar: 30 });
  });

  it('un código repetido es un 400 en su campo, y no se borra lo que tiene historia', async () => {
    const nuevo = (codigo: string) =>
      e.como.bodega('POST', '/productos/', { codigo, nombre: 'Nuevo', categoria: d.categoria.id, unidad: 'caja', precio: 10 });
    expect((await nuevo('tal')).body.codigo).toBeDefined();
    expect((await e.como.bodega('POST', '/productos/', { codigo: 'Z', nombre: 'n', categoria: 9999, unidad: 'caja', precio: 1 })).body.categoria).toBeDefined();
    const creado = await nuevo('nuevo-1');
    expect(creado.body).toMatchObject({ codigo: 'NUEVO-1', stock: 0 });
    expect((await e.como.admin('DELETE', `/productos/${d.taladro.id}/`)).status).toBe(409);
    expect((await e.como.admin('DELETE', `/productos/${creado.body.id}/`)).status).toBe(204);
    expect((await e.como.admin('DELETE', `/categorias/${d.categoria.id}/`)).status).toBe(409);
    expect((await e.como.admin('DELETE', `/proveedores/${d.proveedor.id}/`)).status).toBe(409);
    expect((await e.como.bodega('POST', '/categorias/', { nombre: 'Ferretería' })).body.nombre).toBeDefined();
  });
});
