# Maqueta · Importar movimientos desde una planilla

- **Para qué:** que Cristian apruebe cómo se suben muchos movimientos juntos y caen en la bandeja, antes de programarlo. No hay código de producto ni cambios en `apps/`, `packages/`, la base, las migraciones ni el CI.
- **Cómo verla:** abrir `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS, las fuentes (`fuentes/`, con su `LEEME.txt`) y el archivo de ejemplo son locales. El botón redondo de arriba cambia claro/oscuro; con la barra **Recorrido** se salta a Inicio o a cualquiera de los cinco estados. En el menú lateral, el destino vive en **IMPORTADORES › Movimientos desde planilla**; la bandeja es **Bandeja**.
- **Estilo:** tokens y tipografía del manual de finperz. Reusa el menú lateral y el marco de `docs/diseno/menu-lateral/` (rail de empresas, selector de empresas y secciones). En celular el menú se esconde detrás de **Menú**, igual que en la app real.

## Los estados

| # | Estado | Qué muestra |
|---|---|---|
| — | **Inicio** | El Inicio de la app con el menú nuevo, como punto de partida. Los números son de ejemplo. |
| 1 | **Antes de subir** | Qué acepta (CSV o Excel `.xlsx`), que la primera fila trae los títulos, los cuatro datos mínimos por movimiento y un ejemplo descargable. Se puede elegir un archivo o probar con el de ejemplo. |
| 2 | **Asociar columnas** | La persona elige qué columna de **su** planilla es la Fecha, el Motivo, el Importe y la Cuenta o medio de pago. No hay títulos fijos: las columnas del ejemplo se llaman Día, Concepto, Monto y Medio. Las que sobran (Aclaración) no se usan. Abajo se ven las primeras filas; unas etiquetas muestran qué columna quedó asociada a cada dato. |
| 3 | **Vista previa** | Las 9 filas leídas, fila por fila (la fila es la de la planilla; los títulos están en la fila 1). 6 están listas y 3 tienen problemas dichos en castellano llano: la fecha «31/11/2026» no existe, falta el importe, y «Caja chica» no es una cuenta del libro. Las filas con problema quedan señaladas (barra, ícono y texto). Todavía no se guardó nada. |
| 4 | **Resultado** | 6 movimientos entraron a la bandeja como pendientes y 3 quedaron afuera con el motivo a la vista. Enlace a la bandeja e "Importar otro archivo". Hasta acá nada tocó el libro diario. |
| 5 | **La bandeja con el lote** | El lote identificado como **Lote importado**, con el nombre del archivo y la fecha de importación, las 6 filas y el botón **Confirmar los 6 movimientos**: se confirma el lote entero de una vez. |

## Datos inventados

- Empresa activa: **Café Ejemplo**. Las cuentas o medios de pago del libro son **Caja**, **Banco Norte** y **Mercado Pago**.
- Archivo de la demostración: `movimientos-cafe-ejemplo-noviembre.csv` (también es el ejemplo descargable). Tiene 9 filas: 6 correctas y 3 con problemas a propósito. Montos, fechas, nombres y el archivo son inventados; nada de Raus ni de clientes.
- La maqueta no lee archivos reales: si se elige otro archivo, solo se muestra su nombre. Los selectores y botones sirven para recorrer los estados; **Confirmar** no registra nada.

## Decisiones de diseño para charlar

- **Nombre y lugar del destino:** IMPORTADORES › «Movimientos desde planilla», junto a «Punto de venta → Fudo» y «Bancos», que también son subir un archivo a mano.
- **Columnas:** se piden cuatro datos (fecha, motivo, importe y cuenta o medio de pago) y no hay títulos fijos: la maqueta asume que la primera fila trae títulos (cualesquiera); si una planilla no los trae, al programar habría que mostrar «Columna A», «Columna B»… Queda para definir en la ficha: qué pasa si la planilla trae Ingreso y Egreso separados, qué formatos de fecha se aceptan y si el Excel puede traer varias hojas. El ejemplo usa el signo menos para lo que salió y sin signo para lo que entró.
- **Filas con problemas:** en la maqueta entran las 6 correctas y las 3 con problemas quedan afuera (**importación parcial**). La alternativa sería no importar nada hasta que todas estén bien. Conviene que Cristian elija.
- **Dónde se corrigen:** en la planilla de la persona. Acá no se corrige adentro, ni hay reglas automáticas, IA ni conciliación. La cuenta o medio de pago se compara contra los que existen en el libro.
- **Bandeja y confirmación en lote:** el lote es una sola tarjeta con su archivo, fecha y filas; se confirma entero con un botón. Queda para definir si hace falta confirmar de a una fila o descartar parte del lote, y cómo siguen los movimientos después de confirmados (la maqueta termina ahí).
- **Ejemplo descargable:** hoy es el mismo archivo de la demostración, que incluye los tres errores para poder enseñar la vista previa. Para la versión final conviene una plantilla limpia aparte.
- **En teléfono:** las tablas se apilan como fichas con el nombre de cada dato arriba, para que se lean a 375 px sin arrastrar de costado.
