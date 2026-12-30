import { Body, Controller, HttpCode, HttpStatus, Ip, Post, UnauthorizedException } from '@nestjs/common';

import { AuthService } from './auth.service';
import { TokenPair } from './auth.types';
import { TokenObtainDto, TokenRefreshDto, TokenVerifyDto } from './dto/token.dto';
import { LimitesService } from './limites';
import { Public } from './public.decorator';

/**
 * ============================================================================
 * `/api/token/*` — los endpoints de SimpleJWT (ROADMAP §3.3) más `logout`
 * ----------------------------------------------------------------------------
 * `@Public()` a nivel de clase: es el único controlador al que se puede llegar
 * sin token, por definición.
 *
 * `@HttpCode(200)` en todos: Nest responde 201 a los POST por defecto, y el
 * frontend compara contra 200 exacto en `do_login`, `do_refresh` y
 * `verify_token` — un 201 lo leería como "credenciales incorrectas".
 * ============================================================================
 */
@Public()
@Controller('token')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limites: LimitesService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: TokenObtainDto, @Ip() ip: string): Promise<TokenPair> {
    // Antes de mirar la contraseña: si no, una ráfaga entera alcanza a pasar.
    this.limites.contarIntento(ip);
    try {
      const tokens = await this.auth.login(dto.username, dto.password);
      this.limites.devolverIntento(ip);
      return tokens;
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) this.limites.devolverIntento(ip);
      throw error;
    }
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: TokenRefreshDto): Promise<TokenPair> {
    return this.auth.refresh(dto.refresh);
  }

  /** Público: con el access vencido también hay que poder cerrar la sesión. */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(@Body() dto: TokenRefreshDto): Promise<Record<string, never>> {
    return this.auth.logout(dto.refresh);
  }

  /** Devuelve `{}`: al frontend solo le importa el status (200 vs 401). */
  @Post('verify')
  @HttpCode(HttpStatus.OK)
  verify(@Body() dto: TokenVerifyDto): Promise<Record<string, never>> {
    return this.auth.verify(dto.token);
  }
}
