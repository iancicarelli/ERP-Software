"""Estado de una ficha: un registro, lo suyo y lo que se puede hacer con él."""
from typing import Any, ClassVar

import reflex as rx


class Ficha(rx.State, mixin=True):
    RUTA: ClassVar[str] = ""
    # A dónde se vuelve después de eliminar.
    LISTADO: ClassVar[str] = "/"

    listo: bool = False
    error: str = ""
    ocupado: bool = False

    _datos: dict[str, Any] = {}

    async def _armar(self, d: dict):
        """Convierte la respuesta en lo que muestra la pantalla."""
        raise NotImplementedError

    @rx.event
    async def cargar(self):
        # Nunca se ve, ni un instante, la ficha anterior con la dirección nueva.
        self.listo, self.error = False, ""
        yield
        salida = await self._traer()
        if salida is not None:
            yield salida

    @rx.event
    async def recargar(self):
        return await self._traer()

    async def _traer(self):
        r = await self._pedir("GET", f"{self.RUTA}{self._id_de_la_ruta()}/")
        if r.salida:
            return r.salida
        if not r.ok:
            self.error = "No existe o no puedes verlo." if r.estado == 404 else r.mensaje
            return None
        self._datos = r.datos
        salida = await self._armar(r.datos)
        self.listo = True
        return salida

    async def _hacer(self, ruta: str, cuerpo: dict, mensaje: str):
        """Una acción sobre el registro: la API responde con él ya cambiado."""
        self.ocupado = True
        r = await self._pedir("POST", f"{self.RUTA}{self._datos['id']}/{ruta}", cuerpo=cuerpo)
        self.ocupado = False
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        self._datos = r.datos
        await self._armar(r.datos)
        return rx.toast.success(mensaje)

    @rx.event
    async def eliminar(self):
        r = await self._pedir("DELETE", f"{self.RUTA}{self._datos['id']}/")
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        return [rx.toast.success("Eliminado."), rx.redirect(self.LISTADO)]
