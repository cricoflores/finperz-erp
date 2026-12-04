// R0-A: cuestionario de entrada (pasos 1 a 3) y datos del sujeto, con datos inventados.
// Criterios del issue #57, sección A, con las decisiones del CEO del issue #58.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as aprobar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as responderFinanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as responderNegocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { GET as consultar } from '../../apps/web/app/api/v1/cuestionario/route';
import { POST as responderVos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { GET as invitaciones, POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { POST as emitir } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/emision/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  api, comoUsuarioSQL, conEstado, contexto, despacharCorreosDePrueba, enTransaccionDePrueba, entrar, liberarMotor,
  prepararMotor, solicitud, urlDelDespachador, type Sesion,
} from './entorno';

const correo = (rol: string) => `${rol}-${randomUUID()}@example.com`;
const buzon = new URL(process.env.FINPERZ_TEST_MAIL_URL ?? 'http://127.0.0.1:54324').origin;
// CUIT y CUIL inventados con dígito verificador válido.
const cuitPersona = '20123456786';
const cuitOtraPersona = '20111111112';
const cuitSociedad = '30712345671';

let ana: Sesion;
let contadorRegistrado: Sesion;
let correoContadorRegistrado: string;
let socia: Sesion;
let anaSujeto: string;
let anaLibro: string;
let sociedadId: string;

function vos(sesion: Sesion, datos: object) {
  return responderVos(solicitud(sesion.token, '/cuestionario/vos', 'POST', datos));
}
function finanzas(sesion: Sesion, datos: object) {
  return responderFinanzas(solicitud(sesion.token, '/cuestionario/finanzas', 'POST', datos));
}
function negocio(sesion: Sesion, datos: object) {
  return responderNegocio(solicitud(sesion.token, '/cuestionario/negocio', 'POST', datos));
}
function cuestionario(sesion: Sesion) {
  return conEstado(consultar(solicitud(sesion.token, '/cuestionario')), 200);
}

const fiscalMonotributo = {
  cuit: '20-12345678-6', razon_social: 'Ana Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};

async function nuevaPersona(rol: string) {
  const sesion = await entrar(correo(rol), true);
  await conEstado(vos(sesion, { nombre: 'Persona de prueba', profesionales: [] }), 200);
  await conEstado(finanzas(sesion, { lleva_finanzas_personales: false }), 200);
  return sesion;
}

async function correosRecibidos(destinatario: string) {
  const respuesta = await fetch(new URL(`/api/v1/search?query=${encodeURIComponent(`to:${destinatario}`)}`, buzon));
  return ((await respuesta.json()) as { messages_count: number }).messages_count;
}

beforeAll(async () => {
  await prepararMotor();
  correoContadorRegistrado = correo('contador');
  contadorRegistrado = await entrar(correoContadorRegistrado, true);
  ana = await entrar(correo('ana'), true);
  socia = await nuevaPersona('socia');
}, 60_000);

afterAll(liberarMotor);

test('1 · "Quién sos": la respuesta es la misma exista o no el email del contador', async () => {
  const otra = await entrar(correo('otra'), true);
  const conUsuario = await conEstado(vos(ana, {
    nombre: 'Ana', profesionales: [{ correo: correoContadorRegistrado, aprobar_cierre: true }],
  }), 200);
  const sinUsuario = await conEstado(vos(otra, { nombre: 'Ana', profesionales: [{ correo: correo('sin-usuario'), aprobar_cierre: true }] }), 200);
  expect(conUsuario).toEqual(sinUsuario);
  expect(conUsuario).toEqual({
    paso: 'vos', profesionales: 1,
    aviso: 'Cuando abras el libro le mandamos la invitación a cada profesional. La acepta desde su cuenta de finperz o creando su perfil de profesional.',
  });
  expect(await conEstado(vos(ana, { nombre: 'Ana', profesionales: [{ correo: 'sin arroba' }] }), 400))
    .toEqual({ error: 'profesionales[0].correo: debe ser un correo electrónico válido.' });
  // Antes de crear el negocio no existe ninguna invitación ni correo en la cola.
  expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });
});

test('2 · "No" a las finanzas personales y "Sí" al uso mixto: queda la Tarjeta Visa personal y nada más personal', async () => {
  expect(await conEstado(finanzas(ana, {
    lleva_finanzas_personales: false, cuentas_personales: [{ tipo: 'banco', nombre: 'Banco Norte' }],
  }), 400)).toEqual({ error: 'cuentas_personales: si no llevás tus finanzas personales, no cargues cuentas personales.' });
  expect(await conEstado(finanzas(ana, {
    lleva_finanzas_personales: false, uso_mixto: [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }],
  }), 200)).toEqual({ paso: 'finanzas', cuentas_personales: 0, uso_mixto: 1 });
});

test('3 · A mi nombre, monotributo D y venta de bienes: plan gastronomía con 3.1.01 y 3.1.02 y semáforo prendido; con prefijo 30 se rechaza', async () => {
  const base = {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    personas_que_retiran: [{ nombre: 'Persona B' }], datos_fiscales: 'ahora',
  };
  expect(await conEstado(negocio(ana, { ...base, fiscal: { ...fiscalMonotributo, cuit: cuitSociedad } }), 400)).toEqual({
    error: 'fiscal.cuit: el CUIT de un negocio a tu nombre empieza con 20, 23, 24 o 27. El 30 es de sociedades.',
  });
  const creado = await conEstado(negocio(ana, { ...base, fiscal: fiscalMonotributo }), 200);
  expect(creado).toMatchObject({
    paso: 'negocio', lleva_negocio: true, semaforo_monotributo: true,
    avisos: ['Si comparten el resultado del negocio, consultá con tu contador la figura.'],
    pendientes: [{ codigo: 'invitaciones', texto: 'La invitación a tu profesional sale cuando abras el libro' }],
  });
  anaSujeto = creado.sujeto_id;
  anaLibro = creado.libro_id;

  const plan: { codigo: string }[] = await conEstado(listarCuentas(solicitud(ana.token, `/libros/${anaLibro}/cuentas`), contexto(anaLibro)), 200);
  expect(plan.map(({ codigo }) => codigo)).toEqual(expect.arrayContaining(['3.1.01', '3.1.02']));

  const vista = await cuestionario(ana);
  expect(vista.sujeto).toMatchObject({
    id: anaSujeto, forma: 'persona_humana', titular: 'Ana', cuit: cuitPersona, semaforo_monotributo: true,
    condicion: 'monotributo', categoria: 'D', actividad: 'venta_de_bienes', cierre_ejercicio: '12-31',
    socios: [], uso_mixto: [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }],
    personas_que_retiran: [{ nombre: 'Persona B' }], invitaciones_pendientes: 1,
  });
  // 6 · Persona B no es socia: queda como alguien que retira, con el aviso de la figura.
  expect(vista.avisos).toEqual(['Si comparten el resultado del negocio, consultá con tu contador la figura.']);
  // 2 · Con "No" a lo personal no se crea el libro Personal.
  const detalle = await conEstado(verSujeto(solicitud(ana.token, `/sujetos/${anaSujeto}`), contexto(anaSujeto)), 200);
  expect(detalle.libros.map(({ nombre }: { nombre: string }) => nombre)).toEqual(['Negocio']);
  // El cuestionario queda cerrado: los cambios se hacen desde la configuración.
  expect(await conEstado(vos(ana, { nombre: 'Ana', profesionales: [] }), 409)).toEqual({
    error: 'Tu negocio ya está creado con este cuestionario. Los cambios se hacen desde su configuración.',
  });
});

test('1 · La invitación queda pendiente: sin acceso hasta emitirla; al emitirla sale por la cola y aprobar el cierre pide segundo factor', async () => {
  // Pendiente: el profesional no la ve, no la puede aceptar y no le llegó ningún correo.
  expect(await conEstado(invitaciones(solicitud(contadorRegistrado.token, '/invitaciones')), 200)).toEqual([]);
  const [{ id: invitacionId }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.invitaciones where sujeto_id = ${anaSujeto}`);
  await conEstado(aceptar(solicitud(contadorRegistrado.token, '/invitaciones', 'POST', { invitacion_id: invitacionId })), 403);
  await conEstado(verSujeto(solicitud(contadorRegistrado.token, `/sujetos/${anaSujeto}`), contexto(anaSujeto)), 404);
  const antes = await correosRecibidos(correoContadorRegistrado);

  // La ficha E la emite al abrir el libro. Solo la dueña puede emitirla.
  await conEstado(emitir(solicitud(contadorRegistrado.token, `/sujetos/${anaSujeto}/invitaciones/emision`, 'POST'), contexto(anaSujeto)), 403);
  expect(await conEstado(emitir(solicitud(ana.token, `/sujetos/${anaSujeto}/invitaciones/emision`, 'POST'), contexto(anaSujeto)), 200))
    .toEqual({ sujeto_id: anaSujeto, emitidas: 1 });
  expect(await correosRecibidos(correoContadorRegistrado)).toBe(antes);
  expect(await despacharCorreosDePrueba()).toEqual({ enviados: 1, fallidos: 0 });
  expect(await correosRecibidos(correoContadorRegistrado)).toBe(antes + 1);
  expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });

  expect(await conEstado(invitaciones(solicitud(contadorRegistrado.token, '/invitaciones')), 200)).toEqual([{ id: invitacionId, sujeto_id: anaSujeto }]);
  await conEstado(aceptar(solicitud(contadorRegistrado.token, '/invitaciones', 'POST', { invitacion_id: invitacionId })), 201);
  await conPostgres(async (bd) => {
    expect(await bd`select rol, especialidad, permisos from public.membresias
      where sujeto_id = ${anaSujeto} and usuario_id = ${contadorRegistrado.id}`)
      .toEqual([{ rol: 'profesional', especialidad: 'contador', permisos: ['ver', 'aprobar_cierre'] }]);
  });

  // Con "Aprobar el cierre", el profesional aprueba solo con el código de su autenticador.
  const { id: periodo } = await conEstado(preparar(solicitud(ana.token, `/libros/${anaLibro}/periodos`, 'POST', {
    mes: (await cuestionario(ana)).sujeto.fecha_arranque.slice(0, 7), resultado_control: 'ok',
  }), contexto(anaLibro)), 201);
  expect(await conEstado(aprobar(solicitud(contadorRegistrado.token, `/cierres/${periodo}`, 'POST', {}), contexto(periodo)), 403))
    .toEqual({ error: 'Confirmá la aprobación con el código de tu autenticador.' });
  await conEstado(aprobar(solicitud(contadorRegistrado.token, `/cierres/${periodo}`, 'POST', {
    segundo_factor: contadorRegistrado.segundoFactor(),
  }), contexto(periodo)), 200);
}, 30_000);

test('4 · Sociedad: SRL 60/40 guarda los socios; 60/30 dice cuánto falta; SA con un socio no; sin monotributo ni uso mixto', async () => {
  const socios = (porcentajes: string[]) => porcentajes.map((porcentaje, indice) => ({
    nombre: `Socio ${indice + 1}`, cuit: [cuitPersona, cuitOtraPersona][indice], porcentaje,
  }));
  const base = { lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Sociedad Ejemplo', datos_fiscales: 'despues' };
  expect(await conEstado(negocio(socia, { ...base, forma: 'srl', socios: socios(['60', '30']) }), 400))
    .toEqual({ error: 'socios: Los porcentajes de los socios suman 90 %: falta 10 %.' });
  expect(await conEstado(negocio(socia, { ...base, forma: 'sa', socios: socios(['100']) }), 400))
    .toEqual({ error: 'socios: una SA necesita al menos 2 socios.' });
  expect(await conEstado(negocio(socia, { ...base, forma: 'srl', socios: socios(['60', '40']), datos_fiscales: 'ahora', fiscal: {
    cuit: cuitSociedad, razon_social: 'Sociedad Ejemplo SRL', condicion_iva: 'monotributo', categoria: 'D',
    actividad: 'venta_de_bienes', regimen_iibb: 'contribuyente_local', cierre_ejercicio: '06-30',
  } }), 400)).toEqual({ error: 'fiscal.condicion_iva: una sociedad no puede ser monotributista: elegí responsable inscripto o exento.' });
  expect(await conEstado(negocio(socia, {
    ...base, forma: 'srl', socios: socios(['60', '40']), personas_que_retiran: [{ nombre: 'Persona B' }],
  }), 400)).toEqual({ error: 'personas_que_retiran: en una sociedad, los que retiran son los socios.' });

  const creada = await conEstado(negocio(socia, { ...base, forma: 'srl', socios: socios(['60', '40']), datos_fiscales: 'ahora', fiscal: {
    cuit: '30-71234567-1', razon_social: 'Sociedad Ejemplo SRL', condicion_iva: 'exento',
    regimen_iibb: 'convenio_multilateral', cierre_ejercicio: '06-30',
  } }), 200);
  sociedadId = creada.sujeto_id;
  expect(creada).toMatchObject({ semaforo_monotributo: false, pendientes: [] });
  expect((await cuestionario(socia)).sujeto).toMatchObject({
    forma: 'srl', titular: null, cuit: cuitSociedad, cierre_ejercicio: '06-30', regimen_iibb: 'convenio_multilateral',
    socios: [
      { nombre: 'Socio 1', cuit: cuitPersona, porcentaje_centesimos: 6000 },
      { nombre: 'Socio 2', cuit: cuitOtraPersona, porcentaje_centesimos: 4000 },
    ],
  });

  // Una SAU y una SAS con un solo socio pasan. Una sociedad no lleva uso mixto.
  for (const forma of ['sau', 'sas']) {
    const unipersonal = await nuevaPersona(forma);
    expect((await conEstado(negocio(unipersonal, { ...base, forma, socios: socios(['100']) }), 200)).sujeto_id).toEqual(expect.any(String));
  }
  const conMixta = await entrar(correo('mixta'), true);
  await conEstado(vos(conMixta, { nombre: 'Persona C' }), 200);
  await conEstado(finanzas(conMixta, { lleva_finanzas_personales: false, uso_mixto: [{ tipo: 'banco', nombre: 'Banco Norte' }] }), 200);
  expect(await conEstado(negocio(conMixta, { ...base, forma: 'sas', socios: socios(['100']) }), 400)).toEqual({
    error: 'uso_mixto: las cuentas de uso mixto son solo para un negocio a tu nombre. Sacalas en el paso 2.',
  });
}, 30_000);

test('5 y 7 · Responsable inscripto de comercio: guarda el dato, avisa del IVA y del plan, sin cuentas de IVA', async () => {
  const persona = await nuevaPersona('inscripta');
  const creado = await conEstado(negocio(persona, {
    lleva_negocio: true, tipo_negocio: 'comercio', nombre: 'Comercio Ejemplo', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: cuitOtraPersona, razon_social: 'Persona Ejemplo', condicion_iva: 'responsable_inscripto', regimen_iibb: 'contribuyente_local' },
  }), 200);
  expect(creado.avisos).toEqual([
    'Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.',
    'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.',
  ]);
  expect(creado.semaforo_monotributo).toBe(false);
  const plan: { nombre: string }[] = await conEstado(listarCuentas(solicitud(persona.token, `/libros/${creado.libro_id}/cuentas`), contexto(creado.libro_id)), 200);
  expect(plan.length).toBeGreaterThan(0);
  expect(plan.filter(({ nombre }) => /\biva\b/i.test(nombre))).toEqual([]);
  expect((await cuestionario(persona)).sujeto).toMatchObject({ tipo_negocio: 'comercio', condicion: 'responsable_inscripto' });
});

test('8 y 9 · "Después" en los datos fiscales: sigue sin CUIT y queda "Faltan tus datos fiscales"; ARCA apagado', async () => {
  const persona = await nuevaPersona('despues');
  const creado = await conEstado(negocio(persona, {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }), 200);
  expect(creado.pendientes).toEqual([{ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' }]);
  const vista = await cuestionario(persona);
  expect(vista.sujeto).toMatchObject({ cuit: null, condicion: null, semaforo_monotributo: false });
  expect(vista.pendientes).toEqual([{ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' }]);
  expect(vista.arca).toEqual({ disponible: false, aviso: 'Traer de ARCA todavía no está disponible: cargá los datos fiscales a mano.' });
});

test('"No" al negocio: guarda las respuestas y no crea sujeto', async () => {
  const persona = await nuevaPersona('sin-negocio');
  expect(await conEstado(negocio(persona, { lleva_negocio: false }), 200)).toEqual({
    paso: 'negocio', lleva_negocio: false,
    aviso: 'Guardamos tus respuestas. En esta versión finperz lleva el libro del negocio: te avisamos cuando llegue el libro personal.',
  });
  expect(await cuestionario(persona)).toMatchObject({ sujeto: null, negocio: { lleva_negocio: false } });
});

test('el cuestionario es de quien lo responde y la IA no lo responde', async () => {
  const vista = await cuestionario(socia);
  expect(vista.nombre).toBe('Persona de prueba');
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, ana.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select usuario_id from public.cuestionarios`).toEqual([{ usuario_id: ana.id }]);
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, ana.id, { actor_tipo: 'ia', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'responder_vos',
      ${JSON.stringify({ nombre: 'Otra' })}::text::jsonb)`)).rejects.toMatchObject({ code: '42501' });
  });
});

// ---------- Protecciones en la base, cada una con su control negativo ----------

async function rechaza(tx: TransaccionPrueba, consulta: (sp: TransaccionPrueba) => Promise<unknown>, esperado: object) {
  await expect(tx.savepoint(consulta)).rejects.toMatchObject(esperado);
}
const quitarTrigger = (tabla: string, trigger: string) => (tx: TransaccionPrueba) =>
  tx`alter table ${tx(tabla)} disable trigger ${tx(trigger)}`;
const quitarRestriccion = (tabla: string, restriccion: string) => (tx: TransaccionPrueba) =>
  tx`alter table ${tx(tabla)} drop constraint ${tx(restriccion)}`;

async function invitacionPendienteDePrueba(tx: TransaccionPrueba) {
  const [{ id }] = await tx<{ id: string }[]>`insert into public.invitaciones (sujeto_id, correo, invitada_por)
    values (${sociedadId}, ${correoContadorRegistrado}, ${socia.id}) returning id`;
  return id;
}

const protecciones: {
  nombre: string; errorSinProteccion?: string;
  quitar: (tx: TransaccionPrueba) => Promise<unknown>; comprobar: (tx: TransaccionPrueba) => Promise<unknown>;
}[] = [
  {
    nombre: 'la forma coincide con el tipo de sujeto',
    quitar: quitarRestriccion('public.sujetos', 'sujetos_forma_tipo'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.sujetos (nombre, tipo, forma)
      values ('Forma cruzada', 'persona_humana', 'srl')`, { code: '23514', constraint_name: 'sujetos_forma_tipo' }),
  },
  {
    nombre: 'una sociedad no es monotributista',
    quitar: quitarTrigger('public.condiciones_fiscales', 'condiciones_monotributo_persona_humana'),
    // Con hasta, para no chocar con la condición abierta de la sociedad: solo queda en juego esta protección.
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.condiciones_fiscales (sujeto_id, condicion, categoria, desde, hasta)
      values (${sociedadId}, 'monotributo', 'D', '2099-01-01', '2099-12-31')`, { code: '23514', constraint_name: 'condiciones_monotributo_persona_humana' }),
  },
  {
    nombre: 'los socios suman 100 % y cumplen el mínimo de la forma',
    quitar: quitarTrigger('public.socios', 'socios_completos'),
    comprobar: (tx) => rechaza(tx, async (sp) => {
      await sp`update public.socios set porcentaje_centesimos = 3000 where sujeto_id = ${sociedadId} and orden = 2`;
      await sp`set constraints public.socios_completos immediate`;
    }, { code: '23514', constraint_name: 'socios_completos', message: 'Los porcentajes de los socios suman 90 %: falta 10 %.' }),
  },
  {
    nombre: 'una cuenta de uso mixto solo existe a nombre de una persona humana',
    quitar: quitarTrigger('public.cuentas_uso_mixto', 'cuentas_uso_mixto_persona_humana'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.cuentas_uso_mixto (sujeto_id, orden, tipo, nombre)
      values (${sociedadId}, 1, 'tarjeta', 'Tarjeta Visa personal')`, { code: '23514', constraint_name: 'solo_persona_humana' }),
  },
  {
    nombre: 'quien retira sin ser socio solo existe a nombre de una persona humana',
    quitar: quitarTrigger('public.beneficiarios_retiros', 'beneficiarios_persona_humana'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
      values (${sociedadId}, 1, 'Persona B')`, { code: '23514', constraint_name: 'solo_persona_humana' }),
  },
  {
    nombre: 'un profesional tiene especialidad',
    quitar: quitarRestriccion('public.membresias', 'membresias_especialidad_profesional'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.membresias set especialidad = null
      where sujeto_id = ${anaSujeto} and usuario_id = ${contadorRegistrado.id}`,
    { code: '23514', constraint_name: 'membresias_especialidad_profesional' }),
  },
  {
    nombre: 'una invitación sin emitir no la ve la persona invitada',
    errorSinProteccion: 'length',
    quitar: async (tx) => {
      await tx`drop policy invitaciones_visibles on public.invitaciones`;
      await tx`create policy invitaciones_visibles on public.invitaciones for select to authenticated
        using (public.es_dueno(sujeto_id) or (aceptada_por is null and correo = (select public.correo_verificado())))`;
    },
    comprobar: async (tx) => {
      const id = await invitacionPendienteDePrueba(tx);
      await comoUsuarioSQL(tx, contadorRegistrado.id, { actor_tipo: 'persona', canal: 'api' });
      expect(await tx`select id from public.invitaciones where id = ${id}`).toHaveLength(0);
    },
  },
  {
    nombre: 'una invitación sin emitir no se acepta',
    quitar: (tx) => tx`create or replace function finperz_privado.exigir_invitacion_emitida(p_invitacion public.invitaciones)
      returns void language plpgsql set search_path = '' as $$ begin return; end; $$`,
    comprobar: async (tx) => {
      const id = await invitacionPendienteDePrueba(tx);
      await comoUsuarioSQL(tx, contadorRegistrado.id, { actor_tipo: 'persona', canal: 'api' });
      await rechaza(tx, (sp) => sp`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'aceptar_invitacion',
        ${JSON.stringify({ invitacion_id: id })}::text::jsonb)`, { code: '42501' });
    },
  },
  {
    nombre: 'la sesión del usuario no lee ni escribe la cola de correos',
    quitar: async (tx) => {
      await tx`grant usage on schema finperz_privado to authenticated`;
      await tx`grant select, insert on finperz_privado.correos_salientes to authenticated`;
    },
    comprobar: async (tx) => {
      await comoUsuarioSQL(tx, ana.id, { actor_tipo: 'persona', canal: 'api' });
      await rechaza(tx, (sp) => sp`select id from finperz_privado.correos_salientes`, { code: '42501' });
    },
  },
  {
    nombre: 'solo el rol del despachador toma correos de la cola',
    quitar: (tx) => tx`grant execute on function public.tomar_correos_salientes(integer) to authenticated`,
    comprobar: async (tx) => {
      await comoUsuarioSQL(tx, ana.id, { actor_tipo: 'persona', canal: 'api' });
      await rechaza(tx, (sp) => sp`select * from public.tomar_correos_salientes(1)`, { code: '42501' });
    },
  },
];

test.each(protecciones)('$nombre', ({ comprobar }) => enTransaccionDePrueba(comprobar));

test.each(protecciones)('control negativo: $nombre', async ({ quitar, comprobar, errorSinProteccion }) => {
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx), 'sin la protección, la comprobación tiene que fallar')
      .rejects.toThrow(errorSinProteccion ?? 'promise resolved');
  });
  await enTransaccionDePrueba(comprobar);
});

// El despachador entra con un rol mínimo: toma la cola y no lee ningún dato del negocio.
async function comprobarDespachadorMinimo() {
  const sql = postgres(urlDelDespachador(), { max: 1, onnotice: () => undefined });
  try {
    await expect(sql`select * from public.tomar_correos_salientes(1)`).resolves.toBeDefined();
    for (const consulta of [sql`select id from public.invitaciones`, sql`select id from public.sujetos`, sql`select 1 from public.cuestionarios`]) {
      await expect(consulta).rejects.toMatchObject({ code: '42501' });
    }
  } finally {
    await sql.end();
  }
}

test('el rol del despachador solo ejecuta la cola y no tiene privilegios administrativos', async () => {
  await comprobarDespachadorMinimo();
  await conPostgres(async (bd) => {
    expect(await bd`select rolsuper, rolbypassrls, rolinherit, rolcreaterole, rolcreatedb, rolreplication
      from pg_roles where rolname = 'finperz_correos'`).toEqual([{
      rolsuper: false, rolbypassrls: false, rolinherit: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false,
    }]);
  });
  expect(api).toMatch(/^http:\/\/(127\.0\.0\.1|localhost)/);
});

test('control negativo: con select sobre invitaciones, la prueba del rol mínimo del despachador se pone roja', async () => {
  await conPostgres((bd) => bd`grant select on public.invitaciones to finperz_correos`);
  try {
    await expect(comprobarDespachadorMinimo()).rejects.toThrow('promise resolved');
  } finally {
    await conPostgres((bd) => bd`revoke select on public.invitaciones from finperz_correos`);
  }
  await comprobarDespachadorMinimo();
});
