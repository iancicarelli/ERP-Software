import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuthenticatedUser } from '../auth';
import {
  clienteIdDeRut,
  columna,
  fecha,
  ImportTransferenciaDto,
  Listado,
  mapaDeClientesPorRut,
  porClaveNatural,
  ResultadoImport,
  soloFecha,
  texto,
  variantesDeRut,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { asociarCobro, estadoDeCobro, filtroEstadoDeCobro, sugerirPedidos } from './asociar';
import { AsociarDto } from './cobro.dto';
import { LIMITE_IMPORTACION } from './pagos.service';
import { bloquearPedidos, estadoDelBanco, RECHAZADA, recalcularPedido, TRANSFERENCIA_VALIDA } from './saldos';
import { respuestaEliminar, respuestaGenerar, simularVoucher } from './voucher';

const INCLUDE = {
  cliente: { select: { nombre: true, rut: true } },
  pedido: { select: { total: true, pagado: true } },
} satisfies Prisma.TransferenciaInclude;
type Fila = Prisma.TransferenciaGetPayload<{ include: typeof INCLUDE }>;

export const COLUMNAS_TRANSFERENCIAS = [
  columna('Código', 'codigo'),
  columna('Fecha', 'fecha'),
  columna('Nombre en el banco', 'nombre'),
  columna('RUT en el banco', 'rut'),
  columna('Banco', 'banco'),
  columna('Monto', 'monto'),
  columna('Cliente', 'cliente_str'),
  columna('Pedido', 'pedido'),
  columna('Voucher simulado', 'voucher'),
  columna('Estado del banco', 'estado_banco'),
  columna('Estado', 'estado'),
];

@Injectable()
export class TransferenciasService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.transferencia,
      filtros: {
        search: {
          type: 'search',
          fields: ['nombre', 'codigo_transferencia', 'cliente.nombre'],
          rutFields: ['rut_transferencia', 'cliente.rut'],
        },
        // Igual que el estado de la fila: una rechazada no está en los otros.
        estado: {
          ...filtroEstadoDeCobro,
          apply: (valor) => {
            if (valor === 'rechazada') return { estado: RECHAZADA };
            const estado = filtroEstadoDeCobro.apply(valor);
            return estado && { AND: [estado, TRANSFERENCIA_VALIDA] };
          },
        },
        estado_banco: { type: 'exact', field: 'estado' },
        banco: { type: 'exact', field: 'banco_origen' },
        fecha: { type: 'daterange', field: 'fecha' },
        monto: { type: 'numrange', field: 'monto' },
      },
      include: INCLUDE,
      orden: [{ fecha: 'desc' }, { id: 'desc' }],
      serializar: (t) => ({
        id: t.id,
        codigo: t.codigo_transferencia,
        fecha: soloFecha(t.fecha),
        nombre: t.nombre,
        rut: t.rut_transferencia,
        banco: t.banco_origen,
        cuenta_destino: t.cuenta_destino,
        monto: t.monto,
        cliente: t.cliente_id,
        cliente_str: t.cliente?.nombre ?? null,
        cliente_rut: t.cliente?.rut ?? null,
        pedido: t.pedido_id,
        saldo: t.pedido ? Math.max(0, t.pedido.total - t.pedido.pagado) : null,
        voucher: t.voucher_generado,
        estado_banco: t.estado,
        estado: t.estado === RECHAZADA ? 'rechazada' : estadoDeCobro(t),
      }),
      totales: async (where) => {
        const { _sum } = await prisma.transferencia.aggregate({ where, _sum: { monto: true } });
        return { total: _sum.monto ?? 0 };
      },
    });
  }

  async asociar(id: number, dto: AsociarDto, usuario: AuthenticatedUser) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM transferencias WHERE id = ${id} FOR UPDATE`;
      const transferencia = await tx.transferencia.findUnique({ where: { id } });
      if (!transferencia) throw new NotFoundException('No encontrado.');
      await asociarCobro(
        tx,
        { ...transferencia, valido: transferencia.estado !== RECHAZADA },
        dto,
        (data) => tx.transferencia.update({ where: { id }, data }),
      );
    });
    return this.listado.uno(id, usuario);
  }

  async sugerencias(id: number) {
    const t = await this.prisma.transferencia.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('No encontrado.');
    return sugerirPedidos(this.prisma, {
      cliente_id: t.cliente_id,
      ruts: t.rut_transferencia ? variantesDeRut(t.rut_transferencia) : [],
      nombre: t.nombre,
      monto: t.monto,
      fecha: t.fecha,
    });
  }

  /** Idempotente por `codigo_transferencia`. Mismas reglas que los pagos. */
  async importar(recibidas: ImportTransferenciaDto[]): Promise<ResultadoImport> {
    const items = porClaveNatural(recibidas, (item) => item.codigo_transferencia);
    const rutDe = (item: ImportTransferenciaDto) => texto(item.cliente_rut) ?? texto(item.rut_transferencia);

    return this.prisma.$transaction(async (tx) => {
      const porRut = await mapaDeClientesPorRut(
        (ruts) => tx.cliente.findMany({ where: { rut: { in: ruts } }, select: { id: true, rut: true } }),
        items.map(rutDe),
      );
      // Bloqueadas antes de leerlas: a la vez, alguien puede estar asociándolas.
      const codigos = items.map((i) => i.codigo_transferencia);
      await tx.$queryRaw`SELECT id FROM transferencias WHERE codigo_transferencia = ANY(${codigos}) ORDER BY id FOR UPDATE`;
      const previas = new Map(
        (
          await tx.transferencia.findMany({
            where: { codigo_transferencia: { in: codigos } },
          })
        ).map((fila) => [fila.codigo_transferencia, fila]),
      );

      let sin_cliente = 0;
      let actualizados = 0;
      const pedidos = new Set<number>();
      for (const item of items) {
        const { codigo_transferencia } = item;
        const previa = previas.get(codigo_transferencia);
        const cliente_id = previa?.cliente_id ?? clienteIdDeRut(porRut, rutDe(item));
        if (cliente_id === null) sin_cliente += 1;
        if (previa) actualizados += 1;
        // Puede haber cambiado el monto o haberse rechazado: el saldo se vuelve a sumar.
        if (previa?.pedido_id) pedidos.add(previa.pedido_id);

        const datos = {
          cliente_id,
          fecha: fecha(item.fecha),
          monto: item.monto,
          rut_transferencia: texto(item.rut_transferencia),
          nombre: texto(item.nombre),
          banco_origen: texto(item.banco_origen),
          cuenta_destino: texto(item.cuenta_destino),
          estado: estadoDelBanco(item.estado),
        };
        await tx.transferencia.upsert({
          where: { codigo_transferencia },
          create: { codigo_transferencia, ...datos },
          update: datos,
        });
      }
      await bloquearPedidos(tx, pedidos);
      for (const id of pedidos) await recalcularPedido(tx, id);

      return { recibidos: recibidas.length, creados: items.length - actualizados, actualizados, sin_cliente };
    }, LIMITE_IMPORTACION);
  }

  async generarVoucher(id: number) {
    const transferencia = await this.prisma.transferencia.findUnique({ where: { id } });
    if (!transferencia) throw new NotFoundException('No encontrado.');
    if (transferencia.estado === RECHAZADA) {
      throw new BadRequestException({ detail: 'El banco rechazó esta transferencia: no lleva voucher.' });
    }
    const voucher = simularVoucher(transferencia);
    const yaExistia = transferencia.voucher_generado === voucher.folio;
    if (!yaExistia) {
      await this.prisma.transferencia.update({ where: { id }, data: { voucher_generado: voucher.folio } });
    }
    return respuestaGenerar(voucher, yaExistia);
  }

  async eliminarVoucher(id: number) {
    const transferencia = await this.prisma.transferencia.findUnique({ where: { id } });
    if (!transferencia) throw new NotFoundException('No encontrado.');
    await this.prisma.transferencia.update({ where: { id }, data: { voucher_generado: null } });
    return respuestaEliminar(transferencia.voucher_generado);
  }
}
