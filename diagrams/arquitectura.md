# Arquitectura

Nexo son tres contenedores: la interfaz, la API y la base de datos. El navegador solo habla con la
interfaz; es ella, desde el servidor, la que llama a la API. Por eso la API y la base no necesitan estar
expuestas a internet.

```mermaid
flowchart LR
    persona([Persona]) --> navegador[Navegador]
    navegador -- HTTPS --> proxy[Caddy<br/>solo al publicar]

    subgraph docker[Docker Compose]
        subgraph frontend[frontend · Reflex en Python]
            ui[Páginas]
            estado[Estado de cada visitante]
        end
        subgraph interna[Red interna]
            subgraph backend[backend · NestJS en TypeScript]
                guard[Sesión, permisos por rol y límites]
                modulos[Módulos: productos, compras, clientes,<br/>pedidos, despachos, finanzas, métricas]
                demo[Demo: datos ficticios<br/>y reinicio diario]
            end
            db[(PostgreSQL 16)]
        end
    end

    proxy -- páginas --> ui
    proxy <-- websocket --> estado
    ui --- estado
    estado -- "HTTP /api con token" --> guard
    guard --> modulos
    modulos -- Prisma --> db
    demo -- Prisma --> db
```

En tu computador no hay proxy: el navegador entra directo al puerto 3000. La carpeta
[`deploy/`](../deploy) tiene la versión con proxy.
