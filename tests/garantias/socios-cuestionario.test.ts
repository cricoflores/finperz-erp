// #133 (a): el cuestionario separa a los socios de las personas que retiran.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { GET as mayor } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/mayor/route';
import { POST as asiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { POST as abrir } from '../../apps/web/app/api/v1/libros/[id]/apertura/route';
import { PUT as mapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PUT as estructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { conPostgres } from '../../packages/db/test/postgres';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

const personaA = { nombre: 'Persona A', cuit: '20-12345678-6', porcentaje: '60' };
const personaB = { nombre: 'Persona B', cuit: '20-11111111-2', porcentaje: '40' };
const unico = { ...personaA, porcentaje: '100' };
const datosFiscales = {
  cuit: '30-71234567-1', razon_social: 'Café Inventado SRL', condicion_iva: 'exento',
  regimen_iibb: 'contribuyente_local', cierre_ejercicio: '12-31',
};

beforeAll(prepararMotor);
afterAll(liberarMotor);

async function iniciar(nombre = 'Persona C', usoMixto = false) {
  const persona = await entrar(`socios-${randomUUID()}@ejemplo.test`, true);
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false,
    uso_mixto: usoMixto ? [{ nombre: 'Banco personal inventado', tipo: 'banco' }] : [],
  })), 200);
  return persona;
}

function responder(persona: Sesion, forma: string, datos: object = {}) {
  return negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Café Inventado', tipo_negocio: 'servicios', lleva_negocio: true, datos_fiscales: 'despues', forma, ...datos,
  }));
}

function plan(libro: string) {
  return conPostgres((bd) => bd<{
    id: string; codigo: string; nombre: string; rol: string | null; imputable: boolean;
    socio_id: string | null; beneficiario: string | null; naturaleza: string;
  }[]>`
    select c.id, c.codigo, c.nombre, c.rol, c.imputable, c.socio_id, b.nombre as beneficiario, c.naturaleza
    from public.cuentas c left join public.beneficiarios_retiros b on b.id = c.beneficiario_retiro_id
    where c.libro_id = ${libro} order by c.codigo`);
}

function verMayor(persona: Sesion, libro: string, cuentaId: string) {
  return conEstado(mayor(solicitud(persona.token, `/libros/${libro}/cuentas/${cuentaId}/mayor?mes=${hoyEnArgentina().slice(0, 7)}`),
    { params: Promise.resolve({ id: libro, cuentaId }) }), 200);
}

function registrar(persona: Sesion, libro: string, motivo: string, renglones: object[]) {
  return asiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', { tipo: 'manual', motivo, renglones }), contexto(libro));
}

async function prepararApertura(persona: Sesion, sujeto: string, libro: string) {
  await conEstado(estructura(solicitud(persona.token, `/sujetos/${sujeto}/estructura`, 'PUT', { estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } }), contexto(sujeto)), 200);
  return conEstado(mapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', {}), contexto(libro)), 200);
}

function abrirLibro(persona: Sesion, libro: string, fecha: string, saldos: object[]) {
  return conEstado(abrir(solicitud(persona.token, `/libros/${libro}/apertura`, 'POST', {
    fecha_arranque: fecha, confirma_condicion_desde_arranque: true, saldos, tarjetas: [], otras: [],
  }), contexto(libro)), 201);
}

test('9, 10 · Kiosco Inventado: Persona D tiene su propia cuenta y su retiro no mueve la del titular', async () => {
  const persona = await iniciar('Persona C', true);
  const {
    libro_id: libro, sujeto_id: sujeto, contribuyente_id: contribuyente,
  } = await conEstado(responder(persona, 'persona_humana', {
    nombre: 'Kiosco Inventado', personas_que_retiran: [{ nombre: 'Persona D' }],
  }), 200);
  expect(await conPostgres((bd) => bd`select id from public.socios where contribuyente_id = ${contribuyente}`)).toEqual([]);
  const cuentas = await plan(libro);
  expect(cuentas.filter((c) => c.codigo.startsWith('1.1.04.'))).toEqual([]);
  expect(cuentas.find((c) => c.codigo === '3.1.01')?.nombre).toBe('Capital');
  expect(cuentas.filter((c) => c.codigo === '3.1.02' || c.codigo.startsWith('3.1.02.'))).toMatchObject([
    { codigo: '3.1.02', imputable: false, beneficiario: null, rol: 'cuentas_particulares' },
    { codigo: '3.1.02.01', imputable: true, beneficiario: 'Persona C', rol: 'retiros_titular', naturaleza: 'acreedora' },
    { codigo: '3.1.02.50', imputable: true, beneficiario: 'Persona D', rol: null, naturaleza: 'acreedora' },
  ]);
  const titular = cuentas.find((c) => c.codigo === '3.1.02.01')!;
  const retiro = cuentas.find((c) => c.codigo === '3.1.02.50')!;
  const caja = cuentas.find((c) => c.rol === 'caja')!;
  await prepararApertura(persona, sujeto, libro);
  expect(await conPostgres((bd) => bd`
    select c.codigo from public.mapas_cobro_nodos n join public.cuentas c on c.id = n.cuenta_id
    where n.libro_id = ${libro} and c.codigo like '3.1.02%'`)).toEqual([{ codigo: '3.1.02.01' }]);
  await conEstado(registrar(persona, libro, 'Persona D retira $ 5.000,00', [
    { cuenta_id: retiro.id, debe: '5000,00' }, { cuenta_id: caja.id, haber: '5000,00' },
  ]), 201);
  expect(await verMayor(persona, libro, retiro.id)).toMatchObject({
    debe_mes_centavos: '500000', haber_mes_centavos: '0', saldo_final_centavos: '500000',
  });
  expect(await verMayor(persona, libro, titular.id)).toMatchObject({ saldo_final_centavos: '0', dias: [] });
});

test('11, 15, 16 · Café Inventado SRL: un capital y dos cuentas particulares con sus saldos y sin retiros del titular', async () => {
  const persona = await iniciar();
  const fecha = hoyEnArgentina();
  const { libro_id: libro, sujeto_id: sujeto } = await conEstado(responder(persona, 'srl', {
    nombre: 'Café Inventado SRL', socios: [personaA, personaB], datos_fiscales: 'ahora', fiscal: datosFiscales,
  }), 200);
  await prepararApertura(persona, sujeto, libro);
  await abrirLibro(persona, libro, fecha, [{ fila: 'caja', centavos: '10000000' }]);
  const cuentas = await plan(libro);
  expect(cuentas.filter((c) => c.codigo === '3.1.01' || c.codigo.startsWith('3.1.01.'))).toMatchObject([{ nombre: 'Capital' }]);
  expect(cuentas.filter((c) => c.codigo.startsWith('3.1.02'))).toEqual([]);
  expect(await conPostgres((bd) => bd`
    select c.codigo from public.mapas_cobro_nodos n join public.cuentas c on c.id = n.cuenta_id
    where n.libro_id = ${libro} and c.codigo like '3.1.02%'`)).toEqual([]);
  const particulares = cuentas.filter((c) => c.codigo.startsWith('1.1.04.'));
  expect(particulares).toMatchObject([
    { codigo: '1.1.04.50', socio_id: expect.any(String), naturaleza: 'deudora' },
    { codigo: '1.1.04.51', socio_id: expect.any(String), naturaleza: 'deudora' },
  ]);
  const caja = cuentas.find((c) => c.rol === 'caja')!;
  const capital = cuentas.find((c) => c.rol === 'capital')!;
  const proveedores = cuentas.find((c) => c.rol === 'proveedores')!;
  await conEstado(registrar(persona, libro, 'Gasto personal de Persona A pagado por la sociedad', [
    { cuenta_id: particulares[0].id, debe: '20000,00' }, { cuenta_id: caja.id, haber: '20000,00' },
  ]), 201);
  await conEstado(registrar(persona, libro, 'Persona B le pagó a un proveedor', [
    { cuenta_id: proveedores.id, debe: '15000,00' }, { cuenta_id: particulares[1].id, haber: '15000,00' },
  ]), 201);
  expect((await verMayor(persona, libro, capital.id)).saldo_final_centavos).toBe('-10000000');
  expect((await verMayor(persona, libro, particulares[0].id)).saldo_final_centavos).toBe('2000000');
  expect((await verMayor(persona, libro, particulares[1].id)).saldo_final_centavos).toBe('-1500000');
  expect(await conPostgres((bd) => bd`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where c.libro_id = ${libro} and c.codigo ~ '^(2[.]1[.]06[.]03|1[.]1[.]05)([.]|$)'`)).toEqual([]);

  await conPostgres(async (bd) => {
    await expect(bd`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '3.1.02', 'Cuenta ajena a la sociedad', 'patrimonio', 'acreedora', 'ARS'
      from public.cuentas where libro_id = ${libro} and codigo = '3.1'`)
      .rejects.toMatchObject({ code: 'FZ400', message: 'La cuenta 3.1.02 es solo para un negocio a tu nombre.' });
  });
});

test('7, 12, 14 · La base rechaza las cantidades inválidas y el cruce de nombres o CUIT entre listas', async () => {
  const persona = await iniciar();
  const rechazo = async (forma: string, datos: object, error: string) => {
    expect(await conEstado(responder(persona, forma, datos), 400)).toEqual({ error });
  };
  for (const [forma, nombre] of [['srl', 'SRL'], ['sa', 'SA'], ['sociedad_de_hecho', 'sociedad de hecho']]) {
    for (const socios of [[], [unico]]) {
      await rechazo(forma, { socios }, `socios: una ${nombre} necesita al menos 2 socios.`);
    }
  }
  await rechazo('sas', {}, 'socios: Toda SAS tiene al menos un socio; si sos el único, cargate vos.');
  await rechazo('sau', {}, 'socios: cargá al único accionista de la SAU.');
  await rechazo('sau', { socios: [personaA, personaB] }, 'socios: una SAU tiene un solo accionista. Cargá al único accionista.');
  await rechazo('persona_humana', { socios: [unico] }, 'socios: un negocio a tu nombre no tiene socios.');
  const ambasListas = 'La misma persona no puede estar en socios y en personas que retiran.';
  await rechazo('srl', { socios: [personaA, personaB], personas_que_retiran: [{ nombre: ' pERSoNa  a ' }] }, ambasListas);
  await rechazo('srl', {
    socios: [personaA, personaB], personas_que_retiran: [{ nombre: 'Persona D', cuit: '20123456786' }],
  }, ambasListas);
  await rechazo('persona_humana', {
    personas_que_retiran: [{ nombre: 'Persona D' }, { nombre: 'persona  D' }],
  }, 'personas_que_retiran: ya cargaste a esa persona.');
  await conEstado(responder(persona, 'sas', { socios: [unico] }), 200);
});

test('13 · Otra sin integrantes o con integrantes guarda la respuesta sin crear cuentas de socios', async () => {
  for (const socios of [[], [personaA, personaB]]) {
    const persona = await iniciar();
    const { libro_id: libro, sujeto_id: sujeto, contribuyente_id: contribuyente } = await conEstado(responder(persona, 'otra', {
      socios, datos_fiscales: 'ahora', fiscal: datosFiscales,
    }), 200);
    expect(await conPostgres((bd) => bd`select nombre from public.socios where contribuyente_id = ${contribuyente} order by orden`))
      .toEqual(socios.map(({ nombre }) => ({ nombre })));
    await prepararApertura(persona, sujeto, libro);
    await abrirLibro(persona, libro, hoyEnArgentina(), [{ fila: 'caja', centavos: '10000000' }]);
    expect((await plan(libro)).filter((c) => c.codigo.startsWith('1.1.04.'))).toEqual([]);
  }
});

test('16 · la migración cambia solo el nombre de fábrica y conserva cada asiento y renglón', async () => {
  const persona = await iniciar();
  const otro = await iniciar();
  const { libro_id: fabrica } = await conEstado(responder(persona, 'persona_humana'), 200);
  const { libro_id: personalizado } = await conEstado(responder(otro, 'persona_humana'), 200);
  const cuentas = await plan(fabrica);
  await conEstado(registrar(persona, fabrica, 'Registro anterior con importes inventados', [
    { cuenta_id: cuentas.find((c) => c.rol === 'caja')!.id, debe: '1000' },
    { cuenta_id: cuentas.find((c) => c.rol === 'capital')!.id, haber: '1000' },
  ]), 201);
  const migracion = readFileSync(new URL('../../supabase/migrations/20261214110000_socios_cuentas_particulares.sql',
    import.meta.url), 'utf8');
  const renombrarCapital = /update public\.cuentas set nombre = case when nombre = 'Capital del titular'[^;]+;/.exec(migracion)?.[0];
  expect(renombrarCapital).toBeDefined();
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set nombre_original = 'Capital del titular',
      nombre = case when libro_id = ${fabrica} then 'Capital del titular' else 'Aportes de Persona C' end
      where codigo = '3.1.01' and libro_id in (${fabrica}, ${personalizado})`;
    const antes = await tx`select a.*, r as renglon from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${fabrica} order by r.orden`;
    expect(antes).toHaveLength(2);
    await tx.unsafe(renombrarCapital!);
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    expect(await tx`select nombre from public.cuentas where codigo = '3.1.01' and libro_id = ${fabrica}`)
      .toEqual([{ nombre: 'Capital' }]);
    expect(await tx`select nombre from public.cuentas where codigo = '3.1.01' and libro_id = ${personalizado}`)
      .toEqual([{ nombre: 'Aportes de Persona C' }]);
    expect(await tx`select a.*, r as renglon from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${fabrica} order by r.orden`).toEqual(antes);
  });
});
