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
base_sucia=false

reiniciar_base() {
  pnpm exec supabase db reset --no-seed ${FINPERZ_SUPABASE_WORKDIR:+--workdir "$FINPERZ_SUPABASE_WORKDIR"} >/dev/null
  base_sucia=false
}

restaurar() {
  if [[ -n "$parche_aplicado" ]]; then
    git apply -R "$parche_aplicado"
    parche_aplicado=""
  fi
}

limpiar() {
  restaurar
  if [[ "$base_sucia" == true ]]; then
    reiniciar_base
  fi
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
  local parche=$1 prueba=$2 asercion=$3 archivo=${4:-tests/garantias/mis-finanzas.test.ts}
  local informe="$temporal/$(basename "$parche").json"
  echo "Control negativo (TS): $parche"
  if [[ "$base_sucia" == true ]]; then
    reiniciar_base
  fi
  git apply "$parche"
  parche_aplicado="$parche"

  if pnpm exec vitest run "$archivo" -t "$prueba" \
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
  local archivo=${4:-tests/garantias/mis-finanzas.test.ts}
  local informe="$temporal/$(basename "$parche").json"
  echo "Control negativo (SQL): $parche"
  git apply "$parche"
  parche_aplicado="$parche"
  reiniciar_base
  base_sucia=true

  if pnpm exec vitest run "$archivo" -t "$prueba" \
    --reporter=default --reporter=json --outputFile="$informe"; then
    echo "La prueba siguió verde al aplicar $parche." >&2
    return 1
  fi

  verificar_informe "$informe" "$prueba" "$asercion"
  restaurar
  echo "ROJO esperado: $parche ($prueba)"
}

probar_control_ts tests/garantias/controles/mis-finanzas-pago-tarjeta-suma-gasto.patch 'pago de tarjeta' "to be '8000000'"
probar_control_sql tests/garantias/controles/mis-finanzas-tope-inversion.patch 'Inversión personal nunca negativa' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-rls-presupuesto.patch 'el contador del negocio' 'expected 1 to be +0'
probar_control_sql tests/garantias/controles/mis-finanzas-g5-rls-operaciones-vinculadas.patch 'el contador del negocio' 'to be +0'
probar_control_sql tests/garantias/controles/mis-finanzas-b2-cuentas-espejo-manual.patch 'Cuentas espejo y 4.1.05' 'expected 201 to be 409'
probar_control_sql tests/garantias/controles/mis-finanzas-m1-ia-sin-proponer.patch 'actor IA real por MCP' 'expected true not to be true'
probar_control_sql tests/garantias/controles/mis-finanzas-m2-ia-puede-confirmar.patch 'actor IA real por MCP' 'Solo una persona puede confirmar'
probar_control_sql tests/garantias/controles/mis-finanzas-m3-reconfirmar-propuesta.patch 'actor IA real por MCP' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m4-descartar-resuelta.patch 'actor IA real por MCP' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m5-asiento-operacion-id-otra-tx.patch 'Integridad e inmutabilidad' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m6-asiento-editar-con-operacion-id.patch 'Integridad e inmutabilidad' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m7-operaciones-vinculadas-mutables.patch 'Integridad e inmutabilidad' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m8-tope-ganancia.patch 'Inversión personal nunca negativa' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m15-presupuesto-otro-libro.patch 'Integridad e inmutabilidad' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m16-presupuesto-no-gasto.patch 'Integridad e inmutabilidad' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m19-pago-tarjeta-no-pasivo.patch 'Integridad e inmutabilidad' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m8c-tope-ganancia-confirmar.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m10c-tope-inversion-confirmar.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-m10n-restar-devoluciones-disponibles.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-c1-espejo-como-personal-confirmar.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-c2-espejo-como-personal-registrar.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-c5-tope-prestamo-a-negocio-confirmar.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-c6-tope-prestamo-de-negocio-confirmar.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-s1-saldos-cuenta-invalida.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-s3-saldos-cuenta-repetida.patch 'Protecciones de confirmación' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-v1-comerciales-sin-permiso-ver.patch 'Seguridad en funciones security definer' 'to deeply equal'
probar_control_sql tests/garantias/controles/mis-finanzas-v2-disponibles-sin-dueno.patch 'Seguridad en funciones security definer' 'to deeply equal'
probar_control_sql tests/garantias/controles/mis-finanzas-a2-devoluciones-pendientes-espejo.patch 'Espejo sin doble conteo' 'to be'
probar_control_sql tests/garantias/controles/mis-finanzas-n1-aportes-pendientes-espejo.patch 'Espejo sin doble conteo' 'to be'
probar_control_sql tests/garantias/controles/mis-finanzas-k1-carrera-bloqueos-espejo.patch 'Concurrencia: confirmar devolución' 'rejected'
probar_control_sql tests/garantias/controles/mis-finanzas-s6-apertura-previa.patch 'Saldos iniciales: operaciones anteriores a fecha_arranque' 'to have a length of +0'
probar_control_sql tests/garantias/controles/mis-finanzas-k1-bloqueo-negocio-registrar.patch 'Concurrencia k1: dos retiros simultáneos' 'rejected'
probar_control_sql tests/garantias/controles/mis-finanzas-k1a-bloqueo-negocio-confirmar.patch 'Concurrencia k1a: confirmar retiro como ganancia' 'rejected'
probar_control_sql tests/garantias/controles/mis-finanzas-f13-fecha-arranque-contador.patch 'Fecha de arranque en camino del contador' "expected 'pendiente_personal' to be 'incluida_en_apertura'"
probar_control_sql tests/garantias/controles/mis-finanzas-n2-sin-reversa-aportes-pendientes.patch 'Fecha de arranque en camino del contador' '10000000'
probar_control_sql tests/garantias/controles/mis-finanzas-m1-carrera-activar-contador.patch 'Concurrencia M1: activar Mis finanzas' 'pendiente_personal'
probar_control_sql tests/garantias/controles/mis-finanzas-m2-descartar-espejo.patch 'Protecciones espejo: no se descarta propuesta espejo' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-r1-reversa-descarta-propuesta.patch 'revertir asiento del negocio descarta sola la propuesta pendiente' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-rv2-reversa-no-toca-confirmada.patch 'revertir asiento del negocio descarta sola la propuesta pendiente' "expected 'descartada' to be 'confirmada'"
probar_control_sql tests/garantias/controles/mis-finanzas-rv6-inicializar-ignora-revertidas.patch 'Reversa rv6: inicializar_mis_finanzas ignora operaciones vinculadas' 'to have a length of +0'
probar_control_sql tests/garantias/controles/mis-finanzas-rv5-disponibles-ignora-retiro-revertido.patch 'Reversa rv5: disponibles_negocio_para_retiro ignora retiros' "expected '0' to be '5000000'"
probar_control_sql tests/garantias/controles/mis-finanzas-rv7-reversa-incluida-en-apertura.patch 'Reversa rv7: revertir una operación incluida_en_apertura' 'Parte 2/3: la reversa de incluida_en_apertura genera corrección personal.'
probar_control_sql tests/garantias/controles/mis-finanzas-v5-cuenta-negocio-medio-pago.patch 'Medio de pago obligatorio' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-rv8-reversa-no-deja-negativo.patch 'Reversa rv8' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-s9-apertura-prestamos.patch 'Apertura préstamos S9/S9b' "expected '0' to be '5000000'"
probar_control_sql tests/garantias/controles/mis-finanzas-s9b-apertura-deuda.patch 'Apertura préstamos S9/S9b' "expected '0' to be '3000000'"
probar_control_sql tests/garantias/controles/mis-finanzas-s10-libro-personal-sin-plan.patch 'Cuestionario «Sí» sin activar S10' 'codigo'
probar_control_sql tests/garantias/controles/mis-finanzas-rv8-g5-mensaje-contador.patch 'G5 en rv8' 'hay retiros o devoluciones posterior'
probar_control_sql tests/garantias/controles/mis-finanzas-r0-fecha-arranque-activacion.patch 'Ventana R0 a activación' 'to be'
probar_control_sql tests/garantias/controles/mis-finanzas-s9-dev-pendiente.patch 'Apertura S9/S9b con devolución pendiente' "expected '3000000' to be '5000000'"
probar_control_sql tests/garantias/controles/mis-finanzas-s9b-dev-pendiente.patch 'Apertura S9/S9b con devolución pendiente' "expected '2000000' to be '3000000'"
probar_control_sql tests/garantias/controles/mis-finanzas-p1-reversa-apertura-espejo.patch 'Lista permitida P1' 'promise resolved'
probar_control_sql tests/garantias/controles/mis-finanzas-rv8-negocio-manual-prestamo.patch 'Reversa comercial manual de préstamos' 'hay devoluciones posteriores'
probar_control_sql tests/garantias/controles/mis-finanzas-rv8-negocio-manual-deuda.patch 'Reversa comercial manual de préstamos' 'hay devoluciones posteriores'
probar_control_sql tests/garantias/controles/mis-finanzas-rv7-manual-s9-prestamo.patch 'Reversa comercial manual absorbida por apertura S9/S9b' 'no se puede revertir todavía'
probar_control_sql tests/garantias/controles/mis-finanzas-rv7-manual-s9b-deuda.patch 'Reversa comercial manual absorbida por apertura S9/S9b' 'no se puede revertir todavía'
probar_control_sql tests/garantias/controles/mis-finanzas-rv7-corte-concurrente.patch 'Concurrencia corte efectivo S9/S9b' 'no se puede revertir todavía'
probar_control_sql tests/garantias/controles/mis-finanzas-rv7-negocio-nuevo-sin-lock.patch 'Concurrencia negocio nuevo durante activación' 'to have a length of 3'
probar_control_sql tests/garantias/controles/mis-finanzas-n1-corte-saldo-cero-prestamo.patch 'Reversa comercial manual devuelta del todo antes de activar' 'no se puede revertir todavía'
probar_control_sql tests/garantias/controles/mis-finanzas-n1-corte-saldo-cero-deuda.patch 'Reversa comercial manual devuelta del todo antes de activar' 'no se puede revertir todavía'
probar_control_sql tests/garantias/controles/mis-finanzas-rv7-primera-activacion-negocio-nuevo.patch 'Concurrencia primera activación' 'to be defined'
probar_control_sql tests/garantias/controles/mis-finanzas-rv7-manual-capital-apertura.patch 'Reversa comercial manual de capital absorbida por apertura' 'no se puede revertir todavía'
probar_control_sql tests/garantias/controles/mis-finanzas-v2-corte-min.patch 'Reversa comercial manual devuelta del todo antes de activar' 'no se puede revertir todavía'
probar_control_sql tests/garantias/controles/mis-finanzas-v1-sin-array-m4.patch 'Invariante M4' "expected 'incluida_en_apertura' to be 'sin_libro_personal'"
probar_control_sql tests/garantias/controles/mis-finanzas-b1-sin-coordinar-altas.patch 'Coordinación B1a' "expected 'sin_libro_personal' to be 'pendiente_personal'"
probar_control_sql tests/garantias/controles/mis-finanzas-b1-m4-sin-respaldo-apertura.patch 'Coordinación B1b' "expected 'incluida_en_apertura' to be 'sin_libro_personal'"
probar_control_sql tests/garantias/controles/mis-finanzas-b2-rv8-manual-capital-devuelto.patch 'Reversa comercial manual de capital ya devuelto antes de activar' 'hay retiros o devoluciones posterior'
probar_control_sql tests/garantias/controles/mis-finanzas-b1-sin-coordinar-altas.patch 'Concurrencia B2' 'cerrojo advisory'
probar_control_sql tests/garantias/controles/mis-finanzas-p1-sin-control-compensada.patch 'Parte 1/3 B2/G5' 'La operación compensada se rechaza con 409.'
probar_control_sql tests/garantias/controles/mis-finanzas-p1-formula-sin-pendientes.patch 'Parte 1/3 B2/G5' 'La fórmula única resta el aporte pendiente simultáneo.'
probar_control_sql tests/garantias/controles/mis-finanzas-p1-sin-lock-libro-negocio.patch 'Parte 1/3 · bloqueo explícito FOR UPDATE' 'El libro del negocio se bloquea FOR UPDATE y serializa las reversas.'
probar_control_sql tests/garantias/controles/mis-finanzas-p1-b1-piso-comercial.patch 'Parte 1/3 B1' 'B1: compensada sin_libro_personal se rechaza con 409.'
probar_control_sql tests/garantias/controles/mis-finanzas-p1-b2-orden-bloqueo.patch 'Parte 1/3 B2 · orden de bloqueo' 'B2: la pata personal no toma el libro del negocio (sin deadlock).'
probar_control_sql tests/garantias/controles/mis-finanzas-p1-g5-mensaje-con-fecha-monto.patch 'Parte 1/3 B2/G5' 'El 409 por compensada no filtra fecha ni monto.'
probar_control_sql tests/garantias/controles/mis-finanzas-p2-sin-asiento-correccion.patch 'Parte 2/3 · 6 tipos' 'Parte 2/3: se marca asiento_correccion_id' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-corregir-contra-banco.patch 'Parte 2/3 · 6 tipos' 'Parte 2/3: la corrección va contra 3.1.01 y la cuenta espejo' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-corregir-contra-4-1-05.patch 'Parte 2/3 · 6 tipos' 'Parte 2/3: la corrección va contra 3.1.01 y la cuenta espejo' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-retiro-por-total.patch 'Parte 2/3 · 6 tipos' 'Parte 2/3: el retiro corrige solo la devolución, no el total.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-fecha-sin-arranque-ni-mes.patch 'Parte 2/3 · fechas' 'Parte 2/3: la fecha de corrección respeta el arranque personal.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-permitir-reversa-p1.patch 'Parte 2/3 · P1, MCP IA' 'Parte 2/3: P1 bloquea revertir la corrección y las aperturas espejo.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-copiar-actor-ia.patch 'Parte 2/3 · P1, MCP IA' 'Parte 2/3: la corrección siempre es actor proceso sin aprobador.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-vista-comercial-expone-correccion.patch 'Parte 2/3 · P1, MCP IA' 'Parte 2/3: la vista comercial no expone asiento_correccion_id.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-tragar-error.patch 'Parte 2/3 · falla forzada' 'Parte 2/3: la falla de la corrección deshace toda la reversa con 409 genérico.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-filtrar-detalle-falla.patch 'Parte 2/3 · falla forzada' 'Parte 2/3: la falla de la corrección deshace toda la reversa con 409 genérico.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-sacar-guarda-marca.patch 'Parte 2/3 · marca única' 'Parte 2/3: asiento_correccion_id se fija una sola vez.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-permitir-execute-correccion.patch 'Parte 2/3 · marca única' 'Parte 2/3: la corrección no es ejecutable desde authenticated ni finperz_mcp.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-fecha-antes-de-bloquear-personal.patch 'Parte 2/3 · concurrencia' 'Parte 2/3: la fecha se calcula después de bloquear el libro personal.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-sin-ajuste.patch 'Parte 3/3 · f13 dueña y contador' 'Parte 3/3: f13 crea asiento de ajuste y marca la operación.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-fecha-sin-arranque.patch 'Parte 3/3 · f13 fechas' 'Parte 3/3: el ajuste f13 respeta el arranque personal.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-vista-expone-ajuste.patch 'Parte 3/3 · negocio creado tras activar' 'Parte 3/3: la vista comercial no expone asiento_ajuste_apertura_id.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p2-permitir-reversa-p1.patch 'Parte 3/3 · f13 dueña y contador' 'Parte 3/3: P1 bloquea revertir manualmente el ajuste f13.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-sin-siembra-espejo.patch 'Parte 3/3 · negocio post-activación' 'Parte 3/3 B1: la cuenta espejo sembrada iguala saldo previo más ajuste.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-sin-piso-espejo.patch 'Parte 3/3 · piso del espejo' 'Parte 3/3 B2: f13 del contador que reduce el espejo se rechaza con 409 genérico' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-sin-guarda-contexto.patch 'Parte 3/3 · f13 dentro de SAVEPOINT' 'Parte 3/3 B3: la Transición 4 rechaza la marca de ajuste en una transacción posterior.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-sin-setear-contexto.patch 'Parte 3/3 · f13 dentro de SAVEPOINT' 'Parte 3/3 B3: f13 del contador funciona dentro de un SAVEPOINT.' tests/garantias/reversa-apertura.test.ts
probar_control_sql tests/garantias/controles/mis-finanzas-p3-tragar-error-ajuste.patch 'Parte 3/3 · negocio creado tras activar' 'Parte 3/3: la falla del ajuste deshace toda la operación con 409 genérico.' tests/garantias/reversa-apertura.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-detector-dolares.patch '#425 caso 2' 'Se esperaba un rechazo del chat.' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-detector-dolares.patch '#425 caso 3' 'Se esperaba un rechazo del chat.' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-freno-monedas.patch '#425 caso 1' 'Se esperaba un rechazo del chat.' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-freno-monedas.patch '#425 caso 4' 'Se esperaba un rechazo del chat.' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-freno-monedas.patch '#425 caso 5' 'Se esperaba un rechazo del chat.' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-freno-monedas.patch '#425 caso 6' 'Se esperaba un rechazo del chat.' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-guarda-servidor.patch '#425 · freno de servidor' 'expected 201 to be 400' tests/garantias/mis-finanzas-dolares.test.ts
probar_control_ts tests/garantias/controles/pool-451-max-10-sin-idle.patch 'tope: dos instancias' 'Las doce transacciones terminan sin 53300.' tests/garantias/pool-conexiones-451.test.ts
probar_control_ts tests/garantias/controles/pool-451-max-10-sin-idle.patch 'liberación: las conexiones ociosas' 'La tercera instancia entra sin 53300.' tests/garantias/pool-conexiones-451.test.ts
probar_control_ts tests/garantias/controles/pool-451-sin-prepare-false.patch 'aislamiento: dos personas' 'Ninguna sentencia queda preparada en la sesión.' tests/garantias/pool-conexiones-451.test.ts
probar_control_ts tests/garantias/controles/pool-451-prepare-segun-la-url.patch 'prepare: false sigue al puerto final' 'Pasar a 6543 desactiva las sentencias preparadas.' packages/db/src/url-motor.test.ts
probar_control_ts tests/garantias/controles/registro-451-sin-marca-del-pooler.patch 'reconoce el caso real del pooler' "pool_agotado" apps/web/registro-errores.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-detector-pases.patch '#432 · pase claro' 'gasto' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-sin-guarda-pase-servidor.patch '#432 · guarda de servidor' 'Se esperaba un rechazo del chat.' packages/motor/src/mis-finanzas.test.ts
probar_control_ts tests/garantias/controles/mis-finanzas-chat-pase-sentido-invertido.patch '#432 · API REST: el pase claro' '3000000' tests/garantias/mis-finanzas-chat-pases.test.ts
comprobar_arbol_limpio
