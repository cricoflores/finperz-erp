// #133 (a): el cuestionario separa a los socios de las personas que retiran.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { GET as consultarCuestionario } from '../../apps/web/app/api/v1/cuestionario/route';
import { GET as mayor } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/mayor/route';
import { POST as asiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { POST as abrir } from '../../apps/web/app/api/v1/libros/[id]/apertura/route';
import { PUT as mapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PUT as estructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { consultarMisFinanzas, ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';
import { cambiarFuncion } from './mcp-agentes';

const personaA = { nombre: 'Persona A', cuit: '20-12345678-6', porcentaje: '60' };
const personaB = { nombre: 'Persona B', cuit: '20-11111111-2', porcentaje: '40' };
const unico = { ...personaA, porcentaje: '100' };
const sociosSQL = [
  { nombre: personaA.nombre, cuit: '20123456786', porcentaje_centesimos: 6000 },
  { nombre: personaB.nombre, cuit: '20111111112', porcentaje_centesimos: 4000 },
];
const datosFiscales = {
  cuit: '30-71234567-1', razon_social: 'Café Inventado SRL', condicion_iva: 'exento',
  regimen_iibb: 'contribuyente_local', cierre_ejercicio: '12-31',
};

beforeAll(prepararMotor);
afterAll(liberarMotor);

async function iniciar(nombre = 'Persona C', usoMixto = false, llevaFinanzasPersonales = false) {
  const persona = await entrar(`socios-${randomUUID()}@ejemplo.test`, true);
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: llevaFinanzasPersonales,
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
});

function configurarNegocio(tx: TransaccionPrueba, forma: string, datos: object) {
  return tx<{ respuesta: { libro_id: string } }[]>`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'responder_negocio', ${JSON.stringify({
    nombre: 'Café Inventado', tipo_negocio: 'servicios', lleva_negocio: true, datos_fiscales: 'despues', forma, ...datos,
  })}::text::jsonb)`;
}

async function comprobarControl(
  comprobar: (tx: TransaccionPrueba) => Promise<void>,
  [firma, anterior, nuevo]: readonly [string, string, string],
  errorDeLaPrueba: string,
) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, `finperz_privado.${firma}`, anterior, nuevo);
    await expect(comprobar(tx)).rejects.toThrow(errorDeLaPrueba);
  });
}

test('133 + 92 · los retiros por persona reducen la ganancia y el titular cobra por su propia subcuenta', async () => {
  const persona = await iniciar('Persona C', false, true);
  const actor = await UsuarioAutenticado.desdeToken(persona.token, 'app');
  const fecha = hoyEnArgentina();
  const { libro_id: libro, sujeto_id: sujeto } = await conEstado(responder(persona, 'persona_humana', {
    nombre: 'Kiosco Inventado', personas_que_retiran: [{ nombre: 'Persona D' }, { nombre: 'Persona E' }],
  }), 200);
  const cuentas = await plan(libro);
  const caja = cuentas.find(({ rol }) => rol === 'caja')!;
  const ventas = cuentas.find(({ rol }) => rol === 'ventas_salon')!;
  const titular = cuentas.find(({ rol }) => rol === 'retiros_titular')!;
  const personaD = cuentas.find(({ beneficiario }) => beneficiario === 'Persona D')!;
  const personaE = cuentas.find(({ beneficiario }) => beneficiario === 'Persona E')!;
  expect([titular.codigo, personaD.codigo, personaE.codigo]).toEqual(['3.1.02.01', '3.1.02.50', '3.1.02.51']);

  await prepararApertura(persona, sujeto, libro);
  await abrirLibro(persona, libro, fecha, [{ fila: 'caja', centavos: '10000000' }]);
  const personal = await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {}) as { libro_id: string };
  const estadoPersonal = () => consultarMisFinanzas(actor, fecha.slice(0, 7));
  const negocioVinculado = async () => (await estadoPersonal()).negocios_vinculados.find((n) => n.libro_id === libro);
  const efectivo = (await estadoPersonal()).cuentas.find(({ grupo }) => grupo === 'efectivo')!;
  await ejecutarComando(actor, 'registrar_saldos_iniciales_personales', randomUUID(), {
    libro_id: personal.libro_id, saldos: [{ cuenta_id: efectivo.id, monto_centavos: '100000' }],
  });
  expect((await estadoPersonal()).saldos_iniciales_cargados).toBe(true);
  expect((await plan(personal.libro_id)).find(({ codigo }) => codigo === '3.1.01')).toMatchObject({
    nombre: 'Patrimonio inicial', rol: 'patrimonio_inicial',
  });

  const asentar = (motivo: string, debe: string, haber: string, monto: string) => conEstado(registrar(persona, libro, motivo, [
    { cuenta_id: debe, debe: monto }, { cuenta_id: haber, haber: monto },
  ]), 201);
  const reversa = (id: string) => ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
    asiento_id: id, fecha, motivo: 'Reversa inventada',
  });
  const ganancia = async (centavos: string) => expect(await negocioVinculado()).toMatchObject({
    ganancia_disponible_centavos: centavos, inversion_disponible_centavos: '10000000',
  });

  await asentar('Ventas inventadas', caja.id, ventas.id, '30000,00');
  await ganancia('3000000');
  const retiroD = await asentar('Retiro de Persona D', personaD.id, caja.id, '20000,00');
  await ganancia('1000000');
  await comprobarControl(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [disponible] = await tx`select ganancia_disponible::text, inversion_negocio_disponible::text
      from public.disponibles_negocio_personal(${libro}::uuid)`;
    expect(disponible, 'el retiro de Persona D reduce la ganancia del negocio').toEqual({
      ganancia_disponible: '1000000', inversion_negocio_disponible: '10000000',
    });
  }, ['disponibles_negocio_para_retiro(uuid,uuid,uuid)', 'v_retiros_externos_titular + v_retiros_terceros', 'v_retiros_externos_titular'],
  'el retiro de Persona D reduce la ganancia del negocio');

  await reversa(retiroD.id);
  await ganancia('3000000');
  const creditoD = await asentar('Devolución de Persona D', caja.id, personaD.id, '10000,00');
  const retiroManual = await asentar('Retiro manual de Persona C', titular.id, caja.id, '5000,00');
  await ganancia('2500000');
  const retiroE = await asentar('Retiro de Persona E', personaE.id, caja.id, '20000,00');
  await ganancia('500000'); // El saldo acreedor de D tampoco compensa lo que retiró E.
  await reversa(retiroE.id);
  await reversa(retiroManual.id);
  await reversa(creditoD.id);
  const retiroGrande = await asentar('Retiro mayor a la ganancia', personaD.id, caja.id, '50000,00');
  await ganancia('0');
  await reversa(retiroGrande.id);
  await asentar('Segundo retiro de Persona D', personaD.id, caja.id, '20000,00');

  const operacion = await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
    tipo: 'retiro', negocio_libro_id: libro, cuenta_negocio_id: caja.id, cuenta_personal_id: efectivo.id,
    fecha, monto_centavos: '3000000',
  }) as { asiento_negocio_id: string; asiento_personal_id: string; monto_ganancia_centavos: string; monto_devolucion_centavos: string };
  expect(operacion).toMatchObject({ monto_ganancia_centavos: '1000000', monto_devolucion_centavos: '2000000' });
  await conPostgres(async (bd) => {
    const renglones = await bd`select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${operacion.asiento_negocio_id} order by orden`;
    expect(renglones).toHaveLength(2);
    expect(renglones).toEqual(expect.arrayContaining([
      { cuenta_id: titular.id, debe: '3000000', haber: '0' }, { cuenta_id: caja.id, debe: '0', haber: '3000000' },
    ]));
    const personales = await bd`select c.codigo, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${operacion.asiento_personal_id} and r.haber > 0 order by c.codigo`;
    expect(personales).toEqual([{ codigo: '1.2.06.50', haber: '2000000' }, { codigo: '4.1.05', haber: '1000000' }]);
  });
  expect(await negocioVinculado()).toMatchObject({
    ganancia_disponible_centavos: '0', inversion_disponible_centavos: '8000000', inversion_personal_centavos: '8000000',
  });
}, 30_000);

test('15 · el negocio adicional sin CUIT pierde las cuentas provisorias al configurarse como SRL', async () => {
  const persona = await iniciar();
  const { sujeto_id: principal, libro_id: libroPrincipal } = await conEstado(responder(persona, 'persona_humana'), 200);
  await conEstado(estructura(solicitud(persona.token, `/sujetos/${principal}/estructura`, 'PUT', {
    estructura: { locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: true },
    empresas: { primera: 0, negocios: [{ nombre: 'Kiosco Inventado' }, { nombre: 'Café Inventado SRL', cuit: null }] },
  }), contexto(principal)), 200);
  const { otros_negocios: [adicional] } = await conEstado(consultarCuestionario(solicitud(persona.token, '/cuestionario')), 200);
  const { sujeto_id: sujeto, libro_id: libro } = adicional;

  const retiros = (tx: TransaccionPrueba, libroId: string) => tx`
    select codigo, activa, imputable, rol from public.cuentas
    where libro_id = ${libroId} and (codigo = '3.1.02' or starts_with(codigo, '3.1.02.')) order by codigo`;
  const titular = (tx: TransaccionPrueba, sujetoId: string) => tx`
    select id from public.beneficiarios_retiros where sujeto_id = ${sujetoId} and orden = 0`;
  const comprobar = async (tx: TransaccionPrueba) => {
    const provisorias = await retiros(tx, libro);
    expect(provisorias).toEqual([
      { codigo: '3.1.02', activa: true, imputable: false, rol: 'cuentas_particulares' },
      { codigo: '3.1.02.01', activa: true, imputable: true, rol: 'retiros_titular' },
    ]);
    expect(await titular(tx, sujeto)).toHaveLength(1);
    const titularPrincipal = await titular(tx, principal);
    expect(titularPrincipal).toHaveLength(1);
    await expect(tx.savepoint((sp) => sp`update public.cuentas set activa = false, rol = null, beneficiario_retiro_id = null
      where libro_id = ${libroPrincipal} and codigo = '3.1.02.01'`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_base_inmutables' });

    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await configurarNegocio(tx, 'srl', { sujeto_id: sujeto, socios: sociosSQL });
    await tx`reset role`;

    expect(await tx`select s.tipo, c.tipo as tipo_fiscal, c.forma from public.sujetos s
      join public.contribuyentes c on c.id = s.contribuyente_id where s.id = ${sujeto}`)
      .toEqual([{ tipo: 'persona_juridica', tipo_fiscal: 'persona_juridica', forma: 'srl' }]);
    expect(await retiros(tx, libro), 'la SRL se quedó con cuentas provisorias habilitadas')
      .toEqual(provisorias.map((cuenta) => ({ ...cuenta, activa: false, rol: null })));
    expect(await titular(tx, sujeto), 'la SRL se quedó con el titular provisorio').toEqual([]);
    await expect(tx.savepoint((sp) => sp`update public.cuentas set activa = true where libro_id = ${libro} and codigo = '3.1.02.01'`))
      .rejects.toMatchObject({ code: 'FZ400' });
    expect(await retiros(tx, libroPrincipal)).toEqual(provisorias);
    expect(await titular(tx, principal)).toEqual(titularPrincipal);

    const cuentas = await tx<{ id: string; codigo: string; rol: string | null }[]>`select id, codigo, rol from public.cuentas
      where libro_id = ${libro} and (rol = 'caja' or codigo in ('3.1.02', '3.1.02.01'))`;
    const caja = cuentas.find(({ rol }) => rol === 'caja')!;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    for (const cuenta of cuentas.filter(({ id }) => id !== caja.id)) {
      const datos = JSON.stringify({ libro_id: libro, tipo: 'manual', motivo: 'Retiro inventado', fecha: hoyEnArgentina(), renglones: [
        { cuenta_id: cuenta.id, debe: '1000' }, { cuenta_id: caja.id, haber: '1000' },
      ] });
      await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
        ${randomUUID()}::uuid, 'registrar_asiento', ${datos}::text::jsonb)`)).rejects.toMatchObject({
        code: 'FZ400', message: cuenta.codigo === '3.1.02' ? 'Renglón 1: la cuenta no es imputable en este libro.'
          : 'Renglón 1: la cuenta 3.1.02.01 está desactivada.',
      });
    }
    expect(await tx`select id from public.asientos where libro_id = ${libro}`).toEqual([]);
  };
  const archivarCuentas = `    update public.cuentas c set activa = false, rol = null, beneficiario_retiro_id = null
    from finperz_privado.plan_base rubro
    where c.libro_id = v_libro and rubro.plan = 'negocio' and rubro.rol = 'cuentas_particulares'
      and (c.codigo = rubro.codigo or starts_with(c.codigo, rubro.codigo || '.'))
      and (c.activa or c.rol is not null or c.beneficiario_retiro_id is not null);`;
  const borrarTitular = '    delete from public.beneficiarios_retiros where sujeto_id = v_sujeto and orden = 0;';
  await comprobarControl(comprobar, ['responder_negocio(jsonb)', `${archivarCuentas}\n${borrarTitular}`, '    null;'],
    'la SRL se quedó con cuentas provisorias habilitadas');
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.responder_negocio(jsonb)', borrarTitular, '    null;');
    await expect(comprobar(tx)).rejects.toThrow('la SRL se quedó con el titular provisorio');
  });
});

test.each([
  {
    nombre: 'socios en un negocio a nombre propio', forma: 'persona_humana', datos: { socios: [{ ...sociosSQL[0], porcentaje_centesimos: 10000 }] },
    mensaje: 'socios: un negocio a tu nombre no tiene socios.',
    cambio: ['error_cantidad_socios(text,integer)', "p_forma = 'persona_humana' and p_cantidad > 0", 'false'],
  }, {
    nombre: 'SAS sin socios', forma: 'sas', datos: {},
    mensaje: 'socios: Toda SAS tiene al menos un socio; si sos el único, cargate vos.',
    cambio: ['minimo_de_socios(text)', "when p_forma in ('sas', 'sau') then 1", "when p_forma = 'sau' then 1"],
  }, {
    nombre: 'SAU con dos socios', forma: 'sau', datos: { socios: sociosSQL },
    mensaje: 'socios: una SAU tiene un solo accionista. Cargá al único accionista.',
    cambio: ['error_cantidad_socios(text,integer)', "p_forma = 'sau' and p_cantidad > 1", 'false'],
  }, {
    nombre: 'cruce de listas por nombre normalizado', forma: 'srl',
    datos: { socios: sociosSQL, personas_que_retiran: [{ nombre: ' peRSoNa  A ' }] },
    mensaje: 'La misma persona no puede estar en socios y en personas que retiran.',
    cambio: ['responder_negocio(jsonb)',
      "finperz_privado.nombre_para_retiros(socio->>'nombre') = finperz_privado.nombre_para_retiros(persona->>'nombre')",
      "socio->>'nombre' = persona->>'nombre'"],
  }, {
    nombre: 'cruce de listas por CUIT', forma: 'srl',
    datos: { socios: sociosSQL, personas_que_retiran: [{ nombre: 'Persona D', cuit: '20-12345678-6' }] },
    mensaje: 'La misma persona no puede estar en socios y en personas que retiran.',
    cambio: ['responder_negocio(jsonb)', "      or replace(socio->>'cuit', '-', '') = replace(persona->>'cuit', '-', '')", ''],
  },
] as const)('control negativo · $nombre', async ({ forma, datos, mensaje, cambio }) => {
  const persona = await iniciar();
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => configurarNegocio(sp, forma, datos)), 'rechazo del cuestionario')
      .rejects.toMatchObject({ code: 'FZ400', message: mensaje });
  };
  const falla = cambio[0] === 'responder_negocio(jsonb)' ? 'rechazo del cuestionario' : 'promise resolved';
  await comprobarControl(comprobar, cambio, falla);
});

test('control negativo · una SRL no admite un rubro de retiros de titular', async () => {
  const persona = await iniciar();
  const { libro_id: libro } = await conEstado(responder(persona, 'srl', { socios: [personaA, personaB] }), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}, id, '3.1.02', 'Cuenta ajena a la sociedad', 'patrimonio', 'acreedora', 'ARS'
      from public.cuentas where libro_id = ${libro} and codigo = '3.1'`)).rejects
      .toMatchObject({ code: 'FZ400', message: 'La cuenta 3.1.02 es solo para un negocio a tu nombre.' });
  };
  await comprobarControl(comprobar, ['verificar_cuenta_particular()',
    'if not finperz_privado.libro_con_retiros_particulares(new.libro_id) then', 'if false then'], 'promise resolved');
});

test('control negativo · la apertura de una sociedad Otra omite las cuentas de sus integrantes', async () => {
  const persona = await iniciar();
  const { libro_id: libro, sujeto_id: sujeto } = await conEstado(responder(persona, 'otra', { socios: [personaA, personaB] }), 200);
  await prepararApertura(persona, sujeto, libro);
  const comprobar = async (tx: TransaccionPrueba) => {
    const [{ filas }] = await tx<{ filas: { clave: string }[] }[]>`select finperz_privado.filas_de_apertura(${libro}::uuid) as filas`;
    expect(filas.filter(({ clave }) => clave.startsWith('socio:')), 'la apertura de Otra no ofrece cuentas de socios').toEqual([]);
  };
  await comprobarControl(comprobar, ['filas_de_apertura(uuid)',
    "      and c.forma is distinct from 'otra' order by x.orden", '      order by x.orden'], 'la apertura de Otra no ofrece cuentas de socios');
});

test.each([
  {
    nombre: 'un negocio a nombre propio no abre cuentas por socio',
    filtro: "starts_with(codigo, '1.1.04.')", esperado: [],
    cambio: ['cargar_plan_gastronomia(uuid)', '  if v_aplican_retiros then\n    perform', `  if v_aplican_retiros then
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select p_libro, id, '1.1.04.50', 'Cuenta de socio inventada', 'activo', 'deudora', 'ARS'
      from public.cuentas where libro_id = p_libro and codigo = '1.1.04';
    perform`],
  }, {
    nombre: 'cada persona que retira tiene su propia subcuenta',
    filtro: "starts_with(codigo, '3.1.02.')", esperado: [{ codigo: '3.1.02.01' }, { codigo: '3.1.02.50' }],
    cambio: ['crear_cuentas_particulares(uuid)', 'from public.beneficiarios_retiros b where b.sujeto_id = v_sujeto',
      'from public.beneficiarios_retiros b where b.sujeto_id = v_sujeto and b.orden = 0'],
  }, {
    nombre: 'el plan nuevo usa el nombre Capital',
    filtro: "codigo = '3.1.01' and nombre = 'Capital'", esperado: [{ codigo: '3.1.01' }],
    cambio: ['cargar_plan_gastronomia(uuid)', '      v_cuenta.nombre,',
      "      case when v_cuenta.codigo = '3.1.01' then 'Capital del titular' else v_cuenta.nombre end,"],
  },
] as const)('control negativo · $nombre', async ({ nombre, filtro, esperado, cambio }) => {
  const persona = await iniciar();
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ respuesta }] = await configurarNegocio(tx, 'persona_humana', { personas_que_retiran: [{ nombre: 'Persona D' }] });
    await tx`reset role`;
    expect(await tx`select codigo from public.cuentas where libro_id = ${respuesta.libro_id} and ${tx.unsafe(filtro)} order by codigo`, nombre)
      .toEqual(esperado);
  };
  await comprobarControl(comprobar, cambio, nombre);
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
  const actorPersonal = await UsuarioAutenticado.desdeToken(otro.token, 'app');
  const { libro_id: personal } = await ejecutarComando(actorPersonal, 'inicializar_mis_finanzas', randomUUID(), {}) as { libro_id: string };
  const cuentas = await plan(fabrica);
  await conEstado(registrar(persona, fabrica, 'Registro anterior con importes inventados', [
    { cuenta_id: cuentas.find((c) => c.rol === 'caja')!.id, debe: '1000' },
    { cuenta_id: cuentas.find((c) => c.rol === 'capital')!.id, haber: '1000' },
  ]), 201);
  const migracion = readFileSync(new URL('../../supabase/migrations/20261214110000_socios_cuentas_particulares.sql',
    import.meta.url), 'utf8');
  const renombrarCapital = /update public\.cuentas set nombre = case when nombre = 'Capital del titular'[^;]+;/.exec(migracion)?.[0];
  expect(renombrarCapital).toBeDefined();
  const comprobar = async (tx: TransaccionPrueba, sentencia: string) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set nombre_original = 'Capital del titular',
      nombre = case when libro_id = ${fabrica} then 'Capital del titular' else 'Aportes de Persona C' end
      where codigo = '3.1.01' and libro_id in (${fabrica}, ${personalizado})`;
    const antes = await tx`select a.*, r as renglon from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${fabrica} order by r.orden`;
    expect(antes).toHaveLength(2);
    await tx.unsafe(sentencia);
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    expect(await tx`select nombre from public.cuentas where codigo = '3.1.01' and libro_id = ${fabrica}`)
      .toEqual([{ nombre: 'Capital' }]);
    expect(await tx`select nombre from public.cuentas where codigo = '3.1.01' and libro_id = ${personalizado}`, 'preservar el nombre personalizado')
      .toEqual([{ nombre: 'Aportes de Persona C' }]);
    expect(await tx`select nombre, nombre_original, rol from public.cuentas where codigo = '3.1.01' and libro_id = ${personal}`,
      'preservar el patrimonio del libro personal').toEqual([{
      nombre: 'Patrimonio inicial', nombre_original: 'Patrimonio inicial', rol: 'patrimonio_inicial',
    }]);
    expect(await tx`select plan, nombre from finperz_privado.plan_base
      where codigo = '3.1.01' order by plan`).toEqual([
      { plan: 'negocio', nombre: 'Capital' }, { plan: 'personal', nombre: 'Patrimonio inicial' },
    ]);
    expect(await tx`select a.*, r as renglon from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${fabrica} order by r.orden`).toEqual(antes);
  };
  await enTransaccionDePrueba((tx) => comprobar(tx, renombrarCapital!));
  await enTransaccionDePrueba(async (tx) => {
    const sinGuarda = renombrarCapital!.replace('case when nombre =', 'case when true or nombre =');
    await expect(comprobar(tx, sinGuarda)).rejects.toThrow('preservar el nombre personalizado');
  });
  await enTransaccionDePrueba(async (tx) => {
    const sinPlan = renombrarCapital!.replace(" and l.plan = 'negocio'", '');
    await expect(comprobar(tx, sinPlan)).rejects.toThrow('preservar el patrimonio del libro personal');
  });
});
