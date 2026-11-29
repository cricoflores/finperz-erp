# Facturas SDK (`facturas`)
- **Link:** https://facturas-sdk.dev — repositorio: https://github.com/LaPyme/facturas — paquete npm: `facturas` (versión 0.28.0, noviembre 2026) y `@facturas/pdf`
- **Tipo:** librería (SDK) de código
- **Licencia:** **Apache-2.0** (el repo, el paquete `facturas` y el paquete `@facturas/pdf`)
- **Analizado por:** Arquitecto / CTO — 29/11/2026

> Nota: la web facturas-sdk.dev no se pudo abrir desde este entorno (red bloqueada). El análisis sale del repositorio y de la ficha de npm, que son la fuente original. La documentación de la web está en el mismo repo (`docs/`).

## Qué es
Confirmado: **es una librería**, no un servicio. Es un bloque de código en TypeScript que se instala dentro de nuestro propio sistema y habla **directo con ARCA**, sin intermediarios. Lo mantiene LaPyme (empresa argentina). Hace:
- Emisión de facturas, notas de crédito y de débito (WSFEv1), factura de exportación (WSFEX) y WSMTXCA.
- Login con ARCA (WSAA) resuelto, con el ticket de 12 horas guardado y reutilizado.
- Consulta al Padrón (condición de IVA lista para facturar).
- QR de cada comprobante y PDF que cumple la RG 1415 (paquete aparte `@facturas/pdf`).
- Un asistente de línea de comandos para generar la clave y el pedido de certificado, y diagnosticar qué falla.

## Licencia: qué significa para nosotros
- **Apache-2.0 es permisiva**: podemos usarla como dependencia, modificarla y distribuirla dentro del ERP, con cualquier licencia que elijamos (incluso AGPL o cerrada).
- Obligaciones: **conservar el aviso de licencia**, incluir el archivo NOTICE si lo hubiera, y **marcar los archivos que modifiquemos**. Además da una licencia de patentes (protección extra para nosotros).
- Única incompatibilidad conocida: con GPL **versión 2**. No es un problema salvo que eligiéramos esa licencia puntual.
- Conclusión: **podemos usarla tal cual como dependencia** (lo más sano) o reutilizar código.

## Stack y arquitectura (vs. Vercel + Supabase)
- TypeScript, Node.js 22 o más, solo ESM. Muy pocas dependencias (`node-forge` para firmar, `fast-xml-parser`). Tests con Vitest.
- **Encaja muy bien con Vercel + Supabase**: no necesita servidor propio ni servicio externo. Se usa desde una función del servidor.
- Para funciones "serverless" (como Vercel) la documentación pide usar un **almacén persistente** para el ticket de ARCA y para las reservas de número. Trae adaptadores para **Postgres** (o sea, Supabase sirve), Redis, archivos o memoria.
- Ya resuelve el problema del cifrado viejo de ARCA (`dh key too small`).
- Ojo: el certificado y la clave privada de cada CUIT tienen que vivir en nuestro servidor, guardados de forma segura (bóveda de secretos / cifrado). Eso lo diseñamos nosotros.

## Modelo de datos
No es contable. Su "modelo" son los comprobantes y las reservas de numeración. Decisiones de diseño muy buenas para copiar:
- **Montos en centavos enteros** (sin decimales), para evitar errores de redondeo.
- La librería **deduce la clase de factura, el tipo de comprobante y el IVA** a partir de datos de negocio (quién emite, a quién, ítems).

## Qué tomar (ideas, módulos, patrones)
- **Cuatro resultados explícitos** de una emisión: `authorized` (autorizado), `rejected` (rechazado), `indeterminate` (no se sabe: hay que conciliar) y `conflict` (otro comprobante ocupó el número). Ningún resultado fiscal se "pierde" como error. Este patrón lo queremos en todo el ERP para operaciones contra terceros.
- **Clave de idempotencia por venta** para reintentar sin duplicar (igual que Arcanum).
- **Pensado para agentes de IA**: trae una *skill* y un `llms.txt` para que un asistente de IA la use bien y no invente campos. Esto es "AI first" bien hecho y es un modelo a seguir para la documentación de nuestro propio ERP.
- Constantes con los datos de referencia de ARCA (tipos de comprobante, alícuotas) en vez de "números mágicos".

## Qué no tomar / riesgos
- **Está antes de la versión 1.0**: la API cambia entre versiones. Si la usamos, hay que fijar la versión y actualizar con cuidado.
- Solo cubre facturación y padrón. **No baja Mis Comprobantes** ni hace constatación de recibidos (eso sí lo tiene Arcanum).
- Mantenida por una empresa chica; riesgo de abandono bajo-medio. Mitigación: la licencia nos permite seguirla nosotros si la abandonan.

## Relevancia para la v1 de Raus: **baja a media**
- Raus emite hoy por Fudo; la v1 apunta a **cerrar el mes**, no a facturar. Para la v1 no hace falta.
- Es la **candidata natural para cuando el ERP facture** (v1.x o v2), porque corre dentro de nuestro stack sin servidores extra.
- Comparada con Arcanum: **para emitir, preferimos esta librería** (encaja con Vercel + Supabase); **para traer recibidos/emitidos de ARCA, Arcanum tiene más**. Se pueden combinar.
