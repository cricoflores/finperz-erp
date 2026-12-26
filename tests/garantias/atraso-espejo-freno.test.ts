// #400-A · Con algo sin anotar en «Mis finanzas», cargar el stock o cambiar el inicio frena y manda a confirmar. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { ejecutarComando, UsuarioAutenticado, type DescalceEspejo } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
const INICIO = '2026-09-16', HOY = '2026-09-20', NUEVO = '2026-09-10';
const PERSONA = { actor_tipo: 'persona', canal: 'app' };
const $ = (pesos: number) => String(pesos * 100);
const pesos = (rol: string, n: number) => ({ rol, centavos: $(n) });
/** Roles de las cuentas del negocio que arman cada apertura; la caja va en su propia fila. */
const apertura = (caja: number, ...otras: { rol: string; centavos: string }[]) => ({ fecha_arranque: INICIO, confirma_condicion_desde_arranque: true,
  saldos: [{ fila: 'caja', centavos: $(caja) }], otras: otras.map(({ rol, centavos }) => ({ cuenta_codigo: base.codigo(rol), centavos })) });
const negativa = () => apertura(200_000, pesos('proveedores', 270_000)); // Capital −70.000.

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-400-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
/** Negocio con el stock para después y el libro sin abrir. */
async function negocio() {
  const p = await nueva('dueno');
  const operar = (op: Parameters<typeof ejecutarComando>[1], datos: object) => ejecutarComando(p.actor, op, randomUUID(), datos) as Promise<Record<string, string>>;
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { libro_id: libro, sujeto_id: sujeto } = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' } });
  await operar('guardar_estructura', { sujeto_id: sujeto, estructura: { locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo',
    quiere_probar_punto_venta: false, bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [] } });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await conPostgres((bd) => bd`update public.condiciones_fiscales f set desde = '2026-09-01' from public.sujetos s
    where s.id = ${sujeto} and f.contribuyente_id = s.contribuyente_id`);
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string; rol: string | null }[]>`select id, codigo, rol from public.cuentas where libro_id = ${libro}`);
  const de = (rol: string) => { const c = cuentas.find((x) => x.rol === rol); if (!c) throw new Error(`Falta el rol ${rol}`); return c; };
  return { ...p, libro, sujeto, cuenta: (rol: string) => de(rol).id, codigo: (rol: string) => de(rol).codigo };
}
let base: Awaited<ReturnType<typeof negocio>>, otra: Persona;
beforeAll(async () => { await prepararMotor(); [base, otra] = [await negocio(), await nueva('otra')];
  await ejecutarComando(otra.actor, 'responder_vos', randomUUID(), { nombre: 'Otra Ejemplo', profesionales: [] }); }, 60_000);
afterAll(liberarMotor);

/** El comando directo en la base, con los controles del final de la transacción incluidos, como si se confirmara. */
async function pedir(tx: Bd, operacion: string, datos: object, clave: string = randomUUID(), quien = base) {
  await comoUsuarioSQL(tx, quien.sesion.id, PERSONA);
  const [{ respuesta }] = await tx<{ respuesta: { libro_id: string; estado: string; mis_finanzas: object[] } }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
async function leer<T>(tx: Bd, consulta: (tx: Bd) => Promise<{ v: T }[]>, quien: Persona = base) {
  await comoUsuarioSQL(tx, quien.sesion.id, PERSONA);
  const [{ v }] = await consulta(tx);
  await tx`reset role`;
  return v;
}
const abrir = (tx: Bd, datos: object) => pedir(tx, 'abrir_libro', { libro_id: base.libro, ...datos });
const stock = (tx: Bd, n: number, clave?: string, quien?: Persona) => pedir(tx, 'guardar_stock_inicial', { libro_id: base.libro, modo: 'total', total_centavos: $(n) }, clave, quien as typeof base);
const cambio = (caja: number, ...otras: { rol: string; centavos: string }[]) => ({ ...apertura(caja, ...otras), fecha_arranque: NUEVO, stock: { modo: 'despues' } });
const adelantar = (tx: Bd, datos: object) => pedir(tx, 'adelantar_fecha_arranque', { libro_id: base.libro, ...datos });
const previa = (tx: Bd, datos: object, quien?: Persona) => leer<{ puede_confirmar: boolean; bloqueos: object[]; mis_finanzas: object[] }>(tx, (t) =>
  t`select public.previsualizar_cambio_inicio(${base.libro}::uuid, ${JSON.stringify(datos)}::text::jsonb) as v`, quien);
const descalce = (tx: Bd) => leer<DescalceEspejo>(tx, (t) => t`select public.consultar_descalce_espejo(${base.libro}::uuid) as v`);
const confirmar = async (tx: Bd) => pedir(tx, 'corregir_descalce_espejo', { libro_id: base.libro, huella: (await descalce(tx)).huella });
const aporte = (tx: Bd, n: number) => pedir(tx, 'registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: base.libro,
  cuenta_negocio_id: base.cuenta('caja'), fecha: INICIO, monto_centavos: $(n) });

async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
/** La comprobación pasa con la protección y falla sin ella (control negativo). */
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => { await quitar(tx); await expect(comprobar(tx)).rejects.toThrow(falla); });
}
const REVISAR = 'finperz_privado.revisar_espejo(uuid,text[])', GUARDAR = 'finperz_privado.guardar_stock_inicial(uuid,jsonb,text)';
const VERIFICAR = ['finperz_privado.verificar_espejo_ajustado()', 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then'] as const;
const AJUSTE = ['finperz_privado.ajustar_mis_finanzas(uuid,text[],text,text)', 'v_dif := v_espejo.esperado - v_espejo.saldo;', 'v_dif := 0;'] as const;
const ANTES_372 = ['finperz_privado.saldo_espejo_esperado(uuid,text)', 'greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0)', '0'] as const;
const ANTES_400 = [REVISAR, 'when bool_or(', 'when false and bool_or('] as const;
/** Control 1: el salvoconducto de antes, por el que lo atrasado entraba solo. */
const salvoconducto = (tx: Bd) => cambiar(tx, REVISAR, 'e.saldo <> e.esperado', 'e.saldo <> e.esperado and not finperz_privado.espejo_sin_entrar(p_libro, (e.cuenta).id, e.rol)');
/** Hace algo con funciones como estaban antes y las deja como están hoy. */
async function comoAntes(tx: Bd, cambios: (readonly [string, string, string])[], hacer: () => Promise<unknown>) {
  const defs: string[] = [];
  for (const c of cambios) {
    defs.push((await tx<{ def: string }[]>`select pg_get_functiondef(${c[0]}::regprocedure) as def`)[0].def);
    await cambiar(tx, ...c);
  }
  await hacer();
  for (const def of defs) await tx.unsafe(def);
}
async function activar(tx: Bd) {
  await tx.unsafe(`create or replace function finperz_privado.hoy_en_argentina() returns date language sql stable set search_path = '' as $f$ select date '${HOY}' $f$`);
  const { libro_id: libro } = await pedir(tx, 'inicializar_mis_finanzas', {});
  const [{ id }] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and rol = 'efectivo_personal'`;
  await pedir(tx, 'registrar_saldos_iniciales_personales', { libro_id: libro, saldos: [{ cuenta_id: id, monto_centavos: $(100_000) }] });
  return libro;
}
/** Causa A: «Mis finanzas» ya estaba y la apertura no entró. */
async function causaA(tx: Bd, datos: object) {
  const libro = await activar(tx);
  await comoAntes(tx, [AJUSTE, VERIFICAR], () => abrir(tx, datos));
  return libro;
}
/** Causa B: apertura −70.000 y un aporte antes de activar «Mis finanzas», que por la fórmula vieja quedó en 0. */
async function causaB(tx: Bd, pesosAporte = 40_000) {
  let libro = '';
  await abrir(tx, negativa());
  await aporte(tx, pesosAporte);
  await comoAntes(tx, [ANTES_372], async () => { libro = await activar(tx); });
  // La activación fue antes, en otra transacción: lo que se cargue después no puede llevar su misma hora.
  await tx`set local session_replication_role = replica`;
  await tx`update finperz_privado.aperturas_espejo set creada_en = creada_en - interval '1 hour' where personal_libro_id = ${libro}`;
  await tx`update public.asientos set registrado_en = registrado_en - interval '1 hour' where libro_id = ${libro}`;
  await tx`set local session_replication_role = origin`;
  return libro;
}
/** Saldos de inversión, préstamo y deuda en «Mis finanzas», y los asientos que las tocaron. */
async function espejo(tx: Bd, libro: string) {
  const filas = await tx<{ rol: string; saldo: number }[]>`select p.rol, coalesce(sum(case c.naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end) / 100, 0)::int as saldo
    from public.cuentas c join public.cuentas p on p.id = c.padre_id left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = ${libro} and c.negocio_id = ${base.sujeto} group by p.rol`;
  const asientos = await tx<{ importe: number }[]>`select ((r.debe + r.haber) / 100)::int as importe from public.asientos a join public.renglones r on r.asiento_id = a.id
    join public.cuentas c on c.id = r.cuenta_id where a.libro_id = ${libro} and c.negocio_id = ${base.sujeto} order by a.numero`;
  return { saldos: ['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'].map((x) => filas.find((f) => f.rol === x)?.saldo), asientos: asientos.map((x) => x.importe) };
}
const foto = async (tx: Bd) => (await tx<{ f: object }[]>`select jsonb_build_object(
  'asientos', (select count(*) from public.asientos where libro_id = any(x.libros)), 'libros', (select jsonb_agg(to_jsonb(l) order by l.id) from public.libros l where l.id = any(x.libros)),
  'stock', (select to_jsonb(s) from public.stock_inicial s where s.libro_id = ${base.libro}),
  'auditoria', (select count(*) from public.auditoria a join public.libros l on l.sujeto_id = a.sujeto_id where l.id = any(x.libros))) as f
  from (select array_agg(l.id) as libros from public.libros l join public.membresias m on m.sujeto_id = l.sujeto_id where m.usuario_id = ${base.sesion.id}) x`)[0].f;
/** Rechaza con ese código y mensaje, sin escribir nada en ninguno de los dos libros. */
async function frena(tx: Bd, hacer: (sp: Bd) => Promise<unknown>, codigo: string, message: string | RegExp) {
  const antes = await foto(tx);
  const error = await tx.savepoint(hacer).then(() => { throw new Error('No frenó'); }, (e: Error & { constraint_name?: string }) => e);
  expect(error).toMatchObject({ code: 'FZ409', constraint_name: codigo, message: typeof message === 'string' ? message : expect.stringMatching(message) });
  expect(await foto(tx)).toEqual(antes);
  return error;
}
const PENDIENTE = 'espejo_pendiente_confirmar';
const STOCK = 'Antes de cargar el stock, confirmá tu inversión pendiente en Mis finanzas.';
const CAMBIO = 'Antes de cambiar el inicio, confirmá tu inversión pendiente en Mis finanzas.';

test('1 y 9 · apertura −70.000 y aporte 40.000: el stock frena, se confirma 40.000 y al repetir con la misma clave entran 30.000', async () => {
  await falsoSinProteccion(async (tx) => {
    const libro = await causaB(tx);
    const clave = randomUUID();
    const hecho = await tx.savepoint((sp) => stock(sp, 100_000, clave)).then(() => null, (e: Error) => e);
    // Sin el freno quedaría un solo asiento de 70.000 que nadie confirmó.
    expect(await espejo(tx, libro)).toEqual({ saldos: [0, 0, 0], asientos: [] });
    expect(hecho).toMatchObject({ code: 'FZ409', constraint_name: PENDIENTE, message: STOCK });
    await confirmar(tx);
    expect((await espejo(tx, libro)).asientos).toEqual([40_000]);
    await stock(tx, 100_000, clave);
    await stock(tx, 100_000, clave);
    expect(await espejo(tx, libro)).toEqual({ saldos: [70_000, 0, 0], asientos: [40_000, 30_000] });
  }, salvoconducto, /70000|to deeply equal/);
}, 60_000);

test('2 · la apertura de 384.000 nunca entró: el stock de 10.000 frena y después suma solo 10.000', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const libro = await causaA(tx, apertura(384_000));
    await frena(tx, (sp) => stock(sp, 10_000), PENDIENTE, STOCK);
    await confirmar(tx);
    await stock(tx, 10_000);
    expect(await espejo(tx, libro)).toEqual({ saldos: [394_000, 0, 0], asientos: [384_000, 10_000] });
  });
}, 60_000);

test('3 · un stock que no cambia la inversión, incluso $ 0, también frena; confirmado, queda en 40.000', async () => {
  for (const importe of [35_000, 0]) {
    await falsoSinProteccion(async (tx) => {
      const libro = await causaB(tx);
      await frena(tx, (sp) => stock(sp, importe), PENDIENTE, STOCK);
      await confirmar(tx);
      await stock(tx, importe);
      expect(await espejo(tx, libro)).toEqual({ saldos: [40_000, 0, 0], asientos: [40_000] });
    }, (tx) => cambiar(tx, GUARDAR, 'if v_bloqueo is not null then', importe ? 'if false then' : 'if v_bloqueo is not null and v_total > 0 then'), /No frenó/);
  }
}, 60_000);

test('4 · un préstamo sin anotar también frena, y las cuentas atrasadas se confirman juntas o ninguna', async () => {
  // El negocio le debe 20.000 a quien es titular y el capital queda en 0: solo falta el préstamo.
  await falsoSinProteccion(async (tx) => {
    const libro = await causaA(tx, apertura(20_000, pesos('deudas_socios', 20_000)));
    await frena(tx, (sp) => stock(sp, 10_000), PENDIENTE, 'Antes de cargar el stock, confirmá tu préstamo pendiente en Mis finanzas.');
    await confirmar(tx);
    await stock(tx, 10_000);
    expect(await espejo(tx, libro)).toEqual({ saldos: [10_000, 20_000, 0], asientos: [20_000, 10_000] });
  }, (tx) => cambiar(tx, GUARDAR, "revisar_espejo(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'])", "revisar_espejo(p_libro, array['inversion_negocios'])"), /No frenó/);
  await enTransaccionDePrueba(async (tx) => {
    const datos = [pesos('deudas_socios', 20_000), pesos('socios', 5_000)];
    const libro = await causaA(tx, apertura(100_000, ...datos));
    await frena(tx, (sp) => stock(sp, 10_000), PENDIENTE, 'Antes de cargar el stock, confirmá tu inversión, tu préstamo y tu deuda pendientes en Mis finanzas.');
    // Si una de las tres no se puede anotar, no se anota ninguna.
    await expect(tx.savepoint(async (sp) => {
      await sp`set local session_replication_role = replica`;
      await sp`update public.cuentas c set activa = false from public.cuentas p where p.id = c.padre_id and c.libro_id = ${libro} and c.negocio_id = ${base.sujeto} and p.rol = 'deudas_con_negocios'`;
      await sp`set local session_replication_role = origin`;
      await confirmar(sp);
    })).rejects.toMatchObject({ code: 'FZ409' });
    expect((await espejo(tx, libro)).asientos).toEqual([]);
    await confirmar(tx);
    expect(await espejo(tx, libro)).toEqual({ saldos: [85_000, 20_000, 5_000], asientos: [85_000, 20_000, 5_000] });
  });
}, 60_000);

test('5 · cambiar el inicio: la vista previa muestra el bloqueo, la confirmación lo rechaza y después se mueve solo la diferencia', async () => {
  await falsoSinProteccion(async (tx) => {
    const libro = await causaA(tx, apertura(384_000));
    const nuevo = cambio(350_000);
    expect(await previa(tx, nuevo)).toMatchObject({ puede_confirmar: false, mis_finanzas: [], bloqueos: [{ codigo: PENDIENTE, mensaje: CAMBIO }] });
    await frena(tx, (sp) => adelantar(sp, nuevo), PENDIENTE, CAMBIO);
    await confirmar(tx);
    expect(await previa(tx, nuevo)).toMatchObject({ puede_confirmar: true, bloqueos: [], mis_finanzas: [{ antes_centavos: $(384_000), despues_centavos: $(350_000) }] });
    await adelantar(tx, nuevo);
    expect(await espejo(tx, libro)).toEqual({ saldos: [350_000, 0, 0], asientos: [384_000, 34_000] });
  }, salvoconducto, /to match object/);
}, 60_000);

test('6 y 10 · sin nada atrasado todo sigue como hoy: abrir anota lo suyo y el stock entra solo', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const libro = await activar(tx);
    await abrir(tx, apertura(384_000));
    expect(await espejo(tx, libro)).toEqual({ saldos: [384_000, 0, 0], asientos: [384_000] });
    await stock(tx, 10_000);
    expect(await espejo(tx, libro)).toEqual({ saldos: [394_000, 0, 0], asientos: [384_000, 10_000] });
  });
}, 60_000);

test('7 · lo que no tiene explicación sigue bloqueado y no manda a confirmar', async () => {
  const bloquea = async (tx: Bd) => {
    for (const hacer of [(sp: Bd) => stock(sp, 10_000), (sp: Bd) => adelantar(sp, cambio(350_000))]) {
      const { message } = await frena(tx, hacer, 'espejo_descalzado', /ya no coincidía/);
      expect(message).not.toContain('confirmá');
    }
  };
  // «Mis finanzas» tiene 1.000 de más, cargados a mano.
  await enTransaccionDePrueba(async (tx) => {
    const libro = await activar(tx);
    await abrir(tx, apertura(384_000));
    const [{ inversion, patrimonio }] = await tx<{ inversion: string; patrimonio: string }[]>`select
      (select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id where c.libro_id = ${libro} and c.negocio_id = ${base.sujeto} and p.rol = 'inversion_negocios') as inversion,
      (select id from public.cuentas where libro_id = ${libro} and rol = 'patrimonio_inicial') as patrimonio`;
    await pedir(tx, 'registrar_asiento', { libro_id: libro, fecha: HOY, tipo: 'manual', motivo: 'Carga inventada',
      renglones: [{ cuenta_id: inversion, debe: $(1_000) }, { cuenta_id: patrimonio, haber: $(1_000) }] });
    await bloquea(tx);
  });
  // Caso borde: −70.000 + 20.000 antes de activar y stock de 80.000 cargado cuando todavía no se ajustaba nada. Antes entraba solo.
  await falsoSinProteccion(async (tx) => {
    await causaB(tx, 20_000);
    await comoAntes(tx, [ANTES_400, AJUSTE, VERIFICAR], () => stock(tx, 80_000));
    expect((await descalce(tx)).cuentas).toMatchObject([{ antes_centavos: '0', despues_centavos: $(30_000), causa: 'C' }]);
    await frena(tx, (sp) => adelantar(sp, { ...cambio(200_000, pesos('proveedores', 270_000)), stock: { modo: 'total', total_centavos: $(80_000) } }), 'espejo_descalzado', /ya no coincidía/);
  }, salvoconducto, /No frenó/);
}, 60_000);

test('8 · otro dueño y el asistente no se enteran del atraso: ni estado, ni importes, ni fechas', async () => {
  const mensaje = 'Con tu usuario no se pueden cambiar los saldos iniciales de este negocio. Pedíselo a la otra persona titular.';
  await falsoSinProteccion(async (tx) => {
    await causaB(tx);
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${base.sujeto}, ${otra.sesion.id}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
    for (const importe of [100_000, 0]) {
      const error = await frena(tx, (sp) => stock(sp, importe, undefined, otra), 'solo_otro_titular', mensaje);
      expect(error).not.toHaveProperty('detail');
    }
    expect((await previa(tx, cambio(350_000), otra)).bloqueos).toEqual([{ codigo: 'solo_otro_titular', mensaje }]);
    // El asistente no puede ni preguntar.
    await expect(tx.savepoint(async (sp) => {
      await comoUsuarioSQL(sp, base.sesion.id, { actor_tipo: 'ia', canal: 'mcp' });
      await sp`select public.ejecutar_comando(${randomUUID()}::uuid, 'guardar_stock_inicial', ${JSON.stringify({ libro_id: base.libro, modo: 'total', total_centavos: '0' })}::text::jsonb)`;
    })).rejects.toMatchObject({ code: '42501', message: expect.not.stringMatching(/Mis finanzas|inversión/) });
  }, (tx) => cambiar(tx, REVISAR, 'case when not bool_and(e.titular) then', `case when bool_or(e.saldo <> e.esperado) and (finperz_privado.descalces_del_titular(p_libro)->>'puede_corregir')::boolean
    then jsonb_build_object('codigo', 'espejo_pendiente_confirmar', 'mensaje', 'Pendiente') when not bool_and(e.titular) then`), /to match object/);
}, 60_000);

test('8 bis · un contador que solo puede ver y el asistente reciben el rechazo de permisos, sin nada del atraso', async () => {
  const PREVIA = 'public.previsualizar_cambio_inicio(uuid,jsonb)', DUENO = 'if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;';
  const comprobar = async (tx: Bd) => {
    await causaB(tx);
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos) values (${base.sujeto}, ${otra.sesion.id}, 'profesional', 'contador', array['ver'])`;
    const asistente = async (sp: Bd) => {
      await comoUsuarioSQL(sp, base.sesion.id, { actor_tipo: 'ia', canal: 'mcp' });
      await sp`select public.previsualizar_cambio_inicio(${base.libro}::uuid, ${JSON.stringify(cambio(350_000))}::text::jsonb)`;
    };
    for (const [quien, hacer] of Object.entries<(sp: Bd) => Promise<unknown>>({
      'contador, stock': (sp: Bd) => stock(sp, 100_000, undefined, otra), 'contador, stock $ 0': (sp: Bd) => stock(sp, 0, undefined, otra),
      'contador, vista previa': (sp: Bd) => previa(sp, cambio(350_000), otra), 'asistente, vista previa': asistente })) {
      const antes = await foto(tx);
      const error = await tx.savepoint(hacer).then(() => ({ code: 'respondió' }), (e: Error & { code?: string; detail?: string; hint?: string }) => e);
      expect(error, quien).toMatchObject({ code: '42501', message: expect.not.stringMatching(/Mis finanzas|inversión|pendiente/) });
      expect([(error as { detail?: string }).detail, (error as { hint?: string }).hint], quien).toEqual([undefined, undefined]);
      expect(await foto(tx), quien).toEqual(antes);
    }
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, GUARDAR, DUENO, ''), /contador, stock:/);
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PREVIA, DUENO, ''), /contador, vista previa:/);
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PREVIA, "v_actor.actor_tipo <> 'persona' or v_actor.canal = 'mcp'", 'false'), /asistente, vista previa:/);
}, 60_000);
