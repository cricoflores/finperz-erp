# Estado del proyecto (traspaso)
- **Actualizado:** 20/12/2026, después de mergear #177, #162 y #179 (maquetas de R2 aprobadas y cambio de orden de Cristian).
- **Para qué sirve:** una sesión nueva lee **esto primero** y retoma sin el historial del chat. Después lee `CLAUDE.md`, `docs/equipo.md`, `docs/metodo.md` y `docs/decisiones.md`.

## Dónde estamos
- **Fase 1** cerrada (`docs/cierres/fase-1.md`).
- **Fase 2** (`docs/vision/fase-2.md`):
  - **R0** completa, con la reversa de apertura 1/3 a 3/3 (#155, #158, #160) y el #57 cerrado.
  - **R1 y R1b**: todas las fichas mergeadas (#85 a #92; #141 es el PR de la ficha #92).
  - **R1.1** completa: arqueo web (#165, PR #168), set de prueba Fudo (#164, PR #167) y confirmación en lote (#166, PR #169).
- **Cierre de R1:** el Arquitecto y el Experto publicaron sus cinco partes en el #123.

## Mergeado el 20/12
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| «Actualizar base de pruebas» corre `supabase db push … --include-all` para migraciones fuera de orden | #176 | #177 | `39acadd8fc4e554b83309ea03c3d53c820a6f201` |
| Maquetas de R2 (bancos y billeteras), aprobadas por Cristian, con el Inicio y el menú lateral | #161 | #162 | `b254bb3271a3cc3b8bb67195dce65c101e5b61db` |
| `docs/vision/fase-2.md`: compras de mercadería al gasto (5.1.01), ajuste de stock y propinas desde Mercado Pago | #178 | #179 | `be97b67e0e963fafb62c50329b16e3b86885780a` |

Después del #177, Cristian volvió a correr «Actualizar base de pruebas» y **terminó bien** (corrida 50664525500): la base de prueba quedó al día.

## Mergeado el 19/12 (después del traspaso)
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| Tope de tiempo del job «completo» del CI: 30 → 60 min | #172 | #173 | `bf21f775f113a77bdd3c2c4916fca4fd51445f0b` |
| Confirmar en lote los resúmenes diarios sin observaciones | #166 | #169 | `656a7e17d9c3436619530bd3eafcc708d49e7cd6` |
| Set de prueba Fudo de 30 días + ensayo Playwright | #164 | #167 | `f8a4e13b3cc73ad62a8b5b928ad97461cc314deb` |
| D-010 (traspaso al CTO) y retiro del aviso al CEO | — | #171 | `7c58fe3a66cd728e8fe88b466d1db67b9cad0be1` |
| Pantalla web de arqueo de caja con motivo obligatorio | #165 | #168 | `14cd17e10d92eb973819f4bc1554876b903b24b9` |

Con el #168 cierran **las tres fichas de R1.1** (#164, #165 y #166). El #168 quedó en conflicto con `main` después de los otros merges; se rebasó (`ae7eaf3` → `83c7020`, único conflicto en `packages/motor/src/index.ts` conservando los dos comandos) y la segunda ronda lo verificó sobre el sha nuevo.

El #167 entró con la reversión que pidió Cristian: **las compras de mercadería van al gasto y se ajustan con el stock**.

El job «completo» se cancelaba a los 30 minutos exactos con todo en verde (le faltaba ~1 minuto de los controles negativos de acceso). Por eso la ficha #172, que lo destrabó.

## En curso
| Qué | Issue | PR | Estado |
|---|---|---|---|
| Menú lateral en la app real (reemplaza los botones píldora del Inicio) | #180 | — | primera ficha del tramo «ERP usable a mano»; abierta |

## Lo que sigue
1. **Prueba R1.1:** las tres fichas ya están mergeadas. Cristian cierra el mes inventado de Fudo en la versión de prueba en menos de 15 minutos.
   - **Base de prueba al día:** después del #177, Cristian volvió a correr «Actualizar base de pruebas» y terminó bien (corrida 50664525500).
   - Su correo de prueba ya está autorizado y entró a la app. Para otra cuenta: `insert into finperz_privado.altas_autorizadas (correo) values ('...');` en el SQL Editor de finperz-prueba (ver `docs/operacion/registro.md`). Cada autorización habilita **una sola** cuenta.
   - Regla general: cada vez que entran migraciones nuevas hay que volver a correr ese action antes de probar (lo corre Cristian: el CTO no tiene permiso de `actions: write`).
2. **Orden nuevo de Cristian (20/12/2026):** antes de los importadores de extractos de R2, se trabaja para que el ERP **se pueda usar a mano**. Los importadores se suman **de a uno** después. La primera ficha de ese tramo es el **menú lateral en la app real** (#180), que reemplaza los botones píldora del Inicio.
3. **R2 (bancos y billeteras):**
   - Maquetas de R2 aprobadas por Cristian y mergeadas (#162, `b254bb3`): arrancan en el Inicio con el menú lateral.
   - El corte en 9 fichas está aprobado: R2-A motor de extractos y conciliación; R2-B liquidaciones; R2-C1 a C4, un importador por formato; R2-D controles + MCP; R2-E1 y E2 pantallas.
   - Importadores obligatorios: Mercado Pago (2 cuentas, un formato), Banco de Córdoba, Brubank y Banco Galicia.
   - **Pendiente con Cristian:** pasar los títulos de columna de los extractos de Banco de Córdoba, Brubank y Galicia (el de Mercado Pago ya está anotado), sin datos.
   - Preguntas contestadas por Cristian el 19/12:
     - **Liquidaciones:** siempre hay extracto de la liquidación, así que el desglose se toma de ahí.
     - **SIRCREB:** puede haber, según el cliente. El motor tiene que soportarlo, no asumir que no aparece.
     - **Extractos:** puede bajar uno por mes o parciales. El importador tiene que aceptar los dos casos.
     - **Ventas sin acreditar de más de 30 días:** se dejan pendientes **con motivo escrito** y el mes cierra igual. Una diferencia contra el saldo del extracto, nunca.
4. **Lanzamiento comercial:** con el primer cliente que pague se pasa a Vercel Pro y Supabase Pro (unos USD 45 por mes). El plan gratis de Vercel no permite uso comercial.

## Deudas técnicas (sin ficha todavía)
- Corregir «47 controles» → «48» en el comentario de cabecera de `ci.yml`, en el próximo PR que toque ese archivo.
- Acotar `--include-all` antes del piloto (por ejemplo, validando marcas de tiempo en el CI).

## Entornos
- **Prueba:**
  - Supabase finperz-prueba (pooler `aws-0-sa-east-1`) y Vercel finperz.vercel.app.
  - Alta solo por invitación (trigger `registro_solo_invitacion`).
  - Base de prueba actualizada el 20/12 con «Actualizar base de pruebas» (corrida 50664525500), ya con `--include-all`.
- **El proyecto de Supabase de Raus no se toca.**
- **Repositorio público** desde el 17/12: Actions es gratis.
  - Activados el secret scanning y la push protection.
  - No subir nada de infraestructura privada ni de máquinas personales.
