import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as responderFinanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as responderNegocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { GET as consultarCuestionario } from '../../apps/web/app/api/v1/cuestionario/route';
import { POST as responderVos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as crearCredencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { PUT as completarFiscal } from '../../apps/web/app/api/v1/sujetos/[id]/datos-fiscales/route';
import { GET as verEstructura, PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { GET as verSujeto, PATCH as cambiarFiscal } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

const fiscal = {
  cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};
const negocio = {
  lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
  datos_fiscales: 'despues',
};
const estructuraSimple = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: true,
};
const dosEmpresas = {
  primera: 1, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }],
};

async function alta() {
  const persona = await entrar(`estructura-${randomUUID()}@example.com`, true);
  await conEstado(responderVos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(responderFinanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [{ tipo: 'tarjeta', nombre: 'Tarjeta personal de prueba' }],
  })), 200);
  const datos = await conEstado(responderNegocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', negocio)), 200);
  return { persona, id: datos.sujeto_id as string, libroId: datos.libro_id as string, contribuyenteId: datos.contribuyente_id as string };
}

function guardar(sesion: Sesion, id: string, datos: object, clave = randomUUID()) {
  return guardarEstructura(solicitud(sesion.token, `/sujetos/${id}/estructura`, 'PUT', datos, clave), contexto(id));
}
function ver(sesion: Sesion, id: string) {
  return verEstructura(solicitud(sesion.token, `/sujetos/${id}/estructura`), contexto(id));
}
function completar(sesion: Sesion, id: string) {
  return completarFiscal(solicitud(sesion.token, `/sujetos/${id}/datos-fiscales`, 'PUT', { fiscal }), contexto(id));
}
function leerCuestionario(sesion: Sesion) {
  return conEstado(consultarCuestionario(solicitud(sesion.token, '/cuestionario')), 200);
}
function delApp(persona: Sesion, operacion: string, datos: object, clave = randomUUID()) {
  return app(solicitud(persona.token, `/app/operaciones/${operacion}`, 'POST', datos, clave), {
    params: Promise.resolve({ operacion }),
  });
}

async function delMcp(token: string, sujeto_id: string, nombre: string, datos: object, escritura = false) {
  const respuesta = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: nombre, arguments: { sujeto_id, datos, ...(escritura && { clave_idempotencia: randomUUID() }) },
    } }),
  }));
  const cuerpo = await respuesta.json();
  expect(respuesta.status).toBe(200);
  expect(cuerpo.result?.structuredContent, JSON.stringify(cuerpo)).toBeDefined();
  return cuerpo.result.structuredContent;
}

beforeAll(prepararMotor);
afterAll(liberarMotor);

test('B1 · configura primero Panadería, mantiene un libro por negocio y retoma Café con el mismo cuestionario', async () => {
  const { persona, id, libroId, contribuyenteId } = await alta();
  const empresas = { ...dosEmpresas, negocios: [
    ...dosEmpresas.negocios, { nombre: 'Taller Ejemplo', cuit: '20111111112' }, { nombre: 'Negocio sin CUIT', cuit: null },
  ] };
  const pedido = { estructura: estructuraSimple, empresas };
  const clave = randomUUID();
  const respuesta = await conEstado(delApp(persona, 'guardar_estructura', { sujeto_id: id, ...pedido }, clave), 200);
  expect(await conEstado(guardar(persona, id, pedido, clave), 200)).toEqual(respuesta);
  await conEstado(guardar(persona, id, { ...pedido, estructura: { ...estructuraSimple, quiere_probar_punto_venta: false } }, clave), 409);
  await conEstado(guardar(persona, id, pedido), 409);

  const tablero = await leerCuestionario(persona);
  expect(tablero.sujeto).toMatchObject({ id, nombre: 'Panadería Ejemplo', libro_id: libroId });
  expect(tablero.pendientes).toContainEqual({ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' });
  expect(tablero.otros_negocios).toHaveLength(3);
  const [cafe, independiente, taller] = tablero.otros_negocios;
  expect([cafe.nombre, independiente.nombre, taller.nombre]).toEqual(['Café Ejemplo', 'Negocio sin CUIT', 'Taller Ejemplo']);
  expect(new Set([libroId, cafe.libro_id, taller.libro_id, independiente.libro_id]).size).toBe(4);
  expect(cafe.siguiente_paso).toBe('negocio');
  await conEstado(guardar(persona, cafe.sujeto_id, { estructura: estructuraSimple }), 409);

  await conEstado(completar(persona, id), 200);
  const consultas = await Promise.all([id, cafe.sujeto_id, taller.sujeto_id, independiente.sujeto_id].map((sujetoId) =>
    conEstado(verSujeto(solicitud(persona.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200)));
  expect(consultas.slice(0, 2).map(({ cuit, contribuyente_id, condicion_fiscal }) => ({ cuit, contribuyente_id, condicion_fiscal })))
    .toEqual(Array(2).fill({ cuit: '20123456786', contribuyente_id: contribuyenteId, condicion_fiscal: consultas[0].condicion_fiscal }));
  expect(consultas[0].condicion_fiscal).toMatchObject({ condicion: 'monotributo', categoria: 'D' });
  expect(consultas[2]).toMatchObject({ cuit: '20111111112', condicion_fiscal: null });
  expect(consultas[2].contribuyente_id).not.toBe(contribuyenteId);
  expect(consultas[3]).toMatchObject({ cuit: null, condicion_fiscal: null });
  expect(consultas[3].contribuyente_id).not.toBe(contribuyenteId);
  expect((await leerCuestionario(persona)).pendientes).not.toContainEqual(expect.objectContaining({ codigo: 'datos_fiscales' }));

  const completarCafe = () => responderNegocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    ...negocio, sujeto_id: cafe.sujeto_id,
  }));
  expect(await conEstado(completarCafe(), 200)).toMatchObject({ sujeto_id: cafe.sujeto_id, libro_id: cafe.libro_id, pendientes: [] });
  await conEstado(completarCafe(), 409);
  expect(await conEstado(ver(persona, cafe.sujeto_id), 200)).toMatchObject({ siguiente_paso: 'estructura', cuentas: [] });
  await conEstado(guardar(persona, cafe.sujeto_id, { estructura: estructuraSimple }), 200);
  expect((await leerCuestionario(persona)).otros_negocios[0].siguiente_paso).toBeNull();
  await conPostgres(async (bd) => {
    expect(await bd`select accion from public.auditoria where sujeto_id = ${id} and accion = 'guardar_estructura'`)
      .toHaveLength(1);
    expect(await bd`select id from public.invitaciones where sujeto_id = ${cafe.sujeto_id}`).toHaveLength(0);
    expect(await bd`select desde from public.condiciones_fiscales where contribuyente_id = ${contribuyenteId}`).toHaveLength(1);
  });
});

test('B2 a B7 · guarda la estructura y sus canales sin alterar los libros ni crear controles', async () => {
  const { persona, id, libroId } = await alta();
  const cuentasIniciales = await conPostgres((bd) => bd`select id from public.cuentas where libro_id = ${libroId} order by id`);
  const cobros = ['efectivo', 'transferencia', 'mercado_pago_qr', 'mercado_pago_point', 'payway', 'getnet', 'nave'];
  const delivery = ['rappi', 'pedidosya', 'uber_eats', 'glovo', 'mercado_pago_delivery'];
  await conEstado(guardar(persona, id, { estructura: estructuraSimple }), 200);
  expect(await conEstado(ver(persona, id), 200)).toMatchObject({ fuente_ventas: 'venta_manual', avisos: [], estructura: {
    quiere_probar_punto_venta: true, locales: { cantidad: 1, detalle: [] },
  } });
  await conEstado(completar(persona, id), 200);
  const estructura = {
    ...estructuraSimple, punto_venta: 'fudo', bancos: ['Banco Provincia', 'Banco de Ejemplo'],
    billeteras: ['Ualá', 'Billetera Inventada'], tarjetas: ['tarjeta personal de prueba'], cobros, ecommerce: ['tiendanube'], delivery,
    locales: { cantidad: 2, reparto: 'fijo', detalle: [
      { nombre: 'Local de Ejemplo Norte', porcentaje_centesimos: 6025 },
      { nombre: 'Local de Ejemplo Sur', porcentaje_centesimos: 3975 },
    ] },
  };
  await conEstado(guardar(persona, id, { estructura }), 200);
  const vista = await conEstado(ver(persona, id), 200);
  expect(vista.estructura).toEqual(estructura);
  expect(vista).toMatchObject({
    fuente_ventas: 'fudo', ecommerce_anotado: ['tiendanube'], canales_del_mapa: { cobros, delivery: delivery.filter((app) => app !== 'glovo') }, delivery_anotado: ['glovo'],
    avisos: ['Anotamos tus locales. El reparto por local llega después.'],
  });
  expect(vista.catalogo.bancos).toContain('Banco Provincia');
  expect(vista.catalogo.billeteras).toContain('Ualá');
  expect(vista.cuentas).toEqual([
    { nombre: 'Banco Provincia', tipo: 'banco', uso_mixto: false },
    { nombre: 'Banco de Ejemplo', tipo: 'banco', uso_mixto: false },
    { nombre: 'Ualá', tipo: 'billetera', uso_mixto: false },
    { nombre: 'Billetera Inventada', tipo: 'billetera', uso_mixto: false },
    { nombre: 'Tarjeta personal de prueba', tipo: 'tarjeta', uso_mixto: true },
  ]);
  const cuatro = { ...estructuraSimple, locales: {
    cantidad: 4, reparto: 'ventas', detalle: ['Norte', 'Sur', 'Este', 'Oeste'].map((zona) => ({ nombre: `Local Ejemplo ${zona}` })),
  } };
  await conEstado(guardar(persona, id, { estructura: cuatro }), 200);
  expect((await conEstado(ver(persona, id), 200)).avisos).toContainEqual(expect.stringContaining('unidades de explotación'));
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.cuentas where libro_id = ${libroId} order by id`).toEqual(cuentasIniciales);
    expect(await bd`select id from public.asientos where libro_id = ${libroId}`).toHaveLength(0);
    expect(await bd`select id from public.periodos where libro_id = ${libroId}`).toHaveLength(0);
  });
});

test('G3 · si falla el último negocio se deshacen los anteriores, el cambio de nombre y la respuesta del paso', async () => {
  const { persona, id } = await alta();
  const datos = { estructura: estructuraSimple, empresas: { ...dosEmpresas, negocios: [
    ...dosEmpresas.negocios, { nombre: 'Otro Negocio Ejemplo', cuit: '20123456780' },
  ] } };
  const clave = randomUUID();
  expect((await conEstado(guardar(persona, id, datos, clave), 400)).error).toContain('empresas.negocios[2].cuit');
  expect(await conEstado(ver(persona, id), 200)).toMatchObject({ nombre: 'Café Ejemplo', estructura: null });
  expect((await leerCuestionario(persona)).otros_negocios).toHaveLength(0);
  // El intento fallido tampoco consume la clave de idempotencia.
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }, clave), 200);
  expect((await leerCuestionario(persona)).otros_negocios).toHaveLength(1);
});

test('G7 y G8 · misma consulta por app, REST y MCP, y la IA no puede configurar ni completar datos fiscales', async () => {
  const { persona, id } = await alta();
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }), 200);
  const { token } = await conEstado(crearCredencial(solicitud(persona.token, `/sujetos/${id}/credenciales`, 'POST', {
    nombre: 'Asistente de prueba', segundo_factor: persona.segundoFactor(),
  }), contexto(id)), 201);
  const { sujeto_id: otroId } = (await leerCuestionario(persona)).otros_negocios[0];
  const vista = await conEstado(ver(persona, id), 200);
  expect(await conEstado(delApp(persona, 'consultar_estructura', { sujeto_id: id }), 200)).toEqual(vista);
  expect(await delMcp(token, id, 'consultar_estructura', { sujeto_id: id })).toEqual(vista);
  expect(await delMcp(token, id, 'consultar_estructura', { sujeto_id: otroId })).toMatchObject({ estado: 404 });
  const cuestionarioMcp = await delMcp(token, id, 'consultar_cuestionario', {});
  // La política cuestionario_propio excluye sesiones con credencial MCP o agente: no lee el cuestionario.
  expect(cuestionarioMcp).toMatchObject({ nombre: null, negocio: null, sujeto: null, pendientes: [] });

  const otra = await entrar(`tercera-${randomUUID()}@example.com`, true);
  const rechazos = [
    { operacion: 'guardar_estructura', datos: { sujeto_id: id, estructura: estructuraSimple },
      porRest: () => guardar(otra, id, { estructura: estructuraSimple }) },
    { operacion: 'completar_datos_fiscales', datos: { sujeto_id: id, fiscal },
      porRest: () => completar(otra, id) },
    { operacion: 'cambiar_condicion_fiscal', datos: { sujeto_id: id, condicion: 'exento', desde: '2026-01-01' },
      porRest: () => cambiarFiscal(solicitud(otra.token, `/sujetos/${id}`, 'PATCH', {
        condicion: 'exento', desde: '2026-01-01',
      }), contexto(id)) },
  ];
  for (const { operacion, datos, porRest } of rechazos) {
    const rechazo = await conEstado(porRest(), 403);
    expect(await conEstado(delApp(otra, operacion, datos), 403)).toEqual(rechazo);
    expect(await delMcp(token, id, operacion, datos, true)).toEqual({ estado: 403, ...rechazo });
  }
});

function altaFiscalClasica(persona: Sesion, categoria: string) {
  return crearSujeto(solicitud(persona.token, '/sujetos', 'POST', {
    nombre: 'Otro Café Ejemplo', tipo: 'persona_humana', cuit: fiscal.cuit,
    condicion: 'monotributo', categoria, desde: '2026-01-01',
  }));
}

test('compartir CUIT toma la vigencia del contribuyente y un cambio fiscal vale para todos sus negocios', async () => {
  const { persona, id } = await alta();
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }), 200);
  await conEstado(completar(persona, id), 200);
  const { sujeto_id } = (await leerCuestionario(persona)).otros_negocios[0];
  const rechazo = await conEstado(altaFiscalClasica(persona, 'A'), 409);
  expect(rechazo.error).toContain('condición fiscal');
  await conEstado(cambiarFiscal(solicitud(persona.token, `/sujetos/${sujeto_id}`, 'PATCH', {
    condicion: 'exento', desde: '2099-01-01',
  }), contexto(sujeto_id)), 200);
  for (const negocioId of [id, sujeto_id]) {
    for (const [fecha, condicion] of [['2098-12-31', 'monotributo'], ['2099-01-01', 'exento']]) {
      const vista = await conEstado(verSujeto(solicitud(persona.token, `/sujetos/${negocioId}?fecha=${fecha}`), contexto(negocioId)), 200);
      expect(vista.condicion_fiscal.condicion).toBe(condicion);
    }
  }
});

async function comando(tx: TransaccionPrueba, operacion: string, datos: object) {
  return tx`select respuesta from public.ejecutar_comando(
    ${randomUUID()}::uuid, ${operacion}::text, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function reemplazarRegla(tx: TransaccionPrueba, firma: string, regla: string, reemplazo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(regla), `regla a retirar en ${firma}`).toHaveLength(2);
  await tx.unsafe(definicion.replace(regla, reemplazo));
}

test('control negativo · vigencias solapadas aunque tengan distinta fecha de inicio', async () => {
  const { contribuyenteId } = await alta();
  const comprobar = async (tx: TransaccionPrueba) => {
    await tx`insert into public.condiciones_fiscales (contribuyente_id, condicion, desde, hasta)
      values (${contribuyenteId}, 'exento', '2028-01-01', '2030-01-01')`;
    await expect(tx.savepoint((sp) => sp`insert into public.condiciones_fiscales (contribuyente_id, condicion, desde, hasta)
      values (${contribuyenteId}, 'responsable_inscripto', '2029-01-01', '2031-01-01')`)).rejects
      .toMatchObject({ code: '23P01', constraint_name: 'condiciones_vigencias_sin_solapamiento' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.condiciones_fiscales drop constraint condiciones_vigencias_sin_solapamiento`;
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · al quitar la propagación, el CUIT copiado queda viejo en los dos negocios', async () => {
  const { persona, id, contribuyenteId } = await alta();
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await tx`update public.contribuyentes set cuit = '20123456786' where id = ${contribuyenteId}`;
    expect(await tx`select cuit from public.sujetos where contribuyente_id = ${contribuyenteId}`, 'copias de CUIT')
      .toEqual([{ cuit: '20123456786' }, { cuit: '20123456786' }]);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.contribuyentes disable trigger contribuyentes_propagar_datos`;
    await expect(comprobar(tx)).rejects.toThrow('copias de CUIT');
  });
});

test('control negativo · el tipo del contribuyente se propaga a las copias sin cambiar libros', async () => {
  const { persona, id, contribuyenteId } = await alta();
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await tx`update public.contribuyentes set tipo = 'persona_juridica', forma = null, titular_id = null, cuit = '30712345671'
        where id = ${contribuyenteId}`;
    expect(await tx`select s.tipo, s.cuit from public.sujetos s join public.libros l on l.sujeto_id = s.id
      where s.contribuyente_id = ${contribuyenteId}`, 'copias de tipo')
      .toEqual(Array(2).fill({ tipo: 'persona_juridica', cuit: '30712345671' }));
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.sujetos drop constraint sujetos_contribuyente_fk`;
    await tx`alter table public.contribuyentes disable trigger contribuyentes_propagar_datos`;
    await expect(comprobar(tx)).rejects.toThrow('copias de tipo');
  });
});

test('control negativo · si se quita la suma, queda guardado el reparto fijo de 90 %', async () => {
  const { persona, id } = await alta();
  const datos = { sujeto_id: id, estructura: {
    ...estructuraSimple, locales: { cantidad: 2, reparto: 'fijo', detalle: [
      { nombre: 'Local Ejemplo Norte', porcentaje_centesimos: 6000 },
      { nombre: 'Local Ejemplo Sur', porcentaje_centesimos: 3000 },
    ] },
  } };
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'guardar_estructura', datos))).rejects
      .toMatchObject({ code: 'FZ400', message: expect.stringContaining('90 %: falta 10 %') });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await reemplazarRegla(tx, 'finperz_privado.guardar_estructura(uuid,jsonb)', 'if v_total <> 10000 then', 'if false then');
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · si se quita la comparación fiscal, se acepta el alta con otra categoría', async () => {
  const { persona, id } = await alta();
  await conEstado(completar(persona, id), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(tx.savepoint((sp) => comando(sp, 'crear_sujeto', {
      nombre: 'Negocio Ejemplo', tipo: 'persona_humana', cuit: fiscal.cuit,
      condicion: 'monotributo', categoria: 'A', desde: '2099-01-01',
    }))).rejects.toMatchObject({ code: 'FZ409' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await reemplazarRegla(tx, 'finperz_privado.registrar_condicion_inicial(uuid,text,text,text,date)',
      "raise sqlstate 'FZ409' using message = 'Ese CUIT ya tiene una condición fiscal vigente distinta. Usá la misma o actualizala para todo el contribuyente.';",
      'null;');
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · la validación de titularidad abarca también el otro negocio del CUIT', async () => {
  const { persona, id } = await alta();
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }), 200);
  const { sujeto_id } = (await leerCuestionario(persona)).otros_negocios[0];
  const comprobar = async (tx: TransaccionPrueba) => {
    await tx`delete from public.membresias where sujeto_id = ${sujeto_id} and usuario_id = ${persona.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'completar_datos_fiscales', { sujeto_id: id, fiscal: { ...fiscal, cuit: '20123456786' } }))).rejects
      .toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await reemplazarRegla(tx, 'finperz_privado.exigir_dueno_del_contribuyente(uuid)',
      'and not public.es_dueno(s.id)', 'and false');
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · la misma lista con otra clave no crea duplicados', async () => {
  const { persona, id } = await alta();
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'guardar_estructura', {
      sujeto_id: id, estructura: estructuraSimple, empresas: dosEmpresas,
    }))).rejects.toMatchObject({ code: 'FZ409' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await reemplazarRegla(tx, 'finperz_privado.guardar_estructura(uuid,jsonb)', 'v_registro.estructura is not null or ', '');
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('al completar un CUIT que ya existe, reusa el contribuyente y conserva los libros', async () => {
  const { persona, id, libroId, contribuyenteId } = await alta();
  const { id: previo } = await conEstado(altaFiscalClasica(persona, 'D'), 201);
  await conEstado(guardar(persona, id, { estructura: estructuraSimple, empresas: dosEmpresas }), 200);
  const { sujeto_id, libro_id } = (await leerCuestionario(persona)).otros_negocios[0];
  const original = await conEstado(verSujeto(solicitud(persona.token, `/sujetos/${previo}`), contexto(previo)), 200);
  expect(original.contribuyente_id).not.toBe(contribuyenteId);
  await conEstado(completar(persona, id), 200);
  await conPostgres(async (bd) => {
    const filas = await bd`select l.id as libro_id, s.contribuyente_id, s.cuit
      from public.sujetos s join public.libros l on l.sujeto_id = s.id where s.id in (${id}, ${sujeto_id})`;
    expect(filas).toHaveLength(2);
    expect(filas).toEqual(expect.arrayContaining([libroId, libro_id].map((libro_id) => ({
      libro_id, contribuyente_id: original.contribuyente_id, cuit: '20123456786',
    }))));
    expect(await bd`select id from public.contribuyentes where id = ${contribuyenteId}`).toHaveLength(0);
    expect(await bd`select desde::text, actividad from public.condiciones_fiscales where contribuyente_id = ${original.contribuyente_id}`)
      .toEqual([{ desde: '2026-01-01', actividad: 'venta_de_bienes' }]);
  });
});

test('control negativo · el actor MCP podría cambiar la estructura si se permitieran sus escrituras de configuración', async () => {
  const { persona, id } = await alta();
  const credencial = await conEstado(crearCredencial(solicitud(persona.token, `/sujetos/${id}/credenciales`, 'POST', {
    nombre: 'Asistente de prueba', segundo_factor: persona.segundoFactor(),
  }), contexto(id)), 201);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credencial.id });
    await expect(tx.savepoint((sp) => comando(sp, 'guardar_estructura', { sujeto_id: id, estructura: estructuraSimple }))).rejects
      .toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await reemplazarRegla(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
      "and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then",
      "and p_operacion not in ('preparar_cierre', 'confirmar_propuestas', 'guardar_estructura') then");
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});
