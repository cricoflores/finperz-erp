# Caja local, caja administración y plata de los socios

Maqueta de la ficha #509. Muestra cómo elegir la caja al anotar un cobro o un pago, cómo se anota lo que pagó un socio con su plata y cómo controla el cierre a cada caja.

## Cómo verla

Abrí `index.html` en el navegador: no necesita servidor ni internet. La barra **Recorrido** lleva a cada estado. También se entra directo con `index.html#5` y, en oscuro, `index.html?tema=oscuro#5`.

Desde la barra, cada estado arranca siempre con los mismos datos. Con los botones de la pantalla, lo que anotás se conserva hasta que usás la barra. Nada se guarda.

## La regla

- **Caja local:** es la caja de Fudo. Si no está en Fudo, no se mueve.
- **Caja administración:** es el efectivo que se maneja fuera de Fudo. Se carga a mano.
- **Un socio pagó con su plata:** no sale de ninguna caja.
- **Pasar plata entre las cajas:** se carga en Fudo y en finperz se elige ese movimiento.

La separación de cajas y la plata de los socios las decidió Cristian. El resto es propuesta y se confirma con esta maqueta.

## Estados

| N.º | Estado | Qué mostrar |
|---|---|---|
| 1 | Inicio | El Inicio de hoy, con sus entradas a clientes y proveedores. |
| 2 | Ficha del proveedor | Le debés $ 128.700,00 a Distribuidora Sur. |
| 3 | Pago con la caja administración | Se escribe el importe y se ve cómo quedan la cuenta y la caja. |
| 4 | Pago con la caja local | No se escribe nada: explica que va por Fudo y lleva al movimiento que espera en la Bandeja. |
| 5 | Bandeja: asignar el pago | «Corregir» abierto, con la cuenta del proveedor ya elegida y cómo queda la deuda. |
| 6 | Movimientos financieros varios | Las dos acciones, lo anotado y cuánto debería haber en la caja administración. |
| 7 | Todavía sin nada anotado | La misma pantalla, vacía. |
| 8 | Un socio pagó con su plata | Quién puso, qué pagó, importe y fecha. |
| 9 | Resumen antes de confirmar | Qué cambia y qué no. Al costado, qué cambia en una sociedad. |
| 10 | Pasar plata entre cajas | Se elige un movimiento de Fudo sin resolver. |
| 11 | Sin movimientos para pasar | Dice qué cargar en Fudo. |
| 12 | Cierre: todo en orden | La caja local contra Fudo, como hoy, y la caja administración sin días en negativo. |
| 13 | Cierre: no se puede cerrar | La caja administración quedó en − $ 11.800,00 el 27/11 y cuatro formas de resolverlo. |

Un cobro a un cliente usa las mismas pantallas con otros textos: se recorre desde Inicio → Ver clientes → Coworking Ejemplo.

## Lo que cambia respecto de hoy

- **Ficha:** «Caja» se separa en caja local y caja administración. La pregunta de la caja pasa a estar primero, porque de ella depende si se escribe el importe.
- **Bandeja:** se usa «Corregir», que ya permite elegir la cuenta de un proveedor o un cliente. Se agrega llegar desde la ficha con la cuenta elegida, ordenar la lista de cuentas por grupos y mostrar cómo queda la deuda, con aviso si el pago es mayor.
- **Movimientos financieros varios:** deja de decir «Próximo».
- **Cierre:** se suma un control, «Caja administración sin días en negativo». Mira el saldo al terminar cada día, no solo el del 30. Al cargar un movimiento solo avisa; al cerrar, frena y no se acepta un motivo.

## Cómo se anota

| Caso | Debe | Haber |
|---|---|---|
| Pago desde la caja administración | Proveedor | 1.1.01.07 Caja administración |
| Pago de Fudo asignado en la Bandeja | Proveedor | 1.1.01.01 Caja local |
| El titular pagó un gasto (unipersonal) | Gasto | 3.1.01 Capital |
| Un socio pagó un gasto (sociedad) | Gasto | 1.1.04.x, cuenta de ese socio |
| Pase de la local a la administración | 1.1.01.07 Caja administración | 1.1.01.01 Caja local |
| Pase de la administración a la local | 1.1.01.01 Caja local | 1.1.01.07 Caja administración |

Un movimiento de Fudo se usa una sola vez: al resolverlo sale de la Bandeja y de la lista de pases. La plata del socio no cuenta como venta para el monotributo.

## A confirmar con Cristian

Está dibujada la opción recomendada de cada una.

1. **¿El negocio le devuelve la plata al socio?**
   - **No (dibujada).** Queda como plata que el titular puso en el negocio.
   - Sí. Cambian el resumen («el negocio se la debe») y la cuenta: Haber 2.1.06.03 Deudas con socios. Haría falta además cómo anotar la devolución.
   - Que pregunte cada vez. Se suma una pregunta en el estado 8.
2. **¿Hay que contar la caja administración para cerrar?**
   - **No (dibujada).** Alcanza con ver cuánto debería haber.
   - Escribir cuánto hay. El cierre suma un casillero y avisa la diferencia, sin frenar.
   - Contarla y explicar la diferencia. El cierre frena hasta explicarla, y hace falta que los arqueos distingan de qué caja son.
3. **¿Dónde se resuelve un pago hecho con la caja local?**
   - **En la Bandeja (dibujada).** La ficha lleva hasta el movimiento.
   - En la misma ficha. El estado 4 mostraría la lista de movimientos de Fudo para elegir uno ahí, sin pasar por la Bandeja.

## Queda a mano, sin dibujar

- Un movimiento de Fudo ya confirmado contra otra cuenta: se corrige con una reversa en el Libro diario.
- El saldo inicial de la caja administración. El estado 13 lo nombra como salida, pero su pantalla no está dibujada.
- El arqueo de la caja administración.
- Los préstamos formales, los dólares y los pases con bancos.
- Un socio que pone efectivo en la caja administración, sin pagar nada en particular. Ver la duda de abajo.

## Duda que cambia qué hace el sistema

**¿Un socio puede poner efectivo directo en la caja administración?** Sería una tercera acción en Movimientos financieros varios. No está dibujada porque el encargo pide dos. Sin ella, si la caja quedó en negativo porque un socio puso plata, hay que corregir ese pago y anotarlo como pagado por el socio, y el resto no se puede anotar desde esta pantalla.

## Datos inventados

Café Ejemplo es unipersonal y su titular es Ana Ejemplo. Todo pasa en noviembre de 2026.

- **Distribuidora Sur:** $ 128.700,00 − $ 45.000,00 de la caja administración − $ 28.700,00 de la caja local = $ 55.000,00.
- **Caja administración, estado 12:** $ 100.000,00 − $ 36.800,00 − $ 45.000,00 + $ 60.000,00 − $ 15.000,00 = $ 63.200,00. El día más bajo queda en $ 18.200,00.
- **Estado 13:** es el mismo mes con un pago más, de $ 30.000,00 el 27/11. Ese día queda en − $ 11.800,00 y el 30 en $ 33.200,00: termina el mes en positivo y frena igual.
- La caja local del cierre, $ 412.300,00, es un saldo de ejemplo. No sale de los movimientos que se ven.

## Cómo se comprobó

Se ejecutó en Chromium, con los datos inventados de arriba:

- **Los 13 estados, a 390 y 1280, en claro y oscuro (52 combinaciones):** sin desborde horizontal, identificadores repetidos, errores de consola ni pedidos de red. El contraste del contenido llega a 4,5:1.
- **Recorrido con los botones, a 390 y 1280:** pagos con las dos cajas, cobro asignado en la Bandeja, pago de un socio a un proveedor, pases en los dos sentidos, lista de pases vacía y los dos cierres. Los saldos dieron lo esperado al centavo.

No se probó en Firefox, Safari, un teléfono real ni con lector de pantalla. No se corrieron las pruebas de la app porque solo cambia documentación.

## Fuentes

Los estilos base son los de la maqueta de clientes y proveedores; lo nuevo está en `propio.css`. Las fuentes locales de `fuentes/` son las mismas de las otras maquetas (SIL OFL 1.1; ver `fuentes/LEEME.txt`).
