# Tango Gestión (Axoft / Tango Software)
- **Link:** https://www.tangosoftware.com
- **Tipo:** producto (ERP de escritorio; en la nube vía Tango Nube con Claro Cloud)
- **Licencia:** propietario, de **Axoft (Tango Software)**. Se vende **por módulo, por cantidad de usuarios y por terminales**, con abono de actualización; no publica precios y se cotiza con distribuidores. Tiene una línea aparte, **Tango Factura**, con precio de lista mensual. No se puede reutilizar código.
- **Analizado por:** Experto Funcional — 2026-11-29

> Lo marcado **(confirmado)** sale de documentación oficial de Axoft o de material del Consejo. Lo marcado **(a confirmar)** es conocimiento general del producto que no verifiqué en una fuente actual.

## Qué es
Es el ERP de gestión más difundido en las pymes argentinas. Tiene módulos de ventas, compras, stock, tesorería, contabilidad, IVA, sueldos, control de personal e importaciones **(confirmado)**. Tiene una vertical gastronómica, **Tango Restó**, para restaurantes y cadenas **(confirmado)**.

### (a) Cobertura de lo argentino
| Tema | Cobertura |
|---|---|
| Factura electrónica ARCA | Sí **(a confirmar en detalle, es lo esperable)**. |
| IVA / libro IVA digital | Módulo de IVA y exportación de los comprobantes para el libro IVA digital **(confirmado, guía vieja)**. |
| Percepciones y retenciones | Es fuerte en retenciones y percepciones, con padrones de IIBB **(a confirmar)**. |
| Sueldos y F.931 | Tiene el módulo Sueldos **(confirmado)**. Exportación a F.931 / SICOSS y libro de sueldos digital **(a confirmar, aunque es lo esperable)**. |
| Ajuste por inflación | **(a confirmar)**. |
| Multimoneda / USD | Contabilidad en moneda extranjera **(a confirmar)**. |

### (b) Plan de cuentas, asientos y cierre
- Los módulos operativos (ventas, compras, tesorería, sueldos) **pasan asientos a Contabilidad** según modelos de asiento parametrizables **(a confirmar en detalle)**.
- El cierre es por ejercicio. Por lo que encontré, el cierre mensual con controles no es un proceso guiado.

### (c) Conciliación bancaria y de tarjetas
- **Conciliación bancaria en Tesorería** **(confirmado, manual oficial)**. Se define el formato del archivo de cada banco, se importa el extracto electrónico en un proceso aparte y se usan "conceptos de conciliación" para que los pendientes se concilien solos. Las conciliaciones guardadas se consultan o se exportan a Excel.
- Para tarjetas de crédito: **(a confirmar)**.

### (d) Integración con punto de venta tipo Fudo
- **Tango Restó** es su propio punto de venta gastronómico: ventas, compras, tesorería, caja y stock **(confirmado)**. No pude confirmar cómo pasa los datos a la contabilidad de Tango Gestión.
- Con Fudo no hay integración. Para usar Tango, Raus tendría que pasarse de Fudo a Tango Restó o desarrollar una interfaz.

### (e) Para quién es
Para la **pyme**, de chica a mediana, con alguien en administración que opere el sistema. Los estudios lo usan cuando el cliente ya lo tiene.

## Qué tomar (ideas, módulos, patrones, UX)
- **Conciliación con "conceptos de conciliación"**: reglas que clasifican solos los movimientos repetidos del banco (comisiones, impuesto al débito y crédito, SIRCREB). Es lo que hay que replicar, con IA que proponga las reglas.
- **Formato de extracto por banco**: hay que asumir que cada banco y cada tarjeta trae su formato propio.
- **Vertical gastronómica integrada al ERP**: confirma que POS y contabilidad juntos es una necesidad real del rubro.

## Qué no tomar / riesgos
- Es de escritorio, cobra por módulo y por terminal, y lo implementa un distribuidor. Es lo contrario de un producto moderno y AI first.
- La parametrización de los modelos de asiento es compleja y queda en manos del implementador.

## Relevancia para la v1 de Raus: **media**
Es la referencia más completa del modelo "módulo operativo → asiento" y de la conciliación bancaria con reglas. Además es el estándar que conoce la mayoría de los contadores.

**Qué le falta para cerrar un mes de Raus sin planillas:** integración con Fudo (o reemplazarlo por Restó, con todo lo que implica); un cierre mensual guiado con controles; pasivos en USD con intereses a devengar sin armarlos a mano; y un costo y un tiempo de implementación razonables.

## Fuentes
- [Conciliación bancaria – Parametrización (Axoft)](https://descargas.axoft.com/ftp/zonasoporte/asistencia/tesoreria/Tesoreria_Conciliacion-Bancaria_Parametrizacion.pdf)
- [Conciliación bancaria – Ejecución (Axoft)](https://descargas.axoft.com/ftp/zonasoporte/asistencia/tesoreria/Tesoreria_Conciliacion-Bancaria_Ejecucion.pdf)
- [Formulario Tango Software – CPCECABA](https://www.consejo.org.ar/storage/attachments/FORMULARIO%20TANGO%20SOFTWARE.pdf-jnmWYZsJBB.pdf)
- [Tango Factura y líneas de Tango – Tiendanube](https://www.tiendanube.com/blog/tango-factura/)
- [Precios de Tango – G2](https://www.g2.com/products/tango-software/pricing)
- [Alternativa a Tango (nota de un competidor, tomar con cautela)](https://app.spomsolutions.com/blog/alternativa-tango-gestion-pymes)
