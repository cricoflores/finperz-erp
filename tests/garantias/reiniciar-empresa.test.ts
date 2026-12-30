// #476 (458-B1a) · Empezar de cero: la empresa se archiva, no se borra, y lo de «Mis finanzas» se da vuelta. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  consultarCuestionario, consultarMisFinanzas, ejecutarComando, listarSujetos, previsualizarReinicioEmpresa, UsuarioAutenticado, type PreviaReinicio,
} from '../../packages/motor/src/index';
import { listarNegociosPersonalesParaChat } from '../../packages/motor/src/mis-finanzas';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { operacionMcp } from '../../apps/web/app/operaciones';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';
import { comoAprobadorSQL } from './mcp-agentes';

type Bd = TransaccionPrueba;
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Operacion = Parameters<typeof ejecutarComando>[1];

const CAJA = '1.1.01.07', VENTAS = '4.1.01';
const $ = (pesos: number) => String(pesos * 100);
const HOY = hoyEnArgentina();
const HUELLA = 'c'.repeat(64);
const EMPRESA = {
  nombre: 'Café Ejemplo', forma: 'persona_humana', tipo_negocio: 'gastronomia', fiscal: 'monotributo',
  cobros: { punto_venta: 'fudo', medios: ['efectivo'], delivery: [] }, mp_destino: null, bancos: [], propinas: null,
};
const INTRO = { nombre: 'Titular Ejemplo', personal: { activa: true, bloques: ['efectivo'] }, solo_personal: false, empresa: EMPRESA };
const FUDO = { formato: 'fudo_ventas', nombre_archivo: 'ventas-inventadas.xlsx', huella: HUELLA, cancelados: [], filas: [{
  linea: 2, fecha: HOY, concepto: 'Venta inventada', sentido: 'entrada', importe: '100000', propina: '0', medio_pago: 'Efectivo',
  tipo_movimiento: 'venta', venta_id: 'V-1', canal_origen: null, detalle: { hoja: 'Pagos' }, requiere_ia: false }] };

const APP = () => ({ actor_tipo: 'persona', canal: 'app', segundo_factor_en: Math.floor(Date.now() / 1000) });
/** El comando directo en la base, con los controles del final de la transacción incluidos, como si se confirmara. */
async function pedir(tx: Bd, p: Persona, operacion: string, datos: object, clave: string = randomUUID(), contexto: object = APP()) {
  await comoUsuarioSQL(tx, p.sesion.id, contexto);
  const [{ respuesta }] = await tx<{ respuesta: Record<string, string> }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const suelto = (p: Persona, operacion: string, datos: object, clave?: string) => conPostgres((bd) => bd.begin((tx) => pedir(tx as Bd, p, operacion, datos, clave)));
async function consultar<T>(tx: Bd, p: Persona, consulta: (tx: Bd) => Promise<T>, contexto: object = APP()) {
  await comoUsuarioSQL(tx, p.sesion.id, contexto);
  const filas = await consulta(tx);
  await tx`reset role`;
  return filas;
}
/** Lo que se hace con un código nuevo del autenticador corre con el rol aprobador. */
const comoAprobador = async <T>(tx: Bd, p: Persona, consulta: (tx: Bd) => Promise<T>) => {
  await comoAprobadorSQL(tx, p.sesion.id, { actor_tipo: 'persona', canal: 'app' });
  const filas = await consulta(tx);
  await tx`reset role`;
  return filas;
};
const previa = async (tx: Bd, p: Persona, sujeto: string, contexto?: object) => (await consultar(tx, p, (t) => t<{ previa: PreviaReinicio }[]>`
  select public.previsualizar_reinicio_empresa(${sujeto}::uuid) as previa`, contexto))[0].previa;

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-476-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
async function cuentasDe(libro: string, tx?: Bd) {
  const leer = (bd: Bd) => bd<{ id: string; codigo: string; rol: string | null }[]>`select id, codigo, rol from public.cuentas where libro_id = ${libro}`;
  const cuentas = tx ? await leer(tx) : await conPostgres((bd) => leer(bd as unknown as Bd));
  return (clave: string) => cuentas.find((c) => c.codigo === clave || c.rol === clave)!.id;
}
/** Desde la introducción hasta el libro abierto con capital 100.000. Es lo mismo que se repite después de empezar de cero. */
async function cargarCafe(hacer: (operacion: string, datos: object) => Promise<object>) {
  const { negocio, personal } = await hacer('confirmar_introduccion', INTRO) as Record<string, { sujeto_id: string; libro_id: string }>;
  const libro_id = negocio.libro_id;
  await hacer('guardar_mapa_cobro', { libro_id, destinos: {} });
  await hacer('guardar_stock_inicial', { libro_id, modo: 'despues' });
  await hacer('abrir_libro', { libro_id, fecha_arranque: HOY, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(100_000) }] });
  return { libro: libro_id, sujeto: negocio.sujeto_id, personal: personal.libro_id, personalSujeto: personal.sujeto_id };
}
const retirar = (libro: string, caja: string, cajaPersonal: string, monto = 20_000) => ({
  tipo: 'retiro', negocio_libro_id: libro, cuenta_negocio_id: caja, cuenta_personal_id: cajaPersonal, fecha: HOY,
  monto_centavos: $(monto), monto_ganancia_centavos: '0', monto_devolucion_centavos: $(monto),
});

/** Café Ejemplo con todo lo del caso, y Bar Ejemplo del mismo dueño. */
async function mundo() {
  const p = await nueva('dueno');
  const claves: { operacion: string; clave: string; datos: object }[] = [];
  const hacer = async (operacion: string, datos: object) => {
    const clave = randomUUID();
    claves.push({ operacion, clave, datos });
    return suelto(p, operacion, datos, clave);
  };
  const cafe = await cargarCafe(hacer);
  const cuenta = await cuentasDe(cafe.libro), cuentaPersonal = await cuentasDe(cafe.personal);
  await hacer('registrar_operacion_vinculada', retirar(cafe.libro, cuenta(CAJA), cuentaPersonal('efectivo_personal')));
  await hacer('registrar_asiento', { libro_id: cafe.libro, fecha: HOY, tipo: 'manual', motivo: 'Venta inventada',
    renglones: [{ cuenta_id: cuenta(CAJA), debe: $(5_000) }, { cuenta_id: cuenta(VENTAS), haber: $(5_000) }] });
  await hacer('importar_fudo', { libro_id: cafe.libro, ...FUDO });

  const [ana, beto] = [await nueva('ana'), await nueva('beto')];
  for (const otra of [ana, beto]) {
    const [{ email }] = await conPostgres((bd) => bd<{ email: string }[]>`select email from auth.users where id = ${otra.sesion.id}`);
    await hacer('invitar_contador', { sujeto_id: cafe.sujeto, correo: email });
    const [{ id }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.invitaciones where correo = ${email}`);
    await suelto(otra, 'aceptar_invitacion', { invitacion_id: id });
  }
  const pendiente = await nueva('pendiente');
  const [{ email }] = await conPostgres((bd) => bd<{ email: string }[]>`select email from auth.users where id = ${pendiente.sesion.id}`);
  await hacer('invitar_contador', { sujeto_id: cafe.sujeto, correo: email });
  const [{ id: invitacion }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.invitaciones where correo = ${email}`);
  const credencial = randomUUID(), agente = randomUUID();
  await conPostgres(async (bd) => {
    await bd`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por) values (${agente}, ${cafe.sujeto}, ${p.sesion.id}, 'Asistente inventado', ${p.sesion.id})`;
    await bd`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${credencial}, ${cafe.sujeto}, ${p.sesion.id}, 'Asistente inventado', ${randomUUID().replaceAll('-', '').repeat(2)}, now() + interval '30 days', ${agente})`;
  });

  const { id: bar } = await hacer('crear_sujeto', { nombre: 'Bar Ejemplo', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01' }) as { id: string };
  const [{ id: libroBar }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${bar}`);
  await hacer('cargar_plan_gastronomia', { libro_id: libroBar });
  const cuentaBar = await cuentasDe(libroBar);
  await hacer('inicializar_mis_finanzas', {});
  await hacer('registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: libroBar, cuenta_negocio_id: cuentaBar(CAJA),
    cuenta_personal_id: cuentaPersonal('efectivo_personal'), fecha: HOY, monto_centavos: $(3_000) });
  return { ...p, ...cafe, cuenta, cuentaPersonal, claves, ana, beto, pendiente, invitacion, credencial, agente, bar, libroBar, cuentaBar };
}
type Mundo = Awaited<ReturnType<typeof mundo>>;
let m: Mundo;

const REINICIO = (datos: object = {}) => ({ sujeto_id: m.sujeto, nombre: 'Café Ejemplo', modo: 'todo', ...datos });
const reiniciar = (tx: Bd, datos: object = {}, p: Persona = m, contexto?: object, clave?: string) => pedir(tx, p, 'reiniciar_empresa', REINICIO(datos), clave, contexto);
const prender = (tx: Bd) => tx`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = true`;
const conPrendido = (probar: (tx: Bd) => Promise<unknown>) => enTransaccionDePrueba(async (tx) => { await prender(tx); await probar(tx); });

/** Filas que esta transacción escribió hasta ahora, aunque un rechazo las haya deshecho. La clave del pedido no cuenta. */
const escrituras = async (tx: Bd) => (await tx<{ n: string }[]>`select coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::text as n
  from pg_stat_xact_user_tables where schemaname in ('public', 'finperz_privado') and relname <> 'claves_idempotencia'`)[0].n;
/** Un rechazo con su motivo y antes de escribir nada. */
async function rechaza(tx: Bd, hacer: (sp: Bd) => Promise<unknown>, error: object) {
  const antes = await escrituras(tx);
  await expect(tx.savepoint((sp) => hacer(sp as Bd))).rejects.toMatchObject(error);
  expect(await escrituras(tx)).toBe(antes);
}
async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
/** La comprobación pasa con la protección y falla sin ella (control negativo). */
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await conPrendido(comprobar);
  await conPrendido(async (tx) => { await quitar(tx); await expect(comprobar(tx)).rejects.toThrow(falla); });
}
/** Para armar un estado de partida que la base no deja hacer a mano. */
async function sinProtecciones(tx: Bd, armar: () => Promise<unknown>) {
  await tx`set local session_replication_role = replica`;
  await armar();
  await tx`set local session_replication_role = origin`;
}
const saldos = async (tx: Bd, libro: string) => Object.fromEntries((await tx<{ nombre: string; s: string }[]>`
  select c.nombre, sum(case c.naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end)::text as s
  from public.cuentas c join public.renglones r on r.cuenta_id = c.id where c.libro_id = ${libro} and c.activa group by c.id, c.nombre
  having sum(r.debe - r.haber) <> 0`).map((f) => [f.nombre, Number(f.s) / 100]));
const cerrarMes = (tx: Bd, libro: string, mes = `${HOY.slice(0, 7)}-01`) => tx`
  insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
  values (${libro}, ${mes}, 'ok', ${m.sesion.id}, 'persona', 'app', ${m.sesion.id}, 'Titular Ejemplo', now())`;

const COMANDO = 'finperz_privado.reiniciar_empresa(jsonb)', REVISAR = 'finperz_privado.revisar_reinicio_empresa(uuid)', PERSONA = 'finperz_privado.exigir_persona_reinicio(uuid)';
const PROTEGER = 'finperz_privado.proteger_reversa_saldo_espejo()';

beforeAll(async () => { await prepararMotor(); m = await mundo(); }, 90_000);
afterAll(async () => {
  // La cola de correos es de toda la base: otras pruebas la esperan vacía.
  await conPostgres((bd) => bd`delete from finperz_privado.correos_salientes where destinatario like '%-476-%@example.com'`);
  await liberarMotor();
});

test('nace apagado: el pedido se rechaza y no cambia nada; ningún rol de la app lo prende (criterio 1, G5)', async () => {
  expect(await conPostgres((bd) => bd`select permitir_reinicio_empresa as p from finperz_privado.configuracion_instalacion`)).toEqual([{ p: false }]);
  await enTransaccionDePrueba(async (tx) => {
    await rechaza(tx, reiniciar, { code: 'FZ409', message: 'Empezar de cero no está habilitado en esta instalación.' });
    for (const rol of ['authenticated', 'service_role', 'finperz_motor', 'finperz_mcp', 'anon']) {
      await expect(tx.savepoint(async (sp) => { await sp.unsafe(`set local role ${rol}`); await prender(sp as Bd); }), rol).rejects.toMatchObject({ code: '42501' });
    }
    // Sin la fila del interruptor también queda apagado.
    await tx`delete from finperz_privado.configuracion_instalacion`;
    await rechaza(tx, reiniciar, { code: 'FZ409' });
  });
  await expect(ejecutarComando(m.actor, 'reiniciar_empresa' as Operacion, randomUUID(), REINICIO())).rejects.toMatchObject({ codigo: 'conflicto' });
  // Control negativo: sin mirar el interruptor, apagado igual reinicia.
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, REVISAR, 'if not coalesce(', 'if false and not coalesce(');
    await reiniciar(tx);
  });
});

test('la consulta previa no cuenta las invitaciones ya revocadas (criterio 2)', async () => {
  const contar = async (tx: Bd) => {
    await tx`update public.invitaciones set revocada_en = now() where id = ${m.invitacion}`;
    expect((await previa(tx, m, m.sujeto)).sale_de_la_app.invitaciones_pendientes).toBe(0);
  };
  await falsoSinProteccion(contar, (tx) => cambiar(tx, 'public.previsualizar_reinicio_empresa(uuid)', 'aceptada_por is null and revocada_en is null', 'aceptada_por is null'), /expected 1 to be/);
});

test('la consulta previa cuenta todo, trae todos los motivos juntos y no cambia nada (criterio 2)', async () => {
  expect(await previsualizarReinicioEmpresa(m.actor, m.sujeto)).toEqual({
    puede: false, motivos: [{ codigo: 'deshabilitado', mensaje: expect.any(String) }],
    sale_de_la_app: { asientos: 3, importaciones: 1, propuestas_pendientes: 1, meses_cerrados: 0, otras_personas: 2, invitaciones_pendientes: 1, credenciales: 1,
      arqueos: 0, cuentas_propias: 0, sucursales_turnos: 0, agentes: 1 },
    mis_finanzas: { asientos_a_revertir: 2, propuestas_a_descartar: 0 },
    se_conserva: { cuentas: expect.any(Number), reglas_activas: 0, productos: 0, terceros: 0, otras_personas: 2 },
    por_completar: expect.objectContaining({ billeteras: { cantidad: 0, nombres: [] }, reglas_desactivadas: { cantidad: 0, nombres: [] } }),
    aviso_mis_finanzas: expect.stringMatching(/caja personal/),
  });
  await conPrendido(async (tx) => {
    const antes = await escrituras(tx);
    expect(await previa(tx, m, m.sujeto)).toMatchObject({ puede: true, motivos: [] });
    expect(await escrituras(tx)).toBe(antes);
    await cargaAMano(tx);
    await cerrarMes(tx, m.personal);
    await tx`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = false`;
    expect((await previa(tx, m, m.sujeto)).motivos.map((x) => x.codigo)).toEqual(['deshabilitado', 'mes_personal_cerrado', 'carga_a_mano']);
    await expect(tx.savepoint((sp) => previa(sp as Bd, m.ana, m.sujeto))).rejects.toMatchObject({ code: '42501' });
  });
});

/** Una carga hecha a mano en la cuenta de la empresa, como las de antes de que las cuentas quedaran protegidas. */
async function cargaAMano(tx: Bd) {
  const [{ id }] = await tx<{ id: string }[]>`select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
    where c.negocio_id = ${m.sujeto} and p.rol = 'inversion_negocios'`;
  const [{ asiento }] = await tx<{ asiento: string }[]>`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (${m.personal}, ${HOY}, 'manual', 'Carga a mano inventada', ${m.sesion.id}, 'persona', 'app') returning id as asiento`;
  await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
    (${asiento}, 1, ${id}, 700, 0, 'ARS'), (${asiento}, 2, ${m.cuentaPersonal('patrimonio_inicial')}, 0, 700, 'ARS')`;
  return asiento;
}

test('solo la persona dueña, desde la app, con el nombre exacto y el segundo factor de hace 5 minutos o menos (criterio 3, G1, G4)', async () => {
  const hace = (segundos: number) => ({ ...APP(), segundo_factor_en: Math.floor(Date.now() / 1000) - segundos });
  await conPrendido(async (tx) => {
    for (const nombre of ['Cafe Ejemplo', 'café ejemplo', ' Café Ejemplo', '']) await rechaza(tx, (sp) => reiniciar(sp, { nombre }), { code: 'FZ400' });
    await rechaza(tx, (sp) => reiniciar(sp, { modo: 'otro' }), { code: 'FZ400' });
    for (const contexto of [hace(360), hace(-600), { actor_tipo: 'persona', canal: 'app' }]) {
      await rechaza(tx, (sp) => reiniciar(sp, {}, m, contexto), { code: '42501', constraint_name: 'reinicio_segundo_factor_reciente' });
    }
    for (const contexto of [{ ...APP(), canal: 'api' }, { ...APP(), actor_tipo: 'ia' }, { ...APP(), actor_tipo: 'proceso' },
      { ...APP(), actor_tipo: 'ia', canal: 'mcp', credencial_id: m.credencial, agente_id: m.agente }, { ...APP(), credencial_id: m.credencial }, { ...APP(), agente_id: m.agente }]) {
      await rechaza(tx, (sp) => reiniciar(sp, {}, m, contexto), { code: '42501' });
    }
    await tx`update public.membresias set permisos = array['ver', 'confirmar_propuestas', 'aprobar_cierre'] where sujeto_id = ${m.sujeto}`;
    for (const quien of [m.ana, m.beto, m.pendiente]) await rechaza(tx, (sp) => reiniciar(sp, {}, quien), { code: '42501' });
    // Ni el libro personal ni un pedido sin empresa.
    await rechaza(tx, (sp) => reiniciar(sp, { sujeto_id: m.personalSujeto, nombre: 'Titular Ejemplo' }), { code: '42501' });
    await rechaza(tx, (sp) => reiniciar(sp, { sujeto_id: null }), { code: '42501' });
    await tx.savepoint((sp) => reiniciar(sp as Bd, {}, m, hace(280)));
  });
  expect(operacionMcp('reiniciar_empresa' as never)).toBeUndefined();
  await falsoSinProteccion((tx) => rechaza(tx, (sp) => reiniciar(sp, {}, m, hace(3_600)), { code: '42501' }),
    (tx) => cambiar(tx, COMANDO, "interval '5 minutes'", "interval '5 days'"), /resolved/);
  await falsoSinProteccion((tx) => rechaza(tx, (sp) => reiniciar(sp, { nombre: 'Otro Ejemplo' }), { code: 'FZ400' }),
    (tx) => cambiar(tx, COMANDO, "p_datos->>'nombre' is distinct from v_nombre", 'false'), /resolved/);
  await falsoSinProteccion((tx) => rechaza(tx, (sp) => reiniciar(sp, {}, m, { ...APP(), canal: 'api' }), { code: '42501' }),
    (tx) => cambiar(tx, PERSONA, "c.canal = 'app'", 'true'), /resolved/);
});

test('la hora del segundo factor sale de la sesión firmada, y renovar la sesión no la cambia (criterio 3)', async () => {
  const { segundo_factor_en: primera } = m.actor.contexto;
  expect(Math.abs(primera! - Date.now() / 1000)).toBeLessThan(300);
  const p = await nueva('sesion');
  await new Promise((listo) => { setTimeout(listo, 1_500); });
  const renovada = await UsuarioAutenticado.desdeToken(await p.sesion.renovarToken(), 'app');
  expect(renovada.contexto.segundo_factor_en).toBe(p.actor.contexto.segundo_factor_en);
});

test('archiva sin borrar ni editar nada, da vuelta «Mis finanzas» y deja afuera a todos (criterios 4, 5, 7, 12 y 13, G1, G2, G5, G7, G8)', async () => {
  const comprobar = async (tx: Bd) => {
    const contable = async () => (await tx<{ todo: object }[]>`select jsonb_build_object(
      'asientos', (select jsonb_agg(to_jsonb(a) order by id) from public.asientos a where libro_id = any(l.ids)),
      'renglones', (select jsonb_agg(to_jsonb(r) order by r.id) from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = any(l.ids)),
      'importaciones', (select jsonb_agg(to_jsonb(i) order by id) from public.importaciones i where libro_id = any(l.ids)),
      'propuestas', (select jsonb_agg(to_jsonb(i) order by id) from public.propuestas i where libro_id = any(l.ids)),
      'cuentas', (select jsonb_agg(to_jsonb(i) order by id) from public.cuentas i where libro_id = any(l.ids)),
      'periodos', (select jsonb_agg(to_jsonb(i) order by id) from public.periodos i where libro_id = any(l.ids))) as todo
      from (select array[${m.libro}, ${m.libroBar}]::uuid[] as ids) l`)[0].todo;
    const auditoria = () => tx<{ id: string }[]>`select * from public.auditoria where sujeto_id in (${m.sujeto}, ${m.bar}, ${m.personalSujeto}) order by id`;
    const viejos = () => tx`select a.*, r.id as renglon, r.cuenta_id, r.debe, r.haber from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${m.personal} and a.id = any(${ids}) order by a.numero, r.orden`;
    const ids = (await tx<{ id: string }[]>`select id from public.asientos where libro_id = ${m.personal}`).map((x) => x.id);
    // Con el mes del negocio cerrado se permite (criterio 9).
    await tx`set local session_replication_role = replica`;
    await cerrarMes(tx, m.libro);
    await tx`set local session_replication_role = origin`;
    const antes = { contable: await contable(), auditoria: await auditoria(), viejos: await viejos(), saldos: await saldos(tx, m.personal) };
    expect(antes.saldos).toMatchObject({ 'Inversión en Café Ejemplo': 80_000, 'Inversión en Bar Ejemplo': 3_000 });

    expect(await reiniciar(tx)).toEqual({ sujeto_id: m.sujeto, modo: 'todo', asientos_revertidos: 2, propuestas_descartadas: 0 });

    expect(await contable()).toEqual(antes.contable);
    expect(await viejos()).toEqual(antes.viejos);
    const despues = await auditoria();
    expect(despues.slice(0, antes.auditoria.length)).toEqual(antes.auditoria);
    expect(despues.filter((a) => (a as unknown as { accion: string }).accion === 'reiniciar_empresa')).toMatchObject([m.sujeto, m.personalSujeto]
      .map((sujeto_id) => ({ sujeto_id, actor_id: m.sesion.id, actor_tipo: 'persona', canal: 'app', detalle: { sujeto_id: m.sujeto, modo: 'todo' } })));
    expect(await tx`select usuario_id, modo, reiniciado_en is not null as fecha from finperz_privado.reinicios_empresa where sujeto_id = ${m.sujeto}`)
      .toEqual([{ usuario_id: m.sesion.id, modo: 'todo', fecha: true }]);
    // Cada reversa lleva la fecha de su asiento.
    expect(await tx`select r.fecha = o.fecha as misma, r.motivo from public.asientos r join public.asientos o on o.id = r.revierte_a where r.libro_id = ${m.personal}`)
      .toEqual([{ misma: true, motivo: 'Reinicio de Café Ejemplo' }, { misma: true, motivo: 'Reinicio de Café Ejemplo' }]);
    // Queda solo lo de Bar Ejemplo; las cuentas de Café Ejemplo, en cero y desactivadas.
    expect(await saldos(tx, m.personal)).toEqual({ 'Inversión en Bar Ejemplo': 3_000, [Object.keys(antes.saldos).find((k) => k.startsWith('Efectivo') || k.startsWith('Caja'))!]: -3_000 });
    expect(await tx`select c.activa, coalesce(sum(r.debe - r.haber), 0)::int as saldo from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.negocio_id = ${m.sujeto} group by c.id`).toEqual([1, 2, 3].map(() => ({ activa: false, saldo: 0 })));

    // Ninguna lectura de la empresa, para nadie, por ningún canal.
    const visible = async (p: Persona, contexto?: object) => consultar(tx, p, async (t) => {
      const tablas = await t<{ t: string; c: string }[]>`select c.relname as t, a.attname as c from pg_class c join pg_attribute a on a.attrelid = c.oid
        where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attname in ('sujeto_id', 'libro_id', 'negocio_sujeto_id', 'negocio_libro_id')
        and has_column_privilege(c.oid, a.attnum, 'select')`;
      const vistas: string[] = [];
      for (const { t: tabla, c } of tablas) {
        const id = c.includes('libro') ? m.libro : m.sujeto;
        if ((await t.unsafe(`select 1 from public."${tabla}" where "${c}" = '${id}' limit 1`)).length) vistas.push(tabla);
      }
      if ((await t`select 1 from public.sujetos where id = ${m.sujeto}`).length) vistas.push('sujetos');
      if ((await t`select 1 from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${m.libro}`).length) vistas.push('renglones');
      if ((await t`select public.tiene_permiso(${m.sujeto}, 'ver') or public.es_dueno(${m.sujeto}) or ${m.libro} = any(public.libros_visibles_ids()) as v`)[0].v) vistas.push('permiso');
      return vistas;
    }, contexto);
    const mcp = { actor_tipo: 'ia', canal: 'mcp', credencial_id: m.credencial, agente_id: m.agente };
    for (const [quien, contexto] of [[m, undefined], [m, { ...APP(), canal: 'api' }], [m, mcp], [m.ana, undefined], [m.beto, undefined], [m.pendiente, undefined]] as const) {
      expect(await visible(quien, contexto)).toEqual([]);
    }
    expect(await consultar(tx, m, (t) => t`select nombre from public.sujetos where clase = 'negocio'`)).toEqual([{ nombre: 'Bar Ejemplo' }]);
    // Ni se opera.
    const asiento = { libro_id: m.libro, fecha: HOY, tipo: 'manual', motivo: 'Inventado', renglones: [{ cuenta_id: m.cuenta(CAJA), debe: '100' }, { cuenta_id: m.cuenta(VENTAS), haber: '100' }] };
    for (const quien of [m, m.ana]) await expect(tx.savepoint((sp) => pedir(sp as Bd, quien, 'registrar_asiento', asiento))).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|P0002)$/) });
    await expect(tx.savepoint((sp) => pedir(sp as Bd, m.pendiente, 'aceptar_invitacion', { invitacion_id: m.invitacion }))).rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => reiniciar(sp as Bd))).rejects.toMatchObject({ code: '42501' });
    expect(await tx`select (select count(*)::int from public.agentes where sujeto_id = ${m.sujeto} and baja_en is null) as agentes,
      (select count(*)::int from finperz_privado.credenciales_mcp where sujeto_id = ${m.sujeto} and revocada_en is null) as credenciales,
      (select count(*)::int from public.invitaciones where sujeto_id = ${m.sujeto} and aceptada_por is null and revocada_en is null) as invitaciones`)
      .toEqual([{ agentes: 0, credenciales: 0, invitaciones: 0 }]);
  };
  await conPrendido(comprobar);
  // Controles negativos: cada lectura queda abierta si se le saca su filtro.
  for (const [firma, de] of [
    ['public.tiene_permiso(uuid,text)', ' and s.archivado_en is null'], ['public.es_dueno(uuid)', ' and s.archivado_en is null'],
  ]) await conPrendido(async (tx) => { await cambiar(tx, firma, de, ''); await expect(comprobar(tx)).rejects.toThrow(/expected|promise/); });
  await conPrendido(async (tx) => {
    const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef('public.libros_visibles_ids()'::regprocedure) as def`;
    await tx.unsafe(def.replaceAll(' and s.archivado_en is null', ''));
    await expect(comprobar(tx)).rejects.toThrow(/expected/);
  });
}, 60_000);

test('repetir una clave vieja no devuelve nada de la empresa, salvo la respuesta del dueño que reinició (G4)', async () => {
  const comprobar = async (tx: Bd) => {
    const clave = randomUUID();
    const respuesta = await reiniciar(tx, {}, m, undefined, clave);
    expect(await reiniciar(tx, {}, m, { actor_tipo: 'persona', canal: 'app' }, clave)).toEqual(respuesta);
    await expect(tx.savepoint((sp) => reiniciar(sp as Bd, {}, m, { ...APP(), canal: 'api' }, clave))).rejects.toMatchObject({ code: '42501' });
    for (const vieja of m.claves) {
      const deBar = ['crear_sujeto', 'inicializar_mis_finanzas'].includes(vieja.operacion) || JSON.stringify(vieja.datos).includes(m.libroBar);
      const repetir = tx.savepoint((sp) => pedir(sp as Bd, m, vieja.operacion, vieja.datos, vieja.clave));
      if (deBar) await repetir; else await expect(repetir, vieja.operacion).rejects.toMatchObject({ code: '42501' });
    }
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, 'finperz_privado.rechazar_repeticion_archivada(jsonb,jsonb)', 'where s.archivado_en is not null', 'where false'), /resolved/);
});

test('repetir una clave que solo nombra una cuenta o un permiso tampoco, y la otra empresa sigue recibiendo lo suyo (G4)', async () => {
  const REPETICION = 'finperz_privado.rechazar_repeticion_archivada(jsonb,jsonb)';
  const permiso = async (tx: Bd, funcion: string, ...datos: string[]) => (await comoAprobador(tx, m, (t) => t.unsafe<{ r: { id: string } }[]>(
    `select public.${funcion}(${datos.map((d) => `'${d}'`).join(', ')}) as r`)))[0].r;
  const comprobar = async (tx: Bd) => {
    // Lo que se guarda: pedidos de Café Ejemplo sin su libro, y uno de Bar Ejemplo que menciona a Café Ejemplo en un texto libre.
    const viejas: [string, object, string][] = [];
    const guardar = async (operacion: string, datos: object) => { const clave = randomUUID(); viejas.push([operacion, datos, clave]); return pedir(tx, m, operacion, datos, clave); };
    const [{ padre }] = await tx<{ padre: string }[]>`select padre_id as padre from public.cuentas where id = ${m.cuenta(VENTAS)}`;
    const propia = await guardar('crear_cuenta', { cuenta_id: padre, nombre: 'Ventas inventadas' });
    await guardar('renombrar_cuenta', { cuenta_id: propia.id, nombre: 'Otras ventas inventadas' });
    const [otorgar, revocar] = [randomUUID(), randomUUID()];
    const { id } = await permiso(tx, 'otorgar_permiso_agente', otorgar, m.agente, m.libro, 'confirmar_resumen_ventas_fudo');
    await permiso(tx, 'revocar_permiso_agente', revocar, id);
    const deBar = [];
    for (const motivo of [m.libro, `Pasó de "cuenta_id": "${m.cuenta(CAJA)}" a Bar Ejemplo`]) {
      const pedido = { libro_id: m.libroBar, fecha: HOY, tipo: 'manual', motivo, renglones: [{ cuenta_id: m.cuentaBar(CAJA), debe: '100' }, { cuenta_id: m.cuentaBar(VENTAS), haber: '100' }] };
      const clave = randomUUID();
      deBar.push({ pedido, clave, respuesta: await pedir(tx, m, 'registrar_asiento', pedido, clave) });
    }
    await reiniciar(tx);
    const rechazo = (pedido: Promise<unknown>) => pedido.then(() => 'contestó', (error: { code: string }) => error.code);
    const resultado: Record<string, string> = {};
    for (const [operacion, datos, clave] of viejas) resultado[operacion] = await rechazo(tx.savepoint((sp) => pedir(sp as Bd, m, operacion, datos, clave)));
    expect(resultado, 'cuentas').toEqual({ crear_cuenta: '42501', renombrar_cuenta: '42501' });
    expect(await rechazo(tx.savepoint((sp) => consultar(sp as Bd, m, (t) => t`select public.repeticion_gestion_agente(${revocar}::uuid, 'revocar_permiso_agente', ${JSON.stringify({ permiso_id: id })}::text::jsonb)`))), 'permiso').toBe('42501');
    for (const { pedido, clave, respuesta } of deBar) expect(await pedir(tx, m, 'registrar_asiento', pedido, clave)).toEqual(respuesta);
  };
  for (const [de, a, falla] of [
    [' union select libro_id from public.cuentas join ids using (id)', '', /cuentas/],
    ['union select sujeto_id from public.permisos_agente join ids using (id)', '', /permiso/],
    // Buscando en todo el texto, el motivo de Bar Ejemplo alcanza para negarle su propia respuesta.
    [`'"(?:[a-z_]+_)?id": "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"'`, "'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'", /insufficient_privilege/],
  ] as const) await falsoSinProteccion(comprobar, (tx) => cambiar(tx, REPETICION, de, a), falla);
});

test('la introducción que vuelve a empezar es la de la empresa reiniciada, no la de otra activa (criterio 6, G2)', async () => {
  const leer = (tx: Bd) => tx`select nombre, finanzas, profesionales, sujeto_id, negocio, introduccion_confirmada_en from public.cuestionarios where usuario_id = ${m.sesion.id}`;
  const comprobar = async (tx: Bd) => {
    // Primero la secundaria: la de Café Ejemplo, que sigue activa, no cambia.
    const antes = await leer(tx);
    expect(antes).toMatchObject([{ sujeto_id: m.sujeto, negocio: expect.anything() }]);
    await reiniciar(tx, { sujeto_id: m.bar, nombre: 'Bar Ejemplo' });
    expect(await leer(tx)).toEqual(antes);
    await reiniciar(tx);
    expect(await leer(tx)).toEqual([{ ...antes[0], sujeto_id: null, negocio: null, introduccion_confirmada_en: null }]);
  };
  // Desde #480 también la cuida que no quede otra empresa activa: para ver la falla hay que sacar las dos condiciones.
  await falsoSinProteccion(comprobar, async (tx) => {
    await cambiar(tx, COMANDO, "s.clase = 'negocio' and s.archivado_en is null", 'false');
    await cambiar(tx, COMANDO, 'usuario_id = auth.uid() and sujeto_id is null and introduccion_confirmada_en is not null', 'usuario_id = auth.uid()');
  }, /equal/);
  // Primero la principal, con Bar Ejemplo activa: se puede volver a hacer la introducción.
  await falsoSinProteccion(async (tx) => {
    await reiniciar(tx);
    const { negocio } = await pedir(tx, m, 'confirmar_introduccion', INTRO) as unknown as { negocio: { sujeto_id: string } };
    // Y reiniciar la secundaria después no toca la nueva.
    await reiniciar(tx, { sujeto_id: m.bar, nombre: 'Bar Ejemplo' });
    expect(await leer(tx)).toMatchObject([{ sujeto_id: negocio.sujeto_id, introduccion_confirmada_en: expect.anything() }]);
  }, (tx) => cambiar(tx, COMANDO, 'where sujeto_id = v_sujeto or (', 'where false or ('), /introducci/i);
  // La confirmada que no quedó en ninguna empresa también se libera, cuando no queda otra empresa activa (#480).
  await falsoSinProteccion(async (tx) => {
    await reiniciar(tx, { sujeto_id: m.bar, nombre: 'Bar Ejemplo' });
    await tx`update public.cuestionarios set sujeto_id = null where usuario_id = ${m.sesion.id}`;
    await reiniciar(tx);
    expect(await leer(tx)).toMatchObject([{ introduccion_confirmada_en: null }]);
  }, (tx) => cambiar(tx, COMANDO, 'or (usuario_id = auth.uid() and', 'or (false and'), /match/);
});

test('las credenciales de una empresa archivada no se canjean ni se gestionan (criterio 5, G1)', async () => {
  const hash = async (tx: Bd) => (await tx<{ hash: string }[]>`select hash from finperz_privado.credenciales_mcp where id = ${m.credencial}`)[0].hash;
  const canjear = async (tx: Bd) => (await tx`select * from public.canjear_credencial_mcp(${await hash(tx)})`).length;
  const motivo = async (tx: Bd) => (await tx`select public.motivo_credencial_mcp(${await hash(tx)}) as motivo`)[0].motivo;
  const comprobar = async (tx: Bd) => {
    expect([await canjear(tx), await motivo(tx)]).toEqual([1, 'valida']);
    const revocar = (sp: Bd) => consultar(sp, m, (t) => t`select public.revocar_credencial_mcp(${randomUUID()}::uuid, ${m.sujeto}::uuid, ${m.credencial}::uuid)`);
    await reiniciar(tx);
    expect(await motivo(tx)).toBe('revocada');
    await expect(tx.savepoint((sp) => revocar(sp as Bd)), 'revocar').rejects.toMatchObject({ code: 'P0002' });
    // Como si se hubiera creado mientras se archivaba: quedó sin revocar.
    await tx`update finperz_privado.credenciales_mcp set revocada_en = null where id = ${m.credencial}`;
    await sinProtecciones(tx, () => tx`update public.agentes set baja_en = null, baja_por = null where id = ${m.agente}`);
    expect(await canjear(tx), 'canje').toBe(0);
    expect(await motivo(tx), 'motivo').toBe('revocada');
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, 'public.revocar_credencial_mcp(uuid,uuid,uuid)', ' and public.sujeto_vigente(p_sujeto)', ''), /revocar/);
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, 'public.canjear_credencial_mcp(text)', ' and public.sujeto_vigente(c.sujeto_id)', ''), /canje/);
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, 'public.motivo_credencial_mcp(text)', ' or not public.sujeto_vigente(c.sujeto_id)', ''), /motivo/);
});

/** El día de hace n días, en AAAA-MM-DD. */
const diasAntes = (n: number) => new Date(Date.parse(`${HOY}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const conBar = (tx: Bd, tipo: string, pesos: number, datos: object = {}, p: Persona = m) => pedir(tx, p, 'registrar_operacion_vinculada', { tipo, negocio_libro_id: m.libroBar,
  cuenta_negocio_id: m.cuentaBar(CAJA), cuenta_personal_id: m.cuentaPersonal('efectivo_personal'), fecha: HOY, monto_centavos: $(pesos), ...datos });
const arranque = (tx: Bd, libro: string, fecha: string) => sinProtecciones(tx, () => tx`update public.libros set fecha_arranque = ${fecha} where id = ${libro}`);
/** Reiniciar Bar Ejemplo deja «Mis finanzas» como si nunca hubiera estado, con cada reversa en la fecha de su asiento. */
async function sinBar(tx: Bd, revertidos: number) {
  expect(await reiniciar(tx, { sujeto_id: m.bar, nombre: 'Bar Ejemplo' })).toMatchObject({ asientos_revertidos: revertidos });
  expect(await tx`select c.nombre, sum(r.debe - r.haber)::int as saldo from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id in (select a.id from public.asientos a where a.libro_id = ${m.personal} and (a.revierte_a is not null or exists (select 1 from public.asientos x where x.revierte_a = a.id)))
    group by c.id having sum(r.debe - r.haber) <> 0`).toEqual([]);
  expect(await tx`select 1 from public.cuentas c join public.renglones r on r.cuenta_id = c.id where c.negocio_id = ${m.bar} group by c.id having sum(r.debe - r.haber) <> 0`).toHaveLength(0);
  expect(await tx`select o.fecha::text as original, r.fecha::text as reversa from public.asientos r join public.asientos o on o.id = r.revierte_a
    where r.libro_id = ${m.personal} and r.fecha <> o.fecha`, 'fechas').toEqual([]);
}

test('la reversa lleva la fecha de su asiento aunque sea anterior a hoy (criterio 4, G2)', async () => {
  await falsoSinProteccion(async (tx) => {
    for (const libro of [m.libroBar, m.personal]) await arranque(tx, libro, diasAntes(40));
    await conBar(tx, 'aporte', 700, { fecha: diasAntes(35) });
    await sinBar(tx, 2);
    expect(await tx`select 1 from public.asientos where libro_id = ${m.personal} and tipo = 'reversa' and fecha = ${diasAntes(35)}`).toHaveLength(1);
  }, (tx) => cambiar(tx, COMANDO, 'v_asiento.id, v_asiento.fecha,', 'v_asiento.id, finperz_privado.hoy_en_argentina(),'), /fechas/);
});

test('da vuelta un retiro como ganancia, préstamos con su devolución y una propuesta confirmada (criterio 4, G2)', async () => {
  await conPrendido(async (tx) => {
    await pedir(tx, m, 'registrar_asiento', { libro_id: m.libroBar, fecha: HOY, tipo: 'manual', motivo: 'Venta inventada',
      renglones: [{ cuenta_id: m.cuentaBar(CAJA), debe: $(5_000) }, { cuenta_id: m.cuentaBar(VENTAS), haber: $(5_000) }] });
    await conBar(tx, 'retiro', 1_500, { monto_ganancia_centavos: $(1_000), monto_devolucion_centavos: $(500) });
    await conBar(tx, 'prestamo_a_negocio', 900);
    await conBar(tx, 'devolucion_prestamo_a_negocio', 400);
    await conBar(tx, 'prestamo_de_negocio', 600);
    await conBar(tx, 'devolucion_prestamo_de_negocio', 250);
    // Una persona con permiso registra otro aporte y el titular lo confirma en «Mis finanzas».
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos) values (${m.bar}, ${m.ana.sesion.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
    await conBar(tx, 'aporte', 300, { cuenta_personal_id: undefined }, m.ana);
    const [{ id }] = await tx<{ id: string }[]>`select id from public.propuestas_personales where libro_id = ${m.personal} and estado = 'pendiente'`;
    await pedir(tx, m, 'confirmar_propuesta_personal', { libro_id: m.personal, propuesta_id: id, cuenta_personal_id: m.cuentaPersonal('efectivo_personal') });
    const cafe = (await saldos(tx, m.personal))['Inversión en Café Ejemplo'];
    expect(await saldos(tx, m.personal)).toMatchObject({ 'Inversión en Bar Ejemplo': 2_800, 'Préstamo a Bar Ejemplo': 500, 'Deuda con Bar Ejemplo': 350 });
    await sinBar(tx, 7);
    // Queda solo Café Ejemplo: ni la ganancia retirada ni los préstamos dejan rastro en los saldos.
    expect(await saldos(tx, m.personal)).toEqual({ 'Inversión en Café Ejemplo': cafe, 'Patrimonio inicial': 100_000, [await efectivo(tx)]: 20_000 });
    expect(await tx`select estado from public.propuestas_personales where id = ${id}`).toEqual([{ estado: 'confirmada' }]);
  });
});
const efectivo = async (tx: Bd) => (await tx<{ nombre: string }[]>`select nombre from public.cuentas where id = ${m.cuentaPersonal('efectivo_personal')}`)[0].nombre;

test('da vuelta el ajuste de apertura y su corrección (criterio 4, G2)', async () => {
  const comprobar = async (tx: Bd) => {
    // Lo de antes de empezar «Mis finanzas» ajusta la apertura; si después se revierte en el negocio, la corrige.
    await arranque(tx, m.libroBar, diasAntes(40));
    await conBar(tx, 'aporte', 700, { fecha: diasAntes(35), cuenta_personal_id: undefined });
    const { asiento_negocio_id } = await conBar(tx, 'aporte', 200, { fecha: diasAntes(34), cuenta_personal_id: undefined });
    await pedir(tx, m, 'revertir_asiento', { asiento_id: asiento_negocio_id, fecha: HOY, motivo: 'Aporte mal cargado' });
    expect(await tx`select count(asiento_ajuste_apertura_id)::int as ajustes, count(asiento_correccion_id)::int as correcciones
      from public.operaciones_vinculadas where negocio_sujeto_id = ${m.bar}`).toEqual([{ ajustes: 2, correcciones: 1 }]);
    expect((await saldos(tx, m.personal))['Inversión en Bar Ejemplo']).toBe(3_700);
    await sinBar(tx, 4);
    expect((await saldos(tx, m.personal))['Patrimonio inicial']).toBe(100_000);
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PROTEGER, 'if finperz_privado.reinicio_autorizado(new.revierte_a) then return new; end if;', ''), /cuenta vinculada|reversa/);
});

test('empieza de nuevo con el mismo nombre, vuelve a subir el mismo archivo y no duplica nada (criterios 6 y 7, G4, G6)', async () => {
  await conPrendido(async (tx) => {
    const hacer = (operacion: string, datos: object) => pedir(tx, m, operacion, datos);
    const antes = await saldos(tx, m.personal);
    await reiniciar(tx);
    const cafe = await cargarCafe(hacer);
    expect(cafe.sujeto).not.toBe(m.sujeto);
    expect(cafe.personal).toBe(m.personal);
    const cuenta = await cuentasDe(cafe.libro, tx);
    await hacer('registrar_operacion_vinculada', retirar(cafe.libro, cuenta(CAJA), m.cuentaPersonal('efectivo_personal')));
    expect(await saldos(tx, m.personal)).toEqual(antes);
    expect(await hacer('importar_fudo', { libro_id: cafe.libro, ...FUDO })).toMatchObject({ id: expect.any(String) });
    expect(await tx`select count(*)::int as n from public.propuestas where libro_id = ${cafe.libro}`).toEqual([{ n: 1 }]);
    expect(await consultar(tx, m, (t) => t`select nombre from public.sujetos where clase = 'negocio' order by 1`)).toEqual([{ nombre: 'Bar Ejemplo' }, { nombre: 'Café Ejemplo' }]);
    // Y la nueva también se puede reiniciar.
    await reiniciar(tx, { sujeto_id: cafe.sujeto });
    expect((await saldos(tx, m.personal))['Inversión en Bar Ejemplo']).toBe(3_000);
  });
});

test('el CUIT de la empresa archivada se puede volver a cargar, y el compartido con otra empresa sigue sirviendo (criterios 6 y 13)', async () => {
  await conPrendido(async (tx) => {
    const alta = (nombre: string) => pedir(tx, m, 'crear_sujeto', { nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01' });
    const contribuyentes = () => tx`select distinct s.contribuyente_id from public.sujetos s where s.titular_id = ${m.sesion.id} and s.cuit = '20123456786'`;
    const { id: segundo } = await alta('Segundo Ejemplo');
    expect(await contribuyentes()).toHaveLength(1);
    // Con una sola empresa archivada el contribuyente no es de nadie, aunque siga sin archivar.
    const delDueno = async (sp: Bd) => (await sp<{ c: string | null }[]>`select finperz_privado.contribuyente_del_dueno(${m.sesion.id}, '20123456786', 'persona_humana') as c`)[0].c;
    const soloArchivadas = async (sp: Bd) => {
      await sp`update public.sujetos set archivado_en = now() where cuit = '20123456786' and titular_id = ${m.sesion.id}`;
      expect(await delDueno(sp)).toBeNull();
    };
    expect(await delDueno(tx)).not.toBeNull();
    const deshacer = new Error('deshacer');
    await expect(tx.savepoint(async (sp) => { await soloArchivadas(sp as Bd); throw deshacer; })).rejects.toBe(deshacer);
    await expect(tx.savepoint(async (sp) => {
      await cambiar(sp as Bd, 'finperz_privado.contribuyente_del_dueno(uuid,text,text)', ' and s.archivado_en is null', '');
      await soloArchivadas(sp as Bd);
    })).rejects.toThrow(/to be null/);
    await reiniciar(tx, { sujeto_id: segundo, nombre: 'Segundo Ejemplo' });
    const condicion = { condicion: 'responsable_inscripto', desde: '2026-02-01' };
    await pedir(tx, m, 'cambiar_condicion_fiscal', { sujeto_id: m.bar, ...condicion });
    await reiniciar(tx, { sujeto_id: m.bar, nombre: 'Bar Ejemplo' });
    await alta('Tercero Ejemplo');
    expect(await contribuyentes()).toHaveLength(2);
  });
});

test('las propuestas pendientes de «Mis finanzas» de esa empresa se descartan, y las otras no (criterio 8)', async () => {
  await conPrendido(async (tx) => {
    await tx`update public.membresias set permisos = array['ver', 'confirmar_propuestas'] where usuario_id = ${m.ana.sesion.id}`;
    await pedir(tx, m.ana, 'registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: m.libro, cuenta_negocio_id: m.cuenta(CAJA), fecha: HOY, monto_centavos: $(1_000) });
    const [{ id }] = await tx<{ id: string }[]>`insert into public.propuestas_personales (libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos, estado, creada_por, actor_tipo)
      select libro_id, origen, 'Otra inventada', fecha, 'gasto', 100, 'pendiente', creada_por, actor_tipo from public.propuestas_personales where estado = 'pendiente' and libro_id = ${m.personal} returning id`;
    expect((await previa(tx, m, m.sujeto)).mis_finanzas).toEqual({ asientos_a_revertir: 2, propuestas_a_descartar: 1 });
    await reiniciar(tx);
    expect(await tx`select id = ${id} as otra, estado, confirmada_por from public.propuestas_personales where libro_id = ${m.personal} order by 1`)
      .toEqual([{ otra: false, estado: 'descartada', confirmada_por: m.sesion.id }, { otra: true, estado: 'pendiente', confirmada_por: null }]);
  });
});

test('rechaza entero si hay un mes personal cerrado, una carga a mano o «Mis finanzas» es de otra persona (criterio 10, G2, G3)', async () => {
  const cerrado = async (tx: Bd) => { await cerrarMes(tx, m.personal); await rechaza(tx, reiniciar, { code: 'FZ409', message: expect.stringContaining('meses cerrados de «Mis finanzas»') }); };
  await falsoSinProteccion(cerrado, (tx) => cambiar(tx, REVISAR, 'if v_meses is not null then', 'if false then'), /message|expected/i);
  const aMano = async (tx: Bd) => { await cargaAMano(tx); await rechaza(tx, reiniciar, { code: 'FZ409', message: expect.stringContaining('cargas a mano') }); };
  await falsoSinProteccion(aMano, (tx) => cambiar(tx, REVISAR, 'if v_manuales > 0 then', 'if false then'), /resolved/);
  await falsoSinProteccion(async (tx) => {
    // Ana también es dueña, pero lo anotado está en las finanzas de otra persona.
    await tx`update public.membresias set rol = 'dueño', especialidad = null, permisos = array['ver', 'confirmar_propuestas', 'aprobar_cierre'] where usuario_id = ${m.ana.sesion.id} and sujeto_id = ${m.sujeto}`;
    expect(await previa(tx, m.ana, m.sujeto)).toMatchObject({ puede: false, motivos: [{ codigo: 'mis_finanzas_de_otra_persona' }], mis_finanzas: { asientos_a_revertir: 0, propuestas_a_descartar: 0 } });
    await rechaza(tx, (sp) => reiniciar(sp, {}, m.ana), { code: 'FZ409', message: expect.stringContaining('otra persona') });
  }, (tx) => cambiar(tx, REVISAR, 'and not public.es_dueno(sujeto_id)', 'and false'), /puede: false/);
  // Una cuenta personal desactivada también se avisa antes.
  await conPrendido(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.cuentas set activa = false where id = ${m.cuentaPersonal('efectivo_personal')}`;
    await tx`set local session_replication_role = origin`;
    await rechaza(tx, reiniciar, { code: 'FZ409', message: expect.stringContaining('desactivadas') });
  });
});

test('todo o nada: una falla a mitad de camino no deja nada (criterio 11, G2)', async () => {
  await conPrendido(async (tx) => {
    await cambiar(tx, COMANDO, 'update public.contribuyentes c set', "raise exception 'corte inventado'; update public.contribuyentes c set");
    const estado = async () => (await tx`select (select to_jsonb(s) from public.sujetos s where id = ${m.sujeto}) as sujeto,
      (select jsonb_agg(to_jsonb(c) order by id) from public.cuentas c where negocio_id = ${m.sujeto}) as cuentas,
      (select count(*)::int from public.asientos where libro_id = ${m.personal}) as asientos, (select to_jsonb(i) from public.invitaciones i where id = ${m.invitacion}) as invitacion,
      (select to_jsonb(k) from finperz_privado.credenciales_mcp k where id = ${m.credencial}) as credencial, (select to_jsonb(g) from public.agentes g where id = ${m.agente}) as agente,
      (select count(*)::int from public.auditoria where sujeto_id in (${m.sujeto}, ${m.personalSujeto})) as auditoria,
      (select count(*)::int from finperz_privado.reinicios_empresa where sujeto_id = ${m.sujeto}) as reinicios`)[0];
    const [antes, escritas] = [await estado(), await escrituras(tx)];
    await expect(tx.savepoint((sp) => reiniciar(sp as Bd))).rejects.toMatchObject({ message: 'corte inventado' });
    expect(Number(await escrituras(tx)), 'la falla llegó después de escribir').toBeGreaterThan(Number(escritas));
    expect(await estado()).toEqual(antes);
  });
});

test('lo que ya había pasado el permiso tampoco escribe en la empresa archivada (criterio 5, G2)', async () => {
  const comprobar = async (tx: Bd) => {
    await reiniciar(tx);
    for (const escribir of [
      (sp: Bd) => sp`insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle) values (${m.sujeto}, ${m.sesion.id}, 'persona', 'app', 'crear_sucursal', '{}')`,
      (sp: Bd) => sp`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal) values (${m.libro}, ${HOY}, 'manual', 'Inventado', ${m.sesion.id}, 'persona', 'app')`,
      (sp: Bd) => sp`insert into public.importaciones select (jsonb_populate_record(i, jsonb_build_object('id', gen_random_uuid()))).* from public.importaciones i where libro_id = ${m.libro}`,
      (sp: Bd) => cerrarMes(sp, m.libro),
    ]) await expect(tx.savepoint((sp) => escribir(sp as Bd))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'empresa_archivada' });
  };
  for (const tabla of ['auditoria', 'asientos', 'importaciones', 'periodos']) {
    await falsoSinProteccion(comprobar, (tx) => tx.unsafe(`drop trigger ${tabla}_rechazar_archivada on public.${tabla}`), /resolved|match|expected/);
  }
});

test('la excepción vale solo para la empresa archivada y dentro de su reinicio (G2, G8)', async () => {
  const [{ apertura }] = await conPostgres((bd) => bd<{ apertura: string }[]>`select a.id as apertura from public.asientos a where a.libro_id = ${m.personal} and a.actor_tipo = 'proceso'
    and exists (select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = a.id and c.negocio_id = ${m.sujeto}) limit 1`);
  const comprobar = async (tx: Bd) => {
    const revertir = () => rechaza(tx, (sp) => pedir(sp, m, 'revertir_asiento', { asiento_id: apertura, fecha: HOY, motivo: 'Intento inventado' }), { code: 'FZ409', constraint_name: 'reversa_espejo_personal_no_permitida' });
    await revertir();
    // Con la fila escrita pero la empresa activa, tampoco.
    await tx`insert into finperz_privado.reinicios_empresa (sujeto_id, usuario_id, modo, asientos) values (${m.sujeto}, ${m.sesion.id}, 'todo', array[${apertura}]::uuid[])`;
    await revertir();
    // Ni con la empresa archivada en otra transacción.
    await tx`update public.sujetos set archivado_en = now() where id = ${m.sujeto}`;
    await tx`update finperz_privado.reinicios_empresa set transaccion = '1'::xid8 where sujeto_id = ${m.sujeto}`;
    await revertir();
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, 'finperz_privado.reinicio_autorizado(uuid)', ' and s.archivado_en is not null', ''), /resolved/);
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PROTEGER, 'if finperz_privado.reinicio_autorizado(new.revierte_a) then', 'if true then'), /resolved/);
});

test('el correo de una invitación revocada no se manda ni habilita el registro (criterio 5, G5)', async () => {
  await conPrendido(async (tx) => {
    const correo = `sin-cuenta-476-${randomUUID()}@example.com`;
    await pedir(tx, m, 'invitar_contador', { sujeto_id: m.sujeto, correo });
    const registrar = (sp: Bd) => sp`insert into auth.users (id, email) values (${randomUUID()}, ${correo})`;
    const deshacer = new Error('deshacer');
    await expect(tx.savepoint(async (sp) => { await registrar(sp as Bd); throw deshacer; })).rejects.toBe(deshacer);
    await reiniciar(tx);
    await expect(tx.savepoint((sp) => registrar(sp as Bd))).rejects.toMatchObject({ constraint_name: 'registro_solo_invitacion' });
    expect((await tx`select destinatario from public.tomar_correos_salientes(50)`).map((c) => c.destinatario)).not.toContain(correo);
  });
});

/** Una compra, su conteo de stock y las fichas de un cliente y un proveedor en un libro, por los comandos de siempre. */
async function fichasYConteo(tx: Bd, libro: string, hacer: (operacion: string, datos: object) => Promise<Record<string, string>>) {
  const cuenta = await cuentasDe(libro, tx);
  await hacer('registrar_asiento', { libro_id: libro, fecha: HOY, tipo: 'manual', motivo: 'Compra inventada',
    renglones: [{ cuenta_id: cuenta('5.1.01'), debe: $(900) }, { cuenta_id: cuenta(CAJA), haber: $(900) }] });
  const cliente = await hacer('crear_tercero', { libro_id: libro, rol: 'cliente', nombre: 'Clienta Inventada' });
  await hacer('desactivar_tercero', { libro_id: libro, tercero_id: cliente.id });
  await hacer('reactivar_tercero', { libro_id: libro, tercero_id: cliente.id });
  await hacer('crear_tercero', { libro_id: libro, rol: 'proveedor', nombre: 'Proveedor Inventado' });
  const mes = `${HOY.slice(0, 7)}-01`;
  const [{ s }] = await consultar(tx, m, (t) => t<{ s: { huella: string } }[]>`select public.consultar_stock_mes(${libro}::uuid, ${mes}::date) as s`);
  await hacer('registrar_conteo_stock', { libro_id: libro, mes, huella: s.huella, conteos: [{ cuenta_compras_id: cuenta('5.1.01'), contado: $(300) }] });
  return { cliente: cliente.id, mes };
}

test('las fichas de clientes y proveedores y los conteos de stock quedan archivados con la empresa, y la nueva arranca sin ninguno (criterios 4, 5 y 6, G1, G2, G4)', async () => {
  const comprobar = async (tx: Bd) => {
    const viejas: [string, object, string][] = [];
    const { cliente, mes } = await fichasYConteo(tx, m.libro, (operacion, datos) => {
      const clave = randomUUID();
      viejas.push([operacion, datos, clave]);
      return pedir(tx, m, operacion, datos, clave);
    });
    const guardado = () => tx`select (select jsonb_agg(to_jsonb(t) order by t.id) from public.terceros t where libro_id = ${m.libro}) as fichas,
      (select jsonb_agg(to_jsonb(k) order by k.id) from public.conteos_stock k where libro_id = ${m.libro}) as conteos`;
    const visibles = async (quien: Persona, libro = m.libro, contexto?: object) => (await consultar(tx, quien, (t) => t`select (select count(*)::int from public.terceros where libro_id = ${libro}) as fichas,
      (select count(*)::int from public.conteos_stock where libro_id = ${libro}) as conteos`, contexto))[0];
    const antes = await guardado();
    for (const quien of [m, m.ana]) expect(await visibles(quien)).toEqual({ fichas: 2, conteos: 1 });
    await reiniciar(tx);

    // No se ve, por ningún canal, y lo guardado queda idéntico.
    const mcp = { actor_tipo: 'ia', canal: 'mcp', credencial_id: m.credencial, agente_id: m.agente };
    for (const [quien, contexto] of [[m, undefined], [m, { ...APP(), canal: 'api' }], [m, mcp], [m.ana, undefined]] as const) {
      expect(await visibles(quien, m.libro, contexto), 'lectura').toEqual({ fichas: 0, conteos: 0 });
    }
    await expect(tx.savepoint((sp) => consultar(sp as Bd, m, (t) => t`select public.consultar_stock_mes(${m.libro}::uuid, ${mes}::date)`))).rejects.toMatchObject({ code: 'P0002' });
    // Ni con un pedido nuevo ni repitiendo la clave vieja.
    const rechazo = (pedido: Promise<unknown>) => pedido.then(() => 'contestó', (error: { code: string }) => error.code);
    for (const [operacion, datos, clave] of viejas) {
      expect(await rechazo(tx.savepoint((sp) => pedir(sp as Bd, m, operacion, datos))), `nuevo ${operacion}`).toMatch(/^(42501|P0002)$/);
      expect(await rechazo(tx.savepoint((sp) => pedir(sp as Bd, m, operacion, datos, clave))), `repetido ${operacion}`).toBe('42501');
    }
    // Ni quien ya había pasado el permiso.
    for (const [cual, escribir] of [
      ['ficha', (sp: Bd) => sp`update public.terceros set contacto = 'Contacto inventado' where id = ${cliente}`],
      ['conteo', (sp: Bd) => sp`update public.conteos_stock set reemplazado_en = now() where libro_id = ${m.libro}`],
      ['conteo nuevo', (sp: Bd) => sp`insert into public.conteos_stock (libro_id, mes, cuenta_compras_id, cuenta_stock_id, inicial, compras, final, registrado_por)
        select libro_id, (mes - interval '1 month')::date, cuenta_compras_id, cuenta_stock_id, 0, 0, 0, registrado_por from public.conteos_stock where libro_id = ${m.libro}`],
    ] as const) expect(await rechazo(tx.savepoint((sp) => escribir(sp as Bd))), `escritura ${cual}`).toBe('FZ409');
    // Los conteos siguen sin poder borrarse ni vaciarse.
    for (const borrar of ['delete from public.conteos_stock', 'truncate public.conteos_stock']) {
      expect(await rechazo(tx.savepoint((sp) => sp.unsafe(borrar))), borrar).not.toBe('contestó');
    }
    expect(await guardado()).toEqual(antes);

    // La nueva arranca vacía y puede usar los mismos nombres y contar.
    const nuevo = await cargarCafe((operacion, datos) => pedir(tx, m, operacion, datos));
    expect(await visibles(m, nuevo.libro)).toEqual({ fichas: 0, conteos: 0 });
    await fichasYConteo(tx, nuevo.libro, (operacion, datos) => pedir(tx, m, operacion, datos));
    expect(await visibles(m, nuevo.libro)).toEqual({ fichas: 2, conteos: 1 });
    expect(await guardado()).toEqual(antes);
  };
  await conPrendido(comprobar);
  // Controles negativos: sin cada protección se nota.
  const COMANDOS = 'public.ejecutar_comando(uuid,text,jsonb)';
  for (const [quitar, falla] of [
    [async (tx: Bd) => {
      const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef('public.libros_visibles_ids()'::regprocedure) as def`;
      await tx.unsafe(def.replaceAll(' and s.archivado_en is null', ''));
    }, /lectura/],
    [(tx: Bd) => tx`drop trigger terceros_rechazar_archivada on public.terceros`, /escritura ficha/],
    [(tx: Bd) => tx`drop trigger conteos_stock_rechazar_archivada on public.conteos_stock`, /escritura conteo/],
    // La clave vieja tiene dos frenos: el del reinicio y el permiso que cada comando vuelve a exigir.
    [async (tx: Bd) => {
      await cambiar(tx, 'finperz_privado.rechazar_repeticion_archivada(jsonb,jsonb)', 'where s.archivado_en is not null', 'where false');
      for (const exigir of ['libro_para_terceros', 'libro_para_conteo']) await cambiar(tx, COMANDOS, `perform finperz_privado.${exigir}((p_datos->>'libro_id')::uuid);`, 'null;');
    }, /repetido/],
  ] as [(tx: Bd) => Promise<unknown>, RegExp][]) await conPrendido(async (tx) => { await quitar(tx); await expect(comprobar(tx)).rejects.toThrow(falla); });
});

const esperado = async (pid: number) => conPostgres((otra) => expect.poll(async () => (await otra`
  select exists (select 1 from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera, { timeout: 8_000 }).toBe(true));

test('con dos conexiones: lo que esperaba no escribe en la empresa archivada y el reinicio ve lo último, sin bloqueos cruzados (G2, G8)', async () => {
  const n = await mundo();
  const prendido = (valor: boolean) => conPostgres((bd) => bd`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = ${valor}`);
  const datos = { sujeto_id: n.sujeto, nombre: 'Café Ejemplo', modo: 'todo' };
  const venta = { libro_id: n.libro, fecha: HOY, tipo: 'manual', motivo: 'Venta simultánea',
    renglones: [{ cuenta_id: n.cuenta(CAJA), debe: '100' }, { cuenta_id: n.cuenta(VENTAS), haber: '100' }] };
  const gasto = { libro_id: n.personal, fecha: HOY, tipo: 'manual', motivo: 'Personal simultáneo',
    renglones: [{ cuenta_id: n.cuentaPersonal('efectivo_personal'), debe: '100' }, { cuenta_id: n.cuentaPersonal('patrimonio_inicial'), haber: '100' }] };
  const enParalelo = (operacion: string, pedido: object) => suelto(n, operacion, pedido).then((r) => ({ r }), (error: { code: string }) => ({ code: error.code }));
  const asientos = async (libro: string) => (await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${libro}`))[0].n;
  await prendido(true);
  try {
    // Primero escribe el negocio y «Mis finanzas» con un retiro; el reinicio espera y también lo da vuelta.
    let reinicio!: ReturnType<typeof enParalelo>;
    const negocioAntes = await asientos(n.libro);
    await conPostgres((bd) => bd.begin(async (tx) => {
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await pedir(tx as Bd, n, 'registrar_operacion_vinculada', retirar(n.libro, n.cuenta(CAJA), n.cuentaPersonal('efectivo_personal'), 1_000));
      reinicio = enParalelo('reiniciar_empresa', { ...datos, nombre: 'Café Ejemplo' });
      await esperado(pid);
      throw new Error('deshacer');
    })).catch((error: Error) => { if (error.message !== 'deshacer') throw error; });
    // Se deshizo: el reinicio terminó con los dos de siempre. Se comprueba el otro orden sobre otra empresa.
    expect(await reinicio).toMatchObject({ r: { asientos_revertidos: 2 } });
    expect(await asientos(n.libro)).toBe(negocioAntes);

    const cambioBar = { sujeto_id: n.bar, nombre: 'Bar Ejemplo', modo: 'todo' };
    const aporteBar = { tipo: 'aporte', negocio_libro_id: n.libroBar, cuenta_negocio_id: n.cuentaBar(CAJA), cuenta_personal_id: n.cuentaPersonal('efectivo_personal'), fecha: HOY, monto_centavos: $(10) };
    await conPostgres((bd) => bd.begin(async (tx) => {
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await pedir(tx as Bd, n, 'registrar_operacion_vinculada', aporteBar);
      reinicio = enParalelo('reiniciar_empresa', cambioBar);
      await esperado(pid);
    }));
    expect(await reinicio).toMatchObject({ r: { asientos_revertidos: 2 } });
  } finally { await prendido(false); }

  // Y al revés: el reinicio va primero.
  const otro = await mundo();
  const suyo = <T extends typeof venta>(pedido: T, libro: string, debe: string, haber: string) => ({ ...pedido, libro_id: libro, renglones: [{ cuenta_id: debe, debe: '100' }, { cuenta_id: haber, haber: '100' }] });
  await prendido(true);
  try {
    let pedidos!: Promise<object[]>;
    await suelto(otro, 'registrar_asiento', suyo(venta, otro.libro, otro.cuenta('5.1.01'), otro.cuenta(CAJA)));
    const [{ huella }] = await conPostgres((bd) => bd<{ huella: string }[]>`select finperz_privado.resumen_stock_mes(${otro.libro}, ${`${HOY.slice(0, 7)}-01`})->>'huella' as huella`);
    const antes = [await asientos(otro.libro), await asientos(otro.personal)];
    const hacer = (operacion: string, pedido: object) => suelto(otro, operacion, pedido).then(() => ({ code: 'ok' }), (error: { code: string }) => ({ code: error.code }));
    await conPostgres((bd) => bd.begin(async (tx) => {
      await pedir(tx as Bd, otro, 'reiniciar_empresa', { ...datos, sujeto_id: otro.sujeto });
      pedidos = Promise.all([
        hacer('registrar_asiento', suyo(venta, otro.libro, otro.cuenta(CAJA), otro.cuenta(VENTAS))),
        hacer('registrar_operacion_vinculada', retirar(otro.libro, otro.cuenta(CAJA), otro.cuentaPersonal('efectivo_personal'), 1_000)),
        hacer('importar_fudo', { libro_id: otro.libro, ...FUDO, huella: 'd'.repeat(64), filas: [{ ...FUDO.filas[0], venta_id: 'V-2' }] }),
        hacer('crear_sucursal', { libro_id: otro.libro, nombre: 'Sucursal Ejemplo' }),
        hacer('crear_tercero', { libro_id: otro.libro, rol: 'cliente', nombre: 'Clienta Simultánea' }),
        hacer('registrar_conteo_stock', { libro_id: otro.libro, mes: `${HOY.slice(0, 7)}-01`, huella, conteos: [{ cuenta_compras_id: otro.cuenta('5.1.01'), contado: '0' }] }),
        hacer('registrar_asiento', suyo(gasto, otro.personal, otro.cuentaPersonal('efectivo_personal'), otro.cuentaPersonal('patrimonio_inicial'))),
      ]);
      await conPostgres((aparte) => expect.poll(async () => (await aparte<{ n: number }[]>`
        select count(*)::int as n from pg_stat_activity a where cardinality(pg_blocking_pids(a.pid)) > 0`)[0].n, { timeout: 8_000 }).toBe(7));
    }));
    const [enNegocio, retiro, importacion, sucursal, ficha, conteo, personal] = await pedidos as { code: string }[];
    // 40P01 sería un bloqueo cruzado.
    for (const [cual, { code }] of Object.entries({ enNegocio, retiro, importacion, sucursal, ficha, conteo })) expect(code, cual).toMatch(/^(FZ409|42501|P0002)$/);
    expect(personal.code).not.toBe('40P01');
    expect(await asientos(otro.libro)).toBe(antes[0]);
    expect(await asientos(otro.personal)).toBe(antes[1] + 2 + (personal.code === 'ok' ? 1 : 0));

    // Ya confirmado de verdad: las lecturas del motor tampoco la muestran.
    expect((await listarSujetos(otro.actor)).map((s) => s.nombre)).not.toContain('Café Ejemplo');
    expect(await listarNegociosPersonalesParaChat(otro.actor, otro.personal)).not.toContain('Inversión en Café Ejemplo');
    expect(JSON.stringify(await consultarCuestionario(otro.actor))).not.toContain(otro.sujeto);
    expect(JSON.stringify(((await consultarMisFinanzas(otro.actor)) as { cuentas: unknown }).cuentas)).not.toContain('Café Ejemplo');
    await expect(ejecutarComando(otro.actor, 'reiniciar_empresa' as Operacion, randomUUID(), { ...datos, sujeto_id: otro.sujeto })).rejects.toMatchObject({ codigo: 'prohibido' });
    // Una credencial creada mientras se reinicia queda sin revocar en los dos órdenes, pero no sirve.
    const crear = async (tx: Bd, sujeto: string) => {
      const hash = randomUUID().replaceAll('-', '').repeat(2);
      await comoAprobador(tx, otro, (t) => t`select * from public.crear_credencial_mcp(${randomUUID()}::uuid, ${sujeto}::uuid, 'Asistente simultáneo', 30, ${hash})`);
      return hash;
    };
    const { id: segundo } = await suelto(otro, 'crear_sujeto', { nombre: 'Segundo Ejemplo', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01' });
    const hashes: string[] = [];
    await conPostgres((bd) => bd.begin(async (tx) => {
      hashes.push(await crear(tx as Bd, otro.bar));
      await suelto(otro, 'reiniciar_empresa', { ...datos, sujeto_id: otro.bar, nombre: 'Bar Ejemplo' });
    }));
    await conPostgres((bd) => bd.begin(async (tx) => {
      await pedir(tx as Bd, otro, 'reiniciar_empresa', { ...datos, sujeto_id: segundo, nombre: 'Segundo Ejemplo' });
      hashes.push(await conPostgres((b) => b.begin((t) => crear(t as Bd, segundo))));
    }));
    const canjes = async (tx: Bd) => (await tx`select h.hash from unnest(${hashes}::text[]) h(hash), public.canjear_credencial_mcp(h.hash)`).length;
    await enTransaccionDePrueba(async (tx) => {
      expect(await tx`select 1 from finperz_privado.credenciales_mcp where hash = any(${hashes}) and revocada_en is null`).toHaveLength(2);
      expect(await canjes(tx)).toBe(0);
      expect(await tx`select distinct public.motivo_credencial_mcp(h) as motivo from unnest(${hashes}::text[]) h`).toEqual([{ motivo: 'revocada' }]);
      await cambiar(tx, 'public.canjear_credencial_mcp(text)', ' and public.sujeto_vigente(c.sujeto_id)', '');
      expect(await canjes(tx)).toBe(2);
    });

    // Un archivo del motor con dueño nuevo: la introducción vuelve a empezar.
    expect(await suelto(otro, 'confirmar_introduccion', INTRO)).toMatchObject({ negocio: { sujeto_id: expect.any(String) } });
  } finally { await prendido(false); }
}, 90_000);
