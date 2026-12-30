# De la compra al cobro

Nexo sigue cada producto por cinco pasos. El stock solo cambia por tres hechos: una recepción, una
entrega o un ajuste con motivo. Cada cambio queda registrado con su autor.

```mermaid
flowchart LR
    comprar[Comprar<br/>orden al proveedor] --> recibir[Recibir<br/>suma stock y recalcula<br/>el costo promedio]
    recibir --> vender[Vender<br/>el pedido confirmado<br/>reserva stock]
    vender --> despachar[Despachar<br/>al salir se descuenta<br/>el stock]
    despachar --> cobrar[Cobrar<br/>el pago baja<br/>la deuda del pedido]
    recibir -. deuda con el proveedor .-> pagar[Pagar al proveedor]
```

## Estados de una compra

Bodega arma el borrador y el administrador lo envía. Se puede recibir en varias entregas. Una compra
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
"Despachado" y el despacho se vuelve a programar. Un pedido que se retira en bodega no tiene despacho.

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
        B->>N: Lo programa otra vez
    end
    F->>N: Asocia el pago al pedido
    N->>N: Actualiza el saldo y la deuda
```
