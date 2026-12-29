# Nexo — Backend

API REST de Nexo ERP: NestJS 11, Prisma 6 y PostgreSQL 16. Reproduce el contrato
de una API Django REST Framework, que es contra el que se escribió el frontend.

## Correrlo

Lo normal es levantar todo desde la raíz con Docker Compose (ver el
[README principal](../README.md)). Al arrancar, `docker-entrypoint.sh` aplica las
migraciones y siembra si la base está vacía. Para hacerlo a mano:

```bash
docker compose exec backend npm run prisma:deploy    # aplicar migraciones
docker compose exec backend npm run prisma:seed      # datos de desarrollo (idempotente)
docker compose exec backend npm run prisma:generate  # tras editar schema.prisma
```

Los tests no necesitan base de datos y corren desde esta carpeta:

```bash
npm ci
npm test
npm run test:cov
```

Al agregar una dependencia npm hay que reconstruir la imagen
(`docker compose up -d --build backend`): el bind mount de desarrollo monta
`src/` y `prisma/`, no `node_modules`.

## Estructura

```
prisma/
├── schema.prisma      # 17 modelos — la fuente de verdad del esquema
├── migrations/
└── seeds/             # usuarios, catálogos, zonas/sectores, pagos y transferencias
src/
├── common/            # capa DRF: paginación, errores, filtros, bulk, import
├── auth/              # JWT, guard global y sesiones de demostración
├── catalogos/         # nueve catálogos definidos como datos
├── clientes/ direcciones/ servicios/ ordenes/ pagos/ transferencias/
├── dashboard/         # métricas agregadas
├── config/            # validación del entorno al arrancar
└── health/
```

Cada módulo de entidad separa `controller`, `service`, `serializer` (la forma del
JSON) y `filters` (el mapa declarativo que consume `common/filters/`).

## Endpoints

Todas las rutas cuelgan de `/api`.

| Área | Rutas |
|------|-------|
| Salud | `GET /health` |
| Autenticación | `POST /token/`, `/token/refresh/`, `/token/verify/`, `/token/logout/` |
| Usuarios (solo admin) | `/usuarios/`, `/usuarios/{id}/`, `/usuarios/{id}/password/` |
| Dashboard | `GET /dashboard/stats/` |
| Clientes | `/clientes/` (GET, POST) · `/clientes/{id}/` (GET, PUT, DELETE) · `/clientes/all-ids/` · `/clientes/bulk-action/` |
| Direcciones | `/direcciones/` (GET, POST) · `/direcciones/{id}/` (GET, PUT, DELETE) |
| Servicios | `/servicios/` (GET, POST) · `/servicios/{id}/` (GET, PUT, DELETE) |
| Órdenes | `/ordenes/` (GET, POST) · `/ordenes/{id}/` (GET, PUT) · `/ordenes/all-ids/` · `/ordenes/bulk-action/` |
| Notas de orden | `/notas-ordenes/` (GET `?orden_trabajo_id=`, POST) |
| Pagos | `/pagos/` (GET) · `/pagos/all-ids/` · `/pagos/bulk-action/` · `/pagos/import/` |
| Transferencias | `/transferencias/` (GET) · `/transferencias/{id}/` (PATCH, PUT) · `/transferencias/all-ids/` · `/transferencias/bulk-action/` · `/transferencias/import/` |
| Catálogos (GET) | `/zonas/` `/sectores/` `/elementos/` `/causadebajas/` `/servicios-ordenes/` `/estados-ordenes/` `/causas-ordenes/` `/tecnicos-ordenes/` `/vendedores-ordenes/` |

Salvo `/health` y `/token*`, todo exige `Authorization: Bearer <access>`. Con
`AUTH_MODE=demo` también se acepta sin token, con un presupuesto por visitante
que se identifica con el header `X-Demo-Session`.

### Convenciones

- Listados: `?page=&page_size=` (o `limit`) →
  `{count, next, previous, results}`.
- Validación: `400` con `{campo: [mensajes]}`. El resto: `{detail: "…"}`.
- Token ausente o vencido: **401, nunca 403**. El frontend solo refresca el token
  ante un 401.
- `POST /token/*`, `bulk-action` e `import` responden **200**, no 201.
- Campos en `snake_case`, salvo los filtros de pagos (`entryDate_after`,
  `fiscalYear`), que el frontend manda en camelCase.
- Montos enteros, en pesos chilenos.
- `bulk-action` acepta hasta 10.000 ids; el PDF, hasta 100 órdenes.

El formato de ingesta está en [`FORMATO_INGESTA.md`](FORMATO_INGESTA.md).

## Variables de entorno

Se validan al arrancar (`src/config/env.validation.ts`) y están comentadas en el
`.env.example` de la raíz.

> El esquema de validación intenta rechazar `AUTH_MODE=demo` con
> `NODE_ENV=production`, pero hoy no lo logra: en Joi, el `valid('strict')`
> condicional se suma a los valores permitidos en vez de reemplazarlos. Hasta que
> se corrija, `strict` en producción depende de quien configura el entorno.

## Permisos

Cada ruta declara quién puede usarla con `@Roles()`; una ruta sin declarar responde 403.
La tabla completa está en `src/auth/permisos.spec.ts`, que falla si una ruta nueva no
está en ella. El guard lee la sesión y el usuario en cada request, así que cerrar sesión,
desactivar una cuenta o cambiarle el rol rige al instante.
