# Quilla (el método de trabajo)
- **Link:** https://github.com/adrianalonsodev/quilla — en especial `docs/metodo/guia.md`, `AGENTS.md` y `showcase/kit/` (último commit revisado: 30/11/2026)
- **Tipo:** repositorio (un CRM de ejemplo) + **método de trabajo con agentes de IA**
- **Licencia:** **MIT** (todo el repo). La tipografía que trae la guía en PDF (DM Sans) es **OFL**; no la usamos.
- **Analizado por:** Arquitecto / CTO — 30/11/2026

## Qué es
Quilla es un CRM de código abierto (presupuestos, pólizas, siniestros y chat, con una aseguradora de ejemplo) hecho por Adrián Alonso en noviembre de 2026 entre **una persona que decide y dos agentes de IA** (Claude y Codex) que se reparten implementación y revisión. **Lo que nos interesa no es el CRM, sino cómo lo construyeron**: el autor documentó el método completo, fase por fase, con sus errores, plantillas de prompts y un modelo de instrucciones para agentes (`AGENTS-plantilla.md`).

## Licencia: qué significa para nosotros
MIT: podemos copiar, adaptar y traducir textos y plantillas del método, conservando el aviso de copyright si copiamos partes literales. Compatible con nuestra AGPL-3.0. Igual, nuestra adaptación (`docs/metodo.md`) está escrita con nuestras palabras; citamos la fuente.

## Stack (para comparar)
Next.js 16 + TypeScript estricto + **SQLite**, en capas: `domain` (reglas puras) → `application` (casos de uso) → `database` (SQL con parámetros) → `web` (sesión y pantallas). Pruebas con Vitest y recorridos de navegador con Playwright. Es más chico que lo nuestro (sin Supabase ni multi-empresa), pero **la división en capas y las invariantes son trasladables tal cual** a Vercel + Supabase.

## Qué tomar
- **Roles con una regla de oro:** la persona decide; un agente implementa; **otro distinto revisa**; **nadie aprueba su propio trabajo**. Lo ejecutado se distingue de lo leído.
- **Criterios de aceptación como tareas de una persona**, escritos antes del código ("la pantalla existe" no sirve).
- **Bucle de trabajo:** definir → implementar → revisar → buscar el contraejemplo → comprobar → registrar.
- **Cierre de fase en cinco partes:** qué cambió, qué está comprobado, cómo se comprobó, qué queda fuera y cuál es la siguiente decisión.
- **Garantías antes que funciones**, con pruebas que **rompen la protección a propósito** para ver que la prueba se pone en rojo ("una prueba verde no demuestra nada si no puede fallar").
- **Prueba del agente nuevo:** un agente sin contexto recibe solo el README y tareas, y anota dónde se traba.
- **Separar instrucciones vigentes de historia**, para que un agente nuevo no obedezca decisiones viejas.
- **Construir por recorridos completos**: primero la base, después un recorrido de punta a punta, luego configuración, errores y, al final, la lectura externa.
- Lecciones concretas: pedir la revisión del núcleo antes de hacer pantallas; los permisos se controlan en el servidor; "una revisión solo prueba lo que miró"; si "más completo" y "más fácil de entender" chocan, gana lo fácil.

## Qué no tomar / riesgos
- Es un método para un proyecto de **una persona y dos agentes en 16 días**. Nosotros somos más roles: hay que evitar burocracia (no todo cambio necesita las cinco partes con el mismo detalle).
- Usa SQLite y no tiene multi-empresa ni contabilidad: las garantías hay que **traducirlas** a lo contable (asientos inmutables, períodos cerrados).
- El "agente nuevo" **no reemplaza a Cristian** probando con un mes real (con datos reales fuera del repo).

## Relevancia para la v1 de Raus: **alta (como método)**
No aporta funciones contables, pero define **cómo** vamos a construir la v1 para que sea confiable: criterios escritos como tareas de Cristian ("cierro la caja de un mes y el mayor cuadra con Fudo") y garantías probadas. Adaptación en [`../metodo.md`](../metodo.md).
