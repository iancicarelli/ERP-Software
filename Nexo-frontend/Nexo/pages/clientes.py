"""Clientes y sus direcciones."""
from typing import ClassVar
from urllib.parse import quote

import reflex as rx

from ..components.formulario import dialogo
from ..components.listado import listado
from ..components.pagina import pagina
from ..components.piezas import (
    boton,
    boton_enlace,
    cabeza,
    caja,
    confirmar,
    datos,
    mientras_carga,
    tabla_simple,
)
from ..config.estados import PAGO, PEDIDO, TIPO_CLIENTE, opciones
from ..states.ficha import Ficha
from ..states.formulario import Campo, Formulario
from ..states.listado import Accion, Columna, Filtro, Listado
from ..states.sesion import Sesion
from ..utils.formato import fecha, pesos, plural
from ..utils.vista import Celda, Dato, Fila, cantidad, chip, dia, estado, monto, num, texto


def condicion(dias: int) -> str:
    return f"A {dias} días" if dias else "Al contado"


class Clientes(Listado, Sesion):
    RUTA: ClassVar = "/clientes/"
    COLUMNAS: ClassVar = (
        Columna("rut", "RUT"),
        Columna("nombre", "Cliente"),
        Columna("contacto", "Contacto"),
        Columna("comuna", "Comuna"),
        Columna("vendedor", "Vendedor"),
        Columna("pedidos", "Pedidos", der=True),
        Columna("comprado", "Comprado en el año", der=True),
        Columna("ultimo", "Último pedido"),
        Columna("deuda", "Deuda", der=True),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (
        Filtro("tipo", "Tipo", opciones(TIPO_CLIENTE)),
        Filtro("sector", "Comuna", fuente=("/sectores/", "sector", "sector")),
        Filtro("deuda", "Deuda", (("con_deuda", "Con deuda"), ("vencida", "Deuda vencida"), ("al_dia", "Al día"))),
        Filtro("vendedor", "Vendedor", fuente=("/vendedores/", "id", "nombre")),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        ruta = f"/clientes/{d['id']}"
        return {
            "rut": num(d["rut"], TIPO_CLIENTE[d["tipo"]], ruta),
            "nombre": texto(d["nombre"], d["giro"], ruta),
            "contacto": texto(d["contacto"] or d["email"], d["tel"]),
            "comuna": texto(d["comuna"] or "Sin comuna", plural(d["direcciones"], "dirección", "direcciones")),
            "vendedor": texto(d["vendedor_str"]),
            "pedidos": cantidad(d["pedidos"]),
            "comprado": monto(d["comprado"]),
            "ultimo": num(fecha(d["ultimo_pedido"], ""), d["ultimo_pedido_id"], f"/pedidos/{d['ultimo_pedido_id']}")
            if d["ultimo_pedido"]
            else texto("Sin pedidos"),
            "deuda": monto(d["deuda"], f"{pesos(d['vencida'])} vencido" if d["deuda"] else ""),
            "estado": situacion(d, condicion(d["condicion_pago"])),
        }

    def _pie(self, totales: dict) -> tuple[str, str]:
        return "Por cobrar", pesos(totales.get("por_cobrar", 0))


def situacion(d: dict, detalle: str = "") -> Celda:
    if not d["activo"]:
        return chip("Desactivado", "linea")
    return chip("Con deuda", "rosa", detalle) if d["deuda"] else chip("Al día", "menta", detalle)


class FormCliente(Formulario, Sesion):
    RUTA: ClassVar = "/clientes/"
    TITULOS: ClassVar = ("Nuevo cliente", "Editar cliente")
    GUARDADO: ClassVar = "Cliente guardado."
    CAMPOS: ClassVar = (
        Campo("rut", "RUT", obligatorio=True, ayuda="Con o sin puntos."),
        Campo("tipo", "Tipo", "lista", True, opciones(TIPO_CLIENTE), inicial="empresa"),
        Campo("nombre", "Nombre o razón social", obligatorio=True, ancho=True),
        Campo("giro", "Giro"),
        Campo("contacto", "Persona de contacto"),
        Campo("tel", "Teléfono"),
        Campo("email", "Correo", "correo"),
        Campo("condicion_pago", "Días para pagar", "numero", ayuda="0 es al contado.", inicial="0"),
        Campo("vendedor", "Vendedor a cargo", "lista", fuente=("/vendedores/", "id", "nombre")),
        Campo("notas", "Notas", "largo"),
        Campo("activo", "Cliente activo", "marca", inicial="si"),
    )

    def _ajustar(self, cuerpo: dict) -> dict:
        return {**cuerpo, "condicion_pago": cuerpo["condicion_pago"] or 0}

    def _al_guardar(self, d: dict) -> list:
        eventos = self._refrescar() if self.editando else [rx.redirect(f"/clientes/{d['id']}")]
        # Se guarda igual: hay documentos extranjeros y RUT mal escritos de origen.
        if not d["rut_correcto"]:
            eventos.append(rx.toast.warning("El dígito verificador del RUT no coincide. Revísalo."))
        return eventos


class FormDireccion(Formulario, Sesion):
    RUTA: ClassVar = "/direcciones/"
    TITULOS: ClassVar = ("Nueva dirección", "Editar dirección")
    GUARDADO: ClassVar = "Dirección guardada."
    CAMPOS: ClassVar = (
        Campo("direccion", "Dirección", obligatorio=True, ancho=True),
        Campo("sector", "Comuna", "lista", fuente=("/sectores/", "id", "sector"), ayuda="Define la zona de reparto."),
        Campo("sucursal", "Nombre del lugar", ayuda="Casa matriz, bodega…"),
        Campo("coordenadas", "Coordenadas", ayuda="Latitud, longitud. Abren el mapa del repartidor."),
        Campo("principal", "Es la dirección principal", "marca"),
        Campo("activo", "En uso", "marca", inicial="si"),
    )

    @rx.event
    async def para(self, cliente: int):
        return await self._abrir(cliente=cliente)

    @rx.event
    async def editar(self, id: int):
        r = await self._pedir("GET", f"/direcciones/{id}/")
        if not r.ok:
            return r.salida or rx.toast.error(r.mensaje)
        return await self._abrir(r.datos, cliente=r.datos["cliente"])


class FichaCliente(Ficha, Sesion):
    RUTA: ClassVar = "/clientes/"
    LISTADO: ClassVar = "/clientes"

    titulo: str = ""
    bajada: str = ""
    aviso_rut: bool = False
    puede_pedir: bool = False
    situacion: Celda = Celda()
    resumen: list[Dato] = []
    datos: list[Dato] = []
    notas: str = ""
    direcciones: list[Fila] = []
    pedidos: list[Fila] = []
    ver_pedidos: str = ""

    @rx.var
    def id_cliente(self) -> int:
        return self._datos.get("id", 0)

    async def _armar(self, d: dict):
        self.titulo = d["nombre"]
        self.bajada = " · ".join(filter(None, (d["rut"], TIPO_CLIENTE[d["tipo"]], d["giro"])))
        self.ver_pedidos = f"/pedidos?search={quote(d['nombre'], safe='')}"
        self.aviso_rut = not d["rut_correcto"]
        self.situacion = situacion(d)
        self.puede_pedir = self.vende and d["activo"]
        self.notas = d["notas"] or ""
        self.resumen = [
            Dato("Deuda", pesos(d["deuda"])),
            Dato("Vencida", pesos(d["vencida"])),
            Dato("Comprado en el año", pesos(d["comprado"])),
            Dato("Pedidos", str(d["pedidos"])),
        ]
        self.datos = [
            Dato("Contacto", d["contacto"] or "Sin contacto"),
            Dato("Teléfono", d["tel"] or "Sin teléfono", f"tel:{d['tel'].replace(' ', '')}" if d["tel"] else ""),
            Dato("Correo", d["email"] or "Sin correo", f"mailto:{d['email']}" if d["email"] else ""),
            Dato("Condición de pago", condicion(d["condicion_pago"])),
            Dato("Vendedor", d["vendedor_str"] or "Sin vendedor"),
            Dato("Cliente desde", fecha(d["fecha_creacion"])),
        ]
        dirs = await self._pedir("GET", "/direcciones/", {"cliente_id": d["id"], "page_size": 100})
        if dirs.salida:
            return dirs.salida
        self.direcciones = [
            Fila(
                x["id"],
                x["direccion"],
                [
                    texto(x["direccion"], x["sucursal"]),
                    texto(x["sector_str"] or "Sin comuna", x["sector_zona"]),
                    chip("Principal", "menta")
                    if x["principal"]
                    else texto("" if x["activo"] else "En desuso"),
                ],
            )
            for x in (dirs.datos["results"] if dirs.ok else [])
        ]
        pedidos = await self._pedir("GET", "/pedidos/", {"cliente_id": d["id"], "page_size": 15})
        self.pedidos = [
            Fila(
                p["id"],
                "",
                [
                    num(p["id"], fecha(p["fecha"]), f"/pedidos/{p['id']}"),
                    texto(p["lineas"][0]["producto_str"], plural(p["unidades"], "unidad", "unidades")),
                    dia(p["fecha_comprometida"]),
                    monto(p["total"], f"Debe {pesos(p['saldo'])}" if p["saldo"] else ""),
                    estado(PAGO, p["pago"]),
                    estado(PEDIDO, p["estado"]),
                ],
            )
            for p in (pedidos.datos["results"] if pedidos.ok else [])
        ]
        return pedidos.salida


@pagina("/clientes", "Clientes", "Clientes", cargar=[Clientes.cargar], recargar=[Clientes.recargar])
def clientes() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Clientes",
            "Personas y empresas que te compran.",
            rx.cond(Sesion.vende, boton("Nuevo cliente", on_click=FormCliente.nuevo)),
        ),
        listado(
            Clientes,
            "Clientes",
            "nombre, RUT, correo o teléfono",
            (Accion("exportar_csv", "Exportar", "clientes.csv", Sesion.en_finanzas),),
        ),
        dialogo(FormCliente),
    )


@pagina("/clientes/[id]", "Cliente", "Clientes", cargar=[FichaCliente.cargar], recargar=[FichaCliente.recargar])
def ficha() -> rx.Component:
    from ..components.piezas import chip as pieza_chip

    F = FichaCliente
    return rx.fragment(
        mientras_carga(
            F,
            cabeza(
                F.titulo,
                F.bajada,
                pieza_chip(F.situacion.p, F.situacion.tono),
                rx.cond(
                    F.vende,
                    boton("Editar", claro=True, on_click=FormCliente.editar(F.id_cliente)),
                ),
                rx.cond(
                    F.puede_pedir,
                    boton_enlace("Nuevo pedido", rx.Var.create("/pedidos/nuevo?cliente=") + F.id_cliente.to_string()),
                ),
                rx.cond(
                    F.es_admin,
                    confirmar(
                        boton("Eliminar", claro=True),
                        "Eliminar cliente",
                        "Se eliminan también sus direcciones. Con pedidos no se puede: desactívalo.",
                        "Eliminar",
                        F.eliminar,
                    ),
                ),
                volver=("Clientes", "/clientes"),
            ),
            rx.cond(
                F.aviso_rut,
                rx.el.p("El dígito verificador del RUT no coincide. Revisa si está bien escrito.", class_name="nota"),
            ),
            rx.el.div(
                caja("Cuenta", datos(F.resumen)),
                caja("Datos", datos(F.datos), rx.cond(F.notas != "", rx.el.p(F.notas, class_name="notas"))),
                class_name="g2",
            ),
            caja(
                "Direcciones",
                rx.cond(
                    F.direcciones.length() > 0,
                    rx.el.div(
                        rx.foreach(
                            F.direcciones,
                            lambda f: rx.el.div(
                                rx.el.div(
                                    rx.cond(
                                        F.vende,
                                        rx.el.button(
                                            f.celdas[0].p, on_click=FormDireccion.editar(f.id), type="button", class_name="enlace"
                                        ),
                                        rx.el.p(f.celdas[0].p),
                                    ),
                                    rx.el.small(f.celdas[0].d),
                                ),
                                rx.el.div(
                                    rx.cond(
                                        f.celdas[2].tipo == "chip",
                                        pieza_chip(f.celdas[2].p, f.celdas[2].tono),
                                        f.celdas[2].p,
                                    ),
                                    rx.el.small(f.celdas[1].p, " ", f.celdas[1].d),
                                ),
                                class_name="renglon",
                            ),
                        )
                    ),
                    rx.el.p("Sin direcciones. Hace falta una para despacharle.", class_name="vacio"),
                ),
                extra=rx.cond(
                    F.vende,
                    rx.el.button("Agregar dirección", on_click=FormDireccion.para(F.id_cliente), type="button", class_name="ver"),
                ),
            ),
            caja(
                "Pedidos",
                rx.cond(
                    F.pedidos.length() > 0,
                    tabla_simple(("Pedido", "Productos", "Comprometido", "Total", "Pago", "Estado"), F.pedidos, (3,)),
                    rx.el.p("Todavía no compra.", class_name="vacio"),
                ),
                ruta=F.ver_pedidos,
                clase="con-tabla",
            ),
        ),
        dialogo(FormCliente),
        dialogo(FormDireccion),
    )
