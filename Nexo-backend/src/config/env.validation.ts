import * as Joi from 'joi';

import { INTEGRACION } from '../webpay/transbank';
import { ZONA_POR_DEFECTO, zonaHorariaValida } from '../common/fechas';

const JWT_SECRET_DE_EJEMPLO = 'cambiar_esto_por_un_secreto_largo_y_aleatorio';

/**
 * Validación del entorno. Se ejecuta al arrancar: si falta o está mal una
 * variable, el proceso muere con un mensaje claro en vez de fallar más tarde
 * con un error opaco de conexión o de firma de JWT.
 */
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),

  PORT: Joi.number().port().default(3001),

  DATABASE_URL: Joi.string().uri({ scheme: ['postgresql', 'postgres'] }).required(),

  // El de ejemplo es público: está en el repo. En desarrollo se tolera para que
  // `cp .env.example .env` alcance; en producción permitiría firmarse un token
  // de administrador.
  JWT_SECRET: Joi.string()
    .min(32)
    .required()
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.string().invalid(JWT_SECRET_DE_EJEMPLO).messages({
        'any.invalid':
          'JWT_SECRET sigue siendo el de .env.example. Generá uno propio: ' +
          'openssl rand -base64 48',
      }),
    }),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('7d'),

  // ── Modo de autenticación ─────────────────────────────────────────────────
  // `strict` (default): se entra con usuario y contraseña.
  // `demo`: se entra eligiendo un perfil, sin contraseña, y los datos vuelven a
  // su estado original cada madrugada. Solo arranca sobre una base creada como
  // demo (ver `demo/demo.module.ts`), también en producción.
  AUTH_MODE: Joi.string().valid('strict', 'demo').default('strict'),

  // ── Zona horaria ───────────────────────────────────────────────────────────
  // Con qué zona horaria se decide qué día es "hoy" en las métricas,
  // los vencimientos y el reinicio de la demo.
  // Las columnas que cuenta son `@db.Date` —días de calendario, sin hora ni
  // zona—, así que preguntar "qué entró hoy" es una pregunta sobre el
  // calendario del negocio y no sobre UTC: con el default del sistema, las
  // últimas cuatro horas de cada jornada chilena mostraban el día siguiente.
  //
  // Se valida contra `Intl` para que una zona mal escrita mate el arranque con
  // un mensaje claro, en vez de hacer que el dashboard cuente mal en silencio.
  DASHBOARD_TIMEZONE: Joi.string()
    .default(ZONA_POR_DEFECTO)
    .custom((valor: string, helpers) =>
      zonaHorariaValida(valor) ? valor : helpers.error('any.invalid'),
    )
    .messages({
      'any.invalid':
        'DASHBOARD_TIMEZONE tiene que ser una zona horaria IANA válida ' +
        '(por ejemplo "America/Santiago").',
    }),

  // ── Pago en línea con Webpay ──────────────────────────────────────────────
  // `integracion` es el ambiente de pruebas de Transbank: la API es la real y el
  // dinero no. Usa las credenciales públicas de Transbank, así que no pide nada.
  // `produccion` cobra de verdad: exige las propias y nunca va con la demo.
  // Una empresa en producción no puede quedar en `integracion`: cualquiera
  // pagaría sus pedidos con una tarjeta de prueba.
  WEBPAY_AMBIENTE: Joi.string()
    .empty('')
    .valid('apagado', 'integracion', 'produccion')
    .default('apagado')
    .when('AUTH_MODE', {
      is: 'demo',
      then: Joi.invalid('produccion').messages({ 'any.invalid': 'La demo no admite WEBPAY_AMBIENTE=produccion.' }),
      otherwise: Joi.when('NODE_ENV', {
        is: 'production',
        then: Joi.invalid('integracion').messages({
          'any.invalid':
            'WEBPAY_AMBIENTE=integracion es de pruebas: con AUTH_MODE=strict, los pedidos quedarían pagados ' +
            'sin que entre dinero. Usa "apagado", o "produccion" con credenciales propias.',
        }),
      }),
    }),
  WEBPAY_CODIGO_COMERCIO: Joi.string().empty('').when('WEBPAY_AMBIENTE', {
    is: 'produccion',
    then: Joi.string().pattern(/^\d{12}$/).pattern(/^5970555/, { invert: true }).required().messages({
      'string.pattern.base': 'WEBPAY_CODIGO_COMERCIO debe tener 12 dígitos.',
      'string.pattern.invert.base': 'WEBPAY_CODIGO_COMERCIO es de pruebas: en producción va el propio.',
    }),
  }),
  WEBPAY_LLAVE: Joi.string().empty('').when('WEBPAY_AMBIENTE', {
    is: 'produccion',
    then: Joi.string().min(32).invalid(INTEGRACION.llave).insensitive().required().messages({
      'any.invalid': 'WEBPAY_LLAVE es la de pruebas: en producción va la propia.',
    }),
  }),
  // Donde el cliente abre la aplicación. De ahí salen el enlace de pago y la
  // dirección a la que Transbank lo devuelve.
  URL_PUBLICA: Joi.string()
    .empty('')
    .uri({ scheme: ['http', 'https'] })
    .when('WEBPAY_AMBIENTE', { is: 'integracion', then: Joi.required() })
    .when('WEBPAY_AMBIENTE', { is: 'produccion', then: Joi.string().uri({ scheme: 'https' }).required() }),
  // Solo en desarrollo, donde Reflex atiende el retorno en otro puerto.
  URL_RETORNO: Joi.string().empty('').uri({ scheme: ['http', 'https'] }),
});
