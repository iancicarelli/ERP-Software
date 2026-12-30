import { Module } from '@nestjs/common';

import { WebpayModule } from '../webpay/webpay.module';
import { PedidosController } from './pedidos.controller';
import { PedidosService } from './pedidos.service';

@Module({ imports: [WebpayModule], controllers: [PedidosController], providers: [PedidosService] })
export class PedidosModule {}
