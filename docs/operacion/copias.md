# Copias de seguridad probadas (D-004)

Esta página tiene cuatro partes:

1. Qué hacen las copias.
2. Cómo se ponen en marcha. Lo hace Cristian.
3. Cómo se restaura una copia a mano.
4. La checklist del proyecto del piloto.

Una copia que nunca se restauró no cuenta: por eso hay una restauración de prueba cada semana.

## Qué hacen

| Tarea | Cuándo | Qué hace |
| --- | --- | --- |
| [Copia diaria](../../.github/workflows/copia-diaria.yml) | Todos los días, 03:00 de Argentina | `pg_dump` de la base del piloto en una foto consistente, cifrado con `age` y subido al bucket (R2 o B2, D-E). |
| [Restauración semanal](../../.github/workflows/restauracion-semanal.yml) | Lunes, 06:00 de Argentina | Baja la última copia, la descifra, la restaura en un Postgres vacío y desechable, corre los controles y compara los saldos. Si algo no coincide, avisa. |

**Copia diaria**

- Copia los esquemas `auth`, `public`, `finperz_privado` y `supabase_migrations`.
- Junto con la copia sube un **manifiesto cifrado**. Lleva la huella SHA-256 del archivo, la cantidad de filas de cada tabla y los saldos de todas las cuentas, tomados en la misma foto que `pg_dump`.
- **Retención:** se guardan las 30 copias diarias más recientes y las 12 mensuales más recientes. La primera copia de cada mes queda también en `mensuales/AAAA-MM/`. Lo demás se borra después de cada copia.
- **Archivos de Storage:** la app todavía no guarda archivos ahí. Las importaciones guardan solo la huella del archivo. Cuando se usen, se suman a la copia.

**Restauración semanal: controles**

Cada control que falla es un aviso:

| Control | Qué detecta |
| --- | --- |
| `huella` | La copia no coincide con su manifiesto: está corrupta o fue reemplazada. No se restaura. |
| `descifrado` | La copia o el manifiesto no se pueden descifrar. |
| `restauracion` | `pg_restore` no puede restaurar la copia, por ejemplo porque está cortada. |
| `conteos` | Una tabla restaurada no tiene las mismas filas que en la copia. |
| `cuadre` | Hay un asiento restaurado que no cuadra. |
| `saldos_copia` | Los saldos restaurados no son los del manifiesto. |
| `saldos_base_real` | Los saldos restaurados no son los de la base real **en el instante de la copia**. Los asientos no se editan (G1), así que esos saldos se recalculan exactos aunque después se hayan cargado otros. |

**Avisos.** Si hay un aviso, la tarea termina en error. Cada aviso queda en el resumen de la ejecución y GitHub manda un correo a quien configuró la tarea programada.

**Credencial mínima.** Cada tarea tiene su propio juego de secretos y no ve los de la otra:

- La **copia** usa `FINPERZ_COPIAS_*`: la conexión que lee toda la base, una llave S3 que lee, escribe y borra solo en el bucket de copias (el borrado es para la retención) y la llave **pública** de age.
- La **restauración** usa `FINPERZ_RESTAURACION_*`: una conexión para leer saldos de la base real, una llave S3 de **solo lectura** y la llave **privada** de age.

Los dos juegos viven en el environment de GitHub `copias-piloto`, que solo admite la rama `main`. Las pruebas leen los workflows y fallan si un job de copias no declara ese environment, si la copia recibe la llave privada, si la restauración usa un secreto de la copia o si otro workflow (por ejemplo `ci.yml`) nombra estos secretos.

**Sin secretos, no hacen nada.** Mientras falte alguno de los secretos de abajo, las dos tareas terminan bien con el aviso "Copias inactivas: faltan los secretos …". En ese caso no instalan nada y no se conectan a ninguna base ni bucket.

## Herramientas y licencias

| Herramienta | Para qué | Licencia |
| --- | --- | --- |
| [age](https://github.com/FiloSottile/age) 1.4.0 | Cifrar y descifrar las copias. Se instala desde su publicación oficial, verificada con su suma SHA-256 ([`instalar-herramientas.sh`](../../ops/copias/instalar-herramientas.sh)). | BSD-3-Clause |
| Cliente de PostgreSQL 17 (`pg_dump`, `pg_restore`, `psql`) | Copiar y restaurar. Se instala del repositorio oficial PGDG. | PostgreSQL License |
| Imagen `postgres:17` | Base vacía y desechable de la restauración semanal. | PostgreSQL License |
| `postgres` (postgres.js) 4.2.0 | Las consultas de los controles. Ya estaba en el proyecto. | Unlicense |

El destino S3 está escrito en el repo, con `fetch` y `node:crypto`, sin dependencias nuevas. La firma se prueba con la suite oficial de AWS SigV4.

## Puesta en marcha (Cristian)

**Los bots no generan, ven ni guardan estas llaves.**

### 1. Llave de cifrado

En tu computadora, con [age](https://github.com/FiloSottile/age#installation) instalado:

```sh
age-keygen -o finperz-copias.key
```

- El comando muestra la **llave pública** (`age1…`). Es la que cifra.
- El archivo `finperz-copias.key` tiene la **llave privada** (`AGE-SECRET-KEY-…`). Es la que descifra.
- Guardá ese archivo en dos lugares seguros y separados, por ejemplo tu gestor de contraseñas y un pendrive guardado. **Si se pierde la llave privada, no hay forma de leer las copias.**

### 2. Bucket y dos llaves S3

Creá un bucket privado y dedicado solo a las copias en Cloudflare R2 o en Backblaze B2 (D-E). Después creá **dos llaves de API S3, las dos limitadas a ese bucket**:

| Llave | Permisos | Cloudflare R2 | Backblaze B2 | Va en |
| --- | --- | --- | --- | --- |
| De la copia | leer, escribir y borrar | API token «Object Read & Write» solo para el bucket | Application key solo para el bucket, con `listFiles`, `readFiles`, `writeFiles` y `deleteFiles` | `FINPERZ_COPIAS_S3_*` |
| De la restauración | solo leer | API token «Object Read only» solo para el bucket | Application key solo para el bucket, con `listFiles` y `readFiles` | `FINPERZ_RESTAURACION_S3_*` |

Los dos servicios aceptan la API S3:

| Servicio | `…_S3_ENDPOINT` | `…_S3_REGION` |
| --- | --- | --- |
| Cloudflare R2 | `https://<id-de-cuenta>.r2.cloudflarestorage.com` | `auto` |
| Backblaze B2 | `https://s3.<región>.backblazeb2.com` | la región del bucket, por ejemplo `us-west-004` |

### 3. Conexiones a la base del piloto

En Supabase, abrí **Connect**, copiá la cadena **Session pooler** (puerto 5432) y agregale `?sslmode=require`. La copia necesita una sesión: el modo *transaction* no sirve.

- **De la copia** (`FINPERZ_COPIAS_DATABASE_URL`): con el rol `postgres`, porque `pg_dump` tiene que leer toda la base. Es la llave maestra: según G5, se usa solo para migraciones y copias, y nunca la usa el motor.
- **De la restauración** (`FINPERZ_RESTAURACION_DATABASE_URL`): con el rol `finperz_lectura_saldos`, nunca con `postgres`.
  - La migración `20261202010000_lectura_saldos_copias.sql` crea el rol sin login, sin herencia y sin privilegios administrativos, con las transacciones en solo lectura.
  - No puede leer ninguna tabla. Solo puede ejecutar `finperz_privado.saldos_para_restauracion`, que devuelve los saldos de todas las cuentas en el instante de la copia.
  - Esa función corre con los permisos del dueño de las tablas, así que el rol no necesita `bypassrls`.
  - Vos solo le das login, en el editor SQL de Supabase, con una contraseña nueva que elegís vos:

  ```sql
  alter role finperz_lectura_saldos login password '<contraseña nueva>';
  ```

  - En el pooler, el usuario se escribe `finperz_lectura_saldos.<referencia-del-proyecto>`.
  - Las pruebas verifican que el rol ejecuta la función y obtiene los mismos saldos que el dueño de las tablas. También verifican que no puede leer `renglones` ni `asientos`, no puede escribir y no puede ejecutar otras funciones privadas.

### 4. Environment `copias-piloto` y secretos

1. En el repositorio, entrá a **Settings → Environments → New environment** y creá `copias-piloto`.
2. En **Deployment branches and tags**, elegí **Selected branches and tags** y agregá solo `main`.
3. **No** agregues revisores obligatorios: frenarían la copia programada.
4. Cargá los 14 secretos **en ese environment** (**Add environment secret**), nunca como secretos del repositorio. También podés usar `gh secret set NOMBRE --env copias-piloto`, que pide el valor sin mostrarlo.

> **Si ya cargaste alguno de estos secretos como secreto del repositorio, borralo de ahí y rotalo**: generá una llave o contraseña nueva y cargala solo en el environment. Un secreto del repositorio lo puede leer cualquier workflow de cualquier rama.

| Secreto | Valor |
| --- | --- |
| `FINPERZ_COPIAS_DATABASE_URL` | Conexión de la copia (rol `postgres`) |
| `FINPERZ_COPIAS_AGE_RECIPIENT` | Llave **pública** `age1…` |
| `FINPERZ_COPIAS_S3_ENDPOINT` | Ver la tabla del paso 2 |
| `FINPERZ_COPIAS_S3_REGION` | Ver la tabla del paso 2 |
| `FINPERZ_COPIAS_S3_BUCKET` | Nombre del bucket |
| `FINPERZ_COPIAS_S3_ACCESS_KEY_ID` | ID de la llave S3 de la copia |
| `FINPERZ_COPIAS_S3_SECRET_ACCESS_KEY` | Secreto de la llave S3 de la copia |
| `FINPERZ_RESTAURACION_DATABASE_URL` | Conexión de solo lectura de los saldos |
| `FINPERZ_RESTAURACION_AGE_IDENTITY` | Contenido completo de `finperz-copias.key` (llave **privada**) |
| `FINPERZ_RESTAURACION_S3_ENDPOINT` | Ver la tabla del paso 2 |
| `FINPERZ_RESTAURACION_S3_REGION` | Ver la tabla del paso 2 |
| `FINPERZ_RESTAURACION_S3_BUCKET` | Nombre del bucket |
| `FINPERZ_RESTAURACION_S3_ACCESS_KEY_ID` | ID de la llave S3 de solo lectura |
| `FINPERZ_RESTAURACION_S3_SECRET_ACCESS_KEY` | Secreto de la llave S3 de solo lectura |

### 5. Primera prueba

1. En **Actions → Copia diaria**, tocá **Run workflow**.
2. Cuando termine, en **Restauración semanal de prueba**, tocá **Run workflow**.
3. Tiene que terminar con "La copia del … se restauró y los saldos de N cuentas coinciden con la base real".

## Restaurar a mano

Este procedimiento restaura una copia en una base vacía y comprueba que los saldos coinciden.

**Necesitás:**

- `age` 1.4 o posterior y el cliente de PostgreSQL 17 (`createdb`, `psql`, `pg_restore`);
- Node 24 con `pnpm install` corrido en el repo;
- el archivo `finperz-copias.key`.

**Antes de restaurar:**

- Restaurá **siempre en una base nueva**. `preparar-base.sql` se niega a seguir si la base ya tiene datos de FINPERZ.
- Las URLs de abajo son de ejemplo y apuntan a un Postgres local.

```sh
# 1. Bajar la copia con la llave de solo lectura (las variables FINPERZ_RESTAURACION_S3_* exportadas).
node ops/copias/cli.ts bajar --fecha 2026-12-01 --carpeta copia

# 2. Descifrarla.
age --decrypt --identity finperz-copias.key --output copia/finperz.dump copia/finperz.dump.age
age --decrypt --identity finperz-copias.key --output copia/manifiesto.json copia/manifiesto.json.age

# 3. Crear la base vacía y prepararla (roles sin login y extensiones).
export RESTAURADA=postgresql://postgres:postgres@127.0.0.1:5432/finperz_restaurada
createdb --maintenance-db=postgresql://postgres:postgres@127.0.0.1:5432/postgres finperz_restaurada
psql "$RESTAURADA" -X -v ON_ERROR_STOP=1 -f ops/copias/preparar-base.sql

# 4. Restaurar todo o nada.
pg_restore --exit-on-error --no-owner --no-privileges --single-transaction --dbname "$RESTAURADA" copia/finperz.dump

# 5. Comprobar conteos, cuadre y saldos contra la copia. Si además exportás FINPERZ_RESTAURACION_DATABASE_URL,
#    también compara contra la base real en el instante de la copia.
FINPERZ_RESTAURACION_BASE_RESTAURADA_URL="$RESTAURADA" node ops/copias/cli.ts verificar --manifiesto copia/manifiesto.json

# 6. Borrar los archivos descifrados.
rm copia/finperz.dump copia/manifiesto.json
```

El paso 5 termina con "La base restaurada coincide con la copia del …: N cuentas con los mismos saldos". Si algo no coincide, lista cada diferencia y sale con código 1.

Sin bucket, para practicar con una copia en una carpeta, `bajar` acepta `--destino-local <carpeta>`.

**Poner en marcha el piloto sobre la copia (sin probar todavía).** Hace falta un proyecto de Supabase nuevo y vacío en São Paulo, y en ese proyecto:

1. Aplicar las migraciones del repo.
2. Restaurar los datos con `pg_restore --data-only` para los esquemas `public` y `finperz_privado`, y las tablas `auth.users` y `auth.identities`.
3. Volver a hacer la checklist de abajo.

Se va a probar cuando exista el proyecto del piloto.

## Checklist del proyecto del piloto (paso manual de Cristian)

Los bots no tienen acceso al piloto, así que esta checklist no la puede verificar ningún bot. La hace Cristian al crear el proyecto:

- [ ] **API de datos apagada:** en Supabase → Project Settings → Data API, desactivá la API de datos (PostgREST). Si la pantalla no lo permite, dejá vacía la lista de esquemas expuestos.
- [ ] **Región São Paulo** (D-G).
- [ ] **Segundo factor** (TOTP) activado en Auth.
- [ ] **Rol `finperz_motor`:** se habilita con LOGIN y una contraseña que solo conoce Cristian. Nunca se comparte con los bots.
- [ ] **El environment `copias-piloto` existe y solo admite `main`; no hay secretos `FINPERZ_COPIAS_*` ni `FINPERZ_RESTAURACION_*` a nivel repositorio.**

**Para verificar los puntos 1, 2, 4 y 5**, con un usuario de prueba del piloto y `gh` con la sesión de un administrador del repo:

```sh
FINPERZ_PILOTO_URL=https://<proyecto>.supabase.co \
FINPERZ_SUPABASE_PUBLIC_KEY=<llave pública> \
FINPERZ_PILOTO_TOKEN=<token aal2 de un usuario de prueba> \
FINPERZ_COPIAS_DATABASE_URL=<cadena del Session pooler> \
bash ops/piloto/verificar-checklist.sh
```

El script comprueba:

- `GET /rest/v1/` con un token válido no devuelve datos.
- La conexión apunta a `sa-east-1`.
- Solo `finperz_motor` y `finperz_lectura_saldos` tienen login entre los roles de FINPERZ, y ninguno tiene privilegios administrativos.
- El environment `copias-piloto` existe, solo admite `main` y tiene los 14 secretos. Lo consulta con `gh api`, que lee los nombres de los secretos, nunca sus valores.
- No hay secretos de copias a nivel repositorio (`gh api repos/{owner}/{repo}/actions/secrets`).

El segundo factor se confirma en el panel: **Authentication → Multi-Factor → TOTP**.
