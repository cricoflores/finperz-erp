# FINPERZ ERP

ERP de código abierto (AGPL-3.0). La primera versión apunta a cerrar un mes completo de una cafetería monotributista dentro de FINPERZ, sin planillas. El repositorio tiene la base técnica para empezar la fase 1.

## Probalo desde un clon nuevo

Necesitás Git, Node.js 24 con Corepack y Docker en ejecución. Corepack usa la versión de pnpm fijada en `package.json`. La instalación y el primer arranque descargan dependencias e imágenes.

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

`pnpm test:garantias` corre por separado la prueba de dependencias y las verificaciones de permisos G5. Las pruebas contables se incorporan con las fichas que implementan cada garantía.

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
