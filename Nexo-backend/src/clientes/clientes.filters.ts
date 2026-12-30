import { TipoCliente } from '@prisma/client';

import { FilterMap, hoy } from '../common';
import { PEDIDOS_VIGENTES } from '../finanzas/saldos';
import { PrismaService } from '../prisma/prisma.service';

export function filtrosDeClientes(prisma: PrismaService): FilterMap {
  const impago = {
    estado: { in: [...PEDIDOS_VIGENTES] },
    pagado: { lt: prisma.pedido.fields.total },
  };

  return {
    search: {
      type: 'search',
      fields: ['nombre', 'contacto', 'email', 'tel'],
      rutFields: ['rut'],
    },
    rut: { type: 'rut', field: 'rut' },
    tipo: { type: 'exact', field: 'tipo', valores: Object.values(TipoCliente) },
    vendedor: { type: 'exact', field: 'vendedor_id', cast: 'int' },
    activo: { type: 'boolean', field: 'activo' },
    fecha_creacion: { type: 'daterange', field: 'fecha_creacion' },
    sector: { type: 'relation', path: 'direcciones[].sector.sector' },
    zona: { type: 'relation', path: 'direcciones[].sector.zona.zona' },
    deuda: {
      type: 'computed',
      cast: 'string',
      apply: (valor) =>
        ({
          con_deuda: { pedidos: { some: impago } },
          vencida: { pedidos: { some: { ...impago, vencimiento: { lt: hoy() } } } },
          al_dia: { pedidos: { none: impago } },
        })[String(valor)] ?? null,
    },
  };
}
