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

    P->>F: Usuario y contraseña
    F->>A: POST /api/token/
    A->>D: Busca el usuario y compara la contraseña
    alt Datos incorrectos o cuenta desactivada
        A-->>F: 401
        F-->>P: "Credenciales incorrectas"
    else Datos correctos
        A->>D: Crea la sesión
        A-->>F: Token de acceso y de renovación
        F-->>P: Dashboard (el técnico va a sus órdenes)
    end

    P->>F: Abre una pantalla
    F->>A: GET con el token de acceso
    A->>D: ¿La sesión sigue abierta? ¿Qué rol tiene?
    alt Sesión válida
        A-->>F: Datos, o 403 si el rol no puede
    else Token vencido
        A-->>F: 401
        F->>A: POST /api/token/refresh/
        alt La sesión sigue abierta
            A->>D: Cambia el token de renovación
            A-->>F: Tokens nuevos
            F->>A: Repite la solicitud
        else La sesión se cerró
            A-->>F: 401
            F-->>P: Vuelve a /login
        end
    end
```

Con `AUTH_MODE=demo` se puede entrar sin usuario: cada visitante recibe 15 minutos o 300 solicitudes
y después se le pide iniciar sesión.

## Qué puede hacer cada rol

Quien autoriza es la API: cada ruta declara sus roles y una ruta sin declarar se rechaza. La interfaz
solo oculta lo que no corresponde.

```mermaid
flowchart LR
    api{{La API revisa el rol<br/>en cada solicitud}}

    api --> admin["<b>Administrador</b>"]
    api --> finanzas["<b>Finanzas</b>"]
    api --> vendedor["<b>Vendedor</b>"]
    api --> tecnico["<b>Técnico</b>"]

    admin --> a["Todo lo que hacen los demás<br/>Eliminar registros<br/>Administrar usuarios"]
    finanzas --> f["Ver todos los módulos<br/>Importar pagos y transferencias<br/>Asignar cliente y generar vouchers<br/>Exportar CSV"]
    vendedor --> v["Ver todos los módulos<br/>Crear y editar clientes, direcciones,<br/>servicios y órdenes"]
    tecnico --> t["Ver clientes, direcciones y servicios<br/>Ver solo sus órdenes y actualizar<br/>estado, fechas, observación y notas"]
```

"Todos los módulos" no incluye la administración de usuarios, que es solo del administrador. El técnico
no ve el dashboard, los pagos ni las transferencias.
