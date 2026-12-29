import {
  ArgumentMetadata,
  Injectable,
  NotFoundException,
  ParseIntPipe,
} from '@nestjs/common';
import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * ============================================================================
 * Enteros que entran en la base
 * ----------------------------------------------------------------------------
 * Las columnas `Int` del schema son INT4 y `pagos.fiscal_year` es SmallInt. Un
 * entero mayor es válido para JavaScript, llega a Prisma y vuelve como un 500.
 * Cada puerta de entrada lo resuelve a su manera:
 *
 *   · cuerpo        → `@IsEntero()`, 400 con el nombre del campo;
 *   · id de ruta    → `IdPipe`, 404: ese registro no puede existir;
 *   · query params  → `FilterEngine`, ningún resultado.
 * ============================================================================
 */
export const INT4_MAX = 2_147_483_647;
export const INT4_MIN = -2_147_483_648;
export const SMALLINT_MAX = 32_767;
export const SMALLINT_MIN = -32_768;

export const MENSAJE_FUERA_DE_RANGO = 'El número está fuera del rango permitido.';

export const cabeEnInt4 = (n: number): boolean => n >= INT4_MIN && n <= INT4_MAX;

const cabeEnSmallInt = (n: number): boolean => n >= SMALLINT_MIN && n <= SMALLINT_MAX;

/**
 * Reemplaza a `@IsInt()` en los DTO: mismo `message` para lo que no es un
 * entero, y un mensaje propio para el que no entra en la columna.
 */
export function IsEntero(
  opciones: ValidationOptions & { message: string; smallint?: boolean },
): PropertyDecorator {
  const { smallint, message, ...resto } = opciones;
  const cabe = smallint ? cabeEnSmallInt : cabeEnInt4;

  return (objeto, propiedad) => {
    registerDecorator({
      name: 'esEntero',
      target: objeto.constructor,
      propertyName: propiedad as string,
      options: {
        ...resto,
        message: ({ value }) => {
          // Con `each`, `value` es la lista completa.
          const valores: unknown[] = Array.isArray(value) ? value : [value];
          return valores.every(Number.isInteger) ? MENSAJE_FUERA_DE_RANGO : message;
        },
      },
      validator: {
        validate: (valor: unknown) => Number.isInteger(valor) && cabe(valor as number),
      },
    });
  };
}

/** `:id` de una ruta. Lo que no es un número sigue siendo un 400. */
@Injectable()
export class IdPipe extends ParseIntPipe {
  override async transform(valor: string, metadata: ArgumentMetadata): Promise<number> {
    // Se mira antes de delegar: el `ValidationPipe` global ya lo pasó a número, y
    // uno de 25 dígitos se escribe `1e+25`, que `ParseIntPipe` rechaza con 400.
    const id = Number(valor);
    if (Number.isInteger(id) && !cabeEnInt4(id)) {
      throw new NotFoundException('No encontrado.');
    }
    return super.transform(valor, metadata);
  }
}
