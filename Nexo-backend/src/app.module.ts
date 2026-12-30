import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { AuthModule } from './auth/auth.module';
import { ClientesModule } from './clientes/clientes.module';
import { ComprasModule } from './compras/compras.module';
import { envValidationSchema } from './config/env.validation';
import { DemoModule } from './demo/demo.module';
import { DespachosModule } from './despachos/despachos.module';
import { DireccionesModule } from './direcciones/direcciones.module';
import { FinanzasModule } from './finanzas/finanzas.module';
import { HealthModule } from './health/health.module';
import { InicioModule } from './inicio/inicio.module';
import { MetricasModule } from './metricas/metricas.module';
import { PedidosModule } from './pedidos/pedidos.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProductosModule } from './productos/productos.module';
import { UsuariosModule } from './usuarios/usuarios.module';
import { WebpayModule } from './webpay/webpay.module';
import { ZonasModule } from './zonas/zonas.module';

/** Raíz de la aplicación: un módulo por área del negocio. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Dentro de Docker el entorno lo inyecta compose; el archivo es para
      // correr el backend fuera del contenedor.
      envFilePath: ['.env'],
      validationSchema: envValidationSchema,
      validationOptions: {
        // Reporta todas las variables mal de una vez, no de a una.
        abortEarly: false,
      },
    }),
    PrismaModule,
    // AuthModule registra el `JwtAuthGuard` como APP_GUARD: desde acá, todo
    // módulo que se sume queda protegido salvo que se marque con `@Public()`, y
    // el `RolesGuard`: sin `@Roles()`, una ruta responde 403.
    AuthModule,
    DemoModule,
    InicioModule,
    ProductosModule,
    ComprasModule,
    ClientesModule,
    DireccionesModule,
    ZonasModule,
    PedidosModule,
    DespachosModule,
    FinanzasModule,
    WebpayModule,
    MetricasModule,
    UsuariosModule,
    HealthModule,
  ],
})
export class AppModule {}
