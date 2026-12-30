import type { EstadoCompra, EstadoDespacho, EstadoPedido, Prisma, Rol } from '@prisma/client';

import { sumarDias } from '../common/fechas';
import { normalizarRut } from '../common/rut';
import { costoPromedio } from '../inventario/stock';
import {
  APELLIDOS,
  BANCOS,
  CALLES,
  CATEGORIAS,
  EMPRESAS,
  NOMBRES,
  PRODUCTOS,
  PROVEEDORES,
  ZONAS,
} from './catalogo';
import { PERFILES_DEMO } from './perfiles';

/**
 * Un año de una distribuidora ficticia, simulado día por día: se vende, se
 * reserva, se repone, se recibe, se reparte y se cobra. Así el stock, los costos
 * y las deudas cuadran entre sí, igual que en una base usada de verdad.
 *
 * Con la misma semilla y el mismo día, el resultado es siempre el mismo. Nada
 * corresponde a personas ni empresas reales: los RUT son inventados y los
 * correos, de `example.com`.
 */
export const DIAS = 365;

export interface DatosDemo {
  usuarios: { id: number; username: string; nombre: string; rol: Rol; vehiculo: string | null }[];
  zonas: Prisma.ZonaCreateManyInput[];
  sectores: Prisma.SectorCreateManyInput[];
  categorias: Prisma.CategoriaCreateManyInput[];
  proveedores: Prisma.ProveedorCreateManyInput[];
  productos: Producto[];
  clientes: Prisma.ClienteCreateManyInput[];
  direcciones: Prisma.DireccionCreateManyInput[];
  compras: Compra[];
  lineas_compra: LineaCompra[];
  recepciones: Prisma.RecepcionCreateManyInput[];
  lineas_recepcion: Prisma.LineaRecepcionCreateManyInput[];
  pagos_proveedor: Prisma.PagoProveedorCreateManyInput[];
  pedidos: Pedido[];
  lineas_pedido: LineaPedido[];
  despachos: Despacho[];
  notas_despacho: Prisma.NotaDespachoCreateManyInput[];
  pagos: Prisma.PagoCreateManyInput[];
  transferencias: Prisma.TransferenciaCreateManyInput[];
  movimientos: Prisma.MovimientoStockCreateManyInput[];
  actividades: Prisma.ActividadCreateManyInput[];
}

interface Producto {
  id: number; codigo: string; nombre: string; marca: string; unidad: 'unidad' | 'caja' | 'metro' | 'saco';
  categoria_id: number; proveedor_id: number; precio: number; costo: number; stock: number;
  reservado: number; stock_minimo: number; created_at: Date;
}
interface Compra {
  id: number; proveedor_id: number; estado: EstadoCompra; fecha: Date; fecha_esperada: Date | null;
  vencimiento: Date | null; solicitada_por_id: number; enviada_por_id: number | null;
  enviada_en: Date | null; total: number; pagado: number; created_at: Date;
}
interface LineaCompra {
  id: number; compra_id: number; producto_id: number; cantidad: number; recibido: number; costo: number;
}
interface Pedido {
  id: number; cliente_id: number; direccion_id: number | null; retiro: boolean; vendedor_id: number;
  estado: EstadoPedido; fecha: Date; fecha_comprometida: Date | null; vencimiento: Date | null;
  entregado_en: Date | null; total: number; pagado: number; notas: string | null; created_at: Date;
}
interface LineaPedido {
  id: number; pedido_id: number; producto_id: number; cantidad: number; precio: number; costo: number;
}
interface Despacho {
  id: number; pedido_id: number; repartidor_id: number; vehiculo: string; fecha: Date; hora: string;
  estado: EstadoDespacho; salida_en: Date | null; entregado_en: Date | null; recibe: string | null;
}

/** Generador de números con semilla (mulberry32). `Math.random` no se puede repetir. */
function azar(semilla: number): () => number {
  let a = semilla;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rut(cuerpo: number): string {
  let suma = 0;
  [...String(cuerpo)].reverse().forEach((d, i) => (suma += Number(d) * (2 + (i % 6))));
  const resto = 11 - (suma % 11);
  return normalizarRut(`${cuerpo}-${resto === 11 ? 0 : resto === 10 ? 'K' : resto}`);
}

const sinTildes = (texto: string) =>
  texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, '.');

export function generarDatos(hoy: Date, ahora: Date, semilla = 20261230): DatosDemo {
  const r = azar(semilla);
  const entre = (min: number, max: number) => min + Math.floor(r() * (max - min + 1));
  const uno = <T>(lista: readonly T[]): T => lista[Math.floor(r() * lista.length)];
  const pasa = (probabilidad: number) => r() < probabilidad;

  const inicio = sumarDias(hoy, -DIAS);
  /** Una hora de trabajo de ese día en Chile, nunca en el futuro. */
  const hora = (dia: Date, h = entre(9, 18)): Date => {
    const instante = new Date(dia.getTime() + (h + 3) * 3_600_000 + entre(0, 59) * 60_000);
    return instante < ahora ? instante : new Date(ahora.getTime() - entre(5, 170) * 60_000);
  };
  /** Los domingos no se trabaja, salvo hoy: la demo siempre tiene algo que mostrar. */
  const habil = (dia: Date): Date =>
    dia.getUTCDay() === 0 && dia.getTime() !== hoy.getTime() ? sumarDias(dia, 1) : dia;

  // ── Personas y catálogos ──────────────────────────────────────────────────
  const equipo = [
    ...PERFILES_DEMO,
    { username: 'carla.munoz', nombre: 'Carla Muñoz', rol: 'vendedor' as Rol },
    { username: 'diego.reyes', nombre: 'Diego Reyes', rol: 'vendedor' as Rol },
    { username: 'eva.ruiz', nombre: 'Eva Ruiz', rol: 'bodega' as Rol },
    { username: 'rosa.diaz', nombre: 'Rosa Díaz', rol: 'repartidor' as Rol, vehiculo: 'Camión 2' },
  ];
  const usuarios = equipo.map(({ username, nombre, rol, ...extra }, i) => ({
    id: i + 1,
    username,
    nombre,
    rol,
    vehiculo: 'vehiculo' in extra ? (extra.vehiculo ?? null) : null,
  }));
  const deRol = (rol: Rol) => usuarios.filter((u) => u.rol === rol);
  const [admin] = deRol('admin');
  const [finanzas] = deRol('finanzas');
  const vendedores = deRol('vendedor');
  const bodegueros = deRol('bodega');
  const repartidores = deRol('repartidor');

  const zonas = ZONAS.map(([zona], i) => ({ id: i + 1, zona }));
  const sectores = ZONAS.flatMap(([, comunas], i) => comunas.map((sector) => ({ sector, zona_id: i + 1 }))).map(
    (s, i) => ({ id: i + 1, ...s }),
  );
  const categorias = CATEGORIAS.map((nombre, i) => ({ id: i + 1, nombre }));
  const proveedores = PROVEEDORES.map(([nombre, giro, contacto, condicion_pago], i) => ({
    id: i + 1,
    rut: rut(55_700_100 + i * 1117),
    nombre,
    giro,
    contacto,
    condicion_pago,
    email: `ventas@${sinTildes(nombre)}.example.com`,
    tel: `+56 9 5555 7${String(100 + i)}`,
  }));

  const demanda = new Map<number, number>();
  const lote = new Map<number, number>();
  const productos: Producto[] = PRODUCTOS.flatMap((lista, c) =>
    lista.map(([codigo, nombre, marca, unidad, costo, precio, peso, porVez]) => ({
      codigo, nombre, marca, unidad, costo, precio, peso, porVez, c,
    })),
  ).map(({ c, peso, porVez, ...p }, i) => {
    demanda.set(i + 1, peso);
    lote.set(i + 1, porVez);
    return {
      id: i + 1,
      ...p,
      categoria_id: c + 1,
      proveedor_id: c + 1,
      stock: 0,
      reservado: 0,
      stock_minimo: Math.max(2, Math.round(porVez * 0.3)),
      created_at: hora(inicio, 9),
    };
  });
  const producto = (id: number) => productos[id - 1];

  // ── Clientes ──────────────────────────────────────────────────────────────
  const clientes: (Prisma.ClienteCreateManyInput & { id: number; condicion_pago: number })[] = [];
  const direcciones: (Prisma.DireccionCreateManyInput & { id: number; cliente_id: number })[] = [];
  const moroso = new Set<number>();
  const nombresUsados = new Set<string>();
  const nuevoCliente = (tipo: 'empresa' | 'persona', nombre: string, giro: string | null) => {
    const id = clientes.length + 1;
    const contacto = tipo === 'empresa' ? `${uno(NOMBRES)} ${uno(APELLIDOS)}` : null;
    const alta = sumarDias(inicio, id <= 24 ? 0 : entre(0, DIAS - 40));
    clientes.push({
      id,
      rut: rut(tipo === 'empresa' ? 55_100_000 + id * 2143 : 55_300_000 + id * 3989),
      tipo,
      nombre,
      giro,
      contacto,
      email: `${sinTildes(contacto ?? nombre)}${id}@example.com`,
      tel: `+56 9 5555 ${String(1000 + id * 7)}`,
      condicion_pago: tipo === 'empresa' ? uno([15, 30, 30, 45]) : 0,
      vendedor_id: vendedores[id % vendedores.length].id,
      fecha_creacion: alta,
      created_at: hora(alta),
    });
    if (tipo === 'empresa' && id % 8 === 2) moroso.add(id);
    const cuantas = tipo === 'empresa' && pasa(0.35) ? 2 : 1;
    for (let i = 0; i < cuantas; i++) {
      direcciones.push({
        id: direcciones.length + 1,
        cliente_id: id,
        // Más clientes cerca de la bodega que lejos.
        sector_id: Math.min(entre(1, sectores.length), entre(1, sectores.length)),
        direccion: `${uno(CALLES)} ${entre(100, 3900)}`,
        sucursal: cuantas === 2 ? (i === 0 ? 'Casa matriz' : 'Bodega') : null,
        principal: i === 0,
      });
    }
  };
  EMPRESAS.forEach(([nombre, giro]) => nuevoCliente('empresa', nombre, giro));
  while (clientes.length < 110) {
    const nombre = `${uno(NOMBRES)} ${uno(APELLIDOS)} ${uno(APELLIDOS)}`;
    if (nombresUsados.has(nombre)) continue;
    nombresUsados.add(nombre);
    nuevoCliente('persona', nombre, null);
  }

  // ── Un año de trabajo ─────────────────────────────────────────────────────
  const compras: Compra[] = [];
  const lineas_compra: LineaCompra[] = [];
  const recepciones: DatosDemo['recepciones'] = [];
  const lineas_recepcion: DatosDemo['lineas_recepcion'] = [];
  const pagos_proveedor: DatosDemo['pagos_proveedor'] = [];
  const pedidos: Pedido[] = [];
  const lineas_pedido: LineaPedido[] = [];
  const despachos: Despacho[] = [];
  const notas_despacho: DatosDemo['notas_despacho'] = [];
  const pagos: DatosDemo['pagos'] = [];
  const transferencias: DatosDemo['transferencias'] = [];
  const movimientos: DatosDemo['movimientos'] = [];
  const hechos: { usuario_id: number; texto: string; ruta: string; fecha: Date }[] = [];

  /** Lo que ya está acordado para un día: llegadas, salidas y cobros. */
  const agenda = new Map<number, (() => void)[]>();
  const agendar = (dia: Date, hacer: () => void) => {
    const clave = dia.getTime();
    agenda.set(clave, [...(agenda.get(clave) ?? []), hacer]);
  };
  const mover = (
    p: Producto,
    cantidad: number,
    datos: Pick<Prisma.MovimientoStockCreateManyInput, 'tipo' | 'motivo' | 'usuario_id' | 'compra_id' | 'pedido_id'> & { fecha: Date },
  ) => {
    p.stock += cantidad;
    movimientos.push({ producto_id: p.id, cantidad, stock_resultante: p.stock, ...datos });
  };

  for (const p of productos) {
    const cantidad = Math.round(lote.get(p.id)! * (1 + r()));
    mover(p, cantidad, { tipo: 'ajuste', motivo: 'Inventario inicial', usuario_id: bodegueros[0].id, fecha: hora(inicio, 8) });
  }

  const enCamino = (p: Producto) =>
    lineas_compra
      .filter((l) => l.producto_id === p.id && ['borrador', 'enviada', 'parcial'].includes(compras[l.compra_id - 1].estado))
      .reduce((s, l) => s + l.cantidad - l.recibido, 0);

  const nuevaCompra = (dia: Date, proveedorId: number, faltan: Producto[], enviar: boolean) => {
    const id = compras.length + 1;
    const pide = uno(bodegueros);
    const lineas = faltan.map((p) => ({
      id: 0,
      compra_id: id,
      producto_id: p.id,
      cantidad: lote.get(p.id)!,
      recibido: 0,
      // El proveedor cambia un poco sus precios.
      costo: Math.round(p.costo * (0.97 + r() * 0.07)),
    }));
    for (const linea of lineas) lineas_compra.push(Object.assign(linea, { id: lineas_compra.length + 1 }));
    const total = lineas.reduce((s, l) => s + l.cantidad * l.costo, 0);
    const plazo = entre(3, 9);
    const { condicion_pago } = proveedores[proveedorId - 1];
    const compra: Compra = {
      id,
      proveedor_id: proveedorId,
      estado: enviar ? 'enviada' : 'borrador',
      fecha: dia,
      fecha_esperada: enviar ? habil(sumarDias(dia, plazo)) : null,
      vencimiento: enviar ? sumarDias(dia, condicion_pago) : null,
      solicitada_por_id: pide.id,
      enviada_por_id: enviar ? admin.id : null,
      enviada_en: enviar ? hora(dia, 12) : null,
      total,
      pagado: 0,
      created_at: hora(dia, 10),
    };
    compras.push(compra);
    hechos.push({ usuario_id: pide.id, texto: `preparó la compra ${id}`, ruta: `/compras/${id}`, fecha: compra.created_at });
    if (!enviar) return;
    hechos.push({ usuario_id: admin.id, texto: `envió la compra ${id}`, ruta: `/compras/${id}`, fecha: compra.enviada_en! });

    const recibir = (llega: Date, parte: number) => {
      const quien = uno(bodegueros);
      const fecha = hora(llega, entre(9, 11));
      const recepcion_id = recepciones.length + 1;
      let unidades = 0;
      for (const linea of lineas) {
        const cantidad = parte < 1 ? Math.max(1, Math.round(linea.cantidad * parte)) : linea.cantidad - linea.recibido;
        if (cantidad <= 0) continue;
        const p = producto(linea.producto_id);
        p.costo = costoPromedio(p.stock, p.costo, cantidad, linea.costo);
        mover(p, cantidad, { tipo: 'entrada', motivo: `Recepción de la compra ${id}`, usuario_id: quien.id, compra_id: id, fecha });
        linea.recibido += cantidad;
        unidades += cantidad;
        lineas_recepcion.push({ recepcion_id, linea_compra_id: linea.id, cantidad });
      }
      recepciones.push({ id: recepcion_id, compra_id: id, documento: `F-${entre(10_000, 99_999)}`, usuario_id: quien.id, fecha });
      compra.estado = lineas.every((l) => l.recibido >= l.cantidad) ? 'recibida' : 'parcial';
      hechos.push({ usuario_id: quien.id, texto: `recibió ${unidades} unidades de la compra ${id}`, ruta: `/compras/${id}`, fecha });
    };
    const llega = habil(sumarDias(dia, plazo + (pasa(0.15) ? entre(1, 3) : 0)));
    if (lineas.every((l) => l.cantidad > 4) && pasa(dia > sumarDias(hoy, -16) ? 0.8 : 0.2)) {
      agendar(llega, () => recibir(llega, 0.6));
      const resto = habil(sumarDias(llega, entre(4, 8)));
      agendar(resto, () => recibir(resto, 1));
    } else {
      agendar(llega, () => recibir(llega, 1));
    }

    const paga = sumarDias(compra.vencimiento!, pasa(0.12) ? entre(3, 12) : -entre(0, Math.min(4, condicion_pago)));
    agendar(paga < llega ? llega : paga, () => {
      compra.pagado = total;
      const fecha = paga < llega ? llega : paga;
      pagos_proveedor.push({
        compra_id: id, fecha, monto: total, medio: 'Transferencia', referencia: `EGR-${1000 + id}`,
        usuario_id: finanzas.id, created_at: hora(fecha, 16),
      });
    });
  };

  const cobrar = (pedido: Pedido, dia: Date, monto: number, suelta = false) => {
    if (!suelta) pedido.pagado += monto;
    const cliente = clientes[pedido.cliente_id - 1];
    if (suelta || pasa(0.45)) {
      const n = transferencias.length + 1;
      transferencias.push({
        id: n,
        cliente_id: suelta ? null : pedido.cliente_id,
        pedido_id: suelta ? null : pedido.id,
        fecha: dia,
        monto,
        rut_transferencia: cliente.rut,
        nombre: cliente.nombre.toUpperCase(),
        banco_origen: uno(BANCOS),
        cuenta_destino: 'Cuenta corriente',
        estado: 'Ok',
        codigo_transferencia: `TRX-${90_000 + n}`,
      });
      return;
    }
    const id = pagos.length + 1;
    const medio = uno(['Efectivo', 'Tarjeta', 'Tarjeta', 'Cheque']);
    pagos.push({
      id,
      cliente_id: pedido.cliente_id,
      pedido_id: pedido.id,
      cliente_rut: cliente.rut,
      date: dia,
      credit: monto,
      medio,
      referencia: medio === 'Efectivo' ? null : `${medio === 'Tarjeta' ? 'POS' : 'CH'}-${entre(1000, 9999)}`,
      entry_user: finanzas.nombre,
      document_type: 'RECIBO',
      folio_number: `R-${String(id).padStart(6, '0')}`,
      created_at: hora(dia),
    });
    hechos.push({ usuario_id: finanzas.id, texto: `registró un pago del pedido ${pedido.id}`, ruta: `/pedidos/${pedido.id}`, fecha: hora(dia) });
  };

  /** `paraHoy`: el reparto de hoy, que no puede quedar vacío. Lleva su número de orden. */
  const nuevoPedido = (dia: Date, borrador = false, paraHoy?: number) => {
    const activos = clientes.filter((c) => (c.fecha_creacion as Date) <= dia);
    // Las empresas compran bastante más seguido que las personas.
    const cliente = pasa(0.6) ? activos[entre(0, 23)] : uno(activos);
    const empresa = cliente.tipo === 'empresa';
    const elegidos = new Set<Producto>();
    const bolsa = productos.flatMap((p) => {
      const peso = demanda.get(p.id)!;
      // Los "detenidos" se vendieron al principio y después nunca más.
      const vigente = peso > 0 ? peso : dia < sumarDias(inicio, 200) ? 1 : 0;
      return Array<Producto>(vigente).fill(p);
    });
    const cuantos = entre(1, empresa ? 4 : 2);
    for (let intento = 0; intento < 12 && elegidos.size < cuantos; intento++) elegidos.add(uno(bolsa));

    const id = pedidos.length + 1;
    const lineas: LineaPedido[] = [];
    for (const p of elegidos) {
      const maximo = Math.max(1, Math.round((lote.get(p.id)! / 12) * (empresa ? 1.6 : 0.5)));
      const cantidad = Math.min(entre(1, maximo), p.stock - p.reservado);
      if (cantidad < 1) continue;
      lineas.push({ id: 0, pedido_id: id, producto_id: p.id, cantidad, precio: p.precio, costo: borrador ? 0 : p.costo });
    }
    if (lineas.length === 0) return;
    for (const linea of lineas) lineas_pedido.push(Object.assign(linea, { id: lineas_pedido.length + 1 }));

    const total = lineas.reduce((s, l) => s + l.cantidad * l.precio, 0);
    const propias = direcciones.filter((d) => d.cliente_id === cliente.id);
    const retiro = paraHoy === undefined && pasa(empresa ? 0.08 : 0.3);
    const direccion = uno(propias);
    const promesa = paraHoy !== undefined ? hoy : habil(sumarDias(dia, retiro ? 1 : entre(1, 3)));
    const vendedor_id = cliente.vendedor_id as number;
    const pedido: Pedido = {
      id,
      cliente_id: cliente.id,
      direccion_id: retiro ? null : direccion.id,
      retiro,
      vendedor_id,
      estado: borrador ? 'borrador' : 'confirmado',
      fecha: dia,
      fecha_comprometida: promesa,
      vencimiento: borrador ? null : sumarDias(dia, cliente.condicion_pago),
      entregado_en: null,
      total,
      pagado: 0,
      notas: pasa(0.12) ? uno(['Llamar antes de llegar.', 'Recibe el conserje.', 'Entregar por el portón lateral.']) : null,
      created_at: hora(dia),
    };
    pedidos.push(pedido);
    const ruta = `/pedidos/${id}`;
    if (borrador) {
      hechos.push({ usuario_id: vendedor_id, texto: `creó el pedido ${id}`, ruta, fecha: pedido.created_at });
      return;
    }
    if (paraHoy === undefined && pasa(0.02)) {
      pedido.estado = 'anulado';
      return;
    }
    hechos.push({ usuario_id: vendedor_id, texto: `confirmó el pedido ${id}`, ruta, fecha: pedido.created_at });
    for (const l of lineas) producto(l.producto_id).reservado += l.cantidad;

    const salir = (fecha: Date, motivo: string, usuario_id: number) => {
      for (const l of lineas) {
        const p = producto(l.producto_id);
        p.reservado -= l.cantidad;
        mover(p, -l.cantidad, { tipo: 'salida', motivo, usuario_id, pedido_id: id, fecha });
      }
    };

    const entrega = paraHoy !== undefined ? hoy : habil(sumarDias(promesa, pasa(0.07) ? entre(1, 2) : 0));
    if (entrega > dia && paraHoy === undefined) agendar(habil(sumarDias(dia, 1)), () => pedido.estado === 'confirmado' && pasa(0.75) && (pedido.estado = 'preparado'));

    if (retiro) {
      agendar(entrega, () => {
        // Los retiros de hoy todavía no pasan a buscarse.
        if (entrega >= hoy) return;
        const cuando = hora(entrega);
        salir(cuando, `Retiro del pedido ${id}`, bodegueros[0].id);
        pedido.estado = 'entregado';
        pedido.entregado_en = cuando;
      });
    } else {
      const zona = sectores[(direccion.sector_id as number) - 1].zona_id;
      const repartidor = repartidores[paraHoy !== undefined ? paraHoy % 2 : zona <= 2 ? 0 : 1];
      const despacho: Despacho = {
        id: despachos.length + 1,
        pedido_id: id,
        repartidor_id: repartidor.id,
        vehiculo: repartidor.vehiculo!,
        fecha: promesa,
        hora: uno(['10:00', '11:30', '12:30', '15:00', '16:30']),
        estado: 'programado',
        salida_en: null,
        entregado_en: null,
        recibe: null,
      };
      despachos.push(despacho);
      agendar(entrega, () => {
        const guia = `G-${String(despacho.id).padStart(4, '0')}`;
        // Hoy: una parte ya salió, el resto sigue esperando en bodega.
        if (entrega >= hoy && !(paraHoy !== undefined ? paraHoy < 3 : pasa(0.45))) {
          const listo = paraHoy !== undefined ? paraHoy < 6 : pasa(0.7);
          pedido.estado = listo ? 'preparado' : 'confirmado';
          return;
        }
        const sale = hora(entrega, 9);
        salir(sale, `Despacho ${guia}, pedido ${id}`, repartidor.id);
        pedido.estado = 'despachado';
        despacho.estado = 'en_ruta';
        despacho.salida_en = sale;
        hechos.push({ usuario_id: repartidor.id, texto: `salió con el pedido ${id}`, ruta: `/despachos/${despacho.id}`, fecha: sale });
        if (entrega >= hoy) return;
        if (entrega.getTime() === habil(sumarDias(hoy, -1)).getTime() && pasa(0.25)) {
          despacho.estado = 'no_entregado';
          notas_despacho.push({ despacho_id: despacho.id, nota: 'No había nadie. Vecino dice que vuelven mañana.', usuario_id: repartidor.id, fecha: hora(entrega, 17) });
          return;
        }
        const llega = hora(entrega, entre(10, 17));
        despacho.estado = 'entregado';
        despacho.entregado_en = llega;
        despacho.recibe = cliente.contacto ?? cliente.nombre;
        pedido.estado = 'entregado';
        pedido.entregado_en = llega;
        hechos.push({ usuario_id: repartidor.id, texto: `entregó el pedido ${id}`, ruta: `/despachos/${despacho.id}`, fecha: llega });
      });
    }

    const vence = pedido.vencimiento!;
    if (moroso.has(cliente.id) && sumarDias(dia, 110) > hoy) {
      if (pasa(0.5)) agendar(sumarDias(dia, entre(5, 25)), () => cobrar(pedido, habil(dia), Math.round(total * 0.3)));
      return;
    }
    const plazo = cliente.condicion_pago === 0 ? 0 : cliente.condicion_pago + entre(-8, 6);
    const paga = habil(sumarDias(dia, plazo));
    // Cobros recientes que todavía nadie asoció a su pedido.
    const suelta = paga >= sumarDias(hoy, -12) && pasa(0.16);
    if (!suelta && vence > dia && pasa(0.15)) {
      const abono = Math.round(total * 0.4);
      const antes = habil(sumarDias(dia, Math.max(1, Math.floor(plazo / 2))));
      agendar(antes, () => cobrar(pedido, antes, abono));
      if (paga > antes) agendar(paga, () => cobrar(pedido, paga, total - abono));
    } else if (paga.getTime() === dia.getTime()) {
      cobrar(pedido, dia, total, suelta);
    } else {
      agendar(paga, () => cobrar(pedido, paga, total, suelta));
    }
  };

  for (let i = 1; i <= DIAS; i++) {
    const dia = sumarDias(inicio, i);
    for (const hacer of agenda.get(dia.getTime()) ?? []) hacer();
    const vispera = dia.getTime() === sumarDias(hoy, -1).getTime();
    if (dia.getUTCDay() === 0 && !vispera) continue;

    // La empresa crece y vende más en primavera y a fin de año.
    const temporada = [0.9, 0.85, 1, 0.95, 0.9, 0.85, 0.9, 1, 1.1, 1.15, 1.2, 1.25][dia.getUTCMonth()];
    const cuantos = Math.round((1.6 + (i / DIAS) * 1.4) * temporada + r() * 1.6);
    for (let n = 0; n < cuantos; n++) nuevoPedido(dia);

    if (vispera) {
      for (let n = 0; n < 8; n++) nuevoPedido(dia, false, n);
    }

    // En los últimos días queda algo sin pedir: es el trabajo de hoy.
    if (dia > sumarDias(hoy, -6)) continue;
    const faltan = new Map<number, Producto[]>();
    for (const p of productos) {
      if (demanda.get(p.id) === 0 || p.stock - p.reservado + enCamino(p) > p.stock_minimo * 1.6) continue;
      faltan.set(p.proveedor_id, [...(faltan.get(p.proveedor_id) ?? []), p]);
    }
    for (const [proveedorId, lista] of faltan) nuevaCompra(dia, proveedorId, lista, true);
  }

  for (let n = 0; n < 4; n++) nuevoPedido(hoy, true);
  // Los más justos quedan bajo su mínimo: sin eso, "Por reponer" estaría vacío.
  [...productos]
    .filter((p) => demanda.get(p.id)! > 0 && p.stock > 0)
    .sort((a, b) => a.stock / a.stock_minimo - b.stock / b.stock_minimo)
    .slice(0, 5)
    .forEach((p) => (p.stock_minimo = Math.max(p.stock_minimo, Math.ceil(p.stock * 1.15))));
  const porPedir = productos.find((p) => demanda.get(p.id)! > 0 && p.stock <= p.stock_minimo && enCamino(p) === 0);
  if (porPedir) nuevaCompra(hoy, porPedir.proveedor_id, [porPedir], false);
  const [cortadora] = productos.filter((p) => demanda.get(p.id) === 0);
  mover(cortadora, -1, { tipo: 'ajuste', motivo: 'Merma: unidad golpeada', usuario_id: bodegueros[0].id, fecha: hora(sumarDias(hoy, -20)) });

  const n = transferencias.length;
  transferencias.push({
    id: n + 1, fecha: sumarDias(hoy, -2), monto: 45_990, rut_transferencia: rut(55_800_003), nombre: 'TRANSFERENCIA SIN GLOSA',
    banco_origen: BANCOS[1], cuenta_destino: 'Cuenta corriente', estado: 'Rechazada', codigo_transferencia: `TRX-${90_001 + n}`,
  });

  hechos.sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
  movimientos.sort((a, b) => (a.fecha as Date).getTime() - (b.fecha as Date).getTime());

  return {
    usuarios, zonas, sectores, categorias, proveedores, productos, clientes, direcciones, compras, lineas_compra,
    recepciones, lineas_recepcion, pagos_proveedor, pedidos, lineas_pedido, despachos, notas_despacho, pagos,
    transferencias, movimientos,
    actividades: hechos.slice(-60),
  };
}
