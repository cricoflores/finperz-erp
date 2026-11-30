# Visión de FINPERZ: el todo en uno financiero
- **Autor:** CPO — 30/11/2026
- **Estado:** borrador para que Cristian lo revise. Nada de esto está aprobado.
- **Insumos:** referencias de la tanda 1 (`docs/referencias/`), decisiones D-001 a D-003 (`docs/decisiones.md`), aportes del Experto Contable y del Arquitecto (ver sección g).

---

## (a) La visión en cuatro líneas
FINPERZ es **un solo lugar para toda la plata de una persona y de sus negocios**: lo que gana y gasta en su vida, lo que vende y paga su empresa, la contabilidad y los impuestos que eso genera, y la caja del mostrador.
Cada usuario **prende solo los módulos que necesita**. Todos comparten los mismos datos, así que **lo que se carga una vez no se vuelve a cargar**.
La IA hace el trabajo repetitivo (traer, clasificar, conciliar, proponer asientos) y **la persona revisa y aprueba**.
Es abierto (AGPL-3.0), pensado para Argentina y hecho por un contador.

| Módulo | Para quién | Qué problema resuelve |
|---|---|---|
| **1. Finanzas personales** | La persona: el dueño de una pyme, un profesional o un empleado | "No sé en qué se me va la plata ni cuánto tengo de verdad (pesos, dólares, tarjetas, cuotas)". |
| **2. Finanzas de negocio** (gestión) | El dueño de la pyme y su administrativo | "Vendo, pago y me endeudo en planillas; no sé si gano plata ni qué tengo que pagar la semana que viene". |
| **3. Contabilidad e impuestos** | El contador (externo o interno) | "Cada mes rearmo a mano el libro diario y los controles a partir de exportaciones y planillas". |
| **4. Punto de venta configurable** | El local: el mostrador, la caja, el mozo | "Cobro y facturo en un sistema que no habla con mi gestión ni con mi contabilidad". |

## (b) Cómo se conectan los módulos

### El núcleo común (lo que comparten todos)
Ningún módulo funciona sin el núcleo, y ninguno duplica lo que hay en él.

- **Espacios:** cada persona y cada empresa es un "espacio" con sus propios datos. Un usuario puede tener varios (su espacio personal más uno o más negocios) y ver un resumen de todos.
- **Usuarios y permisos:** quién ve y hace qué en cada espacio (dueño, administrativo, contador, cajero).
- **Terceros:** clientes, proveedores, empleados, bancos, socios. Se cargan una sola vez.
- **Cuentas de dinero:** caja, bancos, billeteras virtuales, tarjetas y préstamos, con moneda (ARS/USD) y tipo de cambio.
- **Movimientos:** la unidad básica. Todo lo que entra o sale de una cuenta de dinero es un movimiento, venga de donde venga.
- **Bandeja de revisión:** todo lo que llega (extracto, resumen de tarjeta, exportación de Fudo, factura en PDF) entra acá con una propuesta de la IA, y la persona confirma, corrige o enseña una regla.
- **Comprobantes y adjuntos:** el respaldo de cada movimiento.
- **Períodos y cierre:** un mes cerrado queda bloqueado, y las correcciones se hacen con reversas, no borrando.
- **Auditoría:** qué hizo la IA, qué aprobó cada persona y cuándo.
- **Conectores:** Fudo, bancos, ARCA y agentes de IA externos (MCP).

### Qué dato pasa de un módulo a otro (ejemplos)
| Hecho | Nace en | Pasa a | Qué genera |
|---|---|---|---|
| Venta en el mostrador | POS (o Fudo, hoy) | Negocio → Contabilidad | Cobro en la cuenta de dinero → asiento de ventas e IVA |
| Gasto pagado de la caja del local | POS / Negocio | Contabilidad | Asiento de gasto contra caja |
| Pago a proveedor con transferencia | Negocio (bandeja) | Contabilidad | Asiento contra banco y cuenta corriente del proveedor |
| Consumo del negocio con la tarjeta personal del dueño | Personal (resumen de tarjeta) | Negocio → Contabilidad | Deuda del negocio con el socio → asiento en la cuenta particular del socio |
| Retiro de plata del dueño | Negocio | Personal + Contabilidad | Ingreso en finanzas personales; asiento de retiro del socio |
| Sueldo devengado | Negocio (sueldos) | Contabilidad | Devengado por empleado; control contra la planilla |
| Cuota de un préstamo en USD | Negocio (pasivos) | Contabilidad | Asiento con tipo de cambio, intereses y diferencia de cambio |

**La frontera personal/negocio ya existe hoy en Raus:** hay tarjetas de crédito a nombre de personas que pagan gastos del negocio. Por eso el núcleo tiene que entender "persona" y "empresa" desde la v1, aunque el módulo de finanzas personales llegue después.

## (c) Cómo se activa y se cobra de a módulo

**Cómo se activa:** el usuario crea un espacio, elige qué quiere resolver ("quiero ordenar mis gastos", "quiero cerrar el mes de mi negocio") y se prenden solo los módulos de ese caso. El menú muestra únicamente lo prendido. Se puede sumar un módulo después sin migrar nada.

**Cómo cobran otros:**
| Referencia | Cómo cobra | Qué tomamos |
|---|---|---|
| **Odoo** | Una app gratis; desde la segunda, todo pago por usuario y por mes. La IA "agéntica" está solo en el plan caro. | El catálogo de apps que se prenden. **No** tomamos el salto brusco de precio ni la IA en el plan caro. |
| **QuickBooks** | Planes cerrados por nivel con tope de usuarios; extras pagos (sueldos, cobros). El contador entra gratis. | **El contador entra gratis** y trae clientes: es el canal de crecimiento. |
| **Zoho** | Una app por necesidad (Books, Expense, POS…) más paquetes que las juntan; plan gratis chico. (a confirmar precios) | Paquetes por caso de uso. |
| **SOS Contador** | Gratis con un CUIT, paga desde el segundo. | **Freemium por espacio:** entrar gratis, pagar al crecer. |
| **La Pyme** | Abono mensual por plan (a confirmar). | — |

**Propuesta (para discutir, no decidida):**
- **El código es todo abierto (AGPL).** Quien se lo instala no paga licencia.
- **FINPERZ en la nube** se cobra **por espacio y por módulo prendido**, no por usuario. Así la pyme no paga más por sumar al cajero o al contador.
- **Finanzas personales con un plan gratis** como puerta de entrada.
- **El contador entra gratis** a los espacios de sus clientes.
- **La IA viene incluida** en el precio de cada módulo, con un tope de uso razonable. Nunca la vendemos como un extra.

## (d) Competencia
Nadie hace hoy las cuatro cosas juntas. La competencia está repartida por módulo.

| Módulo | Argentina | Mundo |
|---|---|---|
| Finanzas personales | Apps de control de gastos (Spendee, Wallet y otras, según notas de La Nación y Ámbito); **Mercado Pago** y las billeteras ya muestran gastos. (Ranking de uso: a confirmar) | YNAB, Monarch, Copilot (a confirmar vigencia). **Intuit** tuvo Mint (personal) y QuickBooks (negocio) por separado. |
| Finanzas de negocio | Tango, Bejerman, La Pyme, Xubio (versión empresa) | QuickBooks, Odoo, ERPNext, Zoho |
| Contabilidad e impuestos | Xubio, SOS Contador, Aconpy, Tango | — (lo impositivo es local) |
| Punto de venta gastronómico | **Fudo** (dice tener más de 30.000 locales en Latinoamérica e incorporó agentes de IA), Maxirest, Bistrosoft, Tango Restó, AyresPOS | Toast, Square, Lightspeed (a confirmar) |

**Los más parecidos a un "todo en uno"** son **Zoho** (muchas apps sobre una misma cuenta, pero sin lo personal y sin localización argentina fuerte; a confirmar) e **Intuit** (lo personal y lo de negocio, pero en productos separados y sin Argentina).

**Nuestro diferencial** (lo que nadie junta hoy):
1. **El cierre mensual guiado con controles** ("el mayor de X cierra contra la fuente Y"). Ningún producto argentino lo tiene (ver `referencias/argentina-comparativa.md`).
2. **La frontera persona-empresa resuelta:** el dueño de una pyme argentina mezcla sus finanzas con las del negocio (tarjetas personales, retiros, préstamos). Nadie lo modela; todos lo dejan en planillas.
3. **IA en el centro, con aprobación humana y auditoría**, incluida en el precio.
4. **Abierto y argentino:** sin atarse a un proveedor ni depender de un implementador.
5. **Lo que no deja comprobante en ARCA** (sueldos devengados, préstamos en USD, tarjetas por titular) es justo lo que hoy le lleva más tiempo a un contador y lo que nadie resuelve.

**Ojo:** Fudo ya incorporó agentes de IA y es la puerta de entrada al local gastronómico. Hoy es **aliado** (le traemos los datos). Si hacemos POS propio, pasa a ser **competidor**.

## (e) Orden de construcción

| Etapa | Qué | Por qué en este lugar |
|---|---|---|
| **v1** | **Núcleo común + finanzas de negocio + contabilidad**, solo lo necesario para **cerrar un mes de Raus sin planillas**. Fudo entra por **integración/importación**. El núcleo ya modela personas y empresas (por las tarjetas de los titulares), pero sin módulo personal visible. | Es la meta fijada. Lo que construimos acá (bandeja, cuentas de dinero, conciliación, tarjetas, USD) es la base de todo lo demás. |
| **v2** | **Finanzas personales** "livianas": cuentas, tarjetas, cuotas, pesos y dólares, presupuesto, y el vínculo con el negocio (retiros, gastos cruzados). | **Reutiliza casi todo lo de la v1** (bandeja, importar extractos y resúmenes de tarjeta, USD). No necesita ARCA. Es la puerta de entrada gratis para conseguir usuarios. |
| **v3** | **Contabilidad para estudios:** un contador con varios clientes, más los impuestos (IVA, IIBB, ajuste por inflación). | Abre el canal del contador, como QuickBooks, que es el que trae pymes. |
| **v4** | **Punto de venta** configurable. Implica sumar la facturación electrónica (hoy fuera de la v1 por **D-001**; candidata: Facturas SDK). | Es lo más caro y riesgoso: funcionamiento sin internet, hardware (impresoras, cajones), factura electrónica y competir de frente con Fudo y Maxirest. Conviene hacerlo cuando el resto ya funcione. |

**Dónde opino distinto al punto de partida del CEO:** coincido con la v1. Después propongo **finanzas personales antes que el POS**, por tres razones:
1. **Costo:** lo personal reutiliza el 70-80 % de lo que hace la v1 (estimación a validar con el Arquitecto). El POS es casi un producto nuevo.
2. **Riesgo:** el POS nos pone a competir con Fudo, que hoy nos sirve como fuente de datos y que tiene miles de locales y ya usa IA.
3. **Crecimiento:** un plan personal gratis trae usuarios. Un POS se vende de a un local, con instalación.

El reemplazo de Fudo en Raus puede esperar: mientras la integración funcione, Raus no lo necesita para cerrar el mes.

## (f) Riesgos y decisiones para Cristian

### Riesgos
1. **La amplitud, lo mismo que le criticamos a Odoo y ERPNext.** Cuatro módulos es mucho. *Mitigación:* que nunca se vea más de lo prendido, construir un módulo a la vez y que cada uno funcione completo por sí solo.
2. **Perder el foco de la v1.** La visión grande tienta a construir "un poquito de todo". *Mitigación:* toda funcionalidad de la v1 tiene que justificarse con el cierre de Raus; si no, va a la lista de después.
3. **Mezclar lo personal y lo del negocio en lo contable e impositivo** (patrimonio, Bienes Personales, Ganancias de personas humanas). *Mitigación:* separar los espacios desde el núcleo. Lo profundiza el Experto Contable.
4. **El POS como pozo sin fondo:** funcionamiento sin internet, hardware, factura electrónica, soporte en horario de local.
5. **La relación con Fudo:** pasar de aliado a competidor antes de tiempo.
6. **Cobrar en Argentina:** precios en pesos con inflación; plan gratis que no se pague a sí mismo (a analizar).

### Decisiones que necesito de Cristian
| # | Decisión | Opciones | Mi recomendación |
|---|---|---|---|
| 1 | **¿Aprobamos la visión de 4 módulos sobre un núcleo común?** | (A) Sí, como norte. (B) Achicarla a negocio + contabilidad. | **A**, como norte, sin cambiar la meta de la v1. |
| 2 | **¿Qué va después de la v1?** | (A) Finanzas personales. (B) POS. (C) Contabilidad para estudios. | **A**: es más barata, menos riesgosa y trae usuarios. Después C y por último B. |
| 3 | **¿El POS reemplaza a Fudo o se integra?** | (A) Integrar con Fudo y POS propio recién en la v4. (B) POS propio pronto para reemplazar a Fudo en Raus. | **A**: decidir el reemplazo con datos, cuando el resto funcione. |
| 4 | **¿Cómo se cobra la nube?** | (A) Por espacio y módulo, con lo personal gratis y el contador gratis. (B) Por usuario, como Odoo. (C) Plan único. | **A**. Es una decisión para antes del lanzamiento, no para la v1. |
| 5 | **¿Para quién diseñamos primero?** | (A) El contador que lleva la pyme. (B) El dueño. | **A** en la v1 (es Cristian con Raus), dejando al dueño un resumen simple. Lo personal ya es para el dueño. |

## (g) Aportes del equipo
- **Experto Contable** (borrador en espera, no aprobado; recibido el 30/11, falta integrarlo; el detalle está en la rama `funcional/mapa-modulos`, el PR #13 está cerrado):
  - Cada persona o empresa es un **sujeto contable** con CUIT, condición fiscal y libro propio. **El dueño y el negocio nunca comparten libro.**
  - La mezcla de plata (retiros, aportes, consumos personales con la tarjeta del negocio) pasa siempre por la **cuenta particular del dueño**. Con el módulo personal activo, se generan operaciones espejo en los dos libros, con control de saldos recíprocos.
  - En las tarjetas, cada consumo se clasifica como del negocio o personal: la IA propone y la persona confirma. El IVA de lo personal no es crédito fiscal.
  - Regla de oro: **cada operación nace una vez** en su módulo y genera su asiento por plantilla.
  - El POS (propio o Fudo) entra a la contabilidad como **asiento resumen diario por medio de pago**, no ticket por ticket.
  - Para la v1 de Raus: núcleo, negocio y contabilidad, sí. Del módulo personal, **solo la cuenta particular**. POS, no (se sigue con Fudo y vale D-001). Los impuestos arrancan como **reportes de control**.
  - El diferencial frente al mercado es el **cierre mensual guiado con controles**.
- **Arquitecto** (recibido el 30/11, falta integrarlo al cuerpo del documento):
  - El núcleo no es un módulo y siempre está prendido. Incluye **entidades** (persona, empresa u hogar), usuarios con permisos por entidad (la misma cuenta puede ser titular de sus finanzas personales y dueña de un negocio), monedas y tipos de cambio, y **un libro mayor único**, siempre en partida doble y en centavos enteros.
  - Los módulos se prenden **por entidad, no por usuario**, y todos escriben en el mismo mayor: no hay dos verdades.
  - **Finanzas personales usa el mismo motor contable**, con una interfaz que oculta el debe y el haber. Así "mi plata" y "la del negocio" quedan separadas pero vinculadas (aportes, retiros, préstamos del socio).
  - El aislamiento entre entidades lo controla la base de datos (seguridad por fila de Supabase), no la pantalla.
  - Riesgos: el POS tiene que andar sin internet y con hardware, así que probablemente sea una app aparte que sincroniza, y él también lo deja para después de la v1. Un núcleo demasiado genérico demora la v1: hay que diseñarlo pensando en los 4 módulos pero construir solo lo que pide Raus. Mezclar datos personales y de empresa exige más privacidad (Ley 25.326). Conviene pocas dependencias entre módulos, todas a través del núcleo.

---
*Fuentes externas usadas en esta visión (consultadas en noviembre de 2026, a confirmar): páginas de precios de Odoo, QuickBooks y Zoho; notas de La Nación, Ámbito e iProfesional sobre apps de finanzas personales; web de Fudo y Forbes Argentina (Maxirest) sobre POS gastronómicos. El resto sale de los análisis de `docs/referencias/`.*
