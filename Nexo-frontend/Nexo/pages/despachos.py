"""Reparto: la ruta del día, todos los despachos y las zonas."""
from dataclasses import dataclass, field
from datetime import date
from typing import ClassVar
from urllib.parse import quote

import reflex as rx

from ..components.formulario import dialogo
from ..components.listado import listado
from ..components.pagina import pagina
from ..components.piezas import (
    boton,
    boton_enlace,
    cabeza,
    caja,
    cargando,
    chip,
    confirmar,
    datos,
    mientras_carga,
    renglones,
    tabla_simple,
)
from ..config.estados import DESPACHO, UNIDAD, opciones
from ..states.ficha import Ficha
from ..states.formulario import Campo, Formulario
from ..states.listado import Accion, Columna, Filtro, Listado
from ..states.sesion import Sesion
from ..utils.formato import cuando, dia_siguiente, fecha, hoy, plural
from ..utils.vista import Celda, Dato, Fila, Item, Opcion, cantidad, estado, num, texto


def celda_de_estado(d: dict) -> Celda:
    if d["atrasado"]:
        return Celda("Atrasado", DESPACHO[d["estado"]][0], "chip", "rosa")
    return estado(DESPACHO, d["estado"])


def enlace_tel(tel: str | None) -> str:
    return f"tel:{tel.replace(' ', '')}" if tel else ""


def enlace_mapa(d: dict) -> str:
    destino = d["coordenadas"] or ", ".join(filter(None, (d["direccion_str"], d["comuna"], "Chile")))
    return f"https://www.google.com/maps/search/?api=1&query={quote(destino)}"


class Guias(Sesion):
    """La guía de despacho en PDF, desde cualquier pantalla."""

    @rx.event
    async def descargar(self, despacho: int, guia: str):
        r = await self._pedir("GET", f"/despachos/{despacho}/guia/")
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        return rx.download(data=r.contenido, filename=f"guia_{guia}.pdf")


class Salida(Sesion):
    @rx.event
    async def salir(self, despacho: int):
        r = await self._pedir("POST", f"/despachos/{despacho}/accion/", cuerpo={"accion": "salir"})
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        return [rx.toast.success("En ruta. El stock ya se descontó."), *self._refrescar()]


class Devolucion(Sesion):
    """Lo que no se pudo entregar vuelve a bodega. Se usa en la ficha del pedido y en la del despacho."""

    @rx.event
    async def devolver(self, pedido: int):
        r = await self._pedir("POST", f"/pedidos/{pedido}/accion/", cuerpo={"action": "devolver"})
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        return [rx.toast.success("Devuelto a bodega: el stock ya subió."), *self._refrescar()]


class _Cierre(Formulario, mixin=True):
    """Cierra un despacho que va en camino."""

    RUTA: ClassVar = "/despachos/"
    despacho: int = 0

    @rx.event
    async def abrir(self, despacho: int):
        self.despacho = despacho
        return await self._abrir()

    def _metodo_y_ruta(self) -> tuple[str, str]:
        return "POST", f"/despachos/{self.despacho}/accion/"


class FormEntrega(_Cierre, Sesion):
    TITULOS: ClassVar = ("Entregar", "")
    GUARDADO: ClassVar = "Entrega registrada."
    CAMPOS: ClassVar = (
        Campo("recibe", "Quién recibe", ayuda="Nombre de la persona."),
        Campo("nota", "Nota", "largo"),
    )

    def _ajustar(self, cuerpo: dict) -> dict:
        return {**cuerpo, "accion": "entregar"}


class FormFallo(_Cierre, Sesion):
    TITULOS: ClassVar = ("No se pudo entregar", "")
    GUARDADO: ClassVar = "Quedó como no entregado. Se puede volver a programar."
    CAMPOS: ClassVar = (Campo("nota", "Qué pasó", "largo", True),)

    def _ajustar(self, cuerpo: dict) -> dict:
        return {**cuerpo, "accion": "fallar"}


class FormNota(_Cierre, Sesion):
    TITULOS: ClassVar = ("Agregar nota", "")
    GUARDADO: ClassVar = "Nota agregada."
    CAMPOS: ClassVar = (Campo("nota", "Nota", "largo", True),)

    def _metodo_y_ruta(self) -> tuple[str, str]:
        return "POST", f"/despachos/{self.despacho}/notas/"


class FormDespacho(Formulario, Sesion):
    RUTA: ClassVar = "/despachos/"
    TITULOS: ClassVar = ("Programar despacho", "Reprogramar despacho")
    GUARDADO: ClassVar = "Despacho programado."
    CAMPOS: ClassVar = (
        Campo("repartidor", "Repartidor", "lista", True, fuente=("/repartidores/", "id", "nombre")),
        Campo("vehiculo", "Vehículo", ayuda="Si queda vacío, el habitual del repartidor."),
        Campo("fecha", "Día", "fecha", True),
        Campo("hora", "Hora o tramo", ayuda="Por ejemplo, 15:00 o por la mañana."),
    )

    @rx.event
    async def para_pedido(self, pedido: int):
        r = await self._pedir("GET", f"/pedidos/{pedido}/")
        if not r.ok:
            return r.salida or rx.toast.error(r.mensaje)
        prometido = r.datos["fecha_comprometida"] or ""
        return await self._abrir({"fecha": max(prometido, hoy().isoformat())}, pedido=pedido)


# ── La ruta del día ────────────────────────────────────────────────────────


@dataclass
class Parada:
    id: int = 0
    guia: str = ""
    cliente: str = ""
    direccion: str = ""
    zona: str = ""
    hora: str = ""
    carga: str = ""
    notas: str = ""
    tel: str = ""
    mapa: str = ""
    estado: str = ""
    tono: str = "linea"
    aviso: str = ""
    sale: bool = False
    llega: bool = False


@dataclass
class Ruta:
    nombre: str = ""
    detalle: str = ""
    paradas: list[Parada] = field(default_factory=list)


class Reparto(Sesion):
    dia: str = ""
    rutas: list[Ruta] = []
    repartidor: str = ""
    repartidores: list[Opcion] = []
    listo: bool = False
    error: str = ""

    @rx.var
    def bajada(self) -> str:
        if not self.dia:
            return "Lo programado para hoy y lo que quedó atrasado."
        return " · ".join(filter(None, (f"Lo programado para el {fecha(self.dia)}", cuando(self.dia))))

    @rx.event
    async def cargar(self):
        self.dia, self.listo = "", False
        yield
        if not self.reparte:
            r = await self._pedir("GET", "/repartidores/")
            if r.salida:
                yield r.salida
                return
            if r.ok:
                self.repartidores = [Opcion(str(x["id"]), x["nombre"]) for x in r.datos["results"]]
        yield await self._traer()

    @rx.event
    async def recargar(self):
        return await self._traer()

    @rx.event
    async def elegir_dia(self, dia: str):
        self.dia = "" if dia == hoy().isoformat() else dia
        return await self._traer()

    @rx.event
    async def mover_dia(self, dias: int):
        actual = date.fromisoformat(self.dia) if self.dia else hoy()
        return await self.elegir_dia(date.fromordinal(actual.toordinal() + dias).isoformat())

    @rx.event
    async def elegir_repartidor(self, repartidor: str):
        self.repartidor = repartidor
        return await self._traer()

    async def _traer(self):
        filtro = (
            {"fecha_after": self.dia, "fecha_before": dia_siguiente(self.dia)}
            if self.dia
            else {"para_hoy": "true"}
        )
        if self.repartidor and not self.reparte:
            filtro["repartidor"] = self.repartidor
        r = await self._pedir("GET", "/despachos/", {**filtro, "page_size": 200})
        if r.salida:
            return r.salida
        self.listo = True
        self.error = "" if r.ok else r.mensaje
        vigentes = [d for d in (r.datos["results"] if r.ok else []) if d["estado"] != "anulado"]
        # Lo cerrado va al final; antes, por zona y por hora.
        vigentes.sort(
            key=lambda d: (
                d["estado"] == "entregado",
                d["zona"] or "~",
                d["hora"] or "~",
                d["id"],
            )
        )
        por_persona: dict[str, list[dict]] = {}
        for d in vigentes:
            por_persona.setdefault(d["repartidor_str"] or "Sin repartidor", []).append(d)
        self.rutas = [
            Ruta(nombre, self._resumen(ds), [self._parada(d) for d in ds])
            for nombre, ds in sorted(por_persona.items())
        ]
        return None

    @staticmethod
    def _resumen(ds: list[dict]) -> str:
        entregados = sum(d["estado"] == "entregado" for d in ds)
        vehiculos = dict.fromkeys(d["vehiculo"] for d in ds if d["vehiculo"])
        return ", ".join((*vehiculos, f"{entregados} de {plural(len(ds), 'entrega')}"))

    def _parada(self, d: dict) -> Parada:
        e = celda_de_estado(d)
        mueve = self.reparte or self.en_bodega
        aviso = ""
        if d["estado"] == "programado" and d["pedido_estado"] == "confirmado":
            aviso = "Falta prepararlo en bodega."
        elif d["estado"] == "entregado":
            aviso = " · ".join(filter(None, (d["entregado_en"], d["recibe"] and f"Recibió {d['recibe']}")))
        elif d["estado"] == "no_entregado":
            aviso = d["notas"][-1]["nota"] if d["notas"] else "Hay que reprogramarlo."
        return Parada(
            id=d["id"],
            guia=d["guia"],
            cliente=d["cliente_str"],
            direccion=", ".join(filter(None, (d["direccion_str"], d["comuna"]))),
            zona=d["zona"] or "Sin zona",
            hora=" ".join(filter(None, (fecha(d["fecha"]) if d["atrasado"] else "", d["hora"]))),
            carga=plural(d["unidades"], "unidad", "unidades"),
            notas=d["pedido_notas"] or "",
            tel=enlace_tel(d["cliente_tel"]),
            mapa=enlace_mapa(d),
            estado=e.p,
            tono=e.tono,
            aviso=aviso,
            sale=mueve and d["estado"] == "programado" and d["pedido_estado"] != "confirmado",
            llega=mueve and d["estado"] == "en_ruta",
        )


class Despachos(Listado, Sesion):
    RUTA: ClassVar = "/despachos/"
    COLUMNAS: ClassVar = (
        Columna("guia", "Guía"),
        Columna("pedido", "Pedido"),
        Columna("cliente", "Cliente"),
        Columna("direccion", "Dirección"),
        Columna("zona", "Zona"),
        Columna("repartidor", "Repartidor"),
        Columna("programado", "Programado"),
        Columna("carga", "Carga", der=True),
        Columna("entregado", "Entregado"),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (
        Filtro("estado", "Estado", opciones(DESPACHO)),
        Filtro("repartidor", "Repartidor", fuente=("/repartidores/", "id", "nombre")),
        Filtro("zona", "Zona", fuente=("/zonas/", "zona", "zona")),
        Filtro("fecha", "Fecha", fechas=True),
    )

    async def _cargar_opciones(self):
        # Las listas de personas y zonas son de la oficina.
        if self.reparte:
            for f in self.FILTROS:
                self.opciones_filtro[f.clave] = [Opcion(v, t) for v, t in f.opciones]
            return None
        return await super()._cargar_opciones()

    def _celdas(self, d: dict) -> dict[str, Celda]:
        entregado, _, hora = (d["entregado_en"] or "").partition(" ")
        recibio = ", ".join(filter(None, (hora, d["recibe"] and f"recibió {d['recibe']}")))
        return {
            "guia": num(d["guia"], ruta=f"/despachos/{d['id']}"),
            "pedido": num(d["pedido"], ruta="" if self.reparte else f"/pedidos/{d['pedido']}"),
            "cliente": texto(d["cliente_str"], d["cliente_tel"]),
            "direccion": texto(d["direccion_str"], d["comuna"]),
            "zona": texto(d["zona"] or "Sin zona"),
            "repartidor": texto(d["repartidor_str"] or "Sin repartidor", d["vehiculo"]),
            "programado": num(fecha(d["fecha"]), d["hora"]),
            "carga": cantidad(d["unidades"], "Unidades"),
            "entregado": num(entregado, recibio) if entregado else texto("Sin entregar"),
            "estado": celda_de_estado(d),
        }


class FichaDespacho(Ficha, Sesion):
    RUTA: ClassVar = "/despachos/"
    LISTADO: ClassVar = "/despachos"

    guia: str = ""
    pedido: int = 0
    bajada: str = ""
    situacion: Celda = Celda()
    datos: list[Dato] = []
    entrega: list[Dato] = []
    lineas: list[Fila] = []
    notas: list[Item] = []
    indicaciones: str = ""
    tel: str = ""
    mapa: str = ""
    sale: bool = False
    llega: bool = False
    reprograma: bool = False
    devuelve: bool = False
    aviso: str = ""

    @rx.var
    def id_despacho(self) -> int:
        return self._datos.get("id", 0)

    async def _armar(self, d: dict):
        e = d["estado"]
        mueve = self.reparte or self.en_bodega
        self.guia, self.pedido = d["guia"], d["pedido"]
        self.bajada = f"{d['cliente_str']}, pedido {d['pedido']}"
        self.situacion = celda_de_estado(d)
        self.tel, self.mapa = enlace_tel(d["cliente_tel"]), enlace_mapa(d)
        falta_preparar = e == "programado" and d["pedido_estado"] == "confirmado"
        self.sale = mueve and e == "programado" and not falta_preparar
        self.llega = mueve and e == "en_ruta"
        self.reprograma = self.en_bodega and e in ("programado", "no_entregado")
        self.devuelve = self.en_bodega and e == "no_entregado"
        self.aviso = "Falta prepararlo en bodega." if falta_preparar else ""
        if e == "no_entregado":
            self.aviso = "No se pudo entregar. " + (
                "Reprográmalo o devuélvelo a bodega." if self.en_bodega else "Bodega tiene que reprogramarlo o recibirlo de vuelta."
            )
        elif e == "anulado" and d["salida_en"]:
            self.aviso = "No se pudo entregar y volvió a bodega. El pedido quedó anulado."
        self.indicaciones = d["pedido_notas"] or ""
        self.datos = [
            Dato("Cliente", d["cliente_str"]),
            Dato("Contacto", d["contacto"] or "Sin contacto"),
            Dato("Teléfono", d["cliente_tel"] or "Sin teléfono", self.tel),
            Dato("Dirección", ", ".join(filter(None, (d["direccion_str"], d["comuna"])))),
            Dato("Zona", d["zona"] or "Sin zona"),
        ]
        self.entrega = [
            Dato("Repartidor", d["repartidor_str"] or "Sin repartidor"),
            Dato("Vehículo", d["vehiculo"] or "Sin vehículo"),
            Dato("Programado", " ".join(filter(None, (fecha(d["fecha"]), d["hora"])))),
            Dato("Salió", d["salida_en"] or "Todavía no"),
            Dato("Entregado", d["entregado_en"] or "Todavía no"),
            *((Dato("Recibió", d["recibe"]),) if d["recibe"] else ()),
        ]
        self.lineas = [
            Fila(i, "", [texto(x["producto_str"], x["codigo"]), cantidad(x["cantidad"], UNIDAD[x["unidad"]])])
            for i, x in enumerate(d["lineas"])
        ]
        self.notas = [Item(n["nota"], f"{n['usuario']}, {n['fecha']}") for n in d["notas"]]


# ── Zonas ──────────────────────────────────────────────────────────────────


@dataclass
class Zona:
    id: int = 0
    nombre: str = ""
    comunas: list[Opcion] = field(default_factory=list)


class Zonas(Sesion):
    zonas: list[Zona] = []
    listo: bool = False

    @rx.event
    async def cargar(self):
        r = await self._pedir("GET", "/zonas/", {"page_size": 200})
        self.listo = True
        if r.ok:
            self.zonas = [
                Zona(z["id"], z["zona"], [Opcion(str(c["id"]), c["sector"]) for c in z["comunas"]])
                for z in r.datos["results"]
            ]
        return r.salida


class _ConBorrado(Formulario, mixin=True):
    @rx.event
    async def eliminar(self):
        r = await self._pedir("DELETE", f"{self.RUTA}{self._id}/")
        if r.salida:
            return r.salida
        if not r.ok:
            self.aviso = r.mensaje
            return None
        self.abierto = False
        return [rx.toast.success("Eliminada."), *self._refrescar()]


class FormZona(_ConBorrado, Sesion):
    RUTA: ClassVar = "/zonas/"
    TITULOS: ClassVar = ("Nueva zona", "Editar zona")
    GUARDADO: ClassVar = "Zona guardada."
    CAMPOS: ClassVar = (Campo("zona", "Nombre", obligatorio=True, ancho=True),)

    @rx.event
    async def abrir(self, id: int, nombre: str):
        return await self._abrir({"id": id, "zona": nombre})


class FormComuna(_ConBorrado, Sesion):
    RUTA: ClassVar = "/sectores/"
    TITULOS: ClassVar = ("Agregar comuna", "Editar comuna")
    GUARDADO: ClassVar = "Comuna guardada."
    CAMPOS: ClassVar = (
        Campo("sector", "Comuna", obligatorio=True),
        Campo("zona", "Zona", "lista", True, fuente=("/zonas/", "id", "zona")),
    )

    @rx.event
    async def abrir(self, id: str, nombre: str, zona: int):
        return await self._abrir({"id": int(id or 0), "sector": nombre, "zona": zona})


# ── Páginas ────────────────────────────────────────────────────────────────


def _dialogos() -> rx.Component:
    return rx.fragment(
        dialogo(FormEntrega, guardar="Entregado", ancho="460px"),
        dialogo(FormFallo, ancho="460px"),
    )


def boton_devolver(pedido) -> rx.Component:
    return confirmar(
        boton("Devolver a bodega", claro=True),
        "Devolver a bodega",
        "Los productos vuelven al stock y el pedido queda anulado, con su despacho. No se puede deshacer.",
        "Devolver a bodega",
        Devolucion.devolver(pedido),
    )


def _externo(texto: str, icono: str, href) -> rx.Component:
    return rx.el.a(
        rx.icon(icono, size=17), texto, href=href, target="_blank", rel="noopener", class_name="boton claro"
    )


def _parada(p: rx.Var[Parada]) -> rx.Component:
    return rx.el.article(
        rx.el.header(
            rx.el.div(
                rx.el.a(p.cliente, href=rx.Var.create("/despachos/") + p.id.to_string(), class_name="enlace"),
                rx.el.small(p.direccion),
            ),
            chip(p.estado, p.tono),
        ),
        rx.el.p(
            rx.el.span(p.guia, class_name="num"),
            rx.el.span(p.zona),
            rx.el.span(p.carga),
            rx.cond(p.hora != "", rx.el.span(p.hora)),
            class_name="parada-datos",
        ),
        rx.cond(p.notas != "", rx.el.p(p.notas, class_name="notas")),
        rx.cond(p.aviso != "", rx.el.p(p.aviso, class_name="parada-aviso")),
        rx.el.div(
            rx.cond(p.tel != "", _externo("Llamar", "phone", p.tel)),
            _externo("Mapa", "map-pin", p.mapa),
            rx.cond(p.sale, boton("Salir a entregar", on_click=Salida.salir(p.id))),
            rx.cond(
                p.llega,
                rx.fragment(
                    boton("No se pudo", claro=True, on_click=FormFallo.abrir(p.id)),
                    boton("Entregar", on_click=FormEntrega.abrir(p.id)),
                ),
            ),
            class_name="botones",
        ),
        class_name="parada",
    )


@pagina("/despachos", "Despachos de hoy", "Despachos", "Hoy", [Reparto.cargar], [Reparto.recargar])
def hoy_() -> rx.Component:
    R = Reparto
    return rx.fragment(
        cabeza(
            rx.cond(R.reparte, "Tu ruta", "Reparto"),
            R.bajada,
            rx.cond(
                ~R.reparte,
                rx.el.select(
                    rx.el.option("Todos los repartidores", value=""),
                    rx.foreach(R.repartidores, lambda o: rx.el.option(o.texto, value=o.valor)),
                    value=R.repartidor,
                    on_change=R.elegir_repartidor,
                    class_name="boton claro",
                    custom_attrs={"aria-label": "Repartidor"},
                ),
            ),
            boton("", icono="chevron-left", claro=True, on_click=R.mover_dia(-1), custom_attrs={"aria-label": "Día anterior"}),
            rx.el.input(
                type="date",
                value=R.dia,
                on_change=R.elegir_dia,
                class_name="boton claro",
                custom_attrs={"aria-label": "Día"},
            ),
            boton("", icono="chevron-right", claro=True, on_click=R.mover_dia(1), custom_attrs={"aria-label": "Día siguiente"}),
        ),
        rx.cond(
            ~R.listo,
            cargando(),
            rx.cond(
                R.rutas.length() == 0,
                rx.el.p(rx.cond(R.error != "", R.error, "No hay despachos para este día."), class_name="vacio"),
                rx.foreach(
                    R.rutas,
                    lambda r: rx.el.section(
                        rx.el.header(rx.el.h2(r.nombre), rx.el.span(r.detalle), class_name="ruta"),
                        rx.el.div(rx.foreach(r.paradas, _parada), class_name="paradas"),
                    ),
                ),
            ),
        ),
        _dialogos(),
    )


@pagina("/despachos/todos", "Despachos", "Despachos", "Todos", [Despachos.cargar], [Despachos.recargar])
def despachos() -> rx.Component:
    return rx.fragment(
        cabeza("Despachos", "Quién lleva cada pedido, cuándo y a dónde."),
        listado(
            Despachos,
            "Despachos",
            "guía, pedido, cliente o dirección",
            (
                Accion("guias_pdf", "Guías en PDF", "guias.pdf"),
                Accion("exportar_csv", "Exportar", "despachos.csv", Sesion.en_bodega),
            ),
        ),
    )


@pagina("/despachos/[id]", "Despacho", "Despachos", "Todos", [FichaDespacho.cargar], [FichaDespacho.recargar])
def ficha() -> rx.Component:
    F = FichaDespacho
    return rx.fragment(
        mientras_carga(
            F,
            cabeza(
                rx.Var.create("Guía ") + F.guia,
                F.bajada,
                chip(F.situacion.p, F.situacion.tono),
                rx.cond(
                    ~F.reparte,
                    boton_enlace("Ver pedido", rx.Var.create("/pedidos/") + F.pedido.to_string(), claro=True),
                ),
                boton("Guía en PDF", claro=True, on_click=Guias.descargar(F.id_despacho, F.guia)),
                rx.cond(F.devuelve, boton_devolver(F.pedido)),
                rx.cond(F.reprograma, boton("Reprogramar", claro=True, on_click=FormDespacho.editar(F.id_despacho))),
                rx.cond(F.sale, boton("Salir a entregar", on_click=Salida.salir(F.id_despacho))),
                rx.cond(
                    F.llega,
                    rx.fragment(
                        boton("No se pudo", claro=True, on_click=FormFallo.abrir(F.id_despacho)),
                        boton("Entregar", on_click=FormEntrega.abrir(F.id_despacho)),
                    ),
                ),
                volver=("Despachos", "/despachos"),
            ),
            rx.cond(F.aviso != "", rx.el.p(F.aviso, class_name="nota")),
            rx.el.div(
                caja(
                    "Destino",
                    datos(F.datos),
                    rx.cond(F.indicaciones != "", rx.el.p(F.indicaciones, class_name="notas")),
                    extra=rx.el.a("Ver mapa", href=F.mapa, target="_blank", rel="noopener", class_name="ver"),
                ),
                caja("Entrega", datos(F.entrega)),
                class_name="g2",
            ),
            caja("Carga", tabla_simple(("Producto", "Cantidad"), F.lineas, (1,)), clase="con-tabla"),
            caja(
                "Notas",
                renglones(F.notas, "Sin notas."),
                extra=rx.el.button(
                    "Agregar nota", on_click=FormNota.abrir(F.id_despacho), type="button", class_name="ver"
                ),
            ),
        ),
        _dialogos(),
        dialogo(FormNota, ancho="460px"),
        dialogo(FormDespacho),
    )


@pagina("/despachos/zonas", "Zonas", "Despachos", "Zonas", [Zonas.cargar])
def zonas() -> rx.Component:
    Z = Zonas

    def tarjeta(z: rx.Var[Zona]) -> rx.Component:
        return rx.el.section(
            rx.el.header(
                rx.el.h2(z.nombre),
                rx.cond(
                    Z.es_admin,
                    rx.el.button(
                        "Editar",
                        on_click=FormZona.abrir(z.id, z.nombre),
                        type="button",
                        class_name="ver",
                        custom_attrs={"aria-label": rx.Var.create("Editar zona ") + z.nombre},
                    ),
                ),
            ),
            rx.el.div(
                rx.foreach(
                    z.comunas,
                    lambda c: rx.cond(
                        Z.es_admin,
                        rx.el.button(
                            c.texto,
                            on_click=FormComuna.abrir(c.valor, c.texto, z.id),
                            type="button",
                            class_name="chip",
                        ),
                        rx.el.span(c.texto, class_name="chip"),
                    ),
                ),
                class_name="comunas",
            ),
            class_name="caja",
        )

    def borrar(F) -> rx.Component:
        return rx.cond(
            F.editando,
            rx.el.button("Eliminar", on_click=F.eliminar, type="button", class_name="ver rojo"),
        )

    return rx.fragment(
        cabeza(
            "Zonas",
            "Qué comunas cubre cada zona de reparto.",
            rx.cond(
                Z.es_admin,
                rx.fragment(
                    boton("Agregar comuna", claro=True, on_click=FormComuna.nuevo),
                    boton("Nueva zona", on_click=FormZona.nuevo),
                ),
            ),
        ),
        rx.cond(Z.listo, rx.el.div(rx.foreach(Z.zonas, tarjeta), class_name="g3"), cargando()),
        dialogo(FormZona, borrar(FormZona), ancho="460px"),
        dialogo(FormComuna, borrar(FormComuna), ancho="460px"),
    )
