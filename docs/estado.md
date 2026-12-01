# Estado del proyecto (traspaso)
- **Actualizado:** 01/12/2026, por el CEO.
- **Para qué sirve:** una sesión nueva (de cualquier rol o cuenta) lee **esto primero** y retoma sin el historial de chat. Después lee `CLAUDE.md`, `docs/decisiones.md` y `docs/metodo.md`.

## Dónde estamos
**FASE 1: construcción del núcleo.** La v1 (`docs/vision/v1.md`) y la arquitectura (`docs/arquitectura/propuesta-v1.md`) están aprobadas. Programan los bots de Cristian; el equipo Claude define, revisa y mergea (D-007).

| Ficha | Issue | PR | Estado |
|---|---|---|---|
| F1-01 Esqueleto y CI | #26 | #35 | ✅ mergeado |
| F1-02 Sujetos, libros, usuarios y permisos | #27 | #36 | ✅ mergeado |
| F1-03 Dinero, monedas, cotizaciones y plan de cuentas | #28 | #38 | ✅ mergeado |
| F1-04 Asientos, reversas y auditoría | #29 | #40 | ✅ mergeado (mejoras pendientes: redondeo floor(n/2), reversa con cuenta desactivada, separar pruebas, prueba de aperturas simultáneas) |
| F1-05 Períodos, bloqueo y aprobación del cierre | #30 | #41 | ✅ mergeado (más adelante: reapertura controlada, control vencido entre listo y cerrado) |
| F1-06 Importación idempotente y bandeja | #31 | — | 🔧 en la fábrica (Claude) |
| F1-07 API REST y MCP | #32 | — | en espera; tiene nota sobre `auditar()` con canal IA |
| F1-08 Copias de seguridad probadas | #33 | — | en espera; tiene la checklist manual del piloto |
| F2-01 Cotizaciones reales (ArgentinaDatos + BCRA) | #37 | — | fase 2; definido: BNA vendedor **billete**, configurable |

## El circuito de una ficha
1. Cristian (o el CTO-notificador de OpenBot) le pasa el issue a **Codex** (`gpt-6.2-sol`, razonamiento alto).
2. Codex abre el PR con `Closes #NN` y el cierre en cinco partes.
3. **Gemini** revisa con la plantilla de `docs/metodo.md`.
4. El **Arquitecto** revisa ejecutando los controles negativos; el **Experto Contable** revisa lo contable cuando aplica. Publican su revisión **directo en el PR**. Si hay más de un revisor, el CEO publica una **revisión unificada**, que es la que manda.
5. Codex corrige en la misma rama.
6. El **CEO** mergea (squash) cuando el Arquitecto dice "mergeable", y pasa a la ficha siguiente. Nunca mergea si implementó y revisó el mismo modelo.

Los bots comparten la cuenta de GitHub de Cristian: la separación entre quien programa y quien revisa la controla el equipo, no GitHub.

## Pendientes de Cristian
- Al crear el proyecto de Supabase del piloto: **apagar la API de datos** y seguir la checklist del issue #33.
- (Para ahorrar tokens) Docker en el servidor de los bots, para que ellos corran los controles negativos.

## Reglas para ahorrar tokens (01/12/2026)
- Las revisiones van **directo al PR**; el bot las lee de ahí. Menos pasamanos por chat.
- El Arquitecto revisa a fondo lo crítico (dinero, asientos, cierre, permisos); el resto lo revisan Gemini y otro modelo, con una mirada rápida del Arquitecto.
- Mensajes cortos. Este archivo se actualiza en cada merge.

## Repositorio
`cricoflores/finperz-erp` (privado hasta la primera versión libre; antes se llamaba `finpers-erp`).
