import { Module } from '@nestjs/common';

import { PagosController, PagosProveedoresController, TransferenciasController } from './finanzas.controller';
import { PagosProveedoresService } from './pagos-proveedores.service';
import { PagosService } from './pagos.service';
import { TransferenciasService } from './transferencias.service';

@Module({
  controllers: [PagosController, TransferenciasController, PagosProveedoresController],
  providers: [PagosService, TransferenciasService, PagosProveedoresService],
})
export class FinanzasModule {}
