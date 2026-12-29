import base64
import json
import time
import uuid
import reflex as rx
import httpx
from typing import ClassVar
from ...config.permisos import (
    EDITAN,
    FINANZAS,
    NOMBRES_DE_ROL,
    RUTAS_RESTRINGIDAS,
    SIN_TECNICO,
    inicio_de,
)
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

    # `sync`: el backend entrega un refresh token nuevo en cada renovación y
    # anula el anterior, así que las otras pestañas tienen que enterarse.
    access_token: str = rx.LocalStorage(sync=True)
    refresh_token: str = rx.LocalStorage(sync=True)
    logged_in_user: str = rx.LocalStorage(sync=True)

    # Identidad del visitante anónimo en modo demo. Va en `LocalStorage` para
    # que el presupuesto sea POR NAVEGADOR: sin esto, el backend solo vería la
    # IP del contenedor `frontend` (Reflex llama a la API server-side) y todos
    # los visitantes compartirían una única sesión de demo.
    demo_session_id: str = rx.LocalStorage()

    # Se enciende cuando el backend corta la demo. Lo lee /login para explicar
    # por qué apareció esa pantalla si el usuario nunca cerró sesión.
    # Es texto ("1" o vacío) y no un bool: `localStorage` solo guarda texto, y
    # un `False` volvía como "false", que cuenta como verdadero.
    demo_agotada: str = rx.LocalStorage()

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
        return DEMO_MODE and not self.access_token and not self.demo_agotada

    @rx.var
    def nombre_visible(self) -> str:
        """Lo que muestra el perfil del sidebar. En demo no hay usuario logueado."""
        if self.logged_in_user:
            return self.logged_in_user
        return "Invitado" if DEMO_MODE else ""

    @rx.var
    def rol_visible(self) -> str:
        if self.logged_in_user:
            return NOMBRES_DE_ROL.get(self.rol, "")
        return "Sesión de demostración" if DEMO_MODE else ""

    # ── Permisos ───────────────────────────────────────────────────────────
    # Solo deciden qué se muestra; el backend vuelve a comprobar todo.

    @rx.var
    def rol(self) -> str:
        if self.access_token:
            return str(self._claims(self.access_token).get("rol", ""))
        return "admin" if DEMO_MODE else ""

    @rx.var
    def es_admin(self) -> bool:
        return self.rol == "admin"

    @rx.var
    def es_tecnico(self) -> bool:
        return self.rol == "tecnico"

    @rx.var
    def puede_editar(self) -> bool:
        return self.rol in EDITAN

    @rx.var
    def puede_finanzas(self) -> bool:
        return self.rol in FINANZAS

    @rx.var
    def ve_finanzas(self) -> bool:
        return self.rol in SIN_TECNICO

    @rx.var
    def puede_anotar(self) -> bool:
        return self.rol in EDITAN or self.rol == "tecnico"

    @rx.var
    def administra_usuarios(self) -> bool:
        # La sesión anónima de la demo no llega a las cuentas.
        return bool(self.access_token) and self.rol == "admin"

    def _desvio_por_rol(self) -> str:
        """Ruta a la que hay que mandarlo si no puede abrir la actual, o vacío."""
        ruta = self.router.url.path.rstrip("/") or "/"
        permitidos = RUTAS_RESTRINGIDAS.get(ruta)
        if permitidos is None or self.rol in permitidos:
            return ""
        # Un token viejo o ilegible no trae rol: ninguna ruta serviría de destino.
        return inicio_de(self.rol) if self.rol else "/login"

    def _asegurar_demo_session_id(self) -> str:
        """
        Id del visitante para `X-Demo-Session`. Se genera una vez y queda en
        `LocalStorage`: si se regenerara en cada request, cada llamada estrenaría
        presupuesto y la demo no caducaría nunca.

        Estrenar id es también lo único que limpia `demo_agotada`: es el caso
        del visitante nuevo (o del que borró su `localStorage`), el único en el
        que el aviso de "la demo terminó" ya no corresponde.
        """
        if not self.demo_session_id:
            self.demo_session_id = uuid.uuid4().hex
            self.demo_agotada = ""
        return self.demo_session_id

    async def check_already_logged_in(self):
        if self.access_token and self.rol:
            return rx.redirect(inicio_de(self.rol))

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
                self.demo_agotada = ""

                self.is_loading = False
                self.username = ""
                self.password = ""
                yield rx.redirect(inicio_de(self.rol))
                return
            else:
                self.error_message = "Credenciales incorrectas."
        except Exception:
            self.error_message = "Error de conexión con el servidor."

        self.is_loading = False

    @staticmethod
    def _claims(token: str) -> dict:
        """Payload del JWT sin verificar la firma, o `{}` si es ilegible."""
        try:
            payload = token.split(".")[1]
            payload += "=" * (-len(payload) % 4)
            claims = json.loads(base64.urlsafe_b64decode(payload))
            return claims if isinstance(claims, dict) else {}
        except Exception:
            return {}

    def _decode_jwt_exp(self, token: str) -> int | None:
        """El claim `exp`, o None si el token es inválido o ilegible."""
        exp = self._claims(token).get("exp")
        return int(exp) if isinstance(exp, (int, float)) else None

    async def verify_token(self):
        self.is_checking_auth = True
        yield

        redireccion = await self._comprobar_sesion()

        if redireccion is None:
            desvio = self._desvio_por_rol()
            if desvio:
                redireccion = rx.redirect(desvio)

        self.is_checking_auth = False
        if redireccion is not None:
            yield redireccion

    async def _comprobar_sesion(self):
        """Renueva la sesión si hace falta. Devuelve a dónde ir si ya no sirve."""
        if not self.access_token:
            # Modo demo: se entra igual. No hay token que verificar —la sesión
            # anónima vive en el backend— así que la página carga y el primer
            # request de datos es el que estrena (o agota) el presupuesto.
            if DEMO_MODE:
                # No se limpia `demo_agotada` acá: si la demo se agotó, volver
                # a entrar por la URL no la revive —el backend sigue devolviendo
                # 401— y borrar la marca solo haría que /login apareciera sin
                # explicación. La limpia estrenar un id de sesión, o loguearse.
                self._asegurar_demo_session_id()
                return None
            return rx.redirect("/login")

        # Verificación local: leer exp sin llamar a la red
        exp = self._decode_jwt_exp(self.access_token)
        REFRESH_THRESHOLD = 300  # refrescar si quedan menos de 5 minutos

        # Un token de antes de los roles también se renueva: el backend ya no lo
        # acepta y hay que volver a entrar.
        if exp is not None and exp - time.time() > REFRESH_THRESHOLD and self.rol:
            return None

        return await self.do_refresh()

    async def do_refresh(self):
        """None si la sesión sigue; si no, la redirección a /login."""
        if not self.refresh_token:
            return self.logout()

        url = f"{API_BASE_URL}/token/refresh/"
        payload = {"refresh": self.refresh_token}

        client = self.get_auth_client()
        try:
            response = await client.post(url, json=payload)
            if response.status_code != 200:
                return self.logout()
            data = response.json()
            self.access_token = data["access"]
            self.refresh_token = data["refresh"]
            return None
        except Exception:
            return self.logout()

    def _olvidar_todo(self):
        """
        Vuelve a cero este estado y todos los que heredan de él: tablas, fichas y
        filtros. Sin esto, quien entre después en la misma pestaña vería lo que
        dejó cargado el anterior, aunque su rol no se lo permita.
        """
        auth = self
        # `logout()` se llama casi siempre desde un estado hijo.
        while type(auth) is not AuthState:
            auth = auth.parent_state

        demo = (auth.demo_session_id, auth.demo_agotada)
        auth.reset()
        auth.demo_session_id, auth.demo_agotada = demo
        auth.is_checking_auth = False

    def logout(self):
        """La sesión dejó de valer (401)."""
        self._olvidar_todo()
        return rx.redirect("/login")

    async def logout_and_clear(self):
        """Salida explícita: también cierra la sesión en el backend."""
        refresh = self.refresh_token
        self._olvidar_todo()
        # Salió por su cuenta: no es una demo agotada.
        self.demo_agotada = ""
        yield rx.redirect("/login")

        if refresh:
            try:
                await self.get_auth_client().post(
                    f"{API_BASE_URL}/token/logout/", json={"refresh": refresh}
                )
            except httpx.HTTPError as e:
                print(f"AuthState: no se pudo cerrar la sesión en el backend: {e}")
