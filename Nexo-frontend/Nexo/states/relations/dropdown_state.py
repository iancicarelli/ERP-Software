import time
from typing import ClassVar
import reflex as rx
from ...states.api.api_state import APIState

class DropdownState(APIState):
    elementos_options: list[list[str]] = []
    direcciones_options: list[list[str]] = []
    sectores_options: list[list[str]] = []

    loading_elementos: bool = False
    loading_direcciones: bool = False
    loading_sectores: bool = False

    # Cache TTL para catálogos casi estáticos. Es de cada sesión, igual que las
    # opciones: si fuera compartido, el segundo usuario vería listas vacías.
    _dropdown_cache_ts: dict = {}
    _DROPDOWN_TTL: ClassVar[int] = 600  # 10 minutos

    async def load_elementos(self):
        now = time.time()
        if now - self._dropdown_cache_ts.get("elementos", 0) < self._DROPDOWN_TTL:
            return
        self.loading_elementos = True
        try:
            all_items, salida = await self._traer_todo("/elementos/")
            if all_items is None:
                return salida

            opciones = []
            for item in all_items:
                if isinstance(item, dict):
                    item_id = str(item.get("id", ""))
                    item_nombre = str(item.get("elemento", "Sin nombre"))
                    opciones.append([item_id, item_nombre])

            self.elementos_options = opciones
            self._dropdown_cache_ts["elementos"] = time.time()

        except Exception as e:
            print(f"Excepción cargando elementos: {e}")
            
        finally:
            self.loading_elementos = False

    async def load_direcciones_by_cliente(self, cliente_id: int):
        if not cliente_id or cliente_id <= 0:
            self.direcciones_options = []
            return

        self.loading_direcciones = True
        # Las del cliente anterior no sirven aunque esta carga falle.
        self.direcciones_options = []
        try:
            all_items, salida = await self._traer_todo("/direcciones/", {"cliente_id": cliente_id})
            if all_items is None:
                return salida

            opciones = []
            for item in all_items:
                if isinstance(item, dict):
                    item_id = str(item.get("id", ""))
                    item_dir = str(item.get("direccion", "Sin dirección"))
                    opciones.append([item_id, item_dir])
                        
            self.direcciones_options = opciones
                
        except Exception as e:
            print(f"Excepción cargando direcciones: {e}")
            
        finally:
            self.loading_direcciones = False

    async def load_sectores(self):
        now = time.time()
        if now - self._dropdown_cache_ts.get("sectores", 0) < self._DROPDOWN_TTL:
            return
        self.loading_sectores = True
        try:
            all_items, salida = await self._traer_todo("/sectores/")
            if all_items is None:
                return salida

            opciones = []
            for item in all_items:
                if isinstance(item, dict):
                    item_id = str(item.get("id", ""))
                    item_nombre = f"{item.get('sector', 'Sin nombre')} ({item.get('zona_str', '')})"
                    opciones.append([item_id, item_nombre])

            self.sectores_options = opciones
            self._dropdown_cache_ts["sectores"] = time.time()

        except Exception as e:
            print(f"Excepción cargando sectores: {e}")

        finally:
            self.loading_sectores = False