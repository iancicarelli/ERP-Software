"""Cuentas y roles. Solo administración."""
from typing import ClassVar

import reflex as rx

from ..components.formulario import dialogo
from ..components.pagina import pagina
from ..components.piezas import boton, cabeza, cargando, chip
from ..config.permisos import NOMBRES_DE_ROL
from ..states.formulario import ROLES, Campo, Formulario
from ..states.sesion import Sesion
from ..utils.vista import Item


class Usuarios(Sesion):
    lista: list[Item] = []
    listo: bool = False

    _crudos: dict[int, dict] = {}

    @rx.event
    async def cargar(self):
        r = await self._pedir("GET", "/usuarios/", {"page_size": 200})
        self.listo = True
        if r.ok:
            self._crudos = {u["id"]: u for u in r.datos["results"]}
            self.lista = [
                Item(
                    u["nombre"] or u["username"],
                    " · ".join(filter(None, (u["username"], u["email"], u["vehiculo"]))),
                    dato=str(u["id"]),
                    chip=NOMBRES_DE_ROL[u["rol"]] if u["is_active"] else "Desactivado",
                    tono="menta" if u["is_active"] else "linea",
                )
                for u in r.datos["results"]
            ]
        return r.salida


class FormUsuario(Formulario, Sesion):
    RUTA: ClassVar = "/usuarios/"
    TITULOS: ClassVar = ("", "Editar usuario")
    GUARDADO: ClassVar = "Usuario guardado. Si cambió su rol, debe volver a entrar."
    CAMPOS: ClassVar = (
        Campo("nombre", "Nombre"),
        Campo("rol", "Rol", "lista", True, ROLES),
        Campo("email", "Correo", "correo"),
        Campo("vehiculo", "Vehículo habitual", ayuda="Solo para repartidores."),
        Campo("is_active", "Puede entrar", "marca"),
    )

    @rx.event
    async def abrir(self, id: str):
        usuarios = await self.get_state(Usuarios)
        return await self._abrir(usuarios._crudos[int(id)])

    def _metodo_y_ruta(self) -> tuple[str, str]:
        return "PATCH", f"/usuarios/{self._id}/"


class FormUsuarioNuevo(Formulario, Sesion):
    RUTA: ClassVar = "/usuarios/"
    TITULOS: ClassVar = ("Nuevo usuario", "")
    GUARDADO: ClassVar = "Usuario creado."
    CAMPOS: ClassVar = (
        Campo("username", "Usuario", obligatorio=True, ayuda="Con esto entra. Sin espacios ni tildes."),
        Campo("password", "Contraseña", "clave", True, ayuda="Mínimo 8 caracteres."),
        *FormUsuario.CAMPOS[:4],
    )


class FormClave(Formulario, Sesion):
    TITULOS: ClassVar = ("Cambiar contraseña", "")
    GUARDADO: ClassVar = "Contraseña cambiada. Sus sesiones abiertas se cerraron."
    CAMPOS: ClassVar = (Campo("password", "Contraseña nueva", "clave", True, ayuda="Mínimo 8 caracteres.", ancho=True),)
    usuario: str = ""

    @rx.event
    async def abrir(self, id: str):
        self.usuario = id
        return await self._abrir()

    def _metodo_y_ruta(self) -> tuple[str, str]:
        return "POST", f"/usuarios/{self.usuario}/password/"


@pagina("/usuarios", "Usuarios", cargar=[Usuarios.cargar])
def usuarios() -> rx.Component:
    def fila(u: rx.Var[Item]) -> rx.Component:
        return rx.el.div(
            rx.el.div(rx.el.p(u.titulo), rx.el.small(u.detalle)),
            rx.el.div(
                chip(u.chip, u.tono),
                boton("Contraseña", claro=True, on_click=FormClave.abrir(u.dato)),
                boton("Editar", claro=True, on_click=FormUsuario.abrir(u.dato)),
                class_name="botones",
            ),
            class_name="renglon",
        )

    return rx.fragment(
        cabeza(
            "Usuarios",
            "Quién entra a Nexo y qué puede hacer.",
            boton("Nuevo usuario", on_click=FormUsuarioNuevo.nuevo),
        ),
        rx.cond(
            Usuarios.listo,
            rx.el.section(rx.foreach(Usuarios.lista, fila), class_name="caja"),
            cargando(),
        ),
        dialogo(FormUsuario),
        dialogo(FormUsuarioNuevo),
        dialogo(FormClave, ancho="460px"),
    )
