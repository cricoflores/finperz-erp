# FINPERZ ERP

ERP de código abierto (AGPL-3.0). La primera versión apunta a cerrar un mes completo de una cafetería monotributista dentro de FINPERZ, sin planillas. Este repositorio contiene el núcleo de la fase 1.

## Probalo desde un clon nuevo

Necesitás Git, Node.js 24, Corepack y acceso a un Docker en ejecución. Para el recorrido de abajo también usás Bash, `curl` y `jq`. El primer arranque descarga imágenes y puede tardar unos minutos.

En Linux, `docker context ls` muestra si tenés un contexto llamado `rootless`. Para confirmar que el Docker al que estás conectado funciona sin root, buscá `name=rootless` en la salida de `docker info --format '{{json .SecurityOptions}}'`. [Docker sin root](https://docs.docker.com/engine/security/rootless/)

Si usás Docker sin root, exportá siempre estas dos variables antes de correr `pnpm db:start`, aunque el contexto `rootless` ya esté activo. Mantenelas en cada terminal que use Docker o la CLI de Supabase.

```bash
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DOCKER_HOST="unix://$XDG_RUNTIME_DIR/docker.sock"
docker info --format '{{json .SecurityOptions}}'
```

Desde la raíz del clon, instalá la versión de pnpm que fija el proyecto en una carpeta del clon. Así también funciona cuando `corepack enable` no puede escribir en `/usr/bin`.

```bash
mkdir -p .cache/bin
corepack enable --install-directory "$PWD/.cache/bin" pnpm
export PATH="$PWD/.cache/bin:$PATH"
pnpm install --frozen-lockfile
pnpm db:start
```

Supabase local usa los puertos 54321 (Auth), 54322 (Postgres) y 54324 (buzón de prueba, donde llegan los correos de esta instancia). Las pruebas escriben datos inventados en esa base y habilitan por turno el usuario de Postgres del motor. Corré las pruebas y el recorrido manual en momentos distintos. El recorrido crea su propio usuario y sujeto, aunque la base tenga datos de un ensayo anterior.

### Pruebas del núcleo

Con Supabase local levantado, corré `pnpm test`. Incluye la lógica, la integración con la base de prueba y las garantías G1 a G8. Las [garantías](AGENTS.md#garantías-que-nunca-se-rompen) son reglas que siempre deben cumplirse, como impedir cambios en un mes cerrado. `pnpm test:garantias` corre solo esas pruebas. Para la verificación de código corré también `pnpm typecheck`, `pnpm lint` y `pnpm build`.

Si aparece «Usá una instancia de prueba sin credenciales de motor provisionadas.», un recorrido anterior dejó `finperz_motor` con `LOGIN` en la base local. Con la app apagada y Supabase local levantado, deshabilitá ese login y volvé a correr `pnpm test`.

```bash
docker exec supabase_db_finperz-erp psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 -c 'ALTER ROLE finperz_motor NOLOGIN PASSWORD NULL'
```

El núcleo corre en ARM64 con Docker sin root y en Linux x86-64. Usa las herramientas del clon y los servicios de Supabase local. Si ya levantaste una instancia de **prueba** en otros puertos de localhost, configurá juntas `FINPERZ_TEST_DATABASE_URL`, `FINPERZ_TEST_SUPABASE_URL`, `FINPERZ_TEST_SUPABASE_PUBLIC_KEY` y `FINPERZ_TEST_MAIL_URL` con los valores de esa instancia. La URL de Postgres sola no alcanza para las pruebas que inician sesión.

### Pruebas de copias

`pnpm test:copias` prueba el cifrado, la copia y la restauración en una base local desechable. Además de Supabase local, precisa el cliente de PostgreSQL 17 o posterior (`pg_dump`, `pg_restore`, `psql`) y `age` con `age-keygen`. Si falta alguna herramienta, la suite falla e indica qué instalar. GitHub Actions ejecuta el núcleo y esta suite.

En Ubuntu LTS con sudo sin contraseña, `bash ops/copias/instalar-herramientas.sh` instala las herramientas para x86-64 o ARM64. Fuera del instalador, obtené el cliente de 17 para tu plataforma en [PostgreSQL](https://www.postgresql.org/download/) y los binarios de tu arquitectura en [age](https://github.com/FiloSottile/age/releases/tag/v1.4.0). Podés poner los dos binarios de age en una carpeta de tu usuario, agregarla al `PATH` y apuntar `FINPERZ_PG_BIN` a la carpeta de los tres binarios de PostgreSQL. En Ubuntu con el cliente 17 instalado por PGDG, esa carpeta es `/usr/lib/postgresql/17/bin`.

```bash
pnpm test:copias
```

Leé [AGENTS.md](AGENTS.md) para las reglas del proyecto. Si solo querías correr las pruebas, apagá Supabase con `pnpm db:stop`.

## Recorrido guiado en localhost

Usá únicamente la instancia local y datos inventados. Los identificadores de las respuestas cambian cada vez. Los comandos guardan esos valores en variables de la terminal.

### 1. Levantá la app

Con Supabase arriba, abrí una terminal en la raíz del clon. Habilitá el rol del motor solo en el contenedor local con el `psql` que trae adentro. El rol es el usuario de Postgres que usa la app y tiene una contraseña distinta de la de administración.

```bash
export PATH="$PWD/.cache/bin:$PATH"
CLAVE_MOTOR=$(node -p "require('node:crypto').randomBytes(24).toString('hex')")
docker exec -i supabase_db_finperz-erp psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 <<SQL
ALTER ROLE finperz_motor LOGIN PASSWORD '$CLAVE_MOTOR';
SQL

export FINPERZ_DATABASE_URL="postgresql://finperz_motor:$CLAVE_MOTOR@127.0.0.1:54322/postgres"
unset CLAVE_MOTOR
export FINPERZ_SUPABASE_URL=http://127.0.0.1:54321
FINPERZ_SUPABASE_PUBLIC_KEY=$(pnpm exec supabase status -o env | sed -n 's/^PUBLISHABLE_KEY="\(.*\)"$/\1/p')
export FINPERZ_SUPABASE_PUBLIC_KEY
test -n "$FINPERZ_SUPABASE_PUBLIC_KEY"
pnpm --filter @finperz/web exec next dev --hostname 127.0.0.1 --port 3000
```

Esperá `ALTER ROLE` y que Next anuncie que está listo. La clave publicable es `PUBLISHABLE_KEY` del estado de Supabase local. Si usás Docker sin root, exportá `DOCKER_HOST` y `XDG_RUNTIME_DIR` también en esta terminal y en la siguiente.

### 2. Entrá por correo y verificá TOTP

En otra terminal en la raíz del clon, ejecutá los bloques siguientes en orden. Auth es el servicio local que inicia sesión. TOTP es el código de seis dígitos que cambia cada 30 segundos en el autenticador.

`pnpm test` puede dejar varios correos parecidos en el buzón de prueba. Si querés empezar con el buzón vacío, este comando borra todos los mensajes de Mailpit local. Usalo antes de pedir tu enlace.

```bash
curl -fsS -X DELETE http://127.0.0.1:54324/api/v1/messages
```

```bash
export PATH="$PWD/.cache/bin:$PATH"
AUTH=http://127.0.0.1:54321/auth/v1
WEB=http://127.0.0.1:3000
PUBLICABLE=$(pnpm exec supabase status -o env | sed -n 's/^PUBLISHABLE_KEY="\(.*\)"$/\1/p')
test -n "$PUBLICABLE"
uuid() { node -p "require('node:crypto').randomUUID()"; }
auth() {
  local ruta="$1"; shift
  curl -sS --fail-with-body "$AUTH/$ruta" \
    -H "apikey: $PUBLICABLE" -H 'Content-Type: application/json' "$@"
}

CORREO="recorrido-$(uuid)@example.com"
auth otp -d "$(jq -nc --arg email "$CORREO" \
  '{email:$email,create_user:true,data:{nombre:"Dueña de Ejemplo"}}')"
```

Auth responde `200` con `{}`. El correo llega al [buzón local Mailpit](http://127.0.0.1:54324). El enlace es de un solo uso. Estos comandos buscan el mensaje más reciente para `$CORREO` y guardan el enlace sin abrirlo. Si el mensaje todavía no llegó, esperá unos segundos y repetí el bloque.

```bash
MAILPIT=http://127.0.0.1:54324
MENSAJE=$(curl -fsS "$MAILPIT/api/v1/messages" | jq -er --arg correo "$CORREO" '
  first(.messages[] | select(any(.To[]?; .Address == $correo)) | .ID)
') &&
ENLACE=$(curl -fsS "$MAILPIT/api/v1/message/$MENSAJE" | jq -er '
  .HTML | capture("href=\"(?<url>http://127[.]0[.]0[.]1:54321/auth/v1/verify[?][^\"]+)\"").url
  | gsub("&amp;"; "&")
')
```

El siguiente bloque extrae el código del enlace y lo canjea por una sesión inicial (`aal1`).

```bash
VERIFICACION=$(printf '%s' "$ENLACE" | node --input-type=module -e '
  let texto = "";
  for await (const fragmento of process.stdin) texto += fragmento;
  const enlace = new URL(texto.trim());
  if (enlace.origin !== "http://127.0.0.1:54321" || enlace.pathname !== "/auth/v1/verify") {
    throw new Error("Usá el enlace de confirmación del buzón local.");
  }
  console.log(JSON.stringify({ type: enlace.searchParams.get("type"), token_hash: enlace.searchParams.get("token") }));
')
TOKEN_AAL1=$(auth verify -d "$VERIFICACION" | jq -er '.access_token')
unset ENLACE VERIFICACION
```

`verify` responde `200` con un `access_token`. Inscribí un factor TOTP y guardá su identificador. La respuesta `200` incluye `id` y `totp`, con un código QR y la semilla del autenticador. El ejemplo genera el código localmente con la dependencia de prueba del clon. También podés cargar la semilla en un autenticador y usar el código de seis dígitos que muestre en el momento.

```bash
ALTA_FACTOR=$(auth factors -H "Authorization: Bearer $TOKEN_AAL1" \
  -d '{"factor_type":"totp","friendly_name":"Recorrido local"}')
FACTOR=$(jq -er '.id' <<< "$ALTA_FACTOR")
SEMILLA=$(jq -er '.totp.secret' <<< "$ALTA_FACTOR")
unset ALTA_FACTOR

codigo_totp() {
  printf '%s' "$SEMILLA" | node --input-type=module -e '
    import { Secret, TOTP } from "otpauth";
    let semilla = "";
    for await (const parte of process.stdin) semilla += parte;
    console.log(new TOTP({ secret: Secret.fromBase32(semilla) }).generate());
  '
}
DESAFIO=$(auth "factors/$FACTOR/challenge" -H "Authorization: Bearer $TOKEN_AAL1" -d '{}' | jq -er '.id')
TOKEN=$(auth "factors/$FACTOR/verify" -H "Authorization: Bearer $TOKEN_AAL1" \
  -d "$(jq -nc --arg id "$DESAFIO" --arg codigo "$(codigo_totp)" '{challenge_id:$id,code:$codigo}')" \
  | jq -er '.access_token')
unset TOKEN_AAL1 DESAFIO
```

Cada pedido responde `200`. El token final ya tiene el segundo factor verificado (`aal2`). Si el código venció, pedí otro desafío y usá el código vigente. No pegues tokens o semillas fuera de tu terminal.

Los próximos pedidos usan este ayudante. Agrega el token y, para cada escritura, una clave de idempotencia nueva. Reenviar el mismo pedido con la misma clave evita que se duplique.

```bash
api() {
  local metodo="$1" ruta="$2"; shift 2
  local -a encabezados=()
  if [[ "$metodo" != GET ]]; then encabezados=(-H "Idempotency-Key: $(uuid)"); fi
  curl -sS --fail-with-body -w '%{stderr}HTTP %{http_code}\n' -X "$metodo" "$WEB/api/v1$ruta" \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' "${encabezados[@]}" "$@"
}
segundo_factor() { jq -nc --arg factor "$FACTOR" --arg codigo "$(codigo_totp)" \
  '{segundo_factor:{factor_id:$factor,codigo:$codigo}}'; }
```

### 3. Creá el sujeto y cargá el plan de cuentas

Un **sujeto** es la persona o entidad a la que pertenecen los datos. Cada sujeto tiene un solo **libro**, con sus cuentas, asientos y cierres. Un **negocio** pertenece a un **contribuyente** (uno por CUIT de su titular; dos negocios con el mismo CUIT comparten contribuyente). Las finanzas personales de una persona van en su **sujeto personal**, uno por persona, que solo ve ella. El alta de esta sección crea un negocio con su libro Negocio. Los seis campos del ejemplo muestran el nombre, tipo, CUIT, condición fiscal, categoría opcional y fecha de inicio.

```bash
ALTA=$(api POST /sujetos -d '{
  "nombre":"Café Ejemplo","tipo":"persona_humana","cuit":"20-12345678-6",
  "condicion":"monotributo","categoria":"A","desde":"2026-01-01"
}')
SUJETO=$(jq -er '.id' <<< "$ALTA")
DETALLE=$(api GET "/sujetos/$SUJETO")
jq '.libros' <<< "$DETALLE"
LIBRO=$(jq -er '.libros[] | select(.nombre == "Negocio") | .id' <<< "$DETALLE")

api POST "/libros/$LIBRO/cuentas"
PLAN=$(api GET "/libros/$LIBRO/cuentas")
jq -r '.[] | [.codigo,.nombre,(.moneda // "rubro")] | @tsv' <<< "$PLAN"
cuenta() { jq -er --arg codigo "$1" '.[] | select(.codigo == $codigo and .imputable) | .id' <<< "$PLAN"; }
CAJA=$(cuenta 1.1.01)
VENTAS=$(cuenta 4.1.01)
PRESTAMO_USD=$(cuenta 2.4.01)
```

El alta responde `201` con `{"id":"…"}`. El detalle responde `200` con los dos libros que arrancan el 1 de enero de 2026. Cargar el plan responde `201` con `{}`. El `GET` responde `200` y lista las cuentas de activo, pasivo, patrimonio, ingresos y egresos del modelo de gastronomía. Ahí encontrás Caja en ARS (1.1.01), Ventas de salón (4.1.01) y Préstamo en USD (ejemplo) (2.4.01). Una cuenta **imputable** admite movimientos. Un rubro agrupa cuentas.

### 4. Cargá una venta en ARS y un préstamo en USD, y revertí la venta

Cada **asiento** registra un hecho contable. Cada **renglón** indica cuánto va en el debe o en el haber de una cuenta. La suma del debe tiene que igualar la del haber. Enviá los importes como texto con coma decimal.

```bash
VENTA_JSON=$(jq -nc --arg caja "$CAJA" --arg ventas "$VENTAS" '{
  fecha:"2026-01-05",tipo:"manual",motivo:"Venta de ejemplo",
  renglones:[{cuenta_id:$caja,debe:"150,25"},{cuenta_id:$ventas,haber:"150,25"}]
}')
VENTA=$(api POST "/libros/$LIBRO/asientos" -d "$VENTA_JSON")
jq . <<< "$VENTA"
ASIENTO_VENTA=$(jq -er '.id' <<< "$VENTA")

COTIZACION=$(api POST "/sujetos/$SUJETO/cotizaciones" \
  -d '{"fecha":"2026-01-06","origen":"manual","valor":"1450,5"}' | jq -er '.id')
api POST "/libros/$LIBRO/asientos" -d "$(jq -nc --arg caja "$CAJA" \
  --arg prestamo "$PRESTAMO_USD" --arg tasa "$COTIZACION" '{
    fecha:"2026-01-06",tipo:"manual",motivo:"Préstamo de ejemplo",
    renglones:[{cuenta_id:$caja,debe:"14505,00"},{cuenta_id:$prestamo,haber:"10,00",cotizacion_id:$tasa}]
  }')"

api POST "/asientos/$ASIENTO_VENTA/reversa" \
  -d '{"fecha":"2026-01-07","motivo":"Anular la venta de ejemplo"}'
api GET "/libros/$LIBRO/asientos" | jq 'map({numero,tipo,renglones})'
```

La venta responde `201` con su `id` y `numero: 1`. La cotización responde `200` con `estado: "registrada"` y un ID **numérico en texto**. El préstamo responde `201` con `numero: 2`. La reversa responde `201` con `numero: 3`. Al listar los asientos, el detalle conserva los 1.000 centavos USD del préstamo y su equivalente de 1.450.500 centavos ARS. El asiento 3 figura con `tipo: "reversa"` y compensa el original.

### 5. Cerrá enero y comprobá el bloqueo

Primero dejá el mes listo y luego aprobalo como persona con un código TOTP vigente. El ejemplo arranca en enero para que no haya un cierre anterior pendiente. El `enlace_aprobacion` de la respuesta es una ruta de la API.

```bash
PEDIDO=$(api POST "/libros/$LIBRO/periodos" -d '{"mes":"2026-01","resultado_control":"ok"}')
jq . <<< "$PEDIDO"
APROBAR=$(jq -er '.enlace_aprobacion | sub("^/api/v1"; "")' <<< "$PEDIDO")
api POST "$APROBAR" -d "$(segundo_factor)"

api POST "/libros/$LIBRO/asientos" -d "$VENTA_JSON"
```

Preparar devuelve `201` con el ID y el enlace. Aprobar devuelve `200` con `estado: "cerrado"` y la persona que aprobó. El último pedido falla con `409` y «El período 01/2026 está cerrado. Para corregir, registrá una reversa en un mes abierto.». Usa otra clave para probar un alta nueva. Si el autenticador rechaza el código, esperá el próximo y volvé a ejecutar el pedido de aprobación.

### 6. Importá el mismo CSV dos veces

La importación recibe el CSV como **texto dentro del JSON**. Cada fila genera una propuesta para revisar antes de asentar. La fila `fin` declara cantidad y total con signo.

```bash
CSV=$(cat <<'CSV'
fecha;concepto;importe
03/02/2026;Venta inventada;125,50
04/02/2026;Insumos inventados;-20,00
fin;2;105,50
CSV
)
IMPORTACION=$(jq -nc --arg cuenta "$CAJA" --arg csv "$CSV" '{
  cuenta_id:$cuenta,formato:"csv_generico",nombre_archivo:"caja-ejemplo.csv",contenido:$csv
}')
api POST "/libros/$LIBRO/importaciones" -d "$IMPORTACION"
api POST "/libros/$LIBRO/importaciones" -d "$IMPORTACION"
api GET "/libros/$LIBRO/propuestas?estado=pendiente" | jq 'length'
```

Ambos pedidos responden `201` con el mismo `id`. El primero muestra `propuestas: 2` y `repetida: false`. El segundo muestra `repetida: true` y un aviso de que el archivo ya se importó. La lista sigue teniendo dos propuestas pendientes.

### 7. Creá la clave del asistente y consultá Caja por MCP

La credencial permite que un asistente consulte los datos del mismo sujeto en nombre de quien la creó. El alta pide un TOTP vigente y devuelve `201` con el token `fzia_` una sola vez. Guardalo solo en la terminal del recorrido.

```bash
CREDENCIAL=$(api POST "/sujetos/$SUJETO/credenciales" \
  -d "$(segundo_factor | jq -c '. + {nombre:"Asistente de prueba"}')")
ASISTENTE=$(jq -er '.token' <<< "$CREDENCIAL")
CREDENCIAL_ID=$(jq -er '.id' <<< "$CREDENCIAL")
unset CREDENCIAL

mcp() {
  curl -sS --fail-with-body "$WEB/api/mcp" -H "Authorization: Bearer $ASISTENTE" \
    -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$1"
}
mcp '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{
  "protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"recorrido-local","version":"1.0.0"}
}}' | jq '.result.serverInfo'
mcp '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | jq '.result.tools | map(.name)'
mcp "$(jq -nc --arg sujeto "$SUJETO" --arg libro "$LIBRO" --arg caja "$CAJA" '{
  jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"saldo",arguments:{
    sujeto_id:$sujeto,datos:{libro_id:$libro,cuenta_id:$caja,fecha:"2026-01-31"}
  }}
}')" | jq '.result.structuredContent'
api GET "/libros/$LIBRO/cuentas/$CAJA/saldo?fecha=2026-01-31"
```

`initialize` identifica al servidor como `finperz`. `tools/list` incluye `saldo`. En `tools/call`, mandá `sujeto_id` en `arguments`, por fuera de `datos`. La respuesta MCP `200` trae el saldo en `result.structuredContent`. Coincide con REST y muestra `moneda: "ARS"` y `saldo_centavos: "1450500"`, es decir ARS 14.505,00. La venta y su reversa se compensan. Las propuestas pendientes todavía no afectan el saldo.

### 8. Apagá todo

Revocá la credencial (`200` con su ID y `revocada_en`) y borrá las variables de sesión de esta terminal.

```bash
api DELETE "/sujetos/$SUJETO/credenciales/$CREDENCIAL_ID"
unset ASISTENTE TOKEN SEMILLA
```

En la terminal de Next presioná Ctrl+C. En esa misma terminal deshabilitá el login temporal y apagá Supabase. El volumen local conserva los datos de prueba. Si Next creó un `apps/web/AGENTS.md` sin seguimiento, dejalo fuera de tus commits.

```bash
docker exec supabase_db_finperz-erp psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 \
  -c 'ALTER ROLE finperz_motor NOLOGIN PASSWORD NULL'
unset FINPERZ_DATABASE_URL FINPERZ_SUPABASE_PUBLIC_KEY
pnpm db:stop
```

### Glosario corto

- **Motor y núcleo.** El motor aplica los permisos y las reglas contables para todas las vías de acceso. El núcleo incluye el motor y sus datos.
- **Sujeto, libro y plan.** El sujeto es quien lleva las cuentas. El libro reúne sus registros contables y el plan lista las cuentas disponibles.
- **Reversa y período.** Una reversa compensa un asiento previo. Un período es un mes. Cerrarlo impide cargar o cambiar movimientos de ese mes.
- **Bandeja y propuesta.** Una propuesta de importación es un movimiento pendiente de revisión. Entra al libro al confirmarse.
- **API, MCP y TOTP.** La API recibe pedidos HTTP. MCP es la vía de acceso de un asistente. TOTP es el código de seis dígitos del segundo factor.


## Inicio de sesión de la app

Con la app y Supabase local levantados como en el recorrido anterior, abrí [Entrar](http://127.0.0.1:3000/entrar) con una cuenta de prueba que ya tenga email confirmado y contraseña. La primera vez, agregá el autenticador con el QR y verificá sus seis dígitos. Después se pide el código del mismo autenticador al entrar.

Para las pruebas de acceso, dejá Supabase local arriba y el puerto 3000 libre. Playwright inicia la app compilada y crea sus propias cuentas inventadas en Auth.

```bash
export FINPERZ_TEST_SUPABASE_PUBLIC_KEY="$(pnpm exec supabase status -o env | awk -F'"' '/^PUBLISHABLE_KEY=/{print $2; exit}')"
pnpm build
pnpm exec playwright install chromium
pnpm test:acceso
```

## Sujetos y acceso local

| Operación | Ruta |
| --- | --- |
| Crear y listar sujetos visibles | `POST /api/v1/sujetos`, `GET /api/v1/sujetos` |
| Consultar la condición fiscal a una fecha y cambiar su vigencia | `GET /api/v1/sujetos/{id}?fecha=YYYY-MM-DD`, `PATCH /api/v1/sujetos/{id}` |
| Invitar por correo y luego listar o aceptar la invitación | `POST /api/v1/sujetos/{id}/invitaciones`, `GET /api/v1/invitaciones`, `POST /api/v1/invitaciones` |
| Chequear, cambiar o revocar permisos del profesional | `GET /api/v1/sujetos/{id}/permisos?permiso=ver`, `PATCH /api/v1/sujetos/{id}/permisos` |

La invitación y su correo quedan registrados juntos, en la misma transacción. El correo queda en una cola: el motor nunca manda correos. Lo envía el despachador `ops/correos/despachar.ts` (ver «Cola de correos» más abajo). Si el envío falla, el correo vuelve a la cola. Una repetición con la misma clave de idempotencia conserva el identificador y no agrega otro correo. La persona invitada entra como `profesional`.

## Piloto

En el proyecto de Supabase del piloto, la API de datos (PostgREST) va desactivada. La app accede al núcleo por el motor y Supabase Auth se usa para iniciar sesión.

## Dinero, cotizaciones y plan de cuentas

El motor representa los importes en centavos enteros `bigint` con su moneda (`ARS` o `USD`). Guarda cada cotización como un entero en millonésimas de peso por dólar. Para pasar de USD a ARS, multiplica los centavos por la cotización y divide por un millón. Redondea una sola vez al centavo más cercano. Cuando quedan exactamente medio centavo, redondea alejándose de cero. Con una cotización inventada de `1234,567890`, USD 1.000 da ARS 1.234.567,89.

- `GET /api/v1/sujetos/{id}/cotizaciones` usa el día argentino y el tipo `BNA vendedor` por defecto. Acepta `fecha` y `tipo` para consultar el historial de revisiones, de la más reciente a la más antigua.
- `POST /api/v1/sujetos/{id}/cotizaciones` recibe `fecha`, `origen` y un `tipo` opcional. Para `origen: "manual"`, mandá `valor` como texto con coma decimal, hasta seis decimales y sin separadores de miles. Para `origen: "automatica"`, mandá solo los datos de la consulta y el motor pide el valor y la fuente al adaptador. Hasta conectar una fuente real, devuelve el aviso de carga manual. Las pruebas usan una fuente simulada. Cada registro conserva fecha, tipo, fuente y origen.
- `POST /api/v1/libros/{id}/cuentas` carga el modelo inventado de gastronomía en un libro vacío. `GET` en la misma ruta lista rubros y cuentas. Las cuentas con padre y sin hijas son las únicas imputables: llevan moneda y aceptan renglones. Si quitás la última hija de un subrubro, el subrubro vuelve a ser imputable con la moneda base del libro. `PATCH /api/v1/libros/{id}/cuentas/{cuentaId}` desactiva una cuenta. `DELETE` la borra si no tiene renglones ni cuentas hijas. Los renglones conservan su referencia aunque la cuenta se desactive.
- Los cambios requieren la clave de idempotencia del recorrido de sujetos y los ejecuta el dueño del sujeto. Los miembros con permiso de lectura pueden consultar el plan y las cotizaciones.

El alta de sujetos acepta el CUIT con o sin guiones, lo guarda como once dígitos y valida el dígito verificador y el prefijo según el tipo de sujeto. La migración aplica esas reglas a las nuevas escrituras y conserva los CUIT que ya estaban guardados para su revisión.

## Asientos y reversas

Los asientos se cargan por libro y se numeran correlativamente, sin saltos. Un asiento que no llega a registrarse no consume número. Ningún asiento, tampoco una reversa, puede tener fecha anterior al inicio del libro. Cada libro tiene como máximo un asiento de apertura vigente, con la fecha de inicio del libro. Para corregirlo, se revierte y se carga otro. Registra asientos quien tiene el permiso `confirmar_propuestas` en el sujeto: el dueño o el contador habilitado.

- `POST /api/v1/libros/{id}/asientos` recibe `tipo` (`apertura` o `manual`), `motivo`, `fecha` opcional y `renglones`. Cada renglón lleva `cuenta_id` y un importe en `debe` o en `haber`, como texto con coma decimal, hasta dos decimales y sin separadores de miles (`"1734932,36"`). Un renglón en una cuenta en USD lleva el importe en dólares y `cotizacion_id`. Si no mandás `fecha`, se usa el día en hora argentina.
- `GET /api/v1/libros/{id}/asientos` lista los asientos del libro. `GET /api/v1/asientos/{id}` muestra uno. Cada asiento indica quién lo registró (`registrado_por`), si actuó una persona o la IA (`actor_tipo`), el canal (`canal`) y, si vino de la IA, qué persona lo aprobó (`aprobado_por`). Los importes salen en centavos como texto (`debe_centavos`, `haber_centavos`). Un renglón en USD muestra además `importe_original_centavos`, `cotizacion_id` y `cotizacion_millonesimas`.
- Un asiento registrado no se edita ni se borra. `PATCH` y `DELETE` en `/api/v1/asientos/{id}` responden 409 y ofrecen la reversa. La base rechaza `UPDATE`, `DELETE` y `TRUNCATE` también por SQL directo, y no acepta renglones nuevos en un asiento ya registrado.
- `POST /api/v1/asientos/{id}/reversa` registra el asiento espejo, con `fecha` y `motivo` opcionales. Un asiento se revierte una sola vez, una reversa no se revierte y la reversa no puede tener fecha anterior al asiento que revierte. La reversa usa las mismas cuentas, importes y cotizaciones.
- Todo el asiento se registra en una sola transacción. Un error en cualquier renglón rechaza el asiento entero. Al confirmar, la base verifica que cada asiento tenga al menos dos renglones y que el debe sea igual al haber en pesos. Un descuadre de $0,01 se rechaza.
- Desactivar una cuenta con saldo distinto de cero, en pesos o en su moneda, se rechaza. Una cuenta desactivada no recibe renglones nuevos, tampoco de reversas.

### Pesos equivalentes y redondeo

Cada renglón en USD guarda el importe en dólares, la cotización usada y el equivalente en pesos. El equivalente se calcula con la regla de `Dinero.aPesos`: centavos de dólar × millonésimas de la cotización ÷ 1.000.000, redondeado una vez al centavo más cercano, con los empates alejándose de cero. La base verifica ese cálculo en cada renglón.

Si se redondea cada renglón por separado, la suma en pesos puede diferir en 1 centavo aunque el asiento cuadre en dólares. Esa diferencia va a la cuenta `5.6.02 Diferencias de redondeo` solo si se cumplen estas condiciones:

1. Hay al menos dos renglones convertidos y todos usan la misma cotización.
2. Los renglones convertidos cuadran en dólares.
3. Los renglones en pesos cuadran entre sí.
4. La diferencia es de exactamente 1 centavo.

El renglón de redondeo se agrega al final, en el debe o en el haber según haga falta. Cualquier otra diferencia rechaza el asiento. Por ejemplo, con la cotización inventada `1450,5`, USD 10,01 da ARS 14.519,51. Dos renglones de USD 10,01 en el debe suman ARS 29.039,02. Un renglón de USD 20,02 en el haber da ARS 29.039,01. Se agrega 1 centavo al haber de 5.6.02.

## Períodos y aprobación del cierre

El cierre es por libro y mes. Postgres bloquea altas, cambios y bajas de asientos y renglones de un mes cerrado. Para corregir un asiento de octubre cerrado, mandá una fecha de noviembre abierto al pedir la reversa. Las fechas de negocio se interpretan en hora argentina.

Los cierres se aprueban en orden desde el mes de la fecha de arranque de cada libro. Si falta algún cierre, la API indica el primer mes pendiente, incluso cuando ese mes no tuvo asientos.

| Operación | Ruta y datos |
| --- | --- |
| Consultar el estado del mes | `GET /api/v1/libros/{id}/periodos/{mes}` con `mes` en formato `YYYY-MM` |
| Dejar el mes listo para cerrar | `POST /api/v1/libros/{id}/periodos` con `mes` y el resultado del control de ejemplo (`resultado_control`: `ok` o `advertencia`). Devuelve un `enlace_aprobacion`. |
| Ver el pedido y su resultado | `GET` al `enlace_aprobacion` con una sesión con segundo factor y permiso de lectura |
| Aprobar el pedido | `POST` al mismo enlace, con `segundo_factor` (`factor_id` del autenticador ya verificado en Supabase Auth y su `codigo` TOTP de seis dígitos). Si hay una advertencia, mandá también `motivo_diferencia`. |

El enlace identifica el pedido. El dueño o un contador con `aprobar_cierre` autoriza por separado el cierre con su código del momento. El cierre guarda la identidad y el nombre del perfil del aprobador, o su correo verificado si el perfil todavía no tiene nombre. Cada `POST` lleva una `Idempotency-Key` UUID. Si ya se aprobó con esa clave, repetir el mismo pedido devuelve la aprobación guardada. El código del autenticador se verifica en Auth y queda fuera del registro de auditoría y de idempotencia.

La IA puede dejar el pedido listo en nombre del dueño. El pedido y la auditoría guardan el tipo de actor y el canal. Postgres exige un actor de tipo `persona` y una sesión `aal2` al aprobar.

Las altas de Auth por correo registran el tipo de actor en los metadatos administrados de la cuenta. Las cuentas preexistentes requieren que se les asigne su tipo de actor explícitamente y renueven el token. El adaptador fija el canal y Postgres exige ambos datos para ejecutar un comando.

## Asistente por MCP

El servidor HTTP sin estado está en `/api/mcp`. Usá una credencial `fzia_` en el encabezado `Authorization: Bearer <credencial>`. La credencial actúa en nombre de su creador, para un solo sujeto, con los permisos vigentes de ese usuario. En cada mutación, la auditoría registra «IA en nombre de … por MCP» junto con el usuario y la credencial.

| Operación | Ruta |
| --- | --- |
| Crear una credencial | `POST /api/v1/sujetos/{id}/credenciales` con `nombre`, `dias` opcional y `segundo_factor` (`factor_id` y `codigo`) |
| Ver vigencia y último uso | `GET /api/v1/sujetos/{id}/credenciales` |
| Revocar una credencial | `DELETE /api/v1/sujetos/{id}/credenciales/{credencialId}` |
| Consultar saldo en centavos | `GET /api/v1/libros/{id}/cuentas/{cuentaId}/saldo?fecha=YYYY-MM-DD` |
| Consultar qué falta para cerrar | `GET /api/v1/libros/{id}/periodos/{mes}/pendientes` con `mes` en formato `YYYY-MM` |

La vigencia predeterminada es de 30 días y el máximo es 90. El secreto se entrega en la primera respuesta exitosa. Un reintento con la misma clave devuelve los mismos datos de la credencial y omite el secreto. El creador o el dueño puede revocar la credencial. La revocación y los cambios de permisos valen en el siguiente pedido.

Las herramientas `saldo` y `pendientes_cierre` reciben sus parámetros en `datos`. El saldo se expresa en la moneda de la cuenta como debe menos haber. `preparar_cierre` y `confirmar_propuestas` llevan también `clave_idempotencia`. En la app, el adaptador HTTP del servidor `POST /app/operaciones/{operacion}` recibe los mismos datos y usa `Idempotency-Key` para cambios. La app y REST usan el token de sesión humano.

## Importación y bandeja de revisión

Un archivo importado no crea asientos. Crea **propuestas** en la bandeja del libro, que no aparecen en ningún mayor hasta que alguien las confirma. Los formatos reales (Fudo, bancos, tarjetas) llegan en la fase 2. Por ahora hay un formato CSV genérico inventado, `csv_generico`:

```text
fecha;concepto;importe
02/03/2026;Venta salón;15000,50
03/03/2026;Compra de insumos;-3200
fin;2;11800,50
```

- La fecha va como DD/MM/AAAA. El importe va en pesos, con coma decimal, hasta dos decimales y sin separador de miles. Un importe positivo entra a la cuenta de origen y uno negativo sale.
- La última línea es de control, con la cantidad de movimientos y su suma. Si falta o no coincide, el archivo está cortado o alterado y se rechaza entero.
- El archivo lo lee un importador determinista (`packages/importadores`), fuera de la base y sin IA. El mismo archivo da siempre las mismas propuestas.

| Operación | Ruta |
| --- | --- |
| Importar un archivo en el libro | `POST /api/v1/libros/{id}/importaciones` con `formato`, `cuenta_id` (cuenta de origen), `nombre_archivo` y `contenido` |
| Ver la bandeja | `GET /api/v1/libros/{id}/propuestas?estado=pendiente` |
| Corregir la cuenta de una propuesta y, si querés, enseñar una regla | `PATCH /api/v1/propuestas/{id}` con `contrapartida_id` y `ensenar_regla` opcional |
| Confirmar de a una o en lote | `POST /api/v1/libros/{id}/propuestas/confirmacion` con `propuestas` (hasta 500 identificadores) |
| Cambiar la llave de la IA del libro | `PATCH /api/v1/libros/{id}/llave-ia` con `modo` |

- **Importación idempotente.** Importar el mismo archivo otra vez en el mismo libro no crea nada. Responde `repetida: true` con un aviso. El archivo se identifica por su huella SHA-256 y la base no acepta dos importaciones vigentes con la misma huella en el mismo libro. En Fudo hay una excepción: si el archivo traía días anteriores al inicio del libro y después el inicio se adelanta, volver a subirlo trae solo lo que no estaba cargado; la importación nueva pasa a ser la vigente y la anterior queda apuntando a ella.
- **Todo o nada.** Si una fila falla, por formato o porque la base la rechaza (por ejemplo, una fecha anterior al inicio del libro), no queda ninguna propuesta. La base además verifica, al confirmar la transacción, que cada importación tenga todas sus propuestas.
- **Reglas.** Al corregir una propuesta podés enseñar una regla: un texto que, si aparece en el concepto, clasifica la propuesta en esa cuenta. La importación siguiente usa las reglas vigentes. Si hay varias, gana la de texto más largo y, si empatan, la más antigua. Una regla la aprueba siempre una persona con permiso para confirmar propuestas. No se cambia: si enseñás el mismo texto con otra cuenta, la anterior queda desactivada.
- **Confirmación.** Confirmar genera un asiento por propuesta, de tipo `automatico`, con las mismas garantías de cualquier asiento: período abierto, cuadre y cuentas activas. Un lote se confirma entero o no se confirma. Una propuesta confirmada no se cambia: se corrige revirtiendo su asiento.
- **Llave de la IA (G8).** Cada libro arranca en `modo_aprobacion`: confirma una persona con el permiso `confirmar_propuestas` y la IA no confirma nada.
  - Solo el dueño, como persona, puede pasar la llave a `reglas_aprobadas`.
  - Con la llave prendida, la IA confirma solo propuestas que salen de una regla vigente aprobada por una persona, y nunca más de lo que permiten los permisos del usuario en cuyo nombre actúa. El asiento queda con `actor_tipo = 'ia'` y, como aprobador, la persona que aprobó la regla.
  - Lo demás sigue en la bandeja. Estas condiciones las exige la base, no solo el motor.

## Copias de seguridad

Una tarea diaria de GitHub Actions copia la base del piloto. La cifra con age y la guarda fuera de Supabase, en un bucket compatible con S3 (R2 o B2). Una tarea semanal la restaura en una base vacía y compara los saldos de todas las cuentas. Las dos quedan inactivas mientras no estén cargados los secretos. La puesta en marcha, los secretos, la restauración a mano y la checklist del piloto están en [docs/operacion/copias.md](docs/operacion/copias.md).

## Cuestionario de entrada (R0-A y R0-B)

Los pasos 1 a 4 de la puesta en marcha arman el sujeto y su estructura a partir de las respuestas.

**Pantallas.** Después de iniciar sesión, `/` lleva a `/empezar` mientras el cuestionario esté incompleto (incluyendo el paso 4 si llevás un negocio). El recorrido tiene la bienvenida (`/empezar`), «Vos» (`/empezar/vos`), «Tus finanzas» (`/empezar/finanzas`), «Tu negocio» (`/empezar/negocio`), «Tu estructura» (`/empezar/estructura`), «Datos fiscales» (`/empezar/datos-fiscales` para completar datos dejados para después) y un resumen provisorio (`/empezar/resumen`). Los pasos 5 a 7 llegan en las fichas siguientes. Cada pantalla llama a la misma operación que la API (`responder_vos`, `responder_finanzas`, `responder_negocio`, `guardar_estructura` y `completar_datos_fiscales`): las validaciones, los permisos y los rechazos son los del motor, y la pantalla muestra su mensaje. Las pruebas del navegador están en `tests/acceso/empezar.pw.ts` y `tests/acceso/estructura.pw.ts` y corren con `pnpm test:acceso`, con Supabase levantado; habilitan el rol `finperz_motor` con una contraseña temporal y lo dejan sin acceso al terminar.

| Paso | Ruta | Qué guarda |
| --- | --- | --- |
| Ver el cuestionario, sus pendientes y avisos | `GET /api/v1/cuestionario` | Lo responde y lo ve solo quien lo responde. |
| 1 · Vos | `POST /api/v1/cuestionario/vos` | `nombre` y hasta 5 `profesionales`, cada uno con `correo`, `especialidad` (`contador`, `estudio_contable`, `liquidador_de_sueldos` o `asesor`), `confirmar_propuestas` y `aprobar_cierre`. |
| 2 · Tus finanzas | `POST /api/v1/cuestionario/finanzas` | `lleva_finanzas_personales`, sus `cuentas_personales` y las cuentas de `uso_mixto` (`banco`, `billetera` o `tarjeta`). |
| 3 · Tu negocio | `POST /api/v1/cuestionario/negocio` | `lleva_negocio`, `tipo_negocio`, `nombre`, `forma`, `socios`, `personas_que_retiran`, `datos_fiscales` (`ahora` o `despues`) y `fiscal`. Con `sujeto_id` retoma una empresa adicional pendiente. |
| 4 · Ver la estructura del negocio | `GET /api/v1/sujetos/{id}/estructura` | Devuelve la estructura guardada, el catálogo de bancos y billeteras, las cuentas con marca de `uso_mixto`, `fuente_ventas`, `ecommerce_anotado`, `canales_del_mapa` y los avisos del motor. |
| 4 · Guardar la estructura | `PUT /api/v1/sujetos/{id}/estructura` | `estructura` (`locales`, `punto_venta`, `quiere_probar_punto_venta`, `bancos`, `billeteras`, `tarjetas`, `cobros`, `ecommerce`, `delivery`) y, en el primer guardado, `empresas` (`primera` y `negocios` para dar de alta más de una empresa). |
| Completar datos fiscales pendientes | `PUT /api/v1/sujetos/{id}/datos-fiscales` | Completa `fiscal` (CUIT, razón social, condición en IVA, Ingresos Brutos y cierre) sobre el contribuyente del sujeto y propaga las copias. |
| Emitir las invitaciones del sujeto | `POST /api/v1/sujetos/{id}/invitaciones/emision` | La ficha E la usa al abrir el libro. |

- **Paso 1.** La respuesta es la misma exista o no el correo del profesional como usuario: el sistema no lo busca. La invitación se crea pendiente al confirmar el paso 3. Mientras no se emite, el profesional no la ve ni la puede aceptar, y no tiene acceso. Si el dueño marca «aprobar el cierre», el profesional aprueba con el código de su autenticador.
- **Paso 2.** Con «Sí» a las finanzas personales se crea el sujeto personal de la persona, con su libro Personal; la respuesta trae su `personal_id`. Con «No» no se guarda nada personal, salvo las cuentas de uso mixto. Se pueden cargar ahí mismo, por ejemplo una «Tarjeta Visa personal». Quedan para la ficha B (tu estructura); sus cuentas se crean en la E.
- **Paso 3.** Si lleva negocio, se crean el negocio, su libro Negocio y el plan «gastronomía». Los datos fiscales (forma, titular, razón social, régimen de IIBB, cierre del ejercicio), los socios y el semáforo del monotributo quedan en el contribuyente. Si la persona ya es titular de un contribuyente con ese CUIT, se reusa.
  - **A mi nombre** (`persona_humana`): el CUIT empieza con 20, 23, 24 o 27, y el cierre del ejercicio es el 31/12. Puede haber `personas_que_retiran`: no son socias, y el sistema avisa que consulte la figura con su contador.
  - **Sociedad** (`sociedad_de_hecho`, `sas`, `srl`, `sa`, `sau` u `otra`): el CUIT empieza con 30, 33 o 34. Lleva socios con CUIT o CUIL y porcentaje con coma decimal (`"60"`, `"33,33"`), que tienen que sumar 100 %; si no, dice cuánto falta o sobra. SRL, SA y sociedad de hecho llevan al menos 2 socios; SAS, SAU y otra, al menos 1. No puede ser monotributista ni tener cuentas de uso mixto.
  - **Monotributo:** pide categoría (A a K) y actividad (`venta_de_bienes` o `servicios`) y prende el semáforo del monotributo. Es un dato del contribuyente: el cálculo llega en R6.
  - **Responsable inscripto:** guarda el dato y avisa que el modelo con IVA no está disponible. No se crean cuentas de IVA.
  - **Otro tipo de negocio:** guarda el dato y avisa que por ahora el plan modelo es de gastronomía.
  - **«Después» en los datos fiscales:** se sigue sin CUIT, y el cuestionario muestra el pendiente «Faltan tus datos fiscales».
  - **«No» al negocio:** guarda las respuestas y no crea nada.
  - **«Traer de ARCA»:** está apagado; la consulta lo informa.
  - **Fecha de arranque:** la fija la ficha E al abrir el libro. Hasta entonces, el libro queda con la fecha del día en que se confirmó el paso 3.
- **Paso 4 y datos fiscales.** `PUT /api/v1/sujetos/{id}/estructura` guarda locales (con reparto por ventas, partes iguales o porcentaje fijo que debe sumar 100 %, y aviso del tope de unidades de explotación si es monotributista con más de 3 locales), punto de venta (`fudo` como fuente del mapa o carga manual), bancos y billeteras del buscador (con placeholders de iniciales y las cuentas de uso mixto del paso 2 ya visibles), cobros, e-commerce anotado (llega después) y delivery (Mercado Pago Delivery, PedidosYa, Rappi y Uber Eats). Si en el primer guardado se cargan varias empresas, cada una queda con su sujeto y su libro, y las pendientes se retoman desde `/empezar/resumen` con el mismo cuestionario. `PUT /api/v1/sujetos/{id}/datos-fiscales` completa los datos fiscales pendientes del contribuyente. Ambas operaciones de escritura requieren clave de idempotencia y permiso de persona dueña (la IA solo puede consultar `consultar_estructura`).
- **Datos de la fase 1.** La migración crea un contribuyente por cada sujeto anterior (o reusa el del mismo titular y CUIT) y pasa su libro Personal a un sujeto personal nuevo del dueño. Si el dueño ya tiene uno, borra el libro Personal vacío; si tiene datos, se detiene para revisarlo a mano. No toca asientos.
- **Socios, personas que retiran y uso mixto** quedan guardados y validados. Las cuentas de socios y de uso mixto se crean al abrir el libro (ficha E, abajo).

### Primer día y apertura (R0-E)

| Paso | Ruta | Qué hace |
| --- | --- | --- |
| 7 · Ver la apertura | `GET /api/v1/libros/{id}/apertura` | Antes de abrir: las filas que salen de las respuestas (caja, bancos, billeteras, cobros a acreditar, stock, cuentas particulares de socios, tarjetas, con su código y si la cuenta es nueva) y lo que falta completar. Después: la apertura registrada, línea por línea, y el detalle de cada tarjeta. |
| 7 · Fijar la fecha de arranque | `PUT /api/v1/libros/{id}/fecha-arranque` | `fecha_arranque` y `confirma_condicion_desde_arranque`. Solo mientras el libro no tenga asientos ni meses. Si la única condición fiscal empieza después, corre su «desde» a esa fecha solo con la confirmación, y queda auditado. |
| 7 · Abrir el libro | `POST /api/v1/libros/{id}/apertura` | `fecha_arranque`, `confirma_condicion_desde_arranque`, `saldos` (`fila`, `centavos`; con signo menos solo en la cuenta de un socio), `tarjetas` (`fila` con `resumen_saldo_centavos`, `resumen_pagado`, `consumos_posteriores_centavos` y `cuotas` con `importe_cuota_centavos` y `faltan`, o `fila` con `total_declarado_centavos` y `motivo`), `otras` (`cuenta_codigo`, `centavos`) y, si se separa, `resultados_anteriores` (`capital_centavos`, `resultados_centavos`). |

- **Un solo asiento.** Abrir el libro fija la fecha de arranque, crea las cuentas que faltan, registra el asiento de apertura (tipo `apertura`) y manda las invitaciones a los profesionales, todo en una transacción. La diferencia entre lo que hay y lo que se debe va a Capital (3.1.01) o, si se separa, entre Capital y Resultados acumulados (3.2.01); si no suman la diferencia, no abre y dice por cuánto falta o sobra.
- **Moneda extranjera.** Una cuenta en USD se convierte con la última cotización BNA vendedor hasta el día anterior al arranque, de como mucho 7 días antes (un arranque en lunes toma la del viernes). Queda guardada con su fecha y su fuente, y la apertura lo avisa. Si no hay ninguna en esos 7 días, no abre.
- **Tarjetas.** La deuda es el último resumen cerrado si no se pagó, más los consumos en un pago posteriores, más todas las cuotas que todavía no entraron en un resumen cerrado. Si solo se tiene el total, se acepta con motivo. El detalle queda en `aperturas_tarjeta`.
- **Socios.** En una persona jurídica, cada socio tiene su cuenta particular 1.2.08.NN (NN es su orden), en el activo, que admite saldo acreedor. Un socio con cuenta no se borra.
- **Stock.** El stock de Tu stock entra en 1.3.01 al arrancar y se valúa con la condición fiscal a la fecha de arranque, también si se carga después. Su asiento complementario no se revierte: se corrige con un asiento de ajuste.
- Solo la persona dueña abre el libro y fija la fecha; la IA solo consulta `consultar_apertura`. Pruebas en `tests/garantias/apertura.test.ts`.
- **Apertura sin reversa.** El asiento de apertura tampoco se revierte (trigger `asientos_apertura_sin_reversa`, `FZ409`): el libro quedaría trabado. Se corrige con un asiento de ajuste.

### Tablero vacío (R0-F)

La ruta `/` es el tablero de quien ya respondió el cuestionario. Todo sale de consultas del motor; la pantalla no calcula ni decide permisos.

- **Sin negocio** («No» al negocio): «Guardamos tus respuestas.», qué cuentas quedaron anotadas y que el libro personal llega después, con el enlace para cargar un negocio.
- **Con el libro sin abrir:** `/` lleva al resumen del recorrido (`/empezar/resumen`).
- **Con el libro abierto y sin meses:** «Todavía no abriste ningún mes. Arrancá por el primero.», fecha de arranque, controles armados desde el mapa y los pendientes (stock para después, datos fiscales, otras empresas, invitar al contador). El botón «Abrir {mes}» sigue deshabilitado hasta que exista esa operación.
- **Profesional:** ve el tablero del negocio con un aviso que dice si puede aprobar el cierre.
- Pruebas: `tests/acceso/tablero.pw.ts`; controles negativos en `tests/acceso/controles/tablero-*.patch`.

### Cola de correos

La base deja cada correo de invitación en `finperz_privado.correos_salientes`, en la misma transacción que la invitación. El despachador lo envía como un enlace de acceso de Supabase Auth, igual exista o no el usuario:

```sh
FINPERZ_CORREOS_DATABASE_URL=<conexión con el rol finperz_correos> \
FINPERZ_SUPABASE_URL=<URL de Auth> FINPERZ_SUPABASE_PUBLIC_KEY=<llave pública> \
node ops/correos/despachar.ts
```

El rol `finperz_correos` no tiene privilegios administrativos ni lee tablas: solo ejecuta las tres funciones de la cola. El despachador usa la llave pública de Auth, nunca la maestra. Toma los correos de a lotes y manda cada uno fuera de cualquier transacción. Si un envío falla, el correo vuelve a la cola, con hasta 5 intentos. Dónde corre en producción queda por decidir: hoy se prueba en localhost con Mailpit.

