// #483: confirmar juntos los movimientos de una misma regla. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  confirmarGrupoRegla, consultarBandeja, consultarGrupoRegla, consultarPropuesta, listarGruposRegla, listarPropuestas, TAMANO_PAGINA,
  type ActorOperacion, type DetalleGrupoRegla, type GrupoRegla, type RespuestaConfirmarGrupoRegla,
} from '../../packages/motor/src/index';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

const confirmarGrupo = 'finperz_privado.confirmar_grupo_regla(jsonb)';
const confirmarVarias = 'finperz_privado.confirmar_propuestas(uuid,jsonb)';
const pertenencia = 'finperz_privado.propuestas_grupos_regla(uuid)';
const ejecutar = 'public.ejecutar_comando(uuid,text,jsonb)';
let titular: Sesion;
let lector: Sesion;

beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-grupo-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-grupo-${randomUUID()}@example.com`, true);
}, 20_000);
afterAll(liberarMotor);

async function comando<T = Record<string, string>>(tx: TransaccionPrueba, operacion: string, datos: object, clave = randomUUID()) {
  const [fila] = await tx<{ respuesta: T; repetido: boolean }[]>`
    select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return fila;
}
const intentar = (tx: TransaccionPrueba, operacion: string, datos: object, clave = randomUUID()) =>
  tx.savepoint((sp) => comando(sp, operacion, datos, clave)).catch((error: unknown) => error);
const persona = (tx: TransaccionPrueba, sesion = titular) => comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });

async function mutar(tx: TransaccionPrueba, firma: string, original: string, cambio: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), `${firma}: ${original}`).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, () => cambio));
}

// Cada control negativo rompe una sola línea de la base y exige que la misma prueba lo note, con su mensaje.
type Sabotaje = [firma: string, original: string, cambio: string, mensaje: string];
async function conControles(comprobar: (tx: TransaccionPrueba) => Promise<unknown>, sabotajes: Sabotaje[]) {
  await enTransaccionDePrueba(comprobar);
  for (const [firma, original, cambio, mensaje] of sabotajes) {
    await enTransaccionDePrueba(async (tx) => {
      await mutar(tx, firma, original, cambio);
      const error = await comprobar(tx).then(() => null, (e: unknown) => e);
      expect(error, `sin «${original}» la prueba tiene que fallar`).toMatchObject({ name: 'AssertionError', message: expect.stringContaining(mensaje) });
    });
  }
}

type Fila = {
  comentario?: string; concepto?: string; medio?: string; sentido?: 'entrada' | 'salida'; fecha?: string; importe?: number;
  sucursal_id?: string; turno_id?: string;
};
async function importar(tx: TransaccionPrueba, libro: string, filas: Fila[], formato = 'fudo_gastos') {
  const { respuesta: { id } } = await comando(tx, 'importar_fudo', {
    libro_id: libro, formato, nombre_archivo: 'inventado.xlsx', huella: randomUUID().replaceAll('-', '').repeat(2),
    filas: filas.map((f, i) => ({
      linea: i + 2, fecha: f.fecha ?? '2026-11-10', concepto: f.concepto ?? 'Compra de almacén', sentido: f.sentido ?? 'salida',
      importe: String(f.importe ?? 10_007 + i * 113), medio_pago: f.medio ?? null,
      tipo_movimiento: formato === 'fudo_gastos' ? 'gasto' : 'movimiento_caja',
      detalle: { proveedor: 'Almacén Ejemplo', comentario: f.comentario ?? 'Bolsa de hielo' }, requiere_ia: false,
    })),
  });
  return (await tx<{ id: string }[]>`select id from public.propuestas where importacion_id = ${id} order by linea`).map((p) => p.id);
}
const varias = (cuantas: number, fila: Fila = {}) => Array.from({ length: cuantas }, () => fila);

// Un negocio nuevo con la regla «hielo» ya enseñada: lo que se importe después entra con su cuenta.
async function preparar(tx: TransaccionPrueba, sesion = titular, campo: 'comentario' | 'concepto' = 'comentario') {
  await persona(tx, sesion);
  await comando(tx, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await comando(tx, 'responder_finanzas', { lleva_finanzas_personales: false });
  const { respuesta: { sujeto_id: sujeto, libro_id: libro } } = await comando(tx, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await comando(tx, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' });
  const cuentas = Object.fromEntries((await tx<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${libro}`).map((c) => [c.codigo, c.id]));
  const mundo = { sujeto, libro, cuentas, cuenta: cuentas['5.3.02'], otra: cuentas['5.3.01'], caja: cuentas['1.1.01.01'] };
  return { ...mundo, regla: await ensenar(tx, libro, mundo.cuenta, 'hielo', campo) };
}
async function ensenar(tx: TransaccionPrueba, libro: string, cuenta: string, patron: string, campo: 'comentario' | 'concepto' = 'comentario') {
  const [id] = await importar(tx, libro, [{ [campo]: `Muestra de ${patron}` }]);
  const { respuesta } = await comando(tx, 'corregir_propuesta', {
    propuesta_id: id, contrapartida_id: cuenta, ensenar_regla: patron, confirmar: true,
    ...(campo === 'comentario' ? { campo_regla_fudo: 'comentario' } : {}),
  });
  return respuesta.regla_id;
}
type Mundo = Awaited<ReturnType<typeof preparar>>;

const listar = async (tx: TransaccionPrueba, libro: string) =>
  (await tx<{ g: GrupoRegla[] }[]>`select public.listar_grupos_regla(${libro}::uuid) as g`)[0].g;
const enGrupos = async (tx: TransaccionPrueba, libro: string) =>
  (await tx<{ id: string }[]>`select id from public.propuestas_en_grupos_regla(${libro}::uuid) x(id)`).map((p) => p.id).sort();
const detallar = async (tx: TransaccionPrueba, m: Mundo, pospuestos: string[] = [], cuenta = m.cuenta, regla = m.regla, sentido = 'salida') =>
  (await tx<{ d: DetalleGrupoRegla }[]>`select public.detalle_grupo_regla(${m.libro}::uuid, ${regla}::uuid, ${cuenta}::uuid, ${sentido},
    ${pospuestos}::uuid[]) as d`)[0].d;
const pedido = (libro: string, g: GrupoRegla, propuestas_ids: string[]) => ({
  libro_id: libro, regla_id: g.regla_id, contrapartida_id: g.contrapartida_id, sentido: g.sentido, huella_grupo: g.huella_grupo, propuestas_ids,
});
const foto = (tx: TransaccionPrueba, libro: string) => tx`select id, contrapartida_id, regla_id, corregida_por, asiento_id, descartada
  from public.propuestas where libro_id = ${libro} order by id`;
const asientos = async (tx: TransaccionPrueba, libro: string) =>
  (await tx<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${libro}`)[0].n;
async function rechaza(tx: TransaccionPrueba, libro: string, datos: object, motivo: string, esperado: object = { code: 'FZ409' }) {
  const antes = [await foto(tx, libro), await asientos(tx, libro)];
  expect(await intentar(tx, 'confirmar_grupo_regla', datos), motivo).toMatchObject(esperado);
  expect([await foto(tx, libro), await asientos(tx, libro)], motivo).toEqual(antes);
}
async function comoBase(tx: TransaccionPrueba, hacer: () => Promise<unknown>) {
  await tx`reset role`;
  await tx`set local session_replication_role = replica`;
  await hacer();
  await tx`set local session_replication_role = origin`;
  await persona(tx);
}
const cerrarNoviembre = (tx: TransaccionPrueba, libro: string) => tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por,
  preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
  values (${libro}, '2026-11-01', 'ok', ${titular.id}, 'persona', 'app', ${titular.id}, 'Titular Ejemplo', now())`;

test('#483 · 48 de «hielo» son un grupo y se confirman en un paso, con la suma exacta (G2, G3)', async () => {
  await conControles(async (tx) => {
    const m = await preparar(tx);
    const ids = await importar(tx, m.libro, varias(48));
    const [suma] = await tx`select sum(importe)::text as total from public.propuestas where id = any(${ids})`;
    const grupos = await listar(tx, m.libro);
    expect(grupos).toEqual([{
      regla_id: m.regla, contrapartida_id: m.cuenta, sentido: 'salida', regla_campo: 'comentario', regla_patron: 'hielo', regla_activa: true,
      regla_tiene_dos_sentidos: false, cuenta_codigo: '5.3.02', cuenta_nombre: expect.any(String), total_cantidad: 48, total_centavos: suma.total,
      confirmables_cantidad: 48, confirmables_centavos: suma.total, excluidos_cantidad: 0,
      huella_grupo: expect.stringMatching(/^[0-9a-f]{64}$/),
    }]);
    // 48 importes de 10.007 a 15.318 en saltos de 113: la cuenta hecha a mano.
    expect(suma.total).toBe(String(48 * 10_007 + 113 * (47 * 48) / 2));
    const antes = await asientos(tx, m.libro);
    const datos = pedido(m.libro, grupos[0], ids);
    const clave = randomUUID();
    const primera = await comando<RespuestaConfirmarGrupoRegla>(tx, 'confirmar_grupo_regla', datos, clave);
    expect(primera.respuesta).toMatchObject({ regla_id: m.regla, contrapartida_id: m.cuenta, sentido: 'salida', confirmadas: 48, total_centavos: suma.total });
    expect(new Set(primera.respuesta.asientos.map((a) => a.propuesta_id))).toEqual(new Set(ids));
    expect(await asientos(tx, m.libro)).toBe(antes + 48);
    expect(await tx`select sum(r.debe)::text as debe, sum(r.haber)::text as haber from public.renglones r
      join public.propuestas p on p.asiento_id = r.asiento_id where p.id = any(${ids})`).toEqual([{ debe: suma.total, haber: suma.total }]);
    expect(await listar(tx, m.libro)).toEqual([]);
    // Repetir con la misma clave devuelve lo mismo y no suma asientos.
    expect(await comando(tx, 'confirmar_grupo_regla', datos, clave), 'repetir no agrega nada').toEqual({ ...primera, repetido: true });
    expect(await asientos(tx, m.libro)).toBe(antes + 48);
    await tx`reset role`;
    const auditoria = await tx`select detalle from public.auditoria where sujeto_id = ${m.sujeto} and accion = 'confirmar_grupo_regla'`;
    expect(auditoria, 'queda una sola marca de quién confirmó el grupo').toHaveLength(1);
    expect(auditoria[0].detalle).toMatchObject({ libro_id: m.libro, regla_id: m.regla, confirmadas: 48, total_centavos: suma.total });
  }, [[confirmarGrupo, 'perform finperz_privado.auditar(', 'perform jsonb_build_array(', 'queda una sola marca']]);
}, 60_000);

test('#483 · Con 46 de 48 tildados, los otros dos quedan como estaban (G2)', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await preparar(tx);
    const ids = await importar(tx, m.libro, varias(48));
    const [grupo] = await listar(tx, m.libro);
    const fuera = [ids[3], ids[30]];
    const antes = (await foto(tx, m.libro)).filter((p) => fuera.includes(p.id));
    const { respuesta } = await comando(tx, 'confirmar_grupo_regla', pedido(m.libro, grupo, ids.filter((id) => !fuera.includes(id))));
    expect(respuesta.confirmadas).toBe(46);
    expect((await foto(tx, m.libro)).filter((p) => p.asiento_id === null)).toEqual(antes);
    expect(await listar(tx, m.libro)).toMatchObject([{ confirmables_cantidad: 2, total_centavos: String(2 * 10_007 + 33 * 113) }]);
  });
});

test('#483 · Lo frenado queda en el grupo con su motivo y no frena al resto (G2)', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const m = await preparar(tx);
    const buenos = await importar(tx, m.libro, varias(45, { fecha: '2026-12-03' }));
    const [cerrado, sinMedio, previo] = await importar(tx, m.libro, [
      { fecha: '2026-11-20' }, { fecha: '2026-12-04', medio: 'Medio todavía sin cuenta' }, { fecha: '2026-12-05' }]);
    await comoBase(tx, async () => {
      await tx`update public.propuestas set fecha = '2026-10-31' where id = ${previo}`;
      await cerrarNoviembre(tx, m.libro);
    });
    const d = await detallar(tx, m);
    expect(Object.fromEntries(d.excluidos.map((e) => [e.id, e.motivo])), 'cada frenado dice por qué').toEqual({
      [cerrado]: 'El período 11/2026 está cerrado. Para corregir, registrá una reversa en un mes abierto.',
      [sinMedio]: 'Falta asignar el medio de pago.', [previo]: 'La fecha es anterior al inicio del libro.',
    });
    expect(d).toMatchObject({ total_cantidad: 48, confirmables_total: 45, excluidos_cantidad: 3 });
    expect(await enGrupos(tx, m.libro), 'los frenados tampoco se repiten de a uno').toEqual([...buenos, cerrado, sinMedio, previo].sort());
    for (const malo of [cerrado, sinMedio, previo]) {
      await rechaza(tx, m.libro, pedido(m.libro, d, [...buenos, malo]), 'un frenado no entra aunque se mande', { constraint_name: 'grupo_regla_no_confirmable' });
    }
    expect((await comando(tx, 'confirmar_grupo_regla', pedido(m.libro, d, buenos))).respuesta.confirmadas).toBe(45);
  };
  await conControles(comprobar, [
    [pertenencia, 'pe.aprobado_por is not null', 'false', 'cada frenado dice por qué'],
    [pertenencia, 'when p.fecha < l.fecha_arranque', 'when false', 'cada frenado dice por qué'],
    [pertenencia, "when mp.estado = 'pendiente'", 'when false', 'cada frenado dice por qué'],
    ['public.propuestas_en_grupos_regla(uuid)', 'propuestas_grupos_regla(p_libro) g', 'propuestas_grupos_regla(p_libro) g where g.motivo_bloqueo is null', 'los frenados tampoco'],
    [confirmarGrupo, 'where g.id = any(v_ids) and g.motivo_bloqueo is null', 'where g.id = any(v_ids)', 'un frenado no entra aunque se mande'],
  ]);
}, 60_000);

test('#483 · La sucursal y el turno frenan recién con dos activos (G2)', async () => {
  await conControles(async (tx) => {
    const m = await preparar(tx);
    const [uno, dos, tres] = await importar(tx, m.libro, varias(3));
    const motivos = async () => Object.fromEntries((await detallar(tx, m)).excluidos.map((e) => [e.id, e.motivo]));
    await comando(tx, 'crear_sucursal', { libro_id: m.libro, nombre: 'Centro' });
    await comando(tx, 'crear_turno', { libro_id: m.libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
    expect(await motivos(), 'con una sola no hay nada que elegir').toEqual({});
    const { respuesta: norte } = await comando(tx, 'crear_sucursal', { libro_id: m.libro, nombre: 'Norte' });
    expect(await motivos(), 'con dos sucursales falta elegir').toEqual({ [uno]: 'Falta elegir la sucursal.', [dos]: 'Falta elegir la sucursal.', [tres]: 'Falta elegir la sucursal.' });
    await comoBase(tx, async () => {
      await tx`update public.propuestas set sucursal_id = ${norte.id} where id = ${uno}`;
      await tx`update public.propuestas set comun_confirmado = true, motivo_comun = 'Es de las dos' where id = ${dos}`;
    });
    expect(await motivos(), 'con sucursal, o marcado como común, entra').toEqual({ [tres]: 'Falta elegir la sucursal.' });
    const { respuesta: tarde } = await comando(tx, 'crear_turno', { libro_id: m.libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
    expect(await motivos(), 'con dos turnos falta elegir').toMatchObject({ [uno]: 'Falta elegir el turno.', [dos]: 'Falta elegir el turno.' });
    await comoBase(tx, () => tx`update public.propuestas set turno_id = ${tarde.id} where id = ${uno}`);
    const d = await detallar(tx, m);
    expect(d.confirmables.map((c) => c.id)).toEqual([uno]);
    await rechaza(tx, m.libro, pedido(m.libro, d, [uno, dos]), 'sin turno no entra');
    expect((await comando(tx, 'confirmar_grupo_regla', pedido(m.libro, d, [uno]))).respuesta.confirmadas).toBe(1);
  }, [
    [pertenencia, 's.activa) >= 2', 's.activa) >= 99', 'con dos sucursales falta elegir'],
    [pertenencia, 's.activa) >= 2', 's.activa) >= 1', 'con una sola no hay nada que elegir'],
    [pertenencia, 't.activa) >= 2', 't.activa) >= 99', 'con dos turnos falta elegir'],
    [pertenencia, 'and not p.comun_confirmado', '', 'con sucursal, o marcado como común, entra'],
  ]);
}, 60_000);

test('#483 · Una cuenta de balance no pide sucursal ni turno, aunque haya dos de cada uno (G2)', async () => {
  await conControles(async (tx) => {
    const m = await preparar(tx);
    const balance = m.cuentas['1.1.05.02'];
    const [gasto, retenido] = await importar(tx, m.libro, varias(2));
    await comoBase(tx, () => tx`update public.propuestas set contrapartida_id = ${balance} where id = ${retenido}`);
    const enBalance = () => detallar(tx, m, [], balance);
    const entra = { excluidos: [], confirmables: [{ id: retenido }] };
    for (const nombre of ['Centro', 'Norte']) await comando(tx, 'crear_sucursal', { libro_id: m.libro, nombre });
    expect(await enBalance(), 'balance sin sucursal entra').toMatchObject(entra);
    expect((await detallar(tx, m)).excluidos, 'el gasto sí la pide').toMatchObject([{ id: gasto, motivo: 'Falta elegir la sucursal.' }]);
    await comando(tx, 'crear_turno', { libro_id: m.libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
    await comando(tx, 'crear_turno', { libro_id: m.libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
    const d = await enBalance();
    expect(d, 'balance sin turno entra').toMatchObject(entra);
    expect((await comando(tx, 'confirmar_grupo_regla', pedido(m.libro, d, [retenido]))).respuesta.confirmadas).toBe(1);
  }, [
    [pertenencia, "not p.comun_confirmado and c.tipo in ('ingreso', 'egreso')", 'not p.comun_confirmado', 'balance sin sucursal entra'],
    [pertenencia, "not p.comun_confirmado and c.tipo in ('ingreso', 'egreso')", 'false', 'el gasto sí la pide'],
    [pertenencia, "p.turno_id is null and c.tipo in ('ingreso', 'egreso')", 'p.turno_id is null', 'balance sin turno entra'],
  ]);
}, 60_000);

test('#483 · Una cuenta que ya no sirve frena, con motivo concreto', async () => {
  for (const [codigo, sql, motivo] of [
    ['5.3.02', 'update public.cuentas set activa = false where id = $1', 'La cuenta 5.3.02 está desactivada.'],
    ['1.1.01.01', 'update public.cuentas set activa = false where id = $1', 'La cuenta 1.1.01.01 está desactivada.'],
    ['5.3.02', 'update public.cuentas set cantidad_hijas = 1, moneda = null where id = $1', 'La cuenta 5.3.02 ya no recibe movimientos.'],
    ['5.3.02', "update public.cuentas set moneda = 'USD' where id = $1", 'La cuenta 5.3.02 es de otra moneda.'],
    ['1.1.01.01', 'update public.propuestas set cuenta_origen_id = contrapartida_id where cuenta_origen_id = $1', 'La cuenta contable es la misma que la del medio de pago.'],
  ]) {
    await enTransaccionDePrueba(async (tx) => {
      const m = await preparar(tx);
      const [id] = await importar(tx, m.libro, varias(1));
      await tx`reset role`;
      // «propuestas» tiene un control de cuentas distintas: se saca solo dentro de esta transacción para armar el caso.
      for (const { conname } of await tx`select conname from pg_constraint where conrelid = 'public.propuestas'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%cuenta_origen_id%contrapartida_id%'`) await tx.unsafe(`alter table public.propuestas drop constraint ${conname}`);
      await comoBase(tx, () => tx.unsafe(sql, [m.cuentas[codigo]]));
      const d = await detallar(tx, m);
      expect(d.excluidos.map((e) => e.motivo)).toEqual([motivo]);
      await rechaza(tx, m.libro, pedido(m.libro, d, [id]), motivo);
    });
  }
}, 60_000);

test('#483 · Propinas, personas, clientes, proveedores y stock directo van de a uno (G2, G3)', async () => {
  await conControles(async (tx) => {
    const m = await preparar(tx);
    const [normal, socio, cliente, aCuentaCliente] = await importar(tx, m.libro, varias(4));
    const [propina, entrada] = await importar(tx, m.libro, [{ comentario: 'Hielo y PROPÍNA del salón' }, { comentario: 'Hielo normal' }], 'fudo_movimientos_caja');
    // Cada caso apunta a una cuenta del plan que recibe toda empresa, para no inventar roles que la base no usa.
    const cuentasDeAUno = {
      propinas: '2.1.06.01', stock: '1.1.06.01',
      delSocio: '5.3.10', delBeneficiario: '5.3.11', deCliente: '5.3.12', deProveedor: '5.3.13',
    };
    const casos = await importar(tx, m.libro, varias(Object.keys(cuentasDeAUno).length));
    const porCuenta = Object.fromEntries(Object.keys(cuentasDeAUno).map((nombre, i) => [`cuenta ${nombre}`, casos[i]]));
    await comoBase(tx, async () => {
      for (const [codigo, cambio] of [['5.3.10', 'socio_id = gen_random_uuid()'], ['5.3.11', 'beneficiario_retiro_id = gen_random_uuid()'],
        ['5.3.12', "tipo_cuenta = 'cc_clientes'"], ['5.3.13', "tipo_cuenta = 'proveedores'"]]) {
        await tx.unsafe(`update public.cuentas set ${cambio} where id = $1`, [m.cuentas[codigo]]);
      }
      for (const [i, codigo] of Object.values(cuentasDeAUno).entries()) {
        await tx`update public.propuestas set contrapartida_id = ${m.cuentas[codigo]} where id = ${casos[i]}`;
      }
      // Hoy el importador ya no le pone regla a una propina: se la carga a mano para probar que el grupo tampoco la acepta.
      await tx`update public.propuestas set regla_id = ${m.regla}, contrapartida_id = ${m.cuenta} where id = ${propina}`;
      await tx`update public.propuestas set clasificacion_retiro = 'retiro' where id = ${socio}`;
      await tx`update public.propuestas set cliente_cuenta_id = ${m.caja} where id = ${cliente}`;
      const [medio] = await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, canal)
        values (${m.libro}, 'A cuenta de cliente', 'cuenta_corriente_clientes', 'salon') returning id`;
      await tx`update public.propuestas set medio_pago_id = ${medio.id} where id = ${aCuentaCliente}`;
    });
    const agrupados = await enGrupos(tx, m.libro);
    for (const [nombre, id] of Object.entries({ propina, socio, cliente, aCuentaCliente, ...porCuenta })) {
      expect(agrupados.includes(id), `${nombre} no va por regla`).toBe(false);
    }
    expect(agrupados).toEqual([normal, entrada].sort());
    const [grupo] = await listar(tx, m.libro);
    await rechaza(tx, m.libro, pedido(m.libro, grupo, [normal, propina]), 'una propina no se cuela por el grupo');
  }, [
    [pertenencia, "like '%propina%'", "like '%no aparece%'", 'propina no va por regla'],
    [pertenencia, "c.rol is distinct from 'propinas'", 'true', 'cuenta propinas no va por regla'],
    [pertenencia, 'num_nonnulls(p.socio_id, p.beneficiario_retiro_id, p.clasificacion_retiro) = 0', 'true', 'socio no va por regla'],
    [pertenencia, 'num_nonnulls(c.socio_id, c.beneficiario_retiro_id)', 'num_nonnulls(c.beneficiario_retiro_id)', 'cuenta delSocio no va por regla'],
    [pertenencia, 'num_nonnulls(c.socio_id, c.beneficiario_retiro_id)', 'num_nonnulls(c.socio_id)', 'cuenta delBeneficiario no va por regla'],
    [pertenencia, 'p.cliente_cuenta_id is null', 'true', 'cliente no va por regla'],
    [pertenencia, "('cc_clientes', 'proveedores')", "('cc_clientes')", 'cuenta deProveedor no va por regla'],
    [pertenencia, "('cc_clientes', 'proveedores')", "('proveedores')", 'cuenta deCliente no va por regla'],
    [pertenencia, "mp.tipo_destino is distinct from 'cuenta_corriente_clientes'", 'true', 'aCuentaCliente no va por regla'],
    [pertenencia, 'finperz_privado.es_cuenta_stock(s.id)', 'false', 'cuenta stock no va por regla'],
  ]);
}, 120_000);

test('#483 · Socios, utilidades, capital, retiros, sueldos y adelantos van de a uno, también en sus subcuentas (G2, G3)', async () => {
  const roles = ['retiros_titular', 'cuentas_particulares', 'socios', 'deudas_socios', 'capital', 'anticipos_utilidades', 'utilidades_a_pagar',
    'adelantos_personal', 'sueldos_y_jornales', 'sueldos_a_pagar'];
  await conControles(async (tx) => {
    const m = await preparar(tx);
    const { respuesta: { id: manual } } = await comando(tx, 'crear_cuenta', { cuenta_id: m.cuentas['1.1.04'], nombre: 'Préstamo inventado a un socio' });
    const conRol = await tx<{ rol: string; id: string; codigo: string }[]>`select rol, id, codigo from public.cuentas where libro_id = ${m.libro} and rol = any(${roles})`;
    expect(conRol.map((c) => c.rol).sort()).toEqual([...roles].sort());
    expect(conRol.find((c) => c.rol === 'adelantos_personal')?.codigo).toBe('1.1.05.01');
    expect(await tx`select rol, socio_id from public.cuentas where id = ${manual}`, 'la subcuenta nace sin rol').toEqual([{ rol: null, socio_id: null }]);
    const destinos = [...conRol, { rol: 'subcuenta manual de socios', id: manual }];
    const [comun, ...casos] = await importar(tx, m.libro, varias(destinos.length + 1));
    await comoBase(tx, async () => {
      // La de retiros cuelga de «cuentas particulares» y tiene su persona: se le saca todo eso, para probar que alcanza con su rol.
      await tx`update public.cuentas set beneficiario_retiro_id = null, socio_id = null, padre_id = ${m.cuentas['5.3']} where libro_id = ${m.libro} and rol = 'retiros_titular'`;
      for (const [i, { id }] of destinos.entries()) await tx`update public.propuestas set contrapartida_id = ${id} where id = ${casos[i]}`;
      // Una hermana de Adelantos al personal, que no es de una persona, sí va por regla.
      await tx`update public.propuestas set contrapartida_id = ${m.cuentas['1.1.05.02']} where id = ${comun}`;
    });
    const agrupados = await enGrupos(tx, m.libro);
    for (const [i, { rol }] of destinos.entries()) expect(agrupados.includes(casos[i]), `${rol} no va por regla`).toBe(false);
    expect(agrupados).toEqual([comun]);
  }, [
    ...roles.map((rol): Sabotaje => [pertenencia, `'${rol}'`, "'ninguno'", `${rol} no va por regla`]),
    [pertenencia, 'h.padre_id = m.id', 'false', 'subcuenta manual de socios no va por regla'],
  ]);
}, 120_000);

test('#483 · Si el grupo cambió mientras se miraba, no se confirma ninguno (G2, G3)', async () => {
  const cambios: [string, (tx: TransaccionPrueba, m: Mundo, ids: string[], grupo: GrupoRegla) => Promise<unknown>][] = [
    ['entró uno nuevo', (tx, m) => importar(tx, m.libro, varias(1))],
    ['uno se confirmó', (tx, m, ids) => comando(tx, 'confirmar_propuestas', { libro_id: m.libro, propuestas: [ids[5]] })],
    ['uno se corrigió', (tx, m, ids) => comando(tx, 'corregir_propuesta', { propuesta_id: ids[5], contrapartida_id: m.otra })],
    ['uno se descartó', (tx, _m, ids) => comoBase(tx, () => tx`update public.propuestas set descartada = true where id = ${ids[5]}`)],
    ['cambió un importe', (tx, _m, ids) => comoBase(tx, () => tx`update public.propuestas set importe = importe + 1 where id = ${ids[5]}`)],
  ];
  const comprobar = ([motivo, cambiar]: typeof cambios[number]) => async (tx: TransaccionPrueba) => {
    const m = await preparar(tx);
    const ids = await importar(tx, m.libro, varias(6));
    const [grupo] = await listar(tx, m.libro);
    await cambiar(tx, m, ids, grupo);
    // Los elegidos siguen bien: lo que cambió es otro del mismo grupo.
    await rechaza(tx, m.libro, pedido(m.libro, grupo, ids.slice(0, 3)), motivo, { code: 'FZ409', constraint_name: 'grupo_regla_cambio' });
    const [nuevo] = await listar(tx, m.libro);
    expect((await comando(tx, 'confirmar_grupo_regla', pedido(m.libro, nuevo, ids.slice(0, 3)))).respuesta.confirmadas).toBe(3);
  };
  for (const cambio of cambios) {
    await conControles(comprobar(cambio), [[confirmarGrupo, "is distinct from p_datos->>'huella_grupo'", 'is null', cambio[0]]]);
  }
}, 120_000);

test('#483 · Todo o nada: si uno falla al anotarse, no queda ninguno (G2)', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await preparar(tx);
    const ids = await importar(tx, m.libro, varias(10));
    const [grupo] = await listar(tx, m.libro);
    await tx`reset role`;
    await tx.unsafe(`alter table public.propuestas add constraint falla_483 check (id <> '${ids[7]}' or asiento_id is null) not valid`);
    await persona(tx);
    await rechaza(tx, m.libro, pedido(m.libro, grupo, ids), 'todo o nada', { code: '23514' });
  });
});

test('#483 · Los pedidos mal armados se rechazan como entrada inválida', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await preparar(tx);
    const ids = await importar(tx, m.libro, varias(51));
    const [grupo] = await listar(tx, m.libro);
    const bien = pedido(m.libro, grupo, [ids[0]]);
    for (const [motivo, datos] of Object.entries({
      'más de 50': { ...bien, propuestas_ids: ids }, 'ninguno': { ...bien, propuestas_ids: [] }, 'repetido': { ...bien, propuestas_ids: [ids[0], ids[0]] },
      'sin lista': { ...bien, propuestas_ids: null }, 'un nulo': { ...bien, propuestas_ids: [ids[0], null] },
      // Tampoco se miran uno por uno: el largo se controla antes de leer la lista.
      'larguísima': { ...bien, propuestas_ids: varias(51).map(() => 'no es un id') }, 'destildados larguísimos': { ...bien, pospuestos: varias(501).map(() => 'no es un id') },
      'destildados sin lista': { ...bien, pospuestos: 'x' },
      'sin huella': { ...bien, huella_grupo: '' }, 'otro sentido': { ...bien, sentido: 'x' }, 'sin regla': { ...bien, regla_id: null },
    })) await rechaza(tx, m.libro, datos, motivo, { code: 'FZ400' });
    const muchos = Array.from({ length: 501 }, () => randomUUID());
    expect(await tx.savepoint((sp) => detallar(sp, m, muchos)).catch((e: unknown) => e)).toMatchObject({ code: 'FZ400' });
  });
});

test('#483 · Solo entra lo que se mostró: la 51 no se cuela por una visible (G2, G5)', async () => {
  await conControles(async (tx) => {
    const m = await preparar(tx);
    const todos = await importar(tx, m.libro, varias(51));
    const probar = async (pospuestos: string[], cuando: string) => {
      const d = await detallar(tx, m, pospuestos);
      const visibles = d.confirmables.map((c) => c.id);
      const [fuera, ...nada] = todos.filter((id) => !visibles.includes(id));
      expect([visibles.length, nada.length]).toEqual([50, 0]);
      const bien = { ...pedido(m.libro, d, visibles), pospuestos };
      await rechaza(tx, m.libro, { ...bien, propuestas_ids: [fuera, ...visibles.slice(1)] }, `${cuando}: la que quedó afuera no entra`,
        { code: 'FZ409', constraint_name: 'grupo_regla_fuera_de_tanda' });
      return { bien, visibles, fuera };
    };
    const primera = await probar([], 'primera tanda');
    const destildado = primera.visibles[0];
    const segunda = await probar([destildado], 'con un destildado');
    expect([segunda.fuera, segunda.visibles.includes(primera.fuera)], 'el destildado va al final').toEqual([destildado, true]);
    // Un subconjunto de lo visible sigue entrando, también el que apareció por el destildado.
    const algunos = [primera.fuera, ...segunda.visibles.slice(0, 9)];
    expect(await intentar(tx, 'confirmar_grupo_regla', { ...segunda.bien, propuestas_ids: algunos }), 'una parte de lo visible entra')
      .toMatchObject({ respuesta: { confirmadas: 10 } });
  }, [
    [confirmarGrupo, 'where t.id = any(v_ids)) <> cardinality(v_ids)', 'where t.id = any(v_ids)) < 0', 'primera tanda: la que quedó afuera no entra'],
    [confirmarGrupo, 'v_sentido, v_pospuestos) t', "v_sentido, '{}') t", 'una parte de lo visible entra'],
    ['finperz_privado.tanda_grupo_regla(uuid,uuid,uuid,text,uuid[])', 'coalesce(p.id = any(p_pospuestos), false), ', '', 'el destildado va al final'],
  ]);
}, 60_000);

test('#483 · Entradas y salidas de la misma regla son dos grupos (G3)', async () => {
  await conControles(async (tx) => {
    const m = await preparar(tx, titular, 'concepto');
    const salidas = await importar(tx, m.libro, varias(6, { concepto: 'Hielo', importe: 1_301 }), 'fudo_movimientos_caja');
    const entradas = await importar(tx, m.libro, varias(4, { concepto: 'Hielo', importe: 70_009, sentido: 'entrada' }), 'fudo_movimientos_caja');
    const grupos = await listar(tx, m.libro);
    expect(grupos.map((g) => [g.sentido, g.total_cantidad, g.total_centavos, g.regla_tiene_dos_sentidos]), 'no se suman entradas con salidas')
      .toEqual([['entrada', 4, '280036', true], ['salida', 6, '7806', true]]);
    await rechaza(tx, m.libro, pedido(m.libro, grupos[1], [...salidas, entradas[0]]), 'una entrada no entra con las salidas', { constraint_name: 'grupo_regla_no_confirmable' });
    await comando(tx, 'confirmar_grupo_regla', pedido(m.libro, grupos[1], salidas));
    expect(await listar(tx, m.libro)).toMatchObject([{ sentido: 'entrada', total_cantidad: 4, regla_tiene_dos_sentidos: false }]);
  }, [
    [pertenencia, 'p.contrapartida_id, p.sentido, case', "p.contrapartida_id, 'salida'::text, case", 'no se suman entradas con salidas'],
    [confirmarGrupo, "g.contrapartida_id = v_cuenta and g.sentido = v_sentido) <> cardinality", 'g.contrapartida_id = v_cuenta) <> cardinality', 'una entrada no entra con las salidas'],
  ]);
}, 60_000);

test('#483 · Una regla desactivada se sigue confirmando, y las compras con stock suman en el mes (G3)', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await preparar(tx);
    const { respuesta: compra } = await comando(tx, 'crear_cuenta_compra', {
      libro_id: m.libro, nombre: 'Café', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0',
    });
    // El par vale desde el mes en que se creó: se lo lleva a noviembre para que la prueba no dependa del día en que corre.
    await comoBase(tx, () => tx`update public.pares_stock set creado_en = '2026-11-05T12:00:00-03:00', mes_inicio = '2026-11-01' where cuenta_compras_id = ${compra.id}`);
    const regla = await ensenar(tx, m.libro, compra.id, 'granos');
    const comprasDelMes = async () => {
      await tx`reset role`;
      const [{ compras }] = await tx`select compras::text from finperz_privado.stock_del_mes(${m.libro}, '2026-11-01') where cuenta_compras_id = ${compra.id}`;
      await persona(tx);
      return BigInt(compras);
    };
    const antes = await comprasDelMes();
    const ids = await importar(tx, m.libro, varias(3, { comentario: 'Granos', importe: 4_567 }));
    await comoBase(tx, () => tx`update public.reglas set activa = false where id = ${regla}`);
    const [grupo] = await listar(tx, m.libro);
    expect(grupo).toMatchObject({ regla_id: regla, regla_activa: false, contrapartida_id: compra.id, confirmables_cantidad: 3 });
    await comando(tx, 'confirmar_grupo_regla', pedido(m.libro, grupo, ids));
    expect(await comprasDelMes() - antes).toBe(13_701n);
  });
});

const noPersonas: [string, Parameters<typeof comoUsuarioSQL>[2]][] = [
  ['IA por API', { actor_tipo: 'ia', canal: 'api' }], ['IA por MCP', { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() }],
  ['persona por MCP', { actor_tipo: 'persona', canal: 'mcp' }], ['credencial por API', { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() }],
  ['proceso', { actor_tipo: 'proceso', canal: 'tarea_programada' }], ['persona en tarea programada', { actor_tipo: 'persona', canal: 'tarea_programada' }],
];

test('#483 · Solo una persona con permiso confirma, también al repetir (G5, G7)', async () => {
  await conControles(async (tx) => {
    const m = await preparar(tx);
    const ids = await importar(tx, m.libro, varias(4));
    const [grupo] = await listar(tx, m.libro);
    const datos = pedido(m.libro, grupo, ids);
    const nadie = async (motivo: string) => {
      for (const [quien, claims] of noPersonas) {
        await comoUsuarioSQL(tx, titular.id, claims);
        expect(await intentar(tx, 'confirmar_grupo_regla', datos), `${quien} ${motivo}`).toMatchObject({ code: '42501' });
      }
    };
    await nadie('no confirma');
    await persona(tx, lector);
    const leer = () => tx.savepoint((sp) => listar(sp, m.libro)).catch((e: unknown) => e);
    const abrir = () => tx.savepoint((sp) => detallar(sp, m)).catch((e: unknown) => e);
    expect(await leer(), 'otro negocio no ve los grupos').toMatchObject({ code: 'P0002' });
    expect(await tx.savepoint((sp) => enGrupos(sp, m.libro)).catch((e: unknown) => e), 'otro negocio no ve cuáles son').toMatchObject({ code: 'P0002' });
    expect(await abrir(), 'otro negocio no ve el detalle').toMatchObject({ code: 'P0002' });
    expect(await intentar(tx, 'confirmar_grupo_regla', datos), 'otro negocio no confirma').toMatchObject({ code: 'P0002' });
    await comando(tx, 'responder_vos', { nombre: 'Persona Ejemplo', profesionales: [] });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${m.sujeto}, ${lector.id}, 'profesional', 'contador', array['ver'])`;
    const permisos = async (lista: string[]) => {
      await tx`reset role`;
      await tx`update public.membresias set permisos = ${lista} where sujeto_id = ${m.sujeto} and usuario_id = ${lector.id}`;
      await persona(tx, lector);
    };
    await permisos(['ver']);
    expect(await leer()).toEqual([grupo]);
    expect(await abrir()).toMatchObject({ confirmables_total: 4 });
    // La guarda propia avisa antes de tocar nada, sin decir si el grupo cambió.
    expect(await intentar(tx, 'confirmar_grupo_regla', { ...datos, huella_grupo: 'f'.repeat(64) }), 'sin permiso no confirma').toMatchObject({ code: '42501' });
    await permisos(['ver', 'confirmar_propuestas']);
    const clave = randomUUID();
    expect((await comando(tx, 'confirmar_grupo_regla', datos, clave)).respuesta.confirmadas).toBe(4);
    await permisos(['ver']);
    expect(await intentar(tx, 'confirmar_grupo_regla', datos, clave), 'repetir vuelve a pedir el permiso').toMatchObject({ code: '42501' });
    await permisos(['ver', 'confirmar_propuestas']);
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'tarea_programada' });
    expect(await intentar(tx, 'confirmar_grupo_regla', datos, clave), 'repetir vuelve a pedir una persona').toMatchObject({ code: '42501' });
    await persona(tx, lector);
    expect(await intentar(tx, 'confirmar_grupo_regla', datos, clave)).toMatchObject({ repetido: true });
    await tx`reset role`;
    await tx`delete from public.membresias where sujeto_id = ${m.sujeto} and usuario_id = ${lector.id}`;
    await persona(tx, lector);
    expect(await intentar(tx, 'confirmar_grupo_regla', datos, clave), 'repetir vuelve a pedir la vista').toMatchObject({ code: 'P0002' });
    // Con la empresa archivada tampoco se repite, ni siquiera la persona titular.
    await persona(tx);
    const otra = randomUUID();
    const [id] = await importar(tx, m.libro, varias(1));
    const nuevo = pedido(m.libro, (await listar(tx, m.libro))[0], [id]);
    await comando(tx, 'confirmar_grupo_regla', nuevo, otra);
    await tx`reset role`;
    await tx`update public.sujetos set archivado_en = now() where id = ${m.sujeto}`;
    await persona(tx);
    expect(await intentar(tx, 'confirmar_grupo_regla', nuevo, otra), 'empresa archivada').toMatchObject({ code: '42501' });
  }, [
    [confirmarGrupo, 'perform finperz_privado.exigir_persona_regla();', '', 'persona en tarea programada no confirma'],
    [confirmarGrupo, 'perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);', '', 'sin permiso no confirma'],
    [confirmarGrupo, "and public.tiene_permiso(sujeto_id, 'ver')", '', 'otro negocio no confirma'],
    ['public.listar_grupos_regla(uuid)', "and public.tiene_permiso(sujeto_id, 'ver')", '', 'otro negocio no ve los grupos'],
    ['public.propuestas_en_grupos_regla(uuid)', "and public.tiene_permiso(sujeto_id, 'ver')", '', 'otro negocio no ve cuáles son'],
    ['public.detalle_grupo_regla(uuid,uuid,uuid,text,uuid[])', "and public.tiene_permiso(sujeto_id, 'ver')", '', 'otro negocio no ve el detalle'],
    [ejecutar, "if p_operacion = 'confirmar_grupo_regla' then", 'if false then', 'repetir vuelve a pedir el permiso'],
    [ejecutar, "if p_operacion = 'confirmar_grupo_regla' then\n      perform finperz_privado.exigir_persona_regla();",
      "if p_operacion = 'confirmar_grupo_regla' then", 'repetir vuelve a pedir una persona'],
  ]);
}, 120_000);

test('#483 · Las funciones internas no se pueden llamar desde afuera (G5)', async () => {
  await conPostgres(async (bd) => {
    const filas = await bd`select p.proname, r.rol, has_function_privilege(r.rol, p.oid, 'execute') as puede from pg_proc p,
      unnest(array['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp']) r(rol)
      where p.proname in ('propuestas_grupos_regla', 'grupos_regla', 'confirmar_grupo_regla', 'listar_grupos_regla', 'detalle_grupo_regla',
        'tanda_grupo_regla', 'propuestas_en_grupos_regla')`;
    expect(filas).toHaveLength(35);
    expect(filas.filter((f) => f.puede).map((f) => `${f.proname} ${f.rol}`).sort()).toEqual(['detalle_grupo_regla authenticated',
      'listar_grupos_regla authenticated', 'propuestas_en_grupos_regla authenticated']);
  });
});

const actor = (sesion: Sesion): ActorOperacion => ({ id: sesion.id, contexto: { actor_tipo: 'persona', canal: 'app' }, confirmarSegundoFactor: async () => {} });

test('#483 · Por el motor: 120 de a 50, los destildados al final, y la lista de a uno sin repetidos', async () => {
  const sesion = await entrar(`motor-grupo-${randomUUID()}@example.com`, true);
  const { m, sueltos } = await conPostgres((bd) => bd.begin(async (tx) => {
    const m = await preparar(tx, sesion);
    // Mezclados por fecha: los del grupo caen en varias páginas de la lista.
    await importar(tx, m.libro, Array.from({ length: 120 }, (_, i) => ({ fecha: `2026-11-${10 + i % 9}` })));
    return { m, sueltos: await importar(tx, m.libro, Array.from({ length: 60 }, (_, i) => ({ comentario: 'Verduras', fecha: `2026-11-${10 + i % 9}` }))) };
  }));
  const quien = actor(sesion);
  const entera = await consultarBandeja(quien, m.libro, 'pendiente');
  expect(entera.propuestas).toHaveLength(180);
  expect(await consultarBandeja(quien, m.libro, 'pendiente', {})).toEqual(entera);
  const deAUno = await consultarBandeja(quien, m.libro, 'pendiente', { excluir_grupos_regla: true });
  expect(deAUno.propuestas.map((p) => p.id).sort()).toEqual([...sueltos].sort());
  expect(deAUno.pendientes_total).toBe(180);
  // De a una, para «Resolver aparte»: igual que en la lista de propuestas y solo dentro de su libro.
  expect(await consultarPropuesta(quien, m.libro, sueltos[0]))
    .toEqual((await listarPropuestas(quien, m.libro, 'pendiente')).find((p) => p.id === sueltos[0]));
  expect(await consultarPropuesta(quien, m.libro, randomUUID())).toBeNull();
  await expect(consultarPropuesta(actor(lector), m.libro, sueltos[0])).rejects.toMatchObject({ codigo: 'no_encontrado' });
  expect(() => consultarPropuesta(quien, 'x', sueltos[0])).toThrow('libro_id: debe ser un UUID válido.');
  const paginas = [];
  for (const pagina of [1, 2, 3]) paginas.push(await consultarBandeja(quien, m.libro, 'pendiente', { pagina, excluir_grupos_regla: true }));
  const total_paginas = Math.ceil(60 / TAMANO_PAGINA);
  for (const p of paginas) expect(p).toMatchObject({ total: 60, total_paginas, pendientes_total: 180 });
  expect(paginas.slice(0, total_paginas).flatMap((p) => p.propuestas)).toEqual(deAUno.propuestas);

  const [grupo, ...resto] = await listarGruposRegla(quien, m.libro);
  expect(resto).toEqual([]);
  expect(grupo).toMatchObject({ total_cantidad: 120, confirmables_cantidad: 120 });
  const cual = { libro_id: m.libro, regla_id: m.regla, contrapartida_id: m.cuenta, sentido: 'salida' as const };
  const primeros = await consultarGrupoRegla(quien, cual);
  expect(primeros).toMatchObject({ ...grupo, confirmables_total: 120, excluidos: [] });
  expect(primeros.confirmables).toHaveLength(50);
  const fechas = primeros.confirmables.map((c) => c.fecha);
  expect(fechas).toEqual([...fechas].sort().reverse());
  expect(primeros.confirmables[0]).toEqual({ id: expect.any(String), fecha: '2026-11-18', comentario: 'Bolsa de hielo', concepto: 'Compra de almacén',
    cuenta_origen_nombre: expect.any(String), importe_centavos: expect.stringMatching(/^\d+$/) });

  const elegidos = primeros.confirmables.map((c) => c.id);
  const destildados = elegidos.splice(0, 2);
  const clave = randomUUID();
  const datos = { ...cual, huella_grupo: primeros.huella_grupo, propuestas_ids: elegidos };
  const hecho = await confirmarGrupoRegla(quien, clave, datos);
  expect(hecho).toMatchObject({ confirmadas: 48, asientos: expect.any(Array) });
  expect(await confirmarGrupoRegla(quien, clave, datos)).toEqual(hecho);
  // Los 48 asientos salieron de una misma transacción de la base.
  expect(await conPostgres((bd) => bd`select count(*)::int as n, count(distinct xmin::text)::int as transacciones from public.asientos
    where id = any(${hecho.asientos.map((a) => a.asiento_id)})`)).toEqual([{ n: 48, transacciones: 1 }]);

  const segundos = await consultarGrupoRegla(quien, { ...cual, pospuestos: destildados });
  expect(segundos.confirmables_total).toBe(72);
  expect(segundos.confirmables.filter((c) => destildados.includes(c.id))).toEqual([]);
  await confirmarGrupoRegla(quien, randomUUID(), { ...cual, huella_grupo: segundos.huella_grupo, pospuestos: destildados, propuestas_ids: segundos.confirmables.map((c) => c.id) });
  const ultimos = await consultarGrupoRegla(quien, { ...cual, pospuestos: destildados });
  expect(ultimos.confirmables).toHaveLength(22);
  expect(new Set(ultimos.confirmables.slice(-2).map((c) => c.id))).toEqual(new Set(destildados));

  await expect(confirmarGrupoRegla(quien, randomUUID(), { ...datos, huella_grupo: primeros.huella_grupo })).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(listarGruposRegla(actor(lector), m.libro)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarGrupoRegla(quien, { ...cual, regla_id: randomUUID() })).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarBandeja(actor(lector), m.libro, 'pendiente', { excluir_grupos_regla: true })).rejects.toMatchObject({ codigo: 'no_encontrado' });
}, 60_000);

test('#483 · Por el motor: los frenados de un grupo tampoco se repiten en la lista de a uno', async () => {
  const sesion = await entrar(`frenados-grupo-${randomUUID()}@example.com`, true);
  const { m, frenados, sueltos } = await conPostgres((bd) => bd.begin(async (tx) => {
    const m = await preparar(tx, sesion);
    await importar(tx, m.libro, varias(3));
    const frenados = await importar(tx, m.libro, varias(2, { medio: 'Medio todavía sin cuenta' }));
    return { m, frenados, sueltos: await importar(tx, m.libro, varias(4, { comentario: 'Verduras' })) };
  }));
  const quien = actor(sesion);
  expect(await listarGruposRegla(quien, m.libro)).toMatchObject([{ total_cantidad: 5, confirmables_cantidad: 3, excluidos_cantidad: 2 }]);
  const todas = (await consultarBandeja(quien, m.libro, 'pendiente')).propuestas.map((p) => p.id);
  expect(todas).toHaveLength(9);
  expect(todas).toEqual(expect.arrayContaining(frenados));
  for (const pagina of [undefined, 1]) {
    const deAUno = await consultarBandeja(quien, m.libro, 'pendiente', { pagina, excluir_grupos_regla: true });
    expect(deAUno.propuestas.map((p) => p.id).sort()).toEqual([...sueltos].sort());
    expect(deAUno.pendientes_total).toBe(9);
  }
}, 30_000);

// La que confirma se frena en una barrera cuando ya tomó los movimientos; se espera a que la que aplica la regla quede detrás y recién ahí
// se suelta. Si el libro no se tomó primero, cada una tiene lo que la otra necesita y Postgres corta una con 40P01.
test('#483 · Confirmar y aplicar una regla a la vez no se traban entre sí (dos conexiones, G2)', async () => {
  const sesion = await entrar(`cruce-grupo-${randomUUID()}@example.com`, true);
  const { grupal, varias: sueltas, aplicar } = await conPostgres((bd) => bd.begin(async (tx) => {
    const m = await preparar(tx, sesion);
    const ids = await importar(tx, m.libro, varias(3));
    const [grupo] = await listar(tx, m.libro);
    // Otra regla que también alcanza a los tres: aplicarla compite por el mismo libro y los mismos movimientos.
    const [muestra] = await importar(tx, m.libro, [{ comentario: 'Bolsa de papel' }]);
    const { respuesta } = await comando<{ regla_id: string; vista_previa: { cantidad: number; huella_pendientes: string } }>(tx, 'corregir_propuesta', {
      propuesta_id: muestra, contrapartida_id: m.otra, campo_regla_fudo: 'comentario', ensenar_regla: 'bolsa', confirmar: true,
    });
    expect(respuesta.vista_previa.cantidad).toBe(3);
    return { grupal: pedido(m.libro, grupo, ids), varias: { libro_id: m.libro, propuestas: ids },
      aplicar: { libro_id: m.libro, regla_id: respuesta.regla_id, huella_pendientes: respuesta.vista_previa.huella_pendientes } };
  }));
  // Cada una corre en su propia conexión y al final se deshace: el mismo armado sirve para todos los casos.
  const correr = (operacion: string, datos: object, alInicio: (tx: TransaccionPrueba, pid: number) => Promise<unknown>) => conPostgres((bd) => bd.begin(async (tx) => {
    await alInicio(tx, (await tx<{ pid: number }[]>`select pg_backend_pid() as pid`)[0].pid);
    await persona(tx, sesion);
    await comando(tx, operacion, datos);
    throw new Error('deshacer');
  })).catch((e: { code?: string; message: string }) => e.code ?? e.message);

  const cruzar = (operacion: string, datos: object, barrera: [string, string], sabotaje?: [string, string]) => conPostgres(async (control) => {
    const frenada = (pid: () => number, por: () => number | null, mensaje: string) => expect.poll(async () => (await control`
      select exists (select 1 from pg_stat_activity where pid = ${pid()} and wait_event_type = 'Lock'
        and (${por()}::int is null or ${por()}::int = any(pg_blocking_pids(pid)))) as espera`)[0].espera, { timeout: 8000, message: mensaje }).toBe(true);
    let pidConfirma = 0;
    let pidAplica = 0;
    const lanzadas: Promise<string>[] = [];
    await control`select pg_advisory_lock(483483::bigint)`;
    try {
      lanzadas.push(correr(operacion, datos, async (tx, pid) => {
        await mutar(tx, barrera[0], barrera[1], `${barrera[1]}\n  perform pg_advisory_xact_lock(483483::bigint);`);
        if (sabotaje) await mutar(tx, sabotaje[0], sabotaje[1], sabotaje[1].replace(' for no key update', ''));
        pidConfirma = pid;
      }));
      await frenada(() => pidConfirma, () => null, 'la que confirma tiene que llegar a la barrera');
      lanzadas.push(correr('aplicar_regla_pendientes', aplicar, async (_tx, pid) => { pidAplica = pid; }));
      await frenada(() => pidAplica, () => pidConfirma, 'la que aplica tiene que quedar detrás');
    } finally {
      await control`select pg_advisory_unlock(483483::bigint)`;
      await Promise.all(lanzadas);
    }
    return Promise.all(lanzadas);
  });
  const enVarias: [string, string] = [confirmarVarias, 'and id = any(v_ids) order by id for update;'];
  const enGrupo: [string, string] = [confirmarGrupo, 'and asiento_id is null)) order by id for update;'];
  const libroPrimero = "and public.tiene_permiso(sujeto_id, 'ver') for no key update;";
  expect(await cruzar('confirmar_propuestas', sueltas, enVarias)).toEqual(['deshacer', 'deshacer']);
  expect(await cruzar('confirmar_grupo_regla', grupal, enGrupo)).toEqual(['deshacer', 'deshacer']);
  // Controles negativos: sin tomar el libro primero, vuelve la traba.
  expect(await cruzar('confirmar_propuestas', sueltas, enVarias, [confirmarVarias, libroPrimero])).toContain('40P01');
  expect(await cruzar('confirmar_grupo_regla', grupal, enGrupo, [confirmarGrupo, libroPrimero])).toContain('40P01');
}, 60_000);
