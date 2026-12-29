# Importación de pagos y transferencias

Los pagos y las transferencias no se escriben a mano: se cargan en lotes por la API. Cada fila trae
una clave propia, así que importar dos veces el mismo archivo actualiza en lugar de duplicar. Si una
sola fila tiene un error no se guarda ninguna, y el cliente que una fila ya tenía nunca se cambia.

```mermaid
flowchart TD
    inicio([POST /api/pagos/import/<br/>POST /api/transferencias/import/]) --> rol{¿Administrador<br/>o Finanzas?}
    rol -- no --> r403[403]
    rol -- sí --> valida{¿Todas las filas<br/>son válidas?}
    valida -- no --> r400[400 con la fila y el campo.<br/>No se guarda nada]
    valida -- sí --> dedup[Si una clave se repite en el lote,<br/>vale la última]
    dedup --> clave{¿La clave ya<br/>está en la base?}

    clave -- no --> rut1{¿Hay un cliente<br/>con ese RUT?}
    clave -- sí --> tiene{¿La fila ya<br/>tiene cliente?}
    tiene -- sí --> conserva[Conserva su cliente]
    tiene -- no --> rut1
    rut1 -- sí --> vincula[Vincula al cliente]
    rut1 -- no --> suelto[Queda sin cliente]

    conserva --> guarda[Guarda todo en una transacción:<br/>crea o actualiza]
    vincula --> guarda
    suelto --> guarda
    guarda --> resumen([200: recibidos, creados,<br/>actualizados, sin_cliente])
    resumen -. las transferencias sin cliente<br/>se asignan desde la pantalla .-> asignar[Asignar cliente]
```

La clave es `document_type` + `folio_number` en los pagos y `codigo_transferencia` en las
transferencias.
