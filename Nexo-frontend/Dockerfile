# ============================================================================
# Frontend de Nexo (Reflex)
#
# Reflex compila Python a una app de React. Se compila al construir la imagen:
# el contenedor arranca sin internet y sin volver a compilar (`servir.py`).
#
#   dev     → objetivo de desarrollo, compila al arrancar (usado por el override)
#   runtime → objetivo por defecto: interfaz y websocket en un solo puerto
# ============================================================================

FROM python:3.11-slim AS dev

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    REFLEX_TELEMETRY_ENABLED=false \
    PATH="/home/app/.local/bin:${PATH}"

# curl/unzip: Reflex descarga bun para construir el frontend.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl unzip ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 1000 app
WORKDIR /app
RUN chown app:app /app
USER app

COPY --chown=app:app requirements.txt ./
RUN pip install --no-cache-dir --user -r requirements.txt

COPY --chown=app:app . .

# Descarga bun + los paquetes de node y genera .web/.
RUN reflex init

EXPOSE 3000 8000
CMD ["reflex", "run", "--env", "dev", "--backend-host", "0.0.0.0"]


# ── runtime ─────────────────────────────────────────────────────────────────
FROM dev AS runtime

# Puerto que verá el navegador. Queda escrito en la interfaz compilada, así que
# cambiarlo exige reconstruir. Con HTTPS por delante no importa: usa el 443.
ARG FRONTEND_PORT=3000
ENV REFLEX_FRONTEND_PORT=${FRONTEND_PORT} \
    REFLEX_BACKEND_PORT=${FRONTEND_PORT}

RUN reflex export --frontend-only --no-zip

EXPOSE ${FRONTEND_PORT}
CMD ["python", "servir.py"]
