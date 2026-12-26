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
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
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
let conPersonal: Sesion;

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
  const correoSinUsuario = correo('sin-usuario');
  const conUsuario = await conEstado(vos(ana, {
    nombre: 'Ana', profesionales: [{ correo: correoContadorRegistrado, aprobar_cierre: true }],
  }), 200);
  const sinUsuario = await conEstado(vos(otra, { nombre: 'Ana', profesionales: [{ correo: correoSinUsuario, aprobar_cierre: true }] }), 200);
  expect(conUsuario).toEqual(sinUsuario);
  expect(conUsuario).toEqual({
    paso: 'vos', profesionales: 1,
    aviso: 'Cuando abras el libro le mandamos la invitación a cada profesional. La acepta desde su cuenta de finperz o creando su perfil de profesional.',
  });
  expect(await conEstado(vos(ana, { nombre: 'Ana', profesionales: [{ correo: 'sin arroba' }] }), 400))
    .toEqual({ error: 'profesionales[0].correo: debe ser un correo electrónico válido.' });
  // «Quién sos» todavía no encola correos para estos profesionales.
  const correosEncolados = await conPostgres((bd) => bd`
    select destinatario from finperz_privado.correos_salientes
    where destinatario in (${correoContadorRegistrado}, ${correoSinUsuario})`);
  expect(correosEncolados).toEqual([]);
});

test('2 · "No" a las finanzas personales y "Sí" al uso mixto: queda la Tarjeta Visa personal y nada más personal', async () => {
  expect(await conEstado(finanzas(ana, {
    lleva_finanzas_personales: false, cuentas_personales: [{ tipo: 'banco', nombre: 'Banco Norte' }],
  }), 400)).toEqual({ error: 'cuentas_personales: si no llevás tus finanzas personales, no cargues cuentas personales.' });
  expect(await conEstado(finanzas(ana, {
    lleva_finanzas_personales: false, uso_mixto: [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }],
  }), 200)).toEqual({ paso: 'finanzas', cuentas_personales: 0, uso_mixto: 1, personal_id: null });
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
  // 2 · Con "No" a lo personal no se crea el sujeto personal: el negocio tiene su único libro.
  expect(vista.personal).toBeNull();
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

test('5 y 7 · Responsable inscripto de comercio: guarda el dato y conserva solo la cuenta general de retenciones de IVA y Ganancias', async () => {
  const persona = await nuevaPersona('inscripta');
  const creado = await conEstado(negocio(persona, {
    lleva_negocio: true, tipo_negocio: 'comercio', nombre: 'Comercio Ejemplo', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: cuitOtraPersona, razon_social: 'Persona Ejemplo', condicion_iva: 'responsable_inscripto', regimen_iibb: 'contribuyente_local' },
  }), 200);
  expect(creado.avisos).toEqual([
    'Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.',
    'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible.',
  ]);
  expect(creado.semaforo_monotributo).toBe(false);
  const plan: { codigo: string; nombre: string }[] = await conEstado(listarCuentas(solicitud(persona.token, `/libros/${creado.libro_id}/cuentas`), contexto(creado.libro_id)), 200);
  expect(plan.length).toBeGreaterThan(0);
  expect(plan.filter(({ nombre }) => /\biva\b/i.test(nombre))).toMatchObject([
    { codigo: '1.1.05.03', nombre: 'Retenciones y percepciones de IVA y Ganancias' },
    { codigo: '1.1.05.04', nombre: 'IVA crédito fiscal' },
    { codigo: '1.1.05.05', nombre: 'IVA saldo técnico' },
    { codigo: '1.1.05.06', nombre: 'IVA libre disponibilidad' },
    { codigo: '2.1.04.04', nombre: 'IVA débito fiscal' },
    { codigo: '2.1.04.05', nombre: 'IVA a pagar' },
  ]);
  expect((await cuestionario(persona)).sujeto).toMatchObject({ tipo_negocio: 'comercio', condicion: 'responsable_inscripto' });
});

test('8 y 9 · "Después" en los datos fiscales: sigue sin CUIT y queda "Faltan tus datos fiscales"; ARCA apagado', async () => {
  const persona = await nuevaPersona('despues');
  const creado = await conEstado(negocio(persona, {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }), 200);
  expect(creado.pendientes).toEqual([{ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' }]);
  const vista = await cuestionario(persona);
  expect(vista.sujeto).toMatchObject({ cuit: null, condicion: null, semaforo_monotributo: false, situacion_fiscal: 'despues' });
  expect(vista.pendientes).toEqual([{ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' }]);
  expect(vista.avisos).toContain('Falta tu condición fiscal. Mientras tanto registramos por el total y sin cuentas de IVA. Completala cuando quieras.');
  expect(vista.arca).toEqual({ disponible: false, aviso: 'Traer de ARCA todavía no está disponible: cargá los datos fiscales a mano.' });
});

test('"Sí" a las finanzas personales crea el sujeto personal de la persona, con su único libro y solo para ella', async () => {
  conPersonal = await entrar(correo('con-personal'), true);
  await conEstado(vos(conPersonal, { nombre: 'Persona D' }), 200);
  const primera = await conEstado(finanzas(conPersonal, {
    lleva_finanzas_personales: true, cuentas_personales: [{ tipo: 'inversion', nombre: 'Cuenta de inversión inventada' }],
  }), 200);
  expect(primera).toMatchObject({ paso: 'finanzas', cuentas_personales: 1, personal_id: expect.any(String) });
  // Volver a responder no crea otro: hay un solo sujeto personal por persona.
  expect((await conEstado(finanzas(conPersonal, { lleva_finanzas_personales: true }), 200)).personal_id).toBe(primera.personal_id);
  const detalle = await conEstado(verSujeto(solicitud(conPersonal.token, `/sujetos/${primera.personal_id}`), contexto(primera.personal_id)), 200);
  expect(detalle.libros.map(({ nombre }: { nombre: string }) => nombre)).toEqual(['Personal']);
  expect((await cuestionario(conPersonal)).personal).toMatchObject({ id: primera.personal_id, libro_id: detalle.libros[0].id });
  await conPostgres(async (bd) => {
    expect(await bd`select clase, titular_id, contribuyente_id, cuit from public.sujetos where id = ${primera.personal_id}`)
      .toEqual([{ clase: 'personal', titular_id: conPersonal.id, contribuyente_id: null, cuit: null }]);
  });
  // El negocio que arma después tiene su propio sujeto y libro; el profesional de otro negocio no ve el personal.
  const creado = await conEstado(negocio(conPersonal, {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Bar Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }), 200);
  expect(creado.sujeto_id).not.toBe(primera.personal_id);
  await conEstado(verSujeto(solicitud(contadorRegistrado.token, `/sujetos/${primera.personal_id}`), contexto(primera.personal_id)), 404);
});

test('el mismo CUIT reusa el contribuyente del titular, aunque el primer negocio venga del alta de la fase 1', async () => {
  const persona = await entrar(correo('mismo-cuit'), true);
  const { id: anterior } = await conEstado(crearSujeto(solicitud(persona.token, '/sujetos', 'POST', {
    nombre: 'Café Anterior Ejemplo', tipo: 'persona_humana', cuit: cuitOtraPersona, condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201);
  await conEstado(vos(persona, { nombre: 'Persona E' }), 200);
  await conEstado(finanzas(persona, { lleva_finanzas_personales: false }), 200);
  const nuevo = await conEstado(negocio(persona, {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Panadería Nueva Ejemplo', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { ...fiscalMonotributo, cuit: cuitOtraPersona, razon_social: 'Persona E' },
  }), 200);
  await conPostgres(async (bd) => {
    const filas = await bd<{ id: string; contribuyente_id: string }[]>`
      select id, contribuyente_id from public.sujetos where id in (${anterior}, ${nuevo.sujeto_id})`;
    expect(new Set(filas.map(({ contribuyente_id }) => contribuyente_id)).size).toBe(1);
    expect(await bd`select cuit, forma, titular, titular_id, razon_social, regimen_iibb, semaforo_monotributo
      from public.contribuyentes where id = ${nuevo.contribuyente_id}`).toEqual([{
      cuit: cuitOtraPersona, forma: 'persona_humana', titular: 'Persona E', titular_id: persona.id, razon_social: 'Persona E',
      regimen_iibb: 'simplificado_cordoba', semaforo_monotributo: true,
    }]);
  });
});

test('datos de la fase 1: cada sujeto recibe su contribuyente y el libro Personal pasa a un sujeto personal del dueño', async () => {
  await enTransaccionDePrueba(async (tx) => {
    // Forma de la fase 1: un sujeto sin contribuyente y con dos libros (se sacan las reglas nuevas solo para armarlo).
    await tx`alter table public.sujetos drop constraint sujetos_clase_contribuyente`;
    await tx`alter table public.libros drop constraint libros_un_libro_por_sujeto`;
    const sujetoViejo = async (nombre: string) => {
      const [{ id }] = await tx<{ id: string }[]>`insert into public.sujetos (nombre, tipo, cuit)
        values (${nombre}, 'persona_humana', ${cuitPersona}) returning id`;
      await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
        values (${id}, ${socia.id}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
      const libros = await tx<{ id: string; nombre: string }[]>`insert into public.libros (sujeto_id, nombre, fecha_arranque)
        values (${id}, 'Negocio', '2026-01-01'), (${id}, 'Personal', '2026-01-01') returning id, nombre`;
      return { id, negocio: libros.find((l) => l.nombre === 'Negocio')!.id, personal: libros.find((l) => l.nombre === 'Personal')!.id };
    };
    const primero = await sujetoViejo('Café Viejo Ejemplo');
    const segundo = await sujetoViejo('Bar Viejo Ejemplo');
    await tx`select finperz_privado.migrar_datos_f1()`;

    const sujetos = await tx<{ id: string; clase: string; contribuyente_id: string | null; titular_id: string }[]>`
      select id, clase, contribuyente_id, titular_id from public.sujetos where id in (${primero.id}, ${segundo.id})`;
    expect(sujetos.every(({ clase, titular_id }) => clase === 'negocio' && titular_id === socia.id)).toBe(true);
    expect(new Set(sujetos.map(({ contribuyente_id }) => contribuyente_id)).size).toBe(1);
    expect(await tx`select tipo, cuit, forma, titular_id from public.contribuyentes where id = ${sujetos[0].contribuyente_id}`)
      .toEqual([{ tipo: 'persona_humana', cuit: cuitPersona, forma: 'persona_humana', titular_id: socia.id }]);

    // Un libro Personal pasa al sujeto personal nuevo de la dueña; el otro, vacío, se borra.
    const personales = await tx<{ id: string; libro_id: string }[]>`select s.id, l.id as libro_id
      from public.sujetos s join public.libros l on l.sujeto_id = s.id
      where s.clase = 'personal' and s.titular_id = ${socia.id}`;
    expect(personales).toHaveLength(1);
    expect([primero.personal, segundo.personal]).toContain(personales[0].libro_id);
    expect(await tx`select usuario_id, rol from public.membresias where sujeto_id = ${personales[0].id}`)
      .toEqual([{ usuario_id: socia.id, rol: 'dueño' }]);
    expect(await tx`select id from public.libros where id in (${primero.personal}, ${segundo.personal})`).toHaveLength(1);
    expect(await tx`select sujeto_id from public.libros where id in (${primero.negocio}, ${segundo.negocio}) order by sujeto_id`)
      .toHaveLength(2);

    // Un libro Personal con datos, cuando la dueña ya tiene uno personal, no se borra: la migración se detiene.
    const tercero = await sujetoViejo('Kiosco Viejo Ejemplo');
    await tx`insert into public.cuentas (libro_id, codigo, nombre, tipo, naturaleza) values (${tercero.personal}, '9', 'Cuenta inventada', 'activo', 'deudora')`;
    await expect(tx.savepoint((sp) => sp`select finperz_privado.migrar_datos_f1()`)).rejects.toThrow('revisalo a mano');
  });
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

async function contribuyenteDe(tx: TransaccionPrueba, sujetoId: string) {
  const [{ contribuyente_id }] = await tx<{ contribuyente_id: string }[]>`select contribuyente_id from public.sujetos where id = ${sujetoId}`;
  return contribuyente_id;
}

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
    nombre: 'la forma coincide con el tipo del contribuyente',
    quitar: quitarRestriccion('public.contribuyentes', 'contribuyentes_forma_tipo'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.contribuyentes (tipo, forma)
      values ('persona_humana', 'srl')`, { code: '23514', constraint_name: 'contribuyentes_forma_tipo' }),
  },
  {
    nombre: 'el semáforo del monotributo solo se prende en una persona humana',
    quitar: quitarRestriccion('public.contribuyentes', 'contribuyentes_semaforo_persona_humana'),
    comprobar: (tx) => rechaza(tx, async (sp) => sp`update public.contribuyentes set semaforo_monotributo = true
      where id = ${await contribuyenteDe(sp, sociedadId)}`, { code: '23514', constraint_name: 'contribuyentes_semaforo_persona_humana' }),
  },
  {
    nombre: 'una persona humana cierra el ejercicio el 31 de diciembre',
    quitar: quitarRestriccion('public.contribuyentes', 'contribuyentes_cierre_persona_humana'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.contribuyentes (tipo, forma, cierre_ejercicio)
      values ('persona_humana', 'persona_humana', '06-30')`, { code: '23514', constraint_name: 'contribuyentes_cierre_persona_humana' }),
  },
  {
    nombre: 'solo una persona humana tiene titular',
    quitar: quitarRestriccion('public.contribuyentes', 'contribuyentes_titular_persona_humana'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.contribuyentes (tipo, titular_id)
      values ('persona_juridica', ${socia.id})`, { code: '23514', constraint_name: 'contribuyentes_titular_persona_humana' }),
  },
  {
    nombre: 'un titular tiene un solo contribuyente por CUIT',
    quitar: (tx) => tx`drop index public.contribuyentes_un_cuit_por_titular`,
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.contribuyentes (tipo, cuit, titular_id)
      values ('persona_humana', ${cuitPersona}, ${ana.id})`, { code: '23505' }),
  },
  {
    nombre: 'una sociedad nueva no queda sin sus socios',
    quitar: quitarTrigger('public.contribuyentes', 'contribuyentes_socios_completos'),
    comprobar: (tx) => rechaza(tx, async (sp) => {
      await sp`insert into public.contribuyentes (tipo, forma) values ('persona_juridica', 'srl')`;
      await sp`set constraints public.contribuyentes_socios_completos immediate`;
    }, { code: '23514', constraint_name: 'socios_completos', message: 'Una SRL necesita al menos 2 socios.' }),
  },
  {
    nombre: 'un sujeto personal es de una persona, sin CUIT',
    quitar: quitarRestriccion('public.sujetos', 'sujetos_personal_titular'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.sujetos (nombre, tipo, clase)
      values ('Personal sin dueño', 'persona_humana', 'personal')`, { code: '23514', constraint_name: 'sujetos_personal_titular' }),
  },
  {
    nombre: 'un negocio tiene contribuyente y un sujeto personal no',
    quitar: quitarRestriccion('public.sujetos', 'sujetos_clase_contribuyente'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.sujetos (nombre, tipo, clase)
      values ('Negocio sin CUIT', 'persona_humana', 'negocio')`, { code: '23514', constraint_name: 'sujetos_clase_contribuyente' }),
  },
  {
    nombre: 'cada persona tiene como máximo un sujeto personal',
    quitar: (tx) => tx`drop index public.sujetos_un_personal_por_usuario`,
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.sujetos (nombre, tipo, clase, titular_id)
      values ('Otro personal', 'persona_humana', 'personal', ${conPersonal.id})`, { code: '23505' }),
  },
  {
    nombre: 'cada sujeto tiene un solo libro',
    quitar: quitarRestriccion('public.libros', 'libros_un_libro_por_sujeto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.libros (sujeto_id, nombre, fecha_arranque)
      values (${anaSujeto}, 'Personal', '2026-01-01')`, { code: '23505', constraint_name: 'libros_un_libro_por_sujeto' }),
  },
  {
    nombre: 'el negocio toma el tipo y el CUIT de su contribuyente',
    errorSinProteccion: 'deeply equal',
    quitar: quitarTrigger('public.sujetos', 'sujetos_datos_del_contribuyente'),
    comprobar: async (tx) => {
      const [nuevo] = await tx<{ cuit: string | null }[]>`insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id)
        values ('Otro local', 'persona_humana', ${cuitOtraPersona}, 'negocio', ${await contribuyenteDe(tx, anaSujeto)}) returning cuit`;
      expect(nuevo).toEqual({ cuit: cuitPersona });
    },
  },
  {
    nombre: 'una sociedad no es monotributista',
    quitar: quitarTrigger('public.condiciones_fiscales', 'condiciones_monotributo_persona_humana'),
    // La vigencia anterior no se solapa con la vigente de la sociedad.
    comprobar: (tx) => rechaza(tx, async (sp) => sp`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde, hasta)
      values (${await contribuyenteDe(sp, sociedadId)}, 'monotributo', 'D', '1900-01-01', '1900-12-31')`, { code: '23514', constraint_name: 'condiciones_monotributo_persona_humana' }),
  },
  {
    nombre: 'los socios suman 100 % y cumplen el mínimo de la forma',
    quitar: quitarTrigger('public.socios', 'socios_completos'),
    comprobar: (tx) => rechaza(tx, async (sp) => {
      await sp`update public.socios set porcentaje_centesimos = 3000
        where contribuyente_id = ${await contribuyenteDe(sp, sociedadId)} and orden = 2`;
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
