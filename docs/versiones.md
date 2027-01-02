# Versiones de FINPERZ ERP

- **Cómo se numera:** la 0.0.1 es todo lo que ya está en `main` al 24/12/2026 (`b6c64941`). Después, cada mejora visible para quien usa el sistema suma una versión nueva (0.0.2, 0.0.3…) y lo más nuevo va arriba.
- **Cuándo se anota:** cada versión lleva número, fecha y qué cambió en palabras simples, con su ficha o PR; se anota en el mismo PR que actualiza `docs/estado.md` (ver `docs/metodo.md`). Los cambios solo de documentación o pruebas no suman versión.
- **Cuándo se pasa a 0.1.0:** cuando el sistema empiece a usarse con datos reales; lo decide Cristian.

## 0.0.45 — 02/01/2027

Aviso y reversa personal cuando el negocio revierte un movimiento (ficha #518).

### Mis finanzas
- Si el negocio revierte un movimiento que ya tenías confirmado en «Mis finanzas», ves un aviso con el negocio, la fecha y el importe; tu lado personal no se cambia solo.
- El aviso permite revertir tu lado personal con confirmación en el mismo lugar y elegir la fecha de la reversa.

## 0.0.44 — 30/12/2026

Movimientos financieros varios y accesos desde el Cierre.

### Movimientos financieros varios
- «Movimientos financieros varios» ya está disponible en el menú: muestra lo anotado en el mes y lo que debería haber en Caja administración al terminar el mes.
- Desde ahí se carga la plata que puso un socio (pagó un gasto, pagó a un proveedor o puso efectivo en Caja administración) y se pasan movimientos de Fudo entre la caja local y la caja administración.
- Si el pago lo carga otra persona, no se muestra nada de «Mis finanzas»; si lo carga el titular con «Mis finanzas», se piden sus cuentas en pesos o se imputa a la inversión cuando la fecha es anterior al inicio.
- En el Cierre, los botones para pasar plata entre cajas y para cargar efectivo de un socio llevan a esas pantallas, con el formulario vacío.

## 0.0.43 — 30/12/2026

La caja local solo se mueve desde Fudo en los negocios con Fudo (ficha #519).

### Mis finanzas, Libro diario y cierre
- En un negocio con Fudo, «Mis finanzas», «Salida a una persona» y el Libro diario ya no mueven la caja local: para el efectivo fuera de Fudo, usá Caja administración.
- En Movimientos, la caja local deja de ofrecerse para cargar a mano en negocios con Fudo, pero sigue en el filtro para consultar el historial.

## 0.0.42 — 30/12/2026

Caja local, Caja administración en la ficha, la Bandeja filtrada y el Cierre (ficha #515).

### Ficha de clientes y proveedores
- Al registrar un pago o un cobro, primero se elige de dónde sale o dónde entra la plata. «Caja local» explica que se mueve desde Fudo y lleva a la Bandeja filtrada a los pendientes de la caja local, con un enlace para volver a la ficha.
- «Caja administración» muestra al costado cómo queda la caja con los movimientos del día. Si algún día queda en negativo avisa, pero deja guardar igual.
- El aviso de éxito informa también cuánto debería quedar en la caja administración.

### Cierre del mes
- El Cierre suma la tarjeta de Caja administración al último día del mes y el control obligatorio «Caja administración sin días en negativo».
- Si un día del mes quedó negativo, el cierre frena sin aceptar un motivo, muestra los movimientos del mes y los caminos para corregirlo con una reversa en la misma fecha.

## 0.0.41 — 29/12/2026

Elegir desde qué mes se cuenta el stock de una cuenta (ficha #508).

### Plan de cuentas
- Al crear una cuenta con stock, o cuando una cuenta empieza a llevarlo, elegís el mes entre los que siguen sin cerrar. Viene marcado el más viejo.
- Ves cuánto podés pasar de Mercaderías e insumos desde ese mes. Si hay compras anteriores que quedan enteras como costo, te avisa.
- Para pasar stock desde un mes, el anterior no puede tener stock sin contar. Si falta, te dice cuál contar.

## 0.0.40 — 29/12/2026

Ajustes de textos y restos de maqueta en Inicio, Bandeja, mapa y menú (ficha #506).

### Inicio
- Antes del primer movimiento, el botón deja lugar a «Importar desde Fudo» o «Cargar desde una planilla», según el negocio, y solo lo ve quien tiene permiso para importar.
- Los pendientes de la lista llevan un círculo en lugar de tilde y se distinguen también sin color.
- Ya no se muestran los textos de relleno de las fotos hasta que haya una imagen.

### Bandeja
- Después de confirmar un grupo, el aviso de pendientes usa la cantidad vigente, desaparece al resolver lo que queda y no nombra números si no queda nada.
- Las ventas con la propina sin revisar dicen «Falta revisar la propina: $ X» en lugar de «Sin cuenta propuesta».

### Mapa y menú
- Las etiquetas internas de recorrido salen de la pantalla: los controles que ya funcionan muestran su fuente y los demás dicen «Próximamente».
- Las conexiones automáticas del menú dicen «próximamente».
- Se corrigió el doble signo en «es un control de tu cierre: finperz compara».

## 0.0.39 — 29/12/2026

Arreglo de la pantalla «Por regla» de la Bandeja (ficha #504, defecto de #484).

### Bandeja
- En el celular, el pie del grupo queda debajo de la tabla y ya no tapa los movimientos: se ven las casillas y se pueden marcar y desmarcar.
- En la computadora, el pie queda fijo solo en los grupos largos, de más de 5 movimientos; en los cortos queda debajo de la tabla.

## 0.0.38 — 29/12/2026

Reiniciar la empresa (ficha #497, parte de #458). Solo para el ambiente de pruebas: viene apagado en la app y en la base. Apagado en la app, no se ve; apagado solo en la base, la portada avisa que no está habilitado y no deja seguir.

### Configuración
- La persona dueña encuentra «Reiniciar la empresa» al final de Configuración y elige: solo los movimientos o todo.
- Antes de confirmar ve cuánto sale de la app, qué va a tener que completar después y qué cambia en «Mis finanzas». Si todavía no guardó sus archivos de Fudo, no puede seguir.
- Para confirmar escribe el nombre del negocio, su contraseña (o vuelve a entrar con Google) y un código nuevo del autenticador.
- Si no se puede reiniciar, le muestra todos los motivos juntos. Si se corta la conexión, puede repetir el pedido sin reiniciar dos veces.

## 0.0.37 — 29/12/2026

Registrar cobros, pagos y compras o servicios sin pagar desde la ficha de cada cliente o proveedor (ficha #492, cierra las pantallas de #460).

### Clientes y proveedores
- En la ficha de un cliente registrás un cobro; en la de un proveedor, un pago o una compra o servicio que queda sin pagar.
- Mientras escribís ves cómo queda la cuenta. El cobro no se cuenta otra vez como venta, ni el pago otra vez como gasto.
- Podés cobrar o pagar una parte. Si el importe es más que la deuda, te avisa cuánto sobra y te pide confirmarlo: queda como saldo a favor.
- Si con la fecha elegida la cuenta queda a favor en algún momento, te lo avisa sin frenarte.
- Elegís entre las cajas, los bancos y la plata disponible de Mercado Pago, siempre en pesos. Lo que Mercado Pago todavía no acreditó no se ofrece.
- Si había saldo a favor, la compra sin pagar lo descuenta y te dice cuánto queda.
- Lo puede hacer quien tiene permiso para asentar. Los cobros con QR o tarjeta, los descuentos y los incobrables todavía no se registran desde acá.

## 0.0.35 — 29/12/2026

Cargar, desactivar y reactivar clientes y proveedores (ficha #491, parte de #460). Registrar cobros, pagos y compras sin pagar viene después.

### Clientes y proveedores
- Con el nombre alcanza para cargar a alguien: su cuenta corriente se crea sola en el Plan de cuentas. El CUIT es opcional; también podés anotar el contacto del cliente o qué le comprás habitualmente al proveedor.
- Si alguien está al día, lo podés desactivar desde su ficha. No se borra nada: la historia queda y lo reactivás cuando quieras.
- Si tiene movimientos pendientes en la Bandeja, te avisa que primero los resuelvas.
- Si la cuenta general tiene un saldo sin repartir por persona, te avisa antes de cargar a alguien nuevo.
- Si todos están desactivados, la lista lo dice y te deja verlos.
- Solo la persona dueña del negocio puede cargar, desactivar y reactivar.

## 0.0.34 — 28/12/2026

Confirmar juntos los pendientes de una regla (ficha #484, parte de #481).

### Bandeja
- Los pendientes que tomaron la cuenta de una regla se ven juntos en «Por regla»; el resto sigue en «De a uno».
- Después de enseñar una regla y cambiar los pendientes, ese grupo se abre solo para que lo revises.
- Ves cada movimiento antes de confirmar y podés destildar los que no van: quedan pendientes.
- Los que todavía no se pueden confirmar aparecen aparte, con el motivo, y no frenan al resto.
- «Resolver aparte» abre la tarjeta de siempre de uno frenado o destildado, para confirmarlo, corregirlo o asignarlo sin salir del grupo.
- Si son más de 50, se confirman por partes. Si la Bandeja cambió mientras decidías, no se confirma ninguno y te muestra lo nuevo.

## 0.0.33 — 28/12/2026

Clientes y proveedores, para consultar (ficha #490, parte de #460). Cargar personas y registrar cobros o pagos viene después.

### Inicio y menú
- Clientes y Proveedores están en Inicio y en Finanzas, también si todavía no cargaste ventas de Fudo. Los podés ocultar desde «Personalizar menú».
- Si la cuenta general tiene un saldo sin repartir por persona, te avisa y no lo suma al total.

### Clientes y proveedores
- Las listas muestran el total, quién debe, quién tiene saldo a favor y quién está al día, con buscador.
- La ficha de cada persona muestra sus movimientos y cómo fue cambiando el saldo.
- Los saldos a favor van aparte, sin restarse de lo que te deben o debés.

## 0.0.32 — 28/12/2026

La pantalla para contar el stock de fin de mes (ficha #485, parte de #459).

### Stock de fin de mes
- Cargás cuánto vale la mercadería que quedó en cada cuenta y la app calcula el costo del mes. Lo ves antes de guardar.
- Lo podés corregir mientras el mes siga abierto: se anula el ajuste anterior y se hace uno nuevo.
- Si contás antes de que termine el mes, o las compras cambian después de contar, te avisa para que lo revises.
- Entrás desde Inicio, desde Cierre y desde las cuentas con stock del Plan de cuentas.

### Cierre
- Te avisa si falta contar alguna cuenta o si hay que revisarla, sin frenarte.

## 0.0.31 — 28/12/2026

Los ajustes por conteo de stock en el Libro diario (ficha #474, parte de #459). La pantalla para contar viene después.

### Libro diario
- Los ajustes por conteo de stock aparecen con su nombre y podés filtrarlos.
- Un ajuste de stock no se revierte desde el Libro diario: se corrige volviendo a contar.

## 0.0.30 — 27/12/2026

Una regla nueva también para lo que ya está pendiente (ficha #471, parte de #458).

### Bandeja
- Al enseñar una regla en la Bandeja, ves qué otros pendientes coinciden y elegís si pasan a la misma cuenta.
- Los que cambian siguen sin confirmar, y los que están corregidos a mano no se tocan.
- Si decís que no, no cambia ninguno y la regla se usa desde la próxima importación.

## 0.0.29 — 27/12/2026

Cuentas de compras y gastos desde el Plan de cuentas (ficha #468).

### Plan de cuentas
- Agregás una cuenta de compras o gastos contestando qué estás pagando: la app sabe dónde crearla y te muestra un resumen antes.
- Si a fin de mes contás lo que quedó de una mercadería, se crean dos cuentas que trabajan juntas: una para las compras y otra para el stock.
- El Plan de cuentas muestra qué se paga con cada cuenta de egresos, y podés elegirlo en las que ya tenés.

## 0.0.28 — 27/12/2026

Empezar sin estar inscripto.

### Puesta en marcha
- Si todavía no estás inscripto en ningún impuesto, podés empezar igual: elegís «Todavía no estoy inscripto», abrís tu libro y registramos compras y ventas por el total.
- Cuando te inscribas, cargás tu CUIT, tu condición y desde cuándo rige. El Inicio te lo recuerda sin frenarte.

## 0.0.27 — 27/12/2026

Aviso de devolución limitada en «Mis finanzas» (ficha #401, parte B, PR #452).

### Mis finanzas
- Si un negocio arrancó debiendo más de lo que tenía, «Mis finanzas» te avisa en el retiro pendiente cuánto te queda puesto y hasta cuánto podés pedir hoy como devolución.
- Ese límite no impide retirar ganancias, y podés corregir la devolución antes de confirmar.
- Si lo que limita es tu inversión en «Mis finanzas», ese aviso no aparece: si pedís de más, se rechaza y se explica como siempre.

## 0.0.26 — 26/12/2026

Menos conexiones a la vez.

### Carga de la app
- La app usa menos conexiones a la vez, para que aparezca menos el cartel de error al cargar.

## 0.0.25 — 26/12/2026

Pases entre cuentas propias en el chat de «Mis finanzas».

### Mis finanzas
- El chat de «Mis finanzas» propone los pases entre tus cuentas, y vos los confirmás.
- Si el mensaje es dudoso, te avisa con un texto claro y no arma ninguna propuesta.
- Los gastos con tarjeta, los pagos de tarjeta, los ingresos y los gastos por transferencia siguen igual.

## 0.0.24 — 26/12/2026

Propinas: pregunta única, configuración y ocultamiento con propinas desactivadas.

### Propinas
- La pregunta «¿Tu negocio maneja propinas?» se responde una sola vez: aparece en el alta y, si queda pendiente, en Inicio para la persona dueña. Sin respuesta no se puede seguir en el alta.
- Configuración › Propinas permite activar o desactivar las propinas con confirmación, muestra el estado y el último cambio, y explica qué falta resolver si hay saldo o propuestas pendientes.
- Con las propinas desactivadas se ocultan sus tarjetas y cuentas de los selectores; en el detalle del día de Fudo se muestra una línea con la propina informada, sin frenar la venta ni preguntar.

## 0.0.23 — 26/12/2026

Detalle de la diferencia en «Mis finanzas» (ficha #400, parte B, PR #437).

### Mis finanzas
- Cuando una diferencia entre el negocio y «Mis finanzas» no se corrige sola, se muestra el detalle de cómo se arma el saldo de cada cuenta y el motivo real.
- Si la diferencia se explica por cargas a mano, el aviso dice en qué cuenta se cargaron; si hay varias cuentas, cada motivo nombra la suya.
- Si el detalle no cierra contra el saldo esperado, se muestran solo los dos saldos, sin el detalle.

## 0.0.22 — 26/12/2026

Stock inicial: el modo elegido se conserva tras un rechazo.

### Stock inicial
- Si el servidor rechaza el stock inicial (por ejemplo, porque faltan tus datos fiscales), queda marcado el modo que tenías abierto y se conservan los datos escritos para corregir y volver a enviar.
- Un doble envío no repite el guardado.

## 0.0.21 — 26/12/2026

Chat de «Mis finanzas» solo en pesos (ficha #425, PR #433).

### Mis finanzas
- El chat de «Mis finanzas» trabaja solo en pesos: si mencionás dólares o una cuenta en dólares, te avisa y no arma ninguna propuesta.
- Si el mensaje mezcla una cuenta en pesos y otra en dólares o no se entiende qué cuenta quisiste usar, te pide el nombre completo de una cuenta en pesos. Cargar movimientos en pesos sigue igual.

## 0.0.20 — 26/12/2026

Cargar la condición fiscal anterior desde Inicio del libro (ficha #395, parte B, PR #430).

### Inicio del libro
- En «Inicio del libro», si tu historia fiscal no cubre el día nuevo, podés cargar la condición anterior ahí mismo, sin perder los saldos que ya escribiste.
- Antes de guardar ves un resumen y a qué otros negocios alcanza. Una vez guardada, esa condición no se puede corregir ni borrar.
- Si cambia la forma de valuar el stock recontado (con o sin IVA), te avisa para que revises el total: no se cambia solo.
- Si en alguno de los días que sumás eras Responsable Inscripto, o hay una condición que el sistema no reconoce, te lo dice y no deja adelantar el inicio.

## 0.0.19 — 26/12/2026

Cuentas en dólares en «Mis finanzas» (ficha #408, PR #424).

### Mis finanzas
- Las cuentas en dólares de «Mis finanzas» muestran su saldo en US$ y, debajo, los pesos que representaban al cargar los movimientos, sin cambiar con la cotización del día.
- Al confirmar un ajuste de inversión, en «Cómo quedó tu patrimonio», el «Total en pesos» suma solo las cuentas en pesos. Las cuentas de otra moneda con saldo van aparte, en «Fuera del total en pesos».
- El control de ese cuadro también contempla las cuentas en dólares, con los pesos registrados al cargar.
- Las cuentas en dólares sin rol ni tipo de cuenta aparecen si tienen saldo; si son de pasivo, dicen «Saldo a pagar». «Saldos iniciales» y «Cargar movimiento» trabajan en pesos y avisan que las cuentas en dólares no se ofrecen ahí.

## 0.0.18 — 26/12/2026

Propinas de Mercado Pago en grupo desde la Bandeja de Fudo (ficha #369, parte 2, PR #423).

### Bandeja
- Desde «Lo frenado» se responden juntas las propinas de Mercado Pago que esperan revisión: se eligen de a una o todas juntas, hasta 500 por vez. Ninguna viene marcada.
- Las que no se pueden responder juntas quedan aparte, y las que no se registran se informan sumadas por medio de pago.
- Con «No sé / no» quedan pendientes y sus días siguen frenados. Si algo cambió mientras se miraban, no se guarda nada y se muestran los datos nuevos.

## 0.0.17 — 26/12/2026

Aviso antes de cargar el stock o cambiar el inicio del libro si falta anotar algo en «Mis finanzas» (ficha #400, parte A, PR #421).

### Stock inicial e Inicio del libro
- Si falta anotar algo de tu negocio en «Mis finanzas», la app te lo avisa y te lleva a confirmarlo antes de cargar el stock o cambiar el inicio del libro.

## 0.0.16 — 26/12/2026

Bandeja de Fudo: abrir un día, ver lo frenado por motivo y confirmar el resto (ficha #369, parte 1, PR #413).

### Bandeja
- Cada día de ventas de Fudo se abre desde la bandeja: muestra sus ventas, el total de cada medio de pago con su cuenta y las propinas. Dos clientes en cuenta corriente se ven por separado, también en el recuadro previo al sí.
- «Lo frenado» agrupa los días por motivo: medio sin asignar, propina sin revisar, cliente sin elegir, venta en revisión y desvío de Mercado Pago o posible cruce.
- Si una venta está en revisión, se puede confirmar el resto del día y esa venta queda aparte. Hasta resolverla, el mes no se puede cerrar.
- Un día con desvío de Mercado Pago se confirma de a uno, con un sí aparte después de ver los números. Si algo cambió mientras se miraba, no se registra nada y se muestran los datos nuevos.
- Las ventas y anulaciones sueltas de Fudo que están listas ofrecen «Ver el día», sean del mes que sean, en lugar de confirmar el día sin mostrarlo.

## 0.0.15 — 26/12/2026

Botones principales de «Mis finanzas» en color, como en el resto de la app (ficha #407, PR #418).

### Mis finanzas
- Los botones principales de «Mis finanzas» se ven en color, como en el resto de la app.

## 0.0.14 — 25/12/2026

Efectivo en otras monedas en dólares: carga manual con cotización, salida frenada, moneda visible y avisos (fichas #371, #380 y #381, PR #410).

### Carga manual en dólares
- En la cuenta en dólares, la carga manual pide el importe en USD y muestra la cotización BNA vendedor del día, con tipo, fecha y origen, y el equivalente en pesos antes de guardar. Sin cotización para ese día no se registra el movimiento y se puede cargar la cotización manual; solo la persona dueña la carga o la cambia. Los asientos ya registrados conservan la cotización con la que se cargaron.
- Vender o pagar con dólares todavía no está disponible: la pantalla lo avisa, no muestra cotización ni equivalente y no deja guardar. Tampoco se pueden pasar a otra caja ni depositar.
- Si «Efectivo en otras monedas» ya tiene movimientos en pesos, queda en pesos y el dueño puede crear «Efectivo en dólares» desde el Plan de cuentas. Cada cuenta tiene una sola moneda.

### Moneda visible y avisos
- El Plan de cuentas, el Libro mayor y los selectores muestran la moneda de cada cuenta; el mayor muestra los importes en USD y su equivalente en pesos.
- En el detalle del asiento del Libro diario se ve el importe original en dólares y la cotización usada.
- Configuración de Fudo avisa que las cuentas en dólares no se pueden elegir como destino de medios de pago; la bandeja y la salida a una persona también indican que solo usan cuentas en pesos.

## 0.0.13 — 25/12/2026

Cierre del mes: descartar un cierre preparado (ficha #364, PR #403).

### Cierre del mes
- Solo la persona dueña puede descartar un cierre preparado que todavía no se aprobó, aunque falte el stock inicial o haya un mes anterior pendiente; el botón no aparece para el contador ni para asistentes o procesos.
- No se toca ningún movimiento, saldo ni stock: el mes sigue abierto y se muestran los otros meses preparados.
- Queda registrado quién descartó, cuándo, el libro y el mes, y quién, cuándo y por qué canal había preparado el pedido.
- Repetir el descarte no duplica registros; si el pedido cambió, pide mirar de nuevo; si el pedido ya no existe, aprobar avisa «Este pedido de cierre ya no existe. Volvé a prepararlo.».

## 0.0.12 — 25/12/2026

Inversión en Mis finanzas: antes → después, confirmación y avisos (ficha #374, PR #406).

### Mis finanzas
- La pantalla muestra la inversión del negocio antes y después, con la fecha del asiento y la contrapartida. Solo la persona titular la ve y la confirma; no se registra nada hasta marcar la casilla y confirmar.
- Si el capital del negocio queda negativo, lo avisa y deja registrar la inversión igual. Si hay una diferencia que no se corrige sola, muestra los importes y el motivo sin botón de corrección.
- Al confirmar se ve el resultado y «Cómo quedó tu patrimonio»: cuentas en pesos, «Total en pesos» y, cuando cierra, patrimonio inicial + ganancias de negocios.

## 0.0.11 — 25/12/2026

Bandeja de ventas de Fudo agrupada por día, elegir días y confirmar en lote (ficha #368).

### Bandeja
- Las ventas de Fudo pendientes se agrupan por día: días listos con ventas, total y desglose por medio de pago, y días frenados con todos sus motivos. Gastos y movimientos de caja siguen en sus tarjetas, como hoy.
- Se eligen días sueltos o con «Seleccionar todos los días listos» (pasa a «Quitar selección» cuando están todos); nunca se eligen días frenados. Los totales de la selección los calcula el servidor al tildar o destildar. Las ventas con medios mezclados y las anulaciones siguen pidiendo revisión.
- Antes del sí se muestran días, ventas y anulaciones, total, asientos, total por medio con la cuenta de destino, total por canal y propinas aparte. Si hay días seleccionados fuera de la vista, la casilla arranca vacía, se vacía si cambia la selección y el botón queda deshabilitado hasta marcarla.
- Si el lote cambió mientras se miraba, no se confirma nada y se muestran los totales nuevos antes de otro sí. El resultado informa días y ventas confirmados y los días que siguen pendientes con sus motivos.
- Se retiró de la pantalla la confirmación en lote por mes.

## 0.0.10 — 25/12/2026

Inicio del libro: pantalla para adelantar la fecha de inicio del negocio (ficha #389, PR #393).

### Inicio del libro
- Configuración suma «Inicio del libro», solo para la persona dueña: se elige una fecha anterior, se vuelven a cargar los saldos y el stock, y se revisa todo antes de confirmar.
- La pantalla avisa si faltan dólares o su cotización, si cambia la condición fiscal, si Mis finanzas tiene un mes cerrado o si el cambio está bloqueado; si se corta la conexión, reintentar no duplica el cambio.

### Fudo
- En las ventas de Fudo, las propinas con efectivo, tarjeta, delivery, transferencia o banco se informan aparte y ya no frenan la confirmación del día; las de Mercado Pago siguen pidiendo revisión (ficha #366, PR #391).

## 0.0.9 — 25/12/2026

Configuración de Fudo: nombre nuevo, pendientes primero y guía de destino.

### Configuración de Fudo
- «Medios de pago» pasa a llamarse «Configuración de Fudo» en el menú, el título, los enlaces y los avisos; la clave interna del menú se conserva y la dirección anterior redirige conservando los parámetros.
- Primero aparecen los medios que faltan asignar, con cuántas ventas y cuántos días frenan en la bandeja. Al asignarlos dejan de figurar como pendientes.
- La guía de destino usa el tipo de cuenta (nunca un código fijo) y mira primero si la cuenta es la «a acreditar» o la «disponible» de una billetera de Mercado Pago.
- Si una billetera o tarjeta va a una cuenta disponible, se muestra un aviso claro y se puede guardar igual. Cambiar el destino de un medio no toca los asientos confirmados.

## 0.0.8 — 24/12/2026

Arqueo de caja: recordatorio para contar sin las propinas en efectivo (ficha #365, PR #376).

### Arqueos de caja
- Junto al campo «Efectivo contado» se lee: «Contá sin las propinas en efectivo: no se registran en el libro. Si quedaron en el cajón, apartalas antes de contar.» (ficha #365, PR #376).
- El recordatorio queda asociado al campo para lectores de pantalla y se ve completo en el celular, en claro y oscuro (ficha #365, PR #376).
- No aparece en Mis finanzas y no cambia el cálculo de la diferencia, el motivo, los permisos ni ningún asiento (ficha #365, PR #376).

## 0.0.7 — 24/12/2026

Fudo: las filas anteriores al inicio del libro se saltean y se avisan, sin frenar el resto del archivo (ficha #331, PR #337).

### Importar Fudo
- En Ventas, Gastos y Movimientos de caja, las filas con fecha anterior al inicio del libro ya no frenan el archivo: se saltean, no se cargan y el resto sigue igual (ficha #331, PR #337).
- El resultado avisa cuántas filas quedaron afuera, de qué días y cuánto suman en pesos, con el texto «quedan cubiertas por los saldos de apertura», separado del aviso de mes cerrado (ficha #331, PR #337).
- Si todo el archivo es anterior al inicio del libro, se avisa con claridad, sin error, no se crea ninguna propuesta y no se registra la importación (ficha #331, PR #337).
- Repetir el mismo archivo conserva el aviso (ficha #331, PR #337).

## 0.0.6 — 24/12/2026

Versión visible en la app, «Mis finanzas» en la cabecera y retoques del Plan de cuentas (ficha #327).

### Menú, Mis finanzas y Plan de cuentas
- Al pie del menú se ve la versión vigente; al tocarla se abre «Qué cambió» con las últimas cuatro versiones en palabras simples. Cierra con la X, «Cerrar», Escape o tocando afuera, y el foco vuelve al botón (ficha #327).
- «Mis finanzas» pasa a la cabecera, al lado de «Salir», en computadora y en el celular; deja de flotar y de tapar contenido (ficha #327).
- En Plan de cuentas, el botón «Nueva cuenta por tipo» queda alineado con el título en computadora y a ancho completo en el celular (ficha #327).
- Plan de cuentas avisa cuántas cuentas desactivadas quedan ocultas; el aviso desaparece al marcar «Ver desactivadas» y no se muestra si no hay ninguna (ficha #327).

## 0.0.5 — 24/12/2026

Fudo: los archivos grandes se importan mucho más rápido (ficha #319, PR #324).

### Importar Fudo
- Un archivo de 5.000 renglones pasa de unos 30 segundos a unos 3 (medido en base local, no en la versión publicada) (ficha #319, PR #324).
- Si algún renglón no se pudiera cargar, se frena la carga completa y muestra un error; no queda nada a medias (ficha #319, PR #324).
- Aviso más claro cuando todo lo nuevo cae en meses cerrados: «Todos los renglones nuevos del archivo pertenecen a períodos cerrados. No se importó ningún renglón nuevo.» (ficha #319, PR #324).

## 0.0.4 — 24/12/2026

Fudo: importar por pasos, Ventas → Gastos → Movimientos de caja (ficha #310, PR #322).

### Importar Fudo
- Importar Fudo va en tres pasos (Ventas, Gastos y Movimientos de caja) con un resumen final que dice qué entró y qué falta resolver, y lleva a la bandeja (ficha #310, PR #322).
- Se puede saltear un paso o volver a uno anterior. Al saltear, avisa qué queda incompleto, salvo que ya haya algo importado de ese archivo para el mes (ficha #310, PR #322).
- Si el archivo es de otro paso, dice en cuál va; si no parece de Fudo, lo avisa (ficha #310, PR #322).
- Si se corta la conexión, reintentar el mismo archivo no lo carga dos veces (ficha #310, PR #322).
- Quien tiene acceso de solo lectura ve una explicación en lugar del formulario (ficha #310, PR #322).

## 0.0.3 — 24/12/2026

Fudo: pagos ya cargados, solo entran los nuevos y se muestran las diferencias (ficha #312, PR #317).

### Importar Fudo
- Si un archivo de Fudo trae ventas, gastos o movimientos que ya estaban cargados, entran solo los nuevos y la pantalla dice cuántos ya estaban (ficha #312, PR #317).
- Si un pago ya cargado cambió o se canceló en Fudo después de cargado, no se carga ni se toca y se muestra para revisar (ficha #312, PR #317).
- Si una venta ya tenía una anulación cargada y llega otra anulación distinta en un archivo posterior, tampoco entra y se avisa para revisarla; si la venta no tenía una anulación cargada, la anulación nueva entra (ficha #312, PR #317).

## 0.0.2 — 24/12/2026

Plan de cuentas en Configuración y alta de cuentas desde ahí (ficha #305, PR #316).

### Menú y Plan de cuentas
- «Plan de cuentas» pasa a Configuración y queda siempre visible: no se ofrece en «Personalizar menú» ni se puede ocultar; una empresa que lo tenía oculto lo vuelve a ver (ficha #305, PR #316).
- «Nueva cuenta» sale del menú, para todos (ficha #305, PR #316).
- Las cuentas se agregan desde Plan de cuentas: con «+ Agregar cuenta» en cada rubro (alta libre) o con «Nueva cuenta por tipo» (alta guiada por tipo, solo para la persona dueña); al terminar o cancelar se vuelve a Plan de cuentas (ficha #305, PR #316).

## 0.0.1 — 24/12/2026

Primera versión anotada. Resume lo que está mergeado en `main` al 24/12/2026 (`b6c64941`), por módulo. Las pruebas y ejemplos del proyecto usan datos inventados.

### Acceso, empresas y permisos
- Se entra con correo y enlace, y después hace falta el código de seis dígitos del autenticador (segundo factor obligatorio) (R0-0, PR #65). «Ingresar con Google» se puede habilitar y mantiene el segundo factor (ficha #129, PR #139).
- El alta es solo por invitación o lista de autorizadas: nadie crea una cuenta nueva sin estar habilitado (ficha #130, PR #138).
- Una persona puede tener varias empresas, cada una con su libro y su plan de cuentas; el selector de empresas permite cambiar de negocio y conserva la pantalla actual (ficha #191, PR #194; PR #249).
- El profesional vinculado (contador o asesor) se invita por correo y tiene permisos separados para confirmar propuestas y aprobar el cierre; si no tiene permiso de aprobar, ve el negocio pero no puede cerrar el mes (PR #66, #67).
- Las finanzas personales quedan aparte del negocio: el contador no ve el libro personal (ficha #92, PR #141).

### Puesta en marcha
- Cuestionario guiado en siete pasos: quién sos y profesionales, finanzas personales, tu negocio y datos fiscales, tu estructura (locales, punto de venta, bancos, billeteras, tarjetas, cobros y delivery), mapa de cobro, stock inicial y primer día (R0, PR #66, #67, #69, #71, #72, #73, #150, #153).
- Al terminar crea el negocio, su libro y el plan de cuentas de gastronomía; en la apertura registra un solo asiento que cuadra los saldos iniciales, las tarjetas (con sus cuotas pendientes), las cuentas de socios y el stock. Si no cuadra, no abre y dice cuánto falta o sobra (PR #72, #150, #153).
- Las cuentas en dólares usan la última cotización BNA vendedor disponible de hasta siete días antes del arranque, y guardan la fecha y la fuente (PR #151).
- Al registrar un retiro de una persona se pregunta si es retiro, préstamo o sueldo, y los retiros quedan separados por persona (fichas #133 y #134, PR #147, #148).
- El asiento de apertura no se revierte: se corrige con un asiento de ajuste (R0-F, PR #73).

### Inicio, menú y navegación
- Inicio con tarjetas y gráficos: ventas del mes contra el mes anterior (sin propinas), resultado del mes, propinas, ticket promedio, ventas por día, por canal, por medio de pago, por franja horaria y estado del cierre. Las tarjetas se pueden agregar, quitar, mover, cambiar de ancho y restablecer; la personalización se guarda por persona y negocio (ficha #89, PR #136; PR #248).
- Si no hay ventas o faltan datos, el Inicio lo muestra con un estado claro en lugar de números vacíos (PR #248).
- Menú lateral por secciones, con contador de pendientes de la Bandeja y marca de la pantalla actual (ficha #190, PR #192; PR #183, #249).
- «Personalizar menú» (solo la persona dueña) oculta o muestra ítems para toda la empresa; las secciones fijas no se ocultan (fichas #244 y #245, PR #250, #252).
- Los destinos que todavía no tienen pantalla se ven como «Próximo», en gris y sin ser clicables; Conectores avisa que todavía no hay conexiones automáticas (PR #192, #249).
- En el celular el menú se abre con un botón, la tabla de asientos se muestra como tarjetas y «Mis finanzas» queda debajo del contenido (fichas #198, #203, #207, PR #199, #211, #212).

### Bandeja de revisión
- Los archivos importados no escriben en el libro: crean propuestas en la Bandeja. Ahí se revisan, se corrige la cuenta, se enseña una regla (por proveedor o por texto del comentario), se confirma o se descarta. El menú muestra cuántas propuestas esperan revisión (ficha #87, PR #115; PR #226).
- Los avisos de Mercado Pago sobre diferencias entre cobros y ventas de Fudo se muestran en solo lectura; no bloquean el cierre ni cuentan como propuestas pendientes (PR #112, #115, #163).
- Los resúmenes diarios de ventas de Fudo se confirman día por día o en lote para los días sin observaciones; si quedan días en otras páginas, se avisa antes de confirmar (ficha #166, PR #169; PR #217, #226).
- Los lotes importados desde planilla se revisan por filas: se elige cuenta, sucursal, turno y compra común con su motivo, se puede descartar una fila y se confirma el lote completo o no se confirma nada. Se permiten pases entre cuentas propias (fichas #221, #236, #287, PR #233, #253, #273, #290).

### Movimientos (Libro diario)
- Lista de asientos con filtros por fecha, cuenta, origen, texto, sucursal, turno y compras comunes; paginación de 50 por página con totales globales (ficha #88, PR #118; ficha #216, PR #217; PR #270, #276).
- Cada asiento muestra sus renglones, el archivo y la línea de origen si vino de una importación, y quién lo confirmó (ficha #88, PR #118; PR #128, #270).
- Se puede cargar un movimiento a mano con fecha, motivo y renglones que suman igual en el debe y en el haber, y corregir con una reversa. Un asiento registrado no se edita ni se borra (ficha #88, PR #118; F1-04, PR #40).
- Si hay sucursales o turnos cargados, muestra sucursal, turno y marca de compra común, permite filtrar lo que falta asignar y cambiar esos datos mientras el mes está abierto (fichas #267 y #271, PR #270, #276; ficha #261, PR #263).

### Libro mayor
- Saldo de una cuenta por mes: saldo anterior, debe, haber, saldo por día y saldo al cierre, respetando si la cuenta es deudora o acreedora. Un saldo contrario se ve en rojo; el detalle muestra el nombre original si la cuenta fue renombrada (ficha #88, PR #118; ficha #125, PR #127).
- El mayor de una cuenta agrupadora incluye las cuentas que tiene debajo. Se llega desde el Plan de cuentas y desde las cifras del Resultado (PR #302, #283).

### Resultado (Estado de resultados)
- Resultado de un mes o de varios meses en columnas, con filtros por sucursal y turno. Renglones: A Ingresos netos, B Utilidad bruta, C EBITDA, D Utilidad operativa, E Utilidad neta normal y F Utilidad neta con extraordinarios; los porcentajes se calculan sobre los ingresos netos de cada columna. «Ingresos antes de deducciones» es informativo (fichas #260 y #268, PR #264, #272; ficha #241, PR #247).
- Lo cargado como «Total» es común a todos los locales: se reparte según las ventas de cada mes y, si un mes no tuvo ventas, en partes iguales con un aviso visible. Al cerrar el mes se guarda qué sucursales y turnos contaban (fichas #254, #256 y #260, PR #255, #259, #264).
- Muestra «Quién aporta a la utilidad neta», «De dónde sale la parte de lo común», las compras comunes y lo que quedó «Sin repartir». Al mirar por sucursal o turno, cada renglón se puede abrir para ver cuánto es propio y cuánto es parte de lo común (fichas #278 y #279, PR #281, #283).
- Las propinas se muestran aparte, porque no son venta y no suman al resultado: «Quedaba de antes», «Cobradas», «Repartidas» y «Pendiente de repartir», como saldo corrido que conserva los saldos negativos (decisión del 23/12/2026, ficha #285, PR #288).
- Avisos del mes: propuestas pendientes, mes cerrado sin guardar sus sucursales y turnos, ventas sin turno, falta asignar sucursal, cargas sociales o amortizaciones sin cargar, cuentas sin renglón y ventas netas no positivas (PR #272, #283).

### Plan de cuentas
- Pantalla «Plan de cuentas», en Contabilidad y reportes en la 0.0.1, que se puede ocultar con «Personalizar menú»: árbol completo por rubro, búsqueda por código o nombre, filtro «Ver desactivadas» (desmarcado por defecto), detalle de cuentas y de rubros, marcas (Propia, Inactiva, Protegida), renglón del Resultado y enlace al Libro mayor (fichas #299 y #300, PR #302, #309).
- Solo la persona dueña puede renombrar, desactivar, reactivar y agregar cuentas; el resto ve la pantalla en solo lectura y la API rechaza las acciones (ficha #300, PR #309).
- Renombrar conserva código, historial y nombre original. Desactivar pide confirmación y explica el motivo cuando no se puede. Reactivar conserva código, nombre, renglón y rol, no exige saldo y no reactiva el rubro de arriba. Agregar solo se ofrece en rubros que lo permiten, con código estimado y renglón heredado del rubro; los rubros con alta por tipo llevan a «Nueva cuenta» (PR #309).
- Reglas de protección: las cuentas mínimas no se renombran ni se desactivan; otras cuentas del plan base con rol se pueden renombrar pero no desactivar; una cuenta con cuentas activas debajo no se desactiva en ningún nivel; una cuenta de ingreso o gasto se desactiva si no tiene movimientos en meses abiertos ni una propuesta pendiente o regla activa que la use, aunque tenga saldo; activo, pasivo y patrimonio siguen exigiendo saldo cero; una cuenta inactiva no acepta reversas hasta reactivarla (fichas #296, #300 y #304, PR #298, #309, #308; decisiones del 23/12/2026).

### Cierre del mes
- Pantalla «Cierre del mes»: corre los controles y muestra «Listo para aprobar» o lo que falta. Compara la caja del libro contra Fudo día por día (si hay diferencia, muestra el primer día y sus renglones), las ventas del libro contra Fudo sin propinas, que la Bandeja esté vacía y que los arqueos con diferencia tengan motivo (ficha #90, PR #140).
- Aprueba y bloquea el mes la persona dueña o quien tenga permiso para aprobar el cierre, con su código del autenticador. La IA puede preparar el pedido, pero nunca aprobarlo. El mes cerrado no acepta altas, cambios ni bajas, y los cierres se aprueban en orden desde el mes de arranque (ficha #90, PR #140; F1-05, PR #41).

### Arqueos de caja
- Pantalla «Arqueos de caja»: se cuenta el efectivo de Caja y se compara con el saldo del libro a esa fecha. Muestra si falta o sobra; si hay diferencia, pide un motivo obligatorio (hasta 300 caracteres) y registra el asiento en Diferencias de caja contra Caja. Si cuadra, no genera asiento (ficha #165, PR #168).
- Se listan los arqueos del mes. Quien no tiene permiso para confirmar propuestas puede consultarlos, pero no cargar arqueos nuevos (PR #168).

### Importar Fudo
- Pantalla «Importar Fudo»: se elige un archivo Excel `.xlsx` de Ventas (hojas Ventas, Pagos y Propinas), Gastos (hojas Gastos y Pagos) o Movimientos de caja. El lector usa reglas fijas, sin IA; repetir el mismo archivo no duplica nada (fichas #85 y #86, PR #93, #106).
- Lo importado queda como propuestas en la Bandeja. El resultado informa propuestas creadas, clasificadas, pagos divididos, ventas canceladas omitidas, gastos «A pagar» y propinas detectadas; los días de meses cerrados se rechazan y se listan con su motivo; los medios de pago nuevos quedan esperando asignación en Medios de pago (PR #93, #106).
- La pantalla «Productos» lista los productos del negocio y permite revisar si un producto sugerido por Fudo es combo o no, para quien tiene permiso de confirmar propuestas (ficha #96, PR #98).

### Importar movimientos desde planilla
- Pantalla en cuatro pasos: subir archivo, asociar columnas, vista previa e importar. Acepta CSV o Excel `.xlsx` de hasta 5 MB, permite elegir la hoja, indicar si la primera fila son datos o títulos y descargar una plantilla CSV (fichas #218 y #220, PR #223, #224, #232).
- Datos obligatorios: fecha, motivo, importe y cuenta de dinero. Opcionales: sucursal, turno, «¿Es compra común?» y «Por qué es común». Cada columna del archivo se usa una sola vez (ficha #286, PR #289).
- La vista previa muestra las filas con sus problemas y repetidas; lo válido se importa a la Bandeja para revisar y confirmar. Una fila cuenta como repetida solo si la anterior sigue vigente; una compra común se marca solo en mercadería y el motivo es obligatorio cuando se elige (fichas #219, #221, #236 y #266, PR #225, #233, #253, #273; PR #290).

### Mis finanzas (personal)
- Botón flotante «Mis finanzas» en todas las pantallas (oculto en ingreso, segundo factor y la propia pantalla). Es un espacio personal aparte del negocio; si no se activó, se activa explícitamente y crea el libro personal y sus cuentas (ficha #92, PR #141).
- Tres secciones: «Mis cuentas», «Categorías de gasto» y «Presupuesto». Se cargan gastos, ingresos, pagos de tarjeta y movimientos entre cuentas a mano, saldos iniciales y cuentas nuevas (banco, billetera, tarjeta, inversión o préstamo); el presupuesto mensual muestra el uso por categoría (PR #141).
- La carga por chat propone un movimiento y la persona lo confirma o lo descarta. Las operaciones entre el negocio y la persona quedan vinculadas para no contar dos veces la misma plata. En pantalla no aparecen códigos ni palabras contables (PR #141).

### Configuración
- **Medios de pago:** lista los medios que vienen de Fudo, marca cuáles esperan asignación y cuántos renglones de la Bandeja dependen de ellos; se asigna cada uno a una cuenta, a cuenta corriente de clientes o a consumo interno al costo, con canal Salón o Delivery. También se agregan medios nuevos (fichas #85 y #86, PR #93, #106).
- **Sucursales y turnos:** se agregan, editan, desactivan y reactivan sucursales y turnos con horario (sin superponer, también pueden cruzar la medianoche); cada caja de Fudo se asigna a una sucursal y un turno. Lo inactivo conserva su historia y no se ofrece en movimientos nuevos (fichas #254 y #257, PR #255, #262).
- **Nueva cuenta:** alta guiada por tipo (bancos, billeteras, Mercado Pago, clientes, delivery y otros); el sistema asigna rubro y código, se elige nombre y moneda ARS o USD. En billeteras de Mercado Pago crea el par de cuentas (disponible y a acreditar) y permite marcar «Cobra con QR o Point» (fichas #100 y #105, PR #104, #107).
- **Personalizar menú:** la persona dueña elige qué ítems se ven en el menú de toda la empresa (ficha #244, PR #250, #252).

### Asistentes de IA y API
- La app, la API REST y el servidor MCP usan las mismas reglas, permisos y auditoría. El asistente entra por MCP con una credencial propia por sujeto, creada con segundo factor, que vence a los 30 días por defecto (máximo 90) y se puede revocar; sus actos quedan registrados como hechos por IA en nombre de una persona (fichas #32 y #91, PR #46, #146).
- Por MCP puede consultar saldos, pendientes de cierre, propuestas y productos; preparar el cierre para que lo apruebe una persona; confirmar propuestas que salgan de reglas aprobadas si la llave de IA del libro está prendida; importar archivos de Fudo (Ventas, Gastos o Movimientos de caja), que crean solo propuestas en la Bandeja y nunca asientos; y confirmar el resumen diario de ventas de Fudo solo si el dueño le dio permiso a ese agente para esa tarea y todos los controles del día cuadran al centavo (PR #46, #146).
- Lo reservado a personas se rechaza por MCP: aprobar el cierre, cambiar la llave de IA, aprobar reglas, registrar asientos, importar planillas, reportes de Mercado Pago, el catálogo de productos de Fudo u otros archivos, y las demás acciones reservadas a personas (PR #46, #146). Un asiento registrado no lo edita ni lo borra nadie, tampoco por MCP: se corrige solo con su reversa (G1).

### Copias de seguridad
- Tareas automáticas para copiar la base diariamente cifrada fuera de Supabase (en un destino compatible con S3) y para restaurar la última copia cada semana en una base vacía y comparar los saldos de todas las cuentas. Quedan inactivas hasta que se cargan los secretos correspondientes (F1-08, PR #48; ver `docs/operacion/copias.md`).

### Debajo de todo
- Los importes se guardan en centavos enteros y con su moneda; las operaciones en dólares guardan su cotización y su equivalente en pesos, con un único redondeo al centavo (F1-03, PR #38).
- Un asiento siempre tiene que cuadrar debe y haber, no se edita ni se borra y se corrige con una reversa; los meses cerrados están bloqueados; las operaciones son atómicas y repetir el mismo envío no duplica nada; los permisos los controla la base y cada asiento guarda quién lo hizo y por qué canal (F1-02 a F1-07, PR #36, #38, #40, #41, #44, #46).
