# Bigcapital
- **Link:** https://bigcapital.app — repositorio: https://github.com/bigcapitalhq/bigcapital (rama `develop`, muy activo: commit del 29/11/2026)
- **Tipo:** producto + repositorio (software contable completo, con versión en la nube y versión para instalar)
- **Licencia:** **AGPL-3.0** (GNU Affero General Public License v3). El propio repo advierte que algunos módulos de `modules/EE/` ("Enterprise Edition": auditoría, lotes, costos de importación, asientos recurrentes) **podrían ser solo de la versión paga**.
- **Analizado por:** Arquitecto / CTO — 29/11/2026

## Qué es
Un software contable y de stock de código abierto para pymes, de origen egipcio/libio, en inglés. Partida doble real: plan de cuentas, asientos, facturas de venta y compra, cobros y pagos, bancos con conciliación y reglas, stock, sucursales, depósitos, presupuestos, multimoneda, bloqueo de períodos, estados contables y **un asistente de IA**. Funciona además como "contabilidad sin pantalla" (headless): otro sistema le manda operaciones por API y él arma los asientos.

## Licencia: qué significa para nosotros (lo más importante)
- **AGPL es "copyleft fuerte"**: si copiamos aunque sea una parte de su código en FINPERZ ERP, **todo nuestro ERP pasa a ser AGPL**. Y como el ERP se usa por internet, **estamos obligados a publicar el código completo** a cualquiera que lo use, incluidas nuestras modificaciones.
- Si elegimos AGPL como licencia propia, copiar sería posible (respetando avisos). Si elegimos otra licencia (MIT, Apache, o una con parte paga), **no podemos copiar ni una línea**.
- Los **módulos `EE/`** tienen una situación ambigua: no tocarlos bajo ningún concepto.
- Lo que sí podemos hacer siempre: **inspirarnos**. Las ideas, el diseño del modelo de datos y los procesos contables no tienen derechos de autor; el código sí.
- Conclusión: **solo inspiración**, hasta que Cristian elija la licencia del ERP. Regla práctica para el equipo: mirar Bigcapital para entender, y escribir lo nuestro desde cero.

## Stack y arquitectura (vs. Vercel + Supabase)
| | Bigcapital | Nuestro plan |
|---|---|---|
| Servidor | NestJS (TypeScript), servidor que corre siempre | Funciones en Vercel + Supabase |
| Base de datos | **MySQL** con Knex/Objection | **PostgreSQL** (Supabase) |
| Colas / tareas | Redis + Bull | A definir (Supabase cron / colas) |
| Pantallas | React + Vite + Blueprint | A definir (con el sistema de diseño de finpers) |
| PDF | Gotenberg (servicio aparte) | A definir |
| Multi-empresa | **Una base de datos separada por empresa** | Una base con separación por filas (seguridad de Supabase, RLS) — a decidir |
| IA | Vercel AI SDK + OpenAI | A definir |

- Es pesado de operar: necesita MySQL, Redis, Gotenberg y el servidor encendido. **No encaja con Vercel + Supabase** sin reescribirlo; confirma que no conviene "forkearlo".
- **Multi-empresa con una base por empresa** aísla muy bien, pero cada cambio de estructura hay que aplicarlo N veces (tienen dos sistemas de migraciones: "sistema" y "por empresa"). Con Supabase la alternativa natural es una sola base y que la propia base impida ver datos de otra empresa (RLS). Es una decisión de arquitectura que voy a proponer más adelante.

## Modelo de datos contable (lo más valioso para nosotros)
- **Plan de cuentas** (`accounts`): árbol con cuenta padre, código, tipo de cuenta, moneda de la cuenta, activa/inactiva y cuentas "predefinidas" que el sistema necesita (deudores, IVA, etc.).
- **Un solo libro mayor** (`accounts_transactions`): **cada renglón es un débito o un crédito** a una cuenta, con fecha, y lleva:
  - **qué documento lo originó** (`reference_type` + `reference_id`: factura, pago, asiento manual…). Así desde cualquier saldo se llega al comprobante, y si se anula el comprobante se revierten sus renglones.
  - contacto (cliente/proveedor), sucursal, ítem, **moneda y tipo de cambio**.
  - **base contable** (`basis`: percibido / devengado / ambas). Permite sacar reportes "por lo percibido" y "por lo devengado" del mismo libro.
- **Asientos manuales** (`manual_journals` + renglones) separados de los asientos automáticos que generan los comprobantes.
- **Bloqueo de períodos** (`TransactionsLocking`): una vez cerrado un mes, no se puede cargar ni modificar nada con fecha de ese mes. Es justamente el "cierre de mes".
- **Bancos**: importación de movimientos, reglas de categorización automática, conciliación con lo cargado.
- **Multimoneda**: cada operación guarda moneda y tipo de cambio.
- Cosas a **no copiar**: importes con 3 decimales (`decimal(13,3)`) y el tipo de cambio guardado solo en el renglón. Para Argentina (préstamos en USD, diferencias de cambio, ajuste por inflación más adelante) vamos a necesitar algo más cuidadoso: importe en moneda original + importe en pesos + tipo de cambio y su fuente.

## Qué tomar (ideas y patrones para un ERP "AI first")
- **"Los comprobantes generan los asientos"**: el usuario carga la factura o el pago y el sistema arma el asiento. El asiento manual queda para ajustes. Base del ERP.
- **Libro único con enlace al origen** y reversión automática.
- **Bloqueo de períodos** como pieza del cierre mensual.
- **Reglas de bancos** (si el movimiento dice X, va a la cuenta Y): un lugar ideal para que la IA proponga reglas y una persona las apruebe.
- **Asistente de IA con herramientas de solo lectura y permisos**: el asistente consulta estado de resultados, deudores, caja, stock; **cada herramienta revisa los permisos del usuario** antes de responder. Mismo criterio que Arcanum: la IA lee y propone, la persona aprueba lo que escribe.
- **API documentada (OpenAPI) y SDK generado**: todo lo que hace la pantalla se puede hacer por API. Requisito para "AI first".

## Qué no tomar / riesgos
- **Código: nada** (AGPL) mientras no esté elegida la licencia.
- Pensado para el mundo anglosajón: no tiene nada de ARCA, IVA argentino, percepciones/retenciones, libro IVA digital ni sueldos.
- No tiene sueldos ni conciliación por empleado (clave para Raus).
- Arquitectura pesada (servidor + MySQL + Redis + Gotenberg), lejos de nuestro stack.

## Relevancia para la v1 de Raus: **alta (como modelo, no como código)**
El cierre de Raus es: cargar ventas y gastos (hoy desde Fudo) → libro diario → controles; sueldos; pasivos (tarjetas, préstamos en USD, servicios). Bigcapital muestra un diseño probado para casi todo eso: plan de cuentas, libro mayor único con origen, importación de movimientos, conciliación bancaria, multimoneda y bloqueo del mes. Es **la mejor referencia de modelo de datos contable** de esta tanda. Lo que falta (Argentina, sueldos, Fudo) lo ponemos nosotros.
