# Modelo de datos

El cliente es el centro: tiene direcciones y servicios, y se le asocian órdenes, pagos y
transferencias. Estas tres pueden existir sin cliente, porque el vínculo se busca por RUT y puede no
encontrarse. El diagrama muestra solo las columnas principales; el detalle está en
[`schema.prisma`](../Nexo-backend/prisma/schema.prisma).

```mermaid
erDiagram
    clientes ||--o{ direcciones : tiene
    clientes ||--o{ servicios : contrata
    clientes |o--o{ ordenes_trabajo : "se vincula por RUT"
    clientes |o--o{ pagos : "se vincula por RUT"
    clientes |o--o{ transferencias : "por RUT o a mano"
    causas_baja |o--o{ clientes : explica

    zonas ||--o{ sectores : agrupa
    sectores |o--o{ direcciones : ubica
    direcciones |o--o{ servicios : "donde se presta"
    elementos ||--o{ servicios : "plan contratado"

    ordenes_trabajo ||--o{ notas_orden : tiene
    servicios_orden |o--o{ ordenes_trabajo : "trabajo pedido"
    estados_orden |o--o{ ordenes_trabajo : etapa
    causas_orden |o--o{ ordenes_trabajo : motivo
    vendedores |o--o{ ordenes_trabajo : vende
    tecnicos |o--o{ ordenes_trabajo : ejecuta
    zonas |o--o{ ordenes_trabajo : zona
    sectores |o--o{ ordenes_trabajo : sector
    direcciones |o--o{ ordenes_trabajo : direccion

    usuarios ||--o{ sesiones : abre
    usuarios |o--o{ notas_orden : escribe
    usuarios |o--o| tecnicos : "es"
    usuarios |o--o| vendedores : "es"

    clientes {
        int id PK
        string rut UK "con puntos y guion"
        string nombre1
        string apellido1
        boolean activo
        boolean moroso
        int deuda
        int monto_total "suma de servicios activos"
    }
    direcciones {
        int id PK
        int cliente_id FK
        int sector_id FK
        string direccion
        boolean principal "una por cliente"
    }
    servicios {
        int id PK
        int cliente_id FK
        int elemento_id FK
        int direccion_id FK
        int cantidad
        int monto
        boolean activo
    }
    ordenes_trabajo {
        int id PK
        int cliente_id FK "puede ser nulo"
        string rut "copia del cliente"
        int estado_id FK
        int tecnico_id FK
        datetime fecha_programado
        datetime fecha_instalado
        boolean abierto
    }
    notas_orden {
        int id PK
        int orden_trabajo_id FK
        int added_by_id FK
        string nota
    }
    pagos {
        int id PK
        int cliente_id FK "puede ser nulo"
        string document_type UK "clave junto al folio"
        string folio_number UK "clave junto al tipo"
        int credit
        date date
    }
    transferencias {
        int id PK
        int cliente_id FK "puede ser nulo"
        string codigo_transferencia UK
        int monto
        string voucher_generado "simulado"
    }
    usuarios {
        int id PK
        string username UK
        string password "hash argon2id"
        enum rol
        boolean is_active
    }
    sesiones {
        uuid id PK
        int usuario_id FK
        uuid jti
        datetime expira_en
    }
```
