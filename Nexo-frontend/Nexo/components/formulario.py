"""Formularios en un diálogo. Su estado: `states/formulario.py`."""
import reflex as rx

from ..states.formulario import Campo
from .piezas import boton


def etiqueta(texto: str, obligatorio: bool = False) -> rx.Component:
    return rx.el.span(
        texto,
        rx.el.em("*", custom_attrs={"aria-hidden": "true"}) if obligatorio else rx.fragment(),
        class_name="etiqueta",
    )


def mensaje_de_error(errores, clave: str, id: str) -> rx.Component:
    return rx.cond(
        errores.contains(clave), rx.el.small(errores[clave], id=id, class_name="error", role="alert")
    )


def buscador(S, clave: str, nombre: str, ayuda: str, id: str = "") -> rx.Component:
    """Escribir para encontrar y elegir uno. Muestra lo elegido, con opción de cambiarlo."""
    return rx.cond(
        S.elegidos.contains(clave),
        rx.el.div(
            rx.el.div(
                rx.el.b(S.elegidos[clave].texto),
                rx.el.small(S.elegidos[clave].detalle),
            ),
            rx.el.button("Cambiar", on_click=S.soltar_opcion(clave), type="button", class_name="ver"),
            class_name="elegido",
        ),
        rx.el.div(
            rx.el.input(
                id=id or clave,
                type="search",
                placeholder=ayuda,
                on_change=lambda v: S.buscar_opcion(clave, v).debounce(300),
                auto_complete="off",
                custom_attrs={"aria-label": nombre},
            ),
            rx.cond(
                S.encontrados.contains(clave),
                rx.el.div(
                    rx.foreach(
                        S.encontrados[clave],
                        lambda o: rx.el.button(
                            rx.el.span(o.texto),
                            rx.el.small(o.detalle),
                            on_click=S.elegir(clave, o),
                            type="button",
                        ),
                    ),
                    class_name="encontrados",
                ),
            ),
            class_name="buscador",
        ),
    )


def campo(S, c: Campo) -> rx.Component:
    id = f"{S.get_name()}-{c.clave}"
    invalido = {
        "aria-invalid": rx.cond(S.errores.contains(c.clave), "true", "false"),
        "aria-describedby": f"{id}-error",
        "aria-required": "true" if c.obligatorio else "false",
    }
    valor = S.valores[c.clave].to(str)
    # La `key` hace que un valor puesto por el servidor se vea: al elegir un
    # pedido, el monto pasa a ser lo que debe.
    comunes = {"id": id, "name": c.clave, "custom_attrs": invalido, "key": valor}
    clase = "campo ancho" if c.ancho or c.tipo == "largo" else "campo"

    if c.tipo == "marca":
        return rx.el.label(
            rx.el.input(type="checkbox", name=c.clave, id=id, default_checked=valor == "si"),
            rx.el.span(c.etiqueta),
            class_name="campo marca-campo",
        )
    if c.tipo == "buscar":
        return rx.el.div(
            etiqueta(c.etiqueta, c.obligatorio),
            buscador(S, c.clave, c.etiqueta, c.ayuda, id),
            mensaje_de_error(S.errores, c.clave, f"{id}-error"),
            class_name=clase,
        )
    if c.tipo == "lista":
        control = rx.el.select(
            rx.el.option("Elige una opción" if c.obligatorio else "Ninguno", value=""),
            rx.foreach(
                S.opciones[c.clave], lambda o: rx.el.option(o.texto, value=o.valor)
            ),
            default_value=valor,
            **{**comunes, "key": f"{valor}-{S.opciones[c.clave].length()}"},
        )
    elif c.tipo == "largo":
        control = rx.el.textarea(default_value=valor, rows="3", **comunes)
    else:
        tipo = {"fecha": "date", "correo": "email", "clave": "password"}.get(c.tipo, "text")
        control = rx.el.input(
            type=tipo,
            default_value=valor,
            input_mode="numeric" if c.tipo == "numero" else "text",
            auto_complete="new-password" if c.tipo == "clave" else "off",
            **comunes,
        )
    return rx.el.label(
        etiqueta(c.etiqueta, c.obligatorio),
        control,
        rx.el.small(c.ayuda) if c.ayuda else rx.fragment(),
        mensaje_de_error(S.errores, c.clave, f"{id}-error"),
        class_name=clase,
    )


def dialogo(S, *extra, guardar: str = "Guardar", ancho: str = "620px") -> rx.Component:
    """`extra` va entre los campos y los botones."""
    return rx.dialog.root(
        rx.dialog.content(
            rx.dialog.title(S.titulo),
            rx.dialog.description(
                "Los campos con * son obligatorios."
                if any(c.obligatorio for c in S.CAMPOS)
                else "Todos los campos son opcionales.",
                class_name="ayuda-dialogo",
            ),
            rx.el.form(
                rx.el.div(*[campo(S, c) for c in S.CAMPOS], class_name="campos"),
                *extra,
                rx.cond(S.aviso != "", rx.el.p(S.aviso, class_name="error", role="alert")),
                rx.el.div(
                    boton("Cancelar", claro=True, on_click=S.cambiar_abierto(False)),
                    boton(guardar, type="submit", disabled=S.guardando),
                    class_name="botones pie-dialogo",
                ),
                on_submit=S.guardar,
                # La validación y sus mensajes son los de la aplicación.
                custom_attrs={"noValidate": True},
            ),
            max_width=ancho,
        ),
        open=S.abierto,
        on_open_change=S.cambiar_abierto,
    )
