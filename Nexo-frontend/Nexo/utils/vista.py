"""
Lo que se dibuja. El servidor arma cada fila con su texto final y los
componentes solo la muestran: así un listado, una ficha y el Inicio usan las
mismas piezas.
"""
from dataclasses import dataclass, field

from .formato import cuando, fecha, miles, pesos


@dataclass
class Celda:
    p: str = ""  # dato principal
    d: str = ""  # detalle, debajo
    tipo: str = "texto"  # texto | num | chip | avance
    tono: str = "linea"
    ruta: str = ""
    pct: int = 0
    der: bool = False


@dataclass
class Fila:
    id: int = 0
    nombre: str = ""  # para "Seleccionar …"
    celdas: list[Celda] = field(default_factory=list)


@dataclass
class Opcion:
    valor: str = ""
    texto: str = ""
    detalle: str = ""


@dataclass
class Item:
    """Un renglón de los bloques del Inicio y de las fichas."""

    titulo: str = ""
    detalle: str = ""
    ruta: str = ""
    dato: str = ""
    chip: str = ""
    tono: str = "linea"
    nota: str = ""


@dataclass
class Dato:
    etiqueta: str = ""
    valor: str = ""
    ruta: str = ""


def texto(p, d="", ruta="") -> Celda:
    return Celda(str(p or ""), str(d or ""), ruta=ruta)


def num(p, d="", ruta="", der=False) -> Celda:
    return Celda(str(p or ""), str(d or ""), "num", ruta=ruta, der=der)


def cantidad(n, d="") -> Celda:
    return Celda(miles(n), str(d or ""), "num", der=True)


def monto(n, d="") -> Celda:
    return Celda(pesos(n) if n is not None else "", str(d or ""), "num", der=True)


def dia(valor: str | None, d: str | None = None, vacio="Sin fecha") -> Celda:
    return Celda(fecha(valor, vacio), cuando(valor) if d is None else d, "num" if valor else "texto")


def chip(p: str, tono: str, d="") -> Celda:
    return Celda(p, str(d or ""), "chip", tono)


def estado(tabla: dict, clave: str | None, d="") -> Celda:
    if not clave:
        return Celda()
    nombre, tono = tabla.get(clave, (clave, "linea"))
    return chip(nombre, tono, d)


def avance(hecho: int, total: int, d="") -> Celda:
    return Celda(
        f"{miles(hecho)} de {miles(total)}", d, "avance", pct=round(100 * hecho / total) if total else 0
    )
