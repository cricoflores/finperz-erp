# FINPERZ: las 5 patas
- **Definido por:** Cristian — 30/11/2026 (registrado por el CEO)
- **Estado:** visión aprobada por Cristian. El detalle de cada pata y el orden de construcción todavía están por definir.

## La idea
FINPERZ es un **todo en uno financiero modular**. No todos usan todo: cada usuario prende lo que necesita, cuando lo necesita. Todas las patas comparten un mismo núcleo (personas y empresas, usuarios, monedas y un libro contable).

## Las 5 patas
1. **Finanzas personales**, para las personas.
2. **Finanzas del negocio** (ERP de gestión).
3. **Contabilidad e impuestos.**
4. **Punto de venta configurable.**
5. **Estudios contables**, que manejan a varios clientes desde un mismo lugar.

## Entrada a la app: preguntas que arman tu FINPERZ
Al entrar, la app pregunta y, según las respuestas, prende o apaga patas:
- ¿Cómo te llamás?
- ¿Usás IA?
- ¿Querés llevar tus finanzas personales?
- ¿Tenés negocio?
- ¿Tenés un punto de venta?
- ¿Querés facturar?
- ¿Querés llevar tus impuestos?
- ¿Tenés contador? → si responde que sí, se lo invita a FINPERZ.

## Estudios contables
Si un cliente del estudio ya está en FINPERZ (y paga lo suyo), **al estudio no se le cobra el lugar de ese cliente**. El cliente trae al estudio y el estudio trae a sus otros clientes.

## Principios que surgieron
- **El motor lógico es el producto, y la IA lo usa por MCP:** las reglas contables, los controles y el cierre viven en un motor central. La gente lo usa desde la app, y ese mismo motor queda abierto a asistentes de IA (Claude, ChatGPT u otros) por **MCP**, un "enchufe" estándar que les permite consultar y operar FINPERZ desde una conversación (por ejemplo: "cerrame la caja de noviembre"). La IA no es un botón dentro de la app: es otra forma de usar el mismo motor, con las mismas reglas y permisos.
- **Código primero, IA como respaldo:** los formatos conocidos (extractos bancarios, resúmenes de tarjeta, exportaciones de Fudo) se procesan con programas propios, que son gratis por documento y dan siempre el mismo resultado. La IA queda para lo nuevo o lo raro, y lo que aprende se pasa a código.
- **No castigar al que crece:** nada de topes arbitrarios de comprobantes. Se cobra por pata y por lo que de verdad cuesta, como el uso de IA.
- **Costo de infraestructura bajo:** estimado grueso de US$ 65 a 150 por mes para un piloto con 10 clientes, y US$ 2 a 6 por cliente por mes con 100 clientes (a confirmar por Arquitectura).

## Relación con la v1
La meta de la v1 sigue siendo **cerrar un mes completo de Raus dentro de FINPERZ, sin planillas**. Cómo encaja en las 5 patas (qué partes del núcleo y de cada pata entran en la v1) queda por definir con Cristian.
