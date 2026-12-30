import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { AsociarDto } from './cobro.dto';
import { bloquearPedidos, pedidoPorCobrar, PEDIDOS_VIGENTES, recalcularPedido } from './saldos';

/** Lo que tienen en común un pago y una transferencia al asociarlos. */
interface Cobro {
  monto: number;
  cliente_id: number | null;
  pedido_id: number | null;
  /** Una transferencia rechazada no paga nada. */
  valido: boolean;
}

/**
 * Decide el cliente y el pedido de un cobro y deja al día los saldos.
 *
 *   - Con pedido, el cliente es el del pedido.
 *   - Cambiar solo el cliente suelta un pedido que era de otro.
 */
export async function asociarCobro(
  tx: Prisma.TransactionClient,
  cobro: Cobro,
  dto: AsociarDto,
  guardar: (datos: { cliente_id: number | null; pedido_id: number | null }) => Promise<unknown>,
): Promise<void> {
  if (dto.cliente === undefined && dto.pedido === undefined) {
    throw new BadRequestException({ cliente: ['Elige un cliente o un pedido.'] });
  }
  if (dto.pedido && !cobro.valido) {
    throw new BadRequestException({ pedido: ['Una transferencia rechazada no paga un pedido.'] });
  }

  await bloquearPedidos(tx, [cobro.pedido_id, dto.pedido]);
  let { cliente_id, pedido_id } = cobro;
  if (dto.pedido === null) pedido_id = null;

  if (dto.cliente !== undefined) {
    if (dto.cliente !== null && !(await tx.cliente.count({ where: { id: dto.cliente } }))) {
      throw new BadRequestException({ cliente: ['El cliente no existe.'] });
    }
    if (dto.cliente !== cliente_id) pedido_id = null;
    cliente_id = dto.cliente;
  }

  if (dto.pedido && dto.pedido !== cobro.pedido_id) {
    const pedido = await pedidoPorCobrar(tx, dto.pedido, cobro.monto);
    if (dto.cliente && pedido.cliente_id !== dto.cliente) {
      throw new BadRequestException({ pedido: ['El pedido es de otro cliente.'] });
    }
    pedido_id = pedido.id;
    cliente_id = pedido.cliente_id;
  }

  await guardar({ cliente_id, pedido_id });
  for (const id of new Set([cobro.pedido_id, pedido_id])) {
    if (id !== null) await recalcularPedido(tx, id);
  }
}

export interface Sugerencia {
  pedido: number;
  cliente: number;
  cliente_str: string;
  cliente_rut: string;
  saldo: number;
  fecha: string;
  motivo: string;
}

/**
 * Pedidos sin pagar que podrían ser los de un cobro suelto. Primero los del
 * mismo cliente o RUT, después los que deben justo ese monto. Solo propone: la
 * asociación la confirma una persona.
 */
export async function sugerirPedidos(
  prisma: PrismaService,
  cobro: { cliente_id: number | null; ruts: string[]; nombre: string | null; monto: number; fecha: Date },
): Promise<Sugerencia[]> {
  const saldo = { pagado: { lt: prisma.pedido.fields.total } };
  const palabras = (cobro.nombre ?? '').split(/[\s.]+/).filter((p) => p.length > 3).slice(0, 4);
  const pedidos = await prisma.pedido.findMany({
    where: {
      estado: { in: [...PEDIDOS_VIGENTES] },
      ...saldo,
      OR: [
        ...(cobro.cliente_id ? [{ cliente_id: cobro.cliente_id }] : []),
        ...(cobro.ruts.length ? [{ cliente: { rut: { in: cobro.ruts } } }] : []),
        ...(palabras.length >= 2
          ? [{ cliente: { AND: palabras.map((p) => ({ nombre: { contains: p, mode: 'insensitive' as const } })) } }]
          : []),
        { total: cobro.monto, pagado: 0 },
      ],
    },
    include: { cliente: true },
    orderBy: { id: 'desc' },
    take: 200,
  });

  return pedidos
    .map((p) => {
      const debe = p.total - p.pagado;
      const mismo = p.cliente_id === cobro.cliente_id || cobro.ruts.includes(p.cliente.rut);
      const exacto = debe === cobro.monto;
      const puntos = (mismo ? 4 : 0) + (exacto ? 2 : 0) + (debe >= cobro.monto ? 1 : -10);
      const motivos = [mismo && 'mismo RUT', exacto && 'mismo monto'].filter(Boolean);
      return {
        puntos,
        pedido: p.id,
        cliente: p.cliente_id,
        cliente_str: p.cliente.nombre,
        cliente_rut: p.cliente.rut,
        saldo: debe,
        fecha: p.fecha.toISOString().slice(0, 10),
        motivo: motivos.join(' y ') || 'nombre parecido',
      };
    })
    .filter((s) => s.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos || b.pedido - a.pedido)
    .slice(0, 5)
    .map(({ puntos: _puntos, ...sugerencia }) => sugerencia);
}

/** Estado de un cobro según lo que ya se sabe de él. */
export const estadoDeCobro = (c: { cliente_id: number | null; pedido_id: number | null }) =>
  c.pedido_id ? 'asociado' : c.cliente_id ? 'sin_pedido' : 'sin_cliente';

export const filtroEstadoDeCobro = {
  type: 'computed' as const,
  cast: 'string' as const,
  apply: (valor: unknown) =>
    ({
      asociado: { pedido_id: { not: null } },
      sin_pedido: { pedido_id: null, cliente_id: { not: null } },
      sin_cliente: { pedido_id: null, cliente_id: null },
    })[String(valor)] ?? null,
};

