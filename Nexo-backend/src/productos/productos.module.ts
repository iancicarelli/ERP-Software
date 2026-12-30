import { Module } from '@nestjs/common';

import { CategoriasController } from '../categorias/categorias.controller';
import { InventarioController } from '../inventario/inventario.controller';
import { InventarioService } from '../inventario/inventario.service';
import { ProductosController } from './productos.controller';
import { ProductosService } from './productos.service';

@Module({
  controllers: [ProductosController, CategoriasController, InventarioController],
  providers: [ProductosService, InventarioService],
})
export class ProductosModule {}
