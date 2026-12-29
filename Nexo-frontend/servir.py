"""
Arranque de producción: sirve lo que `reflex export` compiló al construir la
imagen. `reflex run --env prod` volvería a descargar los paquetes de npm y a
compilar en cada arranque, y sin internet no levantaría.

La interfaz y el websocket de Reflex van por un mismo puerto.
"""
import os

from reflex.config import get_config
from reflex.constants import Env
from reflex.environment import environment
# Desde `reflex.state` y no `reflex.istate.manager`: ese módulo, importado
# primero, choca con un import circular de la librería.
from reflex.state import reset_disk_state_manager
from reflex.utils.exec import get_app_instance_from_file

reset_disk_state_manager()

environment.REFLEX_ENV_MODE.set(Env.PROD)
environment.REFLEX_SKIP_COMPILE.set(True)
environment.REFLEX_MOUNT_FRONTEND_COMPILED_APP.set(True)

# `exec`: granian queda como PID 1 y recibe la señal de apagado de Docker.
# Un solo worker: el estado de cada visitante vive en ese proceso.
os.execvp(
    "granian",
    [
        "granian",
        "--log-level", "warning",
        "--host", "0.0.0.0",
        "--port", str(get_config().frontend_port),
        "--workers", "1",
        "--interface", "asgi",
        "--factory", get_app_instance_from_file(),
    ],
)
