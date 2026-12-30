"""Los productos de un pedido o de una compra mientras se escriben."""
from dataclasses import dataclass

import reflex as rx

from ..config.estados import UNIDAD
from ..utils.formato import miles, pesos
from ..utils.vista import Opcion
from .formulario import leer_entero


@dataclass
class Linea:
    producto: int = 0
    nombre: str = ""
    detalle: str = ""
    cantidad: str = "1"
    valor: str = "0"  # precio o costo, según el documento
    subtotal: str = ""
    aviso: str = ""
    disponible: int = 0


class ConLineas(rx.State, mixin=True):
    lineas: list[Linea] = []
    productos: list[Opcion] = []
    total: str = "$0"
    version_busqueda: int = 0

    _hallados: dict[str, dict] = {}

    # ── Lo que define cada documento ───────────────────────────────────────

    def _valor_de(self, producto: dict) -> int:
        raise NotImplementedError

    def _aviso_de(self, linea: Linea, cantidad: int) -> str:
        return ""

    def _detalle_de(self, producto: dict) -> str:
        return f"{producto['codigo']} · {UNIDAD[producto['unidad']]}"

    # ───────────────────────────────────────────────────────────────────────

    @rx.event
    async def buscar_producto(self, texto: str):
        if not texto.strip():
            self.productos = []
            return None
        r = await self._pedir(
            "GET", "/productos/", {"search": texto.strip(), "activo": "true", "page_size": 8}
        )
        if r.salida:
            return r.salida
        self._hallados = {str(p["id"]): p for p in r.datos["results"]} if r.ok else {}
        self.productos = [
            Opcion(k, p["nombre"], f"{self._detalle_de(p)} · {miles(p['disponible'])} disponibles")
            for k, p in self._hallados.items()
        ]
        return None

    @rx.event
    def agregar(self, producto: str):
        p = self._hallados.get(producto)
        if p and all(x.producto != p["id"] for x in self.lineas):
            self._poner(p)
        self.productos = []
        # El campo de búsqueda se vacía para el siguiente producto.
        self.version_busqueda += 1

    def _poner(self, p: dict, cantidad: int = 1, valor: int | None = None):
        self.lineas.append(
            Linea(
                p["id"],
                p["nombre"],
                self._detalle_de(p),
                str(cantidad),
                str(self._valor_de(p) if valor is None else valor),
                disponible=p["disponible"],
            )
        )
        self._sumar()

    @rx.event
    def quitar(self, i: int):
        self.lineas.pop(i)
        self._sumar()

    @rx.event
    def cambiar_cantidad(self, i: int, valor: str):
        self.lineas[i].cantidad = valor.strip()
        self._sumar()

    @rx.event
    def cambiar_valor(self, i: int, valor: str):
        self.lineas[i].valor = valor.strip()
        self._sumar()

    def _sumar(self):
        total = 0
        for x in self.lineas:
            cantidad, valor = leer_entero(x.cantidad), leer_entero(x.valor)
            if not cantidad or cantidad < 1 or valor is None or valor < 0:
                x.subtotal, x.aviso = "", "Revisa la cantidad y el valor."
                continue
            total += cantidad * valor
            x.subtotal, x.aviso = pesos(cantidad * valor), self._aviso_de(x, cantidad)
        self.total = pesos(total)

    def _lineas_a_enviar(self, clave_valor: str | None) -> list[dict]:
        return [
            {
                "producto": x.producto,
                "cantidad": leer_entero(x.cantidad),
                **({clave_valor: leer_entero(x.valor)} if clave_valor else {}),
            }
            for x in self.lineas
        ]

    def _explicar(self, clave: str, mensaje: str) -> str:
        """`lineas.1.cantidad` → el nombre de ese producto."""
        partes = clave.split(".")
        if len(partes) > 1 and partes[1].isdigit() and int(partes[1]) < len(self.lineas):
            return f"{self.lineas[int(partes[1])].nombre}: {mensaje}"
        return mensaje
