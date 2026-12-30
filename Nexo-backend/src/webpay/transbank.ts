import { Injectable, Logger } from '@nestjs/common';

import { ConfiguracionWebpay } from './configuracion';

/** Las públicas del ambiente de pruebas de Transbank. Fuera de él no sirven. */
export const INTEGRACION = {
  url: 'https://webpay3gint.transbank.cl',
  comercio: '597055555532',
  llave: '579B532A7440BB0C9079DED94D31EA1615BACEB56610332264630D42D0A36B1C',
};
const URL_PRODUCCION = 'https://webpay3g.transbank.cl';
const RUTA = '/rswebpaytransaction/api/webpay/v1.2/transactions';
const ESPERA_MS = 20_000;

/** Cómo quedó una transacción según Transbank. */
export interface Resultado {
  estado: string;
  codigo: number | null;
  monto: number;
  orden: string;
  autorizacion: string | null;
  tipo_pago: string | null;
  cuotas: number;
  tarjeta: string | null;
}

/**
 * Transbank no hizo lo pedido. Con `definitivo` se sabe que no lo hizo; sin él
 * (red cortada, 5xx, bloqueada por otra solicitud), pudo haberlo hecho.
 */
export class ErrorTransbank extends Error {
  constructor(
    mensaje: string,
    readonly definitivo: boolean,
  ) {
    super(mensaje);
  }
}

/** `response_code` exactamente 0 **y** `status` exactamente `AUTHORIZED`. */
export const aprobada = (r: Resultado): boolean => r.estado === 'AUTHORIZED' && r.codigo === 0;

/** Lo dice Transbank y no hay otra respuesta posible: esa plata ya se devolvió. */
export const devuelta = (r: Resultado): boolean => r.estado === 'REVERSED' || r.estado === 'NULLIFIED';

const TIPOS: Record<string, string> = {
  VD: 'Débito', VP: 'Prepago', VN: 'Crédito sin cuotas', VC: 'Crédito en cuotas', SI: 'Crédito, 3 cuotas sin interés',
  S2: 'Crédito, 2 cuotas sin interés', NC: 'Crédito, cuotas sin interés',
};
export const tipoDePago = (codigo: string | null): string | null => (codigo ? (TIPOS[codigo] ?? codigo) : null);

type Json = Record<string, unknown>;

/**
 * La API REST de Webpay Plus. Son cuatro llamadas, y se hacen con `fetch` en vez
 * del SDK porque su error no permite distinguir un rechazo de una red cortada.
 */
@Injectable()
export class Transbank {
  private readonly logger = new Logger(Transbank.name);

  constructor(private readonly config: ConfiguracionWebpay) {}

  async crear(orden: string, monto: number, retorno: string): Promise<{ token: string; url: string }> {
    const cuerpo = { buy_order: orden, session_id: orden, amount: monto, return_url: retorno };
    const { token, url } = await this.llamar('POST', '', cuerpo);
    if (typeof token !== 'string' || typeof url !== 'string') throw new ErrorTransbank('Respuesta sin token.', false);
    return { token, url };
  }

  async confirmar(token: string): Promise<Resultado> {
    return leer(await this.llamar('PUT', `/${token}`));
  }

  async consultar(token: string): Promise<Resultado> {
    return leer(await this.llamar('GET', `/${token}`));
  }

  /** El total. Dentro del día se reversa; después, se anula. */
  async reembolsar(token: string, monto: number): Promise<void> {
    const r = await this.llamar('POST', `/${token}/refunds`, { amount: monto });
    if (r.type === 'REVERSED' || (r.type === 'NULLIFIED' && r.response_code === 0)) return;
    throw new ErrorTransbank(`Reembolso con código ${String(r.response_code)}.`, r.type === 'NULLIFIED');
  }

  private async llamar(method: string, ruta: string, cuerpo?: Json): Promise<Json> {
    const produccion = this.config.ambiente === 'produccion';
    let respuesta: Response;
    let datos: Json;
    try {
      respuesta = await fetch(`${produccion ? URL_PRODUCCION : INTEGRACION.url}${RUTA}${ruta}`, {
        method,
        headers: {
          'Tbk-Api-Key-Id': produccion ? this.config.comercio : INTEGRACION.comercio,
          'Tbk-Api-Key-Secret': produccion ? this.config.llave : INTEGRACION.llave,
          'content-type': 'application/json',
        },
        body: cuerpo && JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(ESPERA_MS),
      });
      datos = (await respuesta.json()) as Json;
    } catch (error) {
      this.logger.warn(`Transbank ${method}: ${(error as Error).message}`);
      throw new ErrorTransbank('Transbank no respondió.', false);
    }
    if (respuesta.ok) return datos;
    const mensaje = String(datos.error_message ?? `Error ${respuesta.status}`);
    this.logger.warn(`Transbank ${method}: ${respuesta.status} ${mensaje}`);
    const { status } = respuesta;
    throw new ErrorTransbank(mensaje, status < 500 && status !== 408 && status !== 429 && !/locked/i.test(mensaje));
  }
}

function leer(r: Json): Resultado {
  const tarjeta = (r.card_detail as Json | undefined)?.card_number;
  return {
    estado: String(r.status),
    codigo: typeof r.response_code === 'number' ? r.response_code : null,
    monto: Number(r.amount),
    orden: String(r.buy_order),
    autorizacion: typeof r.authorization_code === 'string' ? r.authorization_code.slice(0, 6) : null,
    tipo_pago: typeof r.payment_type_code === 'string' ? r.payment_type_code.slice(0, 4) : null,
    cuotas: Number(r.installments_number ?? 0),
    // Un comercio autorizado recibe el número completo: de aquí no pasa.
    tarjeta: typeof tarjeta === 'string' ? tarjeta.slice(-4) : null,
  };
}
