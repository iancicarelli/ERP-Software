import reflex as rx

from ...config.permisos import NOMBRES_DE_ROL
from ...config.settings import API_BASE_URL
from ...dtos.user_dto import UserDTO
from ..api.api_state import APIState

API_URL = f"{API_BASE_URL}/usuarios/"
PAGE_SIZE = 100


class UsersState(APIState):
    """Cuentas y roles. Solo la abre un administrador (`config/permisos.py`)."""

    usuarios: list[UserDTO] = []
    tecnicos: list[list[str]] = []
    loading: bool = False
    saving: bool = False
    # Errores por campo tal como los manda la API; "detail" son los generales.
    errores: dict[str, str] = {}

    # Un mismo diálogo crea (editando_id == 0) y edita.
    form_abierto: bool = False
    editando_id: int = 0
    f_username: str = ""
    f_email: str = ""
    f_password: str = ""
    f_rol: str = "vendedor"
    f_tecnico: str = ""
    f_activo: bool = True

    clave_abierta: bool = False
    clave_usuario_id: int = 0
    clave_username: str = ""
    clave_nueva: str = ""

    @rx.var
    def es_la_propia(self) -> bool:
        return self.editando_id > 0 and self.f_username == self.logged_in_user

    @rx.event
    def set_f_username(self, valor: str):
        self.f_username = valor

    @rx.event
    def set_f_email(self, valor: str):
        self.f_email = valor

    @rx.event
    def set_f_password(self, valor: str):
        self.f_password = valor

    @rx.event
    def set_f_rol(self, valor: str):
        self.f_rol = valor

    @rx.event
    def set_f_tecnico(self, valor: str):
        self.f_tecnico = valor

    @rx.event
    def set_f_activo(self, valor: bool):
        self.f_activo = valor

    @rx.event
    def set_clave_nueva(self, valor: str):
        self.clave_nueva = valor

    @rx.event
    def set_form_abierto(self, abierto: bool):
        self.form_abierto = abierto
        # La contraseña no se queda en el estado después de cerrar.
        self.f_password = ""

    @rx.event
    def set_clave_abierta(self, abierta: bool):
        self.clave_abierta = abierta
        self.clave_nueva = ""

    async def _todos(self, url: str) -> list[dict] | None:
        """Todas las páginas de un listado, o None si alguna falla."""
        filas: list[dict] = []
        page = 1
        while True:
            response = await self.fetch_with_auth(
                url, params={"page": page, "page_size": PAGE_SIZE}
            )
            if response is None or response.status_code != 200:
                return None
            data = response.json()
            filas += data["results"]
            if data["next"] is None:
                return filas
            page += 1

    @rx.event
    async def load(self):
        if not self.administra_usuarios:
            return

        self.loading = True
        yield

        usuarios = await self._todos(API_URL)
        tecnicos = await self._todos(f"{API_BASE_URL}/tecnicos-ordenes/")
        self.loading = False

        if usuarios is None or tecnicos is None:
            yield rx.toast.error("No se pudieron cargar los usuarios")
            return

        self.usuarios = [UserDTO(**fila) for fila in usuarios]
        self.tecnicos = [
            [
                str(t["id"]),
                " ".join(
                    p for p in (t["nombre1"], t["apellido1"], t.get("apellido2")) if p
                ),
            ]
            for t in tecnicos
        ]

    @rx.event
    def nuevo(self):
        self.errores = {}
        self.editando_id = 0
        self.f_username = self.f_email = self.f_password = self.f_tecnico = ""
        self.f_rol = "vendedor"
        self.f_activo = True
        self.form_abierto = True

    @rx.event
    def editar(self, usuario_id: int):
        usuario = next((u for u in self.usuarios if u.id == usuario_id), None)
        if usuario is None:
            return
        self.errores = {}
        self.editando_id = usuario.id
        self.f_username = usuario.username
        self.f_email = usuario.email or ""
        self.f_rol = usuario.rol
        self.f_tecnico = str(usuario.tecnico or "")
        self.f_activo = usuario.is_active
        self.form_abierto = True

    @rx.event
    def pedir_clave(self, usuario_id: int, username: str):
        self.errores = {}
        self.clave_usuario_id = usuario_id
        self.clave_username = username
        self.clave_nueva = ""
        self.clave_abierta = True

    async def _enviar(self, method: str, url: str, payload: dict) -> bool:
        """True si se guardó; si no, deja los motivos en `errores`."""
        self.errores = {}
        response = await self.fetch_with_auth(url, method=method, json_data=payload)

        if response is None:
            self.errores = {"detail": "No se pudo conectar con el servidor."}
            return False
        if response.is_success:
            return True

        try:
            self.errores = {
                campo: " ".join(e) if isinstance(e, list) else str(e)
                for campo, e in response.json().items()
            }
        except (ValueError, AttributeError):
            self.errores = {"detail": f"Error {response.status_code}"}
        return False

    @rx.event
    async def guardar(self):
        payload = {"email": self.f_email.strip(), "rol": self.f_rol}
        if self.f_rol == "tecnico":
            payload["tecnico"] = int(self.f_tecnico) if self.f_tecnico else None

        if self.editando_id:
            method, url = "PATCH", f"{API_URL}{self.editando_id}/"
            payload["is_active"] = self.f_activo
        else:
            method, url = "POST", API_URL
            payload["username"] = self.f_username.strip()
            payload["password"] = self.f_password

        self.saving = True
        yield
        guardado = await self._enviar(method, url, payload)
        self.saving = False

        if guardado:
            self.form_abierto = False
            self.f_password = ""
            yield rx.toast.success("Usuario guardado")
            yield UsersState.load

    @rx.event
    async def guardar_clave(self):
        self.saving = True
        yield
        guardada = await self._enviar(
            "POST",
            f"{API_URL}{self.clave_usuario_id}/password/",
            {"password": self.clave_nueva},
        )
        self.saving = False

        if guardada:
            self.clave_abierta = False
            self.clave_nueva = ""
            yield rx.toast.success("Contraseña cambiada")


OPCIONES_DE_ROL = list(NOMBRES_DE_ROL.items())
