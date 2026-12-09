# R1 · Maquetas de la caja con Fudo y el primer cierre

- **Para qué:** que Cristian apruebe las pantallas de R1 antes de programar (F2-D2, `docs/vision/fase-2.md`, sección R1).
- **Estilo:** el de R0 v2 aprobado (versión sobria). `estilos.css` es el de `../r0/v2/` más una sección "R1" al final; `maqueta.js` sigue la misma estructura (tema claro/oscuro con sol y luna, formato `$ 1.284.350,00`, transiciones y totales que cuentan, todo apagado con `prefers-reduced-motion`).
- **Cómo verlas:** abrir `index.html` en el navegador. No necesitan servidor. Lo que se confirma en la bandeja y el bloqueo del mes se guardan solo en ese navegador; en `index.html` hay un enlace para volver a los datos de ejemplo.
- **Datos:** todos inventados (Café Ejemplo, Ana Ejemplo, Banco Norte, noviembre 2026). Los montos de la caja salen de un generador con semilla fija, así que son los mismos en todas las páginas. No hay nada de Raus.

## El recorrido
1. **Tablero de cierre** (`01`): saldo de caja del libro, de Fudo y la diferencia; botón fuego "Cerrar noviembre" que corre los 6 controles uno por uno (R1.8) y termina en "Listo para aprobar" o en "Lo que falta". El control principal es "Caja del libro contra Fudo, día por día": al tocar su ⚠️ muestra el primer día en que se separan (14/11), los saldos de los días vecinos y los renglones que lo explican (R1.3).
2. **Importar Fudo** (`02`): Ventas (hojas Pagos y Adiciones), Gastos y Movimientos de caja; resumen de lo leído; rechazo de 5 días de octubre por período cerrado (R1.7).
3. **Bandeja** (`03`): 3 pendientes (gasto con la información en el comentario, retiro del titular a 3.1.02 y no a gasto, medio de pago nuevo sin cuenta que deja el control de ventas en ⏳) y una muestra de lo ya resuelto (anulación, propina, arqueo, reglas).
4. **Mayor de Caja** (`04`): 1.1.01 por día, con saldo, saldo de Fudo y diferencia; cada día se abre en sus renglones.
5. **Resultado** (`05`): ventas 4.1.01 y 4.1.02, propinas aparte (2.1.06.01, no son venta), gastos 5.3.0x y 5.6.01.
6. **Aprobar** (`06`): resumen, segundo factor, mes bloqueado y ejemplo de corrección con reversa.

## Para validar con Cristian
- **Íconos de estado:** ✅ ⚠️ ⏳ se dibujan como íconos de trazo con texto ("Cierra", "No cierra", "Esperando"), no como emojis (el manual pide sin emojis). El ⚠️ va en `--fuego-text`: es el único lugar donde el fuego marca un estado.
- **Bandeja vacía como control:** se agregó "Bandeja de revisión vacía" como sexto control, además de los dos que pide la fase (caja día por día y ventas sin propinas) y tres de los criterios (propinas, arqueos con motivo, anulaciones).
- **Fecha de la reversa:** la maqueta la pone el primer día del mes abierto (01/12), sin reabrir noviembre. Falta confirmar con el Experto.
- **Cuenta para un medio de pago nuevo:** se propone crear 1.2.06 "Billetera Nueva a acreditar". El código definitivo lo fija el plan de cuentas.
- **Resultado parcial:** el resultado del mes todavía no tiene sueldos, costo de mercadería ni comisiones bancarias, y la pantalla lo dice.
