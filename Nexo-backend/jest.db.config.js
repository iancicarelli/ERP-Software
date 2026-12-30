/**
 * Pruebas contra un PostgreSQL de verdad: `npm run test:db`, con
 * TEST_DATABASE_URL apuntando a un servidor donde se puedan crear bases. No usa
 * ni toca la base de la aplicación: cada archivo crea la suya y la borra.
 *
 * @type {import('jest').Config}
 */
module.exports = {
  ...require('./jest.config.js'),
  testRegex: '.*\\.db\\.ts$',
  globalSetup: '<rootDir>/pruebas/preparar.js',
  testTimeout: 30_000,
};
