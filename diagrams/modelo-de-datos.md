# Modelo de datos

Compras y pedidos son los dos lados del negocio y se unen en el producto: uno suma stock y el otro lo
resta. Un pago o una transferencia puede existir sin cliente hasta que alguien lo identifica. Aquí están
las columnas principales; el detalle está en [`schema.prisma`](../Nexo-backend/prisma/schema.prisma).

```mermaid
erDiagram
    categorias ||--o{ productos : agrupa
    proveedores |o--o{ productos : "vende habitualmente"
    productos ||--o{ movimientos_stock : registra

    proveedores ||--o{ compras : recibe
    compras ||--o{ lineas_compra : tiene
    productos ||--o{ lineas_compra : "se pide en"
    compras ||--o{ recepciones : "llega en"
    recepciones ||--o{ lineas_recepcion : tiene
    lineas_compra ||--o{ lineas_recepcion : completa
    compras ||--o{ pagos_proveedor : "se paga con"

    clientes ||--o{ direcciones : tiene
    zonas ||--o{ sectores : agrupa
    sectores |o--o{ direcciones : ubica
    clientes ||--o{ pedidos : hace
    direcciones |o--o{ pedidos : "se entrega en"
    pedidos ||--o{ lineas_pedido : tiene
    productos ||--o{ lineas_pedido : "se vende en"
    pedidos ||--o| despachos : "sale en"
    despachos ||--o{ notas_despacho : tiene

    clientes |o--o{ pagos : "por RUT o a mano"
    clientes |o--o{ transferencias : "por RUT o a mano"
    pedidos |o--o{ pagos : "se paga con"
    pedidos |o--o{ transferencias : "se paga con"
    pedidos ||--o{ transacciones_webpay : "se intenta pagar en"
    pagos |o--o| transacciones_webpay : "nace de"
    usuarios |o--o{ transacciones_webpay : reembolsa

    usuarios ||--o{ sesiones : abre
    usuarios |o--o{ pedidos : vende
    usuarios |o--o{ despachos : reparte
    usuarios |o--o{ actividades : genera

    productos {
        int id PK
        string codigo UK
        int precio
        int costo "promedio ponderado"
        int stock "en bodega"
        int reservado "de pedidos confirmados"
        int stock_minimo
    }
    movimientos_stock {
        int id PK
        int producto_id FK
        enum tipo "entrada, salida o ajuste"
        int cantidad
        int stock_resultante
    }
    compras {
        int id PK
        int proveedor_id FK
        enum estado
        int total
        int pagado
    }
    clientes {
        int id PK
        string rut UK "con puntos y guion"
        enum tipo "persona o empresa"
        string nombre
        int condicion_pago "días de plazo"
    }
    pedidos {
        int id PK
        int cliente_id FK
        enum estado
        boolean retiro
        date vencimiento
        string codigo_pago UK "del enlace, al azar"
        int total
        int pagado
    }
    lineas_pedido {
        int id PK
        int cantidad
        int precio "el del momento"
        int costo "el del momento"
    }
    despachos {
        int id PK
        int pedido_id FK
        int repartidor_id FK
        enum estado
        date fecha
        string recibe
    }
    pagos {
        int id PK
        int cliente_id FK "puede ser nulo"
        int pedido_id FK "puede ser nulo"
        int credit "monto"
    }
    transferencias {
        int id PK
        int cliente_id FK "puede ser nulo"
        int pedido_id FK "puede ser nulo"
        string codigo_transferencia UK
        int monto
    }
    transacciones_webpay {
        int id PK
        int pedido_id FK
        int pago_id FK "solo si se aprobó"
        string orden UK "al azar"
        string token UK
        enum estado
        int monto
        string tarjeta "solo los últimos 4"
    }
    usuarios {
        int id PK
        string username UK
        enum rol
        string vehiculo
    }
```
