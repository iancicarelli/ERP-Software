import reflex as rx

from .piezas import boton, boton_enlace


def editor_de_lineas(S, titulo_valor: str, con_valor=True, con_total=True) -> rx.Component:
    """Buscador de productos y tabla para cantidades y precios."""

    def linea(x, i) -> rx.Component:
        def entrada(valor, cambio, nombre: str, ancho: str) -> rx.Component:
            return rx.el.input(
                default_value=valor,
                on_blur=cambio,
                input_mode="numeric",
                class_name="num corto",
                style={"width": ancho},
                custom_attrs={"aria-label": rx.Var.create(f"{nombre} de ") + x.nombre},
            )

        return rx.el.tr(
            rx.el.td(
                x.nombre,
                rx.el.small(x.detalle),
                rx.cond(x.aviso != "", rx.el.small(x.aviso, class_name="error")),
            ),
            rx.el.td(entrada(x.cantidad, lambda v: S.cambiar_cantidad(i, v), "Cantidad", "90px"), class_name="der"),
            rx.cond(
                con_valor,
                rx.el.td(entrada(x.valor, lambda v: S.cambiar_valor(i, v), titulo_valor, "120px"), class_name="der"),
            ),
            rx.cond(con_total, rx.el.td(rx.el.span(x.subtotal, class_name="num"), class_name="der")),
            rx.el.td(
                rx.el.button(
                    rx.icon("trash-2", size=17),
                    on_click=S.quitar(i),
                    type="button",
                    class_name="icono",
                    custom_attrs={"aria-label": rx.Var.create("Quitar ") + x.nombre},
                ),
                class_name="der",
            ),
            key=x.producto.to_string(),
        )

    return rx.fragment(
        rx.el.div(
            rx.el.input(
                type="search",
                placeholder="Agregar producto por nombre, código o marca",
                on_change=S.buscar_producto.debounce(300),
                key=S.version_busqueda.to_string(),
                auto_complete="off",
                custom_attrs={"aria-label": "Agregar producto"},
            ),
            rx.cond(
                S.productos.length() > 0,
                rx.el.div(
                    rx.foreach(
                        S.productos,
                        lambda o: rx.el.button(
                            rx.el.span(o.texto),
                            rx.el.small(o.detalle),
                            on_click=S.agregar(o.valor),
                            type="button",
                        ),
                    ),
                    class_name="encontrados",
                ),
            ),
            class_name="buscador",
        ),
        rx.cond(
            S.lineas.length() > 0,
            rx.el.div(
                rx.el.table(
                    rx.el.thead(
                        rx.el.tr(
                            rx.el.th("Producto", scope="col"),
                            rx.el.th("Cantidad", scope="col", class_name="der"),
                            rx.cond(con_valor, rx.el.th(titulo_valor, scope="col", class_name="der")),
                            rx.cond(con_total, rx.el.th("Subtotal", scope="col", class_name="der")),
                            rx.el.th(rx.el.span("Quitar", class_name="solo-lector"), scope="col"),
                        )
                    ),
                    rx.el.tbody(rx.foreach(S.lineas, linea)),
                ),
                class_name="tabla",
                tab_index=0,
                role="region",
                aria_label="Productos elegidos",
            ),
            rx.el.p("Busca y agrega el primer producto.", class_name="vacio"),
        ),
    )


def pie_de_editor(S, cancelar, guardar: str, con_total=True) -> rx.Component:
    return rx.fragment(
        rx.cond(S.aviso != "", rx.el.p(S.aviso, class_name="error", role="alert")),
        rx.el.div(
            rx.cond(con_total, rx.el.span("Total ", rx.el.b(S.total, class_name="num"), class_name="total")),
            boton_enlace("Cancelar", cancelar, claro=True),
            boton(guardar, type="submit", disabled=S.guardando),
            class_name="botones pie-editor",
        ),
    )
