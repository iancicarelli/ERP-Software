const { execFileSync } = require('node:child_process');

const { PrismaClient } = require('@prisma/client');

const PLANTILLA = 'nexo_pruebas_plantilla';

/** Migra una base plantilla. Copiarla es mucho más rápido que migrar en cada archivo. */
module.exports = async () => {
  process.env.TZ = 'UTC';
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Falta TEST_DATABASE_URL, por ejemplo postgresql://nexo:x@127.0.0.1:5432/nexo');

  const admin = new PrismaClient({ datasourceUrl: url });
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${PLANTILLA}" WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE "${PLANTILLA}"`);
  await admin.$disconnect();

  const plantilla = new URL(url);
  plantilla.pathname = `/${PLANTILLA}`;
  plantilla.search = '';
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: plantilla.toString() },
    stdio: 'pipe',
  });
};
