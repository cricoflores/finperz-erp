// R0-E: primer día y apertura (paso 7), con datos inventados. Criterios del issue #57, sección E,
// las dos notas del CEO del issue #62 y los pendientes del PR #66.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { GET as consultar, POST as abrir } from '../../apps/web/app/api/v1/libros/[id]/apertura/route';
import { GET as asientos } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as saldo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/saldo/route';
import { GET as cuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PUT as fijarFecha } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PUT as guardarStock } from '../../apps/web/app/api/v1/libros/[id]/stock-inicial/route';
import { POST as cotizar } from '../../apps/web/app/api/v1/sujetos/[id]/cotizaciones/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { GET as verSujeto, PATCH as cambiarCondicion } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, despacharCorreosDePrueba, enTransaccionDePrueba, entrar, liberarMotor,
  prepararMotor, solicitud,
} from './entorno';

// Fechas relativas a hoy: el arranque es el primer día del mes anterior (siempre en el pasado).
function sumarDias(fecha: string, dias: number) {
  const dia = new Date(`${fecha}T12:00:00Z`);
  dia.setUTCDate(dia.getUTCDate() + dias);
  return dia.toISOString().slice(0, 10);
}
const hoy = hoyEnArgentina();
const arranque = (() => {
  const dia = new Date(`${hoy.slice(0, 7)}-01T12:00:00Z`);
  dia.setUTCMonth(dia.getUTCMonth() - 1);
  return dia.toISOString().slice(0, 10);
})();
const visperas = sumarDias(arranque, -1);
const enArgentino = (fecha: string) => fecha.split('-').reverse().join('/');

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: ['Banco Norte', 'Banco Sur'], billeteras: ['Mercado Pago'], tarjetas: ['Visa Banco Norte'],
  cobros: ['efectivo', 'mercado_pago_qr', 'payway'], ecommerce: [], delivery: ['rappi', 'glovo'],
};
const usoMixto = [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }, { tipo: 'banco', nombre: 'Banco Personal Ejemplo' }];
const fiscalMonotributo = {
  cuit: '20-12345678-6', razon_social: 'Ana Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};

// Saldos inventados, en centavos: los de la maqueta del primer día.
const saldos = [
  { fila: 'caja', centavos: '18000000' },
  { fila: 'banco:Banco Norte', centavos: '645000000' },
  { fila: 'banco:Banco Sur', centavos: '62000000' },
  { fila: 'banco:Banco Personal Ejemplo', centavos: '9500000' },
  { fila: 'billetera:Mercado Pago', centavos: '9550000' },
  { fila: 'cobro:payway', centavos: '31000000' },
];
const tarjetas = [
  // R0.5: próximo resumen de $ 60.000 y una compra en 6 cuotas de $ 25.000, de las que faltan 4.
  { fila: 'tarjeta:Visa Banco Norte', resumen_centavos: '6000000', cuotas: [{ cuota_centavos: '2500000', cuotas_que_faltan: 4 }] },
  { fila: 'tarjeta:Tarjeta Visa personal', resumen_centavos: '4000000' },
];
// Sueldos de $ 850.000 y el préstamo de USD 5.000 (en centavos de dólar).
const otras = [{ cuenta_codigo: '2.3.01', centavos: '85000000' }, { cuenta_codigo: '2.4.01', centavos: '500000' }];
const pedido = { fecha_arranque: arranque, saldos, tarjetas, otras };

const iniciar = (rol = 'apertura') => entrar(`${rol}-${randomUUID()}@example.com`, true);

beforeAll(prepararMotor);
afterAll(liberarMotor);

type Opciones = {
  forma?: 'persona_humana' | 'srl'; stock?: object; profesional?: string; tipo_negocio?: string;
};

async function negocioListo({ forma = 'persona_humana', stock = { modo: 'total', total_centavos: '120000000' },
  profesional, tipo_negocio = 'gastronomia' }: Opciones = {}) {
  const persona = await iniciar();
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', {
    nombre: 'Ana', profesionales: profesional ? [{ correo: profesional, aprobar_cierre: false }] : [],
  })), 200);
  const humana = forma === 'persona_humana';
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: humana ? usoMixto : [],
  })), 200);
  const { sujeto_id, libro_id } = await conEstado(negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', humana ? {
    lleva_negocio: true, tipo_negocio, nombre: 'Café Ejemplo', forma, datos_fiscales: 'ahora', fiscal: fiscalMonotributo,
  } : {
    lleva_negocio: true, tipo_negocio, nombre: 'Sociedad Ejemplo', forma, datos_fiscales: 'ahora',
    socios: [{ nombre: 'Persona Socia A', cuit: '20123456786', porcentaje: '60' },
      { nombre: 'Persona Socia B', cuit: '20111111112', porcentaje: '40' }],
    fiscal: { cuit: '30-71234567-1', razon_social: 'Sociedad Ejemplo SRL', condicion_iva: 'responsable_inscripto',
      regimen_iibb: 'contribuyente_local', cierre_ejercicio: '06-30' },
  })), 200);
  await conEstado(guardarEstructura(solicitud(persona.token, `/sujetos/${sujeto_id}/estructura`, 'PUT', { estructura }),
    contexto(sujeto_id)), 200);
  await conEstado(guardarMapa(solicitud(persona.token, `/libros/${libro_id}/mapa`, 'PUT', {}), contexto(libro_id)), 200);
  if (tipo_negocio !== 'servicios') {
    await conEstado(guardarStock(solicitud(persona.token, `/libros/${libro_id}/stock-inicial`, 'PUT', stock), contexto(libro_id)), 200);
  }
  return { persona, sujeto: sujeto_id as string, libro: libro_id as string };
}
type Negocio = Awaited<ReturnType<typeof negocioListo>>;

function abrirLibro(n: Negocio, datos: object = pedido, clave = randomUUID(), token = n.persona.token) {
  return abrir(solicitud(token, `/libros/${n.libro}/apertura`, 'POST', datos, clave), contexto(n.libro));
}
function verApertura(n: Negocio, token = n.persona.token) {
  return consultar(solicitud(token, `/libros/${n.libro}/apertura`), contexto(n.libro));
}
function cotizacionManual(n: Negocio, fecha: string, valor = '1200') {
  return conEstado(cotizar(solicitud(n.persona.token, `/sujetos/${n.sujeto}/cotizaciones`, 'POST', {
    origen: 'manual', valor, fecha,
  }), contexto(n.sujeto)), 200);
}
async function leerAsientos(n: Negocio) {
  return conEstado(asientos(solicitud(n.persona.token, `/libros/${n.libro}/asientos`), contexto(n.libro)), 200);
}
async function plan(n: Negocio) {
  return await conEstado(cuentas(solicitud(n.persona.token, `/libros/${n.libro}/cuentas`), contexto(n.libro)), 200) as {
    id: string; codigo: string; nombre: string; tipo: string; naturaleza: string; moneda: string | null; imputable: boolean;
  }[];
}

async function comoDuena(tx: TransaccionPrueba, n: Negocio) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
}
function comandoSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  return tx<{ respuesta: Record<string, unknown> }[]>`select * from public.ejecutar_comando(
    ${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
}
async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, reemplazo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, reemplazo));
}
// La comprobación pasa con la protección y falla sin ella (control negativo).
async function falsoSinProteccion(
  comprobar: (tx: TransaccionPrueba) => Promise<unknown>,
  quitar: (tx: TransaccionPrueba) => Promise<unknown>,
  errorEsperado = 'promise resolved',
) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow(errorEsperado);
  });
}

let ana: Negocio;
let profesional: string;

test('E.6 · las filas salen de las respuestas: caja, bancos y billeteras, a acreditar, stock, uso mixto y tarjetas', async () => {
  profesional = `profesional-${randomUUID()}@example.com`;
  ana = await negocioListo({ profesional });
  const vista = await conEstado(verApertura(ana), 200);
  expect(vista).toMatchObject({ abierto: false, pendientes: [] });
  expect(vista.filas.map(({ clave, codigo, nueva, uso_mixto, carga }: Record<string, unknown>) => [clave, codigo, nueva, uso_mixto, carga]))
    .toEqual([
      ['caja', '1.1.01', false, false, 'saldo'],
      ['banco:Banco Norte', '1.1.02', false, false, 'saldo'],
      ['banco:Banco Sur', '1.1.04', true, false, 'saldo'],
      ['banco:Banco Personal Ejemplo', '1.1.05', true, true, 'saldo'],
      ['billetera:Mercado Pago', '1.1.03', false, false, 'saldo'],
      ['cobro:payway', '1.2.01.01', false, false, 'saldo'],
      ['cobro:mercado_pago', '1.2.02', false, false, 'saldo'],
      ['cobro:rappi', '1.2.05.03', false, false, 'saldo'],
      ['stock', '1.3.01', false, false, 'fijo'],
      ['tarjeta:Visa Banco Norte', '2.2.01', false, false, 'tarjeta'],
      ['tarjeta:Tarjeta Visa personal', '2.2.02', true, true, 'tarjeta'],
    ]);
  expect(vista.filas.find(({ clave }: { clave: string }) => clave === 'stock')).toMatchObject({ fijo_centavos: '120000000', stock_modo: 'total' });
  // Glovo queda anotado: no tiene fila.
  expect(vista.filas.some(({ clave }: { clave: string }) => clave.includes('glovo'))).toBe(false);
});

test('E.7 y R0.4 · el préstamo en USD necesita la cotización del día anterior al arranque, y guarda la fuente', async () => {
  // Una cotización del mismo día del arranque no sirve: tiene que ser la del día anterior.
  await cotizacionManual(ana, arranque, '1300');
  expect(await conEstado(abrirLibro(ana), 409)).toEqual({
    error: `Falta la cotización BNA vendedor del ${enArgentino(visperas)} (el día anterior al arranque) para la cuenta 2.4.01 en USD. Cargala automática o manual y volvé a abrir el libro.`,
  });
  expect(await conEstado(verApertura(ana), 200)).toMatchObject({ abierto: false });
  expect(await leerAsientos(ana)).toEqual([]);
  await cotizacionManual(ana, visperas, '1200');
});

test('R0.2 · si separa resultados anteriores y no suman la diferencia, no abre y dice por cuánto y de qué lado', async () => {
  const separar = (capital: string, resultados: string) => abrirLibro(ana, {
    ...pedido, resultados_anteriores: { capital_centavos: capital, resultados_centavos: resultados },
  });
  expect(await conEstado(separar('100000000', '60000000'), 400)).toEqual({
    error: 'La apertura no cuadra por $ 300.500,00. Al haber le falta: lo que asignaste entre Capital y Resultados es menor que la diferencia. Sumá $ 300.500,00 a alguna de las dos.',
  });
  expect(await conEstado(separar('190050000', '1'), 400)).toEqual({
    error: 'La apertura no cuadra por $ 0,01. Al haber le sobra: lo que asignaste entre Capital y Resultados es mayor que la diferencia. Restá $ 0,01 a alguna de las dos.',
  });
  expect(await leerAsientos(ana)).toEqual([]);
  expect((await conEstado(verSujeto(solicitud(ana.persona.token, `/sujetos/${ana.sujeto}`), contexto(ana.sujeto)), 200))
    .libros[0].fecha_arranque).toBe(hoy);
});

test('R0.1, R0.4, R0.5, R0.6 y E.6 · abre el libro: la apertura cuadra y la diferencia va a Capital', async () => {
  expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });
  const clave = randomUUID();
  const [abierto, repetido] = await Promise.all([abrirLibro(ana, pedido, clave), abrirLibro(ana, pedido, clave)]
    .map((respuesta) => conEstado(respuesta, 201)));
  expect(repetido).toEqual(abierto);
  expect(abierto).toMatchObject({
    fecha_arranque: arranque, numero: 1, invitaciones_emitidas: 1,
    avisos: [`Tu condición fiscal rige desde la fecha de arranque (${enArgentino(arranque)}).`],
    cuentas_nuevas: [
      { codigo: '1.1.04', nombre: 'Banco Sur', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS' },
      { codigo: '1.1.05', nombre: 'Banco Personal Ejemplo', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS' },
      { codigo: '2.2.02', nombre: 'Tarjeta Visa personal', tipo: 'pasivo', naturaleza: 'acreedora', moneda: 'ARS' },
    ],
    cuentas_renombradas: [
      { codigo: '1.1.02', antes: 'Banco – cuenta corriente (ejemplo)', ahora: 'Banco Norte' },
      { codigo: '1.1.03', antes: 'Billetera virtual (ejemplo)', ahora: 'Mercado Pago' },
      { codigo: '2.2.01', antes: 'Tarjeta (ejemplo) – Titular A', ahora: 'Visa Banco Norte' },
    ],
  });
  // Lo que tenés $ 8.950.500 y lo que debés $ 7.050.000: el capital es $ 1.900.500.
  const [apertura] = await leerAsientos(ana);
  expect(apertura).toMatchObject({ id: abierto.asiento_id, tipo: 'apertura', fecha: arranque, actor_tipo: 'persona', canal: 'api' });
  expect(apertura.renglones.map(({ codigo, debe_centavos, haber_centavos }: Record<string, string>) => [codigo, debe_centavos, haber_centavos]))
    .toEqual([
      ['1.1.01', '18000000', '0'], ['1.1.02', '645000000', '0'], ['1.1.04', '62000000', '0'], ['1.1.05', '9500000', '0'],
      ['1.1.03', '9550000', '0'], ['1.2.01.01', '31000000', '0'], ['1.3.01', '120000000', '0'],
      ['2.2.01', '0', '16000000'], ['2.2.02', '0', '4000000'], ['2.3.01', '0', '85000000'], ['2.4.01', '0', '600000000'],
      ['3.1.01', '0', '190050000'],
    ]);
  const debe = apertura.renglones.reduce((total: bigint, r: Record<string, string>) => total + BigInt(r.debe_centavos), 0n);
  const haber = apertura.renglones.reduce((total: bigint, r: Record<string, string>) => total + BigInt(r.haber_centavos), 0n);
  expect(debe).toBe(haber);
  // R0.4: USD 5.000 × 1.200 = $ 6.000.000, con la cotización del día anterior y su fuente.
  const prestamo = apertura.renglones.find(({ codigo }: { codigo: string }) => codigo === '2.4.01');
  expect(prestamo).toMatchObject({ moneda: 'USD', importe_original_centavos: '500000', cotizacion_millonesimas: '1200000000' });
  const vista = await conEstado(verApertura(ana), 200);
  expect(vista).toMatchObject({ abierto: true, fecha_arranque: arranque, asiento_id: abierto.asiento_id });
  expect(vista.lineas.find(({ codigo }: { codigo: string }) => codigo === '2.4.01')).toMatchObject({
    cotizacion: { id: prestamo.cotizacion_id, fecha: visperas, tipo: 'BNA vendedor', fuente: 'manual', origen: 'manual' },
  });
  // R0.5: la tarjeta abre con el resumen más las 4 cuotas que faltan, y guarda el detalle.
  expect(vista.lineas.find(({ codigo }: { codigo: string }) => codigo === '2.2.01')).toMatchObject({
    haber_centavos: '16000000', detalle: { resumen_centavos: '6000000', cuotas: [{ cuota_centavos: '2500000', cuotas_que_faltan: 4 }] },
  });

  // R0.6: el stock queda en 1.3.01 a la fecha de arranque y es el inicial del primer costo de mercadería.
  const cuentasDelLibro = await plan(ana);
  const porCodigo = new Map(cuentasDelLibro.map((cuenta) => [cuenta.codigo, cuenta]));
  const mercaderia = porCodigo.get('1.3.01')!.id;
  expect(await conEstado(saldo(solicitud(ana.persona.token, `/libros/${ana.libro}/cuentas/${mercaderia}/saldo?fecha=${arranque}`),
    { params: Promise.resolve({ id: ana.libro, cuentaId: mercaderia }) }), 200)).toMatchObject({ saldo_centavos: '120000000' });

  // La fecha real quedó fijada y las cuentas de uso mixto, vinculadas a la cuenta donde viven.
  const sujeto = await conEstado(verSujeto(solicitud(ana.persona.token, `/sujetos/${ana.sujeto}`), contexto(ana.sujeto)), 200);
  expect(sujeto.libros[0].fecha_arranque).toBe(arranque);
  await conPostgres(async (bd) => {
    expect(await bd`select u.nombre, c.codigo from public.cuentas_uso_mixto u join public.cuentas c on c.id = u.cuenta_id
      where u.sujeto_id = ${ana.sujeto} order by c.codigo`).toEqual([
      { nombre: 'Banco Personal Ejemplo', codigo: '1.1.05' }, { nombre: 'Tarjeta Visa personal', codigo: '2.2.02' },
    ]);
  });
  // La invitación al profesional salió al abrir el libro, una sola vez.
  expect(await despacharCorreosDePrueba()).toEqual({ enviados: 1, fallidos: 0 });
  await conPostgres(async (bd) => {
    expect(await bd`select correo from public.invitaciones where sujeto_id = ${ana.sujeto} and enviada_en is not null`)
      .toEqual([{ correo: profesional }]);
  });
});

test('el libro se abre una sola vez y la fecha de arranque ya no cambia', async () => {
  expect(await conEstado(abrirLibro(ana), 409)).toEqual({ error: 'El libro ya está abierto.' });
  expect(await conEstado(fijarFecha(solicitud(ana.persona.token, `/libros/${ana.libro}/fecha-arranque`, 'PUT', {
    fecha_arranque: hoy,
  }), contexto(ana.libro)), 409)).toEqual({ error: 'El libro ya está abierto.' });
  // Protección en la base: libros_arranque_fijo, con su control negativo.
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.libros set fecha_arranque = ${hoy} where id = ${ana.libro}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'libros_arranque_fijo' });
  }, (tx) => tx`alter table public.libros disable trigger libros_arranque_fijo`);
});

test('las filas se validan: no se aceptan filas ajenas, repetidas, el stock a mano ni cuentas de patrimonio', async () => {
  const n = await negocioListo();
  await cotizacionManual(n, visperas);
  const casos: [object, string][] = [
    [{ saldos: [{ fila: 'banco:Banco Inventado', centavos: '1' }] }, 'saldos[0].fila: no es una fila de tu apertura.'],
    [{ saldos: [{ fila: 'caja', centavos: '1' }, { fila: 'caja', centavos: '2' }] }, 'saldos[1].fila: está repetida.'],
    [{ saldos: [{ fila: 'stock', centavos: '1' }] }, 'saldos[0].fila: no es una fila de tu apertura.'],
    [{ saldos: [{ fila: 'tarjeta:Visa Banco Norte', centavos: '1' }] }, 'saldos[0].fila: no es una fila de tu apertura.'],
    [{ otras: [{ cuenta_codigo: '3.1.01', centavos: '1' }] },
      'otras[0].cuenta_codigo: elegí una cuenta imputable de activo o pasivo que no esté entre las filas de la apertura.'],
    [{ otras: [{ cuenta_codigo: '1.1.01', centavos: '1' }] },
      'otras[0].cuenta_codigo: elegí una cuenta imputable de activo o pasivo que no esté entre las filas de la apertura.'],
  ];
  for (const [datos, error] of casos) {
    expect(await conEstado(abrirLibro(n, { fecha_arranque: arranque, ...datos }), 400)).toEqual({ error });
  }
  expect((await conEstado(abrirLibro(n, { fecha_arranque: arranque, saldos: [{ fila: 'caja', centavos: '-5' }] }), 400)).error)
    .toContain('saldos[0].centavos');
  expect((await conEstado(abrirLibro(n, { ...pedido, tarjetas: [{ ...tarjetas[0], cuotas: [{ cuota_centavos: '100', cuotas_que_faltan: 0 }] }] }), 400)).error)
    .toContain('cuotas_que_faltan');
  expect(await leerAsientos(n)).toEqual([]);
});

test('una sociedad abre con la cuenta de aportes y retiros de cada socio, fuera del patrimonio', async () => {
  const n = await negocioListo({ forma: 'srl', stock: { modo: 'despues' } });
  const vista = await conEstado(verApertura(n), 200);
  expect(vista.filas.filter(({ clave }: { clave: string }) => clave.startsWith('socio:'))).toEqual([
    expect.objectContaining({ clave: 'socio:1', codigo: '1.2.08.01', nombre: 'Cuenta particular – Persona Socia A', nueva: true }),
    expect.objectContaining({ clave: 'socio:2', codigo: '1.2.08.02', nombre: 'Cuenta particular – Persona Socia B', nueva: true }),
  ]);
  const abierto = await conEstado(abrirLibro(n, {
    fecha_arranque: arranque, saldos: [{ fila: 'caja', centavos: '5000000' }, { fila: 'socio:1', centavos: '100000' }],
  }), 201);
  expect(abierto.cuentas_nuevas).toEqual(expect.arrayContaining([
    { codigo: '1.2.08', nombre: 'Cuentas particulares de socios', tipo: 'activo', naturaleza: 'deudora', moneda: null, agrupadora: true },
    { codigo: '1.2.08.01', nombre: 'Cuenta particular – Persona Socia A', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS', agrupadora: false },
    { codigo: '1.2.08.02', nombre: 'Cuenta particular – Persona Socia B', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS', agrupadora: false },
  ]));
  const porCodigo = new Map((await plan(n)).map((cuenta) => [cuenta.codigo, cuenta]));
  expect(porCodigo.get('1.2.08')).toMatchObject({ imputable: false, moneda: null });
  await conPostgres(async (bd) => {
    expect(await bd`select x.nombre, c.codigo from public.cuentas_socios cs join public.socios x on x.id = cs.socio_id
      join public.cuentas c on c.id = cs.cuenta_id where cs.libro_id = ${n.libro} order by c.codigo`).toEqual([
      { nombre: 'Persona Socia A', codigo: '1.2.08.01' }, { nombre: 'Persona Socia B', codigo: '1.2.08.02' },
    ]);
  });
  // Protección en la base: la cuenta de un socio vive en el activo de un negocio de su sociedad.
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => sp`insert into public.cuentas_socios (libro_id, socio_id, cuenta_id)
      select ${ana.libro}, cs.socio_id, c.id from public.cuentas_socios cs, public.cuentas c
      where cs.libro_id = ${n.libro} and c.libro_id = ${ana.libro} and c.codigo = '1.1.01' limit 1`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'cuentas_socios_del_negocio' });
  }, (tx) => tx`alter table public.cuentas_socios disable trigger cuentas_socios_del_negocio`);
});

test('uso mixto · la cuenta vive en el libro de su negocio, en el activo o en el pasivo según su tipo', async () => {
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas_uso_mixto u set cuenta_id = c.id from public.cuentas c
      where u.sujeto_id = ${ana.sujeto} and u.tipo = 'banco' and c.libro_id = ${ana.libro} and c.codigo = '2.2.01'`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'cuentas_uso_mixto_en_su_negocio' });
  }, (tx) => tx`alter table public.cuentas_uso_mixto disable trigger cuentas_uso_mixto_en_su_negocio`);
});

test('nota 2 del CEO · el complemento de stock no se revierte, para que el stock no quede trabado', async () => {
  const n = await negocioListo({ stock: { modo: 'despues' } });
  await conEstado(abrirLibro(n, { fecha_arranque: arranque, saldos: [{ fila: 'caja', centavos: '100000' }] }), 201);
  const { asiento_complementario_id: complemento } = await conEstado(guardarStock(solicitud(n.persona.token,
    `/libros/${n.libro}/stock-inicial`, 'PUT', { modo: 'total', total_centavos: '50000000' }), contexto(n.libro)), 200);
  const intento = () => revertir(solicitud(n.persona.token, `/asientos/${complemento}/reversa`, 'POST', {}), contexto(complemento));
  expect(await conEstado(intento(), 409)).toEqual({
    error: 'El complemento de stock de la apertura no se revierte: el stock quedaría trabado. Corregilo con un asiento de ajuste.',
  });
  expect((await leerAsientos(n)).map(({ tipo }: { tipo: string }) => tipo)).toEqual(['apertura', 'complemento_apertura']);
  await falsoSinProteccion(async (tx) => {
    await comoDuena(tx, n);
    await expect(tx.savepoint((sp) => comandoSql(sp, 'revertir_asiento', { asiento_id: complemento })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'asientos_complemento_sin_reversa' });
  }, (tx) => tx`alter table public.asientos disable trigger asientos_complemento_sin_reversa`);
});

test('nota 1 del CEO · el stock cargado después se valúa con la condición a la fecha de arranque, no la de hoy', async () => {
  const n = await negocioListo({ stock: { modo: 'despues' } });
  await conEstado(abrirLibro(n, { fecha_arranque: arranque, saldos: [{ fila: 'caja', centavos: '100000' }] }), 201);
  // Al arrancar era monotributista; desde hoy, responsable inscripto.
  await conEstado(cambiarCondicion(solicitud(n.persona.token, `/sujetos/${n.sujeto}`, 'PATCH', {
    condicion: 'responsable_inscripto', desde: hoy,
  }), contexto(n.sujeto)), 200);
  const total = { modo: 'total', total_centavos: '50000000' };
  await falsoSinProteccion(async (tx) => {
    await comoDuena(tx, n);
    const [{ respuesta }] = await comandoSql(tx, 'guardar_stock_inicial', { libro_id: n.libro, ...total });
    expect(respuesta).toMatchObject({ criterio_valuacion: 'ultimo_costo_con_iva' });
  }, (tx) => cambiarFuncion(tx, 'finperz_privado.guardar_stock_inicial(uuid,jsonb,text)',
    'finperz_privado.criterio_de_valuacion(v_libro.sujeto_id, v_libro.fecha_arranque)',
    'finperz_privado.criterio_de_valuacion(v_libro.sujeto_id, finperz_privado.hoy_en_argentina())'), 'to match object');
  expect(await conEstado(guardarStock(solicitud(n.persona.token, `/libros/${n.libro}/stock-inicial`, 'PUT', total),
    contexto(n.libro)), 200)).toMatchObject({ criterio_valuacion: 'ultimo_costo_con_iva' });
});

test('nota 1 del CEO · si el stock se guardó con otro criterio que el de la fecha de arranque, pide volver a guardarlo', async () => {
  const n = await negocioListo();
  // Desde mañana es responsable inscripto: un arranque futuro valúa sin IVA, y el stock se guardó con IVA.
  const manana = sumarDias(hoy, 1);
  await conEstado(cambiarCondicion(solicitud(n.persona.token, `/sujetos/${n.sujeto}`, 'PATCH', {
    condicion: 'responsable_inscripto', desde: manana,
  }), contexto(n.sujeto)), 200);
  const datos = { fecha_arranque: manana, saldos: [{ fila: 'caja', centavos: '100000' }] };
  expect(await conEstado(abrirLibro(n, datos), 409)).toEqual({
    error: `A la fecha de arranque (${enArgentino(manana)}) el stock se valúa sin IVA. Fijá la fecha de arranque y volvé a guardar Tu stock.`,
  });
  await falsoSinProteccion(async (tx) => {
    await comoDuena(tx, n);
    await expect(tx.savepoint((sp) => comandoSql(sp, 'abrir_libro', { libro_id: n.libro, ...datos })))
      .rejects.toMatchObject({ code: 'FZ409' });
  }, (tx) => cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)',
    'if v_criterio is distinct from v_stock.criterio_valuacion then', 'if false then'));
  expect(await conEstado(fijarFecha(solicitud(n.persona.token, `/libros/${n.libro}/fecha-arranque`, 'PUT', {
    fecha_arranque: manana,
  }), contexto(n.libro)), 200)).toEqual({ libro_id: n.libro, fecha_arranque: manana, avisos: [] });
  expect(await conEstado(guardarStock(solicitud(n.persona.token, `/libros/${n.libro}/stock-inicial`, 'PUT', {
    modo: 'total', total_centavos: '120000000',
  }), contexto(n.libro)), 200)).toMatchObject({ criterio_valuacion: 'ultimo_costo_sin_iva' });
  await conEstado(abrirLibro(n, datos), 201);
});

test('controles negativos · R0.2 y la cotización del día anterior', async () => {
  const n = await negocioListo();
  await cotizacionManual(n, visperas);
  const separar = { ...pedido, resultados_anteriores: { capital_centavos: '100000000', resultados_centavos: '60000000' } };
  await falsoSinProteccion(async (tx) => {
    await comoDuena(tx, n);
    await expect(tx.savepoint((sp) => comandoSql(sp, 'abrir_libro', { libro_id: n.libro, ...separar })))
      .rejects.toThrow('La apertura no cuadra por $ 300.500,00.');
  }, (tx) => cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)', 'if v_falta <> 0 then', 'if false then'));

  // Solo hay cotización del mismo día del arranque: sin la regla del día anterior, la usaría.
  const otro = await negocioListo();
  await cotizacionManual(otro, arranque);
  await falsoSinProteccion(async (tx) => {
    await comoDuena(tx, otro);
    await expect(tx.savepoint((sp) => comandoSql(sp, 'abrir_libro', { libro_id: otro.libro, ...pedido })))
      .rejects.toThrow('Falta la cotización BNA vendedor');
  }, (tx) => cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)',
    "and tipo = 'BNA vendedor' and fecha = v_fecha - 1", "and tipo = 'BNA vendedor' and fecha <= v_fecha"),
  'promise resolved');
});

test('G5/G7/G8 · solo la dueña abre el libro; app y API responden igual y el MCP solo consulta', async () => {
  const n = await negocioListo();
  await cotizacionManual(n, visperas);
  const tercera = await iniciar('tercera');
  await conEstado(verApertura(n, tercera.token), 404);
  await conEstado(abrirLibro(n, pedido, randomUUID(), tercera.token), 404);

  // Una profesional con todos los permisos no abre el libro: es una decisión de la dueña.
  await falsoSinProteccion(async (tx) => {
    await tx`insert into public.usuarios (id) values (${tercera.id}) on conflict do nothing`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${n.sujeto}, ${tercera.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
    await comoUsuarioSQL(tx, tercera.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comandoSql(sp, 'abrir_libro', { libro_id: n.libro, ...pedido })))
      .rejects.toMatchObject({ code: '42501' });
  }, async (tx) => {
    for (const firma of ['finperz_privado.abrir_libro(uuid,jsonb,text)', 'finperz_privado.fijar_fecha_arranque(uuid,date)']) {
      await cambiarFuncion(tx, firma, 'if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;', '');
    }
    // Correr la condición fiscal y mandar las invitaciones también son de la dueña: se quitan para ver la del libro.
    await cambiarFuncion(tx, 'finperz_privado.fijar_fecha_arranque(uuid,date)',
      'perform finperz_privado.exigir_dueno_del_contribuyente(v_sujeto.contribuyente_id);', '');
    await cambiarFuncion(tx, 'finperz_privado.emitir_invitaciones(uuid)',
      'if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;', '');
  });

  const desdeApp = (operacion: string, datos: object, clave = randomUUID()) => app(
    solicitud(n.persona.token, `/app/operaciones/${operacion}`, 'POST', { libro_id: n.libro, ...datos }, clave),
    { params: Promise.resolve({ operacion }) },
  );
  expect(await conEstado(desdeApp('consultar_apertura', {}), 200)).toEqual(await conEstado(verApertura(n), 200));

  const habilitada = await conEstado(credencial(solicitud(n.persona.token, `/sujetos/${n.sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Ejemplo', segundo_factor: n.persona.segundoFactor(),
  }), contexto(n.sujeto)), 201);
  const llamada = async (name: string, datos: object, escritura = false) => {
    const respuesta = await mcp(new Request('http://127.0.0.1/api/mcp', {
      method: 'POST', headers: { authorization: `Bearer ${habilitada.token}`,
        'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {
        sujeto_id: n.sujeto, datos: { libro_id: n.libro, ...datos }, ...(escritura && { clave_idempotencia: randomUUID() }),
      } } }),
    }));
    return (await respuesta.json()).result?.structuredContent;
  };
  expect(await llamada('consultar_apertura', {})).toMatchObject({ abierto: false });
  expect(await llamada('abrir_libro', pedido, true)).toMatchObject({ estado: 403 });
  expect(await llamada('fijar_fecha_arranque', { fecha_arranque: arranque }, true)).toMatchObject({ estado: 403 });

  const clave = randomUUID();
  const porApp = await conEstado(desdeApp('abrir_libro', pedido, clave), 200);
  expect(await conEstado(abrirLibro(n, pedido, clave), 201)).toEqual(porApp);
  expect(await llamada('consultar_apertura', {})).toMatchObject({ abierto: true, asiento_id: porApp.asiento_id });
});
