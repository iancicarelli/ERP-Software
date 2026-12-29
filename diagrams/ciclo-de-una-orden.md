# Ciclo de una orden de trabajo

Una orden nace en ventas, la ejecuta un técnico y se cierra al terminar. Además de su estado tiene la
marca "abierto". El sistema **no obliga a seguir un orden**: el recorrido de abajo es el habitual, pero
quien edita puede elegir cualquiera de los ocho estados, y cerrar la orden es un paso aparte.

```mermaid
stateDiagram-v2
    state "Por instalar" as instalar
    state "Por pagar" as pagar

    [*] --> Factibilidad : Vendedor o administrador crea la orden
    [*] --> instalar : Vendedor o administrador crea la orden
    Factibilidad --> instalar : Se puede instalar
    Factibilidad --> Rechazado : No se puede instalar
    instalar --> Programado : Se asigna técnico y fecha
    Programado --> Instalado : El técnico registra el avance
    Programado --> Suspendido : No se pudo hacer
    Suspendido --> Programado : Nueva fecha
    instalar --> Renuncia : El cliente desiste
    Instalado --> pagar : Queda un cobro pendiente

    Instalado --> Cerrada : Se quita "abierto"
    pagar --> Cerrada : Se quita "abierto"
    Rechazado --> Cerrada : Se quita "abierto"
    Renuncia --> Cerrada : Se quita "abierto"
    Cerrada --> [*]
```

## Quién hace qué

El técnico solo ve las órdenes que tiene asignadas y solo puede cambiar cuatro datos, además de
agregar notas. Al guardar, la API busca al cliente por su RUT: si no existe, la orden se guarda igual y
queda sin vincular.

```mermaid
sequenceDiagram
    actor V as Vendedor
    actor T as Técnico
    actor A as Administrador
    participant N as Nexo

    V->>N: Crea la orden con los datos del cliente
    N->>N: Copia los datos y busca al cliente por RUT
    V->>N: Asigna técnico, fecha y hora
    T->>N: Abre sus órdenes asignadas
    T->>N: Cambia estado, observación y fechas, o agrega una nota
    V->>N: Cierra la orden
    opt Se cargó por error
        A->>N: Elimina la orden, junto con sus notas
    end
```
