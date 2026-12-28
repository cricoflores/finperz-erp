// R1-A2 (#95): plan base inmutable, cuentas propias y billeteras de Mercado Pago. Todos los datos son inventados.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { PUT as renombrar } from '../../apps/web/app/api/v1/cuentas/[id]/nombre/route';
import { POST as crearSubcuenta } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { GET as listarBilleteras, PUT as configurarBilletera } from '../../apps/web/app/api/v1/libros/[id]/billeteras-mp/route';
import { POST as crearPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { DELETE as borrarCuenta, GET as detalleCuenta } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
import { GET as saldo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/saldo/route';
import { GET as cuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as confirmar } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { PATCH as corregir } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

beforeAll(prepararMotor);
afterAll(liberarMotor);

const fecha = '2026-02-10';
// Sin la defensa, la prueba falla por su propia aserción (no por otro error de la base).
const enRojo = { name: 'AssertionError' };
type Cuenta = { id: string; codigo: string; nombre: string; imputable: boolean };

async function libroNuevo() {
  const persona = await entrar(`plan-base-${randomUUID()}@example.com`, true);
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(persona.token, '/sujetos', 'POST', {
    nombre: 'Bar Inventado', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201);
  const vista = await conEstado(verSujeto(solicitud(persona.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = vista.libros[0].id as string;
  await conEstado(cargarPlan(solicitud(persona.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  return { persona, sujeto: sujeto as string, libro };
}

async function plan(persona: Sesion, libro: string): Promise<Cuenta[]> {
  return conEstado(cuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200);
}

async function cuentaDe(persona: Sesion, libro: string, codigo: string) {
  const cuenta = (await plan(persona, libro)).find((c) => c.codigo === codigo);
  expect(cuenta, codigo).toBeDefined();
  return cuenta!.id;
}

function crear(persona: Sesion, padre: string, nombre: string, clave = randomUUID(), moneda?: 'ARS' | 'USD') {
  return crearSubcuenta(solicitud(persona.token, `/cuentas/${padre}/subcuentas`, 'POST', {
    nombre, ...(moneda && { moneda }),
  }, clave), contexto(padre));
}

function altaPorTipo(persona: Sesion, libro: string, datos: object, clave = randomUUID()) {
  return crearPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', datos, clave), contexto(libro));
}

function detalle(persona: Sesion, libro: string, cuenta: string) {
  return detalleCuenta(solicitud(persona.token, `/libros/${libro}/cuentas/${cuenta}`),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

function verSaldo(persona: Sesion, libro: string, cuenta: string) {
  return saldo(solicitud(persona.token, `/libros/${libro}/cuentas/${cuenta}/saldo?fecha=2026-12-31`),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

function asiento(persona: Sesion, libro: string, renglones: object[]) {
  return registrar(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha, tipo: 'manual', motivo: 'Movimiento inventado', renglones,
  }), contexto(libro));
}

function billetera(persona: Sesion, libro: string, datos: object, clave = randomUUID()) {
  return configurarBilletera(solicitud(persona.token, `/libros/${libro}/billeteras-mp`, 'PUT', datos, clave), contexto(libro));
}

// En R1 importar_creditos_mp queda oculta en API/MCP/ejecutar_comando (Criterio 6 #86), pero el código SQL
// permanece reservado para R2; este helper verifica esa función interna directamente.
async function reporte(persona: Sesion, libro: string, prefijo: string, importes: string[], billeteraId?: string) {
  const filas = importes.map((importe, i) => ({
    operacion_id: `${prefijo}-${i + 1}`, fecha, punto_venta: 'caja-inventada', referencia_pedido: null, importe,
  }));
  const payload = {
    nombre_archivo: `reporte-${prefijo}.json`,
    huella: createHash('sha256').update(JSON.stringify(filas)).digest('hex'),
    ...(billeteraId && { billetera_id: billeteraId }),
    filas,
  };
  try {
    const cuerpo = await conPostgres((bd) => bd.begin(async (tx) => {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
      await tx`reset role`;
      const [{ r }] = await tx<{ r: Record<string, unknown> }[]>`
        select finperz_privado.importar_creditos_mp(${libro}::uuid, ${JSON.stringify(payload)}::text::jsonb) as r`;
      return r;
    }));
    return new Response(JSON.stringify(cuerpo), { status: 201, headers: { 'content-type': 'application/json' } });
  } catch (err: unknown) {
    const code = err instanceof Error && 'code' in err ? String(err.code) : '';
    const message = err instanceof Error ? err.message : 'Error';
    const status = code === 'FZ409' ? 409 : code === 'FZ400' ? 400 : 500;
    return new Response(JSON.stringify({ error: message }), { status, headers: { 'content-type': 'application/json' } });
  }
}

async function propuestasDe(persona: Sesion, libro: string, importacion: string) {
  const todas = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas`), contexto(libro)), 200);
  return (todas as { id: string; importacion_id: string; cuenta_origen_id: string; contrapartida_id: string }[])
    .filter((p) => p.importacion_id === importacion);
}

async function enSql(tx: TransaccionPrueba, comando: string, datos: object) {
  return tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

test('un libro nuevo trae todo el plan base marcado, con su nombre original y sin cuentas de ejemplo', async () => {
  const { persona, libro } = await libroNuevo();
  await conPostgres(async (bd) => {
    const marcadas = await bd`select c.codigo, c.es_base, c.nombre_original, c.subcuentas, c.rol, p.nombre, p.subcuentas as del_plan, p.rol as rol_plan
      from public.cuentas c left join finperz_privado.plan_base p on p.plan = 'negocio' and p.codigo = c.codigo
      where c.libro_id = ${libro} order by c.codigo`;
    const semilla = await bd`select codigo from finperz_privado.plan_base
      where plan = 'negocio' and (semilla or rol = 'retiros_titular') order by codigo`;
    expect(marcadas.map(({ codigo }) => codigo)).toEqual(semilla.map(({ codigo }) => codigo));
    for (const cuenta of marcadas) {
      expect(cuenta, cuenta.codigo).toMatchObject({
        es_base: true, nombre_original: cuenta.nombre, subcuentas: cuenta.del_plan, rol: cuenta.rol_plan,
      });
    }
    expect(marcadas.filter(({ nombre }) => /\(ejemplo\)/i.test(nombre))).toHaveLength(0);
    expect(marcadas.filter(({ codigo }) => codigo.startsWith('1.1.01.03.'))).toHaveLength(0);
    expect((await bd`select codigo from finperz_privado.plan_base
      where plan = 'negocio' and codigo in ('1.1.01.01', '4.1.01', '4.1.02', '2.1.06.01', '5.6.02') and subcuentas = 'no'`)).toHaveLength(5);
  });
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  expect(await conEstado(detalle(persona, libro, caja), 200)).toMatchObject({
    codigo: '1.1.01.01', nombre: 'Efectivo en poder (caja)', nombre_original: 'Efectivo en poder (caja)', es_base: true, admite_subcuentas: false,
  });
});

test('un libro existente queda marcado por código con la sentencia de la migración', async () => {
  const { libro } = await libroNuevo();
  const migracion = readFileSync(new URL('../../supabase/migrations/20261208120000_plan_base_cuentas_propias.sql', import.meta.url), 'utf8');
  const marcar = /update public\.cuentas c\s+set es_base = true[^;]+;/.exec(migracion)?.[0];
  expect(marcar, 'sentencia de marcado en la migración').toBeDefined();
  await enTransaccionDePrueba(async (tx) => {
    // Simula un libro anterior a la migración: sin marcas y con una cuenta propia que no es del plan.
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set es_base = false, nombre_original = null, subcuentas = null, es_minima = false where libro_id = ${libro}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    await tx`alter table public.cuentas disable trigger cuentas_plan_base`;
    await tx`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '5.3.50', 'Gasto propio anterior', 'egreso', 'deudora', 'ARS'
      from public.cuentas where libro_id = ${libro} and codigo = '5.3'`;
    await tx`alter table public.cuentas enable trigger cuentas_plan_base`;
    await tx`update public.cuentas set nombre = 'Caja del salón' where libro_id = ${libro} and codigo = '1.1.01.01'`;
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx.unsafe(marcar!.replace('where p.codigo = c.codigo', "where p.plan = 'negocio' and p.codigo = c.codigo"));
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    const filas = await tx`select codigo, es_base, nombre, nombre_original from public.cuentas where libro_id = ${libro}`;
    expect(filas.filter(({ es_base }) => !es_base).map(({ codigo }) => codigo)).toEqual(['5.3.50']);
    expect(filas.find(({ codigo }) => codigo === '1.1.01.01')).toMatchObject({ nombre: 'Caja del salón', nombre_original: 'Efectivo en poder (caja)' });
  });
});

test('en una cuenta base, cambiar código, padre o tipo, o borrarla, da 409; sin el bloqueo, la prueba se pone en rojo', async () => {
  const { persona, libro } = await libroNuevo();
  const alquiler = await cuentaDe(persona, libro, '5.3.01');
  const respuesta = await conEstado(borrarCuenta(solicitud(persona.token, `/libros/${libro}/cuentas/${alquiler}`, 'DELETE'),
    { params: Promise.resolve({ id: libro, cuentaId: alquiler }) }), 409);
  expect(respuesta.error).toContain('plan base');
  const intentos = {
    codigo: (tx: TransaccionPrueba) => tx`update public.cuentas set codigo = '5.3.99' where id = ${alquiler}`,
    padre: (tx: TransaccionPrueba) => tx`update public.cuentas set padre_id = (
      select id from public.cuentas where libro_id = ${libro} and codigo = '5.2') where id = ${alquiler}`,
    tipo: (tx: TransaccionPrueba) => tx`update public.cuentas set tipo = 'pasivo' where id = ${alquiler}`,
    borrar: (tx: TransaccionPrueba) => tx`delete from public.cuentas where id = ${alquiler}`,
  };
  const comprobar = (intento: (tx: TransaccionPrueba) => Promise<unknown>) => async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => intento(sp)), 'bloqueo de la base')
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_base_inmutables' });
  };
  for (const intento of Object.values(intentos)) {
    await enTransaccionDePrueba(comprobar(intento));
    await enTransaccionDePrueba(async (tx) => {
      await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
      await expect(comprobar(intento)(tx)).rejects.toMatchObject(enRojo);
    });
  }
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set es_base = false where id = ${alquiler}`))
      .rejects.toMatchObject({ code: 'FZ409' });
    // Un código del plan base solo entra bajo su padre del plan.
    await expect(tx.savepoint((sp) => sp`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '1.1.01.50', 'Propia libre', 'activo', 'deudora', 'ARS' from public.cuentas where libro_id = ${libro} and codigo = '1.1.01'`))
      .resolves.toBeDefined();
    await tx`delete from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.50'`;
    await expect(tx.savepoint((sp) => sp`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '1.1.01.01.50', 'Mal ubicada', 'activo', 'deudora', 'ARS' from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.01'`))
      .rejects.toMatchObject({ code: 'FZ409' });
  });
});

test('renombrar una cuenta base queda auditado, conserva código y asientos, y el detalle muestra los dos nombres', async () => {
  const { persona, libro, sujeto } = await libroNuevo();
  const varios = await cuentaDe(persona, libro, '5.3.07');
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  await conEstado(asiento(persona, libro, [{ cuenta_id: varios, debe: '12,34' }, { cuenta_id: caja, haber: '12,34' }]), 201);
  const antes = await conPostgres((bd) => bd`select * from public.renglones where cuenta_id = ${varios}`);
  const nombre = (cuenta: string, datos: object, clave = randomUUID()) => renombrar(
    solicitud(persona.token, `/cuentas/${cuenta}/nombre`, 'PUT', datos, clave), contexto(cuenta));
  expect(await conEstado(nombre(varios, { nombre: 'Gastos menores del local' }), 200)).toMatchObject({
    codigo: '5.3.07', nombre: 'Gastos menores del local', nombre_original: 'Gastos varios',
  });
  await conEstado(nombre(varios, { nombre: '' }), 400);
  expect(await conEstado(detalle(persona, libro, varios), 200)).toMatchObject({
    id: varios, codigo: '5.3.07', nombre: 'Gastos menores del local', nombre_original: 'Gastos varios', es_base: true,
  });
  const desdeApp = await conEstado(app(solicitud(persona.token, '/app/operaciones/consultar_cuenta', 'POST', {
    libro_id: libro, cuenta_id: varios,
  }), { params: Promise.resolve({ operacion: 'consultar_cuenta' }) }), 200);
  expect(desdeApp).toMatchObject({ nombre: 'Gastos menores del local', nombre_original: 'Gastos varios' });
  await conPostgres(async (bd) => {
    expect(await bd`select * from public.renglones where cuenta_id = ${varios}`).toEqual(antes);
    expect(await bd`select codigo from public.cuentas where id = ${varios}`).toEqual([{ codigo: '5.3.07' }]);
    expect(await bd`select detalle->>'nombre_anterior' as anterior, detalle->>'nombre' as nombre from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'renombrar_cuenta'`)
      .toEqual([{ anterior: 'Gastos varios', nombre: 'Gastos menores del local' }]);
  });
  // Una cuenta propia también se renombra; no tiene nombre original.
  const { id: propia } = await conEstado(crear(persona, await cuentaDe(persona, libro, '5.3'), 'Gasto propio inventado'), 201);
  await conEstado(nombre(propia, { nombre: 'Gasto propio renombrado' }), 200);
  expect(await conEstado(detalle(persona, libro, propia), 200)).toMatchObject({
    nombre: 'Gasto propio renombrado', nombre_original: null, es_base: false, admite_subcuentas: true,
  });
});

test('crear_cuenta toma el siguiente código libre desde 50 (bajo 1.1.05 desde 70), con auditoría, y da 409 bajo Caja, Ventas, Propinas o Redondeo', async () => {
  const { persona, libro, sujeto } = await libroNuevo();
  const creditos = await cuentaDe(persona, libro, '1.1.05');
  const clave = randomUUID();
  const nueva = await conEstado(crear(persona, creditos, 'Crédito propio inventado', clave), 201);
  expect(nueva).toMatchObject({ codigo: '1.1.05.70', nombre: 'Crédito propio inventado', moneda: 'ARS' });
  // G4: la misma clave no crea una cuenta duplicada.
  expect(await conEstado(crear(persona, creditos, 'Crédito propio inventado', clave), 201)).toEqual(nueva);
  expect(await conEstado(detalle(persona, libro, nueva.id), 200)).toMatchObject({ es_base: false, nombre_original: null });

  // Bajo una cuenta propia también funciona (arranca en .50).
  expect(await conEstado(crear(persona, nueva.id, 'Subcuenta propia inventada'), 201)).toMatchObject({ codigo: '1.1.05.70.50' });
  // Bajo un rubro de gastos, también arranca en .50 salteando los códigos base 01-49.
  expect(await conEstado(crear(persona, await cuentaDe(persona, libro, '5.3'), 'Gasto propio inventado'), 201))
    .toMatchObject({ codigo: '5.3.50' });

  for (const codigo of ['1.1.01.01', '4.1.01', '4.1.02', '2.1.06.01', '5.6.02']) {
    const respuesta = await conEstado(crear(persona, await cuentaDe(persona, libro, codigo), 'No corresponde'), 409);
    expect(respuesta.error, codigo).toContain('no admite subcuentas');
  }
  await conPostgres(async (bd) => {
    expect(await bd`select codigo from public.cuentas where libro_id = ${libro} and codigo like '1.1.05.70%' order by codigo`)
      .toEqual([{ codigo: '1.1.05.70' }, { codigo: '1.1.05.70.50' }]);
    expect(await bd`select detalle->>'codigo' as codigo from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'crear_cuenta' order by id`)
      .toEqual([{ codigo: '1.1.05.70' }, { codigo: '1.1.05.70.50' }, { codigo: '5.3.50' }]);
  });

  // Una cuenta imputable con saldo se convierte con su reparto, no con crear_cuenta.
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const libre = await conEstado(crear(persona, await cuentaDe(persona, libro, '5.3'), 'Gasto con saldo'), 201);
  await conEstado(asiento(persona, libro, [{ cuenta_id: libre.id, debe: '1' }, { cuenta_id: caja, haber: '1' }]), 201);
  expect((await conEstado(crear(persona, libre.id, 'Debajo de una con saldo'), 409)).error).toContain('tiene saldo');

  // Control negativo: sin la defensa de la base, Propinas ganaría una subcuenta.
  const propinas = await cuentaDe(persona, libro, '2.1.06.01');
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta', { cuenta_id: propinas, nombre: 'Propinas inventadas' })), 'base sin subcuentas')
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_base_sin_subcuentas' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()', "if v_padre.subcuentas = 'no' then", 'if false then');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('dos billeteras MP con hijas propias de 1.1.01.06 y 1.1.01.03: cada crédito cancela su hija y mueve solo su disponible', async () => {
  const { persona, libro } = await libroNuevo();
  const qr = await cuentaDe(persona, libro, '1.1.01.06');
  const disponible = await cuentaDe(persona, libro, '1.1.01.03');
  const ventas = await cuentaDe(persona, libro, '4.1.01');
  const qrUno = await conEstado(altaPorTipo(persona, libro, { tipo_cuenta: 'pasarela_cobro', nombre: 'QR Billetera Uno a acreditar' }), 201);
  const qrDos = await conEstado(altaPorTipo(persona, libro, { tipo_cuenta: 'pasarela_cobro', nombre: 'QR Billetera Dos a acreditar' }), 201);
  expect([qrUno.codigo, qrDos.codigo]).toEqual(['1.1.01.06.50', '1.1.01.06.51']);
  const mpUno = await conEstado(altaPorTipo(persona, libro, { tipo_cuenta: 'billetera_mp', nombre: 'Billetera Uno inventada' }), 201);
  const mpDos = await conEstado(altaPorTipo(persona, libro, { tipo_cuenta: 'billetera_mp', nombre: 'Billetera Dos inventada' }), 201);
  expect([mpUno.codigo, mpDos.codigo]).toEqual(['1.1.01.03.50', '1.1.01.03.51']);

  // La base agrupadora ya no sirve para una billetera; una cuenta de otra billetera tampoco.
  await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Uno', cuenta_acreditar_id: qr, cuenta_disponible_id: mpUno.id,
  }), 400);
  const uno = await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Uno', cuenta_acreditar_id: qrUno.id, cuenta_disponible_id: mpUno.id,
  }), 200);
  expect((await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Dos', cuenta_acreditar_id: qrDos.id, cuenta_disponible_id: mpUno.id,
  }), 409)).error).toContain('Billetera Uno');
  const dos = await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Dos', cuenta_acreditar_id: qrDos.id, cuenta_disponible_id: mpDos.id,
  }), 200);
  expect(await conEstado(listarBilleteras(solicitud(persona.token, `/libros/${libro}/billeteras-mp`), contexto(libro)), 200))
    .toEqual([
      expect.objectContaining({ nombre: 'Billetera Dos', cuenta_acreditar_codigo: '1.1.01.06.51', cuenta_disponible_codigo: '1.1.01.03.51' }),
      expect.objectContaining({ nombre: 'Billetera Uno', cuenta_acreditar_codigo: '1.1.01.06.50', cuenta_disponible_codigo: '1.1.01.03.50' }),
    ]);

  await conEstado(asiento(persona, libro, [
    { cuenta_id: qrUno.id, debe: '150' }, { cuenta_id: qrDos.id, debe: '80' }, { cuenta_id: ventas, haber: '230' },
  ]), 201);
  // Sin elegir billetera, el libro ya no puede usar la base con hijas.
  expect((await conEstado(reporte(persona, libro, 'sin-billetera', ['100']), 409)).error).toContain('eligiendo la billetera');
  const importacionUno = await conEstado(reporte(persona, libro, 'uno', ['6000', '4000'], uno.id), 201);
  const importacionDos = await conEstado(reporte(persona, libro, 'dos', ['5000'], dos.id), 201);
  // El mismo reporte no se puede reasignar a otra billetera.
  expect((await conEstado(reporte(persona, libro, 'uno', ['6000', '4000'], dos.id), 409)).error).toContain('otra billetera');

  const propuestasUno = await propuestasDe(persona, libro, importacionUno.id);
  const propuestasDos = await propuestasDe(persona, libro, importacionDos.id);
  expect(propuestasUno.map((p) => [p.cuenta_origen_id, p.contrapartida_id]))
    .toEqual([[mpUno.id, qrUno.id], [mpUno.id, qrUno.id]]);
  expect(propuestasDos.map((p) => [p.cuenta_origen_id, p.contrapartida_id])).toEqual([[mpDos.id, qrDos.id]]);

  // Un crédito de la billetera 1 no cancela la hija de la 2 (409); la base 1.2.02 ya con hijas no es imputable (400).
  const corregirA = (contrapartida: string) => corregir(solicitud(persona.token, `/propuestas/${propuestasUno[0].id}`, 'PATCH', {
    contrapartida_id: contrapartida,
  }), contexto(propuestasUno[0].id));
  await conEstado(corregirA(qrDos.id), 409);
  await conEstado(corregirA(qr), 400);
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.propuestas set contrapartida_id = ${qr} where id = ${propuestasUno[0].id}`))
      .rejects.toMatchObject({ code: 'FZ409' });
  });
  // Control negativo: sin atar la contrapartida a la billetera, el crédito de la 1 cancelaría la hija de la 2.
  const cancelaSuHija = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`update public.propuestas set contrapartida_id = ${qrDos.id}
      where id = ${propuestasUno[0].id}`), 'cancela su hija').rejects.toMatchObject({ code: 'FZ409' });
  };
  await enTransaccionDePrueba(cancelaSuHija);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_contrapartida_mp()',
      'then new.contrapartida_id = v_importacion.cuenta_acreditar_mp_id',
      "then finperz_privado.es_rol_o_descendiente(new.contrapartida_id, new.libro_id, 'saldos_a_liquidar')");
    await expect(cancelaSuHija(tx)).rejects.toMatchObject(enRojo);
  });

  // Un crédito de la billetera 1 nunca mueve la cuenta disponible de la billetera 2 (control negativo incluido).
  const comprobar = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`update public.propuestas set cuenta_origen_id = ${mpDos.id}
      where id = ${propuestasUno[1].id}`), 'disponible de su billetera')
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_mp_de_su_billetera' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_contrapartida_mp()',
      'if new.cuenta_origen_id is distinct from v_importacion.cuenta_origen_id then', 'if false then');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });

  await conEstado(confirmar(solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', {
    propuestas: [...propuestasUno, ...propuestasDos].map(({ id }) => id),
  }), contexto(libro)), 201);
  const saldoDe = async (cuenta: string) => (await conEstado(verSaldo(persona, libro, cuenta), 200)).saldo_centavos;
  expect(await saldoDe(qrUno.id)).toBe('5000');
  expect(await saldoDe(qrDos.id)).toBe('3000');
  expect(await saldoDe(mpUno.id)).toBe('10000');
  expect(await saldoDe(mpDos.id)).toBe('5000');
  // consultarSaldo de una base con hijas devuelve la suma de sus hijas.
  expect(await conEstado(verSaldo(persona, libro, qr), 200)).toMatchObject({ saldo_centavos: '8000', saldo_propio_centavos: '0' });
  expect(await conEstado(verSaldo(persona, libro, disponible), 200)).toMatchObject({ saldo_centavos: '15000' });
});

test('una importación MP sin elegir billetera usa las bases 1.1.01.06 y 1.1.01.03 mientras no tengan hijas', async () => {
  const { persona, libro } = await libroNuevo();
  const qr = await cuentaDe(persona, libro, '1.1.01.06');
  const disponible = await cuentaDe(persona, libro, '1.1.01.03');
  // Sin elegir billetera, usa las bases mientras no tengan hijas.
  const sinElegir = await conEstado(reporte(persona, libro, 'sin-elegir', ['300']), 201);
  expect((await propuestasDe(persona, libro, sinElegir.id)).map((p) => [p.cuenta_origen_id, p.contrapartida_id]))
    .toEqual([[disponible, qr]]);

  // Al agregar una billetera por tipo, el rubro padre deja de ser imputable y exige elegir billetera.
  const par = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera hija inventada', cobra_qr_point: true,
  }), 201);
  expect((await conEstado(reporte(persona, libro, 'sin-elegir-con-hijas', ['800']), 409)).error).toContain('tiene subcuentas');
  // Con la billetera elegida, funciona contra el par.
  const conPar = await conEstado(reporte(persona, libro, 'con-par', ['700'], par.billetera_mp.id), 201);
  expect((await propuestasDe(persona, libro, conPar.id)).map((p) => [p.cuenta_origen_id, p.contrapartida_id]))
    .toEqual([[par.cuenta_disponible.id, par.cuenta_acreditar.id]]);
});

test('solo el dueño crea y renombra cuentas; configurar una billetera pide confirmar propuestas; la IA no llega a ninguno', async () => {
  const { persona: dueno, sujeto, libro } = await libroNuevo();
  const correoContador = `plan-base-contador-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujeto)), 201);
  // Entra por el correo de la invitación, que el despachador manda: no queda nada en la cola para otras pruebas.
  const contador = await entrar(correoContador, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  const permisos = (lista: string[]) => conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujeto}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: lista,
  }), contexto(sujeto)), 200);
  await permisos(['ver', 'confirmar_propuestas']);

  const rubro = await cuentaDe(dueno, libro, '5.3');
  const varios = await cuentaDe(dueno, libro, '5.3.07');
  const { id: qr } = await conEstado(altaPorTipo(dueno, libro, { tipo_cuenta: 'pasarela_cobro', nombre: 'QR Permisos Inventado' }), 201);
  const { id: disponible } = await conEstado(altaPorTipo(dueno, libro, { tipo_cuenta: 'billetera_mp', nombre: 'MP Permisos Inventado' }), 201);
  const foto = async () => (await conPostgres((bd) => bd`select
      (select count(*)::int from public.cuentas where libro_id = ${libro}) as cuentas,
      (select nombre from public.cuentas where id = ${varios}) as nombre,
      (select count(*)::int from public.billeteras_mp where libro_id = ${libro}) as billeteras`))[0];
  const antes = await foto();

  // Un profesional invitado, aunque confirme propuestas, no crea ni renombra cuentas.
  await conEstado(crear(contador, rubro, 'Cuenta del contador'), 403);
  await conEstado(renombrar(solicitud(contador.token, `/cuentas/${varios}/nombre`, 'PUT', { nombre: 'Renombre del contador' }),
    contexto(varios)), 403);
  expect(await foto()).toEqual(antes);
  // Configurar la billetera pide permiso para confirmar propuestas: con él puede, solo con «ver» no.
  await conEstado(billetera(contador, libro, { nombre: 'Billetera del contador', cuenta_acreditar_id: qr, cuenta_disponible_id: disponible }), 200);
  await permisos(['ver']);
  await conEstado(billetera(contador, libro, { nombre: 'Billetera del contador', cuenta_acreditar_id: qr, cuenta_disponible_id: disponible }), 403);

  // La IA, con una credencial MCP del dueño, ve los comandos pero no los ejecuta.
  const { token } = await conEstado(credencial(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Inventado', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201);
  const pedidos = {
    crear_cuenta: { cuenta_id: rubro, nombre: 'Cuenta de la IA' },
    renombrar_cuenta: { cuenta_id: varios, nombre: 'Renombre de la IA' },
    configurar_billetera_mp: { libro_id: libro, nombre: 'Billetera de la IA', cuenta_acreditar_id: qr, cuenta_disponible_id: disponible },
  };
  for (const [name, datos] of Object.entries(pedidos)) {
    const respuesta = await mcp(new Request('http://127.0.0.1/api/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name, arguments: { sujeto_id: sujeto, datos, clave_idempotencia: randomUUID() },
      } }),
    }));
    const cuerpo = await respuesta.json();
    expect(cuerpo.result?.structuredContent, `${name}: ${JSON.stringify(cuerpo)}`).toMatchObject({ estado: 403 });
  }
  expect(await foto()).toEqual({ ...antes, billeteras: antes.billeteras + 1 });
  expect(await conPostgres((bd) => bd`select nombre from public.billeteras_mp where libro_id = ${libro}`))
    .toEqual([{ nombre: 'Billetera del contador' }]);

  // Control negativo: sin es_dueno en crear_cuenta o en renombrar_cuenta, el contador escribe y la prueba se pone en rojo.
  const intentos = {
    'finperz_privado.crear_cuenta(uuid,text,text)': (tx: TransaccionPrueba) => enSql(tx, 'crear_cuenta', { cuenta_id: rubro, nombre: 'Cuenta del contador' }),
    'finperz_privado.renombrar_cuenta(uuid,text)': (tx: TransaccionPrueba) => enSql(tx, 'renombrar_cuenta', { cuenta_id: varios, nombre: 'Renombre del contador' }),
  };
  for (const [firma, intento] of Object.entries(intentos)) {
    const soloDueno = async (tx: TransaccionPrueba) => {
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'api' });
      await expect(tx.savepoint((sp) => intento(sp)), firma).rejects.toMatchObject({ code: '42501' });
    };
    await enTransaccionDePrueba(soloDueno);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, firma, 'if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;', '');
      await expect(soloDueno(tx)).rejects.toMatchObject(enRojo);
    });
  }
});

test('un código del plan base solo entra bajo su padre del plan y con su tipo (409); sin el chequeo, la prueba se pone en rojo', async () => {
  const { persona, libro } = await libroNuevo();
  // 1.1.01.06.01 (Payway) es del plan base pero un libro nuevo no la trae: el alta directa la valida.
  const alta = (tx: TransaccionPrueba, padre: string, tipo: string) => tx.savepoint((sp) => sp`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select ${libro}, id, '1.1.01.06.01', 'Payway inventado', ${tipo}, 'deudora', 'ARS'
      from public.cuentas where libro_id = ${libro} and codigo = ${padre}`);
  const mal = {
    'otro padre': (tx: TransaccionPrueba) => alta(tx, '1.1.01', 'activo'),
    'otro tipo': (tx: TransaccionPrueba) => alta(tx, '1.1.01.06', 'pasivo'),
  };
  for (const [caso, intento] of Object.entries(mal)) {
    const comprobar = async (tx: TransaccionPrueba) => {
      await expect(intento(tx), caso).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_codigo_del_plan_base' });
    };
    await enTransaccionDePrueba(comprobar);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()',
        'if v_plan.padre is distinct from new.codigo_padre or v_plan.tipo <> new.tipo or v_plan.naturaleza <> new.naturaleza then', 'if false then');
      await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
    });
  }
  // Bajo su padre y con su tipo, entra marcada como base.
  await enTransaccionDePrueba(async (tx) => {
    await alta(tx, '1.1.01.06', 'activo');
    expect(await tx`select es_base, nombre_original, subcuentas, rol from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.06.01'`)
      .toEqual([{ es_base: true, nombre_original: 'Payway a acreditar', subcuentas: 'no', rol: 'cobro_payway' }]);
  });
  expect((await plan(persona, libro)).some(({ codigo }) => codigo === '1.1.01.06.01')).toBe(false);
});

test('un reporte importado sin billetera no se reimporta con una billetera que cancela otra cuenta (409)', async () => {
  const { persona, libro } = await libroNuevo();
  await conEstado(reporte(persona, libro, 'reimportado', ['900']), 201);
  const { billetera_mp: configurada } = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera Inventada', cobra_qr_point: true,
  }), 201);
  // Otra billetera con cuentas propias: devolver la importación anterior la dejaría contra el rubro base.
  expect((await conEstado(reporte(persona, libro, 'reimportado', ['900'], configurada.id), 409)).error).toContain('otra billetera');

  const [{ huella }] = await conPostgres((bd) => bd`select huella from public.importaciones where libro_id = ${libro}`);
  const datos = {
    libro_id: libro, nombre_archivo: 'reporte-reimportado.json', billetera_id: configurada.id, huella,
    filas: [{ operacion_id: 'reimportado-1', fecha, punto_venta: 'caja-inventada', referencia_pedido: null, importe: '900' }],
  };
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    await expect(tx.savepoint((sp) => sp`
      select finperz_privado.importar_creditos_mp(${libro}::uuid, ${JSON.stringify(datos)}::text::jsonb)`), 'reimportar con otra billetera')
      .rejects.toMatchObject({ code: 'FZ409' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_creditos_mp(uuid,jsonb)',
      'if (v_anterior.cuenta_origen_id, v_anterior.billetera_mp_id) is distinct from (v_billetera, v_billetera_mp.id) then',
      'if false then');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('G5: las cuentas propias y las billeteras de otro libro no se ven ni se usan', async () => {
  const ajeno = await libroNuevo();
  const propio = await libroNuevo();
  const parAjeno = await conEstado(altaPorTipo(ajeno.persona, ajeno.libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera ajena inventada', cobra_qr_point: true,
  }), 201);
  const propiaAjena = parAjeno.cuenta_disponible.id as string;
  const qrAjena = parAjeno.cuenta_acreditar.id as string;
  const billeteraAjena = parAjeno.billetera_mp.id as string;

  const { persona } = propio;
  await conEstado(detalle(persona, ajeno.libro, propiaAjena), 404);
  await conEstado(detalle(persona, propio.libro, propiaAjena), 404);
  await conEstado(crear(persona, propiaAjena, 'Intrusa'), 404);
  await conEstado(renombrar(solicitud(persona.token, `/cuentas/${propiaAjena}/nombre`, 'PUT', { nombre: 'Intrusa' }),
    contexto(propiaAjena)), 404);
  await conEstado(listarBilleteras(solicitud(persona.token, `/libros/${ajeno.libro}/billeteras-mp`), contexto(ajeno.libro)), 404);
  await conEstado(billetera(persona, ajeno.libro, {
    nombre: 'Intrusa', cuenta_acreditar_id: qrAjena, cuenta_disponible_id: propiaAjena,
  }), 404);
  // Con su propio libro, tampoco puede usar las cuentas ni la billetera del otro.
  await conEstado(billetera(persona, propio.libro, {
    nombre: 'Mezclada', cuenta_acreditar_id: await cuentaDe(persona, propio.libro, '1.1.01.06'), cuenta_disponible_id: propiaAjena,
  }), 400);
  await conEstado(reporte(persona, propio.libro, 'ajena', ['100'], billeteraAjena), 400);
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
      expect(await tx`select id from public.cuentas where id = ${propiaAjena}`).toHaveLength(0);
      expect(await tx`select id from public.billeteras_mp where id = ${billeteraAjena}`).toHaveLength(0);
    });
    expect(await bd`select nombre from public.cuentas where id = ${propiaAjena}`).toEqual([{ nombre: 'Billetera ajena inventada · disponible' }]);
  });
});

test('R1-A3 · naturaleza: 1.2.02 (y una hija propia) es acreedora y 4.1.03 es deudora, con control negativo', async () => {
  const { persona, libro } = await libroNuevo();
  const amort = await cuentaDe(persona, libro, '1.2.02');
  const descApps = await cuentaDe(persona, libro, '4.1.03');
  const hijaAmort = await conEstado(crear(persona, amort, 'Amortización acumulada equipamiento inventado'), 201);
  expect(hijaAmort).toMatchObject({ codigo: '1.2.02.50', moneda: 'ARS' });

  await conPostgres(async (bd) => {
    const filas = await bd<{ codigo: string; tipo: string; naturaleza: string }[]>`
      select codigo, tipo, naturaleza from public.cuentas
      where id in (${amort}, ${hijaAmort.id}, ${descApps}) order by codigo`;
    expect(filas).toEqual([
      { codigo: '1.2.02', tipo: 'activo', naturaleza: 'acreedora' },
      { codigo: '1.2.02.50', tipo: 'activo', naturaleza: 'acreedora' },
      { codigo: '4.1.03', tipo: 'ingreso', naturaleza: 'deudora' },
    ]);
  });

  // Control negativo: clasificar_cuenta_nueva rechaza insertar 1.2.02 como deudora o 4.1.03 como acreedora; sin la regla, entra mal.
  const comprobar = async (tx: TransaccionPrueba) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`delete from public.cuentas where id = ${descApps}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    await expect(tx.savepoint((sp) => sp`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '4.1.03', 'Descuentos y promociones de apps', 'ingreso', 'acreedora', 'ARS'
      from public.cuentas where libro_id = ${libro} and codigo = '4.1'`), '4.1.03 como acreedora')
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_codigo_del_plan_base' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()',
      'or v_plan.naturaleza <> new.naturaleza', '');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · propias desde 50, tres dígitos en clientes (1.1.03.01.050) y proveedores (2.1.01.01.050), y moneda en crear_cuenta', async () => {
  const { persona, libro } = await libroNuevo();
  const clientes = await cuentaDe(persona, libro, '1.1.03.01');
  const proveedores = await cuentaDe(persona, libro, '2.1.01.01');
  const gastos = await cuentaDe(persona, libro, '5.3');
  const efectivoOtraMoneda = await cuentaDe(persona, libro, '1.1.01.02');

  const clienteUno = await conEstado(altaPorTipo(persona, libro, { tipo_cuenta: 'cc_clientes', nombre: 'Cliente Inventado Uno' }), 201);
  const clienteDos = await conEstado(altaPorTipo(persona, libro, { tipo_cuenta: 'cc_clientes', nombre: 'Cliente Inventado Dos' }), 201);
  const gastoUno = await conEstado(crear(persona, gastos, 'Gasto Propio Inventado'), 201);
  const cajaUsd = await conEstado(crear(persona, efectivoOtraMoneda, 'Caja USD Inventada', randomUUID(), 'USD'), 201);

  expect(clienteUno).toMatchObject({ codigo: '1.1.03.01.050', moneda: 'ARS' });
  expect(clienteDos).toMatchObject({ codigo: '1.1.03.01.051', moneda: 'ARS' });
  expect(gastoUno).toMatchObject({ codigo: '5.3.50', moneda: 'ARS' });
  expect(cajaUsd).toMatchObject({ codigo: '1.1.01.02.50', moneda: 'USD' });
  await conPostgres(async (bd) => {
    const [{ codigo }] = await bd<{ codigo: string }[]>`
      select finperz_privado.siguiente_codigo(c) as codigo from public.cuentas c where c.id = ${proveedores}`;
    expect(codigo).toBe('2.1.01.01.050');
  });

  // Control negativo: sin 3 dígitos en plan_base para clientes, la siguiente propia saldría con 2 dígitos (.52).
  const comprobar = async (tx: TransaccionPrueba) => {
    const [{ codigo }] = await tx<{ codigo: string }[]>`
      select finperz_privado.siguiente_codigo(c) as codigo from public.cuentas c where c.id = ${clientes}`;
    expect(codigo, '3 dígitos en clientes').toBe('1.1.03.01.052');
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`update finperz_privado.plan_base set digitos_propias = 2 where rol = 'cc_clientes'`;
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · libro de monotributista trae cuentas de IVA inactivas que no se pueden imputar, con control negativo', async () => {
  const { persona, libro } = await libroNuevo();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const codigosIva = ['1.1.05.04', '1.1.05.05', '1.1.05.06', '2.1.04.04', '2.1.04.05'];

  await conPostgres(async (bd) => {
    const filas = await bd<{ codigo: string; activa: boolean }[]>`
      select codigo, activa from public.cuentas where libro_id = ${libro} and codigo = any(${codigosIva}) order by codigo`;
    expect(filas).toEqual(codigosIva.map((codigo) => ({ codigo, activa: false })));
  });

  // Intentar imputar una cuenta de IVA inactiva rechaza con 400.
  const ivaCf = await cuentaDe(persona, libro, '1.1.05.04');
  const respuesta = await conEstado(asiento(persona, libro, [
    { cuenta_id: ivaCf, debe: '100' }, { cuenta_id: caja, haber: '100' },
  ]), 400);
  expect(respuesta.error).toContain('desactivada');

  // Un libro nuevo de responsable inscripto también las trae inactivas; recién se reactivan con su condición vigente.
  const ri = await entrar(`plan-base-ri-${randomUUID()}@example.com`, true);
  const { id: sujetoRi } = await conEstado(crearSujeto(solicitud(ri.token, '/sujetos', 'POST', {
    nombre: 'Comercio RI Inventado', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'responsable_inscripto', desde: '2026-01-01',
  })), 201);
  const vistaRi = await conEstado(verSujeto(solicitud(ri.token, `/sujetos/${sujetoRi}`), contexto(sujetoRi)), 200);
  const libroRi = vistaRi.libros[0].id as string;
  await conEstado(cargarPlan(solicitud(ri.token, `/libros/${libroRi}/cuentas`, 'POST'), contexto(libroRi)), 201);
  await conPostgres(async (bd) => {
    const filasRi = await bd<{ codigo: string; activa: boolean }[]>`
      select codigo, activa from public.cuentas where libro_id = ${libroRi} and codigo = any(${codigosIva}) order by codigo`;
    expect(filasRi).toEqual(codigosIva.map((codigo) => ({ codigo, activa: false })));
  });

  // Control negativo: sin el chequeo de activa en preparar_renglon, un renglón imputaría la cuenta de IVA inactiva.
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_asiento', {
      libro_id: libro, fecha, tipo: 'manual', motivo: 'Imputación prohibida de IVA',
      renglones: [{ cuenta_id: ivaCf, debe: '10000' }, { cuenta_id: caja, haber: '10000' }],
    })), 'cuenta IVA inactiva').rejects.toMatchObject({ code: 'FZ400' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.preparar_renglon()', 'if not v_cuenta.activa then', 'if false then');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · cambiar el código de una cuenta con rol no rompe las funciones; sin el rol, falla', async () => {
  const { persona, libro, sujeto } = await libroNuevo();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const ventasSalon = await cuentaDe(persona, libro, '4.1.01');
  const bancos = await cuentaDe(persona, libro, '1.1.01.03');
  const saldos = await cuentaDe(persona, libro, '1.1.01.06');
  const redondeo = await cuentaDe(persona, libro, '5.6.02');
  const prestamoUsd = await conEstado(crear(persona, await cuentaDe(persona, libro, '2.1.05'), 'Préstamo USD rol', randomUUID(), 'USD'), 201);

  const comprobar = async (tx: TransaccionPrueba) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set codigo = '1.1.01.49' where id = ${caja}`;
    await tx`update public.cuentas set codigo = '4.1.49' where id = ${ventasSalon}`;
    await tx`update public.cuentas set codigo = '1.1.01.48' where id = ${bancos}`;
    await tx`update public.cuentas set codigo = '1.1.01.47' where id = ${saldos}`;
    await tx`update public.cuentas set codigo = '5.6.49' where id = ${redondeo}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;

    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    // 1. configurar_medio_pago e importar_fudo resuelven caja y ventas_salon por rol.
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja, canal: 'salon',
    });
    const fudo = await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ventas-rol.xlsx', huella: 'a'.repeat(64),
      filas: [{
        linea: 2, fecha, concepto: 'Venta salón rol', sentido: 'entrada', importe: '10000',
        propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-1',
        canal_origen: 'salon', detalle: {}, requiere_ia: false,
      }],
    });
    expect(fudo[0].respuesta.clasificadas).toBe(1);

    // 2. crear_cuenta_por_tipo e importar_creditos_mp resuelven bancos_plataformas y saldos_a_liquidar por rol.
    const parRol = await enSql(tx, 'crear_cuenta', {
      libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Rol', cobra_qr_point: true,
    });
    const datosMpRol = {
      nombre_archivo: 'mp-rol.json', huella: 'b'.repeat(64),
      billetera_id: (parRol[0].respuesta as { billetera_mp: { id: string } }).billetera_mp.id,
      filas: [{ operacion_id: 'op-rol-1', fecha, punto_venta: 'caja-1', referencia_pedido: null, importe: '5000' }],
    };
    await tx`reset role`;
    const [{ mp }] = await tx<{ mp: { clasificadas: number } }[]>`
      select finperz_privado.importar_creditos_mp(${libro}::uuid, ${JSON.stringify(datosMpRol)}::text::jsonb) as mp`;
    await tx`set local role authenticated`;
    expect(mp.clasificadas).toBe(1);

    // 3. registrar_asiento resuelve redondeo por rol cuando descuadra 1 centavo por conversión USD.
    const cot = await enSql(tx, 'guardar_cotizacion_manual', {
      sujeto_id: sujeto, fecha, tipo: 'BNA vendedor', valor_millonesimas: '1450500000',
    });
    const cotId = cot[0].respuesta.id as string;
    const reg = await enSql(tx, 'registrar_asiento', {
      libro_id: libro, fecha, tipo: 'manual', motivo: 'Redondeo por rol',
      renglones: [
        { cuenta_id: prestamoUsd.id, debe: '1001', cotizacion_id: cotId },
        { cuenta_id: prestamoUsd.id, debe: '1001', cotizacion_id: cotId },
        { cuenta_id: prestamoUsd.id, haber: '2002', cotizacion_id: cotId },
      ],
    });
    expect(reg[0].respuesta.numero).toBe(1);
  };
  await enTransaccionDePrueba(comprobar);

  // Control negativo: si se saca el rol de redondeo, registrar_asiento falla al necesitar la cuenta de redondeo.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set rol = null where id = ${redondeo}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    await expect(comprobar(tx)).rejects.toThrow(/redondeo/i);
  });
});

test('R1-A3 · migración de libro existente 1 a 1 por id: conserva saldos por cuenta_id y totales de activo, pasivo y PN', async () => {
  const { persona, libro } = await libroNuevo();
  const migracionSql = readFileSync(new URL('../../supabase/migrations/20261208223000_plan_base_rubros_roles.sql', import.meta.url), 'utf8');
  const bloqueRaw = /-- MIGRAR_LIBROS_A3_INICIO\s+([\s\S]+?)\s+-- MIGRAR_LIBROS_A3_FIN/.exec(migracionSql)?.[1];
  const bloque = bloqueRaw
    ?.replaceAll('from finperz_privado.plan_base where codigo = v_nuevo', "from finperz_privado.plan_base where plan = 'negocio' and codigo = v_nuevo")
    .replaceAll('join finperz_privado.plan_base p on p.codigo = m.nuevo_codigo', "join finperz_privado.plan_base p on p.plan = 'negocio' and p.codigo = m.nuevo_codigo")
    .replaceAll('from finperz_privado.plan_base where semilla order by codigo', "from finperz_privado.plan_base where plan = 'negocio' and semilla and coalesce(rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar') order by codigo")
    .replaceAll('where p.codigo = c.codigo', "where p.plan = 'negocio' and p.codigo = c.codigo")
    .replaceAll('where pb.codigo = c.codigo', "where pb.plan = 'negocio' and pb.codigo = c.codigo")
    .replaceAll('from public.libros l\n    where exists', "from public.libros l\n    where l.plan = 'negocio' and exists");
  expect(bloque, 'bloque de migración en la migración A3').toBeDefined();

  const probarMigracion = async (tx: TransaccionPrueba, alterarSaldo = false) => {
    // Construye un libro en el formato anterior a A3 (con códigos viejos y asientos con saldo).
    await tx`alter table public.cuentas disable trigger user`;
    await tx`delete from public.conteos_stock where libro_id = ${libro}`;
    await tx`delete from public.pares_stock where libro_id = ${libro}`;
    await tx`delete from public.terceros where libro_id = ${libro}`;
    await tx`delete from public.cuentas where libro_id = ${libro}`;
    const viejas: [string, string, string | null, string, string, string | null, boolean][] = [
      ['1', 'ACTIVO', null, 'activo', 'deudora', null, true],
      ['1.1', 'Disponibilidades', '1', 'activo', 'deudora', null, true],
      ['1.1.01', 'Caja', '1.1', 'activo', 'deudora', 'ARS', true],
      ['1.1.02', 'Banco – cuenta corriente (ejemplo)', '1.1', 'activo', 'deudora', 'ARS', true],
      ['1.1.03', 'Billetera virtual (ejemplo)', '1.1', 'activo', 'deudora', null, true],
      ['1.1.03.01', 'MP Principal', '1.1.03', 'activo', 'deudora', 'ARS', false],
      ['1.2', 'Créditos', '1', 'activo', 'deudora', null, true],
      ['1.2.01', 'Tarjetas de débito y crédito a acreditar', '1.2', 'activo', 'deudora', null, true],
      ['1.2.01.01', 'Payway a acreditar', '1.2.01', 'activo', 'deudora', 'ARS', true],
      ['1.2.02', 'QR y billeteras a acreditar', '1.2', 'activo', 'deudora', null, true],
      ['1.2.02.01', 'QR MP Principal', '1.2.02', 'activo', 'deudora', 'ARS', false],
      ['1.2.04', 'IIBB – retenciones y percepciones a recuperar (incluye SIRCREB)', '1.2', 'activo', 'deudora', 'ARS', true],
      ['1.3', 'Bienes de cambio', '1', 'activo', 'deudora', null, true],
      ['1.3.01', 'Mercaderías e insumos', '1.3', 'activo', 'deudora', 'ARS', true],
      ['1.4', 'Bienes de uso', '1', 'activo', 'deudora', null, true],
      ['1.4.01', 'Instalaciones y equipamiento', '1.4', 'activo', 'deudora', 'ARS', true],
      ['1.4.02', 'Amortización acumulada', '1.4', 'activo', 'acreedora', 'ARS', true],
      ['2', 'PASIVO', null, 'pasivo', 'acreedora', null, true],
      ['2.1', 'Deudas comerciales', '2', 'pasivo', 'acreedora', null, true],
      ['2.1.01', 'Proveedores', '2.1', 'pasivo', 'acreedora', 'ARS', true],
      ['2.3', 'Remuneraciones y cargas sociales', '2', 'pasivo', 'acreedora', null, true],
      ['2.3.01', 'Sueldos y jornales a pagar', '2.3', 'pasivo', 'acreedora', 'ARS', true],
      ['2.5', 'Deudas fiscales', '2', 'pasivo', 'acreedora', null, true],
      ['2.5.01', 'Monotributo a pagar', '2.5', 'pasivo', 'acreedora', 'ARS', true],
      ['2.6', 'Otras deudas', '2', 'pasivo', 'acreedora', null, true],
      ['2.6.01', 'Propinas a distribuir', '2.6', 'pasivo', 'acreedora', 'ARS', true],
      ['3', 'PATRIMONIO NETO', null, 'patrimonio', 'acreedora', null, true],
      ['3.1', 'Capital', '3', 'patrimonio', 'acreedora', null, true],
      ['3.1.01', 'Capital del titular', '3.1', 'patrimonio', 'acreedora', 'ARS', true],
      ['4', 'INGRESOS', null, 'ingreso', 'acreedora', null, true],
      ['4.1', 'Ventas', '4', 'ingreso', 'acreedora', null, true],
      ['4.1.01', 'Ventas de salón', '4.1', 'ingreso', 'acreedora', 'ARS', true],
      ['5', 'EGRESOS', null, 'egreso', 'deudora', null, true],
      ['5.3', 'Gastos de funcionamiento', '5', 'egreso', 'deudora', null, true],
      ['5.3.01', 'Alquiler', '5.3', 'egreso', 'deudora', 'ARS', true],
      ['5.3.40', 'Gasto propio viejo', '5.3', 'egreso', 'deudora', 'ARS', false],
    ];
    const idsPorViejo = new Map<string, string>();
    for (const [codigo, nombre, padre, tipo, naturaleza, moneda, esBase] of viejas) {
      const padreId = padre ? idsPorViejo.get(padre)! : null;
      const [{ id }] = await tx<{ id: string }[]>`
        insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, es_base, nombre_original, subcuentas)
        values (${libro}, ${padreId}, ${padre}, ${codigo}, ${nombre}, ${tipo}, ${naturaleza}, ${padreId ? (moneda ?? 'ARS') : null},
          ${esBase}, ${esBase ? nombre : null}, ${esBase ? (moneda ? 'no' : 'rubro') : null})
        returning id`;
      idsPorViejo.set(codigo, id);
    }
    await tx`update public.cuentas c set
      cantidad_hijas = (select count(*)::int from public.cuentas h where h.padre_id = c.id),
      moneda = case when c.padre_id is null or exists (select 1 from public.cuentas h where h.padre_id = c.id) then null else coalesce(c.moneda, 'ARS') end
      where c.libro_id = ${libro}`;
    await tx`alter table public.cuentas enable trigger user`;

    // Asiento de saldos inventados sobre el plan viejo (incluye 1.4.02 acreedora, 1.2.02.01 propia, 2.6.01, etc.).
    const [{ id: asientoId }] = await tx<{ id: string }[]>`
      insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (${libro}, '2026-01-01', 'apertura', 'Apertura previa a A3', ${persona.id}, 'persona', 'api') returning id`;
    const renglones: [string, number, number][] = [
      ['1.1.01', 100000, 0],
      ['1.1.03.01', 50000, 0],
      ['1.2.01.01', 20000, 0],
      ['1.2.02.01', 30000, 0],
      ['1.3.01', 80000, 0],
      ['1.4.01', 200000, 0],
      ['1.4.02', 0, 40000],
      ['2.1.01', 0, 60000],
      ['2.3.01', 0, 25000],
      ['2.5.01', 0, 15000],
      ['2.6.01', 0, 10000],
      ['3.1.01', 0, 330000],
    ];
    for (let i = 0; i < renglones.length; i += 1) {
      const [cod, debe, haber] = renglones[i];
      await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
        values (${asientoId}, ${i + 1}, ${idsPorViejo.get(cod)!}, ${debe}, ${haber}, 'ARS')`;
    }

    const fotoSaldos = async () => ({
      porCuenta: await tx<{ cuenta_id: string; saldo: string }[]>`
        select c.id as cuenta_id, coalesce(sum(r.debe - r.haber), 0)::text as saldo
        from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
        where c.libro_id = ${libro} and c.id = any(${[...idsPorViejo.values()]})
        group by c.id order by c.id`,
      porTipo: await tx<{ tipo: string; saldo: string }[]>`
        select c.tipo, coalesce(sum(r.debe - r.haber), 0)::text as saldo
        from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
        where c.libro_id = ${libro} and c.tipo in ('activo', 'pasivo', 'patrimonio')
        group by c.tipo order by c.tipo`,
    });

    const antes = await fotoSaldos();
    await tx`alter table public.cuentas disable trigger cuentas_con_subcuentas_activas`;
    await tx.unsafe(bloque!);
    await tx`alter table public.cuentas enable trigger cuentas_con_subcuentas_activas`;
    if (alterarSaldo) {
      // Simula una migración defectuosa que reasigna un renglón por código en vez de conservar cuenta_id.
      await tx`alter table public.renglones disable trigger renglones_inmutables`;
      await tx`update public.renglones set cuenta_id = ${idsPorViejo.get('1.2.02.01')!} where cuenta_id = ${idsPorViejo.get('1.4.02')!}`;
      await tx`alter table public.renglones enable trigger renglones_inmutables`;
    }
    const despues = await fotoSaldos();

    expect(despues.porCuenta, 'saldos por cuenta_id iguales').toEqual(antes.porCuenta);
    expect(despues.porTipo, 'totales de activo, pasivo y PN iguales').toEqual(antes.porTipo);

    // Nada se borró; 1.4.02 pasó a 1.2.02 acreedora y vieja 1.2.02 quedó inactiva con saldo 0.
    const [amortMigrada] = await tx`select codigo, naturaleza, activa from public.cuentas where id = ${idsPorViejo.get('1.4.02')!}`;
    expect(amortMigrada).toEqual({ codigo: '1.2.02', naturaleza: 'acreedora', activa: true });
    const [viejaQr] = await tx`select codigo, activa from public.cuentas where id = ${idsPorViejo.get('1.2.02')!}`;
    expect(viejaQr.activa).toBe(false);
    expect(viejaQr.codigo).not.toBe('1.2.02');
    const [propiaMigrada] = await tx`select codigo from public.cuentas where id = ${idsPorViejo.get('5.3.40')!}`;
    expect(propiaMigrada.codigo).toBe('5.3.50');
  };

  await enTransaccionDePrueba((tx) => probarMigracion(tx, false));
  // Control negativo: si la migración alterara el tipo/saldo de una cuenta, la prueba se pone en rojo.
  await enTransaccionDePrueba(async (tx) => {
    await expect(probarMigracion(tx, true)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · migración conserva 1.1.02 renombrada sin movimientos y banco propio 1.1.04 activos bajo 1.1.01.03, con control negativo', async () => {
  const { libro } = await libroNuevo();
  const migracionSql = readFileSync(new URL('../../supabase/migrations/20261208223000_plan_base_rubros_roles.sql', import.meta.url), 'utf8');
  const bloqueRaw = /-- MIGRAR_LIBROS_A3_INICIO\s+([\s\S]+?)\s+-- MIGRAR_LIBROS_A3_FIN/.exec(migracionSql)?.[1];
  const bloque = bloqueRaw
    ?.replaceAll('from finperz_privado.plan_base where codigo = v_nuevo', "from finperz_privado.plan_base where plan = 'negocio' and codigo = v_nuevo")
    .replaceAll('join finperz_privado.plan_base p on p.codigo = m.nuevo_codigo', "join finperz_privado.plan_base p on p.plan = 'negocio' and p.codigo = m.nuevo_codigo")
    .replaceAll('from finperz_privado.plan_base where semilla order by codigo', "from finperz_privado.plan_base where plan = 'negocio' and semilla and coalesce(rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar') order by codigo")
    .replaceAll('where p.codigo = c.codigo', "where p.plan = 'negocio' and p.codigo = c.codigo")
    .replaceAll('where pb.codigo = c.codigo', "where pb.plan = 'negocio' and pb.codigo = c.codigo")
    .replaceAll('from public.libros l\n    where exists', "from public.libros l\n    where l.plan = 'negocio' and exists");
  expect(bloque, 'bloque de migración en la migración A3').toBeDefined();

  const probar = async (tx: TransaccionPrueba, sqlMigracion: string) => {
    await tx`alter table public.cuentas disable trigger user`;
    await tx`delete from public.conteos_stock where libro_id = ${libro}`;
    await tx`delete from public.pares_stock where libro_id = ${libro}`;
    await tx`delete from public.terceros where libro_id = ${libro}`;
    await tx`delete from public.cuentas where libro_id = ${libro}`;
    const viejas: [string, string, string | null, string, string, string | null, boolean, string | null][] = [
      ['1', 'ACTIVO', null, 'activo', 'deudora', null, true, 'ACTIVO'],
      ['1.1', 'Disponibilidades', '1', 'activo', 'deudora', null, true, 'Disponibilidades'],
      ['1.1.01', 'Caja', '1.1', 'activo', 'deudora', 'ARS', true, 'Caja'],
      ['1.1.02', 'Banco Inventado', '1.1', 'activo', 'deudora', 'ARS', true, 'Banco – cuenta corriente (ejemplo)'],
      ['1.1.03', 'Billetera virtual (ejemplo)', '1.1', 'activo', 'deudora', null, true, 'Billetera virtual (ejemplo)'],
      ['1.1.03.01', 'MP Disponible Inventada', '1.1.03', 'activo', 'deudora', 'ARS', false, null],
      ['1.1.04', 'Banco Segundo Inventado', '1.1', 'activo', 'deudora', 'ARS', false, null],
      ['1.2', 'Créditos', '1', 'activo', 'deudora', null, true, 'Créditos'],
      ['1.2.02', 'QR y billeteras a acreditar', '1.2', 'activo', 'deudora', 'ARS', true, 'QR y billeteras a acreditar'],
      ['2', 'PASIVO', null, 'pasivo', 'acreedora', null, true, 'PASIVO'],
      ['3', 'PATRIMONIO NETO', null, 'patrimonio', 'acreedora', null, true, 'PATRIMONIO NETO'],
      ['4', 'INGRESOS', null, 'ingreso', 'acreedora', null, true, 'INGRESOS'],
      ['5', 'EGRESOS', null, 'egreso', 'deudora', null, true, 'EGRESOS'],
    ];
    const ids = new Map<string, string>();
    for (const [codigo, nombre, padre, tipo, naturaleza, moneda, esBase, nombreOriginal] of viejas) {
      const padreId = padre ? ids.get(padre)! : null;
      const [{ id }] = await tx<{ id: string }[]>`
        insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, es_base, nombre_original, subcuentas)
        values (${libro}, ${padreId}, ${padre}, ${codigo}, ${nombre}, ${tipo}, ${naturaleza}, ${padreId ? (moneda ?? 'ARS') : null},
          ${esBase}, ${nombreOriginal}, ${esBase ? (moneda ? 'no' : 'rubro') : null})
        returning id`;
      ids.set(codigo, id);
    }
    await tx`update public.cuentas c set
      cantidad_hijas = (select count(*)::int from public.cuentas h where h.padre_id = c.id),
      moneda = case when c.padre_id is null or exists (select 1 from public.cuentas h where h.padre_id = c.id) then null else coalesce(c.moneda, 'ARS') end
      where c.libro_id = ${libro}`;
    await tx`alter table public.cuentas enable trigger user`;

    // Una billetera MP sin movimientos apuntando a un par válido en A2: 1.2.02 (acreditar) y 1.1.03.01 (hija propia).
    await tx`alter table public.billeteras_mp disable trigger user`;
    await tx`insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id)
      values (${libro}, 'Billetera MP Inventada', ${ids.get('1.2.02')!}, ${ids.get('1.1.03.01')!})`;
    await tx`alter table public.billeteras_mp enable trigger user`;

    await tx`alter table public.cuentas disable trigger cuentas_con_subcuentas_activas`;
    await tx.unsafe(sqlMigracion);
    await tx`alter table public.cuentas enable trigger cuentas_con_subcuentas_activas`;

    const [bancoUno] = await tx<{ codigo: string; codigo_padre: string; activa: boolean; es_base: boolean; en_bancos: boolean }[]>`
      select codigo, codigo_padre, activa, es_base,
        finperz_privado.es_rol_o_descendiente(id, ${libro}, 'bancos_plataformas') as en_bancos
      from public.cuentas where id = ${ids.get('1.1.02')!}`;
    expect(bancoUno, '1.1.02 renombrada sin movimientos debe quedar activa bajo 1.1.01.03').toMatchObject({
      codigo_padre: '1.1.01.03', activa: true, es_base: false, en_bancos: true,
    });

    const [bancoDos] = await tx<{ codigo: string; codigo_padre: string; activa: boolean; es_base: boolean; en_bancos: boolean }[]>`
      select codigo, codigo_padre, activa, es_base,
        finperz_privado.es_rol_o_descendiente(id, ${libro}, 'bancos_plataformas') as en_bancos
      from public.cuentas where id = ${ids.get('1.1.04')!}`;
    expect(bancoDos, 'banco propio 1.1.04 debe quedar activo bajo 1.1.01.03').toMatchObject({
      codigo_padre: '1.1.01.03', activa: true, es_base: false, en_bancos: true,
    });

    const [ejemploAplanado] = await tx<{ codigo_padre: string; activa: boolean }[]>`
      select codigo_padre, activa from public.cuentas where id = ${ids.get('1.1.03')!}`;
    expect(ejemploAplanado, '1.1.03 agrupadora aplanada debe archivarse inactiva').toEqual({ codigo_padre: '1', activa: false });

    const [qrUsada] = await tx<{ codigo_padre: string; activa: boolean; en_saldos: boolean }[]>`
      select codigo_padre, activa,
        finperz_privado.es_rol_o_descendiente(id, ${libro}, 'saldos_a_liquidar') as en_saldos
      from public.cuentas where id = ${ids.get('1.2.02')!}`;
    expect(qrUsada, '1.2.02 usada en billeteras_mp debe quedar activa bajo 1.1.01.06').toEqual({
      codigo_padre: '1.1.01.06', activa: true, en_saldos: true,
    });
  };

  await enTransaccionDePrueba((tx) => probar(tx, bloque!));

  // Control negativo (1): si solo se miraran movimientos en renglones, la 1.1.02 renombrada sin movimientos se archivaría inactiva.
  const soloMovimientos = bloque!.replace(
    /v_en_uso := \([\s\S]+?\n {6}\);/,
    'v_en_uso := exists (select 1 from public.renglones where cuenta_id = v_cta.id);',
  );
  expect(soloMovimientos).not.toBe(bloque);
  await enTransaccionDePrueba(async (tx) => {
    await expect(probar(tx, soloMovimientos)).rejects.toMatchObject(enRojo);
  });

  // Control negativo (1b): si se quita solo el chequeo de billeteras_mp, 1.2.02 usada en billeteras_mp se archiva inactiva.
  const sinBilleteras = bloque!.replace(
    /or exists \(\s*select 1 from public\.billeteras_mp[\s\S]+?\n {8}\)/,
    '',
  );
  expect(sinBilleteras).not.toBe(bloque);
  await enTransaccionDePrueba(async (tx) => {
    await expect(probar(tx, sinBilleteras)).rejects.toThrow('1.2.02 usada en billeteras_mp');
  });

  // Control negativo (2): si las propias de la vieja 1.1 no se redirigen a 1.1.01.03, 1.1.04 queda fuera de 1.1.01.03 y del rol bancos_plataformas.
  const sinRedirigirUnoUno = bloque!.replace(
    "when pm.viejo_codigo in ('1.1', '1.1.02', '1.1.03') then '1.1.01.03'",
    "when pm.viejo_codigo in ('1.1.02', '1.1.03') then '1.1.01.03'",
  );
  expect(sinRedirigirUnoUno).not.toBe(bloque);
  await enTransaccionDePrueba(async (tx) => {
    await expect(probar(tx, sinRedirigirUnoUno)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · migración no pisa una cuenta propia que colisiona con un código base nuevo (ej. 5.3.09), con control negativo', async () => {
  const { persona, libro } = await libroNuevo();
  const migracionSql = readFileSync(new URL('../../supabase/migrations/20261208223000_plan_base_rubros_roles.sql', import.meta.url), 'utf8');
  const bloqueRaw = /-- MIGRAR_LIBROS_A3_INICIO\s+([\s\S]+?)\s+-- MIGRAR_LIBROS_A3_FIN/.exec(migracionSql)?.[1];
  const bloque = bloqueRaw
    ?.replaceAll('from finperz_privado.plan_base where codigo = v_nuevo', "from finperz_privado.plan_base where plan = 'negocio' and codigo = v_nuevo")
    .replaceAll('join finperz_privado.plan_base p on p.codigo = m.nuevo_codigo', "join finperz_privado.plan_base p on p.plan = 'negocio' and p.codigo = m.nuevo_codigo")
    .replaceAll('from finperz_privado.plan_base where semilla order by codigo', "from finperz_privado.plan_base where plan = 'negocio' and semilla and coalesce(rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar') order by codigo")
    .replaceAll('where p.codigo = c.codigo', "where p.plan = 'negocio' and p.codigo = c.codigo")
    .replaceAll('where pb.codigo = c.codigo', "where pb.plan = 'negocio' and pb.codigo = c.codigo")
    .replaceAll('from public.libros l\n    where exists', "from public.libros l\n    where l.plan = 'negocio' and exists");
  expect(bloque, 'bloque de migración en la migración A3').toBeDefined();

  const probar = async (tx: TransaccionPrueba, sqlMigracion: string) => {
    await tx`alter table public.cuentas disable trigger user`;
    await tx`delete from public.conteos_stock where libro_id = ${libro}`;
    await tx`delete from public.pares_stock where libro_id = ${libro}`;
    await tx`delete from public.terceros where libro_id = ${libro}`;
    await tx`delete from public.cuentas where libro_id = ${libro}`;
    const viejas: [string, string, string | null, string, string, string | null, boolean][] = [
      ['1', 'ACTIVO', null, 'activo', 'deudora', null, true],
      ['1.1', 'Disponibilidades', '1', 'activo', 'deudora', null, true],
      ['1.1.01', 'Caja', '1.1', 'activo', 'deudora', 'ARS', true],
      ['2', 'PASIVO', null, 'pasivo', 'acreedora', null, true],
      ['3', 'PATRIMONIO NETO', null, 'patrimonio', 'acreedora', null, true],
      ['4', 'INGRESOS', null, 'ingreso', 'acreedora', null, true],
      ['5', 'EGRESOS', null, 'egreso', 'deudora', null, true],
      ['5.3', 'Gastos de funcionamiento', '5', 'egreso', 'deudora', null, true],
      ['5.3.01', 'Alquiler', '5.3', 'egreso', 'deudora', 'ARS', true],
      // Cuenta propia creada antes de A3 en 5.3.09: choca con la nueva base 5.3.09 Publicidad y promociones.
      ['5.3.09', 'Fletes Inventados', '5.3', 'egreso', 'deudora', 'ARS', false],
    ];
    const ids = new Map<string, string>();
    for (const [codigo, nombre, padre, tipo, naturaleza, moneda, esBase] of viejas) {
      const padreId = padre ? ids.get(padre)! : null;
      const [{ id }] = await tx<{ id: string }[]>`
        insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, es_base, nombre_original, subcuentas)
        values (${libro}, ${padreId}, ${padre}, ${codigo}, ${nombre}, ${tipo}, ${naturaleza}, ${padreId ? (moneda ?? 'ARS') : null},
          ${esBase}, ${esBase ? nombre : null}, ${esBase ? (moneda ? 'no' : 'rubro') : null})
        returning id`;
      ids.set(codigo, id);
    }
    await tx`update public.cuentas c set
      cantidad_hijas = (select count(*)::int from public.cuentas h where h.padre_id = c.id),
      moneda = case when c.padre_id is null or exists (select 1 from public.cuentas h where h.padre_id = c.id) then null else coalesce(c.moneda, 'ARS') end
      where c.libro_id = ${libro}`;
    await tx`alter table public.cuentas enable trigger user`;

    const fletesId = ids.get('5.3.09')!;
    const [{ id: asientoId }] = await tx<{ id: string }[]>`
      insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (${libro}, '2026-01-05', 'manual', 'Gasto inventado en Fletes antes de A3', ${persona.id}, 'persona', 'api') returning id`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
      (${asientoId}, 1, ${fletesId}, 12000, 0, 'ARS'),
      (${asientoId}, 2, ${ids.get('1.1.01')!}, 0, 12000, 'ARS')`;

    await tx`alter table public.cuentas disable trigger cuentas_con_subcuentas_activas`;
    await tx.unsafe(sqlMigracion);
    await tx`alter table public.cuentas enable trigger cuentas_con_subcuentas_activas`;

    const [fletes] = await tx<{ id: string; codigo: string; nombre: string; tipo: string; es_base: boolean; rol: string | null; saldo: string }[]>`
      select c.id, c.codigo, c.nombre, c.tipo, c.es_base, c.rol, coalesce(sum(r.debe - r.haber), 0)::text as saldo
      from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.id = ${fletesId} group by c.id`;
    expect(fletes, 'Fletes Inventados conserva su id, nombre, condición de propia y saldo en 5.3.50').toEqual({
      id: fletesId, codigo: '5.3.50', nombre: 'Fletes Inventados', tipo: 'egreso', es_base: false, rol: null, saldo: '12000',
    });

    const [publicidad] = await tx<{ id: string; codigo: string; nombre: string; es_base: boolean; rol: string | null; saldo: string }[]>`
      select c.id, c.codigo, c.nombre, c.es_base, c.rol, coalesce(sum(r.debe - r.haber), 0)::text as saldo
      from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = ${libro} and c.codigo = '5.3.09' group by c.id`;
    expect(publicidad, 'Publicidad se crea como base nueva con su propio id y saldo 0').toMatchObject({
      codigo: '5.3.09', nombre: 'Publicidad y promociones', es_base: true, rol: 'publicidad', saldo: '0',
    });
    expect(publicidad.id).not.toBe(fletesId);
  };

  await enTransaccionDePrueba((tx) => probar(tx, bloque!));

  // Control negativo: si el mapeo de 3.*/4.*/5.* no comprueba viejo_es_base, Fletes queda pisada como base de Publicidad.
  const sinChequearBase = bloque!.replace(
    "where not m.migrada and m.viejo_es_base and p.codigo = m.viejo_codigo and split_part(m.viejo_codigo, '.', 1) in ('3', '4', '5');",
    "where not m.migrada and p.codigo = m.viejo_codigo and split_part(m.viejo_codigo, '.', 1) in ('3', '4', '5');",
  );
  expect(sinChequearBase).not.toBe(bloque);
  await enTransaccionDePrueba(async (tx) => {
    await expect(probar(tx, sinChequearBase)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · migración actualiza las referencias de un mapa de cobros ya guardado sin volver a guardarlo, con control negativo', async () => {
  const { libro } = await libroNuevo();
  const migracionSql = readFileSync(new URL('../../supabase/migrations/20261208223000_plan_base_rubros_roles.sql', import.meta.url), 'utf8');
  const bloqueRaw = /-- MIGRAR_LIBROS_A3_INICIO\s+([\s\S]+?)\s+-- MIGRAR_LIBROS_A3_FIN/.exec(migracionSql)?.[1];
  const bloque = bloqueRaw
    ?.replaceAll('from finperz_privado.plan_base where codigo = v_nuevo', "from finperz_privado.plan_base where plan = 'negocio' and codigo = v_nuevo")
    .replaceAll('join finperz_privado.plan_base p on p.codigo = m.nuevo_codigo', "join finperz_privado.plan_base p on p.plan = 'negocio' and p.codigo = m.nuevo_codigo")
    .replaceAll('from finperz_privado.plan_base where semilla order by codigo', "from finperz_privado.plan_base where plan = 'negocio' and semilla and coalesce(rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar') order by codigo")
    .replaceAll('where p.codigo = c.codigo', "where p.plan = 'negocio' and p.codigo = c.codigo")
    .replaceAll('where pb.codigo = c.codigo', "where pb.plan = 'negocio' and pb.codigo = c.codigo")
    .replaceAll('from public.libros l\n    where exists', "from public.libros l\n    where l.plan = 'negocio' and exists");
  expect(bloque, 'bloque de migración en la migración A3').toBeDefined();

  const probar = async (tx: TransaccionPrueba, sqlMigracion: string) => {
    await tx`alter table public.cuentas disable trigger user`;
    await tx`delete from public.conteos_stock where libro_id = ${libro}`;
    await tx`delete from public.pares_stock where libro_id = ${libro}`;
    await tx`delete from public.terceros where libro_id = ${libro}`;
    await tx`delete from public.cuentas where libro_id = ${libro}`;
    const viejas: [string, string, string | null, string, string, string | null, boolean][] = [
      ['1', 'ACTIVO', null, 'activo', 'deudora', null, true],
      ['1.1', 'Disponibilidades', '1', 'activo', 'deudora', null, true],
      ['1.1.01', 'Caja', '1.1', 'activo', 'deudora', 'ARS', true],
      ['1.1.02', 'Banco – cuenta corriente (ejemplo)', '1.1', 'activo', 'deudora', 'ARS', true],
      ['1.1.03', 'Billetera virtual (ejemplo)', '1.1', 'activo', 'deudora', 'ARS', true],
      ['1.2', 'Créditos', '1', 'activo', 'deudora', null, true],
      ['1.2.02', 'QR y billeteras a acreditar', '1.2', 'activo', 'deudora', 'ARS', true],
      ['2', 'PASIVO', null, 'pasivo', 'acreedora', null, true],
      ['3', 'PATRIMONIO NETO', null, 'patrimonio', 'acreedora', null, true],
      ['4', 'INGRESOS', null, 'ingreso', 'acreedora', null, true],
      ['5', 'EGRESOS', null, 'egreso', 'deudora', null, true],
    ];
    const ids = new Map<string, string>();
    for (const [codigo, nombre, padre, tipo, naturaleza, moneda, esBase] of viejas) {
      const padreId = padre ? ids.get(padre)! : null;
      const [{ id }] = await tx<{ id: string }[]>`
        insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, es_base, nombre_original, subcuentas)
        values (${libro}, ${padreId}, ${padre}, ${codigo}, ${nombre}, ${tipo}, ${naturaleza}, ${padreId ? (moneda ?? 'ARS') : null},
          ${esBase}, ${esBase ? nombre : null}, ${esBase ? (moneda ? 'no' : 'rubro') : null})
        returning id`;
      ids.set(codigo, id);
    }
    await tx`update public.cuentas c set
      cantidad_hijas = (select count(*)::int from public.cuentas h where h.padre_id = c.id),
      moneda = case when c.padre_id is null or exists (select 1 from public.cuentas h where h.padre_id = c.id) then null else coalesce(c.moneda, 'ARS') end
      where c.libro_id = ${libro}`;
    await tx`alter table public.cuentas enable trigger user`;

    // Mapa de cobros guardado en formato anterior a A3 con cero asientos.
    const caminosViejos = [
      {
        canal: 'efectivo', titulo: 'Efectivo', controles: [],
        nodos: [
          { nombre: 'Venta cargada a mano', cuenta_codigo: null },
          { nombre: 'Caja', cuenta_codigo: '1.1.01' },
          { nombre: 'Banco Inventado', cuenta_codigo: '1.1.02' },
        ],
      },
      {
        canal: 'mercado_pago', titulo: 'Mercado Pago · QR y Point', controles: [],
        nodos: [
          { nombre: 'Venta cargada a mano', cuenta_codigo: null },
          { nombre: 'QR y Point a acreditar', cuenta_codigo: '1.2.02' },
          { nombre: 'Mercado Pago disponible', cuenta_codigo: '1.1.03' },
          { nombre: 'Banco Inventado', cuenta_codigo: '1.1.02' },
        ],
      },
    ];
    await tx`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, ${JSON.stringify(caminosViejos)}::text::jsonb)`;

    await tx`alter table public.cuentas disable trigger cuentas_con_subcuentas_activas`;
    await tx.unsafe(sqlMigracion);
    await tx`alter table public.cuentas enable trigger cuentas_con_subcuentas_activas`;

    const [{ caminos }] = await tx<{ caminos: { canal: string; nodos: { nombre: string; cuenta_codigo: string | null }[] }[] }[]>`
      select caminos from public.mapas_cobro where libro_id = ${libro}`;
    const cuentasLibro = await tx<{ id: string; codigo: string; imputable: boolean; activa: boolean }[]>`
      select id, codigo, imputable, activa from public.cuentas where libro_id = ${libro}`;
    const porCodigo = new Map(cuentasLibro.map((c) => [c.codigo, c]));

    const efectivo = caminos.find((c) => c.canal === 'efectivo')!;
    expect(efectivo.nodos[0]).toEqual({ nombre: 'Venta cargada a mano', cuenta_codigo: null });
    const nodoCaja = porCodigo.get(efectivo.nodos[1].cuenta_codigo!);
    expect(nodoCaja, 'el nodo Caja del mapa debe seguir apuntando a la cuenta Caja imputable').toEqual({
      id: ids.get('1.1.01'), codigo: '1.1.01.01', imputable: true, activa: true,
    });
    const nodoBanco = porCodigo.get(efectivo.nodos[2].cuenta_codigo!);
    expect(nodoBanco, 'el nodo Banco del mapa debe apuntar al mismo banco activo bajo 1.1.01.03').toMatchObject({
      id: ids.get('1.1.02'), imputable: true, activa: true,
    });
    expect(nodoBanco!.codigo).toMatch(/^1\.1\.01\.03\./);

    const mp = caminos.find((c) => c.canal === 'mercado_pago')!;
    const nodoQr = porCodigo.get(mp.nodos[1].cuenta_codigo!);
    expect(nodoQr, 'el nodo QR del mapa debe apuntar a la misma cuenta activa bajo 1.1.01.06').toMatchObject({
      id: ids.get('1.2.02'), imputable: true, activa: true,
    });
    expect(nodoQr!.codigo).toMatch(/^1\.1\.01\.06\./);
    const nodoMp = porCodigo.get(mp.nodos[2].cuenta_codigo!);
    expect(nodoMp, 'el nodo MP disponible del mapa debe apuntar a la misma cuenta activa bajo 1.1.01.03').toMatchObject({
      id: ids.get('1.1.03'), imputable: true, activa: true,
    });
    expect(nodoMp!.codigo).toMatch(/^1\.1\.01\.03\./);
  };

  await enTransaccionDePrueba((tx) => probar(tx, bloque!));

  // Control negativo: sin actualizar public.mapas_cobro en la migración, los nodos quedan con códigos viejos (1.1.01/1.1.02).
  const sinActualizarMapa = bloque!.replace(
    /update public\.mapas_cobro mc[\s\S]+?where mc\.libro_id = v_libro\.id;/,
    '',
  );
  expect(sinActualizarMapa).not.toBe(bloque);
  await enTransaccionDePrueba(async (tx) => {
    await expect(probar(tx, sinActualizarMapa)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · migración con subcuentas bajo 1.2.02 y 1.1.03 actualiza el mapa guardado a cuentas activas, con control negativo', async () => {
  const { libro } = await libroNuevo();
  const migracionSql = readFileSync(new URL('../../supabase/migrations/20261208223000_plan_base_rubros_roles.sql', import.meta.url), 'utf8');
  const bloqueRaw = /-- MIGRAR_LIBROS_A3_INICIO\s+([\s\S]+?)\s+-- MIGRAR_LIBROS_A3_FIN/.exec(migracionSql)?.[1];
  const bloque = bloqueRaw
    ?.replaceAll('from finperz_privado.plan_base where codigo = v_nuevo', "from finperz_privado.plan_base where plan = 'negocio' and codigo = v_nuevo")
    .replaceAll('join finperz_privado.plan_base p on p.codigo = m.nuevo_codigo', "join finperz_privado.plan_base p on p.plan = 'negocio' and p.codigo = m.nuevo_codigo")
    .replaceAll('from finperz_privado.plan_base where semilla order by codigo', "from finperz_privado.plan_base where plan = 'negocio' and semilla and coalesce(rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar') order by codigo")
    .replaceAll('where p.codigo = c.codigo', "where p.plan = 'negocio' and p.codigo = c.codigo")
    .replaceAll('where pb.codigo = c.codigo', "where pb.plan = 'negocio' and pb.codigo = c.codigo")
    .replaceAll('from public.libros l\n    where exists', "from public.libros l\n    where l.plan = 'negocio' and exists");
  expect(bloque, 'bloque de migración en la migración A3').toBeDefined();

  const probar = async (tx: TransaccionPrueba, sqlMigracion: string) => {
    await tx`alter table public.cuentas disable trigger user`;
    await tx`delete from public.conteos_stock where libro_id = ${libro}`;
    await tx`delete from public.pares_stock where libro_id = ${libro}`;
    await tx`delete from public.terceros where libro_id = ${libro}`;
    await tx`delete from public.cuentas where libro_id = ${libro}`;
    const viejas: [string, string, string | null, string, string, string | null, boolean][] = [
      ['1', 'ACTIVO', null, 'activo', 'deudora', null, true],
      ['1.1', 'Disponibilidades', '1', 'activo', 'deudora', null, true],
      ['1.1.01', 'Caja', '1.1', 'activo', 'deudora', 'ARS', true],
      ['1.1.02', 'Banco Inventado', '1.1', 'activo', 'deudora', 'ARS', true],
      ['1.1.03', 'Billetera virtual (ejemplo)', '1.1', 'activo', 'deudora', null, true],
      ['1.1.03.01', 'MP Disponible Principal', '1.1.03', 'activo', 'deudora', 'ARS', false],
      ['1.2', 'Créditos', '1', 'activo', 'deudora', null, true],
      ['1.2.02', 'QR y billeteras a acreditar', '1.2', 'activo', 'deudora', null, true],
      ['1.2.02.01', 'QR MP Principal', '1.2.02', 'activo', 'deudora', 'ARS', false],
      ['2', 'PASIVO', null, 'pasivo', 'acreedora', null, true],
      ['3', 'PATRIMONIO NETO', null, 'patrimonio', 'acreedora', null, true],
      ['4', 'INGRESOS', null, 'ingreso', 'acreedora', null, true],
      ['5', 'EGRESOS', null, 'egreso', 'deudora', null, true],
    ];
    const ids = new Map<string, string>();
    for (const [codigo, nombre, padre, tipo, naturaleza, moneda, esBase] of viejas) {
      const padreId = padre ? ids.get(padre)! : null;
      const [{ id }] = await tx<{ id: string }[]>`
        insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, es_base, nombre_original, subcuentas)
        values (${libro}, ${padreId}, ${padre}, ${codigo}, ${nombre}, ${tipo}, ${naturaleza}, ${padreId ? (moneda ?? 'ARS') : null},
          ${esBase}, ${esBase ? nombre : null}, ${esBase ? (moneda ? 'no' : 'rubro') : null})
        returning id`;
      ids.set(codigo, id);
    }
    await tx`update public.cuentas c set
      cantidad_hijas = (select count(*)::int from public.cuentas h where h.padre_id = c.id),
      moneda = case when c.padre_id is null or exists (select 1 from public.cuentas h where h.padre_id = c.id) then null else coalesce(c.moneda, 'ARS') end
      where c.libro_id = ${libro}`;
    await tx`alter table public.cuentas enable trigger user`;

    await tx`alter table public.billeteras_mp disable trigger user`;
    await tx`insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id)
      values (${libro}, 'MP Principal Inventada', ${ids.get('1.2.02.01')!}, ${ids.get('1.1.03.01')!})`;
    await tx`alter table public.billeteras_mp enable trigger user`;

    // Mapa guardado en A2 con cero asientos, apuntando a las agrupadoras 1.2.02 y 1.1.03.
    const caminosViejos = [
      {
        canal: 'mercado_pago', titulo: 'Mercado Pago · QR y Point', controles: [],
        nodos: [
          { nombre: 'Venta cargada a mano', cuenta_codigo: null },
          { nombre: 'QR y Point a acreditar', cuenta_codigo: '1.2.02' },
          { nombre: 'Mercado Pago disponible', cuenta_codigo: '1.1.03' },
          { nombre: 'Banco Inventado', cuenta_codigo: '1.1.02' },
        ],
      },
    ];
    await tx`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, ${JSON.stringify(caminosViejos)}::text::jsonb)`;

    await tx`alter table public.cuentas disable trigger cuentas_con_subcuentas_activas`;
    await tx.unsafe(sqlMigracion);
    await tx`alter table public.cuentas enable trigger cuentas_con_subcuentas_activas`;

    const [{ caminos }] = await tx<{ caminos: { canal: string; nodos: { nombre: string; cuenta_codigo: string | null }[] }[] }[]>`
      select caminos from public.mapas_cobro where libro_id = ${libro}`;
    const cuentasLibro = await tx<{ id: string; codigo: string; activa: boolean; rol: string | null }[]>`
      select id, codigo, activa, rol from public.cuentas where libro_id = ${libro}`;
    const porCodigo = new Map(cuentasLibro.map((c) => [c.codigo, c]));

    const mp = caminos.find((c) => c.canal === 'mercado_pago')!;
    const nodoQr = porCodigo.get(mp.nodos[1].cuenta_codigo!);
    expect(nodoQr, 'QR y Point a acreditar debe apuntar a la hija propia activa 1.1.01.06.50').toEqual({
      id: ids.get('1.2.02.01'), codigo: '1.1.01.06.50', activa: true, rol: null,
    });
    const nodoMp = porCodigo.get(mp.nodos[2].cuenta_codigo!);
    expect(nodoMp, 'Mercado Pago disponible debe apuntar al rubro activo 1.1.01.03').toMatchObject({
      codigo: '1.1.01.03', activa: true, rol: 'bancos_plataformas',
    });
    const nodoBanco = porCodigo.get(mp.nodos[3].cuenta_codigo!);
    expect(nodoBanco, 'Banco Inventado debe apuntar a su propia activa bajo 1.1.01.03').toMatchObject({
      id: ids.get('1.1.02'), activa: true,
    });
  };

  await enTransaccionDePrueba((tx) => probar(tx, bloque!));

  // Control negativo: si el mapa usa m.nuevo_codigo sin redirigir agrupadoras archivadas, QR y Disponible apuntan al archivo inactivo.
  const sinRedirigirArchivadas = bloque!.replace(
    /when c\.activa then m\.nuevo_codigo[\s\S]+?else m\.nuevo_codigo/,
    'when true then m.nuevo_codigo',
  );
  expect(sinRedirigirArchivadas).not.toBe(bloque);
  await enTransaccionDePrueba(async (tx) => {
    await expect(probar(tx, sinRedirigirArchivadas)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A3 · el rol de una cuenta base es inmutable (409); sin la comparación de rol, la prueba se pone en rojo', async () => {
  const { persona, libro } = await libroNuevo();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');

  const intentos = {
    'cambiar a otro rol': (tx: TransaccionPrueba) => tx`update public.cuentas set rol = 'rol_inventado' where id = ${caja}`,
    'vaciar rol': (tx: TransaccionPrueba) => tx`update public.cuentas set rol = null where id = ${caja}`,
  };

  for (const [caso, intento] of Object.entries(intentos)) {
    const comprobar = async (tx: TransaccionPrueba) => {
      await expect(tx.savepoint((sp) => intento(sp)), caso)
        .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_base_inmutables' });
    };
    await enTransaccionDePrueba(comprobar);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'finperz_privado.proteger_cuenta_base()', 'new.rol', 'old.rol');
      await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
    });
  }
});
