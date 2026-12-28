// F1-04: asientos, reversas y registro de actor, canal y aprobador. Garantías G1, G3 y G6.
// Todos los datos son inventados ("Café Ejemplo").
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { DELETE as borrarAsiento, GET as verAsiento, PATCH as editarAsiento } from '../../apps/web/app/api/v1/asientos/[id]/route';
import { POST as reversa } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { POST as crearSubcuenta } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { GET as listar, POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { PATCH as desactivarCuenta } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
import { GET as plan, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as guardarCotizacion } from '../../apps/web/app/api/v1/sujetos/[id]/cotizaciones/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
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
const cotizaciones: Record<'apertura' | 'a' | 'c', string> = { apertura: '', a: '', c: '' };
let apertura: { id: string; numero: number };
let revertido: { id: string; numero: number };

type Renglon = { cuenta: string; debe?: string; haber?: string; cotizacion?: keyof typeof cotizaciones };

function cuerpo(motivo: string, renglones: Renglon[], extra: object = {}) {
  return {
    fecha: '2026-01-05', tipo: 'manual', motivo, ...extra,
    renglones: renglones.map(({ cuenta: codigo, debe, haber, cotizacion }) => ({
      cuenta_id: cuenta(codigo),
      ...(debe === undefined ? {} : { debe }), ...(haber === undefined ? {} : { haber }),
      ...(cotizacion ? { cotizacion_id: cotizaciones[cotizacion] } : {}),
    })),
  };
}

function registrarComo(sesion: Sesion, datos: object, clave = randomUUID()) {
  return registrar(solicitud(sesion.token, `/libros/${libroId}/asientos`, 'POST', datos, clave), contexto(libroId));
}

function revertirComo(sesion: Sesion, id: string, datos: object = {}, clave = randomUUID()) {
  return reversa(solicitud(sesion.token, `/asientos/${id}/reversa`, 'POST', datos, clave), contexto(id));
}

function ver(sesion: Sesion, id: string) {
  return verAsiento(solicitud(sesion.token, `/asientos/${id}`), contexto(id));
}

async function fotografia() {
  return conPostgres((bd) => bd`
    select a.id, a.numero, a.tipo, a.motivo, a.revierte_a,
      (select jsonb_agg(jsonb_build_object('orden', r.orden, 'cuenta', r.cuenta_id, 'debe', r.debe::text, 'haber', r.haber::text)
        order by r.orden) from public.renglones r where r.asiento_id = a.id) as renglones
    from public.asientos a where a.libro_id = ${libroId} order by a.numero`);
}

async function ultimoNumero() {
  const [{ numero }] = await conPostgres((bd) => bd<{ numero: number }[]>`
    select coalesce(max(numero), 0)::int as numero from public.asientos where libro_id = ${libroId}`);
  return numero;
}

async function cotizar(fecha: string, valor: string) {
  const { id } = await conEstado(guardarCotizacion(solicitud(dueno.token, `/sujetos/${sujetoId}/cotizaciones`, 'POST', {
    origen: 'manual', fecha, valor,
  }), contexto(sujetoId)), 200);
  return id as string;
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
  const listado = await conEstado(plan(solicitud(dueno.token, `/libros/${libroId}/cuentas`), contexto(libroId)), 200);
  for (const { codigo, id } of listado) cuentas.set(codigo, id);
  const prestamoUsd = await conEstado(crearSubcuenta(solicitud(dueno.token, `/cuentas/${cuentas.get('2.1.05')}/subcuentas`, 'POST', {
    nombre: 'Préstamo en USD inventado', moneda: 'USD',
  }), contexto(cuentas.get('2.1.05')!)), 201);
  cuentas.set(prestamoUsd.codigo, prestamoUsd.id);

  const correo = `contador-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujetoId}/invitaciones`, 'POST', {
    correo,
  }), contexto(sujetoId)), 201);
  contador = await entrar(correo, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);

  cotizaciones.apertura = await cotizar('2026-01-01', '1234,56789');
  cotizaciones.a = await cotizar('2026-01-02', '1450,5');
  cotizaciones.c = await cotizar('2026-01-02', '1450,5002');
}, 60_000);

afterAll(liberarMotor);

test('Cristian carga el balance de apertura: cuadra, es el número 1 y el USD guarda su equivalente en pesos', async () => {
  const datos = cuerpo('Balance de apertura (saldos inventados)', [
    { cuenta: '1.1.01.01', debe: '150000' },
    { cuenta: '1.1.01.03', debe: '820000,50' },
    { cuenta: '1.1.06.01', debe: '310000' },
    { cuenta: '1.2.01', debe: '2400000' },
    { cuenta: '1.2.02', haber: '480000' },
    { cuenta: '2.1.01.01', haber: '230500,25' },
    { cuenta: '2.1.05.50', haber: '1000', cotizacion: 'apertura' },
    { cuenta: '3.1.01', haber: '1734932,36' },
  ], { fecha: '2026-01-01', tipo: 'apertura' });
  const clave = randomUUID();
  apertura = await conEstado(registrarComo(dueno, datos, clave), 201);
  expect(apertura).toEqual({ id: expect.any(String), numero: 1 });
  expect(await conEstado(registrarComo(dueno, datos, clave), 201)).toEqual(apertura);

  const asiento = await conEstado(ver(dueno, apertura.id), 200);
  expect(asiento).toMatchObject({
    numero: 1, fecha: '2026-01-01', tipo: 'apertura', revierte_a: null, revertido_por: null,
    registrado_por: dueno.id, actor_tipo: 'persona', canal: 'api', aprobado_por: null,
  });
  const sumar = (campo: string) => asiento.renglones.reduce((total: bigint, r: Record<string, string>) => total + BigInt(r[campo]), 0n);
  expect(sumar('debe_centavos')).toBe(368_000_050n);
  expect(sumar('haber_centavos')).toBe(368_000_050n);
  expect(asiento.renglones[6]).toMatchObject({
    codigo: '2.1.05.50', moneda: 'USD', importe_original_centavos: '100000', cotizacion_id: cotizaciones.apertura,
    cotizacion_millonesimas: '1234567890', haber_centavos: '123456789', debe_centavos: '0',
  });
  expect(asiento.renglones[0]).toMatchObject({ codigo: '1.1.01.01', moneda: 'ARS', importe_original_centavos: null, cotizacion_id: null });

  const listado = await conEstado(listar(solicitud(dueno.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200);
  expect(listado.map(({ numero }: { numero: number }) => numero)).toEqual([1]);
  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, canal, detalle->>'numero' as numero from public.auditoria
      where sujeto_id = ${sujetoId} and accion = 'registrar_asiento'`).toEqual([{ actor_id: dueno.id, canal: 'api', numero: '1' }]);
  });
});

test('ningún asiento antes del arranque del libro y una sola apertura vigente, con la fecha de arranque', async () => {
  const antes = await fotografia();
  const anterior = { error: 'La fecha es anterior al inicio del libro (01/01/2026)' };
  expect(await conEstado(registrarComo(dueno, cuerpo('Gasto inventado de 2025', [
    { cuenta: '5.3.07', debe: '10' }, { cuenta: '1.1.01.01', haber: '10' },
  ], { fecha: '2025-06-30' })), 400)).toEqual(anterior);
  expect(await conEstado(revertirComo(dueno, apertura.id, { fecha: '2025-12-31' }), 400)).toEqual(anterior);

  const datos = (fecha: string) => cuerpo('Balance de apertura (saldos inventados)', [
    { cuenta: '1.1.01.01', debe: '150000' }, { cuenta: '3.1.01', haber: '150000' },
  ], { fecha, tipo: 'apertura' });
  expect(await conEstado(registrarComo(dueno, datos('2026-01-01')), 409)).toEqual({
    error: `El libro ya tiene un asiento de apertura (n.º ${apertura.numero}). Para corregirlo, revertilo primero`,
  });
  expect(await conEstado(registrarComo(dueno, datos('2026-01-02')), 400)).toEqual({
    error: 'La apertura va con la fecha de inicio del libro (01/01/2026)',
  });
  expect(await fotografia()).toEqual(antes);

  // Revertida la apertura, se carga otra con los mismos saldos inventados.
  const original = await conEstado(ver(dueno, apertura.id), 200);
  await conEstado(revertirComo(dueno, apertura.id, { fecha: '2026-01-01', motivo: 'Apertura con un error de ejemplo' }), 201);
  const nueva = await conEstado(registrarComo(dueno, {
    fecha: '2026-01-01', tipo: 'apertura', motivo: 'Balance de apertura corregido (saldos inventados)',
    renglones: original.renglones.map(({ cuenta_id, debe_centavos, haber_centavos, moneda, importe_original_centavos, cotizacion_id }: Record<string, string>) => {
      const centavos = moneda === 'USD' ? importe_original_centavos : debe_centavos !== '0' ? debe_centavos : haber_centavos;
      const importe = `${centavos.slice(0, -2) || '0'},${centavos.slice(-2).padStart(2, '0')}`;
      return { cuenta_id, [debe_centavos !== '0' ? 'debe' : 'haber']: importe, ...(cotizacion_id ? { cotizacion_id } : {}) };
    }),
  }), 201);
  expect(nueva.numero).toBe(antes.length + 2);
  expect(await conEstado(registrarComo(dueno, datos('2026-01-01')), 409)).toEqual({
    error: `El libro ya tiene un asiento de apertura (n.º ${nueva.numero}). Para corregirlo, revertilo primero`,
  });
  apertura = nueva;
});

test('un asiento descuadrado por $0,01 no se registra ni consume número', async () => {
  const antes = await fotografia();
  const rechazo = await conEstado(registrarComo(dueno, cuerpo('Venta inventada', [
    { cuenta: '1.1.01.01', debe: '100' }, { cuenta: '4.1.01', haber: '99,99' },
  ])), 400);
  expect(rechazo.error).toBe('El asiento no cuadra: la diferencia entre debe y haber es de 1 centavos.');
  expect(await fotografia()).toEqual(antes);

  const siguiente = await conEstado(registrarComo(dueno, cuerpo('Venta inventada', [
    { cuenta: '1.1.01.01', debe: '100' }, { cuenta: '4.1.01', haber: '100' },
  ])), 201);
  expect(siguiente.numero).toBe(antes.length + 1);
});

test('pedidos simultáneos reciben números correlativos sin saltos ni repetidos', async () => {
  const desde = await ultimoNumero();
  const respuestas = await Promise.all([1, 2, 3].map((n) => conEstado(registrarComo(dueno, cuerpo(`Venta simultánea ${n}`, [
    { cuenta: '1.1.01.01', debe: `${n}0` }, { cuenta: '4.1.01', haber: `${n}0` },
  ])), 201)));
  expect(respuestas.map(({ numero }) => numero).sort((a, b) => a - b)).toEqual([desde + 1, desde + 2, desde + 3]);
});

test('G3: un error en el renglón 11 de un asiento de 20 no deja nada registrado y la clave sigue libre', async () => {
  const renglones = (once: string): Renglon[] => [
    ...Array.from({ length: 19 }, (_, i) => ({ cuenta: i === 10 ? once : '5.3.07', debe: '100' })),
    { cuenta: '1.1.01.01', haber: '1900' },
  ];
  const antes = await fotografia();
  const clave = randomUUID();
  const rechazo = await conEstado(registrarComo(dueno, cuerpo('Gastos varios inventados', renglones('5.3')), clave), 400);
  expect(rechazo.error).toBe('Renglón 11: la cuenta no es imputable en este libro.');
  expect(await fotografia()).toEqual(antes);
  await conPostgres(async (bd) => {
    expect(await bd`select 1 from finperz_privado.claves_idempotencia where clave = ${clave}`).toHaveLength(0);
  });

  const corregido = await conEstado(registrarComo(dueno, cuerpo('Gastos varios inventados', renglones('5.3.07')), clave), 201);
  expect(corregido.numero).toBe(antes.length + 1);
  expect((await conEstado(ver(dueno, corregido.id), 200)).renglones).toHaveLength(20);
});

test('G1 por la API: editar o borrar ofrece la reversa, y un asiento se revierte una sola vez', async () => {
  revertido = await conEstado(registrarComo(dueno, cuerpo('Compra de insumos (ejemplo)', [
    { cuenta: '1.1.06.01', debe: '25000' }, { cuenta: '1.1.01.01', haber: '25000' },
  ])), 201);
  const antes = await fotografia();
  const pedido = (metodo: string) => solicitud(dueno.token, `/asientos/${revertido.id}`, metodo, { motivo: 'Otro' });
  for (const respuesta of [editarAsiento(pedido('PATCH'), contexto(revertido.id)), borrarAsiento(pedido('DELETE'), contexto(revertido.id))]) {
    expect(await conEstado(respuesta, 409)).toEqual({
      error: 'Un asiento registrado no se edita ni se borra. Para corregirlo, registrá su reversa.',
    });
  }
  expect(await fotografia()).toEqual(antes);

  await conEstado(revertirComo(dueno, revertido.id, { fecha: '2026-01-04' }), 400);
  const clave = randomUUID();
  const datos = { fecha: '2026-01-10', motivo: 'La compra se cargó dos veces' };
  const contra = await conEstado(revertirComo(dueno, revertido.id, datos, clave), 201);
  expect(await conEstado(revertirComo(dueno, revertido.id, datos, clave), 201)).toEqual(contra);
  expect(contra.numero).toBe(antes.length + 1);

  const original = await conEstado(ver(dueno, revertido.id), 200);
  const espejo = await conEstado(ver(dueno, contra.id), 200);
  expect(original.revertido_por).toBe(contra.id);
  expect(espejo).toMatchObject({ tipo: 'reversa', revierte_a: revertido.id, fecha: '2026-01-10', motivo: datos.motivo, registrado_por: dueno.id });
  expect(espejo.renglones.map(({ codigo, debe_centavos, haber_centavos }: Record<string, string>) => [codigo, debe_centavos, haber_centavos]))
    .toEqual(original.renglones.map(({ codigo, debe_centavos, haber_centavos }: Record<string, string>) => [codigo, haber_centavos, debe_centavos]));

  expect(await conEstado(revertirComo(dueno, revertido.id), 409))
    .toEqual({ error: `El asiento ${revertido.numero} ya se revirtió con el asiento ${contra.numero}.` });
  expect(await conEstado(revertirComo(dueno, contra.id), 409))
    .toEqual({ error: 'Una reversa no se revierte. Registrá un asiento nuevo con la corrección.' });
  expect((await conEstado(editarAsiento(pedido('PATCH'), contexto(revertido.id)), 409)).error).toContain('ya se revirtió');
});

test('dos reversas simultáneas del mismo asiento dejan una sola', async () => {
  const asiento = await conEstado(registrarComo(dueno, cuerpo('Pago inventado', [
    { cuenta: '2.1.01.01', debe: '500' }, { cuenta: '1.1.01.01', haber: '500' },
  ])), 201);
  const respuestas = await Promise.all([1, 2].map(() => revertirComo(dueno, asiento.id, { fecha: '2026-01-06' })));
  expect(respuestas.map(({ status }) => status).sort()).toEqual([201, 409]);
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.asientos where revierte_a = ${asiento.id}`).toHaveLength(1);
  });
});

test('sin permiso no se registra ni se revierte: contador con "ver" y usuario de otro negocio', async () => {
  const antes = await fotografia();
  const datos = cuerpo('Intento sin permiso', [{ cuenta: '1.1.01.01', debe: '1' }, { cuenta: '3.1.01', haber: '1' }]);
  await conEstado(registrarComo(contador, datos), 403);
  await conEstado(revertirComo(contador, apertura.id), 403);
  await conEstado(listar(solicitud(contador.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200);

  await conEstado(registrarComo(tercero, datos), 403);
  await conEstado(revertirComo(tercero, apertura.id), 404);
  await conEstado(ver(tercero, apertura.id), 404);
  await conEstado(editarAsiento(solicitud(tercero.token, `/asientos/${apertura.id}`, 'PATCH', {}), contexto(apertura.id)), 404);
  await conEstado(listar(solicitud(tercero.token, `/libros/${libroId}/asientos`), contexto(libroId)), 404);
  expect(await fotografia()).toEqual(antes);
});

test('importes: texto con coma decimal y hasta dos decimales; sin flotantes', async () => {
  const intento = (debe: unknown) => registrarComo(dueno, {
    ...cuerpo('Importe mal escrito', [{ cuenta: '1.1.01.01', haber: '15' }]),
    renglones: [{ cuenta_id: cuenta('5.3.07'), debe }, { cuenta_id: cuenta('1.1.01.01'), haber: '15' }],
  });
  await conEstado(intento(15), 400);
  expect(await conEstado(intento('1.500,00'), 400)).toEqual({ error: 'Renglón 1: Usá coma para los decimales, sin puntos de miles' });
  expect(await conEstado(intento('15,005'), 400)).toEqual({ error: 'Renglón 1: Ingresá el importe con hasta dos decimales.' });
  expect(await conEstado(intento('0'), 400)).toEqual({ error: 'Renglón 1: El importe tiene que ser mayor que cero.' });
});

test('redondeo: 1 centavo de varios renglones en USD a la misma cotización va a 5.6.02; otras diferencias se rechazan', async () => {
  const registrado = await conEstado(registrarComo(dueno, cuerpo('Reagrupación de cuotas en USD (ejemplo)', [
    { cuenta: '2.1.05.50', debe: '10,01', cotizacion: 'a' },
    { cuenta: '2.1.05.50', debe: '10,01', cotizacion: 'a' },
    { cuenta: '2.1.05.50', haber: '20,02', cotizacion: 'a' },
  ])), 201);
  const { renglones } = await conEstado(ver(dueno, registrado.id), 200);
  expect(renglones.map(({ orden, codigo, debe_centavos, haber_centavos, importe_original_centavos }: Record<string, string>) => [
    orden, codigo, debe_centavos, haber_centavos, importe_original_centavos,
  ])).toEqual([
    [1, '2.1.05.50', '1451951', '0', '1001'],
    [2, '2.1.05.50', '1451951', '0', '1001'],
    [3, '2.1.05.50', '0', '2903901', '2002'],
    [4, '5.6.02', '0', '1', null],
  ]);

  const antes = await fotografia();
  const rechazos: [string, Renglon[]][] = [
    ['otra cotización en un renglón', [
      { cuenta: '2.1.05.50', debe: '10,01', cotizacion: 'a' }, { cuenta: '2.1.05.50', debe: '10,01', cotizacion: 'a' },
      { cuenta: '2.1.05.50', haber: '20,02', cotizacion: 'c' },
    ]],
    ['2 centavos', [
      ...Array.from({ length: 4 }, () => ({ cuenta: '2.1.05.50', debe: '10,01', cotizacion: 'a' as const })),
      { cuenta: '2.1.05.50', haber: '40,04', cotizacion: 'a' },
    ]],
    ['los pesos no cuadran', [
      { cuenta: '2.1.05.50', debe: '10', cotizacion: 'a' }, { cuenta: '2.1.05.50', haber: '10', cotizacion: 'a' },
      { cuenta: '1.1.01.01', debe: '0,01' },
    ]],
    ['un solo renglón convertido', [
      { cuenta: '2.1.05.50', debe: '10,01', cotizacion: 'a' }, { cuenta: '1.1.01.01', haber: '14519,50' },
    ]],
  ];
  for (const [caso, renglones] of rechazos) {
    const { error } = await conEstado(registrarComo(dueno, cuerpo(`Caso inventado: ${caso}`, renglones)), 400);
    expect(error, caso).toMatch(/^El asiento no cuadra: la diferencia entre debe y haber es de -?[12] centavos\.$/);
  }
  expect(await fotografia()).toEqual(antes);

  const sinCotizacion = await conEstado(registrarComo(dueno, cuerpo('USD sin cotización', [
    { cuenta: '2.1.05.50', debe: '10' }, { cuenta: '1.1.01.01', haber: '14505' },
  ])), 400);
  expect(sinCotizacion.error).toBe('Renglón 1: la cuenta 2.1.05.50 está en USD y lleva la cotización usada de este sujeto.');
});

test('desactivar una cuenta con saldo se rechaza; con saldo cero se desactiva y deja de recibir renglones', async () => {
  const ruta = (codigo: string) => {
    const id = cuenta(codigo);
    return desactivarCuenta(solicitud(dueno.token, `/libros/${libroId}/cuentas/${id}`, 'PATCH'), {
      params: Promise.resolve({ id: libroId, cuentaId: id }),
    });
  };
  const mensaje = { error: 'La cuenta tiene saldo distinto de cero. Dejala en cero antes de desactivarla.' };
  expect(await conEstado(ruta('1.2.01'), 409)).toEqual(mensaje);
  expect(await conEstado(ruta('2.1.05.50'), 409)).toEqual(mensaje);

  // 1.1.05.01 es del plan base y el motor la busca por rol: ya no se desactiva. Se usa Cajas de locales, activo sin rol.
  const adelanto = await conEstado(registrarComo(dueno, cuerpo('Adelanto inventado', [
    { cuenta: '1.1.01.04', debe: '500' }, { cuenta: '1.1.01.01', haber: '500' },
  ])), 201);
  expect(await conEstado(ruta('1.1.01.04'), 409)).toEqual(mensaje);
  await conEstado(revertirComo(dueno, adelanto.id, { fecha: '2026-01-05' }), 201);
  await conEstado(ruta('1.1.01.04'), 200);

  expect(await conEstado(registrarComo(dueno, cuerpo('Adelanto inventado', [
    { cuenta: '1.1.01.04', debe: '500' }, { cuenta: '1.1.01.01', haber: '500' },
  ])), 400)).toEqual({ error: 'Renglón 1: la cuenta 1.1.01.04 está desactivada.' });
});

test('cada asiento muestra quién lo hizo y por qué canal; si vino de la IA, qué persona lo aprobó', async () => {
  const permisos = (lista: string[]) => conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujetoId}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: lista,
  }), contexto(sujetoId)), 200);
  await permisos(['confirmar_propuestas']);
  const propio = await conEstado(registrarComo(contador, cuerpo('Carga del contador sin fecha (ejemplo)', [
    { cuenta: '5.3.07', debe: '30' }, { cuenta: '1.1.01.01', haber: '30' },
  ], { fecha: undefined })), 201);
  expect(await conEstado(ver(dueno, propio.id), 200)).toMatchObject({
    fecha: hoyEnArgentina(), registrado_por: contador.id, actor_tipo: 'persona', canal: 'api', aprobado_por: null,
  });

  // La confirmación de propuestas llega en F1-06. Acá se graba como lo hará esa ficha: la IA
  // preparó el asiento en nombre del dueño por MCP y el contador habilitado lo aprobó.
  const id = await conPostgres((bd) => bd.begin(async (tx) => {
    const [asiento] = await tx<{ id: string }[]>`insert into public.asientos
      (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
      values (${libroId}, '2026-01-07', 'manual', 'Propuesta de la IA aprobada (ejemplo)', ${dueno.id}, 'ia', 'mcp', ${contador.id})
      returning id`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, moneda)
      values (${asiento.id}, 1, ${cuenta('5.3.07')}, 4500, 'ARS')`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, haber, moneda)
      values (${asiento.id}, 2, ${cuenta('1.1.01.01')}, 4500, 'ARS')`;
    return asiento.id;
  }));
  expect(await conEstado(ver(dueno, id), 200)).toMatchObject({
    registrado_por: dueno.id, actor_tipo: 'ia', canal: 'mcp', aprobado_por: contador.id,
  });
  await permisos(['ver']);
});

test('G1 en SQL directo: la sesión del usuario no puede escribir asientos ni renglones', async () => {
  const antes = await fotografia();
  await enTransaccionDePrueba(comprobarSinEscrituraDirecta);
  expect(await fotografia()).toEqual(antes);
});

async function rechaza(tx: TransaccionPrueba, consulta: (sp: TransaccionPrueba) => Promise<unknown>, esperado: object) {
  await expect(tx.savepoint(consulta)).rejects.toMatchObject(esperado);
}

async function comprobarSinEscrituraDirecta(tx: TransaccionPrueba) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  await rechaza(tx, (sp) => sp`update public.asientos set motivo = 'Editado' where id = ${apertura.id}`, { code: '42501' });
  await rechaza(tx, (sp) => sp`delete from public.renglones where asiento_id = ${apertura.id}`, { code: '42501' });
  await rechaza(tx, (sp) => sp`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (${libroId}, '2026-01-05', 'manual', 'Directo', ${dueno.id}, 'persona', 'api')`, { code: '42501' });
}

async function asientoNuevo(tx: TransaccionPrueba, extra: {
  actor_tipo?: string; aprobado_por?: string | null; numero?: number; fecha?: string; tipo?: string;
} = {}) {
  const [asiento] = await tx<{ id: string; numero: number }[]>`insert into public.asientos
    (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
    values (${libroId}, ${extra.numero ?? null}, ${extra.fecha ?? '2026-01-05'}, ${extra.tipo ?? 'manual'}, 'Prueba inventada', ${dueno.id},
      ${extra.actor_tipo ?? 'persona'}, 'api', ${extra.aprobado_por ?? null})
    returning id, numero`;
  return asiento;
}

function renglon(tx: TransaccionPrueba, asiento: string, orden: number, codigo: string, debe: number, haber: number) {
  return tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values (${asiento}, ${orden}, ${cuenta(codigo)}, ${debe}, ${haber}, 'ARS')`;
}

const cuadreInmediato = (tx: TransaccionPrueba) => tx`set constraints public.asientos_cuadran immediate`;
const quitarTrigger = (tabla: string, trigger: string) => (tx: TransaccionPrueba) => tx`alter table ${tx(`public.${tabla}`)} disable trigger ${tx(trigger)}`;
const quitarRestriccion = (tabla: string, restriccion: string) => (tx: TransaccionPrueba) => tx`alter table ${tx(`public.${tabla}`)} drop constraint ${tx(restriccion)}`;

// Cada protección se prueba dos veces: con la protección (verde) y sin ella (la misma comprobación tiene que fallar).
const protecciones: {
  nombre: string;
  errorSinProteccion?: string;
  quitar: (tx: TransaccionPrueba) => Promise<unknown>;
  comprobar: (tx: TransaccionPrueba) => Promise<unknown>;
}[] = [
  {
    nombre: 'G1 · la cabecera de un asiento confirmado no se edita',
    quitar: quitarTrigger('asientos', 'asientos_inmutables'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, (sp) => sp`update public.asientos set motivo = 'Editado' where id = ${apertura.id}`,
      { code: '23001', constraint_name: 'asientos_inmutables' }),
  },
  {
    nombre: 'G1 · los renglones de un asiento confirmado no se editan',
    quitar: quitarTrigger('renglones', 'renglones_inmutables'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, (sp) => sp`update public.renglones set debe = debe + 1 where asiento_id = ${apertura.id} and debe > 0`,
      { code: '23001', constraint_name: 'asientos_inmutables' }),
  },
  {
    nombre: 'G1 · un asiento confirmado no se borra',
    quitar: async (tx: TransaccionPrueba) => {
      await quitarTrigger('renglones', 'renglones_inmutables')(tx);
      await quitarTrigger('asientos', 'asientos_inmutables')(tx);
    },
    comprobar: async (tx: TransaccionPrueba) => {
      await rechaza(tx, (sp) => sp`delete from public.renglones where asiento_id = ${apertura.id}`, { code: '23001' });
      await rechaza(tx, (sp) => sp`delete from public.asientos where id = ${apertura.id}`, { code: '23001' });
    },
  },
  {
    nombre: 'G1 · no se vacían las tablas de asientos',
    quitar: async (tx: TransaccionPrueba) => {
      await quitarTrigger('asientos', 'asientos_inmutables_truncate')(tx);
      await quitarTrigger('renglones', 'renglones_inmutables_truncate')(tx);
      await quitarTrigger('renglones_dimensiones', 'renglones_dimensiones_inmutables_truncate')(tx);
      await quitarTrigger('conteos_stock', 'conteos_stock_inmutables_truncate')(tx);
    },
    // Desde F1-06 las propuestas también apuntan a los asientos: el vaciado de asientos va con cascade.
    comprobar: async (tx: TransaccionPrueba) => {
      await rechaza(tx, (sp) => sp`truncate public.renglones cascade`, { code: '23001' });
      await rechaza(tx, (sp) => sp`truncate public.asientos cascade`, { code: '23001' });
    },
  },
  {
    nombre: 'G1 · un asiento confirmado no recibe renglones nuevos, aunque cuadren',
    quitar: quitarTrigger('renglones', 'renglones_preparar'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, async (sp) => {
      await renglon(sp, apertura.id, 50, '1.1.01.01', 100, 0);
      await renglon(sp, apertura.id, 51, '3.1.01', 0, 100);
    }, { code: '23001', constraint_name: 'asientos_inmutables' }),
  },
  {
    nombre: 'G1 · la sesión del usuario no tiene permiso de escritura',
    quitar: (tx: TransaccionPrueba) => tx`grant insert, update, delete on public.asientos, public.renglones to authenticated`,
    comprobar: comprobarSinEscrituraDirecta,
  },
  {
    nombre: 'G1 · un asiento se revierte una sola vez',
    quitar: quitarRestriccion('asientos', 'asientos_una_reversa'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, (sp) => sp`insert into public.asientos
      (libro_id, fecha, tipo, motivo, revierte_a, registrado_por, actor_tipo, canal)
      values (${libroId}, '2026-01-20', 'reversa', 'Segunda reversa', ${revertido.id}, ${dueno.id}, 'persona', 'api')`,
    { code: '23505', constraint_name: 'asientos_una_reversa' }),
  },
  {
    nombre: 'numeración · la base fija el número correlativo aunque se mande otro',
    errorSinProteccion: 'to match object',
    quitar: quitarTrigger('asientos', 'asientos_preparar'),
    comprobar: async (tx: TransaccionPrueba) => {
      const esperado = (await ultimoNumeroEn(tx)) + 1;
      expect(await tx.savepoint((sp) => asientoNuevo(sp, { numero: 999 }))).toMatchObject({ numero: esperado });
    },
  },
  {
    nombre: 'G3 · un asiento descuadrado o sin renglones no se confirma',
    quitar: quitarTrigger('asientos', 'asientos_cuadran'),
    comprobar: async (tx: TransaccionPrueba) => {
      await rechaza(tx, async (sp) => {
        const { id } = await asientoNuevo(sp);
        await renglon(sp, id, 1, '1.1.01.01', 10_000, 0);
        await renglon(sp, id, 2, '4.1.01', 0, 9_999);
        await cuadreInmediato(sp);
      }, { code: '23514', constraint_name: 'asientos_cuadran' });
      await rechaza(tx, async (sp) => {
        await asientoNuevo(sp);
        await cuadreInmediato(sp);
      }, { code: '23514', constraint_name: 'asientos_cuadran' });
    },
  },
  {
    nombre: 'G3 · si el código se traga el error del renglón 11 de 20, la base rechaza el asiento a medias',
    quitar: quitarTrigger('asientos', 'asientos_cuadran'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, async (sp) => {
      const { id } = await asientoNuevo(sp);
      for (let orden = 1; orden <= 20; orden += 1) {
        const [codigo, debe, haber] = orden === 20 ? ['1.1.01.01', 0, 1_900] : [orden === 11 ? '5.3' : '5.3.07', 100, 0];
        await sp.savepoint((renglonSp) => renglon(renglonSp, id, orden, codigo, debe, haber)).catch(() => undefined);
      }
      expect(await sp`select 1 from public.renglones where asiento_id = ${id}`).toHaveLength(19);
      await cuadreInmediato(sp);
    }, { code: '23514', constraint_name: 'asientos_cuadran' }),
  },
  {
    nombre: 'G6 · ningún importe se guarda con decimales flotantes ni numeric',
    errorSinProteccion: 'to deeply equal []',
    quitar: (tx: TransaccionPrueba) => tx`alter table public.renglones add column importe_flotante double precision`,
    comprobar: async (tx: TransaccionPrueba) => {
      expect(await tx`select table_name, column_name, data_type from information_schema.columns
        where table_schema = 'public' and data_type in ('real', 'double precision', 'numeric', 'money')`).toEqual([]);
      const tipos = await tx`select column_name, data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'renglones'
          and column_name in ('debe', 'haber', 'importe_original', 'cotizacion_millonesimas') order by column_name`;
      expect([...tipos]).toEqual(['cotizacion_millonesimas', 'debe', 'haber', 'importe_original']
        .map((column_name) => ({ column_name, data_type: 'bigint' })));
    },
  },
  {
    nombre: 'G6 · un renglón lleva un solo lado y sin negativos',
    quitar: async (tx: TransaccionPrueba) => {
      await quitarRestriccion('renglones', 'renglones_un_lado')(tx);
      await quitarRestriccion('renglones', 'renglones_debe_check')(tx);
    },
    comprobar: async (tx: TransaccionPrueba) => {
      const { id } = await asientoNuevo(tx);
      await rechaza(tx, (sp) => renglon(sp, id, 1, '1.1.01.01', 100, 100), { code: '23514', constraint_name: 'renglones_un_lado' });
      await rechaza(tx, (sp) => renglon(sp, id, 2, '1.1.01.01', -100, 0), { code: '23514', constraint_name: 'renglones_debe_check' });
    },
  },
  {
    nombre: 'G6 · un renglón en USD guarda importe, cotización y el equivalente exacto en pesos',
    quitar: quitarRestriccion('renglones', 'renglones_equivalente_en_pesos'),
    comprobar: async (tx: TransaccionPrueba) => {
      const { id } = await asientoNuevo(tx);
      const usd = (sp: TransaccionPrueba, orden: number, pesos: number, cotizacion: string | null) => sp`insert into public.renglones
        (asiento_id, orden, cuenta_id, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
        values (${id}, ${orden}, ${cuenta('2.1.05.50')}, ${pesos}, 'USD', 100000, ${cotizacion}, ${cotizacion && 1_234_567_890})`;
      await rechaza(tx, (sp) => usd(sp, 1, 123_456_790, cotizaciones.apertura), { code: '23514', constraint_name: 'renglones_equivalente_en_pesos' });
      await rechaza(tx, (sp) => usd(sp, 2, 123_456_789, null), { code: '23514', constraint_name: 'renglones_equivalente_en_pesos' });
      await usd(tx, 3, 123_456_789, cotizaciones.apertura);
    },
  },
  {
    nombre: 'Fecha · ningún asiento antes del arranque del libro',
    quitar: quitarTrigger('asientos', 'asientos_desde_arranque'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, (sp) => asientoNuevo(sp, { fecha: '2025-06-30' }),
      { code: '23514', constraint_name: 'asientos_desde_arranque', message: 'La fecha es anterior al inicio del libro (01/01/2026)' }),
  },
  {
    nombre: 'Apertura · una sola vigente por libro y con la fecha de arranque',
    quitar: quitarTrigger('asientos', 'asientos_regla_apertura'),
    comprobar: async (tx: TransaccionPrueba) => {
      await rechaza(tx, (sp) => asientoNuevo(sp, { tipo: 'apertura', fecha: '2026-01-01' }),
        { code: '23514', constraint_name: 'asientos_apertura_unica' });
      await rechaza(tx, (sp) => asientoNuevo(sp, { tipo: 'apertura', fecha: '2026-01-02' }),
        { code: '23514', constraint_name: 'asientos_apertura_en_arranque' });
    },
  },
  {
    nombre: 'Experto · una cuenta con saldo no se desactiva',
    quitar: quitarTrigger('cuentas', 'cuentas_saldo_cero_al_desactivar'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, (sp) => sp`update public.cuentas set activa = false where id = ${cuenta('1.2.01')}`,
      { code: '23514', constraint_name: 'cuentas_saldo_cero_al_desactivar' }),
  },
  {
    nombre: 'IA · un asiento de la IA no entra sin una persona que lo apruebe',
    quitar: quitarRestriccion('asientos', 'asientos_ia_con_aprobacion'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, (sp) => asientoNuevo(sp, { actor_tipo: 'ia' }),
      { code: '23514', constraint_name: 'asientos_ia_con_aprobacion' }),
  },
  {
    nombre: 'IA · quien aprueba tiene el permiso confirmar_propuestas',
    quitar: quitarTrigger('asientos', 'asientos_aprobador_habilitado'),
    comprobar: (tx: TransaccionPrueba) => rechaza(tx, (sp) => asientoNuevo(sp, { actor_tipo: 'ia', aprobado_por: contador.id }),
      { code: '42501' }),
  },
];

async function ultimoNumeroEn(tx: TransaccionPrueba) {
  const [{ numero }] = await tx<{ numero: number }[]>`select coalesce(max(numero), 0)::int as numero from public.asientos where libro_id = ${libroId}`;
  return numero;
}

test.each(protecciones)('$nombre', async ({ comprobar }) => {
  await enTransaccionDePrueba(comprobar);
});

test.each(protecciones)('control negativo: $nombre', async ({ quitar, comprobar, errorSinProteccion }) => {
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx), 'sin la protección, la comprobación tiene que fallar').rejects.toThrow(errorSinProteccion ?? 'promise resolved');
  });
  await enTransaccionDePrueba(comprobar);
});
