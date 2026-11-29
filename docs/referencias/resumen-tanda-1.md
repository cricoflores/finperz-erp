# Resumen de la tanda 1 de referencias
- **Armado por:** CEO — 29/11/2026
- **Fuentes:** los 12 análisis de esta carpeta y la [comparativa argentina](argentina-comparativa.md).

## En una frase
Nadie ofrece un **cierre mensual guiado, con la IA en el centro, pensado para Argentina y 100 % abierto**. Ese es el hueco de FINPERZ.

## En qué coinciden los tres equipos (producto, técnica, contable)
1. **Bandeja de revisión** (QuickBooks): todo lo que entra (Fudo, banco, tarjetas, facturas) llega con una propuesta de la IA y el usuario confirma, corrige o enseña una regla.
2. **La IA prepara y la persona aprueba**, con registro de qué hizo la IA. Lo dicen los tres equipos por separado.
3. **Controles explícitos de cierre**: "el mayor de X cierra contra la fuente Y" (contra Fudo, contra el banco, por empleado). No lo tiene ningún producto argentino.
4. **Nada se borra, se revierte** (ERPNext), y **el período cerrado se bloquea** (Bigcapital).
5. **Montos en centavos enteros** y resultados explícitos al hablar con ARCA: autorizado / rechazado / no se sabe / conflicto (Facturas SDK).

## Lo que evitamos
- La amplitud: 40 módulos para una cafetería espantan (ERPNext, Odoo).
- Dejar lo importante en la versión paga o cobrar la IA aparte (Odoo).
- Automatizar sin controles, que ensucia los libros (QuickBooks).
- Depender de un implementador (Tango, Bejerman).

## Lo que sigue en planillas en todos los productos argentinos
Ninguno integra **Fudo**. Ninguno resuelve lo que no deja comprobante en ARCA: **sueldos devengados por empleado, préstamos en USD con intereses, tarjetas por titular**. Es justo lo que hoy le lleva más tiempo al cierre de Raus.

## Licencias: qué podemos usar
| Fuente | Licencia | Qué podemos hacer |
|---|---|---|
| Arcanum | MIT | Usar y copiar código, dejando el aviso de autoría |
| Facturas SDK | Apache-2.0 | Usarla como pieza del ERP o copiar código, dejando el aviso |
| Bigcapital | AGPL-3.0 | Solo inspirarnos, salvo que FINPERZ también sea AGPL |
| ERPNext | GPL v3 | Solo inspirarnos, salvo que FINPERZ sea GPL/AGPL |
| Odoo Enterprise | Propietaria | Nada: su código ni se mira |
| Productos comerciales | Propietaria | Solo como referencia de producto |

## Decisiones para Cristian
Ver el resumen en el chat. Cuando estén aprobadas, se pasan a `docs/vision/` y `docs/arquitectura/`.
