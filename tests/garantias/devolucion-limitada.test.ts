// #401-B · Aviso de devolución limitada en «Mis finanzas»: motor y dos negocios del mismo titular. Datos inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { consultarMisFinanzas, ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres } from '../../packages/db/test/postgres';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Respuesta = Record<string, string>;
const $ = (pesos: number) => String(pesos * 100);
const CAJA = '1.1.01.01', PROVEEDORES = '2.1.01.01', CAPITAL = '3.1.01', VENTAS = '4.1.01';
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-401b-${randomUUID()}@example.com`, true);
  const p = { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  return p;
}
const operar = (p: Persona, op: Operacion, datos: object) => ejecutarComando(p.actor, op, randomUUID(), datos) as Promise<Respuesta>;

async function crearNegocio(p: Persona, nombre: string) {
  const { libro_id, sujeto_id } = await operar(p, 'responder_negocio', {
    nombre, lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' },
  });
  await operar(p, 'guardar_estructura', { sujeto_id, estructura: ESTRUCTURA });
  await operar(p, 'guardar_mapa_cobro', { libro_id });
  await conPostgres((bd) => bd`update public.condiciones_fiscales f set desde = '2026-09-10' from public.sujetos s
    where s.id = ${sujeto_id} and f.contribuyente_id = s.contribuyente_id`);
  await operar(p, 'guardar_stock_inicial', { libro_id, modo: 'despues' });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro_id}`);
  return { libro: libro_id, sujeto: sujeto_id, cuenta: (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id };
}
type Negocio = Awaited<ReturnType<typeof crearNegocio>>;

async function crearNegocioExtra(p: Persona, nombre: string, cuit: string) {
  const r = await operar(p, 'crear_sujeto', { nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'C', desde: '2026-09-10' });
  const sujeto_id = r.id ?? r.sujeto_id;
  const [{ libro_id }] = await conPostgres((bd) => bd<{ libro_id: string }[]>`
    select id as libro_id from public.libros where sujeto_id = ${sujeto_id} and nombre = 'Negocio'`);
  await conPostgres((bd) => bd`update public.sujetos set tipo_negocio = 'gastronomia' where id = ${sujeto_id}`);
  await operar(p, 'cargar_plan_gastronomia', { libro_id });
  await conPostgres((bd) => bd`insert into public.estructuras_negocio (sujeto_id, cuestionario_id, negocio_configurado)
    values (${sujeto_id}, ${p.sesion.id}, true)
    on conflict (sujeto_id) do update set cuestionario_id = excluded.cuestionario_id, negocio_configurado = true`);
  await operar(p, 'guardar_estructura', { sujeto_id, estructura: ESTRUCTURA });
  await operar(p, 'guardar_mapa_cobro', { libro_id });
  await operar(p, 'guardar_stock_inicial', { libro_id, modo: 'despues' });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro_id}`);
  return { libro: libro_id, sujeto: sujeto_id, cuenta: (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id };
}

const abrir = (p: Persona, n: Negocio, proveedores = 270_000) => operar(p, 'abrir_libro', {
  libro_id: n.libro, fecha_arranque: '2026-09-16', confirma_condicion_desde_arranque: true,
  saldos: [{ fila: 'caja', centavos: $(200_000) }], otras: [{ cuenta_codigo: PROVEEDORES, centavos: $(proveedores) }],
});
const aporte = (p: Persona, n: Negocio, pesos: number) => operar(p, 'registrar_operacion_vinculada', {
  tipo: 'aporte', negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), fecha: '2026-09-17', monto_centavos: $(pesos),
});
const venta = (p: Persona, n: Negocio, pesos: number) => operar(p, 'registrar_asiento', {
  libro_id: n.libro, fecha: hoyEnArgentina(), tipo: 'manual', motivo: 'Venta inventada',
  renglones: [{ cuenta_id: n.cuenta(CAJA), debe: $(pesos) }, { cuenta_id: n.cuenta(VENTAS), haber: $(pesos) }],
});
const retiro = (p: Persona, n: Negocio, ganancia: number, devolucion: number) => operar(p, 'registrar_operacion_vinculada', {
  tipo: 'retiro', negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), fecha: hoyEnArgentina(),
  monto_centavos: $(ganancia + devolucion), monto_ganancia_centavos: $(ganancia), monto_devolucion_centavos: $(devolucion),
});

const bajaCapital = (p: Persona, n: Negocio, pesos: number) => operar(p, 'registrar_asiento', {
  libro_id: n.libro, fecha: hoyEnArgentina(), tipo: 'manual', motivo: 'Baja inventada en Capital',
  renglones: [{ cuenta_id: n.cuenta(CAPITAL), debe: $(pesos) }, { cuenta_id: n.cuenta(CAJA), haber: $(pesos) }],
});
async function inicializarPersonal(p: Persona) {
  await operar(p, 'inicializar_mis_finanzas', {});
}
async function efectivoPersonal(p: Persona) {
  return (await conPostgres((bd) => bd<{ id: string }[]>`
    select c.id from public.cuentas c join public.libros l on l.id = c.libro_id
    join public.sujetos s on s.id = l.sujeto_id
    where s.titular_id = ${p.sesion.id} and l.plan = 'personal' and c.rol = 'efectivo_personal' limit 1`))[0].id;
}
function formatearPesos(centavos: string) {
  const negativo = centavos.startsWith('-');
  const valor = BigInt(centavos.replace('-', ''));
  const entero = (valor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}${entero},${(valor % 100n).toString().padStart(2, '0')}`;
}
function mensajeAviso(aviso: { puestos_centavos: string; hasta_centavos: string }) {
  return aviso.hasta_centavos === '0'
    ? `Te quedan puestos $ ${formatearPesos(aviso.puestos_centavos)}. Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.`
    : `Te quedan puestos $ ${formatearPesos(aviso.puestos_centavos)}. Hoy podés pedir hasta $ ${formatearPesos(aviso.hasta_centavos)} porque el negocio arrancó debiendo más de lo que tenía.`;
}
async function rechazoCoincideConAviso(p: Persona, estado: Awaited<ReturnType<typeof consultarMisFinanzas>>, propuestaId: string, devolucion: number) {
  const prop = estado.propuestas_pendientes.find((x) => x.id === propuestaId)!;
  expect(prop.aviso_devolucion).not.toBeNull();
  await expect(ejecutarComando(p.actor, 'confirmar_propuesta_personal', randomUUID(), {
    libro_id: estado.libro_id, propuesta_id: prop.id, cuenta_personal_id: await efectivoPersonal(p),
    monto_ganancia_centavos: '0', monto_devolucion_centavos: $(devolucion),
  })).rejects.toThrow(mensajeAviso(prop.aviso_devolucion!));
}

beforeAll(async () => { await prepararMotor(); }, 60_000);
afterAll(liberarMotor);

test('#401-B motor · estados 1 y 2: suma la devolución pendiente, coincide con el rechazo del servidor y permite confirmar', async () => {
  // Estado 1: apertura −70.000, aporte 40.000, venta 10.000 y retiro pendiente solo de ganancia.
  const p1 = await nueva('estado1');
  const n1 = await crearNegocio(p1, 'Café Ejemplo');
  await abrir(p1, n1);
  await aporte(p1, n1, 40_000);
  await inicializarPersonal(p1);
  await venta(p1, n1, 10_000);
  const r1 = await retiro(p1, n1, 10_000, 0);
  const e1 = await consultarMisFinanzas(p1.actor);
  const prop1 = e1.propuestas_pendientes.find((x) => x.id === r1.propuesta_personal_id)!;
  expect(prop1.aviso_devolucion).toEqual({ puestos_centavos: $(40_000), hasta_centavos: '0' });
  const efectivo1 = (await conPostgres((bd) => bd<{ id: string }[]>`
    select c.id from public.cuentas c join public.libros l on l.id = c.libro_id
    join public.sujetos s on s.id = l.sujeto_id
    where s.titular_id = ${p1.sesion.id} and l.plan = 'personal' and c.rol = 'efectivo_personal' limit 1`))[0].id;
  await expect(ejecutarComando(p1.actor, 'confirmar_propuesta_personal', randomUUID(), {
    libro_id: e1.libro_id, propuesta_id: prop1.id, cuenta_personal_id: efectivo1,
    monto_ganancia_centavos: $(9_999), monto_devolucion_centavos: $(1),
  })).rejects.toThrow('Te quedan puestos $ 40.000,00. Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.');
  await ejecutarComando(p1.actor, 'confirmar_propuesta_personal', randomUUID(), {
    libro_id: e1.libro_id, propuesta_id: prop1.id, cuenta_personal_id: efectivo1,
    monto_ganancia_centavos: $(10_000), monto_devolucion_centavos: '0',
  });
  expect((await consultarMisFinanzas(p1.actor)).propuestas_pendientes).toHaveLength(0);

  // Estado 2: apertura −70.000, aporte 100.000, venta 20.000 y retiro pendiente 50.000 (20.000 + 30.000).
  const p2 = await nueva('estado2');
  const n2 = await crearNegocio(p2, 'Café Ejemplo Dos');
  await abrir(p2, n2);
  await aporte(p2, n2, 100_000);
  await inicializarPersonal(p2);
  await venta(p2, n2, 20_000);
  const r2 = await retiro(p2, n2, 20_000, 30_000);
  const e2 = await consultarMisFinanzas(p2.actor);
  const prop2 = e2.propuestas_pendientes.find((x) => x.id === r2.propuesta_personal_id)!;
  // A mano: la base ya descuenta 30.000 de la devolución pendiente; el motor la suma de vuelta a lo puesto y al tope.
  expect(prop2.aviso_devolucion).toEqual({ puestos_centavos: $(100_000), hasta_centavos: $(30_000) });
  expect(e2.negocios_vinculados.find((n) => n.libro_id === n2.libro)).toMatchObject({
    inversion_puesta_centavos: $(70_000), inversion_disponible_centavos: '0',
  });
  const efectivo2 = (await conPostgres((bd) => bd<{ id: string }[]>`
    select c.id from public.cuentas c join public.libros l on l.id = c.libro_id
    join public.sujetos s on s.id = l.sujeto_id
    where s.titular_id = ${p2.sesion.id} and l.plan = 'personal' and c.rol = 'efectivo_personal' limit 1`))[0].id;
  await expect(ejecutarComando(p2.actor, 'confirmar_propuesta_personal', randomUUID(), {
    libro_id: e2.libro_id, propuesta_id: prop2.id, cuenta_personal_id: efectivo2,
    monto_ganancia_centavos: $(19_999), monto_devolucion_centavos: $(30_001),
  })).rejects.toThrow('Te quedan puestos $ 100.000,00. Hoy podés pedir hasta $ 30.000,00 porque el negocio arrancó debiendo más de lo que tenía.');
  await ejecutarComando(p2.actor, 'confirmar_propuesta_personal', randomUUID(), {
    libro_id: e2.libro_id, propuesta_id: prop2.id, cuenta_personal_id: efectivo2,
    monto_ganancia_centavos: $(20_000), monto_devolucion_centavos: $(30_000),
  });
  expect((await consultarMisFinanzas(p2.actor)).propuestas_pendientes).toHaveLength(0);
}, 120_000);

test('#401-B motor · apertura positiva: sin aviso', async () => {
  const p = await nueva('positiva');
  const n = await crearNegocio(p, 'Café Positivo');
  await abrir(p, n, 0); // Caja 200.000 y sin proveedores: capital positivo.
  await inicializarPersonal(p);
  await venta(p, n, 5_000);
  const r = await retiro(p, n, 5_000, 15_000);
  const estado = await consultarMisFinanzas(p.actor);
  const prop = estado.propuestas_pendientes.find((x) => x.id === r.propuesta_personal_id)!;
  expect(prop.aviso_devolucion).toBeNull();
}, 60_000);

test('#401-B motor · si lo que limita es el saldo de «Mis finanzas»: sin aviso y rechazo común', async () => {
  const p = await nueva('saldo');
  const n = await crearNegocio(p, 'Café Saldo Personal');
  await abrir(p, n);
  await inicializarPersonal(p);
  // Carga manual en Capital del negocio: el negocio queda con 100.000 puestos (90.000 informados porque
  // ya descuenta la devolución pendiente de 10.000) y 30.000 disponibles, pero la inversión espejada
  // en «Mis finanzas» sigue en 0.
  await operar(p, 'registrar_asiento', {
    libro_id: n.libro, fecha: hoyEnArgentina(), tipo: 'manual', motivo: 'Carga inventada en Capital',
    renglones: [{ cuenta_id: n.cuenta(CAJA), debe: $(100_000) }, { cuenta_id: n.cuenta(CAPITAL), haber: $(100_000) }],
  });
  const contador = await nueva('contador');
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
    values (${n.sujeto}, ${contador.sesion.id}, 'profesional', 'contador', ${['ver', 'confirmar_propuestas']})`);
  // El contador registra un retiro solo de devolución sin cuenta personal: al registrarlo mira solo el negocio.
  await operar(contador, 'registrar_operacion_vinculada', {
    tipo: 'retiro', negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), fecha: hoyEnArgentina(),
    monto_centavos: $(10_000), monto_ganancia_centavos: '0', monto_devolucion_centavos: $(10_000),
  });
  const estado = await consultarMisFinanzas(p.actor);
  expect(estado.negocios_vinculados.find((x) => x.libro_id === n.libro)).toMatchObject({
    inversion_puesta_centavos: $(90_000), inversion_disponible_centavos: '0', inversion_personal_centavos: '0',
  });
  const prop = estado.propuestas_pendientes.find((x) => x.tipo_movimiento === 'retiro_espejo')!;
  expect(prop.aviso_devolucion).toBeNull();
  const efectivo = (await conPostgres((bd) => bd<{ id: string }[]>`
    select c.id from public.cuentas c join public.libros l on l.id = c.libro_id
    join public.sujetos s on s.id = l.sujeto_id
    where s.titular_id = ${p.sesion.id} and l.plan = 'personal' and c.rol = 'efectivo_personal' limit 1`))[0].id;
  await expect(ejecutarComando(p.actor, 'confirmar_propuesta_personal', randomUUID(), {
    libro_id: estado.libro_id, propuesta_id: prop.id, cuenta_personal_id: efectivo,
    monto_ganancia_centavos: '0', monto_devolucion_centavos: $(10_000),
  })).rejects.toThrow('La devolución supera tu inversión disponible ($ 0,00): la inversión no puede quedar negativa.');
}, 120_000);

test('#401-B motor · baja manual en Capital: el aviso coincide con el rechazo del servidor', async () => {
  for (const [baja, puestos, hasta] of [
    [5_000, $(95_000), $(25_000)],
    [35_000, $(65_000), '0'],
    [75_000, $(25_000), '0'],
  ] as const) {
    const p = await nueva(`baja-${baja}`);
    const n = await crearNegocio(p, `Café Baja ${baja}`);
    await abrir(p, n);
    await aporte(p, n, 100_000);
    await inicializarPersonal(p);
    const r = await retiro(p, n, 0, 30_000);
    await bajaCapital(p, n, baja);
    const estado = await consultarMisFinanzas(p.actor);
    const prop = estado.propuestas_pendientes.find((x) => x.id === r.propuesta_personal_id)!;
    expect(prop.aviso_devolucion).toEqual({ puestos_centavos: puestos, hasta_centavos: hasta });
    await rechazoCoincideConAviso(p, estado, prop.id, 30_000);
  }
}, 180_000);

test('#401-B motor · dos retiros pendientes del mismo negocio: aviso y rechazo coinciden sin y con recorte', async () => {
  for (const [baja, puestos, hasta] of [
    [5_000, $(80_000), $(10_000)],
    [20_000, $(65_000), '0'],
  ] as const) {
    const p = await nueva(`dos-pend-${baja}`);
    const n = await crearNegocio(p, `Café Dos Pendientes ${baja}`);
    await abrir(p, n);
    await aporte(p, n, 100_000);
    await inicializarPersonal(p);
    const r1 = await retiro(p, n, 0, 15_000);
    const r2 = await retiro(p, n, 0, 15_000);
    await bajaCapital(p, n, baja);
    const estado = await consultarMisFinanzas(p.actor);
    for (const id of [r1.propuesta_personal_id, r2.propuesta_personal_id]) {
      const prop = estado.propuestas_pendientes.find((x) => x.id === id)!;
      expect(prop.aviso_devolucion).toEqual({ puestos_centavos: puestos, hasta_centavos: hasta });
      await rechazoCoincideConAviso(p, estado, prop.id, 15_000);
    }
  }
}, 180_000);

test('#401-B motor · dos negocios del mismo titular: cada retiro pendiente usa los números de su negocio', async () => {
  const p = await nueva('dos');
  const nA = await crearNegocio(p, 'Café Ejemplo Alfa');
  const nB = await crearNegocioExtra(p, 'Café Ejemplo Beta', '27444444458');
  await abrir(p, nA);
  await abrir(p, nB);
  await aporte(p, nA, 100_000);
  await aporte(p, nB, 40_000);
  await inicializarPersonal(p);
  await venta(p, nA, 20_000);
  await venta(p, nB, 10_000);
  const rA = await retiro(p, nA, 20_000, 30_000);
  const rB = await retiro(p, nB, 10_000, 0);
  const estado = await consultarMisFinanzas(p.actor);
  expect(estado.propuestas_pendientes).toHaveLength(2);
  expect(estado.propuestas_pendientes.find((x) => x.id === rA.propuesta_personal_id)?.aviso_devolucion)
    .toEqual({ puestos_centavos: $(100_000), hasta_centavos: $(30_000) });
  expect(estado.propuestas_pendientes.find((x) => x.id === rB.propuesta_personal_id)?.aviso_devolucion)
    .toEqual({ puestos_centavos: $(40_000), hasta_centavos: '0' });
}, 120_000);
