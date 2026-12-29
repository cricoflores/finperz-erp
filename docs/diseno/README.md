# Diseño

## Qué manda
1. **Manual de marca de finperz**: skill `.claude/skills/finperz-ui/SKILL.md`. Define tokens, tipografía, componentes y textos de UI. **Siempre manda.**
2. **`frontend-design`** (skill de Anthropic, Apache-2.0, copiada en `.claude/skills/frontend-design/`): criterio general para que las pantallas no queden genéricas, con "cara de IA". Se usa para todo lo que el manual no define (composición, jerarquía, movimiento, textos). Si choca con el manual, gana el manual.

## Choques conocidos entre las dos
`frontend-design` señala como "típico de IA" el fondo crema con acento naranja y las etiquetas en mayúscula. La marca de finperz usa fondo piedra, un solo naranja (`--fuego`) y etiquetas mono en mayúscula **a propósito**: es identidad, no un default. Para que no se lea como genérica:
- Usar `--fuego` con mucha disciplina (un botón fuego por pantalla, la serie importante del gráfico).
- Etiquetas mono solo donde rotulan un dato (`/ SALDO :`), no como adorno sobre cada bloque.
- Lo editorial (fotos B&N, glitch, humor seco) solo en login, onboarding, estados vacíos y errores.

## Regla de trabajo
Antes de cambiar pantallas o código de UI, se muestra qué se va a tocar y Cristian lo aprueba. Excepción (2026-12-09): si Cristian ya aprobó qué hace la pantalla, los textos (botones, avisos, etiquetas) los decide el CEO.

## Maquetas

- [Caja local, caja administración y plata de los socios (#509)](caja-local-y-admin/README.md): maqueta estática de 14 estados para elegir la caja de un cobro o un pago, anotar la plata que pone un socio, pasar plata entre cajas y controlarlas en el cierre.
- [Clientes y proveedores: ficha, movimientos y saldo de cada uno (#460)](clientes-y-proveedores/README.md): maqueta estática de 13 estados con la misma pantalla y distintos textos para clientes y proveedores, desde el Inicio.
- [Cambiar la fecha de inicio del libro (#329)](cambiar-inicio/README.md): recorrido estático de 10 estados para mover el inicio hacia atrás, revisar saldos, stock, Mis finanzas y bloqueos.
- [Propinas: activación, grupo de Mercado Pago y corregir una (#386, #387)](propinas/README.md): maqueta estática de 33 estados agrupados en tres recorridos, con datos inventados.
- [Reglas en la Bandeja y reiniciar la empresa (#458)](reglas-y-reinicio/README.md): recorrido estático de 18 estados para aplicar una regla nueva a los pendientes y para que el dueño reinicie su empresa.
- [Cuentas de compras: qué estás pagando y si lleva stock (#459, #508)](cuentas-de-compras/README.md): maqueta estática de 22 estados más el Inicio, desde el alta de la cuenta y el mes desde el que se cuenta hasta el stock de fin de mes y su costo.
- [Confirmar juntos los que coinciden con una regla (#481)](confirmar-por-regla/README.md): recorrido estático de 10 estados más el Inicio, desde enseñar la regla hasta confirmar sus pendientes de una sola vez.
