# ERPNext
- **Link:** https://frappe.io/erpnext · https://github.com/frappe/erpnext
- **Tipo:** producto + repositorio (código abierto)
- **Licencia:** ERPNext es **GPL v3**. Frappe Framework, la base sobre la que está hecho, es **MIT**. *En una línea:* podemos leer y aprender de todo; si copiamos código de ERPNext, nuestro ERP también tiene que salir con GPL v3. Del framework (MIT) podemos tomar código libremente, dejando el aviso de autoría.
- **Analizado por:** CPO — 2026-11-29

## Qué es
Es el ERP open source más completo que existe fuera de Odoo. Lo hace Frappe Technologies (India) desde 2009, y la versión 16 salió en enero de 2026. Viene "todo incluido": no hay módulos pagos escondidos. Se puede instalar en un servidor propio gratis o contratar el hosting de Frappe Cloud, que cobra por recursos de servidor y no por usuario (desde unos US$ 20/mes, según su página oficial).

## (a) Módulos y qué haría falta para cerrar un mes de Raus

| Necesidad de Raus | ¿Lo tiene ERPNext? | Comentario de producto |
|---|---|---|
| Ventas | Sí (Ventas, POS, Facturación) | Su POS no compite con Fudo. Lo que serviría es *importar* las ventas de Fudo, no reemplazarlo. |
| Compras / gastos | Sí (Compras, Facturas de proveedor) | Es muy completo, pero está pensado para empresas con órdenes de compra. Raus carga gastos directos. |
| Bancos / caja | Sí (Conciliación bancaria, importación de extractos) | Es funcional, pero la conciliación es bastante manual. |
| Sueldos | Sí, como app aparte (**Frappe HR / HRMS**) | La liquidación es genérica. No sabe de CCT, cargas sociales ni F.931 argentinos. |
| Pasivos (tarjetas, préstamos USD, servicios) | Parcial: multimoneda y préstamos (módulo Lending, aparte) | No hay nada pensado para "resumen de tarjeta → cuotas → asiento". |
| Contabilidad | Sí, completa (libro diario, mayor, balance, centros de costo, multimoneda) | Es sólida. El problema es la cantidad de pasos, no la falta de funciones. |

**Lectura de producto:** ERPNext tiene el 100 % de los *módulos* y el 0 % del *flujo* de Raus. Para cerrar un mes habría que importar de Fudo, cargar gastos, conciliar el banco y hacer asientos manuales de sueldos y tarjetas. Todo eso es posible, pero con muchas pantallas y un contador sentado al lado.

## (b) Experiencia de uso
**Lo que hace bien para un usuario no técnico**
- Las pantallas son limpias y consistentes: todo es un "documento" con estados (borrador → enviado → cancelado). Una vez que entendés uno, entendés todos.
- Tiene un asistente de configuración inicial y plan de cuentas por país.
- Ningún documento se borra: las correcciones se hacen con documentos de reversa. Para un contador eso da tranquilidad.

**Lo que espanta**
- Es enorme. El menú tiene decenas de módulos que una cafetería nunca va a usar (manufactura, proyectos, calidad…).
- Para registrar una compra de mercadería pide pensar en "Orden de compra → Recepción → Factura → Pago", cuando Raus solo quiere anotar "pagué al proveedor".
- La configuración (impuestos, cuentas por defecto, series de numeración) es para alguien que ya sabe ERPNext. Sin implementador, la gente abandona.
- La terminología está traducida del inglés y a veces suena rara en español.

## (c) Modelo de negocio y precio
- El software es gratis y completo.
- Frappe gana con **hosting** (Frappe Cloud, por consumo de servidor, sin precio por usuario), **soporte** e **implementación** a través de partners.
- Para una pyme argentina el costo real es el implementador, no la licencia.

## (d) ¿Qué tan "AI first" es hoy?
**Poco.** La IA está agregada encima, no en el centro del producto:
- Frappe Cloud empezó a vender "créditos de IA" e integra varios proveedores de modelos.
- Frappe anunció **Flow** (automatizaciones con IA, usando tu propia clave de proveedor) y "autocompletar formularios con IA" como próximo paso, y tiene un asistente ("Bob") en su constructor de pantallas.
- Hay proyectos de la comunidad (un agente de IA para ERPNext, un servidor MCP con más de 100 herramientas) que permiten que un asistente opere el ERP desde afuera.
- El flujo central (cargar, conciliar, cerrar) sigue siendo formulario por formulario.

## (e) Licencia
Ver arriba: **GPL v3** (ERPNext) y **MIT** (Frappe Framework). Si en el futuro elegimos para FINPERS una licencia más permisiva (MIT/Apache), no podemos copiar código de ERPNext, solo inspirarnos en ideas y diseño.

## (f) Localización argentina
- **Existe, pero es chica y de la comunidad.** Hay una app "Argentina Compliance" en el marketplace de Frappe Cloud (campos para factura electrónica, QR, alícuotas de IVA) y una charla de diciembre de 2025 de un partner (Finbyz) que mostró la obtención del CAE desde ERPNext.
- **Uso en Argentina: bajo.** No encontré partners argentinos fuertes ni casos conocidos. Hay que verificar si está mantenida para v16 y para los cambios de ARCA.
- ⚠️ **Para el Experto Contable:** revisar la cobertura impositiva real (percepciones/retenciones, IIBB, libro IVA digital, sueldos).

## Qué tomar
- **Documentos con estados y reversas en lugar de borrados.** Da trazabilidad, y es lo que un contador espera.
- **Un mismo patrón de pantalla para todo** (lista → formulario → acciones), que hace al sistema predecible.
- **Todo incluido y sin módulos pagos escondidos**, como postura open source.
- Que el framework sea separable del ERP es una buena idea para cuando FINPERS crezca.

## Qué no tomar / riesgos
- **La amplitud.** Mostrar 20 módulos a una cafetería es la forma más rápida de espantarla.
- **Flujos de compra "de manual"** (OC → recepción → factura) como único camino. Hace falta un modo "gasto rápido".
- **Depender de un implementador** para poder arrancar.
- **El riesgo legal de copiar código GPL** sin haber decidido nuestra licencia.

## Relevancia para la v1 de Raus: **media**
Sirve como referencia de **modelo contable y de datos** (cómo estructura asientos, documentos y reversas) y como ejemplo de open source "todo incluido". No sirve como referencia de **experiencia** para un usuario no técnico ni de flujo de cierre mensual, que es justo lo que define nuestra v1.

---
*Fuentes consultadas (2026-11): frappe.io/erpnext, frappe.io/pricing, frappe.io/releases/version-16, blog de producto de Frappe (agosto y noviembre 2026), marketplace de Frappe Cloud (argentina_compliance), frappe.io/events (Argentina Localization & CAE Automation), discuss.frappe.io. Hay que verificar los precios contra la página oficial antes de usarlos.*
