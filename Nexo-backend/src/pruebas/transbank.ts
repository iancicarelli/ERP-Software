import { randomBytes } from 'node:crypto';

import { INTEGRACION } from '../webpay/transbank';

interface Transaccion {
  orden: string;
  monto: number;
  retorno: string;
  /** Alguien completó el formulario. Sin eso no hay nada que confirmar. */
  pagada: boolean;
  estado: 'INITIALIZED' | 'AUTHORIZED' | 'FAILED' | 'REVERSED';
}

type Llamada = 'crear' | 'confirmar' | 'consultar' | 'reembolsar';
/**
 * `antes`: la solicitud no llega. `despues`: llega y se cumple, pero la respuesta
 * se pierde. `bloqueada`: otra solicitud la tiene tomada.
 */
type Corte = 'antes' | 'despues' | 'bloqueada';

/**
 * Transbank de mentira. Reemplaza `fetch` solo para su dirección, así que se
 * prueba también cómo Nexo arma y lee cada llamada. Responde lo mismo que el
 * ambiente de integración real, medido el 30-12-2026.
 */
export class TransbankSimulado {
  readonly transacciones = new Map<string, Transaccion>();
  readonly llamadas: Llamada[] = [];
  readonly cortes: Partial<Record<Llamada, Corte>> = {};
  /** Lo que decide el banco. */
  aprueba = true;
  rechazaReembolsos = false;
  /** Cambia la respuesta de una confirmación, por ejemplo su monto. */
  alterar?: (respuesta: Record<string, unknown>) => void;
  /** Se ejecuta mientras Transbank "piensa". */
  mientras?: (llamada: Llamada) => Promise<void>;

  private readonly original = globalThis.fetch;

  instalar(): this {
    globalThis.fetch = (async (url: string, opciones?: RequestInit) =>
      String(url).startsWith(INTEGRACION.url) ? this.atender(String(url), opciones!) : this.original(url, opciones)) as typeof fetch;
    return this;
  }

  quitar(): void {
    globalThis.fetch = this.original;
  }

  limpiar(): void {
    this.llamadas.length = 0;
    for (const llamada of Object.keys(this.cortes)) delete this.cortes[llamada as Llamada];
    this.aprueba = true;
    this.rechazaReembolsos = false;
    this.alterar = this.mientras = undefined;
  }

  /** El cliente completa el formulario. Que el banco apruebe o no lo dice `aprueba`. */
  pagar(token: string): void {
    this.transacciones.get(token)!.pagada = true;
  }

  veces = (llamada: Llamada): number => this.llamadas.filter((l) => l === llamada).length;

  private async atender(url: string, { method, body }: RequestInit): Promise<Response> {
    const [token, resto] = url.split('/transactions')[1].split('/').slice(1);
    const llamada: Llamada = method === 'PUT' ? 'confirmar' : method === 'GET' ? 'consultar' : resto ? 'reembolsar' : 'crear';
    this.llamadas.push(llamada);
    await this.mientras?.(llamada);
    if (this.cortes[llamada] === 'antes') throw new TypeError('fetch failed');
    const [status, datos] =
      this.cortes[llamada] === 'bloqueada'
        ? [422, { error_message: 'Transaction already locked by another process' }]
        : this.responder(llamada, token, body ? JSON.parse(String(body)) : {});
    if (this.cortes[llamada] === 'despues') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(datos), { status, headers: { 'content-type': 'application/json' } });
  }

  private responder(llamada: Llamada, token: string, cuerpo: Record<string, unknown>): [number, object] {
    if (llamada === 'crear') {
      const nuevo = `01ab${randomBytes(30).toString('hex')}`;
      const { buy_order, amount, return_url } = cuerpo as { buy_order: string; amount: number; return_url: string };
      this.transacciones.set(nuevo, { orden: buy_order, monto: amount, retorno: return_url, pagada: false, estado: 'INITIALIZED' });
      return [200, { token: nuevo, url: `${INTEGRACION.url}/webpayserver/initTransaction` }];
    }
    const t = this.transacciones.get(token);
    if (!t) return [422, { error_message: 'Invalid value for parameter: token' }];
    if (llamada === 'reembolsar') {
      if (this.rechazaReembolsos || t.estado !== 'AUTHORIZED') return [422, { error_message: `Transaction already ${t.estado}` }];
      t.estado = 'REVERSED';
      return [200, { type: 'REVERSED' }];
    }
    if (llamada === 'confirmar' && !t.pagada) {
      return [422, { error_message: "Invalid status '0' for transaction while authorizing" }];
    }
    if (llamada === 'confirmar' && t.estado === 'INITIALIZED') t.estado = this.aprueba ? 'AUTHORIZED' : 'FAILED';
    const respuesta = {
      amount: t.monto,
      status: t.estado,
      buy_order: t.orden,
      session_id: t.orden,
      installments_number: 0,
      ...(t.estado !== 'INITIALIZED' && {
        vci: 'TSY',
        card_detail: { card_number: '4051885600446623' },
        authorization_code: t.estado === 'FAILED' ? '000000' : '1213',
        payment_type_code: 'VN',
        response_code: t.estado === 'FAILED' ? -1 : 0,
      }),
    };
    this.alterar?.(respuesta);
    return [200, respuesta];
  }
}
