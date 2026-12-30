"""Pago en línea: la página que abre el cliente, sin cuenta, y su vuelta desde Webpay."""
import asyncio
import html
import json
from dataclasses import dataclass
from urllib.parse import urlencode

import httpx
import reflex as rx
from starlette.requests import Request
from starlette.responses import HTMLResponse, RedirectResponse, Response

from ..components.piezas import boton, caja, cargando, datos
from ..config.estados import UNIDAD
from ..config.settings import API_BASE_URL
from ..states.sesion import SIN_CONEXION, Sesion, leer_errores
from ..utils.formato import miles, pesos
from ..utils.vista import Dato

# Si algo se cortó, la API le vuelve a preguntar a Transbank antes de contestar.
ESPERA = 60.0

# Estado del intento → título, explicación y si salió bien.
INTENTOS = {
    "aprobada": ("Pago recibido", "Guarda estos datos como comprobante.", True),
    "reembolsando": ("Pago recibido", "Se está reembolsando a tu tarjeta.", True),
    "reembolsada": ("Pago reembolsado", "El monto se devolvió a tu tarjeta.", True),
    "rechazada": ("El pago fue rechazado", "No se te cobró. Puedes intentarlo otra vez o usar otra tarjeta.", False),
    "anulada": ("Anulaste el pago", "No se te cobró.", False),
    "vencida": ("Se acabó el tiempo para pagar", "No se te cobró. Puedes intentarlo otra vez.", False),
    "descartada": (
        "El pago no se completó",
        "El pedido cambió o no pudimos confirmarlo a tiempo, así que no se te cobró. "
        "Si tu banco muestra un cargo, se anula solo.",
        False,
    ),
}


@dataclass
class Linea:
    producto: str = ""
    cantidad: str = ""
    subtotal: str = ""


class Pagar(Sesion):
    """No usa la sesión de Nexo, ni la exige: solo el código del enlace."""

    listo: bool = False
    error: str = ""
    sin_registro: bool = False
    pedido: int = 0
    estado: str = ""
    prueba: bool = False
    total: str = ""
    saldo: str = ""
    lineas: list[Linea] = []

    titulo_intento: str = ""
    texto_intento: str = ""
    salio_bien: bool = False
    comprobante: list[Dato] = []

    yendo: bool = False
    aviso: str = ""

    def _codigo(self) -> str:
        return self.router.url.path.rstrip("/").split("/")[-1]

    @rx.event
    async def cargar(self):
        self.listo, self.yendo = False, False
        self.error = self.aviso = ""
        self.sin_registro = self._codigo() == "sin-registro"
        yield
        if self.sin_registro:
            self.listo = True
            return
        await self._traer()
        self.listo = True
        if self.estado == "comprobando" and not self.error:
            yield Pagar.esperar

    async def _traer(self):
        orden = self.router.url.query_parameters.get("orden", "")
        try:
            r = await self._enviar("GET", f"/pagar/{self._codigo()}/", {"orden": orden}, espera=ESPERA)
        except httpx.RequestError:
            self.error = SIN_CONEXION
            return
        if r.status_code != 200:
            self.error = (
                "Este enlace de pago no existe o ya no sirve."
                if r.status_code == 404
                else leer_errores(r.json()).get("detail", SIN_CONEXION)
            )
            return
        d = r.json()
        self.error = ""
        self.pedido, self.estado = d["pedido"], d["estado"]
        self.prueba = d["ambiente"] == "integracion"
        self.total, self.saldo = pesos(d["total"]), pesos(d["saldo"])
        self.lineas = [
            Linea(x["producto"], f"Cantidad: {miles(x['cantidad'])} ({UNIDAD[x['unidad']].lower()})", pesos(x["subtotal"]))
            for x in d["lineas"]
        ]
        self._armar_intento(d["intento"])

    def _armar_intento(self, i: dict | None):
        self.titulo_intento, self.texto_intento, self.salio_bien = INTENTOS.get(i["estado"] if i else "", ("", "", False))
        self.comprobante = []
        if i and self.salio_bien:
            self.comprobante = [
                Dato("Monto", pesos(i["monto"])),
                Dato("Fecha", i["fecha"] or ""),
                Dato("Tarjeta", f"Terminada en {i['tarjeta']}"),
                Dato("Tipo de pago", i["tipo"] or ""),
                Dato("Cuotas", str(i["cuotas"]) if i["cuotas"] else "Sin cuotas"),
                Dato("Código de autorización", i["autorizacion"] or ""),
                Dato("Orden de compra", i["orden"]),
            ]

    @rx.event(background=True)
    async def esperar(self):
        """Vuelve a mirar mientras Nexo comprueba el pago. Se rinde a los tres minutos."""
        for _ in range(18):
            await asyncio.sleep(10)
            async with self:
                if self.estado != "comprobando" or self._codigo() == "sin-registro":
                    return
                await self._traer()

    @rx.event
    async def pagar(self):
        self.yendo, self.aviso = True, ""
        yield
        try:
            r = await self._enviar("POST", f"/pagar/{self._codigo()}/iniciar/", espera=ESPERA)
        except httpx.RequestError:
            self.yendo, self.aviso = False, SIN_CONEXION
            return
        if r.status_code != 200:
            self.yendo = False
            await self._traer()
            self.aviso = leer_errores(r.json()).get("detail", "No se pudo abrir Webpay.")
            return
        # Transbank pide llegar a su formulario con un POST.
        yield rx.call_script(
            "(d => { const f = document.createElement('form'); f.method = 'post'; f.action = d.url;"
            " const i = document.createElement('input'); i.type = 'hidden'; i.name = 'token_ws'; i.value = d.token;"
            f" f.append(i); document.body.append(f); f.submit(); }})({json.dumps(r.json())})"
        )


# ── Vuelta desde Webpay ────────────────────────────────────────────────────


def _ip(request: Request) -> str:
    """La del visitante, con la misma regla que usa Reflex para `client_ip`."""
    reenviada = request.headers.get("x-forwarded-for", "").partition(",")[0].strip()
    return reenviada or (request.client.host if request.client else "")


async def volver(request: Request) -> Response:
    """
    Recibe al cliente desde Transbank, por GET o por POST, y le pasa a la API lo
    que trajo: ella confirma el pago y dice qué página mostrar. Repetirla no cobra
    dos veces.
    """
    llego = dict(request.query_params)
    if request.method == "POST":
        async with request.form(max_files=0, max_fields=20) as formulario:
            llego |= {k: v for k, v in formulario.items() if isinstance(v, str)}
    cuerpo = {k: llego[k] for k in ("token_ws", "TBK_TOKEN", "TBK_ORDEN_COMPRA") if llego.get(k)}
    try:
        r = await Sesion._cliente().post(
            f"{API_BASE_URL}/pagar/retorno/",
            json=cuerpo,
            headers={"X-Forwarded-For": _ip(request)},
            timeout=httpx.Timeout(ESPERA, connect=5.0),
        )
        if r.status_code == 200:
            # 303: el navegador sigue con un GET, y recargar no repite el POST.
            return RedirectResponse(r.json()["destino"], status_code=303)
        if r.status_code in (400, 404):
            return RedirectResponse("/pagar/sin-registro", status_code=303)
        print(f"Vuelta de Webpay: la API respondió {r.status_code}")
    except httpx.RequestError as error:
        print(f"Vuelta de Webpay: {error!r}")
    return HTMLResponse(_REINTENTAR.replace("DESTINO", html.escape(f"/pagar/retorno?{urlencode(cuerpo)}")), 503)


# Sin Reflex ni la API: es lo que se ve cuando la API no contesta.
_REINTENTAR = """<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Comprobar el pago | Nexo</title><link rel="stylesheet" href="/estilos.css"></head><body style="font-family: var(--fuente-texto)">
<main class="entrada"><h1 class="titulo">Todavía no pudimos comprobar tu pago</h1>
<p class="bajada">No pagues de nuevo. Espera un momento y vuelve a comprobarlo.</p>
<a class="boton" style="text-decoration: none" href="DESTINO">Comprobar mi pago</a></main></body></html>"""


# ── Página ─────────────────────────────────────────────────────────────────


def _aviso_de_prueba() -> rx.Component:
    return rx.el.div(
        rx.el.p(rx.el.b("Es una prueba: no se cobra dinero real."), " No uses una tarjeta de verdad."),
        rx.el.p(
            "Tarjeta de prueba: VISA 4051 8856 0044 6623, CVV 123 y cualquier vencimiento futuro. "
            "Después, RUT 11.111.111-1 y clave 123.",
        ),
        class_name="aviso-prueba",
        role="note",
    )


def _resultado() -> rx.Component:
    P = Pagar
    return rx.cond(
        P.titulo_intento != "",
        rx.el.section(
            rx.el.h2(P.titulo_intento),
            rx.el.p(P.texto_intento),
            rx.cond(P.comprobante.length() > 0, datos(P.comprobante)),
            class_name=rx.cond(P.salio_bien, "caja resultado bien", "caja resultado"),
            role="status",
        ),
    )


def _pedido() -> rx.Component:
    P = Pagar
    return rx.fragment(
        rx.el.h1(rx.Var.create("Pedido ") + P.pedido.to_string(), class_name="titulo"),
        rx.cond(P.prueba, _aviso_de_prueba()),
        _resultado(),
        caja(
            "Detalle",
            rx.el.dl(
                rx.foreach(
                    P.lineas,
                    lambda x: rx.el.div(
                        rx.el.dt(x.producto, rx.el.small(x.cantidad)), rx.el.dd(x.subtotal, class_name="num")
                    ),
                ),
                rx.el.div(rx.el.dt("Total"), rx.el.dd(P.total, class_name="num")),
                rx.el.div(rx.el.dt(rx.el.b("Falta pagar")), rx.el.dd(rx.el.b(P.saldo, class_name="num"))),
                class_name="datos detalle-pago",
            ),
        ),
        rx.cond(P.aviso != "", rx.el.p(P.aviso, class_name="error", role="alert")),
        rx.match(
            P.estado,
            (
                "por_pagar",
                boton(
                    rx.cond(P.yendo, "Abriendo Webpay…", "Pagar con Webpay"),
                    on_click=P.pagar,
                    disabled=P.yendo,
                ),
            ),
            (
                "comprobando",
                rx.el.p(
                    "Estamos comprobando un pago con Webpay. No pagues de nuevo: esta página se actualiza sola.",
                    class_name="nota",
                    role="status",
                ),
            ),
            ("pagado", rx.cond(P.titulo_intento == "", rx.el.p("Este pedido ya está pagado.", class_name="nota"))),
            rx.el.p("Este pedido ya no está vigente: no hay nada que pagar.", class_name="nota"),
        ),
    )


@rx.page(
    route="/pagar/[codigo]",
    title="Pagar un pedido | Nexo",
    on_load=Pagar.cargar,
    meta=[{"name": "robots", "content": "noindex"}],
)
def pagar() -> rx.Component:
    P = Pagar
    return rx.el.main(
        rx.el.p("nexo", class_name="marca-pago"),
        rx.cond(
            ~P.listo,
            cargando(),
            rx.cond(
                P.sin_registro,
                rx.fragment(
                    rx.el.h1("Ya no tenemos este pago", class_name="titulo"),
                    rx.el.p(
                        "Un pago que Nexo no alcanza a confirmar no se cobra. Pasa, por ejemplo, cuando la demo "
                        "vuelve a su estado original mientras alguien paga. Pide un enlace nuevo.",
                        class_name="bajada",
                    ),
                ),
                rx.cond(
                    P.error != "",
                    rx.fragment(
                        rx.el.h1(P.error, class_name="titulo"),
                        rx.el.p("Si crees que es un error, pide el enlace otra vez.", class_name="bajada"),
                        boton("Reintentar", claro=True, on_click=P.cargar),
                    ),
                    _pedido(),
                ),
            ),
        ),
        class_name="entrada pago",
    )
