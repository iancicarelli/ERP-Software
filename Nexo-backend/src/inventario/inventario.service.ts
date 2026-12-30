import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, TipoMovimiento } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser } from '../auth';
import { columna, FilterMap, horaLocal, Listado } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { AjusteDto } from './ajuste.dto';
import { bloquearProductos, moverStock } from './stock';

const INCLUDE = {
  producto: { include: { categoria: true } },
  usuario: { select: { username: true, nombre: true } },
} satisfies Prisma.MovimientoStockInclude;

type Fila = Prisma.MovimientoStockGetPayload<{ include: typeof INCLUDE }>;

const FILTROS: FilterMap = {
  search: { type: 'search', fields: ['producto.nombre', 'producto.codigo', 'motivo'] },
  tipo: { type: 'exact', field: 'tipo', valores: Object.values(TipoMovimiento) },
  producto: { type: 'exact', field: 'producto_id', cast: 'int' },
  categoria: { type: 'relation', path: 'producto.categoria.nombre' },
  fecha: { type: 'daterange', field: 'fecha', instante: true },
};

export const COLUMNAS_MOVIMIENTOS = [
  columna('Fecha', 'fecha'),
  columna('Código', 'codigo'),
  columna('Producto', 'producto_str'),
  columna('Tipo', 'tipo'),
  columna('Cantidad', 'cantidad'),
  columna('Stock resultante', 'stock_resultante'),
  columna('Motivo', 'motivo'),
  columna('Usuario', 'usuario'),
];

@Injectable()
export class InventarioService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.movimientoStock,
      filtros: FILTROS,
      include: INCLUDE,
      orden: [{ fecha: 'desc' }, { id: 'desc' }],
      serializar: (m) => ({
        id: m.id,
        fecha: horaLocal(m.fecha),
        producto: m.producto_id,
        producto_str: m.producto.nombre,
        codigo: m.producto.codigo,
        categoria: m.producto.categoria.nombre,
        tipo: m.tipo,
        cantidad: m.cantidad,
        stock_resultante: m.stock_resultante,
        motivo: m.motivo,
        usuario: m.usuario?.nombre || m.usuario?.username || '',
        compra: m.compra_id,
        pedido: m.pedido_id,
      }),
    });
  }

  /** Corrige el stock a mano: conteo, merma, pérdida. Exige un motivo. */
  async ajustar(dto: AjusteDto, usuario: AuthenticatedUser): Promise<Record<string, unknown>> {
    if (dto.cantidad === 0) {
      throw new BadRequestException({ cantidad: ['Debe ser distinta de cero.'] });
    }

    return this.prisma.$transaction(async (tx) => {
      const producto = (await bloquearProductos(tx, [dto.producto])).get(dto.producto);
      if (!producto) throw new BadRequestException({ producto: ['El producto no existe.'] });

      await moverStock(tx, producto, dto.cantidad, {
        tipo: 'ajuste',
        motivo: dto.motivo,
        usuario_id: usuario.id,
      });
      await registrarActividad(
        tx,
        usuario.id,
        `ajustó ${dto.cantidad > 0 ? '+' : ''}${dto.cantidad} de ${producto.nombre}`,
        `/productos/${producto.id}`,
      );
      return { producto: producto.id, stock: producto.stock };
    });
  }
}
