# Fase 2: los recorridos del cierre de Raus
- **Autores:** CPO (orden y alcance) y Experto Contable (lo contable) — 03/12/2026
- **Estado:** **orden y forma de trabajo aprobados por Cristian (03/12)** (ver "Lo que definió Cristian"). El orden de los recorridos respeta las dependencias contables que marcó el Experto: puesta en marcha primero, Fudo antes que bancos, bancos antes que tarjetas, préstamos y sueldos, y stock y semáforo al final del mes.
- **Se apoya en:** [v1.md](v1.md) (recorrido de 10 pasos y criterios 1 a 24), `docs/metodo.md` (fases por recorridos, criterios como tareas de una persona, garantías G1 a G6), `docs/estado.md` (núcleo de la fase 1 terminado) y el manual de finperz (`.claude/skills/finperz-ui/SKILL.md`, `docs/diseno/README.md`).
- **Datos:** todos inventados, sobre "Café Ejemplo" (`fixtures/cafe-ejemplo.json`). Ningún dato real de Raus.

## La idea en tres líneas
La fase 1 dejó el motor: libros, asientos, períodos, bandeja, API y MCP. La fase 2 lo convierte en **el cierre de Raus, de a un recorrido por vez**. Cada recorrido sale con sus pantallas y se puede usar solo.
**Primero se recorre un cierre entero con un solo control (la caja)**, de la apertura del mes hasta el bloqueo, y después se suman los demás controles uno por uno. Así Cristian prueba la experiencia completa desde la primera entrega, no al final.

## Orden (aprobado)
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
- **Cuestionario de entrada** (pedido de Cristian, 03/12). Arma FINPERZ según las respuestas:
  1. **¿Cómo te llamás?**
  2. **¿Llevás tus finanzas personales?** Si dice que sí: qué bancos, billeteras, cuentas de inversión y tarjetas de crédito tiene. *En la fase 2 las respuestas se guardan y se usan para las tarjetas y la cuenta del titular. El libro personal llega después (v1, D2).*
  3. **¿Llevás tu empresa?** Si dice que sí:
     - qué **punto de venta** usa (Fudo, Cucina, Maxirest u otro). *En la fase 2 se conecta solo con Fudo; los demás se registran y su importador se suma cuando haya un cliente que lo use. El punto de venta propio de FINPERZ queda fuera de la v1;*
     - qué **bancos** tiene la empresa;
     - **por dónde cobra**: efectivo, tarjetas, QR, transferencias.
  4. **Mapa del flujo de cobro:** con esas respuestas se arma un dibujo de dónde entra la plata y adónde va (por ejemplo: venta en Fudo → tarjeta → liquidación → banco). Ese mismo mapa **define los controles del tablero**: cada flecha es algo que se concilia.
  5. **¿Desde qué fecha llevás FINPERZ?** Con esa fecha arranca el libro y se arma la apertura con los saldos de ese día.
- Con las respuestas, el asistente de puesta en marcha ya viene precargado, en pasos cortos:
  1. datos del negocio y condición fiscal (monotributo, con su categoría);
  2. plan de cuentas desde el modelo base, con la opción de renombrar o desactivar cuentas;
  3. cuentas de dinero: caja, bancos, billeteras, tarjetas con su titular y préstamos con su moneda;
  4. personas: titular, otros titulares de tarjeta y empleados;
  5. saldos iniciales, con el balance de apertura y el control de que cuadra;
  6. stock inicial, y la categoría del monotributo con los 12 meses anteriores (los usa R6).
- Invitar al contador vinculado y darle permisos (aprobar el cierre sí o no).
- **Afuera:** prender patas que no están en la v1 (personal completo, punto de venta propio, estudios), importadores de puntos de venta que no sean Fudo, e ingreso con Google.

**Pantallas:** login (pantalla especial del manual) · cuestionario de entrada · mapa del flujo de cobro · asistente de puesta en marcha · balance de apertura · usuarios y permisos · estado vacío del tablero ("todavía no abriste ningún mes. arrancá por el primero.").

- **Nota (dic-2026):** desde A3 (#101) el plan base va por rubros y cambiaron los códigos. Los códigos de este documento son los del plan viejo, salvo las propinas, que ya figuran como 2.1.06.01. Los códigos vigentes son los de la migración del plan base por rubros.

**Contable (Experto)**
- **Plan de cuentas:** el modelo "gastronomía" de F1-03 (monotributista, sin IVA; 5 rubros, 16 subrubros y 55 cuentas imputables). Se pueden renombrar y desactivar cuentas, pero **no** las mínimas, que los recorridos necesitan:
  - 1.1.01 Caja; 1.2.01 Tarjetas a acreditar; 1.2.02 QR a acreditar; 1.2.04 IIBB a recuperar; 1.3.01 Mercaderías;
  - 2.2.0x Tarjetas; 2.3.01 Sueldos a pagar; 2.4.01 Préstamo USD; 2.1.06.01 Propinas a distribuir;
  - 3.1.01 Capital; 3.1.02 Cuenta particular del titular; 3.2.01 Resultados acumulados;
  - 5.1.01 Costo de mercadería; 5.5.03 Diferencia de cambio; 5.6.01 Diferencias de caja; 5.6.02 Diferencias de redondeo.
- **Asiento de apertura** (tipo `apertura`, a la fecha de arranque):
  - al debe, los activos: caja, bancos y billeteras, "a acreditar" pendientes, adelantos, IIBB a recuperar, **stock inicial** y bienes de uso;
  - al haber, los pasivos: proveedores, **cada tarjeta por su deuda total, incluidas las cuotas futuras**, sueldos y cargas a pagar, **el préstamo en USD con su equivalente en pesos** a la cotización de la fecha de arranque (con fuente) e intereses a pagar;
  - la diferencia va a 3.1.01 Capital del titular. Si Cristian quiere separar resultados anteriores, una parte va a 3.2.01.
- **Stock inicial en la apertura:** el stock inicial se carga en R0 y su total entra en el asiento de apertura (1.3.01). Si no, la apertura no refleja el patrimonio y el primer costo de mercadería sale mal. Si en R6 se suma el detalle por producto, tiene que dar ese mismo total.
- **Casos borde:**
  - una cuenta en USD con saldo pero sin cotización de esa fecha → no se registra hasta cargar la cotización (automática o manual, marcada);
  - una tarjeta de otro titular (no el dueño) → su deuda va igual a 2.2.0x, y el titular queda como dato de la tarjeta.

**Criterios nuevos**
- R0.0. Cristian responde el cuestionario con datos inventados (empresa con Fudo, dos bancos, cobra en efectivo, tarjeta y QR) y **el mapa muestra cada camino de la plata**, con un control del tablero por cada flecha que se concilia.
- R0.1. Cristian pone en marcha Café Ejemplo **en menos de 30 minutos**, sin ayuda, con datos inventados, y el balance de apertura cuadra.
- R0.2. Si los saldos iniciales no cuadran, **no lo deja terminar** y le muestra la diferencia y en qué lado está.
- R0.3. Cristian invita a un contador sin permiso de aprobar el cierre. El contador entra, ve todo y **no puede aprobar el cierre**.
- R0.4. El préstamo de USD 5.000 (inventado) entra en 2.4.01 con su equivalente en pesos a la cotización de la fecha de arranque, **guardando la fuente**.
- R0.5. Una tarjeta con una compra en 6 cuotas, de las que faltan 4, abre con la deuda de **las 4 cuotas**, no solo la del próximo resumen.
- R0.6. El stock inicial inventado ($ 1.200.000) queda en 1.3.01 y es el "inicial" del primer cálculo del costo de mercadería.

---

## R1 · Caja con Fudo, y un primer cierre de punta a punta
**Alcance**
- Importar las exportaciones de Fudo con un **importador propio** ("código primero"). Cristian ya pasó el formato real: un archivo de **Ventas** (con las hojas **Pagos** y **Adiciones**), uno de **Gastos** y uno de **Movimientos de caja**. El detalle de columnas lo recibe el programador del recorrido **fuera del repositorio**, y las pruebas usan **archivos inventados con ese mismo formato**. La IA solo entra para un renglón que el programa no entiende.
- La bandeja muestra lo importado con su propuesta, y la persona confirma, corrige o enseña una regla.
- Asiento resumen por día y por medio de pago, y gastos de caja contra Caja.
- **Tablero de cierre** con un control: el mayor de Caja contra el saldo de Fudo, con su estado (✅, ⚠️ o ⏳) y la diferencia explicada.
- Abrir el mes, dejarlo listo, aprobar y bloquear. Corregir con una reversa.
- **El cierre es un botón** (pedido de Cristian): "Cerrar noviembre" corre los controles uno por uno, a la vista, y termina en "listo para aprobar" o en la lista de lo que falta.
- Informes mínimos: mayor de una cuenta y resultado del mes.
- El mismo recorrido por MCP: "importá el Fudo de noviembre y decime qué no cierra" y "dejame lista la caja de noviembre".
- **Afuera:** las cuentas "a cobrar" por procesador (tarjetas y QR) se crean acá, pero se cancelan en R2.

**Pantallas:** tablero de cierre del mes (la pantalla central de FINPERZ) · importar archivo · bandeja de revisión · mayor de una cuenta · resultado del mes · aprobación del cierre.

**Contable (Experto)**
- **Asiento resumen diario de Fudo** (uno por día; renglones por medio de pago):
  - **al debe:**
    - 1.1.01 Caja (efectivo);
    - 1.2.01 Tarjetas a acreditar (débito y crédito, por **bruto**);
    - 1.2.02 QR y billeteras a acreditar (por bruto);
  - **al haber:**
    - 4.1.01 Ventas de salón o 4.1.02 Delivery y apps (por canal de venta de Fudo);
  - **Descuentos y cortesías:** se registran por el neto cobrado. La cortesía no genera venta.
  - **Anulaciones:** restan de la venta del día en que se anuló.
  - **Propinas:** el resumen diario **no asienta propinas**: Fudo no las registra. Entran por el reporte de créditos de Mercado Pago: un crédito de salón que no concilia con ningún pago de Fudo (misma fecha, mismo importe bruto, uno a uno) va a la bandeja con la sugerencia «propina → 2.1.06.01», y una persona la confirma (billetera de MP al debe, 2.1.06.01 al haber). Si la hoja Propinas de Fudo trae un valor para una venta, esa venta queda en revisión hasta confirmar que la propina se toma de Mercado Pago. **Las propinas no son venta**: no suman a ingresos ni al semáforo del monotributo.
- **Gastos de caja:** la cuenta de gasto que propone la regla de la bandeja (5.3.0x, o 5.1.01 Costo de mercadería si es una compra de mercadería) contra 1.1.01 Caja. Las compras de mercadería **van al gasto, no al activo**: el stock se ajusta una vez por mes en R6.
- **Movimientos de caja que no son gasto:**
  - **retiro del titular:** 3.1.02 Cuenta particular contra Caja;
  - **aporte del titular:** Caja contra 3.1.02;
  - **depósito en el banco:** Banco contra Caja (se concilia en R2);
  - **adelanto a un empleado:** 1.2.03 Adelantos al personal contra Caja, con el empleado (se concilia en R4);
  - **reparto de propinas:** 2.1.06.01 contra Caja.
- **Arqueo:** si el efectivo contado difiere del saldo de Fudo, la diferencia va a 5.6.01 Diferencias de caja **con motivo**. Puede quedar con saldo deudor o acreedor.
- **Regla del control "Caja contra Fudo-matriz":**
  - para cada día del mes, saldo del mayor de 1.1.01 al cierre del día = saldo de caja de Fudo de ese día (o arqueo, si lo hay). El control del mes es el **último día**, pero el ⚠️ muestra **el primer día** en que se separan y los renglones de ese día;
  - además, **ventas del mes del libro (4.1.0x) = total de ventas de Fudo, sin propinas**. Esta segunda igualdad es la que después usa el semáforo del monotributo;
  - al centavo: cualquier diferencia ≠ 0 es ⚠️.
- **Casos borde:**
  - un día sin movimientos no genera asiento;
  - un archivo que trae días de dos meses parte los asientos por mes, y si un mes está cerrado, **rechaza los días de ese mes** con el mensaje de período cerrado;
  - un medio de pago nuevo en Fudo, que no está mapeado, queda en la bandeja y el control en ⏳.

**Criterios:** los de la v1 (2–5, 15–17, 20–22), más:
- R1.1. Con un mes de Fudo inventado, Cristian **deja el mes listo, lo aprueba y lo bloquea en menos de 15 minutos**. 
- R1.2. Un retiro del titular desde la caja, cargado en Fudo, **termina en la cuenta del titular**, no como gasto.
- R1.8. Cristian toca "Cerrar noviembre" y **ve correr cada control**, uno por uno, hasta "listo para aprobar" o la lista de lo que falta.
- R1.3. En el tablero, Cristian toca un ⚠️ y **ve qué días y qué renglones explican la diferencia**.
- R1.4. Un cobro de Mercado Pago de $ 1.000 (inventado) sin venta de Fudo conciliada se propone en la bandeja como propina; cuando una persona lo confirma, deja $ 1.000 en 2.1.06.01 Propinas a distribuir y **no suma a ventas ni al semáforo del monotributo**. Un día de ventas de Fudo no asienta propinas por sí solo.
- R1.5. Una diferencia de arqueo de −$ 500 va a 5.6.01 Diferencias de caja, con motivo.
- R1.6. Una anulación de venta en Fudo resta de la venta de ese día; no queda como gasto.
- R1.7. Un archivo de Fudo con días de octubre (cerrado) y de noviembre registra solo noviembre y **avisa qué días rechazó y por qué**.

---

## R1b · Mis finanzas, versión mínima (gancho del piloto)
**Decidido por Cristian el 08/12/2026:** se adelanta, justo después de R1, como gancho del piloto (la usan todos, tengan o no negocio).

**Alcance mínimo**
- Botón flotante "Mis finanzas" en todas las pantallas; solo lo ve la persona (no el contador, salvo que lo comparta).
- Carga de gastos e ingresos a mano y **por chat** ("Gasté 12.500 en el súper con la Visa": el asistente propone y la persona confirma).
- **Presupuesto mensual por categoría**, con aviso al 80 % y al pasarse.
- **Retiros espejo:** un retiro del titular en un negocio entra también en sus finanzas (criterio del Experto, PR #66).
- Por dentro, el mismo motor contable (libro del sujeto personal, G1 a G8); por fuera, sin debe ni haber.

**Afuera de la versión mínima:** metas de ahorro, deudas y cuotas, gastos compartidos, importar resúmenes de banco y tarjeta, carga por WhatsApp.

**Diseño de referencia:** prototipo en la rama `diseno/app` (panel "Mis finanzas").

---

## R2 · Bancos y billeteras
**Alcance**
- Importadores propios para los extractos de los bancos y billeteras que usa Raus (a relevar con Cristian, sin subir extractos reales).
- Reconocer comisiones, impuesto a los débitos y créditos, acreditaciones de tarjetas y QR (cancelan el "a cobrar" de R1) y transferencias a proveedores. La bandeja propone el resto.
- Retenciones y percepciones de IIBB sufridas como **crédito a recuperar, con aviso**.
- Control: el mayor de cada banco contra el saldo final del extracto.
- **Afuera:** la conexión automática con bancos.

**Pantallas:** importar extracto · conciliación (extracto de un lado, libro del otro) · el control en el tablero.

**Contable (Experto)**
- **Acreditación de tarjetas o QR** (por liquidación del procesador):
  - **al debe:**
    - Banco o billetera, por el neto acreditado;
    - 5.3.05 Comisiones de tarjetas, QR y apps, por la comisión **más su IVA**: para el monotributista el IVA es **costo** y va junto, en la misma cuenta;
    - 1.2.04 IIBB a recuperar, por las retenciones de IIBB de la liquidación, con aviso;
    - 5.4.0x o 5.3.06, por otras retenciones o cargos de la liquidación, según el caso.
  - **al haber:** 1.2.01 o 1.2.02, por el **bruto** de las ventas que liquida.
- **Impuesto a los débitos y créditos (Ley 25.413)** y comisiones bancarias: 5.3.06 contra Banco. Para un monotributista no es pago a cuenta de nada, así que es **gasto**.
- **SIRCREB y otras retenciones de IIBB en las acreditaciones:** 1.2.04 IIBB a recuperar contra Banco, con un **aviso**: a un monotributista unificado de Córdoba en principio no le corresponden, y se pueden pedir de vuelta *(validar con la norma vigente)*. Se acumulan en 1.2.04 hasta que se recuperan o se dan de baja con motivo.
- **Transferencias:**
  - a un proveedor: 2.1.01 Proveedores contra Banco;
  - entre cuentas propias: Banco B contra Banco A, sin resultado. Las dos puntas se concilian, cada una en su extracto;
  - del o al titular: 3.1.02 Cuenta particular.
- **Control:**
  - el saldo del mayor de cada banco y billetera = el saldo final del extracto, al centavo;
  - además, en 1.2.01 y 1.2.02 solo pueden quedar ventas de los **últimos días** del mes, pendientes de acreditar. Si hay "a acreditar" de **más de 30 días**, queda ⚠️ (una venta que nunca se cobró o una liquidación que falta).
- **Casos borde:**
  - una liquidación que agrupa ventas de dos meses cancela el "a acreditar" de los dos;
  - un contracargo o una devolución de tarjeta resta de la venta del mes en que ocurre, no del mes original (que puede estar cerrado).

**Criterios:** v1-6, más:
- R2.1. La acreditación inventada de una liquidación de tarjeta, con comisión y retención, **cancela exactamente el "a cobrar" de Fudo** de esos días, y la diferencia queda explicada.
- R2.2. Un movimiento que el sistema no reconoce **queda en la bandeja y el control queda en ⏳** hasta que alguien lo resuelve.
- R2.3. Una liquidación de tarjeta de $ 100.000 brutos con $ 3.000 de comisión acredita $ 97.000 y deja 1.2.01 en cero para esas ventas.
- R2.4. Si quedan "a acreditar" de **más de 30 días**, el tablero lo muestra en ⚠️: es una venta que nunca se cobró.
- R2.5. Una transferencia entre dos cuentas propias no genera resultado: queda Banco A contra Banco B.
- R2.6. Una liquidación inventada de $ 100.000 brutos, con $ 3.000 de comisión, $ 630 de IVA de la comisión y $ 500 de retención de IIBB, acredita $ 95.870. Deja 1.2.01 en cero, $ 3.630 en 5.3.05 (el IVA es costo para el monotributista) y $ 500 en 1.2.04, **con el aviso**.

---

## R3 · Tarjetas de crédito y cuenta del titular
**Alcance**
- Importadores propios para los resúmenes de las tarjetas que usa Raus.
- Cada consumo se marca como del negocio o personal: reglas primero, después la IA, y la persona confirma. Lo personal del titular va a su cuenta; lo de otro titular, a un saldo con esa persona.
- Cuotas futuras como deuda; consumos en USD; intereses, impuestos y percepciones del resumen.
- Control: la deuda de cada tarjeta contra el resumen.
- Vista de la **cuenta del titular**: cuánto puso y cuánto sacó en el mes.

**Pantallas:** importar resumen · clasificar consumos (negocio o personal, de a muchos a la vez) · cuenta del titular.

**Contable (Experto)**
- **Por cada resumen de tarjeta:**
  - **consumo del negocio:** el gasto (5.3.0x, o 5.1.01 Costo de mercadería si es una compra de mercadería) contra 2.2.0x Tarjeta;
  - **consumo personal del titular dueño:** 3.1.02 Cuenta particular contra la tarjeta. No es gasto del negocio;
  - **consumo de otro titular** (no el dueño):
    - si es personal de esa persona, queda un **crédito con esa persona** (1.2.0x "Saldo con titular X");
    - si es del negocio, va como gasto, igual que con el dueño;
  - **intereses, cargos financieros, impuestos y percepciones del resumen** (incluido el IVA de esos cargos, que es costo): 5.5.02 Intereses y cargos de tarjetas. Las percepciones de IIBB, si las hay, van a 1.2.04 con aviso.
- **Consumo en cuotas:** el consumo entra **entero** al gasto o al activo en el mes de la compra, y la deuda de la tarjeta sube por el total, incluidas las cuotas futuras. Cada resumen siguiente **no vuelve a registrar gasto**: solo concilia la cuota contra la deuda que ya estaba. *(El control lo hace la regla de cuotas: cuota esperada = cuota del resumen.)*
- **Consumo en USD:** se registra en pesos a la **cotización que usa el resumen**, no a la BNA del día. Si después se paga en dólares, o a otra cotización, la diferencia va a 5.5.03 Diferencia de cambio.
- **Pago del resumen:**
  - el pago es 2.2.0x contra Banco o Caja;
  - si es el **pago mínimo**, el saldo queda en la tarjeta y los intereses llegan en el próximo resumen (5.5.02).
- **Control:** la deuda del mayor de cada tarjeta = **saldo del resumen + cuotas futuras informadas en el resumen**, al cierre del resumen. Si el resumen cierra a mitad de mes, el control se hace contra el último resumen cerrado, con los consumos posteriores aparte.
- **Casos borde:**
  - una devolución o anulación de un consumo, en el resumen, revierte la clasificación original (negocio o personal);
  - un consumo marcado personal que se repite el mes siguiente **llega ya clasificado** (regla aprendida), pero la persona lo confirma.

**Criterios:** v1-7 y v1-8, más:
- R3.1. Cristian marca 20 consumos inventados del mismo comercio como "negocio" **de una sola vez**, y el mes siguiente ese comercio llega ya clasificado.
- R3.2. Un consumo en USD de un resumen inventado entra en pesos **a la cotización del resumen** (la que usa la tarjeta), no a la BNA del día, y la diferencia con el pago queda explicada.
- R3.3. Un pago mínimo deja el saldo restante en la tarjeta, y los intereses del resumen siguiente van a 5.5.02.
- R3.4. Un consumo personal ya marcado **no se vuelve a proponer como del negocio** si se repite el mes siguiente: la regla quedó aprendida.
- R3.5. Una compra inventada de $ 60.000 en 6 cuotas entra entera al gasto en el mes de la compra, y **los resúmenes siguientes no agregan gasto**: solo bajan la deuda.
- R3.6. Un consumo personal de otro titular, de $ 20.000, queda como **crédito con esa persona** y no toca la cuenta del dueño ni el resultado.

---

## R4 · Sueldos
**Alcance**
- Importar o cargar la planilla de sueldos del mes: por empleado, sueldo, adicionales, adelantos y forma de pago.
- Devengado por empleado, con las provisiones de SAC y vacaciones.
- Conciliación de lo pagado (adelantos, efectivo y transferencias, que vienen de R1 y R2) contra sueldos a pagar, **por empleado**.
- **Afuera:** la liquidación, los recibos y el F.931.

**Pantallas:** cargar planilla · conciliación por empleado (quién está al día y a quién le falta cuánto).

**Contable (Experto)**
- **Devengado mensual, por empleado** (un asiento por mes, con un renglón por empleado y concepto):
  - **sueldo bruto y adicionales:** 5.2.01 Sueldos y jornales contra 2.3.01 Sueldos y jornales a pagar (por el neto) y 2.3.02 Cargas sociales a pagar (por los aportes retenidos al empleado);
  - **contribuciones patronales:** 5.2.02 Cargas sociales contra 2.3.02;
  - **provisión de SAC del mes:** 5.2.03 contra 2.3.03 SAC a pagar. Es 1/12 de la remuneración del mes (la planilla puede traer el cálculo; si no, el sistema lo calcula y lo muestra);
  - **provisión de vacaciones:** 5.2.03 contra 2.3.04 Vacaciones a pagar, con el criterio que defina Cristian (por ejemplo, proporcional por mes);
  - **personal eventual:** 5.2.04 Personal eventual contra Caja o Banco si se paga en el día, o contra 2.3.01 si se paga después. Tiene empleado, igual que los demás.
- **Pagos:**
  - transferencia o efectivo del sueldo: 2.3.01 contra Banco o Caja;
  - **adelanto antes del devengado:** 1.2.03 Adelantos al personal contra Caja o Banco (viene de R1 o R2). Al devengar, se compensa: 2.3.01 contra 1.2.03;
  - **pago del F.931:** 2.3.02 contra Banco (aunque el F.931 se arme afuera).
- **Pago del SAC y de las vacaciones:** se cancela la provisión acumulada (2.3.03 o 2.3.04). **Solo la diferencia** entre lo pagado y lo provisionado va a resultado (5.2.03).
- **Control:**
  - **por empleado:** saldo de 2.3.01 + 1.2.03 = lo que la planilla dice que se le debe (o el adelanto que tiene a favor). Cualquier diferencia es ⚠️ y muestra el empleado y el monto;
  - además, 2.3.02 al pagar el F.931 queda en cero para ese mes.
- **Casos borde:**
  - un empleado que se va a mitad de mes: su liquidación final cancela su SAC y sus vacaciones provisionados;
  - un adelanto mayor que el sueldo deja saldo a favor del negocio en 1.2.03, para el mes siguiente.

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

**Contable (Experto)**
- **Préstamos en USD**
  - **pago de cuota:**
    - al debe, 2.4.01 Préstamo en USD por el capital (en USD, con su equivalente en pesos a la cotización del día del pago) y 2.4.02 Intereses a pagar por los intereses devengados en meses anteriores;
    - al debe, 5.5.01 Intereses de préstamos por los del mes;
    - al haber, Banco.
  - **intereses devengados no pagados al cierre:** 5.5.01 contra 2.4.02, según el cronograma (días del mes por la tasa).
  - **revaluación al cierre** (un asiento propio del cierre): el saldo en USD de 2.4.01 por la cotización de cierre menos el saldo en pesos del libro, contra 5.5.03 Diferencia de cambio. Si sube el dólar es pérdida (debe de 5.5.03), y si baja, ganancia (haber).
  - **la diferencia entre la cotización del pago y la del último cierre** también va a 5.5.03.
  - **la fuente y el tipo de cada cotización** quedan guardados en cada asiento: BNA vendedor billete por defecto, configurable por préstamo.
- **Servicios recurrentes**
  - **con factura en el mes:** el gasto (5.3.02 energía, 5.3.01 alquiler, 5.3.03 gas, agua e internet) contra 2.1.02 Servicios y gastos devengados a pagar, o contra Banco si se paga en el día.
  - **sin factura al cierre:** **provisión** por el monto estimado (la última factura, o lo que diga Cristian), con la marca "provisión", contra 2.1.02.
  - **cuando llega la factura del mes provisionado:** se cancela la provisión y **la diferencia va al gasto del mes en que llega la factura**, sin tocar el mes cerrado.
  - **los kWh de cada factura de EPEC** se guardan como dato del servicio: los usa el semáforo del monotributo (R6).
- **Controles:**
  - **saldo en USD de 2.4.01 = saldo del cronograma** (o del resumen del banco), y saldo en pesos = USD × cotización de cierre, al centavo con la regla de F1-03;
  - **cada servicio marcado como recurrente tiene su devengado del mes**, con factura o con provisión. Si falta, queda en ⏳.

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

**Contable (Experto)**
- **Qué entra al costo de mercadería** (se registra en 5.1.01 Costo de mercadería al comprar; no pasa por 1.3.01):
  - las materias primas y los productos que se venden o se usan para producir lo que se vende: café, leche, insumos de cocina, bebidas, panificados, etcétera;
  - **no entran:** los descartables y la limpieza (van a 5.3.04), el equipamiento (1.4.01) ni los servicios.
  - Para el monotributista, el costo es el **total de la factura**, con IVA, porque no hay crédito fiscal.
- **Ajuste del stock, al cierre:** las compras ya están en 5.1.01. El ajuste mueve **solo la variación del stock (final − inicial)** entre 1.3.01 Mercaderías y 5.1.01, y **no vuelve a sumar las compras**. Si final > inicial: 1.3.01 al debe y 5.1.01 al haber por la diferencia; si final < inicial, al revés. Así 1.3.01 queda con el valor del conteo final y 5.1.01 queda en **inicial + compras del mes − final**. El "final" es el conteo valuado al último precio de compra (supuesto de la v1, configurable; el criterio queda escrito en el libro y es el mismo todos los meses).
  - **Consumo del titular o del personal** (si se registra aparte): 3.1.02 o 5.2.0x contra 5.1.01 (la compra ya está en 5.1.01; esto la saca del costo), antes de hacer el ajuste del stock.
- **Control del stock:**
  - sin conteo final, el mes no cierra (⏳);
  - **costo negativo** (final mayor que inicial + compras) → se rechaza con el aviso "revisá el conteo o faltan compras";
  - margen bruto del mes contra el promedio de los 3 meses anteriores: si se aparta más de lo configurado (por ejemplo, 10 puntos), ⚠️.
- **Qué cuenta como ingreso para el tope del monotributo:**
  - **sí:** las ventas del libro (4.1.0x), netas de anulaciones y descuentos, **sin propinas**;
  - **no:** los aportes del titular, las transferencias entre cuentas propias, las devoluciones de tarjeta ni los créditos de IIBB.
  - El semáforo suma los **últimos 12 meses**: los meses anteriores al arranque salen de la carga inicial, y los demás **salen del libro**, no de un número cargado a mano.
- **Parámetros del monotributo:**
  - ingresos brutos anuales; energía eléctrica consumida (kWh, de las facturas de EPEC de R5); alquileres devengados (de R5); superficie afectada (dato fijo).
  - **Los topes y los valores de cada categoría se cargan en la tabla normativa con vigencia y los valido yo con la norma vigente antes de cada carga** (también cada actualización semestral). En la fase 2 no se fijan en el código.
  - El semáforo es **informativo**: un rojo no impide cerrar, pero queda registrado en el cierre.
- **Casos borde:**
  - una compra de mercadería pagada con la tarjeta (R3) entra igual al costo;
  - un mes con el conteo cargado pero sin las compras del último día da un costo menor del real: el control de margen lo detecta.

**Criterios:** v1-11 y v1-12, más:
- R6.1. Con inicial $ 1.000.000, compras $ 600.000 (cargadas al gasto en 5.1.01) y final $ 700.000, el ajuste es 5.1.01 al debe y 1.3.01 al haber por $ 300.000: el costo de mercadería queda exactamente en $ 900.000 y 1.3.01 en $ 700.000.
- R6.2. Un conteo final mayor que inicial + compras da un costo negativo y **se rechaza con un aviso**: "revisá el conteo o faltan compras".
- R6.3. El criterio de valuación del conteo queda escrito en el libro y **es el mismo todos los meses**.
- R6.4. Los meses anteriores al arranque salen de la carga inicial; los demás salen **del libro, no de un número cargado a mano**.
- R6.5. El semáforo usa el tope **vigente en cada fecha** y muestra la fuente del dato.
- R6.6. Una propina, un aporte del titular y una transferencia entre cuentas propias **no suman al semáforo**.
- R6.7. Con inicial $ 500.000, compras $ 600.000 y final $ 700.000 (inventados), el ajuste es 1.3.01 al debe y 5.1.01 al haber por $ 200.000: el costo queda en $ 400.000 y las compras no se suman dos veces.

---

## R7 · El cierre completo y la prueba final
**Alcance**
- El tablero con **todos** los controles de R1 a R6.
- "Cerrame noviembre" por MCP de punta a punta: la IA hace los pasos 2 a 8 y el mes espera la aprobación.
- Informes: mayores, sumas y saldos, resultado del mes y cuenta del titular.
- La prueba del paso a SAS (criterio 23, solo el modelo de datos).
- La **prueba del agente nuevo** (método §9).
- Después, **Cristian cierra dos meses reales de Raus en paralelo** con sus planillas (criterio 24). Esos datos no se suben al repositorio.
- **Medición contra la línea de base:** hoy el cierre de Raus le lleva a Cristian **unas 8 horas por mes**, y varía según los proveedores. En los dos meses en paralelo se mide cuánto lleva en FINPERZ.

**Pantallas:** tablero completo · sumas y saldos · resultado del mes · historial del cierre (qué hizo la IA y quién aprobó).

**Contable (Experto)**
- **Orden de los controles en el tablero** (el mismo orden de trabajo, porque cada uno depende de los anteriores):
  1. **Bandeja vacía:** no quedan propuestas sin confirmar (⏳ si quedan).
  2. **Caja contra Fudo** (R1).
  3. **Bancos y billeteras contra extracto**, más los **"a acreditar"** viejos (R2).
  4. **Tarjetas contra resumen** (R3).
  5. **Sueldos a pagar por empleado** (R4).
  6. **Préstamos en USD contra cronograma, con la revaluación hecha**, y **servicios devengados** (R5).
  7. **Stock y costo de mercadería** (R6).
  8. **Semáforo del monotributo** (R6), informativo.
  9. **Cuadre general:** sumas y saldos cuadra, y el resultado del mes coincide con la variación del patrimonio menos los movimientos de la cuenta del titular.
- **Qué diferencias se pueden aceptar con motivo (⚠️ → cerrar igual):**
  - diferencia de **arqueo de caja** (ya está en 5.6.01, con su motivo);
  - **"a acreditar" de más de 30 días**, mientras se reclama al procesador;
  - **margen bruto** fuera del rango;
  - **sueldos a pagar** con saldo por un pago que se hace después del cierre (con el empleado y la fecha prevista);
  - **semáforo** en amarillo o en rojo (informativo).
- **Qué no se puede aceptar (hay que corregir antes de cerrar):**
  - **banco contra extracto** y **tarjeta contra resumen**: la fuente es exacta; una diferencia es un movimiento que falta o que está mal;
  - **préstamo en USD contra cronograma**;
  - **sumas y saldos que no cuadra** (no debería pasar nunca: sería un error del sistema);
  - **todo lo que está en ⏳:** falta información (conteo de stock, un extracto o un resumen sin importar, la bandeja con pendientes, un servicio sin devengar).
- **Antes de aprobar, el tablero vuelve a correr todos los controles.** Si el libro cambió después de "listo para cerrar", pide preparar de nuevo (nota de F1-05).
- **El resultado del ejercicio** se arrastra solo de un mes al otro, sin asiento manual. La refundición queda para el cierre anual (fuera de la fase 2).

**Criterios:** v1-23 y v1-24, más:
- R7.1. Con un mes completo de Café Ejemplo, **la IA deja el mes listo en un solo pedido**, y Cristian lo revisa y lo aprueba **en menos de 30 minutos**.
- R7.2. El resultado del mes del tablero coincide con la variación del patrimonio menos los movimientos de 3.1.02 Cuenta particular.
- R7.3. El resultado del ejercicio se arrastra solo de un mes al otro, sin asiento manual. La refundición queda para el cierre anual, fuera de la fase 2.
- R7.4. **Antes de aprobar, se vuelven a correr los controles.** Si el libro cambió después de "listo para cerrar", la aprobación pide prepararlo de nuevo.
- R7.5. Con banco contra extracto en ⚠️, **el sistema no ofrece aceptar con motivo**: muestra qué movimiento falta o sobra.
- R7.7. En los dos meses reales en paralelo, **el cierre en FINPERZ lleva bastante menos que las 8 horas de hoy**. Propongo como meta **2 horas o menos** (ver F2-D5).
- R7.6. Con un "a acreditar" de 40 días aceptado con motivo, el mes cierra y **el motivo queda en el historial del cierre**.

**En todas las pantallas (mirada contable):** montos con punto de miles y coma decimal, con signo y no solo con color; cada renglón del mayor abre su asiento y muestra su origen (Fudo, extracto, resumen, IA o manual); toda diferencia del tablero lleva a los renglones que la explican.

---

## Lo que queda afuera de la fase 2
Todo lo que la v1 deja afuera (impuestos salvo el semáforo, facturación, POS, libro personal, estudios), más: conexión automática con bancos, ingreso con Google, OAuth para MCP (si el Arquitecto no lo pone antes) y las mejoras pendientes de la fase 1 (ver `docs/estado.md`), que el CEO ubica donde corresponda.

## Lo que definió Cristian (03/12)
| # | Tema | Definición |
|---|---|---|
| F2-D1 | Orden de los recorridos | **R0 a R7**, como está arriba. |
| F2-D2 | Pantallas | Se diseñan con el manual de finperz **antes de programar cada recorrido**, y Cristian las aprueba. |
| F2-D3 | Formatos de archivo | Se pasan **de a uno, al arrancar cada recorrido** (Fudo ya está, para R1). Nunca se suben archivos reales: las pruebas usan archivos inventados con el mismo formato. |
| F2-D4 | Línea de base | Hoy el cierre de Raus lleva **unas 8 horas por mes**, y varía según los proveedores. Se mide contra eso en R7. |
| — | Cuestionario de entrada y "el cierre es un botón" | Pedidos de Cristian, ya incorporados en R0 y R1. |

## Decisión abierta
| # | Decisión | Recomendación |
|---|---|---|
| F2-D5 | **Meta de tiempo del cierre en FINPERZ** (criterio R7.7) | **2 horas o menos por mes**, contra las 8 de hoy. Ese número es el que vende FINPERZ: "lo que te llevaba un día, ahora te lleva un rato". |
