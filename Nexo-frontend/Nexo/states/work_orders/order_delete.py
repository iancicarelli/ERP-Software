import reflex as rx

from ...config.settings import API_BASE_URL
from ..cache.cache_signal_state import CacheSignalState


async def eliminar_orden(state, order_id: int):
    """
    Borra una orden y recarga la tabla desde la que se borró.

    La comparten las dos tablas de órdenes (el listado y la ficha del cliente).
    Es un generador: cada `confirm_delete` reenvía sus eventos con `yield`.
    """
    response = await state.fetch_with_auth(
        url=f"{API_BASE_URL}/ordenes/{order_id}/",
        method="DELETE",
    )

    if response is None:
        yield rx.toast.error("No se pudo conectar con el servidor")
        return
    if response.status_code == 401:
        yield state.logout()
        return

    # 404: otra persona ya la borró. La tabla quedó vieja, así que se recarga.
    if response.status_code == 404:
        yield rx.toast.warning("La orden ya no existe")
    elif response.status_code == 204:
        yield rx.toast.success("Orden eliminada correctamente")
    elif response.status_code == 403:
        yield rx.toast.error("No tienes permiso para eliminar órdenes")
        return
    else:
        yield rx.toast.error(f"No se pudo eliminar la orden (error {response.status_code})")
        return

    # Avisa a las demás tablas de órdenes que tengan resultados guardados.
    yield CacheSignalState.invalidate(state.get_endpoint())
    state.invalidate_cache()

    salida = await state._perform_load()
    # Era la última fila de la última página: se vuelve a la anterior.
    if salida is None and state.page > 1 and not state.ordenes:
        state.page -= 1
        salida = await state._perform_load()
    if salida is not None:
        yield salida
