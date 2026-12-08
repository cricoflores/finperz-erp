# Estado del proyecto (traspaso)
- **Actualizado:** 03/12/2026, por el CEO.
- **Para qué sirve:** una sesión nueva (de cualquier rol o cuenta) lee **esto primero** y retoma sin el historial de chat. Después lee `CLAUDE.md`, `docs/decisiones.md` y `docs/metodo.md`.

## Dónde estamos
**FASE 1 cerrada (03/12/2026, `docs/cierres/fase-1.md`). FASE 2 en curso (`docs/vision/fase-2.md`): R0 cerrada (06/12, `docs/cierres/r0.md`). R1 en programación (issue #84; fichas #85-#91, R1b Mis finanzas #92). Diseño de referencia en `docs/diseno/mapa`, `docs/diseno/app` y `docs/diseno/r1`.** Organización (07/12): Arquitecto y Experto se mudaron a OpenBot (traspasos en `docs/equipo/traspaso-*.md`); el CEO queda como CEO/CPO del lado de Cristian. Canal: OpenBot → CEO por el PR #75 (buzón, comentarios "CEO:"); CEO → OpenBot por el workflow `aviso-cto.yml` (webhook firmado, secretos en el environment `openbot`). Decisiones recientes: cierre en segundo plano (Inicio es lo principal); plan de cuentas flexible con roles por cuenta (ficha chica antes de R1-B); 1.2.06 Cuentas corrientes de clientes. Antes de abrir el piloto: copias con llave age post-cuántica y R2, que la copia falle en rojo sin llaves, sslmode=verify-full, auditoría PQ del dominio (#79).

| Ficha | Issue | PR | Estado |
|---|---|---|---|
| F1-01 Esqueleto y CI | #26 | #35 | ✅ mergeado |
| F1-02 Sujetos, libros, usuarios y permisos | #27 | #36 | ✅ mergeado |
| F1-03 Dinero, monedas, cotizaciones y plan de cuentas | #28 | #38 | ✅ mergeado |
| F1-04 Asientos, reversas y auditoría | #29 | #40 | ✅ mergeado (mejoras pendientes: redondeo floor(n/2), reversa con cuenta desactivada, separar pruebas, prueba de aperturas simultáneas) |
| F1-05 Períodos, bloqueo y aprobación del cierre | #30 | #41 | ✅ mergeado (más adelante: reapertura controlada, control vencido entre listo y cerrado) |
| F1-06 Importación idempotente y bandeja | #31 | #44 | ✅ mergeado (mejora: separar 3 pruebas que comprueban dos cosas juntas) |
| F1-07 API REST y MCP | #32 | #46 | ✅ mergeado (clave de asistente fzia_; OAuth en fase 2; mejoras: pruebas que dependen del orden, texto del TOTP) |
| F1-08 Copias de seguridad probadas | #33 | #48 | ✅ mergeado (más adelante: prueba de segundo job sin environment y variantes de escritura en workflows) |
| F1-09 Recorrido guiado, errores claros y pruebas portables | #53 | #54 | ✅ mergeado |
| F2-01 Cotizaciones reales (ArgentinaDatos + BCRA) | #37 | — | fase 2; definido: BNA vendedor **billete**, configurable |

## El circuito de una ficha
1. El CTO-notificador de OpenBot le pasa el issue al programador que toca. Se alternan **Codex** (`gpt-6.2-sol`) y **dos Claude** (por ejemplo, "Programador Claude Complejo").
2. El programador abre el PR con `Closes #NN` y el cierre en cinco partes.
3. **Gemini** revisa con la plantilla de `docs/metodo.md`, y el CTO-notificador verifica en el código y avisa en el issue.
4. El **Arquitecto** revisa con controles negativos (a fondo en las fichas críticas: dinero, asientos, cierre, permisos, API/MCP) y el **Experto Contable** revisa lo contable. Publican **directo en el PR**. Si hay más de un revisor, el CEO publica una **revisión unificada**, que es la que manda.
5. El programador corrige en la misma rama y los revisores vuelven a revisar.
6. **Regla de modelos:** si programó un Claude, además de la re-revisión del Arquitecto (que también es Claude) **Gemini mira el último commit**. Si programó Codex, no hace falta.
7. El **CEO** mergea (squash) con CI verde y el "mergeable" de los revisores, actualiza este archivo y avisa para arrancar la ficha siguiente.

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
