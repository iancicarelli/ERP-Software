import { randomBytes } from 'node:crypto';

import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Pedido, Prisma, TransaccionWebpay } from '@prisma/client';

import { registrarActividad } from '../actividad/actividad';
import { AuthenticatedUser } from '../auth';
import { horaLocal, hoy } from '../common';
import { cobrosEnCurso, PEDIDOS_VIGENTES, recalcularPedido, WEBPAY_EN_CURSO } from '../finanzas/saldos';
import { PrismaService } from '../prisma/prisma.service';
import { ConfiguracionWebpay } from './configuracion';
import { aprobada, devuelta, ErrorTransbank, Resultado, tipoDePago, Transbank } from './transbank';
import type { RetornoDto } from './webpay.controller';

export const TIPO_WEBPAY = 'WEBPAY';

const MINUTO = 60_000;
/** Más que esto y la solicitud que la estaba confirmando ya no existe: se cortó. */
const SOLTADA = 2 * MINUTO;
/**
 * Transbank responde `INITIALIZED` mientras nadie confirme, aunque el banco ya
 * haya aprobado. Pasado este tiempo ya no se confirmó, y Transbank la reversa.
 */
const SIN_CONFIRMAR = 15 * MINUTO;
/** Entre una consulta y otra por la misma transacción: la página pública las provoca. */
const ENTRE_CONSULTAS = 15_000;

/** Códigos, órdenes y tokens. Lo demás no llega a la base. */
const CODIGO = /^[\w-]{1,64}$/;

/** La interfaz tiene un texto propio para este código. */
const SIN_REGISTRO = 'sin-registro';

const hace = (ms: number): Date => new Date(Date.now() - ms);
const vigente = (p: Pedido): boolean => (PEDIDOS_VIGENTES as readonly string[]).includes(p.estado);

/**
 * Pago de un pedido con Webpay Plus.
 *
 *   iniciada → confirmando → aprobada → reembolsando → reembolsada
 *
 * Nunca se llama a Transbank con filas bloqueadas. Por eso `confirmando` se
 * guarda antes de llamar: mientras dure, ese monto cuenta como tomado y el pedido
 * no se puede anular (`cobrosEnCurso` en `finanzas/saldos.ts`). Si algo se corta
 * a la mitad, la fila queda y `revisar()` le pregunta a Transbank cómo terminó.
 */
@Injectable()
export class WebpayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WebpayService.name);
  private reloj?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transbank: Transbank,
    private readonly config: ConfiguracionWebpay,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.activo) return;
    // Sin esperar: que Transbank no responda no puede impedir el arranque.
    void this.revisarPendientes();
    this.reloj = setInterval(() => void this.revisarPendientes(), MINUTO);
    this.reloj.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.reloj);
  }

  // ── Enlace y página pública ─────────────────────────────────────────────

  async enlace(id: number): Promise<{ enlace: string }> {
    this.exigirActivo();
    const pedido = await this.prisma.pedido.findUnique({ where: { id } });
    if (!pedido) throw new NotFoundException('No encontrado.');
    if (!vigente(pedido) || pedido.pagado >= pedido.total) {
      throw new BadRequestException({ detail: 'Solo se paga en línea un pedido confirmado y con saldo.' });
    }
    // Con la condición, dos personas a la vez se llevan el mismo.
    await this.prisma.pedido.updateMany({
      where: { id, codigo_pago: null },
      data: { codigo_pago: randomBytes(24).toString('base64url') },
    });
    const { codigo_pago } = await this.prisma.pedido.findUniqueOrThrow({ where: { id } });
    return { enlace: this.config.enlace(codigo_pago!) };
  }

  /** Lo que ve quien abre el enlace: nada que identifique al cliente. */
  async ver(codigo: string, orden?: string) {
    const { id } = await this.porCodigo(codigo);
    const pendientes = await this.prisma.transaccionWebpay.findMany({
      where: { pedido_id: id, estado: { in: WEBPAY_EN_CURSO } },
    });
    for (const t of pendientes) await this.revisar(t.id);

    const pedido = await this.prisma.pedido.findUniqueOrThrow({
      where: { id },
      include: {
        lineas: { include: { producto: { select: { nombre: true, unidad: true } } }, orderBy: { id: 'asc' } },
        webpay: { where: { OR: [{ estado: { in: WEBPAY_EN_CURSO } }, { orden: orden ?? '' }] } },
      },
    });
    const enCurso = pedido.webpay.some((t) => WEBPAY_EN_CURSO.includes(t.estado));
    const saldo = Math.max(0, pedido.total - pedido.pagado);
    const intento = pedido.webpay.find((t) => t.orden === orden);
    return {
      pedido: id,
      ambiente: this.config.ambiente,
      estado: !vigente(pedido) ? 'no_vigente' : enCurso ? 'comprobando' : saldo > 0 ? 'por_pagar' : 'pagado',
      total: pedido.total,
      saldo: vigente(pedido) ? saldo : 0,
      lineas: pedido.lineas.map((l) => ({
        producto: l.producto.nombre,
        unidad: l.producto.unidad,
        cantidad: l.cantidad,
        subtotal: l.cantidad * l.precio,
      })),
      intento: intento
        ? {
            estado: intento.estado,
            orden: intento.orden,
            monto: intento.monto,
            fecha: horaLocal(intento.pagada_en),
            autorizacion: intento.autorizacion,
            tipo: tipoDePago(intento.tipo_pago),
            cuotas: intento.cuotas ?? 0,
            tarjeta: intento.tarjeta,
          }
        : null,
    };
  }

  /** Crea la transacción por todo lo que falta y dice a dónde mandar al cliente. */
  async iniciar(codigo: string): Promise<{ token: string; url: string }> {
    const pedido = await this.porCodigo(codigo);
    if (!vigente(pedido)) throw new BadRequestException({ detail: 'Este pedido ya no está vigente.' });
    if ((await cobrosEnCurso(this.prisma, pedido.id)) > 0) {
      throw new BadRequestException({ detail: 'Ya hay un pago de este pedido comprobándose. Espera un momento.' });
    }
    const monto = pedido.total - pedido.pagado;
    if (monto <= 0) throw new BadRequestException({ detail: 'Este pedido ya está pagado.' });

    const { id, orden } = await this.prisma.transaccionWebpay.create({
      data: {
        pedido_id: pedido.id,
        orden: `NX${randomBytes(12).toString('hex')}`,
        ambiente: this.config.ambiente,
        monto,
      },
    });
    try {
      const { token, url } = await this.transbank.crear(orden, monto, this.config.retorno);
      await this.prisma.transaccionWebpay.update({ where: { id }, data: { token } });
      return { token, url };
    } catch (error) {
      if (!(error instanceof ErrorTransbank)) throw error;
      // Sin token nadie puede pagarla.
      await this.prisma.transaccionWebpay.deleteMany({ where: { id } });
      throw new ServiceUnavailableException({ detail: 'Webpay no está respondiendo. Intenta de nuevo en unos minutos.' });
    }
  }

  // ── Vuelta desde Webpay ─────────────────────────────────────────────────

  /**
   * Solo `token_ws` es un pago por confirmar. Con `TBK_TOKEN` (aunque venga
   * también `token_ws`) la persona lo anuló, y sin ninguno se acabó el tiempo.
   * Lo que no está en la base (la demo se reinició) va a una página que lo explica.
   */
  async retorno(dto: RetornoDto): Promise<{ destino: string }> {
    this.exigirActivo();
    const token = dto.TBK_TOKEN || dto.token_ws;
    const clave = token || dto.TBK_ORDEN_COMPRA || '';
    const donde = token ? { token } : { orden: clave };
    const t = CODIGO.test(clave) && (await this.prisma.transaccionWebpay.findUnique({ where: donde, include: { pedido: true } }));
    if (!t) return { destino: this.config.enlace(SIN_REGISTRO) };

    if (dto.token_ws && !dto.TBK_TOKEN) await this.confirmar(t.id);
    else {
      await this.prisma.transaccionWebpay.updateMany({
        where: { id: t.id, estado: 'iniciada' },
        data: { estado: dto.TBK_TOKEN ? 'anulada' : 'vencida' },
      });
    }
    return { destino: this.config.enlace(t.pedido.codigo_pago!, t.orden) };
  }

  private async confirmar(id: number): Promise<void> {
    const t = await this.tomar(id);
    if (!t) return this.revisar(id);
    try {
      await this.cerrar(id, await this.transbank.confirmar(t.token!));
    } catch (error) {
      if (error instanceof ErrorTransbank && error.definitivo) return this.noConfirmada(t, error);
      // Pudo haberse cobrado. Si tampoco se puede escribir en la base, queda en
      // `confirmando` y la recoge `revisarPendientes()`.
      this.logger.error(`Webpay ${t.orden}: se cortó al confirmar. ${(error as Error).message}`);
      await this.prisma.transaccionWebpay
        .updateMany({ where: { id, estado: 'confirmando' }, data: { estado: 'por_revisar' } })
        .then(() => this.revisar(id))
        .catch((otro: Error) => this.logger.error(otro.message));
    }
  }

  /**
   * Transbank contestó que no confirma: lo normal es que alguien haya vuelto sin
   * pagar. Se pregunta aquí mismo, todavía en `confirmando`, para que nadie más
   * tome la consulta. Si tampoco se puede saber, queda por revisar.
   */
  private async noConfirmada(t: TransaccionWebpay, error: ErrorTransbank): Promise<void> {
    this.logger.warn(`Webpay ${t.orden}: Transbank no la confirmó. ${error.message}`);
    try {
      await this.cerrar(t.id, await this.transbank.consultar(t.token!), true);
    } catch (otro) {
      this.logger.error(`Webpay ${t.orden}: no se pudo consultar. ${(otro as Error).message}`);
      await this.prisma.transaccionWebpay
        .updateMany({ where: { id: t.id, estado: 'confirmando' }, data: { estado: 'por_revisar' } })
        .catch((falla: Error) => this.logger.error(falla.message));
    }
  }

  /**
   * Deja la transacción en `confirmando`, si el pedido sigue vigente y el saldo
   * alcanza. Si no, la descarta: lo que no se confirma, Transbank no lo cobra.
   * Solo una solicitud la recibe; las repetidas reciben `null`.
   */
  private tomar(id: number): Promise<TransaccionWebpay | null> {
    return this.prisma.$transaction(async (tx) => {
      const t = await bloquear(tx, id);
      if (t?.estado !== 'iniciada' || t.ambiente !== this.config.ambiente) return null;
      await tx.$queryRaw`SELECT id FROM pedidos WHERE id = ${t.pedido_id} FOR UPDATE`;
      const pedido = await tx.pedido.findUniqueOrThrow({ where: { id: t.pedido_id } });
      const libre = pedido.total - pedido.pagado - (await cobrosEnCurso(tx, pedido.id));
      const sirve = vigente(pedido) && t.monto <= libre;
      await tx.transaccionWebpay.update({
        where: { id },
        data: { estado: sirve ? 'confirmando' : 'descartada', intento_en: new Date() },
      });
      return sirve ? t : null;
    });
  }

  /**
   * Guarda lo que respondió Transbank. Repetirla no hace nada: solo cierra lo que
   * está abierto. `rechazada`: Transbank contestó que no la confirmaba.
   */
  private cerrar(id: number, r: Resultado, rechazada = false): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      const t = await bloquear(tx, id);
      if (!t || !WEBPAY_EN_CURSO.includes(t.estado)) return;
      const guardar = (data: Prisma.TransaccionWebpayUncheckedUpdateInput) =>
        tx.transaccionWebpay.update({ where: { id }, data });
      const detalle = { autorizacion: r.autorizacion, tipo_pago: r.tipo_pago, cuotas: r.cuotas, tarjeta: r.tarjeta };

      if (r.monto !== t.monto || r.orden !== t.orden) {
        this.logger.error(`Webpay ${t.orden}: Transbank informa la orden ${r.orden} por $${r.monto}, y era por $${t.monto}.`);
        await guardar({ estado: 'por_revisar' });
      } else if (aprobada(r)) {
        const pedido = await tx.pedido.findUniqueOrThrow({ where: { id: t.pedido_id } });
        const pago = await tx.pago.create({
          data: {
            pedido_id: pedido.id,
            cliente_id: pedido.cliente_id,
            credit: t.monto,
            medio: 'Webpay',
            referencia: r.autorizacion,
            date: hoy(),
            entry_user: 'Webpay',
            document_type: TIPO_WEBPAY,
          },
        });
        await tx.pago.update({ where: { id: pago.id }, data: { folio_number: `W-${String(pago.id).padStart(6, '0')}` } });
        await guardar({ ...detalle, estado: 'aprobada', pago_id: pago.id, pagada_en: new Date() });
        await recalcularPedido(tx, pedido.id);
        await registrarActividad(tx, null, `pagó con Webpay el pedido ${pedido.id}`, `/pedidos/${pedido.id}`);
      } else if (devuelta(r)) {
        await guardar({ ...detalle, estado: 'reembolsada', reembolsada_en: new Date() });
      } else if (r.estado === 'INITIALIZED') {
        // Nadie la confirmó todavía. Se espera, por si la confirmación aún está en
        // camino; si Transbank la rechazó, no hay nada en camino.
        const vencio = rechazada || t.intento_en! < hace(SIN_CONFIRMAR);
        await guardar({ estado: vencio ? 'descartada' : 'por_revisar' });
      } else {
        await guardar({ ...detalle, estado: 'rechazada' });
      }
    });
  }

  // ── Reembolso ───────────────────────────────────────────────────────────

  async reembolsar(pago_id: number, usuario: AuthenticatedUser): Promise<{ detail: string }> {
    this.exigirActivo();
    const t = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pagos WHERE id = ${pago_id} FOR UPDATE`;
      const pago = await tx.pago.findUnique({ where: { id: pago_id }, include: { webpay: { select: { id: true } } } });
      if (!pago) throw new NotFoundException('No encontrado.');
      if (!pago.webpay) throw new BadRequestException({ detail: 'Solo se reembolsa un pago hecho con Webpay.' });
      const transaccion = (await bloquear(tx, pago.webpay.id))!;
      if (transaccion.ambiente !== this.config.ambiente) {
        throw new BadRequestException({ detail: `Este pago se hizo en el ambiente de ${transaccion.ambiente}.` });
      }
      if (transaccion.estado !== 'aprobada') {
        throw new BadRequestException({ detail: 'Este reembolso ya se pidió y se está comprobando.' });
      }
      return tx.transaccionWebpay.update({
        where: { id: transaccion.id },
        data: { estado: 'reembolsando', intento_en: new Date(), revisada_en: null, reembolso_por_id: usuario.id },
      });
    });

    try {
      await this.transbank.reembolsar(t.token!, t.monto);
      await this.quitarPago(t.id);
    } catch (error) {
      this.logger.error(`Webpay ${t.orden}: reembolso. ${(error as Error).message}`);
      const rechazado = error instanceof ErrorTransbank && error.definitivo;
      await this.revisar(t.id, { propia: true, rechazado }).catch((otro: Error) => this.logger.error(otro.message));
    }

    const { estado } = await this.prisma.transaccionWebpay.findUniqueOrThrow({ where: { id: t.id } });
    if (estado === 'reembolsada') return { detail: 'Reembolsado.' };
    throw new BadRequestException({
      detail:
        estado === 'aprobada'
          ? 'Transbank no aceptó el reembolso. El pago sigue igual.'
          : 'No se pudo saber si Transbank hizo el reembolso. Nexo lo seguirá comprobando.',
    });
  }

  /** El pago sale del saldo; la transacción queda, con quién y cuándo. */
  private quitarPago(id: number): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      // Primero el pago y después la transacción: el orden de `bloquearCobros()`.
      await tx.$queryRaw`SELECT p.id FROM pagos p JOIN transacciones_webpay t ON t.pago_id = p.id WHERE t.id = ${id} FOR UPDATE OF p`;
      const t = await bloquear(tx, id);
      if (t?.estado !== 'reembolsando') return;
      await tx.transaccionWebpay.update({
        where: { id },
        data: { estado: 'reembolsada', reembolsada_en: new Date(), pago_id: null },
      });
      await tx.pago.delete({ where: { id: t.pago_id! } });
      await recalcularPedido(tx, t.pedido_id);
      await registrarActividad(
        tx,
        t.reembolso_por_id,
        `reembolsó con Webpay $${t.monto.toLocaleString('es-CL')} del pedido ${t.pedido_id}`,
        `/pedidos/${t.pedido_id}`,
      );
    });
  }

  // ── Lo que quedó a medias ───────────────────────────────────────────────

  /** Al arrancar y cada minuto. */
  async revisarPendientes(): Promise<void> {
    try {
      const pendientes = await this.prisma.transaccionWebpay.findMany({
        where: { ambiente: this.config.ambiente, estado: { in: [...WEBPAY_EN_CURSO, 'reembolsando'] } },
        orderBy: { id: 'asc' },
        take: 100,
      });
      for (const { id } of pendientes) await this.revisar(id);
    } catch (error) {
      this.logger.error(`Webpay: no se pudo revisar lo pendiente. ${(error as Error).message}`);
    }
  }

  /**
   * Le pregunta a Transbank cómo quedó y lo guarda. No toca lo que otra solicitud
   * esté haciendo en este momento, salvo que sea la `propia`, que ya terminó.
   * `rechazado`: Transbank contestó que no reembolsa.
   */
  private async revisar(id: number, { propia = false, rechazado = false } = {}): Promise<void> {
    const { count } = await this.prisma.transaccionWebpay.updateMany({
      where: {
        id,
        ambiente: this.config.ambiente,
        AND: [
          { OR: [{ revisada_en: null }, { revisada_en: { lt: hace(ENTRE_CONSULTAS) } }] },
          {
            OR: [
              { estado: 'por_revisar' },
              { estado: 'reembolsando', ...(propia ? {} : { intento_en: { lt: hace(SOLTADA) } }) },
              { estado: 'confirmando', intento_en: { lt: hace(SOLTADA) } },
            ],
          },
        ],
      },
      data: { revisada_en: new Date() },
    });
    if (count === 0) return;

    const t = await this.prisma.transaccionWebpay.findUniqueOrThrow({ where: { id } });
    let r: Resultado;
    try {
      r = await this.transbank.consultar(t.token!);
    } catch {
      return; // Sin respuesta no se decide nada: se vuelve a preguntar.
    }
    if (t.estado !== 'reembolsando') return this.cerrar(id, r);
    if (devuelta(r)) return this.quitarPago(id);
    if (rechazado || t.intento_en! < hace(SIN_CONFIRMAR)) {
      await this.prisma.transaccionWebpay.updateMany({
        where: { id, estado: 'reembolsando' },
        data: { estado: 'aprobada', reembolso_por_id: null },
      });
    }
  }

  private exigirActivo(): void {
    if (!this.config.activo) throw new NotFoundException('El pago en línea no está disponible.');
  }

  private async porCodigo(codigo: string): Promise<Pedido> {
    this.exigirActivo();
    const pedido = CODIGO.test(codigo) && (await this.prisma.pedido.findUnique({ where: { codigo_pago: codigo } }));
    if (!pedido) throw new NotFoundException('No encontrado.');
    return pedido;
  }
}

async function bloquear(tx: Prisma.TransactionClient, id: number): Promise<TransaccionWebpay | null> {
  await tx.$queryRaw`SELECT id FROM transacciones_webpay WHERE id = ${id} FOR UPDATE`;
  return tx.transaccionWebpay.findUnique({ where: { id } });
}
