import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from './auth.types';

/**
 * ============================================================================
 * Sesiones de demostración — modo `AUTH_MODE=demo`
 * ----------------------------------------------------------------------------
 * Deja entrar SIN login para poder recorrer la maqueta, pero no para siempre:
 * cada visitante recibe un presupuesto (N requests / T minutos) y cuando se le
 * acaba, el backend vuelve a responder 401 y el frontend cae a `/login`, que
 * sigue funcionando exactamente igual que antes.
 *
 * **Esto NO es autenticación.** Es lo contrario: una puerta abierta con un
 * temporizador. Por eso el default de `AUTH_MODE` es `strict` y por eso el
 * modo demo se niega a arrancar con `NODE_ENV=production` (ver
 * `env.validation.ts`).
 *
 * ── Por qué el estado vive en memoria ────────────────────────────────────────
 * Un contador por visitante en Postgres sería un INSERT por request sobre la
 * tabla más caliente de la app —el dashboard hace ~37 requests por carga— para
 * datos que no importa perder: si el backend se reinicia, el visitante
 * simplemente estrena presupuesto. Con un solo contenedor de backend (que es
 * lo que levanta `docker-compose.yml`) el Map alcanza. El día que haya dos
 * réplicas detrás de un balanceador, esto se muda a Redis o el visitante ve el
 * contador saltar entre réplicas.
 *
 * ── Quién es "un visitante" ─────────────────────────────────────────────────
 * La clave sale del header `X-Demo-Session`, que el frontend genera una vez por
 * navegador y guarda en `localStorage`. **No se puede usar la IP**: el frontend
 * es Reflex y llama a la API server-side, así que todos los navegadores del
 * mundo llegarían acá con la IP del contenedor `frontend` y compartirían un
 * único presupuesto. La IP queda igual como fallback para quien pegue con curl
 * sin mandar el header.
 * ============================================================================
 */
/** Presupuesto que le queda a un visitante. Vive solo en memoria. */
interface Registro {
  /** Epoch ms en el que la sesión deja de valer, se hayan gastado requests o no. */
  expiraEn: number;
  /** Requests que le quedan antes de exigir login. */
  restantes: number;
}

@Injectable()
export class DemoSessionService {
  private readonly logger = new Logger(DemoSessionService.name);

  /** clave de visitante → presupuesto restante. */
  private readonly sesiones = new Map<string, Registro>();

  /**
   * Tope de sesiones vivas. Sin él, un cliente que mande un `X-Demo-Session`
   * distinto por request haría crecer el Map sin límite: cada entrada es
   * chica, pero son infinitas. Al llegar al tope se barren las vencidas y, si
   * aun así no entra, se descarta la más vieja (LRU pobre pero suficiente).
   */
  private static readonly MAX_SESIONES = 5_000;

  /** Usuario al que se le atribuye lo que escriba la demo. Se resuelve una vez. */
  private usuarioCache: AuthenticatedUser | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  get habilitado(): boolean {
    return this.config.get<string>('AUTH_MODE') === 'demo';
  }

  private get maxRequests(): number {
    return Number(this.config.get<number>('DEMO_SESSION_MAX_REQUESTS') ?? 300);
  }

  private get ttlMs(): number {
    return Number(this.config.get<number>('DEMO_SESSION_TTL_MINUTES') ?? 15) * 60_000;
  }

  /**
   * Gasta un request del presupuesto del visitante y devuelve lo que le queda.
   *
   * Lanza `UnauthorizedException` cuando se acabó **cualquiera** de los dos
   * límites: el que se agote primero manda. El `detail` está redactado para que
   * el usuario entienda que no es un error sino el final de la demo.
   */
  consumir(clave: string): { requestsRestantes: number; segundosRestantes: number } {
    const ahora = Date.now();
    const registro = this.sesiones.get(clave);

    if (!registro) {
      this.hacerLugar(ahora);
      this.sesiones.set(clave, {
        expiraEn: ahora + this.ttlMs,
        restantes: this.maxRequests - 1,
      });
      return {
        requestsRestantes: this.maxRequests - 1,
        segundosRestantes: Math.ceil(this.ttlMs / 1000),
      };
    }

    if (registro.expiraEn <= ahora) {
      // Se borra: el visitante que vuelva después de loguearse no arrastra una
      // entrada muerta, y el Map no acumula sesiones vencidas.
      this.sesiones.delete(clave);
      throw this.expirada('se cumplieron los minutos de la sesión de demostración');
    }

    if (registro.restantes <= 0) {
      throw this.expirada('se agotaron los requests de la sesión de demostración');
    }

    registro.restantes -= 1;

    return {
      requestsRestantes: registro.restantes,
      segundosRestantes: Math.ceil((registro.expiraEn - ahora) / 1000),
    };
  }

  /**
   * Usuario con el que se firma lo que escriba la demo (`added_by` de las notas
   * de orden sale de acá vía `@CurrentUser()`).
   *
   * **Tiene que existir en la BD**: `notas_orden.added_by_id` es una FK, así que
   * un id inventado haría fallar el POST de una nota con un error de Prisma
   * incomprensible. Se busca por `DEMO_USERNAME` y, si no está, se cae al
   * `admin` sembrado. Si no hay ningún usuario, el mensaje dice qué correr.
   */
  async usuario(): Promise<AuthenticatedUser> {
    if (this.usuarioCache) return this.usuarioCache;

    const username = this.config.get<string>('DEMO_USERNAME')?.trim() || 'demo';

    const encontrado =
      (await this.prisma.usuario.findUnique({ where: { username } })) ??
      (await this.prisma.usuario.findFirst({ orderBy: { id: 'asc' } }));

    if (!encontrado) {
      throw new UnauthorizedException({
        detail:
          'El modo demo está encendido pero no hay ningún usuario en la base. ' +
          'Corré `docker compose exec backend npm run prisma:seed`.',
      });
    }

    if (encontrado.username !== username) {
      this.logger.warn(
        `No existe el usuario "${username}": la demo escribe como "${encontrado.username}". ` +
          'Corré el seed para crear el usuario de demostración.',
      );
    }

    this.usuarioCache = {
      id: encontrado.id,
      username: encontrado.username,
      // El visitante anónimo recorre todo menos lo marcado con `@SinDemo()`,
      // sea cual sea el rol guardado.
      rol: 'admin',
      sid: null,
    };
    return this.usuarioCache;
  }

  /**
   * 401 con forma DRF, igual que el resto del guard: el frontend solo dispara
   * su flujo de "andá a loguearte" con **401** (ROADMAP §3.3).
   */
  private expirada(motivo: string): UnauthorizedException {
    return new UnauthorizedException({
      detail: `La sesión de demostración terminó: ${motivo}. Iniciá sesión para seguir.`,
    });
  }

  /** Barre las vencidas y, si el Map sigue lleno, tira la entrada más vieja. */
  private hacerLugar(ahora: number): void {
    if (this.sesiones.size < DemoSessionService.MAX_SESIONES) return;

    for (const [clave, registro] of this.sesiones) {
      if (registro.expiraEn <= ahora) this.sesiones.delete(clave);
    }

    if (this.sesiones.size >= DemoSessionService.MAX_SESIONES) {
      // Los Map de JS iteran en orden de inserción: el primero es el más viejo.
      const masVieja = this.sesiones.keys().next();
      if (!masVieja.done) this.sesiones.delete(masVieja.value);
    }
  }
}
