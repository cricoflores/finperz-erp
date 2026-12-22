# Maqueta: resultado por sucursal y turno

Paso 3 de la ficha [#238](https://github.com/cricoflores/finperz-erp/issues/238). Es para mirar y decidir: no toca la app. El modelo de datos de la ficha y el menú de la maqueta [#239](https://github.com/cricoflores/finperz-erp/pull/239), que esta copia, **todavía no están aprobados**.

**Cómo verla:** abrí `index.html` en el navegador. No necesita servidor ni internet. Al pie, «Ir a un estado» lleva a cada uno. El botón redondo de arriba cambia entre claro y oscuro; para un enlace directo en oscuro, poné `?tema=oscuro` antes del `#`.

**Cómo comprobar las sumas:** `node comprobar.mjs`.

## Estados

Todo arranca en el Inicio (`#inicio`). En el teléfono, el menú se abre con «Menú».

| Estado | Enlace | Cómo se llega a mano |
|---|---|---|
| 1. Varios meses, Total y Total | `#resultado` | Menú › Resultado |
| 2. Una sucursal: propio y parte de lo común | `#resultado-sucursal` | Resultado › Desde y Hasta noviembre, Sucursal Centro › Ver |
| 2. Una sucursal, varios meses | `#resultado-sucursal-meses` | Resultado › Sucursal Centro › Ver, y abrir un renglón |
| 3. Sucursal y turno | `#resultado-sucursal-turno` | Sumar Turno Mañana, o tocar un importe de «Quién aporta a la utilidad neta» |
| 4. Mes sin ventas | `#sin-ventas` | Resultado › Desde y Hasta diciembre › Ver |
| 4. Mes sin ventas, una sucursal | `#sin-ventas-sucursal` | Lo mismo, con Sucursal Centro |
| 5. Avisos | `#avisos` | Resultado › abrir «4 avisos en noviembre 2026» |
| 6. Asignar al cargar | `#cargar` | Menú › Libro diario › Nuevo movimiento manual |
| 6. Falta asignar sucursal | `#sin-sucursal` | Desde el aviso, «Asignar sucursal» |
| 6. Corregir después | `#corregir` | Libro diario › Cambiar |
| 6. Mes cerrado, sin cambios | `#mes-cerrado` | Libro diario › Mes octubre › Filtrar |
| 6. Cargar con fecha de un mes cerrado | `#cargar-mes-cerrado` | Nuevo movimiento manual, con fecha de octubre |
| 7. Sucursales y turnos | `#sucursales` | Menú › Configuración › Sucursales y turnos |
| 8. Teléfono | `#resultado` y `#resultado-sucursal` a 375 px | Achicar la ventana |

Guardar y corregir recalcula el resultado. Al recargar la página, todo vuelve a empezar.

## Cómo se lee en el teléfono

No hay tabla para arrastrar de costado. Se ve **un mes por vez**, con botones para cambiar de mes que quedan fijos arriba. Cada renglón muestra el importe y, debajo, su %. Al tocarlo se abre «Mes a mes». Con un filtro puesto, debajo del nombre aparecen «Propio» y «Común».

## Debajo del estado

Dos cuadros que **no suman en A a F**, con los mismos números que el Inicio:

- **Propinas:** cobradas, repartidas y neto, como hoy en Resultado. Con varios meses, suma el período.
- **Ventas por medio de pago:** medio, % e importe, las columnas que hoy tiene ese cuadro en el Inicio. La pantalla Resultado de la app todavía no lo tiene.

**Entre 641 y 1180 px**, si las columnas no entran, la tabla del estado y la de aportes se deslizan de costado dentro de su cuadro, con el nombre del renglón del estado fijo. La página no se desborda.

## Diferencia con la app de hoy

**«Mis finanzas» va al final de la página en todos los anchos.** En la app es así hasta 920 px; desde 921 px flota y tapa importes y botones mientras se baja. La maqueta propone que no flote en ninguno.

## Decidido por Cristian, ya dibujado

- Personal es un renglón propio dentro de gastos fijos.
- Costo de ventas en tres renglones: Mercadería, Descartables y envases, Otros.
- En un mes sin ventas, lo común se reparte en partes iguales entre las sucursales, con un aviso que no se puede plegar.

## Para confirmar

1. **Turnos en un mes sin ventas.** Lo decidido habla de sucursales. La maqueta supone partes iguales también entre los turnos de cada una.
2. **Sin ventas en una parte.** Si un gasto es de una sucursal o de un turno que no vendió ese mes, se usa el mismo criterio de partes iguales.
3. **Mes cerrado sin ventas.** Las partes iguales dependen de cuántas sucursales hay. Si después se agrega o desactiva una, cambiaría un mes ya cerrado. Hay que fijar qué sucursales contaban en ese mes.
4. **Compras comunes.** Una compra de mercadería sin sucursal siempre da aviso. Falta decidir si se puede marcar como común a propósito.
5. **Dos porcentajes distintos.** El Inicio divide el resultado por las ventas (15,1 % en noviembre) y esta pantalla, por los ingresos netos (16,2 %). Conviene unificarlos o aclararlo.

## Qué queda afuera

- La apertura de propinas y medios de pago por sucursal o turno: con un filtro puesto, la pantalla avisa que son de todo el negocio.
- La asignación por hora al importar de Fudo: las ventas van sumadas por mes.
- Bandeja, Cierre, Mis finanzas y las demás pantallas: al tocarlas, la maqueta avisa que no están.
- `calculo.js` existe solo para que los números dibujados cierren. No es el motor de la app.

Empresas, importes y movimientos son **inventados**. Las fuentes son de licencia OFL 1.1 (ver `fuentes/LEEME.txt`). Hay una selección de capturas en `capturas/`.
