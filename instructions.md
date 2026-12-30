# Instrucciones para levantar Nexo

Guía paso a paso para tener Nexo funcionando en tu computador. Cada paso dice qué deberías ver.

Se permite levantarlo solo para evaluarlo; cualquier otro uso necesita permiso escrito. Ver la [licencia](LICENSE).

Las claves que aparecen aquí son solo para desarrollo local. No sirven para un servidor real.

- [Requisitos](#requisitos)
- [Primera vez](#primera-vez)
- [Probar el pago en línea](#probar-el-pago-en-línea)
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
   git clone https://github.com/iancicarelli/ERP-Software.git
   cd ERP-Software
   ```

   Resultado: una carpeta con `Nexo-backend/`, `Nexo-frontend/` y `docker-compose.yml`.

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

   Resultado: aparecen cinco perfiles. Elige uno para entrar, sin contraseña. Para ver otro, usa
   **Cambiar de perfil** en la banda de abajo.

El `.env` de ejemplo viene en modo **demo**: una distribuidora ficticia con un año de compras, pedidos y
pagos. Los datos vuelven a su estado original todos los días a las 04:00.

### Empezar con datos propios

El modo **strict** parte con la base vacía y pide usuario y contraseña. Se elige **antes** del primer
arranque, en el `.env`:

```
AUTH_MODE=strict
ADMIN_USERNAME=admin
ADMIN_PASSWORD=una-clave-propia
```

Para una segunda instalación junto a la demo, usa otra copia de la carpeta con otros puertos y otro
nombre: `COMPOSE_PROJECT_NAME=mi-empresa` en su `.env`.

## Probar el pago en línea

Usa el ambiente de pruebas de Transbank: el formulario es el real y **no se cobra dinero**. Necesita
internet, pero no una cuenta ni claves.

En tu computador viene apagado y se activa con el paso 1. En la configuración para
[publicar la demo](#publicar-en-un-servidor) ya viene activado.

1. **Activarlo.** En el `.env`, cambia esta línea y vuelve a levantar:

   ```
   WEBPAY_AMBIENTE=integracion
   ```

   ```bash
   docker compose up -d --wait
   ```

   Resultado: los contenedores quedan `Healthy`.

2. **Copiar el enlace.** Entra como Administrador, Vendedor o Finanzas, abre un pedido confirmado que tenga
   saldo y presiona **Enlace de pago**.

   Resultado: una dirección que empieza con `http://localhost:3000/pagar/`.

3. **Pagar.** Abre el enlace en una ventana de incógnito y presiona **Pagar con Webpay**. Usa los datos de
   prueba que muestra la página:

   | Dato | Valor |
   |---|---|
   | Tarjeta | VISA 4051 8856 0044 6623 |
   | CVV y vencimiento | 123 y cualquier fecha futura |
   | RUT y clave del banco | 11.111.111-1 y 123 |

   Resultado: el banco de prueba deja elegir entre aceptar y rechazar. Si aceptas, vuelves a Nexo con "Pago
   recibido" y el pedido queda pagado.

4. **Reembolsar.** Como Finanzas o Administrador, abre el pago en **Finanzas** y presiona **Reembolsar**.

   Resultado: el pago desaparece y el pedido vuelve a tener saldo.

Si abres Nexo desde otra dirección, por ejemplo la IP del computador, escríbela en `URL_PUBLICA`: ahí vuelve
el cliente después de pagar.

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
| Bajaste una versión nueva con `git pull` | `docker compose up -d --build` |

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

   Para probar el pago en línea agrega `WEBPAY_AMBIENTE=integracion`, `URL_PUBLICA=http://localhost:3000` y
   `URL_RETORNO=http://localhost:8000`.

3. **Instalar y arrancar el backend.**

   ```bash
   cd Nexo-backend
   npm ci
   npx prisma migrate deploy
   npm run prisma:seed
   npm run start:dev
   ```

   Resultado: http://localhost:3001/api/health responde `"status":"ok"`. Deja esa terminal abierta.

4. **Configurar el frontend.** Crea `Nexo-frontend/.env` con:

   ```
   API_BASE_URL=http://localhost:3001/api
   ```

5. **Instalar y arrancar el frontend**, en otra terminal.

   ```bash
   cd Nexo-frontend
   python3.11 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   reflex run
   ```

   Resultado: http://localhost:3000 muestra los perfiles para entrar.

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
| Conexión interna de la interfaz | http://localhost:8000 (no se abre a mano; por ahí vuelve también el pago en línea) |

Los puertos se cambian en `.env`: `FRONTEND_PORT`, `BACKEND_PORT`, `POSTGRES_HOST_PORT` y
`REFLEX_BACKEND_PORT`. Si cambias `BACKEND_PORT`, cambia también el puerto dentro de `API_BASE_URL`.

## Credenciales de desarrollo

| Dónde | Usuario | Contraseña |
|---|---|---|
| Nexo en modo demo | Se elige un perfil | No pide |
| Nexo en modo strict | `ADMIN_USERNAME` del `.env` | `ADMIN_PASSWORD` del `.env` |
| PostgreSQL, base `nexo` | `nexo` | `cambiar_en_produccion` |

En modo strict, las demás cuentas las crea el administrador en **Usuarios**, dentro del menú de su cuenta.

## Problemas frecuentes

| Qué pasa | Qué hacer |
|---|---|
| `port is already allocated` | Otro programa usa ese puerto. Ciérralo o cambia el puerto en `.env` |
| Un contenedor queda `unhealthy` o se reinicia | Mira el motivo con `docker compose logs backend` |
| El backend no arranca y dice que la base no es de demo | `AUTH_MODE` cambió después de crear la base, o la base es de una versión anterior con datos. Usa `strict` |
| "Demasiadas entradas a la demo" o "contraseñas equivocadas" | Es un límite por visitante. Espera lo que indica el mensaje, o reinicia el backend con `docker compose restart backend` |
| El botón "Iniciar sesión" no hace nada | La página perdió la conexión. Recarga con `Ctrl` + `Shift` + `R` |
| Entra y vuelve a `/login` | Quedó una sesión vieja en el navegador. Borra los datos del sitio o usa una ventana de incógnito |
| "Credenciales incorrectas" con el administrador | La base se creó con otra contraseña en `ADMIN_PASSWORD`. Cambiar el `.env` después no la modifica |
| Las pantallas abren vacías o con error | El backend no está arriba: revisa `docker compose ps` |
| "Webpay no está respondiendo" | Transbank no contestó, o el equipo no tiene internet. Intenta de nuevo en unos minutos |
| La tarjeta de prueba no pasa | El formulario falla si se completa muy rápido o pegando los datos. Escríbelos a mano |
| Las llamadas a la API no aparecen en el navegador | Es normal: las hace el servidor de la interfaz. Míralas con `docker compose logs -f backend` |

## Publicar en un servidor

La carpeta [`deploy/`](deploy) tiene lo necesario para un servidor que ya use Caddy: `compose.yml`, sin
puertos abiertos; `nexo.caddy`, con el sitio; y `.env.example`, con las claves por completar. Para probarlo
antes en tu computador, con HTTPS, sigue la primera línea de [`deploy/local/compose.yml`](deploy/local/compose.yml)
y usa `URL_PUBLICA=https://localhost`.

Ese `.env.example` publica la demo, con el pago en línea de prueba activado. Para una empresa cambia dos líneas antes
del primer arranque: `AUTH_MODE=strict` y `WEBPAY_AMBIENTE=apagado`. Con `strict` y el modo de
prueba no arranca, porque sus pedidos quedarían pagados sin que entre dinero.
