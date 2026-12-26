# Maqueta · Cargar la condición anterior (#395, parte B)

Es solo una maqueta estática para aprobar antes de programar: no toca `apps/`, `packages/`, la base, las migraciones ni los permisos. Todos los datos son inventados (Café Ejemplo, Panadería Ejemplo, Almacén Ejemplo y el CUIT 20-00000000-5).

## Cómo verla

Abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes de `fuentes/` son locales. Los botones de **Recorrido** llevan a cada estado (`data-ir="1"` a `"7"`); también se puede abrir directo con el hash (`index.html#4`) y en oscuro con `?tema=oscuro#2`.

## Estados

| # | Botón | Qué muestra |
|---|---|---|
| 1 | **1 · Sin cubrir** | Paso 2 de Inicio del libro con la nueva fecha **01/09/2026**. La condición registrada es **Monotributo (categoría D)** desde el 10/09/2026 y la historia todavía no cubre el 01/09/2026. Se ve la casilla actual «Confirmo que mi condición fiscal ya era la misma el 01/09/2026.» y el botón **Cargar la condición anterior**; el enlace abre el formulario en la misma página. **Seguir: vista previa** arranca deshabilitado hasta tildar la casilla. |
| 2 | **2 · Formulario** | El formulario se abre en la misma página, sin modal ni otra dirección. Pide **Condición**, **Categoría** (obligatoria si es Monotributo) y **Fecha desde**; **Hasta: 09/09/2026** se muestra fijo, no se elige. Avisa que la condición vale también para **Panadería Ejemplo y Almacén Ejemplo** (mismos CUIT) y que no cambia lo que ya tienen cargado. Los saldos que se escribieron antes siguen a la vista. |
| 3 | **3 · Resumen** | Resumen antes de guardar: condición, categoría, desde, hasta y a qué negocios del CUIT alcanza. Pide tildar la confirmación para habilitar **Guardar condición anterior** y avisa que después no se puede corregir ni borrar. |
| 4 | **4 · Guardado** | La historia fiscal ya cubre el 01/09/2026: **Monotributo · Categoría B del 01/03/2026 al 09/09/2026** y **Monotributo · Categoría D desde el 10/09/2026**. No hay casilla ni confirmación: se puede seguir a la vista previa. Los saldos escritos antes de abrir el formulario se conservan. Si se elige Exento, la historia muestra Exento y el aviso de stock cambia a «El stock al 01/09/2026 pasa a valuarse sin IVA. Revisá el total: no se cambia solo.». |
| 5 | **5 · No cubre el día** | Fecha anterior válida que igual no cubre el 01/09/2026 (por ejemplo desde el 05/09/2026): «Se guardó, pero tu historia todavía no cubre el 01/09/2026. Cargá la condición anterior al 05/09/2026.». Sin casilla, **Seguir: vista previa** deshabilitado y el botón **Cargar la condición anterior**. |
| 6 | **6 · Error de fecha** | El formulario con fecha desde **10/09/2026** (no anterior al inicio de la condición vigente) marca el campo y muestra el error de fecha. No deja pasar al resumen. |
| 7 | **7 · Responsable Inscripto** | El formulario con **Responsable Inscripto** seleccionado muestra el mensaje: «No se puede adelantar el inicio: en alguno de los días que sumás eras Responsable Inscripto y el sistema todavía no lleva el IVA.», la indicación «Si eras Responsable Inscripto en esos días, elegí una fecha de inicio desde el 10/09/2026» y el botón **Volver a la fecha**. No guarda y no muestra el aviso de otros negocios. |

## Datos inventados

- **Inicio nuevo:** 01/09/2026. **Condición vigente:** Monotributo categoría D desde el 10/09/2026.
- **Condición anterior de ejemplo:** Monotributo categoría B desde el 01/03/2026 hasta el 09/09/2026.
- **Mismo CUIT 20-00000000-5:** Café Ejemplo (negocio actual), Panadería Ejemplo y Almacén Ejemplo.
- **Saldos ya cargados:** Caja $ 35.000,00 · Banco $ 260.000,00 · Proveedores $ 60.000,00 · Tarjetas $ 0,00. Se pueden editar y se conservan al abrir, guardar o cancelar la condición.

## Cómo se comprobó

Abierta en Chromium a 1280 y 390 px, en claro y oscuro: los 7 estados sin desborde horizontal, sin errores de consola ni ids repetidos; foco visible con teclado. Se probaron el enlace desde el estado 1, la categoría obligatoria y oculta al cambiar de condición, el resumen con confirmación, la conservación de un saldo editado al llegar al estado 4, el resultado con fecha 05/09 que lleva al estado 5, el resultado con Exento y su frase de stock, el error de fecha y el bloqueo de Responsable Inscripto. `node --check docs/diseno/condicion-anterior/maqueta.js` y `git diff --check` sin errores. No se ejecutaron pruebas de la app porque el cambio es solo documentación/maqueta; no se probó en Firefox, Safari ni dispositivo real.

## Criterios aplicados

- El ejemplo de los estados 2 a 4 usa un cambio de categoría (Monotributo B → Monotributo D) para mostrar la categoría obligatoria sin usar Responsable Inscripto, que está bloqueado.
- El estado 5 cubre el caso de una fecha anterior válida que todavía no alcanza a cubrir el día nuevo; la fecha 05/09/2026 lleva a ese estado.
- El aviso de stock sale de lo elegido: con Monotributo se mantiene con IVA; con Exento pasa a «El stock al 01/09/2026 pasa a valuarse sin IVA. Revisá el total: no se cambia solo.» (sin estado aparte).

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas aprobadas: Geist Variable, Geist Mono Variable y Archivo 800 (SIL OFL 1.1; ver `fuentes/LEEME.txt`).
