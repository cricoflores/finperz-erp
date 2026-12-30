// #364 · Descartar un cierre preparado: base, motor y efectos. Datos inventados (Café Ejemplo).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as descartarPorApi } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/descartar/route';
import { claveDeDescarte } from '../../apps/web/app/cierre/descarte';
import { fudoCierreEjemplo, estructuraCierreEjemplo } from '../../fixtures/fudo-cierre-ejemplo';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarPeriodo, descartarCierrePreparado, ejecutarComando, importarFudo,
  listarPropuestas, prepararCierre, previsualizarCambioInicio, UsuarioAutenticado,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor,
  solicitud, type Sesion,
} from './entorno';

type Operacion = Parameters<typeof ejecutarComando>[1];
const estructuraSimple = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const mensajeInexistente = 'Este pedido de cierre ya no existe. Volvé a prepararlo.';
const mensajeCambio = 'El pedido de cierre cambió. Mirá el mes de nuevo antes de descartarlo.';

async function crearLibro(estructura: object = estructuraSimple, fecha = '2026-09-16') {
  const sesion = await entrar(`descarte-${randomUUID()}@example.com`, true);
  const persona = await UsuarioAutenticado.desdeToken(sesion.token, 'api');
  const op = (operacion: Operacion, datos: object) => ejecutarComando(persona, operacion, randomUUID(), datos) as Promise<Record<string, string>>;
  await op('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await op('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const n = await op('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' },
  });
  const libro = n.libro_id; const sujeto = n.sujeto_id;
  await op('guardar_estructura', { sujeto_id: sujeto, estructura });
  await op('guardar_mapa_cobro', { libro_id: libro });
  await op('guardar_stock_inicial', { libro_id: libro, modo: 'total', total_centavos: '100000' });
  await op('abrir_libro', { libro_id: libro, fecha_arranque: fecha, confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }] });
  return { sesion, persona, libro, sujeto, op };
}
type Libro = Awaited<ReturnType<typeof crearLibro>>;

async function preparar(b: Libro, mes = '2026-09', resultado: 'ok' | 'advertencia' = 'ok') {
  const respuesta = await prepararCierre(b.persona, randomUUID(), { libro_id: b.libro, mes, resultado_control: resultado });
  return { id: String(respuesta.id), enlace_aprobacion: String(respuesta.enlace_aprobacion) };
}
const descartar = (b: Libro, mes: string, id: string, clave = randomUUID()) =>
  descartarCierrePreparado(b.persona, clave, { libro_id: b.libro, mes, pedido_id: id });
const aceptarCierre = (b: Libro, id: string) =>
  aprobarCierre(b.persona, randomUUID(), id, { segundo_factor: b.sesion.segundoFactor() });

async function foto(bd: TransaccionPrueba, libro: string) {
  const [{ datos }] = await bd<{ datos: object }[]>`select jsonb_build_object(
    'asientos', (select coalesce(jsonb_agg(to_jsonb(a) order by a.numero), '[]') from public.asientos a where libro_id = ${libro}),
    'renglones', (select coalesce(jsonb_agg(to_jsonb(r) order by a.numero, r.orden), '[]') from public.renglones r
      join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libro}),
    'saldos', (select coalesce(jsonb_object_agg(c.codigo, coalesce(s.saldo, 0)), '{}') from public.cuentas c
      left join (select r.cuenta_id, sum(r.debe - r.haber) as saldo from public.renglones r
        join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libro} group by r.cuenta_id) s on s.cuenta_id = c.id
      where c.libro_id = ${libro}),
    'resultado', (select coalesce(sum(case when c.tipo = 'ingreso' then r.haber - r.debe else r.debe - r.haber end), 0)
      from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
      where a.libro_id = ${libro} and c.tipo in ('ingreso', 'egreso')),
    'stock', (select to_jsonb(s) from public.stock_inicial s where s.libro_id = ${libro}),
    'propuestas', (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from public.propuestas p where p.libro_id = ${libro})
  ) as datos`;
  return datos;
}

async function sumarContador(b: Libro, permisos: string[]) {
  const sesion = await entrar(`descarte-contador-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${sesion.id})`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${b.sujeto}, ${sesion.id}, 'profesional', 'contador', ${permisos})`;
  });
  return { sesion, persona: await UsuarioAutenticado.desdeToken(sesion.token, 'api') };
}

async function comoAprobadorSQL(tx: TransaccionPrueba, sesion: Sesion) {
  await tx`reset role`;
  const [rol] = await tx<{ puede: boolean }[]>`select pg_has_role(current_user, 'finperz_aprobador', 'SET') as puede`;
  if (!rol.puede) await tx`grant finperz_aprobador to current_user with inherit false, set true`;
  await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'api' });
  await tx`set local role finperz_aprobador`;
}

beforeAll(prepararMotor);
afterAll(liberarMotor);

test('ejemplo: inicio 16/09 y septiembre preparado; el dueño lo descarta sin tocar movimientos y puede adelantar al 01/09', async () => {
  const b = await crearLibro();
  const pedido = await preparar(b);
  const antes = await conPostgres((bd) => foto(bd as unknown as TransaccionPrueba, b.libro));
  expect((await previsualizarCambioInicio(b.persona, { libro_id: b.libro })).bloqueos)
    .toContainEqual(expect.objectContaining({ codigo: 'meses_cerrados' }));

  const ruta = `/libros/${b.libro}/periodos/2026-09/descartar`;
  const cuerpo = await conEstado(descartarPorApi(
    solicitud(b.sesion.token, ruta, 'POST', { pedido_id: pedido.id }),
    { params: Promise.resolve({ id: b.libro, mes: '2026-09' }) },
  ), 200);
  expect(cuerpo).toMatchObject({ descartado: true, libro_id: b.libro, mes: '2026-09', pedido_id: pedido.id, otros_preparados: [] });
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({ estado: 'abierto' });
  expect(await conPostgres((bd) => foto(bd as unknown as TransaccionPrueba, b.libro))).toEqual(antes);

  const [auditoria] = await conPostgres((bd) => bd<{ actor_id: string; actor_tipo: string; canal: string; detalle: Record<string, unknown> }[]>`
    select actor_id, actor_tipo, canal, detalle from public.auditoria
    where sujeto_id = ${b.sujeto} and accion = 'descartar_cierre_preparado'`);
  expect(auditoria).toMatchObject({
    actor_id: b.sesion.id, actor_tipo: 'persona', canal: 'api',
    detalle: { periodo_id: pedido.id, libro_id: b.libro, mes: '2026-09-01', preparado_por: b.sesion.id,
      preparado_actor_tipo: 'persona', preparado_canal: 'api', preparado_en: expect.any(String) },
  });
  const vista = await previsualizarCambioInicio(b.persona, {
    libro_id: b.libro, fecha_arranque: '2026-09-01', saldos: [{ fila: 'caja', centavos: '100000' }], stock: { modo: 'total', total_centavos: '100000' },
  });
  expect(vista.bloqueos.map((x) => x.codigo)).not.toContain('meses_cerrados');
  expect(await b.op('adelantar_fecha_arranque', {
    libro_id: b.libro, fecha_arranque: '2026-09-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }], stock: { modo: 'total', total_centavos: '100000' },
  })).toMatchObject({ fecha_arranque: '2026-09-01' });
});

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, anterior: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(anterior), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(anterior, nuevo));
}

test('un pedido nulo se rechaza con FZ400 y no descarta, con control negativo', async () => {
  const b = await crearLibro();
  const pedido = await preparar(b);
  const datos = { libro_id: b.libro, mes: '2026-09-01', pedido_id: null };
  const intento = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, b.sesion.id, { actor_tipo: 'persona', canal: 'api' });
    return tx.savepoint((sp) => sp<{ respuesta: unknown }[]>`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'descartar_cierre_preparado', ${JSON.stringify(datos)}::text::jsonb)`);
  };
  await enTransaccionDePrueba((tx) => expect(intento(tx)).rejects.toMatchObject({ code: 'FZ400' }));
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({ id: pedido.id, estado: 'listo_para_cerrar' });
  expect(await conPostgres((bd) => bd`select count(*)::int as n from public.auditoria
    where sujeto_id = ${b.sujeto} and accion = 'descartar_cierre_preparado'`)).toEqual([{ n: 0 }]);

  // Control negativo: sin el chequeo de nulo y comparando con <>, el pedido nulo borraba el período.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_cierre_preparado(uuid,date,uuid)',
      'if p_pedido is null then', 'if false then');
    await cambiarFuncion(tx, 'finperz_privado.descartar_cierre_preparado(uuid,date,uuid)',
      'if v_periodo.id is distinct from p_pedido then', 'if v_periodo.id <> p_pedido then');
    await intento(tx);
    expect(await tx`select id from public.periodos where id = ${pedido.id}`).toEqual([]);
  });
});

test('la clave del descarte queda atada al pedido: se conserva al reintentar y se renueva si cambia', () => {
  const nueva = () => randomUUID();
  const primero = claveDeDescarte(null, 'pedido-1', nueva);
  expect(claveDeDescarte(primero, 'pedido-1', nueva)).toBe(primero);
  const cambiado = claveDeDescarte(primero, 'pedido-2', nueva);
  expect(cambiado.pedidoId).toBe('pedido-2');
  expect(cambiado.clave).not.toBe(primero.clave);
});

test('un mes aprobado se rechaza al descartar y también con un borrado directo en la base', async () => {
  const b = await crearLibro();
  const pedido = await preparar(b);
  expect(await aceptarCierre(b, pedido.id)).toMatchObject({ estado: 'cerrado' });
  await expect(descartar(b, '2026-09', pedido.id)).rejects.toMatchObject({ codigo: 'conflicto', message: 'El período está cerrado.' });
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({ id: pedido.id, estado: 'cerrado' });
  await enTransaccionDePrueba((tx) => expect(tx.savepoint((sp) => sp`delete from public.periodos where id = ${pedido.id}`))
    .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodos_cerrados_inmutables' }));
});

test('aprobar y descartar a la vez: gana una sola en los dos órdenes', async () => {
  // Primero descarta: la aprobación espera el libro y después recibe el aviso de pedido inexistente.
  const b1 = await crearLibro();
  const p1 = await preparar(b1);
  let avisar1!: (pid: number) => void; const pid1 = new Promise<number>((r) => { avisar1 = r; });
  let soltar1!: () => void; const espera1 = new Promise<void>((r) => { soltar1 = r; });
  const descarte = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await comoUsuarioSQL(tx, b1.sesion.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ respuesta }] = await tx<{ respuesta: unknown }[]>`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'descartar_cierre_preparado',
      ${JSON.stringify({ libro_id: b1.libro, mes: '2026-09-01', pedido_id: p1.id })}::text::jsonb)`;
    avisar1(pid); await espera1; return respuesta;
  }));
  const pidDescarte = await pid1;
  const aprobacion = aceptarCierre(b1, p1.id).then((d) => ({ ok: d }), (e: unknown) => ({ error: e }));
  await expect.poll(async () => conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from pg_stat_activity a where pg_backend_pid() <> ${pidDescarte}
      and ${pidDescarte} = any(pg_blocking_pids(a.pid))`)[0].n), { timeout: 8000 }).toBeGreaterThan(0);
  soltar1();
  expect(await descarte).toMatchObject({ descartado: true });
  expect(await aprobacion).toMatchObject({ error: { codigo: 'conflicto', message: mensajeInexistente } });
  expect(await consultarPeriodo(b1.persona, b1.libro, '2026-09')).toMatchObject({ estado: 'abierto' });

  // Primero aprueba: el descarte espera el libro y después encuentra el período cerrado.
  const b2 = await crearLibro();
  const p2 = await preparar(b2);
  let avisar2!: (pid: number) => void; const pid2 = new Promise<number>((r) => { avisar2 = r; });
  let soltar2!: () => void; const espera2 = new Promise<void>((r) => { soltar2 = r; });
  const aprob = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await comoAprobadorSQL(tx, b2.sesion);
    const [{ cierre }] = await tx<{ cierre: unknown }[]>`select public.aprobar_cierre(${randomUUID()}::uuid, ${p2.id}::uuid, null) as cierre`;
    avisar2(pid); await espera2; return cierre;
  }));
  const pidAprob = await pid2;
  let pidDescarte2 = 0;
  const descarte2 = descartar(b2, '2026-09', p2.id).then((d) => ({ ok: d }), (e: unknown) => ({ error: e }));
  await expect.poll(async () => conPostgres(async (bd) => {
    const filas = await bd<{ pid: number }[]>`select a.pid from pg_stat_activity a
      where a.pid <> pg_backend_pid() and ${pidAprob} = any(pg_blocking_pids(a.pid))`;
    if (filas[0]) pidDescarte2 = filas[0].pid;
    return filas.length > 0;
  }), { timeout: 8000, message: 'El descarte debe esperar el bloqueo del libro de la aprobación.' }).toBe(true);
  soltar2();
  expect(await aprob).toMatchObject({ estado: 'cerrado' });
  expect(await descarte2).toMatchObject({ error: { codigo: 'conflicto', message: 'El período está cerrado.' } });
  expect(await consultarPeriodo(b2.persona, b2.libro, '2026-09')).toMatchObject({ id: p2.id, estado: 'cerrado' });
  expect(pidDescarte2).toBeGreaterThan(0);
});

test('solo el dueño como persona: contador, IA, credencial, proceso y otro dueño no dejan rastro', async () => {
  const b = await crearLibro();
  const pedido = await preparar(b);
  const antes = await conPostgres((bd) => foto(bd as unknown as TransaccionPrueba, b.libro));
  const contador = await sumarContador(b, ['ver', 'confirmar_propuestas', 'aprobar_cierre']);
  await expect(descartarCierrePreparado(contador.persona, randomUUID(), { libro_id: b.libro, mes: '2026-09', pedido_id: pedido.id }))
    .rejects.toMatchObject({ codigo: 'prohibido', message: 'Solo la persona dueña puede descartar un cierre preparado.' });
  const otro = await crearLibro();
  await expect(descartarCierrePreparado(otro.persona, randomUUID(), { libro_id: b.libro, mes: '2026-09', pedido_id: pedido.id }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  const datos = { libro_id: b.libro, mes: '2026-09-01', pedido_id: pedido.id };
  for (const [usuario, contextoActor] of [
    [b.sesion.id, { actor_tipo: 'ia', canal: 'api' }],
    [b.sesion.id, { actor_tipo: 'proceso', canal: 'tarea_programada' }],
    [b.sesion.id, { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() }],
    [b.sesion.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() }],
  ] as const) {
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, usuario, contextoActor);
      await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
        ${randomUUID()}::uuid, 'descartar_cierre_preparado', ${JSON.stringify(datos)}::text::jsonb)`))
        .rejects.toMatchObject({ code: '42501' });
    });
  }
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({ id: pedido.id, estado: 'listo_para_cerrar' });
  expect(await conPostgres((bd) => foto(bd as unknown as TransaccionPrueba, b.libro))).toEqual(antes);
  expect(await conPostgres((bd) => bd`select count(*)::int as n from public.auditoria
    where sujeto_id = ${b.sujeto} and accion = 'descartar_cierre_preparado'`)).toEqual([{ n: 0 }]);

  // Control negativo: si la regla de dueño dejara pasar al contador, el contador podría descartar.
  await enTransaccionDePrueba(async (tx) => {
    await tx`create or replace function public.es_dueno(p_sujeto uuid)
      returns boolean language sql stable security definer set search_path = '' as $$ select true; $$`;
    await comoUsuarioSQL(tx, contador.sesion.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ respuesta }] = await tx<{ respuesta: { descartado: boolean } }[]>`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'descartar_cierre_preparado', ${JSON.stringify(datos)}::text::jsonb)`;
    expect(respuesta).toMatchObject({ descartado: true });
    expect(await tx`select id from public.periodos where id = ${pedido.id}`).toEqual([]);
  });
});

test('repetir con la misma clave o con otra no duplica el registro; un pedido cambiado pide mirar de nuevo', async () => {
  const b = await crearLibro();
  const pedido = await preparar(b);
  const clave = randomUUID();
  const primero = await descartar(b, '2026-09', pedido.id, clave);
  expect(primero).toMatchObject({ descartado: true });
  const repetido = await descartar(b, '2026-09', pedido.id, clave);
  expect(repetido).toEqual(primero);
  const otraClave = await descartar(b, '2026-09', pedido.id, randomUUID());
  expect(otraClave).toMatchObject({ descartado: false, mensaje: 'Ya no había un pedido de cierre preparado para este mes.' });
  expect(await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.auditoria
    where sujeto_id = ${b.sujeto} and accion = 'descartar_cierre_preparado'`)).toEqual([{ n: 1 }]);
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({ estado: 'abierto' });

  // Se vuelve a preparar (pedido nuevo) y alguien intenta descartar con el id viejo.
  const nuevo = await preparar(b);
  await expect(descartar(b, '2026-09', pedido.id)).rejects.toMatchObject({ codigo: 'conflicto', message: mensajeCambio });
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({ id: nuevo.id, estado: 'listo_para_cerrar' });
});

test('descartar, volver a preparar y aprobar con el enlace viejo: rechazo con el texto exacto y el nuevo sigue sin aprobar', async () => {
  const b = await crearLibro();
  const viejo = await preparar(b);
  await descartar(b, '2026-09', viejo.id);
  const nuevo = await preparar(b);
  const { POST: aprobarRuta } = await import('../../apps/web/app/api/v1/cierres/[id]/route');
  const respuesta = await conEstado(aprobarRuta(
    solicitud(b.sesion.token, `/cierres/${viejo.id}`, 'POST', { segundo_factor: b.sesion.segundoFactor() }, randomUUID()),
    contexto(viejo.id),
  ), 409);
  expect(respuesta).toEqual({ error: mensajeInexistente });
  await expect(aceptarCierre(b, viejo.id)).rejects.toMatchObject({ codigo: 'conflicto', message: mensajeInexistente });
  await enTransaccionDePrueba(async (tx) => {
    await comoAprobadorSQL(tx, b.sesion);
    await expect(tx.savepoint((sp) => sp`select public.aprobar_cierre(${randomUUID()}::uuid, ${viejo.id}::uuid, null)`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cierre_no_existe', message: mensajeInexistente });
  });
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({
    id: nuevo.id, estado: 'listo_para_cerrar', aprobado_por: null,
  });
});

test('un mes con controles de Fudo vuelve a calcularlos al prepararlo otra vez', async () => {
  const b = await crearLibro(estructuraCierreEjemplo, '2026-11-01');
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${b.libro}`);
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  const caja = cuenta('1.1.01.01'); const gastos = cuenta('5.3.02'); const retiros = cuenta('3.1.02.01');
  await b.op('configurar_medio_pago', { libro_id: b.libro, nombre: 'Efectivo', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: caja });
  await b.op('configurar_medio_pago', { libro_id: b.libro, nombre: 'QR de prueba', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: retiros });
  for (const archivo of await fudoCierreEjemplo()) {
    await importarFudo(b.persona, randomUUID(), { libro_id: b.libro, ...archivo });
  }
  const conPropina = (await listarPropuestas(b.persona, b.libro, 'pendiente')).find((p) => p.fudo_propina_centavos === '400')!;
  await b.op('corregir_propuesta', { propuesta_id: conPropina.id, aprobar_revision_propina: true });
  for (const fecha of ['2026-11-02', '2026-11-17']) await b.op('confirmar_resumen_ventas_fudo', { libro_id: b.libro, fecha });
  for (const propuesta of await listarPropuestas(b.persona, b.libro, 'pendiente')) {
    await b.op('corregir_propuesta', { propuesta_id: propuesta.id, contrapartida_id: propuesta.fudo_tipo === 'gasto' ? gastos : retiros });
    await b.op('confirmar_propuestas', { libro_id: b.libro, propuestas: [propuesta.id] });
  }
  await b.op('registrar_arqueo_caja', { libro_id: b.libro, fecha: '2026-11-24', saldo_contado_centavos: '105999', motivo: 'Vuelto de prueba' });

  const primero = await preparar(b, '2026-11');
  expect(await descartar(b, '2026-11', primero.id)).toMatchObject({ descartado: true });
  // Asiento manual histórico contra la caja local (anterior a #519) para probar el recálculo del control de cierre.
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      const [{ id }] = await tx<{ id: string }[]>`
        insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
        values (${b.libro}, '2026-11-27', 'manual', 'Diferencia inventada', ${b.sesion.id}, 'persona', 'app') returning id`;
      await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
        (${id}, 1, ${gastos}, 100, 0, 'ARS'), (${id}, 2, ${caja}, 0, 100, 'ARS')`;
    });
  });
  await expect(preparar(b, '2026-11')).rejects.toMatchObject({
    codigo: 'conflicto', message: 'Todavía no se puede cerrar: revisá caja.',
  });
  expect(await consultarPeriodo(b.persona, b.libro, '2026-11')).toMatchObject({ estado: 'abierto' });
});

test('septiembre cerrado y octubre preparado: octubre se descarta y el inicio sigue trabado por septiembre', async () => {
  const b = await crearLibro();
  const septiembre = await preparar(b, '2026-09');
  expect(await aceptarCierre(b, septiembre.id)).toMatchObject({ estado: 'cerrado' });
  const octubre = await preparar(b, '2026-10');
  expect(await descartar(b, '2026-10', octubre.id)).toMatchObject({ descartado: true });
  expect(await consultarPeriodo(b.persona, b.libro, '2026-10')).toMatchObject({ estado: 'abierto' });
  expect(await consultarPeriodo(b.persona, b.libro, '2026-09')).toMatchObject({ id: septiembre.id, estado: 'cerrado' });
  const vista = await previsualizarCambioInicio(b.persona, { libro_id: b.libro });
  expect(vista.bloqueos).toContainEqual(expect.objectContaining({ codigo: 'meses_cerrados' }));
  expect(await conPostgres((bd) => bd`select id, estado from public.periodos where libro_id = ${b.libro}`))
    .toEqual([{ id: septiembre.id, estado: 'cerrado' }]);
});
