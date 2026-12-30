"""Estado de un listado: búsqueda, filtros, columnas, selección y páginas."""
from typing import Any, ClassVar, NamedTuple

import reflex as rx

from ..utils.formato import dia_siguiente, fecha, miles
from ..utils.vista import Celda, Fila, Opcion

POR_PAGINA = 25


class Columna(NamedTuple):
    clave: str
    titulo: str
    der: bool = False
    # Los costos y las ganancias solo los reciben administración y finanzas.
    costos: bool = False


class Filtro(NamedTuple):
    clave: str
    etiqueta: str
    opciones: tuple[tuple[str, str], ...] = ()
    # De dónde salen las opciones que son datos: ruta, valor y texto.
    fuente: tuple[str, str, str] | None = None
    fechas: bool = False
    costos: bool = False


class Accion(NamedTuple):
    clave: str
    etiqueta: str
    archivo: str
    permiso: Any = None


class Listado(rx.State, mixin=True):
    """
    Cada tabla es una clase propia que hereda de este mixin y de `Sesion`: así
    su búsqueda y sus filtros son suyos y no pasan a otra pantalla.
    """

    RUTA: ClassVar[str] = ""
    COLUMNAS: ClassVar[tuple[Columna, ...]] = ()
    FILTROS: ClassVar[tuple[Filtro, ...]] = ()
    # Lo que no se puede quitar: "Por preparar" es la lista de pedidos con esto.
    FIJOS: ClassVar[dict[str, str]] = {}

    filas: list[Fila] = []
    encabezados: list[Celda] = []
    total: int = 0
    pagina: int = 1
    cargando: bool = True
    error: str = ""
    pie: str = ""
    pie_monto: str = ""

    busqueda: str = ""
    valores_filtro: dict[str, str] = {}
    opciones_filtro: dict[str, list[Opcion]] = {}
    # Cambia cuando la búsqueda se escribe sola: el campo se vuelve a dibujar.
    version: int = 0

    ocultas: list[str] = []
    seleccion: list[int] = []
    exportando: bool = False

    _crudo: list[dict] = []
    _totales: dict = {}
    _direccion: str = ""

    # ── Lo que define cada tabla ───────────────────────────────────────────

    def _celdas(self, d: dict) -> dict[str, Celda]:
        raise NotImplementedError

    def _pie(self, totales: dict) -> tuple[str, str]:
        """Nombre y monto de la suma del pie."""
        return "", ""

    # ── Carga ──────────────────────────────────────────────────────────────

    @rx.event
    async def cargar(self):
        """Al abrir la página. `?estado=…` en la dirección aplica ese filtro."""
        self._leer_direccion()
        self.cargando = True
        yield
        for salida in (await self._cargar_opciones(), await self._traer()):
            if salida is not None:
                yield salida
                return

    @rx.event
    async def recargar(self):
        return await self._traer()

    def _leer_direccion(self):
        url = str(self.router.url)
        if url == self._direccion:
            return
        self._direccion = url
        pedidos = dict(self.router.url.query_parameters)
        claves = {
            c for f in self.FILTROS for c in ((f"{f.clave}_after", f"{f.clave}_before") if f.fechas else (f.clave,))
        }
        filtros = {k: v for k, v in pedidos.items() if k in claves}
        if filtros or "search" in pedidos:
            self.valores_filtro = filtros
            self.busqueda = pedidos.get("search", "")
            self.pagina = 1
            self.version += 1

    async def _cargar_opciones(self):
        for f in self.FILTROS:
            if f.clave in self.opciones_filtro:
                continue
            if f.fuente is None:
                self.opciones_filtro[f.clave] = [Opcion(v, t) for v, t in f.opciones]
                continue
            ruta, valor, texto = f.fuente
            r = await self._pedir("GET", ruta, {"page_size": 500})
            if r.salida:
                return r.salida
            # Una lista que falló no se guarda: se vuelve a pedir la próxima vez.
            if r.ok:
                self.opciones_filtro[f.clave] = [
                    Opcion(str(x[valor]), str(x[texto])) for x in r.datos["results"]
                ]
        return None

    def _params(self) -> dict[str, str]:
        """Filtros y búsqueda, iguales para el listado y para "todo lo filtrado"."""
        params = dict(self.FIJOS)
        if self.busqueda:
            params["search"] = self.busqueda
        for clave, valor in self.valores_filtro.items():
            if valor:
                params[clave] = dia_siguiente(valor) if clave.endswith("_before") else valor
        return params

    async def _traer(self):
        self.cargando = True
        r = await self._pedir(
            "GET", self.RUTA, {**self._params(), "page": self.pagina, "page_size": POR_PAGINA}
        )
        self.cargando = False
        if r.salida:
            return r.salida
        if r.estado == 404 and self.pagina > 1:
            # Se borró lo último de la última página.
            self.pagina = 1
            return await self._traer()
        self.error = "" if r.ok else r.mensaje
        self.total = r.datos["count"] if r.ok else 0
        self._crudo = r.datos["results"] if r.ok else []
        self._totales = (r.datos.get("totales") or {}) if r.ok else {}
        self._dibujar()
        return None

    def _dibujar(self):
        columnas = [c for c in self._columnas() if c.clave not in self.ocultas]
        self.encabezados = [Celda(p=c.titulo, der=c.der) for c in columnas]
        filas = []
        for d in self._crudo:
            celdas = self._celdas(d)
            visibles = [celdas[c.clave] for c in columnas]
            for celda, columna in zip(visibles, columnas):
                celda.der = columna.der
                celda.ruta = self._si_puede(celda.ruta)
            nombre = next(iter(celdas.values()))
            filas.append(Fila(d["id"], nombre.p, visibles))
        self.filas = filas
        self.pie, self.pie_monto = self._pie(self._totales)

    def _columnas(self) -> list[Columna]:
        return [c for c in self.COLUMNAS if not c.costos or self.en_finanzas]

    # ── Buscar y filtrar ───────────────────────────────────────────────────

    async def _de_nuevo(self):
        self.pagina = 1
        self.seleccion = []
        return await self._traer()

    @rx.event
    async def buscar(self, texto: str):
        if texto.strip() == self.busqueda:
            return None
        self.busqueda = texto.strip()
        return await self._de_nuevo()

    @rx.event
    async def filtrar(self, clave: str, valor: str):
        self.valores_filtro[clave] = valor
        return await self._de_nuevo()

    @rx.event
    async def quitar_filtro(self, clave: str):
        if clave == "search":
            self.busqueda = ""
            self.version += 1
        else:
            self.valores_filtro.pop(clave, None)
        return await self._de_nuevo()

    @rx.event
    async def limpiar(self):
        self.busqueda = ""
        self.valores_filtro = {}
        self.version += 1
        return await self._de_nuevo()

    @rx.var
    def aplicados(self) -> list[Opcion]:
        """Los filtros puestos, para mostrarlos y poder quitarlos."""
        lista = [Opcion("search", f"Búsqueda: {self.busqueda}")] if self.busqueda else []
        for f in self.FILTROS:
            if f.fechas:
                for sufijo, nombre in (("after", "desde"), ("before", "hasta")):
                    if v := self.valores_filtro.get(f"{f.clave}_{sufijo}"):
                        lista.append(Opcion(f"{f.clave}_{sufijo}", f"{f.etiqueta} {nombre} {fecha(v)}"))
            elif v := self.valores_filtro.get(f.clave):
                nombres = {o.valor: o.texto for o in self.opciones_filtro.get(f.clave, [])}
                lista.append(Opcion(f.clave, f"{f.etiqueta}: {nombres.get(v, v)}"))
        return lista

    # ── Columnas y páginas ─────────────────────────────────────────────────

    @rx.event
    def alternar_columna(self, clave: str, _visible: bool):
        if clave in self.ocultas:
            self.ocultas.remove(clave)
        else:
            self.ocultas.append(clave)
        self._dibujar()

    @rx.var
    def columnas_elegibles(self) -> list[Opcion]:
        # La primera identifica la fila: no se oculta.
        return [Opcion(c.clave, c.titulo) for c in self._columnas()[1:]]

    @rx.var
    def paginas(self) -> int:
        return max(1, -(-self.total // POR_PAGINA))

    @rx.var
    def cuenta(self) -> str:
        if not self.total:
            return "Sin resultados"
        desde = (self.pagina - 1) * POR_PAGINA + 1
        return f"{miles(desde)} a {miles(desde + len(self.filas) - 1)} de {miles(self.total)}"

    @rx.event
    async def ir_a(self, pagina: int):
        self.pagina = max(1, min(pagina, self.paginas))
        return await self._traer()

    # ── Seleccionar y exportar ─────────────────────────────────────────────

    @rx.event
    def seleccionar(self, id: int, marcado: bool):
        otros = [i for i in self.seleccion if i != id]
        self.seleccion = [*otros, id] if marcado else otros

    @rx.event
    def seleccionar_pagina(self, marcado: bool):
        pagina = [f.id for f in self.filas]
        otros = [i for i in self.seleccion if i not in pagina]
        self.seleccion = otros + pagina if marcado else otros

    @rx.var
    def pagina_marcada(self) -> bool:
        return bool(self.filas) and all(f.id in self.seleccion for f in self.filas)

    @rx.event
    async def seleccionar_todo(self):
        r = await self._pedir("GET", f"{self.RUTA}all-ids/", self._params())
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        self.seleccion = r.datos["ids"]

    @rx.event
    def soltar(self):
        self.seleccion = []

    @rx.event
    async def descargar(self, accion: str, archivo: str):
        """Lo seleccionado o, si no hay selección, todo lo filtrado."""
        self.exportando = True
        yield
        ids = list(self.seleccion)
        if not ids:
            r = await self._pedir("GET", f"{self.RUTA}all-ids/", self._params())
            ids = r.datos["ids"] if r.ok else []
        if ids:
            r = await self._pedir(
                "POST", f"{self.RUTA}bulk-action/", cuerpo={"action": accion, "selected_ids": ids}
            )
        self.exportando = False
        if r.salida:
            yield r.salida
        elif not r.ok:
            yield rx.toast.error(r.mensaje)
        elif not ids:
            yield rx.toast.info("No hay nada que descargar.")
        else:
            yield rx.download(data=r.contenido, filename=archivo)
