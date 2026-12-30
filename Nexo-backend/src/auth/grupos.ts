import type { Rol } from '@prisma/client';

import type { AuthenticatedUser } from './auth.types';

/** Los grupos de roles que se repiten. La tabla completa: `permisos.spec.ts`. */
export const VENTAS: Rol[] = ['admin', 'vendedor'];
export const BODEGA: Rol[] = ['admin', 'bodega'];
export const FINANZAS: Rol[] = ['admin', 'finanzas'];
export const OFICINA: Rol[] = ['admin', 'finanzas', 'vendedor', 'bodega'];

/** Quien puede mandarle al cliente el enlace de pago. */
export const COBRANZA: Rol[] = ['admin', 'vendedor', 'finanzas'];

/** Costo, margen y ganancia son solo para administración y finanzas. */
export const veCostos = ({ rol }: AuthenticatedUser): boolean => FINANZAS.includes(rol);
