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
    const opSinLibro = (await ejecutarComando(actorNo, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: libroNegBruno,
      cuenta_negocio_id: cajaBruno.id,
      fecha: '2026-06-01',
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
    const hoyKio = new Date().toISOString().slice(0, 10);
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
});
