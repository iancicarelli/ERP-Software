import { Entero, Fecha, Referencia, Texto, UnoDe } from '../common';

export const MEDIOS = ['Efectivo', 'Transferencia', 'Tarjeta', 'Cheque'] as const;

/** Un pago recibido, escrito a mano. */
export class PagoCreateDto {
  @Referencia('un pedido')
  pedido: number;

  @Entero(1, { mensaje: 'El monto debe ser mayor que cero.' })
  monto: number;

  @UnoDe(MEDIOS)
  medio: string;

  @Fecha({ hastaHoy: true })
  fecha: string;

  @Texto(80, { opcional: true })
  referencia?: string | null;
}

/** A quién y a qué pedido corresponde. `null` quita el vínculo. */
export class AsociarDto {
  @Referencia('un cliente', { opcional: true })
  cliente?: number | null;

  @Referencia('un pedido', { opcional: true })
  pedido?: number | null;
}

export class PagoProveedorDto {
  @Referencia('una compra')
  compra: number;

  @Entero(1, { mensaje: 'El monto debe ser mayor que cero.' })
  monto: number;

  @UnoDe(MEDIOS)
  medio: string;

  @Fecha({ hastaHoy: true })
  fecha: string;

  @Texto(80, { opcional: true })
  referencia?: string | null;
}
