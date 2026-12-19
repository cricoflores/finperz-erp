# FINPERZ ERP

ERP de código abierto, **AI first**, hecho por un contador argentino. Stack confirmado: **TypeScript + Next.js en Vercel + Supabase** (Postgres, Auth, seguridad por fila, Storage); ver `docs/arquitectura/propuesta-v1.md`.
Dueño y decisor final: **Cristian** (contador; dueño de la cafetería Raus y de FINPERZ).

## Primer cliente: Raus
La versión 1 se construye para **Raus** (cafetería en Córdoba). Meta de la v1: **cerrar un mes completo de Raus dentro del ERP, sin planillas**.
Hoy ese cierre se hace con planillas de Google y procesos manuales: ventas y gastos exportados de **Fudo** → libro diario (planilla MOVIMIENTOS) → controles contra Fudo/matriz; sueldos (devengado y conciliación por empleado); pasivos (tarjetas, préstamos en USD, servicios como EPEC).

## Equipo (cúpula) — ver docs/equipo.md
- **Cristian**: decide.
- **CTO de OpenBot**: único interlocutor de Cristian para el ERP desde el 19/12/2026 (absorbió el rol de CEO); reparte, coordina y mergea.
- **Arquitecto · Gemini**: criterios técnicos, corte de fichas y revisión.
- **Experto Contable · Gemini**: criterios contables y revisión de lo que toca cuentas.
- **Seguridad · ChatGPT**: revisión de RLS, auth, permisos y base.
- **Revisores · bots de Gemini**: revisión de cada PR.
- **Programadores · DeepSeek (dos instancias o más)**: programan.
- **Silvestre**: consejero personal de Cristian; fuera de la línea de mando.

## Estado actual: FASE 2 (recorridos del cierre)
- R0, R1 y R1b mergeados; en curso la prueba R1.1 y las maquetas de R2. El detalle vivo está en `docs/estado.md`.
- **Programan los bots** de Cristian en OpenBot (DeepSeek); revisan Gemini, el Arquitecto, el Experto y Seguridad. Instrucciones para los bots en `AGENTS.md`; el circuito de una ficha, en `docs/metodo.md`.
- Las referencias nuevas se siguen analizando en `docs/referencias/` con la plantilla de `docs/referencias/README.md`.

## Reglas
- Escribir en español rioplatense, claro y directo.
- Toda decisión importante se propone y la aprueba Cristian antes de ejecutarse.
- Al analizar código ajeno, **revisar siempre la licencia** (FINPERZ ERP es AGPL-3.0: se puede usar código MIT, Apache o AGPL/GPL compatible, pero el núcleo lo escribimos nosotros, sin copiar Bigcapital ni ERPNext; ver `docs/decisiones.md`).
- Nada de datos reales de Raus ni de clientes en este repositorio (montos, CUIT, nombres de empleados). Usar ejemplos inventados.
- Trabajar en ramas y abrir pull request; no pushear directo a `main` salvo pedido de Cristian.
- **Método de trabajo:** seguir [`docs/metodo.md`](docs/metodo.md) (criterios como tareas de una persona, nadie aprueba su propio trabajo, garantías y cierre de fase en cinco partes).
