# Maqueta · Importar Fudo por pasos

- **Para qué:** que Cristian apruebe cómo se suben las exportaciones de Fudo en tres pasos (Ventas, Gastos y Movimientos de caja) y cómo se ve cada aviso, antes de programarlo. Es solo una maqueta estática: no toca `apps/`, `packages/`, la base, las migraciones ni el CI.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a Inicio, a cada estado y a la Bandeja. También se puede abrir directo un estado con el hash (`index.html#12`) y en oscuro con `?tema=oscuro#12`.
- **Menú:** usa el de `apps/web/app/menu-catalogo.ts` de `main`, con los dos cambios pedidos por Cristian en #305: **Plan de cuentas** va en Configuración en el lugar que ocupaba **Nueva cuenta**, y **Nueva cuenta** no aparece. No dibuja la tirita vertical de empresas, que la app real ya quitó. «Puntos de venta → Fudo» queda abierto para que se vea el destino; el resto de los grupos arranca plegado y lo «Próximo» no navega. En celular el menú queda detrás de **Menú**, igual que en la app.
- **Estilo:** tokens y tipografía del manual de finperz. Reusa el marco y el menú de `docs/diseno/importar-movimientos/` y el paso a paso de `apps/web/app/importar/planilla/formulario.tsx`. El **Inicio** dibuja el inicio modular real (`apps/web/app/inicio/vista-inicio.tsx`) en su estado sin ventas cargadas, con el botón **Importar ventas de Fudo** y el bloque de cierre.
- **Textos:** las pantallas de subida llevan solo título, barra de pasos, una frase, la zona para el archivo, las hojas cortas y los botones. El resultado de cada paso muestra solo lo que devuelve `importarFudo`: propuestas creadas, propinas detectadas, avisos de días rechazados y de archivo repetido; los gastos «A pagar», solo si aparecen. «Nada se anota en el libro diario hasta confirmarlo en la bandeja» aparece una vez por pantalla. El avance no se guarda: si salís, lo importado queda en la bandeja y el recorrido empieza de nuevo.

## Los estados

### Recorrido principal

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| — | **Inicio** | El Inicio real de Café Ejemplo sin ventas de Fudo cargadas: mes, **Personalizar inicio**, **Todavía no hay ventas de Fudo cargadas para noviembre 2026.**, botón **Importar ventas de Fudo** y el bloque del cierre. |
| 1 | **1 · Ventas** | Paso 1 antes de subir: título **Paso 1 · Ventas**, barra de tres pasos, zona para elegir el archivo, hojas **Ventas**, **Pagos** y **Propinas** (opcional), **Importar ventas** y **No tengo este archivo**. |
| 2 | **2 · Ventas · resultado** | Resultado del paso 1: 40 propuestas creadas y $ 400,00 de propinas detectadas; el aviso **Faltan asignar medios de pago: Billetera Nueva Ejemplo** con enlace a Medios de pago; **Seguir: gastos** y **Volver a ventas**. |
| 3 | **3 · Gastos** | Paso 2 con Ventas hecha: zona para subir, hojas **Gastos** y **Pagos**, **Importar gastos**, **No tengo este archivo** y **Volver a ventas**. |
| 4 | **4 · Gastos · resultado** | Resultado del paso 2: 8 propuestas creadas; **Seguir: movimientos de caja** y **Volver a gastos**. Sin totales, proveedores ni comentarios. |
| 5 | **5 · Movimientos de caja** | Paso 3 con Ventas y Gastos hechos: zona para subir, hoja **Movimientos de caja**, **Importar movimientos de caja**, **No tengo este archivo** y **Volver a gastos**. |
| 6 | **6 · Movimientos · resultado** | Resultado del paso 3: 1 propuesta creada; **Ver resumen final** y **Volver a movimientos de caja**. |
| 7 | **7 · Resumen final** | Una fila por paso (Hecho, 40 + 8 + 1 propuestas), total una vez (49 pendientes), aviso de medio sin asignar, **Qué falta resolver** en tres renglones (medio sin asignar, propinas por confirmar, revisar y confirmar el resto), **Ir a la bandeja** y **Volver a movimientos de caja**. |

### Salteos y vueltas

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 8 | **8 · Gastos salteado** | Paso 3 después de **No tengo este archivo** en Gastos: barra con Ventas hecho, Gastos **salteado** y Movimientos actual; la línea **Sin este archivo, la caja y el resultado del mes quedan incompletos y el cierre no lo avisa**; **Importar movimientos de caja**, **No tengo este archivo** y **Volver a gastos**. |
| 9 | **9 · Resumen sin gastos** | Resumen con Gastos salteado: 41 propuestas, la línea de salteo, aviso de medio sin asignar, total y **Volver a gastos**. |
| 10 | **10 · Resumen sin movimientos** | Resumen con Movimientos de caja salteado: 48 propuestas, la línea de salteo, aviso de medio sin asignar y **Volver a movimientos de caja**. No menciona el contenido de un archivo que no se subió. |
| 16 | **16 · Paso 2 · Ventas salteado** | Paso 2 después de **No tengo este archivo** en Ventas: barra con Ventas **salteado**, la línea cierta para Ventas (**Sin este archivo, no entran las ventas del mes y el resultado y el cierre quedan incompletos**), **Importar gastos**, **No tengo este archivo** y **Volver a ventas**. |
| 17 | **17 · Gastos · resultado sin Ventas** | Resultado de Gastos con Ventas salteado: 8 propuestas; **Seguir: movimientos de caja** y **Volver a gastos**. |
| 18 | **18 · Paso 3 · sin Ventas** | Paso 3 con Ventas salteado y Gastos hecho: subida de Movimientos de caja, **Importar movimientos de caja**, **No tengo este archivo** y **Volver a gastos**. |
| 19 | **19 · Movimientos · resultado sin Ventas** | Resultado de Movimientos de caja con Ventas salteado: 1 propuesta; **Ver resumen final** y **Volver a movimientos de caja**. |
| 20 | **20 · Resumen sin Ventas** | Resumen con Ventas salteado: 9 propuestas (8 + 1), la línea de salteo de Ventas, total y **Volver a ventas**. |
| 21 | **21 · Paso 3 · Ventas y Gastos salteados** | Paso 3 con Ventas y Gastos salteados: subida de Movimientos de caja, las dos líneas de salteo, **Importar movimientos de caja**, **No tengo este archivo** y **Volver a gastos**. |
| 22 | **22 · Movimientos · resultado sin Ventas ni Gastos** | Resultado de Movimientos de caja con Ventas y Gastos salteados: 1 propuesta; **Ver resumen final** y **Volver a movimientos de caja**. |
| 23 | **23 · Resumen solo Movimientos** | Resumen con Ventas y Gastos salteados: 1 propuesta, las dos líneas de salteo, total y **Volver a ventas**. |
| 24 | **24 · Resumen todo salteado** | Resumen con los tres pasos salteados: 0 propuestas, las dos líneas de salteo, **No hay propuestas para confirmar** y **Volver a ventas**. |
| 25 | **25 · Resumen sin Ventas ni Movimientos** | Resumen con Ventas y Movimientos de caja salteados: 8 propuestas de Gastos, las dos líneas de salteo, total y **Volver a gastos**. |
| 26 | **26 · Resumen sin Gastos ni Movimientos** | Resumen con Gastos y Movimientos de caja salteados: 40 propuestas de Ventas, línea de salteo, aviso de medio sin asignar, total y **Volver a gastos**. |

### Avisos dentro de un paso y destino

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| 11 | **11 · Aviso medio sin asignar** | Título **Paso 1 · Ventas**: resultado con 40 propuestas y el aviso de **Billetera Nueva Ejemplo** con enlace a Medios de pago. |
| 12 | **12 · Aviso mes cerrado** | Título **Paso 3 · Movimientos de caja**, con Ventas y Gastos ya confirmados antes de cerrar: 0 propuestas, **Noviembre está cerrado y no acepta movimientos nuevos. No se importó nada de esos días.**, y tabla accesible (`role="alert"`) **Rechazamos 1 día de períodos cerrados** con Fecha / Renglones / Motivo (22/11/2026, 1, Período cerrado (11/2026)). El número de la Bandeja queda en 0. |
| 13 | **13 · Aviso archivo repetido** | Título **Paso 1 · Ventas**: 0 propuestas nuevas, 40 de importación anterior y el aviso **Este archivo ya se importó el 21/12/2026 (40 propuestas). No se creó ninguna propuesta nueva.** |
| 14 | **14 · Aviso archivo equivocado** | Título **Paso 1 · Ventas**, subida con `gastos-noviembre-ejemplo.xlsx`: mensaje del lector **El archivo de Ventas de Fudo debe incluir la hoja "Ventas".**, la ayuda **El de Gastos va en el paso 2.**, **Elegir otro archivo** y **No tengo este archivo**. |
| 15 | **15 · Resumen con mes cerrado** | Resumen con Movimientos de caja como **No entró por mes cerrado** (0 propuestas), Ventas y Gastos hechos (40 + 8) confirmados antes del cierre, el aviso de mes cerrado y 48 propuestas importadas antes del cierre. No dice «Salteado». Bandeja en 0. |
| — | **Bandeja · destino** | Destino mínimo de **Ir a la bandeja**: acá llegan las propuestas para revisar y confirmar; nada se anota en el libro diario hasta confirmarlo ahí. Sin contadores ni rediseño de la bandeja. |

## Datos inventados

- **Empresa y mes:** Café Ejemplo, noviembre de 2026. Los tres archivos son los de `fixtures/fudo-mes-ejemplo/` (`ventas-noviembre-ejemplo.xlsx`, `gastos-noviembre-ejemplo.xlsx` y `movimientos-caja-noviembre-ejemplo.xlsx`); no hay datos reales ni de clientes.
- **Lo que se muestra:** 40 propuestas de Ventas con $ 400,00 de propinas detectadas y Billetera Nueva Ejemplo como medio pendiente (aparece en 5 ventas del set, contado con el lector); 8 propuestas de Gastos; 1 propuesta de Movimientos de caja. Las fechas y horas de importación (21/12/2026 a las 09:15, 09:16, 09:17 y 09:18/09:19) son inventadas para mostrar el resultado.
- **Lo que queda afuera por regla:** el lector y el set también traen canales, anulaciones, proveedores, comentarios, importes totales y el retiro; `importarFudo` hoy no devuelve esos desgloses y la maqueta no los muestra. Tampoco muestra «ventas canceladas omitidas», cortesías ni pagos divididos porque este set no los trae (cuando existen, `formulario.tsx` los lista).
- **Medios de pago:** en el ejemplo, Efectivo, Mercado Pago QR y PedidosYa ya estaban asignados; el único pendiente es Billetera Nueva Ejemplo. En un libro recién creado el importador listaría todos los medios que estén pendientes.
- La maqueta no lee archivos reales: si se elige cualquier archivo en una zona de subida, solo se muestra su nombre; los botones de importar, confirmar y bandeja no registran nada.

## Lo que el dibujo pide y hoy el sistema no hace (preguntas para programar)

1. **Pantalla por pasos, barra, salteo, vuelta atrás y resumen final:** hoy `apps/web/app/importar/fudo/` es una sola pantalla con un selector de formato y un archivo por vez. `importarFudo` ya importa cada archivo al subirlo, es atómico, no borra importaciones anteriores y no duplica el mismo archivo. La pantalla nueva y toda la navegación de pasos son UI nueva, sin cambios de motor para importar ni para no duplicar.
2. **Avance y salteos:** no se guardan. Si la persona sale, lo importado queda en la bandeja y el recorrido empieza de nuevo. Hoy no hay endpoint ni pantalla que recuerde el paso ni los salteos; las importaciones guardan formato, huella y filas, así que más adelante se podría derivar qué formatos se subieron del mes, pero queda como decisión.
3. **Resumen y «qué falta resolver»:** no existe hoy una pantalla que cuente propuestas por paso ni que arme pendientes. Los números salen de contar las propuestas importadas y de los avisos que devuelve `importarFudo`; hay que definir si se calcula en el servidor o con lo importado en la sesión. El texto no manda a elegir cuentas ni reglas desde el resumen: eso hoy se resuelve en la bandeja.
4. **Avisos ya existentes:** medios de pago sin asignar (con enlace a Medios de pago y el control del cierre en Esperando), días de un mes cerrado con tabla Fecha / Renglones / Motivo, archivo repetido con «Importación anterior» y el rechazo del lector ya existen. Ubicarlos dentro del paso y la frase de ayuda de archivo equivocado son pantalla nueva.
5. **Gastos «A pagar»:** si `importarFudo` devuelve `gastos_pendientes_pago > 0`, se muestra el conteo con el texto **No entran: se importan cuando se pagan**. Este set no trae gastos a pagar, así que no aparece en ningún estado.
6. **Mes cerrado:** el aviso no promete ninguna corrección ni ajuste; solo dice que noviembre está cerrado y que no se importó nada de esos días. El estado 15 muestra Ventas y Gastos como hechos y confirmados antes del cierre. Cualquier tratamiento posterior de un día cerrado queda para definir con Cristian.
7. **Retiro del titular:** la maqueta no muestra códigos de cuenta ni reglas. En la bandeja, hoy un gasto o movimiento sin cuenta se resuelve corrigiendo o enseñando una regla que rige desde la próxima importación; el retiro del titular se puede asignar a una persona y cuenta. Además, «retiro del titular» aplica a una persona humana; en una sociedad las opciones de la bandeja pueden ser anticipo de utilidades, préstamo o sueldo por socio. Anotado para cuando se programe.
8. **Propinas:** la maqueta muestra «Propinas por confirmar: $ 400,00 (no se asientan)». Hoy confirmar que la propina se toma de Mercado Pago no asienta un renglón en el libro diario; queda como revisión en la bandeja.
9. **Bandeja como destino:** la pantalla «Bandeja · destino» es solo el final del recorrido; no rediseña la bandeja real ni muestra contadores porque varían según lo que se saltee.

## Capturas de revisión

Se abrió cada estado con Chromium a 1280, 390 y 375 px de ancho, en claro y oscuro, y se revisaron las capturas. La carpeta de capturas se adjunta con la entrega del PR; no se guardan rutas del servidor en el repo.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
