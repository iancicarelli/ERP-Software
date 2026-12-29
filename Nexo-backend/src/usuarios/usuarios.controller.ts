import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';

import { AuthenticatedUser, CurrentUser, Roles, SinDemo } from '../auth';
import { paginated, Pagination, PaginationParams } from '../common';
import { PasswordDto, UsuarioCreateDto, UsuarioUpdateDto } from './dto/usuario.dto';
import { UsuariosService } from './usuarios.service';

/**
 * `/api/usuarios/` — cuentas y roles.
 *
 * No hay DELETE: borrar a alguien dejaría sin autor las notas que escribió. Se
 * desactiva.
 */
@Roles('admin')
@SinDemo()
@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuarios: UsuariosService) {}

  @Get()
  async listar(@Pagination() pagina: PaginationParams) {
    const [count, resultados] = await this.usuarios.listar(pagina);
    return paginated(count, resultados);
  }

  @Post()
  crear(@Body() dto: UsuarioCreateDto) {
    return this.usuarios.crear(dto);
  }

  @Patch(':id')
  actualizar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UsuarioUpdateDto,
    @CurrentUser() actual: AuthenticatedUser,
  ) {
    return this.usuarios.actualizar(id, dto, actual);
  }

  @Post(':id/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  cambiarPassword(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PasswordDto,
    @CurrentUser() actual: AuthenticatedUser,
  ): Promise<void> {
    return this.usuarios.cambiarPassword(id, dto.password, actual);
  }
}
