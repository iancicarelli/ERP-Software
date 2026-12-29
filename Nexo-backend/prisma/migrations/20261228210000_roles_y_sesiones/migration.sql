-- CreateEnum
CREATE TYPE "Rol" AS ENUM ('admin', 'finanzas', 'vendedor', 'tecnico');

-- `is_staff` pasa a `rol`. Quien no era staff queda con el rol de menos
-- permisos: un administrador le asigna el que corresponda.
ALTER TABLE "usuarios" ADD COLUMN "rol" "Rol" NOT NULL DEFAULT 'tecnico';
UPDATE "usuarios" SET "rol" = 'admin' WHERE "is_staff";
ALTER TABLE "usuarios" DROP COLUMN "is_staff";

-- CreateTable
CREATE TABLE "sesiones" (
    "id" UUID NOT NULL,
    "usuario_id" INTEGER NOT NULL,
    "jti" UUID NOT NULL,
    "jti_anterior" UUID,
    "rotada_en" TIMESTAMPTZ(6),
    "creada_en" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expira_en" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sesiones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sesiones_usuario_id_idx" ON "sesiones"("usuario_id");

-- CreateIndex
CREATE INDEX "sesiones_expira_en_idx" ON "sesiones"("expira_en");

-- AddForeignKey
ALTER TABLE "sesiones" ADD CONSTRAINT "sesiones_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
