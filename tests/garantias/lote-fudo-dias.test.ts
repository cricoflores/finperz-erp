// #366 (333-A): lote de ventas de Fudo por días elegidos y propinas que no frenan. Datos inventados.
// Los controles negativos cambian la función dentro de una transacción revertida y esperan el rojo.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { herramientasMcp } from '../../apps/web/app/operaciones';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { consultarAlcanceDiasFudo, type AlcanceDiasFudo } from '../../packages/motor/src/index';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

let titular: Sesion;
let lector: Sesion;
beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-dias-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-dias-${randomUUID()}@example.com`, true);
}, 30_000);
afterAll(liberarMotor);

type Tx = TransaccionPrueba;
type Venta = { dia: number; medio?: string; importe?: string; propina?: string; id?: string; anula?: boolean; revision?: boolean };
const CONFIRMAR = 'finperz_privado.confirmar_lote_fudo(uuid,jsonb)';
const ANALIZAR = 'finperz_privado.analizar_dias_fudo(uuid,date,date[])';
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
  await medio('MP disponible', mp.id);
  await medio('PedidosYa', (await crear('plataforma_delivery', 'PedidosYa Ejemplo')).id, 'delivery');
  await medio('Tarjeta', (await crear('pasarela_cobro', 'Tarjeta Ejemplo')).id);
  // El alta de bancos todavía no está habilitada en la app: la cuenta se agrega directo bajo Bancos y plataformas.
  await tx`reset role`;
  const [banco] = await tx<{ id: string }[]>`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select libro_id, id, codigo || '.90', 'Banco Ejemplo', tipo, naturaleza, 'ARS' from public.cuentas
    where libro_id = ${libro} and codigo = '1.1.01.03' returning id`;
  // Como en el mapa de cobros: el banco también es el último paso del camino de Mercado Pago, y sigue siendo un banco.
  await tx`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, '[]'::jsonb)`;
  await tx`insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id)
    values (${libro}, 'mercado_pago', 3, 'Banco Ejemplo', ${banco.id})`;
  await persona(tx, id);
  await medio('Transferencia', banco.id);
  await medio('Mercado Pago', banco.id); // Mal apuntado a la cuenta de bancos: decide el nombre.
  for (const nombre of ['Mercado-Pago A', 'Mercado.Pago B', 'Mercado_Pago C']) await medio(nombre, banco.id);
  await medio('Valores', cuentas.find((c) => c.codigo === '1.1.01.05')!.id); // Ni caja ni bancos.
  await medio('Fiado', null);
  await crear('cc_clientes', 'Cliente Ejemplo');
  await crear('cc_clientes', 'Otro Cliente');
  return { libro, sujeto };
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
async function consultar(tx: Tx, libro: string, dias?: number[]) {
  const [{ a }] = await tx<{ a: AlcanceDiasFudo }[]>`select public.consultar_alcance_lote_fudo(
    ${libro}::uuid, '2026-11-01'::date, ${dias ? `{${dias.map(fecha).join(',')}}` : null}::text::date[]) as a`;
  return a;
}
const pedido = (libro: string, dias: number[], huella: string, extra: object = {}) => ({
  libro_id: libro, dias: dias.map(fecha), dias_a_la_vista: dias.map(fecha), huella_esperada: huella, ...extra,
});
const confirmar = async (tx: Tx, libro: string, dias: number[], extra: object = {}, clave?: string) =>
  comando(tx, 'confirmar_lote_fudo', pedido(libro, dias, (await consultar(tx, libro, dias)).huella, extra), clave);
const rechaza = (tx: Tx, hacer: (sp: Tx) => Promise<unknown>, error: object) =>
  expect(tx.savepoint((sp) => hacer(sp as Tx))).rejects.toMatchObject(error);
const asientos = async (tx: Tx, libro: string) => (await tx<{ f: string }[]>`
  select fecha::text as f from public.asientos where libro_id = ${libro} order by fecha`).map((a) => a.f);
const renglones = (tx: Tx, libro: string) => tx<{ cuenta: string; neto: string }[]>`
  select c.nombre as cuenta, sum(r.debe - r.haber)::text as neto from public.renglones r
  join public.cuentas c on c.id = r.cuenta_id where c.libro_id = ${libro} group by c.nombre order by sum(r.debe - r.haber) desc`;

test('1: el ejemplo del Experto da lo mismo en la consulta, en el motor y en el asiento', async () => {
  const ejemplo: Venta[] = [{ dia: 2, importe: '1000000' }, { dia: 2, medio: 'QR', importe: '2000000', propina: '150000' },
    { dia: 2, medio: 'PedidosYa', importe: '800000' }, { dia: 2, medio: 'QR', importe: '200000', anula: true }];
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, ejemplo);
    await tx`reset role`;
    await tx`update public.propuestas set fudo_detalle = fudo_detalle || '{"propina_fudo_revisada":true}' where libro_id = ${libro}`;
    await persona(tx);
    const { conjunto } = await consultar(tx, libro, [2]);
    expect(conjunto).toMatchObject({ dias: 1, ventas: 4, asientos: 1, total_centavos: '3600000', propinas_centavos: '150000',
      canales: [{ canal: 'salon', total_centavos: '2800000' }, { canal: 'delivery', total_centavos: '800000' }] });
    expect(Object.fromEntries(conjunto.medios.map((m) => [m.medio, m.total_centavos])))
      .toEqual({ Efectivo: '1000000', QR: '1800000', PedidosYa: '800000' });
    await confirmar(tx, libro, [2]);
    const filas = await renglones(tx, libro);
    expect(filas.map((r) => r.neto)).toEqual(['1800000', '1000000', '800000', '-800000', '-2800000']);
    expect(filas.slice(0, 3).map((r) => r.cuenta).sort()).toEqual(conjunto.medios.map((m) => m.cuenta).sort());
  }, ANALIZAR, 's.signo * p.importe as importe', 'p.importe as importe');
});

test('2: de cinco días listos se confirman el 3 y el 5; repetir no duplica y otra clave se rechaza', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [2, 3, 4, 5, 6].map((dia) => ({ dia })));
    const clave = randomUUID();
    const datos = pedido(libro, [3, 5], (await consultar(tx, libro, [3, 5])).huella);
    const hecho = await comando(tx, 'confirmar_lote_fudo', datos, clave);
    expect(hecho.respuesta).toMatchObject({ confirmados: 2, fechas: [fecha(3), fecha(5)] });
    expect(await comando(tx, 'confirmar_lote_fudo', datos, clave)).toEqual({ respuesta: hecho.respuesta, repetido: true });
    await rechaza(tx, (sp) => comando(sp, 'confirmar_lote_fudo', datos), { constraint_name: 'lote_fudo_dia_no_listo' });
    expect(await asientos(tx, libro)).toEqual([fecha(3), fecha(5)]);
    expect((await consultar(tx, libro)).dias.map((d) => [d.fecha, d.listo])).toEqual([2, 4, 6].map((d) => [fecha(d), true]));
    for (const dias of [[], [fecha(2), fecha(2)], [fecha(2), '2026-12-02']]) {
      await rechaza(tx, (sp) => comando(sp, 'confirmar_lote_fudo', { ...datos, dias }), { code: 'FZ400' });
    }
  });
});

test.each([
  ['un importe', "update public.propuestas set importe = importe + 1 where libro_id = $1 and fecha = '2026-11-02'", 'id, importe,', 'id,'],
  ['la cuenta del medio', `update public.medios_pago set cuenta_id = (select cuenta_id from public.medios_pago
    where libro_id = $1 and nombre = 'Tarjeta') where libro_id = $1 and nombre = 'Efectivo'`, 'medio_pago_id, cuenta_id, canal', 'medio_pago_id, canal'],
  ['el canal', "update public.medios_pago set canal = 'delivery' where libro_id = $1 and nombre = 'Efectivo'", 'cuenta_id, canal, cliente', 'cuenta_id, cliente'],
  ['el cliente', `update public.propuestas set cliente_cuenta_id = (select id from public.cuentas where libro_id = $1
    and nombre = 'Otro Cliente') where libro_id = $1 and fecha = '2026-11-03'`, 'cuenta_id, canal, cliente_cuenta_id', 'canal'],
  ['una propina', "update public.propuestas set fudo_propina = 500 where libro_id = $1 and fecha = '2026-11-02'", 'propina, frena, en', 'frena, en'],
  ['la sucursal', `with s as (insert into public.sucursales (libro_id, nombre, orden) values ($1, 'Sucursal Ejemplo', 90) returning id)
    update public.propuestas set sucursal_id = (select id from s) where libro_id = $1 and fecha = '2026-11-02'`, 'sucursal_id, turno_id, propina', 'turno_id, propina'],
  ['el turno', `with t as (insert into public.turnos (libro_id, nombre, orden) values ($1, 'Turno Ejemplo', 90) returning id)
    update public.propuestas set turno_id = (select id from t) where libro_id = $1 and fecha = '2026-11-02'`, 'sucursal_id, turno_id, propina', 'sucursal_id, propina'],
])('3: si entre la consulta y el sí cambia %s, no se confirma nada', async (_, cambio, original, sinCampo) => {
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [{ dia: 2 }, { dia: 3, medio: 'Fiado' }]);
    const { huella } = await consultar(tx, libro, [2, 3]);
    await tx`reset role`;
    expect((await tx.unsafe(cambio, [libro])).count).toBe(1);
    await persona(tx);
    await rechaza(tx, (sp) => comando(sp, 'confirmar_lote_fudo', pedido(libro, [2, 3], huella)), { constraint_name: 'resumen_lote_cambio' });
    expect(await asientos(tx, libro)).toEqual([]);
  }, ANALIZAR, original, sinCampo);
});

test('4 y 10: un día no listo frena a todos y se nombra con todos sus motivos', async () => {
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [{ dia: 2 }, { dia: 3, medio: 'Medio Nuevo' }, { dia: 3, medio: 'QR', propina: '500' }]);
    expect((await consultar(tx, libro)).dias[1]).toMatchObject({ listo: false, motivos: ['medio_sin_asignar', 'propina_sin_revisar'] });
    await rechaza(tx, (sp) => confirmar(sp, libro, [2, 3]), { constraint_name: 'lote_fudo_dia_no_listo',
      message: 'El 03/11/2026 no está listo: hay un medio de pago sin asignar; hay una propina sin revisar. No se confirmó ningún día.' });
    expect(await asientos(tx, libro)).toEqual([]);
  }, CONFIRMAR, "elsif not (v_analisis->>'listo')::boolean then", 'elsif false then');
});

test('5: doce días fuera de vista piden el sí también directo a la base, y queda auditado', async () => {
  const dias = Array.from({ length: 12 }, (_, i) => i + 2);
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, dias.map((dia) => ({ dia })));
    await rechaza(tx, (sp) => confirmar(sp, libro, dias, { dias_a_la_vista: [] }),
      { constraint_name: 'lote_fudo_fuera_de_vista', message: expect.stringContaining('12 días') });
    await confirmar(tx, libro, dias, { dias_a_la_vista: [], confirma_fuera_de_vista: true });
    expect(await asientos(tx, libro)).toHaveLength(12);
    const [{ detalle }] = await tx`select detalle from public.auditoria where accion = 'confirmar_lote_fudo' and detalle->>'libro_id' = ${libro}`;
    expect(detalle).toMatchObject({ dias_fuera_de_vista: 12, confirma_fuera_de_vista: true });
  }, CONFIRMAR, 'if v_fuera > 0 and', 'if false and');
});

test('6: dos pedidos simultáneos dejan un solo juego de asientos; el motor lee lo mismo que la base', async () => {
  const { id } = await entrar(`carrera-dias-${randomUUID()}@example.com`, true);
  const sesion = <T>(hacer: (tx: Tx) => Promise<T>) => conPostgres((bd) => bd.begin(async (tx) => {
    await persona(tx, id);
    return hacer(tx);
  })) as Promise<T>;
  const libro = await sesion(async (tx) => {
    const n = await preparar(tx, id);
    await importar(tx, n.libro, [{ dia: 2 }, { dia: 3 }]);
    return n.libro;
  });
  const actor = { id, contexto: { actor_tipo: 'persona', canal: 'app' }, confirmarSegundoFactor: async () => {} } as const;
  const alcance = await consultarAlcanceDiasFudo(actor, libro, '2026-11', [fecha(2), fecha(3)]);
  expect(alcance).toEqual(await sesion((tx) => consultar(tx, libro, [2, 3])));
  const pedir = () => sesion(async (tx) => {
    await comando(tx, 'confirmar_lote_fudo', pedido(libro, [2, 3], alcance.huella));
    await tx`select pg_sleep(0.5)`; // Mantiene la transacción abierta para que el otro pedido la encuentre.
  });
  const resultados = await Promise.allSettled([pedir(), pedir()]);
  expect(resultados.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(resultados.find((r) => r.status === 'rejected')).toMatchObject({ reason: { constraint_name: 'lote_fudo_dia_no_listo' } });
  expect(await sesion((tx) => asientos(tx, libro))).toEqual([fecha(2), fecha(3)]);
}, 60_000);

test('7: otro libro, sin permiso, mes cerrado, IA y credencial de asistente se rechazan sin asientos', async () => {
  await conControl(async (tx) => {
    const { libro, sujeto } = await preparar(tx);
    await importar(tx, libro, [{ dia: 2 }]);
    const datos = pedido(libro, [2], (await consultar(tx, libro, [2])).huella);
    const pedir = (sp: Tx) => comando(sp, 'confirmar_lote_fudo', datos);
    await tx`reset role`;
    await tx`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await persona(tx, lector.id);
    await rechaza(tx, pedir, { code: 'P0002' });
    await rechaza(tx, (sp) => consultar(sp, libro), { code: 'P0002' });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`;
    await persona(tx, lector.id);
    await rechaza(tx, pedir, { constraint_name: 'propuestas_permiso_confirmar' });
    await persona(tx);
    await comando(tx, 'cambiar_llave_ia', { libro_id: libro, modo: 'reglas_aprobadas' });
    const [agente, credencial] = [randomUUID(), randomUUID()];
    await tx`reset role`;
    await tx`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por)
      values (${agente}, ${sujeto}, ${titular.id}, 'Agente de prueba', ${titular.id})`;
    await tx`insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
      values (${sujeto}, ${agente}, ${libro}, 'confirmar_resumen_ventas_fudo', ${titular.id})`;
    await tx`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${credencial}, ${sujeto}, ${titular.id}, 'Agente de prueba', ${'e'.repeat(64)}, now() + interval '1 day', ${agente})`;
    for (const extra of [{ canal: 'api' }, { canal: 'mcp', credencial_id: credencial, agente_id: agente }]) {
      await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'ia', ...extra });
      await rechaza(tx, pedir, { code: '42501' });
      await tx`reset role`; // Sin el despachador adelante, la función tampoco lo acepta.
      await rechaza(tx, (sp) => sp`select finperz_privado.confirmar_lote_fudo(${libro}::uuid, ${JSON.stringify(datos)}::text::jsonb)`,
        { constraint_name: 'resumen_lote_solo_persona' });
    }
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
      preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, '2026-11-01', 'ok', ${titular.id}, 'persona', 'app', ${titular.id}, 'Titular Ejemplo', now())`;
    await persona(tx);
    await rechaza(tx, pedir, { constraint_name: 'periodo_cerrado' });
    expect(await asientos(tx, libro)).toEqual([]);
  }, CONFIRMAR, "is distinct from 'persona' then", "= 'nadie' then");
  expect(Object.hasOwn(herramientasMcp, 'confirmar_lote_fudo')).toBe(false);
});

test('8: cada fila de la tabla de propinas da lo mismo en el lote, en el día y en los controles del asistente', async () => {
  const p = { propina: '500' };
  const tabla: [boolean, ...Omit<Venta, 'dia'>[]][] = [
    [false, { ...p }], [false, { medio: 'Tarjeta', ...p }], [false, { medio: 'PedidosYa', ...p }], [true, { medio: 'QR', ...p }],
    [true, { medio: 'Fiado', ...p }], [true, { anula: true, ...p }], [false, { medio: 'Transferencia', ...p }],
    // Billetera de Mercado Pago que cuelga de «Bancos y plataformas»: no es un banco.
    [true, { medio: 'MP disponible', ...p }], [true, { medio: 'Mercado Pago', ...p }],
    [true, { id: 'MIXTA', ...p }, { id: 'MIXTA', medio: 'Tarjeta' }],
    [true, { medio: 'Mercado-Pago A', ...p }], [true, { medio: 'Mercado.Pago B', ...p }], [true, { medio: 'Mercado_Pago C', ...p }],
    [true, { medio: 'Valores', ...p }], // Cuenta que no se reconoce.
    // El movimiento de caja 100 y el gasto 200, en efectivo y de otro día, son otra numeración.
    [false, { id: '100', medio: 'Tarjeta', ...p }], [false, { id: '200', medio: 'Tarjeta', ...p }],
    [false, { id: 'NO-FUE', medio: 'Tarjeta', ...p }, { id: 'NO-FUE', revision: true }],
    [true, { id: 'ANULADA', medio: 'Tarjeta', ...p }, { id: 'ANULADA', anula: true }], // Una anulación válida sí cuenta.
    [true, { id: 'V-10', medio: 'Tarjeta', importe: '100000', propina: '10000' }], // Su otro pago, en efectivo, está en el día 22.
  ];
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [...tabla.flatMap(([, ...v], i) => v.map((x) => ({ ...x, dia: i + 2 }))), { dia: 21, medio: 'Medio Nuevo', ...p },
      { dia: 22, id: 'V-10', importe: '50000' }, { dia: 22, id: 'V-7', importe: '50000', anula: true }]);
    for (const [formato, tipo_movimiento, venta_id] of [['fudo_movimientos_caja', 'movimiento_caja', '100'], ['fudo_gastos', 'gasto', '200']]) {
      await comando(tx, 'importar_fudo', { libro_id: libro, formato, nombre_archivo: 'caja-ejemplo.xlsx', huella: randomBytes(32).toString('hex'),
        filas: [{ linea: 2, fecha: fecha(25), concepto: 'Salida Ejemplo', sentido: 'salida', importe: '700', propina: '0',
          medio_pago: 'Efectivo', tipo_movimiento, venta_id, canal_origen: null, detalle: {}, requiere_ia: false }] });
    }
    expect(await tx`select 1 from public.propuestas where libro_id = ${libro} and fudo_venta_id in ('100', '200')`).toHaveLength(4);
    const [{ id: noFue }] = await tx`select id from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'NO-FUE' and requiere_ia`;
    await comando(tx, 'resolver_venta_fudo', { libro_id: libro, propuesta_id: noFue, decision: 'no_fue_venta', motivo: 'Prueba' });
    // El día 22 cierra por neto cero al anularse otra venta: V-10 frena antes y, en la tabla de abajo, también después.
    expect((await consultar(tx, libro, [20, 22])).dias.map((d) => d.motivos)).toEqual([['propina_sin_revisar'], []]);
    await comando(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: fecha(22) });
    expect(await tx`select 1 from public.propuestas where libro_id = ${libro} and motivo_descarte = 'neto_cero_del_dia'`).toHaveLength(2);
    const { dias } = await consultar(tx, libro);
    expect(dias.map((d) => d.motivos)).toEqual([...tabla.map(([frena]) => (frena ? ['propina_sin_revisar'] : [])), ['medio_sin_asignar']]);
    for (const { fecha: dia, listo } of dias) {
      await tx`reset role`;
      const [{ fallas }] = await tx`select finperz_privado.fallas_previas_dia_fudo(${libro}::uuid, ${dia}::date) as fallas`;
      expect(fallas, dia).toEqual(listo ? [] : [expect.stringContaining('A4')]);
      await persona(tx);
      const uno = tx.savepoint((sp) => comando(sp as Tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: dia }));
      await (listo ? expect(uno, dia).resolves.toBeDefined() : expect(uno, dia).rejects.toMatchObject({ code: 'FZ409' }));
    }
  }, 'finperz_privado.propina_fudo_frena(public.propuestas)', "m.nombre ~* 'mercado[\\s._-]*pago' or ", '',
  ['[\\s._-]*', '\\s*'],
  [" or not finperz_privado.pertenece_a_rubro(c.id, m.libro_id, 'bancos_plataformas')", ''],
  ["and o.fudo_tipo in ('venta', 'anulacion', 'consumo_interno')", ''],
  ["(not o.descartada or o.motivo_descarte = 'neto_cero_del_dia')", 'true'], [" or o.motivo_descarte = 'neto_cero_del_dia'", ''],
  ["'venta', 'anulacion', 'consumo_interno'", "'venta'"]);
});

test('9: una venta de tarjeta con propina cargada con la regla anterior queda lista sin tocarla', async () => {
  const [firma, nueva] = ['finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)', 'if finperz_privado.propina_fudo_frena(v_prop) then'];
  const vieja = "if coalesce(v_prop.fudo_propina, 0) > 0 and (v_prop.fudo_detalle->>'propina_fudo_revisada') is distinct from 'true' then";
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, firma, nueva, vieja);
    const { libro } = await preparar(tx);
    await importar(tx, libro, [{ dia: 2, medio: 'Tarjeta', propina: '500' }]);
    await rechaza(tx, (sp) => confirmar(sp, libro, [2]), { code: 'FZ409' });
    await tx`reset role`;
    await mutar(tx, firma, vieja, nueva);
    await persona(tx);
    await confirmar(tx, libro, [2]);
    expect((await renglones(tx, libro)).map((r) => r.neto)).toEqual(['10000', '-10000']);
  });
});

test('11: un día de neto cero cierra sus ventas sin asiento y la consulta lo anticipa', async () => {
  await conControl(async (tx) => {
    const { libro } = await preparar(tx);
    await importar(tx, libro, [{ dia: 2 }, { dia: 3, id: 'CERO' }, { dia: 3, id: 'CERO', anula: true }]);
    const { dias, conjunto } = await consultar(tx, libro);
    expect(conjunto).toMatchObject({ dias: 2, ventas: 3, asientos: 1, total_centavos: '10000' });
    expect(dias[1]).toMatchObject({ listo: true, genera_asiento: false, total_centavos: '0' });
    await confirmar(tx, libro, [2, 3]);
    expect(await asientos(tx, libro)).toEqual([fecha(2)]);
    expect((await consultar(tx, libro)).dias).toEqual([]);
  }, ANALIZAR, "where motivos = '{}' and genera_asiento", "where motivos = '{}'");
});
