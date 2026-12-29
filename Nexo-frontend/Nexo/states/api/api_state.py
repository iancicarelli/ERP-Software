import reflex as rx
import httpx
import asyncio
from typing import Any, Optional, ClassVar

from ...config.settings import API_BASE_URL, DEMO_MODE
from ..login.login_state import AuthState


class APIState(AuthState):
    # Mensaje de error de red visible en la UI (vacío = sin error).
    api_error: str = ""

    _http_client: ClassVar[httpx.AsyncClient | None] = None
    _refresh_lock: ClassVar[asyncio.Lock | None] = None

    def set_api_error(self, message: str):
        self.api_error = message

    def clear_api_error(self):
        self.api_error = ""

    @classmethod
    def get_http_client(cls) -> httpx.AsyncClient:
        if cls._http_client is None or cls._http_client.is_closed:
            cls._http_client = httpx.AsyncClient(
                timeout=httpx.Timeout(10.0),
                limits=httpx.Limits(
                    max_connections=20,
                    max_keepalive_connections=10,
                ),
            )
        return cls._http_client

    @classmethod
    def get_refresh_lock(cls) -> asyncio.Lock:
        if cls._refresh_lock is None:
            cls._refresh_lock = asyncio.Lock()
        return cls._refresh_lock

    async def _traer_todo(
        self, endpoint: str, params: dict | None = None, page_size: int = 500
    ) -> tuple[list[dict] | None, Any]:
        """
        Todas las páginas de un listado: `(filas, None)`.

        Si falla cualquier página devuelve `(None, salida)`: una lista a medias
        no se puede distinguir de una completa y terminaría en caché. `salida`
        es la redirección a /login cuando fue un 401; hay que devolverla desde
        el evento para que llegue al navegador.
        """
        filas: list[dict] = []
        page = 1
        while True:
            response = await self.fetch_with_auth(
                url=f"{API_BASE_URL}{endpoint}",
                params={**(params or {}), "page": page, "page_size": page_size},
            )
            if response is None or response.status_code != 200:
                print(
                    f"Error API {endpoint} (página {page}): "
                    f"{response.status_code if response is not None else 'Sin respuesta'}"
                )
                if response is not None and response.status_code == 401:
                    return None, self.logout()
                return None, None

            data = response.json()
            if isinstance(data, list):
                return data, None
            filas.extend(data["results"])
            if data.get("next") is None:
                return filas, None
            page += 1

    async def fetch_with_auth(
        self,
        url: str,
        method: str = "GET",
        params: dict | None = None,
        json_data: dict | None = None,
        timeout: float = 10.0,
    ) -> Optional[httpx.Response]:

        if not self.access_token and not DEMO_MODE:
            print("APIState: No hay access_token, request cancelada")
            return None

        client = self.get_http_client()

        def _headers(token: str) -> dict:
            """
            Con token, el Bearer de siempre. Sin token y en modo demo, el id del
            visitante: es lo que hace que el presupuesto de la demostración sea
            por navegador y no uno solo para todos.

            No se mandan los dos: un Bearer válido no necesita presupuesto, y un
            Bearer roto tiene que seguir dando 401 —si cayera en la sesión
            anónima, el auto-refresh nunca se dispararía y el usuario logueado
            pasaría a navegar como visitante sin enterarse.
            """
            if token:
                return {"Authorization": f"Bearer {token}"}
            return {"X-Demo-Session": self._asegurar_demo_session_id()}

        async def _make_request(token: str) -> httpx.Response:
            headers = _headers(token)

            if method == "GET":
                return await client.get(url, params=params, headers=headers, timeout=timeout)

            if method == "POST":
                return await client.post(url, json=json_data, headers=headers, timeout=timeout)

            if method == "PUT":
                return await client.put(url, json=json_data, headers=headers, timeout=timeout)

            if method == "PATCH":
                return await client.patch(url, json=json_data, headers=headers, timeout=timeout)

            if method == "DELETE":
                return await client.delete(url, headers=headers, timeout=timeout)

            raise ValueError(f"Método HTTP no soportado: {method}")

        # Limpiar cualquier error previo antes de intentar la request:
        # si esta tiene éxito, el banner desaparece sin acción del usuario.
        self.api_error = ""

        try:
            token_used = self.access_token
            response = await _make_request(token_used)

            if response.status_code == 401:
                # Sin token no hay nada que refrescar: el 401 significa que se
                # agotó el presupuesto de la demo. Se deja la marca para que
                # /login lo explique, y el llamador hace lo de siempre con un
                # 401 — `logout()`.
                if not token_used:
                    self.demo_agotada = "1"
                    print("APIState: la sesión de demostración terminó")
                    return response

                print("APIState: Token expirado, intentando refresh...")

                async with self.get_refresh_lock():
                    # Re-chequear adentro del lock: si otro request ya refrescó
                    # el token mientras esperábamos, no refrescamos de nuevo
                    if self.access_token == token_used:
                        await self.do_refresh()

                if not self.access_token:
                    print("APIState: Refresh falló, usuario debe relogear")
                    return response

                response = await _make_request(self.access_token)

            return response

        except httpx.RequestError as e:
            print(f"APIState: Error de red: {e}")
            self.api_error = "Error de conexión. Verificá tu red e intentá de nuevo."
            return None

        except Exception as e:
            print(f"APIState: Error inesperado: {e}")
            self.api_error = "Ocurrió un error inesperado. Intentá de nuevo."
            return None
