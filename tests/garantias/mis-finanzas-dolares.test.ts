// #408 · Cuentas en dólares en «Mis finanzas»: moneda propia, pesos registrados y fuera del total en pesos. Datos inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarMisFinanzas, crearCredencialAsistente, ejecutarComando, registrarAsiento, registrarCotizacion, UsuarioAutenticado,
} from '../../packages/motor/src';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as chat } from '../../apps/web/app/api/v1/mis-finanzas/chat/route';
import { conEstado, entrar, liberarMotor, prepararMotor, solicitud } from './entorno';

type CuentaBd = { id: string; nombre: string; codigo: string; rol: string | null; moneda: string; tipo: string; tipo_cuenta: string | null; imputable: boolean };

beforeAll(prepararMotor, 90_000);
afterAll(liberarMotor);

async function crearPersona(nombre: string) {
  const sesion = await entrar(`dolares-${randomUUID()}@example.com`, true);
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  const op = <T = Record<string, unknown>>(comando: Parameters<typeof ejecutarComando>[1], datos: object) =>
    ejecutarComando(actor, comando, randomUUID(), datos) as Promise<T>;
  await op('responder_vos', { nombre, profesionales: [] });
  await op('responder_finanzas', { lleva_finanzas_personales: true, cuentas_personales: [], uso_mixto: [] });
  const { libro_id, sujeto_id } = await op<{ libro_id: string; sujeto_id: string }>('inicializar_mis_finanzas', {});
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libro_id}`);
  const cuentas = await conPostgres((bd) => bd<CuentaBd[]>`
    select id, nombre, codigo, rol, moneda, tipo, tipo_cuenta, imputable from public.cuentas where libro_id = ${libro_id} order by codigo`);
  return { sesion, actor, op, libro: libro_id, sujeto: sujeto_id, cuentas };
}

const asiento = (actor: UsuarioAutenticado, libro: string, fecha: string, motivo: string, renglones: object[]) =>
  registrarAsiento(actor, randomUUID(), { libro_id: libro, fecha, tipo: 'manual', motivo, renglones }) as Promise<{ id: string }>;
const cotizar = (actor: UsuarioAutenticado, sujeto: string, fecha: string, valor: string) =>
  registrarCotizacion(actor, randomUUID(), { sujeto_id: sujeto, fecha, origen: 'manual', valor }) as Promise<{ id: string }>;

test('#408 · 1 a 6 y 8 · saldo en US$, pesos al cargar, cotización nueva, reversa, deuda y control con dólares', async () => {
  const p = await crearPersona('Persona Dólares');
  const inicial = await consultarMisFinanzas(p.actor, '2026-02');
  expect(inicial.cuentas.some((c) => c.moneda === 'USD')).toBe(false);
  expect(inicial.composicion_patrimonio.cuentas_otra_moneda).toEqual([]);
  expect(inicial.composicion_patrimonio.mostrar_control).toBe(true);

  const efectivo = p.cuentas.find((c) => c.rol === 'efectivo_personal')!;
  const patrimonio = p.cuentas.find((c) => c.rol === 'patrimonio_inicial')!;
  const banco = await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Banco en dólares', moneda: 'USD',
  });
  await asiento(p.actor, p.libro, '2026-02-01', 'Efectivo inicial inventado', [
    { cuenta_id: efectivo.id, debe: '200000,00' }, { cuenta_id: patrimonio.id, haber: '200000,00' },
  ]);
  const [cot1040, cot1100] = [await cotizar(p.actor, p.sujeto, '2026-02-10', '1040,00'), await cotizar(p.actor, p.sujeto, '2026-02-10', '1100,00')];
  await asiento(p.actor, p.libro, '2026-02-10', 'Dólares a 1.040 inventados', [
    { cuenta_id: banco.id, debe: '100,00', cotizacion_id: cot1040.id }, { cuenta_id: patrimonio.id, haber: '104000,00' },
  ]);
  const entrada50 = await asiento(p.actor, p.libro, '2026-02-10', 'Dólares a 1.100 inventados', [
    { cuenta_id: banco.id, debe: '50,00', cotizacion_id: cot1100.id }, { cuenta_id: patrimonio.id, haber: '55000,00' },
  ]);

  const estado = await consultarMisFinanzas(p.actor, '2026-02');
  expect(estado.cuentas.find((c) => c.id === banco.id)).toMatchObject({ moneda: 'USD', saldo_centavos: '15000', saldo_pesos_centavos: '15900000' });
  expect(estado.cuentas.find((c) => c.id === efectivo.id)).toMatchObject({ moneda: 'ARS', saldo_centavos: '20000000', saldo_pesos_centavos: '20000000' });
  expect(estado.composicion_patrimonio).toMatchObject({
    total_centavos: '20000000',
    cuentas_otra_moneda: [{ nombre: 'Banco en dólares', moneda: 'USD', saldo_centavos: '15000', saldo_pesos_centavos: '15900000' }],
    patrimonio_inicial_centavos: '35900000', ganancias_negocios_centavos: '0', mostrar_control: true,
  });

  // Cambiar la cotización del día no revalúa los saldos ya cargados.
  await cotizar(p.actor, p.sujeto, '2026-02-11', '1200,00');
  const trasCotizacion = await consultarMisFinanzas(p.actor, '2026-02');
  expect(trasCotizacion.cuentas.find((c) => c.id === banco.id)).toMatchObject({ saldo_centavos: '15000', saldo_pesos_centavos: '15900000' });
  expect(trasCotizacion.composicion_patrimonio).toEqual(estado.composicion_patrimonio);

  await p.op('revertir_asiento', { asiento_id: entrada50.id, fecha: '2026-02-11' });
  const trasReversa = await consultarMisFinanzas(p.actor, '2026-02');
  expect(trasReversa.cuentas.find((c) => c.id === banco.id)).toMatchObject({ saldo_centavos: '10000', saldo_pesos_centavos: '10400000' });
  expect(trasReversa.composicion_patrimonio).toMatchObject({
    total_centavos: '20000000',
    cuentas_otra_moneda: [{ nombre: 'Banco en dólares', moneda: 'USD', saldo_centavos: '10000', saldo_pesos_centavos: '10400000' }],
    patrimonio_inicial_centavos: '30400000', mostrar_control: true,
  });

  const deuda = await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'tarjetas_credito', nombre: 'Tarjeta en dólares', moneda: 'USD',
  });
  await asiento(p.actor, p.libro, '2026-02-10', 'Deuda en dólares inventada', [
    { cuenta_id: efectivo.id, debe: '22000,00' }, { cuenta_id: deuda.id, haber: '20,00', cotizacion_id: cot1100.id },
  ]);
  const conDeuda = await consultarMisFinanzas(p.actor, '2026-02');
  expect(conDeuda.cuentas.find((c) => c.id === deuda.id)).toMatchObject({
    nombre: 'Tarjeta en dólares', moneda: 'USD', saldo_centavos: '2000', saldo_pesos_centavos: '2200000', etiqueta_saldo: 'Pendiente de pago',
  });
  expect(conDeuda.composicion_patrimonio.cuentas_otra_moneda).toContainEqual({
    nombre: 'Tarjeta en dólares', moneda: 'USD', saldo_centavos: '-2000', saldo_pesos_centavos: '-2200000',
  });
  expect(conDeuda.composicion_patrimonio.total_centavos).toBe('22200000');
  expect(conDeuda.composicion_patrimonio.mostrar_control).toBe(true);
});

test('#408 · 3, 4 y 7 · efectivo en otras monedas, subcuenta, US$ 0,00 con pesos distintos de cero y control', async () => {
  const p = await crearPersona('Persona Otras Monedas');
  const baseUsd = p.cuentas.find((c) => c.tipo === 'activo' && c.moneda === 'USD' && c.rol === null && c.tipo_cuenta === null && c.imputable)!;
  const patrimonio = p.cuentas.find((c) => c.rol === 'patrimonio_inicial')!;
  const cot1000 = await cotizar(p.actor, p.sujeto, '2026-02-10', '1000,00');
  const cot1100 = await cotizar(p.actor, p.sujeto, '2026-02-10', '1100,00');
  const sub = await p.op<{ id: string; moneda: string }>('crear_cuenta', { cuenta_id: baseUsd.id, nombre: 'Caja chica en dólares' });
  expect(sub.moneda).toBe('USD');
  const movimientoSub = await asiento(p.actor, p.libro, '2026-02-10', 'Dólares en caja chica inventados', [
    { cuenta_id: sub.id, debe: '10,00', cotizacion_id: cot1000.id }, { cuenta_id: patrimonio.id, haber: '10000,00' },
  ]);

  const conSub = await consultarMisFinanzas(p.actor, '2026-02');
  expect(conSub.cuentas.find((c) => c.id === sub.id)).toMatchObject({ grupo: 'efectivo', moneda: 'USD', saldo_centavos: '1000', saldo_pesos_centavos: '1000000' });
  expect(conSub.composicion_patrimonio).toMatchObject({
    total_centavos: '0',
    cuentas_otra_moneda: [{ nombre: 'Caja chica en dólares', moneda: 'USD', saldo_centavos: '1000', saldo_pesos_centavos: '1000000' }],
    patrimonio_inicial_centavos: '1000000', mostrar_control: true,
  });

  await p.op('revertir_asiento', { asiento_id: movimientoSub.id, fecha: '2026-02-11' });
  const sinSaldo = await consultarMisFinanzas(p.actor, '2026-02');
  expect(sinSaldo.cuentas.some((c) => c.moneda === 'USD')).toBe(false);
  expect(sinSaldo.composicion_patrimonio.cuentas_otra_moneda).toEqual([]);
  expect(sinSaldo.composicion_patrimonio.mostrar_control).toBe(true);

  const banco = await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Banco con diferencia', moneda: 'USD',
  });
  await asiento(p.actor, p.libro, '2026-02-10', 'Entrada a 1.000 inventada', [
    { cuenta_id: banco.id, debe: '100,00', cotizacion_id: cot1000.id }, { cuenta_id: patrimonio.id, haber: '100000,00' },
  ]);
  await asiento(p.actor, p.libro, '2026-02-10', 'Salida a 1.100 inventada', [
    { cuenta_id: patrimonio.id, debe: '110000,00' }, { cuenta_id: banco.id, haber: '100,00', cotizacion_id: cot1100.id },
  ]);
  const cero = await consultarMisFinanzas(p.actor, '2026-02');
  expect(cero.cuentas.find((c) => c.id === banco.id)).toMatchObject({ moneda: 'USD', saldo_centavos: '0', saldo_pesos_centavos: '-1000000' });
  expect(cero.composicion_patrimonio).toMatchObject({
    total_centavos: '0',
    cuentas_otra_moneda: [{ nombre: 'Banco con diferencia', moneda: 'USD', saldo_centavos: '0', saldo_pesos_centavos: '-1000000' }],
    patrimonio_inicial_centavos: '-1000000', mostrar_control: true,
  });
});

test('#408 · cuenta en pesos sin rol ni tipo_cuenta no suma tarjeta; pasivo en dólares sin tipo_cuenta dice «Saldo a pagar» y resta', async () => {
  const p = await crearPersona('Persona Sin Tipo');
  const efectivo = p.cuentas.find((c) => c.rol === 'efectivo_personal')!;
  const patrimonio = p.cuentas.find((c) => c.rol === 'patrimonio_inicial')!;
  const sinTipo = p.cuentas.find((c) => c.tipo === 'activo' && c.rol === null && c.tipo_cuenta === null && c.imputable)!;
  const rubroPasivo = p.cuentas.find((c) => c.codigo === '2.1.06')!;

  await conPostgres((bd) => bd`update public.cuentas set moneda = 'ARS' where id = ${sinTipo.id}`);
  await asiento(p.actor, p.libro, '2026-02-01', 'Pesos en cuenta sin rol inventados', [
    { cuenta_id: sinTipo.id, debe: '500000,00' }, { cuenta_id: patrimonio.id, haber: '500000,00' },
  ]);
  const conPesos = await consultarMisFinanzas(p.actor, '2026-02');
  expect(conPesos.cuentas.some((c) => c.id === sinTipo.id)).toBe(false);

  const deuda = await conPostgres(async (bd) => (await bd<{ id: string }[]>`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    values (${p.libro}, ${rubroPasivo.id}, '2.1.06.90', 'Deuda en dólares sin tipo', 'pasivo', 'acreedora', 'USD')
    returning id`)[0]);
  const cot1100 = await cotizar(p.actor, p.sujeto, '2026-02-10', '1100,00');
  await asiento(p.actor, p.libro, '2026-02-10', 'Deuda en dólares inventada', [
    { cuenta_id: efectivo.id, debe: '110000,00' }, { cuenta_id: deuda.id, haber: '100,00', cotizacion_id: cot1100.id },
  ]);
  const estado = await consultarMisFinanzas(p.actor, '2026-02');
  expect(estado.cuentas.find((c) => c.id === deuda.id)).toMatchObject({
    grupo: 'efectivo', tipo: 'pasivo', moneda: 'USD', saldo_centavos: '10000', saldo_pesos_centavos: '11000000',
    etiqueta_saldo: 'Saldo a pagar',
  });
  expect(estado.composicion_patrimonio.cuentas_otra_moneda).toEqual([{
    nombre: 'Deuda en dólares sin tipo', moneda: 'USD', saldo_centavos: '-10000', saldo_pesos_centavos: '-11000000',
  }]);
  expect(estado.composicion_patrimonio).toMatchObject({
    total_centavos: '61000000', patrimonio_inicial_centavos: '50000000', mostrar_control: true,
  });
});


async function llamarMcp(token: string, tool: string, args: Record<string, unknown>) {
  const respuesta = await mcp(new Request('http://finperz.local/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args },
    }),
  }));
  const texto = await respuesta.text();
  const linea = texto.split('\n').find((l) => l.startsWith('data: '));
  const json = linea ? JSON.parse(linea.slice(6)) : JSON.parse(texto);
  return {
    status: respuesta.status,
    resultado: json.result as {
      isError?: boolean;
      structuredContent?: { error?: string; estado?: number; id?: string };
      content?: { text: string }[];
    } | undefined,
  };
}

type PropuestaChat = {
  id: string; estado: string; tipo_movimiento: string; monto_centavos: string;
  cuenta_origen_id: string | null; cuenta_destino_id: string | null;
};

const propuestasDe = (libro: string) => conPostgres((bd) => bd<PropuestaChat[]>`
  select id, estado, tipo_movimiento, monto_centavos::text, cuenta_origen_id, cuenta_destino_id
  from public.propuestas_personales where libro_id = ${libro}::uuid order by creada_en, id`);

const TEXTOS = {
  A: 'Por ahora, por chat solo se cargan movimientos en pesos y con cuentas en pesos. No armamos ninguna propuesta.',
  B: 'No sabemos qué cuenta quisiste usar. Escribí el nombre completo de una cuenta en pesos. Las cuentas en dólares todavía no se pueden usar por chat.',
};

async function personaConCuentas(nombre: string) {
  const p = await crearPersona(nombre);
  const bancoNorte = await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Banco Norte',
  });
  await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Caja Ejemplo', moneda: 'USD',
  });
  await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Banco Sur', moneda: 'USD',
  });
  await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Banco Norte dólares', moneda: 'USD',
  });
  await p.op<{ id: string }>('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'tarjetas_credito', nombre: 'Visa Dólares', moneda: 'USD',
  });
  const efectivo = p.cuentas.find((c) => c.rol === 'efectivo_personal')!;
  const superCategoria = p.cuentas.find((c) => c.nombre === 'Súper y almacén')!;
  return { ...p, bancoNorteId: bancoNorte.id, efectivoId: efectivo.id, superCategoriaId: superCategoria.id };
}

const RECHAZOS = [
  { texto: 'Gasté 10.000 en el súper con Caja Ejemplo', error: TEXTOS.A },
  { texto: 'Gasté 10.000 con Banco Norte en dólares', error: TEXTOS.A },
  { texto: 'Gasté US$ 100 en el súper con Banco Norte', error: TEXTOS.A },
  { texto: 'Pasé 10.000 de Banco Norte a Caja Ejemplo', error: TEXTOS.A },
  { texto: 'Pagué 10.000 la tarjeta desde Banco Norte', error: TEXTOS.A },
  { texto: 'Gasté 10.000 con Banco', error: TEXTOS.B },
] as const;

test('#425 · API REST: los casos 1 a 6 avisan A o B con 400 y no guardan ninguna propuesta', async () => {
  const p = await personaConCuentas('Persona Chat API');
  for (const caso of RECHAZOS) {
    const cuerpo = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
      libro_id: p.libro, texto: caso.texto, fecha: '2026-03-01',
    })), 400);
    expect(cuerpo).toEqual({ error: caso.error });
  }
  expect(await propuestasDe(p.libro)).toEqual([]);
});

test('#425 · API REST: los controles en pesos (casos 7 y 8) arman la propuesta y se confirman', async () => {
  const p = await personaConCuentas('Persona Chat API Pesos');
  const caso7 = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Gasté 10.000 en el súper con Banco Norte', fecha: '2026-03-01',
  })), 201) as { id: string };
  expect((await propuestasDe(p.libro)).find((x) => x.id === caso7.id)).toEqual({
    id: caso7.id, estado: 'pendiente', tipo_movimiento: 'gasto', monto_centavos: '1000000',
    cuenta_origen_id: p.bancoNorteId, cuenta_destino_id: p.superCategoriaId,
  });
  expect(await p.op('confirmar_propuesta_personal', { libro_id: p.libro, propuesta_id: caso7.id }))
    .toMatchObject({ estado: 'confirmada' });

  const caso8 = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Gasté 10.000 en el súper', fecha: '2026-03-02',
  })), 201) as { id: string };
  expect((await propuestasDe(p.libro)).find((x) => x.id === caso8.id)).toMatchObject({
    estado: 'pendiente', monto_centavos: '1000000',
    cuenta_origen_id: p.efectivoId, cuenta_destino_id: p.superCategoriaId,
  });
  expect(await p.op('confirmar_propuesta_personal', { libro_id: p.libro, propuesta_id: caso8.id }))
    .toMatchObject({ estado: 'confirmada' });
});

test('#425 · conector MCP: los casos 1 a 6 son error con A o B y no guardan; los controles 7 y 8 arman en pesos', async () => {
  const p = await personaConCuentas('Persona Chat MCP');
  const cred = await crearCredencialAsistente(p.actor, randomUUID(), {
    sujeto_id: p.sujeto, nombre: 'Asistente Chat', dias: 7, segundo_factor: p.sesion.segundoFactor(),
  });
  if (!('token' in cred)) throw new Error('Se esperaba el token de la credencial MCP.');
  for (const caso of RECHAZOS) {
    const r = await llamarMcp(cred.token, 'proponer_movimiento_personal_chat', {
      clave_idempotencia: randomUUID(),
      datos: { libro_id: p.libro, texto: caso.texto, fecha: '2026-03-01' },
    });
    expect(r.status).toBe(200);
    expect(r.resultado?.isError, JSON.stringify(r)).toBe(true);
    expect(r.resultado?.structuredContent).toMatchObject({ estado: 400, error: caso.error });
  }
  expect(await propuestasDe(p.libro)).toEqual([]);

  const caso7 = await llamarMcp(cred.token, 'proponer_movimiento_personal_chat', {
    clave_idempotencia: randomUUID(),
    datos: { libro_id: p.libro, texto: 'Gasté 10.000 en el súper con Banco Norte', fecha: '2026-03-01' },
  });
  expect(caso7.resultado?.isError).not.toBe(true);
  expect((await propuestasDe(p.libro)).find((x) => x.id === caso7.resultado?.structuredContent?.id)).toMatchObject({
    estado: 'pendiente', monto_centavos: '1000000',
    cuenta_origen_id: p.bancoNorteId, cuenta_destino_id: p.superCategoriaId,
  });

  const caso8 = await llamarMcp(cred.token, 'proponer_movimiento_personal_chat', {
    clave_idempotencia: randomUUID(),
    datos: { libro_id: p.libro, texto: 'Gasté 10.000 en el súper', fecha: '2026-03-02' },
  });
  expect(caso8.resultado?.isError).not.toBe(true);
  expect((await propuestasDe(p.libro)).find((x) => x.id === caso8.resultado?.structuredContent?.id)).toMatchObject({
    estado: 'pendiente', monto_centavos: '1000000',
    cuenta_origen_id: p.efectivoId, cuenta_destino_id: p.superCategoriaId,
  });
});

test('#425 · freno de servidor: una cuenta en dólares forzada se rechaza antes de guardar por API y por MCP', async () => {
  const p = await personaConCuentas('Persona Chat Guarda');
  const cred = await crearCredencialAsistente(p.actor, randomUUID(), {
    sujeto_id: p.sujeto, nombre: 'Asistente Guarda', dias: 7, segundo_factor: p.sesion.segundoFactor(),
  });
  if (!('token' in cred)) throw new Error('Se esperaba el token de la credencial MCP.');
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'USD' where id = ${p.superCategoriaId}::uuid`);

  const cuerpo = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Gasté 10.000 en el súper', fecha: '2026-03-01',
  })), 400);
  expect(cuerpo).toEqual({ error: TEXTOS.A });
  expect(await propuestasDe(p.libro)).toEqual([]);

  const r = await llamarMcp(cred.token, 'proponer_movimiento_personal_chat', {
    clave_idempotencia: randomUUID(),
    datos: { libro_id: p.libro, texto: 'Gasté 10.000 en el súper', fecha: '2026-03-02' },
  });
  expect(r.resultado?.isError, JSON.stringify(r)).toBe(true);
  expect(r.resultado?.structuredContent).toMatchObject({ estado: 400, error: TEXTOS.A });
  expect(await propuestasDe(p.libro)).toEqual([]);
});
