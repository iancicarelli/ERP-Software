-- Lleva `clientes.rut` al formato único "16.204.579-K", el mismo que escribe
-- `normalizarRut()` (src/common/rut.ts). Lo que no tiene forma de RUT queda en
-- mayúscula y sin espacios en los bordes.
--
-- Si dos fichas son el mismo RUT escrito distinto, no elige por nadie: se
-- detiene sin cambiar nada y dice cuáles son, para fusionarlas a mano.

CREATE TEMP TABLE "_rut_normalizado" AS
SELECT
  id,
  CASE
    WHEN limpio ~ '^\d+-?[0-9K]$' AND limpio !~ '^0+-?[0-9K]$' THEN
      regexp_replace(
        ltrim(substring(limpio FROM '^(\d+?)-?[0-9K]$'), '0'),
        '(\d)(?=(\d{3})+$)', '\1.', 'g'
      ) || '-' || right(limpio, 1)
    ELSE upper(btrim(rut))
  END AS rut
FROM (
  SELECT id, rut, upper(regexp_replace(rut, '[.\s]', '', 'g')) AS limpio
  FROM "clientes"
) AS c;

DO $$
DECLARE
  duplicados text;
BEGIN
  SELECT string_agg(rut || ' (ids ' || ids || ')', '; ' ORDER BY rut)
    INTO duplicados
    FROM (
      SELECT rut, string_agg(id::text, ', ' ORDER BY id) AS ids
      FROM "_rut_normalizado"
      GROUP BY rut
      HAVING count(*) > 1
    ) AS d;

  IF duplicados IS NOT NULL THEN
    RAISE EXCEPTION 'Hay clientes con el mismo RUT escrito distinto: %. Hay que fusionarlos antes de aplicar esta migración.', duplicados;
  END IF;
END $$;

UPDATE "clientes" AS c
SET rut = n.rut
FROM "_rut_normalizado" AS n
WHERE n.id = c.id AND c.rut <> n.rut;

DROP TABLE "_rut_normalizado";
