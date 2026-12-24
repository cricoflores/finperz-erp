// #312 · Fudo reconoce pagos ya cargados por clave natural: entran solo los nuevos y se informan
// las diferencias y lo que ya estaba. Todos los datos son inventados (Café Ejemplo, noviembre 2026).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as cargarPlan, GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as confirmarResumen } from '../../apps/web/app/api/v1/libros/[id]/ventas-fudo/resumen/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { CUADRO_ESPERADO, borradoresMesEjemplo } from '../../fixtures/fudo-mes-ejemplo/generar';
import { ENCABEZADOS_FUDO, leerArchivoFudo } from '../../packages/importadores/src';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, despacharCorreosDePrueba, enTransaccionDePrueba, entrar, liberarMotor,
  prepararMotor, solicitud, type Sesion,
} from './entorno';

type Hojas = Record<string, (string | number)[][]>;
type FormatoFudo = 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja';
type Libro = { libroId: string; sujetoId: string; cuentas: Map<string, string> };

let dueno: Sesion;
let contador: Sesion;
let correoContador: string;
let secuencia = 0;

const borradores = borradoresMesEjemplo();
const ventasBase = () => copia(borradores.find((b) => b.formato === 'fudo_ventas')!.hojas) as Hojas;
const gastosBase = () => copia(borradores.find((b) => b.formato === 'fudo_gastos')!.hojas) as Hojas;
const movimientosBase = () => copia(borradores.find((b) => b.formato === 'fudo_movimientos_caja')!.hojas) as Hojas;
function copia<T>(valor: T): T {
  return JSON.parse(JSON.stringify(valor)) as T;
}

async function xlsx(hojas: Hojas) {
  const libro = new ExcelJS.Workbook();
  for (const [nombre, filas] of Object.entries(hojas)) {
    const hoja = libro.addWorksheet(nombre);
    for (const fila of filas) hoja.addRow(fila);
  }
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

function isoDesdeFecha(texto: string | number) {
  const valor = String(texto).trim();
  const arg = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(valor);
  if (arg) return `${arg[3]}-${arg[2].padStart(2, '0')}-${arg[1].padStart(2, '0')}`;
  return valor.slice(0, 10);
}

function diaDeFecha(texto: string | number) {
  const iso = isoDesdeFecha(texto);
  return parseInt(iso.slice(8, 10), 10);
}

function marcarArchivoDistinto(hojas: Hojas) {
  hojas.Notas = [['Copia de prueba con los mismos pagos']];
  return hojas;
}

function ventasHasta(hastaDia: number, sinAnulacion = false) {
  const hojas = ventasBase();
  const cfg = ENCABEZADOS_FUDO.ventas;
  const ventas = hojas[cfg.hojaVentas];
  const pagos = hojas[cfg.hojaPagos];
  const propinas = hojas[cfg.hojaPropinas];
  const ventasFiltradas = ventas.slice(4).filter((fila) =>
    !(sinAnulacion && String(fila[0]).includes('ANUL')) && diaDeFecha(fila[1]) <= hastaDia);
  const pagosFiltrados = pagos.slice(1).filter((fila) =>
    !(sinAnulacion && String(fila[0]).includes('ANUL')) && diaDeFecha(fila[1]) <= hastaDia);
  const idsPagos = new Set(pagosFiltrados.map((fila) => String(fila[0])));
  hojas[cfg.hojaVentas] = [...ventas.slice(0, 4), ...ventasFiltradas];
  hojas[cfg.hojaPagos] = [pagos[0], ...pagosFiltrados];
  hojas[cfg.hojaPropinas] = [propinas[0], ...propinas.slice(1).filter((fila) => idsPagos.has(String(fila[0])))];
  return hojas;
}

function cambiarPagoVenta(hojas: Hojas, ventaId: string, cambio: 'medio' | 'importe' | 'cancelado', valor: string) {
  const cfg = ENCABEZADOS_FUDO.ventas;
  const pagos = hojas[cfg.hojaPagos];
  const col = cambio === 'medio' ? cfg.pagos.medioPago : cambio === 'importe' ? cfg.pagos.importe : cfg.pagos.cancelado;
  const indice = (pagos[0] as string[]).indexOf(col);
  expect(indice).toBeGreaterThanOrEqual(0);
  for (const fila of pagos.slice(1)) {
    if (String(fila[0]) === ventaId) fila[indice] = valor;
  }
  if (cambio === 'medio') {
    const ventas = hojas[cfg.hojaVentas];
    const colMedio = (ventas[3] as string[]).indexOf(cfg.ventas.medioPago);
    for (const fila of ventas.slice(4)) if (String(fila[0]) === ventaId) fila[colMedio] = valor;
  }
  return hojas;
}

function agregarPagoVenta(hojas: Hojas, ventaId: string, fechaPago: string, medio: string, importe: string) {
  const cfg = ENCABEZADOS_FUDO.ventas;
  const pagos = hojas[cfg.hojaPagos];
  const header = pagos[0] as string[];
  const fila = header.map((columna) => {
    if (columna === cfg.pagos.ventaId) return ventaId;
    if (columna === cfg.pagos.fecha) return fechaPago;
    if (columna === cfg.pagos.medioPago) return medio;
    if (columna === cfg.pagos.importe) return importe;
    if (columna === cfg.pagos.cancelado) return 'No';
    if (columna === cfg.pagos.caja) return 'Caja Principal';
    return '';
  });
  pagos.push(fila);
  return hojas;
}

function ventasCustom(
  ventas: { id: string; fecha: string; total: string }[],
  pagos: { ventaId: string; fecha: string; medio: string; importe: string; cancelado?: string }[],
) {
  const cfg = ENCABEZADOS_FUDO.ventas;
  return {
    [cfg.hojaVentas]: [
      [cfg.ventas.id, cfg.ventas.fecha, cfg.ventas.estado, cfg.ventas.total],
      ...ventas.map((v) => [v.id, v.fecha, 'Cerrada', v.total]),
    ],
    [cfg.hojaPagos]: [
      [cfg.pagos.ventaId, cfg.pagos.fecha, cfg.pagos.medioPago, cfg.pagos.importe, cfg.pagos.cancelado],
      ...pagos.map((p) => [p.ventaId, p.fecha, p.medio, p.importe, p.cancelado ?? 'No']),
    ],
  } satisfies Hojas;
}

function gastosHasta(hastaDia: number) {
  const hojas = gastosBase();
  const cfg = ENCABEZADOS_FUDO.gastos;
  const gastos = hojas[cfg.hojaGastos];
  const pagos = hojas[cfg.hojaPagos];
  const gastosFiltrados = gastos.slice(4).filter((fila) => diaDeFecha(fila[1]) <= hastaDia);
  const ids = new Set(gastosFiltrados.map((fila) => String(fila[0])));
  hojas[cfg.hojaGastos] = [...gastos.slice(0, 4), ...gastosFiltrados];
  hojas[cfg.hojaPagos] = [...pagos.slice(0, 2), ...pagos.slice(2).filter((fila) => ids.has(String(fila[0])))];
  return hojas;
}

function cambiarImportePagoGasto(hojas: Hojas, pagoId: string, nuevoImporte: string) {
  const cfg = ENCABEZADOS_FUDO.gastos;
  const pagos = hojas[cfg.hojaPagos];
  const colPago = (pagos[1] as string[]).indexOf(cfg.pagos.pagoId);
  const colImporte = (pagos[1] as string[]).indexOf(cfg.pagos.importe);
  const colGasto = (pagos[1] as string[]).indexOf(cfg.pagos.gastoId);
  const gastos = hojas[cfg.hojaGastos];
  const colImporteGasto = (gastos[3] as string[]).indexOf(cfg.gastos.importe);
  for (const fila of pagos.slice(2)) {
    if (String(fila[colPago]) === pagoId) {
      fila[colImporte] = nuevoImporte;
      const gastoId = String(fila[colGasto]);
      for (const gasto of gastos.slice(4)) {
        if (String(gasto[0]) === gastoId) gasto[colImporteGasto] = nuevoImporte;
      }
    }
  }
  return hojas;
}

function agregarPagoGasto(hojas: Hojas, gastoId: string, pagoId: string, fecha: string, importe: string, medio: string) {
  const cfg = ENCABEZADOS_FUDO.gastos;
  const pagos = hojas[cfg.hojaPagos];
  const header = pagos[1] as string[];
  const fila = header.map((columna) => {
    if (columna === cfg.pagos.gastoId) return gastoId;
    if (columna === cfg.pagos.pagoId) return pagoId;
    if (columna === cfg.pagos.fecha) return fecha;
    if (columna === cfg.pagos.importe) return importe;
    if (columna === cfg.pagos.medioPago) return medio;
    if (columna === cfg.pagos.deCaja) return 'Si';
    if (columna === cfg.pagos.caja) return 'Caja Principal';
    if (columna === cfg.pagos.cancelado) return 'No';
    return '';
  });
  pagos.push(fila);
  return hojas;
}

function gastosSinIdPago() {
  const hojas = gastosBase();
  const cfg = ENCABEZADOS_FUDO.gastos;
  const pagos = hojas[cfg.hojaPagos];
  const indice = (pagos[1] as string[]).indexOf(cfg.pagos.pagoId);
  expect(indice).toBeGreaterThanOrEqual(0);
  hojas[cfg.hojaPagos] = pagos.map((fila) => fila.filter((_, i) => i !== indice));
  return hojas;
}

function movimientosConExtra() {
  const hojas = movimientosBase();
  const hoja = hojas[ENCABEZADOS_FUDO.movimientosCaja.hoja];
  hoja.push(['M-20261123-311', '23/11/2026', 'Caja Principal', 'Egreso', '5.000,00', 'Titular Ejemplo', 'Gasto de prueba', 'No']);
  return hojas;
}

function movimientosSinId() {
  const hojas = movimientosBase();
  const cfg = ENCABEZADOS_FUDO.movimientosCaja;
  const filas = hojas[cfg.hoja];
  const indice = (filas[3] as string[]).indexOf(cfg.columnas.id);
  expect(indice).toBeGreaterThanOrEqual(0);
  hojas[cfg.hoja] = filas.map((fila) => fila.filter((_, i) => i !== indice));
  return hojas;
}

async function crearLibro(nombre: string, desde = '2026-01-01'): Promise<Libro> {
  secuencia += 1;
  const { id: sujetoId } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: `${nombre} ${secuencia}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'A de prueba', desde,
  })), 201);
  const detalle = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200) as {
    libros: { id: string; nombre: string }[];
  };
  const libroId = detalle.libros.find((item) => item.nombre === 'Negocio')!.id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libroId}/cuentas`, 'POST'), contexto(libroId)), 201);
  const plan = await conEstado(listarCuentas(solicitud(dueno.token, `/libros/${libroId}/cuentas`), contexto(libroId)), 200) as {
    codigo: string; id: string;
  }[];
  return { libroId, sujetoId, cuentas: new Map(plan.map((item) => [item.codigo, item.id])) };
}

function subir(
  sesion: Sesion, libro: string, formato: FormatoFudo, nombre: string, bytes: Uint8Array, clave = randomUUID(),
) {
  return importarFudoRuta(solicitud(sesion.token, `/libros/${libro}/importaciones/fudo`, 'POST', {
    formato, nombre_archivo: nombre, contenido_base64: Buffer.from(bytes).toString('base64'),
  }, clave), contexto(libro));
}

async function importar(
  libro: Libro, formato: FormatoFudo, hojas: Hojas, nombre: string, sesion = dueno, clave = randomUUID(),
) {
  return conEstado(subir(sesion, libro.libroId, formato, nombre, await xlsx(hojas), clave), 201);
}

async function configurarMedios(libro: Libro, nombres = ['Efectivo', 'Mercado Pago QR', 'Billetera Nueva Ejemplo', 'PedidosYa']) {
  const destinos: Record<string, [string, 'salon' | 'delivery']> = {
    Efectivo: ['1.1.01.01', 'salon'],
    'Mercado Pago QR': ['1.1.01.06', 'salon'],
    'Billetera Nueva Ejemplo': ['1.1.01.06', 'salon'],
    PedidosYa: ['1.1.01.06', 'delivery'],
  };
  for (const nombre of nombres) {
    const [codigo, canal] = destinos[nombre];
    await conEstado(configurarMedio(solicitud(dueno.token, `/libros/${libro.libroId}/medios-pago`, 'PUT', {
      nombre, tipo_destino: 'cuenta', cuenta_id: libro.cuentas.get(codigo), canal,
    }), contexto(libro.libroId)), 200);
  }
}

function fechasDePagos(hojas: Hojas) {
  const cfg = ENCABEZADOS_FUDO.ventas;
  const pagos = hojas[cfg.hojaPagos].slice(1);
  return [...new Set(pagos.map((fila) => isoDesdeFecha(fila[1])))].sort();
}

async function confirmarDiasVentas(libro: Libro, fechas: string[]) {
  for (const fecha of fechas) {
    const [propina] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.propuestas
      where libro_id = ${libro.libroId} and fecha = ${fecha}::date and fudo_propina > 0
        and asiento_id is null and not descartada limit 1`);
    if (propina) {
      await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${propina.id}`, 'PATCH', {
        aprobar_revision_propina: true,
      }), contexto(propina.id)), 200);
    }
    await conEstado(confirmarResumen(solicitud(dueno.token, `/libros/${libro.libroId}/ventas-fudo/resumen`, 'POST', {
      fecha,
    }), contexto(libro.libroId)), 200);
  }
}

async function contar(libro: string) {
  return conPostgres((bd) => bd.begin(async (tx) => {
    const [fila] = await tx<{ importaciones: number; propuestas: number; claves: number }[]>`
      select
        (select count(*)::int from public.importaciones where libro_id = ${libro}) as importaciones,
        (select count(*)::int from public.propuestas where libro_id = ${libro}) as propuestas,
        (select count(distinct fudo_clave)::int from public.propuestas where libro_id = ${libro}) as claves`;
    return fila;
  }));
}

async function datosImportacion(libro: string, formato: FormatoFudo, hojas: Hojas, nombre: string) {
  const bytes = await xlsx(hojas);
  const resumen = await leerArchivoFudo(formato, bytes);
  const fila = (m: Awaited<ReturnType<typeof leerArchivoFudo>>['movimientos'][number], cancelado: boolean) => ({
    linea: m.linea, fecha: m.fecha, concepto: m.concepto, sentido: m.sentido, importe: m.importe.toString(),
    propina: m.propina.toString(), medio_pago: m.medioPago, tipo_movimiento: m.tipoMovimiento, venta_id: m.ventaId,
    canal_origen: m.canalOrigen, cancelado,
    detalle: {
      hoja: m.hoja, proveedor: m.proveedor, cliente: m.cliente, comentario: m.comentario,
      estado_origen: m.estadoOrigen, de_caja: m.deCaja, caja: m.caja,
      hora_venta: m.horaVenta !== null && m.horaVenta !== undefined ? String(m.horaVenta) : null,
      ...(m.pagoId ? { pago_id: m.pagoId } : {}),
    },
    requiere_ia: m.requiereIa,
  });
  return {
    libro_id: libro, formato, nombre_archivo: nombre,
    huella: createHash('sha256').update(bytes).digest('hex'),
    filas: resumen.movimientos.map((m) => fila(m, false)),
    cancelados: resumen.cancelados.map((m) => fila(m, true)),
  };
}

async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`
    select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

async function cerrarMesSql(libro: string, mes: string) {
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
        preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, ${mes}::date, 'ok', ${dueno.id}, 'persona', 'api', ${dueno.id}, 'Dueño de Ejemplo', now())`;
    await tx`alter table public.periodos enable trigger user`;
  }));
}

async function habilitarContador(libro: Libro) {
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${libro.sujetoId}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(libro.sujetoId)), 201);
  await despacharCorreosDePrueba();
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${libro.sujetoId}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: ['ver', 'confirmar_propuestas'],
  }), contexto(libro.sujetoId)), 200);
}

async function conEsperaEnImportacion<T>(prueba: () => Promise<T>) {
  await conPostgres((bd) => bd.unsafe(`
    create or replace function public.espera_importacion_312() returns trigger language plpgsql as $$
    begin perform pg_sleep(0.35); return new; end $$;
    drop trigger if exists espera_importacion_312 on public.importaciones;
    create trigger espera_importacion_312 before insert on public.importaciones
      for each row execute function public.espera_importacion_312();`));
  try {
    return await prueba();
  } finally {
    await conPostgres((bd) => bd.unsafe(`
      drop trigger if exists espera_importacion_312 on public.importaciones;
      drop function if exists public.espera_importacion_312();`));
  }
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-312-${randomUUID()}@example.com`, true);
  correoContador = `contador-312-${randomUUID()}@example.com`;
  contador = await entrar(correoContador, true);
}, 90_000);

afterAll(liberarMotor);

test('caso 1 · 1.ª quincena y después el mes completo: entran 21, ya 19, propina 250 y total 40', async () => {
  const libro = await crearLibro('Café Ejemplo caso 1');
  const quincena = await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  expect(quincena).toMatchObject({ propuestas: 19, ya_importadas: 0, pagos_no_coinciden: [], total_propinas_centavos: '15000' });

  const mes = await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  expect(mes).toMatchObject({ propuestas: 21, ya_importadas: 19, pagos_no_coinciden: [], total_propinas_centavos: '25000' });
  expect(mes.meses_archivo).toEqual(['2026-11']);

  const [fila] = await conPostgres((bd) => bd<{ propuestas: number; neto: string }[]>`
    select count(*)::int as propuestas,
      coalesce(sum(case when fudo_tipo = 'anulacion' or sentido = 'salida' then -importe else importe end), 0)::text as neto
    from public.propuestas where libro_id = ${libro.libroId} and not descartada`);
  expect(fila).toEqual({ propuestas: 40, neto: String(CUADRO_ESPERADO.ventasTotalesSinPropinasCentavos) });
});

test('caso 2 · mes completo y después la 1.ª quincena: 0 nuevas, 19 ya estaban y no crea importación', async () => {
  const libro = await crearLibro('Café Ejemplo caso 2');
  await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const antes = await contar(libro.libroId);
  const segunda = await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  expect(segunda).toMatchObject({ id: null, propuestas: 0, ya_importadas: 19, pagos_no_coinciden: [] });
  expect(await contar(libro.libroId)).toEqual(antes);
});

test('caso 3 · con la 1.ª quincena confirmada, el mes completo entra igual y las ventas finales cuadran', async () => {
  const libro = await crearLibro('Café Ejemplo caso 3');
  await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  await configurarMedios(libro);
  const fechasQuincena = fechasDePagos(ventasHasta(15));
  await confirmarDiasVentas(libro, fechasQuincena);
  const asientosAntes = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.asientos where libro_id = ${libro.libroId} order by id`);

  const mes = await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  expect(mes).toMatchObject({ propuestas: 21, ya_importadas: 19, total_propinas_centavos: '25000' });
  const asientosDespues = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.asientos where libro_id = ${libro.libroId} order by id`);
  expect(asientosDespues).toEqual(asientosAntes);

  const fechasRestantes = fechasDePagos(ventasHasta(30)).filter((fecha) => !fechasQuincena.includes(fecha));
  await confirmarDiasVentas(libro, fechasRestantes);
  const [ventas] = await conPostgres((bd) => bd<{ total: string }[]>`
    select coalesce(sum(r.haber - r.debe), 0)::text as total
    from public.renglones r join public.asientos a on a.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id
    where a.libro_id = ${libro.libroId} and c.rol in ('ventas_salon', 'ventas_delivery')`);
  expect(ventas.total).toBe(String(CUADRO_ESPERADO.ventasTotalesSinPropinasCentavos));
}, 60_000);

test('caso 4 y D1 · anulación nueva de una venta ya cargada entra', async () => {
  const libro = await crearLibro('Café Ejemplo caso 4');
  await importar(libro, 'fudo_ventas', ventasHasta(30, true), 'ventas-sin-anulacion.xlsx');
  const completo = await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  expect(completo).toMatchObject({ propuestas: 1, ya_importadas: 39, pagos_no_coinciden: [] });
  const [anulacion] = await conPostgres((bd) => bd<{ fudo_tipo: string; sentido: string; importe: string }[]>`
    select fudo_tipo, sentido, importe::text from public.propuestas
    where libro_id = ${libro.libroId} and importacion_id = ${completo.id}`);
  expect(anulacion).toEqual({ fudo_tipo: 'anulacion', sentido: 'salida', importe: '420000' });

  // La anulación puede venir como pago negativo del mismo Id. Venta ya cargado.
  const libroMismoId = await crearLibro('Café Ejemplo anulación mismo Id');
  const simple = ventasCustom(
    [{ id: 'V-ANUL-311', fecha: '15/11/2026', total: '1.000,00' }],
    [{ ventaId: 'V-ANUL-311', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' }],
  );
  await importar(libroMismoId, 'fudo_ventas', simple, 'venta-simple.xlsx');
  const conAnulacion = ventasCustom(
    [{ id: 'V-ANUL-311', fecha: '15/11/2026', total: '1.000,00' }],
    [
      { ventaId: 'V-ANUL-311', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' },
      { ventaId: 'V-ANUL-311', fecha: '15/11/2026 11:00', medio: 'Efectivo', importe: '-1.000,00' },
    ],
  );
  const anulacionMismoId = await importar(libroMismoId, 'fudo_ventas', conAnulacion, 'venta-con-anulacion.xlsx');
  expect(anulacionMismoId).toMatchObject({ propuestas: 1, ya_importadas: 1, pagos_no_coinciden: [] });
  const [nueva] = await conPostgres((bd) => bd<{ fudo_tipo: string; sentido: string }[]>`
    select fudo_tipo, sentido from public.propuestas
    where libro_id = ${libroMismoId.libroId} and importacion_id = ${anulacionMismoId.id}`);
  expect(nueva).toEqual({ fudo_tipo: 'anulacion', sentido: 'salida' });
});

test('caso 5 · descartado por neto cero no resucita con un archivo distinto', async () => {
  const libro = await crearLibro('Café Ejemplo caso 5');
  const neto = ventasCustom(
    [
      { id: 'V-NETO-1', fecha: '15/11/2026', total: '1.000,00' },
      { id: 'V-NETO-2', fecha: '15/11/2026', total: '-1.000,00' },
    ],
    [
      { ventaId: 'V-NETO-1', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' },
      { ventaId: 'V-NETO-2', fecha: '15/11/2026 11:00', medio: 'Efectivo', importe: '-1.000,00' },
    ],
  );
  const primera = await importar(libro, 'fudo_ventas', neto, 'neto-cero.xlsx');
  expect(primera.propuestas).toBe(2);
  await configurarMedios(libro, ['Efectivo']);
  const resumen = await conEstado(confirmarResumen(solicitud(dueno.token,
    `/libros/${libro.libroId}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-15' }), contexto(libro.libroId)), 200);
  expect(resumen).toBeDefined();
  const descartadas = await conPostgres((bd) => bd<{ descartada: boolean; motivo_descarte: string }[]>`
    select descartada, motivo_descarte from public.propuestas where libro_id = ${libro.libroId} order by linea`);
  expect(descartadas).toEqual(Array(2).fill({ descartada: true, motivo_descarte: 'neto_cero_del_dia' }));

  const copiaDistinta = marcarArchivoDistinto(copia(neto));
  const segunda = await importar(libro, 'fudo_ventas', copiaDistinta, 'neto-cero-copia.xlsx');
  expect(segunda).toMatchObject({ id: null, propuestas: 0, ya_importadas: 2, pagos_no_coinciden: [] });
  const siguen = await conPostgres((bd) => bd<{ descartada: boolean; motivo_descarte: string }[]>`
    select descartada, motivo_descarte from public.propuestas where libro_id = ${libro.libroId} order by linea`);
  expect(siguen).toEqual(descartadas);
});

test('caso 6 · venta ya cargada que cambió medio, importe o recibió otro pago: no entra y se informa', async () => {
  const libro = await crearLibro('Café Ejemplo caso 6');
  await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const antes = await conPostgres((bd) => bd<{ id: string; importe: string; medio: string }[]>`
    select p.id, p.importe::text, m.nombre as medio from public.propuestas p
      left join public.medios_pago m on m.id = p.medio_pago_id
    where p.libro_id = ${libro.libroId} and p.fudo_venta_id = 'V-20261108-01'`);

  const medioCambiado = cambiarPagoVenta(ventasHasta(30), 'V-20261108-01', 'medio', 'Efectivo');
  const porMedio = await importar(libro, 'fudo_ventas', medioCambiado, 'ventas-medio-cambiado.xlsx');
  expect(porMedio).toMatchObject({ id: null, propuestas: 0, ya_importadas: 39 });
  expect(porMedio.pagos_no_coinciden).toHaveLength(1);
  expect(porMedio.pagos_no_coinciden[0]).toMatchObject({
    formato: 'fudo_ventas', tipo: 'venta', id: 'V-20261108-01', fecha: '2026-11-08', medio_pago: 'Efectivo', cancelado: false,
  });
  expect(porMedio.pagos_no_coinciden[0].importe_centavos).toMatch(/^\d+$/);

  const importeCambiado = cambiarPagoVenta(ventasHasta(30), 'V-20261108-01', 'importe', '1,00');
  const porImporte = await importar(libro, 'fudo_ventas', importeCambiado, 'ventas-importe-cambiado.xlsx');
  expect(porImporte).toMatchObject({ id: null, propuestas: 0, ya_importadas: 39 });
  expect(porImporte.pagos_no_coinciden).toHaveLength(1);
  expect(porImporte.pagos_no_coinciden[0]).toMatchObject({
    id: 'V-20261108-01', fecha: '2026-11-08', medio_pago: 'Mercado Pago QR', importe_centavos: '100',
  });

  const pagoAgregado = agregarPagoVenta(ventasHasta(30), 'V-20261108-01', '08/11/2026 12:00', 'Efectivo', '1.000,00');
  const porAgregado = await importar(libro, 'fudo_ventas', pagoAgregado, 'ventas-pago-agregado.xlsx');
  expect(porAgregado).toMatchObject({ id: null, propuestas: 0, ya_importadas: 40 });
  expect(porAgregado.pagos_no_coinciden).toHaveLength(1);
  expect(porAgregado.pagos_no_coinciden[0]).toMatchObject({
    id: 'V-20261108-01', fecha: '2026-11-08', medio_pago: 'Efectivo', importe_centavos: '100000',
  });

  const despues = await conPostgres((bd) => bd<{ id: string; importe: string; medio: string }[]>`
    select p.id, p.importe::text, m.nombre as medio from public.propuestas p
      left join public.medios_pago m on m.id = p.medio_pago_id
    where p.libro_id = ${libro.libroId} and p.fudo_venta_id = 'V-20261108-01'`);
  expect(despues).toEqual(antes);
});

test('caso 7 · pago marcado Cancelado en Fudo se informa y no toca lo ya cargado', async () => {
  const libro = await crearLibro('Café Ejemplo caso 7');
  await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const cancelado = cambiarPagoVenta(ventasHasta(30), 'V-20261120-01', 'cancelado', 'Si');
  const resultado = await importar(libro, 'fudo_ventas', cancelado, 'ventas-cancelado.xlsx');
  expect(resultado).toMatchObject({ id: null, propuestas: 0, ya_importadas: 39, ventas_canceladas_omitidas: 1 });
  expect(resultado.pagos_no_coinciden).toHaveLength(1);
  expect(resultado.pagos_no_coinciden[0]).toMatchObject({
    id: 'V-20261120-01', fecha: '2026-11-20', cancelado: true,
  });
  const [total] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.propuestas where libro_id = ${libro.libroId} and fudo_venta_id = 'V-20261120-01'`);
  expect(total.n).toBe(1);
});

test('casos 8, 9 y 10 · Gastos: parcial, diferencia por Id. Pago y pago nuevo del mismo gasto', async () => {
  const parcialLibro = await crearLibro('Café Ejemplo gastos parcial');
  const primera = await importar(parcialLibro, 'fudo_gastos', gastosHasta(14), 'gastos-parcial.xlsx');
  expect(primera).toMatchObject({ propuestas: 4, ya_importadas: 0 });
  const segunda = await importar(parcialLibro, 'fudo_gastos', gastosHasta(30), 'gastos-mes.xlsx');
  expect(segunda).toMatchObject({ propuestas: 4, ya_importadas: 4, pagos_no_coinciden: [] });
  const [suma] = await conPostgres((bd) => bd<{ n: number; total: string }[]>`
    select count(*)::int as n, coalesce(sum(importe), 0)::text as total
    from public.propuestas where libro_id = ${parcialLibro.libroId} and not descartada`);
  expect(suma).toEqual({ n: 8, total: String(CUADRO_ESPERADO.gastosCajaTotalCentavos) });

  const diferenciaLibro = await crearLibro('Café Ejemplo gasto distinto');
  await importar(diferenciaLibro, 'fudo_gastos', gastosHasta(30), 'gastos-mes.xlsx');
  const cambiado = cambiarImportePagoGasto(gastosHasta(30), 'P-G-20261111-02', '22.400,00');
  const diferencia = await importar(diferenciaLibro, 'fudo_gastos', cambiado, 'gastos-cambiado.xlsx');
  expect(diferencia).toMatchObject({ id: null, propuestas: 0, ya_importadas: 7 });
  expect(diferencia.pagos_no_coinciden).toHaveLength(1);
  expect(diferencia.pagos_no_coinciden[0]).toMatchObject({
    formato: 'fudo_gastos', tipo: 'gasto', id: 'G-20261111-02', pago_id: 'P-G-20261111-02',
    fecha: '2026-11-11', medio_pago: 'Efectivo', importe_centavos: '2240000', cancelado: false,
  });
  const [original] = await conPostgres((bd) => bd<{ importe: string }[]>`
    select importe::text from public.propuestas
    where libro_id = ${diferenciaLibro.libroId} and fudo_venta_id = 'G-20261111-02'`);
  expect(original.importe).toBe('2235050');

  const pagosLibro = await crearLibro('Café Ejemplo gasto otro pago');
  await importar(pagosLibro, 'fudo_gastos', gastosHasta(30), 'gastos-mes.xlsx');
  const conOtroPago = agregarPagoGasto(gastosHasta(30), 'G-20261127-04', 'P-EXTRA-311', '27/11/2026', '1.000,00', 'Efectivo');
  const nuevoPago = await importar(pagosLibro, 'fudo_gastos', conOtroPago, 'gastos-otro-pago.xlsx');
  expect(nuevoPago).toMatchObject({ propuestas: 1, ya_importadas: 8, pagos_no_coinciden: [] });
  const [extra] = await conPostgres((bd) => bd<{ pago_id: string; importe: string }[]>`
    select fudo_detalle->>'pago_id' as pago_id, importe::text from public.propuestas
    where libro_id = ${pagosLibro.libroId} and fudo_detalle->>'pago_id' = 'P-EXTRA-311'`);
  expect(extra).toEqual({ pago_id: 'P-EXTRA-311', importe: '100000' });
});

test('caso 11 · Movimientos: retiro ya cargado y movimiento nuevo entra', async () => {
  const libro = await crearLibro('Café Ejemplo caso 11');
  const primera = await importar(libro, 'fudo_movimientos_caja', movimientosBase(), 'movimientos.xlsx');
  expect(primera).toMatchObject({ propuestas: 1, ya_importadas: 0 });
  const segunda = await importar(libro, 'fudo_movimientos_caja', movimientosConExtra(), 'movimientos-extra.xlsx');
  expect(segunda).toMatchObject({ propuestas: 1, ya_importadas: 1, pagos_no_coinciden: [] });
  const [total] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.propuestas where libro_id = ${libro.libroId}`);
  expect(total.n).toBe(2);

  // Mismo Id de movimiento con fecha distinta: no entra y se informa como diferencia.
  const cambiado = movimientosBase();
  cambiado[ENCABEZADOS_FUDO.movimientosCaja.hoja][4][1] = '23/11/2026';
  const diferencia = await importar(libro, 'fudo_movimientos_caja', cambiado, 'movimientos-cambiado.xlsx');
  expect(diferencia).toMatchObject({ id: null, propuestas: 0, ya_importadas: 0 });
  expect(diferencia.pagos_no_coinciden).toHaveLength(1);
  expect(diferencia.pagos_no_coinciden[0]).toMatchObject({
    formato: 'fudo_movimientos_caja', tipo: 'movimiento_caja', id: 'M-20261122-01', fecha: '2026-11-23',
    medio_pago: null, importe_centavos: '4500000', cancelado: false,
  });
});

test('caso 12 · primero reconoce lo ya cargado y después rechaza los días de mes cerrado', async () => {
  const libro = await crearLibro('Café Ejemplo caso 12', '2026-11-01');
  await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  await cerrarMesSql(libro.libroId, '2026-11-01');
  const importacionesAntes = (await contar(libro.libroId)).importaciones;
  const resultado = await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  expect(resultado).toMatchObject({ id: null, propuestas: 0, ya_importadas: 19 });
  const rechazados = resultado.dias_rechazados as { fecha: string; renglones: number; motivo: string }[];
  expect(rechazados.reduce((total, dia) => total + dia.renglones, 0)).toBe(21);
  expect(rechazados.every((dia) => dia.fecha > '2026-11-15' && dia.motivo === 'Período cerrado (11/2026)')).toBe(true);
  expect(resultado.meses_archivo).toEqual(['2026-11']);
  expect((await contar(libro.libroId)).importaciones).toBe(importacionesAntes);
});

test('caso 13 · dos subidas simultáneas con dos sesiones no duplican: 40 pagos exactos', async () => {
  const libro = await crearLibro('Café Ejemplo caso 13');
  await habilitarContador(libro);
  await conEsperaEnImportacion(async () => {
    const [a, b] = await Promise.all([
      importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx', dueno),
      importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx', contador),
    ]);
    expect(Number(a.propuestas) + Number(b.propuestas)).toBe(40);
    expect(Number(a.ya_importadas) + Number(b.ya_importadas)).toBe(19);
  });
  const conteo = await contar(libro.libroId);
  expect(conteo).toMatchObject({ propuestas: 40 });
  const [unicas] = await conPostgres((bd) => bd<{ total: number; claves: number }[]>`
    select count(*)::int as total, count(distinct fudo_clave)::int as claves
    from public.propuestas where libro_id = ${libro.libroId} and fudo_tipo in ('venta', 'anulacion')`);
  expect(unicas).toEqual({ total: 40, claves: 40 });
}, 60_000);

test('caso 14 y migración · backfill sobre datos previos, sin cambios, con duplicado histórico tolerado', async () => {
  const libro = await crearLibro('Café Ejemplo caso 14');
  await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  await importar(libro, 'fudo_gastos', gastosHasta(14), 'gastos-parcial.xlsx');
  await importar(libro, 'fudo_movimientos_caja', movimientosBase(), 'movimientos.xlsx');

  const filasAntes = await conPostgres((bd) => bd<Record<string, unknown>[]>`
    select id::text, importe::text, fecha::text, sentido, cuenta_origen_id::text, contrapartida_id::text,
      fudo_tipo, fudo_venta_id, medio_pago_id::text, descartada, asiento_id::text
    from public.propuestas where libro_id = ${libro.libroId} order by id`);
  const asientosAntes = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${libro.libroId}`);

  // Simula el estado anterior a la migración: sin fudo_clave y sin Id. Pago guardado en Gastos.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`update public.propuestas set fudo_clave = null where libro_id = ${libro.libroId}`;
    await tx`update public.propuestas set fudo_detalle = fudo_detalle - 'pago_id'
      where libro_id = ${libro.libroId} and fudo_tipo = 'gasto'`;
  }));
  const duplicado = await conPostgres((bd) => bd.begin(async (tx) => {
    const [original] = await tx<{ id: string; importacion_id: string }[]>`
      select id, importacion_id from public.propuestas
      where libro_id = ${libro.libroId} and fudo_tipo = 'venta' and asiento_id is null
      order by linea limit 1`;
    const [importacion] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas,
        importado_por, actor_tipo, canal, fudo_resumen)
      select libro_id, formato, ${'b'.repeat(64)}, 'copia-vieja.xlsx', cuenta_origen_id, 1,
        importado_por, actor_tipo, canal, fudo_resumen
      from public.importaciones where id = ${original.importacion_id} returning id`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, regla_id, cliente_cuenta_id, medio_pago_id, fudo_tipo, fudo_propina,
        fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia)
      select libro_id, ${importacion.id}, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, regla_id, cliente_cuenta_id, medio_pago_id, fudo_tipo, fudo_propina,
        fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia
      from public.propuestas where id = ${original.id} returning id`;
    return { id: original.id, duplicadoId: (await tx<{ id: string }[]>`
      select id from public.propuestas where importacion_id = ${importacion.id}`)[0].id };
  }));

  const migracion = readFileSync(new URL('../../supabase/migrations/20261225130000_fudo_dedup_filas.sql', import.meta.url), 'utf8');
  const backfill = /-- BACKFILL_FUDO_CLAVE_INICIO\s+([\s\S]+?)\s+-- BACKFILL_FUDO_CLAVE_FIN/.exec(migracion)?.[1];
  expect(backfill).toBeDefined();
  await conPostgres((bd) => bd.unsafe(backfill!));

  const claves = await conPostgres((bd) => bd<{ id: string; fudo_clave: string | null }[]>`
    select id::text, fudo_clave from public.propuestas where libro_id = ${libro.libroId}`);
  const mapa = new Map(claves.map((fila) => [fila.id, fila.fudo_clave]));
  expect(mapa.get(duplicado.id)).toMatch(/^[0-9a-f]{64}$/);
  expect(mapa.get(duplicado.duplicadoId)).toBeNull();
  expect([...mapa.values()].filter((valor) => valor !== null)).toHaveLength(filasAntes.length);

  const filasDespues = await conPostgres((bd) => bd<Record<string, unknown>[]>`
    select id::text, importe::text, fecha::text, sentido, cuenta_origen_id::text, contrapartida_id::text,
      fudo_tipo, fudo_venta_id, medio_pago_id::text, descartada, asiento_id::text
    from public.propuestas where libro_id = ${libro.libroId} order by id`);
  const porId = new Map(filasDespues.map((fila) => [String(fila.id), fila]));
  for (const fila of filasAntes) {
    expect(porId.get(String(fila.id)), `fila previa ${String(fila.id)}`).toEqual(fila);
  }
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${libro.libroId}`)).toEqual(asientosAntes);

  // Reimportar después del backfill reconoce lo viejo (incluidos Gastos sin Id. Pago guardado) y suma lo nuevo.
  const ventas = await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  expect(ventas).toMatchObject({ propuestas: 21, ya_importadas: 19, pagos_no_coinciden: [] });
  const gastos = await importar(libro, 'fudo_gastos', gastosHasta(30), 'gastos-mes.xlsx');
  expect(gastos).toMatchObject({ propuestas: 4, ya_importadas: 4, pagos_no_coinciden: [] });
  const movimientos = await importar(libro, 'fudo_movimientos_caja', movimientosConExtra(), 'movimientos-extra.xlsx');
  expect(movimientos).toMatchObject({ propuestas: 1, ya_importadas: 1, pagos_no_coinciden: [] });
}, 60_000);

test('clave compuesta · Gastos sin Id. Pago y Movimientos sin Id tampoco duplican', async () => {
  const libroGastos = await crearLibro('Café Ejemplo gastos sin pagoId');
  await importar(libroGastos, 'fudo_gastos', gastosSinIdPago(), 'gastos-sin-pagoid.xlsx');
  const repetidoGastos = await importar(libroGastos, 'fudo_gastos', marcarArchivoDistinto(gastosSinIdPago()), 'gastos-sin-pagoid-copia.xlsx');
  expect(repetidoGastos).toMatchObject({ id: null, propuestas: 0, ya_importadas: 8, pagos_no_coinciden: [] });

  const libroMovs = await crearLibro('Café Ejemplo movimientos sin Id');
  await importar(libroMovs, 'fudo_movimientos_caja', movimientosSinId(), 'movimientos-sin-id.xlsx');
  const repetidoMovs = await importar(libroMovs, 'fudo_movimientos_caja', marcarArchivoDistinto(movimientosSinId()), 'movimientos-sin-id-copia.xlsx');
  expect(repetidoMovs).toMatchObject({ id: null, propuestas: 0, ya_importadas: 1, pagos_no_coinciden: [] });
});

// ---------- Controles negativos nuevos de #312 ----------

test('control negativo 1 · sin el índice único, un archivo solapado duplica', async () => {
  const libro = await crearLibro('Café Ejemplo control 1');
  await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  const datosMes = await datosImportacion(libro.libroId, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const ancla = `    elsif v_formato = 'fudo_ventas' then
      v_estado := case
        when exists (select 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_clave = v_clave) then 'ya'`;
  const reemplazo = `    elsif v_formato = 'fudo_ventas' then
      v_estado := case
        when exists (select 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_clave = v_clave) then 'nueva'`;

  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.preparar_importacion_fudo(uuid,jsonb)', ancla, reemplazo);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(enSql(tx, 'importar_fudo', datosMes)).rejects.toMatchObject({ code: '23505' });
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.preparar_importacion_fudo(uuid,jsonb)', ancla, reemplazo);
    await tx`drop index public.propuestas_fudo_clave_unica`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const resultado = await enSql(tx, 'importar_fudo', datosMes);
    expect(resultado).toMatchObject({ propuestas: 40, ya_importadas: 0 });
    const [{ n }] = await tx<{ n: number }[]>`
      select count(*)::int as n from public.propuestas where libro_id = ${libro.libroId}`;
    expect(n).toBe(59);
  });
});

test('control negativo 2 · sin el for no key update, dos subidas solapadas chocan o duplican', async () => {
  const libro = await crearLibro('Café Ejemplo control 2');
  await habilitarContador(libro);
  const definicion = await conPostgres(async (bd) => {
    const [{ def }] = await bd<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.importar_fudo(uuid,jsonb)'::regprocedure) as def`;
    return def;
  });
  const sinBloqueo = definicion.replace('  perform 1 from public.libros where id = p_libro for no key update;\n', '');
  expect(sinBloqueo).not.toBe(definicion);
  await conPostgres((bd) => bd.unsafe(sinBloqueo));
  try {
    const fallo = await conEsperaEnImportacion(async () => {
      const respuestas = await Promise.all([
        subir(dueno, libro.libroId, 'fudo_ventas', 'ventas-quincena.xlsx', await xlsx(ventasHasta(15))),
        subir(contador, libro.libroId, 'fudo_ventas', 'ventas-mes.xlsx', await xlsx(ventasHasta(30))),
      ]);
      if (respuestas.some((r) => r.status !== 201)) return true;
      const cuerpos = await Promise.all(respuestas.map((r) => r.json() as Promise<Record<string, number>>));
      return Number(cuerpos[0].propuestas) + Number(cuerpos[1].propuestas) !== 40
        || Number(cuerpos[0].ya_importadas) + Number(cuerpos[1].ya_importadas) !== 19;
    });
    expect(fallo, 'sin el bloqueo del libro la subida simultánea dejó de cumplir el resultado').toBe(true);
  } finally {
    await conPostgres((bd) => bd.unsafe(definicion));
  }
}, 60_000);

test('control negativo 3 · si el total de propinas sale del Excel bruto, la reimportación parcial lo infla', async () => {
  const libro = await crearLibro('Café Ejemplo control 3');
  await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  const datosMes = await datosImportacion(libro.libroId, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const ancla = `    select coalesce(sum(fudo_propina), 0)::text into v_propinas from public.propuestas
      where libro_id = p_libro and importacion_id = (v_resultado->>'id')::uuid;`;
  const bruto = `    select coalesce(sum((f->>'propina')::bigint), 0)::text into v_propinas
      from jsonb_array_elements(p_datos->'filas') as f;`;
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_fudo(uuid,jsonb)', ancla, bruto);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const resultado = await enSql(tx, 'importar_fudo', datosMes) as { total_propinas_centavos: string };
    expect(resultado.total_propinas_centavos).toBe('40000');
    expect(resultado.total_propinas_centavos).not.toBe('25000');
  });
});

test('control negativo 4 · sin distinguir tipo/signo en Ventas, la anulación nueva choca con la venta cargada', async () => {
  const libro = await crearLibro('Café Ejemplo control 4');
  const simple = ventasCustom(
    [{ id: 'V-ANUL-311', fecha: '15/11/2026', total: '1.000,00' }],
    [{ ventaId: 'V-ANUL-311', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' }],
  );
  const conAnulacion = ventasCustom(
    [{ id: 'V-ANUL-311', fecha: '15/11/2026', total: '1.000,00' }],
    [
      { ventaId: 'V-ANUL-311', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' },
      { ventaId: 'V-ANUL-311', fecha: '15/11/2026 11:00', medio: 'Efectivo', importe: '-1.000,00' },
    ],
  );
  const datosSimple = await datosImportacion(libro.libroId, 'fudo_ventas', simple, 'venta-simple.xlsx');
  const datos = await datosImportacion(libro.libroId, 'fudo_ventas', conAnulacion, 'venta-con-anulacion.xlsx');
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.preparar_importacion_fudo(uuid,jsonb)',
      `      v_clave := encode(sha256(convert_to('v1:ventas|' || coalesce(v_fila.tipo, '') || '|' || coalesce(v_fila.venta_id, '') || '|' ||
        v_fila.fecha::text || '|' || v_fila.medio_norm || '|' || v_fila.importe_firmado::text || '|' || v_fila.k::text, 'UTF8')), 'hex');`,
      `      v_clave := encode(sha256(convert_to('v1:ventas|' || coalesce(v_fila.venta_id, '') || '|' ||
        v_fila.fecha::text || '|' || v_fila.medio_norm || '|' || abs(v_fila.importe_firmado)::text || '|' || v_fila.k::text, 'UTF8')), 'hex');`);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await enSql(tx, 'importar_fudo', datosSimple)).toMatchObject({ propuestas: 1 });
    const resultado = await enSql(tx, 'importar_fudo', datos);
    expect(resultado).toMatchObject({ propuestas: 0, ya_importadas: 2 });
  });
});
