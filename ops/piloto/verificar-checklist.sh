#!/usr/bin/env bash
# Checklist del proyecto de Supabase del piloto (issue #33). La corre Cristian, no un bot.
# Variables:
#   FINPERZ_PILOTO_URL            https://<proyecto>.supabase.co
#   FINPERZ_SUPABASE_PUBLIC_KEY   la llave pública (publishable/anon) del proyecto
#   FINPERZ_PILOTO_TOKEN          token de sesión (aal2) de un usuario de prueba del piloto
#   FINPERZ_COPIAS_DATABASE_URL   la conexión de las copias (Session pooler)
# Requiere curl y psql. Sale con código 1 si algún punto falla.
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
  from pg_roles where rolname in ('finperz_motor', 'finperz_cotizador', 'finperz_aprobador', 'finperz_mcp') order by 1") || roles=""
for rol in finperz_motor finperz_cotizador finperz_aprobador finperz_mcp; do
  linea=$(grep "^${rol}:" <<< "$roles")
  esperado="${rol}:$([[ $rol == finperz_motor ]] && echo true || echo false):false"
  if [[ "$linea" == "$esperado" ]]; then ok "$rol: login $([[ $rol == finperz_motor ]] && echo habilitado || echo deshabilitado), sin privilegios administrativos"
  else mal "$rol: esperado ${esperado#*:}, encontrado ${linea#*:}"; fi
done

echo "4. Segundo factor (TOTP)"
echo "  · Revisalo en el panel: Authentication → Multi-Factor → TOTP habilitado. No se puede verificar desde acá."

echo
if (( fallas )); then echo "Fallaron $fallas puntos."; exit 1; fi
echo "Checklist automática en verde. Falta confirmar el punto 4 en el panel."
