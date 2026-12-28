#!/bin/sh
# Prepara la base antes de iniciar: aplica las migraciones pendientes y siembra
# solo si está vacía. Si algo falla, el contenedor no arranca.
set -e

node_modules/.bin/prisma migrate deploy
sh prisma/sembrar.sh --si-vacia

# exec: el proceso final queda como PID 1 y recibe la señal de apagado.
exec "$@"
