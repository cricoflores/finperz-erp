# Maqueta · Cuentas de compras y stock de fin de mes (#459, #508)

Es solo una maqueta estática para aprobar antes de programar: no toca la app, la base, las migraciones ni los permisos. Todos los datos son inventados (Café Ejemplo, noviembre de 2026). Aplica las reglas del Experto Contable y la definición del Arquitecto que están en la ficha.

## Cómo verla

Abrí `index.html` en el navegador. No necesita servidor ni internet. Arranca en el Inicio de la app. Los botones de **Recorrido** llevan a cada estado (`data-ir="0"` a `"22"`); también se abre directo con el hash (`index.html#8`) y en oscuro con `?tema=oscuro#8`. Los botones de la pantalla funcionan: se puede crear Hielo, contar y ver el costo sin usar el Recorrido.

## Estados

Del 1 al 12 son los mínimos de la ficha, con su misma numeración. Del 13 al 18 salen de las reglas del Experto. Del 19 al 22, y el 15 actualizado, son de la #508.

| # | Botón | Qué muestra |
|---|---|---|
| 0 | **Inicio** | El Inicio, con el aviso de stock sin contar y las dos entradas. |
| 1 | **Plan de cuentas** | La entrada «Agregar cuenta de compras o gastos» y qué se paga con cada cuenta de egresos. |
| 2 | **Elegir qué pagás** | «¿Qué estás pagando?» con seis opciones. Indica qué cuentas ya están para comisiones de apps y gastos del banco, y que una heladera va aparte. |
| 3 | **¿Lleva stock?** | Hielo, con stock y con lo que había al empezar el mes. |
| 4 | **Resumen con stock** | Las dos cuentas que se van a crear, unidas. |
| 5 | **Resumen sin stock** | Una sola cuenta: toda la compra va al costo del mes. |
| 6 | **Gasto sin stock** | Fumigación, en Administrativo: no pregunta por stock. |
| 7 | **Cuentas creadas** | El plan con Compras - Hielo y Stock - Hielo, y su tipo a la vista. |
| 8 | **Stock de fin de mes** | Lo que había, lo que se compró y un casillero en pesos por cuenta. Incluye la mercadería general y avisa que falta contar, sin decir que frena el cierre. |
| 9 | **Costo calculado** | El costo por cuenta y el total de las cuentas con stock, antes de guardar. |
| 10 | **Conteo que no cierra** | Hielo con $ 75.000,00 cuando no puede quedar más de $ 60.000,00: «Revisá el conteo o faltan compras». |
| 11 | **Cuenta que ya existe** | Ponerle tipo a Alquiler de depósito, sin mover la cuenta, sus números ni su lugar en el Resultado. |
| 12 | **Nombre repetido** | «hielo» cuando ya existe Compras - Hielo. |
| 13 | **Stock guardado** | El costo guardado y cómo corregir el conteo con el mes abierto. |
| 14 | **Casillero vacío** | Vacío no es cero: si no quedó nada, se escribe 0. |
| 15 | **Pasar a llevar stock** | Café en grano empieza a llevar stock. Pregunta desde qué mes y propone el más viejo sin cerrar (#508). |
| 16 | **Había y no se cargó** | Había stock que nunca se registró: se frena y se resuelve a mano. |
| 17 | **Detalle con stock** | La cuenta de compras y su cuenta de stock. |
| 18 | **Solo lectura** | El plan sin la entrada para crear. |
| 19 | **Desde qué mes** | Cervezas: «¿Desde qué mes contamos el stock?», con noviembre propuesto y diciembre como alternativa, y después «¿Cuánto había al empezar noviembre?». |
| 20 | **Resumen con el mes** | Las dos cuentas y el mes elegido, antes de confirmar. |
| 21 | **Compras de un mes anterior** | Café en grano desde diciembre: avisa que las compras de noviembre quedan enteras como costo. Cuánto había arranca sin marcar, como al cambiar el mes. |
| 22 | **Falta contar noviembre** | Cervezas desde diciembre, con stock en Mercaderías e insumos: se frena hasta contar noviembre o elegir noviembre. |

## Desde qué mes se cuenta (#508)

- En los estados 15 y 19 a 22 es 5 de diciembre de 2026, noviembre sigue abierto y octubre está cerrado. Los demás siguen con un solo mes abierto y no cambian.
- **Con un solo mes abierto no se pregunta:** en lugar de las opciones se lee el mes como texto, «Contamos el stock desde diciembre 2026».
- Se ofrecen todos los meses abiertos, del más viejo al mes en curso. Los cerrados no aparecen.
- Al cambiar el mes se borra lo que se había respondido sobre cuánto había: es otra fecha.
- El aviso del estado 21 sale solo en una cuenta que ya existe y tiene compras en un mes abierto anterior al elegido. Una cuenta nueva todavía no tiene compras.
- Con diciembre elegido y noviembre abierto, bajo la pregunta se lee «Si te quedaba algo de las compras de noviembre, elegí noviembre: se descuenta cuando contás».
- El pase desde Mercaderías e insumos se frena mientras el mes anterior siga abierto y sin conteo al día. «No había nada» pasa sin freno. Con noviembre contado, el pase no puede superar lo que se contó.
- **Al corregir un conteo después de un pase** vale el mismo control, y no está dibujado: ningún conteo puede dejar Mercaderías e insumos en negativo en la fecha de un pase posterior. Texto: «Ya pasaste $ 50.000 a otra cuenta el 1/12: en Mercaderías e insumos no puede haber quedado menos. Revisá el conteo. Si está bien, el pase se corrige a mano».
- No están dibujados el conteo ya guardado que pasa a «Revisar» ni el rechazo si el mes se cierra mientras tanto: son reglas de la ficha.

Ejemplo de los estados 19 y 20, inventado. Se puede seguir con los botones hasta el costo:

| Cuenta | Había | + Compraste | − Quedó | = Costo |
|---|---:|---:|---:|---:|
| Mercaderías e insumos | $ 150.000,00 | $ 0,00 | $ 130.000,00 | $ 20.000,00 |
| Cervezas | $ 50.000,00 | $ 120.000,00 | $ 70.000,00 | $ 100.000,00 |

Mercaderías e insumos sumaba $ 200.000,00: $ 50.000,00 pasan a Stock - Cervezas.

## Datos inventados

| Cuenta | Había | + Compraste | − Quedó | = Costo |
|---|---:|---:|---:|---:|
| Mercaderías e insumos | $ 390.000,00 | $ 1.200.000,00 | $ 350.000,00 | $ 1.240.000,00 |
| Leche | $ 0,00 | $ 80.000,00 | $ 10.000,00 | $ 70.000,00 |
| Hielo | $ 10.000,00 | $ 50.000,00 | $ 5.000,00 | $ 55.000,00 |
| **Total** | **$ 400.000,00** | **$ 1.330.000,00** | **$ 365.000,00** | **$ 1.365.000,00** |

- Mercaderías e insumos arranca en $ 400.000,00. Al crear Hielo, $ 10.000,00 pasan de ahí a Stock - Hielo: el total no cambia.
- El ajuste es solo quedó menos había: $ 365.000,00 − $ 400.000,00 = − $ 35.000,00. El costo pasa de $ 1.330.000,00 (las compras) a $ 1.365.000,00.
- Para poder seguir el recorrido, cualquier cuenta con stock creada a mano recibe $ 50.000,00 de compras del mes, y Café en grano recibe $ 300.000,00 al pasar a llevar stock.

## Cómo se comprobó

Abierta en Chromium a 1280 y 390 px, en claro y oscuro: los 19 estados sin desborde horizontal, errores de consola, pedidos de red ni ids repetidos, y con contraste de texto de 4,5:1 o más dentro del contenido. Se miraron las capturas. También se hizo con botones el recorrido completo: crear Hielo, casillero vacío, conteo de más, final de $ 14.000,00 (costo $ 46.000,00), final de $ 5.000,00 (costo $ 55.000,00) y guardar. Con teclado se probó elegir el tipo y seguir. `node --check` y `git diff --check` sin errores.

Con la #508 se repitió a 390 y 1280 px, en claro y oscuro: los 23 estados sin desborde, errores, pedidos de red ni ids repetidos. El contenido de los estados 0 a 14 y 16 a 18 es idéntico al aprobado. Se siguió Cervezas con los botones hasta sus costos de $ 100.000,00 y $ 20.000,00, el cambio a diciembre en Café en grano, y el freno: contar noviembre lo levanta y «No había nada» no lo activa. No se volvió a medir el contraste.

No se probó en Firefox, Safari, un teléfono real ni con lector de pantalla. No se corrieron las pruebas de la app porque solo cambia documentación.

## Dudas de criterio

Las cuentas nuevas de Comercial se dibujaron en 5.3, con el renglón «Comercialización» del Resultado, y las de Bancario y financiero en 5.5, con «Intereses y costos financieros».

1. **¿En pesos o por cantidad?** Está dibujado en pesos, un casillero por cuenta, como recomendó el Experto.
2. **¿Se puede cerrar el mes sin contar el stock?** La maqueta avisa que falta contar y que, mientras tanto, el costo es solo lo comprado. No promete que el cierre se frene.

Ya resueltas en la revisión:

- **Gastos extraordinarios (5.7.01)** queda «Sin clasificar»: ya tiene su renglón en el Resultado.
- **Descartables y envases (5.1.02)** puede llevar stock, como las demás cuentas de 5.1.
- **«Compras - Hielo»** se llama así también sin stock, para poder sumarlo después sin renombrar. Una cuenta que ya existe, como Café en grano, conserva su nombre.
- **El stock de fin de mes** va dentro de Cierre del mes, con un acceso desde el Inicio.
- **Comisiones de apps y gastos del banco** no llevan cuenta nueva: se usan 5.3.05 y 5.3.06, que van a otro renglón del Resultado.

De la #508, [resueltas por el Experto Contable](https://github.com/cricoflores/finperz-erp/issues/508#issuecomment-8186549224):

- **Lo que quedó de compras que ya son costo.** La duda: si se elige diciembre y quedó café comprado en noviembre, no está en Mercaderías e insumos ni es «No había nada»; ¿se resuelve a mano o se pide elegir noviembre? **Regla:** se elige noviembre, sin asiento especial; se descuenta al contar. «Había, pero nunca se cargó» sigue frenando y queda para stock anterior al mes más viejo abierto.
- **Elegir diciembre sin haber contado noviembre.** La duda: lo que hay en Mercaderías e insumos es provisorio y el conteo puede dejarlo por debajo de lo que se pasó; ¿se permite, se avisa o se frena? **Regla:** se frena solo el pase desde Mercaderías e insumos mientras el mes anterior esté abierto y sin conteo al día. «No había nada» pasa.

El importe con IVA o sin IVA, según el negocio sea monotributista o responsable inscripto, se valida con la norma antes de programar. La pantalla es la misma.

## Fuentes

Las fuentes locales de `fuentes/` son las mismas de las otras maquetas (SIL OFL 1.1; ver `fuentes/LEEME.txt`).
