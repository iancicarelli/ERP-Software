import reflex as rx
from starlette.applications import Starlette
from starlette.routing import Route

# Importar una página la registra: `@pagina` y `@rx.page` ya traen su ruta y su
# `on_load`. No se agregan además con `app.add_page()`.
from .pages import (  # noqa: F401
    clientes,
    compras,
    despachos,
    error,
    finanzas,
    inicio,
    login,
    metricas,
    pagar,
    pedidos,
    productos,
    usuarios,
)

app = rx.App(
    theme=rx.theme(
        appearance="light",
        has_background=True,
        # Los valores de estas dos escalas son los de `assets/estilos.css`.
        accent_color="green",
        gray_color="slate",
        radius="large",
    ),
    html_lang="es",
    stylesheets=["/estilos.css"],
    # Transbank devuelve al cliente aquí, y a veces con un POST: una página no lo recibe.
    api_transformer=Starlette(routes=[Route("/pagar/retorno", pagar.volver, methods=["GET", "POST"])]),
    head_components=[rx.el.script(src="/tema-claro.js")],
)
