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
5. El CEO le trae a Cristian solo decisiones y avances.
6. **Qué decide el CEO y qué va a Cristian** (aprobado por Cristian, dic-2026): los textos de pantalla (botones, avisos, etiquetas) y los detalles técnicos los decide el CEO cuando la funcionalidad de esa pantalla ya está aprobada. Va a Cristian todo lo que cambie qué hace el sistema, el alcance, el modelo de datos, el stack o la visión.
7. **Avisos a Cristian:** solo cuando tiene que decidir o hacer algo, o cuando se mergea algo importante. Las novedades de rutina no se le informan.

**Al retomar en una sesión nueva:** leer primero `docs/estado.md`. Los IDs de sesión de la tabla pueden cambiar si el equipo se muda de cuenta.

## Más adelante
Diseño (UX/UI, con el sistema visual de finperz), Desarrollo por módulo, QA, Comunidad / Open Source.
