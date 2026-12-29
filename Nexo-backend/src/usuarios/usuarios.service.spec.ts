import { AuthenticatedUser } from '../auth';
import { PrismaService } from '../prisma/prisma.service';
import { UsuariosService } from './usuarios.service';

const ADMIN: AuthenticatedUser = { id: 1, username: 'admin', rol: 'admin', sid: 'sesion-1' };

function fila(id: number, rol: string, tecnico: { id: number } | null = null) {
  return {
    id,
    username: `u${id}`,
    email: null,
    rol,
    is_active: true,
    date_joined: new Date(0),
    tecnico: tecnico && { ...tecnico, nombre1: 'Ana', apellido1: 'Soto', apellido2: null },
  };
}

describe('UsuariosService', () => {
  const update = jest.fn();
  const create = jest.fn();
  const deleteMany = jest.fn();
  let usuario: ReturnType<typeof fila> | null;
  let tecnico: { usuario_id: number | null } | null;

  const servicio = new UsuariosService({
    usuario: {
      findUnique: () => Promise.resolve(usuario),
      count: () => Promise.resolve(usuario ? 1 : 0),
      update,
      create,
    },
    tecnico: { findUnique: () => Promise.resolve(tecnico) },
    sesion: { deleteMany },
    $transaction: (operaciones: Promise<unknown>[]) => Promise.all(operaciones),
  } as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    update.mockResolvedValue(fila(2, 'vendedor'));
    create.mockResolvedValue(fila(2, 'tecnico', { id: 5 }));
    usuario = fila(2, 'vendedor');
    tecnico = { usuario_id: null };
  });

  it('un admin no puede desactivarse ni quitarse el rol', async () => {
    usuario = fila(1, 'admin');

    await expect(servicio.actualizar(1, { is_active: false }, ADMIN)).rejects.toThrow();
    await expect(servicio.actualizar(1, { rol: 'finanzas' }, ADMIN)).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
  });

  it('desactivar cierra las sesiones; cambiar el correo no', async () => {
    await servicio.actualizar(2, { email: '' }, ADMIN);
    expect(deleteMany).not.toHaveBeenCalled();

    await servicio.actualizar(2, { is_active: false }, ADMIN);
    expect(deleteMany).toHaveBeenCalledWith({ where: { usuario_id: 2 } });
  });

  it('el rol técnico exige una ficha libre', async () => {
    const error = (promesa: Promise<unknown>) =>
      expect(promesa).rejects.toMatchObject({ response: { tecnico: [expect.any(String)] } });

    await error(servicio.actualizar(2, { rol: 'tecnico' }, ADMIN));

    tecnico = { usuario_id: 99 };
    await error(servicio.actualizar(2, { rol: 'tecnico', tecnico: 5 }, ADMIN));

    tecnico = null;
    await error(servicio.actualizar(2, { rol: 'tecnico', tecnico: 5 }, ADMIN));

    expect(update).not.toHaveBeenCalled();
  });

  it('al dejar de ser técnico se libera la ficha', async () => {
    usuario = fila(2, 'tecnico', { id: 5 });
    await servicio.actualizar(2, { rol: 'vendedor' }, ADMIN);

    expect(update.mock.calls[0][0].data).toMatchObject({
      rol: 'vendedor',
      tecnico: { disconnect: true },
    });
  });

  it('cambiar la contraseña cierra las otras sesiones y guarda un hash', async () => {
    await servicio.cambiarPassword(1, 'clave-nueva', ADMIN);

    expect(update.mock.calls[0][0].data.password).toMatch(/^\$argon2id\$/);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { usuario_id: 1, id: { not: 'sesion-1' } },
    });
  });

  it('la respuesta y el `select` no incluyen la contraseña', async () => {
    const creado = await servicio.crear({
      username: 'u2',
      password: 'clave-nueva',
      rol: 'tecnico',
      tecnico: 5,
    });

    expect(creado).toMatchObject({ rol: 'tecnico', tecnico: 5, tecnico_str: 'Ana Soto' });
    expect(create.mock.calls[0][0].select).not.toHaveProperty('password');
  });
});
