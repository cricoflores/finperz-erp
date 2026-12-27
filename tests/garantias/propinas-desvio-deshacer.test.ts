// #367 (333-B): propinas de Mercado Pago en grupo, confirmar el resto, día con desvío y deshacer un resumen. Datos inventados.
// Los controles negativos cambian la función dentro de una transacción revertida y esperan el rojo.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { herramientasMcp } from '../../apps/web/app/operaciones';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  consultarAlcanceDiasFudo, consultarPropinasFudo, ejecutarComando, revertirResumenVentasFudo, type AlcanceDiasFudo, type PropinasFudo,
} from '../../packages/motor/src/index';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';
import { comoAprobadorSQL } from './mcp-agentes';

let titular: Sesion;
let lector: Sesion;
beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-333b-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-333b-${randomUUID()}@example.com`, true);
}, 30_000);
afterAll(liberarMotor);

type Tx = TransaccionPrueba;
type Venta = { dia: number; medio?: string; importe?: string; propina?: string; id?: string; anula?: boolean; revision?: boolean };
const DIA = 'finperz_privado.confirmar_dia_fudo(uuid,jsonb)';
const PROPINAS = 'finperz_privado.resolver_propinas_mp(uuid,jsonb)';
const MOTIVO = 'finperz_privado.motivo_no_propina_mp(public.propuestas)';
const ANALIZAR = 'finperz_privado.analizar_dias_fudo(uuid,date,date[])';
const DESHACER = 'public.revertir_resumen_ventas_fudo(uuid,uuid,date,text)';
const fecha = (dia: number) => `2026-11-${String(dia).padStart(2, '0')}`;
const persona = (tx: Tx, id = titular.id) => comoUsuarioSQL(tx, id, { actor_tipo: 'persona', canal: 'api' });

async function comando(tx: Tx, operacion: string, datos: object, clave: string = randomUUID()) {
  const [fila] = await tx<{ respuesta: Record<string, unknown>; repetido: boolean }[]>`
    select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return fila;
}
async function mutar(tx: Tx, firma: string, original: string, cambio: string) {
  const [{ d }] = await tx<{ d: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as d`;
  expect(d.split(original), firma).toHaveLength(2);
  await tx.unsafe(d.replace(original, () => cambio));
}
/** Corre la prueba y después la repite con la función rota, una vez por cambio: tiene que ponerse en rojo. */
async function conControl(probar: (tx: Tx) => Promise<void>, firma: string, original: string, cambio: string, ...otros: [string, string][]) {
  await enTransaccionDePrueba(probar);
  for (const [antes, despues] of [[original, cambio], ...otros]) {
    await enTransaccionDePrueba(async (tx) => {
      await mutar(tx, firma, antes, despues);
      await expect(probar(tx), antes).rejects.toMatchObject({ name: 'AssertionError' });
    });
  }
}

const billetera = async (tx: Tx, libro: string) =>
  (await tx<{ id: string }[]>`select id from public.billeteras_mp where libro_id = ${libro}`)[0].id;

async function preparar(tx: Tx, id = titular.id) {
  await persona(tx, id);
  await comando(tx, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await comando(tx, 'responder_finanzas', { lleva_finanzas_personales: false });
  const { respuesta } = await comando(tx, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  const [libro, sujeto] = [String(respuesta.libro_id), String(respuesta.sujeto_id)];
  await comando(tx, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' });
  const crear = async (tipo_cuenta: string, nombre: string) => (await comando(tx, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta, nombre, moneda: 'ARS', ...(tipo_cuenta === 'billetera_mp' ? { cobra_qr_point: true } : {}),
  })).respuesta as { id: string; cuenta_acreditar: { id: string } };
  const cuentas = await tx<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas
    where libro_id = ${libro} and activa and imputable order by codigo`;
  const medio = (nombre: string, cuenta_id: string | null, canal = 'salon') => comando(tx, 'configurar_medio_pago', {
    libro_id: libro, nombre, canal, ...(cuenta_id ? { tipo_destino: 'cuenta', cuenta_id } : { tipo_destino: 'cuenta_corriente_clientes' }),
  });
  await medio('Efectivo', cuentas.find((c) => c.codigo === '1.1.01.01')!.id);
  const mp = await crear('billetera_mp', 'MP Ejemplo');
  await medio('QR', mp.cuenta_acreditar.id);
  await medio('PedidosYa', (await crear('plataforma_delivery', 'PedidosYa Ejemplo')).id, 'delivery');
  await medio('Tarjeta', (await crear('pasarela_cobro', 'Tarjeta Ejemplo')).id);
  // El alta de bancos todavía no está habilitada en la app: la cuenta se agrega directo bajo Bancos y plataformas.
  await tx`reset role`;
  const [banco] = await tx<{ id: string }[]>`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select libro_id, id, codigo || '.90', 'Banco Ejemplo', tipo, naturaleza, 'ARS' from public.cuentas
    where libro_id = ${libro} and codigo = '1.1.01.03' returning id`;
  await persona(tx, id);
  await medio('Transferencia', banco.id);
  await medio('Mercado Pago', banco.id); // Mal apuntado a la cuenta de bancos: decide el nombre.
  await medio('Fiado', null);
  await crear('cc_clientes', 'Cliente Ejemplo');
  return { libro, sujeto, billetera: await billetera(tx, libro) };
}
const importar = (tx: Tx, libro: string, ventas: Venta[]) => comando(tx, 'importar_fudo', {
  libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ventas-ejemplo.xlsx', huella: randomBytes(32).toString('hex'),
  filas: ventas.map((v, i) => ({
    linea: i + 2, fecha: fecha(v.dia), concepto: 'Venta Ejemplo', sentido: v.anula ? 'salida' : 'entrada',
    importe: v.importe ?? '10000', propina: v.propina ?? '0', medio_pago: v.medio ?? 'Efectivo',
    tipo_movimiento: v.anula ? 'anulacion' : 'venta', venta_id: v.id ?? `V-${v.dia}-${i}`, canal_origen: null,
    detalle: { ...(v.medio === 'Fiado' ? { cliente: 'Cliente Ejemplo' } : {}), ...(v.revision ? { estado_origen: 'Eliminada' } : {}) },
    requiere_ia: v.revision ?? false,
  })),
});
const reporteMp = (tx: Tx, libro: string, billetera_id: string, dia: number, bruto_centavos: string) => comando(tx, 'importar_ventas_mp', {
  libro_id: libro, billetera_id, nombre_archivo: 'cobros-ejemplo.csv', huella: randomBytes(32).toString('hex'), filas: [{
    linea: 2, operacion_id: `MP-${dia}-${bruto_centavos}`, creada_en: `${fecha(dia)}T12:00:00-03:00`, aprobada_en: `${fecha(dia)}T12:00:00-03:00`,
    liberada_en: null, estado: 'approved', tipo_operacion: null, bruto_centavos, comision_centavos: null, financiacion_centavos: null,
    neto_centavos: null, devuelto_centavos: null, contracargo_id: null, tipo_pago: null, sub_unidad: null, local_id: null, caja_id: null,
  }],
});
const rechaza = (tx: Tx, hacer: (sp: Tx) => Promise<unknown>, error: object) =>
  expect(tx.savepoint((sp) => hacer(sp as Tx))).rejects.toMatchObject(error);
async function mirarDia(tx: Tx, libro: string, dia: number) {
  const [{ a }] = await tx<{ a: AlcanceDiasFudo }[]>`select public.consultar_alcance_lote_fudo(
    ${libro}::uuid, '2026-11-01'::date, array[${fecha(dia)}::date]) as a`;
  return { ...a.dias[0], huella: a.huella };
}
const confirmarDia = async (tx: Tx, libro: string, dia: number, extra: object = {}) =>
  (await comando(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: fecha(dia), ...extra })).respuesta;
async function mirarPropinas(tx: Tx, libro: string, ventas?: string[]) {
  const [{ p }] = await tx<{ p: PropinasFudo }[]>`select public.consultar_propinas_fudo(
    ${libro}::uuid, ${ventas ? `{${ventas.join(',')}}` : null}::text::uuid[]) as p`;
  return p;
}
const responder = async (tx: Tx, libro: string, ventas: string[], respuesta: string, extra: object = {}) =>
  comando(tx, 'resolver_propinas_mp', { libro_id: libro, ventas, respuesta, huella_esperada: (await mirarPropinas(tx, libro, ventas)).huella, ...extra });
const ventasDe = (tx: Tx, libro: string) => tx<{ id: string; linea: number; medio: string; revisada: boolean; por: string | null; confirmada: boolean }[]>`
  select p.id, p.linea, m.nombre as medio, coalesce((p.fudo_detalle->>'propina_fudo_revisada')::boolean, false) as revisada,
    p.corregida_por as por, p.asiento_id is not null as confirmada
  from public.propuestas p left join public.medios_pago m on m.id = p.medio_pago_id where p.libro_id = ${libro} order by p.fecha, p.linea`;
const asientos = (tx: Tx, libro: string) => tx<{ id: string; fecha: string; tipo: string; total: string }[]>`
  select a.id, a.fecha::text as fecha, a.tipo, sum(r.debe)::text as total from public.asientos a
  join public.renglones r on r.asiento_id = a.id where a.libro_id = ${libro} group by a.id order by a.numero`;
const deshacer = async (tx: Tx, asiento: string, dia: number, actor: Record<string, string> = { actor_tipo: 'persona', canal: 'app' }) => {
  await comoAprobadorSQL(tx, titular.id, actor);
  const [{ r }] = await tx`select public.revertir_resumen_ventas_fudo(${randomUUID()}::uuid, ${asiento}::uuid, ${fecha(dia)}::date, null) as r`;
  await persona(tx);
  return r as { reversa_id: string; propuestas_liberadas: number };
};
async function asistente(tx: Tx, libro: string, sujeto: string) {
  await persona(tx);
  await comando(tx, 'cambiar_llave_ia', { libro_id: libro, modo: 'reglas_aprobadas' });
  const [agente, credencial] = [randomUUID(), randomUUID()];
  await tx`reset role`;
  await tx`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por)
    values (${agente}, ${sujeto}, ${titular.id}, 'Agente de prueba', ${titular.id})`;
  await tx`insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
    values (${sujeto}, ${agente}, ${libro}, 'confirmar_resumen_ventas_fudo', ${titular.id})`;
  await tx`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
    values (${credencial}, ${sujeto}, ${titular.id}, 'Agente de prueba', ${randomBytes(32).toString('hex')}, now() + interval '1 day', ${agente})`;
  return { actor_tipo: 'ia', canal: 'mcp', credencial_id: credencial, agente_id: agente };
}
const mesPreparado = async (tx: Tx, libro: string, aprobado: boolean) => {
  await tx`reset role`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${libro}, '2026-11-01', 'ok', ${titular.id}, 'persona', 'app', ${aprobado ? titular.id : null},
      ${aprobado ? 'Titular Ejemplo' : null}, ${aprobado ? new Date() : null})`;
  await persona(tx);
};
const cincoQr: Venta[] = [1, 2, 3, 4, 5].map((n) => ({ dia: 2, medio: 'QR', propina: String(n * 100) }));

test('1: cinco propinas de Mercado Pago con «sí» quedan revisadas, sin asiento y con su historia', async () => {
  const probar = async (tx: Tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, cincoQr);
    const vistas = await mirarPropinas(tx, libro);
    expect(vistas).toMatchObject({ cantidad: 5, propinas_centavos: '1500' });
    const ids = vistas.ventas.map((v) => v.id);
    expect((await mirarDia(tx, libro, 2)).motivos).toEqual(['propina_sin_revisar']);
    for (const respuesta of ['no', 'no_se']) {
      await responder(tx, libro, ids, respuesta);
      expect((await ventasDe(tx, libro)).some((v) => v.revisada)).toBe(false);
    }
    expect((await responder(tx, libro, ids, 'si')).respuesta).toMatchObject({ ventas: 5, propinas_centavos: '1500' });
    expect(await ventasDe(tx, libro)).toEqual(ids.map((id) => expect.objectContaining({ id, revisada: true, por: titular.id, confirmada: false })));
    expect(await asientos(tx, libro)).toEqual([]);
    expect(await mirarDia(tx, libro, 2)).toMatchObject({ listo: true, total_centavos: '50000' });
    const historia = await tx`select respuesta, count(*)::int as filas, count(distinct tanda_id)::int as tandas, bool_and(respondida_por = ${titular.id}) as mia
      from public.respuestas_propina_fudo where libro_id = ${libro} group by respuesta order by respuesta`;
    expect(historia.map((h) => ({ ...h }))).toEqual(['no', 'no_se', 'si'].map((respuesta) => ({ respuesta, filas: 5, tandas: 1, mia: true })));
  };
  await conControl(probar, PROPINAS, "if v_respuesta = 'si' then", 'if true then', ["if v_respuesta = 'si' then", 'if false then']);
});

test('1: una venta que no corresponde rechaza todas y la nombra; si cambiaron, tampoco se guarda', async () => {
  const casos: [Venta, string, string, string][] = [
    [{ dia: 2, medio: 'Tarjeta', propina: '500' }, 'no se cobró por Mercado Pago', "then 'no se cobró por Mercado Pago'", 'then null'],
    [{ dia: 2, medio: 'Transferencia', propina: '500' }, 'no se cobró por Mercado Pago', "then 'no se cobró por Mercado Pago'", 'then null'],
    [{ dia: 2, medio: 'QR', propina: '500', anula: true }, 'está anulada o descartada', "then 'está anulada o descartada'", 'then null'],
    [{ dia: 2, medio: 'QR', propina: '500', id: 'MIXTA' }, 'mezcla Mercado Pago', "then 'mezcla Mercado Pago con otro medio: revisala aparte'", 'then null'],
  ];
  for (const [venta, motivo, original, cambio] of casos) {
    await conControl(async (tx) => {
      const { libro } = await preparar(tx);
      await importar(tx, libro, [...cincoQr, venta, { dia: 3, id: 'MIXTA' }]);
      const ids = (await ventasDe(tx, libro)).slice(0, 6).map((v) => v.id);
      await rechaza(tx, (sp) => responder(sp, libro, ids, 'si'), { constraint_name: 'propinas_fudo_venta_no_corresponde',
        message: expect.stringMatching(new RegExp(`línea 7 del 02/11/2026 ${motivo}`)) });
      expect((await ventasDe(tx, libro)).some((v) => v.revisada)).toBe(false);
      expect(await tx`select 1 from public.respuestas_propina_fudo where libro_id = ${libro}`).toHaveLength(0);
    }, MOTIVO, original, cambio);
  }
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, cincoQr);
    const ids = (await ventasDe(tx, libro)).map((v) => v.id);
    const { huella } = await mirarPropinas(tx, libro, ids);
    await tx`reset role`;
    await tx`update public.propuestas set fudo_propina = 900 where id = ${ids[0]}`;
    await persona(tx);
    await rechaza(tx, (sp) => responder(sp, libro, ids, 'si', { huella_esperada: huella }), { constraint_name: 'propinas_fudo_cambio' });
    await rechaza(tx, (sp) => responder(sp, libro, [ids[0], ids[0]], 'si'), { code: 'FZ400' });
    await responder(tx, libro, ids, 'si');
    await rechaza(tx, (sp) => responder(sp, libro, ids, 'si'), { message: expect.stringContaining('ya tiene la propina revisada') });
    await confirmarDia(tx, libro, 2);
    await rechaza(tx, (sp) => responder(sp, libro, ids, 'si'), { message: expect.stringContaining('ya está confirmada') });
  }, PROPINAS, "if v_alcance->>'huella' is distinct from p_datos->>'huella_esperada' then", 'if false then');
});

// Las dos puertas: la consulta no la ofrece y el comando la rechaza nombrándola. Cada una con su control.
const apartadas: [string, Venta[], string, string][] = [
  ['eliminada en Fudo y en revisión', [{ dia: 2, medio: 'QR', propina: '500', revision: true }],
    'figura eliminada o anulada en Fudo', 'when p_venta.requiere_ia then'],
  ['con su anulación en otro renglón', [{ dia: 2, medio: 'QR', propina: '500', id: 'ANULADA' }, { dia: 3, medio: 'QR', id: 'ANULADA', anula: true }],
    'tiene su anulación en otro renglón', "when exists (\n      select 1 from public.propuestas x where"],
];
test.each(apartadas)('1: la propina de una venta %s no se responde en grupo', async (_, ventas, motivo, condicion) => {
  const armar = async (tx: Tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [...cincoQr, ...ventas]);
    return { libro, ids: (await ventasDe(tx, libro)).slice(0, 6).map((v) => v.id) };
  };
  const sinCondicion = condicion.startsWith('when exists') ? condicion.replace(/where$/, 'where false and') : 'when false then';
  await conControl(async (tx) => {
    const { libro, ids } = await armar(tx);
    expect((await mirarPropinas(tx, libro)).ventas.map((v) => v.id)).toEqual(ids.slice(0, 5));
    expect(await mirarPropinas(tx, libro, ids)).toMatchObject({ cantidad: 5, propinas_centavos: '1500' });
  }, MOTIVO, condicion, sinCondicion);
  await conControl(async (tx) => {
    const { libro, ids } = await armar(tx);
    await rechaza(tx, (sp) => responder(sp, libro, ids, 'si'), { constraint_name: 'propinas_fudo_venta_no_corresponde',
      message: expect.stringMatching(new RegExp(`línea 7 del 02/11/2026 ${motivo}`)) });
    expect((await ventasDe(tx, libro)).some((v) => v.revisada)).toBe(false);
    expect(await tx`select 1 from public.respuestas_propina_fudo where libro_id = ${libro}`).toHaveLength(0);
  }, MOTIVO, condicion, sinCondicion);
});

test('1: una anulación ajena o descartada por una persona no le quita la propina a una venta vigente', async () => {
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [
      { dia: 2, medio: 'QR', propina: '500', id: 'VIGENTE' }, { dia: 2, medio: 'QR', id: 'OTRA', anula: true },
      { dia: 3, medio: 'QR', id: 'VIGENTE', anula: true, revision: true },
    ]);
    const [vigente, , anulacion] = await ventasDe(tx, libro);
    // Mientras nadie resuelva la anulación, la venta se revisa aparte.
    expect((await mirarPropinas(tx, libro)).cantidad).toBe(0);
    await comando(tx, 'resolver_venta_fudo', { libro_id: libro, propuesta_id: anulacion.id, decision: 'no_fue_venta' });
    // El mismo número en otra fuente de Fudo (movimientos de caja) y en otro libro.
    await comando(tx, 'importar_fudo', { libro_id: libro, formato: 'fudo_movimientos_caja', nombre_archivo: 'caja-ejemplo.xlsx',
      huella: randomBytes(32).toString('hex'), filas: [{ linea: 2, fecha: fecha(2), concepto: 'Egreso Ejemplo', sentido: 'salida', importe: '500',
        propina: '0', medio_pago: 'QR', tipo_movimiento: 'movimiento_caja', venta_id: 'VIGENTE', canal_origen: null,
        detalle: { comentario: 'Egreso Ejemplo' }, requiere_ia: false }] });
    const [{ n }] = await tx`select count(*)::int as n from public.propuestas p join public.propuestas v on v.id = ${vigente.id}
      where p.fudo_tipo = 'movimiento_caja' and p.fudo_venta_id = v.fudo_venta_id and p.medio_pago_id = v.medio_pago_id`;
    expect(n).toBe(1);
    const ajeno = await preparar(tx, lector.id);
    await importar(tx, ajeno.libro, [{ dia: 2, medio: 'QR', id: 'VIGENTE', anula: true }]);
    await persona(tx);
    expect((await mirarPropinas(tx, libro)).ventas.map((v) => v.id)).toEqual([vigente.id]);
    expect((await responder(tx, libro, [vigente.id], 'si')).respuesta).toMatchObject({ ventas: 1, propinas_centavos: '500' });
  }, MOTIVO, `x.libro_id = p_venta.libro_id and x.fudo_venta_id = p_venta.fudo_venta_id
        and x.fudo_tipo = 'anulacion' and x.medio_pago_id = p_venta.medio_pago_id`, "x.fudo_venta_id = p_venta.fudo_venta_id and x.fudo_tipo = 'anulacion'",
  ['x.fudo_venta_id = p_venta.fudo_venta_id', 'true'],
  ["x.fudo_tipo = 'anulacion'", "x.id <> p_venta.id"], ["(not x.descartada or x.motivo_descarte = 'neto_cero_del_dia')", 'true']);
});

test('2: de trece ventas se confirman doce; la resuelta va en un complementario y el día suma 39.000', async () => {
  const trece: Venta[] = [...Array.from({ length: 12 }, () => ({ dia: 2, importe: '300000' })), { dia: 2, importe: '300000', revision: true }];
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, trece);
    const visto = await mirarDia(tx, libro, 2);
    expect(visto).toMatchObject({ ventas: 12, total_centavos: '3600000', en_revision: 1, en_revision_centavos: '300000', motivos: ['venta_en_revision'] });
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2, { huella_esperada: '0'.repeat(32) }), { constraint_name: 'resumen_dia_cambio' });
    expect(await confirmarDia(tx, libro, 2, { huella_esperada: visto.huella }))
      .toMatchObject({ propuestas: 12, pendientes_revision: 1, pendientes_revision_centavos: '300000' });
    const quedo = (await ventasDe(tx, libro)).filter((v) => !v.confirmada);
    expect(quedo.map((v) => v.linea)).toEqual([14]);
    await rechaza(tx, (sp) => comando(sp, 'preparar_cierre', { libro_id: libro, mes: '2026-11-01', resultado_control: 'ok' }), { code: 'FZ409' });
    await comando(tx, 'resolver_venta_fudo', { libro_id: libro, propuesta_id: quedo[0].id, decision: 'si_fue_venta' });
    await confirmarDia(tx, libro, 2, { huella_esperada: (await mirarDia(tx, libro, 2)).huella });
    expect((await asientos(tx, libro)).map((a) => [a.fecha, a.total])).toEqual([[fecha(2), '3600000'], [fecha(2), '300000']]);
  }, ANALIZAR, 'filter (where v.en_revision), 0) as total_en_revision', ', 0) as total_en_revision');
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, trece);
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2, { huella_esperada: '0'.repeat(32) }), { constraint_name: 'resumen_dia_cambio' });
  }, DIA, "is distinct from p_datos->>'huella_esperada' then", 'is null then');
  // Solo se aparta lo que está en revisión: lo demás sigue frenando el día entero.
  await enTransaccionDePrueba(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [{ dia: 2 }, { dia: 2, medio: 'Medio Nuevo' }, { dia: 3 }, { dia: 3, medio: 'QR', propina: '500' }]);
    for (const dia of [2, 3]) {
      const { huella } = await mirarDia(tx, libro, dia);
      await rechaza(tx, (sp) => confirmarDia(sp, libro, dia, { huella_esperada: huella }), { code: 'FZ409' });
    }
    expect(await asientos(tx, libro)).toEqual([]);
  });
});

test('3: el día con desvío pide el sí con la diferencia vista; queda un asiento, sin ajuste y registrado', async () => {
  const conDesvio = async (tx: Tx) => {
    const negocio = await preparar(tx);
    await importar(tx, negocio.libro, [{ dia: 2, medio: 'QR', importe: '100000' }, { dia: 2, importe: '40000' }]);
    await reporteMp(tx, negocio.libro, negocio.billetera, 2, '90000');
    return negocio;
  };
  await conControl(async (tx) => {
    const { libro, sujeto, billetera: id } = await conDesvio(tx);
    const visto = await mirarDia(tx, libro, 2);
    expect(visto).toMatchObject({ motivos: ['desvio_mp'], desvios: [{ billetera_id: id, canal: 'mp', diferencia_centavos: '10000' }] });
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2), { constraint_name: 'resumen_dia_con_desvio', message: expect.stringContaining('MP Ejemplo') });
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2, { huella_esperada: visto.huella }), { constraint_name: 'resumen_dia_con_desvio' });
    const ia = await asistente(tx, libro, sujeto);
    await comoUsuarioSQL(tx, titular.id, ia);
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2), { constraint_name: 'resumen_dia_con_desvio' });
    await persona(tx);
    expect(await asientos(tx, libro)).toEqual([]);

    const acepta = { desvios_aceptados: visto.desvios.map((d) => ({ billetera_id: d.billetera_id, diferencia_centavos: d.diferencia_centavos })) };
    const { asiento_id } = await confirmarDia(tx, libro, 2, { huella_esperada: visto.huella, ...acepta });
    expect(await asientos(tx, libro)).toEqual([{ id: asiento_id, fecha: fecha(2), tipo: 'automatico', total: '140000' }]);
    const guardado = await tx`select origen, billetera_mp_id, cuenta_id, diferencia_centavos::text as diferencia, asiento_id, aceptado_por, aceptado_en is not null as cuando
      from public.desvios_aceptados where libro_id = ${libro}`;
    expect({ ...guardado[0] }).toEqual({ origen: 'fudo', billetera_mp_id: id, cuenta_id: null, diferencia: '10000', asiento_id, aceptado_por: titular.id, cuando: true });
    expect(await tx`select 1 from public.auditoria where accion = 'aceptar_desvio' and detalle->>'libro_id' = ${libro}`).toHaveLength(1);
  }, DIA, "if v_aceptados = '[]' and v_desvios <> '[]' then", 'if false then');

  // El sí del asistente no vale, tampoco directo a la función.
  await conControl(async (tx) => {
    const { libro, sujeto, billetera: id } = await conDesvio(tx);
    const datos = { libro_id: libro, fecha: fecha(2), desvios_aceptados: [{ billetera_id: id, diferencia_centavos: '10000' }] };
    await comoUsuarioSQL(tx, titular.id, await asistente(tx, libro, sujeto));
    await rechaza(tx, (sp) => comando(sp, 'confirmar_resumen_ventas_fudo', datos), { constraint_name: 'desvio_solo_persona' });
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2, { huella_esperada: '0'.repeat(32) }),
      { constraint_name: 'resumen_huella_solo_persona', message: expect.stringContaining('huella_esperada') });
    await persona(tx);
    expect(await asientos(tx, libro)).toEqual([]);
  }, DIA, "is distinct from 'persona' then", "= 'nadie' then");

  // Si la diferencia cambió, el sí anterior no sirve.
  await conControl(async (tx) => {
    const { libro, billetera: id } = await conDesvio(tx);
    const { huella } = await mirarDia(tx, libro, 2);
    await reporteMp(tx, libro, id, 2, '3000');
    const acepta = (diferencia_centavos: string) => ({ desvios_aceptados: [{ billetera_id: id, diferencia_centavos }] });
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2, acepta('10000')), { constraint_name: 'resumen_desvio_cambio' });
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2, { huella_esperada: huella, ...acepta('7000') }), { constraint_name: 'resumen_dia_cambio' });
    await confirmarDia(tx, libro, 2, acepta('7000'));
    expect(await asientos(tx, libro)).toHaveLength(1);
  }, DIA, "d->'diferencia_centavos') order by d->>'billetera_id') from jsonb_array_elements(v_aceptados) d)", "(select d2->'diferencia_centavos' from jsonb_array_elements(v_desvios) d2)) order by d->>'billetera_id') from jsonb_array_elements(v_aceptados) d)");

  // La propina no es parte de la diferencia, y un sí de más tampoco pasa.
  await enTransaccionDePrueba(async (tx) => {
    const { libro, billetera: id } = await preparar(tx);
    await importar(tx, libro, [{ dia: 2, medio: 'QR', importe: '100000', propina: '10000' }]);
    await reporteMp(tx, libro, id, 2, '100000');
    expect((await mirarDia(tx, libro, 2)).desvios).toEqual([]);
    await responder(tx, libro, (await ventasDe(tx, libro)).map((v) => v.id), 'si');
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2, { desvios_aceptados: [{ billetera_id: id, diferencia_centavos: '10000' }] }),
      { constraint_name: 'resumen_desvio_cambio' });
    await confirmarDia(tx, libro, 2);
    expect(await tx`select 1 from public.desvios_aceptados where libro_id = ${libro}`).toHaveLength(0);
  });
});

test('3: un día que da cero con desvío también pide el sí, y con el sí queda registrado sin asiento', async () => {
  // El día 10 solo en la importación o en su borde: al descartar sus ventas, el desvío deja de verse.
  const RESUMEN = "if (v_res->>'propuestas')::integer = 0 then return v_res; end if;";
  const despuesDeConfirmar = `${RESUMEN}
    v_desvios := finperz_privado.desvios_del_dia(public.consultar_desvio_mp(p_libro, date_trunc('month', v_fecha::timestamp)::date, null), v_fecha);`;
  const ceroConDesvio = async (tx: Tx, resto: Venta[]) => {
    const { libro, billetera: id } = await preparar(tx);
    await importar(tx, libro, [{ dia: 10, medio: 'QR', id: 'CERO' }, { dia: 10, medio: 'QR', id: 'CERO', anula: true }, ...resto]);
    await reporteMp(tx, libro, id, 10, '10000');
    const visto = await mirarDia(tx, libro, 10);
    expect(visto).toMatchObject({ motivos: ['desvio_mp'], genera_asiento: false, desvios: [{ billetera_id: id, diferencia_centavos: '-10000' }] });
    return { libro, id, huella: visto.huella, si: { desvios_aceptados: [{ billetera_id: id, diferencia_centavos: '-10000' }] } };
  };
  const escrito = async (tx: Tx, libro: string) => {
    const [fila] = await tx`select
      (select count(*)::int from public.propuestas where libro_id = ${libro} and descartada) as descartadas,
      (select count(*)::int from public.desvios_aceptados where libro_id = ${libro}) as aceptados,
      (select count(*)::int from public.asientos where libro_id = ${libro}) as asientos,
      (select count(*)::int from public.auditoria where detalle->>'libro_id' = ${libro}
        and accion in ('confirmar_resumen_ventas_fudo', 'aceptar_desvio')) as auditados`;
    return { ...fila };
  };
  for (const resto of [[], [{ dia: 12 }]] as Venta[][]) {
    await conControl(async (tx) => {
      const { libro, huella } = await ceroConDesvio(tx, resto);
      for (const extra of [{}, { huella_esperada: huella }]) {
        await rechaza(tx, (sp) => confirmarDia(sp, libro, 10, extra), { constraint_name: 'resumen_dia_con_desvio' });
      }
      expect(await escrito(tx, libro)).toEqual({ descartadas: 0, aceptados: 0, asientos: 0, auditados: 0 });
    }, DIA, RESUMEN, despuesDeConfirmar);
    await conControl(async (tx) => {
      const { libro, id, huella, si } = await ceroConDesvio(tx, resto);
      await expect(tx.savepoint((sp) => confirmarDia(sp as Tx, libro, 10, { huella_esperada: huella, ...si })))
        .resolves.toMatchObject({ propuestas: 2, asiento_id: null, desvios_aceptados: [{ billetera_id: id, diferencia_centavos: '-10000' }] });
      const [guardado] = await tx`select fecha::text as fecha, origen, billetera_mp_id, diferencia_centavos::text as diferencia, asiento_id, aceptado_por
        from public.desvios_aceptados where libro_id = ${libro}`;
      expect({ ...guardado }).toEqual({
        fecha: fecha(10), origen: 'fudo', billetera_mp_id: id, diferencia: '-10000', asiento_id: null, aceptado_por: titular.id });
      expect(await confirmarDia(tx, libro, 10)).toMatchObject({ propuestas: 0 });
      expect(await escrito(tx, libro)).toEqual({ descartadas: 2, aceptados: 1, asientos: 0, auditados: 2 });
    }, DIA, RESUMEN, despuesDeConfirmar);
  }
});

async function principalYComplementario(tx: Tx) {
  const negocio = await preparar(tx);
  await importar(tx, negocio.libro, [{ dia: 2, importe: '100000' }, { dia: 2, importe: '200000' }, { dia: 2, importe: '3000', revision: true }]);
  const principal = String((await confirmarDia(tx, negocio.libro, 2)).asiento_id);
  const [apartada] = (await ventasDe(tx, negocio.libro)).filter((v) => !v.confirmada);
  await comando(tx, 'resolver_venta_fudo', { libro_id: negocio.libro, propuesta_id: apartada.id, decision: 'si_fue_venta' });
  return { ...negocio, principal, complementario: String((await confirmarDia(tx, negocio.libro, 2)).asiento_id) };
}
const pendientes = async (tx: Tx, libro: string) => (await ventasDe(tx, libro)).filter((v) => !v.confirmada).map((v) => v.linea);

test('4: deshacer devuelve solo las ventas de ese resumen y después se confirman otra vez sin duplicar', async () => {
  await conControl(async (tx) => {
    const { libro, principal, complementario } = await principalYComplementario(tx);
    await rechaza(tx, (sp) => comando(sp, 'revertir_asiento', { asiento_id: complementario, motivo: 'Prueba' }),
      { constraint_name: 'resumen_fudo_reversa_propia', message: expect.stringContaining('revertir resumen de ventas') });
    expect(await deshacer(tx, complementario, 2)).toMatchObject({ propuestas_liberadas: 1 });
    expect(await pendientes(tx, libro)).toEqual([4]);
    await rechaza(tx, (sp) => deshacer(sp, complementario, 2), { constraint_name: 'resumen_agente_ya_revertido' });
    await confirmarDia(tx, libro, 2);
    expect(await deshacer(tx, principal, 2)).toMatchObject({ propuestas_liberadas: 2 });
    expect(await pendientes(tx, libro)).toEqual([2, 3]);
    await confirmarDia(tx, libro, 2);
    expect(await pendientes(tx, libro)).toEqual([]);
    const total = await tx`select sum(r.haber - r.debe)::text as ventas, bool_and(a.fecha = '2026-11-02') as misma_fecha, count(distinct a.id)::int as asientos
      from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
      where a.libro_id = ${libro} and c.tipo = 'ingreso'`;
    expect({ ...total[0] }).toEqual({ ventas: '303000', misma_fecha: true, asientos: 6 });
  }, 'finperz_privado.revertir_asiento(uuid,date,text,text,text)', 'if finperz_privado.es_resumen_fudo(p_asiento) and', 'if false and');
});

test('4: lo que deshizo una persona no lo vuelve a confirmar un asistente; la persona sí', async () => {
  await conControl(async (tx) => {
    const { libro, sujeto } = await preparar(tx);
    await importar(tx, libro, [{ dia: 1 }, { dia: 2, medio: 'QR' }]);
    const { asiento_id } = await confirmarDia(tx, libro, 2);
    const ia = await asistente(tx, libro, sujeto);
    await persona(tx);
    await deshacer(tx, String(asiento_id), 2);
    await comoUsuarioSQL(tx, titular.id, ia);
    await rechaza(tx, (sp) => confirmarDia(sp, libro, 2), { constraint_name: 'controles_dia_fudo', message: expect.stringContaining('A3') });
    // Los demás días los sigue confirmando el asistente.
    await expect(tx.savepoint((sp) => confirmarDia(sp as Tx, libro, 1))).resolves.toMatchObject({ propuestas: 1 });
    await persona(tx);
    expect(await pendientes(tx, libro)).toEqual([3]);
    expect(await confirmarDia(tx, libro, 2)).toMatchObject({ propuestas: 1 });
    expect(await pendientes(tx, libro)).toEqual([]);
  }, 'finperz_privado.fallas_previas_dia_fudo(uuid,date)', 'where a.libro_id = p_libro and a.fecha = p_fecha', 'where false',
  ['where a.libro_id = p_libro and a.fecha = p_fecha', 'where a.libro_id = p_libro']);
});

test('4: la protección de las ventas se abre solo dentro del comando y para ese asiento', async () => {
  await conControl(async (tx) => {
    const { libro, principal, complementario } = await principalYComplementario(tx);
    const soltar = (asiento: string) => async (sp: Tx) => {
      await sp`reset role`;
      await sp`update public.propuestas set asiento_id = null, cuenta_cobro_resumen_id = null, cuenta_venta_resumen_id = null where asiento_id = ${asiento}`;
    };
    await rechaza(tx, soltar(principal), { constraint_name: 'propuestas_confirmadas_inmutables' });
    await deshacer(tx, complementario, 2);
    await rechaza(tx, soltar(principal), { constraint_name: 'propuestas_confirmadas_inmutables' });
    expect(await pendientes(tx, libro)).toEqual([4]);
    // Un asiento cualquiera no se deshace por acá.
    const [cuenta, otra] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and activa and imputable and codigo in ('1.1.01.01', '4.1.01') order by codigo`;
    const manual = (await comando(tx, 'registrar_asiento', { libro_id: libro, fecha: fecha(2), tipo: 'manual', motivo: 'Prueba',
      renglones: [{ cuenta_id: cuenta.id, debe: '100' }, { cuenta_id: otra.id, haber: '100' }] })).respuesta;
    await rechaza(tx, (sp) => deshacer(sp, String(manual.id), 2), { code: 'P0002' });
  }, 'finperz_privado.rechazar_cambio_propuesta()', 'r.asiento_id = old.asiento_id and r.transaccion', 'r.transaccion');
});

test.each([
  ['preparado', false, 'resumen_reversa_cierre_preparado', "where libro_id = v_libro.id and mes = date_trunc('month', v_resumen.fecha::timestamp)::date", 'where false'],
  ['cerrado', true, 'periodo_cerrado', '  perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_resumen.fecha);\n', ''],
])('5: con el mes %s, deshacer se rechaza y no cambia nada', async (_, aprobado, constraint_name, original, cambio) => {
  await conControl(async (tx) => {
    const { libro, principal } = await principalYComplementario(tx);
    await mesPreparado(tx, libro, aprobado);
    await rechaza(tx, (sp) => deshacer(sp, principal, 2), { constraint_name });
    await persona(tx);
    expect(await pendientes(tx, libro)).toEqual([]);
    expect(await asientos(tx, libro)).toHaveLength(2);
  }, DESHACER, original, cambio);
});

test('permisos: otro libro, solo lectura, IA y credencial de asistente se rechazan; los registros no se cambian', async () => {
  const probar = async (tx: Tx) => {
    const { libro, sujeto, billetera: id, principal } = await principalYComplementario(tx);
    await importar(tx, libro, [{ dia: 3, medio: 'QR', propina: '500' }]);
    const [{ id: venta }] = (await ventasDe(tx, libro)).slice(-1);
    const { huella } = await mirarPropinas(tx, libro, [venta]);
    const datos = { libro_id: libro, ventas: [venta], respuesta: 'si', huella_esperada: huella };
    const propinas = (sp: Tx) => comando(sp, 'resolver_propinas_mp', datos);
    const dia = (sp: Tx) => confirmarDia(sp, libro, 3, { huella_esperada: huella });
    await tx`reset role`;
    await tx`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await persona(tx, lector.id);
    for (const pedir of [propinas, dia, (sp: Tx) => mirarPropinas(sp, libro)]) await rechaza(tx, pedir, { code: 'P0002' });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`;
    await persona(tx, lector.id);
    for (const pedir of [propinas, dia]) await rechaza(tx, pedir, { constraint_name: 'propuestas_permiso_confirmar' });
    const ia = await asistente(tx, libro, sujeto);
    for (const actor of [{ actor_tipo: 'ia', canal: 'api' }, ia]) {
      await comoUsuarioSQL(tx, titular.id, actor);
      await rechaza(tx, propinas, { code: '42501' });
      await rechaza(tx, dia, { code: '42501' });
      await rechaza(tx, (sp) => deshacer(sp, principal, 2, actor), { constraint_name: 'resumen_reversa_solo_persona' });
      await comoUsuarioSQL(tx, titular.id, actor);
      await tx`reset role`; // Sin el despachador adelante, la función tampoco lo acepta.
      await rechaza(tx, (sp) => sp`select finperz_privado.resolver_propinas_mp(${libro}::uuid, ${JSON.stringify(datos)}::text::jsonb)`,
        { constraint_name: 'propinas_fudo_solo_persona' });
    }
    await persona(tx);
    await propinas(tx);
    await tx`reset role`;
    await tx`insert into public.desvios_aceptados (libro_id, fecha, origen, billetera_mp_id, diferencia_centavos, aceptado_por)
      values (${libro}, ${fecha(2)}, 'mercado_pago', ${id}, 100, ${titular.id})`;
    for (const tabla of ['respuestas_propina_fudo', 'desvios_aceptados']) {
      for (const orden of [`update public.${tabla} set libro_id = libro_id`, `delete from public.${tabla}`, `truncate public.${tabla}`]) {
        await rechaza(tx, (sp) => sp.unsafe(orden), { constraint_name: `${tabla}_inmutables` });
      }
    }
  };
  await enTransaccionDePrueba(async (tx) => {
    const [{ servicio }] = await tx`select has_function_privilege('service_role', 'public.consultar_propinas_fudo(uuid,uuid[])', 'execute') as servicio`;
    expect(servicio).toBe(false);
  });
  await conControl(probar, PROPINAS, "is distinct from 'persona' then", "= 'nadie' then",
    ['  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);\n', '']);
  expect(Object.hasOwn(herramientasMcp, 'resolver_propinas_mp')).toBe(false);
});

test('el motor lee y ejecuta lo mismo que la base, y deshacer pide el segundo factor', async () => {
  const duena = await entrar(`motor-333b-${randomUUID()}@example.com`, true);
  const sesion = <T>(hacer: (tx: Tx) => Promise<T>) => conPostgres((bd) => bd.begin(async (tx) => {
    await persona(tx, duena.id);
    return hacer(tx);
  })) as Promise<T>;
  const libro = await sesion(async (tx) => {
    const n = await preparar(tx, duena.id);
    await importar(tx, n.libro, [{ dia: 2, medio: 'QR', importe: '100000', propina: '500' }]);
    await reporteMp(tx, n.libro, n.billetera, 2, '90000');
    return n.libro;
  });
  const actor = { id: duena.id, contexto: { actor_tipo: 'persona', canal: 'app' }, confirmarSegundoFactor: async () => {} } as const;
  const { ventas } = await consultarPropinasFudo(actor, libro);
  const { huella } = await consultarPropinasFudo(actor, libro, ventas.map((v) => v.id));
  await ejecutarComando(actor, 'resolver_propinas_mp', randomUUID(), { libro_id: libro, ventas: ventas.map((v) => v.id), respuesta: 'si', huella_esperada: huella });
  const { dias: [dia], huella: huellaDia } = await consultarAlcanceDiasFudo(actor, libro, '2026-11', [fecha(2)]);
  const pedir = (extra: object = {}) => ejecutarComando(actor, 'confirmar_resumen_ventas_fudo', randomUUID(), { libro_id: libro, fecha: fecha(2), ...extra });
  await expect(pedir()).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('diferencia') });
  const { asiento_id } = await pedir({ huella_esperada: huellaDia,
    desvios_aceptados: dia.desvios.map(({ billetera_id, diferencia_centavos }) => ({ billetera_id, diferencia_centavos })) });
  const revertir = (extra: object) => revertirResumenVentasFudo(actor, randomUUID(), { asiento_id, fecha: fecha(2), ...extra });
  await expect(revertir({})).rejects.toMatchObject({ codigo: 'prohibido' });
  expect(await revertir({ segundo_factor: duena.segundoFactor() })).toMatchObject({ propuestas_liberadas: 1 });
}, 60_000);
