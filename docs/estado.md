# Estado del proyecto (traspaso)
- **Actualizado:** 19/12/2026, por el CEO, al pasarle la coordinación al CTO de OpenBot.
- **Para qué sirve:** una sesión nueva lee **esto primero** y retoma sin el historial del chat. Después lee `CLAUDE.md`, `docs/equipo.md`, `docs/metodo.md` y `docs/decisiones.md`.

## Dónde estamos
- **Fase 1** cerrada (`docs/cierres/fase-1.md`).
- **Fase 2** (`docs/vision/fase-2.md`):
  - **R0** completa, con la reversa de apertura 1/3 a 3/3 (#155, #158, #160) y el #57 cerrado.
  - **R1 y R1b**: todas las fichas mergeadas (#85 a #92; #141 es el PR de la ficha #92).
- **Cierre de R1:** el Arquitecto y el Experto publicaron sus cinco partes en el #123.

## En curso al traspasar
| Qué | Issue | PR | Estado |
|---|---|---|---|
| Set de prueba Fudo de 30 días + ensayo Playwright | #164 | #167 | aprobado por revisor y Arquitecto; falta el Experto |
| Pantalla web de arqueo (acepta $ 0,00) | #165 | #168 | aprobado por Arquitecto y Seguridad; faltan revisor y Experto |
| Confirmar en lote los resúmenes diarios sin observaciones | #166 | #169 | aprobado por revisor, Arquitecto y Seguridad; falta el Experto |
| Maquetas de R2 | #161 | #162 | **Cristian no las aprobó**: se rehacen arrancando en el Inicio de la app real, con una tarjeta de bancos y billeteras desde la que se entra al recorrido |

## Lo que sigue
1. **Prueba R1.1:** cuando estén mergeados #167, #168 y #169, Cristian cierra el mes inventado de Fudo en la versión de prueba en menos de 15 minutos. Antes:
   - correr «Actualizar base de pruebas» (Actions);
   - autorizar su correo de prueba: `insert into finperz_privado.altas_autorizadas (correo) values ('...');` en el SQL Editor de finperz-prueba (ver `docs/operacion/registro.md`).
2. **R2 (bancos y billeteras):**
   - El corte en 9 fichas está aprobado: R2-A motor de extractos y conciliación; R2-B liquidaciones; R2-C1 a C4, un importador por formato; R2-D controles + MCP; R2-E1 y E2 pantallas.
   - Se abren **después** de que Cristian apruebe las maquetas nuevas.
   - Importadores obligatorios: Mercado Pago (2 cuentas, un formato), Banco de Córdoba, Brubank y Banco Galicia.
   - **Falta que Cristian pase el formato y los títulos de las columnas de cada extracto**, sin datos.
   - Preguntas abiertas para Cristian:
     - ¿el extracto trae el desglose de las liquidaciones o hay un reporte aparte?
     - ¿hay SIRCREB en los bancos?
     - ¿baja un extracto por mes o parciales?
     - ¿se aceptan con motivo las ventas sin acreditar de más de 30 días? Recomendación: sí. Una diferencia contra el extracto, nunca.
3. **Lanzamiento comercial:** con el primer cliente que pague se pasa a Vercel Pro y Supabase Pro (unos USD 45 por mes). El plan gratis de Vercel no permite uso comercial.

## Entornos
- **Prueba:**
  - Supabase finperz-prueba (pooler `aws-0-sa-east-1`) y Vercel finperz.vercel.app.
  - Alta solo por invitación (trigger `registro_solo_invitacion`).
- **El proyecto de Supabase de Raus no se toca.**
- **Repositorio público** desde el 17/12: Actions es gratis.
  - Activados el secret scanning y la push protection.
  - No subir nada de infraestructura privada ni de máquinas personales.
