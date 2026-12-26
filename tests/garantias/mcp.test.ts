import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { PATCH as editarAsiento, DELETE as borrarAsiento } from '../../apps/web/app/api/v1/asientos/[id]/route';
import { POST as aprobar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as saldo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/saldo/route';
import { GET as cuentas, POST as plan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importar } from '../../apps/web/app/api/v1/libros/[id]/importaciones/route';
import { PATCH as llave } from '../../apps/web/app/api/v1/libros/[id]/llave-ia/route';
import { GET as pendientes } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { POST as confirmar } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { PATCH as corregir } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { DELETE as revocar } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/[credencialId]/route';
import { GET as listarCredenciales, POST as crearCredencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { POST as cotizar } from '../../apps/web/app/api/v1/sujetos/[id]/cotizaciones/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as permisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { UsuarioAutenticado } from '../../packages/motor/src';
import * as formatoCredencial from '../../packages/motor/src/formato-credencial';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Credencial = { id: string; token: string; creada_en: string; vence_en: string; nombre: string; sujeto_id: string };
type Sujeto = { id: string; libro: string };
type Propuesta = { id: string; concepto: string; linea: number; regla_id: string | null };
let dueno: Sesion;
let contador: Sesion;
let cafe: Sujeto;
let otro: Sujeto;
let caja: string;
let ventas: string;
let asiento: string;
let cerradoId: string;
let noviembreId: string;
let credencialVencida: Credencial;
let deReglaOctubre: Propuesta;
let deReglaNoviembre: Propuesta;
let sinRegla: Propuesta;
let credencialDueno: Credencial;
let credencialContador: Credencial;
let urlMcp: string;

const servidor = createServer(async (request, response) => {
  try {
    const fragmentos: Uint8Array[] = [];
    for await (const fragmento of request) fragmentos.push(fragmento);
    const res = await mcp(new Request(urlMcp, {
      method: 'POST',
      headers: request.headers as HeadersInit,
      body: Buffer.concat(fragmentos),
    }));
    response.writeHead(res.status, Object.fromEntries(res.headers));
    response.end(await res.text());
  } catch {
    response.writeHead(500).end();
  }
});

function delApp(nombre: string, datos: object, token = dueno.token, clave: string = randomUUID()) {
  return app(solicitud(token, `/app/operaciones/${nombre}`, 'POST', datos, clave), {
    params: Promise.resolve({ operacion: nombre }),
  });
}

async function peticionMcp(token: string, metodo: string, parametros: object) {
  const respuesta = await fetch(urlMcp, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: metodo, params: parametros }),
  });
  return { estado: respuesta.status, cuerpo: await respuesta.json() };
}

async function delMcp(nombre: string, datos: object, token = credencialDueno.token, clave?: string, sujeto?: string) {
  const { estado, cuerpo } = await peticionMcp(token, 'tools/call', {
    name: nombre, arguments: { datos, ...(clave ? { clave_idempotencia: clave } : {}), ...(sujeto ? { sujeto_id: sujeto } : {}) },
  });
  if (estado !== 200) return { estado, error: cuerpo.error };
  const resultado = cuerpo.result?.structuredContent;
  if (cuerpo.result?.isError && !resultado) return { estado: 400, error: cuerpo.result.content[0]?.text };
  if (!resultado) throw new Error('La respuesta del servidor MCP carece de resultado.');
  return resultado;
}

function crearCredencialPorRest(sesion: Sesion, entrada: object, clave = randomUUID()) {
  return crearCredencial(solicitud(sesion.token, `/sujetos/${cafe.id}/credenciales`, 'POST', entrada, clave), contexto(cafe.id));
}

async function leerCredencial(respuesta: Promise<Response>, estado: number): Promise<Credencial> {
  const res = await respuesta;
  expect(res.status).toBe(estado);
  const cuerpo = await res.json();
  expect(typeof cuerpo.token).toBe('string');
  expect(/^fzia_[A-Za-z0-9_-]{43}$/.test(cuerpo.token)).toBe(true);
  return cuerpo;
}

function entradaAsiento(fecha: string) {
  return { fecha, tipo: 'manual', motivo: 'Venta inventada', renglones: [
    { cuenta_id: caja, debe: '150,25' }, { cuenta_id: ventas, haber: '150,25' },
  ] };
}

async function cambiarPermisos(permisosContador: string[]) {
  await conEstado(permisos(solicitud(dueno.token, `/sujetos/${cafe.id}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: permisosContador,
  }), contexto(cafe.id)), 200);
}

function cambiarLlave(modo: 'modo_aprobacion' | 'reglas_aprobadas', sesion = dueno) {
  return llave(solicitud(sesion.token, `/libros/${cafe.libro}/llave-ia`, 'PATCH', { modo }), contexto(cafe.libro));
}

function datosImportacion(contenido: string) {
  return { cuenta_id: caja, formato: 'csv_generico', nombre_archivo: 'caja-inventada.csv', contenido };
}

async function altaSujeto(nombre: string, cuit: string) {
  const { id } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-10-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${id}`), contexto(id)), 200);
  return { id, libro: libros.find(({ nombre }: { nombre: string }) => nombre === 'Negocio').id };
}

beforeAll(async () => {
  await prepararMotor();
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  urlMcp = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/mcp`;
  dueno = await entrar(`dueno-mcp-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`update auth.users set raw_user_meta_data = raw_user_meta_data || '{"nombre":"Dueño de Ejemplo"}'::jsonb
      where id = ${dueno.id}`;
  });
  cafe = await altaSujeto('Café Ejemplo', '20123456786');
  otro = await altaSujeto('Otro Negocio de Prueba', '20111111112');

  const correo = `contador-mcp-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${cafe.id}/invitaciones`, 'POST', {
    correo,
  }), contexto(cafe.id)), 201);
  contador = await entrar(correo, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  await cambiarPermisos(['ver', 'confirmar_propuestas']);

  const cuentasUrl = `/libros/${cafe.libro}/cuentas`;
  await conEstado(plan(solicitud(dueno.token, cuentasUrl, 'POST'), contexto(cafe.libro)), 201);
  const lista = await conEstado(cuentas(solicitud(dueno.token, cuentasUrl), contexto(cafe.libro)), 200);
  caja = lista.find(({ codigo }: { codigo: string }) => codigo === '1.1.01.01').id;
  ventas = lista.find(({ codigo }: { codigo: string }) => codigo === '4.1.01').id;
  ({ id: asiento } = await conEstado(registrar(solicitud(dueno.token, `/libros/${cafe.libro}/asientos`, 'POST',
    entradaAsiento('2026-10-03')), contexto(cafe.libro)), 201));

  const importarCsv = (csv: string) => conEstado(importar(solicitud(dueno.token, `/libros/${cafe.libro}/importaciones`,
    'POST', datosImportacion(csv)), contexto(cafe.libro)), 201);
  const listar = (): Promise<Propuesta[]> => conEstado(bandeja(solicitud(dueno.token, `/libros/${cafe.libro}/propuestas`),
    contexto(cafe.libro)), 200);
  await importarCsv('fecha;concepto;importe\n03/10/2026;Venta modelo;1,00\nfin;1;1,00\n');
  const [modelo] = await listar();
  await conEstado(corregir(solicitud(dueno.token, `/propuestas/${modelo.id}`, 'PATCH', {
    contrapartida_id: ventas, ensenar_regla: 'venta',
  }), contexto(modelo.id)), 200);
  await importarCsv('fecha;concepto;importe\n04/10/2026;Venta octubre;1,00\n01/11/2026;Venta noviembre;2,00\n02/11/2026;Otro ingreso;3,00\nfin;3;6,00\n');
  const propuestas = await listar();
  deReglaOctubre = propuestas.find(({ concepto }) => concepto === 'Venta octubre')!;
  deReglaNoviembre = propuestas.find(({ concepto }) => concepto === 'Venta noviembre')!;
  sinRegla = propuestas.find(({ concepto }) => concepto === 'Otro ingreso')!;
  expect(deReglaNoviembre.regla_id).not.toBeNull();
  ({ id: cerradoId } = await conEstado(preparar(solicitud(dueno.token, `/libros/${cafe.libro}/periodos`, 'POST', {
    mes: '2026-10', resultado_control: 'ok',
  }), contexto(cafe.libro)), 201));
  await conEstado(aprobar(solicitud(dueno.token, `/cierres/${cerradoId}`, 'POST', {
    segundo_factor: dueno.segundoFactor(),
  }), contexto(cerradoId)), 200);
  credencialDueno = await leerCredencial(crearCredencialPorRest(dueno, {
    nombre: 'Asistente de prueba', segundo_factor: dueno.segundoFactor(),
  }), 201);
  credencialContador = await leerCredencial(crearCredencialPorRest(contador, {
    nombre: 'Asistente del contador', segundo_factor: contador.segundoFactor(),
  }), 201);
}, 60_000);

afterAll(async () => {
  if (servidor.listening) await new Promise<void>((resolve, reject) => {
    servidor.close((error) => error ? reject(error) : resolve());
  });
  await liberarMotor();
});

const credencialNoValida = { estado: 401, error: 'La credencial del asistente no es válida.' };
const soloMcp = { error: 'Esta credencial es solo para el asistente de IA' };
const noPermisoConfirmar = { estado: 403, error: 'No tenés permiso para confirmar propuestas.' };
const cerrada = 'El período 10/2026 está cerrado. Para corregir, registrá una reversa en un mes abierto.';

test('Streamable HTTP inicia sin estado y las dos consultas dan el mismo resultado por las tres puertas', async () => {
  const sesion = await peticionMcp(credencialDueno.token, 'initialize', {
    protocolVersion: '2025-11-25', clientInfo: { name: 'prueba local', version: '1.0.0' }, capabilities: {},
  });
  expect(sesion).toMatchObject({ estado: 200, cuerpo: { result: { serverInfo: { name: 'finperz' } } } });
  const herramientas = await peticionMcp(credencialDueno.token, 'tools/list', {});
  expect(herramientas.cuerpo.result.tools.map(({ name }: { name: string }) => name)).toContain('saldo');

  const cuerpoSaldo = { libro_id: cafe.libro, cuenta_id: caja, fecha: '2026-10-31' };
  const esperado = await conEstado(saldo(solicitud(dueno.token,
    `/libros/${cafe.libro}/cuentas/${caja}/saldo?fecha=2026-10-31`),
  { params: Promise.resolve({ id: cafe.libro, cuentaId: caja }) }), 200);
  expect(esperado).toMatchObject({ moneda: 'ARS', saldo_centavos: '15025' });
  expect(await conEstado(delApp('saldo', cuerpoSaldo), 200)).toEqual(esperado);
  expect(await delMcp('saldo', cuerpoSaldo)).toEqual(esperado);

  const mes = '2026-11';
  const falta = await conEstado(pendientes(solicitud(dueno.token, `/libros/${cafe.libro}/periodos/${mes}/pendientes`),
    { params: Promise.resolve({ id: cafe.libro, mes }) }), 200);
  expect(falta).toMatchObject({ estado: 'abierto', propuestas_pendientes: 2, faltantes: ['preparar_control', 'aprobar_cierre'] });
  expect(await conEstado(delApp('pendientes_cierre', { libro_id: cafe.libro, mes }), 200)).toEqual(falta);
  expect(await delMcp('pendientes_cierre', { libro_id: cafe.libro, mes })).toEqual(falta);
});

test('la creación pide TOTP, dura 30 días y devuelve el secreto una sola vez', async () => {
  const datos = { nombre: 'Asistente de App', sujeto_id: cafe.id };
  await conEstado(delApp('crear_credencial_asistente', datos), 403);
  await conEstado(crearCredencialPorRest(dueno, { nombre: 'Fuera de rango', dias: 91 }), 400);
  await conEstado(crearCredencialPorRest({ ...dueno, token: dueno.aal1 }, { nombre: 'Sin AAL2' }), 403);
  const clave = randomUUID();
  const nueva = await leerCredencial(delApp('crear_credencial_asistente', {
    ...datos, segundo_factor: dueno.segundoFactor(),
  }, dueno.token, clave), 200);
  const { token, ...metadatos } = nueva;
  expect(Date.parse(nueva.vence_en) - Date.parse(nueva.creada_en)).toBe(30 * 86_400_000);
  expect(await conEstado(delApp('crear_credencial_asistente', datos, dueno.token, clave), 200)).toEqual(metadatos);
  await conEstado(delApp('crear_credencial_asistente', { ...datos, nombre: 'Otros datos' }, dueno.token, clave), 409);
  await conPostgres(async (bd) => {
    const [fila] = await bd`select to_jsonb(c) as registro from finperz_privado.credenciales_mcp c where id = ${nueva.id}`;
    expect(fila.registro.hash === createHash('sha256').update(token).digest('hex')).toBe(true);
    expect(JSON.stringify(fila.registro).includes(token)).toBe(false);
  });
});

test('las dos puertas humanas rechazan fzia_ y MCP rechaza el JWT humano', async () => {
  const datos = { sujeto_id: cafe.id };
  expect(await conEstado(delApp('consultar_sujeto', datos, credencialDueno.token), 401)).toEqual(soloMcp);
  expect(await conEstado(verSujeto(solicitud(credencialDueno.token, `/sujetos/${cafe.id}`), contexto(cafe.id)), 401))
    .toEqual(soloMcp);
  expect(await delMcp('consultar_sujeto', datos, dueno.token)).toEqual({
    estado: 401, error: 'Necesitás una credencial del asistente de IA.',
  });
  const falsificado = await peticionMcp(credencialDueno.token, 'tools/call', {
    name: 'consultar_sujeto', arguments: { datos, actor_tipo: 'persona', canal: 'app' },
  });
  expect(falsificado.cuerpo.result.isError).toBe(true);
  const preparado = { mes: '2027-01', resultado_control: 'ok', actor_tipo: 'ia', canal: 'mcp' };
  await conEstado(delApp('preparar_cierre', { ...preparado, libro_id: cafe.libro }), 400);
  await conEstado(preparar(solicitud(dueno.token, `/libros/${cafe.libro}/periodos`, 'POST', preparado),
    contexto(cafe.libro)), 400);
});

test('una credencial sigue aislada aunque su creador vea ambos sujetos', async () => {
  await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${otro.id}`), contexto(otro.id)), 200);
  const noExiste = { estado: 404, error: 'No se encontró el sujeto.' };
  expect(await delMcp('consultar_sujeto', { sujeto_id: otro.id })).toEqual(noExiste);
  expect(await delMcp('consultar_sujeto', { sujeto_id: cafe.id }, credencialDueno.token, undefined, otro.id)).toEqual(noExiste);
  expect(await delMcp('preparar_cierre', { libro_id: otro.libro, mes: '2026-10', resultado_control: 'ok' },
    credencialDueno.token, randomUUID(), cafe.id)).toEqual({ estado: 404, error: 'No se encontró el libro.' });
});

test.each(['app', 'REST'])('control negativo del rechazo explícito de fzia_ en %s', async (puerta) => {
  const comprobar = async () => {
    const respuesta = puerta === 'app'
      ? delApp('consultar_sujeto', { sujeto_id: cafe.id }, credencialDueno.token)
      : verSujeto(solicitud(credencialDueno.token, `/sujetos/${cafe.id}`), contexto(cafe.id));
    expect(await conEstado(respuesta, 401), 'mensaje de la puerta humana').toEqual(soloMcp);
  };
  await comprobar();
  const quitar = vi.spyOn(formatoCredencial, 'tienePrefijoDeAsistente').mockReturnValue(false);
  try {
    await expect(comprobar()).rejects.toThrow('mensaje de la puerta humana');
  } finally {
    quitar.mockRestore();
  }
  await comprobar();
});

test('control negativo: un JWT humano se rechaza en MCP aunque su huella aparezca en el almacén', async () => {
  const hash = (token: string) => createHash('sha256').update(token).digest('hex');
  const prueba = { estado: 401, error: 'Necesitás una credencial del asistente de IA.' };
  const comprobar = async () => {
    expect(await delMcp('consultar_sujeto', { sujeto_id: cafe.id }, dueno.token), 'formato de credencial MCP').toEqual(prueba);
  };
  await conPostgres(async (bd) => {
    await bd`update finperz_privado.credenciales_mcp set hash = ${hash(dueno.token)} where id = ${credencialDueno.id}`;
    try {
      await comprobar();
      const quitar = vi.spyOn(formatoCredencial, 'esCredencialAsistente').mockReturnValue(true);
      try {
        await expect(comprobar()).rejects.toThrow('formato de credencial MCP');
      } finally {
        quitar.mockRestore();
      }
      await comprobar();
    } finally {
      await bd`update finperz_privado.credenciales_mcp set hash = ${hash(credencialDueno.token)} where id = ${credencialDueno.id}`;
    }
  });
});

test('G4 exige UUID y conserva la misma respuesta en app, REST y MCP', async () => {
  const clave = randomUUID();
  const datos = { libro_id: cafe.libro, mes: '2026-11', resultado_control: 'advertencia' };
  function rest(clave: string, resultado_control = datos.resultado_control) {
    return preparar(solicitud(dueno.token, `/libros/${cafe.libro}/periodos`, 'POST', { mes: datos.mes, resultado_control }, clave),
      contexto(cafe.libro));
  }
  await conEstado(delApp('preparar_cierre', datos, dueno.token, ''), 400);
  await conEstado(rest(''), 400);
  expect(await delMcp('preparar_cierre', datos)).toMatchObject({ estado: 400 });
  const esperado = await conEstado(delApp('preparar_cierre', datos, dueno.token, clave), 200);
  noviembreId = esperado.id;
  expect(await conEstado(delApp('preparar_cierre', datos, dueno.token, clave), 200)).toEqual(esperado);
  expect(await conEstado(rest(clave), 201)).toEqual(esperado);
  expect(await delMcp('preparar_cierre', datos, credencialDueno.token, clave)).toEqual(esperado);
  await conEstado(delApp('preparar_cierre', { ...datos, resultado_control: 'ok' }, dueno.token, clave), 409);
  await conEstado(rest(clave, 'ok'), 409);
  expect(await delMcp('preparar_cierre', { ...datos, resultado_control: 'ok' }, credencialDueno.token, clave))
    .toMatchObject({ estado: 409 });
});

test('audita una mutación como IA por MCP y actualiza último uso', async () => {
  const datos = { libro_id: cafe.libro, mes: '2026-12', resultado_control: 'ok' };
  const clave = randomUUID();
  const salida = await delMcp('preparar_cierre', datos, credencialDueno.token, clave);
  expect(salida).toMatchObject({ id: expect.any(String), enlace_aprobacion: expect.stringMatching(/^\/api\/v1\/cierres\//) });
  expect(await delMcp('preparar_cierre', datos, credencialDueno.token, clave)).toEqual(salida);
  const lista = await conEstado(listarCredenciales(solicitud(dueno.token, `/sujetos/${cafe.id}/credenciales`),
    contexto(cafe.id)), 200);
  const registro = lista.find(({ id }: { id: string }) => id === credencialDueno.id);
  expect(registro).toMatchObject({ ultimo_uso_en: expect.any(String) });
  expect(Object.hasOwn(registro, 'hash')).toBe(false);
  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, actor_tipo, canal, credencial_id, detalle->>'actuacion' as actuacion from public.auditoria
      where accion = 'preparar_cierre' and detalle->>'periodo_id' = ${salida.id}`)
      .toEqual([{ actor_id: dueno.id, actor_tipo: 'ia', canal: 'mcp', credencial_id: credencialDueno.id,
        actuacion: 'IA en nombre de Dueño de Ejemplo por MCP' }]);
  });
});

async function mismoRechazo(
  nombre: string, datos: object, rest: Promise<Response>, estado: number, humano = dueno, credencial = credencialDueno,
) {
  const error = await conEstado(rest, estado);
  expect(await conEstado(delApp(nombre, datos, humano.token), estado)).toEqual(error);
  const clave = nombre === 'consultar_sujeto' ? undefined : randomUUID();
  expect(await delMcp(nombre, datos, credencial.token, clave)).toEqual({ estado, ...error });
}

test('matriz G7 · F1-02 rechaza la lectura de un sujeto ajeno', async () => {
  await mismoRechazo('consultar_sujeto', { sujeto_id: otro.id },
    verSujeto(solicitud(contador.token, `/sujetos/${otro.id}`), contexto(otro.id)), 404, contador, credencialContador);
});

test('matriz G7 · F1-03 rechaza una cotización con punto decimal', async () => {
  const datos = { fecha: '2026-11-01', origen: 'manual', valor: '1.450' };
  await mismoRechazo('registrar_cotizacion', { ...datos, sujeto_id: cafe.id },
    cotizar(solicitud(dueno.token, `/sujetos/${cafe.id}/cotizaciones`, 'POST', datos), contexto(cafe.id)), 400);
});

test('matriz G7 · F1-04 rechaza editar y borrar asientos confirmados', async () => {
  await mismoRechazo('editar_asiento', { asiento_id: asiento },
    editarAsiento(solicitud(dueno.token, `/asientos/${asiento}`, 'PATCH', {}), contexto(asiento)), 409);
  await mismoRechazo('borrar_asiento', { asiento_id: asiento },
    borrarAsiento(solicitud(dueno.token, `/asientos/${asiento}`, 'DELETE'), contexto(asiento)), 409);
});

test('matriz G7 · F1-04 rechaza un renglón con decimales de más', async () => {
  const entrada = { ...entradaAsiento('2026-11-04'), renglones: [
    { cuenta_id: caja, debe: '150,251' }, { cuenta_id: ventas, haber: '150,25' },
  ] };
  await mismoRechazo('registrar_asiento', { ...entrada, libro_id: cafe.libro },
    registrar(solicitud(dueno.token, `/libros/${cafe.libro}/asientos`, 'POST', entrada), contexto(cafe.libro)), 400);
});

test('matriz G7 · F1-05 rechaza un asiento y una propuesta fechados en octubre cerrado', async () => {
  await conEstado(cambiarLlave('reglas_aprobadas'), 200);
  const entrada = entradaAsiento('2026-10-04');
  await mismoRechazo('registrar_asiento', { ...entrada, libro_id: cafe.libro },
    registrar(solicitud(dueno.token, `/libros/${cafe.libro}/asientos`, 'POST', entrada), contexto(cafe.libro)), 409);
  const propuesta = { propuestas: [deReglaOctubre.id] };
  await mismoRechazo('confirmar_propuestas', { ...propuesta, libro_id: cafe.libro },
    confirmar(solicitud(dueno.token, `/libros/${cafe.libro}/propuestas/confirmacion`, 'POST', propuesta), contexto(cafe.libro)), 409);
  expect(await delMcp('registrar_asiento', { ...entradaAsiento('2026-11-04'), libro_id: cafe.libro },
    credencialDueno.token, randomUUID())).toMatchObject({ estado: 403 });
});

test('F1-05 y F1-06 · aunque la llave esté prendida, MCP no aprueba cierres ni reglas ni cambia la llave', async () => {
  await conEstado(cambiarLlave('reglas_aprobadas'), 200);
  // Auth local firma un actor IA para comparar las tres puertas con el mismo usuario y permiso.
  const tokenIa = await conPostgres(async (bd) => {
    await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"ia"}'::jsonb where id = ${dueno.id}`;
    try {
      return await dueno.renovarToken();
    } finally {
      await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"persona"}'::jsonb where id = ${dueno.id}`;
    }
  });
  const motivo = { motivo_diferencia: 'Diferencia inventada' };
  const rechazo = { error: 'Solo una persona puede aprobar el cierre.' };
  const aprobacion = { ...motivo, segundo_factor: dueno.segundoFactor() };
  expect(await conEstado(aprobar(solicitud(tokenIa, `/cierres/${noviembreId}`, 'POST', aprobacion), contexto(noviembreId)), 403))
    .toEqual(rechazo);
  expect(await conEstado(delApp('aprobar_cierre', { ...aprobacion, periodo_id: noviembreId }, tokenIa), 403)).toEqual(rechazo);
  expect(await delMcp('aprobar_cierre', { ...motivo, periodo_id: noviembreId }, credencialDueno.token, randomUUID()))
    .toEqual({ estado: 403, ...rechazo });
  await mismoRechazo('cambiar_llave_ia', { libro_id: cafe.libro, modo: 'modo_aprobacion' },
    cambiarLlave('modo_aprobacion', contador), 403, contador, credencialContador);
  expect(await delMcp('corregir_propuesta', { propuesta_id: sinRegla.id, contrapartida_id: ventas, ensenar_regla: 'otro' },
    credencialDueno.token, randomUUID()))
    .toEqual({ estado: 403, error: 'Una regla la aprueba una persona con permiso para confirmar propuestas.' });
  await conPostgres(async (bd) => {
    expect(await bd`select llave_ia from public.libros where id = ${cafe.libro}`).toEqual([{ llave_ia: 'reglas_aprobadas' }]);
    expect(await bd`select estado from public.periodos where id = ${noviembreId}`).toEqual([{ estado: 'listo_para_cerrar' }]);
    expect(await bd`select id from public.reglas where libro_id = ${cafe.libro} and patron = 'otro'`).toHaveLength(0);
  });
});

test('matriz G7 · F1-06 rechaza CSV inválido y confirmación sin permiso por las tres puertas', async () => {
  const formato = datosImportacion('fecha;concepto;importe\n05/11/2026;Falta el total;30,00\n');
  await mismoRechazo('importar_archivo', { ...formato, libro_id: cafe.libro },
    importar(solicitud(dueno.token, `/libros/${cafe.libro}/importaciones`, 'POST', formato), contexto(cafe.libro)), 400);
  await conEstado(cambiarLlave('modo_aprobacion'), 200);
  const datos = { libro_id: cafe.libro, propuestas: [deReglaNoviembre.id] };
  expect(await delMcp('confirmar_propuestas', datos, credencialContador.token, randomUUID())).toEqual({
    estado: 403, error: 'La llave del libro está en modo aprobación: la IA no confirma propuestas.',
  });
  await conEstado(cambiarLlave('reglas_aprobadas'), 200);
  expect(await delMcp('confirmar_propuestas', { ...datos, propuestas: [sinRegla.id] },
    credencialContador.token, randomUUID())).toMatchObject({ estado: 403, error: expect.stringContaining('regla vigente') });

  await cambiarPermisos(['ver']);
  await mismoRechazo('confirmar_propuestas', datos,
    confirmar(solicitud(contador.token, `/libros/${cafe.libro}/propuestas/confirmacion`, 'POST',
      { propuestas: datos.propuestas }), contexto(cafe.libro)), 403, contador, credencialContador);
  expect(await delMcp('confirmar_propuestas', datos, credencialContador.token, randomUUID())).toEqual(noPermisoConfirmar);
});

test('vencimiento y revocación dejan de autorizar en el siguiente pedido', async () => {
  credencialVencida = await leerCredencial(crearCredencialPorRest(dueno, {
    nombre: 'Asistente para el vencimiento', dias: 90, segundo_factor: dueno.segundoFactor(),
  }), 201);
  const diferencia = Date.parse(credencialVencida.vence_en) - Date.parse(credencialVencida.creada_en);
  expect(diferencia).toBe(90 * 86_400_000);
  await conPostgres((bd) => bd`update finperz_privado.credenciales_mcp
    set creada_en = now() - interval '2 days', vence_en = now() - interval '1 day'
    where id = ${credencialVencida.id}`);
  expect(await delMcp('consultar_sujeto', { sujeto_id: cafe.id }, credencialVencida.token)).toEqual(credencialNoValida);

  const paraRevocar = await leerCredencial(crearCredencialPorRest(contador, {
    nombre: 'Asistente revocado por el dueño', segundo_factor: contador.segundoFactor(),
  }), 201);
  expect(await delMcp('consultar_sujeto', { sujeto_id: cafe.id }, paraRevocar.token)).toMatchObject({ id: cafe.id });
  const clave = randomUUID();
  const ruta = `/sujetos/${cafe.id}/credenciales/${paraRevocar.id}`;
  const parametros = { params: Promise.resolve({ id: cafe.id, credencialId: paraRevocar.id }) };
  const respuesta = await conEstado(revocar(solicitud(dueno.token, ruta, 'DELETE', undefined, clave), parametros), 200);
  expect(await conEstado(revocar(solicitud(dueno.token, ruta, 'DELETE', undefined, clave), parametros), 200)).toEqual(respuesta);
  expect(await delMcp('consultar_sujeto', { sujeto_id: cafe.id }, paraRevocar.token)).toEqual(credencialNoValida);
  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, canal, accion from public.auditoria where credencial_id = ${paraRevocar.id} order by id`)
      .toEqual([
        { actor_id: contador.id, canal: 'api', accion: 'crear_credencial_mcp' },
        { actor_id: dueno.id, canal: 'api', accion: 'revocar_credencial_mcp' },
      ]);
  });
});

async function comoRolDePrueba(tx: TransaccionPrueba, rol: 'finperz_mcp' | 'finperz_aprobador') {
  await tx`reset role`;
  const [permiso] = await tx<{ puede: boolean }[]>`select pg_has_role(current_user, ${rol}, 'SET') as puede`;
  if (!permiso.puede) await tx`grant ${tx(rol)} to current_user with inherit false, set true`;
  await tx`set local role ${tx(rol)}`;
}

async function comoAsistenteSql(tx: TransaccionPrueba, sesion = dueno, credencial = credencialDueno) {
  await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credencial.id });
}

function canjearPorSql(tx: TransaccionPrueba, credencial: Credencial) {
  const hash = createHash('sha256').update(credencial.token).digest('hex');
  return tx`select usuario_id, sujeto_id, credencial_id from public.canjear_credencial_mcp(${hash})`;
}

function comandoSql(tx: TransaccionPrueba, operacion: string, datos: object, clave = randomUUID()) {
  return tx`select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
}

const protecciones: {
  nombre: string;
  quitar: (tx: TransaccionPrueba) => Promise<unknown>;
  comprobar: (tx: TransaccionPrueba) => Promise<unknown>;
  aislar?: (tx: TransaccionPrueba) => Promise<unknown>;
  falla: string;
}[] = [
  {
    nombre: 'una credencial vencida no se canjea',
    quitar: (tx) => tx`create or replace function finperz_privado.credencial_mcp_vigente(p_vence timestamptz)
      returns boolean language sql stable set search_path = '' as $$ select true; $$`,
    comprobar: async (tx) => {
      await comoRolDePrueba(tx, 'finperz_mcp');
      expect(await canjearPorSql(tx, credencialVencida), 'vencimiento').toHaveLength(0);
    },
    falla: 'vencimiento',
  },
  {
    nombre: 'una credencial revocada no se canjea',
    aislar: (tx) => tx`update finperz_privado.credenciales_mcp set revocada_en = now() where id = ${credencialDueno.id}`,
    quitar: (tx) => tx`create or replace function finperz_privado.credencial_mcp_sin_revocar(p_revocada timestamptz)
      returns boolean language sql immutable set search_path = '' as $$ select true; $$`,
    comprobar: async (tx) => {
      await comoRolDePrueba(tx, 'finperz_mcp');
      expect(await canjearPorSql(tx, credencialDueno), 'revocación').toHaveLength(0);
    },
    falla: 'revocación',
  },
  {
    nombre: 'el canje comprueba que el creador siga siendo miembro',
    aislar: (tx) => tx`delete from public.membresias where sujeto_id = ${cafe.id} and usuario_id = ${contador.id}`,
    quitar: async (tx) => {
      const [{ cuerpo }] = await tx<{ cuerpo: string }[]>`select
        pg_get_functiondef('public.canjear_credencial_mcp(text)'::regprocedure) as cuerpo`;
      const mutacion = cuerpo.replace(/^ {6}and exists \(select 1 from public\.membresias [^\n]*\)\n/m, '');
      expect(mutacion === cuerpo).toBe(false);
      await tx.unsafe(mutacion);
    },
    comprobar: async (tx) => {
      await comoRolDePrueba(tx, 'finperz_mcp');
      expect(await canjearPorSql(tx, credencialContador), 'membresía vigente').toHaveLength(0);
    },
    falla: 'membresía vigente',
  },
  {
    nombre: 'el canje queda reservado al rol MCP',
    quitar: (tx) => tx`grant execute on function public.canjear_credencial_mcp(text) to authenticated`,
    comprobar: async (tx) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      await expect(tx.savepoint((sp) => canjearPorSql(sp, credencialDueno))).rejects.toMatchObject({ code: '42501' });
    },
    falla: 'promise resolved',
  },
  {
    nombre: 'el ámbito de la credencial separa dos sujetos del mismo creador',
    quitar: (tx) => tx`create or replace function finperz_privado.en_ambito_mcp(p_sujeto uuid)
      returns boolean language sql stable set search_path = '' as $$ select true; $$`,
    comprobar: async (tx) => {
      await comoAsistenteSql(tx);
      expect(await tx`select id from public.sujetos where id = ${cafe.id}`).toHaveLength(1);
      expect(await tx`select id from public.sujetos where id = ${otro.id}`, 'ámbito del sujeto').toHaveLength(0);
    },
    falla: 'ámbito del sujeto',
  },
  {
    nombre: 'el permiso del creador se comprueba al confirmar',
    quitar: (tx) => tx`create or replace function finperz_privado.exigir_permiso_confirmar(p_sujeto uuid)
      returns void language plpgsql set search_path = '' as $$ begin return; end; $$`,
    comprobar: async (tx) => {
      await comoAsistenteSql(tx, contador, credencialContador);
      await expect(tx.savepoint((sp) => comandoSql(sp, 'confirmar_propuestas', {
        libro_id: cafe.libro, propuestas: [deReglaNoviembre.id],
      }))).rejects.toMatchObject({ code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
    },
    falla: 'promise resolved',
  },
  {
    nombre: 'con la llave prendida el rol de aprobación tampoco le permite cerrar a la IA',
    quitar: (tx) => tx`create or replace function finperz_privado.exigir_actor_cierre()
      returns void language plpgsql set search_path = '' as $$
      begin
        if auth.jwt()->>'aal' is distinct from 'aal2' then raise insufficient_privilege; end if;
        perform finperz_privado.contexto_actor();
      end; $$`,
    comprobar: async (tx) => {
      await comoAsistenteSql(tx);
      await comoRolDePrueba(tx, 'finperz_aprobador');
      await expect(tx.savepoint((sp) => sp`select public.aprobar_cierre(${randomUUID()}::uuid, ${noviembreId}::uuid,
        'Diferencia inventada')`)).rejects.toMatchObject({ code: '42501', constraint_name: 'cierre_actor_persona' });
    },
    falla: 'promise resolved',
  },
  {
    nombre: 'la base impide cambiar la llave a una credencial cuyo creador es dueño',
    quitar: (tx) => tx`alter table public.libros disable trigger libros_llave_ia_solo_dueno`,
    comprobar: async (tx) => {
      await comoAsistenteSql(tx);
      await tx`reset role`;
      await expect(tx.savepoint((sp) => sp`update public.libros set llave_ia = 'modo_aprobacion' where id = ${cafe.libro}`))
        .rejects.toMatchObject({ code: '42501', constraint_name: 'llave_ia_solo_dueno' });
    },
    falla: 'promise resolved',
  },
  {
    nombre: 'la base impide que la credencial apruebe una regla',
    quitar: (tx) => tx`alter table public.reglas disable trigger reglas_aprobadas_por_persona`,
    comprobar: async (tx) => {
      await comoAsistenteSql(tx);
      await tx`reset role`;
      await expect(tx.savepoint((sp) => sp`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
        values (${cafe.libro}, 'regla inventada sin aprobación', ${ventas}, ${dueno.id})`))
        .rejects.toMatchObject({ code: '42501', constraint_name: 'reglas_aprobadas_por_persona' });
    },
    falla: 'promise resolved',
  },
  {
    nombre: 'el asiento propuesto por una regla tampoco afecta un mes cerrado',
    quitar: (tx) => tx`create or replace function finperz_privado.exigir_periodo_abierto(p_libro uuid, p_fecha date)
      returns void language plpgsql set search_path = '' as $$ begin return; end; $$`,
    comprobar: async (tx) => {
      await comoAsistenteSql(tx);
      await expect(tx.savepoint((sp) => comandoSql(sp, 'confirmar_propuestas', {
        libro_id: cafe.libro, propuestas: [deReglaOctubre.id],
      }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado', message: cerrada });
    },
    falla: 'promise resolved',
  },
  {
    nombre: 'la idempotencia no admite cambiar los datos del mismo pedido MCP',
    quitar: async (tx) => {
      const [{ cuerpo }] = await tx<{ cuerpo: string }[]>`select
        pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as cuerpo`;
      const mutacion = cuerpo.replace(/^ {2}if v_pedido\.operacion <> p_operacion or v_pedido\.datos <> p_datos then\n[^]*?^ {2}end if;\n/m, '');
      expect(mutacion === cuerpo).toBe(false);
      await tx.unsafe(mutacion);
    },
    comprobar: async (tx) => {
      await comoAsistenteSql(tx);
      const clave = randomUUID();
      const datos = { libro_id: cafe.libro, mes: '2027-01-01', resultado_control: 'ok' };
      await comandoSql(tx, 'preparar_cierre', datos, clave);
      await expect(tx.savepoint((sp) => comandoSql(sp, 'preparar_cierre', { ...datos, resultado_control: 'advertencia' }, clave)))
        .rejects.toMatchObject({ code: '23505' });
    },
    falla: 'promise resolved',
  },
];

test.each(protecciones)('$nombre', ({ aislar, comprobar }) => enTransaccionDePrueba(async (tx) => {
  await aislar?.(tx);
  await comprobar(tx);
}));

test.each(protecciones)('control negativo: $nombre', async ({ aislar, quitar, comprobar, falla }) => {
  await enTransaccionDePrueba(async (tx) => {
    await aislar?.(tx);
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow(falla);
  });
  await enTransaccionDePrueba(async (tx) => {
    await aislar?.(tx);
    await comprobar(tx);
  });
});

test('una membresía removida invalida la credencial en el siguiente pedido', async () => {
  await conPostgres((bd) => bd`delete from public.membresias where sujeto_id = ${cafe.id} and usuario_id = ${contador.id}`);
  expect(await delMcp('consultar_sujeto', { sujeto_id: cafe.id }, credencialContador.token)).toEqual(credencialNoValida);
  await conEstado(delApp('revocar_credencial_asistente', {
    sujeto_id: cafe.id, credencial_id: credencialContador.id,
  }, contador.token), 200);
});

test('una regla aprobada sí permite confirmar por MCP y conserva la credencial en la auditoría', async () => {
  const datos = { libro_id: cafe.libro, propuestas: [deReglaNoviembre.id] };
  const clave = randomUUID();
  const resultado = await delMcp('confirmar_propuestas', datos, credencialDueno.token, clave);
  expect(resultado).toMatchObject({ asientos: [{ propuesta_id: deReglaNoviembre.id, asiento_id: expect.any(String) }] });
  expect(await delMcp('confirmar_propuestas', datos, credencialDueno.token, clave)).toEqual(resultado);
  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, actor_tipo, canal, credencial_id from public.auditoria
      where accion = 'confirmar_propuestas' and detalle->'asientos'->0->>'asiento_id' = ${resultado.asientos[0].asiento_id}`)
      .toEqual([{ actor_id: dueno.id, actor_tipo: 'ia', canal: 'mcp', credencial_id: credencialDueno.id }]);
  });
});

test('control negativo: omitir el TOTP deja emitir la credencial con un código inválido', async () => {
  const comprobar = async () => {
    const respuesta = await crearCredencialPorRest(dueno, {
      nombre: 'Autenticador de prueba', segundo_factor: { ...dueno.segundoFactor(), codigo: dueno.codigoIncorrecto() },
    });
    await respuesta.body?.cancel();
    expect(respuesta.status).toBe(403);
  };
  await comprobar();
  const omitir = vi.spyOn(UsuarioAutenticado.prototype, 'confirmarSegundoFactor').mockResolvedValue(undefined);
  try {
    await expect(comprobar()).rejects.toThrow('expected 201 to be 403');
  } finally {
    omitir.mockRestore();
  }
  await comprobar();
});
