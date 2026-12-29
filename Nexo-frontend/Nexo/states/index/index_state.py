import asyncio
import time
from typing import Any, ClassVar

from ...config.settings import API_BASE_URL
from ...states.api.api_state import APIState
from ...states.cache.cache_signal_state import CacheSignalState


# ============================================================================
# Dashboard — Fase 10
# ----------------------------------------------------------------------------
# Antes de esta fase, cargar el dashboard eran **~37 requests HTTP**: cinco
# sub-states (`index_client_state.py` y sus cuatro hermanos) que pedían un
# listado con `?limit=1` por cada número solo para leerle el `count`, todos
# estrangulados por un `asyncio.Semaphore(10)` que ya había sido subido de 5 a
# 10 como parche.
#
# Ahora es **uno**: `GET /api/dashboard/stats/` devuelve las 37 métricas
# calculadas con `COUNT(*) FILTER (WHERE …)` — una sola pasada por tabla del
# lado de Postgres. Con eso desaparecieron los cinco sub-states y el semáforo,
# que no tenían nada que coordinar.
#
# Lo que NO se movió al backend es este cache: sigue acá porque acá está lo que
# lo invalida (`CacheSignalState` sabe cuándo el usuario mutó un cliente o una
# orden). Un segundo cache en el backend agregaría una segunda opinión sobre
# cuán viejo es un número.
#
# Los períodos ("mes actual", "esta semana") tampoco se calculan más acá: los
# decide el backend con la zona horaria del negocio y vienen en la respuesta.
# Ver `dashboard.periodos.ts` — cinco copias de la misma aritmética de
# calendario ya habían divergido entre sí.
# ============================================================================

STATS_URL = f"{API_BASE_URL}/dashboard/stats/"

CACHE_TTL_SECONDS = 120

# Endpoint slugs (as normalized by CacheSignalState) that should invalidate
# the dashboard cache when mutated.
TRACKED_SIGNAL_KEYS = ("clientes", "ordenes", "servicios", "pagos", "transferencias")


class IndexState(APIState):
    _cache_data: ClassVar[dict[str, Any] | None] = None
    _cache_timestamp: ClassVar[float] = 0.0
    _cache_ttl: ClassVar[int] = CACHE_TTL_SECONDS
    _cache_lock: ClassVar[asyncio.Lock | None] = None

    # ── Clientes
    total_clientes_activos: int = 0
    clientes_por_instalar: int = 0
    clientes_morosos: int = 0
    clientes_creados_mes_actual: int = 0
    clientes_morosos_mes_actual: int = 0
    clientes_bajas_mes_actual: int = 0
    clientes_creados_mes_anterior: int = 0
    clientes_morosos_mes_anterior: int = 0
    clientes_bajas_mes_anterior: int = 0

    # Límites de los períodos que cubren los números de arriba. No los pinta
    # ninguna tarjeta hoy: están para que se pueda armar el link "ver estos
    # clientes" contra el listado, que acepta exactamente estos parámetros.
    # Antes los calculaba el frontend; ahora salen de `periodos` en la
    # respuesta, que es la misma fuente que usó el backend para contar.
    fecha_creacion_after: str = ""
    fecha_creacion_before: str = ""
    moroso_desde_after: str = ""
    moroso_desde_before: str = ""
    fecha_de_baja_after: str = ""
    fecha_de_baja_before: str = ""
    fecha_creacion_prev_after: str = ""
    fecha_creacion_prev_before: str = ""
    moroso_desde_prev_after: str = ""
    moroso_desde_prev_before: str = ""
    fecha_de_baja_prev_after: str = ""
    fecha_de_baja_prev_before: str = ""

    # ── Órdenes
    ordenes_por_instalar: int = 0
    ordenes_factibilidad: int = 0
    ordenes_programado: int = 0
    ingresos_mes_actual: int = 0
    programados_mes_actual: int = 0
    contratos_mes_actual: int = 0
    ingresos_mes_anterior: int = 0
    programados_mes_anterior: int = 0
    contratos_mes_anterior: int = 0

    # ── Servicios
    servicios_activos: int = 0
    servicios_plan_duo_clasico: int = 0
    servicios_plan_duo_premium: int = 0
    servicios_plan_duo_superior: int = 0
    servicios_internet_clasico: int = 0
    servicios_internet_premium: int = 0
    servicios_internet_superior: int = 0
    servicios_tv_fibra_optica: int = 0
    servicios_tv_analogo: int = 0

    # ── Pagos
    pagos_hoy: int = 0
    pagos_semana_actual: int = 0
    pagos_mes_actual: int = 0
    pagos_clientes_existentes: int = 0
    pagos_sin_cliente_registrado: int = 0

    # ── Transferencias
    transferencias_hoy: int = 0
    transferencias_semana_actual: int = 0
    transferencias_mes_actual: int = 0
    transferencias_con_cliente: int = 0
    transferencias_sin_cliente_registrado: int = 0

    @classmethod
    def _has_valid_cache(cls) -> bool:
        return (
            cls._cache_data is not None
            and (time.time() - cls._cache_timestamp) < cls._cache_ttl
        )

    @classmethod
    def _clear_cache(cls) -> None:
        cls._cache_data = None
        cls._cache_timestamp = 0.0

    async def _fetch_dashboard_stats(self) -> tuple[dict[str, Any] | None, Any]:
        """
        Un request: `(datos, None)`, o `(None, salida)` cuando falla — y `None`
        es lo que impide cachear. `salida` es la redirección a /login si fue un
        401.

        Antes, en lugar de esto había una heurística: si las 37 métricas daban
        0 se asumía que la carga había fallado y no se cacheaba. Con un solo
        request se puede mirar el status y saberlo de verdad, así que la
        heurística sobra — y de paso deja de castigar a una base legítimamente
        vacía, que antes refetcheaba en cada carga porque sus ceros eran reales.
        """
        try:
            response = await self.fetch_with_auth(url=STATS_URL, method="GET")
        except Exception as e:
            print(f"Error cargando /dashboard/stats/: {e}")
            return None, None

        if not response:
            return None, None

        if response.status_code == 401:
            # Sesión vencida o demo agotada: el flujo de siempre.
            return None, self.logout()

        if response.status_code != 200:
            print(f"Error /dashboard/stats/: {response.status_code} {response.text[:200]}")
            return None, None

        try:
            return response.json(), None
        except Exception as e:
            print(f"Respuesta ilegible de /dashboard/stats/: {e}")
            return None, None

    def _apply_dashboard_stats(self, data: dict[str, Any]) -> None:
        """
        Vuelca la respuesta agrupada del backend en las state vars planas.

        La asignación es explícita, campo por campo, y no un `setattr` en bucle:
        es el borde del contrato con la API, y si el backend renombra una clave
        conviene que reviente acá y no que la tarjeta se quede en 0 en silencio.
        """
        clientes = data.get("clientes", {})
        ordenes = data.get("ordenes", {})
        servicios = data.get("servicios", {})
        pagos = data.get("pagos", {})
        transferencias = data.get("transferencias", {})
        periodos = data.get("periodos", {})

        # Clientes
        self.total_clientes_activos        = clientes["activos"]
        self.clientes_por_instalar         = clientes["por_instalar"]
        self.clientes_morosos              = clientes["morosos"]
        self.clientes_creados_mes_actual   = clientes["creados_mes_actual"]
        self.clientes_morosos_mes_actual   = clientes["morosos_mes_actual"]
        self.clientes_bajas_mes_actual     = clientes["bajas_mes_actual"]
        self.clientes_creados_mes_anterior = clientes["creados_mes_anterior"]
        self.clientes_morosos_mes_anterior = clientes["morosos_mes_anterior"]
        self.clientes_bajas_mes_anterior   = clientes["bajas_mes_anterior"]

        # Órdenes
        self.ordenes_por_instalar     = ordenes["por_instalar"]
        self.ordenes_factibilidad     = ordenes["factibilidad"]
        self.ordenes_programado       = ordenes["programado"]
        self.ingresos_mes_actual      = ordenes["ingresos_mes_actual"]
        self.programados_mes_actual   = ordenes["programados_mes_actual"]
        self.contratos_mes_actual     = ordenes["contratos_mes_actual"]
        self.ingresos_mes_anterior    = ordenes["ingresos_mes_anterior"]
        self.programados_mes_anterior = ordenes["programados_mes_anterior"]
        self.contratos_mes_anterior   = ordenes["contratos_mes_anterior"]

        # Servicios
        self.servicios_activos           = servicios["activos"]
        self.servicios_plan_duo_clasico  = servicios["plan_duo_clasico"]
        self.servicios_plan_duo_premium  = servicios["plan_duo_premium"]
        self.servicios_plan_duo_superior = servicios["plan_duo_superior"]
        self.servicios_internet_clasico  = servicios["internet_clasico"]
        self.servicios_internet_premium  = servicios["internet_premium"]
        self.servicios_internet_superior = servicios["internet_superior"]
        self.servicios_tv_fibra_optica   = servicios["tv_fibra_optica"]
        self.servicios_tv_analogo        = servicios["tv_analogo"]

        # Pagos
        self.pagos_hoy                    = pagos["hoy"]
        self.pagos_semana_actual          = pagos["semana_actual"]
        self.pagos_mes_actual             = pagos["mes_actual"]
        self.pagos_clientes_existentes    = pagos["clientes_existentes"]
        self.pagos_sin_cliente_registrado = pagos["sin_cliente_registrado"]

        # Transferencias
        self.transferencias_hoy                    = transferencias["hoy"]
        self.transferencias_semana_actual          = transferencias["semana_actual"]
        self.transferencias_mes_actual             = transferencias["mes_actual"]
        self.transferencias_con_cliente            = transferencias["con_cliente"]
        self.transferencias_sin_cliente_registrado = transferencias["sin_cliente_registrado"]

        self._apply_periodos(periodos)

    def _apply_periodos(self, periodos: dict[str, Any]) -> None:
        """
        Los tres rangos de cliente comparten los mismos límites: son el mismo
        mes mirado por tres columnas distintas (`fecha_creacion`,
        `moroso_desde`, `fecha_de_baja`). Se repiten porque cada uno nombra el
        parámetro del listado con el que se filtraría esa columna.
        """
        mes = periodos.get("mes_actual", {})
        previo = periodos.get("mes_anterior", {})

        actual_desde, actual_hasta = mes.get("desde", ""), mes.get("hasta", "")
        previo_desde, previo_hasta = previo.get("desde", ""), previo.get("hasta", "")

        self.fecha_creacion_after  = actual_desde
        self.fecha_creacion_before = actual_hasta
        self.moroso_desde_after    = actual_desde
        self.moroso_desde_before   = actual_hasta
        self.fecha_de_baja_after   = actual_desde
        self.fecha_de_baja_before  = actual_hasta

        self.fecha_creacion_prev_after  = previo_desde
        self.fecha_creacion_prev_before = previo_hasta
        self.moroso_desde_prev_after    = previo_desde
        self.moroso_desde_prev_before   = previo_hasta
        self.fecha_de_baja_prev_after   = previo_desde
        self.fecha_de_baja_prev_before  = previo_hasta

    def invalidate_cache(self):
        """Event handler. Clears the ClassVar dashboard cache so the next
        load_stats() call refetches fresh data. Triggered by mutations on
        clientes / ordenes / servicios / pagos / transferencias via
        CacheSignalState (consumed in load_stats), and callable directly as
        an event handler when an explicit invalidation is needed."""
        type(self)._clear_cache()

    async def _consume_signal_invalidation(self) -> None:
        """If any tracked entity has been mutated more recently than our cache
        was filled, drop the cache so we refetch."""
        try:
            signal = await self.get_state(CacheSignalState)
            last_mutation = max(
                (signal.mutation_timestamps.get(k, 0) for k in TRACKED_SIGNAL_KEYS),
                default=0,
            )
            if last_mutation > type(self)._cache_timestamp:
                type(self)._clear_cache()
        except Exception as e:
            print(f"Error consultando CacheSignalState en IndexState: {e}")

    async def load_stats(self):
        """Stale-while-revalidate dashboard loader.

        - If a cached payload exists (fresh or stale), apply it immediately so
          the UI shows numbers without a spinner.
        - If the cache is fresh, stop there.
        - If the cache is stale (or missing), fetch new data, update the cache,
          and apply the fresh values to the UI."""
        # El cache es de todo el proceso: sin esto, quien no puede ver el
        # dashboard recibiría los números que pidió otro.
        if not self.ve_finanzas:
            return

        cls = type(self)

        # Cross-state invalidation: any mutation since cache fill drops the cache.
        await self._consume_signal_invalidation()

        has_cache = cls._cache_data is not None
        is_fresh = cls._has_valid_cache()

        # 1) Stale data first → instant UI.
        if has_cache:
            self._apply_dashboard_stats(cls._cache_data)
            if is_fresh:
                return
            # Flush stale numbers to the client before the background refresh.
            yield

        # 2) Refresh (cache stale or missing). Lock to coalesce concurrent loads.
        if cls._cache_lock is None:
            cls._cache_lock = asyncio.Lock()

        async with cls._cache_lock:
            # Another concurrent loader may have already refreshed.
            if cls._has_valid_cache():
                self._apply_dashboard_stats(cls._cache_data)
                return

            data, salida = await self._fetch_dashboard_stats()
            if salida is not None:
                yield salida
                return
            if data is None:
                # Se conservan los números que ya estaban en pantalla: mejor un
                # dato de hace dos minutos que la grilla entera en 0.
                return

            try:
                self._apply_dashboard_stats(data)
                cls._cache_data = data
                cls._cache_timestamp = time.time()
            except KeyError as e:
                # Falta una clave que el contrato promete: se avisa fuerte y no
                # se cachea una respuesta a medias.
                print(f"/dashboard/stats/ no trajo la clave {e} — ¿cambió el contrato?")
