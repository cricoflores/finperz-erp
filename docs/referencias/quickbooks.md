# QuickBooks Online
- **Link:** https://quickbooks.intuit.com
- **Tipo:** producto (software como servicio, cerrado)
- **Licencia:** **Propietaria (Intuit).** No hay código para mirar. *En una línea:* lo usamos solo como referencia de producto y experiencia; no hay nada que reutilizar a nivel código, y conviene no copiar textos ni pantallas tal cual.
- **Analizado por:** CPO — 2026-11-29

## Qué es
Es el software contable de pymes más usado de Estados Unidos, de Intuit. **No es un ERP completo:** es contabilidad + facturación + gastos + bancos, con sueldos y otros servicios como extras. Su fuerte es que el dueño de un negocio chico lo pueda usar sin saber contabilidad, y que el contador acceda a la misma información.

## (a) Módulos y qué haría falta para cerrar un mes de Raus

| Necesidad de Raus | ¿Lo tiene QuickBooks? | Comentario de producto |
|---|---|---|
| Ventas | Facturación y cobros; integraciones con puntos de venta | No integra con Fudo ni con factura electrónica de ARCA. |
| Compras / gastos | Sí, y muy bien resuelto: foto del ticket, reenvío de facturas por mail, categorización automática | Es el mejor ejemplo de "carga de gastos sin esfuerzo". |
| Bancos / caja | **Su corazón:** el *feed* bancario con categorización automática y conciliación | La conexión bancaria directa es sobre todo con bancos de EE. UU. y unos pocos países más. |
| Sueldos | QuickBooks Payroll, **solo para EE. UU.** (y unos pocos países) | No sirve en Argentina. |
| Pasivos | Cuentas de tarjeta y préstamos como cuentas bancarias; multimoneda en planes altos | Es un enfoque simple: la tarjeta se trata "como un banco más". Es una idea interesante. |
| Contabilidad | Plan de cuentas, asientos, cierre con fecha de bloqueo, informes | Es correcta, pero la partida doble queda escondida detrás de pantallas simples. |

**Lectura de producto:** QuickBooks no puede cerrar un mes de Raus (no tiene sueldos, impuestos ni factura electrónica argentina), pero resuelve *mejor que nadie* el 60 % repetitivo del cierre: traer movimientos del banco y de las tarjetas, categorizarlos y conciliarlos.

## (b) Experiencia de uso
**Lo que hace bien para un usuario no técnico**
- **Habla en el idioma del dueño, no del contador:** "dinero que entró", "dinero que salió", "lo que te deben". La partida doble existe, pero no se ve.
- **Bandeja de "pendientes de revisar":** cada movimiento bancario llega con una categoría sugerida y el usuario solo confirma. Es el patrón que tendría que tener nuestro cierre.
- **Reglas que se aprenden:** "siempre que aparezca EPEC, va a Servicios".
- **Hay un modo contador separado** (QuickBooks Online Accountant) para que el estudio vea y corrija a varios clientes.
- La app móvil para fotos de tickets funciona muy bien.

**Lo que espanta**
- Si la categorización automática se equivoca y nadie revisa, ensucia la contabilidad sin que el dueño se dé cuenta. Los contadores se quejan de recibir libros desordenados.
- Los planes y precios cambian seguido y suben (hubo aumento en agosto de 2026), con funciones repartidas entre planes y extras pagos.
- Para nosotros, el idioma: los agentes de IA trabajan solo en inglés y francés.

## (c) Modelo de negocio y precio
- **Suscripción mensual por plan**, con límite de usuarios. Precios de lista en EE. UU. después del aumento de 2026 (según terceros, sin verificar contra Intuit): **Simple Start ≈ US$ 38**, **Essentials ≈ US$ 85**, **Plus ≈ US$ 140**, **Advanced ≈ US$ 340** por mes.
- Promociones agresivas de entrada (por ejemplo, 50 % durante 3 meses).
- Ingresos extra por sueldos, cobros con tarjeta y servicios financieros.
- **Canal contador:** el estudio contable tiene acceso gratis y recomienda el producto a sus clientes. Es su gran motor de crecimiento, y para FINPERS es una idea muy relevante.

## (d) ¿Qué tan "AI first" es hoy?
**Es el más avanzado de los tres en IA aplicada a la tarea, aunque sigue siendo un producto clásico con IA agregada.**
- "Intuit Intelligence" ofrece un **equipo de agentes**: de Contabilidad (categoriza, concilia con IA y detecta anomalías), de Cobros, de Clientes, de Sueldos, de Impuesto a las ventas y uno de Impuestos de empresas (beta).
- **Patrón clave:** el agente prepara y el humano revisa y aprueba. Intuit dice explícitamente que la *confianza*, no el precio, es hoy la principal barrera para que los negocios adopten la IA.
- La disponibilidad varía por país y plan, y por ahora funciona solo en inglés y francés.

## (e) Licencia
**Propietaria.** Sin código, sin reutilización. Sirve como referencia de producto y de modelo de negocio.

## (f) Localización argentina
- **Prácticamente nula.** Existe una versión "global" que se puede contratar desde Argentina, con alícuotas de impuestos genéricas, pero **no tiene factura electrónica de ARCA, libros IVA, retenciones ni sueldos argentinos**. En el foro de Intuit hay consultas de usuarios argentinos preguntando si se puede vincular con AFIP, sin solución oficial.
- Intuit además **se retiró de México y Brasil en 2023**, lo que muestra poco interés en la región.
- **Uso en Argentina: muy bajo**, casi solo empresas con casa matriz en EE. UU.
- ⚠️ **Para el Experto Contable:** no hace falta profundizar en lo impositivo; no aplica.

## Qué tomar
- **La "bandeja de revisión" como centro del trabajo diario:** todo lo que entra (banco, tarjeta, Fudo, facturas) llega con una propuesta y el usuario confirma, corrige o aprende una regla. Es el modelo que más se parece a "cerrar el mes sin planillas".
- **El agente prepara y el humano aprueba**, con trazabilidad de qué hizo la IA. La confianza es el producto.
- **Lenguaje del dueño arriba y lenguaje del contador abajo:** dos vistas sobre los mismos datos.
- **El modo contador multi-cliente** y el canal de estudios contables como estrategia de crecimiento (para después de la v1).
- **Tratar la tarjeta de crédito como una cuenta más** con su propio "extracto" a conciliar.

## Qué no tomar / riesgos
- **La automatización sin revisión,** que ensucia los libros. En FINPERS el cierre tiene que tener controles explícitos (contra Fudo, contra banco, por empleado) antes de darse por cerrado.
- **Esconder tanto la contabilidad** que el contador no pueda auditar. Nuestro usuario principal *es* contador.
- **La IA solo en inglés y los precios que suben.** Ahí hay una oportunidad para nosotros: español, Argentina, abierto.
- **No copiar textos ni pantallas** de un producto propietario: inspirarse en el patrón, no en el diseño exacto.

## Relevancia para la v1 de Raus: **media-alta**
Funcionalmente no sirve para Raus, pero es **la mejor referencia de experiencia para el trabajo repetitivo del cierre** (bandeja de movimientos, sugerencias, reglas, aprobación humana de lo que hace la IA). Para la v1 tomaría de acá el *patrón de interacción* y de Odoo/ERPNext el *modelo contable*.

---
*Fuentes consultadas (2026-11): quickbooks.intuit.com (páginas de Intuit Intelligence y agentes de IA, blog de cambios de precio 2026), NerdWallet, Tech.co y Dancing Numbers (precios 2026, sin verificar contra Intuit), blog de Intuit sobre el retiro de Brasil y México (2023), foro de la comunidad QuickBooks (consultas desde Argentina).*
