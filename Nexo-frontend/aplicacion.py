"""
La aplicación que sirve granian (`servir.py`), con el protocolo que usó el
visitante. El proxy recibe HTTPS y habla con nosotros en HTTP: sin esto, al
agregar la barra final (`/pedidos` → `/pedidos/`) se redirigía a `http://`.

Reflex entrega las rutas con parámetro con un 404, aunque se vean bien. El
enlace de pago sale de Nexo: con ese 404, un chat o un correo lo darían por roto.
"""
from Nexo.Nexo import app


def crear():
    nexo = app()

    async def servir(scope, receive, send):
        if scope["type"] == "http" and (b"x-forwarded-proto", b"https") in scope["headers"]:
            scope = {**scope, "scheme": "https"}

        async def responder(mensaje):
            if mensaje["type"] == "http.response.start" and mensaje["status"] == 404:
                mensaje = {**mensaje, "status": 200}
            await send(mensaje)

        pago = scope["type"] == "http" and scope["path"].startswith("/pagar/")
        await nexo(scope, receive, responder if pago else send)

    return servir
