// R1b (#92): Mis finanzas mínima — garantías G1 a G8, plan personal separado,
// cuestionario R0 reusado, decisión 5a (saldos iniciales) y 5b (no crear en GET tras «No»),
// presupuestos (80 % y >100 % sin arrastre), chat G8 con actor IA por MCP (m1-m4),
// cuentas espejo y 4.1.05 reservadas, inversión nunca negativa (apertura + capital manual),
// ganancia disponible descontando 3.1.02 manual (m8), 6 tipos espejo y reparto elegible por dueña,
// topes de préstamos, inmutabilidad (m5-m7), integridad (m15, m16, m19) y aislamiento G5 frente al contador.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  consultarMisFinanzas,
  consultarSujeto,
  crearCredencialAsistente,
  ejecutarComando,
  listarOperacionesVinculadasComerciales,
  UsuarioAutenticado,
} from '../../packages/motor/src';
import { comoUsuario, sql } from '../../packages/db/src';
import { conPostgres } from '../../packages/db/test/postgres';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { GET as getMisFinanzas, POST as postMisFinanzas } from '../../apps/web/app/api/v1/mis-finanzas/route';
import { POST as postSaldosIniciales } from '../../apps/web/app/api/v1/mis-finanzas/saldos-iniciales/route';
import { POST as postMovimientoPersonal } from '../../apps/web/app/api/v1/mis-finanzas/movimientos/route';
import { POST as aceptarInvitacion } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as invitarContador } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import {
  conEstado,
  contexto,
  despacharCorreosDePrueba,
  entrar,
  liberarMotor,
  prepararMotor,
  solicitud,
} from './entorno';

const sufijo = randomUUID().slice(0, 8);
const anaCorreo = `ana.finanzas-${sufijo}@ejemplo.test`;
const contadorCorreo = `contador.finanzas-${sufijo}@ejemplo.test`;
const sociedadCorreo = `sociedad.finanzas-${sufijo}@ejemplo.test`;

let anaSesion: Awaited<ReturnType<typeof entrar>>;
let anaActor: UsuarioAutenticado;
let contadorSesion: Awaited<ReturnType<typeof entrar>>;
let contadorActor: UsuarioAutenticado;
let cafeSujetoId: string;
let cafeLibroId: string;
let personalSujetoId: string;
let personalLibroId: string;
let tokenMcpPersonal: string;

async function llamarMcp(token: string, tool: string, args: Record<string, unknown>) {
  const pedido = new Request('http://finperz.local/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: args },
    }),
  });
  const respuesta = await mcp(pedido);
  const texto = await respuesta.text();
  const linea = texto.split('\n').find((l) => l.startsWith('data: '));
  const json = linea ? JSON.parse(linea.slice(6)) : JSON.parse(texto);
  return { status: respuesta.status, resultado: json.result, error: json.error };
}

beforeAll(async () => {
  await prepararMotor();
  anaSesion = await entrar(anaCorreo, true);
  anaActor = await UsuarioAutenticado.desdeToken(anaSesion.token, 'app');

  contadorSesion = await entrar(contadorCorreo, true);
  contadorActor = await UsuarioAutenticado.desdeToken(contadorSesion.token, 'app');

  // Ana responde pasos 1 y 2 del cuestionario R0 con cuentas personales inventadas.
  await ejecutarComando(anaActor, 'responder_vos', randomUUID(), { nombre: 'Ana Inventada' });
  await ejecutarComando(anaActor, 'responder_finanzas', randomUUID(), {
    lleva_finanzas_personales: true,
    cuentas_personales: [
      { tipo: 'banco', nombre: 'Banco Norte' },
      { tipo: 'billetera', nombre: 'Billetera Ejemplo' },
      { tipo: 'inversion', nombre: 'Fondo Ejemplo' },
      { tipo: 'tarjeta', nombre: 'Visa Banco Norte' },
    ],
    uso_mixto: [],
  });

  // Ana crea Café Ejemplo (persona humana unipersonal) y carga plan base de negocio.
  const creado = await conEstado(
    crearSujeto(solicitud(anaSesion.token, '/sujetos', 'POST', {
      nombre: 'Café Ejemplo',
      tipo: 'persona_humana',
      cuit: '20123456786',
      condicion: 'monotributo',
      categoria: 'D',
      desde: '2026-01-01',
    })),
    201,
  );
  cafeSujetoId = creado.id;
  const sujetoCafe = (await consultarSujeto(anaActor, cafeSujetoId, null)) as unknown as {
    libros: { id: string; nombre: string }[];
  };
  cafeLibroId = sujetoCafe.libros.find((l) => l.nombre === 'Negocio')!.id;
  await ejecutarComando(anaActor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: cafeLibroId });

  // Invitamos al contador a Café Ejemplo con permiso confirmar_propuestas.
  const { id: invId } = await conEstado(
    invitarContador(solicitud(anaSesion.token, `/sujetos/${cafeSujetoId}/invitaciones`, 'POST', {
      correo: contadorCorreo,
    }), contexto(cafeSujetoId)),
    201,
  );
  await despacharCorreosDePrueba();
  await conEstado(
    aceptarInvitacion(solicitud(contadorSesion.token, '/invitaciones', 'POST', { invitacion_id: invId })),
    201,
  );
  await conEstado(
    cambiarPermisos(solicitud(anaSesion.token, `/sujetos/${cafeSujetoId}/permisos`, 'PATCH', {
      usuario_id: contadorSesion.id,
      permisos: ['ver', 'confirmar_propuestas'],
    }), contexto(cafeSujetoId)),
    200,
  );

  // Inicializamos Mis finanzas de Ana reusando el cuestionario R0.
  const init = (await ejecutarComando(anaActor, 'inicializar_mis_finanzas', randomUUID(), {})) as {
    sujeto_id: string;
    libro_id: string;
    cuentas_desde_cuestionario: number;
  };
  personalSujetoId = init.sujeto_id;
  personalLibroId = init.libro_id;
  expect(init.cuentas_desde_cuestionario).toBe(4);

  // Credencial MCP de asistente IA sobre el sujeto personal de Ana (para pruebas reales G8 / m1 / m2).
  const cred = await crearCredencialAsistente(anaActor, randomUUID(), {
    sujeto_id: personalSujetoId,
    nombre: 'Asistente Personal',
    dias: 7,
    segundo_factor: anaSesion.segundoFactor(),
  });
  if (!('token' in cred)) throw new Error('Se esperaba el token de la credencial MCP personal.');
  tokenMcpPersonal = cred.token;

  // Permitimos fechas de prueba en todo 2026 en ambos libros.
  await conPostgres((bd) => bd`
    update public.libros set fecha_arranque = '2026-01-01'
    where id in (${cafeLibroId}::uuid, ${personalLibroId}::uuid)
  `);
}, 90_000);

afterAll(async () => {
  try {
    expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });
  } finally {
    await liberarMotor();
  }
});

describe('R1b (#92) · Mis finanzas mínima', () => {
  test('Plan base separado: mismo código, mismo rubro del 1 al 3; 1.2.06 reservado en negocio y presente en personal', async () => {
    const diferencias = await conPostgres((bd) => bd<{ codigo: string }[]>`
      select n.codigo
      from finperz_privado.plan_base n
      join finperz_privado.plan_base p on p.codigo = n.codigo
      where n.plan = 'negocio'
        and p.plan = 'personal'
        and left(n.codigo, 1) in ('1', '2', '3')
        and (n.tipo <> p.tipo or n.naturaleza <> p.naturaleza)
    `);
    expect(diferencias).toEqual([]);

    const [inv] = await conPostgres((bd) => bd<{ en_negocio: number; en_personal: number }[]>`
      select
        count(*) filter (where plan = 'negocio' and codigo = '1.2.06')::int as en_negocio,
        count(*) filter (where plan = 'personal' and codigo = '1.2.06')::int as en_personal
      from finperz_privado.plan_base
    `);
    expect(inv).toEqual({ en_negocio: 0, en_personal: 1 });
  });

  test('Cuestionario «No» no crea Mis finanzas en GET; activar explícito crea 1 único libro, enlaza sin_libro_personal (M4) y carga saldos iniciales', async () => {
    const correoNo = `no-finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesionNo = await entrar(correoNo, true);
    const actorNo = await UsuarioAutenticado.desdeToken(sesionNo.token, 'app');

    await ejecutarComando(actorNo, 'responder_vos', randomUUID(), { nombre: 'Bruno Inventado' });
    await ejecutarComando(actorNo, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: false,
      cuentas_personales: [],
      uso_mixto: [],
    });

    // Consultar la API dos veces NO crea sujeto ni libro personal.
    const get1 = await conEstado(getMisFinanzas(solicitud(sesionNo.token, '/mis-finanzas', 'GET')), 200);
    const get2 = await conEstado(getMisFinanzas(solicitud(sesionNo.token, '/mis-finanzas', 'GET')), 200);
    expect(get1.inicializado).toBe(false);
    expect(get2.inicializado).toBe(false);

    const [conteoAntes] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.sujetos where titular_id = ${sesionNo.id}::uuid and clase = 'personal'
    `);
    expect(conteoAntes.n).toBe(0);

    // M4: Bruno crea un negocio unipersonal y carga un aporte antes de activar Mis finanzas → queda sin_libro_personal.
    const negBruno = await conEstado(
      crearSujeto(solicitud(sesionNo.token, '/sujetos', 'POST', {
        nombre: 'Taller Bruno',
        tipo: 'persona_humana',
        cuit: '20123456786',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const detBruno = (await consultarSujeto(actorNo, negBruno.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const libroNegBruno = detBruno.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actorNo, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libroNegBruno });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libroNegBruno}::uuid`);
    const [cajaBruno] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${libroNegBruno}::uuid and rol = 'caja'
    `);
    const hoyBruno = await hoyArgentina();
    const opSinLibro = (await ejecutarComando(actorNo, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: libroNegBruno,
      cuenta_negocio_id: cajaBruno.id,
      fecha: hoyBruno,
      monto_centavos: '3000000',
    })) as { estado_espejo: string };
    expect(opSinLibro.estado_espejo).toBe('sin_libro_personal');

    // Activar explícitamente dos veces (con claves distintas) crea un único libro personal.
    const act1 = await conEstado(postMisFinanzas(solicitud(sesionNo.token, '/mis-finanzas', 'POST', {})), 201);
    const act2 = await conEstado(postMisFinanzas(solicitud(sesionNo.token, '/mis-finanzas', 'POST', {})), 201);
    expect(act2.libro_id).toBe(act1.libro_id);

    const [conteoDespues] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      where s.titular_id = ${sesionNo.id}::uuid and l.plan = 'personal'
    `);
    expect(conteoDespues.n).toBe(1);

    // M4: la operación previa pasó a propuesta pendiente en la bandeja de Bruno.
    const estadoBruno = await consultarMisFinanzas(actorNo, '2026-06');
    expect(estadoBruno.inicializado).toBe(true);
    expect(estadoBruno.saldos_iniciales_cargados).toBe(false);
    expect(estadoBruno.propuestas_pendientes.some((p) => p.tipo_movimiento === 'aporte_espejo')).toBe(true);

    // Decisión 5a: cargar saldos iniciales personales por API (Efectivo $50.000 + Tarjeta $20.000 pendiente).
    const visaBruno = (await ejecutarComando(actorNo, 'crear_cuenta_personal', randomUUID(), {
      libro_id: act1.libro_id,
      tipo_cuenta: 'tarjetas_credito',
      nombre: 'Visa Bruno',
    })) as { id: string };
    const efectivoBruno = estadoBruno.cuentas.find((c) => c.grupo === 'efectivo')!;

    await conEstado(
      postSaldosIniciales(solicitud(sesionNo.token, '/mis-finanzas/saldos-iniciales', 'POST', {
        libro_id: act1.libro_id,
        saldos: [
          { cuenta_id: efectivoBruno.id, monto_centavos: '5000000' },
          { cuenta_id: visaBruno.id, monto_centavos: '2000000' },
        ],
      })),
      201,
    );

    const trasSaldos = await consultarMisFinanzas(actorNo, '2026-06');
    expect(trasSaldos.saldos_iniciales_cargados).toBe(true);
    expect(trasSaldos.cuentas.find((c) => c.id === efectivoBruno.id)?.saldo_centavos).toBe('5000000');
    expect(trasSaldos.cuentas.find((c) => c.id === visaBruno.id)?.saldo_centavos).toBe('2000000');
    expect(trasSaldos.composicion_patrimonio.total_centavos).toBe('3000000');
    expect(trasSaldos.composicion_patrimonio.patrimonio_inicial_centavos).toBe('3000000');
    expect(trasSaldos.composicion_patrimonio.ganancias_negocios_centavos).toBe('0');
    expect(trasSaldos.composicion_patrimonio.filas).toContainEqual({ nombre: 'Efectivo', valor_centavos: '5000000' });
    expect(trasSaldos.composicion_patrimonio.filas).toContainEqual({ nombre: 'Visa Bruno', valor_centavos: '-2000000' });

    // Repetir saldos iniciales con otra clave da 409 (apertura única).
    await conEstado(
      postSaldosIniciales(solicitud(sesionNo.token, '/mis-finanzas/saldos-iniciales', 'POST', {
        libro_id: act1.libro_id,
        saldos: [{ cuenta_id: efectivoBruno.id, monto_centavos: '1000000' }],
      })),
      409,
    );
  });

  test('Cuestionario R0 arma cuentas personales, billetera sin par a acreditar, préstamo sin cuotas y rechaza tipos de negocio', async () => {
    const estado = await consultarMisFinanzas(anaActor, '2026-11');
    expect(estado.inicializado).toBe(true);
    const nombres = estado.cuentas.map((c) => c.nombre);
    expect(nombres).toContain('Efectivo');
    expect(nombres).toContain('Banco Norte');
    expect(nombres).toContain('Billetera Ejemplo');
    expect(nombres).toContain('Fondo Ejemplo');
    expect(nombres).toContain('Visa Banco Norte');
    expect(nombres.some((n) => n.includes('a acreditar'))).toBe(false);

    const prestamo = await ejecutarComando(anaActor, 'crear_cuenta_personal', randomUUID(), {
      libro_id: personalLibroId,
      tipo_cuenta: 'prestamo_personal',
      nombre: 'Préstamo Banco Norte',
      plazo: 'corto',
    });
    expect(prestamo.nombre).toBe('Préstamo Banco Norte');

    await expect(
      ejecutarComando(anaActor, 'crear_cuenta_personal', randomUUID(), {
        libro_id: personalLibroId,
        tipo_cuenta: 'billetera_mp' as 'bancos',
        nombre: 'No corresponde',
      }),
    ).rejects.toThrow();
  });

  test('Gasto, pago de tarjeta (no suma al gasto ni presupuesto) y presupuesto mensual (80 % aviso, >100 % excedido, sin arrastre)', async () => {
    const inicial = await consultarMisFinanzas(anaActor, '2026-10');
    const banco = inicial.cuentas.find((c) => c.nombre === 'Banco Norte')!;
    const visa = inicial.cuentas.find((c) => c.nombre === 'Visa Banco Norte')!;
    const superCat = inicial.categorias_gasto.find((c) => c.nombre === 'Súper y almacén')!;

    await ejecutarComando(anaActor, 'fijar_presupuesto_personal', randomUUID(), {
      libro_id: personalLibroId,
      cuenta_id: superCat.id,
      mes: '2026-10',
      monto_centavos: '10000000',
    });

    await ejecutarComando(anaActor, 'registrar_movimiento_personal', randomUUID(), {
      libro_id: personalLibroId,
      tipo_movimiento: 'gasto',
      fecha: '2026-10-05',
      monto_centavos: '8000000',
      cuenta_origen_id: visa.id,
      cuenta_destino_id: superCat.id,
      descripcion: 'Súper y almacén · Visa Banco Norte',
    });

    await ejecutarComando(anaActor, 'registrar_movimiento_personal', randomUUID(), {
      libro_id: personalLibroId,
      tipo_movimiento: 'pago_tarjeta',
      fecha: '2026-10-10',
      monto_centavos: '8000000',
      cuenta_origen_id: banco.id,
      cuenta_destino_id: visa.id,
      descripcion: 'Pago Visa desde Banco Norte',
    });

    const al80 = await consultarMisFinanzas(anaActor, '2026-10');
    expect(al80.total_gastos_mes_centavos).toBe('8000000');
    const superAl80 = al80.categorias_gasto.find((c) => c.id === superCat.id)!;
    expect(superAl80.gastado_mes_centavos).toBe('8000000');
    expect(superAl80.estado).toBe('aviso');

    await ejecutarComando(anaActor, 'registrar_movimiento_personal', randomUUID(), {
      libro_id: personalLibroId,
      tipo_movimiento: 'gasto',
      fecha: '2026-10-12',
      monto_centavos: '2000100',
      cuenta_origen_id: banco.id,
      cuenta_destino_id: superCat.id,
      descripcion: 'Súper y almacén · Banco Norte',
    });

    const excedido = await consultarMisFinanzas(anaActor, '2026-10');
    const superExcedido = excedido.categorias_gasto.find((c) => c.id === superCat.id)!;
    expect(superExcedido.gastado_mes_centavos).toBe('10000100');
    expect(superExcedido.estado).toBe('excedido');

    const mesSiguiente = await consultarMisFinanzas(anaActor, '2026-11');
    const superNov = mesSiguiente.categorias_gasto.find((c) => c.id === superCat.id)!;
    expect(superNov.gastado_mes_centavos).toBe('0');
    expect(superNov.presupuesto_mes_centavos).toBeNull();
  });

  test('Chat (G8) con actor IA real por MCP: IA propone sin asentar (m1), IA no puede confirmar (m2/B5), persona confirma y rechaza reconfirmar/descartar resuelta (m3/m4)', async () => {
    const antes = await consultarMisFinanzas(anaActor, '2026-09');
    expect(antes.movimientos).toHaveLength(0);

    // m1: la IA propone por MCP usando la credencial del sujeto personal → pendiente, 0 asientos.
    const propMcp = await llamarMcp(tokenMcpPersonal, 'proponer_movimiento_personal_chat', {
      clave_idempotencia: randomUUID(),
      datos: {
        libro_id: personalLibroId,
        texto: 'Gasté 12.500 en el súper con la Visa',
        fecha: '2026-09-15',
      },
    });
    expect(propMcp.status).toBe(200);
    expect(propMcp.resultado?.isError, JSON.stringify(propMcp)).not.toBe(true);
    const prop = JSON.parse(propMcp.resultado.content[0].text) as { id: string; estado: string };
    expect(prop.estado).toBe('pendiente');

    const pendiente = await consultarMisFinanzas(anaActor, '2026-09');
    expect(pendiente.movimientos).toHaveLength(0);
    expect(pendiente.propuestas_pendientes.some((p) => p.id === prop.id)).toBe(true);

    // m2 / B5: la IA intenta confirmar la propuesta por MCP → 403 / isError, 0 asientos.
    const confIa = await llamarMcp(tokenMcpPersonal, 'confirmar_propuesta_personal', {
      clave_idempotencia: randomUUID(),
      datos: {
        libro_id: personalLibroId,
        propuesta_id: prop.id,
      },
    });
    expect(confIa.resultado?.isError).toBe(true);
    const trasIntentoIa = await consultarMisFinanzas(anaActor, '2026-09');
    expect(trasIntentoIa.movimientos).toHaveLength(0);

    // También comprobamos que la capa SQL rechaza confirmar_propuesta_personal si actor_tipo = 'ia'.
    await expect(
      conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({
            sub: anaSesion.id,
            role: 'authenticated',
            aal: 'aal2',
          })}, true)`;
          await tx`select finperz_privado.confirmar_propuesta_personal(
            ${personalLibroId}::uuid,
            ${JSON.stringify({ propuesta_id: prop.id })}::jsonb,
            'ia',
            'mcp'
          )`;
        });
      }),
    ).rejects.toThrow(/Solo una persona puede confirmar/i);

    // La persona confirma → recién ahora se registra el asiento.
    const conf = (await ejecutarComando(anaActor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: personalLibroId,
      propuesta_id: prop.id,
    })) as { asiento_id: string; estado: string };
    expect(conf.estado).toBe('confirmada');
    expect(conf.asiento_id).toBeTruthy();

    const despues = await consultarMisFinanzas(anaActor, '2026-09');
    expect(despues.total_gastos_mes_centavos).toBe('1250000');
    expect(despues.propuestas_pendientes.some((p) => p.id === prop.id)).toBe(false);

    // m3: reconfirmar una propuesta ya resuelta → 409 conflicto.
    await expect(
      ejecutarComando(anaActor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: personalLibroId,
        propuesta_id: prop.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // m4: descartar una propuesta ya resuelta → 409 conflicto.
    await expect(
      ejecutarComando(anaActor, 'descartar_propuesta_personal', randomUUID(), {
        libro_id: personalLibroId,
        propuesta_id: prop.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });
  });

  test('Cuentas espejo y 4.1.05 reservadas a operaciones vinculadas (B2 / Experto #3)', async () => {
    const estado = await consultarMisFinanzas(anaActor, '2026-10');
    const banco = estado.cuentas.find((c) => c.nombre === 'Banco Norte')!;
    const superCat = estado.categorias_gasto.find((c) => c.nombre === 'Súper y almacén')!;
    const invCuenta = estado.cuentas.find((c) => c.negocio_id === cafeSujetoId && c.padre_rol === 'inversion_negocios')!;
    const presCuenta = estado.cuentas.find((c) => c.negocio_id === cafeSujetoId && c.padre_rol === 'prestamos_a_negocios')!;
    const [gananciasNeg] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${personalLibroId}::uuid and rol = 'ganancias_negocios'
    `);

    // 1. Transferencia desde Inversión en X → Banco (por API REST → 409).
    await conEstado(
      postMovimientoPersonal(solicitud(anaSesion.token, '/mis-finanzas/movimientos', 'POST', {
        libro_id: personalLibroId,
        tipo_movimiento: 'transferencia',
        fecha: '2026-10-15',
        monto_centavos: '1000000',
        cuenta_origen_id: invCuenta.id,
        cuenta_destino_id: banco.id,
      })),
      409,
    );

    // 2. Transferencia hacia Préstamo a X → 409.
    await conEstado(
      postMovimientoPersonal(solicitud(anaSesion.token, '/mis-finanzas/movimientos', 'POST', {
        libro_id: personalLibroId,
        tipo_movimiento: 'transferencia',
        fecha: '2026-10-15',
        monto_centavos: '1000000',
        cuenta_origen_id: banco.id,
        cuenta_destino_id: presCuenta.id,
      })),
      409,
    );

    // 3. Gasto pagado con Inversión en X → 409.
    await conEstado(
      postMovimientoPersonal(solicitud(anaSesion.token, '/mis-finanzas/movimientos', 'POST', {
        libro_id: personalLibroId,
        tipo_movimiento: 'gasto',
        fecha: '2026-10-15',
        monto_centavos: '1000000',
        cuenta_origen_id: invCuenta.id,
        cuenta_destino_id: superCat.id,
      })),
      409,
    );

    // 4. Ingreso manual con 4.1.05 Ganancias de mis negocios → 409.
    await conEstado(
      postMovimientoPersonal(solicitud(anaSesion.token, '/mis-finanzas/movimientos', 'POST', {
        libro_id: personalLibroId,
        tipo_movimiento: 'ingreso',
        fecha: '2026-10-15',
        monto_centavos: '9000000',
        cuenta_origen_id: gananciasNeg.id,
        cuenta_destino_id: banco.id,
      })),
      409,
    );

    // 5. Propuesta por chat apuntando a cuenta espejo → 409.
    await expect(
      ejecutarComando(anaActor, 'proponer_movimiento_personal', randomUUID(), {
        libro_id: personalLibroId,
        tipo_movimiento: 'transferencia',
        fecha: '2026-10-15',
        monto_centavos: '1000000',
        texto_original: 'Transferencia indebida a inversión',
        cuenta_origen_id: banco.id,
        cuenta_destino_id: invCuenta.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });
  });

  test('Inversión personal nunca negativa (Experto #1 apertura + Arquitecto/B1 capital manual) y ganancia disponible descuenta 3.1.02 manual (Experto #2 / m8)', async () => {
    // Caso A (Experto #1): negocio con apertura Caja $1.000.000 / Capital $1.000.000 ANTES de activar Mis finanzas.
    const correoKiosco = `kiosco-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesKiosco = await entrar(correoKiosco, true);
    const actKiosco = await UsuarioAutenticado.desdeToken(sesKiosco.token, 'app');

    const kio = await conEstado(
      crearSujeto(solicitud(sesKiosco.token, '/sujetos', 'POST', {
        nombre: 'Kiosco Sonda',
        tipo: 'persona_humana',
        cuit: '20123456786',
        condicion: 'monotributo',
        categoria: 'D',
        desde: '2026-01-01',
      })),
      201,
    );
    const detKio = (await consultarSujeto(actKiosco, kio.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const libroKio = detKio.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actKiosco, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libroKio });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libroKio}::uuid`);

    const [ctasKio] = await conPostgres((bd) => bd<{ caja: string; capital: string; ventas: string; retiros: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${libroKio}::uuid and rol = 'caja') as caja,
        (select id from public.cuentas where libro_id = ${libroKio}::uuid and rol = 'capital') as capital,
        (select id from public.cuentas where libro_id = ${libroKio}::uuid and rol = 'ventas_salon') as ventas,
        (select id from public.cuentas where libro_id = ${libroKio}::uuid and rol = 'retiros_titular') as retiros
    `);

    // Apertura del kiosco: Caja $1.000.000 / 3.1.01 Capital $1.000.000.
    await ejecutarComando(actKiosco, 'registrar_asiento', randomUUID(), {
      libro_id: libroKio,
      fecha: '2026-01-01',
      tipo: 'apertura',
      motivo: 'Apertura inventada Kiosco Sonda',
      renglones: [
        { cuenta_id: ctasKio.caja, debe: '100000000' },
        { cuenta_id: ctasKio.capital, haber: '100000000' },
      ],
    });

    // Ahora activa Mis finanzas → Inversión en Kiosco Sonda nace espejada en $1.000.000.
    await ejecutarComando(actKiosco, 'inicializar_mis_finanzas', randomUUID(), {});
    const hoyKio = await hoyArgentina();
    const mesKio = hoyKio.slice(0, 7);
    const estKio1 = await consultarMisFinanzas(actKiosco, mesKio);
    const efKio = estKio1.cuentas.find((c) => c.grupo === 'efectivo')!;
    expect(estKio1.negocios_vinculados.find((n) => n.sujeto_id === kio.id)?.inversion_personal_centavos).toBe('100000000');

    // Primer retiro de $200.000 sin ganancia → Inversión en Kiosco Sonda = $800.000 (nunca negativa).
    await ejecutarComando(actKiosco, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: libroKio,
      cuenta_negocio_id: ctasKio.caja,
      cuenta_personal_id: efKio.id,
      fecha: hoyKio,
      monto_centavos: '20000000',
    });
    const estKio2 = await consultarMisFinanzas(actKiosco, mesKio);
    expect(estKio2.negocios_vinculados.find((n) => n.sujeto_id === kio.id)?.inversion_personal_centavos).toBe('80000000');
    expect(estKio2.negocios_vinculados.find((n) => n.sujeto_id === kio.id)?.inversion_disponible_centavos).toBe('80000000');

    // Experto #2 + m8: ventas $300.000 + retiro manual en 3.1.02 por $250.000 → ganancia disponible = $50.000.
    await ejecutarComando(actKiosco, 'registrar_asiento', randomUUID(), {
      libro_id: libroKio,
      fecha: hoyKio,
      tipo: 'manual',
      motivo: 'Ventas inventadas Kiosco Sonda',
      renglones: [
        { cuenta_id: ctasKio.caja, debe: '30000000' },
        { cuenta_id: ctasKio.ventas, haber: '30000000' },
      ],
    });
    await ejecutarComando(actKiosco, 'registrar_asiento', randomUUID(), {
      libro_id: libroKio,
      fecha: hoyKio,
      tipo: 'manual',
      motivo: 'Retiro manual fuera de operación vinculada',
      renglones: [
        { cuenta_id: ctasKio.retiros, debe: '25000000' },
        { cuenta_id: ctasKio.caja, haber: '25000000' },
      ],
    });

    const estKio3 = await consultarMisFinanzas(actKiosco, mesKio);
    expect(estKio3.negocios_vinculados.find((n) => n.sujeto_id === kio.id)?.ganancia_disponible_centavos).toBe('5000000');

    // m8: intentar retirar $300.000 como ganancia (superando los $50.000 disponibles) → 409 conflicto.
    await expect(
      ejecutarComando(actKiosco, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'retiro',
        negocio_libro_id: libroKio,
        cuenta_negocio_id: ctasKio.caja,
        cuenta_personal_id: efKio.id,
        fecha: hoyKio,
        monto_centavos: '30000000',
        monto_ganancia_centavos: '30000000',
        monto_devolucion_centavos: '0',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // Caso B (Arquitecto #1 / Revisor Claude B1): negocio ya con cuenta espejo en $0 al que se le carga
    // capital manual en 3.1.01 por $500.000 sin aporte espejo → retiro de $500.000 como devolución da 409.
    const negManual = await conEstado(
      crearSujeto(solicitud(sesKiosco.token, '/sujetos', 'POST', {
        nombre: 'Bar Sonda Manual',
        tipo: 'persona_humana',
        cuit: '20123456786',
        condicion: 'monotributo',
        categoria: 'D',
        desde: '2026-01-01',
      })),
      201,
    );
    const detMan = (await consultarSujeto(actKiosco, negManual.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const libroMan = detMan.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actKiosco, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libroMan });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libroMan}::uuid`);
    // Inicializamos las cuentas espejo cuando capital = 0.
    await ejecutarComando(actKiosco, 'inicializar_mis_finanzas', randomUUID(), {});
    const [ctasMan] = await conPostgres((bd) => bd<{ caja: string; capital: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${libroMan}::uuid and rol = 'caja') as caja,
        (select id from public.cuentas where libro_id = ${libroMan}::uuid and rol = 'capital') as capital
    `);
    await ejecutarComando(actKiosco, 'registrar_asiento', randomUUID(), {
      libro_id: libroMan,
      fecha: hoyKio,
      tipo: 'manual',
      motivo: 'Capital manual sin aporte espejo',
      renglones: [
        { cuenta_id: ctasMan.caja, debe: '50000000' },
        { cuenta_id: ctasMan.capital, haber: '50000000' },
      ],
    });
    await expect(
      ejecutarComando(actKiosco, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'retiro',
        negocio_libro_id: libroMan,
        cuenta_negocio_id: ctasMan.caja,
        cuenta_personal_id: efKio.id,
        fecha: hoyKio,
        monto_centavos: '50000000',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });
    const estMan = await consultarMisFinanzas(actKiosco, mesKio);
    expect(estMan.negocios_vinculados.find((n) => n.sujeto_id === negManual.id)?.inversion_personal_centavos).toBe('0');
  });

  test('Asientos espejo persona-negocio: aporte, ganancia, retiro partido ($150k → $100k ganancia + $50k devolución), tope inversión 409, préstamos con tope (M1) y rechazo en SRL', async () => {
    const estadoPer = await consultarMisFinanzas(anaActor, '2026-12');
    const bancoPer = estadoPer.cuentas.find((c) => c.nombre === 'Banco Norte')!;

    const [ctasNeg] = await conPostgres((bd) => bd<{ caja_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    const aporte = (await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      cuenta_personal_id: bancoPer.id,
      fecha: '2026-12-01',
      monto_centavos: '50000000',
    })) as { estado_espejo: string; asiento_negocio_id: string; asiento_personal_id: string };
    expect(aporte.estado_espejo).toBe('completo');
    expect(aporte.asiento_personal_id).toBeTruthy();

    await ejecutarComando(anaActor, 'registrar_asiento', randomUUID(), {
      libro_id: cafeLibroId,
      fecha: '2026-12-02',
      tipo: 'manual',
      motivo: 'Ventas inventadas de diciembre',
      renglones: [
        { cuenta_id: ctasNeg.caja_id, debe: '30000000' },
        { cuenta_id: ctasNeg.ventas_id, haber: '30000000' },
      ],
    });

    const ret1 = (await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      cuenta_personal_id: bancoPer.id,
      fecha: '2026-12-03',
      monto_centavos: '20000000',
    })) as { monto_ganancia_centavos: string; monto_devolucion_centavos: string };
    expect(ret1.monto_ganancia_centavos).toBe('20000000');
    expect(ret1.monto_devolucion_centavos).toBe('0');

    const ret2 = (await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      cuenta_personal_id: bancoPer.id,
      fecha: '2026-12-04',
      monto_centavos: '15000000',
    })) as { monto_ganancia_centavos: string; monto_devolucion_centavos: string };
    expect(ret2.monto_ganancia_centavos).toBe('10000000');
    expect(ret2.monto_devolucion_centavos).toBe('5000000');

    const trasRetiros = await consultarMisFinanzas(anaActor, '2026-12');
    expect(trasRetiros.total_ingresos_mes_centavos).toBe('30000000');
    const negVinc = trasRetiros.negocios_vinculados.find((n) => n.sujeto_id === cafeSujetoId)!;
    expect(negVinc.inversion_personal_centavos).toBe('45000000');
    expect(negVinc.inversion_disponible_centavos).toBe('45000000');

    // Tope de inversión (409).
    await expect(
      ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'retiro',
        negocio_libro_id: cafeLibroId,
        cuenta_negocio_id: ctasNeg.caja_id,
        cuenta_personal_id: bancoPer.id,
        fecha: '2026-12-05',
        monto_centavos: '45000100',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // M1: devolución de préstamo sin préstamo previo → 409.
    await expect(
      ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'devolucion_prestamo_a_negocio',
        negocio_libro_id: cafeLibroId,
        cuenta_negocio_id: ctasNeg.caja_id,
        cuenta_personal_id: bancoPer.id,
        fecha: '2026-12-05',
        monto_centavos: '1000000',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    await expect(
      ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'devolucion_prestamo_de_negocio',
        negocio_libro_id: cafeLibroId,
        cuenta_negocio_id: ctasNeg.caja_id,
        cuenta_personal_id: bancoPer.id,
        fecha: '2026-12-05',
        monto_centavos: '1000000',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // Préstamos unipersonal en ambos sentidos: no suman a ingresos ni gastos.
    await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      cuenta_personal_id: bancoPer.id,
      fecha: '2026-12-06',
      monto_centavos: '8000000',
    });
    await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_de_negocio',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      cuenta_personal_id: bancoPer.id,
      fecha: '2026-12-07',
      monto_centavos: '4000000',
    });

    const trasPrestamos = await consultarMisFinanzas(anaActor, '2026-12');
    expect(trasPrestamos.total_ingresos_mes_centavos).toBe('30000000');
    expect(trasPrestamos.total_gastos_mes_centavos).toBe('0');
    const negConPrest = trasPrestamos.negocios_vinculados.find((n) => n.sujeto_id === cafeSujetoId)!;
    expect(negConPrest.prestamo_a_negocio_centavos).toBe('8000000');
    expect(negConPrest.deuda_con_negocio_centavos).toBe('4000000');

    // Sociedades (persona_juridica) quedan afuera: 409.
    const socSesion = await entrar(sociedadCorreo, true);
    const socActor = await UsuarioAutenticado.desdeToken(socSesion.token, 'app');
    const soc = await conEstado(
      crearSujeto(solicitud(socSesion.token, '/sujetos', 'POST', {
        nombre: 'Sociedad Ejemplo SRL',
        tipo: 'persona_juridica',
        cuit: '30712345671',
        condicion: 'responsable_inscripto',
        desde: '2026-01-01',
      })),
      201,
    );
    const sujetoSoc = (await consultarSujeto(socActor, soc.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const socLibroId = sujetoSoc.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(socActor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: socLibroId });
    const [cajaSoc] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${socLibroId}::uuid and rol = 'caja'
    `);
    await expect(
      ejecutarComando(socActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'aporte',
        negocio_libro_id: socLibroId,
        cuenta_negocio_id: cajaSoc.id,
        fecha: '2026-12-08',
        monto_centavos: '1000000',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });
  });

  test('G5: el contador del negocio no ve el libro personal ni operaciones_vinculadas; aporte, préstamo y retiro dejan propuesta (B3/B4/Arquitecto #2)', async () => {
    const estadoInicialAna = await consultarMisFinanzas(anaActor, '2026-11');
    const superCat = estadoInicialAna.categorias_gasto.find((c) => c.nombre === 'Súper y almacén')!;
    const bancoPer = estadoInicialAna.cuentas.find((c) => c.nombre === 'Banco Norte')!;
    await ejecutarComando(anaActor, 'fijar_presupuesto_personal', randomUUID(), {
      libro_id: personalLibroId,
      cuenta_id: superCat.id,
      mes: '2026-11',
      monto_centavos: '5000000',
    });

    const [ctasNeg] = await conPostgres((bd) => bd<{ caja_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    // Operación completada por Ana (dueña) + ventas para que haya ganancia disponible.
    await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      cuenta_personal_id: bancoPer.id,
      fecha: '2026-12-09',
      monto_centavos: '5000000',
    });
    await ejecutarComando(anaActor, 'registrar_asiento', randomUUID(), {
      libro_id: cafeLibroId,
      fecha: '2026-12-09',
      tipo: 'manual',
      motivo: 'Ventas inventadas para retiro del contador',
      renglones: [
        { cuenta_id: ctasNeg.caja_id, debe: '2000000' },
        { cuenta_id: ctasNeg.ventas_id, haber: '2000000' },
      ],
    });

    // El contador no ve el libro personal ni presupuestos (RLS).
    const vistaContador = await consultarMisFinanzas(contadorActor, '2026-11');
    expect(vistaContador.inicializado).toBe(false);
    expect(vistaContador.cuentas).toEqual([]);
    expect(vistaContador.categorias_gasto).toEqual([]);

    const presupuestosVisiblesContador = await comoUsuario(contadorActor, async (tx) => {
      const { rows: [r] } = await sql<{ cantidad: number }>`
        select count(*)::int as cantidad from public.presupuestos_personales
      `.execute(tx);
      return r.cantidad;
    });
    expect(presupuestosVisiblesContador).toBe(0);

    // El contador carga un aporte, un préstamo al negocio y un retiro (sugiriendo todo devolución).
    const opAporteCont = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      fecha: '2026-12-10',
      monto_centavos: '3000000',
    })) as Record<string, unknown>;
    expect(opAporteCont.asiento_personal_id).toBeNull();
    expect(opAporteCont.estado_espejo).toBeNull();
    expect(opAporteCont.propuesta_personal_id).toBeNull();

    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      fecha: '2026-12-10',
      monto_centavos: '1000000',
    });

    const opRetiroCont = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      fecha: '2026-12-10',
      monto_centavos: '1000000',
      monto_ganancia_centavos: '0',
      monto_devolucion_centavos: '1000000',
    })) as Record<string, unknown>;
    expect(opRetiroCont.estado_espejo).toBeNull();
    expect(opRetiroCont.propuesta_personal_id).toBeNull();

    // Security Reviewer #1: el contador ve 0 filas en public.operaciones_vinculadas (ni completadas por Ana ni pendientes suyas).
    const filasOpVinculadasContador = await comoUsuario(contadorActor, async (tx) => {
      const { rows: [r] } = await sql<{ cantidad: number }>`
        select count(*)::int as cantidad from public.operaciones_vinculadas
      `.execute(tx);
      return r.cantidad;
    });
    expect(filasOpVinculadasContador).toBe(0);

    // La consulta comercial acotada devuelve solo campos comerciales (sin referencias personales).
    const comercialesContador = await listarOperacionesVinculadasComerciales(contadorActor, cafeLibroId);
    expect(comercialesContador.length).toBeGreaterThanOrEqual(4);
    for (const fila of comercialesContador) {
      expect(Object.keys(fila).sort()).toEqual([
        'asiento_negocio_id',
        'creado_en',
        'creado_por',
        'id',
        'monto_total_centavos',
        'negocio_libro_id',
        'tipo',
      ]);
    }

    // Dueña (sin cuenta_personal_id) carga aporte y préstamo: tampoco quedan huérfanos (Arquitecto #2).
    await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      fecha: '2026-12-11',
      monto_centavos: '500000',
    });
    await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      fecha: '2026-12-11',
      monto_centavos: '500000',
    });

    // En la bandeja de Ana aparecen TODAS las propuestas (aporte, préstamo y retiro).
    const estadoAna = await consultarMisFinanzas(anaActor, '2026-12');
    const propAporte = estadoAna.propuestas_pendientes.find((p) => p.tipo_movimiento === 'aporte_espejo' && p.monto_centavos === '3000000');
    const propPrestamo = estadoAna.propuestas_pendientes.find((p) => p.tipo_movimiento === 'prestamo_a_negocio_espejo' && p.monto_centavos === '1000000');
    const propRetiro = estadoAna.propuestas_pendientes.find((p) => p.tipo_movimiento === 'retiro_espejo' && p.monto_centavos === '1000000');
    const propAporteDuena = estadoAna.propuestas_pendientes.find((p) => p.tipo_movimiento === 'aporte_espejo' && p.monto_centavos === '500000');
    const propPrestamoDuena = estadoAna.propuestas_pendientes.find((p) => p.tipo_movimiento === 'prestamo_a_negocio_espejo' && p.monto_centavos === '500000');

    expect(propAporte).toBeDefined();
    expect(propPrestamo).toBeDefined();
    expect(propRetiro).toBeDefined();
    expect(propAporteDuena).toBeDefined();
    expect(propPrestamoDuena).toBeDefined();

    // Ana confirma aporte y préstamo del contador.
    await ejecutarComando(anaActor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: personalLibroId,
      propuesta_id: propAporte!.id,
      cuenta_personal_id: bancoPer.id,
    });
    await ejecutarComando(anaActor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: personalLibroId,
      propuesta_id: propPrestamo!.id,
      cuenta_personal_id: bancoPer.id,
    });

    // B3: Ana confirma el retiro del contador CAMBIANDO el reparto (toma $10.000 como ganancia en vez de la sugerencia del contador).
    const confRet = (await ejecutarComando(anaActor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: personalLibroId,
      propuesta_id: propRetiro!.id,
      cuenta_personal_id: bancoPer.id,
      monto_ganancia_centavos: '1000000',
      monto_devolucion_centavos: '0',
    })) as { estado: string; asiento_id: string };
    expect(confRet.estado).toBe('confirmada');
    expect(confRet.asiento_id).toBeTruthy();

    const [opConfirmada] = await conPostgres((bd) => bd<{ monto_ganancia_centavos: string; monto_devolucion_centavos: string; estado_espejo: string }[]>`
      select monto_ganancia_centavos::text, monto_devolucion_centavos::text, estado_espejo
      from public.operaciones_vinculadas
      where id = ${propRetiro!.operacion_vinculada_id!}::uuid
    `);
    expect(opConfirmada).toEqual({
      monto_ganancia_centavos: '1000000',
      monto_devolucion_centavos: '0',
      estado_espejo: 'completo',
    });
  });

  test('Integridad e inmutabilidad (m5, m6, m7, m15, m16, m19)', async () => {
    const estado = await consultarMisFinanzas(anaActor, '2026-10');
    const banco = estado.cuentas.find((c) => c.nombre === 'Banco Norte')!;
    const efectivo = estado.cuentas.find((c) => c.grupo === 'efectivo')!;
    const superCat = estado.categorias_gasto.find((c) => c.nombre === 'Súper y almacén')!;

    // Registramos un asiento de prueba para m5 y una operación vinculada para m7.
    const mov = (await ejecutarComando(anaActor, 'registrar_movimiento_personal', randomUUID(), {
      libro_id: personalLibroId,
      tipo_movimiento: 'gasto',
      fecha: '2026-10-20',
      monto_centavos: '100000',
      cuenta_origen_id: efectivo.id,
      cuenta_destino_id: superCat.id,
      descripcion: 'Prueba inmutabilidad m5',
    })) as { asiento_id: string };

    // m5: intentar cambiar operacion_id de un asiento en otra transacción → rechazado (asientos_inmutables).
    await expect(
      conPostgres((bd) => bd`
        update public.asientos set operacion_id = ${randomUUID()}::uuid where id = ${mov.asiento_id}::uuid
      `),
    ).rejects.toThrow(/asiento registrado no se edita|asientos_inmutables/i);

    // m6: intentar cambiar motivo junto con operacion_id dentro de la misma transacción de creación → rechazado.
    await expect(
      conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({
            sub: anaSesion.id,
            role: 'authenticated',
            aal: 'aal2',
            actor_tipo: 'persona',
            canal: 'app',
          })}, true)`;
          const [{ res }] = await tx<{ res: { id: string } }[]>`
            select finperz_privado.registrar_asiento(
              ${personalLibroId}::uuid,
              '2026-10-21'::date,
              'manual',
              'Asiento para m6',
              jsonb_build_array(
                jsonb_build_object('cuenta_id', ${superCat.id}::uuid, 'debe', '100000'),
                jsonb_build_object('cuenta_id', ${efectivo.id}::uuid, 'haber', '100000')
              ),
              'persona',
              'app'
            ) as res
          `;
          await tx`
            update public.asientos
            set operacion_id = ${randomUUID()}::uuid, motivo = 'Motivo alterado'
            where id = ${res.id}::uuid
          `;
        });
      }),
    ).rejects.toThrow(/asiento registrado no se edita|asientos_inmutables/i);

    // m7: intentar editar o borrar una operación vinculada → rechazado (operaciones_vinculadas_inmutables).
    const [cajaNeg] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'caja'
    `);
    const opM7 = (await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: cajaNeg.id,
      cuenta_personal_id: banco.id,
      fecha: '2026-10-22',
      monto_centavos: '100000',
    })) as { operacion_id: string };

    await expect(
      conPostgres((bd) => bd`
        update public.operaciones_vinculadas set monto_total_centavos = 999999 where id = ${opM7.operacion_id}::uuid
      `),
    ).rejects.toThrow(/operación vinculada no se edita|operaciones_vinculadas_inmutables/i);

    await expect(
      conPostgres((bd) => bd`
        delete from public.operaciones_vinculadas where id = ${opM7.operacion_id}::uuid
      `),
    ).rejects.toThrow(/operación vinculada no se borra|operaciones_vinculadas_inmutables/i);

    // m15: presupuesto con cuenta de OTRO libro (y FK compuesta en SQL) → rechazado.
    const [gastoOtroLibro] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and tipo = 'egreso' and imputable limit 1
    `);
    await expect(
      ejecutarComando(anaActor, 'fijar_presupuesto_personal', randomUUID(), {
        libro_id: personalLibroId,
        cuenta_id: gastoOtroLibro.id,
        mes: '2026-10',
        monto_centavos: '1000000',
      }),
    ).rejects.toThrow();

    await expect(
      conPostgres((bd) => bd`
        insert into public.presupuestos_personales (libro_id, cuenta_id, mes, monto_centavos, actualizado_por)
        values (${personalLibroId}::uuid, ${gastoOtroLibro.id}::uuid, '2026-08-01'::date, 1000000, ${anaSesion.id}::uuid)
      `),
    ).rejects.toThrow(/presupuestos_personales_cuenta_mismo_libro|foreign key/i);

    // m16: presupuesto sobre una cuenta que NO es de gasto (p. ej. Banco Norte) → rechazado.
    await expect(
      ejecutarComando(anaActor, 'fijar_presupuesto_personal', randomUUID(), {
        libro_id: personalLibroId,
        cuenta_id: banco.id,
        mes: '2026-10',
        monto_centavos: '1000000',
      }),
    ).rejects.toThrow(/categoría de gasto/i);

    // m19: pago de tarjeta hacia una cuenta que NO es pasivo (p. ej. Efectivo) → rechazado.
    await expect(
      ejecutarComando(anaActor, 'registrar_movimiento_personal', randomUUID(), {
        libro_id: personalLibroId,
        tipo_movimiento: 'pago_tarjeta',
        fecha: '2026-10-22',
        monto_centavos: '100000',
        cuenta_origen_id: banco.id,
        cuenta_destino_id: efectivo.id,
      }),
    ).rejects.toThrow(/pago de tarjeta/i);
  });

  async function hoyArgentina(): Promise<string> {
    const [row] = await conPostgres((bd) => bd<{ hoy: string }[]>`select finperz_privado.hoy_en_argentina()::text as hoy`);
    return row.hoy;
  }

  async function saldoEspejoPersonal(personalLibroId: string, negocioSujetoId: string, rol: string): Promise<string> {
    const [row] = await conPostgres((bd) => bd<{ saldo: string }[]>`
      select coalesce(sum(case when p.rol = 'deudas_con_negocios' then r.haber - r.debe else r.debe - r.haber end), 0)::text as saldo
      from public.cuentas c
      join public.cuentas p on p.id = c.padre_id
      left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = ${personalLibroId}::uuid and c.negocio_id = ${negocioSujetoId}::uuid and p.rol = ${rol}
    `);
    return row.saldo;
  }

  async function saldoEspejoEsperado(negocioLibroId: string, rol: string): Promise<string> {
    const [row] = await conPostgres((bd) => bd<{ saldo: string }[]>`
      select finperz_privado.saldo_espejo_esperado(${negocioLibroId}::uuid, ${rol})::text as saldo
    `);
    return row.saldo;
  }

  test('Espejo sin doble conteo al activar o al confirmar primera operación del contador, fecha previa y formato argentino (Experto #1, N1, N1-b, M-c, a2)', async () => {
    const hoy = await hoyArgentina();

    // Helper para comparar Inversión en X personal contra capital vigente del negocio (3.1.01 - devoluciones).
    async function capitalVigenteNegocio(negLibroId: string): Promise<string> {
      const [row] = await conPostgres((bd) => bd<{ vigente: string }[]>`
        select (
          coalesce((
            select sum(r.haber - r.debe)::bigint
            from public.renglones r
            join public.cuentas c on c.id = r.cuenta_id
            where c.libro_id = ${negLibroId}::uuid and c.rol = 'capital'
          ), 0)
          - coalesce((
            select sum(ov.monto_devolucion_centavos)::bigint
            from public.operaciones_vinculadas ov
            where ov.negocio_libro_id = ${negLibroId}::uuid
              and ov.tipo = 'retiro'
              and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
          ), 0)
        )::text as vigente
      `);
      return row.vigente;
    }

    // --- D1 + S1 + S3 + N1-b: Carla responde «No», registra operaciones previas (incl. fecha vieja) y luego activa Mis finanzas ---
    const carlaCorreo = `carla.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const carlaSesion = await entrar(carlaCorreo, true);
    const carlaActor = await UsuarioAutenticado.desdeToken(carlaSesion.token, 'app');

    await ejecutarComando(carlaActor, 'responder_vos', randomUUID(), { nombre: 'Carla Inventada' });
    await ejecutarComando(carlaActor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: false,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const taller = await conEstado(
      crearSujeto(solicitud(carlaSesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Ejemplo',
        tipo: 'persona_humana',
        cuit: '27222222228',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const tallerSuj = (await consultarSujeto(carlaActor, taller.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const tallerLibroId = tallerSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(carlaActor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: tallerLibroId });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${tallerLibroId}::uuid`);

    const [ctasTaller] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${tallerLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${tallerLibroId}::uuid and rol = 'capital') as capital_id
    `);

    // Capital manual $1.000.000
    await ejecutarComando(carlaActor, 'registrar_asiento', randomUUID(), {
      libro_id: tallerLibroId,
      fecha: '2026-01-10',
      tipo: 'manual',
      motivo: 'Capital inicial Taller Ejemplo',
      renglones: [
        { cuenta_id: ctasTaller.caja_id, debe: '100000000' },
        { cuenta_id: ctasTaller.capital_id, haber: '100000000' },
      ],
    });
    // Sin libro personal: aporte $300.000 (hoy), retiro devolución $200.000 (hoy), aporte $10.000 (01/06/2026, fecha vieja N1-b)
    await ejecutarComando(carlaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: tallerLibroId,
      cuenta_negocio_id: ctasTaller.caja_id,
      fecha: hoy,
      monto_centavos: '30000000',
    });
    await ejecutarComando(carlaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: tallerLibroId,
      cuenta_negocio_id: ctasTaller.caja_id,
      fecha: hoy,
      monto_centavos: '20000000',
    });
    await ejecutarComando(carlaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: tallerLibroId,
      cuenta_negocio_id: ctasTaller.caja_id,
      fecha: '2026-06-01',
      monto_centavos: '1000000',
    });

    const initCarla = (await ejecutarComando(carlaActor, 'inicializar_mis_finanzas', randomUUID(), {})) as {
      libro_id: string;
    };
    const estadoCarlaAntes = await consultarMisFinanzas(carlaActor, hoy.slice(0, 7));
    const efectivoCarla = estadoCarlaAntes.cuentas.find((c) => c.grupo === 'efectivo')!;
    const negCarlaAntes = estadoCarlaAntes.negocios_vinculados.find((n) => n.sujeto_id === taller.id)!;
    // Al activar, el aporte previo al arranque ($10.000 del 01/06/2026) entra en la apertura ($1.010.000),
    // mientras que las 2 operaciones de hoy quedan pendientes y excluidas de la apertura para no contarse dos veces.
    expect(negCarlaAntes.inversion_personal_centavos).toBe('101000000');
    expect(estadoCarlaAntes.propuestas_pendientes).toHaveLength(2);

    // Confirmar las 2 propuestas pendientes de hoy.
    for (const prop of estadoCarlaAntes.propuestas_pendientes) {
      await ejecutarComando(carlaActor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: initCarla.libro_id,
        propuesta_id: prop.id,
        cuenta_personal_id: efectivoCarla.id,
      });
    }
    const estadoCarlaDespues = await consultarMisFinanzas(carlaActor, hoy.slice(0, 7));
    const negCarlaDespues = estadoCarlaDespues.negocios_vinculados.find((n) => n.sujeto_id === taller.id)!;
    expect(negCarlaDespues.inversion_personal_centavos).toBe('111000000');
    expect(negCarlaDespues.inversion_personal_centavos).toBe(await capitalVigenteNegocio(tallerLibroId));

    // --- S2 / D2 / Arquitecto #2 y #3: Dana ya tiene Mis finanzas activa, crea negocios nuevos y el contador carga primero ---
    const danaCorreo = `dana.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const danaSesion = await entrar(danaCorreo, true);
    const danaActor = await UsuarioAutenticado.desdeToken(danaSesion.token, 'app');
    const initDana = (await ejecutarComando(danaActor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Dana Inventada',
    })) as { libro_id: string };
    const estadoDana0 = await consultarMisFinanzas(danaActor, hoy.slice(0, 7));
    const efectivoDana = estadoDana0.cuentas.find((c) => c.grupo === 'efectivo')!;

    // Negocio 1 (S2/D2): capital $100.000 + contador carga primer aporte $20.000 antes de existir espejo
    const kiosco = await conEstado(
      crearSujeto(solicitud(danaSesion.token, '/sujetos', 'POST', {
        nombre: 'Kiosco Ejemplo',
        tipo: 'persona_humana',
        cuit: '27333333339',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const kioscoSuj = (await consultarSujeto(danaActor, kiosco.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const kioscoLibroId = kioscoSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(danaActor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: kioscoLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${kiosco.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctasKiosco] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${kioscoLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${kioscoLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(danaActor, 'registrar_asiento', randomUUID(), {
      libro_id: kioscoLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial Kiosco',
      renglones: [
        { cuenta_id: ctasKiosco.caja_id, debe: '10000000' },
        { cuenta_id: ctasKiosco.capital_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: kioscoLibroId,
      cuenta_negocio_id: ctasKiosco.caja_id,
      fecha: hoy,
      monto_centavos: '2000000',
    });
    const estadoDanaK = await consultarMisFinanzas(danaActor, hoy.slice(0, 7));
    const propAporteK = estadoDanaK.propuestas_pendientes.find((p) => p.tipo_movimiento === 'aporte_espejo')!;
    await ejecutarComando(danaActor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: initDana.libro_id,
      propuesta_id: propAporteK.id,
      cuenta_personal_id: efectivoDana.id,
    });
    const trasKiosco = await consultarMisFinanzas(danaActor, hoy.slice(0, 7));
    const negKiosco = trasKiosco.negocios_vinculados.find((n) => n.sujeto_id === kiosco.id)!;
    expect(negKiosco.inversion_personal_centavos).toBe('12000000');
    expect(negKiosco.inversion_personal_centavos).toBe(await capitalVigenteNegocio(kioscoLibroId));

    // Negocio 2 (S3 / Arquitecto #3 / a2): capital $100.000 + contador carga retiro devolución $40.000 antes de existir espejo
    const libreria = await conEstado(
      crearSujeto(solicitud(danaSesion.token, '/sujetos', 'POST', {
        nombre: 'Librería Ejemplo',
        tipo: 'persona_humana',
        cuit: '27444444458',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const libSuj = (await consultarSujeto(danaActor, libreria.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const libLibroId = libSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(danaActor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${libreria.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctasLib] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${libLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${libLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(danaActor, 'registrar_asiento', randomUUID(), {
      libro_id: libLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial Librería',
      renglones: [
        { cuenta_id: ctasLib.caja_id, debe: '10000000' },
        { cuenta_id: ctasLib.capital_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: libLibroId,
      cuenta_negocio_id: ctasLib.caja_id,
      fecha: hoy,
      monto_centavos: '4000000',
    });
    const estadoDanaL = await consultarMisFinanzas(danaActor, hoy.slice(0, 7));
    const propRetiroL = estadoDanaL.propuestas_pendientes.find((p) => p.tipo_movimiento === 'retiro_espejo')!;
    await ejecutarComando(danaActor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: initDana.libro_id,
      propuesta_id: propRetiroL.id,
      cuenta_personal_id: efectivoDana.id,
    });
    const trasLib = await consultarMisFinanzas(danaActor, hoy.slice(0, 7));
    const negLib = trasLib.negocios_vinculados.find((n) => n.sujeto_id === libreria.id)!;
    expect(negLib.inversion_personal_centavos).toBe('6000000');
    expect(negLib.inversion_personal_centavos).toBe(await capitalVigenteNegocio(libLibroId));

    // M-c: formato argentino ($ 60.000,00) en los mensajes 409 de tope.
    await expect(
      ejecutarComando(danaActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'retiro',
        negocio_libro_id: libLibroId,
        cuenta_negocio_id: ctasLib.caja_id,
        cuenta_personal_id: efectivoDana.id,
        fecha: hoy,
        monto_centavos: '7000000',
      }),
    ).rejects.toThrow(/\$ 60\.000,00/);
  }, 60_000);

  test('Concurrencia: confirmar devolución y registrar otro retiro en paralelo nunca deja inversión negativa (Arquitecto #1)', async () => {
    const hoy = await hoyArgentina();
    const correo = `carrera.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Carrera Inventada',
    })) as { libro_id: string };
    const estado0 = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivoPer = estado0.cuentas.find((c) => c.grupo === 'efectivo')!;

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Bazar Carrera',
        tipo: 'persona_humana',
        cuit: '20555555556',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);

    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    // Capital $1.000, venta $1.000 y aporte del dueño $10 → inversión personal $1.010, capital vigente $1.010.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial Bazar Carrera',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '100000' },
        { cuenta_id: ctas.capital_id, haber: '100000' },
      ],
    });
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Venta inicial Bazar Carrera',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '100000' },
        { cuenta_id: ctas.ventas_id, haber: '100000' },
      ],
    });
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: efectivoPer.id,
      fecha: hoy,
      monto_centavos: '1000',
    });

    // El contador registra un retiro de $1.000 que queda pendiente.
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '100000',
    });
    const estadoConProp = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const propRetiro = estadoConProp.propuestas_pendientes.find((p) => p.tipo_movimiento === 'retiro_espejo')!;

    const claims = JSON.stringify({
      sub: sesion.id,
      role: 'authenticated',
      aal: 'aal2',
      actor_tipo: 'persona',
      canal: 'app',
    });

    // Transacción A: confirma la propuesta como devolución ($1.000) y mantiene abierta la tx 400 ms antes del COMMIT.
    const txA = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${claims}, true)`;
        await tx`
          select finperz_privado.confirmar_propuesta_personal(
            ${init.libro_id}::uuid,
            ${tx.json({
              propuesta_id: propRetiro.id,
              cuenta_personal_id: efectivoPer.id,
              monto_ganancia_centavos: '0',
              monto_devolucion_centavos: '100000',
            })},
            'persona',
            'app'
          )
        `;
        await tx`select pg_sleep(0.4)`;
      });
    });

    // Transacción B: 100 ms después intenta registrar otro retiro de $1.000 como devolución en otra conexión.
    const txB = (async () => {
      await new Promise((r) => setTimeout(r, 100));
      await conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${claims}, true)`;
          await tx`
            select finperz_privado.registrar_operacion_vinculada(
              ${tx.json({
                tipo: 'retiro',
                negocio_libro_id: negLibroId,
                cuenta_negocio_id: ctas.caja_id,
                cuenta_personal_id: efectivoPer.id,
                fecha: hoy,
                monto_centavos: '100000',
                monto_ganancia_centavos: '0',
                monto_devolucion_centavos: '100000',
              })},
              'persona',
              'app'
            )
          `;
        });
      });
    })();

    const [resA, resB] = await Promise.allSettled([txA, txB]);
    if (resA.status === 'rejected') {
      const err = resA.reason as { message?: string; where?: string; detail?: string };
      throw new Error(`txA falló: ${err.message ?? String(resA.reason)} | where=${err.where ?? ''} | detail=${err.detail ?? ''}`);
    }
    expect(resA.status).toBe('fulfilled');
    expect(resB.status).toBe('rejected');
    if (resB.status === 'rejected') {
      expect(String(resB.reason)).toMatch(/inversión disponible|retiro_supera_inversion_disponible/i);
    }

    const estadoFinal = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const invFinal = estadoFinal.negocios_vinculados.find((n) => n.sujeto_id === neg.id)!;
    expect(BigInt(invFinal.inversion_personal_centavos)).toBe(1000n);
  }, 30_000);

  test('Protecciones de confirmación, cuentas espejo, saldos iniciales y disponibles (m8c, m10c, m10n, c1, c2, c5, c6, s1, s3)', async () => {
    const hoy = await hoyArgentina();
    const correo = `prot.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Prot Inventada',
    })) as { libro_id: string };
    const estado0 = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivoPer = estado0.cuentas.find((c) => c.grupo === 'efectivo')!;
    const superCat = estado0.categorias_gasto.find((c) => c.nombre === 'Súper y almacén')!;

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Estudio Prot',
        tipo: 'persona_humana',
        cuit: '20666666667',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);

    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    // Capital $100.000, venta $40.000.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial Estudio Prot',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Venta inicial Estudio Prot',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '4000000' },
        { cuenta_id: ctas.ventas_id, haber: '4000000' },
      ],
    });

    // Creamos cuentas espejo con un aporte de $100 (10000 centavos) para poder probar c1/c2/s1.
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: efectivoPer.id,
      fecha: hoy,
      monto_centavos: '10000',
    });
    const [ctaEspejoInv] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas
      where libro_id = ${init.libro_id}::uuid and negocio_id = ${neg.id}::uuid and nombre like 'Inversión en %'
    `);

    // s1: saldos iniciales rechaza categoría de gasto y cuenta espejo (FZ409).
    await expect(
      ejecutarComando(actor, 'registrar_saldos_iniciales_personales', randomUUID(), {
        libro_id: init.libro_id,
        saldos: [{ cuenta_id: superCat.id, monto_centavos: '500000' }],
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });
    await expect(
      ejecutarComando(actor, 'registrar_saldos_iniciales_personales', randomUUID(), {
        libro_id: init.libro_id,
        saldos: [{ cuenta_id: ctaEspejoInv.id, monto_centavos: '500000' }],
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // s3: saldos iniciales rechaza cuentas repetidas (FZ400).
    await expect(
      ejecutarComando(actor, 'registrar_saldos_iniciales_personales', randomUUID(), {
        libro_id: init.libro_id,
        saldos: [
          { cuenta_id: efectivoPer.id, monto_centavos: '500000' },
          { cuenta_id: efectivoPer.id, monto_centavos: '300000' },
        ],
      }),
    ).rejects.toThrow(/no repitas la misma cuenta/i);

    // c2: registrar_operacion_vinculada rechaza una cuenta espejo como cuenta_personal_id
    // en un tipo que no tiene además la guarda de disponibilidad personal en pesos (#520).
    await expect(
      ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'prestamo_a_negocio',
        negocio_libro_id: negLibroId,
        cuenta_negocio_id: ctas.caja_id,
        cuenta_personal_id: ctaEspejoInv.id,
        fecha: hoy,
        monto_centavos: '100000',
      }),
    ).rejects.toThrow(/cuenta personal propia/i);

    // El contador registra un retiro de $110.000 (ganancia disponible $40.000, inversión disponible $100.100).
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '11000000',
    });
    const estadoConRetiro = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const propRetiro = estadoConRetiro.propuestas_pendientes.find((p) => p.tipo_movimiento === 'retiro_espejo')!;

    // c1: confirmar_propuesta_personal rechaza una cuenta espejo como cuenta_personal_id.
    await expect(
      ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propRetiro.id,
        cuenta_personal_id: ctaEspejoInv.id,
      }),
    ).rejects.toThrow(/cuenta personal propia/i);

    // m8c: al confirmar con otro reparto, no puede exceder ganancia disponible ($40.000).
    await expect(
      ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propRetiro.id,
        cuenta_personal_id: efectivoPer.id,
        monto_ganancia_centavos: '8000000',
        monto_devolucion_centavos: '3000000',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // m10c: al confirmar con otro reparto, no puede exceder inversión disponible ($100.100).
    await expect(
      ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propRetiro.id,
        cuenta_personal_id: efectivoPer.id,
        monto_ganancia_centavos: '0',
        monto_devolucion_centavos: '11000000',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // m10n: con $70.000 ya comprometidos como devolución en el retiro anterior, el contador (sin libro personal)
    // solo tiene $30.100 de inversión disponible en el negocio: un 2do retiro de $50.000 como devolución falla con 409.
    await expect(
      ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'retiro',
        negocio_libro_id: negLibroId,
        cuenta_negocio_id: ctas.caja_id,
        fecha: hoy,
        monto_centavos: '5000000',
        monto_ganancia_centavos: '0',
        monto_devolucion_centavos: '5000000',
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // c5 y c6: el contador carga préstamos y sus devoluciones; intentar confirmar las devoluciones antes de confirmar
    // los préstamos (saldo personal 0) debe fallar con 409 en confirmar_propuesta_personal.
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '500000',
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '500000',
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '300000',
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '300000',
    });

    const estadoConPrest = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const propDevA = estadoConPrest.propuestas_pendientes.find((p) => p.tipo_movimiento === 'devolucion_prestamo_a_negocio_espejo')!;
    const propDevDe = estadoConPrest.propuestas_pendientes.find((p) => p.tipo_movimiento === 'devolucion_prestamo_de_negocio_espejo')!;

    await expect(
      ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propDevA.id,
        cuenta_personal_id: efectivoPer.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    await expect(
      ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propDevDe.id,
        cuenta_personal_id: efectivoPer.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });
  }, 45_000);

  test('Seguridad en funciones security definer: operaciones_vinculadas_comerciales (v1) y disponibles_negocio_personal (v2)', async () => {
    // Aseguramos al menos 1 operación vinculada en Café Ejemplo aunque este test corra aislado tras un db reset.
    const [ctasCafe] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'caja'
    `);
    const estadoAna = await consultarMisFinanzas(anaActor, '2026-12');
    const bancoAna = estadoAna.cuentas.find((c) => c.nombre === 'Banco Norte')!;
    await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasCafe.caja_id,
      cuenta_personal_id: bancoAna.id,
      fecha: '2026-12-12',
      monto_centavos: '100000',
    });

    const ajenoCorreo = `ajeno.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const ajenoSesion = await entrar(ajenoCorreo, true);
    const ajenoActor = await UsuarioAutenticado.desdeToken(ajenoSesion.token, 'app');

    // v1: el contador sí ve las filas comerciales, pero alguien sin permiso 'ver' recibe 0 filas.
    const comercialesContador = await listarOperacionesVinculadasComerciales(contadorActor, cafeLibroId);
    expect(comercialesContador.length).toBeGreaterThanOrEqual(1);
    const comercialesAjeno = await listarOperacionesVinculadasComerciales(ajenoActor, cafeLibroId);
    expect(comercialesAjeno).toEqual([]);

    // v2: el contador (con permiso 'ver' y 'confirmar_propuestas', pero NO dueño) recibe 0 filas en disponibles_negocio_personal.
    const disponiblesContador = await comoUsuario(contadorActor, async (tx) => {
      const { rows } = await sql`
        select * from public.disponibles_negocio_personal(${cafeLibroId}::uuid)
      `.execute(tx);
      return rows;
    });
    expect(disponiblesContador).toEqual([]);

    // Y Ana (dueña) sí recibe su fila de disponibles.
    const disponiblesAna = await comoUsuario(anaActor, async (tx) => {
      const { rows } = await sql`
        select * from public.disponibles_negocio_personal(${cafeLibroId}::uuid)
      `.execute(tx);
      return rows;
    });
    expect(disponiblesAna).toHaveLength(1);
  });

  test('Saldos iniciales: operaciones anteriores a fecha_arranque entran en apertura sin descontar dos veces del Banco (Experto #1, S6)', async () => {
    const hoy = await hoyArgentina();
    const correo = `s6.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Sofía Inventada' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: false,
      cuentas_personales: [],
      uso_mixto: [],
    });

    // Negocio 1: aporte $30.000 el 01/06/2026 sin libro personal.
    const negA = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Estudio Sofía',
        tipo: 'persona_humana',
        cuit: '27777777772',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negASuj = (await consultarSujeto(actor, negA.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negALibroId = negASuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negALibroId });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${negALibroId}::uuid`);
    const [ctasA] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negALibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negALibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negALibroId,
      cuenta_negocio_id: ctasA.caja_id,
      fecha: '2026-06-01',
      monto_centavos: '3000000',
    });

    // Negocio 2: capital $100.000 + venta $10.000 + retiro $40.000 ($10k ganancia + $30k devolución) el 01/06/2026 sin libro personal.
    const negB = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Local Sofía',
        tipo: 'persona_humana',
        cuit: '27888888883',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negBSuj = (await consultarSujeto(actor, negB.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negBLibroId = negBSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negBLibroId });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${negBLibroId}::uuid`);
    const [ctasB] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negBLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negBLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negBLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negBLibroId,
      fecha: '2026-01-10',
      tipo: 'manual',
      motivo: 'Capital inicial Local Sofía',
      renglones: [
        { cuenta_id: ctasB.caja_id, debe: '10000000' },
        { cuenta_id: ctasB.capital_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negBLibroId,
      fecha: '2026-02-10',
      tipo: 'manual',
      motivo: 'Venta previa Local Sofía',
      renglones: [
        { cuenta_id: ctasB.caja_id, debe: '1000000' },
        { cuenta_id: ctasB.ventas_id, haber: '1000000' },
      ],
    });
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negBLibroId,
      cuenta_negocio_id: ctasB.caja_id,
      fecha: '2026-06-01',
      monto_centavos: '4000000',
    });

    // Hoy se activa Mis finanzas y se carga el saldo inicial: Banco $100.000.
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {})) as { libro_id: string };
    const banco = (await ejecutarComando(actor, 'crear_cuenta_personal', randomUUID(), {
      libro_id: init.libro_id,
      tipo_cuenta: 'bancos',
      nombre: 'Banco Sofía',
      moneda: 'ARS',
    })) as { id: string };
    await ejecutarComando(actor, 'registrar_saldos_iniciales_personales', randomUUID(), {
      libro_id: init.libro_id,
      saldos: [{ cuenta_id: banco.id, monto_centavos: '10000000' }],
    });

    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estado.propuestas_pendientes).toHaveLength(0);
    expect(estado.cuentas.find((c) => c.id === banco.id)?.saldo_centavos).toBe('10000000');
    expect(estado.negocios_vinculados.find((n) => n.sujeto_id === negA.id)?.inversion_personal_centavos).toBe('3000000');
    expect(estado.negocios_vinculados.find((n) => n.sujeto_id === negB.id)?.inversion_personal_centavos).toBe('7000000');

    // Ganancias de mis negocios (4.1.05) no se infla con el retiro de junio.
    const [gan] = await conPostgres((bd) => bd<{ saldo: string }[]>`
      select coalesce(sum(r.haber - r.debe), 0)::text as saldo
      from public.renglones r
      join public.cuentas c on c.id = r.cuenta_id
      where c.libro_id = ${init.libro_id}::uuid and c.rol = 'ganancias_negocios'
    `);
    expect(gan.saldo).toBe('0');
  }, 45_000);

  test('Concurrencia k1: dos retiros simultáneos del contador sin libro personal respetan el tope (Arquitecto #2)', async () => {
    const hoy = await hoyArgentina();
    const correo = `k1.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // El dueño NO activó Mis finanzas.
    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Bazar K1',
        tipo: 'persona_humana',
        cuit: '20777777778',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    // Capital $1.000 + ingreso $1.000 = $2.000 disponibles.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital Bazar K1',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '100000' },
        { cuenta_id: ctas.capital_id, haber: '100000' },
      ],
    });
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Venta Bazar K1',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '100000' },
        { cuenta_id: ctas.ventas_id, haber: '100000' },
      ],
    });

    const claimsContador = JSON.stringify({
      sub: contadorSesion.id,
      role: 'authenticated',
      aal: 'aal2',
      actor_tipo: 'persona',
      canal: 'app',
    });

    const txA = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${claimsContador}, true)`;
        await tx`
          select finperz_privado.registrar_operacion_vinculada(
            ${tx.json({
              tipo: 'retiro',
              negocio_libro_id: negLibroId,
              cuenta_negocio_id: ctas.caja_id,
              fecha: hoy,
              monto_centavos: '150000',
            })},
            'persona',
            'app'
          )
        `;
        await tx`select pg_sleep(0.5)`;
      });
    });

    const txB = (async () => {
      await new Promise((r) => setTimeout(r, 120));
      await conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${claimsContador}, true)`;
          await tx`
            select finperz_privado.registrar_operacion_vinculada(
              ${tx.json({
                tipo: 'retiro',
                negocio_libro_id: negLibroId,
                cuenta_negocio_id: ctas.caja_id,
                fecha: hoy,
                monto_centavos: '150000',
              })},
              'persona',
              'app'
            )
          `;
        });
      });
    })();

    const [resA, resB] = await Promise.allSettled([txA, txB]);
    expect(resA.status).toBe('fulfilled');
    expect(resB.status).toBe('rejected');
    if (resB.status === 'rejected') {
      expect(String(resB.reason)).toMatch(/\$ 500,00|retiro_supera_inversion_disponible/i);
    }
  }, 30_000);

  test('Concurrencia k1a: confirmar retiro como ganancia espera un gasto paralelo en el negocio (Revisor Claude R2)', async () => {
    const hoy = await hoyArgentina();
    const correo = `k1a.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Juana Inventada',
    })) as { libro_id: string };
    const estado0 = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivoPer = estado0.cuentas.find((c) => c.grupo === 'efectivo')!;

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Feria K1A',
        tipo: 'persona_humana',
        cuit: '27666666661',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; ventas_id: string; gasto_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'ventas_salon') as ventas_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and tipo = 'egreso' and imputable order by codigo limit 1) as gasto_id
    `);

    // Ventas $100.000; contador registra retiro $100.000 pendiente.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Ventas Feria K1A',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.ventas_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '10000000',
    });
    const propRetiro = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).propuestas_pendientes.find(
      (p) => p.tipo_movimiento === 'retiro_espejo',
    )!;

    const claimsContador = JSON.stringify({
      sub: contadorSesion.id,
      role: 'authenticated',
      aal: 'aal2',
      actor_tipo: 'persona',
      canal: 'app',
    });
    const claimsDuena = JSON.stringify({
      sub: sesion.id,
      role: 'authenticated',
      aal: 'aal2',
      actor_tipo: 'persona',
      canal: 'app',
    });

    // Tx A: contador carga un gasto de $60.000 en el negocio y mantiene la tx abierta 500 ms.
    const txA = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${claimsContador}, true)`;
        await tx`
          select finperz_privado.registrar_asiento(
            ${negLibroId}::uuid,
            ${hoy}::date,
            'manual',
            'Gasto paralelo Feria K1A',
            ${tx.json([
              { cuenta_id: ctas.gasto_id, debe: '6000000' },
              { cuenta_id: ctas.caja_id, haber: '6000000' },
            ])},
            'persona',
            'app'
          )
        `;
        await tx`select pg_sleep(0.5)`;
      });
    });

    // Tx B: 120 ms después, la dueña confirma el retiro de $100.000 como ganancia.
    const txB = (async () => {
      await new Promise((r) => setTimeout(r, 120));
      await conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${claimsDuena}, true)`;
          await tx`
            select finperz_privado.confirmar_propuesta_personal(
              ${init.libro_id}::uuid,
              ${tx.json({
                propuesta_id: propRetiro.id,
                cuenta_personal_id: efectivoPer.id,
                monto_ganancia_centavos: '10000000',
                monto_devolucion_centavos: '0',
              })},
              'persona',
              'app'
            )
          `;
        });
      });
    })();

    const [resA, resB] = await Promise.allSettled([txA, txB]);
    expect(resA.status).toBe('fulfilled');
    expect(resB.status).toBe('rejected');
    if (resB.status === 'rejected') {
      expect(String(resB.reason)).toMatch(/\$ 40\.000,00|retiro_supera_ganancia_disponible/i);
    }
  }, 30_000);

  test('Fecha de arranque en camino del contador y aporte revertido en apertura (Arquitecto #3, f13, n2)', async () => {
    const hoy = await hoyArgentina();

    // --- f13: dueño ya tiene Mis finanzas activa (fecha_arranque = hoy), contador registra operación con fecha anterior ---
    const correoF = `f13.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesionF = await entrar(correoF, true);
    const actorF = await UsuarioAutenticado.desdeToken(sesionF.token, 'app');
    const initF = (await ejecutarComando(actorF, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Fede Inventado',
    })) as { libro_id: string };

    const negF = await conEstado(
      crearSujeto(solicitud(sesionF.token, '/sujetos', 'POST', {
        nombre: 'Taller F13',
        tipo: 'persona_humana',
        cuit: '20888888889',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negFSuj = (await consultarSujeto(actorF, negF.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negFLibroId = negFSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actorF, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negFLibroId });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${negFLibroId}::uuid`);
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${negF.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctasF] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${negFLibroId}::uuid and rol = 'caja'
    `);

    // f13 (opción a): con Mis finanzas activa, una operación anterior al arranque cargada por el contador
    // se suma a la apertura con su asiento de ajuste personal, sin propuesta contra Banco ni filtrar datos (G5).
    const opF = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negFLibroId,
      cuenta_negocio_id: ctasF.caja_id,
      fecha: '2026-06-01',
      monto_centavos: '2500000',
    })) as { operacion_id: string; asiento_negocio_id: string };
    const [opFFila] = await conPostgres((bd) => bd<{
      estado_espejo: string; personal_libro_id: string | null;
      asiento_personal_id: string | null; asiento_ajuste_apertura_id: string | null;
    }[]>`
      select estado_espejo, personal_libro_id, asiento_personal_id, asiento_ajuste_apertura_id
      from public.operaciones_vinculadas where id = ${opF.operacion_id}::uuid
    `);
    expect(opFFila.estado_espejo).toBe('incluida_en_apertura');
    expect(opFFila.personal_libro_id).toBe(initF.libro_id);
    expect(opFFila.asiento_personal_id).toBeNull();
    expect(opFFila.asiento_ajuste_apertura_id).toBeTruthy();
    const estadoF = await consultarMisFinanzas(actorF, hoy.slice(0, 7));
    expect(estadoF.propuestas_pendientes).toHaveLength(0);
    const [opsF] = await conPostgres((bd) => bd<{ cantidad: string }[]>`
      select count(*)::text as cantidad from public.operaciones_vinculadas where negocio_libro_id = ${negFLibroId}::uuid
    `);
    expect(opsF.cantidad).toBe('1');
    const [esperadoF] = await conPostgres((bd) => bd<{ s: string }[]>`
      select finperz_privado.saldo_espejo_esperado(${negFLibroId}::uuid, 'inversion_negocios')::text as s
    `);
    expect(esperadoF.s).toBe('2500000');
    const [espejoF] = await conPostgres((bd) => bd<{ saldo: string }[]>`
      select coalesce(sum(r.debe - r.haber), 0)::text as saldo
      from public.cuentas c
      join public.cuentas p on p.id = c.padre_id
      join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = ${initF.libro_id}::uuid and c.negocio_id = ${negF.id}::uuid and p.rol = 'inversion_negocios'
    `);
    expect(espejoF.saldo).toBe(esperadoF.s);

    // --- n2: aporte pendiente revertido en el negocio antes de crear el espejo NO se resta en la apertura ---
    const correoN2 = `n2.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesionN2 = await entrar(correoN2, true);
    const actorN2 = await UsuarioAutenticado.desdeToken(sesionN2.token, 'app');
    const negN2 = await conEstado(
      crearSujeto(solicitud(sesionN2.token, '/sujetos', 'POST', {
        nombre: 'Local N2',
        tipo: 'persona_humana',
        cuit: '20999999981',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negN2Suj = (await consultarSujeto(actorN2, negN2.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negN2LibroId = negN2Suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actorN2, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negN2LibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${negN2.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctasN2] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negN2LibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negN2LibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actorN2, 'registrar_asiento', randomUUID(), {
      libro_id: negN2LibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial Local N2',
      renglones: [
        { cuenta_id: ctasN2.caja_id, debe: '10000000' },
        { cuenta_id: ctasN2.capital_id, haber: '10000000' },
      ],
    });
    const aporteN2 = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negN2LibroId,
      cuenta_negocio_id: ctasN2.caja_id,
      fecha: hoy,
      monto_centavos: '3000000',
    })) as { asiento_negocio_id: string };
    await ejecutarComando(actorN2, 'revertir_asiento', randomUUID(), {
      asiento_id: aporteN2.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Error en aporte N2',
    });

    await ejecutarComando(actorN2, 'inicializar_mis_finanzas', randomUUID(), {});
    const estadoN2 = await consultarMisFinanzas(actorN2, hoy.slice(0, 7));
    expect(estadoN2.negocios_vinculados.find((n) => n.sujeto_id === negN2.id)?.inversion_personal_centavos).toBe('10000000');
  }, 45_000);

  test('Concurrencia M1: activar Mis finanzas en paralelo con un aporte del contador no deja operación colgada', async () => {
    const hoy = await hoyArgentina();
    const correo = `m1.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Bar Gala M1',
        tipo: 'persona_humana',
        cuit: '27555555550',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital Bar Gala M1',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });

    const claimsContador = JSON.stringify({
      sub: contadorSesion.id,
      role: 'authenticated',
      aal: 'aal2',
      actor_tipo: 'persona',
      canal: 'app',
    });
    const claimsDuena = JSON.stringify({
      sub: sesion.id,
      role: 'authenticated',
      aal: 'aal2',
      actor_tipo: 'persona',
      canal: 'app',
    });

    const txA = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${claimsContador}, true)`;
        await tx`
          select finperz_privado.registrar_operacion_vinculada(
            ${tx.json({
              tipo: 'aporte',
              negocio_libro_id: negLibroId,
              cuenta_negocio_id: ctas.caja_id,
              fecha: hoy,
              monto_centavos: '3000000',
            })},
            'persona',
            'app'
          )
        `;
        await tx`select pg_sleep(0.5)`;
      });
    });

    const txB = (async () => {
      await new Promise((r) => setTimeout(r, 120));
      await conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${claimsDuena}, true)`;
          await tx`select finperz_privado.inicializar_mis_finanzas('{}'::jsonb)`;
        });
      });
    })();

    const [resA, resB] = await Promise.allSettled([txA, txB]);
    expect(resA.status).toBe('fulfilled');
    expect(resB.status).toBe('fulfilled');

    const [op] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo from public.operaciones_vinculadas where negocio_libro_id = ${negLibroId}::uuid
    `);
    expect(op.estado_espejo).toBe('pendiente_personal');
    const estadoFinal = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinal.propuestas_pendientes.some((p) => p.tipo_movimiento === 'aporte_espejo')).toBe(true);
  }, 30_000);

  test('Protecciones espejo: no se descarta propuesta espejo y operación confirmada se revierte con su propia reversa (M2, decisión CEO)', async () => {
    const hoy = await hoyArgentina();
    const correo = `m2m3.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Iris Inventada',
    })) as { libro_id: string };
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Vivero M2M3',
        tipo: 'persona_humana',
        cuit: '27333333347',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja'
    `);

    // M2: contador registra aporte → dueña intenta descartar la propuesta espejo → 409.
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '3000000',
    });
    const propEspejo = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).propuestas_pendientes.find(
      (p) => p.tipo_movimiento === 'aporte_espejo',
    )!;
    await expect(
      ejecutarComando(actor, 'descartar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propEspejo.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // Confirmar la propuesta y luego revertir el asiento del negocio: según decisión del CEO,
    // la propuesta ya confirmada NO se toca y cada pata se corrige con su propia reversa.
    await ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: init.libro_id,
      propuesta_id: propEspejo.id,
      cuenta_personal_id: ef.id,
    });
    const completo = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '2000000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };

    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: completo.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Reversa pata negocio (decisión CEO)',
    });
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: completo.asiento_personal_id,
      fecha: hoy,
      motivo: 'Reversa pata personal (decisión CEO)',
    });

    const [propConf] = await conPostgres((bd) => bd<{ estado: string }[]>`
      select estado from public.propuestas_personales where id = ${propEspejo.id}::uuid
    `);
    expect(propConf.estado).toBe('confirmada');
  }, 45_000);

  test('Opción b (#141 punto 5): revertir asiento del negocio descarta sola la propuesta pendiente con auditoría y rechaza confirmarla (Experto #2, R1, Arquitecto #1)', async () => {
    const hoy = await hoyArgentina();
    const correo = `p5.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Eva Inventada',
    })) as { sujeto_id: string; libro_id: string };
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Eva P5',
        tipo: 'persona_humana',
        cuit: '27444444466',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital Taller Eva P5',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });
    const aporte = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '3000000',
    })) as { asiento_negocio_id: string };
    const retiro = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '2000000',
    })) as { asiento_negocio_id: string };
    const aporteConfirmado = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '1500000',
    })) as { asiento_negocio_id: string };

    const pendientesAntes = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).propuestas_pendientes;
    const propAporte = pendientesAntes.find(
      (p) => p.tipo_movimiento === 'aporte_espejo' && p.monto_centavos === '3000000',
    )!;
    const propRetiro = pendientesAntes.find((p) => p.tipo_movimiento === 'retiro_espejo')!;
    const propConfirmada = pendientesAntes.find(
      (p) => p.tipo_movimiento === 'aporte_espejo' && p.monto_centavos === '1500000',
    )!;

    // Confirmar una propuesta espejo ANTES de revertir su asiento del negocio (control rv2):
    // según decisión del CEO, las ya confirmadas NO se tocan al revertir el asiento del negocio.
    await ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: init.libro_id,
      propuesta_id: propConfirmada.id,
      cuenta_personal_id: ef.id,
    });

    // Revertir los tres asientos en el negocio (incluso desde el contador sin acceso al libro personal).
    await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
      asiento_id: aporte.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Anulación aporte Taller Eva P5',
    });
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: retiro.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Anulación retiro Taller Eva P5',
    });
    await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
      asiento_id: aporteConfirmado.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Anulación aporte ya confirmado Taller Eva P5',
    });

    // Intentar confirmar las pendientes después de revertir falla con 409 (ya fueron descartadas automáticamente).
    await expect(
      ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propAporte.id,
        cuenta_personal_id: ef.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });
    await expect(
      ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: propRetiro.id,
        cuenta_personal_id: ef.id,
      }),
    ).rejects.toMatchObject({ codigo: 'conflicto' });

    // La propuesta ya confirmada NO se toca (sigue 'confirmada').
    const [propConfDespues] = await conPostgres((bd) => bd<{ estado: string }[]>`
      select estado from public.propuestas_personales where id = ${propConfirmada.id}::uuid
    `);
    expect(propConfDespues.estado).toBe('confirmada');

    // Ambas propuestas pendientes se descartaron solas en la misma transacción y ya no figuran como pendientes.
    const estadoDespues = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoDespues.propuestas_pendientes).toHaveLength(0);

    // En auditoría quedó el motivo exacto SOLO para las dos pendientes (sin auditoría de descarte para la ya confirmada).
    const auditorias = await conPostgres((bd) => bd<{ motivo: string; propuesta_id: string }[]>`
      select detalle->>'motivo' as motivo, detalle->>'propuesta_id' as propuesta_id
      from public.auditoria
      where sujeto_id = ${init.sujeto_id}::uuid
        and accion = 'descartar_propuesta_personal'
        and detalle->>'motivo' = 'descartada porque se revirtió el asiento del negocio'
    `);
    expect(auditorias.map((a) => a.propuesta_id).sort()).toEqual([propAporte.id, propRetiro.id].sort());
  }, 45_000);

  test('Reversa rv6: inicializar_mis_finanzas ignora operaciones vinculadas cuyo asiento del negocio ya está revertido (Arquitecto #2)', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);

    const correo = `rv6.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // Negocio unipersonal creado ANTES de activar Mis finanzas.
    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Lara RV6',
        tipo: 'persona_humana',
        cuit: '27444444474',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Capital inicial Taller Lara RV6',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });

    // Sin libro personal todavía, el contador carga dos aportes (uno de hoy y uno anterior al arranque) y revierte ambos.
    const aporteHoy = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '3000000',
    })) as { operacion_vinculada_id: string; asiento_negocio_id: string };
    const aporteAyer = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '2000000',
    })) as { operacion_vinculada_id: string; asiento_negocio_id: string };

    await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
      asiento_id: aporteHoy.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Anulación aporte hoy RV6',
    });
    await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
      asiento_id: aporteAyer.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Anulación aporte ayer RV6',
    });

    // Al activar Mis finanzas, no debe levantar ninguna de las operaciones revertidas ni para propuesta ni para apertura.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Lara Inventada' });

    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estado.propuestas_pendientes).toHaveLength(0);

    const ops = await conPostgres((bd) => bd<{ id: string; estado_espejo: string; personal_libro_id: string | null }[]>`
      select id, estado_espejo, personal_libro_id
      from public.operaciones_vinculadas
      where asiento_negocio_id in (${aporteHoy.asiento_negocio_id}::uuid, ${aporteAyer.asiento_negocio_id}::uuid)
    `);
    expect(ops).toHaveLength(2);
    for (const op of ops) {
      expect(op.estado_espejo).toBe('sin_libro_personal');
      expect(op.personal_libro_id).toBeNull();
    }

    const ctaInv = estado.cuentas.find((c) => c.nombre === 'Inversión en Taller Lara RV6')!;
    expect(ctaInv.saldo_centavos).toBe('10000000');
  }, 45_000);

  test('Reversa rv5: disponibles_negocio_para_retiro ignora retiros cuyo asiento del negocio ya está revertido (Arquitecto #3)', async () => {
    const hoy = await hoyArgentina();
    const correo = `rv5.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Bruno RV5',
        tipo: 'persona_humana',
        cuit: '27444444482',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    // Capital $100.000 + ganancia $50.000 = $150.000 disponibles ($50.000 ganancia + $100.000 inversión).
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital Taller Bruno RV5',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Ventas Taller Bruno RV5',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '5000000' },
        { cuenta_id: ctas.ventas_id, haber: '5000000' },
      ],
    });

    // Activar Mis finanzas después de cargar el capital para que Inversión en Taller Bruno RV5 nazca en $100.000.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Bruno Inventado' });
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    // El contador registra un retiro de $120.000 ($50.000 ganancia + $70.000 devolución) y luego lo revierte.
    const retiroRev = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '12000000',
    })) as { asiento_negocio_id: string };
    await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
      asiento_id: retiroRev.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Anulación retiro Taller Bruno RV5',
    });

    // El retiro revertido no debe seguir descontando ganancia ni inversión disponibles.
    const [disp] = await comoUsuario(actor, async (tx) => {
      const { rows } = await sql<{
        ganancia_disponible: string;
        inversion_negocio_disponible: string;
        inversion_disponible: string;
      }>`
        select ganancia_disponible, inversion_negocio_disponible, inversion_disponible
        from public.disponibles_negocio_personal(${negLibroId}::uuid)
      `.execute(tx);
      return rows;
    });
    expect(disp.ganancia_disponible).toBe('5000000');
    expect(disp.inversion_negocio_disponible).toBe('10000000');
    expect(disp.inversion_disponible).toBe('10000000');

    // La dueña puede retirar los $120.000 completos ($50.000 ganancia + $70.000 devolución) sin bloqueo falso.
    const retiroNuevo = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '12000000',
    })) as { monto_ganancia_centavos: string; monto_devolucion_centavos: string };
    expect(retiroNuevo.monto_ganancia_centavos).toBe('5000000');
    expect(retiroNuevo.monto_devolucion_centavos).toBe('7000000');
  }, 45_000);

  test('Reversa rv7: revertir una operación incluida_en_apertura corrige el libro personal (Parte 2/3)', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);

    const correo = `rv7.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Sofía RV7',
        tipo: 'persona_humana',
        cuit: '27444444490',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Capital inicial Taller Sofía RV7',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });

    // Antes de activar Mis finanzas, el contador carga un aporte de fecha anterior al arranque.
    const aportePrevio = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '3000000',
    })) as { asiento_negocio_id: string };

    // Al activar Mis finanzas hoy, el aporte previo queda marcado incluida_en_apertura.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Sofía Inventada' });

    const [op] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo from public.operaciones_vinculadas
      where asiento_negocio_id = ${aportePrevio.asiento_negocio_id}::uuid
    `);
    expect(op.estado_espejo).toBe('incluida_en_apertura');

    // Al revertir el asiento del negocio, rv7 ya no existe: se genera la corrección personal automática.
    await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
      asiento_id: aportePrevio.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Reversa sobre operación incluida en apertura',
    });

    const [corregida] = await conPostgres((bd) => bd<{
      personal_libro_id: string; asiento_correccion_id: string; correccion_libro_id: string;
      correccion_tipo: string; actor_tipo: string; aprobado_por: string | null;
    }[]>`
      select ov.personal_libro_id, ov.asiento_correccion_id, a.libro_id as correccion_libro_id,
        a.tipo as correccion_tipo, a.actor_tipo, a.aprobado_por
      from public.operaciones_vinculadas ov
      join public.asientos a on a.id = ov.asiento_correccion_id
      where ov.asiento_negocio_id = ${aportePrevio.asiento_negocio_id}::uuid
    `);
    expect(corregida, 'Parte 2/3: la reversa de incluida_en_apertura genera corrección personal.').toBeDefined();
    expect(corregida.correccion_libro_id).toBe(corregida.personal_libro_id);
    expect(corregida.correccion_tipo).toBe('manual');
    expect(corregida.actor_tipo).toBe('proceso');
    expect(corregida.aprobado_por).toBeNull();

    const [reversas] = await conPostgres((bd) => bd<{ cantidad: string }[]>`
      select count(*)::text as cantidad from public.asientos where revierte_a = ${aportePrevio.asiento_negocio_id}::uuid
    `);
    expect(reversas.cantidad).toBe('1');
  }, 45_000);

  test('Medio de pago obligatorio (Codex #1): rechaza cuenta de ingresos en operaciones con el titular sin escribir en ningún libro', async () => {
    const hoy = await hoyArgentina();
    const correo = `mp.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller MedioPago V5',
        tipo: 'persona_humana',
        cuit: '20444444410',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Venta inicial Taller MedioPago V5',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '300000' },
        { cuenta_id: ctas.ventas_id, haber: '300000' },
      ],
    });
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Mora Inventada' });
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    for (const tipo of ['retiro', 'aporte', 'prestamo_a_negocio'] as const) {
      await expect(
        ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
          tipo,
          negocio_libro_id: negLibroId,
          cuenta_negocio_id: ctas.ventas_id,
          cuenta_personal_id: ef.id,
          fecha: hoy,
          monto_centavos: '300000',
        }),
      ).rejects.toMatchObject({
        codigo: 'entrada',
        message: expect.stringMatching(/medio de pago/i),
      });
    }

    const [ops] = await conPostgres((bd) => bd<{ cantidad: string }[]>`
      select count(*)::text as cantidad from public.operaciones_vinculadas where negocio_libro_id = ${negLibroId}::uuid
    `);
    expect(ops.cantidad).toBe('0');
    const [ventas] = await conPostgres((bd) => bd<{ saldo: string }[]>`
      select coalesce(sum(haber - debe), 0)::text as saldo from public.renglones where cuenta_id = ${ctas.ventas_id}::uuid
    `);
    expect(ventas.saldo).toBe('300000');
  }, 45_000);

  test('Reversa rv8 (Codex #2): rechaza revertir aporte o préstamo ya devuelto indicando qué devolución revertir primero', async () => {
    const hoy = await hoyArgentina();
    const correo = `rv8.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Reversa RV8',
        tipo: 'persona_humana',
        cuit: '20444444429',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja'
    `);

    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Tomás Inventado' });
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    // Caso aporte $2.000 + retiro $2.000 como devolución (inversión queda en $0).
    const aporte = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '200000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };
    const retiroDev = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '200000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };

    // Contador intenta revertir la pata negocio del aporte → 409 con mensaje genérico sin fecha ni monto (G5).
    await expect(
      ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
        asiento_id: aporte.asiento_negocio_id,
        fecha: hoy,
        motivo: 'Intento revertir aporte devuelto (negocio)',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/hay retiros o devoluciones posteriores de este negocio que dependen de él/i),
    });

    // Dueña intenta revertir la pata personal del aporte → 409 indicando la devolución.
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: aporte.asiento_personal_id,
        fecha: hoy,
        motivo: 'Intento revertir aporte devuelto (personal)',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este aporte todavía: hay retiros o devoluciones posteriores de este negocio que dependen de él/i),
    });

    // Caso préstamo $5.000 + devolución $2.000 → revertir préstamo rechaza en ambas patas.
    const prestamo = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '500000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '200000',
    });

    await expect(
      ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
        asiento_id: prestamo.asiento_negocio_id,
        fecha: hoy,
        motivo: 'Intento revertir préstamo devuelto (negocio)',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él/i),
    });
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: prestamo.asiento_personal_id,
        fecha: hoy,
        motivo: 'Intento revertir préstamo devuelto (personal)',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él/i),
    });

    // Si se revierte primero la devolución del retiro (ambas patas), ahora sí se puede revertir el aporte.
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: retiroDev.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Revertir devolución primero (negocio)',
    });
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: retiroDev.asiento_personal_id,
      fecha: hoy,
      motivo: 'Revertir devolución primero (personal)',
    });
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: aporte.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Ahora sí revertir aporte (negocio)',
    });
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: aporte.asiento_personal_id,
      fecha: hoy,
      motivo: 'Ahora sí revertir aporte (personal)',
    });
  }, 45_000);

  test('Apertura préstamos S9/S9b (Experto #1): préstamos anteriores al arranque abren Préstamo a X y Deuda con X sin duplicar pendientes', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);

    const correo = `s9.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Préstamos S9',
        tipo: 'persona_humana',
        cuit: '20444444437',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Capital inicial Taller Préstamos S9',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });

    // S9: préstamo al negocio $50.000 anterior al arranque + préstamo $10.000 de hoy (pendiente, NO entra en apertura).
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '5000000',
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '1000000',
    });
    // S9b: préstamo del negocio $30.000 anterior al arranque.
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '3000000',
    });

    // Activar Mis finanzas: Préstamo a X debe abrir en $50.000 y Deuda con X en $30.000 (excluyendo el de hoy).
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Clara Inventada' });
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const ef = estado.cuentas.find((c) => c.grupo === 'efectivo')!;
    const ctaPres = estado.cuentas.find((c) => c.nombre === 'Préstamo a Taller Préstamos S9')!;
    const ctaDeuda = estado.cuentas.find((c) => c.nombre === 'Deuda con Taller Préstamos S9')!;
    expect(ctaPres.saldo_centavos).toBe('5000000');
    expect(ctaDeuda.saldo_centavos).toBe('3000000');

    // Una devolución posterior de $20.000 sobre el préstamo al negocio y $10.000 sobre la deuda funcionan sin 409.
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '2000000',
    });
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '1000000',
    });

    const estadoDespues = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoDespues.cuentas.find((c) => c.nombre === 'Préstamo a Taller Préstamos S9')!.saldo_centavos).toBe('3000000');
    expect(estadoDespues.cuentas.find((c) => c.nombre === 'Deuda con Taller Préstamos S9')!.saldo_centavos).toBe('2000000');
  }, 45_000);

  test('Cuestionario «Sí» sin activar S10 (Experto #2): aporte y préstamo del dueño no fallan y quedan sin_libro_personal hasta activar', async () => {
    const hoy = await hoyArgentina();
    const correo = `s10.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // Responde «Sí» en R0 (crea sujeto + libro personal con 0 cuentas) pero TODAVÍA NO activa Mis finanzas.
    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Diego Inventado' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: true,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller S10',
        tipo: 'persona_humana',
        cuit: '20444444445',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja'
    `);

    // Aporte y préstamo del dueño deben funcionar sin fallar con «codigo: es obligatorio».
    const aporte = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '4000000',
    })) as { estado_espejo: string };
    const prestamo = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '2500000',
    })) as { estado_espejo: string };
    expect(aporte.estado_espejo).toBe('sin_libro_personal');
    expect(prestamo.estado_espejo).toBe('sin_libro_personal');

    // Al activar explícitamente después, las dos operaciones de hoy pasan a propuestas pendientes.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Diego Inventado' });
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estado.propuestas_pendientes).toHaveLength(2);
  }, 45_000);

  test('G5 en rv8 (Experto + Arquitecto #1): contador recibe mensaje genérico sin fecha ni monto al revertir aporte y titular recibe el detalle', async () => {
    const hoy = await hoyArgentina();
    const correo = `rv8g5.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller G5 RV8',
        tipo: 'persona_humana',
        cuit: '20444444453',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    // Ganancia $6.300 + aporte $3.700 = $10.000 disponibles; retiro de $10.000 se reparte $6.300 ganancia / $3.700 devolución.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Venta inicial Taller G5 RV8',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '630000' },
        { cuenta_id: ctas.ventas_id, haber: '630000' },
      ],
    });
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Camila Inventada' });
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    const aporte = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '370000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };

    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '1000000',
    });

    // Contador intenta revertir el aporte en el negocio → mensaje genérico SIN fecha ni monto de la devolución ($ 3.700,00).
    let mensajeContador = '';
    let codigoContador = '';
    try {
      await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
        asiento_id: aporte.asiento_negocio_id,
        fecha: hoy,
        motivo: 'Intento contador revertir aporte mixto',
      });
    } catch (err) {
      mensajeContador = err instanceof Error ? err.message : String(err);
      codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
    }
    expect(mensajeContador).toMatch(/hay retiros o devoluciones posteriores de este negocio que dependen de él/i);
    expect(codigoContador).toBe('conflicto');
    expect(mensajeContador).not.toMatch(/3\.700/);
    expect(mensajeContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);

    // La titular también recibe el mensaje genérico sin fecha ni monto en ambas patas.
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: aporte.asiento_negocio_id,
        fecha: hoy,
        motivo: 'Intento titular revertir aporte mixto (negocio)',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este aporte todavía: hay retiros o devoluciones posteriores de este negocio que dependen de él/i),
    });
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: aporte.asiento_personal_id,
        fecha: hoy,
        motivo: 'Intento titular revertir aporte mixto (personal)',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este aporte todavía: hay retiros o devoluciones posteriores de este negocio que dependen de él/i),
    });
  }, 45_000);

  test('Ventana R0 a activación (Arquitecto #2): inicializar_mis_finanzas fija fecha_arranque en hoy y clasifica operaciones previas como incluida_en_apertura', async () => {
    const hoy = await hoyArgentina();
    const hace30 = new Date(`${hoy}T12:00:00Z`);
    hace30.setUTCDate(hace30.getUTCDate() - 30);
    const fechaR0 = hace30.toISOString().slice(0, 10);
    const hace10 = new Date(`${hoy}T12:00:00Z`);
    hace10.setUTCDate(hace10.getUTCDate() - 10);
    const fechaIntermedia = hace10.toISOString().slice(0, 10);

    const correo = `r0win.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // R0 con «Sí» crea el libro personal vacío; simulamos que ocurrió hace 30 días.
    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Lucía Inventada' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: true,
      cuentas_personales: [],
      uso_mixto: [],
    });
    await conPostgres((bd) => bd`
      update public.libros l
      set fecha_arranque = ${fechaR0}::date
      from public.sujetos s
      where s.id = l.sujeto_id and s.clase = 'personal' and s.titular_id = ${sesion.id}::uuid and l.plan = 'personal'
    `);

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Ventana R0',
        tipo: 'persona_humana',
        cuit: '27444444504',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaR0,
      tipo: 'manual',
      motivo: 'Capital inicial Taller Ventana R0',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });

    // Operación vinculada entre la fecha de R0 y la activación real hoy.
    const opIntermedia = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaIntermedia,
      monto_centavos: '2000000',
    })) as { asiento_negocio_id: string };

    // Hoy activa Mis finanzas: fecha_arranque debe actualizarse a hoy y la op intermedia quedar incluida_en_apertura sin propuesta.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Lucía Inventada' });

    const [libroPer] = await conPostgres((bd) => bd<{ fecha_arranque: string }[]>`
      select l.fecha_arranque::text as fecha_arranque
      from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      where s.clase = 'personal' and s.titular_id = ${sesion.id}::uuid and l.plan = 'personal'
    `);
    expect(libroPer.fecha_arranque).toBe(hoy);

    const [op] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo from public.operaciones_vinculadas where asiento_negocio_id = ${opIntermedia.asiento_negocio_id}::uuid
    `);
    expect(op.estado_espejo).toBe('incluida_en_apertura');

    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estado.propuestas_pendientes).toHaveLength(0);
    expect(estado.cuentas.find((c) => c.nombre === 'Inversión en Taller Ventana R0')!.saldo_centavos).toBe('12000000');
  }, 45_000);

  test('Apertura S9/S9b con devolución pendiente (Arquitecto #3): suma la devolución pendiente al abrir y queda exacta al confirmar', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);

    const correo = `s9dev.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller DevPend S9',
        tipo: 'persona_humana',
        cuit: '20444444518',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Capital inicial Taller DevPend S9',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });

    // S9: préstamo de $50.000 ayer + devolución de $20.000 hoy (pendiente al activar).
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '5000000',
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '2000000',
    });

    // S9b: préstamo del negocio de $30.000 ayer + devolución de $10.000 hoy (pendiente al activar).
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '3000000',
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '1000000',
    });

    // Activar Mis finanzas: Préstamo inicial = $50.000 y Deuda inicial = $30.000 (no $30.000 / $20.000).
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Nicolás Inventado',
    })) as { libro_id: string };
    const estadoAntes = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const ef = estadoAntes.cuentas.find((c) => c.grupo === 'efectivo')!;
    expect(estadoAntes.cuentas.find((c) => c.nombre === 'Préstamo a Taller DevPend S9')!.saldo_centavos).toBe('5000000');
    expect(estadoAntes.cuentas.find((c) => c.nombre === 'Deuda con Taller DevPend S9')!.saldo_centavos).toBe('3000000');
    expect(estadoAntes.propuestas_pendientes).toHaveLength(2);

    // Al confirmar ambas devoluciones pendientes, los saldos quedan exactos: $30.000 y $20.000.
    for (const prop of estadoAntes.propuestas_pendientes) {
      await ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
        libro_id: init.libro_id,
        propuesta_id: prop.id,
        cuenta_personal_id: ef.id,
      });
    }
    const estadoDespues = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoDespues.cuentas.find((c) => c.nombre === 'Préstamo a Taller DevPend S9')!.saldo_centavos).toBe('3000000');
    expect(estadoDespues.cuentas.find((c) => c.nombre === 'Deuda con Taller DevPend S9')!.saldo_centavos).toBe('2000000');
  }, 45_000);

  test('Lista permitida P1 (Codex + Arquitecto #4): rechaza revertir manualmente las tres aperturas espejo (Inversión, Préstamo y Deuda)', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);

    const correo = `p1ap.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Apertura P1',
        tipo: 'persona_humana',
        cuit: '20444444488',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Capital inicial Taller Apertura P1',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '5000000',
    });
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer,
      monto_centavos: '3000000',
    });

    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Paula Inventada',
    })) as { libro_id: string };
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    // Registrar devoluciones posteriores ($20.000 de préstamo y $10.000 de deuda).
    const devPres = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '2000000',
    })) as { asiento_personal_id: string };
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '1000000',
    });

    const aperturas = await conPostgres((bd) => bd<{ id: string; motivo: string }[]>`
      select id, motivo from public.asientos
      where libro_id = ${init.libro_id}::uuid
        and motivo in (
          'Inversión inicial en Taller Apertura P1',
          'Préstamo inicial a Taller Apertura P1',
          'Deuda inicial con Taller Apertura P1'
        )
    `);
    expect(aperturas).toHaveLength(3);

    // Ninguna de las tres aperturas espejo se puede revertir manualmente (409).
    for (const ap of aperturas) {
      await expect(
        ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
          asiento_id: ap.id,
          fecha: hoy,
          motivo: `Intento revertir ${ap.motivo}`,
        }),
      ).rejects.toMatchObject({
        codigo: 'conflicto',
        message: expect.stringMatching(/No se puede revertir manualmente este asiento sobre una cuenta vinculada a un negocio/i),
      });
    }

    // Los tres saldos espejo quedan intactos (nunca negativos).
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estado.cuentas.find((c) => c.nombre === 'Inversión en Taller Apertura P1')!.saldo_centavos).toBe('10000000');
    expect(estado.cuentas.find((c) => c.nombre === 'Préstamo a Taller Apertura P1')!.saldo_centavos).toBe('3000000');
    expect(estado.cuentas.find((c) => c.nombre === 'Deuda con Taller Apertura P1')!.saldo_centavos).toBe('2000000');

    // Control positivo: revertir la pata personal de una devolución (que SÍ es ov.asiento_personal_id) sí se acepta.
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: devPres.asiento_personal_id,
      fecha: hoy,
      motivo: 'Reversa permitida de devolución personal',
    });
  }, 45_000);

  test('Reversa comercial manual de préstamos (Codex vuelta 6): rechaza revertir préstamo o deuda manual del negocio ya devueltos en ambos sentidos sin filtrar datos al contador', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);

    const correo = `rv8neg.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Préstamo Manual',
        tipo: 'persona_humana',
        cuit: '20444444526',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{
      caja_id: string;
      capital_id: string;
      deudas_socios_id: string;
      socios_id: string;
    }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'deudas_socios') as deudas_socios_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'socios') as socios_id
    `);

    // Capital $100.000 + préstamo al negocio $50.000 y préstamo del negocio $30.000 registrados A MANO antes de activar.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Capital inicial Taller Préstamo Manual',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });
    const asientoPresManual = (await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Préstamo manual del titular al negocio',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '5000000' },
        { cuenta_id: ctas.deudas_socios_id, haber: '5000000' },
      ],
    })) as { id: string };
    const asientoDeudaManual = (await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Préstamo manual del negocio al titular',
      renglones: [
        { cuenta_id: ctas.socios_id, debe: '3000000' },
        { cuenta_id: ctas.caja_id, haber: '3000000' },
      ],
    })) as { id: string };

    // Activar Mis finanzas (S9/S9b abre $50.000 y $30.000) y cargar devoluciones de $20.000 y $10.000.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Martín Inventado' });
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    const devPres = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '2000000',
    })) as { asiento_negocio_id: string };
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '1000000',
    });

    // Contador intenta revertir ambos asientos manuales originales → 409 genérico SIN fecha ni monto (G5).
    for (const [etiqueta, asientoId] of [
      ['préstamo manual', asientoPresManual.id],
      ['deuda manual', asientoDeudaManual.id],
    ] as const) {
      let msgContador = '';
      let codigoContador = '';
      try {
        await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento contador revertir ${etiqueta}`,
        });
      } catch (err) {
        msgContador = err instanceof Error ? err.message : String(err);
        codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
      }
      expect(msgContador, `contador debe fallar al revertir ${etiqueta}`).toMatch(
        /hay devoluciones posteriores de este negocio que dependen de él/i,
      );
      expect(codigoContador).toBe('conflicto');
      expect(msgContador).not.toMatch(/20\.000|10\.000/);
      expect(msgContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
    }

    // La titular también recibe 409 genérico sin fecha ni monto.
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoPresManual.id,
        fecha: hoy,
        motivo: 'Intento titular revertir préstamo manual',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él/i),
    });
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoDeudaManual.id,
        fecha: hoy,
        motivo: 'Intento titular revertir deuda manual',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él/i),
    });

    // Los saldos en negocio y personal permanecen sincronizados en $30.000 y $20.000 (nunca negativos).
    const [saldosNeg] = await conPostgres((bd) => bd<{ pres: string; deuda: string }[]>`
      select
        (select coalesce(sum(haber - debe), 0)::text from public.renglones where cuenta_id = ${ctas.deudas_socios_id}::uuid) as pres,
        (select coalesce(sum(debe - haber), 0)::text from public.renglones where cuenta_id = ${ctas.socios_id}::uuid) as deuda
    `);
    expect(saldosNeg.pres).toBe('3000000');
    expect(saldosNeg.deuda).toBe('2000000');
    const estadoPer = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoPer.cuentas.find((c) => c.nombre === 'Préstamo a Taller Préstamo Manual')!.saldo_centavos).toBe('3000000');
    expect(estadoPer.cuentas.find((c) => c.nombre === 'Deuda con Taller Préstamo Manual')!.saldo_centavos).toBe('2000000');

    // La devolución formal sí sigue siendo reversible en ambos libros y devuelve ambos saldos a $50.000.
    const devPresIds = (await conPostgres((bd) => bd<{ asiento_personal_id: string }[]>`
      select asiento_personal_id from public.operaciones_vinculadas where asiento_negocio_id = ${devPres.asiento_negocio_id}::uuid
    `))[0];
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: devPres.asiento_negocio_id,
      fecha: hoy,
      motivo: 'Revertir devolución formal (negocio)',
    });
    await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
      asiento_id: devPresIds.asiento_personal_id,
      fecha: hoy,
      motivo: 'Revertir devolución formal (personal)',
    });
    const [saldosTrasDev] = await conPostgres((bd) => bd<{ pres: string }[]>`
      select coalesce(sum(haber - debe), 0)::text as pres from public.renglones where cuenta_id = ${ctas.deudas_socios_id}::uuid
    `);
    expect(saldosTrasDev.pres).toBe('5000000');
    const estadoPerTrasDev = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoPerTrasDev.cuentas.find((c) => c.nombre === 'Préstamo a Taller Préstamo Manual')!.saldo_centavos).toBe('5000000');
  }, 45_000);

  test('Reversa comercial manual absorbida por apertura S9/S9b (Codex vuelta 7): rechaza revertir préstamo y deuda manuales tras revertir devoluciones y mantiene ambos libros sincronizados', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);

    const correo = `rv7s9.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Apertura S9 Manual',
        tipo: 'persona_humana',
        cuit: '20444444534',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negSuj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = negSuj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{
      caja_id: string;
      capital_id: string;
      deudas_socios_id: string;
      socios_id: string;
    }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'deudas_socios') as deudas_socios_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'socios') as socios_id
    `);

    // 1. Préstamo manual ($50.000) y deuda manual ($30.000) registrados antes de activar Mis finanzas.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Capital inicial Taller Apertura S9 Manual',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });
    const asientoPresManual = (await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Préstamo manual del titular al negocio (S9)',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '5000000' },
        { cuenta_id: ctas.deudas_socios_id, haber: '5000000' },
      ],
    })) as { id: string };
    const asientoDeudaManual = (await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: fechaAyer,
      tipo: 'manual',
      motivo: 'Préstamo manual del negocio al titular (S9b)',
      renglones: [
        { cuenta_id: ctas.socios_id, debe: '3000000' },
        { cuenta_id: ctas.caja_id, haber: '3000000' },
      ],
    })) as { id: string };

    // 2. Activar Mis finanzas (S9/S9b abre $50.000 y $30.000) y registrar devoluciones formales ($20.000 y $10.000).
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Lucía Inventada' });
    const ef = (await consultarMisFinanzas(actor, hoy.slice(0, 7))).cuentas.find((c) => c.grupo === 'efectivo')!;

    const devPres = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_a_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '2000000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };
    const devDeuda = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'devolucion_prestamo_de_negocio',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      cuenta_personal_id: ef.id,
      fecha: hoy,
      monto_centavos: '1000000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };

    // 3. Revertir formalmente ambas devoluciones en ambos libros (4 reversas permitidas → vuelven a $50.000 y $30.000).
    for (const [etiqueta, asientoId] of [
      ['devolución préstamo negocio', devPres.asiento_negocio_id],
      ['devolución préstamo personal', devPres.asiento_personal_id],
      ['devolución deuda negocio', devDeuda.asiento_negocio_id],
      ['devolución deuda personal', devDeuda.asiento_personal_id],
    ] as const) {
      await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoId,
        fecha: hoy,
        motivo: `Reversa formal de ${etiqueta}`,
      });
    }

    // 4. Intentar revertir los dos asientos manuales originales absorbidos por S9/S9b → 409 para contador (G5) y titular.
    for (const [etiqueta, asientoId] of [
      ['préstamo manual S9', asientoPresManual.id],
      ['deuda manual S9b', asientoDeudaManual.id],
    ] as const) {
      let msgContador = '';
      let codigoContador = '';
      try {
        await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento contador revertir ${etiqueta}`,
        });
      } catch (err) {
        msgContador = err instanceof Error ? err.message : String(err);
        codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
      }
      expect(msgContador, `contador debe recibir 409 al revertir ${etiqueta}`).toMatch(
        /no se puede revertir todavía\. Avisale al titular/i,
      );
      expect(codigoContador).toBe('conflicto');
      expect(msgContador).not.toMatch(/50\.000|30\.000|20\.000|10\.000|Mis finanzas/i);
      expect(msgContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);

      await expect(
        ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento titular revertir ${etiqueta}`,
        }),
      ).rejects.toMatchObject({
        codigo: 'conflicto',
        message: expect.stringMatching(/incluida en la apertura de Mis finanzas/i),
      });
    }

    // 5. Ambos saldos (negocio y personal) en los dos sentidos quedan sincronizados en $50.000 y $30.000.
    const [saldosNeg] = await conPostgres((bd) => bd<{ pres: string; deuda: string }[]>`
      select
        (select coalesce(sum(haber - debe), 0)::text from public.renglones where cuenta_id = ${ctas.deudas_socios_id}::uuid) as pres,
        (select coalesce(sum(debe - haber), 0)::text from public.renglones where cuenta_id = ${ctas.socios_id}::uuid) as deuda
    `);
    expect(saldosNeg.pres).toBe('5000000');
    expect(saldosNeg.deuda).toBe('3000000');

    const estadoPer = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoPer.cuentas.find((c) => c.nombre === 'Préstamo a Taller Apertura S9 Manual')!.saldo_centavos).toBe('5000000');
    expect(estadoPer.cuentas.find((c) => c.nombre === 'Deuda con Taller Apertura S9 Manual')!.saldo_centavos).toBe('3000000');
  }, 45_000);

  test('Concurrencia corte efectivo S9/S9b (Codex vuelta 8): dos negocios y dos conexiones bloquean con 409 la reversa de préstamos/deudas absorbidos pese a xid posterior', async () => {
    const hoy = await hoyArgentina();
    const correo = `rv7conc.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // Crear dos negocios unipersonales del mismo titular y ordenar sus libros por id (mismo orden que inicializar_mis_finanzas).
    const negA = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Corte Alfa',
        tipo: 'persona_humana',
        cuit: '20444444542',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const negB = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Corte Beta',
        tipo: 'persona_humana',
        cuit: '20444444550',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );

    const sujA = (await consultarSujeto(actor, negA.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const sujB = (await consultarSujeto(actor, negB.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const libroA = { sujetoId: negA.id, nombre: 'Taller Corte Alfa', libroId: sujA.libros.find((l) => l.nombre === 'Negocio')!.id };
    const libroB = { sujetoId: negB.id, nombre: 'Taller Corte Beta', libroId: sujB.libros.find((l) => l.nombre === 'Negocio')!.id };
    const [primero, segundo] = libroA.libroId < libroB.libroId ? [libroA, libroB] : [libroB, libroA];

    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: primero.libroId });
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: segundo.libroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${segundo.sujetoId}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{
      caja_id: string;
      capital_id: string;
      deudas_socios_id: string;
      socios_id: string;
    }[]>`
      select
        (select id from public.cuentas where libro_id = ${segundo.libroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${segundo.libroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${segundo.libroId}::uuid and rol = 'deudas_socios') as deudas_socios_id,
        (select id from public.cuentas where libro_id = ${segundo.libroId}::uuid and rol = 'socios') as socios_id
    `);
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: segundo.libroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial segundo negocio',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });

    // Conexión 1 mantiene bloqueado el primer libro mientras inicializar_mis_finanzas queda en espera con xid previo.
    let avisarBloqueo!: () => void;
    const bloqueoTomado = new Promise<void>((r) => { avisarBloqueo = r; });
    let soltarBloqueo!: () => void;
    const esperarSoltar = new Promise<void>((r) => { soltarBloqueo = r; });

    const connBloqueo = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select 1 from public.libros where id = ${primero.libroId}::uuid for update`;
        avisarBloqueo();
        await esperarSoltar;
      });
    });

    await bloqueoTomado;

    let asientoPresManual!: { id: string };
    let asientoDeudaManual!: { id: string };
    const activarPromise = ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Sofía Inventada' });

    try {
      // Esperar a que inicializar_mis_finanzas haya iniciado su transacción (xid asignado) y esté esperando el lock.
      let enEspera = false;
      for (let i = 0; i < 60; i += 1) {
        const filas = await conPostgres((bd) => bd<{ esperando: boolean }[]>`
          select true as esperando
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and query ilike '%ejecutar_comando%'
          limit 1
        `);
        if (filas.length > 0) {
          enEspera = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(enEspera).toBe(true);

      // Mientras la activación espera en el primer libro, el contador registra préstamo ($50.000) y deuda ($30.000) en el segundo.
      asientoPresManual = (await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
        libro_id: segundo.libroId,
        fecha: hoy,
        tipo: 'manual',
        motivo: 'Préstamo manual concurrente al negocio',
        renglones: [
          { cuenta_id: ctas.caja_id, debe: '5000000' },
          { cuenta_id: ctas.deudas_socios_id, haber: '5000000' },
        ],
      })) as { id: string };
      asientoDeudaManual = (await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
        libro_id: segundo.libroId,
        fecha: hoy,
        tipo: 'manual',
        motivo: 'Deuda manual concurrente del negocio',
        renglones: [
          { cuenta_id: ctas.socios_id, debe: '3000000' },
          { cuenta_id: ctas.caja_id, haber: '3000000' },
        ],
      })) as { id: string };
    } finally {
      soltarBloqueo();
    }

    await connBloqueo;
    await activarPromise;

    // Verificar que la activación absorbió ambos saldos y que los originales tienen xid posterior a la apertura.
    const estadoInicial = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoInicial.cuentas.find((c) => c.nombre === `Préstamo a ${segundo.nombre}`)!.saldo_centavos).toBe('5000000');
    expect(estadoInicial.cuentas.find((c) => c.nombre === `Deuda con ${segundo.nombre}`)!.saldo_centavos).toBe('3000000');

    const [txCheck] = await conPostgres((bd) => bd<{ orig_mayor_que_apertura: boolean }[]>`
      select (a_orig.transaccion > a_ap.transaccion) as orig_mayor_que_apertura
      from public.asientos a_orig
      join public.asientos a_ap on a_ap.motivo = ${`Préstamo inicial a ${segundo.nombre}`}
      where a_orig.id = ${asientoPresManual.id}::uuid
      limit 1
    `);
    expect(txCheck.orig_mayor_que_apertura).toBe(true);

    // Intentar revertir ambos originales desde el negocio → 409 tanto al contador (G5) como al titular.
    for (const [etiqueta, asientoId] of [
      ['préstamo concurrente S9', asientoPresManual.id],
      ['deuda concurrente S9b', asientoDeudaManual.id],
    ] as const) {
      let msgContador = '';
      let codigoContador = '';
      try {
        await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento contador revertir ${etiqueta}`,
        });
      } catch (err) {
        msgContador = err instanceof Error ? err.message : String(err);
        codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
      }
      expect(msgContador, `contador debe recibir 409 al revertir ${etiqueta}`).toMatch(
        /no se puede revertir todavía\. Avisale al titular/i,
      );
      expect(codigoContador).toBe('conflicto');
      expect(msgContador).not.toMatch(/50\.000|30\.000|Mis finanzas/i);
      expect(msgContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);

      await expect(
        ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento titular revertir ${etiqueta}`,
        }),
      ).rejects.toMatchObject({
        codigo: 'conflicto',
        message: expect.stringMatching(/incluida en la apertura de Mis finanzas/i),
      });
    }

    // Ambos libros conservan $50.000 y $30.000 en los dos sentidos.
    const [saldosNeg] = await conPostgres((bd) => bd<{ pres: string; deuda: string }[]>`
      select
        (select coalesce(sum(haber - debe), 0)::text from public.renglones where cuenta_id = ${ctas.deudas_socios_id}::uuid) as pres,
        (select coalesce(sum(debe - haber), 0)::text from public.renglones where cuenta_id = ${ctas.socios_id}::uuid) as deuda
    `);
    expect(saldosNeg.pres).toBe('5000000');
    expect(saldosNeg.deuda).toBe('3000000');

    const estadoFinal = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinal.cuentas.find((c) => c.nombre === `Préstamo a ${segundo.nombre}`)!.saldo_centavos).toBe('5000000');
    expect(estadoFinal.cuentas.find((c) => c.nombre === `Deuda con ${segundo.nombre}`)!.saldo_centavos).toBe('3000000');
  }, 45_000);

  test('Concurrencia negocio nuevo durante activación (Codex vuelta 9): un negocio dado de alta mientras inicializar_mis_finanzas espera un lock nunca entra sin bloqueo y queda con corte y 409 en ambos sentidos', async () => {
    const hoy = await hoyArgentina();
    const correo = `rv7nuevo.finanzas-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // Negocio 1 existente + libro personal ya creado.
    const neg1 = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Previo V9',
        tipo: 'persona_humana',
        cuit: '20444444569',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj1 = (await consultarSujeto(actor, neg1.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const neg1LibroId = suj1.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg1LibroId });
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Elena Inventada' });

    // Conexión 1 mantiene bloqueado el negocio previo mientras corre otra activación.
    let avisarBloqueo!: () => void;
    const bloqueoTomado = new Promise<void>((r) => { avisarBloqueo = r; });
    let soltarBloqueo!: () => void;
    const esperarSoltar = new Promise<void>((r) => { soltarBloqueo = r; });

    const connBloqueo = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select 1 from public.libros where id = ${neg1LibroId}::uuid for update`;
        avisarBloqueo();
        await esperarSoltar;
      });
    });
    await bloqueoTomado;

    let neg2LibroId = '';
    let ctas2!: { caja_id: string; capital_id: string; deudas_socios_id: string; socios_id: string };
    let asientoPresManual!: { id: string };
    let asientoDeudaManual!: { id: string };

    const activarConcurrente = ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Elena Inventada' });
    try {
      let enEspera = false;
      for (let i = 0; i < 60; i += 1) {
        const filas = await conPostgres((bd) => bd<{ esperando: boolean }[]>`
          select true as esperando
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and query ilike '%ejecutar_comando%'
          limit 1
        `);
        if (filas.length > 0) {
          enEspera = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(enEspera).toBe(true);

      // Durante la espera aparece un segundo negocio sin pasar por coordinar_altas_del_titular() (defensa en profundidad del bucle FOR UPDATE)
      // con plan, contador y préstamos manuales ($50.000 y $30.000).
      const [neg2Row] = await conPostgres((bd) => bd<{ sujeto_id: string; libro_id: string }[]>`
        with suj as (
          insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id)
          select 'Taller Nuevo V9', 'persona_humana', '20444444577', 'negocio', contribuyente_id, ${sesion.id}::uuid
          from public.sujetos where id = ${neg1.id}::uuid
          returning id
        ), mem as (
          insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
          select id, ${sesion.id}::uuid, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']
          from suj
        ), lib as (
          insert into public.libros (sujeto_id, nombre, fecha_arranque)
          select id, 'Negocio', '2026-01-01'::date from suj
          returning id, sujeto_id
        )
        select sujeto_id, id as libro_id from lib
      `);
      const neg2 = { id: neg2Row.sujeto_id };
      neg2LibroId = neg2Row.libro_id;
      await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg2LibroId });
      await conPostgres((bd) => bd`
        insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
        values (${neg2.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
      `);
      [ctas2] = await conPostgres((bd) => bd<{
        caja_id: string;
        capital_id: string;
        deudas_socios_id: string;
        socios_id: string;
      }[]>`
        select
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'caja') as caja_id,
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'capital') as capital_id,
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'deudas_socios') as deudas_socios_id,
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'socios') as socios_id
      `);
      await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
        libro_id: neg2LibroId,
        fecha: hoy,
        tipo: 'manual',
        motivo: 'Capital inicial Taller Nuevo V9',
        renglones: [
          { cuenta_id: ctas2.caja_id, debe: '10000000' },
          { cuenta_id: ctas2.capital_id, haber: '10000000' },
        ],
      });
      asientoPresManual = (await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
        libro_id: neg2LibroId,
        fecha: hoy,
        tipo: 'manual',
        motivo: 'Préstamo manual en negocio nuevo durante activación',
        renglones: [
          { cuenta_id: ctas2.caja_id, debe: '5000000' },
          { cuenta_id: ctas2.deudas_socios_id, haber: '5000000' },
        ],
      })) as { id: string };
      asientoDeudaManual = (await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
        libro_id: neg2LibroId,
        fecha: hoy,
        tipo: 'manual',
        motivo: 'Deuda manual en negocio nuevo durante activación',
        renglones: [
          { cuenta_id: ctas2.socios_id, debe: '3000000' },
          { cuenta_id: ctas2.caja_id, haber: '3000000' },
        ],
      })) as { id: string };
    } finally {
      soltarBloqueo();
    }

    await connBloqueo;
    await activarConcurrente;

    // El bucle de estabilización bloquea el negocio nuevo FOR UPDATE antes de abrirlo:
    // queda abierto en la primera pasada CON sus tres filas de corte y 409 en ambos sentidos.
    const cortes = await conPostgres((bd) => bd<{ rol_espejo: string; corte_numero_asiento: number }[]>`
      select rol_espejo, corte_numero_asiento
      from finperz_privado.aperturas_espejo
      where negocio_libro_id = ${neg2LibroId}::uuid
      order by rol_espejo
    `);
    expect(cortes).toHaveLength(3);

    // Revertir ambos originales desde el negocio devuelve 409 tanto al contador (G5) como al titular.
    for (const [etiqueta, asientoId] of [
      ['préstamo negocio nuevo', asientoPresManual.id],
      ['deuda negocio nuevo', asientoDeudaManual.id],
    ] as const) {
      let msgContador = '';
      let codigoContador = '';
      try {
        await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento contador revertir ${etiqueta}`,
        });
      } catch (err) {
        msgContador = err instanceof Error ? err.message : String(err);
        codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
      }
      expect(msgContador, `contador debe recibir 409 al revertir ${etiqueta}`).toMatch(
        /no se puede revertir todavía\. Avisale al titular/i,
      );
      expect(codigoContador).toBe('conflicto');
      expect(msgContador).not.toMatch(/50\.000|30\.000|Mis finanzas/i);
      expect(msgContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);

      await expect(
        ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento titular revertir ${etiqueta}`,
        }),
      ).rejects.toMatchObject({
        codigo: 'conflicto',
        message: expect.stringMatching(/incluida en la apertura de Mis finanzas/i),
      });
    }

    // Ambos libros conservan $50.000 y $30.000 al final.
    const [saldosNeg2] = await conPostgres((bd) => bd<{ pres: string; deuda: string }[]>`
      select
        (select coalesce(sum(haber - debe), 0)::text from public.renglones where cuenta_id = ${ctas2.deudas_socios_id}::uuid) as pres,
        (select coalesce(sum(debe - haber), 0)::text from public.renglones where cuenta_id = ${ctas2.socios_id}::uuid) as deuda
    `);
    expect(saldosNeg2.pres).toBe('5000000');
    expect(saldosNeg2.deuda).toBe('3000000');

    const estadoFinalV9 = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinalV9.cuentas.find((c) => c.nombre === 'Préstamo a Taller Nuevo V9')!.saldo_centavos).toBe('5000000');
    expect(estadoFinalV9.cuentas.find((c) => c.nombre === 'Deuda con Taller Nuevo V9')!.saldo_centavos).toBe('3000000');
  }, 45_000);

  test('Reversa comercial manual devuelta del todo antes de activar (N1): guarda corte en saldo $0 y rechaza revertir devoluciones', async () => {
    const hoy = await hoyArgentina();
    const correo = `n1.saldocero-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Lucía Inventada' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: false,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Estudio Saldo Cero N1',
        tipo: 'persona_humana',
        cuit: '27444444687',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });

    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);

    const [ctas] = await conPostgres((bd) => bd<{
      caja_id: string;
      capital_id: string;
      deudas_socios_id: string;
      socios_id: string;
    }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'deudas_socios') as deudas_socios_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'socios') as socios_id
    `);

    // Antes de activar Mis finanzas: préstamo manual de $50.000 devuelto del todo ($50.000)
    // y deuda manual de $30.000 devuelta del todo ($30.000). Ambos quedan en saldo vigente $0.
    await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial Estudio N1',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    });
    await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Préstamo manual previo N1',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '5000000' },
        { cuenta_id: ctas.deudas_socios_id, haber: '5000000' },
      ],
    });
    const devPresManual = (await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Devolución total préstamo manual N1',
      renglones: [
        { cuenta_id: ctas.deudas_socios_id, debe: '5000000' },
        { cuenta_id: ctas.caja_id, haber: '5000000' },
      ],
    })) as { id: string };
    await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Deuda manual previa N1',
      renglones: [
        { cuenta_id: ctas.socios_id, debe: '3000000' },
        { cuenta_id: ctas.caja_id, haber: '3000000' },
      ],
    });
    const devDeudaManual = (await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Devolución total deuda manual N1',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '3000000' },
        { cuenta_id: ctas.socios_id, haber: '3000000' },
      ],
    })) as { id: string };

    // Activar Mis finanzas: saldos de préstamo y deuda arrancan en $0, pero deben guardarse los dos cortes.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Lucía Inventada' });

    // Revertir las devoluciones manuales debe fallar con 409 tanto al contador (G5) como al titular.
    for (const [etiqueta, asientoId] of [
      ['devolución manual préstamo N1', devPresManual.id],
      ['devolución manual deuda N1', devDeudaManual.id],
    ] as const) {
      let msgContador = '';
      let codigoContador = '';
      try {
        await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento contador revertir ${etiqueta}`,
        });
      } catch (err) {
        msgContador = err instanceof Error ? err.message : String(err);
        codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
      }
      expect(msgContador, `contador debe recibir 409 al revertir ${etiqueta}`).toMatch(
        /no se puede revertir todavía\. Avisale al titular/i,
      );
      expect(codigoContador).toBe('conflicto');
      expect(msgContador).not.toMatch(/50\.000|30\.000|Mis finanzas/i);
      expect(msgContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);

      await expect(
        ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId,
          fecha: hoy,
          motivo: `Intento titular revertir ${etiqueta}`,
        }),
      ).rejects.toMatchObject({
        codigo: 'conflicto',
        message: expect.stringMatching(/incluida en la apertura de Mis finanzas/i),
      });
    }

    const cortes = await conPostgres((bd) => bd<{ rol_espejo: string; corte_numero_asiento: number }[]>`
      select rol_espejo, corte_numero_asiento
      from finperz_privado.aperturas_espejo
      where negocio_libro_id = ${negLibroId}::uuid
      order by rol_espejo
    `);
    expect(cortes).toHaveLength(3);
    expect(cortes.map((c) => c.rol_espejo)).toEqual(['deudas_con_negocios', 'inversion_negocios', 'prestamos_a_negocios']);

    // Ambos libros permanecen cuadrados en $0 y $0.
    const [saldosNeg] = await conPostgres((bd) => bd<{ pres: string; deuda: string }[]>`
      select
        (select coalesce(sum(haber - debe), 0)::text from public.renglones where cuenta_id = ${ctas.deudas_socios_id}::uuid) as pres,
        (select coalesce(sum(debe - haber), 0)::text from public.renglones where cuenta_id = ${ctas.socios_id}::uuid) as deuda
    `);
    expect(saldosNeg.pres).toBe('0');
    expect(saldosNeg.deuda).toBe('0');

    const estadoFinalN1 = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinalN1.cuentas.find((c) => c.nombre === 'Préstamo a Estudio Saldo Cero N1')!.saldo_centavos).toBe('0');
    expect(estadoFinalN1.cuentas.find((c) => c.nombre === 'Deuda con Estudio Saldo Cero N1')!.saldo_centavos).toBe('0');
  }, 45_000);

  test('Concurrencia primera activación (Codex vuelta 10): préstamo vinculado en negocio nuevo durante la espera llega a la bandeja personal', async () => {
    const hoy = await hoyArgentina();
    const correo = `v10.primera-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Martín Inventado' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: false,
      cuentas_personales: [],
      uso_mixto: [],
    });

    // Negocio 1 previo, SIN libro personal todavía (primera activación).
    const neg1 = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Local Previo V10',
        tipo: 'persona_humana',
        cuit: '20444444690',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj1 = (await consultarSujeto(actor, neg1.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const neg1LibroId = suj1.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg1LibroId });

    // Conexión 1 retiene el bloqueo de Negocio 1 mientras corre la PRIMERA activación.
    let avisarBloqueo!: () => void;
    const bloqueoTomado = new Promise<void>((resolve) => { avisarBloqueo = resolve; });
    let soltarBloqueo!: () => void;
    const esperarLiberacion = new Promise<void>((resolve) => { soltarBloqueo = resolve; });

    const connBloqueo = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select id from public.libros where id = ${neg1LibroId}::uuid for update`;
        avisarBloqueo();
        await esperarLiberacion;
      });
    });
    await bloqueoTomado;

    let neg2LibroId = '';
    let ctas2!: { caja_id: string; capital_id: string; deudas_socios_id: string };

    const activarPrimera = ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Martín Inventado' });
    try {
      let enEspera = false;
      for (let i = 0; i < 60; i += 1) {
        const filas = await conPostgres((bd) => bd<{ esperando: boolean }[]>`
          select true as esperando
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and query ilike '%ejecutar_comando%'
          limit 1
        `);
        if (filas.length > 0) {
          enEspera = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(enEspera).toBe(true);

      // Durante la espera aparece Negocio 2 sin pasar por coordinar_altas_del_titular() (defensa en profundidad del bucle FOR UPDATE)
      // y el contador registra un préstamo vinculado de $50.000 de hoy.
      const [neg2Row] = await conPostgres((bd) => bd<{ sujeto_id: string; libro_id: string }[]>`
        with suj as (
          insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id)
          select 'Local Nuevo V10', 'persona_humana', '20444444704', 'negocio', contribuyente_id, ${sesion.id}::uuid
          from public.sujetos where id = ${neg1.id}::uuid
          returning id
        ), mem as (
          insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
          select id, ${sesion.id}::uuid, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']
          from suj
        ), lib as (
          insert into public.libros (sujeto_id, nombre, fecha_arranque)
          select id, 'Negocio', '2026-01-01'::date from suj
          returning id, sujeto_id
        )
        select sujeto_id, id as libro_id from lib
      `);
      const neg2 = { id: neg2Row.sujeto_id };
      neg2LibroId = neg2Row.libro_id;
      await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg2LibroId });
      await conPostgres((bd) => bd`
        insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
        values (${neg2.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
      `);
      [ctas2] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string; deudas_socios_id: string }[]>`
        select
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'caja') as caja_id,
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'capital') as capital_id,
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'deudas_socios') as deudas_socios_id
      `);
      await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'prestamo_a_negocio',
        negocio_libro_id: neg2LibroId,
        cuenta_negocio_id: ctas2.caja_id,
        fecha: hoy,
        monto_centavos: '5000000',
      });
    } finally {
      soltarBloqueo();
    }

    await connBloqueo;
    const initRes = (await activarPrimera) as { libro_id: string };

    // Al terminar la primera activación, la propuesta del préstamo vinculado debe estar en la bandeja personal.
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estado.inicializado).toBe(true);
    const propuesta = estado.propuestas_pendientes.find(
      (p) => p.tipo_movimiento === 'prestamo_a_negocio_espejo' && p.monto_centavos === '5000000',
    );
    expect(propuesta, 'la propuesta del préstamo vinculado de $50.000 debe aparecer en la bandeja personal').toBeDefined();

    // Confirmar por el recorrido habitual deja ambos libros cuadrados en $50.000.
    const efectivoPer = estado.cuentas.find((c) => c.grupo === 'efectivo')!;
    await ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: initRes.libro_id,
      propuesta_id: propuesta!.id,
      cuenta_personal_id: efectivoPer.id,
    });

    const estadoFinal = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinal.propuestas_pendientes).toHaveLength(0);
    expect(estadoFinal.cuentas.find((c) => c.nombre === 'Préstamo a Local Nuevo V10')!.saldo_centavos).toBe('5000000');

    const [saldoNeg2] = await conPostgres((bd) => bd<{ pres: string }[]>`
      select coalesce(sum(haber - debe), 0)::text as pres
      from public.renglones
      where cuenta_id = ${ctas2.deudas_socios_id}::uuid
    `);
    expect(saldoNeg2.pres).toBe('5000000');
  }, 45_000);

  test('Reversa comercial manual de capital absorbida por apertura (Arquitecto): rechaza revertir capital manual con 409 (G5) y mantiene ambos libros en $100.000', async () => {
    const hoy = await hoyArgentina();
    const correo = `arq.cap-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Camila Inventada' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: false,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Capital Arq',
        tipo: 'persona_humana',
        cuit: '27444444717',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });

    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);

    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);

    // Antes de activar Mis finanzas: aporte manual de capital de $100.000.
    const asientoCapitalManual = (await ejecutarComando(contadorActor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial manual Taller Arq',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    })) as { id: string };

    // Al activar Mis finanzas, la apertura absorbe los $100.000 en Inversión y guarda el corte de inversion_negocios.
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Camila Inventada' });

    // El contador intenta revertir el asiento manual de capital -> 409 con mensaje genérico G5.
    let msgContador = '';
    let codigoContador = '';
    try {
      await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoCapitalManual.id,
        fecha: hoy,
        motivo: 'Intento contador revertir capital absorbido',
      });
    } catch (err) {
      msgContador = err instanceof Error ? err.message : String(err);
      codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
    }
    expect(msgContador).toMatch(/no se puede revertir todavía\. Avisale al titular/i);
    expect(codigoContador).toBe('conflicto');
    expect(msgContador).not.toMatch(/100\.000|Mis finanzas/i);
    expect(msgContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);

    // La titular también recibe 409.
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoCapitalManual.id,
        fecha: hoy,
        motivo: 'Intento titular revertir capital absorbido',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/incluida en la apertura de Mis finanzas/i),
    });

    // Ambos libros conservan $100.000.
    const [saldoCap] = await conPostgres((bd) => bd<{ cap: string }[]>`
      select coalesce(sum(haber - debe), 0)::text as cap
      from public.renglones
      where cuenta_id = ${ctas.capital_id}::uuid
    `);
    expect(saldoCap.cap).toBe('10000000');

    const estadoFinal = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinal.cuentas.find((c) => c.nombre === 'Inversión en Taller Capital Arq')!.saldo_centavos).toBe('10000000');
  }, 45_000);

  test('Invariante M4 (Arquitecto v1): operación vinculada en negocio fuera de v_negocios_bloqueados no queda marcada a medias', async () => {
    const correo = `arq.m4-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // R0 con «Sí» crea el libro personal SIN plan (inactivo), lo que permite bloquearlo durante la activación.
    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Diego Inventado' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: true,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const [libroPerR0] = await conPostgres((bd) => bd<{ id: string }[]>`
      select l.id
      from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      where s.clase = 'personal' and s.titular_id = ${sesion.id}::uuid and l.plan = 'personal'
      limit 1
    `);

    const neg1 = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Local Previo M4',
        tipo: 'persona_humana',
        cuit: '20444444720',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj1 = (await consultarSujeto(actor, neg1.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const neg1LibroId = suj1.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg1LibroId });

    // Conexión 1 retiene el bloqueo del libro personal R0: inicializar_mis_finanzas pasa el bucle de negocios
    // (solo bloquea neg1) y queda esperando en el libro personal antes de M4.
    let avisarBloqueo!: () => void;
    const bloqueoTomado = new Promise<void>((resolve) => { avisarBloqueo = resolve; });
    let soltarBloqueo!: () => void;
    const esperarLiberacion = new Promise<void>((resolve) => { soltarBloqueo = resolve; });

    const connBloqueo = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select id from public.libros where id = ${libroPerR0.id}::uuid for update`;
        avisarBloqueo();
        await esperarLiberacion;
      });
    });
    await bloqueoTomado;

    let neg2LibroId = '';
    const activar = ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Diego Inventado' });
    try {
      let enEspera = false;
      for (let i = 0; i < 60; i += 1) {
        const filas = await conPostgres((bd) => bd<{ esperando: boolean }[]>`
          select true as esperando
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and query ilike '%ejecutar_comando%'
          limit 1
        `);
        if (filas.length > 0) {
          enEspera = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(enEspera).toBe(true);

      // Con inicializar_mis_finanzas ya fuera del bucle de negocios, aparece neg2 sin pasar por coordinar_altas_del_titular()
      // (defensa en profundidad del filtro any(v_negocios_bloqueados) en M4) y el contador carga un aporte anterior a hoy.
      const [neg2Row] = await conPostgres((bd) => bd<{ sujeto_id: string; libro_id: string }[]>`
        with suj as (
          insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id)
          select 'Local Paralelo M4', 'persona_humana', '20444444739', 'negocio', contribuyente_id, ${sesion.id}::uuid
          from public.sujetos where id = ${neg1.id}::uuid
          returning id
        ), mem as (
          insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
          select id, ${sesion.id}::uuid, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']
          from suj
        ), lib as (
          insert into public.libros (sujeto_id, nombre, fecha_arranque)
          select id, 'Negocio', '2026-01-01'::date from suj
          returning id, sujeto_id
        )
        select sujeto_id, id as libro_id from lib
      `);
      const neg2 = { id: neg2Row.sujeto_id };
      neg2LibroId = neg2Row.libro_id;
      await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg2LibroId });
      await conPostgres((bd) => bd`
        insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
        values (${neg2.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
      `);
      const [ctas2] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
        select id as caja_id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'caja'
      `);
      await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'aporte',
        negocio_libro_id: neg2LibroId,
        cuenta_negocio_id: ctas2.caja_id,
        fecha: '2026-06-01',
        monto_centavos: '2500000',
      });
    } finally {
      soltarBloqueo();
    }

    await connBloqueo;
    await activar;

    // Como neg2 no entró en v_negocios_bloqueados, M4 NO debe marcar su operación como incluida_en_apertura
    // sin haber creado sus cuentas espejo: debe seguir en sin_libro_personal.
    const [opNeg2] = await conPostgres((bd) => bd<{ estado_espejo: string; personal_libro_id: string | null }[]>`
      select estado_espejo, personal_libro_id
      from public.operaciones_vinculadas
      where negocio_libro_id = ${neg2LibroId}::uuid
    `);
    expect(opNeg2.estado_espejo).toBe('sin_libro_personal');
    expect(opNeg2.personal_libro_id).toBeNull();
  }, 45_000);

  test('Coordinación B1a (Arquitecto): alta de negocio durante activación espera y el aporte de hoy genera propuesta única', async () => {
    const hoy = await hoyArgentina();
    const correo = `arq.b1a-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    // R0 con «Sí» crea el libro personal SIN plan (inactivo).
    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Sofía Inventada' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: true,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const [libroPerR0] = await conPostgres((bd) => bd<{ id: string }[]>`
      select l.id
      from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      where s.clase = 'personal' and s.titular_id = ${sesion.id}::uuid and l.plan = 'personal'
      limit 1
    `);

    const neg1 = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Local Previo B1a',
        tipo: 'persona_humana',
        cuit: '20444444747',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj1 = (await consultarSujeto(actor, neg1.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const neg1LibroId = suj1.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg1LibroId });

    // Retener el libro personal R0 con FOR UPDATE para pausar inicializar_mis_finanzas después del bucle de negocios.
    let avisarBloqueo!: () => void;
    const bloqueoTomado = new Promise<void>((resolve) => { avisarBloqueo = resolve; });
    let soltarBloqueo!: () => void;
    const esperarLiberacion = new Promise<void>((resolve) => { soltarBloqueo = resolve; });

    const connBloqueo = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select id from public.libros where id = ${libroPerR0.id}::uuid for update`;
        avisarBloqueo();
        await esperarLiberacion;
      });
    });
    await bloqueoTomado;

    const activar = ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Sofía Inventada' });
    let bloqueoSuelto = false;
    let neg2CreadoAntesDeSoltar = false;
    let crearNeg2Promesa!: Promise<{ id: string }>;
    let neg2LibroId = '';
    try {
      let activarEnEspera = false;
      for (let i = 0; i < 60; i += 1) {
        const filas = await conPostgres((bd) => bd<{ esperando: boolean }[]>`
          select true as esperando
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and query ilike '%ejecutar_comando%'
          limit 1
        `);
        if (filas.length > 0) {
          activarEnEspera = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(activarEnEspera).toBe(true);

      // Disparar el alta de neg2 por REST mientras inicializar_mis_finanzas espera en el libro personal.
      // Con coordinar_altas_del_titular(), crearSujeto debe esperar en advisory lock y NO completarse antes de soltar.
      crearNeg2Promesa = conEstado(
        crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
          nombre: 'Local Nuevo B1a',
          tipo: 'persona_humana',
          cuit: '20444444755',
          condicion: 'monotributo',
          categoria: 'C',
          desde: '2026-01-01',
        })),
        201,
      ).then((res) => {
        if (!bloqueoSuelto) neg2CreadoAntesDeSoltar = true;
        return res;
      });

      // Esperar hasta ver que crearSujeto quedó en advisory lock o que se coló sin coordinar (mutante).
      for (let i = 0; i < 20; i += 1) {
        if (neg2CreadoAntesDeSoltar) break;
        const esperandoAdv = await conPostgres((bd) => bd<{ n: number }[]>`
          select count(*)::int as n
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and wait_event = 'advisory'
        `);
        if (esperandoAdv[0].n > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }

      if (neg2CreadoAntesDeSoltar) {
        // Solo ocurre en el mutante sin coordinar_altas_del_titular(): registrar el aporte de hoy antes de soltar.
        const neg2Mut = await crearNeg2Promesa;
        const suj2Mut = (await consultarSujeto(actor, neg2Mut.id, null)) as unknown as {
          libros: { id: string; nombre: string }[];
        };
        neg2LibroId = suj2Mut.libros.find((l) => l.nombre === 'Negocio')!.id;
        await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg2LibroId });
        await conPostgres((bd) => bd`
          insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
          values (${neg2Mut.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
        `);
        const [ctas2Mut] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
          select id as caja_id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'caja'
        `);
        await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
          tipo: 'aporte',
          negocio_libro_id: neg2LibroId,
          cuenta_negocio_id: ctas2Mut.caja_id,
          fecha: hoy,
          monto_centavos: '2500000',
        });
      }
    } finally {
      bloqueoSuelto = true;
      soltarBloqueo();
    }

    await connBloqueo;
    const initRes = (await activar) as { libro_id: string };
    const neg2 = await crearNeg2Promesa;

    if (!neg2CreadoAntesDeSoltar) {
      const suj2 = (await consultarSujeto(actor, neg2.id, null)) as unknown as {
        libros: { id: string; nombre: string }[];
      };
      neg2LibroId = suj2.libros.find((l) => l.nombre === 'Negocio')!.id;
      await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg2LibroId });
      await conPostgres((bd) => bd`
        insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
        values (${neg2.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
      `);
      const [ctas2] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
        select id as caja_id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'caja'
      `);
      await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'aporte',
        negocio_libro_id: neg2LibroId,
        cuenta_negocio_id: ctas2.caja_id,
        fecha: hoy,
        monto_centavos: '2500000',
      });
    }

    // Al terminar: libro personal inicializado, operación en pendiente_personal y propuesta única de $25.000 en la bandeja.
    const [op] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo
      from public.operaciones_vinculadas
      where negocio_libro_id = ${neg2LibroId}::uuid
    `);
    expect(op.estado_espejo).toBe('pendiente_personal');

    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estado.inicializado).toBe(true);
    const propsAporte = estado.propuestas_pendientes.filter(
      (p) => p.tipo_movimiento === 'aporte_espejo' && p.monto_centavos === '2500000',
    );
    expect(propsAporte).toHaveLength(1);

    // Confirmar la propuesta deja ambos libros cuadrados en $25.000.
    const efectivoPer = estado.cuentas.find((c) => c.grupo === 'efectivo')!;
    await ejecutarComando(actor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: initRes.libro_id,
      propuesta_id: propsAporte[0].id,
      cuenta_personal_id: efectivoPer.id,
    });
    const estadoFinal = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinal.cuentas.find((c) => c.nombre === 'Inversión en Local Nuevo B1a')!.saldo_centavos).toBe('2500000');
  }, 45_000);

  test('Coordinación B1b (Arquitecto): aporte anterior al arranque + aporte posterior + reintento conservan saldos iguales y respaldo efectivo en apertura', async () => {
    const hoy = await hoyArgentina();
    const correo = `arq.b1b-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Tomás Inventado' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: true,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const [libroPerR0] = await conPostgres((bd) => bd<{ id: string }[]>`
      select l.id
      from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      where s.clase = 'personal' and s.titular_id = ${sesion.id}::uuid and l.plan = 'personal'
      limit 1
    `);

    // 1) Negocio previo con aporte anterior al arranque ($25.000) -> al activar entra en apertura,
    // luego el titular aporta $10.000 y reintenta inicializar_mis_finanzas: ambos libros quedan en $35.000
    // y la operación incluida_en_apertura tiene respaldo efectivo en la apertura.
    const negPrevio = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Local Previo B1b',
        tipo: 'persona_humana',
        cuit: '20444444763',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const sujPrevio = (await consultarSujeto(actor, negPrevio.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negPrevioLibroId = sujPrevio.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negPrevioLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${negPrevio.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctasPrevio] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negPrevioLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negPrevioLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negPrevioLibroId,
      cuenta_negocio_id: ctasPrevio.caja_id,
      fecha: '2026-06-01',
      monto_centavos: '2500000',
    });

    // 2) Activar Mis finanzas con el libro personal R0 retenido mientras otro negocio aparece sin bloqueo (escenario defensivo M4).
    let avisarBloqueo!: () => void;
    const bloqueoTomado = new Promise<void>((resolve) => { avisarBloqueo = resolve; });
    let soltarBloqueo!: () => void;
    const esperarLiberacion = new Promise<void>((resolve) => { soltarBloqueo = resolve; });

    const connBloqueo = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select id from public.libros where id = ${libroPerR0.id}::uuid for update`;
        avisarBloqueo();
        await esperarLiberacion;
      });
    });
    await bloqueoTomado;

    let neg2LibroId = '';
    let ctas2!: { caja_id: string; capital_id: string };
    const activar1 = ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Tomás Inventado' });
    try {
      let enEspera = false;
      for (let i = 0; i < 60; i += 1) {
        const filas = await conPostgres((bd) => bd<{ esperando: boolean }[]>`
          select true as esperando
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and query ilike '%ejecutar_comando%'
          limit 1
        `);
        if (filas.length > 0) {
          enEspera = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(enEspera).toBe(true);

      const [neg2Row] = await conPostgres((bd) => bd<{ sujeto_id: string; libro_id: string }[]>`
        with suj as (
          insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id)
          select 'Local Sin Apertura B1b', 'persona_humana', '20444444771', 'negocio', contribuyente_id, ${sesion.id}::uuid
          from public.sujetos where id = ${negPrevio.id}::uuid
          returning id
        ), mem as (
          insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
          select id, ${sesion.id}::uuid, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']
          from suj
        ), lib as (
          insert into public.libros (sujeto_id, nombre, fecha_arranque)
          select id, 'Negocio', '2026-01-01'::date from suj
          returning id, sujeto_id
        )
        select sujeto_id, id as libro_id from lib
      `);
      neg2LibroId = neg2Row.libro_id;
      await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: neg2LibroId });
      await conPostgres((bd) => bd`
        insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
        values (${neg2Row.sujeto_id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
      `);
      [ctas2] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
        select
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'caja') as caja_id,
          (select id from public.cuentas where libro_id = ${neg2LibroId}::uuid and rol = 'capital') as capital_id
      `);
      await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'aporte',
        negocio_libro_id: neg2LibroId,
        cuenta_negocio_id: ctas2.caja_id,
        fecha: '2026-06-01',
        monto_centavos: '2500000',
      });
    } finally {
      soltarBloqueo();
    }

    await connBloqueo;
    await activar1;

    const estadoTrasActivar = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivoPer = estadoTrasActivar.cuentas.find((c) => c.grupo === 'efectivo')!;

    // Aporte posterior de $10.000 en ambos negocios + reintento de inicializar_mis_finanzas con otra clave.
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: negPrevioLibroId,
      cuenta_negocio_id: ctasPrevio.caja_id,
      cuenta_personal_id: efectivoPer.id,
      fecha: hoy,
      monto_centavos: '1000000',
    });
    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: neg2LibroId,
      cuenta_negocio_id: ctas2.caja_id,
      cuenta_personal_id: efectivoPer.id,
      fecha: hoy,
      monto_centavos: '1000000',
    });
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Tomás Inventado' });

    // Negocio previo: $35.000 capital = $35.000 inversión personal, y su operación incluida_en_apertura tiene respaldo efectivo ($25.000).
    const [capPrevio] = await conPostgres((bd) => bd<{ cap: string }[]>`
      select coalesce(sum(haber - debe), 0)::text as cap from public.renglones where cuenta_id = ${ctasPrevio.capital_id}::uuid
    `);
    expect(capPrevio.cap).toBe('3500000');

    const estadoFinal = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    expect(estadoFinal.cuentas.find((c) => c.nombre === 'Inversión en Local Previo B1b')!.saldo_centavos).toBe('3500000');

    const [aperturaPrevio] = await conPostgres((bd) => bd<{ monto: string }[]>`
      select coalesce(sum(r.debe - r.haber), 0)::text as monto
      from public.renglones r
      join public.asientos a on a.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id
      where c.libro_id = ${libroPerR0.id}::uuid
        and c.negocio_id = ${negPrevio.id}::uuid
        and a.motivo like 'Inversión inicial en %'
    `);
    expect(aperturaPrevio.monto).toBe('2500000');

    // Invariante M4: en Local Sin Apertura B1b, la cuenta espejo se creó en el aporte posterior ($10.000)
    // descontando los $25.000 pendientes -> al reintentar inicializar_mis_finanzas, los $25.000 NO deben pasar
    // a incluida_en_apertura sin respaldo efectivo en la apertura.
    const [opNeg2] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo
      from public.operaciones_vinculadas
      where negocio_libro_id = ${neg2LibroId}::uuid
        and monto_total_centavos = 2500000
    `);
    expect(opNeg2.estado_espejo).toBe('sin_libro_personal');
  }, 45_000);

  test('Reversa comercial manual de capital ya devuelto antes de activar (B2): rechaza al contador con 409 genérico', async () => {
    const hoy = await hoyArgentina();
    const correo = `arq.b2cap-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Valeria Inventada' });
    await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
      lleva_finanzas_personales: false,
      cuentas_personales: [],
      uso_mixto: [],
    });

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller Devolucion Cap B2',
        tipo: 'persona_humana',
        cuit: '27444444784',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);

    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);

    // Capital manual de $100.000 + retiro íntegro como devolución ($100.000), todo ANTES de activar Mis finanzas.
    const asientoCap = (await ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital manual B2',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '10000000' },
        { cuenta_id: ctas.capital_id, haber: '10000000' },
      ],
    })) as { id: string };

    await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: negLibroId,
      cuenta_negocio_id: ctas.caja_id,
      fecha: hoy,
      monto_centavos: '10000000',
      monto_ganancia_centavos: '0',
      monto_devolucion_centavos: '10000000',
    });

    // El contador intenta revertir el capital manual -> 409 genérico (sin fecha, monto ni mención a Mis finanzas).
    let msgContador = '';
    let codigoContador = '';
    try {
      await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoCap.id,
        fecha: hoy,
        motivo: 'Intento contador revertir capital devuelto B2',
      });
    } catch (err) {
      msgContador = err instanceof Error ? err.message : String(err);
      codigoContador = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
    }
    expect(msgContador, 'contador debe recibir 409 genérico por capital ya devuelto').toMatch(
      /hay retiros o devoluciones posteriores de este negocio que dependen de él/i,
    );
    expect(codigoContador).toBe('conflicto');
    expect(msgContador).not.toMatch(/100\.000|Mis finanzas/i);
    expect(msgContador).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);

    // El titular también recibe 409 genérico sin fecha ni monto.
    await expect(
      ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoCap.id,
        fecha: hoy,
        motivo: 'Intento titular revertir capital devuelto B2',
      }),
    ).rejects.toMatchObject({
      codigo: 'conflicto',
      message: expect.stringMatching(/No se puede revertir este aporte todavía: hay retiros o devoluciones posteriores de este negocio que dependen de él/i),
    });

    const [saldoCap] = await conPostgres((bd) => bd<{ cap: string }[]>`
      select coalesce(sum(haber - debe), 0)::text as cap from public.renglones where cuenta_id = ${ctas.capital_id}::uuid
    `);
    expect(saldoCap.cap).toBe('10000000');
  }, 45_000);

  test('Concurrencia B2 (Arquitecto): dos primeras activaciones simultáneas sin libro previo esperan el cerrojo y crean una sola apertura', async () => {
    const hoy = await hoyArgentina();

    // Parte 1: persona sin libro previo y con negocio de $50.000 retenido FOR UPDATE ->
    // la segunda primera activación (clave distinta) espera en advisory lock, ambas devuelven el mismo libro y hay una sola apertura.
    const correo1 = `arq.b2lock1-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion1 = await entrar(correo1, true);
    const actor1 = await UsuarioAutenticado.desdeToken(sesion1.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion1.token, '/sujetos', 'POST', {
        nombre: 'Local Cerrojo B2',
        tipo: 'persona_humana',
        cuit: '20444444798',
        condicion: 'monotributo',
        categoria: 'C',
        desde: '2026-01-01',
      })),
      201,
    );
    const suj = (await consultarSujeto(actor1, neg.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const negLibroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor1, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string; capital_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'capital') as capital_id
    `);
    await ejecutarComando(actor1, 'registrar_asiento', randomUUID(), {
      libro_id: negLibroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Capital inicial B2 cerrojo',
      renglones: [
        { cuenta_id: ctas.caja_id, debe: '5000000' },
        { cuenta_id: ctas.capital_id, haber: '5000000' },
      ],
    });

    let avisarBloqueo!: () => void;
    const bloqueoTomado = new Promise<void>((resolve) => { avisarBloqueo = resolve; });
    let soltarBloqueo!: () => void;
    const esperarLiberacion = new Promise<void>((resolve) => { soltarBloqueo = resolve; });

    const connBloqueo = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select id from public.libros where id = ${negLibroId}::uuid for update`;
        avisarBloqueo();
        await esperarLiberacion;
      });
    });
    await bloqueoTomado;

    const act1 = ejecutarComando(actor1, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Federico Inventado' }) as Promise<{ libro_id: string }>;
    let act2!: Promise<{ libro_id: string }>;
    let segundaEsperoAdvisory = false;
    try {
      let primeraEnEspera = false;
      for (let i = 0; i < 60; i += 1) {
        const filas = await conPostgres((bd) => bd<{ n: number }[]>`
          select count(*)::int as n
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and query ilike '%ejecutar_comando%'
        `);
        if (filas[0].n >= 1) {
          primeraEnEspera = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(primeraEnEspera).toBe(true);

      act2 = ejecutarComando(actor1, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Federico Inventado' }) as Promise<{ libro_id: string }>;
      for (let i = 0; i < 30; i += 1) {
        const filas = await conPostgres((bd) => bd<{ n: number }[]>`
          select count(*)::int as n
          from pg_stat_activity
          where wait_event_type = 'Lock'
            and wait_event = 'advisory'
        `);
        if (filas[0].n >= 1) {
          segundaEsperoAdvisory = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    } finally {
      soltarBloqueo();
    }

    await connBloqueo;
    const [res1, res2] = await Promise.all([act1, act2]);
    expect(segundaEsperoAdvisory, 'la segunda primera activación debe esperar en el cerrojo advisory').toBe(true);
    expect(res2.libro_id).toBe(res1.libro_id);

    const [conteos] = await conPostgres((bd) => bd<{ libros: number; aperturas: number }[]>`
      select
        (select count(*)::int from public.libros l join public.sujetos s on s.id = l.sujeto_id
         where s.clase = 'personal' and s.titular_id = ${sesion1.id}::uuid and l.plan = 'personal') as libros,
        (select count(*)::int from public.asientos a
         where a.libro_id = ${res1.libro_id}::uuid and a.motivo like 'Inversión inicial en %') as aperturas
    `);
    expect(conteos.libros).toBe(1);
    expect(conteos.aperturas).toBe(1);

    // Parte 2: persona sin libro previo y SIN negocios -> dos primeras activaciones simultáneas con claves distintas
    // deben devolver el mismo libro sin error de clave duplicada.
    const correo2 = `arq.b2lock2-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion2 = await entrar(correo2, true);
    const actor2 = await UsuarioAutenticado.desdeToken(sesion2.token, 'app');

    const [sinNeg1, sinNeg2] = (await Promise.all([
      ejecutarComando(actor2, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Julieta Inventada' }),
      ejecutarComando(actor2, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Julieta Inventada' }),
    ])) as [{ libro_id: string }, { libro_id: string }];
    expect(sinNeg2.libro_id).toBe(sinNeg1.libro_id);
  }, 45_000);
  test('Parte 1/3 B2/G5 · saldo_espejo_esperado único y compensada sin filtrar datos', async () => {
    const hoy = await hoyArgentina();
    const correo = `p1.espejo-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Mora Inventada',
    })) as { libro_id: string };
    const estado0 = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivo = estado0.cuentas.find((c) => c.grupo === 'efectivo')!;

    async function nuevoNegocio(nombre: string, cuit: string) {
      const neg = await conEstado(
        crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
          nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'C', desde: '2026-01-01',
        })),
        201,
      );
      const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
        libros: { id: string; nombre: string }[];
      };
      const libroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
      await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libroId });
      await conPostgres((bd) => bd`
        insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
        values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
      `);
      const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
        select id as caja_id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'caja'
      `);
      return { sujetoId: neg.id as string, libroId, cajaId: ctas.caja_id };
    }

    const mensajeAporte = 'No se puede revertir este aporte todavía: hay retiros o devoluciones posteriores de este negocio que dependen de él. Revertí primero esos y volvé a intentar.';
    const mensajePrestamo = 'No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él. Revertí primero esas y volvé a intentar.';
    const prohibido = /\d{2}\/\d{2}\/\d{4}|\$\s*\d|[0-9a-f]{8}-[0-9a-f]{4}/i;

    // Aporte A completo + retiro devolución completo + aporte B pendiente simultáneo: fórmula única = 0.
    const negA = await nuevoNegocio('Taller P1 Aporte', '20444444526');
    const aporteA = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: negA.libroId, cuenta_negocio_id: negA.cajaId, cuenta_personal_id: efectivo.id,
      fecha: hoy, monto_centavos: '3000000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string; estado_espejo: string };
    expect(aporteA.estado_espejo).toBe('completo');
    const retiro = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro', negocio_libro_id: negA.libroId, cuenta_negocio_id: negA.cajaId, cuenta_personal_id: efectivo.id,
      fecha: hoy, monto_centavos: '3000000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string; monto_devolucion_centavos: string; estado_espejo: string };
    expect(retiro.monto_devolucion_centavos).toBe('3000000');
    expect(retiro.estado_espejo).toBe('completo');
    const aporteB = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: negA.libroId, cuenta_negocio_id: negA.cajaId,
      fecha: hoy, monto_centavos: '3000000',
    })) as { asiento_negocio_id: string };
    const [opB] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo from public.operaciones_vinculadas where asiento_negocio_id = ${aporteB.asiento_negocio_id}::uuid
    `);
    expect(opB.estado_espejo).toBe('pendiente_personal');
    expect(await saldoEspejoEsperado(negA.libroId, 'inversion_negocios'), 'La fórmula única resta el aporte pendiente simultáneo.').toBe('0');
    expect(await saldoEspejoPersonal(init.libro_id, negA.sujetoId, 'inversion_negocios')).toBe('0');

    let msgAporte = '';
    let codigoAporte = '';
    try {
      await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: aporteA.asiento_negocio_id, fecha: hoy, motivo: 'Intento revertir aporte compensado',
      });
    } catch (err) {
      msgAporte = err instanceof Error ? err.message : String(err);
      codigoAporte = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
    }
    expect(msgAporte, 'El 409 por compensada no filtra fecha ni monto.').not.toMatch(prohibido);
    expect(msgAporte, 'La operación compensada se rechaza con 409.').toBe(mensajeAporte);
    expect(codigoAporte).toBe('conflicto');
    const [revAporte] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos where revierte_a = ${aporteA.asiento_negocio_id}::uuid
    `);
    expect(revAporte.n).toBe(0);

    // Al revertir la devolución completa desaparece la compensación y el aporte A sí se revierte; el invariante se mantiene.
    for (const asientoId of [retiro.asiento_negocio_id, retiro.asiento_personal_id]) {
      await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoId, fecha: hoy, motivo: 'Revertir devolución para liberar aporte',
      });
    }
    expect(await saldoEspejoEsperado(negA.libroId, 'inversion_negocios')).toBe('3000000');
    expect(await saldoEspejoPersonal(init.libro_id, negA.sujetoId, 'inversion_negocios')).toBe('3000000');
    for (const asientoId of [aporteA.asiento_negocio_id, aporteA.asiento_personal_id]) {
      await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: asientoId, fecha: hoy, motivo: 'Revertir aporte liberado',
      });
    }
    expect(await saldoEspejoEsperado(negA.libroId, 'inversion_negocios')).toBe('0');
    expect(await saldoEspejoPersonal(init.libro_id, negA.sujetoId, 'inversion_negocios')).toBe('0');

    // Préstamo al negocio y deuda con el negocio: mismo control y mismo mensaje genérico sin datos.
    for (const caso of [
      { nombre: 'Taller P1 Préstamo', cuit: '20444444534', tipo: 'prestamo_a_negocio' as const, devolucion: 'devolucion_prestamo_a_negocio' as const, rol: 'prestamos_a_negocios', monto: '5000000' },
      { nombre: 'Taller P1 Deuda', cuit: '20444444542', tipo: 'prestamo_de_negocio' as const, devolucion: 'devolucion_prestamo_de_negocio' as const, rol: 'deudas_con_negocios', monto: '3000000' },
    ]) {
      const neg = await nuevoNegocio(caso.nombre, caso.cuit);
      const prestamo = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.tipo, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId, cuenta_personal_id: efectivo.id,
        fecha: hoy, monto_centavos: caso.monto,
      })) as { asiento_negocio_id: string; estado_espejo: string };
      expect(prestamo.estado_espejo).toBe('completo');
      const devolucion = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.devolucion, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId, cuenta_personal_id: efectivo.id,
        fecha: hoy, monto_centavos: caso.monto,
      })) as { estado_espejo: string };
      expect(devolucion.estado_espejo).toBe('completo');
      expect(await saldoEspejoEsperado(neg.libroId, caso.rol)).toBe('0');
      expect(await saldoEspejoPersonal(init.libro_id, neg.sujetoId, caso.rol)).toBe('0');
      let msg = '';
      let codigo = '';
      try {
        await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
          asiento_id: prestamo.asiento_negocio_id, fecha: hoy, motivo: `Intento revertir ${caso.tipo} compensado`,
        });
      } catch (err) {
        msg = err instanceof Error ? err.message : String(err);
        codigo = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
      }
      expect(msg, 'El 409 por compensada no filtra fecha ni monto.').not.toMatch(prohibido);
      expect(msg, 'La operación compensada se rechaza con 409.').toBe(mensajePrestamo);
      expect(codigo).toBe('conflicto');
      const [rev] = await conPostgres((bd) => bd<{ n: number }[]>`
        select count(*)::int as n from public.asientos where revierte_a = ${prestamo.asiento_negocio_id}::uuid
      `);
      expect(rev.n).toBe(0);
      expect(await saldoEspejoPersonal(init.libro_id, neg.sujetoId, caso.rol)).toBe(await saldoEspejoEsperado(neg.libroId, caso.rol));
    }
  }, 60_000);

  test('Parte 1/3 B2 · aporte incluida_en_apertura con devolución completa y aporte pendiente simultáneo', async () => {
    const hoy = await hoyArgentina();
    const ayer = new Date(`${hoy}T12:00:00Z`);
    ayer.setUTCDate(ayer.getUTCDate() - 1);
    const fechaAyer = ayer.toISOString().slice(0, 10);
    const correo = `p1.incluida-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller P1 Incluida', tipo: 'persona_humana', cuit: '20444444550',
        condicion: 'monotributo', categoria: 'C', desde: '2026-01-01',
      })),
      201,
    );
    const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as { libros: { id: string; nombre: string }[] };
    const negLibroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    await conPostgres((bd) => bd`
      insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
    `);
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja'
    `);

    const aporte = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: negLibroId, cuenta_negocio_id: ctas.caja_id,
      fecha: fechaAyer, monto_centavos: '3000000',
    })) as { asiento_negocio_id: string; estado_espejo: string };
    expect(aporte.estado_espejo).toBe('sin_libro_personal');
    const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Nora Inventada',
    })) as { libro_id: string };
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivo = estado.cuentas.find((c) => c.grupo === 'efectivo')!;
    const [op] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo from public.operaciones_vinculadas where asiento_negocio_id = ${aporte.asiento_negocio_id}::uuid
    `);
    expect(op.estado_espejo).toBe('incluida_en_apertura');

    const retiro = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro', negocio_libro_id: negLibroId, cuenta_negocio_id: ctas.caja_id, cuenta_personal_id: efectivo.id,
      fecha: hoy, monto_centavos: '3000000',
    })) as { estado_espejo: string };
    expect(retiro.estado_espejo).toBe('completo');
    const pendiente = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: negLibroId, cuenta_negocio_id: ctas.caja_id,
      fecha: hoy, monto_centavos: '3000000',
    })) as { asiento_negocio_id: string };
    const [opPendiente] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
      select estado_espejo from public.operaciones_vinculadas where asiento_negocio_id = ${pendiente.asiento_negocio_id}::uuid
    `);
    expect(opPendiente.estado_espejo).toBe('pendiente_personal');
    expect(await saldoEspejoEsperado(negLibroId, 'inversion_negocios')).toBe('0');
    expect(await saldoEspejoPersonal(init.libro_id, neg.id, 'inversion_negocios')).toBe('0');

    let msg = '';
    let codigo = '';
    try {
      await ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: aporte.asiento_negocio_id, fecha: hoy, motivo: 'Intento revertir aporte incluida',
      });
    } catch (err) {
      msg = err instanceof Error ? err.message : String(err);
      codigo = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
    }
    expect(msg).toMatch(/no se puede revertir este aporte todavía: hay retiros o devoluciones posteriores/i);
    expect(msg).not.toMatch(/\d{2}\/\d{2}\/\d{4}|\$\s*\d/);
    expect(codigo).toBe('conflicto');
    const [rev] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos where revierte_a = ${aporte.asiento_negocio_id}::uuid
    `);
    expect(rev.n).toBe(0);
    expect(await saldoEspejoPersonal(init.libro_id, neg.id, 'inversion_negocios')).toBe(await saldoEspejoEsperado(negLibroId, 'inversion_negocios'));
  }, 45_000);

  test('Parte 1/3 · bloqueo explícito FOR UPDATE del libro del negocio serializa reversas', async () => {
    const hoy = await hoyArgentina();
    const correo = `p1.lock-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Olga Inventada' });
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivo = estado.cuentas.find((c) => c.grupo === 'efectivo')!;

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller P1 Lock', tipo: 'persona_humana', cuit: '20444444518',
        condicion: 'monotributo', categoria: 'C', desde: '2026-01-01',
      })),
      201,
    );
    const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as { libros: { id: string; nombre: string }[] };
    const negLibroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja'
    `);

    const aporte = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: negLibroId, cuenta_negocio_id: ctas.caja_id, cuenta_personal_id: efectivo.id,
      fecha: hoy, monto_centavos: '3000000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };

    const claims = JSON.stringify({ sub: sesion.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app' });
    let avisar!: () => void;
    const bloqueoTomado = new Promise<void>((resolve) => { avisar = resolve; });
    let soltar!: () => void;
    const esperarLiberacion = new Promise<void>((resolve) => { soltar = resolve; });
    const txA = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select set_config('request.jwt.claims', ${claims}, true)`;
        await tx`select finperz_privado.revertir_asiento(${aporte.asiento_negocio_id}::uuid, ${hoy}::date, 'Reversa negocio concurrente', 'persona', 'app')`;
        avisar();
        await esperarLiberacion;
      });
    });
    await bloqueoTomado;

    let bloqueado = false;
    try {
      await conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select 1 from public.libros where id = ${negLibroId}::uuid for key share nowait`;
        });
      });
    } catch (err) {
      bloqueado = (err as { code?: string }).code === '55P03' || /could not obtain lock/i.test(String(err));
    } finally {
      soltar();
      await txA;
    }
    expect(bloqueado, 'El libro del negocio se bloquea FOR UPDATE y serializa las reversas.').toBe(true);
  }, 30_000);

  test('Parte 1/3 B1 · compensada frena reversa en sin_libro_personal, pendiente_personal y devolución pendiente_personal', async () => {
    const hoy = await hoyArgentina();
    const correo = `p1.b1-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
      nombre: 'Nelly Inventada',
    });
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivo = estado.cuentas.find((c) => c.grupo === 'efectivo')!;

    const correoSin = `p1.b1sin-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesionSin = await entrar(correoSin, true);
    const actorSin = await UsuarioAutenticado.desdeToken(sesionSin.token, 'app');

    const mensajeAporte = 'No se puede revertir este aporte todavía: hay retiros o devoluciones posteriores de este negocio que dependen de él. Revertí primero esos y volvé a intentar.';
    const mensajePrestamo = 'No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él. Revertí primero esas y volvé a intentar.';
    const prohibido = /\d{2}\/\d{2}\/\d{4}|\$\s*\d|[0-9a-f]{8}-[0-9a-f]{4}/i;

    const tipos = [
      { tipo: 'aporte', devolucion: 'retiro', rol: 'inversion_negocios', monto: '3000000', mensaje: mensajeAporte },
      { tipo: 'prestamo_a_negocio', devolucion: 'devolucion_prestamo_a_negocio', rol: 'prestamos_a_negocios', monto: '5000000', mensaje: mensajePrestamo },
      { tipo: 'prestamo_de_negocio', devolucion: 'devolucion_prestamo_de_negocio', rol: 'deudas_con_negocios', monto: '3000000', mensaje: mensajePrestamo },
    ] as const;
    const cuits = ['20444444518', '20444444526', '20444444534', '20444444542', '20444444550', '20444444569'];

    async function negocio(
      token: string, dueno: UsuarioAutenticado, nombre: string, cuit: string, conContador: boolean,
    ) {
      const neg = await conEstado(
        crearSujeto(solicitud(token, '/sujetos', 'POST', {
          nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'C', desde: '2026-01-01',
        })),
        201,
      );
      const suj = (await consultarSujeto(dueno, neg.id, null)) as unknown as {
        libros: { id: string; nombre: string }[];
      };
      const libroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
      await ejecutarComando(dueno, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libroId });
      if (conContador) {
        await conPostgres((bd) => bd`
          insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
          values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])
        `);
      }
      const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
        select id as caja_id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'caja'
      `);
      return { sujetoId: neg.id as string, libroId, cajaId: ctas.caja_id };
    }

    async function intentarReversa(quien: UsuarioAutenticado, asientoId: string): Promise<{ mensaje: string; codigo: string }> {
      try {
        await ejecutarComando(quien, 'revertir_asiento', randomUUID(), {
          asiento_id: asientoId, fecha: hoy, motivo: 'Intento revertir compensada B1',
        });
        return { mensaje: '', codigo: '' };
      } catch (err) {
        return {
          mensaje: err instanceof Error ? err.message : String(err),
          codigo: err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '',
        };
      }
    }

    async function estadoEspejo(asientoId: string): Promise<string> {
      const [row] = await conPostgres((bd) => bd<{ estado_espejo: string }[]>`
        select estado_espejo from public.operaciones_vinculadas where asiento_negocio_id = ${asientoId}::uuid
      `);
      return row.estado_espejo;
    }

    // Vía 1: sin_libro_personal, negocio operando sin Mis finanzas activado.
    for (const [i, caso] of tipos.entries()) {
      const neg = await negocio(sesionSin.token, actorSin, `Taller B1 Sin Libro ${i}`, cuits[i], false);
      const orig = (await ejecutarComando(actorSin, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.tipo, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        fecha: hoy, monto_centavos: caso.monto,
      })) as { asiento_negocio_id: string };
      expect(await estadoEspejo(orig.asiento_negocio_id), `sin_libro_personal en ${caso.tipo}`).toBe('sin_libro_personal');
      const dev = (await ejecutarComando(actorSin, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.devolucion, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        fecha: hoy, monto_centavos: caso.monto,
      })) as { asiento_negocio_id: string };
      expect(await estadoEspejo(dev.asiento_negocio_id)).toBe('sin_libro_personal');
      const { mensaje: msg, codigo } = await intentarReversa(actorSin, orig.asiento_negocio_id);
      expect(msg, 'B1: compensada sin_libro_personal se rechaza con 409.').toBe(caso.mensaje);
      expect(msg, `B1: sin_libro_personal no filtra datos (${caso.tipo}).`).not.toMatch(prohibido);
      expect(codigo).toBe('conflicto');
      const [rev] = await conPostgres((bd) => bd<{ n: number }[]>`
        select count(*)::int as n from public.asientos where revierte_a = ${orig.asiento_negocio_id}::uuid
      `);
      expect(rev.n, `B1: sin_libro_personal no escribe reversa (${caso.tipo}).`).toBe(0);
    }

    // Vía 2: operación y devolución pendiente_personal cargadas por el contador.
    for (const [i, caso] of tipos.entries()) {
      const neg = await negocio(sesion.token, actor, `Taller B1 Pendiente ${i}`, cuits[i], true);
      const orig = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.tipo, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        fecha: hoy, monto_centavos: caso.monto,
      })) as { asiento_negocio_id: string };
      expect(await estadoEspejo(orig.asiento_negocio_id), `pendiente_personal en ${caso.tipo}`).toBe('pendiente_personal');
      const dev = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.devolucion, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        fecha: hoy, monto_centavos: caso.monto,
      })) as { asiento_negocio_id: string };
      expect(await estadoEspejo(dev.asiento_negocio_id)).toBe('pendiente_personal');
      const { mensaje: msg, codigo } = await intentarReversa(actor, orig.asiento_negocio_id);
      expect(msg, 'B1: compensada pendiente_personal se rechaza con 409.').toBe(caso.mensaje);
      expect(codigo).toBe('conflicto');
      const [rev] = await conPostgres((bd) => bd<{ n: number }[]>`
        select count(*)::int as n from public.asientos where revierte_a = ${orig.asiento_negocio_id}::uuid
      `);
      expect(rev.n, `B1: pendiente_personal no escribe reversa (${caso.tipo}).`).toBe(0);
    }

    // Vía 3: operación completo con devolución pendiente_personal.
    for (const [i, caso] of tipos.entries()) {
      const neg = await negocio(sesion.token, actor, `Taller B1 DevPend ${i}`, cuits[i + 3], true);
      const orig = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.tipo, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        cuenta_personal_id: efectivo.id, fecha: hoy, monto_centavos: caso.monto,
      })) as { asiento_negocio_id: string };
      expect(await estadoEspejo(orig.asiento_negocio_id), `completo en ${caso.tipo}`).toBe('completo');
      const dev = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: caso.devolucion, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        fecha: hoy, monto_centavos: caso.monto,
      })) as { asiento_negocio_id: string };
      expect(await estadoEspejo(dev.asiento_negocio_id), `devolución pendiente_personal en ${caso.tipo}`).toBe('pendiente_personal');
      const { mensaje: msg, codigo } = await intentarReversa(actor, orig.asiento_negocio_id);
      expect(msg, 'B1: devolución pendiente_personal se rechaza con 409.').toBe(caso.mensaje);
      expect(codigo).toBe('conflicto');
      const [rev] = await conPostgres((bd) => bd<{ n: number }[]>`
        select count(*)::int as n from public.asientos where revierte_a = ${orig.asiento_negocio_id}::uuid
      `);
      expect(rev.n, `B1: devolución pendiente_personal no escribe reversa (${caso.tipo}).`).toBe(0);
    }
  }, 90_000);

  test('Parte 1/3 B2 · orden de bloqueo único al revertir la pata personal', async () => {
    const hoy = await hoyArgentina();
    const correo = `p1.orden-${randomUUID().slice(0, 8)}@ejemplo.test`;
    const sesion = await entrar(correo, true);
    const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
    await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), { nombre: 'Otilia Inventada' });
    const estado = await consultarMisFinanzas(actor, hoy.slice(0, 7));
    const efectivo = estado.cuentas.find((c) => c.grupo === 'efectivo')!;

    const neg = await conEstado(
      crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
        nombre: 'Taller P1 Orden', tipo: 'persona_humana', cuit: '20444444526',
        condicion: 'monotributo', categoria: 'C', desde: '2026-01-01',
      })),
      201,
    );
    const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as { libros: { id: string; nombre: string }[] };
    const negLibroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: negLibroId });
    const [ctas] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${negLibroId}::uuid and rol = 'caja'
    `);

    const aporte = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: negLibroId, cuenta_negocio_id: ctas.caja_id, cuenta_personal_id: efectivo.id,
      fecha: hoy, monto_centavos: '3000000',
    })) as { asiento_negocio_id: string; asiento_personal_id: string };

    const claims = JSON.stringify({ sub: sesion.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app' });
    let avisar!: () => void;
    const bloqueoTomado = new Promise<void>((resolve) => { avisar = resolve; });
    let soltar!: () => void;
    const esperarLiberacion = new Promise<void>((resolve) => { soltar = resolve; });
    const txA = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select 1 from public.libros where id = ${negLibroId}::uuid for update`;
        avisar();
        await esperarLiberacion;
      });
    });
    await bloqueoTomado;

    let error = '';
    try {
      await conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          await tx`select set_config('lock_timeout', '500ms', true)`;
          await tx`select set_config('request.jwt.claims', ${claims}, true)`;
          await tx`select finperz_privado.revertir_asiento(${aporte.asiento_personal_id}::uuid, ${hoy}::date, 'Reversa pata personal sin bloqueo negocio', 'persona', 'app')`;
        });
      });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      soltar();
      await txA;
    }
    expect(error, 'B2: la pata personal no toma el libro del negocio (sin deadlock).').toBe('');
    const [rev] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos where revierte_a = ${aporte.asiento_personal_id}::uuid
    `);
    expect(rev.n).toBe(1);
  }, 30_000);

});
