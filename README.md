# Nexo

**Nexo es un sistema web para administrar una distribuidora: sigue cada producto desde que se compra al
proveedor hasta que se entrega y se cobra.**

Está pensado para empresas pequeñas y medianas que venden y reparten productos, como ferreterías o
tiendas de línea blanca. Resuelve un problema común: cuando ventas, bodega, reparto y finanzas llevan
cada uno su planilla, nadie sabe con certeza cuánto queda, qué falta entregar ni quién debe.

Es un proyecto de portafolio. La empresa, las personas y los datos que muestra son ficticios.

![Pantalla de inicio con el ciclo comprar, recibir, vender, despachar y cobrar, y lo pendiente del día](screenshots/inicio.png)

## Qué permite hacer

**Vender sin prometer lo que no hay.** Al confirmar un pedido se reserva el stock. Si no alcanza, Nexo no
deja confirmarlo y dice qué falta.

![Listado de pedidos con cliente, productos, entrega, total, ganancia, pago y estado](screenshots/pedidos.png)

**Seguir un pedido completo en una sola pantalla.** Cliente, entrega, productos, pagos y saldo.

![Ficha de un pedido entregado con sus datos de cliente, entrega, cuentas y productos](screenshots/ficha-de-pedido.png)

**Saber cuánto queda y cuánto cuesta.** Cada entrada, salida o ajuste queda registrado con su autor, y el
costo de cada producto se recalcula con cada compra.

![Catálogo de productos con costo, precio, margen y existencias](screenshots/productos.png)

**Comprar a tiempo.** Avisa qué productos están bajo su mínimo y prepara la orden con la cantidad que falta.
Una compra puede llegar en varias entregas.

![Órdenes de compra con proveedor, avance de la recepción, pago y estado](screenshots/compras.png)

**Repartir desde el teléfono.** Cada repartidor ve su ruta del día, llama, abre el mapa y marca la entrega.

<img src="screenshots/reparto-en-telefono.png" width="300" alt="Ruta del repartidor en un teléfono, con botones para llamar, ver el mapa y entregar">

**Saber de quién es cada pago.** Se importa el archivo del banco y Nexo sugiere a qué pedido corresponde
cada transferencia. Cargar dos veces lo mismo no duplica.

![Transferencias con su banco, pedido, monto y estado](screenshots/transferencias.png)

**Pagar un pedido en línea, en modo de prueba.** Desde el pedido se copia un enlace; el cliente lo abre sin
cuenta y paga con Webpay, y el saldo se actualiza solo. Usa el ambiente de pruebas de Transbank: **no cobra
dinero real**. Viene activado en la configuración de la demo para publicar ([`deploy/`](deploy)) y apagado al
levantar Nexo en tu computador.

**Ver cómo va el negocio.** Ventas, ganancia, productos, bodega, entregas y deuda, comparados con el
período anterior.

![Métricas con ventas, ganancia, venta promedio, entregas a tiempo y gráficos](screenshots/metricas.png)

## Qué puede hacer cada rol

| | Administrador | Vendedor | Bodega | Repartidor | Finanzas |
|---|:---:|:---:|:---:|:---:|:---:|
| Clientes | Sí | Sí | No | No | Solo ver |
| Pedidos | Sí | Crear y confirmar | Preparar | No | Solo ver |
| Productos y stock | Sí | Solo ver | Sí | No | No |
| Compras | Sí | No | Preparar y recibir | No | Solo ver |
| Despachos | Sí | Solo ver | Programar | Solo los suyos | No |
| Pagos y transferencias | Sí | No | No | No | Sí |
| Copiar el enlace de pago de un pedido | Sí | Sí | No | No | Sí |
| Reembolsar un pago en línea | Sí | No | No | No | Sí |
| Costos, ganancia y métricas | Sí | No | No | No | Sí |
| Eliminar registros y administrar cuentas | Sí | No | No | No | No |

## Tecnologías

| Tecnología | Para qué se usa |
|---|---|
| **Reflex** (Python) | Construir las pantallas que ve la persona |
| **NestJS** (TypeScript) | La parte que no se ve: aplica las reglas, los permisos y entrega los datos |
| **PostgreSQL** | Guardar la información |
| **Prisma** | Comunicar el sistema con la base de datos y registrar sus cambios de estructura |
| **Webpay Plus** (Transbank) | Pagar un pedido con tarjeta, en su ambiente de pruebas |
| **Docker** | Levantar todo con un comando, igual en cualquier computador |
| **Jest** | Comprobar automáticamente que las reglas se cumplan |
| **GitHub Actions** | Repetir esas comprobaciones en cada cambio |

## Desafíos técnicos resueltos

*Para lectores con perfil informático.*

- **Stock correcto con varias personas a la vez.** Reservar, recibir y despachar bloquean las filas de los
  productos dentro de una transacción. Un test lanza confirmaciones simultáneas contra PostgreSQL real y
  comprueba que nunca se vende de más.
- **Importación que se puede repetir.** Los pagos y las transferencias se identifican por una clave
  natural: reimportar actualiza, un error en una fila cancela el lote y el cliente asignado a mano se
  conserva.
- **Pagos en línea que no se pierden ni se duplican.** Antes de confirmar con Transbank se aparta el saldo, sin
  dejar filas bloqueadas mientras responde. Si la conexión se corta justo después de cobrar, Nexo le pregunta
  a Transbank cómo terminó. Los tests simulan esos cortes, dos pestañas pagando lo mismo y anular el pedido
  a mitad del pago.
- **Costos que no se filtran.** El costo, el margen y la ganancia se quitan en la API según el rol, no en la
  pantalla.
- **Permisos que no se olvidan.** Una ruta sin rol declarado se rechaza, y un test compara todas las rutas
  con una tabla escrita a mano.
- **Una demo que no puede borrar datos reales.** El reinicio diario exige que la base esté marcada como
  demo, una marca que solo se escribe al crearla vacía. Con datos propios, el modo demo no arranca.
- **Sesiones revocables con JWT.** El token de renovación rota en cada uso, y la sesión y el rol se leen de
  la base en cada solicitud.
- **"Hoy" significa hoy en Chile.** Ventas, vencimientos y entregas usan el día local aunque el servidor
  esté en UTC.

El backend tiene 413 tests automáticos: 285 aislados y 128 contra una base PostgreSQL real. Los
[diagramas](diagrams/README.md) muestran la arquitectura, los datos, los roles y el ciclo completo.

## Estado actual y limitaciones

El ciclo completo funciona de punta a punta. Conviene saber:

- **Todavía no está publicado en internet.** La carpeta [`deploy/`](deploy) lo deja listo para un servidor
  con Caddy.
- **No emite documentos tributarios.** Los comprobantes son simulados y llevan el prefijo `SIM-`. La guía de
  despacho en PDF es un documento interno.
- **Una sola bodega y cantidades enteras.** No maneja números de serie, garantías ni
  devoluciones de algo ya entregado. Lo que no se pudo entregar sí vuelve a bodega.
- **Un pago se asocia a un solo pedido.**
- **El pago en línea solo se ha probado en el ambiente de pruebas de Transbank.** Cobrar de verdad exige un
  contrato propio con ellos. Se paga el saldo completo y se reembolsa completo.
- **La interfaz no tiene tests automáticos.**
- **Los límites de uso se guardan en memoria**, así que supone un solo servidor de API.

## Cómo probarlo

Necesitas Docker. Las [instrucciones](instructions.md) explican cada paso, con el resultado esperado.

## Licencia

Todos los derechos reservados. El código se puede leer, y levantar en un computador propio solo para evaluarlo.
Cualquier otro uso necesita permiso escrito. El detalle está en [`LICENSE`](LICENSE).
