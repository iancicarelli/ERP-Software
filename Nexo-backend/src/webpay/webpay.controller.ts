import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';

import { AuthenticatedUser, COBRANZA, CurrentUser, FINANZAS, Limite, Public, Roles } from '../auth';
import { IdPipe, Texto } from '../common';
import { WebpayService } from './webpay.service';

/** Los nombres son los de Transbank. Cuáles llegan depende de lo que pasó. */
export class RetornoDto {
  @Texto(64, { opcional: true })
  token_ws?: string | null;

  @Texto(64, { opcional: true })
  TBK_TOKEN?: string | null;

  @Texto(26, { opcional: true })
  TBK_ORDEN_COMPRA?: string | null;
}

/** `/api/pagar/`: lo que usa el cliente, sin cuenta. Solo sirve con el código del enlace. */
@Public()
@Controller('pagar')
export class PagarController {
  constructor(private readonly webpay: WebpayService) {}

  @Limite('consultas de pago', 60, 60)
  @Get(':codigo')
  ver(@Param('codigo') codigo: string, @Query('orden') orden?: string) {
    return this.webpay.ver(codigo, typeof orden === 'string' ? orden : undefined);
  }

  @Limite('solicitudes de pago', 10, 10 * 60)
  @Post(':codigo/iniciar')
  @HttpCode(200)
  iniciar(@Param('codigo') codigo: string) {
    return this.webpay.iniciar(codigo);
  }

  @Limite('vueltas de Webpay', 30, 60)
  @Post('retorno')
  @HttpCode(200)
  retorno(@Body() dto: RetornoDto) {
    return this.webpay.retorno(dto);
  }
}

@Controller('pedidos')
export class EnlacesController {
  constructor(private readonly webpay: WebpayService) {}

  @Roles(...COBRANZA)
  @Post(':id/enlace-pago')
  @HttpCode(200)
  enlace(@Param('id', IdPipe) id: number) {
    return this.webpay.enlace(id);
  }
}

@Controller('pagos')
export class ReembolsosController {
  constructor(private readonly webpay: WebpayService) {}

  /** Devuelve el total a la tarjeta y quita el pago del pedido. */
  @Roles(...FINANZAS)
  @Post(':id/reembolso')
  @HttpCode(200)
  reembolsar(@Param('id', IdPipe) id: number, @CurrentUser() usuario: AuthenticatedUser) {
    return this.webpay.reembolsar(id, usuario);
  }
}
