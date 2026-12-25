# Maqueta · Propinas: activación, grupo de Mercado Pago y corregir una

- **Para qué:** revisar y aprobar los estados de las fichas **#386** (pantalla: activación) y **#387** (pantalla: grupo de Mercado Pago y corregir una), dentro de la madre **#377**. Es una maqueta estática: no toca `apps/`, `packages/`, la base, las migraciones ni el CI, y no programa la app.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro. Cada estado tiene un control `data-ir="N"` en la barra **Recorrido**, agrupada en tres recorridos; cada pantalla también se abre directa con `index.html#N` y en oscuro con `?tema=oscuro#N`.
- **Menú y recorridos:** la app arranca en el Inicio de Café Ejemplo (estado 1) y se navega con el menú real de `apps/web/app/menu-catalogo.ts`, con dos ajustes de las maquetas aprobadas: «Configuración de Fudo» en el lugar de «Medios de pago» y el ítem nuevo **Configuración › Propinas** de #386. Al alta de una empresa nueva (2 y 3) se llega desde **Crear una empresa nueva** en el selector de empresa; a la pregunta única de una empresa existente (4), desde **Almacén Ejemplo** en el mismo selector. En celular el menú queda detrás de **Menú**.
- **Estilo y componentes:** reutiliza los tokens, tipografía, marco, menú, tarjetas, botones, avisos, tablas y checkboxes de `docs/diseno/bandeja-fudo/` y `docs/diseno/importar-mercado-pago/`. Sin librerías externas, sin emojis y sin datos reales.
- **Asientos:** los asientos (Debe/Haber) se muestran **solo dentro de un detalle desplegable** (`<details>`), cerrado por defecto. La pantalla usa cuentas en palabras simples y deja los códigos y renglones dentro de ese desplegable.
- **Notas de maqueta:** las aclaraciones de la propuesta van fuera del marco de la app, en el recuadro **Nota de maqueta**.

## Los 33 estados

### Recorrido A · Activación

| # | Control del recorrido | Qué muestra |
|---|---|---|
| 1 | **1 · Inicio** | Inicio de Café Ejemplo con propinas activas. Aviso **Hay 5 propinas de Mercado Pago listas para registrar** ($ 6.000,00; una por cada venta de $ 12.000,00) y tres propinas aparte. Botones a la bandeja y a Configuración › Propinas. |
| 2 | **2 · Alta: sin responder** | Alta de una empresa nueva, paso **Tu negocio**: **¿Tu negocio maneja propinas?** con **Sí / No**, sin nada premarcado. «Seguir» no avanza hasta elegir. |
| 3 | **3 · Alta: error** | La misma alta después de intentar seguir sin responder: error **Elegí una opción para poder seguir**, foco en el aviso y ninguna opción marcada. Al elegir una opción se habilita seguir. |
| 4 | **4 · Pregunta única** | Inicio de una empresa existente sin rastro (Almacén Ejemplo): **¿Almacén Ejemplo maneja propinas?**, solo para la persona dueña, sin nada premarcado y una sola vez. Hasta responder, todo sigue como hoy. Al confirmar muestra la respuesta guardada y un enlace a Configuración › Propinas. |
| 5 | **5 · Config: encendidas** | Configuración › Propinas con estado **Activadas**, qué cambia, historial del último cambio y **Desactivar propinas**. Solo la persona dueña puede cambiarlo. |
| 6 | **6 · Config: apagadas** | Estado **Desactivadas**, explicación de lo que pasa con Fudo, Mercado Pago, salidas de caja y selectores, y enlace **Ver un día de Fudo con propina** (estado 13). **Activar propinas** lleva a la confirmación 8. |
| 7 | **7 · Config: detectadas** | Empresa existente que ya tenía rastro: **Ya usás propinas**, origen **detectada**, con $ 1.200,00 en Propinas a distribuir. Ofrece **Desactivar propinas** y lleva al impedimento por saldo (estado 10). |
| 8 | **8 · Confirmar encender** | Confirmación con el sí explícito para activar: qué cambia, que no crea ni borra asientos, quién puede hacerlo y registro de quién y cuándo. |
| 9 | **9 · Confirmar apagar** | Confirmación con el sí explícito para desactivar: qué cambia, incluida la línea única en el detalle del día de Fudo (D1), y que al confirmar se vuelve a controlar saldo y pendientes. |
| 10 | **10 · Apagar: saldo** | **No se puede desactivar** porque Propinas a distribuir (2.1.06.01) tiene $ 1.200,00 a favor. Explica cuánto y dónde, y ofrece enlaces para corregir una propina o registrar la entrega. No manda el saldo sola a ingreso ni a gasto. |
| 11 | **11 · Apagar: pendientes** | **No se puede desactivar** porque hay 2 propuestas pendientes: una entrada de Mercado Pago y una salida de caja de Fudo, cada una con su enlace. Aclara que las respuestas pendientes de Fudo no mueven plata y no impiden desactivar. |
| 12 | **12 · Vista sin ser dueño** | Configuración vista por una contadora vinculada: puede consultar el estado, pero **Desactivar propinas** está deshabilitado y se indica que solo la persona dueña puede cambiarlo. |
| 13 | **13 · Día con propina apagada** | Detalle del día de Fudo con propinas desactivadas: venta de $ 12.000,00 lista para confirmar y **una sola línea** que informa $ 1.200,00 de propina, sin frenar ni preguntar (D1). La propina no suma a Ventas ni mueve Propinas a distribuir. |

### Recorrido B · Grupo de Mercado Pago

| # | Control del recorrido | Qué muestra |
|---|---|---|
| 14 | **14 · Bandeja sin propinas** | Bandeja sin propinas de Mercado Pago para revisar (estado vacío calmo), con el resto de las propuestas como siempre. |
| 15 | **15 · Lista sin selección** | Grupo de 5 propinas de Mercado Pago listas por $ 1.200,00 cada una. **Nada viene elegido** y el botón **Seleccionar todas** arranca destildado. Cada fila tiene su desplegable **Ver asiento de esta propina**; el botón de registrar está deshabilitado. |
| 16 | **16 · Algunas elegidas** | El mismo grupo con 3 de 5 elegidas: **3 de 5 seleccionadas · $ 3.600,00**, botón **Registrar 3 propinas**. Al tocar casillas o **Seleccionar todas** se recalcula en el momento. |
| 17 | **17 · Todas elegidas** | Las 5 propinas elegidas: **5 de 5 seleccionadas · $ 6.000,00**, **Seleccionar todas** tildado y botón **Registrar 5 propinas**. Se registra una por una: cinco asientos, nunca uno por la suma. |
| 18 | **18 · Dudosas aparte** | Tres propinas que no entran al grupo con su motivo: falta la señal de estar justo después de un cobro del mismo día, cobro de $ 12.000,00 todavía no acreditado y dos cobros posibles para la misma propina. Se revisan de a una; la primera abre **No es propina** (estado 23). |
| 19 | **19 · Confirmar cantidad y total** | Confirmación antes del sí con cantidad, total ($ 3.600,00 con la selección de ejemplo), cantidad de asientos (uno por propina) y lista de las elegidas. Aclara que si algo cambió no se registra ninguna. |
| 20 | **20 · Guardando** | Estado de guardado con barra de progreso y botón **Guardando…** deshabilitado. Aclara que reintentar con la misma clave no duplica. |
| 21 | **21 · Confirmado** | Resultado: **Se registraron 3 propinas por $ 3.600,00**, cada una con su estado y su desplegable de asiento, y **Corregir esta propina** en la operación de ejemplo. Las no elegidas siguen en la bandeja. |
| 22 | **22 · Cambió algo** | Si una propina deja de estar disponible entre la vista previa y la confirmación: **No registramos ninguna propina**, se explica que la operación 884117 se anuló y se ofrece **Mirar de nuevo**. |

### Recorrido C · Corregir una

| # | Control del recorrido | Qué muestra |
|---|---|---|
| 23 | **23 · No es propina** | Movimiento con texto «Propina» que no entró al grupo: **¿Qué era en realidad?** con las tres respuestas —**Era una venta**, **Era otra cosa** (con cuenta a elegir) o **No sé**— sin nada premarcado. Al confirmar explica a dónde pasa o que vuelve a Revisar, y que queda guardado quién y cuándo. |
| 24 | **24 · Corregir: formulario** | Formulario para corregir **solo esta propina** (operación 884102, $ 1.200,00, venta 1042): qué era en realidad (venta / otra cosa / no sé), cuenta si es otra cosa y motivo obligatorio. **Ver vista previa** se habilita recién con respuesta y motivo. |
| 25 | **25 · Vista previa: mes abierto** | Noviembre abierto: reversa con la fecha original y asiento nuevo con esa misma fecha. Muestra el impacto en Propinas ($ 1.200,00 → $ 0,00), A liquidar, Billetera Sur A y fecha; los asientos original, reversa y nuevo están dentro del desplegable. |
| 26 | **26 · Vista previa: cierre preparado** | Noviembre tiene el cierre preparado: se rechaza sin cambios, **Confirmar corrección** queda deshabilitado y se indica descartar el cierre preparado, corregir y volver a prepararlo. |
| 27 | **27 · Vista previa: mes cerrado** | Noviembre cerrado: no se reescribe. Un solo asiento el **01/12/2026**, primer día abierto, que cita el original #481. Avisa que si toca Ventas el efecto impositivo queda a validar. |
| 28 | **28 · Mes cerrado: «No sé»** | Formulario de corrección en mes cerrado: **No sé** aparece deshabilitado con el motivo (sacar plata de la billetera sin saber a dónde va dejaría mal su saldo); las otras dos respuestas siguen disponibles. |
| 29 | **29 · Vista previa: saldo deudor** | La propina ya se entregó al personal: se permite corregir, se avisa que Propinas a distribuir queda con **$ 1.200,00 a favor tuyo (saldo deudor)** y que se compensa sola con las próximas propinas, sin otro asiento (D2). |
| 30 | **30 · Falta otra corrección** | La propina también está marcada como consumo con propina en la venta 1042 de Fudo: la vista previa avisa que falta corregir esa venta en Fudo (A liquidar → Ventas de salón por $ 1.200,00) y aclara que no la hace sola. |
| 31 | **31 · Corregida: historia abierta** | Propina corregida en mes abierto con su historia: original #481, corrección y motivo, reversa #526 y asiento nuevo #527, cada asiento dentro de su desplegable. **Corregir de nuevo** vuelve al formulario. |
| 32 | **32 · Corregida: historia cerrada** | Propina corregida en mes cerrado: original #481 en noviembre y asiento #530 el 01/12/2026 citando el original, sin reversa en noviembre. Noviembre quedó idéntico. |
| 33 | **33 · Sin permiso** | Usuario de solo lectura: ve el detalle de la propina, pero **Corregir esta propina** está deshabilitado y se indica que hace falta permiso para confirmar propuestas. La IA y los asistentes tampoco pueden. |

## Decisiones que respeta

1. **Activación por empresa y solo dueño:** el alta pregunta sin nada premarcado y no deja seguir sin respuesta (2 y 3). La opción se cambia solo siendo persona dueña, con confirmación (8 y 9) e historial; quien no es dueño la ve en solo lectura (12).
2. **Apagadas y Fudo trae una propina:** una línea solo en el detalle de ese día, sin frenar ni preguntar (13). El importe queda como dato de la venta; no se suma a Ventas ni se mueve Propinas (D1).
3. **Empresa existente sin rastro:** se pregunta una sola vez, solo a la persona dueña, y mientras tanto todo sigue como hoy (4). Si ya había rastro, queda activada y muestra «Ya usás propinas» (7) (D3).
4. **Apagado impedido:** con saldo distinto de cero en 2.1.06.01 (10) o propuestas pendientes (11), explica cuánto, dónde y con enlace. Las respuestas pendientes de Fudo no mueven plata y no impiden desactivar.
5. **Grupo de Mercado Pago:** propuestas en grupo, sin nada elegido, **Seleccionar todas** arranca destildado y se registran una por una con un asiento por propina; nunca un asiento por la suma (15 a 21). Las dudosas quedan aparte con su motivo (18).
6. **Corregir solo una:** se ve la vista previa antes del sí, el original queda y se agrega reversa y asiento nuevo en mes abierto (25), se rechaza con cierre preparado (26), se registra en el primer día abierto si el mes está cerrado (27) y **No sé** no está disponible en mes cerrado (28).
7. **Propina ya entregada:** se permite corregir, se avisa del saldo deudor y se compensa con las próximas propinas sin otro asiento (29) (D2).
8. **Dos correcciones que se completan:** si también es propina en Fudo, la vista previa avisa que falta la otra corrección y no la hace sola (30).
9. **Historia y permisos:** la propuesta confirmada no se reabre; queda el rastro del original, la reversa y el nuevo (31 y 32). Sin permiso para confirmar propuestas no se puede corregir (33).

## Datos inventados y números que cierran

- **Empresa principal y mes:** Café Ejemplo, noviembre de 2026. Empresa existente sin rastro: Almacén Ejemplo. Personas inventadas: Cristina Ejemplo (dueña), Marta Ejemplo (contadora), Andrés Ejemplo (solo lectura).
- **Venta base:** consumo **$ 12.000,00** + propina **$ 1.200,00** (10 %). Se repite en todos los estados para que los importes sean coherentes.
- **Grupo de Mercado Pago:** 5 propinas elegibles de **$ 1.200,00** cada una, todas contra operaciones con venta de **$ 12.000,00**:
  - Operación 884102 · 25/11/2026 12:40 · venta 1042 · Billetera Sur A.
  - Operación 884117 · 25/11/2026 13:15 · venta 1047 · Billetera Sur A.
  - Operación 884230 · 26/11/2026 12:42 · venta 1051 · Billetera Sur B.
  - Operación 884301 · 26/11/2026 20:05 · venta 1060 · Billetera Sur A.
  - Operación 884355 · 27/11/2026 11:18 · venta 1064 · Billetera Sur B.
  - La lista arranca en 0 de 5 por **$ 0,00**; el ejemplo de algunas elegidas marca 3 por **$ 3.600,00**; todas suman **$ 6.000,00**. Cada una tiene su asiento: Debe la billetera por $ 1.200,00 / Haber 2.1.06.01 Propinas a distribuir por $ 1.200,00.
- **Tres dudosas aparte:** operación 884401 (transferencia de $ 1.200,00 con texto «Propina», sin la señal de estar después de un cobro del mismo día), operación 884450 (venta 1072, el cobro de $ 12.000,00 no está acreditado) y operación 884471 (venta 1075, dos cobros posibles de $ 12.000,00).
- **Corrección principal:** operación 884102, venta 1042, $ 1.200,00, Billetera Sur A, asiento original #481 del 25/11/2026. Motivo inventado: «La venta se cargó tarde en Fudo».
  - Mes abierto: original #481, reversa #526 y asiento nuevo #527 del 25/11/2026. Propinas a distribuir pasa de $ 1.200,00 a $ 0,00; A liquidar Mercado Pago sube $ 1.200,00; Billetera Sur A no cambia.
  - Mes cerrado: un solo asiento #530 del 01/12/2026 (Debe 2.1.06.01 Propinas a distribuir $ 1.200,00 / Haber 1.1.01.06.50 A liquidar Mercado Pago (QR y Point) $ 1.200,00), citando el #481.
  - Saldo deudor: si la propina ya se entregó, Propinas a distribuir pasa de $ 0,00 a **$ 1.200,00 deudor**, a compensar con las próximas propinas sin otro asiento.
- **Pregunta única y alta:** Almacén Ejemplo no tiene rastro de propinas; el alta de empresa nueva no tiene empresa creada todavía. Los importes son los mismos ($ 12.000,00 + $ 1.200,00) para que se lea el mismo caso en todos los estados.
- **Códigos de cuenta usados:** `2.1.06.01` Propinas a distribuir y `1.1.01.06.50` A liquidar Mercado Pago (QR y Point), tomados de la definición de #377 y de la maqueta aprobada de importar Mercado Pago. Las billeteras se muestran por nombre (Billetera Sur A y B) como en esa maqueta. Todos los nombres, operaciones, fechas y motivos son inventados.

## Cómo se comprobó

- Se abrieron los 33 estados con Chromium headless en **1280, 375 y 320 px**, en **claro y oscuro** (198 combinaciones): sin desborde horizontal, sin errores de consola, sin `NaN` / `undefined`, con un solo estado visible, el control del recorrido activo, la nota de maqueta presente y todos los controles con nombre accesible.
- Se probaron interacciones: alta sin responder → error (2 → 3) y elección de opción; pregunta única (4) con confirmación y respuesta; selección del grupo (15 → 16 → 17) con casillas, **Seleccionar todas** arrancando destildado y recálculo de cantidad/total/botón; confirmación (19) con cantidad y total; guardado (20) y resultado (21); **No es propina** (23) con las tres respuestas y cuenta condicional; formulario de corrección (24) con botón de vista previa habilitado solo con respuesta y motivo; desplegables de asientos cerrados por defecto; menú móvil, selector de empresa y cierre con Escape; cambio claro/oscuro y apertura directa por `#N`; activación con teclado (Enter) y foco visible con Tab.
- Se revisaron visualmente capturas de los 33 estados en computadora (1280 claro, página completa), 375 claro y 320 oscuro (parte visible de cada pantalla). Las seis combinaciones de ancho y tema se controlaron además automáticamente. Las capturas quedaron fuera del repositorio.
- `node --check docs/diseno/propinas/maqueta.js`, control de `data-ir` único por estado (33 controles, 33 vistas), control de IDs duplicados y `git diff --check`: sin errores.
- No se ejecutaron pruebas de la app (`pnpm test`, Playwright de la app) porque el cambio es solo de documentación/maqueta. No se comprobó comportamiento real de backend, base ni permisos.

## Qué queda afuera

- La programación real de las pantallas (#386 y #387); esta rama solo dibuja la maqueta para aprobación de Cristian.
- Reparto de propinas, salidas de caja y conciliación contable completa: solo se dibujan los estados pedidos en la definición y las decisiones de Cristian.
- Cambios en el menú real de la app: el ítem **Configuración › Propinas** es parte de la propuesta visual de #386 y todavía no está programado.
- El caso de Fudo «corregir una» (marcada propina que era consumo, o consumo que incluía propina) no tiene pantalla propia en esta maqueta: se menciona en la definición técnica de #387 y queda para la ficha de programación correspondiente.
- No se subieron capturas al repositorio (las capturas de revisión quedaron solo en la máquina local).

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
