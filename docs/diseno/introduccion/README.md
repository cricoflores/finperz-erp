# Maqueta · Introducción nueva: preguntas que activan cada bloque

- **Para qué:** revisar y aprobar el diseño de la introducción nueva de `/empezar` antes de tocar código de la app. Es una maqueta estática de la ficha **#415**: no modifica `apps/`, `packages/`, la base, las migraciones ni el CI.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor, build ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro. Cada estado tiene un botón `data-ir="N"` en la barra **Recorrido**; cada pantalla también se abre directa con `index.html#N` y en oscuro con `?tema=oscuro#N`.
- **Estilo:** tokens, tipografía y componentes del manual de finperz (`--piedra`, `--ink`, `--fuego`; Archivo para el logo, Geist Variable para texto y Geist Mono Variable para etiquetas). Sin librerías externas ni fuentes de internet. Los datos son inventados.

## Qué muestra

La estructura sigue el orden pedido: **Quién sos → tu empresa → cómo cobrás → bancos → propinas → resumen de lo que se activa → Inicio con primeros pasos**.

- Una pregunta por vez, con las **respuestas anteriores a la vista** en el recorrido lateral (en celular quedan arriba, en fila), barras de **progreso**, **Volver** y **Saltear**.
- **Nada viene activado de antes:** los estados 1, 3 y 6 abren sin opciones marcadas. Cada respuesta activa su bloque de cuentas y recién ahí aparecen sus preguntas.
- Las **preguntas de Mercado Pago aparecen solo si se marca Mercado Pago**. En el estado 3 se puede probar marcando Mercado Pago QR, Point o Delivery; en el estado 4 ya está marcado y se ven sus preguntas. Si se desmarca Mercado Pago, las preguntas desaparecen.
- **Persona y empresa son unidades separadas**, cada una con su plan de cuentas: el libro personal se activa al marcar la casilla del estado 1 y se muestra aparte en el resumen.
- **Bancos:** se activan igual tengan importador previsto o no. El estado 5 muestra Banco Galicia con importador previsto y «Otro banco» con un nombre inventado; también tiene buscador y el catálogo de bancos de la app.
- **Monotributo:** no crea cuentas de IVA y el plan se puede ajustar si cambia la situación. La app recomienda y no obliga a una estructura fiscal.
- **Propinas:** cuatro preguntas simples, una por vez en pestañas: ¿recibís?, ¿por qué medio?, ¿en efectivo?, ¿pasan por la caja? Nada viene marcado de entrada.
- **Resumen:** «Cambiar» por bloque, con los dos libros separados y lo que activa cada respuesta.
- **Inicio:** primeros pasos armados según lo contestado, con el menú de la app y el detalle de lo que quedó activo.

## Los 8 estados

| # | Botón / hash | Qué muestra |
|---|---|---|
| 1 | `data-ir="1"` · `#1` | **Quién sos.** Nombre vacío, casilla de finanzas personales sin marcar. Al marcarla se muestra el plan personal que se activa (Caja, Banco, Billetera y Tarjeta de crédito). |
| 2 | `data-ir="2"` · `#2` | **Tu empresa.** Nombre, tipo de negocio y cómo facturás, sin opciones marcadas. Al elegir se actualiza la vista previa del plan que se activa; con Monotributo avisa que no crea cuentas de IVA y que se puede ajustar. |
| 3 | `data-ir="3"` · `#3` | **Cómo cobrás, sin marcar.** Medios de cobro reales (Efectivo, Transferencia, Mercado Pago QR, Mercado Pago Point, Payway, Getnet y Nave) y delivery real (Rappi, PedidosYa, Mercado Pago Delivery y Uber Eats), todo sin marcar. Las preguntas de Mercado Pago están ocultas hasta que se marca Mercado Pago. |
| 4 | `data-ir="4"` · `#4` | **Cómo cobrás, con Mercado Pago marcado y sus preguntas.** Mercado Pago QR, Point, Efectivo y Rappi marcados; aparece el bloque «Preguntas de Mercado Pago» con dos preguntas en pestañas: «¿Dónde cae la plata?» y «¿Cada cuánto la pasás?». Si se desmarca Mercado Pago, el bloque desaparece. |
| 5 | `data-ir="5"` · `#5` | **Bancos, con «Otro banco».** Banco Galicia (importador previsto) y «Otro banco» con «Banco Ejemplo» (sin importador previsto); los dos se activan igual. Buscador sobre bancos reales del catálogo de la app y campo de «Otro banco» que se muestra u oculta al marcarlo. |
| 6 | `data-ir="6"` · `#6` | **Propinas.** Cuatro pestañas con las preguntas simples; la primera abre sin marcar. La advertencia recuerda que las propinas en efectivo no se registran en el libro. |
| 7 | `data-ir="7"` · `#7` | **Resumen de lo que se activa, con «Cambiar» por bloque.** Libro personal, empresa, cómo cobrás, bancos y propinas; cada «Cambiar» vuelve al estado de esa respuesta. Muestra el plan sin IVA de Monotributo, las preguntas de Mercado Pago activadas y los bancos con o sin importador. |
| 8 | `data-ir="8"` · `#8` | **Inicio con primeros pasos según lo contestado.** Menú de la app, saludo, chips de lo activo y cuatro primeros pasos: primer día, cuentas separadas, movimientos e importadores y propinas. En celular el menú queda detrás de **Menú**. |

### Cómo se recorre

- **Botones del recorrido** o hash: `#1` a `#8`; en oscuro: `?tema=oscuro#N`.
- **Seguir / Volver / Saltear** dentro de cada estado: el estado 3 lleva al 4 para mostrar el mismo paso con Mercado Pago marcado; «Saltear» salta el bloque.
- **Pestañas de Mercado Pago y Propinas:** se cambian con clic o con flechas del teclado.
- **Resumen:** cada «Cambiar» es un botón real que lleva al bloque correspondiente.
- **Inicio:** los botones del menú y de los primeros pasos muestran un aviso de maqueta; no navegan a pantallas reales.

## Datos inventados

- **Persona y empresa:** Cristina Ejemplo, Café Ejemplo (Gastronomía, Monotributo categoría A), Banco Ejemplo (banco agregado con «Otro banco»).
- **Opciones reales de la app usadas como catálogo:** los medios de cobro y las apps de delivery salen de la estructura de la app; Glovo no aparece en delivery, según la decisión vigente. Los bancos visibles son parte del catálogo real de la app (Banco Galicia, Banco Nación, Bancor, Brubank, Banco Ciudad).
- **Ejemplos del resumen:** las respuestas del estado 7 (finanzas personales sí, Mercado Pago en billetera y pase semanal, propinas por Mercado Pago/Tarjeta/Delivery y en efectivo, sin pasar por caja) son un ejemplo para mostrar los bloques activos; los estados 1, 3 y 6 abren sin nada marcado.

## Dudas de criterio para confirmar

1. **Preguntas de Mercado Pago:** la maqueta propone dos preguntas después de marcar Mercado Pago: «¿Dónde cae la plata?» (billetera de Mercado Pago o directo en un banco) y «¿Cada cuánto la pasás?» (todos los días, una vez por semana, cuando hace falta o no la paso). ¿Son esas preguntas y opciones, o Mercado Pago QR, Point y Delivery tienen preguntas distintas?
2. **Propinas:** la maqueta interpreta «¿En efectivo?» como si reciben o no propinas en efectivo, y separa «¿Por qué medio?» en Mercado Pago, Tarjeta, Transferencia y Delivery. ¿Es así, o «¿En efectivo?» pregunta otra cosa (por ejemplo, cómo se manejan las propinas en efectivo)? ¿«¿Pasan por la caja?» aplica solo a las de efectivo?
3. **Bancos e importadores:** se muestra «Importador previsto» en Banco Galicia y «Sin importador previsto» en el banco inventado. ¿Querés que la introducción muestre ese estado o solo que ambos se activen igual?
4. **Primeros pasos del Inicio:** los pasos combinan acciones actuales (primer día, plan de cuentas, importadores, propinas) con lo que todavía no está conectado (importadores de Mercado Pago y bancos, marcado como próximo). ¿El orden y los textos son los que querés para el Inicio?
5. **Fiscal:** «¿Cómo facturás?» incluye «Lo vemos después» además de Monotributo, Responsable inscripto y Exento, para que la app no obligue a elegir una estructura fiscal en ese momento. ¿Se mantiene esa opción o preferís otro texto?

## Fuera de esta maqueta

- La programación real de la introducción o de cualquier pantalla de la app.
- Permisos de socios, planes de precios, cambios de base, migraciones, código de la app o CI.
- Las capturas de revisión quedaron fuera del repositorio, en la carpeta compartida de capturas de la ficha.

## Cómo se comprobó

- Se abrieron los **8 estados** en Chromium headless a **1280 y 390 px**, en **claro y oscuro**: sin desborde horizontal, sin errores de consola, sin `undefined` / `NaN`, con un solo estado visible, el botón del recorrido activo y la nota de maqueta presente.
- Se probaron con clics y teclado: casilla personal (estado 1), vista previa del plan de empresa (2), aparición de Mercado Pago al marcarlo (3), pestañas y desmarcado de Mercado Pago (4), buscador y «Otro banco» (5), las cuatro pestañas de propinas con flechas (6), los cinco «Cambiar» del resumen (7), y menú móvil y aviso de maqueta en Inicio (8).
- Se comprobó el foco visible por teclado en botones y campos.
- `node --check docs/diseno/introduccion/maqueta.js` y `git diff --check`: sin errores.
- No se ejecutaron build ni pruebas de la app porque el cambio es solo una maqueta estática de documentación.
