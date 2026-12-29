import reflex as rx

from ....components.buttons.add_button import add_button
from ....components.tables.table import generic_table
from ....config.permisos import NOMBRES_DE_ROL
from ....dtos.user_dto import UserDTO
from ....states.login.login_state import AuthState
from ....states.users.users_state import OPCIONES_DE_ROL, UsersState
from ....template import template

COLOR_DE_ROL = {
    "admin": "green",
    "finanzas": "blue",
    "vendedor": "violet",
    "tecnico": "amber",
}


def _error(campo: str) -> rx.Component:
    return rx.cond(
        UsersState.errores.contains(campo),
        rx.text(UsersState.errores[campo], size="1", color=rx.color("red", 11)),
    )


def _campo(label: str, control: rx.Component, campo: str) -> rx.Component:
    return rx.vstack(
        rx.text(label, size="2", weight="medium"),
        control,
        _error(campo),
        spacing="1",
        width="100%",
    )


def _botones(texto: str, on_click) -> rx.Component:
    return rx.hstack(
        rx.dialog.close(rx.button("Cancelar", variant="soft", color_scheme="gray")),
        rx.button(texto, on_click=on_click, loading=UsersState.saving),
        justify="end",
        spacing="3",
        width="100%",
    )


def _dialogo_usuario() -> rx.Component:
    return rx.dialog.root(
        rx.dialog.content(
            rx.vstack(
                rx.dialog.title(
                    rx.cond(UsersState.editando_id > 0, "Editar usuario", "Nuevo usuario"),
                    margin="0",
                ),
                _campo(
                    "Nombre de usuario",
                    rx.input(
                        value=UsersState.f_username,
                        on_change=UsersState.set_f_username,
                        disabled=UsersState.editando_id > 0,
                        auto_complete=False,
                        width="100%",
                    ),
                    "username",
                ),
                rx.cond(
                    UsersState.editando_id == 0,
                    _campo(
                        "Contraseña (mínimo 8 caracteres)",
                        rx.input(
                            type="password",
                            value=UsersState.f_password,
                            on_change=UsersState.set_f_password,
                            custom_attrs={"autoComplete": "new-password"},
                            width="100%",
                        ),
                        "password",
                    ),
                ),
                _campo(
                    "Correo (opcional)",
                    rx.input(
                        type="email",
                        value=UsersState.f_email,
                        on_change=UsersState.set_f_email,
                        width="100%",
                    ),
                    "email",
                ),
                _campo(
                    "Rol",
                    rx.select.root(
                        rx.select.trigger(width="100%"),
                        rx.select.content(
                            *[
                                rx.select.item(nombre, value=rol)
                                for rol, nombre in OPCIONES_DE_ROL
                            ]
                        ),
                        value=UsersState.f_rol,
                        on_change=UsersState.set_f_rol,
                        disabled=UsersState.es_la_propia,
                    ),
                    "rol",
                ),
                rx.cond(
                    UsersState.f_rol == "tecnico",
                    _campo(
                        "Técnico asociado (verá solo sus órdenes)",
                        rx.select.root(
                            rx.select.trigger(placeholder="Seleccionar...", width="100%"),
                            rx.select.content(
                                rx.foreach(
                                    UsersState.tecnicos,
                                    lambda t: rx.select.item(t[1], value=t[0]),
                                )
                            ),
                            value=UsersState.f_tecnico,
                            on_change=UsersState.set_f_tecnico,
                        ),
                        "tecnico",
                    ),
                ),
                rx.cond(
                    UsersState.editando_id > 0,
                    rx.hstack(
                        rx.switch(
                            checked=UsersState.f_activo,
                            on_change=UsersState.set_f_activo,
                            disabled=UsersState.es_la_propia,
                        ),
                        rx.text("Cuenta activa", size="2"),
                        align="center",
                    ),
                ),
                _error("detail"),
                _botones("Guardar", UsersState.guardar),
                spacing="4",
                width="100%",
            ),
            max_width="440px",
            aria_describedby="",
        ),
        open=UsersState.form_abierto,
        on_open_change=UsersState.set_form_abierto,
    )


def _dialogo_clave() -> rx.Component:
    return rx.dialog.root(
        rx.dialog.content(
            rx.vstack(
                rx.dialog.title("Cambiar contraseña", margin="0"),
                rx.dialog.description(
                    "Se cerrarán las sesiones abiertas de ",
                    rx.text.strong(UsersState.clave_username),
                    ".",
                    size="2",
                ),
                _campo(
                    "Contraseña nueva (mínimo 8 caracteres)",
                    rx.input(
                        type="password",
                        value=UsersState.clave_nueva,
                        on_change=UsersState.set_clave_nueva,
                        custom_attrs={"autoComplete": "new-password"},
                        width="100%",
                    ),
                    "password",
                ),
                _error("detail"),
                _botones("Cambiar", UsersState.guardar_clave),
                spacing="4",
                width="100%",
            ),
            max_width="440px",
        ),
        open=UsersState.clave_abierta,
        on_open_change=UsersState.set_clave_abierta,
    )


def _fila(usuario: UserDTO) -> list[rx.Component]:
    return [
        rx.table.cell(rx.text(usuario.username, weight="bold")),
        rx.table.cell(
            rx.match(
                usuario.rol,
                *[
                    (rol, rx.badge(nombre, color_scheme=COLOR_DE_ROL[rol]))
                    for rol, nombre in NOMBRES_DE_ROL.items()
                ],
                rx.badge(usuario.rol),
            )
        ),
        rx.table.cell(rx.cond(usuario.tecnico_str, usuario.tecnico_str, "-")),
        rx.table.cell(rx.cond(usuario.email, usuario.email, "-")),
        rx.table.cell(
            rx.cond(
                usuario.is_active,
                rx.badge("Activo", color_scheme="blue", variant="surface"),
                rx.badge("Inactivo", color_scheme="red", variant="surface"),
            )
        ),
    ]


def _acciones(usuario: UserDTO) -> rx.Component:
    return rx.hstack(
        rx.icon_button(
            rx.icon("pencil", size=18),
            on_click=UsersState.editar(usuario.id),
            variant="ghost",
            color_scheme="violet",
            title="Editar",
            aria_label="Editar",
        ),
        rx.icon_button(
            rx.icon("key-round", size=18),
            on_click=UsersState.pedir_clave(usuario.id, usuario.username),
            variant="ghost",
            color_scheme="gray",
            title="Cambiar contraseña",
            aria_label="Cambiar contraseña",
        ),
        spacing="4",
        align="center",
    )


def users_content() -> rx.Component:
    return rx.vstack(
        rx.hstack(
            rx.vstack(
                rx.heading("Usuarios", size="8"),
                rx.text("Cuentas y permisos de cada persona.", color_scheme="gray"),
                spacing="1",
            ),
            rx.spacer(),
            add_button("Nuevo usuario", on_click=UsersState.nuevo),
            width="100%",
            align="center",
            wrap="wrap",
        ),
        rx.cond(
            UsersState.loading & (UsersState.usuarios.length() == 0),
            rx.center(rx.spinner(), width="100%", padding="6"),
            generic_table(
                columns=["Usuario", "Rol", "Técnico", "Correo", "Estado"],
                data=UsersState.usuarios,
                render_row=_fila,
                actions=_acciones,
            ),
        ),
        _dialogo_usuario(),
        _dialogo_clave(),
        spacing="6",
        width="100%",
    )


@rx.page(
    route="/users",
    title="Usuarios",
    on_load=[AuthState.verify_token, UsersState.load],
)
def users() -> rx.Component:
    return template(users_content())
