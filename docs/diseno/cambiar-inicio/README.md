# Maqueta · Cambiar la fecha de inicio del libro (#329)

Es solo una maqueta estática para aprobar antes de programar: no toca `apps/`, `packages/`, la base, las migraciones ni los permisos. Todos los datos son inventados (Café Ejemplo, septiembre de 2026).

## Cómo verla

Abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes de `fuentes/` son locales. Los botones de **Recorrido** llevan a cada estado (`data-ir="1"` a `"10"`); también se puede abrir directo con el hash (`index.html#5`) y en oscuro con `?tema=oscuro#3`. El botón de tema está en la cabecera de la app, como en `main`.

La variante **Cargar después** se abre directo con `index.html?stock=despues#5` (o por ejemplo `index.html?tema=oscuro&stock=despues#6`) y el parámetro `stock=despues` se mantiene al recorrer los estados. Sin ese parámetro, o si se llega desde el estado 3, los estados 5, 6, 7 y 10 muestran **Recontar stock**.

**Entrada:** la carcasa replica la de `main` (cabecera con `finperz`, **Salir** y cambio de tema; selector de empresas con iniciales; grupos plegables en el menú). Se suma una entrada nueva **Inicio del libro** dentro de **Configuración**, activa en todos los estados del recorrido. Igual que **Personalizar menú**, en la app real solo la ve la persona dueña. El libro de Café Ejemplo ya está abierto. Los estilos de pasos, tablas y tarjetas reutilizan los de `/empezar/primer-dia`.

## Estados

| # | Botón | Qué muestra |
|---|---|---|
| 1 | **1 · Entrada** | Inicio del libro ya abierto: fecha actual **16/09/2026** y botón **Cambiar fecha de inicio**. |
| 2 | **2 · Elegir fecha** | Paso 1: nueva fecha solo anterior (01/09/2026), explicación corta y barra de tres pasos. |
| 3 | **3 · Saldos** | Paso 2 con columnas **Antes · 16/09/2026** y **Ahora · 01/09/2026** por cuenta, capital resultante, **Efectivo en otras monedas** con cantidad de USD editable y cotización **BNA vendedor**, stock recontado y confirmación de la condición fiscal. Los saldos de «Ahora» son campos editables (también USD y stock) y los totales se recalculan; vacío no es cero. La confirmación no viene tildada y el botón para seguir está deshabilitado hasta tildarla. |
| 4 | **4 · Stock** | El mismo paso 2 con la opción **Cargar después** elegida: stock en $ 0,00, capital e inversión en $ 332.000,00 y ajuste en Mis finanzas de $ 82.000,00. Al cargar el stock después suben $ 35.000,00 (a $ 367.000,00). El radio **Recontar stock al 01/09/2026** vuelve al estado 3; los saldos de «Ahora» siguen siendo editables. Pide la misma tarjeta de **Condición fiscal** que el estado 3, destildada, y **Seguir: vista previa** arranca deshabilitado hasta tildarla. |
| 5 | **5 · Vista previa** | Paso 3: resumen del negocio con dólares y stock incluidos, **Inversión en Café Ejemplo: $ 414.000,00 → $ 367.000,00** (baja de $ 47.000,00), fecha del ajuste **20/09/2026**, efectivo y banco personales sin cambios. Con **Cargar después**: stock en $ 0,00 (pendiente), lo que tenés $ 392.000,00, lo que debés $ 60.000,00, capital e inversión $ 414.000,00 → $ 332.000,00 (baja de $ 82.000,00). **Volver a saldos** regresa al 3 (recontado) o al 4 (cargar después). Avisa que nada se guarda hasta confirmar. |
| 6 | **6 · Mes personal cerrado** | La misma vista previa (mismo resumen y barra de pasos) con septiembre de 2026 cerrado en Mis finanzas: el ajuste cae el **primer día abierto, 01/10/2026**, en un aviso de atención (no de error) y el mes cerrado queda como está. Mantiene la variante de stock (recontado o cargar después) y **Volver a saldos** regresa al 3 o al 4 según corresponda. |
| 7 | **7 · Avisos** | Antes de confirmar: los retiros ya registrados conservan su reparto entre ganancia y devolución de inversión; si ya anotaste a mano la plata de un aporte o retiro de esos días, hay que revertir ese movimiento antes de cargarlo como aporte o retiro (tus otros gastos no se tocan). Explica qué se reversa y qué no se toca en Mis finanzas. **Lo que se va a registrar** sigue la variante de stock: 367.000 y baja de 47.000 con recontado, o stock $ 0,00 pendiente, 332.000 y baja de 82.000 con cargar después. La confirmación no viene tildada y **Confirmar cambio** está deshabilitado hasta tildarla. |
| 8 | **8 · Bloqueo por mes cerrado** | Bloqueado si el negocio tiene un mes cerrado o listo para cerrar; usa el texto del Experto: no promete reabrir, descartar ni corregir un cierre. |
| 9 | **9 · Bloqueo por saldos** | La inversión quedaría negativa (capital $ 367.000,00 y devoluciones $ 390.000,00 → −$ 23.000,00), ya no coincidía antes del cambio, o el libro de Mis finanzas es de otra persona (solo puede hacerlo su titular); explica cómo corregir y volver a intentar. |
| 10 | **10 · Listo** | Fecha nueva **01/09/2026** y próximos pasos en orden: cargar ventas y gastos del 01/09 al 15/09 (volver a subir el mismo archivo de Fudo trae los días salteados sin duplicar los ya cargados), y después aportes y retiros con el mismo aviso de Mis finanzas. Con **Recontar stock**: capital e inversión en $ 367.000,00. Con **Cargar después**: stock pendiente en $ 0,00, capital e inversión en $ 332.000,00 (baja de $ 82.000,00) y un paso pendiente más: cargar el stock; con $ 35.000,00 suben a $ 367.000,00 y hasta entonces no se puede aprobar el cierre del primer mes. |

**Variante de stock en 5, 6, 7 y 10:** si se llega desde el estado 3 o se abre el estado directo, se ve **Recontar stock** (capital e inversión 367.000, ajuste de 47.000). Si se llega desde el estado 4 o se abre con `?stock=despues`, los estados 5, 6, 7 y 10 siguen **Cargar después** (stock 0 pendiente, 392.000 − 60.000 = 332.000 de capital e inversión, ajuste de 82.000) y «Volver a saldos» en 5 y 6 regresa al estado 4. **Los estados 5 a 10 usan los valores del ejemplo aunque se editen los saldos en 3 o 4**; la edición en vivo solo recalcula los totales y el capital de 3 y 4.

## Datos inventados y cuentas que cierran

Base: tabla de la revisión del Experto Contable (comentario `8033449629`), que reemplaza los números anteriores. Se fueron el préstamo en dólares y la financiación de mercadería; el stock va contra Capital.

| Cuenta | Antes · 16/09/2026 | Recontado · 01/09/2026 | Cargar después · 01/09/2026 |
|---|---:|---:|---:|
| Caja (1.1.01.01) | $ 80.000,00 | $ 30.000,00 | $ 30.000,00 |
| Banco (1.1.01.03) | $ 200.000,00 | $ 260.000,00 | $ 260.000,00 |
| Efectivo en otras monedas (1.1.01.02, USD 100,00) | $ 104.000,00 | $ 102.000,00 | $ 102.000,00 |
| Mercaderías e insumos (1.1.06.01, stock) | $ 30.000,00 | $ 35.000,00 | $ 0,00 |
| **Lo que tenés** | **$ 414.000,00** | **$ 427.000,00** | **$ 392.000,00** |
| Proveedores (2.1.01.01) | $ 0,00 | $ 60.000,00 | $ 60.000,00 |
| Tarjetas de crédito a pagar (2.1.02) | $ 0,00 | $ 0,00 | $ 0,00 |
| **Lo que debés** | **$ 0,00** | **$ 60.000,00** | **$ 60.000,00** |
| **Capital = Inversión** (3.1.01) | **$ 414.000,00** | **$ 367.000,00** | **$ 332.000,00** |
| Ajuste en Mis finanzas | | baja $ 47.000,00 | baja $ 82.000,00 |

- **Dólares:** USD 100,00 a **BNA vendedor 15/09/2026 $ 1.040,00** = $ 104.000,00 antes; a **BNA vendedor 31/08/2026 $ 1.020,00** = $ 102.000,00 ahora. La cantidad de dólares se edita en el campo de «Ahora» y el importe en pesos se recalcula con esa cotización.
- **Stock:** $ 30.000,00 antes, $ 35.000,00 recontado al 01/09/2026, $ 0,00 si se elige «Cargar después». El stock va contra Capital: al cargarlo después, el capital y la Inversión en Café Ejemplo suben $ 35.000,00 y pasan de $ 332.000,00 a $ 367.000,00.
- **Tarjetas:** fila agregada con saldo $ 0,00 para no mover los totales.
- **Mis finanzas:** con stock recontado, Inversión en Café Ejemplo $ 414.000,00 → $ 367.000,00 (baja $ 47.000,00); con cargar después, $ 414.000,00 → $ 332.000,00 (baja $ 82.000,00). En los dos casos la fecha de ajuste es **20/09/2026**, la fecha de la Inversión inicial en Café Ejemplo. Efectivo personal $ 100.000,00 y Banco personal $ 80.000,00 sin cambios. En el estado 6, con septiembre de 2026 cerrado, el ajuste va al primer día abierto, **01/10/2026**.
- **Condición fiscal:** Monotributo registrado desde el 10/09/2026; al confirmar que ya era la misma el 01/09/2026, Monotributo pasa a regir desde el 01/09/2026. Se ofrece «Cargar la condición anterior» si era otra.
- **Estado 9:** capital $ 367.000,00 y devoluciones ya registradas $ 390.000,00 → inversión resultante −$ 23.000,00.
- **Retiros:** ya no hay un retiro con fecha imposible; el aviso usa el texto del Experto sobre el reparto entre ganancia y devolución de inversión.

## Qué no hace / revisión

- No navega a pantallas reales ni guarda datos; los botones de la app muestran una nota fuera de la pantalla. No programa la pantalla real ni toca permisos, cuentas o asientos.
- Revisada en Chromium con `turno.sh` sobre `file://`: los dos caminos completos (3→5→7→10 y 4→5→7→10) y el estado 6 en las dos variantes a 1280 y 375 px, en claro y oscuro; además los 10 estados a 1280, 375 y 320 px, en claro y oscuro, con teclado y sin desborde horizontal. No se probó en Firefox, Safari ni dispositivo real.
- **Fuentes:** las mismas locales de las maquetas anteriores (Geist Variable, Geist Mono Variable y Archivo 800; licencia SIL OFL 1.1, ver `fuentes/LEEME.txt`).
