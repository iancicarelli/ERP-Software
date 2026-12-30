import os
from pathlib import Path

from dotenv import load_dotenv

# `Nexo-frontend/.env`, para correr sin Docker. No pisa una variable ya definida.
load_dotenv(Path(__file__).resolve().parents[2] / ".env")

# URL del backend vista desde donde corre Reflex: dentro de Docker, el nombre del
# servicio. La usa el servidor, nunca el navegador.
API_BASE_URL = os.getenv("API_BASE_URL") or "http://localhost:3001/api"
