# Formato de ingesta — pagos y transferencias

> Decisión **D10** del `ROADMAP.md`. Cierra el pendiente "definir el origen de
> los datos" con un formato propio: el del proveedor real no se conoce, y
> esperarlo dejaba a la aplicación sin ninguna forma de cargar datos.

Pagos y transferencias **no se dan de alta por pantalla**. No es un recorte de
alcance: el frontend no tiene formulario para ninguna de las dos, porque son
entidades de conciliación — los datos llegan del banco y del sistema de
facturación. Este documento define por dónde entran.

| | |
|---|---|
| `POST /api/pagos/import/` | pagos |
| `POST /api/transferencias/import/` | transferencias |

Las dos piden `Authorization: Bearer` como el resto de la API (con
`AUTH_MODE=demo` también aceptan el `X-Demo-Session`), responden **200** y
devuelven un resumen del lote.

---

## Las tres reglas

1. **Los nombres de campo son los mismos que devuelve la API.** Lo que sale por
   `GET /api/pagos/` entra por `POST /api/pagos/import/` sin renombrar nada. Un
   export es un archivo de ingesta válido.
2. **Fechas ISO `YYYY-MM-DD`. Montos enteros**, en pesos y sin decimales (D5:
   el CLP no tiene centavos). Una cadena vacía vale lo mismo que un campo
   ausente.
3. **La clave natural es obligatoria.** Es lo que hace la ingesta idempotente:
   reimportar el mismo archivo **actualiza** las filas en vez de duplicarlas.
   Sin clave no hay idempotencia, así que sin clave no hay importación.

| Entidad | Clave natural |
|---------|---------------|
| Pago | `document_type` + `folio_number` |
| Transferencia | `codigo_transferencia` |

Las respalda un índice único en la base (migración
`20260901120000_ingesta_claves_naturales`).

---

## Cuerpo

```json
{ "items": [ { … }, { … } ] }
```

Va envuelto en `items` y no como un array pelado para dejar lugar a metadatos
del lote (origen del archivo, período conciliado) sin romper a nadie el día que
hagan falta.

Máximo **5.000 filas por request**. Un archivo más grande se parte — que es lo
que uno quiere igual para poder reintentar un trozo sin repetir todo.

### Pagos

| Campo | Tipo | Obligatorio | Notas |
|-------|------|-------------|-------|
| `document_type` | texto (40) | **sí** | clave natural |
| `folio_number` | texto (40) | **sí** | clave natural |
| `date` | `YYYY-MM-DD` | **sí** | fecha del pago |
| `credit` | entero ≥ 0 | **sí** | monto en CLP |
| `cliente_rut` | texto (20) | no | ver *Vínculo con el cliente* |
| `entry_date` | `YYYY-MM-DD` | no | fecha de carga en el sistema origen |
| `entry_user` | texto (150) | no | quién lo cargó allá |
| `expiration_date` | `YYYY-MM-DD` | no | vencimiento del documento |
| `voucher_rut` | texto (20) | no | |
| `voucher_type` | texto (20) | no | |
| `voucher_number` | entero | no | |
| `fiscal_year` | entero | no | |

### Transferencias

| Campo | Tipo | Obligatorio | Notas |
|-------|------|-------------|-------|
| `codigo_transferencia` | texto (80) | **sí** | clave natural |
| `fecha` | `YYYY-MM-DD` | **sí** | |
| `monto` | entero ≥ 0 | **sí** | CLP |
| `cliente_rut` | texto (20) | no | ver *Vínculo con el cliente* |
| `rut_transferencia` | texto (20) | no | quién transfirió, según el banco |
| `nombre` | texto (200) | no | glosa / nombre del ordenante |
| `banco_origen` | texto (120) | no | |
| `cuenta_destino` | texto (60) | no | |
| `estado` | texto (40) | no | |

**`voucher_generado` no se importa.** Esa columna la produce la acción
`generar_voucher` y nadie más: aceptarla del archivo dejaría entrar folios de
cualquier origen donde la aplicación promete que solo hay folios que emitió
ella, y una reimportación borraría el folio de una transferencia ya facturada.

`id`, `cliente_str`, `cliente_existe` y demás campos derivados que trae un
export **se descartan en silencio**, para que reimportar un export funcione sin
tener que limpiarlo antes.

---

## Vínculo con el cliente

`cliente_id` **no se acepta del archivo**. Quien exporta desde el banco no
conoce los ids de esta base, y aceptarlo permitiría colgar un pago del cliente
equivocado con un número.

El backend lo resuelve **por RUT**, best-effort, igual que hace D9 con las
órdenes:

- En **pagos** busca por `cliente_rut`.
- En **transferencias** busca por `cliente_rut` y, si no vino, por
  `rut_transferencia` — el banco informa quién transfirió y casi siempre *es* el
  cliente. Aprovecharlo evita mandar a asignación manual filas que se resuelven
  solas.
- El RUT se compara con y sin puntos, así que da igual cómo venga escrito.
- **Un RUT que no matchea no es un error.** La fila se importa con
  `cliente_id = null` y su snapshot de RUT intacto: es el caso de un pago de
  alguien que todavía no está dado de alta. Queda para el diálogo de asignación
  de la pantalla de transferencias, y lo cuenta `sin_cliente` en la respuesta.

---

## Respuesta

```json
{ "recibidos": 120, "creados": 98, "actualizados": 22, "sin_cliente": 3 }
```

| Campo | Qué significa |
|-------|---------------|
| `recibidos` | filas que mandó el cliente, **antes** de deduplicar |
| `creados` | filas nuevas |
| `actualizados` | filas que ya existían con esa clave natural |
| `sin_cliente` | filas que quedaron sin vincular — trabajo pendiente, no error |

Si `recibidos` no cierra con `creados + actualizados`, el archivo traía la misma
clave natural más de una vez. No es un error: gana la última aparición, que es
lo que uno espera de un archivo leído de arriba abajo. El número desparejo es la
única señal de que había duplicados.

---

## Errores

Todo o nada: **si una sola fila es inválida no se escribe ninguna.** Media
ingesta aplicada es peor que ninguna, porque nadie sabría desde qué fila
retomar.

El error dice qué fila y qué campo, con la forma DRF del resto de la API:

```json
{
  "items.3.date": ["La fecha debe tener el formato YYYY-MM-DD."],
  "items.3.credit": ["El monto no puede ser negativo."]
}
```

| Situación | Status |
|-----------|--------|
| Una fila inválida | 400 con `items.N.campo` |
| Lote vacío o con más de 5.000 filas | 400 sobre `items` |
| Cuerpo de más de 8 MB | 413 |

---

## Ejemplo

```bash
ACC=$(curl -s -X POST http://localhost:3001/api/token \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}' | jq -r .access)

curl -s -X POST http://localhost:3001/api/pagos/import/ \
  -H "Authorization: Bearer $ACC" -H 'Content-Type: application/json' -d '{
  "items": [
    {
      "document_type": "BOLETAELEC",
      "folio_number": "1042",
      "date": "2026-08-20",
      "credit": 24990,
      "cliente_rut": "16.204.579-2",
      "fiscal_year": 2026,
      "entry_user": "CONCILIACION"
    }
  ]
}' | jq
```

Desde un CSV, la conversión es directa — los encabezados ya son los nombres de
campo:

```bash
python3 -c '
import csv, json, sys
filas = list(csv.DictReader(open(sys.argv[1])))
for f in filas:
    f["credit"] = int(f["credit"])
print(json.dumps({"items": filas}))
' pagos.csv > pagos.json
```

---

## Cuando aparezca el proveedor real

Lo que cambia es **un traductor de entrada**, no la ingesta. Este formato es el
destino; el origen puede ser un CSV del banco, un XML de facturación o una API
con otra forma. La pieza que falta escribir ese día se limita a mapear campos y
llamar a estos endpoints, con el upsert idempotente y la resolución por RUT ya
resueltos.
