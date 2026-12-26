// #450 · Una condición fiscal guardada que no es de las tres conocidas frena el stock inicial y la apertura del libro.
// Datos inventados (Café Ejemplo, 2026). Fechas fijas para no depender del día en que corre la prueba.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src/index';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Negocio = { sesion: Sesion; actor: UsuarioAutenticado; sujeto: string; libro: string; contribuyente: string };
type Situacion = 'monotributo' | 'responsable_inscripto' | 'exento' | 'no_inscripto' | 'despues';

const FECHA = '2026-01-15';
const FRENO = {
  code: 'FZ409', constraint_name: 'condicion_fiscal_no_reconocida',
  message: 'La condición fiscal guardada de este negocio tiene un error. Hasta corregirlo no se puede cargar el stock ni abrir el libro, y no se guardó nada. Pedile a quien te da soporte que la corrija y volvé a intentar.',
};
const DETALLE = { modo: 'detalle', items: [{ insumo: 'Café inventado', unidad: 'u', cantidad: '10', costo_unitario_centavos: '121000' }] };
const TOTAL = { modo: 'total', total_centavos: '1210000' };
const DESPUES = { modo: 'despues' };
const APERTURA = { fecha_arranque: FECHA, saldos: [{ fila: 'caja', centavos: '100000' }], tarjetas: [], otras: [] };
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const PREDICADO = 'finperz_privado.contribuyente_tiene_condicion_no_reconocida(uuid)';
const GUARDA = 'finperz_privado.exigir_condicion_fiscal_reconocida(uuid)';
const CRITERIO = 'finperz_privado.criterio_de_valuacion(uuid,date)';
const STOCK = 'finperz_privado.guardar_stock_inicial(uuid,jsonb,text)';
const ABRIR = 'finperz_privado.abrir_libro(uuid,jsonb,text)';

const operar = (p: Pick<Negocio, 'actor'>, op: Operacion, datos: object) =>
  ejecutarComando(p.actor, op, randomUUID(), datos) as Promise<Record<string, unknown>>;

/** Un negocio listo para cargar el stock y abrir; con `mapa: false` quedan pendientes el mapa y el stock. */
async function negocio(situacion: Situacion, { tipo = 'gastronomia', mapa = true } = {}): Promise<Negocio> {
  const sesion = await entrar(`fiscal-450-${randomUUID()}@example.com`, true);
  const p = { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const sinFila = situacion === 'no_inscripto' || situacion === 'despues';
  const r = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: tipo, forma: 'persona_humana',
    datos_fiscales: sinFila ? situacion : 'ahora',
    ...(sinFila ? {} : { fiscal: {
      cuit: '20123456786', razon_social: 'Titular Ejemplo', condicion_iva: situacion, regimen_iibb: 'simplificado_cordoba', desde: '2025-01-01',
      ...(situacion === 'monotributo' ? { categoria: 'D', actividad: 'venta_de_bienes' } : {}),
    } }),
  });
  const n = { ...p, sujeto: r.sujeto_id as string, libro: r.libro_id as string, contribuyente: r.contribuyente_id as string };
  await operar(p, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: FECHA });
  await operar(p, 'guardar_estructura', { sujeto_id: n.sujeto, estructura: ESTRUCTURA });
  if (mapa) await operar(p, 'guardar_mapa_cobro', { libro_id: n.libro });
  return n;
}
async function enSql(tx: Bd, n: Negocio, operacion: string, datos: object) {
  await comoUsuarioSQL(tx, n.sesion.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`select respuesta from public.ejecutar_comando(
    ${randomUUID()}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const cargar = (tx: Bd, n: Negocio, stock: object) => enSql(tx, n, 'guardar_stock_inicial', stock);
const abrir = (tx: Bd, n: Negocio, extra: object = {}) => enSql(tx, n, 'abrir_libro', { ...APERTURA, ...extra });

/** Deja una fila como las anteriores a #420. El control de alta se apaga solo acá y vuelve antes de correr el comando. */
async function filaHeredada(tx: Bd, escribir: () => Promise<unknown>) {
  await tx`alter table public.condiciones_fiscales disable trigger condiciones_fiscales_valida`;
  await escribir();
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  await tx`alter table public.condiciones_fiscales enable trigger condiciones_fiscales_valida`;
  const [{ activo }] = await tx<{ activo: string }[]>`select tgenabled as activo from pg_trigger
    where tgrelid = 'public.condiciones_fiscales'::regclass and tgname = 'condiciones_fiscales_valida'`;
  expect(activo).toBe('O');
}
const vigente = (tx: Bd, n: Negocio) => filaHeredada(tx, () => tx`update public.condiciones_fiscales
  set condicion = 'Responsable Inscripto', categoria = null, actividad = null where contribuyente_id = ${n.contribuyente}`);
const cerrada = (tx: Bd, n: Negocio) => filaHeredada(tx, () => tx`insert into public.condiciones_fiscales
  (contribuyente_id, condicion, desde, hasta) values (${n.contribuyente}, 'Responsable Inscripto', '2020-01-01', '2021-01-01')`);
const FILAS = [['vigente', vigente], ['vieja ya cerrada', cerrada]] as const;

/** Todo lo que cargar el stock o abrir podría escribir. */
async function foto(tx: Bd, n: Negocio) {
  const [{ todo }] = await tx<{ todo: Record<string, unknown> }[]>`select jsonb_build_object(
    'libro', (select to_jsonb(l) from public.libros l where l.id = ${n.libro}),
    'stock', (select to_jsonb(s) from public.stock_inicial s where s.libro_id = ${n.libro}),
    'mapa', (select to_jsonb(m) from public.mapas_cobro m where m.libro_id = ${n.libro}),
    'apertura', (select to_jsonb(a) from public.aperturas a where a.libro_id = ${n.libro}),
    'asientos', (select jsonb_agg(to_jsonb(a) order by a.numero) from public.asientos a where a.libro_id = ${n.libro}),
    'renglones', (select jsonb_agg(to_jsonb(r) order by a.numero, r.orden) from public.renglones r
      join public.asientos a on a.id = r.asiento_id where a.libro_id = ${n.libro}),
    'cuentas', (select jsonb_agg(to_jsonb(c) order by c.codigo) from public.cuentas c where c.libro_id = ${n.libro}),
    'fiscal', (select jsonb_agg(to_jsonb(f) order by f.desde) from public.condiciones_fiscales f where f.contribuyente_id = ${n.contribuyente}),
    'auditoria', (select count(*) from public.auditoria a where a.sujeto_id = ${n.sujeto})) as todo`;
  return todo;
}
async function rechaza(tx: Bd, n: Negocio, hacer: (sp: Bd) => Promise<unknown>, que: string, error: object = FRENO) {
  const antes = await foto(tx, n);
  await expect(tx.savepoint((sp) => hacer(sp)), que).rejects.toMatchObject(error);
  expect(await foto(tx, n), `${que}: no queda nada escrito`).toEqual(antes);
}
async function cambiarFuncion(tx: Bd, firma: string, de: string, a: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(de), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(de, () => a));
}
/** La comprobación pasa con la protección y falla sin ella (control negativo). */
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow(falla);
  });
}

beforeAll(prepararMotor);
afterAll(liberarMotor);

test('fila no reconocida, vigente o vieja ya cerrada · detalle, total y apertura rechazan sin escribir nada', async () => {
  const n = await negocio('monotributo');
  for (const [cual, dejar] of FILAS) {
    await enTransaccionDePrueba(async (tx) => {
      await dejar(tx, n);
      await rechaza(tx, n, (sp) => cargar(sp, n, DETALLE), `${cual} · detalle`);
      await rechaza(tx, n, (sp) => cargar(sp, n, TOTAL), `${cual} · total`);
      await rechaza(tx, n, (sp) => abrir(sp, n), `${cual} · abrir sin stock`);
      await rechaza(tx, n, (sp) => cargar(sp, n, { modo: 'inventado' }), `${cual} · modo inválido`,
        { code: 'FZ400', message: 'modo: elegí detalle, total o despues.' });

      expect(await cargar(tx, n, DESPUES), `${cual} · «Lo cargo después» se permite`).toMatchObject({
        modo: 'despues', total_centavos: '0', criterio_valuacion: null, asiento_complementario_id: null,
      });
      expect(await foto(tx, n)).toMatchObject({ asientos: null, stock: { modo: 'despues', total_centavos: 0, criterio_valuacion: null } });
      await rechaza(tx, n, (sp) => abrir(sp, n), `${cual} · abrir con «Lo cargo después»`);
    });
    // Con el stock ya cargado antes de que apareciera el error.
    await enTransaccionDePrueba(async (tx) => {
      await cargar(tx, n, TOTAL);
      await dejar(tx, n);
      await rechaza(tx, n, (sp) => abrir(sp, n), `${cual} · abrir con stock`);
    });
  }
});

test('abrir con pendientes por inicializar y un negocio de servicios · también frenan, sin crear mapa ni stock', async () => {
  const pendiente = await negocio('monotributo', { mapa: false });
  const servicios = await negocio('monotributo', { tipo: 'servicios' });
  for (const [cual, dejar] of FILAS) {
    await enTransaccionDePrueba(async (tx) => {
      await dejar(tx, pendiente);
      await rechaza(tx, pendiente, (sp) => abrir(sp, pendiente, { inicializar_pendientes: true }), `${cual} · pendientes`);
      expect(await foto(tx, pendiente)).toMatchObject({ mapa: null, stock: null });
    });
    await enTransaccionDePrueba(async (tx) => {
      await dejar(tx, servicios);
      await rechaza(tx, servicios, (sp) => abrir(sp, servicios), `${cual} · servicios`);
    });
  }
  // Sin el error, los mismos dos negocios abren.
  await enTransaccionDePrueba(async (tx) => {
    await abrir(tx, pendiente, { inicializar_pendientes: true });
    await abrir(tx, servicios);
  });
});

test('libro ya abierto · cargar el stock pendiente rechaza, no crea el complemento y la apertura queda igual', async () => {
  const n = await negocio('monotributo');
  await operar(n, 'guardar_stock_inicial', { libro_id: n.libro, ...DESPUES });
  await operar(n, 'abrir_libro', { libro_id: n.libro, ...APERTURA });
  for (const [cual, dejar] of FILAS) {
    await enTransaccionDePrueba(async (tx) => {
      const antes = await foto(tx, n);
      await dejar(tx, n);
      await rechaza(tx, n, (sp) => cargar(sp, n, DETALLE), `${cual} · detalle después de abrir`);
      await rechaza(tx, n, (sp) => cargar(sp, n, TOTAL), `${cual} · total después de abrir`);
      expect(await cargar(tx, n, DESPUES)).toMatchObject({ total_centavos: '0', criterio_valuacion: null, asiento_complementario_id: null });
      await rechaza(tx, n, (sp) => abrir(sp, n), `${cual} · abrir otra vez`, { code: 'FZ409', message: 'El libro ya está abierto.' });
      const { apertura, asientos, renglones } = await foto(tx, n);
      expect({ apertura, asientos, renglones }).toEqual({ apertura: antes.apertura, asientos: antes.asientos, renglones: antes.renglones });
      expect(asientos).toHaveLength(1);
    });
  }
  // Sin el error, el mismo libro crea el complemento.
  await enTransaccionDePrueba(async (tx) => {
    await cargar(tx, n, TOTAL);
    expect((await foto(tx, n)).asientos).toHaveLength(2);
  });
});

test('adelantar el inicio de un libro ya abierto · una fila vieja fuera de los días que se suman frena solo si hay stock para valuar', async () => {
  const n = await negocio('monotributo');
  await operar(n, 'guardar_stock_inicial', { libro_id: n.libro, ...DESPUES });
  await operar(n, 'abrir_libro', { libro_id: n.libro, ...APERTURA });
  const adelantar = (tx: Bd, stock: object) => enSql(tx, n, 'adelantar_fecha_arranque', { ...APERTURA, fecha_arranque: '2026-01-10', stock });
  await enTransaccionDePrueba((tx) => adelantar(tx, TOTAL));
  await enTransaccionDePrueba(async (tx) => {
    await cerrada(tx, n);
    await rechaza(tx, n, (sp) => adelantar(sp, TOTAL), 'adelantar con stock');
    await adelantar(tx, DESPUES);
    expect(await foto(tx, n)).toMatchObject({ libro: { fecha_arranque: '2026-01-10' }, stock: { modo: 'despues', criterio_valuacion: null } });
  });
});

test('no frenan · «no inscripto», «no cargada», las tres válidas y una categoría mal cargada conservan su valuación', async () => {
  for (const [situacion, criterio] of [
    ['no_inscripto', 'ultimo_costo_con_iva'], ['despues', 'ultimo_costo_con_iva'], ['monotributo', 'ultimo_costo_con_iva'],
    ['responsable_inscripto', 'ultimo_costo_sin_iva'], ['exento', 'ultimo_costo_sin_iva'],
  ] as const) {
    const n = await negocio(situacion);
    await enTransaccionDePrueba(async (tx) => {
      expect(await cargar(tx, n, DESPUES), situacion).toMatchObject({ total_centavos: '0', criterio_valuacion: criterio });
      expect(await cargar(tx, n, DETALLE), situacion).toMatchObject({ total_centavos: '1210000', criterio_valuacion: criterio });
      expect(await cargar(tx, n, TOTAL), situacion).toMatchObject({ total_centavos: '1210000', criterio_valuacion: criterio });
      await abrir(tx, n);
      expect((await foto(tx, n)).asientos, situacion).toHaveLength(1);
    });
    if (situacion === 'monotributo') await enTransaccionDePrueba(async (tx) => {
      await filaHeredada(tx, () => tx`update public.condiciones_fiscales set categoria = 'Z inventada' where contribuyente_id = ${n.contribuyente}`);
      expect(await cargar(tx, n, TOTAL), 'categoría mal cargada').toMatchObject({ criterio_valuacion: criterio });
      await abrir(tx, n);
    });
  }
});

test('stock guardado antes con el error · al corregir la fila hay que volver a guardarlo y recién ahí abre', async () => {
  const n = await negocio('monotributo');
  await enTransaccionDePrueba(async (tx) => {
    await cargar(tx, n, TOTAL);
    await vigente(tx, n);
    // Así quedaba valuado antes de esta ficha.
    await tx`update public.stock_inicial set criterio_valuacion = 'ultimo_costo_sin_iva' where libro_id = ${n.libro}`;
    await tx`set constraints all immediate`;
    await tx`set constraints all deferred`;
    await rechaza(tx, n, (sp) => abrir(sp, n), 'con el error');
    await tx`update public.condiciones_fiscales set condicion = 'monotributo', categoria = 'D', actividad = 'venta_de_bienes'
      where contribuyente_id = ${n.contribuyente}`;
    await rechaza(tx, n, (sp) => abrir(sp, n), 'corregida, con el stock viejo', {
      code: 'FZ409', message: 'No se puede abrir el libro: el stock se valuó sin IVA y a la fecha de arranque (15/01/2026) eras monotributista. Fijá la fecha de arranque y volvé a guardar Tu stock.',
    });
    expect(await cargar(tx, n, TOTAL)).toMatchObject({ criterio_valuacion: 'ultimo_costo_con_iva' });
    await abrir(tx, n);
  });
});

test('permisos · ningún rol ejecuta las piezas internas y no quedan versiones repetidas', async () => {
  const filas = await conPostgres((bd) => bd<{ firma: string; roles: string[] | null; versiones: number }[]>`
    select f.firma, (select array_agg(r.rol) from unnest(array['public', 'anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp']) r(rol)
        where has_function_privilege(r.rol, f.firma::regprocedure, 'execute')) as roles,
      (select count(*)::int from pg_proc p where p.pronamespace = 'finperz_privado'::regnamespace
        and p.proname = (select q.proname from pg_proc q where q.oid = f.firma::regprocedure)) as versiones
    from unnest(${[PREDICADO, GUARDA, CRITERIO, STOCK, ABRIR]}::text[]) f(firma)`);
  expect(filas).toHaveLength(5);
  for (const { firma, roles, versiones } of filas) expect({ firma, roles, versiones }).toEqual({ firma, roles: null, versiones: 1 });
});

test('controles negativos · sin cada freno, la comprobación que le corresponde falla', async () => {
  const n = await negocio('monotributo');
  const frenaStock = async (tx: Bd) => {
    await vigente(tx, n);
    await rechaza(tx, n, (sp) => cargar(sp, n, TOTAL), 'total');
  };
  const frenaApertura = async (tx: Bd) => {
    await cargar(tx, n, DESPUES);
    await vigente(tx, n);
    await rechaza(tx, n, (sp) => abrir(sp, n), 'abrir');
  };
  const frenaCerrada = async (tx: Bd) => {
    await cerrada(tx, n);
    await rechaza(tx, n, (sp) => cargar(sp, n, TOTAL), 'total con fila cerrada');
  };
  const criterioVacio = async (tx: Bd) => {
    await vigente(tx, n);
    expect((await cargar(tx, n, DESPUES)).criterio_valuacion, 'criterio vacío').toBeNull();
  };
  const sinPredicado = (tx: Bd) => cambiarFuncion(tx, PREDICADO, 'p_contribuyente is not null and exists', 'false and exists');

  // Sin la llamada en el stock, el criterio vacío todavía frena, pero con otro mensaje; sin el predicado, el criterio también es vacío.
  await falsoSinProteccion(frenaStock, (tx) => cambiarFuncion(tx, STOCK,
    'perform finperz_privado.exigir_condicion_fiscal_reconocida(v_libro.sujeto_id);', 'null;'), /to match object/);
  await falsoSinProteccion(frenaStock, sinPredicado, /to match object/);
  await falsoSinProteccion(frenaApertura, (tx) => cambiarFuncion(tx, ABRIR,
    'perform finperz_privado.exigir_condicion_fiscal_reconocida(v_sujeto.id);', ''), /instead of rejecting/);
  await falsoSinProteccion(frenaApertura, sinPredicado, /instead of rejecting/);
  await falsoSinProteccion(frenaCerrada, (tx) => cambiarFuncion(tx, PREDICADO,
    'where f.contribuyente_id = p_contribuyente', 'where f.contribuyente_id = p_contribuyente and f.hasta is null'), /instead of rejecting/);
  // La regla anterior: cualquier texto que no fuera «monotributo» se valuaba sin IVA.
  await falsoSinProteccion(criterioVacio, async (tx) => {
    await cambiarFuncion(tx, CRITERIO, 'when finperz_privado.contribuyente_tiene_condicion_no_reconocida(c.id) then null', '');
    await cambiarFuncion(tx, CRITERIO, "f.condicion in ('responsable_inscripto', 'exento')", 'f.condicion is not null');
  }, /criterio vacío/);
});
