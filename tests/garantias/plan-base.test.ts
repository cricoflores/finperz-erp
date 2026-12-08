// R1-A2 (#95): plan base inmutable, cuentas propias y billeteras de Mercado Pago. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as convertir } from '../../apps/web/app/api/v1/cuentas/[id]/agrupadora/route';
import { PUT as renombrar } from '../../apps/web/app/api/v1/cuentas/[id]/nombre/route';
import { POST as crearSubcuenta } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { GET as listarBilleteras, PUT as configurarBilletera } from '../../apps/web/app/api/v1/libros/[id]/billeteras-mp/route';
import { POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { DELETE as borrarCuenta, GET as detalleCuenta } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
import { GET as saldo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/saldo/route';
import { GET as cuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarMp } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/route';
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

function crear(persona: Sesion, padre: string, nombre: string, clave = randomUUID()) {
  return crearSubcuenta(solicitud(persona.token, `/cuentas/${padre}/subcuentas`, 'POST', { nombre }, clave), contexto(padre));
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

function reporte(persona: Sesion, libro: string, prefijo: string, importes: string[], billeteraId?: string) {
  return importarMp(solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago`, 'POST', {
    nombre_archivo: `reporte-${prefijo}.json`,
    ...(billeteraId && { billetera_id: billeteraId }),
    filas: importes.map((importe, i) => ({
      operacion_id: `${prefijo}-${i + 1}`, fecha, punto_venta: 'caja-inventada', referencia_pedido: null, importe,
    })),
  }), contexto(libro));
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

test('un libro nuevo trae todo el plan base marcado, con su nombre original y sin hijas bajo 1.1.03', async () => {
  const { persona, libro } = await libroNuevo();
  await conPostgres(async (bd) => {
    const marcadas = await bd`select c.codigo, c.es_base, c.nombre_original, c.subcuentas, p.nombre, p.subcuentas as del_plan
      from public.cuentas c left join finperz_privado.plan_base p on p.codigo = c.codigo
      where c.libro_id = ${libro} order by c.codigo`;
    const semilla = await bd`select codigo from finperz_privado.plan_base where semilla order by codigo`;
    expect(marcadas.map(({ codigo }) => codigo)).toEqual(semilla.map(({ codigo }) => codigo));
    for (const cuenta of marcadas) {
      expect(cuenta, cuenta.codigo).toMatchObject({ es_base: true, nombre_original: cuenta.nombre, subcuentas: cuenta.del_plan });
    }
    expect(marcadas.filter(({ codigo }) => codigo.startsWith('1.1.03.'))).toHaveLength(0);
    // Solo las bases listadas en la ficha admiten subcuentas siendo imputables; Caja, Ventas, Propinas y Redondeo no.
    expect((await bd`select codigo from finperz_privado.plan_base where subcuentas = 'opcional' order by codigo`)
      .map(({ codigo }) => codigo)).toEqual(['1.1.03', '1.2.01', '1.2.02', '1.2.05', '1.2.08']);
    expect((await bd`select codigo from finperz_privado.plan_base
      where codigo in ('1.1.01', '4.1.01', '4.1.02', '2.6.01', '5.6.02') and subcuentas = 'no'`)).toHaveLength(5);
  });
  const caja = await cuentaDe(persona, libro, '1.1.01');
  expect(await conEstado(detalle(persona, libro, caja), 200)).toMatchObject({
    codigo: '1.1.01', nombre: 'Caja', nombre_original: 'Caja', es_base: true, admite_subcuentas: false,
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
    await tx`update public.cuentas set es_base = false, nombre_original = null, subcuentas = null where libro_id = ${libro}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    await tx`alter table public.cuentas disable trigger cuentas_plan_base`;
    await tx`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '5.3.40', 'Gasto propio anterior', 'egreso', 'deudora', 'ARS'
      from public.cuentas where libro_id = ${libro} and codigo = '5.3'`;
    await tx`alter table public.cuentas enable trigger cuentas_plan_base`;
    await tx`update public.cuentas set nombre = 'Caja del salón' where libro_id = ${libro} and codigo = '1.1.01'`;
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx.unsafe(marcar!);
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    const filas = await tx`select codigo, es_base, nombre, nombre_original from public.cuentas where libro_id = ${libro}`;
    expect(filas.filter(({ es_base }) => !es_base).map(({ codigo }) => codigo)).toEqual(['5.3.40']);
    expect(filas.find(({ codigo }) => codigo === '1.1.01')).toMatchObject({ nombre: 'Caja del salón', nombre_original: 'Caja' });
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
      select ${libro}, id, '1.1.04', 'Disfrazada', 'activo', 'deudora', 'ARS' from public.cuentas where libro_id = ${libro} and codigo = '1.1'`))
      .resolves.toBeDefined();
    await expect(tx.savepoint((sp) => sp`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '1.2.06', 'Ficha B', 'activo', 'deudora', 'ARS' from public.cuentas where libro_id = ${libro} and codigo = '1.2'`))
      .resolves.toBeDefined();
    await tx`delete from public.cuentas where libro_id = ${libro} and codigo in ('1.1.04', '1.2.06')`;
    await expect(tx.savepoint((sp) => sp`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '1.3.01.01', 'Mal ubicada', 'activo', 'deudora', 'ARS' from public.cuentas where libro_id = ${libro} and codigo = '1.3.01'`))
      .rejects.toMatchObject({ code: 'FZ409' });
  });
});

test('renombrar una cuenta base queda auditado, conserva código y asientos, y el detalle muestra los dos nombres', async () => {
  const { persona, libro, sujeto } = await libroNuevo();
  const varios = await cuentaDe(persona, libro, '5.3.07');
  const caja = await cuentaDe(persona, libro, '1.1.01');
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

test('crear_cuenta toma el siguiente código libre, con auditoría, y da 409 bajo Caja, Ventas, Propinas o Redondeo', async () => {
  const { persona, libro, sujeto } = await libroNuevo();
  const tarjetas = await cuentaDe(persona, libro, '1.2.01');
  await conEstado(convertir(solicitud(persona.token, `/cuentas/${tarjetas}/agrupadora`, 'POST', {
    fecha, motivo: 'Tres procesadores inventados', subcuentas: [
      { codigo: '1.2.01.01', nombre: 'Payway a acreditar', importe: '0' },
      { codigo: '1.2.01.02', nombre: 'Getnet a acreditar', importe: '0' },
      { codigo: '1.2.01.03', nombre: 'Nave a acreditar', importe: '0' },
    ],
  }), contexto(tarjetas)), 200);
  const clave = randomUUID();
  const nueva = await conEstado(crear(persona, tarjetas, 'Procesador inventado a acreditar', clave), 201);
  expect(nueva).toMatchObject({ codigo: '1.2.01.04', nombre: 'Procesador inventado a acreditar' });
  // G4: la misma clave no crea una cuenta duplicada.
  expect(await conEstado(crear(persona, tarjetas, 'Procesador inventado a acreditar', clave), 201)).toEqual(nueva);
  expect(await conEstado(detalle(persona, libro, nueva.id), 200)).toMatchObject({ es_base: false, nombre_original: null });

  // Bajo una cuenta propia también funciona.
  expect(await conEstado(crear(persona, nueva.id, 'Terminal inventada'), 201)).toMatchObject({ codigo: '1.2.01.04.01' });
  // Bajo un rubro, saltea los códigos reservados por el plan base.
  expect(await conEstado(crear(persona, await cuentaDe(persona, libro, '1.2'), 'Crédito propio inventado'), 201))
    .toMatchObject({ codigo: '1.2.09' });

  for (const codigo of ['1.1.01', '4.1.01', '4.1.02', '2.6.01', '5.6.02']) {
    const respuesta = await conEstado(crear(persona, await cuentaDe(persona, libro, codigo), 'No corresponde'), 409);
    expect(respuesta.error, codigo).toContain('no admite subcuentas');
  }
  await conPostgres(async (bd) => {
    expect(await bd`select codigo from public.cuentas where libro_id = ${libro} and codigo like '1.2.01.04%' order by codigo`)
      .toEqual([{ codigo: '1.2.01.04' }, { codigo: '1.2.01.04.01' }]);
    expect(await bd`select detalle->>'codigo' as codigo from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'crear_cuenta' order by id`)
      .toEqual([{ codigo: '1.2.01.04' }, { codigo: '1.2.01.04.01' }, { codigo: '1.2.09' }]);
  });

  // Una cuenta imputable con saldo se convierte con su reparto, no con crear_cuenta.
  const caja = await cuentaDe(persona, libro, '1.1.01');
  const libre = await conEstado(crear(persona, await cuentaDe(persona, libro, '5.3'), 'Gasto con saldo'), 201);
  await conEstado(asiento(persona, libro, [{ cuenta_id: libre.id, debe: '1' }, { cuenta_id: caja, haber: '1' }]), 201);
  expect((await conEstado(crear(persona, libre.id, 'Debajo de una con saldo'), 409)).error).toContain('tiene saldo');

  // Control negativo: sin la defensa de la base, Propinas ganaría una subcuenta.
  const propinas = await cuentaDe(persona, libro, '2.6.01');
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

test('dos billeteras MP con hijas propias de 1.2.02 y 1.1.03: cada crédito cancela su hija y mueve solo su disponible', async () => {
  const { persona, libro } = await libroNuevo();
  const qr = await cuentaDe(persona, libro, '1.2.02');
  const disponible = await cuentaDe(persona, libro, '1.1.03');
  const ventas = await cuentaDe(persona, libro, '4.1.01');
  const convertida = await conEstado(convertir(solicitud(persona.token, `/cuentas/${qr}/agrupadora`, 'POST', {
    fecha, motivo: 'Dos billeteras inventadas', subcuentas: [
      { nombre: 'QR Billetera Uno a acreditar', importe: '0' }, { nombre: 'QR Billetera Dos a acreditar', importe: '0' },
    ],
  }), contexto(qr)), 200);
  const [qrUno, qrDos] = convertida.subcuentas as { id: string; codigo: string }[];
  expect([qrUno.codigo, qrDos.codigo]).toEqual(['1.2.02.01', '1.2.02.02']);
  const mpUno = await conEstado(crear(persona, disponible, 'Billetera Uno inventada'), 201);
  const mpDos = await conEstado(crear(persona, disponible, 'Billetera Dos inventada'), 201);
  expect([mpUno.codigo, mpDos.codigo]).toEqual(['1.1.03.01', '1.1.03.02']);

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
      expect.objectContaining({ nombre: 'Billetera Dos', cuenta_acreditar_codigo: '1.2.02.02', cuenta_disponible_codigo: '1.1.03.02' }),
      expect.objectContaining({ nombre: 'Billetera Uno', cuenta_acreditar_codigo: '1.2.02.01', cuenta_disponible_codigo: '1.1.03.01' }),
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
      "then finperz_privado.base_o_hija(new.contrapartida_id, new.libro_id, '1.2.02')");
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

test('una billetera con las bases 1.2.02 y 1.1.03 funciona mientras 1.1.03 no tenga hijas', async () => {
  const { persona, libro } = await libroNuevo();
  const qr = await cuentaDe(persona, libro, '1.2.02');
  const disponible = await cuentaDe(persona, libro, '1.1.03');
  const base = await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Base', cuenta_acreditar_id: qr, cuenta_disponible_id: disponible,
  }), 200);
  const importacion = await conEstado(reporte(persona, libro, 'base', ['700'], base.id), 201);
  expect((await propuestasDe(persona, libro, importacion.id)).map((p) => [p.cuenta_origen_id, p.contrapartida_id]))
    .toEqual([[disponible, qr]]);
  // Sin elegir billetera, también usa las bases mientras no tengan hijas.
  const sinElegir = await conEstado(reporte(persona, libro, 'sin-elegir', ['300']), 201);
  expect((await propuestasDe(persona, libro, sinElegir.id)).map((p) => [p.cuenta_origen_id, p.contrapartida_id]))
    .toEqual([[disponible, qr]]);

  await conEstado(crear(persona, disponible, 'Billetera hija inventada'), 201);
  expect((await conEstado(reporte(persona, libro, 'base-con-hijas', ['800'], base.id), 409)).error).toContain('ya no son imputables');
  expect((await conEstado(reporte(persona, libro, 'sin-elegir-con-hijas', ['800']), 409)).error).toContain('tiene subcuentas');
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
  const qr = await cuentaDe(dueno, libro, '1.2.02');
  const disponible = await cuentaDe(dueno, libro, '1.1.03');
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
    'finperz_privado.crear_cuenta(uuid,text)': (tx: TransaccionPrueba) => enSql(tx, 'crear_cuenta', { cuenta_id: rubro, nombre: 'Cuenta del contador' }),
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
  // 1.2.08 es del plan base pero un libro nuevo no la trae: el alta directa (como lo haría una función nueva) la valida.
  const alta = (tx: TransaccionPrueba, padre: string, tipo: string) => tx.savepoint((sp) => sp`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select ${libro}, id, '1.2.08', 'Socios inventados', ${tipo}, 'deudora', 'ARS'
      from public.cuentas where libro_id = ${libro} and codigo = ${padre}`);
  const mal = {
    'otro padre': (tx: TransaccionPrueba) => alta(tx, '1.1', 'activo'),
    'otro tipo': (tx: TransaccionPrueba) => alta(tx, '1.2', 'pasivo'),
  };
  for (const [caso, intento] of Object.entries(mal)) {
    const comprobar = async (tx: TransaccionPrueba) => {
      await expect(intento(tx), caso).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_codigo_del_plan_base' });
    };
    await enTransaccionDePrueba(comprobar);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()',
        'if v_plan.padre is distinct from new.codigo_padre or v_plan.tipo <> new.tipo then', 'if false then');
      await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
    });
  }
  // Bajo su padre y con su tipo, entra marcada como base.
  await enTransaccionDePrueba(async (tx) => {
    await alta(tx, '1.2', 'activo');
    expect(await tx`select es_base, nombre_original, subcuentas from public.cuentas where libro_id = ${libro} and codigo = '1.2.08'`)
      .toEqual([{ es_base: true, nombre_original: 'Cuentas particulares de socios', subcuentas: 'opcional' }]);
  });
  expect((await plan(persona, libro)).some(({ codigo }) => codigo === '1.2.08')).toBe(false);
});

test('un reporte importado sin billetera no se reimporta con una billetera que cancela otra cuenta (409)', async () => {
  const { persona, libro } = await libroNuevo();
  const qr = await cuentaDe(persona, libro, '1.2.02');
  const disponible = await cuentaDe(persona, libro, '1.1.03');
  await conEstado(reporte(persona, libro, 'reimportado', ['900']), 201);
  const { subcuentas: [hija] } = await conEstado(convertir(solicitud(persona.token, `/cuentas/${qr}/agrupadora`, 'POST', {
    fecha, motivo: 'Billetera inventada', subcuentas: [{ nombre: 'QR Billetera Inventada a acreditar', importe: '0' }],
  }), contexto(qr)), 200);
  const configurada = await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Inventada', cuenta_acreditar_id: hija.id, cuenta_disponible_id: disponible,
  }), 200);
  // Misma cuenta disponible (1.1.03), pero otra a acreditar: devolver la importación anterior la dejaría contra 1.2.02.
  expect((await conEstado(reporte(persona, libro, 'reimportado', ['900'], configurada.id), 409)).error).toContain('otra billetera');

  const [{ huella }] = await conPostgres((bd) => bd`select huella from public.importaciones where libro_id = ${libro}`);
  const datos = {
    libro_id: libro, nombre_archivo: 'reporte-reimportado.json', billetera_id: configurada.id, huella,
    filas: [{ operacion_id: 'reimportado-1', fecha, punto_venta: 'caja-inventada', referencia_pedido: null, importe: '900' }],
  };
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_creditos_mp', datos)), 'reimportar con otra billetera')
      .rejects.toMatchObject({ code: 'FZ409' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_creditos_mp(uuid,jsonb)',
      'if (v_anterior.cuenta_origen_id, v_anterior.billetera_mp_id) is distinct from (v_billetera, v_billetera_mp.id) then',
      'if v_anterior.cuenta_origen_id is distinct from v_billetera then');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('G5: las cuentas propias y las billeteras de otro libro no se ven ni se usan', async () => {
  const ajeno = await libroNuevo();
  const propio = await libroNuevo();
  const disponibleAjena = await cuentaDe(ajeno.persona, ajeno.libro, '1.1.03');
  const { id: propiaAjena } = await conEstado(crear(ajeno.persona, disponibleAjena, 'Billetera ajena inventada'), 201);
  const qrAjena = await cuentaDe(ajeno.persona, ajeno.libro, '1.2.02');
  const { id: billeteraAjena } = await conEstado(billetera(ajeno.persona, ajeno.libro, {
    nombre: 'Ajena', cuenta_acreditar_id: qrAjena, cuenta_disponible_id: propiaAjena,
  }), 200);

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
    nombre: 'Mezclada', cuenta_acreditar_id: await cuentaDe(persona, propio.libro, '1.2.02'), cuenta_disponible_id: propiaAjena,
  }), 400);
  await conEstado(reporte(persona, propio.libro, 'ajena', ['100'], billeteraAjena), 400);
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
      expect(await tx`select id from public.cuentas where id = ${propiaAjena}`).toHaveLength(0);
      expect(await tx`select id from public.billeteras_mp where id = ${billeteraAjena}`).toHaveLength(0);
    });
    expect(await bd`select nombre from public.cuentas where id = ${propiaAjena}`).toEqual([{ nombre: 'Billetera ajena inventada' }]);
  });
});
