# Importación de pagos y transferencias

Finanzas sube un archivo CSV o JSON. Cada fila trae una clave propia, así que importar dos veces el mismo
archivo actualiza en lugar de duplicar. Si una fila tiene un error no se guarda ninguna, y el cliente que
una fila ya tenía nunca se cambia.

```mermaid
flowchart TD
    inicio([Archivo CSV o JSON]) --> valida{¿Todas las filas<br/>son válidas?}
    valida -- no --> error[Muestra la fila y el campo.<br/>No se guarda nada]
    valida -- sí --> clave{¿La clave ya<br/>está en la base?}

    clave -- no --> rut{¿Hay un cliente<br/>con ese RUT?}
    clave -- sí --> tiene{¿La fila ya<br/>tiene cliente?}
    tiene -- sí --> conserva[Conserva su cliente]
    tiene -- no --> rut
    rut -- sí --> vincula[Vincula al cliente]
    rut -- no --> suelto[Queda sin cliente]

    conserva --> guarda[Guarda todo junto]
    vincula --> guarda
    suelto --> guarda
    guarda --> pedido[Una persona lo asocia a un pedido.<br/>Nexo sugiere por cliente, RUT y monto]
    pedido --> saldo([Baja la deuda del pedido])
```

La clave es `document_type` + `folio_number` en los pagos y `codigo_transferencia` en las transferencias.
