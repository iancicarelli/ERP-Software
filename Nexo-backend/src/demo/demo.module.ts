import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AuthModule, AuthService, Limite, Public, TokenPair } from '../auth';
import { diaDeCalendarioEn, hoy, inicioDelDia, sumarDias, UnoDe } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { PERFILES_DEMO } from './perfiles';
import { esBaseDemo, reiniciarDemo } from './reinicio';

export const HORA_DE_REINICIO = 4;

export class EntrarDto {
  @UnoDe(PERFILES_DEMO.map((p) => p.username))
  perfil: string;
}

/** Las próximas 04:00 en `DASHBOARD_TIMEZONE`, también en los cambios de hora. */
export function proximoReinicio(ahora: Date): Date {
  const dia = diaDeCalendarioEn(process.env.DASHBOARD_TIMEZONE || undefined, ahora);
  // Se prueban tres horas porque, la noche del cambio de hora, el día no empieza
  // a la misma distancia de las 04:00.
  const aLas4 = (d: Date): Date => {
    const opciones = [4, 3, 5].map((h) => new Date(inicioDelDia(d).getTime() + h * 3_600_000));
    return opciones.find((c) => horaDe(c) === HORA_DE_REINICIO) ?? opciones[0];
  };
  const deHoy = aLas4(dia);
  return deHoy > ahora ? deHoy : aLas4(sumarDias(dia, 1));
}

const horaDe = (instante: Date): number =>
  Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: process.env.DASHBOARD_TIMEZONE || 'America/Santiago',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(instante),
  );

@Injectable()
export class DemoService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(DemoService.name);
  private espera?: NodeJS.Timeout;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  get activa(): boolean {
    return this.config.get('AUTH_MODE') === 'demo';
  }

  /** Con datos de una empresa en la base, el modo demo no arranca. */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.activa) return;
    if (!(await esBaseDemo(this.prisma))) {
      throw new Error(
        'AUTH_MODE=demo necesita una base creada como demo, y esta no lo es. Usa AUTH_MODE=strict ' +
          'para trabajar con estos datos, o apunta DATABASE_URL a una base nueva y vacía.',
      );
    }
    this.programar();
  }

  onApplicationShutdown(): void {
    clearTimeout(this.espera);
  }

  private programar(): void {
    const cuando = proximoReinicio(new Date());
    this.espera = setTimeout(() => void this.reiniciar(), cuando.getTime() - Date.now());
    this.espera.unref();
    this.logger.log(`Demo: próximo reinicio ${cuando.toISOString()}`);
  }

  private async reiniciar(): Promise<void> {
    try {
      await reiniciarDemo(this.prisma);
      this.logger.log(`Demo reiniciada con los datos del ${hoy().toISOString().slice(0, 10)}`);
    } catch (error) {
      this.logger.error('No se pudo reiniciar la demo: siguen los datos anteriores.', (error as Error).stack);
    } finally {
      this.programar();
    }
  }

  perfiles() {
    this.exigirDemo();
    return {
      perfiles: PERFILES_DEMO.map(({ username, nombre, rol, puede }) => ({ perfil: username, nombre, rol, puede })),
      reinicio: `${String(HORA_DE_REINICIO).padStart(2, '0')}:00`,
    };
  }

  entrar(perfil: string): Promise<TokenPair> {
    this.exigirDemo();
    return this.auth.entrarComo(perfil);
  }

  private exigirDemo(): void {
    if (!this.activa) throw new NotFoundException('No encontrado.');
  }
}

/** `/api/demo/`. Con `AUTH_MODE=strict` responde 404, como si no existiera. */
@Public()
@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Get('perfiles')
  perfiles() {
    return this.demo.perfiles();
  }

  @Limite('entradas a la demo', 10, 60 * 60)
  @Post('entrar')
  @HttpCode(200)
  entrar(@Body() dto: EntrarDto) {
    return this.demo.entrar(dto.perfil);
  }
}

@Module({ imports: [AuthModule], controllers: [DemoController], providers: [DemoService] })
export class DemoModule {}
