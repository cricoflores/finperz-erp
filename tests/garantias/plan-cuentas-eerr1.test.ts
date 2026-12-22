// EERR 1 (#241): plan de cuentas ampliado y renglón de resultado por cuenta. Datos inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as registrarAsiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { POST as cargarPlan, GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { GET as verResultado } from '../../apps/web/app/api/v1/libros/[id]/resultado/route';
import { POST as crearSubcuenta } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src';
import {
  conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

beforeAll(prepararMotor);
afterAll(liberarMotor);

const enRojo = { name: 'AssertionError' };
const MIGRACION = readFileSync(
  new URL('../../supabase/migrations/20261223120000_plan_cuentas_renglon_resultado.sql', import.meta.url), 'utf8',
);
const MIGRACION_SIN_TRANSACCION = MIGRACION.replace(/^\s*begin;\s*$/m, '').replace(/^\s*commit;\s*$/m, '');
const CODIGOS_NUEVOS = [
  '4.2', '4.2.01', '4.2.02', '4.3', '4.3.01', '5.1.02', '5.1.03',
  '5.3.13', '5.3.14', '5.3.15', '5.7', '5.7.01',
] as const;
const RUBROS_NUEVOS = ['4.2', '4.3', '5.7'] as const;
const HOJAS_NUEVAS = ['4.2.01', '4.2.02', '4.3.01', '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7.01'] as const;
const RENGLONES = [
  'ventas_salon', 'ventas_delivery', 'otros_ingresos_op', 'descuentos_apps', 'comisiones_venta',
  'impuestos_directos_venta', 'cmv_mercaderia', 'cmv_descartables', 'cmv_otros', 'personal', 'administrativos',
  'comercializacion', 'bancarios', 'diferencias_caja', 'depreciaciones', 'financieros', 'intereses_ganados',
  'impuestos', 'gastos_extraordinarios', 'ingresos_extraordinarios',
] as const;
const ESPERADOS: Record<string, string> = {
  '4.1.03': 'descuentos_apps',
  '4.2': 'otros_ingresos_op',
  '4.2.01': 'otros_ingresos_op',
  '4.2.02': 'intereses_ganados',
  '4.3': 'ingresos_extraordinarios',
  '4.3.01': 'ingresos_extraordinarios',
  '5.1': 'cmv_mercaderia',
  '5.1.01': 'cmv_mercaderia',
  '5.1.02': 'cmv_descartables',
  '5.1.03': 'cmv_otros',
  '5.2.01': 'personal',
  '5.2.04': 'personal',
  '5.3': 'administrativos',
  '5.3.05': 'comisiones_venta',
  '5.3.06': 'bancarios',
  '5.3.08': 'depreciaciones',
  '5.3.09': 'comercializacion',
  '5.3.13': 'administrativos',
  '5.3.14': 'administrativos',
  '5.3.15': 'administrativos',
  '5.4.04': 'impuestos_directos_venta',
  '5.5.04': 'financieros',
  '5.6.01': 'diferencias_caja',
  '5.7': 'gastos_extraordinarios',
  '5.7.01': 'gastos_extraordinarios',
};

async function libroNuevo(nombre = 'Café Inventado EERR 1') {
  const persona = await entrar(`eerr1-${randomUUID()}@example.com`, true);
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(persona.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201) as { id: string };
  const vista = await conEstado(verSujeto(solicitud(persona.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200) as {
    libros: { id: string; nombre: string }[];
  };
  const libro = vista.libros.find((l) => l.nombre === 'Negocio')!.id;
  await conEstado(cargarPlan(solicitud(persona.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const cuentas = await conEstado(listarCuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as {
    id: string; codigo: string;
  }[];
  return { persona, sujeto, libro, cuentas };
}

async function libroPersonal() {
  const persona = await entrar(`eerr1-personal-${randomUUID()}@example.com`, true);
  const actor = await UsuarioAutenticado.desdeToken(persona.token, 'app');
  await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Persona EERR Inventada' });
  await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
    lleva_finanzas_personales: true,
    cuentas_personales: [{ tipo: 'banco', nombre: 'Banco Personal Inventado' }],
    uso_mixto: [],
  });
  const init = await ejecutarComando(actor, 'inicializar_mis_finanzas', randomUUID(), {}) as {
    libro_id: string; sujeto_id: string;
  };
  return { persona, actor, libro: init.libro_id, sujeto: init.sujeto_id };
}

function crearSubcuentaApi(persona: Sesion, padre: string, nombre: string) {
  return crearSubcuenta(solicitud(persona.token, `/cuentas/${padre}/subcuentas`, 'POST', { nombre }), contexto(padre));
}

async function quitarMigracion241(tx: TransaccionPrueba, libro: string) {
  await tx`alter table public.cuentas drop column if exists renglon_resultado`;
  await tx`alter table finperz_privado.plan_base drop column if exists renglon_resultado`;
  await tx`delete from finperz_privado.plan_base where plan = 'negocio'
    and codigo in ('4.2.01', '4.2.02', '4.3.01', '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7.01')`;
  await tx`delete from finperz_privado.plan_base where plan = 'negocio' and codigo in ('4.2', '4.3', '5.7')`;
  await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
  await tx`delete from public.cuentas where libro_id = ${libro}
    and codigo in ('4.2.01', '4.2.02', '4.3.01', '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7.01')`;
  await tx`delete from public.cuentas where libro_id = ${libro} and codigo in ('4.2', '4.3', '5.7')`;
  await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
}

async function resultadoEnTx(tx: TransaccionPrueba, libro: string) {
  const [fila] = await tx<{ total: string }[]>`
    select coalesce(sum(case when c.tipo = 'ingreso' then r.haber - r.debe else r.debe - r.haber end), 0)::text as total
    from public.renglones r
    join public.asientos a on a.id = r.asiento_id
    join public.cuentas c on c.id = r.cuenta_id
    where a.libro_id = ${libro}::uuid and c.tipo in ('ingreso', 'egreso')
      and a.fecha >= '2026-02-01'::date and a.fecha < '2026-03-01'::date`;
  return fila.total;
}

async function columnasRenglon(tx: TransaccionPrueba) {
  const filas = await tx<{ tabla: string }[]>`
    select table_schema || '.' || table_name as tabla
    from information_schema.columns
    where column_name = 'renglon_resultado'
      and ((table_schema = 'public' and table_name = 'cuentas')
        or (table_schema = 'finperz_privado' and table_name = 'plan_base'))
    order by 1`;
  return filas.map((f) => f.tabla);
}

test('plan_base: 3 rubros y 9 cuentas nuevas con renglón; todo ingreso/egreso de negocio lo tiene y el resto queda NULL', async () => {
  const datos = await conPostgres(async (bd) => {
    const nuevas = await bd<{
      codigo: string; padre: string; nombre: string; tipo: string; naturaleza: string; subcuentas: string;
      semilla: boolean; renglon_resultado: string | null;
    }[]>`select codigo, padre, nombre, tipo, naturaleza, subcuentas, semilla, renglon_resultado
      from finperz_privado.plan_base where plan = 'negocio'
        and codigo in ('4.2', '4.2.01', '4.2.02', '4.3', '4.3.01', '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7', '5.7.01')
      order by codigo`;
    const faltan = await bd<{ n: number }[]>`select count(*)::int as n from finperz_privado.plan_base
      where plan = 'negocio' and tipo in ('ingreso', 'egreso') and renglon_resultado is null`;
    const sobran = await bd<{ n: number }[]>`select count(*)::int as n from finperz_privado.plan_base
      where (plan <> 'negocio' or tipo not in ('ingreso', 'egreso')) and renglon_resultado is not null`;
    const valores = await bd<{ renglon_resultado: string }[]>`select distinct renglon_resultado
      from finperz_privado.plan_base where renglon_resultado is not null order by 1`;
    const muestras = await bd<{ codigo: string; renglon_resultado: string }[]>`select codigo, renglon_resultado
      from finperz_privado.plan_base where plan = 'negocio'
        and codigo in ('4.1.03', '4.2', '4.2.01', '4.2.02', '4.3', '4.3.01', '5.1', '5.1.01', '5.1.02', '5.1.03',
          '5.2.01', '5.2.04', '5.3', '5.3.05', '5.3.06', '5.3.08', '5.3.09', '5.3.13', '5.3.14', '5.3.15', '5.4.04', '5.5.04', '5.6.01', '5.7', '5.7.01')`;
    return { nuevas, faltan: faltan[0].n, sobran: sobran[0].n, valores: valores.map((v) => v.renglon_resultado), muestras };
  });
  expect(datos.nuevas.map((c) => c.codigo)).toEqual([...CODIGOS_NUEVOS]);
  expect(datos.nuevas.filter((c) => (RUBROS_NUEVOS as readonly string[]).includes(c.codigo))).toEqual([
    expect.objectContaining({ codigo: '4.2', padre: '4', nombre: 'Otros ingresos', tipo: 'ingreso', naturaleza: 'acreedora', subcuentas: 'rubro', semilla: true }),
    expect.objectContaining({ codigo: '4.3', padre: '4', nombre: 'Ingresos extraordinarios', tipo: 'ingreso', naturaleza: 'acreedora', subcuentas: 'rubro', semilla: true }),
    expect.objectContaining({ codigo: '5.7', padre: '5', nombre: 'Gastos extraordinarios', tipo: 'egreso', naturaleza: 'deudora', subcuentas: 'rubro', semilla: true }),
  ]);
  for (const hoja of datos.nuevas.filter((c) => (HOJAS_NUEVAS as readonly string[]).includes(c.codigo))) {
    expect(hoja.subcuentas, hoja.codigo).toBe('no');
    expect(hoja.semilla, hoja.codigo).toBe(true);
  }
  expect(datos.nuevas.find((c) => c.codigo === '4.2.02')).toMatchObject({ nombre: 'Intereses ganados', renglon_resultado: 'intereses_ganados' });
  expect(datos.nuevas.find((c) => c.codigo === '5.1.02')).toMatchObject({ nombre: 'Descartables y envases', renglon_resultado: 'cmv_descartables' });
  expect(datos.faltan).toBe(0);
  expect(datos.sobran).toBe(0);
  expect(datos.valores).toEqual([...RENGLONES].sort());
  expect(Object.fromEntries(datos.muestras.map((m) => [m.codigo, m.renglon_resultado]))).toMatchObject(ESPERADOS);
});

test('libros nuevos: negocio trae los 3 rubros no imputables y las 9 cuentas imputables en ARS; el personal queda con renglón NULL', async () => {
  const { libro } = await libroNuevo();
  const personal = await libroPersonal();
  const datos = await conPostgres(async (bd) => {
    const negocio = await bd<{
      codigo: string; tipo: string; imputable: boolean; moneda: string | null; activa: boolean;
      cantidad_hijas: number; renglon_resultado: string | null;
    }[]>`select codigo, tipo, imputable, moneda, activa, cantidad_hijas, renglon_resultado
      from public.cuentas where libro_id = ${libro}::uuid
        and codigo in ('4.2', '4.2.01', '4.2.02', '4.3', '4.3.01', '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7', '5.7.01')
      order by codigo`;
    const faltanNegocio = await bd<{ n: number }[]>`select count(*)::int as n
      from public.cuentas c join public.libros l on l.id = c.libro_id
      where l.id = ${libro}::uuid and c.tipo in ('ingreso', 'egreso') and c.renglon_resultado is null`;
    const sobranNegocio = await bd<{ n: number }[]>`select count(*)::int as n
      from public.cuentas c join public.libros l on l.id = c.libro_id
      where l.id = ${libro}::uuid and c.tipo not in ('ingreso', 'egreso') and c.renglon_resultado is not null`;
    const personales = await bd<{ n: number; con: number }[]>`select count(*)::int as n,
      count(*) filter (where renglon_resultado is not null)::int as con
      from public.cuentas where libro_id = ${personal.libro}::uuid`;
    return { negocio, faltanNegocio: faltanNegocio[0].n, sobranNegocio: sobranNegocio[0].n, personales: personales[0] };
  });
  expect(datos.negocio.map((c) => c.codigo)).toEqual([...CODIGOS_NUEVOS]);
  for (const rubro of datos.negocio.filter((c) => (RUBROS_NUEVOS as readonly string[]).includes(c.codigo))) {
    expect(rubro, rubro.codigo).toMatchObject({ imputable: false, moneda: null, activa: true, renglon_resultado: ESPERADOS[rubro.codigo] });
    expect(rubro.cantidad_hijas).toBeGreaterThan(0);
  }
  for (const hoja of datos.negocio.filter((c) => (HOJAS_NUEVAS as readonly string[]).includes(c.codigo))) {
    expect(hoja, hoja.codigo).toMatchObject({ imputable: true, moneda: 'ARS', activa: true, renglon_resultado: ESPERADOS[hoja.codigo] });
  }
  expect(datos.faltanNegocio).toBe(0);
  expect(datos.sobranNegocio).toBe(0);
  expect(datos.personales.n).toBeGreaterThan(0);
  expect(datos.personales.con).toBe(0);
});

test('subcuentas propias nuevas heredan el renglón del padre, también anidadas y bajo los rubros nuevos', async () => {
  const { persona, libro, cuentas } = await libroNuevo();
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  const hija53 = await conEstado(crearSubcuentaApi(persona, porCodigo('5.3'), 'Subcuenta nueva bajo funcionamiento'), 201) as { id: string };
  const nieta = await conEstado(crearSubcuentaApi(persona, hija53.id, 'Subcuenta anidada inventada'), 201) as { id: string };
  const hija41 = await conEstado(crearSubcuentaApi(persona, porCodigo('4.1'), 'Subcuenta nueva bajo ventas'), 201) as { id: string };
  const hija42 = await conEstado(crearSubcuentaApi(persona, porCodigo('4.2'), 'Subcuenta nueva bajo otros ingresos'), 201) as { id: string };
  const enDb = await conPostgres((bd) => bd<{ id: string; renglon_resultado: string }[]>`
    select id, renglon_resultado from public.cuentas where libro_id = ${libro}::uuid
      and id in (${hija53.id}, ${nieta.id}, ${hija41.id}, ${hija42.id})`);
  const porId = Object.fromEntries(enDb.map((f) => [f.id, f.renglon_resultado]));
  expect(porId[hija53.id]).toBe('administrativos');
  expect(porId[nieta.id]).toBe('administrativos');
  expect(porId[hija41.id]).toBe('ventas_salon');
  expect(porId[hija42.id]).toBe('otros_ingresos_op');
});

test('migración con datos: agrega las 12 cuentas a un libro abierto, hereda en subcuentas propias existentes y no toca personal, asientos, renglones ni Resultado', async () => {
  const { persona, libro, cuentas } = await libroNuevo('Café Migrado Inventado');
  const personal = await libroPersonal();
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  const hija = await conEstado(crearSubcuentaApi(persona, porCodigo('5.3'), 'Subcuenta previa a la migración'), 201) as { id: string };
  const nieta = await conEstado(crearSubcuentaApi(persona, hija.id, 'Nieta previa a la migración'), 201) as { id: string };
  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-02-10', tipo: 'manual', motivo: 'Venta previa a la migración',
    renglones: [
      { cuenta_id: porCodigo('1.1.01.01'), debe: '1500,00' },
      { cuenta_id: porCodigo('4.1.01'), haber: '1500,00' },
    ],
  }), contexto(libro)), 201);
  const resultadoAntes = await conEstado(
    verResultado(solicitud(persona.token, `/libros/${libro}/resultado?mes=2026-02`), contexto(libro)), 200,
  ) as { resultado_centavos: string };

  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion241(tx, libro);
    const columnasAntes = await columnasRenglon(tx);
    expect(columnasAntes).toEqual([]);
    const personalesAntes = await tx`select id, libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza,
      moneda, activa, cantidad_hijas, socio_id, es_base, nombre_original, subcuentas, rol, tipo_cuenta, negocio_id,
      beneficiario_retiro_id from public.cuentas where libro_id = ${personal.libro}::uuid order by codigo`;
    expect(personalesAntes.length).toBeGreaterThan(0);
    const planPersonalAntes = await tx`select plan, codigo, padre, nombre, tipo, naturaleza, moneda, subcuentas,
      semilla, canal, rol, es_iva, digitos_propias, tipo_cuenta from finperz_privado.plan_base
      where plan = 'personal' order by codigo`;
    expect(planPersonalAntes.length).toBeGreaterThan(0);
    const asientosAntes = await tx`select * from public.asientos where libro_id = ${libro}::uuid order by id`;
    const renglonesAntes = await tx`select r.* from public.renglones r join public.asientos a on a.id = r.asiento_id
      where a.libro_id = ${libro}::uuid order by r.id`;
    expect(asientosAntes).toHaveLength(1);
    expect(renglonesAntes).toHaveLength(2);
    expect(await resultadoEnTx(tx, libro)).toBe(resultadoAntes.resultado_centavos);

    await tx.unsafe(MIGRACION_SIN_TRANSACCION);

    expect(await columnasRenglon(tx)).toEqual(['finperz_privado.plan_base', 'public.cuentas']);
    const nuevas = await tx<{ codigo: string; imputable: boolean; moneda: string | null; renglon_resultado: string }[]>`
      select codigo, imputable, moneda, renglon_resultado from public.cuentas
      where libro_id = ${libro}::uuid and codigo in ('4.2', '4.2.01', '4.2.02', '4.3', '4.3.01',
        '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7', '5.7.01') order by codigo`;
    expect(nuevas.map((c) => c.codigo)).toEqual([...CODIGOS_NUEVOS]);
    for (const nueva of nuevas) {
      expect(nueva.renglon_resultado, nueva.codigo).toBe(ESPERADOS[nueva.codigo]);
      if ((RUBROS_NUEVOS as readonly string[]).includes(nueva.codigo)) expect(nueva).toMatchObject({ imputable: false, moneda: null });
      else expect(nueva).toMatchObject({ imputable: true, moneda: 'ARS' });
    }
    const heredadas = await tx<{ id: string; renglon_resultado: string | null }[]>`
      select id, renglon_resultado from public.cuentas where id in (${hija.id}, ${nieta.id}) order by codigo`;
    expect(heredadas).toEqual([
      { id: hija.id, renglon_resultado: 'administrativos' },
      { id: nieta.id, renglon_resultado: 'administrativos' },
    ]);
    const personalesDespues = await tx`select id, libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza,
      moneda, activa, cantidad_hijas, socio_id, es_base, nombre_original, subcuentas, rol, tipo_cuenta, negocio_id,
      beneficiario_retiro_id from public.cuentas where libro_id = ${personal.libro}::uuid order by codigo`;
    expect(personalesDespues).toEqual(personalesAntes);
    expect(await tx`select count(*)::int as n from public.cuentas where libro_id = ${personal.libro}::uuid
      and renglon_resultado is not null`).toEqual([{ n: 0 }]);
    expect(await tx`select plan, codigo, padre, nombre, tipo, naturaleza, moneda, subcuentas,
      semilla, canal, rol, es_iva, digitos_propias, tipo_cuenta from finperz_privado.plan_base
      where plan = 'personal' order by codigo`).toEqual(planPersonalAntes);
    expect(await tx`select count(*)::int as n from finperz_privado.plan_base
      where plan = 'personal' and renglon_resultado is not null`).toEqual([{ n: 0 }]);
    expect(await tx`select
      count(*) filter (where c.tipo in ('ingreso', 'egreso') and c.renglon_resultado is null)::int as faltan,
      count(*) filter (where c.tipo not in ('ingreso', 'egreso') and c.renglon_resultado is not null)::int as sobran
      from public.cuentas c join public.libros l on l.id = c.libro_id where l.plan = 'negocio'`)
      .toEqual([{ faltan: 0, sobran: 0 }]);
    expect(await tx`select * from public.asientos where libro_id = ${libro}::uuid order by id`).toEqual(asientosAntes);
    expect(await tx`select r.* from public.renglones r join public.asientos a on a.id = r.asiento_id
      where a.libro_id = ${libro}::uuid order by r.id`).toEqual(renglonesAntes);
    expect(await resultadoEnTx(tx, libro)).toBe(resultadoAntes.resultado_centavos);
  });
});

test('migración sobre base vacía y después de 20261223100000: no falla y deja solo el plan base ampliado', async () => {
  expect('20261223120000_plan_cuentas_renglon_resultado.sql' > '20261223100000_libros_visibles_acotado.sql').toBe(true);
  const versiones = await conPostgres((bd) => bd<{ version: string }[]>`select version
    from supabase_migrations.schema_migrations where version in ('20261223100000', '20261223120000') order by version`);
  expect(versiones.map((v) => v.version)).toEqual(['20261223100000', '20261223120000']);
  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion241(tx, randomUUID());
    await tx`set local session_replication_role = replica`;
    await tx`truncate public.libros cascade`;
    await tx`set local session_replication_role = origin`;
    expect(await tx`select count(*)::int as n from public.libros`).toEqual([{ n: 0 }]);
    expect(await tx`select count(*)::int as n from public.cuentas`).toEqual([{ n: 0 }]);
    await tx.unsafe(MIGRACION_SIN_TRANSACCION);
    const nuevas = await tx<{ codigo: string; renglon_resultado: string }[]>`
      select codigo, renglon_resultado from finperz_privado.plan_base
      where plan = 'negocio' and codigo in ('4.2', '4.2.01', '4.2.02', '4.3', '4.3.01',
        '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7', '5.7.01') order by codigo`;
    expect(nuevas.map((c) => c.codigo)).toEqual([...CODIGOS_NUEVOS]);
    for (const nueva of nuevas) expect(nueva.renglon_resultado).toBe(ESPERADOS[nueva.codigo]);
    expect(await tx`select count(*)::int as n from public.cuentas`).toEqual([{ n: 0 }]);
  });
});

test('colisión de código: si ya hay una cuenta propia en uno de los 12 códigos, la migración aborta con mensaje claro y no cambia nada; control negativo en rojo', async () => {
  const { libro } = await libroNuevo('Café Colisión Inventado');
  const comprobar = async (tx: TransaccionPrueba, sql: string) => {
    await quitarMigracion241(tx, libro);
    await tx`alter table public.cuentas disable trigger cuentas_plan_base`;
    const [propia] = await tx<{ id: string }[]>`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select ${libro}::uuid, id, '5.3.13', 'Cuenta propia previa inventada', 'egreso', 'deudora', 'ARS'
      from public.cuentas where libro_id = ${libro}::uuid and codigo = '5.3'
      returning id`;
    await tx`alter table public.cuentas enable trigger cuentas_plan_base`;
    const cuentasAntes = await tx`select id, codigo, es_base, nombre from public.cuentas
      where libro_id = ${libro}::uuid order by codigo`;
    const planAntes = await tx`select plan, codigo, nombre, tipo, naturaleza, subcuentas, semilla
      from finperz_privado.plan_base order by plan, codigo`;
    await expect(tx.savepoint((sp) => sp.unsafe(sql)))
      .rejects.toThrow(/No se puede ampliar el plan base: hay cuentas propias en códigos reservados.*5\.3\.13/);
    expect(await columnasRenglon(tx)).toEqual([]);
    expect(await tx`select id, codigo, es_base, nombre from public.cuentas
      where libro_id = ${libro}::uuid order by codigo`).toEqual(cuentasAntes);
    expect(await tx`select plan, codigo, nombre, tipo, naturaleza, subcuentas, semilla
      from finperz_privado.plan_base order by plan, codigo`).toEqual(planAntes);
    expect(propia.id).toBeTruthy();
  };
  await enTransaccionDePrueba((tx) => comprobar(tx, MIGRACION_SIN_TRANSACCION));
  // Control negativo: sin el prechequeo, la migración sigue y no avisa la colisión; la prueba se pone en rojo.
  const sinPrechequeo = MIGRACION_SIN_TRANSACCION.replace(/\ndo \$prechequeo\$[\s\S]*?\$prechequeo\$;/, '');
  expect(sinPrechequeo).not.toBe(MIGRACION_SIN_TRANSACCION);
  await enTransaccionDePrueba(async (tx) => {
    await expect(comprobar(tx, sinPrechequeo)).rejects.toMatchObject(enRojo);
  });
});

test('CHECK de renglón: rechaza renglón en una cuenta de activo y en plan_base; sin el CHECK la prueba se pone en rojo', async () => {
  const { cuentas } = await libroNuevo('Café Activo Inventado');
  const caja = cuentas.find((c) => c.codigo === '1.1.01.01')!.id;
  const comprobarCuenta = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set renglon_resultado = 'administrativos' where id = ${caja}`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'cuentas_renglon_resultado' });
    await expect(tx.savepoint((sp) => sp`update public.cuentas set renglon_resultado = 'codigo_inventado' where id = ${caja}`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'cuentas_renglon_resultado' });
  };
  await enTransaccionDePrueba(comprobarCuenta);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas drop constraint cuentas_renglon_resultado`;
    await expect(comprobarCuenta(tx)).rejects.toMatchObject(enRojo);
  });
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update finperz_privado.plan_base
      set renglon_resultado = 'administrativos' where plan = 'negocio' and codigo = '1.1.01.01'`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'plan_base_renglon_resultado' });
  });
});

test('RLS, permisos y cuentas_base_inmutables siguen activos después de la migración', async () => {
  const datos = await conPostgres(async (bd) => {
    const [rls] = await bd<{ cuentas_rls: boolean; plan_rls: boolean }[]>`select
      (select relrowsecurity from pg_class where oid = 'public.cuentas'::regclass) as cuentas_rls,
      (select relrowsecurity from pg_class where oid = 'finperz_privado.plan_base'::regclass) as plan_rls`;
    const [grants] = await bd<{ update_cuentas: boolean; select_cuentas: boolean; select_plan: boolean }[]>`select
      has_table_privilege('authenticated', 'public.cuentas', 'UPDATE') as update_cuentas,
      has_table_privilege('authenticated', 'public.cuentas', 'SELECT') as select_cuentas,
      has_table_privilege('authenticated', 'finperz_privado.plan_base', 'SELECT') as select_plan`;
    const [trigger] = await bd<{ tgenabled: string }[]>`select tgenabled from pg_trigger
      where tgrelid = 'public.cuentas'::regclass and tgname = 'cuentas_base_inmutables'`;
    const politicas = await bd<{ policyname: string }[]>`select policyname from pg_policies where tablename = 'cuentas' order by 1`;
    return { ...rls, ...grants, tgenabled: trigger.tgenabled, politicas: politicas.map((p) => p.policyname) };
  });
  expect(datos.cuentas_rls).toBe(true);
  expect(datos.plan_rls).toBe(true);
  expect(datos.update_cuentas).toBe(false);
  expect(datos.select_cuentas).toBe(true);
  expect(datos.select_plan).toBe(false);
  expect(datos.tgenabled).toBe('O');
  expect(datos.politicas).toEqual(['cuentas_visibles']);
});
