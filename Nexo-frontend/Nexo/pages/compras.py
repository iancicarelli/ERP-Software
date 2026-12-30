"""Órdenes de compra, recepciones y proveedores."""
from dataclasses import dataclass
from typing import ClassVar

import reflex as rx

from ..components.formulario import campo, dialogo
from ..components.lineas import editor_de_lineas, pie_de_editor
from ..components.listado import listado
from ..components.navegacion import enlace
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
from ..config.estados import COMPRA, PAGO, UNIDAD, opciones
from ..states.ficha import Ficha
from ..states.formulario import Campo, Formulario, leer_entero
from ..states.lineas import ConLineas, Linea
from ..states.listado import Accion, Columna, Filtro, Listado
from ..states.sesion import Sesion
from ..utils.formato import cuando, fecha, pesos, plural
from ..utils.vista import Celda, Dato, Fila, Item, avance, cantidad, dia, estado, monto, num, texto
from ..utils.vista import chip as celda_chip
from .clientes import condicion
from .finanzas import FormPagoProveedor


def celda_de_estado(d: dict) -> Celda:
    if d["atrasada"]:
        return celda_chip("Atrasada", "rosa", COMPRA[d["estado"]][0])
    return estado(COMPRA, d["estado"])


class Compras(Listado, Sesion):
    RUTA: ClassVar = "/compras/"
    COLUMNAS: ClassVar = (
        Columna("numero", "Compra"),
        Columna("proveedor", "Proveedor"),
        Columna("productos", "Productos"),
        Columna("pidio", "Pidió"),
        Columna("llegada", "Llegada"),
        Columna("recibido", "Recibido"),
        Columna("total", "Total", der=True, costos=True),
        Columna("pago", "Pago", costos=True),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (
        Filtro("estado", "Estado", opciones(COMPRA)),
        Filtro("proveedor", "Proveedor", fuente=("/proveedores/", "nombre", "nombre")),
        Filtro("por_recibir", "Recepción", (("true", "Por recibir"), ("false", "Nada pendiente"))),
        Filtro("por_pagar", "Pago", (("true", "Por pagar"), ("false", "Sin deuda")), costos=True),
        Filtro("fecha_esperada", "Llegada", fechas=True),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        otros = len(d["lineas"]) - 1
        pago = d.get("pago") if d["estado"] not in ("borrador", "anulada") else None
        detalle = {
            "vencido": f"Venció {fecha(d.get('vencimiento'))}",
            "parcial": f"Falta {pesos(d.get('saldo'))}",
            "pendiente": f"Vence {fecha(d.get('vencimiento'))}",
        }.get(pago or "", "")
        return {
            "numero": num(d["id"], fecha(d["fecha"]), f"/compras/{d['id']}"),
            "proveedor": texto(d["proveedor_str"], d["proveedor_rut"]),
            "productos": texto(d["lineas"][0]["producto_str"], f"y {plural(otros, 'producto')} más" if otros else ""),
            "pidio": texto(d["solicitada_por"], f"Envió {d['enviada_por']}" if d["enviada_por"] else "Sin enviar"),
            "llegada": dia(
                d["fecha_esperada"], None if d["estado"] in ("enviada", "parcial") else ""
            ),
            "recibido": avance(d["recibido"], d["unidades"]),
            "total": monto(d.get("total"), "Neto"),
            "pago": estado(PAGO, pago, detalle),
            "estado": celda_de_estado(d),
        }

    def _pie(self, totales: dict) -> tuple[str, str]:
        return ("Total", pesos(totales["total"])) if "total" in totales else ("", "")


@dataclass
class PorRecibir:
    linea: int = 0
    nombre: str = ""
    faltan: str = "0"


class Recepcion(Sesion):
    """Lo que llegó de una compra. Propone todo lo que falta."""

    abierta: bool = False
    lineas: list[PorRecibir] = []
    aviso: str = ""
    guardando: bool = False
    _compra: int = 0

    @rx.event
    async def abrir(self, compra: int):
        r = await self._pedir("GET", f"/compras/{compra}/")
        if not r.ok:
            return r.salida or rx.toast.error(r.mensaje)
        self._compra, self.aviso = compra, ""
        self.lineas = [
            PorRecibir(x["id"], x["producto_str"], str(x["cantidad"] - x["recibido"]))
            for x in r.datos["lineas"]
            if x["cantidad"] > x["recibido"]
        ]
        self.abierta = True

    @rx.event
    def cambiar(self, abierta: bool):
        self.abierta = abierta

    @rx.event
    async def guardar(self, datos: dict):
        self.aviso = ""
        lineas = []
        for x in self.lineas:
            escrito = str(datos.get(f"linea-{x.linea}") or "0").strip()
            n = leer_entero(escrito)
            if n is None or n < 0:
                self.aviso = f"{x.nombre}: escribe un número entero."
                return
            if n:
                lineas.append({"linea": x.linea, "cantidad": n})
        self.guardando = True
        yield
        r = await self._pedir(
            "POST",
            f"/compras/{self._compra}/recepciones/",
            cuerpo={"documento": datos.get("documento") or None, "notas": datos.get("notas") or None, "lineas": lineas},
        )
        self.guardando = False
        if r.salida:
            yield r.salida
        elif not r.ok:
            self.aviso = r.mensaje
        else:
            self.abierta = False
            yield rx.toast.success("Recepción registrada: el stock ya subió.")
            for evento in self._refrescar():
                yield evento


class FichaCompra(Ficha, Sesion):
    RUTA: ClassVar = "/compras/"
    LISTADO: ClassVar = "/compras"

    bajada: str = ""
    situacion: Celda = Celda()
    pago: Celda = Celda()
    datos: list[Dato] = []
    cuentas: list[Dato] = []
    lineas: list[Fila] = []
    recepciones: list[Item] = []
    pagos: list[Item] = []
    notas: str = ""
    siguiente: str = ""
    sin_costo: str = ""

    puede_editar: bool = False
    puede_enviar: bool = False
    puede_recibir: bool = False
    puede_anular: bool = False
    puede_pagar: bool = False
    puede_eliminar: bool = False

    @rx.var
    def id_compra(self) -> int:
        return self._datos.get("id", 0)

    async def _armar(self, d: dict):
        e = d["estado"]
        self.bajada = f"{d['proveedor_str']}, {fecha(d['fecha'])}"
        self.situacion = celda_de_estado(d)
        self.notas = d["notas"] or ""
        self.puede_editar = self.en_bodega and e == "borrador"
        self.puede_eliminar = self.es_admin and e == "borrador"
        self.sin_costo = ", ".join(d["sin_costo"]) if e == "borrador" else ""
        self.puede_enviar = self.puede_eliminar and not self.sin_costo
        self.puede_recibir = self.en_bodega and e in ("enviada", "parcial")
        self.puede_anular = self.es_admin and e in ("borrador", "enviada") and not d.get("pagado")
        self.puede_pagar = self.en_finanzas and e not in ("borrador", "anulada") and d.get("saldo", 0) > 0
        self.siguiente = {
            "borrador": "Falta que administración la envíe al proveedor.",
            "enviada": "En camino. El stock sube cuando se registre lo que llegó.",
            "parcial": f"Faltan {plural(d['unidades'] - d['recibido'], 'unidad', 'unidades')} por llegar.",
            "recibida": "Llegó todo.",
            "anulada": "Se anuló antes de recibir algo.",
        }[e]
        esperada = d["fecha_esperada"]
        self.datos = [
            Dato("Proveedor", d["proveedor_str"]),
            Dato("RUT", d["proveedor_rut"]),
            Dato("Pidió", d["solicitada_por"] or "Sin dato"),
            Dato("Envió", d["enviada_por"] or "Sin enviar"),
            Dato("Llegada", " · ".join(filter(None, (fecha(esperada), cuando(esperada) if self.puede_recibir else "")))),
        ]
        costos = "total" in d
        vigente = e not in ("borrador", "anulada")
        self.pago = estado(PAGO, d["pago"]) if costos and vigente else Celda()
        self.cuentas = []
        if costos:
            self.cuentas = [Dato("Total neto", pesos(d["total"]))]
            if vigente:
                self.cuentas += [
                    Dato("Pagado", pesos(d["pagado"])),
                    Dato("Saldo", pesos(d["saldo"])),
                    Dato("Vence", fecha(d["vencimiento"])),
                ]
        self.lineas = [
            Fila(
                x["id"],
                "",
                [
                    texto(x["producto_str"], x["codigo"], f"/productos/{x['producto']}" if self.rol != "finanzas" else ""),
                    cantidad(x["cantidad"], UNIDAD[x["unidad"]]),
                    avance(x["recibido"], x["cantidad"]),
                    *((monto(x["costo"]), monto(x["subtotal"])) if costos else ()),
                ],
            )
            for x in d["lineas"]
        ]
        self.recepciones = [
            Item(
                f"{plural(x['unidades'], 'unidad', 'unidades')}, {x['documento'] or 'sin documento'}",
                f"{x['fecha']}, recibió {x['usuario']}" + (f". {x['notas']}" if x["notas"] else ""),
            )
            for x in d["recepciones"]
        ]
        self.pagos = [
            Item(p["medio"], ", ".join(filter(None, (fecha(p["fecha"]), p["referencia"], p["usuario"]))), dato=pesos(p["monto"]))
            for p in d.get("pagos", [])
        ]

    @rx.event
    async def hacer(self, accion: str):
        mensaje = {"enviar": "Compra enviada al proveedor.", "anular": "Compra anulada."}[accion]
        return await self._hacer("accion/", {"accion": accion}, mensaje)


class EditorCompra(ConLineas, Formulario, Sesion):
    RUTA: ClassVar = "/compras/"
    TITULOS: ClassVar = ("Nueva compra", "Editar compra")
    GUARDADO: ClassVar = "Compra guardada como borrador."
    CAMPOS: ClassVar = (
        Campo("proveedor", "Proveedor", "lista", True, fuente=("/proveedores/", "id", "nombre")),
        Campo("fecha_esperada", "Llegada esperada", "fecha"),
        Campo("notas", "Notas", "largo"),
    )

    def _valor_de(self, producto: dict) -> int:
        return producto.get("costo", 0)

    def _aviso_de(self, linea: Linea, cantidad: int) -> str:
        return "" if leer_entero(linea.valor) or not self.en_finanzas else "Falta el costo: con $0 no se puede guardar."

    @rx.event
    async def abrir(self):
        self.abierto = False
        self.lineas, self.productos, self.total = [], [], "$0"
        yield
        id = self._id_de_la_ruta()
        d, lineas = {}, []
        if id:
            r = await self._pedir("GET", f"/compras/{id}/")
            if not r.ok or r.datos["estado"] != "borrador":
                yield r.salida or rx.redirect(f"/compras/{id}" if r.ok else "/compras")
                return
            d = r.datos
            lineas = [
                ({**x, "id": x["producto"], "nombre": x["producto_str"], "disponible": 0}, x["cantidad"], x.get("costo", 0))
                for x in d["lineas"]
            ]
        else:
            # Desde "Por reponer" o la ficha del producto.
            producto = self.router.url.query_parameters.get("producto", "")
            if producto.isdigit():
                r = await self._pedir("GET", f"/productos/{producto}/")
                if r.ok:
                    p = r.datos
                    d = {"proveedor": p["proveedor"]}
                    # Lo justo para volver al doble del mínimo.
                    lineas = [(p, max(1, p["stock_minimo"] * 2 - p["disponible"] - p["por_llegar"]), None)]
        salida = await self._abrir(d)
        for p, n, costo in lineas:
            self._poner(p, n, costo)
        if salida is not None:
            yield salida

    def _ajustar(self, cuerpo: dict) -> dict:
        # Bodega no ve los costos: el backend usa el actual de cada producto.
        return {**cuerpo, "lineas": self._lineas_a_enviar("costo" if self.en_finanzas else None)}

    def _al_guardar(self, d: dict) -> list:
        return [rx.redirect(f"/compras/{d['id']}")]


class Recepciones(Listado, Sesion):
    RUTA: ClassVar = "/recepciones/"
    COLUMNAS: ClassVar = (
        Columna("compra", "Compra"),
        Columna("fecha", "Fecha"),
        Columna("proveedor", "Proveedor"),
        Columna("documento", "Documento"),
        Columna("productos", "Llegó"),
        Columna("unidades", "Unidades", der=True),
        Columna("usuario", "Recibió"),
    )
    FILTROS: ClassVar = (
        Filtro("proveedor", "Proveedor", fuente=("/proveedores/", "nombre", "nombre")),
        Filtro("fecha", "Fecha", fechas=True),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        dia_, _, hora = d["fecha"].partition(" ")
        return {
            "compra": num(d["compra"], ruta=f"/compras/{d['compra']}"),
            "fecha": num(dia_, hora),
            "proveedor": texto(d["proveedor_str"], d["proveedor_rut"]),
            "documento": num(d["documento"]) if d["documento"] else texto("Sin documento"),
            "productos": texto(d["productos"][0], " · ".join(d["productos"][1:3])),
            "unidades": cantidad(d["unidades"]),
            "usuario": texto(d["usuario"]),
        }


class Proveedores(Listado, Sesion):
    RUTA: ClassVar = "/proveedores/"
    COLUMNAS: ClassVar = (
        Columna("nombre", "Proveedor"),
        Columna("rut", "RUT"),
        Columna("contacto", "Contacto"),
        Columna("condicion", "Condición"),
        Columna("compras", "Compras", der=True),
        Columna("por_pagar", "Por pagar", der=True, costos=True),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (Filtro("activo", "Activo", (("true", "Activos"), ("false", "Desactivados"))),)

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return {
            "nombre": texto(d["nombre"], d["giro"]),
            "rut": num(d["rut"], "" if d["rut_correcto"] else "Revisar dígito"),
            "contacto": texto(d["contacto"] or d["email"], d["tel"]),
            "condicion": texto(condicion(d["condicion_pago"])),
            "compras": cantidad(d["compras"]),
            "por_pagar": monto(d.get("por_pagar")),
            "estado": celda_chip("Activo", "menta") if d["activo"] else celda_chip("Desactivado", "linea"),
        }


class FormProveedor(Formulario, Sesion):
    RUTA: ClassVar = "/proveedores/"
    TITULOS: ClassVar = ("Nuevo proveedor", "Editar proveedor")
    GUARDADO: ClassVar = "Proveedor guardado."
    CAMPOS: ClassVar = (
        Campo("rut", "RUT", obligatorio=True, ayuda="Con o sin puntos."),
        Campo("condicion_pago", "Días para pagarle", "numero", ayuda="0 es al contado.", inicial="0"),
        Campo("nombre", "Nombre", obligatorio=True, ancho=True),
        Campo("giro", "Giro"),
        Campo("contacto", "Persona de contacto"),
        Campo("tel", "Teléfono"),
        Campo("email", "Correo", "correo"),
        Campo("activo", "Proveedor activo", "marca", inicial="si"),
    )

    def _ajustar(self, cuerpo: dict) -> dict:
        return {**cuerpo, "condicion_pago": cuerpo["condicion_pago"] or 0}


# ── Páginas ────────────────────────────────────────────────────────────────


@pagina("/compras", "Órdenes de compra", "Compras", "Órdenes de compra", [Compras.cargar], [Compras.recargar])
def compras() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Compras",
            "Qué se pidió a cada proveedor y qué falta por llegar.",
            rx.cond(Sesion.en_bodega, boton_enlace("Nueva compra", "/compras/nueva")),
        ),
        listado(
            Compras,
            "Órdenes de compra",
            "proveedor, número o producto",
            (Accion("exportar_csv", "Exportar", "compras.csv", Sesion.en_finanzas),),
        ),
    )


def _dialogo_recepcion() -> rx.Component:
    R = Recepcion
    return rx.dialog.root(
        rx.dialog.content(
            rx.dialog.title("Registrar lo que llegó"),
            rx.dialog.description("Cambia la cantidad si no llegó todo. Con 0 no se recibe.", class_name="ayuda-dialogo"),
            rx.el.form(
                rx.foreach(
                    R.lineas,
                    lambda x: rx.el.label(
                        rx.el.span(x.nombre, rx.el.small(rx.Var.create("Faltan ") + x.faltan)),
                        rx.el.input(
                            name=rx.Var.create("linea-") + x.linea.to_string(),
                            default_value=x.faltan,
                            input_mode="numeric",
                            class_name="num corto",
                        ),
                        class_name="por-recibir",
                    ),
                ),
                rx.el.div(
                    rx.el.label(
                        rx.el.span("Guía o factura del proveedor", class_name="etiqueta"),
                        rx.el.input(name="documento", auto_complete="off"),
                        class_name="campo",
                    ),
                    rx.el.label(
                        rx.el.span("Notas", class_name="etiqueta"),
                        rx.el.input(name="notas", auto_complete="off"),
                        class_name="campo",
                    ),
                    class_name="campos",
                ),
                rx.cond(R.aviso != "", rx.el.p(R.aviso, class_name="error", role="alert")),
                rx.el.div(
                    boton("Cancelar", claro=True, on_click=R.cambiar(False)),
                    boton("Recibir", type="submit", disabled=R.guardando),
                    class_name="botones pie-dialogo",
                ),
                on_submit=R.guardar,
            ),
            max_width="560px",
        ),
        open=R.abierta,
        on_open_change=R.cambiar,
    )


@pagina("/compras/[id]", "Compra", "Compras", "Órdenes de compra", [FichaCompra.cargar], [FichaCompra.recargar])
def ficha() -> rx.Component:
    F = FichaCompra
    numero = F.id_compra.to_string()
    return rx.fragment(
        mientras_carga(
            F,
            cabeza(
                rx.Var.create("Compra ") + numero,
                F.bajada,
                chip(F.situacion.p, F.situacion.tono),
                rx.cond(
                    F.puede_eliminar,
                    confirmar(boton("Eliminar", claro=True), "Eliminar borrador", "No se puede deshacer.", "Eliminar", F.eliminar),
                ),
                rx.cond(
                    F.puede_anular,
                    confirmar(
                        boton("Anular", claro=True), "Anular compra", "No se puede deshacer.", "Anular compra", F.hacer("anular")
                    ),
                ),
                rx.cond(F.puede_editar, boton_enlace("Editar", rx.Var.create("/compras/") + numero + "/editar", claro=True)),
                rx.cond(F.puede_pagar, boton("Registrar pago", claro=True, on_click=FormPagoProveedor.para_compra(F.id_compra))),
                rx.cond(F.puede_enviar, boton("Enviar al proveedor", on_click=F.hacer("enviar"), disabled=F.ocupado)),
                rx.cond(F.puede_recibir, boton("Recibir", on_click=Recepcion.abrir(F.id_compra))),
                volver=("Compras", "/compras"),
            ),
            rx.el.p(
                F.siguiente,
                rx.cond(
                    F.sin_costo != "",
                    rx.fragment(
                        " Falta el costo de ",
                        rx.el.b(F.sin_costo),
                        ". ",
                        rx.cond(
                            F.es_admin,
                            enlace("Completar costos", ruta=rx.Var.create("/compras/") + numero + "/editar", class_name="enlace"),
                            "Administración tiene que completarlo antes de enviarla.",
                        ),
                    ),
                ),
                class_name="nota",
            ),
            rx.el.div(
                caja("Compra", datos(F.datos), rx.cond(F.notas != "", rx.el.p(F.notas, class_name="notas"))),
                rx.cond(
                    F.en_finanzas,
                    caja("Cuentas", datos(F.cuentas), extra=rx.cond(F.pago.p != "", chip(F.pago.p, F.pago.tono))),
                ),
                class_name="g2",
            ),
            caja(
                "Productos",
                rx.cond(
                    F.en_finanzas,
                    tabla_simple(("Producto", "Cantidad", "Recibido", "Costo", "Subtotal"), F.lineas, (1, 3, 4)),
                    tabla_simple(("Producto", "Cantidad", "Recibido"), F.lineas, (1,)),
                ),
                clase="con-tabla",
            ),
            rx.el.div(
                caja("Recepciones", renglones(F.recepciones, "Todavía no llega nada.")),
                rx.cond(F.en_finanzas, caja("Pagos al proveedor", renglones(F.pagos, "Todavía no se le paga."))),
                class_name="g2",
            ),
        ),
        _dialogo_recepcion(),
        dialogo(FormPagoProveedor),
    )


def _editor() -> rx.Component:
    E = EditorCompra
    return rx.fragment(
        cabeza(E.titulo, "Queda como borrador hasta que administración la envíe.", volver=("Compras", "/compras")),
        rx.cond(
            E.abierto,
            rx.el.form(
                caja("Proveedor", rx.el.div(*[campo(E, c) for c in E.CAMPOS], class_name="campos")),
                caja("Productos", editor_de_lineas(E, "Costo", con_valor=E.en_finanzas, con_total=E.en_finanzas)),
                pie_de_editor(E, "/compras", "Guardar borrador", con_total=E.en_finanzas),
                on_submit=E.guardar,
                custom_attrs={"noValidate": True},
                class_name="editor",
            ),
        ),
    )


@pagina("/compras/nueva", "Nueva compra", "Compras", "Órdenes de compra", [EditorCompra.abrir], [])
def nueva() -> rx.Component:
    return _editor()


@pagina("/compras/[id]/editar", "Editar compra", "Compras", "Órdenes de compra", [EditorCompra.abrir], [])
def editar() -> rx.Component:
    return _editor()


@pagina("/compras/recepciones", "Recepciones", "Compras", "Recepciones", [Recepciones.cargar], [Recepciones.recargar])
def recepciones() -> rx.Component:
    return rx.fragment(
        cabeza("Recepciones", "Lo que llegó de cada compra, cuándo y quién lo recibió."),
        listado(Recepciones, "Recepciones", "proveedor o documento", seleccionable=False),
    )


@pagina("/compras/proveedores", "Proveedores", "Compras", "Proveedores", [Proveedores.cargar], [Proveedores.recargar])
def proveedores() -> rx.Component:
    comunes = {"nombre": "Proveedores", "buscar": "nombre, RUT, contacto o correo", "seleccionable": False}
    return rx.fragment(
        cabeza(
            "Proveedores",
            "A quién le compras y en qué condiciones.",
            rx.cond(Sesion.en_bodega, boton("Nuevo proveedor", on_click=FormProveedor.nuevo)),
        ),
        rx.cond(
            Sesion.en_bodega,
            listado(Proveedores, al_abrir=FormProveedor.editar, **comunes),
            listado(Proveedores, **comunes),
        ),
        dialogo(FormProveedor),
    )
