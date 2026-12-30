import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';

export const LIMITE_KEY = 'nexo:limite';

interface DefinicionDeLimite {
  que: string;
  maximo: number;
  segundos: number;
}

/** Cuántas veces puede llamar a esta ruta una misma IP. */
export const Limite = (que: string, maximo: number, segundos: number) =>
  SetMetadata(LIMITE_KEY, { que, maximo, segundos } satisfies DefinicionDeLimite);

/** En la demo, toda la API: 240 solicitudes por minuto y por IP. */
const GENERAL_DEMO: DefinicionDeLimite = { que: 'solicitudes', maximo: 240, segundos: 60 };
/** Contraseñas equivocadas, en cualquier modo. */
const FALLOS_DE_LOGIN: DefinicionDeLimite = { que: 'intentos fallidos', maximo: 5, segundos: 15 * 60 };

const MAX_CLAVES = 10_000;

/**
 * Contadores en memoria por ventana de tiempo. Alcanza mientras haya un solo
 * proceso de backend; con más de uno, cada cual contaría por su lado.
 */
@Injectable()
export class LimitesService {
  private readonly ventanas = new Map<string, { hasta: number; usos: number }>();

  /** Cuenta un uso. Lanza 429 si ya no quedaban. */
  usar(ip: string, limite: DefinicionDeLimite): void {
    this.comprobar(ip, limite);
    const clave = `${limite.que}|${ip}`;
    const ventana = this.vigente(clave);
    if (ventana) {
      ventana.usos += 1;
      return;
    }
    if (this.ventanas.size >= MAX_CLAVES) this.limpiar();
    this.ventanas.set(clave, { hasta: Date.now() + limite.segundos * 1000, usos: 1 });
  }

  /** Lanza 429 si se llegó al máximo, sin contar un uso nuevo. */
  comprobar(ip: string, limite: DefinicionDeLimite): void {
    const ventana = this.vigente(`${limite.que}|${ip}`);
    if (!ventana || ventana.usos < limite.maximo) return;
    const minutos = Math.max(1, Math.ceil((ventana.hasta - Date.now()) / 60_000));
    throw new HttpException(
      `Demasiadas ${limite.que === 'intentos fallidos' ? 'contraseñas equivocadas' : limite.que}. ` +
        `Vuelve a probar en ${minutos} minuto${minutos === 1 ? '' : 's'}.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** Antes de mirar la contraseña. Lanza 429 si ya no quedan intentos. */
  contarIntento = (ip: string): void => this.usar(ip, FALLOS_DE_LOGIN);

  /** La contraseña era correcta, o no se llegó a mirar: ese intento no cuenta. */
  devolverIntento(ip: string): void {
    const clave = `${FALLOS_DE_LOGIN.que}|${ip}`;
    const ventana = this.vigente(clave);
    if (!ventana) return;
    ventana.usos -= 1;
    if (ventana.usos <= 0) this.ventanas.delete(clave);
  }

  /** Empieza de cero. */
  olvidar(): void {
    this.ventanas.clear();
  }

  private vigente(clave: string) {
    const ventana = this.ventanas.get(clave);
    if (ventana && ventana.hasta > Date.now()) return ventana;
    this.ventanas.delete(clave);
    return undefined;
  }

  private limpiar(): void {
    for (const clave of [...this.ventanas.keys()]) this.vigente(clave);
    // Todas vigentes: sale la más vieja, para no crecer sin fin.
    const [primera] = this.ventanas.keys();
    if (this.ventanas.size >= MAX_CLAVES && primera !== undefined) this.ventanas.delete(primera);
  }
}

@Injectable()
export class LimiteGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limites: LimitesService,
    private readonly config: ConfigService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const { ip = 'desconocida', path } = context
      .switchToHttp()
      .getRequest<{ ip?: string; path?: string }>();
    // El control de salud lo llama Docker cada pocos segundos.
    if (this.config.get('AUTH_MODE') === 'demo' && !path?.startsWith('/api/health')) {
      this.limites.usar(ip, GENERAL_DEMO);
    }
    const limite = this.reflector.get<DefinicionDeLimite | undefined>(LIMITE_KEY, context.getHandler());
    if (limite) this.limites.usar(ip, limite);
    return true;
  }
}
