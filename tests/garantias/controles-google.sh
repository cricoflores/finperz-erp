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

trap restaurar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

probar_control_ts() {
  local parche=$1 prueba=$2
  echo "Control negativo (TS): $parche"
  git apply "$parche"
  parche_aplicado="$parche"

  if pnpm exec vitest run tests/garantias/ingreso-google.test.ts -t "$prueba"; then
    echo "La prueba siguió verde al aplicar $parche." >&2
    return 1
  fi

  restaurar
  echo "ROJO esperado: $parche ($prueba)"
}

probar_control_sql() {
  local parche=$1 prueba=$2
  echo "Control negativo (SQL): $parche"
  git apply "$parche"
  parche_aplicado="$parche"
  necesita_reset_db=true
  pnpm exec supabase db reset --no-seed ${FINPERZ_SUPABASE_WORKDIR:+--workdir "$FINPERZ_SUPABASE_WORKDIR"} >/dev/null

  if pnpm exec vitest run tests/garantias/ingreso-google.test.ts -t "$prueba"; then
    echo "La prueba siguió verde al aplicar $parche." >&2
    return 1
  fi

  restaurar
  echo "ROJO esperado: $parche ($prueba)"
}

probar_control_ts tests/garantias/controles/google-vuelta-a-raiz.patch 'Criterios 2 y 7'
probar_control_ts tests/garantias/controles/google-vuelta-respeta-next.patch 'Criterios 2 y 7'
probar_control_ts tests/garantias/controles/google-accion-apagada-llama-oauth.patch 'Criterio 1 y 1b'
probar_control_ts tests/garantias/controles/google-vuelta-apagada-canjea.patch 'Criterio 1 y 1b'
probar_control_ts tests/garantias/controles/google-interruptor-prendido-por-defecto.patch 'Criterio 1 y 1b'
probar_control_ts tests/garantias/controles/google-redirect-desde-host.patch 'Criterio 1 y 1b'
probar_control_ts tests/garantias/controles/google-sin-app-url-usa-host.patch 'Criterio 1 y 1b'
probar_control_ts tests/garantias/controles/google-sin-app-url-llama-oauth.patch 'Criterio 1 y 1b'
probar_control_ts tests/acceso/controles/aal2.patch 'Criterio 2:'
probar_control_sql tests/garantias/controles/google-trigger-solo-email.patch 'Criterio 2:'
probar_control_sql tests/garantias/controles/google-trigger-cualquier-provider.patch 'Criterio 5:'
probar_control_sql tests/garantias/controles/google-invitacion-sin-correo.patch 'Criterio 4:'
comprobar_arbol_limpio
