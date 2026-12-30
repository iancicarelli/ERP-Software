import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser } from '../auth';
import {
  borrarOExplicar,
  columna,
  digitoVerificadorCorrecto,
  hoy,
  Listado,
  soloFecha,
  traducirErrorDePrisma,
  vacioANull,
} from '../common';
import { PEDIDOS_VIGENTES } from '../finanzas/saldos';
import { exigirVendedor } from '../pedidos/pedidos.service';
import { PrismaService } from '../prisma/prisma.service';
import { filtrosDeClientes } from './clientes.filters';
import { ClienteWriteDto } from './dto/cliente.dto';

const INCLUDE = {
  vendedor: { select: { username: true, nombre: true } },
  direcciones: {
    include: { sector: true },
    orderBy: [{ principal: 'desc' }, { id: 'asc' }],
  },
} satisfies Prisma.ClienteInclude;
type Fila = Prisma.ClienteGetPayload<{ include: typeof INCLUDE }>;

export const COLUMNAS_CLIENTES = [
  columna('RUT', 'rut'),
  columna('Tipo', 'tipo'),
  columna('Nombre o razón social', 'nombre'),
  columna('Giro', 'giro'),
  columna('Contacto', 'contacto'),
  columna('Correo', 'email'),
  columna('Teléfono', 'tel'),
  columna('Comuna', 'comuna'),
  columna('Vendedor', 'vendedor_str'),
  columna('Pedidos', 'pedidos'),
  columna('Comprado en el año', 'comprado'),
  columna('Último pedido', 'ultimo_pedido'),
  columna('Deuda', 'deuda'),
  columna('Deuda vencida', 'vencida'),
  columna('Días para pagar', 'condicion_pago'),
];

interface Resumen {
  cliente_id: number;
  pedidos: number;
  comprado: number;
  ultimo: Date | null;
  ultimo_id: number | null;
  deuda: number;
  vencida: number;
}

@Injectable()
export class ClientesService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.cliente,
      filtros: filtrosDeClientes(prisma),
      include: INCLUDE,
      orden: [{ nombre: 'asc' }, { id: 'asc' }],
      serializar: (c) => ({
        id: c.id,
        rut: c.rut,
        rut_correcto: digitoVerificadorCorrecto(c.rut),
        tipo: c.tipo,
        nombre: c.nombre,
        giro: c.giro,
        contacto: c.contacto,
        email: c.email,
        tel: c.tel,
        condicion_pago: c.condicion_pago,
        vendedor: c.vendedor_id,
        vendedor_str: c.vendedor?.nombre || c.vendedor?.username || null,
        activo: c.activo,
        notas: c.notas,
        fecha_creacion: soloFecha(c.fecha_creacion),
        comuna: c.direcciones[0]?.sector?.sector ?? null,
        direcciones: c.direcciones.length,
      }),
      completar: (filas) => this.conResumen(filas),
      totales: async (where) => {
        const { _sum } = await prisma.pedido.aggregate({
          // Solo lo impago: uno pagado de más no descuenta la deuda de otro.
          where: {
            cliente: where,
            estado: { in: [...PEDIDOS_VIGENTES] },
            pagado: { lt: prisma.pedido.fields.total },
          },
          _sum: { total: true, pagado: true },
        });
        return { por_cobrar: (_sum.total ?? 0) - (_sum.pagado ?? 0) };
      },
    });
  }

  /** Lo que sale de los pedidos: nada de esto se guarda en el cliente. */
  private async conResumen(filas: Record<string, unknown>[]) {
    if (filas.length === 0) return filas;
    const dia = hoy();
    const enero = new Date(Date.UTC(dia.getUTCFullYear(), 0, 1));
    const resumen = await this.prisma.$queryRaw<Resumen[]>`
      SELECT cliente_id,
             count(*)::int AS pedidos,
             coalesce(sum(total) FILTER (WHERE fecha >= ${enero}), 0)::float8 AS comprado,
             max(fecha) AS ultimo,
             max(id) AS ultimo_id,
             sum(greatest(total - pagado, 0))::float8 AS deuda,
             coalesce(sum(greatest(total - pagado, 0)) FILTER (WHERE vencimiento < ${dia}), 0)::float8 AS vencida
      FROM pedidos
      WHERE cliente_id IN (${Prisma.join(filas.map((f) => f.id as number))})
        AND estado NOT IN ('borrador', 'anulado')
      GROUP BY cliente_id`;
    const porCliente = new Map(resumen.map((r) => [r.cliente_id, r]));

    return filas.map((fila) => {
      const r = porCliente.get(fila.id as number);
      return {
        ...fila,
        pedidos: r?.pedidos ?? 0,
        comprado: r?.comprado ?? 0,
        ultimo_pedido: soloFecha(r?.ultimo ?? null),
        ultimo_pedido_id: r?.ultimo_id ?? null,
        deuda: r?.deuda ?? 0,
        vencida: r?.vencida ?? 0,
      };
    });
  }

  async crear(dto: ClienteWriteDto, usuario: AuthenticatedUser) {
    const id = await this.guardar(async (tx) => {
      if (dto.vendedor) await exigirVendedor(tx, dto.vendedor);
      const cliente = await tx.cliente.create({
        data: {
          ...aDatos(dto),
          // Quien lo da de alta queda a cargo, si vende.
          vendedor_id: dto.vendedor ?? (usuario.rol === 'vendedor' ? usuario.id : null),
          fecha_creacion: hoy(),
        },
      });
      await registrarActividad(tx, usuario.id, `creó el cliente ${cliente.nombre}`, `/clientes/${cliente.id}`);
      return cliente.id;
    });
    return this.listado.uno(id, usuario);
  }

  /** Los campos ausentes no se tocan: Prisma ignora `undefined`. */
  async actualizar(id: number, dto: ClienteWriteDto, usuario: AuthenticatedUser) {
    await this.listado.uno(id, usuario);
    await this.guardar(async (tx) => {
      const actual = await tx.cliente.findUniqueOrThrow({ where: { id } });
      // El que ya tenía se conserva, aunque su cuenta se haya desactivado.
      if (dto.vendedor && dto.vendedor !== actual.vendedor_id) await exigirVendedor(tx, dto.vendedor);
      await tx.cliente.update({ where: { id }, data: aDatos(dto) });
    });
    return this.listado.uno(id, usuario);
  }

  /** Borra también sus direcciones. Con pedidos no se puede: se desactiva. */
  async eliminar(id: number, usuario: AuthenticatedUser): Promise<void> {
    await this.listado.uno(id, usuario);
    await borrarOExplicar(
      this.prisma.cliente.delete({ where: { id } }),
      'No se puede eliminar: el cliente tiene pedidos. Puedes desactivarlo.',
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

function aDatos(dto: ClienteWriteDto): Prisma.ClienteUncheckedCreateInput {
  return {
    rut: dto.rut,
    tipo: dto.tipo,
    nombre: dto.nombre,
    giro: vacioANull(dto.giro),
    contacto: vacioANull(dto.contacto),
    email: vacioANull(dto.email),
    tel: vacioANull(dto.tel),
    condicion_pago: dto.condicion_pago ?? undefined,
    vendedor_id: dto.vendedor,
    activo: dto.activo,
    notas: vacioANull(dto.notas),
  };
}
