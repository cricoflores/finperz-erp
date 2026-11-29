# Comparativa: software contable y de gestión argentino
- **Analizado por:** Experto Funcional — 2026-11-29
- **Detalle de cada uno:** [xubio](xubio.md) · [aconpy](aconpy.md) · [la-pyme](la-pyme.md) · [sos-contador](sos-contador.md) · [bejerman](bejerman.md) · [tango](tango.md)

Referencias: ✅ lo tiene (confirmado) · 🟡 probable, a confirmar · ❌ no lo tiene / no aparece · — no aplica

| Punto | Xubio | Aconpy | La Pyme | SOS Contador | Bejerman | Tango |
|---|---|---|---|---|---|---|
| Modelo | SaaS, abono | SaaS, abono | SaaS | SaaS, freemium por CUIT | Licencia por módulo | Licencia por módulo, usuario y terminal |
| Para quién | Pyme chica y estudio | Estudio | Pyme comercial | Estudio | Pyme mediana | Pyme chica a mediana |
| Factura electrónica ARCA | ✅ | 🟡 | ✅ | Importa de ARCA ✅ | 🟡 | 🟡 |
| Libro IVA digital | ✅ | 🟡 | 🟡 | ✅ | 🟡 | ✅ |
| Percepciones / retenciones (IIBB, SIRCREB) | ✅ (SICORE) / 🟡 (IIBB Cba.) | 🟡 | 🟡 | ✅ (DDJJ IIBB, CM03) | 🟡 | 🟡 |
| Sueldos y F.931 | ✅ / 🟡 | ✅ (su fuerte) / 🟡 | ❌ | 🟡 | ✅ / 🟡 | ✅ / 🟡 |
| Ajuste por inflación | 🟡 | 🟡 | ❌ | ✅ (contable e impositivo) | 🟡 | 🟡 |
| Multimoneda / USD | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 |
| Asientos automáticos desde la operación | ✅ | 🟡 | ❌ | ✅ (desde ARCA) | 🟡 | 🟡 |
| Cierre **mensual** guiado con controles | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Conciliación bancaria | ✅ (PDF con IA) | ❌ | ❌ | 🟡 | ✅ | ✅ (reglas por concepto) |
| Conciliación de tarjetas de crédito | ❌ | ❌ | ❌ | ❌ | 🟡 | 🟡 |
| Integración con Fudo / POS gastronómico | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ (tiene POS propio: Restó) |
| IA dentro del producto | ✅ (extractos) | ✅ (según proveedor) | ✅ (compras desde PDF, acceso desde LLMs) | ✅ (BOT Contador) | ✅ (según proveedor) | ❌ |
| Relevancia para la v1 de Raus | Media | Baja-media | Baja (media-alta como aliado AI first) | Media | Baja | Media |

## Lectura rápida
- **Ninguno integra Fudo**, y **ninguno tiene un cierre mensual guiado con controles** del tipo "el mayor de X cierra contra la fuente Y". Esos son justo los dos pilares del cierre de Raus.
- El mercado se parte en dos:
  - **Herramientas de estudio** (SOS Contador, Aconpy, Xubio Estudio): resuelven bien lo fiscal mirando hacia atrás, a partir de lo que hay en ARCA.
  - **ERPs de pyme** (Tango, Bejerman): son completos pero pesados, se cobran por módulo y los implementa un distribuidor.
- Lo que no deja comprobante en ARCA queda en planillas en todos los casos: sueldos devengados por empleado, préstamos en USD con intereses a devengar, consumos de tarjeta por titular.
- La IA aparece en puntos sueltos (leer un PDF, un bot). Ninguno la usa para el proceso entero de cierre.

## Pendientes de verificación
Para cerrar los 🟡 habría que mirar la documentación de cada producto o una cuenta de prueba (SOS Contador da un CUIT gratis). Es especialmente importante en tres temas que pesan para Raus: IIBB Córdoba / SIRCREB, F.931 y USD.
