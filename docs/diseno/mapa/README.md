# Mapa general de finperz (fase 2, R0 a R7)

- **Para qué:** que Cristian vea el producto entero (estructura y navegación) antes de diseñar el detalle de cada ronda. Bajo detalle: no son pantallas finales.
- **Se apoya en:** `docs/vision/fase-2.md` (R0 a R7, controles y orden del Experto), `docs/cierres/r0.md` (modelo de oficina) y el estilo de las maquetas de R1 (versión sobria).
- **Cómo verlo:** abrir `index.html` en el navegador. No necesita servidor.
- **Datos:** todos inventados (Ana Ejemplo, Café Ejemplo, Panadería Ejemplo, Bar Inventado, Verdulería Modelo, Banco Norte, Banco Sur). Nada de Raus.

## Páginas
1. `01-oficina.html`: la oficina de la persona: negocios como titular (mismo CUIT), negocios compartidos (vista del contador) y libro personal (después de la v1).
2. `02-menu-negocio.html`: las ocho secciones de un negocio (con Movimientos, el libro diario), con el chip de la ronda en que llega cada cosa.
3. `03-tablero-completo.html`: todos los controles de R1 a R7, agrupados por ronda, con su estado, si se acepta con motivo o hay que corregir, y a qué pantalla lleva. Un selector muestra el tablero como queda en cada ronda.
4. `04-recorridos.html`: diagrama del flujo mensual y de qué fuente sale cada control.
5. `05-rondas.html`: línea de tiempo de R0 a R7.
6. `06-estudio.html`: Mi estudio (solo para contadores): clientes con el estado del mes, responsable, filtros, equipo del estudio; vencimientos más adelante.

## Para validar con Cristian
- **Menú de ocho secciones fijas.** Las pantallas de cada control (conciliación de bancos, tarjetas, sueldos, préstamo, stock, semáforo) se abren desde el tablero y no tienen entrada propia en el menú.
- **Apps de delivery en R2.** La fase 2 no las nombra en ninguna ronda; se proponen en R2 porque se cobran por liquidación, igual que las tarjetas y el QR.
- **Semáforo por CUIT.** Si dos negocios comparten CUIT, suman al mismo tope del monotributo.
- **Libro personal en la oficina,** visible pero apagado hasta después de la v1.
- **Mi estudio solo para contadores.** Aparece si la persona lo declara al registrarse o acepta una invitación como profesional. Es un módulo, no un negocio: no tiene libro ni cierre; las cuentas del propio estudio van en Mi oficina como un negocio más.
- **El cliente comparte con el estudio, no con personas.** Tres roles de ejemplo: titular del estudio, contador (aprueba) y auxiliar (prepara, no aprueba).
