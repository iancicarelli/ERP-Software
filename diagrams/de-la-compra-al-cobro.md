# De la compra al cobro

Nexo sigue cada producto por cinco pasos. El stock solo cambia por cuatro hechos: una recepción, una
salida, la devolución de lo que no se pudo entregar o un ajuste con motivo. Cada cambio queda registrado con su autor.

```mermaid
flowchart LR
    comprar[Comprar<br/>orden al proveedor] --> recibir[Recibir<br/>suma stock y recalcula<br/>el costo promedio]
    recibir --> vender[Vender<br/>el pedido confirmado<br/>reserva stock]
    vender --> despachar[Despachar<br/>al salir se descuenta<br/>el stock]
    despachar --> cobrar[Cobrar<br/>el pago baja<br/>la deuda del pedido]
    recibir -. deuda con el proveedor .-> pagar[Pagar al proveedor]
```

## Estados de una compra

Bodega arma el borrador y el administrador lo envía, con el costo de todos los productos. Se puede recibir en varias entregas. Una compra
con productos recibidos o con pagos no se anula.

```mermaid
stateDiagram-v2
    state "Recibida en parte" as parcial
    [*] --> Borrador
    Borrador --> Enviada : Administrador
    Enviada --> parcial : Llega una parte
    Enviada --> Recibida : Llega todo
    parcial --> parcial : Llega otra parte
    parcial --> Recibida : Llega el resto
    Borrador --> Anulada
    Enviada --> Anulada
    Recibida --> [*]
    Anulada --> [*]
```

## Estados de un pedido y su despacho

No se puede confirmar un pedido sin stock disponible. Si la entrega falla, el pedido sigue
"Despachado" hasta que bodega lo programa otra vez o lo recibe de vuelta. Devuelto, queda "Anulado". Un pedido que se retira en bodega no tiene despacho.

```mermaid
sequenceDiagram
    actor V as Vendedor
    actor B as Bodega
    actor R as Repartidor
    actor F as Finanzas
    participant N as Nexo

    V->>N: Crea el pedido (Borrador)
    V->>N: Confirma (Confirmado)
    N->>N: Reserva el stock
    B->>N: Prepara (Preparado)
    B->>N: Programa repartidor, fecha y hora
    R->>N: Sale a entregar (Despachado)
    N->>N: Descuenta el stock
    alt Se entrega
        R->>N: Anota quién recibe (Entregado)
    else No se pudo
        R->>N: Cuenta por qué
        alt Se intenta de nuevo
            B->>N: Lo programa otra vez
        else El cliente no lo quiere
            B->>N: Lo devuelve a bodega (Anulado)
            N->>N: Repone el stock y quita la deuda
        end
    end
    F->>N: Asocia el pago al pedido
    N->>N: Actualiza el saldo y la deuda
```
