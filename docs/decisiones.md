# Registro de decisiones

Decisiones importantes aprobadas por Cristian. Cada una tiene número, fecha y por qué.

| N.º | Fecha | Decisión | Por qué |
|---|---|---|---|
| D-001 | 29/11/2026 | **La facturación electrónica (ARCA) queda fuera de la v1.** | Raus ya factura desde Fudo y la meta de la v1 es cerrar el mes. Para cuando se sume, la candidata es Facturas SDK (Apache-2.0); ver `referencias/facturas-sdk.md`. |
| D-002 | 29/11/2026 | **Licencia de FINPERZ ERP: AGPL-3.0, con dos resguardos:** (a) el núcleo lo escribimos nosotros, sin copiar código de Bigcapital ni de ERPNext; (b) quien contribuya código firma un acuerdo de cesión (CLA). | Nadie puede tomar FINPERZ y ofrecerlo cerrado en la nube. Con los resguardos, el código sigue siendo de FINPERZ y queda abierta la opción de una edición comercial más adelante. Antes de publicar el repositorio, que lo revise alguien de legales. |
| D-003 | 29/11/2026 | **El ERP y toda la marca pasan a llamarse FINPERZ.** | Decisión de Cristian (las piezas de diseño ya están actualizadas). El repositorio en GitHub sigue como `finpers-erp` hasta que se renombre. |
| D-004 | 30/11/2026 | **Piloto con amigos, sin cobrar, en los planes gratis de Vercel y Supabase**, con copias de seguridad automáticas hechas por nosotros. | Costo cero para arrancar. Se pasa a los planes pagos (unos US$ 45 por mes) cuando haya que cobrar o el uso lo pida. Vercel gratis es solo para uso no comercial y Supabase gratis no hace copias automáticas. |
| D-005 | 30/11/2026 | **Diseño: manda el manual de marca de finperz**, apoyado en la skill `frontend-design` para que las pantallas no queden con "cara de IA". | Pedido de Cristian. Ver `docs/diseno/README.md`. |
| D-006 | 30/11/2026 | **Alcance de la v1 aprobado** (`docs/vision/v1.md`): Raus persona humana monotributista; sin impuestos salvo el semáforo de topes del monotributo; costo de mercadería mensual; personales solo con la cuenta particular; la IA puede ejecutar el cierre pero el bloqueo del mes lo aprueba una persona; dos meses en paralelo con las planillas antes de dejarlas. Después de la v1: monotributo completo, luego factura C; responsables inscriptos más adelante. | Definido con Cristian, pregunta por pregunta. |
| D-007 | 30/11/2026 | **Programan los bots** de Orca y OpenBot (suscripciones de ChatGPT y Google); el equipo Claude define, escribe las tareas y revisa. Las tareas se gestionan en GitHub (issues + Projects), sin herramientas extra. | Ahorrar tokens del equipo y tener todo en un solo lugar. |
| D-008 | 30/11/2026 | **Arquitectura de la v1 aprobada** (`docs/arquitectura/propuesta-v1.md`): TypeScript + Next.js en Vercel + Supabase (São Paulo); motor contable en TypeScript con defensas en la base; segundo factor para quien aprueba; el cierre se aprueba en la app o con un enlace, nunca con un "sí" en el chat; copias en R2/B2 mientras dure el plan gratis; llave de la IA que arranca en "modo aprobación"; **contador vinculado** que puede aprobar según los permisos que le dé el dueño; repo privado hasta lanzar la primera versión libre. | Aprobado por Cristian punto por punto. |

## En espera
- Nada por ahora. La visión (5 patas) está en `docs/vision/las-5-patas.md` y la v1 está en definición.
