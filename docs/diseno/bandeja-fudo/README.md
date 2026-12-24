# Maqueta · Bandeja de ventas de Fudo y Configuración de Fudo

- **Para qué:** revisar y aprobar juntas las fichas #333 (Bandeja: agrupar las ventas de Fudo por día y aprobarlas en lote) y #334 (Configuración de Fudo: renombrar «Medios de pago» y guiar a qué cuenta va cada medio).
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a cada estado. Cada estado se abre directo con `index.html#N` (1 a 10) y en oscuro con `?tema=oscuro#N`.
- **Qué es:** una maqueta estática. No toca `apps/`, `packages/`, la base, las migraciones ni el CI. Los botones que no tienen estado propio muestran una nota fuera del marco de la app.
- **Menú:** usa el de `apps/web/app/menu-catalogo.ts` de `main` con **Configuración de Fudo** en lugar de **Medios de pago** en Configuración. En celular el menú queda detrás de **Menú**.
- **Estilo:** tokens y tipografía de finperz; reusa el marco visual de `docs/diseno/importar-fudo-pasos/` y las pantallas reales de Bandeja y Medios de pago. Claro y oscuro, 1280 y 375 px.

## Los diez estados

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 1 | **1 · Inicio** | Inicio de Café Ejemplo con el aviso **Hay 430 ventas de Fudo esperando tu aprobación**: 22 días listos y 8 días frenados por 5 motivos. El cierre de noviembre queda Abierto con 439 propuestas pendientes (430 ventas + 8 gastos + 1 movimiento de caja), 1 medio de pago sin asignar y 2 controles pendientes (los 2 días con desvío de Mercado Pago). |
| 2 | **2 · Bandeja agrupada** | Bandeja con **22 días listos** (332 ventas) y **8 días frenados** (98 ventas). Una fila por día, con casilla para elegir, cantidad de ventas, total y desglose por medio de pago. Casilla maestra en el encabezado; la selección actualiza días, ventas y total, y se comparte con el estado 8 y el celular. Debajo, **Gastos y movimientos de caja** quedan como hoy, en sus tarjetas y fuera del lote de días. |
| 3 | **3 · Día abierto** | Un día listo abierto (viernes 13 de noviembre, 15 ventas) con el desglose por medio y la tabla compacta de sus ventas paginada de a 50 (las 15 entran en una página). También abre días en revisión (marca la venta y ofrece **Confirmar el resto**) y días con desvío (aviso, comparación sin propinas y **Confirmar este día igual** con sí explícito). |
| 4 | **4 · Lo frenado** | Los 8 días frenados agrupados por motivo: **Medio sin asignar** (2 días · 24 ventas, botón **Ir a Configuración de Fudo**), **Propina sin revisar** (2 días · 22 ventas), **Cliente sin elegir** (1 día · 15 ventas), **Venta en revisión** (1 día · 13 ventas, con **Confirmar el resto**) y **Desvío de Mercado Pago o posible cruce** (2 días · 24 ventas). El desvío es un aviso, no un error: muestra por día ventas de Fudo sin propinas, cobros de Mercado Pago y diferencia, con **Confirmar este día igual** y un sí explícito. |
| 5 | **5 · Configuración de Fudo** | La pantalla renombrada, con lo que falta asignar primero (**Efectivo mostrador**: 2 días y 24 ventas), la guía de destino (efectivo → Caja con canal a elección; billetera o tarjeta → su cuenta «a acreditar»; app de delivery → su cuenta «a acreditar» y canal Delivery; transferencia → la cuenta donde entra, sin aviso de «disponible»; cuenta corriente de clientes → subcuenta por persona; consumo interno → Publicidad / CMV) y los medios ya asignados con **Cambiar** en cada uno. |
| 6 | **6 · Aviso cuenta disponible** | La misma pantalla con **Mercado Pago QR** apuntando a `1.1.01.03.50 · Mercado Pago disponible`: aviso **Vas a ver como disponible plata que todavía no se acreditó, y no se podrá controlar contra Mercado Pago.** Al cambiar el destino a `1.1.01.06.50 · Mercado Pago QR y Point a acreditar` el aviso desaparece; una transferencia no lleva ese aviso. |
| 7 | **7 · Propinas en grupo** | Grupo solo para ventas cobradas por **Mercado Pago**: 5 propinas en 2 días. Pregunta **Estas propinas no se asientan con la venta. ¿Entran por Mercado Pago?**, opciones **Sí, entran por Mercado Pago** y **No sé / no: dejarlas pendientes**, nada premarcado, frase fija y guardar deshabilitado sin respuesta o sin propinas elegidas. Aparte: 2 propinas de tarjeta/delivery pendientes de revisión; y 2 propinas en efectivo informadas, con **Las propinas en efectivo no se registran**, que no frenan la venta ni el día. |
| 8 | **8 · Elegir y confirmar** | Confirmación antes del sí: lista los 10 días a la vista con casillas y avisa de los 12 días seleccionados fuera de la vista. Totales B4 recalculados con los días elegidos: días, ventas netas de anulaciones, total, asientos (uno por día), total por medio de pago con la cuenta a la que va, total por canal (Salón / Delivery) y propinas aparte con la leyenda **no entran en estos asientos**. La casilla de los días fuera de vista arranca vacía y el botón deshabilitado hasta marcarla o con 0 días. |
| 9 | **9 · Resultado** | Resultado: se confirmaron **22 días** (332 ventas) y **8 días** (98 ventas) no se confirmaron, con el motivo y cuántos días y ventas frena cada uno (incluye «Desvío de Mercado Pago o posible cruce»). Recuerda que también siguen los 8 gastos y el movimiento de caja. |
| 10 | **10 · Celular** | Dos pantallas de 375 px: la bandeja agrupada con casillas por día y casilla maestra, y la confirmación con los mismos totales B4, casilla de días fuera de vista vacía y botón deshabilitado hasta marcarla. |

## Datos inventados

- **Empresa y mes:** Café Ejemplo, noviembre de 2026 (30 días).
- **Ventas:** 430 ventas inventadas. **22 días listos** con 332 ventas; **8 días frenados** con 98 ventas:
  - Medio sin asignar: 2 días (20 y 21/11), 24 ventas, todas de **Efectivo mostrador**.
  - Propina sin revisar: 2 días (23 y 25/11), 22 ventas: 5 propinas de Mercado Pago (grupo) y 2 aparte de tarjeta y delivery (pendientes de revisión). Además hay 2 propinas en efectivo en días listos (8 y 17/11), solo informadas: no se registran y no frenan ni la venta ni el día.
  - Cliente sin elegir: 1 día (27/11), 15 ventas.
  - Venta en revisión: 1 día (28/11), 13 ventas (1 en revisión y 12 sanas).
  - Desvío de Mercado Pago o posible cruce: 2 días (29 y 30/11), 24 ventas, todas de Mercado Pago QR. Diferencia inventada: +$ 2.450,00 el 29 y −$ 1.780,00 el 30.
- **Totales:** se calculan en `maqueta.js` desde esas 430 ventas; todos los estados usan los mismos totales: días listos $ 1.435.114,83 y días frenados $ 432.583,32 (total $ 1.867.698,15). Los importes de cada venta son inventados y deterministas.
- **Otros pendientes:** 8 gastos y 1 movimiento de caja inventados, fuera del lote de días de Fudo; suman 439 propuestas pendientes en la bandeja antes de confirmar y 107 después de confirmar los 22 días listos.
- **Códigos de cuenta verificados contra `supabase/migrations/` de `main`:** Efectivo `1.1.01.01`; Mercado Pago QR y Point a acreditar `1.1.01.06.50`; Mercado Pago disponible `1.1.01.03.50`; PedidosYa a acreditar `1.1.01.06.05`; Getnet a acreditar `1.1.01.06.02` (ejemplo para Tarjeta); Payway `.06.01`, Nave `.06.03`, Mercado Pago Delivery `.06.04`, Rappi `.06.06`, Uber Eats `.06.07`; Banco – cuenta corriente (ejemplo) `1.1.02`. Las opciones **Cuenta corriente de clientes (subcuenta por persona)** y **Consumo interno al costo (Publicidad / CMV)** son las de `apps/web/app/configuracion/medios-pago/formulario.tsx`.
- **Destinos del ejemplo:** Efectivo → `1.1.01.01 · Salón`; Mercado Pago QR → `1.1.01.06.50 · Salón`; PedidosYa → `1.1.01.06.05 · Delivery`; Tarjeta → `1.1.01.06.02 · Salón`; Transferencia → `1.1.02 · Salón`.

## Decisiones y puntos para definir

1. **Un día se confirma entero y genera un asiento resumen**, salvo la venta en revisión: **Confirmar el resto** deja esa venta aparte y confirma las sanas.
2. **Propinas:** el grupo de respuesta única es solo para ventas cobradas por Mercado Pago. Las de tarjeta, delivery, cuenta corriente, anulaciones o medios mezclados quedan aparte, pendientes de revisión. **Las propinas en efectivo no se registran** (decisión de Cristian del 24/12/2026, D1): se informan aparte, no frenan la venta ni el día y no generan asiento. **Esto es una función nueva a programar:** hoy el sistema no permite ignorar las propinas en efectivo sin frenar la venta. No se agrega pantalla de reparto de propinas.
3. **Desvío de Mercado Pago o posible cruce:** es un aviso, no un error. Se compara ventas de Fudo **sin propinas** contra cobros de Mercado Pago; el día queda fuera del lote y se confirma de a uno con sí explícito.
4. **Días fuera de vista:** el estado 8 y el 10 listan los días a la vista y piden un sí explícito con casilla para los días seleccionados que no se ven. La casilla arranca vacía y el botón se habilita recién al marcarla (o si no hay días fuera de vista y hay al menos un día elegido).
5. **Totales antes del sí (B4):** se recalculan con los días elegidos e incluyen ventas netas de anulaciones, total por medio con la cuenta a la que va, total por canal y propinas aparte («no entran en estos asientos»). La maqueta no simula el servidor; el servidor deberá devolver estos mismos números al confirmar.
6. **Cambiar un medio ya asignado:** los asientos confirmados no cambian; las ventas pendientes toman la cuenta nueva y, si una cuenta ya confirmada estaba mal, se corrige con un asiento manual (Debe cuenta correcta / Haber cuenta anterior).
7. **Resto de la bandeja:** gastos y movimientos de caja quedan como hoy, en sus tarjetas, fuera de la agrupación por día y del lote de Fudo.
8. **Botones sin estado propio:** «Elegir cliente», «Revisar venta», «Confirmar el resto», «Ver propuesta» y los enlaces del menú sin pantalla muestran una nota fuera del marco.
9. **Alta de medios:** no se dibuja el alta de un medio nuevo ni cambios de cuentas ya asignadas más allá de **Cambiar** en los medios existentes.
10. **Pendiente del Arquitecto:** elegir días sueltos pide cambiar el comando del lote, que hoy recibe solo el mes.

## Cómo se comprobó

- Se abrieron los diez estados con Chromium headless a 1280 y 375 px, en claro y oscuro, sin desborde horizontal ni errores de consola, y sin `NaN` ni `undefined`.
- Se probaron interacciones: casillas de días y maestra en estado 2 y 8, propagación al estado 8 y al celular, casilla de días fuera de vista vacía con botón deshabilitado, casillas de propinas y respuesta sin premarcar, **Cambiar** medios en 5 y 6 con aviso dinámico de «disponible», y confirmación de desvío con sí explícito.
- `node --check docs/diseno/bandeja-fudo/maqueta.js`, validación de etiquetas HTML y `git diff --check`: sin errores.
- No se ejecutaron pruebas de la app porque el cambio es solo de documentación/maqueta. No se comprobó comportamiento real de backend.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
