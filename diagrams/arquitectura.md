# Arquitectura

Nexo son tres contenedores: la interfaz, la API y la base de datos. El navegador solo habla con la
interfaz; es ella, desde el servidor, la que llama a la API. Por eso las llamadas a la API no
aparecen en las herramientas del navegador, y en producción la API no necesita estar expuesta.

```mermaid
flowchart LR
    persona([Persona]) --> navegador[Navegador]

    subgraph compose[Docker Compose]
        subgraph frontend[frontend · Reflex en Python]
            ui[Interfaz web<br/>puerto 3000]
            estado[Estado de cada visitante]
        end
        subgraph backend[backend · NestJS en TypeScript · puerto 3001]
            guard[Sesión y permisos por rol]
            modulos[Módulos: clientes, direcciones, servicios,<br/>órdenes, pagos, transferencias, usuarios, dashboard]
            comun[Capa común: filtros, paginación,<br/>errores, importación, CSV]
        end
        db[(PostgreSQL 16)]
    end

    navegador -- páginas --> ui
    navegador <-- websocket --> estado
    ui --- estado
    estado -- "HTTP /api con token" --> guard
    guard --> modulos
    modulos --- comun
    modulos -- Prisma --> db
```

En desarrollo el websocket va por un puerto aparte (8000). En producción, la interfaz y el websocket
comparten el puerto 3000.
