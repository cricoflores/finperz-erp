# Maqueta · Inversión en «Mis finanzas» (#358, parte 358-C)

- **Para qué:** revisar y aprobar la pantalla de la parte 358-C de #358: «Inversión: antes → después» con fecha y confirmación del titular, resultado y avisos.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a cada estado. Cada estado se abre directo con `index.html#N` (1 a 4) y en oscuro con `?tema=oscuro#N`.
- **Qué es:** una maqueta estática. No toca `apps/`, `packages/`, la base, las migraciones ni el CI. Los botones que no tienen estado propio muestran una nota fuera del marco de la app.
- **Estilo:** tokens y tipografía de finperz; reusa el marco visual de `docs/diseno/bandeja-fudo/` y la pantalla real `/mis-finanzas` de `apps/web` (cabecera propia sin menú del negocio, pestañas y paneles). Claro y oscuro, 1280 y 375 px.

## Los cuatro estados

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 1 | **1 · Confirmar titular** | «Mis finanzas» de septiembre de 2026 con el panel **Inversión: antes → después**: Inversión en Café Ejemplo **$ 30.000,00 → $ 414.000,00**, fecha del asiento **16/09/2026**, contrapartida Patrimonio inicial y diferencia $ 384.000,00. La casilla de confirmación del titular **arranca vacía** y **Registrar inversión** está deshabilitado hasta marcarla. Aclara que solo lo ve el titular y que si no confirma no cambia nada. Al marcarla y confirmar se pasa al estado 2. |
| 2 | **2 · Resultado** | Aviso **Se registró la inversión** con antes → después y fecha 16/09/2026. Muestra cómo queda el patrimonio: Efectivo $ 90.000,00 + Banco $ 200.000,00 + Inversión $ 414.000,00 = **$ 704.000,00**, igual que Patrimonio inicial $ 684.000,00 + Ganancias $ 20.000,00. Recuerda que confirmar dos veces registra un solo asiento. |
| 3 | **3 · Avisos** | Dos tarjetas: **El capital del negocio queda negativo** (aviso que no frena: el capital pasa de −$ 70.000,00 a −$ 35.000,00 y en Mis finanzas no hay asiento espejo porque la inversión no cambia) y **No se pudo ajustar la inversión** por fecha (el 20/09/2026 la cuenta quedaría en −$ 7.000,00, peor que antes −$ 5.000,00; no se guarda nada). |
| 4 | **4 · Diferencia sin corrección** | Muestra la diferencia para revisar: Inversión $ 30.000,00 → $ 414.000,00 con fecha 16/09/2026; la app muestra $ 389.000,00 contra una apertura vigente de $ 384.000,00 porque hay $ 5.000,00 cargados a mano en Capital. El aviso **Esta diferencia no se corrige sola** explica que la decisión es del titular y que no hay botón de corregir ni importe propuesto. |

## Datos inventados

- **Titular:** Café Ejemplo, libro personal de septiembre de 2026. Ingresos del mes $ 150.000,00 y gastos $ 82.000,00, inventados para el encabezado de Mis finanzas.
- **Cuentas:** Inversión en Café Ejemplo; Efectivo $ 90.000,00; Banco $ 200.000,00; Patrimonio inicial $ 684.000,00; Ganancias $ 20.000,00. Todos los importes son inventados y coinciden con los ejemplos de los criterios de #358.
- **Confirmación:** inversión $ 30.000,00 → $ 414.000,00 con fecha 16/09/2026.
- **Avisos:** capital de −$ 70.000,00 a −$ 35.000,00 con stock de $ 35.000,00; rechazo del 20/09/2026 con −$ 5.000,00 antes y −$ 7.000,00 después; diferencia de $ 389.000,00 contra apertura de $ 384.000,00 con $ 5.000,00 cargados a mano en Capital.

## Decisiones y puntos para revisar

1. **Sin nada premarcado:** la casilla de confirmación del titular arranca vacía y el botón está deshabilitado hasta marcarla. Si no confirma, no cambia nada; confirmar dos veces registra un solo asiento.
2. **Solo el titular:** el panel y los importes los ve y confirma únicamente el titular; otro dueño del negocio, contador, IA o asistente no los ve.
3. **Antes de escribir:** se muestra la cuenta, el antes → después y la fecha del asiento antes de registrar nada.
4. **Capital negativo:** es un aviso que no frena cuando el cambio mejora o deja igual un saldo negativo anterior; no hay asiento espejo si la inversión no cambia.
5. **Rechazo por fecha:** solo se rechaza si alguna fecha queda bajo cero y peor que antes; el mensaje nombra la fecha que traba.
6. **Diferencia que no se corrige sola:** se informa con su detalle y sin botón de corregir; la app no propone un importe.

## Cómo se comprobó

Se abrieron los cuatro estados con Chromium headless a 1280 y 375 px, en claro y oscuro, sin desborde horizontal ni errores de consola, y sin `NaN` ni `undefined`. Se probó que la casilla arranca vacía y el botón deshabilitado, que al marcarla se habilita y que al confirmar lleva al resultado. `node --check docs/diseno/inversion-mis-finanzas/maqueta.js`, validación de etiquetas HTML y `git diff --check` sin errores. No se ejecutaron pruebas de la app porque el cambio es solo de documentación/maqueta.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
