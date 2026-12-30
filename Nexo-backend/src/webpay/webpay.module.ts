import { Module } from '@nestjs/common';

import { ConfiguracionWebpay } from './configuracion';
import { Transbank } from './transbank';
import { EnlacesController, PagarController, ReembolsosController } from './webpay.controller';
import { WebpayService } from './webpay.service';

@Module({
  controllers: [PagarController, EnlacesController, ReembolsosController],
  providers: [ConfiguracionWebpay, Transbank, WebpayService],
  exports: [ConfiguracionWebpay],
})
export class WebpayModule {}
