#!/bin/sh
# La imagen de producción no trae ts-node: ahí se usa el seed ya compilado por
# `npm run build`. En desarrollo se corre el .ts, para no usar un dist/ viejo.
set -e

if [ "$NODE_ENV" = "production" ]; then
  exec node dist/seed/prisma/seed.js "$@"
fi
exec node_modules/.bin/ts-node --project prisma/tsconfig.json prisma/seed.ts "$@"
