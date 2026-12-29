import asyncio
import time
from typing import ClassVar
import reflex as rx
from ...states.api.api_state import APIState


class ClientDropdownState(APIState):
    causas_baja_options: list[list[str]] = []
    sectores_options: list[list[str]] = []
    sectores_filtrados_options: list[list[str]] = []
    zonas_options: list[list[str]] = []

    loading_causas_baja: bool = False
    loading_sectores: bool = False
    loading_zonas: bool = False

    _sectores_raw: list[dict] = []

    # Cache TTL para catálogos casi estáticos. Es de cada sesión, igual que las
    # opciones: si fuera compartido, el segundo usuario vería listas vacías.
    _dropdown_cache_ts: dict = {}
    _DROPDOWN_TTL: ClassVar[int] = 600  # 10 minutos

    @staticmethod
    def get_id_by_label(options: list[list[str]], label: str) -> int:
        for item in options:
            if item[1] == label:
                return int(item[0])
        return 0

    async def load_causas_baja(self):
        now = time.time()
        if now - self._dropdown_cache_ts.get("causas_baja", 0) < self._DROPDOWN_TTL:
            return
        self.loading_causas_baja = True
        try:
            all_items, salida = await self._traer_todo("/causadebajas/")
            if all_items is None:
                return salida
            opciones = []
            for item in all_items:
                if isinstance(item, dict):
                    item_id = str(item.get("id", ""))
                    item_label = str(item.get("causa", "Sin nombre"))
                    opciones.append([item_id, item_label])
            self.causas_baja_options = opciones
            self._dropdown_cache_ts["causas_baja"] = time.time()
        except Exception as e:
            print(f"Excepción cargando causas de baja: {e}")
        finally:
            self.loading_causas_baja = False

    async def load_sectores(self):
        now = time.time()
        if now - self._dropdown_cache_ts.get("sectores", 0) < self._DROPDOWN_TTL:
            return
        self.loading_sectores = True
        try:
            all_items, salida = await self._traer_todo("/sectores/")
            if all_items is None:
                return salida
            self._sectores_raw = [item for item in all_items if isinstance(item, dict)]
            opciones = []
            for item in self._sectores_raw:
                item_id = str(item.get("id", ""))
                sector_name = item.get("sector", "Sin nombre")
                item_label = str(sector_name)
                opciones.append([item_id, item_label])
            self.sectores_options = opciones
            self.sectores_filtrados_options = list(opciones)
            self._dropdown_cache_ts["sectores"] = time.time()
        except Exception as e:
            print(f"Excepción cargando sectores: {e}")
        finally:
            self.loading_sectores = False

    async def load_zonas(self):
        now = time.time()
        if now - self._dropdown_cache_ts.get("zonas", 0) < self._DROPDOWN_TTL:
            return
        self.loading_zonas = True
        try:
            all_items, salida = await self._traer_todo("/zonas/")
            if all_items is None:
                return salida
            opciones = []
            for item in all_items:
                if isinstance(item, dict):
                    item_id = str(item.get("id", ""))
                    item_label = str(item.get("zona", "Sin nombre"))
                    opciones.append([item_id, item_label])
            self.zonas_options = opciones
            self._dropdown_cache_ts["zonas"] = time.time()
        except Exception as e:
            print(f"Excepción cargando zonas: {e}")
        finally:
            self.loading_zonas = False

    async def load_all_client_dropdowns(self):
        salidas = await asyncio.gather(
            self.load_causas_baja(),
            self.load_sectores(),
            self.load_zonas(),
        )
        return next((s for s in salidas if s is not None), None)

    def filter_sectores_by_zona_id(self, zona_id: int):
        if not zona_id:
            self.sectores_filtrados_options = list(self.sectores_options)
            return

        filtrados = []
        for item in self._sectores_raw:
            if item.get("zona") == zona_id:
                item_id = str(item.get("id", ""))
                item_label = str(item.get("sector", "Sin nombre"))
                filtrados.append([item_id, item_label])
        self.sectores_filtrados_options = filtrados
