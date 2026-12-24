# Maqueta · Versión en la app y ajustes chicos (#327)

Es una maqueta estática para aprobar antes de programar: no toca `apps/`, `packages/`, la base ni las migraciones. Todos los datos son inventados (Café Ejemplo, noviembre de 2026).

## Cómo verla

Abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS, `datos.js` y las fuentes de `fuentes/` son locales. Los botones de **Estados** llevan a cada vista (`data-ir="1"` a `"5"`); también se puede abrir directo con el hash (`index.html#5`) y en oscuro con `?tema=oscuro#2`. El botón redondo de tema cambia claro/oscuro.

## Estados

| # | Botón | Qué muestra |
|---|---|---|
| 1 | **1 · Inicio** | El Inicio real de hoy con Café Ejemplo sin ventas de Fudo cargadas, el menú lateral actual y **«Versión 0.0.5»** discreto al pie del menú, después de Configuración. |
| 2 | **2 · Qué cambió** | El panel **«Qué cambió»** abierto al tocar la versión: las últimas cuatro versiones en palabras simples, sin números de ficha ni PR. Se cierra con la X, con **Cerrar**, con Escape o tocando afuera; el foco vuelve a la versión. |
| 3 | **3 · Celular 375** | Lo mismo en un marco de 375 px con el menú abierto: la versión queda al pie del menú y abre el panel en ancho de celular. También probado con la ventana en 375 px. |
| 4 | **4 · Mis finanzas** | La ubicación propuesta en computadora y en celular: la misma cabecera, con la nota debajo y el marco de celular incluido. |
| 5 | **5 · Plan de cuentas** | Plan de cuentas a 1280 px con el botón de la cabecera alineado y la pista corta de las cuentas que restan. |

## Decisión de ubicación: «Mis finanzas»

**Una sola ubicación: la cabecera de la app, al lado de «Salir» y del cambio de tema.** Queda en el flujo normal de la página, visible sin abrir el menú y sin flotar sobre el contenido, tanto en computadora como a 375 px. Es un espacio personal, no una pantalla del negocio, por eso no va dentro del menú del libro. Se mantiene oculta en ingreso, segundo factor y la propia pantalla de Mis finanzas, igual que hoy. En el celular los controles de la cabecera se compactan para entrar en una fila con botones de 44 px de alto; si a 320 px no entran, pasan juntos a una segunda fila.

## Plan de cuentas

- **Cabecera:** la propuesta pasa la cabecera a dos columnas (título y bajada a la izquierda; botón **Nueva cuenta por tipo** a la derecha, alineado con el título) para que a 1280 px no caiga abajo. A menos de 640 px el botón ocupa todo el ancho.
- **Cuentas que restan:** debajo de «Mostrando 86 de 91 cuentas.» aparece la pista **«Quedan 5 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.»** Al marcar «Ver desactivadas» entran las cinco cuentas de IVA y la pista desaparece. La búsqueda, el filtro y plegar rubros funcionan en la maqueta.

## Datos, alcance y revisión

- **Datos inventados:** negocio Café Ejemplo y mes noviembre de 2026. Los códigos y nombres del plan base son los del ejemplo del repo; las dos cuentas propias (`4.1.50 Talleres y cursos` y `5.3.50 Alquiler de depósito`) son inventadas.
- **Qué no hace:** no navega a pantallas reales ni cambia datos; los botones de la app muestran una nota de que abren la pantalla de siempre. No incluye diálogos de detalle/alta del Plan de cuentas ni la importación real. No se programó ninguna pantalla de producto.
- **Revisada en Chromium** a 1280, 375 y 320 px, en claro y oscuro, todos los estados, con teclado (abrir y cerrar «Qué cambió» con Enter y Escape) y sin desborde horizontal. No se probó en Firefox, Safari ni dispositivo real.
- **Fuentes:** las mismas locales de las maquetas anteriores (Geist Variable, Geist Mono Variable y Archivo 800; licencia SIL OFL 1.1, ver `fuentes/LEEME.txt`).
