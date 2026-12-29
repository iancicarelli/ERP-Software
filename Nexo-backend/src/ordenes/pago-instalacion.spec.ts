import { Prisma } from '@prisma/client';

it('una orden nueva nace con la instalación sin pagar', () => {
  const orden = Prisma.dmmf.datamodel.models.find((m) => m.name === 'OrdenTrabajo');
  expect(orden?.fields.find((f) => f.name === 'pago_instalacion')?.default).toBe(false);
});
