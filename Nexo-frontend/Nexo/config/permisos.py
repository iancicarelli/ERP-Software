"""
Qué muestra la interfaz a cada rol.

Solo evita ofrecer lo que daría error: el que autoriza es el backend, con
`@Roles()` en cada ruta (la tabla completa está en `auth/permisos.spec.ts`).
"""

ADMIN = frozenset({"admin"})
VENTAS = frozenset({"admin", "vendedor"})
BODEGA = frozenset({"admin", "bodega"})
FINANZAS = frozenset({"admin", "finanzas"})
COBRANZA = VENTAS | FINANZAS
OFICINA = frozenset({"admin", "vendedor", "bodega", "finanzas"})
TODOS = OFICINA | {"repartidor"}

NOMBRES_DE_ROL = {
    "admin": "Administrador",
    "vendedor": "Vendedor",
    "bodega": "Bodega",
    "repartidor": "Repartidor",
    "finanzas": "Finanzas",
}

SECCIONES = {
    "Inicio": TODOS,
    "Compras": BODEGA | FINANZAS,
    "Productos": VENTAS | BODEGA,
    "Pedidos": OFICINA,
    "Despachos": TODOS - {"finanzas"},
    "Clientes": VENTAS | FINANZAS,
    "Finanzas": FINANZAS,
    "Métricas": FINANZAS,
}

# Por comienzo de la dirección; gana la más larga.
RUTAS = {
    "/": TODOS,
    "/compras": SECCIONES["Compras"],
    "/compras/nueva": BODEGA,
    "/productos": SECCIONES["Productos"],
    "/pedidos": SECCIONES["Pedidos"],
    "/pedidos/nuevo": VENTAS,
    "/despachos": SECCIONES["Despachos"],
    "/despachos/zonas": OFICINA - {"finanzas"},
    "/clientes": SECCIONES["Clientes"],
    "/finanzas": SECCIONES["Finanzas"],
    "/metricas": SECCIONES["Métricas"],
    "/usuarios": ADMIN,
}


def puede_abrir(ruta: str, rol: str) -> bool:
    if ruta.endswith("/editar"):
        return rol in (VENTAS if ruta.startswith("/pedidos/") else BODEGA)
    prefijos = [r for r in RUTAS if r == "/" or ruta == r or ruta.startswith(f"{r}/")]
    return rol in RUTAS[max(prefijos, key=len)]
