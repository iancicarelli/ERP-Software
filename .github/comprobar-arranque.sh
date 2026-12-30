#!/bin/sh
# Comprueba que una instalación recién creada responde y deja entrar.
#   sh .github/comprobar-arranque.sh demo|strict
set -eu
modo=$1
docker compose -f docker-compose.yml exec -T -e MODO="$modo" backend node -e '
const base = `http://127.0.0.1:${process.env.PORT}/api`;
const pedir = async (ruta, cuerpo, token) => {
  const r = await fetch(base + ruta, {
    method: cuerpo ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: cuerpo && JSON.stringify(cuerpo),
  });
  return { estado: r.status, datos: await r.json().catch(() => null) };
};
const exigir = (si, que) => { if (!si) { console.error("Falla:", que); process.exit(1); } console.log("Bien:", que); };
(async () => {
  const demo = process.env.MODO === "demo";
  exigir((await pedir("/health/")).estado === 200, "la API y la base responden");
  exigir((await pedir("/pedidos/")).estado === 401, "sin sesión no se ve nada");
  const perfiles = await pedir("/demo/perfiles/");
  exigir(perfiles.estado === (demo ? 200 : 404), `los perfiles de la demo ${demo ? "existen" : "no existen"}`);
  const { ADMIN_USERNAME: username, ADMIN_PASSWORD: password } = process.env;
  const entrada = demo
    ? await pedir("/demo/entrar/", { perfil: perfiles.datos.perfiles[0].perfil })
    : await pedir("/token/", { username, password });
  exigir(entrada.datos?.access, "se puede entrar como administrador");
  const pedidos = await pedir("/pedidos/", undefined, entrada.datos.access);
  exigir(demo ? pedidos.datos.count > 0 : pedidos.datos.count === 0, demo ? "hay datos de ejemplo" : "la base parte vacía");
})();
'
puerto=$(sed -n 's/^FRONTEND_PORT=//p' .env)
curl -fsS "http://127.0.0.1:${puerto:-3000}/login/" | grep -qi "<html"
echo "Bien: la interfaz responde"
