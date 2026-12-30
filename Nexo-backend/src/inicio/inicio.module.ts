import { Controller, Get, Injectable, Module } from '@nestjs/common';
import type { Prisma, Rol } from '@prisma/client';

import { AuthenticatedUser, CurrentUser, Roles, TODOS_LOS_ROLES, veCostos } from '../auth';
import { horaLocal, hoy, soloFecha, sumarDias } from '../common';
import { numeroDeGuia } from '../despachos/guia';
import { PEDIDOS_VIGENTES } from '../finanzas/saldos';
import { PrismaService } from '../prisma/prisma.service';

const POR_BLOQUE = 5;

/** Qué bloques ve cada rol. Es la misma regla que da acceso a cada listado. */
const BLOQUES: Record<string, Rol[]> = {
  despachar: ['admin', 'bodega', 'vendedor', 'repartidor'],
  preparar: ['admin', 'bodega', 'vendedor'],
  recibir: ['admin', 'bodega'],
  por_cobrar: ['admin', 'finanzas'],
  por_pagar: ['admin', 'finanzas'],
  sin_cliente: ['admin', 'finanzas'],
  por_reponer: ['admin', 'bodega'],
  actividad: ['admin'],
};

/** Mesa de trabajo: lo pendiente de cada rol, con lo atrasado primero. */
@Injectable()
export class InicioService {
  constructor(private readonly prisma: PrismaService) {}

  async obtener(usuario: AuthenticatedUser): Promise<Record<string, unknown>> {
    const ve = (bloque: string) => BLOQUES[bloque].includes(usuario.rol);
    const [ciclo, despachar, preparar, recibir, por_cobrar, por_pagar, sin_cliente, por_reponer, actividad] =
      await Promise.all([
        this.ciclo(usuario),
        ve('despachar') ? this.despachar(usuario) : null,
        ve('preparar') ? this.preparar(usuario) : null,
        ve('recibir') ? this.recibir() : null,
        ve('por_cobrar') ? this.porCobrar() : null,
        ve('por_pagar') ? this.porPagar(usuario) : null,
        ve('sin_cliente') ? this.sinCliente() : null,
        ve('por_reponer') ? this.porReponer() : null,
        ve('actividad') ? this.actividad() : null,
      ]);
    const datos = await this.prisma.usuario.findUnique({
      where: { id: usuario.id },
      select: { nombre: true },
    });

    return {
      nombre: datos?.nombre || usuario.username,
      fecha: soloFecha(hoy()),
      ciclo,
      ...Object.fromEntries(
        Object.entries({
          despachar,
          preparar,
          recibir,
          por_cobrar,
          por_pagar,
          sin_cliente,
          por_reponer,
          actividad,
        }).filter(([, bloque]) => bloque !== null),
      ),
    };
  }

  /** Las cinco etapas, con lo pendiente en cada una que el rol puede abrir. */
  private async ciclo(usuario: AuthenticatedUser) {
    const { prisma } = this;
    const suyo = alcanceDeVentas(usuario);
    const etapas: [string, Rol[], () => Promise<number>][] = [
      ['comprar', ['admin', 'bodega', 'finanzas'], () => prisma.compra.count({ where: { estado: 'borrador' } })],
      ['recibir', ['admin', 'bodega', 'finanzas'], () =>
        prisma.compra.count({ where: { estado: { in: ['enviada', 'parcial'] } } })],
      ['vender', ['admin', 'vendedor', 'bodega', 'finanzas'], () =>
        prisma.pedido.count({ where: { estado: 'borrador', ...suyo } })],
      ['despachar', ['admin', 'vendedor', 'bodega', 'repartidor'], () =>
        prisma.despacho.count({ where: this.pendientes(usuario) })],
      ['cobrar', ['admin', 'finanzas'], () => prisma.pedido.count({ where: this.impagos() })],
    ];
    return Promise.all(
      etapas
        .filter(([, roles]) => roles.includes(usuario.rol))
        .map(async ([etapa, , contar]) => ({ etapa, pendientes: await contar() })),
    );
  }

  private pendientes(usuario: AuthenticatedUser): Prisma.DespachoWhereInput {
    return {
      fecha: { lte: hoy() },
      estado: { in: ['programado', 'en_ruta', 'no_entregado'] },
      ...(usuario.rol === 'repartidor' && { repartidor_id: usuario.id }),
      ...(usuario.rol === 'vendedor' && { pedido: { vendedor_id: usuario.id } }),
    };
  }

  private impagos(): Prisma.PedidoWhereInput {
    return {
      estado: { in: [...PEDIDOS_VIGENTES] },
      pagado: { lt: this.prisma.pedido.fields.total },
    };
  }

  private async despachar(usuario: AuthenticatedUser) {
    const filas = await this.prisma.despacho.findMany({
      where: this.pendientes(usuario),
      include: {
        repartidor: { select: { nombre: true, username: true } },
        pedido: {
          include: { cliente: true, direccion: { include: { sector: { include: { zona: true } } } } },
        },
      },
      orderBy: [{ fecha: 'asc' }, { hora: 'asc' }, { id: 'asc' }],
      // Un repartidor necesita su ruta completa, no las primeras cinco.
      take: usuario.rol === 'repartidor' ? 100 : POR_BLOQUE,
    });
    return filas.map((d) => ({
      id: d.id,
      guia: numeroDeGuia(d.id),
      pedido: d.pedido_id,
      cliente: d.pedido.cliente.nombre,
      tel: d.pedido.cliente.tel,
      direccion: d.pedido.direccion?.direccion ?? null,
      comuna: d.pedido.direccion?.sector?.sector ?? null,
      zona: d.pedido.direccion?.sector?.zona.zona ?? 'Sin zona',
      repartidor: d.repartidor?.nombre || d.repartidor?.username || null,
      estado: d.estado,
      fecha: soloFecha(d.fecha),
      hora: d.hora,
      atrasado: d.fecha < hoy(),
    }));
  }

  private async preparar(usuario: AuthenticatedUser) {
    const filas = await this.prisma.pedido.findMany({
      where: { estado: 'confirmado', ...alcanceDeVentas(usuario) },
      include: { cliente: true, lineas: { select: { cantidad: true } } },
      orderBy: [{ fecha_comprometida: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: POR_BLOQUE,
    });
    return filas.map((p) => ({
      id: p.id,
      cliente: p.cliente.nombre,
      unidades: p.lineas.reduce((s, l) => s + l.cantidad, 0),
      fecha: soloFecha(p.fecha_comprometida),
      atrasado: p.fecha_comprometida !== null && p.fecha_comprometida < hoy(),
    }));
  }

  private async recibir() {
    const filas = await this.prisma.compra.findMany({
      where: { estado: { in: ['enviada', 'parcial'] } },
      include: { proveedor: true, lineas: { select: { cantidad: true, recibido: true } } },
      orderBy: [{ fecha_esperada: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take: POR_BLOQUE,
    });
    return filas.map((c) => ({
      id: c.id,
      proveedor: c.proveedor.nombre,
      faltan: c.lineas.reduce((s, l) => s + l.cantidad - l.recibido, 0),
      estado: c.estado,
      fecha: soloFecha(c.fecha_esperada),
      atrasado: c.fecha_esperada !== null && c.fecha_esperada < hoy(),
    }));
  }

  private async porCobrar() {
    const filas = await this.prisma.pedido.findMany({
      where: this.impagos(),
      include: { cliente: true },
      orderBy: [{ vencimiento: 'asc' }, { id: 'asc' }],
      take: POR_BLOQUE,
    });
    return filas.map((p) => ({
      id: p.id,
      cliente: p.cliente.nombre,
      saldo: p.total - p.pagado,
      abonado: p.pagado,
      vence: soloFecha(p.vencimiento),
      vencido: p.vencimiento !== null && p.vencimiento < hoy(),
    }));
  }

  private async porPagar(usuario: AuthenticatedUser) {
    if (!veCostos(usuario)) return null;
    const filas = await this.prisma.compra.findMany({
      where: {
        estado: { in: ['enviada', 'parcial', 'recibida'] },
        pagado: { lt: this.prisma.compra.fields.total },
      },
      include: { proveedor: true },
      orderBy: [{ vencimiento: 'asc' }, { id: 'asc' }],
      take: POR_BLOQUE,
    });
    return filas.map((c) => ({
      id: c.id,
      proveedor: c.proveedor.nombre,
      saldo: c.total - c.pagado,
      vence: soloFecha(c.vencimiento),
      vencido: c.vencimiento !== null && c.vencimiento < hoy(),
    }));
  }

  /** Cobros sin dueño. Los de más de un año ya no son trabajo del día. */
  private async sinCliente() {
    const desde = sumarDias(hoy(), -365);
    const suelto = { cliente_id: null, pedido_id: null };
    const [pagos, transferencias] = await Promise.all([
      this.prisma.pago.findMany({
        where: { ...suelto, date: { gte: desde } },
        orderBy: { date: 'desc' },
        take: POR_BLOQUE,
      }),
      this.prisma.transferencia.findMany({
        where: {
          ...suelto,
          fecha: { gte: desde },
          OR: [{ estado: null }, { estado: { not: 'Rechazada' } }],
        },
        orderBy: { fecha: 'desc' },
        take: POR_BLOQUE,
      }),
    ]);
    return [
      ...transferencias.map((t) => ({
        tipo: 'transferencias',
        folio: t.codigo_transferencia,
        nombre: t.nombre || t.rut_transferencia || 'Sin nombre',
        monto: t.monto,
        fecha: soloFecha(t.fecha)!,
      })),
      ...pagos.map((p) => ({
        tipo: 'pagos',
        folio: p.folio_number,
        nombre: p.cliente_rut || 'Sin RUT',
        monto: p.credit,
        fecha: soloFecha(p.date)!,
      })),
    ]
      .sort((a, b) => b.fecha.localeCompare(a.fecha))
      .slice(0, POR_BLOQUE);
  }

  private async porReponer() {
    const filas = await this.prisma.producto.findMany({
      where: {
        activo: true,
        stock_minimo: { gt: 0 },
        stock: { lte: this.prisma.producto.fields.stock_minimo },
      },
      include: {
        lineas_compra: {
          where: { compra: { estado: { in: ['enviada', 'parcial'] } } },
          select: { cantidad: true, recibido: true, compra_id: true },
        },
      },
    });
    return filas
      .map((p) => ({
        id: p.id,
        nombre: p.nombre,
        stock: p.stock,
        minimo: p.stock_minimo,
        por_llegar: p.lineas_compra.reduce((s, l) => s + l.cantidad - l.recibido, 0),
      }))
      // Primero lo que nadie pidió todavía, y dentro de eso lo más vacío.
      .sort((a, b) => Number(a.por_llegar > 0) - Number(b.por_llegar > 0) || a.stock / a.minimo - b.stock / b.minimo)
      .slice(0, POR_BLOQUE);
  }

  private async actividad() {
    const filas = await this.prisma.actividad.findMany({
      include: { usuario: { select: { nombre: true, username: true } } },
      orderBy: { id: 'desc' },
      take: 6,
    });
    return filas.map((a) => ({
      id: a.id,
      // Las cuentas no se eliminan: sin usuario, lo hizo un cliente desde su enlace de pago.
      quien: a.usuario?.nombre || a.usuario?.username || 'Un cliente',
      texto: a.texto,
      ruta: a.ruta,
      fecha: horaLocal(a.fecha),
    }));
  }
}

/** Un vendedor ve en su Inicio lo que vendió, no lo de los demás. */
const alcanceDeVentas = ({ rol, id }: AuthenticatedUser) => (rol === 'vendedor' ? { vendedor_id: id } : {});

@Roles(...TODOS_LOS_ROLES)
@Controller('inicio')
export class InicioController {
  constructor(private readonly inicio: InicioService) {}

  @Get()
  obtener(@CurrentUser() usuario: AuthenticatedUser) {
    return this.inicio.obtener(usuario);
  }
}

@Module({ controllers: [InicioController], providers: [InicioService] })
export class InicioModule {}
