import 'reflect-metadata';

import { RequestMethod } from '@nestjs/common';
import type { Rol } from '@prisma/client';

import { IS_PUBLIC_KEY } from './public.decorator';
import { ROLES_KEY, ROLES_POR_ACCION_KEY, TODOS_LOS_ROLES } from './roles.decorator';

/**
 * Quién puede usar cada ruta de la API, escrito a mano y comparado con lo que
 * declaran los controladores de `AppModule`.
 *
 * Falla si aparece una ruta nueva sin permisos, y también si alguien cambia los
 * de una existente: la tabla obliga a que sea una decisión y no un descuido.
 */
type Fn = (...args: unknown[]) => unknown;

const ADMIN = 'admin';
const FINANZAS = 'admin finanzas';
const EDITAN = 'admin vendedor';
const SIN_TECNICO = 'admin finanzas vendedor';
const TODOS = 'admin finanzas tecnico vendedor';

const ESPERADO: Record<string, string> = {
  'POST token': 'público',
  'POST token/refresh': 'público',
  'POST token/verify': 'público',
  'POST token/logout': 'público',
  'GET health': 'público',

  'GET dashboard/stats': SIN_TECNICO,

  'GET clientes': TODOS,
  'GET clientes/all-ids': TODOS,
  'GET clientes/:id': TODOS,
  'POST clientes': EDITAN,
  'PUT clientes/:id': EDITAN,
  'DELETE clientes/:id': ADMIN,
  'POST clientes/bulk-action': TODOS,
  'POST clientes/bulk-action exportar_clientes_csv': FINANZAS,

  'GET direcciones': TODOS,
  'GET direcciones/:id': TODOS,
  'POST direcciones': EDITAN,
  'PUT direcciones/:id': EDITAN,
  'DELETE direcciones/:id': ADMIN,

  'GET servicios': TODOS,
  'GET servicios/:id': TODOS,
  'POST servicios': EDITAN,
  'PUT servicios/:id': EDITAN,
  'DELETE servicios/:id': ADMIN,

  'GET ordenes': TODOS,
  'GET ordenes/all-ids': TODOS,
  'GET ordenes/:id': TODOS,
  'POST ordenes': EDITAN,
  'PUT ordenes/:id': EDITAN,
  'PATCH ordenes/:id': 'admin tecnico vendedor',
  'DELETE ordenes/:id': ADMIN,
  'POST ordenes/bulk-action': TODOS,
  'POST ordenes/bulk-action exportar_ordenes_csv': FINANZAS,
  'GET notas-ordenes': TODOS,
  'POST notas-ordenes': 'admin tecnico vendedor',

  'GET pagos': SIN_TECNICO,
  'GET pagos/all-ids': SIN_TECNICO,
  'POST pagos/import': FINANZAS,
  'POST pagos/bulk-action': SIN_TECNICO,
  'POST pagos/bulk-action exportar_pagos_csv': FINANZAS,

  'GET transferencias': SIN_TECNICO,
  'GET transferencias/all-ids': SIN_TECNICO,
  'POST transferencias/import': FINANZAS,
  'POST transferencias/bulk-action': FINANZAS,
  'PATCH transferencias/:id': FINANZAS,
  'PUT transferencias/:id': FINANZAS,

  'GET usuarios': ADMIN,
  'POST usuarios': ADMIN,
  'PATCH usuarios/:id': ADMIN,
  'POST usuarios/:id/password': ADMIN,

  'GET zonas': TODOS,
  'GET sectores': TODOS,
  'GET elementos': TODOS,
  'GET causadebajas': TODOS,
  'GET servicios-ordenes': TODOS,
  'GET estados-ordenes': TODOS,
  'GET causas-ordenes': TODOS,
  'GET tecnicos-ordenes': TODOS,
  'GET vendedores-ordenes': TODOS,
};

function controladoresDe(modulo: unknown, vistos = new Set<unknown>()): Fn[] {
  // Un módulo dinámico es `{module, imports, controllers}`; uno común, la clase.
  const dinamico = modulo as { module?: unknown; imports?: unknown[]; controllers?: Fn[] };
  const clase = dinamico.module ?? modulo;
  if (typeof clase !== 'function' || vistos.has(clase)) return [];
  vistos.add(clase);

  const leer = (clave: string) => (Reflect.getMetadata(clave, clase) ?? []) as unknown[];
  const extra = dinamico.module ? dinamico : {};

  return [
    ...(leer('controllers') as Fn[]),
    ...(extra.controllers ?? []),
    ...[...leer('imports'), ...(extra.imports ?? [])].flatMap((m) =>
      controladoresDe(m, vistos),
    ),
  ];
}

function rutasDe(controlador: Fn): [string, string][] {
  const base = Reflect.getMetadata('path', controlador) as string;
  const proto = controlador.prototype as Record<string, Fn>;

  return Object.getOwnPropertyNames(proto).flatMap((nombre): [string, string][] => {
    const handler = proto[nombre];
    const metodo = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
    if (metodo === undefined) return [];

    const leer = <T>(clave: string) =>
      (Reflect.getMetadata(clave, handler) ?? Reflect.getMetadata(clave, controlador)) as
        | T
        | undefined;
    const texto = (roles: Rol[] | undefined) =>
      roles?.length ? [...roles].sort().join(' ') : 'SIN PERMISOS DECLARADOS';

    const sub = (Reflect.getMetadata('path', handler) as string).replace(/^\/$/, '');
    const ruta = `${RequestMethod[metodo]} ${[base, sub].filter(Boolean).join('/')}`;

    if (leer<boolean>(IS_PUBLIC_KEY)) return [[ruta, 'público']];

    return [
      [ruta, texto(leer<Rol[]>(ROLES_KEY))],
      ...Object.entries(leer<Record<string, Rol[]>>(ROLES_POR_ACCION_KEY) ?? {}).map(
        ([accion, roles]): [string, string] => [`${ruta} ${accion}`, texto(roles)],
      ),
    ];
  });
}

describe('permisos de la API', () => {
  let declarado: Record<string, string>;

  beforeAll(async () => {
    // `ConfigModule.forRoot()` valida el entorno al importar el módulo.
    process.env.DATABASE_URL ??= 'postgresql://x:x@localhost/x';
    process.env.JWT_SECRET ??= 'secreto-de-test-largo-y-aburrido';
    const { AppModule } = await import('../app.module');

    declarado = Object.fromEntries(controladoresDe(AppModule).flatMap(rutasDe));
  });

  it('cada ruta tiene exactamente los roles de la tabla', () => {
    expect(declarado).toEqual(ESPERADO);
  });

  it('la tabla cubre los cuatro roles', () => {
    expect(TODOS).toBe([...TODOS_LOS_ROLES].sort().join(' '));
  });
});
