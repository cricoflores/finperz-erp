# Maqueta · Importar Fudo por pasos

- **Para qué:** que Cristian apruebe cómo se suben las exportaciones de Fudo en tres pasos (Ventas, Gastos y Movimientos de caja) y cómo se ve cada aviso, antes de programarlo. Es solo una maqueta estática: no toca `apps/`, `packages/`, la base, las migraciones ni el CI.
- **Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes (`fuentes/`, con su `LEEME.txt`) son locales. El botón redondo de arriba cambia claro/oscuro; la barra **Recorrido** salta a Inicio, a cualquiera de los estados numerados y a la Bandeja. También se puede abrir directo un estado con el hash (`index.html#11`) y en oscuro con `?tema=oscuro#11`.
- **Menú:** usa el de `apps/web/app/menu-catalogo.ts` de `main`, con los dos cambios ya pedidos por Cristian en #305: **Plan de cuentas** va en Configuración en el lugar que ocupaba **Nueva cuenta**, y **Nueva cuenta** no aparece. «Puntos de venta → Fudo» queda abierto para que se vea el destino; el resto de los grupos arranca plegado (como en la app) y lo «Próximo» no navega. En celular el menú queda detrás de **Menú**, igual que en la app.
- **Estilo:** tokens y tipografía del manual de finperz. Reusa el marco, el rail de empresas y el menú de `docs/diseno/importar-movimientos/` y el paso a paso de `apps/web/app/importar/planilla/formulario.tsx`.

## Los estados

| # | Botón del recorrido | Qué muestra |
|---|---|---|
| — | **Inicio** | El Inicio de Café Ejemplo con el menú real y el camino **Importadores › Puntos de venta › Fudo**. Sin números inventados de más. |
| 1 | **1 · Ventas** | Paso 1 antes de subir: barra de tres pasos, qué exportar de Fudo (hojas **Ventas**, **Pagos** y **Propinas**) y zona para elegir el archivo. Explica que cada paso importa al subirlo y que nada va al libro diario hasta confirmar en la bandeja. |
| 2 | **2 · Ventas · resultado** | Resultado del paso 1: 40 propuestas creadas (29 de mostrador, 10 de delivery y 1 anulación de $ 4.200,00), $ 400,00 de propinas detectadas (2 propinas: $ 150,00 del 08/11 y $ 250,00 del 20/11), el aviso de medio sin asignar y el botón **Seguir: gastos**. |
| 3 | **3 · Gastos** | Paso 2 con **Ventas** marcada como hecha: qué exportar (hojas **Gastos** y **Pagos**), zona para subir, **No tengo este archivo** y **Volver a ventas**. |
| 4 | **4 · Gastos · resultado** | Resultado del paso 2: 8 propuestas por $ 115.000,50 (4 de Verdulería Ejemplo por $ 77.650,00; 3 de Limpieza Ejemplo por $ 24.950,50; 1 de Energía Ejemplo por $ 12.400,00). Botón **Seguir: movimientos de caja**. |
| 5 | **5 · Movimientos de caja** | Paso 3 con Ventas y Gastos hechos: qué exportar (hoja **Movimientos de caja**), el retiro del titular del 22/11 por $ 45.000,00, zona para subir, **No tengo este archivo** y **Volver a gastos**. |
| 6 | **6 · Movimientos · resultado** | Resultado del paso 3: 1 propuesta (el retiro del titular del 22/11 por $ 45.000,00, que no es gasto y va a 3.1.02.01 en la bandeja), totales de la bandeja y el aviso de Billetera Nueva Ejemplo. |
| 7 | **7 · Resumen final** | Los tres pasos hechos: qué entró en cada uno (40 + 8 + 1 = 49 propuestas), pasos salteados (ninguno), y **Qué falta resolver**: medio sin asignar, propinas, reglas de gastos y cuenta del retiro. Botón **Ir a la bandeja**. |
| 8 | **8 · Gastos salteado** | Paso 3 después de tocar **No tengo este archivo** en Gastos: la barra muestra Ventas hecho, Gastos **salteado** y Movimientos actual; permite **Volver a gastos**. |
| 9 | **9 · Resumen sin gastos** | Resumen final con Gastos salteado: 41 propuestas (40 de Ventas + 1 de Movimientos de caja), lo que falta resolver y **Volver a gastos**. |
| 10 | **10 · Resumen sin movimientos** | Resumen final con Movimientos de caja salteado (desde el botón del paso 3): 48 propuestas (40 + 8) y **Volver a movimientos de caja**. |
| 11 | **11 · Aviso · medio sin asignar** | Aviso dentro del paso 1: «Faltan asignar medios de pago: Billetera Nueva Ejemplo» con el enlace a Medios de pago y la explicación de que el cierre queda en Esperando. |
| 12 | **12 · Aviso · mes cerrado** | Aviso dentro del paso 3 con noviembre cerrado: 0 propuestas creadas, «Rechazamos 1 día de períodos cerrados» y la tabla Fecha / Renglones / Motivo con 22/11/2026, 1 y «Período cerrado (11/2026)». |
| 13 | **13 · Aviso · archivo repetido** | Aviso dentro del paso 1 al volver a subir Ventas: 0 propuestas nuevas y 40 de importación anterior, con el texto «Este archivo ya se importó el 21/12/2026 (40 propuestas). No se creó ninguna propuesta nueva.». |
| 14 | **14 · Aviso · archivo equivocado** | Aviso dentro del paso 1 al elegir `gastos-noviembre-ejemplo.xlsx`: el mensaje del lector («El archivo de Ventas de Fudo debe incluir la hoja "Ventas".»), la aclaración de que Gastos va en el paso 2 y que no se importó nada. |
| — | **Bandeja · destino** | Destino del botón **Ir a la bandeja**: cuenta las 49 propuestas por paso (o menos si se salteó un paso), recuerda que nada está en el libro diario y lista qué falta resolver antes de confirmar. |

## Datos inventados

Todo sale de `fixtures/fudo-mes-ejemplo/README.md` y del lector real corriendo esos tres `.xlsx`; no hay datos reales ni de clientes:

- **Empresa y mes:** Café Ejemplo, noviembre de 2026 (30 días; el 10/11 no tiene movimientos en ningún archivo).
- **Ventas (`ventas-noviembre-ejemplo.xlsx`):** hojas Ventas, Pagos y Propinas; 40 renglones de pago en 29 días con ventas; 29 ventas de mostrador, 10 de delivery y 1 anulación de $ 4.200,00 (17/11, Efectivo); 4 medios (Efectivo, Mercado Pago QR, Billetera Nueva Ejemplo y PedidosYa); 2 propinas ($ 150,00 el 08/11 y $ 250,00 el 20/11); total de ventas sin propinas $ 793.905,50 (salón $ 675.373,35 + delivery $ 118.532,15). Billetera Nueva Ejemplo aparece en 5 ventas (dato contado con el lector).
- **Gastos (`gastos-noviembre-ejemplo.xlsx`):** hojas Gastos y Pagos; 8 gastos pagados de Caja por Efectivo por $ 115.000,50: 4 de Verdulería Ejemplo por $ 77.650,00, 3 de Limpieza Ejemplo por $ 24.950,50 (comentarios con «Detergente») y 1 de Energía Ejemplo por $ 12.400,00.
- **Movimientos de caja (`movimientos-caja-noviembre-ejemplo.xlsx`):** hoja Movimientos de caja; 1 retiro del titular del 22/11 por $ 45.000,00.
- **Fechas de importación:** 21/12/2026 a las 09:15, 09:16 y 09:17 son inventadas para mostrar el resultado; no son datos del set.
- La maqueta no lee archivos reales: si se elige otro archivo en la zona de subida, solo se muestra su nombre y se habilita el botón del paso. Los botones de confirmar/bandeja no registran nada.

## Lo que el dibujo pide y hoy el sistema no hace (preguntas para programar)

1. **Pantalla por pasos, barra de avance, salteo y vuelta atrás:** hoy `apps/web/app/importar/fudo/` es una sola pantalla con un selector de tipo y un archivo por vez; `importarFudo` ya importa cada archivo al subirlo, es atómico y no borra importaciones anteriores. La pantalla nueva, el botón **No tengo este archivo** y **Volver a un paso** son UI nueva; no requieren cambios de motor para importar ni para no duplicar.
2. **Retomar otro día en el paso que faltaba:** hoy no hay estado de «en qué paso quedó». Las importaciones guardan libro, formato, huella, filas e instante, así que se podría *derivar* qué formatos ya se subieron para el mes, pero no hay endpoint ni pantalla que lo haga, ni registro de pasos salteados. ¿Se deriva de las importaciones por mes, se guarda un avance del negocio/mes, o el recorrido se reinicia al salir? El dibujo no lo da por hecho.
3. **Aviso de archivo equivocado con nombre amigable:** el lector ya devuelve el rechazo real (`El archivo de Ventas de Fudo debe incluir la hoja "Ventas".`). La frase «El archivo de Gastos va en el paso 2» es ayuda de pantalla nueva; no cambia la validación.
4. **Medios sin asignar:** el aviso, el enlace a Medios de pago y el bloqueo del cierre ya existen. La maqueta muestra solo **Billetera Nueva Ejemplo** como pendiente, que es el medio nuevo que señala el set; en un libro recién creado el importador lista todos los medios que estén pendientes.
5. **Días de mes cerrado y archivo repetido:** los dos avisos ya existen con esos textos y campos (tabla Fecha / Renglones / Motivo; «Importación anterior» y el aviso de ya importado). La maqueta los ubica dentro del paso correspondiente.
6. **Resumen final y «qué falta resolver»:** hoy no hay una pantalla de resumen del recorrido ni un cálculo de pendientes por paso. Los números del resumen salen de contar las propuestas por importación y los avisos; la lista de qué falta resolver mezcla datos ciertos (medio pendiente, propinas, retiro) con reglas de gastos que hoy se resuelven en la bandeja. Si se programa, hay que definir si el resumen se calcula en el servidor o solo muestra lo importado en la sesión.
7. **Retiro del titular a 3.1.02.01:** hoy entra como propuesta de movimiento de caja y se corrige/confirma en la bandeja; la maqueta lo dice así y no promete clasificación automática.
8. **Movimientos de caja como nombre del paso 3:** el sistema ya llama así al tercer formato (`fudo_movimientos_caja`); el issue avisa que se confirma con Cristian al presentar la maqueta.

## Capturas de revisión

Se abrió cada estado con Chromium a 1280, 390 y 375 px de ancho, en claro y oscuro, y se revisaron las capturas. La carpeta de capturas se adjunta con la entrega del PR; no se guardan rutas del servidor en el repo.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las maquetas anteriores: Geist Variable y Geist Mono Variable (Vercel) y Archivo 800 (Omnibus-Type), SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
