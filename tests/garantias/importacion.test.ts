// F1-06: importación idempotente, bandeja de revisión, reglas y llave de la IA. Garantías G3, G4, G5 y G8.
// Todos los datos son inventados ("Café Ejemplo") y el CSV es un formato genérico de prueba.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { GET as verAsiento } from '../../apps/web/app/api/v1/asientos/[id]/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { GET as listarAsientos } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as plan, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importar } from '../../apps/web/app/api/v1/libros/[id]/importaciones/route';
import { PATCH as cambiarLlave } from '../../apps/web/app/api/v1/libros/[id]/llave-ia/route';
import { POST as confirmar } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { PATCH as corregir } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

let dueno: Sesion;
let contador: Sesion;
let tercero: Sesion;
let sujetoId: string;
let libroId: string;
const cuentas = new Map<string, string>();
const cuenta = (codigo: string): string => cuentas.get(codigo) ?? codigo;

// Fijados por el recorrido para la matriz de protecciones del final.
let importacionMarzo: string;
let propuestaConfirmada: string;
let propuestaReglaPendiente: string;
let propuestaCorregidaPendiente: string;

type Fila = [fecha: string, concepto: string, importe: string];
type Propuesta = Record<string, string | null> & { id: string; concepto: string };

function centavos(texto: string) {
  const [, signo, enteros, decimales = ''] = /^(-?)(\d+)(?:,(\d{1,2}))?$/.exec(texto)!;
  const valor = BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, '0'));
  return signo ? -valor : valor;
}

function enTexto(valor: bigint) {
  const absoluto = valor < 0n ? -valor : valor;
  return `${valor < 0n ? '-' : ''}${absoluto / 100n},${String(absoluto % 100n).padStart(2, '0')}`;
}

function csv(filas: Fila[]) {
  const suma = filas.reduce((total, [, , importe]) => total + centavos(importe), 0n);
  return ['fecha;concepto;importe', ...filas.map((fila) => fila.join(';')), `fin;${filas.length};${enTexto(suma)}`].join('\n') + '\n';
}

function importarComo(sesion: Sesion, contenido: string, clave = randomUUID(), origen = '1.1.01.01') {
  return importar(solicitud(sesion.token, `/libros/${libroId}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: cuenta(origen), nombre_archivo: 'caja-inventada.csv', contenido,
  }, clave), contexto(libroId));
}

async function pendientes(sesion = dueno): Promise<Propuesta[]> {
  return conEstado(bandeja(solicitud(sesion.token, `/libros/${libroId}/propuestas?estado=pendiente`), contexto(libroId)), 200);
}

function porConcepto(lista: Propuesta[], concepto: string) {
  const propuesta = lista.find((p) => p.concepto === concepto);
  if (!propuesta) throw new Error(`No está la propuesta "${concepto}".`);
  return propuesta;
}

function corregirComo(sesion: Sesion, id: string, cuentaCodigo: string, ensenar_regla?: string) {
  return corregir(solicitud(sesion.token, `/propuestas/${id}`, 'PATCH', {
    contrapartida_id: cuenta(cuentaCodigo), ...(ensenar_regla ? { ensenar_regla } : {}),
  }), contexto(id));
}

function confirmarComo(sesion: Sesion, ids: string[], clave = randomUUID()) {
  return confirmar(solicitud(sesion.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', { propuestas: ids }, clave),
    contexto(libroId));
}

function llaveComo(sesion: Sesion, modo: string) {
  return cambiarLlave(solicitud(sesion.token, `/libros/${libroId}/llave-ia`, 'PATCH', { modo }), contexto(libroId));
}

async function sesionIa(sesion: Sesion): Promise<Sesion> {
  // Auth local firma la sesión del mismo usuario con actor_tipo = 'ia' en los metadatos administrados.
  return conPostgres(async (bd) => {
    await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"ia"}'::jsonb where id = ${sesion.id}`;
    try {
      return { ...sesion, token: await sesion.renovarToken() };
    } finally {
      await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"persona"}'::jsonb where id = ${sesion.id}`;
    }
  });
}

async function fotografia() {
  return conPostgres(async (bd) => {
    const [conteo] = await bd`select
      (select count(*)::int from public.importaciones where libro_id = ${libroId}) as importaciones,
      (select count(*)::int from public.propuestas where libro_id = ${libroId}) as propuestas,
      (select count(*)::int from public.propuestas where libro_id = ${libroId} and asiento_id is not null) as confirmadas,
      (select count(*)::int from public.reglas where libro_id = ${libroId}) as reglas,
      (select count(*)::int from public.asientos where libro_id = ${libroId}) as asientos,
      (select count(*)::int from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libroId}) as renglones`;
    return conteo;
  });
}

function permisosContador(permisos: string[]) {
  return conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujetoId}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos,
  }), contexto(sujetoId)), 200);
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-${randomUUID()}@example.com`, true);
  tercero = await entrar(`tercero-${randomUUID()}@example.com`, true);
  ({ id: sujetoId } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
  })), 201));
  const detalle = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200);
  libroId = detalle.libros.find(({ nombre }: { nombre: string }) => nombre === 'Negocio').id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libroId}/cuentas`, 'POST'), contexto(libroId)), 201);
  for (const { codigo, id } of await conEstado(plan(solicitud(dueno.token, `/libros/${libroId}/cuentas`), contexto(libroId)), 200)) {
    cuentas.set(codigo, id);
  }
  const correo = `contador-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujetoId}/invitaciones`, 'POST', {
    correo,
  }), contexto(sujetoId)), 201);
  contador = await entrar(correo, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
}, 60_000);

afterAll(liberarMotor);

const archivoMarzo = csv([
  ['02/03/2026', 'Venta salón mañana', '15000,50'],
  ['02/03/2026', 'Compra insumos verdulería', '-3200'],
  ['03/03/2026', 'Comisión tarjeta', '-450,25'],
  ['03/03/2026', 'Venta salón tarde', '9800'],
]);

test('Cristian importa el CSV de caja: quedan propuestas pendientes y nada entra al mayor', async () => {
  const antes = await fotografia();
  const clave = randomUUID();
  const respuesta = await conEstado(importarComo(dueno, archivoMarzo, clave), 201);
  expect(respuesta).toEqual({ id: expect.any(String), propuestas: 4, clasificadas: 0, repetida: false });
  importacionMarzo = respuesta.id;
  expect(await conEstado(importarComo(dueno, archivoMarzo, clave), 201)).toEqual(respuesta);

  const lista = await pendientes();
  expect(lista.map(({ linea, fecha, concepto, sentido, importe_centavos, contrapartida_id, estado }) => [
    linea, fecha, concepto, sentido, importe_centavos, contrapartida_id, estado,
  ])).toEqual([
    [2, '2026-03-02', 'Venta salón mañana', 'entrada', '1500050', null, 'pendiente'],
    [3, '2026-03-02', 'Compra insumos verdulería', 'salida', '320000', null, 'pendiente'],
    [4, '2026-03-03', 'Comisión tarjeta', 'salida', '45025', null, 'pendiente'],
    [5, '2026-03-03', 'Venta salón tarde', 'entrada', '980000', null, 'pendiente'],
  ]);
  expect(await fotografia()).toEqual({ ...antes, importaciones: 1, propuestas: 4 });
  expect(await conEstado(listarAsientos(solicitud(dueno.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200)).toEqual([]);

  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, actor_tipo, canal, (detalle->>'filas')::int as filas from public.auditoria
      where sujeto_id = ${sujetoId} and accion = 'importar_archivo'`)
      .toEqual([{ actor_id: dueno.id, actor_tipo: 'persona', canal: 'api', filas: 4 }]);
  });
  await conEstado(importarComo(contador, archivoMarzo), 403);
  await conEstado(importarComo(tercero, archivoMarzo), 404);
});

test('importar dos veces el mismo archivo no duplica nada y avisa, también con pedidos simultáneos', async () => {
  const antes = await fotografia();
  const repetida = await conEstado(importarComo(dueno, archivoMarzo), 201);
  expect(repetida).toEqual({
    id: importacionMarzo, propuestas: 4, repetida: true,
    aviso: expect.stringMatching(/^Este archivo ya se importó el \d{2}\/\d{2}\/\d{4}\. No se creó ninguna propuesta nueva\.$/),
  });
  expect(await fotografia()).toEqual(antes);

  const nuevo = csv([['04/03/2026', 'Venta mostrador', '1200']]);
  const respuestas = await Promise.all([1, 2].map(() => conEstado(importarComo(dueno, nuevo), 201)));
  expect(respuestas.map(({ repetida: r }) => r).sort()).toEqual([false, true]);
  expect(respuestas[0].id).toBe(respuestas[1].id);
  expect(await fotografia()).toEqual({ ...antes, importaciones: antes.importaciones + 1, propuestas: antes.propuestas + 1 });
});

test('un archivo cortado por la mitad, o con un error a mitad de camino, no deja ninguna propuesta ni asiento', async () => {
  const antes = await fotografia();
  const cortado = archivoMarzo.slice(0, archivoMarzo.indexOf('Comisión tar'));
  expect(await conEstado(importarComo(dueno, cortado), 400))
    .toEqual({ error: 'Línea 4: cada movimiento lleva fecha, concepto e importe separados por ";".' });
  const sinFinal = archivoMarzo.split('\n').slice(0, 4).join('\n');
  expect(await conEstado(importarComo(dueno, sinFinal), 400))
    .toEqual({ error: 'El archivo está incompleto: falta la línea de control "fin;cantidad;suma".' });

  // El archivo es válido, pero la fila 500 de 1000 es anterior al inicio del libro: la base la rechaza a mitad de camino.
  const filas: Fila[] = Array.from({ length: 1000 }, (_, i) => [
    i === 499 ? '31/12/2025' : '10/03/2026', `Venta inventada ${i + 1}`, '10',
  ]);
  const clave = randomUUID();
  expect(await conEstado(importarComo(dueno, csv(filas), clave), 400))
    .toEqual({ error: 'Línea 501: la fecha es anterior al inicio del libro (01/01/2026)' });
  expect(await fotografia()).toEqual(antes);
  await conPostgres(async (bd) => {
    expect(await bd`select 1 from finperz_privado.claves_idempotencia where clave = ${clave}`).toHaveLength(0);
  });
}, 30_000);

test('Cristian corrige propuestas y enseña reglas; la importación siguiente las clasifica', async () => {
  const marzo = await pendientes();
  const venta = porConcepto(marzo, 'Venta salón mañana');
  const compra = porConcepto(marzo, 'Compra insumos verdulería');
  await conEstado(corregirComo(contador, venta.id, '4.1.01', 'venta salón'), 403);
  await conEstado(corregirComo(tercero, venta.id, '4.1.01'), 404);
  expect(await conEstado(corregirComo(dueno, venta.id, '4.1.01', 'alquiler'), 400))
    .toEqual({ error: 'La regla tiene que aparecer en el concepto de la propuesta.' });
  expect(await conEstado(corregirComo(dueno, venta.id, '4.1'), 400))
    .toEqual({ error: 'La cuenta tiene que ser imputable, activa y en pesos en este libro.' });

  const reglaVenta = await conEstado(corregirComo(dueno, venta.id, '4.1.01', 'Venta Salón'), 200);
  expect(reglaVenta).toEqual({ id: venta.id, regla_id: expect.any(String), vista_previa: expect.objectContaining({ cantidad: 1 }) });
  await conEstado(corregirComo(dueno, compra.id, '1.1.06.01', 'insumos'), 200);
  await conEstado(corregirComo(dueno, porConcepto(marzo, 'Comisión tarjeta').id, '5.3.05'), 200);

  const abril = await conEstado(importarComo(dueno, csv([
    ['01/04/2026', 'Venta salón mañana', '17000'],
    ['01/04/2026', 'Compra insumos almacén', '-2100,40'],
    ['02/04/2026', 'Pago alquiler local', '-90000'],
  ])), 201);
  expect(abril).toMatchObject({ propuestas: 3, clasificadas: 2, repetida: false });
  const clasificadas = (await pendientes()).filter((p) => p.importacion_id === abril.id);
  expect(clasificadas.map(({ concepto, contrapartida_codigo, regla_patron, regla_aprobada_por }) => [
    concepto, contrapartida_codigo, regla_patron, regla_aprobada_por,
  ])).toEqual([
    ['Venta salón mañana', '4.1.01', 'venta salón', dueno.id],
    ['Compra insumos almacén', '1.1.06.01', 'insumos', dueno.id],
    ['Pago alquiler local', null, null, null],
  ]);
  await conPostgres(async (bd) => {
    expect(await bd`select count(*)::int as n from public.auditoria where sujeto_id = ${sujetoId} and accion = 'corregir_propuesta'`)
      .toEqual([{ n: 3 }]);
  });
});

test('con la llave en modo aprobación confirma una persona con permiso, de a una o en lote; la IA no', async () => {
  await conPostgres(async (bd) => {
    expect(await bd`select llave_ia from public.libros where id = ${libroId}`).toEqual([{ llave_ia: 'modo_aprobacion' }]);
  });
  const marzo = (await pendientes()).filter((p) => p.importacion_id === importacionMarzo);
  const [venta, compra, comision, tarde] = ['Venta salón mañana', 'Compra insumos verdulería', 'Comisión tarjeta', 'Venta salón tarde']
    .map((concepto) => porConcepto(marzo, concepto));
  const deRegla = (await pendientes()).find((p) => p.regla_id !== null)!;

  const ia = await sesionIa(dueno);
  expect(await conEstado(confirmarComo(ia, [deRegla.id]), 403))
    .toEqual({ error: 'La llave del libro está en modo aprobación: la IA no confirma propuestas.' });
  expect(await conEstado(confirmarComo(contador, [venta.id]), 403)).toEqual({ error: 'No tenés permiso para confirmar propuestas.' });
  await conEstado(confirmarComo(tercero, [venta.id]), 404);

  const antes = await fotografia();
  const una = await conEstado(confirmarComo(dueno, [venta.id]), 201);
  expect(una).toEqual({ asientos: [{ propuesta_id: venta.id, asiento_id: expect.any(String), numero: 1 }] });
  const asiento = await conEstado(verAsiento(solicitud(dueno.token, `/asientos/${una.asientos[0].asiento_id}`),
    contexto(una.asientos[0].asiento_id)), 200);
  expect(asiento).toMatchObject({
    tipo: 'automatico', fecha: '2026-03-02', motivo: 'Venta salón mañana', registrado_por: dueno.id,
    actor_tipo: 'persona', canal: 'api', aprobado_por: null,
  });
  expect(asiento.renglones.map(({ codigo, debe_centavos, haber_centavos }: Record<string, string>) => [codigo, debe_centavos, haber_centavos]))
    .toEqual([['1.1.01.01', '1500050', '0'], ['4.1.01', '0', '1500050']]);

  // Un lote con una propuesta sin cuenta se rechaza entero (G3).
  expect(await conEstado(confirmarComo(dueno, [compra.id, comision.id, tarde.id]), 400))
    .toEqual({ error: 'La propuesta de la línea 5 no tiene cuenta. Corregila antes de confirmar.' });
  expect(await fotografia()).toEqual({ ...antes, confirmadas: antes.confirmadas + 1, asientos: antes.asientos + 1, renglones: antes.renglones + 2 });

  await conEstado(corregirComo(dueno, tarde.id, '4.1.01'), 200);
  const clave = randomUUID();
  const lote = await conEstado(confirmarComo(dueno, [tarde.id, compra.id, comision.id], clave), 201);
  expect(lote.asientos.map(({ propuesta_id, numero }: Record<string, string>) => [propuesta_id, numero]))
    .toEqual([[compra.id, 2], [comision.id, 3], [tarde.id, 4]]);
  expect(await conEstado(confirmarComo(dueno, [tarde.id, compra.id, comision.id], clave), 201)).toEqual(lote);
  expect(await conEstado(confirmarComo(dueno, [compra.id]), 409)).toEqual({ error: 'La propuesta de la línea 3 ya está confirmada.' });
  propuestaConfirmada = compra.id;

  await permisosContador(['ver', 'confirmar_propuestas']);
  const mostrador = (await pendientes()).find((p) => p.concepto === 'Venta mostrador')!;
  await conEstado(corregirComo(contador, mostrador.id, '4.1.01'), 200);
  await conEstado(confirmarComo(contador, [mostrador.id]), 201);
  await permisosContador(['ver']);
});

test('dos confirmaciones simultáneas de la misma propuesta generan un solo asiento', async () => {
  const pago = porConcepto(await pendientes(), 'Pago alquiler local');
  await conEstado(corregirComo(dueno, pago.id, '5.3.01'), 200);
  const respuestas = await Promise.all([1, 2].map(() => confirmarComo(dueno, [pago.id])));
  expect(respuestas.map(({ status }) => status).sort()).toEqual([201, 409]);
  await conPostgres(async (bd) => {
    expect(await bd`select count(*)::int as n from public.asientos where libro_id = ${libroId} and motivo = 'Pago alquiler local'`)
      .toEqual([{ n: 1 }]);
  });
});

test('con la llave prendida por el dueño, la IA confirma sola lo que sale de una regla aprobada; lo demás sigue en la bandeja', async () => {
  await permisosContador(['ver', 'confirmar_propuestas', 'aprobar_cierre']);
  expect(await conEstado(llaveComo(contador, 'reglas_aprobadas'), 403))
    .toEqual({ error: 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.' });
  const ia = await sesionIa(dueno);
  await conEstado(llaveComo(ia, 'reglas_aprobadas'), 403);
  expect(await conEstado(llaveComo(dueno, 'reglas_aprobadas'), 200)).toEqual({ libro_id: libroId, llave_ia: 'reglas_aprobadas' });

  const mayo = await conEstado(importarComo(dueno, csv([
    ['04/05/2026', 'Venta salón noche', '8000'],
    ['04/05/2026', 'Compra insumos mayorista', '-5000'],
    ['05/05/2026', 'Arreglo heladera', '-12000'],
    ['05/05/2026', 'Venta salón brunch', '6400'],
  ])), 201);
  const bandejaMayo = (await pendientes(ia)).filter((p) => p.importacion_id === mayo.id);
  const [noche, insumos, arreglo, brunch] = bandejaMayo;
  await conEstado(corregirComo(dueno, arreglo.id, '5.3.04'), 200);
  await conEstado(corregirComo(ia, brunch.id, '4.1.01'), 403);

  const sinRegla = 'La IA solo confirma propuestas que salen de una regla vigente aprobada por una persona (línea 4).';
  expect(await conEstado(confirmarComo(ia, [noche.id, arreglo.id]), 403)).toEqual({ error: sinRegla });
  expect(await conEstado(confirmarComo(ia, [arreglo.id]), 403)).toEqual({ error: sinRegla });
  const iaContador = await sesionIa(contador);
  await permisosContador(['ver']);
  expect(await conEstado(confirmarComo(iaContador, [noche.id]), 403)).toEqual({ error: 'No tenés permiso para confirmar propuestas.' });

  const confirmadas = await conEstado(confirmarComo(ia, [noche.id, insumos.id]), 201);
  expect(confirmadas.asientos).toHaveLength(2);
  for (const { asiento_id } of confirmadas.asientos) {
    expect(await conEstado(verAsiento(solicitud(dueno.token, `/asientos/${asiento_id}`), contexto(asiento_id)), 200)).toMatchObject({
      tipo: 'automatico', registrado_por: dueno.id, actor_tipo: 'ia', canal: 'api', aprobado_por: dueno.id,
    });
  }
  expect((await pendientes()).filter((p) => p.importacion_id === mayo.id).map(({ concepto }) => concepto))
    .toEqual(['Arreglo heladera', 'Venta salón brunch']);

  expect(await conEstado(llaveComo(dueno, 'modo_aprobacion'), 200)).toEqual({ libro_id: libroId, llave_ia: 'modo_aprobacion' });
  expect((await conEstado(confirmarComo(ia, [brunch.id]), 403)).error).toContain('modo aprobación');
  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, actor_tipo, detalle->>'modo' as modo from public.auditoria
      where sujeto_id = ${sujetoId} and accion = 'cambiar_llave_ia' order by id`).toEqual([
      { actor_id: dueno.id, actor_tipo: 'persona', modo: 'reglas_aprobadas' },
      { actor_id: dueno.id, actor_tipo: 'persona', modo: 'modo_aprobacion' },
    ]);
  });
  propuestaReglaPendiente = brunch.id;
  propuestaCorregidaPendiente = arreglo.id;
});

// ---------- Matriz de protecciones en la base, cada una con su control negativo ----------

async function rechaza(tx: TransaccionPrueba, consulta: (sp: TransaccionPrueba) => Promise<unknown>, esperado: object) {
  await expect(tx.savepoint(consulta)).rejects.toMatchObject(esperado);
}

// Sesión del dueño de la base con la identidad de un usuario en el JWT (simula un camino que saltea al motor).
async function conIdentidad(tx: TransaccionPrueba, sesion: Sesion, actor_tipo: string) {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({
    sub: sesion.id, role: 'authenticated', aal: 'aal2', actor_tipo, canal: 'api',
  })}, true)`;
}

function confirmarPorSQL(tx: TransaccionPrueba, ids: string[]) {
  return tx`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'confirmar_propuestas',
    ${JSON.stringify({ libro_id: libroId, propuestas: ids })}::text::jsonb)`;
}

async function prenderLlave(tx: TransaccionPrueba) {
  await conIdentidad(tx, dueno, 'persona');
  await tx`update public.libros set llave_ia = 'reglas_aprobadas' where id = ${libroId}`;
}

const quitarTrigger = (tabla: string, trigger: string) => (tx: TransaccionPrueba) =>
  tx`alter table ${tx(`public.${tabla}`)} disable trigger ${tx(trigger)}`;
const sinComprobar = (funcion: string, firma: string) => (tx: TransaccionPrueba) =>
  tx.unsafe(`create or replace function finperz_privado.${funcion}(${firma})
    returns void language plpgsql set search_path = '' as $$ begin return; end; $$`);

const protecciones: {
  nombre: string;
  errorSinProteccion?: string;
  quitar: (tx: TransaccionPrueba) => Promise<unknown>;
  comprobar: (tx: TransaccionPrueba) => Promise<unknown>;
}[] = [
  {
    nombre: 'G4 · el mismo archivo no entra dos veces en el mismo libro',
    quitar: (tx) => tx`drop index public.importaciones_huella_unica`,
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.importaciones
      (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      select libro_id, formato, huella, 'otro-nombre.csv', cuenta_origen_id, filas, importado_por, actor_tipo, canal
      from public.importaciones where id = ${importacionMarzo}`, { code: '23505', constraint_name: 'importaciones_huella_unica' }),
  },
  {
    nombre: 'G4 · una importación registrada no se cambia ni se borra',
    quitar: quitarTrigger('importaciones', 'importaciones_inmutables'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.importaciones set huella = repeat('0', 64) where id = ${importacionMarzo}`,
      { code: '23001', constraint_name: 'importaciones_inmutables' }),
  },
  {
    nombre: 'G3 · una importación a medias no se confirma',
    quitar: quitarTrigger('importaciones', 'importaciones_completas'),
    comprobar: (tx) => rechaza(tx, async (sp) => {
      const [importacion] = await sp<{ id: string }[]>`insert into public.importaciones
        (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
        values (${libroId}, 'csv_generico', ${'a'.repeat(64)}, 'a-medias.csv', ${cuenta('1.1.01.01')}, 3, ${dueno.id}, 'persona', 'api')
        returning id`;
      for (const linea of [2, 3]) {
        await sp`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id)
          values (${libroId}, ${importacion.id}, ${linea}, '2026-03-10', 'Venta inventada', 'entrada', 100, ${cuenta('1.1.01.01')})`;
      }
      await sp`set constraints public.importaciones_completas immediate`;
    }, { code: '23514', constraint_name: 'importaciones_completas' }),
  },
  {
    nombre: 'G3 · una propuesta confirmada no se cambia y ninguna propuesta se borra',
    quitar: quitarTrigger('propuestas', 'propuestas_confirmadas_inmutables'),
    comprobar: async (tx) => {
      await rechaza(tx, (sp) => sp`update public.propuestas set contrapartida_id = ${cuenta('5.3.07')} where id = ${propuestaConfirmada}`,
        { code: '23001', constraint_name: 'propuestas_confirmadas_inmutables' });
      await rechaza(tx, (sp) => sp`delete from public.propuestas where id = ${propuestaCorregidaPendiente}`,
        { code: '23001', constraint_name: 'propuestas_confirmadas_inmutables' });
    },
  },
  {
    nombre: 'G5 · confirmar exige el permiso del usuario, también cuando actúa la IA en su nombre',
    quitar: sinComprobar('exigir_permiso_confirmar', 'p_sujeto uuid'),
    comprobar: async (tx) => {
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'api' });
      await rechaza(tx, (sp) => confirmarPorSQL(sp, [propuestaCorregidaPendiente]),
        { code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
    },
  },
  {
    nombre: 'G8 · con la llave apagada la IA no confirma, aunque la propuesta salga de una regla',
    quitar: sinComprobar('exigir_llave_ia', 'p_libro uuid'),
    comprobar: async (tx) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'ia', canal: 'api' });
      await rechaza(tx, (sp) => confirmarPorSQL(sp, [propuestaReglaPendiente]), { code: '42501', constraint_name: 'ia_llave_apagada' });
    },
  },
  {
    nombre: 'G8 · con la llave prendida la IA solo confirma lo que sale de una regla vigente aprobada',
    quitar: sinComprobar('exigir_regla_aprobada', 'p_propuesta public.propuestas'),
    comprobar: async (tx) => {
      await prenderLlave(tx);
      await tx`update public.reglas set activa = false where patron = 'venta salón' and libro_id = ${libroId}`;
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'ia', canal: 'api' });
      await rechaza(tx, (sp) => confirmarPorSQL(sp, [propuestaReglaPendiente]), { code: '42501', constraint_name: 'ia_sin_regla_aprobada' });
    },
  },
  {
    nombre: 'G8 · la base vuelve a exigir la confirmación al marcar la propuesta por otro camino',
    quitar: quitarTrigger('propuestas', 'propuestas_confirmacion_g8'),
    comprobar: async (tx) => {
      const [asiento] = await tx<{ id: string }[]>`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
        values (${libroId}, '2026-05-05', 'automatico', 'Asiento suelto', ${dueno.id}, 'persona', 'api') returning id`;
      await conIdentidad(tx, dueno, 'ia');
      await rechaza(tx, (sp) => sp`update public.propuestas set asiento_id = ${asiento.id} where id = ${propuestaReglaPendiente}`,
        { code: '42501', constraint_name: 'ia_llave_apagada' });
    },
  },
  {
    nombre: 'G8 · la llave de la IA la cambia solo el dueño, como persona',
    quitar: quitarTrigger('libros', 'libros_llave_ia_solo_dueno'),
    comprobar: async (tx) => {
      for (const [sesion, actor] of [[contador, 'persona'], [dueno, 'ia']] as const) {
        await conIdentidad(tx, sesion, actor);
        await rechaza(tx, (sp) => sp`update public.libros set llave_ia = 'reglas_aprobadas' where id = ${libroId}`,
          { code: '42501', constraint_name: 'llave_ia_solo_dueno' });
      }
    },
  },
  {
    nombre: 'G8 · una regla la aprueba una persona con permiso, nunca la IA',
    quitar: quitarTrigger('reglas', 'reglas_aprobadas_por_persona'),
    comprobar: async (tx) => {
      for (const [sesion, actor] of [[dueno, 'ia'], [contador, 'persona']] as const) {
        await conIdentidad(tx, sesion, actor);
        await rechaza(tx, (sp) => sp`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
          values (${libroId}, 'heladera', ${cuenta('5.3.04')}, ${sesion.id})`,
        { code: '42501', constraint_name: 'reglas_aprobadas_por_persona' });
      }
    },
  },
  {
    nombre: 'G8 · una regla aprobada no se cambia: solo se desactiva',
    quitar: quitarTrigger('reglas', 'reglas_aprobadas_inmutables'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.reglas set contrapartida_id = ${cuenta('5.3.07')}
      where patron = 'venta salón' and libro_id = ${libroId}`, { code: '23001', constraint_name: 'reglas_aprobadas_inmutables' }),
  },
  {
    nombre: 'G5 · authenticated no escribe importaciones, propuestas ni reglas',
    errorSinProteccion: 'to deeply equal',
    quitar: (tx) => tx`grant insert, update, delete on public.importaciones, public.propuestas, public.reglas to authenticated`,
    comprobar: async (tx) => {
      expect(await tx`select bool_or(has_table_privilege('authenticated', tabla, 'INSERT, UPDATE, DELETE')) as escritura
        from unnest(array['public.importaciones', 'public.propuestas', 'public.reglas']) as tabla`).toEqual([{ escritura: false }]);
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
