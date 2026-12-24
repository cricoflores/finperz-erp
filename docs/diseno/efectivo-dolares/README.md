# Maqueta · Efectivo en dólares (#363, parte 363-B)

- **Para qué:** revisar y aprobar la pantalla de la parte 363-B de #363: carga manual con un renglón en dólares, cotización, moneda visible y avisos.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a cada estado. Cada estado se abre directo con `index.html#N` (1 a 4) y en oscuro con `?tema=oscuro#N`.
- **Qué es:** una maqueta estática. No toca `apps/`, `packages/`, la base, las migraciones ni el CI. Los botones que no tienen estado propio muestran una nota fuera del marco de la app.
- **Fuera de esta maqueta:** el caso del libro que ya tiene pesos en «Efectivo en otras monedas» no se dibuja porque está en consulta. Los datos son inventados (Café Ejemplo, septiembre de 2026).
- **Estilo:** tokens y tipografía de finperz; reusa el marco visual de `docs/diseno/bandeja-fudo/` y las pantallas reales de Movimientos, Plan de cuentas y Libro mayor de `apps/web`. Claro y oscuro, 1280 y 375 px.

## Los cuatro estados

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 1 | **1 · Carga en dólares** | `/movimientos` con la carga manual abierta: fecha 18/09/2026 y motivo inventado. El renglón 1 elige `1.1.01.02 · Efectivo en otras monedas (USD)`, escribe **Debe (USD) 100,00** y muestra la cotización **BNA vendedor billete**, fecha **18/09/2026**, origen **carga manual**, y el equivalente **$ 104.000,00** antes de guardar. El renglón 2 acredita `4.1.01 · Ventas de salón` por $ 104.000,00. Totales Debe = Haber, diferencia $ 0,00. |
| 2 | **2 · Falta de cotización** | La misma carga sin cotización para la fecha: aviso **No hay cotización para el 18/09/2026. Cargá una cotización o elegí otra fecha. Sin cotización no se registra el movimiento.** Explica que no se completa con el número en dólares ni con una cotización de otro día. **Guardar movimiento** está deshabilitado y los totales quedan en «—». |
| 3 | **3 · Moneda visible** | Tres muestras juntas: **Plan de cuentas** con la fila `1.1.01.02 · Efectivo en otras monedas` y la marca **USD** (más el detalle «Tipo y moneda: Activo · USD»); **Libro mayor** con «Tipo y moneda: Activo · USD», Debe del mes USD 100,00, equivalente $ 104.000,00 y el movimiento con su cotización; y **selectores** con la opción `1.1.01.02 · Efectivo en otras monedas (USD)`. Aclara que las subcuentas nacen en USD y que las pantallas que siguen solo en pesos no ofrecen la cuenta y lo dicen. |
| 4 | **4 · Vender o gastar** | Carga manual con un renglón en dólares del lado del Haber y el aviso **Vender o gastar dólares todavía no está guiado**: podés registrar dólares con su cotización cuando entran; venderlos o gastarlos, con su diferencia de cambio, queda para una ficha aparte y no se cargan como si fueran pesos. |

## Datos inventados

- **Empresa y libro:** Café Ejemplo, septiembre de 2026.
- **Cuenta:** `1.1.01.02 · Efectivo en otras monedas`, en USD. Los códigos y nombres de cuentas se verificaron contra `supabase/migrations/` de `main`: `1.1.01.01 · Efectivo en poder (caja)`, `4.1.01 · Ventas de salón`, `5.1.01 · Costo de mercadería vendida` y `5.5.03 · Diferencia de cambio`.
- **Cotización:** BNA vendedor billete del 18/09/2026 a $ 1.040,00, de carga manual. USD 100,00 × $ 1.040,00 = $ 104.000,00. El tipo por defecto (BNA vendedor billete) es la decisión vigente de Cristian; los orígenes y tipos se muestran siempre.
- **Estado 4:** fecha 20/09/2026 y motivo inventados; importes de ejemplo $ 10.400,00 y USD 10,00.

## Decisiones y puntos para revisar

1. **Antes de guardar:** el equivalente en pesos se ve antes de confirmar y el cálculo lo hace el servidor al guardar. El asiento cuadra en pesos y guarda el importe en USD, la cotización usada y su equivalente.
2. **Sin cotización no se registra:** el botón queda deshabilitado y el aviso dice que no se toma el número en dólares como pesos ni se usa una cotización de otro día.
3. **Moneda visible:** se muestra en el Plan de cuentas, en el mayor y en el selector de cuenta. En bandeja, importación de planilla, medios de pago, reglas y salida a una persona la cuenta sigue sin ofrecerse y la pantalla lo dice.
4. **Vender o gastar:** queda para una ficha aparte; acá solo se avisa, no se calcula diferencia de cambio.
5. **Sin caso de libro con pesos:** no se dibuja ningún libro que ya tenga pesos en la cuenta porque está en consulta con Cristian.

## Cómo se comprobó

Se abrieron los cuatro estados con Chromium headless a 1280 y 375 px, en claro y oscuro, sin desborde horizontal ni errores de consola, y sin `NaN` ni `undefined`. Se probó el recorrido por la barra, la apertura directa por hash y el menú en celular. `node --check docs/diseno/efectivo-dolares/maqueta.js`, validación de etiquetas HTML y `git diff --check` sin errores. No se ejecutaron pruebas de la app porque el cambio es solo de documentación/maqueta.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
