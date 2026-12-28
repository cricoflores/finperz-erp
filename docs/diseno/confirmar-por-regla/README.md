# Maqueta · Confirmar juntos los que coinciden con una regla (#481)

- **Para qué:** que Cristian apruebe las pantallas antes de programar. Hoy, después de enseñar una regla, los pendientes cambian de cuenta pero se confirman de a uno.
- **Cómo verla:** abrí `index.html`. No necesita servidor ni internet. La barra de arriba salta a cada estado; `index.html#N` lo abre directo y `index.html?tema=oscuro#N` lo abre en oscuro.
- **Qué es:** una maqueta estática. No guarda, no confirma y no toca la app. Los botones sin pantalla propia lo avisan en la nota de arriba.

## Camino principal

Enseñar la regla → «Sí, cambiar los 48» → «Confirmar los 48». Después del sí, el grupo ya aparece abierto con los 48 a la vista: no hay que ir a buscarlo ni pasar por otra pantalla.

## Estados

El recorrido arranca en el Inicio (0). Del 1 al 10 llevan el número de la ficha; 11 y 12 son variantes.

| # | Estado | Qué muestra |
|---|---|---|
| 0 | Inicio | Inicio de Café Ejemplo, con la entrada a la Bandeja. |
| 1 | Bandeja | Dos grupos («Por regla») y los sueltos («De a uno»). Desde el primero de los sueltos se enseña la regla. |
| 2 | Pregunta | La pantalla que ya existe, con 48 coincidencias. |
| 3 | Resultado | Cambiaron 48, y abajo el grupo ya abierto con «Confirmar los 48». |
| 4 | Grupo abierto | El mismo grupo, abierto otro día desde la Bandeja. Los 48 marcados. |
| 5 | Dos destildados | Cambian la cantidad, el total y el botón: «Confirmar los 46». |
| 6 | Confirmado | Se confirmaron 48; siguen pendientes 31. Si se llega con destildados o frenados, dice cuántos quedan y por qué. |
| 7 | No se pueden | 3 van aparte con su motivo (mes cerrado o falta elegir la sucursal). Los otros 45 se confirman. |
| 8 | Cambió | Entró uno mientras decidía. No se confirmó ninguno; el que entró viene marcado y con la etiqueta «Nuevo», y hay que volver a tocar «Confirmar los 49». |
| 9 | Error | No se confirmó ninguno. Se puede probar de nuevo. |
| 10 | Solo ver | Ve los grupos y sus movimientos, sin tildes ni botón para confirmar. |
| 11 | Más de 50 | Un grupo de 120: «Confirmar los 50 visibles», y dice que quedan otros 70. Al confirmar, aparecen los 50 que siguen. |
| 12 | Dos sentidos | Una regla que sirve para salidas y entradas: dos grupos, cada uno con su total. |

## Cómo quedó resuelto

- Un grupo junta misma regla, misma cuenta y mismo sentido. Nunca suma entradas con salidas.
- Los grupos van arriba y juntan los pendientes de todo el negocio, no solo los de una página. Un movimiento que está en un grupo no se repite en «De a uno».
- Se confirma solo lo que está a la vista y marcado. Hasta 50 se ven todos juntos; si hay más, se confirma por tandas de 50 y siempre dice cuántos quedan.
- Los destildados de una tanda siguen pendientes y sin marcar, y pasan al final del grupo.
- Si falta la sucursal o el turno, el movimiento va aparte solo cuando el negocio tiene dos o más activos. Con uno o ninguno, entra normal.
- Las compras que van a una cuenta «Compras - X» entran normal, sin aviso (en la maqueta, «Panificadora Ejemplo»).
- La cantidad, el total y el botón quedan siempre a la vista mientras se recorre la lista.
- Se abre un grupo por vez, así hay un solo botón para confirmar.
- No hay un segundo «¿estás seguro?»: la lista completa ya está a la vista.
- Los movimientos que lleguen en próximas importaciones se suman al grupo de su regla.
- Un movimiento de un mes cerrado queda pendiente, con el mismo aviso y la misma salida que ya da la Bandeja al confirmar uno solo: registrar una reversa en un mes abierto.
- Si la regla cambia o se desactiva, los que ya tomaron su cuenta de ella siguen agrupados con la cuenta que tienen. Si se corrige uno a mano, pasa a «De a uno».
- Las ventas de Fudo y las planillas siguen como hoy en la Bandeja. No se dibujan.

## Datos inventados

Café Ejemplo, diciembre de 2026. Hay 80 pendientes: 14 y 9 en dos grupos de reglas de antes, y 57 sueltos (el que enseña la regla, 48 que coinciden, 2 que coinciden pero se corrigieron a mano y 6 que no tienen que ver). Al guardar la regla quedan 79; al confirmar los 48, 31. Las variantes suman a esos 79 su propio grupo: 120 en la 11, y 6 salidas y 4 entradas en la 12.

## Cómo se comprobó

En Chromium, los 13 estados a 1280 y 390 px, en claro y oscuro, por dirección y por botón: sin errores de consola, sin desborde, un solo título principal, contraste de 4,5:1 o más, campos con etiqueta, botones de 44 px en celular y sin pedidos a internet. También se recorrió regla → sí → confirmar, se confirmó un grupo de 120 por tandas, se destildó con el teclado y se verificó que el total sea la suma de las filas. No se probó con lector de pantalla ni en un celular real.

## Fuentes

Geist, Geist Mono y Archivo, con licencia SIL Open Font License 1.1. Ver `fuentes/LEEME.txt`.
