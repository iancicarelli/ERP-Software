-- Lo guardado antes de que la importación limpiara estos textos.

-- Un rechazo escrito de otra forma ("RECHAZADA") contaba como dinero recibido:
-- se escribe igual que los demás y se vuelve a sumar lo pagado de su pedido.
WITH corregidas AS (
  UPDATE transferencias SET estado = 'Rechazada'
  WHERE estado ~* '^\s*rechazada\s*$' AND estado <> 'Rechazada'
  RETURNING id, pedido_id
)
UPDATE pedidos p SET pagado = least(2147483647,
    (SELECT coalesce(sum(credit), 0) FROM pagos WHERE pedido_id = p.id)
  + (SELECT coalesce(sum(t.monto), 0) FROM transferencias t
     WHERE t.pedido_id = p.id AND t.estado IS DISTINCT FROM 'Rechazada'
       AND t.id NOT IN (SELECT id FROM corregidas)))
WHERE p.id IN (SELECT pedido_id FROM corregidas);

-- Sin los espacios de los bordes, para que reimportar el mismo archivo encuentre
-- la fila. Si chocara con otra, las dos quedan como están.
UPDATE transferencias t SET codigo_transferencia = regexp_replace(t.codigo_transferencia, '^\s+|\s+$', '', 'g')
WHERE t.codigo_transferencia ~ '^\s|\s$'
  AND NOT EXISTS (
    SELECT 1 FROM transferencias o WHERE o.id <> t.id
      AND regexp_replace(o.codigo_transferencia, '^\s+|\s+$', '', 'g')
        = regexp_replace(t.codigo_transferencia, '^\s+|\s+$', '', 'g'));

UPDATE pagos p SET document_type = regexp_replace(p.document_type, '^\s+|\s+$', '', 'g'),
                   folio_number = regexp_replace(p.folio_number, '^\s+|\s+$', '', 'g')
WHERE (p.document_type ~ '^\s|\s$' OR p.folio_number ~ '^\s|\s$')
  AND NOT EXISTS (
    SELECT 1 FROM pagos o WHERE o.id <> p.id
      AND regexp_replace(o.document_type, '^\s+|\s+$', '', 'g')
        = regexp_replace(p.document_type, '^\s+|\s+$', '', 'g')
      AND regexp_replace(o.folio_number, '^\s+|\s+$', '', 'g')
        = regexp_replace(p.folio_number, '^\s+|\s+$', '', 'g'));
