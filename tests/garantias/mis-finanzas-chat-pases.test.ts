// #432 · El chat de «Mis finanzas» reconoce pases entre cuentas propias y los propone como transferencia.
// Datos inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarMisFinanzas, consultarSujeto, crearCredencialAsistente, ejecutarComando, UsuarioAutenticado,
} from '../../packages/motor/src';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as chat } from '../../apps/web/app/api/v1/mis-finanzas/chat/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conEstado, entrar, liberarMotor, prepararMotor, solicitud } from './entorno';

beforeAll(prepararMotor, 90_000);
afterAll(liberarMotor);

const TEXTOS = {
  A: 'Por ahora, por chat solo se cargan movimientos en pesos y con cuentas en pesos. No armamos ninguna propuesta.',
  SENTIDO: 'Es un pase entre tus cuentas, pero no sabemos de cuál sale y a cuál entra. Escribí «Pasé 10.000 de [cuenta de salida] a [cuenta de entrada]», con el nombre completo de las dos. No armamos ninguna propuesta.',
  MISMA: 'El pase tiene que ser entre dos cuentas distintas. No armamos ninguna propuesta.',
  NEGOCIO: 'Mover plata entre vos y el negocio no es un pase: es un aporte o un retiro. Se carga desde el negocio, no por este chat. No armamos ninguna propuesta.',
  TARJETA: 'Eso es un pago de tarjeta. Escribí «Pagué 10.000 de [tarjeta] desde [cuenta]». No armamos ninguna propuesta.',
  INVERSION: 'Eso no es un pase entre tus cuentas de plata y por chat no se puede cargar. No armamos ninguna propuesta.',
} as const;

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

async function personaChat(nombre: string, conNegocio = false) {
  const sesion = await entrar(`pases-${randomUUID()}@example.com`, true);
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  const op = <T = Record<string, unknown>>(comando: Parameters<typeof ejecutarComando>[1], datos: object) =>
    ejecutarComando(actor, comando, randomUUID(), datos) as Promise<T>;
  await op('responder_vos', { nombre, profesionales: [] });
  await op('responder_finanzas', {
    lleva_finanzas_personales: true,
    cuentas_personales: [
      { tipo: 'banco', nombre: 'Banco Norte' },
      { tipo: 'tarjeta', nombre: 'Visa Banco Norte' },
      { tipo: 'inversion', nombre: 'Inversión' },
    ],
    uso_mixto: [],
  });

  if (conNegocio) {
    const creado = await conEstado(crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
      nombre: 'Café Ejemplo',
      tipo: 'persona_humana',
      cuit: '20123456786',
      condicion: 'monotributo',
      categoria: 'D',
      desde: '2026-01-01',
    })), 201) as { id: string };
    const negocio = await consultarSujeto(actor, creado.id, null) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    await op('cargar_plan_gastronomia', { libro_id: negocio.libros.find((l) => l.nombre === 'Negocio')!.id });
  }

  const { libro_id, sujeto_id } = await op<{ libro_id: string; sujeto_id: string }>('inicializar_mis_finanzas', {});
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libro_id}`);
  const estado = await consultarMisFinanzas(actor, '2026-02');
  const efectivo = estado.cuentas.find((c) => c.grupo === 'efectivo' && c.nombre === 'Efectivo' && c.moneda === 'ARS')!;
  const banco = estado.cuentas.find((c) => c.nombre === 'Banco Norte' && c.moneda === 'ARS')!;
  return { sesion, actor, op, libro: libro_id, sujeto: sujeto_id, efectivo, banco, estado };
}

test('#432 · API REST: los casos dudosos avisan con su texto exacto y no guardan ninguna propuesta', async () => {
  const p = await personaChat('Persona Pases Dudas', true);
  await p.op('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Caja Ejemplo', moneda: 'USD',
  });
  const rechazos = [
    { texto: 'Pasé 10.000 a Efectivo', error: TEXTOS.SENTIDO },
    { texto: 'Pasé 10.000 al ahorro', error: TEXTOS.SENTIDO },
    { texto: 'Pasé 10.000 Banco Norte Efectivo', error: TEXTOS.SENTIDO },
    { texto: 'Pasé 10.000 de Banco Norte a Banco Norte', error: TEXTOS.MISMA },
    { texto: 'Pasé 10.000 al negocio', error: TEXTOS.NEGOCIO },
    { texto: 'Pasé 10.000 de Banco Norte a Café Ejemplo', error: TEXTOS.NEGOCIO },
    { texto: 'Pasé 10.000 a la Visa desde Banco Norte', error: TEXTOS.TARJETA },
    { texto: 'Pasé 10.000 a mi inversión desde Banco Norte', error: TEXTOS.INVERSION },
    { texto: 'Pasé 10.000 de Banco Norte a Caja Ejemplo', error: TEXTOS.A },
    { texto: 'Pasé 10.000 de Caja Ejemplo a Banco Norte', error: TEXTOS.A },
    { texto: 'Pasé 10.000 de Banco Norte a Caja Ejemplo en dólares', error: TEXTOS.A },
  ];
  for (const caso of rechazos) {
    const cuerpo = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
      libro_id: p.libro, texto: caso.texto, fecha: '2026-02-10',
    })), 400);
    expect(cuerpo, caso.texto).toEqual({ error: caso.error });
  }
  expect(await propuestasDe(p.libro)).toEqual([]);
});

test('#432 · API REST: el pase claro propone transferencia, confirma y mueve saldos sin sumar a gastos', async () => {
  const p = await personaChat('Persona Pases Claros');
  await p.op('registrar_saldos_iniciales_personales', {
    libro_id: p.libro,
    saldos: [
      { cuenta_id: p.efectivo.id, monto_centavos: '2000000' },
      { cuenta_id: p.banco.id, monto_centavos: '5000000' },
    ],
  });
  const propuesta = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Pasé 10.000 de Banco Norte a Efectivo', fecha: '2026-02-10',
  })), 201) as { id: string; tipo_movimiento: string; estado: string };
  expect(propuesta).toMatchObject({ tipo_movimiento: 'transferencia', estado: 'pendiente' });
  const guardada = (await propuestasDe(p.libro)).find((x) => x.id === propuesta.id);
  expect(guardada).toMatchObject({
    estado: 'pendiente', tipo_movimiento: 'transferencia', monto_centavos: '1000000',
  });

  const pendiente = await consultarMisFinanzas(p.actor, '2026-02');
  expect(pendiente.propuestas_pendientes.find((x) => x.id === propuesta.id)).toMatchObject({
    tipo_movimiento: 'transferencia', texto_original: 'Pasé 10.000 de Banco Norte a Efectivo',
  });

  await p.op('confirmar_propuesta_personal', { libro_id: p.libro, propuesta_id: propuesta.id });
  const trasConfirmar = await consultarMisFinanzas(p.actor, '2026-02');
  expect(trasConfirmar.cuentas.find((c) => c.id === p.efectivo.id)?.saldo_centavos).toBe('3000000');
  expect(trasConfirmar.cuentas.find((c) => c.id === p.banco.id)?.saldo_centavos).toBe('4000000');
  expect(trasConfirmar.total_gastos_mes_centavos).toBe('0');
  expect(trasConfirmar.total_ingresos_mes_centavos).toBe('0');
  const movimiento = trasConfirmar.movimientos.find((m) => m.descripcion === 'Pasé 10.000 de Banco Norte a Efectivo');
  expect(movimiento).toMatchObject({ tipo_movimiento: 'transferencia', suma_a_gasto: false, suma_a_ingreso: false, monto_centavos: '1000000' });

  const [prop] = await conPostgres((bd) => bd<{ asiento_id: string }[]>`
    select asiento_id from public.propuestas_personales where id = ${propuesta.id}::uuid`);
  const renglones = await conPostgres((bd) => bd<{ nombre: string; debe: string; haber: string }[]>`
    select c.nombre, r.debe::text, r.haber::text
    from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${prop!.asiento_id}::uuid order by c.nombre`);
  expect(renglones).toEqual([
    { nombre: 'Banco Norte', debe: '0', haber: '1000000' },
    { nombre: 'Efectivo', debe: '1000000', haber: '0' },
  ]);
});

test('#432 · conector MCP: rechazos con texto exacto, pase propuesto y negocio reconocido por espejo sin fuga', async () => {
  const p = await personaChat('Persona Pases MCP', true);
  const cred = await crearCredencialAsistente(p.actor, randomUUID(), {
    sujeto_id: p.sujeto, nombre: 'Asistente Pases', dias: 7, segundo_factor: p.sesion.segundoFactor(),
  });
  if (!('token' in cred)) throw new Error('Se esperaba el token de la credencial MCP.');
  await p.op('crear_cuenta_personal', {
    libro_id: p.libro, tipo_cuenta: 'bancos', nombre: 'Caja Ejemplo', moneda: 'USD',
  });

  const rechazos = [
    { texto: 'Pasé 10.000 a Efectivo', error: TEXTOS.SENTIDO },
    { texto: 'Pasé 10.000 de Banco Norte a Banco Norte', error: TEXTOS.MISMA },
    { texto: 'Pasé 10.000 de Banco Norte a Café Ejemplo', error: TEXTOS.NEGOCIO },
    { texto: 'Pasé 10.000 a la Visa desde Banco Norte', error: TEXTOS.TARJETA },
    { texto: 'Pasé 10.000 a mi inversión desde Banco Norte', error: TEXTOS.INVERSION },
    { texto: 'Pasé 10.000 de Banco Norte a Caja Ejemplo', error: TEXTOS.A },
  ];
  for (const caso of rechazos) {
    const r = await llamarMcp(cred.token, 'proponer_movimiento_personal_chat', {
      clave_idempotencia: randomUUID(),
      datos: { libro_id: p.libro, texto: caso.texto, fecha: '2026-02-10' },
    });
    expect(r.status, caso.texto).toBe(200);
    expect(r.resultado?.isError, JSON.stringify(r)).toBe(true);
    expect(r.resultado?.structuredContent, caso.texto).toMatchObject({ estado: 400, error: caso.error });
  }
  expect(await propuestasDe(p.libro)).toEqual([]);

  const negocioApp = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Pasé 10.000 a Café Ejemplo desde Banco Norte', fecha: '2026-02-10',
  })), 400);
  expect(negocioApp).toEqual({ error: TEXTOS.NEGOCIO });
  expect(await propuestasDe(p.libro)).toEqual([]);

  const pase = await llamarMcp(cred.token, 'proponer_movimiento_personal_chat', {
    clave_idempotencia: randomUUID(),
    datos: { libro_id: p.libro, texto: 'Saqué 10.000 del cajero de Banco Norte', fecha: '2026-02-10' },
  });
  expect(pase.resultado?.isError, JSON.stringify(pase)).not.toBe(true);
  const id = pase.resultado?.structuredContent?.id;
  expect((await propuestasDe(p.libro)).find((x) => x.id === id)).toMatchObject({
    estado: 'pendiente', tipo_movimiento: 'transferencia', monto_centavos: '1000000',
    cuenta_origen_id: p.banco.id, cuenta_destino_id: p.efectivo.id,
  });
});

test('#432 · lo que no es pase sigue igual por API: gasto por transferencia y transferencia a un tercero', async () => {
  const p = await personaChat('Persona Pases No Pase');
  const gasto = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Gasté 10.000 en el súper por transferencia con Banco Norte', fecha: '2026-02-10',
  })), 201) as { id: string };
  expect((await propuestasDe(p.libro)).find((x) => x.id === gasto.id)).toMatchObject({ tipo_movimiento: 'gasto' });

  const tercero = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Transferí 10.000 a Juan desde Banco Norte', fecha: '2026-02-10',
  })), 201) as { id: string };
  expect((await propuestasDe(p.libro)).find((x) => x.id === tercero.id)).toMatchObject({
    tipo_movimiento: 'gasto', cuenta_origen_id: p.banco.id,
  });

  const terceroCon = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Transferí 10.000 a Juan con Banco Norte', fecha: '2026-02-10',
  })), 201) as { id: string };
  expect((await propuestasDe(p.libro)).find((x) => x.id === terceroCon.id)).toMatchObject({
    tipo_movimiento: 'gasto', cuenta_origen_id: p.banco.id,
  });

  const terceroPor = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Mandé 10.000 a Juan por Banco Norte', fecha: '2026-02-10',
  })), 201) as { id: string };
  expect((await propuestasDe(p.libro)).find((x) => x.id === terceroPor.id)).toMatchObject({
    tipo_movimiento: 'gasto', cuenta_origen_id: p.banco.id,
  });

  const visa = p.estado.cuentas.find((c) => c.nombre === 'Visa Banco Norte' && c.moneda === 'ARS')!;
  const terceroVisa = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Transferí 10.000 a Juan con la Visa', fecha: '2026-02-10',
  })), 201) as { id: string };
  expect((await propuestasDe(p.libro)).find((x) => x.id === terceroVisa.id)).toMatchObject({
    tipo_movimiento: 'gasto', cuenta_origen_id: visa.id,
  });

  const avisoTarjeta = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Pasé 10.000 de Banco Norte a la Visa', fecha: '2026-02-10',
  })), 400);
  expect(avisoTarjeta).toEqual({ error: TEXTOS.TARJETA });
});

test('#432 · API REST: tarjeta de débito avisa y no guarda propuestas', async () => {
  const p = await personaChat('Persona Tarjeta Debito');
  const aviso = await conEstado(chat(solicitud(p.sesion.token, '/mis-finanzas/chat', 'POST', {
    libro_id: p.libro, texto: 'Transferí 10.000 a Juan con la tarjeta de débito', fecha: '2026-02-10',
  })), 400);
  expect(aviso).toEqual({ error: TEXTOS.TARJETA });
  expect(await propuestasDe(p.libro)).toEqual([]);
});
