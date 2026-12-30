"""La entrada: con contraseña o, en la demo, eligiendo un perfil."""
import reflex as rx

from ..components.piezas import boton
from ..states.sesion import Perfil, Sesion


def _error() -> rx.Component:
    return rx.cond(
        Sesion.error_entrada != "", rx.el.p(Sesion.error_entrada, class_name="error", role="alert")
    )


def _perfil(p: rx.Var[Perfil], i: rx.Var[int]) -> rx.Component:
    return rx.el.button(
        rx.el.b(p.nombre_rol),
        rx.el.small(p.nombre),
        rx.el.span(p.puede),
        rx.el.em(rx.cond(Sesion.entrando == p.perfil, "Entrando…", "Entrar")),
        on_click=Sesion.entrar_como(p.perfil),
        disabled=Sesion.entrando != "",
        type="button",
        auto_focus=i == 0,
        class_name=rx.cond(i == 0, "perfil principal", "perfil"),
    )


def _demo() -> rx.Component:
    return rx.fragment(
        rx.el.p(
            "Un ERP para distribuidoras: sigue cada producto desde que se compra al proveedor "
            "hasta que se entrega y se cobra.",
            class_name="bajada",
        ),
        rx.el.h2("Elige con qué perfil entrar"),
        _error(),
        rx.el.div(rx.foreach(Sesion.perfiles, _perfil), class_name="perfiles"),
        rx.el.p(
            "Es una demo compartida con datos ficticios. Vuelven a su estado original todos los días a las 04:00.",
            class_name="bajada",
        ),
    )


def _con_clave() -> rx.Component:
    def campo(nombre: str, clave: str, tipo: str, auto: str) -> rx.Component:
        return rx.el.label(
            rx.el.span(nombre, class_name="etiqueta"),
            rx.el.input(name=clave, type=tipo, auto_complete=auto, required=True),
            class_name="campo",
        )

    return rx.el.form(
        campo("Usuario", "username", "text", "username"),
        campo("Contraseña", "password", "password", "current-password"),
        _error(),
        boton(
            rx.cond(Sesion.entrando != "", "Entrando…", "Entrar"),
            type="submit",
            disabled=Sesion.entrando != "",
        ),
        on_submit=Sesion.entrar,
        class_name="caja clave",
    )


@rx.page(route="/login", title="Entrar | Nexo", on_load=Sesion.abrir_entrada)
def login() -> rx.Component:
    return rx.el.main(
        rx.el.h1("nexo", class_name="marca-grande"),
        rx.cond(
            Sesion.comprobando,
            rx.el.p("Cargando…", role="status", class_name="bajada"),
            rx.cond(
                Sesion.es_demo,
                _demo(),
                rx.cond(Sesion.modo_leido, _con_clave(), rx.fragment(_error(), boton("Reintentar", on_click=Sesion.abrir_entrada))),
            ),
        ),
        class_name=rx.cond(Sesion.es_demo, "entrada ancha", "entrada"),
    )
