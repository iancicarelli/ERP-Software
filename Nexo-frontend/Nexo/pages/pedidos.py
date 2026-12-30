"""Pedidos de venta: listado, ficha y edición."""
from typing import ClassVar

import reflex as rx

from ..components.formulario import campo, dialogo
from ..components.lineas import editor_de_lineas, pie_de_editor
from ..components.listado import listado
from ..components.pagina import pagina
from ..components.piezas import (
    boton,
    boton_enlace,
    cabeza,
    caja,
    chip,
    confirmar,
    datos,
    mientras_carga,
    renglones,
    tabla_simple,
)
from ..config.estados import DESPACHO, PAGO, PEDIDO, UNIDAD, WEBPAY, opciones
from ..states.ficha import Ficha
from ..states.formulario import Campo, Formulario
from ..states.lineas import ConLineas, Linea
from ..states.listado import Accion, Columna, Filtro, Listado
from ..states.sesion import Sesion
from ..utils.formato import cuando, fecha, miles, pesos, plural
from ..utils.vista import Celda, Dato, Fila, Item, Opcion, cantidad, dia, estado, monto, num, texto
from .clientes import condicion
from .despachos import FormDespacho, boton_devolver
from .finanzas import FormPago

FILTROS_COMUNES = (
    Filtro("pago", "Pago", (("impago", "Sin pagar"), ("vencido", "Vencido"), ("pagado", "Pagado"))),
    Filtro("fecha", "Fechas", fechas=True),
    Filtro("vendedor", "Vendedor", fuente=("/vendedores/", "id", "nombre")),
    Filtro("zona", "Zona", fuente=("/zonas/", "zona", "zona")),
)


def celda_de_estado(d: dict) -> Celda:
    if d["atrasado"]:
        return Celda("Atrasado", PEDIDO[d["estado"]][0], "chip", "rosa")
    return estado(PEDIDO, d["estado"])


def detalle_de_pago(d: dict) -> str:
    if d["pago"] is None:
        return ""
    if d["pago"] == "pagado":
        return ""
    if d["pago"] == "vencido":
        return f"Venció {fecha(d['vencimiento'])}"
    return f"Falta {pesos(d['saldo'])}" if d["pago"] == "parcial" else f"Vence {fecha(d['vencimiento'])}"


def celdas_de_pedido(d: dict) -> dict[str, Celda]:
    lineas = len(d["lineas"])
    return {
        "numero": num(d["id"], fecha(d["fecha"]), f"/pedidos/{d['id']}"),
        "cliente": texto(d["cliente_str"], d["cliente_rut"], f"/clientes/{d['cliente']}"),
        "productos": texto(
            d["lineas"][0]["producto_str"],
            f"{plural(lineas, 'producto')}, {plural(d['unidades'], 'unidad', 'unidades')}",
        ),
        "entrega": texto(d["direccion_str"], d["comuna"]),
        "comprometido": dia(d["fecha_comprometida"]),
        "vendedor": texto(d["vendedor_str"]),
        "total": monto(d["total"]),
        "ganancia": monto(d.get("ganancia"), f"{d['margen']} %" if d.get("margen") is not None else ""),
        "pago": estado(PAGO, d["pago"], detalle_de_pago(d)),
        "estado": celda_de_estado(d),
    }


COLUMNAS = (
    Columna("numero", "Pedido"),
    Columna("cliente", "Cliente"),
    Columna("productos", "Productos"),
    Columna("entrega", "Entrega"),
    Columna("comprometido", "Comprometido"),
    Columna("vendedor", "Vendedor"),
    Columna("total", "Total", der=True),
    Columna("ganancia", "Ganancia", der=True, costos=True),
    Columna("pago", "Pago"),
    Columna("estado", "Estado"),
)


class Pedidos(Listado, Sesion):
    RUTA: ClassVar = "/pedidos/"
    COLUMNAS: ClassVar = COLUMNAS
    FILTROS: ClassVar = (Filtro("estado", "Estado", opciones(PEDIDO)), *FILTROS_COMUNES)

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return celdas_de_pedido(d)

    def _pie(self, totales: dict) -> tuple[str, str]:
        return ("Total", pesos(totales["total"])) if "total" in totales else ("", "")


class PorPreparar(Listado, Sesion):
    RUTA: ClassVar = "/pedidos/"
    FIJOS: ClassVar = {"por_preparar": "true"}
    COLUMNAS: ClassVar = (
        Columna("numero", "Pedido"),
        Columna("comprometido", "Comprometido"),
        Columna("cliente", "Cliente"),
        Columna("productos", "Productos"),
        Columna("entrega", "Entrega"),
        Columna("despacho", "Despacho"),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (
        Filtro("sin_despacho", "Despacho", (("true", "Sin programar"), ("false", "Programado"))),
        Filtro("zona", "Zona", fuente=("/zonas/", "zona", "zona")),
        Filtro("fecha_comprometida", "Comprometido", fechas=True),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        x = d["despacho"]
        if x:
            despacho = texto(x["repartidor"], f"{fecha(x['fecha'])} {x['hora'] or ''}".strip(), f"/despachos/{x['id']}")
        else:
            despacho = texto("Retira el cliente" if d["retiro"] else "Sin programar")
        return {**celdas_de_pedido(d), "despacho": despacho}


class FichaPedido(Ficha, Sesion):
    RUTA: ClassVar = "/pedidos/"
    LISTADO: ClassVar = "/pedidos"

    bajada: str = ""
    situacion: Celda = Celda()
    pago: Celda = Celda()
    datos: list[Dato] = []
    entrega: list[Dato] = []
    cuentas: list[Dato] = []
    lineas: list[Fila] = []
    pagos: list[Item] = []
    notas: str = ""
    siguiente: str = ""

    puede_editar: bool = False
    puede_confirmar: bool = False
    puede_preparar: bool = False
    puede_programar: bool = False
    puede_entregar: bool = False
    entrega_fallida: bool = False
    despacho: int = 0
    puede_anular: bool = False
    puede_cobrar: bool = False
    puede_enlazar: bool = False
    enlace: str = ""
    puede_eliminar: bool = False

    @rx.var
    def id_pedido(self) -> int:
        return self._datos.get("id", 0)

    async def _armar(self, d: dict):
        e = d["estado"]
        self.bajada = f"{d['cliente_str']}, {fecha(d['fecha'])}"
        self.situacion = celda_de_estado(d)
        self.pago = estado(PAGO, d["pago"])
        self.notas = d["notas"] or ""
        x = d["despacho"]
        activo = x if x and x["estado"] != "anulado" else None

        self.puede_editar = self.puede_confirmar = self.vende and e == "borrador"
        self.puede_eliminar = self.es_admin and e == "borrador"
        self.puede_preparar = self.en_bodega and e == "confirmado"
        self.puede_programar = (
            self.en_bodega and not d["retiro"] and not x and e in ("confirmado", "preparado")
        )
        self.puede_entregar = self.en_bodega and d["retiro"] and e == "preparado"
        fallo = e == "despachado" and x["estado"] == "no_entregado" if x else False
        self.despacho = x["id"] if x else 0
        self.entrega_fallida = self.en_bodega and fallo
        self.puede_anular = self.vende and e in ("borrador", "confirmado", "preparado")
        self.puede_cobrar = self.en_finanzas and d["saldo"] > 0
        self.puede_enlazar = self.cobra and d["pago_en_linea"]
        self.enlace = ""
        self.siguiente = {
            "borrador": "Al confirmarlo se reserva el stock.",
            "confirmado": "El stock está reservado. Falta prepararlo en bodega.",
            "preparado": "Listo para que lo retiren."
            if d["retiro"]
            else "Listo para salir."
            if activo
            else "Preparado. Falta programar el despacho.",
            "despachado": "No se pudo entregar. "
            + ("Reprográmalo o devuélvelo a bodega." if self.en_bodega else "Bodega tiene que reprogramarlo o recibirlo de vuelta.")
            if fallo
            else "Salió de bodega y el stock ya se descontó.",
            "entregado": f"Entregado el {d['entregado_en']}.",
            "anulado": "No se pudo entregar: los productos volvieron a bodega y el pedido quedó anulado."
            if d["devuelto"]
            else "Se anuló y el stock quedó libre.",
        }[e]

        tel = d["cliente_tel"]
        self.datos = [
            Dato("Cliente", d["cliente_str"], f"/clientes/{d['cliente']}" if self.rol != "bodega" else ""),
            Dato("RUT", d["cliente_rut"]),
            Dato("Teléfono", tel or "Sin teléfono", f"tel:{tel.replace(' ', '')}" if tel else ""),
            Dato("Vendedor", d["vendedor_str"] or "Sin vendedor"),
            Dato("Condición de pago", condicion(d["condicion_pago"])),
        ]
        prometido = d["fecha_comprometida"]
        self.entrega = [
            Dato("Lugar", ", ".join(filter(None, (d["direccion_str"], d["comuna"])))),
            Dato("Comprometido", " · ".join(filter(None, (fecha(prometido), cuando(prometido))))),
        ]
        if activo:
            self.entrega += [
                Dato("Despacho", f"{x['guia']}, {DESPACHO[x['estado']][0].lower()}", f"/despachos/{x['id']}"),
                Dato("Repartidor", x["repartidor"] or "Sin repartidor"),
                Dato("Programado", f"{fecha(x['fecha'])} {x['hora'] or ''}".strip()),
            ]
        elif d["devuelto"]:
            # Ahí está escrito por qué no se pudo entregar.
            self.entrega.append(Dato("Despacho", f"{x['guia']}, ver el motivo", f"/despachos/{x['id']}"))
        self.cuentas = [Dato("Total", pesos(d["total"]))]
        if d["pago"]:
            self.cuentas += [
                Dato("Pagado", pesos(d["pagado"])),
                Dato("Saldo", pesos(d["saldo"])),
                Dato("Vence", fecha(d["vencimiento"])),
            ]
        if d.get("ganancia") is not None:
            self.cuentas.append(Dato("Ganancia", f"{pesos(d['ganancia'])}, {d['margen'] or 0} %"))
        self.lineas = [
            Fila(
                n["id"],
                "",
                [
                    texto(n["producto_str"], n["codigo"], f"/productos/{n['producto']}" if self.rol != "finanzas" else ""),
                    cantidad(n["cantidad"], UNIDAD[n["unidad"]]),
                    monto(n["precio"]),
                    monto(n["subtotal"]),
                ],
            )
            for n in d["lineas"]
        ]
        self.pagos = [Item(p["medio"], f"{p['folio']}, {fecha(p['fecha'])}", dato=pesos(p["monto"])) for p in d["pagos"]]
        self.pagos += [
            Item(
                f"Webpay, {pesos(w['monto'])}",
                ", ".join(filter(None, (w["fecha"], w["reembolso_por"] and f"por {w['reembolso_por']}"))),
                chip=WEBPAY[w["estado"]][0],
                tono=WEBPAY[w["estado"]][1],
            )
            for w in d["webpay"]
        ]

    @rx.event
    async def pedir_enlace(self):
        r = await self._pedir("POST", f"{self.RUTA}{self._datos['id']}/enlace-pago/")
        if r.salida:
            return r.salida
        if not r.ok:
            return rx.toast.error(r.mensaje)
        self.enlace = r.datos["enlace"]

    @rx.event
    def cerrar_enlace(self, abierto: bool):
        if not abierto:
            self.enlace = ""

    @rx.event
    async def hacer(self, accion: str):
        mensajes = {
            "confirmar": "Pedido confirmado: el stock quedó reservado.",
            "preparar": "Pedido preparado.",
            "entregar": "Entregado al cliente.",
            "anular": "Pedido anulado.",
        }
        return await self._hacer("accion/", {"action": accion}, mensajes[accion])


class EditorPedido(ConLineas, Formulario, Sesion):
    """Alta y edición. Solo un borrador se puede editar."""

    RUTA: ClassVar = "/pedidos/"
    TITULOS: ClassVar = ("Nuevo pedido", "Editar pedido")
    GUARDADO: ClassVar = "Pedido guardado como borrador."
    CAMPOS: ClassVar = (
        Campo("cliente", "Cliente", "buscar", True, ayuda="Nombre, RUT o teléfono", ancho=True),
        Campo("direccion", "Dirección de entrega", "lista", ancho=True),
        Campo("retiro", "El cliente lo retira en bodega", "marca"),
        Campo("fecha_comprometida", "Comprometido para el", "fecha"),
        Campo("vendedor", "Vendedor", "lista", fuente=("/vendedores/", "id", "nombre"), ayuda="Si queda vacío, el del cliente."),
        Campo("notas", "Notas para la entrega", "largo"),
    )

    def _valor_de(self, producto: dict) -> int:
        return producto["precio"]

    def _aviso_de(self, linea: Linea, cantidad: int) -> str:
        if cantidad <= linea.disponible:
            return ""
        return f"Hay {miles(linea.disponible)} disponibles: no se podrá confirmar."

    async def _buscar(self, clave: str, texto: str) -> list[Opcion]:
        r = await self._pedir("GET", "/clientes/", {"search": texto, "activo": "true", "page_size": 8})
        return [Opcion(str(c["id"]), c["nombre"], c["rut"]) for c in r.datos["results"]] if r.ok else []

    async def _al_elegir(self, clave: str, valor: str):
        return await self._cargar_direcciones(int(valor))

    async def _cargar_direcciones(self, cliente: int, elegida: int | None = None):
        r = await self._pedir(
            "GET", "/direcciones/", {"cliente_id": cliente, "activo": "true", "page_size": 100}
        )
        if r.salida:
            return r.salida
        lista = r.datos["results"] if r.ok else []
        self.opciones["direccion"] = [
            Opcion(str(x["id"]), ", ".join(filter(None, (x["sucursal"], x["direccion"], x["sector_str"]))))
            for x in lista
        ]
        # Vienen con la principal primero.
        self.valores["direccion"] = str(elegida or (lista[0]["id"] if lista else ""))

    @rx.event
    async def abrir(self):
        self.abierto = False
        self.lineas, self.productos, self.total = [], [], "$0"
        yield
        id = self._id_de_la_ruta()
        if id:
            r = await self._pedir("GET", f"/pedidos/{id}/")
            if not r.ok:
                yield r.salida or rx.redirect("/pedidos")
                return
            d = r.datos
            if d["estado"] != "borrador":
                yield rx.redirect(f"/pedidos/{id}")
                return
        else:
            cliente = self.router.url.query_parameters.get("cliente", "")
            d = {}
            if cliente.isdigit():
                r = await self._pedir("GET", f"/clientes/{cliente}/")
                if r.ok:
                    d = {"cliente": r.datos["id"], "cliente_str": r.datos["nombre"], "cliente_rut": r.datos["rut"]}
        salida = await self._abrir({**d, "cliente": None, "direccion": None})
        if salida is None and d:
            self.elegidos["cliente"] = Opcion(str(d["cliente"]), d["cliente_str"], d["cliente_rut"])
            salida = await self._cargar_direcciones(d["cliente"], d.get("direccion"))
            for x in d.get("lineas", []):
                self._poner(
                    {**x, "id": x["producto"], "nombre": x["producto_str"]}, x["cantidad"], x["precio"]
                )
        if salida is not None:
            yield salida

    def _ajustar(self, cuerpo: dict) -> dict:
        direccion = cuerpo["direccion"]
        return {
            **cuerpo,
            "direccion": int(direccion) if direccion and not cuerpo["retiro"] else None,
            "lineas": self._lineas_a_enviar("precio"),
        }

    def _al_guardar(self, d: dict) -> list:
        return [rx.redirect(f"/pedidos/{d['id']}")]


# ── Páginas ────────────────────────────────────────────────────────────────

EXPORTAR = (Accion("exportar_csv", "Exportar", "pedidos.csv", Sesion.en_finanzas),)


@pagina("/pedidos", "Pedidos", "Pedidos", "Todos", [Pedidos.cargar], [Pedidos.recargar])
def pedidos() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Pedidos",
            "Desde que el cliente pide hasta que recibe.",
            rx.cond(Sesion.vende, boton_enlace("Nuevo pedido", "/pedidos/nuevo")),
        ),
        listado(Pedidos, "Pedidos", "cliente, RUT, número o producto", EXPORTAR),
    )


@pagina("/pedidos/por-preparar", "Por preparar", "Pedidos", "Por preparar", [PorPreparar.cargar], [PorPreparar.recargar])
def por_preparar() -> rx.Component:
    return rx.fragment(
        cabeza("Por preparar", "Confirmados que bodega todavía no separa."),
        listado(PorPreparar, "Pedidos por preparar", "cliente, RUT, número o producto", vacio="No hay nada por preparar.", seleccionable=False),
    )


def _dialogo_enlace() -> rx.Component:
    F = FichaPedido
    return rx.dialog.root(
        rx.dialog.content(
            rx.dialog.title("Enlace de pago"),
            rx.dialog.description(
                "Envíaselo al cliente: paga con tarjeta, sin cuenta, y el pago queda registrado solo.",
                class_name="ayuda-dialogo",
            ),
            rx.el.input(
                value=F.enlace,
                read_only=True,
                class_name="entrada",
                style={"max_width": "none"},
                custom_attrs={"aria-label": "Enlace de pago"},
            ),
            rx.el.div(
                boton("Cerrar", claro=True, on_click=F.cerrar_enlace(False)),
                boton(
                    "Copiar enlace de pago",
                    icono="copy",
                    on_click=[rx.set_clipboard(F.enlace), rx.toast.success("Enlace copiado.")],
                ),
                class_name="botones pie-dialogo",
            ),
            max_width="520px",
        ),
        open=F.enlace != "",
        on_open_change=F.cerrar_enlace,
    )


@pagina("/pedidos/[id]", "Pedido", "Pedidos", "Todos", [FichaPedido.cargar], [FichaPedido.recargar])
def ficha() -> rx.Component:
    F = FichaPedido
    numero = F.id_pedido.to_string()

    def accion(si, texto: str, clave: str, claro: bool = False) -> rx.Component:
        return rx.cond(si, boton(texto, claro=claro, on_click=F.hacer(clave), disabled=F.ocupado))

    return rx.fragment(
        mientras_carga(
            F,
            cabeza(
                rx.Var.create("Pedido ") + numero,
                F.bajada,
                chip(F.situacion.p, F.situacion.tono),
                rx.cond(
                    F.puede_anular,
                    confirmar(
                        boton("Anular", claro=True),
                        "Anular pedido",
                        "Se libera el stock reservado y se anula su despacho. No se puede deshacer.",
                        "Anular pedido",
                        F.hacer("anular"),
                    ),
                ),
                rx.cond(
                    F.puede_eliminar,
                    confirmar(boton("Eliminar", claro=True), "Eliminar borrador", "No se puede deshacer.", "Eliminar", F.eliminar),
                ),
                rx.cond(
                    F.puede_editar,
                    boton_enlace("Editar", rx.Var.create("/pedidos/") + numero + "/editar", claro=True),
                ),
                rx.cond(F.puede_cobrar, boton("Registrar pago", claro=True, on_click=FormPago.para_pedido(F.id_pedido))),
                rx.cond(F.puede_enlazar, boton("Enlace de pago", claro=True, on_click=F.pedir_enlace)),
                rx.cond(F.puede_programar, boton("Programar despacho", claro=True, on_click=FormDespacho.para_pedido(F.id_pedido))),
                rx.cond(
                    F.entrega_fallida,
                    rx.fragment(
                        boton_devolver(F.id_pedido),
                        boton("Reprogramar", on_click=FormDespacho.editar(F.despacho)),
                    ),
                ),
                accion(F.puede_confirmar, "Confirmar", "confirmar"),
                accion(F.puede_preparar, "Marcar preparado", "preparar"),
                accion(F.puede_entregar, "Entregar al cliente", "entregar"),
                volver=("Pedidos", "/pedidos"),
            ),
            rx.el.p(F.siguiente, class_name="nota"),
            rx.el.div(
                caja("Cliente", datos(F.datos)),
                caja("Entrega", datos(F.entrega), rx.cond(F.notas != "", rx.el.p(F.notas, class_name="notas"))),
                caja("Cuentas", datos(F.cuentas), extra=rx.cond(F.pago.p != "", chip(F.pago.p, F.pago.tono))),
                class_name="g3",
            ),
            caja(
                "Productos",
                tabla_simple(("Producto", "Cantidad", "Precio", "Subtotal"), F.lineas, (1, 2, 3)),
                clase="con-tabla",
            ),
            caja("Pagos", renglones(F.pagos, "Todavía no hay pagos.")),
        ),
        dialogo(FormPago),
        dialogo(FormDespacho),
        _dialogo_enlace(),
    )


def _editor() -> rx.Component:
    E = EditorPedido
    return rx.fragment(
        cabeza(E.titulo, "Queda como borrador hasta que lo confirmes.", volver=("Pedidos", "/pedidos")),
        rx.cond(
            E.abierto,
            rx.el.form(
                caja("Cliente y entrega", rx.el.div(*[campo(E, c) for c in E.CAMPOS], class_name="campos")),
                caja("Productos", editor_de_lineas(E, "Precio")),
                pie_de_editor(E, "/pedidos", "Guardar borrador"),
                on_submit=E.guardar,
                custom_attrs={"noValidate": True},
                class_name="editor",
            ),
        ),
    )


@pagina("/pedidos/nuevo", "Nuevo pedido", "Pedidos", "Todos", [EditorPedido.abrir], [])
def nuevo() -> rx.Component:
    return _editor()


@pagina("/pedidos/[id]/editar", "Editar pedido", "Pedidos", "Todos", [EditorPedido.abrir], [])
def editar() -> rx.Component:
    return _editor()
