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
temporal=$(mktemp -d "$PWD/.cache/controles-mis-finanzas.XXXXXXXX")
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

  if pnpm exec vitest run tests/garantias/mis-finanzas.test.ts -t "$prueba" \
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

  if pnpm exec vitest run tests/garantias/mis-finanzas.test.ts -t "$prueba" \
    --reporter=default --reporter=json --outputFile="$informe"; then
    echo "La prueba siguió verde al aplicar $parche." >&2
    return 1
  fi

  verificar_informe "$informe" "$prueba" "$asercion"
  restaurar
  echo "ROJO esperado: $parche ($prueba)"
}

probar_control_ts tests/garantias/controles/mis-finanzas-pago-tarjeta-suma-gasto.patch 'pago de tarjeta' "to be '8000000'"
probar_control_sql tests/garantias/controles/mis-finanzas-tope-inversion.patch 'tope inversión 409' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-rls-presupuesto.patch 'el contador del negocio' 'expected 1 to be +0'
comprobar_arbol_limpio
