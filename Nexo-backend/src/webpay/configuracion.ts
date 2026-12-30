import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Lo que `env.validation.ts` ya comprobó al arrancar. */
@Injectable()
export class ConfiguracionWebpay {
  constructor(private readonly config: ConfigService) {}

  get ambiente(): string {
    return this.config.get<string>('WEBPAY_AMBIENTE') ?? 'apagado';
  }
  get activo(): boolean {
    return this.ambiente === 'integracion' || this.ambiente === 'produccion';
  }
  get comercio(): string {
    return this.config.getOrThrow<string>('WEBPAY_CODIGO_COMERCIO');
  }
  get llave(): string {
    return this.config.getOrThrow<string>('WEBPAY_LLAVE');
  }

  /** La página del cliente. Con `orden`, muestra además cómo le fue a ese intento. */
  enlace(codigo: string, orden?: string): string {
    const base = sinBarra(this.config.getOrThrow<string>('URL_PUBLICA'));
    return `${base}/pagar/${codigo}${orden ? `?orden=${orden}` : ''}`;
  }
  get retorno(): string {
    const base = this.config.get<string>('URL_RETORNO') || this.config.getOrThrow<string>('URL_PUBLICA');
    return `${sinBarra(base)}/pagar/retorno`;
  }
}

const sinBarra = (url: string): string => url.replace(/\/+$/, '');
