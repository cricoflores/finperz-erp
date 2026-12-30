// #480 (458-B1b) · Empezar de cero «Solo los movimientos»: la empresa se archiva y nace otra con la misma configuración. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { reiniciarEmpresa, UsuarioAutenticado, type PreviaReinicio } from '../../packages/motor/src/index';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Fila = Record<string, unknown>;
type Empresa = { sujeto: string; libro: string };

// Todas las tablas de la app, según qué hace con ellas «Solo los movimientos». Una tabla nueva sin clasificar pone la prueba en rojo.
const COMPARTIDAS = `public.usuarios public.monedas public.tipos_cuenta public.contribuyentes public.condiciones_fiscales public.socios
  finperz_privado.configuracion_instalacion finperz_privado.plan_base finperz_privado.tipos_gasto`.split(/\s+/);
const CLONADAS = `sujetos membresias libros beneficiarios_retiros cuentas pares_stock terceros cuentas_uso_mixto estructuras_negocio sucursales turnos
  mapeo_cajas_fudo medios_pago billeteras_mp mapas_cobro mapas_cobro_nodos cuentas_qr_ambiguas productos costos_producto productos_equivalencias
  reglas tableros_inicio menu_empresa`.split(/\s+/);
const ACTUALIZADAS = ['public.cuestionarios'];
const NO_COPIADAS = [...`asientos renglones renglones_dimensiones renglones_personas aperturas aperturas_tarjeta stock_inicial periodos conteos_stock arqueos_caja
  cotizaciones desvios_aceptados correcciones_propina tandas_propinas_mp respuestas_propina_fudo importaciones propuestas movimientos_mp ventas_pasarela
  costos_fudo_pendientes auditoria invitaciones agentes permisos_agente resumenes_agente operaciones_vinculadas propuestas_personales
  presupuestos_personales`.split(/\s+/).map((t) => `public.${t}`), ...`credenciales_mcp altas_autorizadas aperturas_espejo aperturas_reemplazadas cambios_arranque
  claves_idempotencia correcciones_en_curso correos_salientes intentos_mcp_fallidos mapas_cobro_qr_previo mcp_en_curso reinicios_empresa resumenes_deshechos
  sal_origen_mcp uso_mcp`.split(/\s+/).map((t) => `finperz_privado.${t}`)];

const $ = (pesos: number) => String(pesos * 100);
const HOY = hoyEnArgentina(), CAJA = '1.1.01.01', CAJA_ADMIN = '1.1.01.07', VENTAS = '4.1.01';
const CLONAR = 'finperz_privado.clonar_configuracion(uuid,uuid,uuid,uuid)', COMANDO = 'finperz_privado.reiniciar_empresa(jsonb)';
const REVISAR = 'finperz_privado.revisar_reinicio_empresa(uuid)', PERSONA = 'finperz_privado.exigir_persona_reinicio(uuid)', REGLA = 'finperz_privado.verificar_regla()';
const APP = () => ({ actor_tipo: 'persona', canal: 'app', segundo_factor_en: Math.floor(Date.now() / 1000) });

async function pedir(tx: Bd, p: Sesion, operacion: string, datos: object, clave: string = randomUUID(), contexto: object = APP()) {
  await comoUsuarioSQL(tx, p.id, contexto);
  const [{ respuesta }] = await tx<{ respuesta: Record<string, string> }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
async function consultar<T>(tx: Bd, p: Sesion, consulta: (tx: Bd) => Promise<T>) {
  await comoUsuarioSQL(tx, p.id, APP());
  const filas = await consulta(tx);
  await tx`reset role`;
  return filas;
}
const cuentaDe = async (tx: Bd, libro: string, clave: string) => (await tx<{ id: string }[]>`
  select id from public.cuentas where libro_id = ${libro} and (codigo = ${clave} or rol = ${clave} or nombre = ${clave})`)[0]?.id;

/** «Café Modelo», de Ana, con algo cargado en cada tabla de configuración y movimientos que no tienen que pasar. */
async function mundo() {
  const persona = (nombre: string) => entrar(`${nombre}-480-${randomUUID()}@example.com`, true);
  const [ana, bruno, carla] = [await persona('ana'), await persona('bruno'), await persona('carla')];
  return conPostgres((bd) => bd.begin(async (t) => {
    const tx = t as Bd;
    const hacer = (operacion: string, datos: object) => pedir(tx, ana, operacion, datos);
    const { negocio, personal } = await hacer('confirmar_introduccion', { nombre: 'Ana Ejemplo', personal: { activa: true, bloques: ['efectivo'] }, solo_personal: false,
      empresa: { nombre: 'Café Modelo', forma: 'persona_humana', tipo_negocio: 'gastronomia', fiscal: 'monotributo',
        cobros: { punto_venta: 'fudo', medios: ['efectivo'], delivery: [] }, mp_destino: null, bancos: [], propinas: null } }) as unknown as Record<string, { sujeto_id: string; libro_id: string }>;
    const { sujeto_id: sujeto, libro_id: libro } = negocio;
    await tx`insert into public.usuarios (id) values (${bruno.id}), (${carla.id}) on conflict do nothing`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad) values
      (${sujeto}, ${bruno.id}, 'profesional', array['ver', 'confirmar_propuestas'], 'contador'), (${sujeto}, ${carla.id}, 'lectura', array['ver'], null)`;
    await hacer('guardar_mapa_cobro', { libro_id: libro, destinos: {} });
    await hacer('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
    await hacer('abrir_libro', { libro_id: libro, fecha_arranque: HOY, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(100_000) }] });

    const id = (clave: string, l = libro) => cuentaDe(tx, l, clave);
    const cuenta = async (codigo: string, nombre: string, extra: object = {}) => {
      const padre = codigo.slice(0, codigo.lastIndexOf('.'));
      const [p] = await tx<{ id: string; tipo: string; naturaleza: string }[]>`select id, tipo, naturaleza from public.cuentas where libro_id = ${libro} and codigo = ${padre}`;
      return (await tx<{ id: string }[]>`insert into public.cuentas ${tx({ libro_id: libro, padre_id: p.id, codigo, nombre, tipo: p.tipo, naturaleza: p.naturaleza, moneda: 'ARS', ...extra })} returning id`)[0].id;
    };
    // Plan: propias, renombradas, con subcuentas, en dólares y desactivadas.
    const envases = await id('Descartables y envases');
    await tx`update public.cuentas set nombre = 'Vasos y envases' where id = ${envases}`;
    const compra = await cuenta('5.1.50', 'Compra de café', {});
    const stock = await cuenta('1.1.06.50', 'Stock - Café');
    await tx`update public.cuentas set tipo_gasto = 'mercaderia' where id = ${compra}`;
    await tx`insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id) values (${libro}, ${compra}, ${stock})`;
    await tx`update public.pares_stock set creado_en = '2026-02-03 10:00Z', mes_inicio = '2026-02-01' where libro_id = ${libro}`;
    // Como la crea una persona: su renglón del resultado es el del tipo de gasto y no el del rubro donde cuelga.
    await hacer('crear_cuenta_compra', { libro_id: libro, nombre: 'Publicidad en redes', tipo_gasto: 'comercial' });
    await cuenta('5.1.51', 'Hielo inventado');
    await cuenta('5.1.52', 'Hielo viejo', { activa: false });
    await cuenta('1.1.01.02.50', 'Dólares en la caja fuerte', { moneda: 'USD' });
    const molino = await cuenta('2.1.01.01.50', 'Molino Sur', { tipo_cuenta: 'proveedores' });
    await cuenta('2.1.01.01.51', 'Proveedor viejo', { tipo_cuenta: 'proveedores', activa: false });
    const hotel = await cuenta('1.1.03.01.50', 'Hotel Norte', { tipo_cuenta: 'cc_clientes' });
    await tx`update public.terceros set cuit = '30500010912', contacto = 'pedidos@example.com', cuenta_compra_habitual_id = ${compra}, creada_en = '2026-01-05' where cuenta_id = ${molino}`;
    await tx`update public.terceros set contacto = 'Recepción inventada' where cuenta_id = ${hotel}`;
    const banco = await cuenta('1.1.01.03.60', 'Banco Inventado', { tipo_cuenta: 'bancos' });
    const pasarela = await cuenta('1.1.01.06.60', 'QR a acreditar', { tipo_cuenta: 'pasarela_cobro' });
    const billetera = await cuenta('1.1.01.03.61', 'Billetera inventada', { tipo_cuenta: 'billetera_mp' });
    const bancoViejo = await cuenta('1.1.01.03.62', 'Banco cerrado', { tipo_cuenta: 'bancos' });

    await tx`insert into public.beneficiarios_retiros (sujeto_id, orden, nombre) values (${sujeto}, 1, 'Dani Ejemplo')`;
    const [{ id: dani }] = await tx<{ id: string }[]>`select id from public.beneficiarios_retiros where sujeto_id = ${sujeto} and orden = 1`;
    await cuenta('1.1.05.50', 'Préstamo a Dani Ejemplo', { beneficiario_retiro_id: dani });
    await tx`insert into public.cuentas_uso_mixto (sujeto_id, orden, tipo, nombre, cuenta_id) values (${sujeto}, 1, 'banco', 'Banco Inventado', ${banco}), (${sujeto}, 2, 'tarjeta', 'Tarjeta inventada', null)`;
    const [{ id: salon }] = await tx<{ id: string }[]>`insert into public.sucursales (libro_id, nombre, orden, activa, creada_en) values (${libro}, 'Centro inventado', 7, true, '2026-01-02') returning id`;
    const [{ id: manana }] = await tx<{ id: string }[]>`insert into public.turnos (libro_id, nombre, hora_desde, hora_hasta, orden, creado_en) values (${libro}, 'Mañana inventada', 8, 14, 7, '2026-01-02') returning id`;
    await tx`insert into public.sucursales (libro_id, nombre, orden, activa) values (${libro}, 'Local cerrado', 8, false)`;
    await tx`insert into public.turnos (libro_id, nombre, orden, activa) values (${libro}, 'Noche vieja', 8, false)`;
    await tx`insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id) values (${libro}, 'Salón 1', ${salon}, ${manana})`;
    await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal, actualizado_por) values
      (${libro}, 'Transferencia inventada', 'cuenta', ${banco}, 'salon', ${ana.id}), (${libro}, 'Banco cerrado', 'cuenta', ${bancoViejo}, 'salon', ${ana.id}),
      (${libro}, 'Fiado', 'cuenta_corriente_clientes', null, 'salon', ${bruno.id}), (${libro}, 'Sin elegir', null, null, null, null)`;
    await tx`update public.cuentas set activa = false where id = ${bancoViejo}`;
    await tx`insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, alias_propios, actualizada_en, actualizada_por)
      values (${libro}, 'Mercado Pago inventado', ${pasarela}, ${billetera}, array['cafe.modelo.mp'], '2026-03-04', ${ana.id})`;
    await tx`insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id, codigo_sin_resolver) values
      (${libro}, 'inventado', 1, 'Banco', ${banco}, null), (${libro}, 'inventado', 2, 'Sin resolver', null, '9.9.99')`;
    await tx`insert into public.cuentas_qr_ambiguas (libro_id, cuenta_id, codigo_anterior, registrada_en) values (${libro}, ${pasarela}, '1.1.01.09', '2026-01-09')`;
    const productos = await tx<{ id: string }[]>`insert into public.productos (libro_id, codigo_fudo, nombre, categoria, subcategoria, unidad, activo, sugiere_combo_fudo, costo_de_componentes)
      values (${libro}, '101', 'Medialuna', 'Panadería', 'Dulce', 'unidad', true, true, false), (${libro}, null, 'Budín viejo', null, null, 'unidad', false, false, true) returning id`;
    await tx`insert into public.costos_producto (libro_id, producto_id, vigente_desde, costo_centavos) values (${libro}, ${productos[0].id}, '2026-01-01', 30000), (${libro}, ${productos[0].id}, '2026-05-01', 40000)`;
    await tx`insert into public.productos_equivalencias (libro_id, nombre, producto_id, producto_propuesto_id) values
      (${libro}, 'Medialuna x1', ${productos[0].id}, null), (${libro}, 'Budin', null, ${productos[1].id})`;
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por, aprobada_en, activa, campo, sentido) values
      (${libro}, 'hielo', ${await id('Hielo inventado')}, ${bruno.id}, '2026-04-05 09:00Z', true, 'concepto', null),
      (${libro}, 'molino', ${compra}, ${ana.id}, '2026-04-06 09:00Z', true, 'proveedor', 'salida'),
      (${libro}, 'regla vieja', ${compra}, ${bruno.id}, '2026-04-07 09:00Z', false, 'concepto', null),
      (${libro}, 'directo a stock', ${stock}, ${ana.id}, '2026-04-08 09:00Z', true, 'concepto', null)`;
    await tx`update public.libros set sin_inscripcion_previa = true, propinas_estado = 'activadas', propinas_detalle = '{"medios":["tarjeta"],"efectivo":true,"en_caja":false}', propinas_origen = 'dueno', propinas_por = ${ana.id},
      propinas_en = '2026-02-02', mp_destino = 'billetera', tolerancia_desvio_mp_centavos = 500, llave_ia = 'reglas_aprobadas' where id = ${libro}`;
    await tx`set local session_replication_role = origin`;
    await tx`insert into public.tableros_inicio (usuario_id, libro_id, bloques) values (${ana.id}, ${libro}, '[{"id":"caja","visible":true}]'::jsonb), (${carla.id}, ${libro}, '[]'::jsonb)`;
    await tx`insert into public.menu_empresa (libro_id, items_ocultos, actualizado_por) values (${libro}, (finperz_privado.catalogo_menu_ocultable())[1:2], ${ana.id})`;

    // Movimientos: una venta y un retiro de $ 10.000 a «Mis finanzas».
    await hacer('registrar_asiento', { libro_id: libro, fecha: HOY, tipo: 'manual', motivo: 'Venta inventada',
      renglones: [{ cuenta_id: await id(CAJA), debe: $(5_000) }, { cuenta_id: await id(VENTAS), haber: $(5_000) }] });
    await hacer('registrar_operacion_vinculada', { tipo: 'retiro', negocio_libro_id: libro, cuenta_negocio_id: await id(CAJA), fecha: HOY, monto_centavos: $(10_000),
      cuenta_personal_id: await id('efectivo_personal', personal.libro_id), monto_ganancia_centavos: '0', monto_devolucion_centavos: $(10_000) });
    await tx`select finperz_privado.registrar_condicion_inicial(contribuyente_id, 'monotributo', 'D', null, ${HOY}) from public.sujetos where id = ${sujeto}`;
    // Accesos que no pasan.
    const credencial = randomUUID(), agente = randomUUID(), correo = `invitada-480-${randomUUID()}@example.com`;
    await hacer('invitar_contador', { sujeto_id: sujeto, correo });
    await tx`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por) values (${agente}, ${sujeto}, ${ana.id}, 'Asistente inventado', ${ana.id})`;
    await tx`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${credencial}, ${sujeto}, ${ana.id}, 'Asistente inventado', ${randomUUID().replaceAll('-', '').repeat(2)}, now() + interval '30 days', ${agente})`;
    return { ana, bruno, carla, sujeto, libro, personal: personal.libro_id, credencial, agente };
  }));
}
let m: Awaited<ReturnType<typeof mundo>>;
let actorAna: UsuarioAutenticado;

const PEDIDO = (datos: object = {}) => ({ sujeto_id: m.sujeto, nombre: 'Café Modelo', modo: 'movimientos', ...datos });
const reiniciar = async (tx: Bd, datos: object = {}, p: Sesion = m.ana, contexto?: object, clave?: string) => {
  const r = await pedir(tx, p, 'reiniciar_empresa', PEDIDO(datos), clave, contexto);
  return { ...r, sujeto: r.sujeto_nuevo_id, libro: r.libro_nuevo_id };
};
const conPrendido = (probar: (tx: Bd) => Promise<unknown>) => enTransaccionDePrueba(async (tx) => {
  await tx`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = true`;
  await probar(tx);
});
async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), `${firma}: ${de}`).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
/** La comprobación pasa con la protección y falla sin ella, por el motivo esperado (control negativo). */
async function falsoSin(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await conPrendido(comprobar);
  await conPrendido(async (tx) => { await quitar(tx); await expect(comprobar(tx)).rejects.toThrow(falla); });
}
type Previa = Pick<PreviaReinicio, 'se_conserva' | 'por_completar' | 'aviso_mis_finanzas' | 'mis_finanzas'>;
const previaDe = async (tx: Bd, p: Sesion = m.ana, sujeto = m.sujeto) => (await consultar(tx, p, (t) => t<{ previa: Previa }[]>`select public.previsualizar_reinicio_empresa(${sujeto}) as previa`))[0].previa;
const escrituras = async (tx: Bd) => (await tx<{ n: string }[]>`select coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::text as n
  from pg_stat_xact_user_tables where schemaname in ('public', 'finperz_privado') and relname <> 'claves_idempotencia'`)[0].n;
async function rechaza(tx: Bd, hacer: (sp: Bd) => Promise<unknown>, error: object) {
  const antes = await escrituras(tx);
  await expect(tx.savepoint((sp) => hacer(sp as Bd))).rejects.toMatchObject(error);
  expect(await escrituras(tx)).toBe(antes);
}

/** Las filas de una tabla que son de una empresa, en texto comparable. */
const filasDe = async (tx: Bd, tabla: string, sujeto: string, libro: string) => {
  const columnas = (await tx<{ c: string }[]>`select column_name as c from information_schema.columns where table_schema = 'public' and table_name = ${tabla}`).map((x) => x.c);
  const [columna, valor] = tabla === 'sujetos' ? ['id', sujeto] : columnas.includes('sujeto_id') ? ['sujeto_id', sujeto] : ['libro_id', libro];
  return (await tx<{ f: Fila }[]>`select to_jsonb(t) as f from ${tx(`public.${tabla}`)} t where ${tx(columna)} = ${valor}`).map((x) => x.f);
};
// Lo único que no se copia igual: los ids propios que no usa nadie y las fechas del alta.
const PROPIAS: Record<string, string[]> = {
  pares_stock: ['mes_inicio'], // Cuenta desde el primer mes del libro nuevo (#508).
  sujetos: ['archivado_en', 'reemplazado_por'], libros: ['fecha_arranque', 'revision_periodos'], terceros: ['id'], mapeo_cajas_fudo: ['id', 'actualizado_en'],
  medios_pago: ['id', 'creado_en', 'actualizado_en'], billeteras_mp: ['id'], reglas: ['id'], cuentas_uso_mixto: ['id'], estructuras_negocio: ['actualizado_en'],
};
// Las que la copia no nombra porque las pone la base: tienen que quedar iguales. Una columna nueva sin clasificar pone la prueba en rojo.
const LAS_PONE_LA_BASE: Record<string, string[]> = {
  sujetos: ['id'], libros: ['id'], cuentas: ['codigo_padre', 'cantidad_hijas', 'imputable', 'es_base', 'nombre_original', 'subcuentas', 'rol', 'negocio_id', 'es_minima'],
  terceros: ['libro_id', 'rol', 'cuenta_id', 'nombre', 'nombre_normalizado', 'activa'], sucursales: ['nombre_normalizado'], turnos: ['nombre_normalizado'], mapeo_cajas_fudo: ['caja_normalizada'],
  medios_pago: ['nombre_normalizado', 'estado'], billeteras_mp: ['nombre_normalizado'], productos: ['nombre_normalizado'], productos_equivalencias: ['nombre_normalizado'], reglas: ['activa'],
};
// Las que en «Café Modelo» no pueden tener otro valor, con su motivo. Si una deja de estar en ese caso, la prueba lo marca.
const SIN_TESTIGO = [
  'sujetos.cuit', // La base la toma del contribuyente, que es el mismo.
  'sujetos.clase', 'libros.plan', // Solo se reinicia un negocio.
  'libros.moneda_base', // Los libros nacen en pesos.
  'cuentas.socio_id', // Solo en una sociedad: se compara en la prueba de la sociedad.
  'productos.tipo', 'productos.unidad', 'costos_producto.origen', 'productos_equivalencias.fuente', // La base admite un único valor.
];
const RETIROS = '3.1.02'; // Los provisorios que una sociedad dejó archivados al constituirse no pasan.
const REGLAS_QUE_NO_PASAN = ['regla vieja', 'directo a stock'];

/** Fila por fila y columna por columna: la empresa nueva es la vieja con los ids cambiados. */
async function mismaConfiguracion(tx: Bd, n: Empresa, o: Empresa = m, tablas = CLONADAS) {
  const ids = await tx<{ viejo: string; nuevo: string }[]>`select x.id::text as viejo, finperz_privado.id_clonado(x.id, ${n.libro})::text as nuevo from (
    select id from public.cuentas where libro_id = ${o.libro} union all select id from public.productos where libro_id = ${o.libro}
    union all select id from public.sucursales where libro_id = ${o.libro} union all select id from public.turnos where libro_id = ${o.libro}
    union all select id from public.beneficiarios_retiros where sujeto_id = ${o.sujeto}) x`;
  const mapa = new Map([...ids.map((x) => [x.viejo, x.nuevo] as const), [o.sujeto, n.sujeto], [o.libro, n.libro]]);
  const texto = (filas: Fila[], tabla: string, traducir: boolean) => filas.map((f) => {
    const queda = Object.fromEntries(Object.entries(f).filter(([k]) => !(PROPIAS[tabla] ?? []).includes(k)));
    const json = JSON.stringify(queda);
    return traducir ? json.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (x) => mapa.get(x) ?? x) : json;
  }).sort();
  for (const tabla of tablas) {
    const viejas = (await filasDe(tx, tabla, o.sujeto, o.libro)).filter((f) => tabla !== 'reglas' || !REGLAS_QUE_NO_PASAN.includes(f.patron as string))
      .filter((f) => tabla !== 'cuentas' || o === m || !String(f.codigo).startsWith(RETIROS));
    expect(viejas.length, `${tabla} tiene algo que copiar`).toBeGreaterThan(0);
    expect(texto(await filasDe(tx, tabla, n.sujeto, n.libro), tabla, false), tabla).toEqual(texto(viejas, tabla, true));
  }
}

/** Recorre las claves foráneas del catálogo: ninguna fila de la empresa nueva apunta a una fila de la archivada. */
async function punterosViejos(tx: Bd, n: Empresa) {
  const fks = await tx<{ tabla: string; columna: string; destino: string; clave: string; duena: string; suya: string }[]>`
    with dueno as (select a.attrelid, case when bool_or(a.attname = 'libro_id') then 'libro_id' else 'sujeto_id' end as col
      from pg_attribute a where a.attname in ('libro_id', 'sujeto_id') and not a.attisdropped group by a.attrelid
      union all select 'public.libros'::regclass, 'id' union all select 'public.sujetos'::regclass, 'id')
    select distinct c.conrelid::regclass::text as tabla, o.attname as columna, c.confrelid::regclass::text as destino, d.attname as clave, dt.col as duena, dd.col as suya
    from pg_constraint c cross join lateral unnest(c.conkey, c.confkey) as k(o, d)
      join pg_attribute o on o.attrelid = c.conrelid and o.attnum = k.o join pg_attribute d on d.attrelid = c.confrelid and d.attnum = k.d
      join (select attrelid, min(col) as col from dueno where (attrelid, col) <> ('public.libros'::regclass, 'sujeto_id') group by attrelid) dt on dt.attrelid = c.conrelid
      join (select attrelid, min(col) as col from dueno where (attrelid, col) <> ('public.libros'::regclass, 'sujeto_id') group by attrelid) dd on dd.attrelid = c.confrelid
    where c.contype = 'f' and o.atttypid = 'uuid'::regtype and c.connamespace in ('public'::regnamespace, 'finperz_privado'::regnamespace)`;
  const de = (columna: string, tabla: string, sujeto: string, libro: string) => (columna === 'sujeto_id' || tabla.endsWith('sujetos') ? sujeto : libro);
  const malos: string[] = [];
  for (const f of fks) {
    const [{ hay }] = await tx<{ hay: string }[]>`select count(*)::text as hay from ${tx(f.tabla)} o join ${tx(f.destino)} d on d.${tx(f.clave)} = o.${tx(f.columna)}
      where o.${tx(f.duena)} = ${de(f.duena, f.tabla, n.sujeto, n.libro)} and d.${tx(f.suya)} = ${de(f.suya, f.destino, m.sujeto, m.libro)}`;
    if (hay !== '0') malos.push(`${f.tabla}.${f.columna}`);
  }
  // Y que ninguna columna de texto o json se haya llevado un id viejo adentro.
  const viejos = new Set([m.sujeto, m.libro, ...(await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${m.libro}
    union select id from public.productos where libro_id = ${m.libro}`).map((x) => x.id)]);
  for (const tabla of CLONADAS) {
    const ids = JSON.stringify(await filasDe(tx, tabla, n.sujeto, n.libro)).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [];
    if (ids.some((x) => viejos.has(x))) malos.push(`${tabla} (contenido)`);
  }
  return { malos, recorridas: fks.map((f) => `${f.tabla}.${f.columna}`) };
}

beforeAll(async () => { await prepararMotor(); m = await mundo(); actorAna = await UsuarioAutenticado.desdeToken(m.ana.token, 'app'); }, 90_000);
afterAll(async () => {
  await conPostgres((bd) => bd`delete from finperz_privado.correos_salientes where destinatario like '%-480-%@example.com'`);
  await liberarMotor();
});

test('todas las tablas de la app están clasificadas: una nueva sin clasificar pone esto en rojo', async () => {
  const comprobar = async (tx: Bd) => {
    const reales = (await tx<{ t: string }[]>`select schemaname || '.' || tablename as t from pg_tables where schemaname in ('public', 'finperz_privado')`).map((x) => x.t).sort();
    expect(reales).toEqual([...COMPARTIDAS, ...CLONADAS.map((t) => `public.${t}`), ...ACTUALIZADAS, ...NO_COPIADAS].sort());
  };
  await falsoSin(comprobar, (tx) => tx`create table public.tabla_nueva_inventada (libro_id uuid references public.libros (id))`, /equal/);
});

test('nace otra empresa con la misma configuración y sin movimientos; la vieja queda archivada y enlazada (criterios 1 y 3)', async () => {
  await conPrendido(async (tx) => {
    const contribuyente = () => tx`select c.archivado_en, f.* from public.sujetos s join public.contribuyentes c on c.id = s.contribuyente_id
      join public.condiciones_fiscales f on f.contribuyente_id = c.id where s.id = ${m.sujeto}`;
    const fiscal = await contribuyente();
    const r = await reiniciar(tx);
    expect(r).toMatchObject({ sujeto_id: m.sujeto, modo: 'movimientos', asientos_revertidos: 2, propuestas_descartadas: 0 });
    expect(new Set([m.sujeto, m.libro, r.sujeto, r.libro]).size).toBe(4);
    expect(await tx`select archivado_en is not null as archivada, reemplazado_por from public.sujetos where id in (${m.sujeto}, ${r.sujeto}) order by archivado_en`)
      .toEqual([{ archivada: true, reemplazado_por: r.sujeto }, { archivada: false, reemplazado_por: null }]);
    expect(await tx`select modo, sujeto_nuevo_id, libro_nuevo_id, cardinality(asientos) as asientos from finperz_privado.reinicios_empresa where sujeto_id = ${m.sujeto}`)
      .toEqual([{ modo: 'movimientos', sujeto_nuevo_id: r.sujeto, libro_nuevo_id: r.libro, asientos: 2 }]);
    expect(await contribuyente()).toEqual(fiscal);
    await mismaConfiguracion(tx, r);

    // Ninguna tabla de movimientos tiene filas de la empresa nueva. La auditoría tiene solo su alta.
    const conDueno = await tx<{ tabla: string; columna: string }[]>`select a.attrelid::regclass::text as tabla, a.attname as columna from pg_attribute a join pg_class c on c.oid = a.attrelid
      where a.attname in ('libro_id', 'sujeto_id') and not a.attisdropped and c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'finperz_privado'::regnamespace)`;
    for (const { tabla, columna } of conDueno.filter((x) => NO_COPIADAS.includes(x.tabla.includes('.') ? x.tabla : `public.${x.tabla}`) && x.tabla !== 'auditoria')) {
      expect((await tx`select 1 from ${tx(tabla)} where ${tx(columna)} = ${columna === 'libro_id' ? r.libro : r.sujeto}`).length, tabla).toBe(0);
    }
    expect(await tx`select accion, actor_id, detalle from public.auditoria where sujeto_id = ${r.sujeto}`)
      .toEqual([{ accion: 'reiniciar_empresa', actor_id: m.ana.id, detalle: { modo: 'movimientos', sujeto_anterior_id: m.sujeto, libro_nuevo_id: r.libro } }]);
    expect(await tx`select fecha_arranque::text as f, revision_periodos as r from public.libros where id = ${r.libro}`).toEqual([{ f: HOY, r: '0' }]);
    // El medio cuya cuenta se había desactivado sigue apuntando a ella, y la cuenta sigue desactivada.
    expect(await tx`select c.nombre, c.activa from public.medios_pago x join public.cuentas c on c.id = x.cuenta_id where x.libro_id = ${r.libro} and x.nombre = 'Banco cerrado'`)
      .toEqual([{ nombre: 'Banco cerrado', activa: false }]);
    expect(await tx`select t.nombre, t.cuit, t.activa, h.nombre as habitual, h.libro_id from public.terceros t left join public.cuentas h on h.id = t.cuenta_compra_habitual_id
      where t.libro_id = ${r.libro} order by t.nombre`).toEqual([{ nombre: 'Hotel Norte', cuit: null, activa: true, habitual: null, libro_id: null },
      { nombre: 'Molino Sur', cuit: '30500010912', activa: true, habitual: 'Compra de café', libro_id: r.libro }, { nombre: 'Proveedor viejo', cuit: null, activa: false, habitual: null, libro_id: null }]);
  });
  // Controles negativos: cada omisión se nota.
  const copia = async (tx: Bd) => mismaConfiguracion(tx, await reiniciar(tx));
  await falsoSin(copia, (tx) => cambiar(tx, COMANDO, 'v_libro.mp_destino, v_libro.sin_inscripcion_previa)', 'v_libro.mp_destino, false)'), /^libros/);
  await falsoSin(copia, (tx) => cambiar(tx, CLONAR, 'do update set creado_en = excluded.creado_en, mes_inicio = excluded.mes_inicio', 'do nothing'), /^pares_stock/);
  // #508: las cuentas de stock cuentan desde el primer mes del libro nuevo, no desde el del archivado.
  const mesNuevo = async (tx: Bd) => {
    const r = await reiniciar(tx);
    expect(await tx`select distinct mes_inicio::text as mes from public.pares_stock where libro_id = ${r.libro}`).toEqual([{ mes: `${HOY.slice(0, 7)}-01` }]);
  };
  await falsoSin(mesNuevo, (tx) => cambiar(tx, CLONAR, "creado_en, date_trunc('month', v_nuevo.fecha_arranque::timestamp)::date\n", 'creado_en, mes_inicio\n'), /equal/);
});

test('cada columna de una tabla copiada está nombrada en la copia, la pone la base o es una excepción escrita, y se prueba con un valor que se note', async () => {
  const comprobar = async (tx: Bd) => {
    const [{ fuente }] = await tx<{ fuente: string }[]>`select pg_get_functiondef(${CLONAR}::regprocedure) || pg_get_functiondef(${COMANDO}::regprocedure) as fuente`;
    const nombradas = new Set([...fuente.matchAll(/insert into public\.(\w+) \(([^)]+)\)/g)].flatMap(([, tabla, columnas]) => columnas.split(',').map((c) => `${tabla}.${c.trim()}`)));
    for (const [, tabla, cambios] of fuente.matchAll(/update public\.(\w+) n set ([\s\S]+?)\s+from public/g)) for (const [, c] of cambios.matchAll(/(?:^|,\s*)(\w+) =/g)) nombradas.add(`${tabla}.${c}`);
    const sueltas: string[] = [], sinTestigo: string[] = [];
    for (const tabla of CLONADAS) {
      const filas = await filasDe(tx, tabla, m.sujeto, m.libro);
      for (const { c, d } of await tx<{ c: string; d: string | null }[]>`select column_name as c, column_default as d from information_schema.columns where table_schema = 'public' and table_name = ${tabla}`) {
        const clave = `${tabla}.${c}`;
        if (PROPIAS[tabla]?.includes(c) || LAS_PONE_LA_BASE[tabla]?.includes(c)) continue;
        if (!nombradas.has(clave)) sueltas.push(clave);
        const [{ v }] = d ? await tx.unsafe<{ v: unknown }[]>(`select to_jsonb(${d}) as v`) : [{ v: null }];
        if (filas.every((f) => f[c] === null || JSON.stringify(f[c]) === JSON.stringify(v))) sinTestigo.push(clave);
      }
    }
    expect(sueltas, 'columnas sin clasificar').toEqual([]);
    expect(sinTestigo, 'columnas sin un valor que se note').toEqual(expect.arrayContaining(SIN_TESTIGO));
    expect(SIN_TESTIGO, 'columnas sin un valor que se note').toEqual(expect.arrayContaining(sinTestigo));
  };
  await falsoSin(comprobar, (tx) => tx`alter table public.turnos add column nota_inventada text`, /columnas sin clasificar/);
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, ', renglon_resultado = c.renglon_resultado', ''), /columnas sin clasificar/);
  await falsoSin(comprobar, (tx) => tx`update public.terceros set contacto = null where libro_id = ${m.libro}`, /un valor que se note/);
});

// Lo que la copia corrige después del alta, porque la base le puso otro valor: sin cada columna, la comparación se da cuenta.
test.each([
  ['cuentas.tipo_gasto', 'tipo_gasto = c.tipo_gasto', 'tipo_gasto = n.tipo_gasto'],
  ['cuentas.renglon_resultado', 'renglon_resultado = c.renglon_resultado', 'renglon_resultado = n.renglon_resultado'],
  ['terceros.contacto', 'contacto = t.contacto', 'contacto = n.contacto'],
  ['terceros.cuit', 'cuit = t.cuit', 'cuit = n.cuit'],
  ['terceros.creada_en', 'creada_en = t.creada_en', 'creada_en = n.creada_en'],
  ['terceros.cuenta_compra_habitual_id', 'cuenta_compra_habitual_id = case when', 'cuenta_compra_habitual_id = case when false and'],
])('la comparación nota si falta %s', async (columna, de, a) => {
  await falsoSin(async (tx) => mismaConfiguracion(tx, await reiniciar(tx)), (tx) => cambiar(tx, CLONAR, de, a), new RegExp(`^${columna.split('.')[0]}`));
});

test('una sociedad Responsable Inscripto también pasa entera: cuentas de socios, de IVA y en dólares', async () => {
  const dora = await entrar(`dora-480-${randomUUID()}@example.com`, true);
  await conPrendido(async (tx) => {
    const hacer = (operacion: string, datos: object) => pedir(tx, dora, operacion, datos);
    await hacer('responder_vos', { nombre: 'Dora Ejemplo', profesionales: [] });
    await hacer('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
    const { sujeto_id: sujeto, libro_id: libro } = await hacer('responder_negocio', { nombre: 'Sociedad Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'srl', datos_fiscales: 'ahora',
      fiscal: { cuit: '30712345671', razon_social: 'Sociedad Ejemplo SRL', condicion_iva: 'responsable_inscripto', regimen_iibb: 'simplificado_cordoba', cierre_ejercicio: '06-30' },
      socios: [{ nombre: 'Persona A', cuit: '20123456786', porcentaje_centesimos: 6000 }, { nombre: 'Persona B', cuit: '20111111112', porcentaje_centesimos: 4000 }] });
    const [prestamos] = await tx<Fila[]>`select tipo, naturaleza, id from public.cuentas where libro_id = ${libro} and codigo = '2.1.05'`;
    await tx`insert into public.cuentas ${tx({ libro_id: libro, padre_id: prestamos.id as string, codigo: '2.1.05.50', nombre: 'Préstamo inventado', tipo: prestamos.tipo as string,
      naturaleza: prestamos.naturaleza as string, moneda: 'USD' })}`;
    // Una cuenta a mano ocupa el número del primer socio: el socio queda en otro, y la base solo lo acepta si la ocupada ya está.
    const [socios] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and rol = 'socios'`;
    await hacer('crear_cuenta', { cuenta_id: socios.id, nombre: 'Préstamo a mano inventado' });
    await tx`select finperz_privado.asegurar_subcuenta_persona(${libro}, r.rol, s.id, null) from public.socios s join public.sujetos j on j.contribuyente_id = s.contribuyente_id
      cross join (values ('socios'), ('anticipos_utilidades')) r(rol) where j.id = ${sujeto}`;
    expect(await tx`select count(*)::int as n from public.cuentas c join public.socios s on s.id = c.socio_id where c.libro_id = ${libro} and right(c.codigo, 2) <> (49 + s.orden)::text`).toEqual([{ n: 1 }]);
    await tx`set local session_replication_role = replica`;
    const [{ id: retiros }] = await tx<{ id: string }[]>`insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, nombre_original, subcuentas, es_base, tipo, naturaleza, activa, cantidad_hijas)
      select ${libro}, c.id, c.codigo, pb.codigo, pb.nombre, pb.nombre, pb.subcuentas, true, pb.tipo, pb.naturaleza, false, 1 from finperz_privado.plan_base pb
        join public.cuentas c on c.libro_id = ${libro} and c.codigo = pb.padre where pb.plan = 'negocio' and pb.codigo = ${RETIROS} returning id`;
    await tx`insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, activa)
      values (${libro}, ${retiros}, ${RETIROS}, ${`${RETIROS}.50`}, 'Retiros provisorios inventados', 'patrimonio', 'deudora', 'ARS', false)`;
    await tx`set local session_replication_role = origin`;
    const previa = await previaDe(tx, dora, sujeto);
    expect(previa.por_completar.cuentas_provisorias).toEqual({ cantidad: 2, nombres: [expect.stringMatching(/^3\.1\.02 /), '3.1.02.50 Retiros provisorios inventados'] });
    const r = await pedir(tx, dora, 'reiniciar_empresa', { sujeto_id: sujeto, nombre: 'Sociedad Ejemplo', modo: 'movimientos' });
    const nueva = { sujeto: r.sujeto_nuevo_id, libro: r.libro_nuevo_id };
    expect(await tx`select count(*)::int as n from public.cuentas where libro_id = ${nueva.libro}`).toEqual([{ n: previa.se_conserva.cuentas }]);
    await mismaConfiguracion(tx, nueva, { sujeto, libro }, ['sujetos', 'membresias', 'libros', 'cuentas', 'pares_stock']);
    expect(await tx`select count(distinct socio_id)::int as socios, bool_or(nombre = 'IVA crédito fiscal') as iva, bool_or(moneda = 'USD' and nombre = 'Préstamo inventado') as dolares from public.cuentas where libro_id = ${nueva.libro}`)
      .toEqual([{ socios: 2, iva: true, dolares: true }]);
  });
});

test('ninguna referencia de la empresa nueva apunta a la archivada, recorriendo el catálogo (criterio 2)', async () => {
  const comprobar = async (tx: Bd) => {
    const { malos, recorridas } = await punterosViejos(tx, await reiniciar(tx));
    expect(recorridas).toEqual(expect.arrayContaining(['cuentas.padre_id', 'cuentas.beneficiario_retiro_id', 'pares_stock.cuenta_stock_id', 'terceros.cuenta_compra_habitual_id',
      'cuentas_uso_mixto.cuenta_id', 'mapeo_cajas_fudo.turno_id', 'medios_pago.cuenta_id', 'billeteras_mp.cuenta_disponible_id', 'mapas_cobro_nodos.cuenta_id',
      'cuentas_qr_ambiguas.cuenta_id', 'costos_producto.producto_id', 'productos_equivalencias.producto_propuesto_id', 'reglas.contrapartida_id']));
    expect(malos).toEqual([]);
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, 'select p_libro_nuevo, finperz_privado.id_clonado(cuenta_id, p_libro_nuevo), codigo_anterior', 'select p_libro_nuevo, cuenta_id, codigo_anterior'), /equal/);
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, 'r.sentido, c.id, r.aprobada_por', 'r.sentido, r.contrapartida_id, r.aprobada_por'), /equal/);
});

test('un medio, una compra habitual o una cuenta de uso mixto que quedó como grupo no frena el reinicio: queda para elegir de nuevo', async () => {
  await conPrendido(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal) values (${m.libro}, 'Cuenta agrupada', 'cuenta', ${await cuentaDe(tx, m.libro, '1.1.01.03')}, 'salon')`;
    await tx`update public.terceros set cuenta_compra_habitual_id = ${await cuentaDe(tx, m.libro, '5.1')} where libro_id = ${m.libro} and nombre = 'Molino Sur'`;
    await tx`set local session_replication_role = origin`;
    const r = await reiniciar(tx);
    expect(await tx`select estado, cuenta_id, canal from public.medios_pago where libro_id = ${r.libro} and nombre = 'Cuenta agrupada'`).toEqual([{ estado: 'pendiente', cuenta_id: null, canal: null }]);
    expect(await tx`select cuenta_compra_habitual_id as h from public.terceros where libro_id = ${r.libro} and nombre = 'Molino Sur'`).toEqual([{ h: null }]);
  });
});

/** Un banco propio que se abrió en dos: queda como grupo, con una cuenta adentro. */
const grupoConHija = async (tx: Bd, ...nombres: [string, string]) => {
  const ids: string[] = [];
  for (const [i, nombre] of nombres.entries()) {
    const codigo = ['1.1.01.03.70', '1.1.01.03.70.50'][i];
    ids.push((await tx<{ id: string }[]>`insert into public.cuentas ${tx({ libro_id: m.libro, padre_id: (await cuentaDe(tx, m.libro, codigo.slice(0, codigo.lastIndexOf('.'))))!, codigo, nombre,
      tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS', ...(i ? {} : { tipo_cuenta: 'bancos' }) })} returning id`)[0].id);
  }
  return ids;
};
test('un medio que apunta a una cuenta desactivada dentro de un grupo propio también desactivado no frena el reinicio', async () => {
  const comprobar = async (tx: Bd) => {
    // Primero el grupo, después la hija, y recién ahí se desactivan: de abajo hacia arriba, como lo exige la base.
    const [grupo, hija] = await grupoConHija(tx, 'Banco que cerró', 'Caja de ahorro vieja');
    await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal) values (${m.libro}, 'Débito viejo', 'cuenta', ${hija}, 'salon')`;
    for (const id of [hija, grupo]) await tx`update public.cuentas set activa = false where id = ${id}`;
    const r = await reiniciar(tx);
    await mismaConfiguracion(tx, r);
    expect(await tx`select c.nombre, c.activa, p.nombre as grupo, p.activa as grupo_activo from public.medios_pago x join public.cuentas c on c.id = x.cuenta_id join public.cuentas p on p.id = c.padre_id
      where x.libro_id = ${r.libro} and x.nombre = 'Débito viejo'`).toEqual([{ nombre: 'Caja de ahorro vieja', activa: false, grupo: 'Banco que cerró', grupo_activo: false }]);
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, "order by cardinality(string_to_array(codigo, '.')) desc, codigo desc", 'order by codigo'), /Tiene cuentas activas adentro/);
});

test('si el 07 era de una cuenta propia desactivada que usa un medio, el reinicio termina y Caja administración queda activa', async () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20270212120000_caja_administracion_base.sql', import.meta.url), 'utf8');
  const fin = 'alter table public.cuentas enable trigger cuentas_base_inmutables;';
  const bloque = sql.slice(sql.indexOf('alter table public.cuentas disable trigger'), sql.indexOf(fin) + fin.length);
  const comprobar = async (tx: Bd) => {
    // La empresa ya usaba el 07 antes de #514: la migración le da a Caja administración el primer código libre.
    await tx`set local session_replication_role = replica`;
    await tx`delete from public.cuentas where id = ${await cuentaDe(tx, m.libro, 'caja_admin')}`;
    const [propia] = await tx<{ id: string }[]>`insert into public.cuentas ${tx({ libro_id: m.libro, padre_id: await cuentaDe(tx, m.libro, '1.1.01'), codigo_padre: '1.1.01', codigo: CAJA_ADMIN,
      nombre: 'Caja vieja inventada', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS' })} returning id`;
    await tx`set local session_replication_role = origin`;
    await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal) values (${m.libro}, 'Efectivo viejo', 'cuenta', ${propia.id}, 'salon')`;
    await tx`update public.cuentas set activa = false where id = ${propia.id}`;
    await tx.unsafe(bloque);
    const [{ codigo }] = await tx<{ codigo: string }[]>`select codigo from public.cuentas where libro_id = ${m.libro} and rol = 'caja_admin'`;
    expect(codigo).not.toBe(CAJA_ADMIN);

    const r = await reiniciar(tx);
    expect([...await tx`select nombre, codigo, rol, activa, es_base from public.cuentas where libro_id = ${r.libro}
      and (rol = 'caja_admin' or nombre = 'Caja vieja inventada') order by nombre`]).toEqual([
      { nombre: 'Caja administración', codigo: CAJA_ADMIN, rol: 'caja_admin', activa: true, es_base: true },
      { nombre: 'Caja vieja inventada', codigo, rol: null, activa: false, es_base: false },
    ]);
    expect([...await tx`select c.nombre, c.activa from public.medios_pago x join public.cuentas c on c.id = x.cuenta_id
      where x.libro_id = ${r.libro} and x.nombre = 'Efectivo viejo'`]).toEqual([{ nombre: 'Caja vieja inventada', activa: false }]);
  };
  // Con el código viejo intenta desactivar Caja administración; si quedó en uno solo de los dos lugares, el medio no se puede copiar.
  const usadas = (tx: Bd) => cambiar(tx, CLONAR, 'array_agg(distinct finperz_privado.codigo_al_reiniciar(c))', 'array_agg(distinct c.codigo)');
  const nacen = (tx: Bd) => cambiar(tx, CLONAR, 'finperz_privado.codigo_al_reiniciar(c) = any(v_con_uso)', 'c.codigo = any(v_con_uso)');
  await falsoSin(comprobar, async (tx) => { await usadas(tx); await nacen(tx); }, /1\.1\.01\.07 es mínima del plan base: no se desactiva/);
  for (const una of [usadas, nacen]) await falsoSin(comprobar, una, /La cuenta de destino del medio de pago/);
});

test('solo se activa por un momento la cuenta desactivada que un medio copiado va a usar', async () => {
  const comprobar = async (tx: Bd) => {
    // Un medio que quedó apuntando a un grupo desactivado no se copia con esa cuenta: no hay por qué activarla.
    const [grupo, hija] = await grupoConHija(tx, 'Grupo cerrado', 'Hija cerrada');
    for (const id of [hija, grupo]) await tx`update public.cuentas set activa = false where id = ${id}`;
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal) values (${m.libro}, 'Medio agrupado', 'cuenta', ${grupo}, 'salon')`;
    await tx`set local session_replication_role = origin`;
    await tx`create temp table desactivadas (nombre text) on commit drop`;
    await tx`grant insert on desactivadas to public`;
    await tx.unsafe(`create function pg_temp.anotar() returns trigger language plpgsql as $f$ begin insert into pg_temp.desactivadas values (new.nombre); return null; end $f$`);
    await tx`create trigger anotar_prueba after update of activa on public.cuentas for each row when (old.activa and not new.activa) execute function pg_temp.anotar()`;
    const r = await reiniciar(tx);
    expect(await tx`select estado from public.medios_pago where libro_id = ${r.libro} and nombre = 'Medio agrupado'`).toEqual([{ estado: 'pendiente' }]);
    expect((await tx<{ nombre: string }[]>`select nombre from desactivadas`).map((x) => x.nombre).filter((x) => /cerrad/i.test(x)), 'activadas de paso').toEqual(['Banco cerrado']);
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, 'where libro_id = p_libro and finperz_privado.cuenta_sirve_en_reinicio(cuenta_id)', 'where libro_id = p_libro'), /activadas de paso/);
});

/** Una subcuenta más en la billetera inventada: la cuenta pasa a ser grupo con la billetera ya cargada. */
const agruparBilletera = async (tx: Bd) => {
  const [c] = await tx<Fila[]>`select id, tipo, naturaleza, codigo from public.cuentas where libro_id = ${m.libro} and nombre = 'Billetera inventada'`;
  await tx`insert into public.cuentas ${tx({ libro_id: m.libro, padre_id: c.id as string, codigo: `${c.codigo}.50`, nombre: 'Reserva inventada', tipo: c.tipo as string, naturaleza: c.naturaleza as string, moneda: 'ARS' })}`;
};
/** El «Efectivo en otras monedas» de antes: en pesos, con subcuentas en dos niveles, y una de ellas como destino de un medio. */
const efectivoViejo = async (tx: Bd) => {
  await tx`set local session_replication_role = replica`;
  for (const [codigo, nombre, moneda, hijas] of [['1.1.01.02.51', 'Caja fuerte vieja', null, 2], ['1.1.01.02.51.50', 'Sobre en pesos', 'ARS', 0], ['1.1.01.02.51.51', 'Sobre en dólares', 'USD', 0]] as const) {
    const padre = codigo.slice(0, codigo.lastIndexOf('.'));
    await tx`insert into public.cuentas ${tx({ libro_id: m.libro, padre_id: await cuentaDe(tx, m.libro, padre), codigo_padre: padre, codigo, nombre, tipo: 'activo', naturaleza: 'deudora', moneda, cantidad_hijas: hijas })}`;
  }
  await tx`update public.cuentas set cantidad_hijas = cantidad_hijas + 1 where libro_id = ${m.libro} and codigo = '1.1.01.02'`;
  await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal) values (${m.libro}, 'Pesos en el sobre', 'cuenta', ${await cuentaDe(tx, m.libro, 'Sobre en pesos')}, 'salon')`;
  await tx`set local session_replication_role = origin`;
};

test('una billetera cuya cuenta pasó a ser grupo no frena el reinicio: no se copia y la consulta previa la nombra', async () => {
  const comprobar = async (tx: Bd) => {
    await agruparBilletera(tx);
    expect((await previaDe(tx)).por_completar.billeteras).toEqual({ cantidad: 1, nombres: ['Mercado Pago inventado'] });
    const r = await reiniciar(tx);
    expect(await tx`select nombre from public.billeteras_mp where libro_id = ${r.libro}`).toEqual([]);
    expect(await tx`select nombre, imputable from public.cuentas where libro_id = ${r.libro} and nombre in ('Billetera inventada', 'Reserva inventada') order by 1`)
      .toEqual([{ nombre: 'Billetera inventada', imputable: false }, { nombre: 'Reserva inventada', imputable: true }]);
    await mismaConfiguracion(tx, r, m, CLONADAS.filter((t) => t !== 'billeteras_mp'));
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, 'and finperz_privado.cuenta_sirve_en_reinicio(cuenta_acreditar_id) and finperz_privado.cuenta_sirve_en_reinicio(cuenta_disponible_id)', ''), /La billetera necesita/);
});

test('el «Efectivo en otras monedas» viejo en pesos pasa con sus subcuentas tal como está', async () => {
  const comprobar = async (tx: Bd) => {
    await efectivoViejo(tx);
    const r = await reiniciar(tx);
    await mismaConfiguracion(tx, r);
    expect(await tx`select codigo, moneda from public.cuentas where libro_id = ${r.libro} and codigo like '1.1.01.02%' order by 1`).toEqual([
      { codigo: '1.1.01.02', moneda: null }, { codigo: '1.1.01.02.50', moneda: 'USD' }, { codigo: '1.1.01.02.51', moneda: null },
      { codigo: '1.1.01.02.51.50', moneda: 'ARS' }, { codigo: '1.1.01.02.51.51', moneda: 'USD' }]);
    // La protección sigue igual para todo lo demás: nadie suma ahí una subcuenta nueva.
    const [{ id: vieja }] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${r.libro} and codigo = '1.1.01.02'`;
    await expect(tx.savepoint((sp) => pedir(sp as Bd, m.ana, 'crear_cuenta', { cuenta_id: vieja, nombre: 'Otra inventada', moneda: 'ARS' }))).rejects.toThrow(/quedó en pesos/);
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, 'pb.moneda <> v_nuevo.moneda_base', 'false'), /convertir en agrupadoras/);
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, 'tipo_gasto = c.tipo_gasto, moneda = c.moneda', 'tipo_gasto = c.tipo_gasto'), /^cuentas|sirve|destino/);
});

test('la regla activa conserva quién y cuándo la aprobó; fuera del reinicio nadie carga una regla a nombre de otra persona (criterio 4)', async () => {
  const autoria = async (tx: Bd) => {
    const r = await reiniciar(tx);
    expect(await tx`select g.patron, g.aprobada_por, g.aprobada_en, g.activa, c.nombre from public.reglas g join public.cuentas c on c.id = g.contrapartida_id where g.libro_id = ${r.libro} order by g.patron`)
      .toEqual([{ patron: 'hielo', aprobada_por: m.bruno.id, aprobada_en: new Date('2026-04-05T09:00Z'), activa: true, nombre: 'Hielo inventado' },
        { patron: 'molino', aprobada_por: m.ana.id, aprobada_en: new Date('2026-04-06T09:00Z'), activa: true, nombre: 'Compra de café' }]);
    return r;
  };
  const ajena = (tx: Bd, libro: string, cuenta = 'Compra de café') => async (sp: Bd) => {
    await comoUsuarioSQL(sp, m.ana.id, APP());
    await sp`reset role`;
    await sp`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por) values (${libro}, 'ajena', ${await cuentaDe(sp, libro, cuenta)}, ${m.bruno.id})`;
  };
  const deOtro = { code: '42501', constraint_name: 'reglas_aprobadas_por_persona' };
  await falsoSin(autoria, (tx) => cambiar(tx, REGLA, ' and not finperz_privado.reinicio_clonando(new.libro_id)', ''), /La aprueba una persona|regla la aprueba/);
  const afuera = async (tx: Bd) => {
    await rechaza(tx, ajena(tx, m.libro), deOtro);
    await pedir(tx, m.ana, 'crear_sujeto', { nombre: 'Panadería Norte', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01' });
    const [{ id: panaderia }] = await tx<{ id: string }[]>`select l.id from public.libros l join public.sujetos s on s.id = l.sujeto_id join public.membresias x on x.sujeto_id = s.id
      where s.nombre = 'Panadería Norte' and x.usuario_id = ${m.ana.id}`;
    await pedir(tx, m.ana, 'cargar_plan_gastronomia', { libro_id: panaderia });
    const r = await autoria(tx);
    // En la misma transacción, después de copiar: otra empresa activa de la misma dueña no entra en la excepción.
    await rechaza(tx, ajena(tx, panaderia, '5.1.01'), deOtro);
    // El mismo libro nuevo, ya en otra transacción.
    await tx`update finperz_privado.reinicios_empresa set transaccion = '3'::xid8 where libro_nuevo_id = ${r.libro}`;
    await rechaza(tx, ajena(tx, r.libro), deOtro);
  };
  await falsoSin(afuera, (tx) => cambiar(tx, REGLA, 'not finperz_privado.reinicio_clonando(new.libro_id)', 'false'), /resolved/);
  await falsoSin(afuera, (tx) => cambiar(tx, 'finperz_privado.reinicio_clonando(uuid)', 'transaccion = pg_current_xact_id()', 'true'), /resolved/);
  await falsoSin(afuera, (tx) => cambiar(tx, 'finperz_privado.reinicio_clonando(uuid)', 'libro_nuevo_id = p_libro and', ''), /resolved/);
});

test('cada persona queda con los mismos permisos y nada más; invitaciones, agentes y credenciales no pasan (criterio 5)', async () => {
  await conPrendido(async (tx) => {
    const r = await reiniciar(tx);
    const ve = (p: Sesion, sujeto: string, permiso: string) => consultar(tx, p, async (t) => (await t<{ v: boolean }[]>`select public.tiene_permiso(${sujeto}, ${permiso}) as v`)[0].v);
    for (const [p, puede] of [[m.ana, [true, true, true]], [m.bruno, [true, true, false]], [m.carla, [true, false, false]]] as const) {
      expect([await ve(p, r.sujeto, 'ver'), await ve(p, r.sujeto, 'confirmar_propuestas'), await ve(p, r.sujeto, 'aprobar_cierre')]).toEqual(puede);
      expect(await ve(p, m.sujeto, 'ver')).toBe(false);
      expect((await consultar(tx, p, (t) => t`select id from public.sujetos where id in (${m.sujeto}, ${r.sujeto})`)).map((x) => x.id)).toEqual([r.sujeto]);
    }
    expect(await tx`select (select count(*)::int from public.invitaciones where sujeto_id = ${m.sujeto} and aceptada_por is null and revocada_en is null) as invitaciones,
      (select count(*)::int from public.agentes where sujeto_id = ${m.sujeto} and baja_en is null) as agentes,
      (select count(*)::int from finperz_privado.credenciales_mcp where sujeto_id = ${m.sujeto} and revocada_en is null) as credenciales`).toEqual([{ invitaciones: 0, agentes: 0, credenciales: 0 }]);
  });
});

test('con dos conexiones: un permiso que se está quitando no revive en la empresa nueva, y los dos órdenes terminan sin bloqueo cruzado (criterio 5)', async () => {
  const n = await mundo();
  const quitarPermiso = (tx: Bd) => pedir(tx, n.ana, 'cambiar_permisos_contador', { sujeto_id: n.sujeto, usuario_id: n.bruno.id, permisos: ['ver'] });
  const permisosDe = async (tx: Bd, sujeto: string) => (await tx<{ permisos: string[] }[]>`select permisos from public.membresias where sujeto_id = ${sujeto} and usuario_id = ${n.bruno.id}`)[0].permisos;
  const frena = async (pid: number) => (await conPostgres((bd) => bd<{ f: boolean }[]>`select exists (select 1 from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))) as f`))[0].f;

  /** Quita el permiso, todavía sin confirmar, y reinicia en otra conexión. Dice si el reinicio esperó y con qué permisos nació la empresa. El reinicio se deshace. */
  const enCurso = async (conAgente: boolean, quitar: (tx: Bd) => Promise<unknown> = async () => {}) => {
    const agente = randomUUID();
    await conPostgres(async (bd) => {
      await bd`update public.membresias set permisos = array['ver', 'confirmar_propuestas'] where sujeto_id = ${n.sujeto} and usuario_id = ${n.bruno.id}`;
      if (!conAgente) return;
      await bd`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por) values (${agente}, ${n.sujeto}, ${n.bruno.id}, 'Asistente de Bruno', ${n.ana.id})`;
      await bd`insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por) values (${n.sujeto}, ${agente}, ${n.libro}, 'confirmar_resumen_ventas_fudo', ${n.ana.id})`;
    });
    let espero = false, terminado = false, permisos: string[] = [], reinicio!: Promise<void>;
    await conPostgres((bd) => bd.begin(async (tx) => {
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await quitarPermiso(tx as Bd);
      reinicio = conPrendido(async (otra) => {
        await quitar(otra);
        permisos = await permisosDe(otra, (await reiniciar(otra, { sujeto_id: n.sujeto }, n.ana)).sujeto);
      }).finally(() => { terminado = true; });
      reinicio.catch(() => {});
      await expect.poll(async () => (espero = await frena(pid)) || terminado, { timeout: 8_000 }).toBe(true);
    }));
    await reinicio;
    return { espero, permisos };
  };
  expect(await enCurso(false)).toEqual({ espero: true, permisos: ['ver'] });
  // Control negativo: sin el bloqueo no espera, y la empresa nueva nace con el permiso que se estaba quitando.
  expect(await enCurso(false, (tx) => cambiar(tx, COMANDO, 'where sujeto_id = v_sujeto order by usuario_id for update;', 'where sujeto_id = v_sujeto;')))
    .toEqual({ espero: false, permisos: ['ver', 'confirmar_propuestas'] });
  // Si Bruno tiene un agente con permiso, quitarle el suyo también toca esas filas, que el reinicio da de baja: tampoco se cruzan.
  expect(await enCurso(true)).toEqual({ espero: true, permisos: ['ver'] });

  // Al revés: el reinicio va primero y el cambio espera. En una empresa que ya se archivó se rechaza.
  // El reinicio no se confirma: una empresa archivada con fichas quedaría en la base y rompe las pruebas que rearman todas las fichas (#469).
  let cambio!: Promise<string>;
  await conPrendido(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await reiniciar(tx, { sujeto_id: n.sujeto }, n.ana);
    await expect(tx.savepoint((sp) => quitarPermiso(sp as Bd))).rejects.toMatchObject({ code: '42501' });
    // Y si ya había pasado ese control cuando se archivó, frena al dejar su registro y se deshace entero.
    await expect(tx.savepoint((sp) => sp`select finperz_privado.auditar(${n.sujeto}, 'cambiar_permisos_contador', '{}'::jsonb)`)).rejects.toMatchObject({ code: 'FZ409' });
    cambio = conPostgres((otra) => otra.begin((t) => quitarPermiso(t as Bd))).then(() => 'contestó', (error: { code: string }) => error.code);
    await expect.poll(() => frena(pid), { timeout: 8_000 }).toBe(true);
  });
  expect(await cambio).toBe('contestó');
}, 30_000);

test('da vuelta lo de «Mis finanzas» sin tocar la historia, y un rechazo no deja nada a medias (criterios 6 y 9)', async () => {
  await conPrendido(async (tx) => {
    const historia = async () => JSON.stringify(await tx`select (select jsonb_agg(to_jsonb(a) order by id) from public.asientos a where libro_id = ${m.libro}) as asientos,
      (select jsonb_agg(to_jsonb(r) order by r.id) from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${m.libro}) as renglones,
      (select jsonb_agg(to_jsonb(c) order by id) from public.cuentas c where libro_id = ${m.libro}) as cuentas,
      (select jsonb_agg(to_jsonb(g) order by id) from public.reglas g where libro_id = ${m.libro}) as reglas,
      (select jsonb_agg(to_jsonb(t) order by id) from public.terceros t where libro_id = ${m.libro}) as terceros`);
    const antes = await historia();
    await reiniciar(tx);
    expect(await historia()).toBe(antes);
    expect(await tx`select c.activa, coalesce(sum(r.debe - r.haber), 0)::text as saldo from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.negocio_id = ${m.sujeto} group by c.id, c.activa having c.activa or coalesce(sum(r.debe - r.haber), 0) <> 0`).toEqual([]);
    expect(await tx`select a.fecha = o.fecha as misma_fecha from public.asientos a join public.asientos o on o.id = a.revierte_a where a.libro_id = ${m.personal}`)
      .toEqual([{ misma_fecha: true }, { misma_fecha: true }]);
  });
  await conPrendido(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${m.personal}, ${`${HOY.slice(0, 7)}-01`}, 'ok', ${m.ana.id}, 'persona', 'app', ${m.ana.id}, 'Ana Ejemplo', now())`;
    await tx`set local session_replication_role = origin`;
    await rechaza(tx, reiniciar, { code: 'FZ409', constraint_name: 'reinicio_no_permitido' });
  });
});

test('la introducción pasa a la empresa nueva; en «Todo» se libera solo si no queda otra empresa activa (criterio 7)', async () => {
  const leer = (tx: Bd) => tx<Fila[]>`select sujeto_id, negocio, introduccion, introduccion_confirmada_en from public.cuestionarios where usuario_id = ${m.ana.id}`;
  await conPrendido(async (tx) => {
    const [antes] = await leer(tx);
    expect(antes).toMatchObject({ sujeto_id: m.sujeto, negocio: expect.anything(), introduccion_confirmada_en: expect.anything() });
    const r = await reiniciar(tx);
    expect(await leer(tx)).toEqual([{ ...antes, sujeto_id: r.sujeto }]);
  });
  const conPanaderia = async (tx: Bd) => {
    await pedir(tx, m.ana, 'crear_sujeto', { nombre: 'Panadería Norte', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01' });
    await tx`update public.cuestionarios set sujeto_id = null where usuario_id = ${m.ana.id}`;
    const antes = await leer(tx);
    await reiniciar(tx, { modo: 'todo' });
    expect(await leer(tx)).toEqual(antes);
    const [{ id }] = await tx<{ id: string }[]>`select id from public.sujetos where nombre = 'Panadería Norte' and archivado_en is null and id in (select sujeto_id from public.membresias where usuario_id = ${m.ana.id})`;
    await reiniciar(tx, { modo: 'todo', sujeto_id: id, nombre: 'Panadería Norte' });
    expect(await leer(tx)).toMatchObject([{ introduccion_confirmada_en: null }]);
  };
  await falsoSin(conPanaderia, (tx) => cambiar(tx, COMANDO, "s.clase = 'negocio' and s.archivado_en is null", 'false'), /equal/);
});

test('repetir el pedido devuelve la misma empresa, y con la bandera, el segundo factor o el dueño en falta se rechaza (criterio 8)', async () => {
  await conPrendido(async (tx) => {
    const clave = randomUUID();
    const r = await reiniciar(tx, {}, m.ana, undefined, clave);
    const cuantas = async () => (await tx`select id from public.sujetos where nombre = 'Café Modelo' and id in (select sujeto_id from public.membresias where usuario_id = ${m.ana.id})`).length;
    expect(await cuantas()).toBe(2);
    expect(await reiniciar(tx, {}, m.ana, undefined, clave)).toEqual(r);
    expect(await cuantas()).toBe(2);
    for (const [p, contexto] of [[m.bruno, APP()], [m.ana, { ...APP(), canal: 'api' }], [m.ana, { ...APP(), actor_tipo: 'ia', canal: 'mcp', credencial_id: m.credencial, agente_id: m.agente }]] as const) {
      await expect(tx.savepoint((sp) => reiniciar(sp as Bd, {}, p, contexto, clave))).rejects.toMatchObject({ code: expect.stringMatching(/42501|FZ409/) });
    }
  });
  await expect(reiniciarEmpresa(actorAna, randomUUID(), PEDIDO())).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(reiniciarEmpresa(actorAna, randomUUID(), PEDIDO({ modo: 'otro' }))).rejects.toMatchObject({ codigo: 'entrada' });

  const viejo = () => ({ ...APP(), segundo_factor_en: Math.floor(Date.now() / 1000) - 3_600 });
  const apagado = async (tx: Bd) => {
    await tx`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = false`;
    await rechaza(tx, reiniciar, { code: 'FZ409', message: 'Empezar de cero no está habilitado en esta instalación.' });
  };
  await falsoSin(apagado, (tx) => cambiar(tx, REVISAR, 'if not coalesce(', 'if false and not coalesce('), /resolved/);
  await falsoSin((tx) => rechaza(tx, (sp) => reiniciar(sp, {}, m.ana, viejo()), { code: '42501', constraint_name: 'reinicio_segundo_factor_reciente' }),
    (tx) => cambiar(tx, COMANDO, "interval '5 minutes'", "interval '5 days'"), /resolved/);
  await falsoSin((tx) => rechaza(tx, (sp) => reiniciar(sp, {}, m.bruno), { code: '42501' }), (tx) => cambiar(tx, PERSONA, 'public.es_dueno(p_sujeto)', 'true'), /Lo de esta em/); // Pasa de largo y la frena recién la caja personal ajena.
});

test('la empresa nueva se abre de nuevo con otra fecha y saldos, y un retiro no choca con lo archivado (criterios 1 y 8)', async () => {
  const reabrir = async (tx: Bd) => {
    const condicion = () => tx`select f.desde::text as desde from public.condiciones_fiscales f join public.sujetos s on s.contribuyente_id = f.contribuyente_id where s.id = ${m.sujeto} order by 1`;
    const antes = await condicion();
    expect(antes).toEqual([{ desde: HOY }]);
    const r = await reiniciar(tx);
    const fecha = '2026-06-01';
    const hacer = (operacion: string, datos: object) => pedir(tx, m.ana, operacion, datos);
    await hacer('fijar_fecha_arranque', { libro_id: r.libro, fecha_arranque: fecha, confirma_condicion_desde_arranque: true });
    expect(await condicion(), 'condición fiscal').toEqual(antes);
    await hacer('guardar_stock_inicial', { libro_id: r.libro, modo: 'total', total_centavos: $(7_000) });
    await hacer('abrir_libro', { libro_id: r.libro, fecha_arranque: fecha, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(50_000) }],
      otras: [{ cuenta_codigo: '1.1.03.01.50', centavos: $(2_000) }, { cuenta_codigo: '2.1.01.01.50', centavos: $(3_000) }, { cuenta_codigo: '1.1.06.50', centavos: $(4_000) }] });
    const saldo = async (clave: string) => (await tx<{ s: string }[]>`select coalesce(sum(debe - haber), 0)::text as s from public.renglones where cuenta_id = ${await cuentaDe(tx, r.libro, clave)}`)[0].s;
    expect([await saldo('Hotel Norte'), await saldo('Molino Sur'), await saldo('Stock - Café'), await saldo('mercaderias')]).toEqual([$(2_000), `-${$(3_000)}`, $(4_000), $(7_000)]);
    await hacer('registrar_operacion_vinculada', { tipo: 'retiro', negocio_libro_id: r.libro, cuenta_negocio_id: await cuentaDe(tx, r.libro, CAJA), fecha: HOY, monto_centavos: $(1_000),
      cuenta_personal_id: await cuentaDe(tx, m.personal, 'efectivo_personal'), monto_ganancia_centavos: '0', monto_devolucion_centavos: $(1_000) });
    expect(await tx`select count(*)::int as n from public.cuentas where negocio_id = ${r.sujeto} and activa`).not.toEqual([{ n: 0 }]);
    expect(await tx`select count(*)::int as n from public.cuentas where negocio_id = ${m.sujeto} and activa`).toEqual([{ n: 0 }]);
  };
  await falsoSin(reabrir, (tx) => cambiar(tx, COMANDO, 'v_libro.mp_destino, v_libro.sin_inscripcion_previa)', 'v_libro.mp_destino, false)'), /condición fiscal/);
});

test('los clientes y proveedores con cobros, pagos y compras sin pagar arrancan en $ 0, y nada de eso se copia ni se puede repetir', async () => {
  const comprobar = async (tx: Bd) => {
    const mover = (libro: string, tercero: string, tipo_movimiento: string, cuenta_id: string, pesos: number, clave?: string) => pedir(tx, m.ana, 'registrar_movimiento_tercero',
      { libro_id: libro, tercero_id: tercero, tipo_movimiento, cuenta_id, fecha: HOY, importe_centavos: $(pesos) }, clave);
    const fichas = (libro: string) => tx<{ id: string; nombre: string; saldo: string; movimientos: number }[]>`select t.id, t.nombre, coalesce(sum(r.debe - r.haber), 0)::text as saldo, count(r.*)::int as movimientos
      from public.terceros t left join public.renglones r on r.cuenta_id = t.cuenta_id where t.libro_id = ${libro} and t.activa group by t.id order by t.nombre`;
    const resumen = async (libro: string) => (await fichas(libro)).map(({ nombre, saldo, movimientos }) => ({ nombre, saldo, movimientos }));
    const [hotel, molino] = await fichas(m.libro);
    const caja = (await cuentaDe(tx, m.libro, CAJA_ADMIN))!, compra = (await cuentaDe(tx, m.libro, 'Compra de café'))!;
    await pedir(tx, m.ana, 'registrar_asiento', { libro_id: m.libro, fecha: HOY, tipo: 'manual', motivo: 'Venta fiada inventada',
      renglones: [{ cuenta_id: await cuentaDe(tx, m.libro, 'Hotel Norte'), debe: $(900) }, { cuenta_id: await cuentaDe(tx, m.libro, VENTAS), haber: $(900) }] });
    const clave = randomUUID();
    await mover(m.libro, hotel.id, 'cobro', caja, 400, clave);
    await mover(m.libro, molino.id, 'compra_sin_pagar', compra, 700);
    await mover(m.libro, molino.id, 'pago', caja, 200);
    const viejas = [{ nombre: 'Hotel Norte', saldo: $(500), movimientos: 2 }, { nombre: 'Molino Sur', saldo: `-${$(500)}`, movimientos: 2 }];
    expect(await resumen(m.libro)).toEqual(viejas);

    const r = await reiniciar(tx);
    expect(await resumen(r.libro), 'fichas en cero').toEqual(viejas.map(({ nombre }) => ({ nombre, saldo: '0', movimientos: 0 })));
    expect(await tx`select 1 from public.asientos where libro_id = ${r.libro}`).toHaveLength(0);
    expect(await resumen(m.libro), 'lo archivado queda igual').toEqual(viejas);
    // Repetir el cobro viejo, o cargar uno nuevo mezclando las dos empresas, no escribe nada en ninguna.
    const [hotelNuevo, molinoNuevo] = await fichas(r.libro), cajaNueva = (await cuentaDe(tx, r.libro, CAJA_ADMIN))!;
    await expect(tx.savepoint((sp) => pedir(sp as Bd, m.ana, 'registrar_movimiento_tercero', { libro_id: m.libro, tercero_id: hotel.id, tipo_movimiento: 'cobro', cuenta_id: caja, fecha: HOY, importe_centavos: $(400) }, clave)))
      .rejects.toMatchObject({ code: '42501' });
    for (const [tercero, cuenta, code] of [[molino.id, await cuentaDe(tx, r.libro, 'Compra de café'), 'P0002'], [molinoNuevo.id, compra, 'FZ400']] as const) {
      await expect(tx.savepoint((sp) => pedir(sp as Bd, m.ana, 'registrar_movimiento_tercero', { libro_id: r.libro, tercero_id: tercero, tipo_movimiento: 'compra_sin_pagar', cuenta_id: cuenta, fecha: HOY, importe_centavos: $(1) })))
        .rejects.toMatchObject({ code });
    }
    // La ficha nueva no arrastra la deuda vieja: cobrar sin nada pendiente pide confirmar el exceso.
    await expect(tx.savepoint((sp) => pedir(sp as Bd, m.ana, 'registrar_movimiento_tercero', { libro_id: r.libro, tercero_id: hotelNuevo.id, tipo_movimiento: 'cobro', cuenta_id: cajaNueva, fecha: HOY, importe_centavos: $(1) })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'tercero_exceso_sin_confirmar' });
    expect(await mover(r.libro, molinoNuevo.id, 'compra_sin_pagar', (await cuentaDe(tx, r.libro, 'Compra de café'))!, 300)).toMatchObject({ saldo_centavos: `-${$(300)}` });
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, CLONAR, '  insert into public.cuentas_uso_mixto', `  perform finperz_privado.registrar_asiento(p_libro_nuevo, finperz_privado.hoy_en_argentina(), 'manual', 'Saldo arrastrado', jsonb_build_array(
      jsonb_build_object('cuenta_id', finperz_privado.id_clonado(t.cuenta_id, p_libro_nuevo), 'debe', '50000'),
      jsonb_build_object('cuenta_id', (select id from public.cuentas where libro_id = p_libro_nuevo and codigo = '${VENTAS}'), 'haber', '50000')), 'persona', 'app')
    from public.terceros t where t.libro_id = p_libro and t.nombre = 'Hotel Norte';
  insert into public.cuentas_uso_mixto`), /fichas en cero/);
});

test('la consulta previa dice qué se conserva y qué queda por completar, con nombre y sin cambiar nada: coincide con lo que después pasa', async () => {
  const comprobar = async (tx: Bd) => {
    // Quedan como grupo la cuenta de la billetera, la de uso mixto (que también usa un medio) y la compra habitual.
    await agruparBilletera(tx);
    await tx`set local session_replication_role = replica`;
    await tx`update public.terceros set cuenta_compra_habitual_id = ${await cuentaDe(tx, m.libro, '5.1')} where libro_id = ${m.libro} and nombre = 'Molino Sur'`;
    await tx`update public.cuentas_uso_mixto set cuenta_id = ${await cuentaDe(tx, m.libro, '1.1.01.03')} where sujeto_id = ${m.sujeto} and nombre = 'Banco Inventado'`;
    await tx`update public.medios_pago set cuenta_id = ${await cuentaDe(tx, m.libro, '1.1.01.03')} where libro_id = ${m.libro} and nombre = 'Transferencia inventada'`;
    await tx`set local session_replication_role = origin`;
    const antes = await escrituras(tx);
    const previa = await previaDe(tx);
    expect(await escrituras(tx)).toBe(antes);
    expect(previa.aviso_mis_finanzas).toMatch(/caja personal/);
    const medios = await tx<{ nombre: string }[]>`select nombre from public.medios_pago where libro_id = ${m.libro} and estado = 'pendiente'`;
    expect(previa.por_completar).toMatchObject({ billeteras: { cantidad: 1, nombres: ['Mercado Pago inventado'] }, compra_habitual: { cantidad: 1, nombres: ['Molino Sur'] },
      uso_mixto: { cantidad: 2, nombres: ['Banco Inventado', 'Tarjeta inventada'] }, reglas_sin_destino: { cantidad: 1, nombres: ['directo a stock'] },
      reglas_desactivadas: { cantidad: 1, nombres: ['regla vieja'] }, cuentas_provisorias: { cantidad: 0, nombres: [] }, medios_pago: { cantidad: medios.length + 1 } });

    const r = await reiniciar(tx);
    const [real] = await tx`select (select count(*)::int from public.cuentas where libro_id = ${r.libro}) as cuentas, (select count(*)::int from public.reglas where libro_id = ${r.libro}) as reglas_activas,
      (select count(*)::int from public.productos where libro_id = ${r.libro}) as productos, (select count(*)::int from public.terceros where libro_id = ${r.libro}) as terceros, 2 as otras_personas`;
    expect(previa.se_conserva).toEqual(real);
    // Lo anunciado es exactamente lo que falta en la empresa nueva.
    const faltan = async (consulta: Promise<Fila[]>) => (await consulta).map((x) => x.nombre as string).sort();
    const orden = (grupo: keyof Previa['por_completar']) => [...previa.por_completar[grupo].nombres].sort();
    expect(await faltan(tx`select nombre from public.medios_pago where libro_id = ${r.libro} and estado = 'pendiente'`)).toEqual(orden('medios_pago'));
    expect(await faltan(tx`select nombre from public.cuentas_uso_mixto where sujeto_id = ${r.sujeto} and cuenta_id is null`)).toEqual(orden('uso_mixto'));
    expect(await faltan(tx`select nombre from public.billeteras_mp where libro_id = ${m.libro} except select nombre from public.billeteras_mp where libro_id = ${r.libro}`)).toEqual(orden('billeteras'));
    expect(await faltan(tx`select v.nombre from public.terceros v join public.terceros n on n.cuenta_id = finperz_privado.id_clonado(v.cuenta_id, ${r.libro})
      where v.cuenta_compra_habitual_id is not null and n.cuenta_compra_habitual_id is null`)).toEqual(orden('compra_habitual'));
    expect(await faltan(tx`select patron as nombre from public.reglas where libro_id = ${m.libro} except select patron from public.reglas where libro_id = ${r.libro}`))
      .toEqual([...orden('reglas_sin_destino'), ...orden('reglas_desactivadas')].sort());
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, 'finperz_privado.por_completar_en_reinicio(uuid,uuid)', "estado = 'pendiente' or", 'false or'), /match/);
});

test('las propuestas pendientes de «Mis finanzas» de esa empresa se descartan, y las otras no', async () => {
  const comprobar = async (tx: Bd) => {
    await pedir(tx, m.bruno, 'registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: m.libro, cuenta_negocio_id: await cuentaDe(tx, m.libro, CAJA), fecha: HOY, monto_centavos: $(1_000) });
    const [{ id }] = await tx<{ id: string }[]>`insert into public.propuestas_personales (libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos, estado, creada_por, actor_tipo)
      select libro_id, origen, 'Otra inventada', fecha, 'gasto', 100, 'pendiente', creada_por, actor_tipo from public.propuestas_personales where estado = 'pendiente' and libro_id = ${m.personal} returning id`;
    expect((await previaDe(tx)).mis_finanzas.propuestas_a_descartar).toBe(1);
    expect(await reiniciar(tx)).toMatchObject({ modo: 'movimientos', propuestas_descartadas: 1 });
    expect(await tx`select id = ${id} as otra, estado, confirmada_por from public.propuestas_personales where libro_id = ${m.personal} order by 1`)
      .toEqual([{ otra: false, estado: 'descartada', confirmada_por: m.ana.id }, { otra: true, estado: 'pendiente', confirmada_por: null }]);
  };
  await falsoSin(comprobar, (tx) => cambiar(tx, REVISAR, "where pr.estado = 'pendiente' and (", "where false and ("), /to be 1/);
});
