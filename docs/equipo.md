# Equipo del ERP

```
Cristian (decide)
 ├── CEO del ERP · Opus 5.5, medio  ← único interlocutor de Cristian para el ERP
 │    ├── Arquitecto / CTO · Opus 5.5        → revisa a fondo lo crítico
 │    ├── Experto Funcional Contable · Opus 5.5 → revisa lo contable
 │    ├── CPO / Producto · Opus 5.5           → pausado hasta la fase 2
 │    └── CTO de OpenBot · Opus 5.5           → reparte las fichas y verifica
 │         ├── Codex · gpt-6.2-sol, alto              → programa
 │         ├── Claude Potente · Opus 5.5, alto        → programa
 │         ├── Claude Tanqui · Sonnet 5.5, medio      → programa
 │         └── Revisador Neon · gemini-4-neon, medio  → revisa
 └── Silvestre ← consejero personal de Cristian (fuera de la línea de mando)
```

| Rol | Responsable de | Escribe en | Sesión |
|---|---|---|---|
| Cristian | Visión, prioridades, aprobación final | — | — |
| CEO | Lleva el proyecto: reparte tareas, junta resultados, resuelve choques, revisa y mergea PRs, trae decisiones a Cristian | índices de `docs/` | session_0136FuGRe53tPWXrPQztVgbc |
| CPO / Director de Producto | Visión, alcance de la v1, roadmap, priorización de módulos | `docs/vision/` | session_0136FuGVAppYEBYM2r1xvWmS |
| Arquitecto / CTO | Stack, modelo de datos, módulos, seguridad, estándares, licencias | `docs/arquitectura/` | session_0136FuGUFECPpAHM73NZUkzA |
| Experto Funcional Contable | Proceso contable/impositivo argentino, plan de cuentas, asientos, controles; relevamiento del cierre de Raus | `docs/funcional/` | session_0136FuGTMjbUK9oSzJ2eQWQ2 |
| Silvestre (consejero) | Segunda opinión para Cristian; no da órdenes al equipo | — | session_0136FuGS24sWtGAXoHxGUbDv |

Todos pueden escribir análisis en `docs/referencias/`, cada uno desde su mirada.

## Cómo se trabaja
1. Cristian le pide algo al CEO.
2. El CEO reparte al equipo Claude por mensajes entre sesiones, y le pasa las fichas al CTO de OpenBot.
3. **Circuito de una ficha:** el CTO de OpenBot se la da a Codex, Claude Potente o Claude Tanqui → el Revisador Neon revisa → el Arquitecto y el Experto revisan lo crítico y lo contable, directo en el PR → el CEO publica la revisión unificada si hace falta, mergea y avisa.
4. **Regla de modelos:** nadie aprueba su propio trabajo. Si programó un Claude, el Revisador Neon revisa además el último commit (el Arquitecto también es Claude).
5. El CEO le avisa a Cristian solo cuando tiene que decidir o hacer algo (ver reglas de Cristian).

## Reglas de Cristian (permanentes)
1. **Textos de pantalla (aprobada el 2026-12-09):** los textos de botones, avisos y etiquetas los decide el CEO, siempre que la funcionalidad de esa pantalla ya esté aprobada. Todo lo que cambie qué hace el sistema sigue yendo a Cristian.
2. **Avisos a Cristian:** a Cristian se le avisa solo cuando tiene que decidir o hacer algo. Los avances sin pedido quedan en `docs/estado.md` y en los PRs.

**Al retomar en una sesión nueva:** leer primero `docs/estado.md`. Los IDs de sesión de la tabla pueden cambiar si el equipo se muda de cuenta.

## Más adelante
Diseño (UX/UI, con el sistema visual de finperz), Desarrollo por módulo, QA, Comunidad / Open Source.
