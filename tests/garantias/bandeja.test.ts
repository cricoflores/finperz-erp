import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import type { VistaPreviaRegla } from '../../packages/motor/src/index';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

const revision = 'finperz_privado.revisar_propuesta_bandeja(jsonb)';
// El criterio de los importadores, la vista previa y la aplicación vive en esta única función (#464).
const coincidencia = 'public.coincide_regla(text,text,text,text,text,jsonb)';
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

async function preparar(tx: TransaccionPrueba, sesion = titular, negocio = 'Café Ejemplo') {
  await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
  await comando(tx, 'responder_vos', { nombre: sesion === titular ? 'Titular Ejemplo' : 'Persona Ejemplo', profesionales: [] });
  await comando(tx, 'responder_finanzas', { lleva_finanzas_personales: false });
  const { respuesta: { sujeto_id: sujeto, libro_id: libro } } = await comando(tx, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: negocio, forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await comando(tx, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' });
  const cuentas = await tx<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas
    where libro_id = ${libro} and codigo in ('1.1.01.01', '5.3.01', '5.3.02', '5.3.07') order by codigo
  `;
  expect(cuentas.map((c) => c.codigo)).toEqual(['1.1.01.01', '5.3.01', '5.3.02', '5.3.07']);
  return { sujeto, libro, caja: cuentas[0].id, limpieza: cuentas[1].id, insumos: cuentas[2].id, varios: cuentas[3].id };
}

type Fila = { concepto: string; proveedor: string; comentario: string; medio?: string; sentido?: 'entrada' | 'salida'; fecha?: string };
const tipoPorFormato: Record<string, string> = { fudo_gastos: 'gasto', fudo_ventas: 'venta', fudo_movimientos_caja: 'movimiento_caja' };
async function importar(tx: TransaccionPrueba, libro: string, filas: Fila[], formato = 'fudo_gastos') {
  const tipo = tipoPorFormato[formato];
  const { respuesta: { id } } = await comando(tx, 'importar_fudo', {
    libro_id: libro, formato, nombre_archivo: `${tipo}-inventado.xlsx`,
    huella: randomUUID().replaceAll('-', '').repeat(2),
    filas: filas.map(({ concepto, proveedor, comentario, medio, sentido, fecha }, i) => ({
      linea: i + 2, fecha: fecha ?? '2026-11-10', concepto, sentido: sentido ?? (tipo === 'venta' ? 'entrada' : 'salida'), importe: '32050',
      medio_pago: medio ?? null, tipo_movimiento: tipo, detalle: { proveedor, comentario },
      requiere_ia: false,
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
    await mutar(tx, coincidencia, "when 'proveedor' then p_patron = pg_catalog.lower(pg_catalog.btrim(p_detalle->>'proveedor'))",
      "when 'proveedor' then position(p_patron in pg_catalog.lower(pg_catalog.btrim(p_detalle->>'proveedor'))) > 0");
    await expect(comprobar(tx)).rejects.toThrow('el proveedor parecido queda sin clasificar');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, coincidencia, "when 'comentario' then position(p_patron in pg_catalog.lower(p_detalle->>'comentario')) > 0",
      "when 'comentario' then position(p_patron in lower(concat_ws(' ', p_concepto, p_detalle->>'comentario'))) > 0");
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

// Devuelve la respuesta o el error, para que cada rechazo se compruebe con una aserción propia.
function intentar(tx: TransaccionPrueba, operacion: string, datos: object, clave = randomUUID()) {
  return tx.savepoint((sp) => comando(sp, operacion, datos, clave)).catch((error: unknown) => error);
}

function ensenar(tx: TransaccionPrueba, propuesta: string, cuenta: string, campo: string, patron: string) {
  return intentar(tx, 'corregir_propuesta', {
    propuesta_id: propuesta, contrapartida_id: cuenta, campo_regla_fudo: campo, ensenar_regla: patron,
  });
}

const guardaRegla = {
  coincide: '\n    or finperz_privado.coincide_regla(v_campo, v_patron, v_propuesta.concepto, v_propuesta.fudo_detalle) is not true',
  campo: "v_campo not in ('proveedor', 'comentario')\n    or ",
  tipo: " or v_propuesta.fudo_tipo not in ('gasto', 'movimiento_caja')",
};

test('R1-C · La bandeja rechaza una regla que no está en el renglón, de otro campo o sobre una venta', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, insumos } = await preparar(tx);
    const [ajena, concepto] = await importar(tx, libro, [gasto, gasto]);
    const [venta] = await importar(tx, libro, [{ concepto: 'Venta salón', proveedor: '', comentario: 'Hielo extra' }], 'fudo_ventas');
    expect(await ensenar(tx, ajena.id, insumos, 'proveedor', 'Proveedor Inventado'), 'la regla tiene que estar en el renglón')
      .toMatchObject({ code: 'FZ400' });
    expect(await ensenar(tx, concepto.id, insumos, 'concepto', 'hielo'), 'la bandeja solo enseña proveedor o comentario')
      .toMatchObject({ code: 'FZ400' });
    expect(await ensenar(tx, venta.id, insumos, 'comentario', 'hielo'), 'una venta no enseña reglas de Fudo')
      .toMatchObject({ code: 'FZ400' });
    expect(await tx`select id from public.reglas where libro_id = ${libro}`).toHaveLength(0);
    // Control positivo: con el mismo renglón y un patrón que sí está, la regla se guarda.
    expect(await ensenar(tx, ajena.id, insumos, 'proveedor', 'Almacén Ejemplo')).toMatchObject({ repetido: false });
  };

  await enTransaccionDePrueba(comprobar);
  for (const [guarda, mensaje] of [
    [guardaRegla.coincide, 'la regla tiene que estar en el renglón'],
    [guardaRegla.campo, 'la bandeja solo enseña proveedor o comentario'],
    [guardaRegla.tipo, 'una venta no enseña reglas de Fudo'],
  ]) {
    await enTransaccionDePrueba(async (tx) => {
      await mutar(tx, revision, guarda, '');
      await expect(comprobar(tx)).rejects.toThrow(mensaje);
    });
  }
});

test('R1-C · Volver a enseñar el mismo proveedor o texto deja activa solo la nueva y lo audita', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { sujeto, libro, limpieza, insumos } = await preparar(tx);
    const [p1, p2, p3, p4] = await importar(tx, libro, [gasto, gasto, gasto, gasto]);
    const pasos = [
      [p1.id, insumos, 'proveedor', 'Almacén Ejemplo'],
      [p2.id, insumos, 'comentario', 'hielo'],
      [p3.id, limpieza, 'proveedor', '  ALMACÉN EJEMPLO '],
      [p4.id, limpieza, 'comentario', 'Hielo'],
    ] as const;
    const reglas: string[] = [];
    for (const [propuesta, cuenta, campo, patron] of pasos) {
      const resultado = await ensenar(tx, propuesta, cuenta, campo, patron);
      expect(resultado, 'volver a enseñar el mismo patrón reemplaza la regla anterior').toMatchObject({
        repetido: false, respuesta: { regla_id: expect.any(String) },
      });
      reglas.push((resultado as { respuesta: { regla_id: string } }).respuesta.regla_id);
    }
    expect(await tx`
      select id, campo, patron, contrapartida_id, activa from public.reglas where libro_id = ${libro} order by aprobada_en, id
    `, 'queda activa solo la nueva y la anterior se guarda inactiva').toEqual(expect.arrayContaining([
      { id: reglas[0], campo: 'proveedor', patron: 'almacén ejemplo', contrapartida_id: insumos, activa: false },
      { id: reglas[1], campo: 'comentario', patron: 'hielo', contrapartida_id: insumos, activa: false },
      { id: reglas[2], campo: 'proveedor', patron: 'almacén ejemplo', contrapartida_id: limpieza, activa: true },
      { id: reglas[3], campo: 'comentario', patron: 'hielo', contrapartida_id: limpieza, activa: true },
    ]));
    const [siguiente] = await importar(tx, libro, [{ ...gasto, comentario: 'Verduras' }]);
    expect(siguiente.contrapartida_id, 'la próxima importación usa la regla nueva').toBe(limpieza);

    await tx`reset role`;
    const auditoria = await tx`
      select detalle from public.auditoria where sujeto_id = ${sujeto} and accion = 'ensenar_regla_fudo' order by id
    `;
    expect(auditoria.map((fila) => fila.detalle), 'cada regla enseñada queda en la auditoría').toEqual(
      pasos.map(([propuesta, cuenta, campo, patron], i) => ({
        propuesta_id: propuesta, regla_id: reglas[i], campo, sentido: 'salida', patron: patron.trim().toLowerCase(),
        contrapartida_id: cuenta,
      })),
    );
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, `update public.reglas set activa = false
      where libro_id = v_libro.id and campo = v_campo and patron = v_patron and sentido = v_propuesta.sentido and activa;`, '');
    await expect(comprobar(tx)).rejects.toThrow('volver a enseñar el mismo patrón reemplaza la regla anterior');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, `perform finperz_privado.auditar(v_libro.sujeto_id, 'ensenar_regla_fudo', jsonb_build_object(
      'propuesta_id', v_propuesta.id, 'regla_id', v_regla, 'campo', v_campo, 'sentido', v_propuesta.sentido, 'patron', v_patron,
      'contrapartida_id', v_cuenta));`, '');
    await expect(comprobar(tx)).rejects.toThrow('cada regla enseñada queda en la auditoría');
  });
});

test('R1-C · Las reglas de Fudo no clasifican un CSV ni se apagan al enseñar el mismo concepto', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, caja, limpieza, insumos } = await preparar(tx);
    const [proveedor, comentario] = await importar(tx, libro, [gasto, gasto]);
    expect(await ensenar(tx, proveedor.id, insumos, 'proveedor', 'Almacén Ejemplo')).toMatchObject({ repetido: false });
    expect(await ensenar(tx, comentario.id, limpieza, 'comentario', 'hielo')).toMatchObject({ repetido: false });

    const csv = async (conceptos: string[]) => {
      const { respuesta: { id } } = await comando(tx, 'importar_archivo', {
        libro_id: libro, formato: 'csv_generico', cuenta_id: caja, nombre_archivo: 'caja-inventada.csv',
        huella: randomUUID().replaceAll('-', '').repeat(2),
        filas: conceptos.map((concepto, i) => ({ linea: i + 2, fecha: '2026-11-12', concepto, sentido: 'salida', importe: '15000' })),
      });
      return tx<{ id: string; contrapartida_id: string | null }[]>`
        select id, contrapartida_id from public.propuestas where importacion_id = ${id} order by linea
      `;
    };
    const [verduras] = await csv(['Verduras de la semana']);
    await comando(tx, 'corregir_propuesta', { propuesta_id: verduras.id, contrapartida_id: insumos, ensenar_regla: 'verduras' });
    const [porConcepto, deFudo] = await csv(['Más verduras', 'Pago Almacén Ejemplo']);
    expect(porConcepto.contrapartida_id, 'la regla de concepto sigue clasificando el CSV').toBe(insumos);
    expect(deFudo.contrapartida_id, 'una regla de proveedor no clasifica un CSV').toBeNull();

    // Enseñar el concepto «hielo» por el camino anterior no apaga la regla de comentario «hielo».
    const [otro] = await importar(tx, libro, [gasto]);
    await comando(tx, 'corregir_propuesta', { propuesta_id: otro.id, contrapartida_id: insumos, ensenar_regla: 'hielo' });
    expect(await tx`
      select campo, contrapartida_id, activa from public.reglas where libro_id = ${libro} and patron = 'hielo' order by campo
    `, 'enseñar el concepto «hielo» no apaga la regla de comentario «hielo»').toEqual([
      { campo: 'comentario', contrapartida_id: limpieza, activa: true },
      { campo: 'concepto', contrapartida_id: insumos, activa: true },
    ]);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.importar_csv(uuid,jsonb)', "and r.campo = 'concepto' and", 'and');
    // Hay dos protecciones: la del CSV y la del criterio compartido, que mira el proveedor y no el concepto.
    await mutar(tx, coincidencia, "when 'proveedor' then p_patron = pg_catalog.lower(pg_catalog.btrim(p_detalle->>'proveedor'))",
      "when 'proveedor' then position(p_patron in pg_catalog.lower(p_concepto)) > 0");
    await expect(comprobar(tx)).rejects.toThrow('una regla de proveedor no clasifica un CSV');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      "and campo = 'concepto' and patron = v_patron", 'and patron = v_patron');
    await expect(comprobar(tx)).rejects.toThrow('enseñar el concepto «hielo» no apaga la regla de comentario «hielo»');
  });
});

test('R1-C · Una regla aprobada se desactiva pero no cambia de campo', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, insumos } = await preparar(tx);
    const [proveedor, comentario] = await importar(tx, libro, [gasto, gasto]);
    await ensenar(tx, proveedor.id, insumos, 'proveedor', 'Almacén Ejemplo');
    await ensenar(tx, comentario.id, insumos, 'comentario', 'hielo');
    await tx`reset role`;
    const cambio = await tx.savepoint((sp) => sp`
      update public.reglas set activa = false, campo = 'concepto' where libro_id = ${libro} and campo = 'proveedor'
    `).catch((error: unknown) => error);
    expect(cambio, 'una regla aprobada no cambia de campo').toMatchObject({
      code: '23001', constraint_name: 'reglas_aprobadas_inmutables',
    });
    // Control positivo: desactivarla sin cambiar el campo sigue permitido.
    await tx`update public.reglas set activa = false where libro_id = ${libro} and campo = 'comentario'`;
    expect(await tx`select campo, activa from public.reglas where libro_id = ${libro} order by campo`).toEqual([
      { campo: 'comentario', activa: false }, { campo: 'proveedor', activa: true },
    ]);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.verificar_regla()', ' and new.campo = old.campo', '');
    await expect(comprobar(tx)).rejects.toThrow('una regla aprobada no cambia de campo');
  });
});

test('R1-C · Las reglas de proveedor y comentario de un libro no tocan otro libro', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const cafe = await preparar(tx);
    const [proveedor, comentario] = await importar(tx, cafe.libro, [gasto, gasto]);
    expect(await ensenar(tx, proveedor.id, cafe.insumos, 'proveedor', 'Almacén Ejemplo')).toMatchObject({ repetido: false });
    expect(await ensenar(tx, comentario.id, cafe.limpieza, 'comentario', 'hielo')).toMatchObject({ repetido: false });

    const otro = await preparar(tx, lector, 'Otro Negocio de Prueba');
    const renglones = [{ ...gasto, comentario: 'Verduras' }, { ...gasto, proveedor: 'Otra tienda' }];
    const ajenas = await importar(tx, otro.libro, renglones);
    expect(ajenas.map((p) => p.contrapartida_id), 'las reglas de Café Ejemplo no clasifican otro libro').toEqual([null, null]);
    expect(await ensenar(tx, ajenas[0].id, otro.limpieza, 'proveedor', 'Almacén Ejemplo')).toMatchObject({ repetido: false });
    expect(await ensenar(tx, ajenas[1].id, otro.insumos, 'comentario', 'hielo')).toMatchObject({ repetido: false });
    expect((await importar(tx, otro.libro, renglones)).map((p) => p.contrapartida_id)).toEqual([otro.limpieza, otro.insumos]);

    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
    expect(await tx`select campo, activa from public.reglas where libro_id = ${cafe.libro} order by campo`,
      'enseñar en otro libro no apaga las reglas de Café Ejemplo').toEqual([
      { campo: 'comentario', activa: true }, { campo: 'proveedor', activa: true },
    ]);
    expect((await importar(tx, cafe.libro, renglones)).map((p) => p.contrapartida_id)).toEqual([cafe.insumos, cafe.limpieza]);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)',
      'where r.libro_id = p_libro and r.activa', 'where r.activa');
    await expect(comprobar(tx)).rejects.toThrow('las reglas de Café Ejemplo no clasifican otro libro');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, 'where libro_id = v_libro.id and campo = v_campo and patron = v_patron', 'where campo = v_campo and patron = v_patron');
    await expect(comprobar(tx)).rejects.toThrow('enseñar en otro libro no apaga las reglas de Café Ejemplo');
  });
});

test('R1-C · La bandeja exige permiso para confirmar aunque se abran las guardas de corregir y confirmar', async () => {
  const permisoCorregir = 'perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);\n  if v_propuesta.asiento_id is not null';
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, sujeto, limpieza } = await preparar(tx);
    const [pendiente] = await importar(tx, libro, [gasto]);
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await comando(tx, 'responder_vos', { nombre: 'Lector Ejemplo', profesionales: [] });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`;
    // Protección externa abierta: corregir_propuesta y la confirmación dejan de pedir el permiso,
    // así la única guarda que queda es la de revisar_propuesta_bandeja.
    await mutar(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)', permisoCorregir,
      'if v_propuesta.asiento_id is not null');
    await mutar(tx, 'finperz_privado.exigir_confirmacion(public.propuestas)',
      'perform finperz_privado.exigir_permiso_confirmar((select sujeto_id from public.libros where id = p_propuesta.libro_id));', '');
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    const rechazo = await intentar(tx, 'corregir_propuesta', { propuesta_id: pendiente.id, contrapartida_id: limpieza, confirmar: true });
    expect(rechazo, 'la bandeja frena a quien solo puede ver').toMatchObject({
      code: '42501', constraint_name: 'propuestas_permiso_confirmar',
    });
    await tx`reset role`;
    expect(await tx`select contrapartida_id, asiento_id from public.propuestas where id = ${pendiente.id}`)
      .toEqual([{ contrapartida_id: null, asiento_id: null }]);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, 'perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);\n  perform finperz_privado.exigir_periodo_abierto',
      'perform finperz_privado.exigir_periodo_abierto');
    await expect(comprobar(tx)).rejects.toThrow('la bandeja frena a quien solo puede ver');
  });
});

// R1-C2 (#116): sentido de las reglas de caja. Todos los renglones son inventados.
const movimiento = (sentido: 'entrada' | 'salida', comentario: string, proveedor = ''): Fila => ({
  concepto: `${comentario} · Movimiento de caja`, proveedor, comentario, sentido,
});
const filtroSentido = '(p_sentido_regla is null or p_sentido_regla = p_sentido) and ';

test('R1-C2 · Una regla aprendida con un sentido no se aplica al sentido contrario', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, limpieza, insumos, varios } = await preparar(tx);
    const [proveedor, comentario, concepto] = await importar(tx, libro, [gasto, gasto, { ...gasto, concepto: 'Bolsas · Almacén Ejemplo' }]);
    expect(await ensenar(tx, proveedor.id, insumos, 'proveedor', 'Almacén Ejemplo')).toMatchObject({ repetido: false });
    expect(await ensenar(tx, comentario.id, limpieza, 'comentario', 'hielo')).toMatchObject({ repetido: false });
    await comando(tx, 'corregir_propuesta', { propuesta_id: concepto.id, contrapartida_id: varios, ensenar_regla: 'bolsas' });

    const [entradaComentario, entradaProveedor, entradaConcepto, salidaComentario, salidaProveedor] = await importar(tx, libro, [
      movimiento('entrada', 'Devolución de hielo'),
      movimiento('entrada', 'Reintegro', 'Almacén Ejemplo'),
      movimiento('entrada', 'Bolsas devueltas'),
      movimiento('salida', 'Hielo para la barra'),
      movimiento('salida', 'Pago a cuenta', 'Almacén Ejemplo'),
    ], 'fudo_movimientos_caja');
    expect([entradaComentario.contrapartida_id, entradaProveedor.contrapartida_id],
      'una regla de salida no se aplica a una entrada').toEqual([null, null]);
    expect(entradaConcepto.contrapartida_id, 'una regla de concepto vale para los dos sentidos').toBe(varios);
    // Decisión de Cristian: no se separa gasto de movimiento de caja; en el mismo sentido la regla aplica.
    expect([salidaComentario.contrapartida_id, salidaProveedor.contrapartida_id]).toEqual([limpieza, insumos]);
    expect(await tx`select campo, sentido from public.reglas where libro_id = ${libro} order by campo`).toEqual([
      { campo: 'comentario', sentido: 'salida' }, { campo: 'concepto', sentido: null }, { campo: 'proveedor', sentido: 'salida' },
    ]);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, coincidencia, filtroSentido, '');
    await expect(comprobar(tx)).rejects.toThrow('una regla de salida no se aplica a una entrada');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, coincidencia, 'p_sentido_regla is null or p_sentido_regla = p_sentido', 'p_sentido_regla = p_sentido');
    await expect(comprobar(tx)).rejects.toThrow('una regla de concepto vale para los dos sentidos');
  });
});

test('R1-C2 · Conviven una regla por sentido y enseñar reemplaza solo la del mismo sentido', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { sujeto, libro, limpieza, insumos, varios } = await preparar(tx);
    const [gastoUno, gastoDos] = await importar(tx, libro, [gasto, gasto]);
    const [devolucion] = await importar(tx, libro, [movimiento('entrada', 'Devolución de hielo')], 'fudo_movimientos_caja');
    expect(await ensenar(tx, gastoUno.id, insumos, 'comentario', 'hielo'), 'la regla guarda el sentido de su propuesta')
      .toMatchObject({ repetido: false });
    expect(await ensenar(tx, devolucion.id, varios, 'comentario', 'hielo'), 'conviven una regla de salida y una de entrada')
      .toMatchObject({ repetido: false });
    expect(await ensenar(tx, gastoDos.id, limpieza, 'comentario', 'hielo')).toMatchObject({ repetido: false });
    expect(await tx`
      select sentido, contrapartida_id, activa from public.reglas where libro_id = ${libro} order by sentido, activa
    `, 'enseñar de nuevo la salida no apaga la regla de entrada').toEqual([
      { sentido: 'entrada', contrapartida_id: varios, activa: true },
      { sentido: 'salida', contrapartida_id: insumos, activa: false },
      { sentido: 'salida', contrapartida_id: limpieza, activa: true },
    ]);
    const siguientes = await importar(tx, libro, [movimiento('salida', 'Hielo'), movimiento('entrada', 'Hielo sobrante')], 'fudo_movimientos_caja');
    expect(siguientes.map((p) => p.contrapartida_id), 'cada sentido usa su propia regla').toEqual([limpieza, varios]);
    await tx`reset role`;
    expect((await tx`
      select detalle->>'sentido' as sentido from public.auditoria where sujeto_id = ${sujeto} and accion = 'ensenar_regla_fudo' order by 1
    `).map((fila) => fila.sentido), 'la auditoría guarda el sentido de cada regla').toEqual(['entrada', 'salida', 'salida']);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, ' and sentido = v_propuesta.sentido and activa;', ' and activa;');
    await expect(comprobar(tx)).rejects.toThrow('enseñar de nuevo la salida no apaga la regla de entrada');
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`drop index public.reglas_patron_vigente`;
    await tx`create unique index reglas_patron_vigente on public.reglas (libro_id, campo, patron) where activa`;
    await expect(comprobar(tx)).rejects.toThrow('conviven una regla de salida y una de entrada');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, 'values (v_libro.id, v_campo, v_propuesta.sentido, v_patron', 'values (v_libro.id, v_campo, null, v_patron');
    await expect(comprobar(tx)).rejects.toThrow('la regla guarda el sentido de su propuesta');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, revision, "'sentido', v_propuesta.sentido, ", '');
    await expect(comprobar(tx)).rejects.toThrow('la auditoría guarda el sentido de cada regla');
  });
});

test('R1-C2 · Una regla de proveedor o comentario no se guarda sin sentido ni lo cambia', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, insumos } = await preparar(tx);
    const [pendiente] = await importar(tx, libro, [gasto]);
    expect(await ensenar(tx, pendiente.id, insumos, 'proveedor', 'Almacén Ejemplo')).toMatchObject({ repetido: false });
    // Con el contexto de la titular, para que pase la regla «la aprueba una persona» y se vea el control de la tabla.
    await tx`reset role`;
    const insertar = (campo: string, sentido: string | null) => tx.savepoint((sp) => sp`
      insert into public.reglas (libro_id, campo, sentido, patron, contrapartida_id, aprobada_por)
      values (${libro}, ${campo}, ${sentido}, 'distribuidora ejemplo', ${insumos}, ${titular.id})
    `).catch((error: unknown) => error);
    expect(await insertar('comentario', null), 'una regla de comentario sin sentido se rechaza')
      .toMatchObject({ code: '23514', constraint_name: 'reglas_sentido' });
    expect(await insertar('concepto', 'entrada'), 'una regla de concepto no lleva sentido')
      .toMatchObject({ code: '23514', constraint_name: 'reglas_sentido' });
    const cambio = await tx.savepoint((sp) => sp`
      update public.reglas set activa = false, sentido = 'entrada' where libro_id = ${libro} and campo = 'proveedor'
    `).catch((error: unknown) => error);
    expect(cambio, 'una regla aprobada no cambia de sentido').toMatchObject({
      code: '23001', constraint_name: 'reglas_aprobadas_inmutables',
    });
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.reglas drop constraint reglas_sentido`;
    await expect(comprobar(tx)).rejects.toThrow('una regla de comentario sin sentido se rechaza');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.verificar_regla()', ' and new.sentido is not distinct from old.sentido', '');
    await expect(comprobar(tx)).rejects.toThrow('una regla aprobada no cambia de sentido');
  });
});

test('R1-C2 · Las reglas existentes toman el sentido de la propuesta que las enseñó; sin auditoría se desactivan', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, limpieza, insumos, varios } = await preparar(tx);
    const [proveedor, concepto] = await importar(tx, libro, [gasto, { ...gasto, concepto: 'Bolsas · Almacén Ejemplo' }]);
    const [devolucion] = await importar(tx, libro, [movimiento('entrada', 'Devolución de hielo')], 'fudo_movimientos_caja');
    await ensenar(tx, proveedor.id, insumos, 'proveedor', 'Almacén Ejemplo');
    await ensenar(tx, devolucion.id, limpieza, 'comentario', 'hielo');
    await comando(tx, 'corregir_propuesta', { propuesta_id: concepto.id, contrapartida_id: varios, ensenar_regla: 'bolsas' });

    // Estado anterior a la migración: reglas de la Bandeja sin sentido y una regla sin auditoría.
    await tx`reset role`;
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_constraintdef(oid) as definicion from pg_constraint where conname = 'reglas_sentido'
    `;
    await tx`alter table public.reglas drop constraint reglas_sentido`;
    await tx`alter table public.reglas disable trigger reglas_aprobadas_inmutables`;
    await tx`update public.reglas set sentido = null where libro_id = ${libro}`;
    await tx`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
      values (${libro}, 'comentario', 'regla sin auditoría', ${varios}, ${titular.id})`;

    await tx`select finperz_privado.completar_sentido_reglas()`;
    await tx`alter table public.reglas enable trigger reglas_aprobadas_inmutables`;
    const reglas = await tx`select campo, patron, sentido, activa from public.reglas where libro_id = ${libro} order by campo, patron`;
    expect(reglas.filter((r) => r.patron !== 'regla sin auditoría'), 'cada regla toma el sentido de la propuesta que la enseñó')
      .toEqual([
        { campo: 'comentario', patron: 'hielo', sentido: 'entrada', activa: true },
        { campo: 'concepto', patron: 'bolsas', sentido: null, activa: true },
        { campo: 'proveedor', patron: 'almacén ejemplo', sentido: 'salida', activa: true },
      ]);
    expect(reglas.find((r) => r.patron === 'regla sin auditoría'), 'una regla sin auditoría se desactiva')
      .toEqual({ campo: 'comentario', patron: 'regla sin auditoría', sentido: null, activa: false });
    // Después de completar, todas las reglas cumplen la restricción de sentido.
    await tx.unsafe(`alter table public.reglas add constraint reglas_sentido ${definicion}`);
  };

  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.completar_sentido_reglas()', 'set sentido = p.sentido', 'set sentido = null');
    await expect(comprobar(tx)).rejects.toThrow('cada regla toma el sentido de la propuesta que la enseñó');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.completar_sentido_reglas()',
      "update public.reglas set activa = false\n    where campo in ('proveedor', 'comentario') and sentido is null and activa;", '');
    await expect(comprobar(tx)).rejects.toThrow('una regla sin auditoría se desactiva');
  });
});

test('R1-C2 · La IA no confirma una propuesta que cita una regla del sentido contrario', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const { libro, insumos, varios } = await preparar(tx);
    const [hielo, bolsas] = await importar(tx, libro, [gasto, { ...gasto, concepto: 'Bolsas · Almacén Ejemplo' }]);
    expect(await ensenar(tx, hielo.id, insumos, 'comentario', 'hielo')).toMatchObject({ repetido: false });
    await comando(tx, 'corregir_propuesta', { propuesta_id: bolsas.id, contrapartida_id: varios, ensenar_regla: 'bolsas' });
    const [devolucion, salida, entradaConcepto] = await importar(tx, libro, [
      movimiento('entrada', 'Devolución de hielo'), movimiento('salida', 'Hielo para la barra'), movimiento('entrada', 'Bolsas devueltas'),
    ], 'fudo_movimientos_caja');
    expect([salida.contrapartida_id, entradaConcepto.contrapartida_id]).toEqual([insumos, varios]);

    // Propuesta pendiente de antes de la migración: una entrada que cita la regla de salida.
    await tx`reset role`;
    await tx`update public.propuestas set (regla_id, contrapartida_id) = (select regla_id, contrapartida_id from public.propuestas where id = ${salida.id})
      where id = ${devolucion.id}`;
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
    await comando(tx, 'cambiar_llave_ia', { libro_id: libro, modo: 'reglas_aprobadas' });
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'ia', canal: 'api' });
    const confirmar = (id: string) => intentar(tx, 'confirmar_propuestas', { libro_id: libro, propuestas: [id] });
    expect(await confirmar(devolucion.id), 'la IA no confirma una entrada con una regla de salida')
      .toMatchObject({ code: '42501', constraint_name: 'ia_sin_regla_aprobada' });
    expect(await confirmar(salida.id), 'la IA confirma una salida con su regla de salida').toMatchObject({ repetido: false });
    expect(await confirmar(entradaConcepto.id), 'una regla de concepto deja confirmar a la IA en los dos sentidos')
      .toMatchObject({ repetido: false });
  };

  const guarda = 'finperz_privado.exigir_regla_aprobada(public.propuestas)';
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, guarda, '\n      and (r.sentido is null or r.sentido = p_propuesta.sentido)', '');
    await expect(comprobar(tx)).rejects.toThrow('la IA no confirma una entrada con una regla de salida');
  });
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, guarda, 'r.sentido is null or r.sentido = p_propuesta.sentido', 'r.sentido = p_propuesta.sentido');
    await expect(comprobar(tx)).rejects.toThrow('una regla de concepto deja confirmar a la IA en los dos sentidos');
  });
});

// #464: aplicar una regla recién enseñada a lo que ya estaba pendiente, sin confirmar nada. Datos inventados.
const aplicar = 'finperz_privado.aplicar_regla_pendientes(jsonb)';
const alcance = 'finperz_privado.pendientes_de_regla(uuid)';
const persona = (tx: TransaccionPrueba, sesion = titular) => comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
const con = (comentario: string, extra: Partial<Fila> = {}): Fila => ({ ...gasto, comentario, ...extra });
const verVista = async (tx: TransaccionPrueba, regla: string) =>
  (await tx<{ vista: VistaPreviaRegla }[]>`select public.previsualizar_aplicacion_regla(${regla}::uuid) as vista`)[0].vista;
const foto = (tx: TransaccionPrueba, libro: string) =>
  tx`select id, contrapartida_id, regla_id, corregida_por, asiento_id, descartada from public.propuestas where libro_id = ${libro} order by id`;

// El caso de la ficha: 12 que coinciden, 2 corregidas a mano y todo lo que no se tiene que tocar.
async function prepararFicha(tx: TransaccionPrueba) {
  const { sujeto, libro, limpieza: otraCuenta } = await preparar(tx);
  const [{ id: cuenta }] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and codigo = '5.1.01'`;
  const ids = async (filas: Fila[], formato?: string) => (await importar(tx, libro, filas, formato)).map((p) => p.id);
  const doce = await ids(Array(12).fill(con('Bolsa de Hielo')));
  const [ensenada, ...resto] = await ids([...Array(7).fill(con('Hielo')), con('hielo', { fecha: '2026-12-05' }), con('Verduras')]);
  await ids([con('Hielo devuelto', { sentido: 'entrada' }), con('Propina del hielo')], 'fudo_movimientos_caja');
  await ids([con('Venta con hielo')], 'fudo_ventas');
  for (const [i, id] of resto.slice(0, 5).entries()) {
    await comando(tx, 'corregir_propuesta', { propuesta_id: id, contrapartida_id: otraCuenta, ...(i > 1 && { confirmar: true }) });
  }
  await tx`reset role`;
  await tx`update public.propuestas set descartada = true, motivo_descarte = 'prueba' where id = ${resto[5]}`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
    preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
    values (${libro}, '2026-12-01', 'ok', ${titular.id}, 'persona', 'app', ${titular.id}, 'Titular Ejemplo', now())`;
  await persona(tx);
  return { sujeto, libro, cuenta, otraCuenta, doce, ensenada, ids };
}

async function ensenarFicha(tx: TransaccionPrueba, mundo: { libro: string; ensenada: string; cuenta: string }, patron = 'hielo', confirmar = true) {
  const { respuesta } = await comando(tx, 'corregir_propuesta', {
    propuesta_id: mundo.ensenada, contrapartida_id: mundo.cuenta, campo_regla_fudo: 'comentario', ensenar_regla: patron,
    ...(confirmar && { confirmar }),
  });
  const vista = respuesta.vista_previa as unknown as VistaPreviaRegla;
  return { vista, pedido: { libro_id: mundo.libro, regla_id: respuesta.regla_id, huella_pendientes: vista.huella_pendientes } };
}

test('#464 · Enseñar solo cuenta; con «sí» cambian los 12, sin confirmar, y nada más (G2, G4, G8)', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const mundo = await prepararFicha(tx);
    const inicial = await foto(tx, mundo.libro);
    const { vista, pedido } = await ensenarFicha(tx, mundo);
    expect(vista, 'la vista previa cuenta 12 y deja afuera 2').toMatchObject({ cantidad: 12, omitidas_corregidas: 2 });
    expect(vista.muestra.map((m) => [m.id, m.importe, m.contrapartida_id]).sort()).toEqual(mundo.doce.map((id) => [id, '32050', null]).sort());
    const antes = await foto(tx, mundo.libro);
    expect(antes.filter((p) => p.id !== mundo.ensenada), 'enseñar no cambia ningún pendiente').toEqual(inicial.filter((p) => p.id !== mundo.ensenada));
    const asientos = await tx`select id from public.asientos where libro_id = ${mundo.libro} order by id`;
    const clave = randomUUID();
    const primera = await comando(tx, 'aplicar_regla_pendientes', pedido, clave);
    expect(primera).toEqual({ respuesta: { regla_id: pedido.regla_id, aplicadas: 12 }, repetido: false });
    const despues = await foto(tx, mundo.libro);
    expect(despues, 'cambian solo los 12 y siguen sin confirmar').toEqual(antes.map((p) =>
      (mundo.doce.includes(p.id) ? { ...p, contrapartida_id: mundo.cuenta, regla_id: pedido.regla_id } : p)));
    expect(await tx`select id from public.asientos where libro_id = ${mundo.libro} order by id`).toEqual(asientos);
    expect(await comando(tx, 'aplicar_regla_pendientes', pedido, clave)).toEqual({ ...primera, repetido: true });
    expect(await intentar(tx, 'aplicar_regla_pendientes', pedido)).toMatchObject({ code: 'FZ409' });
    expect(await foto(tx, mundo.libro)).toEqual(despues);
    await tx`reset role`;
    const [{ detalle }] = await tx`select detalle from public.auditoria where sujeto_id = ${mundo.sujeto} and accion = 'aplicar_regla_pendientes'`;
    expect(detalle.antes, 'la auditoría guarda cómo estaba cada uno').toHaveLength(12);
  };
  await enTransaccionDePrueba(comprobar);
  // Controles negativos: sin cada protección, la misma prueba se pone roja.
  for (const [original, cambio] of [['p.corregida_por is null\n  from', 'true\n  from'], ["like '%propina%'", "like 'nunca'"],
    ['pe.aprobado_por is not null', 'false'], ['not p.descartada', 'true']]) {
    await enTransaccionDePrueba(async (tx) => {
      await mutar(tx, alcance, original, cambio);
      await expect(comprobar(tx), original).rejects.toThrow('la vista previa cuenta 12 y deja afuera 2');
    });
  }
}, 60_000);

test('#464 · Si la Bandeja, la regla o la cuenta cambiaron, no se toca ninguno (G2, G3)', async () => {
  const rechaza = async (tx: TransaccionPrueba, libro: string, pedido: object, motivo: string, codigo = 'FZ409') => {
    const antes = await foto(tx, libro);
    expect(await intentar(tx, 'aplicar_regla_pendientes', pedido), motivo).toMatchObject({ code: codigo });
    expect(await foto(tx, libro), motivo).toEqual(antes);
  };
  const cambio = async (tx: TransaccionPrueba) => {
    const mundo = await prepararFicha(tx);
    const { pedido } = await ensenarFicha(tx, mundo);
    await comando(tx, 'corregir_propuesta', { propuesta_id: mundo.doce[0], contrapartida_id: mundo.otraCuenta });
    await rechaza(tx, mundo.libro, pedido, 'uno se corrigió entre la pregunta y el sí');
    const vista = await verVista(tx, pedido.regla_id);
    expect(vista).toMatchObject({ cantidad: 11, omitidas_corregidas: 3 });
    expect((await comando(tx, 'aplicar_regla_pendientes', { ...pedido, huella_pendientes: vista.huella_pendientes })).respuesta.aplicadas).toBe(11);
  };
  await enTransaccionDePrueba(cambio);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, aplicar, "if public.previsualizar_aplicacion_regla(v_regla.id)->>'huella_pendientes' is distinct from p_datos->>'huella_pendientes' then", 'if false then');
    await expect(cambio(tx)).rejects.toThrow('uno se corrigió entre la pregunta y el sí');
  });

  await enTransaccionDePrueba(async (tx) => {
    const mundo = await prepararFicha(tx);
    const { pedido } = await ensenarFicha(tx, mundo);
    // Falla a mitad de camino: con una sola fila que no se puede guardar, no queda ninguna.
    await tx`reset role`;
    await tx.unsafe(`alter table public.propuestas add constraint falla_464 check (id <> '${mundo.doce[5]}' or regla_id is null) not valid`);
    await persona(tx);
    await rechaza(tx, mundo.libro, pedido, 'todo o nada', '23514');
  });
  for (const [sql, motivo] of [
    ['update public.reglas set activa = false where id = $1', 'la regla se desactivó'],
    ['update public.cuentas c set activa = false from public.reglas r where r.id = $1 and c.id = r.contrapartida_id', 'la cuenta ya no se usa'],
  ]) {
    await enTransaccionDePrueba(async (tx) => {
      const mundo = await prepararFicha(tx);
      const { pedido } = await ensenarFicha(tx, mundo);
      await tx`reset role`;
      await tx`set local session_replication_role = replica`;
      await tx.unsafe(sql, [pedido.regla_id]);
      await tx`set local session_replication_role = origin`;
      await persona(tx);
      await rechaza(tx, mundo.libro, pedido, motivo);
    });
  }
}, 60_000);

test('#464 · Solo una persona con permiso para confirmar, en su propio negocio (G5, G7)', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const mundo = await prepararFicha(tx);
    const { pedido } = await ensenarFicha(tx, mundo);
    const antes = await foto(tx, mundo.libro);
    for (const claims of [{ actor_tipo: 'ia', canal: 'api' }, { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() },
      { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() }]) {
      await comoUsuarioSQL(tx, titular.id, claims);
      expect(await intentar(tx, 'aplicar_regla_pendientes', pedido), 'un agente o una credencial no aplica').toMatchObject({ code: '42501' });
    }
    await persona(tx, lector);
    const ver = () => tx.savepoint((sp) => verVista(sp, pedido.regla_id)).catch((e: unknown) => e);
    expect(await intentar(tx, 'aplicar_regla_pendientes', pedido), 'otro negocio').toMatchObject({ code: 'P0002' });
    expect(await ver()).toMatchObject({ code: 'P0002' });
    await comando(tx, 'responder_vos', { nombre: 'Persona Ejemplo', profesionales: [] });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${mundo.sujeto}, ${lector.id}, 'profesional', 'contador', array['ver'])`;
    await persona(tx, lector);
    const clave = randomUUID();
    const permisos = async (lista: string[]) => {
      await tx`reset role`;
      await tx`update public.membresias set permisos = ${lista} where sujeto_id = ${mundo.sujeto} and usuario_id = ${lector.id}`;
      await persona(tx, lector);
    };
    expect(await intentar(tx, 'aplicar_regla_pendientes', pedido), 'sin permiso para confirmar').toMatchObject({ code: '42501' });
    expect(await ver()).toMatchObject({ code: 'P0002' });
    expect(await foto(tx, mundo.libro)).toEqual(antes);
    await permisos(['ver', 'confirmar_propuestas']);
    expect((await comando(tx, 'aplicar_regla_pendientes', pedido, clave)).respuesta.aplicadas).toBe(12);
    await permisos(['ver']);
    expect(await intentar(tx, 'aplicar_regla_pendientes', pedido, clave), 'repetir vuelve a pedir el permiso').toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(comprobar);
  for (const [firma, original, cambio, mensaje] of [
    [aplicar, 'perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);', '', 'sin permiso para confirmar'],
    ['public.ejecutar_comando(uuid,text,jsonb)', "if p_operacion = 'aplicar_regla_pendientes' then", 'if false then', 'repetir vuelve a pedir el permiso'],
  ]) {
    await enTransaccionDePrueba(async (tx) => {
      await mutar(tx, firma, original, cambio);
      await expect(comprobar(tx)).rejects.toThrow(mensaje);
    });
  }
}, 60_000);

// Quién no puede ver la muestra aunque la sesión sea la del titular del mismo negocio.
const noPersonas: [string, Parameters<typeof comoUsuarioSQL>[2]][] = [
  ['IA por API', { actor_tipo: 'ia', canal: 'api' }],
  ['IA por MCP', { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() }],
  ['persona por MCP', { actor_tipo: 'persona', canal: 'mcp' }],
  ['credencial por API', { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() }],
  ['proceso', { actor_tipo: 'proceso', canal: 'tarea_programada' }],
];

test('#464 · La vista previa es solo para personas, aunque el agente sea del mismo negocio (G5, G7)', async () => {
  const comprobar = (casos: typeof noPersonas) => async (tx: TransaccionPrueba) => {
    const mundo = await prepararFicha(tx);
    const { pedido } = await ensenarFicha(tx, mundo);
    for (const [quien, claims] of casos) {
      await comoUsuarioSQL(tx, titular.id, claims);
      // Con una regla inexistente da lo mismo: se rechaza antes de leerla.
      for (const regla of [pedido.regla_id, randomUUID()]) {
        const resultado = await tx.savepoint((sp) => verVista(sp, regla)).catch((e: unknown) => e);
        expect(resultado, `${quien} no ve la muestra`).toMatchObject({ code: '42501', constraint_name: 'regla_pendientes_solo_persona' });
      }
    }
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'api' });
    expect((await verVista(tx, pedido.regla_id)).cantidad).toBe(12);
  };
  await enTransaccionDePrueba(comprobar(noPersonas));
  for (const caso of noPersonas) {
    await enTransaccionDePrueba(async (tx) => {
      await mutar(tx, 'public.previsualizar_aplicacion_regla(uuid,uuid)', 'perform finperz_privado.exigir_persona_regla();', '');
      await expect(comprobar([caso])(tx)).rejects.toThrow(`${caso[0]} no ve la muestra`);
    });
  }
}, 60_000);

test('#464 · Repetir la corrección que enseñó la regla no devuelve la muestra a quien perdió el acceso (G4, G7)', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const mundo = await prepararFicha(tx);
    await persona(tx, lector);
    await comando(tx, 'responder_vos', { nombre: 'Persona Ejemplo', profesionales: [] });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${mundo.sujeto}, ${lector.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
    await persona(tx, lector);
    // Por concepto y sin confirmar.
    const pedido = { propuesta_id: mundo.ensenada, contrapartida_id: mundo.cuenta, ensenar_regla: 'hielo' };
    const clave = randomUUID();
    const primera = await comando(tx, 'corregir_propuesta', pedido, clave);
    const vista = primera.respuesta.vista_previa as unknown as VistaPreviaRegla;
    expect(vista.muestra.length).toBeGreaterThan(0);

    // Con el acceso vigente vuelve lo guardado, aunque la Bandeja ya sea otra, y no se escribe nada.
    await persona(tx);
    await comando(tx, 'corregir_propuesta', { propuesta_id: mundo.doce[0], contrapartida_id: mundo.otraCuenta });
    const estado = async () => {
      await tx`reset role`;
      const [conteo] = await tx`select (select count(*)::int from public.auditoria where sujeto_id = ${mundo.sujeto}) as auditoria,
        (select count(*)::int from public.reglas where libro_id = ${mundo.libro}) as reglas`;
      return { ...conteo, propuestas: await foto(tx, mundo.libro) };
    };
    const antes = await estado();
    await persona(tx, lector);
    expect((await verVista(tx, primera.respuesta.regla_id)).cantidad).toBe(vista.cantidad - 1);
    expect(await comando(tx, 'corregir_propuesta', pedido, clave), 'repetir devuelve lo guardado').toEqual({ ...primera, repetido: true });
    expect(await estado(), 'repetir no escribe').toEqual(antes);

    for (const [quien, claims] of noPersonas) {
      await comoUsuarioSQL(tx, lector.id, claims);
      expect(await intentar(tx, 'corregir_propuesta', pedido, clave), quien).toMatchObject({ code: '42501' });
    }
    await tx`reset role`;
    await tx`update public.membresias set permisos = array['ver'] where sujeto_id = ${mundo.sujeto} and usuario_id = ${lector.id}`;
    await persona(tx, lector);
    expect(await intentar(tx, 'corregir_propuesta', pedido, clave), 'solo lectura no recibe la muestra').toMatchObject({ code: '42501' });
    await tx`reset role`;
    await tx`delete from public.membresias where sujeto_id = ${mundo.sujeto} and usuario_id = ${lector.id}`;
    await persona(tx, lector);
    expect(await intentar(tx, 'corregir_propuesta', pedido, clave), 'sin membresía no recibe la muestra').toMatchObject({ code: 'P0002' });
  };
  await enTransaccionDePrueba(comprobar);
  for (const [original, cambio, mensaje] of [
    ["v_pedido.respuesta ? 'vista_previa'", 'false', 'solo lectura no recibe la muestra'],
    ["where r.id = (v_pedido.respuesta->>'regla_id')::uuid and public.tiene_permiso(l.sujeto_id, 'ver')",
      "where r.id = (v_pedido.respuesta->>'regla_id')::uuid", 'sin membresía no recibe la muestra'],
  ]) {
    await enTransaccionDePrueba(async (tx) => {
      await mutar(tx, 'public.ejecutar_comando(uuid,text,jsonb)', original, cambio);
      await expect(comprobar(tx)).rejects.toThrow(mensaje);
    });
  }
}, 60_000);

test('#464 · La muestra se corta en 20 y la cantidad cuenta todos', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const mundo = await prepararFicha(tx);
    await mundo.ids(Array(13).fill(con('Hielo en cubos')));
    const { vista, pedido } = await ensenarFicha(tx, mundo);
    expect(vista.cantidad).toBe(25);
    expect(vista.muestra, 'la muestra tiene tope').toHaveLength(20);
    expect((await comando(tx, 'aplicar_regla_pendientes', pedido)).respuesta.aplicadas).toBe(25);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'public.previsualizar_aplicacion_regla(uuid,uuid)', 'limit 20', '');
    await expect(comprobar(tx)).rejects.toThrow('la muestra tiene tope');
  });
}, 60_000);

test('#464 · Una compra común a varias sucursales solo la alcanza una regla de mercadería', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const mundo = await prepararFicha(tx);
    const [ensenaOtra] = await mundo.ids([con('Hielo')]);
    await tx`reset role`;
    await tx`update public.propuestas set comun_confirmado = true, motivo_comun = 'Prueba', contrapartida_id = ${mundo.cuenta} where id = ${mundo.doce[0]}`;
    await persona(tx);
    const otra = await ensenarFicha(tx, { ...mundo, ensenada: ensenaOtra, cuenta: mundo.otraCuenta });
    // Las 12 menos la común; la que después enseña la otra regla también está pendiente.
    expect(otra.vista.muestra.map((m) => m.id).sort(), 'la compra común queda afuera')
      .toEqual([...mundo.doce.slice(1), mundo.ensenada].sort());
    expect((await comando(tx, 'aplicar_regla_pendientes', otra.pedido)).respuesta.aplicadas).toBe(12);
    const mercaderia = await ensenarFicha(tx, mundo);
    expect(mercaderia.vista.muestra.map((m) => m.id).sort()).toEqual([...mundo.doce].sort());
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, alcance, 'not p.comun_confirmado', 'true');
    await expect(comprobar(tx)).rejects.toThrow('la compra común queda afuera');
  });
}, 60_000);

test('#464 · Una regla más corta reemplaza a otra más larga, y la muestra dice qué cuenta tenía cada uno', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const mundo = await prepararFicha(tx);
    const [ensenaLarga] = await mundo.ids([con('Bolsa de Hielo')]);
    const larga = await ensenarFicha(tx, { ...mundo, ensenada: ensenaLarga, cuenta: mundo.otraCuenta }, 'bolsa de hielo');
    expect((await comando(tx, 'aplicar_regla_pendientes', larga.pedido)).respuesta.aplicadas).toBe(12);
    const corta = await ensenarFicha(tx, mundo, 'hielo');
    expect(corta.vista.cantidad).toBe(12);
    expect(new Set(corta.vista.muestra.map((m) => m.cuenta_codigo))).toEqual(new Set(['5.3.01']));
    expect((await comando(tx, 'aplicar_regla_pendientes', corta.pedido)).respuesta.aplicadas).toBe(12);
    const quedaron = (await foto(tx, mundo.libro)).filter((p) => mundo.doce.includes(p.id));
    expect(quedaron.map((p) => [p.contrapartida_id, p.regla_id, p.asiento_id]))
      .toEqual(mundo.doce.map(() => [mundo.cuenta, corta.pedido.regla_id, null]));
  });
}, 60_000);

test('#464 · Si el mes se cierra primero, aplicar la regla espera y no cambia nada (dos conexiones, G2)', async () => {
  const sesion = await entrar(`cierre-bandeja-${randomUUID()}@example.com`, true);
  const { libro, periodo, pedido } = await conPostgres((bd) => bd.begin(async (tx) => {
    const mundo = await preparar(tx, sesion);
    const { respuesta: { id } } = await comando(tx, 'importar_archivo', {
      libro_id: mundo.libro, formato: 'csv_generico', cuenta_id: mundo.caja, nombre_archivo: 'cierre-inventado.csv',
      huella: randomUUID().replaceAll('-', '').repeat(2),
      filas: ['Hielo', 'Hielo molido', 'Bolsa de hielo'].map((concepto, i) => ({ linea: i + 2, fecha: '2026-11-10', concepto, sentido: 'salida', importe: '32050' })),
    });
    const [ensenada] = await tx`select id from public.propuestas where importacion_id = ${id} order by linea`;
    const { respuesta } = await comando(tx, 'corregir_propuesta', {
      propuesta_id: ensenada.id, contrapartida_id: mundo.insumos, ensenar_regla: 'hielo', confirmar: true,
    });
    const vista = respuesta.vista_previa as unknown as VistaPreviaRegla;
    expect(vista.cantidad).toBe(2);
    const cierre = await comando(tx, 'preparar_cierre', { libro_id: mundo.libro, mes: '2026-11-01', resultado_control: 'ok' });
    return { libro: mundo.libro, periodo: cierre.respuesta.id,
      pedido: { libro_id: mundo.libro, regla_id: respuesta.regla_id, huella_pendientes: vista.huella_pendientes } };
  }));
  const antes = await conPostgres((bd) => bd.begin((tx) => foto(tx, libro)));
  const deshacer = new Error('deshacer');
  const aplicarAparte = (sinBloqueo = false) => conPostgres((bd) => bd.begin(async (tx) => {
    if (sinBloqueo) {
      await tx`set local lock_timeout = '3s'`;
      await mutar(tx, aplicar, 'for no key update', '');
    }
    await persona(tx, sesion);
    const { respuesta } = await comando(tx, 'aplicar_regla_pendientes', pedido);
    if (sinBloqueo) throw Object.assign(deshacer, { aplicadas: respuesta.aplicadas });
    return respuesta;
  })).catch((error: unknown) => error);

  let segundo!: Promise<unknown>;
  await conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx`select pg_backend_pid() as pid`;
    await persona(tx, sesion);
    // Aprobar no está permitido con el rol de la sesión; la función valida a la persona por sus datos de acceso.
    await tx`reset role`;
    await tx`select public.aprobar_cierre(${randomUUID()}::uuid, ${periodo}::uuid, null)`;
    // Control negativo: sin tomar el libro no espera al cierre y cambia los dos (su transacción se deshace).
    expect(await aplicarAparte(true)).toMatchObject({ message: 'deshacer', aplicadas: 2 });
    segundo = aplicarAparte();
    await conPostgres((otra) => expect.poll(async () => (await otra`
      select exists (select 1 from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera,
    { timeout: 8000, message: 'aplicar tiene que esperar al cierre' }).toBe(true));
  }));
  expect(await segundo).toMatchObject({ code: 'FZ409' });
  expect(await conPostgres((bd) => bd.begin((tx) => foto(tx, libro)))).toEqual(antes);
}, 60_000);

// Cruce con #465: el paso que lleva a compras las reglas y los pendientes que iban a una cuenta de stock.
const cuentasCompras = readFileSync(new URL('../../supabase/migrations/20270131120000_cuentas_compras_base.sql', import.meta.url), 'utf8');
const pasoStock = /alter table public\.reglas disable trigger[\s\S]*?alter table public\.reglas enable trigger[^;]*;/.exec(cuentasCompras)![0];

test('#464 · Con las cuentas de compras y stock (#465), los pendientes van a compras y nunca a stock (G2, G3)', async () => {
  const armar = async (tx: TransaccionPrueba) => {
    const mundo = await preparar(tx);
    const { respuesta } = await comando(tx, 'crear_cuenta_compra', {
      libro_id: mundo.libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0',
    });
    const cuentas = await tx`select id, codigo from public.cuentas where libro_id = ${mundo.libro} and codigo in ('1.1.06.01', '5.1.01') order by codigo`;
    const pendientes = (await importar(tx, mundo.libro, Array(4).fill(con('Hielo')))).map((p) => p.id);
    return { ...mundo, compras: respuesta.id, stock: (respuesta.cuenta_stock as unknown as { id: string }).id,
      stockGeneral: cuentas[0].id as string, comprasGeneral: cuentas[1].id as string, pendientes };
  };
  const cuentasDe = async (tx: TransaccionPrueba, ids: string[]) => Promise.all(ids.map(async (id) =>
    (await tx`select contrapartida_id, regla_id from public.propuestas where id = ${id}`)[0]));

  // Una regla nueva hacia «Compras - Hielo» se aplica; hacia cualquiera de las dos de stock ni se enseña.
  await enTransaccionDePrueba(async (tx) => {
    const mundo = await armar(tx);
    const [ensenada, ...resto] = mundo.pendientes;
    for (const cuenta of [mundo.stock, mundo.stockGeneral]) {
      expect(await intentar(tx, 'corregir_propuesta', {
        propuesta_id: ensenada, contrapartida_id: cuenta, campo_regla_fudo: 'comentario', ensenar_regla: 'hielo',
      })).toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_stock_no_es_destino' });
    }
    const { vista, pedido } = await ensenarFicha(tx, { ...mundo, ensenada, cuenta: mundo.compras });
    expect(vista.cantidad).toBe(3);
    expect((await comando(tx, 'aplicar_regla_pendientes', pedido)).respuesta.aplicadas).toBe(3);
    expect(await cuentasDe(tx, resto)).toEqual(resto.map(() => ({ contrapartida_id: mundo.compras, regla_id: pedido.regla_id })));
  });

  // Una regla vieja hacia 1.1.06.01, con un pendiente que ya la usaba, como estaban antes de #465.
  const dejarVieja = async (tx: TransaccionPrueba) => {
    const mundo = await armar(tx);
    await tx`reset role`;
    for (const [tabla, disparador] of [['reglas', 'reglas_destino_stock'], ['propuestas', 'propuestas_destino_stock_cambio']]) {
      await tx.unsafe(`alter table public.${tabla} disable trigger ${disparador}`);
    }
    const [{ id: regla }] = await tx`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
      values (${mundo.libro}, 'concepto', 'hielo', ${mundo.stockGeneral}, ${titular.id}) returning id`;
    await tx`update public.propuestas set contrapartida_id = ${mundo.stockGeneral}, regla_id = ${regla} where id = ${mundo.pendientes[0]}`;
    await tx`alter table public.reglas enable trigger reglas_destino_stock`;
    await tx`alter table public.propuestas enable trigger propuestas_destino_stock_cambio`;
    return { ...mundo, regla: regla as string };
  };
  const pedir = async (tx: TransaccionPrueba, { libro, regla }: { libro: string; regla: string }) => {
    const vista = await verVista(tx, regla);
    return { vista, pedido: { libro_id: libro, regla_id: regla, huella_pendientes: vista.huella_pendientes } };
  };
  await enTransaccionDePrueba(async (tx) => {
    const mundo = await dejarVieja(tx);
    await tx.unsafe(pasoStock);
    await persona(tx);
    const { vista, pedido } = await pedir(tx, mundo);
    expect(vista.cantidad, 'el que ya pasó a compras no vuelve a cambiar').toBe(3);
    expect((await comando(tx, 'aplicar_regla_pendientes', pedido)).respuesta.aplicadas).toBe(3);
    expect(await cuentasDe(tx, mundo.pendientes)).toEqual(mundo.pendientes.map(() => ({ contrapartida_id: mundo.comprasGeneral, regla_id: mundo.regla })));
  });

  // Si una regla activa todavía apuntara a stock, aplicarla no cambia nada.
  const rechaza = async (tx: TransaccionPrueba) => {
    const mundo = await dejarVieja(tx);
    await persona(tx);
    const { pedido } = await pedir(tx, mundo);
    const antes = await foto(tx, mundo.libro);
    expect(await intentar(tx, 'aplicar_regla_pendientes', pedido), 'una regla hacia stock no se aplica')
      .toMatchObject({ code: 'FZ409', message: 'La cuenta de la regla ya no se puede usar. No se cambió ningún pendiente.' });
    expect(await foto(tx, mundo.libro)).toEqual(antes);
  };
  await enTransaccionDePrueba(rechaza);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.cuenta_para_propuestas(public.libros,uuid)', 'not finperz_privado.es_cuenta_stock(p_cuenta)', 'true');
    await expect(rechaza(tx)).rejects.toThrow('una regla hacia stock no se aplica');
  });
}, 60_000);

test('#464 · Un solo criterio: la vista previa alcanza lo mismo que clasifica la importación siguiente', async () => {
  const filas = ['HIELO molido', 'Verduras', 'dehielo', 'Hiel o'].map((comentario) => con(comentario));
  await enTransaccionDePrueba(async (tx) => {
    const mundo = await prepararFicha(tx);
    const viejas = await mundo.ids(filas);
    const { vista, pedido } = await ensenarFicha(tx, mundo, 'hielo', false);
    // Sin confirmar, la propuesta que enseñó no cuenta como corregida que quedó afuera.
    expect(vista).toMatchObject({ cantidad: 14, omitidas_corregidas: 2 });
    const nuevas = await mundo.ids(filas);
    const conRegla = async (ids: string[]) => Promise.all(ids.map(async (id) =>
      (await tx`select 1 from public.propuestas where id = ${id} and regla_id = ${pedido.regla_id}`).length === 1));
    expect(viejas.map((id) => vista.muestra.some((m) => m.id === id))).toEqual([true, false, true, false]);
    expect(await conRegla(nuevas)).toEqual([true, false, true, false]);
    const sin = await ensenarFicha(tx, { ...mundo, ensenada: viejas[1] }, 'verduras');
    expect(sin.vista.cantidad).toBe(2);
    await comando(tx, 'aplicar_regla_pendientes', sin.pedido);
    const vacia = await verVista(tx, sin.pedido.regla_id);
    expect(vacia, 'sin coincidencias no hay nada para aplicar').toMatchObject({ cantidad: 0, muestra: [] });
    expect((await comando(tx, 'aplicar_regla_pendientes', { ...sin.pedido, huella_pendientes: vacia.huella_pendientes })).respuesta.aplicadas).toBe(0);
    await tx`reset role`;
    for (const firma of ['finperz_privado.importar_csv(uuid,jsonb)', 'public.analizar_planilla(uuid,jsonb,integer[])',
      'finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)', alcance]) {
      const [{ texto }] = await tx`select prosrc as texto from pg_proc where oid = ${firma}::regprocedure`;
      expect(texto.split('public.coincide_regla(r.campo, r.sentido, r.patron,'), firma).toHaveLength(2);
      expect(texto, firma).not.toMatch(/position\(r\.patron|r\.patron =/);
    }
  });
}, 60_000);
