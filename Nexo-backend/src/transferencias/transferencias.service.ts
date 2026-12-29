import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  clienteIdDeRut,
  fecha,
  FilterEngine,
  ImportTransferenciaDto,
  mapaDeClientesPorRut,
  nombreDelConstraint,
  PaginationParams,
  porClaveNatural,
  RawQuery,
  ResultadoImport,
  texto,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { AsignarClienteDto } from './dto/transferencia.dto';
import { TRANSFERENCIA_FILTERS } from './transferencias.filters';
import {
  serializarTransferencia,
  TRANSFERENCIA_INCLUDE,
} from './transferencias.serializer';
import {
  respuestaEliminar,
  respuestaGenerar,
  simularVoucher,
} from './transferencias.voucher';

/**
 * ============================================================================
 * Transferencias — Fase 8
 * ----------------------------------------------------------------------------
 * Como pagos, es una entidad de conciliación: los datos llegan del banco, no de
 * un formulario. La diferencia es que acá SÍ hay un write desde la pantalla,
 * uno solo: asignar el cliente al que corresponde una transferencia suelta.
 *
 * La ingesta (D10) entra por `POST /api/transferencias/import/` con el formato
 * de `docs/tecnica/formato-ingesta.md`, idempotente por `codigo_transferencia`.
 * ============================================================================
 */
@Injectable()
export class TransferenciasService {
  private readonly engine = new FilterEngine(TRANSFERENCIA_FILTERS);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Listado paginado, `fecha desc` con `id desc` de desempate — misma razón que
   * en pagos: `fecha` no es única, y sin orden total la paginación se
   * desordena entre páginas.
   */
  async listar(
    query: RawQuery,
    { skip, take }: PaginationParams,
  ): Promise<[number, Record<string, unknown>[]]> {
    const { where } = this.engine.build(query);

    const [count, filas] = await this.prisma.$transaction([
      this.prisma.transferencia.count({ where }),
      this.prisma.transferencia.findMany({
        where,
        include: TRANSFERENCIA_INCLUDE,
        orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
    ]);

    return [count, filas.map(serializarTransferencia)];
  }

  /** Mismo `where` que el listado (§3.8). Ver la nota de R7 en `pagos.service.ts`. */
  async todosLosIds(query: RawQuery): Promise<number[]> {
    const { where } = this.engine.build(query);

    const filas = await this.prisma.transferencia.findMany({
      where,
      select: { id: true },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
    });

    return filas.map((fila) => fila.id);
  }

  /**
   * Asigna el cliente de una transferencia. Devuelve **200 con el objeto
   * completo**: el frontend solo mira el status (`if response.status_code !=
   * 200`) y después recarga la tabla, pero devolver el objeto mantiene la misma
   * forma que el resto de los updates del sistema y le da a un consumidor
   * futuro la fila ya reconciliada sin pedirla de nuevo.
   *
   * Es deliberadamente una asignación y no un update general: el único campo
   * escribible es `cliente`. Ver `dto/transferencia.dto.ts`.
   */
  async asignarCliente(
    id: number,
    dto: AsignarClienteDto,
  ): Promise<Record<string, unknown>> {
    await this.existeOFalla(id);

    try {
      const transferencia = await this.prisma.transferencia.update({
        where: { id },
        data: { cliente_id: dto.cliente },
        include: TRANSFERENCIA_INCLUDE,
      });
      return serializarTransferencia(transferencia);
    } catch (error) {
      throw traducirErrorDePrisma(error);
    }
  }

  /**
   * `POST /api/transferencias/import/` — ingesta idempotente (D10).
   *
   * Mismo diseño que `PagosService.importar()`: clave natural
   * (`codigo_transferencia`), una query para resolver todos los RUT del lote,
   * y todo el archivo en una sola transacción.
   *
   * `voucher_generado` **no se toca ni al crear ni al actualizar**: es de
   * `generar_voucher` (`transferencias.voucher.ts`). Si una reimportación lo
   * pisara, el folio de una transferencia ya facturada desaparecería porque
   * alguien volvió a subir el archivo del banco.
   */
  async importar(recibidas: ImportTransferenciaDto[]): Promise<ResultadoImport> {
    const items = porClaveNatural(recibidas, (item) => item.codigo_transferencia);

    const porRut = await mapaDeClientesPorRut(
      (ruts) =>
        this.prisma.cliente.findMany({
          where: { rut: { in: ruts } },
          select: { id: true, rut: true },
        }),
      items.map(rutDelCliente),
    );

    const existentes = await this.prisma.transferencia.findMany({
      where: {
        codigo_transferencia: { in: items.map((item) => item.codigo_transferencia) },
      },
      select: { codigo_transferencia: true, cliente_id: true },
    });
    const clienteActual = new Map(
      existentes.map((fila) => [fila.codigo_transferencia, fila.cliente_id]),
    );

    let sinCliente = 0;

    await this.prisma.$transaction(
      items.map((item) => {
        // Un cliente ya asignado no se toca: reimportar el archivo del banco
        // desharía lo que se corrigió con `asignarCliente()`.
        const cliente_id =
          clienteActual.get(item.codigo_transferencia) ??
          clienteIdDeRut(porRut, rutDelCliente(item));
        if (cliente_id === null) sinCliente += 1;

        const datos = {
          cliente_id,
          fecha: fecha(item.fecha),
          monto: item.monto,
          rut_transferencia: texto(item.rut_transferencia),
          nombre: texto(item.nombre),
          banco_origen: texto(item.banco_origen),
          cuenta_destino: texto(item.cuenta_destino),
          estado: texto(item.estado),
        };

        return this.prisma.transferencia.upsert({
          where: { codigo_transferencia: item.codigo_transferencia },
          create: { codigo_transferencia: item.codigo_transferencia, ...datos },
          update: datos,
        });
      }),
    );

    const actualizados = items.filter((item) =>
      clienteActual.has(item.codigo_transferencia),
    ).length;

    return {
      recibidos: recibidas.length,
      creados: items.length - actualizados,
      actualizados,
      sin_cliente: sinCliente,
    };
  }

  /**
   * `generar_voucher` — folio SIMULADO, ver `transferencias.voucher.ts`.
   *
   * Es idempotente: el folio se deriva del id, así que volver a generarlo sobre
   * una transferencia que ya lo tiene devuelve el mismo número y solo cambia el
   * `message`. Sin eso, un doble click emitiría "dos documentos" con folios
   * distintos para la misma transferencia.
   */
  async generarVoucher(id: number): Promise<Record<string, unknown>> {
    const transferencia = await this.prisma.transferencia.findUnique({
      where: { id },
      select: { id: true, fecha: true, monto: true, voucher_generado: true },
    });

    if (!transferencia) throw new NotFoundException('No encontrado.');

    const voucher = simularVoucher(transferencia);
    const yaExistia = transferencia.voucher_generado === voucher.folio;

    if (!yaExistia) {
      await this.prisma.transferencia.update({
        where: { id },
        data: { voucher_generado: voucher.folio },
      });
    }

    return respuestaGenerar(voucher, yaExistia);
  }

  /**
   * `eliminar_voucher` — borra el folio y nada más.
   *
   * Sobre una transferencia sin voucher no es un error: devuelve 200 con
   * `result: "Sin cambios"`. El botón está en una tabla con selección múltiple
   * y equivocarse de fila es normal; fallar con un 400 obligaría al usuario a
   * adivinar cuál de las filas no tenía folio.
   */
  async eliminarVoucher(id: number): Promise<Record<string, unknown>> {
    const transferencia = await this.prisma.transferencia.findUnique({
      where: { id },
      select: { voucher_generado: true },
    });

    if (!transferencia) throw new NotFoundException('No encontrado.');

    if (transferencia.voucher_generado) {
      await this.prisma.transferencia.update({
        where: { id },
        data: { voucher_generado: null },
      });
    }

    return respuestaEliminar(transferencia.voucher_generado);
  }

  private async existeOFalla(id: number): Promise<void> {
    const existe = await this.prisma.transferencia.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!existe) throw new NotFoundException('No encontrado.');
  }
}

/**
 * Se prueba primero `cliente_rut` y después `rut_transferencia`: el banco
 * informa el RUT de quien transfirió, que en la enorme mayoría de los casos ES
 * el cliente. Aprovecharlo evita dejar para asignación manual filas que se
 * resuelven solas.
 */
function rutDelCliente(item: ImportTransferenciaDto): string | null {
  return texto(item.cliente_rut) ?? texto(item.rut_transferencia);
}

/**
 * Solo puede fallar una FK acá, así que el mapeo es de una sola entrada. Se
 * traduce igual en vez de dejar pasar el P2003: sin esto, elegir un cliente
 * recién borrado por otra sesión daría un 500 en vez del 400 por campo que el
 * diálogo sabe mostrar.
 */
function traducirErrorDePrisma(error: unknown): unknown {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return error;

  if (error.code === 'P2003' && nombreDelConstraint(error.meta).includes('cliente')) {
    return new BadRequestException({
      cliente: ['El cliente indicado no existe.'],
    });
  }

  return error;
}
