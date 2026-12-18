// Reversa de apertura · Parte 2/3: reversa de operación incluida_en_apertura (B1, B3, B4, B5).
// Datos inventados. Todo corre contra la base local de prueba.

import { randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { comoUsuario, sql } from '../../packages/db/src';
import { conPostgres } from '../../packages/db/test/postgres';
import { consultarSujeto, ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src';
import { comoUsuarioSQL, conEstado, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

const ERROR_REVERSA = 'No se pudo completar la reversa. Avisale al titular del negocio.';
const ERROR_P1 = 'No se puede revertir manualmente este asiento sobre una cuenta vinculada a un negocio.';
const tipos = ['aporte', 'retiro', 'prestamo_a_negocio', 'devolucion_prestamo_a_negocio', 'prestamo_de_negocio', 'devolucion_prestamo_de_negocio'] as const;

let contadorSesion: Sesion;
let contadorActor: UsuarioAutenticado;

async function hoyArgentina(): Promise<string> {
  const [fila] = await conPostgres((bd) => bd<{ hoy: string }[]>`
    select finperz_privado.hoy_en_argentina()::text as hoy
  `);
  return fila.hoy;
}

async function nuevaPersona(prefijo: string) {
  const correo = `${prefijo}-${randomUUID().slice(0, 8)}@ejemplo.test`;
  const sesion = await entrar(correo, true);
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  return { sesion, actor };
}

type Negocio = {
  sujetoId: string;
  libroId: string;
  cajaId: string;
  capitalId: string;
  ventasId: string;
  deudasSociosId: string;
  sociosId: string;
};

async function crearNegocio(
  sesion: Sesion, actor: UsuarioAutenticado, nombre: string, cuit: string,
): Promise<Negocio> {
  const neg = await conEstado(crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'C', desde: '2026-01-01',
  })), 201);
  const suj = (await consultarSujeto(actor, neg.id, null)) as unknown as {
    libros: { id: string; nombre: string }[];
  };
  const libroId = suj.libros.find((l) => l.nombre === 'Negocio')!.id;
  await ejecutarComando(actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libroId });
  await conPostgres(async (bd) => {
    await bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libroId}::uuid`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${neg.id}::uuid, ${contadorSesion.id}::uuid, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
  });
  const [ctas] = await conPostgres((bd) => bd<{
    caja_id: string; capital_id: string; ventas_id: string; deudas_socios_id: string; socios_id: string;
  }[]>`
    select
      (select id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'caja') as caja_id,
      (select id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'capital') as capital_id,
      (select id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'ventas_salon') as ventas_id,
      (select id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'deudas_socios') as deudas_socios_id,
      (select id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'socios') as socios_id
  `);
  return {
    sujetoId: neg.id as string, libroId,
    cajaId: ctas.caja_id, capitalId: ctas.capital_id, ventasId: ctas.ventas_id,
    deudasSociosId: ctas.deudas_socios_id, sociosId: ctas.socios_id,
  };
}

async function asientoManual(
  actor: UsuarioAutenticado, libroId: string, fecha: string, motivo: string,
  renglones: { cuenta_id: string; debe?: string; haber?: string }[],
) {
  return ejecutarComando(actor, 'registrar_asiento', randomUUID(), {
    libro_id: libroId, fecha, tipo: 'manual', motivo, renglones,
  }) as Promise<{ id: string }>;
}

type Personal = { libroId: string; sujetoId: string; arranque: string; efectivoId: string };

async function inicializar(actor: UsuarioAutenticado): Promise<Personal> {
  const init = (await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {
    nombre: 'Persona Inventada P2',
  })) as { libro_id: string; sujeto_id: string };
  const [fila] = await conPostgres((bd) => bd<{ arranque: string; efectivo_id: string }[]>`
    select l.fecha_arranque::text as arranque,
      (select id from public.cuentas where libro_id = l.id and rol = 'efectivo_personal') as efectivo_id
    from public.libros l where l.id = ${init.libro_id}::uuid
  `);
  if (!fila.efectivo_id) throw new Error('Falta la cuenta de efectivo personal.');
  return { libroId: init.libro_id, sujetoId: init.sujeto_id, arranque: fila.arranque, efectivoId: fila.efectivo_id };
}

async function registrarIncluido(
  actor: UsuarioAutenticado, neg: Negocio, tipo: typeof tipos[number], fecha: string, monto: string,
  extra: Record<string, string> = {},
) {
  return ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
    tipo, negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
    fecha, monto_centavos: monto, ...extra,
  }) as Promise<{ asiento_negocio_id: string }>;
}

async function operacionDe(asientoNegocioId: string) {
  const [fila] = await conPostgres((bd) => bd<{
    id: string; tipo: string; personal_libro_id: string | null; asiento_correccion_id: string | null;
    asiento_ajuste_apertura_id: string | null; estado_espejo: string;
    monto_total_centavos: string; monto_devolucion_centavos: string;
    negocio_libro_id: string; negocio_sujeto_id: string; asiento_negocio_id: string;
  }[]>`
    select id, tipo, personal_libro_id, asiento_correccion_id, asiento_ajuste_apertura_id, estado_espejo,
      monto_total_centavos::text, monto_devolucion_centavos::text,
      negocio_libro_id, negocio_sujeto_id, asiento_negocio_id
    from public.operaciones_vinculadas where asiento_negocio_id = ${asientoNegocioId}::uuid
  `);
  return fila;
}

type AsientoDetalle = {
  id: string; libro_id: string; fecha: string; tipo: string; actor_tipo: string; aprobado_por: string | null;
  operacion_id: string | null; registrado_por: string; canal: string;
  renglones: { cuenta_id: string; debe: string; haber: string }[];
};

async function detalleAsiento(id: string): Promise<AsientoDetalle> {
  const [fila] = await conPostgres((bd) => bd<AsientoDetalle[]>`
    select a.id, a.libro_id, a.fecha::text, a.tipo, a.actor_tipo, a.aprobado_por, a.operacion_id,
      a.registrado_por, a.canal,
      (select json_agg(json_build_object('cuenta_id', r.cuenta_id, 'debe', r.debe::text, 'haber', r.haber::text) order by r.orden)
       from public.renglones r where r.asiento_id = a.id) as renglones
    from public.asientos a where a.id = ${id}::uuid
  `);
  return fila;
}

async function reversionDe(asientoNegocioId: string) {
  const [fila] = await conPostgres((bd) => bd<{ id: string; registrado_por: string; canal: string }[]>`
    select id, registrado_por, canal from public.asientos where revierte_a = ${asientoNegocioId}::uuid
  `);
  return fila;
}

async function saldo(cuentaId: string, lado: 'debe' | 'haber' = 'debe'): Promise<string> {
  const [fila] = await conPostgres((bd) => bd<{ saldo: string }[]>`
    select coalesce(sum(case when ${lado} = 'debe' then r.debe - r.haber else r.haber - r.debe end), 0)::text as saldo
    from public.renglones r where r.cuenta_id = ${cuentaId}::uuid
  `);
  return fila.saldo;
}

async function cuentaEspejo(personalLibroId: string, negocioSujetoId: string, rolPadre: string): Promise<string> {
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
    where c.libro_id = ${personalLibroId}::uuid and c.negocio_id = ${negocioSujetoId}::uuid and p.rol = ${rolPadre}
  `);
  return fila.id;
}

async function intentarReversa(quien: UsuarioAutenticado, asientoId: string, fecha?: string) {
  try {
    await ejecutarComando(quien, 'revertir_asiento', randomUUID(), {
      asiento_id: asientoId, ...(fecha ? { fecha } : {}), motivo: 'Reversa de prueba P2',
    });
    return '';
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

beforeAll(async () => {
  await prepararMotor();
  contadorSesion = await entrar(`contador.p2-${randomUUID().slice(0, 8)}@ejemplo.test`, true);
  contadorActor = await UsuarioAutenticado.desdeToken(contadorSesion.token, 'app');
  await conPostgres((bd) => bd`
    insert into public.usuarios (id) values (${contadorSesion.id}::uuid) on conflict (id) do nothing
  `);
}, 60_000);

afterAll(async () => {
  await liberarMotor();
});

describe('Reversa de apertura · Parte 2/3', () => {
  test('Parte 2/3 · 6 tipos: corrección proceso contra 3.1.01 y espejo, retiro 0 sin asiento, dueña y contador', async () => {
    const hoy = await hoyArgentina();
    const { sesion, actor } = await nuevaPersona('p2.seis');
    const negAporte = await crearNegocio(sesion, actor, 'Taller P2 Aporte', '20444444208');
    const negRetiro = await crearNegocio(sesion, actor, 'Taller P2 Retiro', '20444444216');
    const negRetiro0 = await crearNegocio(sesion, actor, 'Taller P2 RetiroCero', '20444444224');
    const negPrest = await crearNegocio(sesion, actor, 'Taller P2 Prestamos', '20444444232');

    const opAporte = await registrarIncluido(actor, negAporte, 'aporte', '2026-06-01', '3000000');

    await asientoManual(actor, negRetiro.libroId, '2026-06-01', 'Capital inicial P2', [
      { cuenta_id: negRetiro.cajaId, debe: '10000000' }, { cuenta_id: negRetiro.capitalId, haber: '10000000' },
    ]);
    await asientoManual(actor, negRetiro.libroId, '2026-06-01', 'Ventas P2', [
      { cuenta_id: negRetiro.cajaId, debe: '5000000' }, { cuenta_id: negRetiro.ventasId, haber: '5000000' },
    ]);
    const opRetiro = (await registrarIncluido(actor, negRetiro, 'retiro', '2026-06-02', '7000000')) as {
      asiento_negocio_id: string; monto_ganancia_centavos: string; monto_devolucion_centavos: string;
    };
    expect(opRetiro.monto_devolucion_centavos).toBe('2000000');

    await asientoManual(actor, negRetiro0.libroId, '2026-06-01', 'Ventas P2 cero', [
      { cuenta_id: negRetiro0.cajaId, debe: '5000000' }, { cuenta_id: negRetiro0.ventasId, haber: '5000000' },
    ]);
    const opRetiro0 = await registrarIncluido(actor, negRetiro0, 'retiro', '2026-06-02', '5000000');

    const opPres = await registrarIncluido(actor, negPrest, 'prestamo_a_negocio', '2026-06-01', '5000000');
    const opDevPres = await registrarIncluido(actor, negPrest, 'devolucion_prestamo_a_negocio', '2026-06-02', '2000000');
    const opDeuda = await registrarIncluido(actor, negPrest, 'prestamo_de_negocio', '2026-06-03', '3000000');
    const opDevDeuda = await registrarIncluido(actor, negPrest, 'devolucion_prestamo_de_negocio', '2026-06-04', '1000000');

    const per = await inicializar(actor);
    await ejecutarComando(actor, 'crear_cuenta_personal', randomUUID(), {
      libro_id: per.libroId, tipo_cuenta: 'bancos', nombre: 'Banco P2',
    });

    const incluidas = [opAporte, opRetiro, opRetiro0, opPres, opDevPres, opDeuda, opDevDeuda];
    for (const op of incluidas) {
      expect((await operacionDe(op.asiento_negocio_id)).estado_espejo).toBe('incluida_en_apertura');
    }

    async function comprobarCorreccion(
      op: { asiento_negocio_id: string }, tipo: string, monto: string, rolPadre: string,
      debeEspejo: boolean, quien: UsuarioAutenticado,
    ) {
      const antes = await operacionDe(op.asiento_negocio_id);
      const msg = await intentarReversa(quien, op.asiento_negocio_id, hoy);
      expect(msg, `Parte 2/3: la reversa de incluida_en_apertura se acepta (${tipo}).`).toBe('');
      const rev = await reversionDe(op.asiento_negocio_id);
      expect(rev, `Parte 2/3: la reversa de incluida_en_apertura genera asiento de reversa (${tipo}).`).toBeDefined();
      const despues = await operacionDe(op.asiento_negocio_id);
      expect(despues.asiento_correccion_id, `Parte 2/3: se marca asiento_correccion_id (${tipo}).`).toBeTruthy();
      const corr = await detalleAsiento(despues.asiento_correccion_id!);
      expect(corr.libro_id).toBe(per.libroId);
      expect(corr.fecha).toBe(per.arranque);
      expect(corr.tipo).toBe('manual');
      expect(corr.actor_tipo, 'Parte 2/3: la corrección siempre es actor proceso sin aprobador.').toBe('proceso');
      expect(corr.aprobado_por).toBeNull();
      expect(corr.operacion_id).toBe(antes.id);
      expect(corr.registrado_por).toBe(rev.registrado_por);
      expect(corr.canal).toBe(rev.canal);
      const [pat] = await conPostgres((bd) => bd<{ id: string }[]>`
        select id from public.cuentas where libro_id = ${per.libroId}::uuid and rol = 'patrimonio_inicial'
      `);
      const espejo = await cuentaEspejo(per.libroId, antes.negocio_sujeto_id, rolPadre);
      expect(corr.renglones).toHaveLength(2);
      const debe = corr.renglones.find((r) => r.debe !== '0')!;
      const haber = corr.renglones.find((r) => r.haber !== '0')!;
      const cuentaDebe = debeEspejo ? espejo : pat.id;
      const cuentaHaber = debeEspejo ? pat.id : espejo;
      expect(debe.cuenta_id, 'Parte 2/3: la corrección va contra 3.1.01 y la cuenta espejo (no Banco ni 4.1.05).').toBe(cuentaDebe);
      expect(haber.cuenta_id, 'Parte 2/3: la corrección va contra 3.1.01 y la cuenta espejo (no Banco ni 4.1.05).').toBe(cuentaHaber);
      expect(debe.debe, 'Parte 2/3: el retiro corrige solo la devolución, no el total.').toBe(monto);
      expect(haber.haber, 'Parte 2/3: el retiro corrige solo la devolución, no el total.').toBe(monto);
    }

    await comprobarCorreccion(opAporte, 'aporte', '3000000', 'inversion_negocios', false, actor);
    await comprobarCorreccion(opRetiro, 'retiro', '2000000', 'inversion_negocios', true, contadorActor);
    await comprobarCorreccion(opDevPres, 'devolucion_prestamo_a_negocio', '2000000', 'prestamos_a_negocios', true, contadorActor);
    await comprobarCorreccion(opPres, 'prestamo_a_negocio', '5000000', 'prestamos_a_negocios', false, contadorActor);
    await comprobarCorreccion(opDevDeuda, 'devolucion_prestamo_de_negocio', '1000000', 'deudas_con_negocios', false, contadorActor);
    await comprobarCorreccion(opDeuda, 'prestamo_de_negocio', '3000000', 'deudas_con_negocios', true, actor);

    // Retiro 100 % ganancia: la reversa se acepta sin asiento personal de $ 0.
    expect(await intentarReversa(actor, opRetiro0.asiento_negocio_id, hoy)).toBe('');
    const opCero = await operacionDe(opRetiro0.asiento_negocio_id);
    expect(opCero.asiento_correccion_id).toBeNull();
    const [asientosCero] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos where libro_id = ${per.libroId}::uuid and operacion_id = ${opCero.id}::uuid
    `);
    expect(asientosCero.n, 'Parte 2/3: retiro con devolución $ 0 no crea asiento personal.').toBe(0);
    const [dispRetiro0] = await conPostgres((bd) => bd<{ ganancia: string }[]>`
      select ganancia_disponible::text as ganancia from finperz_privado.disponibles_negocio_para_retiro(${negRetiro0.libroId}::uuid, null, null)
    `);
    expect(dispRetiro0.ganancia).toBe('5000000');

    const [cuentaGanancias] = await conPostgres((bd) => bd<{ saldo: string }[]>`
      select coalesce(sum(r.debe - r.haber), 0)::text as saldo
      from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where c.libro_id = ${per.libroId}::uuid and c.rol = 'ganancias_negocios'
    `);
    expect(cuentaGanancias.saldo, 'Parte 2/3: la corrección no toca 4.1.05 ni cuentas propias.').toBe('0');

    // Invariante final: espejo personal = saldo_espejo_esperado en los 3 roles.
    for (const [neg, rol, lado] of [
      [negAporte, 'inversion_negocios', 'debe'],
      [negRetiro, 'inversion_negocios', 'debe'],
      [negPrest, 'prestamos_a_negocios', 'debe'],
      [negPrest, 'deudas_con_negocios', 'haber'],
    ] as const) {
      const [esperado] = await conPostgres((bd) => bd<{ s: string }[]>`
        select finperz_privado.saldo_espejo_esperado(${neg.libroId}::uuid, ${rol})::text as s
      `);
      const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, rol);
      expect(await saldo(espejo, lado)).toBe(esperado.s);
    }
    expect(tipos).toHaveLength(6);
  }, 60_000);

  test('Parte 2/3 · fechas: respeta arranque personal, salta mes aprobado y listo_para_cerrar queda en el mes', async () => {
    const hoy = await hoyArgentina();
    const cuits = ['20444444240', '20444444259', '20444444267'];

    async function escenario(nombre: string, cuit: string) {
      const { sesion, actor } = await nuevaPersona(`p2.fecha.${nombre}`);
      const neg = await crearNegocio(sesion, actor, `Taller P2 Fecha ${nombre}`, cuit);
      const op = await registrarIncluido(actor, neg, 'aporte', '2026-06-01', '3000000');
      const per = await inicializar(actor);
      return { sesion, actor, neg, op, per };
    }

    // (a) Reversa anterior al arranque personal → corrección en la fecha de arranque.
    const a = await escenario('a', cuits[0]);
    expect(await intentarReversa(a.actor, a.op.asiento_negocio_id, '2026-06-15'),
      'Parte 2/3: la fecha de corrección respeta el arranque personal.').toBe('');
    const corrA = await detalleAsiento((await operacionDe(a.op.asiento_negocio_id)).asiento_correccion_id!);
    expect(corrA.fecha, 'Parte 2/3: la fecha de corrección respeta el arranque personal.').toBe(a.per.arranque);

    // (b) Mes personal aprobado → primer día del primer mes abierto.
    const b = await escenario('b', cuits[1]);
    const mesActual = `${hoy.slice(0, 7)}-01`;
    const [siguiente] = await conPostgres((bd) => bd<{ f: string }[]>`
      select (date_trunc('month', ${hoy}::date) + interval '1 month')::date::text as f
    `);
    await conPostgres((bd) => bd`
      insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
        aprobado_por, nombre_aprobador, aprobado_en)
      values (${b.per.libroId}::uuid, ${mesActual}::date, 'ok', ${b.sesion.id}::uuid, 'persona', 'app',
        ${b.sesion.id}::uuid, 'Persona Inventada', now())
    `);
    expect(await intentarReversa(b.actor, b.op.asiento_negocio_id, hoy),
      'Parte 2/3: la fecha de corrección salta meses aprobados.').toBe('');
    const corrB = await detalleAsiento((await operacionDe(b.op.asiento_negocio_id)).asiento_correccion_id!);
    expect(corrB.fecha, 'Parte 2/3: la fecha de corrección salta meses aprobados.').toBe(siguiente.f);

    // (c) Mes en listo_para_cerrar (aprobado_por null) → queda en ese mismo mes.
    const c = await escenario('c', cuits[2]);
    await conPostgres((bd) => bd`
      insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${c.per.libroId}::uuid, ${mesActual}::date, 'ok', ${c.sesion.id}::uuid, 'persona', 'app')
    `);
    expect(await intentarReversa(c.actor, c.op.asiento_negocio_id, hoy),
      'Parte 2/3: listo_para_cerrar cuenta como mes abierto.').toBe('');
    const corrC = await detalleAsiento((await operacionDe(c.op.asiento_negocio_id)).asiento_correccion_id!);
    expect(corrC.fecha, 'Parte 2/3: listo_para_cerrar cuenta como mes abierto.').toBe(hoy);
  }, 60_000);

  test('Parte 2/3 · casos sin corrección: sin libro personal, operación pendiente y sociedad', async () => {
    const hoy = await hoyArgentina();

    // Sin libro personal: revierte el negocio sin escribir en personal.
    const p1 = await nuevaPersona('p2.sinlibro');
    const neg1 = await crearNegocio(p1.sesion, p1.actor, 'Taller P2 Sin Libro', '20444444275');
    const op1 = await registrarIncluido(p1.actor, neg1, 'aporte', '2026-06-01', '3000000');
    expect(await intentarReversa(p1.actor, op1.asiento_negocio_id, hoy)).toBe('');
    const op1Despues = await operacionDe(op1.asiento_negocio_id);
    expect(op1Despues.personal_libro_id).toBeNull();
    expect(op1Despues.asiento_correccion_id).toBeNull();
    const [n1] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos where operacion_id = ${op1Despues.id}::uuid
    `);
    expect(n1.n, 'Parte 2/3: sin libro personal no hay corrección personal.').toBe(1);

    // Pendiente: al revertir en el negocio solo se descarta la propuesta, sin corrección.
    const p2 = await nuevaPersona('p2.pendiente');
    const neg2 = await crearNegocio(p2.sesion, p2.actor, 'Taller P2 Pendiente', '20444444283');
    const op2 = await registrarIncluido(p2.actor, neg2, 'aporte', hoy, '3000000');
    await inicializar(p2.actor);
    const op2Antes = await operacionDe(op2.asiento_negocio_id);
    expect(op2Antes.estado_espejo).toBe('pendiente_personal');
    expect(await intentarReversa(p2.actor, op2.asiento_negocio_id, hoy)).toBe('');
    const op2Despues = await operacionDe(op2.asiento_negocio_id);
    expect(op2Despues.asiento_correccion_id).toBeNull();
    const [prop] = await conPostgres((bd) => bd<{ estado: string }[]>`
      select estado from public.propuestas_personales where operacion_vinculada_id = ${op2Despues.id}::uuid
    `);
    expect(prop.estado).toBe('descartada');
    const [n2] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos where operacion_id = ${op2Despues.id}::uuid
    `);
    expect(n2.n, 'Parte 2/3: operación pendiente no genera corrección personal.').toBe(1);

    // Sociedad: no tiene operaciones vinculadas ni corrección personal al revertir un asiento común.
    const p3 = await nuevaPersona('p2.sociedad');
    const soc = await conEstado(crearSujeto(solicitud(p3.sesion.token, '/sujetos', 'POST', {
      nombre: 'Sociedad P2 Ejemplo', tipo: 'persona_juridica', cuit: '30123456781',
      condicion: 'responsable_inscripto', categoria: 'C', desde: '2026-01-01',
    })), 201);
    const sujSoc = (await consultarSujeto(p3.actor, soc.id, null)) as unknown as {
      libros: { id: string; nombre: string }[];
    };
    const libroSoc = sujSoc.libros.find((l) => l.nombre === 'Negocio')!.id;
    await ejecutarComando(p3.actor, 'cargar_plan_gastronomia', randomUUID(), { libro_id: libroSoc });
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libroSoc}::uuid`);
    const [ctasSoc] = await conPostgres((bd) => bd<{ caja: string; capital: string }[]>`
      select (select id from public.cuentas where libro_id = ${libroSoc}::uuid and rol = 'caja') as caja,
        (select id from public.cuentas where libro_id = ${libroSoc}::uuid and rol = 'capital') as capital
    `);
    const asoCreado = await asientoManual(p3.actor, libroSoc, '2026-06-01', 'Capital sociedad P2', [
      { cuenta_id: ctasSoc.caja, debe: '1000000' }, { cuenta_id: ctasSoc.capital, haber: '1000000' },
    ]);
    expect(await intentarReversa(p3.actor, asoCreado.id, hoy)).toBe('');
    const socRev = await reversionDe(asoCreado.id);
    const [audSoc] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.auditoria
      where accion = 'corregir_reversa_apertura' and detalle->>'asiento_reversa_id' = ${socRev.id}
    `);
    expect(audSoc.n, 'Parte 2/3: sociedad no dispara corrección personal.').toBe(0);
  }, 60_000);

  test('Parte 2/3 · P1, MCP IA aprobada y G5: corrección protegida, proceso y vistas sin datos personales', async () => {
    const hoy = await hoyArgentina();
    const { sesion, actor } = await nuevaPersona('p2.p1g5');
    const neg = await crearNegocio(sesion, actor, 'Taller P2 P1G5', '20444444291');
    const op1 = await registrarIncluido(actor, neg, 'aporte', '2026-06-01', '3000000');
    const op2 = await registrarIncluido(actor, neg, 'aporte', '2026-06-02', '1000000');
    const per = await inicializar(actor);

    // G5: antes y después de corregir, la vista comercial no expone asiento_correccion_id.
    expect(await intentarReversa(actor, op1.asiento_negocio_id, hoy)).toBe('');
    const comerciales = await comoUsuario(contadorActor, async (tx) => {
      const { rows } = await sql<Record<string, unknown>[]>`
        select * from public.operaciones_vinculadas_comerciales(${neg.libroId}::uuid)
      `.execute(tx);
      return rows;
    });
    expect(comerciales.length).toBeGreaterThanOrEqual(2);
    for (const fila of comerciales) {
      expect(Object.keys(fila).sort(), 'Parte 2/3: la vista comercial no expone asiento_correccion_id.').toEqual([
        'asiento_negocio_id', 'creado_en', 'creado_por', 'id', 'monto_total_centavos', 'negocio_libro_id', 'tipo',
      ]);
      expect('asiento_correccion_id' in fila, 'Parte 2/3: la vista comercial no expone asiento_correccion_id.').toBe(false);
    }
    const visiblesContador = await comoUsuario(contadorActor, async (tx) => {
      const { rows: [r] } = await sql<{ libros: number; asientos: number; auditoria: number; ops: number }>`
        select
          (select count(*)::int from public.libros where sujeto_id = ${per.sujetoId}::uuid) as libros,
          (select count(*)::int from public.asientos where libro_id = ${per.libroId}::uuid) as asientos,
          (select count(*)::int from public.auditoria where sujeto_id = ${per.sujetoId}::uuid) as auditoria,
          (select count(*)::int from public.operaciones_vinculadas where negocio_libro_id = ${neg.libroId}::uuid) as ops
      `.execute(tx);
      return r;
    });
    expect(visiblesContador, 'Parte 2/3: G5 oculta libro, asientos, auditoría y operaciones personales al contador.')
      .toEqual({ libros: 0, asientos: 0, auditoria: 0, ops: 0 });

    // P1: no se revierte manualmente ni la corrección ni la apertura espejo (Inversión inicial).
    const op1Despues = await operacionDe(op1.asiento_negocio_id);
    const corrId = op1Despues.asiento_correccion_id!;
    expect(await intentarReversa(actor, corrId, hoy), 'Parte 2/3: P1 bloquea revertir la corrección y las aperturas espejo.')
      .toBe(ERROR_P1);
    const [apertura] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.asientos where libro_id = ${per.libroId}::uuid and motivo like 'Inversión inicial%' limit 1
    `);
    expect(apertura).toBeDefined();
    expect(await intentarReversa(actor, apertura.id, hoy), 'Parte 2/3: P1 bloquea revertir la corrección y las aperturas espejo.')
      .toBe(ERROR_P1);

    // M3: revertir la pata personal de una operación completa sigue permitido.
    const completa = (await ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
      cuenta_personal_id: per.efectivoId, fecha: hoy, monto_centavos: '500000',
    })) as { asiento_personal_id: string };
    expect(await intentarReversa(actor, completa.asiento_personal_id, hoy)).toBe('');

    // MCP con IA + aprobación: la corrección sale como proceso, sin copiar actor ni aprobador.
    let errorMcp = '';
    try {
      await conPostgres(async (bd) => {
        await bd.begin(async (tx) => {
          const [rev] = await tx<{ id: string }[]>`
            insert into public.asientos (libro_id, fecha, tipo, motivo, revierte_a, registrado_por, actor_tipo, canal, aprobado_por)
            values (${neg.libroId}::uuid, ${hoy}::date, 'reversa', 'Reversa MCP IA aprobada', ${op2.asiento_negocio_id}::uuid,
              ${sesion.id}::uuid, 'ia', 'mcp', ${sesion.id}::uuid)
            returning id
          `;
          await tx`
            insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
            select ${rev.id}::uuid, orden, cuenta_id, haber, debe, moneda, importe_original, cotizacion_id, cotizacion_millonesimas
            from public.renglones where asiento_id = ${op2.asiento_negocio_id}::uuid order by orden
          `;
        });
      });
    } catch (err) {
      errorMcp = err instanceof Error ? err.message : String(err);
    }
    expect(errorMcp, 'Parte 2/3: la corrección siempre es actor proceso sin aprobador.').toBe('');
    const op2Despues = await operacionDe(op2.asiento_negocio_id);
    const corr2 = await detalleAsiento(op2Despues.asiento_correccion_id!);
    expect(corr2.actor_tipo, 'Parte 2/3: la corrección siempre es actor proceso sin aprobador.').toBe('proceso');
    expect(corr2.aprobado_por).toBeNull();
    expect(corr2.canal).toBe('mcp');
    expect(corr2.registrado_por).toBe(sesion.id);
    const [aud] = await conPostgres((bd) => bd<{ actor_tipo: string; canal: string; detalle: Record<string, string> }[]>`
      select actor_tipo, canal, detalle from public.auditoria
      where sujeto_id = ${per.sujetoId}::uuid and accion = 'corregir_reversa_apertura'
        and detalle->>'asiento_correccion_id' = ${corr2.id}
    `);
    expect(aud).toMatchObject({
      actor_tipo: 'proceso', canal: 'mcp',
      detalle: { operacion_id: op2Despues.id, asiento_negocio_id: op2Despues.asiento_negocio_id, asiento_reversa_id: (await reversionDe(op2.asiento_negocio_id)).id, asiento_correccion_id: corr2.id },
    });
  }, 60_000);

  test('Parte 2/3 · falla forzada: 409 genérico sin filtrar y toda la reversa se deshace', async () => {
    const hoy = await hoyArgentina();
    const { sesion, actor } = await nuevaPersona('p2.falla');
    const neg = await crearNegocio(sesion, actor, 'Taller P2 Falla', '20444444305');
    const op = await registrarIncluido(actor, neg, 'aporte', '2026-06-01', '3000000');
    const per = await inicializar(actor);
    const opAntes = await operacionDe(op.asiento_negocio_id);

    // Falla forzada: se quita el rol patrimonio_inicial del libro personal antes de revertir.
    await conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`alter table public.cuentas disable trigger user`;
        await tx`
          update public.cuentas set rol = null
          where libro_id = ${per.libroId}::uuid and rol = 'patrimonio_inicial'
        `;
        await tx`alter table public.cuentas enable trigger user`;
      });
    });
    let msg = '';
    try {
      await ejecutarComando(contadorActor, 'revertir_asiento', randomUUID(), {
        asiento_id: op.asiento_negocio_id, fecha: hoy, motivo: 'Reversa con patrimonio_inicial ausente',
      });
    } catch (err) {
      msg = err instanceof Error ? err.message : String(err);
    }
    expect(msg, 'Parte 2/3: la falla de la corrección deshace toda la reversa con 409 genérico.').toBe(ERROR_REVERSA);
    expect(msg).not.toMatch(/\d{2}\/\d{2}\/\d{4}|\$\s*\d|patrimonio|Mis finanzas|libro/i);

    const opDespues = await operacionDe(op.asiento_negocio_id);
    expect(opDespues.asiento_correccion_id).toBeNull();
    const [nRev] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos where revierte_a = ${op.asiento_negocio_id}::uuid
    `);
    expect(nRev.n, 'Parte 2/3: la falla de la corrección deshace toda la reversa con 409 genérico.').toBe(0);
    const [corr] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos
      where libro_id = ${per.libroId}::uuid and operacion_id = ${opAntes.id}::uuid and revierte_a is null
    `);
    expect(corr.n, 'Parte 2/3: la falla de la corrección deshace toda la reversa con 409 genérico.').toBe(0);
    const [aud] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.auditoria
      where sujeto_id = ${per.sujetoId}::uuid and accion = 'corregir_reversa_apertura'
    `);
    expect(aud.n, 'Parte 2/3: la falla de la corrección deshace toda la reversa con 409 genérico.').toBe(0);
  }, 45_000);

  test('Parte 2/3 · marca única, idempotencia, funciones internas y permisos pg_proc', async () => {
    const hoy = await hoyArgentina();
    const { sesion, actor } = await nuevaPersona('p2.marca');
    const neg = await crearNegocio(sesion, actor, 'Taller P2 Marca', '20444444313');
    const op = await registrarIncluido(actor, neg, 'aporte', '2026-06-01', '3000000');
    const per = await inicializar(actor);

    // G4: repetir la misma clave no duplica ni la reversa ni la corrección.
    const clave = randomUUID();
    const rev1 = await ejecutarComando(actor, 'revertir_asiento', clave, {
      asiento_id: op.asiento_negocio_id, fecha: hoy, motivo: 'Reversa idempotente P2',
    });
    const rev2 = await ejecutarComando(actor, 'revertir_asiento', clave, {
      asiento_id: op.asiento_negocio_id, fecha: hoy, motivo: 'Reversa idempotente P2',
    });
    expect(rev2).toEqual(rev1);
    const opDespues = await operacionDe(op.asiento_negocio_id);
    const corrId = opDespues.asiento_correccion_id!;
    const [conteos] = await conPostgres((bd) => bd<{ rev: number; corr: number }[]>`
      select
        (select count(*)::int from public.asientos where revierte_a = ${op.asiento_negocio_id}::uuid) as rev,
        (select count(*)::int from public.asientos where libro_id = ${per.libroId}::uuid and operacion_id = ${opDespues.id}::uuid) as corr
    `);
    expect(conteos, 'Parte 2/3: repetir la clave no duplica la corrección.').toEqual({ rev: 1, corr: 1 });

    // Guarda de la marca: se fija una sola vez y sin cambiar otras columnas.
    const corr = await detalleAsiento(corrId);
    const falso = await conPostgres(async (bd) => bd.begin(async (tx) => {
      const [a] = await tx<{ id: string }[]>`
        insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por, operacion_id)
        values (${per.libroId}::uuid, ${hoy}::date, 'manual', 'Corrección falsa P2', ${sesion.id}::uuid, 'proceso', 'app', null, ${opDespues.id}::uuid)
        returning id
      `;
      await tx`
        insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
        select ${a.id}::uuid, orden, cuenta_id, debe, haber, moneda from public.renglones where asiento_id = ${corrId}::uuid order by orden
      `;
      return a.id;
    }));
    let errorMarca = '';
    try {
      await conPostgres((bd) => bd`
        update public.operaciones_vinculadas set asiento_correccion_id = ${falso}::uuid where id = ${opDespues.id}::uuid
      `);
    } catch (err) {
      errorMarca = err instanceof Error ? err.message : String(err);
    }
    expect(errorMarca, 'Parte 2/3: asiento_correccion_id se fija una sola vez.').not.toBe('');
    const opFinal = await operacionDe(op.asiento_negocio_id);
    expect(opFinal.asiento_correccion_id).toBe(corrId);
    expect(corr.actor_tipo).toBe('proceso');

    const [constraint] = await conPostgres((bd) => bd<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'operaciones_vinculadas_correccion_en_apertura'
    `);
    expect(constraint.def, 'Parte 2/3: el CHECK de asiento_correccion_id exige incluida_en_apertura y libro personal.')
      .toContain('incluida_en_apertura');
    expect(constraint.def).toContain('personal_libro_id');

    // pg_proc / permisos de la función interna de corrección.
    const [permisos] = await conPostgres((bd) => bd<{
      proconfig: string[] | null; secdef: boolean; anon: boolean; pub: boolean; service_role: boolean;
      authenticated: boolean; motor: boolean; mcp: boolean;
    }[]>`
      select p.proconfig, p.prosecdef as secdef,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('public', p.oid, 'execute') as pub,
        has_function_privilege('service_role', p.oid, 'execute') as service_role,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('finperz_motor', p.oid, 'execute') as motor,
        has_function_privilege('finperz_mcp', p.oid, 'execute') as mcp
      from pg_proc p where p.oid = 'finperz_privado.corregir_reversa_apertura()'::regprocedure
    `);
    expect(permisos.proconfig ?? []).toContain('search_path=""');
    expect(permisos.secdef).toBe(true);
    expect(permisos, 'Parte 2/3: la corrección no es ejecutable desde authenticated ni finperz_mcp.')
      .toMatchObject({ anon: false, pub: false, service_role: false, authenticated: false, motor: false, mcp: false });
    await expect(
      ejecutarComando(actor, 'corregir_reversa_apertura' as never, randomUUID(), {}),
    ).rejects.toBeDefined();
  }, 45_000);

  test('Parte 2/3 · concurrencia: sin deadlock, inversión nunca negativa y fecha después del bloqueo personal', async () => {
    const hoy = await hoyArgentina();

    // (a) Reversa de aporte incluido vs retiro con devolución, en ambos órdenes.
    for (const orden of ['reversa_primero', 'retiro_primero'] as const) {
      const { sesion, actor } = await nuevaPersona(`p2.conc.${orden}`);
      const neg = await crearNegocio(sesion, actor, `Taller P2 Conc ${orden}`, '20444444321');
      const op = await registrarIncluido(actor, neg, 'aporte', '2026-06-01', '3000000');
      const per = await inicializar(actor);

      const reversa = ejecutarComando(actor, 'revertir_asiento', randomUUID(), {
        asiento_id: op.asiento_negocio_id, fecha: hoy, motivo: 'Reversa concurrente P2',
      }).then(() => 'ok' as const).catch((err: Error) => `err:${err.message}`);
      const retiro = ejecutarComando(actor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'retiro', negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        cuenta_personal_id: per.efectivoId, fecha: hoy, monto_centavos: '3000000',
        monto_ganancia_centavos: '0', monto_devolucion_centavos: '3000000',
      }).then(() => 'ok' as const).catch((err: Error) => `err:${err.message}`);

      const resultados = orden === 'reversa_primero'
        ? await Promise.all([reversa, retiro])
        : await Promise.all([retiro, reversa]);
      expect(resultados.filter((r) => r === 'ok')).toHaveLength(1);
      for (const r of resultados) expect(r).not.toMatch(/deadlock|40P01/i);

      const [esperado] = await conPostgres((bd) => bd<{ s: string }[]>`
        select finperz_privado.saldo_espejo_esperado(${neg.libroId}::uuid, 'inversion_negocios')::text as s
      `);
      expect(BigInt(esperado.s)).toBeGreaterThanOrEqual(0n);
      const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, 'inversion_negocios');
      expect(await saldo(espejo)).toBe(esperado.s);
    }

    // (b) Carrera con cierre de mes personal: la fecha se calcula después de bloquear el libro personal.
    const { sesion, actor } = await nuevaPersona('p2.conc.mes');
    const neg = await crearNegocio(sesion, actor, 'Taller P2 Cierre Mes', '20444444348');
    const op = await registrarIncluido(actor, neg, 'aporte', '2026-06-01', '3000000');
    const per = await inicializar(actor);
    const mesActual = `${hoy.slice(0, 7)}-01`;
    const [siguiente] = await conPostgres((bd) => bd<{ f: string }[]>`
      select (date_trunc('month', ${hoy}::date) + interval '1 month')::date::text as f
    `);

    let avisar!: () => void;
    const lockTomado = new Promise<void>((resolve) => { avisar = resolve; });
    let soltar!: () => void;
    const liberar = new Promise<void>((resolve) => { soltar = resolve; });
    const txCierre = conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`select 1 from public.libros where id = ${per.libroId}::uuid for update`;
        await tx`
          insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
            aprobado_por, nombre_aprobador, aprobado_en)
          values (${per.libroId}::uuid, ${mesActual}::date, 'ok', ${sesion.id}::uuid, 'persona', 'app',
            ${sesion.id}::uuid, 'Persona Inventada', now())
        `;
        avisar();
        await liberar;
      });
    });
    await lockTomado;

    const reversaMes = intentarReversa(actor, op.asiento_negocio_id, hoy);
    // Esperar a que la reversa quede esperando el lock del libro personal antes de soltar el cierre.
    for (let intento = 0; intento < 100; intento += 1) {
      const [esperando] = await conPostgres((bd) => bd<{ n: number }[]>`
        select count(*)::int as n from pg_stat_activity
        where datname = current_database() and state = 'active' and wait_event_type = 'Lock'
          and query ilike '%revertir_asiento%'
      `);
      if (esperando.n > 0) break;
      await esperar(50);
    }
    soltar();
    await txCierre;
    const msgMes = await reversaMes;
    expect(msgMes, 'Parte 2/3: la fecha se calcula después de bloquear el libro personal.').toBe('');
    const corrMes = await detalleAsiento((await operacionDe(op.asiento_negocio_id)).asiento_correccion_id!);
    expect(corrMes.fecha, 'Parte 2/3: la fecha se calcula después de bloquear el libro personal.').toBe(siguiente.f);
  }, 60_000);
});

describe('Reversa de apertura · Parte 3/3', () => {
  const ERROR_AJUSTE = 'No se pudo completar la operación. Avisale al titular del negocio.';

  async function esperadoEspejo(negocioLibroId: string, rol: string): Promise<string> {
    const [fila] = await conPostgres((bd) => bd<{ s: string }[]>`
      select finperz_privado.saldo_espejo_esperado(${negocioLibroId}::uuid, ${rol})::text as s
    `);
    return fila.s;
  }

  async function patrimonioDe(libroId: string): Promise<string> {
    const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'patrimonio_inicial'
    `);
    return fila.id;
  }

  test('Parte 3/3 · f13 dueña y contador: ajuste contra 3.1.01, P1, retiro 0 y reversa posterior', async () => {
    const hoy = await hoyArgentina();
    const { sesion, actor } = await nuevaPersona('p3.f13');
    const neg = await crearNegocio(sesion, actor, 'Taller P3 F13', '20444449005');
    await asientoManual(actor, neg.libroId, '2026-06-01', 'Capital inicial P3', [
      { cuenta_id: neg.cajaId, debe: '10000000' },
      { cuenta_id: neg.capitalId, haber: '10000000' },
    ]);
    const per = await inicializar(actor);
    const pat = await patrimonioDe(per.libroId);
    const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, 'inversion_negocios');
    expect(await saldo(espejo)).toBe('10000000');

    // Dueña: manda cuenta_personal_id pero no se toca ninguna cuenta propia ni se crea propuesta.
    const resAporte = (await registrarIncluido(actor, neg, 'aporte', '2026-06-02', '2000000', {
      cuenta_personal_id: per.efectivoId,
    })) as {
      operacion_id: string; asiento_negocio_id: string; estado_espejo: string; asiento_personal_id: string | null;
    };
    expect(resAporte.estado_espejo, 'Parte 3/3: f13 dueña entra directa en la apertura.').toBe('incluida_en_apertura');
    expect(resAporte.asiento_personal_id).toBeNull();
    const opAporte = await operacionDe(resAporte.asiento_negocio_id);
    expect(opAporte.estado_espejo).toBe('incluida_en_apertura');
    expect(opAporte.asiento_ajuste_apertura_id, 'Parte 3/3: f13 crea asiento de ajuste y marca la operación.')
      .toBeTruthy();
    expect(opAporte.asiento_correccion_id).toBeNull();
    const ajuste = await detalleAsiento(opAporte.asiento_ajuste_apertura_id!);
    expect(ajuste.libro_id).toBe(per.libroId);
    expect(ajuste.fecha, 'Parte 3/3: el ajuste f13 usa la fecha de arranque personal.').toBe(per.arranque);
    expect(ajuste.tipo).toBe('manual');
    expect(ajuste.actor_tipo, 'Parte 3/3: el ajuste siempre es proceso sin aprobador.').toBe('proceso');
    expect(ajuste.aprobado_por).toBeNull();
    expect(ajuste.operacion_id).toBe(opAporte.id);
    expect(ajuste.registrado_por).toBe(sesion.id);
    expect(ajuste.canal).toBe('app');
    expect(ajuste.renglones).toHaveLength(2);
    const debe = ajuste.renglones.find((r) => r.debe !== '0')!;
    const haber = ajuste.renglones.find((r) => r.haber !== '0')!;
    expect(debe.cuenta_id, 'Parte 3/3: el ajuste va contra la cuenta espejo y 3.1.01 (no Banco ni 4.1.05).').toBe(espejo);
    expect(haber.cuenta_id, 'Parte 3/3: el ajuste va contra la cuenta espejo y 3.1.01 (no Banco ni 4.1.05).').toBe(pat);
    expect(debe.debe).toBe('2000000');
    expect(haber.haber).toBe('2000000');
    expect(await saldo(per.efectivoId), 'Parte 3/3: f13 no toca cuentas propias.').toBe('0');
    expect(await saldo(espejo)).toBe(await esperadoEspejo(neg.libroId, 'inversion_negocios'));
    expect(await saldo(espejo)).toBe('12000000');
    const [propAporte] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas_personales
      where libro_id = ${per.libroId}::uuid and operacion_vinculada_id = ${opAporte.id}::uuid
    `);
    expect(propAporte.n, 'Parte 3/3: f13 no crea propuesta contra Banco.').toBe(0);
    const [aud] = await conPostgres((bd) => bd<{
      actor_id: string; actor_tipo: string; canal: string; detalle: Record<string, string>;
    }[]>`
      select actor_id, actor_tipo, canal, detalle from public.auditoria
      where sujeto_id = ${per.sujetoId}::uuid and accion = 'ajustar_apertura_operacion'
        and detalle->>'asiento_ajuste_apertura_id' = ${ajuste.id}
    `);
    expect(aud, 'Parte 3/3: la auditoría atribuye el ajuste a quien inició la operación con sus vínculos.')
      .toMatchObject({
        actor_id: sesion.id, actor_tipo: 'proceso', canal: 'app',
        detalle: {
          operacion_id: opAporte.id,
          asiento_negocio_id: resAporte.asiento_negocio_id,
          asiento_ajuste_apertura_id: ajuste.id,
        },
      });
    expect(await intentarReversa(actor, ajuste.id, hoy), 'Parte 3/3: P1 bloquea revertir manualmente el ajuste f13.')
      .toBe(ERROR_P1);

    // Contador: también entra directa en la apertura, sin propuesta y con ajuste.
    const opCont = await registrarIncluido(contadorActor, neg, 'aporte', '2026-06-03', '1000000');
    const opContFila = await operacionDe(opCont.asiento_negocio_id);
    expect(opContFila.estado_espejo, 'Parte 3/3: f13 del contador entra directa en la apertura.')
      .toBe('incluida_en_apertura');
    expect(opContFila.asiento_ajuste_apertura_id).toBeTruthy();
    const [propCont] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas_personales
      where libro_id = ${per.libroId}::uuid and operacion_vinculada_id = ${opContFila.id}::uuid
    `);
    expect(propCont.n, 'Parte 3/3: f13 del contador no crea propuesta contra Banco.').toBe(0);
    const [audCont] = await conPostgres((bd) => bd<{
      actor_id: string; actor_tipo: string; canal: string; detalle: Record<string, string>;
    }[]>`
      select actor_id, actor_tipo, canal, detalle from public.auditoria
      where sujeto_id = ${per.sujetoId}::uuid and accion = 'ajustar_apertura_operacion'
        and detalle->>'operacion_id' = ${opContFila.id}
    `);
    expect(audCont, 'Parte 3/3: la auditoría del ajuste del contador identifica operación y asiento comercial.')
      .toMatchObject({
        actor_id: contadorSesion.id, actor_tipo: 'proceso', canal: 'app',
        detalle: {
          operacion_id: opContFila.id,
          asiento_negocio_id: opCont.asiento_negocio_id,
          asiento_ajuste_apertura_id: opContFila.asiento_ajuste_apertura_id,
        },
      });
    expect(await saldo(espejo)).toBe(await esperadoEspejo(neg.libroId, 'inversion_negocios'));

    // Reversa posterior de la operación f13: dispara la corrección de Parte 2/3 y mantiene el invariante.
    expect(await intentarReversa(contadorActor, resAporte.asiento_negocio_id, hoy)).toBe('');
    const opRev = await operacionDe(resAporte.asiento_negocio_id);
    expect(opRev.asiento_correccion_id, 'Parte 3/3: revertir una operación f13 dispara la corrección de Parte 2/3.')
      .toBeTruthy();
    expect(opRev.asiento_correccion_id).not.toBe(opRev.asiento_ajuste_apertura_id);
    const corr = await detalleAsiento(opRev.asiento_correccion_id!);
    const debeCorr = corr.renglones.find((r) => r.debe !== '0')!;
    const haberCorr = corr.renglones.find((r) => r.haber !== '0')!;
    expect(debeCorr.cuenta_id).toBe(pat);
    expect(haberCorr.cuenta_id).toBe(espejo);
    expect(debeCorr.debe).toBe('2000000');
    expect(haberCorr.haber).toBe('2000000');
    expect(await saldo(espejo)).toBe(await esperadoEspejo(neg.libroId, 'inversion_negocios'));

    // Retiro f13 100 % ganancia: devolución 0, sin asiento personal ni propuesta.
    const retiroPersona = await nuevaPersona('p3.retiro0');
    const negR = await crearNegocio(retiroPersona.sesion, retiroPersona.actor, 'Taller P3 Retiro0', '20444449013');
    await asientoManual(retiroPersona.actor, negR.libroId, '2026-06-01', 'Ventas P3 retiro 0', [
      { cuenta_id: negR.cajaId, debe: '5000000' },
      { cuenta_id: negR.ventasId, haber: '5000000' },
    ]);
    const perR = await inicializar(retiroPersona.actor);
    const opRetiro0 = await registrarIncluido(contadorActor, negR, 'retiro', '2026-06-02', '5000000', {
      monto_ganancia_centavos: '5000000', monto_devolucion_centavos: '0',
    });
    const retiroFila = await operacionDe(opRetiro0.asiento_negocio_id);
    expect(retiroFila.estado_espejo, 'Parte 3/3: retiro f13 100 % ganancia entra en apertura.')
      .toBe('incluida_en_apertura');
    expect(retiroFila.asiento_ajuste_apertura_id,
      'Parte 3/3: retiro f13 con devolución 0 no crea asiento personal de $ 0.').toBeNull();
    const [asientosRetiro] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos
      where libro_id = ${perR.libroId}::uuid and operacion_id = ${retiroFila.id}::uuid
    `);
    expect(asientosRetiro.n, 'Parte 3/3: retiro f13 con devolución 0 no crea asiento personal de $ 0.').toBe(0);
    const [propRetiro] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas_personales
      where libro_id = ${perR.libroId}::uuid and operacion_vinculada_id = ${retiroFila.id}::uuid
    `);
    expect(propRetiro.n, 'Parte 3/3: retiro f13 100 % ganancia no crea propuesta.').toBe(0);
    const [dispR] = await conPostgres((bd) => bd<{ g: string }[]>`
      select ganancia_disponible::text as g
      from finperz_privado.disponibles_negocio_para_retiro(${negR.libroId}::uuid, null, null)
    `);
    expect(dispR.g, 'Parte 3/3: retiro f13 100 % ganancia descuenta la ganancia disponible.').toBe('0');
  }, 60_000);

  test('Parte 3/3 · f13 6 tipos: ajuste contra 3.1.01 y cuenta espejo con invariante final', async () => {
    const { sesion, actor } = await nuevaPersona('p3.seis');
    const neg = await crearNegocio(sesion, actor, 'Taller P3 Seis', '20444449021');
    await asientoManual(actor, neg.libroId, '2026-06-01', 'Capital P3 seis', [
      { cuenta_id: neg.cajaId, debe: '10000000' },
      { cuenta_id: neg.capitalId, haber: '10000000' },
    ]);
    await asientoManual(actor, neg.libroId, '2026-06-01', 'Ventas P3 seis', [
      { cuenta_id: neg.cajaId, debe: '3000000' },
      { cuenta_id: neg.ventasId, haber: '3000000' },
    ]);
    const per = await inicializar(actor);
    const pat = await patrimonioDe(per.libroId);

    const pasos: {
      tipo: typeof tipos[number]; fecha: string; monto: string; extra: Record<string, string>;
      montoAjuste: string; rol: string; debitaEspejo: boolean; quien: UsuarioAutenticado;
    }[] = [
      { tipo: 'aporte', fecha: '2026-06-02', monto: '3000000', extra: {}, montoAjuste: '3000000', rol: 'inversion_negocios', debitaEspejo: true, quien: actor },
      { tipo: 'retiro', fecha: '2026-06-03', monto: '7000000', extra: { monto_ganancia_centavos: '3000000', monto_devolucion_centavos: '4000000' }, montoAjuste: '4000000', rol: 'inversion_negocios', debitaEspejo: false, quien: contadorActor },
      { tipo: 'prestamo_a_negocio', fecha: '2026-06-04', monto: '5000000', extra: {}, montoAjuste: '5000000', rol: 'prestamos_a_negocios', debitaEspejo: true, quien: contadorActor },
      { tipo: 'devolucion_prestamo_a_negocio', fecha: '2026-06-05', monto: '2000000', extra: {}, montoAjuste: '2000000', rol: 'prestamos_a_negocios', debitaEspejo: false, quien: actor },
      { tipo: 'prestamo_de_negocio', fecha: '2026-06-06', monto: '3000000', extra: {}, montoAjuste: '3000000', rol: 'deudas_con_negocios', debitaEspejo: false, quien: actor },
      { tipo: 'devolucion_prestamo_de_negocio', fecha: '2026-06-07', monto: '1000000', extra: {}, montoAjuste: '1000000', rol: 'deudas_con_negocios', debitaEspejo: true, quien: contadorActor },
    ];
    for (const paso of pasos) {
      const op = await registrarIncluido(paso.quien, neg, paso.tipo, paso.fecha, paso.monto, paso.extra);
      const fila = await operacionDe(op.asiento_negocio_id);
      expect(fila.estado_espejo, `Parte 3/3: f13 ${paso.tipo} entra en apertura.`).toBe('incluida_en_apertura');
      expect(fila.asiento_ajuste_apertura_id, `Parte 3/3: f13 ${paso.tipo} crea asiento de ajuste.`).toBeTruthy();
      const aj = await detalleAsiento(fila.asiento_ajuste_apertura_id!);
      expect(aj.fecha, 'Parte 3/3: el ajuste f13 usa la fecha de arranque personal.').toBe(per.arranque);
      expect(aj.actor_tipo, 'Parte 3/3: el ajuste siempre es proceso sin aprobador.').toBe('proceso');
      expect(aj.aprobado_por).toBeNull();
      expect(aj.operacion_id).toBe(fila.id);
      const d = aj.renglones.find((r) => r.debe !== '0')!;
      const h = aj.renglones.find((r) => r.haber !== '0')!;
      const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, paso.rol);
      expect(d.cuenta_id, `Parte 3/3: el ajuste ${paso.tipo} va contra 3.1.01 y el espejo.`)
        .toBe(paso.debitaEspejo ? espejo : pat);
      expect(h.cuenta_id, `Parte 3/3: el ajuste ${paso.tipo} va contra 3.1.01 y el espejo.`)
        .toBe(paso.debitaEspejo ? pat : espejo);
      expect(d.debe, `Parte 3/3: el ajuste ${paso.tipo} usa el monto correcto (retiro solo devolución).`)
        .toBe(paso.montoAjuste);
      expect(h.haber, `Parte 3/3: el ajuste ${paso.tipo} usa el monto correcto (retiro solo devolución).`)
        .toBe(paso.montoAjuste);
    }
    const [prop] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas_personales where libro_id = ${per.libroId}::uuid
    `);
    expect(prop.n, 'Parte 3/3: f13 no deja propuestas para el contador.').toBe(0);
    for (const [rol, lado] of [
      ['inversion_negocios', 'debe'],
      ['prestamos_a_negocios', 'debe'],
      ['deudas_con_negocios', 'haber'],
    ] as const) {
      const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, rol);
      expect(await saldo(espejo, lado), `Parte 3/3: invariante del espejo f13 (${rol}).`)
        .toBe(await esperadoEspejo(neg.libroId, rol));
    }
  }, 60_000);

  test('Parte 3/3 · negocio creado tras activar, G5, falla atómica, marca y permisos', async () => {
    const { sesion, actor } = await nuevaPersona('p3.g5');
    const per = await inicializar(actor);
    const neg = await crearNegocio(sesion, actor, 'Taller P3 Post', '20444449072');

    const resCont = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
      tipo: 'aporte', negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
      fecha: '2026-06-01', monto_centavos: '2000000',
    })) as { asiento_negocio_id: string } & Record<string, unknown>;
    expect('asiento_ajuste_apertura_id' in resCont,
      'Parte 3/3: la respuesta del contador no expone asiento_ajuste_apertura_id.').toBe(false);
    const op = await operacionDe(resCont.asiento_negocio_id);
    expect(op.estado_espejo, 'Parte 3/3: negocio creado tras activar entra en apertura.').toBe('incluida_en_apertura');
    expect(op.asiento_ajuste_apertura_id,
      'Parte 3/3: negocio creado tras activar crea la cuenta espejo y el ajuste.').toBeTruthy();
    const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, 'inversion_negocios');
    expect(await saldo(espejo)).toBe(await esperadoEspejo(neg.libroId, 'inversion_negocios'));
    expect(await saldo(espejo)).toBe('2000000');
    const [prop] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas_personales where libro_id = ${per.libroId}::uuid
    `);
    expect(prop.n, 'Parte 3/3: f13 del contador no crea propuesta contra Banco.').toBe(0);

    // G5: vista comercial y lecturas del contador no exponen el ajuste ni datos personales.
    const comerciales = await comoUsuario(contadorActor, async (tx) => {
      const { rows } = await sql<Record<string, unknown>[]>`
        select * from public.operaciones_vinculadas_comerciales(${neg.libroId}::uuid)
      `.execute(tx);
      return rows;
    });
    expect(comerciales.length).toBeGreaterThanOrEqual(1);
    for (const fila of comerciales) {
      expect(Object.keys(fila).sort(), 'Parte 3/3: la vista comercial no expone asiento_ajuste_apertura_id.')
        .toEqual(['asiento_negocio_id', 'creado_en', 'creado_por', 'id', 'monto_total_centavos', 'negocio_libro_id', 'tipo']);
      expect('asiento_ajuste_apertura_id' in fila).toBe(false);
    }
    const visibles = await comoUsuario(contadorActor, async (tx) => {
      const { rows: [r] } = await sql<{ libros: number; asientos: number; auditoria: number; ops: number }>`
        select
          (select count(*)::int from public.libros where sujeto_id = ${per.sujetoId}::uuid) as libros,
          (select count(*)::int from public.asientos where libro_id = ${per.libroId}::uuid) as asientos,
          (select count(*)::int from public.auditoria where sujeto_id = ${per.sujetoId}::uuid) as auditoria,
          (select count(*)::int from public.operaciones_vinculadas where negocio_libro_id = ${neg.libroId}::uuid) as ops
      `.execute(tx);
      return r;
    });
    expect(visibles, 'Parte 3/3: G5 oculta libro, asientos, auditoría y operaciones personales al contador.')
      .toEqual({ libros: 0, asientos: 0, auditoria: 0, ops: 0 });

    // Marca inmutable y CHECKs.
    let errorMarca = '';
    try {
      await conPostgres((bd) => bd`
        update public.operaciones_vinculadas set asiento_ajuste_apertura_id = null where id = ${op.id}::uuid
      `);
    } catch (err) {
      errorMarca = err instanceof Error ? err.message : String(err);
    }
    expect(errorMarca, 'Parte 3/3: asiento_ajuste_apertura_id se fija una vez y no se cambia.').not.toBe('');
    const [constraint] = await conPostgres((bd) => bd<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint
      where conname = 'operaciones_vinculadas_ajuste_en_apertura'
    `);
    expect(constraint.def).toContain('incluida_en_apertura');
    expect(constraint.def).toContain('personal_libro_id');
    const [constraintDist] = await conPostgres((bd) => bd<{ def: string }[]>`
      select pg_get_constraintdef(oid) as def from pg_constraint
      where conname = 'operaciones_vinculadas_correccion_y_ajuste_distintos'
    `);
    expect(constraintDist.def).toContain('<>');

    // G4: repetir la clave no duplica ni la operación ni el ajuste.
    const clave = randomUUID();
    const datosG4 = {
      tipo: 'aporte', negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
      fecha: '2026-06-02', monto_centavos: '1000000',
    };
    const r1 = (await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', clave, datosG4)) as {
      operacion_id: string;
    };
    const r2 = await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', clave, datosG4);
    expect(r2).toEqual(r1);
    const [conteoG4] = await conPostgres((bd) => bd<{ ops: number; asientos: number }[]>`
      select
        (select count(*)::int from public.operaciones_vinculadas where id = ${r1.operacion_id}::uuid) as ops,
        (select count(*)::int from public.asientos
         where operacion_id = ${r1.operacion_id}::uuid and libro_id = ${per.libroId}::uuid) as asientos
    `);
    expect(conteoG4, 'Parte 3/3: repetir la clave no duplica la operación ni el ajuste f13.')
      .toEqual({ ops: 1, asientos: 1 });

    // pg_proc / permisos de la función interna de ajuste.
    const [permisos] = await conPostgres((bd) => bd<{
      proconfig: string[] | null; secdef: boolean; anon: boolean; pub: boolean; service_role: boolean;
      authenticated: boolean; motor: boolean; mcp: boolean;
    }[]>`
      select p.proconfig, p.prosecdef as secdef,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('public', p.oid, 'execute') as pub,
        has_function_privilege('service_role', p.oid, 'execute') as service_role,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('finperz_motor', p.oid, 'execute') as motor,
        has_function_privilege('finperz_mcp', p.oid, 'execute') as mcp
      from pg_proc p where p.oid = 'finperz_privado.ajustar_apertura_operacion()'::regprocedure
    `);
    expect(permisos.proconfig ?? []).toContain('search_path=""');
    expect(permisos.secdef).toBe(true);
    expect(permisos, 'Parte 3/3: el ajuste interno no es ejecutable desde authenticated ni finperz_mcp.')
      .toMatchObject({ anon: false, pub: false, service_role: false, authenticated: false, motor: false, mcp: false });
    await expect(
      ejecutarComando(actor, 'ajustar_apertura_operacion' as never, randomUUID(), {}),
    ).rejects.toBeDefined();

    // Falla forzada (sin patrimonio_inicial): se deshace toda la operación y el error es genérico.
    const cuentaEstados = () => conPostgres((bd) => bd<{
      ops: number; asientos_neg: number; asientos_per: number; aud: number;
    }[]>`
      select
        (select count(*)::int from public.operaciones_vinculadas where negocio_libro_id = ${neg.libroId}::uuid) as ops,
        (select count(*)::int from public.asientos where libro_id = ${neg.libroId}::uuid) as asientos_neg,
        (select count(*)::int from public.asientos where libro_id = ${per.libroId}::uuid) as asientos_per,
        (select count(*)::int from public.auditoria
         where sujeto_id = ${per.sujetoId}::uuid and accion = 'ajustar_apertura_operacion') as aud
    `);
    const [antes] = await cuentaEstados();
    await conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`alter table public.cuentas disable trigger user`;
        await tx`
          update public.cuentas set rol = null
          where libro_id = ${per.libroId}::uuid and rol = 'patrimonio_inicial'
        `;
        await tx`alter table public.cuentas enable trigger user`;
      });
    });
    let msgFalla = '';
    let codigoFalla = '';
    try {
      await ejecutarComando(contadorActor, 'registrar_operacion_vinculada', randomUUID(), {
        tipo: 'prestamo_a_negocio', negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
        fecha: '2026-06-03', monto_centavos: '500000',
      });
    } catch (err) {
      msgFalla = err instanceof Error ? err.message : String(err);
      codigoFalla = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
    }
    expect(msgFalla, 'Parte 3/3: la falla del ajuste deshace toda la operación con 409 genérico.')
      .toBe(ERROR_AJUSTE);
    expect(codigoFalla, 'Parte 3/3: la falla del ajuste responde con código de conflicto.').toBe('conflicto');
    expect(msgFalla).not.toMatch(/\d{2}\/\d{2}\/\d{4}|\$\s*\d|patrimonio|Mis finanzas|libro/i);
    const [despues] = await cuentaEstados();
    expect(despues, 'Parte 3/3: la falla del ajuste deshace toda la operación con 409 genérico.')
      .toEqual(antes);
  }, 60_000);

  test('Parte 3/3 · f13 fechas: arranque personal, mes aprobado y listo_para_cerrar', async () => {
    const hoy = await hoyArgentina();
    const cuits = ['20444449048', '20444449056', '20444449064'];

    async function escenario(nombre: string, cuit: string) {
      const { sesion, actor } = await nuevaPersona(`p3.fecha.${nombre}`);
      const neg = await crearNegocio(sesion, actor, `Taller P3 Fecha ${nombre}`, cuit);
      const per = await inicializar(actor);
      return { sesion, actor, neg, per };
    }

    // (a) Operación f13 anterior al arranque → ajuste en la fecha de arranque personal.
    const a = await escenario('a', cuits[0]);
    const opA = await registrarIncluido(a.actor, a.neg, 'aporte', '2026-06-15', '3000000');
    const ajA = await detalleAsiento((await operacionDe(opA.asiento_negocio_id)).asiento_ajuste_apertura_id!);
    expect(ajA.fecha, 'Parte 3/3: el ajuste f13 respeta el arranque personal.').toBe(a.per.arranque);

    // (b) Mes personal aprobado → primer día del primer mes abierto.
    const b = await escenario('b', cuits[1]);
    const mesActual = `${hoy.slice(0, 7)}-01`;
    const [siguiente] = await conPostgres((bd) => bd<{ f: string }[]>`
      select (date_trunc('month', ${hoy}::date) + interval '1 month')::date::text as f
    `);
    await conPostgres((bd) => bd`
      insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
        aprobado_por, nombre_aprobador, aprobado_en)
      values (${b.per.libroId}::uuid, ${mesActual}::date, 'ok', ${b.sesion.id}::uuid, 'persona', 'app',
        ${b.sesion.id}::uuid, 'Persona Inventada', now())
    `);
    const opB = await registrarIncluido(contadorActor, b.neg, 'aporte', '2026-06-15', '3000000');
    const ajB = await detalleAsiento((await operacionDe(opB.asiento_negocio_id)).asiento_ajuste_apertura_id!);
    expect(ajB.fecha, 'Parte 3/3: el ajuste f13 salta meses aprobados.').toBe(siguiente.f);

    // (c) Mes personal en listo_para_cerrar (aprobado_por null) → queda en ese mismo mes.
    const c = await escenario('c', cuits[2]);
    await conPostgres((bd) => bd`
      insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${c.per.libroId}::uuid, ${mesActual}::date, 'ok', ${c.sesion.id}::uuid, 'persona', 'app')
    `);
    const opC = await registrarIncluido(c.actor, c.neg, 'aporte', '2026-06-15', '3000000');
    const ajC = await detalleAsiento((await operacionDe(opC.asiento_negocio_id)).asiento_ajuste_apertura_id!);
    expect(ajC.fecha, 'Parte 3/3: listo_para_cerrar cuenta como mes abierto en f13.').toBe(c.per.arranque);
  }, 60_000);

  test('Parte 3/3 · negocio post-activación con saldo previo: f13 del contador siembra espejo, aperturas y no duplica', async () => {
    const { sesion, actor } = await nuevaPersona('p3.b1previo');
    const per = await inicializar(actor);
    const pat = await patrimonioDe(per.libroId);
    const neg = await crearNegocio(sesion, actor, 'Taller P3 Previo', '20444449102');
    await asientoManual(actor, neg.libroId, '2026-06-01', 'Capital inicial P3 previo', [
      { cuenta_id: neg.cajaId, debe: '10000000' }, { cuenta_id: neg.capitalId, haber: '10000000' },
    ]);
    await asientoManual(actor, neg.libroId, '2026-06-01', 'Préstamo inicial P3 previo', [
      { cuenta_id: neg.cajaId, debe: '5000000' }, { cuenta_id: neg.deudasSociosId, haber: '5000000' },
    ]);
    await asientoManual(actor, neg.libroId, '2026-06-01', 'Deuda inicial P3 previo', [
      { cuenta_id: neg.sociosId, debe: '4000000' }, { cuenta_id: neg.cajaId, haber: '4000000' },
    ]);

    async function comprobarTresEspejos(etapa: string) {
      for (const [rol, lado] of [
        ['inversion_negocios', 'debe'], ['prestamos_a_negocios', 'debe'], ['deudas_con_negocios', 'haber'],
      ] as const) {
        const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, rol);
        expect(await saldo(espejo, lado), `Parte 3/3 B1: espejo = esperado en ${rol} (${etapa}).`)
          .toBe(await esperadoEspejo(neg.libroId, rol));
      }
    }

    const resAporte = await registrarIncluido(contadorActor, neg, 'aporte', '2026-06-02', '2000000');
    const opAporte = await operacionDe(resAporte.asiento_negocio_id);
    expect(opAporte.estado_espejo, 'Parte 3/3 B1: f13 del contador en negocio post-activación.').toBe('incluida_en_apertura');
    expect(opAporte.asiento_ajuste_apertura_id).toBeTruthy();
    const espejoInv = await cuentaEspejo(per.libroId, neg.sujetoId, 'inversion_negocios');
    const espejoPres = await cuentaEspejo(per.libroId, neg.sujetoId, 'prestamos_a_negocios');
    const espejoDeuda = await cuentaEspejo(per.libroId, neg.sujetoId, 'deudas_con_negocios');
    expect(espejoInv, 'Parte 3/3 B1: se abre la cuenta espejo de Inversión.').toBeTruthy();
    expect(espejoPres, 'Parte 3/3 B1: se abre la cuenta espejo de Préstamo.').toBeTruthy();
    expect(espejoDeuda, 'Parte 3/3 B1: se abre la cuenta espejo de Deuda.').toBeTruthy();
    expect(await saldo(espejoInv), 'Parte 3/3 B1: la cuenta espejo sembrada iguala saldo previo más ajuste.')
      .toBe(await esperadoEspejo(neg.libroId, 'inversion_negocios'));
    expect(await saldo(espejoInv)).toBe('12000000');
    expect(await saldo(espejoPres)).toBe('5000000');
    expect(await saldo(espejoDeuda, 'haber')).toBe('4000000');
    await comprobarTresEspejos('aporte f13');

    const [iniInv] = await conPostgres((bd) => bd<{
      id: string; fecha: string; tipo: string; actor_tipo: string; aprobado_por: string | null;
      operacion_id: string | null; registrado_por: string; canal: string;
    }[]>`
      select id, fecha::text, tipo, actor_tipo, aprobado_por, operacion_id, registrado_por, canal
      from public.asientos
      where libro_id = ${per.libroId}::uuid and motivo = 'Inversión inicial en Taller P3 Previo'
    `);
    expect(iniInv, 'Parte 3/3 B1: la siembra del espejo es manual, de proceso, sin aprobador ni operación_id.')
      .toMatchObject({
        fecha: per.arranque, tipo: 'manual', actor_tipo: 'proceso', aprobado_por: null, operacion_id: null,
        registrado_por: contadorSesion.id, canal: 'app',
      });
    const detIni = await detalleAsiento(iniInv.id);
    expect(detIni.renglones).toHaveLength(2);
    expect(detIni.renglones.find((r) => r.debe !== '0')).toMatchObject({ cuenta_id: espejoInv, debe: '10000000', haber: '0' });
    expect(detIni.renglones.find((r) => r.haber !== '0')).toMatchObject({ cuenta_id: pat, debe: '0', haber: '10000000' });
    const [iniPres] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.asientos
      where libro_id = ${per.libroId}::uuid and motivo = 'Préstamo inicial a Taller P3 Previo'
    `);
    const detPres = await detalleAsiento(iniPres.id);
    expect(detPres.renglones.find((r) => r.debe !== '0')).toMatchObject({ cuenta_id: espejoPres, debe: '5000000', haber: '0' });
    expect(detPres.renglones.find((r) => r.haber !== '0')).toMatchObject({ cuenta_id: pat, debe: '0', haber: '5000000' });
    const [iniDeuda] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.asientos
      where libro_id = ${per.libroId}::uuid and motivo = 'Deuda inicial con Taller P3 Previo'
    `);
    const detDeuda = await detalleAsiento(iniDeuda.id);
    expect(detDeuda.renglones.find((r) => r.debe !== '0')).toMatchObject({ cuenta_id: pat, debe: '4000000', haber: '0' });
    expect(detDeuda.renglones.find((r) => r.haber !== '0')).toMatchObject({ cuenta_id: espejoDeuda, debe: '0', haber: '4000000' });

    const aperturas = await conPostgres((bd) => bd<{ rol_espejo: string; corte_numero_asiento: number }[]>`
      select rol_espejo, corte_numero_asiento from finperz_privado.aperturas_espejo
      where negocio_libro_id = ${neg.libroId}::uuid order by rol_espejo
    `);
    expect(aperturas, 'Parte 3/3 B1: se graban los cortes de apertura de los tres roles.')
      .toEqual([
        { rol_espejo: 'deudas_con_negocios', corte_numero_asiento: 3 },
        { rol_espejo: 'inversion_negocios', corte_numero_asiento: 1 },
        { rol_espejo: 'prestamos_a_negocios', corte_numero_asiento: 2 },
      ]);

    const opRetiro = await registrarIncluido(contadorActor, neg, 'retiro', '2026-06-03', '3000000', {
      monto_ganancia_centavos: '0', monto_devolucion_centavos: '3000000',
    });
    expect((await operacionDe(opRetiro.asiento_negocio_id)).asiento_ajuste_apertura_id).toBeTruthy();
    expect(await saldo(espejoInv), 'Parte 3/3 B1: retiro f13 del contador con devolución deja el espejo positivo.')
      .toBe('9000000');
    await comprobarTresEspejos('retiro f13');

    const opDevPres = await registrarIncluido(contadorActor, neg, 'devolucion_prestamo_a_negocio', '2026-06-04', '2000000');
    expect((await operacionDe(opDevPres.asiento_negocio_id)).asiento_ajuste_apertura_id).toBeTruthy();
    expect(await saldo(espejoPres)).toBe('3000000');
    await comprobarTresEspejos('devolución préstamo al negocio f13');

    const opDevDeuda = await registrarIncluido(contadorActor, neg, 'devolucion_prestamo_de_negocio', '2026-06-05', '1500000');
    expect((await operacionDe(opDevDeuda.asiento_negocio_id)).asiento_ajuste_apertura_id).toBeTruthy();
    expect(await saldo(espejoDeuda, 'haber')).toBe('2500000');
    await comprobarTresEspejos('devolución préstamo del negocio f13');

    // La dueña operando después no vuelve a sembrar ni duplica cuentas/asientos, y el invariante sigue.
    const opDuenia = await registrarIncluido(actor, neg, 'aporte', '2026-06-06', '1000000', {
      cuenta_personal_id: per.efectivoId,
    });
    expect((await operacionDe(opDuenia.asiento_negocio_id)).estado_espejo).toBe('incluida_en_apertura');
    const [cuentasEspejo] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.cuentas
      where libro_id = ${per.libroId}::uuid and negocio_id = ${neg.sujetoId}::uuid
    `);
    expect(cuentasEspejo.n, 'Parte 3/3 B1: no se duplican cuentas espejo al operar después la dueña.').toBe(3);
    const [siembras] = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.asientos
      where libro_id = ${per.libroId}::uuid
        and motivo in ('Inversión inicial en Taller P3 Previo', 'Préstamo inicial a Taller P3 Previo',
          'Deuda inicial con Taller P3 Previo')
    `);
    expect(siembras.n, 'Parte 3/3 B1: la siembra inicial se hace una sola vez.').toBe(3);
    expect(await saldo(espejoInv)).toBe('10000000');
    await comprobarTresEspejos('aporte f13 de la dueña');

    // Primer f13 del contador directo como retiro con devolución sobre negocio post-activación con capital previo.
    const negR = await crearNegocio(sesion, actor, 'Taller P3 Previo Retiro', '20444449110');
    await asientoManual(actor, negR.libroId, '2026-06-01', 'Capital inicial P3 retiro previo', [
      { cuenta_id: negR.cajaId, debe: '50000000' }, { cuenta_id: negR.capitalId, haber: '50000000' },
    ]);
    const opR = await registrarIncluido(contadorActor, negR, 'retiro', '2026-06-02', '10000000', {
      monto_ganancia_centavos: '0', monto_devolucion_centavos: '10000000',
    });
    const filaR = await operacionDe(opR.asiento_negocio_id);
    expect(filaR.estado_espejo).toBe('incluida_en_apertura');
    expect(filaR.asiento_ajuste_apertura_id).toBeTruthy();
    const espejoR = await cuentaEspejo(per.libroId, negR.sujetoId, 'inversion_negocios');
    expect(await saldo(espejoR), 'Parte 3/3 B1: retiro f13 como primer movimiento no deja el espejo negativo.')
      .toBe('40000000');
    expect(await saldo(espejoR)).toBe(await esperadoEspejo(negR.libroId, 'inversion_negocios'));
    const [iniR] = await conPostgres((bd) => bd<{
      fecha: string; actor_tipo: string; aprobado_por: string | null; operacion_id: string | null;
    }[]>`
      select fecha::text, actor_tipo, aprobado_por, operacion_id from public.asientos
      where libro_id = ${per.libroId}::uuid and motivo = 'Inversión inicial en Taller P3 Previo Retiro'
    `);
    expect(iniR).toMatchObject({
      fecha: per.arranque, actor_tipo: 'proceso', aprobado_por: null, operacion_id: null,
    });
    const aperturasR = await conPostgres((bd) => bd<{ rol_espejo: string; corte_numero_asiento: number }[]>`
      select rol_espejo, corte_numero_asiento from finperz_privado.aperturas_espejo
      where negocio_libro_id = ${negR.libroId}::uuid
    `);
    expect(aperturasR, 'Parte 3/3 B1: el negocio con solo capital previo graba su corte de Inversión.')
      .toEqual([{ rol_espejo: 'inversion_negocios', corte_numero_asiento: 1 }]);
  }, 60_000);

  test('Parte 3/3 · piso del espejo: f13 del contador que reduce con pendientes simultáneos se rechaza en los 3 roles', async () => {
    const hoy = await hoyArgentina();
    const { sesion, actor } = await nuevaPersona('p3.b2piso');
    const neg = await crearNegocio(sesion, actor, 'Taller P3 Piso', '20444449129');
    const per = await inicializar(actor);
    const espejos = [
      ['inversion_negocios', 'debe'], ['prestamos_a_negocios', 'debe'], ['deudas_con_negocios', 'haber'],
    ] as const;
    const espejoIds = [] as string[];
    for (const [rol] of espejos) espejoIds.push(await cuentaEspejo(per.libroId, neg.sujetoId, rol));

    // Pendientes simultáneos cargados hoy por el contador: las tres cuentas espejo personales quedan en $ 0.
    for (const tipo of ['aporte', 'prestamo_a_negocio', 'prestamo_de_negocio'] as const) {
      const op = await registrarIncluido(contadorActor, neg, tipo, hoy, '5000000');
      expect((await operacionDe(op.asiento_negocio_id)).estado_espejo).toBe('pendiente_personal');
    }
    for (const [i, [rol, lado]] of espejos.entries()) {
      expect(await saldo(espejoIds[i], lado), `Parte 3/3 B2: espejo en cero antes del intento (${rol}).`).toBe('0');
    }

    const estado = () => conPostgres((bd) => bd<{
      ops: number; asientos_negocio: number; asientos_personal: number; propuestas: number; auditoria: number;
    }[]>`
      select
        (select count(*)::int from public.operaciones_vinculadas where negocio_libro_id = ${neg.libroId}::uuid) as ops,
        (select count(*)::int from public.asientos where libro_id = ${neg.libroId}::uuid) as asientos_negocio,
        (select count(*)::int from public.asientos where libro_id = ${per.libroId}::uuid) as asientos_personal,
        (select count(*)::int from public.propuestas_personales where libro_id = ${per.libroId}::uuid) as propuestas,
        (select count(*)::int from public.auditoria where sujeto_id in (${neg.sujetoId}::uuid, ${per.sujetoId}::uuid)) as auditoria
    `);
    const antes = await estado();

    const intentos = [
      { tipo: 'retiro', extra: { monto_ganancia_centavos: '0', monto_devolucion_centavos: '5000000' }, rol: 'inversion_negocios' },
      { tipo: 'devolucion_prestamo_a_negocio', extra: {}, rol: 'prestamos_a_negocios' },
      { tipo: 'devolucion_prestamo_de_negocio', extra: {}, rol: 'deudas_con_negocios' },
    ] as const;
    for (const intento of intentos) {
      let msg = '';
      let codigo = '';
      try {
        await registrarIncluido(contadorActor, neg, intento.tipo, '2026-06-01', '5000000', intento.extra);
      } catch (err) {
        msg = err instanceof Error ? err.message : String(err);
        codigo = err instanceof Error ? String((err as { codigo?: unknown }).codigo ?? '') : '';
      }
      expect(msg, `Parte 3/3 B2: f13 del contador que reduce el espejo se rechaza con 409 genérico (${intento.rol}).`)
        .toBe(ERROR_AJUSTE);
      expect(codigo).toBe('conflicto');
      expect(msg, `Parte 3/3 B2: el rechazo no filtra saldos, fechas ni datos personales (${intento.rol}).`)
        .not.toMatch(/\d{2}\/\d{2}\/\d{4}|\$\s*\d|saldo|espejo|pendiente|libro/i);
      expect(await estado(), `Parte 3/3 B2: la falla deshace toda la operación (${intento.rol}).`).toEqual(antes);
      for (const [i, [rol, lado]] of espejos.entries()) {
        expect(await saldo(espejoIds[i], lado), `Parte 3/3 B2: espejo sigue en cero (${rol}).`).toBe('0');
        expect(await saldo(espejoIds[i], lado), `Parte 3/3 B2: espejo = esperado tras rechazo (${rol}).`)
          .toBe(await esperadoEspejo(neg.libroId, rol));
      }
    }
  }, 60_000);

  test('Parte 3/3 · f13 dentro de SAVEPOINT y Transición 4 rechaza la marca en una transacción posterior', async () => {
    const { sesion, actor } = await nuevaPersona('p3.b3contexto');
    const neg = await crearNegocio(sesion, actor, 'Taller P3 Contexto', '20444449137');
    const per = await inicializar(actor);

    let asientoNegocioId = '';
    let msgSavepoint = '';
    await conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await comoUsuarioSQL(tx, contadorSesion.id, { actor_tipo: 'persona', canal: 'app' });
        await tx.savepoint(async (sp) => {
          const [fila] = await sp<{ respuesta: { operacion_id: string; asiento_negocio_id: string } }[]>`
            select respuesta from public.ejecutar_comando(
              ${randomUUID()}::uuid, 'registrar_operacion_vinculada',
              ${JSON.stringify({
                tipo: 'aporte', negocio_libro_id: neg.libroId, cuenta_negocio_id: neg.cajaId,
                fecha: '2026-06-01', monto_centavos: '1500000',
              })}::text::jsonb
            )
          `;
          asientoNegocioId = fila.respuesta.asiento_negocio_id;
        }).catch((err) => {
          msgSavepoint = err instanceof Error ? err.message : String(err);
        });
        expect(msgSavepoint, 'Parte 3/3 B3: f13 del contador funciona dentro de un SAVEPOINT.').toBe('');
        const [guc] = await tx<{ v: string | null }[]>`
          select nullif(current_setting('finperz.ajuste_apertura_operacion', true), '') as v
        `;
        expect(guc.v, 'Parte 3/3 B3: el contexto local del ajuste se limpia tras el UPDATE.').toBeNull();
      });
    });
    const op = await operacionDe(asientoNegocioId);
    expect(op.estado_espejo, 'Parte 3/3 B3: f13 del contador funciona dentro de un SAVEPOINT.').toBe('incluida_en_apertura');
    expect(op.asiento_ajuste_apertura_id, 'Parte 3/3 B3: f13 dentro de SAVEPOINT fija la marca y el ajuste.').toBeTruthy();
    const espejo = await cuentaEspejo(per.libroId, neg.sujetoId, 'inversion_negocios');
    expect(await saldo(espejo)).toBe(await esperadoEspejo(neg.libroId, 'inversion_negocios'));

    // Fila incluida_en_apertura sin ajuste (retiro f13 100 % ganancia) y un asiento manual de proceso que cumple
    // los requisitos de la Transición 4; el UPDATE en una transacción posterior igual debe rechazarse.
    const negR = await crearNegocio(sesion, actor, 'Taller P3 Contexto Retiro', '20444449145');
    await asientoManual(actor, negR.libroId, '2026-06-01', 'Ventas P3 contexto', [
      { cuenta_id: negR.cajaId, debe: '5000000' }, { cuenta_id: negR.ventasId, haber: '5000000' },
    ]);
    const opRetiro = await registrarIncluido(contadorActor, negR, 'retiro', '2026-06-02', '5000000');
    const filaRetiro = await operacionDe(opRetiro.asiento_negocio_id);
    expect(filaRetiro.estado_espejo).toBe('incluida_en_apertura');
    expect(filaRetiro.asiento_ajuste_apertura_id).toBeNull();
    const pat = await patrimonioDe(per.libroId);
    const [moneda] = await conPostgres((bd) => bd<{ m: string }[]>`
      select moneda_base as m from public.libros where id = ${per.libroId}::uuid
    `);
    const asientoForjado = await conPostgres(async (bd) => {
      let id = '';
      await bd.begin(async (tx) => {
        const [a] = await tx<{ id: string }[]>`
          insert into public.asientos (
            libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por, operacion_id
          ) values (
            ${per.libroId}::uuid, ${per.arranque}::date, 'manual', 'Intento de marca P3',
            ${contadorSesion.id}::uuid, 'proceso', 'app', null, ${filaRetiro.id}::uuid
          ) returning id
        `;
        await tx`
          insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
          values (${a.id}::uuid, 1, ${per.efectivoId}::uuid, 100, 0, ${moneda.m}::text),
                 (${a.id}::uuid, 2, ${pat}::uuid, 0, 100, ${moneda.m}::text)
        `;
        id = a.id;
      });
      return id;
    });

    let msg = '';
    try {
      await conPostgres((bd) => bd`
        update public.operaciones_vinculadas
        set asiento_ajuste_apertura_id = ${asientoForjado}::uuid
        where id = ${filaRetiro.id}::uuid
      `);
    } catch (err) {
      msg = err instanceof Error ? err.message : String(err);
    }
    expect(msg, 'Parte 3/3 B3: la Transición 4 rechaza la marca de ajuste en una transacción posterior.')
      .toContain('no se edita');
    const [despues] = await conPostgres((bd) => bd<{ marca: string | null }[]>`
      select asiento_ajuste_apertura_id as marca from public.operaciones_vinculadas
      where id = ${filaRetiro.id}::uuid
    `);
    expect(despues.marca, 'Parte 3/3 B3: la marca rechazada queda nula.').toBeNull();
  }, 60_000);
});
