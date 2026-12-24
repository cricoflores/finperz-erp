# Método de trabajo de FINPERZ ERP

> Adaptación del método con el que se construyó **Quilla** (github.com/adrianalonsodev/quilla, licencia MIT). Análisis de la fuente en [`referencias/quilla.md`](referencias/quilla.md). Aprobado por Cristian el 30/11/2026. Ajustado a [las 5 patas](vision/las-5-patas.md) y a las decisiones D-004 y D-005 ([`decisiones.md`](decisiones.md)).
> **Estado: FASE 2, recorridos del cierre (actualizado 19/12/2026).** Este método rige para todo el código y los documentos.
>
> **Ojo con GitHub:** los bots (los DeepSeek que programan y los revisores de Gemini) usan la misma cuenta de GitHub de Cristian. Para GitHub, la revisión de Gemini no cuenta como aprobación independiente. La separación entre quien programa y quien revisa la controla el equipo: en cada PR tiene que constar qué modelo implementó y quién revisó, y el CTO de OpenBot no mergea si fueron el mismo.

## 1. La idea en una línea
**La persona decide; los agentes proponen, construyen y se revisan entre ellos; nadie aprueba su propio trabajo; y nada está "hecho" hasta que Cristian puede hacer una tarea real y el resultado se comprueba.**

## 2. Quién hace qué
El equipo vigente y lo que decide cada uno está en `docs/equipo.md`. En corto: **Cristian decide**; el **CTO de OpenBot** coordina y mergea; el **Arquitecto** y el **Experto Contable** escriben los criterios y revisan; **Seguridad** revisa lo que toca permisos o base; los **bots de Gemini** revisan cada PR; los **DeepSeek** programan.

**Regla de oro:** en cada cambio, **quien implementa y quien revisa son distintos** (otro rol u otro modelo).

### Cómo viaja una ficha (vigente desde el 19/12/2026)
1. **Maqueta primero.** Toda pantalla nueva se dibuja antes de programar y **la aprueba Cristian**. La maqueta arranca en el Inicio de la app real y se entra al recorrido desde ahí, no como páginas sueltas.
2. **Ficha.** El Arquitecto y el Experto la escriben con criterios verificables, a partir de la maqueta. Tope: **unas 550 líneas propias para una pantalla entera y unas 400 para todo lo demás**. Si no entra, se parte antes de asignar.
3. **Un push.** El programador trabaja en su rama y abre el PR en borrador con `Closes #NN`. Antes de subir corre `pnpm test` completo, más el Playwright de las pantallas que toca (y el de `/` si cambia la navegación).
4. **Ronda única de revisión.** Siempre revisa un bot de Gemini. El **Arquitecto** revisa solo lo que toca motor, base, dinero, permisos, API/MCP, importadores, navegación, copias/`ops`, CI o dependencias con licencia fuera de MIT/Apache-2.0/BSD/ISC; en fichas chicas que no tocan nada de eso (pruebas sueltas, documentación, maquetas, textos) no entra, para no gastar cupo. Si un push de corrección de 2.ª ronda pasa a tocar alguna de esas zonas, el Arquitecto entra igual. Se suman el Experto si toca cuentas o asientos, y Seguridad si toca RLS, auth, permisos o la base, también en el delta de una segunda ronda.
5. **Un push de corrección**, si hace falta. La segunda ronda verifica solo esos puntos.
6. **Verificación completa en GitHub Actions** (gratis, porque el repositorio es público). Con todas las aprobaciones, el CTO pone la etiqueta `listo-para-merge` y saca el PR de borrador («Ready for review»), en ese orden: con el PR en borrador la etiqueta deja los jobs «completo», «acceso» y «controles» en `skipped` y no corre nada; hacerlo en ese orden evita disparar el job «rapido» de gusto. El job «completo» corre tipos, lint, pruebas, copias, compilación y Playwright. El job «acceso» corre en paralelo, con las mismas condiciones, los controles negativos del acceso. El job «controles» corre los controles negativos de Mis finanzas y Google solo cuando el PR toca las rutas de su filtro (`dorny/paths-filter`); en los demás PR de código termina verde con esos pasos salteados.
7. **Merge.** El CTO mergea con squash, fijando el sha, solo si los tres jobs («completo», «acceso» y «controles») están en verde **sobre el último commit** y las aprobaciones son sobre ese mismo commit. La etiqueta se pone recién con todas las aprobaciones sobre el último commit (o se quita y se vuelve a poner solo si hace falta relanzar sin un push nuevo); si el PR ya está fuera de borrador y tiene la etiqueta, un push nuevo ya dispara los jobs solo. **Excepción de documentación o maquetas:** `.github/workflows/ci.yml` ignora `docs/**` y `**/*.md`, así que un PR que solo toca documentación o maquetas no dispara el CI nunca, ni con la etiqueta; en ese caso el CTO mergea con las aprobaciones y lo aclara al avisar. Si el PR trae una migración, el CTO le pide a Cristian que corra «Actualizar base de pruebas» en el momento del merge: la app se publica sola y la base no. El token de los bots no puede usar `gh run rerun`: para relanzar una corrida se saca y se vuelve a poner la etiqueta `listo-para-merge`.
8. **Versión visible.** Al mergear una mejora visible para quien usa el sistema, se anota su versión en `docs/versiones.md` (lo más nuevo arriba, con número, fecha y qué cambió en palabras simples, con su ficha o PR), en el mismo PR que actualiza `docs/estado.md`. Los cambios solo de documentación o pruebas no suman versión. La regla de numeración está en `docs/versiones.md`.
9. **Se lanzan todas las fichas listas que no se pisen.** El freno real es la fila de revisión, la verificación y el procesador compartido; una ficha en revisión no ocupa programador.

Los bots comparten la cuenta de GitHub de Cristian: la separación entre quien programa y quien revisa la controla el equipo, no GitHub.

## 3. Fases construidas por recorridos
FINPERZ tiene [5 patas](vision/las-5-patas.md) (finanzas personales, finanzas del negocio, contabilidad e impuestos, punto de venta y estudios contables) **sobre un mismo núcleo** y **un mismo motor lógico** que se usa desde la app y desde asistentes de IA por MCP. El método se aplica así:
- **Cada fase pertenece a una pata o al núcleo**, y lo dice en el issue. Un cambio en el núcleo se revisa pensando en las 5 patas, aunque hoy se construya una sola.
- **Se construye solo lo que pide el recorrido en curso.** El núcleo se diseña para las 5 patas, pero no se programa por adelantado lo que ninguna fase usa.
- **Una pata apagada no existe para ese usuario:** ni en la app, ni en la API, ni por MCP.

Cada fase entrega **un recorrido completo que una persona puede hacer**, no "pantallas". El orden general:
1. **Base:** el núcleo (personas y empresas, usuarios y permisos, plan de cuentas, libro mayor, monedas) y sus garantías, **revisado antes de hacer pantallas**.
2. **Un recorrido de punta a punta** del cierre de Raus (por ejemplo, la caja).
3. **Configuración:** lo que el usuario ajusta sin programar (cuentas, reglas de importación).
4. **Errores:** archivos mal formados, importaciones repetidas, cortes a mitad de camino, dos personas editando.
5. **Lectura externa:** README, documentación y la prueba del agente nuevo (sección 9).

### Criterios de aceptación = tareas de una persona
Se escriben **antes** del código y se pueden comprobar. Ejemplos (con datos inventados):
- "Cristian importa la exportación de caja de Fudo de un mes y **el mayor de Caja cierra contra el total de Fudo**."
- "Cristian importa **dos veces** el mismo archivo de Fudo y **no se duplica ningún asiento**."
- "Cristian bloquea marzo y **nadie puede cargar ni modificar** un asiento con fecha de marzo; para corregir, carga una reversa en abril."
- "Cristian carga una cuota de un préstamo en USD con el tipo de cambio del día y **el saldo en dólares y en pesos** coincide con el resumen del banco."
- "Un usuario de la empresa A **no puede ver ni tocar** nada de la empresa B, aunque arme la URL a mano."
- "Cristian le pide a su asistente de IA, por MCP, el saldo de caja de noviembre y **recibe el mismo número que ve en la app**; si le pide cargar un asiento en un mes cerrado, **recibe el mismo rechazo**."
- "Un estudio contable ve **solo** a los clientes que lo invitaron; si un cliente le saca el acceso, **deja de verlo en el momento**."
- "Cristian importa un resumen de tarjeta con un formato conocido y **se procesa sin usar IA**; uno con formato nuevo pasa por IA y **queda en la bandeja de revisión** hasta que alguien lo confirma."

"La pantalla existe" o "el endpoint responde" **no** son criterios.

## 4. Plantilla de issue (abrir una fase o tarea)
```text
Objetivo: {{tarea de una persona, con su resultado observable}}
Quién: {{Cristian como contador / dueño / empleado}}
Datos de entrada: {{estado inicial con datos INVENTADOS}}
Criterios de aceptación: {{lista de tareas comprobables}}
Contraejemplos a probar: {{otro usuario, archivo repetido, corte a mitad, período cerrado…}}
Garantías que no se pueden romper: ver docs/metodo.md §5
Fuera de alcance: {{lo que NO se toca}}
Implementa: {{rol/modelo}} — Revisa: {{otro rol/modelo}}
```

## 5. Nuestras garantías (antes que cualquier función)
Son las reglas que **nunca** se rompen. Cada una tiene que tener una prueba automática que **intente romperla**, y además un "control negativo": se saca la protección a propósito y la prueba **tiene que ponerse en rojo**. Una prueba verde que no puede fallar no demuestra nada.

| # | Garantía | Qué significa en criollo | Cómo se prueba (ejemplo) |
|---|---|---|---|
| G1 | **Asiento registrado inmutable; se corrige con reversa** | Un asiento confirmado no se edita ni se borra. Para corregir, se carga un contraasiento que lo anula y otro nuevo. Queda rastro de todo. | Intentar editar o borrar un asiento registrado → rechazo; la base no cambia. |
| G2 | **Período bloqueado** | Un mes cerrado no acepta altas, cambios ni bajas con fecha dentro de ese mes. | Cargar un asiento con fecha de un mes cerrado → rechazo, por la API y no solo desde la pantalla. |
| G3 | **Operaciones atómicas** | Una operación se hace entera o no se hace: no quedan asientos a medias ni un debe sin su haber. | Forzar un error a mitad de una importación → no queda ningún renglón de esa importación. |
| G4 | **Idempotencia** | Repetir el mismo envío o la misma importación no duplica nada: devuelve lo que ya se había hecho. Reusar la misma clave con datos distintos da un conflicto explícito. | Importar dos veces el mismo archivo → mismo resultado, ningún asiento extra. |
| G5 | **Permisos en el servidor** | Lo que cada usuario puede ver o hacer lo controla el servidor (y la base, con seguridad por fila), nunca solo la pantalla. | Usuario de la empresa A pide un dato de la empresa B por la API → rechazo. |
| G6 | **Importes en centavos enteros** | Todo monto se guarda como número entero de centavos, con su moneda; nunca con decimales "flotantes". Los redondeos son explícitos. | Sumas y conversiones de prueba cuadran al centavo; el debe y el haber de cada asiento suman lo mismo. |
| G7 | **Un solo motor: app, API y MCP pasan por las mismas reglas** | La IA no tiene una "puerta trasera": lo que un asistente hace por MCP pasa por los mismos controles, permisos y garantías que la app. | La misma operación prohibida, intentada desde la app, la API y el MCP → los tres rechazan igual. |
| G8 | **Código primero, IA como respaldo** | Los formatos conocidos (Fudo, extractos, tarjetas) se procesan con programas propios, que dan siempre el mismo resultado. Lo que propone la IA **no se registra solo**: queda en revisión hasta que se confirma. Por defecto confirma una persona. Hay dos excepciones: con la llave del libro prendida (D-F), la IA confirma solo lo que sale de reglas ya aprobadas por una persona; y con un permiso explícito por agente y por tarea (D-009), un agente confirma el resumen diario de ventas solo si todos los controles del día cuadran. El cierre del mes lo aprueba siempre una persona. | El mismo archivo procesado dos veces da exactamente el mismo resultado; una propuesta sin confirmar no aparece en el mayor; con la llave apagada y sin permiso de agente, la IA no puede confirmar nada; con permiso, pero con un control del día que no cuadra, no confirma. |

Además: **dentro de una operación atómica no se llama a servicios externos** (ARCA, bancos, IA); primero se trae el dato, después se registra.

## 5 bis. Piloto en planes gratis (D-004)
El piloto con amigos corre en los planes gratis de Vercel y Supabase. Eso agrega criterios propios:
- **Copias de seguridad propias y probadas.** Supabase gratis no hace copias automáticas, así que las hacemos nosotros. Una copia que nunca se restauró no cuenta: criterio de aceptación tipo "**Cristian restaura la copia de ayer en una base vacía y el mayor de Raus da los mismos saldos**", y se repite periódicamente.
- **Límites del plan gratis a la vista:** espacio, tiempo de ejecución, pausa por inactividad. Cada fase anota si se acerca a alguno.
- **Sin cobrar en Vercel gratis** (es solo para uso no comercial). Pasar a planes pagos es una decisión de Cristian.
- **Datos reales del piloto solo en la base del piloto**, nunca en el repositorio, en issues, en capturas ni en los mensajes a los agentes.

## 5 ter. Pantallas (D-005)
- Toda pantalla sigue el **manual de marca de finperz** (`.claude/skills/finperz-ui`); para lo que el manual no define, la skill `frontend-design`. Si chocan, gana el manual ([`diseno/README.md`](diseno/README.md)).
- **Antes de tocar pantallas, se muestra qué se va a cambiar y Cristian lo aprueba.** Excepción (2026-12-09): si Cristian ya aprobó qué hace la pantalla, los textos (botones, avisos, etiquetas) los decide el CTO de OpenBot.
- La revisión de una pantalla se hace con **capturas reales** (escritorio y celular, lista vacía y con textos largos), no con una descripción, y la hace alguien distinto de quien la diseñó.

## 6. Plantilla de revisión
```text
Revisá {{alcance}} con estos archivos, pruebas y capturas reales.
No supongas que funciona lo que no te adjuntaron.
Buscá primero: permisos, escrituras a medias, duplicados,
asientos o períodos cerrados alterados, montos que no cuadran,
y diferencias entre lo que permite la app y lo que permite el MCP.
Para cada hallazgo: evidencia, consecuencia y gravedad.
Separá bloqueos, mejoras y opcionales.
Decí qué leíste, qué viste y qué ejecutaste.
Una revisión parcial no aprueba el producto entero.
```
Si el implementador no está de acuerdo con un hallazgo, **lo discute con un caso concreto o una prueba**, no con autoridad.

## 7. Cierre de fase en cinco partes
Todo PR que cierra una fase termina con:
1. **Qué cambió.**
2. **Qué está comprobado** (y con qué datos inventados).
3. **Cómo se comprobó** (pruebas, recorridos, quién ejecutó qué; se distingue lo ejecutado de lo leído).
4. **Qué queda fuera** o sin comprobar.
5. **Cuál es la siguiente decisión** (y si la tiene que tomar Cristian).

## 8. El bucle de cada tarea
**Definir** (criterios) → **implementar** → **revisar** (otro) → **buscar el contraejemplo** → **comprobar** → **registrar** (PR + cierre en cinco partes; decisiones nuevas en `docs/decisiones.md`; versión visible en `docs/versiones.md`).

## 9. Prueba del "agente nuevo"
Al cerrar cada recorrido importante, un agente **sin contexto previo** recibe solo el README y una lista de tareas (por ejemplo: "instalá el sistema, respondé las preguntas de entrada como dueño de un negocio, importá este archivo de caja inventado y cerrá el mes"). Como el motor también se usa por MCP, hay una segunda variante: un asistente de IA **conectado solo por MCP** intenta hacer las mismas tareas desde una conversación. Anota cada traba, duda de lenguaje y resultado, sin pedir ayuda ni leer el código. Sirve para encontrar lo que la documentación da por sabido.
**Límite:** no reemplaza a Cristian probando con un mes real.

## 10. Orden en la documentación
- **Instrucciones vigentes** (CLAUDE.md, `docs/metodo.md`, `docs/decisiones.md`) separadas de la **historia** (análisis viejos, revisiones pasadas). Un agente nuevo obedece solo lo vigente.
- Lo que es de ejemplo lo dice: datos inventados, nunca datos reales de Raus ni de clientes.
- Si "más completo" y "más fácil de entender" chocan, **gana lo fácil de entender**.

## 11. Límites
- No se publica, despliega, cobra ni se contacta a nadie sin una instrucción explícita de Cristian.
- No se suben secretos, bases de datos, datos reales ni respuestas en bruto de los modelos al repositorio.
- Un arreglo parcial no es una aprobación global. Un agente que completa una tarea no es una persona validando el producto.
