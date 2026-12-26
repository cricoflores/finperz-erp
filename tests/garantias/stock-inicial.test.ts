import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as cerrar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { GET as consultarCuestionario } from '../../apps/web/app/api/v1/cuestionario/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { GET as asientos, POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as listarCuentas, POST as crearPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { GET as pendientes } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { GET as consultar, PUT as guardar } from '../../apps/web/app/api/v1/libros/[id]/stock-inicial/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { PUT as fiscal } from '../../apps/web/app/api/v1/sujetos/[id]/datos-fiscales/route';
import { GET as sujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crear } from '../../apps/web/app/api/v1/sujetos/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud } from './entorno';

const fecha = '2026-01-15';
const mes = '2026-01';
const pendiente = { modo: 'despues' };
const total = { modo: 'total', total_centavos: '120000000' };
const items = [
  { insumo: 'Café de prueba', unidad: 'kg', cantidad: '2,5', costo_unitario_centavos: '1800000' },
  { insumo: 'Leche de prueba', unidad: 'u', cantidad: '40', costo_unitario_centavos: '150000' },
];

const iniciar = () => entrar(`stock-${randomUUID()}@example.com`, true);

beforeAll(prepararMotor);
afterAll(liberarMotor);

async function alta(condicion = 'monotributo') {
  const persona = await iniciar();
  const { id } = await conEstado(crear(solicitud(persona.token, '/sujetos', 'POST', {
    nombre: 'Café Ejemplo de stock', tipo: 'persona_humana', cuit: '20123456786', condicion, categoria: condicion === 'monotributo' ? 'D' : null, desde: fecha,
  })), 201);
  const { libros: [{ id: libro }] } = await conEstado(sujeto(solicitud(persona.token, `/sujetos/${id}`), contexto(id)), 200);
  await conEstado(crearPlan(solicitud(persona.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const cuentas = await conEstado(listarCuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200);
  const porCodigo = new Map<string, string>(cuentas.map(({ codigo, id }: { codigo: string; id: string }) => [codigo, id]));
  return { persona, sujetoId: id as string, libro: libro as string, cuentas: porCodigo };
}

type Negocio = Awaited<ReturnType<typeof alta>>;

function registrarStock(n: Negocio, datos: object, clave = randomUUID()) {
  return guardar(solicitud(n.persona.token, `/libros/${n.libro}/stock-inicial`, 'PUT', datos, clave), contexto(n.libro));
}

function consultarStock(n: Negocio, token = n.persona.token) {
  return consultar(solicitud(token, `/libros/${n.libro}/stock-inicial`), contexto(n.libro));
}

function registrarApertura(n: Negocio, stock = '0') {
  const codigoDebe = stock === '0' ? '1.1.01.01' : '1.1.06.01';
  const importe = stock === '0' ? '50' : stock;
  return registrar(solicitud(n.persona.token, `/libros/${n.libro}/asientos`, 'POST', {
    fecha, tipo: 'apertura', motivo: 'Apertura de prueba',
    renglones: [{ cuenta_id: n.cuentas.get(codigoDebe), debe: importe }, { cuenta_id: n.cuentas.get('3.1.01'), haber: importe }],
  }), contexto(n.libro));
}

function leerAsientos(n: Negocio) {
  return conEstado(asientos(solicitud(n.persona.token, `/libros/${n.libro}/asientos`), contexto(n.libro)), 200);
}

async function pedirCierre(n: Negocio, resultado_control = 'ok') {
  const pedido = await conEstado(preparar(solicitud(n.persona.token, `/libros/${n.libro}/periodos`,
    'POST', { mes, resultado_control }), contexto(n.libro)), 201);
  return pedido.id as string;
}

function aprobar(n: Negocio, id: string, motivo_diferencia?: string) {
  return cerrar(solicitud(n.persona.token, `/cierres/${id}`, 'POST', {
    segundo_factor: n.persona.segundoFactor(), motivo_diferencia,
  }), contexto(id));
}


async function guardarEnSql(tx: TransaccionPrueba, n: Negocio, datos: object, clave?: ReturnType<typeof randomUUID>) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  return tx<{ respuesta: { total_centavos: string } }[]>`select * from public.ejecutar_comando(
    ${clave ?? randomUUID()}::uuid, 'guardar_stock_inicial', ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, reemplazo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, reemplazo));
}

async function falsoSinProteccion(
  comprobar: (tx: TransaccionPrueba) => Promise<unknown>,
  quitar: (tx: TransaccionPrueba) => Promise<unknown>,
  errorEsperado = 'promise resolved',
) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow(errorEsperado);
  });
}

test('D.1 · detalle por insumo, apertura de $105.000 y valuación con IVA', async () => {
  const n = await alta();
  const grabado = await conEstado(registrarStock(n, { modo: 'detalle', items }), 200);
  expect(grabado).toMatchObject({
    total_centavos: '10500000', criterio_valuacion: 'ultimo_costo_con_iva', items: [
      { insumo: items[0].insumo, unidad: 'kg', cantidad_milesimas: '2500', subtotal_centavos: '4500000' },
      { insumo: items[1].insumo, unidad: 'u', cantidad_milesimas: '40000', subtotal_centavos: '6000000' },
    ],
  });
  expect(await conEstado(consultarStock(n), 200)).toEqual(grabado);
  await conEstado(registrarApertura(n, '104999,99'), 409);
  await conEstado(registrarApertura(n, '105000'), 201);
  expect(await leerAsientos(n)).toMatchObject([{ tipo: 'apertura', renglones: [
    { codigo: '1.1.06.01', debe_centavos: '10500000' }, { codigo: '3.1.01', haber_centavos: '10500000' },
  ] }]);
});

test('D.2 · cantidades negativas, cuatro decimales y unidades desconocidas se rechazan sin grabar', async () => {
  const n = await alta();
  for (const cantidad of ['-1', '1,0001', 1.25]) {
    const respuesta = await conEstado(registrarStock(n, { modo: 'detalle', items: [{ ...items[0], cantidad }] }), 400);
    expect(respuesta.error).toContain('items[0].cantidad');
  }
  expect((await conEstado(registrarStock(n, { modo: 'detalle', items: [{ ...items[0], unidad: 'caja' }] }), 400)).error)
    .toContain('items[0].unidad');
  expect(await conEstado(consultarStock(n), 200)).toMatchObject({ modo: null });
});

test('D.3 y D.5 · total de $1.200.000 contra Capital; responsable inscripto valúa sin IVA', async () => {
  const n = await alta('responsable_inscripto');
  expect(await conEstado(registrarStock(n, total), 200)).toMatchObject({
    total_centavos: '120000000', items: [], criterio_valuacion: 'ultimo_costo_sin_iva',
  });
  await conEstado(registrarApertura(n, '1200000'), 201);
  expect(await leerAsientos(n)).toMatchObject([{ tipo: 'apertura', renglones: [
    { codigo: '1.1.06.01', moneda: 'ARS', debe_centavos: '120000000' },
    { codigo: '3.1.01', moneda: 'ARS', haber_centavos: '120000000' },
  ] }]);
});

test('D.4 · stock diferido bloquea el cierre, se agrega contra Capital y se conserva la apertura', async () => {
  const n = await alta();
  expect(await conEstado(registrarStock(n, pendiente), 200)).toMatchObject({ total_centavos: '0', modo: 'despues' });
  await conEstado(registrarApertura(n, '1'), 409);
  const original = await conEstado(registrarApertura(n), 201);
  const antes = await leerAsientos(n);
  const leerPendientes = () => pendientes(solicitud(n.persona.token, `/libros/${n.libro}/periodos/${mes}/pendientes`),
    { params: Promise.resolve({ id: n.libro, mes }) });
  expect(await conEstado(leerPendientes(), 200)).toMatchObject({ stock_inicial_pendiente: 'Falta el stock inicial',
    faltantes: expect.arrayContaining(['stock_inicial']) });
  const cierre = await pedirCierre(n, 'advertencia');
  expect(await conEstado(aprobar(n, cierre, 'Diferencia inventada'), 409)).toEqual({ error: 'Falta el stock inicial.' });

  const clave = randomUUID();
  const dosPedidos = await Promise.all([
    conEstado(registrarStock(n, total, clave), 200), conEstado(registrarStock(n, total, clave), 200),
  ]);
  const [grabado, repetido] = dosPedidos;
  expect(grabado).toEqual(repetido);
  expect(await conEstado(consultarStock(n), 200)).toEqual(grabado);
  await conEstado(registrarStock(n, total), 409);
  await conEstado(registrarStock(n, { ...total, total_centavos: '4' }, clave), 409);
  const [apertura, complemento] = await leerAsientos(n);
  expect(apertura).toEqual(antes[0]);
  expect(complemento).toMatchObject({
    id: grabado.asiento_complementario_id, tipo: 'complemento_apertura', fecha,
    apertura_complementada_id: original.id, actor_tipo: 'persona', canal: 'api',
    renglones: [{ codigo: '1.1.06.01', moneda: 'ARS', debe_centavos: '120000000', haber_centavos: '0' },
      { codigo: '3.1.01', moneda: 'ARS', debe_centavos: '0', haber_centavos: '120000000' }],
  });
  expect(await leerAsientos(n)).toHaveLength(2);
  expect((await conEstado(leerPendientes(), 200)).faltantes).not.toContain('stock_inicial');
  await conEstado(aprobar(n, cierre, 'Diferencia inventada'), 200);
  expect((await conEstado(registrarStock(n, total), 409)).error).toContain('cerrado');
});

test('D.4 · confirmar que no había mercadería quita el pendiente sin un asiento en cero', async () => {
  const n = await alta();
  await conEstado(registrarStock(n, pendiente), 200);
  await conEstado(registrarApertura(n), 201);
  expect(await conEstado(registrarStock(n, { ...total, total_centavos: '0' }), 200)).toMatchObject({
    modo: 'total', total_centavos: '0', asiento_complementario_id: null,
  });
  expect(await leerAsientos(n)).toHaveLength(1);
  await conEstado(aprobar(n, await pedirCierre(n)), 200);
});

test('tablero del cuestionario · permite diferir con datos fiscales pendientes y valúa sin condición por el total', async () => {
  const persona = await iniciar();
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', { lleva_finanzas_personales: false })), 200);
  const { sujeto_id: sujetoId, libro_id: libro } = await conEstado(negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  const n = { persona, libro, sujetoId, cuentas: new Map<string, string>() };
  expect(await conEstado(registrarStock(n, total), 200)).toMatchObject({ criterio_valuacion: 'ultimo_costo_con_iva' });
  expect(await conEstado(registrarStock(n, pendiente), 200)).toMatchObject({ criterio_valuacion: 'ultimo_costo_con_iva' });
  expect((await conEstado(consultarCuestionario(solicitud(persona.token, '/cuestionario')), 200)).pendientes)
    .toContainEqual({ codigo: 'stock_inicial', texto: 'Falta el stock inicial' });
  await conEstado(fiscal(solicitud(persona.token, `/sujetos/${sujetoId}/datos-fiscales`, 'PUT', {
    fiscal: { cuit: '20123456786', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' },
  }), contexto(sujetoId)), 200);
  expect(await conEstado(registrarStock(n, total), 200)).toMatchObject({ criterio_valuacion: 'ultimo_costo_con_iva' });
});

test('G5/G7/G8 · app y API guardan lo mismo, MCP lee con el mismo alcance y no registra', async () => {
  const n = await alta();
  const otra = await iniciar();
  const ejecutarApp = (operacion: string, datos: object, clave = randomUUID()) => app(
    solicitud(n.persona.token, `/app/operaciones/${operacion}`, 'POST', { libro_id: n.libro, ...datos }, clave),
    { params: Promise.resolve({ operacion }) },
  );
  const clave = randomUUID();
  const vista = await conEstado(ejecutarApp('guardar_stock_inicial', pendiente, clave), 200);
  expect(await conEstado(registrarStock(n, pendiente, clave), 200)).toEqual(vista);
  expect(await conEstado(ejecutarApp('consultar_stock_inicial', {}), 200)).toEqual(vista);
  expect(await conEstado(consultarStock(n), 200)).toEqual(vista);
  await conEstado(consultarStock(n, otra.token), 404);

  const habilitada = await conEstado(credencial(solicitud(n.persona.token, `/sujetos/${n.sujetoId}/credenciales`, 'POST', {
    nombre: 'Asistente Ejemplo', segundo_factor: n.persona.segundoFactor(),
  }), contexto(n.sujetoId)), 201);
  const llamada = async (name: string, datos: object, escritura = false) => {
    const respuesta = await mcp(new Request('http://127.0.0.1/api/mcp', {
      method: 'POST', headers: { authorization: `Bearer ${habilitada.token}`,
        'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {
        sujeto_id: n.sujetoId, datos: { libro_id: n.libro, ...datos }, ...(escritura && { clave_idempotencia: randomUUID() }),
      } } }),
    }));
    return (await respuesta.json()).result?.structuredContent;
  };
  expect(await llamada('consultar_stock_inicial', {})).toEqual(vista);
  expect(await llamada('guardar_stock_inicial', total, true)).toMatchObject({ estado: 403 });
  expect(await conEstado(consultarStock(n), 200)).toEqual(vista);

  await falsoSinProteccion(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: habilitada.id });
    await expect(tx.savepoint((sp) => sp`select * from public.ejecutar_comando(
      ${randomUUID()}, 'guardar_stock_inicial', ${JSON.stringify({ libro_id: n.libro, ...total })}::text::jsonb)`))
      .rejects.toMatchObject({ code: '42501' });
  }, (tx) => cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
    "and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then",
    "and p_operacion not in ('preparar_cierre', 'confirmar_propuestas', 'guardar_stock_inicial') then"));
});

test('control negativo G6 · los empates se redondean por renglón y se guardan como enteros', async () => {
  const n = await alta();
  const comprobar = async (tx: TransaccionPrueba) => {
    const [{ respuesta }] = await guardarEnSql(tx, n, { modo: 'detalle', items: ['g', 'l', 'ml'].map((unidad) => ({
      insumo: 'Insumo inventado', unidad, cantidad: '0,005', costo_unitario_centavos: '100',
    })) });
    expect(respuesta.total_centavos, 'suma de tres subtotales de un centavo').toBe('3');
  };
  await falsoSinProteccion(comprobar, (tx) => cambiarFuncion(tx, 'finperz_privado.guardar_stock_inicial(uuid,jsonb,text)',
    'v_cantidad * v_costo + 500', 'v_cantidad * v_costo'), 'suma de tres subtotales de un centavo');

  for (const cantidad of ['-1', '1,0001']) {
    await enTransaccionDePrueba(async (tx) => {
      await expect(tx.savepoint((sp) => guardarEnSql(sp, n, { modo: 'detalle', items: [{ ...items[0], cantidad }] })))
        .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('items[0].cantidad') });
    });
  }
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => guardarEnSql(sp, n, { modo: 'detalle', items: [{ ...items[0], cantidad: '1,0001' }] })))
      .rejects.toMatchObject({ code: 'FZ400' });
  }, (tx) => cambiarFuncion(tx, 'finperz_privado.guardar_stock_inicial(uuid,jsonb,text)',
    '^[0-9]{1,12}(,[0-9]{1,3})?$', '^[0-9]{1,12}(,[0-9]{1,4})?$'));
});

test('control negativo G4 · una clave usada no puede aceptar otro total', async () => {
  const n = await alta();
  await falsoSinProteccion(async (tx) => {
    const clave = randomUUID();
    await guardarEnSql(tx, n, total, clave);
    await expect(tx.savepoint((sp) => guardarEnSql(sp, n, { ...total, total_centavos: '1' }, clave)))
      .rejects.toMatchObject({ code: '23505' });
  }, (tx) => cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
    'v_pedido.operacion <> p_operacion or v_pedido.datos <> p_datos', 'v_pedido.operacion <> p_operacion'));
});

test('control negativo G2 · si se quita la exigencia de stock, se aprueba el mes con el pendiente', async () => {
  const n = await alta();
  await conEstado(registrarStock(n, pendiente), 200);
  await conEstado(registrarApertura(n), 201);
  const periodo = await pedirCierre(n);
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.periodos set aprobado_por = ${n.persona.id},
      nombre_aprobador = 'Titular Ejemplo', aprobado_en = now() where id = ${periodo}`))
      .rejects.toMatchObject({ code: 'FZ409', message: 'Falta el stock inicial.' });
  }, (tx) => tx`alter table public.periodos disable trigger periodos_exigir_stock`);
});

test('control negativo G2 · si se quita el bloqueo, se puede cargar stock en el primer mes cerrado', async () => {
  const n = await alta();
  await conEstado(aprobar(n, await pedirCierre(n)), 200);
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => guardarEnSql(sp, n, pendiente)))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  }, (tx) => tx`create or replace function finperz_privado.exigir_periodo_abierto(p_libro uuid, p_fecha date)
    returns void language plpgsql set search_path = '' as $$ begin return; end; $$`);
});

test('control negativo G1 · si se quita el disparador, se puede editar el asiento complementario', async () => {
  const n = await alta();
  await conEstado(registrarStock(n, pendiente), 200);
  await conEstado(registrarApertura(n), 201);
  const { asiento_complementario_id: asiento } = await conEstado(registrarStock(n, total), 200);
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.asientos set motivo = 'Intento de cambio inventado' where id = ${asiento}`))
      .rejects.toMatchObject({ code: '23001', constraint_name: 'asientos_inmutables' });
  }, (tx) => tx`alter table public.asientos disable trigger asientos_inmutables`);
});

test('control negativo G3 · una falla en el haber deshace asiento, renglón al debe y stock', async () => {
  const n = await alta();
  await conEstado(registrarStock(n, pendiente), 200);
  await conEstado(registrarApertura(n), 201);
  const omitirHaber = async (tx: TransaccionPrueba) => {
    await tx`create function pg_temp.omitir_haber() returns trigger language plpgsql as $$
      begin if new.haber > 0 then return null; end if; return new; end; $$`;
    await tx`create trigger prueba_omitir_haber before insert on public.renglones
      for each row execute function pg_temp.omitir_haber()`;
  };
  const comprobar = async (tx: TransaccionPrueba) => {
    await omitirHaber(tx);
    await expect(tx.savepoint(async (sp) => {
      await guardarEnSql(sp, n, total);
      await sp`set constraints public.asientos_cuadran immediate`;
    })).rejects.toMatchObject({ code: '23514', constraint_name: 'asientos_cuadran' });
    expect(await tx`select modo, asiento_complementario_id from public.stock_inicial where libro_id = ${n.libro}`)
      .toEqual([{ modo: 'despues', asiento_complementario_id: null }]);
    expect(await tx`select tipo from public.asientos where libro_id = ${n.libro}`).toEqual([{ tipo: 'apertura' }]);
  };
  await falsoSinProteccion(comprobar, (tx) => tx`alter table public.asientos disable trigger asientos_cuadran`);
});

test('control negativo · la apertura no admite un saldo distinto del stock guardado', async () => {
  const n = await alta();
  await conEstado(registrarStock(n, total), 200);
  await falsoSinProteccion(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint(async (sp) => {
      await sp`select * from public.ejecutar_comando(${randomUUID()}, 'registrar_asiento', ${JSON.stringify({
        libro_id: n.libro, fecha, tipo: 'apertura', motivo: 'Apertura sin stock de prueba',
        renglones: [{ cuenta_id: n.cuentas.get('1.1.01.01'), debe: '50' }, { cuenta_id: n.cuentas.get('3.1.01'), haber: '50' }],
      })}::text::jsonb)`;
      await sp`set constraints public.asientos_stock_en_apertura immediate`;
    })).rejects.toMatchObject({ code: 'FZ409', message: expect.stringContaining('stock inicial guardado') });
  }, (tx) => tx`alter table public.asientos disable trigger asientos_stock_en_apertura`);
});

test('control negativo · el complemento necesita apuntar a la apertura con la misma fecha', async () => {
  const n = await alta();
  await conEstado(registrarStock(n, pendiente), 200);
  const { id: apertura } = await conEstado(registrarApertura(n), 201);
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => sp`insert into public.asientos
      (libro_id, fecha, tipo, motivo, apertura_complementada_id, registrado_por, actor_tipo, canal)
      values (${n.libro}, '2026-01-16', 'complemento_apertura', 'Complemento de prueba',
        ${apertura}, ${n.persona.id}, 'persona', 'api')`))
      .rejects.toMatchObject({ code: 'FZ409', message: expect.stringContaining('usar su fecha') });
  }, (tx) => tx`alter table public.asientos disable trigger asientos_regla_complemento`);
});
