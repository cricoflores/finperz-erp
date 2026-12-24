# Maqueta · Importar extractos de Mercado Pago en dos pasos

- **Para qué:** que Cristian apruebe cómo se suben los dos reportes de Mercado Pago (Movimientos y Cobros) y cómo llegan a la bandeja antes de programarlo. Es una maqueta estática: no toca `apps/`, `packages/`, la base, las migraciones ni el CI.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** tiene un botón `data-ir="N"` para cada uno de los 10 estados (también se abre con `#N`, y en oscuro con `?tema=oscuro#7`).
- **Menú:** el de la app de hoy, con **Importadores › Bancos y billeteras** activo y adentro la elección entre **Billetera Sur A** y **Billetera Sur B** (dos cuentas de Mercado Pago inventadas). El Inicio muestra el Inicio modular de Café Ejemplo y lleva al paso 1. En celular el menú queda detrás de **Menú**.
- **Dos pasos a la vista:** 1) Movimientos (hace de banco: el neto que entra y sale) → 2) Cobros (bruto, comisión y neto de cada cobro). El orden recomendado es Movimientos → Cobros; los dos reportes se pueden subir en cualquier orden. Hasta tener el paso 2, las dos cuentas «a liquidar» se muestran sumadas y no se estima la comisión.

## Los estados

| # | Se llega por | Qué muestra |
|---|---|---|
| 1 | Botón **1** o menú **Inicio** | Inicio de Café Ejemplo con el menú real, **Importadores › Bancos y billeteras** y el botón para importar el extracto de Mercado Pago. |
| 2 | Botón **2**, menú **Bancos y billeteras** o botón del Inicio | Paso 1 · Movimientos: cuentas **Billetera Sur A** y **Billetera Sur B**, zona para CSV o Excel y archivo de ejemplo. «Importar movimientos» lleva al estado 3 de la cuenta elegida. |
| 3 | Botón **3** o «Importar movimientos» | Paso 1 · Movimientos, resultado de Billetera Sur A: saldos que cierran ($ 10.000,00 + $ 64.074,00 − $ 9.800,00 = $ 64.274,00), desglose **4 nuevas / 0 ya estaban / 0 ya estaban en Fudo** y **Saldo a liquidar (Mercado Pago + Mercado Delivery) $ 15.726,00** mostrado sumado, sin estimar la comisión. «Seguir con el paso 2 · Cobros» lleva al estado 7. Si se elige Billetera Sur B en el paso 1, se ve el resultado de B ($ 80.000,00 + $ 1.150,00 − $ 30.500,00 = $ 50.650,00; saldo a liquidar sumado $ 12.000,00). |
| 4 | Botón **4** | Paso 1 · Movimientos con días de mes cerrado: 30/10 y 31/10 rechazados con su motivo; 4 nuevas a la bandeja; $ 9.500,00 + $ 65.074,00 − $ 10.300,00 = $ 64.274,00. |
| 5 | Botón **5** | Paso 1 · Archivo que no entra, con dos ejemplos: el saldo no cierra (esperado $ 64.274,00 contra informado $ 64.000,00; diferencia $ 274,00) y archivo inválido o de otro formato (incluye el texto para un archivo de Fudo). No se importa nada. |
| 6 | Botón **6** | Paso 1 · Archivo repetido: el mismo archivo en la misma cuenta (aviso calmo con fecha original, 0 duplicados) y en la otra cuenta (rechazo indicando en qué cuenta ya se cargó). |
| 7 | Botón **7** o «Seguir con el paso 2 · Cobros» | Paso 2 · Cobros, vista previa de Billetera Sur A: **2 cobros vigentes, 2 cruzados con un movimiento, 0 pendientes**, comisión total a registrar **$ 5.726,00** (Mercado Pago $ 726,00 + Mercado Delivery $ 5.000,00), **3 filas que no son cobros vigentes** (devuelto, rechazado y cancelado) y la devolución que resta $ 10.000,00 de Ventas. Mercado Delivery va separado con su propia comisión y su saldo a liquidar; las ventas no se cargan de nuevo. Con Billetera Sur B elegida muestra **1 cobro de Mercado Delivery pendiente de acreditar** (no es error), comisión $ 3.000,00 y Saldo a liquidar Mercado Delivery $ 9.000,00 pendiente. |
| 8 | Botón **8** o «Importar los cobros y ver el resumen» | Paso 3 · Resumen: los dos pasos, la comisión total ($ 5.726,00), la devolución ($ 10.000,00), Disponible +$ 54.274,00, Ventas netas $ 60.000,00 − comisiones $ 5.726,00 = $ 54.274,00, saldos a liquidar en cero y los criterios aplicados. Botones **Ir a la bandeja** (estado 9) e **Importar la otra cuenta** (vuelve al paso 1 con la otra cuenta elegida). |
| 9 | Botón **9**, menú **Bandeja** o «Ir a la bandeja» | Bandeja con 8 ejemplos: cobro con comisión, cobro devuelto entero, propina (por el neto), pase entre cuentas propias, rendimiento, cuota de préstamo sin propuesta, movimiento desconocido sin propuesta y cobro de Mercado Delivery pendiente de acreditar. |
| 10 | Botón **10** | Celular de 375 px: la vista previa del paso 2 · Cobros (estado 7) dentro de un marco de 375 px. Cambia con el tema claro/oscuro. |

## Datos inventados y números que cierran

- **Caso principal (Billetera Sur A, §5 del Experto):** las ventas ya están en Fudo: QR $ 50.000,00 (QR 1 $ 40.000,00 + QR 2 $ 10.000,00) y Mercado Delivery $ 20.000,00; brutas $ 70.000,00 y netas $ 60.000,00 después de la devolución.
  - **Paso 1:** movimientos +$ 39.274,00, +$ 9.800,00, −$ 9.800,00 y +$ 15.000,00. Saldo inicial $ 10.000,00, créditos $ 64.074,00, débitos $ 9.800,00, final $ 64.274,00. Neto a Disponible +$ 54.274,00.
  - **Paso 2:** QR 1: bruto $ 40.000,00, comisión y costos $ 726,00, neto $ 39.274,00, cruzado con el movimiento del 03/11. QR 2: bruto $ 10.000,00, cargo $ 200,00, neto $ 9.800,00, devuelto entero (vuelve el cargo: sin comisión), cruzado con +$ 9.800,00 y −$ 9.800,00; resta de venta $ 10.000,00. Delivery: bruto $ 20.000,00, comisión $ 5.000,00, neto $ 15.000,00, cruzado con el movimiento del 23/11. Rechazado $ 3.000,00 y cancelado $ 4.000,00 (inventado) no son cobros vigentes.
  - **Cierre:** A liquidar Mercado Pago (QR y Point) 50.000 − 39.274 − 9.800 + 9.800 − 726 − 10.000 = **0**; A liquidar Mercado Delivery 20.000 − 15.000 − 5.000 = **0**; antes del paso 2 sumadas dan **$ 15.726,00**; comisiones $ 726,00 + $ 5.000,00 = **$ 5.726,00**; ventas netas $ 60.000,00 − $ 5.726,00 = Disponible **$ 54.274,00**.
- **Billetera Sur B:** saldo inicial $ 80.000,00, créditos $ 1.150,00 (propina $ 1.000,00 y rendimiento $ 150,00), débitos $ 30.500,00 (cuota de préstamo $ 18.000,00 y desconocido $ 12.500,00), final $ 50.650,00. Su cobro de Mercado Delivery del 30/11 (bruto $ 12.000,00, comisión $ 3.000,00, neto $ 9.000,00) está pendiente de acreditar y deja ese saldo a liquidar.
- **Estado 4:** archivo de ejemplo con dos días de octubre ($ 1.000,00 y −$ 500,00) rechazados: $ 9.500,00 + $ 65.074,00 − $ 10.300,00 = $ 64.274,00.
- **Estado 5:** el mismo extracto con saldo final informado $ 64.000,00 en vez de $ 64.274,00 (diferencia $ 274,00).
- Los importes, nombres, fechas y números de operación son inventados. La bandeja muestra ocho ejemplos; el pase entre cuentas es ilustrativo y no forma parte de los archivos de ejemplo. La maqueta no lee archivos reales: si se elige uno, solo se muestra el nombre.

## Criterios aplicados

- Los dos reportes se pueden subir en cualquier orden; el recomendado es Movimientos → Cobros.
- Hasta tener el paso 2, las dos cuentas «a liquidar» se muestran sumadas y no se estima la comisión.
- Comisión, envío y cupones van juntos a la cuenta de comisiones. La comisión lleva la fecha de aprobación del cobro; si ese mes está cerrado, se propone el primer día abierto con aviso.
- Mercado Delivery usa su propia cuenta a liquidar y su comisión va separada de Mercado Pago. Si el cobro ya había entrado contra la cuenta de Mercado Pago: pendiente en bandeja, se corrige solo; confirmado, se propone una reclasificación.
- Las ventas no se cargan de nuevo: ya están en el libro por Fudo. La propina cobrada por QR va por el neto, como hoy.
- Rendimientos a Intereses ganados; cuota de préstamo y movimiento desconocido sin propuesta (la cuota se revisa a mano).
- Un cobro sin movimiento todavía se muestra como «pendiente de acreditar», no como error.

## Estados restantes del Arquitecto (no son estados de la maqueta)

- **Solo lectura (sin permiso para confirmar):** se muestra el título y, sin formulario, el aviso: «Tenés acceso de solo lectura a Café Ejemplo. Para importar extractos de Mercado Pago necesitás permiso para confirmar; pedíselo a quien administra el negocio.»
- **Libro sin cuentas de Mercado Pago configuradas:** estado vacío con el texto «Todavía no hay cuentas de Mercado Pago configuradas. Configurá una billetera de Mercado Pago para poder importar su reporte de movimientos.» y el enlace **Ir a configurar cuentas**.
- **Corte de red:** sobre el paso en curso, «Se cortó la conexión. Volvé a intentar: se manda el mismo archivo con la misma clave y, si ya se había guardado, no se duplica nada.» y el botón **Reintentar**. Lo que ya estaba importado queda igual.
- **Archivo inválido o de otro formato:** está dibujado en el estado 5 con el texto «No pudimos leer este archivo como reporte de movimientos de Mercado Pago. Revisá que sea el archivo correcto en CSV o Excel, con el resumen de saldos y la lista de movimientos; que las fechas existan; que los números de operación no vengan en notación científica; y que no supere 5 MB ni 5000 movimientos. No se importó nada.» Si es un archivo de Fudo se indica subirlo por **Importadores › Puntos de venta › Fudo**.

## Qué queda afuera

- Conciliación y control del cierre: etapa siguiente, sin enlaces en la maqueta.
- El orden inverso (Cobros primero) se explica en pantalla y en el ejemplo de cobro pendiente de acreditar de Billetera Sur B; no tiene un estado propio por el tope de 10.
- No se programó la pantalla real, no hay librerías externas, emojis ni datos reales. Las fuentes locales son Geist Variable, Geist Mono Variable y Archivo 800, SIL Open Font License 1.1 (ver `fuentes/LEEME.txt`).

## Capturas de revisión

Se abrió cada estado con Chromium a 1280 y 375 px de ancho, en claro y oscuro, y se revisaron las capturas.
