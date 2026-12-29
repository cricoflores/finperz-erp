# Empezar de cero con una empresa (#476, #480)

El dueño puede archivar su empresa y empezar de cero, de dos maneras:

- **Todo** (`todo`): vuelve a hacer la introducción desde el principio.
- **Solo los movimientos** (`movimientos`): en el mismo paso nace otra empresa con la misma configuración y sin movimientos.

En los dos casos, **no se borra nada**: los asientos, las importaciones, las fichas de clientes y proveedores, los conteos de stock, los cierres y la auditoría quedan como estaban, pero la empresa deja de verse y de operarse en la app, la API y el asistente, para todas las personas.

Existen la base, el motor, la parte de servidor de la app y la pantalla (#497): Configuración › Reiniciar la empresa, solo para la persona dueña.

## Los dos interruptores

Tienen que estar prendidos los dos. Si uno falta o está apagado, no se puede reiniciar:

- con el de la **app** apagado, la opción no aparece en el menú y su dirección no muestra nada;
- con solo el de la **base** apagado, la persona dueña ve la opción, la portada avisa que no está habilitado y la base impide reiniciar.

| Interruptor | Dónde vive | Quién lo cambia |
| --- | --- | --- |
| `permitir_reinicio_empresa` | En la base | El operador |
| `FINPERZ_PERMITIR_REINICIO` | Variable del servidor de la app. Solo `true`, sin espacios, lo prende | Quien administra Vercel |

### Prenderlo en pruebas

**Solo en el ambiente de pruebas, nunca en el piloto.**

1. **Base:** en Supabase, parado en el proyecto de **pruebas**, abrir el SQL Editor y correr el `update` de «prender» de más abajo.
2. **App:** en el proyecto de Vercel de **pruebas**, *Settings → Environment Variables*, cargar `FINPERZ_PERMITIR_REINICIO` = `true`, sin espacios, y volver a desplegar.
3. **Solo si ahí también está prendido el ingreso con Google** (`FINPERZ_INGRESO_GOOGLE=true`):
   - en el mismo lugar de Vercel, cargar `FINPERZ_REINICIO_SECRETO`, una clave al azar de 32 caracteres o más. Sale de un generador de contraseñas o de `openssl rand -hex 32`. No se reutiliza otra ni se manda por chat;
   - revisar que `FINPERZ_APP_URL` sea la dirección de la app y empiece con `https://`. Solo en la computadora local puede ser `http://`;
   - volver a desplegar después de cargarlas;
   - en Supabase → *Authentication → URL Configuration → Redirect URLs*, agregar `<FINPERZ_APP_URL>/acceso/google/reinicio`.

Si falta algo del paso 3, quien entra solo con Google no puede confirmar. Quien tiene contraseña no lo necesita.

### El interruptor de la base

| Qué | Dónde | Valor por defecto |
| --- | --- | --- |
| `permitir_reinicio_empresa` | `finperz_privado.configuracion_instalacion` (una sola fila) | **Apagado** (`false`) |

Nace apagado en toda base donde se aplica la migración. No se cambia desde ninguna pantalla: solo lo cambia el **operador** con la conexión de administración de la base. La app, la API, el MCP y el motor no lo pueden ver ni cambiar.

```sql
update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = true;  -- prender
update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = false; -- apagar
```

Si alguien borra la fila, queda apagado.

## Quién puede

Solo la persona dueña, desde la app, con el nombre exacto de la empresa y el segundo factor verificado hace 5 minutos o menos. La hora sale de la sesión firmada por Auth, y renovar la sesión no la cambia.

Además, la app vuelve a comprobar quién es, sin cambiar la sesión abierta:

| Cuenta | Qué se le pide |
| --- | --- |
| Con contraseña, tenga o no Google | La contraseña y un código nuevo del autenticador |
| Solo con Google | Elegir su cuenta de Google y escribir un código nuevo del autenticador |

Google muestra las cuentas para elegir, pero puede no volver a pedir la clave. Tiene que ser la misma cuenta de la sesión abierta.

La confirmación de Google dura 5 minutos y sirve solo para esa persona, esa empresa y ese modo. Se guarda en una cookie firmada que el navegador no deja leer a la página, y se borra con la respuesta definitiva.

Si se corta la conexión, repetir el mismo pedido devuelve el mismo resultado: no reinicia dos veces.

Con Google puede no alcanzar. Si el primer envío llegó a terminar, ya cerró esa confirmación y la respuesta no se recupera. Pasados los 5 minutos, tampoco. En los dos casos hay que mirar en el Inicio si la empresa salió. Si salió, el reinicio se hizo. Si sigue ahí, se puede empezar de nuevo.

## Qué hace

Todo pasa junto o no pasa nada:

1. **Archiva la empresa** (`sujetos.archivado_en`). Las otras personas pierden el acceso, y las invitaciones pendientes, los agentes y las credenciales quedan revocados.
2. **Da vuelta lo anotado en «Mis finanzas»** por esa empresa, con la fecha original de cada asiento. Sus cuentas quedan en $ 0 y desactivadas, y sus propuestas pendientes, descartadas.
3. **Libera la introducción**, con «Todo», si era la de esa empresa o si no queda otra activa: se puede usar el mismo nombre y el mismo CUIT, y volver a subir los mismos archivos. Si la introducción es de otra empresa que sigue activa, no se toca; en ese caso la empresa nueva se da de alta como cualquier empresa adicional.
4. **Deja registrado** quién, cuándo y con qué modo, en la auditoría y en `finperz_privado.reinicios_empresa`.

Con «Solo los movimientos», además crea la empresa nueva y le pasa la introducción. La archivada queda enlazada con ella (`sujetos.reemplazado_por`).

| Pasa a la empresa nueva | No pasa |
| --- | --- |
| Nombre, CUIT, condición fiscal y socios | Asientos, saldos iniciales, importaciones, propuestas y conteos de stock |
| Las personas, con los mismos permisos | Invitaciones pendientes, agentes y credenciales: hay que crearlos de nuevo |
| El plan de cuentas entero, con lo renombrado, lo desactivado y cada cuenta de compras con su stock | El **stock inicial**: hay que volver a cargarlo |
| Clientes y proveedores, en $ 0 | Cierres, arqueos, cotizaciones y desvíos aceptados |
| Medios de pago, mapa de cobro, billeteras, cajas de Fudo, sucursales y turnos | Presupuestos y propuestas de «Mis finanzas» |
| Productos, con sus costos y equivalencias | |
| Reglas activas, con quién y cuándo las aprobó | Reglas desactivadas y las que apuntan a una cuenta de stock |
| Inicio y menú de cada persona | |

La empresa nueva arranca con la fecha de hoy y se abre como cualquier otra: con otra fecha, saldos y stock inicial.

Si una cuenta quedó como grupo o ya no recibe movimientos, el reinicio no se frena:

| Quién la usaba | Qué pasa en la empresa nueva |
| --- | --- |
| Medio de pago | Queda pendiente, para elegirle otra cuenta |
| Billetera de Mercado Pago | No se copia, porque no puede existir sin sus dos cuentas: hay que cargarla de nuevo |
| Compra habitual de un proveedor y cuenta de uso mixto | Quedan sin cuenta |

Un «Efectivo en otras monedas» viejo, en pesos y con subcuentas, pasa tal como está. Tampoco en la empresa nueva admite subcuentas nuevas.

Los meses cerrados del negocio no lo impiden. Las otras empresas y el resto de «Mis finanzas» no cambian.

## Cuándo se rechaza

Con `FZ409`, sin cambiar nada y con todos los motivos juntos:

- no está habilitado en la instalación;
- hay que dar vuelta algo en un mes cerrado de «Mis finanzas»;
- hay cargas a mano en las cuentas de esa empresa en «Mis finanzas»;
- lo de la empresa está anotado en «Mis finanzas» de otra persona;
- una cuenta de lo que hay que dar vuelta está desactivada.

La consulta previa (`previsualizar_reinicio_empresa`) muestra lo mismo sin cambiar nada. También dice qué se conserva con «Solo los movimientos» (`se_conserva`) y avisa si se va a dar vuelta algo de la caja personal (`aviso_mis_finanzas`).

`por_completar` lista, con cantidad y nombres, lo que en ese modo no pasa o queda sin cuenta. Incluye lo que ya estaba sin cuenta:

| Clave | Qué trae |
| --- | --- |
| `medios_pago` | Medios que quedan pendientes |
| `billeteras` | Billeteras que no se copian |
| `compra_habitual` | Proveedores que pierden su compra habitual |
| `uso_mixto` | Cuentas de uso mixto sin cuenta |
| `reglas_sin_destino` | Reglas activas que no pasan, porque apuntan a una cuenta de stock o a una que no pasa |
| `reglas_desactivadas` | Reglas desactivadas, que no pasan |
| `cuentas_provisorias` | Cuentas de retiros que una sociedad dejó archivadas al constituirse |

## Al sumar una lectura nueva

Una lectura que no pase por `tiene_permiso`, `es_dueno` o `libros_visibles_ids` tiene que excluir las empresas con `archivado_en`.

## Al sumar una tabla nueva

Hay que decidir si pasa a la empresa nueva y anotarla en `tests/garantias/reiniciar-solo-movimientos.test.ts`. Hasta entonces, esa prueba falla.

## Pruebas

`tests/garantias/reiniciar-empresa.test.ts`, `tests/garantias/reiniciar-solo-movimientos.test.ts` y `tests/garantias/reauth-reinicio.test.ts`
