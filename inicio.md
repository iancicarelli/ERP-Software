# Inicio rápido — Nexo ERP

Todo lo necesario para levantar el proyecto y entrar. Las credenciales que
aparecen acá son solo de desarrollo local y coinciden con las de `.env.example`:
el repositorio es público, así que no sirven para ningún entorno real.

---

## 1. Levantar el entorno

Requisitos: Docker y Docker Compose. Desde la raíz del repo:

```bash
cp .env.example .env      # solo la primera vez
docker compose up -d
```

> Si el build del frontend falla en `reflex init` con un error de `greenlet`, ver
> el problema conocido en el [README](README.md#levantar-el-entorno).

Eso levanta los tres servicios (`db`, `backend`, `frontend`). El
`docker-compose.override.yml` se aplica solo y agrega lo de desarrollo: puertos
publicados y hot-reload.

La primera vez (o si borraste la base con `down -v`), crear las tablas y sembrar
los usuarios, los catálogos y los datos de ejemplo:

```bash
docker compose exec backend npm run prisma:deploy
docker compose exec backend npm run prisma:seed
```

El orden importa: sin las migraciones, el seed falla con `The table
public.usuarios does not exist`. El seed es idempotente: si el usuario ya existe,
no le cambia la contraseña.

Comprobar que todo quedó arriba:

```bash
docker compose ps                          # los tres deben decir (healthy)
curl -s http://localhost:3001/api/health   # {"status":"ok","service":"nexo-backend","db":"ok"}
```

---

## 2. Entrar a la app

**Abrí 👉 http://localhost:3000** — sin login.

El `.env` viene con `AUTH_MODE=demo`, que deja usar la aplicación sin
autenticarse. Caés directo en el Dashboard. El seed carga 6 clientes, 18 pagos y
14 transferencias; servicios y órdenes arrancan vacíos, así que esas tarjetas
muestran 0 hasta que cargues alguno.

**La demo caduca.** Cada navegador recibe un presupuesto y, cuando se agota, la
app manda a `/login` con un aviso que lo explica:

| | |
|---|---|
| Tiempo | 15 minutos |
| Requests | 300 |

Corta lo que se agote primero. Los dos números se cambian en el `.env` con
`DEMO_SESSION_TTL_MINUTES` y `DEMO_SESSION_MAX_REQUESTS`.

(El dashboard hacía ~37 requests por carga y se comía el presupuesto enseguida;
desde la Fase 10 hace **uno**.)

Para empezar una demo nueva sin loguearte, limpiá el `localStorage` del
navegador (F12 → Console → `localStorage.clear()`): el id de sesión de demo se
guarda ahí.

### Entrar con usuario

Sigue funcionando igual, en 👉 http://localhost:3000/login

| Usuario | Contraseña | |
|---|---|---|
| `admin` | `admin` | administrador |
| `demo` | `demo` | el usuario con el que firma la demo |

Los valores del admin salen de `ADMIN_USERNAME` / `ADMIN_PASSWORD` en el `.env`
de la raíz; si los cambiás ahí, hay que volver a correr el seed sobre una base
limpia para que tengan efecto.

Con un token, el presupuesto de la demo no aplica.

### Apagar el modo demo

En el `.env` de la raíz:

```
AUTH_MODE=strict
```

y `docker compose up -d` (un `restart` **no** alcanza: no relee el `.env`). Con
eso vuelve el comportamiento de siempre — sin token, 401 y a `/login`.

> **No uses `demo` en un servidor.** Es una puerta abierta con temporizador, no
> autenticación: el visitante anónimo también puede editar y borrar. El backend
> debería negarse a arrancar con `AUTH_MODE=demo` y `NODE_ENV=production`, pero
> esa validación hoy no funciona y arranca igual.

---

## 3. Direcciones

| Servicio | URL | Para qué |
|----------|-----|----------|
| **Frontend (UI)** | **http://localhost:3000** | lo que abrís en el navegador |
| Estado de Reflex | http://localhost:8000 | websocket interno, no se navega |
| Backend (API) | http://localhost:3001/api | |
| Health del backend | http://localhost:3001/api/health | único endpoint público sin token |
| PostgreSQL | `localhost:5433` | desde tu máquina |
| PostgreSQL | `db:5432` | entre contenedores |

El backend **no tiene Swagger ni ninguna UI navegable**: se lo mira por logs o
pegándole con `curl`.

---

## 4. Credenciales

### App

Con `AUTH_MODE=demo` (el default del `.env`) **no hacen falta** para entrar —
ver §2. Sirven para saltear el límite de la demo o para probar el flujo de login.

| Usuario | Contraseña |
|---|---|
| `admin` | `admin` |
| `demo` | `demo` |

### PostgreSQL

| | |
|---|---|
| Usuario | `nexo` |
| Contraseña | `cambiar_en_produccion` |
| Base | `nexo` |
| Puerto (host) | `5433` |
| Puerto (interno) | `5432` |

El `JWT_SECRET` está en el `.env` de la raíz. No hace falta para entrar, así que
no se replica acá.

> Estos valores son de desarrollo. Antes de cualquier despliegue real hay que
> rotar la contraseña de Postgres y el `JWT_SECRET`.

---

## 5. Ver la API a mano

El endpoint de login es **`/api/token`** (estilo SimpleJWT), no
`/api/auth/login`. Devuelve `200` — no `201` — porque el frontend compara contra
200 exacto.

```bash
# Obtener el token
ACC=$(curl -s -X POST http://localhost:3001/api/token \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}' | jq -r .access)

# Usarlo
curl -s -H "Authorization: Bearer $ACC" http://localhost:3001/api/clientes | jq
curl -s -H "Authorization: Bearer $ACC" http://localhost:3001/api/ordenes  | jq
```

Salvo `/api/health` y `/api/token*`, todas las rutas exigen el `Bearer`.

Con `AUTH_MODE=demo` también se puede pegar sin token, mandando un id de sesión
propio. El backend devuelve en los headers lo que queda del presupuesto:

```bash
curl -s -i -H 'X-Demo-Session: mi-prueba' \
  http://localhost:3001/api/clientes/ | grep -i x-demo

# X-Demo-Requests-Restantes: 299
# X-Demo-Segundos-Restantes: 900
```

Rutas disponibles: `/clientes`, `/direcciones`, `/servicios`, `/ordenes`,
`/notas-ordenes`, `/pagos`, `/transferencias`, más los catálogos
`/estados-ordenes`, `/causas-ordenes`, `/tecnicos-ordenes`,
`/vendedores-ordenes`, `/sectores`, `/zonas`.

### Dashboard

Las 37 métricas del panel de inicio salen de **un solo** endpoint:

```bash
curl -s -H "Authorization: Bearer $ACC" \
  http://localhost:3001/api/dashboard/stats/ | jq
```

Devuelve cinco secciones (`clientes`, `ordenes`, `servicios`, `pagos`,
`transferencias`) más `periodos`, que dice qué ventana de tiempo cubre cada
número y con qué zona horaria se decidió cuál es "hoy" (`DASHBOARD_TIMEZONE` en
el `.env`, por defecto `America/Santiago`).

Pagos y transferencias son **solo lectura desde la pantalla** (los datos llegan
por conciliación, no por formulario), con una excepción: asignar el cliente de
una transferencia.

```bash
curl -s -X PATCH http://localhost:3001/api/transferencias/3/ \
  -H "Authorization: Bearer $ACC" -H 'Content-Type: application/json' \
  -d '{"cliente": 9}'
```

Para **cargar** pagos y transferencias hay dos rutas de ingesta,
`POST /api/pagos/import/` y `POST /api/transferencias/import/`, idempotentes:
reimportar el mismo archivo actualiza en vez de duplicar. El formato completo
está en `Nexo-backend/FORMATO_INGESTA.md`.

```bash
curl -s -X POST http://localhost:3001/api/pagos/import/ \
  -H "Authorization: Bearer $ACC" -H 'Content-Type: application/json' \
  -d '{"items":[{"document_type":"BOLETAELEC","folio_number":"1042",
       "date":"2026-08-20","credit":24990,"cliente_rut":"16.204.579-2"}]}'
# {"recibidos":1,"creados":1,"actualizados":0,"sin_cliente":0}
```

### Vouchers

Los botones **Generar voucher** / **Eliminar voucher** de la pantalla de
transferencias funcionan, pero el documento es **simulado**: no hay integración
con ningún sistema de facturación. El folio sale marcado —
`SIM-2026-100065`, tipo `BOLETA (SIMULADO)` — justamente para que no se
confunda con un documento tributario real.

---

## 6. Ver la base de datos

Prisma Studio corre desde tu máquina contra el Postgres del contenedor. Ojo: hay
que **sobrescribir** el `DATABASE_URL`, porque el del `.env` apunta a `db:5432`,
que es DNS interno de Docker y no resuelve desde el host.

```bash
cd Nexo-backend
DATABASE_URL="postgresql://nexo:cambiar_en_produccion@localhost:5433/nexo?schema=public" npx prisma studio
```

Abre en http://localhost:5555.

---

## 7. Ver front y backend mientras desarrollás

Los dos servicios están en modo dev con hot-reload. Para seguir ambos logs en
una sola terminal:

```bash
docker compose logs -f backend frontend
```

Cada línea viene prefijada con `backend-1 |` o `frontend-1 |`.

**Las llamadas a la API no aparecen en la pestaña Network del navegador.** El
state de Reflex corre server-side: las peticiones HTTP salen del contenedor
`frontend` hacia `backend:3001`, no desde tu navegador. Lo único que viaja por el
navegador es el websocket de estado contra `:8000`. Para ver qué le pide el front
al backend, mirá los logs del backend.

```
navegador ──> frontend:3000  (UI)
          └─> frontend:8000  (websocket de estado)
                    │
                    └─> backend:3001/api ──> db:5432
```

---

## 8. Comandos frecuentes

```bash
docker compose ps                    # estado y healthchecks
docker compose logs -f backend       # logs de un servicio
docker compose restart backend
docker compose down                  # bajar (conserva los datos)
docker compose down -v               # bajar Y BORRAR la base de datos
docker compose build --no-cache      # reconstruir de cero
docker compose up -d --build frontend  # tras tocar requirements.txt
```

Modo producción (sin los overrides de desarrollo):

```bash
docker compose -f docker-compose.yml up -d --build
```

Antes, poner `AUTH_MODE=strict` en el `.env`. Este modo todavía no está completo:
ni las migraciones ni el seed funcionan dentro de la imagen de producción.

---

## 9. Si no podés entrar

Con `AUTH_MODE=demo` no debería hacer falta ningún login: si igual te manda a
`/login`, mirá primero el aviso de la pantalla —si dice que la demo terminó, es
eso y no un error—. Si no dice nada, casi siempre es que el frontend y el
backend tienen distinto `AUTH_MODE`:

```bash
docker compose exec backend printenv AUTH_MODE
docker compose exec frontend printenv AUTH_MODE   # tienen que coincidir
```

Si no coinciden, corregí el `.env` y `docker compose up -d` (no `restart`).

Las credenciales `admin`/`admin` están verificadas. Si el login no responde, casi
siempre es estado viejo en el navegador, no un problema del backend.

**Primero, descartá el backend.** Si esto devuelve un par de tokens, el servidor
está bien y el problema es del lado del navegador:

```bash
curl -s -X POST http://localhost:3001/api/token \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}'
```

Después, por orden:

1. **Recarga forzada**: `Ctrl` + `Shift` + `R`. El frontend se reinicia seguido en
   modo dev; si la pestaña quedó abierta desde antes de un reinicio, el websocket
   contra `:8000` está muerto y el clic en "Iniciar sesión" no llega al servidor
   — no ves ningún error, simplemente no pasa nada.
2. **Ventana de incógnito** (`Ctrl` + `Shift` + `N`). Si ahí entra, era
   `localStorage` sucio: un JWT viejo (de otra corrida, o firmado con un
   `JWT_SECRET` distinto) te rebota a `/login`.
3. **Limpiar el storage** en tu ventana normal — F12 → Console:

   ```js
   localStorage.clear(); location.reload();
   ```

Cómo leer el síntoma:

| Qué ves al hacer clic | Qué significa |
|---|---|
| No pasa nada | Websocket muerto → recarga forzada |
| "Credenciales incorrectas" y **no** aparece `POST /api/token` en los logs del backend | La petición nunca salió del front |
| "Credenciales incorrectas" y **sí** aparece el `POST` con 401 | Falta correr el seed |
| Entra y te devuelve a `/login` | Token viejo en `localStorage` → limpiarlo |
| Te manda a `/login` con el aviso ámbar | La demo se agotó → entrá con `admin`/`admin`, o limpiá el `localStorage` para empezar otra |
