import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import type { TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

const revision = 'finperz_privado.revisar_propuesta_bandeja(jsonb)';
const matcher = 'finperz_privado.coincide_regla(text,text,text,jsonb)';
let titular: Sesion;
let lector: Sesion;

beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-bandeja-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-bandeja-${randomUUID()}@example.com`, true);
}, 20_000);
afterAll(liberarMotor);

async function comando(tx: TransaccionPrueba, operacion: string, datos: object, clave = randomUUID()) {
  const [fila] = await tx<{ respuesta: Record<string, string>; repetido: boolean }[]>`
    select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)
  `;
  return fila;
}

async function mutar(tx: TransaccionPrueba, firma: string, original: string, cambio: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, cambio));
}

async function preparar(tx: TransaccionPrueba) {
  await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
  await comando(tx, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await comando(tx, 'responder_finanzas', { lleva_finanzas_personales: false });
  const { respuesta: { sujeto_id: sujeto, libro_id: libro } } = await comando(tx, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await comando(tx, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' });
  const cuentas = await tx<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas
    where libro_id = ${libro} and codigo in ('1.1.01.01', '5.3.01', '5.3.02') order by codigo
  `;
  expect(cuentas.map((c) => c.codigo)).toEqual(['1.1.01.01', '5.3.01', '5.3.02']);
  return { sujeto, libro, caja: cuentas[0].id, limpieza: cuentas[1].id, insumos: cuentas[2].id };
}

type Fila = { concepto: string; proveedor: string; comentario: string; medio?: string };
async function importar(tx: TransaccionPrueba, libro: string, filas: Fila[]) {
  const { respuesta: { id } } = await comando(tx, 'importar_fudo', {
    libro_id: libro, formato: 'fudo_gastos', nombre_archivo: 'gastos-inventados.xlsx',
    huella: randomUUID().replaceAll('-', '').repeat(2),
    filas: filas.map(({ concepto, proveedor, comentario, medio }, i) => ({
      linea: i + 2, fecha: '2026-11-10', concepto, sentido: 'salida', importe: '32050',
      medio_pago: medio ?? null, tipo_movimiento: 'gasto', detalle: { proveedor, comentario }, requiere_ia: false,
    })),
  });
  return tx<{ id: string; contrapartida_id: string | null }[]>`
    select id, contrapartida_id from public.propuestas where importacion_id = ${id} order by linea
  `;
}

const gasto = { concepto: 'Hielo · Almacén Ejemplo', proveedor: 'Almacén Ejemplo', comentario: 'Hielo molido' };

test('R1-C · Las reglas por proveedor y comentario rechazan coincidencias en otro campo', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, limpieza, insumos } = await preparar(tx);
    const [proveedor, comentario] = await importar(tx, libro, [gasto, gasto]);
    await comando(tx, 'corregir_propuesta', {
      propuesta_id: proveedor.id, contrapartida_id: insumos, campo_regla_fudo: 'proveedor', ensenar_regla: 'Almacén Ejemplo',
      confirmar: true,
    });
    await comando(tx, 'corregir_propuesta', {
      propuesta_id: comentario.id, contrapartida_id: limpieza, campo_regla_fudo: 'comentario', ensenar_regla: 'hielo',
      confirmar: true,
    });
    const clasificadas = await importar(tx, libro, [
      { ...gasto, proveedor: '  ALMACÉN EJEMPLO  ', comentario: 'Verduras' },
      { ...gasto, proveedor: 'Otra tienda', comentario: 'Dos bolsas de hielo' },
      { concepto: 'Compra en otro comercio', proveedor: 'Almacén Ejemplo del Norte', comentario: 'Verduras' },
      { ...gasto, proveedor: 'Hielo y sal', comentario: 'Almacén Ejemplo' },
    ]);
    expect(clasificadas[0].contrapartida_id, 'el proveedor exacto clasifica').toBe(insumos);
    expect(clasificadas[1].contrapartida_id, 'el texto dentro del comentario clasifica').toBe(limpieza);
    expect(clasificadas[2].contrapartida_id, 'el proveedor parecido queda sin clasificar').toBeNull();
    expect(clasificadas[3].contrapartida_id, 'el texto en el campo equivocado queda sin clasificar').toBeNull();
    const reglas = await tx`select campo, aprobada_por from public.reglas where libro_id = ${libro} order by campo`;
    expect(reglas).toEqual([{ campo: 'comentario', aprobada_por: titular.id }, { campo: 'proveedor', aprobada_por: titular.id }]);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, matcher, "p_patron = lower(btrim(p_detalle->>'proveedor'))",
      "position(p_patron in lower(p_detalle->>'proveedor')) > 0");
    await expect(comprobar(tx)).rejects.toThrow('el proveedor parecido queda sin clasificar');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, matcher, "position(p_patron in lower(p_detalle->>'comentario')) > 0",
      "position(p_patron in lower(concat_ws(' ', p_concepto, p_detalle->>'comentario'))) > 0");
    await expect(comprobar(tx)).rejects.toThrow('el texto en el campo equivocado queda sin clasificar');
  });
});

test('R1-C · Corregir, enseñar y confirmar se deshace entero si falta asignar el medio', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, insumos, caja } = await preparar(tx);
    const [pendiente] = await importar(tx, libro, [{ ...gasto, medio: 'Medio todavía sin cuenta' }]);
    const pedido = {
      propuesta_id: pendiente.id, contrapartida_id: insumos, campo_regla_fudo: 'comentario', ensenar_regla: 'hielo',
      confirmar: true,
    };
    const clave = randomUUID();
    const rechazo = await tx.savepoint((sp) => comando(sp, 'corregir_propuesta', pedido, clave)).catch((error: unknown) => error);
    expect(rechazo, 'no se puede guardar a medias una propuesta sin medio asignado').toMatchObject({
      code: 'FZ409', constraint_name: 'propuestas_medio_pago_asignado',
    });
    const [propuesta] = await tx`select contrapartida_id, asiento_id from public.propuestas where id = ${pendiente.id}`;
    expect(propuesta).toEqual({ contrapartida_id: null, asiento_id: null });
    expect(await tx`select id from public.reglas where libro_id = ${libro}`).toHaveLength(0);
    await comando(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Medio todavía sin cuenta', tipo_destino: 'cuenta', cuenta_id: caja, canal: 'salon',
    });
    const confirmada = await comando(tx, 'corregir_propuesta', pedido, clave);
    expect(confirmada.repetido).toBe(false);
    expect(await comando(tx, 'corregir_propuesta', pedido, clave)).toEqual({ ...confirmada, repetido: true });
    expect(await tx`select regla_id, asiento_id, contrapartida_id from public.propuestas where id = ${pendiente.id}`)
      .toEqual([{ regla_id: null, asiento_id: expect.any(String), contrapartida_id: insumos }]);
    expect(await tx`select id from public.reglas where libro_id = ${libro}`).toHaveLength(1);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    const bloque = 'perform finperz_privado.confirmar_propuestas(v_libro.id, jsonb_build_array(v_propuesta.id));';
    await mutar(tx, revision, bloque, `begin ${bloque} exception when sqlstate 'FZ409' then null; end;`);
    await expect(comprobar(tx)).rejects.toThrow('no se puede guardar a medias');
  });
});

test('R1-C · Un lector, un libro ajeno y un mes cerrado bloquean la revisión', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const { libro, sujeto, limpieza } = await preparar(tx);
    const [pendiente] = await importar(tx, libro, [gasto]);
    const pedido = { propuesta_id: pendiente.id, contrapartida_id: limpieza, confirmar: true };
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await comando(tx, 'responder_vos', { nombre: 'Lector Ejemplo', profesionales: [] });
    await expect(tx.savepoint((sp) => comando(sp, 'corregir_propuesta', pedido))).rejects.toMatchObject({ code: 'P0002' });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`;
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'corregir_propuesta', pedido))).rejects.toMatchObject({
      code: '42501', constraint_name: 'propuestas_permiso_confirmar',
    });
  });

  // Se prueba el guardado de una regla sin asiento para que los triggers de asientos no
  // oculten la ausencia del control de período sobre la propia revisión.
  const comprobarCerrado = async (tx: TransaccionPrueba) => {
    const { libro, limpieza } = await preparar(tx);
    const [pendiente] = await importar(tx, libro, [gasto]);
    await tx`reset role`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
      preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, '2026-11-01', 'ok', ${titular.id}, 'persona', 'app', ${titular.id}, 'Titular Ejemplo', now())`;
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
    const rechazo = await tx.savepoint((sp) => comando(sp, 'corregir_propuesta', {
      propuesta_id: pendiente.id, contrapartida_id: limpieza, campo_regla_fudo: 'comentario', ensenar_regla: 'hielo',
    })).catch((error: unknown) => error);
    expect(rechazo, 'El mes cerrado debe rechazar el guardado de una regla').toMatchObject({
      code: 'FZ409', constraint_name: 'periodo_cerrado',
    });
  };
  await enTransaccionDePrueba(comprobarCerrado);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, 'perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_propuesta.fecha);', '');
    await expect(comprobarCerrado(tx)).rejects.toThrow('El mes cerrado debe rechazar el guardado de una regla');
  });
});

test('R1-C · Repetir una corrección con la misma clave vuelve a exigir permiso', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, sujeto, limpieza } = await preparar(tx);
    const [pendiente] = await importar(tx, libro, [gasto]);
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await comando(tx, 'responder_vos', { nombre: 'Contador Ejemplo', profesionales: [] });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${sujeto}, ${lector.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
    const pedido = { propuesta_id: pendiente.id, contrapartida_id: limpieza, confirmar: true };
    const clave = randomUUID();
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await comando(tx, 'corregir_propuesta', pedido, clave);
    await tx`reset role`;
    await tx`update public.membresias set permisos = array['ver'] where sujeto_id = ${sujeto} and usuario_id = ${lector.id}`;
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    const rechazo = await tx.savepoint((sp) => comando(sp, 'corregir_propuesta', pedido, clave)).catch((error: unknown) => error);
    expect(rechazo, 'repetir la clave respeta el permiso revocado').toMatchObject({
      code: '42501', constraint_name: 'propuestas_permiso_confirmar',
    });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
      "      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);\n    end if;\n    if p_operacion in ('crear_producto'",
      "    end if;\n    if p_operacion in ('crear_producto'");
    await expect(comprobar(tx)).rejects.toThrow('repetir la clave respeta el permiso revocado');
  });
});
