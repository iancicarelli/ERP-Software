"""El listado que usan todas las secciones. Su estado: `states/listado.py`."""
import reflex as rx

from ..states.listado import Accion, Filtro
from .piezas import boton, celda


def _filtro(S, f: Filtro) -> rx.Component:
    if f.fechas:
        def lado(sufijo: str, nombre: str) -> rx.Component:
            clave = f"{f.clave}_{sufijo}"
            return rx.el.label(
                rx.el.span(f"{f.etiqueta}, {nombre}"),
                rx.el.input(
                    type="date",
                    value=rx.cond(S.valores_filtro.contains(clave), S.valores_filtro[clave], ""),
                    on_change=lambda v: S.filtrar(clave, v),
                ),
            )

        return rx.popover.root(
            rx.popover.trigger(boton(f.etiqueta, icono="calendar", claro=True)),
            rx.popover.content(
                rx.el.div(lado("after", "desde"), lado("before", "hasta"), class_name="filtro-fechas"),
            ),
        )
    return rx.el.select(
        rx.el.option(f.etiqueta, value=""),
        rx.foreach(
            S.opciones_filtro[f.clave],
            lambda o: rx.el.option(o.texto, value=o.valor),
        ),
        value=rx.cond(S.valores_filtro.contains(f.clave), S.valores_filtro[f.clave], ""),
        on_change=lambda v: S.filtrar(f.clave, v),
        class_name="boton claro",
        custom_attrs={"aria-label": f"Filtrar por {f.etiqueta.lower()}"},
    )


def _barra(S, buscar: str, acciones: tuple[Accion, ...]) -> rx.Component:
    def descarga(a: Accion) -> rx.Component:
        b = boton(
            a.etiqueta,
            icono="download",
            claro=True,
            on_click=S.descargar(a.clave, a.archivo),
            disabled=S.exportando,
        )
        return b if a.permiso is None else rx.cond(a.permiso, b)

    return rx.el.div(
        rx.el.input(
            type="search",
            placeholder=f"Buscar por {buscar}",
            default_value=S.busqueda,
            on_change=S.buscar.debounce(350),
            key=S.version.to_string(),
            custom_attrs={"aria-label": f"Buscar por {buscar}"},
        ),
        *[rx.cond(S.en_finanzas, _filtro(S, f)) if f.costos else _filtro(S, f) for f in S.FILTROS],
        rx.popover.root(
            rx.popover.trigger(boton("Columnas", icono="columns-3", claro=True)),
            rx.popover.content(
                rx.el.div(
                    rx.foreach(
                        S.columnas_elegibles,
                        lambda c: rx.el.label(
                            rx.el.input(
                                type="checkbox",
                                checked=~S.ocultas.contains(c.valor),
                                on_change=lambda v: S.alternar_columna(c.valor, v),
                            ),
                            c.texto,
                        ),
                    ),
                    class_name="columnas",
                ),
            ),
        ),
        *[descarga(a) for a in acciones],
        class_name="filtros",
        role="search",
    )


def _aplicados(S) -> rx.Component:
    return rx.cond(
        S.aplicados.length() > 0,
        rx.el.div(
            rx.foreach(
                S.aplicados,
                lambda a: rx.el.button(
                    a.texto,
                    rx.icon("x", size=14),
                    on_click=S.quitar_filtro(a.valor),
                    type="button",
                    custom_attrs={"aria-label": f"Quitar filtro {a.texto}"},
                ),
            ),
            rx.el.button("Limpiar todo", on_click=S.limpiar, type="button", class_name="ver"),
            class_name="aplicados",
        ),
    )


def _tabla(S, nombre: str, al_abrir, vacio: str, seleccionable: bool) -> rx.Component:
    def primera(f, c, i) -> rx.Component:
        if al_abrir is None:
            return celda(c)
        return rx.cond(
            i == 0,
            rx.fragment(
                rx.el.button(c.p, on_click=al_abrir(f.id), type="button", class_name="enlace"),
                rx.cond(c.d != "", rx.el.small(c.d)),
            ),
            celda(c),
        )

    def fila(f) -> rx.Component:
        return rx.el.tr(
            rx.el.td(
                rx.el.input(
                    type="checkbox",
                    checked=S.seleccion.contains(f.id),
                    on_change=lambda v: S.seleccionar(f.id, v),
                    custom_attrs={"aria-label": f"Seleccionar {f.nombre}"},
                ),
                class_name="marca-fila",
            )
            if seleccionable
            else rx.fragment(),
            rx.foreach(
                f.celdas,
                lambda c, i: rx.el.td(primera(f, c, i), class_name=rx.cond(c.der, "der", "")),
            ),
        )

    return rx.el.div(
        rx.el.table(
            rx.el.thead(
                rx.el.tr(
                    rx.el.th(
                        rx.el.input(
                            type="checkbox",
                            checked=S.pagina_marcada,
                            on_change=S.seleccionar_pagina,
                            custom_attrs={"aria-label": "Seleccionar la página"},
                        ),
                        class_name="marca-fila",
                    )
                    if seleccionable
                    else rx.fragment(),
                    rx.foreach(
                        S.encabezados,
                        lambda c: rx.el.th(c.p, scope="col", class_name=rx.cond(c.der, "der", "")),
                    ),
                )
            ),
            rx.el.tbody(rx.foreach(S.filas, fila)),
        ),
        rx.cond(
            S.filas.length() == 0,
            rx.el.p(
                rx.cond(
                    S.cargando,
                    "Cargando…",
                    rx.cond(
                        S.error != "",
                        S.error,
                        rx.cond(S.aplicados.length() > 0, "Nada coincide con esos filtros.", vacio),
                    ),
                ),
                class_name="vacio",
                role="status",
            ),
        ),
        class_name=rx.cond(S.cargando, "tabla esperando", "tabla"),
        # Con teclado, las flechas la desplazan.
        tab_index=0,
        role="region",
        aria_label=nombre,
    )


def _pie(S) -> rx.Component:
    return rx.el.div(
        rx.el.span(
            S.cuenta,
            rx.cond(
                S.seleccion.length() > 0,
                rx.fragment(
                    f" · {S.seleccion.length()} seleccionados ",
                    rx.cond(
                        S.seleccion.length() < S.total,
                        rx.el.button(
                            "Seleccionar todo", on_click=S.seleccionar_todo, type="button", class_name="ver"
                        ),
                    ),
                    " ",
                    rx.el.button("Soltar", on_click=S.soltar, type="button", class_name="ver"),
                ),
            ),
        ),
        rx.cond(
            S.paginas > 1,
            rx.el.div(
                boton("Anterior", claro=True, on_click=S.ir_a(S.pagina - 1), disabled=S.pagina <= 1),
                rx.el.span(f"Página {S.pagina} de {S.paginas}"),
                boton("Siguiente", claro=True, on_click=S.ir_a(S.pagina + 1), disabled=S.pagina >= S.paginas),
                class_name="paginas",
            ),
        ),
        rx.cond(
            S.pie_monto != "",
            rx.el.span(S.pie, " ", rx.el.b(S.pie_monto, class_name="num")),
        ),
        class_name="pie",
    )


def listado(
    S,
    nombre: str,
    buscar: str,
    acciones: tuple[Accion, ...] = (),
    al_abrir=None,
    vacio: str = "Todavía no hay nada aquí.",
    seleccionable: bool = True,
) -> rx.Component:
    """`al_abrir`: evento que recibe el id, para lo que se edita en un diálogo."""
    return rx.fragment(
        _barra(S, buscar, acciones),
        _aplicados(S),
        _tabla(S, nombre, al_abrir, vacio, seleccionable),
        _pie(S),
    )
