import * as Joi from 'joi';

import { ZONA_POR_DEFECTO, zonaHorariaValida } from '../dashboard/dashboard.periodos';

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
  // `strict` (default) es el comportamiento de la Fase 3: sin Bearer, 401.
  // `demo` deja entrar sin login con un presupuesto acotado por visitante para
  // poder recorrer la maqueta — ver `auth/demo-session.service.ts`.
  //
  // El default es `strict` a propósito: olvidarse de definir la variable tiene
  // que dejar la app cerrada, no abierta. Y en producción `demo` directamente
  // no se acepta: es una puerta abierta con temporizador, no autenticación.
  AUTH_MODE: Joi.string()
    .valid('strict', 'demo')
    .default('strict')
    .when('NODE_ENV', {
      is: 'production',
      then: Joi.valid('strict').messages({
        'any.only':
          'AUTH_MODE=demo no se permite con NODE_ENV=production: deja la API ' +
          'abierta sin login. Usá AUTH_MODE=strict.',
      }),
    }),

  /** Usuario al que se le atribuye lo que escriba la demo (`added_by`). */
  DEMO_USERNAME: Joi.string().default('demo'),

  /** Lo que se agote primero corta la demo y devuelve el 401. */
  DEMO_SESSION_TTL_MINUTES: Joi.number().integer().min(1).default(15),
  DEMO_SESSION_MAX_REQUESTS: Joi.number().integer().min(1).default(300),

  // ── Dashboard (Fase 10) ───────────────────────────────────────────────────
  // Con qué zona horaria se decide qué día es "hoy" en `/api/dashboard/stats/`.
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
});
