# Arcanum
- **Link:** https://github.com/diegoparras/arcanum (versión 2.4.2, último commit 27/11/2026)
- **Tipo:** repositorio / producto (servicio que se instala en un servidor propio)
- **Licencia:** **MIT**, con una excepción chica: el archivo `src/services/apoc.js` tiene un aporte de un tercero bajo **Apache-2.0** (hasta la versión 2.1.0 todo el proyecto era Apache-2.0).
- **Analizado por:** Arquitecto / CTO — 29/11/2026

## Qué es
Un "traductor" entre cualquier sistema y los Web Services de ARCA. ARCA habla un idioma viejo (SOAP/XML, con login por certificado que dura 12 horas). Arcanum se instala en un servidor propio, habla ese idioma con ARCA y le ofrece a los demás sistemas una API moderna (REST/JSON), un panel web y un servidor MCP para asistentes de IA.

Hace: factura electrónica (A, B, C, M, E), padrón (A5 y A13), constatación de comprobantes y apócrifos, e-Ventanilla, contingencia cuando ARCA se cae (cola + CAEA) y **bajada diaria de "Mis Comprobantes"** (emitidos y recibidos) operando el portal con un navegador automático (otro proyecto del mismo autor, Fisherboy).

## Licencia: qué significa para nosotros
- **MIT es la licencia más permisiva que hay.** Podemos usarlo, copiar código, modificarlo y meterlo en FINPERS ERP, sea cual sea la licencia que elijamos después (incluso cerrada). La única obligación: **conservar el aviso de copyright y el texto de la licencia** en lo que copiemos.
- Si copiamos `apoc.js` (consulta de apócrifos) se suma Apache-2.0: mantener su aviso y marcar qué cambiamos. Compatible con todo lo que vayamos a elegir.
- Conclusión: **podemos reutilizar código**, no solo inspirarnos.

## Stack y arquitectura (vs. Vercel + Supabase)
- Node.js 22 "a pelo" (sin framework), PostgreSQL, panel en HTML estático, se entrega como **contenedor Docker**. Pocas dependencias (`node-forge` para firmar, `fast-xml-parser`, `pg`, `pdfkit`).
- **Es un servicio que corre todo el tiempo** (tiene un proceso "daemon" con tareas programadas, colas de reintento, un navegador automático para Mis Comprobantes). Eso **no encaja en Vercel**, que ejecuta funciones cortas que se apagan.
- Su base es PostgreSQL, igual que Supabase, así que su esquema es fácil de entender y adaptar.
- Detalle técnico importante que ya resolvieron: los servidores de ARCA usan una clave de cifrado vieja y Node moderno los rechaza; hay que bajar un nivel de seguridad solo para ARCA (`SECLEVEL=1`). Lo vamos a necesitar sí o sí.

**Dos caminos posibles** (a decidir más adelante, no ahora):
1. Usar Arcanum **tal cual, como servicio aparte** (un contenedor en algún servidor), y que el ERP le hable por API.
2. **No usar Arcanum** y facturar desde el ERP con una librería (ver `facturas-sdk.md`), tomando de Arcanum solo ideas y, si hace falta, partes de código.

## Modelo de datos
No es contable: no tiene plan de cuentas ni asientos. Sí tiene un buen modelo de **comprobantes fiscales** (`comprobantes`, `mc_comprobantes` para lo bajado de Mis Comprobantes, con detalle por alícuota) y de **multi-CUIT** (`tenants` = un contribuyente por fila, con su certificado cifrado y su entorno homologación/producción).

## Qué tomar (ideas, módulos, patrones)
- **Idempotencia en la emisión**: cada venta lleva una clave única; si el pedido se repite por un corte, devuelve el mismo comprobante y nunca factura dos veces. Patrón obligatorio para nosotros.
- **Numeración serializada por punto de venta** con un candado de la base de datos (`pg_advisory_xact_lock`): dos emisiones simultáneas no se pisan el número.
- **Contingencia**: cola cuando ARCA no responde y "adopción" del CAE si la respuesta se perdió.
- **Secretos cifrados en la base** (AES-256-GCM): certificados, claves fiscales, tickets.
- **Roles + alcance por CUIT** y claves de API con rol `lectura` / `operador` / `admin`. Encaja con nuestro multi-empresa.
- **MCP de solo lectura para la IA**: el asistente puede consultar y armar una *vista previa*, pero **emitir lo aprueba una persona** y va por otro camino. Es exactamente el criterio "AI first con humano que aprueba" que queremos.
- **Auditoría** de cada pedido con usuario e IP.

## Qué no tomar / riesgos
- **Dependencia de una sola persona** (proyecto de un autor, ecosistema "Escriba"). Si lo usamos como servicio, quedamos atados a su ritmo.
- **Mis Comprobantes por "scraping"**: ARCA no lo ofrece como servicio oficial; se baja operando el portal con la clave fiscal. Funciona, pero es frágil (si ARCA cambia la página se rompe) y requiere guardar la clave fiscal del cliente. Riesgo operativo y de seguridad a evaluar con cuidado.
- Es otro servidor que mantener (Docker, backups, certificados).
- No es un ERP: resuelve la frontera con ARCA, nada de contabilidad.

## Relevancia para la v1 de Raus: **media**
- Para **cerrar el mes** lo más útil es **traer los comprobantes recibidos y emitidos** (Mis Comprobantes) para controlar compras, ventas e IVA contra lo cargado. Arcanum ya lo hace.
- La **emisión** de facturas en Raus hoy pasa por Fudo, así que facturar desde el ERP no es prioridad de la v1.
- Recomendación preliminar: tenerlo como **pieza candidata para la integración con ARCA** (v1.x), no como parte del núcleo contable.
