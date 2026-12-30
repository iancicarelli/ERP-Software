import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { nombreDelConstraint } from './errors/prisma-meta';

/**
 * Los errores de Prisma que causa quien usa la API, con forma de error por campo.
 *
 *   - valor repetido (P2002): 400 en el campo,
 *   - referencia que no existe (P2003): 400 en el campo, sin el sufijo `_id`.
 */
export function traducirErrorDePrisma(error: unknown): unknown {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return error;

  if (error.code === 'P2025') return new NotFoundException('No encontrado.');

  if (error.code === 'P2002') {
    const { target } = (error.meta ?? {}) as { target?: unknown };
    const campos = Array.isArray(target) ? target.map(String) : [];
    return new BadRequestException(
      campos.length > 0
        ? Object.fromEntries(campos.map((c) => [c, ['Ya existe un registro con este valor.']]))
        : { detail: 'Ya existe un registro con esos datos.' },
    );
  }

  if (error.code === 'P2003') {
    const campo = /_([a-z]+(?:_[a-z]+)*?)_id_fkey/.exec(nombreDelConstraint(error.meta))?.[1];
    return new BadRequestException(
      campo
        ? { [campo]: ['El registro indicado no existe.'] }
        : { detail: 'Uno de los registros indicados no existe.' },
    );
  }

  return error;
}

/** Borrado que otra tabla impide: 409 con el motivo. Si alguien lo borró antes, 404. */
export async function borrarOExplicar(borrar: Promise<unknown>, motivo: string): Promise<void> {
  try {
    await borrar;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === 'P2003' || error.code === 'P2014')
    ) {
      throw new ConflictException(motivo);
    }
    throw traducirErrorDePrisma(error);
  }
}
