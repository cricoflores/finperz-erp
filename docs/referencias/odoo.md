# Odoo (Community y Enterprise)
- **Link:** https://www.odoo.com · https://github.com/odoo/odoo
- **Tipo:** producto + repositorio (modelo "open core")
- **Licencia:** **Community = LGPL v3**, abierta. **Enterprise = licencia propietaria de Odoo S.A.** (Odoo Enterprise Edition License), con código visible solo para clientes y uso solo pagando. *En una línea:* del Community podemos aprender y reutilizar ideas (y código, respetando la LGPL), pero de Enterprise no se puede tomar nada; justamente ahí están varias de las funciones que más le servirían a Raus.
- **Analizado por:** CPO — 2026-11-29

## Qué es
Es el ERP de pymes más usado del mundo dentro del mundo "abierto". Lo hace Odoo S.A. (Bélgica). Está armado como un **catálogo de apps** que se activan de a una (Contabilidad, Ventas, Compras, Inventario, Punto de Venta, Empleados, Nómina, Gastos…). Saca una versión grande por año (la 19 en 2025) y actualizaciones intermedias en la nube (19.1 a 19.4 durante 2026).

## (a) Módulos y qué haría falta para cerrar un mes de Raus

| Necesidad de Raus | ¿Lo tiene Odoo? | ¿Community o Enterprise? | Comentario de producto |
|---|---|---|---|
| Ventas | Sí (Ventas, POS, Facturación) | Ambas | El POS de restaurante es bueno, pero Raus ya usa Fudo. Haría falta una integración o importación. |
| Compras / gastos | Sí (Compras, Facturas de proveedor, Gastos) | Ambas; la lectura automática de facturas (OCR + IA) es **Enterprise y se paga aparte por créditos** | Es el mejor de los tres para "subo la foto de la factura y la carga sola". |
| Bancos / caja | Sí | La **conciliación bancaria cómoda y la sincronización con bancos son Enterprise** | En 19 rediseñaron la conciliación: aprende de lo que hacés y propone. |
| Sueldos | Sí (Nómina) | **Enterprise** | Está localizado para pocos países. En Argentina no hay nómina oficial: se resuelve con partners. |
| Pasivos (tarjetas, préstamos USD, servicios) | Parcial: multimoneda, cuotas/plazos de pago, activos/préstamos en Enterprise | Mixto | Igual que en ERPNext: no hay un flujo de "resumen de tarjeta". |
| Contabilidad | Sí | **En Community la contabilidad completa quedó recortada** (no trae informes contables completos ni conciliación avanzada) | Para una contabilidad seria se termina en Enterprise o con módulos de la comunidad (OCA / ADHOC). |

**Lectura de producto:** Odoo es la referencia más cercana a lo que Raus necesita en *experiencia*, pero lo que hace la diferencia para un cierre (conciliación, OCR de facturas, nómina, informes) está casi todo del lado pago y cerrado.

## (b) Experiencia de uso
**Lo que hace bien para un usuario no técnico**
- **Pantallas modernas y amables.** Parece una app, no un sistema contable de los 90.
- **Se instalan solo las apps que usás**, así que el menú crece con el negocio.
- **Hay automatismos visibles:** sugerencias de conciliación, facturas de proveedor que se arman solas desde un PDF o mail, recordatorios.
- Hay buen onboarding, tours guiados, base de datos de prueba y mucha documentación y videos.
- Funciona bien en el celular.

**Lo que espanta**
- **La trampa de "una app gratis".** Cuando querés la segunda, pasás a pagar todo por usuario.
- Hay mucha confusión entre lo que es Community y lo que es Enterprise. Muchas cosas que se ven en las demos no existen en la versión libre.
- **Hay que migrar en cada versión.** Las personalizaciones se rompen y hay que pagarle de nuevo al partner.
- La localización argentina completa depende de módulos de terceros. Sin un buen partner, la contabilidad "a la argentina" queda incompleta.

## (c) Modelo de negocio y precio
- **Open core:** Community gratis y Enterprise paga por usuario por mes.
- Precio de lista en dólares (odoo.com, noviembre 2026, pago anual): **Standard ≈ US$ 31 por usuario por mes** (con descuento del primer año ≈ US$ 25) y **Custom ≈ US$ 61 por usuario por mes**. Custom suma Studio, multiempresa, API externa y **"IA agéntica"**.
- Hay costos aparte: créditos para el OCR de facturas, SMS, firma electrónica, etc. ("compras dentro de la app").
- En Argentina, según un agregador externo no verificado, se cobra con la lista de Latinoamérica/Brasil, en reales. Hay que confirmarlo con Odoo.
- Al costo de licencia se suma el partner local, que suele ser lo más caro.

## (d) ¿Qué tan "AI first" es hoy?
**Es el más avanzado de los tres open source, pero la IA es una capa paga encima del ERP clásico.**
- En Odoo 19 hay agentes de IA que trabajan con los datos de la empresa y pueden ejecutar acciones, más OCR con IA para facturas de proveedor y una conciliación bancaria que aprende de tus decisiones.
- La "IA agéntica" está **solo en el plan Custom** (el caro).
- El usuario sigue trabajando por menús y formularios. La IA ayuda, pero no es la forma principal de usar el sistema.

## (e) Licencia
- **Community: LGPL v3.** Se puede usar, modificar y redistribuir. Si se modifican sus archivos, esas modificaciones tienen que quedar abiertas.
- **Enterprise: propietaria.** No se puede copiar, reutilizar ni redistribuir. Además, la licencia de Enterprise **prohíbe usar su código para desarrollar productos que compitan**, así que nuestro equipo no tiene que leer código de Enterprise.
- *Implicancia para FINPERS:* podemos estudiar Community y la documentación pública. Las funciones Enterprise las miramos solo como producto (qué hace la pantalla), nunca como código.

## (f) Localización argentina
- **Es la más madura de los tres, lejos.** La oficial de Odoo incluye plan de cuentas, tipos de responsabilidad ARCA, factura electrónica por web service (A, B, C, M, E de exportación, FCE MiPyME), retenciones en pagos y comercio electrónico. La documentación oficial ya usa "ARCA" en lugar de "AFIP".
- Existe además la localización de la comunidad (OCA, `l10n-argentina`) y partners argentinos con módulos propios muy usados; **ADHOC** es el más conocido (a confirmar en profundidad).
- **Uso en Argentina: alto** comparado con ERPNext. Hay un ecosistema de partners y estudios contables que lo usan.
- ⚠️ **Para el Experto Contable:** revisar qué cubre la oficial y qué solo los partners (percepciones, IIBB/convenio multilateral, libro IVA digital, sueldos argentinos, ajuste por inflación).

## Qué tomar
- **Activar de a poco:** el usuario ve solo lo que usa. Para Raus, la v1 tendría que mostrar 5 o 6 cosas, no 40.
- **"Subí la foto o el PDF y se carga solo"** para facturas de proveedor. Es exactamente el tipo de experiencia AI first que buscamos, y en FINPERS tendría que ser parte del núcleo, no un extra pago.
- **Una conciliación que aprende** de decisiones anteriores y propone el match.
- **El estándar visual:** si nuestro ERP se ve peor que Odoo, perdemos antes de empezar.
- La estructura de su localización argentina como **mapa de requisitos**, a nivel ideas y no código.

## Qué no tomar / riesgos
- **El modelo open core con lo importante del lado cerrado.** Contradice nuestra propuesta: si somos open source, el cierre del mes tiene que funcionar con la versión libre.
- **Cobrar la IA aparte o solo en el plan caro.** En FINPERS la IA es el producto, no un adicional.
- **Que cada versión obligue a migrar.** Hay que cuidar la compatibilidad hacia atrás desde el día uno.
- **Riesgo legal:** no mirar código Enterprise.

## Relevancia para la v1 de Raus: **alta**
Es la referencia directa de **experiencia de usuario** y la que mejor resuelve las piezas que más tiempo le llevan a Raus (facturas de proveedor, conciliación bancaria). También es el **competidor real** que un contador argentino va a mencionar. Nuestra diferencia tiene que ser clara: **flujo de cierre mensual guiado, IA en el centro y todo abierto.**

---
*Fuentes consultadas (2026-11): odoo.com/pricing, documentación oficial de localización argentina (v19/v20), notas de versión de Odoo 19.4, blogs de terceros sobre Odoo 19 (Webkul, Glorium, Nalios), oec.sh (precios por país, sin verificar), repositorio OCA/l10n-argentina. Los precios cambian seguido: confirmar antes de usarlos.*
