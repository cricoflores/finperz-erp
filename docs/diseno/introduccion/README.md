# Maqueta · Introducción nueva: preguntas que activan cada bloque

- **Para qué:** revisar y aprobar el diseño de la introducción nueva de `/empezar` antes de tocar código de la app. Es una maqueta estática de la ficha **#415**: no modifica `apps/`, `packages/`, la base, las migraciones ni el CI.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor, build ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro. Cada estado tiene un botón `data-ir="N"` en la barra **Recorrido**; cada pantalla también se abre directa con `index.html#N` y en oscuro con `?tema=oscuro#N`.
- **Estilo:** tokens, tipografía y componentes del manual de finperz (`--piedra`, `--ink`, `--fuego`; Archivo para el logo, Geist Variable para texto y Geist Mono Variable para etiquetas). Sin librerías externas ni fuentes de internet. Los datos son inventados.

## Qué muestra

La estructura sigue el orden pedido: **Quién sos → tu empresa → cómo cobrás → bancos → propinas → resumen de lo que se activa → Inicio con primeros pasos**.

- Una pregunta por vez, con las **respuestas anteriores a la vista** en el recorrido lateral (en celular quedan arriba, en fila), barras de **progreso**, **Volver** y **Saltear** donde corresponde.
- **Nada viene activado de antes** en las preguntas: los estados 1, 2, 3 y 6 abren sin opciones marcadas. Los botones del **Recorrido** (y `#N`) abren cada estado con su ejemplo; los botones internos (Seguir, Volver, Saltear, Cambiar) conservan lo contestado y **nunca precargan respuestas de ejemplo**.
- **Todo sale de lo elegido:** el recorrido, el resumen y el Inicio se arman con las respuestas de los formularios, no con texto fijo. Lo que queda sin contestar o se saltea figura como **Pendiente** y no muestra cuentas. En el flujo real, «Seguir» desde «Cómo cobrás» va directo a Bancos (la pregunta de Mercado Pago ya aparece en esa misma pantalla al marcarlo) y «Volver» desde Bancos vuelve a la vista 4 si hay Mercado Pago o a la 3 si no lo hay.
- **Persona y empresa son unidades separadas.** El libro personal se activa al marcar la casilla del estado 1 y ahí aparece **«¿Qué usás en lo personal?»** con Efectivo, Bancos y billeteras y Tarjetas de crédito (las tarjetas son deuda, no plata disponible), todo sin marcar.
- **Tu empresa** pregunta de a una: nombre (obligatorio), **«¿A nombre de quién está?»** (Una persona o Una sociedad), tipo de negocio y cómo facturás. Con **Una sociedad** no se ofrece Monotributo y se muestra «Una sociedad no puede ser monotributista». También está la opción **«Por ahora, solo mis finanzas personales»**: saltea cobros, bancos y propinas, y el resumen y el Inicio muestran solo el libro personal.
- **Las cuatro opciones fiscales dicen qué pasa con las cuentas de IVA:** Monotributo y Exento no crean cuentas de IVA; Responsable inscripto avisa que las cuentas de IVA llegan más adelante; «Lo vemos después» deja las cuentas de IVA apagadas y pide la condición fiscal antes de cargar el primer día. Se dibuja la opción (a) de la revisión contable.
- **Cómo cobrás** tiene medios de cobro reales, delivery real y **«¿Usás un sistema para registrar las ventas?»** con Fudo, Cucina, Maxirest, Otro y Ninguno, sin nada marcado. Las opciones reales salen del formulario de la app (`estructura/formulario.tsx`: Fudo, Cucina, Maxirest y Otro); «Ninguno» equivale a no usar punto de venta.
- **Mercado Pago aparece solo si se marca Mercado Pago.** Hay **una sola pregunta**, «¿Dónde cae la plata de Mercado Pago?», una vez para QR, Point y Delivery, sin pestañas. Si cae en la billetera se activan la cuenta a acreditar y la billetera de Mercado Pago; si se elige «Directo en un banco» se activa solo la cuenta a acreditar, sin billetera para los cobros. Si además hay propinas por Mercado Pago, la billetera se activa igual y el resumen lo aclara: «La billetera se activa para tus propinas de Mercado Pago.». Si se desmarca Mercado Pago, la pregunta desaparece.
- **Bancos:** se activan igual tengan importador previsto o no. El estado 5 muestra Banco Galicia con importador previsto y «Otro banco» con «Banco Ejemplo»; también tiene buscador y catálogo real. «Saltear» deja bancos pendiente y sin cuentas.
- **Propinas:** la primera pregunta («¿Recibís?») es obligatoria, por eso no tiene «Saltear». La opción «Sí, recibimos» dice «Aparecen las preguntas siguientes para elegir por qué medios recibís.». Si se elige «No, por ahora no», no aparece nada más y no se activan cuentas. Si se elige «Sí, recibimos», aparecen «¿Por qué medio?» y «¿En efectivo?»; «¿Pasan por la caja?» aparece solo si recibe propinas en efectivo. Si quedan respuestas pendientes, el Inicio muestra el paso como **Pendiente** (no «Activadas») y el recorrido lateral dice «caja pendiente» cuando falta esa respuesta. **Solo las propinas de Mercado Pago se registran** (Propinas a distribuir y la billetera de Mercado Pago); tarjeta, transferencia y delivery se informan pero no se registran; las de efectivo no van al libro.
- **Resumen:** «Cambiar» por bloque, con todos los datos tomados de lo contestado, las cuentas con sus nombres del plan, los pendientes y las propinas separadas por lo que se registra y lo que se informa.
- **Inicio:** primeros pasos solo los que corresponden a lo elegido y en el orden pedido; Fudo aparece solo si se eligió Fudo (menú «Configuración de Fudo», paso de propinas y descripción de importadores). «Elegí dónde acredita cada medio» aparece solo si Mercado Pago cae directo en un banco, o si hay más de un banco y al menos un medio que acredite en banco (transferencia, posnet o delivery); nunca con cobros pendientes ni con solo efectivo. Si la condición fiscal está pendiente, la bajada de Primeros pasos aclara que se elige antes del primer día, «Completar datos fiscales» pasa a ser el botón principal y «Cargar primer día» queda secundario con el aviso de que primero se pide la condición.
- **Accesibilidad y ajustes de revisión:** pestañas con *roving tabindex* y flechas del teclado, foco visible, encabezados `h4` dentro de «Lo que quedó activo», aviso flotante con ancho estable, pasos futuros sin `opacity`, y `autocomplete="name"` en el nombre.

## Los 8 estados

| # | Botón / hash | Qué muestra |
|---|---|---|
| 1 | `data-ir="1"` · `#1` | **Quién sos.** Nombre obligatorio (sin Saltear), casilla de finanzas personales sin marcar. Al marcarla aparece «¿Qué usás en lo personal?» con Efectivo, Bancos y billeteras y Tarjetas de crédito, todo sin marcar. |
| 2 | `data-ir="2"` · `#2` | **Tu empresa.** Opción «Por ahora, solo mis finanzas personales» y preguntas de a una: nombre, a nombre de quién está, tipo y cómo facturás. Con Una sociedad no se ofrece Monotributo y se muestra la frase correspondiente. |
| 3 | `data-ir="3"` · `#3` | **Cómo cobrás, sin marcar.** Medios reales (Efectivo, Transferencia, Mercado Pago QR, Mercado Pago Point, Payway, Getnet, Nave), delivery real (Rappi, PedidosYa, Mercado Pago Delivery, Uber Eats) y sistema de ventas (Fudo, Cucina, Maxirest, Otro, Ninguno), todo sin marcar. La pregunta de Mercado Pago está oculta. «Seguir» va directo a Bancos sin precargar nada; «Saltear» deja el bloque pendiente. |
| 4 | `data-ir="4"` · `#4` | **Cómo cobrás, con Mercado Pago marcado y su pregunta.** Ejemplo con Efectivo, Mercado Pago QR y Point, Rappi, Fudo y billetera de Mercado Pago. Una sola pregunta de Mercado Pago («¿Dónde cae la plata?»), sin pestañas. Si se desmarca Mercado Pago, desaparece. «Saltear» deja el bloque pendiente. |
| 5 | `data-ir="5"` · `#5` | **Bancos, con «Otro banco».** Banco Galicia (importador previsto) y Banco Ejemplo (sin importador previsto); los dos se activan igual. Buscador sobre bancos reales y campo de «Otro banco». «Volver» va a la vista 4 si hay Mercado Pago o a la 3 si no. «Saltear» deja bancos pendiente y sin cuentas. |
| 6 | `data-ir="6"` · `#6` | **Propinas.** Abre sin marcar y con una sola pestaña. Si se elige «No, por ahora no», no se muestran más preguntas. Si se elige «Sí, recibimos», aparecen medio y efectivo; caja aparece solo si hay efectivo. Textos nuevos de caja, aviso de pendientes y advertencia de registro. |
| 7 | `data-ir="7"` · `#7` | **Resumen de lo que se activa, con «Cambiar» por bloque.** Ejemplo completo armado desde las respuestas. Si se eligió solo finanzas personales, muestra solo el libro personal. Con pendientes muestra «Pendiente» y ninguna cuenta de ese bloque. |
| 8 | `data-ir="8"` · `#8` | **Inicio con primeros pasos según lo contestado.** Ejemplo completo con Fudo: siete pasos en orden. Si se elige un sistema distinto de Fudo, desaparece todo lo de Fudo. En celular el menú queda detrás de **Menú**. |

### Cuentas que activa cada respuesta

| Respuesta | Cuentas que muestra el resumen |
|---|---|
| Efectivo | Efectivo en poder (caja) |
| Transferencia | Cuenta bancaria |
| Mercado Pago QR o Point | Mercado Pago QR y Point a acreditar (QR y Point comparten cuenta) + Billetera de Mercado Pago si eligió «En la billetera»; con «Directo en un banco», solo la cuenta a acreditar |
| Rappi, PedidosYa, Uber Eats o Mercado Pago Delivery | Una cuenta «a acreditar» por cada app: Rappi a acreditar, PedidosYa a acreditar, Uber Eats a acreditar, Mercado Pago Delivery a acreditar (Mercado Pago Delivery va aparte de QR y Point) |
| Payway, Getnet o Nave | Payway a acreditar, Getnet a acreditar o Nave a acreditar |
| Ventas | Ventas de salón; si hay delivery, además Ventas por delivery y apps |
| Propinas por Mercado Pago | Propinas a distribuir + Billetera de Mercado Pago |
| Propinas por tarjeta, transferencia o delivery | Sin cuentas: «por ahora se informan, no se registran» |
| Propinas en efectivo | Sin cuentas: no se registran en el libro |
| Libro personal | Efectivo, Bancos y billeteras y Tarjetas de crédito (como deuda) |

### Primeros pasos del Inicio

Salen solo los que corresponden a lo elegido y en este orden:

1. **Completá tus datos fiscales** (CUIT y lo que falte; si la condición fiscal quedó pendiente, se pide antes de cargar el primer día).
2. **Elegí dónde acredita cada medio** (solo si hay más de un banco o si Mercado Pago cae directo en un banco).
3. **Cargá tu stock inicial** (solo Gastronomía o Comercio, con «Cargar stock» y «Cargar después»).
4. **Abrí tu primer día** (pide solo los saldos que corresponden: caja, bancos, billetera, lo que está por acreditar y propinas que se deban al equipo).
5. **Revisá tus cuentas.**
6. **Sumá tus primeros movimientos.**
7. **Prepará tus propinas** (solo si se respondió «Sí, recibimos»; con «No, por ahora no» no aparece).

Con **solo finanzas personales**, el Inicio muestra únicamente los pasos del libro personal: revisar las cuentas personales y cargar los primeros movimientos.

### Cómo se recorre

- **Recorrido** o hash: `#1` a `#8`; en oscuro: `?tema=oscuro#N`. Abren cada estado con su ejemplo; son los únicos que cargan ejemplos.
- **Seguir / Volver / Saltear** dentro de cada estado: conservan las respuestas y no inventan ni precargan nada. «Saltear» está solo en cobros y bancos; deja ese bloque pendiente y sin cuentas.
- **Cómo cobrás → Bancos:** «Seguir» va directo a Bancos; «Volver» desde Bancos va a la vista 4 si hay Mercado Pago o a la 3 si no. La pregunta de Mercado Pago se contesta en la vista 3 cuando se marca Mercado Pago.
- **Mercado Pago y Propinas:** la pregunta de Mercado Pago aparece al marcar Mercado Pago; las pestañas de Propinas aparecen recién cuando corresponden y se cambian con clic o flechas del teclado.
- **Resumen:** cada «Cambiar» es un botón real que lleva al bloque correspondiente sin perder las demás respuestas.
- **Inicio:** los botones del menú y de los primeros pasos muestran un aviso de maqueta; no navegan a pantallas reales.

## Decisiones aplicadas en esta vuelta

- Se resolvieron las cinco dudas de la primera versión: una sola pregunta de Mercado Pago para QR, Point y Delivery; propinas con efectivo y caja condicional; se muestra «Importador previsto» en Galicia; se mantiene el orden de primeros pasos; se mantiene «Lo vemos después».
- **2.ª ronda de revisión:** se sacaron las precargas del flujo real (los ejemplos se cargan solo desde la barra Recorrido y `#N`); «Seguir» desde «Cómo cobrás» va directo a Bancos y «Volver» desde Bancos vuelve a la vista 4 si hay Mercado Pago o a la 3 si no. «Elegí dónde acredita cada medio» exige un medio que acredite en banco además de dos o más bancos, o Mercado Pago directo en banco. Con condición fiscal pendiente, el botón principal del Inicio es «Completar datos fiscales» y «Cargar primer día» queda secundario. Las propinas incompletas se muestran como Pendiente y la caja pendiente en el recorrido. Se aclara en el resumen que la billetera se activa para las propinas de Mercado Pago cuando el cobro cae directo en un banco.
- **Puntos a confirmar por Cristian al ver la maqueta:** se dibujó la opción (a) para la condición fiscal pendiente (cuentas de IVA apagadas y condición pedida antes de cargar el primer día) y se tomó que solo las propinas de Mercado Pago se registran y el resto se informa.
- **Fuera de esta maqueta:** el alta de una segunda empresa desde el selector, permisos de socios, planes de precios, cambios de base o de código de la app y CI.

## Datos inventados

- **Persona y empresa:** Cristina Ejemplo, Café Ejemplo (Gastronomía, Monotributo, persona), Estudio Ejemplo (sociedad, Servicios, usado en la captura de sociedad sin Monotributo) y Banco Ejemplo (banco agregado con «Otro banco»).
- **Opciones reales de la app usadas como catálogo:** los medios de cobro, las apps de delivery y los sistemas de venta salen del formulario real de la app; Glovo no aparece en delivery, según la decisión vigente. Los bancos visibles son parte del catálogo real (Banco Galicia, Banco Nación, Bancor, Brubank, Banco Ciudad).
- **Ejemplos:** el estado 4 tiene Mercado Pago QR y Point, Efectivo, Rappi, Fudo y billetera de Mercado Pago; el resumen del estado 7 suma propinas por Mercado Pago, Tarjeta y Delivery, con efectivo que no pasa por caja. Los estados 1, 2, 3 y 6 abren sin nada marcado.

## Fuera de esta maqueta

- La programación real de la introducción o de cualquier pantalla de la app.
- Permisos de socios, planes de precios, cambios de base, migraciones, código de la app o CI.
- Las capturas de revisión quedaron fuera del repositorio, en la carpeta compartida de capturas de la ficha.

## Cómo se comprobó

- Se abrieron los **8 estados** en Chromium headless a **1280 y 390 px**, en **claro y oscuro**: 748 comprobaciones sin problemas, sin desborde horizontal, sin errores de consola, sin `undefined` / `NaN`, sin la categoría de Monotributo que no se pregunta ni la pregunta vieja de frecuencia de Mercado Pago, con un solo estado visible, el botón del recorrido activo y la nota de maqueta presente.
- Se recorrió el flujo real **partiendo de cero y sin usar la barra Recorrido**, afirmando contenido exacto de medios, bancos, cuentas y pasos del Inicio:
  - **a)** todo sin marcar + «Seguir»: cobros y bancos quedan Pendiente, sin cuentas; con condición fiscal pendiente, «Completar datos fiscales» es el botón principal y «Cargar primer día» queda secundario.
  - **b)** solo Efectivo + «Seguir»: cuentas Efectivo en poder (caja) y Ventas de salón, sin Mercado Pago ni bancos; primer día pide solo la caja.
  - **c)** «Saltear» cobros y bancos: ambos quedan Pendiente y sin cuentas.
  - **d)** Mercado Pago directo en banco + propinas por Mercado Pago: la billetera se activa para las propinas y el resumen lo aclara.
  - **e)** ida y vuelta con «Volver» (con y sin Mercado Pago): no se pierden ni se suman respuestas; «Volver» desde Bancos va a la vista 4 con Mercado Pago o a la 3 sin Mercado Pago.
- Se probó también la condición del paso «Elegí dónde acredita cada medio» con dos bancos y solo Efectivo (no aparece) contra dos bancos y Transferencia (sí aparece), las propinas con «Sí» incompletas (chip «Pendiente» en Inicio y «caja pendiente» en el recorrido) y el texto nuevo de «Sí, recibimos».
- Se comprobaron el foco visible por teclado, el *roving tabindex*, el ancho del aviso flotante en 390 y que los pasos futuros no usen `opacity`.
- `node --check docs/diseno/introduccion/maqueta.js` y `git diff --check`: sin errores.
- No se ejecutaron build ni pruebas de la app porque el cambio es solo una maqueta estática de documentación.
- Capturas de revisión en la carpeta compartida de capturas de la ficha (fuera del repositorio): 54 PNG con los 8 estados a 1280 y 390 en claro y oscuro, preguntas 2 a 4 de Propinas a 390 en claro y oscuro, Propinas en «No» a 1280 y 390, solo finanzas personales (estado y resumen), sociedad sin Monotributo, resumen e Inicio con pendientes y los casos a) y b) desde cero (resumen e Inicio a 1280).
