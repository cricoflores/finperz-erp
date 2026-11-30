# Mapa funcional de los módulos de FINPERZ
- **Escrito por:** Experto Funcional Contable — 2026-11-30
- **Estado:** borrador para la visión. **No es una especificación**: los requisitos están a alto nivel y el detalle se arma cuando Cristian apruebe cada módulo.
- **Relacionado:** `docs/vision/vision.md` (CPO), `docs/decisiones.md`, `docs/referencias/argentina-comparativa.md`

> Los ejemplos son inventados. La normativa argentina cambia seguido: alícuotas, topes, categorías y artículos se toman de **tablas parametrizables con vigencia**, nunca fijos en el código. Lo marcado **(validar)** hay que confirmarlo con la norma vigente antes de especificar.

## La idea en una línea
FINPERZ son cuatro módulos que se activan por separado: **Personas**, **Negocios (ERP)**, **Contabilidad e impuestos** y **Punto de venta**. Todos escriben sobre **un mismo libro contable por sujeto** (una persona o una empresa con su CUIT). La regla contable de fondo es simple: **cada operación nace una sola vez, en el módulo donde ocurre, y desde ahí genera su asiento**. Nadie carga dos veces.

```
 Punto de venta ──(ventas y caja del día)───┐
                                            ▼
 Negocios (ERP) ──(compras, bancos,──► Contabilidad e impuestos ──► IVA, IIBB, Ganancias,
                   sueldos, pasivos)        ▲                         estados contables
                                            │
 Personas ──(retiros, aportes y ───────────┘  (y, en sentido inverso, alimenta la DDJJ
             gastos mezclados)                  de Ganancias y Bienes Personales del dueño)
```

---

## 0. Lo transversal: el "sujeto contable" y la plata del dueño
Esto va primero porque **define el modelo de datos de los cuatro módulos**.

### El problema
En la pyme chica la plata del dueño y la del negocio están mezcladas, y Raus es un caso típico:
- El dueño **retira** plata de la caja o del banco para gastos propios.
- El dueño **pone** plata propia para pagar un proveedor o cubrir un saldo.
- La **tarjeta de crédito** que usa el negocio está a nombre de una persona y mezcla consumos del negocio con consumos personales. Encima hay varias tarjetas de distintos titulares.
- Un **préstamo** a nombre de la persona se usa en el negocio, o al revés.

Si no se separa, salen mal tres cosas: el resultado del negocio (gastos que no son del negocio), el crédito fiscal de IVA (se toma IVA de compras personales) y la DDJJ del dueño (no cierra la variación patrimonial).

### Requisitos
1. **Sujetos contables separados.** Cada persona humana y cada empresa es un sujeto, con su CUIT, su condición fiscal (monotributo, responsable inscripto, exento), su plan de cuentas y su libro. El negocio y el dueño **nunca comparten libro**.
2. **Cuenta particular del dueño o socio** en el negocio (patrimonio o crédito/deuda con el socio, según el tipo de sociedad). Todo movimiento entre el dueño y el negocio pasa por ahí:
   | Hecho | En el negocio | En Personas (si está activo) |
   |---|---|---|
   | Retiro de caja o banco | Cuenta particular (débito) a Caja/Banco | Ingreso de fondos / retiro de su empresa |
   | Aporte para pagar un proveedor | Proveedor a Cuenta particular (crédito) | Salida de fondos / aporte a su empresa |
   | Consumo personal con la tarjeta del negocio | Cuenta particular a Tarjeta a pagar | Gasto personal (y no es deducible para el negocio) |
   | Gasto del negocio con la tarjeta personal | Gasto del negocio a Cuenta particular (o Deuda con el titular) | Crédito contra el negocio |
3. **Operaciones espejo.** Si están activos los dos módulos, un retiro se registra una vez y genera **dos asientos, uno en cada sujeto**, vinculados entre sí. Un control verifica que los saldos recíprocos coincidan (lo que el negocio le debe al dueño contra lo que el dueño tiene a cobrar).
4. **Clasificación ítem por ítem de la tarjeta.** Cada consumo del resumen se marca como *negocio* o *personal*. La IA propone la clasificación según comercio y antecedentes, y la persona confirma. El IVA de un consumo marcado *personal* no se computa como crédito fiscal.
5. **Tarjetas y titulares.** Cada tarjeta tiene titular (una persona) y "sujeto que la usa" (puede ser el negocio). El pasivo se registra en el sujeto que la usa y el titular queda como dato.
6. **Aviso impositivo (validar).** En una sociedad (SRL o SA), los retiros de socios sin respaldo pueden tratarse en Ganancias como **disposición de fondos a favor de terceros**, con renta presunta. En una unipersonal o una SAS de un solo socio el tratamiento cambia. El sistema **avisa** cuando la cuenta particular crece sin regularizarse, pero no decide el tratamiento: eso lo decide el contador.

---

## 1. Personas (finanzas personales)
**Para qué:** que el dueño ordene su plata y llegue a sus DDJJ sin planillas.

### Requisitos contables
- Cuentas personales: bancos, billeteras (Mercado Pago, etc.), efectivo, **dólares y otras monedas**, inversiones, cripto y tarjetas.
- Registrar cada movimiento en su moneda, con su tipo de cambio. El patrimonio se valúa a fecha de corte.
- Registro de bienes: inmuebles, rodados, participaciones en sociedades, créditos y deudas.

### Requisitos impositivos
- **Monotributo:** categoría vigente, control de los parámetros (facturación de los últimos 12 meses y los demás que pida la norma), alerta de **recategorización semestral** y de exclusión, y vencimiento de la cuota mensual. **(validar parámetros vigentes)**
- **Ganancias de personas humanas:**
  - Rentas por categoría: alquileres, rentas financieras, resultado del negocio si es unipersonal, sueldo si es empleado.
  - **Deducciones personales y gastos deducibles** con su tope: alquiler de vivienda, prepaga y gastos médicos, servicio doméstico, intereses hipotecarios, seguros, donaciones, educación, entre otros. Cada uno con su tope y su porcentaje en una tabla con vigencia. **(validar lista y topes)**
  - Si es empleado en relación de dependencia: armar lo que se carga en **SIRADIG** para que el empleador retenga bien.
  - DDJJ anual: un borrador con todo lo anterior.
- **Bienes Personales:** valuación al 31/12 de cada bien según las reglas del impuesto, mínimo no imponible y exenciones (por ejemplo, casa habitación). **(validar)** Las **acciones y participaciones** en sociedades argentinas las ingresa la sociedad como responsable sustituto (módulo 3): se informan, pero no se pagan dos veces.
- **Justificación patrimonial:** el patrimonio al cierre menos el del inicio tiene que explicarse por ingresos menos consumo. El módulo calcula el **consumo** del año y avisa si no cierra. Es un control clave para el dueño de una pyme, justamente por la mezcla de plata con el negocio.

### Qué le pasa a la contabilidad
Personas lleva **su propio libro** (el sujeto persona). Con el negocio se conecta solo por las **operaciones espejo** del punto 0.

---

## 2. Negocios (ERP)
**Para qué:** registrar la operación del negocio, que es la fuente de casi todos los asientos. **Es el corazón del cierre mensual de Raus.**

### Requisitos por área
- **Compras y proveedores**
  - Factura recibida (A, B, C, ticket), con IVA discriminado, **percepciones sufridas** (IVA, IIBB) y otros impuestos.
  - Cuenta corriente por proveedor.
  - Control cruzado contra **Mis Comprobantes de ARCA**: lo que el proveedor emitió y nosotros no cargamos, y al revés.
- **Ventas y clientes**
  - Si las ventas vienen del POS propio o de uno externo (Fudo), se importan como **resumen diario por medio de pago**, no ticket por ticket.
  - Clientes con cuenta corriente, cuando los haya.
- **Tesorería y bancos**
  - Movimientos de bancos y billeteras.
  - **Conciliación bancaria** con reglas por concepto: comisiones, **impuesto a los débitos y créditos (Ley 25.413)** con su parte computable como pago a cuenta de Ganancias, **SIRCREB** como pago a cuenta de IIBB y retenciones sufridas en acreditaciones. **(validar porcentajes)**
- **Tarjetas de crédito (como pasivo)**
  - Resumen por tarjeta y titular, con consumos en cuotas (el pasivo futuro), consumos en USD, intereses, impuestos y percepciones del resumen.
  - Clasificación negocio/personal (punto 0).
  - Control: el saldo del mayor contra el resumen.
- **Préstamos y deudas en moneda extranjera**
  - Capital en USD, **diferencia de cambio** mensual al tipo de cambio de cierre (la fuente del tipo de cambio va en la configuración) e **intereses devengados** aunque no estén pagos.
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
  - Para la v1 alcanza con el **costo de mercadería vendida por diferencia de inventario** (inicial + compras − final).
  - El costo por receta queda para más adelante, junto con el POS.

### Qué le pasa a la contabilidad
Cada área tiene **plantillas de asiento** configurables: qué cuenta va al debe y cuál al haber según el tipo de operación. El usuario ve su operación y el contador ve el asiento. Al cierre del mes, cada área tiene **su control** (el mayor contra la fuente) y una **bandeja de pendientes**.

---

## 3. Contabilidad e impuestos
**Para qué:** que el contador cierre el mes y el año, y presente los impuestos desde el mismo sistema.

### Contabilidad
- **Plan de cuentas** por sujeto, con un modelo base para pyme argentina, cuentas imputables y de rubro, y marcas para IVA, IIBB y moneda.
- **Libro diario** en partida doble, con asientos generados por los módulos (con su trazabilidad a la operación de origen) y asientos manuales con motivo.
- **Períodos:** abrir y cerrar el mes. Un mes cerrado no se toca; si hay que corregir, se hace con un asiento de ajuste en el mes abierto.
- **Cierre mensual guiado** (el diferencial que ningún competidor tiene, ver la comparativa): una lista de controles por área, cada uno con estado (✅ cierra / ⚠️ diferencia / ⏳ falta información) y la diferencia explicada.
- Mayores, sumas y saldos y resultado del mes **por centro de costo** si hace falta (por ejemplo, salón y delivery).
- **Ajuste por inflación contable** (normas técnicas de la FACPCE), con índices cargados por tabla. **(validar norma vigente: RT 6 / RT 54)**
- **Cierre del ejercicio:** refundición, asiento de cierre y de apertura, y estados contables comparativos.
- **Libros:** exportación al formato que pida el registro (libros digitales donde corresponda). **(validar)**

### Impuestos (a partir de lo que registran los otros módulos)
- **IVA mensual**
  - Débito y crédito fiscal por alícuota, crédito fiscal **solo de lo que es del negocio** (punto 0), saldos técnico y de libre disponibilidad, y percepciones y retenciones computables.
  - Archivo o datos del **libro IVA digital** y conciliación contra Mis Comprobantes.
- **Ingresos Brutos de Córdoba**
  - Base imponible por actividad y alícuota (tabla).
  - Pagos a cuenta: **SIRCREB**, percepciones y retenciones sufridas.
  - DDJJ mensual del régimen local, o **Convenio Multilateral** si se vende en más de una jurisdicción.
  - Si el negocio fuera agente de retención o percepción, también sus DDJJ. **(validar padrones y regímenes vigentes)**
- **Tasa municipal** sobre la actividad comercial (en Córdoba capital, la contribución sobre comercio, industria y servicios), con su base y su alícuota. **(validar)**
- **Ganancias del negocio**
  - Sociedad o unipersonal.
  - Anticipos, ajuste por inflación **impositivo**, gastos no deducibles (los personales del punto 0) y pagos a cuenta (impuesto al cheque, retenciones sufridas).
- **Bienes Personales – acciones y participaciones**, si es una sociedad: el impuesto como responsable sustituto de los socios.
- **Agenda de vencimientos** por CUIT (según terminación) y por impuesto.

### Lo que alimenta y lo que recibe
- **Recibe** los asientos de Negocios y de POS, y los espejo de Personas.
- **Devuelve** a Personas el resultado del negocio y la participación del dueño, para su DDJJ de Ganancias y de Bienes Personales.

---

## 4. Punto de venta configurable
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
  - **Retiros de caja** clasificados: pago a proveedor, gasto menor, depósito al banco o **retiro del dueño**, que va a la cuenta particular del punto 0.
  - **Propinas**, separadas de la venta.
- **Operaciones especiales**
  - Descuentos, cortesías e invitaciones, **consumo interno del personal y del dueño** (no es venta: es costo, o retiro si es del dueño) y mermas.
- **Percepciones**
  - Una venta minorista a consumidor final normalmente no lleva percepciones.
  - Si el negocio es agente de percepción de IIBB y vende a otros responsables, el POS tiene que poder calcularlas según el padrón. **(validar)**
- **Monotributistas**
  - Si el comercio es monotributista: factura C, control de los topes de facturación y alerta de recategorización (en conexión con el módulo 1).

### Qué le pasa a la contabilidad
Un **asiento resumen por día (o por turno)**: ventas netas por alícuota, IVA débito fiscal, cobros por medio de pago (Caja, "a cobrar" por procesador), propinas y diferencias de caja. Para un POS externo como Fudo, la misma estructura se arma desde su exportación o su API.

---

## Qué se usa para la v1 de Raus
| Módulo | Para la v1 | Por qué |
|---|---|---|
| 0. Sujeto contable y cuenta particular | **Sí, desde el día 1** | Sin esto no se pueden registrar bien las tarjetas ni los retiros de Raus. |
| 1. Personas | No, o solo el espejo mínimo | La v1 es cerrar el mes del negocio. |
| 2. Negocios | **Sí**: tesorería, tarjetas, préstamos en USD, servicios, sueldos (devengado), importación de Fudo | Es el cierre de hoy en planillas. |
| 3. Contabilidad | **Sí**: plan de cuentas, diario, mayores, cierre mensual con controles | Es la meta de la v1. Los impuestos pueden empezar como **reportes** (IVA, IIBB) sin presentar. |
| 4. POS | No (Fudo + D-001) | Se importan las ventas de Fudo con la misma estructura de asiento resumen. |

## Pendientes y dudas para Cristian
1. **Forma jurídica y condición fiscal de Raus** (sin datos al repo, solo la categoría): define el tratamiento de los retiros y de Ganancias.
2. Para la v1, ¿alcanza con que el módulo Personas sea solo la "cuenta particular" dentro del negocio, o se quiere ya el libro del dueño?
3. ¿Qué tipo de cambio se usa hoy para los préstamos en USD (oficial BNA vendedor, MEP, otro)? Va como configuración.
4. ¿Los impuestos en la v1 son solo reportes de control, o hay que generar las presentaciones?
