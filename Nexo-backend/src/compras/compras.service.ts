import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoCompra, Prisma } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser, veCostos } from '../auth';
import {
  aFecha,
  columna,
  FilterMap,
  horaLocal,
  hoy,
  Listado,
  soloFecha,
  sumarDias,
  traducirErrorDePrisma,
  vacioANull,
} from '../common';
import { totalValido } from '../finanzas/saldos';
import { bloquearProductos, costoPromedio, moverStock } from '../inventario/stock';
import { PrismaService } from '../prisma/prisma.service';
import { CompraWriteDto, RecepcionDto } from './compra.dto';

const NOMBRE = { select: { username: true, nombre: true } };

const INCLUDE = {
  proveedor: true,
  solicitada_por: NOMBRE,
  enviada_por: NOMBRE,
  lineas: { include: { producto: true }, orderBy: { id: 'asc' } },
  recepciones: {
    include: { usuario: NOMBRE, lineas: { include: { linea_compra: { include: { producto: true } } } } },
    orderBy: { id: 'desc' },
  },
  pagos: { include: { usuario: NOMBRE }, orderBy: { id: 'desc' } },
} satisfies Prisma.CompraInclude;

type Fila = Prisma.CompraGetPayload<{ include: typeof INCLUDE }>;

export const COLUMNAS_COMPRAS = [
  columna('Compra', 'id'),
  columna('Fecha', 'fecha'),
  columna('Proveedor', 'proveedor_str'),
  columna('RUT', 'proveedor_rut'),
  columna('Pidió', 'solicitada_por'),
  columna('Envió', 'enviada_por'),
  columna('Llegada', 'fecha_esperada'),
  columna('Unidades', 'unidades'),
  columna('Recibido', 'recibido'),
  columna('Total', 'total'),
  columna('Pagado', 'pagado'),
  columna('Estado', 'estado'),
];

const RECIBIBLES: EstadoCompra[] = ['enviada', 'parcial'];

@Injectable()
export class ComprasService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.compra,
      filtros: filtros(prisma),
      include: INCLUDE,
      orden: [{ id: 'desc' }],
      serializar,
      totales: async (where, usuario): Promise<Record<string, number>> => {
        if (!veCostos(usuario)) return {};
        const { _sum } = await prisma.compra.aggregate({ where, _sum: { total: true, pagado: true } });
        return { total: _sum.total ?? 0, pagado: _sum.pagado ?? 0 };
      },
    });
  }

  async crear(dto: CompraWriteDto, usuario: AuthenticatedUser) {
    const id = await this.enTransaccion(async (tx) => {
      await proveedorActivo(tx, dto.proveedor);
      const { lineas, total } = await this.lineas(tx, dto, usuario);
      const compra = await tx.compra.create({
        data: {
          proveedor_id: dto.proveedor,
          fecha: hoy(),
          fecha_esperada: aFecha(dto.fecha_esperada),
          notas: vacioANull(dto.notas),
          solicitada_por_id: usuario.id,
          total,
          lineas: { create: lineas },
        },
      });
      await registrarActividad(tx, usuario.id, `preparó la compra ${compra.id}`, `/compras/${compra.id}`);
      return compra.id;
    });
    return this.listado.uno(id, usuario);
  }

  async actualizar(id: number, dto: CompraWriteDto, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const compra = await this.bloquear(tx, id);
      if (compra.estado !== 'borrador') {
        throw new BadRequestException({ detail: 'Solo se puede editar una compra en borrador.' });
      }
      await proveedorActivo(tx, dto.proveedor);
      const { lineas, total } = await this.lineas(tx, dto, usuario, id);
      await tx.lineaCompra.deleteMany({ where: { compra_id: id } });
      await tx.compra.update({
        where: { id },
        data: {
          proveedor_id: dto.proveedor,
          fecha_esperada: aFecha(dto.fecha_esperada),
          notas: vacioANull(dto.notas),
          total,
          lineas: { create: lineas },
        },
      });
    });
    return this.listado.uno(id, usuario);
  }

  /** El stock no cambia al enviar: sube cuando la mercadería llega. */
  async enviar(id: number, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const compra = await this.bloquear(tx, id);
      if (compra.estado !== 'borrador') {
        throw new BadRequestException({ detail: 'Esta compra ya se envió o está anulada.' });
      }
      const { condicion_pago } = await proveedorActivo(tx, compra.proveedor_id);
      const lineas = await tx.lineaCompra.findMany({
        where: { compra_id: id },
        include: { producto: true },
        orderBy: { id: 'asc' },
      });
      productosActivos(lineas.map((l) => l.producto));
      const sinCosto = lineas.filter((l) => l.costo === 0);
      if (sinCosto.length > 0) {
        throw new BadRequestException({
          detail: `Falta el costo de ${sinCosto.map((l) => l.producto.nombre).join(', ')}. Complétalo antes de enviar.`,
        });
      }
      const dia = hoy();
      await tx.compra.update({
        where: { id },
        data: {
          estado: 'enviada',
          fecha: dia,
          vencimiento: sumarDias(dia, condicion_pago),
          enviada_por_id: usuario.id,
          enviada_en: new Date(),
        },
      });
      await registrarActividad(tx, usuario.id, `envió la compra ${id}`, `/compras/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  async anular(id: number, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const compra = await this.bloquear(tx, id);
      if (compra.estado !== 'borrador' && compra.estado !== 'enviada') {
        throw new BadRequestException({
          detail: 'No se puede anular una compra que ya recibió productos o ya está anulada.',
        });
      }
      if (compra.pagado > 0) {
        throw new BadRequestException({ detail: 'La compra tiene pagos. Elimínalos antes de anularla.' });
      }
      await tx.compra.update({ where: { id }, data: { estado: 'anulada' } });
      await registrarActividad(tx, usuario.id, `anuló la compra ${id}`, `/compras/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  /** Suma al stock solo lo que llegó y recalcula el costo promedio. */
  async recibir(id: number, dto: RecepcionDto, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const compra = await this.bloquear(tx, id);
      if (!RECIBIBLES.includes(compra.estado)) {
        throw new BadRequestException({ detail: 'Solo se recibe una compra enviada.' });
      }

      const lineas = new Map(
        (await tx.lineaCompra.findMany({ where: { compra_id: id }, include: { producto: true } })).map(
          (linea) => [linea.id, linea],
        ),
      );
      const llegadas = unicas(dto.lineas, (l) => l.linea, 'La línea está repetida.');
      for (const { linea, cantidad } of llegadas) {
        const pedida = lineas.get(linea);
        if (!pedida) throw new BadRequestException({ lineas: ['La línea no es de esta compra.'] });
        const falta = pedida.cantidad - pedida.recibido;
        if (cantidad > falta) {
          throw new BadRequestException({
            lineas: [`${pedida.producto.nombre}: faltan ${falta} y se indicaron ${cantidad}.`],
          });
        }
      }

      const productos = await bloquearProductos(
        tx,
        llegadas.map(({ linea }) => lineas.get(linea)!.producto_id),
      );
      for (const { linea, cantidad } of llegadas) {
        const pedida = lineas.get(linea)!;
        const producto = productos.get(pedida.producto_id)!;
        await moverStock(
          tx,
          producto,
          cantidad,
          { tipo: 'entrada', motivo: `Recepción de la compra ${id}`, usuario_id: usuario.id, compra_id: id },
          { costo: costoPromedio(producto.stock, producto.costo, cantidad, pedida.costo) },
        );
        await tx.lineaCompra.update({ where: { id: linea }, data: { recibido: { increment: cantidad } } });
        pedida.recibido += cantidad;
      }

      const completa = [...lineas.values()].every((l) => l.recibido >= l.cantidad);
      await tx.compra.update({ where: { id }, data: { estado: completa ? 'recibida' : 'parcial' } });
      await tx.recepcion.create({
        data: {
          compra_id: id,
          usuario_id: usuario.id,
          documento: vacioANull(dto.documento),
          notas: vacioANull(dto.notas),
          lineas: { create: llegadas.map((l) => ({ linea_compra_id: l.linea, cantidad: l.cantidad })) },
        },
      });
      const unidades = llegadas.reduce((suma, l) => suma + l.cantidad, 0);
      await registrarActividad(tx, usuario.id, `recibió ${unidades} unidades de la compra ${id}`, `/compras/${id}`);
    });
    return this.listado.uno(id, usuario);
  }

  async eliminar(id: number): Promise<void> {
    await this.enTransaccion(async (tx) => {
      const compra = await this.bloquear(tx, id);
      if (compra.estado !== 'borrador') {
        throw new BadRequestException({ detail: 'Solo se elimina un borrador. Una compra enviada se anula.' });
      }
      await tx.compra.delete({ where: { id } });
    });
  }

  private async lineas(
    tx: Prisma.TransactionClient,
    dto: CompraWriteDto,
    usuario: AuthenticatedUser,
    compraId?: number,
  ) {
    const pedidas = unicas(dto.lineas, (l) => l.producto, 'El producto está repetido.');
    const productos = new Map(
      (await tx.producto.findMany({ where: { id: { in: pedidas.map((l) => l.producto) } } })).map(
        (p) => [p.id, p],
      ),
    );
    // Quien no ve costos tampoco los cambia: al editar se conserva el que ya tenía la línea.
    const previos = new Map(
      compraId
        ? (await tx.lineaCompra.findMany({ where: { compra_id: compraId } })).map((l) => [l.producto_id, l.costo])
        : [],
    );
    const lineas = pedidas.map(({ producto, cantidad, costo }) => {
      const actual = productos.get(producto);
      if (!actual) throw new BadRequestException({ lineas: ['Uno de los productos no existe.'] });
      productosActivos([actual]);
      if (veCostos(usuario) && costo === 0) {
        throw new BadRequestException({ lineas: [`${actual.nombre}: el costo debe ser mayor que cero.`] });
      }
      // Un 0 es un costo que falta, no uno conocido.
      const conocido = previos.get(producto) || actual.costo;
      return {
        producto_id: producto,
        cantidad,
        costo: veCostos(usuario) ? (costo ?? conocido) : conocido,
      };
    });
    return { lineas, total: totalValido(lineas.map((l) => l.cantidad * l.costo)) };
  }

  private async bloquear(tx: Prisma.TransactionClient, id: number) {
    await tx.$queryRaw`SELECT id FROM compras WHERE id = ${id} FOR UPDATE`;
    const compra = await tx.compra.findUnique({ where: { id } });
    if (!compra) throw new NotFoundException('No encontrado.');
    return compra;
  }

  private async enTransaccion<T>(operacion: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(operacion);
    } catch (error) {
      throw traducirErrorDePrisma(error);
    }
  }
}

/** Los que ya no se compran ni se venden, por su nombre. */
export function productosActivos(productos: { nombre: string; activo: boolean }[]): void {
  const fuera = productos.filter((p) => !p.activo).map((p) => `${p.nombre} está desactivado.`);
  if (fuera.length > 0) throw new BadRequestException({ lineas: fuera });
}

/** A un proveedor desactivado no se le compra. Lo ya enviado sigue su curso. */
async function proveedorActivo(tx: Prisma.TransactionClient, id: number) {
  const proveedor = await tx.proveedor.findUnique({ where: { id } });
  if (!proveedor) throw new BadRequestException({ proveedor: ['El proveedor no existe.'] });
  if (!proveedor.activo) throw new BadRequestException({ proveedor: [`${proveedor.nombre} está desactivado.`] });
  return proveedor;
}

export function unicas<T>(lineas: T[], clave: (l: T) => number, mensaje: string): T[] {
  if (new Set(lineas.map(clave)).size !== lineas.length) {
    throw new BadRequestException({ lineas: [mensaje] });
  }
  return lineas;
}

function filtros(prisma: PrismaService): FilterMap {
  const { total } = prisma.compra.fields;
  return {
    search: {
      type: 'computed',
      cast: 'string',
      apply: (valor) => {
        const contiene = { contains: String(valor), mode: 'insensitive' };
        const id = Number(valor);
        return {
          OR: [
            { proveedor: { nombre: contiene } },
            { lineas: { some: { producto: { nombre: contiene } } } },
            ...(Number.isInteger(id) && id > 0 && id < 2 ** 31 ? [{ id }] : []),
          ],
        };
      },
    },
    estado: { type: 'exact', field: 'estado', valores: Object.values(EstadoCompra) },
    proveedor: { type: 'relation', path: 'proveedor.nombre' },
    proveedor_id: { type: 'exact', field: 'proveedor_id', cast: 'int' },
    fecha: { type: 'daterange', field: 'fecha' },
    fecha_esperada: { type: 'daterange', field: 'fecha_esperada' },
    por_recibir: {
      type: 'computed',
      cast: 'boolean',
      apply: (v) => (v ? { estado: { in: RECIBIBLES } } : { estado: { notIn: RECIBIBLES } }),
    },
    por_pagar: {
      type: 'computed',
      cast: 'boolean',
      apply: (v) =>
        v
          ? { estado: { in: ['enviada', 'parcial', 'recibida'] }, pagado: { lt: total } }
          : { pagado: { gte: total } },
    },
  };
}

const nombre = (u: { username: string; nombre: string | null } | null) => u?.nombre || u?.username || null;

function serializar(c: Fila, usuario: AuthenticatedUser): Record<string, unknown> {
  const costos = veCostos(usuario);
  const saldo = Math.max(0, c.total - c.pagado);
  const dia = hoy();
  const unidades = c.lineas.reduce((s, l) => s + l.cantidad, 0);
  const recibido = c.lineas.reduce((s, l) => s + l.recibido, 0);

  return {
    id: c.id,
    proveedor: c.proveedor_id,
    proveedor_str: c.proveedor.nombre,
    proveedor_rut: c.proveedor.rut,
    estado: c.estado,
    fecha: soloFecha(c.fecha),
    fecha_esperada: soloFecha(c.fecha_esperada),
    atrasada: RECIBIBLES.includes(c.estado) && c.fecha_esperada !== null && c.fecha_esperada < dia,
    notas: c.notas,
    solicitada_por: nombre(c.solicitada_por),
    enviada_por: nombre(c.enviada_por),
    unidades,
    recibido,
    // Solo los nombres: también lo ve bodega, que no conoce los montos.
    sin_costo: c.lineas.filter((l) => l.costo === 0).map((l) => l.producto.nombre),
    ...(costos && {
      total: c.total,
      pagado: c.pagado,
      saldo,
      vencimiento: soloFecha(c.vencimiento),
      pago: estadoDePago(c.total, c.pagado, c.vencimiento, dia),
      pagos: c.pagos.map((p) => ({
        id: p.id,
        fecha: soloFecha(p.fecha),
        monto: p.monto,
        medio: p.medio,
        referencia: p.referencia,
        usuario: nombre(p.usuario),
      })),
    }),
    lineas: c.lineas.map((l) => ({
      id: l.id,
      producto: l.producto_id,
      producto_str: l.producto.nombre,
      codigo: l.producto.codigo,
      unidad: l.producto.unidad,
      cantidad: l.cantidad,
      recibido: l.recibido,
      ...(costos && { costo: l.costo, subtotal: l.costo * l.cantidad }),
    })),
    recepciones: c.recepciones.map((r) => ({
      id: r.id,
      fecha: horaLocal(r.fecha),
      documento: r.documento,
      notas: r.notas,
      usuario: nombre(r.usuario),
      unidades: r.lineas.reduce((s, l) => s + l.cantidad, 0),
      lineas: r.lineas.map((l) => ({ producto_str: l.linea_compra.producto.nombre, cantidad: l.cantidad })),
    })),
  };
}

/** El pago va aparte del estado: algo puede estar entregado y sin pagar. */
export function estadoDePago(
  total: number,
  pagado: number,
  vencimiento: Date | null,
  dia: Date,
): 'pagado' | 'vencido' | 'parcial' | 'pendiente' {
  if (pagado >= total) return 'pagado';
  if (vencimiento && vencimiento < dia) return 'vencido';
  return pagado > 0 ? 'parcial' : 'pendiente';
}
