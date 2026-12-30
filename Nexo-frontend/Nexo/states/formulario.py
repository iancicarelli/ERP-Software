"""Estado de un formulario en un diálogo: crear y editar."""
from typing import Any, ClassVar, NamedTuple

import reflex as rx

from ..config.permisos import NOMBRES_DE_ROL
from ..utils.vista import Opcion


class Campo(NamedTuple):
    clave: str
    etiqueta: str
    # texto | largo | numero | fecha | correo | clave | lista | marca | buscar
    tipo: str = "texto"
    obligatorio: bool = False
    opciones: tuple[tuple[str, str], ...] = ()
    fuente: tuple[str, str, str] | None = None
    ayuda: str = ""
    ancho: bool = False
    inicial: str = ""


ROLES = tuple(NOMBRES_DE_ROL.items())


class Formulario(rx.State, mixin=True):
    """
    Los campos no viajan al servidor mientras se escribe: llegan todos juntos al
    guardar. Los errores de la API se muestran junto a su campo.
    """

    RUTA: ClassVar[str] = ""
    CAMPOS: ClassVar[tuple[Campo, ...]] = ()
    TITULOS: ClassVar[tuple[str, str]] = ("Nuevo", "Editar")
    GUARDADO: ClassVar[str] = "Guardado."

    abierto: bool = False
    titulo: str = ""
    editando: bool = False
    guardando: bool = False
    errores: dict[str, str] = {}
    aviso: str = ""
    valores: dict[str, str] = {}
    opciones: dict[str, list[Opcion]] = {}
    encontrados: dict[str, list[Opcion]] = {}
    elegidos: dict[str, Opcion] = {}

    _id: int = 0
    _fijos: dict[str, Any] = {}

    # ── Lo que puede redefinir cada formulario ─────────────────────────────

    async def _buscar(self, clave: str, texto: str) -> list[Opcion]:
        return []

    async def _al_elegir(self, clave: str, valor: str):
        return None

    def _explicar(self, clave: str, mensaje: str) -> str:
        """Un error que no es de ningún campo."""
        return mensaje

    def _al_guardar(self, datos: Any) -> list:
        return self._refrescar()

    def _ajustar(self, cuerpo: dict) -> dict:
        return cuerpo

    def _metodo_y_ruta(self) -> tuple[str, str]:
        return ("PUT", f"{self.RUTA}{self._id}/") if self._id else ("POST", self.RUTA)

    # ── Abrir y cerrar ─────────────────────────────────────────────────────

    async def _abrir(self, datos: dict | None = None, **fijos):
        """`fijos` se envían sin preguntar, como el cliente de una dirección."""
        datos = datos or {}
        self._id = datos.get("id") or 0
        self._fijos = fijos
        self.editando = bool(self._id)
        self.titulo = self.TITULOS[self.editando]
        self.errores, self.aviso = {}, ""
        self.encontrados, self.elegidos = {}, {}
        valores = {}
        for c in self.CAMPOS:
            v = datos.get(c.clave)
            if v is None:
                v = "" if self._id else c.inicial
            valores[c.clave] = ("si" if v in (True, "si") else "") if c.tipo == "marca" else str(v)
            if c.tipo == "lista":
                salida = await self._cargar_lista(c)
                if salida is not None:
                    return salida
        self.valores = valores
        self.abierto = True
        return None

    async def _cargar_lista(self, c: Campo):
        if c.fuente is None:
            self.opciones[c.clave] = [Opcion(v, t) for v, t in c.opciones]
            return None
        ruta, valor, texto = c.fuente
        r = await self._pedir("GET", ruta, {"page_size": 500, "activo": "true"})
        if r.ok:
            self.opciones[c.clave] = [Opcion(str(x[valor]), str(x[texto])) for x in r.datos["results"]]
        return r.salida

    @rx.event
    async def nuevo(self):
        return await self._abrir()

    @rx.event
    async def editar(self, id: int):
        r = await self._pedir("GET", f"{self.RUTA}{id}/")
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        return await self._abrir(r.datos)

    @rx.event
    def cambiar_abierto(self, abierto: bool):
        if not self.guardando:
            self.abierto = abierto

    # ── Campos con buscador ────────────────────────────────────────────────

    @rx.event
    async def buscar_opcion(self, clave: str, texto: str):
        self.encontrados[clave] = await self._buscar(clave, texto.strip()) if texto.strip() else []

    @rx.event
    async def elegir(self, clave: str, opcion: dict):
        self.elegidos[clave] = Opcion(**opcion)
        self.encontrados = {}
        self.errores.pop(clave, None)
        return await self._al_elegir(clave, opcion["valor"])

    @rx.event
    def soltar_opcion(self, clave: str):
        self.elegidos.pop(clave, None)

    # ── Guardar ────────────────────────────────────────────────────────────

    def _leer(self, datos: dict) -> tuple[dict, dict[str, str]]:
        """Lo escrito, con el tipo que espera la API, y lo que falta."""
        cuerpo, errores = {}, {}
        for c in self.CAMPOS:
            v = str(datos.get(c.clave) or "").strip()
            if c.tipo == "marca":
                cuerpo[c.clave] = bool(v)
                continue
            if c.tipo == "buscar":
                v = self.elegidos[c.clave].valor if c.clave in self.elegidos else ""
            if not v:
                cuerpo[c.clave] = None
                if c.obligatorio:
                    errores[c.clave] = "Este campo es obligatorio."
                continue
            if c.tipo in ("numero", "buscar") or (c.tipo == "lista" and c.fuente):
                n = leer_entero(v)
                if n is None:
                    errores[c.clave] = "Escribe un número entero."
                cuerpo[c.clave] = n
            else:
                cuerpo[c.clave] = v
        return cuerpo, errores

    @rx.event
    async def guardar(self, datos: dict):
        cuerpo, self.errores = self._leer(datos)
        self.aviso = ""
        if self.errores:
            return
        self.guardando = True
        yield
        metodo, ruta = self._metodo_y_ruta()
        r = await self._pedir(metodo, ruta, cuerpo=self._ajustar({**cuerpo, **self._fijos}))
        self.guardando = False
        if r.salida:
            yield r.salida
            return
        if not r.ok:
            claves = {c.clave for c in self.CAMPOS}
            self.errores = {k: v for k, v in r.errores.items() if k in claves}
            self.aviso = " ".join(
                self._explicar(k, v) for k, v in r.errores.items() if k not in claves
            )
            if not self.errores and not self.aviso:
                self.aviso = r.mensaje
            return
        self.abierto = False
        yield rx.toast.success(self.GUARDADO)
        for evento in self._al_guardar(r.datos):
            yield evento


def leer_entero(texto: str) -> int | None:
    """"$1.250.000" → 1250000. Los pesos no llevan decimales."""
    limpio = texto.replace("$", "").replace(" ", "")
    if "," in limpio:
        return None
    partes = limpio.lstrip("-").split(".")
    # "1.250" son miles; "1.5" no es un entero.
    if len(partes) > 1 and any(len(p) != 3 for p in partes[1:]):
        return None
    numero = "".join(partes)
    if not numero.isdigit():
        return None
    return -int(numero) if limpio.startswith("-") else int(numero)
