import reflex as rx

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
    head_components=[rx.el.script(src="/tema-claro.js")],
)
