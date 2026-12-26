# Maqueta · Aviso de devolución limitada (#401, parte B)

Es solo una maqueta estática para aprobar antes de programar: no toca `apps/`, `packages/`, la base, las migraciones ni los permisos. Todos los datos son inventados (Café Ejemplo, septiembre de 2026).

## Cómo verla

Abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes de `fuentes/` son locales. Los botones de **Recorrido** llevan a cada estado (`data-ir="1"` a `"3"`); también se puede abrir directo con el hash (`index.html#2`) y en oscuro con `?tema=oscuro#2`.

## Estados

| # | Botón | Qué muestra |
|---|---|---|
| 1 | **1 · Sin devolución** | Confirmación de un retiro en **Para confirmar**, dentro de Mis finanzas. El aviso dice: «Te quedan puestos $ 40.000,00. Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.» y aclara que las ganancias van por su camino y esto no las impide. El campo de devolución queda en $ 0,00 y el retiro se puede confirmar como ganancia. |
| 2 | **2 · Devolución limitada** | Confirmación de un retiro de $ 50.000,00: $ 20.000,00 como ganancia y $ 30.000,00 como devolución. El aviso dice: «Te quedan puestos $ 100.000,00. Hoy podés pedir hasta $ 30.000,00 porque el negocio arrancó debiendo más de lo que tenía.» y recuerda que las ganancias no se frenan. Bajo el campo de devolución se muestra el máximo disponible. |
| 3 | **3 · Sin aviso (normal)** | Caso normal: el negocio no arrancó en negativo o lo disponible alcanza. La confirmación del retiro de $ 20.000,00 ($ 5.000,00 de ganancia y $ 15.000,00 de devolución) no muestra ningún aviso. |

## Datos inventados

- **Negocio:** Café Ejemplo. **Titular:** datos personales inventados.
- **Estado 1:** el negocio arrancó debiendo más de lo que tenía; quedan puestos $ 40.000,00 y no hay nada disponible para devolver. Retiro de $ 10.000,00 como ganancia.
- **Estado 2:** apertura negativa; quedan puestos $ 100.000,00 y hoy se puede devolver hasta $ 30.000,00. Retiro de $ 50.000,00: $ 20.000,00 de ganancia y $ 30.000,00 de devolución.
- **Estado 3:** caso normal sin apertura negativa. Retiro de $ 20.000,00: $ 5.000,00 de ganancia y $ 15.000,00 de devolución.
- Los importes de las ganancias son inventados y solo ilustran el reparto en la confirmación.

## Cómo se comprobó

Abierta en Chromium a 1280 y 390 px, en claro y oscuro: los 3 estados sin desborde horizontal, sin errores de consola ni ids repetidos; foco visible con teclado. Se verificaron los textos exactos de los avisos (con «Te quedan puestos»), que el estado normal no muestra aviso y que los campos de ganancia y devolución se ven completos en 390 px. `node --check docs/diseno/devolucion-limitada/maqueta.js` y `git diff --check` sin errores. No se ejecutaron pruebas de la app porque el cambio es solo documentación/maqueta; no se probó en Firefox, Safari ni dispositivo real.

## Dudas de criterio

- **Ubicación:** la maqueta pone el aviso en la confirmación del retiro, dentro de **Para confirmar**, que es el único lugar de `vista-mis-finanzas.tsx` donde hoy se confirma un `retiro_espejo`. Confirmar si también debe verse al cargar un retiro desde otra pantalla o antes de armar la propuesta.
- **Devolución bloqueada:** en el estado 1 el campo de devolución queda en $ 0,00 y el botón Confirmar sigue habilitado para el retiro como ganancia. Confirmar si en la app conviene dejar el campo editable (y que el servidor rechace con el texto) o deshabilitarlo cuando no hay nada disponible.
- **Ayuda del máximo:** en el estado 2 se agregó debajo del campo «Hoy el máximo disponible para devolver es $ 30.000,00.». Si se prefiere mostrar solo el aviso, se quita.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas aprobadas: Geist Variable, Geist Mono Variable y Archivo 800 (SIL OFL 1.1; ver `fuentes/LEEME.txt`).
