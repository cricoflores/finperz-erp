# Mapa funcional de las 5 patas de FINPERZ
- **Escrito por:** Experto Funcional Contable — 2026-11-30
- **Estado:** borrador para la visión y el alcance de la v1. **No es una especificación**: los requisitos están a alto nivel y el detalle se arma cuando Cristian apruebe cada pata.
- **Relacionado:** [`docs/vision/las-5-patas.md`](../vision/las-5-patas.md) · `docs/decisiones.md` · [`docs/referencias/argentina-comparativa.md`](../referencias/argentina-comparativa.md)

> Los ejemplos son inventados. La normativa argentina cambia seguido: alícuotas, topes, categorías y artículos se toman de **tablas parametrizables con vigencia**, nunca fijos en el código. Lo marcado **(validar)** hay que confirmarlo con la norma vigente antes de especificar. Lo marcado **[S1]…[S4]** es un supuesto que depende de las preguntas pendientes a Cristian (al final del documento).

## La idea en una línea
FINPERZ son cinco patas que se prenden por separado: **Finanzas personales**, **Finanzas del negocio (ERP)**, **Contabilidad e impuestos**, **Punto de venta** y **Estudios contables**. Todas escriben sobre un **núcleo común**, con **un libro contable por sujeto** (una persona o una empresa con su CUIT). La regla contable de fondo es simple: **cada operación nace una sola vez, en la pata donde ocurre, y desde ahí genera su asiento**. Nadie carga dos veces.

```
 Punto de venta ──(ventas y caja del día)─────┐
                                              ▼
 Finanzas del negocio ──(compras, bancos,──► Contabilidad e impuestos ──► IVA, IIBB, Ganancias,
                         sueldos, pasivos)    ▲  (sobre cada sujeto)        Bienes Personales,
                                              │                            estados contables
 Finanzas personales ──(retiros, aportes,─────┘
                        gastos mezclados)

 Estudios contables: ven y controlan a muchos sujetos (sus clientes) desde un tablero,
                     usando el mismo motor y con permisos por sujeto.
```

---

## 0. El núcleo común: lo que tiene que existir sí o sí
Sin esto, las patas no pueden compartir una contabilidad consistente. Es lo primero que se construye, sea cual sea la pata que se prenda.

| Pieza | Para qué | Notas contables |
|---|---|---|
| **Sujetos contables** | Cada persona humana y cada empresa, con CUIT/CUIL, condición fiscal (monotributo, responsable inscripto, exento), jurisdicciones y fecha de cierre de ejercicio | Cada sujeto tiene **su propio libro**. El dueño y su sociedad son dos sujetos distintos. Excepción: la **persona humana con actividad** (unipersonal o monotributista) es un solo sujeto fiscal con **dos libros**, "Negocio" y "Personal" (ver el apartado sobre Raus). |
| **Usuarios, roles y permisos por sujeto** | Quién ve y quién opera cada sujeto: dueño, empleado, contador, estudio | Es clave para la pata 5 y para que el contador del negocio no vea lo personal si el dueño no quiere. |
| **Terceros** | Clientes, proveedores, empleados, bancos, procesadores de pago | Con CUIT, condición frente a IVA e IIBB y padrones (alícuotas de percepción y retención). **Un mismo tercero puede servir a varios sujetos.** |
| **Plan de cuentas** | Uno por sujeto, a partir de modelos base (persona, pyme de servicios, gastronomía) | Cuentas imputables y de rubro, con marcas de IVA, IIBB, moneda y centro de costo. |
| **Monedas y tipos de cambio** | Pesos, USD y otras | Cada movimiento se guarda en su moneda, con su tipo de cambio y la **fuente y fecha** de ese tipo de cambio. Las cotizaciones se traen **solas de APIs abiertas**: BCRA para el oficial; DolarApi o ArgentinaDatos para el MEP y la historia. Por defecto se usa el **BNA vendedor**, configurable por préstamo **[S3]**. |
| **Períodos y bloqueo** | Abrir y cerrar meses y ejercicios | Un período cerrado no se toca: se corrige con un asiento de ajuste en el período abierto. Quién puede cerrar depende del rol. |
| **Plantillas de asiento** | Cómo cada tipo de operación de cada pata se transforma en asiento | Configurables por sujeto. El usuario ve su operación y el contador ve el asiento. |
| **Tablas normativas con vigencia** | Alícuotas, topes, categorías de monotributo, índices de inflación, vencimientos | Se actualizan sin tocar código. |
| **Motor de controles** | Los controles "el mayor contra la fuente" del cierre | Lo usan la pata 3 y la pata 5. Es el diferencial frente al mercado. |
| **Trazabilidad y adjuntos** | Cada asiento sabe de qué operación viene, quién la hizo y con qué documento | Es la auditoría. Vale igual si opera una persona, un proceso automático o una IA por MCP (ver la visión). |

---

## 1. Lo transversal: la plata del dueño y los flujos entre patas

### El problema
En la pyme chica la plata del dueño y la del negocio están mezcladas, y Raus es un caso típico:
- El dueño **retira** plata de la caja o del banco para gastos propios.
- El dueño **pone** plata propia para pagar un proveedor o cubrir un saldo.
- La **tarjeta de crédito** que usa el negocio está a nombre de una persona y mezcla consumos del negocio con consumos personales. Encima hay varias tarjetas de distintos titulares.
- Un **préstamo** a nombre de la persona se usa en el negocio, o al revés.

Si no se separa, salen mal tres cosas: el resultado del negocio (gastos que no son del negocio), el crédito fiscal de IVA (se toma IVA de compras personales) y la DDJJ del dueño (no cierra la variación patrimonial).

### Requisitos
1. **Cuenta particular del dueño o socio** en el negocio (patrimonio o crédito/deuda con el socio, según el tipo de sociedad **[S1]**). Todo movimiento entre el dueño y el negocio pasa por ahí.
2. **Operaciones espejo.** Si la pata 1 está prendida, un retiro se registra **una vez** y genera **dos asientos, uno en cada sujeto**, vinculados entre sí. Un control verifica que los saldos recíprocos coincidan (lo que el negocio le debe al dueño contra lo que el dueño tiene a cobrar).
3. **Clasificación ítem por ítem de la tarjeta.** Cada consumo del resumen se marca como *negocio* o *personal*. Las reglas fijas (comercio conocido, antecedentes) clasifican primero y la IA propone solo lo nuevo; la persona confirma. El IVA de un consumo marcado *personal* no se computa como crédito fiscal.
4. **Tarjetas y titulares.** Cada tarjeta tiene titular (una persona) y "sujeto que la usa" (puede ser el negocio). El pasivo se registra en el sujeto que la usa y el titular queda como dato.
5. **Aviso, no decisión.** En una sociedad (SRL o SA), los retiros de socios sin respaldo pueden tratarse en Ganancias como **disposición de fondos a favor de terceros**, con renta presunta **(validar)**. En una unipersonal o una SAS de un solo socio el tratamiento cambia. El sistema **avisa** cuando la cuenta particular crece sin regularizarse, pero el tratamiento lo decide el contador.

### Flujos entre patas y su asiento
| Hecho | Nace en | Asiento en el negocio | Asiento en la persona (si la pata 1 está prendida) |
|---|---|---|---|
| Venta del día en el POS | Pata 4 (o Fudo) | Caja / "A cobrar" por procesador **a** Ventas (por alícuota) + IVA débito fiscal; propinas aparte | — |
| Acreditación de la tarjeta o QR | Pata 2 (banco) | Banco + Comisiones + IVA crédito + Retenciones sufridas **a** "A cobrar" por procesador | — |
| Compra a proveedor | Pata 2 | Gasto o mercadería + IVA crédito + Percepciones **a** Proveedor | — |
| Retiro del dueño (caja o banco) | Pata 2 o 4 | Cuenta particular **a** Caja/Banco | Banco/Efectivo personal **a** Retiros de la empresa |
| Aporte del dueño para pagar un proveedor | Pata 2 | Proveedor **a** Cuenta particular | Aportes a la empresa **a** Banco personal |
| Consumo personal con la tarjeta del negocio | Pata 2 (resumen) | Cuenta particular **a** Tarjeta a pagar (sin IVA crédito) | Gasto personal **a** Retiros de la empresa |
| Gasto del negocio con la tarjeta personal | Pata 1 (resumen) | Gasto + IVA crédito (si hay factura a nombre del negocio) **a** Cuenta particular | Crédito contra la empresa **a** Tarjeta personal |
| **Sueldo o retribución del dueño** **[S1]** | Pata 2 | Depende de la figura: **(a)** socio gerente en relación de dependencia: Sueldos **a** Sueldos a pagar, con cargas, como cualquier empleado; **(b)** honorarios de director o gerente: Honorarios **a** Honorarios a pagar (régimen propio en Ganancias, **validar**); **(c)** unipersonal o monotributista: **no hay sueldo**, es retiro a cuenta particular | (a) ingreso en relación de dependencia; (b) honorarios; (c) retiro |
| Resultado del ejercicio | Pata 3 | Refundición a Resultados no asignados / cuenta del dueño (unipersonal) | Base de la DDJJ de Ganancias (unipersonal) o participación en la sociedad para Bienes Personales |

### Riesgos de juntar finanzas personales y del negocio en un mismo producto
- **Confidencialidad.** El contador del negocio o un empleado no tienen por qué ver lo personal del dueño. Por eso los permisos van **por sujeto**, y el dueño decide qué comparte.
- **Que el sistema "decida" lo impositivo.** Clasificar un gasto como personal o del negocio, o definir el tratamiento de un retiro, tiene consecuencias fiscales. El sistema **propone y avisa**; la decisión queda registrada con quién la tomó.
- **El monotributista.** Si sus consumos o depósitos personales se mezclan con los del negocio, los parámetros de exclusión del régimen pueden saltar sin que lo note **(validar parámetros vigentes)**. Separar bien es protegerlo.
- **La justificación patrimonial queda a la vista.** Si los datos no cierran (el patrimonio crece más de lo que explican los ingresos), el sistema lo muestra. Es útil y es justo lo que el contador necesita saber, pero es sensible: se muestra solo al dueño y a quien él autorice.
- **Doble cómputo.** Las acciones y participaciones en una sociedad argentina tributan Bienes Personales a través de la sociedad (responsable sustituto). La pata 1 las informa, pero no las vuelve a gravar.
- **Datos personales.** Corre la Ley de Protección de Datos Personales: hay que pedir consentimiento, limitar los datos a lo necesario y dejarlos exportar y borrar. Esto va al Arquitecto.
- **Responsabilidad profesional.** Todo cálculo de DDJJ es un **borrador**. Lo presenta y lo firma el contribuyente o su contador.

**¿La pata 1 tiene que "saber" de impuestos personales?** Sí, pero separado en capas:
- La **pata 1** registra el patrimonio y los movimientos: cuentas, bienes, deudas, consumos.
- Los **cálculos de Ganancias, Bienes Personales y monotributo** son la **pata 3 aplicada al sujeto persona**.

Así, quien solo quiere ordenar su plata no ve impuestos. Quien prende "¿Querés llevar tus impuestos?" (la pregunta de entrada) usa el mismo motor que el negocio. Y el contador del estudio (pata 5) lo puede revisar.

---

## Pata 1. Finanzas personales
**Para qué:** que la persona ordene su plata y, si quiere, llegue a sus DDJJ sin planillas.

### Requisitos contables
- Cuentas personales: bancos, billeteras (Mercado Pago, etc.), efectivo, **dólares y otras monedas**, inversiones, cripto y tarjetas.
- Registrar cada movimiento en su moneda, con su tipo de cambio. El patrimonio se valúa a fecha de corte.
- Registro de bienes: inmuebles, rodados, participaciones en sociedades, créditos y deudas.
- Importar extractos y resúmenes con **lectores propios por formato**; la IA solo entra para lo nuevo.

### Requisitos impositivos (con la pata 3 prendida sobre el sujeto persona)
- **Monotributo:** categoría vigente, control de los parámetros (facturación de los últimos 12 meses y los demás que pida la norma), alerta de **recategorización semestral** y de exclusión, y vencimiento de la cuota mensual. **(validar parámetros vigentes)**
- **Ganancias de personas humanas:**
  - Rentas por categoría: alquileres, rentas financieras, resultado del negocio si es unipersonal, sueldo si es empleado.
  - **Deducciones personales y gastos deducibles** con su tope: alquiler de vivienda, prepaga y gastos médicos, servicio doméstico, intereses hipotecarios, seguros, donaciones, educación, entre otros. Cada uno con su tope y su porcentaje en una tabla con vigencia. **(validar lista y topes)**
  - Si es empleado en relación de dependencia: armar lo que se carga en **SIRADIG** para que el empleador retenga bien.
  - DDJJ anual: un borrador con todo lo anterior.
- **Bienes Personales:** valuación al 31/12 de cada bien según las reglas del impuesto, mínimo no imponible y exenciones (por ejemplo, casa habitación). **(validar)** Las acciones y participaciones se informan, pero no se pagan dos veces (ver riesgos).
- **Justificación patrimonial:** el patrimonio al cierre menos el del inicio tiene que explicarse por ingresos menos consumo. El sistema calcula el **consumo** del año y avisa si no cierra.

### Qué le pasa a la contabilidad
La pata 1 lleva **el libro del sujeto persona**. Con el negocio se conecta solo por las **operaciones espejo** (punto 1).

---

## Pata 2. Finanzas del negocio (ERP)
**Para qué:** registrar la operación del negocio, que es la fuente de casi todos los asientos. **Es el corazón del cierre mensual de Raus.**

### Requisitos por área
- **Compras y proveedores**
  - Factura recibida (A, B, C, ticket), con IVA discriminado, **percepciones sufridas** (IVA, IIBB) y otros impuestos.
  - Cuenta corriente por proveedor.
  - Control cruzado contra **Mis Comprobantes de ARCA**: lo que el proveedor emitió y nosotros no cargamos, y al revés.
- **Ventas y clientes**
  - Si las ventas vienen del POS propio o de uno externo (Fudo), se importan como **resumen diario por medio de pago**, no ticket por ticket. Para Fudo, primero un lector propio de su exportación o su API.
  - Clientes con cuenta corriente, cuando los haya.
- **Tesorería y bancos**
  - Movimientos de bancos y billeteras.
  - **Conciliación bancaria** con reglas por concepto: comisiones, **impuesto a los débitos y créditos (Ley 25.413)** con su parte computable como pago a cuenta de Ganancias, **SIRCREB** como pago a cuenta de IIBB y retenciones sufridas en acreditaciones. **(validar porcentajes)**
- **Tarjetas de crédito (como pasivo)**
  - Resumen por tarjeta y titular, con consumos en cuotas (el pasivo futuro), consumos en USD, intereses, impuestos y percepciones del resumen.
  - Clasificación negocio/personal (punto 1).
  - Control: el saldo del mayor contra el resumen.
- **Préstamos y deudas en moneda extranjera**
  - Capital en USD, **diferencia de cambio** mensual al tipo de cambio de cierre **[S3]** e **intereses devengados** aunque no estén pagos.
  - Cronograma de cuotas.
- **Servicios y gastos recurrentes** (EPEC, alquiler, internet)
  - Devengado mensual con su factura.
  - Provisión si la factura no llegó al cierre.
- **Sueldos**
  - Devengado mensual por empleado: sueldo, cargas sociales y aportes, **SAC y vacaciones provisionados** mes a mes.
  - Conciliación por empleado de SUELDOS A PAGAR contra lo efectivamente pagado: adelantos, efectivo, transferencia.
  - Datos para el **F.931**.
  - La liquidación puede venir de afuera; para la v1 alcanza con el devengado y la conciliación.
- **Stock y costo (gastronomía)**
  - **Entra en la v1 (definición de Cristian): costo de mercadería vendida mensual** por diferencia de inventario (inicial + compras − final). Hace falta un **inventario final cada mes**, con **conteo a mano**, valuado según un criterio fijo (por ejemplo, el último precio de compra). **(criterio a definir con Cristian)**
  - El control del cierre compara el margen bruto del mes con el de meses anteriores y avisa si salta.
  - El costo por receta queda para más adelante, junto con el POS.

### Qué le pasa a la contabilidad
Cada área usa **plantillas de asiento** del núcleo. Al cierre del mes, cada área tiene **su control** (el mayor contra la fuente) y una **bandeja de pendientes**.

---

## Pata 3. Contabilidad e impuestos
**Para qué:** cerrar el mes y el año, y llegar a los impuestos desde el mismo sistema. Se aplica a **cualquier sujeto**, sea una empresa o una persona.

### Contabilidad
- **Libro diario** en partida doble, con asientos generados por las patas (con su trazabilidad a la operación de origen) y asientos manuales con motivo.
- **Cierre mensual guiado** (el diferencial que ningún competidor tiene, ver la comparativa): una lista de controles por área, cada uno con estado (✅ cierra / ⚠️ diferencia / ⏳ falta información) y la diferencia explicada.
- **Quién cierra (D6, definición de Cristian):** la IA puede **ejecutar** el cierre: correr los controles, proponer asientos y explicar las diferencias. Pero **en las primeras versiones una persona lo revisa y lo aprueba antes del bloqueo del período**. El bloqueo siempre queda registrado con el nombre de quien aprobó.
- Mayores, sumas y saldos y resultado del mes **por centro de costo** si hace falta (por ejemplo, salón y delivery).
- **Ajuste por inflación contable** (normas técnicas de la FACPCE), con índices cargados por tabla. **(validar norma vigente: RT 6 / RT 54)**
- **Cierre del ejercicio:** refundición, asiento de cierre y de apertura, y estados contables comparativos.
- **Libros:** exportación al formato que pida el registro (libros digitales donde corresponda). **(validar)**

### Impuestos (a partir de lo que registran las otras patas)
- **IVA mensual**
  - Débito y crédito fiscal por alícuota, crédito fiscal **solo de lo que es del negocio** (punto 1), saldos técnico y de libre disponibilidad, y percepciones y retenciones computables.
  - Archivo o datos del **libro IVA digital** y conciliación contra Mis Comprobantes.
- **Ingresos Brutos de Córdoba**
  - Base imponible por actividad y alícuota (tabla).
  - Pagos a cuenta: **SIRCREB**, percepciones y retenciones sufridas.
  - DDJJ mensual del régimen local, o **Convenio Multilateral** si se vende en más de una jurisdicción.
  - Si el sujeto fuera agente de retención o percepción, también sus DDJJ. **(validar padrones y regímenes vigentes)**
- **Tasa municipal** sobre la actividad comercial (en Córdoba capital, la contribución sobre comercio, industria y servicios), con su base y su alícuota. **(validar)**
- **Ganancias**
  - Del negocio (sociedad o unipersonal): anticipos, ajuste por inflación **impositivo**, gastos no deducibles (los personales del punto 1) y pagos a cuenta (impuesto al cheque, retenciones sufridas).
  - De la persona: ver la pata 1.
- **Bienes Personales**
  - De la persona: ver la pata 1.
  - Acciones y participaciones: la sociedad lo ingresa como responsable sustituto.
- **Agenda de vencimientos** por CUIT (según terminación) y por impuesto.
- **Alcance en la v1:** **los impuestos quedan afuera** **[S4]**, con una excepción: el **semáforo de topes del monotributo** entra en la v1 como un control más del cierre de cada mes. No es una presentación. Raus hoy es monotributista, no discrimina IVA y no tiene base de IIBB que calcular. Después de la v1 entra primero el monotributo (ver "Orden después de la v1").

### Lo que alimenta y lo que recibe
- **Recibe** los asientos de las patas 2 y 4, y los espejo de la pata 1.
- **Devuelve** a la pata 1 el resultado del negocio y la participación del dueño, para sus DDJJ.

---

## Pata 4. Punto de venta configurable
**Para qué:** vender en el local y que las ventas lleguen a la contabilidad sin exportar planillas. (Para Raus esto hoy lo resuelve Fudo; ver D-001: la facturación electrónica queda fuera de la v1.)

### Requisitos
- **Factura electrónica ARCA**
  - Tipo de comprobante según la condición del emisor y del cliente: A, B o C. Consumidor final por defecto, con identificación obligatoria arriba del monto que fije la norma.
  - **IVA contenido informado en los tickets a consumidor final** (Régimen de Transparencia Fiscal al Consumidor). **(validar vigencia y formato)**
  - Notas de crédito para anulaciones y devoluciones.
  - Motor candidato: Facturas SDK.
- **Medios de pago**
  - Efectivo, débito, crédito, QR y billeteras, y transferencia.
  - Cada medio genera un **"a cobrar" contra el procesador** (tarjetas, Mercado Pago) que se cancela cuando acredita, descontando comisiones, IVA de la comisión, **retenciones sufridas** (IVA, Ganancias, IIBB) y plazo de acreditación.
  - Es la conciliación que más trabajo da en gastronomía.
- **Cierre de caja (arqueo)**
  - Por turno y por cajero: efectivo contado contra esperado, con diferencias registradas (faltante o sobrante).
  - **Retiros de caja** clasificados: pago a proveedor, gasto menor, depósito al banco o **retiro del dueño**, que va a la cuenta particular del punto 1.
  - **Propinas**, separadas de la venta.
- **Operaciones especiales**
  - Descuentos, cortesías e invitaciones, **consumo interno del personal y del dueño** (no es venta: es costo, o retiro si es del dueño) y mermas.
- **Percepciones**
  - Una venta minorista a consumidor final normalmente no lleva percepciones.
  - Si el negocio es agente de percepción de IIBB y vende a otros responsables, el POS tiene que poder calcularlas según el padrón. **(validar)**
- **Monotributistas**
  - Si el comercio es monotributista: factura C, control de los topes de facturación y alerta de recategorización (en conexión con la pata 1).

### Qué le pasa a la contabilidad
Un **asiento resumen por día (o por turno)**: ventas netas por alícuota, IVA débito fiscal, cobros por medio de pago (Caja, "a cobrar" por procesador), propinas y diferencias de caja. Para un POS externo como Fudo, la misma estructura se arma desde su exportación o su API.

---

## Pata 5. Estudios contables
**Para qué:** que un estudio maneje la contabilidad y los impuestos de muchos clientes desde un solo lugar. Puede ser con clientes que ya operan en FINPERZ o con clientes a los que el estudio les carga todo.

### Requisitos contables
- **Cartera de sujetos.** El estudio ve a todos sus clientes. Cada cliente sigue siendo un sujeto con su propio libro, su plan de cuentas y sus períodos. **El estudio también es un sujeto**, con su propia contabilidad (y puede usar las patas 2 y 4 para facturar sus honorarios).
- **Dos tipos de cliente:**
  - *Conectado*: el cliente opera FINPERZ (con las patas 1, 2 o 4) y el estudio controla y ajusta.
  - *No conectado*: el estudio carga o importa todo por el cliente, como hoy con SOS Contador o Xubio Estudio.
- **Roles y límites claros:**
  - El cliente registra la operación.
  - El estudio revisa, hace **asientos de ajuste del estudio** (marcados como tales y visibles para el cliente) y **cierra los períodos**.
  - Un período cerrado por el estudio queda bloqueado también para el cliente.
- **Tablero de cierre multi-cliente:** el mismo motor de controles de la pata 3, en una vista por cliente y por mes: quién está cerrado, quién tiene diferencias y a quién le falta información. Es el "cierre mensual guiado" llevado a escala.
- **Pedidos al cliente:** la bandeja de pendientes del cierre se convierte en pedidos al cliente ("falta el resumen de la tarjeta de octubre") dentro de la app, sin mail ni WhatsApp.
- **Agenda de vencimientos de toda la cartera** por CUIT e impuesto, con su estado: preparado, presentado, pagado.
- **Importación masiva desde ARCA** (Mis Comprobantes, padrón) por cliente.
  - Ojo: el acceso con clave fiscal o certificados de terceros es delicado. El mecanismo (delegación de servicios, web services, certificado del estudio) lo tiene que definir el Arquitecto. **(validar)**
- **Sueldos para clientes:** el devengado y los datos del F.931 de la pata 2, operados por el estudio.
- **Estados contables y papeles de trabajo** por cliente: sumas y saldos, ajustes, ajuste por inflación y estados comparativos.
- **Exportar** a otros sistemas (asientos y libro IVA en formatos estándar), para estudios que todavía trabajan con otro programa.

### Requisitos de control profesional
- **Trazabilidad total** de quién hizo qué en cada sujeto (cliente, estudio, proceso automático o IA por MCP), con fecha y documento.
- El estudio **no firma desde el sistema**: la legalización y la presentación ante el Consejo Profesional quedan afuera. El sistema entrega los papeles listos.
- **Separación de datos entre clientes:** un usuario del estudio ve solo los clientes que tiene asignados.

### Qué le pasa a la contabilidad
La pata 5 **no tiene libro propio para sus clientes**: trabaja sobre el libro de cada sujeto. Lo único que agrega son los asientos de ajuste del estudio y el cierre de períodos.

---

## Qué se usa para la v1 de Raus
| Pieza | Para la v1 | Por qué |
|---|---|---|
| 0. Núcleo común | **Sí, desde el día 1** | Sin sujetos, plan de cuentas, monedas y períodos no hay contabilidad. |
| 1. Plata del dueño (cuenta particular) | **Sí** | Sin esto no se pueden registrar bien las tarjetas ni los retiros de Raus. |
| Pata 1. Finanzas personales | Solo la cuenta particular dentro del negocio **[S2]** | La v1 es cerrar el mes del negocio. El libro personal del dueño puede venir después. |
| Pata 2. Finanzas del negocio | **Sí**: tesorería, tarjetas, préstamos en USD, servicios, sueldos (devengado), importación de Fudo, **costo de mercadería mensual** | Es el cierre de hoy en planillas. |
| Pata 3. Contabilidad e impuestos | **Sí**: diario, mayores, cierre mensual con controles (la IA ejecuta, una persona revisa antes del bloqueo). **Impuestos afuera** **[S4]**, salvo el **semáforo de topes del monotributo**, que se corre todos los meses | Es la meta de la v1. |
| Pata 4. Punto de venta | No (Fudo + D-001) | Se importan las ventas de Fudo con la misma estructura de asiento resumen. |
| Pata 5. Estudios contables | **Mínima: el rol "contador"** | Cristian es el contador de Raus: necesita revisar, hacer ajustes y cerrar el período. El tablero multi-cliente viene después. |

## Raus hoy: persona humana monotributista **[S1]**
Cristian confirmó que hoy Raus es una **persona humana monotributista** y que, si arranca en serio, pasa a una **SAS**. El modelo queda así.

### Cómo se modela
- **Un solo sujeto fiscal** (la persona, con un solo CUIT) con **dos libros**: "Negocio Raus" y "Personal". En la v1 solo se usa el del negocio **[S2]**.
- La cuenta particular se llama **Cuenta del titular** y funciona igual que en el punto 1: retiros, aportes y gastos mixtos de tarjeta. En las tarjetas se sigue clasificando negocio/personal.
- **El sueldo del dueño no existe**: es el caso (c) de la tabla, todo lo que el dueño saca es retiro.
- **Sin IVA:** cada gasto se registra por el **total** de la factura, porque el IVA es costo. Igual se guardan el neto y el IVA cuando vienen (Mis Comprobantes los trae), para el paso a SAS.
- **La cuota mensual del monotributo** tiene una parte del negocio (impositivo, y IIBB si es unificado) y una parte personal (jubilación y obra social del titular). Propuesta: todo como gasto del negocio, con la parte personal mostrada aparte. **(lo decide Cristian)**

### IIBB Córdoba
- Córdoba está adherida al **Monotributo Unificado**: el IIBB del régimen simplificado se paga como un fijo dentro de la cuota de ARCA, sin DDJJ mensual. **(validar categorías y montos vigentes)**
- En el cierre casi no pesa: la cuota es un gasto fijo mensual.
- Ojo con las **retenciones bancarias (SIRCREB) y las percepciones de IIBB**: a un monotributista unificado no deberían aplicarle, o se pueden pedir de vuelta. **(validar)** **Ya en la v1**, la retención o percepción de IIBB sufrida se registra como **crédito a recuperar**, con un aviso.
- La tasa municipal de Córdoba puede tener su propio régimen fijo para pequeños contribuyentes. **(validar)**

### Migración futura a SAS

> En la v1 esto **no se construye**: queda como criterio 23 de `docs/vision/v1.md`, para probar que el modelo aguanta el cambio.

- La SAS es un **sujeto nuevo**, con CUIT nuevo. **No puede ser monotributista**: arranca como responsable inscripto en IVA, así que desde ese día aplica todo lo de IVA del mapa. **(validar)**
- **Fecha de corte:**
  - El libro "Negocio Raus" de la persona se cierra.
  - La SAS abre con un **asiento de apertura** por lo que se aporta o se le vende: equipamiento, mercadería, caja.
  - En la persona, esos bienes se dan de baja contra la **participación en la SAS**.
- Las tarjetas y los préstamos que siguen a nombre de la persona, si los usa la SAS, quedan como **deuda o crédito con el socio**, con la misma lógica de cuenta particular y operaciones espejo del punto 1.
- El histórico queda consultable en el libro viejo. En Fudo y con los proveedores cambia el CUIT.

### Control de topes del monotributo (v1, todos los meses)
Un semáforo que se corre **en cada cierre mensual**, porque Cristian lo controla todos los meses.

**En la v1:**
- **Carga inicial:** la categoría vigente y los **12 meses anteriores** de ingresos, para que el semáforo arranque con datos.
- **Ingresos brutos de los últimos 12 meses**, sumados mes a mes, contra el tope de la categoría actual y el de la máxima. La fuente son las ventas facturadas.
- **Otros parámetros de la categoría**, también en suma de 12 meses: energía eléctrica consumida (los kWh de EPEC, que ya entran al cierre como servicio), alquileres devengados y superficie afectada (dato fijo). **(validar la lista vigente)**
- **Alertas** configurables (por ejemplo al 80% y al 95%) y una **proyección**: "a este ritmo, superás la categoría en X meses".
- Categorías, topes y parámetros salen de la **tabla normativa con vigencia** del núcleo.

**En la v2:**
- **Recategorización asistida** (enero y julio) con la categoría que corresponde.
- **Cuota mensual** (D8).
- **Ventas sin facturar:** mostrar lo que aparece en Fudo o en los cobros por QR y tarjeta sin factura.
- **Causales de exclusión** que se pueden vigilar con datos del sistema: compras y gastos, depósitos bancarios contra los topes. **(validar)**

## Orden después de la v1 (definición de Cristian)
En la v1 **no entra ningún impuesto, ni siquiera un control de IVA**. La única excepción es el **semáforo de topes del monotributo**, que entra en la v1 como control mensual. En las primeras versiones después de la v1 entran **solo** estas dos cosas (numeración según `docs/vision/v1.md`):
1. **v2 – El resto del monotributo:** recategorización asistida, cuota mensual, ventas sin facturar y causales de exclusión (el semáforo con alertas y proyección ya está en la v1). La cuota se registra **toda como gasto del negocio, mostrando sus partes** (D8, recomendación del Experto).
2. **v3 – Factura C para monotributistas** (con Facturas SDK, ver D-001).

**Los responsables inscriptos no entran en las primeras versiones.** Cuando entren, harán falta IVA (débito y crédito, libro IVA digital, control contra Mis Comprobantes), IIBB por régimen general o Convenio Multilateral, percepciones y retenciones, y factura A/B. Es también lo que necesita Raus el día que pase a SAS.

## Respuestas de Cristian y supuestos que quedan
| # | Pregunta | Estado |
|---|---|---|
| **S1** | ¿Cuál es la forma jurídica y la condición fiscal de Raus? | **Respondida:** persona humana monotributista. Si arranca en serio, pasa a SAS (responsable inscripto). Ver el apartado sobre Raus. |
| **S2** | En la v1, ¿la pata 1 es solo la cuenta particular, o se quiere ya el libro del dueño? | **Supuesto:** solo la **cuenta del titular** en el libro "Negocio Raus". El libro "Personal" y las operaciones espejo quedan diseñados pero apagados. |
| **S3** | ¿Qué tipo de cambio se usa hoy para los préstamos en USD? | **Resuelta (Cristian):** cotización **automática desde APIs abiertas** (BCRA para el oficial; DolarApi o ArgentinaDatos para el MEP y la historia). Por defecto, el **BNA vendedor**, configurable **por préstamo**, guardando la **fuente de cada cotización**. |
| **S4** | ¿Los impuestos en la v1 son solo reportes de control, o hay que generar las presentaciones? | **Resuelta (D4):** **los impuestos quedan afuera de la v1**, porque Raus es monotributista y no discrimina IVA. **Excepción:** el semáforo de topes del monotributo entra en la v1, todos los meses. Después de la v1 entra primero el monotributo (ver "Orden después de la v1"). |
