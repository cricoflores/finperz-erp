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

function cambiarPagoVenta(hojas: Hojas, ventaId: string, cambio: 'medio' | 'importe' | 'cancelado' | 'fecha', valor: string) {
  const cfg = ENCABEZADOS_FUDO.ventas;
  const pagos = hojas[cfg.hojaPagos];
  const col = cambio === 'medio' ? cfg.pagos.medioPago : cambio === 'importe' ? cfg.pagos.importe
    : cambio === 'fecha' ? cfg.pagos.fecha : cfg.pagos.cancelado;
  const indice = (pagos[0] as string[]).indexOf(col);
  expect(indice).toBeGreaterThanOrEqual(0);
  for (const fila of pagos.slice(1)) {
    if (String(fila[0]) === ventaId) fila[indice] = valor;
  }
  if (cambio === 'medio') {
    const ventas = hojas[cfg.hojaVentas];
    const filaEncabezado = ventas.findIndex((fila) => (fila as string[]).includes(cfg.ventas.id));
    const colMedio = filaEncabezado >= 0 ? (ventas[filaEncabezado] as string[]).indexOf(cfg.ventas.medioPago) : -1;
    if (colMedio >= 0) {
      for (const fila of ventas.slice(filaEncabezado + 1)) if (String(fila[0]) === ventaId) fila[colMedio] = valor;
    }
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
  propinas?: { ventaId: string; valor: string }[],
) {
  const cfg = ENCABEZADOS_FUDO.ventas;
  const hojas: Hojas = {
    [cfg.hojaVentas]: [
      [cfg.ventas.id, cfg.ventas.fecha, cfg.ventas.estado, cfg.ventas.total],
      ...ventas.map((v) => [v.id, v.fecha, 'Cerrada', v.total]),
    ],
    [cfg.hojaPagos]: [
      [cfg.pagos.ventaId, cfg.pagos.fecha, cfg.pagos.medioPago, cfg.pagos.importe, cfg.pagos.cancelado],
      ...pagos.map((p) => [p.ventaId, p.fecha, p.medio, p.importe, p.cancelado ?? 'No']),
    ],
  };
  if (propinas) {
    hojas[cfg.hojaPropinas] = [
      [cfg.propinas.ventaId, cfg.propinas.valor, cfg.propinas.cancelada],
      ...propinas.map((p) => [p.ventaId, p.valor, 'No']),
    ];
  }
  return hojas;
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

function movimientoUnicoSinId() {
  const hojas = movimientosSinId();
  const cfg = ENCABEZADOS_FUDO.movimientosCaja;
  const filas = hojas[cfg.hoja];
  hojas[cfg.hoja] = [...filas.slice(0, 4), filas[4]];
  return hojas;
}

function agregarCanceladoMovimiento(hojas: Hojas, canceladaAntes: boolean) {
  const cfg = ENCABEZADOS_FUDO.movimientosCaja;
  const filas = hojas[cfg.hoja];
  const indice = (filas[3] as string[]).indexOf(cfg.columnas.cancelado);
  expect(indice).toBeGreaterThanOrEqual(0);
  const vigente = filas[4];
  const cancelada = copia(vigente);
  cancelada[indice] = 'Sí';
  hojas[cfg.hoja] = [...filas.slice(0, 4), ...(canceladaAntes ? [cancelada, vigente] : [vigente, cancelada])];
  return hojas;
}

function gastoUnicoSinIdPago() {
  const hojas = gastosSinIdPago();
  const cfg = ENCABEZADOS_FUDO.gastos;
  const gastos = hojas[cfg.hojaGastos];
  const pagos = hojas[cfg.hojaPagos];
  const gasto = gastos.slice(4).find((fila) => String(fila[0]) === 'G-20261103-01')!;
  const pago = pagos.slice(2).find((fila) => String(fila[0]) === 'G-20261103-01')!;
  hojas[cfg.hojaGastos] = [...gastos.slice(0, 4), gasto];
  hojas[cfg.hojaPagos] = [...pagos.slice(0, 2), pago];
  return hojas;
}

function agregarCanceladoGasto(hojas: Hojas, canceladaAntes: boolean) {
  const cfg = ENCABEZADOS_FUDO.gastos;
  const pagos = hojas[cfg.hojaPagos];
  const indice = (pagos[1] as string[]).indexOf(cfg.pagos.cancelado);
  expect(indice).toBeGreaterThanOrEqual(0);
  const vigente = pagos[2];
  const cancelada = copia(vigente);
  cancelada[indice] = 'Sí';
  hojas[cfg.hojaPagos] = [...pagos.slice(0, 2), ...(canceladaAntes ? [cancelada, vigente] : [vigente, cancelada])];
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

  const [fila] = await conPostgres((bd) => bd<{ propuestas: number; neto: string; primera: string; segunda: string }[]>`
    select count(*)::int as propuestas,
      coalesce(sum(case when fudo_tipo = 'anulacion' or sentido = 'salida' then -importe else importe end), 0)::text as neto,
      coalesce(sum(case when fecha <= '2026-11-15' then (case when fudo_tipo = 'anulacion' or sentido = 'salida' then -importe else importe end) else 0 end), 0)::text as primera,
      coalesce(sum(case when fecha > '2026-11-15' then (case when fudo_tipo = 'anulacion' or sentido = 'salida' then -importe else importe end) else 0 end), 0)::text as segunda
    from public.propuestas where libro_id = ${libro.libroId} and not descartada`);
  expect(fila).toEqual({
    propuestas: 40,
    neto: String(CUADRO_ESPERADO.ventasTotalesSinPropinasCentavos),
    primera: '37537765',
    segunda: '41852785',
  });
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
  const asientosSql = () => conPostgres((bd) => bd<Record<string, unknown>[]>`
    select a.id::text, a.fecha::text, a.tipo, a.motivo, a.numero, r.orden, r.cuenta_id::text, r.debe::text, r.haber::text
    from public.asientos a join public.renglones r on r.asiento_id = a.id
    where a.libro_id = ${libro.libroId} order by a.id, r.orden`);
  const asientosAntes = await asientosSql();

  const mes = await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  expect(mes).toMatchObject({ propuestas: 21, ya_importadas: 19, total_propinas_centavos: '25000' });
  const asientosDespues = await asientosSql();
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

test('regresión Seguridad · cancelados no corren la numeración de vigentes sin identificador (Caja y Gastos)', async () => {
  for (const canceladaAntes of [true, false]) {
    const caja = await crearLibro(`Café Ejemplo caja sin Id ${canceladaAntes ? 'antes' : 'después'}`);
    await importar(caja, 'fudo_movimientos_caja', movimientoUnicoSinId(), 'caja-sin-id.xlsx');
    const conCancelada = await importar(
      caja, 'fudo_movimientos_caja', agregarCanceladoMovimiento(movimientoUnicoSinId(), canceladaAntes), 'caja-sin-id-cancelada.xlsx',
    );
    expect(conCancelada, `Caja orden ${canceladaAntes ? 'cancelada antes' : 'cancelada después'}`).toMatchObject({
      id: null, propuestas: 0, ya_importadas: 1,
    });
    expect(conCancelada.pagos_no_coinciden).toHaveLength(1);
    expect(conCancelada.pagos_no_coinciden[0]).toMatchObject({
      formato: 'fudo_movimientos_caja', id: null, fecha: '2026-11-22', medio_pago: null,
      importe_centavos: '4500000', cancelado: true,
    });
    expect((await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas where libro_id = ${caja.libroId}`))[0].n).toBe(1);

    const gastos = await crearLibro(`Café Ejemplo gastos sin Id Pago ${canceladaAntes ? 'antes' : 'después'}`);
    await importar(gastos, 'fudo_gastos', gastoUnicoSinIdPago(), 'gasto-sin-pagoid.xlsx');
    const conCanceladaGasto = await importar(
      gastos, 'fudo_gastos', agregarCanceladoGasto(gastoUnicoSinIdPago(), canceladaAntes), 'gasto-sin-pagoid-cancelado.xlsx',
    );
    expect(conCanceladaGasto, `Gastos orden ${canceladaAntes ? 'cancelada antes' : 'cancelada después'}`).toMatchObject({
      id: null, propuestas: 0, ya_importadas: 1,
    });
    expect(conCanceladaGasto.pagos_no_coinciden).toHaveLength(1);
    expect(conCanceladaGasto.pagos_no_coinciden[0]).toMatchObject({
      formato: 'fudo_gastos', id: 'G-20261103-01', pago_id: null, fecha: '2026-11-03',
      medio_pago: 'Efectivo', importe_centavos: '1850000', cancelado: true,
    });
    expect((await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas where libro_id = ${gastos.libroId}`))[0].n).toBe(1);
  }
});

test('regresión Seguridad · sin separar la numeración de cancelados, el caso anterior falla', async () => {
  const caja = await crearLibro('Café Ejemplo control numeración cancelados');
  await importar(caja, 'fudo_movimientos_caja', movimientoUnicoSinId(), 'caja-sin-id.xlsx');
  const datos = await datosImportacion(caja.libroId, 'fudo_movimientos_caja',
    agregarCanceladoMovimiento(movimientoUnicoSinId(), true), 'caja-sin-id-cancelada.xlsx');
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.preparar_importacion_fudo(uuid,jsonb)',
      `select c.*, row_number() over (
        partition by cancelado,
          case when v_formato = 'fudo_ventas' then concat_ws('|', tipo, venta_id, fecha, medio_norm, importe_firmado)`,
      `select c.*, row_number() over (
        partition by
          case when v_formato = 'fudo_ventas' then concat_ws('|', tipo, venta_id, fecha, medio_norm, importe_firmado)`);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const resultado = await enSql(tx, 'importar_fudo', datos);
    expect(resultado).toMatchObject({ propuestas: 1, ya_importadas: 0 });
  });
});

test('archivo idéntico · Propinas detectadas conserva el total del Excel como antes del PR', async () => {
  const libro = await crearLibro('Café Ejemplo archivo idéntico propinas');
  const bytes = await xlsx(ventasHasta(30));
  const primera = await conEstado(subir(dueno, libro.libroId, 'fudo_ventas', 'ventas-mes.xlsx', bytes), 201);
  expect(primera).toMatchObject({ propuestas: 40, total_propinas_centavos: '40000' });
  const repetida = await conEstado(subir(dueno, libro.libroId, 'fudo_ventas', 'ventas-mes.xlsx', bytes), 201);
  expect(repetida).toMatchObject({ repetida: true, propuestas: 0, total_propinas_centavos: '40000' });
});

test('B1 · anulación ya cargada que cambió medio, fecha o importe no entra y se avisa', async () => {
  const libro = await crearLibro('Café Ejemplo anulación cambiada');
  await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const original = await conPostgres((bd) => bd<Record<string, unknown>[]>`
    select p.id, p.fecha::text, p.importe::text, p.sentido, p.fudo_tipo, m.nombre as medio
    from public.propuestas p left join public.medios_pago m on m.id = p.medio_pago_id
    where p.libro_id = ${libro.libroId} and p.fudo_venta_id = 'V-20261117-ANUL'`);
  const casos: ['medio' | 'fecha' | 'importe', string, string, string, string][] = [
    ['medio', 'Mercado Pago QR', '2026-11-17', 'Mercado Pago QR', '-420000'],
    ['fecha', '18/11/2026', '2026-11-18', 'Efectivo', '-420000'],
    ['importe', '-4.300,00', '2026-11-17', 'Efectivo', '-430000'],
  ];
  for (const [campo, valor, fecha, medio, importe] of casos) {
    const cambiado = cambiarPagoVenta(ventasHasta(30), 'V-20261117-ANUL', campo, valor);
    const resultado = await importar(libro, 'fudo_ventas', cambiado, `ventas-anulacion-${campo}.xlsx`);
    expect(resultado, `anulación con ${campo} cambiado`).toMatchObject({ id: null, propuestas: 0, ya_importadas: 39 });
    expect(resultado.pagos_no_coinciden).toHaveLength(1);
    expect(resultado.pagos_no_coinciden[0]).toMatchObject({
      formato: 'fudo_ventas', tipo: 'anulacion', id: 'V-20261117-ANUL', fecha, medio_pago: medio, importe_centavos: importe,
    });
  }
  const despues = await conPostgres((bd) => bd<Record<string, unknown>[]>`
    select p.id, p.fecha::text, p.importe::text, p.sentido, p.fudo_tipo, m.nombre as medio
    from public.propuestas p left join public.medios_pago m on m.id = p.medio_pago_id
    where p.libro_id = ${libro.libroId} and p.fudo_venta_id = 'V-20261117-ANUL'`);
  expect(despues).toEqual(original);
  expect((await contar(libro.libroId)).propuestas).toBe(40);
});

test('B1 · segunda anulación distinta de una venta ya cargada tampoco entra y se avisa', async () => {
  const libro = await crearLibro('Café Ejemplo segunda anulación');
  await importar(libro, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const conOtra = agregarPagoVenta(ventasHasta(30), 'V-20261117-ANUL', '19/11/2026 10:00', 'Efectivo', '-1.000,00');
  const resultado = await importar(libro, 'fudo_ventas', conOtra, 'ventas-anulacion-dos.xlsx');
  expect(resultado).toMatchObject({ id: null, propuestas: 0, ya_importadas: 40 });
  expect(resultado.pagos_no_coinciden).toHaveLength(1);
  expect(resultado.pagos_no_coinciden[0]).toMatchObject({
    tipo: 'anulacion', id: 'V-20261117-ANUL', fecha: '2026-11-19', importe_centavos: '-100000',
  });
  expect((await contar(libro.libroId)).propuestas).toBe(40);
});

test('B1 · dos anulaciones nuevas de la misma venta en un mismo archivo entran las dos', async () => {
  const libro = await crearLibro('Café Ejemplo dos anulaciones nuevas');
  const simple = ventasCustom(
    [{ id: 'V-ANU2-312', fecha: '15/11/2026', total: '1.000,00' }],
    [{ ventaId: 'V-ANU2-312', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' }],
  );
  await importar(libro, 'fudo_ventas', simple, 'venta-base.xlsx');
  const conDos = ventasCustom(
    [{ id: 'V-ANU2-312', fecha: '15/11/2026', total: '1.000,00' }],
    [
      { ventaId: 'V-ANU2-312', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' },
      { ventaId: 'V-ANU2-312', fecha: '16/11/2026 10:00', medio: 'Efectivo', importe: '-100,00' },
      { ventaId: 'V-ANU2-312', fecha: '17/11/2026 10:00', medio: 'Efectivo', importe: '-200,00' },
    ],
  );
  const resultado = await importar(libro, 'fudo_ventas', conDos, 'venta-dos-anulaciones.xlsx');
  expect(resultado).toMatchObject({ propuestas: 2, ya_importadas: 1, pagos_no_coinciden: [] });
  const [filas] = await conPostgres((bd) => bd<{ total: number; anulaciones: number }[]>`
    select count(*)::int as total, count(*) filter (where fudo_tipo = 'anulacion')::int as anulaciones
    from public.propuestas where libro_id = ${libro.libroId}`);
  expect(filas).toEqual({ total: 3, anulaciones: 2 });
});

test('B2 · ventas con medio de consumo interno se reconocen antes y después de la migración', async () => {
  const configurarConsumoInterno = (libro: Libro) => conEstado(configurarMedio(solicitud(dueno.token,
    `/libros/${libro.libroId}/medios-pago`, 'PUT', {
      nombre: 'Consumo interno', tipo_destino: 'consumo_interno', canal: 'salon',
    }), contexto(libro.libroId)), 200);
  const simple = ventasCustom(
    [{ id: 'V-CONSUMO-312', fecha: '15/11/2026', total: '1.000,00' }],
    [{ ventaId: 'V-CONSUMO-312', fecha: '15/11/2026 10:00', medio: 'Consumo interno', importe: '1.000,00' }],
  );
  const libro = await crearLibro('Café Ejemplo consumo interno');
  await configurarConsumoInterno(libro);
  expect((await importar(libro, 'fudo_ventas', simple, 'venta-consumo.xlsx')).propuestas).toBe(1);
  expect((await conPostgres((bd) => bd<{ fudo_tipo: string }[]>`
    select fudo_tipo from public.propuestas where libro_id = ${libro.libroId}`))[0].fudo_tipo).toBe('consumo_interno');

  const igual = await importar(libro, 'fudo_ventas', marcarArchivoDistinto(copia(simple)), 'venta-consumo-copia.xlsx');
  expect(igual).toMatchObject({ id: null, propuestas: 0, ya_importadas: 1, pagos_no_coinciden: [] });

  const porImporte = await importar(libro, 'fudo_ventas',
    cambiarPagoVenta(copia(simple), 'V-CONSUMO-312', 'importe', '1.100,00'), 'venta-consumo-importe.xlsx');
  expect(porImporte).toMatchObject({ id: null, propuestas: 0, ya_importadas: 0 });
  expect(porImporte.pagos_no_coinciden).toHaveLength(1);
  expect(porImporte.pagos_no_coinciden[0]).toMatchObject({
    tipo: 'venta', id: 'V-CONSUMO-312', medio_pago: 'Consumo interno', importe_centavos: '110000',
  });

  const porMedio = await importar(libro, 'fudo_ventas',
    cambiarPagoVenta(copia(simple), 'V-CONSUMO-312', 'medio', 'Efectivo'), 'venta-consumo-medio.xlsx');
  expect(porMedio).toMatchObject({ id: null, propuestas: 0, ya_importadas: 0 });
  expect(porMedio.pagos_no_coinciden).toHaveLength(1);
  expect(porMedio.pagos_no_coinciden[0]).toMatchObject({
    tipo: 'venta', id: 'V-CONSUMO-312', medio_pago: 'Efectivo', importe_centavos: '100000',
  });
  const [original] = await conPostgres((bd) => bd<{ fudo_tipo: string; importe: string; medio: string }[]>`
    select p.fudo_tipo, p.importe::text, m.nombre as medio from public.propuestas p
      left join public.medios_pago m on m.id = p.medio_pago_id where p.libro_id = ${libro.libroId}`);
  expect(original).toEqual({ fudo_tipo: 'consumo_interno', importe: '100000', medio: 'Consumo interno' });

  // Variante anterior a la migración: la fila vieja no tiene clave y el backfill debe generarla como venta.
  const viejo = await crearLibro('Café Ejemplo consumo interno previo');
  await configurarConsumoInterno(viejo);
  await importar(viejo, 'fudo_ventas', simple, 'venta-consumo-vieja.xlsx');
  await conPostgres((bd) => bd`update public.propuestas set fudo_clave = null where libro_id = ${viejo.libroId}`);
  const migracion = readFileSync(new URL('../../supabase/migrations/20261225130000_fudo_dedup_filas.sql', import.meta.url), 'utf8');
  const backfill = /-- BACKFILL_FUDO_CLAVE_INICIO\s+([\s\S]+?)\s+-- BACKFILL_FUDO_CLAVE_FIN/.exec(migracion)?.[1];
  expect(backfill).toBeDefined();
  await conPostgres((bd) => bd.unsafe(backfill!));
  const reimportViejo = await importar(viejo, 'fudo_ventas', marcarArchivoDistinto(copia(simple)), 'venta-consumo-vieja-copia.xlsx');
  expect(reimportViejo).toMatchObject({ id: null, propuestas: 0, ya_importadas: 1, pagos_no_coinciden: [] });
  const cambioViejo = await importar(viejo, 'fudo_ventas',
    cambiarPagoVenta(copia(simple), 'V-CONSUMO-312', 'importe', '1.100,00'), 'venta-consumo-vieja-importe.xlsx');
  expect(cambioViejo).toMatchObject({ id: null, propuestas: 0, ya_importadas: 0 });
  expect(cambioViejo.pagos_no_coinciden).toHaveLength(1);
});

test('propinas · venta con pagos en día cerrado y abierto no duplica y no carga la propina del cerrado', async () => {
  const libro = await crearLibro('Café Ejemplo propina días', '2026-11-01');
  const archivo = ventasCustom(
    [{ id: 'V-PROP-DUAL', fecha: '30/11/2026', total: '2.000,00' }],
    [
      { ventaId: 'V-PROP-DUAL', fecha: '30/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' },
      { ventaId: 'V-PROP-DUAL', fecha: '01/12/2026 10:00', medio: 'Efectivo', importe: '1.000,00' },
    ],
    [{ ventaId: 'V-PROP-DUAL', valor: '100,00' }],
  );
  await cerrarMesSql(libro.libroId, '2026-11-01');
  const primera = await importar(libro, 'fudo_ventas', archivo, 'venta-propina-dias.xlsx');
  expect(primera).toMatchObject({ propuestas: 1, ya_importadas: 0, total_propinas_centavos: '0' });
  expect(primera.dias_rechazados).toMatchObject([{ fecha: '2026-11-30', renglones: 1 }]);
  const filas = await conPostgres((bd) => bd<{ fecha: string; propina: string }[]>`
    select fecha::text, fudo_propina::text as propina from public.propuestas where libro_id = ${libro.libroId}`);
  expect(filas).toEqual([{ fecha: '2026-12-01', propina: '0' }]);
  const segunda = await importar(libro, 'fudo_ventas', marcarArchivoDistinto(copia(archivo)), 'venta-propina-dias-copia.xlsx');
  expect(segunda).toMatchObject({ id: null, propuestas: 0, ya_importadas: 1, total_propinas_centavos: '0' });
  expect((await contar(libro.libroId)).propuestas).toBe(1);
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

test('cancelados inválidos se rechazan en SQL antes de tomar el bloqueo del libro', async () => {
  const libro = await crearLibro('Café Ejemplo cancelados inválidos');
  const datosBase = await datosImportacion(libro.libroId, 'fudo_movimientos_caja', movimientoUnicoSinId(), 'caja.xlsx');
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    for (const cancelados of [{ no: 'es lista' }, 'texto', Array.from({ length: 5001 }, () => ({ linea: 2 }))]) {
      const rechazo = await tx.savepoint((sp) => enSql(sp, 'importar_fudo', { ...datosBase, cancelados }))
        .catch((error: unknown) => error);
      expect(rechazo, 'cancelados inválido').toMatchObject({
        code: 'FZ400', message: 'cancelados: tiene que ser una lista de hasta 5000 elementos.',
      });
    }
  });
});

test('migración · propuestas_confirmadas_inmutables queda habilitado tras el backfill y rechaza cambios en confirmadas', async () => {
  const libro = await crearLibro('Café Ejemplo trigger confirmadas');
  const simple = ventasCustom(
    [{ id: 'V-CONF-312', fecha: '15/11/2026', total: '1.000,00' }],
    [{ ventaId: 'V-CONF-312', fecha: '15/11/2026 10:00', medio: 'Efectivo', importe: '1.000,00' }],
  );
  await importar(libro, 'fudo_ventas', simple, 'venta-confirmada.xlsx');
  await configurarMedios(libro, ['Efectivo']);
  await confirmarDiasVentas(libro, ['2026-11-15']);
  const [confirmada] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas where libro_id = ${libro.libroId} and asiento_id is not null limit 1`);
  expect(confirmada).toBeDefined();
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.propuestas disable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.propuestas set fudo_clave = null where id = ${confirmada.id}`;
    await tx`alter table public.propuestas enable trigger propuestas_confirmadas_inmutables`;
  }));

  const migracion = readFileSync(new URL('../../supabase/migrations/20261225130000_fudo_dedup_filas.sql', import.meta.url), 'utf8');
  const backfill = /-- BACKFILL_FUDO_CLAVE_INICIO\s+([\s\S]+?)\s+-- BACKFILL_FUDO_CLAVE_FIN/.exec(migracion)?.[1];
  expect(backfill).toBeDefined();
  await conPostgres((bd) => bd.unsafe(backfill!));

  const [trigger] = await conPostgres((bd) => bd<{ tgenabled: string }[]>`
    select tgenabled from pg_trigger
    where tgname = 'propuestas_confirmadas_inmutables' and tgrelid = 'public.propuestas'::regclass`);
  expect(trigger.tgenabled, 'trigger habilitado después del backfill').toBe('O');
  const [clave] = await conPostgres((bd) => bd<{ fudo_clave: string }[]>`
    select fudo_clave from public.propuestas where id = ${confirmada.id}`);
  expect(clave.fudo_clave).toMatch(/^[0-9a-f]{64}$/);
  await expect(conPostgres((bd) => bd`
    update public.propuestas set importe = importe + 1 where id = ${confirmada.id}`))
    .rejects.toMatchObject({ code: '23001', constraint_name: 'propuestas_confirmadas_inmutables' });
});

test('índices parciales · EXPLAIN usa los índices también en las consultas con OR', async () => {
  const libro = await crearLibro('Café Ejemplo índices Fudo');
  const cajaId = libro.cuentas.get('1.1.01.01')!;
  await enTransaccionDePrueba(async (tx) => {
    const lotes: [number, FormatoFudo, number][] = [
      [1, 'fudo_ventas', 5000], [2, 'fudo_ventas', 5000], [3, 'fudo_gastos', 5000], [4, 'fudo_movimientos_caja', 5000],
    ];
    for (const [lote, formato, cantidad] of lotes) {
      const [{ id }] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas,
          importado_por, actor_tipo, canal, fudo_resumen)
        values (${libro.libroId}, ${formato}, ${createHash('sha256').update(`${libro.libroId}-${lote}`).digest('hex')},
          ${`indices-${lote}.xlsx`}, ${cajaId}, ${cantidad}, ${dueno.id}, 'persona', 'api', '{}'::jsonb)
        returning id`;
      await tx`
        insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, fudo_tipo, fudo_venta_id, fudo_detalle, fudo_clave, requiere_ia)
        select ${libro.libroId}, ${id}, n + 1, '2026-01-15'::date, 'Índice ' || n, 'entrada', 100000, ${cajaId},
          case ${formato} when 'fudo_ventas' then 'venta' when 'fudo_gastos' then 'gasto' else 'movimiento_caja' end,
          case ${formato}
            when 'fudo_ventas' then 'V-312-' || ${lote} || '-' || n
            when 'fudo_gastos' then 'G-312-' || ${lote} || '-' || n
            else 'M-312-' || ${lote} || '-' || n end,
          case when ${formato} = 'fudo_gastos'
            then jsonb_build_object('pago_id', 'P-312-' || ${lote} || '-' || n, 'hoja', 'Pagos')
            else jsonb_build_object('hoja', 'Pagos') end,
          encode(sha256(convert_to('indice|' || ${lote} || '|' || n, 'UTF8')), 'hex'), false
        from generate_series(1, ${cantidad}) n`;
    }
    await tx`analyze public.propuestas, public.importaciones, public.medios_pago`;

    const [claves] = await tx<{ venta: string; gasto: string; movimiento: string }[]>`
      select
        (select fudo_clave from public.propuestas where libro_id = ${libro.libroId} and fudo_venta_id = 'V-312-1-100') as venta,
        (select fudo_clave from public.propuestas where libro_id = ${libro.libroId} and fudo_venta_id = 'G-312-3-100') as gasto,
        (select fudo_clave from public.propuestas where libro_id = ${libro.libroId} and fudo_venta_id = 'M-312-4-100') as movimiento`;
    expect(claves).toMatchObject({ venta: expect.stringMatching(/^[0-9a-f]{64}$/), gasto: expect.stringMatching(/^[0-9a-f]{64}$/), movimiento: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const plan = async (sql: string) => {
      const filas = await tx.unsafe(`explain (format text) ${sql}`) as unknown as Record<string, string>[];
      return filas.map((fila) => fila['QUERY PLAN']).join('\n');
    };
    const venta = await plan(`select 1 from public.propuestas p where p.libro_id = '${libro.libroId}'
      and p.fudo_tipo in ('venta', 'consumo_interno') and p.fudo_venta_id = 'V-312-1-100' limit 1`);
    expect(venta).toContain('propuestas_fudo_venta_id');
    const propina = await plan(`select 1 from public.propuestas p where p.libro_id = '${libro.libroId}'
      and p.fudo_tipo in ('venta', 'consumo_interno') and p.fudo_venta_id = 'V-312-1-100' and p.fudo_propina > 0 limit 1`);
    expect(propina).toContain('propuestas_fudo_venta_id');
    const gasto = await plan(`with candidatas as materialized (
        select p.id, p.fudo_venta_id, p.fecha, p.importe, p.medio_pago_id
        from public.propuestas p
        where p.libro_id = '${libro.libroId}' and p.fudo_tipo = 'gasto'
          and (p.fudo_clave = '${claves.gasto}' or p.fudo_detalle->>'pago_id' = 'P-312-3-100')
      )
      select c.fudo_venta_id, c.fecha, c.importe, lower(btrim(coalesce(m.nombre, ''))) as medio_norm
      from candidatas c left join public.medios_pago m on m.id = c.medio_pago_id and m.libro_id = '${libro.libroId}'
      order by c.id limit 1`);
    expect(gasto).toContain('propuestas_fudo_clave_unica');
    expect(gasto).toContain('propuestas_fudo_pago_id');
    expect(gasto).toContain('BitmapOr');
    const movimiento = await plan(`select p.fecha from public.propuestas p
      where p.libro_id = '${libro.libroId}' and p.fudo_tipo = 'movimiento_caja'
        and (p.fudo_clave = '${claves.movimiento}' or p.fudo_venta_id = 'M-312-4-100')
      order by p.id limit 1`);
    expect(movimiento).toContain('propuestas_fudo_clave_unica');
    expect(movimiento).toContain('propuestas_fudo_venta_id');
    expect(movimiento).toContain('BitmapOr');
  });
}, 60_000);

// ---------- Controles negativos nuevos de #312 ----------

test('control negativo 1 · sin el índice único, un archivo solapado duplica', async () => {
  const libro = await crearLibro('Café Ejemplo control 1');
  await importar(libro, 'fudo_ventas', ventasHasta(15), 'ventas-quincena.xlsx');
  const datosMes = await datosImportacion(libro.libroId, 'fudo_ventas', ventasHasta(30), 'ventas-mes.xlsx');
  const ancla = `        when b.formato = 'fudo_ventas' then case
          when b.coincide_clave then 'ya'`;
  const reemplazo = `        when b.formato = 'fudo_ventas' then case
          when b.coincide_clave then 'nueva'`;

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
      `        when v_formato = 'fudo_ventas' then encode(sha256(convert_to('v1:ventas|' || coalesce(n.tipo, '') || '|' ||
          coalesce(n.venta_id, '') || '|' || n.fecha::text || '|' || n.medio_norm || '|' || n.importe_firmado::text || '|' || n.k::text, 'UTF8')), 'hex')`,
      `        when v_formato = 'fudo_ventas' then encode(sha256(convert_to('v1:ventas|' ||
          coalesce(n.venta_id, '') || '|' || n.fecha::text || '|' || n.medio_norm || '|' || abs(n.importe_firmado)::text || '|' || n.k::text, 'UTF8')), 'hex')`);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await enSql(tx, 'importar_fudo', datosSimple)).toMatchObject({ propuestas: 1 });
    const resultado = await enSql(tx, 'importar_fudo', datos);
    expect(resultado).toMatchObject({ propuestas: 0, ya_importadas: 2 });
  });
});
