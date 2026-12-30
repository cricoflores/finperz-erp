// #519 · Cerrar la caja local en Mis finanzas, salida a una persona y Libro diario en negocios con Fudo.
// Todos los datos son inventados (Café Ejemplo, Panadería Sin Fudo Ejemplo, noviembre y diciembre de 2026).
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarControlCierreFudo, crearCredencialAsistente, ejecutarComando, importarFudo,
  listarPropuestas, prepararCierre, UsuarioAutenticado,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion,
} from './entorno';
import { archivoFudo } from './mcp-agentes';

type Tx = TransaccionPrueba;
type Comando = Parameters<typeof ejecutarComando>[1];
type Negocio = {
  sesion: Sesion; actor: UsuarioAutenticado; sujeto: string; libro: string;
  c: Record<string, string>; caja: string; admin: string; dif: string; personaId: string;
};
const MENSAJE = 'La caja local se mueve solo desde Fudo y la Bandeja, o por arqueo. Para efectivo fuera de Fudo, usá Caja administración.';
const ESTRUCTURA = (fudo: boolean) => ({
  locales: { cantidad: 1, detalle: [] }, punto_venta: fudo ? 'fudo' : null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
});
const FIRMA_OP = 'finperz_privado.registrar_operacion_vinculada(jsonb,text,text)';
const FIRMA_SALIDA = 'finperz_privado.registrar_salida_persona(jsonb,text,text)';
const FIRMA_PROP = 'finperz_privado.proponer_salida_persona(jsonb,text,text)';
const FIRMA_ASIENTO = 'finperz_privado.registrar_asiento(uuid,date,text,text,jsonb,text,text)';
const enRojo = { name: 'AssertionError' };

beforeAll(prepararMotor);
afterAll(liberarMotor);

const op = <T = { id: string }>(comando: Comando, datos: object, quien: UsuarioAutenticado, clave = randomUUID()) =>
  ejecutarComando(quien, comando, clave, datos) as Promise<T>;

async function nuevoNegocio(prefijo: string, opciones: {
  nombre?: string; fudo?: boolean; personas?: string[]; abrir?: boolean; saldoCaja?: string;
} = {}): Promise<Negocio> {
  const { nombre = 'Café Ejemplo', fudo = true, personas = [], abrir = true, saldoCaja = '100000' } = opciones;
  const sesion = await entrar(`${prefijo}-${randomUUID().slice(0, 8)}@ejemplo.test`, true);
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  await op('responder_vos', { nombre: 'Titular Inventado', profesionales: [] }, actor);
  await op('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] }, actor);
  const creado = await op<{ sujeto_id: string; libro_id: string }>('responder_negocio', {
    nombre, lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
    ...(personas.length > 0 ? { personas_que_retiran: personas.map((n) => ({ nombre: n })) } : {}),
  }, actor);
  await op('guardar_estructura', { sujeto_id: creado.sujeto_id, estructura: ESTRUCTURA(fudo) }, actor);
  if (abrir) {
    await op('guardar_mapa_cobro', { libro_id: creado.libro_id }, actor);
    await op('guardar_stock_inicial', { libro_id: creado.libro_id, modo: 'total', total_centavos: '100000' }, actor);
    await op('abrir_libro', {
      libro_id: creado.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: saldoCaja }],
    }, actor);
  }
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${creado.libro_id}::uuid`);
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id]));
  const personaId = personas[0] ?? 'Persona Inventada';
  const [{ id: beneficiarioId }] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
    select ${creado.sujeto_id}::uuid, coalesce(max(orden), 0) + 1, ${personaId}
    from public.beneficiarios_retiros where sujeto_id = ${creado.sujeto_id}::uuid
    returning id`);
  return {
    sesion, actor, sujeto: creado.sujeto_id, libro: creado.libro_id, c,
    caja: c['1.1.01.01'], admin: c['1.1.01.07'], dif: c['5.6.01'], personaId: beneficiarioId,
  };
}

async function contar(tabla: 'asientos' | 'propuestas', libro: string) {
  return (await conPostgres((bd) => tabla === 'asientos'
    ? bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${libro}::uuid`
    : bd<{ n: number }[]>`select count(*)::int as n from public.propuestas where libro_id = ${libro}::uuid`))[0].n;
}

async function mutar(tx: Tx, firma: string, original: string, cambio: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, cambio));
}

async function intentarSql(tx: Tx, comando: string, datos: object, usuarioId: string) {
  await comoUsuarioSQL(tx, usuarioId, { actor_tipo: 'persona', canal: 'app' });
  try {
    const [fila] = await tx.savepoint((sp) => sp<{ respuesta: Record<string, unknown> }[]>`
      select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`);
    await tx`reset role`;
    return fila.respuesta;
  } catch (error) {
    await tx`reset role`;
    return error as Record<string, unknown>;
  }
}

async function conControlNegativo(probar: (tx: Tx) => Promise<unknown>, romper: (tx: Tx) => Promise<unknown>) {
  await enTransaccionDePrueba(probar);
  await enTransaccionDePrueba(async (tx) => {
    await romper(tx);
    await expect(probar(tx)).rejects.toMatchObject(enRojo);
  });
}

async function llamarMcp(credencial: string, tool: string, datos: object) {
  const req = new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      authorization: `Bearer ${credencial}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: tool, arguments: { sujeto_id: undefined, clave_idempotencia: randomUUID(), datos } },
    }),
  });
  const res = await mcp(req);
  const texto = await res.text();
  const linea = texto.split('\n').find((l) => l.startsWith('data: '));
  const json = linea ? JSON.parse(linea.slice(6)) : JSON.parse(texto);
  return { status: res.status, result: json.result as { isError?: boolean; content?: { text: string }[]; structuredContent?: Record<string, unknown> } };
}

test('Criterio 1: bloqueo de la caja local en Café Ejemplo con Fudo y alternativas válidas', async () => {
  const cafe = await nuevoNegocio('cc519-fudo', { personas: ['Persona D'] });

  // Mis finanzas: aporte y retiro con caja local rechazan; con Caja administración funcionan.
  const asientosAntes = await contar('asientos', cafe.libro);
  const aporteCaja = { negocio_libro_id: cafe.libro, tipo: 'aporte', monto_centavos: '500000', cuenta_negocio_id: cafe.caja, fecha: '2026-11-10' };
  await expect(op('registrar_operacion_vinculada', aporteCaja, cafe.actor))
    .rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  expect(await contar('asientos', cafe.libro)).toBe(asientosAntes);
  const aporteAdmin = await op<{ asiento_negocio_id: string }>('registrar_operacion_vinculada', {
    ...aporteCaja, cuenta_negocio_id: cafe.admin,
  }, cafe.actor);
  expect(aporteAdmin.asiento_negocio_id).toBeTruthy();
  const retiroAdmin = await op<{ asiento_negocio_id: string }>('registrar_operacion_vinculada', {
    negocio_libro_id: cafe.libro, tipo: 'retiro', monto_centavos: '100000', cuenta_negocio_id: cafe.admin, fecha: '2026-11-11',
  }, cafe.actor);
  expect(retiroAdmin.asiento_negocio_id).toBeTruthy();

  // Salida a una persona: registrar y proponer con caja local rechazan; con Caja administración funcionan.
  const salida = {
    libro_id: cafe.libro, beneficiario_retiro_id: cafe.personaId, clasificacion: 'retiro', cuenta_medio_id: cafe.caja,
    fecha: '2026-11-12', monto_centavos: '50000',
  };
  const asientosAntesSalida = await contar('asientos', cafe.libro);
  const propuestasAntes = await contar('propuestas', cafe.libro);
  await expect(op('registrar_salida_persona', salida, cafe.actor)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  await expect(op('proponer_salida_persona', salida, cafe.actor)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  expect(await contar('asientos', cafe.libro)).toBe(asientosAntesSalida);
  expect(await contar('propuestas', cafe.libro)).toBe(propuestasAntes);
  expect((await op('registrar_salida_persona', { ...salida, cuenta_medio_id: cafe.admin }, cafe.actor)).id).toBeTruthy();
  expect((await op('proponer_salida_persona', { ...salida, cuenta_medio_id: cafe.admin }, cafe.actor)).id).toBeTruthy();

  // Libro diario: asiento manual con caja local en el Debe o en el Haber rechaza; con Caja administración y 5.6.01 funciona.
  const ventas = cafe.c['4.1.01'];
  const asientosAntesManual = await contar('asientos', cafe.libro);
  const manual = (renglones: object[]) => ({ libro_id: cafe.libro, fecha: '2026-11-13', tipo: 'manual', motivo: 'Movimiento manual inventado', renglones });
  await expect(op('registrar_asiento', manual([
    { cuenta_id: cafe.caja, debe: '1000' }, { cuenta_id: ventas, haber: '1000' },
  ]), cafe.actor)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  await expect(op('registrar_asiento', manual([
    { cuenta_id: ventas, debe: '1000' }, { cuenta_id: cafe.caja, haber: '1000' },
  ]), cafe.actor)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  expect(await contar('asientos', cafe.libro)).toBe(asientosAntesManual);
  expect((await op('registrar_asiento', manual([
    { cuenta_id: cafe.admin, debe: '1000' }, { cuenta_id: cafe.dif, haber: '1000' },
  ]), cafe.actor)).id).toBeTruthy();

  // El mismo rechazo con FZ400 y caja_local_solo_fudo en la base.
  const rechazoBase = { code: 'FZ400', constraint_name: 'caja_local_solo_fudo', message: MENSAJE };
  await enTransaccionDePrueba(async (tx) => {
    expect(await intentarSql(tx, 'registrar_operacion_vinculada', aporteCaja, cafe.sesion.id)).toMatchObject(rechazoBase);
  });
  await enTransaccionDePrueba(async (tx) => {
    expect(await intentarSql(tx, 'registrar_salida_persona', salida, cafe.sesion.id)).toMatchObject(rechazoBase);
    expect(await intentarSql(tx, 'proponer_salida_persona', salida, cafe.sesion.id)).toMatchObject(rechazoBase);
  });
  await enTransaccionDePrueba(async (tx) => {
    expect(await intentarSql(tx, 'registrar_asiento', manual([
      { cuenta_id: cafe.caja, debe: '1000' }, { cuenta_id: ventas, haber: '1000' },
    ]), cafe.sesion.id)).toMatchObject(rechazoBase);
  });
}, 60_000);

test('Criterios 2 y 4: propuesta Fudo en noviembre sin punto de venta y negocio sin Fudo intacto', async () => {
  const panaderia = await nuevoNegocio('cc519-pan', { nombre: 'Panadería Sin Fudo Ejemplo', fudo: false });
  const archivo = await archivoFudo('fudo_gastos', 'gastos-inventados.xlsx', {
    Gastos: [['Id', 'Fecha', 'Estado del pago', 'Importe', 'Comentario'], ['G-1', '10/11/2026', 'Pagado', '500', 'Insumo inventado']],
    Pagos: [['Id. Gasto', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja'], ['G-1', '10/11/2026', '500', 'Efectivo', 'No']],
  });
  await importarFudo(panaderia.actor, randomUUID(), { libro_id: panaderia.libro, ...archivo });

  const datosNov = {
    negocio_libro_id: panaderia.libro, tipo: 'aporte', monto_centavos: '10000', cuenta_negocio_id: panaderia.caja, fecha: '2026-11-15',
  };
  await expect(op('registrar_operacion_vinculada', datosNov, panaderia.actor))
    .rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  const salidaNov = {
    libro_id: panaderia.libro, beneficiario_retiro_id: panaderia.personaId, clasificacion: 'retiro', cuenta_medio_id: panaderia.caja,
    fecha: '2026-11-15', monto_centavos: '10000',
  };
  await expect(op('registrar_salida_persona', salidaNov, panaderia.actor)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  await expect(op('proponer_salida_persona', salidaNov, panaderia.actor)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });
  await expect(op('registrar_asiento', {
    libro_id: panaderia.libro, fecha: '2026-11-15', tipo: 'manual', motivo: 'Carga manual inventada',
    renglones: [{ cuenta_id: panaderia.caja, debe: '100' }, { cuenta_id: panaderia.c['4.1.01'], haber: '100' }],
  }, panaderia.actor)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });

  // En diciembre, sin propuestas Fudo de ese mes, el mismo negocio sin punto de venta acepta caja local.
  expect((await op('registrar_asiento', {
    libro_id: panaderia.libro, fecha: '2026-12-10', tipo: 'manual', motivo: 'Carga manual de diciembre',
    renglones: [{ cuenta_id: panaderia.caja, debe: '100' }, { cuenta_id: panaderia.c['4.1.01'], haber: '100' }],
  }, panaderia.actor)).id).toBeTruthy();
  expect((await op<{ asiento_negocio_id: string }>('registrar_operacion_vinculada', { ...datosNov, fecha: '2026-12-10' }, panaderia.actor)).asiento_negocio_id).toBeTruthy();

  // Criterio 4: negocio sin Fudo acepta la caja local en los cuatro comandos.
  const sinFudo = await nuevoNegocio('cc519-sinfudo', { nombre: 'Panadería Sin Fudo Ejemplo', fudo: false });
  expect((await op<{ asiento_negocio_id: string }>('registrar_operacion_vinculada', {
    negocio_libro_id: sinFudo.libro, tipo: 'aporte', monto_centavos: '20000', cuenta_negocio_id: sinFudo.caja, fecha: '2026-11-15',
  }, sinFudo.actor)).asiento_negocio_id).toBeTruthy();
  const salida = {
    libro_id: sinFudo.libro, beneficiario_retiro_id: sinFudo.personaId, clasificacion: 'retiro', cuenta_medio_id: sinFudo.caja,
    fecha: '2026-11-15', monto_centavos: '10000',
  };
  expect((await op('registrar_salida_persona', salida, sinFudo.actor)).id).toBeTruthy();
  expect((await op('proponer_salida_persona', salida, sinFudo.actor)).id).toBeTruthy();
  expect((await op('registrar_asiento', {
    libro_id: sinFudo.libro, fecha: '2026-11-15', tipo: 'manual', motivo: 'Carga manual sin Fudo',
    renglones: [{ cuenta_id: sinFudo.caja, debe: '100' }, { cuenta_id: sinFudo.c['4.1.01'], haber: '100' }],
  }, sinFudo.actor)).id).toBeTruthy();
}, 60_000);

test('Criterio 3: Fudo, Bandeja, reversa, arqueo y apertura siguen moviendo la caja local', async () => {
  const cafe = await nuevoNegocio('cc519-legit', { personas: ['Persona D'] });
  await op('configurar_medio_pago', {
    libro_id: cafe.libro, nombre: 'Efectivo', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: cafe.caja,
  }, cafe.actor);
  const archivo = await archivoFudo('fudo_gastos', 'gastos-inventados.xlsx', {
    Gastos: [['Id', 'Fecha', 'Estado del pago', 'Importe', 'Comentario'], ['G-1', '14/11/2026', 'Pagado', '800', 'Insumo inventado']],
    Pagos: [['Id. Gasto', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja'], ['G-1', '14/11/2026', '800', 'Efectivo', 'Sí']],
  });
  await importarFudo(cafe.actor, randomUUID(), { libro_id: cafe.libro, ...archivo });
  const propuesta = (await listarPropuestas(cafe.actor, cafe.libro, 'pendiente'))[0];
  await op('corregir_propuesta', { propuesta_id: propuesta.id, contrapartida_id: cafe.c['5.3.02'] }, cafe.actor);
  const confirmada = await op<{ asientos: { asiento_id: string }[] }>('confirmar_propuestas', {
    libro_id: cafe.libro, propuestas: [propuesta.id],
  }, cafe.actor);
  const asientoFudo = confirmada.asientos[0].asiento_id;
  const renglones = await conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
    select c.codigo, r.debe::text as debe, r.haber::text as haber from public.renglones r
    join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = ${asientoFudo}::uuid order by r.orden`);
  expect(renglones).toEqual([
    expect.objectContaining({ codigo: '5.3.02', debe: '80000', haber: '0' }),
    expect.objectContaining({ codigo: '1.1.01.01', debe: '0', haber: '80000' }),
  ]);

  // Reversa sobre el asiento de Fudo que toca la caja local (G1).
  const reversa = await op('revertir_asiento', {
    asiento_id: asientoFudo, fecha: '2026-11-14', motivo: 'Reversa de prueba',
  }, cafe.actor);
  expect(reversa.id).toBeTruthy();

  // Arqueo con diferencia y motivo: ajusta contra la caja local y Diferencias de caja.
  const arqueo = await op<{ asiento_id: string; diferencia_centavos: string }>('registrar_arqueo_caja', {
    libro_id: cafe.libro, fecha: '2026-11-20', saldo_contado_centavos: '1000', motivo: 'Diferencia inventada',
  }, cafe.actor);
  expect(arqueo.asiento_id).toBeTruthy();
  expect(arqueo.diferencia_centavos).not.toBe('0');
  const renglonesArqueo = await conPostgres((bd) => bd<{ codigo: string }[]>`
    select c.codigo from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${arqueo.asiento_id}::uuid order by c.codigo`);
  expect(renglonesArqueo.map((r) => r.codigo)).toEqual(['1.1.01.01', '5.6.01']);
}, 60_000);

test('Criterio 3: saldo inicial con caja local y saldo inicial mezclado con noviembre cerrado', async () => {
  const cafe = await nuevoNegocio('cc519-mezcla', { saldoCaja: '100000' });

  // Noviembre cerrado con la apertura que incluyó $ 1.000 en la caja local.
  const preparado = await prepararCierre(cafe.actor, randomUUID(), {
    libro_id: cafe.libro, mes: '2026-11', resultado_control: 'ok',
  }) as { id: string };
  await aprobarCierre(cafe.actor, randomUUID(), preparado.id, { segundo_factor: cafe.sesion.segundoFactor() });

  // Diciembre: arqueo con contado $ 690 y motivo; después Debe Caja administración / Haber 5.6.01 por $ 300.
  const arqueo = await op<{ asiento_id?: string; diferencia_centavos: string }>('registrar_arqueo_caja', {
    libro_id: cafe.libro, fecha: '2026-12-10', saldo_contado_centavos: '69000',
    motivo: 'Saldo inicial: $ 300 eran de Caja administración',
  }, cafe.actor);
  expect(arqueo.diferencia_centavos).toBe('-31000');
  await op('registrar_asiento', {
    libro_id: cafe.libro, fecha: '2026-12-10', tipo: 'manual', motivo: 'Saldo inicial de Caja administración',
    renglones: [{ cuenta_id: cafe.admin, debe: '30000' }, { cuenta_id: cafe.dif, haber: '30000' }],
  }, cafe.actor);

  const saldos = await conPostgres((bd) => bd<{ cuenta: string; saldo: string }[]>`
    select cuenta_id::text as cuenta, sum(debe - haber)::text as saldo from public.renglones
    where cuenta_id in ${bd([cafe.caja, cafe.admin, cafe.dif])} group by cuenta_id`);
  expect(Object.fromEntries(saldos.map((s) => [s.cuenta, s.saldo]))).toEqual({
    [cafe.caja]: '69000', [cafe.admin]: '30000', [cafe.dif]: '1000',
  });
  const control = await consultarControlCierreFudo(cafe.actor, cafe.libro, '2026-12', 'caja');
  expect(control).toMatchObject({ estado: 'ok', libro_centavos: '69000', fudo_centavos: '69000', diferencia_centavos: '0' });
}, 60_000);

test('G7/G8: el asiento por API y la propuesta de salida por MCP se rechazan por la caja local; el asiento por MCP se rechaza por permisos (403)', async () => {
  const cafe = await nuevoNegocio('cc519-g7', { personas: ['Persona D'] });
  const asientosAntes = await contar('asientos', cafe.libro);
  const actorApi = await UsuarioAutenticado.desdeToken(cafe.sesion.token, 'api');
  const cred = await crearCredencialAsistente(cafe.actor, randomUUID(), {
    sujeto_id: cafe.sujeto, nombre: 'Asistente Caja', segundo_factor: cafe.sesion.segundoFactor(),
  }) as { token: string };

  await expect(op('registrar_asiento', {
    libro_id: cafe.libro, fecha: '2026-11-15', tipo: 'manual', motivo: 'Asiento por API',
    renglones: [{ cuenta_id: cafe.caja, debe: '100' }, { cuenta_id: cafe.c['4.1.01'], haber: '100' }],
  }, actorApi)).rejects.toMatchObject({ codigo: 'entrada', message: MENSAJE });

  const mcpAsiento = await llamarMcp(cred.token, 'registrar_asiento', {
    libro_id: cafe.libro, fecha: '2026-11-15', tipo: 'manual', motivo: 'Asiento por MCP',
    renglones: [{ cuenta_id: cafe.caja, debe: '100' }, { cuenta_id: cafe.c['4.1.01'], haber: '100' }],
  });
  expect(mcpAsiento.result.isError).toBe(true);
  expect(mcpAsiento.result.structuredContent).toMatchObject({ estado: 403 });
  expect(await contar('asientos', cafe.libro)).toBe(asientosAntes);

  const mcpPropuesta = await llamarMcp(cred.token, 'proponer_salida_persona', {
    libro_id: cafe.libro, beneficiario_retiro_id: cafe.personaId, clasificacion: 'retiro', cuenta_medio_id: cafe.caja,
    fecha: '2026-11-15', monto_centavos: '10000',
  });
  expect(mcpPropuesta.result.isError).toBe(true);
  expect(mcpPropuesta.result.content?.[0]?.text).toBe(MENSAJE);
  expect(await contar('propuestas', cafe.libro)).toBe(0);
}, 60_000);

test('Controles negativos propios: quitar cada guarda o ignorar cierre_usa_fudo pone la prueba en rojo', async () => {
  const cafe = await nuevoNegocio('cc519-control', { personas: ['Persona D'] });
  const sinFudo = await nuevoNegocio('cc519-control-sin', { nombre: 'Panadería Sin Fudo Ejemplo', fudo: false });
  const aporte = {
    negocio_libro_id: cafe.libro, tipo: 'aporte', monto_centavos: '500000', cuenta_negocio_id: cafe.caja, fecha: '2026-11-10',
  };
  const salida = {
    libro_id: cafe.libro, beneficiario_retiro_id: cafe.personaId, clasificacion: 'retiro', cuenta_medio_id: cafe.caja,
    fecha: '2026-11-12', monto_centavos: '50000',
  };
  const asiento = {
    libro_id: cafe.libro, fecha: '2026-11-13', tipo: 'manual', motivo: 'Movimiento manual inventado',
    renglones: [{ cuenta_id: cafe.caja, debe: '1000' }, { cuenta_id: cafe.c['4.1.01'], haber: '1000' }],
  };
  const rechaza = async (tx: Tx, comando: string, datos: object) => {
    expect(await intentarSql(tx, comando, datos, cafe.sesion.id)).toMatchObject(
      { code: 'FZ400', constraint_name: 'caja_local_solo_fudo', message: MENSAJE });
  };

  // 1. Quitar la guarda en registrar_operacion_vinculada: sin ella, el retiro llega al tope de ganancia (otro error).
  const retiroSinFondo = {
    ...aporte, tipo: 'retiro', monto_centavos: '999999999',
  };
  await conControlNegativo(
    (tx) => rechaza(tx, 'registrar_operacion_vinculada', retiroSinFondo),
    (tx) => mutar(tx, FIRMA_OP, "if v_cta_negocio.rol = 'caja' and", "if false and v_cta_negocio.rol = 'caja' and"),
  );

  // 2. Quitar la guarda en registrar_salida_persona: sin ella, la falta de clasificación de la persona da otro rechazo.
  const salidaSinClasificar = { ...salida };
  delete (salidaSinClasificar as { clasificacion?: string }).clasificacion;
  await conControlNegativo(
    (tx) => rechaza(tx, 'registrar_salida_persona', salidaSinClasificar),
    (tx) => mutar(tx, FIRMA_SALIDA, "if v_cta_medio.rol = 'caja' and", "if false and v_cta_medio.rol = 'caja' and"),
  );
  // Y en proponer_salida_persona, que no llama a registrar_asiento, quitar la guarda deja crear la propuesta.
  await conControlNegativo(
    (tx) => rechaza(tx, 'proponer_salida_persona', salida),
    (tx) => mutar(tx, FIRMA_PROP, "if v_cta_medio.rol = 'caja' and", "if false and v_cta_medio.rol = 'caja' and"),
  );

  // 3. Quitar la guarda en registrar_asiento.
  await conControlNegativo(
    (tx) => rechaza(tx, 'registrar_asiento', asiento),
    (tx) => mutar(tx, FIRMA_ASIENTO, "if v_libro.plan = 'negocio' and p_tipo = 'manual' and v_cuenta.rol = 'caja'",
      "if false and v_libro.plan = 'negocio' and p_tipo = 'manual' and v_cuenta.rol = 'caja'"),
  );

  // 4. Bloquear la caja local ignorando cierre_usa_fudo: el negocio sin Fudo deja de poder usarla y la prueba se pone en rojo.
  const asientoSinFudo = { ...asiento, libro_id: sinFudo.libro, renglones: [
    { cuenta_id: sinFudo.caja, debe: '1000' }, { cuenta_id: sinFudo.c['4.1.01'], haber: '1000' },
  ] };
  await conControlNegativo(
    async (tx) => {
      expect(await intentarSql(tx, 'registrar_asiento', asientoSinFudo, sinFudo.sesion.id))
        .toMatchObject({ id: expect.any(String) });
    },
    (tx) => mutar(tx, FIRMA_ASIENTO,
      "and finperz_privado.cierre_usa_fudo(p_libro, date_trunc('month', p_fecha::timestamp)::date) then",
      'then'),
  );
}, 90_000);

test('Criterio 3: confirmar_pase_caja de #516 sigue moviendo la caja local', async () => {
  const cafe = await nuevoNegocio('cc519-pase', { personas: ['Persona D'] });
  await op('importar_fudo', {
    libro_id: cafe.libro, formato: 'fudo_movimientos_caja', nombre_archivo: 'movimientos-inventados.xlsx',
    huella: randomBytes(32).toString('hex'), filas: [{
      linea: 2, fecha: '2026-11-28', concepto: 'Retiro para administración', sentido: 'salida',
      importe: '600000', propina: '0', medio_pago: null, tipo_movimiento: 'movimiento_caja',
      venta_id: null, canal_origen: null, detalle: { comentario: 'Retiro para administración' }, requiere_ia: false,
    }],
  }, cafe.actor);
  const [propuesta] = await listarPropuestas(cafe.actor, cafe.libro, 'pendiente');
  await enTransaccionDePrueba(async (tx) => {
    const pase = await intentarSql(tx, 'confirmar_pase_caja', {
      libro_id: cafe.libro, propuesta_id: propuesta.id,
    }, cafe.sesion.id);
    expect(pase).toMatchObject({ id: expect.any(String), sentido: 'salida' });
    const renglones = await tx<{ codigo: string; debe: string; haber: string }[]>`
      select c.codigo, r.debe::text as debe, r.haber::text as haber from public.renglones r
      join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = ${(pase as { id: string }).id}::uuid order by r.orden`;
    expect(renglones).toEqual([
      expect.objectContaining({ codigo: '1.1.01.07', debe: '600000', haber: '0' }),
      expect.objectContaining({ codigo: '1.1.01.01', debe: '0', haber: '600000' }),
    ]);
  });
}, 60_000);
