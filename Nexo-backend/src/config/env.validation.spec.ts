import { INTEGRACION } from '../webpay/transbank';
import { envValidationSchema } from './env.validation';

const BASE = { DATABASE_URL: 'postgresql://x:x@db/x', JWT_SECRET: 'x'.repeat(40) };
const validar = (extra: Record<string, string>) => envValidationSchema.validate({ ...BASE, ...extra }, { abortEarly: false });
const PRODUCCION = {
  WEBPAY_AMBIENTE: 'produccion',
  WEBPAY_CODIGO_COMERCIO: '597012345678',
  WEBPAY_LLAVE: 'a'.repeat(64),
  URL_PUBLICA: 'https://nexo.example.com',
};

describe('configuración de Webpay', () => {
  it('por defecto está apagado y no pide nada, tampoco con las variables vacías de compose', () => {
    const vacias = { WEBPAY_AMBIENTE: '', WEBPAY_CODIGO_COMERCIO: '', WEBPAY_LLAVE: '', URL_PUBLICA: '', URL_RETORNO: '' };
    for (const extra of [{}, vacias]) {
      const { error, value } = validar(extra);
      expect(error).toBeUndefined();
      expect(value.WEBPAY_AMBIENTE).toBe('apagado');
    }
    expect(validar({ WEBPAY_AMBIENTE: 'prod' }).error).toBeDefined();
  });

  it('integración solo necesita la dirección pública, y sirve en la demo', () => {
    expect(validar({ WEBPAY_AMBIENTE: 'integracion' }).error?.message).toMatch(/URL_PUBLICA/);
    const extra = { WEBPAY_AMBIENTE: 'integracion', URL_PUBLICA: 'http://localhost:3000' };
    expect(validar({ ...extra, AUTH_MODE: 'demo' }).error).toBeUndefined();
  });

  it('producción exige credenciales propias y HTTPS, y la demo no la admite', () => {
    expect(validar(PRODUCCION).error).toBeUndefined();
    const falla = (extra: Record<string, string>) => validar({ ...PRODUCCION, ...extra }).error?.message;
    expect(falla({ WEBPAY_CODIGO_COMERCIO: '' })).toMatch(/WEBPAY_CODIGO_COMERCIO/);
    expect(falla({ WEBPAY_LLAVE: '' })).toMatch(/WEBPAY_LLAVE/);
    expect(falla({ WEBPAY_CODIGO_COMERCIO: INTEGRACION.comercio })).toMatch(/de pruebas/);
    expect(falla({ WEBPAY_LLAVE: INTEGRACION.llave })).toMatch(/de pruebas/);
    expect(falla({ WEBPAY_LLAVE: INTEGRACION.llave.toLowerCase() })).toMatch(/de pruebas/);
    expect(falla({ URL_PUBLICA: 'http://nexo.example.com' })).toMatch(/URL_PUBLICA/);
    expect(falla({ AUTH_MODE: 'demo' })).toMatch(/demo/);
  });

  it('G20: una empresa en producción no arranca con el Webpay de pruebas', () => {
    const extra = { WEBPAY_AMBIENTE: 'integracion', URL_PUBLICA: 'https://nexo.example.com', NODE_ENV: 'production' };
    for (const modo of [{}, { AUTH_MODE: 'strict' }] as Record<string, string>[]) {
      expect(validar({ ...extra, ...modo }).error?.message).toMatch(/WEBPAY_AMBIENTE=integracion.*sin que entre dinero/);
    }
    expect(validar({ ...extra, AUTH_MODE: 'demo' }).error).toBeUndefined();
    expect(validar({ ...extra, AUTH_MODE: 'strict', NODE_ENV: 'development' }).error).toBeUndefined();
    expect(validar({ ...extra, WEBPAY_AMBIENTE: 'apagado' }).error).toBeUndefined();
    expect(validar({ ...PRODUCCION, NODE_ENV: 'production' }).error).toBeUndefined();
  });
});
