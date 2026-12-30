"""Cómo se llama y de qué color es cada estado que devuelve la API."""

COMPRA = {
    "borrador": ("Borrador", "linea"),
    "enviada": ("Enviada", "cielo"),
    "parcial": ("Recibida en parte", "arena"),
    "recibida": ("Recibida", "menta"),
    "anulada": ("Anulada", "linea"),
}
PEDIDO = {
    "borrador": ("Borrador", "linea"),
    "confirmado": ("Confirmado", "cielo"),
    "preparado": ("Preparado", "lila"),
    "despachado": ("Despachado", "cielo"),
    "entregado": ("Entregado", "menta"),
    "anulado": ("Anulado", "linea"),
}
DESPACHO = {
    "programado": ("Programado", "lila"),
    "en_ruta": ("En ruta", "cielo"),
    "entregado": ("Entregado", "menta"),
    "no_entregado": ("No entregado", "rosa"),
    "anulado": ("Anulado", "linea"),
}
PAGO = {
    "pagado": ("Pagado", "menta"),
    "parcial": ("Parcial", "arena"),
    "pendiente": ("Pendiente", "arena"),
    "vencido": ("Vencido", "rosa"),
}
COBRO = {
    "asociado": ("Asociado", "menta"),
    "sin_pedido": ("Sin pedido", "arena"),
    "sin_cliente": ("Sin cliente", "rosa"),
    "rechazada": ("Rechazada", "linea"),
}
# Un pago en línea que no está, o ya no está, entre los pagos del pedido.
WEBPAY = {
    "confirmando": ("Por confirmar", "arena"),
    "por_revisar": ("Por confirmar", "arena"),
    "reembolsando": ("Reembolso por confirmar", "arena"),
    "reembolsada": ("Reembolsado", "linea"),
}
MOVIMIENTO = {
    "entrada": ("Entrada", "menta"),
    "salida": ("Salida", "cielo"),
    "ajuste": ("Ajuste", "arena"),
}
UNIDAD = {"unidad": "Unidad", "caja": "Caja", "metro": "Metro", "saco": "Saco"}
TIPO_CLIENTE = {"empresa": "Empresa", "persona": "Persona"}
MEDIOS = ("Efectivo", "Transferencia", "Tarjeta", "Cheque")


def opciones(tabla: dict) -> tuple[tuple[str, str], ...]:
    return tuple((k, v if isinstance(v, str) else v[0]) for k, v in tabla.items())
