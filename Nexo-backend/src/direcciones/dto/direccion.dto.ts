import { Referencia, SiONo, Texto } from '../../common';

export class DireccionWriteDto {
  @Texto(500)
  direccion: string;

  @Referencia('un cliente')
  cliente: number;

  /** Comuna. */
  @Referencia('una comuna', { opcional: true })
  sector?: number | null;

  @SiONo()
  activo?: boolean;

  @SiONo()
  principal?: boolean;

  @Texto(160, { opcional: true })
  sucursal?: string | null;

  @Texto(80, { opcional: true })
  coordenadas?: string | null;
}
