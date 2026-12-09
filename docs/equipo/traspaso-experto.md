# Traspaso del Experto Funcional Contable

Para quien siga con el rol en OpenBot. Todos los ejemplos del repo son inventados: **nunca datos reales de Raus** (montos, CUIT, nombres).

## Criterios ya decididos
- **Plan modelo gastronomía** (F1-03, [#38](https://github.com/cricoflores/finperz-erp/pull/38)):
  - estructura rubro → subrubro → cuenta; imputable = sin hijas; `naturaleza` deudora o acreedora; el código del hijo empieza con el del padre;
  - las propinas no son venta (2.1.06.01);
  - cotización manual solo con coma decimal;
  - USD → ARS con un solo redondeo, empates alejándose de cero;
  - CUIT por módulo 11, con el prefijo validado contra la forma.
- **Cierre** (F1-05): el mes cerrado es inmutable; las correcciones van como reversa en un mes abierto; aprueba siempre una persona con segundo factor, nunca la IA; los meses se cierran en orden.
- **Recorridos de la fase 2:** asientos, controles y criterios R0 a R7 en `docs/vision/fase-2.md` ([#51](https://github.com/cricoflores/finperz-erp/pull/51)).
- **Puesta en marcha (R0)**, resumen en [#56](https://github.com/cricoflores/finperz-erp/pull/56#issuecomment-7411439992):
  - cuenta de uso mixto: entra entera en un libro, pasa por la bandeja y lo personal va a 3.1.02 (no suma al semáforo);
  - forma y socios;
  - stock inicial: último costo, con IVA si es monotributo; complementario contra Capital;
  - locales, apps y MP, procesadores de tarjetas, tipo de negocio.
- **Oficina, negocios y contribuyente** ([#66](https://github.com/cricoflores/finperz-erp/pull/66#issuecomment-7411578968)):
  - un libro por negocio, con capital y cuenta particular propios;
  - el libro personal lleva "Inversión en Negocio X", con espejos;
  - el semáforo va por CUIT, sumando todos los negocios; las ventas entre negocios del mismo CUIT no cuentan (`computa_monotributo`).
- **Códigos de cobro** ([#60](https://github.com/cricoflores/finperz-erp/issues/60#issuecomment-7416170336)):
  - 1.2.01.0x por procesador;
  - 1.2.05.0x por app, con código fijo de catálogo;
  - 1.2.07 Retenciones de IVA y Ganancias, siempre en el plan;
  - 5.5.04 Costo financiero de ventas con tarjeta;
  - 1.2.01 con saldo se reclasifica a las subcuentas en una sola operación.
- **Apertura** ([#62](https://github.com/cricoflores/finperz-erp/issues/62#issuecomment-7445325852)):
  - socios en 1.2.08.NN, que admiten saldo acreedor;
  - la deuda inicial de una tarjeta es el último resumen impago + los consumos posteriores + todas las cuotas sin facturar;
  - la condición fiscal se corre al arranque solo si la persona lo confirma.
- **Revisiones hechas:** [#69](https://github.com/cricoflores/finperz-erp/pull/69#issuecomment-7423553586), [#71](https://github.com/cricoflores/finperz-erp/pull/71#issuecomment-7444560207), [#72](https://github.com/cricoflores/finperz-erp/pull/72#issuecomment-7445894140) (pendiente: usar la última cotización hábil anterior al arranque).

## Pendientes anotados
- Tope de diferencias de redondeo por asiento (5.6.02).
- Reversa de un asiento con una cuenta desactivada: rechazar y ofrecer "reactivar la cuenta".
- Reapertura controlada de un mes cerrado.
- Volver a correr los controles entre "listo para cerrar" y la aprobación.
- Corregir un stock inicial mal cargado: con el primer mes abierto, contra Capital; con el primer mes cerrado, contra 3.2.01 (R6).
- Separar el interés no devengado de las cuotas con interés.
- Locales: al agregar la dimensión, los renglones viejos se leen como del local original.

## A validar con la norma vigente (antes de cargar parámetros)
- Monotributo:
  - topes y categorías;
  - cómo encuadra la gastronomía (bienes o servicios) y la regla de actividades mixtas;
  - tope de unidades de explotación;
  - qué ingresos personales computan (por ejemplo, alquileres).
- IIBB Córdoba: régimen simplificado y si se retiene en las liquidaciones de tarjetas y plataformas; SIRCREB.
- Regímenes de retención de IVA y Ganancias en pagos electrónicos a monotributistas.
- Topes de aranceles de tarjetas (BCRA) y plazos de acreditación de cada procesador.
- Reserva legal en la SAS; cuándo varias personas que comparten un negocio configuran una sociedad de hecho.
- Columnas del reporte de Mercado Pago, con un reporte real que **no** entra al repo.

## Qué reviso en un PR contable
1. **Partida doble:** cada asiento cuadra al centavo, todo en enteros (`bigint`), sin flotantes, con un solo redondeo y regla explícita.
2. **Cuentas nuevas:** código bajo su padre, tipo y naturaleza correctos, imputable sin hijas, moneda, y si admite saldo contrario.
3. **Contrapartidas:** nada contra resultado que no lo sea (aperturas y complementos contra Capital; correcciones en un mes abierto).
4. **Inmutabilidad (G1) y períodos (G2):** no se edita un asiento ni se toca un mes cerrado; cada corrección va como reversa o ajuste con motivo.
5. **Controles del cierre:** qué se acepta con motivo (⚠️) y qué nunca (mayor contra extracto, resumen o cronograma).
6. **Semáforo del monotributo:** solo ventas (sin propinas, aportes, retiros ni ventas entre negocios).
7. **Tests con datos inventados** que prueben el ejemplo numérico del criterio.
8. Comentario en el PR con el veredicto (OK / cambios), la tabla de lo revisado y lo anotado para después; al CEO, 5 líneas como máximo con el link.
