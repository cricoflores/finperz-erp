# Xubio
- **Link:** https://xubio.com/ar
- **Tipo:** producto (SaaS)
- **Licencia:** propietario / SaaS. Abono mensual por plan, con líneas separadas para **Empresa** y para **Estudio** (contadores), y niveles dentro de cada una. No publica precios en las fuentes consultadas: hay que verlos en xubio.com/ar/precios-contadores. No se puede reutilizar código.
- **Analizado por:** Experto Funcional — 2026-11-29

> Cómo leer este documento: lo marcado **(confirmado)** sale de material del proveedor o del Consejo Profesional (CPCECABA). Lo marcado **(a confirmar)** es conocimiento general del producto que no verifiqué en una fuente actual.

## Qué es
Es un sistema de gestión contable en la nube para pymes, emprendedores y estudios contables. Es de los más difundidos entre contadores argentinos.

### (a) Cobertura de lo argentino
| Tema | Cobertura |
|---|---|
| Factura electrónica ARCA | Sí **(confirmado)**. Al emitir, actualiza solo el IVA Ventas, el archivo del libro IVA digital (ex CITI, RG 3685) y la contabilidad. |
| IVA / libro IVA digital | Sí **(confirmado)**: IVA Ventas y Compras, más el archivo del libro IVA digital. |
| Percepciones y retenciones | Retenciones, percepciones y SICORE **(confirmado)**. IIBB Córdoba y SIRCREB **(a confirmar)**. |
| Sueldos y F.931 | Liquida sueldos con más de 20 convenios automatizados **(confirmado, material comercial)**. Exportación a F.931 / SICOSS **(a confirmar)**. |
| Ajuste por inflación | **(a confirmar)**: no aparece en las fuentes consultadas. |
| Multimoneda / USD | **(a confirmar)**. |

### (b) Plan de cuentas, asientos y cierre
- Los asientos salen solos de cada comprobante (factura, cobranza, pago) **(confirmado)**.
- Trae un plan de cuentas modelo que se puede modificar **(a confirmar)**.
- No encontré un proceso de "cierre mensual" con controles. El cierre que hace es el del ejercicio: refundición y asiento de apertura **(a confirmar)**.

### (c) Conciliación bancaria y de tarjetas
- Tiene conciliación bancaria automática. Importa el extracto en PDF con IA y sugiere coincidencias por fecha y monto **(confirmado, nota patrocinada)**. Está en los planes Empresa y Estudio desde la categoría Estándar.
- No encontré conciliación de resúmenes de tarjeta de crédito como proceso propio.

### (d) Integración con punto de venta tipo Fudo
- Tiene integración con Tiendanube (e-commerce) **(confirmado)**.
- No hay integración con Fudo ni con otros POS gastronómicos. Habría que importar a mano o armar algo propio con la API de Fudo, que en el Plan Pro expone las ventas.

### (e) Para quién es
Para dos públicos: la pyme chica que factura y el estudio que lleva muchos CUIT. Su fuerte es la cadena factura → IVA → asiento.

## Qué tomar (ideas, módulos, patrones, UX)
- La regla de oro: **un comprobante dispara a la vez el asiento, el libro IVA y el saldo de la cuenta corriente**. FINPERZ tiene que hacer lo mismo.
- Importar el extracto en PDF con IA y sugerir coincidencias. Es lo mismo que Cristian hace hoy a mano con los extractos.
- Separar el producto en "Empresa" y "Estudio" (el contador que ve varios CUIT) es una buena idea para más adelante.

## Qué no tomar / riesgos
- Está pensado desde el comprobante fiscal. Lo que no tiene comprobante queda afuera o se carga a mano: sueldos devengados por empleado, intereses a devengar, pasivos en USD.
- No hay controles de cierre del tipo "el mayor cierra contra X".

## Relevancia para la v1 de Raus: **media**
Sirve de modelo para la cadena comprobante → asiento → IVA y para la conciliación bancaria con IA. Pero no tiene integración con Fudo ni un cierre mensual con controles, y esas son las dos cosas que necesita Raus.

**Qué le falta para cerrar un mes de Raus sin planillas:** importar ventas y gastos de caja de Fudo; el devengado y la conciliación de sueldos por empleado; conciliar las tarjetas de crédito de cada titular; préstamos en USD con su tipo de cambio e intereses a devengar; y controles contra Fudo/matriz.

## Fuentes
- [Propuesta Xubio – CPCECABA (MPE 2025)](https://consejo.org.ar/storage/attachments/Propuesta%20XUBIO%20-%20MPE%202025_v2.pdf-x6vEHIulUo.pdf)
- [Xubio PDF 2023 – CPCECABA](https://www.consejo.org.ar/storage/attachments/Xubio%20PDF%202023.pdf-jZOncwSdsl.pdf)
- [Formulario Xubio – CPCECABA](https://www.consejo.org.ar/storage/attachments/Formulario_Xubio.pdf-YT2U70ZVy5.pdf)
- [Conciliación bancaria con IA – Blog del Contador (patrocinado)](https://blogdelcontador.com.ar/news-46525-xubio-conciliacion-bancaria-ia-extractos-pdf)
- [Integración Xubio–Tiendanube](https://ayuda.tiendanube.com/es_AR/123502-aplicaciones-de-gestion-y-facturacion/como-integrar-xubio-con-mi-tienda)
- [API pública de Fudo](https://intercom.help/fudoapp/es/articles/11939789-api-de-proposito-general)
