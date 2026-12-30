import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { getMetadataStorage, validateSync } from 'class-validator';

import { ClienteWriteDto } from '../clientes/dto/cliente.dto';
import { DireccionWriteDto } from '../direcciones/dto/direccion.dto';
import { LineaCompraDto } from '../compras/compra.dto';
import { DespachoCreateDto } from '../despachos/despacho.dto';
import { AsociarDto, PagoCreateDto, PagoProveedorDto } from '../finanzas/cobro.dto';
import { AjusteDto } from '../inventario/ajuste.dto';
import { LineaPedidoDto, PedidoWriteDto } from '../pedidos/pedido.dto';
import { ProductoWriteDto } from '../productos/producto.dto';
import { BulkActionDto } from './bulk';
import { IdPipe, INT4_MAX, MENSAJE_FUERA_DE_RANGO } from './enteros';
import { ImportPagoDto, ImportTransferenciaDto } from './import';

/**
 * Las columnas `Int` del schema son INT4. Un entero que no entra llegaba a
 * Prisma y volvía como 500: acá se cubren las tres puertas de entrada (cuerpo,
 * id de ruta y, en `filter-engine.spec.ts`, los filtros).
 */
const DTOS = {
  ClienteWriteDto,
  DireccionWriteDto,
  ProductoWriteDto,
  AjusteDto,
  LineaCompraDto,
  PedidoWriteDto,
  LineaPedidoDto,
  DespachoCreateDto,
  PagoCreateDto,
  AsociarDto,
  PagoProveedorDto,
  BulkActionDto,
  ImportPagoDto,
  ImportTransferenciaDto,
};

/** Los campos enteros de un DTO, leídos de sus decoradores. */
function camposEnteros(dto: new () => object): string[] {
  const metadatos = getMetadataStorage().getTargetValidationMetadatas(dto, '', false, false);
  return [
    ...new Set(
      metadatos
        .filter((m) => m.name === 'isInt' || m.name === 'esEntero')
        .map((m) => m.propertyName),
    ),
  ];
}

const CASOS = Object.entries(DTOS).flatMap(([nombre, dto]) =>
  camposEnteros(dto).map((campo) => [nombre, campo, dto] as const),
);

function mensajes(dto: new () => object, campo: string, valor: unknown): string[] {
  const entrada = { [campo]: campo === 'selected_ids' ? [1, valor] : valor };
  const error = validateSync(plainToInstance(dto, entrada)).find((e) => e.property === campo);
  return Object.values(error?.constraints ?? {});
}

describe('enteros en el cuerpo', () => {
  it('encuentra los campos enteros de todos los DTO', () => {
    expect(new Set(CASOS.map(([nombre]) => nombre))).toEqual(new Set(Object.keys(DTOS)));
  });

  it.each(CASOS)('%s.%s rechaza lo que no entra en la columna', (_nombre, campo, dto) => {
    expect(mensajes(dto, campo, INT4_MAX + 1)).toEqual([MENSAJE_FUERA_DE_RANGO]);
    expect(mensajes(dto, campo, 1e300)).toEqual([MENSAJE_FUERA_DE_RANGO]);
  });

  it('acepta el máximo de la columna', () => {
    expect(mensajes(ClienteWriteDto, 'condicion_pago', INT4_MAX)).toEqual([]);
  });

  it('`fiscal_year` es SmallInt: su tope es 32767', () => {
    expect(mensajes(ImportPagoDto, 'fiscal_year', 32_767)).toEqual([]);
    expect(mensajes(ImportPagoDto, 'fiscal_year', 32_768)).toEqual([MENSAJE_FUERA_DE_RANGO]);
  });

  it('un decimal conserva el mensaje propio del campo', () => {
    expect(mensajes(ClienteWriteDto, 'condicion_pago', 1.5)).toContain('Debe ser un número entero.');
  });
});

describe('IdPipe', () => {
  const pipe = new IdPipe();
  const meta = { type: 'param' as const, data: 'id' };

  it('deja pasar un id normal', async () => {
    await expect(pipe.transform('42', meta)).resolves.toBe(42);
  });

  it.each(['2147483648', '-2147483649', '10000000000000000000000000'])(
    '%s no puede existir: 404',
    async (id) => {
      await expect(pipe.transform(id, meta)).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it('lo que no es un número sigue siendo 400', async () => {
    await expect(pipe.transform('abc', meta)).rejects.toMatchObject({ status: 400 });
  });
});
