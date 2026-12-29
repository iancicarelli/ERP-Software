"""
Qué pantallas abre cada rol.

Esto solo evita mostrar pantallas que darían error: el que autoriza es el
backend, con `@Roles()` en cada ruta (la tabla está en `auth/permisos.spec.ts`).
"""

ADMIN = frozenset({"admin"})
FINANZAS = frozenset({"admin", "finanzas"})
EDITAN = frozenset({"admin", "vendedor"})
SIN_TECNICO = frozenset({"admin", "finanzas", "vendedor"})

NOMBRES_DE_ROL = {
    "admin": "Administrador",
    "finanzas": "Finanzas",
    "vendedor": "Vendedor",
    "tecnico": "Técnico",
}

# Las rutas que no están acá las abre cualquiera que haya entrado.
RUTAS_RESTRINGIDAS = {
    "/": SIN_TECNICO,
    "/metrics": SIN_TECNICO,
    "/tickets": SIN_TECNICO,
    "/payments": SIN_TECNICO,
    "/transfers": SIN_TECNICO,
    "/client/add": EDITAN,
    "/direction/add": EDITAN,
    "/service/add": EDITAN,
    "/order/add": EDITAN,
    "/users": ADMIN,
}


def inicio_de(rol: str) -> str:
    """A dónde va cada uno al entrar: el técnico no tiene dashboard."""
    return "/orders" if rol == "tecnico" else "/"
