import os

# URL base del NUEVO backend de Nexo (aún por construir en ../Nexo-backend).
# Se toma de la variable de entorno API_BASE_URL (ver .env / .env.example).
# Si no está definida, se usa un backend local por defecto para poder levantar
# el frontend de forma aislada durante el desarrollo, sin depender del backend
# antiguo. El contrato de endpoints/entidades esperado está documentado en el
# esquema de BD del nuevo backend (Nexo-backend/DATABASE_SCHEMA.md, git-ignored).
DEFAULT_API_BASE_URL = "http://localhost:8000/api"

API_BASE_URL = os.getenv("API_BASE_URL") or DEFAULT_API_BASE_URL


# ── Modo de autenticación ───────────────────────────────────────────────────
# Espeja `AUTH_MODE` del backend y TIENE QUE COINCIDIR con él:
#
#   strict → hay que loguearse; `verify_token` redirige a /login sin token.
#   demo   → se entra sin login. El frontend genera un id de sesión de
#            demostración por navegador y lo manda en `X-Demo-Session`; el
#            backend le da un presupuesto (minutos / requests) y, cuando se
#            agota, responde 401 y la app cae a /login.
#
# Si el frontend dijera `demo` y el backend `strict`, la app cargaría y todas
# las pantallas saldrían vacías: cada request se iría en 401 sin que nada lo
# explique. Por eso el default es `strict` en los dos lados.
DEMO_MODE = (os.getenv("AUTH_MODE") or "strict").strip().lower() == "demo"
