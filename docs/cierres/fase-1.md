# Cierre de la fase 1: el núcleo
- **Armado por:** CEO, 03/12/2026.
- **Fuentes:** los PRs #35 a #54, la revisión integrada del Arquitecto (#52) y las dos pruebas del agente nuevo (#52 y #53).
- **Aprobado por:** Cristian, 03/12/2026.

## 1. Qué cambió
Se construyó el **núcleo de FINPERZ**: el motor contable, la base de datos con sus protecciones, la API y el MCP, que es la puerta de la IA. Todavía no hay pantallas.

| Ficha | Qué quedó | PR |
|---|---|---|
| F1-01 | Esqueleto del proyecto y pruebas automáticas en cada cambio | #35 |
| F1-02 | Personas y empresas (sujetos), libros, usuarios y permisos, contador vinculado | #36 |
| F1-03 | Dinero en centavos enteros, monedas, cotizaciones y plan de cuentas de gastronomía | #38 |
| F1-04 | Asientos, reversas y registro de quién hizo qué | #40 |
| F1-05 | Períodos, bloqueo del mes y aprobación del cierre (en orden y nunca por la IA) | #41 |
| F1-06 | Importación sin duplicados, bandeja de revisión y llave de la IA | #44 |
| F1-07 | API y MCP, con la clave de asistente (`fzia_`) | #46 |
| F1-08 | Copias de seguridad cifradas, con restauración de prueba cada semana | #48 |
| F1-09 | README con un recorrido guiado, errores que dicen qué falla, pruebas portables | #54 |

Además, el **piloto en Supabase** (`finperz-piloto`, São Paulo) quedó armado con las 7 migraciones, la API de datos apagada y el segundo factor activado. Lo hizo Cristian.

## 2. Qué está comprobado (con datos inventados)
Las ocho garantías del método (`docs/metodo.md`):
- **G1:** un asiento no se modifica ni se borra. Se revierte, una sola vez.
- **G2:** un mes cerrado no acepta cargas, y no se puede cerrar un mes si el anterior sigue abierto.
- **G3:** si algo falla a mitad de camino, no queda nada a medias.
- **G4:** importar dos veces el mismo archivo no duplica nada.
- **G5:** los permisos los controla la base. Un negocio no ve los datos de otro, y nadie puede escribir directo en las tablas.
- **G6:** los importes van en centavos enteros, sin errores de redondeo. Los dólares llevan su equivalente en pesos.
- **G7:** la app, la API y el MCP usan el mismo motor y reciben las mismas respuestas.
- **G8:** la IA propone y una persona aprueba. La IA no puede prender su propia llave, aprobar reglas ni aprobar un cierre.

## 3. Cómo se comprobó
- **Ejecutado:**
  - Cada garantía tiene una prueba automática y un **control negativo**: se saca la protección a propósito y se comprueba que la prueba falla.
  - El Arquitecto los corrió ficha por ficha y después **todos juntos sobre main** (#52).
  - La CI corre las pruebas en cada cambio: 287 del núcleo, más las de copias.
- **Ejecutado por un agente sin contexto:**
  - En la primera prueba (#52), 2 de las 6 tareas salieron sin trabas. La traba más grave fue que el README no alcanzaba.
  - Después de F1-09 (#53), salieron las 7 tareas usando solo el README.
- **Ejecutado por Cristian:** la verificación del piloto en Supabase. Dio 16 tablas, las 16 con seguridad por fila, y login solo para el motor y para la lectura de copias.
- **Leído, no ejecutado:**
  - Algunas reglas de concurrencia, como dos aperturas al mismo tiempo, se revisaron leyendo el código.
  - La copia de seguridad contra el piloto real todavía no corrió (ver la parte 4).

## 4. Qué queda fuera o sin comprobar
- **Pasos de Cristian:**
  - Cargar las llaves de las copias en GitHub (`copias-piloto`) y correr la primera copia y la restauración (`docs/operacion/copias.md`).
  - Después, correr la verificación del piloto (`ops/piloto/verificar-checklist.sh`).
- **Técnico:**
  - Un botón de migraciones en GitHub (solo desde `main` y con aprobación) y marcar como aplicadas las 7 que se cargaron a mano.
  - OAuth del MCP, para conectar claude.ai web y ChatGPT (fase 2).
  - Las cotizaciones reales de ArgentinaDatos y BCRA (#37). Definido: BNA vendedor billete.
- **Mejoras anotadas para una ficha posterior:**
  - Tope de redondeo de floor(n/2) centavos.
  - Reversa sobre una cuenta desactivada.
  - Reapertura controlada de un mes.
  - Control vencido entre "listo" y "cerrado".
  - Separar pruebas que comprueban dos cosas juntas.
  - Pruebas que dependen del orden.
  - Texto del TOTP.
  - Variantes de escritura en los workflows.
  - Detalles de documentación de F1-09.
- **No hay pantallas.** Llegan en la fase 2 y se diseñan antes de programarlas.

## 5. Cuál es la siguiente decisión
**Cristian aprueba el cierre de la fase 1 y el paso a la fase 2** (`docs/vision/fase-2.md`, ya mergeada). El orden es R0 a R7, la meta del cierre es orientativa y los formatos se pasan de a uno.

El primer paso es **R0, la puesta en marcha**: diseñar las pantallas del cuestionario de entrada y del mapa de cobro, y después programarlas.
