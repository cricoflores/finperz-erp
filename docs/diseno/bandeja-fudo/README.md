# Maqueta · Bandeja de ventas de Fudo y Configuración de Fudo

- **Para qué:** revisar y aprobar juntas las fichas #333 (Bandeja: agrupar las ventas de Fudo por día y aprobarlas en lote) y #334 (Configuración de Fudo: renombrar «Medios de pago» y guiar a qué cuenta va cada medio).
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a cada estado. Cada estado se abre directo con `index.html#N` (1 a 10) y en oscuro con `?tema=oscuro#N`.
- **Qué es:** una maqueta estática. No toca `apps/`, `packages/`, la base, las migraciones ni el CI. Los botones que no tienen estado propio muestran una nota fuera del marco de la app.
- **Menú:** usa el de `apps/web/app/menu-catalogo.ts` de `main` con el cambio pedido en #334: **Configuración de Fudo** ocupa el lugar de **Medios de pago** en Configuración. El resto del menú queda igual que en la app real. En celular el menú queda detrás de **Menú**.
- **Estilo:** tokens y tipografía de finperz; reusa el marco visual de `docs/diseno/importar-fudo-pasos/` y las pantallas reales de Bandeja y Medios de pago. Claro y oscuro, escritorio y celular.

## Los estados

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 1 | **1 · Inicio** | Inicio de Café Ejemplo con el aviso **Hay 430 ventas de Fudo esperando tu aprobación**: 22 días listos y 8 días frenados por 5 motivos. Accesos a la bandeja y a Configuración de Fudo. El cierre de noviembre queda Abierto con 430 propuestas pendientes y 1 medio de pago sin asignar. |
| 2 | **2 · Bandeja agrupada** | Bandeja con **22 días listos** (332 ventas) y **8 días frenados** (98 ventas). Una fila por día, con cantidad de ventas, total y desglose por medio de pago; sin tarjetas por venta. Cada día tiene casilla y **Ver ventas**; arriba están los días listos y los frenados, con el botón **Elegir días y confirmar**. |
| 3 | **3 · Día abierto** | Un día listo abierto (viernes 13 de noviembre, 15 ventas) con el desglose por medio y una tabla compacta y paginada de sus ventas (hora, venta, medio, propina e importe). Se abre desde cualquier fila de la bandeja; la paginación funciona. |
| 4 | **4 · Lo frenado** | Los 8 días frenados agrupados por motivo: **Medio sin asignar**, **Propina sin revisar**, **Cliente sin elegir**, **Venta en revisión** y **Desvío de Mercado Pago**. Cada grupo dice cuántos días y ventas frena, qué pasa y tiene un botón para resolverlo. |
| 5 | **5 · Configuración de Fudo** | La pantalla renombrada, con lo que falta asignar primero (**Efectivo mostrador**: 2 días y 24 ventas), la guía de destino (efectivo → Caja; billetera o tarjeta → su cuenta «a acreditar»; app de delivery → su cuenta «a acreditar» y canal Delivery) y los medios ya asignados. |
| 6 | **6 · Aviso cuenta disponible** | La misma pantalla con **Mercado Pago QR** apuntando a su cuenta «disponible»: aviso claro de que la plata se contaría dos veces al importar los movimientos de la billetera y cuál es la cuenta «a acreditar» correcta. |
| 7 | **7 · Propinas en grupo** | Las 5 propinas de Mercado Pago que frenan 2 días, en una tabla y con una sola respuesta para todas: **Sí, se toma de Mercado Pago** o **No es propina**. Al guardar, los días vuelven a la bandeja. |
| 8 | **8 · Elegir y confirmar** | Confirmación antes del sí: **22 días**, **332 ventas** y el total; un asiento resumen por día. Como incluye 12 días que no están en la página, avisa y pide el sí explícito con una casilla marcada. |
| 9 | **9 · Resultado** | Resultado: se confirmaron **22 días** (332 ventas) y **8 días** (98 ventas) no se confirmaron, con el motivo y cuántos días y ventas frena cada uno. |
| 10 | **10 · Celular** | Dos pantallas de 375 px: la bandeja agrupada y la confirmación, con los mismos datos y totales. |

## Datos inventados

- **Empresa y mes:** Café Ejemplo, noviembre de 2026 (30 días).
- **Ventas:** 430 ventas inventadas. **22 días listos** con 332 ventas; **8 días frenados** con 98 ventas:
  - Medio sin asignar: 2 días (20 y 21/11), 24 ventas, todas de **Efectivo mostrador**.
  - Propina sin revisar: 2 días (23 y 25/11), 22 ventas, con 5 propinas de Mercado Pago.
  - Cliente sin elegir: 1 día (27/11), 15 ventas.
  - Venta en revisión: 1 día (28/11), 13 ventas.
  - Desvío de Mercado Pago: 2 días (29 y 30/11), 24 ventas.
- **Totales:** se calculan en `maqueta.js` desde esas 430 ventas; todos los estados usan los mismos totales: días listos $ 1.435.114,83 y días frenados $ 432.583,32 (total $ 1.867.698,15). Los importes de cada venta son inventados y deterministas.
- **Medios y cuentas:** Efectivo va a Caja `1.1.01.01`; Mercado Pago QR, PedidosYa y Tarjeta van a cuentas «a acreditar» de `1.1.01.06`; la cuenta «disponible» de Mercado Pago es `1.1.01.03.50`. Los códigos y nombres son de ejemplo.
- **Propinas:** las 5 ventas con propina se listan en el estado 7; el total de propinas se calcula de las mismas ventas.

## Lo que la maqueta muestra y las fichas dejan para definir

1. **Un día con un problema frena el día entero, no las ventas sueltas.** La maqueta cuenta los días y las ventas de cada motivo; no muestra una tarjeta por venta.
2. **Propinas en grupo:** se dibuja una respuesta única para todas las propinas seleccionadas cuando la respuesta es la misma. El Experto Contable definirá si hacen falta más opciones o algún control adicional.
3. **Días que no están a la vista:** el estado 8 pide un sí explícito con casilla para los 12 días fuera de la página, además del botón de confirmar; cómo se calcula el total y el alcance del lote lo define el Arquitecto.
4. **Botones de motivos sin pantalla propia:** «Elegir cliente», «Revisar venta» y «Revisar desvío» muestran una nota fuera del marco; la ficha no pide una pantalla nueva para cada uno.
5. **Lo que queda afuera:** no se dibujan gastos, movimientos de caja, alta de medios ni cambio de cuentas ya asignadas. La dirección vieja de Medios de pago no se ve en la maqueta; en la app sigue funcionando.
6. **Alta por tipo / navegación:** no se toca el menú fuera de renombrar Medios de pago. Los enlaces del resto del menú muestran una nota fuera del marco.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
