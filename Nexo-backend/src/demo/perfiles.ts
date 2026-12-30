import type { Rol } from '@prisma/client';

/** Las cuentas con las que se entra a la demo, sin contraseña. */
export const PERFILES_DEMO: ReadonlyArray<{
  username: string;
  nombre: string;
  rol: Rol;
  puede: string;
  vehiculo?: string;
}> = [
  {
    username: 'demo.admin',
    nombre: 'Ana Rojas',
    rol: 'admin',
    puede: 'Ve y hace todo: enviar compras, vender, despachar, cobrar y revisar las métricas.',
  },
  {
    username: 'demo.vendedor',
    nombre: 'Pedro Salas',
    rol: 'vendedor',
    puede: 'Atiende clientes, arma pedidos y consulta el stock. No ve costos.',
  },
  {
    username: 'demo.bodega',
    nombre: 'Iván Lara',
    rol: 'bodega',
    puede: 'Repone, recibe compras, prepara pedidos y programa despachos.',
  },
  {
    username: 'demo.repartidor',
    nombre: 'Luis Vera',
    rol: 'repartidor',
    vehiculo: 'Camioneta 1',
    puede: 'Ve solo su ruta y marca cada entrega desde el teléfono.',
  },
  {
    username: 'demo.finanzas',
    nombre: 'Sofía Lagos',
    rol: 'finanzas',
    puede: 'Registra cobros, paga a proveedores y revisa la deuda y las métricas.',
  },
];

export const esPerfilDemo = (username: string): boolean =>
  PERFILES_DEMO.some((perfil) => perfil.username === username);
