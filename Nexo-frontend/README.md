# Nexo — Frontend

Panel administrativo para gestión de clientes, servicios, órdenes, pagos y transferencias. Construido con Reflex, que compila Python a React.

Es uno de los tres servicios del repositorio: consume la API de [`Nexo-backend`](../Nexo-backend/README.md).

---

## Tecnologías

- **[Reflex](https://reflex.dev/) 0.8.24** — framework Python → React
- **Python 3.11** (la versión de la imagen Docker)
- **Pydantic** — validación de DTOs
- **LocalStorage** — manejo de tokens de autenticación

---

## Instalación

Lo normal es levantar todo desde la raíz con Docker Compose (ver el
[README principal](../README.md)). Para correr solo el frontend hace falta Python
3.10 o superior y un backend accesible:

```bash
# 1. Crear entorno virtual e instalar dependencias
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt

# 2. Configurar variables de entorno
cp .env.example .env
# API_BASE_URL=http://localhost:3001/api
# AUTH_MODE=demo          (tiene que coincidir con el del backend)

# 3. Iniciar la aplicación
reflex run
```

La app queda disponible en `http://localhost:3000`.

> `requirements.txt` no fija las dependencias transitivas y una instalación nueva
> falla por falta de `greenlet`. La solución temporal está en el
> [README principal](../README.md#levantar-el-entorno).

---

## Estructura de carpetas

```
Nexo/
│
├── Nexo.py   # Entry point: inicializa la app y registra páginas
│
├── pages/                    # Vistas de la aplicación
│   ├── index.py              # Dashboard principal (/)
│   ├── login.py              # Login (/login)
│   ├── management/           # Módulos de clientes, servicios, pagos, transferencias y direcciones
│   ├── work_orders/          # Módulo de órdenes de trabajo
│   └── metrics/              # Pantallas de relleno, sin datos todavía
│
├── components/               # Componentes reutilizables
│   ├── tables/               # Tabla genérica, paginación, selector de columnas
│   ├── forms/                # Formulario genérico y wrappers por módulo
│   ├── filters/              # Filtros genéricos y wrappers por módulo
│   ├── buttons/              # Botones reutilizables (add, confirm, back)
│   ├── sidebar.py            # Navegación lateral
│   ├── template.py           # Layout compartido de todas las páginas protegidas
│   └── user_profile.py       # Perfil de usuario en el sidebar
│
├── states/                   # Lógica de estado (Reflex State)
│   ├── api/                  # APIState: base para llamadas HTTP
│   ├── login/                # AuthState: autenticación y tokens
│   ├── table/                # BaseTableState y FilterableTableState
│   ├── clients/              # Estados del módulo clientes
│   ├── services/             # Estados del módulo servicios
│   ├── orders/               # Estados del módulo órdenes
│   ├── payments/             # Estados del módulo pagos
│   ├── transfers/            # Estados del módulo transferencias
│   ├── addresses/            # Estados de direcciones
│   ├── index/                # IndexState: métricas del dashboard
│   ├── base/                 # Selección y acciones masivas
│   ├── detail/               # GenericDetailState: base de las fichas
│   ├── filters/ relations/   # Opciones de filtros y selects relacionales
│   └── cache/                # CacheSignalState: invalidación de datos
│
├── dtos/                     # Modelos Pydantic (Data Transfer Objects)
├── config/                   # Configuración de campos y filtros por módulo
└── utils/                    # Utilidades compartidas
```

---

## Arquitectura

**Organización del código** — el proyecto se divide en capas con responsabilidades separadas:

```
DTOs → States → Components → Pages
```

**Patrón de presentación** — Reflex implementa MVVM, donde los componentes reaccionan automáticamente a cambios en el estado:

- **Model** — DTOs (Pydantic) y llamadas a la API REST del backend
- **ViewModel** — States: contienen el estado de la UI, lógica de negocio y disparan las llamadas al Model
- **View** — Pages y Components: renderizan el estado y emiten eventos hacia el ViewModel

**Herencia de states** — los states heredan de bases genéricas para evitar duplicación:

```
AuthState
  └── APIState
        └── BaseTableState / PaginatedState
              └── FilterableTableState
                    └── [ClientTableState, OrderTableState, ...]
```

**Patrón dominante** — componente genérico + wrapper ligero (`generic_table`, `generic_detail_form`). Agregar un módulo nuevo implica: nuevo DTO → state heredando la base → wrapper de componente → página.

---

## Rutas principales

| Ruta | Descripción |
|------|-------------|
| `/` | Dashboard con KPIs |
| `/login` | Autenticación |
| `/client` | Listado de clientes |
| `/client/detail` | Detalle y edición de cliente |
| `/client/add` | Alta de cliente |
| `/direction/detail`, `/direction/add` | Direcciones de un cliente |
| `/orders`, `/order/detail`, `/order/add` | Órdenes de trabajo |
| `/service`, `/service/detail`, `/service/add` | Servicios |
| `/management` | Menú de los módulos de gestión |
| `/payments` | Pagos |
| `/transfers` | Transferencias |
| `/metrics`, `/tickets` | Métricas — pantalla de relleno |
