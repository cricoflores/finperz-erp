# Estado del proyecto (traspaso)
- **Actualizado:** 02/01/2027, tras sumar el aviso y la reversa personal en «Mis finanzas» cuando el negocio revierte un movimiento (versión 0.0.45), Movimientos financieros varios y los accesos desde el Cierre (versión 0.0.44), cerrar la caja local en «Mis finanzas», «Salida a una persona» y el Libro diario de los negocios con Fudo (versión 0.0.43), sumar la caja local y la caja administración en la ficha, la Bandeja filtrada y el control del cierre (versión 0.0.42), la elección del mes desde el que se cuenta el stock de una cuenta (versión 0.0.41), los ajustes de textos y restos de maqueta en Inicio, Bandeja, mapa y menú (versión 0.0.40), corregir el pie de los grupos «Por regla» en el celular y en los grupos cortos (versión 0.0.39), sumar la pantalla para reiniciar la empresa, solo para el ambiente de pruebas (versión 0.0.38), los cobros, pagos y compras sin pagar desde la ficha (versión 0.0.37), el alta, la desactivación y la reactivación de clientes y proveedores (versión 0.0.35), la confirmación por regla en la Bandeja (versión 0.0.34), las listas y fichas de clientes y proveedores (versión 0.0.33), la pantalla del conteo de stock de fin de mes (versión 0.0.32), los ajustes por conteo de stock en el Libro diario (versión 0.0.31), la aplicación de una regla a los pendientes de la Bandeja (versión 0.0.30), las cuentas de compras y gastos en el Plan de cuentas (versión 0.0.29), la opción de empezar sin estar inscripto (versión 0.0.28), el aviso de devolución limitada en «Mis finanzas» (versión 0.0.27), el uso de menos conexiones a la vez (versión 0.0.26), el chat de «Mis finanzas» con pases entre cuentas propias (versión 0.0.25), las propinas con pregunta única, configuración y ocultamiento (versión 0.0.24), el detalle de la diferencia en «Mis finanzas» (versión 0.0.23), el stock inicial que conserva el modo tras un rechazo (versión 0.0.22), el chat de «Mis finanzas» solo en pesos (versión 0.0.21), la condición fiscal anterior en Inicio del libro (versión 0.0.20), las cuentas en dólares en «Mis finanzas» (versión 0.0.19), las propinas de Mercado Pago en grupo en la Bandeja de Fudo (versión 0.0.18), el aviso de lo que falta anotar en «Mis finanzas» antes de cargar el stock o cambiar el inicio del libro (versión 0.0.17), el detalle del día y lo frenado en la Bandeja de Fudo (versión 0.0.16), los botones principales de «Mis finanzas» en color (versión 0.0.15), efectivo en dólares (versión 0.0.14), descartar un cierre preparado (versión 0.0.13), Inversión en Mis finanzas (versión 0.0.12) y la Bandeja de Fudo por día (versión 0.0.11; la 0.0.10 corresponde a Inicio del libro).

- **Para qué sirve:** una sesión nueva lee **esto primero** y retoma sin el historial del chat. Después lee `CLAUDE.md`, `docs/equipo.md`, `docs/metodo.md` y `docs/decisiones.md`.

## Dónde estamos
- **Fase 1** cerrada (`docs/cierres/fase-1.md`).
- **Fase 2** (`docs/vision/fase-2.md`):
  - **R0** completa, con la reversa de apertura 1/3 a 3/3 (#155, #158, #160) y el #57 cerrado.
  - **R1 y R1b**: todas las fichas mergeadas (#85 a #92; #141 es el PR de la ficha #92).
  - **R1.1** completa: arqueo web (#165, PR #168), set de prueba Fudo (#164, PR #167) y confirmación en lote (#166, PR #169).
  - **R1.4** (importar movimientos desde planilla): completa. Lectores CSV y Excel (#218, PR #223 y #224), motor/base con repetidas y mes cerrado (#219, PR #225), pantalla de importación, vista previa y menú (#220, PR #232), lote en la bandeja, pases y confirmación por lote (#221, PR #233) y reintento, clave de la segunda tanda y orden de bloqueos (#236, PR #253) mergeados.
- **Estado de resultados por sucursal y turno (#238, cerrada):** partición completa y mergeada, con propinas como saldo corrido (#285).
- **Plan de cuentas (#294, cerrada):** completa y mergeada: maqueta (#295), parte A base, motor y API (#296, PR #298, `a77bc524`), parte B pantalla de lectura y menú (#299, PR #302, `6421ec9c`) y parte C acciones del dueño (#300, PR #309, `b6c64941`); la regla de rubros con cuentas activas quedó en #304 (PR #308, `2b0f2d93`).
- **Fudo por pasos (#306, completa):** maqueta aprobada por Cristian y mergeada (PR #307, `7a8336d0`); la parte A (#311) está mergeada en el PR #313 (`82f1215f`, sin cambio visible); los pagos repetidos (#312) están mergeados en el PR #317 (`6a635439`, migración `20261225130000_fudo_dedup_filas.sql`); la pantalla por pasos (#310) está mergeada en el PR #322 (`ba371d29`, sin migración); y la importación en bloque de archivos grandes (#319) está mergeada en el PR #324 (`14ed0d2a`, migración `20261226120000_fudo_alta_en_bloque.sql`).
- **Fudo: filas anteriores al inicio (#331, cerrada):** mergeada en el PR #337 (`1ebdebc6`, migración `20261227120000_fudo_anteriores_inicio.sql`); las filas anteriores al inicio del libro se saltean y avisan sin frenar el resto del archivo (versión 0.0.7).
- **Apertura del libro (#353, cerrada):** mergeada en el PR #357 (`2997f38c`, migración `20270101120000_apertura_codigo_socio.sql`): abrir el libro ya no se traba si una cuenta creada a mano ocupa el código de la cuenta de un socio; no sumó versión.
- **Inicio del libro (#329):** maqueta aprobada (PR #335); la parte 1 (#342) está mergeada en el PR #346 (`a43233c5`): volver a subir el mismo archivo de Fudo trae solo los días que faltaban; la parte 2 (#347) está mergeada en el PR #350 (`47c89c2c`): adelantar la fecha de inicio del negocio, base y motor; la parte 3 (#351, cerrada) está mergeada en el PR #361 (`2176a187`, migración `20270102120000_inicio_mis_finanzas.sql`): al adelantar la fecha de inicio o ajustar el stock se ajustan la inversión y los préstamos del libro personal en la misma operación, y si algo no coincide o quedaría negativo no se escribe nada en ninguno de los dos libros. La parte 4, pantalla para adelantar el inicio, es #389, mergeada en el PR #393 (`acc630b`, versión 0.0.10). De ahí salió #358 (Mis finanzas: registrar la inversión al abrir el libro del negocio), partido en fichas: 358-A es #372 (PR #388, `7d96af5a`, mergeada), 358-B es #373 (PR #399, `12dd45c`, mergeada) y 358-C es #374, mergeada en el PR #406 (`8040c339`, versión 0.0.12, sin migración).
- **Inversión en Mis finanzas (#374, 358-C):** mergeada en el PR #406 (`8040c339`, versión 0.0.12, sin migración): pantalla «Inversión: antes → después» con fecha, contrapartida y confirmación del titular; avisos de capital negativo y de diferencia no corregible; resultado con «Cómo quedó tu patrimonio» calculado en el motor. Solo la ve y la confirma la persona titular.
- **Inversión en Mis finanzas antes de abrir el libro (#396):** mergeada en el PR #405 (`a31b6d99`, migración `20270111120000_carga_previa_espejo.sql`): agrega la salida para la inversión o el préstamo cargados a mano antes de abrir el negocio.
- **Freno por lo que falta anotar en Mis finanzas (#400):** la parte A está en el PR #421 (migración `20270119120000_freno_inversion_atrasada.sql`, versión 0.0.17): con una inversión, un préstamo o una deuda sin anotar, cargar el stock inicial o cambiar el inicio del libro no escribe nada y manda a confirmar. La parte B está en el PR #437 (versión 0.0.23, migración `20270126120000_detalle_descalce.sql`): la diferencia que no se corrige sola muestra el detalle por cuenta y el motivo real; si el detalle no cierra contra el esperado, se muestran solo los dos saldos.
- **Cuentas en dólares en Mis finanzas (#408):** en el PR #424 (versión 0.0.19, sin migración): las cuentas en dólares muestran su saldo en US$ con los pesos registrados al cargar; al confirmar un ajuste de inversión, en «Cómo quedó tu patrimonio», el «Total en pesos» suma solo cuentas en pesos y las de otra moneda con saldo van aparte en «Fuera del total en pesos», y el control de ese cuadro también contempla los dólares con los pesos registrados al cargar; las cuentas en dólares sin rol ni tipo de cuenta aparecen si tienen saldo y los pasivos en dólares dicen «Saldo a pagar»; «Saldos iniciales» y «Cargar movimiento» no ofrecen cuentas en dólares y lo avisan.
- **Chat de Mis finanzas solo en pesos (#425):** en el PR #433 (versión 0.0.21, sin migración): por chat solo se arma propuesta si el importe y todas las cuentas son en pesos; si el texto menciona dólares, si la cuenta nombrada o empatada es de otra moneda o si el importe está en dólares, avisa y no guarda ninguna propuesta; los controles en pesos siguen igual y el fallback es siempre una cuenta en pesos. Cargar dólares por chat sigue fuera de alcance (#379).
- **Aplicar una regla a los pendientes (#458):** la parte 1, base y motor (#464), quedó integrada en el PR #467 (`691edf2b`, migración `20270201120000_aplicar_regla_pendientes.sql`). La parte 2, la pantalla (#471, versión 0.0.30, sin migración): al enseñar una regla en la Bandeja se ve qué pendientes coinciden y se elige si pasan a la misma cuenta; siguen sin confirmar y los corregidos a mano no se tocan.
- **Confirmar juntos los movimientos de una regla (#481):** la parte A (#483), migración `20270207120000_confirmar_grupo_regla.sql`, es solo base y motor, sin versión: junta los pendientes de Fudo por regla, cuenta y sentido, dice cuáles no se pueden confirmar todavía y por qué, y confirma hasta 50 en un paso, todos o ninguno, solo una persona con permiso. Propinas, retiros, socios, utilidades, capital, sueldos y adelantos, clientes, proveedores y stock directo siguen de a uno, igual que las subcuentas de socios, sueldos y demás cuentas de una persona. La parte B, la pantalla (#484, versión 0.0.34, sin migración): esos pendientes se ven juntos en «Por regla», se revisan y se confirman en un paso; el resto queda en «De a uno».
- **Empezar de cero con una empresa (#458):** la base y el motor del modo «Todo» (#476), integrada en el PR #477 (`e9fdebdf`, migración `20270204120000_reiniciar_empresa.sql`, sin versión): la empresa se archiva sin borrar nada, sale de la app y lo anotado en «Mis finanzas» se da vuelta. Nace apagado y lo prende el operador (`docs/operacion/reiniciar-empresa.md`). El modo «Solo los movimientos» (#480), migración `20270206120000_reiniciar_empresa_movimientos.sql`, también es solo base y motor: nace otra empresa con la misma configuración y sin movimientos. Falta la pantalla.
- **Cuentas de compras y gastos (#459):** la base y el motor (#465) quedaron integrados en el PR #466 (`95dd396a`, sin versión); la pantalla en el Plan de cuentas (#468) es la versión 0.0.29, sin migración: se agrega una cuenta diciendo qué se paga, con stock o sin él, y se clasifican o se pasan a stock las que ya existen. El conteo de stock de fin de mes y el costo tienen base y motor en la ficha #474 (migración `20270203120000_conteo_stock.sql`, versión 0.0.31 por el Libro diario): se cuenta en pesos por cuenta y, si falta, el control avisa y deja cerrar. Integrado en el PR #475 (`17ed6494`). La pantalla para contar (`/cierre/stock`, ficha #485) es la versión 0.0.32, sin migración: carga, vista previa del costo, guardado y corrección, con accesos desde Inicio, Cierre y el Plan de cuentas.
- **Clientes y proveedores (#460):** la ficha con cuenta corriente y saldo por persona (#469) quedó integrada en el PR #472 (`d19de88b`). La base y el motor de cobros, pagos y compras sin pagar (#478) quedaron en el PR #479 (`46cb2ea7`, migración `20270205120000_movimiento_tercero.sql`, sin versión): cada uno es un asiento manual que se corrige con la reversa de siempre, y pasarse de lo que se debe pide confirmar. La primera pantalla (#490, versión 0.0.33, migración `20270208120000_menu_clientes_proveedores.sql`) es solo de consulta: tarjetas en Inicio, entradas en el menú, listas y fichas con el saldo. La segunda (#491, versión 0.0.35, sin migración) suma el alta, la desactivación en saldo cero y la reactivación, solo para la persona dueña. La tercera (#492, versión 0.0.37, sin migración) suma registrar cobros, pagos y compras o servicios sin pagar desde la ficha, con confirmación si se pasa de la deuda y aviso si la fecha deja la cuenta a favor.
- **Caja local en negocios con Fudo (#519, versión 0.0.43):** migración `20270215120000_cerrar_caja_local_fudo.sql`: «Mis finanzas», «Salida a una persona» (registrar y proponer) y el asiento manual del Libro diario rechazan la caja local con `caja_local_solo_fudo` cuando el mes usa Fudo, incluida la propuesta Fudo en el mes; la importación, la Bandeja, las reversas, el arqueo y la apertura siguen usando la caja local, y los negocios sin Fudo no cambian. `/movimientos` oculta la caja local de los selectores manuales en negocios con Fudo, la deja en el filtro y mantiene Caja administración y Diferencias de caja. Los saldos iniciales mezclados se corrigen con arqueo más `Debe Caja administración / Haber Diferencias de caja`, sin excepción en el Libro diario.
- **Movimientos financieros varios (#518, versión 0.0.44):** sin migración: el menú habilita `/financieros-varios` (estados 6 y 7), «Un socio puso plata» (`/financieros-varios/socio`, estados 8 a 10) y «Pasar plata entre las cajas» (`/financieros-varios/pase`, estados 11 y 12); el Cierre conecta «Pasar plata entre cajas» y «Un socio puso efectivo». El cierre de #518 suma el aviso en «Mis finanzas» cuando el negocio revierte un movimiento ya confirmado, con confirmación inline para revertir el lado personal y fecha editable (versión 0.0.45, sin migración).
- **Empezar sin estar inscripto (#429):** versión 0.0.28, migración `20270123120000_situacion_fiscal_no_inscripto.sql`: permite elegir «Todavía no estoy inscripto», abrir el libro con el stock valuado por el total pagado con IVA incluido y registrar compras y ventas por el total; al inscribirse se cargan CUIT, condición y vigencia desde, Inicio lo recuerda sin frenar, y en Inicio del libro no se ofrece la condición anterior sobre días sin inscripción previa.
- **Aviso de devolución limitada en Mis finanzas (#401, parte B):** en el PR #452 (versión 0.0.27, sin migración): en «Para confirmar», los retiros pendientes con apertura negativa muestran cuánto queda puesto y hasta cuánto se puede pedir hoy; si lo que limita es la inversión en «Mis finanzas» no hay aviso especial y el servidor contesta el rechazo común.
- **Menos conexiones a la vez (#451, parte A):** versión 0.0.26, sin migración: cada instancia de la app abre menos conexiones a la base y suelta las ociosas; los errores quedan registrados por categoría, sin datos de las personas, y `FINPERZ_DATABASE_PUERTO` (opcional) permite cambiar el puerto (`docs/operacion/conexion.md`). La parte B sigue pendiente.
- **Chat de Mis finanzas: pases entre cuentas propias:** versión 0.0.25, sin migración: el chat reconoce los pases entre tus cuentas y los propone como transferencia para confirmar; no suma a gastos, ingresos ni presupuesto. Si el mensaje es dudoso, avisa con un texto claro y no arma ninguna propuesta; los gastos con tarjeta, los pagos de tarjeta, los ingresos y los gastos por transferencia siguen igual.
- **Condición fiscal anterior (#395):** la parte A (base y motor) está mergeada en el PR #419; la parte B, la pantalla en Inicio del libro, está en el PR #430 (versión 0.0.20, sin migración): se carga la condición anterior sin perder los saldos escritos, avisa si cambia la forma de valuar el stock y frena si alguno de los días que se suman es de Responsable Inscripto o de una condición no reconocida.
- **Saldo inicial de Mis finanzas (#409, PR #411):** mergeada en el PR #411 (`60b99d95`, migración `20270116120000_origen_espejo.sql`, sin versión): el saldo inicial y los ajustes de «Mis finanzas» se reconocen por quién los creó (asiento del sistema) y no por el texto del motivo; no corrige ni marca libros existentes.
- **Configuración de Fudo (#334):** pantalla nueva `/configuracion/fudo` en la versión 0.0.9, con pendientes primero, ventas y días frenados por medio, guía de destino por tipo de cuenta y aviso de cuenta disponible; la dirección anterior redirige conservando los parámetros (PR #394, mergeada).
- **Mercado Pago (#326):** partes 1 a 3b mergeadas: lectores (#339, PR #341, `e1db5af3`), movimientos con saldos, clave por billetera y propuestas (#343, PR #348, `8b14ea1d`), cruces con Fudo, propinas y cuentas propias (#344, PR #352, `299c8640`), cobros con comisiones y devoluciones (#354, PR #362, `5b812428`, migración `20270103120000_mp_cobros.sql`) y diferencias con Fudo sin contar propinas, con Delivery aparte (#355, PR #359, `ec43b475`, migración `20270104120000_desvio_mp_sin_propinas.sql`). Todavía no se ven en la app: faltan las pantallas. Sigue #349. Falta probar con archivos reales.
- **Fudo en lote (#333, #366, #368 y #369):** maqueta de Bandeja y Configuración de Fudo aprobada y mergeada (PR #336, `04c8be95`); #334 (Configuración de Fudo) está mergeada (PR #394, `bd44a7a3`) y #366 (base del lote por días y propinas que no frenan) está mergeada (PR #391, `ff06e565`). #368 (pantalla de Bandeja agrupada por día, elegir y confirmar en lote) está mergeada (PR #404, merge commit `dfdcf899`; último commit de la rama `52e08dcf`; migración `20270115120000_propinas_fudo_por_venta.sql`): versión 0.0.11. Las ventas con medios mezclados y las anulaciones siguen pidiendo revisión. #369 va en dos partes: la parte 1 (detalle del día, lo frenado por motivo, confirmar el resto y un día con desvío) está mergeada (PR #413, `ef195ddd`), sin migración, versión 0.0.16; la parte 2 (propinas de Mercado Pago en grupo) está en el PR #423, sin migración, versión 0.0.18.
- **Efectivo en otras monedas (#363) y descartar cierre (#364):** la maqueta #375 está aprobada por Cristian y mergeada (PR #375, `5ed0dfb7`); descartar cierre preparado (#364) está mergeada en el PR #403 (`cb9d38dca333`, versión 0.0.13); 363-A es #370 y la pantalla 363-B es #371, ya programada en el PR #410, que incluye #380 y #381 (versión 0.0.14).
- **Propinas (#377):** la maqueta #390 está aprobada por Cristian y mergeada (PR #390, `7aed7ca0`); la base #382 está mergeada en el PR #398 (`87ddab5a`); #367 (Fudo: propinas en grupo, día con desvío y deshacer un resumen) está mergeada en el PR #402 (`8c7605c454f2`, migración `20270112120000_propinas_desvio_deshacer.sql`), sin versión; #386 (pantalla para activarlas) y #387 (grupo de Mercado Pago y corregir una en la bandeja) esperan programación.
- **Stock inicial tras un rechazo:** versión 0.0.22, sin migración: si el servidor rechaza el stock inicial, queda marcado el modo abierto con los datos escritos para corregir y volver a enviar; un doble envío no repite el guardado.
- **Textos y restos de maqueta (#506):** versión 0.0.40, sin migración: Inicio ofrece «Importar desde Fudo» o «Cargar desde una planilla» según el negocio y el permiso, los pendientes llevan círculo y se quitan los rellenos de fotos; la Bandeja actualiza o retira el aviso de pendientes al resolver y muestra «Falta revisar la propina» en las ventas; el mapa y el menú sacan las etiquetas internas de recorrido y corrigen el doble signo.
- **Versiones:** `docs/versiones.md` arranca en 0.0.1 y la vigente es la 0.0.45 (aviso y reversa personal en «Mis finanzas»; la 0.0.44 corresponde a movimientos financieros varios y accesos desde el Cierre; la 0.0.43 corresponde a la caja local solo se mueve desde Fudo en negocios con Fudo; la 0.0.42 corresponde a la caja local y la caja administración en la ficha, la Bandeja filtrada y el control del cierre; la 0.0.41 corresponde a elegir desde qué mes se cuenta el stock de una cuenta; la 0.0.40 corresponde a los ajustes de textos y restos de maqueta en Inicio, Bandeja, mapa y menú; la 0.0.39 corresponde al pie de los grupos «Por regla» que ya no tapa los movimientos en el celular ni en los grupos cortos; la 0.0.38 corresponde a reiniciar la empresa, solo para el ambiente de pruebas; la 0.0.37 corresponde a los cobros, pagos y compras sin pagar desde la ficha; la 0.0.35 corresponde al alta, la desactivación y la reactivación de clientes y proveedores; la 0.0.34 corresponde a confirmar por regla en la Bandeja; la 0.0.33 corresponde a las listas y fichas de clientes y proveedores; la 0.0.32 corresponde a la pantalla del conteo de stock de fin de mes; la 0.0.31 corresponde a los ajustes por conteo de stock en el Libro diario; la 0.0.30 corresponde a aplicar una regla a los pendientes desde la Bandeja; la 0.0.29 corresponde a cuentas de compras y gastos en el Plan de cuentas; la 0.0.28 corresponde a empezar sin estar inscripto; la 0.0.27 corresponde al aviso de devolución limitada en «Mis finanzas»; la 0.0.26 corresponde a menos conexiones a la vez; la 0.0.25 corresponde al chat de «Mis finanzas»: pases entre cuentas propias; la 0.0.24 corresponde a propinas: pregunta única, configuración y ocultamiento; la 0.0.23 corresponde al detalle de la diferencia en «Mis finanzas»; la 0.0.22 corresponde al stock inicial que conserva el modo tras un rechazo; la 0.0.21 corresponde al chat de «Mis finanzas» solo en pesos, PR #433; la 0.0.20 corresponde a la condición fiscal anterior en Inicio del libro, PR #430; la 0.0.19 corresponde a las cuentas en dólares en «Mis finanzas», PR #424; la 0.0.18 corresponde a las propinas de Mercado Pago en grupo, PR #423; la 0.0.17 corresponde al aviso de lo que falta anotar en «Mis finanzas» antes de cargar el stock o cambiar el inicio del libro, PR #421; la 0.0.16 corresponde a la Bandeja de Fudo: abrir un día y ver lo frenado, PR #413; la 0.0.15 corresponde a los botones principales de «Mis finanzas» en color, PR #418; la 0.0.14 corresponde a efectivo en dólares, PR #410; la 0.0.13 a descartar un cierre preparado, PR #403; la 0.0.12 a Inversión en Mis finanzas, PR #406; la 0.0.11 a la Bandeja de Fudo por día, PR #404, y la 0.0.10 a Inicio del libro, #393); historial en `docs/versiones.md`. Cada mejora visible suma versión en el mismo PR que actualiza este archivo; los cambios solo de documentación o pruebas no suman versión (ficha #314, PR #315).
- **CI (#291):** mergeado el PR #292 (`d1a5a5f7`): el job «acceso» corre los 58 controles negativos del acceso en paralelo con «completo». Desde entonces, para mergear hacen falta tres jobs en verde: «completo», «acceso» y «controles».
- **Cierre de R1:** el Arquitecto y el Experto publicaron sus cinco partes en el #123.
- **Arqueo de caja (#365, cerrada):** mergeada en el PR #376 (`ba10269b`), versión 0.0.8: el formulario recuerda contar sin las propinas en efectivo («no se registran en el libro»), asociado al campo para lectores de pantalla y visible en 375 px claro y oscuro; no cambia cálculos, motivos, permisos ni asientos, y no aparece en Mis finanzas.

## Mergeado el 24/12
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| Arqueo: recordar que se cuenta sin las propinas en efectivo (versión 0.0.8) | #365 | #376 | `ba10269b2a53` |
| Mercado Pago: diferencias con Fudo sin contar propinas y Delivery aparte | #355 | #359 | `ec43b475844b` |
| Mercado Pago: comisiones y devoluciones desde el reporte de cobros | #354 | #362 | `5b8124283a5c` |
| Libro: ajustar «Mis finanzas» al adelantar la fecha de inicio | #351 | #361 | `2176a187b5ee` |
| Maqueta de Bandeja de ventas y Configuración de Fudo (solo docs) | #333, #334 | #336 | `04c8be951f08` |
| Estado al 24/12/2026 tras #357 (solo docs) | — | #360 | `c0fa1888b5ee` |
| Apertura: no trabarse si el código de la cuenta de un socio está ocupado | #353 | #357 | `2997f38c8ab5` |
| Estado al 24/12/2026 tras #352 (solo docs) | — | #356 | `c06b48edeedb` |
| Mercado Pago: relacionar los movimientos con lo que el libro ya conoce (cruces) | #344 | #352 | `299c86408737` |
| Libro: adelantar la fecha de inicio de un negocio, base y motor | #347 | #350 | `47c89c2cb5cb` |
| Mercado Pago: movimientos con saldos, clave por billetera y propuestas | #343 | #348 | `8b14ea1da11c` |
| Fudo: volver a subir el mismo archivo después de adelantar el inicio | #342 | #346 | `a43233c58513` |
| Versión 0.0.7 y estado al 24/12/2026 tras #341 | — | #345 | `440929004856` |
| Lectores de reportes de Mercado Pago (movimientos y cobros), sin cambio visible ni migración | #339 | #341 | `e1db5af3b04d` |
| Versión visible en la app, «Qué cambió», «Mis finanzas» en cabecera y retoques del Plan de cuentas | #327 | #338 | `59a538c51993` |
| Fudo: saltear y avisar las filas anteriores al inicio del libro | #331 | #337 | `1ebdebc61d22` |
| Maqueta de cambiar la fecha de inicio del libro (solo docs) | #329 | #335 | `3401ad4d9c77` |
| Maqueta de importar extractos de Mercado Pago en dos pasos (solo docs) | #326 | #332 | `f0328530ac7d` |
| Maqueta de versión en la app, panel «Qué cambió», «Mis finanzas» y Plan de cuentas (solo docs) | #327 | #330 | `152d24877888` |
| Estado al 24/12/2026 con la base de pruebas al día (solo docs) | — | #328 | `f938cbc791c4` |
| Versión 0.0.5 y estado al 24/12/2026 tras #324 (solo docs) | — | #325 | `92c3cbbc1163` |
| Fudo: importación en bloque, aviso de mes cerrado y sin índice de pago sin uso | #319 | #324 | `14ed0d2a4117` |
| Versión 0.0.4 y estado al 24/12/2026 tras #322 (solo docs) | — | #323 | `687922fc1c1c` |
| Fudo: importador por pasos, Ventas → Gastos → Movimientos de caja | #310 | #322 | `ba371d299c61` |
| Estado al 24/12/2026 tras #320 (solo docs) | — | #321 | `d87f991f290f` |
| Versión 0.0.3 y estado al 24/12/2026 tras #317 (solo docs) | — | #320 | `7ac11f46223c` |
| Fudo: pagos ya cargados, solo entran los nuevos y se informan las diferencias | #312 | #317 | `6a6354395d89` |
| Versión 0.0.2 y estado al 24/12/2026 tras #316 (solo docs) | — | #318 | `5c21cb313055` |
| Menú: «Plan de cuentas» pasa a Configuración y «Nueva cuenta» sale del menú | #305 | #316 | `73a1227190ea` |
| Fudo por pasos A · Preparación del importador (lector y consulta, sin cambio visible) | #311 | #313 | `82f1215ff984` |
| Registro de versiones: `docs/versiones.md` 0.0.1 y método (solo docs) | #314 | #315 | `ab14b2d5e227` |
| Plan de cuentas C · Acciones de la persona dueña (renombrar, desactivar, reactivar y agregar) | #300 | #309 | `b6c649418ce7` |
| Plan de cuentas: no se desactiva un rubro con cuentas activas debajo | #304 | #308 | `2b0f2d931dfc` |
| Maqueta de Importar Fudo por pasos (solo docs) | #306 | #307 | `7a8336d0fd6c` |

Los PR que solo actualizan este archivo se anotan en la actualización siguiente.

## Mergeado el 23/12
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| Estado del proyecto al 23/12/2026 tras mergear #302 (solo docs) | — | #303 | `9c623b31d4f5` |
| Plan de cuentas B · Pantalla de lectura y menú ocultable | #299 | #302 | `6421ec9c987e` |
| Estado del proyecto al 23/12/2026 tras mergear #298 (solo docs) | — | #301 | `8d7b447174fe` |
| Plan de cuentas A · Cuentas mínimas protegidas, reactivar y desactivar cuentas de resultado | #296 | #298 | `a77bc5249cf0` |
| Estado del proyecto tras mergear #295 (solo docs) | — | #297 | `8977dcd5ee41` |
| Maqueta del plan de cuentas (solo docs) | #294 | #295 | `29ee9cf9d6f9` |
| Estado del proyecto al 23/12/2026 tras mergear #290 (solo docs; cierra #238) | — | #293 | `8a6f73ee2c60` |
| CI · Separar los controles negativos del acceso en un job propio (cierra #291) | #291 | #292 | `d1a5a5f77871` |
| EERR 6b-2 · Bandeja: sucursal, turno y compra común en el lote de planilla | #287 | #290 | `beb04fbb0ea6` |
| EERR 6b-1 · Sucursal, turno y compra común al importar planilla | #286 | #289 | `8429b54dea42` |
| EERR 8 · Propinas: «Pendiente de repartir» como saldo corrido | #285 | #288 | `48b4857bc030` |
| Maqueta de sucursal, turno y compra común en planilla y lote (6b; solo docs) | #238 | #274 | `be098dba69d1` |
| Estado del proyecto al 23/12/2026 tras EERR 7b-2 (solo docs) | — | #284 | `9fb650468515` |
| EERR 7b-2 · Quién aporta a la utilidad neta y de dónde sale lo común (pantalla de Resultado) | #279 | #283 | `57e2ebf34eee` |
| Estado del proyecto al 23/12 tras EERR 7b-1 (solo docs) | — | #282 | `96186dc5c968` |
| EERR 7b-1 · Quién aporta, origen de lo común y compras comunes (motor, API y MCP) | #278 | #281 | `4a8d43cb64d1` |
| Estado del proyecto al 23/12 tras EERR 6c (solo docs) | — | #280 | `874cf492cfc1` |
| EERR 6c · Ver y filtrar lo que falta asignar en el Libro diario | #271 | #276 | `241f8ca47f09` |
| Estado del proyecto (solo docs) | — | #277 | `43dd7c411c2e` |
| EERR 4b · Sucursal, turno y compra común en la planilla de movimientos y su lote (motor y base) | #266 | #273 | `4d6339551632` |
| EERR 6a · Libro diario con sucursal, turno y compra común | #267 | #270 | `4c1d560f8ada` |
| Estado del proyecto (solo docs) | — | #275 | `ba751fd525ad` |
| EERR 7a · Resultado con varios meses, sucursal y turno (pantalla) | #268 | #272 | `b6cb034590c8` |
| Estado del proyecto al 23/12 tras EERR 3 y 4a (solo docs) | — | #269 | `a714cb10fb31` |
| EERR 3 · Cálculo del resultado por sucursal y turno, y margen único con Inicio (motor, REST y MCP) | #260 | #264 | `0d72e5053ef8` |
| EERR 4a · Sucursal y turno al cargar a mano, en el arqueo y desde Fudo (motor y base) | #261 | #263 | `7304e598e7c6` |
| Estado del proyecto al 23/12 tras EERR 2b y pantalla «Sucursales y turnos» (solo docs) | — | #265 | `33aaa249d0c8` |
| EERR 5 · Pantalla «Sucursales y turnos» en Configuración | #257 | #262 | `66fa81a54072` |

## Mergeado el 22/12
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| EERR 2b · Sucursal y turno en cada ingreso o gasto, y compra común con motivo (base) | #256 | #259 | `5807d50960fc` |
| Estado del proyecto al 22/12 tras Menú 4, EERR 2a y lote de planilla (solo docs) | — | #258 | `d2615c30fe91` |
| Pantalla «Personalizar menú» y menú filtrado (Menú 4; cierra #237) | #245 | #252 | `3922808e6eae` |
| EERR 2a: sucursales, turnos, cajas de Fudo y foto al cerrar el mes | #254 | #255 | `4f6164a79f68` |
| Lote de planilla: reintento, clave de la segunda tanda y orden de bloqueos | #236 | #253 | `a54258ca25ae` |
| Estado del proyecto al 22/12 tras menú y EERR 1 (solo docs) | — | #251 | `0b5f4b740459` |
| Base, permisos y API de «Personalizar menú» (Menú 3) | #244 | #250 | `af0b3d32b4a1` |
| Inicio con más aire, grilla de 2 columnas y estado sin ventas (Menú 2) | #243 | #248 | `aa64ef46509a` |
| Plan de cuentas ampliado y `renglon_resultado` por cuenta (EERR 1) | #241 | #247 | `25dd3b54b623` |
| Menú nuevo: barra sin tirita, «Salir» arriba y módulos (Menú 1) | #242 | #249 | `2142aabf7f03` |
| Estado del proyecto al 22/12, correcciones de #236, #237 y bancos (solo docs) | — | #246 | `41834ab38052` |
| Pantalla «Movimientos desde planilla» y su enlace en el menú (R1.4c) | #220 | #232 | `b43b942568f3` |
| Maqueta del estado de resultados por sucursal y turno | #238 | #240 | `e6c800920b0d` |
| Maqueta del menú con módulos nuevos e Inicio con más aire | #237 | #239 | `beb769342b7d` |
| Importar movimientos desde planilla: lote en la bandeja, pases y confirmación (R1.4d) | #221 | #233 | `6dedbcc79b81` |
| Ajustes chicos: texto de carga, número cortado en Resultado y dato de prueba | #209 | #235 | `9d63c5bea731` |
| Estado del proyecto al 22/12 tras mergear #228, #230 y #231 (solo docs) | — | #234 | `fb2ed664829e` |
| Rendimiento/RLS: `libros_visibles_ids()` parte de las membresías propias en vez de llamar `tiene_permiso` por libro (migración `20261223100000_libros_visibles_acotado.sql`) | #229 | #231 | `63ceb92e8ef1` |
| Pruebas: la medición de la paginación ya no depende del plan de Postgres | #227 | #228 | `da918dc53efb` |
| Estado del proyecto al 22/12: fichas en curso y base de prueba pendiente (solo docs) | — | #230 | `70b2c5cc170c` |
| Importar planilla: motor, base, repetidas por huella y mes cerrado (R1.4b) | #219 | #225 | `9c5e62e5e284` |
| Importadores: lector propio de Excel `.xlsx` para planillas (2 de 2 de #218) | #218 | #224 | `e11ff56abfc5` |
| Bandeja: control del lote de ventas en la misma transacción y ajustes de paginación | #222 | #226 | `d1bdfe6c9665` |
| Importadores: lector puro de planillas CSV (1 de 2 de #218) | #218 | #223 | `4b4cd4ee6d76` |
| Rendimiento: paginación de 50 por página en `/movimientos` y `/bandeja`, con totales globales | #216 | #217 | `92329550ff39` |
| CI: reservar 54321, 54322 y 54324 fuera del rango efímero en los tres jobs, sin serializar `completo` y `controles` | #200 | #201 | `d044d9504e1a` |
| Rendimiento: agregación en SQL de ventas Fudo en `consultarInicioNegocio` | #210 | #213 | `53d84c07ad92` |
| Formularios cliente: no perder lo escrito antes de que la pantalla termine de cargar (`CamposActivos`) | #208 | #215 | `e20ac5bf53ad` |
| Menú lateral entero sin barra propia en escritorio (se desplaza con la página) | #206 | #214 | `3492b3e18280` |
| Teléfono: «Mis finanzas» deja de tapar el contenido (pasa al final, debajo de 920 px) | #207 | #211 | `b00d823ff47b` |
| Maqueta de importar movimientos desde planilla a la bandeja (4 pasos) | #204 | #205 | `7efa713f9a3e` |
| Teléfono: tabla de asientos de `/movimientos` como tarjetas etiquetadas | #203 | #212 | `822da5123adb` |

La causa real de #200 (PR #201) no fue una carrera entre jobs: conexiones salientes del propio job podían tomar los puertos 54321, 54322 o 54324 del rango efímero del kernel; ahora cada job los reserva con `net.ipv4.ip_local_reserved_ports` como primer paso.

## Decisiones de Cristian del 23/12/2026
- **Plan de cuentas (#294):** sumar «Reactivar» una cuenta desactivada.
- **Desactivar cuentas de ingreso o gasto (#296):** una cuenta de ingreso o gasto se puede desactivar aunque tenga saldo acumulado si no tiene movimientos en meses abiertos ni nada pendiente que la use (propuesta pendiente o regla activa); lo cerrado no cambia. Activo, pasivo y patrimonio siguen exigiendo saldo cero, y el mapa de cobro y las cuentas protegidas siguen bloqueando siempre.
- **Propinas:** «Pendiente de repartir» es un saldo corrido que se va sumando de los meses anteriores. Se puede cortar el período para mirar, pero la contabilidad es lineal y no en bloques. Implementado en #285 (PR #288): con meses salteados, el acumulado por API y MCP suma solo los meses pedidos; toma el saldo anterior real del primero y el final real del último, y la diferencia entre ambos lados es exactamente lo movido en los meses omitidos (confirmado en el PR #288). La tarjeta de Resultado muestra «Quedaba de antes», «Cobradas en el mes/período», «Repartidas en el mes/período» y «Pendiente de repartir», y conserva el signo negativo.
- **Maqueta 6b aprobada:** sucursal, turno y compra común en planilla y lote (PR #274), lo que habilitó las fichas 6b-1 (#286) y 6b-2 (#287).
- **Rubros con cuentas activas (#304):** un rubro con cuentas activas adentro, en cualquier nivel, no se puede desactivar; primero se desactivan esas cuentas. Las que ya están desactivadas no impiden desactivar el rubro.
- **Menú (#305):** «Plan de cuentas» pasa a Configuración en el lugar de «Nueva cuenta», y «Nueva cuenta» sale del menú.
- **Fudo por pasos (#306):** importar Fudo en tres pasos: Ventas, Gastos y Movimientos de caja.

## Decisiones de Cristian del 24/12/2026
- **Maqueta de Fudo aprobada:** importar Fudo por pasos (PR #307, ficha #306), lo que habilitó la programación en #310/#311.
- **Ventas ya cargadas (#312):** si un archivo trae ventas ya cargadas, entran solo las nuevas y se informa cuántas ya estaban.
- **Gastos pagados con plata de la caja (#310):** aparecen solo en Gastos, no en Movimientos de caja; no hace falta una regla para ese cruce.
- **Venta que cambia en Fudo (#312):** una venta ya cargada que después cambia en Fudo (importe, medio de pago o un pago agregado) no se carga y se avisa para revisarla; las demás ventas nuevas del archivo entran igual.
- **Versiones del sistema (#314):** llevar versiones, empezando en 0.0.x; cada mejora visible se anota en `docs/versiones.md` y los cambios solo de documentación o pruebas no suman versión. El paso a 0.1.0 lo decide Cristian cuando se empiece a usar con datos reales.

## Decisiones de Cristian del 22/12/2026
- **Maquetas aprobadas:** el menú con módulos nuevos e Inicio con más aire (#237, PR #239) y el estado de resultados por sucursal y turno (#238, PR #240).
- **Ocultar módulos:** solo el dueño y vale para toda la empresa.
- **Sucursal y turno:** en cada ingreso o gasto, sin tocar asientos; corregibles solo con el mes abierto y opcionales con un solo local.
- **Compra de mercadería común a todos los locales:** con motivo.
- **Margen:** uno solo, sobre ingresos netos, en Inicio y Resultado.
- **Personal:** en gastos fijos, con renglón propio.
- **Costo de ventas:** en tres renglones.
- **Mes sin ventas:** los gastos comunes se reparten en partes iguales (también entre turnos), con aviso visible.
- **Cierre del mes:** se guarda qué sucursales y turnos contaban.

## Mergeado el 21/12
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| Teléfono: la tirita de empresas se esconde, contenido a ancho completo y una sola barra con Menú + empresa activa | #198 | #199 | `96c562cd` |
| Selector de empresas en dos piezas (tirita + desplegable), sin duplicado en Inicio | #191 | #194 | `8e40c37` |
| Menú lateral por secciones, «Mis tenencias» desplegable y destinos próximos | #190 | #192 | `7500b7c` |
| Maqueta del menú por secciones y del selector de empresas | — | #189 | `12e450d` |
| Menú lateral en la app real (reemplaza los botones píldora del Inicio) | #180 | #183 | `fed0f9e223e5d1e5f5d11d98247c7105bd4a3e9e` |
| Nueva imagen lateral de la pantalla de ingreso | #185 | #186 | `dee33ead102245f3631f0345e4a95d7c117aad7a` |
| Rendimiento: RLS cacheada por sentencia, 4 índices, `loading.tsx` y región de funciones en `gru1` | #184 | #187 | `6fd8568` |

Sobre el #187, para quien retome:
- **Qué lo motivó:** Cristian reportó que cambiar de Movimientos a Mayor tardaba varios segundos. El diagnóstico del Arquitecto encontró `tiene_permiso` evaluándose fila por fila (94-95 % del tiempo) y 34 ida y vuelta secuenciales por clic.
- **Desvío aceptado por el CTO:** `leerAsientos` quedó en 22,7 ms (medición del CTO) / 29,8 ms (del Arquitecto) contra el `< 15 ms` que pedía la ficha, viniendo de 326 ms en el mismo entorno. No se consideró bloqueo.
- **Dos correcciones durante la revisión:** la prueba `tests/garantias/rendimiento.test.ts` cargaba datos sintéticos con `session_replication_role = replica` y dejaba la base inconsistente, lo que rompía `pnpm test:copias` (`be5ff00`); y `loading.tsx` destapó un defecto real del formulario de `/empezar/primer-dia`, que se pintaba antes de hidratar y perdía lo que la persona escribía, arreglado con `<fieldset className="campo" disabled={!hidratado}>` (`e49d287`).
- **Región de Vercel:** `apps/web/vercel.json` fija `gru1` (San Pablo). Antes las funciones corrían en `iad1` (Washington) contra una base en `sa-east-1`. En plan Hobby se puede elegir **una sola** región; con más de una el deploy falla antes de compilar.

## Spike de Laravel Rust (21/12, no se mergea)
- Cristian preguntó por **Laravel Rust** (beta del 1/12/2026, full-stack en Rust sobre Axum/Tokio) y aprobó probarlo como evaluación aparte. Ficha #195, PR #196 **en borrador y sin mergear**: el entregable es `spikes/laravel-rust/INFORME.md`.
- **Decisión del CTO: no se cambia el stack.** Seguimos con Next.js + Supabase. Queda como candidato a reevaluar si Laravel Rust llega a estable.
- **Cuidado con los números del informe:** la auditoría del Arquitecto encontró que el 1,8× de throughput y el p95 14 veces menor salen de una comparación despareja (Next en un proceso contra 4 núcleos de Tokio, ambos saturados a 1000 rps, y Next con gzip y ETag que el lado Rust no tenía). Sin saturar fueron 2,77 ms contra 4,75 ms. Sí son creíbles los tiempos de compilación (4m39s en frío), el binario de 41 MB y las brechas: falta auth Supabase/JWT, RLS por sesión de Postgres (el pool se comparte entre pedidos) y multiempresa.

## Mergeado el 20/12
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| «Actualizar base de pruebas» corre `supabase db push … --include-all` para migraciones fuera de orden | #176 | #177 | `39acadd8fc4e554b83309ea03c3d53c820a6f201` |
| Maquetas de R2 (bancos y billeteras), aprobadas por Cristian, con el Inicio y el menú lateral | #161 | #162 | `b254bb3271a3cc3b8bb67195dce65c101e5b61db` |
| `docs/vision/fase-2.md`: compras de mercadería al gasto (5.1.01), ajuste de stock y propinas desde Mercado Pago | #178 | #179 | `be97b67e0e963fafb62c50329b16e3b86885780a` |

Después del #177, Cristian volvió a correr «Actualizar base de pruebas»: la corrida 51333198110 sobre `9fb65046` (23/12, 12:33 UTC) **terminó en verde** y aplicó las cuatro migraciones que faltaban: `20261224120000_sucursales_turnos.sql` (#255), `20261224130000_dimensiones_renglon.sql` (#256), `20261224140000_entrada_dimensiones.sql` (#261) y `20261224170000_planilla_dimensiones.sql` (#266). La base de prueba quedó al día con esas cuatro migraciones; después entraron `20261224180000_plan_cuentas_minimas_reactivar.sql` (#296, PR #298), `20261225090000_menu_plan_cuentas.sql` (#299, PR #302) y `20261225100000_plan_cuentas_rubro_con_cuentas.sql` (#304, PR #308), ya aplicadas en las corridas posteriores. La corrida 51580001127 (24/12/2026, 11:57 UTC) sobre `92c3cbbc` **terminó en verde** y aplicó las tres migraciones que faltaban: `20261225110000_menu_plan_cuentas_configuracion.sql`, `20261225130000_fudo_dedup_filas.sql` y `20261226120000_fudo_alta_en_bloque.sql`; después #337 sumó `20261227120000_fudo_anteriores_inicio.sql`, ya aplicada en la corrida 51623423047, y las cinco migraciones posteriores hasta `20270101120000_apertura_codigo_socio.sql` quedaron aplicadas en la corrida 51681968585 (ver Entornos).

## Mergeado el 19/12 (después del traspaso)
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| Tope de tiempo del job «completo» del CI: 30 → 60 min | #172 | #173 | `bf21f775f113a77bdd3c2c4916fca4fd51445f0b` |
| Confirmar en lote los resúmenes diarios sin observaciones | #166 | #169 | `656a7e17d9c3436619530bd3eafcc708d49e7cd6` |
| Set de prueba Fudo de 30 días + ensayo Playwright | #164 | #167 | `f8a4e13b3cc73ad62a8b5b928ad97461cc314deb` |
| D-010 (traspaso al CTO) y retiro del aviso al CEO | — | #171 | `7c58fe3a66cd728e8fe88b466d1db67b9cad0be1` |
| Pantalla web de arqueo de caja con motivo obligatorio | #165 | #168 | `14cd17e10d92eb973819f4bc1554876b903b24b9` |

Con el #168 cierran **las tres fichas de R1.1** (#164, #165 y #166). El #168 quedó en conflicto con `main` después de los otros merges; se rebasó (`ae7eaf3` → `83c7020`, único conflicto en `packages/motor/src/index.ts` conservando los dos comandos) y la segunda ronda lo verificó sobre el sha nuevo.

El #167 entró con la reversión que pidió Cristian: **las compras de mercadería van al gasto y se ajustan con el stock**.

El job «completo» se cancelaba a los 30 minutos exactos con todo en verde (le faltaba ~1 minuto de los controles negativos de acceso). Por eso la ficha #172, que lo destrabó.

## En curso
**Estados:** «En programación» = todavía sin PR; «En revisión» = PR abierto que espera revisores o la aprobación de Cristian; «En corrección» = la revisión pidió cambios y el programador los está haciendo.
| Ficha | Qué | Quién | Estado |
|---|---|---|---|
| #334 | Configuración de Fudo: renombrar «Medios de pago» y guiar a qué cuenta va cada medio | Prog - Deepseek 1214 4 | Mergeada en PR #394 (`bd44a7a3`) |
| #364 | Descartar un cierre preparado: solo la persona dueña, con auditoría | Prog - Deepseek 1214 2 | Mergeada en PR #403 (`cb9d38dca333`, versión 0.0.13) |
| #367 | Fudo: propinas en grupo, día con desvío y deshacer un resumen | Prog - Deepseek 1214 copy | Mergeada en PR #402 (`8c7605c454f2`, sin versión) |
| #366 | Ventas de Fudo en lote (333-A): base del lote por días elegidos y propinas que no frenan | Prog - Opus 5.6 3K | Mergeada en PR #391 (`ff06e565`) |
| #370 | Efectivo en otras monedas (363-A): la cuenta y sus subcuentas en dólares | Prog - Deepseek 1214 | En revisión (PR #380 y #381, incluidos en el PR #410) |
| #371 | Efectivo en otras monedas (363-B): pantallas de efectivo en dólares | Prog - Deepseek 1214 | En revisión (PR #410, versión 0.0.14; incluye #380 y #381) |
| #372 | Inversión en Mis finanzas (358-A): registrar al abrir el libro o cargar el stock | Prog - Opus 5.6 CF | Mergeada en PR #388 (`7d96af5a`) |
| #374 | Inversión en Mis finanzas (358-C): pantalla antes → después, confirmación y avisos | Prog - Deepseek 1214 3 | Mergeada en PR #406 (`8040c339`, versión 0.0.12, sin migración) |
| #382 | Propinas A: confirmar varias de Mercado Pago y «No es propina» (base) | Prog - Deepseek 1214 copy | Mergeada en PR #398 (`87ddab5a`) |
| #389 | Inicio del libro (#329), parte 4: pantalla para adelantar el inicio del libro | Prog - Deepseek 1214 3 | Mergeada en PR #393 (`acc630b`, versión 0.0.10) |
| #396 | Mis finanzas: salida para la inversión cargada a mano antes de abrir el negocio | Prog - Opus 5.6 CF | Mergeada en PR #405 (`a31b6d99`, migración `20270111120000_carga_previa_espejo.sql`) |
| #375 | Maquetas: descartar cierre (#364), efectivo en dólares (#363) e inversión en Mis finanzas (#358) | Prog - Deepseek 1214 3 | Mergeada en PR #375 (`5ed0dfb7`), aprobada por Cristian |
| #390 | Maqueta de propinas: activación, grupo de Mercado Pago y corregir una (#386, #387) | Prog - Deepseek 1214 2 | Mergeada en PR #390 (`7aed7ca0`), aprobada por Cristian |

**Pendiente:** #349, Mercado Pago: volver a subir el mismo archivo después de adelantar el inicio.
**Después:** las pantallas de Mercado Pago y lo que se desprenda de las maquetas #375 y #390.

**La base de pruebas está al día hasta `20270115120000_propinas_fudo_por_venta.sql`:** la última corrida `51859408597` (25/12/2026 22:45 UTC, sobre `8040c339`) terminó en verde y aplicó `20270111120000_carga_previa_espejo.sql` (#396, PR #405) y `20270115120000_propinas_fudo_por_venta.sql` (#368, PR #404). Faltan aplicar `20270112120000_propinas_desvio_deshacer.sql` (#367, PR #402) y `20270114120000_descartar_cierre_preparado.sql` (#364, PR #403), que las corre Cristian.

Sobre el CI (#291), para quien retome:
- **Tres jobs para mergear:** desde el PR #292 (`d1a5a5f7`), `completo`, `acceso` y `controles` tienen que quedar en verde. `acceso` corre los 58 controles negativos del acceso en paralelo con `completo`, con tope de 75 minutos, su artefacto propio `capturas-acceso-controles` y apaga su Postgres siempre. Hoy son 58: 48 originales más 3 de la pantalla del plan de cuentas (#302), 2 de las acciones del dueño (#309), 4 del importador de Fudo por pasos (#310, PR #322) y 1 de Fudo anteriores al inicio (#331, PR #337); `tests/garantias/ci.test.ts` fija ese número.
- **Medido en la corrida final (`51398525174`):** `acceso` detectó las 48 fallas esperadas de aquel momento (hoy son 58) en 21 min 30 s y `completo` tardó 32 min 12 s, contra 41 a 52 minutos de las tres corridas anteriores que terminaron.

Sobre el plan de cuentas (#294), para quien retome:
- **Maqueta aprobada:** PR #295 (`3f1e488a`, correcciones `a5d237af` y `f61a19b9`; mergeado en `29ee9cf9`), en `docs/diseno/plan-de-cuentas/`; suma «Reactivar» y las cuentas protegidas. Es solo documentación.
- **Partición completa:** A base, motor y API (#296), PR #298 (`a77bc524`, migración `20261224180000_plan_cuentas_minimas_reactivar.sql`); B pantalla de lectura y menú (#299), PR #302 (`6421ec9c`, migración `20261225090000_menu_plan_cuentas.sql`); C acciones del dueño (#300), PR #309 (`b6c64941`, sin migración). La regla de rubros con cuentas activas es #304, PR #308 (`2b0f2d93`, migración `20261225100000_plan_cuentas_rubro_con_cuentas.sql`). #294, #300 y #304 quedaron cerradas.
- **Parte B mergeada (PR #302):** pantalla de lectura «Plan de cuentas» en Contabilidad y reportes, con árbol por rubro, búsqueda, filtro de desactivadas, detalle de cuentas y rubros, enlace al Libro mayor e ítem en «Personalizar menú». Aprobaron Gemini, Arquitecto, Experto Contable y Seguridad sobre `0ee023ee`; corrida `51456099097` con los tres jobs en verde.
- **Parte C mergeada (PR #309):** solo la persona dueña renombra, desactiva, reactiva y agrega cuentas; quien tiene solo lectura no ve botones y la API rechaza con 403. Renombrar conserva código, historial y nombre del plan base; desactivar explica que se puede reactivar y muestra el motivo cuando no se puede; reactivar no reactiva el rubro de arriba; agregar avisa que el renglón se hereda y no se cambia después. Aprobaron Gemini, Arquitecto, Experto Contable y Seguridad sobre `10316326`; corrida `51489883612` con los tres jobs en verde sobre `10316326` combinado con #308. El pase del ítem a Configuración y la salida de «Nueva cuenta» del menú se hicieron en #305 (PR #316, `73a12271`).
- **Menú mergeado (PR #316, `73a12271`):** «Plan de cuentas» sale de Contabilidad y reportes, pasa a Configuración en el lugar de «Nueva cuenta» y queda fijo: siempre visible, no se ofrece en «Personalizar menú» ni se puede ocultar, y una empresa que lo tenía oculto lo vuelve a ver. «Nueva cuenta» sale del menú para todos. Las cuentas se agregan desde Plan de cuentas con «+ Agregar cuenta» en cada rubro (alta libre) o «Nueva cuenta por tipo» (alta guiada por tipo, solo dueño); al terminar o cancelar se vuelve a Plan de cuentas. Migración `20261225110000_menu_plan_cuentas_configuracion.sql` (#305).
- **Regla de rubros (#304, PR #308):** no se desactiva una cuenta que tenga cuentas activas debajo, en cualquier nivel; error `FZ409` «Tiene cuentas activas adentro. Desactivá primero esas cuentas.». Vale para todos los libros, también personales; tampoco se crea, reactiva o mueve una cuenta activa debajo de un ancestro inactivo. Las cuentas ya desactivadas no impiden desactivar el rubro.
- **Definición del CTO en #296:** las mínimas de la visión (`docs/vision/fase-2.md`) no se renombran ni se desactivan; las otras cuentas del plan base con rol se pueden renombrar, pero no desactivar.
- **Reactivar:** solo la persona dueña, con auditoría e idempotencia; conserva código, nombre, renglón y rol; no exige saldo. Se rechaza con motivo si el rubro de arriba está inactivo, si es una cuenta de IVA y la condición fiscal vigente es monotributo, o si es una cuenta particular de socio. Una cuenta inactiva sigue sin aceptar reversas: primero se reactiva.
- **Migraciones:** `20261224180000_plan_cuentas_minimas_reactivar.sql` (#296, PR #298), `20261225090000_menu_plan_cuentas.sql` (#299, PR #302), `20261225100000_plan_cuentas_rubro_con_cuentas.sql` (#304, PR #308) y `20261225110000_menu_plan_cuentas_configuracion.sql` (#305, PR #316). La base de prueba tiene aplicadas esas migraciones y las posteriores hasta `20270115120000_propinas_fudo_por_venta.sql` (corrida `51859408597`); faltan `20270112120000_propinas_desvio_deshacer.sql` y `20270114120000_descartar_cierre_preparado.sql` (ver Entornos); #309 no trae migración.
- **Para más adelante:** aviso de solo lectura si un lector entra por enlace directo al alta de cuenta; la base ya le impide guardar (anotado en #305).
- **Opcionales del Experto:** las hijas de Saldos a liquidar bloquean «Desactivar» mientras se usen en el mapa de cobro (tomado en #296); el diálogo de reactivar no da a entender que el rubro de arriba se reactiva solo y se muestra el motivo «tiene una propuesta pendiente o una regla activa que la usa» (tomados en #300).

Sobre importar Fudo por pasos (#306, #310, #311, #312 y #319), para quien retome:
- **Maqueta aprobada:** PR #307 (`7a8336d0`), en `docs/diseno/importar-fudo-pasos/`; tres pasos: Ventas → Gastos → Movimientos de caja, con resumen final y Bandeja como destino. Solo documentación.
- **Parte A mergeada (PR #313, `82f1215f`):** lector y consulta, sin pantalla, sin migración ni cambio visible; reconoce el archivo equivocado y permite saber qué se importó en cada mes. Aprobaron Gemini, Arquitecto, Experto Contable y Seguridad sobre `dfc80bf0`; corrida `51493905739` con los tres jobs en verde sobre `dfc80bf0` combinado con `b6c64941`.
- **Pagos ya cargados mergeados (PR #317, `6a635439`):** si un archivo de Fudo trae ventas, gastos o movimientos ya cargados, entran solo los nuevos; la pantalla dice cuántos ya estaban; lo que cambió o se canceló en Fudo después de cargado no se carga ni se toca y se muestra para revisar; una anulación distinta de una venta que ya tenía otra anulación cargada tampoco entra y se avisa. Aprobaron Gemini (8022397466), Seguridad (8021907286), Experto Contable (8021970484) y Arquitecto (8022006338) sobre `b7e1464b`; corrida `51520353999` con los tres jobs en verde. Migración `20261225130000_fudo_dedup_filas.sql` (#312).
- **Pantalla por pasos mergeada (PR #322, `ba371d29`):** tres pasos (Ventas, Gastos y Movimientos de caja) con un resumen final que dice qué entró y qué falta resolver, y lleva a la bandeja; se puede saltear un paso o volver a uno anterior; al saltear avisa qué queda incompleto salvo que ya haya algo importado de ese archivo para el mes; un archivo de otro paso dice en cuál va y uno que no parece de Fudo lo avisa; si se corta la conexión, reintentar el mismo archivo no lo carga dos veces; quien tiene solo lectura ve una explicación en lugar del formulario. Aprobaron Gemini, Arquitecto y Experto Contable sobre `02548683`; corrida `51541827532` con los tres jobs en verde sobre `02548683`. No trae migración.
- **Importación en bloque mergeada (PR #324, `14ed0d2a`):** los archivos grandes se importan mucho más rápido: un archivo de 5.000 renglones pasa de unos 30 segundos a unos 3 (medido en base local, no en la versión publicada); si algún renglón no se pudiera cargar, se frena la carga completa y muestra un error, sin dejar nada a medias; aviso más claro cuando todo lo nuevo cae en meses cerrados: «Todos los renglones nuevos del archivo pertenecen a períodos cerrados. No se importó ningún renglón nuevo.»; elimina el índice `propuestas_fudo_pago_id`, que no se usaba. Aprobaron Gemini (8029628581), Arquitecto (8029568119), Experto Contable (8029559665) y Seguridad (8029560928) sobre `685476c9`; corrida `51565059928` con los tres jobs en verde. Migración `20261226120000_fudo_alta_en_bloque.sql` (#319, PR #324). Con esto, Fudo por pasos (#306) queda completa.
- **Filas anteriores al inicio mergeadas (PR #337, `1ebdebc6`):** en Ventas, Gastos y Movimientos de caja, las filas con fecha anterior al inicio del libro ya no frenan el archivo: se saltean, no crean propuestas y se avisan en su propio espacio, con cantidad, días y total en pesos; si todo el archivo es anterior, se avisa sin error y no se registra la importación; repetir el archivo conserva el aviso. Migración `20261227120000_fudo_anteriores_inicio.sql` (#331, PR #337, versión 0.0.7).
- **Archivos reales de Fudo:** la base de pruebas tiene aplicadas las migraciones hasta `20270115120000_propinas_fudo_por_venta.sql` en la corrida `51859408597` (sobre `8040c339`); faltan `20270112120000_propinas_desvio_deshacer.sql` y `20270114120000_descartar_cierre_preparado.sql` (ver Entornos). Los tiempos de archivos grandes siguen sin medirse en la versión publicada (ver Entornos).
- **Decisiones de Cristian del 24/12:** si un archivo trae ventas ya cargadas, entran solo las nuevas y se informa cuántas ya estaban (#312); una venta ya cargada que cambia en Fudo no se carga y se avisa para revisarla (#312); un gasto pagado con plata de la caja aparece solo en Gastos, no en Movimientos de caja (#310).
- **Criterio del CTO informado a Cristian el 24/12, sin respuesta todavía:** si una venta ya tiene una anulación cargada y llega otra distinta en un archivo posterior, no entra y se avisa; se mantiene salvo que Cristian indique otra cosa.
- **Para más adelante:** avisar cuando un gasto o una venta ya cargados se cancelan enteros en Fudo (anotado en la revisión del Experto Contable en #312).
- **Notas del Experto Contable para decidir más adelante (comentario 8029114387):** N1, una entrada de gastos sin tipo toma una regla de gasto; N2, un adelanto sin cuenta queda sin contrapartida y sin marca de revisión. Son comportamientos anteriores, no fallas nuevas.
- **Pendiente sin confirmar:** si Vercel corre con Fluid Compute; por eso #324 no toca `apps/web` ni `maxDuration`.

Sobre el menú con módulos nuevos (#237), para quien retome:
- **Decisiones de Cristian del 22/12:** maqueta aprobada (PR #239); ocultar módulos es solo del dueño y vale para toda la empresa.
- **Programación:** #242 (menú, PR #249), #243 (Inicio, PR #248), #244 (base y permisos, PR #250) y #245 (pantalla «Personalizar menú» y menú filtrado, PR #252) ya están mergeadas; #237 quedó completa y cerrada.
- **Cambio pedido el 23/12 (#305, mergeado en el PR #316):** «Plan de cuentas» pasa a Configuración y queda fijo (siempre visible, no se ofrece en «Personalizar menú»), y «Nueva cuenta» sale del menú; las cuentas se agregan desde Plan de cuentas con «+ Agregar cuenta» en cada rubro o «Nueva cuenta por tipo».

Sobre el estado de resultados por sucursal y turno (#238), para quien retome:
- **Partición completa:** se mergearon 1 (#241, plan de cuentas ampliado y `renglon_resultado`; PR #247, `25dd3b5`), 2a (#254, sucursales, turnos, cajas de Fudo y foto al cerrar el mes; PR #255, `4f6164a`), 2b (#256, sucursal y turno en cada ingreso o gasto y compra común con motivo; PR #259, `5807d50`), 3 (#260, cálculo y margen único; PR #264, `0d72e50`), 4a (#261, entrada de datos; PR #263, `7304e59`, migración `20261224140000_entrada_dimensiones.sql`), 5 (#257, pantalla «Sucursales y turnos»; PR #262, `66fa81a`), 7a (#268, pantalla de Resultado con varios meses, sucursal y turno; PR #272, `b6cb034`), 4b (#266, planilla y lote; PR #273, `4d63395`, migración `20261224170000_planilla_dimensiones.sql`), 6a (#267, Libro diario; PR #270, `4c1d560`), 6c (#271, ver y filtrar lo que falta asignar en el Libro diario; PR #276, `241f8ca`), 7b-1 (#278, motor, API y MCP; PR #281, `4a8d43c`), 7b-2 (#279, pantalla de Resultado; PR #283, `57e2ebf`), 6b-1 (#286, importar planilla; PR #289, `8429b54`) y 6b-2 (#287, lote de la Bandeja; PR #290, `beb04fb`). La maqueta 6b se aprobó y mergeó en el PR #274 (`be098dba`). Con la 6b-1, la 6b-2 y propinas (#285) quedó completa toda la partición de #238; la ficha quedó cerrada con el PR #293.
- **Criterio 11 de #256 (reversas):** la reversa copia las dimensiones del asiento y un asiento revertido no se puede reasignar de sucursal o turno.
- **7b-1 mergeada (PR #281, sin migraciones):** el motor, la API y MCP devuelven quién aporta a la utilidad neta por sucursal y turno, de dónde sale la parte de lo común (con filtro), las compras comunes por mes y las sucursales y turnos usados por mes; suma el aviso `ventas_netas_no_positivas`. Para más adelante: cómo elegir el renglón de una cuenta propia (hoy hereda el del padre).
- **7b-2 mergeada (PR #283, dos rondas):** aprobaron Gemini, Arquitecto y Experto Contable, y los dos jobs quedaron en verde sobre `61ed821c`. La pantalla de Resultado suma «Quién aporta a la utilidad neta» por sucursal y turno, «De dónde sale la parte de lo común», compras comunes e «Ingresos antes de deducciones».
- **6b-1 mergeada (PR #289):** «Movimientos desde planilla» suma columnas opcionales «Sucursal», «Turno», «¿Es compra común?» y «Por qué es común»; un solo local sin turnos queda igual que antes; la vista previa muestra la marca común con su motivo y los problemas por fila.
- **6b-2 mergeada (PR #290):** la Bandeja permite elegir sucursal, turno y compra común con motivo por fila del lote; «Común a todos los locales» solo se ofrece en mercadería (`5.1.01`) con más de una sucursal activa o si la fila ya venía común; sin permiso se ve como texto; lo confirmado llega al Libro diario y a Resultado con la misma sucursal, turno y marca.
- **Propinas (EERR 8, #285, PR #288):** ver la decisión de Cristian del 23/12/2026; «Pendiente de repartir» es el saldo corrido y conserva los saldos negativos.
- **Criterios de la partición final:** la marca de compra común vale solo para mercadería (`5.1.01`), y el motivo es obligatorio solo cuando está elegida; en propinas va «Pendiente de repartir» en lugar de «Neto en propinas»; con ingresos netos en cero el margen muestra «—» también en Inicio; el Resultado no lleva cuadro de medios de cobro (ese dato está en Inicio). La tasa municipal (`5.4.04`) queda en `impuestos_directos_venta` y su base queda para más adelante, a validar con fuente oficial.

Sobre importar planillas (#218, #219, #220, #221), para quien retome:
- **Decisiones de Cristian del 22/12 sobre planillas:** una fila cuenta como repetida solo si la anterior sigue vigente (pendiente o confirmada con asiento no revertido; una descartada o revertida no bloquea); se pueden hacer pases entre cuentas propias (nunca la misma cuenta contra sí misma) y hay «Descartar» por fila en el lote; se elige la hoja si el Excel trae varias y se aceptan planillas sin títulos («La primera fila son datos», columnas A, B…), con una sola columna de importe con signo.
- **Decisiones anteriores:** 50 ítems por página en `/movimientos` y `/bandeja` (#216, PR #217); la confirmación en lote de ventas avisa cuántas filas quedan en otras páginas y pide un sí explícito antes de confirmar (#216/PR #217; el control de la huella en la misma transacción se cerró en #222/PR #226).
- **Sin comprobar:** planillas guardadas por Excel, Google Sheets y LibreOffice reales.
- **Ficha futura:** avisar en la vista previa cuando un pase viene por las dos puntas.

Sobre el menú nuevo (#190, PR #192, y #191, PR #194), para quien retome:
- **Qué pidió Cristian:** reorganizar la barra lateral en secciones (Mapa de movimientos, Finanzas con «Mis tenencias» y sus 7 subniveles, Contabilidad y reportes, Importadores, Conectores) y elegir empresa con foto, en la onda de una referencia visual que mandó, respetando el manual de marca.
- **Maqueta aprobada antes de programar:** `docs/diseno/menu-lateral/index.html` (PR #189).
- **Decisiones de Cristian:** los destinos sin pantalla se muestran igual, en gris con la etiqueta «Próximo» y sin ser clicables; CONECTORES aparece con un aviso honesto, sin estados de conexión inventados; las 5 pantallas vivas que no estaban en su lista se conservan (Inicio y Bandeja arriba, Cierre del mes en Contabilidad y reportes, y una sección Configuración al pie con Medios de pago y Nueva cuenta, esta última solo para el dueño).
- **Decisión del CTO:** sin columna de logo en la base, el distintivo de cada empresa son iniciales de color; subir logos propios queda para una ficha posterior. Al cambiar de empresa se conserva la pantalla actual, con vuelta a Inicio solo si falta permiso en esa ruta.
- **Una corrección en la revisión:** los ítems próximos llevaban `role="link"` sin destino, lo que anunciaba 12 enlaces muertos al lector de pantalla; se reemplazó por un sufijo «, no disponible todavía» con `.solo-lectura` (`97eb4ad`).

## Lo que sigue
**Pendientes de Cristian:** correr «Actualizar base de pruebas» para aplicar `20270112120000_propinas_desvio_deshacer.sql` (#367, PR #402) y `20270114120000_descartar_cierre_preparado.sql` (#364, PR #403). También confirmar si Vercel corre con Fluid Compute y, cuando lo decida, el salto de versión a 0.1.0 al empezar a usarse con datos reales. Los tiempos de archivos grandes siguen sin medirse en la versión publicada. Banco de Córdoba y Brubank quedan para después, por decisión suya.

**Próximo tramo:** en revisión #370 y #371 (PR #410, versión 0.0.14, incluye #380 y #381); después siguen las pantallas de Mercado Pago y lo que se desprenda de las maquetas #375 y #390. Banco Galicia queda para después de Mercado Pago.
1. **Prueba R1.1:** las tres fichas ya están mergeadas. Cristian cierra el mes inventado de Fudo en la versión de prueba en menos de 15 minutos.
   - **Base de prueba:** la corrida `51859408597` (25/12/2026 22:45 UTC) sobre `8040c339` quedó en verde y aplicó las migraciones hasta `20270115120000_propinas_fudo_por_venta.sql` (#396, PR #405; #368, PR #404). Faltan aplicar `20270112120000_propinas_desvio_deshacer.sql` (#367, PR #402) y `20270114120000_descartar_cierre_preparado.sql` (#364, PR #403). #309, #313, #315, #318, #320, #321, #322, #323, #325, #327 (PR #338), #339 (PR #341), #345 (versión y estado), #356 (estado), #360 (estado), #365 (PR #376), #393 y las maquetas #328, #330, #332, #335, #336, #375 y #390 no traen migración.
   - Su correo de prueba ya está autorizado y entró a la app. Para otra cuenta: `insert into finperz_privado.altas_autorizadas (correo) values ('...');` en el SQL Editor de finperz-prueba (ver `docs/operacion/registro.md`). Cada autorización habilita **una sola** cuenta.
   - Regla general: cada vez que entran migraciones nuevas hay que volver a correr ese action antes de probar (lo corre Cristian: el CTO no tiene permiso de `actions: write`).
2. **Orden nuevo de Cristian (20/12/2026):** antes de los importadores de extractos de R2, se trabaja para que el ERP **se pueda usar a mano**. Los importadores se suman **de a uno** después. La primera ficha de ese tramo es el **menú lateral en la app real** (#180), que reemplaza los botones píldora del Inicio.
3. **R2 (bancos y billeteras):**
   - Maquetas de R2 aprobadas por Cristian y mergeadas (#162, `b254bb3`): arrancan en el Inicio con el menú lateral.
   - El corte en 9 fichas está aprobado: R2-A motor de extractos y conciliación; R2-B liquidaciones; R2-C1 a C4, un importador por formato; R2-D controles + MCP; R2-E1 y E2 pantallas.
   - Con formato conocido, Mercado Pago (2 cuentas, un formato, ya anotado) es el primer extracto de R2 (#326); Banco Galicia queda para después de Mercado Pago. Los importadores de extractos van de a uno. Banco de Córdoba y Brubank quedan para después por decisión de Cristian (22/12/2026).
   - **Banco Galicia:** formato recibido el 22/12 y anotado en la ficha #161 (archivo `.xlsx`, columnas A a F, títulos en la fila 6, datos desde la 7, fecha `dd/mm/aaaa`, movimiento de varios renglones, débito con signo menos y crédito en positivo). Queda sin comprobar solo la cuenta en dólares.
   - Preguntas contestadas por Cristian el 19/12:
     - **Liquidaciones:** siempre hay extracto de la liquidación, así que el desglose se toma de ahí.
     - **SIRCREB:** puede haber, según el cliente. El motor tiene que soportarlo, no asumir que no aparece.
     - **Extractos:** puede bajar uno por mes o parciales. El importador tiene que aceptar los dos casos.
     - **Ventas sin acreditar de más de 30 días:** se dejan pendientes **con motivo escrito** y el mes cierra igual. Una diferencia contra el saldo del extracto, nunca.
4. **Tasa municipal (`5.4.04`):** para más adelante, validar con fuente oficial la base de la tasa. La ficha #241 la ubica en `impuestos_directos_venta` y se puede cambiar sin tocar asientos.
5. **Lanzamiento comercial:** con el primer cliente que pague se pasa a Vercel Pro y Supabase Pro (unos USD 45 por mes). El plan gratis de Vercel no permite uso comercial.

## Deudas técnicas (sin ficha todavía)
- Acotar `--include-all` antes del piloto (por ejemplo, validando marcas de tiempo en el CI).
- Las maquetas de R1 `03-bandeja` y `05-resultado` muestran la propina como automática y quedaron viejas después de D-011.
- Unificar `Destino` y `DestinoProximo` en `menu-lateral.tsx` cuando R2 active los subniveles de «Mis tenencias».
- Subir logos propios de cada empresa: hoy el distintivo son iniciales de color porque no hay columna ni storage de logos.
- **7b-1, opcionales anotados:** una sucursal o un turno inactivo cuyos importes se compensan entre meses queda visible con todo en 0; en un mes cerrado, las sucursales se muestran con su nombre actual, no con el que tenían al cerrar.

## Entornos
- **Prueba:**
  - Supabase finperz-prueba (pooler `aws-0-sa-east-1`) y Vercel finperz.vercel.app.
  - Alta solo por invitación (trigger `registro_solo_invitacion`).
  - Base de prueba: la corrida `51859408597` (25/12/2026 22:45 UTC) sobre `8040c339` quedó en verde y aplicó las migraciones hasta `20270115120000_propinas_fudo_por_venta.sql` (#396, PR #405; #368, PR #404). Faltan aplicar `20270112120000_propinas_desvio_deshacer.sql` (#367, PR #402) y `20270114120000_descartar_cierre_preparado.sql` (#364, PR #403).
- **El proyecto de Supabase de Raus no se toca.**
- **Repositorio público** desde el 17/12: Actions es gratis.
  - Activados el secret scanning y la push protection.
  - No subir nada de infraestructura privada ni de máquinas personales.
  - **Antes de `listo-para-merge`:** confirmar que `refs/pull/N/merge` ya incluye el `main` actual; si quedó vieja, cerrar y reabrir el PR, esperar la referencia nueva y recién ahí poner la etiqueta. Lo mostró #247, que falló por probar la combinación anterior.
