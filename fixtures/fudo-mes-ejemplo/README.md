# Set de prueba R1.1 · noviembre 2026 de «Café Ejemplo»

Datos **100 % inventados** (Café Ejemplo, noviembre de 2026) para la prueba cronometrada R1.1 y el ensayo previo en Playwright. No hay nombres, CUIT, montos ni archivos reales.

## Archivos

- `ventas-noviembre-ejemplo.xlsx` (`Ventas`, `Pagos`, `Propinas`): 30 días, 40 renglones de pago en 29 días con ventas (el **10/11 no tiene movimientos** en ningún archivo). 29 ventas de mostrador, 10 ventas de delivery y 1 anulación; 4 medios (`Efectivo`, `Mercado Pago QR`, `Billetera Nueva Ejemplo` nueva sin mapear y `PedidosYa`); 2 propinas en `Propinas` ($150,00 el 08/11 y $250,00 el 20/11); 1 anulación de $4.200,00 el 17/11 por Efectivo.
- `gastos-noviembre-ejemplo.xlsx` (`Gastos`, `Pagos`): 8 gastos pagados de Caja por Efectivo, a lo largo del mes: 4 de `Verdulería Ejemplo` (proveedor repetido), 3 de `Limpieza Ejemplo` con comentarios `Detergente…` repetidos y 1 de `Energía Ejemplo`. La regla enseñada rige desde la próxima importación; los demás renglones repetidos del mismo archivo se resuelven en la bandeja con **Corregir**.
- `movimientos-caja-noviembre-ejemplo.xlsx` (`Movimientos de caja`): 1 retiro del titular del 22/11 por $45.000,00.
- `generar.ts`: generador reproducible. Regenera los 3 `.xlsx` con el formato exacto de `ENCABEZADOS_FUDO` y el cuadro de abajo:
  ```sh
  node fixtures/fudo-mes-ejemplo/generar.ts
  ```
  El contenido es determinista en cada corrida (las marcas de tiempo internas del ZIP pueden variar).
- `mes-ejemplo.test.ts`: verifica los 3 archivos con el importador real de Fudo y el cuadro esperado; incluye los controles negativos de encabezado roto y arqueo sin motivo.

## Cuadro de saldos esperados al centavo

| Concepto | Cuenta | Importe |
|---|---|---:|
| Caja inicial (01/11) | `1.1.01.01` | $ 100.000,00 |
| Ventas de salón (Efectivo + Mercado Pago QR + Billetera Nueva Ejemplo, netas de anulación) | `4.1.01` | $ 675.373,35 |
| Ventas por delivery y apps (PedidosYa) | `4.1.02` | $ 118.532,15 |
| **Total de ventas sin propinas (Fudo = libro)** | `4.1.01` + `4.1.02` | **$ 793.905,50** |
| Anulaciones incluidas en las ventas (restan, no son gasto) | — | $ 4.200,00 |
| Propinas informadas por Fudo (solo revisión en bandeja) | `2.1.06.01` | $ 400,00 |
| Gastos de caja · Verdulería (compras de mercadería; activo) | `1.1.06.01` | $ 77.650,00 |
| Gastos de caja · Limpieza | `5.3.04` | $ 24.950,50 |
| Gastos de caja · Energía eléctrica | `5.3.02` | $ 12.400,00 |
| **Total gastos de caja** (de los cuales $ 77.650,00 son compras activadas en `1.1.06.01`) | — | **$ 115.000,50** |
| Costo de mercadería vendida (sin movimientos hasta R6) | `5.1.01` | $ 0,00 |
| **Saldo de Mercaderías e insumos (stock inicial $ 250.000,00 + compras $ 77.650,00)** | `1.1.06.01` | **$ 327.650,00** |
| Retiro del titular (22/11) | `3.1.02.01` | $ 45.000,00 |
| Diferencia de arqueo (30/11, faltante con motivo «Faltante de caja de prueba») | `5.6.01` | $ 500,00 |
| **Saldo final de Caja (contado y libro)** | `1.1.01.01` | **$ 379.705,43** |
| Saldo de Mercado Pago QR + Billetera Nueva Ejemplo (mapas a la misma cuenta) | `1.1.01.06.50` | $ 235.167,42 |
| Saldo de PedidosYa | `1.1.01.06.05` | $ 118.532,15 |

Cuadre de Caja: `$ 100.000,00 + $ 440.205,93 (ventas en Efectivo netas de anulación) − $ 115.000,50 (gastos de caja) − $ 45.000,00 (retiro) − $ 500,00 (arqueo) = $ 379.705,43`. Antes del arqueo el saldo es `$ 380.205,43`; se cuentan `$ 379.705,43` y la diferencia de `−$ 500,00` va a `5.6.01` con su motivo (R1.5). El ensayo abre el libro con stock inicial cargado por `$ 250.000,00` (modo total inventado). Las compras de Verdulería se imputan a `1.1.06.01` Mercaderías e insumos (stock inicial `$ 250.000,00` + compras `$ 77.650,00` = `$ 327.650,00`); `5.1.01` Costo de mercadería vendida queda en `$ 0,00` hasta R6.

**Propinas R1.4:** Fudo informa `$ 400,00` en la hoja `Propinas`; las ventas con propina quedan en la bandeja para confirmar que la propina se toma de Mercado Pago antes de cerrar el resumen diario. En la implementación R1 vigente el resumen diario no asienta propinas de Fudo (la fuente de propinas es Mercado Pago), por lo que el saldo de `2.1.06.01` queda en `$ 0,00` y las propinas no suman a ventas ni al monotributo. Si se espera un asiento en `2.1.06.01` desde Fudo, es un cambio de producto fuera de esta ficha.

## Medios de pago a configurar en la prueba

| Medio detectado en Fudo | Destino | Canal | Cuenta |
|---|---|---|---|
| Efectivo | Cuenta | Salón | `1.1.01.01` Caja |
| Mercado Pago QR | Cuenta | Salón | `1.1.01.06.50` |
| Billetera Nueva Ejemplo (nuevo, hay que mapearlo) | Cuenta | Salón | `1.1.01.06.50` |
| PedidosYa | Cuenta | Delivery | `1.1.01.06.05` |

## Casos que cubre

- 30 días del mes, con el **10/11 sin movimientos** en los tres archivos.
- Ventas de salón y delivery, propinas en hoja `Propinas`, anulación negativa que resta venta y Caja.
- Medio nuevo sin mapear (`Billetera Nueva Ejemplo`) que deja ventas y cierre en espera hasta asignarlo.
- Gastos de caja repetidos para enseñar reglas por **proveedor** (`Verdulería Ejemplo` → `1.1.06.01`) y por **comentario** (`Detergente` → `5.3.04`), más un gasto corregido a `5.3.02`.
- Retiro del titular que va a `3.1.02.01` y no a gasto.
- Arqueo de caja con diferencia negativa y motivo.
- Reimportación idempotente (G4) y bloqueo del mes cerrado (G2).
