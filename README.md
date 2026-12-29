# Nexo

**Nexo es un sistema web para administrar una empresa que vende internet y televisión.** Reúne en un
solo lugar a los clientes, los servicios que contrataron, las visitas de los técnicos y los pagos.

Está pensado para empresas pequeñas y medianas donde ventas, finanzas y terreno trabajan sobre los
mismos datos. Resuelve un problema común: cuando cada área lleva su propia planilla, nadie sabe con
certeza quién debe, qué se instaló ni qué visita está pendiente.

Es un proyecto de portafolio en desarrollo. Los datos que muestra son ficticios.

## Capturas

**Resumen del negocio**

![Pantalla de inicio con totales de clientes, órdenes, servicios y pagos](screenshots/dashboard.png)

**Clientes**

![Listado de clientes con RUT, correo, teléfono y sector](screenshots/clientes.png)

**Ficha de un cliente**

![Ficha de un cliente con sus datos personales y administrativos](screenshots/ficha-de-cliente.png)

**Órdenes de trabajo**

![Listado de órdenes de trabajo con cliente, servicio, zona y costo de instalación](screenshots/ordenes.png)

**Pagos**

![Listado de pagos que indica si cada uno corresponde a un cliente registrado](screenshots/pagos.png)

**Transferencias**

![Listado de transferencias con su banco, monto y un botón para asignar cliente a la que no tiene](screenshots/transferencias.png)

## Qué permite hacer

- **Ver el estado del negocio de un vistazo.** El inicio muestra clientes activos y con deuda, órdenes
  por estado, planes contratados y pagos recibidos.
- **Tener la historia de cada cliente en una ficha.** Datos de contacto, direcciones, servicios, deuda y
  órdenes, juntos.
- **Coordinar las visitas.** Cada orden de trabajo tiene técnico, fecha, estado y notas, y se imprime en
  PDF para llevarla a terreno.
- **Saber de quién es cada pago.** Los pagos y las transferencias se cargan por lotes, se asocian al
  cliente por su RUT y los que no calzan quedan a la vista. Cargar dos veces lo mismo no duplica.
- **Encontrar rápido lo que se busca.** Hay filtros por fecha, estado, zona, plan y más. El resultado se
  puede exportar para abrirlo en Excel.
- **Controlar quién hace qué.** Cada persona entra con su cuenta y ve solo lo que corresponde a su
  trabajo.

## Qué puede hacer cada rol

| | Administrador | Finanzas | Vendedor | Técnico |
|---|:---:|:---:|:---:|:---:|
| Ver el resumen del negocio | Sí | Sí | Sí | No |
| Ver clientes, direcciones y servicios | Sí | Sí | Sí | Sí |
| Crear y editar clientes, servicios y órdenes | Sí | No | Sí | No |
| Ver órdenes de trabajo | Todas | Todas | Todas | Solo las suyas |
| Actualizar el avance de una orden | Sí | No | Sí | Solo las suyas |
| Ver pagos y transferencias | Sí | Sí | Sí | No |
| Cargar pagos y asignarlos a clientes | Sí | Sí | No | No |
| Exportar a Excel (CSV) | Sí | Sí | No | No |
| Eliminar registros y administrar cuentas | Sí | No | No | No |

## Tecnologías

| Tecnología | Para qué se usa |
|---|---|
| **Reflex** (Python) | Construir las pantallas que ve la persona |
| **NestJS** (TypeScript) | La parte que no se ve: aplica las reglas, los permisos y entrega los datos |
| **PostgreSQL** | Guardar la información |
| **Prisma** | Comunicar el sistema con la base de datos y registrar sus cambios de estructura |
| **Docker** | Levantar todo con un comando, igual en cualquier computador |
| **Jest** | Comprobar automáticamente que las reglas se cumplan |

## Desafíos técnicos resueltos

*Para lectores con perfil informático.*

- **Reemplazar una API sin reescribir la interfaz.** El frontend se había hecho para Django REST
  Framework. El backend en NestJS respeta ese contrato (paginación, errores por campo y JWT) desde una
  sola capa común.
- **Filtros como datos.** Más de noventa parámetros se describen en un mapa por entidad que un único motor
  traduce a Prisma. El listado y "seleccionar todos" usan el mismo mapa, así que nunca difieren.
- **Dashboard en una solicitud.** Sus 37 métricas pasaron de unas 37 llamadas a una, con una consulta
  agregada por tabla.
- **Importación que se puede repetir.** Los pagos y las transferencias se identifican por una clave
  natural: reimportar actualiza, un error en una fila cancela el lote, y el cliente asignado a mano se
  conserva.
- **Sesiones revocables con JWT.** El token de renovación rota en cada uso, y la sesión y el rol se leen
  de la base en cada solicitud: cerrar sesión o cambiar un rol rige al instante.
- **Permisos que no se olvidan.** Una ruta sin rol declarado se rechaza, y un test compara todas las
  rutas con una tabla escrita a mano.
- **Fechas y horas estables.** La hora de una visita no cambia según la zona horaria del servidor; los
  tests corren en una zona distinta de UTC para comprobarlo.

El backend tiene 706 tests automáticos.

Los [diagramas](diagrams/README.md) muestran la arquitectura, el modelo de datos, la sesión y los roles,
el ciclo de una orden y la importación.

## Estado actual y limitaciones

Los módulos de clientes, direcciones, servicios, órdenes, pagos, transferencias y usuarios funcionan de
punta a punta. Lo que falta o conviene saber:

- **No está listo para publicarse en internet.** El inicio de sesión no limita los intentos, y el modo de
  demostración deja entrar sin usuario.
- **No emite documentos tributarios.** Los comprobantes son simulados y llevan el prefijo `SIM-`.
- **Los pagos se cargan por la API.** Todavía no hay una pantalla para subir el archivo.
- **La sección Métricas está vacía.** Es una pantalla de relleno.
- **La interfaz no tiene tests automáticos** y el repositorio no tiene integración continua.
- **Los datos de ejemplo son pocos** y no incluyen servicios ni órdenes. Las capturas usan otros datos,
  también ficticios.

Lo siguiente es una demostración donde se elige un rol para entrar, y después su publicación.

## Cómo probarlo

Necesitas Docker. Las [instrucciones](instructions.md) explican cada paso, con el resultado esperado.
