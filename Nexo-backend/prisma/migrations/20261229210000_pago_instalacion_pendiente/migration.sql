-- Una orden nueva nace con la instalación sin pagar. Solo cambia el valor por
-- defecto: las órdenes que ya existen quedan como están.
ALTER TABLE "ordenes_trabajo" ALTER COLUMN "pago_instalacion" SET DEFAULT false;
