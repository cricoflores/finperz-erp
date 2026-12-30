// R1-F · Cierre de noviembre con archivos inventados y controles negativos reversibles.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { fudoCierreEjemplo, estructuraCierreEjemplo } from '../../fixtures/fudo-cierre-ejemplo';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarControlCierreFudo, consultarPeriodo, ejecutarComando,
  importarFudo, listarPropuestas, prepararCierre, UsuarioAutenticado,
} from '../../packages/motor/src';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor } from './entorno';

const mes = '2026-11';
const fecha = '2026-11-02';
let dueno: UsuarioAutenticado;
let libro: string;
let caja: string;
let ventas: string;
let gastos: string;
let retiros: string;
let factor: Awaited<ReturnType<typeof entrar>>['segundoFactor'];

type Operacion = Parameters<typeof ejecutarComando>[1];
const comando = (op: Operacion, datos: object) => ejecutarComando(dueno, op, randomUUID(), datos);
const control = <C extends 'caja' | 'ventas' | 'bandeja' | 'arqueos'>(nombre: C) => consultarControlCierreFudo(dueno, libro, mes, nombre);

async function abrirLibroCierre(persona: UsuarioAutenticado) {
  const operar = (op: Operacion, datos: object) => ejecutarComando(persona, op, randomUUID(), datos);
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const n = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia',
    forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: {
      cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo',
      categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
    },
  });
  const libroId = String(n.libro_id);
  await operar('guardar_estructura', { sujeto_id: n.sujeto_id, estructura: estructuraCierreEjemplo });
  await operar('guardar_mapa_cobro', { libro_id: libroId });
  await operar('guardar_stock_inicial', { libro_id: libroId, modo: 'total', total_centavos: '100000' });
  await operar('abrir_libro', {
    libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  return libroId;
}

beforeAll(async () => {
  await prepararMotor();
  const sesion = await entrar(`cierre-${randomUUID()}@example.com`, true);
  factor = sesion.segundoFactor;
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'api');
  libro = await abrirLibroCierre(dueno);
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  caja = cuenta('1.1.01.01');
  ventas = cuenta('4.1.01');
  gastos = cuenta('5.3.02');
  retiros = cuenta('3.1.02.01');
  await comando('configurar_medio_pago', { libro_id: libro, nombre: 'Efectivo', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: caja });
  for (const archivo of await fudoCierreEjemplo()) {
    await importarFudo(dueno, randomUUID(), { libro_id: libro, ...archivo });
  }
}, 60_000);
afterAll(liberarMotor);

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, anterior: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(anterior), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(anterior, nuevo));
}

const SQL_CONTROL_RANGO = 'finperz_privado.control_fudo_rango(uuid,date,date,text)';
const SQL_CAJA = 'finperz_privado.caja_cierre_fudo(uuid,date,date)';
const SQL_USA_FUDO = 'finperz_privado.cierre_usa_fudo(uuid,date)';
const SQL_LEER = 'public.consultar_control_cierre_fudo(uuid,date,text)';

async function enSql(tx: TransaccionPrueba, operacion: Operacion, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

function prepararEnSql(tx: TransaccionPrueba, mesFecha = '2026-11-01') {
  return tx.savepoint((sp) => enSql(sp, 'preparar_cierre', {
    libro_id: libro, mes: mesFecha, resultado_control: 'advertencia',
  }));
}

async function controlEnSql(tx: TransaccionPrueba, nombre: string) {
  const [{ datos }] = await tx<{ datos: { estado: string } }[]>`
    select public.consultar_control_cierre_fudo(${libro}, ${mes + '-01'}, ${nombre}) as datos`;
  return datos;
}

function partidaEntreCuentas(debe: string, haber: string, fechaAsiento: string) {
  return comando('registrar_asiento', {
    libro_id: libro, fecha: fechaAsiento, tipo: 'manual', motivo: 'Ajuste de un centavo de prueba',
    renglones: [{ cuenta_id: debe, debe: '1' }, { cuenta_id: haber, haber: '1' }],
  });
}

// Asiento manual histórico (anterior a #519) para probar la guarda del cierre sobre datos ya cargados.
async function asientoLegado(tx: TransaccionPrueba, fechaAsiento: string, debe: string, haber: string, monto: string, motivo: string) {
  await tx`reset role`;
  const [{ id }] = await tx<{ id: string }[]>`
    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (${libro}, ${fechaAsiento}::date, 'manual', ${motivo}, ${dueno.id}, 'persona', 'api') returning id`;
  await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values (${id}, 1, ${debe}, ${monto}::bigint, 0, 'ARS'), (${id}, 2, ${haber}, 0, ${monto}::bigint, 'ARS')`;
  return id;
}

async function partidaLegadaEntreCuentas(debe: string, haber: string, fechaAsiento: string) {
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      await asientoLegado(tx as unknown as TransaccionPrueba, fechaAsiento, debe, haber, '1', 'Ajuste de un centavo de prueba');
    });
  });
}

test('cuadra caja diaria y ventas, resuelve la bandeja y verifica de nuevo al bloquear', async () => {
  const clave = randomUUID();
  const preparar = () => prepararCierre(dueno, clave, { libro_id: libro, mes, resultado_control: 'ok' });

  expect(await control('caja')).toMatchObject({
    estado: 'advertencia', libro_centavos: '100000', fudo_centavos: '106000',
    primer_dia: { fecha, diferencia_centavos: '-10000', renglones_fudo: [{ linea: 2, importe_centavos: '10000', asiento_id: null }] },
  });
  expect(await control('ventas')).toMatchObject({ estado: 'esperando', medios_pendientes: ['QR de prueba'] });
  expect(await control('bandeja')).toMatchObject({ estado: 'esperando', propuestas: 5 });
  await expect(preparar()).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('caja, ventas, bandeja') });

  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.preparar_cierre(uuid,date,text,text,text)',
      'perform finperz_privado.exigir_controles_cierre_fudo(p_libro, p_mes);', 'null;');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const intentar = () => tx.savepoint((sp) => sp`
      select * from public.ejecutar_comando(${randomUUID()}, 'preparar_cierre',
        jsonb_build_object('libro_id', ${libro}::uuid, 'mes', '2026-11-01', 'resultado_control', 'ok'))`);
    await expect(expect(intentar()).rejects.toMatchObject({ code: 'FZ409' })).rejects.toThrow(/promise resolved .* instead of rejecting/);
  });

  for (const mutante of [false, true]) {
    // d4: noviembre solo se reconoce por las propuestas cuando la estructura no indica Fudo.
    await enTransaccionDePrueba(async (tx) => {
      await tx`update public.estructuras_negocio set estructura = estructura - 'punto_venta'
        where sujeto_id = (select sujeto_id from public.libros where id = ${libro})`;
      if (mutante) await cambiarFuncion(tx, SQL_USA_FUDO, "and p.fudo_tipo in (", "and false and p.fudo_tipo in (");
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      const comprobar = () => expect(prepararEnSql(tx)).rejects.toMatchObject({ code: 'FZ409', message: expect.stringContaining('caja, ventas, bandeja') });
      if (mutante) await expect(comprobar()).rejects.toThrow(/promise resolved .* instead of rejecting/);
      else await comprobar();
    });
    // d5: diciembre no tiene importaciones. Solo la estructura indica que usa Fudo.
    await enTransaccionDePrueba(async (tx) => {
      if (mutante) await cambiarFuncion(tx, SQL_USA_FUDO, "e.estructura->>'punto_venta' = 'fudo'", 'false');
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      if (!mutante) {
        await expect(tx.savepoint((sp) => enSql(sp, 'registrar_asiento', {
          libro_id: libro, fecha: '2026-12-02', tipo: 'manual', motivo: 'Gasto de prueba sin importar',
          renglones: [{ cuenta_id: gastos, debe: '1000' }, { cuenta_id: caja, haber: '1000' }],
        }))).rejects.toMatchObject({ code: 'FZ400', constraint_name: 'caja_local_solo_fudo' });
      }
      await asientoLegado(tx, '2026-12-02', gastos, caja, '1000', 'Gasto de prueba sin importar');
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      const comprobar = () => expect(prepararEnSql(tx, '2026-12-01')).rejects.toMatchObject({
        code: 'FZ409', message: 'Todavía no se puede cerrar: revisá caja.',
      });
      if (mutante) await expect(comprobar()).rejects.toThrow(/promise resolved .* instead of rejecting/);
      else await comprobar();
    });
  }

  const ajeno = await entrar(`cierre-otro-${randomUUID()}@example.com`, true);
  const personaAjena = await UsuarioAutenticado.desdeToken(ajeno.token, 'api');
  await expect(consultarControlCierreFudo(personaAjena, libro, mes, 'caja')).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_LEER, "and public.tiene_permiso(sujeto_id, 'ver')", '');
    await comoUsuarioSQL(tx, ajeno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(expect(controlEnSql(tx, 'caja')).rejects.toMatchObject({ code: 'P0002' })).rejects.toThrow(/promise resolved .* instead of rejecting/);
  });

  await comando('configurar_medio_pago', { libro_id: libro, nombre: 'QR de prueba', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: retiros });
  const ventaConPropina = (await listarPropuestas(dueno, libro, 'pendiente'))
    .find((p) => p.fudo_propina_centavos === '400')!;
  await comando('corregir_propuesta', { propuesta_id: ventaConPropina.id, aprobar_revision_propina: true });
  for (const dia of [fecha, '2026-11-17']) await comando('confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: dia });
  expect(await control('ventas')).toMatchObject({ estado: 'ok', fudo_centavos: '12500', libro_centavos: '12500' });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CONTROL_RANGO, 'then -p.importe else p.importe end), 0),',
      'then -p.importe else p.importe + p.fudo_propina end), 0),');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarVentaSinPropina = async () => expect(await controlEnSql(tx, 'ventas')).toMatchObject({ estado: 'ok' });
    await expect(comprobarVentaSinPropina()).rejects.toThrow(/to match object/);
  });
  expect(await control('caja')).toMatchObject({
    estado: 'advertencia', primer_dia: { fecha: '2026-11-14', diferencia_centavos: '1000',
      renglones_fudo: [{ archivo: 'gastos-noviembre.xlsx', linea: 2, importe_centavos: '-1000' }] },
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CONTROL_RANGO, 'and p.asiento_id is null and not p.descartada;', 'and false;');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarBandeja = async () => expect(await controlEnSql(tx, 'bandeja')).toMatchObject({ estado: 'esperando', propuestas: 2 });
    await expect(comprobarBandeja()).rejects.toThrow(/to match object/);
  });

  const propuestas = await listarPropuestas(dueno, libro, 'pendiente');
  for (const propuesta of propuestas) {
    await comando('corregir_propuesta', {
      propuesta_id: propuesta.id, contrapartida_id: propuesta.fudo_tipo === 'gasto' ? gastos : retiros,
    });
    await comando('confirmar_propuestas', { libro_id: libro, propuestas: [propuesta.id] });
  }
  expect(await control('bandeja')).toEqual({ estado: 'ok', propuestas: 0, costos: 0 });
  expect(await control('caja')).toMatchObject({ estado: 'ok', fudo_centavos: '106000', primer_dia: null });

  for (const sinContarCostos of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      await tx`insert into public.costos_fudo_pendientes (libro_id, venta_id, fecha, adiciones, faltantes)
        values (${libro}, 'Costo de prueba', '2026-11-12', '[]', '["producto_sin_costo"]')`;
      if (sinContarCostos) await cambiarFuncion(tx, SQL_CONTROL_RANGO, 'where c.libro_id = p_libro and c.fecha',
        'where false and c.libro_id = p_libro and c.fecha');
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      const comprobar = async () => {
        expect(await controlEnSql(tx, 'bandeja')).toEqual({ estado: 'esperando', propuestas: 0, costos: 1 });
        await expect(prepararEnSql(tx)).rejects.toMatchObject({ code: 'FZ409', message: 'Todavía no se puede cerrar: revisá bandeja.' });
      };
      if (sinContarCostos) {
        await expect(comprobar()).rejects.toThrow(/to deeply equal/);
        await expect(prepararEnSql(tx)).resolves.toHaveProperty('id');
      } else {
        await comprobar();
      }
    });
  }

  for (const sinValidarMotivo of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinValidarMotivo) await tx`alter table public.arqueos_caja disable trigger arqueos_caja_motivo_fudo`;
      await asientoLegado(tx, '2026-11-20', gastos, caja, '1000', 'Gasto manual de prueba');
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      const datos = { libro_id: libro, fecha: '2026-11-20', saldo_contado_centavos: '105500' };
      const registrar = () => tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', datos));
      const exigirMotivo = () => expect(registrar()).rejects.toMatchObject({
        code: 'FZ400', message: expect.stringContaining('contra Fudo exige un motivo'),
      });
      if (sinValidarMotivo) {
        await expect(exigirMotivo()).rejects.toThrow(/promise resolved .* instead of rejecting/);
        // También cubre un arqueo histórico que quedó sin motivo antes del cambio.
        expect(await controlEnSql(tx, 'arqueos')).toEqual({ estado: 'advertencia', fechas_sin_motivo: ['2026-11-20'] });
        expect(await controlEnSql(tx, 'caja')).toMatchObject({ estado: 'advertencia', primer_dia: {
          fecha: '2026-11-20', diferencia_centavos: '-1000',
        } });
        await expect(prepararEnSql(tx)).rejects.toMatchObject({ code: 'FZ409', message: 'Todavía no se puede cerrar: revisá caja, arqueos.' });
      } else {
        await exigirMotivo();
        expect(await enSql(tx, 'registrar_arqueo_caja', { ...datos, motivo: 'Gasto de prueba fuera de Fudo' }))
          .toMatchObject({ diferencia_centavos: '0', asiento_id: null });
        expect(await controlEnSql(tx, 'arqueos')).toEqual({ estado: 'ok', fechas_sin_motivo: [] });
        expect(await controlEnSql(tx, 'caja')).toMatchObject({ estado: 'ok', libro_centavos: '105000', fudo_centavos: '105000' });
      }
    });
  }

  for (const sinCortePorFecha of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinCortePorFecha) await cambiarFuncion(tx, SQL_CAJA,
        'and (p_fecha_arqueo is null or q.fecha < p_fecha_arqueo)', '');
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });

      const datos = { libro_id: libro, fecha: '2026-11-21', saldo_contado_centavos: '106777' };
      expect(await enSql(tx, 'registrar_arqueo_caja', { ...datos, motivo: 'Diferencia de caja de prueba' }))
        .toMatchObject({ diferencia_centavos: '277', asiento_id: expect.any(String) });
      const recontar = () => tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', datos));
      const exigirMotivo = () => expect(recontar()).rejects.toMatchObject({
        code: 'FZ400', message: expect.stringContaining('contra Fudo exige un motivo'),
      });
      if (sinCortePorFecha) {
        await expect(exigirMotivo()).rejects.toThrow(/promise resolved .* instead of rejecting/);
      } else {
        await exigirMotivo();
      }
    });
  }

  await expect(comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-23', saldo_contado_centavos: '105999',
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('exige un motivo') });
  await comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-23', saldo_contado_centavos: '105999', motivo: 'Vuelto de prueba',
  });
  expect(await control('caja')).toMatchObject({ estado: 'ok', libro_centavos: '105999', fudo_centavos: '105999' });
  expect(await control('arqueos')).toMatchObject({ estado: 'ok' });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.arqueos_caja drop constraint arqueos_caja_check`;
    await tx`update public.arqueos_caja set motivo = null where libro_id = ${libro}`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await controlEnSql(tx, 'arqueos')).toMatchObject({ estado: 'advertencia', fechas_sin_motivo: ['2026-11-23'] });
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.arqueos_caja drop constraint arqueos_caja_check`;
    await tx`update public.arqueos_caja set motivo = null where libro_id = ${libro}`;
    await cambiarFuncion(tx, SQL_CAJA, 'from saldos where falta_motivo', 'from saldos where false');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const exigirMotivo = async () => expect(await controlEnSql(tx, 'arqueos')).toMatchObject({ estado: 'advertencia' });
    await expect(exigirMotivo()).rejects.toThrow(/to match object/);
  });

  const { id } = await preparar();
  expect(await preparar()).toMatchObject({ id });
  const periodo = String(id);
  const autorizar = () => aprobarCierre(dueno, randomUUID(), periodo, { segundo_factor: factor() });
  await expect(aprobarCierre(dueno, randomUUID(), periodo, {})).rejects.toMatchObject({ codigo: 'prohibido' });

  await partidaLegadaEntreCuentas(caja, ventas, '2026-11-27');
  expect(await control('caja')).toMatchObject({ estado: 'advertencia', primer_dia: { fecha: '2026-11-27', diferencia_centavos: '1' } });
  expect(await control('ventas')).toMatchObject({ estado: 'advertencia', diferencia_centavos: '1' });
  await expect(autorizar()).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('caja, ventas') });
  expect(await consultarPeriodo(dueno, libro, mes)).toMatchObject({ estado: 'listo_para_cerrar', aprobado_por: null });

  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CAJA, 'where libro <> fudo order by fecha limit 1', 'where false order by fecha limit 1');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarCentavo = async () => expect(await controlEnSql(tx, 'caja')).toMatchObject({ estado: 'advertencia' });
    await expect(comprobarCentavo()).rejects.toThrow(/to match object/);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CONTROL_RANGO, "when v_libro_ventas <> v_fudo_ventas then 'advertencia'", '');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarCentavo = async () => expect(await controlEnSql(tx, 'ventas')).toMatchObject({ estado: 'advertencia' });
    await expect(comprobarCentavo()).rejects.toThrow(/to match object/);
  });

  await partidaLegadaEntreCuentas(ventas, caja, '2026-11-28');
  expect(await control('caja')).toMatchObject({
    estado: 'advertencia', diferencia_centavos: '0', primer_dia: { fecha: '2026-11-27', diferencia_centavos: '1' },
  });
  await expect(autorizar()).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('caja') });

  await comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-27', saldo_contado_centavos: '106000', motivo: 'Ingreso de prueba fuera de Fudo',
  });
  await comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-28', saldo_contado_centavos: '105999', motivo: 'Reversa del ingreso de prueba',
  });
  expect(await autorizar()).toMatchObject({ estado: 'cerrado', aprobado_por: dueno.id });
  await expect(partidaEntreCuentas(caja, ventas, '2026-11-29')).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('está cerrado') });
}, 120_000);

test('espera una importación Fudo en curso y rechaza el cierre si deja una propuesta', async () => {
  const sesion = await entrar(`cierre-carrera-${randomUUID()}@example.com`, true);
  const persona = await UsuarioAutenticado.desdeToken(sesion.token, 'api');
  const libroId = await abrirLibroCierre(persona);
  const { id } = await prepararCierre(persona, randomUUID(), { libro_id: libroId, mes, resultado_control: 'ok' });
  let avisarImportada!: (pid: number) => void;
  let avisarFallo!: (error: unknown) => void;
  const esperaImportacion = new Promise<number>((resolve, reject) => {
    avisarImportada = resolve;
    avisarFallo = reject;
  });
  let confirmarImportacion!: () => void;
  const esperaConfirmacion = new Promise<void>((resolve) => { confirmarImportacion = resolve; });

  const importacion = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await enSql(tx, 'importar_fudo', {
      libro_id: libroId, formato: 'fudo_movimientos_caja', nombre_archivo: 'retiro-de-prueba.xlsx',
      huella: randomBytes(32).toString('hex'), filas: [{
        linea: 2, fecha: '2026-11-21', concepto: 'Retiro de prueba', sentido: 'salida',
        importe: '1000', tipo_movimiento: 'movimiento_caja', detalle: { comentario: 'Retiro de prueba' },
      }],
    })).toMatchObject({ propuestas: 1 });
    avisarImportada(pid);
    await esperaConfirmacion;
  })).catch((error: unknown) => { avisarFallo(error); return error; });

  const pidImportacion = await esperaImportacion;
  const aprobacion = aprobarCierre(persona, randomUUID(), String(id), { segundo_factor: sesion.segundoFactor() })
    .then((datos) => ({ datos }), (error: unknown) => ({ error }));

  try {
    await conPostgres(async (bd) => {
      await expect.poll(async () => {
        const [{ esperando }] = await bd<{ esperando: boolean }[]>`
          select exists (select 1 from pg_stat_activity a where ${pidImportacion} = any(pg_blocking_pids(a.pid))) as esperando`;
        return esperando;
      }, { timeout: 8000, message: 'La aprobación debe esperar el bloqueo del libro que tiene la importación.' }).toBe(true);
    });
  } finally {
    confirmarImportacion();
    await Promise.all([importacion, aprobacion]);
  }

  expect(await importacion).toBeUndefined();
  expect(await aprobacion).toMatchObject({ error: { codigo: 'conflicto', message: expect.stringContaining('bandeja') } });
  expect(await consultarPeriodo(persona, libroId, mes)).toMatchObject({ estado: 'listo_para_cerrar', aprobado_por: null });
  expect(await consultarControlCierreFudo(persona, libroId, mes, 'bandeja'))
    .toEqual({ estado: 'esperando', propuestas: 1, costos: 0 });
}, 60_000);
