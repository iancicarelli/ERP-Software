import reflex as rx

from ..components.piezas import boton_enlace


@rx.page(route="/404", title="No encontrada | Nexo")
def no_encontrada() -> rx.Component:
    return rx.el.main(
        rx.el.h1("Esta página no existe", class_name="titulo"),
        rx.el.p("Puede que el enlace esté mal escrito.", class_name="bajada"),
        boton_enlace("Ir al inicio", "/"),
        class_name="entrada",
    )
