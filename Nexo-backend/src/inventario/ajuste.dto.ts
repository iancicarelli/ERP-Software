import { INT4_MIN, Entero, Referencia, Texto } from '../common';

export class AjusteDto {
  @Referencia('un producto')
  producto: number;

  /** Con signo: lo que se suma o se resta. */
  @Entero(INT4_MIN)
  cantidad: number;

  @Texto(200)
  motivo: string;
}
