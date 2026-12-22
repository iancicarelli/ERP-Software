import base64
import json
import time
import uuid
import reflex as rx
import httpx
from typing import ClassVar
from ...config.settings import API_BASE_URL, DEMO_MODE

# ============================================================================
# MODO DEMO — entrar sin login
# ----------------------------------------------------------------------------
# Reemplaza al viejo `AUTH_BYPASS`, que era un booleano hardcodeado que había
# que acordarse de apagar antes de publicar. Ahora sale de `AUTH_MODE` del
# entorno y **el backend participa**: no es que el frontend finja estar
# autenticado, es que la API acepta requests anónimos con un presupuesto
# acotado (`auth/demo-session.service.ts`).
#
# Diferencia que importa: con el bypass viejo, las pantallas cargaban vacías
# porque el backend seguía respondiendo 401 a todo. Acá cargan con datos.
#
# El corte es del backend, no de acá: cuando el presupuesto se agota, la API
# responde 401 y el flujo de siempre —`logout()` → `/login`— hace el resto.
# ============================================================================


class AuthState(rx.State):
    username: str = ""
    password: str = ""
    error_message: str = ""
    is_loading: bool = False
    is_checking_auth: bool = True

    access_token: str = rx.LocalStorage()
    refresh_token: str = rx.LocalStorage()
    logged_in_user: str = rx.LocalStorage()

    # Identidad del visitante anónimo en modo demo. Va en `LocalStorage` para
    # que el presupuesto sea POR NAVEGADOR: sin esto, el backend solo vería la
    # IP del contenedor `frontend` (Reflex llama a la API server-side) y todos
    # los visitantes compartirían una única sesión de demo.
    demo_session_id: str = rx.LocalStorage()

    # Se enciende cuando el backend corta la demo. Lo lee /login para explicar
    # por qué apareció esa pantalla si el usuario nunca cerró sesión.
    demo_expirado: bool = rx.LocalStorage()

    # Cliente httpx persistente propio (AuthState no puede usar
    # APIState.get_http_client() porque es su clase padre — ciclo circular).
    _auth_http_client: ClassVar[httpx.AsyncClient | None] = None

    @classmethod
    def get_auth_client(cls) -> httpx.AsyncClient:
        if cls._auth_http_client is None or cls._auth_http_client.is_closed:
            cls._auth_http_client = httpx.AsyncClient(
                timeout=httpx.Timeout(10.0),
                limits=httpx.Limits(
                    max_connections=5,
                    max_keepalive_connections=3,
                ),
            )
        return cls._auth_http_client

    def set_username(self, username: str):
        self.username = username

    def set_password(self, password: str):
        self.password = password

    # ── Sesión de demostración ─────────────────────────────────────────────

    @rx.var
    def es_demo(self) -> bool:
        """True mientras se navega sin token con `AUTH_MODE=demo`."""
        return DEMO_MODE and not self.access_token

    @rx.var
    def puede_entrar_sin_login(self) -> bool:
        """
        Si /login debe ofrecer la entrada anónima.

        **No se ofrece cuando la demo ya se agotó**: sería un botón para
        saltearse el corte que se acaba de aplicar, y el pedido era justamente
        que después de un rato la app pida iniciar sesión. Sirve para quien cae
        en /login por un bookmark viejo sin haber consumido nada.
        """
        return DEMO_MODE and not self.access_token and not self.demo_expirado

    @rx.var
    def nombre_visible(self) -> str:
        """Lo que muestra el perfil del sidebar. En demo no hay usuario logueado."""
        if self.logged_in_user:
            return self.logged_in_user
        return "Invitado" if DEMO_MODE else ""

    @rx.var
    def rol_visible(self) -> str:
        if self.logged_in_user:
            return "Usuario activo"
        return "Sesión de demostración" if DEMO_MODE else ""

    def _asegurar_demo_session_id(self) -> str:
        """
        Id del visitante para `X-Demo-Session`. Se genera una vez y queda en
        `LocalStorage`: si se regenerara en cada request, cada llamada estrenaría
        presupuesto y la demo no caducaría nunca.

        Estrenar id es también lo único que limpia `demo_expirado`: es el caso
        del visitante nuevo (o del que borró su `localStorage`), el único en el
        que el aviso de "la demo terminó" ya no corresponde.
        """
        if not self.demo_session_id:
            self.demo_session_id = uuid.uuid4().hex
            self.demo_expirado = False
        return self.demo_session_id

    async def check_already_logged_in(self):
        if self.access_token:
            return rx.redirect("/")

    async def do_login(self):
        self.error_message = ""
        self.is_loading = True
        yield

        url = f"{API_BASE_URL}/token/"
        payload = {"username": self.username, "password": self.password}

        client = self.get_auth_client()
        try:
            response = await client.post(url, json=payload)
            if response.status_code == 200:
                data = response.json()
                self.access_token = data.get("access", "")
                self.refresh_token = data.get("refresh", "")
                self.logged_in_user = self.username
                # Loguearse cierra el aviso de demo expirada: a partir de acá
                # los requests van con Bearer y el presupuesto no aplica.
                self.demo_expirado = False

                self.is_loading = False
                self.username = ""
                self.password = ""
                yield rx.redirect("/")
                return
            else:
                self.error_message = "Credenciales incorrectas."
        except Exception:
            self.error_message = "Error de conexión con el servidor."

        self.is_loading = False

    def _decode_jwt_exp(self, token: str) -> int | None:
        """
        Decodifica el claim `exp` del payload JWT sin verificar firma.
        Retorna el timestamp de expiración o None si el token es inválido/ilegible.
        """
        try:
            parts = token.split(".")
            if len(parts) != 3:
                return None
            payload_b64 = parts[1]
            # Padding base64url
            padding = 4 - len(payload_b64) % 4
            if padding != 4:
                payload_b64 += "=" * padding
            payload_bytes = base64.urlsafe_b64decode(payload_b64)
            payload = json.loads(payload_bytes)
            exp = payload.get("exp")
            return int(exp) if exp is not None else None
        except Exception:
            return None

    async def verify_token(self):
        self.is_checking_auth = True
        yield

        if not self.access_token:
            # Modo demo: se entra igual. No hay token que verificar —la sesión
            # anónima vive en el backend— así que la página carga y el primer
            # request de datos es el que estrena (o agota) el presupuesto.
            if DEMO_MODE:
                # No se limpia `demo_expirado` acá: si la demo se agotó, volver
                # a entrar por la URL no la revive —el backend sigue devolviendo
                # 401— y borrar la marca solo haría que /login apareciera sin
                # explicación. La limpia estrenar un id de sesión, o loguearse.
                self._asegurar_demo_session_id()
                self.is_checking_auth = False
                return

            self.is_checking_auth = False
            yield rx.redirect("/login")
            return

        # Verificación local: leer exp sin llamar a la red
        exp = self._decode_jwt_exp(self.access_token)
        now = time.time()
        REFRESH_THRESHOLD = 300  # refrescar si quedan menos de 5 minutos

        if exp is not None:
            if exp - now > REFRESH_THRESHOLD:
                # Token válido y con margen suficiente — no necesita red
                self.is_checking_auth = False
                return
            else:
                # Expirado o por expirar — refrescar directamente sin verify
                await self.do_refresh()
                return

        # Fallback: no se pudo leer el exp (token corrupto o formato inesperado)
        # Usar el comportamiento original con POST /token/verify/
        url = f"{API_BASE_URL}/token/verify/"
        payload = {"token": self.access_token}

        client = self.get_auth_client()
        try:
            response = await client.post(url, json=payload)
            if response.status_code != 200:
                await self.do_refresh()
            else:
                self.is_checking_auth = False
        except Exception:
            self.is_checking_auth = False

    async def do_refresh(self):
        if not self.refresh_token:
            return self.logout()

        url = f"{API_BASE_URL}/token/refresh/"
        payload = {"refresh": self.refresh_token}

        client = self.get_auth_client()
        try:
            response = await client.post(url, json=payload)
            if response.status_code == 200:
                data = response.json()
                self.access_token = data.get("access", "")
                self.is_checking_auth = False
            else:
                return self.logout()
        except Exception:
            return self.logout()

    def logout(self):
        # En modo demo un 401 no es "se venció tu sesión": es "se acabó la
        # demo". Se deja la marca para que /login lo explique, porque el usuario
        # nunca se logueó y de otro modo la pantalla aparece sin motivo.
        if DEMO_MODE and not self.access_token:
            self.demo_expirado = True

        self.access_token = ""
        self.refresh_token = ""
        self.logged_in_user = ""
        self.is_checking_auth = False

        return rx.redirect("/login")

    async def logout_and_clear(self):
        # Salida explícita del usuario: no es una demo agotada.
        self.demo_expirado = False

        # Primero limpiar solo el estado local de filtros,
        # SIN disparar _perform_load() (los tokens siguen válidos aquí)
        from ...states.clients.client_table_state import ClientTableState
        from ...states.work_orders.orders_table_state import OrderTableState
        from ...states.service.service_table_state import ServiceTableState
        from ...states.payments.payment_table_state import PaymentTableState
        from ...states.transfers.transfer_table_state import TransferTableState

        yield ClientTableState.clear_filters_only()
        yield OrderTableState.clear_filters_only()
        yield ServiceTableState.clear_filters_only()
        yield PaymentTableState.clear_filters_only()
        yield TransferTableState.clear_filters_only()

        # Luego vaciar tokens y redirigir
        self.access_token = ""
        self.refresh_token = ""
        self.logged_in_user = ""
        self.is_checking_auth = False
        yield rx.redirect("/login")