#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

comprobar_arbol_limpio() {
  local estado
  estado=$(git status --porcelain)
  if [[ -n "$estado" ]]; then
    echo 'Los controles negativos requieren un árbol de Git limpio.' >&2
    return 1
  fi
}
comprobar_arbol_limpio

mkdir -p .cache
temporal=$(mktemp -d "$PWD/.cache/controles-google.XXXXXXXX")
parche_aplicado=""
necesita_reset_db=false

restaurar() {
  if [[ -n "$parche_aplicado" ]]; then
    git apply -R "$parche_aplicado"
    parche_aplicado=""
  fi
  if [[ "$necesita_reset_db" == true ]]; then
    pnpm exec supabase db reset --no-seed ${FINPERZ_SUPABASE_WORKDIR:+--workdir "$FINPERZ_SUPABASE_WORKDIR"} >/dev/null
    necesita_reset_db=false
  fi
}

limpiar() {
  restaurar
  rm -rf -- "$temporal"
}

trap limpiar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

verificar_informe() {
  local informe=$1 prueba=$2 asercion=$3
  if [[ ! -s "$informe" ]]; then
    echo "Vitest no generó el informe JSON esperado ($informe)." >&2
    return 1
  fi

  # Un fallo de arranque (p. ej. Postgres inaccesible), de compilación o de otra prueba no demuestra la protección.
  node --input-type=module - "$informe" "$prueba" "$asercion" <<'JS'
import { readFileSync } from 'node:fs';

const [, , ruta, prueba, asercion] = process.argv;
const datos = JSON.parse(readFileSync(ruta, 'utf8'));
const resultados = (datos.testResults ?? []).flatMap((archivo) => archivo.assertionResults ?? []);
const fallidas = resultados.filter((r) => r.status === 'failed');
const pasadas = resultados.filter((r) => r.status === 'passed');

if (datos.numFailedTests !== 1 || fallidas.length !== 1 || pasadas.length !== 0) {
  throw new Error(
    `Vitest no ejecutó y falló exactamente la prueba esperada ("${prueba}"): ` +
    `failed=${datos.numFailedTests}, passed=${datos.numPassedTests}, pending=${datos.numPendingTests}.`,
  );
}

const fallo = fallidas[0];
const titulo = fallo.fullName || fallo.title || '';
if (!titulo.includes(prueba)) {
  throw new Error(`Falló una prueba distinta a la esperada: "${titulo}" (se esperaba "${prueba}").`);
}

const mensajes = (fallo.failureMessages ?? []).join('\n');
if (!mensajes.includes(asercion)) {
  throw new Error(`La prueba falló pero sin la aserción esperada ("${asercion}"):\n${mensajes}`);
}
JS
}

probar_control_ts() {
  local parche=$1 prueba=$2 asercion=$3
  local informe="$temporal/$(basename "$parche").json"
  echo "Control negativo (TS): $parche"
  git apply "$parche"
  parche_aplicado="$parche"

  if pnpm exec vitest run tests/garantias/ingreso-google.test.ts -t "$prueba" \
    --reporter=default --reporter=json --outputFile="$informe"; then
    echo "La prueba siguió verde al aplicar $parche." >&2
    return 1
  fi

  verificar_informe "$informe" "$prueba" "$asercion"
  restaurar
  echo "ROJO esperado: $parche ($prueba)"
}

probar_control_sql() {
  local parche=$1 prueba=$2 asercion=$3
  local informe="$temporal/$(basename "$parche").json"
  echo "Control negativo (SQL): $parche"
  git apply "$parche"
  parche_aplicado="$parche"
  necesita_reset_db=true
  pnpm exec supabase db reset --no-seed ${FINPERZ_SUPABASE_WORKDIR:+--workdir "$FINPERZ_SUPABASE_WORKDIR"} >/dev/null

  if pnpm exec vitest run tests/garantias/ingreso-google.test.ts -t "$prueba" \
    --reporter=default --reporter=json --outputFile="$informe"; then
    echo "La prueba siguió verde al aplicar $parche." >&2
    return 1
  fi

  verificar_informe "$informe" "$prueba" "$asercion"
  restaurar
  echo "ROJO esperado: $parche ($prueba)"
}

probar_control_ts tests/garantias/controles/google-vuelta-a-raiz.patch 'Criterios 2 y 7' "expected '/' to be '/segundo-factor'"
probar_control_ts tests/garantias/controles/google-vuelta-respeta-next.patch 'Criterios 2 y 7' "expected 'https://otro.sitio' to be '/segundo-factor'"
probar_control_ts tests/garantias/controles/google-accion-apagada-llama-oauth.patch 'Criterio 1 y 1b' 'expected true to be false'
probar_control_ts tests/garantias/controles/google-vuelta-apagada-canjea.patch 'Criterio 1 y 1b' 'expected true to be false'
probar_control_ts tests/garantias/controles/google-interruptor-prendido-por-defecto.patch 'Criterio 1 y 1b' 'expected true to be false'
probar_control_ts tests/garantias/controles/google-redirect-desde-host.patch 'Criterio 1 y 1b' 'https://app.ejemplo.test/acceso/google'
probar_control_ts tests/garantias/controles/google-sin-app-url-usa-host.patch 'Criterio 1 y 1b' 'expected true to be false'
probar_control_ts tests/garantias/controles/google-sin-app-url-llama-oauth.patch 'Criterio 1 y 1b' 'expected true to be false'
probar_control_ts tests/acceso/controles/aal2.patch 'Criterio 2:' 'promise resolved'
probar_control_sql tests/garantias/controles/google-trigger-solo-email.patch 'Criterio 2:' "actor_tipo: 'persona'"
probar_control_sql tests/garantias/controles/google-trigger-cualquier-provider.patch 'Criterio 5:' "actor_tipo: 'persona'"
probar_control_sql tests/garantias/controles/google-invitacion-sin-correo.patch 'Criterio 4:' 'expected [ 403, 404 ] to include 201'
comprobar_arbol_limpio
