# Propuesta de arquitectura para la v1
- **Autor:** Arquitecto / CTO — 30/11/2026
- **Estado:** **aprobada por Cristian el 30/11/2026, con ajustes** (sección 6). Es la base de la fase 1, "construcción del núcleo".
- **Se apoya en:** [v1](../vision/v1.md) (D-006), [método](../metodo.md) (garantías G1 a G8), [las 5 patas](../vision/las-5-patas.md), [mapa contable](../funcional/mapa-modulos.md) y las decisiones D-002 (AGPL), D-004 (planes gratis), D-005 (diseño) y D-007 (programan los bots).
- **Ejemplos:** todos inventados ("Café Ejemplo").

## Resumen en cinco líneas
1. Una sola aplicación web en **TypeScript**, hecha con **Next.js** y alojada en **Vercel**. La base de datos es el **Postgres de Supabase**, con su login, su seguridad por fila y su almacenamiento de archivos.
2. Las reglas contables viven en un **motor** independiente de las pantallas. La app, la API y el **MCP** (asistentes de IA) son tres puertas al mismo motor.
3. Las garantías más importantes (asiento inmutable, mes cerrado, partida doble, permisos) se defienden **dos veces**: en el motor y en la propia base de datos, para que ni un error de programación las rompa.
4. Todo lo que entra (Fudo, bancos, tarjetas, IA) llega como **propuesta** a una bandeja; solo una persona la convierte en asiento.
5. Copias de seguridad diarias, cifradas, fuera de Supabase, y **una restauración de prueba cada semana** que verifica que los saldos dan igual.

---

## 1. Stack concreto

| Pieza | Elección | Para qué | Licencia |
|---|---|---|---|
| Lenguaje | **TypeScript** en modo estricto | Un solo lenguaje para pantallas, motor, API, MCP e importadores. Es el que mejor manejan los bots. | Apache-2.0 |
| Aplicación web | **Next.js** (versión estable vigente al arrancar, fijada) + React | Pantallas, acciones del servidor, API REST y servidor MCP en un solo despliegue en Vercel. | MIT |
| Alojamiento | **Vercel**, plan gratis (Hobby) durante el piloto | Despliegue automático por cada PR (cada PR tiene su URL de prueba). | — |
| Base de datos | **Supabase Postgres** | Postgres "de verdad": transacciones, restricciones, triggers, seguridad por fila (RLS). | — |
| Login | **Supabase Auth** (correo + contraseña o enlace, con **segundo factor**) | Usuarios; el token del usuario viaja hasta la base y la seguridad por fila lo usa. | — |
| Archivos | **Supabase Storage**, privado | Los archivos que se importan (Fudo, extractos, resúmenes), guardados tal cual llegaron. | — |
| Acceso a la base | **postgres.js** + **Kysely** (consultas con tipos) | Transacciones reales desde el motor, conectando **como el usuario** para que la seguridad por fila aplique siempre. | Unlicense / MIT |
| Cambios de estructura | **Migraciones SQL** con la CLI de Supabase, versionadas en el repo | Cada cambio de tablas, permisos y triggers queda escrito y se puede repetir. | MIT |
| Validación de datos | **Zod** | Revisar lo que entra por la app, la API y el MCP con las mismas reglas. | MIT |
| MCP | **SDK oficial de MCP para TypeScript**, publicado en `/api/mcp` | El "enchufe" para Claude, ChatGPT u otros asistentes. | MIT |
| IA interna (solo respaldo) | **AI SDK** con proveedor configurable | Para formatos nuevos o renglones que el importador no entiende (G8). | Apache-2.0 |
| Lectura de archivos | **papaparse** (CSV), **exceljs** (Excel), **unpdf** (PDF) | Importadores "código primero". | MIT / MIT / MIT |
| Pruebas | **Vitest** (lógica y base de datos) + **Playwright** (recorridos en el navegador) | Pruebas de cada garantía con su control negativo. | MIT / Apache-2.0 |
| Integración continua | **GitHub Actions** | En cada PR: tipos, lint, pruebas contra un Postgres de prueba y compilación. | — |
| Pantallas | Componentes propios con los **tokens de finperz** (D-005) | Manda el manual de marca. | — |

Todas las licencias son compatibles con nuestra AGPL-3.0 (D-002). Regla para los bots: **no se agrega una dependencia sin decir su licencia en el PR**; si no es MIT, Apache, BSD, ISC o similar, la revisa el Arquitecto.

### Planes gratis (D-004): qué implica
- **Supabase gratis:** 500 MB de base, 1 GB de archivos, **se pausa tras una semana sin uso** y **no hace copias automáticas**. Para un negocio alcanza de sobra. La copia diaria (sección 3, D-004) además "despierta" la base todos los días.
- **Vercel gratis:** solo uso no comercial (el piloto sin cobrar entra), funciones de duración corta (del orden de un minuto) y tareas programadas una vez por día. Por eso las importaciones grandes se procesan por partes y la cotización se trae una vez por día.
- *Los límites exactos se confirman al crear las cuentas y se anotan en cada fase (método §5 bis).*
- **Datos reales solo en el proyecto del piloto.** Hay dos proyectos de Supabase: **piloto** (datos reales de Raus) y **pruebas** (solo datos inventados). Los bots nunca tienen acceso al piloto.

---

## 2. Modelo de datos del núcleo para la v1

### El dibujo
```mermaid
flowchart TB
  subgraph Quién
    U[Usuario] -->|membresía con rol| S[Sujeto<br/>persona o sociedad, CUIT]
    S --> CF[Condición fiscal<br/>con vigencia]
    S --> L1[Libro Negocio]
    S --> L2[Libro Personal]
  end
  subgraph "Dentro de cada libro"
    L1 --> PC[Plan de cuentas]
    L1 --> PE[Períodos<br/>abierto / listo / cerrado]
    L1 --> IN[Instrumentos<br/>caja, banco, billetera, tarjeta, préstamo]
    L1 --> A[Asientos] --> R[Renglones<br/>debe/haber en centavos]
    R --> PC
  end
  subgraph Entrada
    IM[Importación<br/>archivo + huella] --> P[Propuestas<br/>bandeja de revisión]
    IA[IA por MCP o interna] --> P
    RG[Reglas aprendidas] --> P
    P -->|una persona confirma| A
  end
  CO[Cotizaciones<br/>con fuente y fecha] --> R
  TN[Tablas normativas<br/>con vigencia] --> CT[Controles del cierre]
  A --> CT
  AU[(Auditoría<br/>persona / IA / proceso)]
```

### Las tablas, en criollo
| Tabla | Qué guarda | Detalles que importan |
|---|---|---|
| **sujetos** | Cada persona humana o sociedad, con su CUIT/CUIL. | Raus es **un** sujeto (la persona). Una futura SAS sería **otro** sujeto. |
| **condiciones_fiscales** | Monotributo (categoría), responsable inscripto, etc. | Con **fecha desde/hasta**: se sabe qué condición tenía en cada mes. |
| **libros** | Los libros de cada sujeto: "Negocio" y "Personal". | En la v1 se usa solo el de Negocio. Cada libro tiene su moneda base (ARS) y su fecha de arranque. |
| **usuarios** y **membresias** | Quién entra y qué puede hacer en cada sujeto: **dueño**, **contador vinculado** o **solo lectura**. | Los permisos van **por sujeto** (y se pueden limitar a un libro). Base para la pata Estudios. Ver "Contador vinculado" abajo. |
| **configuracion_libro** | Ajustes de cada libro; entre ellos, la **llave de confirmación de la IA**. | Valores: **"modo aprobación"** (por defecto: la IA prepara y una persona confirma) o **"confirmación automática por reglas aprobadas"**. Solo la cambia el dueño, y el cambio queda en auditoría. |
| **terceros** | Proveedores, empleados, titulares de tarjetas, bancos. | Por sujeto en la v1. |
| **cuentas** | El plan de cuentas de cada libro, armado desde un modelo base. | Árbol (rubro → cuenta imputable), tipo (activo, pasivo, patrimonio, resultado), moneda. Una cuenta con movimientos no se borra: se desactiva. |
| **instrumentos** | Caja, cada banco, billetera, tarjeta (con titular) y préstamo (con su fuente de cotización). | Cada uno apunta a su cuenta contable. Es lo que el usuario ve; el contador ve la cuenta. |
| **monedas** y **cotizaciones** | ARS, USD y los valores de cada día. | Cada cotización tiene **tipo** (BNA vendedor, oficial BCRA, MEP), **fuente**, **fecha** y si fue **manual**. No se pisan: si se corrige, queda la nueva y se ve la anterior. |
| **periodos** | Cada mes de cada libro: **abierto**, **listo para cerrar** o **cerrado**. | Al cerrar se guarda quién lo pidió (persona o IA) y **quién lo aprobó (siempre una persona)**. |
| **asientos** | La cabecera: libro, número correlativo, fecha, tipo (apertura, automático, manual, reversa), motivo y **de dónde salió** (importación, propuesta, operación). | **No se editan ni se borran** (G1). Una reversa apunta al asiento que anula, y un asiento se puede revertir una sola vez. |
| **renglones** | El debe y el haber de cada asiento, por cuenta. | Importe en **centavos enteros** (G6). Si es en dólares: importe original en centavos de USD + la cotización usada + el equivalente en pesos. Puede llevar tercero e instrumento. |
| **propuestas** | La **bandeja de revisión**: asientos sugeridos que todavía no son contables. | Quién propuso (importador, regla, IA, persona), explicación, estado (**pendiente / confirmada / corregida / rechazada**) y quién la resolvió. |
| **reglas** | Lo que Cristian "enseña" en la bandeja (si el detalle dice X, va a la cuenta Y). | Con autor y fecha; se pueden desactivar. |
| **importaciones** | Cada archivo importado: tipo de formato, **huella digital del archivo** y estado. | El mismo archivo dos veces en el mismo libro se detecta por la huella (G4). El archivo original queda guardado en Storage. |
| **claves_idempotencia** | Cada pedido de la API o el MCP que modifica algo, con su clave. | Si el pedido se repite, devuelve el mismo resultado; si llega la misma clave con otros datos, da conflicto (G4). |
| **controles** y **resultados_control** | Los controles del cierre ("el mayor de Caja contra Fudo") y su resultado por mes: ✅ / ⚠️ / ⏳. | La diferencia en centavos, de dónde viene y, si se acepta, el motivo y quién la aceptó. |
| **tablas_normativas** | Topes y parámetros del monotributo, y otros valores de la norma. | Con **vigencia**: cada mes usa el valor vigente en ese mes. Las carga y valida el Experto. |
| **auditoria** | Quién hizo qué, cuándo y por qué puerta. | **Actor** (persona, IA o proceso), **en nombre de quién** (la IA siempre actúa en nombre de un usuario), **canal** (app, API, MCP, tarea programada) y qué cambió. Solo se agrega; nunca se modifica. |

### Contador vinculado (definición de Cristian, 30/11)
- El **dueño invita a su contador** por correo. El contador entra con **usuario propio y segundo factor obligatorio**; nunca usa el usuario del dueño.
- El dueño elige qué puede hacer el contador, con tres permisos que se suman:
  1. **Ver** (siempre incluido): saldos, mayores, tablero de cierre.
  2. **Confirmar propuestas** de la bandeja (y cargar asientos manuales y reversas).
  3. **Aprobar el cierre del mes.**
- El cierre lo pueden aprobar **el dueño o el contador habilitado** para eso. Siempre queda quién aprobó.
- El dueño puede cambiar o sacar los permisos en cualquier momento; el cambio vale **en el momento** y queda en auditoría.
- En la base: cada membresía tiene un **rol** (dueño, contador, lectura) y una lista de **permisos** (`ver`, `confirmar_propuestas`, `aprobar_cierre`). El dueño los tiene todos. Así se arma después la pata Estudios sin cambiar el modelo.

Lo propio de cada pata de la v1 (cuotas de tarjetas, cronograma de préstamos, conteos de stock, planillas de sueldos, servicios recurrentes) va en tablas de esa pata que **siempre generan sus asientos a través del núcleo**. Se definen en la fase 2, con el Experto.

### Preparado para lo que viene
- **Paso a SAS (criterio 23):** la SAS es otro sujeto con su libro. Se copia el plan de cuentas, los terceros y las reglas; el libro de la persona se cierra y queda para consulta.
- **Estudios contables:** un estudio es un sujeto más, con membresías de "contador" en los sujetos de sus clientes. No hace falta cambiar el modelo.
- **Libro personal y operaciones espejo:** el modelo ya separa libros; el espejo (un retiro que genera dos asientos vinculados) se agrega cuando se prenda la pata Personales.

---

## 3. Cómo se implementan las garantías

Regla general: **cada garantía se defiende en el motor** (para dar un mensaje claro) **y en la base de datos** (para que nada la saltee). Cada una tiene una prueba que intenta romperla y un **control negativo**: la prueba saca la protección a propósito y verifica que la prueba se ponga en rojo.

| # | Garantía | Cómo se implementa | Cómo se prueba |
|---|---|---|---|
| **G1** | Asiento registrado inmutable; se corrige con reversa | La base **no permite** `UPDATE` ni `DELETE` en asientos y renglones (permisos + trigger que rechaza). Corregir = función `revertir_asiento`, que crea el asiento espejo y lo vincula; un asiento se revierte una sola vez. | Intentar editar y borrar desde el motor y directo en SQL → rechazo y base sin cambios. Control negativo: deshabilitar el trigger dentro de la prueba → la prueba tiene que fallar. |
| **G2** | Período bloqueado | Trigger al insertar asientos: si la fecha cae en un mes **cerrado**, rechaza. Cerrar un mes es una función que exige: todos los controles en ✅ o aceptados con motivo, **y la aprobación de una persona con el permiso `aprobar_cierre`** (el dueño o el contador habilitado). La IA puede dejarlo "listo para cerrar", nunca cerrarlo, **aunque la llave de confirmación automática esté prendida**. La aprobación se hace en la app o con un enlace que la IA entrega y la persona abre en la app (D-D). | Cargar en un mes cerrado por app, API y MCP → los tres rechazan. La IA intenta aprobar el cierre → rechazo. Un contador sin `aprobar_cierre` intenta cerrar → rechazo. |
| **G3** | Operaciones atómicas | Cada comando del motor corre en **una sola transacción**. La partida doble se verifica **al final de la transacción** (si debe ≠ haber, se deshace todo). Primero se lee y valida el archivo; recién después se abre la transacción. **Nunca hay llamadas a internet dentro de una transacción.** | Forzar un error en el renglón 500 de una importación de 1.000 → no queda ningún renglón. Asiento descuadrado por $0,01 → rechazado. |
| **G4** | Idempotencia | Importaciones: única por (libro, formato, huella del archivo). API y MCP: **clave de idempotencia** obligatoria en todo lo que modifica, guardada con la huella del pedido. | Importar dos veces el mismo archivo → mismo resultado, ningún asiento extra. Misma clave con otro monto → conflicto. |
| **G5** | Permisos en el servidor | **Seguridad por fila (RLS) en todas las tablas**, según la membresía del usuario en el sujeto. El motor se conecta **como el usuario**, nunca con la llave maestra; la llave maestra queda solo para migraciones y copias de seguridad. Los permisos (`ver`, `confirmar_propuestas`, `aprobar_cierre`) se revisan en la base y en el motor. | Usuario de "Otro Negocio de Prueba" pide datos de Café Ejemplo por app, API, MCP y SQL directo → nada. Un contador con solo `ver` intenta confirmar una propuesta o cerrar un mes → rechazo. El dueño le saca un permiso al contador → deja de poder usarlo en el momento. Control negativo: desactivar RLS en una tabla dentro de la prueba → tiene que fallar. |
| **G6** | Importes en centavos enteros | Columnas de importes como **enteros grandes** (`bigint`), con restricciones (no negativos en debe/haber, uno de los dos en cero). En el motor, un tipo **Dinero** que no acepta decimales; las conversiones de moneda usan aritmética entera con **redondeo explícito y documentado**. Las cotizaciones se guardan como enteros escalados (millonésimas). Lint que prohíbe `parseFloat` y `Number` sobre importes en el motor. | Sumas y conversiones de prueba cuadran al centavo; USD 1.000 × cotización inventada = exactamente el monto esperado en pesos. |
| **G7** | Un solo motor: app, API y MCP | Un paquete `motor` con **comandos** (registrar, revertir, importar, confirmar propuesta, cerrar mes…) y **consultas**. La app, la API REST y el servidor MCP son adaptadores finos que **solo** llaman al motor; no tocan la base directamente. Una prueba de arquitectura falla si un adaptador importa el acceso a datos. | **Matriz de pruebas:** cada operación prohibida se intenta por las tres puertas y las tres tienen que rechazar igual, con el mismo mensaje. |
| **G8** | Código primero, IA como respaldo | Los importadores son **funciones puras**: archivo → lista de propuestas, sin base ni internet. La IA solo puede **crear propuestas** (nunca asientos directos). Quién confirma: en **"modo aprobación"** (por defecto) una persona con `confirmar_propuestas`, de a una o en lote. Con la **llave del libro prendida** (D-F), la IA puede confirmar **solo** propuestas que salen de una **regla ya aprobada por una persona**. Con un **permiso por agente y por tarea** (D-009; vale solo para ese sujeto, libro, agente y tarea; en R1 lo otorga y revoca solo el dueño con segundo factor, no vence y es independiente de la llave), un agente confirma el **resumen diario de ventas de Fudo** solo si cuadran todos los controles del día (la misma función que usa el cierre); si no, queda en la bandeja. Lo demás sigue esperando. Todo queda en auditoría: quién propuso, quién, qué regla o qué agente confirmó, con qué permiso, en nombre de quién y quién prendió la llave o dio el permiso (D6, criterio 22). | El mismo archivo procesado dos veces da exactamente las mismas propuestas. Una propuesta sin confirmar no aparece en ningún mayor. Con la llave apagada y sin permiso de agente para la tarea, la IA intenta confirmar → rechazo. Con la llave prendida, la IA intenta confirmar una propuesta que no sale de una regla aprobada → rechazo. Un agente sin permiso vigente para la tarea intenta confirmar el resumen → rechazo. Con permiso, pero con un control del día que no cuadra → nada se asienta. |

### Copias de seguridad probadas (D-004)
- **Todos los días:** una tarea de GitHub Actions hace una copia completa de la base del piloto (`pg_dump`) y de los archivos, **la cifra** y la guarda fuera de Supabase (en Cloudflare R2 o Backblaze B2 mientras estemos en el plan gratis: decisión D-E). Se guardan 30 diarias y 12 mensuales.
- **Todas las semanas:** otra tarea **restaura la última copia** en una base vacía y desechable, corre los controles y compara los saldos de todas las cuentas contra los de la base real. Si algo no coincide, avisa. Una copia que nunca se restauró no cuenta.
- Las tareas usan una llave que **solo tiene Cristian** (guardada como secreto de GitHub); los bots no la ven.

---

## 4. Estructura del repo y cómo trabajan los bots (D-007)

### Estructura
```text
apps/web/                 Next.js: pantallas, API REST (/api/v1) y MCP (/api/mcp). Sin reglas contables.
packages/motor/           Reglas y casos de uso: comandos y consultas. No sabe de pantallas.
packages/importadores/    Un módulo por formato (fudo, cada banco, cada tarjeta). Funciones puras.
packages/db/              Acceso a la base, tipos generados y helpers de transacción.
packages/ui/              Componentes con los tokens de finperz (D-005).
supabase/migrations/      Cada cambio de tablas, permisos, triggers y funciones, en SQL.
supabase/seed/            Datos inventados de "Café Ejemplo" y "Otro Negocio de Prueba".
tests/garantias/          Pruebas G1 a G8, cada una con su control negativo.
fixtures/                 Archivos de ejemplo inventados (Fudo, extractos, resúmenes).
docs/                     Lo que ya existe.
AGENTS.md                 Instrucciones para los bots.
```
Dependencias permitidas: `apps/web` → `motor` → `db`. `importadores` no depende de nada del resto. Una prueba de arquitectura lo verifica.

### Cómo trabaja un bot
1. **Qué lee, en este orden:** `AGENTS.md` → el **issue** asignado → `docs/metodo.md` → los archivos que el issue cita. Nada más: el resto del historial es contexto viejo.
2. **`AGENTS.md`** (lo leen Codex y los bots de OpenBot; para Gemini se configura que lea el mismo archivo) tiene: qué es FINPERZ en una línea, la estructura del repo, las garantías G1 a G8, los comandos (`pnpm test`, `pnpm test:garantias`, `pnpm build`), las reglas de dependencias y licencias, y los límites: **sin datos reales, sin acceso al proyecto piloto, sin desplegar, sin tocar migraciones ya aplicadas**.
3. **Cómo entrega:** una rama por issue (`f1/NN-nombre`), un PR que dice `Closes #NN`, la CI en verde y, al final del PR, el **cierre en cinco partes** del método, separando lo que ejecutó de lo que solo leyó.
4. **Quién revisa:** el Arquitecto revisa todo lo que toca el núcleo y las garantías; otro bot hace la **revisión cruzada** con la plantilla del método. Nadie aprueba ni mergea su propio PR; mergea el CEO.
5. **Gestión:** issues + un tablero de GitHub Projects con columnas *Listo para tomar / En curso / En revisión / Hecho* (D-007).

---

## 5. Fichas propuestas para la fase 1: "núcleo"
**Las crea el CEO como issues** después de mergear esta propuesta; el texto de cada issue es el de su ficha. Van en orden: cada una se apoya en la anterior. Implementa un bot; revisa el Arquitecto más otro bot.

### F1-01 · Esqueleto del repo, CI y AGENTS.md
```text
Objetivo: un agente nuevo clona el repo, sigue el README y corre las pruebas en verde.
Quién: un desarrollador o agente que llega sin contexto.
Datos de entrada: repo vacío salvo docs/.
Criterios de aceptación:
- Con README y AGENTS.md alcanza para instalar, levantar un Postgres local y correr `pnpm test` en verde.
- Cada PR corre en GitHub Actions: tipos estrictos, lint, pruebas contra Postgres de prueba y compilación.
- Existe una prueba de ejemplo por cada carpeta y la prueba de arquitectura de dependencias.
Contraejemplos: un paquete que importa la base desde apps/web → la CI falla.
Garantías: base para todas (todavía no se prueba ninguna).
Fuera de alcance: tablas contables, pantallas, despliegue.
Implementa: bot — Revisa: Arquitecto + otro bot.
```

### F1-02 · Sujetos, libros, usuarios y permisos
```text
Objetivo: Cristian crea "Café Ejemplo" (persona monotributista, libros Negocio y Personal), invita a su contador y solo ellos lo ven.
Quién: Cristian como dueño; un contador vinculado; un usuario de otro negocio.
Datos de entrada: dos sujetos inventados con usuarios distintos.
Criterios de aceptación:
- El dueño invita a su contador por correo; el contador entra con usuario propio y segundo factor, y ve Café Ejemplo; un tercero no.
- El dueño le da al contador solo "ver" y el contador no puede confirmar propuestas ni cerrar; le suma "confirmar propuestas" y "aprobar cierre" y puede, en el momento.
- El dueño le saca los permisos al contador y deja de ver Café Ejemplo en el momento; el cambio queda en auditoría.
- La condición fiscal tiene vigencia: se consulta "qué era en marzo".
- Toda acción queda en auditoría con actor y canal.
Contraejemplos: el usuario de "Otro Negocio de Prueba" consulta Café Ejemplo por SQL directo, API y armando el identificador a mano → nada.
Garantías: G5 (con control negativo: sacar RLS en la prueba la pone roja).
Fuera de alcance: pantallas finales, pata Estudios.
Implementa: bot — Revisa: Arquitecto + otro bot.
```

### F1-03 · Dinero, monedas, cotizaciones y plan de cuentas
```text
Objetivo: Cristian arma el plan de cuentas de Café Ejemplo desde el modelo "gastronomía" y ve la cotización BNA vendedor del día con su fuente.
Quién: Cristian como contador.
Datos de entrada: modelo de plan de cuentas inventado; cotizaciones inventadas.
Criterios de aceptación:
- USD 1.000 × cotización inventada da exactamente el monto en pesos esperado, al centavo, con la regla de redondeo documentada.
- Si la API de cotizaciones no responde, se avisa y se puede cargar a mano, marcada como manual.
- Una cuenta con movimientos no se puede borrar; sí desactivar.
Contraejemplos: importes con decimales flotantes → el tipo Dinero no compila o rechaza.
Garantías: G6.
Fuera de alcance: préstamos y diferencia de cambio (fase 2).
Implementa: bot — Revisa: Arquitecto + Experto (plan de cuentas) + otro bot.
```

### F1-04 · Asientos, reversas y auditoría persona/IA
```text
Objetivo: Cristian carga el balance de apertura de Café Ejemplo y cuadra; para corregir un asiento, lo revierte.
Quién: Cristian como contador.
Datos de entrada: saldos iniciales inventados.
Criterios de aceptación:
- El balance de apertura cuadra (debe = haber) y numera correlativo por libro.
- Un asiento descuadrado por $0,01 no se registra.
- Editar o borrar un asiento confirmado no se puede: se ofrece la reversa; un asiento se revierte una sola vez.
- Cada asiento muestra quién lo hizo, por qué canal y, si vino de la IA, quién lo aprobó.
Contraejemplos: UPDATE/DELETE directo en SQL → rechazo; error a mitad de un asiento de 20 renglones → nada registrado.
Garantías: G1, G3, G6 (con controles negativos).
Fuera de alcance: plantillas de asiento por pata.
Implementa: bot — Revisa: Arquitecto + otro bot.
```

### F1-05 · Períodos, bloqueo y aprobación del cierre
```text
Objetivo: Cristian cierra octubre de Café Ejemplo y nadie puede tocar octubre; corrige con una reversa en noviembre.
Quién: el dueño; un contador con y sin permiso de aprobar el cierre; un usuario de solo lectura; la IA en nombre del dueño.
Datos de entrada: dos meses inventados con asientos.
Criterios de aceptación:
- Con un control en ⚠️ no se puede cerrar salvo aceptando la diferencia con motivo.
- La IA puede dejar el mes "listo para cerrar", pero el cierre lo aprueba una persona y queda su nombre, aunque la llave de confirmación automática esté prendida.
- Pueden aprobar el dueño y el contador habilitado; el contador sin ese permiso y el usuario de solo lectura ven los resultados, pero no pueden cerrar.
- La IA entrega un enlace de aprobación; al abrirlo, la persona aprueba en la app (logueada y con segundo factor).
Contraejemplos: cargar con fecha de octubre cerrado por app, API y MCP → rechazo en las tres.
Garantías: G2, G5.
Fuera de alcance: controles específicos de cada área (fase 2); se usa un control de ejemplo.
Implementa: bot — Revisa: Arquitecto + otro bot.
```

### F1-06 · Importación idempotente y bandeja de revisión
```text
Objetivo: Cristian importa un archivo CSV de prueba, revisa las propuestas en la bandeja, corrige una y enseña una regla; al confirmar, se generan los asientos.
Quién: Cristian como contador.
Datos de entrada: un formato CSV genérico inventado (Fudo llega en la fase 2).
Criterios de aceptación:
- Importar dos veces el mismo archivo no duplica nada y avisa.
- Un archivo cortado por la mitad no deja ninguna propuesta ni asiento.
- La regla enseñada clasifica bien el mismo concepto en la importación siguiente.
- Una propuesta sin confirmar no aparece en ningún mayor.
- La llave del libro arranca en "modo aprobación": se confirma de a una o en lote, por una persona con permiso.
- Con la llave prendida por el dueño, la IA confirma sola lo que sale de una regla aprobada; lo demás sigue en la bandeja.
- Aparte de la llave, el dueño puede darle a un agente permiso para confirmar el resumen diario de ventas (D-009, ficha G #91). Revocarlo no desconecta a la IA.
Contraejemplos: con la llave apagada y sin permiso de agente (D-009), la IA intenta confirmar → rechazo; con la llave prendida, la IA intenta confirmar una propuesta sin regla aprobada → rechazo; un contador sin permiso intenta prender la llave → rechazo.
Garantías: G3, G4, G5, G8.
Fuera de alcance: formatos reales (Fudo, bancos, tarjetas): fase 2.
Implementa: bot — Revisa: Arquitecto + otro bot.
```

### F1-07 · Un motor, tres puertas: API REST y MCP
```text
Objetivo: Cristian le pregunta a su asistente de IA por MCP el saldo de Caja y "qué falta para cerrar" y recibe lo mismo que ve en la app.
Quién: Cristian desde un asistente de IA y desde la app.
Datos de entrada: Café Ejemplo con un mes inventado.
Criterios de aceptación:
- Las consultas de saldo y de pendientes dan lo mismo por app, API y MCP.
- Todo lo que modifica exige clave de idempotencia; repetirla devuelve lo mismo; con otros datos, conflicto.
- Lo hecho por MCP queda en auditoría como "IA en nombre de Cristian, canal MCP".
Contraejemplos: matriz G7: cada operación prohibida de F1-02 a F1-06 intentada por las tres puertas → mismo rechazo.
Garantías: G4, G5, G7.
Fuera de alcance: ejecutar el cierre completo por MCP (cuando existan los pasos de la fase 2).
Implementa: bot — Revisa: Arquitecto + otro bot.
```

### F1-08 · Copias de seguridad probadas (D-004)
```text
Objetivo: Cristian restaura la copia de ayer en una base vacía y los saldos de Café Ejemplo dan igual.
Quién: Cristian como responsable del piloto.
Datos de entrada: base de pruebas con datos inventados (el piloto se conecta recién cuando esto pasa).
Criterios de aceptación:
- La copia diaria corre sola, cifrada, y queda fuera de Supabase.
- La restauración semanal compara los saldos de todas las cuentas y avisa si hay una diferencia.
- Las instrucciones para restaurar a mano entran en una página y se probaron.
Contraejemplos: copia corrupta a propósito → la restauración de prueba la detecta y avisa.
Garantías: D-004.
Fuera de alcance: alta disponibilidad, planes pagos.
Implementa: bot — Revisa: Arquitecto + otro bot. La llave de cifrado la carga Cristian.
```

**Fase 2** (después de aprobar la fase 1): importadores de Fudo, bancos y tarjetas; tarjetas como pasivo; préstamos en USD; servicios; sueldos; stock y costo de mercadería; semáforo del monotributo; tablero de cierre con todos los controles; pantallas con el manual de finperz. Se escriben con el Experto y el CPO.

---

## 6. Decisiones aprobadas por Cristian (30/11/2026)

| # | Decisión | Resultado |
|---|---|---|
| **D-A** | Dónde viven las reglas contables | **Motor en TypeScript más defensas en la base de datos.** |
| **D-B** | Framework de la app | **Next.js.** |
| **D-C** | Login | **Correo + contraseña o enlace, con segundo factor obligatorio** para el dueño y para el contador. |
| **D-D** | Dónde se aprueba el cierre que pide la IA | **En la app, o con un enlace de aprobación** que la IA entrega y la persona abre en la app. Un "sí" en la conversación no alcanza. |
| **D-E** | Dónde guardar las copias de seguridad | **Cloudflare R2 o Backblaze B2, cifradas, mientras estemos en el plan gratis.** Al pasar a Supabase pago se decide si quedan como respaldo extra. |
| **D-F** | ¿La IA puede confirmar propuestas? | **Llave configurable por libro.** Arranca en **"modo aprobación"**: la IA prepara y una persona confirma, de a una o en lote. Más adelante Cristian la puede prender para que la IA confirme sola **lo que sale de reglas ya aprobadas**. **El cierre del mes siempre lo aprueba una persona.** |
| **D-G** | Región de Supabase | **São Paulo.** |
| **D-H** | Repo público o privado | **Privado hasta lanzar al público la primera versión libre.** |
| **Nuevo** | Contador vinculado | El dueño invita a su contador, que entra con **usuario propio y segundo factor**. El dueño elige sus permisos: **solo ver, confirmar propuestas o aprobar el cierre**. Aprueban el cierre el dueño o el contador habilitado. Ver sección 2. |

Próximos pasos: el CEO registra estas decisiones en `docs/decisiones.md` y crea las fichas F1-01 a F1-08 como issues. `AGENTS.md` ya está en la raíz del repo.
