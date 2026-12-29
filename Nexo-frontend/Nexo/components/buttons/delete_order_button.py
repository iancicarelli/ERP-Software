import reflex as rx

from ...states.login.login_state import AuthState


def delete_order_button(state, order_id) -> rx.Component:
    """
    Basurero de una fila de órdenes, en dos clics: el primero pide confirmar y
    el segundo borra. Solo lo ve admin, que es a quien el backend se lo permite.
    """
    return rx.cond(
        AuthState.es_admin,
        rx.cond(
            state.pending_delete_id == order_id,
            rx.tooltip(
                rx.icon_button(
                    rx.icon("trash-2", size=18),
                    on_click=state.confirm_delete(order_id),
                    variant="soft",
                    color_scheme="red",
                    cursor="pointer",
                    custom_attrs={"aria-label": "Confirmar eliminación de la orden"},
                ),
                content="¿Confirmar eliminación? Click para confirmar",
            ),
            rx.icon_button(
                rx.icon("trash-2", size=18),
                on_click=state.request_delete(order_id),
                variant="ghost",
                color_scheme="gray",
                cursor="pointer",
                custom_attrs={"aria-label": "Eliminar orden"},
            ),
        ),
    )
