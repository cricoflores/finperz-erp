# Maqueta · Cambiar la fecha de inicio del libro (#329)

Es solo una maqueta estática para aprobar antes de programar: no toca `apps/`, `packages/`, la base, las migraciones ni los permisos. Todos los datos son inventados (Café Ejemplo, septiembre de 2026).

## Cómo verla

Abrí `index.html` en el navegador. No necesita servidor ni internet: el CSS, el JS y las fuentes de `fuentes/` son locales. Los botones de **Recorrido** llevan a cada estado (`data-ir="1"` a `"10"`); también se puede abrir directo con el hash (`index.html#5`) y en oscuro con `?tema=oscuro#3`. El botón redondo cambia claro/oscuro.

**Entrada:** el menú lateral es el de `docs/diseno/importar-fudo-pasos/` más una entrada nueva **Inicio del libro** dentro de **Configuración**. En la maqueta queda activa en todos los estados del recorrido y se muestra el libro ya abierto de Café Ejemplo. El estilo de los pasos, tablas y tarjetas reutiliza el de la pantalla real `/empezar/primer-dia` y el marco de `importar-fudo-pasos`.

## Estados

| # | Botón | Qué muestra |
|---|---|---|
| 1 | **1 · Entrada** | Inicio del libro ya abierto: fecha actual **16/09/2026** y botón **Cambiar fecha de inicio**. |
| 2 | **2 · Elegir fecha** | Paso 1: nueva fecha solo anterior (01/09/2026), explicación corta y barra de tres pasos. |
| 3 | **3 · Saldos** | Paso 2 con columnas **Antes · 16/09/2026** y **Ahora · 01/09/2026** por cuenta, capital resultante, cuenta en dólares con cotización **BNA vendedor** y confirmación de la condición fiscal. Stock recontado al 01/09/2026. |
| 4 | **4 · Stock** | El mismo paso 2 con la opción **Cargar después** elegida: stock y financiación de mercadería en $ 0,00; la apertura sigue cuadrando. Enlace para volver a la opción recontada. |
| 5 | **5 · Vista previa** | Paso 3: resumen del negocio, **Inversión en Café Ejemplo: $ 280.000,00 → $ 230.000,00**, fecha del ajuste **20/09/2026**, efectivo y banco personales sin cambios. Avisa que nada se guarda hasta confirmar. |
| 6 | **6 · Mes personal cerrado** | La misma vista previa con septiembre de 2026 cerrado en Mis finanzas: el ajuste cae el **primer día abierto, 01/10/2026**, con la fecha a la vista y el mes cerrado intacto. |
| 7 | **7 · Avisos** | Antes de confirmar: los retiros ya registrados quedan como están; si algo de esos días se anotó a mano en Mis finanzas, hay que revertirlo antes de registrarlo. |
| 8 | **8 · Bloqueo por mes cerrado** | Bloqueado si el negocio tiene un mes cerrado o listo para cerrar; explica qué hacer. |
| 9 | **9 · Bloqueo por saldos** | La inversión quedaría negativa (ejemplo: capital $ 230.000,00 y devoluciones $ 250.000,00 → −$ 20.000,00) o ya no coincidía antes del cambio; explica cómo corregir y volver a intentar. |
| 10 | **10 · Listo** | Fecha nueva **01/09/2026** y próximos pasos en orden: cargar ventas y gastos del 01/09 al 15/09 (volver a subir el mismo archivo de Fudo trae los días salteados), y después aportes y retiros. |

## Datos inventados y cuentas que cierran

- **Base del §4 del Experto:** antes del cambio, Café Ejemplo arranca el **16/09/2026** con Caja **$ 80.000,00**, Banco **$ 200.000,00** y Capital **$ 280.000,00**. Después pasa al **01/09/2026** con Caja **$ 30.000,00**, Banco **$ 260.000,00**, Proveedores **$ 60.000,00** y Capital **$ 230.000,00**. Mis finanzas: Efectivo personal **$ 100.000,00** (sin cambios), Banco personal inventado **$ 80.000,00** (sin cambios), Inversión en Café Ejemplo **$ 280.000,00 → $ 230.000,00** con ajuste de **$ 50.000,00** el **20/09/2026**.
- **Dólares:** para mostrar la cotización BNA vendedor sin alterar el capital del §4 se agregó una caja de ahorro en dólares por **USD 100,00** y un préstamo en dólares por el mismo monto. Se convierten a **BNA vendedor 15/09/2026 $ 1.040,00 = $ 104.000,00** (antes) y **BNA vendedor 31/08/2026 $ 1.020,00 = $ 102.000,00** (ahora).
- **Stock:** se agregó Mercaderías e insumos por **$ 30.000,00 → $ 35.000,00** con Financiación de mercadería por el mismo importe, para que el capital siga siendo **$ 280.000,00 → $ 230.000,00**. Con stock recontado: lo que tenés **$ 414.000,00 → $ 427.000,00**, lo que debés **$ 134.000,00 → $ 197.000,00**, capital **$ 280.000,00 → $ 230.000,00**. Con «Cargar después»: stock y financiación quedan en $ 0,00 y cierra en **$ 392.000,00 = $ 162.000,00 + $ 230.000,00**.
- **Condición fiscal:** se muestra Monotributo desde el 10/09/2026 para que la nueva fecha 01/09/2026 quede antes y aparezca la confirmación de que ya era la misma (si cambia, cambia la valuación del stock).
- **Retiro de ejemplo:** uno de **$ 20.000,00** del 10/09/2026 ya registrado como devolución, para el aviso de que queda como está.
- **Nota de definición:** el comentario del Experto trae dos juegos de números para el cambio (§5 usa Caja $ 50.000,00 y Capital $ 250.000,00; §4 usa Caja $ 30.000,00 y Capital $ 230.000,00). Se usó el **§4**, que es el que cierra en los dos libros y el que pidió el CTO.

## Qué no hace / revisión

- No navega a pantallas reales ni guarda datos; los botones de la app muestran una nota. No programa la pantalla real ni toca permisos, cuentas o asientos.
- Revisada en Chromium a 1280, 375 y 320 px, en claro y oscuro, los 10 estados, con teclado y sin desborde horizontal. No se probó en Firefox, Safari ni dispositivo real.
- **Fuentes:** las mismas locales de las maquetas anteriores (Geist Variable, Geist Mono Variable y Archivo 800; licencia SIL OFL 1.1, ver `fuentes/LEEME.txt`).
