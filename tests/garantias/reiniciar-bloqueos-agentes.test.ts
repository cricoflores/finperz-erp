// #497 (458-B2a) · Permisos de los agentes y «Empezar de cero» a la vez: un solo orden de bloqueo, con dos conexiones reales. Datos inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import type { PreviaReinicio } from '../../packages/motor/src/index';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor } from './entorno';
import { bloqueadoOTerminado, cambiarFuncion, comoAprobadorSQL, devolverRolesDePrueba } from './mcp-agentes';

type Bd = TransaccionPrueba;
type Paso = (tx: Bd) => Promise<unknown>;
// El agente solo confirma días terminados.
const AYER = new Date(Date.parse(hoyEnArgentina()) - 86_400_000).toISOString().slice(0, 10);
const EMPRESA = {
  nombre: 'Café Ejemplo', forma: 'persona_humana', tipo_negocio: 'gastronomia', fiscal: 'monotributo',
  cobros: { punto_venta: 'fudo', medios: ['efectivo'], delivery: [] }, mp_destino: null, bancos: [], propinas: null,
};
const FUDO = { formato: 'fudo_ventas', nombre_archivo: 'ventas-inventadas.xlsx', huella: 'd'.repeat(64), cancelados: [], filas: [{
  linea: 2, fecha: AYER, concepto: 'Venta inventada', sentido: 'entrada', importe: '100000', propina: '0', medio_pago: 'Efectivo',
  tipo_movimiento: 'venta', venta_id: 'V-1', canal_origen: null, detalle: { hoja: 'Pagos' }, requiere_ia: false }] };
const TAREA = 'confirmar_resumen_ventas_fudo';

async function comando<T = Record<string, string>>(tx: Bd, usuario: string, operacion: string, datos: object, contexto?: object) {
  await comoUsuarioSQL(tx, usuario, contexto ?? { actor_tipo: 'persona', canal: 'app', segundo_factor_en: Math.floor(Date.now() / 1000) } as object);
  const [{ respuesta }] = await tx<{ respuesta: T }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}

/** Una empresa nueva, con una venta de ayer importada, y su agente. Con `permiso`, el agente ya puede confirmar el resumen del día. */
async function mundo(permiso = true) {
  const { id: dueno } = await entrar(`dueno-497-${randomUUID()}@example.com`, true);
  const hacer = <T>(operacion: string, datos: object) => conPostgres((bd) => bd.begin((tx) => comando<T>(tx as Bd, dueno, operacion, datos))) as Promise<T>;
  const { negocio } = await hacer<{ negocio: { sujeto_id: string; libro_id: string } }>('confirmar_introduccion', {
    nombre: 'Titular Ejemplo', personal: { activa: true, bloques: ['efectivo'] }, solo_personal: false, empresa: EMPRESA });
  const { libro_id: libro, sujeto_id: sujeto } = negocio;
  await hacer('guardar_mapa_cobro', { libro_id: libro, destinos: {} });
  await hacer('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await hacer('abrir_libro', { libro_id: libro, fecha_arranque: AYER, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '10000000' }] });
  const [{ caja, rubro }] = await conPostgres((bd) => bd<{ caja: string; rubro: string }[]>`
    select id as caja, padre_id as rubro from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.01'`);
  await hacer('configurar_medio_pago', { libro_id: libro, nombre: 'Efectivo', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: caja });
  await hacer('importar_fudo', { libro_id: libro, ...FUDO });
  const agente = randomUUID(), credencial = randomUUID();
  await conPostgres(async (bd) => {
    await bd`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por) values (${agente}, ${sujeto}, ${dueno}, 'Asistente inventado', ${dueno})`;
    await bd`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${credencial}, ${sujeto}, ${dueno}, 'Asistente inventado', ${randomUUID().replaceAll('-', '').repeat(2)}, now() + interval '30 days', ${agente})`;
  });
  const gestionar = async (tx: Bd, consulta: Paso) => {
    await comoAprobadorSQL(tx, dueno, { actor_tipo: 'persona', canal: 'app' });
    await consulta(tx);
    await devolverRolesDePrueba(tx);
  };
  const otorgar: Paso = (tx) => gestionar(tx, (t) => t`select public.otorgar_permiso_agente(${randomUUID()}, ${agente}, ${libro}, ${TAREA})`);
  if (permiso) await conPostgres((bd) => bd.begin((tx) => otorgar(tx as Bd)));
  const permisos = () => conPostgres((bd) => bd<{ id: string; motivo: string | null }[]>`
    select id, motivo_revocacion as motivo from public.permisos_agente where agente_id = ${agente}`);
  const [vigente] = await permisos();
  return {
    dueno, libro, sujeto, rubro, otorgar, permisos,
    revocar: ((tx) => gestionar(tx, (t) => t`select public.revocar_permiso_agente(${randomUUID()}, ${vigente.id})`)) as Paso,
    confirmar: ((tx) => comando(tx, dueno, TAREA, { libro_id: libro, fecha: AYER },
      { actor_tipo: 'ia', canal: 'mcp', credencial_id: credencial, agente_id: agente })) as Paso,
    /** El interruptor se prende solo dentro de la transacción y se apaga antes de terminarla: nunca queda prendido. */
    reiniciar: (modo: string): Paso => async (tx) => {
      await tx`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = true`;
      await comando(tx, dueno, 'reiniciar_empresa', { sujeto_id: sujeto, nombre: 'Café Ejemplo', modo });
      await tx`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = false`;
    },
    /** Los primeros bloqueos del reinicio, para detenerlo a mitad de camino. */
    empezarReinicio: (async (tx) => {
      await tx`select 1 from public.libros where id = ${libro} for update`;
      await tx`select 1 from public.membresias where sujeto_id = ${sujeto} for update`;
    }) as Paso,
  };
}

const resultado = (pedido: Promise<unknown>) => pedido.then(() => 'listo', (e: { code?: string }) => e.code ?? String(e));
/** `primero` queda abierto hasta que `segundo`, en otra conexión, lo espera o termina; después sigue con `resto` y confirma. */
async function cruce(primero: Paso, segundo: Paso, resto?: Paso) {
  let otro!: Promise<string>, espera!: string;
  const uno = await resultado(conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await primero(tx as Bd);
    const pedido = conPostgres((bd2) => bd2.begin((tx2) => segundo(tx2 as Bd)));
    otro = resultado(pedido);
    espera = await bloqueadoOTerminado(pid, pedido);
    await resto?.(tx as Bd);
  })));
  return { espera, primero: uno, segundo: await otro };
}
const BIEN = { espera: 'bloqueado', primero: 'listo', segundo: 'listo' };

/** Con la función cambiada en la base (y repuesta al final), el cruce tiene que trabarse. */
async function conFuncion(firma: string, cambios: [string, string][], probar: () => Promise<unknown>) {
  const [{ original }] = await conPostgres((bd) => bd<{ original: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as original`);
  try {
    await conPostgres((bd) => bd.begin(async (tx) => { for (const [de, a] of cambios) await cambiarFuncion(tx as Bd, firma, de, a); }));
    await probar();
  } finally {
    await conPostgres((bd) => bd.unsafe(original));
  }
}
const trabado = (r: { primero: string; segundo: string }) => expect([r.primero, r.segundo]).toContain('40P01');

beforeAll(prepararMotor, 60_000);
afterAll(async () => {
  expect(await conPostgres((bd) => bd`select permitir_reinicio_empresa as p from finperz_privado.configuracion_instalacion`)).toEqual([{ p: false }]);
  await liberarMotor();
});

test.each(['movimientos', 'todo'])('otorgar un permiso y empezar de cero («%s») a la vez, en los dos órdenes', async (modo) => {
  const a = await mundo(false);
  expect(await cruce(a.otorgar, a.reiniciar(modo))).toEqual(BIEN);
  // El reinicio vio el permiso recién dado: lo revocó y no lo pasó a la empresa nueva.
  expect(await a.permisos()).toEqual([{ id: expect.any(String), motivo: 'baja_agente' }]);
  expect(await conPostgres((bd) => bd`select 1 from public.permisos_agente p join public.membresias m using (sujeto_id)
    where m.usuario_id = ${a.dueno} and p.revocado_en is null`)).toHaveLength(0);

  const b = await mundo(false);
  expect(await cruce(b.empezarReinicio, b.otorgar, b.reiniciar(modo))).toEqual({ ...BIEN, segundo: '42501' });
  expect(await b.permisos()).toEqual([]);
}, 60_000);

test.each(['movimientos', 'todo'])('revocar un permiso y empezar de cero («%s») a la vez, en los dos órdenes', async (modo) => {
  const a = await mundo();
  expect(await cruce(a.revocar, a.reiniciar(modo))).toEqual(BIEN);
  expect(await a.permisos()).toEqual([{ id: expect.any(String), motivo: 'revocado' }]);

  const b = await mundo();
  expect(await cruce(b.empezarReinicio, b.revocar, b.reiniciar(modo))).toEqual({ ...BIEN, segundo: 'P0002' });
  expect(await b.permisos()).toEqual([{ id: expect.any(String), motivo: 'baja_agente' }]);
}, 60_000);

test('el agente confirma el día mientras le revocan el permiso o se empieza de cero, en los dos órdenes', async () => {
  for (const pedido of ['revocar', 'reiniciar'] as const) {
    const a = await mundo(), b = await mundo();
    const hacer = (m: typeof a) => pedido === 'revocar' ? m.revocar : m.reiniciar('todo');
    expect(await cruce(a.confirmar, hacer(a)), pedido).toEqual(BIEN);
    expect(await cruce(b.empezarReinicio, b.confirmar, hacer(b)), pedido).toEqual({ ...BIEN, segundo: '42501' });
    expect(await conPostgres((bd) => bd`select 1 from public.resumenes_agente where libro_id = ${b.libro}`)).toHaveLength(0);
  }
}, 60_000);

test('controles negativos: con el orden de antes, cada cruce se traba', async () => {
  const reinicioPrimero = async (pedido: 'otorgar' | 'revocar' | 'confirmar') => {
    const m = await mundo(pedido !== 'otorgar');
    return cruce(m.empezarReinicio, m[pedido], m.reiniciar('movimientos'));
  };
  await conFuncion('public.otorgar_permiso_agente(uuid,uuid,uuid,text)', [
    ["public.tiene_permiso(sujeto_id, 'ver') for key share;", "public.tiene_permiso(sujeto_id, 'ver');"],
    ['where id = p_agente and sujeto_id = v_libro.sujeto_id;', 'where id = p_agente and sujeto_id = v_libro.sujeto_id for share;'],
  ], async () => trabado(await reinicioPrimero('otorgar')));
  await conFuncion('public.revocar_permiso_agente(uuid,uuid)', [
    ["public.tiene_permiso(p.sujeto_id, 'ver');", "public.tiene_permiso(p.sujeto_id, 'ver') for update;"],
  ], async () => trabado(await reinicioPrimero('revocar')));
  await conFuncion('finperz_privado.exigir_permiso_resumen_agente(uuid)', [
    ['where id = p_libro for key share;', 'where id = p_libro;'],
  ], async () => trabado(await reinicioPrimero('confirmar')));
}, 60_000);

test('la consulta previa cuenta arqueos, cuentas propias, sucursales y turnos, y agentes', async () => {
  const m = await mundo();
  await enTransaccionDePrueba(async (tx) => {
    const contar = async () => {
      await comoUsuarioSQL(tx, m.dueno, { actor_tipo: 'persona', canal: 'app' });
      const [{ previa }] = await tx<{ previa: PreviaReinicio }[]>`select public.previsualizar_reinicio_empresa(${m.sujeto}::uuid) as previa`;
      await tx`reset role`;
      const { arqueos, cuentas_propias, sucursales_turnos, agentes } = previa.sale_de_la_app;
      return { arqueos, cuentas_propias, sucursales_turnos, agentes };
    };
    expect(await contar()).toEqual({ arqueos: 0, cuentas_propias: 0, sucursales_turnos: 0, agentes: 1 });
    await comando(tx, m.dueno, 'registrar_arqueo_caja', { libro_id: m.libro, fecha: AYER, saldo_contado_centavos: '10000000', motivo: 'Diferencia inventada' });
    await comando(tx, m.dueno, 'crear_cuenta', { cuenta_id: m.rubro, nombre: 'Caja inventada' });
    await comando(tx, m.dueno, 'crear_sucursal', { libro_id: m.libro, nombre: 'Centro' });
    for (const nombre of ['Mañana', 'Tarde']) await comando(tx, m.dueno, 'crear_turno', { libro_id: m.libro, nombre });
    await tx`update public.agentes set baja_en = now(), baja_por = ${m.dueno} where sujeto_id = ${m.sujeto}`;
    expect(await contar()).toEqual({ arqueos: 1, cuentas_propias: 1, sucursales_turnos: 3, agentes: 0 });
  });
});
