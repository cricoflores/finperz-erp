# Bejerman ERP
- **Link:** https://www.thomsonreuters.com/es-ar (línea Bejerman)
- **Tipo:** producto (ERP; on-premise con opciones en la nube)
- **Licencia:** propietario, de **Thomson Reuters**. Se vende por planes comerciales armados por módulo (ver el PDF de planes comerciales); los precios se cotizan. Lo implementan distribuidores. No se puede reutilizar código.
- **Analizado por:** Experto Funcional — 2026-11-29

> Lo marcado **(confirmado)** sale de material de Thomson Reuters. Lo marcado **(a confirmar)** es conocimiento general del producto que no verifiqué en una fuente actual. Bejerman publica poca documentación abierta.

## Qué es
Es un ERP clásico argentino para pymes medianas. Tiene módulos de compras y cuentas a pagar, ventas, finanzas, contabilidad, impuestos, stock y logística, producción, bienes de uso, comercio exterior y RR.HH. / sueldos **(confirmado)**. En los últimos años sumó funciones de IA **(confirmado, nota comercial)**.

### (a) Cobertura de lo argentino
| Tema | Cobertura |
|---|---|
| Factura electrónica ARCA | Sí **(a confirmar en detalle, es lo esperable)**. |
| IVA / libro IVA digital | Tiene módulo de impuestos e IVA **(confirmado)**. Exportación al libro IVA digital **(a confirmar)**. |
| Percepciones y retenciones | **(a confirmar)**: es lo esperable en un ERP de este tamaño. |
| Sueldos y F.931 | Liquidación de haberes en el módulo de RR.HH. **(confirmado)**. F.931 **(a confirmar)**. |
| Ajuste por inflación | **(a confirmar)**: no aparece en las fuentes consultadas. |
| Multimoneda / USD | Lo trae por comercio exterior **(a confirmar)**. |

### (b) Plan de cuentas, asientos y cierre
- Contabilidad integrada: los módulos operativos generan asientos según la parametrización **(a confirmar en detalle)**.
- La parametrización es pesada y suele hacerla el implementador.

### (c) Conciliación bancaria y de tarjetas
- Tiene un módulo de **Conciliación Automática** **(confirmado)**. Su funcionamiento no está documentado en abierto.
- Para tarjetas: **(a confirmar)**.

### (d) Integración con punto de venta tipo Fudo
No hay integración con Fudo. Las integraciones de un ERP de este tipo se hacen a medida, por el distribuidor.

### (e) Para quién es
Para una **pyme mediana** con área administrativa propia y presupuesto para implementar. A una cafetería le queda grande.

## Qué tomar (ideas, módulos, patrones, UX)
- **El mapa de módulos** de un ERP argentino completo. Sirve como lista de control para el roadmap del CPO: qué entra en la v1 y qué queda para después.
- Conciliación automática como módulo propio dentro de finanzas.

## Qué no tomar / riesgos
- El modelo de **implementación pesada con distribuidor**: lo opuesto a lo que quiere FINPERS.
- Es un producto cerrado con poca documentación pública, así que cuesta aprender de él en detalle.

## Relevancia para la v1 de Raus: **baja**
Es una referencia de alcance a largo plazo, no de cómo cerrar el mes de una cafetería.

**Qué le falta para cerrar un mes de Raus sin planillas:** la integración con Fudo; un cierre mensual guiado con controles; un costo y una implementación razonables para un negocio de este tamaño. Lo demás probablemente lo tenga, pero exige parametrizar y cargar mucho a mano.

## Fuentes
- [Planes comerciales Bejerman ERP – Thomson Reuters (PDF)](https://www.thomsonreuters.com/content/dam/ewp-m/documents/argentina/es/pdf/planes-comerciales-bejerman-erp.pdf)
- [Formulario Thomson Reuters – CPCECABA](https://www.consejo.org.ar/storage/attachments/FORMULARIO%20Thomson%20Reuters%20-%20Soluciones%20-But1TforhI.pdf)
- [Nuevas funciones de IA de Bejerman – Innovación Digital 360](https://www.innovaciondigital360.com/software/bejerman-erpcuales-son-las-nuevas-funcionalidades-de-ia-que-ofrece-par-la-gestion-de-pymes-la-en-argentina)
- [ERP en pymes – iProfesional](https://www.iprofesional.com/negocios/271035-stemas-erp-en-pymes-la-clave-para-agilizar-los-negocios-y-optimizar-costos)
