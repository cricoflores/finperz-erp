# Mapa general de finperz (fase 2, R0 a R7)

- **Para qué:** que Cristian vea el producto entero (estructura y navegación) antes de diseñar el detalle de cada ronda. Bajo detalle: no son pantallas finales.
- **Se apoya en:** `docs/vision/fase-2.md` (R0 a R7, controles y orden del Experto), `docs/cierres/r0.md` (modelo de oficina) y el estilo de las maquetas de R1 (versión sobria).
- **Cómo verlo:** abrir `index.html` en el navegador. No necesita servidor.
- **Datos:** todos inventados (Ana Ejemplo, Café Ejemplo, Panadería Ejemplo, Bar Inventado, Verdulería Modelo, Banco Norte, Banco Sur). Nada de Raus.

## Páginas
1. `01-oficina.html`: la oficina de la persona: negocios como titular (mismo CUIT), negocios compartidos (vista del contador) y libro personal (después de la v1).
2. `02-menu-negocio.html`: las catorce secciones de un negocio, con Inicio arriba y dos bloques: **Gestión** (Ventas, Compras, Stock, Tesorería) y **Contabilidad** (Tablero de cierre, Importar, Bandeja, Movimientos, Libro, Informes); abajo, Configuración, Personas y Asistente. Con el chip de la ronda en que llega cada cosa.
3. `03-tablero-completo.html`: todos los controles de R1 a R7, agrupados por ronda, con su estado, si se acepta con motivo o hay que corregir, y a qué pantalla lleva. Un selector muestra el tablero como queda en cada ronda.
4. `04-recorridos.html`: diagrama del flujo mensual y de qué fuente sale cada control.
5. `05-rondas.html`: línea de tiempo de R0 a R7.
6. `06-estudio.html`: Mi estudio (solo para contadores): clientes con el estado del mes, responsable, filtros, equipo del estudio; vencimientos más adelante.
7. `07-inicio.html`: Inicio del negocio, la primera pantalla al entrar: cómo viene la empresa en tarjetas de métricas (ventas, resultado, gastos por rubro, caja y bancos, ticket promedio, canales, últimos 12 meses). Se agregan desde un catálogo o pidiéndoselas al asistente, se quitan y se reordenan (la maqueta lo guarda en el navegador). Abajo, el acceso al cierre del mes.
8. `08-informes.html`: estado de resultados (mes, comparativos y acumulado), flujo de fondos del mes con una proyección para más adelante, y balance.
9. `09-gestion.html`: Compras (facturas de proveedores con estado a pagar, vencida o pagada, y el asiento que genera una) y Ventas (clientes con saldo, cobranzas y su asiento). Los saldos al 30/11 coinciden con el balance de 08 y las ventas del mes con 07.
10. `10-agentes.html`: agentes. Arriba, el primer paso: **recetas para tu agente** (plantillas que la persona importa en el agente que ya usa, con qué hace, qué pide, pasos, dónde frena y cómo devuelve el resultado por el MCP). Abajo, "más adelante, si hace falta": un **agente propio con navegador** (Beto, Auxiliar IA) con tablero de tareas, pasos con capturas genéricas, el freno con segundo factor, cómo se cuida y el selector "Asignar a".

## Para validar con Cristian
- **Gestión y contabilidad en el mismo negocio.** finperz es una aplicación de gestión, no solo un libro: Ventas, Compras, Stock y Tesorería son el día a día, y cada operación (venta, compra, pago, cobranza) genera su asiento sola por el mismo motor. El contador no carga dos veces: la contabilidad es la consecuencia de la gestión.
- **Facturación electrónica ARCA después de la v1;** listas de precios, órdenes de compra, carga de facturas por foto y recetas, más adelante.
- **Menú de catorce secciones fijas.** Las pantallas de cada control (conciliación de bancos, tarjetas, sueldos, préstamo, stock, semáforo) se abren desde el tablero y no tienen entrada propia en el menú.
- **Apps de delivery en R2.** La fase 2 no las nombra en ninguna ronda; se proponen en R2 porque se cobran por liquidación, igual que las tarjetas y el QR.
- **Semáforo por CUIT.** Si dos negocios comparten CUIT, suman al mismo tope del monotributo.
- **Libro personal en la oficina,** visible pero apagado hasta después de la v1.
- **Mi estudio solo para contadores.** Aparece si la persona lo declara al registrarse o acepta una invitación como profesional. Es un módulo, no un negocio: no tiene libro ni cierre; las cuentas del propio estudio van en Mi oficina como un negocio más.
- **El cliente comparte con el estudio, no con personas.** Tres roles de ejemplo: titular del estudio, contador (aprueba) y auxiliar (prepara, no aprueba).
- **Inicio distinto del tablero de cierre.** Al entrar a un negocio se ve Inicio (cómo viene la empresa); el tablero de cierre (el control del mes) tiene acceso desde ahí y desde el menú.
- **Métricas medio a medida.** Siete métricas de fábrica; la persona agrega del catálogo, quita y reordena. Lo que no está en el catálogo se lo pide al asistente, que arma la tarjeta si hay una fuente que la alimente.
- **Ronda de cada métrica según su fuente.** Ventas por canal y por medio de pago, propinas y ticket en R1 (salen de Fudo); caja y bancos y días de caja en R2; deuda de tarjetas en R3; sueldos sobre ventas en R4; mercadería sobre ventas y tope del monotributo en R6. El resultado del mes está en R1 pero sin sueldos ni costo real de mercadería hasta R4 y R6.
- **Informes.** Estado de resultados básico en R1, flujo de fondos en R2 (necesita bancos), comparativos, acumulado del ejercicio y balance en R7. La proyección del flujo, después de la v1. "Resultado del mes" y "Sumas y saldos, y balance" salen de Libro y pasan a Informes.
- **Agentes: primero recetas, después (si hace falta) agente propio.** Aprobado por Cristian. finperz no desarrolla el agente de entrada: ofrece una biblioteca de recetas que la persona importa en el agente que ya usa (Claude, ChatGPT, Grok, OpenBot, solo nombrados). Cada receta devuelve el resultado por el MCP con la clave de asistente, que solo propone; la persona confirma en la bandeja. La clave fiscal la maneja la persona en su agente: finperz nunca la ve.
- **Agente con navegador, más adelante.** Un miembro más del equipo (tipito, nombre, rol "Auxiliar IA"), con tareas asignadas en Mi estudio o en un negocio, su propio navegador en un servidor de finperz, en vivo o grabado paso a paso. Frena y pide aprobación con segundo factor antes de presentar, pagar o emitir (Ley 20.488: prepara, el contador presenta). Donde ARCA tiene servicio oficial (factura electrónica) se usa eso y no el navegador. Clave fiscal: la escribe la persona en el momento o se usa la delegación de ARCA del estudio; lo define el Arquitecto. Cada tarea queda grabada y auditada, con su costo medido.
