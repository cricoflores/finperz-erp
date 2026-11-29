# SOS Contador
- **Link:** https://www.soscontador.com
- **Tipo:** producto (SaaS)
- **Licencia:** propietario / SaaS sobre servidores de Amazon. El modelo es freemium: **un CUIT de prueba gratis, sin límite de tiempo ni de funciones**, y planes pagos desde dos CUIT en adelante. No se puede reutilizar código.
- **Analizado por:** Experto Funcional — 2026-11-29

> Lo marcado **(confirmado)** sale de material del proveedor, del Consejo o de notas especializadas, que en su mayoría son promocionales. Lo marcado **(a confirmar)** no lo verifiqué.

## Qué es
Es una plataforma impositivo-contable en la nube para contadores independientes y estudios. Su lema es ser "el sistema más usado por los contadores argentinos" (lo dice el propio proveedor).

### (a) Cobertura de lo argentino
| Tema | Cobertura |
|---|---|
| Factura electrónica ARCA | **Importa** de ARCA todos los comprobantes de ventas y compras, solo y de noche **(confirmado)**. También factura los cobros de Mercado Pago **(confirmado)**. |
| IVA / libro IVA digital | Sí **(confirmado)**. |
| Percepciones y retenciones | Completa con acciones masivas lo que ARCA no informa, como las percepciones de IVA y de IIBB **(confirmado)**. DDJJ de IIBB por Convenio Multilateral (CM03) y locales **(confirmado)**. SIRCREB **(a confirmar)**. |
| Sueldos y F.931 | Libro de sueldos digital **(confirmado)**. Liquidación completa y F.931 **(a confirmar)**. |
| Ajuste por inflación | **Contable e impositivo**, automático, mostrando paso a paso los cálculos **(confirmado)**. Es de los mejores en este punto. |
| Multimoneda / USD | **(a confirmar)**. |
| Otros | Consulta la e-ventanilla de ARCA **(confirmado)**. Tiene un "BOT Contador" con RPA e IA **(confirmado como afirmación del proveedor)**. |

### (b) Plan de cuentas, asientos y cierre
- Módulo contable con asientos, mayores y sumas y saldos **(confirmado)**.
- Los asientos salen de los comprobantes importados de ARCA.
- Desde el sumas y saldos ajustado genera los **estados contables de presentación, comparativos con el ejercicio anterior** **(confirmado)**.
- El cierre que resuelve es el anual (balance). No encontré un cierre mensual de gestión con controles.

### (c) Conciliación bancaria y de tarjetas
No la encontré como función destacada **(a confirmar)**.

### (d) Integración con punto de venta tipo Fudo
Integra con Mercado Pago y Mercado Libre **(confirmado)**. Con Fudo no.

### (e) Para quién es
Para **estudios contables**. Su gracia es tomar lo que ya está en ARCA y transformarlo en DDJJ y balances con poco trabajo manual.

## Qué tomar (ideas, módulos, patrones, UX)
- **ARCA como fuente de datos**: bajar de noche los comprobantes emitidos y recibidos y avisar lo que falta. Para Raus sirve como control cruzado: lo que dice ARCA contra lo que se cargó.
- **Ajuste por inflación explicado paso a paso**: el sistema muestra cómo llegó al número. Coincide con lo que queremos de una IA auditable.
- **Freemium por CUIT**: un modelo de entrada interesante para cuando FINPERZ sea open source / SaaS.

## Qué no tomar / riesgos
- Llega tarde: registra lo que ya pasó, mirando desde el lado fiscal. No ve la caja, ni Fudo, ni la operación.
- Lo que ARCA no tiene (sueldos devengados, intereses, pasivos en USD, movimientos de caja sin comprobante) depende de la carga manual.

## Relevancia para la v1 de Raus: **media**
Es la mejor referencia para ajuste por inflación, importación desde ARCA y estados contables. No sirve para la parte operativa del cierre.

**Qué le falta para cerrar un mes de Raus sin planillas:** traer Fudo (ventas por medio de pago, gastos de caja); la conciliación de caja contra FUDO-MATRIZ; el devengado de sueldos por empleado; conciliar tarjetas y bancos; préstamos en USD por tipo de cambio; y controles mayor-contra-fuente.

## Fuentes
- [SOS Contador – CPCECABA](https://consejo.org.ar/storage/attachments/Sos_contador.pdf-lFOIyAsQ7L.pdf)
- [Funcionalidades – Contadores en Red](https://contadoresenred.com/sos-contador-mira-todas-las-funcionalidades-que-tiene-para-ofrecer/amp/)
- [Estados contables con un clic – Contadores en Red](https://contadoresenred.com/obtene-los-estados-contables-de-presentacion-con-un-solo-clic/amp/)
- [Ajuste por inflación automatizado – Ignacio Online](https://www.ignacioonline.com.ar/sos-contador-ofrece-ajuste-por-inflacion-automatizado/)
- [Facturación de cobros de Mercado Pago – Blog del Contador](https://blogdelcontador.com.ar/news-46367-como-automatizar-la-facturacion-de-tus-cobros-de-mercado-pago-con-sos-contador)
- [E-ventanilla – Blog del Contador](https://blogdelcontador.com.ar/news-27249-sos-contador-incorpora-una-nueva-funcion-de-e-ventanilla)
