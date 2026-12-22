// R1.2b (#210): agregación en SQL de ventas Fudo en consultarInicioNegocio.
// Equivalencia al centavo contra calcularMetricasVentasInicio sobre filas crudas, RLS (G5) y tráfico.
// Todos los datos son inventados (Café Sintético A/B) y se generan en la base local de prueba.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  consultarInicioNegocio, SQL_VENTAS_FUDO_INICIO, type ActorOperacion,
} from '../../packages/motor/src/index';
import {
  calcularMetricasVentasInicio, mesAnteriorA, type FilaVentaFudoInicio, type ResumenVentasFudoInicio,
} from '../../packages/motor/src/inicio';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion,
} from './entorno';

type Libro = Readonly<{ sujetoId: string; libroId: string; caja: string; gasto: string }>;
type Perfiles = Readonly<{
  duenoA: Sesion; duenoB: Sesion; tercero: Sesion; miembroSinVer: Sesion; exMiembro: Sesion;
}>;

const actorDe = (id: string, extra: Partial<ActorOperacion['contexto']> = {}): ActorOperacion => ({
  id,
  contexto: { actor_tipo: 'persona', canal: 'app', ...extra },
  confirmarSegundoFactor: async () => {},
});
const hex = () => randomUUID().replaceAll('-', '').repeat(2);

let perfiles: Perfiles;
let libroA: Libro;
let libroB: Libro;
let mediosA: Record<string, string>;
let mediosB: Record<string, string>;

async function crearLibro(tx: TransaccionPrueba, duenoId: string, nombre: string, arranque: string): Promise<Libro> {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({
    sub: duenoId, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
  })}, true)`;
  const [contrib] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
  const [sujeto] = await tx<{ id: string }[]>`
    insert into public.sujetos (nombre, tipo, clase, contribuyente_id)
    values (${nombre}, 'persona_humana', 'negocio', ${contrib.id}) returning id`;
  const [libro] = await tx<{ id: string }[]>`
    insert into public.libros (sujeto_id, nombre, fecha_arranque)
    values (${sujeto.id}, 'Negocio', ${arranque}::date) returning id`;
  await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${sujeto.id}, ${duenoId}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
  await tx`select finperz_privado.cargar_plan_gastronomia(${libro.id}::uuid)`;
  const cuentas = await tx<{ id: string; tipo: string; rol: string | null; imputable: boolean }[]>`
    select id, tipo, rol, imputable from public.cuentas where libro_id = ${libro.id} order by codigo`;
  const caja = cuentas.find((c) => c.rol === 'caja')!;
  const gasto = cuentas.find((c) => c.tipo === 'egreso' && c.imputable)!;
  return { sujetoId: sujeto.id, libroId: libro.id, caja: caja.id, gasto: gasto.id };
}

async function crearMedio(
  tx: TransaccionPrueba, libroId: string, nombre: string, cajaId: string, canal: 'salon' | 'delivery' | null,
): Promise<string> {
  const [medio] = await tx<{ id: string }[]>`
    insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
    values (${libroId}::uuid, ${nombre}, ${canal ? 'cuenta' : null}, ${canal ? cajaId : null}::uuid, ${canal})
    returning id`;
  return medio.id;
}

async function crearImportacion(
  tx: TransaccionPrueba, libro: Libro, duenoId: string, nombreArchivo: string,
): Promise<string> {
  const [imp] = await tx<{ id: string }[]>`
    insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
    values (${libro.libroId}, 'fudo_ventas', ${hex()}, ${nombreArchivo}, ${libro.caja}, 1, ${duenoId}, 'persona', 'app')
    returning id`;
  return imp.id;
}

type FilaSintetica = Readonly<{
  libro: Libro; importacionId: string; linea: number; fecha: string; concepto: string;
  importe: string | number; fudoTipo: string | null; sentido?: 'entrada' | 'salida';
  ventaId?: string | null; medioId?: string | null; hora?: string | number | null;
  descartada?: boolean; requiereIA?: boolean; propina?: number;
}>;

async function insertarPropuesta(tx: TransaccionPrueba, p: FilaSintetica) {
  const detalle = p.hora === undefined || p.hora === null ? {} : { hora_venta: String(p.hora) };
  await tx`
    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, fudo_tipo, fudo_venta_id, fudo_detalle, medio_pago_id, fudo_propina, descartada, requiere_ia)
    values (${p.libro.libroId}::uuid, ${p.importacionId}::uuid, ${p.linea}, ${p.fecha}::date, ${p.concepto},
      ${p.sentido ?? 'entrada'}, ${String(p.importe)}::bigint, ${p.libro.caja}::uuid, ${p.libro.gasto}::uuid,
      ${p.fudoTipo}, ${p.ventaId ?? null}, ${JSON.stringify(detalle)}::jsonb, ${p.medioId ?? null}::uuid,
      ${p.propina ?? 0}, ${p.descartada ?? false}, ${p.requiereIA ?? false})`;
}

async function sembrarVentasBase(
  tx: TransaccionPrueba, libro: Libro, importacionId: string, fechaBase: string, mesCorto: string,
  medios: { efectivo: string; qr: string; pedidos: string },
) {
  // 2.000 ventas por mes, cada una con 2 pagos divididos del mismo fudo_venta_id: 4.000 filas Fudo por mes.
  await tx`
    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, fudo_tipo, fudo_venta_id, fudo_detalle, medio_pago_id, fudo_propina, descartada, requiere_ia)
    select ${libro.libroId}::uuid, ${importacionId}::uuid, 2 + (g - 1) * 2 + (p.n - 1), ${fechaBase}::date + (g % 30),
      'Venta sintética ' || g || '-' || p.n, 'entrada',
      case p.n when 1 then 100000 + g * 137 else 50000 + g * 29 end,
      ${libro.caja}::uuid, ${libro.gasto}::uuid, 'venta', 'V-' || ${mesCorto} || '-' || g,
      jsonb_build_object('hora_venta', (((g * 7) % 24))::text),
      case p.n
        when 1 then case g % 3 when 0 then ${medios.efectivo}::uuid when 1 then ${medios.qr}::uuid else ${medios.pedidos}::uuid end
        else case g % 3 when 0 then ${medios.qr}::uuid when 1 then ${medios.efectivo}::uuid else ${medios.pedidos}::uuid end
      end,
      0, false, false
    from generate_series(1, 2000) g cross join (values (1), (2)) p(n)`;
}

async function sembrarMundo() {
  const libroACont = await conPostgres((bd) => bd.begin(async (tx) => {
    const libro = await crearLibro(tx, perfiles.duenoA.id, 'Café Sintético A 210', '2026-10-01');
    await tx`set local session_replication_role = replica`;
    const efectivo = await crearMedio(tx, libro.libroId, 'Efectivo', libro.caja, 'salon');
    const qr = await crearMedio(tx, libro.libroId, ' Mercado Pago QR ', libro.caja, 'salon');
    const pedidos = await crearMedio(tx, libro.libroId, 'PedidosYa', libro.caja, 'delivery');
    const arbol = await crearMedio(tx, libro.libroId, 'Árbol', libro.caja, 'salon');
    const cero = await crearMedio(tx, libro.libroId, 'Medio Cero', libro.caja, 'salon');
    const soloAnul = await crearMedio(tx, libro.libroId, 'Solo Anulaciones', libro.caja, 'salon');
    const pendiente = await crearMedio(tx, libro.libroId, 'Pendiente sin canal', libro.caja, null);

    const impOct = await crearImportacion(tx, libro, perfiles.duenoA.id, 'ventas-oct-210.xlsx');
    await sembrarVentasBase(tx, libro, impOct, '2026-10-01', 'OCT', { efectivo, qr, pedidos });
    const impNov = await crearImportacion(tx, libro, perfiles.duenoA.id, 'ventas-nov-210.xlsx');
    await sembrarVentasBase(tx, libro, impNov, '2026-11-01', 'NOV', { efectivo, qr, pedidos });
    const impEdgeOct = await crearImportacion(tx, libro, perfiles.duenoA.id, 'bordes-oct-210.xlsx');
    await insertarPropuesta(tx, {
      libro, importacionId: impEdgeOct, linea: 2, fecha: '2026-10-20', concepto: 'Mismo id en dos meses (octubre)',
      importe: 10000, fudoTipo: 'venta', ventaId: 'V-MISMAS', medioId: efectivo, hora: 10,
    });
    const impEdge = await crearImportacion(tx, libro, perfiles.duenoA.id, 'bordes-nov-210.xlsx');
    let linea = 2;
    const add = (p: Omit<FilaSintetica, 'libro' | 'importacionId' | 'linea'>) =>
      insertarPropuesta(tx, { ...p, libro, importacionId: impEdge, linea: linea++ });

    await add({ fecha: '2026-11-30', concepto: 'Importe mayor a 2^53', importe: '9007199254740993',
      fudoTipo: 'venta', ventaId: 'V-GRANDE', medioId: efectivo, hora: 10 });
    await add({ fecha: '2026-11-12', concepto: 'Sin id positivo 1', importe: 12345,
      fudoTipo: 'venta', ventaId: null, medioId: efectivo, hora: 8 });
    await add({ fecha: '2026-11-12', concepto: 'Sin id positivo 2', importe: 67890,
      fudoTipo: 'venta', ventaId: null, medioId: arbol, hora: 9 });
    await add({ fecha: '2026-11-12', concepto: 'Sin id anulación', importe: 400, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: null, medioId: efectivo, hora: 18 });
    await add({ fecha: '2026-11-13', concepto: 'Anulación huérfana negativa', importe: 100000, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-ORF-ANUL', medioId: efectivo, hora: 14 });
    await add({ fecha: '2026-11-14', concepto: 'Venta anulada por completo', importe: 80000,
      fudoTipo: 'venta', ventaId: 'V-ANULADA', medioId: qr, hora: 16 });
    await add({ fecha: '2026-11-14', concepto: 'Anulación de venta completa', importe: 80000, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-ANULADA', medioId: qr, hora: 16 });
    await add({ fecha: '2026-11-15', concepto: 'Madrugada que queda en cero', importe: 5000,
      fudoTipo: 'venta', ventaId: 'V-MADR-CERO', medioId: efectivo, hora: 23 });
    await add({ fecha: '2026-11-15', concepto: 'Anulación madrugada en cero', importe: 5000, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-MADR-CERO', medioId: efectivo, hora: 23 });
    await add({ fecha: '2026-11-16', concepto: 'Venta madrugada positiva', importe: 33333,
      fudoTipo: 'venta', ventaId: 'V-MADR-POS', medioId: pedidos, hora: 2 });
    await add({ fecha: '2026-11-17', concepto: 'Split triple misma franja 1', importe: 100,
      fudoTipo: 'venta', ventaId: 'V-SPLIT-TRIPLE', medioId: efectivo, hora: 13 });
    await add({ fecha: '2026-11-17', concepto: 'Split triple misma franja 2', importe: 200,
      fudoTipo: 'venta', ventaId: 'V-SPLIT-TRIPLE', medioId: qr, hora: 13 });
    await add({ fecha: '2026-11-17', concepto: 'Split triple misma franja 3', importe: 300,
      fudoTipo: 'venta', ventaId: 'V-SPLIT-TRIPLE', medioId: arbol, hora: 13 });
    await add({ fecha: '2026-11-18', concepto: 'Split en dos franjas venta', importe: 1000,
      fudoTipo: 'venta', ventaId: 'V-SPLIT-HORAS', medioId: efectivo, hora: 9 });
    await add({ fecha: '2026-11-18', concepto: 'Split en dos franjas anulación', importe: 300, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-SPLIT-HORAS', medioId: efectivo, hora: 13 });
    await add({ fecha: '2026-11-20', concepto: 'Mismo id en dos meses (noviembre)', importe: 20000,
      fudoTipo: 'venta', ventaId: 'V-MISMAS', medioId: efectivo, hora: 10 });
    await add({ fecha: '2026-11-21', concepto: 'Medio cero positivo', importe: 100000,
      fudoTipo: 'venta', ventaId: 'V-CERO-A', medioId: cero, hora: 10 });
    await add({ fecha: '2026-11-21', concepto: 'Medio cero negativo', importe: 100000, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-CERO-B', medioId: cero, hora: 11 });
    await add({ fecha: '2026-11-22', concepto: 'Medio con total negativo', importe: 50000, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-SOLO-ANUL', medioId: soloAnul, hora: 18 });
    await add({ fecha: '2026-11-23', concepto: 'Venta sin medio de pago', importe: 25000,
      fudoTipo: 'venta', ventaId: 'V-SIN-MEDIO', medioId: null, hora: 12 });
    await add({ fecha: '2026-11-23', concepto: 'Venta con medio pendiente sin canal', importe: 15000,
      fudoTipo: 'venta', ventaId: 'V-SIN-CANAL', medioId: pendiente, hora: 12 });
    await add({ fecha: '2026-11-24', concepto: 'Venta con sentido salida', importe: 700, sentido: 'salida',
      fudoTipo: 'venta', ventaId: 'V-VENTA-SALIDA', medioId: efectivo, hora: 14 });
    await add({ fecha: '2026-11-25', concepto: 'Hora válida con cero a la izquierda', importe: 44444,
      fudoTipo: 'venta', ventaId: 'V-HORA-09', medioId: efectivo, hora: '09' });
    await add({ fecha: '2026-11-25', concepto: 'Hora 24 inválida', importe: 11111,
      fudoTipo: 'venta', ventaId: 'V-HORA-24', medioId: efectivo, hora: '24' });
    await add({ fecha: '2026-11-25', concepto: 'Hora no numérica', importe: 22222,
      fudoTipo: 'venta', ventaId: 'V-HORA-ABC', medioId: qr, hora: 'abc' });
    await add({ fecha: '2026-11-25', concepto: 'Sin hora en el detalle', importe: 33333,
      fudoTipo: 'venta', ventaId: 'V-HORA-SIN', medioId: arbol, hora: null });
    await add({ fecha: '2026-11-26', concepto: 'Propuesta descartada', importe: 777777,
      fudoTipo: 'venta', ventaId: 'V-DESC', medioId: efectivo, hora: 11, descartada: true });
    await add({ fecha: '2026-11-26', concepto: 'Propuesta requiere IA', importe: 888888,
      fudoTipo: 'venta', ventaId: 'V-IA', medioId: efectivo, hora: 11, requiereIA: true });
    await add({ fecha: '2026-11-26', concepto: 'Propina desde Mercado Pago', importe: 150000,
      fudoTipo: 'propina_mp', ventaId: 'V-PROP', medioId: null, hora: 11, propina: 150000 });
    await add({ fecha: '2026-11-27', concepto: 'Gasto de Fudo', importe: 99999,
      fudoTipo: 'gasto', ventaId: null, medioId: efectivo, hora: 12 });
    await add({ fecha: '2026-11-27', concepto: 'Movimiento de caja de Fudo', importe: 55555,
      fudoTipo: 'movimiento_caja', ventaId: null, medioId: efectivo, hora: 12 });
    await add({ fecha: '2026-11-27', concepto: 'Consumo interno de Fudo', importe: 44444,
      fudoTipo: 'consumo_interno', ventaId: null, medioId: efectivo, hora: 12 });
    await add({ fecha: '2026-11-27', concepto: 'Propuesta sin tipo Fudo', importe: 33333,
      fudoTipo: null, ventaId: null, medioId: efectivo, hora: 12 });
    return { libro, medios: { efectivo, qr, pedidos, arbol, cero, soloAnul, pendiente } };
  }));

  const libroBCont = await conPostgres((bd) => bd.begin(async (tx) => {
    const libro = await crearLibro(tx, perfiles.duenoB.id, 'Café Sintético B 210', '2025-12-01');
    await tx`set local session_replication_role = replica`;
    const efectivo = await crearMedio(tx, libro.libroId, 'Efectivo B', libro.caja, 'salon');
    const impB = await crearImportacion(tx, libro, perfiles.duenoB.id, 'bordes-b-210.xlsx');
    let linea = 2;
    const add = (p: Omit<FilaSintetica, 'libro' | 'importacionId' | 'linea'>) =>
      insertarPropuesta(tx, { ...p, libro, importacionId: impB, linea: linea++ });
    await add({ fecha: '2025-12-10', concepto: 'Hora 24 en diciembre', importe: 12000,
      fudoTipo: 'venta', ventaId: 'V-B-DIC-1', medioId: efectivo, hora: '24' });
    await add({ fecha: '2025-12-11', concepto: 'Hora inválida en diciembre', importe: 8000,
      fudoTipo: 'venta', ventaId: 'V-B-DIC-2', medioId: efectivo, hora: 'abc' });
    await add({ fecha: '2026-01-10', concepto: 'Venta enero cruce de año', importe: 40000,
      fudoTipo: 'venta', ventaId: 'V-B-ENE-1', medioId: efectivo, hora: 10 });
    await add({ fecha: '2026-01-11', concepto: 'Anulación huérfana enero', importe: 5000, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-B-ENE-ANUL', medioId: efectivo, hora: 12 });
    await add({ fecha: '2026-05-10', concepto: 'Venta con mes anterior vacío', importe: 25000,
      fudoTipo: 'venta', ventaId: 'V-B-MAY-1', medioId: efectivo, hora: '99' });
    await add({ fecha: '2026-06-10', concepto: 'Anulada madrugada junio', importe: 6000,
      fudoTipo: 'venta', ventaId: 'V-B-JUN-1', medioId: efectivo, hora: 23 });
    await add({ fecha: '2026-06-10', concepto: 'Anulación madrugada junio', importe: 6000, sentido: 'salida',
      fudoTipo: 'anulacion', ventaId: 'V-B-JUN-1', medioId: efectivo, hora: 23 });
    return { libro, medios: { efectivo } };
  }));

  libroA = libroACont.libro;
  mediosA = libroACont.medios;
  libroB = libroBCont.libro;
  mediosB = libroBCont.medios;
}

beforeAll(async () => {
  await prepararMotor();
  const [duenoA, duenoB, tercero, miembroSinVer, exMiembro] = await Promise.all([
    entrar(`v210-dueno-a-${randomUUID()}@example.com`, true),
    entrar(`v210-dueno-b-${randomUUID()}@example.com`, true),
    entrar(`v210-tercero-${randomUUID()}@example.com`, true),
    entrar(`v210-sin-ver-${randomUUID()}@example.com`, true),
    entrar(`v210-ex-miembro-${randomUUID()}@example.com`, true),
  ]);
  perfiles = { duenoA, duenoB, tercero, miembroSinVer, exMiembro };
  await conPostgres(async (bd) => {
    for (const perfil of [duenoA, duenoB, tercero, miembroSinVer, exMiembro]) {
      await bd`insert into public.usuarios (id) values (${perfil.id}) on conflict do nothing`;
    }
  });
  await sembrarMundo();
  // Membresías sin permiso 'ver' y exmiembro (se crea y se borra) para la matriz G5.
  await conPostgres(async (bd) => {
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${libroA.sujetoId}, ${perfiles.miembroSinVer.id}, 'profesional', array[]::text[], 'contador')`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${libroA.sujetoId}, ${perfiles.exMiembro.id}, 'profesional', array['ver'], 'contador')`;
    await bd`delete from public.membresias where sujeto_id = ${libroA.sujetoId} and usuario_id = ${perfiles.exMiembro.id}`;
  });
}, 120_000);

afterAll(liberarMotor);

async function filasCrudas(libroId: string, mes: string, usuarioId: string): Promise<FilaVentaFudoInicio[]> {
  const periodoAnterior = mesAnteriorA(mes);
  const inicioMes = `${mes}-01`;
  const inicioMesAnterior = `${periodoAnterior}-01`;
  return conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({
      sub: usuarioId, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
    })}, true)`;
    return tx<FilaVentaFudoInicio[]>`
      select
        to_char(p.fecha, 'YYYY-MM-DD') as fecha,
        (case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end)::text as importe_neto_centavos,
        p.fudo_venta_id,
        mp.canal,
        mp.nombre as medio_nombre,
        case when coalesce(p.fudo_detalle->>'hora_venta', '') ~ '^[0-9]{1,2}$'
          and (p.fudo_detalle->>'hora_venta')::integer between 0 and 23
          then (p.fudo_detalle->>'hora_venta')::integer else null end as hora_venta
      from public.propuestas p
        left join public.medios_pago mp on mp.id = p.medio_pago_id
      where p.libro_id = ${libroId}::uuid
        and p.fudo_tipo in ('venta', 'anulacion')
        and not p.descartada
        and not p.requiere_ia
        and p.fecha >= ${inicioMesAnterior}::date
        and p.fecha < (${inicioMes}::date + interval '1 month')::date
      order by p.fecha, p.id`;
  }));
}

async function referencia(libroId: string, mes: string, usuarioId: string) {
  const periodoAnterior = mesAnteriorA(mes);
  const filas = await filasCrudas(libroId, mes, usuarioId);
  return calcularMetricasVentasInicio(
    mes,
    filas.filter((f) => f.fecha.startsWith(mes)),
    filas.filter((f) => f.fecha.startsWith(periodoAnterior)),
  );
}

async function resumenComo(
  libroId: string, inicioMes: string, inicioMesAnterior: string, sub: string, extraClaims: Record<string, unknown> = {},
): Promise<ResumenVentasFudoInicio> {
  return conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({
      sub, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app', ...extraClaims,
    })}, true)`;
    const filas = await tx.unsafe<{ resumen: ResumenVentasFudoInicio }[]>(
      SQL_VENTAS_FUDO_INICIO, [libroId, inicioMes, inicioMesAnterior]);
    return filas[0].resumen;
  }));
}

function contar(texto: string, buscado: string): number {
  return texto.split(buscado).length - 1;
}

function textoDelPlan(filas: Record<string, unknown>[]): string {
  return filas.map((f) => String(f['QUERY PLAN'])).join('\n');
}

test('R1.2b (#210) · equivalencia exacta con la referencia en 2 libros, 2 meses y ≥1.200 filas Fudo', async () => {
  const filasFiltradas = await conPostgres(async (bd) => (await bd<{ c: number }[]>`
    select count(*)::int as c from public.propuestas
    where libro_id = ${libroA.libroId}::uuid and fudo_tipo in ('venta', 'anulacion')
      and not descartada and not requiere_ia
      and fecha >= '2026-10-01'::date and fecha < '2026-12-01'::date`)[0].c);
  expect(filasFiltradas).toBeGreaterThanOrEqual(1200);

  const casos: { libro: Libro; mes: string; usuario: string }[] = [
    { libro: libroA, mes: '2026-11', usuario: perfiles.duenoA.id },
    { libro: libroA, mes: '2026-10', usuario: perfiles.duenoA.id },
    { libro: libroA, mes: '2026-12', usuario: perfiles.duenoA.id },
    { libro: libroB, mes: '2026-01', usuario: perfiles.duenoB.id },
    { libro: libroB, mes: '2025-12', usuario: perfiles.duenoB.id },
    { libro: libroB, mes: '2026-05', usuario: perfiles.duenoB.id },
    { libro: libroB, mes: '2026-06', usuario: perfiles.duenoB.id },
    { libro: libroB, mes: '2026-08', usuario: perfiles.duenoB.id },
  ];
  for (const { libro, mes, usuario } of casos) {
    const esperado = await referencia(libro.libroId, mes, usuario);
    const inicio = await consultarInicioNegocio(actorDe(usuario), libro.libroId, mes);
    expect(inicio.ventas, `${mes} libro ${libro.libroId}`).toEqual(esperado);
    expect(inicio.ventas.total_mes_centavos, `${mes}: total en texto`).toBe(esperado.total_mes_centavos);
  }

  const nov = (await consultarInicioNegocio(actorDe(perfiles.duenoA.id), libroA.libroId, '2026-11')).ventas;
  expect(BigInt(nov.total_mes_centavos)).toBeGreaterThan(9007199254740993n);
  expect(nov.tiene_horarios).toBe(true);
  expect(nov.por_franja.map((f) => f.clave)).toContain('madrugada');
  expect(nov.por_medio_pago.some((m) => m.nombre === 'Mercado Pago QR')).toBe(true);
  expect(nov.por_medio_pago.some((m) => m.nombre === 'Medio Cero')).toBe(false);
  expect(nov.por_canal.map((c) => c.clave)).toContain('sin_asignar');

  const bMay = (await consultarInicioNegocio(actorDe(perfiles.duenoB.id), libroB.libroId, '2026-05')).ventas;
  expect(bMay.total_mes_centavos).toBe('25000');
  expect(bMay.variacion_decimas).toBeNull();
  expect(bMay.ticket_variacion_decimas).toBeNull();
  expect(bMay.tiene_horarios).toBe(false);
  expect(bMay.por_franja.map((f) => [f.clave, f.tickets])).toEqual([
    ['manana', 0], ['mediodia', 0], ['tarde', 0], ['noche', 0],
  ]);

  const bJun = (await consultarInicioNegocio(actorDe(perfiles.duenoB.id), libroB.libroId, '2026-06')).ventas;
  expect(bJun.total_mes_centavos).toBe('0');
  expect(bJun.tickets_mes).toBe(0);
  expect(bJun.por_franja.map((f) => f.clave)).toEqual(['manana', 'mediodia', 'tarde', 'noche']);

  const bAgo = (await consultarInicioNegocio(actorDe(perfiles.duenoB.id), libroB.libroId, '2026-08')).ventas;
  expect(bAgo).toMatchObject({
    total_mes_centavos: '0', total_mes_anterior_centavos: '0', diferencia_centavos: '0',
    variacion_decimas: null, tickets_mes: 0, tickets_mes_anterior: 0,
    ticket_promedio_centavos: '0', ticket_promedio_anterior_centavos: '0', ticket_variacion_decimas: null,
    promedio_diario_centavos: '0', mejor_dia: null, por_canal: [], por_medio_pago: [], tiene_horarios: false,
  });
  expect(bAgo.por_dia).toHaveLength(31);
  expect(bAgo.por_dia.every((d) => d.importe_centavos === '0')).toBe(true);
  expect(bAgo.por_franja).toHaveLength(4);
  expect(mediosB.efectivo).toBeTruthy();
});

test('R1.2b (#210) · G5: RLS en la agregación, perfiles sin acceso y control negativo al apagarla', async () => {
  const resumenDueno = await resumenComo(libroA.libroId, '2026-11-01', '2026-10-01', perfiles.duenoA.id);
  expect(resumenDueno.mes.total_centavos).not.toBe('0');
  expect(resumenDueno.anterior.total_centavos).not.toBe('0');
  expect(mediosA.efectivo).toBeTruthy();

  const vacio: ResumenVentasFudoInicio = {
    mes: { total_centavos: '0', tickets: 0, total_tickets_positivos_centavos: '0' },
    anterior: { total_centavos: '0', tickets: 0, total_tickets_positivos_centavos: '0' },
    dias: [], medios: [], franjas: [], tiene_horarios: false,
  };
  const sinAcceso: { nombre: string; sub: string; claims?: Record<string, unknown> }[] = [
    { nombre: 'otro libro', sub: perfiles.duenoB.id },
    { nombre: 'tercero', sub: perfiles.tercero.id },
    { nombre: 'miembro sin ver', sub: perfiles.miembroSinVer.id },
    { nombre: 'exmiembro', sub: perfiles.exMiembro.id },
    { nombre: 'aal1', sub: perfiles.duenoA.id, claims: { aal: 'aal1' } },
  ];
  for (const perfil of sinAcceso) {
    const resumen = await resumenComo(libroA.libroId, '2026-11-01', '2026-10-01', perfil.sub, perfil.claims);
    expect(resumen, perfil.nombre).toEqual(vacio);
  }

  await expect(consultarInicioNegocio(actorDe(perfiles.tercero.id), libroA.libroId, '2026-11'))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarInicioNegocio(actorDe(perfiles.duenoB.id), libroA.libroId, '2026-11'))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarInicioNegocio(actorDe(perfiles.miembroSinVer.id), libroA.libroId, '2026-11'))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });

  // Control negativo G5: al apagar RLS en una transacción revertida, el tercero ve las métricas ajenas.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.propuestas disable row level security`;
    await comoUsuarioSQL(tx, perfiles.tercero.id, { actor_tipo: 'persona', canal: 'app' });
    const filas = await tx.unsafe<{ resumen: ResumenVentasFudoInicio }[]>(
      SQL_VENTAS_FUDO_INICIO, [libroA.libroId, '2026-11-01', '2026-10-01']);
    const resumenSinRls = filas[0].resumen;
    expect(resumenSinRls.mes.total_centavos).not.toBe('0');
    expect(resumenSinRls, 'con RLS apagada el tercero ve lo mismo que el dueño').toEqual(resumenDueno);
  });
  const trasControl = await resumenComo(libroA.libroId, '2026-11-01', '2026-10-01', perfiles.tercero.id);
  expect(trasControl).toEqual(vacio);
});

test('R1.2b (#210) · plan con índice propuestas_fudo_inicio, InitPlan único y una sola fila agregada', async () => {
  const plan = await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({
      sub: perfiles.duenoA.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
    })}, true)`;
    const filas = await tx.unsafe(
      `explain (analyze, buffers, verbose, format text) ${SQL_VENTAS_FUDO_INICIO}`,
      [libroA.libroId, '2026-11-01', '2026-10-01'],
    ) as unknown as Record<string, unknown>[];
    return textoDelPlan(filas);
  }));
  const lineas = plan.trim().split('\n').map((l) => l.trim()).filter(Boolean);
  expect(plan).toContain('propuestas_fudo_inicio');
  expect(contar(plan, 'libros_visibles_ids()')).toBe(1);
  expect(lineas.filter((l) => /^InitPlan \d+/.test(l))).toHaveLength(1);
  expect(plan).not.toContain('tiene_permiso');
  expect(lineas[0]).toMatch(/rows=1 width=/);
  expect(lineas[0]).toMatch(/actual time=[\d.]+\.\.[\d.]+ rows=1 loops=1/);

  // La consulta vigente en main (fila por fila, ordenada) sí transfería todo el listado crudo.
  const planCrudo = await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({
      sub: perfiles.duenoA.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
    })}, true)`;
    const filas = await tx.unsafe(`
      explain (analyze, buffers, format text)
      select p.id, to_char(p.fecha, 'YYYY-MM-DD') as fecha,
        (case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end)::text as importe,
        p.fudo_venta_id, mp.canal, mp.nombre as medio_nombre
      from public.propuestas p left join public.medios_pago mp on mp.id = p.medio_pago_id
      where p.libro_id = '${libroA.libroId}'::uuid
        and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada and not p.requiere_ia
        and p.fecha >= '2026-10-01'::date and p.fecha < '2026-12-01'::date
      order by p.fecha, p.id`) as unknown as Record<string, unknown>[];
    return textoDelPlan(filas);
  }));
  const filaCruda = planCrudo.trim().split('\n')[0];
  const filasCrudas = Number(/actual time=[\d.]+\.\.[\d.]+ rows=(\d+) loops=1/.exec(filaCruda)?.[1] ?? '0');
  expect(filasCrudas).toBeGreaterThanOrEqual(1200);
});
