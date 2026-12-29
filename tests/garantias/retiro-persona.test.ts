// #134: R0 · Al registrar un retiro de una persona: ¿retiro, préstamo o sueldo? (v3 del Experto Contable).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as importar } from '../../apps/web/app/api/v1/libros/[id]/importaciones/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarMayor, consultarResultadoMes, crearCredencialAsistente, ejecutarComando,
  listarPersonasParaSalida, listarPropuestas, prepararCierre, registrarAsiento, UsuarioAutenticado,
} from '../../packages/motor/src';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar,
  liberarMotor, prepararMotor, solicitud,
} from './entorno';

beforeAll(prepararMotor);
afterAll(liberarMotor);

async function iniciarUsuario(nombre: string) {
  const sesion = await entrar(`retiro134-${randomUUID().slice(0, 8)}@ejemplo.test`, true);
  await conEstado(vos(solicitud(sesion.token, '/cuestionario/vos', 'POST', { nombre })), 200);
  await conEstado(finanzas(solicitud(sesion.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false,
    uso_mixto: [],
  })), 200);
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  return { sesion, actor };
}

async function crearKioscoInventado() {
  const { sesion, actor } = await iniciarUsuario('Persona C');
  const creado = await conEstado(negocio(solicitud(sesion.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Kiosco Inventado',
    tipo_negocio: 'servicios',
    lleva_negocio: true,
    datos_fiscales: 'despues',
    forma: 'persona_humana',
    personas_que_retiran: [{ nombre: 'Persona D' }],
  })), 200) as { sujeto_id: string; libro_id: string };
  return { sesion, actor, sujetoId: creado.sujeto_id, libroId: creado.libro_id };
}

async function crearTallerInventado() {
  const { sesion, actor } = await iniciarUsuario('Persona E');
  const creado = await conEstado(negocio(solicitud(sesion.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Taller Inventado',
    tipo_negocio: 'servicios',
    lleva_negocio: true,
    datos_fiscales: 'despues',
    forma: 'sociedad_de_hecho',
    socios: [
      { nombre: 'Persona E', cuit: '20-12345678-6', porcentaje: '50' },
      { nombre: 'Persona F', cuit: '20-11111111-2', porcentaje: '50' },
    ],
  })), 200) as { sujeto_id: string; libro_id: string };
  return { sesion, actor, sujetoId: creado.sujeto_id, libroId: creado.libro_id };
}

async function crearCafeInventadoSrl() {
  const { sesion, actor } = await iniciarUsuario('Persona A');
  const creado = await conEstado(negocio(solicitud(sesion.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Café Inventado SRL',
    tipo_negocio: 'servicios',
    lleva_negocio: true,
    datos_fiscales: 'despues',
    forma: 'srl',
    socios: [
      { nombre: 'Persona A', cuit: '20-12345678-6', porcentaje: '60' },
      { nombre: 'Persona B', cuit: '20-11111111-2', porcentaje: '40' },
    ],
  })), 200) as { sujeto_id: string; libro_id: string };
  return { sesion, actor, sujetoId: creado.sujeto_id, libroId: creado.libro_id };
}

async function cuentaPorCodigo(libroId: string, codigo: string) {
  const [fila] = await conPostgres((bd) => bd<{ id: string; codigo: string; nombre: string; imputable: boolean; moneda: string | null }[]>`
    select id, codigo, nombre, imputable, moneda
    from public.cuentas
    where libro_id = ${libroId}::uuid and codigo = ${codigo}
  `);
  return fila;
}

async function renglonesDeAsiento(asientoId: string) {
  return conPostgres((bd) => bd<{
    orden: number; codigo: string; nombre: string; debe: string; haber: string;
    socio_nombre: string | null; beneficiario_nombre: string | null;
  }[]>`
    select r.orden, c.codigo, c.nombre, r.debe::text as debe, r.haber::text as haber,
      s.nombre as socio_nombre, b.nombre as beneficiario_nombre
    from public.renglones r
    join public.cuentas c on c.id = r.cuenta_id
    left join public.renglones_personas rp on rp.renglon_id = r.id
    left join public.socios s on s.id = rp.socio_id
    left join public.beneficiarios_retiros b on b.id = rp.beneficiario_retiro_id
    where r.asiento_id = ${asientoId}::uuid
    order by r.orden
  `);
}

async function comando(tx: TransaccionPrueba, operacion: string, datos: object, clave = randomUUID()) {
  const [fila] = await tx<{ respuesta: Record<string, unknown>; repetido: boolean }[]>`
    select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)
  `;
  return fila;
}

async function mutar(tx: TransaccionPrueba, firma: string, original: string, cambio: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, cambio));
}

async function llamarMcp(credencial: string, tool: string, args: Record<string, unknown>) {
  const req = new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${credencial}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: args },
    }),
  });
  const res = await mcp(req);
  const texto = await res.text();
  const linea = texto.split('\n').find((l) => l.startsWith('data: '));
  const json = linea ? JSON.parse(linea.slice(6)) : JSON.parse(texto);
  return { status: res.status, result: json.result };
}

test('Criterios 5, 7, 8 y 12: los 7 casos de base (Kiosco Inventado y Café Inventado SRL), reuso sin duplicar y mayor con persona', async () => {
  const hoy = hoyEnArgentina();
  const mes = hoy.slice(0, 7);

  // --- 1. Kiosco Inventado (unipersonal: Persona C titular, Persona D retira) ---
  const kiosco = await crearKioscoInventado();
  const cajaKiosco = await cuentaPorCodigo(kiosco.libroId, '1.1.01.01');
  const anticiposRubroK = await cuentaPorCodigo(kiosco.libroId, '1.1.05.07');
  const utilidadesRubroK = await cuentaPorCodigo(kiosco.libroId, '2.1.06.04');
  expect(anticiposRubroK).toMatchObject({ codigo: '1.1.05.07', imputable: false, moneda: null });
  expect(utilidadesRubroK).toMatchObject({ codigo: '2.1.06.04', imputable: false, moneda: null });

  const personasKiosco = await listarPersonasParaSalida(kiosco.actor, kiosco.libroId);
  expect(personasKiosco.tipo_negocio).toBe('persona_humana');
  const personaC = personasKiosco.personas.find((p) => p.es_titular)!;
  const personaD = personasKiosco.personas.find((p) => !p.es_titular && p.nombre === 'Persona D')!;
  expect(personaC.opciones).toEqual([]);
  expect(personaD.opciones.map((o) => o.etiqueta)).toEqual(['Retiro', 'Préstamo', 'Sueldo']);

  // Caso 1: Persona C (titular) retira $8.000,00 (sin pasar clasificacion)
  const a1 = await ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: kiosco.libroId,
    beneficiario_retiro_id: personaC.id,
    cuenta_medio_id: cajaKiosco.id,
    fecha: hoy,
    monto_centavos: '800000',
  });
  expect(await renglonesDeAsiento(String(a1.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '3.1.02.01', debe: '800000', haber: '0' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '800000' }),
  ]);

  // Caso 2: Persona D, Retiro $5.000,00 -> 3.1.02.50
  const a2 = await ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: kiosco.libroId,
    beneficiario_retiro_id: personaD.id,
    clasificacion: 'retiro',
    cuenta_medio_id: cajaKiosco.id,
    fecha: hoy,
    monto_centavos: '500000',
  });
  expect(await renglonesDeAsiento(String(a2.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '3.1.02.50', debe: '500000', haber: '0' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '500000' }),
  ]);

  // Caso 3: Persona D, Préstamo $5.000,00 -> 1.1.05.50
  const a3 = await ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: kiosco.libroId,
    beneficiario_retiro_id: personaD.id,
    clasificacion: 'prestamo',
    cuenta_medio_id: cajaKiosco.id,
    fecha: hoy,
    monto_centavos: '500000',
  });
  expect(await renglonesDeAsiento(String(a3.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '1.1.05.50', debe: '500000', haber: '0' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '500000' }),
  ]);

  // Reuso sin duplicar (criterio 7): segundo préstamo a Persona D reusa la misma 1.1.05.50
  const a3b = await ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: kiosco.libroId,
    beneficiario_retiro_id: personaD.id,
    clasificacion: 'prestamo',
    cuenta_medio_id: cajaKiosco.id,
    fecha: hoy,
    monto_centavos: '100000',
  });
  expect(a3b.cuenta_id).toBe(a3.cuenta_id);
  const subcuentasPrestamoD = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${kiosco.libroId}::uuid and codigo like '1.1.05.50%'
  `);
  expect(subcuentasPrestamoD).toHaveLength(1);

  // Caso 4: Persona D, Sueldo $5.000,00 -> 2.1.03.01 con Persona D en renglones_personas
  const a4 = await ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: kiosco.libroId,
    beneficiario_retiro_id: personaD.id,
    clasificacion: 'sueldo',
    cuenta_medio_id: cajaKiosco.id,
    fecha: hoy,
    monto_centavos: '500000',
  });
  expect(await renglonesDeAsiento(String(a4.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '2.1.03.01', debe: '500000', haber: '0', beneficiario_nombre: 'Persona D' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '500000', beneficiario_nombre: null }),
  ]);

  // --- 2. Café Inventado SRL (Persona A 60%, Persona B 40%) ---
  const cafe = await crearCafeInventadoSrl();
  const cajaCafe = await cuentaPorCodigo(cafe.libroId, '1.1.01.01');
  const bancoCafe = await cuentaPorCodigo(cafe.libroId, '1.1.01.03');
  const sueldosCafe = await cuentaPorCodigo(cafe.libroId, '2.1.03.01');

  const personasCafe = await listarPersonasParaSalida(cafe.actor, cafe.libroId);
  expect(personasCafe.tipo_negocio).toBe('persona_juridica');
  const personaA = personasCafe.personas.find((p) => p.nombre === 'Persona A')!;
  const personaB = personasCafe.personas.find((p) => p.nombre === 'Persona B')!;
  expect(personaA.opciones.map((o) => o.etiqueta)).toEqual([
    'Anticipo de utilidades/dividendos',
    'Préstamo',
    'Sueldo',
  ]);

  // Caso 5: Persona A, Anticipo $20.000,00 -> 1.1.05.07.50 / Banco
  const a5 = await ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: cafe.libroId,
    socio_id: personaA.id,
    clasificacion: 'anticipo_utilidades',
    cuenta_medio_id: bancoCafe.id,
    fecha: hoy,
    monto_centavos: '2000000',
  });
  expect(await renglonesDeAsiento(String(a5.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '1.1.05.07.50', debe: '2000000', haber: '0' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.03', debe: '0', haber: '2000000' }),
  ]);

  // Criterio 7: 1.1.05.07.50 y 2.1.06.04.50 creadas con socio_id ligado; segunda vez se reusan sin duplicar
  const a5b = await ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: cafe.libroId,
    socio_id: personaA.id,
    clasificacion: 'anticipo_utilidades',
    cuenta_medio_id: bancoCafe.id,
    fecha: hoy,
    monto_centavos: '100000',
  });
  expect(a5b.cuenta_id).toBe(a5.cuenta_id);
  const subcuentasSocioA = await conPostgres((bd) => bd<{ codigo: string; socio_id: string | null }[]>`
    select codigo, socio_id from public.cuentas
    where libro_id = ${cafe.libroId}::uuid and codigo in ('1.1.05.07.50', '2.1.06.04.50')
    order by codigo
  `);
  expect(subcuentasSocioA).toEqual([
    { codigo: '1.1.05.07.50', socio_id: personaA.id },
    { codigo: '2.1.06.04.50', socio_id: personaA.id },
  ]);

  // Caso 6: Persona B, Préstamo $5.000,00 -> 1.1.05.51 / Caja
  const a6 = await ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: cafe.libroId,
    socio_id: personaB.id,
    clasificacion: 'prestamo',
    cuenta_medio_id: cajaCafe.id,
    fecha: hoy,
    monto_centavos: '500000',
  });
  expect(await renglonesDeAsiento(String(a6.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '1.1.05.51', debe: '500000', haber: '0' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '500000' }),
  ]);

  // Caso 7: Persona B, Sueldo $5.000,00 -> 2.1.03.01 (Persona B) / Caja
  const a7 = await ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: cafe.libroId,
    socio_id: personaB.id,
    clasificacion: 'sueldo',
    cuenta_medio_id: cajaCafe.id,
    fecha: hoy,
    monto_centavos: '500000',
  });
  expect(await renglonesDeAsiento(String(a7.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '2.1.03.01', debe: '500000', haber: '0', socio_nombre: 'Persona B' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '500000', socio_nombre: null }),
  ]);

  // Criterio 12: mayor de Persona A (1.1.05.07.50) y mayor de 2.1.03.01 con persona por renglón
  const ctaAnticipoA = await cuentaPorCodigo(cafe.libroId, '1.1.05.07.50');
  const mayorAnticipoA = await consultarMayor(cafe.actor, cafe.libroId, ctaAnticipoA.id, mes);
  expect(mayorAnticipoA.debe_mes_centavos).toBe('2100000');

  const mayorSueldosCafe = await consultarMayor(cafe.actor, cafe.libroId, sueldosCafe.id, mes);
  expect(mayorSueldosCafe.dias.flatMap((d) => d.movimientos)).toEqual([
    expect.objectContaining({ debe_centavos: '500000', persona_nombre: 'Persona B' }),
  ]);

  const sueldosKiosco = await cuentaPorCodigo(kiosco.libroId, '2.1.03.01');
  const mayorSueldosKiosco = await consultarMayor(kiosco.actor, kiosco.libroId, sueldosKiosco.id, mes);
  expect(mayorSueldosKiosco.dias.flatMap((d) => d.movimientos)).toEqual([
    expect.objectContaining({ debe_centavos: '500000', persona_nombre: 'Persona D' }),
  ]);

  // Liquidación manual de sueldo (5.2.01 / 2.1.03.01 con persona) + reversa que propaga renglones_personas
  const ctaGastoSueldo = await cuentaPorCodigo(cafe.libroId, '5.2.01');
  const liq = await registrarAsiento(cafe.actor, randomUUID(), {
    libro_id: cafe.libroId,
    fecha: hoy,
    tipo: 'manual',
    motivo: 'Liquidación sueldo Persona B',
    renglones: [
      { cuenta_id: ctaGastoSueldo.id, debe: '5000,00', socio_id: personaB.id },
      { cuenta_id: sueldosCafe.id, haber: '5000,00', socio_id: personaB.id },
    ],
  });
  const revLiq = await ejecutarComando(cafe.actor, 'revertir_asiento', randomUUID(), {
    asiento_id: String(liq.id),
    fecha: hoy,
    motivo: 'Reversa liquidación sueldo Persona B',
  });
  expect(await renglonesDeAsiento(String(revLiq.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '5.2.01', haber: '500000', socio_nombre: 'Persona B' }),
    expect.objectContaining({ orden: 2, codigo: '2.1.03.01', debe: '500000', socio_nombre: 'Persona B' }),
  ]);
}, 45_000);

test('Criterio 6: Sociedad de hecho (Taller Inventado): anticipos de Persona E ($8.000) y Persona F ($12.000) sin alterar resultado del mes', async () => {
  const hoy = hoyEnArgentina();
  const mes = hoy.slice(0, 7);
  const taller = await crearTallerInventado();
  const caja = await cuentaPorCodigo(taller.libroId, '1.1.01.01');
  const personas = await listarPersonasParaSalida(taller.actor, taller.libroId);
  const personaE = personas.personas.find((p) => p.nombre === 'Persona E')!;
  const personaF = personas.personas.find((p) => p.nombre === 'Persona F')!;

  expect(personaE.opciones.map((o) => o.etiqueta)).toEqual([
    'Anticipo de utilidades/dividendos',
    'Préstamo',
    'Sueldo',
  ]);

  await ejecutarComando(taller.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: taller.libroId,
    socio_id: personaE.id,
    clasificacion: 'anticipo_utilidades',
    cuenta_medio_id: caja.id,
    fecha: hoy,
    monto_centavos: '800000',
  });
  await ejecutarComando(taller.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: taller.libroId,
    socio_id: personaF.id,
    clasificacion: 'anticipo_utilidades',
    cuenta_medio_id: caja.id,
    fecha: hoy,
    monto_centavos: '1200000',
  });

  const ctaE = await cuentaPorCodigo(taller.libroId, '1.1.05.07.50');
  const ctaF = await cuentaPorCodigo(taller.libroId, '1.1.05.07.51');
  const mayorE = await consultarMayor(taller.actor, taller.libroId, ctaE.id, mes);
  const mayorF = await consultarMayor(taller.actor, taller.libroId, ctaF.id, mes);
  expect(mayorE.saldo_final_centavos).toBe('800000');
  expect(mayorF.saldo_final_centavos).toBe('1200000');

  const resultado = await consultarResultadoMes(taller.actor, taller.libroId, mes);
  expect(resultado.resultado_centavos).toBe('0');
}, 45_000);

test('Criterios 8, 9, 10 y 11: rechazos del motor, G4 idempotencia, G2 período cerrado y controles negativos de BD/RLS', async () => {
  const hoy = hoyEnArgentina();
  const kiosco = await crearKioscoInventado();
  const cafe = await crearCafeInventadoSrl();
  const cajaK = await cuentaPorCodigo(kiosco.libroId, '1.1.01.01');
  const cajaC = await cuentaPorCodigo(cafe.libroId, '1.1.01.01');
  const sueldosK = await cuentaPorCodigo(kiosco.libroId, '2.1.03.01');
  const anticiposRubroK = await cuentaPorCodigo(kiosco.libroId, '1.1.05.07');
  const utilidadesRubroK = await cuentaPorCodigo(kiosco.libroId, '2.1.06.04');

  const personasK = await listarPersonasParaSalida(kiosco.actor, kiosco.libroId);
  const personaC = personasK.personas.find((p) => p.es_titular)!;
  const personaD = personasK.personas.find((p) => !p.es_titular)!;
  const personasC = await listarPersonasParaSalida(cafe.actor, cafe.libroId);
  const personaA = personasC.personas.find((p) => p.nombre === 'Persona A')!;

  // Criterio 9: Préstamo o Sueldo para el titular -> rechazo claro
  for (const opcion of ['prestamo', 'sueldo', 'anticipo_utilidades']) {
    await expect(
      ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
        libro_id: kiosco.libroId,
        beneficiario_retiro_id: personaC.id,
        clasificacion: opcion,
        cuenta_medio_id: cajaK.id,
        fecha: hoy,
        monto_centavos: '100000',
      }),
    ).rejects.toMatchObject({ codigo: 'entrada' });
  }

  // Criterio 9: sin opción o opción inexistente -> rechazo claro
  await expect(
    ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
      libro_id: kiosco.libroId,
      beneficiario_retiro_id: personaD.id,
      cuenta_medio_id: cajaK.id,
      fecha: hoy,
      monto_centavos: '100000',
    }),
  ).rejects.toMatchObject({ codigo: 'entrada' });

  await expect(
    ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), {
      libro_id: cafe.libroId,
      socio_id: personaA.id,
      clasificacion: 'inexistente',
      cuenta_medio_id: cajaC.id,
      fecha: hoy,
      monto_centavos: '100000',
    }),
  ).rejects.toMatchObject({ codigo: 'entrada' });

  // Criterio 8: anticipo en Kiosco Inventado -> rechazo y NO crea 1.1.05.07.NN
  await expect(
    ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
      libro_id: kiosco.libroId,
      beneficiario_retiro_id: personaD.id,
      clasificacion: 'anticipo_utilidades',
      cuenta_medio_id: cajaK.id,
      fecha: hoy,
      monto_centavos: '100000',
    }),
  ).rejects.toMatchObject({ codigo: 'entrada' });
  const subAnticiposK = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${kiosco.libroId}::uuid and codigo like '1.1.05.07.%'
  `);
  expect(subAnticiposK).toHaveLength(0);

  // Criterio 9: renglón directo en 1.1.05.07 o 2.1.06.04 -> rechazo
  for (const rubro of [anticiposRubroK, utilidadesRubroK]) {
    await expect(
      registrarAsiento(kiosco.actor, randomUUID(), {
        libro_id: kiosco.libroId,
        fecha: hoy,
        tipo: 'manual',
        motivo: 'Intento imputar rubro no imputable',
        renglones: [
          { cuenta_id: rubro.id, debe: '1000,00' },
          { cuenta_id: cajaK.id, haber: '1000,00' },
        ],
      }),
    ).rejects.toMatchObject({ codigo: 'entrada' });
  }

  // Control negativo: renglón directo en 2.1.03.01 sin persona -> rechazo
  await expect(
    registrarAsiento(kiosco.actor, randomUUID(), {
      libro_id: kiosco.libroId,
      fecha: hoy,
      tipo: 'manual',
      motivo: 'Sueldo sin persona',
      renglones: [
        { cuenta_id: sueldosK.id, debe: '1000,00' },
        { cuenta_id: cajaK.id, haber: '1000,00' },
      ],
    }),
  ).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringMatching(/2\.1\.03\.01.*persona/i) });

  // Criterio 10 (G4): misma clave de idempotencia registra un solo asiento
  const claveIdem = randomUUID();
  const primero = await ejecutarComando(kiosco.actor, 'registrar_salida_persona', claveIdem, {
    libro_id: kiosco.libroId,
    beneficiario_retiro_id: personaD.id,
    clasificacion: 'sueldo',
    cuenta_medio_id: cajaK.id,
    fecha: hoy,
    monto_centavos: '250000',
  });
  const repetido = await ejecutarComando(kiosco.actor, 'registrar_salida_persona', claveIdem, {
    libro_id: kiosco.libroId,
    beneficiario_retiro_id: personaD.id,
    clasificacion: 'sueldo',
    cuenta_medio_id: cajaK.id,
    fecha: hoy,
    monto_centavos: '250000',
  });
  expect(repetido.id).toBe(primero.id);

  // Inmutabilidad (solo altas) y RLS en public.renglones_personas (aprobación Cristian #7655360951)
  const [rp] = await conPostgres((bd) => bd<{ renglon_id: string }[]>`
    select rp.renglon_id
    from public.renglones_personas rp
    join public.renglones r on r.id = rp.renglon_id
    where r.asiento_id = ${String(primero.id)}::uuid
  `);
  await expect(
    conPostgres((bd) => bd`delete from public.renglones_personas where renglon_id = ${rp.renglon_id}::uuid`),
  ).rejects.toMatchObject({ constraint_name: 'renglones_personas_inmutables' });

  // G5 + control negativo RLS en renglones_personas: el usuario de Café SRL no ve renglones_personas de Kiosco
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, cafe.sesion.id, {});
    const visiblesConRls = await tx<{ renglon_id: string }[]>`
      select renglon_id from public.renglones_personas where libro_id = ${kiosco.libroId}::uuid
    `;
    expect(visiblesConRls).toHaveLength(0);
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.renglones_personas disable row level security`;
    await comoUsuarioSQL(tx, cafe.sesion.id, {});
    const visiblesSinRls = await tx<{ renglon_id: string }[]>`
      select renglon_id from public.renglones_personas where libro_id = ${kiosco.libroId}::uuid
    `;
    expect(visiblesSinRls.length).toBeGreaterThan(0);
  });

  // Control negativo en transacciones que se deshacen: con el trigger rechaza; sin el trigger se podría crear 1.1.05.07.50 en Kiosco
  await expect(
    conPostgres((bd) => bd`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${kiosco.libroId}::uuid, ${anticiposRubroK.id}::uuid, '1.1.05.07.50', 'Anticipo inválido', 'activo', 'deudora', 'ARS')
    `),
  ).rejects.toMatchObject({ constraint_name: 'utilidades_solo_en_sociedad' });

  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_utilidades_solo_sociedad`;
    await tx`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${kiosco.libroId}::uuid, ${anticiposRubroK.id}::uuid, '1.1.05.07.50', 'Anticipo sin resguardo', 'activo', 'deudora', 'ARS')
    `;
  });

  // Criterio 11 (G2): período cerrado rechaza registrar_salida_persona
  const prep = await prepararCierre(kiosco.actor, randomUUID(), {
    libro_id: kiosco.libroId,
    mes: hoy.slice(0, 7),
    resultado_control: 'ok',
  }) as { id: string };
  await aprobarCierre(kiosco.actor, randomUUID(), prep.id, {
    segundo_factor: kiosco.sesion.segundoFactor(),
  });
  await expect(
    ejecutarComando(kiosco.actor, 'registrar_salida_persona', randomUUID(), {
      libro_id: kiosco.libroId,
      beneficiario_retiro_id: personaD.id,
      clasificacion: 'retiro',
      cuenta_medio_id: cajaK.id,
      fecha: hoy,
      monto_centavos: '100000',
    }),
  ).rejects.toMatchObject({ codigo: 'conflicto' });
}, 45_000);

test('Criterio 4 (Bandeja y MCP · G7/G8): asignar salida a persona en bandeja y propuesta de IA por MCP pendiente hasta confirmación humana', async () => {
  const hoy = hoyEnArgentina();
  const cafe = await crearCafeInventadoSrl();
  const caja = await cuentaPorCodigo(cafe.libroId, '1.1.01.01');
  const personas = await listarPersonasParaSalida(cafe.actor, cafe.libroId);
  const personaA = personas.personas.find((p) => p.nombre === 'Persona A')!;
  const personaB = personas.personas.find((p) => p.nombre === 'Persona B')!;

  // 1) Bandeja: importar salida y asignarla a Persona B como Sueldo -> asienta en 2.1.03.01 con Persona B
  const [anio, mesNum, diaNum] = hoy.split('-');
  const csv = `fecha;concepto;importe\n${diaNum}/${mesNum}/${anio};Pago a Persona B;-5000,00\nfin;1;-5000,00\n`;
  await conEstado(
    importar(
      solicitud(cafe.sesion.token, `/libros/${cafe.libroId}/importaciones`, 'POST', {
        cuenta_id: caja.id,
        formato: 'csv_generico',
        nombre_archivo: 'caja-inventada.csv',
        contenido: csv,
      }),
      contexto(cafe.libroId),
    ),
    201,
  );
  const propuestasBandeja = await listarPropuestas(cafe.actor, cafe.libroId, 'pendiente');
  expect(propuestasBandeja).toHaveLength(1);

  const confirmadaBandeja = await ejecutarComando(cafe.actor, 'corregir_propuesta', randomUUID(), {
    propuesta_id: propuestasBandeja[0].id,
    socio_id: personaB.id,
    clasificacion_retiro: 'sueldo',
    confirmar: true,
  }) as unknown as { asientos: { asiento_id: string }[] };
  expect(await renglonesDeAsiento(confirmadaBandeja.asientos[0].asiento_id)).toEqual([
    expect.objectContaining({ orden: 1, codigo: '2.1.03.01', debe: '500000', haber: '0', socio_nombre: 'Persona B' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '500000' }),
  ]);

  // 2) MCP con actor IA real (G7/G8):
  const cred = await crearCredencialAsistente(cafe.actor, randomUUID(), {
    sujeto_id: cafe.sujetoId,
    nombre: 'Asistente Retiros 134',
    segundo_factor: cafe.sesion.segundoFactor(),
  }) as { token: string };

  // IA NO puede llamar a registrar_salida_persona (G8)
  const directoIa = await llamarMcp(cred.token, 'registrar_salida_persona', {
    sujeto_id: cafe.sujetoId,
    clave_idempotencia: randomUUID(),
    datos: {
      libro_id: cafe.libroId,
      socio_id: personaA.id,
      clasificacion: 'anticipo_utilidades',
      cuenta_medio_id: caja.id,
      fecha: hoy,
      monto_centavos: '2000000',
    },
  });
  expect(directoIa.result.isError).toBe(true);

  // IA SÍ puede proponer por proponer_salida_persona, con las mismas reglas (sin opción rechaza)
  const sinOpcionIa = await llamarMcp(cred.token, 'proponer_salida_persona', {
    sujeto_id: cafe.sujetoId,
    clave_idempotencia: randomUUID(),
    datos: {
      libro_id: cafe.libroId,
      socio_id: personaA.id,
      cuenta_medio_id: caja.id,
      fecha: hoy,
      monto_centavos: '2000000',
    },
  });
  expect(sinOpcionIa.result.isError).toBe(true);

  // IA propone Anticipo de Persona A -> queda pendiente sin asentar nada
  const propIa = await llamarMcp(cred.token, 'proponer_salida_persona', {
    sujeto_id: cafe.sujetoId,
    clave_idempotencia: randomUUID(),
    datos: {
      libro_id: cafe.libroId,
      socio_id: personaA.id,
      clasificacion: 'anticipo_utilidades',
      cuenta_medio_id: caja.id,
      fecha: hoy,
      monto_centavos: '2000000',
    },
  });
  expect(propIa.result.isError).toBeFalsy();
  const propuestaIaId = propIa.result.structuredContent.id as string;
  expect(propIa.result.structuredContent.estado).toBe('pendiente');

  // G8: proponer no muta el plan de cuentas; las subcuentas .50 se crean recién al confirmar la persona.
  const cuentasAntesDeConfirmar = await conPostgres((bd) => bd<{ codigo: string }[]>`
    select codigo from public.cuentas
    where libro_id = ${cafe.libroId}::uuid and codigo in ('1.1.05.07.50', '2.1.06.04.50') order by codigo`);
  expect(cuentasAntesDeConfirmar).toEqual([]);

  // La IA tampoco puede confirmar esa propuesta (G8)
  const confirmarIa = await llamarMcp(cred.token, 'confirmar_propuestas', {
    sujeto_id: cafe.sujetoId,
    clave_idempotencia: randomUUID(),
    datos: { libro_id: cafe.libroId, propuestas: [propuestaIaId] },
  });
  expect(confirmarIa.result.isError).toBe(true);

  // Confirma una persona -> recién ahí se asienta en 1.1.05.07.50
  const confirmadaPersona = await ejecutarComando(cafe.actor, 'confirmar_propuestas', randomUUID(), {
    libro_id: cafe.libroId,
    propuestas: [propuestaIaId],
  }) as unknown as { asientos: { asiento_id: string }[] };
  expect(await renglonesDeAsiento(confirmadaPersona.asientos[0].asiento_id)).toEqual([
    expect.objectContaining({ orden: 1, codigo: '1.1.05.07.50', debe: '2000000', haber: '0' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', debe: '0', haber: '2000000' }),
  ]);
  const cuentasDespuesDeConfirmar = await conPostgres((bd) => bd<{ codigo: string; socio_id: string | null }[]>`
    select codigo, socio_id from public.cuentas
    where libro_id = ${cafe.libroId}::uuid and codigo in ('1.1.05.07.50', '2.1.06.04.50') order by codigo`);
  expect(cuentasDespuesDeConfirmar).toEqual([
    { codigo: '1.1.05.07.50', socio_id: personaA.id },
    { codigo: '2.1.06.04.50', socio_id: personaA.id },
  ]);
}, 45_000);

test('Bloqueo B2: cuentas propias bajo 1.1.05 (.70+) y préstamos a personas (.50+) conviven sin colisionar', async () => {
  const hoy = hoyEnArgentina();
  const cafe = await crearCafeInventadoSrl();
  const caja = await cuentaPorCodigo(cafe.libroId, '1.1.01.01');
  const rubro = await cuentaPorCodigo(cafe.libroId, '1.1.05');
  const personas = await listarPersonasParaSalida(cafe.actor, cafe.libroId);
  const personaA = personas.personas.find((p) => p.nombre === 'Persona A')!;

  const clave = randomUUID();
  const propia = await ejecutarComando(cafe.actor, 'crear_cuenta', clave, {
    cuenta_id: rubro.id, nombre: 'Crédito propio inventado',
  });
  expect(propia).toMatchObject({ codigo: '1.1.05.70' });
  expect(await ejecutarComando(cafe.actor, 'crear_cuenta', clave, {
    cuenta_id: rubro.id, nombre: 'Crédito propio inventado',
  })).toEqual(propia);

  const prestamo = await ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), {
    libro_id: cafe.libroId, socio_id: personaA.id, clasificacion: 'prestamo',
    cuenta_medio_id: caja.id, fecha: hoy, monto_centavos: '500000',
  });
  expect(await renglonesDeAsiento(String(prestamo.id))).toEqual([
    expect.objectContaining({ orden: 1, codigo: '1.1.05.50', debe: '500000' }),
    expect.objectContaining({ orden: 2, codigo: '1.1.01.01', haber: '500000' }),
  ]);
  const otra = await ejecutarComando(cafe.actor, 'crear_cuenta', randomUUID(), {
    cuenta_id: rubro.id, nombre: 'Otra propia inventada',
  });
  expect(otra).toMatchObject({ codigo: '1.1.05.71' });

  // Control negativo en un libro nuevo: sin el piso .70, la cuenta propia toma .50 y el préstamo a Persona A (orden 1) choca con el código único.
  const cafeNegativo = await crearCafeInventadoSrl();
  const cajaNegativa = await cuentaPorCodigo(cafeNegativo.libroId, '1.1.01.01');
  const rubroNegativo = await cuentaPorCodigo(cafeNegativo.libroId, '1.1.05');
  const personaNegativa = (await listarPersonasParaSalida(cafeNegativo.actor, cafeNegativo.libroId))
    .personas.find((p) => p.nombre === 'Persona A')!;
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.siguiente_codigo(public.cuentas)',
      "v_piso := case when v_plan_libro = 'negocio' and p_padre.rol = 'otros_creditos' then 69 else 49 end;",
      'v_piso := 49;');
    await comoUsuarioSQL(tx, cafeNegativo.sesion.id, { actor_tipo: 'persona', canal: 'app' });
    const choca = await tx.savepoint((sp) => comando(sp, 'crear_cuenta', {
      cuenta_id: rubroNegativo.id, nombre: 'Crédito sin piso',
    })).catch((error: unknown) => error);
    expect(choca).toMatchObject({ respuesta: { codigo: '1.1.05.50' } });
    const prestamoSinPiso = await tx.savepoint((sp) => comando(sp, 'registrar_salida_persona', {
      libro_id: cafeNegativo.libroId, socio_id: personaNegativa.id, clasificacion: 'prestamo',
      cuenta_medio_id: cajaNegativa.id, fecha: hoy, monto_centavos: '500000',
    })).catch((error: unknown) => error);
    expect(prestamoSinPiso).toMatchObject({ code: '23505', constraint_name: 'cuentas_libro_id_codigo_key' });
  });
}, 45_000);

test('Bloqueo B3: registrar y proponer salida a persona rechazan cuentas de resultado como medio de pago', async () => {
  const hoy = hoyEnArgentina();
  const cafe = await crearCafeInventadoSrl();
  const ventas = await cuentaPorCodigo(cafe.libroId, '4.1.01');
  const personas = await listarPersonasParaSalida(cafe.actor, cafe.libroId);
  const personaA = personas.personas.find((p) => p.nombre === 'Persona A')!;
  const datos = {
    libro_id: cafe.libroId, socio_id: personaA.id, clasificacion: 'prestamo',
    fecha: hoy, monto_centavos: '300000', cuenta_medio_id: ventas.id,
  };
  await expect(ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), datos))
    .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringMatching(/medio de pago/i) });
  await expect(ejecutarComando(cafe.actor, 'proponer_salida_persona', randomUUID(), datos))
    .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringMatching(/medio de pago/i) });
  expect(await conPostgres((bd) => bd<{ n: string }[]>`
    select count(*)::text as n from public.propuestas where libro_id = ${cafe.libroId}`)).toEqual([{ n: '0' }]);

  // Control negativo: sin el filtro de medio de pago, ambas funciones aceptan Ventas (4.1.01).
  const filtroMedio = "and tipo = 'activo' and moneda = v_libro.moneda_base\n    and (\n      codigo ~ '^1\\.1\\.01\\.(01|02|03|04)(\\.|$)'\n      or rol in ('caja', 'caja_admin', 'bancos_plataformas')\n    )";
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.registrar_salida_persona(jsonb,text,text)', filtroMedio, 'and moneda = v_libro.moneda_base');
    await mutar(tx, 'finperz_privado.proponer_salida_persona(jsonb,text,text)', filtroMedio, 'and moneda = v_libro.moneda_base');
    await comoUsuarioSQL(tx, cafe.sesion.id, { actor_tipo: 'persona', canal: 'app' });
    const registra = await comando(tx, 'registrar_salida_persona', datos);
    const renglones = await tx<{ orden: number; codigo: string; debe: string; haber: string }[]>`
      select r.orden, c.codigo, r.debe::text as debe, r.haber::text as haber
      from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${String(registra.respuesta.id)}::uuid order by r.orden`;
    expect(renglones).toEqual([
      expect.objectContaining({ orden: 1, codigo: '1.1.05.50', debe: '300000' }),
      expect.objectContaining({ orden: 2, codigo: '4.1.01', haber: '300000' }),
    ]);
    const propone = await comando(tx, 'proponer_salida_persona', datos);
    expect(propone.respuesta).toMatchObject({ estado: 'pendiente' });
  });
}, 45_000);

test('Bloqueo B4: borrar la subcuenta vacía de utilidades a pagar deja el rubro no imputable y sin moneda', async () => {
  const hoy = hoyEnArgentina();
  const cafe = await crearCafeInventadoSrl();
  const banco = await cuentaPorCodigo(cafe.libroId, '1.1.01.03');
  const personas = await listarPersonasParaSalida(cafe.actor, cafe.libroId);
  const personaA = personas.personas.find((p) => p.nombre === 'Persona A')!;
  const datos = {
    libro_id: cafe.libroId, socio_id: personaA.id, clasificacion: 'anticipo_utilidades',
    cuenta_medio_id: banco.id, fecha: hoy, monto_centavos: '2000000',
  };
  await ejecutarComando(cafe.actor, 'registrar_salida_persona', randomUUID(), datos);
  const utilidades = await cuentaPorCodigo(cafe.libroId, '2.1.06.04.50');
  expect(utilidades).toMatchObject({ codigo: '2.1.06.04.50', imputable: true, moneda: 'ARS' });

  await ejecutarComando(cafe.actor, 'borrar_cuenta', randomUUID(), {
    libro_id: cafe.libroId, cuenta_id: utilidades.id,
  });
  expect(await cuentaPorCodigo(cafe.libroId, '2.1.06.04.50')).toBeUndefined();
  expect(await cuentaPorCodigo(cafe.libroId, '2.1.06.04')).toMatchObject({ imputable: false, moneda: null });

  // Control negativo: con la protección anterior, borrar la última hija vuelve a poner moneda en el rubro y viola cuentas_moneda_imputable.
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.actualizar_hijas_cuenta()',
      "and coalesce(padre.rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar')",
      'and (padre.rol is null or true)');
    await comoUsuarioSQL(tx, cafe.sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await comando(tx, 'registrar_salida_persona', { ...datos, monto_centavos: '100000' });
    const [nueva] = await tx<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${cafe.libroId} and codigo = '2.1.06.04.50'`;
    const error = await tx.savepoint((sp) => comando(sp, 'borrar_cuenta', {
      libro_id: cafe.libroId, cuenta_id: nueva.id,
    })).catch((fallo: unknown) => fallo);
    expect(error).toMatchObject({ code: '23514', constraint_name: 'cuentas_moneda_imputable' });
  });
}, 45_000);

test('Bloqueo B5 (G5/G8): usuario con solo ver no puede proponer salida a persona y proponer no crea subcuentas', async () => {
  const hoy = hoyEnArgentina();
  const cafe = await crearCafeInventadoSrl();
  const caja = await cuentaPorCodigo(cafe.libroId, '1.1.01.01');
  const personas = await listarPersonasParaSalida(cafe.actor, cafe.libroId);
  const personaA = personas.personas.find((p) => p.nombre === 'Persona A')!;
  const personaB = personas.personas.find((p) => p.nombre === 'Persona B')!;
  const lector = await entrar(`lector134-${randomUUID().slice(0, 8)}@ejemplo.test`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${cafe.sujetoId}, ${lector.id}, 'lectura', array['ver'])`;
  });
  const actorLector = await UsuarioAutenticado.desdeToken(lector.token, 'app');
  const datos = {
    libro_id: cafe.libroId, socio_id: personaA.id, clasificacion: 'anticipo_utilidades',
    cuenta_medio_id: caja.id, fecha: hoy, monto_centavos: '2000000',
  };

  await expect(ejecutarComando(actorLector, 'proponer_salida_persona', randomUUID(), datos))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  expect(await conPostgres((bd) => bd<{ propuestas: string; cuentas: string }[]>`
    select (select count(*)::text from public.propuestas where libro_id = ${cafe.libroId}) as propuestas,
           (select count(*)::text from public.cuentas where libro_id = ${cafe.libroId} and codigo like '1.1.05.07.%') as cuentas`))
    .toEqual([{ propuestas: '0', cuentas: '0' }]);

  const propia = await ejecutarComando(cafe.actor, 'proponer_salida_persona', randomUUID(), datos) as { id: string; estado: string };
  expect(propia.estado).toBe('pendiente');
  expect(await conPostgres((bd) => bd<{ codigo: string }[]>`
    select codigo from public.cuentas where libro_id = ${cafe.libroId} and codigo like '1.1.05.07.%'`)).toEqual([]);
  await ejecutarComando(cafe.actor, 'confirmar_propuestas', randomUUID(), {
    libro_id: cafe.libroId, propuestas: [propia.id],
  });
  expect(await conPostgres((bd) => bd<{ codigo: string }[]>`
    select codigo from public.cuentas
    where libro_id = ${cafe.libroId} and codigo in ('1.1.05.07.50', '2.1.06.04.50') order by codigo`))
    .toEqual([{ codigo: '1.1.05.07.50' }, { codigo: '2.1.06.04.50' }]);

  // Control negativo de G5: si proponer_salida_persona no exige confirmar_propuestas, el lector solo ver propone.
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.proponer_salida_persona(jsonb,text,text)',
      'perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);', '');
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'app' });
    const respuesta = await comando(tx, 'proponer_salida_persona', datos);
    expect(respuesta.respuesta).toMatchObject({ estado: 'pendiente' });
  });
  // Control negativo de G8: si se resuelve con creación al proponer, aparece la subcuenta .51 de Persona B antes de confirmar.
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.proponer_salida_persona(jsonb,text,text)',
      'finperz_privado.resolver_salida_persona(v_libro_id, v_socio_id, v_benef_id, v_clas, false)',
      'finperz_privado.resolver_salida_persona(v_libro_id, v_socio_id, v_benef_id, v_clas, true)');
    await comoUsuarioSQL(tx, cafe.sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await comando(tx, 'proponer_salida_persona', { ...datos, socio_id: personaB.id, monto_centavos: '100000' });
    await tx`reset role`;
    expect(await tx<{ codigo: string }[]>`
      select codigo from public.cuentas
      where libro_id = ${cafe.libroId} and codigo in ('1.1.05.07.51', '2.1.06.04.51') order by codigo`)
      .toEqual([{ codigo: '1.1.05.07.51' }, { codigo: '2.1.06.04.51' }]);
  });
}, 45_000);
