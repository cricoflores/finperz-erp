# Caja local, caja administración y plata de los socios

Maqueta de la ficha #509. Muestra cómo elegir la caja al anotar un cobro o un pago, cómo se anota la plata que pone un socio y cómo controla el cierre a cada caja.

## Cómo verla

Abrí `index.html` en el navegador: no necesita servidor ni internet. La barra **Recorrido** lleva a cada estado. También se entra directo con `index.html#5` y, en oscuro, `index.html?tema=oscuro#5`.

Desde la barra, cada estado arranca siempre con los mismos datos. Con los botones de la pantalla, lo que anotás se conserva hasta que usás la barra. Nada se guarda.

## La regla

- **Caja local:** es la caja de Fudo. Si no está en Fudo, no se mueve.
- **Caja administración:** es el efectivo que se maneja fuera de Fudo. Se carga a mano.
- **Un socio puso plata:** sale de una cuenta propia del socio, en pesos. Puede pagar un gasto, pagar a un proveedor o poner efectivo en la caja administración.
- **Pasar plata entre las cajas:** se carga en Fudo y en finperz se elige ese movimiento.

La separación de cajas y que la plata del socio sale de su cuenta en pesos lo decidió Cristian. El resto es propuesta y se confirma con esta maqueta.

## Estados

| N.º | Estado | Qué mostrar |
|---|---|---|
| 1 | Inicio | El Inicio modular de hoy, sin cambios, con las tarjetas de Clientes y Proveedores donde están. |
| 2 | Ficha del proveedor | Le debés $ 128.700,00 a Distribuidora Sur. |
| 3 | Pago con la caja administración | Se escribe el importe y se ve cómo quedan la cuenta y la caja. |
| 4 | Pago con la caja local | No se escribe nada: explica que va por Fudo y lleva a la Bandeja. |
| 5 | Bandeja: asignar el pago | La Bandeja de hoy, filtrada a lo pendiente de la caja local, con «Corregir» abierto. |
| 6 | Movimientos financieros varios | Las dos acciones, lo anotado y cuánto debería haber en la caja administración. |
| 7 | Todavía sin nada anotado | La misma pantalla, vacía. |
| 8 | Un socio pagó un gasto | El formulario «Un socio puso plata». Al costado, en vivo, qué se anota en el negocio y en «Mis finanzas». |
| 9 | Un socio puso efectivo | El mismo formulario: Ana pone $ 50.000,00 en la caja administración. |
| 10 | Lo carga otra persona | No se pide de qué cuenta salió ni se muestra nada personal. |
| 11 | Pasar plata entre cajas | Se elige un movimiento de Fudo sin resolver. |
| 12 | Sin movimientos para pasar | Dice qué cargar en Fudo. |
| 13 | Cierre: todo en orden | El Cierre de hoy más la tarjeta y el control de la caja administración. |
| 14 | Cierre: no se puede cerrar | La caja administración quedó en − $ 11.800,00 el 27/11 y tres caminos para corregirla. |

Son 14 y no 12: los estados 9 y 10 son los dos casos nuevos de la plata del socio.

Un cobro a un cliente usa las mismas pantallas con otros textos: se recorre desde Inicio → Ver clientes → Coworking Ejemplo.

## Lo que cambia respecto de hoy

- **Ficha:** «Caja» se separa en caja local y caja administración. La pregunta de la caja pasa a estar primero, porque de ella depende si se escribe el importe.
- **Bandeja:** no cambia. Solo se agrega llegar desde la ficha con la lista filtrada a lo pendiente de la caja local. El selector de cuentas es el de hoy y nada viene elegido.
- **Movimientos financieros varios:** deja de decir «Próximo».
- **Cierre:** se suman la tarjeta de la caja administración y el control «Caja administración sin días en negativo». Mira el saldo al terminar cada día, no solo el del 30. Al cargar un movimiento solo avisa; al cerrar, frena y no se acepta un motivo. El stock sigue siendo un aviso: nunca frena.
- **Inicio:** no cambia.

**Falta cerrarlo en la app.** Hoy hay otras tres pantallas que dejan cargar contra la caja local: «Mis finanzas» (retiro y aporte), la salida a una persona y el asiento a mano del Libro diario. Mientras sigan así, la regla «si no está en Fudo, no se mueve» no se cumple. La maqueta no las dibuja.

## Cómo se anota

| Caso | Debe | Haber |
|---|---|---|
| Pago desde la caja administración | Proveedor | 1.1.01.07 Caja administración |
| Pago de Fudo asignado en la Bandeja | Proveedor | 1.1.01.01 Caja local |
| El titular pagó un gasto | Gasto | 3.1.01 Capital |
| El titular pagó a un proveedor | Proveedor | 3.1.01 Capital |
| El titular puso efectivo | 1.1.01.07 Caja administración | 3.1.01 Capital |
| Los tres casos, en «Mis finanzas» del titular | Inversión en el negocio | La cuenta propia que eligió |
| Los tres casos, en una sociedad | Gasto, proveedor o caja administración | 1.1.04.x, cuenta de ese socio |
| Pase de la local a la administración | 1.1.01.07 Caja administración | 1.1.01.01 Caja local |
| Pase de la administración a la local | 1.1.01.01 Caja local | 1.1.01.07 Caja administración |

Un movimiento de Fudo se usa una sola vez: al resolverlo sale de la Bandeja y de la lista de pases. Los que nombran a un cliente o proveedor no se ofrecen como pase. La plata del socio no cuenta como venta para el monotributo.

### De qué cuenta salió

- **Carga el titular y lleva «Mis finanzas»:** la cuenta es obligatoria. Se ofrecen su efectivo, sus bancos y sus billeteras en pesos. Ni dólares ni tarjeta. Los dos lados se anotan juntos.
- **Carga otra persona:** se anota el negocio. Si el titular lleva «Mis finanzas», le queda pendiente elegir la cuenta. El texto no dice si las lleva o no.
- **El titular no lleva «Mis finanzas»:** se anota solo el lado del negocio.
- **Si ya lo había cargado como gasto personal:** primero revierte ese gasto, para no contarlo dos veces.
- **Si se revierte lo anotado en el negocio:** el pendiente que nadie completó se descarta solo. Si el titular ya había elegido la cuenta, revierte su lado él mismo; falta definir cómo se le avisa.

## A confirmar con Cristian

En las tres primeras está dibujada la opción recomendada. La cuarta va como nota al pie de los estados 8 a 10, fuera de la pantalla de la app.

1. **¿El negocio le devuelve la plata al socio?**
   - **No (dibujada).** Queda como plata que el titular puso en el negocio.
   - Sí. Cambian el resumen («el negocio se la debe») y la cuenta: Haber 2.1.06.03 Deudas con socios. Haría falta además cómo anotar la devolución.
   - Que pregunte cada vez. Se suma una pregunta en el formulario.
2. **¿Hay que contar la caja administración para cerrar?**
   - **No (dibujada).** Alcanza con ver cuánto debería haber.
   - Escribir cuánto hay. El cierre suma un casillero y avisa la diferencia, sin frenar.
   - Contarla y explicar la diferencia. El cierre frena hasta explicarla, y hace falta que los arqueos distingan de qué caja son.
3. **¿Dónde se resuelve un pago hecho con la caja local?**
   - **En la Bandeja (dibujada).** La ficha lleva hasta el movimiento.
   - En la misma ficha. El estado 4 mostraría la lista de movimientos de Fudo para elegir uno ahí, sin pasar por la Bandeja.
4. **En una sociedad, ¿alcanza con anotar solo el lado del negocio en la primera versión?** Es la propuesta, sin decidir.
   - Lo que pone un socio queda como plata que la sociedad le debe, no como aporte de capital.
   - Hoy la ficha del socio no está unida a su usuario, así que no se puede saber a qué «Mis finanzas» corresponde. Al sumarlo, ahí iría como «Préstamo a la empresa».

## Queda a mano, sin dibujar

- Un movimiento de Fudo ya confirmado contra otra cuenta: se corrige con un asiento a mano de reclasificación, sin tocar la caja (Debe Proveedor, Haber la cuenta donde quedó). No va una reversa: devolvería la plata a la caja local, Fudo la seguiría mostrando como salida y el cierre no cuadraría.
- El saldo inicial de la caja administración: se carga a mano en el Libro diario (Debe Caja administración, Haber 3.2.01 Resultados acumulados), con la fecha de inicio del libro o, si ese mes está cerrado, el primer día abierto. El Inicio del libro no sirve para esto: solo mueve el inicio a una fecha anterior, pide declarar otra vez todos los saldos y no se puede usar con un mes cerrado.
- El arqueo de la caja administración.
- Los préstamos formales, los dólares y los pases con bancos.
- Lo que un socio paga con tarjeta o en dólares.

## Datos inventados

Café Ejemplo es unipersonal y su titular es Ana Ejemplo. Todo pasa en noviembre de 2026.

- **Distribuidora Sur:** $ 128.700,00 − $ 45.000,00 de la caja administración − $ 28.700,00 de la caja local = $ 55.000,00.
- **Efectivo de Ana, estado 9:** $ 18.200,00 + $ 50.000,00 = $ 68.200,00 en la caja administración.
- **Lácteos Inventados, estado 10:** $ 44.400,00 − $ 30.000,00 = $ 14.400,00.
- **Caja administración, estado 13:** $ 100.000,00 − $ 36.800,00 − $ 45.000,00 + $ 60.000,00 − $ 15.000,00 = $ 63.200,00. El día más bajo queda en $ 18.200,00.
- **Estado 14:** es el mismo mes con un pago más, de $ 30.000,00 el 27/11. Ese día queda en − $ 11.800,00 y el 30 en $ 33.200,00: termina el mes en positivo y frena igual.
- **Ventas del Inicio:** los días, los canales, los medios de pago y las franjas suman lo mismo, $ 11.263.000,00, y es el importe del control del Cierre.
- La caja local del cierre, $ 412.300,00, es un saldo de ejemplo. No sale de los movimientos que se ven.

## Cómo se comprobó

Se ejecutó en Chromium, con los datos inventados de arriba:

- **Los 14 estados, a 390 y 1280, en claro y oscuro (56 combinaciones):** sin desborde horizontal, identificadores repetidos, errores de consola ni pedidos de red. El contraste del contenido llega a 4,5:1.
- **Recorrido con los botones, a 390 y 1280:** pagos con las dos cajas, cobro asignado en la Bandeja, plata de un socio en sus tres formas (con la cuenta obligatoria y cargada por otra persona), pases en los dos sentidos, lista de pases vacía los dos cierres y el paso de uno a otro al poner efectivo. Los saldos dieron lo esperado al centavo.

No se probó en Firefox, Safari, un teléfono real ni con lector de pantalla. No se corrieron las pruebas de la app porque solo cambia documentación.

## Fuentes

Los estilos base son los de la maqueta de clientes y proveedores; lo nuevo, y lo copiado del Inicio y el Cierre de la app, está en `propio.css`. Las fuentes locales de `fuentes/` son las mismas de las otras maquetas (SIL OFL 1.1; ver `fuentes/LEEME.txt`).
