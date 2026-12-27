// #304 · Plan de cuentas: un rubro con cuentas activas debajo no se desactiva. Datos inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PATCH as desactivarCuentaApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
import { POST as reactivarCuentaApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/reactivar/route';
import { POST as crearSubcuentaRoute } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { PATCH as cambiarFiscalApi } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  ejecutarComando, UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
type Tx = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
const enRojo = { name: 'AssertionError' };
const MENSAJE_RUBRO = 'Tiene cuentas activas adentro. Desactivá primero esas cuentas.';
const MIGRACION = readFileSync(
  new URL('../../supabase/migrations/20261225100000_plan_cuentas_rubro_con_cuentas.sql', import.meta.url), 'utf8',
);
const MIGRACION_SIN_TRANSACCION = MIGRACION.replace(/^\s*begin;\s*$/m, '').replace(/^\s*commit;\s*$/m, '');

let dueno: Sesion;
let actorDueno: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`rubro-dueno-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
}, 90_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave = randomUUID()) {
  return ejecutarComando(actor, comando, clave, datos) as Promise<T>;
}

function cuitInventado() {
  for (let intento = 0; intento < 100; intento += 1) {
    const base = '20' + String(10000000 + Math.floor(Math.random() * 90000000));
    const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
    const resto = 11 - ([...base].reduce((suma, d, i) => suma + Number(d) * pesos[i]!, 0) % 11);
    if (resto !== 10) return `${base}${resto === 11 ? 0 : resto}`;
  }
  throw new Error('No se pudo inventar un CUIT de prueba');
}

async function crearLibro(nombre = `Café Rubro ${randomUUID().slice(0, 8)}`, cuit = '20123456786') {
  const { id: sujeto } = await op<{ id: string }>(actorDueno, 'crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${fila.id}/cuentas`, 'POST'), contexto(fila.id)), 201);
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${fila.id}`);
  return { sujeto, libro: fila.id, cuentas: Object.fromEntries(filas.map((c) => [c.codigo, c.id])) as Record<string, string> };
}

async function crearPersonal() {
  const persona = await entrar(`rubro-personal-${randomUUID()}@example.com`, true);
  const actor = await UsuarioAutenticado.desdeToken(persona.token, 'app');
  await op(actor, 'responder_vos', { nombre: 'Persona Personal Inventada #304' });
  await op(actor, 'responder_finanzas', {
    lleva_finanzas_personales: true,
    cuentas_personales: [{ tipo: 'banco', nombre: 'Banco Personal Inventado #304' }],
    uso_mixto: [],
  });
  const init = await op<{ libro_id: string }>(actor, 'inicializar_mis_finanzas', {});
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${init.libro_id}`);
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string; activa: boolean }[]>`
    select id, codigo, activa from public.cuentas where libro_id = ${init.libro_id}`);
  return {
    persona, actor, libro: init.libro_id,
    cuentas: Object.fromEntries(filas.map((c) => [c.codigo, c.id])) as Record<string, string>,
  };
}

function desactivarApi(sesion: Sesion, libro: string, cuenta: string, clave = randomUUID()) {
  return desactivarCuentaApi(solicitud(sesion.token, `/libros/${libro}/cuentas/${cuenta}`, 'PATCH', undefined, clave),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

function reactivarApi(sesion: Sesion, libro: string, cuenta: string) {
  return reactivarCuentaApi(solicitud(sesion.token, `/libros/${libro}/cuentas/${cuenta}/reactivar`, 'POST'),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

function crearSubcuentaApi(sesion: Sesion, cuenta: string, nombre: string) {
  return crearSubcuentaRoute(solicitud(sesion.token, `/cuentas/${cuenta}/subcuentas`, 'POST', { nombre }),
    { params: Promise.resolve({ id: cuenta }) });
}

async function hijosActivosDe(libro: string, filtro: string) {
  return conPostgres((bd) => bd<{ id: string; codigo: string; activa: boolean }[]>`
    select id, codigo, activa from public.cuentas
    where libro_id = ${libro} and (codigo = ${filtro} or starts_with(codigo, ${`${filtro}.`}))
    order by codigo`);
}

async function deactivarOk(sesion: Sesion, libro: string, cuenta: string) {
  await conEstado(desactivarApi(sesion, libro, cuenta), 200);
}

async function cambiarFuncion(tx: Tx, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`
    select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

async function deactivarHijasCon(sesion: Sesion, libro: string, rubro: string) {
  const hijas = (await hijosActivosDe(libro, rubro)).filter((c) => c.codigo !== rubro && c.activa);
  for (const hija of hijas) await deactivarOk(sesion, libro, hija.id);
}

function deactivarHijas(libro: string, rubro: string) {
  return deactivarHijasCon(dueno, libro, rubro);
}

async function esperarBloqueo(pid: number) {
  await expect.poll(async () => conPostgres(async (bd) => {
    const [{ n }] = await bd<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))`;
    return n;
  }), { timeout: 10_000 }).toBeGreaterThan(0);
}

async function carrera(
  orden: 'desactivar_primero' | 'activar_primero',
  rubro: string,
  operacion: (tx: Tx) => Promise<unknown>,
) {
  let soltar!: () => void;
  const espera = new Promise<void>((r) => { soltar = r; });
  let lista!: () => void;
  const esperaLista = new Promise<void>((r) => { lista = r; });
  let pidA = 0;
  const tareaA = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pidA = pid;
    if (orden === 'desactivar_primero') await tx`update public.cuentas set activa = false where id = ${rubro}`;
    else await operacion(tx as Tx);
    lista();
    await espera;
  })).then(() => ({ ok: true as const }), (error: unknown) => ({ ok: false as const, error }));
  await esperaLista;

  const tareaB = conPostgres((bd) => bd.begin(async (tx) => {
    if (orden === 'desactivar_primero') await operacion(tx as Tx);
    else await tx`update public.cuentas set activa = false where id = ${rubro}`;
  })).then(() => ({ ok: true as const }), (error: unknown) => ({ ok: false as const, error }));
  await esperarBloqueo(pidA);
  soltar();
  return { a: await tareaA, b: await tareaB };
}

test('un rubro con cuentas activas directas o anidadas no se desactiva: API, tabla y sin auditoría; control negativo', async () => {
  const { sujeto, libro, cuentas } = await crearLibro();
  expect(cuentas['5.3']).toBeTruthy();
  expect(cuentas['1.1']).toBeTruthy();
  expect(cuentas['1.1.01.01']).toBeTruthy();

  for (const codigo of ['5.3', '1.1'] as const) {
    const cuenta = cuentas[codigo];
    const rechazo = await conEstado(desactivarApi(dueno, libro, cuenta), 409);
    expect(rechazo.error).toBe(MENSAJE_RUBRO);
    const [fila] = await conPostgres((bd) => bd<{ activa: boolean }[]>`
      select activa from public.cuentas where id = ${cuenta}`);
    expect(fila.activa, codigo).toBe(true);
  }
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.auditoria
    where sujeto_id = ${sujeto} and accion = 'desactivar_cuenta'
      and detalle->>'cuenta_id' in (${cuentas['5.3']}, ${cuentas['1.1']})`)).toEqual([{ n: 0 }]);

  const directa = (tx: Tx, codigo: keyof typeof cuentas) => tx.savepoint((sp) => sp`
    update public.cuentas set activa = false where id = ${cuentas[codigo]}`);
  await enTransaccionDePrueba(async (tx) => {
    await expect(directa(tx, '5.3')).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'cuenta_con_subcuentas_activas', message: MENSAJE_RUBRO,
    });
    await expect(directa(tx, '1.1')).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'cuenta_con_subcuentas_activas', message: MENSAJE_RUBRO,
    });
  });

  // Control negativo: sin la regla, desactivar el rubro con cuentas activas pasa y la prueba queda en rojo.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_con_subcuentas_activas`;
    await expect((async () => {
      await expect(directa(tx, '5.3')).rejects.toMatchObject({
        code: 'FZ409', constraint_name: 'cuenta_con_subcuentas_activas',
      });
    })()).rejects.toMatchObject(enRojo);
  });
});

test('un padre inactivo de otro libro se rechaza por la regla existente y no se bloquea ni nombra la cuenta ajena', async () => {
  const propio = await crearLibro('Café Libro Propio #304');
  const ajeno = await crearLibro('Café Libro Ajeno #304');
  const padreAjeno = ajeno.cuentas['1.1.02'];
  await deactivarOk(dueno, ajeno.libro, padreAjeno);
  const [cuentaAjena] = await conPostgres((bd) => bd<{ id: string; codigo: string; nombre: string }[]>`
    select id, codigo, nombre from public.cuentas where id = ${padreAjeno}`);
  expect(cuentaAjena).toMatchObject({ codigo: '1.1.02', nombre: 'Inversiones de corto plazo' });

  const intentar = (tx: Tx) => tx.savepoint((sp) => sp`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select ${propio.libro}, c.id, c.codigo || '.50', 'Hija bajo padre ajeno inventada #304', c.tipo, c.naturaleza, 'ARS'
    from public.cuentas c where c.id = ${cuentaAjena.id}`);
  const comprobar = async (tx: Tx) => {
    const error = await intentar(tx).then(() => null, (e: unknown) => e) as { code?: string; message?: string } | null;
    expect(error, 'el padre de otro libro se rechaza').not.toBeNull();
    expect(error!.code).toMatch(/^(23503|23514)$/);
    expect(error!.message).not.toContain(cuentaAjena.codigo);
    expect(error!.message).not.toContain(cuentaAjena.nombre);
    expect(error!.message).not.toContain('cuenta de arriba');
  };
  await enTransaccionDePrueba(comprobar);

  // Control negativo: sin filtrar por libro, el trigger encontraba al padre ajeno inactivo y lo nombraba.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_ancestros_activos()',
      'where id = v_actual and libro_id = new.libro_id for share', 'where id = v_actual for share');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('rubro con todas sus cuentas desactivadas o sin cuentas se desactiva; la baja conjunta de rubro e hijas pasa', async () => {
  const { libro, cuentas } = await crearLibro();
  const hijos = await hijosActivosDe(libro, '5.4');
  expect(hijos.filter((c) => c.codigo !== '5.4' && c.activa).length).toBeGreaterThan(0);
  await deactivarHijas(libro, '5.4');
  await deactivarOk(dueno, libro, cuentas['5.4']);
  expect((await conPostgres((bd) => bd<{ activa: boolean }[]>`
    select activa from public.cuentas where id = ${cuentas['5.4']}`))[0].activa).toBe(false);
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.auditoria
    where detalle->>'libro_id' = ${libro} and accion = 'desactivar_cuenta'
      and detalle->>'cuenta_id' = ${cuentas['5.4']}`)).toEqual([{ n: 1 }]);

  await deactivarOk(dueno, libro, cuentas['1.1.02']);
  expect((await conPostgres((bd) => bd<{ activa: boolean }[]>`
    select activa from public.cuentas where id = ${cuentas['1.1.02']}`))[0].activa).toBe(false);

  // Como en socios (el flujo real de socios lo cubre tests/garantias/socios-cuestionario.test.ts):
  // un solo UPDATE desactiva el rubro y sus cuentas; el AFTER ve el estado final del statement.
  const otro = await crearLibro('Café Baja Conjunta Inventado');
  const antes = (await hijosActivosDe(otro.libro, '5.4')).filter((c) => c.activa);
  expect(antes.length).toBeGreaterThan(1);
  await conPostgres((bd) => bd`
    update public.cuentas set activa = false
    where libro_id = ${otro.libro} and (codigo = '5.4' or starts_with(codigo, '5.4.'))`);
  const despues = await hijosActivosDe(otro.libro, '5.4');
  expect(despues.every((c) => !c.activa)).toBe(true);
});

test('alta y reactivación bajo un rubro inactivo se rechazan, también en libros personales; control negativo', async () => {
  const { libro, cuentas } = await crearLibro();
  const rubro = cuentas['5.4'];
  const hija = await op<{ id: string; codigo: string }>(actorDueno, 'crear_cuenta', {
    cuenta_id: rubro, nombre: 'Subcuenta reactivable inventada #304',
  });
  await deactivarOk(dueno, libro, hija.id);
  await deactivarHijas(libro, '5.4');
  await deactivarOk(dueno, libro, rubro);

  const alta = await conEstado(crearSubcuentaApi(dueno, rubro, 'Hija nueva inventada #304'), 409);
  expect(alta.error).toContain('está desactivada: no admite subcuentas nuevas.');

  const insertarActiva = (tx: Tx) => tx.savepoint((sp) => sp`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select c.libro_id, c.id, '5.4.50', 'Hija nueva inventada #304', c.tipo, c.naturaleza, 'ARS'
    from public.cuentas c where c.id = ${rubro}`);
  const reactivarDirecto = (tx: Tx) => tx.savepoint((sp) => sp`
    update public.cuentas set activa = true where id = ${hija.id}`);

  await enTransaccionDePrueba(async (tx) => {
    await expect(insertarActiva(tx)).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'cuenta_padre_inactiva', message: expect.stringContaining('cuenta de arriba'),
    });
    await expect(reactivarDirecto(tx)).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'cuenta_ancestro_inactivo', message: expect.stringContaining('cuenta de arriba'),
    });
  });
  const rechazoReactivar = await conEstado(reactivarApi(dueno, libro, hija.id), 409);
  expect(rechazoReactivar.error).toContain('cuenta de arriba');
  expect((await conPostgres((bd) => bd<{ activa: boolean }[]>`
    select activa from public.cuentas where id = ${hija.id}`))[0].activa).toBe(false);

  // Control negativo: sin el trigger de altas, la escritura directa deja una cuenta activa bajo un rubro inactivo.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_sin_ancestros_inactivos`;
    await expect((async () => {
      await expect(insertarActiva(tx)).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_padre_inactiva' });
    })()).rejects.toMatchObject(enRojo);
  });

  // Libro personal: mismo rechazo y el alta por tipo también queda cubierta por el trigger.
  const personal = await crearPersonal();
  expect((await conEstado(desactivarApi(personal.persona, personal.libro, personal.cuentas['5.1']), 409)).error)
    .toBe(MENSAJE_RUBRO);
  await deactivarHijasCon(personal.persona, personal.libro, '1.1.01.03');
  await deactivarOk(personal.persona, personal.libro, personal.cuentas['1.1.01.03']);
  await expect(op(personal.actor, 'crear_cuenta_personal', {
    libro_id: personal.libro, tipo_cuenta: 'billetera_personal', nombre: 'Billetera nueva inventada #304',
  })).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('cuenta de arriba') });
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.cuentas
    where libro_id = ${personal.libro} and nombre = 'Billetera nueva inventada #304'`)).toEqual([{ n: 0 }]);
});

test('dos sesiones: desactivar el rubro y crear o reactivar una cuenta debajo no dejan el rubro inactivo con cuenta activa', async () => {
  for (const orden of ['desactivar_primero', 'activar_primero'] as const) {
    const crear = await crearLibro(`Café Carrera Alta ${orden}`);
    const rubroAlta = crear.cuentas['5.4'];
    await deactivarHijas(crear.libro, '5.4');
    const alta = await carrera(orden, rubroAlta, (tx) => tx`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select c.libro_id, c.id, '5.4.50', 'Hija en carrera inventada #304', c.tipo, c.naturaleza, 'ARS'
      from public.cuentas c where c.id = ${rubroAlta}`);
    if (orden === 'desactivar_primero') {
      expect(alta.a.ok).toBe(true);
      expect(alta.b).toMatchObject({
        ok: false, error: { code: 'FZ409', constraint_name: 'cuenta_padre_inactiva' },
      });
      const filas = await hijosActivosDe(crear.libro, '5.4');
      expect(filas.find((c) => c.id === rubroAlta)?.activa).toBe(false);
      expect(filas.filter((c) => c.activa)).toEqual([]);
    } else {
      expect(alta.a.ok).toBe(true);
      expect(alta.b).toMatchObject({
        ok: false, error: { code: 'FZ409', constraint_name: 'cuenta_con_subcuentas_activas' },
      });
      const filas = await hijosActivosDe(crear.libro, '5.4');
      expect(filas.find((c) => c.id === rubroAlta)?.activa).toBe(true);
      expect(filas.filter((c) => c.codigo === '5.4.50' && c.activa)).toHaveLength(1);
    }

    const reagendar = await crearLibro(`Café Carrera Reactivar ${orden}`);
    const rubroReactivar = reagendar.cuentas['5.4'];
    const hija = await op<{ id: string }>(actorDueno, 'crear_cuenta', {
      cuenta_id: rubroReactivar, nombre: 'Hija a reactivar en carrera #304',
    });
    await deactivarOk(dueno, reagendar.libro, hija.id);
    await deactivarHijas(reagendar.libro, '5.4');
    const reactivar = await carrera(orden, rubroReactivar, (tx) => tx`
      update public.cuentas set activa = true where id = ${hija.id}`);
    if (orden === 'desactivar_primero') {
      expect(reactivar.a.ok).toBe(true);
      expect(reactivar.b).toMatchObject({
        ok: false, error: { code: 'FZ409', constraint_name: 'cuenta_ancestro_inactivo' },
      });
      const filas = await hijosActivosDe(reagendar.libro, '5.4');
      expect(filas.find((c) => c.id === rubroReactivar)?.activa).toBe(false);
      expect(filas.find((c) => c.id === hija.id)?.activa).toBe(false);
    } else {
      expect(reactivar.a.ok).toBe(true);
      expect(reactivar.b).toMatchObject({
        ok: false, error: { code: 'FZ409', constraint_name: 'cuenta_con_subcuentas_activas' },
      });
      const filas = await hijosActivosDe(reagendar.libro, '5.4');
      expect(filas.find((c) => c.id === rubroReactivar)?.activa).toBe(true);
      expect(filas.find((c) => c.id === hija.id)?.activa).toBe(true);
    }
  }
}, 60_000);

test('condición fiscal: el cambio de vigencia no toca las cuentas y después permite reactivar las de IVA', async () => {
  const { sujeto, libro, cuentas } = await crearLibro('Café Condición Fiscal Inventado', cuitInventado());
  const iva = cuentas['1.1.05.04'];
  const antes = await conPostgres((bd) => bd<{ id: string; activa: boolean }[]>`
    select id, activa from public.cuentas where libro_id = ${libro} order by id`);
  expect(antes.find((c) => c.id === iva)?.activa).toBe(false);
  await conEstado(cambiarFiscalApi(solicitud(dueno.token, `/sujetos/${sujeto}`, 'PATCH', {
    condicion: 'responsable_inscripto', desde: '2026-02-01',
  }), contexto(sujeto)), 200);
  expect(await conPostgres((bd) => bd<{ id: string; activa: boolean }[]>`
    select id, activa from public.cuentas where libro_id = ${libro} order by id`)).toEqual(antes);
  await conEstado(reactivarApi(dueno, libro, iva), 200);
  expect((await conPostgres((bd) => bd<{ activa: boolean }[]>`
    select activa from public.cuentas where id = ${iva}`))[0].activa).toBe(true);
  await deactivarOk(dueno, libro, iva);
  expect((await conPostgres((bd) => bd<{ activa: boolean }[]>`
    select activa from public.cuentas where id = ${iva}`))[0].activa).toBe(false);
});

test('la migración se aplica sobre un rubro ya inactivo con cuentas activas y no corrige ni falla', async () => {
  expect('20261225100000_plan_cuentas_rubro_con_cuentas.sql' > '20261225090000_menu_plan_cuentas.sql').toBe(true);
  const { libro, cuentas } = await crearLibro();
  const rubro = cuentas['5.4'];
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`alter table public.cuentas disable trigger cuentas_con_subcuentas_activas`;
    await tx`alter table public.cuentas disable trigger cuentas_sin_ancestros_inactivos`;
    await tx`update public.cuentas set activa = false where id = ${rubro}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    const hijasAntes = await tx<{ id: string; codigo: string; activa: boolean }[]>`
      select id, codigo, activa from public.cuentas
      where libro_id = ${libro} and (codigo = '5.4' or starts_with(codigo, '5.4.')) order by codigo`;
    expect(hijasAntes.find((c) => c.id === rubro)?.activa).toBe(false);
    expect(hijasAntes.filter((c) => c.codigo !== '5.4' && c.activa).length).toBeGreaterThan(0);

    await tx`drop trigger cuentas_con_subcuentas_activas on public.cuentas`;
    await tx`drop trigger cuentas_sin_ancestros_inactivos on public.cuentas`;
    await tx`drop function finperz_privado.verificar_subcuentas_al_desactivar()`;
    await tx`drop function finperz_privado.verificar_ancestros_activos()`;
    await tx.unsafe(MIGRACION_SIN_TRANSACCION);

    const hijasDespues = await tx<{ id: string; codigo: string; activa: boolean }[]>`
      select id, codigo, activa from public.cuentas
      where libro_id = ${libro} and (codigo = '5.4' or starts_with(codigo, '5.4.')) order by codigo`;
    expect(hijasDespues).toEqual(hijasAntes);
    expect(await tx<{ tgname: string }[]>`
      select tgname from pg_trigger
      where tgrelid = 'public.cuentas'::regclass
        and tgname in ('cuentas_con_subcuentas_activas', 'cuentas_sin_ancestros_inactivos')
      order by tgname`).toEqual([{ tgname: 'cuentas_con_subcuentas_activas' }, { tgname: 'cuentas_sin_ancestros_inactivos' }]);
  });
});
