import { Controller, Get, Module, NotFoundException, Param, Query } from '@nestjs/common';

import { FINANZAS, Roles } from '../auth';
import { MetricasService } from './metricas.service';
import { calcularPeriodo } from './periodo';

const SECCIONES = {
  resumen: 'resumen',
  ventas: 'ventas',
  productos: 'productosVendidos',
  bodega: 'bodega',
  despachos: 'despachos',
  finanzas: 'finanzas',
} as const;

/** `/api/metricas/{seccion}/?periodo=mes` o `?desde=&hasta=`, con el "hasta" incluido. */
@Roles(...FINANZAS)
@Controller('metricas')
export class MetricasController {
  constructor(private readonly metricas: MetricasService) {}

  @Get(':seccion')
  obtener(
    @Param('seccion') seccion: string,
    @Query('periodo') periodo?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    if (!Object.hasOwn(SECCIONES, seccion)) throw new NotFoundException('No encontrado.');
    return this.metricas[SECCIONES[seccion as keyof typeof SECCIONES]](
      calcularPeriodo({ periodo, desde, hasta }),
    );
  }
}

@Module({ controllers: [MetricasController], providers: [MetricasService] })
export class MetricasModule {}
