import { TipoCliente } from '@prisma/client';

import { Correo, Entero, Referencia, Rut, SiONo, Texto, UnoDe } from '../../common';

/** Sin `deuda`: se calcula de los pedidos sin pagar. */
export class ClienteWriteDto {
  @Rut()
  rut: string;

  @UnoDe(Object.values(TipoCliente), { opcional: true })
  tipo?: TipoCliente;

  @Texto(330)
  nombre: string;

  @Texto(120, { opcional: true })
  giro?: string | null;

  @Texto(160, { opcional: true })
  contacto?: string | null;

  @Correo()
  email?: string | null;

  @Texto(30, { opcional: true })
  tel?: string | null;

  @Entero(0, { opcional: true, mensaje: 'Los días no pueden ser negativos.' })
  condicion_pago?: number;

  @Referencia('un vendedor', { opcional: true })
  vendedor?: number | null;

  @SiONo()
  activo?: boolean;

  @Texto(2000, { opcional: true })
  notas?: string | null;
}
