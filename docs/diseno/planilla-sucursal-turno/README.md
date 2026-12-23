# Maqueta · Sucursal, turno y compra común en la planilla y su lote

Ficha **6b** de [#238](https://github.com/cricoflores/finperz-erp/issues/238): elegir sucursal, turno y compra común al importar una planilla y en el lote de la Bandeja. Es solo una maqueta estática: no toca `apps/`, `packages/`, la base, las migraciones ni el CI.

**Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`) son locales. Arriba está el recorrido con los estados; el botón redondo del encabezado cambia claro/oscuro. Para abrir directo un estado en oscuro: `index.html?tema=oscuro#lote`. El menú es el de `main`, con **IMPORTADORES › Movimientos desde planilla** y **Bandeja** activos según el estado. La maqueta no lee archivos ni guarda nada.

## Los estados

| # | Enlace | Qué muestra |
|---|---|---|
| 1 | `#mapeo` | Paso 2 «Asociar columnas» con los cuatro datos obligatorios y, separadas en su bloque, las cuatro columnas opcionales «Sucursal», «Turno», «¿Es compra común?» y «Por qué es común», cada una con «(opcional)» y su ayuda debajo. Abajo, las primeras filas del archivo (5 de las 7, incluida «Cobro de catering» en Centro y Mañana) con lo que mapea cada columna. La columna repetida (incluidas las opcionales) se marca al instante. |
| 2 | `#vista-previa` | Paso 3 con las 7 filas de T1: «4 listas · 3 con problemas». Las listas muestran sucursal, turno y la compra común con su motivo, e incluyen «Pan para el salón» en Norte y Mañana y «Cobro de catering» en Centro y Mañana; los problemas dicen «Línea N («concepto»): …» con el texto de la base: sucursal «Sur» inexistente, compra común con sucursal y marca común «tal vez». Vacío o «Total» se ve «Total». El botón importa las 4 filas listas. |
| 3 | `#ya-importada` | Segundo intento: una fila ya cargada muestra «—» en sucursal, turno y compra común, con la frase corta que aclara que no se cambia y dónde cambiarla (Bandeja o Libro diario › «Cambiar»). Las filas corregidas quedan listas. |
| 4 | `#lote` | Bandeja con la tabla del lote: 4 movimientos (alquiler, compra de café en grano ya marcada «Común a todos los locales» con su motivo, pan para el salón en Norte y Mañana sin cuenta contable y cobro de catering en Centro y Mañana). Cada fila tiene sus selectores de **Sucursal** y **Turno** en un segundo renglón de la misma fila; se ven los textos según la cuenta: «Sin asignar», «Total (común a todas)», «Total», «Sin turno», «Total (todos los turnos)». La fila sin cuenta contable muestra «Total» / «Total (todos los turnos)» y el botón cuenta solo las que tienen cuenta. |
| 5 | `#lote-comun` | La compra de café, que venía común desde la planilla, se cambia a la sucursal Centro: desaparece el motivo y la fila avisa «Al confirmar se quita la marca de compra común y su motivo.». La compra marcada como común con su motivo se ve en `#lote`. |
| 6 | `#lote-error` | Al confirmar sin motivo: error arriba con `role="alert"` —«No se confirmó nada. Corregí y volvé a confirmar.» y «Línea 3 («Compra de café en grano»): Falta escribir por qué la compra es común a todos los locales.»— y el mismo error en la fila con el control en `aria-invalid`. Al confirmar desde la maqueta, el foco va al motivo. |
| 7 | `#lote-otra-cuenta` | La fila del alquiler tiene una cuenta que no es de ingreso ni gasto (2.1.01.01 Cuentas a pagar): Sucursal y Turno quedan deshabilitados y la fila avisa «Sucursal, turno y compra común solo van en cuentas de ingreso o gasto: al confirmar se quitan.». |
| 8 | `#un-local` | Empresa con un solo local y sin turnos: la Bandeja queda como hoy, sin columnas ni selectores de sucursal, turno o compra común; el botón y los textos son los de siempre. |
| extra | `#un-local-mapeo` | Complemento del anterior: el paso 2 sin bloque de columnas opcionales, solo con los cuatro datos obligatorios. |

## Datos inventados

Empresa **Café Ejemplo**. Sucursales activas **Centro** y **Norte**; **Sur** figura desactivada en la vista previa. Turnos activos **Mañana** y **Tarde**. Cuentas contables de ejemplo: **4.1.01 Ventas**, **5.1.01 Mercaderías**, **5.3.01 Alquileres**, **5.9.01 Otros gastos** y **2.1.01.01 Cuentas a pagar**. Medios: Caja, Banco Norte y Mercado Pago. Todos los nombres, importes y movimientos son inventados; no hay datos reales ni rutas del servidor.

## Textos y decisiones para revisar

- **Fila ya importada (criterio 4):** se muestran «—» en sucursal, turno y compra común, y la frase se acortó para que entre en dos renglones: «Ya estaba cargada: queda como está, sin la sucursal, el turno ni la marca de este archivo. Cambialos en la Bandeja (si sigue pendiente) o en el Libro diario («Cambiar»).» Alternativa no recomendada: mostrar el valor del archivo tachado.
- **Cuenta que no es de ingreso ni gasto (criterio 7):** se deshabilitan los controles y se avisa que al confirmar se quitan; los campos viajan vacíos. Alternativa: bloquear el botón de confirmar con ese mismo aviso.
- **Un solo local (criterio 2):** se ocultan las cuatro columnas opcionales en el mapeo y no hay selectores nuevos en el lote. Si una fila guardada trae un valor, se muestra como texto, sin selector (no hay caso en la muestra).
- **Lote a 1280 px:** Sucursal y Turno van en un segundo renglón de la misma fila para no apretar la tabla. A 375 px cada movimiento es una tarjeta apilada, sin desplazamiento horizontal.
- **Mapeo (criterio 1):** claves `sucursal`, `turno`, `comun` y `motivo_comun`, sin alias. Las opcionales no son obligatorias; la columna repetida se controla sobre las ocho. La ayuda va solo debajo de cada campo, sin párrafos repetidos por grupo.
- **No dibujado en esta maqueta:** el paso Resultado con la frase «La sucursal, el turno y la marca de esas filas no se tocaron.» cuando corresponda; las repetidas dentro del archivo; el mensaje de la base con más de 20 nombres y «(y N más)»; el modo solo lectura sin selectores; el cambio de empresa que limpia la selección; y la confirmación real contra la base. La IA no tiene camino en estas pantallas: importar sigue reservado a personas. El botón «Confirmar» de la maqueta solo valida el motivo faltante y avisa que no registra nada.

## Capturas

En `capturas/` están los 8 estados a 1280 px en claro, más `#vista-previa`, `#lote` y `#lote-comun` a 375 px (claro y oscuro) y a 1280 px en oscuro. Se suman `#un-local-mapeo` a 1280 y 375 px en claro. Las fuentes son de licencia OFL 1.1 (ver `fuentes/LEEME.txt`).
