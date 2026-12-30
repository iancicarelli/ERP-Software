import { Prisma } from '@prisma/client';

import { horaLocal, Listado } from '../common';
import { PrismaService } from '../prisma/prisma.service';

const INCLUDE = {
  usuario: { select: { username: true, nombre: true } },
  compra: { include: { proveedor: { select: { nombre: true, rut: true } } } },
  lineas: { include: { linea_compra: { include: { producto: { select: { nombre: true } } } } } },
} satisfies Prisma.RecepcionInclude;
type Fila = Prisma.RecepcionGetPayload<{ include: typeof INCLUDE }>;

export const listadoDeRecepciones = (prisma: PrismaService) =>
  new Listado<Fila>({
    modelo: prisma.recepcion,
    filtros: {
      search: { type: 'search', fields: ['documento', 'compra.proveedor.nombre'] },
      proveedor: { type: 'relation', path: 'compra.proveedor.nombre' },
      fecha: { type: 'daterange', field: 'fecha', instante: true },
    },
    include: INCLUDE,
    orden: [{ id: 'desc' }],
    serializar: (r) => ({
      id: r.id,
      fecha: horaLocal(r.fecha),
      compra: r.compra_id,
      proveedor_str: r.compra.proveedor.nombre,
      proveedor_rut: r.compra.proveedor.rut,
      documento: r.documento,
      notas: r.notas,
      usuario: r.usuario?.nombre || r.usuario?.username || '',
      unidades: r.lineas.reduce((s, l) => s + l.cantidad, 0),
      productos: r.lineas.map((l) => `${l.linea_compra.producto.nombre} (${l.cantidad})`),
    }),
  });
