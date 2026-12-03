# Fase 2: los recorridos del cierre de Raus
- **Autores:** CPO (orden y alcance) y Experto Contable (lo contable) — 03/12/2026
- **Estado:** **propuesta para que Cristian la apruebe.**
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
- **Contable (Experto):** plantillas de asiento, controles y casos borde.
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
  5. saldos iniciales, con el balance de apertura y el control de que cuadra.
- Invitar al contador vinculado y darle permisos (aprobar el cierre sí o no).
- **Queda para R6:** stock inicial y los 12 meses del monotributo.
- **Afuera:** las preguntas de entrada que prenden patas (con un solo cliente se configura a mano) y el ingreso con Google.

**Pantallas:** login (pantalla especial del manual) · asistente de puesta en marcha · balance de apertura · usuarios y permisos · estado vacío del tablero ("todavía no abriste ningún mes. arrancá por el primero.").

**Contable (Experto):** *a completar*: modelo base del plan de cuentas para una cafetería monotributista, cuentas mínimas obligatorias y cómo se arma el asiento de apertura.

**Criterios nuevos**
- R0-a. Cristian pone en marcha Café Ejemplo **en menos de 30 minutos**, sin ayuda, con datos inventados, y el balance de apertura cuadra.
- R0-b. Si los saldos iniciales no cuadran, **no lo deja terminar** y le muestra la diferencia y en qué lado está.
- R0-c. Cristian invita a un contador sin permiso de aprobar el cierre. El contador entra, ve todo y **no puede aprobar el cierre**.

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

**Contable (Experto):** *a completar*: plantilla del asiento diario de Fudo (ventas, medios de pago, propinas, diferencias de caja), plantilla de gastos de caja, retiros del titular desde la caja, y la regla exacta del control "Caja contra Fudo-matriz".

**Criterios:** los de la v1 (2–5, 15–17, 20–22), más:
- R1-a. Con un mes de Fudo inventado, Cristian **deja el mes listo, lo aprueba y lo bloquea en menos de 15 minutos**. Hoy le lleva bastante más en planillas (a medir con Cristian).
- R1-b. Un retiro del titular desde la caja, cargado en Fudo, **termina en la cuenta del titular**, no como gasto.
- R1-c. En el tablero, Cristian toca un ⚠️ y **ve qué días y qué renglones explican la diferencia**.

---

## R2 · Bancos y billeteras
**Alcance**
- Importadores propios para los extractos de los bancos y billeteras que usa Raus (a relevar con Cristian, sin subir extractos reales).
- Reconocer comisiones, impuesto a los débitos y créditos, acreditaciones de tarjetas y QR (cancelan el "a cobrar" de R1) y transferencias a proveedores. La bandeja propone el resto.
- Retenciones y percepciones de IIBB sufridas como **crédito a recuperar, con aviso**.
- Control: el mayor de cada banco contra el saldo final del extracto.
- **Afuera:** la conexión automática con bancos.

**Pantallas:** importar extracto · conciliación (extracto de un lado, libro del otro) · el control en el tablero.

**Contable (Experto):** *a completar*: plantillas para el impuesto al cheque, las comisiones con IVA (que para el monotributista es costo), las acreditaciones con retenciones y la regla de SIRCREB.

**Criterios:** v1-6, más:
- R2-a. La acreditación inventada de una liquidación de tarjeta, con comisión y retención, **cancela exactamente el "a cobrar" de Fudo** de esos días, y la diferencia queda explicada.
- R2-b. Un movimiento que el sistema no reconoce **queda en la bandeja y el control queda en ⏳** hasta que alguien lo resuelve.

---

## R3 · Tarjetas de crédito y cuenta del titular
**Alcance**
- Importadores propios para los resúmenes de las tarjetas que usa Raus.
- Cada consumo se marca como del negocio o personal: reglas primero, después la IA, y la persona confirma. Lo personal del titular va a su cuenta; lo de otro titular, a un saldo con esa persona.
- Cuotas futuras como deuda; consumos en USD; intereses, impuestos y percepciones del resumen.
- Control: la deuda de cada tarjeta contra el resumen.
- Vista de la **cuenta del titular**: cuánto puso y cuánto sacó en el mes.

**Pantallas:** importar resumen · clasificar consumos (negocio o personal, de a muchos a la vez) · cuenta del titular.

**Contable (Experto):** *a completar*: plantillas de consumo en cuotas, consumo en USD y pago del resumen, y el saldo con otro titular.

**Criterios:** v1-7 y v1-8, más:
- R3-a. Cristian marca 20 consumos inventados del mismo comercio como "negocio" **de una sola vez**, y el mes siguiente ese comercio llega ya clasificado.
- R3-b. Un consumo en USD de un resumen inventado **queda en pesos al tipo del resumen**, y la diferencia con el pago queda explicada.

---

## R4 · Sueldos
**Alcance**
- Importar o cargar la planilla de sueldos del mes: por empleado, sueldo, adicionales, adelantos y forma de pago.
- Devengado por empleado, con las provisiones de SAC y vacaciones.
- Conciliación de lo pagado (adelantos, efectivo y transferencias, que vienen de R1 y R2) contra sueldos a pagar, **por empleado**.
- **Afuera:** la liquidación, los recibos y el F.931.

**Pantallas:** cargar planilla · conciliación por empleado (quién está al día y a quién le falta cuánto).

**Contable (Experto):** *a completar*: plantilla del devengado, provisiones de SAC y vacaciones, cargas sociales y empleados eventuales.

**Criterios:** v1-13, más:
- R4-a. Un adelanto en efectivo cargado en Fudo (R1) **aparece imputado al empleado correcto** en la conciliación, sin volver a cargarlo.

---

## R5 · Préstamos en USD y servicios
**Alcance**
- Préstamos: cronograma de cuotas, cuota pagada, intereses devengados y diferencia de cambio al cierre. Las cotizaciones son reales (F2-01: ArgentinaDatos y BCRA, BNA vendedor billete por defecto, configurable).
- Servicios recurrentes (luz, alquiler, internet): devengado mensual, provisión si no llegó la factura y cancelación con la factura real.
- Controles: saldo en USD contra el cronograma; ningún servicio recurrente sin devengar.

**Pantallas:** préstamo con su cronograma · servicios del mes (cuáles están devengados y cuáles provisionados).

**Contable (Experto):** *a completar*: plantillas de cuota, intereses devengados y diferencia de cambio, y provisión y cancelación de servicios.

**Criterios:** v1-9, v1-10 y v1-14.

---

## R6 · Stock y semáforo del monotributo
**Alcance**
- Stock inicial (puesta en marcha) y conteo de fin de mes cargado a mano, valuado al último precio de compra (supuesto de la v1, configurable). Costo de la mercadería vendida = inicial + compras − final.
- Monotributo: categoría y los 12 meses anteriores (se cargan una sola vez), semáforo con alertas al 80 % y al 95 % y proyección. Los parámetros salen de las tablas con vigencia.
- Controles: no se cierra sin conteo; semáforo visible en el tablero.

**Pantallas:** conteo de stock (lista de productos con cantidad) · semáforo del monotributo.

**Contable (Experto):** *a completar*: qué compras entran al costo y cuáles no, los parámetros vigentes del monotributo (validados) y qué cuenta como "ingreso" para el tope.

**Criterios:** v1-11 y v1-12.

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

**Contable (Experto):** *a completar*: el orden de los controles en el tablero, qué diferencias se pueden aceptar con motivo y cuáles no.

**Criterios:** v1-23 y v1-24, más:
- R7-a. Con un mes completo de Café Ejemplo, **la IA deja el mes listo en un solo pedido**, y Cristian lo revisa y lo aprueba **en menos de 30 minutos**.

---

## Lo que queda afuera de la fase 2
Todo lo que la v1 deja afuera (impuestos salvo el semáforo, facturación, POS, libro personal, estudios), más: conexión automática con bancos, ingreso con Google, OAuth para MCP (si el Arquitecto no lo pone antes) y las mejoras pendientes de la fase 1 (ver `docs/estado.md`), que el CEO ubica donde corresponda.

## Decisiones para Cristian
| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| F2-D1 | **Orden de los recorridos** | (A) El de arriba. (B) Otro orden. | **A**: primero un cierre entero con un solo control (caja), y después sumar controles por volumen de trabajo. |
| F2-D2 | **Cuándo se diseña cada pantalla** | (A) Antes de cada recorrido, con aprobación de Cristian. (B) Todas juntas al principio. | **A**: cada recorrido enseña algo que cambia el siguiente. Antes de R0 se aprueba solo el "esqueleto": menú, tablero y bandeja. |
| F2-D3 | **Archivos de muestra** | (A) Cristian pasa el **formato** (columnas, sin datos) de Fudo, sus bancos y sus tarjetas, y armamos archivos inventados con ese formato. (B) Trabajar con formatos genéricos. | **A**: sin el formato real, los importadores no sirven para Raus. Nunca se suben archivos reales. |
| F2-D4 | **Medir el tiempo de cierre de hoy** | Que Cristian anote cuánto le lleva hoy cada paso del cierre | Sí: es la vara para los criterios con tiempo (R0-a, R1-a, R7-a). |
