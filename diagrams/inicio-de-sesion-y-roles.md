# Inicio de sesión y roles

## Cómo se mantiene la sesión

Al entrar se entregan dos tokens: uno de acceso, que dura 15 minutos, y uno de renovación, que dura
7 días y cambia cada vez que se usa. La API busca la sesión en la base en cada solicitud: cerrar
sesión, desactivar una cuenta o cambiar su rol tiene efecto de inmediato.

```mermaid
sequenceDiagram
    actor P as Persona
    participant F as Interfaz (Reflex)
    participant A as API (NestJS)
    participant D as Base de datos

    alt Instalación real
        P->>F: Usuario y contraseña
        F->>A: POST /api/token/
        A->>D: Compara la contraseña
    else Demo
        P->>F: Elige un perfil
        F->>A: POST /api/demo/entrar/
    end
    A->>D: Crea la sesión
    A-->>F: Token de acceso y de renovación
    F-->>P: Inicio

    P->>F: Abre una pantalla
    F->>A: GET con el token de acceso
    A->>D: ¿La sesión sigue abierta? ¿Qué rol tiene?
    alt Sesión válida
        A-->>F: Datos, o 403 si el rol no puede
    else Token vencido
        A-->>F: 401
        F->>A: POST /api/token/refresh/
        alt La sesión sigue abierta
            A-->>F: Tokens nuevos
            F->>A: Repite la solicitud
        else La sesión se cerró
            A-->>F: 401
            F-->>P: Vuelve a /login
        end
    end
```

Hay límites por visitante: 5 contraseñas equivocadas cada 15 minutos y, en la demo, 10 entradas por hora
y 240 solicitudes por minuto.

El cliente que paga desde un enlace no inicia sesión: el código del enlace, al azar, solo muestra ese pedido.

## Qué puede hacer cada rol

Quien autoriza es la API: cada ruta declara sus roles y una ruta sin declarar se rechaza. La interfaz
solo oculta lo que no corresponde.

```mermaid
flowchart LR
    api{{La API revisa el rol<br/>en cada solicitud}}

    api --> admin["<b>Administrador</b>"]
    api --> vendedor["<b>Vendedor</b>"]
    api --> bodega["<b>Bodega</b>"]
    api --> repartidor["<b>Repartidor</b>"]
    api --> finanzas["<b>Finanzas</b>"]

    admin --> a["Todo lo de los demás<br/>Enviar compras<br/>Eliminar registros<br/>Administrar usuarios y zonas"]
    vendedor --> v["Clientes y pedidos<br/>Copiar enlaces de pago<br/>Consultar stock, sin costos"]
    bodega --> b["Productos e inventario, sin costos<br/>Borradores de compra y recepciones<br/>Preparar pedidos y programar despachos"]
    repartidor --> r["Solo sus despachos<br/>Marcar entregas y agregar notas"]
    finanzas --> f["Pagos, transferencias y deuda<br/>Enlaces de pago y reembolsos<br/>Pagos a proveedores<br/>Métricas, costos y ganancia"]
```
