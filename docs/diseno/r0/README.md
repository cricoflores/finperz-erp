# R0 · Maquetas de la puesta en marcha

- **Para qué:** que Cristian apruebe las pantallas de R0 antes de programar (F2-D2, `docs/vision/fase-2.md`).
- **Cómo verlas:** abrir `index.html` en el navegador (descargando la carpeta o desde una vista previa del PR). No necesitan servidor. Las respuestas se guardan solo en ese navegador, así que el mapa y el tablero se arman con lo que se elige. En `index.html` hay un enlace para volver a los datos de ejemplo.
- **Datos:** todos inventados (Café Ejemplo, Ana, Banco Norte, Banco Sur, Billetera Ejemplo). No hay nada de Raus.
- **Diseño:** manual de finperz (skill `finperz-ui`): solo tokens, un botón fuego por pantalla, montos en mono, a la derecha y en formato argentino, claro y oscuro, y voseo.

## El recorrido
1. **Bienvenida** (`01`): qué va a pasar y cuánto tarda (menos de media hora, R0.1). Es la única pantalla con tono editorial, junto con el tablero vacío.
2. **¿Cómo te llamás?** (`02`): pregunta 1 del cuestionario.
3. **¿Llevás tus finanzas personales?** (`03`): si dice que sí, carga bancos, billeteras, cuentas de inversión y tarjetas. Un aviso aclara que en la fase 2 se usan para las tarjetas y la cuenta particular del titular, y que el libro personal llega después.
4. **¿Llevás tu negocio?** (`04`): nombre, punto de venta (Fudo se importa; Cucina, Maxirest u otro se anotan y se carga a mano), bancos, billeteras y por dónde cobra.
5. **Mapa del flujo de cobro** (`05`): un camino por cada forma de cobro (efectivo, tarjetas, QR, transferencias). Cada flecha numerada es un control del cierre y figura a la derecha, con el recorrido en el que se prende (R1 la caja; R2 bancos y billeteras). Con los datos de R0.0 (Fudo, dos bancos, efectivo, tarjeta y QR) salen 7 controles.
6. **Fecha de arranque y apertura** (`06`): fecha, "lo que tenés" y "lo que debés" con su cuenta, y el cuadre en la tarjeta negra. Cubre los criterios:
   - **R0.4:** el préstamo de USD 5.000 se muestra con la cotización y la fuente;
   - **R0.5:** la tarjeta abre con la deuda total, incluidas las 4 cuotas que faltan;
   - **R0.6:** stock inicial de $ 1.200.000 en 1.3.01;
   - **R0.2:** si se separan resultados anteriores y no suman la diferencia, dice por cuánto y de qué lado, y el botón "Abrir el libro" queda bloqueado (el enlace "Mirá qué pasa si no cuadra" lo muestra).
7. **Tablero vacío** (`07`): "todavía no abriste ningún mes. arrancá por el primero.", con el resumen de lo armado y el botón para invitar al contador.

## Decisiones de diseño que conviene mirar
- **El mapa se dibuja como caminos en fila,** uno por forma de cobro, y no como un diagrama libre. Se lee igual en el celular (vertical) y deja claro qué se concilia en cada flecha.
- **Todo cobro termina en el primer banco cargado.** Si el negocio tiene dos bancos, en la versión real se elige a cuál va cada camino.
- **La diferencia de la apertura va sola a Capital (3.1.01).** Solo se pide un número si quiere separar resultados anteriores (3.2.01); así la apertura no puede quedar descuadrada por error de tipeo.
- **Las cuentas nuevas** (un segundo banco) se crean en el rubro del modelo "gastronomía" con el código que sigue (ej.: 1.1.04).

## Queda para la próxima tanda de R0
- El resto del asistente de puesta en marcha: condición fiscal y categoría del monotributo con los 12 meses anteriores, plan de cuentas (renombrar o desactivar), personas (titulares de tarjeta y empleados) y el detalle del stock.
- Usuarios y permisos: invitar al contador con o sin permiso de aprobar el cierre (R0.3).
- Login con segundo factor: es la pantalla especial del manual y ya tiene referencia.
- Casos borde de la apertura: una cuenta en USD sin cotización del día y la tarjeta de otro titular.
