import { Fecha, Referencia, Texto, UnoDe } from '../common';

export class DespachoUpdateDto {
  @Referencia('un repartidor')
  repartidor: number;

  /** Si falta, se usa el vehículo habitual del repartidor. */
  @Texto(80, { opcional: true })
  vehiculo?: string | null;

  @Fecha()
  fecha: string;

  @Texto(40, { opcional: true })
  hora?: string | null;
}

export class DespachoCreateDto extends DespachoUpdateDto {
  @Referencia('un pedido')
  pedido: number;
}

export class AccionDespachoDto {
  @UnoDe(['salir', 'entregar', 'fallar'])
  accion: 'salir' | 'entregar' | 'fallar';

  /** Quién recibió, al entregar. */
  @Texto(120, { opcional: true })
  recibe?: string | null;

  /** El motivo es obligatorio cuando no se pudo entregar. */
  @Texto(2000, { opcional: true })
  nota?: string | null;
}

export class NotaDespachoDto {
  @Texto(2000)
  nota: string;
}
