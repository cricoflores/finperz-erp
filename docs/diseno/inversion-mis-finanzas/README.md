# Maqueta · Inversión en «Mis finanzas» (#358, parte 358-C)

- **Para qué:** revisar y aprobar la pantalla de la parte 358-C de #358: «Inversión: antes → después» con fecha y confirmación del titular, resultado y avisos.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a cada estado. Cada estado se abre directo con `index.html#N` (1 a 4) y en oscuro con `?tema=oscuro#N`.
- **Qué es:** una maqueta estática. No toca `apps/`, `packages/`, la base, las migraciones ni el CI. Los botones que no tienen estado propio muestran una nota fuera del marco de la app.
- **Cómo leerla:** arriba de la pantalla dibujada hay una franja rotulada **Nota de la maqueta**, fuera del marco de la app. Ahí van las aclaraciones. Adentro quedan los títulos, etiquetas y textos de la app real (o los textos propuestos para la pantalla nueva).
- **Estilo:** tokens y tipografía de finperz; reusa el marco visual de `docs/diseno/bandeja-fudo/` y la pantalla real `/mis-finanzas` de `apps/web` (cabecera propia sin menú del negocio, pestañas y paneles). Claro y oscuro, 1280 y 390 px.

## Los cuatro estados

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 1 | **1 · Confirmar titular** | «Mis finanzas» de septiembre de 2026 con el panel **Inversión: antes → después**: Inversión en Café Ejemplo **$ 30.000,00 → $ 414.000,00**, fecha del asiento **16/09/2026**, contrapartida Patrimonio inicial y diferencia $ 384.000,00. La ayuda dice: **Falta registrar en tu inversión la apertura del negocio: $ 384.000,00.** La casilla de confirmación del titular **arranca vacía** y **Registrar inversión** está deshabilitado hasta marcarla. Las aclaraciones (solo la ve el titular, si no confirma no cambia nada, confirmar dos veces no duplica) están en la **Nota de la maqueta**. Al marcarla y confirmar se pasa al estado 2. |
| 2 | **2 · Resultado** | Aviso **Se registró la inversión** con antes → después y fecha 16/09/2026. Muestra cómo queda el patrimonio: Efectivo $ 90.000,00 + Banco $ 200.000,00 + Inversión en Café Ejemplo $ 414.000,00 = **$ 704.000,00**, igual que Patrimonio inicial $ 684.000,00 + **Ganancias de negocios** $ 20.000,00. La nota recuerda que confirmar dos veces registra un solo asiento y que efectivo y banco personales no cambiaron. |
| 3 | **3 · Avisos** | Dos paneles: **El capital del negocio queda negativo** (aviso que no frena: el capital pasa de −$ 70.000,00 a −$ 35.000,00 y en Mis finanzas no se registra nada porque la inversión no cambia) y **No se pudo ajustar la inversión** por fecha (el 20/09/2026 la cuenta quedaría en −$ 7.000,00, peor que antes −$ 5.000,00; no se guarda nada). Las reglas de cuándo frena y cuándo no están en la nota, en lenguaje llano. |
| 4 | **4 · Diferencia sin corrección** | Título **Hay una diferencia en tu inversión**. En Mis finanzas **$ 30.000,00**; según el libro del negocio **$ 419.000,00**; diferencia **$ 389.000,00**; detalle **apertura $ 384.000,00 + aportes $ 40.000,00 − devoluciones $ 10.000,00 + cargado a mano en Capital $ 5.000,00 = $ 419.000,00**. El aviso dice **No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos.** Sin «antes → después», sin flecha, sin fecha de asiento y sin botón de corregir: solo **Volver sin cambios**. |

## Datos inventados

- **Titular:** Café Ejemplo, libro personal de septiembre de 2026. Ingresos del mes $ 150.000,00 y gastos $ 82.000,00, inventados para el encabezado de Mis finanzas.
- **Cuentas:** Inversión en Café Ejemplo; Efectivo $ 90.000,00; Banco $ 200.000,00; Patrimonio inicial $ 684.000,00; Ganancias de negocios $ 20.000,00. Todos los importes son inventados y coinciden con los ejemplos de los criterios de #358.
- **Confirmación:** inversión $ 30.000,00 → $ 414.000,00 con fecha 16/09/2026.
- **Avisos:** capital de −$ 70.000,00 a −$ 35.000,00 con stock de $ 35.000,00; rechazo del 20/09/2026 con −$ 5.000,00 antes y −$ 7.000,00 después.
- **Diferencia del estado 4:** en Mis finanzas $ 30.000,00 contra $ 419.000,00 del libro del negocio; apertura $ 384.000,00, aportes $ 40.000,00, devoluciones $ 10.000,00 y $ 5.000,00 cargados a mano en Capital. La diferencia es $ 389.000,00.

## Decisiones y puntos para revisar

1. **Sin nada premarcado:** la casilla de confirmación del titular arranca vacía y el botón está deshabilitado hasta marcarla. Si no confirma, no cambia nada; confirmar dos veces registra un solo asiento.
2. **Solo el titular:** el panel y los importes los ve y confirma únicamente el titular; otro dueño del negocio, contador, IA o asistente no los ve.
3. **Antes de escribir:** se muestra la cuenta, el antes → después y la fecha del asiento antes de registrar nada.
4. **Capital negativo:** es un aviso que no frena cuando el cambio mejora o deja igual un saldo negativo anterior; si la inversión no cambia, no se registra nada en Mis finanzas.
5. **Rechazo por fecha:** solo se rechaza si alguna fecha queda bajo cero y peor que antes; el mensaje nombra la fecha que traba.
6. **Diferencia que no se corrige sola:** se informa con su detalle por dónde viene la diferencia y sin botón de corregir; la app no propone un importe.

## Cómo se comprobó

Se abrieron los cuatro estados con Chromium headless a 1280 y 390 px, en claro y oscuro, y se revisaron las capturas. También se midió desborde horizontal a 320 px, sin errores de consola, sin `NaN` ni `undefined`. Se probó que la casilla arranca vacía y el botón deshabilitado, que al marcarla se habilita y que al confirmar lleva al resultado. `node --check docs/diseno/inversion-mis-finanzas/maqueta.js`, validación de etiquetas HTML y `git diff --check` sin errores. No se ejecutaron pruebas de la app porque el cambio es solo de documentación/maqueta; no se probó en Firefox, Safari ni dispositivo real.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
