# Método de trabajo de FINPERZ ERP

> Adaptación del método con el que se construyó **Quilla** (github.com/adrianalonsodev/quilla, licencia MIT). Análisis de la fuente en [`referencias/quilla.md`](referencias/quilla.md). Aprobado por Cristian el 30/11/2026.
> **Todavía no estamos en fase de código.** Este es el método que vamos a usar cuando arranquemos; hasta entonces, rige para los documentos.

## 1. La idea en una línea
**La persona decide; los agentes proponen, construyen y se revisan entre ellos; nadie aprueba su propio trabajo; y nada está "hecho" hasta que Cristian puede hacer una tarea real y el resultado se comprueba.**

## 2. Quién hace qué

| Quién | Qué hace | Qué no hace |
|---|---|---|
| **Cristian** | Decide qué se construye, qué se queda y qué se tira. Prueba los recorridos como usuario real. Su aprobación no la reemplaza ningún modelo. | — |
| **Equipo Claude** (CEO, CPO, Arquitecto, Contable) | CEO: reparte, junta y le lleva decisiones a Cristian. CPO: qué y en qué orden. Arquitecto: cómo se construye y las garantías. Contable: reglas contables e impositivas y los controles del cierre. Escriben los criterios de aceptación y pueden implementar o revisar. | Aprobar lo que hicieron ellos mismos. |
| **Codex y Gemini** (en el Orca de Cristian) | **Implementación** o **revisión cruzada**, según la tarea. Reciben el trabajo como **issues de GitHub** y entregan por pull request o por comentario de revisión. | Aprobar su propio trabajo. Publicar, desplegar o tocar datos reales sin instrucción de Cristian. |

**Regla de oro:** en cada cambio, **quien implementa y quien revisa son distintos** (otro rol u otro modelo). La revisión la mergea el CEO; lo que cambia una decisión, lo aprueba Cristian.

### Cómo viaja una tarea
1. El CEO (o el rol que corresponda) abre un **issue** con la plantilla de la sección 4.
2. Se asigna **un implementador** y **un revisor distinto**.
3. El implementador trabaja en una rama y abre un **PR** que referencia el issue.
4. El revisor revisa con la plantilla de la sección 6 y deja hallazgos.
5. Se corrige, se cierra la fase con las cinco partes (sección 7) y el CEO mergea.

## 3. Fases construidas por recorridos
Cada fase entrega **un recorrido completo que una persona puede hacer**, no "pantallas". El orden general:
1. **Base:** el núcleo (entidades, usuarios y permisos, plan de cuentas, libro mayor, monedas) y sus garantías, **revisado antes de hacer pantallas**.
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

Además: **dentro de una operación atómica no se llama a servicios externos** (ARCA, bancos, IA); primero se trae el dato, después se registra.

## 6. Plantilla de revisión
```text
Revisá {{alcance}} con estos archivos, pruebas y capturas reales.
No supongas que funciona lo que no te adjuntaron.
Buscá primero: permisos, escrituras a medias, duplicados,
asientos o períodos cerrados alterados y montos que no cuadran.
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
**Definir** (criterios) → **implementar** → **revisar** (otro) → **buscar el contraejemplo** → **comprobar** → **registrar** (PR + cierre en cinco partes; decisiones nuevas en `docs/decisiones.md`).

## 9. Prueba del "agente nuevo"
Al cerrar cada recorrido importante, un agente **sin contexto previo** recibe solo el README y una lista de tareas (por ejemplo: "instalá el sistema, creá una empresa de prueba, importá este archivo de caja inventado y cerrá el mes"). Anota cada traba, duda de lenguaje y resultado, sin pedir ayuda ni leer el código. Sirve para encontrar lo que la documentación da por sabido.
**Límite:** no reemplaza a Cristian probando con un mes real.

## 10. Orden en la documentación
- **Instrucciones vigentes** (CLAUDE.md, `docs/metodo.md`, `docs/decisiones.md`) separadas de la **historia** (análisis viejos, revisiones pasadas). Un agente nuevo obedece solo lo vigente.
- Lo que es de ejemplo lo dice: datos inventados, nunca datos reales de Raus ni de clientes.
- Si "más completo" y "más fácil de entender" chocan, **gana lo fácil de entender**.

## 11. Límites
- No se publica, despliega, cobra ni se contacta a nadie sin una instrucción explícita de Cristian.
- No se suben secretos, bases de datos, datos reales ni respuestas en bruto de los modelos al repositorio.
- Un arreglo parcial no es una aprobación global. Un agente que completa una tarea no es una persona validando el producto.
