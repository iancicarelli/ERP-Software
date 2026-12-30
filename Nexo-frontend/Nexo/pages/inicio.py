"""La mesa de trabajo: qué falta hoy, según el rol."""
from datetime import datetime
from urllib.parse import quote

import reflex as rx

from ..components.navegacion import enlace
from ..components.pagina import pagina
from ..components.piezas import boton_enlace, cabeza, caja, cargando, renglones
from ..config.estados import COMPRA, DESPACHO
from ..states.sesion import Sesion
from ..utils.formato import ZONA, cuando, fecha, miles, pesos, plural
from ..utils.vista import Item

ETAPAS = {
    "comprar": ("Comprar", "por enviar", "/compras?estado=borrador", "lila"),
    "recibir": ("Recibir", "en camino", "/compras?por_recibir=true", "cielo"),
    "vender": ("Vender", "por confirmar", "/pedidos?estado=borrador", "menta"),
    "despachar": ("Despachar", "para hoy", "/despachos", "arena"),
    "cobrar": ("Cobrar", "sin pagar", "/pedidos?pago=impago", "rosa"),
}


def saludo(nombre: str) -> str:
    hora = datetime.now(ZONA).hour
    momento = "Buenos días" if 5 <= hora < 12 else "Buenas tardes" if 12 <= hora < 20 else "Buenas noches"
    return f"{momento}, {nombre.split()[0]}" if nombre else momento


class Inicio(Sesion):
    listo: bool = False
    error: str = ""
    titulo: str = ""
    bajada: str = ""
    # Qué bloques trae la API para este rol.
    bloques: list[str] = []
    ciclo: list[Item] = []
    despachar: list[Item] = []
    preparar: list[Item] = []
    recibir: list[Item] = []
    por_cobrar: list[Item] = []
    por_pagar: list[Item] = []
    sin_cliente: list[Item] = []
    por_reponer: list[Item] = []
    actividad: list[Item] = []

    @rx.event
    async def cargar(self):
        r = await self._pedir("GET", "/inicio/")
        if r.salida:
            return r.salida
        self.error = "" if r.ok else r.mensaje
        if not r.ok:
            return None
        d = r.datos
        self.bloques = [k for k in d if k not in ("nombre", "fecha", "ciclo")]
        self.titulo = saludo(d["nombre"])
        self.bajada = self._resumen(d)
        self.ciclo = [
            Item(ETAPAS[e][0], f"{miles(x['pendientes'])} {ETAPAS[e][1]}", ETAPAS[e][2], tono=ETAPAS[e][3])
            for x in d["ciclo"]
            for e in [x["etapa"]]
        ]
        self.despachar = [self._despacho(x) for x in d.get("despachar", [])]
        self.preparar = [
            Item(
                x["cliente"],
                f"Pedido {x['id']}, {plural(x['unidades'], 'unidad', 'unidades')}",
                f"/pedidos/{x['id']}",
                chip="Atrasado" if x["atrasado"] else "Por preparar",
                tono="rosa" if x["atrasado"] else "arena",
                nota=cuando(x["fecha"]) or fecha(x["fecha"]),
            )
            for x in d.get("preparar", [])
        ]
        self.recibir = [
            Item(
                x["proveedor"],
                f"Compra {x['id']}, faltan {plural(x['faltan'], 'unidad', 'unidades')}",
                f"/compras/{x['id']}",
                chip="Atrasada" if x["atrasado"] else COMPRA[x["estado"]][0],
                tono="rosa" if x["atrasado"] else COMPRA[x["estado"]][1],
                nota=cuando(x["fecha"]) or fecha(x["fecha"]),
            )
            for x in d.get("recibir", [])
        ]
        self.por_cobrar = [
            Item(
                x["cliente"],
                f"Pedido {x['id']}" + (f", abonó {pesos(x['abonado'])}" if x["abonado"] else ""),
                f"/pedidos/{x['id']}",
                dato=pesos(x["saldo"]),
                nota=f"{'Venció' if x['vencido'] else 'Vence'} {fecha(x['vence'])}",
            )
            for x in d.get("por_cobrar", [])
        ]
        self.por_pagar = [
            Item(
                x["proveedor"],
                f"Compra {x['id']}",
                f"/compras/{x['id']}",
                dato=pesos(x["saldo"]),
                nota=f"{'Venció' if x['vencido'] else 'Vence'} {fecha(x['vence'])}",
            )
            for x in d.get("por_pagar", [])
        ]
        self.sin_cliente = [
            Item(
                x["nombre"],
                x["folio"],
                f"/finanzas/{x['tipo']}?search={quote(x['folio'], safe='')}",
                dato=pesos(x["monto"]),
                nota=fecha(x["fecha"]),
            )
            for x in d.get("sin_cliente", [])
        ]
        self.por_reponer = [
            Item(
                x["nombre"],
                f"{'Quedan' if x['stock'] != 1 else 'Queda'} {miles(x['stock'])}, mínimo {miles(x['minimo'])}",
                f"/productos/{x['id']}",
                dato=f"+{miles(x['por_llegar'])}" if x["por_llegar"] else "",
                nota="Por llegar" if x["por_llegar"] else "Sin compra enviada",
            )
            for x in d.get("por_reponer", [])
        ]
        self.actividad = [
            Item(f"{x['quien']} {x['texto']}", x["fecha"], x["ruta"] or "") for x in d.get("actividad", [])
        ]
        self.listo = True
        return None

    def _despacho(self, x: dict) -> Item:
        nombre, tono = DESPACHO[x["estado"]]
        lugar = x["direccion"] if self.reparte else x["repartidor"]
        return Item(
            x["cliente"],
            ", ".join(filter(None, (x["guia"], x["comuna"], lugar))),
            f"/despachos/{x['id']}",
            chip="Atrasado" if x["atrasado"] else nombre,
            tono="rosa" if x["atrasado"] else tono,
            nota=fecha(x["fecha"]) if x["atrasado"] else x["hora"] or "",
        )

    @staticmethod
    def _resumen(d: dict) -> str:
        """Lo más urgente en una frase."""
        # Cada bloque trae los primeros: el número exacto no se conoce.
        atrasados = any(x["atrasado"] for x in d.get("despachar", []))
        tarde = any(x["atrasado"] for x in d.get("recibir", []))
        llegan = any(cuando(x["fecha"]) == "Hoy" for x in d.get("recibir", []))
        sueltos = bool(d.get("sin_cliente"))
        frases = [
            frase
            for si, frase in (
                (atrasados, "despachos atrasados"),
                (tarde, "compras que debían haber llegado"),
                (llegan, "compras que llegan hoy"),
                (sueltos, "cobros sin cliente"),
            )
            if si
        ][:2]
        return f"Hay {' y '.join(frases)}." if frases else "No hay nada atrasado."


def _etapa(i: rx.Var[Item]) -> rx.Component:
    return enlace(
        rx.el.b(i.titulo),
        rx.el.span(i.detalle),
        ruta=i.ruta,
        style={"background": rx.Var.create("var(--") + i.tono + ")"},
    )


@pagina("/", "Inicio", "Inicio", cargar=[Inicio.cargar])
def inicio() -> rx.Component:
    S = Inicio

    def bloque(clave: str, titulo: str, ruta: str, vacio: str, ver: str = "Ver todo") -> rx.Component:
        return rx.cond(
            S.bloques.contains(clave),
            caja(titulo, renglones(getattr(S, clave), vacio), ruta=ruta, ver=ver),
        )

    return rx.cond(
        S.listo,
        rx.fragment(
            cabeza(
                S.titulo,
                S.bajada,
                rx.cond(S.vende, boton_enlace("Nuevo pedido", "/pedidos/nuevo")),
                rx.cond(S.en_bodega, boton_enlace("Nueva compra", "/compras/nueva", claro=True)),
                rx.cond(S.en_finanzas, boton_enlace("Registrar pago", "/finanzas/pagos?registrar=si", claro=True)),
            ),
            rx.cond(
                S.reparte,
                rx.el.div(
                    bloque("despachar", "Tu ruta de hoy", "/despachos", "No tienes entregas para hoy.", "Abrir la ruta"),
                ),
                rx.fragment(
                    rx.el.nav(rx.foreach(S.ciclo, _etapa), class_name="ciclo", aria_label="Etapas"),
                    rx.el.h2("Pendiente hoy", class_name="seccion"),
                    rx.el.div(
                        bloque("despachar", "Despachar", "/despachos", "Nada por despachar."),
                        bloque("preparar", "Preparar", "/pedidos/por-preparar", "Nada por preparar."),
                        bloque("recibir", "Recibir", "/compras?por_recibir=true", "Ninguna compra en camino."),
                        bloque("por_cobrar", "Por cobrar", "/pedidos?pago=impago", "Nadie debe."),
                        bloque("por_pagar", "Por pagar", "/compras?por_pagar=true", "No se debe a ningún proveedor."),
                        bloque(
                            "sin_cliente",
                            "Cobros sin cliente",
                            "/finanzas/transferencias?estado=sin_cliente",
                            "Todo está identificado.",
                        ),
                        bloque("por_reponer", "Por reponer", "/productos?stock=reponer", "Ningún producto bajo su mínimo."),
                        class_name="bloques",
                    ),
                    rx.cond(
                        S.bloques.contains("actividad"),
                        caja(
                            "Actividad reciente",
                            rx.cond(
                                S.actividad.length() == 0,
                                rx.el.p("Todavía no hay actividad.", class_name="vacio"),
                            ),
                            rx.el.ul(
                                rx.foreach(
                                    S.actividad,
                                    lambda a: rx.el.li(
                                        rx.cond(
                                            a.ruta != "",
                                            enlace(a.titulo, ruta=a.ruta, class_name="enlace"),
                                            a.titulo,
                                        ),
                                        rx.el.small(a.detalle),
                                    ),
                                ),
                                class_name="act",
                            ),
                        ),
                    ),
                ),
            ),
        ),
        rx.cond(S.error != "", rx.el.p(S.error, class_name="vacio"), cargando()),
    )
