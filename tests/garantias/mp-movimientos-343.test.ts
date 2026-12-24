// #343 · Movimientos de Mercado Pago con bloque de saldos: clave por billetera, resumen guardado y propuestas.
// Todos los datos son inventados (Café Ejemplo, billeteras Sur A y Sur B, el libro arranca el 01/11/2026).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as registrarAsiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { GET as listarCuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { GET as listarMovimientos, POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

/** [día DD-MM-AAAA, tipo, operación, importe en centavos] */
type Renglon = [string, string, string, number];
type Billetera = { id: string; acreditar: string; disponible: string };
type Libro = { libro: string; sujeto: string; a: Billetera; b: Billetera };
type Movimiento = {
  id: string; operacion_mp_id: string; tipo_transaccion: string; monto_neto_centavos: string; linea: number | null;
  condicion: string | null; aviso: string | null; propuesta_id: string | null; venta_pasarela_id: string | null; billetera_mp_id: string;
};

const LIQ = 'Liquidación de dinero';
const NUEVA = 'finperz_privado.importar_reporte_movimientos_mp(uuid,jsonb)';
let dueno: Sesion;
let lector: Sesion;

const pesos = (centavos: number) => (centavos / 100).toFixed(2).replace('.', ',');
const suma = (filas: Renglon[]) => filas.reduce((total, [, , , importe]) => total + importe, 0);

function csv(filas: Renglon[], inicial = 0, final = inicial + suma(filas)) {
  let saldo = inicial;
  const creditos = suma(filas.filter(([, , , i]) => i > 0));
  return ['INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE', [inicial, creditos, suma(filas) - creditos, final].map(pesos).join(';'), '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    ...filas.map(([dia, tipo, op, importe]) => [dia, tipo, op, pesos(importe), pesos(saldo += importe)].join(';'))].join('\n');
}

async function crearLibro(): Promise<Libro> {
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: `Café Ejemplo 343 ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-11-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200) as {
    libros: { id: string; nombre: string }[];
  };
  const libro = libros.find(({ nombre }) => nombre === 'Negocio')!.id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const billetera = async (nombre: string) => {
    const par = await conEstado(altaPorTipo(solicitud(dueno.token, `/libros/${libro}/cuentas/alta`, 'POST', {
      tipo_cuenta: 'billetera_mp', nombre, moneda: 'ARS', cobra_qr_point: true,
    }), contexto(libro)), 201);
    return { id: par.billetera_mp.id, acreditar: par.cuenta_acreditar.id, disponible: par.cuenta_disponible.id } as Billetera;
  };
  return { libro, sujeto, a: await billetera('Sur A Ejemplo'), b: await billetera('Sur B Ejemplo') };
}

const pedir = (n: Libro, billetera: Billetera, contenido: string, clave = randomUUID(), sesion = dueno) => importarMovimientos(
  solicitud(sesion.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
    billetera_id: billetera.id, nombre_archivo: 'movimientos-343.csv', contenido,
  }, clave), contexto(n.libro));
const importar = (n: Libro, billetera: Billetera, contenido: string, clave = randomUUID()) => conEstado(pedir(n, billetera, contenido, clave), 201);

const movimientos = async (n: Libro) => (await conEstado(listarMovimientos(
  solicitud(dueno.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`), contexto(n.libro)), 200) as Movimiento[])
  .sort((x, y) => (x.linea ?? 0) - (y.linea ?? 0));

const contar = (n: Libro) => conPostgres(async (bd) => (await bd<Record<string, number>[]>`
  select (select count(*)::int from public.importaciones where libro_id = ${n.libro}) as importaciones,
    (select count(*)::int from public.movimientos_mp where libro_id = ${n.libro}) as movimientos,
    (select count(*)::int from public.propuestas where libro_id = ${n.libro}) as propuestas,
    (select count(*)::int from public.ventas_pasarela where libro_id = ${n.libro}) as ventas,
    (select count(*)::int from public.asientos where libro_id = ${n.libro}) as asientos`)[0]);

const cuentas = async (n: Libro) => await conEstado(listarCuentas(
  solicitud(dueno.token, `/libros/${n.libro}/cuentas`), contexto(n.libro)), 200) as { id: string; codigo: string }[];

/** Un cobro ya conocido del reporte de cobros. */
async function cobro(n: Libro, billetera: Billetera, op: string, datos: { estado?: string; bruto?: number; marketplace?: string; tipo?: string } = {}) {
  await conPostgres(async (bd) => {
    const [{ id }] = await bd<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${n.libro}, 'mercado_pago_ventas', ${createHash('sha256').update(randomUUID()).digest('hex')}, 'cobros.csv', ${billetera.acreditar}, 1,
        ${dueno.id}, 'persona', 'api') returning id`;
    await bd`insert into public.ventas_pasarela (libro_id, pasarela, billetera_mp_id, cuenta_acreditar_id, importacion_id, operacion_id,
        creada_en, estado, tipo_operacion, bruto_centavos, marketplace)
      values (${n.libro}, 'mercado_pago', ${billetera.id}, ${billetera.acreditar}, ${id}, ${op}, '2026-11-02T10:00:00-03:00',
        ${datos.estado ?? 'approved'}, ${datos.tipo ?? 'regular_payment'}, ${datos.bruto ?? 5_000_000}, ${datos.marketplace ?? null})`;
  });
}

async function cerrarMes(n: Libro, mes: string) {
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
        aprobado_por, nombre_aprobador, aprobado_en)
      values (${n.libro}, ${mes}::date, 'ok', ${dueno.id}, 'persona', 'api', ${dueno.id}, 'Dueño de Ejemplo', now())`;
    await tx`alter table public.periodos enable trigger user`;
  }));
}

/** Pedido directo a la base, para los controles negativos. */
function datosSQL(n: Libro, billetera: Billetera, filas: Renglon[], cambios: Record<string, unknown> = {}) {
  return {
    libro_id: n.libro, billetera_id: billetera.id, nombre_archivo: 'sql-343.csv',
    huella: createHash('sha256').update(csv(filas)).digest('hex'),
    resumen: { saldo_inicial_centavos: '0', creditos_centavos: '0', debitos_centavos: '0', saldo_final_centavos: String(suma(filas)) },
    filas: filas.map(([dia, tipo, op, importe], i) => ({
      linea: i + 5, fecha: dia.split('-').reverse().join('-'), tipo_transaccion: tipo, operacion_mp_id: op,
      contraparte: null, monto_neto_centavos: String(importe), saldo_centavos: null,
    })), ...cambios,
  };
}

async function importarSQL(tx: TransaccionPrueba, datos: object, actor: Parameters<typeof comoUsuarioSQL>[2] = { actor_tipo: 'persona', canal: 'api' }) {
  await comoUsuarioSQL(tx, dueno.id, actor);
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'importar_movimientos_mp', ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}

async function cambiar(tx: TransaccionPrueba, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${NUEVA}::regprocedure) as def`;
  expect(def.split(de)).toHaveLength(2);
  await tx.unsafe(def.replace(de, a));
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-343-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-343-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test('filas de la tabla contable · Debe, Haber y condición; importar no asienta ni crea ventas', async () => {
  const n = await crearLibro();
  await cobro(n, n.a, '1002', { marketplace: 'MELI' });
  await cobro(n, n.a, '1003', { estado: 'refunded', bruto: 980_000 });
  await cobro(n, n.a, '1005', { estado: 'refunded', bruto: 100, marketplace: 'MELI' });
  await cobro(n, n.a, '1006', { tipo: 'account_fund' });
  await cobro(n, n.a, '1016', { marketplace: 'OTRO' });
  await cobro(n, n.a, '1018', { estado: 'charged_back', bruto: 5_000, marketplace: 'MELI' });
  const antes = await contar(n);
  const filas: [Renglon, string | null, string, RegExp | null][] = [
    [['02-11-2026', LIQ, '1001', 3_927_400], 'qr', 'lista', null], // fila 1
    [['02-11-2026', LIQ, '1002', 1_500_000], '1.1.01.06.04', 'lista', null], // fila 2
    [['03-11-2026', 'Devolución de dinero', '1003', -980_000], 'qr', 'lista', null], // fila 3
    [['03-11-2026', 'Devolución de dinero', '1004', -980_000], null, 'revisar', /falta conocer el cobro/], // fila 4
    [['03-11-2026', 'Devolución de dinero', '1005', -980_000], null, 'revisar', /falta conocer el cobro/], // más que el cobro
    [['03-11-2026', LIQ, '1006', 70_000], null, 'revisar', /de quién viene/],
    [['04-11-2026', 'Rendimientos', '1007', 15_000], '4.2.02', 'lista', null], // fila 7
    [['04-11-2026', 'Retiro de dinero', '1008', -500_000], null, 'revisar', /sin destino/], // fila 11
    [['04-11-2026', 'Extracción de efectivo', '1009', -500_000], null, 'revisar', /sin destino/],
    [['05-11-2026', 'Pago de cuota préstamo', '1010', -1_800_000], null, 'revisar', /Parece cuota/], // fila 14
    [['05-11-2026', 'Débito inventado', '1011', -1_250_000], null, 'revisar', /desconocido/], // fila 15
    [['06-11-2026', 'Retención IIBB Ejemplo', '1012', -50_000], '1.1.05.02', 'de_a_una', /norma y la alícuota están a validar/], // fila 16
    [['06-11-2026', 'Retención de Ganancias', '1013', -50_000], null, 'revisar', /otro impuesto/],
    [['06-11-2026', 'Transferencia recibida Persona Ejemplo', '1014', 120_000], null, 'revisar', /de quién viene/],
    [['06-11-2026', 'Propina', '1015', 30_000], null, 'revisar', /desconocido/],
    [['07-11-2026', LIQ, '1016', 10_000], 'qr', 'lista', null], // marketplace que no es Delivery
    [['07-11-2026', 'Liquidación de dinero cancelada', '1017', 10_000], null, 'revisar', /desconocido/],
    [['07-11-2026', 'Contracargo', '1018', -5_000], '1.1.01.06.04', 'lista', null], // devolución de Delivery
    [['07-11-2026', 'Comisión inventada', '1003', -1_000], null, 'revisar', /desconocido/], // cobro devuelto, pero no es devolución
  ];
  const respuesta = await importar(n, n.a, csv(filas.map(([f]) => f)));
  const propuestas = filas.filter(([, cuenta]) => cuenta).length;
  expect(respuesta).toMatchObject({
    repetida: false, insertadas: filas.length, propuestas, traspasos: 0, aviso: null,
    resumen: { leidas: filas.length, nuevas: filas.length, ya_cargadas: 0, propuestas, a_revisar: filas.length - propuestas },
  });

  const porCodigo = new Map((await cuentas(n)).map(({ codigo, id }) => [codigo, id]));
  const guardados = await movimientos(n);
  const conCuentas = await conPostgres((bd) => bd<{ id: string; debe: string; haber: string; importe: string }[]>`
    select id, importe::text, case sentido when 'entrada' then cuenta_origen_id else contrapartida_id end as debe,
      case sentido when 'entrada' then contrapartida_id else cuenta_origen_id end as haber
    from public.propuestas where libro_id = ${n.libro}`);
  for (const [i, [[, tipo, op, importe], cuenta, condicion, aviso]] of filas.entries()) {
    const m = guardados[i];
    expect(m, `${op} ${tipo}`).toMatchObject({ operacion_mp_id: op, tipo_transaccion: tipo, monto_neto_centavos: String(importe), condicion });
    if (aviso) expect(m.aviso, tipo).toMatch(aviso); else expect(m.aviso, tipo).toBeNull();
    const propuesta = conCuentas.find(({ id }) => id === m.propuesta_id);
    if (!cuenta) { expect(m.propuesta_id, `${tipo} sin propuesta`).toBeNull(); continue; }
    const contra = cuenta === 'qr' ? n.a.acreditar : porCodigo.get(cuenta);
    expect(contra, cuenta).toBeDefined();
    expect(propuesta, tipo).toMatchObject({
      importe: String(Math.abs(importe)), debe: importe > 0 ? n.a.disponible : contra, haber: importe > 0 ? contra : n.a.disponible,
    });
  }
  // La posición sigue el orden del archivo y el cobro conocido queda relacionado.
  expect(guardados.map(({ linea }) => linea)).toEqual(filas.map((_, i) => guardados[0].linea! + i));
  expect(guardados.filter((m) => m.venta_pasarela_id).map((m) => m.operacion_mp_id)).toEqual(['1002', '1003', '1005', '1006', '1016', '1018', '1003']);
  expect(await contar(n)).toEqual({ ...antes, importaciones: antes.importaciones + 1, movimientos: filas.length, propuestas });
}, 60_000);

test('saldos de la fila 18 · Sur A 64.274 y Sur B 50.850, al centavo', async () => {
  const n = await crearLibro();
  await cobro(n, n.a, '2002', { marketplace: 'MELI' });
  await cobro(n, n.a, '2003', { estado: 'refunded', bruto: 980_000 });
  const ventas = (await cuentas(n)).find(({ codigo }) => codigo.startsWith('4.1.01'))!.id;
  await conEstado(registrarAsiento(solicitud(dueno.token, `/libros/${n.libro}/asientos`, 'POST', {
    fecha: '2026-11-01', tipo: 'manual', motivo: 'Saldo inicial de ejemplo',
    renglones: [{ cuenta_id: n.a.disponible, debe: '10000' }, { cuenta_id: ventas, haber: '10000' }],
  }), contexto(n.libro)), 201);
  const a = await importar(n, n.a, csv([['02-11-2026', LIQ, '2001', 3_927_400], ['02-11-2026', LIQ, '2002', 1_500_000],
    ['02-11-2026', LIQ, '2003', 980_000], ['03-11-2026', 'Devolución de dinero', '2003', -980_000]], 1_000_000));
  expect(a).toMatchObject({ propuestas: 4, resumen: {
    saldo_inicial_centavos: '1000000', creditos_centavos: '6407400', debitos_centavos: '-980000', saldo_final_centavos: '6427400',
  } });
  const b = await importar(n, n.b, csv([['02-11-2026', 'Transferencia recibida Persona Ejemplo', '2101', 120_000], ['03-11-2026', 'Rendimientos', '2102', 15_000],
    ['04-11-2026', 'Pago de cuota préstamo', '2103', -1_800_000], ['05-11-2026', 'Débito inventado', '2104', -1_250_000]], 8_000_000));
  expect(b).toMatchObject({ propuestas: 1, resumen: { saldo_inicial_centavos: '8000000', saldo_final_centavos: '5085000', a_revisar: 3 } });

  const ids = (await movimientos(n)).filter((m) => m.billetera_mp_id === n.a.id).map((m) => m.propuesta_id);
  await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${n.libro}/propuestas/confirmacion`, 'POST', { propuestas: ids }), contexto(n.libro)), 201);
  const [{ saldo }] = await conPostgres((bd) => bd<{ saldo: string }[]>`
    select sum(r.debe - r.haber)::text as saldo from public.renglones r where r.cuenta_id = ${n.a.disponible}`);
  expect(saldo, 'el libro llega al saldo de Mercado Pago').toBe('6427400');
}, 60_000);

test('mismo archivo · repetida con su resumen original; en otra billetera, 409 con el nombre de la cuenta', async () => {
  const n = await crearLibro();
  const archivo = csv([['02-11-2026', LIQ, '3001', 100_000]]);
  const primera = await importar(n, n.a, archivo);
  const antes = await contar(n);
  const segunda = await importar(n, n.a, archivo);
  expect(segunda).toMatchObject({ id: primera.id, repetida: true, insertadas: 0, propuestas: 0, resumen: primera.resumen });
  expect(segunda.importado_en).toBeTruthy();
  expect(segunda.aviso).toMatch(/^Este archivo ya se importó en .*Sur A Ejemplo.* el \d\d\/\d\d\/\d{4}\./);
  const otra = await pedir(n, n.b, archivo);
  expect(otra.status).toBe(409);
  expect(await otra.text()).toContain('Sur A Ejemplo');
  expect(await contar(n)).toEqual(antes);
}, 60_000);

test('superpuestos · entra solo lo nuevo; un + y un − de la misma operación, dos idénticos y dos billeteras se conservan', async () => {
  const n = await crearLibro();
  const base: Renglon[] = [['02-11-2026', LIQ, '4001', 100_000], ['02-11-2026', 'Devolución de dinero', '4001', -100_000],
    ['03-11-2026', 'Rendimientos', '4002', 500], ['03-11-2026', 'Rendimientos', '4002', 500]];
  expect(await importar(n, n.a, csv(base))).toMatchObject({ insertadas: 4 });
  expect(await importar(n, n.a, csv([...base, ['03-11-2026', 'Rendimientos', '4002', 500], ['04-11-2026', LIQ, '4003', 200_000]], 900)))
    .toMatchObject({ insertadas: 2, propuestas: 2, resumen: { leidas: 6, nuevas: 2, ya_cargadas: 4 } });
  // Sin nada nuevo se registra igual, para que se sepa que ese archivo ya se subió.
  expect(await importar(n, n.a, csv(base, 77))).toMatchObject({ insertadas: 0, propuestas: 0, repetida: false, resumen: { ya_cargadas: 4 } });
  expect(await importar(n, n.b, csv(base, 55))).toMatchObject({ insertadas: 4, resumen: { ya_cargadas: 0 } });
  expect((await contar(n)).movimientos).toBe(10);
}, 60_000);

test('mes cerrado y anteriores al inicio · no entran, se informan con su neto y el efecto en el saldo', async () => {
  const n = await crearLibro();
  await cerrarMes(n, '2026-11-01');
  const viejos: Renglon[] = [['30-10-2026', LIQ, '5001', 1_000], ['10-11-2026', LIQ, '5002', 5_000], ['10-11-2026', 'Rendimientos', '5003', -2_000], ['11-11-2026', 'Rendimientos', '5004', 300]];
  const informe = {
    efecto_saldo_centavos: '3300', filas_anteriores_inicio: 1,
    dias_rechazados: [{ fecha: '2026-11-10', renglones: 2, neto_centavos: '3000', motivo: 'Período cerrado (11/2026)' },
      { fecha: '2026-11-11', renglones: 1, neto_centavos: '300', motivo: 'Período cerrado (11/2026)' }],
    dias_anteriores_inicio: [{ fecha: '2026-10-30', renglones: 1, neto_centavos: '1000', motivo: 'Anterior al inicio del libro (01/11/2026)' }],
  };
  const vacio = await importar(n, n.a, csv(viejos));
  expect(vacio).toMatchObject({ id: null, insertadas: 0, propuestas: 0, repetida: false, resumen: informe });
  expect(vacio.aviso).toMatch(/puede diferir.*anteriores al inicio del libro \(01\/11\/2026\)/);
  expect(await contar(n)).toMatchObject({ importaciones: 0, movimientos: 0, propuestas: 0 });
  const mixto = await importar(n, n.a, csv([...viejos, ['01-12-2026', LIQ, '5005', 900]]));
  expect(mixto).toMatchObject({ insertadas: 1, propuestas: 1, resumen: { ...informe, leidas: 5, nuevas: 1 } });
  const [{ mp_resumen: guardado }] = await conPostgres((bd) => bd`select mp_resumen from public.importaciones where libro_id = ${n.libro}`);
  expect(guardado).toEqual(mixto.resumen);
}, 60_000);

test('si el saldo no cierra por un centavo no se guarda nada, ni por la pantalla ni directo a la base', async () => {
  const n = await crearLibro();
  const filas: Renglon[] = [['02-11-2026', LIQ, '6001', 100_000]];
  await conEstado(pedir(n, n.a, csv(filas, 0, 100_001)), 400);
  await conEstado(pedir(n, n.a, csv([], 100)), 400);
  await enTransaccionDePrueba(async (tx) => {
    const datos = datosSQL(n, n.a, filas);
    for (const final of ['100001', null]) {
      await expect(tx.savepoint((sp) => importarSQL(sp, { ...datos, resumen: { ...datos.resumen, saldo_final_centavos: final } })))
        .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('no cierra') });
    }
  });
  expect(await contar(n)).toMatchObject({ importaciones: 0, movimientos: 0, propuestas: 0 });
}, 60_000);

test('permisos · solo una persona con permiso; otra empresa no ve nada y la IA no importa', async () => {
  const n = await crearLibro();
  const filas: Renglon[] = [['02-11-2026', LIQ, '7001', 100_000]];
  const comoLector = () => pedir(n, n.a, csv(filas), randomUUID(), lector);
  expect((await comoLector()).status, 'otra empresa').toBe(404);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict (id) do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${n.sujeto}, ${lector.id}, 'lectura', array['ver'])`;
  });
  expect((await comoLector()).status, 'solo lectura').toBe(403);
  const ajeno = await crearLibro();
  expect((await pedir(n, ajeno.a, csv(filas))).status, 'billetera de otro libro').toBe(400);

  const { id: credencialId } = await conEstado(credencial(solicitud(dueno.token, `/sujetos/${n.sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente 343', segundo_factor: dueno.segundoFactor(),
  }), contexto(n.sujeto)), 201);
  await enTransaccionDePrueba(async (tx) => {
    const ia = { actor_tipo: 'ia', canal: 'mcp', credencial_id: credencialId };
    await expect(tx.savepoint((sp) => importarSQL(sp, datosSQL(n, n.a, filas), ia))).rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint(async (sp) => {
      await comoUsuarioSQL(sp, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      await sp`select finperz_privado.importar_reporte_movimientos_mp(${n.libro}::uuid, '{}'::jsonb)`;
    }), 'no se llama directo').rejects.toMatchObject({ code: '42501' });
  });
  expect(await contar(n)).toMatchObject({ importaciones: 0, movimientos: 0 });
}, 60_000);

test('misma clave de idempotencia y subidas simultáneas no duplican', async () => {
  const n = await crearLibro();
  const filas: Renglon[] = [['02-11-2026', LIQ, '8001', 100_000], ['02-11-2026', LIQ, '8002', 200_000]];
  const clave = randomUUID();
  const una = await importar(n, n.a, csv(filas), clave);
  expect(await importar(n, n.a, csv(filas), clave)).toEqual(una);
  const otras: Renglon[] = [['05-11-2026', LIQ, '8003', 100_000], ['05-11-2026', LIQ, '8004', 200_000]];
  const iguales = await Promise.all([1, 2, 3].map(() => importar(n, n.b, csv(otras))));
  expect(iguales.map((r) => r.repetida).sort()).toEqual([false, true, true]);
  // Archivos distintos que se superponen, a la vez.
  const superpuestos = await Promise.all([1, 2, 3].map((inicial) => importar(n, n.a, csv(otras, inicial))));
  expect(superpuestos.map((r) => r.insertadas).sort()).toEqual([0, 0, 2]);
  expect(await contar(n)).toMatchObject({ movimientos: 6, propuestas: 6 });
}, 60_000);

test('backfill · conserva las filas previas, y volver a subir ese archivo o uno que se superpone no duplica', async () => {
  const n = await crearLibro();
  const filas: Renglon[] = [['02-11-2026', LIQ, '9001', 100_000], ['03-11-2026', 'Rendimientos', '9002', 700]];
  // Camino de R1: el pedido sin saldos, como quedó cargado antes de esta migración.
  const sinSaldos: Partial<ReturnType<typeof datosSQL>> = datosSQL(n, n.a, filas);
  delete sinSaldos.resumen;
  const migracion = readFileSync(new URL('../../supabase/migrations/20261229120000_mp_movimientos_base.sql', import.meta.url), 'utf8');
  const backfill = /-- BACKFILL_MP_CLAVE_INICIO\s+([\s\S]+?)\s+-- BACKFILL_MP_CLAVE_FIN/.exec(migracion)![1];
  const leer = (tx: TransaccionPrueba) => tx`select * from public.movimientos_mp where libro_id = ${n.libro} order by operacion_mp_id`;
  await conPostgres((bd) => bd.begin(async (tx) => {
    await importarSQL(tx, sinSaldos);
    const antes = await leer(tx);
    expect(antes).toHaveLength(2);
    await tx`alter table public.movimientos_mp alter column mp_clave drop not null`;
    await tx`update public.movimientos_mp set mp_clave = null where libro_id = ${n.libro}`;
    await tx.unsafe(backfill);
    await tx`alter table public.movimientos_mp alter column mp_clave set not null`;
    expect([...await leer(tx)], 'misma clave que al importar y nada más cambia').toEqual([...antes]);
  }));
  expect(await importar(n, n.a, csv(filas))).toMatchObject({ repetida: true, insertadas: 0, resumen: null });
  expect(await importar(n, n.a, csv([...filas, ['04-11-2026', LIQ, '9003', 5_000]]))).toMatchObject({ insertadas: 1, resumen: { ya_cargadas: 2 } });
}, 60_000);

test('controles negativos · sin mp_clave se duplica y sin la guarda de otra cuenta no avisa', async () => {
  const n = await crearLibro();
  const filas: Renglon[] = [['02-11-2026', LIQ, '9101', 100_000]];
  await importar(n, n.a, csv(filas));
  const superpuesto = datosSQL(n, n.a, [...filas, ['03-11-2026', LIQ, '9102', 5_000]]);
  await enTransaccionDePrueba(async (tx) => {
    expect(await importarSQL(tx, superpuesto)).toMatchObject({ insertadas: 1 });
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'and m.mp_clave = c.clave', 'and false');
    await expect(tx.savepoint((sp) => importarSQL(sp, superpuesto)), 'la base igual lo frena').rejects.toMatchObject({ code: '23505' });
    await tx`alter table public.movimientos_mp drop constraint movimientos_mp_clave_unica`;
    expect(await importarSQL(tx, superpuesto)).toMatchObject({ insertadas: 2 });
  });
  const enOtra = datosSQL(n, n.b, filas);
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => importarSQL(sp, enOtra))).rejects.toMatchObject({ code: 'FZ409', message: expect.stringContaining('Sur A Ejemplo') });
    await cambiar(tx, 'if v_anterior.cuenta_origen_id <> v_billetera.cuenta_disponible_id then', 'if false then');
    expect(await importarSQL(tx, enOtra)).toMatchObject({ repetida: true });
  });
}, 60_000);
