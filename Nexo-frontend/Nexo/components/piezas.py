"""Piezas que se repiten: encabezados, celdas, bloques, botones y avisos."""
import reflex as rx

from ..utils.vista import Celda, Dato, Item
from .navegacion import enlace


def boton(texto, *, icono: str = "", claro: bool = False, peligro: bool = False, **props) -> rx.Component:
    clase = "boton" + (" claro" if claro else "") + (" peligro" if peligro else "")
    return rx.el.button(
        rx.icon(icono, size=17) if icono else rx.fragment(),
        texto,
        class_name=clase,
        type=props.pop("type", "button"),
        **props,
    )


def boton_enlace(texto, ruta, *, claro: bool = False) -> rx.Component:
    return enlace(texto, ruta=ruta, class_name="boton claro" if claro else "boton")


def cabeza(titulo, bajada="", *acciones, volver: tuple[str, str] | None = None) -> rx.Component:
    """Título, frase de apoyo y botones. `volver` es (texto, ruta)."""
    return rx.el.header(
        rx.el.div(
            enlace(rx.icon("arrow-left", size=16), volver[0], ruta=volver[1], class_name="volver")
            if volver
            else rx.fragment(),
            rx.el.h1(titulo, class_name="titulo"),
            rx.el.p(bajada, class_name="bajada"),
        ),
        rx.el.div(*acciones, class_name="botones"),
        class_name="cabeza",
    )


def chip(texto, tono) -> rx.Component:
    """Estado en color pastel. Siempre con texto: el color solo no basta."""
    return rx.el.span(texto, class_name="chip", style={"background": f"var(--{tono})"})


def celda(c: rx.Var[Celda]) -> rx.Component:
    principal = rx.match(
        c.tipo,
        ("chip", chip(c.p, c.tono)),
        ("num", rx.el.span(c.p, class_name="num")),
        (
            "avance",
            rx.fragment(
                rx.el.span(c.p, class_name="num"),
                rx.el.span(
                    rx.el.i(style={"width": f"{c.pct}%"}),
                    class_name="avance",
                    custom_attrs={"aria-hidden": "true"},
                ),
            ),
        ),
        rx.el.span(c.p),
    )
    return rx.fragment(
        rx.cond(
            c.p != "",
            rx.cond(c.ruta != "", enlace(principal, ruta=c.ruta, class_name="enlace"), principal),
        ),
        rx.cond(c.d != "", rx.el.small(c.d)),
    )


def tabla_simple(titulos: tuple[str, ...], filas, derecha: tuple[int, ...] = (), etiqueta="") -> rx.Component:
    """Tabla sin filtros, para las fichas. `derecha`: posición de los números."""
    return rx.el.div(
        rx.el.table(
            rx.el.thead(
                rx.el.tr(
                    *[
                        rx.el.th(t, scope="col", class_name="der" if i in derecha else "")
                        for i, t in enumerate(titulos)
                    ]
                )
            ),
            rx.el.tbody(
                rx.foreach(
                    filas,
                    lambda f: rx.el.tr(
                        rx.foreach(
                            f.celdas,
                            lambda c: rx.el.td(celda(c), class_name=rx.cond(c.der, "der", "")),
                        )
                    ),
                )
            ),
        ),
        class_name="tabla",
        tab_index=0,
        role="region",
        aria_label=etiqueta or titulos[0],
    )


def caja(titulo: str, *hijos, ruta="", ver="Ver todo", extra=None, clase: str = "") -> rx.Component:
    return rx.el.section(
        rx.el.header(
            rx.el.h2(titulo),
            extra
            if extra is not None
            else enlace(ver, ruta=ruta, class_name="ver", custom_attrs={"aria-label": f"{ver}: {titulo}"})
            if isinstance(ruta, rx.Var) or ruta
            else rx.fragment(),
        ),
        *hijos,
        class_name=f"caja {clase}".strip(),
    )


def renglon(i: rx.Var[Item]) -> rx.Component:
    return rx.el.div(
        rx.el.div(
            rx.cond(
                i.ruta != "",
                enlace(i.titulo, ruta=i.ruta, class_name="enlace"),
                rx.el.p(i.titulo),
            ),
            rx.cond(i.detalle != "", rx.el.small(i.detalle)),
        ),
        rx.el.div(
            rx.cond(
                i.chip != "",
                chip(i.chip, i.tono),
                rx.cond(i.dato != "", rx.el.span(i.dato, class_name="num")),
            ),
            rx.cond(i.nota != "", rx.el.small(i.nota)),
        ),
        class_name="renglon",
    )


def renglones(items, vacio: str) -> rx.Component:
    return rx.cond(
        items.length() > 0,
        rx.el.div(rx.foreach(items, renglon)),
        rx.el.p(vacio, class_name="vacio"),
    )


def datos(lista: rx.Var[list[Dato]]) -> rx.Component:
    return rx.el.dl(
        rx.foreach(
            lista,
            lambda d: rx.el.div(
                rx.el.dt(d.etiqueta),
                rx.el.dd(
                    rx.cond(d.ruta != "", rx.el.a(d.valor, href=d.ruta, class_name="enlace"), d.valor)
                ),
            ),
        ),
        class_name="datos",
    )


def confirmar(disparador: rx.Component, titulo, texto, accion: str, evento) -> rx.Component:
    """Pide confirmar lo que no se puede deshacer."""
    return rx.alert_dialog.root(
        rx.alert_dialog.trigger(disparador),
        rx.alert_dialog.content(
            rx.alert_dialog.title(titulo),
            rx.alert_dialog.description(texto),
            rx.el.div(
                rx.alert_dialog.cancel(boton("Cancelar", claro=True)),
                rx.alert_dialog.action(boton(accion, peligro=True, on_click=evento)),
                class_name="botones pie-dialogo",
            ),
            max_width="460px",
        ),
    )


def cargando() -> rx.Component:
    return rx.el.div(rx.spinner(size="3"), rx.el.span("Cargando…"), class_name="cargando", role="status")


def mientras_carga(S, *contenido) -> rx.Component:
    """Para fichas: espera, error o contenido."""
    return rx.cond(
        S.error != "",
        rx.el.div(
            rx.el.h1(S.error, class_name="titulo"),
            boton_enlace("Ir al inicio", "/"),
            class_name="no-esta",
        ),
        rx.cond(S.listo, rx.fragment(*contenido), cargando()),
    )
