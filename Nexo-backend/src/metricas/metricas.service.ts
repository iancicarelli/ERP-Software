import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { hoy, inicioDelDia, soloFecha, sumarDias } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { Comparacion, Periodo, variacion } from './periodo';

// Una venta es un pedido confirmado que no se anuló, el día en que se confirmó.
const VENTA = Prisma.sql`p.estado IN ('confirmado', 'preparado', 'despachado', 'entregado')`;
const COMPRA = Prisma.sql`c.estado IN ('enviada', 'parcial', 'recibida')`;
const en = ({ desde, hasta }: Periodo) => Prisma.sql`p.fecha >= ${desde} AND p.fecha < ${hasta}`;

const TOP = 8;
/** Sin ventas en este plazo, un producto con stock cuenta como detenido. */
export const DIAS_SIN_MOVIMIENTO = 60;

/** Los montos suman más que un INT4: viajan como float8 y no como BigInt. */
interface Fila {
  id?: number;
  nombre: string;
  ventas: number;
  cantidad: number;
}

@Injectable()
export class MetricasService {
  constructor(private readonly prisma: PrismaService) {}

  async resumen({ actual, anterior }: Comparacion) {
    const [ahora, antes, meses, productos, clientes, vendedores, categorias, zonas, detenidos] =
      await Promise.all([
        this.cifras(actual),
        this.cifras(anterior),
        this.porMes(6),
        this.productos(actual, TOP),
        this.clientes(actual, TOP),
        this.vendedores(actual),
        this.categorias(actual),
        this.zonas(actual),
        this.sinMovimiento(5),
      ]);

    return {
      ...fechas({ actual, anterior }),
      cifras: comparar(ahora, antes),
      meses,
      productos,
      clientes,
      vendedores,
      categorias,
      zonas,
      sin_movimiento: detenidos.productos,
      dinero_detenido: detenidos.total,
    };
  }

  async ventas({ actual, anterior }: Comparacion) {
    const [ahora, antes, meses, dias, vendedores, clientes, retiros] = await Promise.all([
      this.cifras(actual),
      this.cifras(anterior),
      this.porMes(12),
      this.prisma.$queryRaw<{ dia: Date; ventas: number }[]>`
        SELECT p.fecha AS dia, sum(p.total)::float8 AS ventas FROM pedidos p
        WHERE ${VENTA} AND ${en(actual)} GROUP BY 1 ORDER BY 1`,
      this.vendedores(actual),
      this.clientes(actual, 20),
      this.prisma.$queryRaw<Fila[]>`
        SELECT CASE WHEN p.retiro THEN 'Retiro en bodega' ELSE 'Despacho' END AS nombre,
               sum(p.total)::float8 AS ventas, count(*)::int AS cantidad
        FROM pedidos p WHERE ${VENTA} AND ${en(actual)} GROUP BY 1 ORDER BY 2 DESC`,
    ]);
    return {
      ...fechas({ actual, anterior }),
      cifras: comparar(ahora, antes),
      meses,
      dias: dias.map((d) => ({ dia: soloFecha(d.dia), ventas: d.ventas })),
      vendedores,
      clientes,
      entrega: retiros,
    };
  }

  async productosVendidos({ actual, anterior }: Comparacion) {
    const [productos, categorias, detenidos] = await Promise.all([
      this.productos(actual, 30),
      this.categorias(actual),
      this.sinMovimiento(30),
    ]);
    return {
      ...fechas({ actual, anterior }),
      productos,
      categorias,
      sin_movimiento: detenidos.productos,
      dinero_detenido: detenidos.total,
    };
  }

  async bodega({ actual, anterior }: Comparacion) {
    // Estas dos tablas guardan un instante: el día se corta en hora de Chile.
    const [desde, hasta] = [inicioDelDia(actual.desde), inicioDelDia(actual.hasta)];
    const [[stock], movimientos, categorias, recibido, reponer] = await Promise.all([
      this.prisma.$queryRaw<{ al_costo: number; unidades: number; productos: number; agotados: number }[]>`
        SELECT coalesce(sum(stock::float8 * costo), 0)::float8 AS al_costo,
               coalesce(sum(stock), 0)::float8 AS unidades, count(*)::int AS productos,
               count(*) FILTER (WHERE stock <= reservado)::int AS agotados
        FROM productos WHERE activo`,
      this.prisma.$queryRaw<{ tipo: string; cantidad: number; veces: number }[]>`
        SELECT CASE WHEN tipo = 'entrada' AND pedido_id IS NOT NULL THEN 'devolucion' ELSE tipo::text END AS tipo,
               sum(cantidad)::float8 AS cantidad, count(*)::int AS veces
        FROM movimientos_stock
        WHERE fecha >= ${desde} AND fecha < ${hasta} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<Fila[]>`
        SELECT k.nombre, sum(x.stock::float8 * x.costo)::float8 AS ventas, sum(x.stock)::float8 AS cantidad
        FROM productos x JOIN categorias k ON k.id = x.categoria_id
        WHERE x.activo AND x.stock > 0 GROUP BY 1 ORDER BY 2 DESC`,
      this.prisma.$queryRaw<Fila[]>`
        SELECT v.nombre, sum(lr.cantidad::float8 * l.costo)::float8 AS ventas, sum(lr.cantidad)::float8 AS cantidad
        FROM lineas_recepcion lr
        JOIN recepciones r ON r.id = lr.recepcion_id
        JOIN lineas_compra l ON l.id = lr.linea_compra_id
        JOIN compras c ON c.id = r.compra_id JOIN proveedores v ON v.id = c.proveedor_id
        WHERE r.fecha >= ${desde} AND r.fecha < ${hasta} GROUP BY 1 ORDER BY 2 DESC LIMIT ${TOP}`,
      this.prisma.producto.count({
        where: {
          activo: true,
          stock_minimo: { gt: 0 },
          stock: { lte: this.prisma.producto.fields.stock_minimo },
        },
      }),
    ]);
    return { ...fechas({ actual, anterior }), ...stock, por_reponer: reponer, movimientos, categorias, proveedores: recibido };
  }

  async despachos({ actual, anterior }: Comparacion) {
    const [ahora, antes, estados, repartidores, zonas] = await Promise.all([
      this.entregas(actual),
      this.entregas(anterior),
      this.prisma.$queryRaw<{ estado: string; cantidad: number }[]>`
        SELECT estado::text, count(*)::int AS cantidad FROM despachos
        WHERE fecha >= ${actual.desde} AND fecha < ${actual.hasta} AND estado <> 'anulado' GROUP BY 1`,
      this.prisma.$queryRaw<{ id: number; nombre: string; cantidad: number; a_tiempo: number }[]>`
        SELECT u.id, coalesce(u.nombre, u.username) AS nombre, count(*)::int AS cantidad,
               count(*) FILTER (WHERE ${A_TIEMPO})::int AS a_tiempo
        FROM despachos d JOIN pedidos p ON p.id = d.pedido_id JOIN usuarios u ON u.id = d.repartidor_id
        WHERE d.estado = 'entregado' AND ${ENTREGADO_EN(actual)} GROUP BY 1, 2 ORDER BY 3 DESC`,
      this.zonas(actual),
    ]);
    return {
      ...fechas({ actual, anterior }),
      entregas: ahora.total,
      a_tiempo: ahora.porcentaje,
      entregas_antes: antes.total,
      a_tiempo_antes: antes.porcentaje,
      estados,
      repartidores,
      zonas,
    };
  }

  async finanzas({ actual, anterior }: Comparacion) {
    const dia = hoy();
    const [cobrado, cobradoAntes, medios, [cobrar], [pagar], deudores] = await Promise.all([
      this.cobrado(actual),
      this.cobrado(anterior),
      this.prisma.$queryRaw<Fila[]>`
        SELECT nombre, sum(monto)::float8 AS ventas, count(*)::int AS cantidad FROM (
          SELECT coalesce(medio, 'Importado') AS nombre, credit AS monto FROM pagos
          WHERE date >= ${actual.desde} AND date < ${actual.hasta}
          UNION ALL
          SELECT 'Transferencia', monto FROM transferencias
          WHERE fecha >= ${actual.desde} AND fecha < ${actual.hasta} AND estado IS DISTINCT FROM 'Rechazada'
        ) x GROUP BY 1 ORDER BY 2 DESC`,
      this.prisma.$queryRaw<{ total: number; vencido: number; pedidos: number }[]>`
        SELECT coalesce(sum(p.total - p.pagado), 0)::float8 AS total, count(*)::int AS pedidos,
               coalesce(sum(p.total - p.pagado) FILTER (WHERE p.vencimiento < ${dia}), 0)::float8 AS vencido
        FROM pedidos p WHERE ${VENTA} AND p.pagado < p.total`,
      this.prisma.$queryRaw<{ total: number; vencido: number; compras: number }[]>`
        SELECT coalesce(sum(c.total - c.pagado), 0)::float8 AS total, count(*)::int AS compras,
               coalesce(sum(c.total - c.pagado) FILTER (WHERE c.vencimiento < ${dia}), 0)::float8 AS vencido
        FROM compras c WHERE ${COMPRA} AND c.pagado < c.total`,
      this.prisma.$queryRaw<{ id: number; nombre: string; deuda: number; vencida: number; cantidad: number }[]>`
        SELECT k.id, k.nombre, sum(p.total - p.pagado)::float8 AS deuda, count(*)::int AS cantidad,
               coalesce(sum(p.total - p.pagado) FILTER (WHERE p.vencimiento < ${dia}), 0)::float8 AS vencida
        FROM pedidos p JOIN clientes k ON k.id = p.cliente_id
        WHERE ${VENTA} AND p.pagado < p.total GROUP BY 1, 2 ORDER BY 3 DESC, 1 LIMIT 15`,
    ]);
    return {
      ...fechas({ actual, anterior }),
      cobrado,
      cobrado_variacion: variacion(cobrado, cobradoAntes),
      medios,
      por_cobrar: cobrar,
      por_pagar: pagar,
      deudores,
    };
  }

  private async cifras(periodo: Periodo) {
    const [[pedidos], [costo], entregas] = await Promise.all([
      this.prisma.$queryRaw<{ ventas: number; pedidos: number }[]>`
        SELECT coalesce(sum(p.total), 0)::float8 AS ventas, count(*)::int AS pedidos
        FROM pedidos p WHERE ${VENTA} AND ${en(periodo)}`,
      this.prisma.$queryRaw<{ costo: number }[]>`
        SELECT coalesce(sum(l.cantidad::float8 * l.costo), 0)::float8 AS costo
        FROM lineas_pedido l JOIN pedidos p ON p.id = l.pedido_id WHERE ${VENTA} AND ${en(periodo)}`,
      this.entregas(periodo),
    ]);
    return {
      ventas: pedidos.ventas,
      ganancia: pedidos.ventas - costo.costo,
      pedidos: pedidos.pedidos,
      promedio: pedidos.pedidos ? Math.round(pedidos.ventas / pedidos.pedidos) : 0,
      a_tiempo: entregas.porcentaje,
    };
  }

  private async entregas(periodo: Periodo): Promise<{ total: number; porcentaje: number | null }> {
    const [fila] = await this.prisma.$queryRaw<{ total: number; a_tiempo: number }[]>`
      SELECT count(*)::int AS total, count(*) FILTER (WHERE ${A_TIEMPO})::int AS a_tiempo
      FROM despachos d JOIN pedidos p ON p.id = d.pedido_id
      WHERE d.estado = 'entregado' AND ${ENTREGADO_EN(periodo)}`;
    return {
      total: fila.total,
      porcentaje: fila.total ? Math.round((fila.a_tiempo / fila.total) * 100) : null,
    };
  }

  private async porMes(cuantos: number) {
    const dia = hoy();
    const desde = new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth() - cuantos + 1, 1));
    const filas = await this.prisma.$queryRaw<{ mes: string; ventas: number; costo: number }[]>`
      SELECT to_char(p.fecha, 'YYYY-MM') AS mes, sum(l.cantidad::float8 * l.precio)::float8 AS ventas,
             sum(l.cantidad::float8 * l.costo)::float8 AS costo
      FROM pedidos p JOIN lineas_pedido l ON l.pedido_id = p.id
      WHERE ${VENTA} AND p.fecha >= ${desde} GROUP BY 1`;
    const porMes = new Map(filas.map((f) => [f.mes, f]));
    // Un mes sin ventas también se muestra, en cero.
    return Array.from({ length: cuantos }, (_, i) => {
      const mes = new Date(Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth() + i, 1)).toISOString().slice(0, 7);
      const { ventas = 0, costo = 0 } = porMes.get(mes) ?? {};
      return { mes, ventas, costo, ganancia: ventas - costo };
    });
  }

  private productos(periodo: Periodo, limite: number) {
    return this.prisma.$queryRaw<Fila[]>`
      SELECT x.id, x.nombre, sum(l.cantidad)::float8 AS cantidad,
             sum(l.cantidad::float8 * l.precio)::float8 AS ventas,
             sum(l.cantidad::float8 * (l.precio - l.costo))::float8 AS ganancia
      FROM lineas_pedido l JOIN pedidos p ON p.id = l.pedido_id JOIN productos x ON x.id = l.producto_id
      WHERE ${VENTA} AND ${en(periodo)} GROUP BY 1, 2 ORDER BY ventas DESC, x.id LIMIT ${limite}`;
  }

  private clientes(periodo: Periodo, limite: number) {
    return this.prisma.$queryRaw<Fila[]>`
      SELECT k.id, k.nombre, count(*)::int AS cantidad, sum(p.total)::float8 AS ventas
      FROM pedidos p JOIN clientes k ON k.id = p.cliente_id
      WHERE ${VENTA} AND ${en(periodo)} GROUP BY 1, 2 ORDER BY 4 DESC, 1 LIMIT ${limite}`;
  }

  private vendedores(periodo: Periodo) {
    return this.prisma.$queryRaw<Fila[]>`
      SELECT u.id, coalesce(u.nombre, u.username, 'Sin vendedor') AS nombre, count(*)::int AS cantidad,
             sum(p.total)::float8 AS ventas
      FROM pedidos p LEFT JOIN usuarios u ON u.id = p.vendedor_id
      WHERE ${VENTA} AND ${en(periodo)} GROUP BY 1, 2 ORDER BY 4 DESC`;
  }

  private categorias(periodo: Periodo) {
    return this.prisma.$queryRaw<Fila[]>`
      SELECT k.id, k.nombre, sum(l.cantidad)::float8 AS cantidad, sum(l.cantidad::float8 * l.precio)::float8 AS ventas
      FROM lineas_pedido l JOIN pedidos p ON p.id = l.pedido_id
      JOIN productos x ON x.id = l.producto_id JOIN categorias k ON k.id = x.categoria_id
      WHERE ${VENTA} AND ${en(periodo)} GROUP BY 1, 2 ORDER BY 4 DESC`;
  }

  private zonas(periodo: Periodo) {
    return this.prisma.$queryRaw<Fila[]>`
      SELECT CASE WHEN p.retiro THEN 'Retiro en bodega' ELSE coalesce(z.zona, 'Sin zona') END AS nombre,
             count(*)::int AS cantidad, sum(p.total)::float8 AS ventas
      FROM pedidos p LEFT JOIN direcciones d ON d.id = p.direccion_id
      LEFT JOIN sectores s ON s.id = d.sector_id LEFT JOIN zonas z ON z.id = s.zona_id
      WHERE ${VENTA} AND ${en(periodo)} GROUP BY 1 ORDER BY 3 DESC`;
  }

  private async sinMovimiento(limite: number) {
    const corte = sumarDias(hoy(), -DIAS_SIN_MOVIMIENTO);
    const filas = await this.prisma.$queryRaw<
      { id: number; nombre: string; categoria: string; ultima: Date | null; stock: number; detenido: number }[]
    >`
      SELECT x.id, x.nombre, k.nombre AS categoria, v.ultima, x.stock,
             (x.stock::float8 * x.costo)::float8 AS detenido
      FROM productos x JOIN categorias k ON k.id = x.categoria_id
      LEFT JOIN (
        SELECT l.producto_id, max(p.fecha) AS ultima FROM lineas_pedido l
        JOIN pedidos p ON p.id = l.pedido_id WHERE ${VENTA} GROUP BY 1
      ) v ON v.producto_id = x.id
      WHERE x.stock > 0 AND x.created_at < ${corte} AND (v.ultima IS NULL OR v.ultima < ${corte})
      ORDER BY detenido DESC, x.id`;
    return {
      total: filas.reduce((suma, f) => suma + f.detenido, 0),
      productos: filas.slice(0, limite).map((f) => ({ ...f, ultima: soloFecha(f.ultima) })),
    };
  }

  private async cobrado({ desde, hasta }: Periodo): Promise<number> {
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>`
      SELECT ((SELECT coalesce(sum(credit), 0) FROM pagos WHERE date >= ${desde} AND date < ${hasta})
            + (SELECT coalesce(sum(monto), 0) FROM transferencias
               WHERE fecha >= ${desde} AND fecha < ${hasta} AND estado IS DISTINCT FROM 'Rechazada'))::float8 AS total`;
    return total;
  }
}

const ZONA = Prisma.sql`${process.env.DASHBOARD_TIMEZONE || 'America/Santiago'}`;
const DIA_DE_ENTREGA = Prisma.sql`(d.entregado_en AT TIME ZONE ${ZONA})::date`;
// Lo que se prometió al cliente. Sin promesa, la fecha del despacho.
const A_TIEMPO = Prisma.sql`${DIA_DE_ENTREGA} <= coalesce(p.fecha_comprometida, d.fecha)`;
const ENTREGADO_EN = ({ desde, hasta }: Periodo) =>
  Prisma.sql`${DIA_DE_ENTREGA} >= ${desde}::date AND ${DIA_DE_ENTREGA} < ${hasta}::date`;

type Cifras = Awaited<ReturnType<MetricasService['cifras']>>;

function comparar(ahora: Cifras, antes: Cifras) {
  const claves = ['ventas', 'ganancia', 'pedidos', 'promedio'] as const;
  return {
    ...ahora,
    variacion: {
      ...Object.fromEntries(claves.map((k) => [k, variacion(ahora[k], antes[k])])),
      // Ya es un porcentaje: la diferencia va en puntos.
      a_tiempo: ahora.a_tiempo === null || antes.a_tiempo === null ? null : ahora.a_tiempo - antes.a_tiempo,
    },
  };
}

const fechas = ({ actual, anterior }: Comparacion) => ({
  desde: soloFecha(actual.desde),
  hasta: soloFecha(sumarDias(actual.hasta, -1)),
  anterior_desde: soloFecha(anterior.desde),
  anterior_hasta: soloFecha(sumarDias(anterior.hasta, -1)),
});
