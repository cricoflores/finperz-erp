# FINPERZ ERP

ERP de código abierto, **AI first**, hecho por un contador argentino. Stack confirmado: **TypeScript + Next.js en Vercel + Supabase** (Postgres, Auth, seguridad por fila, Storage); ver `docs/arquitectura/propuesta-v1.md`.
Dueño y decisor final: **Cristian** (contador; dueño de la cafetería Raus y de FINPERZ).

## Primer cliente: Raus
La versión 1 se construye para **Raus** (cafetería en Córdoba). Meta de la v1: **cerrar un mes completo de Raus dentro del ERP, sin planillas**.
Hoy ese cierre se hace con planillas de Google y procesos manuales: ventas y gastos exportados de **Fudo** → libro diario (planilla MOVIMIENTOS) → controles contra Fudo/matriz; sueldos (devengado y conciliación por empleado); pasivos (tarjetas, préstamos en USD, servicios como EPEC).

## Equipo (cúpula) — ver docs/equipo.md
- **Cristian**: decide.
- **CPO / Director de Producto**: qué se construye y en qué orden.
- **Arquitecto / CTO**: cómo se construye.
- **Experto Funcional Contable**: la contabilidad e impuestos argentinos traducidos a requisitos.
- **CEO**: lleva el proyecto y es el único interlocutor de Cristian para el ERP; coordina al equipo.
- **Silvestre**: consejero personal de Cristian; no está en la línea de mando.

## Estado actual: FASE 1 — Construcción del núcleo
- El alcance de la v1 está aprobado (`docs/vision/v1.md`, D-006) y la arquitectura también (`docs/arquitectura/propuesta-v1.md`).
- **Programan los bots** de Cristian (Codex en Orca, OpenBot); el equipo Claude define, escribe las tareas como issues de GitHub y revisa (D-007). Las instrucciones para los bots están en `AGENTS.md`.
- La fase 1 son las fichas F1-01 a F1-08 de la propuesta de arquitectura.
- Las referencias nuevas se siguen analizando en `docs/referencias/` con la plantilla de `docs/referencias/README.md`.

## Reglas
- Escribir en español rioplatense, claro y directo.
- Toda decisión importante se propone y la aprueba Cristian antes de ejecutarse.
- Al analizar código ajeno, **revisar siempre la licencia** (FINPERZ ERP es AGPL-3.0: se puede usar código MIT, Apache o AGPL/GPL compatible, pero el núcleo lo escribimos nosotros, sin copiar Bigcapital ni ERPNext; ver `docs/decisiones.md`).
- Nada de datos reales de Raus ni de clientes en este repositorio (montos, CUIT, nombres de empleados). Usar ejemplos inventados.
- Trabajar en ramas y abrir pull request; no pushear directo a `main` salvo pedido de Cristian.
- **Método de trabajo:** seguir [`docs/metodo.md`](docs/metodo.md) (criterios como tareas de una persona, nadie aprueba su propio trabajo, garantías y cierre de fase en cinco partes).
