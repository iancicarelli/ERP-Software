-- Claves naturales de la ingesta (D10).
--
-- Lo que vuelve idempotente a `POST /api/pagos/import/` y
-- `POST /api/transferencias/import/`: reimportar el mismo archivo actualiza las
-- filas en vez de duplicarlas.
--
-- Las columnas son nullable y en Postgres los NULL no colisionan entre sí, así
-- que las filas ya cargadas sin folio ni código no se ven afectadas. Por eso el
-- DTO de importación exige esos campos: sin clave no hay idempotencia.

-- CreateIndex
CREATE UNIQUE INDEX "pagos_document_type_folio_number_key" ON "pagos"("document_type", "folio_number");

-- CreateIndex
CREATE UNIQUE INDEX "transferencias_codigo_transferencia_key" ON "transferencias"("codigo_transferencia");
