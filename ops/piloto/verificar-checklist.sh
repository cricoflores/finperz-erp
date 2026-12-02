#!/usr/bin/env bash
# Checklist del proyecto de Supabase del piloto (issue #33). La corre Cristian, no un bot.
# Variables:
#   FINPERZ_PILOTO_URL            https://<proyecto>.supabase.co
#   FINPERZ_SUPABASE_PUBLIC_KEY   la llave pública (publishable/anon) del proyecto
#   FINPERZ_PILOTO_TOKEN          token de sesión (aal2) de un usuario de prueba del piloto
#   FINPERZ_COPIAS_DATABASE_URL   la conexión de las copias (Session pooler)
#   FINPERZ_REPO                  owner/repo de GitHub (por defecto cricoflores/finperz-erp)
# Requiere curl, psql y gh con sesión de un administrador del repo (para leer los nombres de los
# secretos, nunca sus valores). Sale con código 1 si algún punto falla.
set -uo pipefail
fallas=0
ok() { printf '  ✓ %s\n' "$1"; }
mal() { printf '  ✗ %s\n' "$1"; fallas=$((fallas + 1)); }
psql_bin="${FINPERZ_PG_BIN:+$FINPERZ_PG_BIN/}psql"

echo "1. API de datos (PostgREST) apagada"
codigo=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: ${FINPERZ_SUPABASE_PUBLIC_KEY}" \
  -H "Authorization: Bearer ${FINPERZ_PILOTO_TOKEN}" "${FINPERZ_PILOTO_URL%/}/rest/v1/")
if [[ "$codigo" =~ ^(404|502|503)$ ]]; then ok "GET /rest/v1/ con un token válido responde $codigo, sin datos"; else mal "GET /rest/v1/ responde $codigo: la API de datos sigue expuesta"; fi

echo "2. Región São Paulo (sa-east-1)"
if [[ "${FINPERZ_COPIAS_DATABASE_URL}" == *sa-east-1* ]]; then ok "la conexión del pooler apunta a sa-east-1"; else mal "la conexión no apunta a sa-east-1: revisá la región del proyecto"; fi

echo "3. Roles de FINPERZ en la base"
roles=$("$psql_bin" "${FINPERZ_COPIAS_DATABASE_URL}" -XAtqc "select rolname || ':' || rolcanlogin || ':' || (rolsuper or rolbypassrls or rolinherit)
  from pg_roles where rolname in ('finperz_motor', 'finperz_cotizador', 'finperz_aprobador', 'finperz_mcp', 'finperz_lectura_saldos') order by 1") || roles=""
# finperz_motor y finperz_lectura_saldos tienen login; los demás no. Ninguno tiene privilegios administrativos.
for rol in finperz_motor finperz_cotizador finperz_aprobador finperz_mcp finperz_lectura_saldos; do
  linea=$(grep "^${rol}:" <<< "$roles")
  con_login=$([[ $rol == finperz_motor || $rol == finperz_lectura_saldos ]] && echo true || echo false)
  esperado="${rol}:${con_login}:false"
  if [[ "$linea" == "$esperado" ]]; then ok "$rol: login $([[ $con_login == true ]] && echo habilitado || echo deshabilitado), sin privilegios administrativos"
  else mal "$rol: esperado ${esperado#*:}, encontrado ${linea#*:}"; fi
done

echo "4. Environment copias-piloto: solo main, con los secretos de copias, y ninguno a nivel repositorio"
repo="${FINPERZ_REPO:-cricoflores/finperz-erp}"
if ! politica=$(gh api "repos/${repo}/environments/copias-piloto" --jq '.deployment_branch_policy
    | if . == null then "todas" elif .custom_branch_policies then "elegidas" else "protegidas" end' 2>/dev/null); then
  mal "no existe el environment copias-piloto en ${repo}"
else
  ramas=$(gh api "repos/${repo}/environments/copias-piloto/deployment-branch-policies" \
    --jq '[.branch_policies[] | .type + ":" + .name] | sort | join(",")' 2>/dev/null)
  if [[ "$politica" == "elegidas" && "$ramas" == "branch:main" ]]; then ok "copias-piloto solo admite main"
  else mal "copias-piloto admite ramas «${politica}» (${ramas:-sin lista}); tiene que ser solo main"; fi
  cargados=$(gh api "repos/${repo}/environments/copias-piloto/secrets" --paginate --jq '.secrets[].name' 2>/dev/null)
  for secreto in FINPERZ_COPIAS_{DATABASE_URL,AGE_RECIPIENT,S3_ENDPOINT,S3_REGION,S3_BUCKET,S3_ACCESS_KEY_ID,S3_SECRET_ACCESS_KEY} \
    FINPERZ_RESTAURACION_{DATABASE_URL,AGE_IDENTITY,S3_ENDPOINT,S3_REGION,S3_BUCKET,S3_ACCESS_KEY_ID,S3_SECRET_ACCESS_KEY}; do
    grep -qx "$secreto" <<< "$cargados" || faltantes="${faltantes:-}${faltantes:+, }$secreto"
  done
  if [[ -z "${faltantes:-}" ]]; then ok "los 14 secretos de copias están en el environment"
  else mal "faltan en el environment: ${faltantes}"; fi
fi
if ! secretos_repo=$(gh api "repos/${repo}/actions/secrets" --paginate --jq '.secrets[].name' 2>/dev/null); then
  mal "no se pudieron leer los secretos del repositorio (gh con permisos de administrador)"
elif sueltos=$(grep -E '^FINPERZ_(COPIAS|RESTAURACION)_' <<< "$secretos_repo"); then
  mal "hay secretos de copias a nivel repositorio: $(tr '\n' ' ' <<< "$sueltos")— borralos y rotalos"
else
  ok "no hay secretos FINPERZ_COPIAS_* ni FINPERZ_RESTAURACION_* a nivel repositorio"
fi

echo "5. Segundo factor (TOTP)"
echo "  · Revisalo en el panel: Authentication → Multi-Factor → TOTP habilitado. No se puede verificar desde acá."

echo
if (( fallas )); then echo "Fallaron $fallas puntos."; exit 1; fi
echo "Checklist automática en verde. Falta confirmar el punto 5 en el panel."
