# Aconpy
- **Link:** https://aconpy.com
- **Tipo:** producto (SaaS)
- **Licencia:** propietario / SaaS. Abono por plan, con líneas separadas de Sueldos, Contabilidad y Estudio Pro; los precios están en aconpy.com (sección "planes"). Tiene un beneficio para matriculados del CPCECABA. No se puede reutilizar código.
- **Analizado por:** Experto Funcional — 2026-11-29

> **Sobre el nombre:** Cristian lo escribió "Aconply". No existe un producto con ese nombre. El más parecido, y casi seguro el que quiso decir, es **Aconpy**: sistema contable y de sueldos para contadores.
> Lo marcado **(confirmado)** sale de material del proveedor o del Consejo; lo marcado **(a confirmar)** no lo verifiqué.

## Qué es
Se presenta como "sistema contable y de liquidación de sueldos diseñado por y para contadores". Tiene tres líneas: Sueldos, Contabilidad y **Estudio Pro**, que sirve para planificar las tareas y los vencimientos del estudio **(confirmado)**. También dice que tiene IA integrada en sus procesos, no por integraciones externas **(confirmado como afirmación del proveedor, no verificado en uso)**.

### (a) Cobertura de lo argentino
| Tema | Cobertura |
|---|---|
| Factura electrónica ARCA | **(a confirmar)**: está orientado a registrar, no a facturar. |
| IVA / libro IVA digital | **(a confirmar)**: es lo esperable en un sistema contable para estudios. |
| Percepciones y retenciones | Retención de Ganancias de cuarta categoría (sueldos) automática **(confirmado)**. IIBB y SIRCREB **(a confirmar)**. |
| Sueldos y F.931 | Liquidación, cargas sociales y libro de sueldos digital **(confirmado)**. F.931 **(a confirmar, aunque es lo esperable)**. Sueldos es su línea más fuerte. |
| Ajuste por inflación | Publica los índices mes a mes en su blog. Que lo calcule el sistema **(a confirmar)**. |
| Multimoneda / USD | **(a confirmar)**. |

### (b) Plan de cuentas, asientos y cierre
- Contabilidad clásica de estudio: plan de cuentas, asientos, mayores, balance **(a confirmar en detalle)**.
- Probablemente arme el asiento de sueldos desde la liquidación **(a confirmar)**.

### (c) Conciliación bancaria y de tarjetas
No encontré conciliación bancaria ni de tarjetas.

### (d) Integración con punto de venta tipo Fudo
No tiene. No es su público.

### (e) Para quién es
Para **estudios contables**, sobre todo los que liquidan sueldos de muchos clientes. No sirve como sistema de gestión diario para una pyme.

## Qué tomar (ideas, módulos, patrones, UX)
- **Sueldos de punta a punta**: liquidación, cargas, cuarta categoría, libro de sueldos digital. Es el piso de lo que tiene que saber hacer el módulo de sueldos de FINPERS, aunque en la v1 de Raus quizá solo haga falta el devengado.
- **Agenda de vencimientos del estudio** (Estudio Pro). Sirve para una futura "vista contador" de FINPERS.
- Avisa que "IA dentro del proceso" ya es un argumento de venta en el mercado argentino. FINPERS no va a ser el único que lo diga, así que tiene que mostrarlo funcionando.

## Qué no tomar / riesgos
- Está pensado para el contador que procesa datos de terceros después de que pasaron, no para el que opera el negocio en el día a día.
- Las afirmaciones sobre IA son comerciales y no las pude comprobar.

## Relevancia para la v1 de Raus: **baja-media**
Sirve de referencia para el módulo de sueldos. Para el cierre mensual de Raus no aporta mucho más.

**Qué le falta para cerrar un mes de Raus sin planillas:** prácticamente todo lo operativo: ventas y gastos de Fudo, caja, conciliación bancaria y de tarjetas, pasivos en USD, controles. Lo único que cubriría bien es la liquidación de sueldos; la conciliación de SUELDOS A PAGAR por empleado contra lo pagado quedaría **(a confirmar)**.

## Fuentes
- [Beneficio Aconpy – CPCECABA](https://consejo.org.ar/storage/attachments/Beneficio%20Aconpy.pdf-JSui1ZaT6w.pdf)
- [Aconpy e IA – Blog del Contador](https://blogdelcontador.com.ar/news-46465-aconpy-el-primer-y-unico-sistema-contable-argentino-que-implemento-ia-en-sus-procesos)
- [¿Cuál es el sistema de sueldos más completo? – Blog del Contador](https://blogdelcontador.com.ar/cual-es-hoy-el-sistema-de-sueldos-mas-completo-y-eficiente-de-argentina)
- [Índices de ajuste por inflación abril 2025 – blog de Aconpy](https://blog.aconpy.com/2025/05/15/ajuste-por-inflacion-contable-e-impositivo-indices-abril-2025/)
- [Planificación para estudios – Contadores en Red](https://contadoresenred.com/que-es-un-sistema-de-planificacion-para-estudios-contables-y-por-que-es-clave-hoy-en-dia/)
