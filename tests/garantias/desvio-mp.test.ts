// R1-B2 (#84): desvío Fudo-cobradores. Reporte de ventas de Mercado Pago como gestor de cobros (sin asientos)
// y aviso por día y billetera contra Fudo y el arqueo (spec v4, criterios 1-14 y casos A-M).
// Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as aprobar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as registrarArqueo } from '../../apps/web/app/api/v1/libros/[id]/arqueos/route';
import { POST as registrarAsiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { GET as desvios } from '../../apps/web/app/api/v1/libros/[id]/desvios-mp/route';
import { PUT as fijarArranque } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { GET as listarVentas, POST as importarVentas } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/ventas/route';
import { POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { PATCH as cambiarLlave } from '../../apps/web/app/api/v1/libros/[id]/llave-ia/route';
import { PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { PUT as fijarTolerancia } from '../../apps/web/app/api/v1/libros/[id]/tolerancia-desvio-mp/route';
import { POST as confirmarResumenFudo } from '../../apps/web/app/api/v1/libros/[id]/ventas-fudo/resumen/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { CLAVES_OBLIGATORIAS_VENTAS_MP } from '../../packages/importadores/src/mercado-pago/leer-ventas-mp';
import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

const estructuraBase = {
  locales: { cantidad: 1, detalle: [] },
  punto_venta: 'fudo',
  quiere_probar_punto_venta: false,
  bancos: ['Banco Norte Ejemplo'],
  billeteras: ['Mercado Pago'],
  billeteras_proveedor: { 'Mercado Pago': 'mercado_pago' },
  tarjetas: [],
  cobros: ['efectivo', 'transferencia', 'mercado_pago_qr', 'mercado_pago_point'],
  ecommerce: [],
  delivery: [],
};

// Encabezados del reporte de ventas de MP: «Etiqueta (clave)». Se leen por la clave entre paréntesis.
const ETIQUETAS: Record<string, string> = {
  date_created: 'Fecha de compra (date_created)',
  date_approved: 'Fecha de acreditación (date_approved)',
  date_released: 'Fecha de liberación (date_released)',
  counterpart_email: 'E-mail de la contraparte (counterpart_email)',
  buyer_document: 'Documento de la contraparte (buyer_document)',
  operation_id: 'Número de operación (operation_id)',
  status: 'Estado de la operación (status)',
  operation_type: 'Tipo de operación (operation_type)',
  transaction_amount: 'Valor del producto (transaction_amount)',
  mercadopago_fee: 'Tarifa de Mercado Pago (mercadopago_fee)',
  net_received_amount: 'Monto recibido (net_received_amount)',
  amount_refunded: 'Monto devuelto (amount_refunded)',
  financing_fee: 'Costo de financiación (financing_fee)',
  buyer_address: 'Domicilio (buyer_address)',
  bin: 'BIN (bin)',
  last_four_digits: 'Últimos 4 dígitos (last_four_digits)',
};

// Datos personales inventados: nunca tienen que llegar a la base (criterio 4).
// bin y last_four_digits llevan letras fuera de a-f para que no puedan coincidir con un UUID hexadecimal (#114).
const PERSONALES = {
  counterpart_email: 'comprador.inventado@example.com',
  buyer_document: 'DOC-INVENTADO-4455',
  buyer_address: 'Calle Inventada 742, Ciudad Ejemplo',
  bin: '777999-Z',
  last_four_digits: '8642-Z',
};

type Pago = {
  op: string;
  creada: string;
  bruto: string;
  estado?: string;
  aprobada?: string | null;
  neto?: string;
  comision?: string;
  devuelto?: string;
};

function valorDe(pago: Pago, clave: string) {
  const estado = pago.estado ?? 'approved';
  switch (clave) {
    case 'date_created': return pago.creada;
    case 'date_approved': return pago.aprobada === undefined ? (['approved', 'refunded'].includes(estado) ? pago.creada : '') : pago.aprobada ?? '';
    case 'date_released': return '';
    case 'operation_id': return pago.op;
    case 'status': return estado;
    case 'operation_type': return 'regular_payment';
    case 'transaction_amount': return pago.bruto;
    case 'mercadopago_fee': return pago.comision ?? '0';
    case 'net_received_amount': return pago.neto ?? pago.bruto;
    case 'amount_refunded': return pago.devuelto ?? '0';
    case 'financing_fee': return '0';
    default: return PERSONALES[clave as keyof typeof PERSONALES] ?? '';
  }
}

function csvVentas(pagos: Pago[], opciones: { orden?: string[]; etiquetas?: Record<string, string>; sin?: string } = {}) {
  const claves = (opciones.orden ?? Object.keys(ETIQUETAS)).filter((c) => c !== opciones.sin);
  const etiquetas = { ...ETIQUETAS, ...opciones.etiquetas };
  const filas = [
    [...claves.map((c) => etiquetas[c]), 'Validación', 'Validación'],
    ...pagos.map((p) => [...claves.map((c) => valorDe(p, c)), 'OK', 'Revisar']),
  ];
  return filas.map((f) => f.join(';')).join('\n');
}

type Libro = { persona: Sesion; sujeto: string; libro: string };
type Cobros = Libro & { caja: string; ventas: string; billetera: string; acreditar: string; disponible: string };

async function libroB2(arranque = '2026-11-01'): Promise<Libro> {
  const persona = await entrar(`b2-${randomUUID()}@example.com`, true);
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', { lleva_finanzas_personales: false })), 200);
  const { sujeto_id: sujeto, libro_id: libro } = await conEstado(negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Negocio Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  await conEstado(guardarEstructura(solicitud(persona.token, `/sujetos/${sujeto}/estructura`, 'PUT', { estructura: estructuraBase }), contexto(sujeto)), 200);
  await conEstado(guardarMapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', {}), contexto(libro)), 200);
  await conEstado(fijarArranque(solicitud(persona.token, `/libros/${libro}/fecha-arranque`, 'PUT', { fecha_arranque: arranque }), contexto(libro)), 200);
  return { persona, sujeto: sujeto as string, libro: libro as string };
}

async function cuentaDe(n: Libro, codigo: string) {
  const lista = await conEstado(listarCuentas(solicitud(n.persona.token, `/libros/${n.libro}/cuentas`), contexto(n.libro)), 200);
  const encontrada = lista.find((c: { codigo: string }) => c.codigo === codigo);
  expect(encontrada, `cuenta ${codigo}`).toBeDefined();
  return encontrada.id as string;
}

async function altaBilletera(n: Libro, nombre: string) {
  const par = await conEstado(altaPorTipo(solicitud(n.persona.token, `/libros/${n.libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre, moneda: 'ARS', cobra_qr_point: true,
  }), contexto(n.libro)), 201);
  return { billetera: par.billetera_mp.id as string, acreditar: par.cuenta_acreditar.id as string, disponible: par.cuenta_disponible.id as string };
}

async function medio(n: Libro, nombre: string, cuenta: string) {
  await conEstado(configurarMedio(solicitud(n.persona.token, `/libros/${n.libro}/medios-pago`, 'PUT', {
    nombre, tipo_destino: 'cuenta', cuenta_id: cuenta, canal: 'salon',
  }), contexto(n.libro)), 200);
}

// Billetera MP con «Mercado Pago QR» a la cuenta a acreditar y «Transferencia MP» a la disponible (caso F).
async function cobros(n: Libro, semillaCaja = false): Promise<Cobros> {
  const caja = await cuentaDe(n, '1.1.01.01');
  const ventas = await cuentaDe(n, '4.1.01');
  const par = await altaBilletera(n, 'MP Cobros Ejemplo');
  await medio(n, 'Efectivo', caja);
  await medio(n, 'Mercado Pago QR', par.acreditar);
  await medio(n, 'Transferencia MP', par.disponible);
  if (semillaCaja) {
    await conEstado(registrarAsiento(solicitud(n.persona.token, `/libros/${n.libro}/asientos`, 'POST', {
      fecha: '2026-11-01', tipo: 'manual', motivo: 'Fondo de caja inicial ejemplo',
      renglones: [{ cuenta_id: caja, debe: '100000' }, { cuenta_id: ventas, haber: '100000' }],
    }), contexto(n.libro)), 201);
  }
  return { ...n, ...par, caja, ventas };
}

async function cuentaDelivery(n: Libro) {
  const id = await conPostgres(async (bd) => {
    await bd`select finperz_privado.asegurar_cuenta_cobro(${n.libro}::uuid, 'mercado_pago_delivery')`;
    return (await bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${n.libro} and rol = 'mp_delivery_a_acreditar'`)[0].id;
  });
  await conEstado(configurarMedio(solicitud(n.persona.token, `/libros/${n.libro}/medios-pago`, 'PUT', {
    nombre: 'Mercado Pago Delivery', tipo_destino: 'cuenta', cuenta_id: id, canal: 'delivery',
  }), contexto(n.libro)), 200);
  return id;
}

async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

type VentaFudo = { fecha: string; venta: string; importe: string; medio?: string; propina?: string };

async function importarFudo(n: Libro, ventas: VentaFudo[], digito: string) {
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: n.libro, formato: 'fudo_ventas', nombre_archivo: `ventas-fudo-${digito}.xlsx`, huella: digito.repeat(64),
      filas: ventas.map((v, i) => ({
        linea: i + 2, fecha: v.fecha, concepto: `Venta ${v.venta}`, sentido: 'entrada', importe: v.importe,
        propina: v.propina ?? '0', medio_pago: v.medio ?? 'Mercado Pago QR', tipo_movimiento: 'venta', venta_id: v.venta,
        canal_origen: null, detalle: {}, requiere_ia: false,
      })),
    });
  }));
}

const resumen = (n: Libro, fecha: string, extra: object = {}, estado = 200) => conEstado(confirmarResumenFudo(
  solicitud(n.persona.token, `/libros/${n.libro}/ventas-fudo/resumen`, 'POST', { fecha, ...extra }), contexto(n.libro)), estado);

// Arqueo con la diferencia pedida (contado − saldo de caja del libro a esa fecha).
async function arquear(n: Cobros, fecha: string, diferencia: bigint) {
  const [{ saldo }] = await conPostgres((bd) => bd<{ saldo: string }[]>`
    select coalesce(sum(r.debe - r.haber), 0)::text as saldo from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = ${n.caja} and a.libro_id = ${n.libro} and a.fecha <= ${fecha}::date`);
  const arqueo = await conEstado(registrarArqueo(solicitud(n.persona.token, `/libros/${n.libro}/arqueos`, 'POST', {
    fecha, saldo_contado_centavos: (BigInt(saldo) + diferencia).toString(), motivo: 'Diferencia de arqueo de ejemplo',
  }), contexto(n.libro)), 201);
  expect(arqueo.diferencia_centavos).toBe(diferencia.toString());
}

const importarMp = (n: Cobros, contenido: string, estado = 201, billetera = n.billetera) => conEstado(importarVentas(
  solicitud(n.persona.token, `/libros/${n.libro}/importaciones/mercado-pago/ventas`, 'POST', {
    billetera_id: billetera, nombre_archivo: 'ventas-mp-ejemplo.csv', contenido,
  }), contexto(n.libro)), estado);

const importarMovs = (n: Cobros, contenido: string) => conEstado(importarMovimientos(
  solicitud(n.persona.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
    billetera_id: n.billetera, nombre_archivo: 'movimientos-355.csv', contenido,
  }), contexto(n.libro)), 201);

const ventasGuardadas = async (n: Libro) =>
  conEstado(listarVentas(solicitud(n.persona.token, `/libros/${n.libro}/importaciones/mercado-pago/ventas`), contexto(n.libro)), 200);

type Aviso = { fecha: string; billetera_id: string; billetera: string; canal: string; resultado: string; mensaje: string; monto_centavos: string; detalle: Record<string, unknown> };
type Desvio = { tolerancia_centavos: string; avisos: Aviso[]; sin_aviso: { fecha: string; billetera_id: string; billetera: string; canal: string; detalle: Record<string, unknown> }[] };

const consultar = async (n: Libro, mes = '2026-11', billetera?: string): Promise<Desvio> => conEstado(desvios(
  solicitud(n.persona.token, `/libros/${n.libro}/desvios-mp?mes=${mes}${billetera ? `&billetera_id=${billetera}` : ''}`), contexto(n.libro)), 200);

async function consultarEnSql(tx: TransaccionPrueba, n: Libro, mes = '2026-11'): Promise<Desvio> {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ desvio }] = await tx<{ desvio: Desvio }[]>`select public.consultar_desvio_mp(${n.libro}::uuid, ${`${mes}-01`}::date, null) as desvio`;
  return desvio;
}

const resultados = (d: Desvio) => Object.fromEntries([
  ...d.avisos.map((a) => [`${a.fecha}`, `${a.resultado}:${a.monto_centavos}`]),
  ...d.sin_aviso.map((s) => [`${s.fecha}`, 'sin_aviso']),
]);

async function llamarMcp(token: string, sujeto: string, name: string, datos: object, escritura = false) {
  const respuesta = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {
      sujeto_id: sujeto, datos, ...(escritura && { clave_idempotencia: randomUUID() }),
    } } }),
  }));
  return (await respuesta.json()).result?.structuredContent;
}

beforeAll(() => prepararMotor());
afterAll(() => liberarMotor());

test('R1-B2 criterios 1-6, 8 y 9 · importación por clave sin datos personales, importes, reimportación, aislamiento y tolerancia', async () => {
  const n = await cobros(await libroB2());
  const seis: Pago[] = [
    { op: 'MP-B2-1', creada: '2026-11-03T10:00:00.000-03:00', bruto: '1.234,56', comision: '50,00', neto: '1.150,00' },
    { op: 'MP-B2-2', creada: '2026-11-03T11:00:00.000-03:00', bruto: '2.000,00' },
    { op: 'MP-B2-3', creada: '2026-11-04T12:00:00.000-03:00', bruto: '3.000,00' },
    { op: 'MP-B2-4', creada: '2026-11-04T13:00:00.000-03:00', bruto: '4.000,00' },
    { op: 'MP-B2-5', creada: '2026-11-05T14:00:00.000-03:00', bruto: '500,00', estado: 'rejected' },
    { op: 'MP-B2-6', creada: '2026-11-05T15:00:00.000-03:00', bruto: '600,00', estado: 'pending' },
  ];

  // Criterio 3: falta una clave obligatoria -> 400, una prueba por clave, sin filas.
  expect([...CLAVES_OBLIGATORIAS_VENTAS_MP].sort()).toEqual(['date_created', 'operation_id', 'status', 'transaction_amount']);
  for (const clave of CLAVES_OBLIGATORIAS_VENTAS_MP) {
    const error = await importarMp(n, csvVentas(seis, { sin: clave }), 400);
    expect(JSON.stringify(error), clave).toContain(clave);
  }
  // Criterio 5: formato ambiguo -> 400.
  await importarMp(n, csvVentas([{ ...seis[0], bruto: '1,234.56' }]), 400);
  expect(await ventasGuardadas(n)).toHaveLength(0);

  // Criterio 1: 6 pagos (4 aprobados, 1 rechazado, 1 pendiente) -> 6 filas.
  const primera = await importarMp(n, csvVentas(seis));
  expect(primera).toMatchObject({ insertadas: 6, actualizadas: 0, repetida: false, dias_rechazados: [] });
  const filas = await ventasGuardadas(n);
  expect(filas.map((f: { operacion_id: string; estado: string }) => [f.operacion_id, f.estado])).toEqual([
    ['MP-B2-1', 'approved'], ['MP-B2-2', 'approved'], ['MP-B2-3', 'approved'], ['MP-B2-4', 'approved'],
    ['MP-B2-5', 'rejected'], ['MP-B2-6', 'pending'],
  ]);
  // Criterio 5: «1.234,56» -> 123456 y el neto queda como viene (no se recalcula bruto − comisión).
  expect(filas[0]).toMatchObject({
    bruto_centavos: '123456', comision_centavos: '5000', neto_centavos: '115000', dia: '2026-11-03', billetera_mp_id: n.billetera,
  });
  expect(filas[4].aprobada_en).toBeNull();

  // Criterio 4: ningún dato personal inventado queda en la tabla, la auditoría, la importación ni la clave de idempotencia.
  const buscarPersonales = async (bd: TransaccionPrueba) => {
    const patrones = Object.values(PERSONALES).map((v) => `%${v}%`);
    const [conteo] = await bd<{ tabla: string; auditoria: string; importaciones: string; claves: string }[]>`
      select
        (select count(*) from public.ventas_pasarela v where v.libro_id = ${n.libro} and v::text like any(${patrones}))::text as tabla,
        (select count(*) from public.auditoria a where a.sujeto_id = ${n.sujeto} and a.detalle::text like any(${patrones}))::text as auditoria,
        (select count(*) from public.importaciones i where i.libro_id = ${n.libro} and i::text like any(${patrones}))::text as importaciones,
        (select count(*) from finperz_privado.claves_idempotencia c where c.usuario_id = ${n.persona.id} and c::text like any(${patrones}))::text as claves`;
    expect(conteo).toEqual({ tabla: '0', auditoria: '0', importaciones: '0', claves: '0' });
  };
  await conPostgres((bd) => buscarPersonales(bd as unknown as TransaccionPrueba));
  // En la base, un campo personal se rechaza aunque no venga del lector; control negativo con el filtro quitado.
  const filaSql = {
    linea: 2, operacion_id: 'MP-B2-SQL', creada_en: '2026-11-06T10:00:00-03:00', aprobada_en: null, liberada_en: null,
    estado: 'pending', tipo_operacion: null, bruto_centavos: '100', comision_centavos: null, financiacion_centavos: null,
    neto_centavos: null, devuelto_centavos: null, contracargo_id: null, tipo_pago: null, sub_unidad: null, local_id: null, caja_id: null,
  };
  const datosSql = (fila: object, huella = 'd') => ({
    libro_id: n.libro, billetera_id: n.billetera, nombre_archivo: 'sql.csv', huella: huella.repeat(64), filas: [fila],
  });
  const comprobarFiltroPersonal = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_ventas_mp', datosSql({ ...filaSql, counterpart_email: PERSONALES.counterpart_email }))))
      .rejects.toMatchObject({ code: 'FZ400', constraint_name: 'ventas_pasarela_sin_datos_personales' });
    await tx`reset role`;
    await buscarPersonales(tx);
  };
  await enTransaccionDePrueba(comprobarFiltroPersonal);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_ventas_mp(uuid,jsonb)', '  if v_clave_extra is not null then', '  if false then');
    await expect(comprobarFiltroPersonal(tx)).rejects.toThrow(/promise resolved/);
  });

  // Criterio 6: reimportar el mismo archivo no agrega filas ni auditoría.
  const auditorias = async () => Number((await conPostgres((bd) => bd<{ c: string }[]>`
    select count(*)::text as c from public.auditoria where sujeto_id = ${n.sujeto} and accion = 'importar_ventas_mp'`))[0].c);
  expect(await auditorias()).toBe(1);
  expect(await importarMp(n, csvVentas(seis))).toMatchObject({ insertadas: 0, actualizadas: 0, repetida: true });
  expect(await ventasGuardadas(n)).toEqual(filas);
  expect(await auditorias()).toBe(1);
  // El pendiente ahora aprobado: solo cambia ese estado y se suma una auditoría.
  const aprobado = seis.map((p) => (p.op === 'MP-B2-6' ? { ...p, estado: 'approved', aprobada: '2026-11-06T09:00:00.000-03:00' } : p));
  const segunda = await importarMp(n, csvVentas(aprobado));
  expect(segunda).toMatchObject({
    insertadas: 0, actualizadas: 1, sin_cambios: 5, repetida: false,
    cambios: [{ operacion_id: 'MP-B2-6', estado_anterior: 'pending', estado_nuevo: 'approved' }],
  });
  const despues = await ventasGuardadas(n);
  expect(despues.slice(0, 5)).toEqual(filas.slice(0, 5));
  expect(despues[5]).toMatchObject({ ...filas[5], estado: 'approved', aprobada_en: expect.any(String), actualizada_por_importacion_id: segunda.id });
  expect(await auditorias()).toBe(2);
  // Control negativo: sin la unicidad por operación, la misma operación se duplica.
  const comprobarSinDuplicar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_ventas_mp', datosSql({ ...filaSql, operacion_id: 'MP-B2-5', creada_en: '2026-11-05T14:00:00-03:00', bruto_centavos: '50000', estado: 'cancelled' }, 'e'));
    expect(await tx`select id from public.ventas_pasarela where libro_id = ${n.libro} and operacion_id = 'MP-B2-5'`).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarSinDuplicar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.ventas_pasarela drop constraint ventas_pasarela_operacion_unica`;
    await cambiarFuncion(tx, 'finperz_privado.importar_ventas_mp(uuid,jsonb)',
      '    on conflict on constraint ventas_pasarela_operacion_unica do nothing\n', '');
    await expect(comprobarSinDuplicar(tx)).rejects.toThrow(/to have a length of 1/);
  });

  // Criterio 8: otro usuario no ve las filas.
  const otro = await entrar(`b2-otro-${randomUUID()}@example.com`, true);
  await conEstado(listarVentas(solicitud(otro.token, `/libros/${n.libro}/importaciones/mercado-pago/ventas`), contexto(n.libro)), 404);
  await conEstado(desvios(solicitud(otro.token, `/libros/${n.libro}/desvios-mp?mes=2026-11`), contexto(n.libro)), 404);
  const comprobarAislamiento = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, otro.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select id from public.ventas_pasarela where libro_id = ${n.libro}`).toHaveLength(0);
  };
  await enTransaccionDePrueba(comprobarAislamiento);
  await enTransaccionDePrueba(async (tx) => {
    await tx`create policy prueba_abierta on public.ventas_pasarela for select to authenticated using (true)`;
    await expect(comprobarAislamiento(tx)).rejects.toThrow(/to have a length of/);
  });
  // authenticated no inserta, no actualiza ni borra (solo escribe la función del comando).
  const comprobarSinEscritura = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`insert into public.ventas_pasarela
      (libro_id, pasarela, billetera_mp_id, cuenta_acreditar_id, importacion_id, operacion_id, creada_en, estado, bruto_centavos)
      values (${n.libro}, 'mercado_pago', ${n.billetera}, ${n.acreditar}, ${primera.id}, 'MP-B2-DIRECTA', now(), 'approved', 1)`))
      .rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => sp`update public.ventas_pasarela set estado = 'approved' where libro_id = ${n.libro}`))
      .rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => sp`delete from public.ventas_pasarela where libro_id = ${n.libro}`))
      .rejects.toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(comprobarSinEscritura);
  await enTransaccionDePrueba(async (tx) => {
    await tx`grant insert, update, delete on public.ventas_pasarela to authenticated`;
    await tx`create policy prueba_escritura on public.ventas_pasarela for all to authenticated using (true) with check (true)`;
    await expect(comprobarSinEscritura(tx)).rejects.toThrow(/promise resolved/);
  });

  // Criterio 9: la tolerancia arranca en 0; una persona la cambia en pesos y queda auditada.
  expect((await consultar(n)).tolerancia_centavos).toBe('0');
  const tolerancia = (pesos: string, estado = 200) => conEstado(fijarTolerancia(
    solicitud(n.persona.token, `/libros/${n.libro}/tolerancia-desvio-mp`, 'PUT', { tolerancia_pesos: pesos }), contexto(n.libro)), estado);
  await tolerancia('-5', 400);
  await tolerancia('1.5', 400);
  expect(await tolerancia('500')).toMatchObject({ tolerancia_centavos: '50000', anterior_centavos: '0' });
  expect((await consultar(n)).tolerancia_centavos).toBe('50000');
  await conPostgres(async (bd) => {
    expect([...await bd`select actor_id, actor_tipo, canal, detalle->>'anterior_centavos' as anterior, detalle->>'nueva_centavos' as nueva
      from public.auditoria where sujeto_id = ${n.sujeto} and accion = 'fijar_tolerancia_desvio_mp'`])
      .toEqual([{ actor_id: n.persona.id, actor_tipo: 'persona', canal: 'api', anterior: '0', nueva: '50000' }]);
  });
  const comprobarAuditoriaTolerancia = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'fijar_tolerancia_desvio_mp', { libro_id: n.libro, tolerancia_centavos: '70000' });
    expect(await tx`select id from public.auditoria where sujeto_id = ${n.sujeto}
      and accion = 'fijar_tolerancia_desvio_mp' and detalle->>'nueva_centavos' = '70000'`).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAuditoriaTolerancia);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.fijar_tolerancia_desvio_mp(uuid,jsonb)',
      "perform finperz_privado.auditar(v_libro.sujeto_id, 'fijar_tolerancia_desvio_mp', jsonb_build_object(",
      'perform coalesce(jsonb_build_object(');
    await expect(comprobarAuditoriaTolerancia(tx)).rejects.toThrow(/to have a length of 1/);
  });

  // Criterios 8 y 9: la IA, aun con la llave encendida, no importa ni cambia la tolerancia (403 / 42501).
  const { id: credId, token: iaToken } = await conEstado(credencial(solicitud(n.persona.token, `/sujetos/${n.sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente B2', segundo_factor: n.persona.segundoFactor(),
  }), contexto(n.sujeto)), 201);
  await conEstado(cambiarLlave(solicitud(n.persona.token, `/libros/${n.libro}/llave-ia`, 'PATCH', { modo: 'reglas_aprobadas' }), contexto(n.libro)), 200);
  expect(await llamarMcp(iaToken, n.sujeto, 'importar_ventas_mp', {
    libro_id: n.libro, billetera_id: n.billetera, nombre_archivo: 'ia.csv', contenido: csvVentas([{ ...seis[0], op: 'MP-B2-IA' }]),
  }, true)).toMatchObject({ estado: 403 });
  expect(await llamarMcp(iaToken, n.sujeto, 'fijar_tolerancia_desvio_mp', { libro_id: n.libro, tolerancia_pesos: '0' }, true))
    .toMatchObject({ estado: 403 });
  expect((await consultar(n)).tolerancia_centavos).toBe('50000');
  expect(await ventasGuardadas(n)).toHaveLength(6);

  const comprobarIa = async (tx: TransaccionPrueba, constraint?: { importar: string; tolerancia: string }) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credId });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_ventas_mp', datosSql({ ...filaSql, operacion_id: 'MP-B2-IA' }, 'f'))))
      .rejects.toMatchObject({ code: '42501', ...(constraint && { constraint_name: constraint.importar }) });
    await expect(tx.savepoint((sp) => enSql(sp, 'fijar_tolerancia_desvio_mp', { libro_id: n.libro, tolerancia_centavos: '0' })))
      .rejects.toMatchObject({ code: '42501', ...(constraint && { constraint_name: constraint.tolerancia }) });
  };
  const abrirDespachador = (tx: TransaccionPrueba) => cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
    "if p_operacion not in ('proponer_equivalencia', ",
    "if p_operacion not in ('importar_ventas_mp', 'fijar_tolerancia_desvio_mp', 'proponer_equivalencia', ");
  await enTransaccionDePrueba((tx) => comprobarIa(tx));
  // Defensa en profundidad: sin la lista del despachador, cada función rechaza por su cuenta.
  await enTransaccionDePrueba(async (tx) => {
    await abrirDespachador(tx);
    await comprobarIa(tx, { importar: 'ventas_mp_solo_persona', tolerancia: 'tolerancia_desvio_mp_solo_persona' });
  });
  await enTransaccionDePrueba(async (tx) => {
    await abrirDespachador(tx);
    for (const firma of ['finperz_privado.importar_ventas_mp(uuid,jsonb)', 'finperz_privado.fijar_tolerancia_desvio_mp(uuid,jsonb)']) {
      await cambiarFuncion(tx, firma, "  if v_contexto.actor_tipo <> 'persona' then", '  if false then');
    }
    await expect(comprobarIa(tx)).rejects.toThrow(/promise resolved/);
  });
}, 120_000);

test('R1-B2 casos A-I, L y M · aviso por día con cruce de arqueo, propinas, devoluciones y hora argentina; criterios 2, 10 y 13', async () => {
  const n = await cobros(await libroB2(), true);
  await importarFudo(n, [
    { fecha: '2026-11-10', venta: 'V-A', importe: '5000000' },
    { fecha: '2026-11-11', venta: 'V-B', importe: '2000000' },
    { fecha: '2026-11-12', venta: 'V-C', importe: '5000000' },
    { fecha: '2026-11-13', venta: 'V-D', importe: '5000000' },
    { fecha: '2026-11-14', venta: 'V-E', importe: '3000000', propina: '150000' },
    { fecha: '2026-11-14', venta: 'V-F', importe: '800000', medio: 'Transferencia MP' },
    { fecha: '2026-11-15', venta: 'V-G', importe: '1000000' },
    { fecha: '2026-11-16', venta: 'V-H', importe: '1200000' },
    { fecha: '2026-11-17', venta: 'V-I', importe: '900000' },
    { fecha: '2026-11-19', venta: 'V-L', importe: '600000' },
    { fecha: '2026-11-20', venta: 'V-M', importe: '700000' },
  ], '1');

  // A, B, C y L: arqueo después del resumen. D: arqueo antes del resumen.
  await resumen(n, '2026-11-10');
  await arquear(n, '2026-11-10', 300000n);
  await resumen(n, '2026-11-11');
  await arquear(n, '2026-11-11', -250000n);
  await resumen(n, '2026-11-12');
  await arquear(n, '2026-11-12', -300000n);
  await arquear(n, '2026-11-13', 300000n);
  await resumen(n, '2026-11-13');
  await resumen(n, '2026-11-19');
  await arquear(n, '2026-11-19', 100000n);
  await arquear(n, '2026-11-19', 200000n);

  const contables = () => conPostgres((bd) => bd`
    select (select count(*) from public.asientos where libro_id = ${n.libro})::text as asientos,
      (select count(*) from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${n.libro})::text as renglones,
      (select md5(coalesce(string_agg(p::text, '|' order by p.id), '')) from public.propuestas p where p.libro_id = ${n.libro}) as propuestas`);
  const antes = await contables();

  // Criterio 2: otro orden de columnas, la etiqueta «Monto (transaction_amount)» y las columnas «Validación» ignoradas.
  const orden = ['status', 'transaction_amount', 'operation_id', 'counterpart_email', 'date_approved', 'date_created',
    'net_received_amount', 'bin', 'mercadopago_fee', 'amount_refunded', 'buyer_document', 'last_four_digits', 'buyer_address'];
  const pagosMp: Pago[] = [
    { op: 'MP-A', creada: '2026-11-10T13:00:00.000-03:00', bruto: '47.000,00' },
    { op: 'MP-B', creada: '2026-11-11T13:00:00.000-03:00', bruto: '22.500,00' },
    { op: 'MP-C', creada: '2026-11-12T13:00:00.000-03:00', bruto: '47.000,00' },
    { op: 'MP-D', creada: '2026-11-13T13:00:00.000-03:00', bruto: '47.000,00' },
    { op: 'MP-E', creada: '2026-11-14T13:00:00.000-03:00', bruto: '30.000,00' },
    // G: 22:30 en Argentina es el 16/11 en UTC; cuenta para el 15/11.
    { op: 'MP-G', creada: '2026-11-15T22:30:00.000-03:00', bruto: '10.000,00' },
    { op: 'MP-H', creada: '2026-11-16T13:00:00.000-03:00', bruto: '12.000,00' },
    { op: 'MP-I1', creada: '2026-11-17T13:00:00.000-03:00', bruto: '9.000,00' },
    { op: 'MP-I2', creada: '2026-11-17T13:05:00.000-03:00', bruto: '4.000,00', estado: 'rejected' },
    { op: 'MP-I3', creada: '2026-11-17T13:10:00.000-03:00', bruto: '2.000,00', estado: 'pending' },
    { op: 'MP-L', creada: '2026-11-19T13:00:00.000-03:00', bruto: '3.000,00' },
  ];
  expect(await importarMp(n, csvVentas(pagosMp, { orden, etiquetas: { transaction_amount: 'Monto (transaction_amount)' } })))
    .toMatchObject({ insertadas: 11 });
  const guardadas = await ventasGuardadas(n);
  expect(guardadas.find((f: { operacion_id: string }) => f.operacion_id === 'MP-G')).toMatchObject({ dia: '2026-11-15', bruto_centavos: '1000000' });
  // H: devuelto el 18/11 y reimportado (estado refunded, sigue aprobado).
  expect(await importarMp(n, csvVentas([{ ...pagosMp[6], estado: 'refunded', devuelto: '12.000,00' }])))
    .toMatchObject({ insertadas: 0, actualizadas: 1, cambios: [{ operacion_id: 'MP-H', estado_anterior: 'approved', estado_nuevo: 'refunded' }] });

  const esperado = {
    '2026-11-10': 'posible_cruce_efectivo_como_mp:300000',
    '2026-11-11': 'posible_cruce_mp_como_efectivo:250000',
    '2026-11-12': 'desvio_mp:300000',
    '2026-11-13': 'desvio_mp_arqueo_anterior:300000',
    '2026-11-14': 'sin_aviso',
    '2026-11-15': 'sin_aviso',
    '2026-11-16': 'sin_aviso',
    '2026-11-17': 'sin_aviso',
    '2026-11-19': 'posible_cruce_efectivo_como_mp:300000',
    '2026-11-20': 'esperando_importacion:700000',
  };
  const desvio = await consultar(n);
  expect(resultados(desvio)).toEqual(esperado);
  expect(desvio.avisos.map((a) => a.fecha)).toEqual(['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-19', '2026-11-20']);
  const aviso = (fecha: string) => desvio.avisos.find((a) => a.fecha === fecha)!;
  const sinAviso = (fecha: string) => desvio.sin_aviso.find((s) => s.fecha === fecha)!;
  expect(aviso('2026-11-10').mensaje).toContain('efectivo cargado como Mercado Pago');
  expect(aviso('2026-11-10').detalle).toMatchObject({ total_fudo_centavos: '5000000', total_mp_centavos: '4700000', diferencia_caja_centavos: '300000' });
  expect(aviso('2026-11-11').mensaje).toContain('cargado como efectivo');
  expect(aviso('2026-11-13').detalle.arqueos).toEqual([expect.objectContaining({ diferencia_centavos: '300000', posterior_al_resumen: false })]);
  expect(aviso('2026-11-19').detalle).toMatchObject({ diferencia_caja_centavos: '300000', arqueos: [expect.anything(), expect.anything()] });
  expect(aviso('2026-11-20').detalle).toMatchObject({ hay_fudo: true, hay_reporte_mp: false });
  // E: la propina de Fudo ya no suma al total (solo queda en el detalle) y el cobro de MP se compara bruto. F: «Transferencia MP» (disponible) no suma.
  expect(sinAviso('2026-11-14').detalle).toMatchObject({ total_fudo_centavos: '3000000', propinas_fudo_centavos: '150000', propinas_mp_centavos: '0', total_mp_centavos: '3000000' });
  expect(sinAviso('2026-11-14').detalle.lineas).toContain('Propinas Fudo en MP: $ 1.500,00');
  // H: la devolución se ve en el detalle. I: rechazado y pendiente no suman.
  expect(sinAviso('2026-11-16').detalle).toMatchObject({ total_mp_centavos: '1200000', devoluciones_centavos: '1200000' });
  expect(sinAviso('2026-11-17').detalle).toMatchObject({ total_mp_centavos: '900000' });

  // Criterio 10: importar y consultar no cambia asientos ni propuestas.
  expect(await contables()).toEqual(antes);

  // Criterio 13: por MCP la IA lee los mismos avisos (A, B, C, D, L y M esperando).
  const { token: iaToken } = await conEstado(credencial(solicitud(n.persona.token, `/sujetos/${n.sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente B2 lectura', segundo_factor: n.persona.segundoFactor(),
  }), contexto(n.sujeto)), 201);
  const porMcp = await llamarMcp(iaToken, n.sujeto, 'desvios_mp', { libro_id: n.libro, mes: '2026-11' });
  expect(porMcp.avisos).toEqual(desvio.avisos);
  expect(await contables()).toEqual(antes);

  // Criterio 14: controles negativos; cada mutación pone la prueba en rojo.
  const comprobarCasos = async (tx: TransaccionPrueba) => expect(resultados(await consultarEnSql(tx, n))).toEqual(esperado);
  await enTransaccionDePrueba(comprobarCasos);
  const firma = 'public.consultar_desvio_mp(uuid,date,uuid)';
  const mutaciones: [string, [string, string][]][] = [
    ['F: también la cuenta disponible', [['m.cuenta_id = b.cuenta_acreditar_id',
      'm.cuenta_id in (b.cuenta_acreditar_id, (select x.cuenta_disponible_id from public.billeteras_mp x where x.id = b.id))']]],
    ['E: volver a sumar la propina de Fudo', [['v_total_fudo := v_dia.fudo_importe;', 'v_total_fudo := v_dia.fudo_importe + v_dia.fudo_propinas;']]],
    ['G: día en UTC', [["at time zone 'America/Argentina/Buenos_Aires'", "at time zone 'UTC'"]]],
    ['H: aprobado por status', [
      ['v.importacion_id, v.aprobada_en,', 'v.importacion_id, v.aprobada_en, v.estado,'],
      ['sum(f.bruto_centavos) filter (where f.aprobada_en is not null)', "sum(f.bruto_centavos) filter (where f.estado = 'approved')"]]],
    ['D: arqueo sin filtro de resumen', [['q.registrado_en > v_resumen_en', 'true']]],
    ['L: arqueos sin sumar', [['sum(diferencia_centavos) filter (where valido)', 'max(diferencia_centavos) filter (where valido)']]],
  ];
  for (const [nombre, cambios] of mutaciones) {
    await enTransaccionDePrueba(async (tx) => {
      for (const [original, nuevo] of cambios) await cambiarFuncion(tx, firma, original, nuevo);
      await expect(comprobarCasos(tx), nombre).rejects.toThrow(/to deeply equal/);
    });
  }
}, 120_000);

test('R1-B2 casos J y K y criterio 12 · tolerancia ≤ por billetera y desvío sin arqueo', async () => {
  const n = await cobros(await libroB2());
  const dos = await altaBilletera(n, 'MP Point Ejemplo');
  await medio(n, 'Mercado Pago Point', dos.acreditar);
  await importarFudo(n, [
    { fecha: '2026-11-18', venta: 'V-J', importe: '1050000' },
    { fecha: '2026-11-18', venta: 'V-K', importe: '1050100', medio: 'Mercado Pago Point' },
    { fecha: '2026-11-21', venta: 'V-X', importe: '1300000' },
  ], '2');
  await importarMp(n, csvVentas([
    { op: 'MP-J', creada: '2026-11-18T12:00:00.000-03:00', bruto: '10.000,00' },
    { op: 'MP-X', creada: '2026-11-21T12:00:00.000-03:00', bruto: '10.000,00' },
  ]));
  await importarMp(n, csvVentas([{ op: 'MP-K', creada: '2026-11-18T12:00:00.000-03:00', bruto: '10.000,00' }]), 201, dos.billetera);

  const porBilletera = (d: Desvio) => [
    ...d.avisos.map((a) => [a.fecha, a.billetera_id, a.resultado, a.monto_centavos]),
    ...d.sin_aviso.map((s) => [s.fecha, s.billetera_id, 'sin_aviso']),
  ];
  // Tolerancia 0: J también avisa. Criterio 12: sin arqueo, «desvío MP, sin arqueo para cruzar».
  const conCero = await consultar(n);
  expect(porBilletera(conCero)).toEqual(expect.arrayContaining([
    ['2026-11-18', n.billetera, 'desvio_mp_sin_arqueo', '50000'],
    ['2026-11-18', dos.billetera, 'desvio_mp_sin_arqueo', '50100'],
    ['2026-11-21', n.billetera, 'desvio_mp_sin_arqueo', '300000'],
  ]));
  expect(conCero.avisos).toHaveLength(3);
  expect(conCero.avisos.find((a) => a.fecha === '2026-11-21')!.mensaje).toContain('sin arqueo para cruzar');

  // Tolerancia 500: J (diferencia 500) no avisa; K (501) sí.
  await conEstado(fijarTolerancia(solicitud(n.persona.token, `/libros/${n.libro}/tolerancia-desvio-mp`, 'PUT', { tolerancia_pesos: '500' }), contexto(n.libro)), 200);
  const esperado = [
    ['2026-11-18', dos.billetera, 'desvio_mp_sin_arqueo', '50100'],
    ['2026-11-21', n.billetera, 'desvio_mp_sin_arqueo', '300000'],
    ['2026-11-18', n.billetera, 'sin_aviso'],
  ];
  expect(porBilletera(await consultar(n))).toEqual(esperado);
  expect(porBilletera(await consultar(n, '2026-11', dos.billetera))).toEqual([esperado[0]]);

  const comprobarJ = async (tx: TransaccionPrueba) => expect(porBilletera(await consultarEnSql(tx, n))).toEqual(esperado);
  await enTransaccionDePrueba(comprobarJ);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)', 'abs(v_dif) <= v_tol', 'abs(v_dif) < v_tol');
    await expect(comprobarJ(tx)).rejects.toThrow(/to deeply equal/);
  });
}, 120_000);

test('R1-B2 criterio 7 · un mes cerrado rechaza sus días y los lista', async () => {
  const n = await cobros(await libroB2('2026-10-01'));
  const { id: cierre } = await conEstado(preparar(
    solicitud(n.persona.token, `/libros/${n.libro}/periodos`, 'POST', { mes: '2026-10', resultado_control: 'ok' }), contexto(n.libro)), 201);
  await conEstado(aprobar(solicitud(n.persona.token, `/cierres/${cierre}`, 'POST', { segundo_factor: n.persona.segundoFactor() }), contexto(cierre)), 200);

  const mixto = await importarMp(n, csvVentas([
    { op: 'MP-OCT-1', creada: '2026-10-30T12:00:00.000-03:00', bruto: '1.000,00' },
    // 23:30 del 31/10 en Argentina ya es noviembre en UTC: sigue siendo octubre.
    { op: 'MP-OCT-2', creada: '2026-10-31T23:30:00.000-03:00', bruto: '2.000,00' },
    { op: 'MP-OCT-3', creada: '2026-10-31T10:00:00.000-03:00', bruto: '3.000,00' },
    { op: 'MP-NOV-1', creada: '2026-11-02T12:00:00.000-03:00', bruto: '4.000,00' },
  ]));
  expect(mixto).toMatchObject({
    insertadas: 1,
    dias_rechazados: [
      { fecha: '2026-10-30', renglones: 1, motivo: 'Período cerrado (10/2026)' },
      { fecha: '2026-10-31', renglones: 2, motivo: 'Período cerrado (10/2026)' },
    ],
  });
  expect((await ventasGuardadas(n)).map((f: { operacion_id: string }) => f.operacion_id)).toEqual(['MP-NOV-1']);
  const soloOctubre = await importarMp(n, csvVentas([{ op: 'MP-OCT-4', creada: '2026-10-15T12:00:00.000-03:00', bruto: '1.000,00' }]));
  expect(soloOctubre).toMatchObject({ id: null, insertadas: 0, dias_rechazados: [{ fecha: '2026-10-15', renglones: 1 }] });
  expect(await ventasGuardadas(n)).toHaveLength(1);
}, 120_000);

test('R1-B2 criterio 10 · con un desvío abierto, preparar y aprobar el cierre no se frena (control negativo: un guard que bloquee por MP sí lo frena)', async () => {
  const n = await cobros(await libroB2());
  await importarFudo(n, [{ fecha: '2026-11-10', venta: 'V-CIERRE', importe: '5000000' }], '3');
  await resumen(n, '2026-11-10');
  await importarMp(n, csvVentas([{ op: 'MP-CIERRE', creada: '2026-11-10T12:00:00.000-03:00', bruto: '47.000,00' }]));
  const antes = await consultar(n);
  expect(antes.avisos).toEqual([expect.objectContaining({ fecha: '2026-11-10', resultado: 'desvio_mp_sin_arqueo', monto_centavos: '300000' })]);

  // Control negativo: si un guard bloqueara el cierre por diferencias abiertas de Mercado Pago, preparar falla.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.exigir_controles_cierre_fudo(uuid,date)',
      "  for v_control in select unnest(array['caja', 'caja_admin', 'ventas', 'bandeja', 'arqueos']) loop",
      "  if jsonb_array_length(public.consultar_desvio_mp(p_libro, p_mes, null)->'avisos') > 0 then\n    raise sqlstate 'FZ409' using constraint = 'cierre_mp_diferencias', message = 'Control negativo: diferencias de Mercado Pago abiertas.';\n  end if;\n  for v_control in select unnest(array['caja', 'caja_admin', 'ventas', 'bandeja', 'arqueos']) loop");
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'preparar_cierre', { libro_id: n.libro, mes: '2026-11-01', resultado_control: 'ok' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cierre_mp_diferencias' });
  });

  const { id } = await conEstado(preparar(
    solicitud(n.persona.token, `/libros/${n.libro}/periodos`, 'POST', { mes: '2026-11', resultado_control: 'ok' }), contexto(n.libro)), 201);
  const [periodo] = await conPostgres((bd) => bd<{ estado: string }[]>`select estado from public.periodos where id = ${id}`);
  expect(periodo.estado).toBe('listo_para_cerrar');
  expect((await consultar(n)).avisos).toEqual(antes.avisos);

  const aprobado = await conEstado(aprobar(
    solicitud(n.persona.token, `/cierres/${id}`, 'POST', { segundo_factor: n.persona.segundoFactor() }), contexto(id)), 200);
  expect(aprobado).toMatchObject({ id, estado: 'cerrado' });
  const [cerrado] = await conPostgres((bd) => bd<{ estado: string }[]>`select estado from public.periodos where id = ${id}`);
  expect(cerrado.estado).toBe('cerrado');
  expect((await consultar(n)).avisos).toEqual(antes.avisos);
}, 120_000);

// Revisión del Arquitecto en el PR #112 (B1-B4 y B6): cada guarda de importar_ventas_mp y fijar_tolerancia_desvio_mp
// tiene su prueba y su control negativo (la guarda quitada pone la prueba en rojo).
test('R1-B2 guardas B1-B4 y B6 · solo ver no importa ni fija tolerancia, billetera de otro libro, operación inmutable y fecha de arranque', async () => {
  const n = await cobros(await libroB2());
  const base = await importarMp(n, csvVentas([{ op: 'MP-GUARDA-1', creada: '2026-11-03T10:00:00.000-03:00', bruto: '1.000,00' }]));
  expect(base).toMatchObject({ insertadas: 1 });

  const filaSql = (extra: object = {}) => ({
    linea: 2, operacion_id: 'MP-GUARDA-SQL', creada_en: '2026-11-06T10:00:00-03:00', aprobada_en: null, liberada_en: null,
    estado: 'pending', tipo_operacion: null, bruto_centavos: '100', comision_centavos: null, financiacion_centavos: null,
    neto_centavos: null, devuelto_centavos: null, contracargo_id: null, tipo_pago: null, sub_unidad: null, local_id: null, caja_id: null,
    ...extra,
  });
  const datosSql = (libro: string, billetera: string, fila: object) => ({
    libro_id: libro, billetera_id: billetera, nombre_archivo: 'guarda.csv', huella: randomUUID().replaceAll('-', '').repeat(2), filas: [fila],
  });
  const filasDe = (tx: TransaccionPrueba, libro: string) =>
    tx<{ operacion_id: string }[]>`select operacion_id from public.ventas_pasarela where libro_id = ${libro} order by operacion_id`;

  // B1 y B2: un contador con solo «ver» lee, pero no importa ni cambia la tolerancia (403). El despachador no pide
  // confirmar para estas operaciones: la única barrera es exigir_permiso_confirmar dentro de cada función.
  const lector = await entrar(`b2-lector-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id})`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${n.sujeto}, ${lector.id}, 'lectura', array['ver'])`;
  });
  await conEstado(listarVentas(solicitud(lector.token, `/libros/${n.libro}/importaciones/mercado-pago/ventas`), contexto(n.libro)), 200);
  await conEstado(importarVentas(solicitud(lector.token, `/libros/${n.libro}/importaciones/mercado-pago/ventas`, 'POST', {
    billetera_id: n.billetera, nombre_archivo: 'lector.csv',
    contenido: csvVentas([{ op: 'MP-LECTOR', creada: '2026-11-04T10:00:00.000-03:00', bruto: '1.000,00' }]),
  }), contexto(n.libro)), 403);
  await conEstado(fijarTolerancia(solicitud(lector.token, `/libros/${n.libro}/tolerancia-desvio-mp`, 'PUT', { tolerancia_pesos: '900' }),
    contexto(n.libro)), 403);
  expect((await ventasGuardadas(n)).map((f: { operacion_id: string }) => f.operacion_id)).toEqual(['MP-GUARDA-1']);
  expect((await consultar(n)).tolerancia_centavos).toBe('0');

  const comprobarLectorImporta = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_ventas_mp', datosSql(n.libro, n.billetera, filaSql()))))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
  };
  const comprobarLectorTolerancia = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'fijar_tolerancia_desvio_mp', { libro_id: n.libro, tolerancia_centavos: '90000' })))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
  };
  await enTransaccionDePrueba(comprobarLectorImporta);
  await enTransaccionDePrueba(comprobarLectorTolerancia);
  const sinPermisoConfirmar = '  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);\n';
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_ventas_mp(uuid,jsonb)', sinPermisoConfirmar, '');
    await expect(comprobarLectorImporta(tx)).rejects.toThrow(/promise resolved/);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.fijar_tolerancia_desvio_mp(uuid,jsonb)', sinPermisoConfirmar, '');
    await expect(comprobarLectorTolerancia(tx)).rejects.toThrow(/promise resolved/);
  });

  // B3 (G5): la misma persona confirma en dos libros; importar al libro A con la billetera del libro B -> 400 y 0 filas.
  const otro = await cobros(await libroB2());
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
    values (${otro.sujeto}, ${n.persona.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`);
  const cruzada = await importarMp(n, csvVentas([{ op: 'MP-CRUZADA', creada: '2026-11-04T10:00:00.000-03:00', bruto: '1.000,00' }]),
    400, otro.billetera);
  expect(JSON.stringify(cruzada)).toContain('billetera_id');
  const comprobarBilleteraAjena = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_ventas_mp', datosSql(n.libro, otro.billetera, filaSql({ operacion_id: 'MP-CRUZADA' })))))
      .rejects.toMatchObject({ code: 'FZ400', message: expect.stringMatching(/billetera_id/) });
    expect(await filasDe(tx, n.libro)).toEqual([{ operacion_id: 'MP-GUARDA-1' }]);
    expect(await filasDe(tx, otro.libro)).toEqual([]);
  };
  await enTransaccionDePrueba(comprobarBilleteraAjena);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_ventas_mp(uuid,jsonb)',
      "where id = (p_datos->>'billetera_id')::uuid and libro_id = p_libro;", "where id = (p_datos->>'billetera_id')::uuid;");
    await expect(comprobarBilleteraAjena(tx)).rejects.toThrow(/promise resolved/);
  });

  // B4: la misma operacion_id con otro bruto, otra fecha de creación u otra billetera -> 409 y la fila original intacta.
  const segunda = await altaBilletera(n, 'MP Point Ejemplo');
  const original = async () => (await ventasGuardadas(n)).find((f: { operacion_id: string }) => f.operacion_id === 'MP-GUARDA-1');
  const antes = await original();
  expect(antes).toMatchObject({ bruto_centavos: '100000', billetera_mp_id: n.billetera });
  const variantes: [string, Pago, string][] = [
    ['otro bruto', { op: 'MP-GUARDA-1', creada: '2026-11-03T10:00:00.000-03:00', bruto: '1.000,01' }, n.billetera],
    ['otra creada_en', { op: 'MP-GUARDA-1', creada: '2026-11-03T10:00:01.000-03:00', bruto: '1.000,00' }, n.billetera],
    // El mismo archivo con otra billetera sería «repetida» (huella por libro): se cambia el neto para que llegue a la guarda.
    ['otra billetera', { op: 'MP-GUARDA-1', creada: '2026-11-03T10:00:00.000-03:00', bruto: '1.000,00', neto: '990,00' }, segunda.billetera],
  ];
  for (const [caso, pago, billetera] of variantes) {
    const error = await importarMp(n, csvVentas([pago]), 409, billetera);
    expect(JSON.stringify(error), caso).toContain('MP-GUARDA-1');
    expect(await original(), caso).toEqual(antes);
  }
  const filaOriginal = (tx: TransaccionPrueba) => tx`select billetera_mp_id, creada_en, bruto_centavos, estado, importacion_id
    from public.ventas_pasarela where libro_id = ${n.libro} and operacion_id = 'MP-GUARDA-1'`;
  const comprobarInmutable = async (tx: TransaccionPrueba) => {
    const previa = [...await filaOriginal(tx)];
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    const fila = filaSql({ operacion_id: 'MP-GUARDA-1', creada_en: '2026-11-03T10:00:00-03:00', estado: 'approved',
      aprobada_en: '2026-11-03T10:00:00-03:00', bruto_centavos: '100000', neto_centavos: '100000', comision_centavos: '0',
      financiacion_centavos: '0', devuelto_centavos: '0', tipo_operacion: 'regular_payment' });
    for (const [caso, billetera, cambio] of [
      ['otro bruto', n.billetera, { bruto_centavos: '100001' }],
      ['otra creada_en', n.billetera, { creada_en: '2026-11-03T10:00:01-03:00' }],
      ['otra billetera', segunda.billetera, {}],
    ] as const) {
      await expect(tx.savepoint((sp) => enSql(sp, 'importar_ventas_mp', datosSql(n.libro, billetera, { ...fila, ...cambio, estado: 'refunded' }))), caso)
        .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'ventas_pasarela_operacion_inmutable' });
    }
    await tx`reset role`;
    expect([...await filaOriginal(tx)]).toEqual(previa);
  };
  await enTransaccionDePrueba(comprobarInmutable);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_ventas_mp(uuid,jsonb)',
      '    if v_actual.billetera_mp_id is distinct from v_billetera.id then', '    if false then');
    await expect(comprobarInmutable(tx)).rejects.toThrow(/promise resolved/);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_ventas_mp(uuid,jsonb)',
      '    if v_actual.creada_en <> v_nueva.creada_en or v_actual.bruto_centavos <> v_nueva.bruto_centavos then', '    if false then');
    await expect(comprobarInmutable(tx)).rejects.toThrow(/promise resolved/);
  });

  // B6: un pago anterior a la fecha de arranque (01/11) se rechaza con su línea; 31/10 23:30 en Argentina sigue siendo octubre.
  const previo = await importarMp(n, csvVentas([
    { op: 'MP-ARRANQUE-1', creada: '2026-11-02T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-ARRANQUE-2', creada: '2026-10-31T23:30:00.000-03:00', bruto: '2.000,00' },
  ]), 400);
  expect(JSON.stringify(previo)).toMatch(/Línea 3: la fecha es anterior al inicio del libro \(01\/11\/2026\)/);
  const comprobarArranque = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_ventas_mp', datosSql(n.libro, n.billetera,
      filaSql({ linea: 7, operacion_id: 'MP-ARRANQUE-SQL', creada_en: '2026-10-31T23:30:00-03:00' })))))
      .rejects.toMatchObject({ code: 'FZ400', message: expect.stringMatching(/^Línea 7: la fecha es anterior al inicio del libro/) });
    expect(await filasDe(tx, n.libro)).toEqual([{ operacion_id: 'MP-GUARDA-1' }]);
  };
  await enTransaccionDePrueba(comprobarArranque);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_ventas_mp(uuid,jsonb)', '    if v_dia < v_libro.fecha_arranque then', '    if false then');
    await expect(comprobarArranque(tx)).rejects.toThrow(/promise resolved/);
  });
  expect((await ventasGuardadas(n)).map((f: { operacion_id: string }) => f.operacion_id)).toEqual(['MP-GUARDA-1']);
}, 180_000);

// Revisión del Arquitecto en el PR #112 (mejoras 1 a 3) e issue #114: mejoras no bloqueantes del aviso.
test('R1-B2b (#114) punto 1 · con desvío y arqueo sin resumen Fudo el texto dice «sin resumen todavía», con control negativo', async () => {
  const n = await cobros(await libroB2(), true);
  await importarFudo(n, [{ fecha: '2026-11-10', venta: 'V-114-1', importe: '5000000' }], '4');
  await importarMp(n, csvVentas([{ op: 'MP-114-1', creada: '2026-11-10T12:00:00.000-03:00', bruto: '47.000,00' }]));
  await arquear(n, '2026-11-10', 300000n);

  const sinResumen = await consultar(n);
  const aviso = sinResumen.avisos.find((a) => a.fecha === '2026-11-10')!;
  expect(aviso).toMatchObject({ resultado: 'desvio_mp_arqueo_anterior', monto_centavos: '300000' });
  expect(aviso.mensaje).toContain('sin resumen todavía');
  expect(aviso.mensaje).not.toContain('antes del resumen');
  expect(aviso.detalle).toMatchObject({
    hay_fudo: true, hay_reporte_mp: true, hay_pagos_mp: true,
    arqueos: [expect.objectContaining({ diferencia_centavos: '300000', posterior_al_resumen: false })],
  });

  // Control negativo: sin la rama nueva vuelve el texto «antes del resumen».
  const comprobarSinResumen = async (tx: TransaccionPrueba) => {
    const desvio = await consultarEnSql(tx, n);
    expect(desvio.avisos.find((a) => a.fecha === '2026-11-10')!.mensaje).toContain('sin resumen todavía');
  };
  await enTransaccionDePrueba(comprobarSinResumen);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      '        if v_resumen_en is null then', '        if false then');
    await expect(comprobarSinResumen(tx)).rejects.toThrow(/sin resumen todavía/);
  });

  // Con resumen confirmado después del arqueo, el texto sigue siendo «antes del resumen».
  // El día tiene desvío: desde #367 pide el sí de una persona con la diferencia que vio.
  await resumen(n, '2026-11-10', {}, 409);
  await resumen(n, '2026-11-10', { desvios_aceptados: [{ billetera_id: aviso.billetera_id, diferencia_centavos: aviso.detalle.diferencia_centavos }] });
  const conResumen = await consultar(n);
  const avisoConResumen = conResumen.avisos.find((a) => a.fecha === '2026-11-10')!;
  expect(avisoConResumen.mensaje).toContain('antes del resumen');
  expect(avisoConResumen.mensaje).not.toContain('sin resumen todavía');
}, 120_000);

test('R1-B2b (#114) punto 2a · un día sin pagos en el medio del reporte MP se distingue, con control negativo', async () => {
  const n = await cobros(await libroB2(), true);
  await importarFudo(n, [
    { fecha: '2026-11-03', venta: 'V-114-3', importe: '1000000' },
    { fecha: '2026-11-05', venta: 'V-114-5', importe: '2000000' },
    { fecha: '2026-11-10', venta: 'V-114-10', importe: '3000000' },
  ], '5');
  await importarMp(n, csvVentas([
    { op: 'MP-114-3', creada: '2026-11-03T12:00:00.000-03:00', bruto: '10.000,00' },
    { op: 'MP-114-10', creada: '2026-11-10T12:00:00.000-03:00', bruto: '30.000,00' },
  ]));

  const desvio = await consultar(n);
  expect(resultados(desvio)).toEqual({
    '2026-11-03': 'sin_aviso',
    '2026-11-05': 'desvio_mp_sin_pagos_en_reporte:2000000',
    '2026-11-10': 'sin_aviso',
  });
  const aviso = desvio.avisos.find((a) => a.fecha === '2026-11-05')!;
  expect(aviso.resultado).toBe('desvio_mp_sin_pagos_en_reporte');
  expect(aviso.mensaje).toContain('el reporte importado cubre el día pero no trae pagos de Mercado Pago de ese día');
  expect(aviso.detalle).toMatchObject({
    hay_fudo: true, hay_reporte_mp: true, hay_pagos_mp: false,
    total_fudo_centavos: '2000000', total_mp_centavos: '0',
  });

  // Control negativo: sin distinguir el día sin pagos, el mismo día cae en desvio_mp_sin_arqueo.
  const comprobarDiaSinPagos = async (tx: TransaccionPrueba) => {
    const d = await consultarEnSql(tx, n);
    expect(d.avisos.find((a) => a.fecha === '2026-11-05')!.resultado).toBe('desvio_mp_sin_pagos_en_reporte');
  };
  await enTransaccionDePrueba(comprobarDiaSinPagos);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      '      if not v_dia.hay_pagos_mp then', '      if false then');
    await expect(comprobarDiaSinPagos(tx)).rejects.toThrow(/desvio_mp_sin_pagos_en_reporte/);
  });
}, 120_000);

test('R1-B2b (#114) punto 2b · un reporte MP que cruza de mes cubre sus primeros días, con control negativo', async () => {
  const n = await cobros(await libroB2('2026-10-01'), true);
  await importarFudo(n, [
    { fecha: '2026-11-01', venta: 'V-114-MES', importe: '500000' },
    { fecha: '2026-11-10', venta: 'V-114-MES-2', importe: '500000' },
  ], '6');
  await importarMp(n, csvVentas([
    // El 28/10 queda fuera de la ventana del mes consultado, pero la importación cubre desde ese día.
    { op: 'MP-114-OCT', creada: '2026-10-28T12:00:00.000-03:00', bruto: '5.000,00' },
    { op: 'MP-114-NOV', creada: '2026-11-10T12:00:00.000-03:00', bruto: '5.000,00' },
  ]));

  const desvio = await consultar(n, '2026-11');
  expect(resultados(desvio)).toEqual({
    '2026-11-01': 'desvio_mp_sin_pagos_en_reporte:500000',
    '2026-11-10': 'sin_aviso',
  });
  expect(desvio.avisos[0]).toMatchObject({ fecha: '2026-11-01', resultado: 'desvio_mp_sin_pagos_en_reporte' });
  expect(desvio.avisos[0].detalle).toMatchObject({ hay_fudo: true, hay_reporte_mp: true, hay_pagos_mp: false });

  // Control negativo: con el recorte por mes viejo, el 28/10 no cuenta y el 01/11 sale esperando importación.
  const comprobarCruceDeMes = async (tx: TransaccionPrueba) => {
    const d = await consultarEnSql(tx, n);
    expect(d.avisos.find((a) => a.fecha === '2026-11-01')!.resultado).toBe('desvio_mp_sin_pagos_en_reporte');
  };
  await enTransaccionDePrueba(comprobarCruceDeMes);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      "      where v.libro_id = p_libro and v.pasarela = 'mercado_pago'",
      "      where v.libro_id = p_libro and v.pasarela = 'mercado_pago' and v.creada_en >= (v_desde - 2)::timestamp at time zone 'UTC' and v.creada_en < (v_hasta + 3)::timestamp at time zone 'UTC'");
    await expect(comprobarCruceDeMes(tx)).rejects.toThrow(/desvio_mp_sin_pagos_en_reporte/);
  });
}, 120_000);

test('R1-B2b (#114) punto 3 · la API rechaza con 400 un archivo con convenciones decimales mezcladas o ambiguas', async () => {
  const n = await cobros(await libroB2());
  const mixto = await importarMp(n, csvVentas([
    { op: 'MP-114-DEC-1', creada: '2026-11-03T10:00:00.000-03:00', bruto: '1.234,56', comision: '0', neto: '1.234,56' },
    { op: 'MP-114-DEC-2', creada: '2026-11-03T11:00:00.000-03:00', bruto: '1234.56', comision: '0', neto: '1234.56' },
  ]), 400);
  expect(JSON.stringify(mixto)).toContain('una sola convención decimal por archivo');
  const ambiguo = await importarMp(n, csvVentas([
    { op: 'MP-114-DEC-3', creada: '2026-11-03T12:00:00.000-03:00', bruto: '0.123' },
  ]), 400);
  expect(JSON.stringify(ambiguo)).toContain('transaction_amount');
  expect(await ventasGuardadas(n)).toHaveLength(0);

  const punto = await importarMp(n, csvVentas([
    { op: 'MP-114-DEC-4', creada: '2026-11-03T13:00:00.000-03:00', bruto: '1234.56', comision: '50.00', neto: '1150.00' },
  ]));
  expect(punto).toMatchObject({ insertadas: 1 });
  const fila = (await ventasGuardadas(n)).find((f: { operacion_id: string }) => f.operacion_id === 'MP-114-DEC-4');
  expect(fila).toMatchObject({ bruto_centavos: '123456', comision_centavos: '5000', neto_centavos: '115000' });
}, 120_000);

test('#355 ejemplo 41 · Fudo sin propinas contra MP bruto: 03/12 coincide, 04/12 falta 4.000, 05/12 coincide con propina 600 aparte y 06/12 sobra 3.000', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  await importarFudo(n, [
    { fecha: '2026-12-03', venta: 'V-41-03', importe: '800000' },
    { fecha: '2026-12-04', venta: 'V-41-04A', importe: '1000000' },
    { fecha: '2026-12-04', venta: 'V-41-04B', importe: '400000' },
    { fecha: '2026-12-05', venta: 'V-41-05', importe: '600000', propina: '60000' },
    { fecha: '2026-12-07', venta: 'V-41-07', importe: '500000', medio: 'Efectivo' },
  ], '8');
  await importarMp(n, csvVentas([
    { op: 'MP-41-03', creada: '2026-12-03T12:00:00.000-03:00', bruto: '8.000,00' },
    { op: 'MP-41-04', creada: '2026-12-04T12:00:00.000-03:00', bruto: '10.000,00' },
    { op: 'MP-41-05', creada: '2026-12-05T12:00:00.000-03:00', bruto: '6.000,00' },
    { op: 'MP-41-06', creada: '2026-12-06T12:00:00.000-03:00', bruto: '3.000,00' },
  ]));
  // El cobro del 05/12 y la transferencia recibida inmediatamente después al 10 % (propina detectada de 600).
  const movimientos = [
    'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
    '0,00;6.600,00;0,00;6.600,00',
    '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    '05-12-2026;Liquidación de dinero;MP-41-05;6.000,00;6.000,00',
    '05-12-2026;Transferencia recibida Propina;TIP-41-05;600,00;6.600,00',
  ].join('\n');
  const importado = await importarMovs(n, movimientos);
  expect(importado).toMatchObject({ insertadas: 2 });

  const d = await consultar(n, '2026-12');
  const porFecha = (fecha: string) => d.sin_aviso.find((s) => s.fecha === fecha) ?? d.avisos.find((a) => a.fecha === fecha);
  expect(resultados(d)).toEqual({
    '2026-12-03': 'sin_aviso',
    '2026-12-04': 'desvio_mp_sin_arqueo:400000',
    '2026-12-05': 'sin_aviso',
    '2026-12-06': 'desvio_mp_sin_arqueo:300000',
  });
  expect(porFecha('2026-12-03')!.detalle).toMatchObject({ total_fudo_centavos: '800000', propinas_fudo_centavos: '0', propinas_mp_centavos: '0', total_mp_centavos: '800000', diferencia_centavos: '0' });
  expect(porFecha('2026-12-04')!.detalle).toMatchObject({ total_fudo_centavos: '1400000', propinas_fudo_centavos: '0', propinas_mp_centavos: '0', total_mp_centavos: '1000000', diferencia_centavos: '400000' });
  expect(porFecha('2026-12-05')!.detalle).toMatchObject({ total_fudo_centavos: '600000', propinas_fudo_centavos: '60000', propinas_mp_centavos: '60000', total_mp_centavos: '600000', diferencia_centavos: '0' });
  expect(porFecha('2026-12-06')!.detalle).toMatchObject({ total_fudo_centavos: '0', propinas_fudo_centavos: '0', propinas_mp_centavos: '0', total_mp_centavos: '300000', diferencia_centavos: '-300000' });
  expect(d.avisos.map((a) => [a.fecha, a.resultado, a.monto_centavos])).toEqual([
    ['2026-12-04', 'desvio_mp_sin_arqueo', '400000'], ['2026-12-06', 'desvio_mp_sin_arqueo', '300000'],
  ]);
  expect(porFecha('2026-12-05')!.detalle.lineas).toContain('Propinas Fudo en MP: $ 600,00');
  expect(porFecha('2026-12-05')!.detalle.lineas).toContain('Propinas MP detectadas: $ 600,00');

  // Control negativo: volver a sumar la propina de Fudo al total hace fallar el ejemplo (05/12 ya no coincide).
  const comprobar = async (tx: TransaccionPrueba) => expect(resultados(await consultarEnSql(tx, n, '2026-12'))).toEqual({
    '2026-12-03': 'sin_aviso',
    '2026-12-04': 'desvio_mp_sin_arqueo:400000',
    '2026-12-05': 'sin_aviso',
    '2026-12-06': 'desvio_mp_sin_arqueo:300000',
  });
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      'v_total_fudo := v_dia.fudo_importe;', 'v_total_fudo := v_dia.fudo_importe + v_dia.fudo_propinas;');
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal/);
  });
}, 120_000);

test('#355 Delivery se compara aparte contra su propia cuenta a liquidar; sin marketplace o con otro valor queda como QR', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  const deliveryId = await cuentaDelivery(n);
  await importarFudo(n, [
    { fecha: '2026-12-03', venta: 'V-D-03-QR', importe: '800000' },
    { fecha: '2026-12-03', venta: 'V-D-03-DEL', importe: '500000', medio: 'Mercado Pago Delivery' },
    { fecha: '2026-12-04', venta: 'V-D-04-QR', importe: '1000000' },
    { fecha: '2026-12-04', venta: 'V-D-04-DEL', importe: '700000', medio: 'Mercado Pago Delivery' },
    { fecha: '2026-12-05', venta: 'V-D-05-QR', importe: '600000' },
    { fecha: '2026-12-05', venta: 'V-D-05-DEL', importe: '400000', medio: 'Mercado Pago Delivery' },
    { fecha: '2026-12-06', venta: 'V-D-06-QR', importe: '300000' },
    { fecha: '2026-12-06', venta: 'V-D-06-DEL', importe: '200000', medio: 'Mercado Pago Delivery' },
  ], '9');
  await importarMp(n, csvVentas([
    { op: 'MP-D-03-QR', creada: '2026-12-03T12:00:00.000-03:00', bruto: '8.000,00' },
    { op: 'MP-D-03-DEL', creada: '2026-12-03T13:00:00.000-03:00', bruto: '5.000,00' },
    { op: 'MP-D-04-QR', creada: '2026-12-04T12:00:00.000-03:00', bruto: '10.000,00' },
    { op: 'MP-D-04-DEL', creada: '2026-12-04T13:00:00.000-03:00', bruto: '7.000,00' },
    { op: 'MP-D-05-QR', creada: '2026-12-05T12:00:00.000-03:00', bruto: '5.000,00' },
    { op: 'MP-D-05-DEL', creada: '2026-12-05T13:00:00.000-03:00', bruto: '5.000,00' },
    { op: 'MP-D-06-QR', creada: '2026-12-06T12:00:00.000-03:00', bruto: '3.000,00' },
    { op: 'MP-D-06-DEL', creada: '2026-12-06T13:00:00.000-03:00', bruto: '2.000,00' },
  ]));
  // Los cobros de Delivery se marcan como MELI; uno de QR con otro marketplace sigue siendo QR.
  await conPostgres(async (bd) => {
    await bd`update public.ventas_pasarela set marketplace = 'MELI' where libro_id = ${n.libro} and operacion_id like 'MP-D-%-DEL'`;
    await bd`update public.ventas_pasarela set marketplace = 'OTRO' where libro_id = ${n.libro} and operacion_id = 'MP-D-04-QR'`;
  });
  // Propina detectada del cobro MELI del 03/12: 500 (10 % de 5.000) cae en el canal Delivery, no en QR.
  await importarMovs(n, [
    'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
    '0,00;5.500,00;0,00;5.500,00',
    '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    '03-12-2026;Liquidación de dinero;MP-D-03-DEL;5.000,00;5.000,00',
    '03-12-2026;Transferencia recibida Propina;TIP-D-03-DEL;500,00;5.500,00',
  ].join('\n'));

  const d = await consultar(n, '2026-12');
  const filas = [...d.avisos, ...d.sin_aviso];
  const fila = (fecha: string, canal: string) => filas.find((x) => x.fecha === fecha && x.canal === canal);
  expect(fila('2026-12-03', 'mp')).toMatchObject({ billetera_id: n.billetera, billetera: 'MP Cobros Ejemplo' });
  expect(fila('2026-12-03', 'delivery')).toMatchObject({ billetera_id: deliveryId, billetera: expect.stringContaining('Delivery') });
  expect(fila('2026-12-03', 'mp')!.detalle).toMatchObject({ total_fudo_centavos: '800000', total_mp_centavos: '800000', canal: 'mp' });
  expect(fila('2026-12-03', 'delivery')!.detalle).toMatchObject({ total_fudo_centavos: '500000', total_mp_centavos: '500000', propinas_mp_centavos: '50000', canal: 'delivery' });
  expect(fila('2026-12-03', 'mp')!.detalle.propinas_mp_centavos).toBe('0');
  expect(fila('2026-12-04', 'mp')!.detalle).toMatchObject({ total_fudo_centavos: '1000000', total_mp_centavos: '1000000' });
  expect(fila('2026-12-04', 'delivery')!.detalle).toMatchObject({ total_fudo_centavos: '700000', total_mp_centavos: '700000' });
  expect(fila('2026-12-06', 'mp')!.detalle).toMatchObject({ total_fudo_centavos: '300000', total_mp_centavos: '300000' });
  expect(fila('2026-12-06', 'delivery')!.detalle).toMatchObject({ total_fudo_centavos: '200000', total_mp_centavos: '200000' });
  // 05/12: QR falta 1.000 y Delivery sobra 1.000. Si se mezclaran los canales, el día daría cero y no habría avisos.
  const esperados05 = [
    ['mp', 'desvio_mp_sin_arqueo', '100000', '100000'],
    ['delivery', 'desvio_mp_sin_arqueo', '100000', '-100000'],
  ];
  const avisos05 = d.avisos.filter((a) => a.fecha === '2026-12-05').map((a) => [a.canal, a.resultado, a.monto_centavos, a.detalle.diferencia_centavos]);
  expect(avisos05).toEqual(expect.arrayContaining(esperados05));
  expect(avisos05).toHaveLength(2);
  // Con filtro por billetera solo queda el canal mp: Delivery no se incluye.
  const filtrado = await consultar(n, '2026-12', n.billetera);
  expect([...filtrado.avisos, ...filtrado.sin_aviso].every((x) => x.canal === 'mp')).toBe(true);
  expect(filtrado.avisos.filter((a) => a.fecha === '2026-12-05')).toHaveLength(1);

  // Control negativo: si el importe con marketplace MELI se deja de separar, el 05/12 ya no da los dos avisos de 1.000.
  const comprobar = async (tx: TransaccionPrueba) => {
    const r = await consultarEnSql(tx, n, '2026-12');
    const avisos = r.avisos.filter((a) => a.fecha === '2026-12-05').map((a) => [a.canal, a.resultado, a.monto_centavos, a.detalle.diferencia_centavos]);
    expect(avisos).toHaveLength(2);
    expect(avisos).toEqual(expect.arrayContaining(esperados05));
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      "case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' and v_cuenta_delivery is not null then v_cuenta_delivery else v.billetera_mp_id end as clave\n      from public.ventas_pasarela v",
      "v.billetera_mp_id as clave\n      from public.ventas_pasarela v");
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal|to have length/);
  });
}, 120_000);

test('#355 B1 · sin ventas de Fudo vale cero solo dentro del rango de una importación de Fudo; fuera, esperando importación', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  await importarFudo(n, [
    { fecha: '2026-12-09', venta: 'V-B1-09', importe: '100000' },
    { fecha: '2026-12-10', venta: 'V-B1-10', importe: '200000' },
  ], 'a');
  await importarMp(n, csvVentas([
    { op: 'MP-B1-07', creada: '2026-12-07T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-B1-09', creada: '2026-12-09T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-B1-10', creada: '2026-12-10T12:00:00.000-03:00', bruto: '2.000,00' },
    { op: 'MP-B1-11', creada: '2026-12-11T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-B1-15', creada: '2026-12-15T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-B1-20', creada: '2026-12-20T12:00:00.000-03:00', bruto: '1.000,00' },
  ]));
  const esperado = {
    '2026-12-07': 'esperando_importacion:100000',
    '2026-12-09': 'sin_aviso',
    '2026-12-10': 'sin_aviso',
    '2026-12-11': 'esperando_importacion:100000',
    '2026-12-15': 'esperando_importacion:100000',
    '2026-12-20': 'esperando_importacion:100000',
  };
  expect(resultados(await consultar(n, '2026-12'))).toEqual(esperado);

  // Control negativo: quitar el límite de cobertura de Fudo convierte los días 07, 11, 15 y 20 en sobrantes falsos.
  const comprobar = async (tx: TransaccionPrueba) => expect(resultados(await consultarEnSql(tx, n, '2026-12'))).toEqual(esperado);
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      'if v_dia.hay_mp and not v_dia.hay_fudo and v_dia.fudo_cubierto then', 'if v_dia.hay_mp and not v_dia.hay_fudo then');
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal/);
  });

  // El rango de cobertura sale de toda la importación de Fudo, aunque cruce de mes.
  const m = await cobros(await libroB2('2026-11-01'));
  await importarFudo(m, [
    { fecha: '2026-11-30', venta: 'V-B1-NOV', importe: '100000' },
    { fecha: '2026-12-02', venta: 'V-B1-DIC', importe: '200000' },
  ], 'b');
  await importarMp(m, csvVentas([
    { op: 'MP-B1-NOV', creada: '2026-11-30T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-B1-DIC01', creada: '2026-12-01T12:00:00.000-03:00', bruto: '3.000,00' },
    { op: 'MP-B1-DIC02', creada: '2026-12-02T12:00:00.000-03:00', bruto: '2.000,00' },
  ]));
  expect(resultados(await consultar(m, '2026-12'))).toEqual({
    '2026-12-01': 'desvio_mp_sin_arqueo:300000',
    '2026-12-02': 'sin_aviso',
  });
}, 120_000);

test('#355 B2 · cobro MELI sin cuenta Delivery: el cobro y su propina quedan como QR', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  await importarFudo(n, [{ fecha: '2026-12-04', venta: 'V-B2-04', importe: '500000' }], 'c');
  await importarMp(n, csvVentas([{ op: 'MP-B2-04', creada: '2026-12-04T12:00:00.000-03:00', bruto: '5.000,00' }]));
  await conPostgres((bd) => bd`update public.ventas_pasarela set marketplace = 'MELI' where libro_id = ${n.libro} and operacion_id = 'MP-B2-04'`);
  await importarMovs(n, [
    'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
    '0,00;5.500,00;0,00;5.500,00',
    '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    '04-12-2026;Liquidación de dinero;MP-B2-04;5.000,00;5.000,00',
    '04-12-2026;Transferencia recibida Propina;TIP-B2-04;500,00;5.500,00',
  ].join('\n'));
  // La cuenta Delivery no existe en este libro (se le quita el rol después de las importaciones para probar la consulta).
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.cuentas disable trigger user`;
    await tx`update public.cuentas set rol = null where libro_id = ${n.libro} and rol = 'mp_delivery_a_acreditar'`;
    await tx`alter table public.cuentas enable trigger user`;
  }));

  const d = await consultar(n, '2026-12');
  expect(resultados(d)).toEqual({ '2026-12-04': 'sin_aviso' });
  const fila = d.sin_aviso.find((x) => x.fecha === '2026-12-04')!;
  expect(fila).toMatchObject({ canal: 'mp', billetera_id: n.billetera });
  expect(fila.detalle).toMatchObject({ total_fudo_centavos: '500000', total_mp_centavos: '500000', propinas_mp_centavos: '50000' });

  // Control negativo: quitar la condición de cuenta deja la clave nula y el cobro desaparece de la comparación.
  const comprobar = async (tx: TransaccionPrueba) => {
    const r = await consultarEnSql(tx, n, '2026-12');
    expect(resultados(r)).toEqual({ '2026-12-04': 'sin_aviso' });
    expect(r.sin_aviso.find((x) => x.fecha === '2026-12-04')!.detalle.propinas_mp_centavos).toBe('50000');
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      "case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' and v_cuenta_delivery is not null then v_cuenta_delivery else v.billetera_mp_id end as clave",
      "case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' then v_cuenta_delivery else v.billetera_mp_id end as clave");
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal/);
  });
  // Control negativo (opcional): la propina MELI de mp_propinas también usa la cuenta Delivery solo si existe.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      "case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' and v_cuenta_delivery is not null then v_cuenta_delivery else m.billetera_mp_id end as clave",
      "case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' then v_cuenta_delivery else m.billetera_mp_id end as clave");
    await expect(comprobar(tx)).rejects.toThrow(/to have property|to be/);
  });
}, 120_000);

test('#355 B3 · Delivery no se compara sin marketplace informado; una importación vieja y otra nueva conviven', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  await cuentaDelivery(n);
  await importarFudo(n, [
    { fecha: '2026-12-03', venta: 'V-B3-QR', importe: '500000' },
    { fecha: '2026-12-03', venta: 'V-B3-DEL', importe: '500000', medio: 'Mercado Pago Delivery' },
  ], 'd');
  await importarMp(n, csvVentas([{ op: 'MP-B3-03', creada: '2026-12-03T12:00:00.000-03:00', bruto: '5.000,00' }]));
  const d = await consultar(n, '2026-12');
  expect(d.avisos).toEqual([]);
  expect(d.sin_aviso).toHaveLength(1);
  expect(d.sin_aviso[0]).toMatchObject({ fecha: '2026-12-03', canal: 'mp', billetera_id: n.billetera });
  expect(resultados(d)).toEqual({ '2026-12-03': 'sin_aviso' });

  // Control negativo: tratar como «con marketplace» una importación vieja habilita Delivery y genera un falta falso.
  const comprobar = async (tx: TransaccionPrueba) => {
    const r = await consultarEnSql(tx, n, '2026-12');
    expect(r.avisos).toEqual([]);
    expect(r.sin_aviso).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)', 'having bool_or(f.marketplace_informado)', 'having true');
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal/);
  });

  const m = await cobros(await libroB2('2026-12-01'));
  await cuentaDelivery(m);
  await importarFudo(m, [
    { fecha: '2026-12-03', venta: 'V-B3M-QR03', importe: '200000' },
    { fecha: '2026-12-03', venta: 'V-B3M-DEL03', importe: '300000', medio: 'Mercado Pago Delivery' },
    { fecha: '2026-12-04', venta: 'V-B3M-QR04', importe: '400000' },
    { fecha: '2026-12-04', venta: 'V-B3M-DEL04', importe: '100000', medio: 'Mercado Pago Delivery' },
  ], 'e');
  await importarMp(m, csvVentas([{ op: 'MP-B3M-03', creada: '2026-12-03T12:00:00.000-03:00', bruto: '2.000,00' }]));
  await importarMp(m, csvVentas([
    { op: 'MP-B3M-QR04', creada: '2026-12-04T12:00:00.000-03:00', bruto: '4.000,00' },
    { op: 'MP-B3M-DEL04', creada: '2026-12-04T13:00:00.000-03:00', bruto: '1.000,00' },
  ]));
  await conPostgres((bd) => bd`update public.ventas_pasarela set marketplace = 'MELI' where libro_id = ${m.libro} and operacion_id = 'MP-B3M-DEL04'`);
  const mezcla = await consultar(m, '2026-12');
  expect(mezcla.avisos).toEqual([]);
  expect(mezcla.sin_aviso.filter((x) => x.fecha === '2026-12-03').map((x) => x.canal)).toEqual(['mp']);
  expect(mezcla.sin_aviso.filter((x) => x.fecha === '2026-12-04').map((x) => x.canal).sort()).toEqual(['delivery', 'mp']);
  expect(mezcla.sin_aviso.find((x) => x.fecha === '2026-12-04' && x.canal === 'delivery')!.detalle)
    .toMatchObject({ total_fudo_centavos: '100000', total_mp_centavos: '100000' });
}, 120_000);

test('#355 propina dentro de un cobro QR: Fudo 30.000 + propina 1.500 contra MP 31.500 da sobra 1.500', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  await importarFudo(n, [{ fecha: '2026-12-03', venta: 'V-P-03', importe: '3000000', propina: '150000' }], 'f');
  await importarMp(n, csvVentas([{ op: 'MP-P-03', creada: '2026-12-03T12:00:00.000-03:00', bruto: '31.500,00' }]));
  const d = await consultar(n, '2026-12');
  expect(resultados(d)).toEqual({ '2026-12-03': 'desvio_mp_sin_arqueo:150000' });
  expect(d.avisos[0]).toMatchObject({ fecha: '2026-12-03', resultado: 'desvio_mp_sin_arqueo', monto_centavos: '150000' });
  expect(d.avisos[0].detalle).toMatchObject({
    total_fudo_centavos: '3000000', propinas_fudo_centavos: '150000', propinas_mp_centavos: '0',
    total_mp_centavos: '3150000', diferencia_centavos: '-150000',
  });
}, 120_000);

test('#355 R2 · un cobro importado después de cerrado su mes no cuenta para el desvío de ese mes ni en su cobertura', async () => {
  const n = await cobros(await libroB2('2026-10-01'));
  await importarFudo(n, [
    { fecha: '2026-10-30', venta: 'V-R2-OCT30', importe: '190000' },
    { fecha: '2026-10-31', venta: 'V-R2-OCT31', importe: '50000' },
    { fecha: '2026-11-03', venta: 'V-R2-NOV03', importe: '200000' },
  ], 'a');
  await resumen(n, '2026-10-30');
  await resumen(n, '2026-10-31');
  const { id: cierre } = await conEstado(preparar(
    solicitud(n.persona.token, `/libros/${n.libro}/periodos`, 'POST', { mes: '2026-10', resultado_control: 'ok' }), contexto(n.libro)), 201);
  await conEstado(aprobar(solicitud(n.persona.token, `/cierres/${cierre}`, 'POST', { segundo_factor: n.persona.segundoFactor() }), contexto(cierre)), 200);

  // Octubre cerrado guarda un cobro de 1.000 con una importación posterior al cierre, junto con uno de noviembre.
  const importacion = await conPostgres(async (bd) => bd.begin(async (tx) => {
    const [{ id }] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal, importado_en)
      values (${n.libro}, 'mercado_pago_ventas', ${randomUUID().replaceAll('-', '').repeat(2)}, 'r2-post-cierre.csv',
        ${n.acreditar}, 2, ${n.persona.id}, 'persona', 'api', now())
      returning id`;
    for (const [op, fecha, bruto] of [
      ['MP-R2-OCT', '2026-10-30T15:00:00-03:00', 100000],
      ['MP-R2-NOV', '2026-11-03T15:00:00-03:00', 200000],
    ] as const) {
      await tx`insert into public.ventas_pasarela (libro_id, pasarela, billetera_mp_id, cuenta_acreditar_id, importacion_id,
        operacion_id, creada_en, aprobada_en, estado, bruto_centavos)
        values (${n.libro}, 'mercado_pago', ${n.billetera}, ${n.acreditar}, ${id}, ${op}, ${fecha}::timestamptz, ${fecha}::timestamptz, 'approved', ${bruto})`;
    }
    return id;
  }));
  expect(importacion).toBeTruthy();

  const octubreEsperando = {
    '2026-10-30': 'esperando_importacion:190000',
    '2026-10-31': 'esperando_importacion:50000',
  };
  expect(resultados(await consultar(n, '2026-10'))).toEqual(octubreEsperando);
  expect(resultados(await consultar(n, '2026-11'))).toEqual({ '2026-11-03': 'sin_aviso' });

  // Control negativo: sin la exclusión por cierre, octubre vuelve a los desvíos falsos de 900 y 500.
  const comprobar = async (tx: TransaccionPrueba) => expect(resultados(await consultarEnSql(tx, n, '2026-10'))).toEqual(octubreEsperando);
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      'and pe.aprobado_en is not null and i.importado_en > pe.aprobado_en', 'and false');
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal/);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      'and pe.aprobado_en is not null and i.importado_en > pe.aprobado_en', 'and false');
    expect(resultados(await consultarEnSql(tx, n, '2026-10'))).toEqual({
      '2026-10-30': 'desvio_mp_sin_arqueo:90000',
      '2026-10-31': 'desvio_mp_sin_pagos_en_reporte:50000',
    });
  });

  // Un cobro importado antes del cierre sigue contando igual.
  const pre = await cobros(await libroB2('2026-10-01'));
  await importarFudo(pre, [{ fecha: '2026-10-30', venta: 'V-R2-PRE', importe: '70000' }], 'b');
  await resumen(pre, '2026-10-30');
  await importarMp(pre, csvVentas([{ op: 'MP-R2-PRE', creada: '2026-10-30T12:00:00.000-03:00', bruto: '700,00' }]));
  const { id: cierrePre } = await conEstado(preparar(
    solicitud(pre.persona.token, `/libros/${pre.libro}/periodos`, 'POST', { mes: '2026-10', resultado_control: 'ok' }), contexto(pre.libro)), 201);
  await conEstado(aprobar(solicitud(pre.persona.token, `/cierres/${cierrePre}`, 'POST', { segundo_factor: pre.persona.segundoFactor() }), contexto(cierrePre)), 200);
  expect(resultados(await consultar(pre, '2026-10'))).toEqual({ '2026-10-30': 'sin_aviso' });

  // Un mes reabierto y sin cierre vigente cuenta todo.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`update public.periodos set aprobado_por = null, nombre_aprobador = null, aprobado_en = null, motivo_diferencia = null,
      dimensiones_cierre = null where id = ${cierre}`;
    await tx`alter table public.periodos enable trigger user`;
  }));
  expect(resultados(await consultar(n, '2026-10'))).toEqual({
    '2026-10-30': 'desvio_mp_sin_arqueo:90000',
    '2026-10-31': 'desvio_mp_sin_pagos_en_reporte:50000',
  });
  expect(resultados(await consultar(n, '2026-11'))).toEqual({ '2026-11-03': 'sin_aviso' });
}, 120_000);

test('#355 B1b · dos importaciones de Fudo separadas no cubren el día sin ventas que queda entre ambas', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  await importarFudo(n, [
    { fecha: '2026-12-09', venta: 'V-B1B-09', importe: '100000' },
    { fecha: '2026-12-10', venta: 'V-B1B-10', importe: '200000' },
  ], '0');
  await importarFudo(n, [
    { fecha: '2026-12-15', venta: 'V-B1B-15', importe: '300000' },
    { fecha: '2026-12-16', venta: 'V-B1B-16', importe: '400000' },
  ], '1');
  await importarMp(n, csvVentas([
    { op: 'MP-B1B-09', creada: '2026-12-09T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-B1B-10', creada: '2026-12-10T12:00:00.000-03:00', bruto: '2.000,00' },
    { op: 'MP-B1B-12', creada: '2026-12-12T12:00:00.000-03:00', bruto: '1.000,00' },
    { op: 'MP-B1B-15', creada: '2026-12-15T12:00:00.000-03:00', bruto: '3.000,00' },
    { op: 'MP-B1B-16', creada: '2026-12-16T12:00:00.000-03:00', bruto: '4.000,00' },
  ]));
  const esperado = {
    '2026-12-09': 'sin_aviso',
    '2026-12-10': 'sin_aviso',
    '2026-12-12': 'esperando_importacion:100000',
    '2026-12-15': 'sin_aviso',
    '2026-12-16': 'sin_aviso',
  };
  expect(resultados(await consultar(n, '2026-12'))).toEqual(esperado);

  // Control negativo: unir todas las importaciones en un solo rango global cubriría el 12/12 y lo convertiría en desvío falso.
  const comprobar = async (tx: TransaccionPrueba) => expect(resultados(await consultarEnSql(tx, n, '2026-12'))).toEqual(esperado);
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      'select p.importacion_id, min(p.fecha) as desde, max(p.fecha) as hasta from public.propuestas p',
      'select null::uuid as importacion_id, min(p.fecha) as desde, max(p.fecha) as hasta from public.propuestas p');
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      'not p.descartada group by p.importacion_id),', 'not p.descartada),');
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal/);
  });
}, 120_000);

test('#355 B1c · una importación de Fudo descartada no cubre días y el día sin ventas queda esperando importación', async () => {
  const n = await cobros(await libroB2('2026-12-01'));
  await importarFudo(n, [{ fecha: '2026-12-10', venta: 'V-B1C-10', importe: '100000' }], '2');
  // Se fuerza el descarte en la base, como si la única venta de esa importación no hubiera sido venta.
  await conPostgres((bd) => bd`update public.propuestas set descartada = true, motivo_descarte = 'fudo_estado_no_venta'
    where libro_id = ${n.libro} and fudo_tipo = 'venta'`);
  await importarMp(n, csvVentas([{ op: 'MP-B1C-10', creada: '2026-12-10T12:00:00.000-03:00', bruto: '1.000,00' }]));

  const esperado = { '2026-12-10': 'esperando_importacion:100000' };
  expect(resultados(await consultar(n, '2026-12'))).toEqual(esperado);

  // Control negativo: si la cobertura incluyera la importación descartada, el 10/12 daría un desvío falso de 1.000.
  const comprobar = async (tx: TransaccionPrueba) => expect(resultados(await consultarEnSql(tx, n, '2026-12'))).toEqual(esperado);
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.consultar_desvio_mp(uuid,date,uuid)',
      "and not p.descartada group by p.importacion_id),", 'group by p.importacion_id),');
    await expect(comprobar(tx)).rejects.toThrow(/to deeply equal/);
    expect(resultados(await consultarEnSql(tx, n, '2026-12'))).toEqual({ '2026-12-10': 'desvio_mp_sin_arqueo:100000' });
  });
}, 120_000);
