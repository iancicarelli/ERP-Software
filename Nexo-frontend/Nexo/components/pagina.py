"""El marco de todas las páginas con sesión, y su registro."""
import reflex as rx

from ..states.sesion import Sesion
from .navegacion import cuenta, marca, navegacion

# Ruta → lo que hay que volver a cargar en ella después de guardar algo.
RECARGAS: dict[str, list] = {}


def _aviso_de_red() -> rx.Component:
    """Va fijo abajo y sobre la lengua: se ve sin importar cuánto se haya bajado."""
    return rx.cond(
        Sesion.aviso_red != "",
        rx.el.div(
            rx.icon("triangle-alert", size=18),
            rx.el.span(Sesion.aviso_red),
            rx.el.button(
                rx.icon("x", size=18),
                on_click=Sesion.cerrar_aviso,
                custom_attrs={"aria-label": "Cerrar el aviso"},
            ),
            class_name="aviso-red",
            role="alert",
        ),
    )


def _banda_demo() -> rx.Component:
    return rx.cond(
        Sesion.es_demo,
        rx.el.div(
            rx.el.span(
                "Demo compartida. Los datos vuelven a su estado original todos los días a las 04:00."
            ),
            rx.el.button("Cambiar de perfil", on_click=Sesion.cerrar_sesion),
            class_name="banda-demo",
            role="note",
        ),
    )


def marco(contenido: rx.Component, seccion: str = "", subseccion: str = "") -> rx.Component:
    return rx.box(
        marca(),
        navegacion(seccion, subseccion),
        cuenta(),
        rx.el.main(contenido, class_name="pagina"),
        _banda_demo(),
        _aviso_de_red(),
        width="100%",
    )


def pagina(
    ruta: str, titulo: str, seccion: str = "", subseccion: str = "", cargar=(), recargar=None
):
    """
    `@rx.page` con el marco puesto y la sesión comprobada antes que nada.
    `recargar` es lo que se repite tras un cambio, si difiere de `cargar`.
    """
    al_abrir = list(cargar)
    RECARGAS[ruta.strip("/")] = al_abrir if recargar is None else list(recargar)

    def decorar(dibujar):
        rx.page(route=ruta, title=f"{titulo} | Nexo", on_load=[Sesion.comprobar, *al_abrir])(
            lambda: marco(dibujar(), seccion, subseccion)
        )
        return dibujar

    return decorar
