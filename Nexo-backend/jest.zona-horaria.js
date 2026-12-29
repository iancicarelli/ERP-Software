/**
 * Toda la suite corre en hora de Chile. En UTC (como en Docker o en CI) no se
 * vería una fecha interpretada en la zona del servidor.
 */
module.exports = () => {
  process.env.TZ = 'America/Santiago';
};
