# Nexo ERP

Panel de gestión para un proveedor de internet y TV: clientes, direcciones,
servicios contratados, órdenes de trabajo en terreno, y conciliación de pagos y
transferencias.

| Componente | Stack | Directorio |
|-----------|-------|-----------|
| Frontend | Reflex 0.8 (Python → React) | [`Nexo-frontend/`](Nexo-frontend/README.md) |
| Backend | NestJS 11 · Prisma 6 · TypeScript | [`Nexo-backend/`](Nexo-backend/README.md) |
| Base de datos | PostgreSQL 16 | contenedor `db` |
| Entorno | Docker Compose | raíz |

## Qué tiene de interesante

El frontend se escribió contra una API Django REST Framework. El backend se
rehízo en NestJS **respetando ese contrato**, así que el trabajo no fue un CRUD
desde cero sino encajar en una interfaz que ya existía:

- **Capa de compatibilidad DRF** — paginación `{count, next, previous, results}`,
  errores por campo y JWT estilo SimpleJWT, resuelto una sola vez en
  `src/common/`.
- **Motor de filtros declarativo** — más de 100 parámetros de filtro, con
  cuatro convenciones de nombres, descritos como datos por entidad. Listado y
  selección masiva comparten el mismo mapa.
- **Dashboard en un request** — 37 métricas que antes eran ~37 llamadas HTTP
  salen de cinco consultas con `COUNT(*) FILTER`, una por tabla.
- **Ingesta idempotente** de pagos y transferencias por clave natural:
  reimportar un archivo actualiza en vez de duplicar.
- **Acciones masivas** — CSV por streaming, sumas y órdenes de trabajo en PDF.
- **Modo demo** — se recorre sin login, con presupuesto de tiempo y de requests
  por visitante.

El backend tiene 537 tests (28 suites, 93 % de líneas cubiertas).

---

## Levantar el entorno

Requisitos: Docker y Docker Compose.

```bash
cp .env.example .env
docker compose up -d --build
docker compose exec backend npm run prisma:deploy   # crea las tablas
docker compose exec backend npm run prisma:seed     # usuarios, catálogos y datos de ejemplo
```

El orden importa: sobre una base nueva, el seed falla si no se aplicaron antes
las migraciones.

> **Problema conocido:** en una máquina sin la imagen ya construida, el build del
> frontend falla en `reflex init` (falta `greenlet`), porque `requirements.txt`
> no fija las dependencias transitivas. Hasta que se corrija, agregar estas dos
> líneas a `Nexo-frontend/requirements.txt`:
>
> ```
> SQLAlchemy==2.0.51
> greenlet==3.5.4
> ```

Con el `.env.example` tal cual (`AUTH_MODE=demo`), http://localhost:3000 abre
directo en el dashboard, sin login. También se puede entrar con `admin` / `admin`
en http://localhost:3000/login.

| Servicio | URL | Notas |
|----------|-----|-------|
| Frontend (UI) | http://localhost:3000 | lo que abre el navegador |
| Frontend (estado Reflex) | http://localhost:8000 | websocket, uso interno |
| Backend (API) | http://localhost:3001/api | |
| PostgreSQL | `localhost:5433` | configurable con `POSTGRES_HOST_PORT` |

Credenciales, comandos frecuentes, ejemplos con `curl` y qué hacer si no se puede
entrar: [`inicio.md`](inicio.md).

---

## Arquitectura

El state de Reflex corre **server-side**: las llamadas HTTP al backend salen del
contenedor `frontend`, no del navegador. Por eso no aparecen en la pestaña
Network, y por eso el frontend usa `API_BASE_URL=http://backend:3001/api`.

```
navegador ──> frontend:3000  (UI)
          └─> frontend:8000  (websocket de estado)
                    │
                    └─> backend:3001/api ──> db:5432
```

## Módulos

| Módulo | Qué permite hoy |
|--------|-----------------|
| Dashboard | 37 métricas por período |
| Clientes | alta, edición, baja, filtros, suma de deuda y CSV |
| Direcciones | alta, edición y baja, desde la ficha del cliente |
| Servicios | alta, edición, baja y filtros; el monto total del cliente se deriva de acá |
| Órdenes de trabajo | alta, edición, notas, CSV y PDF |
| Pagos | consulta, filtros, suma y CSV; se cargan por ingesta |
| Transferencias | consulta, filtros, asignar cliente y voucher simulado; se cargan por ingesta |

La lista de endpoints está en [`Nexo-backend/README.md`](Nexo-backend/README.md).

> Una orden guarda los datos del cliente **como copia** y el vínculo con la ficha
> se resuelve por RUT al guardar. Si el RUT no corresponde a nadie, la orden se
> guarda igual y queda sin vincular: es una venta a alguien que todavía no está
> dado de alta.

## Estado y limitaciones

Los módulos de la tabla funcionan de punta a punta. Lo que falta:

- **Métricas** (`/metrics`, `/tickets`) es una pantalla de relleno.
- **Los vouchers son simulados.** No hay integración de facturación; el folio
  sale con prefijo `SIM-` para que no se confunda con uno real.
- **Eliminar una orden no funciona:** el botón existe en la ficha del cliente,
  pero la API no tiene esa ruta.
- **Pocos datos de ejemplo:** el seed crea 6 clientes, 18 pagos y 14
  transferencias, pero ningún servicio ni orden.
- **No está listo para exponerse a internet.** El login no limita intentos, y ni las
  migraciones ni el seed funcionan dentro de la imagen de producción. Además, el backend debería rechazar `AUTH_MODE=demo` con
  `NODE_ENV=production` y hoy lo acepta: en un servidor hay que usar
  `AUTH_MODE=strict`.
- El frontend no tiene tests y el repo no tiene CI.
