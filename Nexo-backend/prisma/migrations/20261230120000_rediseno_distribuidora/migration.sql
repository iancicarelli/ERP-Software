-- Rediseño: de proveedor de internet y TV a distribuidora.
--
-- No borra datos. Las tablas que dejan de usarse pasan al esquema `anterior`, y las
-- columnas que se quitan de `clientes` y `direcciones` se copian antes ahí mismo.

CREATE SCHEMA IF NOT EXISTS "anterior";

CREATE TABLE "anterior"."clientes" AS TABLE "clientes";
CREATE TABLE "anterior"."direcciones" AS TABLE "direcciones";

-- El técnico pasa a llamarse repartidor. Las cuentas conservan su rol.
ALTER TYPE "Rol" RENAME VALUE 'tecnico' TO 'repartidor';
ALTER TYPE "Rol" ADD VALUE 'bodega';

-- Los vínculos de las tablas archivadas se sueltan: los identificadores quedan
-- como dato, pero no impiden borrar un cliente o un usuario.
ALTER TABLE "notas_orden" DROP CONSTRAINT "notas_orden_added_by_id_fkey";
ALTER TABLE "notas_orden" DROP CONSTRAINT "notas_orden_orden_trabajo_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_sector_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_zona_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_tecnico_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_vendedor_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_causa_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_estado_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_direccion_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_servicio_id_fkey";
ALTER TABLE "ordenes_trabajo" DROP CONSTRAINT "ordenes_trabajo_cliente_id_fkey";
ALTER TABLE "servicios" DROP CONSTRAINT "servicios_elemento_id_fkey";
ALTER TABLE "servicios" DROP CONSTRAINT "servicios_direccion_id_fkey";
ALTER TABLE "servicios" DROP CONSTRAINT "servicios_cliente_id_fkey";
ALTER TABLE "clientes" DROP CONSTRAINT "clientes_causa_de_baja_id_fkey";
ALTER TABLE "tecnicos" DROP CONSTRAINT "tecnicos_usuario_id_fkey";
ALTER TABLE "vendedores" DROP CONSTRAINT "vendedores_usuario_id_fkey";

ALTER TABLE "elementos" SET SCHEMA "anterior";
ALTER TABLE "servicios_orden" SET SCHEMA "anterior";
ALTER TABLE "estados_orden" SET SCHEMA "anterior";
ALTER TABLE "causas_orden" SET SCHEMA "anterior";
ALTER TABLE "causas_baja" SET SCHEMA "anterior";
ALTER TABLE "vendedores" SET SCHEMA "anterior";
ALTER TABLE "tecnicos" SET SCHEMA "anterior";
ALTER TABLE "servicios" SET SCHEMA "anterior";
ALTER TABLE "ordenes_trabajo" SET SCHEMA "anterior";
ALTER TABLE "notas_orden" SET SCHEMA "anterior";

-- CreateEnum
CREATE TYPE "Unidad" AS ENUM ('unidad', 'caja', 'metro', 'saco');

-- CreateEnum
CREATE TYPE "TipoMovimiento" AS ENUM ('entrada', 'salida', 'ajuste');

-- CreateEnum
CREATE TYPE "EstadoCompra" AS ENUM ('borrador', 'enviada', 'parcial', 'recibida', 'anulada');

-- CreateEnum
CREATE TYPE "TipoCliente" AS ENUM ('persona', 'empresa');

-- CreateEnum
CREATE TYPE "EstadoPedido" AS ENUM ('borrador', 'confirmado', 'preparado', 'despachado', 'entregado', 'anulado');

-- CreateEnum
CREATE TYPE "EstadoDespacho" AS ENUM ('programado', 'en_ruta', 'entregado', 'no_entregado', 'anulado');

-- DropIndex
DROP INDEX "clientes_rut_idx";

-- DropIndex
DROP INDEX "clientes_moroso_idx";

-- DropIndex
DROP INDEX "clientes_causa_de_baja_id_idx";

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "nombre" VARCHAR(160),
ADD COLUMN     "vehiculo" VARCHAR(80);

UPDATE "usuarios" u SET "nombre" = concat_ws(' ', p."nombre1", p."apellido1", p."apellido2")
FROM (SELECT "usuario_id", "nombre1", "apellido1", "apellido2" FROM "anterior"."tecnicos"
      UNION ALL
      SELECT "usuario_id", "nombre1", "apellido1", "apellido2" FROM "anterior"."vendedores") p
WHERE p."usuario_id" = u."id";

-- Nombre completo en un solo campo.
ALTER TABLE "clientes" ADD COLUMN "nombre" VARCHAR(330);
UPDATE "clientes" SET "nombre" =
  concat_ws(' ', NULLIF("nombre1", ''), NULLIF("nombre2", ''), NULLIF("nombre3", ''),
                 NULLIF("apellido1", ''), NULLIF("apellido2", ''));
ALTER TABLE "clientes" ALTER COLUMN "nombre" SET NOT NULL;

-- AlterTable
ALTER TABLE "clientes" DROP COLUMN "analogo",
DROP COLUMN "apellido1",
DROP COLUMN "apellido2",
DROP COLUMN "baja_por_morosidad",
DROP COLUMN "baja_por_renuncia",
DROP COLUMN "causa_de_baja_id",
DROP COLUMN "co_titular1",
DROP COLUMN "co_titular2",
DROP COLUMN "corte_poste",
DROP COLUMN "cpes_inactivos",
DROP COLUMN "cpes_todos",
DROP COLUMN "defontana",
DROP COLUMN "deuda",
DROP COLUMN "donacion",
DROP COLUMN "fecha_de_baja",
DROP COLUMN "krill",
DROP COLUMN "monto_total",
DROP COLUMN "moroso",
DROP COLUMN "moroso_desde",
DROP COLUMN "nombre1",
DROP COLUMN "nombre2",
DROP COLUMN "nombre3",
DROP COLUMN "por_instalar",
DROP COLUMN "rut_validado",
DROP COLUMN "zammad",
ADD COLUMN     "condicion_pago" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "contacto" VARCHAR(160),
ADD COLUMN     "giro" VARCHAR(120),
ADD COLUMN     "notas" TEXT,
ADD COLUMN     "tipo" "TipoCliente" NOT NULL DEFAULT 'persona',
ADD COLUMN     "vendedor_id" INTEGER,
ALTER COLUMN "activo" SET DEFAULT true;

-- AlterTable
ALTER TABLE "direcciones" DROP COLUMN "contrato",
DROP COLUMN "monto";

-- AlterTable
ALTER TABLE "pagos" ADD COLUMN     "medio" VARCHAR(40),
ADD COLUMN     "pedido_id" INTEGER,
ADD COLUMN     "referencia" VARCHAR(80);

-- AlterTable
ALTER TABLE "transferencias" ADD COLUMN     "pedido_id" INTEGER;

-- CreateTable
CREATE TABLE "instalacion" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "demo" BOOLEAN NOT NULL DEFAULT false,
    "reiniciada_en" TIMESTAMPTZ(6),

    CONSTRAINT "instalacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "actividades" (
    "id" SERIAL NOT NULL,
    "usuario_id" INTEGER,
    "texto" VARCHAR(240) NOT NULL,
    "ruta" VARCHAR(120),
    "fecha" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "actividades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categorias" (
    "id" SERIAL NOT NULL,
    "nombre" VARCHAR(80) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "categorias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "productos" (
    "id" SERIAL NOT NULL,
    "codigo" VARCHAR(40) NOT NULL,
    "nombre" VARCHAR(160) NOT NULL,
    "categoria_id" INTEGER NOT NULL,
    "proveedor_id" INTEGER,
    "marca" VARCHAR(80),
    "unidad" "Unidad" NOT NULL DEFAULT 'unidad',
    "precio" INTEGER NOT NULL DEFAULT 0,
    "costo" INTEGER NOT NULL DEFAULT 0,
    "stock" INTEGER NOT NULL DEFAULT 0,
    "reservado" INTEGER NOT NULL DEFAULT 0,
    "stock_minimo" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "productos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "movimientos_stock" (
    "id" SERIAL NOT NULL,
    "producto_id" INTEGER NOT NULL,
    "tipo" "TipoMovimiento" NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "stock_resultante" INTEGER NOT NULL,
    "motivo" VARCHAR(200) NOT NULL,
    "usuario_id" INTEGER,
    "compra_id" INTEGER,
    "pedido_id" INTEGER,
    "fecha" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "movimientos_stock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proveedores" (
    "id" SERIAL NOT NULL,
    "rut" VARCHAR(20) NOT NULL,
    "nombre" VARCHAR(160) NOT NULL,
    "giro" VARCHAR(120),
    "contacto" VARCHAR(120),
    "email" VARCHAR(254),
    "tel" VARCHAR(30),
    "condicion_pago" INTEGER NOT NULL DEFAULT 0,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "proveedores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compras" (
    "id" SERIAL NOT NULL,
    "proveedor_id" INTEGER NOT NULL,
    "estado" "EstadoCompra" NOT NULL DEFAULT 'borrador',
    "fecha" DATE NOT NULL,
    "fecha_esperada" DATE,
    "vencimiento" DATE,
    "notas" TEXT,
    "solicitada_por_id" INTEGER,
    "enviada_por_id" INTEGER,
    "enviada_en" TIMESTAMPTZ(6),
    "total" INTEGER NOT NULL DEFAULT 0,
    "pagado" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "compras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lineas_compra" (
    "id" SERIAL NOT NULL,
    "compra_id" INTEGER NOT NULL,
    "producto_id" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "recibido" INTEGER NOT NULL DEFAULT 0,
    "costo" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "lineas_compra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recepciones" (
    "id" SERIAL NOT NULL,
    "compra_id" INTEGER NOT NULL,
    "documento" VARCHAR(60),
    "notas" TEXT,
    "usuario_id" INTEGER,
    "fecha" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recepciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lineas_recepcion" (
    "id" SERIAL NOT NULL,
    "recepcion_id" INTEGER NOT NULL,
    "linea_compra_id" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,

    CONSTRAINT "lineas_recepcion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pagos_proveedor" (
    "id" SERIAL NOT NULL,
    "compra_id" INTEGER NOT NULL,
    "fecha" DATE NOT NULL,
    "monto" INTEGER NOT NULL,
    "medio" VARCHAR(40) NOT NULL,
    "referencia" VARCHAR(80),
    "usuario_id" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pagos_proveedor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pedidos" (
    "id" SERIAL NOT NULL,
    "cliente_id" INTEGER NOT NULL,
    "direccion_id" INTEGER,
    "retiro" BOOLEAN NOT NULL DEFAULT false,
    "vendedor_id" INTEGER,
    "estado" "EstadoPedido" NOT NULL DEFAULT 'borrador',
    "fecha" DATE NOT NULL,
    "fecha_comprometida" DATE,
    "vencimiento" DATE,
    "entregado_en" TIMESTAMPTZ(6),
    "notas" TEXT,
    "total" INTEGER NOT NULL DEFAULT 0,
    "pagado" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pedidos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lineas_pedido" (
    "id" SERIAL NOT NULL,
    "pedido_id" INTEGER NOT NULL,
    "producto_id" INTEGER NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precio" INTEGER NOT NULL,
    "costo" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "lineas_pedido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "despachos" (
    "id" SERIAL NOT NULL,
    "pedido_id" INTEGER NOT NULL,
    "repartidor_id" INTEGER,
    "vehiculo" VARCHAR(80),
    "fecha" DATE NOT NULL,
    "hora" VARCHAR(40),
    "estado" "EstadoDespacho" NOT NULL DEFAULT 'programado',
    "salida_en" TIMESTAMPTZ(6),
    "entregado_en" TIMESTAMPTZ(6),
    "recibe" VARCHAR(120),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "despachos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notas_despacho" (
    "id" SERIAL NOT NULL,
    "despacho_id" INTEGER NOT NULL,
    "nota" TEXT NOT NULL,
    "usuario_id" INTEGER,
    "fecha" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notas_despacho_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "actividades_fecha_idx" ON "actividades"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "categorias_nombre_key" ON "categorias"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "productos_codigo_key" ON "productos"("codigo");

-- CreateIndex
CREATE INDEX "productos_categoria_id_idx" ON "productos"("categoria_id");

-- CreateIndex
CREATE INDEX "productos_proveedor_id_idx" ON "productos"("proveedor_id");

-- CreateIndex
CREATE INDEX "movimientos_stock_producto_id_fecha_idx" ON "movimientos_stock"("producto_id", "fecha");

-- CreateIndex
CREATE INDEX "movimientos_stock_fecha_idx" ON "movimientos_stock"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "proveedores_rut_key" ON "proveedores"("rut");

-- CreateIndex
CREATE INDEX "compras_proveedor_id_idx" ON "compras"("proveedor_id");

-- CreateIndex
CREATE INDEX "compras_estado_idx" ON "compras"("estado");

-- CreateIndex
CREATE INDEX "compras_fecha_idx" ON "compras"("fecha");

-- CreateIndex
CREATE INDEX "lineas_compra_producto_id_idx" ON "lineas_compra"("producto_id");

-- CreateIndex
CREATE UNIQUE INDEX "lineas_compra_compra_id_producto_id_key" ON "lineas_compra"("compra_id", "producto_id");

-- CreateIndex
CREATE INDEX "recepciones_compra_id_idx" ON "recepciones"("compra_id");

-- CreateIndex
CREATE INDEX "recepciones_fecha_idx" ON "recepciones"("fecha");

-- CreateIndex
CREATE INDEX "lineas_recepcion_recepcion_id_idx" ON "lineas_recepcion"("recepcion_id");

-- CreateIndex
CREATE INDEX "lineas_recepcion_linea_compra_id_idx" ON "lineas_recepcion"("linea_compra_id");

-- CreateIndex
CREATE INDEX "pagos_proveedor_compra_id_idx" ON "pagos_proveedor"("compra_id");

-- CreateIndex
CREATE INDEX "pagos_proveedor_fecha_idx" ON "pagos_proveedor"("fecha");

-- CreateIndex
CREATE INDEX "pedidos_cliente_id_idx" ON "pedidos"("cliente_id");

-- CreateIndex
CREATE INDEX "pedidos_vendedor_id_idx" ON "pedidos"("vendedor_id");

-- CreateIndex
CREATE INDEX "pedidos_direccion_id_idx" ON "pedidos"("direccion_id");

-- CreateIndex
CREATE INDEX "pedidos_estado_idx" ON "pedidos"("estado");

-- CreateIndex
CREATE INDEX "pedidos_fecha_idx" ON "pedidos"("fecha");

-- CreateIndex
CREATE INDEX "lineas_pedido_producto_id_idx" ON "lineas_pedido"("producto_id");

-- CreateIndex
CREATE UNIQUE INDEX "lineas_pedido_pedido_id_producto_id_key" ON "lineas_pedido"("pedido_id", "producto_id");

-- CreateIndex
CREATE UNIQUE INDEX "despachos_pedido_id_key" ON "despachos"("pedido_id");

-- CreateIndex
CREATE INDEX "despachos_repartidor_id_idx" ON "despachos"("repartidor_id");

-- CreateIndex
CREATE INDEX "despachos_fecha_idx" ON "despachos"("fecha");

-- CreateIndex
CREATE INDEX "despachos_estado_idx" ON "despachos"("estado");

-- CreateIndex
CREATE INDEX "notas_despacho_despacho_id_idx" ON "notas_despacho"("despacho_id");

-- CreateIndex
CREATE INDEX "clientes_vendedor_id_idx" ON "clientes"("vendedor_id");

-- CreateIndex
CREATE INDEX "pagos_pedido_id_idx" ON "pagos"("pedido_id");

-- CreateIndex
CREATE INDEX "transferencias_pedido_id_idx" ON "transferencias"("pedido_id");

-- AddForeignKey
ALTER TABLE "actividades" ADD CONSTRAINT "actividades_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos" ADD CONSTRAINT "productos_categoria_id_fkey" FOREIGN KEY ("categoria_id") REFERENCES "categorias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos" ADD CONSTRAINT "productos_proveedor_id_fkey" FOREIGN KEY ("proveedor_id") REFERENCES "proveedores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "movimientos_stock" ADD CONSTRAINT "movimientos_stock_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compras" ADD CONSTRAINT "compras_proveedor_id_fkey" FOREIGN KEY ("proveedor_id") REFERENCES "proveedores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compras" ADD CONSTRAINT "compras_solicitada_por_id_fkey" FOREIGN KEY ("solicitada_por_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compras" ADD CONSTRAINT "compras_enviada_por_id_fkey" FOREIGN KEY ("enviada_por_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_compra" ADD CONSTRAINT "lineas_compra_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_compra" ADD CONSTRAINT "lineas_compra_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recepciones" ADD CONSTRAINT "recepciones_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recepciones" ADD CONSTRAINT "recepciones_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_recepcion" ADD CONSTRAINT "lineas_recepcion_recepcion_id_fkey" FOREIGN KEY ("recepcion_id") REFERENCES "recepciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_recepcion" ADD CONSTRAINT "lineas_recepcion_linea_compra_id_fkey" FOREIGN KEY ("linea_compra_id") REFERENCES "lineas_compra"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_compra_id_fkey" FOREIGN KEY ("compra_id") REFERENCES "compras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clientes" ADD CONSTRAINT "clientes_vendedor_id_fkey" FOREIGN KEY ("vendedor_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_direccion_id_fkey" FOREIGN KEY ("direccion_id") REFERENCES "direcciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_vendedor_id_fkey" FOREIGN KEY ("vendedor_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_pedido" ADD CONSTRAINT "lineas_pedido_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lineas_pedido" ADD CONSTRAINT "lineas_pedido_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "despachos" ADD CONSTRAINT "despachos_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "despachos" ADD CONSTRAINT "despachos_repartidor_id_fkey" FOREIGN KEY ("repartidor_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notas_despacho" ADD CONSTRAINT "notas_despacho_despacho_id_fkey" FOREIGN KEY ("despacho_id") REFERENCES "despachos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notas_despacho" ADD CONSTRAINT "notas_despacho_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pagos" ADD CONSTRAINT "pagos_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transferencias" ADD CONSTRAINT "transferencias_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Reglas que ningún error del código puede saltarse.
ALTER TABLE "productos" ADD CONSTRAINT "productos_stock_valido"
  CHECK ("stock" >= 0 AND "reservado" >= 0 AND "reservado" <= "stock" AND "stock_minimo" >= 0);
ALTER TABLE "productos" ADD CONSTRAINT "productos_montos_validos" CHECK ("precio" >= 0 AND "costo" >= 0);
ALTER TABLE "lineas_pedido" ADD CONSTRAINT "lineas_pedido_validas"
  CHECK ("cantidad" > 0 AND "precio" >= 0 AND "costo" >= 0);
ALTER TABLE "lineas_compra" ADD CONSTRAINT "lineas_compra_validas"
  CHECK ("cantidad" > 0 AND "costo" >= 0 AND "recibido" >= 0 AND "recibido" <= "cantidad");
ALTER TABLE "lineas_recepcion" ADD CONSTRAINT "lineas_recepcion_validas" CHECK ("cantidad" > 0);
ALTER TABLE "pagos_proveedor" ADD CONSTRAINT "pagos_proveedor_validos" CHECK ("monto" > 0);
ALTER TABLE "instalacion" ADD CONSTRAINT "instalacion_unica" CHECK ("id" = 1);
