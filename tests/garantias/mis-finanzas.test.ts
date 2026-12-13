// R1b (#92): Mis finanzas mínima — garantías G1 a G8, plan personal separado,
// cuestionario R0 reusado, presupuestos (80 % y >100 % sin arrastre), chat G8,
// asientos espejo persona-negocio (aporte, retiro ganancia/devolución, tope inversión 409,
// préstamos en unipersonal, rechazo en SRL) y aislamiento G5 frente al contador.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  consultarMisFinanzas,
  consultarSujeto,
  ejecutarComando,
  proponerMovimientoPersonalPorChat,
  UsuarioAutenticado,
} from '../../packages/motor/src';
import { comoUsuario, sql } from '../../packages/db/src';
import { conPostgres } from '../../packages/db/test/postgres';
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
let personalLibroId: string;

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
    libro_id: string;
    cuentas_desde_cuestionario: number;
  };
  personalLibroId = init.libro_id;
  expect(init.cuentas_desde_cuestionario).toBe(4);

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

  test('Cuestionario R0 arma cuentas personales, billetera sin par a acreditar, préstamo sin cuotas y rechaza tipos de negocio', async () => {
    const estado = await consultarMisFinanzas(anaActor, '2026-11');
    expect(estado.inicializado).toBe(true);
    const nombres = estado.cuentas.map((c) => c.nombre);
    expect(nombres).toContain('Efectivo');
    expect(nombres).toContain('Banco Norte');
    expect(nombres).toContain('Billetera Ejemplo');
    expect(nombres).toContain('Fondo Ejemplo');
    expect(nombres).toContain('Visa Banco Norte');

    // Billetera personal va sin par «a acreditar».
    expect(nombres.some((n) => n.includes('a acreditar'))).toBe(false);

    // Crear préstamo personal (sin plan de cuotas) funciona; tipo de negocio (billetera_mp) se rechaza.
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

    // Fijamos presupuesto de $ 100.000 en octubre 2026 para Súper y almacén.
    await ejecutarComando(anaActor, 'fijar_presupuesto_personal', randomUUID(), {
      libro_id: personalLibroId,
      cuenta_id: superCat.id,
      mes: '2026-10',
      monto_centavos: '10000000',
    });

    // Gastamos $ 80.000 con Visa → llega justo al 80 % (aviso).
    await ejecutarComando(anaActor, 'registrar_movimiento_personal', randomUUID(), {
      libro_id: personalLibroId,
      tipo_movimiento: 'gasto',
      fecha: '2026-10-05',
      monto_centavos: '8000000',
      cuenta_origen_id: visa.id,
      cuenta_destino_id: superCat.id,
      descripcion: 'Súper y almacén · Visa Banco Norte',
    });

    // Pagamos $ 80.000 de la Visa desde Banco Norte → NO es gasto ni consume presupuesto.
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

    // Sumamos $ 20.001 de gasto → total $ 100.001 → excedido.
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

    // Mes siguiente (noviembre 2026): arranca de cero, sin arrastre.
    const mesSiguiente = await consultarMisFinanzas(anaActor, '2026-11');
    const superNov = mesSiguiente.categorias_gasto.find((c) => c.id === superCat.id)!;
    expect(superNov.gastado_mes_centavos).toBe('0');
    expect(superNov.presupuesto_mes_centavos).toBeNull();
  });

  test('Chat (G8): propone sin registrar asiento; IA no puede confirmar; persona confirma y crea asiento por el mismo motor', async () => {
    const antes = await consultarMisFinanzas(anaActor, '2026-09');
    expect(antes.movimientos).toHaveLength(0);

    const prop = (await proponerMovimientoPersonalPorChat(anaActor, randomUUID(), {
      libro_id: personalLibroId,
      texto: 'Gasté 12.500 en el súper con la Visa',
      fecha: '2026-09-15',
    })) as { id: string; estado: string };
    expect(prop.estado).toBe('pendiente');

    // Sin confirmar todavía NO hay ningún movimiento registrado (G8).
    const pendiente = await consultarMisFinanzas(anaActor, '2026-09');
    expect(pendiente.movimientos).toHaveLength(0);
    expect(pendiente.propuestas_pendientes.some((p) => p.id === prop.id)).toBe(true);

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
  });

  test('Asientos espejo persona-negocio: aporte, ganancia, retiro partido ($150k → $100k ganancia + $50k devolución), tope inversión 409, préstamos y rechazo en SRL', async () => {
    const estadoPer = await consultarMisFinanzas(anaActor, '2026-12');
    const bancoPer = estadoPer.cuentas.find((c) => c.nombre === 'Banco Norte')!;

    // Obtenemos cuentas del negocio Café Ejemplo (caja y ventas_salon).
    const [ctasNeg] = await conPostgres((bd) => bd<{ caja_id: string; ventas_id: string }[]>`
      select
        (select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'caja') as caja_id,
        (select id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'ventas_salon') as ventas_id
    `);

    // 1. Aporte de $ 500.000 (no es ingreso ni gasto en Mis finanzas).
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

    // 2. Café Ejemplo gana $ 300.000.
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

    // 3. Ana retira $ 200.000 → todo es ganancia (quedan $ 100.000 de ganancia disponible).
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

    // 4. Ana retira $ 150.000 → reparto automático: $ 100.000 ganancia + $ 50.000 devolución.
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

    // En Mis finanzas: ingresos del mes = $ 300.000 (solo la parte ganancia); inversión en Café Ejemplo = $ 450.000.
    const trasRetiros = await consultarMisFinanzas(anaActor, '2026-12');
    expect(trasRetiros.total_ingresos_mes_centavos).toBe('30000000');
    const negVinc = trasRetiros.negocios_vinculados.find((n) => n.sujeto_id === cafeSujetoId)!;
    expect(negVinc.inversion_personal_centavos).toBe('45000000');
    expect(negVinc.inversion_disponible_centavos).toBe('45000000');

    // 5. Tope de inversión (409): intentar retirar $ 450.001 de devolución falla en conflicto y nunca deja 1.2.06 negativa.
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

    // 6. Préstamos unipersonal (en ambos sentidos): no suman a ingresos ni gastos.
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

    // 7. Sociedades (persona_juridica) quedan afuera: rechaza con conflicto (409).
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

  test('G5: el contador del negocio no ve el libro personal; al registrar un retiro queda propuesta pendiente para Ana', async () => {
    // Aseguramos un presupuesto de Ana y capital en Café Ejemplo para que esta prueba sea autocontenida con -t.
    const estadoInicialAna = await consultarMisFinanzas(anaActor, '2026-11');
    const superCat = estadoInicialAna.categorias_gasto.find((c) => c.nombre === 'Súper y almacén')!;
    const bancoPer = estadoInicialAna.cuentas.find((c) => c.nombre === 'Banco Norte')!;
    await ejecutarComando(anaActor, 'fijar_presupuesto_personal', randomUUID(), {
      libro_id: personalLibroId,
      cuenta_id: superCat.id,
      mes: '2026-11',
      monto_centavos: '5000000',
    });

    const [ctasNeg] = await conPostgres((bd) => bd<{ caja_id: string }[]>`
      select id as caja_id from public.cuentas where libro_id = ${cafeLibroId}::uuid and rol = 'caja'
    `);
    await ejecutarComando(anaActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      cuenta_personal_id: bancoPer.id,
      fecha: '2026-12-09',
      monto_centavos: '5000000',
    });

    // El contador no ve el libro personal ni los presupuestos de Ana (RLS).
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

    // El contador registra un retiro de $ 10.000 en Café Ejemplo.
    const opCont = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'retiro',
      negocio_libro_id: cafeLibroId,
      cuenta_negocio_id: ctasNeg.caja_id,
      fecha: '2026-12-10',
      monto_centavos: '1000000',
    })) as { estado_espejo: string; asiento_personal_id: string | null; propuesta_personal_id: string | null };

    expect(opCont.estado_espejo).toBe('pendiente_personal');
    expect(opCont.asiento_personal_id).toBeNull();
    // El contador ni siquiera recibe el id de la propuesta personal (G5).
    expect(opCont.propuesta_personal_id).toBeNull();

    // En Mis finanzas de Ana aparece la propuesta pendiente para que ella la confirme eligiendo su cuenta.
    const estadoAna = await consultarMisFinanzas(anaActor, '2026-12');
    const propEspejo = estadoAna.propuestas_pendientes.find((p) => p.origen === 'espejo_contador');
    expect(propEspejo).toBeDefined();
    expect(propEspejo!.monto_centavos).toBe('1000000');

    const confirmada = (await ejecutarComando(anaActor, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: personalLibroId,
      propuesta_id: propEspejo!.id,
      cuenta_destino_id: bancoPer.id,
    })) as { estado: string; asiento_id: string };
    expect(confirmada.estado).toBe('confirmada');
    expect(confirmada.asiento_id).toBeTruthy();
  });
});
