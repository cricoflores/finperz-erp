# Traspaso del Arquitecto (CTO)

Para quien siga revisando la arquitectura de FINPERZ. Una página: cómo reviso, qué queda pendiente y dónde está cada decisión.

## Cómo reviso un PR
1. **Leo el issue y la ficha** (criterios del #57 o del issue de la ficha) y la decisión que aplica (abajo).
2. **Lo corro, no solo lo leo.** Uso Supabase local (`pnpm db:start`, después `supabase db reset` con la rama del PR) y corro `pnpm test`. Si toca pantallas, también `pnpm build` y `pnpm test:acceso`. Antes de un reset, la base local puede tener migraciones de otra rama.
3. **Controles negativos propios.** En la migración del PR saco cada protección nueva: el trigger, el check o la condición de la función. Reseteo, corro la suite completa y **tiene que ponerse en rojo**. Si sigue verde, la prueba no demuestra nada y es un bloqueo. La protección puede estar probada en otro archivo (g5, asientos, periodos): por eso corro la suite completa y no solo el archivo nuevo.
4. **Combino con los PR abiertos** (`git merge --no-commit`) y corro las pruebas: dos PR verdes por separado pueden romper `main` juntos (pasó con #69 y #70).
5. **Checklist por garantía:**
   - **G1:** nada edita ni borra asientos ni renglones. Lo que no se puede revertir (reclasificación, complemento de stock, apertura) tiene su trigger.
   - **G2:** el período cerrado no acepta asientos. Solo una persona con `aprobar_cierre` y aal2 aprueba; la IA nunca.
   - **G3:** una sola operación por `ejecutar_comando`, con cuadre diferido y sin red dentro de la transacción (los correos van por cola).
   - **G4:** clave de idempotencia en cada escritura y huella en los archivos.
   - **G5:** RLS en cada tabla nueva (g5 lo exige). Las funciones son `security definer` con `revoke` explícito. Las pantallas solo llaman al motor.
   - **G6:** `bigint` en centavos y `numeric` solo para cálculos intermedios, con redondeo explícito. Nada de `Number` ni `parseFloat` (ESLint).
   - **G7:** app, API y MCP pasan por `ejecutar_comando`; por MCP, solo lo permitido.
   - **G8:** la IA solo propone; confirma una persona, o la llave del libro con una regla aprobada.
6. **Licencias** de cada dependencia nueva: MIT, Apache, BSD, ISC u OFL para fuentes. Los recursos (imágenes) con su origen y sus términos.
7. **Publico en el PR** el veredicto (mergeable o qué falta), lo que ejecuté y las mejoras marcadas como «no bloquea». Al CEO, 5 líneas y el link.

## Pendientes técnicos
- **Despachador de correos** (`ops/correos/despachar.ts`): falta decidir dónde corre. Propuse una Edge Function de Supabase con `pg_cron` cada minuto, en el #66. También faltan un SMTP o proveedor propio con plantilla de invitación (hoy `signInWithOtp` manda un correo genérico y crea el usuario), un aviso para los correos que agotan los 5 intentos y la purga de `destinatario`.
- **Migraciones en el piloto:** hoy se aplican a mano en el editor SQL. Falta un workflow con `supabase migration repair` para las ya aplicadas. También queda por confirmar en el Supabase real el `grant authenticated to finperz_motor` y el trigger sobre `auth.users`.
- **`esDueno` en el tablero** (`apps/web/app/tablero.ts`): hoy sale del cuestionario. Tiene que salir de una consulta `es_dueno` del motor, para R1 (#73).
- **`actualizar_hijas_cuenta`** tiene fijos `1.2.01` y `1.2.05`: falta una marca en la cuenta (por ejemplo `agrupadora_fija`) (#69).
- **Fuera de R0, ya diseñado:**
  - asientos espejo (`asientos.operacion_id`, trigger diferido de pares);
  - `cuentas.computa_monotributo`;
  - semáforo por contribuyente, solo para el titular;
  - `ingresos_previos` por contribuyente (#66, #62).
- **Integraciones futuras:** ARCA padrón (certificado de FINPERZ, homologación), fuente real de cotizaciones (BNA), OAuth para el MCP.
- **Opcionales de F1:** auditoría de dependencias en la CI, registro de canjes fallidos de `fzia_` y el enlace de aprobación de cierre desde el MCP. Están en el issue «Cierre F1: revisión integrada» (#52).

## Dónde está cada decisión
- **Stack, modelo y garantías:** `docs/arquitectura/propuesta-v1.md` (D-008, D-A a D-H) y `docs/metodo.md`.
- **Decisiones de Cristian:** `docs/decisiones.md` (D-001 a D-008).
- **Licencia y CLA:** `LICENSE`, `docs/arquitectura/cla.md` y `CONTRIBUTING.md`. Los logos de terceros van fuera del repo AGPL (#56).
- **Oficina, negocios y contribuyente:** #66 (propuesta, criterio del Experto y espejos).
- **Una condición fiscal por CUIT y el CUIT sincronizado:** #67.
- **Conversión a agrupadora:** 1.2.01 se reclasifica en una sola operación, sin excepción para el último renglón (#60).
- **Stock y apertura:** cuentas de socio 1.2.08.NN, la condición al arranque con confirmación, `aperturas_tarjeta` (#62) y la cotización BNA con tope de 7 días (#72).
- **Copias:** `docs/operacion/copias.md`.
- **Revisión integrada de F1:** #52.
