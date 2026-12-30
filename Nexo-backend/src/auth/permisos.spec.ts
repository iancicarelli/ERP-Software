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
const VENTAS = 'admin vendedor';
const BODEGA = 'admin bodega';
const FINANZAS = 'admin finanzas';
const INVENTARIO = 'admin bodega vendedor';
const COMPRAS = 'admin bodega finanzas';
const CLIENTES = 'admin finanzas vendedor';
const OFICINA = 'admin bodega finanzas vendedor';
const REPARTO = 'admin bodega repartidor vendedor';
const TODOS = 'admin bodega finanzas repartidor vendedor';

const ESPERADO: Record<string, string> = {
  'POST token': 'público',
  'POST token/refresh': 'público',
  'POST token/verify': 'público',
  'POST token/logout': 'público',
  'GET health': 'público',
  'GET demo/perfiles': 'público',
  'POST demo/entrar': 'público',
  'GET pagar/:codigo': 'público',
  'POST pagar/:codigo/iniciar': 'público',
  'POST pagar/retorno': 'público',

  'GET inicio': TODOS,
  'GET metricas/:seccion': FINANZAS,

  'GET productos': INVENTARIO,
  'GET productos/all-ids': INVENTARIO,
  'POST productos/bulk-action': INVENTARIO,
  'GET productos/:id': INVENTARIO,
  'POST productos': BODEGA,
  'PUT productos/:id': BODEGA,
  'DELETE productos/:id': ADMIN,

  'GET categorias': INVENTARIO,
  'GET categorias/:id': INVENTARIO,
  'POST categorias': BODEGA,
  'PUT categorias/:id': BODEGA,
  'DELETE categorias/:id': ADMIN,

  'GET movimientos': INVENTARIO,
  'GET movimientos/all-ids': INVENTARIO,
  'POST movimientos': BODEGA,
  'POST movimientos/bulk-action': BODEGA,

  'GET proveedores': COMPRAS,
  'GET proveedores/:id': COMPRAS,
  'POST proveedores': BODEGA,
  'PUT proveedores/:id': BODEGA,
  'DELETE proveedores/:id': ADMIN,

  'GET compras': COMPRAS,
  'GET compras/all-ids': COMPRAS,
  'POST compras/bulk-action': FINANZAS,
  'GET compras/:id': COMPRAS,
  'POST compras': BODEGA,
  'PUT compras/:id': BODEGA,
  'DELETE compras/:id': ADMIN,
  'POST compras/:id/accion': ADMIN,
  'POST compras/:id/recepciones': BODEGA,
  'GET recepciones': COMPRAS,

  'GET clientes': CLIENTES,
  'GET clientes/all-ids': CLIENTES,
  'POST clientes/bulk-action': FINANZAS,
  'GET clientes/:id': CLIENTES,
  'POST clientes': VENTAS,
  'PUT clientes/:id': VENTAS,
  'DELETE clientes/:id': ADMIN,

  'GET direcciones': CLIENTES,
  'GET direcciones/:id': CLIENTES,
  'POST direcciones': VENTAS,
  'PUT direcciones/:id': VENTAS,
  'DELETE direcciones/:id': ADMIN,

  'GET pedidos': OFICINA,
  'GET pedidos/all-ids': OFICINA,
  'POST pedidos/bulk-action': FINANZAS,
  'GET pedidos/:id': OFICINA,
  'POST pedidos': VENTAS,
  'PUT pedidos/:id': VENTAS,
  'DELETE pedidos/:id': ADMIN,
  'POST pedidos/:id/accion': ADMIN,
  'POST pedidos/:id/accion confirmar': VENTAS,
  'POST pedidos/:id/accion anular': VENTAS,
  'POST pedidos/:id/accion preparar': BODEGA,
  'POST pedidos/:id/accion entregar': BODEGA,
  'POST pedidos/:id/accion devolver': BODEGA,
  'POST pedidos/:id/enlace-pago': CLIENTES,

  'GET despachos': REPARTO,
  'GET despachos/all-ids': REPARTO,
  'POST despachos/bulk-action': REPARTO,
  'GET despachos/:id': REPARTO,
  'POST despachos': BODEGA,
  'PUT despachos/:id': BODEGA,
  'POST despachos/bulk-action exportar_csv': BODEGA,
  'GET despachos/:id/guia': REPARTO,
  'POST despachos/:id/accion': 'admin bodega repartidor',
  'POST despachos/:id/notas': REPARTO,

  'GET pagos': FINANZAS,
  'GET pagos/all-ids': FINANZAS,
  'POST pagos': FINANZAS,
  'POST pagos/import': FINANZAS,
  'POST pagos/bulk-action': FINANZAS,
  'GET pagos/:id': FINANZAS,
  'GET pagos/:id/sugerencias': FINANZAS,
  'PATCH pagos/:id': FINANZAS,
  'DELETE pagos/:id': ADMIN,
  'POST pagos/:id/reembolso': FINANZAS,

  'GET transferencias': FINANZAS,
  'GET transferencias/all-ids': FINANZAS,
  'POST transferencias/import': FINANZAS,
  'POST transferencias/bulk-action': FINANZAS,
  'GET transferencias/:id': FINANZAS,
  'GET transferencias/:id/sugerencias': FINANZAS,
  'PATCH transferencias/:id': FINANZAS,

  'GET pagos-proveedores': FINANZAS,
  'GET pagos-proveedores/all-ids': FINANZAS,
  'POST pagos-proveedores': FINANZAS,
  'POST pagos-proveedores/bulk-action': FINANZAS,
  'DELETE pagos-proveedores/:id': ADMIN,

  'GET usuarios': ADMIN,
  'POST usuarios': ADMIN,
  'PATCH usuarios/:id': ADMIN,
  'POST usuarios/:id/password': ADMIN,

  'GET zonas': OFICINA,
  'POST zonas': ADMIN,
  'PUT zonas/:id': ADMIN,
  'DELETE zonas/:id': ADMIN,

  'GET sectores': OFICINA,
  'POST sectores': ADMIN,
  'PUT sectores/:id': ADMIN,
  'DELETE sectores/:id': ADMIN,

  'GET vendedores': OFICINA,
  'GET repartidores': OFICINA,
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

  it('la tabla cubre los cinco roles', () => {
    expect(TODOS).toBe([...TODOS_LOS_ROLES].sort().join(' '));
  });
});
