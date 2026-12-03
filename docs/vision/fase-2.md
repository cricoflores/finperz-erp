# Fase 2: los recorridos del cierre de Raus
- **Autores:** CPO (orden y alcance) y Experto Contable (lo contable) — 03/12/2026
- **Estado:** **propuesta para que Cristian la apruebe.** El orden de los recorridos respeta las dependencias contables que marcó el Experto: puesta en marcha primero, Fudo antes que bancos, bancos antes que tarjetas, préstamos y sueldos, y stock y semáforo al final del mes.
- **Se apoya en:** [v1.md](v1.md) (recorrido de 10 pasos y criterios 1 a 24), `docs/metodo.md` (fases por recorridos, criterios como tareas de una persona, garantías G1 a G6), `docs/estado.md` (núcleo de la fase 1 terminado) y el manual de finperz (`.claude/skills/finperz-ui/SKILL.md`, `docs/diseno/README.md`).
- **Datos:** todos inventados, sobre "Café Ejemplo" (`fixtures/cafe-ejemplo.json`). Ningún dato real de Raus.

## La idea en tres líneas
La fase 1 dejó el motor: libros, asientos, períodos, bandeja, API y MCP. La fase 2 lo convierte en **el cierre de Raus, de a un recorrido por vez**. Cada recorrido sale con sus pantallas y se puede usar solo.
**Primero se recorre un cierre entero con un solo control (la caja)**, de la apertura del mes hasta el bloqueo, y después se suman los demás controles uno por uno. Así Cristian prueba la experiencia completa desde la primera entrega, no al final.

## Orden propuesto
| # | Recorrido | Pasos de la v1 | Criterios de la v1 | Por qué en este lugar |
|---|---|---|---|---|
| **R0** | Entrar y poner en marcha el negocio | 0 | 1, 18, 19 | Sin login, plan de cuentas, cuentas de dinero ni saldos iniciales no hay nada que cerrar. |
| **R1** | **Caja con Fudo, y un primer cierre de punta a punta** | 1, 2, 8, 9, 10 | 2–5, 15–17, 20–22 | Fudo es lo que más volumen y más horas le lleva a Cristian. Al terminar R1 se puede **cerrar y bloquear un mes con un solo control**, también por MCP. |
| **R2** | Bancos y billeteras | 3 | 6 | Ahí se acreditan los cobros con tarjeta y QR que salen de Fudo, así que se conecta con R1. |
| **R3** | Tarjetas de crédito y cuenta del titular | 4 | 7, 8 | Es el paso más manual de hoy y el que más mezcla la plata personal con la del negocio. |
| **R4** | Sueldos | 7 | 13 | Tiene una conciliación por empleado con muchos renglones; conviene hacerla con el tablero ya probado. |
| **R5** | Préstamos en USD y servicios | 5, 6 | 9, 10, 14 | Son pocos renglones por mes. Usa las cotizaciones reales (F2-01, issue #37, ya definida). |
| **R6** | Stock y semáforo del monotributo | 7b, 7c | 11, 12 | Se hacen una vez por mes y dependen de que las compras y las ventas ya estén cargadas (R1 a R3). |
| **R7** | El cierre completo y la prueba final | 8–10 completos | 23, 24 | Junta todo: tablero con todos los controles, "cerrame noviembre" de punta a punta, informes y la prueba del paso a SAS. Termina con **Cristian cerrando dos meses reales en paralelo** (criterio 24). |

**Lo que ya existe y no se vuelve a hacer:** las garantías G1 a G6, los permisos, la idempotencia, la bandeja, la API y el MCP (fase 1). Cada recorrido de la fase 2 las **usa y las prueba de nuevo en su caso**: una importación repetida, un período cerrado, otro usuario.

---

## Cómo se lee cada recorrido
- **Alcance:** qué entra y qué no.
- **Pantallas:** qué ve y qué hace la persona. Se diseñan con el manual de finperz y Cristian las aprueba antes de programarlas (`docs/diseno/README.md`).
- **Contable (Experto):** asientos con las cuentas del plan modelo "gastronomía" (F1-03), controles del cierre y casos borde.
- **Criterios:** tareas de una persona, comprobables, con datos inventados. Se agregan a los de la v1, no los reemplazan.

---

## R0 · Entrar y poner en marcha el negocio
**Alcance**
- Entrar con email y contraseña, más un segundo factor (TOTP, ya está en el núcleo).
- Crear el negocio con un asistente de puesta en marcha en pasos cortos:
  1. datos del negocio y condición fiscal (monotributo, con su categoría);
  2. plan de cuentas desde el modelo base, con la opción de renombrar o desactivar cuentas;
  3. cuentas de dinero: caja, bancos, billeteras, tarjetas con su titular y préstamos con su moneda;
  4. personas: titular, otros titulares de tarjeta y empleados;
  5. saldos iniciales, con el balance de apertura y el control de que cuadra;
  6. stock inicial, y la categoría del monotributo con los 12 meses anteriores (los usa R6).
- Invitar al contador vinculado y darle permisos (aprobar el cierre sí o no).
- **Afuera:** las preguntas de entrada que prenden patas (con un solo cliente se configura a mano) y el ingreso con Google.

**Pantallas:** login (pantalla especial del manual) · asistente de puesta en marcha · balance de apertura · usuarios y permisos · estado vacío del tablero ("todavía no abriste ningún mes. arrancá por el primero.").

**Contable (Experto):** se usa el plan modelo "gastronomía" de F1-03.
- **Asiento de apertura** con los saldos a la fecha de arranque, contra 3.1.01 Capital del titular; la diferencia del patrimonio, contra 3.2.01 Resultados acumulados.
- **Control:** el balance de apertura cuadra, y cada cuenta de dinero, tarjeta y préstamo coincide con su comprobante (extracto, resumen, cronograma).

**Criterios nuevos**
- R0.1. Cristian pone en marcha Café Ejemplo **en menos de 30 minutos**, sin ayuda, con datos inventados, y el balance de apertura cuadra.
- R0.2. Si los saldos iniciales no cuadran, **no lo deja terminar** y le muestra la diferencia y en qué lado está.
- R0.3. Cristian invita a un contador sin permiso de aprobar el cierre. El contador entra, ve todo y **no puede aprobar el cierre**.
- R0.4. El préstamo de USD 5.000 (inventado) entra en 2.4.01 con su equivalente en pesos a la cotización de la fecha de arranque, **guardando la fuente**.
- R0.5. Una tarjeta con una compra en 6 cuotas, de las que faltan 4, abre con la deuda de **las 4 cuotas**, no solo la del próximo resumen.
- R0.6. El stock inicial inventado ($ 1.200.000) queda en 1.3.01 y es el "inicial" del primer cálculo del costo de mercadería.

---

## R1 · Caja con Fudo, y un primer cierre de punta a punta
**Alcance**
- Importar las exportaciones de Fudo (ventas por medio de pago y gastos de caja) con un **importador propio** ("código primero"). La IA solo entra para un renglón que el programa no entiende.
- La bandeja muestra lo importado con su propuesta, y la persona confirma, corrige o enseña una regla.
- Asiento resumen por día y por medio de pago, y gastos de caja contra Caja.
- **Tablero de cierre** con un control: el mayor de Caja contra el saldo de Fudo, con su estado (✅, ⚠️ o ⏳) y la diferencia explicada.
- Abrir el mes, dejarlo listo, aprobar y bloquear. Corregir con una reversa.
- Informes mínimos: mayor de una cuenta y resultado del mes.
- El mismo recorrido por MCP: "importá el Fudo de noviembre y decime qué no cierra" y "dejame lista la caja de noviembre".
- **Afuera:** las cuentas "a cobrar" por procesador (tarjetas y QR) se crean acá, pero se cancelan en R2.

**Pantallas:** tablero de cierre del mes (la pantalla central de FINPERZ) · importar archivo · bandeja de revisión · mayor de una cuenta · resultado del mes · aprobación del cierre.

**Contable (Experto):**
- **Ventas** (resumen por día y por medio de pago): Caja (efectivo), 1.2.01 Tarjetas a acreditar y 1.2.02 QR a acreditar, al debe; 4.1.01 Ventas de salón o 4.1.02 Delivery y apps, al haber. **Las propinas van a 2.6.01 Propinas a distribuir, no a ventas.**
- **Gastos de caja:** el gasto que corresponda contra 1.1.01 Caja.
- **Retiro del titular:** 3.1.02 Cuenta particular contra Caja.
- **Control:** el mayor de 1.1.01 Caja cierra contra el saldo de caja de Fudo, y las ventas del mes contra el total de ventas de Fudo.

**Criterios:** los de la v1 (2–5, 15–17, 20–22), más:
- R1.1. Con un mes de Fudo inventado, Cristian **deja el mes listo, lo aprueba y lo bloquea en menos de 15 minutos**. Hoy le lleva bastante más en planillas (a medir con Cristian).
- R1.2. Un retiro del titular desde la caja, cargado en Fudo, **termina en la cuenta del titular**, no como gasto.
- R1.3. En el tablero, Cristian toca un ⚠️ y **ve qué días y qué renglones explican la diferencia**.
- R1.4. Una venta con propina de $ 1.000 (inventada) deja $ 1.000 en 2.6.01, y **no suma a ventas ni al semáforo del monotributo**.
- R1.5. Una diferencia de arqueo de −$ 500 va a 5.6.01 Diferencias de caja, con motivo.
- R1.6. Una anulación de venta en Fudo resta de la venta de ese día; no queda como gasto.

---

## R2 · Bancos y billeteras
**Alcance**
- Importadores propios para los extractos de los bancos y billeteras que usa Raus (a relevar con Cristian, sin subir extractos reales).
- Reconocer comisiones, impuesto a los débitos y créditos, acreditaciones de tarjetas y QR (cancelan el "a cobrar" de R1) y transferencias a proveedores. La bandeja propone el resto.
- Retenciones y percepciones de IIBB sufridas como **crédito a recuperar, con aviso**.
- Control: el mayor de cada banco contra el saldo final del extracto.
- **Afuera:** la conexión automática con bancos.

**Pantallas:** importar extracto · conciliación (extracto de un lado, libro del otro) · el control en el tablero.

**Contable (Experto):**
- **Acreditación de tarjetas o QR:** Banco y 5.3.05 Comisiones al debe; 1.2.01 o 1.2.02 al haber, por el bruto.
- **Impuesto a los débitos y créditos y gastos bancarios:** 5.3.06.
- **Retención de IIBB / SIRCREB:** 1.2.04 A recuperar, con aviso.
- **Transferencia a proveedor:** 2.1.01 Proveedores.
- **Controles:** el mayor de cada banco cierra contra el saldo final del extracto; los "a acreditar" (1.2.01 y 1.2.02) quedan solo con lo vendido en los últimos días del mes.

**Criterios:** v1-6, más:
- R2.1. La acreditación inventada de una liquidación de tarjeta, con comisión y retención, **cancela exactamente el "a cobrar" de Fudo** de esos días, y la diferencia queda explicada.
- R2.2. Un movimiento que el sistema no reconoce **queda en la bandeja y el control queda en ⏳** hasta que alguien lo resuelve.
- R2.3. Una liquidación de tarjeta de $ 100.000 brutos con $ 3.000 de comisión acredita $ 97.000 y deja 1.2.01 en cero para esas ventas.
- R2.4. Si quedan "a acreditar" de **más de 30 días**, el tablero lo muestra en ⚠️: es una venta que nunca se cobró.
- R2.5. Una transferencia entre dos cuentas propias no genera resultado: queda Banco A contra Banco B.

---

## R3 · Tarjetas de crédito y cuenta del titular
**Alcance**
- Importadores propios para los resúmenes de las tarjetas que usa Raus.
- Cada consumo se marca como del negocio o personal: reglas primero, después la IA, y la persona confirma. Lo personal del titular va a su cuenta; lo de otro titular, a un saldo con esa persona.
- Cuotas futuras como deuda; consumos en USD; intereses, impuestos y percepciones del resumen.
- Control: la deuda de cada tarjeta contra el resumen.
- Vista de la **cuenta del titular**: cuánto puso y cuánto sacó en el mes.

**Pantallas:** importar resumen · clasificar consumos (negocio o personal, de a muchos a la vez) · cuenta del titular.

**Contable (Experto):**
- **Consumos del negocio:** el gasto contra 2.2.0x Tarjeta. **Personales del titular:** 3.1.02 Cuenta particular contra la tarjeta. **De otro titular:** un saldo con esa persona (crédito o deuda, según quién le debe a quién).
- **Intereses, cargos e impuestos del resumen:** 5.5.02. **Pago del resumen:** tarjeta contra Banco.
- **Control:** la deuda de cada tarjeta cierra contra el **saldo del resumen más las cuotas futuras**.

**Criterios:** v1-7 y v1-8, más:
- R3.1. Cristian marca 20 consumos inventados del mismo comercio como "negocio" **de una sola vez**, y el mes siguiente ese comercio llega ya clasificado.
- R3.2. Un consumo en USD de un resumen inventado entra en pesos **a la cotización del resumen** (la que usa la tarjeta), no a la BNA del día, y la diferencia con el pago queda explicada.
- R3.3. Un pago mínimo deja el saldo restante en la tarjeta, y los intereses del resumen siguiente van a 5.5.02.
- R3.4. Un consumo personal ya marcado **no se vuelve a proponer como del negocio** si se repite el mes siguiente: la regla quedó aprendida.

---

## R4 · Sueldos
**Alcance**
- Importar o cargar la planilla de sueldos del mes: por empleado, sueldo, adicionales, adelantos y forma de pago.
- Devengado por empleado, con las provisiones de SAC y vacaciones.
- Conciliación de lo pagado (adelantos, efectivo y transferencias, que vienen de R1 y R2) contra sueldos a pagar, **por empleado**.
- **Afuera:** la liquidación, los recibos y el F.931.

**Pantallas:** cargar planilla · conciliación por empleado (quién está al día y a quién le falta cuánto).

**Contable (Experto):**
- **Devengado por empleado:** sueldo 5.2.01 contra 2.3.01; cargas sociales 5.2.02 contra 2.3.02; provisión mensual de SAC y vacaciones 5.2.03 contra 2.3.03 y 2.3.04; personal eventual 5.2.04.
- **Pagos:** contra 2.3.01, o contra 1.2.03 Adelantos al personal si se pagan antes del devengado.
- **Control:** 2.3.01 Sueldos a pagar cierra **por empleado**, y 2.3.02 cierra contra el F.931 del mes cuando se paga.

**Criterios:** v1-13, más:
- R4.1. Un adelanto en efectivo cargado en Fudo (R1) **aparece imputado al empleado correcto** en la conciliación, sin volver a cargarlo.
- R4.2. Un adelanto de $ 100.000 pagado el 15 queda en 1.2.03 y se compensa contra el sueldo del mes. Si queda saldo, el tablero muestra el empleado y el monto.
- R4.3. Al pagar el SAC de junio, la provisión acumulada se cancela y **solo la diferencia** va a resultado.
- R4.4. En las pruebas, los empleados son inventados. Los datos reales nunca van al repositorio.

---

## R5 · Préstamos en USD y servicios
**Alcance**
- Préstamos: cronograma de cuotas, cuota pagada, intereses devengados y diferencia de cambio al cierre. Las cotizaciones son reales (F2-01: ArgentinaDatos y BCRA, BNA vendedor billete por defecto, configurable).
- Servicios recurrentes (luz, alquiler, internet): devengado mensual, provisión si no llegó la factura y cancelación con la factura real.
- Controles: saldo en USD contra el cronograma; ningún servicio recurrente sin devengar.

**Pantallas:** préstamo con su cronograma · servicios del mes (cuáles están devengados y cuáles provisionados).

**Contable (Experto):**
- **Pago de cuota:** 2.4.01 (en USD con su equivalente) y 5.5.01 Intereses, contra Banco. **Intereses devengados no pagados:** 5.5.01 contra 2.4.02.
- **Revaluación al cierre** del saldo al tipo de cierre: 2.4.01 contra 5.5.03 Diferencia de cambio. Es un asiento propio del cierre.
- **Servicios:** el gasto del mes (5.3.0x) contra 2.1.02 Servicios a pagar; la factura de un mes ya provisionado cancela la provisión.
- **Controles:** el saldo en USD cierra contra el cronograma, y el saldo en pesos es igual al saldo en USD por la cotización de cierre (al centavo, con la regla de F1-03); cada servicio recurrente tiene su devengado del mes, con factura o con provisión.

**Criterios:** v1-9, v1-10 y v1-14, más:
- R5.1. Con USD 4.000 de saldo, si la cotización de cierre sube de 1.000 a 1.100 (inventadas), la diferencia de cambio del mes es **$ 400.000 de pérdida** en 5.5.03, y el pasivo queda en $ 4.400.000.
- R5.2. La revaluación no se confunde con la cuota, y **no necesita reversa** el mes siguiente: cada mes se revalúa contra el saldo anterior.
- R5.3. El pago de la cuota usa la cotización del día del pago, y la diferencia contra el saldo revaluado va a 5.5.03.
- R5.4. La provisión de luz por $ 50.000 y la factura real por $ 53.000 del mes siguiente: la diferencia de $ 3.000 va al gasto **del mes de la factura**, sin tocar el mes cerrado.
- R5.5. Los kWh de la factura de luz se guardan como dato del servicio y **los usa el semáforo del monotributo**.

---

## R6 · Stock y semáforo del monotributo
**Alcance**
- Stock inicial (cargado en R0) y conteo de fin de mes cargado a mano, valuado al último precio de compra (supuesto de la v1, configurable). Costo de la mercadería vendida = inicial + compras − final.
- Monotributo: con la categoría y los 12 meses anteriores cargados en R0, semáforo con alertas al 80 % y al 95 % y proyección. Los parámetros salen de las tablas con vigencia.
- Controles: no se cierra sin conteo; semáforo visible en el tablero.

**Pantallas:** conteo de stock (lista de productos con cantidad) · semáforo del monotributo.

**Contable (Experto):**
- **Compras de mercadería:** 1.3.01 contra Proveedores, Caja o Tarjeta. **Al cierre:** 5.1.01 Costo de mercadería vendida contra 1.3.01, por inicial + compras − final.
- **Controles:** sin conteo final, el mes queda en ⏳. Si el margen bruto del mes se aparta del promedio de los 3 meses anteriores más de lo configurado (por ejemplo, 10 puntos), queda en ⚠️.
- **Semáforo:** no genera asientos. Toma los ingresos de los últimos 12 meses (ventas del libro, sin propinas) y los demás parámetros (energía, alquiler, superficie) contra la categoría vigente de la tabla normativa. **Es informativo:** un rojo no impide cerrar, pero queda registrado en el cierre.

**Criterios:** v1-11 y v1-12, más:
- R6.1. Con inicial $ 1.000.000, compras $ 600.000 y final $ 700.000, el costo de mercadería es exactamente $ 900.000.
- R6.2. Un conteo final mayor que inicial + compras da un costo negativo y **se rechaza con un aviso**: "revisá el conteo o faltan compras".
- R6.3. El criterio de valuación del conteo queda escrito en el libro y **es el mismo todos los meses**.
- R6.4. Los meses anteriores al arranque salen de la carga inicial; los demás salen **del libro, no de un número cargado a mano**.
- R6.5. El semáforo usa el tope **vigente en cada fecha** y muestra la fuente del dato.

---

## R7 · El cierre completo y la prueba final
**Alcance**
- El tablero con **todos** los controles de R1 a R6.
- "Cerrame noviembre" por MCP de punta a punta: la IA hace los pasos 2 a 8 y el mes espera la aprobación.
- Informes: mayores, sumas y saldos, resultado del mes y cuenta del titular.
- La prueba del paso a SAS (criterio 23, solo el modelo de datos).
- La **prueba del agente nuevo** (método §9).
- Después, **Cristian cierra dos meses reales de Raus en paralelo** con sus planillas (criterio 24). Esos datos no se suben al repositorio.

**Pantallas:** tablero completo · sumas y saldos · resultado del mes · historial del cierre (qué hizo la IA y quién aprobó).

**Contable (Experto):** el tablero junta los controles de R1 a R6 con su estado y la diferencia explicada. El cierre sigue las reglas de F1-05: en orden, aprobado por una persona y con motivo para cada ⚠️.

**Criterios:** v1-23 y v1-24, más:
- R7.1. Con un mes completo de Café Ejemplo, **la IA deja el mes listo en un solo pedido**, y Cristian lo revisa y lo aprueba **en menos de 30 minutos**.
- R7.2. El resultado del mes del tablero coincide con la variación del patrimonio menos los movimientos de 3.1.02 Cuenta particular.
- R7.3. El resultado del ejercicio se arrastra solo de un mes al otro, sin asiento manual. La refundición queda para el cierre anual, fuera de la fase 2.
- R7.4. **Antes de aprobar, se vuelven a correr los controles.** Si el libro cambió después de "listo para cerrar", la aprobación pide prepararlo de nuevo.

**En todas las pantallas (mirada contable):** montos con punto de miles y coma decimal, con signo y no solo con color; cada renglón del mayor abre su asiento y muestra su origen (Fudo, extracto, resumen, IA o manual); toda diferencia del tablero lleva a los renglones que la explican.

---

## Lo que queda afuera de la fase 2
Todo lo que la v1 deja afuera (impuestos salvo el semáforo, facturación, POS, libro personal, estudios), más: conexión automática con bancos, ingreso con Google, OAuth para MCP (si el Arquitecto no lo pone antes) y las mejoras pendientes de la fase 1 (ver `docs/estado.md`), que el CEO ubica donde corresponda.

## Decisiones para Cristian
| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| F2-D1 | **Orden de los recorridos** | (A) El de arriba. (B) Otro orden. | **A**: primero un cierre entero con un solo control (caja), y después sumar controles por volumen de trabajo. |
| F2-D2 | **Cuándo se diseña cada pantalla** | (A) Antes de cada recorrido, con aprobación de Cristian. (B) Todas juntas al principio. | **A**: cada recorrido enseña algo que cambia el siguiente. Antes de R0 se aprueba solo el "esqueleto": menú, tablero y bandeja. |
| F2-D3 | **Archivos de muestra** | (A) Cristian pasa el **formato** (columnas, sin datos) de Fudo, sus bancos y sus tarjetas, y armamos archivos inventados con ese formato. (B) Trabajar con formatos genéricos. | **A**: sin el formato real, los importadores no sirven para Raus. Nunca se suben archivos reales. |
| F2-D4 | **Medir el tiempo de cierre de hoy** | Que Cristian anote cuánto le lleva hoy cada paso del cierre | Sí: es la vara para los criterios con tiempo (R0.1, R1.1, R7.1). |
