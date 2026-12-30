-- CreateEnum
CREATE TYPE "EstadoWebpay" AS ENUM ('iniciada', 'confirmando', 'por_revisar', 'aprobada', 'rechazada', 'anulada', 'vencida', 'descartada', 'reembolsando', 'reembolsada');

-- AlterTable
ALTER TABLE "pedidos" ADD COLUMN     "codigo_pago" VARCHAR(40);

-- CreateTable
CREATE TABLE "transacciones_webpay" (
    "id" SERIAL NOT NULL,
    "pedido_id" INTEGER NOT NULL,
    "orden" VARCHAR(26) NOT NULL,
    "token" VARCHAR(64),
    "ambiente" VARCHAR(12) NOT NULL,
    "monto" INTEGER NOT NULL,
    "estado" "EstadoWebpay" NOT NULL DEFAULT 'iniciada',
    "autorizacion" VARCHAR(6),
    "tipo_pago" VARCHAR(4),
    "cuotas" INTEGER,
    "tarjeta" VARCHAR(4),
    "pago_id" INTEGER,
    "reembolso_por_id" INTEGER,
    "creada_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "intento_en" TIMESTAMPTZ(6),
    "revisada_en" TIMESTAMPTZ(6),
    "pagada_en" TIMESTAMPTZ(6),
    "reembolsada_en" TIMESTAMPTZ(6),

    CONSTRAINT "transacciones_webpay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "transacciones_webpay_orden_key" ON "transacciones_webpay"("orden");

-- CreateIndex
CREATE UNIQUE INDEX "transacciones_webpay_token_key" ON "transacciones_webpay"("token");

-- CreateIndex
CREATE UNIQUE INDEX "transacciones_webpay_pago_id_key" ON "transacciones_webpay"("pago_id");

-- CreateIndex
CREATE INDEX "transacciones_webpay_pedido_id_idx" ON "transacciones_webpay"("pedido_id");

-- CreateIndex
CREATE INDEX "transacciones_webpay_estado_idx" ON "transacciones_webpay"("estado");

-- CreateIndex
CREATE UNIQUE INDEX "pedidos_codigo_pago_key" ON "pedidos"("codigo_pago");

-- AddForeignKey
ALTER TABLE "transacciones_webpay" ADD CONSTRAINT "transacciones_webpay_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transacciones_webpay" ADD CONSTRAINT "transacciones_webpay_pago_id_fkey" FOREIGN KEY ("pago_id") REFERENCES "pagos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transacciones_webpay" ADD CONSTRAINT "transacciones_webpay_reembolso_por_id_fkey" FOREIGN KEY ("reembolso_por_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Regla que ningún error del código puede saltarse.
ALTER TABLE "transacciones_webpay" ADD CONSTRAINT "transacciones_webpay_monto_valido" CHECK ("monto" > 0);
