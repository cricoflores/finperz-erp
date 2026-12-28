// #469 · Clientes y proveedores: ficha, cuenta corriente y saldo por persona (base y motor). Datos inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { PUT as renombrarCuentaApi } from '../../apps/web/app/api/v1/cuentas/[id]/nombre/route';
import { GET as listarCuentasApi, POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarEstadoResultados, consultarTercero, ejecutarComando, fichaTercero, listarTerceros, listarTiposCuenta,
  UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Tx = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
type Comando = Parameters<typeof ejecutarComando>[1];
type Ficha = { id: string; cuenta_id: string; cuenta_codigo: string; nombre: string; rol: string; activa: boolean; cuit: string | null; contacto: string | null };
const enRojo = { name: 'AssertionError' };
const migracion = readFileSync(new URL('../../supabase/migrations/20270202120000_terceros_base.sql', import.meta.url), 'utf8');

let dueno: Sesion; let lector: Sesion; let tercero: Sesion;
let actor: UsuarioAutenticado; let actorLector: UsuarioAutenticado; let actorTercero: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  [dueno, lector, tercero] = [
    await entrar(`t469-dueno-${randomUUID()}@example.com`, true),
    await entrar(`t469-lector-${randomUUID()}@example.com`, true),
    await entrar(`t469-tercero-${randomUUID()}@example.com`, true),
  ];
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorLector = await UsuarioAutenticado.desdeToken(lector.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
  await conPostgres((bd) => bd`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`);
}, 90_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(quien: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
  return ejecutarComando(quien, comando, clave, datos) as Promise<T>;
}

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre: `Empresa ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const filas = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string }[];
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id])) as Record<string, string>;
  return { sujeto, libro, c };
}

const alta = (libro: string, rol: 'cliente' | 'proveedor', nombre: string, extra: object = {}, clave: string = randomUUID()) =>
  op<Ficha>(actor, 'crear_tercero', { libro_id: libro, rol, nombre, ...extra }, clave);

function asiento(libro: string, fecha: string, debe: string, haber: string, importe: string) {
  return op<{ id: string }>(actor, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado #469',
    renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
  });
}

async function enSql(tx: Tx, comando: string, datos: object, usuario = dueno.id, ctx = { actor_tipo: 'persona', canal: 'api' }) {
  await comoUsuarioSQL(tx, usuario, ctx);
  return tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function cambiarFuncion(tx: Tx, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

async function pendienteParaCuenta(libro: string, cuenta: string, origen: string) {
  return conPostgres((bd) => bd.begin(async (tx) => {
    const [imp] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'inventado-469.csv', ${origen}, 1,
        ${dueno.id}, 'persona', 'app') returning id`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
      values (${libro}, ${imp.id}, 2, '2026-11-10', 'Propuesta inventada #469', 'salida', 1000, ${origen}, ${cuenta})`;
    return imp.id;
  }));
}

async function pendienteConClienteCuenta(libro: string, clienteCuenta: string, origen: string, contrapartida: string) {
  return conPostgres((bd) => bd.begin(async (tx) => {
    const [imp] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'fudo_ventas', ${randomUUID().replaceAll('-', '').repeat(2)}, 'fudo-inventado-469.csv', ${origen}, 1,
        ${dueno.id}, 'persona', 'app') returning id`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, cliente_cuenta_id)
      values (${libro}, ${imp.id}, 2, '2026-11-10', 'Venta a cuenta corriente Fudo inventada #469', 'entrada', 1000,
        ${origen}, ${contrapartida}, ${clienteCuenta})`;
    return imp.id;
  }));
}

async function saldo(cuenta: string) {
  const [{ s }] = await conPostgres((bd) => bd<{ s: string }[]>`
    select coalesce(sum(debe) - sum(haber), 0)::text as s from public.renglones where cuenta_id = ${cuenta}`);
  return s;
}

test('criterios 1, 2, 3, 8 y 9: un solo mecanismo, cuenta y ficha juntas, nombre único, CUIT y sincronización', async () => {
  const { sujeto, libro, c } = await crearLibro();
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`);
  const tipos = await listarTiposCuenta(actor, libro);
  expect(tipos.find((t) => t.codigo === 'proveedores')).toMatchObject({ nombre: 'Proveedores', siguiente_codigo: '2.1.01.01.050' });

  const cliente = await alta(libro, 'cliente', 'Coworking Ejemplo', { cuit: '20-12345678-6', contacto: 'admin@coworking.ejemplo' });
  expect(cliente).toMatchObject({
    rol: 'cliente', nombre: 'Coworking Ejemplo', cuit: '20123456786', contacto: 'admin@coworking.ejemplo', activa: true,
    cuenta_codigo: '1.1.03.01.050',
  });
  const proveedor = await alta(libro, 'proveedor', 'Tostadero Ejemplo', {
    cuit: '30-71234567-1', cuenta_compra_habitual_id: c['5.1.01'],
  });
  expect(proveedor).toMatchObject({
    rol: 'proveedor', nombre: 'Tostadero Ejemplo', cuit: '30712345671', cuenta_codigo: '2.1.01.01.050',
    cuenta_compra_habitual_id: c['5.1.01'],
  });

  await conPostgres(async (bd) => {
    const filas = await bd<{ rol: string; nombre: string; cuenta_nombre: string; padre: string; moneda: string; tipo: string; naturaleza: string; imputable: boolean; tipo_cuenta: string }[]>`
      select t.rol, t.nombre, c.nombre as cuenta_nombre, p.codigo as padre, c.moneda, c.tipo, c.naturaleza, c.imputable, c.tipo_cuenta
      from public.terceros t join public.cuentas c on c.id = t.cuenta_id join public.cuentas p on p.id = c.padre_id
      where t.id in (${cliente.id}, ${proveedor.id}) order by t.rol desc`;
    expect(filas).toEqual([
      { rol: 'proveedor', nombre: 'Tostadero Ejemplo', cuenta_nombre: 'Tostadero Ejemplo', padre: '2.1.01.01', moneda: 'ARS', tipo: 'pasivo', naturaleza: 'acreedora', imputable: true, tipo_cuenta: 'proveedores' },
      { rol: 'cliente', nombre: 'Coworking Ejemplo', cuenta_nombre: 'Coworking Ejemplo', padre: '1.1.03.01', moneda: 'ARS', tipo: 'activo', naturaleza: 'deudora', imputable: true, tipo_cuenta: 'cc_clientes' },
    ]);
    const baseProv = await bd`select codigo, activo from public.tipos_cuenta where codigo = 'proveedores'`;
    expect(baseProv).toEqual([{ codigo: 'proveedores', activo: true }]);
    expect(await bd`select tipo_cuenta from public.cuentas where libro_id = ${libro} and codigo = '2.1.01.01'`).toEqual([{ tipo_cuenta: 'proveedores' }]);
  });

  // Nombre obligatorio y único por libro y rol, sin distinguir mayúsculas; el mismo nombre en el otro rol se admite.
  await expect(alta(libro, 'cliente', '   ')).rejects.toMatchObject({ codigo: 'entrada' });
  await expect(alta(libro, 'cliente', ' coworking ejemplo ', { cuit: '20-12345678-6' }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('Ya existe un cliente con ese nombre') });
  const proveedorMismoNombre = await alta(libro, 'proveedor', 'Coworking Ejemplo');
  expect(proveedorMismoNombre.cuenta_codigo).toBe('2.1.01.01.051');
  const otro = await crearLibro();
  expect((await alta(otro.libro, 'cliente', 'Coworking Ejemplo')).rol).toBe('cliente');

  // CUIT opcional; si se carga, se valida.
  await expect(alta(libro, 'cliente', 'CUIT Invalido Ejemplo', { cuit: '20-12345678-0' })).rejects.toMatchObject({ codigo: 'entrada' });
  await expect(alta(libro, 'cliente', 'CUIT Corto Ejemplo', { cuit: '123' })).rejects.toMatchObject({ codigo: 'entrada' });
  expect((await alta(libro, 'cliente', 'Sin CUIT Ejemplo')).cuit).toBeNull();
  await expect(alta(libro, 'cliente', 'Contacto Invalido Ejemplo', { contacto: 'x'.repeat(201) })).rejects.toMatchObject({ codigo: 'entrada' });

  // Plan de cuentas: renombrar la cuenta renombra la ficha, y un nombre repetido se rechaza en los dos lados.
  await conEstado(renombrarCuentaApi(solicitud(dueno.token, `/cuentas/${cliente.cuenta_id}/nombre`, 'PUT', {
    nombre: 'Coworking Renombrado',
  }), contexto(cliente.cuenta_id)), 200);
  expect(await consultarTercero(actor, libro, cliente.id)).toMatchObject({ nombre: 'Coworking Renombrado' });
  expect(await conPostgres((bd) => bd`select nombre from public.cuentas where id = ${cliente.cuenta_id}`)).toEqual([{ nombre: 'Coworking Renombrado' }]);
  await alta(libro, 'cliente', 'Inmobiliaria Ejemplo');
  await conEstado(renombrarCuentaApi(solicitud(dueno.token, `/cuentas/${cliente.cuenta_id}/nombre`, 'PUT', {
    nombre: 'inmobiliaria ejemplo',
  }), contexto(cliente.cuenta_id)), 409);
  expect(await consultarTercero(actor, libro, cliente.id)).toMatchObject({ nombre: 'Coworking Renombrado' });
  await conPostgres((bd) => bd`update public.terceros set nombre = 'Coworking Desde Ficha' where id = ${cliente.id}`);
  expect(await conPostgres((bd) => bd`select nombre from public.cuentas where id = ${cliente.cuenta_id}`)).toEqual([{ nombre: 'Coworking Desde Ficha' }]);
  await expect(op(actor, 'borrar_cuenta', { libro_id: libro, cuenta_id: cliente.cuenta_id }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('no se borran') });

  // Una cuenta corriente nueva creada por el alta genérica también recibe su ficha; sin el trigger queda a medias.
  const porTipo = await op<{ id: string; nombre: string }>(actor, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'cc_clientes', nombre: 'Cliente Genérico Inventado',
  });
  expect(await conPostgres((bd) => bd`select nombre, rol from public.terceros where cuenta_id = ${porTipo.id}`))
    .toEqual([{ nombre: 'Cliente Genérico Inventado', rol: 'cliente' }]);
  const comprobarCuentaConFicha = async (tx: Tx) => {
    const [{ respuesta }] = await enSql(tx, 'crear_cuenta', {
      libro_id: libro, tipo_cuenta: 'cc_clientes', nombre: 'Cliente Sin Trigger Inventado',
    });
    await tx`reset role`;
    const fila = await tx`select nombre from public.terceros where cuenta_id = ${(respuesta as { id: string }).id}::uuid`;
    expect(fila, 'cuenta de cliente con su ficha').toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarCuentaConFicha);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_crear_tercero`;
    await expect(comprobarCuentaConFicha(tx)).rejects.toMatchObject(enRojo);
    await tx`alter table public.cuentas enable trigger cuentas_crear_tercero`;
    expect(await tx`select tgenabled from pg_trigger where not tgisinternal and tgname = 'cuentas_crear_tercero'`)
      .toEqual([{ tgenabled: 'O' }]);
  });

  // Solo dueño: lector, otro libro, agente y falta de sesión.
  await expect(op(actorLector, 'crear_tercero', { libro_id: libro, rol: 'cliente', nombre: 'No Autorizado' }))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(op(actorTercero, 'crear_tercero', { libro_id: libro, rol: 'cliente', nombre: 'Ajeno' }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  const activoParaAgente = await alta(libro, 'cliente', 'No Lo Baja La IA');
  const inactivoParaAgente = await alta(libro, 'cliente', 'No Lo Reactiva La IA');
  await op(actor, 'desactivar_tercero', { libro_id: libro, tercero_id: inactivoParaAgente.id });
  for (const [comando, datos] of [
    ['crear_tercero', { libro_id: libro, rol: 'cliente', nombre: 'De la IA' }],
    ['desactivar_tercero', { libro_id: libro, tercero_id: activoParaAgente.id }],
    ['reactivar_tercero', { libro_id: libro, tercero_id: inactivoParaAgente.id }],
  ] as const) {
    await enTransaccionDePrueba(async (tx) => {
      for (const ctx of [
        { actor_tipo: 'ia', canal: 'mcp' },
        { actor_tipo: 'ia', canal: 'api' },
        { actor_tipo: 'persona', canal: 'mcp' },
      ]) {
        await expect(tx.savepoint((sp) => enSql(sp, comando, datos, dueno.id, ctx)), `${comando} ${ctx.actor_tipo}/${ctx.canal}`)
          .rejects.toMatchObject({ code: '42501' });
        await tx`reset role`;
      }
    });
  }
  expect((await consultarTercero(actor, libro, activoParaAgente.id)).activa).toBe(true);
  expect((await consultarTercero(actor, libro, inactivoParaAgente.id)).activa).toBe(false);
});

test('dos negocios del mismo dueño: la ficha y la cuenta habitual de uno no se usan en el otro', async () => {
  const uno = await crearLibro();
  const dos = await crearLibro();
  const clienteUno = await alta(uno.libro, 'cliente', 'Cliente Del Negocio Uno');
  const clienteDos = await alta(dos.libro, 'cliente', 'Cliente Del Negocio Dos');

  const cuentasUnoAntes = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.cuentas where libro_id = ${uno.libro}`);
  await expect(alta(uno.libro, 'proveedor', 'Proveedor Con Cuenta Del Dos', {
    cuenta_compra_habitual_id: dos.c['5.1.01'],
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('cuenta_compra_habitual_id') });
  await expect(alta(dos.libro, 'proveedor', 'Proveedor Con Cuenta Del Uno', {
    cuenta_compra_habitual_id: uno.c['5.1.01'],
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('cuenta_compra_habitual_id') });
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.cuentas where libro_id = ${uno.libro}`)).toEqual(cuentasUnoAntes);

  await expect(op(actor, 'desactivar_tercero', { libro_id: dos.libro, tercero_id: clienteUno.id }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actor, 'desactivar_tercero', { libro_id: uno.libro, tercero_id: clienteDos.id }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  expect((await consultarTercero(actor, uno.libro, clienteUno.id)).activa).toBe(true);
  expect((await consultarTercero(actor, dos.libro, clienteDos.id)).activa).toBe(true);
  await op(actor, 'desactivar_tercero', { libro_id: uno.libro, tercero_id: clienteUno.id });
  await expect(op(actor, 'reactivar_tercero', { libro_id: dos.libro, tercero_id: clienteUno.id }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  expect((await consultarTercero(actor, uno.libro, clienteUno.id)).activa).toBe(false);
});

test('criterios 4, G1, G2 y G3: reparto exacto de saldos deudores y acreedores, sin tocar Resultado ni Capital', async () => {
  const { libro, c } = await crearLibro();
  await asiento(libro, '2026-11-01', c['1.1.03.01'], c['3.1.01'], '1000000');
  const antes = await conPostgres((bd) => bd`
    select c.id, coalesce(sum(r.debe) - sum(r.haber), 0)::text as saldo from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id where c.libro_id = ${libro} group by c.id order by c.id`);
  const resultadoAntes = await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] });
  const clave = randomUUID();
  const pedido = {
    cuenta_id: c['1.1.03.01'], fecha: '2026-11-30', motivo: 'Reparto de apertura inventado',
    subcuentas: [
      { nombre: 'Cliente A', importe: '700000', tipo_cuenta: 'cc_clientes' },
      { nombre: 'Sin identificar', importe: '300000', tipo_cuenta: 'cc_clientes' },
    ],
  };
  const conv = await op<{ asiento_id: string; subcuentas: { id: string; codigo: string; tipo_cuenta: string }[] }>(actor, 'convertir_en_agrupadora', pedido, clave);
  expect(await op(actor, 'convertir_en_agrupadora', pedido, clave)).toEqual(conv);
  expect(conv.subcuentas).toHaveLength(2);
  expect(await saldo(c['1.1.03.01'])).toBe('0');
  expect((await saldo(conv.subcuentas[0].id)) === '700000' && (await saldo(conv.subcuentas[1].id)) === '300000').toBe(true);
  expect(await conPostgres((bd) => bd`select nombre, rol, activa from public.terceros where libro_id = ${libro} order by nombre`))
    .toEqual([{ nombre: 'Cliente A', rol: 'cliente', activa: true }, { nombre: 'Sin identificar', rol: 'cliente', activa: true }]);
  const despues = await conPostgres((bd) => bd`
    select c.id, coalesce(sum(r.debe) - sum(r.haber), 0)::text as saldo from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id where c.libro_id = ${libro} group by c.id order by c.id`);
  const cambio = new Map(despues.map((f) => [f.id, f.saldo]));
  for (const fila of antes) {
    if (fila.id !== c['1.1.03.01'] && !conv.subcuentas.some((s) => s.id === fila.id)) {
      expect(cambio.get(fila.id), `saldo intacto de ${fila.id}`).toBe(fila.saldo);
    }
  }
  expect(await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] })).toEqual(resultadoAntes);
  expect(await conPostgres((bd) => bd`select tipo, count(*)::int as n from public.asientos where libro_id = ${libro} group by tipo order by tipo`))
    .toEqual([{ tipo: 'manual', n: 1 }, { tipo: 'reclasificacion', n: 1 }]);
  const cuadra = await conPostgres((bd) => bd`select sum(debe)::text as debe, sum(haber)::text as haber
    from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libro} and a.tipo = 'reclasificacion'`);
  expect(cuadra).toEqual([{ debe: '1000000', haber: '1000000' }]);

  // Proveedores con saldo acreedor: el asiento va al revés y las fichas son de proveedor.
  const prov = await crearLibro();
  await asiento(prov.libro, '2026-11-01', prov.c['1.1.01.01'], prov.c['2.1.01.01'], '5000000');
  const antesProv = await conPostgres((bd) => bd`select coalesce(sum(debe) - sum(haber), 0)::text as s from public.renglones where cuenta_id = ${prov.c['1.1.01.01']}`);
  const convProv = await op<{ asiento_id: string; subcuentas: { id: string; tipo_cuenta: string }[] }>(actor, 'convertir_en_agrupadora', {
    cuenta_id: prov.c['2.1.01.01'], fecha: '2026-11-30', motivo: 'Reparto proveedores inventado',
    subcuentas: [
      { nombre: 'Tostadero Ejemplo', importe: '3000000', tipo_cuenta: 'proveedores' },
      { nombre: 'Distribuidora Sur', importe: '1500000', tipo_cuenta: 'proveedores' },
      { nombre: 'Sin identificar', importe: '500000', tipo_cuenta: 'proveedores' },
    ],
  });
  expect(convProv.subcuentas.every((s) => s.tipo_cuenta === 'proveedores')).toBe(true);
  expect(await saldo(prov.c['2.1.01.01'])).toBe('0');
  expect((await conPostgres((bd) => bd`select sum(r.debe)::text as debe, sum(r.haber)::text as haber
    from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${prov.libro} and a.tipo = 'reclasificacion'`)))
    .toEqual([{ debe: '5000000', haber: '5000000' }]);
  expect((await conPostgres((bd) => bd`select sum(r.haber)::text as h from public.renglones r where r.cuenta_id in (${convProv.subcuentas[0].id}, ${convProv.subcuentas[1].id}, ${convProv.subcuentas[2].id})`))[0].h).toBe('5000000');
  expect(await conPostgres((bd) => bd`select rol, count(*)::int as n from public.terceros where libro_id = ${prov.libro} group by rol`))
    .toEqual([{ rol: 'proveedor', n: 3 }]);
  expect(await conPostgres((bd) => bd`select coalesce(sum(debe) - sum(haber), 0)::text as s from public.renglones where cuenta_id = ${prov.c['1.1.01.01']}`)).toEqual(antesProv);

  // Más de 20 personas: 25 clientes más «Sin identificar».
  const grande = await crearLibro();
  await asiento(grande.libro, '2026-11-01', grande.c['1.1.03.01'], grande.c['3.1.01'], '2600000');
  const subcuentas = [
    ...Array.from({ length: 25 }, (_, i) => ({ nombre: `Cliente ${String(i + 1).padStart(2, '0')}`, importe: '100000', tipo_cuenta: 'cc_clientes' })),
    { nombre: 'Sin identificar', importe: '100000', tipo_cuenta: 'cc_clientes' },
  ];
  const convGrande = await op<{ subcuentas: { id: string }[] }>(actor, 'convertir_en_agrupadora', {
    cuenta_id: grande.c['1.1.03.01'], fecha: '2026-11-30', motivo: 'Reparto de 26 personas', subcuentas,
  });
  expect(convGrande.subcuentas).toHaveLength(26);
  expect(await conPostgres((bd) => bd`select count(*)::int as n from public.terceros where libro_id = ${grande.libro}`)).toEqual([{ n: 26 }]);
  expect(await saldo(grande.c['1.1.03.01'])).toBe('0');

  // G3: un reparto que no suma se rechaza y no deja nada; se prueba también sin la guarda.
  const malo = await crearLibro();
  await asiento(malo.libro, '2026-11-01', malo.c['1.1.03.01'], malo.c['3.1.01'], '1000000');
  const repartoMalo = { cuenta_id: malo.c['1.1.03.01'], fecha: '2026-11-30', motivo: 'No suma', subcuentas: [{ nombre: 'Cliente Malo', importe: '999999', tipo_cuenta: 'cc_clientes' }] };
  const probarMalo = async (tx: Tx) => {
    const antesMal = await tx`select (select count(*)::int from public.cuentas where libro_id = ${malo.libro}) as cuentas,
      (select count(*)::int from public.terceros where libro_id = ${malo.libro}) as terceros,
      (select count(*)::int from public.asientos where libro_id = ${malo.libro}) as asientos`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'convertir_en_agrupadora', ${JSON.stringify(repartoMalo)}::text::jsonb)`))
      .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('sumar el saldo') });
    await tx`reset role`;
    expect(await tx`select (select count(*)::int from public.cuentas where libro_id = ${malo.libro}) as cuentas,
      (select count(*)::int from public.terceros where libro_id = ${malo.libro}) as terceros,
      (select count(*)::int from public.asientos where libro_id = ${malo.libro}) as asientos`).toEqual(antesMal);
  };
  await enTransaccionDePrueba(probarMalo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.convertir_en_agrupadora(uuid,date,text,jsonb)', 'if v_total <> abs(v_saldo) then', 'if false then');
    await expect(probarMalo(tx)).rejects.toMatchObject(enRojo);
  });

  // G2: un mes cerrado impide repartir; se prueba también sin la guarda.
  const cerrado = await crearLibro();
  await asiento(cerrado.libro, '2026-11-01', cerrado.c['1.1.03.01'], cerrado.c['3.1.01'], '1000000');
  const probarCerrado = async (tx: Tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en) values (${cerrado.libro}, '2026-11-01', 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña Inventada', now())`;
    await tx`set local session_replication_role = origin`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const pedido = { cuenta_id: cerrado.c['1.1.03.01'], fecha: '2026-11-30', motivo: 'Reparto en cerrado',
      subcuentas: [{ nombre: 'Cliente Cerrado', importe: '1000000', tipo_cuenta: 'cc_clientes' }] };
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'convertir_en_agrupadora', ${JSON.stringify(pedido)}::text::jsonb)`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  };
  await enTransaccionDePrueba(probarCerrado);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.exigir_periodo_abierto(uuid,date)',
      'if exists (\n    select 1 from public.periodos', 'if false and exists (\n    select 1 from public.periodos');
    await expect(probarCerrado(tx)).rejects.toMatchObject(enRojo);
  });
});

test('criterios 5, 6, 7 y G6: lista con saldo, sentido y desde cuándo; ficha con saldo corrido; totales sin netear', async () => {
  const { sujeto, libro, c } = await crearLibro();
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`);
  const ventas = c['4.1.01']; const caja = c['1.1.01.01']; const compras = c['5.1.01'];
  const coworking = await alta(libro, 'cliente', 'Coworking Ejemplo');
  const academia = await alta(libro, 'cliente', 'Academia Ejemplo');
  const credito = await alta(libro, 'cliente', 'Credito Ejemplo');
  const adelantado = await alta(libro, 'cliente', 'Adelantado Ejemplo');
  const mismoDia = await alta(libro, 'cliente', 'Mismo Dia Ejemplo');
  const tostadero = await alta(libro, 'proveedor', 'Tostadero Ejemplo');
  const favorProv = await alta(libro, 'proveedor', 'Favor Proveedor');

  await asiento(libro, '2026-11-12', coworking.cuenta_id, ventas, '8400000');
  await asiento(libro, '2026-11-20', caja, coworking.cuenta_id, '3000000');
  await asiento(libro, '2026-11-26', coworking.cuenta_id, ventas, '4640000');
  await asiento(libro, '2026-11-24', academia.cuenta_id, ventas, '1800000');
  await asiento(libro, '2026-11-27', caja, academia.cuenta_id, '1800000');
  await asiento(libro, '2026-11-01', credito.cuenta_id, ventas, '1000000');
  await asiento(libro, '2026-11-05', caja, credito.cuenta_id, '1500000');
  await asiento(libro, '2026-11-08', credito.cuenta_id, ventas, '200000');
  await asiento(libro, '2026-10-05', adelantado.cuenta_id, ventas, '1000000');
  await asiento(libro, '2026-11-02', caja, adelantado.cuenta_id, '1000000');
  await asiento(libro, '2026-11-10', adelantado.cuenta_id, ventas, '500000');
  await asiento(libro, '2026-11-10', mismoDia.cuenta_id, ventas, '1000000');
  await asiento(libro, '2026-11-11', caja, mismoDia.cuenta_id, '1500000');
  await asiento(libro, '2026-11-11', mismoDia.cuenta_id, ventas, '900000');
  await asiento(libro, '2026-11-12', mismoDia.cuenta_id, ventas, '100000');
  await asiento(libro, '2026-11-08', compras, tostadero.cuenta_id, '15000000');
  await asiento(libro, '2026-11-15', tostadero.cuenta_id, caja, '15000000');
  await asiento(libro, '2026-11-24', compras, tostadero.cuenta_id, '9360000');
  await asiento(libro, '2026-11-10', favorProv.cuenta_id, caja, '500000');

  const clientes = await listarTerceros(actor, libro, 'cliente');
  expect(clientes).toMatchObject({ rol: 'cliente', total_centavos: '11040000', total_a_favor_centavos: '300000' });
  expect(clientes.personas).toHaveLength(5);
  const porNombre = new Map(clientes.personas.map((p) => [p.nombre, p]));
  expect(porNombre.get('Coworking Ejemplo')).toMatchObject({ saldo_centavos: '10040000', sentido: 'debe', desde: '2026-11-12' });
  expect(porNombre.get('Academia Ejemplo')).toMatchObject({ saldo_centavos: '0', sentido: 'al_dia', desde: null });
  expect(porNombre.get('Credito Ejemplo')).toMatchObject({ saldo_centavos: '-300000', sentido: 'saldo_a_favor', desde: '2026-11-05' });
  expect(porNombre.get('Adelantado Ejemplo')).toMatchObject({ saldo_centavos: '500000', sentido: 'debe', desde: '2026-11-10' });
  expect(porNombre.get('Mismo Dia Ejemplo')).toMatchObject({ saldo_centavos: '500000', sentido: 'debe', desde: '2026-11-11' });

  const proveedores = await listarTerceros(actor, libro, 'proveedor');
  expect(proveedores).toMatchObject({ rol: 'proveedor', total_centavos: '9360000', total_a_favor_centavos: '500000' });
  const provPorNombre = new Map(proveedores.personas.map((p) => [p.nombre, p]));
  expect(provPorNombre.get('Tostadero Ejemplo')).toMatchObject({ saldo_centavos: '-9360000', sentido: 'le_debemos', desde: '2026-11-24' });
  expect(provPorNombre.get('Favor Proveedor')).toMatchObject({ saldo_centavos: '500000', sentido: 'saldo_a_favor', desde: '2026-11-10' });

  const fichaC = await consultarTercero(actor, libro, coworking.id);
  expect(fichaC).toMatchObject({ nombre: 'Coworking Ejemplo', saldo_centavos: '10040000', sentido: 'debe', desde: '2026-11-12' });
  expect(fichaC.movimientos.map((m) => [m.fecha, m.importe_centavos, m.saldo_centavos, m.sentido])).toEqual([
    ['2026-11-12', '8400000', '8400000', 'debe'],
    ['2026-11-20', '-3000000', '5400000', 'debe'],
    ['2026-11-26', '4640000', '10040000', 'debe'],
  ]);
  const fichaP = await fichaTercero(actor, libro, tostadero.id);
  expect(fichaP.movimientos.map((m) => [m.fecha, m.saldo_centavos, m.sentido])).toEqual([
    ['2026-11-08', '-15000000', 'le_debemos'],
    ['2026-11-15', '0', 'al_dia'],
    ['2026-11-24', '-9360000', 'le_debemos'],
  ]);
  expect(fichaP.movimientos.every((m, i, a) => i === 0 || a[i - 1].fecha <= m.fecha)).toBe(true);
  expect(fichaP.movimientos.every((m) => BigInt(m.debe_centavos) - BigInt(m.haber_centavos) === BigInt(m.importe_centavos))).toBe(true);

  // G6: importes grandes en centavos enteros, sin perder precisión al pasar por JS.
  const grande = await crearLibro();
  const gigante = await alta(grande.libro, 'cliente', 'Cliente Grande');
  await asiento(grande.libro, '2026-11-02', gigante.cuenta_id, grande.c['4.1.01'], '9007199254740993');
  const listaGrande = await listarTerceros(actor, grande.libro, 'cliente');
  expect(listaGrande.personas[0]).toMatchObject({ saldo_centavos: '9007199254740993', sentido: 'debe', desde: '2026-11-02' });
  expect((await consultarTercero(actor, grande.libro, gigante.id)).movimientos[0].saldo_centavos).toBe('9007199254740993');

  // Otro libro no ve la lista ni la ficha; sin RLS la vería (control negativo).
  await expect(listarTerceros(actorTercero, libro, 'cliente')).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarTercero(actorTercero, libro, coworking.id)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select id from public.terceros where libro_id = ${libro}`).toHaveLength(0);
    await tx`reset role`;
    await tx`alter table public.terceros disable row level security`;
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select id from public.terceros where libro_id = ${libro}`).not.toHaveLength(0);
  });
  await expect(listarTerceros(actorLector, libro, 'cliente')).resolves.toMatchObject({ total_centavos: '11040000' });
});

test('criterios 8, 9 y G5: desactivar y reactivar juntos con saldo 0 y sin pendientes; historia intacta', async () => {
  const { sujeto, libro, c } = await crearLibro();
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`);
  const alDia = await alta(libro, 'cliente', 'Al Dia Ejemplo');
  const conSaldo = await alta(libro, 'cliente', 'Con Saldo Ejemplo');
  const conPendiente = await alta(libro, 'cliente', 'Con Pendiente Ejemplo');
  const conFudo = await alta(libro, 'cliente', 'Con Propuesta Fudo Ejemplo');
  await asiento(libro, '2026-11-02', alDia.cuenta_id, c['4.1.01'], '1800000');
  await asiento(libro, '2026-11-03', c['1.1.01.01'], alDia.cuenta_id, '1800000');
  await asiento(libro, '2026-11-04', conSaldo.cuenta_id, c['4.1.01'], '1000');
  const impPendiente = await pendienteParaCuenta(libro, conPendiente.cuenta_id, c['1.1.01.01']);
  const impFudo = await pendienteConClienteCuenta(libro, conFudo.cuenta_id, c['1.1.01.01'], c['4.1.01']);
  const estado = (id: string) => conPostgres(async (bd) => (await bd<{ activa: boolean; cuenta_activa: boolean }[]>`
    select t.activa, c.activa as cuenta_activa from public.terceros t join public.cuentas c on c.id = t.cuenta_id where t.id = ${id}`)[0]);

  await expect(op(actor, 'desactivar_tercero', { libro_id: libro, tercero_id: conSaldo.id }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('saldo distinto de cero') });
  await expect(op(actor, 'desactivar_tercero', { libro_id: libro, tercero_id: conPendiente.id }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('propuestas pendientes en la bandeja') });
  await expect(op(actor, 'desactivar_tercero', { libro_id: libro, tercero_id: conFudo.id }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('propuestas pendientes en la bandeja') });
  await expect(op(actor, 'desactivar_cuenta', { libro_id: libro, cuenta_id: conFudo.cuenta_id }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('propuestas pendientes en la bandeja') });
  expect(await estado(conSaldo.id)).toEqual({ activa: true, cuenta_activa: true });
  expect(await estado(conPendiente.id)).toEqual({ activa: true, cuenta_activa: true });
  expect(await estado(conFudo.id)).toEqual({ activa: true, cuenta_activa: true });
  expect(impFudo).toBeTruthy();

  const asientosAntes = await conPostgres((bd) => bd`select id, numero from public.asientos where libro_id = ${libro} order by id`);
  const baja = await op<Record<string, unknown>>(actor, 'desactivar_tercero', { libro_id: libro, tercero_id: alDia.id });
  expect(baja).toMatchObject({ activa: false });
  expect(await estado(alDia.id)).toEqual({ activa: false, cuenta_activa: false });
  expect((await listarTerceros(actor, libro, 'cliente')).personas.find((p) => p.id === alDia.id)).toMatchObject({ activa: false, saldo_centavos: '0', sentido: 'al_dia' });
  const ficha = await consultarTercero(actor, libro, alDia.id);
  expect(ficha).toMatchObject({ activa: false, saldo_centavos: '0', sentido: 'al_dia', desde: null });
  expect(ficha.movimientos).toHaveLength(2);
  expect(await conPostgres((bd) => bd`select id, numero from public.asientos where libro_id = ${libro} order by id`)).toEqual(asientosAntes);

  const alta2 = await op<Record<string, unknown>>(actor, 'reactivar_tercero', { libro_id: libro, tercero_id: alDia.id });
  expect(alta2).toMatchObject({ activa: true });
  expect(await estado(alDia.id)).toEqual({ activa: true, cuenta_activa: true });

  // Desde Plan de cuentas: desactivar y reactivar la cuenta mueve también la ficha y respeta pendientes.
  await op(actor, 'desactivar_cuenta', { libro_id: libro, cuenta_id: alDia.cuenta_id });
  expect(await estado(alDia.id)).toEqual({ activa: false, cuenta_activa: false });
  await op(actor, 'reactivar_cuenta', { libro_id: libro, cuenta_id: alDia.cuenta_id });
  expect(await estado(alDia.id)).toEqual({ activa: true, cuenta_activa: true });
  await expect(op(actor, 'desactivar_cuenta', { libro_id: libro, cuenta_id: conPendiente.cuenta_id }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('propuestas pendientes en la bandeja') });
  expect(await estado(conPendiente.id)).toEqual({ activa: true, cuenta_activa: true });
  expect(impPendiente).toBeTruthy();

  // Permisos y repetir clave después de perder el acceso (G4 y G5).
  const libroB = await crearLibro();
  const paraBaja = await alta(libroB.libro, 'cliente', 'Para Baja Inventado');
  await expect(op(actorLector, 'desactivar_tercero', { libro_id: libro, tercero_id: alDia.id }))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(op(actorTercero, 'desactivar_tercero', { libro_id: libro, tercero_id: alDia.id }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  const claveAlta = randomUUID();
  const datosAlta = { libro_id: libroB.libro, rol: 'cliente', nombre: 'Alta Idempotente Inventada' };
  const altaOriginal = await op(actor, 'crear_tercero', datosAlta, claveAlta);
  expect(await op(actor, 'crear_tercero', datosAlta, claveAlta)).toEqual(altaOriginal);
  const claveBaja = randomUUID();
  const datosBaja = { libro_id: libroB.libro, tercero_id: paraBaja.id };
  const bajaOriginal = await op(actor, 'desactivar_tercero', datosBaja, claveBaja);
  expect(await op(actor, 'desactivar_tercero', datosBaja, claveBaja)).toEqual(bajaOriginal);
  const claveReactiva = randomUUID();
  const datosReactiva = { libro_id: libroB.libro, tercero_id: paraBaja.id };
  await op(actor, 'reactivar_tercero', datosReactiva);
  const paraReactiva = await alta(libroB.libro, 'proveedor', 'Para Reactiva Inventado');
  await op(actor, 'desactivar_tercero', { libro_id: libroB.libro, tercero_id: paraReactiva.id });
  const datosReactiva2 = { libro_id: libroB.libro, tercero_id: paraReactiva.id };
  const reactivaOriginal = await op(actor, 'reactivar_tercero', datosReactiva2, claveReactiva);
  expect(await op(actor, 'reactivar_tercero', datosReactiva2, claveReactiva)).toEqual(reactivaOriginal);

  for (const [clave, comando, datos] of [
    [claveAlta, 'crear_tercero', datosAlta],
    [claveBaja, 'desactivar_tercero', datosBaja],
    [claveReactiva, 'reactivar_tercero', datosReactiva2],
  ] as const) {
    const repetir = async (tx: Tx) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
      return tx`select respuesta, repetido from public.ejecutar_comando(${clave}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
    };
    const sinAcceso = async (tx: Tx) => {
      await tx`update public.membresias set rol = 'lectura', permisos = array['ver'] where sujeto_id = ${libroB.sujeto} and usuario_id = ${dueno.id}`;
      await expect(tx.savepoint(repetir), comando).rejects.toMatchObject({ code: '42501' });
      await tx`reset role`;
      await tx`delete from public.membresias where sujeto_id = ${libroB.sujeto} and usuario_id = ${dueno.id}`;
      await expect(tx.savepoint(repetir), comando).rejects.toMatchObject({ code: 'P0002' });
    };
    await enTransaccionDePrueba(sinAcceso);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
        "perform finperz_privado.libro_para_terceros((p_datos->>'libro_id')::uuid);", 'null;');
      await expect(sinAcceso(tx)).rejects.toMatchObject(enRojo);
    });
  }
});

test('un solo orden de bloqueo: renombrar desde Plan de cuentas junto a desactivar y reactivar no deadlockea', async () => {
  const { libro } = await crearLibro();
  const escenario = async (estado: 'activa' | 'inactiva') => {
    const nombre = `Concurrente ${estado} ${randomUUID().slice(0, 8)}`;
    const ficha = await alta(libro, 'cliente', nombre);
    if (estado === 'inactiva') await op(actor, 'desactivar_tercero', { libro_id: libro, tercero_id: ficha.id });
    const comando = estado === 'activa' ? 'desactivar_tercero' : 'reactivar_tercero';
    const nuevoNombre = `${nombre} Renombrado`;
    let avisarPid!: (pid: number) => void;
    const pidB = new Promise<number>((resolve) => { avisarPid = resolve; });
    let segunda!: Promise<unknown>;
    await conPostgres((bd) => bd.begin(async (tx) => {
      const [{ pid: pidA }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await tx`select 1 from public.cuentas where id = ${ficha.cuenta_id} for update`;
      segunda = conPostgres((otra) => otra.begin(async (txB) => {
        const [{ pid }] = await txB<{ pid: number }[]>`select pg_backend_pid() as pid`;
        avisarPid(pid);
        await comoUsuarioSQL(txB, dueno.id, { actor_tipo: 'persona', canal: 'api' });
        return txB`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify({
          libro_id: libro, tercero_id: ficha.id,
        })}::text::jsonb)`;
      }));
      const pid = await pidB;
      await expect.poll(async () => (await tx<{ espera: boolean }[]>`
        select ${pidA} = any(pg_blocking_pids(${pid})) as espera`)[0].espera,
      { timeout: 8000, message: `${comando} tiene que esperar la cuenta` }).toBe(true);
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      const [{ respuesta }] = await tx<{ respuesta: { nombre: string } }[]>`
        select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'renombrar_cuenta', ${
          JSON.stringify({ cuenta_id: ficha.cuenta_id, nombre: nuevoNombre })
        }::text::jsonb)`;
      expect(respuesta.nombre).toBe(nuevoNombre);
    }));
    const [fila] = (await segunda) as { respuesta: { activa: boolean } }[];
    expect(fila.respuesta.activa).toBe(estado === 'inactiva');
    expect(await consultarTercero(actor, libro, ficha.id))
      .toMatchObject({ nombre: nuevoNombre, activa: estado === 'inactiva' });
  };
  await escenario('activa');
  await escenario('inactiva');
}, 30_000);

test('criterio 11: las ventas en cuenta corriente de Fudo siguen encontrando a su cliente', async () => {
  const { libro } = await crearLibro();
  const cliente = await alta(libro, 'cliente', 'Coworking Ejemplo');
  await conEstado(configurarMedio(solicitud(dueno.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Cuenta corriente', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon',
  }), contexto(libro)), 200);
  const importacion = await op<{ id: string }>(actor, 'importar_fudo', {
    libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'fudo-469.xlsx', huella: 'c'.repeat(64),
    filas: [{
      linea: 2, fecha: '2026-11-10', concepto: 'Venta a cuenta corriente inventada', sentido: 'entrada',
      importe: '1500000', propina: '0', medio_pago: 'Cuenta corriente', tipo_movimiento: 'venta',
      venta_id: 'V-469', canal_origen: 'Salón', detalle: { cliente: 'Coworking Ejemplo' }, requiere_ia: false,
    }],
  });
  const propuestas = await conPostgres((bd) => bd<{ cliente_cuenta_id: string }[]>`
    select cliente_cuenta_id::text from public.propuestas where importacion_id = ${importacion.id} and fecha = '2026-11-10'`);
  expect(propuestas).toEqual([{ cliente_cuenta_id: cliente.cuenta_id }]);
});

test('criterio 10: la migración da ficha a las subcuentas existentes, desambigua nombres y respeta dólares y saldos', async () => {
  const { libro, c } = await crearLibro();
  const clientesBase = c['1.1.03.01']; const provBase = c['2.1.01.01'];
  const existente = await alta(libro, 'cliente', 'Cliente Existente Inventado');
  const crearSub = (codigo: string, padre: string, nombre: string, opciones: { activa?: boolean; moneda?: string } = {}) =>
    conPostgres(async (bd) => {
      const [fila] = await bd<{ id: string }[]>`
        insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
        select p.libro_id, p.id, ${codigo}, ${nombre}, p.tipo, p.naturaleza, ${opciones.moneda ?? 'ARS'}, ${opciones.activa ?? true}
        from public.cuentas p where p.id = ${padre} returning id`;
      return fila.id;
    });
  const repetidaInactiva = await crearSub('1.1.03.01.060', clientesBase, 'Repetido Ejemplo', { activa: false });
  const repetidaActiva1 = await crearSub('1.1.03.01.061', clientesBase, 'Repetido Ejemplo');
  const repetidaActiva2 = await crearSub('1.1.03.01.062', clientesBase, 'Repetido Ejemplo');
  const repetidaColision = await crearSub('1.1.03.01.063', clientesBase, 'Repetido Ejemplo · 1.1.03.01.060');
  const sinTipoCliente = await crearSub('1.1.03.01.064', clientesBase, 'Sin Tipo Cliente');
  const sinTipoProveedor = await crearSub('2.1.01.01.060', provBase, 'Sin Tipo Proveedor');
  const enDolares = await crearSub('1.1.03.01.065', clientesBase, 'Cliente Dólares', { moneda: 'USD' });
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set tipo_cuenta = 'cc_clientes'
      where id = any(${[repetidaInactiva, repetidaActiva1, repetidaActiva2, repetidaColision, enDolares]}::uuid[])`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
  }));
  await asiento(libro, '2026-11-05', sinTipoCliente, c['4.1.01'], '250000');
  await asiento(libro, '2026-11-06', repetidaActiva1, c['4.1.01'], '70000');
  await asiento(libro, '2026-11-07', existente.cuenta_id, c['4.1.01'], '90000');
  const backfill = /-- 3\.[\s\S]*?(?=-- 4\.)/.exec(migracion)![0];
  const comprobarBackfill = async (tx: Tx, sql: string) => {
    const antes = await tx`select a.id, a.numero, r.cuenta_id, r.debe, r.haber from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${libro} order by a.numero, r.orden`;
    const saldosAntes = await tx`select r.cuenta_id, (sum(r.debe) - sum(r.haber))::text as s
      from public.renglones r join public.cuentas c on c.id = r.cuenta_id where c.libro_id = ${libro}
      group by r.cuenta_id order by r.cuenta_id`;
    await tx`delete from public.terceros`;
    expect(await tx`select 1 from public.terceros where libro_id = ${libro}`).toHaveLength(0);
    await tx.unsafe(sql);
    expect(await tx`select t.nombre, t.rol, t.cuenta_id, t.activa, c.nombre as cuenta_nombre, c.codigo, c.tipo_cuenta
      from public.terceros t join public.cuentas c on c.id = t.cuenta_id where t.libro_id = ${libro} order by c.codigo`)
      .toEqual([
        { nombre: 'Cliente Existente Inventado', rol: 'cliente', cuenta_id: existente.cuenta_id, activa: true,
          cuenta_nombre: 'Cliente Existente Inventado', codigo: '1.1.03.01.050', tipo_cuenta: 'cc_clientes' },
        { nombre: 'Repetido Ejemplo · 1.1.03.01.060 2', rol: 'cliente', cuenta_id: repetidaInactiva, activa: false,
          cuenta_nombre: 'Repetido Ejemplo · 1.1.03.01.060 2', codigo: '1.1.03.01.060', tipo_cuenta: 'cc_clientes' },
        { nombre: 'Repetido Ejemplo', rol: 'cliente', cuenta_id: repetidaActiva1, activa: true,
          cuenta_nombre: 'Repetido Ejemplo', codigo: '1.1.03.01.061', tipo_cuenta: 'cc_clientes' },
        { nombre: 'Repetido Ejemplo · 1.1.03.01.062', rol: 'cliente', cuenta_id: repetidaActiva2, activa: true,
          cuenta_nombre: 'Repetido Ejemplo · 1.1.03.01.062', codigo: '1.1.03.01.062', tipo_cuenta: 'cc_clientes' },
        { nombre: 'Repetido Ejemplo · 1.1.03.01.060', rol: 'cliente', cuenta_id: repetidaColision, activa: true,
          cuenta_nombre: 'Repetido Ejemplo · 1.1.03.01.060', codigo: '1.1.03.01.063', tipo_cuenta: 'cc_clientes' },
        { nombre: 'Sin Tipo Cliente', rol: 'cliente', cuenta_id: sinTipoCliente, activa: true,
          cuenta_nombre: 'Sin Tipo Cliente', codigo: '1.1.03.01.064', tipo_cuenta: 'cc_clientes' },
        { nombre: 'Sin Tipo Proveedor', rol: 'proveedor', cuenta_id: sinTipoProveedor, activa: true,
          cuenta_nombre: 'Sin Tipo Proveedor', codigo: '2.1.01.01.060', tipo_cuenta: 'proveedores' },
      ]);
    expect(await tx`select 1 from public.terceros where cuenta_id = ${enDolares}`).toHaveLength(0);
    expect(await tx`select nombre, tipo_cuenta, moneda, activa from public.cuentas where id = ${enDolares}`)
      .toEqual([{ nombre: 'Cliente Dólares', tipo_cuenta: 'cc_clientes', moneda: 'USD', activa: true }]);
    expect(await tx`select a.id, a.numero, r.cuenta_id, r.debe, r.haber from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${libro} order by a.numero, r.orden`).toEqual(antes);
    expect(await tx`select r.cuenta_id, (sum(r.debe) - sum(r.haber))::text as s
      from public.renglones r join public.cuentas c on c.id = r.cuenta_id where c.libro_id = ${libro}
      group by r.cuenta_id order by r.cuenta_id`).toEqual(saldosAntes);
  };
  await enTransaccionDePrueba((tx) => comprobarBackfill(tx, backfill));
  await enTransaccionDePrueba(async (tx) => {
    const sinClientes = backfill.replaceAll(
      "c.tipo_cuenta in ('cc_clientes', 'proveedores')",
      "c.tipo_cuenta in ('proveedores')",
    );
    expect(sinClientes).not.toBe(backfill);
    await expect(comprobarBackfill(tx, sinClientes)).rejects.toMatchObject(enRojo);
  });
});
