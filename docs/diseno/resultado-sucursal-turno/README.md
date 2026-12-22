# Maqueta: resultado por sucursal y turno

Paso 3 de la ficha [#238](https://github.com/cricoflores/finperz-erp/issues/238). **Cristian la aprobó el 22/12/2026.** No toca la app. El menú es el de la maqueta [#239](https://github.com/cricoflores/finperz-erp/pull/239), ya aprobada y en `main`.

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
| 8. Cargar una compra común | `#compra-comun` | Nuevo movimiento manual, cuenta 5.1.01, Sucursal «Común a todos los locales» |
| 8. Marcar una compra como común | `#corregir-comun` | Libro diario › Cambiar en «Compra de café en grano» |
| 8. Ver las compras comunes | `#compras-comunes` | Resultado › enlace debajo del estado, o Libro diario › Sucursal «Compras comunes» |
| 9. Teléfono | `#resultado` y `#resultado-sucursal` a 375 px | Achicar la ventana |

Guardar y corregir recalcula el resultado. Al recargar la página, todo vuelve a empezar.

## Cómo se lee en el teléfono

No hay tabla para arrastrar de costado. Se ve **un mes por vez**, con botones para cambiar de mes que quedan fijos arriba. Cada renglón muestra el importe y, debajo, su %. Al tocarlo se abre «Mes a mes». Con un filtro puesto, debajo del nombre aparecen «Propio» y «Común».

## Debajo del estado

El cuadro de **propinas**: cobradas, repartidas y neto, como hoy en Resultado y con los mismos números que el Inicio. **No suma en A a F.** Con varios meses, suma el período. Con un filtro puesto, aclara que es de todo el negocio.

**Entre 641 y 1180 px**, si las columnas no entran, la tabla del estado y la de aportes se deslizan de costado dentro de su cuadro, con el nombre del renglón del estado fijo. La página no se desborda.

## Diferencia con la app de hoy

**«Mis finanzas» va al final de la página en todos los anchos.** En la app es así hasta 920 px; desde 921 px flota y tapa importes y botones mientras se baja. La maqueta propone que no flote en ninguno.

## Decidido por Cristian, ya dibujado

- Personal es un renglón propio dentro de gastos fijos.
- Costo de ventas en tres renglones: Mercadería, Descartables y envases, Otros.
- **Mes sin ventas:** partes iguales entre las sucursales y también entre los turnos de cada una, con un aviso que no se puede plegar. Vale igual para un gasto de una sucursal o de un turno que no vendió ese mes.
- **Sucursal y turno:** van en cada ingreso o gasto y se corrigen solo con el mes abierto. Con un solo local son opcionales y no dan aviso.
- **Compra común:** una compra de mercadería se puede marcar como «Común a todos los locales», al cargar o al corregir, con motivo obligatorio. Se reparte según las ventas del mes y deja de dar el aviso «Falta asignar sucursal». Cuántas hay se ve debajo del estado de resultados y en el Libro diario.
- **Un solo porcentaje:** Inicio y Resultado usan los ingresos netos (16,2 % en noviembre).

## Decidido por Cristian, para la app

- **Mes cerrado:** al cerrar se guarda qué sucursales y turnos contaban. Así, agregar o desactivar uno después no cambia un mes cerrado. La maqueta no lo guarda, porque no dibuja el cierre.

## Qué queda afuera

- La apertura de propinas por sucursal o turno.
- La asignación por hora al importar de Fudo: las ventas van sumadas por mes.
- Bandeja, Cierre, Mis finanzas y las demás pantallas: al tocarlas, la maqueta avisa que no están.
- `calculo.js` existe solo para que los números dibujados cierren. No es el motor de la app.

Empresas, importes y movimientos son **inventados**. Las fuentes son de licencia OFL 1.1 (ver `fuentes/LEEME.txt`). Hay una selección de capturas en `capturas/`.
