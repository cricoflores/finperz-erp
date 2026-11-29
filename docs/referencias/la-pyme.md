# La Pyme (LaPyme)
- **Link:** ficha en la [tienda de aplicaciones de Tiendanube](https://www.tiendanube.com/tienda-aplicaciones-nube/la-pyme) · organización en GitHub: [LaPyme](https://github.com/LaPyme) (mantiene [Facturas SDK](facturas-sdk.md))
- **Tipo:** producto (SaaS) + empresa que publica código abierto
- **Licencia:** el **ERP es propietario / SaaS**. Las fuentes consultadas no muestran el modelo de precio; lo esperable es un abono mensual por plan **(a confirmar)**. Su **Facturas SDK es Apache-2.0**: lo podemos usar como dependencia o reutilizar el código (detalle en [facturas-sdk.md](facturas-sdk.md)).
- **Analizado por:** Experto Funcional — 2026-11-29 (actualizado el mismo día con el cruce con Facturas SDK)

> **Identidad confirmada por Cristian:** el "La Pyme" de la lista es **La Pyme ERP**, el ERP que se ofrece en Tiendanube. Es la misma empresa, **LaPyme**, que mantiene la librería **Facturas SDK** (`LaPyme/facturas`), ya analizada por el Arquitecto.
> Lo marcado **(confirmado)** sale de la ficha de Tiendanube, de GetApp, de la nota de iProUP o del análisis del SDK; lo marcado **(a confirmar)** no lo verifiqué.

## Qué es
Es una empresa argentina con dos frentes:
1. **La Pyme ERP**: un ERP de **facturación y stock** para comercios que venden en Tiendanube y además tienen local, venta mayorista o Mercado Libre. Junta en un solo sistema la tienda, el local y los depósitos **(confirmado)**. Su apuesta es una experiencia de uso "como una app de consumo" y las integraciones.
2. **Facturas SDK**: una librería open source en TypeScript (Apache-2.0) para emitir comprobantes directo contra ARCA. Cubre WSFEv1, WSFEX, WSMTXCA, el login WSAA, el padrón, el QR y el PDF según la RG 1415 **(confirmado, ver [facturas-sdk.md](facturas-sdk.md))**. Todo indica que es el motor de facturación de su propio ERP, liberado como código abierto **(a confirmar)**.

### (a) Cobertura de lo argentino
| Tema | Cobertura |
|---|---|
| Factura electrónica ARCA | Sí **(confirmado)**, y con un motor propio publicado como open source (Facturas SDK). |
| IVA / libro IVA digital | El SDK **deduce la clase de factura, el tipo de comprobante y el IVA** a partir de los datos de la operación **(confirmado)**. Libro IVA digital en el ERP **(a confirmar)**. |
| Percepciones y retenciones | **(a confirmar)**. |
| Sueldos y F.931 | No (no aparece). |
| Ajuste por inflación | No (no aparece). |
| Multimoneda / USD | El SDK cubre la factura de exportación (WSFEX) **(confirmado)**. Multimoneda en el ERP **(a confirmar)**. |

### (b) Plan de cuentas, asientos y cierre
No encontré un módulo contable. Es un ERP comercial (ventas, compras, stock, precios), no un sistema contable. La contabilidad la seguiría haciendo el contador por afuera.

### (c) Conciliación bancaria y de tarjetas
No aparece.

### (d) Integración con punto de venta tipo Fudo
Él mismo es el punto de venta del local minorista. Con Fudo no se integra. Además está pensado para retail, no para gastronomía (no maneja mesas, comandas ni recetas).

### (e) Para quién es
Para pymes comerciales, sobre todo e-commerce más local. No es para estudios ni para gastronomía.

## Enfoque AI first (cruce con Facturas SDK)
Juntando el ERP y el SDK, LaPyme es **el jugador argentino con el enfoque AI first más concreto** de los que analicé:
- **En el producto:** carga las compras desde el PDF del proveedor con IA, y deja consultar los datos desde ChatGPT, Claude o Grok **(confirmado)**.
- **En el código:** el SDK trae una **skill** y un **`llms.txt`** para que un agente de IA lo use bien y no invente campos **(confirmado)**. Es documentación escrita pensando en el agente como usuario, no solo en el programador.
- **En el diseño:** montos en centavos enteros, cuatro resultados explícitos por emisión (`authorized`, `rejected`, `indeterminate`, `conflict`) y clave de idempotencia por venta **(confirmado)**. Un agente puede operar sin "perder" un comprobante.

Desde lo contable, ese último punto es lo que más me interesa. Un resultado `indeterminate` obliga a **conciliar contra ARCA** antes de dar el comprobante por bueno o por malo. Es el mismo criterio que queremos para el cierre: nada se da por cerrado sin control contra la fuente.

## Qué tomar (ideas, módulos, patrones, UX)
- **Carga de compras desde el PDF del proveedor con IA**: es justo la automatización que FINPERZ quiere para las facturas de proveedores de Raus.
- **Acceso a los datos desde los LLMs** (probablemente un conector tipo MCP) y **skill + `llms.txt`** en el código. Es el modelo a seguir para documentar FINPERZ para agentes (el Arquitecto ya lo marcó).
- **Resultados explícitos e idempotencia** en toda operación contra terceros (ARCA, bancos, Fudo).
- Hace de la experiencia de uso un diferencial, frente a ERPs viejos y pesados.

## Qué no tomar / riesgos
- El ERP no tiene contabilidad. Tomarlo como modelo contable sería un error.
- Es una empresa chica y un producto nuevo, con poca información pública verificable sobre el ERP.
- El SDK todavía no llegó a la 1.0: la API cambia entre versiones (ver [facturas-sdk.md](facturas-sdk.md)).
- **Pueden pasar de aliado a competidor**: si LaPyme suma contabilidad a su ERP, compite con FINPERZ por la misma pyme.

## ¿Conviene seguirlos de cerca como posible aliado? **Sí**
- **Se complementan bien.** Ellos resuelven la operación comercial y la facturación ARCA; FINPERZ quiere resolver la **contabilidad y el cierre mensual**, que es lo que a ellos les falta. Para un comercio que use La Pyme, FINPERZ podría ser el que convierte sus ventas y compras en asientos, IVA y balance.
- **Ya compartimos código.** Si FINPERZ adopta Facturas SDK para cuando facture, conviene tener contacto con quien lo mantiene: reportar errores, aportar mejoras y conocer su hoja de ruta antes de la 1.0.
- **Comparten el enfoque AI first y open source**, así que es natural pensar en estándares comunes para agentes: skills, `llms.txt`, conectores.
- **Qué vigilar:** si agregan contabilidad al ERP, si cambian la licencia del SDK y cuándo sale la 1.0.

La decisión de contactarlos la toman Cristian y el CEO. Mi recomendación es seguirlos de cerca: mirar el repo y sus versiones, y armar un contacto informal cuando FINPERZ tenga algo para mostrar.

## Relevancia para la v1 de Raus
- **Para el cierre mensual de Raus: baja.** No cambia: Raus es gastronomía, factura por Fudo, y el ERP de LaPyme no tiene contabilidad.
- **Como referencia AI first y posible aliado: media-alta** (antes era media). El cruce con el SDK confirma que el enfoque AI first lo tienen en el código, no solo en el discurso comercial.

**Qué le falta para cerrar un mes de Raus sin planillas:** la contabilidad entera: libro diario, mayores, sueldos, pasivos, conciliaciones, controles y cierre. Tampoco cubre la operación gastronómica, que hoy resuelve Fudo.

## Fuentes
- [La Pyme ERP – Tienda de aplicaciones Tiendanube](https://www.tiendanube.com/tienda-aplicaciones-nube/la-pyme)
- [La Pyme – GetApp](https://www.getapp.com/all-software/a/la-pyme/)
- [Joven argentino crea plataforma para pymes – iProUP](https://www.iproup.com/innovacion/59504-joven-argentino-crea-plataforma-que-promete-revolucionar-la-gestion-de-pymes)
- [Facturas SDK – repositorio LaPyme/facturas](https://github.com/LaPyme/facturas) y su análisis en [facturas-sdk.md](facturas-sdk.md)
