# Cómo contribuir a FINPERS ERP

¡Gracias por querer sumar! FINPERS ERP es un ERP de código abierto, AI first, pensado para pymes argentinas.

## Antes de empezar
- **Licencia:** el proyecto se publica bajo **AGPL-3.0** (ver [`LICENSE`](LICENSE)). Todo lo que aportes se publica bajo esa licencia.
- **Acuerdo de contribución (CLA):** para que aceptemos tu aporte tenés que **firmar el CLA** una sola vez. El borrador está en [`docs/arquitectura/cla.md`](docs/arquitectura/cla.md). *Hoy es un borrador en revisión legal: hasta que se publique la versión final no aceptamos aportes de código de personas externas al equipo.*
- **Estado del proyecto:** estamos en una etapa temprana (análisis y diseño). Antes de escribir código, abrí un *issue* para charlar la idea.

## Cómo aportar
1. Abrí un *issue* contando qué querés cambiar y por qué.
2. Hacé un *fork* o una rama nueva (nunca trabajes directo sobre `main`).
3. Hacé tus cambios en commits chicos y con mensajes claros.
4. Abrí un *pull request* contra `main` explicando qué cambia. En el primer PR vas a tener que aceptar el CLA.
5. Alguien del equipo lo revisa; las decisiones importantes las aprueba el dueño del proyecto.

## Reglas
- **Escribí en español** (rioplatense, claro y directo) en documentación, issues y PRs.
- **Nada de datos reales** de clientes ni de empresas: ni montos, ni CUIT, ni nombres de empleados. Usá ejemplos inventados.
- **Código ajeno:** solo se puede incorporar código con licencia compatible (por ejemplo MIT, Apache-2.0, GPL-3.0 o AGPL-3.0), conservando sus avisos de autoría y aclarándolo en el PR. **No copies código de Bigcapital ni de ERPNext**, aunque su licencia lo permita: el núcleo lo escribimos nosotros (decisión D-002 en [`docs/decisiones.md`](docs/decisiones.md)).
- Si usás herramientas de IA para escribir código, revisalo vos y hacete responsable de lo que aportás, igual que si lo hubieras escrito a mano.

## Seguridad
Si encontrás una vulnerabilidad, **no abras un issue público**: escribile al equipo por privado (el canal se va a publicar junto con el repositorio).
