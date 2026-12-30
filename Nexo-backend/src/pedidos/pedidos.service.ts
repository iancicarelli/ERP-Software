import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoPedido, Pedido, Prisma, Usuario } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser, veCostos, VENTAS } from '../auth';
import {
  aFecha,
  columna,
  FilterMap,
  fragmentosDeRut,
  horaLocal,
  hoy,
  Listado,
  soloFecha,
  sumarDias,
  traducirErrorDePrisma,
  vacioANull,
} from '../common';
import { estadoDePago, productosActivos, unicas } from '../compras/compras.service';
import { numeroDeGuia } from '../despachos/guia';
import { bloquearCobros, cobrosEnCurso, PEDIDOS_VIGENTES, soltarCobros, totalValido, TRANSFERENCIA_VALIDA, WEBPAY_EN_CURSO } from '../finanzas/saldos';
import { bloquearProductos, reservar } from '../inventario/stock';
import { PrismaService } from '../prisma/prisma.service';
import { ConfiguracionWebpay } from '../webpay/configuracion';
import { CON_RESERVA, exigirPaso } from './estados';
import { PedidoWriteDto } from './pedido.dto';
import { descontarPedido, reponerPedido } from './salida';

const NOMBRE = { select: { username: true, nombre: true } };

const INCLUDE = {
  cliente: true,
  vendedor: NOMBRE,
  direccion: { include: { sector: { include: { zona: true } } } },
  lineas: { include: { producto: true }, orderBy: { id: 'asc' } },
  despacho: { include: { repartidor: NOMBRE } },
  pagos: { orderBy: { id: 'desc' } },
  transferencias: { where: TRANSFERENCIA_VALIDA, orderBy: { id: 'desc' } },
  // Las aprobadas ya están en `pagos`.
  webpay: {
    where: { estado: { in: [...WEBPAY_EN_CURSO, 'reembolsando', 'reembolsada'] } },
    include: { reembolso_por: NOMBRE },
    orderBy: { id: 'desc' },
  },
} satisfies Prisma.PedidoInclude;
type Fila = Prisma.PedidoGetPayload<{ include: typeof INCLUDE }>;

export const COLUMNAS_PEDIDOS = [
  columna('Pedido', 'id'),
  columna('Fecha', 'fecha'),
  columna('Cliente', 'cliente_str'),
  columna('RUT', 'cliente_rut'),
  columna('Dirección', 'direccion_str'),
  columna('Comuna', 'comuna'),
  columna('Comprometido', 'fecha_comprometida'),
  columna('Vendedor', 'vendedor_str'),
  columna('Unidades', 'unidades'),
  columna('Total', 'total'),
  columna('Pagado', 'pagado'),
  columna('Ganancia', 'ganancia'),
  columna('Pago', 'pago'),
  columna('Estado', 'estado'),
];

/** Lo que falta entregar. */
export const PENDIENTES: EstadoPedido[] = ['confirmado', 'preparado', 'despachado'];

@Injectable()
export class PedidosService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService, webpay: ConfiguracionWebpay) {
    this.listado = new Listado<Fila>({
      modelo: prisma.pedido,
      filtros: filtros(prisma),
      include: INCLUDE,
      orden: [{ id: 'desc' }],
      serializar: (p, usuario) => ({ ...serializar(p, usuario), pago_en_linea: webpay.activo && saldoDe(p) > 0 }),
      totales: async (where) => {
        const { _sum } = await prisma.pedido.aggregate({ where, _sum: { total: true, pagado: true } });
        return { total: _sum.total ?? 0, pagado: _sum.pagado ?? 0 };
      },
    });
  }

  async crear(dto: PedidoWriteDto, usuario: AuthenticatedUser) {
    const id = await this.enTransaccion(async (tx) => {
      const datos = await this.datos(tx, dto);
      const vendedor_id = await this.vendedorDe(tx, dto, usuario);
      const pedido = await tx.pedido.create({
        data: {
          ...datos.pedido,
          vendedor_id,
          fecha: hoy(),
          lineas: { create: datos.lineas },
        },
      });
      await registrarActividad(tx, usuario.id, `creó el pedido ${pedido.id}`, `/pedidos/${pedido.id}`);
      return pedido.id;
    });
    return this.listado.uno(id, usuario);
  }

  /** Después de confirmar no se edita: lo reservado y lo acordado no cambian solos. */
  async actualizar(id: number, dto: PedidoWriteDto, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const pedido = await bloquearPedido(tx, id);
      if (pedido.estado !== 'borrador') {
        throw new BadRequestException({ detail: 'Solo se puede editar un pedido en borrador.' });
      }
      const datos = await this.datos(tx, dto);
      // El que ya tenía se conserva, aunque su cuenta se haya desactivado.
      if (dto.vendedor && dto.vendedor !== pedido.vendedor_id) await exigirVendedor(tx, dto.vendedor);
      await tx.lineaPedido.deleteMany({ where: { pedido_id: id } });
      await tx.pedido.update({
        where: { id },
        data: {
          ...datos.pedido,
          vendedor_id: dto.vendedor ?? undefined,
          lineas: { create: datos.lineas },
        },
      });
    });
    return this.listado.uno(id, usuario);
  }

  /** Reserva el stock. Si algo no alcanza, no se confirma nada. */
  async confirmar(id: number, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const pedido = await bloquearPedido(tx, id);
      exigirPaso(pedido.estado, 'confirmado');
      const { condicion_pago } = await clienteActivo(tx, pedido.cliente_id);

      if (pedido.direccion_id) {
        direccionEnUso(await tx.direccion.findUniqueOrThrow({ where: { id: pedido.direccion_id } }));
      }

      const lineas = await tx.lineaPedido.findMany({ where: { pedido_id: id } });
      const productos = await bloquearProductos(tx, lineas.map((l) => l.producto_id));
      productosActivos([...productos.values()]);
      await reservar(tx, lineas, 1);
      for (const linea of lineas) {
        await tx.lineaPedido.update({
          where: { id: linea.id },
          data: { costo: productos.get(linea.producto_id)!.costo },
        });
      }

      const dia = hoy();
      await tx.pedido.update({
        where: { id },
        data: { estado: 'confirmado', fecha: dia, vencimiento: sumarDias(dia, condicion_pago) },
      });
      await registrarActividad(tx, usuario.id, `confirmó el pedido ${id}`, `/pedidos/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  async preparar(id: number, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const pedido = await bloquearPedido(tx, id);
      exigirPaso(pedido.estado, 'preparado');
      await tx.pedido.update({ where: { id }, data: { estado: 'preparado' } });
      await registrarActividad(tx, usuario.id, `preparó el pedido ${id}`, `/pedidos/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  /** Solo el retiro en bodega. Lo que se reparte se entrega desde el despacho. */
  async entregar(id: number, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const pedido = await bloquearPedido(tx, id);
      if (!pedido.retiro) {
        throw new BadRequestException({ detail: 'Este pedido se entrega desde su despacho.' });
      }
      exigirPaso(pedido.estado, 'entregado');
      await descontarPedido(tx, id, usuario.id, `Retiro del pedido ${id}`);
      await tx.pedido.update({ where: { id }, data: { estado: 'entregado', entregado_en: new Date() } });
      await registrarActividad(tx, usuario.id, `entregó en bodega el pedido ${id}`, `/pedidos/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  /** Libera lo reservado. Ya despachado no se anula. */
  async anular(id: number, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      await bloquearCobros(tx, id);
      const pedido = await bloquearPedido(tx, id);
      exigirPaso(pedido.estado, 'anulado');
      await exigirSinPagos(tx, pedido);
      if (CON_RESERVA.includes(pedido.estado)) {
        await reservar(tx, await tx.lineaPedido.findMany({ where: { pedido_id: id } }), -1);
      }
      await tx.despacho.updateMany({ where: { pedido_id: id }, data: { estado: 'anulado' } });
      await tx.pedido.update({ where: { id }, data: { estado: 'anulado' } });
      await soltarCobros(tx, id);
      await registrarActividad(tx, usuario.id, `anuló el pedido ${id}`, `/pedidos/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  /** Lo que no se pudo entregar vuelve a bodega, y el pedido queda anulado. */
  async devolver(id: number, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      await bloquearCobros(tx, id);
      const pedido = await bloquearPedido(tx, id);
      await tx.$queryRaw`SELECT id FROM despachos WHERE pedido_id = ${id} FOR UPDATE`;
      const despacho = await tx.despacho.findUnique({ where: { pedido_id: id } });
      if (pedido.estado !== 'despachado' || despacho?.estado !== 'no_entregado') {
        throw new BadRequestException({ detail: 'Solo se devuelve a bodega un pedido que no se pudo entregar.' });
      }
      await exigirSinPagos(tx, pedido);
      await reponerPedido(tx, id, usuario.id);
      await tx.despacho.update({ where: { id: despacho.id }, data: { estado: 'anulado' } });
      await tx.pedido.update({ where: { id }, data: { estado: 'anulado' } });
      await soltarCobros(tx, id);
      await registrarActividad(tx, usuario.id, `devolvió a bodega el pedido ${id}`, `/pedidos/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  async eliminar(id: number): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const pedido = await bloquearPedido(tx, id);
      if (pedido.estado !== 'borrador') {
        throw new BadRequestException({ detail: 'Solo se elimina un borrador. Un pedido confirmado se anula.' });
      }
      await tx.pedido.delete({ where: { id } });
    });
  }

  /** El elegido; si no, el del cliente mientras pueda vender; si no, quien lo crea. */
  private async vendedorDe(tx: Prisma.TransactionClient, dto: PedidoWriteDto, usuario: AuthenticatedUser): Promise<number> {
    if (dto.vendedor) {
      await exigirVendedor(tx, dto.vendedor);
      return dto.vendedor;
    }
    const { vendedor } = await tx.cliente.findUniqueOrThrow({ where: { id: dto.cliente }, include: { vendedor: true } });
    return puedeVender(vendedor) ? vendedor.id : usuario.id;
  }

  private async datos(tx: Prisma.TransactionClient, dto: PedidoWriteDto) {
    await clienteActivo(tx, dto.cliente);
    const retiro = dto.retiro ?? false;
    if (!retiro) await this.direccionDelCliente(tx, dto);

    const pedidas = unicas(dto.lineas, (l) => l.producto, 'El producto está repetido.');
    const productos = new Map(
      (await tx.producto.findMany({ where: { id: { in: pedidas.map((l) => l.producto) } } })).map((p) => [p.id, p]),
    );
    const lineas = pedidas.map(({ producto, cantidad, precio }) => {
      const actual = productos.get(producto);
      if (!actual) throw new BadRequestException({ lineas: ['Uno de los productos no existe.'] });
      productosActivos([actual]);
      return { producto_id: producto, cantidad, precio: precio ?? actual.precio };
    });

    return {
      lineas,
      pedido: {
        cliente_id: dto.cliente,
        direccion_id: retiro ? null : dto.direccion!,
        retiro,
        fecha_comprometida: aFecha(dto.fecha_comprometida),
        notas: vacioANull(dto.notas),
        total: totalValido(lineas.map((l) => l.cantidad * l.precio)),
      },
    };
  }

  private async direccionDelCliente(tx: Prisma.TransactionClient, dto: PedidoWriteDto): Promise<void> {
    if (!dto.direccion) {
      throw new BadRequestException({ direccion: ['Elige una dirección o marca retiro en bodega.'] });
    }
    const direccion = await tx.direccion.findUnique({ where: { id: dto.direccion } });
    if (direccion?.cliente_id !== dto.cliente) {
      throw new BadRequestException({ direccion: ['La dirección no pertenece al cliente.'] });
    }
    direccionEnUso(direccion);
  }

  private async enTransaccion<T>(operacion: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(operacion);
    } catch (error) {
      throw traducirErrorDePrisma(error);
    }
  }
}

async function exigirSinPagos(tx: Prisma.TransactionClient, { id, pagado }: Pedido): Promise<void> {
  if (pagado > 0) {
    throw new BadRequestException({ detail: 'El pedido tiene pagos asociados. Quítalos o reembólsalos antes de anularlo.' });
  }
  if ((await cobrosEnCurso(tx, id)) > 0) {
    throw new BadRequestException({ detail: 'El cliente está pagando este pedido con Webpay. Espera a que termine.' });
  }
}

/** A un cliente desactivado no se le vende. Lo ya confirmado sigue su curso. */
async function clienteActivo(tx: Prisma.TransactionClient, id: number) {
  const cliente = await tx.cliente.findUnique({ where: { id } });
  if (!cliente) throw new BadRequestException({ cliente: ['El cliente no existe.'] });
  if (!cliente.activo) throw new BadRequestException({ cliente: [`${cliente.nombre} está desactivado.`] });
  return cliente;
}

function direccionEnUso({ direccion, activo }: { direccion: string; activo: boolean }): void {
  if (!activo) throw new BadRequestException({ direccion: [`${direccion} está en desuso.`] });
}

const puedeVender = (cuenta: Usuario | null): cuenta is Usuario => !!cuenta?.is_active && VENTAS.includes(cuenta.rol);

export async function exigirVendedor(tx: Prisma.TransactionClient, id: number): Promise<void> {
  const cuenta = await tx.usuario.findUnique({ where: { id } });
  if (!puedeVender(cuenta)) {
    throw new BadRequestException({ vendedor: ['Elige un vendedor activo.'] });
  }
}

/** Lee el pedido y lo deja bloqueado hasta el fin de la transacción. */
export async function bloquearPedido(tx: Prisma.TransactionClient, id: number) {
  await tx.$queryRaw`SELECT id FROM pedidos WHERE id = ${id} FOR UPDATE`;
  const pedido = await tx.pedido.findUnique({ where: { id } });
  if (!pedido) throw new NotFoundException('No encontrado.');
  return pedido;
}

function filtros(prisma: PrismaService): FilterMap {
  const { total } = prisma.pedido.fields;
  const impago = { estado: { in: [...PEDIDOS_VIGENTES] }, pagado: { lt: total } };

  return {
    search: {
      type: 'computed',
      cast: 'string',
      apply: (valor) => {
        const contiene = { contains: String(valor), mode: 'insensitive' };
        const id = Number(valor);
        return {
          OR: [
            { cliente: { nombre: contiene } },
            ...fragmentosDeRut(String(valor)).map((parte) => ({ cliente: { rut: { contains: parte } } })),
            { lineas: { some: { producto: { nombre: contiene } } } },
            ...(Number.isInteger(id) && id > 0 && id < 2 ** 31 ? [{ id }] : []),
          ],
        };
      },
    },
    estado: { type: 'exact', field: 'estado', valores: Object.values(EstadoPedido) },
    cliente_id: { type: 'exact', field: 'cliente_id', cast: 'int' },
    vendedor: { type: 'exact', field: 'vendedor_id', cast: 'int' },
    zona: { type: 'relation', path: 'direccion.sector.zona.zona' },
    fecha: { type: 'daterange', field: 'fecha' },
    fecha_comprometida: { type: 'daterange', field: 'fecha_comprometida' },
    retiro: { type: 'boolean', field: 'retiro' },
    por_preparar: {
      type: 'computed',
      cast: 'boolean',
      apply: (v) => (v ? { estado: 'confirmado' } : { estado: { not: 'confirmado' } }),
    },
    sin_despacho: {
      type: 'computed',
      cast: 'boolean',
      apply: (v) =>
        v
          ? { retiro: false, despacho: null, estado: { in: ['confirmado', 'preparado'] } }
          : { despacho: { isNot: null } },
    },
    pago: {
      type: 'computed',
      cast: 'string',
      apply: (valor) =>
        ({
          pagado: { estado: { in: [...PEDIDOS_VIGENTES] }, pagado: { gte: total } },
          impago,
          vencido: { ...impago, vencimiento: { lt: hoy() } },
        })[String(valor)] ?? null,
    },
  };
}

const saldoDe = (p: Pedido): number =>
  (PEDIDOS_VIGENTES as readonly string[]).includes(p.estado) ? Math.max(0, p.total - p.pagado) : 0;

function serializar(p: Fila, usuario: AuthenticatedUser): Record<string, unknown> {
  const costos = veCostos(usuario);
  const dia = hoy();
  const cobrable = (PEDIDOS_VIGENTES as readonly string[]).includes(p.estado);
  const costoTotal = p.lineas.reduce((s, l) => s + l.cantidad * l.costo, 0);

  return {
    id: p.id,
    cliente: p.cliente_id,
    cliente_str: p.cliente.nombre,
    cliente_rut: p.cliente.rut,
    cliente_tel: p.cliente.tel,
    condicion_pago: p.cliente.condicion_pago,
    direccion: p.direccion_id,
    direccion_str: p.retiro ? 'Retiro en bodega' : (p.direccion?.direccion ?? null),
    comuna: p.direccion?.sector?.sector ?? null,
    zona: p.direccion?.sector?.zona.zona ?? null,
    retiro: p.retiro,
    vendedor: p.vendedor_id,
    vendedor_str: p.vendedor?.nombre || p.vendedor?.username || null,
    estado: p.estado,
    // Anulado después de salir: solo pasa al devolverlo a bodega.
    devuelto: p.estado === 'anulado' && p.despacho !== null && p.despacho.salida_en !== null,
    fecha: soloFecha(p.fecha),
    fecha_comprometida: soloFecha(p.fecha_comprometida),
    atrasado: PENDIENTES.includes(p.estado) && p.fecha_comprometida !== null && p.fecha_comprometida < dia,
    entregado_en: horaLocal(p.entregado_en),
    vencimiento: soloFecha(p.vencimiento),
    notas: p.notas,
    unidades: p.lineas.reduce((s, l) => s + l.cantidad, 0),
    total: p.total,
    pagado: p.pagado,
    saldo: saldoDe(p),
    pago: cobrable ? estadoDePago(p.total, p.pagado, p.vencimiento, dia) : null,
    ...(costos && {
      ganancia: cobrable ? p.total - costoTotal : null,
      margen: cobrable && p.total > 0 ? Math.round(((p.total - costoTotal) / p.total) * 100) : null,
    }),
    lineas: p.lineas.map((l) => ({
      id: l.id,
      producto: l.producto_id,
      producto_str: l.producto.nombre,
      codigo: l.producto.codigo,
      unidad: l.producto.unidad,
      cantidad: l.cantidad,
      precio: l.precio,
      subtotal: l.precio * l.cantidad,
      disponible: l.producto.stock - l.producto.reservado,
      ...(costos && { costo: l.costo }),
    })),
    despacho: p.despacho && {
      id: p.despacho.id,
      guia: numeroDeGuia(p.despacho.id),
      estado: p.despacho.estado,
      fecha: soloFecha(p.despacho.fecha),
      hora: p.despacho.hora,
      repartidor: p.despacho.repartidor?.nombre || p.despacho.repartidor?.username || null,
    },
    pagos: [
      ...p.pagos.map((x) => ({
        folio: x.folio_number,
        fecha: soloFecha(x.date),
        medio: x.medio ?? x.document_type,
        monto: x.credit,
      })),
      ...p.transferencias.map((x) => ({
        folio: x.codigo_transferencia,
        fecha: soloFecha(x.fecha),
        medio: `Transferencia${x.banco_origen ? `, ${x.banco_origen}` : ''}`,
        monto: x.monto,
      })),
    ],
    webpay: p.webpay.map((x) => ({
      estado: x.estado,
      orden: x.orden,
      monto: x.monto,
      fecha: horaLocal(x.reembolsada_en ?? x.intento_en ?? x.creada_en),
      reembolso_por: x.reembolso_por?.nombre || x.reembolso_por?.username || null,
    })),
  };
}
