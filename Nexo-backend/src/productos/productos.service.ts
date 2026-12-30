import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser, veCostos } from '../auth';
import {
  borrarOExplicar,
  columna,
  FilterMap,
  Listado,
  soloFecha,
  traducirErrorDePrisma,
  vacioANull,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { ProductoWriteDto } from './producto.dto';

const INCLUDE = {
  categoria: true,
  proveedor: { select: { nombre: true } },
  lineas_compra: {
    where: { compra: { estado: { in: ['enviada', 'parcial'] } } },
    select: { cantidad: true, recibido: true, compra: { select: { fecha_esperada: true } } },
  },
} satisfies Prisma.ProductoInclude;

type Fila = Prisma.ProductoGetPayload<{ include: typeof INCLUDE }>;

export const COLUMNAS_PRODUCTOS = [
  columna('Código', 'codigo'),
  columna('Producto', 'nombre'),
  columna('Categoría', 'categoria_str'),
  columna('Marca', 'marca'),
  columna('Unidad', 'unidad'),
  columna('Precio', 'precio'),
  columna('En bodega', 'stock'),
  columna('Reservado', 'reservado'),
  columna('Disponible', 'disponible'),
  columna('Mínimo', 'stock_minimo'),
  columna('Por llegar', 'por_llegar'),
  columna('Proveedor', 'proveedor_str'),
];
export const COLUMNAS_PRODUCTOS_CON_COSTO = [
  ...COLUMNAS_PRODUCTOS,
  columna('Costo promedio', 'costo'),
  columna('Margen %', 'margen'),
];

@Injectable()
export class ProductosService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.producto,
      filtros: filtros(prisma),
      include: INCLUDE,
      orden: [{ nombre: 'asc' }, { id: 'asc' }],
      serializar,
      totales: async (where, usuario): Promise<Record<string, number>> => {
        if (!veCostos(usuario)) return {};
        const filas = await prisma.producto.findMany({ where, select: { stock: true, costo: true } });
        return { al_costo: filas.reduce((suma, p) => suma + p.stock * p.costo, 0) };
      },
    });
  }

  async crear(dto: ProductoWriteDto, usuario: AuthenticatedUser) {
    const id = await this.guardar(async (tx) => {
      const producto = await tx.producto.create({ data: aDatos(dto) });
      await registrarActividad(tx, usuario.id, `creó el producto ${producto.nombre}`, `/productos/${producto.id}`);
      return producto.id;
    });
    return this.listado.uno(id, usuario);
  }

  async actualizar(id: number, dto: ProductoWriteDto, usuario: AuthenticatedUser) {
    await this.listado.uno(id, usuario);
    await this.guardar((tx) => tx.producto.update({ where: { id }, data: aDatos(dto) }));
    return this.listado.uno(id, usuario);
  }

  async eliminar(id: number, usuario: AuthenticatedUser): Promise<void> {
    await this.listado.uno(id, usuario);
    await borrarOExplicar(
      this.prisma.producto.delete({ where: { id } }),
      'No se puede eliminar: el producto tiene movimientos, compras o pedidos. Puedes desactivarlo.',
    );
  }

  private async guardar<T>(operacion: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(operacion);
    } catch (error) {
      throw traducirErrorDePrisma(error);
    }
  }
}

function filtros(prisma: PrismaService): FilterMap {
  const { stock_minimo, reservado } = prisma.producto.fields;
  return {
    search: { type: 'search', fields: ['nombre', 'codigo', 'marca'] },
    categoria: { type: 'relation', path: 'categoria.nombre' },
    marca: { type: 'exact', field: 'marca' },
    proveedor: { type: 'relation', path: 'proveedor.nombre' },
    activo: { type: 'boolean', field: 'activo' },
    // Se mira lo que hay en bodega contra el mínimo, igual que en el Inicio.
    stock: {
      type: 'computed',
      cast: 'string',
      apply: (valor) =>
        ({
          reponer: { activo: true, stock_minimo: { gt: 0 }, stock: { lte: stock_minimo } },
          disponible: { stock: { gt: reservado } },
          agotado: { stock: { lte: reservado } },
        })[String(valor)] ?? null,
    },
  };
}

function serializar(p: Fila, usuario: AuthenticatedUser): Record<string, unknown> {
  const pendientes = p.lineas_compra.filter((l) => l.cantidad > l.recibido);
  const llegadas = pendientes
    .map((l) => l.compra.fecha_esperada)
    .filter((f): f is Date => f !== null)
    .sort((a, b) => a.getTime() - b.getTime());

  return {
    id: p.id,
    codigo: p.codigo,
    nombre: p.nombre,
    marca: p.marca,
    unidad: p.unidad,
    categoria: p.categoria_id,
    categoria_str: p.categoria.nombre,
    proveedor: p.proveedor_id,
    proveedor_str: p.proveedor?.nombre ?? null,
    precio: p.precio,
    ...(veCostos(usuario) && {
      costo: p.costo,
      margen: p.precio > 0 ? Math.round(((p.precio - p.costo) / p.precio) * 100) : null,
    }),
    stock: p.stock,
    reservado: p.reservado,
    disponible: p.stock - p.reservado,
    stock_minimo: p.stock_minimo,
    por_llegar: pendientes.reduce((suma, l) => suma + l.cantidad - l.recibido, 0),
    llega: soloFecha(llegadas[0] ?? null),
    por_reponer: p.activo && p.stock_minimo > 0 && p.stock <= p.stock_minimo,
    activo: p.activo,
  };
}

function aDatos(dto: ProductoWriteDto): Prisma.ProductoUncheckedCreateInput {
  return {
    codigo: dto.codigo.toUpperCase(),
    nombre: dto.nombre,
    categoria_id: dto.categoria,
    proveedor_id: dto.proveedor,
    marca: vacioANull(dto.marca),
    unidad: dto.unidad,
    precio: dto.precio,
    stock_minimo: dto.stock_minimo,
    activo: dto.activo,
  };
}
