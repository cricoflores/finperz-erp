// #439 C1 · Introducción nueva por bloques: base y confirmación atómica.
// Datos inventados. Fechas relativas a hoy en Argentina.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { consultarMisFinanzas, UsuarioAutenticado } from '../../packages/motor/src/index';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { conPostgres } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

const IVA = ['1.1.05.04', '1.1.05.05', '1.1.05.06', '2.1.04.04', '2.1.04.05'];
const FISCAL_RI = { cuit: '20123456786', razon_social: 'Cristina Ejemplo', condicion_iva: 'responsable_inscripto', regimen_iibb: 'simplificado_cordoba' };
const FISCAL_MONO = { cuit: '20123456786', razon_social: 'Cristina Ejemplo', condicion_iva: 'monotributo', categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' };
const EMPRESA = {
  nombre: 'Café Ejemplo', forma: 'persona_humana', tipo_negocio: 'gastronomia', fiscal: 'monotributo',
  cobros: { punto_venta: 'fudo', medios: ['efectivo', 'transferencia'], delivery: [] },
  mp_destino: null, bancos: ['Banco Ejemplo'], propinas: null,
};

beforeAll(prepararMotor);
afterAll(liberarMotor);

type Opciones = { clave?: string; actor_tipo?: string; canal?: string; credencial_id?: string; aal?: string };
type Cuenta = { id: string; codigo: string; nombre: string; activa: boolean; rol: string | null; tipo_cuenta: string | null; padre: string | null };

async function nueva(prefijo: string): Promise<Sesion> {
  return entrar(`${prefijo}-439-${randomUUID()}@example.com`, true);
}
function intro(extra: Record<string, unknown> = {}) {
  const ee = extra.empresa as Record<string, unknown> | null | undefined;
  const empresa = ee === null ? null : { ...EMPRESA, ...(ee ?? {}) };
  const resto = { ...extra };
  delete resto.empresa;
  return { nombre: 'Cristina Ejemplo', personal: { activa: false, bloques: [] }, solo_personal: false, ...resto, empresa };
}
function sumarDias(fecha: string, dias: number) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const lit = (texto: string) => `'${texto.replaceAll("'", "''")}'`;

async function ejecutar(p: Sesion, operacion: string, datos: object, op: Opciones = {}) {
  return conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, p.id, {
      actor_tipo: op.actor_tipo ?? 'persona', canal: op.canal ?? 'app',
      ...(op.credencial_id ? { credencial_id: op.credencial_id } : {}),
    }, op.aal ?? 'aal2');
    const [fila] = await tx<{ respuesta: Record<string, unknown>; repetido: boolean }[]>`
      select respuesta, repetido from public.ejecutar_comando(
        ${op.clave ?? randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
    return fila;
  }));
}
async function cuentasDe(libro: string): Promise<Cuenta[]> {
  return conPostgres((bd) => bd<Cuenta[]>`
    select c.id, c.codigo, c.nombre, c.activa, c.rol, c.tipo_cuenta, p.codigo as padre
    from public.cuentas c left join public.cuentas p on p.id = c.padre_id
    where c.libro_id = ${libro} order by c.codigo`);
}
async function confirmar(p: Sesion, datos: object, op: Opciones = {}) {
  const r = await ejecutar(p, 'confirmar_introduccion', datos, op);
  expect(r.repetido).toBe(false);
  return r.respuesta as {
    modo: string; personal: { sujeto_id: string; libro_id: string } | null;
    negocio: { sujeto_id: string; libro_id: string; contribuyente_id: string; mp_destino: string | null } | null;
    avisos: string[]; pendientes: { codigo: string; texto: string }[];
  };
}
async function credencialMcp(sujeto: string, persona: string) {
  const agente = randomUUID();
  const credencial = randomUUID();
  await conPostgres(async (bd) => {
    await bd`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por)
      values (${agente}, ${sujeto}, ${persona}, 'Asistente inventado MCP', ${persona})`;
    await bd`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, creada_en, vence_en, agente_id)
      values (${credencial}, ${sujeto}, ${persona}, 'Asistente inventado MCP', ${randomUUID().replaceAll('-', '').repeat(2)},
        now() - interval '1 day', now() + interval '1 day', ${agente})`;
  });
  return { credencial_id: credencial, agente_id: agente };
}

test('A1 · confirmación atómica, doble confirmación y cuestionario cerrado', async () => {
  const p = await nueva('a1');
  const r = await confirmar(p, intro());
  expect(r.modo).toBe('negocio');
  expect(r.negocio).not.toBeNull();
  await expect(ejecutar(p, 'confirmar_introduccion', intro())).rejects.toMatchObject({ code: 'FZ409' });
  await expect(ejecutar(p, 'responder_vos', { nombre: 'Otra', profesionales: [] })).rejects.toMatchObject({ code: 'FZ409' });

  const pFalla = await nueva('a1-falla');
  await enTransaccionDePrueba(async (tx) => {
    await tx.unsafe(`create or replace function finperz_privado.cargar_plan_negocio_por_bloques(p_libro uuid, p_bloques jsonb)
      returns void language plpgsql as $$ begin raise exception 'falla intermedia inventada'; end; $$`);
    await comoUsuarioSQL(tx, pFalla.id, { actor_tipo: 'persona', canal: 'app' });
    await tx.unsafe(`do $x$ begin perform public.ejecutar_comando(${lit(randomUUID())}::uuid, 'confirmar_introduccion', ${lit(JSON.stringify(intro()))}::jsonb); exception when others then null; end $x$`);
    await tx`reset role`;
    const [foto] = await tx<{ sujetos: number; libros: number; cuentas: number; confirmado: number }[]>`
      select (select count(*)::int from public.sujetos s where s.titular_id = ${pFalla.id}) as sujetos,
        (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${pFalla.id}) as libros,
        (select count(*)::int from public.cuentas c join public.libros l on l.id = c.libro_id join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${pFalla.id}) as cuentas,
        (select count(*)::int from public.cuestionarios where usuario_id = ${pFalla.id} and introduccion_confirmada_en is not null) as confirmado`;
    expect(foto).toEqual({ sujetos: 0, libros: 0, cuentas: 0, confirmado: 0 });
  });

  const pCruce = await nueva('a1-cruce');
  const resultados = await Promise.allSettled([
    ejecutar(pCruce, 'confirmar_introduccion', intro(), { clave: randomUUID() }),
    ejecutar(pCruce, 'confirmar_introduccion', intro(), { clave: randomUUID() }),
  ]);
  expect(resultados.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  const rechazo = resultados.find((x): x is PromiseRejectedResult => x.status === 'rejected');
  expect(rechazo?.reason).toMatchObject({ code: 'FZ409' });
  const [conteo] = await conPostgres((bd) => bd<{ sujetos: number; libros: number }[]>`
    select (select count(*)::int from public.sujetos s where s.titular_id = ${pCruce.id}) as sujetos,
      (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${pCruce.id}) as libros`);
  expect(conteo).toEqual({ sujetos: 1, libros: 1 });
});

test('A2 · reintento idempotente revalida acceso, solo persona app/API y permisos revocados', async () => {
  const p = await nueva('a2');
  const clave = randomUUID();
  const datos = intro();
  const primero = await confirmar(p, datos, { clave });
  const segundo = await ejecutar(p, 'confirmar_introduccion', datos, { clave });
  expect(segundo).toEqual({ respuesta: primero, repetido: true });
  const [conteo] = await conPostgres((bd) => bd<{ sujetos: number }[]>`
    select count(*)::int as sujetos from public.sujetos where titular_id = ${p.id}`);
  expect(conteo.sujetos).toBe(1);

  const negocio = primero.negocio!;
  await conPostgres((bd) => bd`delete from public.membresias where sujeto_id = ${negocio.sujeto_id} and usuario_id = ${p.id}`);
  await expect(ejecutar(p, 'confirmar_introduccion', datos, { clave })).rejects.toMatchObject({ code: '42501' });

  const p2 = await nueva('a2-permisos');
  await expect(ejecutar(p2, 'guardar_introduccion', intro(), { actor_tipo: 'ia', canal: 'mcp' })).rejects.toMatchObject({ code: '42501' });
  await expect(ejecutar(p2, 'guardar_introduccion', intro(), { credencial_id: randomUUID() })).rejects.toMatchObject({ code: '42501' });
  const pNegocio = await nueva('negocio-existente');
  await ejecutar(pNegocio, 'responder_vos', { nombre: 'Cristina Ejemplo', profesionales: [] });
  await ejecutar(pNegocio, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  await ejecutar(pNegocio, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await expect(ejecutar(pNegocio, 'guardar_introduccion', intro())).rejects.toMatchObject({ code: 'FZ409' });
  await expect(confirmar(pNegocio, intro())).rejects.toMatchObject({ code: 'FZ409' });
  const permisos = await conPostgres((bd) => bd<{ nombre: string; publico: boolean; roles: boolean }[]>`
    select p.proname as nombre,
      exists(select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as publico,
      exists(select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        join pg_roles r on r.oid = a.grantee where r.rolname in ('anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp')) as roles
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'finperz_privado' and p.proname in ('validar_introduccion', 'cargar_plan_negocio_por_bloques',
      'cargar_plan_personal_por_bloques', 'guardar_introduccion', 'confirmar_introduccion')`);
  expect(permisos).toHaveLength(5);
  expect(permisos.every((x) => !x.publico && !x.roles)).toBe(true);
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, p2.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(tx`select finperz_privado.guardar_introduccion('{}'::jsonb)`).rejects.toMatchObject({ code: '42501' });
  });
});

test('A3 · RI/Exento sin CUIT, Monotributo previsto y completar con desde anterior', async () => {
  const hoy = hoyEnArgentina();
  const pRi = await nueva('a3-ri');
  const ri = await confirmar(pRi, intro({ empresa: { ...EMPRESA, fiscal: 'responsable_inscripto', cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  const negocioRi = ri.negocio!;
  const [cRi] = await conPostgres((bd) => bd<{ situacion_fiscal: string; cuit: string | null; condicion_prevista: string | null; semaforo_monotributo: boolean }[]>`
    select situacion_fiscal, cuit, condicion_prevista, semaforo_monotributo from public.contribuyentes where id = ${negocioRi.contribuyente_id}`);
  expect(cRi).toEqual({ situacion_fiscal: 'declarada', cuit: null, condicion_prevista: null, semaforo_monotributo: false });
  const condiciones = await conPostgres((bd) => bd<{ condicion: string; categoria: string | null; desde: string; hasta: string | null }[]>`
    select condicion, categoria, desde::text, hasta::text from public.condiciones_fiscales where contribuyente_id = ${negocioRi.contribuyente_id}`);
  expect(condiciones).toEqual([{ condicion: 'responsable_inscripto', categoria: null, desde: hoy, hasta: null }]);
  const [criterio] = await conPostgres((bd) => bd<{ c: string }[]>`
    select finperz_privado.criterio_de_valuacion(${negocioRi.sujeto_id}::uuid, ${hoy}::date) as c`);
  expect(criterio.c).toBe('ultimo_costo_sin_iva');
  const ayer = sumarDias(hoy, -3);
  await ejecutar(pRi, 'completar_datos_fiscales', { sujeto_id: negocioRi.sujeto_id, fiscal: { ...FISCAL_RI, desde: ayer } });
  const despues = await conPostgres((bd) => bd<{ condicion: string; desde: string }[]>`
    select condicion, desde::text from public.condiciones_fiscales where contribuyente_id = ${negocioRi.contribuyente_id} order by desde`);
  expect(despues).toEqual([{ condicion: 'responsable_inscripto', desde: ayer }]);

  const pExento = await nueva('a3-exento');
  const exento = await confirmar(pExento, intro({ empresa: { ...EMPRESA, fiscal: 'exento', cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  const [cExento] = await conPostgres((bd) => bd<{ situacion_fiscal: string; cuit: string | null }[]>`
    select situacion_fiscal, cuit from public.contribuyentes where id = ${exento.negocio!.contribuyente_id}`);
  expect(cExento).toEqual({ situacion_fiscal: 'declarada', cuit: null });
  const condExento = await conPostgres((bd) => bd<{ condicion: string; categoria: string | null; desde: string }[]>`
    select condicion, categoria, desde::text from public.condiciones_fiscales where contribuyente_id = ${exento.negocio!.contribuyente_id}`);
  expect(condExento).toEqual([{ condicion: 'exento', categoria: null, desde: hoy }]);

  const pMono = await nueva('a3-mono');
  const mono = await confirmar(pMono, intro({ empresa: { ...EMPRESA, fiscal: 'monotributo', cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  const [cMono] = await conPostgres((bd) => bd<{ situacion_fiscal: string; condicion_prevista: string | null; semaforo_monotributo: boolean }[]>`
    select situacion_fiscal, condicion_prevista, semaforo_monotributo from public.contribuyentes where id = ${mono.negocio!.contribuyente_id}`);
  expect(cMono).toEqual({ situacion_fiscal: 'despues', condicion_prevista: 'monotributo', semaforo_monotributo: false });
  const sinCond = await conPostgres((bd) => bd`select 1 from public.condiciones_fiscales where contribuyente_id = ${mono.negocio!.contribuyente_id}`);
  expect(sinCond).toHaveLength(0);
  await ejecutar(pMono, 'completar_datos_fiscales', { sujeto_id: mono.negocio!.sujeto_id, fiscal: { ...FISCAL_MONO, desde: hoy } });
  const [limpio] = await conPostgres((bd) => bd<{ situacion_fiscal: string; condicion_prevista: string | null; semaforo_monotributo: boolean }[]>`
    select situacion_fiscal, condicion_prevista, semaforo_monotributo from public.contribuyentes where id = ${mono.negocio!.contribuyente_id}`);
  expect(limpio).toEqual({ situacion_fiscal: 'declarada', condicion_prevista: null, semaforo_monotributo: true });

  const pSoc = await nueva('a3-soc');
  await expect(confirmar(pSoc, intro({ empresa: { ...EMPRESA, forma: 'srl', fiscal: 'monotributo' } }))).rejects.toMatchObject({ code: 'FZ400' });

  for (const fiscal of ['no_inscripto', 'despues'] as const) {
    const p = await nueva(`a3-${fiscal}`);
    const r = await confirmar(p, intro({ empresa: { ...EMPRESA, fiscal, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
    const [c] = await conPostgres((bd) => bd<{ situacion_fiscal: string; cuit: string | null; condicion_prevista: string | null; semaforo_monotributo: boolean }[]>`
      select situacion_fiscal, cuit, condicion_prevista, semaforo_monotributo from public.contribuyentes where id = ${r.negocio!.contribuyente_id}`);
    expect(c).toEqual({ situacion_fiscal: fiscal, cuit: null, condicion_prevista: null, semaforo_monotributo: false });
    const cond = await conPostgres((bd) => bd`select 1 from public.condiciones_fiscales where contribuyente_id = ${r.negocio!.contribuyente_id}`);
    expect(cond).toHaveLength(0);
    const cs = Object.fromEntries((await cuentasDe(r.negocio!.libro_id)).map((x) => [x.codigo, x]));
    for (const codigo of IVA) expect(cs[codigo].activa, `${fiscal} ${codigo}`).toBe(false);
  }
});

test('B1/B2/B4 · plan por bloques: solo transferencia, solo Rappi, cuatro rubros y avisos', async () => {
  const p1 = await nueva('b1');
  const r1 = await confirmar(p1, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: ['transferencia'], delivery: [] }, bancos: [] } }));
  const c1 = await cuentasDe(r1.negocio!.libro_id);
  const por1 = Object.fromEntries(c1.map((c) => [c.codigo, c]));
  expect(por1['1.1.01.01'].activa).toBe(true);
  expect(por1['4.1.01'].activa).toBe(true);
  expect(por1['4.1.02'].activa).toBe(true);
  expect(por1['2.1.06.01'].activa).toBe(true);
  for (const codigo of IVA) expect(por1[codigo].activa, codigo).toBe(false);
  expect(c1.filter((c) => c.tipo_cuenta === 'pasarela_cobro' || c.tipo_cuenta === 'plataforma_delivery' || c.tipo_cuenta === 'billetera_mp')).toHaveLength(0);
  expect(c1.filter((c) => c.padre === '1.1.01.06')).toHaveLength(0);

  const p2 = await nueva('b2');
  const r2 = await confirmar(p2, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: ['rappi'] }, bancos: [] } }));
  const c2 = await cuentasDe(r2.negocio!.libro_id);
  expect(c2.filter((c) => c.padre === '1.1.01.06').map((c) => [c.codigo, c.activa])).toEqual([['1.1.01.06.06', true]]);
  expect(c2.some((c) => c.tipo_cuenta === 'billetera_mp')).toBe(false);

  const planos: { codigos: string; activas: string; avisos: string[] }[] = [];
  for (const tipo of ['gastronomia', 'comercio', 'servicios', 'otro']) {
    const p = await nueva(`b4-${tipo}`);
    const r = await confirmar(p, intro({ empresa: { ...EMPRESA, tipo_negocio: tipo, cobros: { punto_venta: null, medios: ['efectivo'], delivery: [] }, bancos: [] } }));
    const cs = await cuentasDe(r.negocio!.libro_id);
    planos.push({ codigos: cs.map((c) => c.codigo).join(','), activas: cs.filter((c) => c.activa).map((c) => c.codigo).join(','), avisos: r.avisos });
  }
  expect(new Set(planos.map((x) => x.codigos)).size).toBe(1);
  expect(new Set(planos.map((x) => x.activas)).size).toBe(1);
  expect(planos[0].avisos).not.toContain('Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.');
  for (const plan of planos.slice(1)) expect(plan.avisos).toContain('Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.');
});

test('B3 · cobros salteados: el libro abre y admite una venta en efectivo sin reactivar cuentas', async () => {
  const p = await nueva('b3');
  const r = await confirmar(p, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  const libro = r.negocio!.libro_id;
  const cs = Object.fromEntries((await cuentasDe(libro)).map((c) => [c.codigo, c]));
  expect(cs['1.1.01.01'].activa).toBe(true);
  expect(cs['4.1.01'].activa).toBe(true);
  await ejecutar(p, 'guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await ejecutar(p, 'abrir_libro', { libro_id: libro, fecha_arranque: hoyEnArgentina(), inicializar_pendientes: true,
    saldos: [{ fila: 'caja', centavos: '1000' }] });
  const asiento = await ejecutar(p, 'registrar_asiento', {
    libro_id: libro, fecha: hoyEnArgentina(), tipo: 'manual', motivo: 'Venta inventada en efectivo',
    renglones: [{ cuenta_id: cs['1.1.01.01'].id, debe: '1000' }, { cuenta_id: cs['4.1.01'].id, haber: '1000' }],
  });
  expect(asiento.respuesta.id).toBeTruthy();
});

test('A3/plan societario · persona humana, SRL y «otra»', async () => {
  const hoy = hoyEnArgentina();
  const pHumana = await nueva('plan-humana');
  const rHumana = await confirmar(pHumana, intro());
  const personas = await conPostgres((bd) => bd<{ sujeto: string }[]>`
    select id as sujeto from public.sujetos where id = ${rHumana.negocio!.sujeto_id}`);
  expect(personas).toHaveLength(1);
  const cuentasHumana = await conPostgres((bd) => bd<{ codigo: string; activa: boolean; imputable: boolean; rol: string | null; beneficiario_retiro_id: string | null }[]>`
    select codigo, activa, imputable, rol, beneficiario_retiro_id from public.cuentas
    where libro_id = ${rHumana.negocio!.libro_id} and codigo in ('3.1.02', '3.1.02.01') order by codigo`);
  expect(cuentasHumana).toHaveLength(2);
  expect(cuentasHumana[0]).toMatchObject({ codigo: '3.1.02', activa: true });
  expect(cuentasHumana[1]).toMatchObject({ codigo: '3.1.02.01', activa: true, imputable: true, rol: 'retiros_titular' });
  expect(cuentasHumana[1].beneficiario_retiro_id).toBeTruthy();
  const titulares = await conPostgres((bd) => bd<{ orden: number; nombre: string }[]>`
    select orden, nombre from public.beneficiarios_retiros where sujeto_id = ${rHumana.negocio!.sujeto_id} order by orden`);
  expect(titulares).toEqual([{ orden: 0, nombre: 'Cristina Ejemplo' }]);

  const pSrl = await nueva('plan-srl');
  const srl = await confirmar(pSrl, intro({ empresa: { ...EMPRESA, nombre: 'Estudio Ejemplo', forma: 'srl',
    fiscal: 'responsable_inscripto', cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  const [cSrl] = await conPostgres((bd) => bd<{ tipo: string; forma: string | null; cuit: string | null; cierre_ejercicio: string | null }[]>`
    select tipo, forma, cuit, cierre_ejercicio from public.contribuyentes where id = ${srl.negocio!.contribuyente_id}`);
  expect(cSrl).toEqual({ tipo: 'persona_juridica', forma: null, cuit: null, cierre_ejercicio: null });
  const [qSrl] = await conPostgres((bd) => bd<{ forma: string }[]>`
    select introduccion->'empresa'->>'forma' as forma from public.cuestionarios where usuario_id = ${pSrl.id}`);
  expect(qSrl.forma).toBe('srl');
  const [sociosSrl] = await conPostgres((bd) => bd<{ socios: number; titulares: number }[]>`
    select (select count(*)::int from public.socios where contribuyente_id = ${srl.negocio!.contribuyente_id}) as socios,
      (select count(*)::int from public.beneficiarios_retiros where sujeto_id = ${srl.negocio!.sujeto_id}) as titulares`);
  expect(sociosSrl).toEqual({ socios: 0, titulares: 0 });
  const csSrl = await cuentasDe(srl.negocio!.libro_id);
  expect(csSrl.some((c) => c.codigo === '3.1.02' || c.codigo === '3.1.02.01')).toBe(false);
  await ejecutar(pSrl, 'completar_datos_fiscales', { sujeto_id: srl.negocio!.sujeto_id, fiscal: {
    cuit: '30712345671', razon_social: 'Estudio Ejemplo', condicion_iva: 'responsable_inscripto',
    regimen_iibb: 'simplificado_cordoba', cierre_ejercicio: '06-30', desde: hoy,
  } });
  const [cSrlDespues] = await conPostgres((bd) => bd<{ tipo: string; forma: string | null; cuit: string | null; cierre_ejercicio: string | null }[]>`
    select tipo, forma, cuit, cierre_ejercicio from public.contribuyentes where id = ${srl.negocio!.contribuyente_id}`);
  expect(cSrlDespues).toEqual({ tipo: 'persona_juridica', forma: null, cuit: '30712345671', cierre_ejercicio: '06-30' });

  const pOtra = await nueva('plan-otra');
  const otra = await confirmar(pOtra, intro({ empresa: { ...EMPRESA, nombre: 'Taller Ejemplo', forma: 'otra', fiscal: 'exento',
    cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  const [cOtra] = await conPostgres((bd) => bd<{ tipo: string; forma: string | null }[]>`
    select tipo, forma from public.contribuyentes where id = ${otra.negocio!.contribuyente_id}`);
  expect(cOtra).toEqual({ tipo: 'persona_juridica', forma: 'otra' });
  const csOtra = await cuentasDe(otra.negocio!.libro_id);
  expect(csOtra.some((c) => c.codigo === '3.1.02' || c.codigo === '3.1.02.01')).toBe(false);
});

test('B5 · banco Mercado Pago rechazado con billetera y estructura con bancos recortados', async () => {
  const p = await nueva('b5');
  for (const datos of [
    intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: ['mercado_pago_qr'], delivery: [] }, mp_destino: 'billetera', bancos: ['  mercado pago  '] } }),
    intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: ['MERCADO PAGO'], propinas: { recibe: true, medios: ['mercado_pago'], efectivo: false, en_caja: null } } }),
  ]) {
    await expect(confirmar(p, datos)).rejects.toMatchObject({ code: 'FZ400' });
  }
  const [vacio] = await conPostgres((bd) => bd<{ sujetos: number }[]>`
    select count(*)::int as sujetos from public.sujetos where titular_id = ${p.id}`);
  expect(vacio.sujetos).toBe(0);

  const r = await confirmar(p, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: ['  Banco Ejemplo  '] } }));
  const cs = await cuentasDe(r.negocio!.libro_id);
  expect(cs.find((c) => c.padre === '1.1.01.03')).toMatchObject({ nombre: 'Banco Ejemplo', tipo_cuenta: 'bancos' });
  const [e] = await conPostgres((bd) => bd<{ bancos: string[] }[]>`
    select estructura->'bancos' as bancos from public.estructuras_negocio where sujeto_id = ${r.negocio!.sujeto_id}`);
  expect(e.bancos).toEqual(['Banco Ejemplo']);
});

test('A1/flujo viejo · tras «no llevo negocio» se confirma y reutiliza el libro personal', async () => {
  const p = await nueva('flujo-viejo');
  await ejecutar(p, 'responder_vos', { nombre: 'Cristina Ejemplo', profesionales: [] });
  await ejecutar(p, 'responder_finanzas', { lleva_finanzas_personales: true, cuentas_personales: [], uso_mixto: [] });
  await ejecutar(p, 'responder_negocio', { lleva_negocio: false });
  const [antes] = await conPostgres((bd) => bd<{ personal: string; libros: number }[]>`
    select (select s.id from public.sujetos s where s.clase = 'personal' and s.titular_id = ${p.id}) as personal,
      (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${p.id}) as libros`);
  expect(antes.libros).toBe(1);
  const borrador = await ejecutar(p, 'guardar_introduccion', { nombre: 'Cristina Ejemplo', personal: { activa: true, bloques: ['bancos'] }, solo_personal: false });
  expect(borrador.repetido).toBe(false);
  const r = await confirmar(p, intro({ personal: { activa: true, bloques: ['bancos'] } }));
  expect(r.personal!.sujeto_id).toBe(antes.personal);
  const [despues] = await conPostgres((bd) => bd<{ libros: number; personales: number }[]>`
    select (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${p.id}) as libros,
      (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${p.id} and l.plan = 'personal') as personales`);
  expect(despues).toEqual({ libros: 2, personales: 1 });
  const cs = Object.fromEntries((await cuentasDe(r.personal!.libro_id)).map((c) => [c.rol, c]));
  expect(cs['bancos_billeteras_personal'].activa).toBe(true);
  expect(cs['efectivo_personal'].activa).toBe(false);
});

test('A2/reutilización · sin membresía personal da 42501 y no confirma ni crea negocio', async () => {
  const p = await nueva('personal-sin-membresia');
  await ejecutar(p, 'responder_vos', { nombre: 'Cristina Ejemplo', profesionales: [] });
  await ejecutar(p, 'responder_finanzas', { lleva_finanzas_personales: true, cuentas_personales: [], uso_mixto: [] });
  await ejecutar(p, 'responder_negocio', { lleva_negocio: false });
  await ejecutar(p, 'inicializar_mis_finanzas', {});
  const [personal] = await conPostgres((bd) => bd<{ sujeto: string; libro: string; cuentas: number }[]>`
    select s.id as sujeto, l.id as libro,
      (select count(*)::int from public.cuentas c where c.libro_id = l.id) as cuentas
    from public.sujetos s join public.libros l on l.sujeto_id = s.id
    where s.clase = 'personal' and s.titular_id = ${p.id} and l.plan = 'personal'`);
  expect(personal.cuentas).toBeGreaterThan(0);
  await conPostgres((bd) => bd`delete from public.membresias where sujeto_id = ${personal.sujeto} and usuario_id = ${p.id}`);
  await expect(confirmar(p, intro({ personal: { activa: true, bloques: ['bancos'] } }))).rejects.toMatchObject({ code: '42501' });
  const [foto] = await conPostgres((bd) => bd<{ confirmada: boolean; sujetos: number; libros: number }[]>`
    select coalesce((select introduccion_confirmada_en is not null from public.cuestionarios where usuario_id = ${p.id}), false) as confirmada,
      (select count(*)::int from public.sujetos where titular_id = ${p.id}) as sujetos,
      (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${p.id}) as libros`);
  expect(foto).toEqual({ confirmada: false, sujetos: 1, libros: 1 });
});

test('A2/mixto · reintento tras quitar solo la membresía personal rechaza', async () => {
  const p = await nueva('reintento-mixto');
  const clave = randomUUID();
  const datos = intro({ personal: { activa: true, bloques: ['bancos'] } });
  const primero = await ejecutar(p, 'confirmar_introduccion', datos, { clave });
  expect(primero.repetido).toBe(false);
  const personal = (primero.respuesta.personal as { sujeto_id: string });
  await conPostgres((bd) => bd`delete from public.membresias where sujeto_id = ${personal.sujeto_id} and usuario_id = ${p.id}`);
  await expect(ejecutar(p, 'confirmar_introduccion', datos, { clave })).rejects.toMatchObject({ code: '42501' });
});

test('A2/RLS · cuestionarios no se leen con credencial MCP ni agente', async () => {
  const p = await nueva('rls-cuestionario');
  const r = await confirmar(p, intro({ personal: { activa: true, bloques: ['bancos'] } }));
  const cred = await credencialMcp(r.negocio!.sujeto_id, p.id);
  const leer = async (contexto: Record<string, unknown>) => conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, p.id, contexto);
    return tx<{ introduccion: unknown; finanzas: unknown }[]>`select introduccion, finanzas from public.cuestionarios`;
  }));
  expect(await leer({ actor_tipo: 'persona', canal: 'app' })).toHaveLength(1);
  expect(await leer({ actor_tipo: 'ia', canal: 'mcp', credencial_id: cred.credencial_id, agente_id: cred.agente_id })).toEqual([]);
  expect(await leer({ actor_tipo: 'persona', canal: 'api', agente_id: cred.agente_id })).toEqual([]);
});

test('A1/auditoría · cada sujeto guarda solo su parte', async () => {
  const p = await nueva('auditoria');
  const r = await confirmar(p, intro({ personal: { activa: true, bloques: ['bancos'] } }));
  const negocio = r.negocio!;
  const personal = r.personal!;
  const filas = await conPostgres((bd) => bd<{ sujeto_id: string; detalle: Record<string, unknown> }[]>`
    select sujeto_id, detalle from public.auditoria
    where accion = 'confirmar_introduccion' and sujeto_id in (${negocio.sujeto_id}, ${personal.sujeto_id})`);
  expect(filas).toHaveLength(2);
  const detalleNegocio = filas.find((x) => x.sujeto_id === negocio.sujeto_id)!.detalle;
  const detallePersonal = filas.find((x) => x.sujeto_id === personal.sujeto_id)!.detalle;
  expect(detalleNegocio).not.toHaveProperty('personal');
  expect(JSON.stringify(detalleNegocio)).not.toContain(personal.sujeto_id);
  expect(JSON.stringify(detalleNegocio)).not.toContain(personal.libro_id);
  expect(detallePersonal).not.toHaveProperty('negocio');
  expect(JSON.stringify(detallePersonal)).not.toContain(negocio.sujeto_id);
  expect(JSON.stringify(detallePersonal)).not.toContain(negocio.libro_id);
  const cred = await credencialMcp(negocio.sujeto_id, p.id);
  const visibles = await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, p.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: cred.credencial_id, agente_id: cred.agente_id });
    return tx<{ detalle: Record<string, unknown> }[]>`
      select detalle from public.auditoria where accion = 'confirmar_introduccion' and sujeto_id = ${negocio.sujeto_id}`;
  }));
  expect(visibles).toHaveLength(1);
  expect(visibles[0].detalle).not.toHaveProperty('personal');
});

test('S1 · Otro guarda stock inicial en 0 y abre el libro', async () => {
  const p = await nueva('s1');
  const r = await confirmar(p, intro({ empresa: { ...EMPRESA, tipo_negocio: 'otro', cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  const libro = r.negocio!.libro_id;
  expect(r.avisos).toContain('Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.');
  const stock = await ejecutar(p, 'guardar_stock_inicial', { libro_id: libro, modo: 'total', total_centavos: '0' });
  expect(stock.respuesta).toMatchObject({ modo: 'total', total_centavos: '0', criterio_valuacion: 'ultimo_costo_con_iva' });
  await ejecutar(p, 'guardar_mapa_cobro', { libro_id: libro, destinos: {} });
  await ejecutar(p, 'abrir_libro', { libro_id: libro, fecha_arranque: hoyEnArgentina(),
    saldos: [{ fila: 'caja', centavos: '1000' }] });
  const [abierto] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${libro} and tipo = 'apertura'`);
  expect(abierto.n).toBe(1);
});

test('P1/P2/P3/P5 y P4 · propinas: estados, detalle, cuenta siempre activa y billetera MP', async () => {
  const p1 = await nueva('p1');
  const r1 = await confirmar(p1, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [], propinas: { recibe: true, medios: ['tarjeta'], efectivo: false, en_caja: null } } }));
  const [l1] = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_origen: string; propinas_por: string; propinas_en: string; propinas_detalle: unknown }[]>`
    select propinas_estado, propinas_origen, propinas_por, propinas_en::text, propinas_detalle from public.libros where id = ${r1.negocio!.libro_id}`);
  expect(l1.propinas_estado).toBe('activadas');
  expect(l1.propinas_origen).toBe('dueno');
  expect(l1.propinas_por).toBe(p1.id);
  expect(l1.propinas_en).toBeTruthy();
  expect(l1.propinas_detalle).toEqual({ medios: ['tarjeta'], efectivo: false, en_caja: null });
  expect((await cuentasDe(r1.negocio!.libro_id)).some((c) => c.tipo_cuenta === 'billetera_mp')).toBe(false);
  expect((await cuentasDe(r1.negocio!.libro_id)).find((c) => c.codigo === '2.1.06.01')!.activa).toBe(true);
  const baja = await ejecutar(p1, 'configurar_propinas', { libro_id: r1.negocio!.libro_id, activar: false });
  expect(baja.respuesta.activadas).toBe(false);
  const [l1Baja] = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_detalle: unknown }[]>`
    select propinas_estado, propinas_detalle from public.libros where id = ${r1.negocio!.libro_id}`);
  expect(l1Baja).toEqual({ propinas_estado: 'desactivadas', propinas_detalle: null });

  const p2 = await nueva('p2');
  const r2 = await confirmar(p2, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [], propinas: { recibe: true } } }));
  const [l2] = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_detalle: unknown }[]>`
    select propinas_estado, propinas_detalle from public.libros where id = ${r2.negocio!.libro_id}`);
  expect(l2.propinas_estado).toBe('activadas');
  expect(l2.propinas_detalle).toEqual({ medios: [], efectivo: null, en_caja: null });
  expect(r2.pendientes).toContainEqual({ codigo: 'propinas', texto: 'Faltan detalles de propinas' });

  const p3 = await nueva('p3');
  const r3 = await confirmar(p3, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [], propinas: { recibe: false } } }));
  const [l3] = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_origen: string; propinas_detalle: unknown }[]>`
    select propinas_estado, propinas_origen, propinas_detalle from public.libros where id = ${r3.negocio!.libro_id}`);
  expect(l3).toMatchObject({ propinas_estado: 'desactivadas', propinas_origen: 'dueno', propinas_detalle: null });
  const activadas = await ejecutar(p3, 'configurar_propinas', { libro_id: r3.negocio!.libro_id, activar: true });
  expect(activadas.respuesta.activadas).toBe(true);
  const c3 = Object.fromEntries((await cuentasDe(r3.negocio!.libro_id)).map((c) => [c.codigo, c]));
  expect(c3['2.1.06.01'].activa).toBe(true);
  const asiento = await ejecutar(p3, 'registrar_asiento', { libro_id: r3.negocio!.libro_id, fecha: hoyEnArgentina(),
    tipo: 'manual', motivo: 'Propina inventada',
    renglones: [{ cuenta_id: c3['1.1.01.01'].id, debe: '100' }, { cuenta_id: c3['2.1.06.01'].id, haber: '100' }] });
  expect(asiento.respuesta.id).toBeTruthy();

  const p5 = await nueva('p5');
  const r5 = await confirmar(p5, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [], propinas: { recibe: true, medios: [], efectivo: true, en_caja: true } } }));
  expect((await cuentasDe(r5.negocio!.libro_id)).some((c) => c.tipo_cuenta === 'billetera_mp')).toBe(false);
  const [asientos5] = await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${r5.negocio!.libro_id}`);
  expect(asientos5.n).toBe(0);

  const p4 = await nueva('p4');
  const r4 = await confirmar(p4, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: ['mercado_pago_qr'], delivery: [] }, mp_destino: 'banco', bancos: [], propinas: { recibe: true, medios: ['mercado_pago'], efectivo: false, en_caja: null } } }));
  const c4 = await cuentasDe(r4.negocio!.libro_id);
  const wallet4 = c4.find((c) => c.tipo_cuenta === 'billetera_mp');
  expect(wallet4).toMatchObject({ nombre: 'Mercado Pago', padre: '1.1.01.03', activa: true });
  const [bm4] = await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.billeteras_mp where libro_id = ${r4.negocio!.libro_id}`);
  expect(bm4.n).toBe(0);

  const pNull = await nueva('p-null');
  const rNull = await confirmar(pNull, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [], propinas: null } }));
  const [lNull] = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_origen: string | null; propinas_por: string | null; propinas_en: string | null; propinas_detalle: unknown }[]>`
    select propinas_estado, propinas_origen, propinas_por, propinas_en::text, propinas_detalle
    from public.libros where id = ${rNull.negocio!.libro_id}`);
  expect(lNull).toEqual({ propinas_estado: 'sin_responder', propinas_origen: null, propinas_por: null, propinas_en: null, propinas_detalle: null });
});

test('A4 · filas de apertura reutiliza bancos y Mercado Pago sin duplicar al abrir', async () => {
  for (const caso of [
    { nombre: 'wallet', mp: 'billetera' as const, propinas: { recibe: true, medios: ['mercado_pago'], efectivo: false, en_caja: null } },
    { nombre: 'banco', mp: 'banco' as const, propinas: { recibe: true, medios: ['mercado_pago'], efectivo: false, en_caja: null } },
  ]) {
    const p = await nueva(`a4-${caso.nombre}`);
    const r = await confirmar(p, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: 'fudo', medios: ['transferencia', 'mercado_pago_qr'], delivery: ['mercado_pago_delivery'] }, mp_destino: caso.mp, bancos: ['Banco Ejemplo', 'Otro banco inventado'], propinas: caso.propinas } }));
    const libro = r.negocio!.libro_id;
    const filas = await conPostgres((bd) => bd<{ filas: Record<string, unknown>[] }[]>`select finperz_privado.filas_de_apertura(${libro}::uuid) as filas`);
    const porClave = Object.fromEntries(filas[0].filas.map((f) => [f.clave as string, f]));
    expect(porClave['banco:Banco Ejemplo']).toMatchObject({ nueva: false });
    expect(porClave['banco:Otro banco inventado']).toMatchObject({ nueva: false });
    expect(porClave['billetera:Mercado Pago']).toMatchObject({ nueva: false, cuenta_id: expect.any(String) });
    expect(porClave['cobro:mercado_pago']).toMatchObject({ nueva: false, cuenta_id: expect.any(String) });
    const antes = await cuentasDe(libro);
    const qrId = porClave['cobro:mercado_pago'].cuenta_id as string;
    await conPostgres(async (bd) => {
      await bd`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, '[]'::jsonb)`;
      await bd`insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id)
        values (${libro}, 'mercado_pago', 1, 'QR y Point a acreditar', ${qrId})`;
    });
    await ejecutar(p, 'guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
    await ejecutar(p, 'abrir_libro', { libro_id: libro, fecha_arranque: hoyEnArgentina(), inicializar_pendientes: false,
      saldos: [{ fila: 'caja', centavos: '1000' }] });
    const despues = await cuentasDe(libro);
    expect(despues.map((c) => c.id)).toEqual(antes.map((c) => c.id));
    expect((await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.billeteras_mp where libro_id = ${libro}`))[0].n)
      .toBe(caso.mp === 'billetera' ? 1 : 0);
  }
});

test('A5 · plan personal por bloques, solo finanzas personales y consultarMisFinanzas', async () => {
  const p = await nueva('a5');
  const r = await confirmar(p, intro({ solo_personal: true, personal: { activa: true, bloques: ['efectivo', 'tarjetas'] }, empresa: null }));
  expect(r.modo).toBe('solo_personal');
  expect(r.negocio).toBeNull();
  expect(r.personal).not.toBeNull();
  const cs = Object.fromEntries((await cuentasDe(r.personal!.libro_id)).map((c) => [c.rol, c]));
  expect(cs['efectivo_personal'].activa).toBe(true);
  expect(cs['bancos_billeteras_personal'].activa).toBe(false);
  expect(cs['tarjetas_credito_personal'].activa).toBe(true);
  expect(cs['inversion_negocios'].activa).toBe(true);
  const [q] = await conPostgres((bd) => bd<{ sujetos: number; libros: number; negocio: unknown; finanzas: unknown; confirmada: boolean }[]>`
    select (select count(*)::int from public.sujetos where titular_id = ${p.id}) as sujetos,
      (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${p.id}) as libros,
      (select negocio from public.cuestionarios where usuario_id = ${p.id}) as negocio,
      (select finanzas from public.cuestionarios where usuario_id = ${p.id}) as finanzas,
      (select introduccion_confirmada_en is not null from public.cuestionarios where usuario_id = ${p.id}) as confirmada`);
  expect(q).toMatchObject({ sujetos: 1, libros: 1, negocio: { lleva_negocio: false }, confirmada: true });
  expect(q.finanzas).toMatchObject({ lleva_finanzas_personales: true });
  await expect(ejecutar(p, 'responder_negocio', { lleva_negocio: false })).rejects.toMatchObject({ code: 'FZ409' });
  await expect(ejecutar(p, 'guardar_introduccion', intro())).rejects.toMatchObject({ code: 'FZ409' });
  const actor = await UsuarioAutenticado.desdeToken(p.token, 'app');
  const finanzas = await consultarMisFinanzas(actor, null);
  expect(finanzas.inicializado).toBe(true);
  expect(finanzas.libro_id).toBe(r.personal!.libro_id);

  const p2 = await nueva('a5-mixto');
  const r2 = await confirmar(p2, intro({ personal: { activa: true, bloques: ['bancos'] } }));
  expect(r2.personal).not.toBeNull();
  expect(r2.negocio).not.toBeNull();
  const cs2 = Object.fromEntries((await cuentasDe(r2.personal!.libro_id)).map((c) => [c.rol, c]));
  expect(cs2['efectivo_personal'].activa).toBe(false);
  expect(cs2['bancos_billeteras_personal'].activa).toBe(true);
  expect(cs2['tarjetas_credito_personal'].activa).toBe(false);
});

test('A3/base · libros existentes no cambian y planes viejos quedan intactos', async () => {
  const p = await nueva('existente');
  await ejecutar(p, 'crear_sujeto', { nombre: 'Libro viejo inventado', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01' });
  const [viejo] = await conPostgres((bd) => bd<{ libro: string; sujeto: string }[]>`
    select l.id as libro, l.sujeto_id as sujeto from public.libros l join public.sujetos s on s.id = l.sujeto_id
    where s.titular_id = ${p.id} and l.nombre = 'Negocio' limit 1`);
  await ejecutar(p, 'cargar_plan_gastronomia', { libro_id: viejo.libro });
  await conPostgres((bd) => bd`update public.cuentas set activa = true where libro_id = ${viejo.libro} and codigo = '1.1.05.04'`);
  const fotoAntes = await conPostgres((bd) => bd<{ cuentas: object }[]>`
    select (select coalesce(jsonb_agg(jsonb_build_object('codigo', codigo, 'nombre', nombre, 'activa', activa) order by codigo), '[]'::jsonb)
      from public.cuentas where libro_id = ${viejo.libro}) as cuentas`);
  const r = await confirmar(p, intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, bancos: [] } }));
  expect(r.negocio!.sujeto_id).not.toBe(viejo.sujeto);
  const fotoDespues = await conPostgres((bd) => bd<{ cuentas: object }[]>`
    select (select coalesce(jsonb_agg(jsonb_build_object('codigo', codigo, 'nombre', nombre, 'activa', activa) order by codigo), '[]'::jsonb)
      from public.cuentas where libro_id = ${viejo.libro}) as cuentas`);
  expect(fotoDespues).toEqual(fotoAntes);
});

test('borrador · guardar_introduccion persiste sin crear libros y valida', async () => {
  const p = await nueva('draft');
  const borrador = { nombre: 'Cristina Ejemplo', personal: { activa: true, bloques: ['efectivo'] } };
  const r = await ejecutar(p, 'guardar_introduccion', borrador);
  expect(r.respuesta).toMatchObject({ confirmada: false, introduccion: borrador });
  const [c] = await conPostgres((bd) => bd<{ introduccion: unknown; confirmada: boolean; sujetos: number }[]>`
    select introduccion, introduccion_confirmada_en is not null as confirmada,
      (select count(*)::int from public.sujetos where titular_id = ${p.id}) as sujetos
    from public.cuestionarios where usuario_id = ${p.id}`);
  expect(c).toEqual({ introduccion: borrador, confirmada: false, sujetos: 0 });
  await expect(ejecutar(p, 'guardar_introduccion', { ...borrador, personal: { activa: true, bloques: ['otro'] } })).rejects.toMatchObject({ code: 'FZ400' });
  await expect(ejecutar(p, 'guardar_introduccion', { nombre: 'Cristina Ejemplo', empresa: { ...EMPRESA, cobros: { medios: [], delivery: [] }, mp_destino: 'banco' } })).rejects.toMatchObject({ code: 'FZ400' });
  await expect(ejecutar(p, 'guardar_introduccion', intro({ empresa: { ...EMPRESA, propinas: {} } }))).rejects.toMatchObject({ code: 'FZ400' });
  await expect(ejecutar(p, 'guardar_introduccion', intro({ empresa: { ...EMPRESA, propinas: { medios: ['tarjeta'] } } }))).rejects.toMatchObject({ code: 'FZ400' });
  await expect(ejecutar(p, 'confirmar_introduccion', { nombre: 'Cristina Ejemplo' })).rejects.toMatchObject({ code: 'FZ400' });

  const pInvalid = await nueva('invalido');
  const invalidos: Record<string, unknown>[] = [
    intro({ empresa: { ...EMPRESA, propinas: {} } }),
    intro({ empresa: { ...EMPRESA, propinas: { medios: ['tarjeta'] } } }),
    intro({ empresa: { ...EMPRESA, propinas: { recibe: false, medios: null } } }),
    intro({ empresa: { ...EMPRESA, propinas: { recibe: true, medios: null } } }),
    intro({ empresa: { ...EMPRESA, bancos: null } }),
    intro({ empresa: { ...EMPRESA, bancos: 'Banco Inventado' } }),
    intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: null, delivery: null } } }),
    intro({ personal: { activa: true, bloques: [null] } }),
    intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [null], delivery: [] } } }),
    intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [null] } } }),
    intro({ empresa: { ...EMPRESA, cobros: { punto_venta: null, medios: [], delivery: [] }, propinas: { recibe: true, medios: [null] } } }),
  ];
  for (const datos of invalidos) {
    await expect(ejecutar(pInvalid, 'guardar_introduccion', datos)).rejects.toMatchObject({ code: 'FZ400' });
    await expect(confirmar(pInvalid, datos)).rejects.toMatchObject({ code: 'FZ400' });
  }
  const [vacio] = await conPostgres((bd) => bd<{ sujetos: number; libros: number; confirmada: boolean }[]>`
    select (select count(*)::int from public.sujetos where titular_id = ${pInvalid.id}) as sujetos,
      (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${pInvalid.id}) as libros,
      coalesce((select introduccion_confirmada_en is not null from public.cuestionarios where usuario_id = ${pInvalid.id}), false) as confirmada`);
  expect(vacio).toEqual({ sujetos: 0, libros: 0, confirmada: false });
});
