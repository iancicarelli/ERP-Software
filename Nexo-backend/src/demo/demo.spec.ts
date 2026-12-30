import { proximoReinicio } from './demo.module';
import { generarDatos } from './generador';

describe('próximo reinicio de la demo', () => {
  const casos: Array<[string, string, string]> = [
    ['de madrugada, el mismo día', '2026-12-30T05:00:00Z', '2026-12-30T07:00:00.000Z'],
    ['después de las 04:00, mañana', '2026-12-30T07:00:01Z', '2026-12-31T07:00:00.000Z'],
    ['de noche en Chile, aunque en UTC ya sea mañana', '2026-12-31T01:00:00Z', '2026-12-31T07:00:00.000Z'],
    ['en invierno, UTC-4', '2026-07-15T12:00:00Z', '2026-07-16T08:00:00.000Z'],
    ['la noche en que se adelanta la hora', '2026-09-05T20:00:00Z', '2026-09-06T07:00:00.000Z'],
    ['la noche en que se atrasa la hora', '2026-04-04T20:00:00Z', '2026-04-05T08:00:00.000Z'],
  ];
  it.each(casos)('%s', (_caso, ahora, esperado) => {
    expect(proximoReinicio(new Date(ahora)).toISOString()).toBe(esperado);
  });
});

describe('datos de la demo', () => {
  // Domingo, comienzo de mes, bisiesto y fin de año: la demo tiene que verse bien siempre.
  const dias = ['2026-12-30', '2027-01-01', '2027-02-28', '2027-06-06', '2028-02-29'];

  it.each(dias)('sembrada el %s cuadra y no deja ningún bloque vacío', (dia) => {
    const hoy = new Date(`${dia}T00:00:00Z`);
    const ahora = new Date(`${dia}T07:00:00Z`);
    const d = generarDatos(hoy, ahora);
    expect(JSON.stringify(generarDatos(hoy, ahora))).toBe(JSON.stringify(d));

    const vigentes = d.pedidos.filter((p) => !['borrador', 'anulado'].includes(p.estado));
    for (const p of d.productos) {
      const suma = d.movimientos.filter((m) => m.producto_id === p.id).reduce((s, m) => s + m.cantidad, 0);
      expect(p.stock).toBe(suma);
      expect(p.reservado).toBeGreaterThanOrEqual(0);
      expect(p.stock).toBeGreaterThanOrEqual(p.reservado);
    }
    for (const p of vigentes) {
      const lineas = d.lineas_pedido.filter((l) => l.pedido_id === p.id);
      expect(p.total).toBe(lineas.reduce((s, l) => s + l.cantidad * l.precio, 0));
      expect(p.pagado).toBeLessThanOrEqual(p.total);
    }
    expect(d.movimientos.every((m) => (m.fecha as Date) <= ahora)).toBe(true);
    expect(new Set(d.clientes.map((c) => c.rut)).size).toBe(d.clientes.length);

    const hay = {
      borradores: d.pedidos.some((p) => p.estado === 'borrador'),
      por_preparar: d.pedidos.some((p) => p.estado === 'confirmado'),
      por_recibir: d.compras.some((c) => ['enviada', 'parcial'].includes(c.estado)),
      por_enviar: d.compras.some((c) => c.estado === 'borrador'),
      por_pagar: d.compras.some((c) => c.estado !== 'borrador' && c.pagado < c.total),
      en_ruta: d.despachos.some((x) => x.estado === 'en_ruta'),
      programados: d.despachos.some((x) => x.estado === 'programado'),
      del_repartidor: d.despachos.some((x) => x.repartidor_id === 4 && ['en_ruta', 'programado', 'no_entregado'].includes(x.estado)),
      por_reponer: d.productos.some((p) => p.stock <= p.stock_minimo),
      vencidos: vigentes.some((p) => p.pagado < p.total && p.vencimiento! < hoy),
      sin_cliente: d.transferencias.some((t) => t.cliente_id === null),
    };
    expect(Object.entries(hay).filter(([, si]) => !si).map(([que]) => que)).toEqual([]);
  });
});
