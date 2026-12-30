"""
Marca, cuenta y navegación en forma de lengua. El aspecto está en
`assets/estilos.css`; el diseño, en `docs/rediseno.md`.
"""
from typing import NamedTuple

import reflex as rx
from reflex.components.react_router.dom import ReactRouterLink

from ..config.permisos import SECCIONES as ROLES_POR_SECCION
from ..states.sesion import Sesion


class Seccion(NamedTuple):
    nombre: str
    icono: str  # archivo de `assets/iconos`
    ruta: str
    subsecciones: tuple[tuple[str, str], ...] = ()


SECCIONES = (
    Seccion("Inicio", "house-line", "/"),
    Seccion(
        "Compras",
        "shopping-bag-open",
        "/compras",
        (
            ("Órdenes de compra", "/compras"),
            ("Recepciones", "/compras/recepciones"),
            ("Proveedores", "/compras/proveedores"),
        ),
    ),
    Seccion(
        "Productos",
        "package",
        "/productos",
        (
            ("Catálogo", "/productos"),
            ("Inventario", "/productos/inventario"),
            ("Categorías", "/productos/categorias"),
        ),
    ),
    Seccion(
        "Pedidos",
        "clipboard-text",
        "/pedidos",
        (("Todos", "/pedidos"), ("Por preparar", "/pedidos/por-preparar")),
    ),
    Seccion(
        "Despachos",
        "truck",
        "/despachos",
        (("Hoy", "/despachos"), ("Todos", "/despachos/todos"), ("Zonas", "/despachos/zonas")),
    ),
    Seccion("Clientes", "users-three", "/clientes"),
    Seccion(
        "Finanzas",
        "wallet",
        "/finanzas/pagos",
        (
            ("Pagos", "/finanzas/pagos"),
            ("Transferencias", "/finanzas/transferencias"),
            ("Pago a proveedores", "/finanzas/proveedores"),
        ),
    ),
    Seccion(
        "Métricas",
        "chart-bar",
        "/metricas",
        (
            ("Dashboard", "/metricas"),
            ("Ventas", "/metricas/ventas"),
            ("Productos", "/metricas/productos"),
            ("Bodega", "/metricas/bodega"),
            ("Despachos", "/metricas/despachos"),
            ("Finanzas", "/metricas/finanzas"),
        ),
    ),
)
assert [s.nombre for s in SECCIONES] == list(ROLES_POR_SECCION)


def enlace(*hijos, ruta, activo: bool = False, **props) -> rx.Component:
    actual = {"aria-current": "page"} if activo else {}
    return ReactRouterLink.create(
        *hijos, to=ruta, custom_attrs={**actual, **props.pop("custom_attrs", {})}, **props
    )


def _enlace_de_seccion(seccion: Seccion, activa: str) -> rx.Component:
    return rx.cond(
        Sesion.secciones.contains(seccion.nombre),
        enlace(
            rx.el.i(
                style={"--icono": f"url(/iconos/{seccion.icono}.svg)"},
                custom_attrs={"aria-hidden": "true"},
            ),
            rx.el.span(seccion.nombre),
            ruta=seccion.ruta,
            activo=seccion.nombre == activa,
        ),
    )


def navegacion(seccion: str, subseccion: str) -> rx.Component:
    """
    La sección activa la dice cada página y no la dirección: así ya viene bien en
    la página compilada, también al abrir una ficha directamente.
    """
    actual = next((s for s in SECCIONES if s.nombre == seccion), None)
    assert actual or not seccion, f"No existe la sección {seccion}"
    subsecciones = actual.subsecciones if actual else ()
    assert not subseccion or subseccion in dict(subsecciones), f"No existe {subseccion}"

    def sub(nombre: str, ruta: str) -> rx.Component:
        boton = enlace(nombre, ruta=ruta, activo=nombre == subseccion)
        # Las zonas las administra la oficina, no quien reparte.
        return rx.cond(Sesion.reparte, rx.fragment(), boton) if nombre == "Zonas" else boton

    return rx.el.nav(
        rx.el.div(*[_enlace_de_seccion(s, seccion) for s in SECCIONES], class_name="lengua"),
        rx.el.div(*[sub(*s) for s in subsecciones], class_name="sub")
        if subsecciones
        else rx.fragment(),
        class_name="nav",
        aria_label="Principal",
    )


def marca() -> rx.Component:
    return enlace("nexo", ruta="/", class_name="marca", custom_attrs={"aria-label": "Nexo, ir al inicio"})


def cuenta() -> rx.Component:
    return rx.menu.root(
        rx.menu.trigger(
            rx.el.button(
                rx.el.span(rx.el.b(Sesion.nombre), rx.el.small(Sesion.nombre_rol), class_name="txt"),
                rx.el.span(Sesion.iniciales, class_name="avatar", custom_attrs={"aria-hidden": "true"}),
                class_name="cuenta",
                custom_attrs={"aria-label": f"Cuenta de {Sesion.nombre}, {Sesion.nombre_rol}"},
            ),
        ),
        rx.menu.content(
            rx.box(
                rx.text(Sesion.nombre, weight="bold", size="2"),
                rx.text(Sesion.nombre_rol, size="2", color="var(--gris)"),
                class_name="cuenta-menu",
                padding="6px 12px 10px",
            ),
            rx.cond(
                Sesion.es_admin,
                rx.menu.item("Usuarios", on_select=rx.redirect("/usuarios")),
            ),
            rx.menu.item(
                rx.cond(Sesion.es_demo, "Cambiar de perfil", "Cerrar sesión"),
                on_select=Sesion.cerrar_sesion,
            ),
            align="end",
            min_width="180px",
        ),
    )
