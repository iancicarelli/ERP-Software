# Instrucciones para levantar Nexo

Guía paso a paso para tener Nexo funcionando en tu computador. Cada paso dice qué deberías ver.

Las claves que aparecen aquí son solo para desarrollo local. No sirven para un servidor real.

- [Requisitos](#requisitos)
- [Primera vez](#primera-vez)
- [Segunda vez en adelante](#segunda-vez-en-adelante)
- [Sin Docker](#sin-docker)
- [Direcciones](#direcciones)
- [Credenciales de desarrollo](#credenciales-de-desarrollo)
- [Problemas frecuentes](#problemas-frecuentes)

## Requisitos

- **Git**.
- **Docker** con **Docker Compose** versión 2 (`docker compose version` debe responder).
- Puertos libres: 3000, 3001, 5433 y 8000.
- Conexión a internet la primera vez, para descargar las imágenes y dependencias.

No hace falta instalar Node, Python ni PostgreSQL: van dentro de los contenedores.

## Primera vez

1. **Clonar el repositorio.**

   ```bash
   git clone -b develop https://github.com/iancicarelli/ERP-Software.git
   cd ERP-Software
   ```

   Resultado: una carpeta con `Nexo-backend/`, `Nexo-frontend/` y `docker-compose.yml`. Se usa la
   rama `develop` porque `main` todavía no incluye el backend.

2. **Crear el archivo de configuración.**

   ```bash
   cp .env.example .env
   ```

   Resultado: existe un archivo `.env`. Para probar no hay que cambiar nada.

3. **Construir y levantar.** Elige una opción:

   | Quiero | Comando |
   |---|---|
   | Todo junto | `docker compose up -d --build --wait` |
   | Solo el backend | `docker compose up -d --build --wait backend` |
   | Solo el frontend | `docker compose up -d --build --wait --no-deps frontend` |

   Resultado: la primera vez demora varios minutos. Al terminar, cada contenedor aparece como
   `Healthy`. El backend levanta también la base de datos, crea las tablas y carga datos de ejemplo.
   El frontend solo abre la interfaz: sin el backend, las pantallas no muestran datos.

4. **Comprobar.**

   ```bash
   docker compose ps
   curl http://localhost:3001/api/health
   ```

   Resultado: `db`, `backend` y `frontend` en estado `healthy`, y la respuesta
   `{"status":"ok","service":"nexo-backend","db":"ok"}`. Si levantaste solo una parte, verás solo esa.

5. **Entrar.** Abre http://localhost:3000 en el navegador.

   Resultado: aparece el dashboard sin pedir usuario, porque el `.env` de ejemplo viene en modo de
   demostración. Dura 15 minutos o 300 solicitudes. Para entrar con usuario, abre
   http://localhost:3000/login y usa `admin` / `admin`.

Hay 6 clientes, 18 pagos y 14 transferencias de ejemplo. No hay servicios ni órdenes, así que esas
secciones empiezan en cero.

## Segunda vez en adelante

Desde la carpeta del proyecto:

1. **Levantar.**

   | Quiero | Comando |
   |---|---|
   | Todo junto | `docker compose up -d --wait` |
   | Solo el backend | `docker compose up -d --wait backend` |
   | Solo el frontend | `docker compose up -d --wait --no-deps frontend` |

   Resultado: en menos de un minuto los contenedores quedan `Healthy`, con los datos que tenías.

2. **Ver los registros**, si algo no responde.

   ```bash
   docker compose logs -f backend frontend
   ```

   Resultado: los mensajes de ambos servicios en vivo. Se sale con `Ctrl` + `C`; los contenedores
   siguen funcionando.

3. **Detener.**

   ```bash
   docker compose stop
   ```

   Resultado: `docker compose ps` ya no muestra contenedores. Los datos se conservan. Con
   `docker compose down` además se eliminan los contenedores, y los datos también se conservan.

   > `docker compose down -v` **borra la base de datos**. Úsalo solo para empezar de cero.

### Cuándo hay que reconstruir

| Cambió | Qué hacer |
|---|---|
| Código en `Nexo-backend/src` o `Nexo-frontend/Nexo` | Nada: se recarga solo |
| `package.json`, `requirements.txt` o un `Dockerfile` | `docker compose up -d --build` |
| Una migración nueva en `Nexo-backend/prisma/migrations` | `docker compose restart backend`: se aplica al arrancar |
| El archivo `.env` | `docker compose up -d`. Con `restart` no se vuelve a leer |
| Los puertos del `.env` | `docker compose up -d --build` |

## Sin Docker

El backend y el frontend pueden correr directamente en tu máquina. La base de datos sigue en Docker.
Necesitas además **Node 22** y **Python 3.11**, y el `.env` de la raíz ya creado.

1. **Levantar solo la base.**

   ```bash
   docker compose up -d --wait db
   ```

   Resultado: el contenedor `db` queda `Healthy` en el puerto 5433.

2. **Configurar el backend.** Crea `Nexo-backend/.env` con:

   ```
   DATABASE_URL=postgresql://nexo:cambiar_en_produccion@localhost:5433/nexo?schema=public
   JWT_SECRET=una_clave_de_desarrollo_de_al_menos_32_caracteres
   AUTH_MODE=demo
   PORT=3001
   ```

3. **Instalar y arrancar el backend.**

   ```bash
   cd Nexo-backend
   npm ci
   npx prisma migrate deploy
   ADMIN_USERNAME=admin ADMIN_PASSWORD=admin npm run prisma:seed
   npm run start:dev
   ```

   Resultado: http://localhost:3001/api/health responde `"status":"ok"`. Deja esa terminal abierta.

4. **Configurar el frontend.** Crea `Nexo-frontend/.env` con:

   ```
   API_BASE_URL=http://localhost:3001/api
   AUTH_MODE=demo
   ```

5. **Instalar y arrancar el frontend**, en otra terminal.

   ```bash
   cd Nexo-frontend
   python3.11 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   reflex run
   ```

   Resultado: http://localhost:3000 abre el dashboard.

Las siguientes veces basta con el paso 1, `npm run start:dev` y `reflex run` (con el entorno virtual
activado). Se detienen con `Ctrl` + `C`. Para levantar solo uno de los dos, omite los pasos del otro.

## Direcciones

| Qué | Dirección |
|---|---|
| Interfaz | http://localhost:3000 |
| Inicio de sesión | http://localhost:3000/login |
| API | http://localhost:3001/api |
| Estado de la API | http://localhost:3001/api/health |
| Base de datos | `localhost:5433` |
| Conexión interna de la interfaz | http://localhost:8000 (no se abre en el navegador) |

Los puertos se cambian en `.env`: `FRONTEND_PORT`, `BACKEND_PORT`, `POSTGRES_HOST_PORT` y
`REFLEX_BACKEND_PORT`. Si cambias `BACKEND_PORT`, cambia también el puerto dentro de `API_BASE_URL`.

## Credenciales de desarrollo

| Dónde | Usuario | Contraseña |
|---|---|---|
| Nexo, administrador | `admin` | `admin` |
| Nexo, usuario de demostración | `demo` | `demo` |
| PostgreSQL, base `nexo` | `nexo` | `cambiar_en_produccion` |

Los usuarios de Finanzas, Vendedor y Técnico los crea el administrador en la pantalla **Usuarios**.

## Problemas frecuentes

| Qué pasa | Qué hacer |
|---|---|
| `port is already allocated` | Otro programa usa ese puerto. Ciérralo o cambia el puerto en `.env` |
| Un contenedor queda `unhealthy` o se reinicia | Mira el motivo con `docker compose logs backend` |
| La demo terminó y pide iniciar sesión | Es lo esperado. Entra con `admin` / `admin`, o borra los datos del sitio en el navegador para empezar otra |
| Pide iniciar sesión aunque el modo sea demo | `AUTH_MODE` debe ser igual en ambos servicios. Corrige `.env` y ejecuta `docker compose up -d` |
| El botón "Iniciar sesión" no hace nada | La página perdió la conexión. Recarga con `Ctrl` + `Shift` + `R` |
| Entra y vuelve a `/login` | Quedó una sesión vieja en el navegador. Borra los datos del sitio o usa una ventana de incógnito |
| "Credenciales incorrectas" con `admin` / `admin` | La base se creó con otra contraseña en `ADMIN_PASSWORD`. Cambiar el `.env` después no la modifica |
| Las pantallas abren vacías o con error | El backend no está arriba: revisa `docker compose ps` |
| Las llamadas a la API no aparecen en el navegador | Es normal: las hace el servidor de la interfaz. Míralas con `docker compose logs -f backend` |
