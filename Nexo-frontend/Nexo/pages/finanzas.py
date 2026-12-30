"""Pagos, transferencias, pago a proveedores e importación de cartolas."""
import csv
import io
from dataclasses import dataclass
from datetime import datetime
from typing import Any, ClassVar

import reflex as rx

from ..components.formulario import dialogo
from ..components.listado import listado
from ..components.pagina import pagina
from ..components.piezas import boton, cabeza, confirmar, datos
from ..config.estados import COBRO, MEDIOS, opciones
from ..states.formulario import Campo, Formulario, leer_entero
from ..states.listado import Accion, Columna, Filtro, Listado
from ..states.sesion import Sesion
from ..utils.formato import fecha, hoy, miles, pesos, plural
from ..utils.vista import Celda, Dato, Opcion, estado, monto, num, texto

MEDIOS_ELEGIBLES = tuple((m, m) for m in MEDIOS)


def celda_de_quien(d: dict, nombre: str = "") -> Celda:
    if d["cliente"]:
        return texto(d["cliente_str"], d["cliente_rut"], f"/clientes/{d['cliente']}")
    return texto(nombre or "Sin identificar", d["cliente_rut"] or d.get("rut"))


def celda_de_pedido(d: dict) -> Celda:
    if not d["pedido"]:
        return texto("Por asignar" if d["estado"] != "rechazada" else "")
    return num(d["pedido"], ruta=f"/pedidos/{d['pedido']}")


class Pagos(Listado, Sesion):
    RUTA: ClassVar = "/pagos/"
    COLUMNAS: ClassVar = (
        Columna("folio", "Folio"),
        Columna("fecha", "Fecha"),
        Columna("de", "De"),
        Columna("medio", "Medio"),
        Columna("referencia", "Referencia"),
        Columna("pedido", "Pedido"),
        Columna("monto", "Monto", der=True),
        Columna("saldo", "Saldo del pedido", der=True),
        Columna("registro", "Registró"),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (
        Filtro("estado", "Estado", tuple((k, v) for k, v in opciones(COBRO) if k != "rechazada")),
        Filtro("medio", "Medio", (*MEDIOS_ELEGIBLES, ("Webpay", "Webpay"))),
        Filtro("fecha", "Fecha", fechas=True),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return {
            "folio": num(d["folio"], d["tipo"]),
            "fecha": num(fecha(d["fecha"])),
            "de": celda_de_quien(d),
            "medio": texto(d["medio"] or "Sin dato"),
            "referencia": num(d["referencia"]) if d["referencia"] else texto(""),
            "pedido": celda_de_pedido(d),
            "monto": monto(d["monto"]),
            "saldo": monto(d["saldo"]),
            "registro": texto(d["registro"]),
            "estado": estado(COBRO, d["estado"]),
        }

    def _pie(self, totales: dict) -> tuple[str, str]:
        return "Total", pesos(totales.get("total", 0))


class Transferencias(Listado, Sesion):
    RUTA: ClassVar = "/transferencias/"
    COLUMNAS: ClassVar = (
        Columna("codigo", "Código"),
        Columna("fecha", "Fecha"),
        Columna("de", "De"),
        Columna("banco", "Banco"),
        Columna("cuenta", "Cuenta de destino"),
        Columna("pedido", "Pedido"),
        Columna("monto", "Monto", der=True),
        Columna("saldo", "Saldo del pedido", der=True),
        Columna("voucher", "Comprobante"),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (
        Filtro("estado", "Estado", tuple((k, v) for k, v in opciones(COBRO) if k != "rechazada")),
        Filtro("fecha", "Fecha", fechas=True),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return {
            "codigo": num(d["codigo"]),
            "fecha": num(fecha(d["fecha"])),
            "de": celda_de_quien(d, d["nombre"]),
            "banco": texto(d["banco"], "" if d["estado_banco"] == "Ok" else d["estado_banco"]),
            "cuenta": num(d["cuenta_destino"]) if d["cuenta_destino"] else texto(""),
            "pedido": celda_de_pedido(d),
            "monto": monto(d["monto"]),
            "saldo": monto(d["saldo"]),
            "voucher": num(d["voucher"]) if d["voucher"] else texto(""),
            "estado": estado(COBRO, d["estado"]),
        }

    def _pie(self, totales: dict) -> tuple[str, str]:
        return "Total", pesos(totales.get("total", 0))


class PagosProveedores(Listado, Sesion):
    RUTA: ClassVar = "/pagos-proveedores/"
    COLUMNAS: ClassVar = (
        Columna("numero", "Pago"),
        Columna("proveedor", "Proveedor"),
        Columna("compra", "Compra"),
        Columna("medio", "Medio"),
        Columna("referencia", "Referencia"),
        Columna("monto", "Monto", der=True),
        Columna("saldo", "Saldo de la compra", der=True),
        Columna("usuario", "Registró"),
    )
    FILTROS: ClassVar = (
        Filtro("proveedor", "Proveedor", fuente=("/proveedores/", "nombre", "nombre")),
        Filtro("medio", "Medio", MEDIOS_ELEGIBLES),
        Filtro("fecha", "Fecha", fechas=True),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return {
            "numero": num(d["id"], fecha(d["fecha"])),
            "proveedor": texto(d["proveedor_str"], d["proveedor_rut"]),
            "compra": num(d["compra"], ruta=f"/compras/{d['compra']}"),
            "medio": texto(d["medio"]),
            "referencia": num(d["referencia"]) if d["referencia"] else texto(""),
            "monto": monto(d["monto"]),
            "saldo": monto(d["saldo"]),
            "usuario": texto(d["usuario"]),
        }

    def _pie(self, totales: dict) -> tuple[str, str]:
        return "Total", pesos(totales.get("total", 0))


# ── Registrar ──────────────────────────────────────────────────────────────


class FormPago(Formulario, Sesion):
    """Un pago de un cliente. El pedido se busca por número, cliente o RUT."""

    RUTA: ClassVar = "/pagos/"
    TITULOS: ClassVar = ("Registrar pago", "")
    GUARDADO: ClassVar = "Pago registrado."
    CAMPOS: ClassVar = (
        Campo("pedido", "Pedido", "buscar", True, ayuda="Número, cliente o RUT", ancho=True),
        Campo("monto", "Monto", "numero", True),
        Campo("medio", "Medio", "lista", True, MEDIOS_ELEGIBLES),
        Campo("fecha", "Fecha", "fecha", True),
        Campo("referencia", "Referencia", ayuda="Número de operación o documento."),
    )

    async def _buscar(self, clave: str, texto: str) -> list[Opcion]:
        r = await self._pedir("GET", "/pedidos/", {"search": texto, "pago": "impago", "page_size": 8})
        return [self._opcion(p) for p in r.datos["results"]] if r.ok else []

    @staticmethod
    def _opcion(p: dict) -> Opcion:
        return Opcion(str(p["id"]), f"Pedido {p['id']}, {p['cliente_str']}", f"Falta {pesos(p['saldo'])}")

    async def _al_elegir(self, clave: str, valor: str):
        r = await self._pedir("GET", f"/pedidos/{valor}/")
        if r.ok:
            self.valores["monto"] = str(r.datos["saldo"])
        return r.salida

    @rx.event
    async def nuevo(self):
        return await self._abrir({"fecha": hoy().isoformat()})

    @rx.event
    async def al_llegar(self):
        """`?registrar=si`: el acceso rápido del Inicio abre el formulario."""
        if self.router.url.query_parameters.get("registrar"):
            return await self._abrir({"fecha": hoy().isoformat()})

    @rx.event
    async def para_pedido(self, pedido: int):
        r = await self._pedir("GET", f"/pedidos/{pedido}/")
        if not r.ok:
            return r.salida or rx.toast.error(r.mensaje)
        salida = await self._abrir({"fecha": hoy().isoformat(), "monto": r.datos["saldo"]})
        self.elegidos["pedido"] = self._opcion(r.datos)
        return salida


class FormPagoProveedor(Formulario, Sesion):
    RUTA: ClassVar = "/pagos-proveedores/"
    TITULOS: ClassVar = ("Pagar a un proveedor", "")
    GUARDADO: ClassVar = "Pago al proveedor registrado."
    CAMPOS: ClassVar = (
        Campo("compra", "Compra", "buscar", True, ayuda="Número o proveedor", ancho=True),
        *FormPago.CAMPOS[1:],
    )

    async def _buscar(self, clave: str, texto: str) -> list[Opcion]:
        r = await self._pedir("GET", "/compras/", {"search": texto, "por_pagar": "true", "page_size": 8})
        return [self._opcion(c) for c in r.datos["results"]] if r.ok else []

    @staticmethod
    def _opcion(c: dict) -> Opcion:
        return Opcion(str(c["id"]), f"Compra {c['id']}, {c['proveedor_str']}", f"Falta {pesos(c['saldo'])}")

    async def _al_elegir(self, clave: str, valor: str):
        r = await self._pedir("GET", f"/compras/{valor}/")
        if r.ok:
            self.valores["monto"] = str(r.datos["saldo"])
        return r.salida

    @rx.event
    async def nuevo(self):
        return await self._abrir({"fecha": hoy().isoformat()})

    @rx.event
    async def para_compra(self, compra: int):
        r = await self._pedir("GET", f"/compras/{compra}/")
        if not r.ok:
            return r.salida or rx.toast.error(r.mensaje)
        salida = await self._abrir({"fecha": hoy().isoformat(), "monto": r.datos["saldo"]})
        self.elegidos["compra"] = self._opcion(r.datos)
        return salida


class Cobro(Sesion):
    """El detalle de un pago o una transferencia, y a qué pedido corresponde."""

    abierto: bool = False
    titulo: str = ""
    datos: list[Dato] = []
    pedido: int = 0
    con_cliente: bool = False
    sugeridos: list[Opcion] = []
    pedidos: list[Opcion] = []
    clientes: list[Opcion] = []
    aviso: str = ""
    ocupado: bool = False

    es_transferencia: bool = False
    asociable: bool = True
    manual: bool = False
    con_webpay: bool = False
    reembolsable: bool = False
    voucher: str = ""

    _ruta: str = ""

    @rx.event
    async def abrir_pago(self, id: int):
        self.es_transferencia = False
        return await self._abrir(f"/pagos/{id}/")

    @rx.event
    async def abrir_transferencia(self, id: int):
        self.es_transferencia = True
        return await self._abrir(f"/transferencias/{id}/")

    async def _abrir(self, ruta: str):
        self._ruta = ruta
        r = await self._pedir("GET", ruta)
        if not r.ok:
            return r.salida or rx.toast.error(r.mensaje)
        d = r.datos
        self.aviso, self.pedidos, self.clientes, self.sugeridos = "", [], [], []
        self.titulo = f"{'Transferencia' if self.es_transferencia else 'Pago'} {d['codigo' if self.es_transferencia else 'folio']}"
        self.pedido = d["pedido"] or 0
        self.con_cliente = bool(d["cliente"])
        webpay = d.get("webpay") or {}
        self.con_webpay, self.reembolsable = bool(webpay), webpay.get("estado") == "aprobada"
        self.asociable = d["estado"] != "rechazada" and not webpay
        self.manual = bool(d.get("manual"))
        self.voucher = d.get("voucher") or ""
        self.datos = [
            Dato("Monto", pesos(d["monto"])),
            Dato("Fecha", fecha(d["fecha"])),
            Dato("Cliente", d["cliente_str"] or "Sin identificar"),
            Dato("Medio" if not self.es_transferencia else "Banco", d["banco" if self.es_transferencia else "medio"] or "Sin dato"),
            Dato("Pedido", str(d["pedido"] or "Por asignar"), f"/pedidos/{d['pedido']}" if d["pedido"] else ""),
        ]
        if webpay:
            cuotas = f", {plural(webpay['cuotas'], 'cuota')}" if webpay["cuotas"] else ""
            self.datos += [
                Dato("Tarjeta", f"Terminada en {webpay['tarjeta']}. {webpay['tipo'] or ''}{cuotas}"),
                Dato("Autorización", webpay["autorizacion"] or ""),
                Dato("Orden de compra", webpay["orden"]),
            ]
        if d.get("nombre"):
            self.datos.append(Dato("A nombre de", d["nombre"]))
        if self.voucher:
            self.datos.append(Dato("Comprobante simulado", self.voucher))
        if not self.pedido and self.asociable:
            s = await self._pedir("GET", f"{ruta}sugerencias/")
            if s.salida:
                return s.salida
            self.sugeridos = [
                Opcion(
                    str(x["pedido"]),
                    f"Pedido {x['pedido']}, {x['cliente_str']}",
                    f"Falta {pesos(x['saldo'])}. Coincide: {x['motivo']}.",
                )
                for x in (s.datos if s.ok else [])
            ]
        self.abierto = True
        return None

    @rx.event
    def cambiar(self, abierto: bool):
        self.abierto = abierto

    @rx.event
    async def buscar(self, texto: str):
        texto = texto.strip()
        self.pedidos, self.clientes = [], []
        if not texto:
            return None
        p = await self._pedir("GET", "/pedidos/", {"search": texto, "pago": "impago", "page_size": 5})
        c = await self._pedir("GET", "/clientes/", {"search": texto, "page_size": 5})
        if p.ok:
            self.pedidos = [FormPago._opcion(x) for x in p.datos["results"]]
        if c.ok:
            self.clientes = [
                Opcion(str(x["id"]), x["nombre"], f"{x['rut']}. Solo el cliente, sin pedido.")
                for x in c.datos["results"]
            ]
        return p.salida or c.salida

    @rx.event
    async def a_pedido(self, pedido: str):
        return await self._asociar({"pedido": int(pedido)}, "Asociado al pedido.")

    @rx.event
    async def a_cliente(self, cliente: str):
        return await self._asociar({"cliente": int(cliente)}, "Asociado al cliente.")

    @rx.event
    async def soltar(self):
        return await self._asociar({"pedido": None}, "Ya no está asociado al pedido.")

    async def _asociar(self, cuerpo: dict, mensaje: str):
        return await self._cambiar("PATCH", self._ruta, cuerpo, mensaje)

    async def _cambiar(self, metodo: str, ruta: str, cuerpo: Any, mensaje: str, espera: float = 20.0):
        r = await self._pedir(metodo, ruta, cuerpo=cuerpo, espera=espera)
        if r.salida:
            return r.salida
        if not r.ok:
            self.aviso = r.mensaje
            return None
        self.abierto = False
        return [rx.toast.success(mensaje), *self._refrescar()]

    @rx.event
    async def eliminar(self):
        return await self._cambiar("DELETE", self._ruta, None, "Pago eliminado.")

    @rx.event
    async def reembolsar(self):
        self.ocupado, self.aviso = True, ""
        yield
        # Transbank puede tardar, y si no contesta la API le vuelve a preguntar.
        salida = await self._cambiar("POST", f"{self._ruta}reembolso/", None, "Pago reembolsado.", espera=60)
        self.ocupado = False
        if self.aviso:
            self.reembolsable = False
        for evento in salida if isinstance(salida, list) else [salida] if salida else []:
            yield evento

    @rx.event
    async def comprobante(self):
        accion = "eliminar_voucher" if self.voucher else "generar_voucher"
        id = int(self._ruta.strip("/").split("/")[-1])
        return await self._cambiar(
            "POST",
            "/transferencias/bulk-action/",
            {"action": accion, "selected_ids": [id]},
            "Comprobante simulado eliminado." if self.voucher else "Comprobante simulado generado.",
        )


# ── Importar ───────────────────────────────────────────────────────────────

MAX_FILAS = 5000
FECHAS = {"date", "entry_date", "expiration_date", "fecha"}
NUMEROS = {"credit", "monto", "voucher_number", "fiscal_year"}
# Columnas del archivo → si son obligatorias. La API las valida de nuevo.
COLUMNAS = {
    "pagos": {
        "document_type": True,
        "folio_number": True,
        "date": True,
        "credit": True,
        "cliente_rut": False,
        "entry_date": False,
        "entry_user": False,
        "expiration_date": False,
        "voucher_rut": False,
        "voucher_type": False,
        "voucher_number": False,
        "fiscal_year": False,
    },
    "transferencias": {
        "codigo_transferencia": True,
        "fecha": True,
        "monto": True,
        "cliente_rut": False,
        "rut_transferencia": False,
        "nombre": False,
        "banco_origen": False,
        "cuenta_destino": False,
        "estado": False,
    },
}
EJEMPLOS = {
    "pagos": {"document_type": "Pago", "folio_number": "90214", "date": "29-12-2026", "credit": "329990", "cliente_rut": "55.143.986-0"},
    "transferencias": {
        "codigo_transferencia": "TRX-90214",
        "fecha": "29-12-2026",
        "monto": "329990",
        "rut_transferencia": "55.143.986-0",
        "nombre": "María Soto",
        "banco_origen": "Banco Austral",
    },
}


@dataclass
class Problema:
    fila: str = ""
    texto: str = ""


def leer_fecha(texto: str) -> str | None:
    for formato in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(texto, formato).date().isoformat()
        except ValueError:
            continue
    return None


# Cinco mil filas caben de sobra. Uno más grande detendría la interfaz de todos mientras se lee.
MAX_BYTES = 2 * 1024 * 1024


def leer_archivo(contenido: bytes, tipo: str) -> tuple[list[dict], list[int], list[Problema]]:
    """CSV con `;` o `,`, en UTF-8 o Latin-1 → filas para la API y problemas."""
    try:
        texto_ = contenido.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto_ = contenido.decode("latin-1")
    primera = texto_.split("\n", 1)[0]
    lector = csv.DictReader(io.StringIO(texto_), delimiter=";" if primera.count(";") >= primera.count(",") else ",")
    columnas = COLUMNAS[tipo]
    lector.fieldnames = [(c or "").strip().lower() for c in (lector.fieldnames or [])]
    faltan = [c for c, obligatoria in columnas.items() if obligatoria and c not in lector.fieldnames]
    if faltan:
        return [], [], [Problema("Encabezado", f"Faltan las columnas: {', '.join(faltan)}.")]

    items, lineas, problemas = [], [], []
    for cruda in lector:
        numero = lector.line_num
        if not any(v.strip() for v in cruda.values() if isinstance(v, str)):
            continue
        item = {}
        for clave, obligatoria in columnas.items():
            valor = (cruda.get(clave) or "").strip()
            if not valor:
                if obligatoria:
                    problemas.append(Problema(f"Fila {numero}", f"Falta {clave}."))
                continue
            if clave in FECHAS:
                leida = leer_fecha(valor)
                if leida is None:
                    problemas.append(Problema(f"Fila {numero}", f"{clave}: «{valor}» no es una fecha. Usa DD-MM-AAAA."))
                item[clave] = leida
            elif clave in NUMEROS:
                leido = leer_entero(valor)
                if leido is None:
                    problemas.append(Problema(f"Fila {numero}", f"{clave}: «{valor}» no es un número entero."))
                item[clave] = leido
            else:
                item[clave] = valor
        items.append(item)
        lineas.append(numero)
        if len(items) > MAX_FILAS:
            return [], [], [Problema("Archivo", f"Trae más de {miles(MAX_FILAS)} filas, que es el máximo: divídelo.")]
    if not items and not problemas:
        problemas.append(Problema("Archivo", "No trae filas."))
    return items, lineas, problemas


class Importar(Sesion):
    abierto: bool = False
    tipo: str = "pagos"
    archivo: str = ""
    resumen: str = ""
    problemas: list[Problema] = []
    mas_problemas: int = 0
    resultado: list[Dato] = []
    ocupado: bool = False

    _items: list[dict] = []
    _lineas: list[int] = []

    @rx.var
    def lista(self) -> bool:
        return self.resumen != "" and not self.problemas and not self.resultado

    @rx.event
    def abrir(self, tipo: str):
        self.tipo = tipo
        self._limpiar()
        self.abierto = True

    def _limpiar(self):
        self.archivo = self.resumen = ""
        self.problemas, self.resultado, self.mas_problemas = [], [], 0
        self._items, self._lineas = [], []

    @rx.event
    def cambiar(self, abierto: bool):
        if not self.ocupado:
            self.abierto = abierto

    @rx.event
    async def recibir(self, archivos: list[rx.UploadFile]):
        self._limpiar()
        if not archivos:
            return
        self.archivo = archivos[0].filename or "archivo.csv"
        if (archivos[0].size or 0) > MAX_BYTES:
            self._mostrar([Problema("Archivo", "Pesa más de 2 MB, que es el máximo: divídelo.")])
            return
        items, lineas, problemas = leer_archivo(await archivos[0].read(), self.tipo)
        self._mostrar(problemas)
        if not problemas:
            clave = "credit" if self.tipo == "pagos" else "monto"
            total = sum(i[clave] for i in items)
            self.resumen = f"{plural(len(items), 'fila')} por {pesos(total)}."
            self._items, self._lineas = items, lineas

    def _mostrar(self, problemas: list[Problema]):
        self.problemas, self.mas_problemas = problemas[:8], max(0, len(problemas) - 8)

    @rx.event
    async def importar(self):
        if not self._items:
            return
        self.ocupado = True
        yield
        r = await self._pedir("POST", f"/{self.tipo}/import/", cuerpo={"items": self._items})
        self.ocupado = False
        if r.salida:
            yield r.salida
            return
        if not r.ok:
            self._mostrar([self._problema(k, v) for k, v in r.errores.items()] or [Problema("Archivo", r.mensaje)])
            return
        self._items = []
        self.resultado = [
            Dato("Nuevos", miles(r.datos["creados"])),
            Dato("Actualizados", miles(r.datos["actualizados"])),
            Dato("Sin cliente", miles(r.datos["sin_cliente"])),
        ]
        for evento in self._refrescar():
            yield evento

    def _problema(self, clave: str, mensaje: str) -> Problema:
        """`items.3.credit` → la fila del archivo."""
        partes = clave.split(".")
        if len(partes) > 2 and partes[1].isdigit() and int(partes[1]) < len(self._lineas):
            return Problema(f"Fila {self._lineas[int(partes[1])]}", f"{partes[2]}: {mensaje}")
        return Problema("Archivo", mensaje)

    @rx.event
    def plantilla(self):
        salida = io.StringIO()
        w = csv.DictWriter(salida, COLUMNAS[self.tipo], delimiter=";", lineterminator="\r\n", restval="")
        w.writeheader()
        w.writerow(EJEMPLOS[self.tipo])
        return rx.download(data=salida.getvalue().encode("utf-8-sig"), filename=f"plantilla_{self.tipo}.csv")


# ── Diálogos ───────────────────────────────────────────────────────────────


def _opciones(lista, elegir) -> rx.Component:
    return rx.foreach(
        lista,
        lambda o: rx.el.button(
            rx.el.span(o.texto), rx.el.small(o.detalle), on_click=elegir(o.valor), type="button"
        ),
    )


def dialogo_cobro() -> rx.Component:
    C = Cobro
    return rx.dialog.root(
        rx.dialog.content(
            rx.dialog.title(C.titulo),
            rx.dialog.description("De quién es y a qué pedido corresponde.", class_name="ayuda-dialogo"),
            datos(C.datos),
            rx.cond(
                C.asociable,
                rx.cond(
                    C.pedido > 0,
                    rx.el.button("Quitar del pedido", on_click=C.soltar, type="button", class_name="ver"),
                    rx.fragment(
                        rx.cond(
                            C.sugeridos.length() > 0,
                            rx.el.div(
                                rx.el.h3("Podría ser de"),
                                rx.el.div(_opciones(C.sugeridos, C.a_pedido), class_name="encontrados fijos"),
                            ),
                        ),
                        rx.el.div(
                            rx.el.h3("Buscar pedido o cliente"),
                            rx.el.input(
                                type="search",
                                placeholder="Número, cliente o RUT",
                                on_change=C.buscar.debounce(300),
                                class_name="entrada",
                                custom_attrs={"aria-label": "Buscar pedido o cliente"},
                            ),
                            rx.cond(
                                (C.pedidos.length() > 0) | (C.clientes.length() > 0),
                                rx.el.div(
                                    _opciones(C.pedidos, C.a_pedido),
                                    _opciones(C.clientes, C.a_cliente),
                                    class_name="encontrados fijos",
                                ),
                            ),
                        ),
                    ),
                ),
                rx.cond(
                    C.con_webpay,
                    rx.cond(
                        C.reembolsable | C.ocupado | (C.aviso != ""),
                        rx.fragment(),
                        rx.el.p("El reembolso se está comprobando con Transbank.", class_name="vacio"),
                    ),
                    rx.el.p("El banco la rechazó: no paga ningún pedido.", class_name="vacio"),
                ),
            ),
            rx.cond(C.aviso != "", rx.el.p(C.aviso, class_name="error", role="alert")),
            rx.el.div(
                rx.cond(
                    C.es_transferencia & C.asociable,
                    boton(
                        rx.cond(C.voucher != "", "Quitar comprobante", "Simular comprobante"),
                        claro=True,
                        on_click=C.comprobante,
                    ),
                ),
                rx.cond(
                    C.manual & C.es_admin,
                    confirmar(
                        boton("Eliminar pago", claro=True),
                        "Eliminar pago",
                        "El pedido volverá a deber ese monto.",
                        "Eliminar",
                        C.eliminar,
                    ),
                ),
                rx.cond(
                    C.reembolsable,
                    confirmar(
                        boton(rx.cond(C.ocupado, "Reembolsando…", "Reembolsar"), claro=True, disabled=C.ocupado),
                        "Reembolsar pago",
                        "Se devuelve el total a la tarjeta y el pedido vuelve a deber ese monto. No se puede deshacer.",
                        "Reembolsar",
                        C.reembolsar,
                    ),
                ),
                boton("Cerrar", claro=True, on_click=C.cambiar(False)),
                class_name="botones pie-dialogo",
            ),
            max_width="560px",
        ),
        open=C.abierto,
        on_open_change=C.cambiar,
    )


def dialogo_importar() -> rx.Component:
    I = Importar
    return rx.dialog.root(
        rx.dialog.content(
            rx.dialog.title(rx.cond(I.tipo == "pagos", "Importar pagos", "Importar transferencias")),
            rx.dialog.description(
                "Un archivo CSV con una fila por movimiento. Si vuelves a importar uno, se actualiza y no se duplica.",
                class_name="ayuda-dialogo",
            ),
            rx.el.button("Descargar una plantilla", on_click=I.plantilla, type="button", class_name="ver"),
            rx.upload(
                rx.icon("upload", size=22),
                rx.el.p(rx.cond(I.archivo != "", I.archivo, "Elige el archivo o suéltalo aquí")),
                id="cartola",
                accept={"text/csv": [".csv"]},
                max_files=1,
                multiple=False,
                on_drop=I.recibir(rx.upload_files(upload_id="cartola")),
                class_name="soltar",
            ),
            rx.cond(I.lista, rx.el.p(I.resumen, class_name="nota")),
            rx.cond(
                I.problemas.length() > 0,
                rx.el.div(
                    rx.el.p("No se importó nada. Corrige esto y vuelve a subirlo:", class_name="error"),
                    rx.el.ul(rx.foreach(I.problemas, lambda p: rx.el.li(rx.el.b(p.fila), " ", p.texto))),
                    rx.cond(I.mas_problemas > 0, rx.el.p(f"Y {I.mas_problemas} más.")),
                    class_name="problemas",
                    role="alert",
                ),
            ),
            rx.cond(
                I.resultado.length() > 0,
                rx.el.div(rx.el.h3("Importación lista"), datos(I.resultado), role="status"),
            ),
            rx.el.div(
                boton("Cerrar", claro=True, on_click=I.cambiar(False)),
                boton(
                    rx.cond(I.ocupado, "Importando…", "Importar"),
                    on_click=I.importar,
                    disabled=~I.lista | I.ocupado,
                ),
                class_name="botones pie-dialogo",
            ),
            max_width="560px",
        ),
        open=I.abierto,
        on_open_change=I.cambiar,
    )


# ── Páginas ────────────────────────────────────────────────────────────────


@pagina("/finanzas/pagos", "Pagos", "Finanzas", "Pagos", [Pagos.cargar, FormPago.al_llegar], [Pagos.recargar])
def pagos() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Pagos",
            "Lo que entró y a qué pedido corresponde.",
            boton("Importar", claro=True, on_click=Importar.abrir("pagos")),
            boton("Registrar pago", on_click=FormPago.nuevo),
        ),
        listado(
            Pagos,
            "Pagos",
            "folio, referencia, cliente o RUT",
            (Accion("exportar_csv", "Exportar", "pagos.csv"),),
            al_abrir=Cobro.abrir_pago,
        ),
        dialogo(FormPago),
        dialogo_cobro(),
        dialogo_importar(),
    )


@pagina(
    "/finanzas/transferencias",
    "Transferencias",
    "Finanzas",
    "Transferencias",
    [Transferencias.cargar],
    [Transferencias.recargar],
)
def transferencias() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Transferencias",
            "Lo que informó el banco y a qué pedido corresponde.",
            boton("Importar", on_click=Importar.abrir("transferencias")),
        ),
        listado(
            Transferencias,
            "Transferencias",
            "código, nombre, cliente o RUT",
            (Accion("exportar_csv", "Exportar", "transferencias.csv"),),
            al_abrir=Cobro.abrir_transferencia,
        ),
        dialogo_cobro(),
        dialogo_importar(),
    )


@pagina(
    "/finanzas/proveedores",
    "Pago a proveedores",
    "Finanzas",
    "Pago a proveedores",
    [PagosProveedores.cargar],
    [PagosProveedores.recargar],
)
def pagos_a_proveedores() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Pago a proveedores",
            "Lo que se pagó por cada compra.",
            boton("Registrar pago", on_click=FormPagoProveedor.nuevo),
        ),
        listado(
            PagosProveedores,
            "Pagos a proveedores",
            "proveedor, RUT o referencia",
            (Accion("exportar_csv", "Exportar", "pagos_a_proveedores.csv"),),
        ),
        dialogo(FormPagoProveedor),
    )
