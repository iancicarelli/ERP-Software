"""Métricas: cómo va el negocio en un período y contra el anterior."""
from dataclasses import dataclass, field
from datetime import date

import reflex as rx

from ..components.navegacion import enlace
from ..components.pagina import pagina
from ..components.piezas import cabeza, caja, cargando, tabla_simple
from ..config.estados import DESPACHO, MOVIMIENTO
from ..states.sesion import Sesion
from ..utils.formato import MESES, fecha, miles, pesos, pesos_corto, plural
from ..utils.vista import Fila, cantidad, monto, num, texto

PERIODOS = (
    ("mes", "Este mes"),
    ("mes_anterior", "Mes anterior"),
    ("trimestre", "Este trimestre"),
    ("anio", "Este año"),
    ("otro", "Elegir fechas"),
)
# Lo que vuelve de una entrega fallida entra a bodega, pero no es una compra.
MOVIMIENTOS = {**{k: v[0] for k, v in MOVIMIENTO.items()}, "entrada": "Compras recibidas", "devolucion": "Devoluciones"}
# Fondo y texto de cada área del mapa, de la mayor a la menor.
COLORES = (
    ("#1d4236", "#ffffff"),
    ("#00805f", "#ffffff"),
    ("#8cc3aa", "#141616"),
    ("#b9d9c8", "#141616"),
    ("#d9ebe0", "#141616"),
    ("#eaf3ee", "#141616"),
)


@dataclass
class Cifra:
    etiqueta: str = ""
    valor: str = ""
    nota: str = ""
    tono: str = ""  # sube | baja


@dataclass
class Barra:
    nombre: str = ""
    valor: str = ""
    detalle: str = ""  # para lectores de pantalla y al pasar el cursor
    costo: float = 0  # parte del alto, de 0 a 1
    ganancia: float = 0


@dataclass
class Puesto:
    nombre: str = ""
    cantidad: str = ""
    valor: str = ""
    pct: float = 0
    ruta: str = ""


@dataclass
class Area:
    nombre: str = ""
    valor: str = ""
    peso: float = 0
    fondo: str = ""
    tinta: str = ""


@dataclass
class Franja:
    peso: float = 0
    areas: list[Area] = field(default_factory=list)


def comparacion(v: float | None, puntos: bool = False) -> tuple[str, str]:
    if v is None:
        return "Sin comparación", ""
    if round(v) == 0:
        return "Igual que antes", ""
    unidad = (" punto" if abs(round(v)) == 1 else " puntos") if puntos else " %"
    return f"{'Sube' if v > 0 else 'Baja'} {miles(abs(v))}{unidad}", "sube" if v > 0 else "baja"


def ranking(filas: list[dict], ruta: str = "", valor: str = "ventas") -> list[Puesto]:
    mayor = max((f[valor] or 0 for f in filas), default=0) or 1
    return [
        Puesto(
            f["nombre"],
            miles(f["cantidad"]),
            pesos(f[valor]),
            round(100 * (f[valor] or 0) / mayor, 1),
            f"{ruta}{f['id']}" if ruta and f.get("id") else "",
        )
        for f in filas
    ]


def mapa(filas: list[dict]) -> list[Franja]:
    """
    Reparte el rectángulo en franjas: la superficie de cada área es su parte del
    total. Desde la sexta categoría se juntan en "Otras" para que se lean.
    """
    filas = sorted((f for f in filas if f["ventas"] > 0), key=lambda f: -f["ventas"])
    total = sum(f["ventas"] for f in filas)
    if not total:
        return []
    visibles = [(f["nombre"], f["ventas"]) for f in filas[:6]]
    if len(filas) > 6:
        visibles = visibles[:5] + [("Otras", sum(f["ventas"] for f in filas[5:]))]
    areas = [
        Area(nombre, f"{pesos_corto(v)}, {round(100 * v / total)} %", v / total * 100, *color)
        for (nombre, v), color in zip(visibles, COLORES)
    ]
    grupos = [areas[:1], areas[1:3], areas[3:]] if areas[0].peso > 25 else [areas[:2], areas[2:4], areas[4:]]
    return [Franja(sum(a.peso for a in g), g) for g in grupos if g]


LISTAS = ("productos", "clientes", "vendedores", "categorias", "zonas", "entrega", "proveedores", "medios", "estados", "movimientos")


class Metricas(Sesion):
    periodo: str = "mes"
    desde: str = ""
    hasta: str = ""
    rango: str = ""
    listo: bool = False
    error: str = ""

    cifras: list[Cifra] = []
    meses: list[Barra] = []
    dias: list[Barra] = []
    franjas: list[Franja] = []
    listas: dict[str, list[Puesto]] = {k: [] for k in LISTAS}
    detenidos: list[Fila] = []
    detenido: str = ""
    tabla: list[Fila] = []

    _cual: str = "resumen"

    @rx.event
    async def abrir(self, cual: str):
        self._cual = cual
        self.listo = False
        yield
        yield await self._traer()

    @rx.event
    async def elegir_periodo(self, periodo: str):
        self.periodo = periodo
        if periodo == "otro":
            return None
        return await self._traer()

    @rx.event
    async def elegir_desde(self, valor: str):
        self.desde = valor
        return await self._traer() if self.desde and self.hasta else None

    @rx.event
    async def elegir_hasta(self, valor: str):
        self.hasta = valor
        return await self._traer() if self.desde and self.hasta else None

    async def _traer(self):
        propio = self.periodo == "otro" and self.desde and self.hasta
        r = await self._pedir(
            "GET",
            f"/metricas/{self._cual}/",
            {"desde": self.desde, "hasta": self.hasta}
            if propio
            else {"periodo": "mes" if self.periodo == "otro" else self.periodo},
        )
        if r.salida:
            return r.salida
        self.error = "" if r.ok else r.mensaje
        if not r.ok:
            return None
        d = r.datos
        self.rango = (
            f"Del {fecha(d['desde'])} al {fecha(d['hasta'])}, comparado con el período "
            f"del {fecha(d['anterior_desde'])} al {fecha(d['anterior_hasta'])}."
        )
        self.listas = {k: [] for k in LISTAS}
        getattr(self, f"_ver_{self._cual}")(d)
        self.listo = True
        return None

    # ── Cada página ────────────────────────────────────────────────────────

    def _ver_resumen(self, d: dict):
        self._cifras_de_venta(d["cifras"])
        self._barras(d["meses"])
        self._listas(d)
        self.franjas = mapa(d["categorias"])
        self._detenidos(d)

    def _ver_ventas(self, d: dict):
        self._cifras_de_venta(d["cifras"])
        self._barras(d["meses"])
        self._listas(d)
        mayor = max((x["ventas"] for x in d["dias"]), default=0) or 1
        self.dias = [
            Barra(
                str(date.fromisoformat(x["dia"]).day),
                pesos(x["ventas"]),
                f"{fecha(x['dia'])}: {pesos(x['ventas'])}",
                ganancia=round(x["ventas"] / mayor, 3),
            )
            for x in d["dias"]
        ]

    def _ver_productos(self, d: dict):
        self.franjas = mapa(d["categorias"])
        self.listas["categorias"] = ranking(d["categorias"])
        self._detenidos(d)
        self.tabla = [
            Fila(
                p["id"],
                "",
                [
                    texto(p["nombre"], ruta=f"/productos/{p['id']}" if self.es_admin else ""),
                    cantidad(p["cantidad"]),
                    monto(p["ventas"]),
                    monto(p["ganancia"]),
                    num(f"{round(100 * p['ganancia'] / p['ventas'])} %" if p["ventas"] else "", der=True),
                ],
            )
            for p in d["productos"]
        ]

    def _ver_bodega(self, d: dict):
        self.cifras = [
            Cifra("En bodega, al costo", pesos(d["al_costo"])),
            Cifra("Unidades", miles(d["unidades"])),
            Cifra("Productos activos", miles(d["productos"])),
            Cifra("Por reponer", miles(d["por_reponer"])),
            Cifra("Sin disponible", miles(d["agotados"])),
        ]
        self.listas["categorias"] = ranking(d["categorias"])
        self.listas["proveedores"] = ranking(d["proveedores"])
        mayor = max((abs(m["cantidad"]) for m in d["movimientos"]), default=0) or 1
        self.listas["movimientos"] = [
            Puesto(
                MOVIMIENTOS[m["tipo"]],
                miles(m["veces"]),
                miles(m["cantidad"]),
                round(100 * abs(m["cantidad"]) / mayor, 1),
            )
            for m in d["movimientos"]
        ]

    def _ver_despachos(self, d: dict):
        antes, ahora = d["entregas_antes"], d["entregas"]
        nota, tono = comparacion(100 * (ahora - antes) / antes if antes else None)
        puntos = None if d["a_tiempo"] is None or d["a_tiempo_antes"] is None else d["a_tiempo"] - d["a_tiempo_antes"]
        nota_tiempo, tono_tiempo = comparacion(puntos, puntos=True)
        estados = {e["estado"]: e["cantidad"] for e in d["estados"]}
        self.cifras = [
            Cifra("Entregas", miles(ahora), nota, tono),
            Cifra("A tiempo", "Sin entregas" if d["a_tiempo"] is None else f"{d['a_tiempo']} %", nota_tiempo, tono_tiempo),
            Cifra("No entregados", miles(estados.get("no_entregado", 0))),
        ]
        mayor = max(estados.values(), default=0) or 1
        self.listas["estados"] = [
            Puesto(nombre, "", miles(estados[k]), round(100 * estados[k] / mayor, 1))
            for k, (nombre, _) in DESPACHO.items()
            if k in estados
        ]
        self.listas["zonas"] = ranking(d["zonas"])
        self.tabla = [
            Fila(
                p["id"],
                "",
                [
                    texto(p["nombre"]),
                    cantidad(p["cantidad"]),
                    cantidad(p["a_tiempo"]),
                    num(f"{round(100 * p['a_tiempo'] / p['cantidad'])} %", der=True),
                ],
            )
            for p in d["repartidores"]
        ]

    def _ver_finanzas(self, d: dict):
        nota, tono = comparacion(d["cobrado_variacion"])
        cobrar, pagar = d["por_cobrar"], d["por_pagar"]
        self.cifras = [
            Cifra("Cobrado", pesos(d["cobrado"]), nota, tono),
            Cifra("Por cobrar", pesos(cobrar["total"]), plural(cobrar["pedidos"], "pedido")),
            Cifra("Vencido", pesos(cobrar["vencido"]), "De lo que falta por cobrar"),
            Cifra("Por pagar", pesos(pagar["total"]), plural(pagar["compras"], "compra")),
            Cifra("Vencido con proveedores", pesos(pagar["vencido"]), "De lo que falta por pagar"),
        ]
        self.listas["medios"] = ranking(d["medios"])
        self.tabla = [
            Fila(
                c["id"],
                "",
                [
                    texto(c["nombre"], ruta=f"/clientes/{c['id']}"),
                    cantidad(c["cantidad"]),
                    monto(c["vencida"]),
                    monto(c["deuda"]),
                ],
            )
            for c in d["deudores"]
        ]

    # ── Piezas comunes ─────────────────────────────────────────────────────

    def _cifras_de_venta(self, c: dict):
        v = c["variacion"]

        def cifra(etiqueta: str, clave: str, valor: str) -> Cifra:
            return Cifra(etiqueta, valor, *comparacion(v[clave], puntos=clave == "a_tiempo"))

        self.cifras = [
            cifra("Ventas", "ventas", pesos(c["ventas"])),
            cifra("Ganancia", "ganancia", pesos(c["ganancia"])),
            cifra("Pedidos", "pedidos", miles(c["pedidos"])),
            cifra("Venta promedio", "promedio", pesos(c["promedio"])),
            cifra("Entregas a tiempo", "a_tiempo", "Sin entregas" if c["a_tiempo"] is None else f"{c['a_tiempo']} %"),
        ]

    def _barras(self, meses: list[dict]):
        mayor = max((m["ventas"] for m in meses), default=0) or 1
        self.meses = []
        for m in meses:
            anio, mes = m["mes"].split("-")
            nombre = MESES[int(mes) - 1]
            self.meses.append(
                Barra(
                    nombre[:3].capitalize(),
                    pesos_corto(m["ventas"]),
                    f"{nombre.capitalize()} de {anio}: ventas {pesos(m['ventas'])}, "
                    f"costo {pesos(m['costo'])}, ganancia {pesos(m['ganancia'])}",
                    round(m["costo"] / mayor, 3),
                    round(max(0, m["ganancia"]) / mayor, 3),
                )
            )

    def _listas(self, d: dict):
        rutas = {"productos": "/productos/" if self.es_admin else "", "clientes": "/clientes/"}
        for k in LISTAS:
            if k in d:
                self.listas[k] = ranking(d[k], rutas.get(k, ""))

    def _detenidos(self, d: dict):
        self.detenido = pesos(d["dinero_detenido"])
        self.detenidos = [
            Fila(
                p["id"],
                "",
                [
                    texto(p["nombre"], ruta=f"/productos/{p['id']}" if self.es_admin else ""),
                    texto(p["categoria"]),
                    num(fecha(p["ultima"], "Nunca")),
                    cantidad(p["stock"]),
                    monto(p["detenido"]),
                ],
            )
            for p in d["sin_movimiento"]
        ]


# ── Bloques ────────────────────────────────────────────────────────────────

M = Metricas
SIN_DATOS = "Sin datos en este período."


def _cifras() -> rx.Component:
    return rx.el.dl(
        rx.foreach(
            M.cifras,
            lambda c: rx.el.div(
                rx.el.dt(c.etiqueta),
                rx.el.dd(c.valor),
                rx.cond(c.nota != "", rx.el.dd(c.nota, class_name=rx.Var.create("nota-cifra ") + c.tono)),
            ),
        ),
        class_name="cifras",
    )


def _barras(titulo: str, ruta: str = "") -> rx.Component:
    def barra(b) -> rx.Component:
        return rx.el.li(
            rx.el.span(b.valor, class_name="num"),
            rx.el.i(class_name="g", style={"--alto": b.ganancia}),
            rx.el.i(class_name="c", style={"--alto": b.costo}),
            rx.el.small(b.nombre),
            title=b.detalle,
            custom_attrs={"aria-label": b.detalle},
        )

    return caja(
        titulo,
        rx.el.ul(rx.foreach(M.meses, barra), class_name="barras"),
        rx.el.p(rx.el.i(class_name="g"), "Ganancia", rx.el.i(class_name="c"), "Costo", class_name="leyenda"),
        ruta=ruta,
    )


def _ranking(titulo: str, clave: str, cuanto: str, ruta: str = "", valor: str = "Ventas") -> rx.Component:
    def puesto(p) -> rx.Component:
        nombre = rx.cond(p.ruta != "", enlace(p.nombre, ruta=p.ruta, class_name="enlace"), p.nombre)
        return rx.el.tr(
            rx.el.td(
                nombre,
                style={"background": f"linear-gradient(90deg, var(--menta) {p.pct}%, transparent 0)"},
            ),
            rx.el.td(p.cantidad, class_name="num der") if cuanto else rx.fragment(),
            rx.el.td(p.valor, class_name="num der"),
        )

    return caja(
        titulo,
        rx.cond(
            M.listas[clave].length() > 0,
            rx.el.table(
                rx.el.thead(
                    rx.el.tr(
                        rx.el.th("Nombre", scope="col"),
                        rx.el.th(cuanto, scope="col", class_name="der") if cuanto else rx.fragment(),
                        rx.el.th(valor, scope="col", class_name="der"),
                    )
                ),
                rx.el.tbody(rx.foreach(M.listas[clave], puesto)),
                class_name="rk",
            ),
            rx.el.p(SIN_DATOS, class_name="vacio"),
        ),
        ruta=ruta,
    )


def _mapa(ruta: str = "") -> rx.Component:
    def area(a) -> rx.Component:
        return rx.el.span(
            rx.el.b(a.nombre),
            a.valor,
            style={"background": a.fondo, "color": a.tinta, "flexGrow": a.peso},
            title=rx.Var.create("") + a.nombre + ": " + a.valor,
        )

    return caja(
        "Ventas por categoría",
        rx.cond(
            M.franjas.length() > 0,
            rx.el.div(
                rx.foreach(
                    M.franjas, lambda f: rx.el.div(rx.foreach(f.areas, area), style={"flexGrow": f.peso})
                ),
                class_name="mapa",
            ),
            rx.el.p(SIN_DATOS, class_name="vacio"),
        ),
        ruta=ruta,
    )


def _zonas(ruta: str = "") -> rx.Component:
    return caja(
        "Ventas por zona",
        rx.cond(
            M.listas["zonas"].length() > 0,
            rx.el.ul(
                rx.foreach(
                    M.listas["zonas"],
                    lambda z: rx.el.li(
                        rx.el.span(z.nombre),
                        rx.el.span(rx.el.i(style={"width": f"{z.pct}%"})),
                        rx.el.span(z.valor, class_name="num der"),
                    ),
                ),
                class_name="zonas",
            ),
            rx.el.p(SIN_DATOS, class_name="vacio"),
        ),
        ruta=ruta,
    )


def _detenidos(ruta: str = "") -> rx.Component:
    return caja(
        "Productos sin ventas en 60 días",
        rx.cond(
            M.detenidos.length() > 0,
            rx.fragment(
                tabla_simple(("Producto", "Categoría", "Última venta", "En bodega", "Dinero detenido"), M.detenidos, (3, 4)),
                rx.el.p("Dinero detenido en total: ", rx.el.b(M.detenido, class_name="num"), class_name="pie"),
            ),
            rx.el.p("Todo lo que hay en bodega se vendió hace poco.", class_name="vacio"),
        ),
        ruta=ruta,
        clase="con-tabla",
    )


def _tabla(titulo: str, columnas: tuple[str, ...]) -> rx.Component:
    return caja(
        titulo,
        rx.cond(
            M.tabla.length() > 0,
            tabla_simple(columnas, M.tabla, tuple(range(1, len(columnas)))),
            rx.el.p(SIN_DATOS, class_name="vacio"),
        ),
        clase="con-tabla",
    )


def _fecha(nombre: str, valor, cambio) -> rx.Component:
    return rx.el.input(
        type="date",
        value=valor,
        on_change=cambio,
        class_name="boton claro",
        custom_attrs={"aria-label": nombre},
    )


def _pagina(titulo: str, *bloques) -> rx.Component:
    return rx.fragment(
        cabeza(
            titulo,
            M.rango,
            rx.cond(
                M.periodo == "otro",
                rx.fragment(_fecha("Desde", M.desde, M.elegir_desde), _fecha("Hasta", M.hasta, M.elegir_hasta)),
            ),
            rx.el.select(
                *[rx.el.option(t, value=v) for v, t in PERIODOS],
                value=M.periodo,
                on_change=M.elegir_periodo,
                class_name="boton claro",
                custom_attrs={"aria-label": "Período"},
            ),
        ),
        rx.cond(M.error != "", rx.el.p(M.error, class_name="error", role="alert")),
        rx.cond(M.listo, rx.fragment(*bloques), rx.cond(M.error == "", cargando())),
    )


def _grupo(clase: str, *bloques) -> rx.Component:
    return rx.el.div(*bloques, class_name=clase)


def _metricas(ruta: str, nombre: str, cual: str):
    return pagina(ruta, f"Métricas, {nombre.lower()}", "Métricas", nombre, [Metricas.abrir(cual)])


@_metricas("/metricas", "Dashboard", "resumen")
def dashboard() -> rx.Component:
    return _pagina(
        "Dashboard",
        _cifras(),
        _grupo("g2", _barras("Ventas de los últimos seis meses", "/metricas/ventas"), _mapa("/metricas/productos")),
        _grupo(
            "g3",
            _ranking("Productos más vendidos", "productos", "Unidades", "/metricas/productos"),
            _ranking("Mejores clientes", "clientes", "Pedidos", "/metricas/ventas"),
            _ranking("Vendedores", "vendedores", "Pedidos", "/metricas/ventas"),
        ),
        _grupo("g2", _zonas("/metricas/despachos"), _detenidos("/metricas/productos")),
    )


@_metricas("/metricas/ventas", "Ventas", "ventas")
def ventas() -> rx.Component:
    return _pagina(
        "Ventas",
        _cifras(),
        _barras("Ventas de los últimos doce meses"),
        caja(
            "Ventas por día",
            rx.cond(
                M.dias.length() > 0,
                rx.el.ul(
                    rx.foreach(
                        M.dias,
                        lambda b: rx.el.li(
                            rx.el.i(class_name="g", style={"--alto": b.ganancia}),
                            title=b.detalle,
                            custom_attrs={"aria-label": b.detalle},
                        ),
                    ),
                    class_name="barras finas",
                ),
                rx.el.p(SIN_DATOS, class_name="vacio"),
            ),
        ),
        _grupo(
            "g3",
            _ranking("Mejores clientes", "clientes", "Pedidos"),
            _ranking("Vendedores", "vendedores", "Pedidos"),
            _ranking("Cómo se entrega", "entrega", "Pedidos"),
        ),
    )


@_metricas("/metricas/productos", "Productos", "productos")
def productos() -> rx.Component:
    return _pagina(
        "Productos",
        _grupo("g2", _mapa(), _ranking("Categorías", "categorias", "Unidades")),
        _tabla("Más vendidos", ("Producto", "Unidades", "Ventas", "Ganancia", "Margen")),
        _detenidos(),
    )


@_metricas("/metricas/bodega", "Bodega", "bodega")
def bodega() -> rx.Component:
    return _pagina(
        "Bodega",
        _cifras(),
        _grupo(
            "g3",
            _ranking("Valor en bodega por categoría", "categorias", "Unidades", valor="Al costo"),
            _ranking("Recibido por proveedor", "proveedores", "Unidades", valor="Al costo"),
            _ranking("Movimientos del período", "movimientos", "Veces", rx.cond(M.es_admin, "/productos/inventario", ""), valor="Unidades"),
        ),
    )


@_metricas("/metricas/despachos", "Despachos", "despachos")
def despachos() -> rx.Component:
    return _pagina(
        "Despachos",
        _cifras(),
        _grupo("g2", _ranking("Estado de los despachos", "estados", "", valor="Cantidad"), _zonas()),
        _tabla("Por repartidor", ("Repartidor", "Entregas", "A tiempo", "Cumplimiento")),
    )


@_metricas("/metricas/finanzas", "Finanzas", "finanzas")
def finanzas() -> rx.Component:
    return _pagina(
        "Finanzas",
        _cifras(),
        _grupo("g2", _ranking("Cómo pagaron", "medios", "Pagos", valor="Monto"),
               _tabla("Quién debe más", ("Cliente", "Pedidos", "Vencido", "Deuda"))),
    )
