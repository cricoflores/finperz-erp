# Trabajar en FINPERZ ERP

FINPERZ ERP es un ERP de código abierto (AGPL-3.0), **AI first**, hecho por un contador argentino. La v1 tiene una sola meta: **cerrar un mes completo de un negocio (el primer cliente es una cafetería monotributista) dentro de FINPERZ, sin planillas.** No prometas más que eso y no lo presentes como una plataforma genérica.

Estas instrucciones son para los agentes que programan (Codex, OpenBot, Gemini u otros). Las personas pueden leerlas igual.

## Qué leer, en este orden
1. Este archivo.
2. **El issue que te asignaron.** Es tu única tarea. Si algo no está claro, preguntá en el issue; no lo inventes.
3. [`docs/metodo.md`](docs/metodo.md): cómo se trabaja y las garantías G1 a G8.
4. [`docs/arquitectura/propuesta-v1.md`](docs/arquitectura/propuesta-v1.md): stack, modelo de datos y cómo se implementa cada garantía.
5. Los archivos que cite el issue.

Lo demás de `docs/` (referencias, revisiones, visión) es **contexto o historia, no instrucciones**. Si algo de ahí choca con este archivo o con el issue, mandan este archivo y el issue.

## Quién hace qué
- **Cristian** decide. Nada sale a producción, se publica ni se cobra sin su instrucción.
- **El equipo de coordinación y revisión** (CTO de OpenBot, Arquitecto, Experto Contable, Seguridad y revisores de Gemini) define, escribe los issues y revisa; el CTO de OpenBot coordina y mergea.
- **Los bots** implementan (los programadores son DeepSeek). Otro bot puede hacer la revisión cruzada.
- **Nadie aprueba ni mergea su propio trabajo.** Mergea el CTO de OpenBot.

## Stack
TypeScript estricto · Next.js en Vercel · Supabase (Postgres, Auth, seguridad por fila, Storage) · postgres.js + Kysely · migraciones SQL con la CLI de Supabase · Zod · SDK oficial de MCP · Vitest y Playwright · pnpm · GitHub Actions.

## Estructura del repo
```text
apps/web/               Pantallas, API REST (/api/v1) y MCP (/api/mcp). SIN reglas contables.
packages/motor/         Reglas y casos de uso (comandos y consultas). No sabe de pantallas.
packages/importadores/  Un módulo por formato. Funciones puras: archivo → propuestas.
packages/db/            Acceso a la base, tipos generados, transacciones.
packages/ui/            Componentes con los tokens de finperz.
supabase/migrations/    Cambios de tablas, permisos, triggers y funciones, en SQL.
supabase/seed/          Datos inventados ("Café Ejemplo" y "Otro Negocio de Prueba").
tests/garantias/        Pruebas G1 a G8, cada una con su control negativo.
fixtures/               Archivos de ejemplo inventados.
```
**Dependencias permitidas:** `apps/web` → `packages/motor` → `packages/db`. `packages/importadores` no depende del resto. La app, la API y el MCP **solo llaman al motor**; nunca tocan la base directamente. Hay una prueba que lo verifica.

## Garantías que nunca se rompen
| # | Regla |
|---|---|
| G1 | Un asiento registrado no se edita ni se borra. Se corrige con una **reversa**. |
| G2 | Un mes cerrado no acepta cambios. **Solo una persona** con permiso `aprobar_cierre` cierra un mes; la IA nunca. |
| G3 | Cada operación corre en **una transacción**: se hace entera o no se hace. Debe = haber, verificado al final. **Nunca llamadas de red dentro de una transacción.** |
| G4 | Repetir un pedido o un archivo no duplica nada. Todo lo que modifica por API o MCP lleva **clave de idempotencia**. |
| G5 | Permisos en el servidor: **seguridad por fila en todas las tablas**, y el motor se conecta **como el usuario**. La llave maestra de Supabase no se usa en el motor. |
| G6 | Importes en **centavos enteros** (`bigint`), con su moneda. Nada de `float`, `parseFloat` ni `Number` sobre importes. Redondeos explícitos. |
| G7 | App, API y MCP pasan por **el mismo motor**, con las mismas reglas y los mismos rechazos. |
| G8 | Código primero: los importadores son deterministas. La IA solo **propone**. Confirma una persona, salvo dos excepciones: (1) el dueño prende la llave del libro y la propuesta sale de una regla ya aprobada; (2) el dueño, con segundo factor, le da a un agente permiso explícito para una tarea (en R1, solo el resumen diario de ventas de Fudo) y todos los controles del día cuadran al centavo; si no, queda en la bandeja. Lo confirmado por un agente queda registrado en nombre de la persona y se puede revertir (D-009). El cierre del mes lo aprueba siempre una persona. |

Cada garantía que toques necesita una prueba que **intente romperla** y un **control negativo**: dentro de la prueba se saca la protección y la prueba tiene que ponerse en rojo. Una prueba verde que no puede fallar no demuestra nada.

## Comandos

Seguí los requisitos del [README](README.md) desde la raíz del clon.

```sh
pnpm install --frozen-lockfile
pnpm db:start            # Postgres local de prueba (Supabase CLI)
pnpm test                # lógica e integración
pnpm test:garantias      # prueba de dependencias; G1 a G8 se suman en las fichas siguientes
pnpm typecheck && pnpm lint && pnpm build
pnpm db:stop             # apagá el Postgres de prueba cuando termines
```

Las fechas de negocio se calculan en hora argentina. Los instantes se guardan como `timestamptz`.

## Cómo entregás
1. Rama desde `main`: `f1/NN-nombre-corto` (NN = número de la ficha).
2. Antes de programar, copiá los **criterios de aceptación** del issue al PR; si falta alguno para que la tarea sea comprobable, decilo.
3. Cambio chico y enfocado en el issue. No amplíes el alcance.
4. PR contra `main` que diga `Closes #NN`, con la **CI en verde**.
   - **Minutos de CI (desde 2026-12-11):** antes de cada push corré en local todo lo que toca tu cambio (`pnpm typecheck && pnpm lint && pnpm test`, y `pnpm test:acceso` si tocás pantallas o acceso). No uses el CI de GitHub para depurar.
   - Juntá los arreglos de una vuelta de revisión en **un solo push**. Mientras el PR está en borrador no corre nada.
   - En cada push a un PR que ya salió de borrador el CI corre la parte rápida (tipos, lint y núcleo). La verificación completa (copias, compilación, Playwright y controles negativos) corre recién cuando el PR tiene la etiqueta `listo-para-merge`; la pone el CTO de OpenBot al sacar el PR de borrador cuando los revisores aprobaron, y es el check con el que mergea.
5. Al final del PR, el **cierre en cinco partes**:
   1. Qué cambió.
   2. Qué está comprobado, y con qué datos inventados.
   3. Cómo se comprobó: qué **ejecutaste** y qué solo **leíste**.
   4. Qué queda afuera o sin comprobar.
   5. Cuál es la siguiente decisión.
6. Si agregás una dependencia, poné su **licencia** en el PR. Permitidas sin consulta: MIT, Apache-2.0, BSD, ISC. Otra licencia: la revisa el Arquitecto.

## Límites
- **Nunca datos reales**: ni montos, ni CUIT, ni nombres de personas o empleados. Usá "Café Ejemplo" y datos inventados.
- **Nunca accedas al proyecto piloto** de Supabase ni pidas sus credenciales. Trabajás solo con la base local o la de pruebas.
- No despliegues, no publiques, no cobres y no contactes a nadie.
- No subas secretos, bases de datos, archivos `.env` ni respuestas crudas de modelos.
- No modifiques una migración ya mergeada: se agrega una nueva.
- No copies código de Bigcapital ni de ERPNext (decisión D-002), aunque su licencia lo permita. Otro código ajeno, solo con licencia compatible y con su aviso de autoría.
- Las pantallas siguen el manual de marca de finperz (`.claude/skills/finperz-ui/SKILL.md`). Antes de cambiar una pantalla, Cristian aprueba qué se toca. Excepción (2026-12-09): si Cristian ya aprobó qué hace la pantalla, los textos (botones, avisos, etiquetas) los decide el CTO de OpenBot.
- Escribí en **español rioplatense** en documentación, mensajes de commit, issues y PRs. Los nombres de tablas y funciones van en español (`asientos`, `renglones`, `revertir_asiento`).
