# Maqueta · Descartar un cierre preparado (#364)

- **Para qué:** revisar y aprobar el botón, la confirmación, el resultado y el aviso de la ficha #364 antes de programar.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a cada estado. Cada estado se abre directo con `index.html#N` (1 a 4) y en oscuro con `?tema=oscuro#N`.
- **Qué es:** una maqueta estática. No toca `apps/`, `packages/`, la base, las migraciones ni el CI. Los botones que no tienen estado propio muestran una nota fuera del marco de la app.
- **Estilo:** tokens y tipografía de finperz; reusa el marco visual de `docs/diseno/bandeja-fudo/` y la pantalla real `/cierre` de `apps/web`. Claro y oscuro, 1280 y 375 px.

## Los cuatro estados

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 1 | **1 · Dueño en /cierre** | `/cierre` de septiembre de 2026 en estado **Listo para aprobar**. El dueño ve **Descartar cierre preparado** en el bloque oscuro, junto a la aclaración de que solo lo ve la persona dueña y no pide código del autenticador. Abajo sigue la tarjeta de aprobación con el código y los cuatro controles completos. |
| 2 | **2 · Con bloqueo anterior** | Dos casos en paralelo: con **agosto pendiente** y con **falta el stock inicial**. En los dos la aprobación está oculta, pero **Descartar cierre preparado** sigue visible para el dueño. Aclara que para quien no es dueño el botón no aparece y que descartar no levanta otros bloqueos. |
| 3 | **3 · Confirmación** | Diálogo de confirmación sobre `/cierre`: **¿Descartar el cierre preparado de septiembre?** Aclara que **no se toca ningún movimiento**, que el mes sigue abierto y queda como nunca preparado, que se registra quién lo descartó y cuándo, y que no pide código del autenticador. **Cancelar** vuelve al estado 1; **Descartar cierre preparado** lleva al resultado. |
| 4 | **4 · Resultado** | Aviso de que se descartó el cierre de septiembre: el mes sigue abierto y no se tocó ningún movimiento. Muestra que quedan **octubre** y **noviembre de 2026** preparados, que el inicio sigue trabado hasta descartarlos o cerrarlos y que se descarta de a un mes. Incluye el aviso **«Este pedido de cierre ya no existe. Volvé a prepararlo.»** cuando alguien intenta aprobar un pedido descartado. |

## Datos inventados

- **Empresa y libro:** Café Ejemplo, libro del negocio con inicio el 16/09/2026.
- **Meses:** septiembre de 2026 preparado y listo para cerrar; octubre y noviembre de 2026 también preparados para el estado 4; agosto de 2026 pendiente en el caso 1 del estado 2.
- **Control pendiente del estado 2:** falta el stock inicial del negocio.
- **Controles del estado 1:** caja contra Fudo, ventas contra Fudo sin propinas, bandeja vacía y arqueos con motivo, los cuatro completos. No hay importes ni nombres reales.

## Decisiones y puntos para revisar

1. **Solo el dueño:** el botón aparece únicamente si el mes está listo para cerrar y quien mira es la persona dueña. Contador con permiso de aprobar, IA, MCP y procesos no lo ven ni pueden descartar.
2. **También con bloqueo anterior:** el botón se muestra con un mes anterior pendiente o con stock faltante, aunque la aprobación esté oculta.
3. **Sin segundo factor:** descartar no pide código del autenticador; sí pide confirmación explícita y registra quién y cuándo.
4. **Sin tocar movimientos:** la confirmación y el resultado dicen que no se toca ningún movimiento y que el mes sigue abierto. El resultado no promete que el inicio ya se pueda adelantar si quedan otros meses preparados o hay otro bloqueo.
5. **Pedido vencido:** el aviso «Este pedido de cierre ya no existe. Volvé a prepararlo.» se muestra al intentar aprobar un pedido descartado, sin aprobar el pedido nuevo.

## Cómo se comprobó

Se abrieron los cuatro estados con Chromium headless a 1280 y 375 px, en claro y oscuro, sin desborde horizontal ni errores de consola, y sin `NaN` ni `undefined`. Se probó el recorrido 1 → 3 → 4, cancelar de 3 a 1, el menú en celular y la apertura directa por hash. `node --check docs/diseno/descartar-cierre/maqueta.js`, validación de etiquetas HTML y `git diff --check` sin errores. No se ejecutaron pruebas de la app porque el cambio es solo de documentación/maqueta.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
