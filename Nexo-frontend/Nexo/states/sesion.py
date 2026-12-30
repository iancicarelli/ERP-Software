"""Quién está usando la aplicación y cómo se habla con la API."""
import asyncio
import base64
import json
import time
from dataclasses import dataclass, field
from typing import Any, ClassVar
from weakref import WeakValueDictionary

import httpx
import reflex as rx

from ..config.permisos import (
    ADMIN,
    BODEGA,
    COBRANZA,
    FINANZAS,
    NOMBRES_DE_ROL,
    SECCIONES,
    VENTAS,
    puede_abrir,
)
from ..config.settings import API_BASE_URL

# Se renueva la sesión cuando le quedan menos de cinco minutos.
MARGEN_DE_RENOVACION = 300
SIN_CONEXION = "No hay conexión con el servidor. Revisa tu red e intenta de nuevo."


@dataclass
class Perfil:
    """Una de las cuentas con que se entra a la demo."""

    perfil: str = ""
    nombre: str = ""
    rol: str = ""
    nombre_rol: str = ""
    puede: str = ""


@dataclass
class Respuesta:
    estado: int = 0
    datos: Any = None
    contenido: bytes = b""
    # Lo que hay que devolver desde el evento cuando la sesión ya no sirve:
    # Reflex solo ejecuta lo que el evento retorna.
    salida: Any = None
    errores: dict[str, str] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return 200 <= self.estado < 300

    @property
    def mensaje(self) -> str:
        """El error en una frase, para los avisos."""
        return " ".join(dict.fromkeys(self.errores.values())) or SIN_CONEXION


def leer_errores(cuerpo: Any) -> dict[str, str]:
    """`{campo: [mensajes]}` o `{detail: "…"}` → `{campo: mensaje}`."""
    if not isinstance(cuerpo, dict):
        return {}
    return {
        clave: " ".join(map(str, valor)) if isinstance(valor, list) else str(valor)
        for clave, valor in cuerpo.items()
    }


class Sesion(rx.State):
    # `sync`: cada renovación anula el token anterior, así que las otras
    # pestañas tienen que enterarse.
    access_token: str = rx.LocalStorage(sync=True)
    refresh_token: str = rx.LocalStorage(sync=True)
    nombre: str = rx.LocalStorage(sync=True)

    comprobando: bool = True
    entrando: str = ""  # el perfil o "clave" mientras se entra
    error_entrada: str = ""
    aviso_red: str = ""

    es_demo: bool = False
    perfiles: list[Perfil] = []
    modo_leido: bool = False

    _http: ClassVar[httpx.AsyncClient | None] = None
    # Uno por sesión, no por visitante ni por pestaña. Se borra solo cuando nadie lo usa.
    _turnos: ClassVar[WeakValueDictionary[str, asyncio.Lock]] = WeakValueDictionary()

    # ── Permisos ───────────────────────────────────────────────────────────

    @rx.var
    def rol(self) -> str:
        return str(self._claims(self.access_token).get("rol", ""))

    @rx.var
    def nombre_rol(self) -> str:
        return NOMBRES_DE_ROL.get(self.rol, "")

    @rx.var
    def iniciales(self) -> str:
        return "".join(p[0] for p in self.nombre.split()[:2]).upper()

    @rx.var
    def secciones(self) -> list[str]:
        return [s for s, roles in SECCIONES.items() if self.rol in roles]

    @rx.var
    def es_admin(self) -> bool:
        return self.rol in ADMIN

    @rx.var
    def vende(self) -> bool:
        return self.rol in VENTAS

    @rx.var
    def en_bodega(self) -> bool:
        return self.rol in BODEGA

    @rx.var
    def en_finanzas(self) -> bool:
        return self.rol in FINANZAS

    @rx.var
    def cobra(self) -> bool:
        return self.rol in COBRANZA

    @rx.var
    def reparte(self) -> bool:
        return self.rol == "repartidor"

    def _si_puede(self, ruta: str) -> str:
        """La ruta, o nada si su rol volvería al Inicio: queda el texto sin enlace."""
        return ruta if ruta and puede_abrir(ruta.split("?")[0], self.rol) else ""

    # ── API ────────────────────────────────────────────────────────────────

    @classmethod
    def _cliente(cls) -> httpx.AsyncClient:
        if Sesion._http is None or Sesion._http.is_closed:
            Sesion._http = httpx.AsyncClient(
                timeout=httpx.Timeout(20.0),
                limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            )
        return Sesion._http

    def _encabezados(self, token: str = "") -> dict[str, str]:
        # La API la llama este servidor: sin esto, todos los visitantes tendrían
        # la misma IP y compartirían los límites de uso.
        ip = self.router.session.client_ip
        return {
            **({"X-Forwarded-For": ip} if ip else {}),
            **({"Authorization": f"Bearer {token}"} if token else {}),
        }

    async def _pedir(
        self, metodo: str, ruta: str, params: dict | None = None, cuerpo: Any = None, espera: float = 20.0
    ) -> Respuesta:
        """
        Llama a la API con la sesión abierta y la renueva si venció. Si ya no
        sirve, `salida` trae la redirección a /login: **quien llame tiene que
        devolverla**.
        """
        if not self.access_token:
            return Respuesta(salida=self._salir())
        self.aviso_red = ""
        usado = self.access_token
        try:
            r = await self._enviar(metodo, ruta, params, cuerpo, usado, espera)
            if r.status_code == 401:
                if not await self._renovar(usado):
                    return Respuesta(401, salida=self._salir())
                r = await self._enviar(metodo, ruta, params, cuerpo, self.access_token, espera)
                if r.status_code == 401:
                    return Respuesta(401, salida=self._salir())
        except httpx.RequestError as error:
            print(f"API {metodo} {ruta}: {error!r}")
            self.aviso_red = SIN_CONEXION
            return Respuesta()

        datos = None
        if "json" in r.headers.get("content-type", ""):
            datos = r.json()
        respuesta = Respuesta(r.status_code, datos, r.content)
        if not respuesta.ok:
            respuesta.errores = leer_errores(datos)
            if r.status_code == 429 or r.status_code >= 500:
                self.aviso_red = respuesta.mensaje
        return respuesta

    async def _enviar(self, metodo, ruta, params=None, cuerpo=None, token="", espera=20.0) -> httpx.Response:
        return await self._cliente().request(
            metodo,
            f"{API_BASE_URL}{ruta}",
            params=params,
            json=cuerpo,
            headers=self._encabezados(token),
            timeout=httpx.Timeout(espera, connect=5.0),
        )

    async def _renovar(self, usado: str) -> bool:
        # Con un turno para todos, una API lenta con uno haría esperar a los demás.
        sesion = self._claims(usado).get("sid") or usado
        turno = Sesion._turnos.setdefault(sesion, asyncio.Lock())
        async with turno:
            # Otro pedido pudo renovarla mientras este esperaba.
            if self.access_token != usado:
                return bool(self.access_token)
            if not self.refresh_token:
                return False
            r = await self._cliente().post(
                f"{API_BASE_URL}/token/refresh/",
                json={"refresh": self.refresh_token},
                headers=self._encabezados(),
            )
            if r.status_code != 200:
                return False
            self.access_token = r.json()["access"]
            self.refresh_token = r.json()["refresh"]
            return True

    @staticmethod
    def _claims(token: str) -> dict:
        """El contenido del token sin verificar la firma, que es cosa de la API."""
        try:
            parte = token.split(".")[1]
            claims = json.loads(base64.urlsafe_b64decode(parte + "=" * (-len(parte) % 4)))
            return claims if isinstance(claims, dict) else {}
        except (IndexError, ValueError):
            return {}

    # ── Entrar y salir ─────────────────────────────────────────────────────

    @rx.event
    async def comprobar(self):
        """Va primero en el `on_load` de cada página con sesión."""
        self.comprobando = True
        yield
        await self._leer_modo()
        salida = await self._comprobar()
        self.comprobando = False
        if salida is not None:
            yield salida

    async def _comprobar(self):
        if not self.access_token or not self.rol:
            return self._salir()
        vence = self._claims(self.access_token).get("exp", 0)
        if vence - time.time() < MARGEN_DE_RENOVACION:
            try:
                if not await self._renovar(self.access_token):
                    return self._salir()
            except httpx.RequestError:
                self.aviso_red = SIN_CONEXION
                return None
        if not puede_abrir(self.router.url.path.rstrip("/") or "/", self.rol):
            return rx.redirect("/")
        return None

    async def _leer_modo(self):
        """La demo la decide el backend: el frontend solo pregunta."""
        if self.modo_leido:
            return
        try:
            r = await self._cliente().get(
                f"{API_BASE_URL}/demo/perfiles/", headers=self._encabezados()
            )
        except httpx.RequestError:
            return
        if r.status_code == 200:
            self.es_demo = True
            self.perfiles = [
                Perfil(p["perfil"], p["nombre"], p["rol"], NOMBRES_DE_ROL.get(p["rol"], ""), p["puede"])
                for p in r.json()["perfiles"]
            ]
        self.modo_leido = r.status_code in (200, 404)

    @rx.event
    async def abrir_entrada(self):
        self.error_entrada = ""
        self.entrando = ""
        self.modo_leido = False
        self.es_demo = False
        await self._leer_modo()
        if not self.modo_leido:
            self.error_entrada = SIN_CONEXION
        self.comprobando = False
        if self.access_token and self.rol:
            return rx.redirect("/")

    @rx.event
    async def entrar(self, datos: dict):
        async for paso in self._entrar(
            "clave", "/token/", {k: datos.get(k, "") for k in ("username", "password")}
        ):
            yield paso

    @rx.event
    async def entrar_como(self, perfil: str):
        async for paso in self._entrar(perfil, "/demo/entrar/", {"perfil": perfil}):
            yield paso

    async def _entrar(self, quien: str, ruta: str, cuerpo: dict):
        self.error_entrada = ""
        self.entrando = quien
        yield
        try:
            r = await self._cliente().post(
                f"{API_BASE_URL}{ruta}", json=cuerpo, headers=self._encabezados()
            )
        except httpx.RequestError:
            self.error_entrada = SIN_CONEXION
            self.entrando = ""
            return
        self.entrando = ""
        if r.status_code != 200:
            errores = leer_errores(r.json())
            if r.status_code != 400:
                self.error_entrada = errores.get("detail", "No se pudo entrar.")
            elif all(cuerpo.values()):
                self.error_entrada = "El usuario o la contraseña son demasiado largos."
            else:
                self.error_entrada = "Escribe tu usuario y tu contraseña."
            return
        self.access_token = r.json()["access"]
        self.refresh_token = r.json()["refresh"]
        inicio = await self._pedir("GET", "/inicio/")
        self.nombre = inicio.datos["nombre"] if inicio.ok else cuerpo.get("username", "")
        yield rx.redirect("/")

    def _salir(self):
        """
        Vuelve a cero este estado y todos los que heredan de él. Sin esto, quien
        entre después en la misma pestaña vería lo que cargó el anterior.
        """
        sesion = self
        while type(sesion) is not Sesion:
            sesion = sesion.parent_state
        sesion.reset()
        sesion.comprobando = False
        return rx.redirect("/login")

    @rx.event
    async def cerrar_sesion(self):
        refresh = self.refresh_token
        yield self._salir()
        if refresh:
            try:
                await self._cliente().post(
                    f"{API_BASE_URL}/token/logout/",
                    json={"refresh": refresh},
                    headers=self._encabezados(),
                )
            except httpx.RequestError as error:
                print(f"No se pudo cerrar la sesión en la API: {error!r}")

    @rx.event
    def cerrar_aviso(self):
        self.aviso_red = ""

    # ── Página abierta ─────────────────────────────────────────────────────

    def _id_de_la_ruta(self) -> int:
        """`/pedidos/1042/editar` → 1042."""
        partes = [p for p in self.router.url.path.split("/") if p.isdigit()]
        return int(partes[-1]) if partes else 0

    def _refrescar(self) -> list:
        """Lo que hay que volver a cargar en la página abierta tras un cambio."""
        from ..components.pagina import RECARGAS

        return list(RECARGAS.get(self.router.route_id.strip("/"), []))
