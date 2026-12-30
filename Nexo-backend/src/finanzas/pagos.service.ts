import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser } from '../auth';
import {
  clienteIdDeRut,
  columna,
  fecha,
  fechaOpcional,
  ImportPagoDto,
  Listado,
  mapaDeClientesPorRut,
  porClaveNatural,
  ResultadoImport,
  soloFecha,
  texto,
  vacioANull,
  variantesDeRut,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { tipoDePago } from '../webpay/transbank';
import { asociarCobro, estadoDeCobro, filtroEstadoDeCobro, sugerirPedidos } from './asociar';
import { AsociarDto, PagoCreateDto } from './cobro.dto';
import { bloquearPedidos, pedidoPorCobrar, recalcularPedido } from './saldos';

const INCLUDE = {
  cliente: { select: { nombre: true, rut: true } },
  pedido: { select: { total: true, pagado: true } },
  webpay: true,
} satisfies Prisma.PagoInclude;
type Fila = Prisma.PagoGetPayload<{ include: typeof INCLUDE }>;

export const TIPO_MANUAL = 'RECIBO';
/** Un archivo grande son miles de filas: el límite de 5 s de Prisma no alcanza. */
export const LIMITE_IMPORTACION = { maxWait: 10_000, timeout: 120_000 };

export const COLUMNAS_PAGOS = [
  columna('Folio', 'folio'),
  columna('Tipo', 'tipo'),
  columna('Fecha', 'fecha'),
  columna('Cliente', 'cliente_str'),
  columna('RUT', 'cliente_rut'),
  columna('Medio', 'medio'),
  columna('Referencia', 'referencia'),
  columna('Pedido', 'pedido'),
  columna('Monto', 'monto'),
  columna('Saldo del pedido', 'saldo'),
  columna('Registró', 'registro'),
  columna('Estado', 'estado'),
];

@Injectable()
export class PagosService {
  readonly listado: Listado<Fila>;

  constructor(private readonly prisma: PrismaService) {
    this.listado = new Listado<Fila>({
      modelo: prisma.pago,
      filtros: {
        search: {
          type: 'search',
          fields: ['folio_number', 'referencia', 'cliente.nombre'],
          rutFields: ['cliente_rut', 'cliente.rut'],
        },
        estado: filtroEstadoDeCobro,
        medio: { type: 'exact', field: 'medio' },
        fecha: { type: 'daterange', field: 'date' },
        monto: { type: 'numrange', field: 'credit' },
        pedido: { type: 'exact', field: 'pedido_id', cast: 'int' },
        cliente_id: { type: 'exact', field: 'cliente_id', cast: 'int' },
      },
      include: INCLUDE,
      orden: [{ date: 'desc' }, { id: 'desc' }],
      serializar: (p) => ({
        id: p.id,
        folio: p.folio_number,
        tipo: p.document_type,
        fecha: soloFecha(p.date),
        cliente: p.cliente_id,
        cliente_str: p.cliente?.nombre ?? null,
        cliente_rut: p.cliente?.rut ?? p.cliente_rut,
        medio: p.medio,
        referencia: p.referencia,
        pedido: p.pedido_id,
        monto: p.credit,
        saldo: p.pedido ? Math.max(0, p.pedido.total - p.pedido.pagado) : null,
        registro: p.entry_user,
        manual: p.document_type === TIPO_MANUAL,
        webpay: p.webpay && {
          orden: p.webpay.orden,
          autorizacion: p.webpay.autorizacion,
          tipo: tipoDePago(p.webpay.tipo_pago),
          cuotas: p.webpay.cuotas ?? 0,
          tarjeta: p.webpay.tarjeta,
          estado: p.webpay.estado,
        },
        estado: estadoDeCobro(p),
      }),
      totales: async (where) => {
        const { _sum } = await prisma.pago.aggregate({ where, _sum: { credit: true } });
        return { total: _sum.credit ?? 0 };
      },
    });
  }

  async registrar(dto: PagoCreateDto, usuario: AuthenticatedUser) {
    const id = await this.prisma.$transaction(async (tx) => {
      const pedido = await pedidoPorCobrar(tx, dto.pedido, dto.monto);
      const quien = await tx.usuario.findUnique({ where: { id: usuario.id }, select: { nombre: true } });
      const pago = await tx.pago.create({
        data: {
          pedido_id: pedido.id,
          cliente_id: pedido.cliente_id,
          credit: dto.monto,
          medio: dto.medio,
          referencia: vacioANull(dto.referencia),
          date: fecha(dto.fecha.slice(0, 10)),
          entry_user: quien?.nombre || usuario.username,
          document_type: TIPO_MANUAL,
        },
      });
      await tx.pago.update({
        where: { id: pago.id },
        data: { folio_number: `R-${String(pago.id).padStart(6, '0')}` },
      });
      await recalcularPedido(tx, pedido.id);
      await registrarActividad(tx, usuario.id, `registró un pago del pedido ${pedido.id}`, `/pedidos/${pedido.id}`);
      return pago.id;
    });
    return this.listado.uno(id, usuario);
  }

  async asociar(id: number, dto: AsociarDto, usuario: AuthenticatedUser) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pagos WHERE id = ${id} FOR UPDATE`;
      const pago = await tx.pago.findUnique({ where: { id }, include: { webpay: true } });
      if (!pago) throw new NotFoundException('No encontrado.');
      if (pago.webpay) throw new BadRequestException({ detail: 'Un pago con Webpay no cambia de pedido.' });
      await asociarCobro(tx, { ...pago, monto: pago.credit, valido: true }, dto, (data) =>
        tx.pago.update({ where: { id }, data }),
      );
    });
    return this.listado.uno(id, usuario);
  }

  async sugerencias(id: number) {
    const pago = await this.prisma.pago.findUnique({ where: { id }, include: { cliente: true } });
    if (!pago) throw new NotFoundException('No encontrado.');
    return sugerirPedidos(this.prisma, {
      cliente_id: pago.cliente_id,
      ruts: pago.cliente_rut ? variantesDeRut(pago.cliente_rut) : [],
      nombre: pago.cliente?.nombre ?? null,
      monto: pago.credit,
      fecha: pago.date,
    });
  }

  /** Uno importado no se borra: volvería con la próxima importación. */
  async eliminar(id: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Bloqueado: a la vez, alguien puede estar pasándolo a otro pedido.
      await tx.$queryRaw`SELECT id FROM pagos WHERE id = ${id} FOR UPDATE`;
      const pago = await tx.pago.findUnique({ where: { id }, include: { webpay: true } });
      if (pago?.webpay) throw new BadRequestException({ detail: 'Un pago con Webpay no se elimina: se reembolsa.' });
      if (!pago || pago.document_type !== TIPO_MANUAL) throw new NotFoundException('No encontrado.');
      await tx.pago.delete({ where: { id } });
      if (pago.pedido_id) await recalcularPedido(tx, pago.pedido_id);
    });
  }

  /**
   * Idempotente por (document_type, folio_number): repetir el archivo no
   * duplica. Nunca cambia el cliente ni el pedido de una fila que ya los tiene,
   * porque pudo haberlos puesto una persona.
   */
  async importar(recibidos: ImportPagoDto[]): Promise<ResultadoImport> {
    const items = porClaveNatural(recibidos, clave);

    return this.prisma.$transaction(async (tx) => {
      const porRut = await mapaDeClientesPorRut(
        (ruts) => tx.cliente.findMany({ where: { rut: { in: ruts } }, select: { id: true, rut: true } }),
        items.map((item) => item.cliente_rut),
      );
      // Bloqueados antes de leerlos: a la vez, alguien puede estar asociándolos.
      const folios = items.map((i) => i.folio_number);
      await tx.$queryRaw`SELECT id FROM pagos WHERE folio_number = ANY(${folios}) ORDER BY id FOR UPDATE`;
      const previos = new Map(
        (
          await tx.pago.findMany({
            where: { folio_number: { in: folios } },
            select: { document_type: true, folio_number: true, cliente_id: true, pedido_id: true, credit: true, webpay: true },
          })
        ).map((fila) => [clave(fila), fila]),
      );

      let sin_cliente = 0;
      let actualizados = 0;
      const pedidos = new Set<number>();
      for (const item of items) {
        const previo = previos.get(clave(item));
        if (previo?.webpay) {
          throw new BadRequestException({ detail: `El pago ${item.folio_number} es de Webpay: no se cambia con un archivo.` });
        }
        const cliente_id = previo?.cliente_id ?? clienteIdDeRut(porRut, item.cliente_rut);
        if (cliente_id === null) sin_cliente += 1;
        if (previo) actualizados += 1;
        if (previo?.pedido_id && previo.credit !== item.credit) pedidos.add(previo.pedido_id);

        const { document_type, folio_number } = item;
        const datos = {
          cliente_id,
          cliente_rut: texto(item.cliente_rut),
          date: fecha(item.date),
          credit: item.credit,
          entry_date: fechaOpcional(item.entry_date),
          entry_user: texto(item.entry_user) ?? 'Importación',
          expiration_date: fechaOpcional(item.expiration_date),
          voucher_rut: texto(item.voucher_rut),
          voucher_type: texto(item.voucher_type),
          voucher_number: item.voucher_number ?? null,
          fiscal_year: item.fiscal_year ?? null,
        };
        await tx.pago.upsert({
          where: { document_type_folio_number: { document_type, folio_number } },
          create: { document_type, folio_number, ...datos },
          update: datos,
        });
      }
      await bloquearPedidos(tx, pedidos);
      for (const id of pedidos) await recalcularPedido(tx, id);

      return { recibidos: recibidos.length, creados: items.length - actualizados, actualizados, sin_cliente };
    }, LIMITE_IMPORTACION);
  }
}

const clave = (p: { document_type: string | null; folio_number: string | null }): string =>
  `${p.document_type}\u0000${p.folio_number}`;
