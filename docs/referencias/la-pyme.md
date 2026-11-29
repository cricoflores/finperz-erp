# La Pyme
- **Link:** ficha en la [tienda de aplicaciones de Tiendanube](https://www.tiendanube.com/tienda-aplicaciones-nube/la-pyme). No encontré el dominio oficial en la búsqueda.
- **Tipo:** producto (SaaS)
- **Licencia:** propietario / SaaS. Las fuentes consultadas no muestran el modelo de precio; lo esperable es un abono mensual por plan **(a confirmar)**. No se puede reutilizar código.
- **Analizado por:** Experto Funcional — 2026-11-29

> **Sobre cuál es el producto:** "La Pyme" es un nombre genérico. El producto que aparece con ese nombre exacto es **La Pyme ERP**, un ERP argentino en la nube que fundó un emprendedor joven. Está orientado a comercios minoristas y mayoristas y se presenta como "nativo en IA". **Cristian: confirmá si es este**; si pensabas en otro, lo rehago.
> Lo marcado **(confirmado)** sale de la ficha de Tiendanube, de GetApp o de la nota de iProUP; lo marcado **(a confirmar)** no lo verifiqué.

## Qué es
Es un ERP de **facturación y stock** para comercios que venden en Tiendanube y además tienen local, venta mayorista o Mercado Libre. Junta en un solo sistema la tienda, el local y los depósitos **(confirmado)**. Su apuesta es una experiencia de uso "como una app de consumo" y las integraciones.

### (a) Cobertura de lo argentino
| Tema | Cobertura |
|---|---|
| Factura electrónica ARCA | Sí **(confirmado)**. |
| IVA / libro IVA digital | **(a confirmar)**. |
| Percepciones y retenciones | **(a confirmar)**. |
| Sueldos y F.931 | No (no aparece). |
| Ajuste por inflación | No (no aparece). |
| Multimoneda / USD | **(a confirmar)**. |

### (b) Plan de cuentas, asientos y cierre
No encontré un módulo contable. Es un ERP comercial (ventas, compras, stock, precios), no un sistema contable. La contabilidad la seguiría haciendo el contador por afuera.

### (c) Conciliación bancaria y de tarjetas
No aparece.

### (d) Integración con punto de venta tipo Fudo
Él mismo es el punto de venta del local minorista. Con Fudo no se integra. Además está pensado para retail, no para gastronomía (no maneja mesas, comandas ni recetas).

### (e) Para quién es
Para pymes comerciales, sobre todo e-commerce más local. No es para estudios ni para gastronomía.

## Qué tomar (ideas, módulos, patrones, UX)
- **Carga de compras desde el PDF del proveedor con IA** **(confirmado)**. Es justo el tipo de automatización que FINPERS quiere para las facturas de proveedores de Raus.
- **Acceso a los datos desde ChatGPT, Claude o Grok** **(confirmado)**, probablemente por un conector tipo MCP. Es la referencia argentina más directa del enfoque "AI first" y se la paso al Arquitecto.
- Hace de la experiencia de uso un diferencial, frente a ERPs viejos y pesados.

## Qué no tomar / riesgos
- No tiene contabilidad. Tomarlo como modelo contable sería un error.
- Es un producto nuevo, con poca información pública verificable.

## Relevancia para la v1 de Raus: **baja** (en lo contable) / **media** (como referencia de IA y experiencia de uso)

**Qué le falta para cerrar un mes de Raus sin planillas:** la contabilidad entera: libro diario, mayores, sueldos, pasivos, conciliaciones, controles y cierre. Tampoco cubre la operación gastronómica, que hoy resuelve Fudo.

## Fuentes
- [La Pyme ERP – Tienda de aplicaciones Tiendanube](https://www.tiendanube.com/tienda-aplicaciones-nube/la-pyme)
- [La Pyme – GetApp](https://www.getapp.com/all-software/a/la-pyme/)
- [Joven argentino crea plataforma para pymes – iProUP](https://www.iproup.com/innovacion/59504-joven-argentino-crea-plataforma-que-promete-revolucionar-la-gestion-de-pymes)
