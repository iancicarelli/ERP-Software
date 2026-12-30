import { Readable } from 'node:stream';

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoDespacho, Prisma } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser } from '../auth';
import {
  aFecha,
  columna,
  FilterMap,
  horaLocal,
  hoy,
  Listado,
  soloFecha,
  traducirErrorDePrisma,
  vacioANull,
} from '../common';
import { exigirPaso } from '../pedidos/estados';
import { bloquearPedido } from '../pedidos/pedidos.service';
import { descontarPedido } from '../pedidos/salida';
import { PrismaService } from '../prisma/prisma.service';
import { AccionDespachoDto, DespachoCreateDto, DespachoUpdateDto } from './despacho.dto';
import { numeroDeGuia, pdfDeGuias } from './guia';

const NOMBRE = { select: { username: true, nombre: true } };

export const DESPACHO_INCLUDE = {
  repartidor: NOMBRE,
  notas: { include: { usuario: NOMBRE }, orderBy: { id: 'asc' } },
  pedido: {
    include: {
      cliente: true,
      direccion: { include: { sector: { include: { zona: true } } } },
      lineas: { include: { producto: true }, orderBy: { id: 'asc' } },
    },
  },
} satisfies Prisma.DespachoInclude;
export type DespachoCompleto = Prisma.DespachoGetPayload<{ include: typeof DESPACHO_INCLUDE }>;

export const COLUMNAS_DESPACHOS = [
  columna('Guía', 'guia'),
  columna('Pedido', 'pedido'),
  columna('Cliente', 'cliente_str'),
  columna('Teléfono', 'cliente_tel'),
  columna('Dirección', 'direccion_str'),
  columna('Comuna', 'comuna'),
  columna('Zona', 'zona'),
  columna('Repartidor', 'repartidor_str'),
  columna('Vehículo', 'vehiculo'),
  columna('Programado', 'fecha'),
  columna('Hora', 'hora'),
  columna('Unidades', 'unidades'),
  columna('Entregado', 'entregado_en'),
  columna('Recibió', 'recibe'),
  columna('Estado', 'estado'),
];

const EN_CURSO: EstadoDespacho[] = ['programado', 'en_ruta', 'no_entregado'];
export const MAX_GUIAS = 100;

/** Un repartidor ve y toca solo lo suyo. Los demás roles, todo. */
export const alcance = ({ rol, id }: AuthenticatedUser): Record<string, unknown> =>
  rol === 'repartidor' ? { repartidor_id: id, estado: { not: 'anulado' } } : {};

@Injectable()
export class DespachosService {
  readonly listado: Listado<DespachoCompleto>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<DespachoCompleto>({
      modelo: prisma.despacho,
      filtros: FILTROS,
      include: DESPACHO_INCLUDE,
      orden: [{ fecha: 'desc' }, { id: 'desc' }],
      serializar,
    });
  }

  async programar(dto: DespachoCreateDto, usuario: AuthenticatedUser) {
    const id = await this.enTransaccion(async (tx) => {
      const pedido = await bloquearPedido(tx, dto.pedido).catch(() => {
        throw new BadRequestException({ pedido: ['El pedido no existe.'] });
      });
      if (pedido.retiro) {
        throw new BadRequestException({ pedido: ['El pedido se retira en bodega.'] });
      }
      if (pedido.estado !== 'confirmado' && pedido.estado !== 'preparado') {
        throw new BadRequestException({ pedido: ['El pedido no está confirmado ni preparado.'] });
      }
      if (await tx.despacho.count({ where: { pedido_id: pedido.id } })) {
        throw new BadRequestException({ pedido: ['El pedido ya tiene un despacho.'] });
      }
      const despacho = await tx.despacho.create({
        data: { pedido_id: pedido.id, ...(await this.datos(tx, dto)) },
      });
      await registrarActividad(tx, usuario.id, `programó el despacho del pedido ${pedido.id}`, `/despachos/${despacho.id}`);
      return despacho.id;
    });
    return this.listado.uno(id, usuario);
  }

  /** Cambia quién, cuándo o en qué. Uno sin entregar vuelve a quedar programado. */
  async reprogramar(id: number, dto: DespachoUpdateDto, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const despacho = await this.bloquear(tx, id, usuario);
      if (despacho.estado !== 'programado' && despacho.estado !== 'no_entregado') {
        throw new BadRequestException({ detail: 'Este despacho ya no se puede reprogramar.' });
      }
      await tx.despacho.update({
        where: { id },
        data: { ...(await this.datos(tx, dto)), estado: 'programado' },
      });
    });
    return this.listado.uno(id, usuario);
  }

  async accion(id: number, dto: AccionDespachoDto, usuario: AuthenticatedUser) {
    await this.enTransaccion(async (tx) => {
      const despacho = await this.bloquear(tx, id, usuario);
      const pedido = await bloquearPedido(tx, despacho.pedido_id);
      const guia = numeroDeGuia(id);
      const nota = vacioANull(dto.nota);

      if (dto.accion === 'salir') {
        if (despacho.estado !== 'programado') {
          throw new BadRequestException({ detail: 'El despacho no está programado.' });
        }
        // Un segundo intento sale con los mismos productos: ya se descontaron.
        if (pedido.estado !== 'despachado') {
          if (pedido.estado === 'confirmado') {
            throw new BadRequestException({ detail: 'Primero hay que preparar el pedido.' });
          }
          exigirPaso(pedido.estado, 'despachado');
          await descontarPedido(tx, pedido.id, usuario.id, `Despacho ${guia}, pedido ${pedido.id}`);
          await tx.pedido.update({ where: { id: pedido.id }, data: { estado: 'despachado' } });
        }
        await tx.despacho.update({ where: { id }, data: { estado: 'en_ruta', salida_en: new Date() } });
        await registrarActividad(tx, usuario.id, `salió con el pedido ${pedido.id}`, `/despachos/${id}`);
      } else {
        if (despacho.estado !== 'en_ruta') {
          throw new BadRequestException({ detail: 'El despacho no está en ruta.' });
        }
        if (dto.accion === 'entregar') {
          const ahora = new Date();
          exigirPaso(pedido.estado, 'entregado');
          await tx.despacho.update({
            where: { id },
            data: { estado: 'entregado', entregado_en: ahora, recibe: vacioANull(dto.recibe) },
          });
          await tx.pedido.update({
            where: { id: pedido.id },
            data: { estado: 'entregado', entregado_en: ahora },
          });
          await registrarActividad(tx, usuario.id, `entregó el pedido ${pedido.id}`, `/despachos/${id}`);
        } else {
          if (!nota) throw new BadRequestException({ nota: ['Cuenta por qué no se pudo entregar.'] });
          await tx.despacho.update({ where: { id }, data: { estado: 'no_entregado' } });
          await registrarActividad(tx, usuario.id, `no pudo entregar el pedido ${pedido.id}`, `/despachos/${id}`);
        }
      }

      if (nota) {
        await tx.notaDespacho.create({ data: { despacho_id: id, nota, usuario_id: usuario.id } });
      }
    });
    return this.listado.uno(id, usuario);
  }

  async anotar(id: number, nota: string, usuario: AuthenticatedUser) {
    await this.listado.uno(id, usuario, alcance(usuario));
    await this.prisma.notaDespacho.create({ data: { despacho_id: id, nota, usuario_id: usuario.id } });
    return this.listado.uno(id, usuario);
  }

  async guias(ids: number[], usuario: AuthenticatedUser): Promise<Readable> {
    if (ids.length > MAX_GUIAS) {
      throw new BadRequestException({ selected_ids: [`Máximo ${MAX_GUIAS} guías por archivo.`] });
    }
    const despachos = await this.prisma.despacho.findMany({
      where: { AND: [{ id: { in: ids } }, alcance(usuario)] },
      include: DESPACHO_INCLUDE,
      orderBy: { id: 'desc' },
    });
    if (despachos.length === 0) throw new NotFoundException('No encontrado.');
    return pdfDeGuias(despachos);
  }

  private async datos(tx: Prisma.TransactionClient, dto: DespachoUpdateDto) {
    const repartidor = await tx.usuario.findUnique({ where: { id: dto.repartidor } });
    if (repartidor?.rol !== 'repartidor' || !repartidor.is_active) {
      throw new BadRequestException({ repartidor: ['Elige un repartidor activo.'] });
    }
    return {
      repartidor_id: repartidor.id,
      vehiculo: vacioANull(dto.vehiculo) ?? repartidor.vehiculo,
      fecha: aFecha(dto.fecha)!,
      hora: vacioANull(dto.hora),
    };
  }

  /** Siempre primero el pedido y después el despacho, igual que al anular. */
  private async bloquear(tx: Prisma.TransactionClient, id: number, usuario: AuthenticatedUser) {
    const where = { AND: [{ id }, alcance(usuario)] };
    const previo = await tx.despacho.findFirst({ where });
    if (!previo) throw new NotFoundException('No encontrado.');
    await bloquearPedido(tx, previo.pedido_id);
    await tx.$queryRaw`SELECT id FROM despachos WHERE id = ${id} FOR UPDATE`;
    // Otra vez con el alcance: mientras esperaba, pudo pasar a otro repartidor.
    const despacho = await tx.despacho.findFirst({ where });
    if (!despacho) throw new NotFoundException('No encontrado.');
    return despacho;
  }

  private async enTransaccion<T>(operacion: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(operacion);
    } catch (error) {
      throw traducirErrorDePrisma(error);
    }
  }
}

const FILTROS: FilterMap = {
  search: {
    type: 'computed',
    cast: 'string',
    apply: (valor) => {
      const contiene = { contains: String(valor), mode: 'insensitive' };
      const n = Number(String(valor).replace(/^g-?0*/i, ''));
      return {
        OR: [
          { pedido: { cliente: { nombre: contiene } } },
          { pedido: { direccion: { direccion: contiene } } },
          ...(Number.isInteger(n) && n > 0 && n < 2 ** 31 ? [{ id: n }, { pedido_id: n }] : []),
        ],
      };
    },
  },
  estado: { type: 'exact', field: 'estado', valores: Object.values(EstadoDespacho) },
  repartidor: { type: 'exact', field: 'repartidor_id', cast: 'int' },
  zona: { type: 'relation', path: 'pedido.direccion.sector.zona.zona' },
  fecha: { type: 'daterange', field: 'fecha' },
  /** Lo de hoy más lo que quedó atrasado. */
  para_hoy: {
    type: 'computed',
    cast: 'boolean',
    apply: (v) =>
      v
        ? {
            OR: [
              { estado: { in: EN_CURSO }, fecha: { lte: hoy() } },
              { estado: 'entregado', fecha: hoy() },
            ],
          }
        : { fecha: { gt: hoy() } },
  },
};

function serializar(d: DespachoCompleto): Record<string, unknown> {
  const { pedido } = d;
  return {
    id: d.id,
    guia: numeroDeGuia(d.id),
    pedido: d.pedido_id,
    pedido_estado: pedido.estado,
    pedido_notas: pedido.notas,
    cliente_str: pedido.cliente.nombre,
    cliente_tel: pedido.cliente.tel,
    contacto: pedido.cliente.contacto,
    direccion_str: pedido.direccion?.direccion ?? null,
    coordenadas: pedido.direccion?.coordenadas ?? null,
    comuna: pedido.direccion?.sector?.sector ?? null,
    zona: pedido.direccion?.sector?.zona.zona ?? null,
    repartidor: d.repartidor_id,
    repartidor_str: d.repartidor?.nombre || d.repartidor?.username || null,
    vehiculo: d.vehiculo,
    fecha: soloFecha(d.fecha),
    hora: d.hora,
    estado: d.estado,
    atrasado: EN_CURSO.includes(d.estado) && d.fecha < hoy(),
    salida_en: horaLocal(d.salida_en),
    entregado_en: horaLocal(d.entregado_en),
    recibe: d.recibe,
    unidades: pedido.lineas.reduce((s, l) => s + l.cantidad, 0),
    lineas: pedido.lineas.map((l) => ({
      producto_str: l.producto.nombre,
      codigo: l.producto.codigo,
      unidad: l.producto.unidad,
      cantidad: l.cantidad,
    })),
    notas: d.notas.map((n) => ({
      id: n.id,
      nota: n.nota,
      fecha: horaLocal(n.fecha),
      usuario: n.usuario?.nombre || n.usuario?.username || '',
    })),
  };
}
