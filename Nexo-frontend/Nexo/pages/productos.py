"""Catálogo, inventario y categorías."""
from typing import ClassVar

import reflex as rx

from ..components.formulario import dialogo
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
    tabla_simple,
)
from ..config.estados import MOVIMIENTO, UNIDAD, opciones
from ..states.ficha import Ficha
from ..states.formulario import Campo, Formulario
from ..states.listado import Accion, Columna, Filtro, Listado
from ..states.sesion import Sesion
from ..utils.formato import fecha, miles, pesos
from ..utils.vista import Celda, Dato, Fila, cantidad, estado, monto, num, texto
from ..utils.vista import chip as celda_chip

CATEGORIA = Filtro("categoria", "Categoría", fuente=("/categorias/", "nombre", "nombre"))


def celda_de_stock(d: dict) -> Celda:
    if not d["activo"]:
        return celda_chip("Desactivado", "linea")
    if d["por_reponer"]:
        return celda_chip("Por reponer", "rosa")
    if d["disponible"] <= 0:
        return celda_chip("Sin disponible", "arena")
    return celda_chip("Disponible", "menta")


class Productos(Listado, Sesion):
    RUTA: ClassVar = "/productos/"
    COLUMNAS: ClassVar = (
        Columna("codigo", "Código"),
        Columna("nombre", "Producto"),
        Columna("categoria", "Categoría"),
        Columna("costo", "Costo", der=True, costos=True),
        Columna("precio", "Precio", der=True),
        Columna("stock", "En bodega", der=True),
        Columna("reservado", "Reservado", der=True),
        Columna("disponible", "Disponible", der=True),
        Columna("por_llegar", "Por llegar", der=True),
        Columna("proveedor", "Proveedor"),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (
        CATEGORIA,
        Filtro("stock", "Stock", (("reponer", "Por reponer"), ("disponible", "Disponible"), ("agotado", "Sin disponible"))),
        Filtro("activo", "Activo", (("true", "Activos"), ("false", "Desactivados"))),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return {
            "codigo": num(d["codigo"], UNIDAD[d["unidad"]], f"/productos/{d['id']}"),
            "nombre": texto(d["nombre"], d["marca"], f"/productos/{d['id']}"),
            "categoria": texto(d["categoria_str"]),
            "costo": monto(d.get("costo"), "Promedio"),
            "precio": monto(d["precio"], f"Margen {d['margen']} %" if d.get("margen") is not None else ""),
            "stock": cantidad(d["stock"], f"Mínimo {miles(d['stock_minimo'])}"),
            "reservado": cantidad(d["reservado"]),
            "disponible": cantidad(d["disponible"]),
            "por_llegar": cantidad(d["por_llegar"], fecha(d["llega"], "")),
            "proveedor": texto(d["proveedor_str"]),
            "estado": celda_de_stock(d),
        }

    def _pie(self, totales: dict) -> tuple[str, str]:
        return ("En bodega, al costo", pesos(totales["al_costo"])) if "al_costo" in totales else ("", "")


class FormProducto(Formulario, Sesion):
    RUTA: ClassVar = "/productos/"
    TITULOS: ClassVar = ("Nuevo producto", "Editar producto")
    GUARDADO: ClassVar = "Producto guardado."
    CAMPOS: ClassVar = (
        Campo("codigo", "Código", obligatorio=True),
        Campo("unidad", "Se vende por", "lista", True, opciones(UNIDAD), inicial="unidad"),
        Campo("nombre", "Nombre", obligatorio=True, ancho=True),
        Campo("marca", "Marca"),
        Campo("categoria", "Categoría", "lista", True, fuente=("/categorias/", "id", "nombre")),
        Campo("proveedor", "Proveedor habitual", "lista", fuente=("/proveedores/", "id", "nombre")),
        Campo("precio", "Precio de venta", "numero", True),
        Campo("stock_minimo", "Stock mínimo", "numero", ayuda="Con esto o menos aparece por reponer.", inicial="0"),
        Campo("activo", "Se puede vender", "marca", inicial="si"),
    )

    def _ajustar(self, cuerpo: dict) -> dict:
        return {**cuerpo, "stock_minimo": cuerpo["stock_minimo"] or 0}

    def _al_guardar(self, d: dict) -> list:
        return self._refrescar() if self.editando else [rx.redirect(f"/productos/{d['id']}")]


class FormAjuste(Formulario, Sesion):
    RUTA: ClassVar = "/movimientos/"
    TITULOS: ClassVar = ("Ajustar stock", "")
    GUARDADO: ClassVar = "Stock ajustado."
    CAMPOS: ClassVar = (
        Campo("cantidad", "Cantidad", "numero", True, ayuda="Con signo menos si falta: -3."),
        Campo("motivo", "Motivo", obligatorio=True, ayuda="Conteo, merma, pérdida…"),
    )

    @rx.event
    async def abrir(self, producto: int):
        return await self._abrir(producto=producto)


class FichaProducto(Ficha, Sesion):
    RUTA: ClassVar = "/productos/"
    LISTADO: ClassVar = "/productos"

    titulo: str = ""
    bajada: str = ""
    situacion: Celda = Celda()
    datos: list[Dato] = []
    movimientos: list[Fila] = []

    @rx.var
    def id_producto(self) -> int:
        return self._datos.get("id", 0)

    async def _armar(self, d: dict):
        self.titulo = d["nombre"]
        self.bajada = " · ".join(filter(None, (d["codigo"], d["marca"], d["categoria_str"])))
        self.situacion = celda_de_stock(d)
        self.datos = [
            Dato("En bodega", miles(d["stock"])),
            Dato("Reservado", miles(d["reservado"])),
            Dato("Disponible", miles(d["disponible"])),
            Dato("Por llegar", " · ".join(filter(None, (miles(d["por_llegar"]), fecha(d["llega"], ""))))),
            Dato("Mínimo", miles(d["stock_minimo"])),
            Dato("Se vende por", UNIDAD[d["unidad"]]),
            Dato("Precio", pesos(d["precio"])),
            *(
                (Dato("Costo promedio", pesos(d["costo"])), Dato("Margen", f"{d['margen'] or 0} %"))
                if "costo" in d
                else ()
            ),
            Dato("Proveedor", d["proveedor_str"] or "Sin proveedor"),
        ]
        r = await self._pedir("GET", "/movimientos/", {"producto": d["id"], "page_size": 15})
        if r.ok:
            self.movimientos = [
                Fila(m["id"], "", list(celdas_de_movimiento(m, con_producto=False).values()))
                for m in r.datos["results"]
            ]
            for fila in self.movimientos:
                for celda in fila.celdas:
                    celda.ruta = self._si_puede(celda.ruta)
        return r.salida


def celdas_de_movimiento(m: dict, con_producto: bool = True) -> dict[str, Celda]:
    ruta = f"/compras/{m['compra']}" if m["compra"] else f"/pedidos/{m['pedido']}" if m["pedido"] else ""
    signo = "+" if m["cantidad"] > 0 else ""
    dia, _, hora = m["fecha"].partition(" ")
    celdas = {
        "fecha": num(dia, hora),
        "producto": texto(m["producto_str"], m["codigo"], f"/productos/{m['producto']}"),
        "tipo": estado(MOVIMIENTO, m["tipo"]),
        "cantidad": Celda(f"{signo}{miles(m['cantidad'])}", tipo="num", der=True),
        "stock": cantidad(m["stock_resultante"]),
        "motivo": texto(m["motivo"], ruta=ruta),
        "usuario": texto(m["usuario"]),
    }
    if not con_producto:
        del celdas["producto"]
    return celdas


class Movimientos(Listado, Sesion):
    RUTA: ClassVar = "/movimientos/"
    COLUMNAS: ClassVar = (
        Columna("fecha", "Fecha"),
        Columna("producto", "Producto"),
        Columna("tipo", "Tipo"),
        Columna("cantidad", "Cantidad", der=True),
        Columna("stock", "Quedó en", der=True),
        Columna("motivo", "Motivo"),
        Columna("usuario", "Quién"),
    )
    FILTROS: ClassVar = (
        Filtro("tipo", "Tipo", opciones(MOVIMIENTO)),
        CATEGORIA,
        Filtro("fecha", "Fecha", fechas=True),
    )

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return celdas_de_movimiento(d)


class Categorias(Listado, Sesion):
    RUTA: ClassVar = "/categorias/"
    COLUMNAS: ClassVar = (
        Columna("nombre", "Categoría"),
        Columna("productos", "Productos", der=True),
        Columna("estado", "Estado"),
    )
    FILTROS: ClassVar = (Filtro("activo", "Activa", (("true", "Activas"), ("false", "Desactivadas"))),)

    def _celdas(self, d: dict) -> dict[str, Celda]:
        return {
            "nombre": texto(d["nombre"]),
            "productos": cantidad(d["productos"]),
            "estado": celda_chip("Activa", "menta") if d["activo"] else celda_chip("Desactivada", "linea"),
        }


class FormCategoria(Formulario, Sesion):
    RUTA: ClassVar = "/categorias/"
    TITULOS: ClassVar = ("Nueva categoría", "Editar categoría")
    GUARDADO: ClassVar = "Categoría guardada."
    CAMPOS: ClassVar = (
        Campo("nombre", "Nombre", obligatorio=True, ancho=True),
        Campo("activo", "Se puede usar", "marca", inicial="si"),
    )

    @rx.event
    async def eliminar(self):
        r = await self._pedir("DELETE", f"/categorias/{self._id}/")
        if r.salida:
            return r.salida
        if not r.ok:
            self.aviso = r.mensaje
            return None
        self.abierto = False
        return [rx.toast.success("Categoría eliminada."), *self._refrescar()]


# ── Páginas ────────────────────────────────────────────────────────────────


@pagina("/productos", "Catálogo", "Productos", "Catálogo", [Productos.cargar], [Productos.recargar])
def catalogo() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Productos",
            "Lo que vendes, su precio y cuánto queda en bodega.",
            rx.cond(Sesion.en_bodega, boton("Nuevo producto", on_click=FormProducto.nuevo)),
        ),
        listado(Productos, "Productos", "nombre, código o marca", (Accion("exportar_csv", "Exportar", "productos.csv"),)),
        dialogo(FormProducto),
    )


@pagina("/productos/[id]", "Producto", "Productos", "Catálogo", [FichaProducto.cargar], [FichaProducto.recargar])
def ficha() -> rx.Component:
    F = FichaProducto
    return rx.fragment(
        mientras_carga(
            F,
            cabeza(
                F.titulo,
                F.bajada,
                chip(F.situacion.p, F.situacion.tono),
                rx.cond(
                    F.en_bodega,
                    rx.fragment(
                        boton("Ajustar stock", claro=True, on_click=FormAjuste.abrir(F.id_producto)),
                        boton_enlace("Comprar", rx.Var.create("/compras/nueva?producto=") + F.id_producto.to_string(), claro=True),
                        boton("Editar", on_click=FormProducto.editar(F.id_producto)),
                    ),
                ),
                rx.cond(
                    F.es_admin,
                    confirmar(
                        boton("Eliminar", claro=True),
                        "Eliminar producto",
                        "Solo se puede si nunca tuvo compras, pedidos ni movimientos.",
                        "Eliminar",
                        F.eliminar,
                    ),
                ),
                volver=("Catálogo", "/productos"),
            ),
            caja("Existencias y precio", datos(F.datos), clase="doble"),
            caja(
                "Últimos movimientos",
                rx.cond(
                    F.movimientos.length() > 0,
                    tabla_simple(
                        ("Fecha", "Tipo", "Cantidad", "Quedó en", "Motivo", "Quién"), F.movimientos, (2, 3)
                    ),
                    rx.el.p("Sin movimientos.", class_name="vacio"),
                ),
                clase="con-tabla",
            ),
        ),
        dialogo(FormProducto),
        dialogo(FormAjuste, ancho="460px"),
    )


@pagina("/productos/inventario", "Inventario", "Productos", "Inventario", [Movimientos.cargar], [Movimientos.recargar])
def inventario() -> rx.Component:
    return rx.fragment(
        cabeza("Inventario", "Todo lo que entró, salió o se ajustó, y quién lo hizo."),
        listado(
            Movimientos,
            "Movimientos de inventario",
            "producto, código o motivo",
            (Accion("exportar_csv", "Exportar", "movimientos.csv", Sesion.en_bodega),),
        ),
    )


@pagina("/productos/categorias", "Categorías", "Productos", "Categorías", [Categorias.cargar], [Categorias.recargar])
def categorias() -> rx.Component:
    return rx.fragment(
        cabeza(
            "Categorías",
            "El rubro de la distribuidora se define aquí.",
            rx.cond(Sesion.en_bodega, boton("Nueva categoría", on_click=FormCategoria.nuevo)),
        ),
        rx.cond(
            Sesion.en_bodega,
            listado(Categorias, "Categorías", "nombre", al_abrir=FormCategoria.editar, seleccionable=False),
            listado(Categorias, "Categorías", "nombre", seleccionable=False),
        ),
        dialogo(
            FormCategoria,
            rx.cond(
                FormCategoria.editando & Sesion.es_admin,
                rx.el.button("Eliminar categoría", on_click=FormCategoria.eliminar, type="button", class_name="ver rojo"),
            ),
            ancho="460px",
        ),
    )
