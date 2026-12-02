# FINPERZ ERP

ERP de código abierto (AGPL-3.0). La primera versión apunta a cerrar un mes completo de una cafetería monotributista dentro de FINPERZ, sin planillas. El repositorio tiene la base técnica para empezar la fase 1.

## Probalo desde un clon nuevo

Necesitás Git, Node.js 24 con Corepack, Docker en ejecución y, para las pruebas de copias, el cliente de PostgreSQL 17 (`pg_dump`, `pg_restore`, `psql`) y [age](https://github.com/FiloSottile/age). Si el cliente 17 no es el del `PATH`, indicá su carpeta en `FINPERZ_PG_BIN`. En Ubuntu x86-64, `bash ops/copias/instalar-herramientas.sh` instala los dos. Corepack usa la versión de pnpm fijada en `package.json`. La instalación y el primer arranque descargan dependencias e imágenes.

Desde la raíz del clon, corré:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm db:start
pnpm test
pnpm db:stop
```

`pnpm db:start` levanta Postgres, Auth y el buzón de prueba de Supabase. Dejá libres los puertos 54321, 54322 y 54324. Las pruebas usan `127.0.0.1:54322` y datos inventados como «Café Ejemplo». Si ya tenés un Postgres de prueba local en otro puerto, podés configurar `FINPERZ_TEST_DATABASE_URL` con su URL de loopback.

Para correr las mismas verificaciones que GitHub Actions, mantené la base de prueba levantada mientras corrés:

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm test:garantias` corre por separado la prueba de dependencias, los permisos G5, los importes G6, los asientos (G1 y G3), los períodos (G2) y la importación con su bandeja (G3, G4 y G8). Cada protección tiene su control negativo dentro de la prueba. Los archivos de prueba corren de a uno porque comparten el rol `finperz_motor` de la base de prueba.

Leé [AGENTS.md](AGENTS.md) para ver la estructura, las reglas de dependencias y cómo entregar un cambio.

## Sujetos y acceso local

La prueba [G5](tests/garantias/g5.test.ts) recorre la API, verifica los enlaces de correo en el buzón local y autentica a cada usuario con un segundo factor TOTP. Podés repetirla con `pnpm test:garantias` mientras Supabase está levantado. La prueba usa cuentas ficticias y provisiona una contraseña temporal del rol `finperz_motor`.

Para usar la API manualmente con una base local separada, habilitá `LOGIN` para `finperz_motor` y asignale una contraseña desde una sesión local de Postgres. Configurá `FINPERZ_DATABASE_URL` con la conexión de ese rol, `FINPERZ_SUPABASE_URL` con la URL local de Auth y `FINPERZ_SUPABASE_PUBLIC_KEY` con la clave publicable local. Levantá la app con `pnpm --filter @finperz/web exec next dev --hostname 127.0.0.1`. Usá el enlace del [buzón local](http://127.0.0.1:54324) y verificá TOTP con Supabase Auth para obtener el token de sesión. Mandalo como `Authorization: Bearer <token>`. Los cambios requieren `Idempotency-Key` con un UUID.

| Operación | Ruta |
| --- | --- |
| Crear y listar sujetos visibles | `POST /api/v1/sujetos`, `GET /api/v1/sujetos` |
| Consultar la condición fiscal a una fecha y cambiar su vigencia | `GET /api/v1/sujetos/{id}?fecha=YYYY-MM-DD`, `PATCH /api/v1/sujetos/{id}` |
| Invitar por correo y luego listar o aceptar la invitación | `POST /api/v1/sujetos/{id}/invitaciones`, `GET /api/v1/invitaciones`, `POST /api/v1/invitaciones` |
| Chequear, cambiar o revocar permisos del contador | `GET /api/v1/sujetos/{id}/permisos?permiso=ver`, `PATCH /api/v1/sujetos/{id}/permisos` |

El alta de la invitación queda registrada antes de pedirle a Auth que envíe el correo. Si el envío falla, reenviá con una clave de idempotencia nueva. Una repetición con la misma clave conserva el identificador y evita pedir otro correo.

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

- **Importación idempotente.** Importar el mismo archivo otra vez en el mismo libro no crea nada. Responde `repetida: true` con un aviso. El archivo se identifica por su huella SHA-256 y la base no acepta dos importaciones con la misma huella en el mismo libro.
- **Todo o nada.** Si una fila falla, por formato o porque la base la rechaza (por ejemplo, una fecha anterior al inicio del libro), no queda ninguna propuesta. La base además verifica, al confirmar la transacción, que cada importación tenga todas sus propuestas.
- **Reglas.** Al corregir una propuesta podés enseñar una regla: un texto que, si aparece en el concepto, clasifica la propuesta en esa cuenta. La importación siguiente usa las reglas vigentes. Si hay varias, gana la de texto más largo y, si empatan, la más antigua. Una regla la aprueba siempre una persona con permiso para confirmar propuestas. No se cambia: si enseñás el mismo texto con otra cuenta, la anterior queda desactivada.
- **Confirmación.** Confirmar genera un asiento por propuesta, de tipo `automatico`, con las mismas garantías de cualquier asiento: período abierto, cuadre y cuentas activas. Un lote se confirma entero o no se confirma. Una propuesta confirmada no se cambia: se corrige revirtiendo su asiento.
- **Llave de la IA (G8).** Cada libro arranca en `modo_aprobacion`: confirma una persona con el permiso `confirmar_propuestas` y la IA no confirma nada.
  - Solo el dueño, como persona, puede pasar la llave a `reglas_aprobadas`.
  - Con la llave prendida, la IA confirma solo propuestas que salen de una regla vigente aprobada por una persona, y nunca más de lo que permiten los permisos del usuario en cuyo nombre actúa. El asiento queda con `actor_tipo = 'ia'` y, como aprobador, la persona que aprobó la regla.
  - Lo demás sigue en la bandeja. Estas condiciones las exige la base, no solo el motor.

## Copias de seguridad

Una tarea diaria de GitHub Actions copia la base del piloto. La cifra con age y la guarda fuera de Supabase, en un bucket compatible con S3 (R2 o B2). Una tarea semanal la restaura en una base vacía y compara los saldos de todas las cuentas. Las dos quedan inactivas mientras no estén cargados los secretos. La puesta en marcha, los secretos, la restauración a mano y la checklist del piloto están en [docs/operacion/copias.md](docs/operacion/copias.md).

