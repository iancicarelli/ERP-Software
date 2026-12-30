"""
La aplicación que sirve granian (`servir.py`), con el protocolo que usó el
visitante. El proxy recibe HTTPS y habla con nosotros en HTTP: sin esto, al
agregar la barra final (`/pedidos` → `/pedidos/`) se redirigía a `http://`.
"""
from Nexo.Nexo import app


def crear():
    nexo = app()

    async def servir(scope, receive, send):
        if scope["type"] == "http" and (b"x-forwarded-proto", b"https") in scope["headers"]:
            scope = {**scope, "scheme": "https"}
        await nexo(scope, receive, send)

    return servir
