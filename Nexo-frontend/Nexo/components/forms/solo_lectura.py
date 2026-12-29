import reflex as rx


def editable_si(puede: rx.Var[bool], *children) -> rx.Component:
    """
    Sin permiso, deja todo lo de adentro en solo lectura. El navegador
    deshabilita solo los campos y botones de un `<fieldset disabled>`.
    """
    return rx.el.fieldset(
        rx.vstack(*children, spacing="6", width="100%", align_items="center"),
        disabled=~puede,
        style={"border": "none", "padding": "0", "margin": "0", "width": "100%", "min_width": "0"},
    )
