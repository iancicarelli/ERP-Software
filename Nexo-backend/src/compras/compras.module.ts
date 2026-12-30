import { Module } from '@nestjs/common';

import { ProveedoresController } from '../proveedores/proveedores.controller';
import { ComprasController, RecepcionesController } from './compras.controller';
import { ComprasService } from './compras.service';

@Module({
  controllers: [ComprasController, RecepcionesController, ProveedoresController],
  providers: [ComprasService],
})
export class ComprasModule {}
