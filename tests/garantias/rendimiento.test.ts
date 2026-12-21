// R1.2 (#184): rendimiento de lectura. Equivalencia de lecturas, contexto único, bandeja por estado,
// matriz RLS sobre libros_visibles_ids() y controles estructurales. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  consultarAsiento, consultarBandeja, consultarResultadoMes, listarAsientos, listarLibrosVisibles, listarPropuestas,
  type ActorOperacion,
} from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

let duenoA: Sesion;
let duenoB: Sesion;
let correoA: string;
let correoB: string;

type Libro = {
  sujetoId: string; libroId: string;
  cuentas: Record<string, string>;
  cuentasIds: string[];
  filas: number;
};
type Mundo = {
  libro1: Libro; libro2: Libro; bandejaA: Libro; bandejaB: Libro; bandeVacia: Libro;
  miembroVerId: string; miembroSinVerId: string; exMiembroId: string;
  a601Id: string; a605Id: string; a606Id: string; cotizacionUsdId: string;
};

let mundo: Mundo;
const actor = (id: string): ActorOperacion => ({
  id, contexto: { actor_tipo: 'persona', canal: 'app' }, confirmarSegundoFactor: async () => {},
});
const hex = () => randomUUID().replaceAll('-', '').repeat(2);

async function crearLibro(tx: TransaccionPrueba, duenoId: string, nombre: string): Promise<Libro> {
  await tx`insert into public.usuarios (id) values (${duenoId}) on conflict do nothing`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({
    sub: duenoId, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
  })}, true)`;
  const [contrib] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
  const [sujeto] = await tx<{ id: string }[]>`
    insert into public.sujetos (nombre, tipo, clase, contribuyente_id)
    values (${nombre}, 'persona_humana', 'negocio', ${contrib.id}) returning id`;
  const [libro] = await tx<{ id: string }[]>`
    insert into public.libros (sujeto_id, nombre, fecha_arranque) values (${sujeto.id}, 'Negocio', '2026-11-01') returning id`;
  await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${sujeto.id}, ${duenoId}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
  await tx`select finperz_privado.cargar_plan_gastronomia(${libro.id}::uuid)`;
  const cuentas = await tx<{ id: string; codigo: string; tipo: string; rol: string | null; imputable: boolean }[]>`
    select id, codigo, tipo, rol, imputable from public.cuentas where libro_id = ${libro.id} order by codigo`;
  const caja = cuentas.find((c) => c.rol === 'caja')!;
  const propinas = cuentas.find((c) => c.rol === 'propinas')!;
  const ventas = cuentas.find((c) => c.tipo === 'ingreso' && c.imputable)!;
  const egresos = cuentas.filter((c) => c.tipo === 'egreso' && c.imputable);
  const patrimonio = cuentas.find((c) => c.tipo === 'patrimonio' && c.imputable)!;
  return {
    sujetoId: sujeto.id, libroId: libro.id,
    cuentas: {
      caja: caja.id, ventas: ventas.id, propinas: propinas.id, gasto: egresos[0].id,
      gasto2: egresos[1].id, gastoInactivo: egresos[2].id, patrimonio: patrimonio.id,
    },
    cuentasIds: cuentas.map((c) => c.id), filas: cuentas.length,
  };
}

async function insertarAsiento(
  tx: TransaccionPrueba, libro: string, numero: number, fecha: string, tipo: string, motivo: string,
  duenoId: string, extra: Partial<{ revierteA: string; aperturaComplementada: string; actorTipo: string; aprobadoPor: string; registradoPor: string }> = {},
) {
  const [fila] = await tx<{ id: string }[]>`
    insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal, revierte_a, apertura_complementada_id, aprobado_por)
    values (${libro}::uuid, ${numero}, ${fecha}::date, ${tipo}, ${motivo}, ${extra.registradoPor ?? duenoId}::uuid,
      ${extra.actorTipo ?? 'persona'}, 'app', ${extra.revierteA ?? null}::uuid, ${extra.aperturaComplementada ?? null}::uuid, ${extra.aprobadoPor ?? null}::uuid)
    returning id`;
  return fila.id;
}

async function insertarRenglon(
  tx: TransaccionPrueba, asientoId: string, cuentaId: string, orden: number, debe: number | string, haber: number | string,
  extra: Partial<{ moneda: string; importeOriginal: number | string | null; cotizacionId: number | string | null; cotizacionMillonesimas: number | string | null }> = {},
) {
  await tx`
    insert into public.renglones (cuenta_id, asiento_id, orden, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
    values (${cuentaId}::uuid, ${asientoId}::uuid, ${orden}, ${debe}::bigint, ${haber}::bigint,
      ${extra.moneda ?? 'ARS'}, ${extra.importeOriginal ?? null}::bigint, ${extra.cotizacionId ?? null}::bigint, ${extra.cotizacionMillonesimas ?? null}::bigint)`;
}

async function prepararBandeja(tx: TransaccionPrueba, duenoId: string, libro: Libro, nombre: string, filas: { fecha: string; confirmada: boolean }[]) {
  const [imp] = await tx<{ id: string }[]>`
    insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
    values (${libro.libroId}, 'fudo_gastos', ${hex()}, ${`${nombre.toLowerCase()}.xlsx`}, ${libro.cuentas.caja}, ${filas.length}, ${duenoId}, 'persona', 'app')
    returning id`;
  for (const [i, fila] of filas.entries()) {
    let asientoId: string | null = null;
    if (fila.confirmada) {
      asientoId = await insertarAsiento(tx, libro.libroId, i + 1, fila.fecha, 'manual', `Confirmada ${i + 1}`, duenoId);
      await insertarRenglon(tx, asientoId, libro.cuentas.caja, 1, 100 + i, 0);
      await insertarRenglon(tx, asientoId, libro.cuentas.gasto, 2, 0, 100 + i);
    }
    await tx`
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, asiento_id)
      values (${libro.libroId}, ${imp.id}, ${i + 2}, ${fila.fecha}::date, ${`Propuesta ${i + 1}`}, 'salida', ${1000 + i},
        ${libro.cuentas.caja}, ${libro.cuentas.gasto}, ${asientoId}::uuid)`;
  }
  return libro;
}

beforeAll(async () => {
  await prepararMotor();
  correoA = `r12-a-${randomUUID()}@example.com`;
  correoB = `r12-b-${randomUUID()}@example.com`;
  duenoA = await entrar(correoA, true);
  duenoB = await entrar(correoB, true);
  // Los tres perfiles de membresía también existen en Auth: una referencia a usuarios sin cuenta de Auth
  // rompería la restauración de una copia al validar la clave foránea usuarios_id_fkey.
  const miembroVer = await entrar(`r12-ver-${randomUUID()}@example.com`, true);
  const miembroSinVer = await entrar(`r12-sin-ver-${randomUUID()}@example.com`, true);
  const exMiembro = await entrar(`r12-ex-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      const libro1 = await crearLibro(tx, duenoA.id, 'Café Sintético A');
      const libro2 = await crearLibro(tx, duenoB.id, 'Café Sintético B');
      const bandejaA = await crearLibro(tx, duenoA.id, 'Bandeja A');
      const bandejaB = await crearLibro(tx, duenoA.id, 'Bandeja B');
      const bandeVacia = await crearLibro(tx, duenoA.id, 'Bandeja vacía');
      const c1 = libro1.cuentas;
      await tx`set local session_replication_role = replica`;

      // Base: 600 asientos y 1.200 renglones (145 en noviembre, 455 en diciembre).
      await tx`insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
        select ${libro1.libroId}::uuid, g,
          case when g <= 145 then date '2026-11-01' + ((g - 1) % 30)
               else date '2026-12-01' + ((g - 146) % 28) end,
          'manual', 'Venta sintética ' || g, ${duenoA.id}::uuid, 'persona', 'app'
        from generate_series(1, 600) g`;
      await tx`insert into public.renglones (cuenta_id, asiento_id, orden, debe, haber, moneda)
        select case when r.orden = 1 then ${c1.caja}::uuid else ${c1.ventas}::uuid end, a.id, r.orden,
          case when r.orden = 1 then 32050::bigint else 0::bigint end,
          case when r.orden = 2 then 32050::bigint else 0::bigint end, 'ARS'
        from public.asientos a cross join (values (1), (2)) r(orden)
        where a.libro_id = ${libro1.libroId}::uuid and a.numero between 1 and 600`;

      // 601: 3 propuestas × 4 renglones (sin producto cartesiano).
      const a601 = await insertarAsiento(tx, libro1.libroId, 601, '2026-11-15', 'manual', 'Asiento triple con cuatro renglones', duenoA.id);
      await insertarRenglon(tx, a601, c1.caja, 1, 150, 0);
      await insertarRenglon(tx, a601, c1.ventas, 2, 0, 150);
      await insertarRenglon(tx, a601, c1.caja, 3, 50, 0);
      await insertarRenglon(tx, a601, c1.ventas, 4, 0, 50);
      const [impTriple] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
        values (${libro1.libroId}, 'fudo_gastos', ${hex()}, 'triple-archivo.xlsx', ${c1.caja}, 3, ${duenoA.id}, 'persona', 'app') returning id`;
      for (const i of [1, 2, 3]) {
        await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, asiento_id, fudo_tipo)
          values (${libro1.libroId}, ${impTriple.id}, ${i + 1}, '2026-11-15'::date, ${`concepto triple ${i}`}, 'salida', ${100 + i},
            ${c1.caja}, ${c1.gasto}, ${a601}, 'venta')`;
      }

      // Asientos sin propuestas de todos los tipos, vínculos de reversa, IA, exmiembro, multimoneda y bigint.
      const a602 = await insertarAsiento(tx, libro1.libroId, 602, '2026-11-01', 'apertura', 'Apertura sintética', duenoA.id);
      await insertarRenglon(tx, a602, c1.caja, 1, 100000, 0);
      await insertarRenglon(tx, a602, c1.patrimonio, 2, 0, 100000);
      await tx`insert into public.aperturas (libro_id, asiento_id, fecha_arranque, lineas, abierta_por)
        values (${libro1.libroId}, ${a602}, '2026-11-01', '[]'::jsonb, ${duenoA.id})`;
      const a603 = await insertarAsiento(tx, libro1.libroId, 603, '2026-11-03', 'reclasificacion', 'Reclasificación sintética', duenoA.id);
      await insertarRenglon(tx, a603, c1.ventas, 1, 0, 10);
      await insertarRenglon(tx, a603, c1.gasto, 2, 10, 0);
      const a604 = await insertarAsiento(tx, libro1.libroId, 604, '2026-11-04', 'complemento_apertura', 'Complemento sintético', duenoA.id, { aperturaComplementada: a602 });
      await insertarRenglon(tx, a604, c1.gasto, 1, 500, 0);
      await insertarRenglon(tx, a604, c1.caja, 2, 0, 500);
      const a605 = await insertarAsiento(tx, libro1.libroId, 605, '2026-11-05', 'manual', 'Original a revertir', duenoA.id);
      await insertarRenglon(tx, a605, c1.gasto, 1, 77, 0);
      await insertarRenglon(tx, a605, c1.caja, 2, 0, 77);
      const a606 = await insertarAsiento(tx, libro1.libroId, 606, '2026-11-06', 'reversa', 'Reversa del original', duenoA.id, { revierteA: a605 });
      await insertarRenglon(tx, a606, c1.caja, 1, 77, 0);
      await insertarRenglon(tx, a606, c1.gasto, 2, 0, 77);
      const a607 = await insertarAsiento(tx, libro1.libroId, 607, '2026-11-07', 'manual', 'Asiento de IA aprobado', duenoA.id, { actorTipo: 'ia', aprobadoPor: duenoA.id });
      await insertarRenglon(tx, a607, c1.caja, 1, 33, 0);
      await insertarRenglon(tx, a607, c1.ventas, 2, 0, 33);
      const a608 = await insertarAsiento(tx, libro1.libroId, 608, '2026-11-08', 'manual', 'Asiento de exmiembro', duenoA.id, { registradoPor: duenoB.id });
      await insertarRenglon(tx, a608, c1.caja, 1, 11, 0);
      await insertarRenglon(tx, a608, c1.ventas, 2, 0, 11);
      const a609 = await insertarAsiento(tx, libro1.libroId, 609, '2026-11-09', 'manual', 'Asiento en dólares', duenoA.id);
      // Cotización real: el renglón en USD debe cumplir la clave foránea también al restaurar una copia.
      const [cotizacionUsd] = await tx<{ id: string }[]>`
        insert into public.cotizaciones (sujeto_id, fecha, tipo, fuente, origen, valor_millonesimas)
        values (${libro1.sujetoId}, '2026-11-09', 'BNA vendedor', 'manual', 'manual', 1000000)
        returning id::text as id`;
      await insertarRenglon(tx, a609, c1.caja, 1, 100, 0, { moneda: 'USD', importeOriginal: 100, cotizacionId: cotizacionUsd.id, cotizacionMillonesimas: 1000000 });
      await insertarRenglon(tx, a609, c1.ventas, 2, 0, 100);
      const a610 = await insertarAsiento(tx, libro1.libroId, 610, '2026-11-30', 'manual', 'Importe más allá de 2^53', duenoA.id);
      await insertarRenglon(tx, a610, c1.caja, 1, '9007199254740993', 0);
      await insertarRenglon(tx, a610, c1.ventas, 2, 0, '9007199254740993');
      const a611 = await insertarAsiento(tx, libro1.libroId, 611, '2026-11-10', 'manual', 'Propinas sintéticas', duenoA.id);
      await insertarRenglon(tx, a611, c1.propinas, 1, 1000, 0);
      await insertarRenglon(tx, a611, c1.propinas, 2, 0, 1500);
      await insertarRenglon(tx, a611, c1.caja, 3, 500, 0); // completa el debe para que el asiento cuadre
      const a612 = await insertarAsiento(tx, libro1.libroId, 612, '2026-11-20', 'manual', 'Gasto cuenta inactiva', duenoA.id);
      await insertarRenglon(tx, a612, c1.gastoInactivo, 1, 700, 0);
      await insertarRenglon(tx, a612, c1.caja, 2, 0, 700);
      await tx`update public.cuentas set activa = false where id = ${c1.gastoInactivo}::uuid`;
      const a613 = await insertarAsiento(tx, libro1.libroId, 613, '2026-11-21', 'manual', 'Gasto neto cero', duenoA.id);
      await insertarRenglon(tx, a613, c1.gasto2, 1, 100, 0);
      await insertarRenglon(tx, a613, c1.gasto2, 2, 0, 100);

      // Propuestas con marcas de bandeja y una descartada (no debe listarse).
      const [medioConsumo] = await tx<{ id: string }[]>`
        insert into public.medios_pago (libro_id, nombre, tipo_destino, canal)
        values (${libro1.libroId}, 'Consumo interno sintético', 'consumo_interno', 'salon') returning id`;
      const [impExtras] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
        values (${libro1.libroId}, 'fudo_gastos', ${hex()}, 'extras-archivo.xlsx', ${c1.caja}, 5, ${duenoA.id}, 'persona', 'app') returning id`;
      const props: { linea: number; fecha: string; concepto: string; extra?: Record<string, string | boolean | number | null> }[] = [
        { linea: 2, fecha: '2026-11-12', concepto: 'Pendiente normal' },
        { linea: 3, fecha: '2026-11-13', concepto: 'Propina Mercado Pago', extra: { fudo_tipo: 'propina_mp', fudo_propina: 400 } },
        { linea: 4, fecha: '2026-11-14', concepto: 'Venta eliminada en Fudo', extra: { fudo_tipo: 'venta', requiere_ia: true } },
        { linea: 5, fecha: '2026-11-16', concepto: 'Anulación consumo interno', extra: { fudo_tipo: 'anulacion', requiere_ia: true, medio_pago_id: medioConsumo.id } },
        { linea: 6, fecha: '2026-11-17', concepto: 'Descartada sintética', extra: { descartada: true, motivo_descarte: 'Duplicada sintética' } },
      ];
      for (const p of props) {
        const e = p.extra ?? {};
        await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id,
            fudo_tipo, fudo_propina, requiere_ia, medio_pago_id, descartada, motivo_descarte, fudo_detalle)
          values (${libro1.libroId}, ${impExtras.id}, ${p.linea}, ${p.fecha}::date, ${p.concepto}, 'salida', 500, ${c1.caja}, ${c1.gasto},
            ${(e.fudo_tipo as string) ?? null}, ${Number(e.fudo_propina ?? 0)}, ${Boolean(e.requiere_ia)},
            ${(e.medio_pago_id as string) ?? null}::uuid, ${Boolean(e.descartada)}, ${(e.motivo_descarte as string) ?? null}, null)`;
      }
      await tx`update public.propuestas set fudo_detalle = '{"estado_origen":"editada","hoja":"Ventas"}'::jsonb
        where libro_id = ${libro1.libroId} and concepto = 'Venta eliminada en Fudo'`;
      await tx`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por, activa)
        values (${libro1.libroId}, 'proveedor regla', ${c1.gasto}, ${duenoA.id}, true)`;

      // Libro 2: mismas cuentas, otros importes, para aislamiento.
      for (const g of [1, 2]) {
        const a = await insertarAsiento(tx, libro2.libroId, g, '2026-11-10', 'manual', `Venta ajena ${g}`, duenoB.id);
        await insertarRenglon(tx, a, libro2.cuentas.caja, 1, 99900, 0);
        await insertarRenglon(tx, a, libro2.cuentas.ventas, 2, 0, 99900);
      }
      const [imp2] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
        values (${libro2.libroId}, 'fudo_gastos', ${hex()}, 'ajeno-archivo.xlsx', ${libro2.cuentas.caja}, 1, ${duenoB.id}, 'persona', 'app') returning id`;
      await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
        values (${libro2.libroId}, ${imp2.id}, 2, '2026-11-10'::date, 'Propuesta ajena', 'salida', 700, ${libro2.cuentas.caja}, ${libro2.cuentas.gasto})`;
      await tx`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por, activa)
        values (${libro2.libroId}, 'regla ajena', ${libro2.cuentas.gasto}, ${duenoB.id}, true)`;

      await prepararBandeja(tx, duenoA.id, bandejaA, 'Bandeja A', [
        { fecha: '2026-11-10', confirmada: false }, { fecha: '2026-11-11', confirmada: false },
        { fecha: '2026-11-12', confirmada: false }, { fecha: '2026-11-01', confirmada: true },
        { fecha: '2026-11-02', confirmada: true }, { fecha: '2026-11-03', confirmada: true },
        { fecha: '2026-11-04', confirmada: true }, { fecha: '2026-11-05', confirmada: true },
      ]);
      await prepararBandeja(tx, duenoA.id, bandejaB, 'Bandeja B', [
        { fecha: '2026-11-05', confirmada: false }, { fecha: '2026-12-05', confirmada: true },
      ]);

      const miembroVerId = miembroVer.id;
      const miembroSinVerId = miembroSinVer.id;
      const exMiembroId = exMiembro.id;
      await tx`insert into public.usuarios (id) values (${miembroVerId}), (${miembroSinVerId}), (${exMiembroId}) on conflict do nothing`;
      await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
        values (${libro1.sujetoId}, ${miembroVerId}, 'profesional', array['ver'], 'contador'),
               (${libro1.sujetoId}, ${miembroSinVerId}, 'profesional', array[]::text[], 'contador')`;
      const [ex] = await tx<{ usuario_id: string }[]>`
        insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
        values (${libro1.sujetoId}, ${exMiembroId}, 'profesional', array['ver'], 'contador') returning usuario_id`;
      await tx`delete from public.membresias where sujeto_id = ${libro1.sujetoId} and usuario_id = ${ex.usuario_id}`;

      mundo = { libro1, libro2, bandejaA, bandejaB, bandeVacia, miembroVerId, miembroSinVerId, exMiembroId, a601Id: a601, a605Id: a605, a606Id: a606, cotizacionUsdId: cotizacionUsd.id };
    });
  });
}, 60_000);

afterAll(liberarMotor);

test('R1.2 (#184) · leerAsientos: LEFT JOIN agregados separados, bordes y equivalencia con main', async () => {
  const lista = await listarAsientos(actor(duenoA.id), mundo.libro1.libroId);
  expect(lista).toHaveLength(613);
  expect(lista.map((a) => a.numero)).toEqual(Array.from({ length: 613 }, (_, i) => i + 1));
  expect(lista.every((a) => !('registrado_por_correo' in a) && !('confirmado_por_correo' in a))).toBe(true);

  const base = lista.find((a) => a.numero === 1)!;
  expect(base.origen_propuestas).toEqual([]);
  expect(base.renglones.map((r) => [r.orden, r.debe_centavos, r.haber_centavos])).toEqual([[1, '32050', '0'], [2, '0', '32050']]);

  const triple = lista.find((a) => a.numero === 601)!;
  expect(triple.origen_propuestas.map((p) => p.concepto)).toEqual(['concepto triple 1', 'concepto triple 2', 'concepto triple 3']);
  expect(triple.origen_propuestas).toHaveLength(3);
  expect(triple.renglones).toHaveLength(4);
  expect(triple.renglones.map((r) => r.orden)).toEqual([1, 2, 3, 4]);

  for (const numero of [602, 603, 604, 605, 606]) {
    const asiento = lista.find((a) => a.numero === numero)!;
    expect(asiento.origen_propuestas, `sin propuestas en ${numero}`).toEqual([]);
  }
  const apertura = lista.find((a) => a.numero === 602)!;
  expect(apertura.es_apertura_libro).toBe(true);
  const original = lista.find((a) => a.numero === 605)!;
  const reversa = lista.find((a) => a.numero === 606)!;
  expect([original.revertido_por, original.revertido_por_numero]).toEqual([mundo.a606Id, 606]);
  expect([reversa.revierte_a, reversa.revierte_a_numero]).toEqual([mundo.a605Id, 605]);

  const ia = lista.find((a) => a.numero === 607)!;
  expect(ia.confirmado_por).toMatch(/^IA \(aprobado por /);
  expect(ia.actor_tipo).toBe('ia');
  const ex = lista.find((a) => a.numero === 608)!;
  expect([ex.registrado_por_nombre, ex.confirmado_por]).toEqual(['Exmiembro', 'Exmiembro']);

  const usd = lista.find((a) => a.numero === 609)!;
  expect(usd.renglones[0]).toMatchObject({
    moneda: 'USD', importe_original_centavos: '100', cotizacion_id: mundo.cotizacionUsdId, cotizacion_millonesimas: '1000000',
  });
  expect(usd.renglones[1]).toMatchObject({ moneda: 'ARS', importe_original_centavos: null, cotizacion_id: null, cotizacion_millonesimas: null });
  expect('importe_original_centavos' in usd.renglones[1] && 'cotizacion_id' in usd.renglones[1]).toBe(true);

  const grande = lista.find((a) => a.numero === 610)!;
  expect(grande.renglones.map((r) => [r.debe_centavos, r.haber_centavos])).toEqual([
    ['9007199254740993', '0'], ['0', '9007199254740993'],
  ]);

  const porCuenta = await listarAsientos(actor(duenoA.id), mundo.libro1.libroId, { cuenta_id: mundo.libro1.cuentas.caja });
  expect(porCuenta.filter((a) => a.numero === 601)).toHaveLength(1);
  const porTexto = await listarAsientos(actor(duenoA.id), mundo.libro1.libroId, { texto: 'triple' });
  expect(porTexto.filter((a) => a.numero === 601)).toHaveLength(1);
  const porCodigo = await listarAsientos(actor(duenoA.id), mundo.libro1.libroId, { texto: '1.1.01.01' });
  expect(porCodigo.filter((a) => a.numero === 601)).toHaveLength(1);

  const detalle = await consultarAsiento(actor(duenoA.id), mundo.a601Id);
  expect(detalle.registrado_por_correo).toBe(correoA);
  expect(detalle.renglones).toHaveLength(4);
  expect(detalle.origen_propuestas).toHaveLength(3);

  // Una persona sin permiso 'ver' no ve el libro (contrato vigente de main).
  await expect(listarAsientos(actor(duenoB.id), mundo.libro1.libroId)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarAsiento(actor(duenoB.id), mundo.a601Id)).rejects.toMatchObject({ codigo: 'no_encontrado' });
});

test('R1.2 (#184) · consultarResultadoMes: fórmula, propinas, bordes del mes y aislamiento', async () => {
  const calcular = async (libro: Libro, mes: string) => {
    return conPostgres(async (bd) => {
      const filas = await bd<{ cuenta_id: string; codigo: string; nombre: string; tipo: string; importe: string }[]>`
        select c.id as cuenta_id, c.codigo, c.nombre, c.tipo,
          (case when c.tipo = 'ingreso' then sum(r.haber - r.debe) else sum(r.debe - r.haber) end)::text as importe
        from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
        where a.libro_id = ${libro.libroId}::uuid and c.tipo in ('ingreso', 'egreso')
          and a.fecha >= ${`${mes}-01`}::date and a.fecha < (${`${mes}-01`}::date + interval '1 month')::date
        group by c.id, c.codigo, c.nombre, c.tipo order by c.codigo`;
      const prop = (await bd<{ cobradas: string; repartidas: string }[]>`
        select coalesce(sum(r.haber), 0)::text as cobradas, coalesce(sum(r.debe), 0)::text as repartidas
        from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
        where a.libro_id = ${libro.libroId}::uuid and c.rol = 'propinas'
          and a.fecha >= ${`${mes}-01`}::date and a.fecha < (${`${mes}-01`}::date + interval '1 month')::date`)[0];
      const pend = (await bd<{ c: number }[]>`
        select count(*)::int as c from public.propuestas
        where libro_id = ${libro.libroId}::uuid and estado = 'pendiente' and not descartada
          and fecha >= ${`${mes}-01`}::date and fecha < (${`${mes}-01`}::date + interval '1 month')::date`)[0].c;
      const ingresos = filas.filter((f) => f.tipo === 'ingreso' && f.importe !== '0').map((f) => ({
        cuenta_id: f.cuenta_id, codigo: f.codigo, nombre: f.nombre, importe_centavos: f.importe,
      }));
      const egresos = filas.filter((f) => f.tipo === 'egreso' && f.importe !== '0').map((f) => ({
        cuenta_id: f.cuenta_id, codigo: f.codigo, nombre: f.nombre, importe_centavos: f.importe,
      }));
      const totalIngresos = ingresos.reduce((s, l) => s + BigInt(l.importe_centavos), 0n);
      const totalEgresos = egresos.reduce((s, l) => s + BigInt(l.importe_centavos), 0n);
      const cobradas = BigInt(prop.cobradas);
      const repartidas = BigInt(prop.repartidas);
      return {
        libro_id: libro.libroId, mes, moneda: 'ARS', ingresos, total_ingresos_centavos: totalIngresos.toString(),
        egresos, total_egresos_centavos: totalEgresos.toString(), resultado_centavos: (totalIngresos - totalEgresos).toString(),
        propinas: { cobradas_centavos: cobradas.toString(), repartidas_centavos: repartidas.toString(), saldo_mes_centavos: (cobradas - repartidas).toString() },
        propuestas_pendientes_mes: pend,
      };
    });
  };
  const esperadoNov = await calcular(mundo.libro1, '2026-11');
  expect(await consultarResultadoMes(actor(duenoA.id), mundo.libro1.libroId, '2026-11')).toEqual(esperadoNov);
  const resultado = await consultarResultadoMes(actor(duenoA.id), mundo.libro1.libroId, '2026-11');
  expect(resultado.propinas.saldo_mes_centavos).toBe('500');
  // Cuenta con neto 0 no aparece; cuenta inactiva con movimientos sí aparece.
  expect(resultado.egresos.some((e) => e.cuenta_id === mundo.libro1.cuentas.gasto2)).toBe(false);
  expect(resultado.egresos.some((e) => e.cuenta_id === mundo.libro1.cuentas.gastoInactivo)).toBe(true);
  expect(resultado.egresos.find((e) => e.cuenta_id === mundo.libro1.cuentas.gastoInactivo)?.importe_centavos).toBe('700');
  expect(resultado.propuestas_pendientes_mes).toBe(4);
  // Mes vacío: listas vacías y ceros en texto.
  const vacio = await consultarResultadoMes(actor(duenoA.id), mundo.libro1.libroId, '2026-09');
  expect(vacio).toMatchObject({
    ingresos: [], egresos: [], total_ingresos_centavos: '0', total_egresos_centavos: '0', resultado_centavos: '0',
    propinas: { cobradas_centavos: '0', repartidas_centavos: '0', saldo_mes_centavos: '0' }, propuestas_pendientes_mes: 0,
  });
  // Aislamiento entre libros: mismos códigos, otros importes.
  const ajeno = await consultarResultadoMes(actor(duenoB.id), mundo.libro2.libroId, '2026-11');
  expect(ajeno.total_ingresos_centavos).toBe('199800');
  expect(ajeno.ingresos.map((l) => l.codigo)).toEqual(['4.1.01']);
  expect(resultado.total_ingresos_centavos).not.toBe('199800');
});

test('R1.2 (#184) · Bandeja filtrada por estado: contador total y último mes de toda la bandeja', async () => {
  const a = actor(duenoA.id);
  const pendA = await consultarBandeja(a, mundo.bandejaA.libroId, 'pendiente');
  expect(pendA.propuestas.map((p) => p.fecha)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);
  expect(pendA.pendientes_total).toBe(3);
  expect(pendA.ultimo_mes).toBe('2026-11');
  const confA = await consultarBandeja(a, mundo.bandejaA.libroId, 'confirmada');
  expect(confA.propuestas).toHaveLength(5);
  expect(confA.propuestas.every((p) => p.estado === 'confirmada')).toBe(true);
  expect(confA.pendientes_total).toBe(3);
  expect(confA.ultimo_mes).toBe('2026-11');

  const b = await consultarBandeja(a, mundo.bandejaB.libroId, 'pendiente');
  expect(b.propuestas).toHaveLength(1);
  expect(b.pendientes_total).toBe(1);
  expect(b.ultimo_mes).toBe('2026-12');
  const bc = await consultarBandeja(a, mundo.bandejaB.libroId, 'confirmada');
  expect(bc.propuestas).toHaveLength(1);
  expect(bc.pendientes_total).toBe(1);
  expect(bc.ultimo_mes).toBe('2026-12');

  const vacia = await consultarBandeja(a, mundo.bandeVacia.libroId, 'pendiente');
  expect(vacia).toEqual({ propuestas: [], pendientes_total: 0, ultimo_mes: null });

  // listarPropuestas conserva marcas, orden, exclusión de descartadas y estado generado.
  const todas = await listarPropuestas(a, mundo.libro1.libroId, null);
  expect(todas.some((p) => p.concepto === 'Descartada sintética')).toBe(false);
  expect(todas.map((p) => p.estado)).toContain('pendiente');
  expect(todas.map((p) => p.estado)).toContain('confirmada');
  const ordenadas = [...todas].sort((x, y) => x.fecha.localeCompare(y.fecha)
    || String(x.importacion_id).localeCompare(String(y.importacion_id)) || x.linea - y.linea);
  expect(todas.map((p) => p.id)).toEqual(ordenadas.map((p) => p.id));
  expect(todas.find((p) => p.concepto === 'Propina Mercado Pago')).toMatchObject({ acciones_permitidas: ['confirmar_propina', 'no_es_propina'] });
  expect(todas.find((p) => p.concepto === 'Venta eliminada en Fudo')).toMatchObject({ titulo_bandeja: 'Venta eliminada en Fudo' });
  expect(todas.find((p) => p.concepto === 'Anulación consumo interno')).toMatchObject({ acciones_permitidas: ['descartar_anulacion_consumo_interno'] });
  expect(todas.filter((p) => p.asiento_id === mundo.a601Id)).toHaveLength(3);
});

test('R1.2 (#184) · contexto único de libros visibles: dueño, miembro y pendientes por libro', async () => {
  const delDueno = await listarLibrosVisibles(actor(duenoA.id));
  const cafA = delDueno.find((l) => l.libroId === mundo.libro1.libroId)!;
  expect(cafA).toMatchObject({ sujetoId: mundo.libro1.sujetoId, negocio: 'Café Sintético A', monedaBase: 'ARS', esDueno: true, pendientes: 4 });
  expect(delDueno.some((l) => l.libroId === mundo.libro2.libroId)).toBe(false);
  const delMiembro = await listarLibrosVisibles(actor(mundo.miembroVerId));
  expect(delMiembro).toHaveLength(1);
  expect(delMiembro[0]).toMatchObject({ libroId: mundo.libro1.libroId, esDueno: false, pendientes: 4 });
  expect(await listarLibrosVisibles(actor(mundo.miembroSinVerId))).toEqual([]);
  expect(await listarLibrosVisibles(actor(duenoB.id))).toEqual([
    expect.objectContaining({ libroId: mundo.libro2.libroId, esDueno: true, pendientes: 1 }),
  ]);
});

test('R1.2 (#184) · RLS: matriz de perfiles, libros_visibles_ids y consistencia renglón/cuenta/asiento', async () => {
  const T = await conPostgres(async (bd) => {
    const counts = await bd<{ libro_id: string; t: string; c: number }[]>`
      select libro_id, 'cuentas' as t, count(*)::int as c from public.cuentas where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
      union all select libro_id, 'asientos', count(*)::int from public.asientos where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
      union all select libro_id, 'importaciones', count(*)::int from public.importaciones where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
      union all select libro_id, 'propuestas', count(*)::int from public.propuestas where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
      union all select libro_id, 'reglas', count(*)::int from public.reglas where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id`;
    return counts;
  });
  const esperado = (libro: string, tabla: string) => T.find((x) => x.libro_id === libro && x.t === tabla)?.c ?? 0;
  const cuentas1 = mundo.libro1.cuentasIds;
  const cuentas2 = mundo.libro2.cuentasIds;
  const renglones1 = await conPostgres(async (bd) => (await bd<{ c: number }[]>`
    select count(*)::int as c from public.renglones where cuenta_id = any(${cuentas1}::uuid[])`)[0].c);
  const renglones2 = await conPostgres(async (bd) => (await bd<{ c: number }[]>`
    select count(*)::int as c from public.renglones where cuenta_id = any(${cuentas2}::uuid[])`)[0].c);

  const perfiles: { nombre: string; claims: Record<string, unknown> | null; ver1: boolean; ver2: boolean }[] = [
    { nombre: 'dueño aal2', claims: { sub: duenoA.id, aal: 'aal2', actor_tipo: 'persona', canal: 'app' }, ver1: true, ver2: false },
    { nombre: 'otro dueño aal2', claims: { sub: duenoB.id, aal: 'aal2', actor_tipo: 'persona', canal: 'app' }, ver1: false, ver2: true },
    { nombre: 'miembro con ver', claims: { sub: mundo.miembroVerId, aal: 'aal2', actor_tipo: 'persona', canal: 'app' }, ver1: true, ver2: false },
    { nombre: 'miembro sin ver', claims: { sub: mundo.miembroSinVerId, aal: 'aal2', actor_tipo: 'persona', canal: 'app' }, ver1: false, ver2: false },
    { nombre: 'no miembro', claims: { sub: randomUUID(), aal: 'aal2', actor_tipo: 'persona', canal: 'app' }, ver1: false, ver2: false },
    { nombre: 'exmiembro', claims: { sub: mundo.exMiembroId, aal: 'aal2', actor_tipo: 'persona', canal: 'app' }, ver1: false, ver2: false },
    { nombre: 'usuario aal1', claims: { sub: duenoA.id, aal: 'aal1', actor_tipo: 'persona', canal: 'app' }, ver1: false, ver2: false },
  ];

  await enTransaccionDePrueba(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const agente = randomUUID();
    const cred = randomUUID();
    const credFuera = randomUUID();
    await tx`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por)
      values (${agente}::uuid, ${mundo.libro1.sujetoId}, ${duenoA.id}, 'Agente sintético', ${duenoA.id})`;
    await tx`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${cred}::uuid, ${mundo.libro1.sujetoId}, ${duenoA.id}, 'Credencial dentro', ${hex()}, now() + interval '1 day', ${agente}::uuid),
             (${credFuera}::uuid, ${mundo.libro2.sujetoId}, ${duenoA.id}, 'Credencial fuera', ${hex()}, now() + interval '1 day', ${agente}::uuid)`;
    perfiles.push(
      { nombre: 'MCP dentro de ámbito', claims: { sub: duenoA.id, aal: 'aal2', actor_tipo: 'ia', canal: 'mcp', credencial_id: cred }, ver1: true, ver2: false },
      { nombre: 'MCP fuera de ámbito', claims: { sub: duenoA.id, aal: 'aal2', actor_tipo: 'ia', canal: 'mcp', credencial_id: credFuera }, ver1: false, ver2: false },
    );

    for (const perfil of perfiles) {
      await tx`reset role`;
      await tx`select set_config('request.jwt.claims', '', true)`;
      await tx`set local role authenticated`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ role: 'authenticated', ...perfil.claims })}, true)`;
      const libros = (await tx<{ id: string }[]>`select id from public.libros order by id`).map((x) => x.id);
      const idsFn = (await tx<{ id: string }[]>`select id from unnest(public.libros_visibles_ids()) as id order by id`).map((x) => x.id);
      expect(idsFn, `${perfil.nombre}: libros_visibles_ids = libros visibles`).toEqual(libros);
      expect(libros.includes(mundo.libro1.libroId), `${perfil.nombre}: libro 1`).toBe(perfil.ver1);
      expect(libros.includes(mundo.libro2.libroId), `${perfil.nombre}: libro 2`).toBe(perfil.ver2);

      const filas = await tx<{ t: string; libro_id: string | null; c: number }[]>`
        select 'cuentas' as t, libro_id, count(*)::int as c from public.cuentas where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
        union all select 'asientos', libro_id, count(*)::int from public.asientos where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
        union all select 'importaciones', libro_id, count(*)::int from public.importaciones where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
        union all select 'propuestas', libro_id, count(*)::int from public.propuestas where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id
        union all select 'reglas', libro_id, count(*)::int from public.reglas where libro_id in (${mundo.libro1.libroId}, ${mundo.libro2.libroId}) group by libro_id`;
      const contar = (libro: string, tabla: string) => filas.find((f) => f.libro_id === libro && f.t === tabla)?.c ?? 0;
      for (const tabla of ['cuentas', 'asientos', 'importaciones', 'propuestas', 'reglas']) {
        expect(contar(mundo.libro1.libroId, tabla), `${perfil.nombre}: ${tabla} libro 1`).toBe(perfil.ver1 ? esperado(mundo.libro1.libroId, tabla) : 0);
        expect(contar(mundo.libro2.libroId, tabla), `${perfil.nombre}: ${tabla} libro 2`).toBe(perfil.ver2 ? esperado(mundo.libro2.libroId, tabla) : 0);
      }
      const ren1 = (await tx<{ c: number }[]>`select count(*)::int as c from public.renglones where cuenta_id = any(${cuentas1}::uuid[])`)[0].c;
      const ren2 = (await tx<{ c: number }[]>`select count(*)::int as c from public.renglones where cuenta_id = any(${cuentas2}::uuid[])`)[0].c;
      expect(ren1, `${perfil.nombre}: renglones libro 1`).toBe(perfil.ver1 ? renglones1 : 0);
      expect(ren2, `${perfil.nombre}: renglones libro 2`).toBe(perfil.ver2 ? renglones2 : 0);
    }

    await tx`savepoint anon_check`;
    await tx`reset role`;
    await tx`set local role anon`;
    await expect(tx`select id from public.libros`).rejects.toThrow();
    await tx`rollback to savepoint anon_check`;
    await tx`set local role anon`;
    await expect(tx`select public.libros_visibles_ids()`).rejects.toThrow();
    await tx`rollback to savepoint anon_check`;
    await tx`reset role`;
    const [descuadre] = await tx<{ c: number }[]>`
      select count(*)::int as c from public.renglones r
        join public.cuentas c on c.id = r.cuenta_id join public.asientos a on a.id = r.asiento_id
      where c.libro_id <> a.libro_id`;
    expect(descuadre.c, 'Integridad: cada renglón pertenece a cuenta y asiento del mismo libro').toBe(0);
    const [cotizacionInvalida] = await tx<{ c: number }[]>`
      select count(*)::int as c from public.renglones r
      where r.cotizacion_id is not null and not exists (
        select 1 from public.cotizaciones c where c.id = r.cotizacion_id and c.valor_millonesimas = r.cotizacion_millonesimas
      )`;
    expect(cotizacionInvalida.c, 'Integridad: cada renglón en moneda extranjera referencia una cotización existente').toBe(0);
  });
});

test('R1.2 (#184) · estructura: contexto único, 3 RTT de comoUsuario, sesión cacheada y loading.tsx', () => {
  const leer = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const disposicion = leer('../../apps/web/app/disposicion-libro.tsx');
  expect(disposicion).toContain('esDueno?: boolean');
  expect(disposicion).toContain('pendientes?: number');
  expect(disposicion).not.toContain('contarPropuestasPendientes');
  expect(disposicion).not.toContain('consultarSujeto');
  expect(leer('../../packages/db/src/index.ts'))
    .toMatch(/set_config\('role', \$\{rol\}, true\), set_config\('request\.jwt\.claims', \$\{identidad\}, true\)/);
  expect(leer('../../packages/db/src/index.ts')).not.toContain("set local role");
  expect(leer('../../apps/web/auth/sesion.ts')).toContain('export const leerPersona = cache(');
  expect(leer('../../apps/web/app/loading.tsx')).toContain('role="status"');
  expect(leer('../../apps/web/app/libro-actual.ts')).toContain('cache(');
  expect(leer('../../apps/web/app/libro-actual.ts')).not.toContain('consultarSujeto');
});
