# Estado del proyecto (traspaso)
- **Actualizado:** 21/12/2026 a la noche, después de mergear #199 (teléfono: tirita escondida y una sola barra arriba, ficha #198).
- **Para qué sirve:** una sesión nueva lee **esto primero** y retoma sin el historial del chat. Después lee `CLAUDE.md`, `docs/equipo.md`, `docs/metodo.md` y `docs/decisiones.md`.

## Dónde estamos
- **Fase 1** cerrada (`docs/cierres/fase-1.md`).
- **Fase 2** (`docs/vision/fase-2.md`):
  - **R0** completa, con la reversa de apertura 1/3 a 3/3 (#155, #158, #160) y el #57 cerrado.
  - **R1 y R1b**: todas las fichas mergeadas (#85 a #92; #141 es el PR de la ficha #92).
  - **R1.1** completa: arqueo web (#165, PR #168), set de prueba Fudo (#164, PR #167) y confirmación en lote (#166, PR #169).
- **Cierre de R1:** el Arquitecto y el Experto publicaron sus cinco partes en el #123.

## Mergeado el 21/12
| Qué | Issue | PR | Commit en `main` |
|---|---|---|---|
| Teléfono: la tirita de empresas se esconde, contenido a ancho completo y una sola barra con Menú + empresa activa | #198 | #199 | `96c562cd` |
| Selector de empresas en dos piezas (tirita + desplegable), sin duplicado en Inicio | #191 | #194 | `8e40c37` |
| Menú lateral por secciones, «Mis tenencias» desplegable y destinos próximos | #190 | #192 | `7500b7c` |
| Maqueta del menú por secciones y del selector de empresas | — | #189 | `12e450d` |
| Menú lateral en la app real (reemplaza los botones píldora del Inicio) | #180 | #183 | `fed0f9e223e5d1e5f5d11d98247c7105bd4a3e9e` |
| Nueva imagen lateral de la pantalla de ingreso | #185 | #186 | `dee33ead102245f3631f0345e4a95d7c117aad7a` |
| Rendimiento: RLS cacheada por sentencia, 4 índices, `loading.tsx` y región de funciones en `gru1` | #184 | #187 | `6fd8568` |

Sobre el #187, para quien retome:
- **Qué lo motivó:** Cristian reportó que cambiar de Movimientos a Mayor tardaba varios segundos. El diagnóstico del Arquitecto encontró `tiene_permiso` evaluándose fila por fila (94-95 % del tiempo) y 34 ida y vuelta secuenciales por clic.
- **Desvío aceptado por el CTO:** `leerAsientos` quedó en 22,7 ms (medición del CTO) / 29,8 ms (del Arquitecto) contra el `< 15 ms` que pedía la ficha, viniendo de 326 ms en el mismo entorno. No se consideró bloqueo.
- **Dos correcciones durante la revisión:** la prueba `tests/garantias/rendimiento.test.ts` cargaba datos sintéticos con `session_replication_role = replica` y dejaba la base inconsistente, lo que rompía `pnpm test:copias` (`be5ff00`); y `loading.tsx` destapó un defecto real del formulario de `/empezar/primer-dia`, que se pintaba antes de hidratar y perdía lo que la persona escribía, arreglado con `<fieldset className="campo" disabled={!hidratado}>` (`e49d287`).
- **Región de Vercel:** `apps/web/vercel.json` fija `gru1` (San Pablo). Antes las funciones corrían en `iad1` (Washington) contra una base en `sa-east-1`. En plan Hobby se puede elegir **una sola** región; con más de una el deploy falla antes de compilar.

## Spike de Laravel Rust (21/12, no se mergea)
- Cristian preguntó por **Laravel Rust** (beta del 1/12/2026, full-stack en Rust sobre Axum/Tokio) y aprobó probarlo como evaluación aparte. Ficha #195, PR #196 **en borrador y sin mergear**: el entregable es `spikes/laravel-rust/INFORME.md`.
- **Decisión del CTO: no se cambia el stack.** Seguimos con Next.js + Supabase. Queda como candidato a reevaluar si Laravel Rust llega a estable.
- **Cuidado con los números del informe:** la auditoría del Arquitecto encontró que el 1,8× de throughput y el p95 14 veces menor salen de una comparación despareja (Next en un proceso contra 4 núcleos de Tokio, ambos saturados a 1000 rps, y Next con gzip y ETag que el lado Rust no tenía). Sin saturar fueron 2,77 ms contra 4,75 ms. Sí son creíbles los tiempos de compilación (4m39s en frío), el binario de 41 MB y las brechas: falta auth Supabase/JWT, RLS por sesión de Postgres (el pool se comparte entre pedidos) y multiempresa.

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
| Ficha | Qué | Quién | Estado |
|---|---|---|---|
| #200 | CI: `completo` y `controles` se pisan los puertos al levantar Supabase | Prog - Deepseek 1214 copy | PR #201 en borrador, probando dos corridas verdes seguidas |
| #195 | Spike de Laravel Rust (evaluación, no se mergea) | — | PR #196 en borrador; el stack no cambia |

Sobre la #200, para quien retome: el 21/12 el PR #199 se cayó dos veces seguidas en el job «completo» sin correr una sola prueba, con `address already in use` en 54322 (corrida 50909547108) y 54324 (corrida 50905191796) al hacer `pnpm db:start`. Los jobs `completo` y `controles` corren en paralelo en el mismo runner con el mismo id de proyecto y los mismos puertos fijos; además, una corrida cancelada puede dejar contenedores `supabase_*_finperz-erp` vivos. El PR #199 pasó en verde al relanzarlo con el otro job ya terminado (corrida 50913869472). El token del bot **no puede** usar `gh run rerun`: para relanzar hay que sacar y volver a poner la etiqueta `listo-para-merge`, que es uno de los disparadores de `ci.yml`.

Ninguna otra ficha de producto en curso al 21/12 a la noche: con el #194 y el #199 quedó completo el pedido del menú nuevo (secciones, selector de empresas y vista de teléfono).

Sobre el menú nuevo (#190, PR #192, y #191, PR #194), para quien retome:
- **Qué pidió Cristian:** reorganizar la barra lateral en secciones (Mapa de movimientos, Finanzas con «Mis tenencias» y sus 7 subniveles, Contabilidad y reportes, Importadores, Conectores) y elegir empresa con foto, en la onda de una referencia visual que mandó, respetando el manual de marca.
- **Maqueta aprobada antes de programar:** `docs/diseno/menu-lateral/index.html` (PR #189).
- **Decisiones de Cristian:** los destinos sin pantalla se muestran igual, en gris con la etiqueta «Próximo» y sin ser clicables; CONECTORES aparece con un aviso honesto, sin estados de conexión inventados; las 5 pantallas vivas que no estaban en su lista se conservan (Inicio y Bandeja arriba, Cierre del mes en Contabilidad y reportes, y una sección Configuración al pie con Medios de pago y Nueva cuenta, esta última solo para el dueño).
- **Decisión del CTO:** sin columna de logo en la base, el distintivo de cada empresa son iniciales de color; subir logos propios queda para una ficha posterior. Al cambiar de empresa se conserva la pantalla actual, con vuelta a Inicio solo si falta permiso en esa ruta.
- **Una corrección en la revisión:** los ítems próximos llevaban `role="link"` sin destino, lo que anunciaba 12 enlaces muertos al lector de pantalla; se reemplazó por un sufijo «, no disponible todavía» con `.solo-lectura` (`97eb4ad`).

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
- Extender `<fieldset disabled={!hidratado}>` a los otros 14 formularios de cliente: hoy solo lo tiene `/empezar/primer-dia`, y el mismo defecto (perder lo tecleado antes de hidratar) puede aparecer en cualquiera.
- Corregir el texto de `apps/web/app/loading.tsx`: dice «Leyendo el libro…» también en `/entrar` y `/empezar/*`, donde no hay libro.
- Mejora menor señalada por Gemini CF en `tests/garantias/rendimiento.test.ts:183` (`actor_tipo = 'ia'` con `aprobado_por = null`).
- Segunda ficha de rendimiento (punto 6 del diagnóstico): paginación en `/movimientos` y `/bandeja`, y agregación en SQL de los datos de Fudo en `consultarInicioNegocio`.
- Las maquetas de R1 `03-bandeja` y `05-resultado` muestran la propina como automática y quedaron viejas después de D-011.
- El KPI del resultado parte el último dígito en 1280×900.
- Unificar `Destino` y `DestinoProximo` en `menu-lateral.tsx` cuando R2 active los subniveles de «Mis tenencias».
- Subir logos propios de cada empresa: hoy el distintivo son iniciales de color porque no hay columna ni storage de logos.
- La píldora flotante «Mis finanzas» (`position: fixed`, PR #141) se superpone al contenido en teléfono. Lo confirmó Gemini CF al revisar el #199; viene de antes y no es de esa ficha.

## Entornos
- **Prueba:**
  - Supabase finperz-prueba (pooler `aws-0-sa-east-1`) y Vercel finperz.vercel.app.
  - Alta solo por invitación (trigger `registro_solo_invitacion`).
  - Base de prueba actualizada el 20/12 con «Actualizar base de pruebas» (corrida 50664525500), ya con `--include-all`.
- **El proyecto de Supabase de Raus no se toca.**
- **Repositorio público** desde el 17/12: Actions es gratis.
  - Activados el secret scanning y la push protection.
  - No subir nada de infraestructura privada ni de máquinas personales.
