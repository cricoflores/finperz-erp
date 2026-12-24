// #342 · Fudo: si el inicio del libro se adelanta, volver a subir el mismo archivo trae solo los días que se habían salteado.
// Todos los datos son inventados (Café Ejemplo). El inicio se mueve acá a mano: el producto todavía no tiene cómo hacerlo.
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { POST as confirmarResumen } from '../../apps/web/app/api/v1/libros/[id]/ventas-fudo/resumen/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Formato = 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja';
type Bd = TransaccionPrueba;
const FORMATOS: Formato[] = ['fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja'];
const ANTES = ['2026-09-01', '2026-09-08', '2026-09-10', '2026-09-15'];
const DESDE = ['2026-09-16', '2026-09-20', '2026-09-30'];
let dueno: Sesion;
let lector: Sesion;

/** El inicio está protegido cuando hay asientos: la prueba apaga esa guarda dentro de su propia transacción y la vuelve a prender. */
async function moverInicio(tx: Bd, libro: string, fecha: string) {
  await tx`alter table public.libros disable trigger libros_arranque_fijo`;
  await tx`update public.libros set fecha_arranque = ${fecha}::date where id = ${libro}`;
  await tx`alter table public.libros enable trigger libros_arranque_fijo`;
}
const adelantar = (libro: string, fecha: string) => conPostgres((bd) => bd.begin((tx) => moverInicio(tx, libro, fecha)));

async function crearLibro(inicio = '2026-09-16') {
  const { id: sujetoId } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: `Café Ejemplo 342 ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-09-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200) as {
    libros: { id: string; nombre: string }[];
  };
  const libro = libros.find(({ nombre }) => nombre === 'Negocio')!.id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  await adelantar(libro, inicio);
  return { libro, sujetoId };
}

async function xlsx(formato: Formato, fechas: string[]) {
  const filas = fechas.map((fecha, i) => [`F-${i + 1}`, fecha.split('-').reverse().join('/'), `${i + 1}00,00`]);
  const hojas: Record<string, string[][]> = formato === 'fudo_ventas' ? {
    Ventas: [['Id', 'Fecha', 'Total'], ...filas],
    Pagos: [['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado'], ...filas.map(([id, dia, importe]) => [id, `${dia} 10:00`, 'Efectivo', importe, 'No'])],
  } : formato === 'fudo_gastos' ? {
    Gastos: [['Id', 'Fecha', 'Proveedor', 'Importe'], ...filas.map(([id, dia, importe]) => [id, dia, 'Proveedor Ejemplo', importe])],
    Pagos: [['Id. Gasto', 'Id. Pago', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja', 'Cancelado'],
      ...filas.map(([id, dia, importe]) => [id, `P-${id}`, dia, importe, 'Efectivo', 'No', 'No'])],
  } : {
    'Movimientos de caja': [['Id', 'Fecha', 'Caja', 'Tipo', 'Monto', 'Comentario'],
      ...filas.map(([id, dia, importe]) => [id, dia, 'Caja Principal', 'Egreso', importe, 'Movimiento inventado'])],
  };
  const archivo = new ExcelJS.Workbook();
  for (const [nombre, renglones] of Object.entries(hojas)) archivo.addWorksheet(nombre).addRows(renglones);
  return new Uint8Array(await archivo.xlsx.writeBuffer());
}

const pedir = (libro: string, formato: Formato, bytes: Uint8Array, sesion = dueno) =>
  importarFudoRuta(solicitud(sesion.token, `/libros/${libro}/importaciones/fudo`, 'POST', {
    formato, nombre_archivo: 'ejemplo-342.xlsx', contenido_base64: Buffer.from(bytes).toString('base64'),
  }), contexto(libro));
const subir = (libro: string, formato: Formato, bytes: Uint8Array) => conEstado(pedir(libro, formato, bytes), 201);

const propuestas = (bd: Bd, libro: string) => bd<{ id: string; fecha: string; importacion_id: string; fila: object }[]>`
  select id, fecha::text as fecha, importacion_id, to_jsonb(p) as fila from public.propuestas p where libro_id = ${libro} order by p.fecha, p.linea`;
const importaciones = (bd: Bd, libro: string) => bd<{ id: string; reemplazada_por: string | null; filas: number }[]>`
  select id, reemplazada_por, filas from public.importaciones where libro_id = ${libro}
  order by (reemplazada_por is null), importado_en`;
const leer = (libro: string) => conPostgres(async (bd) => ({
  propuestas: await propuestas(bd as unknown as Bd, libro), importaciones: await importaciones(bd as unknown as Bd, libro),
}));
const fechasDe = (filas: { fecha: string }[]) => filas.map(({ fecha }) => fecha);
const informados = (respuesta: Record<string, unknown>) => fechasDe(respuesta.dias_anteriores_inicio as { fecha: string }[]);

/** Deja la del 16 confirmada, la del 20 descartada y la del 30 pendiente. */
async function resolver(libro: string, formato: Formato) {
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string; rol: string | null }[]>`select id, codigo, rol from public.cuentas where libro_id = ${libro}`);
  const cuenta = (clave: string) => cuentas.find(({ codigo, rol }) => codigo === clave || rol === clave)!.id;
  const [confirmar, descartar] = (await leer(libro)).propuestas;
  await conPostgres((bd) => bd`update public.propuestas set descartada = true, motivo_descarte = 'Descarte inventado' where id = ${descartar.id}`);
  if (formato !== 'fudo_movimientos_caja') {
    await conEstado(configurarMedio(solicitud(dueno.token, `/libros/${libro}/medios-pago`, 'PUT', {
      nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('caja'), canal: 'salon',
    }), contexto(libro)), 200);
  }
  if (formato === 'fudo_ventas') {
    await conEstado(confirmarResumen(solicitud(dueno.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: confirmar.fecha }), contexto(libro)), 200);
  } else {
    await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${confirmar.id}`, 'PATCH', { contrapartida_id: cuenta('5.3.02') }), contexto(confirmar.id)), 200);
    await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [confirmar.id] }), contexto(libro)), 201);
  }
  const { propuestas: resueltas } = await leer(libro);
  expect(resueltas.map(({ fila }) => fila)).toMatchObject([{ asiento_id: expect.any(String) }, { descartada: true }, { asiento_id: null, descartada: false }]);
}

/** Una fila ya leída y el comando directo, para probar dentro de una transacción que se deshace. */
const fila = (linea: number, fecha: string, cambios: Record<string, unknown> = {}) => ({
  linea, fecha, concepto: 'Venta inventada', sentido: 'entrada', importe: '100000', propina: '0', medio_pago: 'Efectivo',
  tipo_movimiento: 'venta', venta_id: `V-${linea}`, canal_origen: null, detalle: { hoja: 'Pagos' }, requiere_ia: false, ...cambios,
});
const HUELLA = 'a'.repeat(64);
async function importarSQL(tx: Bd, libro: string, filas: object[], { usuario = dueno.id, huella = HUELLA, cancelados = [] as object[] } = {}) {
  await comoUsuarioSQL(tx, usuario, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'importar_fudo', ${JSON.stringify({
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'sql-342.xlsx', huella, filas, cancelados,
    })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}
const MIXTO = [...ANTES, ...DESDE].map((fecha, i) => fila(i + 2, fecha));

async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${`finperz_privado.${firma}`}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-342-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-342-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test.each(FORMATOS)('%s · el mismo archivo trae solo los días salteados y no toca lo confirmado, lo descartado ni lo pendiente', async (formato) => {
  const { libro } = await crearLibro();
  const archivo = await xlsx(formato, [...ANTES, ...DESDE]);
  expect(informados(await subir(libro, formato, archivo))).toEqual(ANTES);
  await resolver(libro, formato);
  const antes = await leer(libro);
  expect(fechasDe(antes.propuestas)).toEqual(DESDE);

  // Sin mover el inicio, todo sigue igual que hoy.
  const igual = await subir(libro, formato, archivo);
  expect(igual).toMatchObject({ id: antes.importaciones[0].id, repetida: true, propuestas: 0 });
  expect(informados(igual)).toEqual(ANTES);
  expect(await leer(libro)).toEqual(antes);

  await adelantar(libro, '2026-09-01');
  const segunda = await subir(libro, formato, archivo);
  expect(segunda).toMatchObject({
    repetida: false, propuestas: 4, ya_importadas: 3, pagos_no_coinciden: [], dias_anteriores_inicio: [], filas_anteriores_inicio: 0, dias_rechazados: [],
  });
  const despues = await leer(libro);
  expect(fechasDe(despues.propuestas.filter(({ importacion_id: i }) => i === segunda.id))).toEqual(ANTES);
  expect(despues.propuestas.filter(({ importacion_id: i }) => i !== segunda.id), 'lo ya cargado queda idéntico').toEqual(antes.propuestas);
  expect(despues.importaciones).toEqual([
    { id: antes.importaciones[0].id, reemplazada_por: segunda.id, filas: 3 }, { id: segunda.id, reemplazada_por: null, filas: 4 },
  ]);

  expect(await subir(libro, formato, archivo), 'tercera subida').toMatchObject({ id: segunda.id, repetida: true, propuestas: 0, dias_anteriores_inicio: [] });
  expect(await leer(libro)).toEqual(despues);
}, 60_000);

test.each(FORMATOS)('%s · el inicio se adelanta de a partes: cada vez entra solo lo habilitado y lo que falta queda informado', async (formato) => {
  const { libro } = await crearLibro();
  const archivo = await xlsx(formato, [...ANTES, ...DESDE]);
  const primera = await subir(libro, formato, archivo);
  await adelantar(libro, '2026-09-10');
  const segunda = await subir(libro, formato, archivo);
  expect(segunda).toMatchObject({ repetida: false, propuestas: 2, ya_importadas: 3, filas_anteriores_inicio: 2 });
  expect(informados(segunda)).toEqual(['2026-09-01', '2026-09-08']);
  const repetida = await subir(libro, formato, archivo);
  expect(repetida).toMatchObject({ id: segunda.id, repetida: true, propuestas: 0 });
  expect(informados(repetida)).toEqual(['2026-09-01', '2026-09-08']);

  // Un adelanto que no alcanza a ningún día del archivo tampoco lo reprocesa.
  await adelantar(libro, '2026-09-09');
  expect(await subir(libro, formato, archivo)).toMatchObject({ repetida: true });

  await adelantar(libro, '2026-09-01');
  const tercera = await subir(libro, formato, archivo);
  expect(tercera).toMatchObject({ repetida: false, propuestas: 2, ya_importadas: 5, dias_anteriores_inicio: [] });
  const final = await leer(libro);
  expect(fechasDe(final.propuestas)).toEqual([...ANTES, ...DESDE]);
  expect(Object.fromEntries(final.importaciones.map((i) => [i.id, i.reemplazada_por]))).toEqual({
    [String(primera.id)]: segunda.id, [String(segunda.id)]: tercera.id, [String(tercera.id)]: null,
  });
}, 60_000);

test('una venta pagada en partes, antes y después del inicio, entra completa y con su propina', async () => {
  const { libro } = await crearLibro();
  const parte = (linea: number, fecha: string, cambios = {}) => fila(linea, fecha, { venta_id: 'V-1', ...cambios });
  const anulada = { venta_id: 'V-2', tipo_movimiento: 'anulacion', sentido: 'salida' };
  const partes = [parte(2, '2026-09-05', { propina: '5000' }), parte(3, '2026-09-12', { importe: '7000' }), parte(4, '2026-09-16'),
    fila(5, '2026-09-12', anulada), fila(6, '2026-09-17', anulada)];
  await enTransaccionDePrueba(async (tx) => {
    expect(await importarSQL(tx, libro, partes)).toMatchObject({ propuestas: 2, filas_anteriores_inicio: 3 });
    await moverInicio(tx, libro, '2026-09-10');
    expect(await importarSQL(tx, libro, partes)).toMatchObject({ propuestas: 2, ya_importadas: 2, pagos_no_coinciden: [], filas_anteriores_inicio: 1 });
    await moverInicio(tx, libro, '2026-09-01');
    expect(await importarSQL(tx, libro, partes)).toMatchObject({
      propuestas: 1, ya_importadas: 4, pagos_no_coinciden: [], filas_anteriores_inicio: 0, total_propinas_centavos: '5000',
    });
  });
  // Si el libro tiene de esa venta un pago que este archivo no trae, se sigue avisando en vez de cargarlo.
  await enTransaccionDePrueba(async (tx) => {
    await importarSQL(tx, libro, [parte(9, '2026-09-18', { importe: '33300' })], { huella: 'b'.repeat(64) });
    const conOtra = [parte(2, '2026-09-05'), fila(3, '2026-09-08'), fila(4, '2026-09-16')];
    expect(await importarSQL(tx, libro, conOtra)).toMatchObject({ propuestas: 1, filas_anteriores_inicio: 2 });
    await moverInicio(tx, libro, '2026-09-01');
    expect(await importarSQL(tx, libro, conOtra)).toMatchObject({
      propuestas: 1, ya_importadas: 1, pagos_no_coinciden: [expect.objectContaining({ id: 'V-1', fecha: '2026-09-05' })],
    });
  });
});

test('si los días habilitados no dejan nada para cargar, no se marca ni se crea ninguna importación', async () => {
  const { libro } = await crearLibro();
  await enTransaccionDePrueba(async (tx) => {
    await importarSQL(tx, libro, MIXTO);
    await moverInicio(tx, libro, '2026-09-01');
    // Los mismos días ya entraron con otro archivo.
    await importarSQL(tx, libro, MIXTO.slice(0, 4), { huella: 'c'.repeat(64) });
    const antes = await importaciones(tx, libro);
    expect(await importarSQL(tx, libro, MIXTO)).toMatchObject({ id: null, propuestas: 0, ya_importadas: 7, pagos_no_coinciden: [] });
    expect(await importaciones(tx, libro)).toEqual(antes);
  });
  await enTransaccionDePrueba(async (tx) => {
    const filas = [fila(2, '2026-09-05'), fila(3, '2026-10-02')];
    await importarSQL(tx, libro, filas);
    await moverInicio(tx, libro, '2026-09-01');
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, '2026-09-01', 'ok', ${dueno.id}, 'persona', 'api', ${dueno.id}, 'Dueño de Ejemplo', now())`;
    expect(await importarSQL(tx, libro, filas)).toMatchObject({ id: null, propuestas: 0, dias_rechazados: [{ fecha: '2026-09-05', renglones: 1 }] });
    expect(await importaciones(tx, libro)).toEqual([expect.objectContaining({ reemplazada_por: null })]);
    await tx`set constraints all immediate`;
  });
});

test('si falla a mitad de camino no queda ni la importación nueva ni la marca, y después entra bien', async () => {
  const { libro } = await crearLibro();
  await enTransaccionDePrueba(async (tx) => {
    await importarSQL(tx, libro, MIXTO);
    await moverInicio(tx, libro, '2026-09-01');
    const antes = { i: await importaciones(tx, libro), p: await propuestas(tx, libro) };
    await tx.unsafe(`create function pg_temp.fallar_342() returns trigger language plpgsql as $$ begin
        if (select count(*) from public.importaciones where libro_id = new.libro_id and reemplazada_por is not null) <> 1 then raise 'no llegó a marcar'; end if;
        raise 'corte inventado'; end $$;
      create trigger corte_342 before insert on public.propuestas for each row execute function pg_temp.fallar_342()`);
    await expect(tx.savepoint((sp) => importarSQL(sp, libro, MIXTO))).rejects.toThrow('corte inventado');
    expect({ i: await importaciones(tx, libro), p: await propuestas(tx, libro) }).toEqual(antes);
    await tx`drop trigger corte_342 on public.propuestas`;
    expect(await importarSQL(tx, libro, MIXTO)).toMatchObject({ propuestas: 4, ya_importadas: 3 });
    await tx`set constraints all immediate`;
  });
});

test.each(FORMATOS)('%s · dos subidas simultáneas del mismo archivo dejan una sola vigente y nada duplicado', async (formato) => {
  const { libro } = await crearLibro();
  const archivo = await xlsx(formato, [...ANTES, ...DESDE]);
  await subir(libro, formato, archivo);
  await adelantar(libro, '2026-09-01');
  // Una espera al crear la importación, para que las dos subidas se crucen de verdad.
  await conPostgres((bd) => bd.unsafe(`create or replace function public.espera_342() returns trigger language plpgsql as $$ begin perform pg_sleep(0.35); return new; end $$;
    create trigger espera_342 before insert on public.importaciones for each row execute function public.espera_342()`));
  try {
    const respuestas = await Promise.all([subir(libro, formato, archivo), subir(libro, formato, archivo)]);
    expect(respuestas.map(({ propuestas: n, repetida }) => [n, repetida]).sort()).toEqual([[0, true], [4, false]]);
  } finally {
    await conPostgres((bd) => bd.unsafe('drop trigger if exists espera_342 on public.importaciones; drop function if exists public.espera_342()'));
  }
  const final = await leer(libro);
  expect(fechasDe(final.propuestas)).toEqual([...ANTES, ...DESDE]);
  expect(final.importaciones.map(({ reemplazada_por: r }) => r === null)).toEqual([false, true]);
}, 60_000);

test('reemplazada_por no se edita a mano, no apunta a otro libro, formato o huella, y no cambia dos veces', async () => {
  const [{ libro }, { libro: otroLibro }] = [await crearLibro(), await crearLibro()];
  const inmutable = { code: '23001', constraint_name: 'importaciones_inmutables' };
  await enTransaccionDePrueba(async (tx) => {
    const { id: vieja } = await importarSQL(tx, libro, MIXTO) as { id: string };
    const { id: ajena } = await importarSQL(tx, libro, [fila(20, '2026-09-20')], { huella: 'd'.repeat(64) }) as { id: string };
    const { id: deOtroLibro } = await importarSQL(tx, otroLibro, MIXTO) as { id: string };
    await tx`set constraints all immediate`;
    await tx`set constraints all deferred`;
    const marcar = (sp: Bd, id: string, por: string | null) => sp`update public.importaciones set reemplazada_por = ${por} where id = ${id}`;
    for (const destino of [vieja, ajena, deOtroLibro]) {
      await expect(tx.savepoint((sp) => marcar(sp, vieja, destino)), 'una importación que ya existe').rejects.toMatchObject(inmutable);
    }
    // Tampoco con una creada en la misma transacción, si no es del mismo libro, formato y huella, ni con una que nunca se crea.
    for (const cambio of [{ libro_id: otroLibro, huella: 'e'.repeat(64) }, { formato: 'fudo_gastos' }, { huella: 'e'.repeat(64) }, null]) {
      await expect(tx.savepoint(async (sp) => {
        const nueva = randomUUID();
        await marcar(sp, vieja, nueva);
        if (cambio) {
          await sp`insert into public.importaciones select (jsonb_populate_record(i, ${JSON.stringify({ ...cambio, id: nueva, reemplazada_por: null })}::text::jsonb)).*
            from public.importaciones i where id = ${vieja}`;
        }
        await sp`set constraints importaciones_reemplazada_por_fk immediate`;
      }), JSON.stringify(cambio)).rejects.toMatchObject({ code: '23503', constraint_name: 'importaciones_reemplazada_por_fk' });
    }
    await expect(tx.savepoint((sp) => sp`update public.importaciones set reemplazada_por = ${randomUUID()}, filas = filas + 1 where id = ${vieja}`), 'otra columna').rejects.toMatchObject(inmutable);
    await expect(tx.savepoint((sp) => sp`insert into public.importaciones select (jsonb_populate_record(i, ${JSON.stringify({ id: randomUUID(), reemplazada_por: ajena })}::text::jsonb)).*
      from public.importaciones i where id = ${vieja}`), 'nacer reemplazada').rejects.toMatchObject(inmutable);

    await moverInicio(tx, libro, '2026-09-01');
    await importarSQL(tx, libro, MIXTO);
    for (const por of [randomUUID(), null]) await expect(tx.savepoint((sp) => marcar(sp, vieja, por)), 'dos veces').rejects.toMatchObject(inmutable);
    await expect(tx.savepoint((sp) => sp`delete from public.importaciones where id = ${vieja}`)).rejects.toMatchObject(inmutable);

    // Nadie fuera del comando puede tocar la columna: ni quien es dueño del negocio ni el rol de servicio.
    for (const rol of ['authenticated', 'service_role', 'anon']) {
      await expect(tx.savepoint(async (sp) => {
        await comoUsuarioSQL(sp, dueno.id, { actor_tipo: 'persona', canal: 'api' });
        await sp.unsafe(`set local role ${rol}`);
        await marcar(sp, ajena, randomUUID());
      }), rol).rejects.toMatchObject({ code: '42501' });
    }
  });
});

test('los demás formatos no se pueden reemplazar: conservan su control de archivo repetido', async () => {
  const { libro } = await crearLibro();
  await enTransaccionDePrueba(async (tx) => {
    const { id } = await importarSQL(tx, libro, MIXTO) as { id: string };
    const planilla = randomUUID();
    await tx`insert into public.importaciones select (jsonb_populate_record(i, ${JSON.stringify({ id: planilla, formato: 'planilla_generica', fudo_resumen: null })}::text::jsonb)).*
      from public.importaciones i where id = ${id}`;
    await expect(tx.savepoint((sp) => sp`update public.importaciones set reemplazada_por = ${randomUUID()} where id = ${planilla}`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'importaciones_reemplazo_solo_fudo' });
  });
});

test('quien solo ve y otra empresa no pueden volver a subir el archivo', async () => {
  const { libro, sujetoId } = await crearLibro();
  const archivo = await xlsx('fudo_ventas', [...ANTES, ...DESDE]);
  await subir(libro, 'fudo_ventas', archivo);
  await adelantar(libro, '2026-09-01');
  const antes = await leer(libro);
  expect((await pedir(libro, 'fudo_ventas', archivo, lector)).status, 'otra empresa').toBe(404);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict (id) do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${sujetoId}, ${lector.id}, 'lectura', array['ver'])`;
  });
  expect((await pedir(libro, 'fudo_ventas', archivo, lector)).status, 'solo lectura').toBe(403);
  expect(await leer(libro)).toEqual(antes);
});

test('control negativo: sin la condición de días habilitados, el archivo vuelve a frenarse por repetido', async () => {
  const { libro } = await crearLibro();
  await enTransaccionDePrueba(async (tx) => {
    await importarSQL(tx, libro, MIXTO);
    await moverInicio(tx, libro, '2026-09-01');
    await cambiar(tx, 'dias_fudo_habilitados(uuid,text,text)', '>= l.fecha_arranque', '>= l.fecha_arranque and false');
    expect(await importarSQL(tx, libro, MIXTO)).toMatchObject({ repetida: true, propuestas: 0 });
  });
});

test('control negativo: sin mirar las otras filas del archivo, la parte habilitada de una venta quedaría afuera', async () => {
  const { libro } = await crearLibro();
  const partes = [fila(2, '2026-09-05', { venta_id: 'V-1' }), fila(3, '2026-09-08'), fila(4, '2026-09-16', { venta_id: 'V-1' })];
  await enTransaccionDePrueba(async (tx) => {
    await importarSQL(tx, libro, partes);
    await moverInicio(tx, libro, '2026-09-01');
    await cambiar(tx, 'preparar_importacion_fudo(uuid,jsonb)', 'v_reprocesa := cardinality(v_habilitados) > 0', 'v_reprocesa := false');
    expect(await importarSQL(tx, libro, partes)).toMatchObject({ propuestas: 1, pagos_no_coinciden: [{ id: 'V-1', fecha: '2026-09-05' }] });
  });
});
