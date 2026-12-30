import { createHash, randomBytes } from 'node:crypto';
import {
  comoUsuario, guardarAprobacionDeCierre, guardarCotizacionAutomatica, guardarCredencialAsistente, guardarGestionAgente, sql,
  type CierreAprobado, type CredencialAsistente,
} from '@finperz/db';
import {
  ENCABEZADOS_FUDO, ErrorDeFormato, inspeccionarPlanilla, leerArchivoFudo, leerCsvGenerico, leerFudoAdiciones, leerFudoProductos, leerReporteMovimientosMp,
  leerPlanillaMovimientos, leerVentasMp, type MovimientoFudo, type TipoArchivoFudo,
} from '@finperz/importadores';
import { z } from 'zod';

import { type ActorOperacion } from './auth';
import { consultarFuente, tipoCotizacionPredeterminado, type FuenteCotizaciones } from './cotizaciones';
import { centavosDesdeDecimal, tasaDesdeDecimal } from './dinero';
import { ErrorOperacion, esErrorObjetoFaltanteDb } from './errores';
import { catalogoEstructura, cuentasDeLaEstructura, datosEstructura, type Estructura } from './estructura';
import { hoyEnArgentina } from './fecha';
import { LIMITES_MCP } from './limites';
import { registrarEventoMcp } from './registro';
import {
  datosGuardarTableroInicio, mesAnteriorA, metricasVentasInicioDesdeAgregado, normalizarBloquesInicio,
  TABLERO_INICIO_BASE, type BloqueInicioConfig, type MetricasVentasInicio,
  type ResumenVentasFudoInicio,
} from './inicio';
import { tableroDelMapa, type CaminoCobro } from './mapa-cobro';
export {
  aceptaBancoDestino, controlYaFunciona, previsualizarMapaCobro, type CaminoCobro, type ControlCobro, type CuentaPlanMapa,
  type CuentaUsoMixtoMapa, type EstructuraMapaCobro, type NodoCobro,
} from './mapa-cobro';
import { datosGuardarMenuEmpresa, type RespuestaMenuEmpresa } from './menu';
import { margenDecimas, RENGLONES_RESULTADO } from './resultado';
import { expresionFaltaAsignarSucursal, expresionVentaSinTurno } from './reglas-dimensiones';
import {
  asegurarPropuestaChatValida,
  comandosMisFinanzas,
  interpretarTextoChatPersonal,
  listarCuentasPersonalesParaChat,
  listarNegociosPersonalesParaChat,
  type DetalleDescalce,
} from './mis-finanzas';
import { validarClaveIdempotencia, validarEntrada as validar } from './validacion';

export { configuracionAuthPublica, UsuarioAutenticado, type ActorOperacion } from './auth';
export { ErrorOperacion, esErrorObjetoFaltanteDb } from './errores';
export { centavosDesdeDecimal, Dinero, type Moneda } from './dinero';
export { tipoCotizacionPredeterminado, type FuenteCotizaciones } from './cotizaciones';
export { validarClaveIdempotencia, validarEntrada } from './validacion';
export { tienePrefijoDeAsistente } from './formato-credencial';
export { LIMITES_MCP } from './limites';
export * from './menu';
export * from './resultado';
export { esRenglonVenta, esVentaSinTurno, faltaAsignarSucursal } from './reglas-dimensiones';
export { ENCABEZADOS_FUDO };
export {
  BLOQUES_INICIO, datosGuardarTableroInicio, TABLERO_INICIO_BASE,
  type BloqueInicioConfig, type DefinicionBloqueInicio, type IdBloqueInicio, type MetricasVentasInicio,
  type VentaPorDia, type VentaPorFranja, type VentaPorGrupo,
} from './inicio';

const permiso = z.enum(['ver', 'confirmar_propuestas', 'aprobar_cierre']);
const identificador = z.uuid();
const cuentaEnLibro = z.object({ libro_id: identificador, cuenta_id: identificador });
const mesContable = z.string().regex(/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/, 'debe ser un mes válido en formato AAAA-MM');
const tipoGasto = z.enum(['mercaderia', 'sueldos', 'administrativo', 'comercial', 'bancario_financiero', 'impuestos']);
// Obligatorio cuando la cuenta lleva stock: vacío no es cero. En el alta lo exige el comando, que sabe si lo lleva.
const centavosIniciales = z.string('indicá en centavos lo que ya había al empezar el mes; si no había nada, 0')
  .regex(/^\d{1,18}$/, 'debe ser un entero en centavos');
export const comandosCuentasCompra = {
  crear_cuenta_compra: z.strictObject({
    libro_id: identificador, nombre: z.string().trim().min(1).max(120), tipo_gasto: tipoGasto,
    lleva_stock: z.boolean().optional(), stock_inicial: centavosIniciales.optional(),
    mes_inicio: mesContable.optional(),
  }),
  llevar_stock_cuenta: z.strictObject({ libro_id: identificador, cuenta_id: identificador, stock_inicial: centavosIniciales, mes_inicio: mesContable.optional() }),
  asignar_tipo_gasto: z.strictObject({ libro_id: identificador, cuenta_id: identificador, tipo_gasto: tipoGasto }),
};
// La base guarda el primer día del mes. Si no vino, no se agrega: ahí rige el mes en curso.
const conDiaDeInicio = <T extends { mes_inicio?: string | undefined }>(d: T): T => d.mes_inicio === undefined ? d : { ...d, mes_inicio: `${d.mes_inicio}-01` };
export const datosConteoStock = z.strictObject({
  libro_id: identificador,
  mes: z.string().regex(/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/, 'debe ser un mes válido en formato AAAA-MM'),
  // La que devolvió consultar_stock_mes: prueba que la persona contó mirando las compras vigentes.
  huella: z.string().regex(/^[0-9a-f]{64}$/, 'actualizá la lista del mes antes de guardar'),
  conteos: z.array(z.strictObject({
    cuenta_compras_id: identificador,
    contado: z.string('indicá en centavos cuánto quedó; si no quedó nada, 0').regex(/^\d{1,18}$/, 'indicá en centavos cuánto quedó; si no quedó nada, 0'),
  })).min(1).max(500),
});
const rolTercero = z.enum(['cliente', 'proveedor']);
export const comandosTerceros = {
  crear_tercero: z.strictObject({
    libro_id: identificador, rol: rolTercero,
    nombre: z.string().trim().min(1).max(120),
    cuit: z.string().trim().regex(/^(?:\d{11}|\d{2}-\d{8}-\d)?$/, 'debe tener 11 dígitos, con o sin guiones').optional(),
    contacto: z.string().trim().max(200).optional(),
    cuenta_compra_habitual_id: identificador.optional(),
  }),
  desactivar_tercero: z.strictObject({ libro_id: identificador, tercero_id: identificador }),
  reactivar_tercero: z.strictObject({ libro_id: identificador, tercero_id: identificador }),
  registrar_movimiento_tercero: z.strictObject({
    libro_id: identificador, tercero_id: identificador,
    tipo_movimiento: z.enum(['cobro', 'pago', 'compra_sin_pagar']),
    cuenta_id: identificador, fecha: z.iso.date().optional(),
    importe_centavos: z.string().regex(/^\d{1,18}$/, 'debe ser un importe en centavos enteros de hasta 18 dígitos'),
    motivo: z.string().trim().min(1).max(300).optional(), confirmar_exceso: z.boolean().optional(),
  }),
};
export const datosConfirmarPaseCaja = z.strictObject({ libro_id: identificador, propuesta_id: identificador });
export const datosPagoSocio = z.strictObject({
  libro_id: identificador, destino_tipo: z.enum(['gasto', 'proveedor', 'efectivo']),
  importe_centavos: z.string().regex(/^\d{1,18}$/, 'debe ser un importe en centavos enteros de hasta 18 dígitos'),
  fecha: z.iso.date().optional(), motivo: z.string().trim().min(1).max(300).optional(),
  socio_id: identificador.optional(), beneficiario_retiro_id: identificador.optional(),
  cuenta_id: identificador.optional(), tercero_id: identificador.optional(), confirmar_exceso: z.boolean().optional(),
  sucursal_id: identificador.optional(), turno_id: identificador.optional(),
  comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().min(1).max(300).optional(),
  cuenta_personal_id: identificador.optional(),
});
const tipoCotizacion = z.string().trim().min(1).max(80).default(tipoCotizacionPredeterminado);
const pedidoCotizacion = z.strictObject({ sujeto_id: identificador, fecha: z.iso.date(), tipo: tipoCotizacion });
const solicitudCotizacion = z.discriminatedUnion('origen', [
  pedidoCotizacion.extend({ origen: z.literal('manual'), valor: z.string().trim().max(20) }),
  pedidoCotizacion.extend({ origen: z.literal('automatica') }),
]);
const avisoCotizacion = {
  estado: 'requiere_carga_manual',
  aviso: 'La fuente de cotizaciones no está disponible. Podés cargar la cotización manualmente.',
} as const;
const condicionFiscal = z.object({
  condicion: z.string({ error: 'elegí monotributo, responsable_inscripto o exento' }).trim()
    .refine((v): v is 'monotributo' | 'responsable_inscripto' | 'exento' =>
      v === 'monotributo' || v === 'responsable_inscripto' || v === 'exento',
    'elegí monotributo, responsable_inscripto o exento'),
  categoria: z.string().trim().transform((v) => (v === '' ? null : v)).nullable().default(null),
  desde: z.iso.date(),
});

function validarCategoriaFiscal(
  datos: { condicion: string; categoria: string | null },
  ctx: z.RefinementCtx,
) {
  if (datos.condicion !== 'monotributo' && datos.condicion !== 'responsable_inscripto' && datos.condicion !== 'exento') return;
  if (datos.condicion !== 'monotributo' && datos.categoria !== null) {
    ctx.addIssue({ code: 'custom', path: ['categoria'], message: 'la categoría es solo para Monotributo.' });
  }
  if (datos.condicion === 'monotributo' && (datos.categoria === null || !/^[A-K]$/.test(datos.categoria))) {
    ctx.addIssue({ code: 'custom', path: ['categoria'], message: 'elegí la categoría del monotributo, de la A a la K.' });
  }
}

const centavos = z.string().regex(/^\d{1,18}$/, 'debe ser un importe en centavos enteros de hasta 18 dígitos');
const cotizacionUsada = z.string().regex(/^\d{1,18}$/, 'debe ser un identificador numérico de hasta 18 dígitos').optional();
const clasificacionSalidaPersona = z.enum(['retiro', 'anticipo_utilidades', 'prestamo', 'sueldo']);
const renglonEnCentavos = z.union([
  z.strictObject({
    cuenta_id: identificador, debe: centavos, cotizacion_id: cotizacionUsada,
    socio_id: identificador.optional(), beneficiario_retiro_id: identificador.optional(),
    sucursal_id: identificador.nullable().optional(), turno_id: identificador.nullable().optional(),
    comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().max(300).nullable().optional(),
  }),
  z.strictObject({
    cuenta_id: identificador, haber: centavos, cotizacion_id: cotizacionUsada,
    socio_id: identificador.optional(), beneficiario_retiro_id: identificador.optional(),
    sucursal_id: identificador.nullable().optional(), turno_id: identificador.nullable().optional(),
    comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().max(300).nullable().optional(),
  }),
]);
const importe = z.string().trim().max(24);
const renglonEscrito = z.union([
  z.strictObject({
    cuenta_id: identificador, debe: importe, cotizacion_id: cotizacionUsada,
    socio_id: identificador.optional(), beneficiario_retiro_id: identificador.optional(),
    sucursal_id: identificador.nullable().optional(), turno_id: identificador.nullable().optional(),
    comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().max(300).nullable().optional(),
  }),
  z.strictObject({
    cuenta_id: identificador, haber: importe, cotizacion_id: cotizacionUsada,
    socio_id: identificador.optional(), beneficiario_retiro_id: identificador.optional(),
    sucursal_id: identificador.nullable().optional(), turno_id: identificador.nullable().optional(),
    comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().max(300).nullable().optional(),
  }),
]);

const motivo = z.string().trim().min(1).max(300);

export const comandosSalidaPersona = {
  registrar_salida_persona: z.strictObject({
    libro_id: identificador,
    socio_id: identificador.optional(),
    beneficiario_retiro_id: identificador.optional(),
    clasificacion: z.string().trim().min(1).max(40).optional(),
    cuenta_medio_id: identificador,
    fecha: z.iso.date().optional(),
    monto_centavos: centavos,
    motivo: motivo.optional(),
  }),
  proponer_salida_persona: z.strictObject({
    libro_id: identificador,
    socio_id: identificador.optional(),
    beneficiario_retiro_id: identificador.optional(),
    clasificacion: z.string().trim().min(1).max(40).optional(),
    cuenta_medio_id: identificador,
    fecha: z.iso.date().optional(),
    monto_centavos: centavos,
    motivo: motivo.optional(),
  }),
};
const diasElegidos = z.array(z.iso.date()).min(1, 'elegí al menos un día').max(31, 'elegí hasta 31 días');
const resultadoControl = z.enum(['ok', 'advertencia']);
const datosAprobacion = z.strictObject({
  motivo_diferencia: motivo.optional(),
  segundo_factor: z.strictObject({
    factor_id: identificador, codigo: z.string().regex(/^\d{6}$/, 'debe tener 6 dígitos'),
  }).optional(),
});
const cabeceraAsiento = z.strictObject({
  libro_id: identificador,
  fecha: z.iso.date().optional(),
  tipo: z.enum(['apertura', 'manual']),
  motivo,
});

const movimientoImportado = z.strictObject({
  linea: z.int().min(2).max(5002),
  fecha: z.iso.date(),
  concepto: z.string().min(1).max(200),
  sentido: z.enum(['entrada', 'salida']),
  importe: centavos,
});
const pedidoImportacion = z.strictObject({
  libro_id: identificador,
  cuenta_id: identificador,
  formato: z.literal('csv_generico'),
  nombre_archivo: z.string().trim().min(1).max(200),
});
const patronDeRegla = z.string().trim().toLowerCase().min(2).max(120);

// R0-A · cuestionario de entrada. Los importes no aparecen; los porcentajes viajan en centésimos enteros.
const textoCorto = (maximo: number) => z.string().trim().min(1).max(maximo);
const columnaPlanilla = z.int().min(0).max(49);
const mapeoPlanilla = z.strictObject({
  fecha: columnaPlanilla, motivo: columnaPlanilla, importe: columnaPlanilla, cuenta: columnaPlanilla,
  sucursal: columnaPlanilla.optional(), turno: columnaPlanilla.optional(),
  comun: columnaPlanilla.optional(), motivo_comun: columnaPlanilla.optional(),
});
const lecturaPlanilla = z.strictObject({
  mapeo: mapeoPlanilla,
  hoja: z.string().min(1).max(200).optional(),
  primera_fila_son_datos: z.boolean().default(false),
});
const lineasPlanilla = z.array(z.int().min(1)).max(5000);
const momentoMp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/);
const centavosMp = z.string().regex(/^-?\d{1,18}$/);
const especialidad = z.enum(['contador', 'estudio_contable', 'liquidador_de_sueldos', 'asesor']);
const formaDelNegocio = z.enum(['persona_humana', 'sociedad_de_hecho', 'sas', 'srl', 'sa', 'sau', 'otra']);
const cuitConOSinGuiones = z.string().trim().regex(/^(?:\d{11}|\d{2}-\d{8}-\d)$/, 'debe tener 11 dígitos, con o sin guiones')
  .transform((cuit) => cuit.replaceAll('-', ''));
const datosFiscales = z.strictObject({
  cuit: cuitConOSinGuiones,
  razon_social: textoCorto(160),
  condicion_iva: z.enum(['monotributo', 'responsable_inscripto', 'exento']),
  categoria: z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']).optional(),
  actividad: z.enum(['venta_de_bienes', 'servicios']).optional(),
  regimen_iibb: z.enum(['simplificado_cordoba', 'contribuyente_local', 'convenio_multilateral']),
  cierre_ejercicio: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'debe tener el formato MM-DD').optional(),
  desde: z.iso.date().optional(),
});
const negocioBase = {
  sujeto_id: identificador.optional(),
  lleva_negocio: z.boolean(),
  tipo_negocio: z.enum(['gastronomia', 'comercio', 'servicios', 'otro']).optional(),
  nombre: textoCorto(160).optional(),
  forma: formaDelNegocio.optional(),
  personas_que_retiran: z.array(z.strictObject({
    nombre: textoCorto(120),
    // Si un cliente envía ambos listados, permite detectar un CUIT repetido antes de descartar el cruce.
    cuit: cuitConOSinGuiones.optional(),
  })).max(20).optional(),
  datos_fiscales: z.enum(['ahora', 'despues', 'no_inscripto']).optional(),
  fiscal: datosFiscales.optional(),
  propinas_activadas: z.boolean().optional(),
};
const respuestaNegocio = z.strictObject({
  ...negocioBase,
  socios: z.array(z.strictObject({
    nombre: textoCorto(120), cuit: cuitConOSinGuiones,
    porcentaje: z.string().trim().regex(/^\d{1,3}(?:,\d{1,2})?$/, 'debe ser un porcentaje con coma decimal, por ejemplo 60 o 33,33'),
  })).max(50).optional(),
});

const creditoMercadoPago = z.strictObject({
  operacion_id: textoCorto(120), fecha: z.iso.date(), importe: centavos,
  punto_venta: textoCorto(120).nullish(), referencia_pedido: textoCorto(120).nullish(),
});
const pedidoCreditosMp = z.strictObject({
  libro_id: identificador, nombre_archivo: textoCorto(200), filas: z.array(creditoMercadoPago).min(1).max(5000),
  billetera_id: identificador.optional(),
});

const camposStockInicial = {
  modo: z.enum(['detalle', 'total', 'despues']),
  items: z.array(z.strictObject({
    insumo: textoCorto(120),
    unidad: z.enum(['u', 'kg', 'g', 'l', 'ml']),
    cantidad: z.string().trim().regex(/^\d{1,12}(?:,\d{1,3})?$/, 'debe ser no negativa, con hasta 12 enteros y 3 decimales con coma'),
    costo_unitario_centavos: centavos,
  })).min(1).max(1000).optional(),
  total_centavos: centavos.optional(),
};
function verificarStockInicial(
  { modo, items, total_centavos }: { modo: string; items?: unknown; total_centavos?: string }, contexto: z.core.$RefinementCtx,
) {
  for (const [campo, presente, esperado] of [
    ['items', items !== undefined, modo === 'detalle'],
    ['total_centavos', total_centavos !== undefined, modo === 'total'],
  ] as const) {
    if (presente !== esperado) {
      contexto.addIssue({ code: 'custom', path: [campo], message: esperado ? 'es obligatorio' : 'no se admite en este modo' });
    }
  }
}
export const datosStockInicial = z.strictObject({ libro_id: identificador, ...camposStockInicial }).superRefine(verificarStockInicial);

const pendienteStock = { codigo: 'stock_inicial', texto: 'Falta el stock inicial' };

// R0-E · apertura. Los importes viajan en centavos enteros como texto; las cuotas, en cantidad entera.
// La cuenta particular de un socio admite saldo con signo (la base rechaza el signo en las demás filas).
const filaDeApertura = textoCorto(120);
const centavosConSigno = z.string().regex(/^-?\d{1,18}$/, 'debe ser un importe en centavos enteros de hasta 18 dígitos');
const confirmaCondicion = z.boolean().optional();
const tarjetaConDetalle = z.strictObject({
  fila: filaDeApertura,
  resumen_saldo_centavos: centavos,
  resumen_pagado: z.boolean(),
  consumos_posteriores_centavos: centavos.default('0'),
  cuotas: z.array(z.strictObject({
    importe_cuota_centavos: centavos.refine((valor) => !/^0+$/.test(valor), 'debe ser mayor que cero'),
    faltan: z.int().min(1).max(120),
  })).max(100).default([]),
});
const tarjetaConTotal = z.strictObject({
  fila: filaDeApertura, total_declarado_centavos: centavos, motivo: textoCorto(300),
});
export const datosApertura = z.strictObject({
  libro_id: identificador,
  fecha_arranque: z.iso.date(),
  confirma_condicion_desde_arranque: confirmaCondicion,
  inicializar_pendientes: z.boolean().optional(),
  saldos: z.array(z.strictObject({ fila: filaDeApertura, centavos: centavosConSigno })).max(200).default([]),
  tarjetas: z.array(z.union([tarjetaConDetalle, tarjetaConTotal])).max(60).default([]),
  otras: z.array(z.strictObject({ cuenta_codigo: textoCorto(24), centavos })).max(100).default([]),
  resultados_anteriores: z.strictObject({ capital_centavos: centavosConSigno, resultados_centavos: centavosConSigno }).optional(),
});

// #347 · los mismos saldos de la apertura, declarados de nuevo, más el stock al día nuevo. Qué falta lo decide la base.
export const datosAdelantarInicio = datosApertura.omit({ inicializar_pendientes: true }).extend({
  stock: z.strictObject(camposStockInicial).superRefine(verificarStockInicial).optional(),
});

const datosEditablesProducto = {
  nombre: textoCorto(160).optional(),
  codigo_fudo: textoCorto(120).nullable().optional(),
  categoria: textoCorto(160).nullable().optional(),
  subcategoria: textoCorto(160).nullable().optional(),
  activo: z.boolean().optional(),
  costo_de_componentes: z.boolean().optional(),
};
const productoEnLibro = { libro_id: identificador, producto_id: identificador };
const equivalenciaProducto = z.strictObject({ ...productoEnLibro, nombre: textoCorto(160) });

export const comandosProducto = {
  crear_producto: z.strictObject({ libro_id: identificador, ...datosEditablesProducto, nombre: textoCorto(160) }),
  editar_producto: z.strictObject({ ...productoEnLibro, ...datosEditablesProducto }),
  fijar_costo: z.strictObject({ ...productoEnLibro, vigente_desde: z.iso.date(), costo_centavos: centavos }),
  proponer_equivalencia: equivalenciaProducto,
  asignar_equivalencia: equivalenciaProducto,
};

const archivoCostosFudo = {
  libro_id: identificador,
  contenido_base64: z.string().min(1).max(10_000_000),
};
export const pedidoCatalogoFudo = z.strictObject(archivoCostosFudo);
export const pedidoCostoFudo = z.strictObject({ ...archivoCostosFudo, venta_id: textoCorto(120), fecha: z.iso.date() });

const lineaCostoFudo = z.strictObject({
  nombre: textoCorto(160),
  cantidad_milesimas: z.string().regex(/^[1-9][0-9]{0,17}$/),
  costo_fudo_centavos: centavos,
});

const datosGuardarLotePlanilla = z.strictObject({
  libro_id: identificador,
  importacion_id: identificador,
  huella: z.string().regex(/^[0-9a-f]{32}$/i),
  asignaciones: z.array(z.strictObject({
    id: identificador, cuenta: identificador.nullable().optional(),
    sucursal_id: identificador.nullable().optional(), turno_id: identificador.nullable().optional(),
    comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().max(300).nullable().optional(),
  })).max(5000),
  propuestas: z.array(identificador).min(1).max(5000).optional(),
}).transform((datos) => ({
  ...datos,
  asignaciones: [...datos.asignaciones].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  ...(datos.propuestas ? { propuestas: [...datos.propuestas].sort() } : {}),
}));

const filaFudoImportada = z.strictObject({
  linea: z.int().min(2),
  fecha: z.iso.date(),
  concepto: z.string().trim().min(1).max(200),
  sentido: z.enum(['entrada', 'salida']),
  importe: centavos,
  propina: centavos,
  medio_pago: z.string().trim().min(1).max(120).nullable(),
  tipo_movimiento: z.enum(['venta', 'anulacion', 'gasto', 'movimiento_caja', 'consumo_interno']),
  venta_id: z.string().trim().min(1).max(120).nullable(),
  canal_origen: z.string().trim().min(1).max(80).nullable(),
  detalle: z.record(z.string(), z.union([z.string(), z.boolean()]).nullable()),
  requiere_ia: z.boolean(),
  cancelado: z.boolean().optional(),
  // Los pone el lector; solo la base sabe si la fila es anterior al inicio del libro (#331).
  error_formato: z.string().trim().min(1).max(300).optional(),
  importe_ilegible: z.boolean().optional(),
});

const grupoRegla = {
  libro_id: identificador, regla_id: identificador, contrapartida_id: identificador, sentido: z.enum(['entrada', 'salida']),
};
const datosComando = {
  ...comandosProducto,
  importar_productos_fudo: z.strictObject({
    libro_id: identificador, huella: z.string().regex(/^[0-9a-f]{64}$/),
    productos: z.array(z.strictObject({
      codigo_fudo: textoCorto(120), nombre: textoCorto(160), categoria: textoCorto(160).nullable(),
      subcategoria: textoCorto(160).nullable(), sugiere_combo: z.boolean(),
    })).max(5000),
  }),
  costear_venta_fudo: z.strictObject({
    libro_id: identificador, venta_id: textoCorto(120), fecha: z.iso.date(),
    adiciones: z.array(lineaCostoFudo.extend({ modificadores: z.array(lineaCostoFudo).max(5000) })).max(5000),
  }),
  responder_vos: z.strictObject({
    nombre: textoCorto(80),
    profesionales: z.array(z.strictObject({
      correo: z.email().max(254).trim().toLowerCase(),
      especialidad: especialidad.optional(),
      confirmar_propuestas: z.boolean().optional(),
      aprobar_cierre: z.boolean().optional(),
    })).max(5).default([]),
  }),
  responder_finanzas: z.strictObject({
    lleva_finanzas_personales: z.boolean(),
    cuentas_personales: z.array(z.strictObject({
      tipo: z.enum(['banco', 'billetera', 'inversion', 'tarjeta']), nombre: textoCorto(80),
    })).max(30).default([]),
    uso_mixto: z.array(z.strictObject({ tipo: z.enum(['banco', 'billetera', 'tarjeta']), nombre: textoCorto(80) })).max(20).default([]),
  }),
  responder_negocio: z.strictObject({
    ...negocioBase,
    socios: z.array(z.strictObject({
      nombre: textoCorto(120), cuit: z.string().regex(/^\d{11}$/, 'debe tener 11 dígitos'),
      porcentaje_centesimos: z.int().min(1).max(10000),
    })).max(50).optional(),
  }),
  emitir_invitaciones: z.strictObject({ sujeto_id: identificador }),
  abrir_libro: datosApertura,
  corregir_descalce_espejo: z.strictObject({ libro_id: identificador, huella: z.string().regex(/^[0-9a-f]{64}$/) }),
  adelantar_fecha_arranque: datosAdelantarInicio,
  // El nombre se compara tal cual: no se recorta.
  reiniciar_empresa: z.strictObject({ sujeto_id: identificador, nombre: z.string().min(1).max(160), modo: z.enum(['todo', 'movimientos']) }),
  fijar_fecha_arranque: z.strictObject({
    libro_id: identificador, fecha_arranque: z.iso.date(), confirma_condicion_desde_arranque: confirmaCondicion,
  }),
  completar_datos_fiscales: z.strictObject({ sujeto_id: identificador, fiscal: datosFiscales }),
  guardar_estructura: z.strictObject({
    sujeto_id: identificador,
    estructura: datosEstructura,
    empresas: z.strictObject({
      primera: z.int().min(0).max(4),
      negocios: z.array(z.strictObject({ nombre: textoCorto(160), cuit: cuitConOSinGuiones.nullish() })).min(2).max(5),
    }).optional(),
  }),
  guardar_mapa_cobro: z.strictObject({
    libro_id: identificador, destinos: z.record(z.string(), textoCorto(80)).default({}),
  }),
  guardar_stock_inicial: datosStockInicial,
  convertir_en_agrupadora: z.strictObject({
    cuenta_id: identificador, fecha: z.iso.date(), motivo,
    subcuentas: z.array(z.strictObject({
      codigo: textoCorto(20).optional(),
      nombre: textoCorto(120),
      importe: centavos,
      tipo_cuenta: textoCorto(40).optional(),
    })).min(1).max(200),
  }),
  crear_cuenta: z.union([
    z.strictObject({
      cuenta_id: identificador,
      nombre: textoCorto(120),
      moneda: z.enum(['ARS', 'USD']).optional(),
    }),
    z.strictObject({
      libro_id: identificador,
      tipo_cuenta: textoCorto(40),
      nombre: textoCorto(120),
      moneda: z.enum(['ARS', 'USD']).optional(),
      cobra_qr_point: z.boolean().optional(),
    }),
  ]),
  renombrar_cuenta: z.strictObject({ cuenta_id: identificador, nombre: textoCorto(120) }),
  configurar_billetera_mp: z.strictObject({
    libro_id: identificador, nombre: textoCorto(80), cuenta_acreditar_id: identificador, cuenta_disponible_id: identificador,
    alias_propios: z.array(textoCorto(120)).max(20).optional(),
  }),
  importar_creditos_mp: pedidoCreditosMp.extend({ huella: z.string().regex(/^[0-9a-f]{64}$/) }),
  importar_movimientos_mp: z.strictObject({
    libro_id: identificador,
    billetera_id: identificador,
    nombre_archivo: z.string().trim().min(1).max(200),
    huella: z.string().regex(/^[0-9a-f]{64}$/),
    resumen: z.strictObject({
      saldo_inicial_centavos: centavosMp, creditos_centavos: centavosMp, debitos_centavos: centavosMp, saldo_final_centavos: centavosMp,
    }).optional(),
    filas: z.array(z.strictObject({
      linea: z.number().int().min(2).max(999_999),
      fecha: z.iso.date(),
      tipo_transaccion: textoCorto(200),
      operacion_mp_id: textoCorto(120),
      contraparte: textoCorto(200).nullable(),
      monto_neto_centavos: z.string().regex(/^-?\d{1,18}$/),
      saldo_centavos: z.string().regex(/^-?\d{1,18}$/).nullable(),
    })).min(1).max(5000),
  }),
  descartar_propina_mp: z.strictObject({
    libro_id: identificador, propuesta_id: identificador,
    respuesta: z.enum(['era_venta', 'era_otra_cosa', 'no_se']),
    cuenta_id: identificador.optional(),
  }).superRefine((datos, ctx) => {
    if (datos.respuesta === 'era_otra_cosa' && !datos.cuenta_id) {
      ctx.addIssue({ code: 'custom', path: ['cuenta_id'], message: 'elegí la cuenta a la que corresponde' });
    }
    if (datos.respuesta !== 'era_otra_cosa' && datos.cuenta_id) {
      ctx.addIssue({ code: 'custom', path: ['cuenta_id'], message: 'solo se indica cuando era otra cosa' });
    }
  }),
  confirmar_lote_propinas_mp: z.strictObject({
    libro_id: identificador,
    movimientos: z.array(identificador).min(1).max(500),
    huella: z.string().regex(/^[0-9a-f]{32}$/, 'tiene que ser la huella del grupo que se mostró'),
  }).refine((datos) => new Set(datos.movimientos).size === datos.movimientos.length, {
    path: ['movimientos'], message: 'no repitas una propina',
  }),
  importar_ventas_mp: z.strictObject({
    libro_id: identificador,
    billetera_id: identificador,
    nombre_archivo: z.string().trim().min(1).max(200),
    huella: z.string().regex(/^[0-9a-f]{64}$/),
    filas: z.array(z.strictObject({
      linea: z.number().int().min(2).max(999_999),
      operacion_id: textoCorto(120),
      creada_en: momentoMp,
      aprobada_en: momentoMp.nullable(),
      liberada_en: momentoMp.nullable(),
      estado: textoCorto(60),
      tipo_operacion: textoCorto(60).nullable(),
      bruto_centavos: centavosMp,
      comision_centavos: centavosMp.nullable(),
      financiacion_centavos: centavosMp.nullable(),
      neto_centavos: centavosMp.nullable(),
      devuelto_centavos: centavosMp.nullable(),
      contracargo_id: textoCorto(120).nullable(),
      tipo_pago: textoCorto(60).nullable(),
      sub_unidad: textoCorto(120).nullable(),
      local_id: textoCorto(120).nullable(),
      caja_id: textoCorto(120).nullable(),
      marketplace: textoCorto(60).nullable().optional(),
      marketplace_fee_centavos: centavosMp.nullable().optional(),
      shipping_cost_centavos: centavosMp.nullable().optional(),
      coupon_fee_centavos: centavosMp.nullable().optional(),
    })).min(1).max(5000),
  }),
  fijar_tolerancia_desvio_mp: z.strictObject({ libro_id: identificador, tolerancia_centavos: z.string().regex(/^\d{1,17}$/) }),
  resolver_venta_fudo: z.strictObject({
    libro_id: identificador,
    propuesta_id: identificador,
    decision: z.enum(['no_fue_venta', 'si_fue_venta']),
    motivo: textoCorto(300).optional(),
  }),
  descartar_anulacion_consumo_interno: z.strictObject({
    libro_id: identificador,
    propuesta_id: identificador,
    motivo: textoCorto(300).optional(),
  }),
  // #367: con la huella no se confirma otra cosa que lo que se vio; con el desvío, la persona dice cuál acepta. De a un día.
  confirmar_resumen_ventas_fudo: z.strictObject({
    libro_id: identificador, fecha: z.iso.date(),
    huella_esperada: z.string().regex(/^[0-9a-f]{32}$/, 'tiene que ser la huella del día que se mostró').optional(),
    desvios_aceptados: z.array(z.strictObject({
      billetera_id: identificador, diferencia_centavos: z.string().regex(/^-?\d{1,18}$/, 'tiene que ser la diferencia que se mostró'),
    })).min(1).max(100).optional(),
  }),
  resolver_propinas_mp: z.strictObject({
    libro_id: identificador, ventas: z.array(identificador).min(1).max(500), respuesta: z.enum(['si', 'no', 'no_se']),
    huella_esperada: z.string().regex(/^[0-9a-f]{32}$/, 'tiene que ser la huella de las ventas que se mostraron'),
  }),
  confirmar_resumenes_ventas_fudo_lote: z.strictObject({
    libro_id: identificador, mes: mesContable,
    huella_esperada: z.string().regex(/^[0-9a-f]{32}$/, 'tiene que ser la huella del lote que se mostró').optional(),
  }),
  confirmar_lote_fudo: z.strictObject({
    libro_id: identificador, dias: diasElegidos, dias_a_la_vista: diasElegidos.or(z.tuple([])),
    huella_esperada: z.string().regex(/^[0-9a-f]{32}$/, 'tiene que ser la huella del lote que se mostró'),
    confirma_fuera_de_vista: z.boolean().optional(),
  }),
  registrar_arqueo_caja: z.strictObject({
    libro_id: identificador,
    fecha: z.iso.date(),
    saldo_contado_centavos: centavos,
    motivo: textoCorto(300).optional(),
    sucursal_id: identificador.nullable().optional(),
    turno_id: identificador.nullable().optional(),
  }),
  configurar_medio_pago: z.strictObject({
    libro_id: identificador,
    nombre: z.string().trim().min(1).max(120),
    tipo_destino: z.enum(['cuenta', 'cuenta_corriente_clientes', 'consumo_interno']),
    cuenta_id: identificador.nullable().optional(),
    canal: z.enum(['salon', 'delivery']),
  }),
  importar_fudo: z.strictObject({
    libro_id: identificador,
    formato: z.enum(['fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja']),
    nombre_archivo: z.string().trim().min(1).max(200),
    huella: z.string().regex(/^[0-9a-f]{64}$/),
    filas: z.array(filaFudoImportada).min(1).max(5000),
    cancelados: z.array(filaFudoImportada).max(5000).optional(),
  }),
  importar_planilla: z.strictObject({
    libro_id: identificador,
    nombre_archivo: z.string().trim().min(1).max(200),
    huella: z.string().regex(/^[0-9a-f]{64}$/),
    lectura: lecturaPlanilla,
    incluir_lineas: lineasPlanilla,
    filas: z.array(z.strictObject({
      linea: z.int().min(1),
      fecha: z.iso.date().nullable(),
      concepto: z.string().trim().min(1).max(200).nullable(),
      sentido: z.enum(['entrada', 'salida']).nullable(),
      importe: centavos.nullable(),
      cuenta: z.string().max(301), // el lector recorta a 300 y suma «…»
      motivo: z.string().min(1).nullable(),
      sucursal: z.string().max(301).nullable().optional(),
      turno: z.string().max(301).nullable().optional(),
      comun: z.boolean().nullable().optional(),
      motivo_comun: z.string().max(1000).nullable().optional(),
    })).max(5000),
  }),
  confirmar_lote_planilla: z.strictObject({
    libro_id: identificador,
    importacion_id: identificador.optional(),
    propuestas: z.array(identificador).min(1).max(5000).optional(),
  }).refine((d) => d.importacion_id ?? d.propuestas, 'Indicá la importación o las filas a confirmar.'),
  guardar_y_confirmar_lote_planilla: datosGuardarLotePlanilla,
  descartar_propuesta_planilla: z.strictObject({ libro_id: identificador, propuesta_id: identificador }),
  importar_archivo: pedidoImportacion.extend({
    huella: z.string().regex(/^[0-9a-f]{64}$/, 'debe tener 64 caracteres hexadecimales'),
    filas: z.array(movimientoImportado).min(1).max(5000),
  }),
  aplicar_regla_pendientes: z.strictObject({
    libro_id: identificador, regla_id: identificador,
    huella_pendientes: z.string().regex(/^[0-9a-f]{64}$/, 'debe tener 64 caracteres hexadecimales'),
  }),
  confirmar_grupo_regla: z.strictObject({
    ...grupoRegla, huella_grupo: z.string().regex(/^[0-9a-f]{64}$/, 'debe tener 64 caracteres hexadecimales'),
    propuestas_ids: z.array(identificador).min(1).max(50).refine((ids) => new Set(ids).size === ids.length, 'no puede repetir movimientos'),
    /** Los mismos destildados que se mandaron al pedir la tanda que se está mirando. */
    pospuestos: z.array(identificador).max(500).optional(),
  }),
  corregir_propuesta: z.strictObject({
    propuesta_id: identificador,
    contrapartida_id: identificador.optional(),
    ensenar_regla: patronDeRegla.optional(),
    campo_regla_fudo: z.enum(['proveedor', 'comentario']).optional(),
    confirmar: z.literal(true).optional(),
    cliente_cuenta_id: identificador.optional(),
    costo_centavos: centavos.optional(),
    aprobar_revision_propina: z.literal(true).optional(),
    socio_id: identificador.optional(),
    beneficiario_retiro_id: identificador.optional(),
    clasificacion_retiro: clasificacionSalidaPersona.optional(),
    sucursal_id: identificador.nullable().optional(),
    turno_id: identificador.nullable().optional(),
    comun_confirmado: z.boolean().optional(),
    motivo_comun: z.string().trim().max(300).nullable().optional(),
  }).superRefine((datos, ctx) => {
    const esPersona = Boolean(datos.socio_id || datos.beneficiario_retiro_id);
    const tieneDimensiones = datos.sucursal_id !== undefined || datos.turno_id !== undefined
      || datos.comun_confirmado !== undefined || datos.motivo_comun !== undefined;
    if (datos.campo_regla_fudo && !datos.ensenar_regla) {
      ctx.addIssue({ code: 'custom', path: ['ensenar_regla'], message: 'indicá el proveedor o el texto del comentario' });
    }
    if ((datos.confirmar || datos.campo_regla_fudo) && !esPersona && (
      !datos.contrapartida_id || datos.cliente_cuenta_id || datos.costo_centavos || datos.aprobar_revision_propina
    )) {
      ctx.addIssue({ code: 'custom', path: ['contrapartida_id'], message: 'elegí la cuenta de la propuesta' });
    }
    if (datos.ensenar_regla !== undefined && !datos.contrapartida_id) {
      ctx.addIssue({ code: 'custom', path: ['contrapartida_id'], message: 'elegí la cuenta para enseñar la regla' });
    }
    if (!esPersona && !datos.contrapartida_id && !datos.cliente_cuenta_id && !datos.costo_centavos
      && !datos.aprobar_revision_propina && !tieneDimensiones) {
      ctx.addIssue({ code: 'custom', path: ['contrapartida_id'], message: 'es obligatorio' });
    }
  }),
  confirmar_propuestas: z.strictObject({ libro_id: identificador, propuestas: z.array(identificador).min(1).max(500) }),
  confirmar_pase_caja: datosConfirmarPaseCaja,
  cambiar_llave_ia: z.strictObject({ libro_id: identificador, modo: z.enum(['modo_aprobacion', 'reglas_aprobadas']) }),
  configurar_propinas: z.strictObject({ libro_id: identificador, activar: z.boolean() }),
  preparar_cierre: z.strictObject({
    libro_id: identificador, mes: z.iso.date().refine((fecha) => fecha.endsWith('-01'), 'debe ser el primer día del mes'),
    resultado_control: resultadoControl,
  }),
  descartar_cierre_preparado: z.strictObject({
    libro_id: identificador, mes: z.iso.date().refine((fecha) => fecha.endsWith('-01'), 'debe ser el primer día del mes'),
    pedido_id: identificador,
  }),
  registrar_asiento: cabeceraAsiento.extend({ renglones: z.array(renglonEnCentavos).min(2).max(1000) }),
  revertir_asiento: z.strictObject({ asiento_id: identificador, fecha: z.iso.date().optional(), motivo: motivo.optional() }),
  cargar_plan_gastronomia: z.object({ libro_id: identificador }),
  guardar_tablero_inicio: datosGuardarTableroInicio,
  guardar_menu_empresa: datosGuardarMenuEmpresa,
  crear_sucursal: z.strictObject({ libro_id: identificador, nombre: textoCorto(120) }),
  actualizar_sucursal: z.strictObject({ libro_id: identificador, sucursal_id: identificador, nombre: textoCorto(120).optional(), orden: z.int().min(1).max(999).optional(), activa: z.boolean().optional() }),
  crear_turno: z.strictObject({ libro_id: identificador, nombre: textoCorto(120), hora_desde: z.int().min(0).max(23).nullable().optional(), hora_hasta: z.int().min(0).max(23).nullable().optional() }),
  actualizar_turno: z.strictObject({ libro_id: identificador, turno_id: identificador, nombre: textoCorto(120).optional(), hora_desde: z.int().min(0).max(23).nullable().optional(), hora_hasta: z.int().min(0).max(23).nullable().optional(), orden: z.int().min(1).max(999).optional(), activa: z.boolean().optional() }),
  configurar_mapeo_caja_fudo: z.strictObject({ libro_id: identificador, caja_fudo: textoCorto(120), sucursal_id: identificador.nullable(), turno_id: identificador.nullable().optional() }),
  reclasificar_dimension_renglon: z.strictObject({
    libro_id: identificador, renglon_id: identificador,
    sucursal_id: identificador.nullable().optional(), turno_id: identificador.nullable().optional(),
    comun_confirmado: z.boolean().optional(), motivo_comun: textoCorto(300).nullable().optional(),
  }),
  ...comandosMisFinanzas,
  ...comandosSalidaPersona,
  desactivar_cuenta: cuentaEnLibro,
  borrar_cuenta: cuentaEnLibro,
  reactivar_cuenta: cuentaEnLibro,
  ...comandosCuentasCompra,
  crear_cuenta_compra: comandosCuentasCompra.crear_cuenta_compra.transform(conDiaDeInicio),
  llevar_stock_cuenta: comandosCuentasCompra.llevar_stock_cuenta.transform(conDiaDeInicio),
  registrar_conteo_stock: datosConteoStock.transform((d) => ({ ...d, mes: `${d.mes}-01` })),
  ...comandosTerceros,
  registrar_pago_socio: datosPagoSocio,
  guardar_cotizacion_manual: pedidoCotizacion.extend({
    valor_millonesimas: z.string().regex(/^\d{1,19}$/, 'debe ser un entero en millonésimas de hasta 19 dígitos'),
  }),
  crear_sujeto: condicionFiscal.extend({
    nombre: z.string().trim().min(1).max(160),
    tipo: z.enum(['persona_humana', 'persona_juridica']),
    cuit: z.string().trim().regex(/^(?:\d{11}|\d{2}-\d{8}-\d)$/, 'debe tener 11 dígitos, con o sin guiones')
      .transform((cuit) => cuit.replaceAll('-', '')),
  }).superRefine(validarCategoriaFiscal),
  cambiar_condicion_fiscal: condicionFiscal.extend({ sujeto_id: identificador }).superRefine(validarCategoriaFiscal),
  cargar_condicion_fiscal_anterior: condicionFiscal.extend({
    condicion: z.enum(['monotributo', 'responsable_inscripto', 'exento']),
    sujeto_id: identificador,
    primera_desde: z.iso.date(),
  }).superRefine(validarCategoriaFiscal),
  invitar_contador: z.object({ sujeto_id: identificador, correo: z.email().max(254).trim().toLowerCase() }),
  aceptar_invitacion: z.object({ invitacion_id: identificador }),
  cambiar_permisos_contador: z.object({ sujeto_id: identificador, usuario_id: identificador, permisos: z.array(permiso).max(3) }),
};

const parametrosRechazados = {
  cambiar_condicion_fiscal: 'desde: debe ser posterior a la fecha de inicio de la condición fiscal vigente.',
  invitar_contador: 'correo: indicá una dirección válida distinta de la tuya.',
  cambiar_permisos_contador: 'permisos: usá únicamente ver, confirmar_propuestas o aprobar_cierre.',
  guardar_cotizacion_manual: 'valor_millonesimas: indicá una cotización válida de hasta 19 dígitos.',
  registrar_asiento: 'tipo: debe ser «apertura» o «manual».',
  preparar_cierre: 'mes: indicá un mes válido.',
  cambiar_llave_ia: 'modo: debe ser «modo_aprobacion» o «reglas_aprobadas».',
  crear_credencial_asistente: 'dias: debe estar entre 1 y 90.',
} as const;

function traducirErrorDb(
  error: unknown,
  comando?: keyof typeof datosComando | 'aprobar_cierre' | 'crear_credencial_asistente' | 'cotizacion_automatica' | 'listar_pases_caja_pendientes',
): never {
  const codigo = error instanceof Error && 'code' in error ? error.code : undefined;
  const restriccion = error instanceof Error && 'constraint_name' in error ? error.constraint_name : undefined;
  const mensaje = error instanceof Error ? error.message : '';
  if ([
    'cierre_actor_persona', 'cierre_aal2', 'contexto_actor_requerido', 'propuestas_permiso_confirmar', 'ia_llave_apagada',
    'ia_sin_regla_aprobada', 'propuestas_actor_confirmar', 'llave_ia_solo_dueno', 'propinas_solo_dueno', 'reglas_aprobadas_por_persona',
    'cierre_descartar_solo_persona', 'cierre_descartar_solo_dueno',
    'equivalencia_producto_solo_persona', 'propina_mp_solo_persona', 'resolver_venta_fudo_solo_persona',
    'descartar_anulacion_consumo_interno_solo_persona', 'ventas_mp_solo_persona', 'movimientos_mp_solo_persona', 'tolerancia_desvio_mp_solo_persona',
    'agentes_gestion_persona', 'permiso_agente_solo_dueno', 'agente_rotar_solo_titular', 'resumen_agente_no_coincide',
    'resumen_agente_otro_sujeto', 'resumen_sin_permiso_agente', 'propuesta_sin_permiso_agente', 'resumen_reversa_solo_persona',
    'desvio_solo_persona', 'propinas_fudo_solo_persona', 'conteo_stock_solo_persona', 'reinicio_solo_dueno_app', 'reinicio_segundo_factor_reciente',
  ].includes(String(restriccion))) {
    throw new ErrorOperacion('prohibido', mensaje);
  }
  if (codigo === '42501') throw new ErrorOperacion('prohibido', 'No tenés permiso para esta operación.');
  if (codigo === 'FZ400') throw new ErrorOperacion('entrada', mensaje);
  if (codigo === 'FZ409') {
    throw new ErrorOperacion('conflicto', mensaje, undefined, undefined,
      restriccion === 'espejo_pendiente_confirmar' || undefined, restriccion === 'tercero_exceso_sin_confirmar' || undefined);
  }
  if (restriccion === 'periodos_advertencia_con_motivo') {
    throw new ErrorOperacion('conflicto', 'Hay un control con advertencia. Aceptá la diferencia con un motivo para cerrar.');
  }
  if (restriccion === 'importaciones_completas') throw new ErrorOperacion('entrada', mensaje);
  if (['cuentas_uso_mixto_en_su_negocio', 'cuentas_socio_de_persona_juridica', 'aperturas_tarjeta_detalle_o_total'].includes(String(restriccion))) {
    throw new ErrorOperacion('conflicto', mensaje);
  }
  if (['solo_persona_humana', 'socios_completos', 'condiciones_monotributo_persona_humana', 'medios_pago_cuenta_valida',
    'condiciones_fiscales_condicion_valida', 'condiciones_fiscales_categoria_valida'].includes(String(restriccion))) {
    throw new ErrorOperacion('entrada', mensaje);
  }
  if (['agentes_inmutables', 'permisos_agente_inmutables', 'resumenes_agente_inmutables'].includes(String(restriccion))) {
    throw new ErrorOperacion('conflicto', mensaje);
  }
  if (restriccion === 'asientos_inmutables' || restriccion === 'cuentas_saldo_cero_al_desactivar'
    || restriccion === 'cuentas_saldo_propio_cero'
    || restriccion === 'propuestas_confirmadas_inmutables' || restriccion === 'importaciones_inmutables') {
    throw new ErrorOperacion('conflicto', mensaje);
  }
  if (restriccion === 'asientos_una_reversa') throw new ErrorOperacion('conflicto', 'El asiento ya se revirtió.');
  if (restriccion === 'asientos_cuadran' || restriccion === 'asientos_desde_arranque' || restriccion === 'asientos_apertura_en_arranque') {
    throw new ErrorOperacion('entrada', mensaje);
  }
  if (restriccion === 'asientos_apertura_unica') throw new ErrorOperacion('conflicto', mensaje);
  if (codigo === 'P0002') {
    if (comando === 'aprobar_cierre') throw new ErrorOperacion('no_encontrado', 'No se encontró el pedido de cierre.');
    if (comando === 'completar_datos_fiscales' || comando === 'guardar_estructura' || comando === 'responder_negocio'
      || comando === 'cargar_condicion_fiscal_anterior') {
      throw new ErrorOperacion('no_encontrado', 'No se encontró el negocio.');
    }
    if (comando === 'registrar_asiento') throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    if (comando === 'crear_tercero') throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    if (comando === 'desactivar_tercero' || comando === 'reactivar_tercero') {
      throw new ErrorOperacion('no_encontrado', 'No se encontró el cliente o proveedor.');
    }
    if (comando === 'registrar_movimiento_tercero' || comando === 'registrar_pago_socio') {
      throw new ErrorOperacion('no_encontrado', 'No se encontró el libro o el cliente o proveedor.');
    }
    if (comando === 'preparar_cierre' || comando === 'descartar_cierre_preparado'
      || comando === 'importar_archivo' || comando === 'importar_creditos_mp'
      || comando === 'importar_fudo' || comando === 'configurar_medio_pago' || comando === 'configurar_billetera_mp'
      || comando === 'cambiar_llave_ia' || comando === 'configurar_propinas' || comando === 'guardar_stock_inicial' || comando === 'abrir_libro' || comando === 'adelantar_fecha_arranque'
      || comando === 'corregir_descalce_espejo' || comando === 'registrar_conteo_stock'
      || comando === 'fijar_fecha_arranque' || comando === 'importar_productos_fudo'
      || comando === 'costear_venta_fudo' || comando === 'importar_ventas_mp' || comando === 'fijar_tolerancia_desvio_mp'
      || comando === 'guardar_tablero_inicio' || comando === 'guardar_menu_empresa'
      || comando === 'guardar_y_confirmar_lote_planilla'
      || comando === 'crear_sucursal' || comando === 'actualizar_sucursal' || comando === 'crear_turno' || comando === 'actualizar_turno' || comando === 'configurar_mapeo_caja_fudo'
      || comando === 'confirmar_resumenes_ventas_fudo_lote' || comando === 'confirmar_lote_fudo' || comando === 'confirmar_lote_propinas_mp'
      || comando === 'resolver_propinas_mp'
      || comando === 'registrar_arqueo_caja' || comando === 'importar_planilla' || comando === 'confirmar_lote_planilla'
      || comando === 'listar_pases_caja_pendientes'
      || (comando && Object.hasOwn(comandosProducto, comando))) {
      throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    }
    if (comando === 'confirmar_grupo_regla') throw new ErrorOperacion('no_encontrado', 'No se encontró el grupo en el libro.');
    if (comando === 'aplicar_regla_pendientes') throw new ErrorOperacion('no_encontrado', 'No se encontró la regla en el libro.');
    if (comando === 'reclasificar_dimension_renglon') throw new ErrorOperacion('no_encontrado', 'No se encontró el renglón en el libro.');
    if (comando === 'corregir_propuesta' || comando === 'confirmar_propuestas' || comando === 'descartar_propuesta_planilla'
      || comando === 'descartar_propina_mp' || comando === 'confirmar_pase_caja') {
      throw new ErrorOperacion('no_encontrado', 'No se encontró la propuesta en el libro.');
    }
    const entidad = comando === 'cambiar_permisos_contador' ? 'la membresía'
      : comando === 'revertir_asiento' ? 'el asiento' : 'la cuenta';
    throw new ErrorOperacion('no_encontrado', `No se encontró ${entidad}.`);
  }
  if (restriccion === 'propuestas_operacion_mp_unica') {
    throw new ErrorOperacion('conflicto', 'El reporte incluye una operación de Mercado Pago que ya está en este libro.');
  }
  if (restriccion === 'renglones_cuenta_fk') {
    throw new ErrorOperacion('conflicto', 'La cuenta tiene movimientos. Podés desactivarla.');
  }
  if (restriccion === 'sujetos_cuit_digito_valido' || restriccion === 'contribuyentes_cuit_digito_valido') {
    throw new ErrorOperacion('entrada', 'El dígito verificador del CUIT no es válido.');
  }
  if (restriccion === 'sujetos_cuit_prefijo_valido' || restriccion === 'contribuyentes_cuit_prefijo') {
    throw new ErrorOperacion('entrada', 'El prefijo del CUIT no corresponde al tipo de sujeto.');
  }
  if (restriccion === 'cotizaciones_valor_millonesimas_check') {
    throw new ErrorOperacion('entrada', 'valor: la cotización debe ser mayor que cero.');
  }
  if (restriccion === 'productos_nombre_unico') {
    throw new ErrorOperacion('conflicto', 'Ya hay un producto con ese nombre en este libro.');
  }
  if (restriccion === 'costos_producto_pkey') {
    throw new ErrorOperacion('conflicto', 'Ya hay un costo desde esa fecha. Elegí otra vigencia.');
  }
  if (codigo === '23505' && comando === 'invitar_contador') {
    throw new ErrorOperacion('conflicto', 'La invitación ya se aceptó o la clave se usó con otros datos.');
  }
  if (['sucursales_nombre_unico', 'turnos_nombre_unico', 'sucursales_orden_unico', 'turnos_orden_unico'].includes(String(restriccion))) throw new ErrorOperacion('conflicto', 'Ya hay una sucursal o un turno con ese dato único en este libro.');
  if (codigo === '23505' || codigo === '23503') {
    throw new ErrorOperacion('conflicto', 'La operación entra en conflicto con datos existentes o con un pedido anterior.');
  }
  if (codigo === '22023' && comando && comando in parametrosRechazados) {
    throw new ErrorOperacion('entrada', parametrosRechazados[comando as keyof typeof parametrosRechazados]);
  }
  if (codigo === '22007' || codigo === '22008') {
    const campo = comando === 'crear_sujeto' || comando === 'cambiar_condicion_fiscal' ? 'desde'
      : comando === 'preparar_cierre' ? 'mes' : 'fecha';
    throw new ErrorOperacion('entrada', `${campo}: la fecha no es válida o está fuera de rango.`);
  }
  if (codigo === '22003') {
    const campo = comando === 'guardar_cotizacion_manual' || comando === 'cotizacion_automatica' ? 'valor' : 'renglones';
    throw new ErrorOperacion('entrada', `${campo}: el importe o su equivalente en pesos excede el máximo permitido.`);
  }
  if (codigo === '23502' && error instanceof Error && 'column_name' in error && typeof error.column_name === 'string') {
    throw new ErrorOperacion('entrada', `${error.column_name}: es obligatorio.`);
  }
  throw error;
}

export async function ejecutarComando(
  usuario: ActorOperacion,
  comando: keyof typeof datosComando,
  clave: unknown,
  entrada: unknown,
) {
  if (!Object.hasOwn(datosComando, comando)) {
    throw new ErrorOperacion('entrada', 'comando: no se reconoce la operación solicitada.');
  }
  const idempotencia = validarClaveIdempotencia(clave);
  const datos = validar(datosComando[comando] as z.ZodType<object>, entrada);
  let resultado: { respuesta: Record<string, string | number>; repetido: boolean };
  try {
    resultado = await comoUsuario(usuario, async (tx) => {
      const consulta = await sql<typeof resultado>`
        select * from public.ejecutar_comando(${idempotencia}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)
      `.execute(tx);
      return consulta.rows[0];
    });
  } catch (error) {
    traducirErrorDb(error, comando);
  }

  // El correo de una invitación lo deja la base en la cola; lo manda ops/correos, nunca el motor.
  return resultado.respuesta;
}

export const AVISO_LOTE_CAMBIO = 'El lote cambió mientras lo mirabas. Actualizá la bandeja y confirmá de nuevo.';

export function guardarYConfirmarLotePlanilla(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const datos = validar(datosGuardarLotePlanilla, entrada);
  return ejecutarComando(usuario, 'guardar_y_confirmar_lote_planilla', idempotencia, datos) as Promise<{ confirmadas: number }>;
}

export function listarSujetos(usuario: ActorOperacion) {
  return comoUsuario(usuario, (tx) => tx.selectFrom('sujetos').selectAll().orderBy('nombre').execute());
}

export function consultarSujeto(usuario: ActorOperacion, id: string, enFecha: string | null) {
  const sujetoId = validar(identificador, id, 'sujeto_id');
  const fecha = enFecha === null ? hoyEnArgentina() : validar(z.iso.date(), enFecha, 'fecha');
  return comoUsuario(usuario, async (tx) => {
    const sujeto = await tx.selectFrom('sujetos').selectAll().where('id', '=', sujetoId).executeTakeFirst();
    if (!sujeto) throw new ErrorOperacion('no_encontrado', 'No se encontró el sujeto.');

    const libros = await tx.selectFrom('libros').select([
      'id', 'nombre', 'moneda_base', sql<string>`fecha_arranque::text`.as('fecha_arranque'), 'sin_inscripcion_previa',
    ]).where('sujeto_id', '=', sujetoId).orderBy('nombre').execute();
    const condicion = sujeto.contribuyente_id === null ? null : await tx.selectFrom('condiciones_fiscales').select([
      'condicion', 'categoria', sql<string>`desde::text`.as('desde'), sql<string | null>`hasta::text`.as('hasta'),
    ]).where('contribuyente_id', '=', sujeto.contribuyente_id)
      .where(sql<boolean>`desde <= ${fecha}::date and (hasta is null or hasta > ${fecha}::date)`)
      .executeTakeFirst();
    const situacion = sujeto.contribuyente_id === null ? null : (await sql<{ situacion_fiscal: string }>`
      select situacion_fiscal from public.contribuyentes where id = ${sujeto.contribuyente_id}::uuid`.execute(tx)).rows[0]?.situacion_fiscal ?? null;
    const membresias = await tx.selectFrom('membresias as m')
      .leftJoin('invitaciones as i', (unir) => unir
        .onRef('i.sujeto_id', '=', 'm.sujeto_id').onRef('i.aceptada_por', '=', 'm.usuario_id'))
      .select(['m.usuario_id', 'm.rol', 'm.permisos', 'i.id as invitacion_id', 'i.correo'])
      .where('m.sujeto_id', '=', sujetoId).orderBy('m.usuario_id').execute();
    return { ...sujeto, situacion_fiscal: situacion, libros, condicion_fiscal: condicion ?? null, membresias };
  });
}

export type CondicionFiscalHistorial = { condicion: string; categoria: string | null; desde: string; hasta: string | null };

/** Historia fiscal ordenada del contribuyente de un negocio; la seguridad por fila alcanza para leerla. */
export function consultarCondicionesFiscales(usuario: ActorOperacion, id: string): Promise<CondicionFiscalHistorial[]> {
  const sujetoId = validar(identificador, id, 'sujeto_id');
  return comoUsuario(usuario, async (tx) => {
    const sujeto = await tx.selectFrom('sujetos').select(['contribuyente_id']).where('id', '=', sujetoId).executeTakeFirst();
    if (!sujeto) throw new ErrorOperacion('no_encontrado', 'No se encontró el sujeto.');
    if (sujeto.contribuyente_id === null) return [];
    return tx.selectFrom('condiciones_fiscales').select([
      'condicion', 'categoria', sql<string>`desde::text`.as('desde'), sql<string | null>`hasta::text`.as('hasta'),
    ]).where('contribuyente_id', '=', sujeto.contribuyente_id).orderBy('desde').execute();
  });
}

export type LibroVisible = {
  libroId: string; sujetoId: string; negocio: string; tipoNegocio: string | null; monedaBase: 'ARS' | 'USD';
  esDueno: boolean; pendientes: number; itemsOcultos: string[];
  propinasActivadas: boolean; propinasEstado: 'sin_responder' | 'activadas' | 'desactivadas';
  propinasOrigen: 'detectada' | 'dueno' | null;
  fudoPuntoVenta: boolean;
};

// Lectura única de contexto para la navegación: libros visibles, dueño y pendientes por libro.
export function listarLibrosVisibles(usuario: ActorOperacion): Promise<LibroVisible[]> {
  return comoUsuario(usuario, async (tx) => {
    const { rows } = await sql<{
      libro_id: string; sujeto_id: string; negocio: string; tipo_negocio: string | null; moneda_base: string;
      es_dueno: boolean; pendientes: number; items_ocultos: string[] | null;
      propinas_activadas: boolean; propinas_estado: 'sin_responder' | 'activadas' | 'desactivadas';
      propinas_origen: 'detectada' | 'dueno' | null; fudo_punto_venta: boolean;
    }>`
      select l.id as libro_id, s.id as sujeto_id, s.nombre as negocio, s.tipo_negocio, l.moneda_base,
        exists (select 1 from public.membresias m
          where m.sujeto_id = s.id and m.usuario_id = auth.uid() and m.rol = 'dueño') as es_dueno,
        (select count(*)::int from public.propuestas p
          where p.libro_id = l.id and p.estado = 'pendiente' and not p.descartada) as pendientes,
        coalesce((select me.items_ocultos from public.menu_empresa me where me.libro_id = l.id), '{}'::text[]) as items_ocultos,
        public.propinas_activadas(l.id) as propinas_activadas,
        l.propinas_estado, l.propinas_origen,
        exists (select 1 from public.estructuras_negocio e
          where e.sujeto_id = s.id and e.estructura->>'punto_venta' = 'fudo') as fudo_punto_venta
      from public.sujetos s
        join lateral (
          select b.id, b.moneda_base, b.propinas_estado, b.propinas_origen from public.libros b
          where b.sujeto_id = s.id order by b.nombre, b.id limit 1
        ) l on true
      where s.clase = 'negocio'
      order by s.nombre, s.id
    `.execute(tx);
    return rows.map((fila) => ({
      libroId: fila.libro_id, sujetoId: fila.sujeto_id, negocio: fila.negocio,
      tipoNegocio: fila.tipo_negocio ?? null,
      monedaBase: fila.moneda_base === 'USD' ? 'USD' as const : 'ARS' as const,
      esDueno: fila.es_dueno, pendientes: fila.pendientes, itemsOcultos: fila.items_ocultos ?? [],
      propinasActivadas: fila.propinas_activadas, propinasEstado: fila.propinas_estado, propinasOrigen: fila.propinas_origen,
      fudoPuntoVenta: fila.fudo_punto_venta,
    }));
  });
}

export type PropinasLibro = Readonly<{
  libro_id: string;
  estado: 'sin_responder' | 'activadas' | 'desactivadas';
  origen: 'detectada' | 'dueno' | null;
  activadas: boolean;
  por: string | null;
  por_nombre: string | null;
  en: string | null;
  anterior: 'sin_responder' | 'activadas' | 'desactivadas' | null;
  saldo_centavos: string;
  cuenta_codigo: string | null;
  pendientes_mp: { cantidad: number; total_centavos: string; desde: string | null; hasta: string | null };
  pendientes_caja: { cantidad: number; total_centavos: string; desde: string | null; hasta: string | null };
}>;

// Lectura acotada para Configuración › Propinas: estado, último cambio, saldo y pendientes que impiden apagar.
export function consultarPropinasLibro(usuario: ActorOperacion, libro: string): Promise<PropinasLibro> {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<{
      libro_id: string; estado: PropinasLibro['estado']; origen: PropinasLibro['origen']; activadas: boolean;
      por: string | null; por_nombre: string | null; en: string | null; anterior: PropinasLibro['anterior'];
      saldo: string; cuenta_codigo: string | null; mp: PropinasLibro['pendientes_mp'] | null; caja: PropinasLibro['pendientes_caja'] | null;
    }>`
      select l.id as libro_id, l.propinas_estado as estado, l.propinas_origen as origen,
        public.propinas_activadas(l.id) as activadas, l.propinas_por as por, ident.nombre as por_nombre,
        l.propinas_en::text as en, ant.anterior,
        coalesce((select sum(r.haber - r.debe) from public.renglones r
          join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
          where a.libro_id = l.id and c.rol = 'propinas'), 0)::text as saldo,
        (select c.codigo from public.cuentas c where c.libro_id = l.id and c.rol = 'propinas' limit 1) as cuenta_codigo,
        (select jsonb_build_object('cantidad', count(*)::int, 'total_centavos', coalesce(sum(p.importe), 0)::text,
          'desde', min(p.fecha)::text, 'hasta', max(p.fecha)::text)
          from public.propuestas p where p.libro_id = l.id and p.fudo_tipo = 'propina_mp'
            and p.asiento_id is null and not p.descartada) as mp,
        (select jsonb_build_object('cantidad', count(*)::int, 'total_centavos', coalesce(sum(p.importe), 0)::text,
          'desde', min(p.fecha)::text, 'hasta', max(p.fecha)::text)
          from public.propuestas p join public.cuentas c on c.libro_id = l.id and c.rol = 'propinas'
          where p.libro_id = l.id and p.fudo_tipo is distinct from 'propina_mp' and p.asiento_id is null
            and not p.descartada and (p.contrapartida_id = c.id or p.cuenta_origen_id = c.id)) as caja
      from public.libros l
        left join lateral (select nombre from public.identidad_miembro_sujeto(l.sujeto_id, l.propinas_por) limit 1) ident
          on l.propinas_por is not null
        left join lateral (select a.detalle->'anterior'->>'estado' as anterior from public.auditoria a
          where a.sujeto_id = l.sujeto_id and a.accion = 'configurar_propinas'
            and a.detalle->>'libro_id' = l.id::text order by a.id desc limit 1) ant on true
      where l.id = ${libroId}::uuid and public.tiene_permiso(l.sujeto_id, 'ver')
    `.execute(tx);
    if (!fila) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const vacio = { cantidad: 0, total_centavos: '0', desde: null, hasta: null };
    return {
      libro_id: fila.libro_id, estado: fila.estado, origen: fila.origen, activadas: fila.activadas,
      por: fila.por, por_nombre: fila.por_nombre, en: fila.en, anterior: fila.anterior,
      saldo_centavos: fila.saldo, cuenta_codigo: fila.cuenta_codigo, pendientes_mp: fila.mp ?? vacio, pendientes_caja: fila.caja ?? vacio,
    };
  });
}

export function consultarPermiso(usuario: ActorOperacion, id: string, operacion: string | null) {
  const sujetoId = validar(identificador, id, 'sujeto_id');
  const permisoSolicitado = validar(permiso, operacion, 'permiso');
  return comoUsuario(usuario, async (tx) => {
    const resultado = await sql<{ permitido: boolean }>`
      select public.tiene_permiso(${sujetoId}::uuid, ${permisoSolicitado}) as permitido
    `.execute(tx);
    if (!resultado.rows[0].permitido) throw new ErrorOperacion('prohibido', 'No tenés ese permiso.');
    return { permitido: true };
  });
}

export function listarInvitaciones(usuario: ActorOperacion) {
  return comoUsuario(usuario, (tx) => tx.selectFrom('invitaciones').select(['id', 'sujeto_id'])
    .where('aceptada_por', 'is', null).where('correo', '=', sql<string>`public.correo_verificado()`).execute());
}

export function listarCuentas(usuario: ActorOperacion, id: string) {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select(['id', 'moneda_base']).where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return tx.selectFrom('cuentas').select([
      'id', 'libro_id', 'padre_id', 'codigo', 'nombre', 'tipo', 'naturaleza', 'moneda', 'activa', 'imputable',
      'es_base', 'nombre_original', 'subcuentas', 'es_minima', 'tipo_cuenta', 'rol',
      sql<string | null>`renglon_resultado`.as('renglon_resultado'), sql<string | null>`tipo_gasto`.as('tipo_gasto'),
      sql<string | null>`(select p.cuenta_stock_id from public.pares_stock p where p.cuenta_compras_id = cuentas.id)`.as('cuenta_stock_id'),
      sql<boolean>`coalesce(starts_with(codigo, (select rubro.codigo || '.' from public.cuentas m join public.cuentas rubro on rubro.id = m.padre_id
        where m.libro_id = ${libroId} and m.rol = 'mercaderias')), false)`.as('solo_stock'),
      sql<boolean>`case when cuentas.moneda is not null and cuentas.moneda <> ${libro.moneda_base}
        then public.bloquea_salida_dolares_efectivo(cuentas.id) else false end`.as('bloquea_salida_dolares'),
    ]).where('libro_id', '=', libroId).orderBy('codigo').execute();
  });
}

export type CuentaPlanCuentas = {
  id: string; libro_id: string; padre_id: string | null; codigo: string; nombre: string;
  tipo: string; naturaleza: 'deudora' | 'acreedora'; moneda: string | null; activa: boolean; imputable: boolean;
  es_base: boolean; nombre_original: string | null; subcuentas: 'rubro' | 'opcional' | 'no' | null;
  es_minima: boolean; rol: string | null; tipo_cuenta: string | null; renglon_resultado: string | null;
  tipo_gasto: string | null; cuenta_stock_id: string | null;
  proteccion: 'minima' | 'rol' | null;
  saldo_centavos: string; saldo_original_centavos: string;
  en_mapa_cobro: boolean; admite_alta_libre: boolean; admite_alta_por_tipo: boolean; siguiente_codigo: string | null;
  bloquea_salida_dolares: boolean;
};
export type PlanCuentas = {
  libro_id: string; moneda_base: string; es_dueno: boolean; cuentas: CuentaPlanCuentas[];
};

// Lectura dedicada del Plan de cuentas: una sola consulta con saldos, mapa, alta libre y próximo código.
export function consultarPlanCuentas(usuario: ActorOperacion, libro: string): Promise<PlanCuentas> {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<PlanCuentas>`
      with recursive saldos as (
        select r.cuenta_id,
          coalesce(sum(r.debe) - sum(r.haber), 0) as pesos,
          coalesce(sum(case when r.debe > 0 then coalesce(r.importe_original, r.debe)
            else -coalesce(r.importe_original, r.haber) end), 0) as original
        from public.renglones r
        where r.cuenta_id in (select id from public.cuentas where libro_id = ${libroId}::uuid)
        group by r.cuenta_id
      ), arbol as (
        select c.id as cuenta_id, c.id as ancestro_id, c.padre_id as siguiente_id, c.rol as rol
        from public.cuentas c where c.libro_id = ${libroId}::uuid
        union all
        select a.cuenta_id, p.id, p.padre_id, p.rol
        from arbol a join public.cuentas p on p.id = a.siguiente_id and p.libro_id = ${libroId}::uuid
      ), roles as (
        select a.cuenta_id,
          bool_or(a.rol is not null and exists (
            select 1 from public.tipos_cuenta t where t.rubro_rol = a.rol
          )) as rubro_tipo,
          bool_or(a.rol in ('socios', 'cuentas_particulares', 'retiros_titular', 'anticipos_utilidades', 'utilidades_a_pagar')) as rubro_socio
        from arbol a group by a.cuenta_id
      ), proteccion as (
        select * from public.proteccion_cuentas_plan(${libroId}::uuid)
      ), evaluadas as (
        select c.*, coalesce(s.pesos, 0) as saldo_pesos, coalesce(s.original, 0) as saldo_original,
          exists (select 1 from public.mapas_cobro_nodos n where n.libro_id = c.libro_id and n.cuenta_id = c.id) as en_mapa_cobro,
          p.proteccion, coalesce(r.rubro_tipo, false) as rubro_tipo,
          (
            c.activa and coalesce(c.subcuentas in ('rubro', 'opcional'), false)
            and c.rol is not null
            and exists (select 1 from public.tipos_cuenta t where t.rubro_rol = c.rol and t.activo)
          ) as admite_alta_por_tipo,
          (
            c.activa and coalesce(c.subcuentas in ('rubro', 'opcional'), false)
            and not coalesce(r.rubro_tipo, false)
            and not coalesce(r.rubro_socio, false)
            and c.tipo <> 'patrimonio'
            and not (c.imputable and coalesce(s.pesos, 0) <> 0)
            and not exists (select 1 from public.pares_stock ps where c.id in (ps.cuenta_compras_id, ps.cuenta_stock_id))
          ) as admite_alta_libre
        from public.cuentas c
        left join saldos s on s.cuenta_id = c.id
        left join roles r on r.cuenta_id = c.id
        left join proteccion p on p.cuenta_id = c.id
        where c.libro_id = ${libroId}::uuid
      ), con_codigo as (
        select c.*,
          greatest(coalesce((
            select max(split_part(substr(h.codigo, length(c.codigo) + 2), '.', 1)::int)
            from public.cuentas h
            where h.libro_id = c.libro_id and h.padre_id = c.id
              and substr(h.codigo, length(c.codigo) + 2) ~ '^[0-9]{1,3}$'
          ), case when c.rol = 'otros_creditos' then 69 else 49 end),
          case when c.rol = 'otros_creditos' then 69 else 49 end) + 1 as siguiente_numero,
          case when c.rol in ('cc_clientes', 'proveedores') then 3 else 2 end as siguiente_digitos
        from evaluadas c
      )
      select l.id as libro_id, l.moneda_base,
        exists (select 1 from public.membresias m where m.sujeto_id = l.sujeto_id
          and m.usuario_id = auth.uid() and m.rol = 'dueño') as es_dueno,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', c.id, 'libro_id', c.libro_id, 'padre_id', c.padre_id, 'codigo', c.codigo, 'nombre', c.nombre,
            'tipo', c.tipo, 'naturaleza', c.naturaleza, 'moneda', c.moneda, 'activa', c.activa, 'imputable', c.imputable,
            'es_base', c.es_base, 'nombre_original', c.nombre_original, 'subcuentas', c.subcuentas,
            'es_minima', c.es_minima, 'rol', c.rol, 'tipo_cuenta', c.tipo_cuenta, 'renglon_resultado', c.renglon_resultado,
            'tipo_gasto', c.tipo_gasto,
            'cuenta_stock_id', (select ps.cuenta_stock_id from public.pares_stock ps where ps.cuenta_compras_id = c.id),
            'proteccion', c.proteccion,
            'saldo_centavos', c.saldo_pesos::text, 'saldo_original_centavos', c.saldo_original::text,
            'en_mapa_cobro', c.en_mapa_cobro, 'admite_alta_libre', c.admite_alta_libre,
            'admite_alta_por_tipo', c.admite_alta_por_tipo,
            'bloquea_salida_dolares', case when c.moneda is not null and c.moneda <> l.moneda_base
              then public.bloquea_salida_dolares_efectivo(c.id) else false end,
            'siguiente_codigo', case when c.admite_alta_libre
              and c.siguiente_numero <= case when c.siguiente_digitos = 3 then 999 else 99 end
              then c.codigo || '.' || lpad(c.siguiente_numero::text, c.siguiente_digitos, '0') end
          ) order by c.codigo)
          from con_codigo c
        ), '[]'::jsonb) as cuentas
      from public.libros l
      where l.id = ${libroId}::uuid and public.tiene_permiso(l.sujeto_id, 'ver')
    `.execute(tx);
    if (!fila) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return fila;
  });
}

export type EstadoEfectivoOtrasMonedas = {
  libro_id: string; cuenta_id: string; codigo: string; moneda: string | null;
  quedo_en_pesos: boolean; motivos: string[]; motivo: string | null;
};

// #370 (363-A): estado de «Efectivo en otras monedas» (1.1.01.02) por libro y motivo por el que quedó en pesos.
export function consultarEstadoEfectivoOtrasMonedas(usuario: ActorOperacion, libro: string): Promise<EstadoEfectivoOtrasMonedas> {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<EstadoEfectivoOtrasMonedas>`
      select libro_id, cuenta_id, codigo, moneda, quedo_en_pesos, motivos, motivo
      from public.estado_efectivo_otras_monedas(${libroId}::uuid)
    `.execute(tx);
    if (!fila) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return fila;
  });
}

export type CatalogosDimensiones = {
  sucursales: { id: string; nombre: string; orden: number; activa: boolean }[];
  turnos: { id: string; nombre: string; hora_desde: number | null; hora_hasta: number | null; orden: number; activa: boolean }[];
  mapeo_cajas_fudo: { id: string; caja_fudo: string; sucursal_id: string; turno_id: string | null }[];
  cajas_fudo: { caja_fudo: string; sucursal_id: string | null; turno_id: string | null }[];
};
export function listarCatalogosDimensiones(usuario: ActorOperacion, id: string): Promise<CatalogosDimensiones> {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows: [datos] } = await sql<CatalogosDimensiones>`
      select
        coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'nombre', s.nombre, 'orden', s.orden, 'activa', s.activa) order by s.orden, s.id) from public.sucursales s where s.libro_id = ${libroId}::uuid), '[]'::jsonb) as sucursales,
        coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'nombre', t.nombre, 'hora_desde', t.hora_desde, 'hora_hasta', t.hora_hasta, 'orden', t.orden, 'activa', t.activa) order by t.orden, t.id) from public.turnos t where t.libro_id = ${libroId}::uuid), '[]'::jsonb) as turnos,
        coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'caja_fudo', m.caja_fudo, 'sucursal_id', m.sucursal_id, 'turno_id', m.turno_id) order by m.caja_normalizada, m.id) from public.mapeo_cajas_fudo m where m.libro_id = ${libroId}::uuid), '[]'::jsonb) as mapeo_cajas_fudo,
        coalesce((with importadas as (
            select distinct on (public.normalizar_nombre(btrim(p.fudo_detalle->>'caja'))) public.normalizar_nombre(btrim(p.fudo_detalle->>'caja')) as clave, btrim(p.fudo_detalle->>'caja') as caja_fudo
            from public.propuestas p where p.libro_id = ${libroId}::uuid and nullif(btrim(p.fudo_detalle->>'caja'), '') is not null order by 1, 2
          ), mapeadas as (
            select m.caja_normalizada as clave, m.caja_fudo from public.mapeo_cajas_fudo m where m.libro_id = ${libroId}::uuid
          ), todas as (
            select clave, caja_fudo from mapeadas union all select i.clave, i.caja_fudo from importadas i where not exists (select 1 from mapeadas m where m.clave = i.clave)
          ) select jsonb_agg(jsonb_build_object('caja_fudo', t.caja_fudo, 'sucursal_id', m.sucursal_id, 'turno_id', m.turno_id) order by t.clave)
          from todas t left join public.mapeo_cajas_fudo m on m.libro_id = ${libroId}::uuid and m.caja_normalizada = t.clave), '[]'::jsonb) as cajas_fudo
    `.execute(tx);
    return datos;
  });
}
export const listarSucursales = async (usuario: ActorOperacion, id: string) => (await listarCatalogosDimensiones(usuario, id)).sucursales;
export const listarTurnos = async (usuario: ActorOperacion, id: string) => (await listarCatalogosDimensiones(usuario, id)).turnos;
export const listarMapeoCajasFudo = async (usuario: ActorOperacion, id: string) => (await listarCatalogosDimensiones(usuario, id)).mapeo_cajas_fudo;
export type TipoCuentaDisponible = {
  codigo: string;
  nombre: string;
  modulo: string;
  admite_par_cobro: boolean;
  siguiente_codigo: string | null;
  siguiente_codigo_secundario: string | null;
};

export function listarTiposCuenta(usuario: ActorOperacion, id: string): Promise<TipoCuentaDisponible[]> {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const resultado = await sql<{ tipos: TipoCuentaDisponible[] }>`
      select public.listar_tipos_cuenta(${libroId}::uuid) as tipos
    `.execute(tx);
    return resultado.rows[0].tipos;
  });
}

export function consultarCuenta(usuario: ActorOperacion, libro: string, cuenta: string) {
  const [libroId, cuentaId] = [validar(identificador, libro, 'libro_id'), validar(identificador, cuenta, 'cuenta_id')];
  return comoUsuario(usuario, async (tx) => {
    const registro = await tx.selectFrom('cuentas').select([
      'id', 'libro_id', 'padre_id', 'codigo', 'nombre', 'nombre_original', 'es_base', 'subcuentas', 'es_minima',
      'tipo', 'naturaleza', 'moneda', 'activa', 'imputable', 'tipo_cuenta',
    ]).where('libro_id', '=', libroId).where('id', '=', cuentaId).executeTakeFirst();
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró la cuenta.');
    const { subcuentas, ...detalle } = registro;
    const bloqueo = await sql<{ bloquea: boolean }>`
      select public.bloquea_salida_dolares_efectivo(${cuentaId}::uuid) as bloquea`.execute(tx);
    const bloquea = bloqueo.rows[0]?.bloquea ?? false;
    // Una cuenta propia admite subcuentas; una base, según el plan base.
    return { ...detalle, subcuentas, admite_subcuentas: subcuentas !== 'no', bloquea_salida_dolares: bloquea };
  });
}

export type RolTercero = 'cliente' | 'proveedor';
export type SentidoSaldoTercero = 'debe' | 'le_debemos' | 'saldo_a_favor' | 'al_dia';
export type TerceroLeido = {
  id: string; libro_id: string; rol: RolTercero; nombre: string; contacto: string | null; cuit: string | null;
  cuenta_id: string; cuenta_codigo: string; cuenta_compra_habitual_id: string | null; activa: boolean;
  cuenta_compra_habitual_codigo: string | null; cuenta_compra_habitual_nombre: string | null;
  saldo_centavos: string; sentido: SentidoSaldoTercero; desde: string | null;
  /** Tipo del asiento que inicia el saldo vigente: tras un reparto es «reclasificacion». */
  desde_tipo: string | null;
};
type CuentaMadreTercero = { cuenta_madre_codigo: string | null; cuenta_madre_nombre: string | null };
type FilaTercero = Omit<TerceroLeido, 'sentido' | 'desde' | 'desde_tipo'>;
export type MovimientoTercero = {
  asiento_id: string; numero: number; fecha: string; orden: number; tipo: string; motivo: string;
  debe_centavos: string; haber_centavos: string; importe_centavos: string; saldo_centavos: string; sentido: SentidoSaldoTercero;
};
export type FichaTercero = TerceroLeido & CuentaMadreTercero & { movimientos: MovimientoTercero[] };
/** Saldo directo de la cuenta general, todavía sin repartir por persona. */
export type CuentaGeneralTerceros = { id: string; codigo: string; nombre: string; saldo_centavos: string; sentido: SentidoSaldoTercero };
export type ListaTerceros = {
  libro_id: string; rol: RolTercero; total_centavos: string; total_a_favor_centavos: string; personas: TerceroLeido[];
  activos: { total: number; con_deuda: number; a_favor: number; al_dia: number };
  cuenta_general: CuentaGeneralTerceros | null;
};
export type ResumenTercerosInicio = Record<'clientes' | 'proveedores', Omit<ListaTerceros, 'personas'>>;

export function sentidoDeSaldoTercero(rol: RolTercero, saldo: bigint): SentidoSaldoTercero {
  if (saldo === 0n) return 'al_dia';
  if (rol === 'cliente') return saldo > 0n ? 'debe' : 'saldo_a_favor';
  return saldo < 0n ? 'le_debemos' : 'saldo_a_favor';
}

function inicioDeSaldoTercero<T extends { delta: bigint }>(saldoFinal: bigint, movimientos: readonly T[]): T | null {
  if (saldoFinal === 0n) return null;
  let saldo = 0n;
  let ultimoContrario = -1;
  for (let i = 0; i < movimientos.length; i += 1) {
    saldo += movimientos[i].delta;
    if (saldo === 0n || (saldo > 0n) !== (saldoFinal > 0n)) ultimoContrario = i;
  }
  return movimientos[ultimoContrario + 1] ?? null;
}

export function desdeDeSaldoTercero(saldoFinal: bigint, movimientos: readonly { fecha: string; delta: bigint }[]): string | null {
  return inicioDeSaldoTercero(saldoFinal, movimientos)?.fecha ?? null;
}

const sqlTercero = `
  select t.id::text as id, t.libro_id::text as libro_id, t.rol, t.nombre, t.contacto, t.cuit,
    t.cuenta_id::text as cuenta_id, c.codigo as cuenta_codigo, t.cuenta_compra_habitual_id::text as cuenta_compra_habitual_id,
    h.codigo as cuenta_compra_habitual_codigo, h.nombre as cuenta_compra_habitual_nombre,
    m.codigo as cuenta_madre_codigo, m.nombre as cuenta_madre_nombre,
    t.activa, coalesce((select sum(r.debe - r.haber) from public.renglones r where r.cuenta_id = t.cuenta_id), 0)::text as saldo_centavos
  from public.terceros t join public.cuentas c on c.id = t.cuenta_id
    left join public.cuentas m on m.id = c.padre_id left join public.cuentas h on h.id = t.cuenta_compra_habitual_id`;

export function listarTerceros(usuario: ActorOperacion, libro: string, rol: unknown): Promise<ListaTerceros> {
  const libroId = validar(identificador, libro, 'libro_id');
  const rolValido = validar(rolTercero, rol, 'rol');
  return comoUsuario(usuario, async (tx) => {
    const existe = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!existe) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows: filas } = await sql<FilaTercero & { desde: string | null; desde_tipo: string | null }>`
      with base as (select t.id, t.libro_id, t.rol, t.nombre, t.nombre_normalizado, t.contacto, t.cuit,
          t.cuenta_id, c.codigo as cuenta_codigo, t.cuenta_compra_habitual_id, t.activa,
          h.codigo as cuenta_compra_habitual_codigo, h.nombre as cuenta_compra_habitual_nombre
        from public.terceros t join public.cuentas c on c.id = t.cuenta_id
        left join public.cuentas h on h.id = t.cuenta_compra_habitual_id
        where t.libro_id = ${libroId}::uuid and t.rol = ${rolValido}),
      saldos as (select b.*, coalesce(sc.saldo, 0) as saldo from base b left join (select r.cuenta_id,
          sum(r.debe - r.haber) as saldo from public.renglones r join base b on b.cuenta_id = r.cuenta_id
          group by r.cuenta_id) sc on sc.cuenta_id = b.cuenta_id),
      mov as (select s.id as tercero_id, row_number() over (partition by s.id order by a.fecha, a.numero, r.orden) as fila,
          a.fecha::text as fecha, a.tipo, sum(r.debe - r.haber) over (partition by s.id order by a.fecha, a.numero, r.orden
            rows between unbounded preceding and current row) as corrido, s.saldo as saldo_final
        from saldos s join public.renglones r on r.cuenta_id = s.cuenta_id
        join public.asientos a on a.id = r.asiento_id and a.libro_id = s.libro_id where s.saldo <> 0),
      marcado as (select m.*, max(case when m.corrido = 0 or sign(m.corrido) <> sign(m.saldo_final)
          then m.fila else 0 end) over (partition by m.tercero_id) as ultimo from mov m)
      select s.id::text as id, s.libro_id::text as libro_id, s.rol, s.nombre, s.contacto, s.cuit,
        s.cuenta_id::text as cuenta_id, s.cuenta_codigo, s.cuenta_compra_habitual_id::text as cuenta_compra_habitual_id,
        s.cuenta_compra_habitual_codigo, s.cuenta_compra_habitual_nombre,
        s.activa, s.saldo::text as saldo_centavos, d.fecha as desde, d.tipo as desde_tipo
      from saldos s left join marcado d on d.tercero_id = s.id and d.fila = d.ultimo + 1 order by s.nombre_normalizado, s.id
    `.execute(tx);
    let total = 0n; let totalFavor = 0n;
    const personas = filas.map((fila) => {
      const saldo = BigInt(fila.saldo_centavos); const sentido = sentidoDeSaldoTercero(fila.rol, saldo);
      const abs = saldo < 0n ? -saldo : saldo;
      if (sentido === 'debe' || sentido === 'le_debemos') total += abs;
      if (sentido === 'saldo_a_favor') totalFavor += abs;
      return { ...fila, sentido };
    });
    const { rows: [general] } = await sql<Omit<CuentaGeneralTerceros, 'sentido'>>`
      select c.id::text as id, c.codigo, c.nombre, coalesce(sum(r.debe - r.haber), 0)::text as saldo_centavos
      from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = ${libroId}::uuid and c.rol = ${rolValido === 'cliente' ? 'cc_clientes' : 'proveedores'}
      group by c.id`.execute(tx);
    const activas = personas.filter((p) => p.activa);
    const aFavor = activas.filter((p) => p.sentido === 'saldo_a_favor').length;
    const alDia = activas.filter((p) => p.sentido === 'al_dia').length;
    return {
      libro_id: libroId, rol: rolValido, total_centavos: total.toString(), total_a_favor_centavos: totalFavor.toString(), personas,
      activos: { total: activas.length, con_deuda: activas.length - aFavor - alDia, a_favor: aFavor, al_dia: alDia },
      cuenta_general: general ? { ...general, sentido: sentidoDeSaldoTercero(rolValido, BigInt(general.saldo_centavos)) } : null,
    };
  });
}

type FilaResumenTerceros = Pick<ListaTerceros, 'rol' | 'total_centavos' | 'total_a_favor_centavos'> & ListaTerceros['activos']
  & { id: string | null; codigo: string; nombre: string; saldo_centavos: string };

// Transacción propia y una sola consulta: si falta la tabla, Inicio abre igual. Cualquier otro error se propaga.
export async function consultarResumenTercerosInicio(usuario: ActorOperacion, libro: string): Promise<ResumenTercerosInicio | null> {
  const libroId = validar(identificador, libro, 'libro_id');
  try {
    return await comoUsuario(usuario, async (tx) => {
      const existe = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
      if (!existe) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
      // «deuda» es positiva cuando el cliente debe o cuando le debemos al proveedor.
      const { rows } = await sql<FilaResumenTerceros>`
        with personas as (select t.rol, t.activa, case t.rol when 'cliente' then 1 else -1 end
            * coalesce((select sum(r.debe - r.haber) from public.renglones r where r.cuenta_id = t.cuenta_id), 0) as deuda
          from public.terceros t where t.libro_id = ${libroId}::uuid)
        select g.rol, coalesce(sum(p.deuda) filter (where p.deuda > 0), 0)::text as total_centavos,
          coalesce(-sum(p.deuda) filter (where p.deuda < 0), 0)::text as total_a_favor_centavos,
          count(*) filter (where p.activa)::int as total, count(*) filter (where p.activa and p.deuda > 0)::int as con_deuda,
          count(*) filter (where p.activa and p.deuda < 0)::int as a_favor, count(*) filter (where p.activa and p.deuda = 0)::int as al_dia,
          c.id::text as id, c.codigo, c.nombre,
          coalesce((select sum(r.debe - r.haber) from public.renglones r where r.cuenta_id = c.id), 0)::text as saldo_centavos
        from (values ('cliente', 'cc_clientes'), ('proveedor', 'proveedores')) g(rol, rol_cuenta)
          left join personas p on p.rol = g.rol left join public.cuentas c on c.libro_id = ${libroId}::uuid and c.rol = g.rol_cuenta
        group by g.rol, c.id, c.codigo, c.nombre order by g.rol`.execute(tx);
      const [clientes, proveedores] = rows.map(({ rol, total_centavos, total_a_favor_centavos, id, codigo, nombre, saldo_centavos, ...activos }) => ({
        libro_id: libroId, rol, total_centavos, total_a_favor_centavos, activos,
        cuenta_general: id ? { id, codigo, nombre, saldo_centavos, sentido: sentidoDeSaldoTercero(rol, BigInt(saldo_centavos)) } : null,
      }));
      return { clientes, proveedores };
    });
  } catch (error) {
    if (esErrorObjetoFaltanteDb(error)) return null;
    throw error;
  }
}

export async function consultarTercero(usuario: ActorOperacion, libro: string, tercero: string): Promise<FichaTercero> {
  const libroId = validar(identificador, libro, 'libro_id');
  const terceroId = validar(identificador, tercero, 'tercero_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<FilaTercero & CuentaMadreTercero>`${sql.raw(sqlTercero)}
      where t.id = ${terceroId}::uuid and t.libro_id = ${libroId}::uuid`.execute(tx);
    if (!fila) throw new ErrorOperacion('no_encontrado', 'No se encontró el cliente o proveedor.');
    const { rows: movimientos } = await sql<Omit<MovimientoTercero, 'saldo_centavos' | 'sentido'>>`
      select a.id::text as asiento_id, a.numero, a.fecha::text as fecha, r.orden, a.tipo, a.motivo,
        r.debe::text as debe_centavos, r.haber::text as haber_centavos, (r.debe - r.haber)::text as importe_centavos
      from public.renglones r join public.asientos a on a.id = r.asiento_id and a.libro_id = ${libroId}::uuid
      where r.cuenta_id = ${fila.cuenta_id}::uuid order by a.fecha, a.numero, r.orden`.execute(tx);
    let saldo = 0n;
    const movs = movimientos.map((mov) => {
      saldo += BigInt(mov.importe_centavos);
      return { ...mov, saldo_centavos: saldo.toString(), sentido: sentidoDeSaldoTercero(fila.rol, saldo) };
    });
    const saldoFinal = BigInt(fila.saldo_centavos);
    const inicio = inicioDeSaldoTercero(saldoFinal, movimientos.map((mov) => ({ fecha: mov.fecha, tipo: mov.tipo, delta: BigInt(mov.importe_centavos) })));
    return {
      ...fila, sentido: sentidoDeSaldoTercero(fila.rol, saldoFinal),
      desde: inicio?.fecha ?? null, desde_tipo: inicio?.tipo ?? null,
      movimientos: movs,
    };
  });
}
export const fichaTercero = consultarTercero;

export type CuentaParaMovimiento = { id: string; codigo: string; nombre: string };
export type ResumenCajaAdmin = {
  cuenta_id: string;
  saldo_centavos: string;
  saldos_diarios: { fecha: string; saldo_centavos: string }[];
};
export type OpcionesMovimientoTercero = {
  medios_disponibles: (CuentaParaMovimiento & { es_caja_admin: boolean; es_mercado_pago: boolean })[];
  cuentas_egreso: (CuentaParaMovimiento & { cuenta_stock_id: string | null })[];
  caja_admin: ResumenCajaAdmin | null;
};

/** Qué se puede elegir al registrar un movimiento. Decide la base al guardar: acá va la misma regla, para no ofrecer lo que rechaza. */
export async function listarOpcionesMovimientoTercero(usuario: ActorOperacion, libro: string): Promise<OpcionesMovimientoTercero> {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const existe = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!existe) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    // Igual que es_medio_pago_disponible: es la caja administración o cuelga de bancos y plataformas, y no está a acreditar.
    const { rows: medios } = await sql<OpcionesMovimientoTercero['medios_disponibles'][number]>`
      with recursive cadena as (
        select c.id as cuenta_id, c.es_base as cuenta_base, c.id, c.padre_id, c.rol
        from public.cuentas c where c.libro_id = ${libroId}::uuid and c.activa and c.imputable and c.tipo = 'activo'
          and c.moneda = 'ARS' and (c.tipo_cuenta is null or c.tipo_cuenta in ('bancos', 'billetera_mp'))
        union all
        select a.cuenta_id, a.cuenta_base, p.id, p.padre_id, p.rol
        from public.cuentas p join cadena a on p.id = a.padre_id where p.libro_id = ${libroId}::uuid)
      select c.id::text as id, c.codigo, c.nombre, c.rol is not distinct from 'caja_admin' as es_caja_admin,
        c.tipo_cuenta is not distinct from 'billetera_mp' as es_mercado_pago
      from public.cuentas c
      where c.id in (select a.cuenta_id from cadena a
          where a.rol in ('caja_admin', 'bancos_plataformas')
            and (a.id = a.cuenta_id or not a.cuenta_base))
        and not exists (select 1 from public.billeteras_mp b where b.libro_id = ${libroId}::uuid and b.cuenta_acreditar_id = c.id)
      order by c.codigo`.execute(tx);
    const { rows: egresos } = await sql<OpcionesMovimientoTercero['cuentas_egreso'][number]>`
      select c.id::text as id, c.codigo, c.nombre, p.cuenta_stock_id::text as cuenta_stock_id
      from public.cuentas c left join public.pares_stock p on p.cuenta_compras_id = c.id
      where c.libro_id = ${libroId}::uuid and c.activa and c.imputable and c.tipo = 'egreso' and c.moneda = 'ARS'
        and not exists (select 1 from public.cuentas m join public.cuentas rubro on rubro.id = m.padre_id
          where m.libro_id = c.libro_id and m.rol = 'mercaderias' and starts_with(c.codigo, rubro.codigo || '.'))
      order by c.codigo`.execute(tx);
    const { rows: [caja] } = await sql<{ cuenta_id: string | null; saldo_centavos: string; saldos_diarios: ResumenCajaAdmin['saldos_diarios'] }>`
      with cuenta as (
        select id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'caja_admin' limit 1
      ), mov as (
        select a.fecha, sum(r.debe - r.haber) as neto
        from public.renglones r join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = (select id from cuenta)
        group by a.fecha
      ), diarios as (
        select fecha, sum(neto) over (order by fecha) as saldo from mov
      )
      select (select id::text from cuenta) as cuenta_id,
        coalesce((select saldo from diarios order by fecha desc limit 1), 0)::text as saldo_centavos,
        coalesce((select jsonb_agg(jsonb_build_object('fecha', to_char(fecha, 'YYYY-MM-DD'), 'saldo_centavos', saldo::text) order by fecha) from diarios), '[]'::jsonb) as saldos_diarios
    `.execute(tx);
    return {
      medios_disponibles: medios, cuentas_egreso: egresos,
      caja_admin: caja?.cuenta_id ? { cuenta_id: caja.cuenta_id, saldo_centavos: caja.saldo_centavos, saldos_diarios: caja.saldos_diarios } : null,
    };
  });
}

export type OpcionesPagoSocio = {
  tipo_sujeto: string;
  personas: { id: string; nombre: string; es_titular: boolean }[];
  cuentas_gasto: CuentaParaMovimiento[];
  proveedores: { id: string; nombre: string; saldo_centavos: string }[];
  sucursales: { id: string; nombre: string }[];
  turnos: { id: string; nombre: string }[];
  caja_admin: CuentaParaMovimiento | null;
  es_titular_con_mis_finanzas: boolean;
  fecha_arranque_personal: string | null;
  cuentas_personales_ars: CuentaParaMovimiento[];
};

/** Qué se puede elegir en «Un socio puso plata». Lo personal lo resuelve la base, y solo para la persona titular (G5). */
export async function listarOpcionesPagoSocio(usuario: ActorOperacion, libro: string): Promise<OpcionesPagoSocio> {
  const libroId = validar(identificador, libro, 'libro_id');
  const { cuentas_egreso } = await listarOpcionesMovimientoTercero(usuario, libroId);
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<Omit<OpcionesPagoSocio, 'cuentas_gasto' | 'es_titular_con_mis_finanzas' | 'fecha_arranque_personal' | 'cuentas_personales_ars'>
      & { personal: { fecha_arranque: string; cuentas: CuentaParaMovimiento[] } | null }>`
      select s.tipo as tipo_sujeto,
        case when s.tipo = 'persona_juridica' then (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre, 'es_titular', false) order by x.orden), '[]')
            from public.socios x where x.contribuyente_id = s.contribuyente_id)
          else (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'nombre', b.nombre, 'es_titular', b.orden = 0) order by b.orden), '[]')
            from public.beneficiarios_retiros b where b.sujeto_id = s.id) end as personas,
        (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'nombre', t.nombre, 'saldo_centavos',
            (select coalesce(sum(r.debe) - sum(r.haber), 0)::text from public.renglones r where r.cuenta_id = t.cuenta_id)) order by t.nombre), '[]')
          from public.terceros t where t.libro_id = l.id and t.rol = 'proveedor' and t.activa) as proveedores,
        (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.orden), '[]') from public.sucursales x where x.libro_id = l.id and x.activa) as sucursales,
        (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.orden), '[]') from public.turnos x where x.libro_id = l.id and x.activa) as turnos,
        (select jsonb_build_object('id', c.id, 'codigo', c.codigo, 'nombre', c.nombre) from public.cuentas c
          where c.libro_id = l.id and c.rol = 'caja_admin' and c.activa and c.imputable) as caja_admin,
        public.opciones_personales_pago_socio(l.id) as personal
      from public.libros l join public.sujetos s on s.id = l.sujeto_id where l.id = ${libroId}::uuid and l.plan = 'negocio'`.execute(tx);
    if (!fila) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { personal, ...negocio } = fila;
    return {
      ...negocio, cuentas_gasto: cuentas_egreso.map(({ id, codigo, nombre }) => ({ id, codigo, nombre })),
      es_titular_con_mis_finanzas: personal !== null, fecha_arranque_personal: personal?.fecha_arranque ?? null,
      cuentas_personales_ars: personal?.cuentas ?? [],
    };
  });
}

export function registrarPagoSocio(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  return ejecutarComando(usuario, 'registrar_pago_socio', clave, entrada);
}

export type TipoMovimientoTercero = 'cobro' | 'pago' | 'compra_sin_pagar';

/** Con qué operación de esta ficha se cargó el asiento, según la auditoría. Null si no fue con una o si esta persona no puede leerla. */
export async function consultarTipoMovimientoTercero(
  usuario: ActorOperacion, libro: string, tercero: string, asiento: string,
): Promise<TipoMovimientoTercero | null> {
  const libroId = validar(identificador, libro, 'libro_id');
  const terceroId = validar(identificador, tercero, 'tercero_id');
  const asientoId = validar(identificador, asiento, 'asiento_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<{ tipo: TipoMovimientoTercero }>`
      select a.detalle->>'tipo_movimiento' as tipo from public.auditoria a
      join public.libros l on l.sujeto_id = a.sujeto_id
      where l.id = ${libroId}::uuid and a.accion = 'registrar_movimiento_tercero'
        and a.detalle->>'libro_id' = ${libroId}::uuid::text and a.detalle->>'tercero_id' = ${terceroId}::uuid::text
        and a.detalle->>'asiento_id' = ${asientoId}::uuid::text limit 1`.execute(tx);
    return fila?.tipo ?? null;
  });
}

export function consultarCotizaciones(usuario: ActorOperacion, id: string, fecha: string | null, tipo: string | null) {
  const pedido = validar(pedidoCotizacion, { sujeto_id: id, fecha: fecha ?? hoyEnArgentina(), tipo: tipo ?? undefined });
  return comoUsuario(usuario, async (tx) => {
    const sujeto = await tx.selectFrom('sujetos').select('id').where('id', '=', pedido.sujeto_id).executeTakeFirst();
    if (!sujeto) throw new ErrorOperacion('no_encontrado', 'No se encontró el sujeto.');

    const cotizaciones = await tx.selectFrom('cotizaciones').select([
      sql<string>`id::text`.as('id'), 'moneda_origen', 'moneda_destino', 'tipo',
      sql<string>`fecha::text`.as('fecha'), 'fuente', 'origen', sql<string>`valor_millonesimas::text`.as('valor_millonesimas'),
      'registrada_en',
    ]).where('sujeto_id', '=', pedido.sujeto_id).where('tipo', '=', pedido.tipo)
      .where(sql<boolean>`fecha = ${pedido.fecha}::date`).orderBy('cotizaciones.id', 'desc').execute();
    return { ...pedido, cotizaciones, ...(cotizaciones.length ? { estado: 'disponible' } : avisoCotizacion) };
  });
}

export type CotizacionApertura = {
  id: string;
  fecha: string;
  tipo: string;
  fuente: string;
  origen: 'automatica' | 'manual';
  valor_millonesimas: string;
};

function sumarDiasAFecha(fecha: string, dias: number): string {
  const [anio, mes, dia] = fecha.split('-').map((parte) => parseInt(parte, 10));
  const resultado = new Date(Date.UTC(anio, mes - 1, dia));
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado.toISOString().slice(0, 10);
}

// Cotización BNA vendedor vigente para la apertura: la última registrada entre
// fecha_arranque - 7 y fecha_arranque - 1, misma ventana y orden que abrir_libro.
export function consultarCotizacionApertura(usuario: ActorOperacion, sujeto: string, fechaArranque: string) {
  const sujetoId = validar(identificador, sujeto, 'sujeto_id');
  const fecha = validar(z.iso.date(), fechaArranque, 'fecha_arranque');
  const desde = sumarDiasAFecha(fecha, -7);
  const hasta = sumarDiasAFecha(fecha, -1);
  return comoUsuario(usuario, async (tx) => {
    const registro = await tx.selectFrom('sujetos').select('id').where('id', '=', sujetoId).executeTakeFirst();
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró el sujeto.');
    const filas = await tx.selectFrom('cotizaciones').select([
      sql<string>`id::text`.as('id'), sql<string>`fecha::text`.as('fecha'), 'tipo', 'fuente', 'origen',
      sql<string>`valor_millonesimas::text`.as('valor_millonesimas'),
    ]).where('sujeto_id', '=', sujetoId)
      .where('moneda_origen', '=', 'USD').where('moneda_destino', '=', 'ARS').where('tipo', '=', 'BNA vendedor')
      .where(sql<boolean>`fecha >= ${desde}::date`).where(sql<boolean>`fecha <= ${hasta}::date`)
      .orderBy('fecha', 'desc').orderBy('id', 'desc').limit(1).execute();
    const cotizacion = (filas[0] as CotizacionApertura | undefined) ?? null;
    return { cotizacion, desde, hasta };
  });
}

export async function registrarCotizacion(
  usuario: ActorOperacion,
  clave: unknown,
  entrada: unknown,
  fuente?: FuenteCotizaciones,
) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(solicitudCotizacion, entrada);
  const { sujeto_id, fecha, tipo } = pedido;

  if (pedido.origen === 'manual') {
    let valor: bigint;
    try {
      valor = tasaDesdeDecimal(pedido.valor);
    } catch (error) {
      if (error instanceof RangeError) throw new ErrorOperacion('entrada', error.message);
      throw error;
    }
    const { id } = await ejecutarComando(usuario, 'guardar_cotizacion_manual', idempotencia, {
      sujeto_id, fecha, tipo, valor_millonesimas: valor.toString(),
    });
    return { estado: 'registrada', id };
  }

  const anterior = await comoUsuario(usuario, async (tx) => {
    const resultado = await sql<{ id: string | null }>`
      select public.cotizacion_automatica_del_pedido(${idempotencia}::uuid, ${sujeto_id}::uuid, ${fecha}::date, ${tipo}) as id
    `.execute(tx);
    return resultado.rows[0].id;
  }).catch((error: unknown) => traducirErrorDb(error, 'cotizacion_automatica'));
  if (anterior) return { estado: 'registrada', id: anterior };

  const dato = await consultarFuente(fuente, { fecha, tipo });
  if (!dato) return { ...avisoCotizacion, sujeto_id, fecha, tipo };

  const id = await guardarCotizacionAutomatica(usuario, idempotencia, { sujeto_id, fecha, tipo }, dato)
    .catch((error: unknown) => traducirErrorDb(error, 'cotizacion_automatica'));
  return { estado: 'registrada', id };
}

// Los importes llegan con coma decimal y viajan a la base como centavos enteros en texto.
export function registrarAsiento(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(cabeceraAsiento.extend({ renglones: z.array(renglonEscrito).min(2).max(1000) }), entrada);
  const renglones = pedido.renglones.map((renglon, indice) => {
    const lado = 'debe' in renglon ? 'debe' : 'haber';
    const texto = 'debe' in renglon ? renglon.debe : renglon.haber;
    try {
      return { ...renglon, [lado]: centavosDesdeDecimal(texto).toString() };
    } catch (error) {
      if (error instanceof RangeError) throw new ErrorOperacion('entrada', `Renglón ${indice + 1}: ${error.message}`);
      throw error;
    }
  });
  return ejecutarComando(usuario, 'registrar_asiento', idempotencia, { ...pedido, renglones });
}

export type OrigenPropuestaAsiento = {
  propuesta_id: string;
  importacion_id: string;
  nombre_archivo: string;
  formato: string;
  linea: number;
  concepto: string;
  hoja: string | null;
};

export type RenglonAsientoLeido = {
  id: string;
  orden: number;
  cuenta_id: string;
  codigo: string;
  cuenta: string;
  tipo_cuenta: string;
  rol: string | null;
  renglon_resultado: string | null;
  falta_asignar_sucursal: boolean;
  venta_sin_turno: boolean;
  debe_centavos: string;
  haber_centavos: string;
  moneda: string;
  importe_original_centavos: string | null;
  cotizacion_id: string | null;
  cotizacion_millonesimas: string | null;
  sucursal_id: string | null;
  sucursal: string | null;
  turno_id: string | null;
  turno: string | null;
  comun_confirmado: boolean;
  motivo_comun: string | null;
};

export type AsientoLeido = {
  id: string; libro_id: string; numero: number; fecha: string; tipo: string; motivo: string;
  apertura_complementada_id: string | null;
  es_apertura_libro: boolean;
  revierte_a: string | null; revierte_a_numero: number | null;
  revertido_por: string | null; revertido_por_numero: number | null;
  registrado_por: string; registrado_por_nombre: string;
  actor_tipo: string; canal: string;
  aprobado_por: string | null; aprobado_por_nombre: string | null;
  confirmado_por: string;
  registrado_en: Date;
  origen_propuestas: OrigenPropuestaAsiento[];
  renglones: RenglonAsientoLeido[];
};

export type DetalleAsientoLeido = AsientoLeido & {
  registrado_por_correo: string | null;
  aprobado_por_correo: string | null;
  confirmado_por_correo: string | null;
};

const filtrosAsientos = z.strictObject({
  desde: z.iso.date().optional(),
  hasta: z.iso.date().optional(),
  cuenta_id: identificador.optional(),
  origen: z.enum(['apertura', 'manual', 'reversa', 'automatico', 'reclasificacion', 'complemento_apertura', 'ajuste_stock']).optional(),
  texto: z.string().trim().max(200).optional(),
  sucursal_id: z.union([identificador, z.literal('sin_asignar')]).optional(),
  turno_id: z.union([identificador, z.literal('sin_turno')]).optional(),
  comun_confirmado: z.boolean().optional(),
}).superRefine((datos, ctx) => {
  if (datos.desde && datos.hasta && datos.desde > datos.hasta) {
    ctx.addIssue({ code: 'custom', path: ['desde'], message: 'tiene que ser anterior o igual a hasta' });
  }
});

// #216: paginación de las pantallas. La página pedida llega de la URL: lo que no es un entero positivo es la 1.
export const TAMANO_PAGINA = 50;

export type Pagina = { total: number; pagina: number; total_paginas: number };

function paginaPedida(valor: unknown) {
  const texto = typeof valor === 'string' || typeof valor === 'number' ? String(valor) : '';
  const numero = /^0*([1-9]\d*)$/.exec(texto)?.[1] ?? '1';
  // Más de nueve cifras ya se pasa de cualquier última página: así entra siempre en un entero de la base.
  return numero.length > 9 ? '999999999' : numero;
}

// La base ubica la página: el total, el tope y las filas salen de la misma lectura.
function ubicarPagina(contar: ReturnType<typeof sql>, pedida: string) {
  return sql`ubicacion as materialized (
    select c.total, t.total_paginas, least(${pedida}::numeric, t.total_paginas)::int as pagina
    from (${contar}) c cross join lateral (
      select greatest(1, ceil(c.total / ${TAMANO_PAGINA}::numeric))::int as total_paginas
    ) t
  )`;
}

const recorte = sql`limit ${TAMANO_PAGINA}::int offset (select (u.pagina - 1) * ${TAMANO_PAGINA}::int from ubicacion u)`;
const datosPagina = sql`(select to_jsonb(u) from ubicacion u) as ubicacion`;

// La página no es un filtro del contrato: adentro la pone listarAsientosPagina; el tipo que se exporta no la acepta.
type FiltrosPublicos = z.infer<typeof filtrosAsientos>;
type FiltrosAsientos = FiltrosPublicos & { pagina?: string };
export type { FiltrosPublicos as FiltrosAsientos };

function escaparLike(texto: string) {
  return texto.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function leerAsientos(
  tx: Parameters<Parameters<typeof comoUsuario>[1]>[0],
  filtro: { libro: string; filtros?: FiltrosAsientos } | { asiento: string },
) {
  const esDetalle = 'asiento' in filtro;
  const f = 'libro' in filtro ? (filtro.filtros ?? {}) : {};
  const textoBuscado = f.texto && f.texto.length > 0 ? `%${escaparLike(f.texto)}%` : null;
  const regNombre = esDetalle
    ? sql`case when reg.es_miembro is null then 'Exmiembro' else coalesce(reg.nombre, reg.correo, 'Usuario') end`
    : sql`case when reg.es_miembro is null then 'Exmiembro' else coalesce(reg.nombre, 'Usuario') end`;
  const aprNombre = esDetalle
    ? sql`case when apr.es_miembro is null then 'Exmiembro' else coalesce(apr.nombre, apr.correo, 'Usuario') end`
    : sql`case when apr.es_miembro is null then 'Exmiembro' else coalesce(apr.nombre, 'Usuario') end`;
  const condicion = 'libro' in filtro
    ? sql`a.libro_id = ${filtro.libro}::uuid
        and (${f.desde ?? null}::date is null or a.fecha >= ${f.desde ?? null}::date)
        and (${f.hasta ?? null}::date is null or a.fecha <= ${f.hasta ?? null}::date)
        and (${f.origen ?? null}::text is null or a.tipo = ${f.origen ?? null}::text)
        and (${f.cuenta_id ?? null}::uuid is null or exists (
          select 1 from public.renglones rf where rf.asiento_id = a.id and rf.cuenta_id = ${f.cuenta_id ?? null}::uuid
        ))
        and ((${f.sucursal_id ?? null}::text is null and ${f.turno_id ?? null}::text is null
            and ${f.comun_confirmado ?? null}::boolean is distinct from true)
          or exists (
            select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id
              left join public.renglones_dimensiones d on d.renglon_id = r.id
            where r.asiento_id = a.id
              and (${f.sucursal_id ?? null}::text is null
                or (${f.sucursal_id ?? null}::text = 'sin_asignar' and ${expresionFaltaAsignarSucursal})
                or d.sucursal_id = nullif(${f.sucursal_id ?? null}::text, 'sin_asignar')::uuid)
              and (${f.turno_id ?? null}::text is null
                or (${f.turno_id ?? null}::text = 'sin_turno' and ${expresionVentaSinTurno})
                or d.turno_id = nullif(${f.turno_id ?? null}::text, 'sin_turno')::uuid)
              and (${f.comun_confirmado ?? null}::boolean is distinct from true or coalesce(d.comun_confirmado, false))
          ))
        and (${f.comun_confirmado ?? null}::boolean is distinct from false
          or not exists (
            select 1 from public.renglones rdc join public.renglones_dimensiones ddc on ddc.renglon_id = rdc.id
            where rdc.asiento_id = a.id and ddc.comun_confirmado = true
          ))
        and (${textoBuscado}::text is null
          or a.motivo ilike ${textoBuscado} escape '\\'
          or exists (
            select 1 from public.renglones rt join public.cuentas ct2 on ct2.id = rt.cuenta_id
            where rt.asiento_id = a.id
              and (ct2.codigo ilike ${textoBuscado} escape '\\' or ct2.nombre ilike ${textoBuscado} escape '\\')
          )
          or exists (
            select 1 from public.propuestas pt join public.importaciones it on it.id = pt.importacion_id
            where pt.asiento_id = a.id
              and (pt.concepto ilike ${textoBuscado} escape '\\' or it.nombre_archivo ilike ${textoBuscado} escape '\\')
          )
        )`
    : sql`a.id = ${filtro.asiento}::uuid`;
  // Con página, renglones, propuestas e identidades se arman solo para los asientos que se ven.
  const base = f.pagina === undefined
    ? sql`base as materialized (
      select a.* from public.asientos a where ${condicion}
    )`
    : sql`filtrados as materialized (
      select a.id, a.numero from public.asientos a where ${condicion}
    ),
    ${ubicarPagina(sql`select count(*)::int as total from filtrados`, f.pagina)},
    base as materialized (
      select a.* from public.asientos a where a.id in (
        select f.id from filtrados f order by f.numero ${recorte}
      )
    )`;
  return sql<DetalleAsientoLeido & { ubicacion?: Pagina }>`
    with ${base},
    identidades as materialized (
      select x.libro_id, x.usuario_id, i.es_miembro, i.nombre, i.correo
      from (
        select distinct b.libro_id, b.registrado_por as usuario_id from base b
        union
        select distinct b.libro_id, b.aprobado_por from base b where b.aprobado_por is not null
      ) x
      join public.libros l on l.id = x.libro_id
      left join lateral (
        select true as es_miembro, i.nombre, i.correo
        from public.identidad_miembro_sujeto(l.sujeto_id, x.usuario_id) i
      ) i on true
    ),
    props as materialized (
      select p.asiento_id, jsonb_agg(jsonb_build_object(
          'propuesta_id', p.id, 'importacion_id', p.importacion_id, 'nombre_archivo', imp.nombre_archivo,
          'formato', imp.formato, 'linea', p.linea, 'concepto', p.concepto, 'hoja', p.fudo_detalle->>'hoja'
        ) order by imp.nombre_archivo, p.linea) as origen_propuestas
      from public.propuestas p join public.importaciones imp on imp.id = p.importacion_id
      where p.asiento_id in (select id from base)
      group by p.asiento_id
    ),
    rens as materialized (
      select r.asiento_id, jsonb_agg(jsonb_build_object(
          'id', r.id, 'orden', r.orden, 'cuenta_id', r.cuenta_id, 'codigo', c.codigo, 'cuenta', c.nombre, 'tipo_cuenta', c.tipo, 'rol', c.rol,
          'renglon_resultado', c.renglon_resultado, 'falta_asignar_sucursal', ${expresionFaltaAsignarSucursal},
          'venta_sin_turno', ${expresionVentaSinTurno}, 'debe_centavos', r.debe::text, 'haber_centavos', r.haber::text, 'moneda', r.moneda,
          'importe_original_centavos', r.importe_original::text, 'cotizacion_id', r.cotizacion_id::text,
          'cotizacion_millonesimas', r.cotizacion_millonesimas::text,
          'sucursal_id', d.sucursal_id, 'sucursal', s.nombre, 'turno_id', d.turno_id, 'turno', t.nombre,
          'comun_confirmado', coalesce(d.comun_confirmado, false), 'motivo_comun', d.motivo_comun
        ) order by r.orden) as renglones
      from public.renglones r join public.cuentas c on c.id = r.cuenta_id
        join public.asientos a on a.id = r.asiento_id
        left join public.renglones_dimensiones d on d.renglon_id = r.id
        left join public.sucursales s on s.id = d.sucursal_id
        left join public.turnos t on t.id = d.turno_id
      where r.asiento_id in (select id from base)
      group by r.asiento_id
    )
    select a.id, a.libro_id, a.numero, a.fecha::text as fecha, a.tipo, a.motivo, a.revierte_a, a.apertura_complementada_id,
      exists (select 1 from public.aperturas ap where ap.asiento_id = a.id) as es_apertura_libro,
      (select o.numero from public.asientos o where o.id = a.revierte_a) as revierte_a_numero,
      (select b.id from public.asientos b where b.revierte_a = a.id) as revertido_por,
      (select b.numero from public.asientos b where b.revierte_a = a.id) as revertido_por_numero,
      a.registrado_por,
      ${regNombre} as registrado_por_nombre,
      reg.correo as registrado_por_correo,
      a.actor_tipo, a.canal, a.aprobado_por,
      case when a.aprobado_por is null then null else ${aprNombre} end as aprobado_por_nombre,
      case when a.aprobado_por is null then null else apr.correo end as aprobado_por_correo,
      case when a.actor_tipo = 'ia' then
        'IA (aprobado por ' || case when a.aprobado_por is null then 'Usuario' else ${aprNombre} end || ')'
      else
        ${regNombre}
      end as confirmado_por,
      case when a.actor_tipo = 'ia' then apr.correo else reg.correo end as confirmado_por_correo,
      a.registrado_en,
      coalesce(op.origen_propuestas, '[]'::jsonb) as origen_propuestas,
      re.renglones as renglones
      ${f.pagina === undefined ? sql`` : sql`, ${datosPagina}`}
    from base a
      left join identidades reg on reg.libro_id = a.libro_id and reg.usuario_id = a.registrado_por
      left join identidades apr on apr.libro_id = a.libro_id and apr.usuario_id = a.aprobado_por
      left join props op on op.asiento_id = a.id
      left join rens re on re.asiento_id = a.id
    order by a.numero
  `.execute(tx);
}

function sinCorreos(fila: DetalleAsientoLeido & { ubicacion?: Pagina }) {
  const asiento: Record<string, unknown> = { ...fila };
  delete asiento.registrado_por_correo;
  delete asiento.aprobado_por_correo;
  delete asiento.confirmado_por_correo;
  delete asiento.ubicacion;
  return asiento as AsientoLeido;
}

export function listarAsientos(usuario: ActorOperacion, id: string, filtros?: unknown): Promise<AsientoLeido[]> {
  const libroId = validar(identificador, id, 'libro_id');
  const limpios = filtros === undefined ? {} : validar(filtrosAsientos, filtros);
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return (await leerAsientos(tx, { libro: libroId, filtros: limpios })).rows.map(sinCorreos);
  });
}

export type PaginaAsientos = Pagina & { asientos: AsientoLeido[]; ultimo_mes: string | null };

/** Una página de /movimientos. El total es el de los filtros; ultimo_mes, el del último asiento del libro. */
export function listarAsientosPagina(
  usuario: ActorOperacion, id: string, filtros: unknown, pagina: unknown,
): Promise<PaginaAsientos> {
  const libroId = validar(identificador, id, 'libro_id');
  const limpios = validar(filtrosAsientos, filtros);
  const pedida = paginaPedida(pagina);
  return comoUsuario(usuario, async (tx) => {
    const { rows: [libro] } = await sql<{ ultimo_mes: string | null }>`
      select (select to_char(a.fecha, 'YYYY-MM') from public.asientos a
        where a.libro_id = l.id order by a.numero desc limit 1) as ultimo_mes
      from public.libros l where l.id = ${libroId}::uuid
    `.execute(tx);
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows } = await leerAsientos(tx, { libro: libroId, filtros: { ...limpios, pagina: pedida } });
    const ubicacion = rows[0]?.ubicacion ?? { total: 0, pagina: 1, total_paginas: 1 };
    return { asientos: rows.map(sinCorreos), ultimo_mes: libro.ultimo_mes, ...ubicacion };
  });
}

export function consultarAsiento(usuario: ActorOperacion, id: string): Promise<DetalleAsientoLeido> {
  const asientoId = validar(identificador, id, 'asiento_id');
  return comoUsuario(usuario, async (tx) => {
    const [asiento] = (await leerAsientos(tx, { asiento: asientoId })).rows;
    if (!asiento) throw new ErrorOperacion('no_encontrado', 'No se encontró el asiento.');
    return asiento;
  });
}

export type MovimientoMayor = {
  asiento_id: string;
  numero: number;
  fecha: string;
  tipo: string;
  motivo: string;
  debe_centavos: string;
  haber_centavos: string;
  debe_pesos_centavos: string;
  haber_pesos_centavos: string;
  moneda: string;
  importe_original_centavos: string | null;
  cotizacion_millonesimas: string | null;
  persona_nombre: string | null;
};

export type DiaMayor = {
  fecha: string;
  debe_centavos: string;
  haber_centavos: string;
  saldo_centavos: string;
  debe_pesos_centavos: string;
  haber_pesos_centavos: string;
  saldo_pesos_centavos: string;
  movimientos: MovimientoMayor[];
};

export type MayorCuenta = {
  libro_id: string;
  mes: string;
  cuenta: {
    id: string;
    codigo: string;
    nombre: string;
    nombre_original: string | null;
    es_base: boolean;
    tipo: string;
    naturaleza: string;
    moneda: string;
    activa: boolean;
    imputable: boolean;
    tipo_cuenta: string | null;
  };
  saldo_inicial_centavos: string;
  debe_mes_centavos: string;
  haber_mes_centavos: string;
  saldo_final_centavos: string;
  saldo_inicial_pesos_centavos: string;
  debe_mes_pesos_centavos: string;
  haber_mes_pesos_centavos: string;
  saldo_final_pesos_centavos: string;
  dias: DiaMayor[];
};

export function consultarMayor(usuario: ActorOperacion, libro: string, cuenta: string, mes?: string | null): Promise<MayorCuenta> {
  const [libroId, cuentaId] = [validar(identificador, libro, 'libro_id'), validar(identificador, cuenta, 'cuenta_id')];
  const periodo = mes === undefined || mes === null || mes === '' ? hoyEnArgentina().slice(0, 7) : validar(mesContable, mes, 'mes');
  const inicioMes = `${periodo}-01`;
  return comoUsuario(usuario, async (tx) => {
    const registro = await tx.selectFrom('cuentas').select([
      'id', 'codigo', 'nombre', 'nombre_original', 'es_base', 'subcuentas',
      'tipo', 'naturaleza', 'moneda', 'activa', 'imputable', 'tipo_cuenta',
    ]).where('libro_id', '=', libroId).where('id', '=', cuentaId).executeTakeFirst();
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró la cuenta.');
    const agrupadoraCobros = !registro.imputable && registro.subcuentas === 'opcional';
    if (!registro.imputable && !agrupadoraCobros) {
      throw new ErrorOperacion('entrada', 'Elegí una cuenta imputable para consultar su mayor.');
    }

    const { rows: [inicial] } = await sql<{ saldo_inicial_centavos: string; saldo_inicial_pesos_centavos: string }>`
      with recursive cuentas_del_saldo(id) as (
        select ${cuentaId}::uuid
        union all
        select c.id from public.cuentas c join cuentas_del_saldo p on p.id = c.padre_id
        where ${agrupadoraCobros}::boolean and c.libro_id = ${libroId}::uuid
      )
      select coalesce(sum(
        (case when r.debe > 0 then
          case when ${agrupadoraCobros}::boolean then r.debe else coalesce(r.importe_original, r.debe) end
        else 0 end)
        -
        (case when r.haber > 0 then
          case when ${agrupadoraCobros}::boolean then r.haber else coalesce(r.importe_original, r.haber) end
        else 0 end)
      ), 0)::text as saldo_inicial_centavos,
        coalesce(sum(r.debe - r.haber), 0)::text as saldo_inicial_pesos_centavos
      from cuentas_del_saldo c
        join public.renglones r on r.cuenta_id = c.id
        join public.asientos a on a.id = r.asiento_id
      where a.libro_id = ${libroId}::uuid and a.fecha < ${inicioMes}::date
    `.execute(tx);

    const { rows: renglones } = await sql<MovimientoMayor>`
      with recursive cuentas_del_saldo(id) as (
        select ${cuentaId}::uuid
        union all
        select c.id from public.cuentas c join cuentas_del_saldo p on p.id = c.padre_id
        where ${agrupadoraCobros}::boolean and c.libro_id = ${libroId}::uuid
      )
      select a.id as asiento_id, a.numero, a.fecha::text as fecha, a.tipo, a.motivo,
        (case when r.debe > 0 then
          case when ${agrupadoraCobros}::boolean then r.debe else coalesce(r.importe_original, r.debe) end
        else 0 end)::text as debe_centavos,
        (case when r.haber > 0 then
          case when ${agrupadoraCobros}::boolean then r.haber else coalesce(r.importe_original, r.haber) end
        else 0 end)::text as haber_centavos,
        (case when r.debe > 0 then r.debe else 0 end)::text as debe_pesos_centavos,
        (case when r.haber > 0 then r.haber else 0 end)::text as haber_pesos_centavos,
        r.moneda,
        r.importe_original::text as importe_original_centavos,
        r.cotizacion_millonesimas::text as cotizacion_millonesimas,
        coalesce(sp.nombre, bp.nombre) as persona_nombre
      from cuentas_del_saldo c
        join public.renglones r on r.cuenta_id = c.id
        join public.asientos a on a.id = r.asiento_id
        left join public.renglones_personas rp on rp.renglon_id = r.id
        left join public.socios sp on sp.id = rp.socio_id
        left join public.beneficiarios_retiros bp on bp.id = rp.beneficiario_retiro_id
      where a.libro_id = ${libroId}::uuid
        and a.fecha >= ${inicioMes}::date
        and a.fecha < (${inicioMes}::date + interval '1 month')::date
      order by a.fecha, a.numero, r.orden
    `.execute(tx);

    const saldoInicial = BigInt(inicial.saldo_inicial_centavos);
    const saldoInicialPesos = BigInt(inicial.saldo_inicial_pesos_centavos);
    let saldoAcumulado = saldoInicial;
    let saldoAcumuladoPesos = saldoInicialPesos;
    let debeMes = 0n;
    let haberMes = 0n;
    let debeMesPesos = 0n;
    let haberMesPesos = 0n;
    const porDia = new Map<string, { debe: bigint; haber: bigint; debePesos: bigint; haberPesos: bigint; movimientos: MovimientoMayor[] }>();
    for (const mov of renglones) {
      const debe = BigInt(mov.debe_centavos);
      const haber = BigInt(mov.haber_centavos);
      const debePesos = BigInt(mov.debe_pesos_centavos);
      const haberPesos = BigInt(mov.haber_pesos_centavos);
      debeMes += debe;
      haberMes += haber;
      debeMesPesos += debePesos;
      haberMesPesos += haberPesos;
      const existente = porDia.get(mov.fecha);
      if (existente) {
        existente.debe += debe;
        existente.haber += haber;
        existente.debePesos += debePesos;
        existente.haberPesos += haberPesos;
        existente.movimientos.push(mov);
      } else {
        porDia.set(mov.fecha, { debe, haber, debePesos, haberPesos, movimientos: [mov] });
      }
    }

    const dias: DiaMayor[] = [];
    for (const [fecha, grupo] of porDia) {
      saldoAcumulado += grupo.debe - grupo.haber;
      saldoAcumuladoPesos += grupo.debePesos - grupo.haberPesos;
      dias.push({
        fecha,
        debe_centavos: grupo.debe.toString(),
        haber_centavos: grupo.haber.toString(),
        saldo_centavos: saldoAcumulado.toString(),
        debe_pesos_centavos: grupo.debePesos.toString(),
        haber_pesos_centavos: grupo.haberPesos.toString(),
        saldo_pesos_centavos: saldoAcumuladoPesos.toString(),
        movimientos: grupo.movimientos,
      });
    }

    return {
      libro_id: libroId,
      mes: periodo,
      cuenta: {
        id: registro.id,
        codigo: registro.codigo,
        nombre: registro.nombre,
        nombre_original: registro.nombre_original,
        es_base: registro.es_base,
        tipo: registro.tipo,
        naturaleza: registro.naturaleza,
        moneda: agrupadoraCobros ? 'ARS' : (registro.moneda ?? 'ARS'),
        activa: registro.activa,
        imputable: registro.imputable,
        tipo_cuenta: registro.tipo_cuenta,
      },
      saldo_inicial_centavos: saldoInicial.toString(),
      debe_mes_centavos: debeMes.toString(),
      haber_mes_centavos: haberMes.toString(),
      saldo_final_centavos: saldoAcumulado.toString(),
      saldo_inicial_pesos_centavos: saldoInicialPesos.toString(),
      debe_mes_pesos_centavos: debeMesPesos.toString(),
      haber_mes_pesos_centavos: haberMesPesos.toString(),
      saldo_final_pesos_centavos: saldoAcumuladoPesos.toString(),
      dias,
    };
  });
}

export type LineaResultado = {
  cuenta_id: string;
  codigo: string;
  nombre: string;
  importe_centavos: string;
};

export type ResultadoMes = {
  libro_id: string;
  mes: string;
  moneda: string;
  ingresos: LineaResultado[];
  total_ingresos_centavos: string;
  egresos: LineaResultado[];
  total_egresos_centavos: string;
  resultado_centavos: string;
  propinas: {
    cobradas_centavos: string;
    repartidas_centavos: string;
    saldo_mes_centavos: string;
  };
  propuestas_pendientes_mes: number;
};

export function consultarResultadoMes(usuario: ActorOperacion, libro: string, mes?: string | null): Promise<ResultadoMes> {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = mes === undefined || mes === null || mes === '' ? hoyEnArgentina().slice(0, 7) : validar(mesContable, mes, 'mes');
  const inicioMes = `${periodo}-01`;
  return comoUsuario(usuario, async (tx) => {
    const registro = await tx.selectFrom('libros').select(['id', 'moneda_base']).where('id', '=', libroId).executeTakeFirst();
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');

    const { rows: cuentasResultado } = await sql<{
      cuenta_id: string; codigo: string; nombre: string; tipo: string; importe_centavos: string;
    }>`
      select c.id as cuenta_id, c.codigo, c.nombre, c.tipo,
        (case when c.tipo = 'ingreso' then sum(r.haber - r.debe) else sum(r.debe - r.haber) end)::text as importe_centavos
      from public.renglones r
        join public.asientos a on a.id = r.asiento_id
        join public.cuentas c on c.id = r.cuenta_id
      where a.libro_id = ${libroId}::uuid
        and c.tipo in ('ingreso', 'egreso')
        and a.fecha >= ${inicioMes}::date
        and a.fecha < (${inicioMes}::date + interval '1 month')::date
      group by c.id, c.codigo, c.nombre, c.tipo
      order by c.codigo
    `.execute(tx);

    const { rows: [propinas] } = await sql<{
      cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string;
    }>`
      select coalesce(sum(r.haber), 0)::text as cobradas_centavos,
        coalesce(sum(r.debe), 0)::text as repartidas_centavos,
        coalesce(sum(r.haber - r.debe), 0)::text as saldo_mes_centavos
      from public.renglones r
        join public.asientos a on a.id = r.asiento_id
        join public.cuentas c on c.id = r.cuenta_id
      where a.libro_id = ${libroId}::uuid
        and c.rol = 'propinas'
        and a.fecha >= ${inicioMes}::date
        and a.fecha < (${inicioMes}::date + interval '1 month')::date
    `.execute(tx);

    const { rows: [pendientes] } = await sql<{ cantidad: number }>`
      select count(*)::int as cantidad
      from public.propuestas p
      where p.libro_id = ${libroId}::uuid
        and p.estado = 'pendiente'
        and not p.descartada
        and p.fecha >= ${inicioMes}::date
        and p.fecha < (${inicioMes}::date + interval '1 month')::date
    `.execute(tx);

    const ingresos: LineaResultado[] = [];
    const egresos: LineaResultado[] = [];
    let totalIngresos = 0n;
    let totalEgresos = 0n;
    for (const fila of cuentasResultado) {
      const valor = BigInt(fila.importe_centavos);
      if (valor === 0n) continue;
      const linea: LineaResultado = {
        cuenta_id: fila.cuenta_id,
        codigo: fila.codigo,
        nombre: fila.nombre,
        importe_centavos: fila.importe_centavos,
      };
      if (fila.tipo === 'ingreso') {
        ingresos.push(linea);
        totalIngresos += valor;
      } else {
        egresos.push(linea);
        totalEgresos += valor;
      }
    }

    return {
      libro_id: libroId,
      mes: periodo,
      moneda: registro.moneda_base,
      ingresos,
      total_ingresos_centavos: totalIngresos.toString(),
      egresos,
      total_egresos_centavos: totalEgresos.toString(),
      resultado_centavos: (totalIngresos - totalEgresos).toString(),
      propinas,
      propuestas_pendientes_mes: pendientes.cantidad,
    };
  });
}

function enlaceAprobacion(id: string | number) {
  return `/api/v1/cierres/${id}`;
}

export async function prepararCierre(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const pedido = validar(z.strictObject({ libro_id: identificador, mes: mesContable, resultado_control: resultadoControl }), entrada);
  const { id } = await ejecutarComando(usuario, 'preparar_cierre', clave, { ...pedido, mes: `${pedido.mes}-01` });
  return { id, enlace_aprobacion: enlaceAprobacion(id) };
}

export type RespuestaDescarteCierre = {
  descartado: boolean; libro_id: string; mes: string; pedido_id: string;
  otros_preparados: { mes: string; pedido_id: string }[]; mensaje?: string;
};

/** Solo la persona dueña, sin segundo factor: borra el pedido preparado y audita la preparación anterior. */
export async function descartarCierrePreparado(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const pedido = validar(z.strictObject({ libro_id: identificador, mes: mesContable, pedido_id: identificador }), entrada);
  return ejecutarComando(usuario, 'descartar_cierre_preparado', clave, {
    ...pedido, mes: `${pedido.mes}-01`,
  }) as unknown as RespuestaDescarteCierre;
}

function leerPeriodos(tx: Parameters<Parameters<typeof comoUsuario>[1]>[0]) {
  return tx.selectFrom('periodos').select([
    'id', 'libro_id', sql<string>`to_char(mes, 'YYYY-MM')`.as('mes'), 'estado',
    'resultado_control', 'preparado_por', 'preparado_en', 'preparado_actor_tipo', 'preparado_canal',
    'aprobado_por', 'nombre_aprobador', 'aprobado_en', 'motivo_diferencia',
  ]);
}

export function consultarPeriodo(usuario: ActorOperacion, id: string, mes: string) {
  const libroId = validar(identificador, id, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return await leerPeriodos(tx).where('libro_id', '=', libroId)
      .where(sql<boolean>`mes = ${`${periodo}-01`}::date`).executeTakeFirst()
      ?? { libro_id: libroId, mes: periodo, estado: 'abierto' };
  });
}

export function listarMesesCerrados(usuario: ActorOperacion, id: string): Promise<string[]> {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return (await leerPeriodos(tx).where('libro_id', '=', libroId)
      .where('aprobado_por', 'is not', null).orderBy('mes').execute()).map((p) => p.mes);
  });
}

export function listarMesesFudo(usuario: ActorOperacion, id: string): Promise<string[]> {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows } = await sql<{ meses: string[] }>`
      select coalesce(array_agg(distinct to_char(p.fecha, 'YYYY-MM') order by to_char(p.fecha, 'YYYY-MM')), '{}'::text[]) as meses
      from public.propuestas p
      where p.libro_id = ${libroId}::uuid
        and p.fudo_tipo in ('venta', 'anulacion', 'gasto', 'movimiento_caja', 'consumo_interno')
    `.execute(tx);
    return rows[0]?.meses ?? [];
  });
}

type EstadoControlCierre = 'ok' | 'advertencia' | 'esperando';
type DiferenciaCierre = {
  libro_centavos: string;
  fudo_centavos: string;
  diferencia_centavos: string;
};

export type ControlesCierreFudo = {
  caja: DiferenciaCierre & {
    estado: EstadoControlCierre;
    cuenta_id: string | null;
    primer_dia: (DiferenciaCierre & {
      fecha: string;
      con_arqueo: boolean;
      renglones_fudo: { archivo: string; linea: number; concepto: string; importe_centavos: string; asiento_id: string | null }[];
      renglones_libro: { asiento_id: string; numero: number; motivo: string; importe_centavos: string }[];
    }) | null;
  };
  // Saldo al terminar cada día: sin arqueo y sin aceptar con motivo.
  caja_admin: {
    estado: EstadoControlCierre;
    cuenta_id: string | null;
    saldo_inicial_centavos: string;
    saldo_final_centavos: string;
    sin_movimientos: boolean;
    dia_mas_bajo: { fecha: string; saldo_centavos: string } | null;
    primer_dia_negativo: { fecha: string; saldo_centavos: string } | null;
    movimientos: {
      asiento_id: string; numero: number; fecha: string; motivo: string; importe_centavos: string; saldo_despues_centavos: string;
    }[];
  };
  ventas: DiferenciaCierre & { estado: EstadoControlCierre; medios_pendientes: string[] };
  bandeja: { estado: EstadoControlCierre; propuestas: number; costos: number };
  arqueos: { estado: EstadoControlCierre; fechas_sin_motivo: string[] };
  // Solo avisa: no frena el cierre.
  stock: { estado: EstadoControlCierre; falta_contar: string[]; revisar: string[]; sin_cuenta_de_compras: string[] };
};

const controlCierreFudo = z.enum(['caja', 'caja_admin', 'ventas', 'bandeja', 'arqueos', 'stock']);

function leerControlCierreFudo<C extends keyof ControlesCierreFudo>(
  usuario: ActorOperacion, libro: string, mes: string, control: C,
) {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  const nombreControl = validar(controlCierreFudo, control, 'control');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<{ control: ControlesCierreFudo[C] }>`
      select public.consultar_control_cierre_fudo(${libroId}::uuid, ${`${periodo}-01`}::date, ${nombreControl}) as control
    `.execute(tx);
    return fila.control;
  });
}

export const consultarControlCierreFudo = <C extends keyof ControlesCierreFudo>(usuario: ActorOperacion, libro: string, mes: string, control: C) =>
  leerControlCierreFudo(usuario, libro, mes, control).catch((error: unknown) => {
    // 22023/42883 al pedir caja administración: la base todavía no conoce ese control (migración pendiente). Sale tal cual para la pantalla.
    const codigo = typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined;
    if (control === 'caja_admin' && (codigo === '22023' || codigo === '42883')) throw error;
    return traducirErrorDb(error, 'preparar_cierre');
  });

// Da null solo si no hay qué avisar: la base todavía no tiene el conteo, o el mes es anterior al inicio del libro. Otro error sigue.
export const consultarAvisoStock = (usuario: ActorOperacion, libro: string, mes: string) =>
  leerControlCierreFudo(usuario, libro, mes, 'stock').catch((error: unknown) =>
    ['22023', '42883', 'FZ400'].includes(String((error as { code?: unknown }).code)) ? null : traducirErrorDb(error, 'preparar_cierre'));

export type StockMes = {
  mes: string;
  huella: string;
  cuentas: {
    cuenta_compras_id: string; cuenta_stock_id: string; codigo: string; nombre: string;
    inicial_centavos: string; compras_centavos: string; contado_centavos: string | null; costo_centavos: string | null;
    situacion: 'falta' | 'contado' | 'revisar'; asiento_ajuste_id: string | null;
  }[];
  total: { inicial_centavos: string; compras_centavos: string; contado_centavos: string | null; costo_centavos: string | null };
  sin_contar: {
    cuenta_stock_id: string; codigo: string; nombre: string; saldo_centavos: string;
    motivo: 'sin_cuenta_de_compras' | 'cuenta_desactivada';
  }[];
};

export function consultarStockMes(usuario: ActorOperacion, libro: string, mes?: string | null): Promise<StockMes> {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<{ stock: StockMes }>`
      select public.consultar_stock_mes(${libroId}::uuid, ${`${periodo}-01`}::date) as stock`.execute(tx);
    return fila.stock;
  }).catch((error: unknown) => {
    // La app puede publicarse antes que la base: sin la función no hay conteo, pero la pantalla lo explica.
    if (error instanceof Error && 'code' in error && error.code === '42883') {
      throw new ErrorOperacion('conflicto', 'El conteo de stock todavía no está disponible. Probá más tarde.');
    }
    return traducirErrorDb(error, 'registrar_conteo_stock');
  });
}

export type InicioStock = {
  mes_propuesto: string | null;
  meses: { mes: string; fecha_inicio: string; disponible_centavos: string; tiene_conteo: boolean; mes_anterior_sin_contar: string | null }[];
  compras_por_cuenta: Record<string, Record<string, string>>;
};

// Los meses abiertos desde los que una cuenta puede empezar a llevar stock. Da null si la base todavía no tiene la consulta.
export function consultarInicioStock(usuario: ActorOperacion, libro: string): Promise<InicioStock | null> {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<{ inicio: InicioStock }>`select public.consultar_inicio_stock(${libroId}::uuid) as inicio`.execute(tx);
    return fila.inicio;
  }).catch((error: unknown) => esErrorObjetoFaltanteDb(error) ? null : traducirErrorDb(error, 'llevar_stock_cuenta'));
}

export function consultarPedidoCierre(usuario: ActorOperacion, id: string) {
  const periodoId = validar(identificador, id, 'periodo_id');
  return comoUsuario(usuario, async (tx) => {
    const periodo = await leerPeriodos(tx).where('id', '=', periodoId).executeTakeFirst();
    if (!periodo) throw new ErrorOperacion('no_encontrado', 'No se encontró el pedido de cierre.');
    return periodo;
  });
}

export async function aprobarCierre(usuario: ActorOperacion, clave: unknown, id: string, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const periodoId = validar(identificador, id, 'periodo_id');
  const { motivo_diferencia = null, segundo_factor } = validar(datosAprobacion, entrada);
  const anterior = await comoUsuario(usuario, async (tx) => {
    const consulta = await sql<{ cierre: CierreAprobado | null }>`
      select public.consultar_aprobacion_cierre(${idempotencia}::uuid, ${periodoId}::uuid, ${motivo_diferencia}) as cierre
    `.execute(tx);
    return consulta.rows[0].cierre;
  }).catch((error: unknown) => traducirErrorDb(error, 'aprobar_cierre'));
  if (anterior) return anterior;
  if (!segundo_factor) throw new ErrorOperacion('prohibido', 'Confirmá la aprobación con el código de tu autenticador.');

  // Auth se consulta antes de abrir la transacción de escritura.
  await usuario.confirmarSegundoFactor(segundo_factor.factor_id, segundo_factor.codigo);
  return guardarAprobacionDeCierre(usuario, idempotencia, periodoId, motivo_diferencia)
    .catch((error: unknown) => traducirErrorDb(error, 'aprobar_cierre'));
}

// G1: editar o borrar no existe como operación; se responde con la reversa como camino.
export async function rechazarCambioDeAsiento(usuario: ActorOperacion, id: string): Promise<never> {
  const asiento = await consultarAsiento(usuario, id);
  if (asiento.tipo === 'reclasificacion') {
    throw new ErrorOperacion('conflicto', 'La reclasificación no se edita, se borra ni se revierte. Corregí el reparto con un asiento entre subcuentas.');
  }
  if (asiento.tipo === 'complemento_apertura') {
    throw new ErrorOperacion('conflicto', 'El complemento de stock de la apertura no se edita, se borra ni se revierte. Corregilo con un asiento de ajuste.');
  }
  if (asiento.tipo === 'reversa') {
    throw new ErrorOperacion('conflicto', 'Un asiento registrado no se edita ni se borra. Una reversa no se revierte: registrá un asiento nuevo con la corrección.');
  }
  if (asiento.revertido_por) {
    throw new ErrorOperacion('conflicto', 'Un asiento registrado no se edita ni se borra. Este asiento ya se revirtió.');
  }
  throw new ErrorOperacion('conflicto', 'Un asiento registrado no se edita ni se borra. Para corregirlo, registrá su reversa.');
}

// G8, código primero: el archivo se lee con un importador determinista fuera de la base y fuera de
// cualquier transacción; la base solo recibe los movimientos ya validados y la huella del archivo.
export function importarArchivo(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { contenido, ...pedido } = validar(pedidoImportacion.extend({ contenido: z.string().max(1_000_000) }), entrada);
  let movimientos: ReturnType<typeof leerCsvGenerico>;
  try {
    movimientos = leerCsvGenerico(contenido);
  } catch (error) {
    if (error instanceof ErrorDeFormato) throw new ErrorOperacion('entrada', error.message);
    throw error;
  }
  return ejecutarComando(usuario, 'importar_archivo', idempotencia, {
    ...pedido,
    huella: createHash('sha256').update(contenido, 'utf8').digest('hex'),
    filas: movimientos.map(({ importe, ...movimiento }) => ({ ...movimiento, importe: importe.toString() })),
  });
}

type FilaPropuestaBase = {
  id: string; importacion_id: string | null; linea: number; fecha: string; concepto: string; sentido: 'entrada' | 'salida';
  importe_centavos: string; cuenta_origen_id: string; cuenta_origen_codigo: string; cuenta_origen_nombre: string;
  contrapartida_id: string | null; contrapartida_codigo: string | null; contrapartida_nombre: string | null;
  regla_id: string | null; regla_patron: string | null; regla_aprobada_por: string | null;
  corregida_por: string | null; estado: 'pendiente' | 'confirmada'; asiento_id: string | null;
  operacion_mp: string | null; canal_mp: string | null; cliente_cuenta_id: string | null; descartada: boolean;
  mp_condicion: 'lista' | 'de_a_una' | null; mp_aviso: string | null;
  medio_pago_id: string | null; medio_pago_nombre: string | null; medio_pago_estado: 'pendiente' | 'asignado' | null;
  medio_pago_tipo_destino: MedioPago['tipo_destino'];
  fudo_tipo: 'venta' | 'anulacion' | 'gasto' | 'movimiento_caja' | 'consumo_interno' | 'propina_mp' | null;
  fudo_propina_centavos: string | null; fudo_venta_id: string | null; requiere_ia: boolean;
  fudo_detalle: { estado_origen?: string; proveedor?: string; comentario?: string; hoja?: string;
    propina_fudo_revisada?: boolean; costo_centavos?: string } | null;
  formato: string;
  socio_id: string | null;
  beneficiario_retiro_id: string | null;
  clasificacion_retiro: 'retiro' | 'anticipo_utilidades' | 'prestamo' | 'sueldo' | null;
  persona_nombre: string | null;
};
type FilaPropuesta = FilaPropuestaBase & {
  sucursal_id: string | null;
  sucursal_nombre: string | null;
  turno_id: string | null;
  turno_nombre: string | null;
  comun_confirmado: boolean;
  motivo_comun: string | null;
};

export type OpcionSalidaPersona = {
  valor: 'retiro' | 'anticipo_utilidades' | 'prestamo' | 'sueldo';
  etiqueta: string;
};

export type PersonaParaSalida = {
  clave: string;
  tipo: 'socio' | 'beneficiario';
  id: string;
  nombre: string;
  es_titular: boolean;
  opciones: OpcionSalidaPersona[];
};

export function listarPersonasParaSalida(usuario: ActorOperacion, id: string): Promise<{
  tipo_negocio: 'persona_humana' | 'persona_juridica';
  personas: PersonaParaSalida[];
}> {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [cab] } = await sql<{
      sujeto_id: string; contribuyente_id: string | null; tipo: 'persona_humana' | 'persona_juridica';
    }>`
      select l.sujeto_id, s.contribuyente_id, coalesce(c.tipo, s.tipo) as tipo
      from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      left join public.contribuyentes c on c.id = s.contribuyente_id
      where l.id = ${libroId}::uuid and l.plan = 'negocio'
    `.execute(tx);
    if (!cab) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');

    if (cab.tipo === 'persona_juridica') {
      const { rows } = await sql<{ id: string; nombre: string }>`
        select id, nombre
        from public.socios
        where contribuyente_id = ${cab.contribuyente_id}::uuid
        order by orden
      `.execute(tx);
      const opcionesSocio: OpcionSalidaPersona[] = [
        { valor: 'anticipo_utilidades', etiqueta: 'Anticipo de utilidades/dividendos' },
        { valor: 'prestamo', etiqueta: 'Préstamo' },
        { valor: 'sueldo', etiqueta: 'Sueldo' },
      ];
      return {
        tipo_negocio: 'persona_juridica',
        personas: rows.map((r) => ({
          clave: `socio:${r.id}`,
          tipo: 'socio',
          id: r.id,
          nombre: r.nombre,
          es_titular: false,
          opciones: opcionesSocio,
        })),
      };
    }

    const { rows } = await sql<{ id: string; orden: number; nombre: string }>`
      select id, orden, nombre
      from public.beneficiarios_retiros
      where sujeto_id = ${cab.sujeto_id}::uuid
      order by orden
    `.execute(tx);
    const opcionesPersona: OpcionSalidaPersona[] = [
      { valor: 'retiro', etiqueta: 'Retiro' },
      { valor: 'prestamo', etiqueta: 'Préstamo' },
      { valor: 'sueldo', etiqueta: 'Sueldo' },
    ];
    return {
      tipo_negocio: 'persona_humana',
      personas: rows.map((r) => ({
        clave: `beneficiario:${r.id}`,
        tipo: 'beneficiario',
        id: r.id,
        nombre: r.nombre,
        es_titular: r.orden === 0,
        opciones: r.orden === 0 ? [] : opcionesPersona,
      })),
    };
  });
}

const seleccionPropuestas = (conDimensiones: boolean) => sql`
      select p.id, p.importacion_id, p.linea, p.fecha::text as fecha, p.concepto, p.sentido,
        p.importe::text as importe_centavos, p.cuenta_origen_id, p.contrapartida_id, c.codigo as contrapartida_codigo,
        origen.codigo as cuenta_origen_codigo, origen.nombre as cuenta_origen_nombre, c.nombre as contrapartida_nombre,
        coalesce(i.formato, 'propuesta_ia') as formato,
        p.regla_id, r.patron as regla_patron, r.aprobada_por as regla_aprobada_por,
        p.corregida_por, p.estado, p.asiento_id, p.operacion_mp, p.canal_mp,
        p.medio_pago_id, mp.nombre as medio_pago_nombre, mp.estado as medio_pago_estado,
        mp.tipo_destino as medio_pago_tipo_destino,
        p.fudo_tipo, p.fudo_propina::text as fudo_propina_centavos, p.fudo_venta_id, p.requiere_ia,
        p.fudo_detalle, p.cliente_cuenta_id, p.descartada, p.mp_condicion, p.mp_aviso,
        p.socio_id, p.beneficiario_retiro_id, p.clasificacion_retiro,
        coalesce(sp.nombre, bp.nombre) as persona_nombre
        ${conDimensiones ? sql`, p.sucursal_id, suc.nombre as sucursal_nombre, p.turno_id, tur.nombre as turno_nombre,
        p.comun_confirmado, p.motivo_comun` : sql``}
      from public.propuestas p
        left join public.importaciones i on i.id = p.importacion_id
        left join public.cuentas origen on origen.id = p.cuenta_origen_id
        left join public.cuentas c on c.id = p.contrapartida_id
        left join public.reglas r on r.id = p.regla_id
        left join public.medios_pago mp on mp.id = p.medio_pago_id
        left join public.socios sp on sp.id = p.socio_id
        left join public.beneficiarios_retiros bp on bp.id = p.beneficiario_retiro_id
        ${conDimensiones ? sql`left join public.sucursales suc on suc.id = p.sucursal_id and suc.libro_id = p.libro_id
        left join public.turnos tur on tur.id = p.turno_id and tur.libro_id = p.libro_id` : sql``}
`;

function mapearPropuestas<T extends FilaPropuestaBase>(filas: T[]) {
  return filas.map(({
    operacion_mp, canal_mp, medio_pago_id, medio_pago_nombre, medio_pago_estado, medio_pago_tipo_destino,
    fudo_tipo, fudo_propina_centavos, fudo_venta_id, requiere_ia, fudo_detalle, cliente_cuenta_id, descartada,
    mp_condicion, mp_aviso, ...propuesta
  }) => {
    const detalle = fudo_detalle;
    const estadoOrigen = typeof detalle?.estado_origen === 'string' && detalle.estado_origen.trim().length > 0
      ? detalle.estado_origen.trim() : null;
    const esEstadoInusual = estadoOrigen !== null && estadoOrigen.toLowerCase() !== 'cerrada';
    const esAnulacionConsumoInterno = fudo_tipo === 'anulacion'
      && Boolean(requiere_ia) && medio_pago_tipo_destino === 'consumo_interno' && propuesta.estado === 'pendiente';
    const esVentaEliminadaFudo = (fudo_tipo === 'venta' || fudo_tipo === 'anulacion')
      && Boolean(requiere_ia) && esEstadoInusual && !esAnulacionConsumoInterno && propuesta.estado === 'pendiente';
    const medioEsConsumo = medio_pago_tipo_destino === 'consumo_interno';
      return {
        ...propuesta,
        ...(operacion_mp === null ? {} : { operacion_mp, canal_mp }),
        ...(cliente_cuenta_id === null ? {} : { cliente_cuenta_id }),
        ...(descartada ? { descartada } : {}),
        ...(mp_condicion === null ? {} : { mp_condicion, mp_aviso }),
        ...(fudo_tipo === 'propina_mp' ? { acciones_permitidas: ['confirmar_propina', 'no_es_propina'] as const } : {}),
        ...(esAnulacionConsumoInterno ? {
          acciones_permitidas: ['descartar_anulacion_consumo_interno'] as const,
          aviso_bandeja: 'Descartar la anulación no revierte el consumo ya registrado',
        } : {}),
        ...(esVentaEliminadaFudo ? {
          titulo_bandeja: 'Venta eliminada en Fudo' as const,
          estado_origen: estadoOrigen,
          acciones_permitidas: ['no_fue_venta', 'si_fue_venta'] as const,
          botones_bandeja: [
            { accion: 'no_fue_venta', etiqueta: medioEsConsumo ? 'No fue un consumo interno' : 'No fue una venta' },
            { accion: 'si_fue_venta', etiqueta: medioEsConsumo ? 'Sí fue un consumo interno' : 'Sí fue una venta' },
          ] as const,
        } : {}),
        ...(fudo_tipo === null ? {} : {
          medio_pago_id, medio_pago_nombre, medio_pago_estado,
          fudo_tipo, fudo_propina_centavos, fudo_venta_id, requiere_ia,
          medio_pago_tipo_destino,
          proveedor: detalle?.proveedor ?? null,
          comentario: detalle?.comentario ?? null,
          hoja: detalle?.hoja ?? null,
          costo_centavos: detalle?.costo_centavos ?? null,
          propina_fudo_revisada: detalle?.propina_fudo_revisada === true,
        }),
      };
  });
}

export function listarPropuestas(usuario: ActorOperacion, id: string, estado: string | null) {
  const libroId = validar(identificador, id, 'libro_id');
  const filtro = estado === null ? null : validar(z.enum(['pendiente', 'confirmada']), estado, 'estado');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const resultado = await sql<FilaPropuestaBase>`
      ${seleccionPropuestas(false)}
      where p.libro_id = ${libroId}::uuid
        and not p.descartada
        and (${filtro}::text is null or p.estado = ${filtro}::text)
      order by p.fecha, p.importacion_id, p.linea
    `.execute(tx);
    return mapearPropuestas(resultado.rows);
  });
}

/** Un solo movimiento, con la misma forma que en la lista. Null si ya no está. */
export function consultarPropuesta(usuario: ActorOperacion, libro: string, propuesta: string) {
  const libroId = validar(identificador, libro, 'libro_id');
  const propuestaId = validar(identificador, propuesta, 'propuesta_id');
  return comoUsuario(usuario, async (tx) => {
    const visible = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!visible) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows } = await sql<FilaPropuestaBase>`
      ${seleccionPropuestas(false)}
      where p.libro_id = ${libroId}::uuid and p.id = ${propuestaId}::uuid and not p.descartada`.execute(tx);
    return mapearPropuestas(rows)[0] ?? null;
  });
}

export type LotePlanillaBandeja = {
  importacion_id: string; nombre_archivo: string; importado_en: string;
  total: number; con_cuenta: number; sin_asignar: number; huella: string;
};
type Bandeja = {
  propuestas: ReturnType<typeof mapearPropuestas<FilaPropuesta>>; pendientes_total: number; ultimo_mes: string | null;
  lotes_planilla?: LotePlanillaBandeja[];
};

type SoloDeAUno = { excluir_grupos_regla?: boolean; solo_caja_local?: boolean };
// Sin página devuelve la lista entera. Con página, solo esas filas; los contadores siguen siendo los del libro.
// excluir_grupos_regla saca de la lista lo que ya se muestra «Por regla»: lo decide la misma función de la base que arma los grupos.
export function consultarBandeja(
  usuario: ActorOperacion, id: string, estado: 'pendiente' | 'confirmada', opciones: { pagina: unknown } & SoloDeAUno,
): Promise<Bandeja & Pagina>;
export function consultarBandeja(
  usuario: ActorOperacion, id: string, estado: 'pendiente' | 'confirmada', opciones?: SoloDeAUno,
): Promise<Bandeja>;
export function consultarBandeja(
  usuario: ActorOperacion, id: string, estado: 'pendiente' | 'confirmada', opciones: { pagina?: unknown } & SoloDeAUno = {},
): Promise<Bandeja & Partial<Pagina>> {
  const libroId = validar(identificador, id, 'libro_id');
  const filtro = validar(z.enum(['pendiente', 'confirmada']), estado, 'estado');
  const pedida = 'pagina' in opciones ? paginaPedida(opciones.pagina) : undefined;
  const paginar = pedida !== undefined;
  const soloLocal = filtro === 'pendiente' && opciones.solo_caja_local === true;
  const excluir = filtro === 'pendiente' && opciones.excluir_grupos_regla === true && !soloLocal;
  const deAUno = excluir ? sql`and p.id not in (select a.id from agrupadas a)` : sql``;
  const soloCaja = soloLocal
    ? sql`and p.fudo_tipo in ('gasto', 'movimiento_caja') and exists (
        select 1 from public.cuentas co where co.id = p.cuenta_origen_id and co.libro_id = ${libroId}::uuid and co.rol = 'caja')`
    : sql``;
  const agrupadas = excluir ? sql`with agrupadas as materialized (select g.id from public.propuestas_en_grupos_regla(${libroId}::uuid) g(id))` : sql``;
  const ubicacion = paginar ? sql`${excluir ? sql`,` : sql`with`} ${ubicarPagina(sql`select count(*)::int as total from public.propuestas p
    where p.libro_id = ${libroId}::uuid and p.estado = ${filtro}::text and not p.descartada ${deAUno} ${soloCaja}`, pedida)}` : sql``;
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows: [fila] } = await sql<{
      propuestas: FilaPropuesta[]; pendientes_total: number; ultimo_mes: string | null; ubicacion?: Pagina;
      lotes_planilla: LotePlanillaBandeja[];
    }>`
      ${agrupadas}
      ${ubicacion}
      select
        coalesce((
          select jsonb_agg(x)
          from (
            ${seleccionPropuestas(true)}
            where p.libro_id = ${libroId}::uuid
              and not p.descartada
              and p.estado = ${filtro}::text
              ${deAUno} ${soloCaja}
            order by p.fecha, p.importacion_id, p.linea, p.id
            ${paginar ? recorte : sql``}
          ) x
        ), '[]'::jsonb) as propuestas,
        (select count(*)::int from public.propuestas p
          where p.libro_id = ${libroId}::uuid and p.estado = 'pendiente' and not p.descartada) as pendientes_total,
        (select to_char(max(p.fecha), 'YYYY-MM') from public.propuestas p
          where p.libro_id = ${libroId}::uuid and not p.descartada) as ultimo_mes,
        (select coalesce(jsonb_agg(jsonb_build_object(
            'importacion_id', l.importacion_id, 'nombre_archivo', l.nombre_archivo,
            'importado_en', l.importado_en, 'total', l.total, 'con_cuenta', l.con_cuenta,
            'sin_asignar', l.sin_asignar, 'huella', l.huella) order by l.importado_en, l.importacion_id), '[]'::jsonb)
          from (
            select p.importacion_id, i.nombre_archivo, i.importado_en::text as importado_en,
              count(*)::int as total,
              count(*) filter (where p.contrapartida_id is not null)::int as con_cuenta,
              count(*) filter (where p.contrapartida_id is null)::int as sin_asignar,
              md5(jsonb_agg(jsonb_build_array(p.id, p.contrapartida_id, p.sucursal_id, p.turno_id,
                p.comun_confirmado, p.motivo_comun) order by p.id)::text) as huella
            from public.propuestas p join public.importaciones i on i.id = p.importacion_id
            where p.libro_id = ${libroId}::uuid and p.estado = 'pendiente' and not p.descartada
              and i.libro_id = ${libroId}::uuid and i.formato = 'planilla_generica' and ${filtro}::text = 'pendiente' ${soloCaja}
            group by p.importacion_id, i.nombre_archivo, i.importado_en
          ) l) as lotes_planilla
        ${paginar ? sql`, ${datosPagina}` : sql``}
    `.execute(tx);
    return {
      propuestas: mapearPropuestas(fila.propuestas),
      pendientes_total: fila.pendientes_total,
      ultimo_mes: fila.ultimo_mes,
      ...(fila.lotes_planilla.length > 0 ? { lotes_planilla: fila.lotes_planilla } : {}),
      ...fila.ubicacion,
    };
  });
}

export function contarPropuestasPendientes(usuario: ActorOperacion, id: string) {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const resultado = await sql<{ pendientes: number }>`
      select (select count(*)::int from public.propuestas p where p.libro_id = l.id
        and p.estado = 'pendiente' and not p.descartada) as pendientes
      from public.libros l where l.id = ${libroId}::uuid
    `.execute(tx);
    if (!resultado.rows[0]) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return resultado.rows[0].pendientes;
  });
}

export type MedioPago = {
  id: string;
  libro_id: string;
  nombre: string;
  tipo_destino: 'cuenta' | 'cuenta_corriente_clientes' | 'consumo_interno' | null;
  cuenta_id: string | null;
  cuenta_codigo: string | null;
  cuenta_nombre: string | null;
  canal: 'salon' | 'delivery' | null;
  estado: 'pendiente' | 'asignado';
  propuestas_pendientes: number;
  ventas_pendientes: number;
  dias_pendientes: number;
  dias_pendientes_fechas: string[];
};

export function listarMediosPago(usuario: ActorOperacion, id: string) {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const resultado = await sql<MedioPago>`
      select mp.id, mp.libro_id, mp.nombre, mp.tipo_destino, mp.cuenta_id,
        c.codigo as cuenta_codigo, c.nombre as cuenta_nombre, mp.canal, mp.estado,
        (select count(*)::int from public.propuestas p
          where p.libro_id = mp.libro_id and p.medio_pago_id = mp.id and p.asiento_id is null) as propuestas_pendientes,
        (select count(*)::int from public.propuestas p
          where p.libro_id = mp.libro_id and p.medio_pago_id = mp.id and p.asiento_id is null
            and not p.descartada and p.fudo_tipo in ('venta', 'anulacion', 'consumo_interno')) as ventas_pendientes,
        (select count(distinct p.fecha)::int from public.propuestas p
          where p.libro_id = mp.libro_id and p.medio_pago_id = mp.id and p.asiento_id is null
            and not p.descartada and p.fudo_tipo in ('venta', 'anulacion', 'consumo_interno')) as dias_pendientes,
        coalesce((select array_agg(distinct p.fecha::text) from public.propuestas p
          where p.libro_id = mp.libro_id and p.medio_pago_id = mp.id and p.asiento_id is null
            and not p.descartada and p.fudo_tipo in ('venta', 'anulacion', 'consumo_interno')), '{}'::text[]) as dias_pendientes_fechas
      from public.medios_pago mp
        left join public.cuentas c on c.id = mp.cuenta_id
      where mp.libro_id = ${libroId}::uuid
      order by case when mp.estado = 'pendiente' then 0 else 1 end, mp.nombre_normalizado
    `.execute(tx);
    return resultado.rows;
  });
}

export function configurarMedioPago(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  return ejecutarComando(usuario, 'configurar_medio_pago', clave, entrada);
}

export function listarBilleterasMp(usuario: ActorOperacion, id: string) {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const resultado = await sql<{
      id: string; nombre: string; cuenta_acreditar_id: string; cuenta_acreditar_codigo: string;
      cuenta_disponible_id: string; cuenta_disponible_codigo: string;
    }>`
      select b.id, b.nombre, b.cuenta_acreditar_id, a.codigo as cuenta_acreditar_codigo,
        b.cuenta_disponible_id, d.codigo as cuenta_disponible_codigo
      from public.billeteras_mp b
        join public.cuentas a on a.id = b.cuenta_acreditar_id
        join public.cuentas d on d.id = b.cuenta_disponible_id
      where b.libro_id = ${libroId}::uuid
      order by b.nombre_normalizado
    `.execute(tx);
    return resultado.rows;
  });
}

export function configurarBilleteraMp(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  return ejecutarComando(usuario, 'configurar_billetera_mp', clave, entrada);
}

export function configurarPropinas(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  return ejecutarComando(usuario, 'configurar_propinas', clave, entrada);
}

export async function importarProductosFudo(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { libro_id, contenido_base64 } = validar(pedidoCatalogoFudo, entrada);
  const bytes = bytesFudo(contenido_base64);
  const productos = await leerHojaFudo(() => leerFudoProductos(bytes));
  return ejecutarComando(usuario, 'importar_productos_fudo', idempotencia, {
    libro_id, productos, huella: createHash('sha256').update(bytes).digest('hex'),
  });
}

export async function costearVentaFudo(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { contenido_base64, ...venta } = validar(pedidoCostoFudo, entrada);
  const bytes = bytesFudo(contenido_base64);
  const adiciones = await leerHojaFudo(() => leerFudoAdiciones(bytes, venta.venta_id));
  return ejecutarComando(usuario, 'costear_venta_fudo', idempotencia, { ...venta, adiciones });
}

export function listarProductos(usuario: ActorOperacion, id: string) {
  const libro = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const resultado = await sql<{ catalogo: unknown }>`
      select jsonb_build_object(
        'moneda', l.moneda_base,
        'productos', coalesce((
          select jsonb_agg(to_jsonb(p) - 'nombre_normalizado' order by p.nombre_normalizado)
          from public.productos p where p.libro_id = l.id
        ), '[]'::jsonb),
        'costos', coalesce((
          select jsonb_agg(jsonb_build_object('producto_id', c.producto_id, 'vigente_desde', c.vigente_desde,
            'costo_centavos', c.costo_centavos::text, 'origen', c.origen) order by c.producto_id, c.vigente_desde)
          from public.costos_producto c where c.libro_id = l.id
        ), '[]'::jsonb),
        'equivalencias', coalesce((
          select jsonb_agg(to_jsonb(e) order by e.nombre_normalizado)
          from public.productos_equivalencias e where e.libro_id = l.id
        ), '[]'::jsonb)
      ) as catalogo from public.libros l where l.id = ${libro}::uuid
    `.execute(tx);
    if (!resultado.rows.length) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return resultado.rows[0].catalogo;
  });
}

export function listarCostosFudoPendientes(usuario: ActorOperacion, id: string) {
  const libro = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const visible = await tx.selectFrom('libros').select('id').where('id', '=', libro).executeTakeFirst();
    if (!visible) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const resultado = await sql<{ venta_id: string; fecha: string; faltantes: unknown }>`
      select venta_id, fecha::text as fecha, faltantes from public.costos_fudo_pendientes
      where libro_id = ${libro}::uuid order by fecha, venta_id
    `.execute(tx);
    return resultado.rows;
  });
}

function bytesFudo(contenidoBase64: string) {
  const bytes = new Uint8Array(Buffer.from(contenidoBase64, 'base64'));
  // L3 (G v4): un archivo de más se rechaza con 413 antes de leerlo; no se crea ninguna propuesta.
  if (bytes.byteLength > LIMITES_MCP.archivoFudoBytes) {
    registrarEventoMcp({ evento: 'demasiado_grande', motivo: 'archivo_fudo', estado: 413 });
    throw new ErrorOperacion('demasiado_grande',
      `contenido_base64: el archivo supera el máximo de ${LIMITES_MCP.archivoFudoBytes / 1_000_000} MB.`);
  }
  if (bytes.byteLength === 0) {
    throw new ErrorOperacion('entrada', 'contenido_base64: el archivo tiene que pesar entre 1 byte y 5 MB.');
  }
  return bytes;
}

async function leerHojaFudo<T>(leer: () => Promise<T>) {
  try {
    return await leer();
  } catch (error) {
    if (error instanceof ErrorDeFormato) {
      throw new ErrorOperacion('entrada', error.message, undefined, error.formatoSugerido);
    }
    throw error;
  }
}

function filaImportacionFudo(m: MovimientoFudo, cancelado: boolean) {
  return {
    linea: m.linea,
    fecha: m.fecha,
    concepto: m.concepto,
    sentido: m.sentido,
    importe: m.importe.toString(),
    propina: m.propina.toString(),
    medio_pago: m.medioPago,
    tipo_movimiento: m.tipoMovimiento,
    venta_id: m.ventaId,
    canal_origen: m.canalOrigen,
    cancelado,
    detalle: {
      hoja: m.hoja,
      proveedor: m.proveedor,
      cliente: m.cliente,
      comentario: m.comentario,
      estado_origen: m.estadoOrigen,
      de_caja: m.deCaja,
      caja: m.caja,
      hora_venta: m.horaVenta !== null && m.horaVenta !== undefined ? String(m.horaVenta) : null,
      ...(m.pagoId ? { pago_id: m.pagoId } : {}),
    },
    requiere_ia: m.requiereIa,
    ...(m.errorFormato ? { error_formato: m.errorFormato, importe_ilegible: m.importeIlegible ?? false } : {}),
  };
}

const pedidoImportacionFudo = z.strictObject({
  libro_id: identificador,
  formato: z.enum(['fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja']),
  nombre_archivo: z.string().trim().min(1).max(200),
  contenido_base64: z.string().min(1).max(10_000_000),
});

export async function importarFudo(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(pedidoImportacionFudo, entrada);
  const bytes = bytesFudo(pedido.contenido_base64);
  const resumen = await leerHojaFudo(() => leerArchivoFudo(pedido.formato as TipoArchivoFudo, bytes));
  const huella = createHash('sha256').update(bytes).digest('hex');
  const respuesta = await ejecutarComando(usuario, 'importar_fudo', idempotencia, {
    libro_id: pedido.libro_id,
    formato: pedido.formato,
    nombre_archivo: pedido.nombre_archivo,
    huella,
    filas: resumen.movimientos.map((m) => filaImportacionFudo(m, false)),
    cancelados: resumen.cancelados.map((m) => filaImportacionFudo(m, true)),
  });
  const datos = respuesta as {
    dias_rechazados?: { fecha: string }[];
    dias_anteriores_inicio?: { fecha: string; renglones: number; motivo: string; entradas_centavos: string; salidas_centavos: string }[];
    filas_anteriores_inicio?: number;
    filas_sin_importe_legible?: number;
    ya_importadas?: number;
    pagos_no_coinciden?: { fecha: string; anterior_inicio?: boolean; [dato: string]: unknown }[];
    total_propinas_centavos?: string;
  };
  const { dias_rechazados: diasRechazados = [], dias_anteriores_inicio: diasAnteriores = [], pagos_no_coinciden: noCoinciden = [] } = datos;
  const fechasRechazadas = new Set([...diasRechazados, ...diasAnteriores, ...noCoinciden.filter((pago) => pago.anterior_inicio)].map(({ fecha }) => fecha));
  const mesesArchivo = [...new Set(resumen.movimientos
    .filter((m) => !fechasRechazadas.has(m.fecha))
    .map((m) => m.fecha.slice(0, 7)))].sort();
  return {
    ...respuesta,
    meses_archivo: mesesArchivo,
    dias_anteriores_inicio: diasAnteriores,
    filas_anteriores_inicio: datos.filas_anteriores_inicio ?? 0,
    filas_sin_importe_legible: datos.filas_sin_importe_legible ?? 0,
    ya_importadas: datos.ya_importadas ?? 0,
    pagos_no_coinciden: noCoinciden,
    medios_detectados: [...resumen.mediosDetectados],
    ventas_canceladas_omitidas: resumen.ventasCanceladasOmitidas,
    cortesias_omitidas: resumen.cortesiasOmitidas,
    pagos_divididos: resumen.pagosDivididos,
    total_propinas_centavos: datos.total_propinas_centavos
      ?? ((respuesta as { repetida?: boolean }).repetida ? resumen.totalPropinasCentavos.toString() : '0'),
    gastos_pendientes_pago: resumen.gastosPendientesPago,
  };
}

export type EstadoImportacionFudo = {
  formatos_por_mes: Record<string, TipoArchivoFudo[]>;
  medios_pendientes: string[];
};

/**
 * Formatos de Fudo con propuestas vigentes por mes y medios pendientes, bajo RLS.
 * Significa «hay propuestas vigentes en ese mes», no «mes completo» ni «al día».
 */
export function consultarEstadoImportacionFudo(
  usuario: ActorOperacion,
  libro: string,
): Promise<EstadoImportacionFudo> {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<{
      existe: boolean;
      formatos_por_mes: Record<string, TipoArchivoFudo[]>;
      medios_pendientes: string[];
    }>`
      with libro as (
        select l.id from public.libros l where l.id = ${libroId}::uuid
      ), pares as (
        select distinct to_char(p.fecha, 'YYYY-MM') as mes, i.formato
        from public.importaciones i
          join public.propuestas p on p.importacion_id = i.id and p.libro_id = i.libro_id
          join libro l on l.id = i.libro_id
        where i.formato in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja')
          and not p.descartada
      ), formatos as (
        select mes, array_agg(formato order by formato) as formatos
        from pares group by mes
      )
      select exists(select 1 from libro) as existe,
        coalesce((select jsonb_object_agg(mes, to_jsonb(formatos)) from formatos), '{}'::jsonb) as formatos_por_mes,
        coalesce((select array_agg(mp.nombre order by mp.nombre_normalizado)
          from public.medios_pago mp join libro l on l.id = mp.libro_id
          where mp.estado = 'pendiente'), '{}'::text[]) as medios_pendientes
    `.execute(tx);
    if (!fila.existe) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return { formatos_por_mes: fila.formatos_por_mes, medios_pendientes: fila.medios_pendientes };
  });
}

const pedidoPlanilla = z.strictObject({
  libro_id: identificador,
  nombre_archivo: z.string().trim().min(1).max(200),
  contenido_base64: z.string().min(1).max(10_000_000),
  ...lecturaPlanilla.shape,
  incluir_lineas: lineasPlanilla.default([]),
});
const pedidoVistaPlanilla = pedidoPlanilla.partial({ mapeo: true });

type FilaAnalizada = {
  linea: number; estado: 'lista' | 'ya_importada' | 'repetida_en_archivo' | 'con_problema'; motivo: string | null;
  igual_a: number | null; entra: boolean; cuenta_id: string | null; contrapartida_id: string | null; regla_id: string | null;
  sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
};

type FilaPlanilla = {
  linea: number; fecha: string; concepto: string; cuenta: string; motivo: string | null; firmado: bigint | null;
  sucursal?: string; turno?: string; comun_confirmado?: boolean; motivo_comun?: string | null;
};

// El archivo se lee acá, fuera de la base (G8). Viajan todas las filas: la base suma los motivos que dependen del libro.
function leerPlanilla(bytes: Uint8Array, pedido: z.output<typeof pedidoPlanilla>): FilaPlanilla[] {
  const { mapeo, hoja, primera_fila_son_datos: primeraFilaSonDatos } = pedido;
  const { validas, conProblema } = leerPlanillaMovimientos(bytes, mapeo, { nombre: pedido.nombre_archivo, hoja, primeraFilaSonDatos });
  return [
    ...validas.map((f) => ({
      linea: f.linea, fecha: f.fecha, concepto: f.concepto, cuenta: f.cuentaTexto, motivo: null,
      firmado: f.sentido === 'entrada' ? f.importeCentavos : -f.importeCentavos,
      ...(f.sucursalTexto !== undefined ? { sucursal: f.sucursalTexto } : {}),
      ...(f.turnoTexto !== undefined ? { turno: f.turnoTexto } : {}),
      ...(f.comunConfirmado !== undefined ? { comun_confirmado: f.comunConfirmado } : {}),
      ...(f.motivoComun !== undefined ? { motivo_comun: f.motivoComun } : {}),
    })),
    ...conProblema.map((f) => ({
      linea: f.linea, fecha: f.fechaCruda, concepto: f.conceptoCrudo, cuenta: f.cuentaCruda, motivo: f.motivo,
      firmado: f.importeCentavosConSigno,
      ...(f.sucursalTexto !== undefined ? { sucursal: f.sucursalTexto } : {}),
      ...(f.turnoTexto !== undefined ? { turno: f.turnoTexto } : {}),
      ...(f.motivoComun !== undefined ? { motivo_comun: f.motivoComun } : {}),
    })),
  ].sort((a, b) => a.linea - b.linea);
}

function filasParaLaBase(filas: readonly FilaPlanilla[]) {
  return filas.map(({ linea, fecha, concepto, cuenta, motivo, firmado, sucursal, turno, comun_confirmado, motivo_comun }) => {
    const dims = {
      ...(sucursal !== undefined ? { sucursal } : {}),
      ...(turno !== undefined ? { turno } : {}),
      ...(comun_confirmado !== undefined ? { comun: comun_confirmado } : {}),
      ...(motivo_comun !== undefined ? { motivo_comun } : {}),
    };
    return motivo !== null || firmado === null
      ? { linea, fecha: null, concepto: null, sentido: null, importe: null, cuenta, motivo, ...dims }
      : {
        linea, fecha, concepto, sentido: firmado > 0n ? 'entrada' : 'salida',
        importe: (firmado > 0n ? firmado : -firmado).toString(), cuenta, motivo, ...dims,
      };
  });
}

/** Une lo leído con el análisis de la base. Los totales se suman en centavos enteros (G6) y salen como texto. */
function detallarPlanilla(filas: readonly FilaPlanilla[], analisis: readonly FilaAnalizada[]) {
  const porLinea = new Map(analisis.map((fila) => [fila.linea, fila]));
  const detalle = filas.map(({ firmado, ...fila }) => {
    const analizada = porLinea.get(fila.linea)!;
    if ('sucursal' in fila || 'turno' in fila || 'comun_confirmado' in fila || 'motivo_comun' in fila) {
      return { ...fila, ...analizada, importe_centavos: firmado === null ? null : firmado.toString() };
    }
    const anterior: Partial<FilaAnalizada> = { ...analizada };
    delete anterior.sucursal_id;
    delete anterior.turno_id;
    delete anterior.comun_confirmado;
    delete anterior.motivo_comun;
    return { ...fila, ...anterior, importe_centavos: firmado === null ? null : firmado.toString() };
  });
  const sumar = (entra: boolean) => {
    let entradas = 0n;
    let salidas = 0n;
    for (const { linea, firmado } of filas) {
      if (firmado === null || porLinea.get(linea)!.entra !== entra) continue;
      if (firmado > 0n) entradas += firmado; else salidas -= firmado;
    }
    return { entradas: entradas.toString(), salidas: salidas.toString(), neto: (entradas - salidas).toString() };
  };
  return {
    listas: detalle.filter(({ estado }) => estado === 'lista'),
    repetidas: detalle.filter(({ estado }) => estado === 'ya_importada' || estado === 'repetida_en_archivo').map((fila) => ({
      ...fila, motivo: fila.igual_a === null ? 'Ya importada' : `Repetida en este archivo (igual a la fila ${fila.igual_a})`,
    })),
    con_problemas: detalle.filter(({ estado }) => estado === 'con_problema'),
    totales: { entran: sumar(true), quedan_afuera: sumar(false) },
  };
}

/** Solo lectura. Sin `mapeo` devuelve la estructura del archivo, para elegir las columnas. */
export async function previsualizarImportacionPlanilla(usuario: ActorOperacion, entrada: unknown) {
  const { mapeo, ...pedido } = validar(pedidoVistaPlanilla, entrada);
  const bytes = bytesFudo(pedido.contenido_base64);
  const { estructura, filas } = await leerHojaFudo(async () => ({
    estructura: inspeccionarPlanilla(bytes, {
      nombre: pedido.nombre_archivo, hoja: pedido.hoja, primeraFilaSonDatos: pedido.primera_fila_son_datos,
    }),
    filas: mapeo ? leerPlanilla(bytes, { ...pedido, mapeo }) : null,
  }));
  const analisis = await comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', pedido.libro_id).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    if (!filas) return [];
    const consulta = await sql<FilaAnalizada>`
      select linea, estado, motivo, igual_a, entra, cuenta_id, contrapartida_id, regla_id,
        sucursal_id, turno_id, comun_confirmado, motivo_comun from public.analizar_planilla(
        ${pedido.libro_id}::uuid, ${JSON.stringify(filasParaLaBase(filas))}::text::jsonb, ${pedido.incluir_lineas}::integer[])
    `.execute(tx);
    return consulta.rows;
  });
  return { estructura, detalle: filas && detallarPlanilla(filas, analisis) };
}

export async function importarPlanilla(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(pedidoPlanilla, entrada);
  const bytes = bytesFudo(pedido.contenido_base64);
  const filas = await leerHojaFudo(async () => leerPlanilla(bytes, pedido));
  const respuesta = await ejecutarComando(usuario, 'importar_planilla', idempotencia, {
    libro_id: pedido.libro_id,
    nombre_archivo: pedido.nombre_archivo,
    huella: createHash('sha256').update(bytes).digest('hex'),
    lectura: { mapeo: pedido.mapeo, hoja: pedido.hoja, primera_fila_son_datos: pedido.primera_fila_son_datos },
    incluir_lineas: pedido.incluir_lineas,
    filas: filasParaLaBase(filas),
  }) as unknown as { id: string | null; importadas: number; analisis: FilaAnalizada[] };
  return { id: respuesta.id, importadas: respuesta.importadas, detalle: detallarPlanilla(filas, respuesta.analisis) };
}

const nombreCredencial = z.string().trim().min(1).max(120);
// L5 (G v4): 30 días si el pedido no dice otra cosa, 90 como máximo. Los topes se leen de
// LIMITES_MCP en cada pedido, no al cargar el módulo.
const diasCredencial = z.int().min(1).optional();
const datosCredencial = z.strictObject({
  sujeto_id: identificador, nombre: nombreCredencial, dias: diasCredencial,
  agente_id: identificador.optional(),
  segundo_factor: datosAprobacion.shape.segundo_factor,
});

export async function crearCredencialAsistente(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { sujeto_id, nombre, dias: pedidos, agente_id = null, segundo_factor } = validar(datosCredencial, entrada);
  const dias = pedidos ?? LIMITES_MCP.diasCredencialPorDefecto;
  if (dias > LIMITES_MCP.diasCredencialMaximo) {
    throw new ErrorOperacion('entrada', `La credencial dura como máximo ${LIMITES_MCP.diasCredencialMaximo} días.`);
  }
  const anterior = await comoUsuario(usuario, async (tx) => {
    const consulta = await sql<{ respuesta: CredencialAsistente | null }>`
      select public.repeticion_credencial_mcp(
        ${idempotencia}::uuid, ${sujeto_id}::uuid, ${nombre}, ${dias}, ${agente_id}::uuid
      ) as respuesta
    `.execute(tx);
    return consulta.rows[0].respuesta;
  }).catch(traducirErrorDb);
  if (anterior) return anterior;
  if (!segundo_factor) throw new ErrorOperacion('prohibido', 'Confirmá la creación con el código de tu autenticador.');
  await usuario.confirmarSegundoFactor(segundo_factor.factor_id, segundo_factor.codigo);

  const token = `fzia_${randomBytes(32).toString('base64url')}`;
  const hash = createHash('sha256').update(token).digest('hex');
  const { repetido, respuesta } = await guardarCredencialAsistente(usuario, idempotencia, sujeto_id, nombre, dias, hash, agente_id)
    .catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'P0002') {
        throw new ErrorOperacion('no_encontrado', 'No se encontró el agente.');
      }
      traducirErrorDb(error, 'crear_credencial_asistente');
    });
  return repetido ? respuesta : { ...respuesta, token };
}

export function revocarCredencialAsistente(usuario: ActorOperacion, clave: unknown, sujeto: string, id: string) {
  const idempotencia = validarClaveIdempotencia(clave);
  const [sujetoId, credencialId] = [validar(identificador, sujeto, 'sujeto_id'), validar(identificador, id, 'credencial_id')];
  return comoUsuario(usuario, async (tx) => {
    const resultado = await sql<{ respuesta: { id: string; revocada_en: string } }>`
      select public.revocar_credencial_mcp(${idempotencia}::uuid, ${sujetoId}::uuid, ${credencialId}::uuid) as respuesta
    `.execute(tx);
    return resultado.rows[0].respuesta;
  }).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'P0002') {
      throw new ErrorOperacion('no_encontrado', 'No se encontró la credencial del asistente.');
    }
    traducirErrorDb(error);
  });
}

export function listarCredencialesAsistente(usuario: ActorOperacion, sujeto: string) {
  const sujetoId = validar(identificador, sujeto, 'sujeto_id');
  return comoUsuario(usuario, async (tx) => {
    const resultado = await sql<Omit<CredencialAsistente, 'sujeto_id'> & {
      creador_id: string; ultimo_uso_en: Date | null; revocada_en: Date | null;
    }>`select * from public.listar_credenciales_mcp(${sujetoId}::uuid)`.execute(tx);
    return resultado.rows;
  }).catch(traducirErrorDb);
}

const segundoFactor = datosAprobacion.shape.segundo_factor;
const datosOtorgarPermiso = z.strictObject({
  agente_id: identificador, libro_id: identificador, tarea: z.literal('confirmar_resumen_ventas_fudo'), segundo_factor: segundoFactor,
});
const datosRevocarPermiso = z.strictObject({ permiso_id: identificador, segundo_factor: segundoFactor });
const datosRevertirResumen = z.strictObject({
  asiento_id: identificador, fecha: z.iso.date(), motivo: motivo.optional(), segundo_factor: segundoFactor,
});
const datosBajaAgente = z.strictObject({ agente_id: identificador });
const datosRenombrarAgente = z.strictObject({ agente_id: identificador, nombre: nombreCredencial });

function noEncontrado(entidad: string) {
  return (error: unknown): never => {
    if (error instanceof Error && 'code' in error && error.code === 'P0002') {
      throw new ErrorOperacion('no_encontrado', `No se encontró ${entidad}.`);
    }
    traducirErrorDb(error);
  };
}

// Otorgar, revocar y revertir piden el segundo factor de nuevo en ese momento (G v4): una sesión vieja no alcanza.
async function gestionConSegundoFactor(
  usuario: ActorOperacion,
  idempotencia: string,
  gestion: Parameters<typeof guardarGestionAgente>[1],
  datosRepeticion: Record<string, string | null>,
  segundo_factor: z.infer<typeof segundoFactor>,
  entidad: string,
) {
  const anterior = await comoUsuario(usuario, async (tx) => {
    const consulta = await sql<{ respuesta: Record<string, unknown> | null }>`
      select public.repeticion_gestion_agente(
        ${idempotencia}::uuid, ${gestion.operacion}, ${JSON.stringify(datosRepeticion)}::text::jsonb
      ) as respuesta
    `.execute(tx);
    return consulta.rows[0].respuesta;
  }).catch(noEncontrado(entidad));
  if (anterior) return anterior;
  if (!segundo_factor) throw new ErrorOperacion('prohibido', 'Confirmá con el código de tu autenticador.');
  await usuario.confirmarSegundoFactor(segundo_factor.factor_id, segundo_factor.codigo);
  return guardarGestionAgente(usuario, gestion).catch(noEncontrado(entidad));
}

export async function otorgarPermisoAgente(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { agente_id, libro_id, tarea, segundo_factor } = validar(datosOtorgarPermiso, entrada);
  return gestionConSegundoFactor(usuario, idempotencia,
    { operacion: 'otorgar_permiso_agente', clave: idempotencia, agente_id, libro_id, tarea },
    { agente_id, libro_id, tarea }, segundo_factor, 'el libro');
}

export async function revocarPermisoAgente(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { permiso_id, segundo_factor } = validar(datosRevocarPermiso, entrada);
  return gestionConSegundoFactor(usuario, idempotencia,
    { operacion: 'revocar_permiso_agente', clave: idempotencia, permiso_id }, { permiso_id }, segundo_factor, 'el permiso');
}

export async function revertirResumenVentasFudo(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { asiento_id, fecha, motivo: motivoReversa = null, segundo_factor } = validar(datosRevertirResumen, entrada);
  return gestionConSegundoFactor(usuario, idempotencia,
    { operacion: 'revertir_resumen_ventas_fudo', clave: idempotencia, asiento_id, fecha, motivo: motivoReversa },
    { asiento_id, fecha, motivo: motivoReversa }, segundo_factor, 'el resumen de ventas');
}

export async function darBajaAgente(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { agente_id } = validar(datosBajaAgente, entrada);
  return comoUsuario(usuario, async (tx) => {
    const consulta = await sql<{ respuesta: { id: string; baja_en: string } }>`
      select public.dar_baja_agente(${idempotencia}::uuid, ${agente_id}::uuid) as respuesta
    `.execute(tx);
    return consulta.rows[0].respuesta;
  }).catch(noEncontrado('el agente'));
}

export async function renombrarAgente(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { agente_id, nombre } = validar(datosRenombrarAgente, entrada);
  return comoUsuario(usuario, async (tx) => {
    const consulta = await sql<{ respuesta: { id: string; nombre: string } }>`
      select public.renombrar_agente(${idempotencia}::uuid, ${agente_id}::uuid, ${nombre}) as respuesta
    `.execute(tx);
    return consulta.rows[0].respuesta;
  }).catch(noEncontrado('el agente'));
}

export type AgenteLeido = {
  id: string; nombre: string; persona_id: string; creado_en: Date; baja_en: Date | null;
  permisos: { id: string; libro_id: string; tarea: string; otorgado_por: string; otorgado_en: string }[];
};

export function listarAgentes(usuario: ActorOperacion, sujeto: string): Promise<AgenteLeido[]> {
  const sujetoId = validar(identificador, sujeto, 'sujeto_id');
  return comoUsuario(usuario, async (tx) => {
    const consulta = await sql<AgenteLeido>`
      select a.id, a.nombre, a.persona_id, a.creado_en, a.baja_en,
        coalesce((
          select jsonb_agg(jsonb_build_object('id', p.id, 'libro_id', p.libro_id, 'tarea', p.tarea,
            'otorgado_por', p.otorgado_por, 'otorgado_en', p.otorgado_en) order by p.otorgado_en)
          from public.permisos_agente p where p.agente_id = a.id and p.revocado_en is null
        ), '[]'::jsonb) as permisos
      from public.agentes a
      where a.sujeto_id = ${sujetoId}::uuid
      order by a.creado_en, a.id
    `.execute(tx);
    return consulta.rows;
  }).catch(traducirErrorDb);
}

export function consultarSaldo(usuario: ActorOperacion, libro: string, cuenta: string, fecha: string | null) {
  const [libroId, cuentaId] = [validar(identificador, libro, 'libro_id'), validar(identificador, cuenta, 'cuenta_id')];
  const hasta = fecha === null ? hoyEnArgentina() : validar(z.iso.date(), fecha, 'fecha');
  return comoUsuario(usuario, async (tx) => {
    const registro = await tx.selectFrom('cuentas').select(['id', 'codigo', 'nombre', 'moneda', 'imputable', 'subcuentas'])
      .where('libro_id', '=', libroId).where('id', '=', cuentaId).executeTakeFirst();
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró la cuenta.');
    // «Base o hija»: una base que admite subcuentas, ya con hijas, informa la suma de sus hijas (siempre en ARS).
    const agrupadoraCobros = !registro.imputable && registro.subcuentas === 'opcional';
    if (!registro.imputable && !agrupadoraCobros) {
      throw new ErrorOperacion('entrada', 'Elegí una cuenta imputable para consultar su saldo.');
    }
    const { rows: [{ saldo_propio_centavos, ...importes }] } = await sql<{
      debe_centavos: string; haber_centavos: string; saldo_centavos: string; saldo_propio_centavos: string;
    }>`
      with recursive cuentas_del_saldo(id) as (
        select ${cuentaId}::uuid
        union all
        select c.id from public.cuentas c join cuentas_del_saldo p on p.id = c.padre_id
        where ${agrupadoraCobros}::boolean and c.libro_id = ${libroId}::uuid
      ), importes as (
        select
          coalesce(sum(case when r.debe > 0 then
            case when ${agrupadoraCobros}::boolean then r.debe else coalesce(r.importe_original, r.debe) end
          else 0 end), 0) as debe,
          coalesce(sum(case when r.haber > 0 then
            case when ${agrupadoraCobros}::boolean then r.haber else coalesce(r.importe_original, r.haber) end
          else 0 end), 0) as haber,
          coalesce(sum(r.debe - r.haber) filter (where r.cuenta_id = ${cuentaId}::uuid), 0) as propio
        from cuentas_del_saldo c join public.renglones r on r.cuenta_id = c.id
        join public.asientos a on a.id = r.asiento_id
        where a.libro_id = ${libroId}::uuid and a.fecha <= ${hasta}::date
      )
      select debe::text as debe_centavos, haber::text as haber_centavos, (debe - haber)::text as saldo_centavos,
        propio::text as saldo_propio_centavos from importes
    `.execute(tx);
    return {
      cuenta_id: registro.id, nombre: registro.nombre, moneda: agrupadoraCobros ? 'ARS' : registro.moneda, hasta, ...importes,
      ...(agrupadoraCobros ? { saldo_propio_centavos } : {}),
    };
  });
}

export type ArqueoCajaLeido = {
  id: string;
  fecha: string;
  saldo_libro_centavos: string;
  saldo_contado_centavos: string;
  diferencia_centavos: string;
  motivo: string | null;
  asiento_id: string | null;
  asiento_numero: number | null;
};

export type ArqueosCajaDelMes = {
  libro_id: string;
  mes: string;
  moneda: string;
  fecha_arranque: string;
  cuenta_caja: { id: string; codigo: string; nombre: string } | null;
  fecha_saldo: string;
  saldo_caja_centavos: string;
  arqueos: ArqueoCajaLeido[];
};

// R1.1 (#165): lectura liviana para la pantalla de arqueo. Reutiliza la misma cuenta y fórmula de
// saldo que finperz_privado.registrar_arqueo_caja; la escritura sigue yendo solo por ese comando.
export function listarArqueosCaja(
  usuario: ActorOperacion, libro: string, mes: string, fecha?: string | null,
): Promise<ArqueosCajaDelMes> {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  const anio = parseInt(periodo.slice(0, 4), 10);
  const numeroMes = parseInt(periodo.slice(5, 7), 10);
  const ultimoDia = new Date(Date.UTC(anio, numeroMes, 0)).toISOString().slice(0, 10);
  const fechaSaldo = fecha === undefined || fecha === null || fecha === ''
    ? ultimoDia : validar(z.iso.date(), fecha, 'fecha');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [registro] } = await sql<{ id: string; moneda_base: string; fecha_arranque: string }>`
      select id, moneda_base, fecha_arranque::text as fecha_arranque
      from public.libros where id = ${libroId}::uuid
    `.execute(tx);
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows: [caja] } = await sql<{ id: string; codigo: string; nombre: string }>`
      select id, codigo, nombre from public.cuentas where libro_id = ${libroId}::uuid and rol = 'caja'
    `.execute(tx);
    const { rows: [{ saldo }] } = await sql<{ saldo: string }>`
      select coalesce(sum(r.debe - r.haber), 0)::text as saldo
      from public.renglones r join public.asientos a on a.id = r.asiento_id
      where a.libro_id = ${libroId}::uuid and r.cuenta_id = ${caja?.id ?? null}::uuid
        and a.fecha <= ${fechaSaldo}::date
    `.execute(tx);
    const { rows: arqueos } = await sql<ArqueoCajaLeido>`
      select q.id, q.fecha::text as fecha,
        q.saldo_libro_centavos::text as saldo_libro_centavos,
        q.saldo_contado_centavos::text as saldo_contado_centavos,
        q.diferencia_centavos::text as diferencia_centavos,
        q.motivo, q.asiento_id, a.numero as asiento_numero
      from public.arqueos_caja q
        left join public.asientos a on a.id = q.asiento_id
      where q.libro_id = ${libroId}::uuid
        and q.fecha >= ${`${periodo}-01`}::date
        and q.fecha < (${`${periodo}-01`}::date + interval '1 month')::date
      order by q.fecha, q.registrado_en, q.id
    `.execute(tx);
    return {
      libro_id: libroId, mes: periodo, moneda: registro.moneda_base,
      fecha_arranque: registro.fecha_arranque, cuenta_caja: caja ?? null,
      fecha_saldo: fechaSaldo, saldo_caja_centavos: saldo, arqueos,
    };
  });
}

export function consultarStockInicial(usuario: ActorOperacion, libro: string) {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [registro] } = await sql<{
      libro_id: string; modo: 'detalle' | 'total' | 'despues' | null; total_centavos: string | null;
      criterio_valuacion: 'ultimo_costo_con_iva' | 'ultimo_costo_sin_iva' | null;
      asiento_complementario_id: string | null;
      items: { insumo: string; unidad: string; cantidad_milesimas: string; costo_unitario_centavos: string; subtotal_centavos: string }[] | null;
    }>`
      select l.id as libro_id, s.modo, s.total_centavos::text, s.criterio_valuacion, s.asiento_complementario_id, s.items
      from public.libros l left join public.stock_inicial s on s.libro_id = l.id where l.id = ${libroId}::uuid
    `.execute(tx);
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    return registro;
  });
}

export function consultarApertura(usuario: ActorOperacion, libro: string) {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ apertura }] } = await sql<{ apertura: Record<string, unknown> }>`
      select public.consultar_apertura(${libroId}::uuid) as apertura`.execute(tx);
    return apertura;
  }).catch((error: unknown) => traducirErrorDb(error, 'abrir_libro'));
}

export type VistaPreviaInicio = {
  libro_id: string; fecha_anterior: string; fecha_arranque: string | null; puede_confirmar: boolean;
  bloqueos: { codigo: string; mensaje: string }[];
  faltantes: { campo: string; valor?: string; nombre: string }[];
  filas: Record<string, unknown>[];
  cuentas: (Record<'codigo' | 'nombre' | 'moneda' | 'antes_centavos', string>
    & Record<'ahora_centavos' | 'antes_original_centavos' | 'ahora_original_centavos', string | null>)[];
  /** Lo que cambia en «Mis finanzas» del titular; `fecha` es null si no hace falta ajustar. */
  mis_finanzas: { concepto: 'inversión' | 'préstamo' | 'deuda'; cuenta: string; antes_centavos: string; despues_centavos: string; fecha: string | null }[];
  avisos: string[];
  diferencias_apertura_anterior: Record<'codigo' | 'nombre' | 'calculado_centavos' | 'apertura_anterior_centavos' | 'diferencia_centavos', string>[];
};

/** No escribe nada: la base hace el cambio y lo deshace en el mismo pedido. */
export function previsualizarCambioInicio(usuario: ActorOperacion, contenido: unknown) {
  const { libro_id, ...datos } = validar(datosAdelantarInicio.partial({ fecha_arranque: true }), contenido);
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ vista }] } = await sql<{ vista: VistaPreviaInicio }>`
      select public.previsualizar_cambio_inicio(${libro_id}::uuid, ${JSON.stringify(datos)}::text::jsonb) as vista`.execute(tx);
    return vista;
  }).catch((error: unknown) => traducirErrorDb(error, 'adelantar_fecha_arranque'));
}

export type DescalceEspejo = {
  libro_id: string; puede_corregir: boolean; mensaje: string;
  /** Lo que se mira es lo que se confirma: va tal cual en `corregir_descalce_espejo`. */
  huella: string;
  cuentas: {
    rol: 'inversion_negocios' | 'prestamos_a_negocios' | 'deudas_con_negocios'; concepto: 'inversión' | 'préstamo' | 'deuda'; cuenta: string;
    antes_centavos: string; despues_centavos: string; diferencia_centavos: string; fecha: string; causa: 'A' | 'B' | 'C'; se_puede_corregir: boolean;
    detalle: DetalleDescalce;
  }[];
};

/** Lo que responde `corregir_descalce_espejo`. Cada respuesta queda guardada con su clave: para confirmar de nuevo hace falta otra. */
export type RespuestaCorregirDescalce =
  /** No había nada que corregir. */
  | DescalceEspejo & { estado: 'ya_coincide' }
  /** No se escribió nada: trae lo que hay ahora, con la huella para volver a confirmar. */
  | DescalceEspejo & { estado: 'cambio' }
  | { estado: 'corregido'; libro_id: string; mis_finanzas: {
    concepto: DescalceEspejo['cuentas'][number]['concepto']; cuenta: string; antes_centavos: string; despues_centavos: string; fecha: string | null; asiento_id: string | null;
  }[] };

export type VistaPreviaRegla = {
  cantidad: number; omitidas_corregidas: number; huella_pendientes: string;
  muestra: {
    id: string; fecha: string; concepto: string; sentido: 'entrada' | 'salida'; importe: string;
    contrapartida_id: string | null; cuenta_codigo: string | null; cuenta_nombre: string | null;
  }[];
};

/** Qué pendientes alcanza una regla hoy. La misma vista vuelve al enseñarla; esto sirve para preguntar de nuevo si la Bandeja cambió. */
export function previsualizarAplicacionRegla(usuario: ActorOperacion, regla: string, ensenada: string | null = null) {
  const reglaId = validar(identificador, regla, 'regla_id');
  const ensenadaId = validar(identificador.nullable(), ensenada, 'propuesta_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ vista }] } = await sql<{ vista: VistaPreviaRegla }>`
      select public.previsualizar_aplicacion_regla(${reglaId}::uuid, ${ensenadaId}::uuid) as vista`.execute(tx);
    return vista;
  }).catch((error: unknown) => traducirErrorDb(error, 'aplicar_regla_pendientes'));
}

export type GrupoRegla = {
  regla_id: string; contrapartida_id: string; sentido: 'entrada' | 'salida';
  regla_campo: 'concepto' | 'proveedor' | 'comentario'; regla_patron: string; regla_activa: boolean;
  /** La regla también tiene pendientes en el otro sentido: van en otro grupo. */
  regla_tiene_dos_sentidos: boolean;
  cuenta_codigo: string; cuenta_nombre: string;
  total_cantidad: number; total_centavos: string; confirmables_cantidad: number; confirmables_centavos: string; excluidos_cantidad: number;
  huella_grupo: string;
};
export type DetalleGrupoRegla = GrupoRegla & {
  confirmables_total: number;
  /** Hasta 50, los más nuevos primero y los destildados al final. */
  confirmables: {
    id: string; fecha: string; comentario: string | null; concepto: string; cuenta_origen_nombre: string; importe_centavos: string;
  }[];
  excluidos: { id: string; fecha: string; comentario: string | null; importe_centavos: string; motivo: string }[];
};
export type RespuestaConfirmarGrupoRegla = {
  regla_id: string; contrapartida_id: string; sentido: 'entrada' | 'salida'; confirmadas: number; total_centavos: string;
  asientos: { propuesta_id: string; asiento_id: string; numero: number }[];
};

/** Los pendientes de Fudo que tomaron la cuenta de una regla, juntos por regla, cuenta y sentido. */
export function listarGruposRegla(usuario: ActorOperacion, libro: string) {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ grupos }] } = await sql<{ grupos: GrupoRegla[] }>`select public.listar_grupos_regla(${libroId}::uuid) as grupos`.execute(tx);
    return grupos;
  }).catch((error: unknown) => traducirErrorDb(error, 'confirmar_grupo_regla'));
}

export function consultarGrupoRegla(
  usuario: ActorOperacion, grupo: { libro_id: string; regla_id: string; contrapartida_id: string; sentido: 'entrada' | 'salida'; pospuestos?: string[] },
) {
  const { libro_id, regla_id, contrapartida_id, sentido, pospuestos } = validar(
    z.strictObject({ ...grupoRegla, pospuestos: z.array(identificador).max(500).default([]) }), grupo, 'grupo');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ detalle }] } = await sql<{ detalle: DetalleGrupoRegla }>`
      select public.detalle_grupo_regla(${libro_id}::uuid, ${regla_id}::uuid, ${contrapartida_id}::uuid, ${sentido},
        ${pospuestos}::uuid[]) as detalle`.execute(tx);
    return detalle;
  }).catch((error: unknown) => traducirErrorDb(error, 'confirmar_grupo_regla'));
}

/** Confirma los elegidos en un solo paso: si uno falla o el grupo cambió, no se confirma ninguno. */
export async function confirmarGrupoRegla(usuario: ActorOperacion, clave: string, datos: z.input<typeof datosComando.confirmar_grupo_regla>) {
  return await ejecutarComando(usuario, 'confirmar_grupo_regla', clave, datos) as unknown as RespuestaConfirmarGrupoRegla;
}

export type PaseCajaPendiente = {
  id: string; fecha: string; concepto: string; comentario: string | null; sentido: 'entrada' | 'salida';
  importe_centavos: string; motivo_bloqueo: string | null;
};
export type SaldoDiarioCajaAdmin = { fecha: string; saldo_centavos: string };
export type PasesCajaPendientes = {
  pendientes: PaseCajaPendiente[];
  hay_de_terceros: boolean;
  caja_admin: { cuenta_id: string; saldo_actual_centavos: string; saldos_diarios: SaldoDiarioCajaAdmin[] } | null;
};

export function listarPasesCajaPendientes(usuario: ActorOperacion, libro: string): Promise<PasesCajaPendientes> {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ resultado }] } = await sql<{ resultado: PasesCajaPendientes }>`
      select public.listar_pases_caja_pendientes(${libroId}::uuid) as resultado`.execute(tx);
    return resultado;
  }).catch((error: unknown) => traducirErrorDb(error, 'listar_pases_caja_pendientes'));
}

export type RespuestaConfirmarPaseCaja = {
  id: string; numero: number; propuesta_id: string; sentido: 'entrada' | 'salida'; fecha: string;
  importe_centavos: string; saldo_caja_admin_centavos: string;
};

export async function confirmarPaseCaja(usuario: ActorOperacion, clave: unknown, datos: unknown) {
  return await ejecutarComando(usuario, 'confirmar_pase_caja', clave, datos) as unknown as RespuestaConfirmarPaseCaja;
}

export type MovimientoFinancieroVario = {
  asiento_id: string; numero: number; fecha: string; tipo: 'pase_caja' | 'pago_socio'; sentido: 'entrada' | 'salida';
  concepto: string; importe_centavos: string;
};
export type MovimientosFinancierosVarios = {
  libro_id: string; mes: string; moneda: string; movimientos: MovimientoFinancieroVario[];
  saldo_caja_admin_fin_mes_centavos: string; tiene_movimientos_mes: boolean;
};

/** Movimientos del mes de «Movimientos financieros varios»: pases activos entre cajas y pagos de socio. */
export function listarMovimientosFinancierosVarios(
  usuario: ActorOperacion, libro: string, mes: string,
): Promise<MovimientosFinancierosVarios> {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = mes === '' ? hoyEnArgentina().slice(0, 7) : validar(mesContable, mes, 'mes');
  const inicioMes = `${periodo}-01`;
  return comoUsuario(usuario, async (tx) => {
    const registro = await tx.selectFrom('libros').select(['id', 'moneda_base']).where('id', '=', libroId).executeTakeFirst();
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows: [saldo] } = await sql<{ saldo_fin_mes: string }>`
      with cuenta as (select c.id from public.cuentas c where c.libro_id = ${libroId}::uuid and c.rol = 'caja_admin')
      select coalesce((
        select sum(r.debe - r.haber) from public.renglones r join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = (select id from cuenta) and a.libro_id = ${libroId}::uuid
          and a.fecha < (${inicioMes}::date + interval '1 month')::date
      ), 0)::text as saldo_fin_mes
    `.execute(tx);
    const { rows: movimientos } = await sql<MovimientoFinancieroVario>`
      select * from (
        select a.id::text as asiento_id, a.numero, a.fecha::text as fecha, 'pase_caja'::text as tipo,
          case when max(case when c.rol = 'caja_admin' then r.debe - r.haber end) > 0
            then 'salida' else 'entrada' end as sentido,
          a.motivo as concepto,
          abs(max(case when c.rol = 'caja_admin' then r.debe - r.haber end))::text as importe_centavos
        from public.asientos a
        join public.renglones r on r.asiento_id = a.id
        join public.cuentas c on c.id = r.cuenta_id and c.libro_id = a.libro_id
        join public.libros l on l.id = a.libro_id
        where a.libro_id = ${libroId}::uuid
          and a.fecha >= ${inicioMes}::date and a.fecha < (${inicioMes}::date + interval '1 month')::date
          and a.revierte_a is null
          and not exists (select 1 from public.asientos rv where rv.revierte_a = a.id)
          and (select count(*) from public.renglones rr where rr.asiento_id = a.id) = 2
          and c.rol in ('caja', 'caja_admin')
        group by a.id, a.numero, a.fecha, a.motivo
        having count(*) = 2 and count(distinct c.rol) = 2
        union all
        select a.id::text as asiento_id, a.numero, a.fecha::text as fecha, 'pago_socio'::text as tipo,
          'entrada'::text as sentido, a.motivo as concepto, sum(r.debe)::text as importe_centavos
        from public.asientos a
        join public.renglones r on r.asiento_id = a.id
        join public.libros l on l.id = a.libro_id
        where a.libro_id = ${libroId}::uuid
          and a.fecha >= ${inicioMes}::date and a.fecha < (${inicioMes}::date + interval '1 month')::date
          and a.revierte_a is null
          and not exists (select 1 from public.asientos rv where rv.revierte_a = a.id)
          and (select count(*) from public.renglones rr where rr.asiento_id = a.id) = 2
          and (
            exists (select 1 from public.auditoria au
              where au.sujeto_id = l.sujeto_id and au.accion = 'registrar_pago_socio'
                and au.detalle->>'libro_id' = a.libro_id::text and au.detalle->>'asiento_id' = a.id::text)
            or (not public.es_dueno(l.sujeto_id)
              and exists (select 1 from public.renglones rh join public.cuentas ch on ch.id = rh.cuenta_id
                left join public.cuentas ph on ph.id = ch.padre_id
                where rh.asiento_id = a.id and rh.haber > 0
                  and (ch.rol = 'capital' or ph.rol in ('socios', 'cuentas_particulares')))
              and exists (select 1 from public.renglones rd join public.cuentas cd on cd.id = rd.cuenta_id
                where rd.asiento_id = a.id and rd.debe > 0
                  and (cd.tipo in ('egreso', 'pasivo') or cd.rol = 'caja_admin')))
          )
        group by a.id, a.numero, a.fecha, a.motivo
      ) varios
      order by fecha desc, numero desc
    `.execute(tx);
    return {
      libro_id: libroId, mes: periodo, moneda: registro.moneda_base, movimientos,
      saldo_caja_admin_fin_mes_centavos: saldo.saldo_fin_mes, tiene_movimientos_mes: movimientos.length > 0,
    };
  });
}

/** Por qué «Mis finanzas» no coincide con el negocio. Solo lee, y solo para la persona titular. */
export function consultarDescalceEspejo(usuario: ActorOperacion, libro: string) {
  const libroId = validar(identificador, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ descalce }] } = await sql<{ descalce: DescalceEspejo }>`
      select public.consultar_descalce_espejo(${libroId}::uuid) as descalce`.execute(tx);
    return descalce;
  }).catch((error: unknown) => traducirErrorDb(error, 'corregir_descalce_espejo'));
}

export type PreviaReinicio = {
  puede: boolean;
  motivos: { codigo: 'deshabilitado' | 'mis_finanzas_de_otra_persona' | 'mes_personal_cerrado' | 'carga_a_mano' | 'cuenta_desactivada'; mensaje: string }[];
  sale_de_la_app: Record<'asientos' | 'importaciones' | 'propuestas_pendientes' | 'meses_cerrados' | 'otras_personas' | 'invitaciones_pendientes' | 'credenciales'
    | 'arqueos' | 'cuentas_propias' | 'sucursales_turnos' | 'agentes', number>;
  mis_finanzas: { asientos_a_revertir: number; propuestas_a_descartar: number };
  /** Lo que pasa a la empresa nueva en «Solo los movimientos». */
  se_conserva: Record<'cuentas' | 'reglas_activas' | 'productos' | 'terceros' | 'otras_personas', number>;
  /** Lo que en ese modo no pasa o queda sin cuenta, para mostrarlo antes de confirmar. */
  por_completar: Record<'medios_pago' | 'billeteras' | 'compra_habitual' | 'uso_mixto' | 'reglas_sin_destino' | 'reglas_desactivadas' | 'cuentas_provisorias',
    { cantidad: number; nombres: string[] }>;
  aviso_mis_finanzas: string | null;
};
/** Los ids nuevos vienen solo en «Solo los movimientos». */
export type ResultadoReinicio = {
  sujeto_id: string; modo: 'todo' | 'movimientos'; asientos_revertidos: number; propuestas_descartadas: number;
  sujeto_nuevo_id?: string; libro_nuevo_id?: string;
};

/** Qué pasaría al empezar de cero. No cambia nada. */
export function previsualizarReinicioEmpresa(usuario: ActorOperacion, sujeto: string) {
  const sujetoId = validar(identificador, sujeto, 'sujeto_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [{ previa }] } = await sql<{ previa: PreviaReinicio }>`
      select public.previsualizar_reinicio_empresa(${sujetoId}::uuid) as previa`.execute(tx);
    return previa;
  }).catch((error: unknown) => traducirErrorDb(error, 'reiniciar_empresa'));
}

export function reiniciarEmpresa(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  return ejecutarComando(usuario, 'reiniciar_empresa', clave, entrada) as unknown as Promise<ResultadoReinicio>;
}

function avisoNodoMapaSinCuenta(
  n: { canal: string; nombre: string; codigo_sin_resolver: string },
  libroAbierto: boolean,
) {
  const base = `El nodo "${n.nombre}" del canal ${n.canal} quedó sin cuenta al migrar el mapa (código anterior ${n.codigo_sin_resolver}). Volvé a guardar el mapa de cobro.`;
  return libroAbierto
    ? `${base} La cuenta vieja puede tener saldo: revisala antes de usar la nueva.`
    : base;
}

export function consultarPendientesCierre(usuario: ActorOperacion, libro: string, mes: string) {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  return comoUsuario(usuario, async (tx) => {
    const consulta = await sql<{ resumen: {
      estado: string; libro_id: string; mes: string; resultado_control: string | null;
      primer_mes_anterior_pendiente: string | null; propuestas_pendientes: number; faltantes: string[];
    }; caminos: CaminoCobro[] | null; falta_stock: boolean; medios_pendientes: string[]; costos_fudo_pendientes: number;
      libro_abierto: boolean;
      nodos_mapa_sin_cuenta: { canal: string; nombre: string; codigo_sin_resolver: string }[];
      cuentas_ambiguas_saldo: { codigo: string; nombre: string }[];
      billeteras_delivery_base: { billetera: string; codigo: string }[];
      tiene_mp: boolean }>`
      select public.consultar_pendientes_cierre(${libroId}::uuid, ${`${periodo}-01`}::date) as resumen,
        (select caminos from public.mapas_cobro where libro_id = ${libroId}::uuid) as caminos,
        exists (select 1 from public.stock_inicial s join public.libros l on l.id = s.libro_id
          where s.libro_id = ${libroId}::uuid and s.modo = 'despues'
            and date_trunc('month', l.fecha_arranque::timestamp)::date = ${`${periodo}-01`}::date) as falta_stock,
        coalesce((select array_agg(mp.nombre order by mp.nombre_normalizado)
          from public.medios_pago mp where mp.libro_id = ${libroId}::uuid and mp.estado = 'pendiente'), '{}'::text[]) as medios_pendientes,
        (select count(*)::int from public.costos_fudo_pendientes
          where libro_id = ${libroId}::uuid and fecha >= ${`${periodo}-01`}::date
            and fecha < ${`${periodo}-01`}::date + interval '1 month') as costos_fudo_pendientes,
        exists (select 1 from public.aperturas a where a.libro_id = ${libroId}::uuid) as libro_abierto,
        coalesce((select jsonb_agg(jsonb_build_object(
            'canal', n.canal, 'nombre', n.nombre, 'codigo_sin_resolver', n.codigo_sin_resolver)
            order by n.canal, n.orden)
          from public.mapas_cobro_nodos n
          where n.libro_id = ${libroId}::uuid and n.codigo_sin_resolver is not null), '[]'::jsonb) as nodos_mapa_sin_cuenta,
        coalesce((select jsonb_agg(jsonb_build_object('codigo', c.codigo, 'nombre', c.nombre) order by c.codigo)
          from public.cuentas_qr_ambiguas qa
          join public.cuentas c on c.id = qa.cuenta_id
          where qa.libro_id = ${libroId}::uuid
            and coalesce((select sum(r.debe - r.haber) from public.renglones r where r.cuenta_id = qa.cuenta_id), 0) <> 0),
          '[]'::jsonb) as cuentas_ambiguas_saldo,
        coalesce((select jsonb_agg(jsonb_build_object('billetera', b.nombre, 'codigo', c.codigo) order by b.nombre)
          from public.billeteras_mp b
          join public.cuentas c on c.id = b.cuenta_acreditar_id
          where b.libro_id = ${libroId}::uuid and c.es_base and c.tipo_cuenta = 'plataforma_delivery'),
          '[]'::jsonb) as billeteras_delivery_base,
        (exists (select 1 from public.billeteras_mp b where b.libro_id = ${libroId}::uuid)
          or exists (select 1 from public.movimientos_mp m where m.libro_id = ${libroId}::uuid)) as tiene_mp
    `.execute(tx);
    const {
      resumen, caminos, falta_stock, medios_pendientes, costos_fudo_pendientes,
      libro_abierto, nodos_mapa_sin_cuenta, cuentas_ambiguas_saldo, billeteras_delivery_base, tiene_mp,
    } = consulta.rows[0];
    const faltantes = [...resumen.faltantes];
    if (falta_stock) faltantes.push(pendienteStock.codigo);
    if (costos_fudo_pendientes > 0) faltantes.push('costos_fudo_sin_resolver');
    const tieneMediosPendientes = medios_pendientes.length > 0 && resumen.estado !== 'cerrado';
    if (tieneMediosPendientes) faltantes.push('medios_pago_sin_asignar');
    if (nodos_mapa_sin_cuenta.length > 0) faltantes.push('mapa_cobro_cuentas_sin_resolver');
    const avisosMapa = [
      ...nodos_mapa_sin_cuenta.map((n) => avisoNodoMapaSinCuenta(n, libro_abierto)),
      ...cuentas_ambiguas_saldo
        .filter((c) => !nodos_mapa_sin_cuenta.some((n) => n.codigo_sin_resolver === c.codigo))
        .map((c) => `La cuenta vieja ${c.codigo} («${c.nombre}») todavía tiene saldo: revisala antes de usar la nueva.`),
      ...billeteras_delivery_base.map((b) =>
        `La billetera «${b.billetera}» apunta a la cuenta base de delivery ${b.codigo}: actualizala a una subcuenta de pasarela.`),
    ];
    return {
      ...resumen,
      faltantes,
      ...(falta_stock ? { stock_inicial_pendiente: pendienteStock.texto } : {}),
      ...(tieneMediosPendientes ? {
        medios_pago_pendientes: medios_pendientes,
        control_medios_pago: 'esperando' as const,
      } : {}),
      ...(costos_fudo_pendientes > 0 ? {
        costos_fudo_pendientes, control_costos_fudo: 'esperando' as const,
      } : {}),
      ...(nodos_mapa_sin_cuenta.length > 0 ? { mapa_cobro_sin_cuenta: nodos_mapa_sin_cuenta } : {}),
      ...(avisosMapa.length > 0 ? { avisos_mapa_cobro: avisosMapa } : {}),
      ...(tiene_mp ? { aviso_mp_r1: 'MP sin liquidaciones hasta R2' } : {}),
      ...tableroDelMapa(caminos),
    };
  }).catch((error: unknown) => traducirErrorDb(error, 'preparar_cierre'));
}

// Porcentaje con coma decimal (hasta dos decimales) → centésimos de punto, sin flotantes: "33,33" → 3333.
export function centesimosDePorcentaje(texto: string) {
  const [enteros, decimales = ''] = texto.split(',');
  return BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, '0'));
}

export function responderNegocio(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { socios, ...datos } = validar(respuestaNegocio, entrada);
  return ejecutarComando(usuario, 'responder_negocio', idempotencia, {
    ...datos,
    ...(socios ? { socios: socios.map(({ porcentaje, ...socio }, indice) => {
      const centesimos = centesimosDePorcentaje(porcentaje);
      if (centesimos < 1n || centesimos > 10000n) {
        throw new ErrorOperacion('entrada', `socios[${indice}].porcentaje: tiene que ser mayor que 0 y hasta 100 %.`);
      }
      return { ...socio, porcentaje_centesimos: parseInt(centesimos.toString(), 10) };
    }) } : {}),
  });
}

const avisoArca = 'Traer de ARCA todavía no está disponible: cargá los datos fiscales a mano.';

// El cuestionario del usuario, con lo que ya creó y lo que le falta. Solo lo ve quien lo responde.
export function consultarCuestionario(usuario: ActorOperacion) {
  const fecha = hoyEnArgentina();
  return comoUsuario(usuario, async (tx) => {
    const { rows: [cuestionario] } = await sql<{
      nombre: string | null; profesionales: unknown[]; finanzas: Record<string, unknown> | null;
      negocio: Record<string, unknown> | null; sujeto_id: string | null;
    }>`select nombre, profesionales, finanzas, negocio, sujeto_id from public.cuestionarios`.execute(tx);
    const { rows: [personal] } = await sql<{ id: string; libro_id: string }>`
      select s.id, l.id as libro_id from public.sujetos s join public.libros l on l.sujeto_id = s.id
      where s.clase = 'personal' and s.titular_id = auth.uid()`.execute(tx);
    const base = { arca: { disponible: false, aviso: avisoArca }, personal: personal ?? null };
    if (!cuestionario) return { ...base, nombre: null, profesionales: [], finanzas: null, negocio: null, sujeto: null, pendientes: [] };
    if (!cuestionario.sujeto_id) {
      const siguiente = !cuestionario.nombre ? 'vos' : !cuestionario.finanzas ? 'finanzas' : 'negocio';
      return { ...base, ...cuestionario, sujeto: null, siguiente_paso: cuestionario.negocio ? null : siguiente, pendientes: [] };
    }
    const { rows: [sujeto] } = await sql<{
      id: string; nombre: string; contribuyente_id: string; forma: string | null; tipo_negocio: string | null; titular: string | null;
      cuit: string | null; razon_social: string | null; regimen_iibb: string | null; cierre_ejercicio: string | null;
      libro_id: string; fecha_arranque: string; semaforo_monotributo: boolean; condicion: string | null; categoria: string | null; actividad: string | null;
      situacion_fiscal: 'declarada' | 'no_inscripto' | 'despues'; sin_inscripcion_previa: boolean;
      invitaciones_pendientes: number; socios: unknown[]; personas_que_retiran: unknown[]; uso_mixto: unknown[];
      estructura_guardada: boolean; falta_stock: boolean;
    }>`
      select s.id, s.nombre, s.contribuyente_id, t.forma, s.tipo_negocio, t.titular, s.cuit, t.razon_social, t.regimen_iibb,
        t.cierre_ejercicio, l.id as libro_id, l.fecha_arranque::text as fecha_arranque, t.semaforo_monotributo,
        t.situacion_fiscal, l.sin_inscripcion_previa,
        c.condicion, c.categoria, c.actividad, e.estructura is not null as estructura_guardada,
        exists (select 1 from public.stock_inicial si where si.libro_id = l.id and si.modo = 'despues') as falta_stock,
        (select count(*)::int from public.invitaciones i where i.sujeto_id = s.id and i.enviada_en is null) as invitaciones_pendientes,
        coalesce((select jsonb_agg(jsonb_build_object('nombre', x.nombre, 'cuit', x.cuit,
          'porcentaje_centesimos', x.porcentaje_centesimos) order by x.orden) from public.socios x
          where x.contribuyente_id = s.contribuyente_id), '[]') as socios,
        coalesce((select jsonb_agg(jsonb_build_object('nombre', b.nombre) order by b.orden)
          from public.beneficiarios_retiros b where b.sujeto_id = s.id and b.orden > 0), '[]') as personas_que_retiran,
        coalesce((select jsonb_agg(jsonb_build_object('tipo', u.tipo, 'nombre', u.nombre) order by u.orden)
          from public.cuentas_uso_mixto u where u.sujeto_id = s.id), '[]') as uso_mixto
      from public.sujetos s
        join public.contribuyentes t on t.id = s.contribuyente_id
        join public.libros l on l.sujeto_id = s.id
        left join public.estructuras_negocio e on e.sujeto_id = s.id
        left join public.condiciones_fiscales c on c.contribuyente_id = s.contribuyente_id
          and c.desde <= ${fecha}::date and (c.hasta is null or ${fecha}::date < c.hasta)
      where s.id = ${cuestionario.sujeto_id}::uuid
    `.execute(tx);
    if (!sujeto) throw new ErrorOperacion('no_encontrado', 'No se encontró el sujeto.');
    const avisoStock = (await sql<{ aviso: boolean }>`select exists (
      select 1 from public.condiciones_fiscales f
        join public.aperturas a on a.libro_id = ${sujeto.libro_id}::uuid
        join public.stock_inicial si on si.libro_id = a.libro_id
      where f.contribuyente_id = ${sujeto.contribuyente_id}::uuid
        and f.condicion = 'responsable_inscripto'
        and f.desde <= ${sujeto.fecha_arranque}::date
        and (f.hasta is null or f.hasta > ${sujeto.fecha_arranque}::date)
        and si.modo in ('detalle', 'total')
        and si.criterio_valuacion = 'ultimo_costo_con_iva' and coalesce(si.total_centavos, 0) > 0
    ) as aviso`.execute(tx)).rows[0].aviso;
    const pendientes = [
      ...(sujeto.situacion_fiscal !== 'declarada' || !sujeto.cuit
        ? [{ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' }] : []),
      ...(sujeto.falta_stock ? [pendienteStock] : []),
      ...(sujeto.invitaciones_pendientes ? [{
        codigo: 'invitaciones', texto: 'La invitación a tu profesional sale cuando abras el libro',
      }] : []),
    ];
    const avisos = [
      ...(sujeto.situacion_fiscal === 'no_inscripto'
        ? ['Anotamos que todavía no estás inscripto. Podés seguir: registramos compras y ventas por el total. Cuando te inscribas, cargá tu condición y desde cuándo rige. Tu contador te puede orientar.']
        : sujeto.situacion_fiscal === 'despues'
          ? ['Falta tu condición fiscal. Mientras tanto registramos por el total y sin cuentas de IVA. Completala cuando quieras.'] : []),
      ...(sujeto.tipo_negocio && sujeto.tipo_negocio !== 'gastronomia'
        ? ['Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.'] : []),
      ...(sujeto.condicion === 'responsable_inscripto'
        ? ['Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible.'] : []),
      ...(avisoStock
        ? ['Tu stock inicial se cargó por el total pagado. Como responsable inscripto puede corresponder otro valor: revisalo con tu contador. No lo cambiamos solo.'] : []),
      ...(sujeto.personas_que_retiran.length ? ['Si comparten el resultado del negocio, consultá con tu contador la figura.'] : []),
    ];
    const { rows: otros_negocios } = await sql<{
      sujeto_id: string; nombre: string; libro_id: string; siguiente_paso: 'negocio' | 'estructura' | null;
    }>`
      select s.id as sujeto_id, s.nombre, l.id as libro_id,
        case when not e.negocio_configurado then 'negocio' when e.estructura is null then 'estructura' end as siguiente_paso
      from public.estructuras_negocio e join public.sujetos s on s.id = e.sujeto_id
      join public.libros l on l.sujeto_id = s.id
      where s.id <> ${cuestionario.sujeto_id}::uuid and public.es_dueno(s.id)
      order by s.nombre, s.id
    `.execute(tx);
    return { ...base, ...cuestionario, sujeto, siguiente_paso: sujeto.estructura_guardada ? null : 'estructura',
      pendientes, avisos, otros_negocios };
  });
}


export function consultarEstructura(usuario: ActorOperacion, id: string) {
  const sujetoId = validar(identificador, id, 'sujeto_id');
  const fecha = hoyEnArgentina();
  return comoUsuario(usuario, async (tx) => {
    const { rows: [negocio] } = await sql<{
      nombre: string; libro_id: string; estructura: Estructura | null; negocio_configurado: boolean | null;
      condicion: string | null; mixtas: { tipo: 'banco' | 'billetera' | 'tarjeta'; nombre: string }[];
    }>`
      select s.nombre, l.id as libro_id, e.estructura, e.negocio_configurado, c.condicion,
        coalesce((select jsonb_agg(jsonb_build_object('tipo', u.tipo, 'nombre', u.nombre) order by u.orden)
          from public.cuentas_uso_mixto u where u.sujeto_id = s.id), '[]') as mixtas
      from public.sujetos s join public.libros l on l.sujeto_id = s.id
      left join public.estructuras_negocio e on e.sujeto_id = s.id
      left join public.condiciones_fiscales c on c.contribuyente_id = s.contribuyente_id
        and c.desde <= ${fecha}::date and (c.hasta is null or c.hasta > ${fecha}::date)
      where s.id = ${sujetoId}::uuid and s.clase = 'negocio'
    `.execute(tx);
    if (!negocio) throw new ErrorOperacion('no_encontrado', 'No se encontró el negocio.');

    const { mixtas, condicion, estructura, negocio_configurado, ...identidad } = negocio;
    const avisos: string[] = [];
    const cantidad = estructura?.locales.cantidad ?? 0;
    if (cantidad > 1) avisos.push('Anotamos tus locales. El reparto por local llega después.');
    if (cantidad > 3 && condicion === 'monotributo') {
      avisos.push('Tenés más de tres locales. Consultá con tu contador el tope de unidades de explotación del monotributo.');
    }
    return {
      sujeto_id: sujetoId,
      ...identidad,
      estructura,
      siguiente_paso: negocio_configurado === false ? 'negocio' : estructura ? null : 'estructura',
      catalogo: catalogoEstructura,
      cuentas: cuentasDeLaEstructura(estructura, mixtas),
      fuente_ventas: estructura && (estructura.punto_venta === 'fudo' ? 'fudo' : 'venta_manual'),
      ecommerce_anotado: estructura?.ecommerce ?? [],
      canales_del_mapa: { cobros: estructura?.cobros ?? [], delivery: estructura?.delivery.filter((app) => app !== 'glovo') ?? [] },
      delivery_anotado: estructura?.delivery.filter((app) => app === 'glovo') ?? [],
      avisos,
    };
  });
}


export const SQL_CONSULTA_MAPA_COBRO = `
      select l.id as libro_id,
        case when m.libro_id is null then null else coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'canal', cam.elem->>'canal',
              'nombre', cam.elem->>'nombre',
              'nodos', coalesce((
                select jsonb_agg(
                  jsonb_build_object(
                    'nombre', n.nombre,
                    'cuenta_id', n.cuenta_id,
                    'cuenta_codigo', c.codigo,
                    'cuenta_nombre', c.nombre
                  )
                  order by n.orden
                )
                from public.mapas_cobro_nodos n
                left join public.cuentas c on c.id = n.cuenta_id
                where n.libro_id = m.libro_id and n.canal = cam.elem->>'canal'
              ), '[]'::jsonb),
              'flechas', coalesce(cam.elem->'flechas', '[]'::jsonb)
            )
            order by cam.orden
          )
          from jsonb_array_elements(m.caminos) with ordinality as cam(elem, orden)
        ), '[]'::jsonb) end as caminos,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'canal', n.canal, 'nombre', n.nombre, 'codigo_sin_resolver', n.codigo_sin_resolver)
            order by n.canal, n.orden)
          from public.mapas_cobro_nodos n
          where n.libro_id = l.id and n.codigo_sin_resolver is not null
        ), '[]'::jsonb) as nodos_sin_cuenta,
        exists (select 1 from public.aperturas a where a.libro_id = l.id) as libro_abierto,
        coalesce((
          select jsonb_agg(jsonb_build_object('codigo', c.codigo, 'nombre', c.nombre) order by c.codigo)
          from public.cuentas_qr_ambiguas qa
          join public.cuentas c on c.id = qa.cuenta_id
          where qa.libro_id = l.id
            and coalesce((select sum(r.debe - r.haber) from public.renglones r where r.cuenta_id = qa.cuenta_id), 0) <> 0
        ), '[]'::jsonb) as cuentas_ambiguas_saldo,
        coalesce((
          select jsonb_agg(jsonb_build_object('billetera', b.nombre, 'codigo', c.codigo) order by b.nombre)
          from public.billeteras_mp b
          join public.cuentas c on c.id = b.cuenta_acreditar_id
          where b.libro_id = l.id and c.es_base and c.tipo_cuenta = 'plataforma_delivery'
        ), '[]'::jsonb) as billeteras_delivery_base
      from public.libros l
      left join public.mapas_cobro m on m.libro_id = l.id
      where l.id = `;

export function consultarMapaCobro(usuario: ActorOperacion, id: string) {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [vista] } = await sql<{
      libro_id: string;
      caminos: CaminoCobro[] | null;
      nodos_sin_cuenta: { canal: string; nombre: string; codigo_sin_resolver: string }[];
      libro_abierto: boolean;
      cuentas_ambiguas_saldo: { codigo: string; nombre: string }[];
      billeteras_delivery_base: { billetera: string; codigo: string }[];
    }>`${sql.raw(SQL_CONSULTA_MAPA_COBRO)}${libroId}::uuid`.execute(tx);
    if (!vista) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const avisos = [
      ...vista.nodos_sin_cuenta.map((n) => avisoNodoMapaSinCuenta(n, vista.libro_abierto)),
      ...vista.cuentas_ambiguas_saldo
        .filter((c) => !vista.nodos_sin_cuenta.some((n) => n.codigo_sin_resolver === c.codigo))
        .map((c) => `La cuenta vieja ${c.codigo} («${c.nombre}») todavía tiene saldo: revisala antes de usar la nueva.`),
      ...vista.billeteras_delivery_base.map((b) =>
        `La billetera «${b.billetera}» apunta a la cuenta base de delivery ${b.codigo}: actualizala a una subcuenta de pasarela.`),
    ];
    return {
      libro_id: vista.libro_id,
      caminos: vista.caminos ?? [],
      ...tableroDelMapa(vista.caminos),
      ...(avisos.length > 0 ? { avisos } : {}),
    };
  });
}

export function importarMovimientosMp(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(z.strictObject({
    libro_id: identificador,
    billetera_id: identificador,
    nombre_archivo: z.string().trim().min(1).max(200),
    contenido: z.string().min(1).max(5_000_000),
  }), entrada);
  let reporte: ReturnType<typeof leerReporteMovimientosMp>;
  try {
    reporte = leerReporteMovimientosMp(pedido.contenido);
  } catch (error) {
    if (error instanceof ErrorDeFormato) throw new ErrorOperacion('entrada', error.message);
    throw error;
  }
  const { resumen, movimientos } = reporte;
  if (movimientos.length === 0) throw new ErrorOperacion('entrada', 'El reporte de Mercado Pago no trae movimientos.');
  return ejecutarComando(usuario, 'importar_movimientos_mp', idempotencia, {
    libro_id: pedido.libro_id,
    billetera_id: pedido.billetera_id,
    nombre_archivo: pedido.nombre_archivo,
    huella: createHash('sha256').update(pedido.contenido, 'utf8').digest('hex'),
    ...(resumen ? {
      resumen: {
        saldo_inicial_centavos: resumen.saldoInicialCentavos.toString(), creditos_centavos: resumen.creditosCentavos.toString(),
        debitos_centavos: resumen.debitosCentavos.toString(), saldo_final_centavos: resumen.saldoFinalCentavos.toString(),
      },
    } : {}),
    filas: movimientos.map((f) => ({
      linea: f.linea,
      fecha: f.fecha,
      tipo_transaccion: f.tipoTransaccion,
      operacion_mp_id: f.operacionMpId,
      contraparte: f.contraparte,
      monto_neto_centavos: f.montoNetoCentavos.toString(),
      saldo_centavos: f.saldoCentavos === null ? null : f.saldoCentavos.toString(),
    })),
  });
}

export function listarMovimientosMp(usuario: ActorOperacion, id: string) {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const resultado = await sql<Record<string, unknown>>`
      select id, billetera_mp_id, importacion_id, operacion_mp_id, fecha::text as fecha,
        tipo_transaccion, contraparte, monto_neto_centavos::text as monto_neto_centavos,
        saldo_centavos::text as saldo_centavos, estado_r1, par_traspaso_id, propuesta_id, aviso,
        linea, condicion, venta_pasarela_id
      from public.movimientos_mp
      where libro_id = ${libroId}::uuid
      order by fecha, id
    `.execute(tx);
    return resultado.rows;
  });
}

export type LotePropinasMp = Readonly<{
  elegibles: {
    propuesta_id: string; movimiento_id: string; operacion_mp_id: string; fecha: string;
    importe_centavos: string; concepto: string; contrapartida_id: string; venta_pasarela_id: string;
  }[];
  cantidad: number;
  total_centavos: string;
  fuera: {
    propuesta_id: string | null; movimiento_id: string; operacion_mp_id: string; fecha: string;
    importe_centavos: string; motivo: string;
  }[];
  huella: string;
}>;

export function consultarLotePropinasMp(usuario: ActorOperacion, id: string): Promise<LotePropinasMp> {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const resultado = await sql<{ lote: LotePropinasMp }>`
      select public.consultar_lote_propinas_mp(${libroId}::uuid) as lote
    `.execute(tx);
    return resultado.rows[0].lote;
  }).catch((error) => {
    if (error instanceof Error && 'code' in error && error.code === 'P0002') {
      throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    }
    throw error;
  });
}

// R1-B2 (#84): reporte de ventas de MP como gestor de cobros. Alimenta el aviso de desvío y propone comisiones y devoluciones (#354).
export function importarVentasMp(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(z.strictObject({
    libro_id: identificador,
    billetera_id: identificador,
    nombre_archivo: z.string().trim().min(1).max(200),
    contenido: z.string().min(1).max(5_000_000),
  }), entrada);
  let pagos: ReturnType<typeof leerVentasMp>;
  try {
    pagos = leerVentasMp(pedido.contenido);
  } catch (error) {
    if (error instanceof ErrorDeFormato) throw new ErrorOperacion('entrada', error.message);
    throw error;
  }
  const texto = (valor: bigint | null) => (valor === null ? null : valor.toString());
  return ejecutarComando(usuario, 'importar_ventas_mp', idempotencia, {
    libro_id: pedido.libro_id,
    billetera_id: pedido.billetera_id,
    nombre_archivo: pedido.nombre_archivo,
    huella: createHash('sha256').update(pedido.contenido, 'utf8').digest('hex'),
    filas: pagos.map((p) => ({
      linea: p.linea,
      operacion_id: p.operacionId,
      creada_en: p.creadaEn,
      aprobada_en: p.aprobadaEn,
      liberada_en: p.liberadaEn,
      estado: p.estado,
      tipo_operacion: p.tipoOperacion,
      bruto_centavos: p.brutoCentavos.toString(),
      comision_centavos: texto(p.comisionMpCentavos),
      financiacion_centavos: texto(p.financiacionCentavos),
      neto_centavos: texto(p.netoCentavos),
      devuelto_centavos: texto(p.devueltoCentavos),
      contracargo_id: p.contracargoId,
      tipo_pago: p.tipoPago,
      sub_unidad: p.subUnidad,
      local_id: p.localId,
      caja_id: p.cajaId,
      marketplace: p.marketplace,
      marketplace_fee_centavos: texto(p.comisionMarketplaceCentavos),
      shipping_cost_centavos: texto(p.envioCentavos),
      coupon_fee_centavos: texto(p.cuponCentavos),
    })),
  });
}

export function listarVentasMp(usuario: ActorOperacion, id: string) {
  const libroId = validar(identificador, id, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const libro = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!libro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const resultado = await sql<Record<string, unknown>>`
      select id, pasarela, billetera_mp_id, importacion_id, actualizada_por_importacion_id, operacion_id,
        to_char(creada_en at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') as dia,
        creada_en, aprobada_en, liberada_en, estado, tipo_operacion,
        bruto_centavos::text as bruto_centavos, comision_centavos::text as comision_centavos,
        financiacion_centavos::text as financiacion_centavos, neto_centavos::text as neto_centavos,
        devuelto_centavos::text as devuelto_centavos, contracargo_id, tipo_pago, sub_unidad, local_id, caja_id,
        marketplace, marketplace_fee_centavos::text as marketplace_fee_centavos, shipping_cost_centavos::text as shipping_cost_centavos,
        coupon_fee_centavos::text as coupon_fee_centavos, cuadra_identidad
      from public.ventas_pasarela
      where libro_id = ${libroId}::uuid
      order by creada_en, operacion_id
    `.execute(tx);
    return resultado.rows;
  });
}

// Tolerancia en pesos («500» o «500,50»); se guarda en centavos. 0 es válido (es el valor por defecto).
function centavosDeTolerancia(valor: unknown) {
  const texto = validar(z.string().trim().max(24), valor, 'tolerancia_pesos');
  const partes = /^(\d{1,15})(?:,(\d{1,2}))?$/.exec(texto.replace(/^\$\s*/, ''));
  if (!partes) {
    throw new ErrorOperacion('entrada', 'tolerancia_pesos: indicá un importe en pesos, 0 o mayor, con coma decimal (por ejemplo «500» o «500,50»).');
  }
  return (BigInt(partes[1]) * 100n + BigInt((partes[2] ?? '').padEnd(2, '0'))).toString();
}

export function fijarToleranciaDesvioMp(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(z.strictObject({ libro_id: identificador, tolerancia_pesos: z.string() }), entrada);
  return ejecutarComando(usuario, 'fijar_tolerancia_desvio_mp', idempotencia, {
    libro_id: pedido.libro_id, tolerancia_centavos: centavosDeTolerancia(pedido.tolerancia_pesos),
  });
}

type DetalleDesvioMp = Record<string, unknown> & { propinas_mp_centavos: string };

export type AvisoDesvioMp = {
  fecha: string; billetera_id: string; billetera: string; canal: string; resultado: string; mensaje: string; monto_centavos: string;
  detalle: DetalleDesvioMp;
};

export function consultarDesvioMp(usuario: ActorOperacion, libro: string, mes: string, billetera?: string | null) {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  const billeteraId = billetera === undefined || billetera === null || billetera === ''
    ? null : validar(identificador, billetera, 'billetera_id');
  return comoUsuario(usuario, async (tx) => {
    const consulta = await sql<{ desvio: {
      libro_id: string; mes: string; tolerancia_centavos: string; avisos: AvisoDesvioMp[];
      sin_aviso: { fecha: string; billetera_id: string; billetera: string; canal: string; detalle: DetalleDesvioMp }[];
    } }>`
      select public.consultar_desvio_mp(${libroId}::uuid, ${`${periodo}-01`}::date, ${billeteraId}::uuid) as desvio
    `.execute(tx);
    return consulta.rows[0].desvio;
  }).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'P0002') {
      throw new ErrorOperacion('no_encontrado', 'No se encontró el libro o la billetera.');
    }
    return traducirErrorDb(error);
  });
}

export type LoteResumenesFudo = {
  mes: string;
  elegibles: string[];
  observados: string[];
};

function errorDeLote(error: unknown): never {
  if (error instanceof Error && 'code' in error && error.code === 'P0002') {
    throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
  }
  return traducirErrorDb(error);
}

export type AlcanceLoteFudo = LoteResumenesFudo & {
  propuestas: number; neto_centavos: string; huella: string; propuestas_fuera: number; dias_fuera: number;
};

/** Qué abarca hoy el lote del mes y cuánto queda fuera de las propuestas que la persona tiene a la vista. */
export function consultarAlcanceLoteFudo(
  usuario: ActorOperacion, libro: string, mes: string, visibles: string[] = [],
): Promise<AlcanceLoteFudo> {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  const aLaVista = JSON.stringify(validar(z.array(identificador), visibles, 'visibles'));
  return comoUsuario(usuario, async (tx) => {
    // Mismas filas y mismo signo que confirmar_resumen_ventas_fudo, solo para los días elegibles.
    const consulta = await sql<{ lote: LoteResumenesFudo } & Omit<AlcanceLoteFudo, keyof LoteResumenesFudo>>`
      with lote as materialized (
        select public.consultar_resumenes_ventas_fudo_lote(${libroId}::uuid, ${`${periodo}-01`}::date) as lote
      ),
      alcanzadas as (
        select p.id, p.fecha, case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end as neto,
          p.id::text not in (select jsonb_array_elements_text(${aLaVista}::text::jsonb)) as fuera
        from public.propuestas p
        where p.libro_id = ${libroId}::uuid and p.fudo_tipo in ('venta', 'anulacion')
          and p.asiento_id is null and not p.descartada
          and p.fecha in (select jsonb_array_elements_text(lote->'elegibles')::date from lote)
      )
      select (select lote from lote) as lote, count(*)::int as propuestas, coalesce(sum(neto), 0)::text as neto_centavos,
        (select public.huella_resumenes_ventas_fudo_lote(${libroId}::uuid, lote->'elegibles') from lote) as huella,
        (count(*) filter (where fuera))::int as propuestas_fuera,
        (count(distinct fecha) filter (where fuera))::int as dias_fuera
      from alcanzadas
    `.execute(tx);
    const { lote, ...alcance } = consulta.rows[0];
    return { ...lote, ...alcance };
  }).catch(errorDeLote);
}

type MotivoFrenoFudo = 'medio_sin_asignar' | 'propina_sin_revisar' | 'cliente_sin_elegir' | 'venta_en_revision' | 'desvio_mp';
type TotalMedioFudo = {
  medio_pago_id: string | null; medio: string | null; cuenta_id: string | null; cuenta: string | null; total_centavos: string;
};
export type AlcanceDiasFudo = {
  mes: string;
  dias: { fecha: string; ventas: number; en_revision: number; en_revision_centavos: string;
    desvios: { billetera_id: string; billetera: string; canal: 'mp' | 'delivery'; diferencia_centavos: string }[]; total_centavos: string; propinas_centavos: string;
    medios: TotalMedioFudo[]; listo: boolean; motivos: MotivoFrenoFudo[]; genera_asiento: boolean }[];
  conjunto: { dias: number; ventas: number; asientos: number; total_centavos: string; propinas_centavos: string;
    medios: TotalMedioFudo[]; canales: { canal: 'salon' | 'delivery' | null; total_centavos: string }[] };
  huella: string;
};

/** Ventas de Fudo pendientes por día, con sus motivos de freno, y los totales y la huella de los días pedidos (sin días, el mes).
 * Lee la función SQL `consultar_alcance_lote_fudo`; `consultarAlcanceLoteFudo`, en cambio, es la del lote del mes entero. */
export function consultarAlcanceDiasFudo(
  usuario: ActorOperacion, libro: string, mes: string, dias?: string[],
): Promise<AlcanceDiasFudo> {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = validar(mesContable, mes, 'mes');
  const elegidos = dias === undefined ? null : `{${validar(diasElegidos, dias, 'dias').join(',')}}`;
  return comoUsuario(usuario, async (tx) => (await sql<{ alcance: AlcanceDiasFudo }>`
    select public.consultar_alcance_lote_fudo(${libroId}::uuid, ${`${periodo}-01`}::date, ${elegidos}::text::date[]) as alcance
  `.execute(tx)).rows[0].alcance).catch(errorDeLote);
}

export type PropinasFudo = {
  cantidad: number; propinas_centavos: string; huella: string;
  ventas: { id: string; fecha: string; linea: number; concepto: string; importe_centavos: string; propina_centavos: string }[];
};

/** Propinas de Fudo cobradas por Mercado Pago que se pueden responder juntas; con `ventas`, solo esas y la huella para `resolver_propinas_mp`. */
export function consultarPropinasFudo(usuario: ActorOperacion, libro: string, ventas?: string[]): Promise<PropinasFudo> {
  const libroId = validar(identificador, libro, 'libro_id');
  const elegidas = ventas === undefined ? null : `{${validar(z.array(identificador).min(1).max(500), ventas, 'ventas').join(',')}}`;
  return comoUsuario(usuario, async (tx) => (await sql<{ propinas: PropinasFudo }>`
    select public.consultar_propinas_fudo(${libroId}::uuid, ${elegidas}::text::uuid[]) as propinas
  `.execute(tx)).rows[0].propinas).catch(errorDeLote);
}

const propuestasParaPropina = z.array(identificador).max(500, 'indicá hasta 500 propuestas');

/** Cuáles de las propuestas del libro tienen una propina sin revisar que frena la venta, según la regla única de la base. */
export function consultarPropinasFudoQueFrenan(usuario: ActorOperacion, libro: string, propuestas: string[]): Promise<string[]> {
  const libroId = validar(identificador, libro, 'libro_id');
  const ids = validar(propuestasParaPropina, propuestas, 'propuestas');
  const arreglo = `{${ids.join(',')}}`;
  return comoUsuario(usuario, async (tx) => (await sql<{ frenan: string[] }>`
    select public.consultar_propinas_fudo_que_frenan(${libroId}::uuid, ${arreglo}::uuid[]) as frenan
  `.execute(tx)).rows[0].frenan).catch(errorDeLote);
}

// Una venta de Fudo como se muestra: el signo, la hora guardada (Fudo trae solo la hora) y si la propina frena, siempre desde la base.
const ventasFudoPendientes = (libro: string, desde: string, hasta: ReturnType<typeof sql>) => sql`
  ventas as materialized (
    select p.id, p.fecha, p.linea, p.fudo_venta_id, coalesce(p.requiere_ia, false) as en_revision, m.nombre as medio, m.estado as medio_estado,
      case when m.tipo_destino = 'cuenta' then m.cuenta_id end as cuenta_id,
      m.tipo_destino = 'cuenta_corriente_clientes' and p.cliente_cuenta_id is null as falta_cliente,
      case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end as neto,
      coalesce(p.fudo_propina, 0) as propina, coalesce((p.fudo_detalle->>'propina_fudo_revisada')::boolean, false) as revisada,
      case when p.fudo_detalle->>'hora_venta' ~ '^([01]?[0-9]|2[0-3])$' then (p.fudo_detalle->>'hora_venta')::int end as hora
    from public.propuestas p left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p.libro_id
    where p.libro_id = ${libro}::uuid and p.fecha >= ${desde}::date and p.fecha < ${hasta}
      and p.fudo_tipo in ('venta', 'anulacion') and p.asiento_id is null and not p.descartada
  ),
  frenan as materialized (
    select unnest(public.consultar_propinas_fudo_que_frenan(${libro}::uuid, t.ids)) as id
    from (select array_agg(n.id) as ids from (
      select id, (row_number() over (order by id) - 1) / 500 as tanda from ventas where propina > 0 and not revisada
    ) n group by n.tanda) t
  )`;

export type VentaDiaFudo = {
  id: string; hora: number | null; venta: string | null; medio: string | null; importe_centavos: string; propina_centavos: string;
  propina: 'sin_propina' | 'revisada' | 'frena' | 'informada'; en_revision: boolean;
};

/** Las ventas pendientes de un día de Fudo, de a una página, y aparte las propuestas que se resuelven de a una (hasta 50, con el total). */
export function consultarVentasDiaFudo(usuario: ActorOperacion, libro: string, fecha: string, pagina?: unknown) {
  const libroId = validar(identificador, libro, 'libro_id');
  const dia = validar(z.iso.date(), fecha, 'fecha');
  return comoUsuario(usuario, async (tx) => {
    const visible = await tx.selectFrom('libros').select('id').where('id', '=', libroId).executeTakeFirst();
    if (!visible) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    const { rows: [fila] } = await sql<{ ventas: VentaDiaFudo[]; a_resolver: FilaPropuesta[]; por_resolver: number; ubicacion: Pagina }>`
      with ${ventasFudoPendientes(libroId, dia, sql`${dia}::date + 1`)},
      por_resolver as (select v.id from ventas v where v.en_revision or v.falta_cliente or v.id in (select id from frenan)),
      ${ubicarPagina(sql`select count(*)::int as total from ventas`, paginaPedida(pagina))}
      select coalesce((select jsonb_agg(to_jsonb(x) - 'linea') from (
          select v.id, v.linea, v.hora, v.fudo_venta_id as venta, v.medio, v.neto::text as importe_centavos, v.propina::text as propina_centavos, v.en_revision,
            case when v.propina = 0 then 'sin_propina' when v.revisada then 'revisada'
              when v.id in (select id from frenan) then 'frena' else 'informada' end as propina
          from ventas v order by v.hora nulls last, v.linea, v.id ${recorte}) x), '[]') as ventas,
        coalesce((select jsonb_agg(x) from (${seleccionPropuestas(true)}
          where p.libro_id = ${libroId}::uuid and p.id in (select id from por_resolver)
          order by p.linea, p.id limit ${TAMANO_PAGINA}::int) x), '[]') as a_resolver,
        (select count(*)::int from por_resolver) as por_resolver, ${datosPagina}
    `.execute(tx);
    return { ventas: fila.ventas, a_resolver: mapearPropuestas(fila.a_resolver), por_resolver: fila.por_resolver, ...fila.ubicacion };
  }).catch(errorDeLote);
}

export type PropinaFudo = { id: string; fecha: string; hora: number | null; venta: string | null; medio: string | null; propina_centavos: string };
export type FrenosFudo = {
  desvios: { fecha: string; billetera_id: string; billetera: string; canal: 'mp' | 'delivery'; diferencia_centavos: string; posible_cruce: boolean;
    total_fudo_centavos: string; total_mp_centavos: string; otras_centavos: string; en_revision: number; en_revision_centavos: string }[];
  propinas: { grupo: PropinaFudo[]; grupo_centavos: string; aparte: PropinaFudo[];
    informadas: { medio: string; cantidad: number; propinas_centavos: string }[] };
};

/** Lo que frena los días de Fudo del mes: cada desvío con sus importes (y las ventas en revisión que incluye) y las propinas por destino. */
export function consultarFrenosFudo(usuario: ActorOperacion, libro: string, mes: string): Promise<FrenosFudo> {
  const libroId = validar(identificador, libro, 'libro_id');
  const primero = `${validar(mesContable, mes, 'mes')}-01`;
  const propinas = (de: ReturnType<typeof sql>) => sql`(select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'fecha', v.fecha, 'hora', v.hora,
    'venta', v.fudo_venta_id, 'medio', v.medio, 'propina_centavos', (case when v.neto < 0 then -v.propina else v.propina end)::text) order by v.fecha, v.hora nulls last, v.linea, v.id), '[]')
    from ventas v where v.id in (${de}))`;
  return comoUsuario(usuario, async (tx) => (await sql<{ frenos: FrenosFudo }>`
    with ${ventasFudoPendientes(libroId, primero, sql`${primero}::date + interval '1 month'`)},
    en_grupo as materialized (
      select (v->>'id')::uuid as id from (select coalesce(array_agg(id), '{}'::uuid[]) as ids from frenan) f
        cross join lateral jsonb_array_elements(public.consultar_propinas_fudo(${libroId}::uuid, f.ids)->'ventas') v
    ),
    billeteras as (
      select id, cuenta_acreditar_id as cuenta_id from public.billeteras_mp where libro_id = ${libroId}::uuid
      union all select id, id from public.cuentas where libro_id = ${libroId}::uuid and rol = 'mp_delivery_a_acreditar'
    ),
    desvios as (
      select d->>'fecha' as fecha, x as desvio, a->'detalle' as detalle, a->>'resultado' like 'posible_cruce_%' as cruce
      from jsonb_array_elements(public.consultar_alcance_lote_fudo(${libroId}::uuid, ${primero}::date, null)->'dias') d
        cross join lateral jsonb_array_elements(d->'desvios') x
        join jsonb_array_elements(public.consultar_desvio_mp(${libroId}::uuid, ${primero}::date, null)->'avisos') a
          on a->>'fecha' = d->>'fecha' and a->>'billetera_id' = x->>'billetera_id'
    )
    select jsonb_build_object(
      'desvios', (select coalesce(jsonb_agg(d.desvio || jsonb_build_object('fecha', d.fecha, 'posible_cruce', d.cruce,
          'total_fudo_centavos', d.detalle->'total_fudo_centavos', 'total_mp_centavos', d.detalle->'total_mp_centavos',
          'otras_centavos', (select coalesce(sum(v.neto), 0)::text from ventas v where v.fecha = d.fecha::date and not v.en_revision
            and not exists (select 1 from billeteras b where b.cuenta_id = v.cuenta_id)),
          'en_revision', r.cantidad, 'en_revision_centavos', r.total::text) order by d.fecha, d.desvio->>'billetera'), '[]')
        from desvios d cross join lateral (
          select count(*) as cantidad, coalesce(sum(v.neto), 0) as total from ventas v join billeteras b on b.cuenta_id = v.cuenta_id
          where v.fecha = d.fecha::date and v.en_revision and b.id = (d.desvio->>'billetera_id')::uuid) r),
      'propinas', jsonb_build_object('grupo', ${propinas(sql`select id from en_grupo`)},
        'grupo_centavos', (select coalesce(sum(v.propina), 0)::text from ventas v where v.id in (select id from en_grupo)),
        'aparte', ${propinas(sql`select id from frenan except select id from en_grupo`)},
        'informadas', (select coalesce(jsonb_agg(to_jsonb(i) order by i.medio), '[]') from (
          select v.medio, count(*) as cantidad, sum(case when v.neto < 0 then -v.propina else v.propina end)::text as propinas_centavos from ventas v
          where v.propina > 0 and not v.revisada and not v.en_revision and v.medio_estado = 'asignado' and v.id not in (select id from frenan)
          group by v.medio) i))) as frenos
  `.execute(tx)).rows[0].frenos).catch(errorDeLote);
}

export function importarCreditosMp(usuario: ActorOperacion, clave: unknown, entrada: unknown) {
  const idempotencia = validarClaveIdempotencia(clave);
  const { filas, ...pedido } = validar(pedidoCreditosMp, entrada);
  const movimientos = filas.map((fila) => ({ ...fila, punto_venta: fila.punto_venta ?? null, referencia_pedido: fila.referencia_pedido ?? null }));
  return ejecutarComando(usuario, 'importar_creditos_mp', idempotencia, {
    ...pedido, filas: movimientos, huella: createHash('sha256').update(JSON.stringify(movimientos)).digest('hex'),
  });
}

export type InicioNegocio = Readonly<{
  libro_id: string;
  mes: string;
  mes_anterior: string;
  moneda: string;
  tiene_actividad: boolean;
  personalizado: boolean;
  bloques: BloqueInicioConfig[];
  ventas: MetricasVentasInicio;
  resultado: Readonly<{
    total_ingresos_centavos: string;
    total_egresos_centavos: string;
    resultado_centavos: string;
    margen_decimas: number | null;
    propuestas_pendientes_mes: number;
  }>;
  propinas: Readonly<{
    cobradas_centavos: string;
    repartidas_centavos: string;
    saldo_mes_centavos: string;
  }>;
  cierre: Readonly<{
    estado: string;
    resultado_control: string | null;
    propuestas_pendientes: number;
    medios_pendientes: string[];
    faltantes: string[];
    // Cuentas con stock del mes. Nulo si el mes no lleva conteo o la base todavía no lo tiene.
    stock: Readonly<{ falta_contar: number; revisar: number }> | null;
  }>;
  /** null: la base todavía no tiene la tabla de clientes y proveedores. */
  terceros: ResumenTercerosInicio | null;
}>;

// R1.2b (#210): agregación de ventas Fudo en Postgres bajo RLS (una sola fila jsonb, sin listado crudo).
// SQL parametrizado ($1 libro, $2 inicio del mes, $3 inicio del mes anterior) para Kysely y las pruebas.
export const SQL_VENTAS_FUDO_INICIO = `
    with base as materialized (
      select
        p.id,
        p.fecha,
        p.medio_pago_id,
        p.fudo_venta_id,
        p.fecha >= $2::date as es_mes,
        case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end as monto,
        case when p.fudo_venta_id is null then p.id else null end as clave_fila,
        case when p.fecha >= $2::date then
          case when coalesce(p.fudo_detalle->>'hora_venta', '') ~ '^[0-9]{1,2}$'
            and (p.fudo_detalle->>'hora_venta')::integer between 0 and 23
            then (p.fudo_detalle->>'hora_venta')::integer else null end
        end as hora_venta
      from public.propuestas p
      where p.libro_id = $1::uuid
        and p.fudo_tipo in ('venta', 'anulacion')
        and not p.descartada
        and not p.requiere_ia
        and p.fecha >= $3::date
        and p.fecha < ($2::date + interval '1 month')::date
    ),
    tickets as (
      select es_mes, fudo_venta_id, clave_fila, sum(monto) as neto
      from base
      group by es_mes, fudo_venta_id, clave_fila
    ),
    por_mes as (
      select es_mes,
        sum(neto)::text as total_centavos,
        count(*) filter (where neto > 0)::int as tickets,
        coalesce(sum(neto) filter (where neto > 0), 0)::text as total_tickets_positivos_centavos
      from tickets
      group by es_mes
    ),
    franja_ticket as (
      select
        case when hora_venta >= 7 and hora_venta < 12 then 'manana'
          when hora_venta >= 12 and hora_venta < 15 then 'mediodia'
          when hora_venta >= 15 and hora_venta < 19 then 'tarde'
          when hora_venta >= 19 and hora_venta < 23 then 'noche'
          else 'madrugada' end as clave,
        fudo_venta_id, clave_fila, sum(monto) as neto
      from base
      where es_mes and hora_venta is not null
      group by 1, fudo_venta_id, clave_fila
    ),
    meses as (
      select
        coalesce(max(total_centavos) filter (where es_mes), '0') as mes_total,
        coalesce(max(tickets) filter (where es_mes), 0) as mes_tickets,
        coalesce(max(total_tickets_positivos_centavos) filter (where es_mes), '0') as mes_positivos,
        coalesce(max(total_centavos) filter (where not es_mes), '0') as ant_total,
        coalesce(max(tickets) filter (where not es_mes), 0) as ant_tickets,
        coalesce(max(total_tickets_positivos_centavos) filter (where not es_mes), '0') as ant_positivos
      from por_mes
    ),
    dias as (
      select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia, 'importe_centavos', d.total_centavos) order by d.dia), '[]'::jsonb) as js
      from (
        select extract(day from fecha)::int as dia, sum(monto)::text as total_centavos
        from base where es_mes group by 1
      ) d
    ),
    medios as (
      select coalesce(jsonb_agg(jsonb_build_object(
        'medio_pago_id', g.medio_pago_id::text, 'importe_centavos', g.total_centavos, 'orden', g.orden
      ) order by g.orden), '[]'::jsonb) as js
      from (
        select medio_pago_id, sum(monto)::text as total_centavos,
          min(fecha::text || '|' || id::text) as orden
        from base where es_mes
        group by medio_pago_id
      ) g
    ),
    franjas as (
      select
        coalesce(jsonb_agg(jsonb_build_object(
          'clave', f.clave, 'importe_centavos', f.total_centavos, 'tickets', f.tickets
        ) order by f.clave), '[]'::jsonb) as js,
        count(*) > 0 as tiene_horarios
      from (
        select clave, sum(neto)::text as total_centavos, count(*) filter (where neto > 0)::int as tickets
        from franja_ticket group by clave
      ) f
    )
    select jsonb_build_object(
      'mes', jsonb_build_object('total_centavos', m.mes_total, 'tickets', m.mes_tickets,
        'total_tickets_positivos_centavos', m.mes_positivos),
      'anterior', jsonb_build_object('total_centavos', m.ant_total, 'tickets', m.ant_tickets,
        'total_tickets_positivos_centavos', m.ant_positivos),
      'dias', d.js,
      'medios', me.js,
      'franjas', f.js,
      'tiene_horarios', f.tiene_horarios
    ) as resumen
    from meses m
      cross join dias d
      cross join medios me
      cross join franjas f
`;

function consultaVentasFudoInicio(libroId: string, inicioMes: string, inicioMesAnterior: string) {
  validar(identificador, libroId, 'libro_id');
  validar(z.iso.date(), inicioMes, 'inicio_mes');
  validar(z.iso.date(), inicioMesAnterior, 'inicio_mes_anterior');
  const valores = new Map<string, string>([
    ['$1', libroId],
    ['$2', inicioMes],
    ['$3', inicioMesAnterior],
  ]);
  const partes = SQL_VENTAS_FUDO_INICIO.split(/(\$[123])/).map((parte) => {
    const valor = valores.get(parte);
    return valor === undefined ? sql.raw(parte) : sql`${valor}`;
  });
  return sql<{ resumen: ResumenVentasFudoInicio }>`${sql.join(partes, sql.raw(''))}`;
}

export async function consultarInicioNegocio(usuario: ActorOperacion, libro: string, mes?: string | null): Promise<InicioNegocio> {
  const libroId = validar(identificador, libro, 'libro_id');
  const periodo = mes === undefined || mes === null || mes === '' ? hoyEnArgentina().slice(0, 7) : validar(mesContable, mes, 'mes');
  const periodoAnterior = mesAnteriorA(periodo);
  const inicioMes = `${periodo}-01`;
  const inicioMesAnterior = `${periodoAnterior}-01`;
  // En su propia transacción: si la base todavía no tiene el conteo, el Inicio sigue sin este dato.
  const control = periodo > hoyEnArgentina().slice(0, 7) ? null : await consultarAvisoStock(usuario, libroId, periodo);
  const stock = control && { falta_contar: control.falta_contar.length, revisar: control.revisar.length };

  const inicio = await comoUsuario(usuario, async (tx) => {
    const registro = await tx.selectFrom('libros').select(['id', 'moneda_base']).where('id', '=', libroId).executeTakeFirst();
    if (!registro) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');

    const { rows: [meta] } = await sql<{
      bloques: unknown;
      personalizado: boolean;
      tiene_actividad: boolean;
      resumen_cierre: {
        estado: string; resultado_control: string | null; propuestas_pendientes: number; faltantes: string[];
      };
      catalogo_medios: { id: string; nombre: string; canal: string | null; estado: string }[];
    }>`
      select
        (select t.bloques from public.tableros_inicio t
          where t.usuario_id = auth.uid() and t.libro_id = ${libroId}::uuid) as bloques,
        exists (select 1 from public.tableros_inicio t
          where t.usuario_id = auth.uid() and t.libro_id = ${libroId}::uuid) as personalizado,
        (exists (select 1 from public.asientos a where a.libro_id = ${libroId}::uuid and a.tipo <> 'apertura'
            and not exists (select 1 from public.asientos o where o.id = a.revierte_a and o.tipo = 'apertura'))
          or exists (select 1 from public.propuestas p where p.libro_id = ${libroId}::uuid and not p.descartada)
          or exists (select 1 from public.tableros_inicio t where t.usuario_id = auth.uid() and t.libro_id = ${libroId}::uuid)
        ) as tiene_actividad,
        public.consultar_pendientes_cierre(${libroId}::uuid, ${inicioMes}::date) as resumen_cierre,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', mp.id, 'nombre', mp.nombre, 'canal', mp.canal, 'estado', mp.estado
          ) order by mp.nombre_normalizado)
          from public.medios_pago mp
          where mp.libro_id = ${libroId}::uuid
        ), '[]'::jsonb) as catalogo_medios
    `.execute(tx);

    const { rows: [agregado] } = await consultaVentasFudoInicio(libroId, inicioMes, inicioMesAnterior).execute(tx);
    const ventas = metricasVentasInicioDesdeAgregado(periodo, agregado.resumen, meta.catalogo_medios);
    const mediosPendientes = meta.catalogo_medios
      .filter((medio) => medio.estado === 'pendiente')
      .map((medio) => medio.nombre);

    const { rows: cuentasResultado } = await sql<{
      tipo: string; renglon_resultado: string | null; efecto_centavos: string;
    }>`
      select c.tipo, c.renglon_resultado, sum(r.haber - r.debe)::text as efecto_centavos
      from public.renglones r
        join public.asientos a on a.id = r.asiento_id
        join public.cuentas c on c.id = r.cuenta_id
      where a.libro_id = ${libroId}::uuid
        and c.tipo in ('ingreso', 'egreso')
        and a.fecha >= ${inicioMes}::date
        and a.fecha < (${inicioMes}::date + interval '1 month')::date
      group by c.tipo, c.renglon_resultado
    `.execute(tx);

    let totalIngresos = 0n;
    let totalEgresos = 0n;
    let ingresosNetos = 0n;
    const deIngresosNetos = new Set<string | null>(
      RENGLONES_RESULTADO.filter((r) => r.seccion === 'Ingresos').map((r) => r.codigo),
    );
    // Haber menos debe, sin mirar la naturaleza: el mismo signo que el estado de resultados.
    for (const fila of cuentasResultado) {
      const efecto = BigInt(fila.efecto_centavos);
      if (fila.tipo === 'ingreso') totalIngresos += efecto;
      else totalEgresos -= efecto;
      if (deIngresosNetos.has(fila.renglon_resultado)) ingresosNetos += efecto;
    }
    const resultadoNeto = totalIngresos - totalEgresos;

    const { rows: [propinas] } = await sql<{
      cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string;
    }>`
      select coalesce(sum(r.haber), 0)::text as cobradas_centavos,
        coalesce(sum(r.debe), 0)::text as repartidas_centavos,
        coalesce(sum(r.haber - r.debe), 0)::text as saldo_mes_centavos
      from public.renglones r
        join public.asientos a on a.id = r.asiento_id
        join public.cuentas c on c.id = r.cuenta_id
      where a.libro_id = ${libroId}::uuid
        and c.rol = 'propinas'
        and a.fecha >= ${inicioMes}::date
        and a.fecha < (${inicioMes}::date + interval '1 month')::date
    `.execute(tx);

    const { rows: [pendientesMes] } = await sql<{ cantidad: number }>`
      select count(*)::int as cantidad
      from public.propuestas p
      where p.libro_id = ${libroId}::uuid
        and p.estado = 'pendiente'
        and not p.descartada
        and p.fecha >= ${inicioMes}::date
        and p.fecha < (${inicioMes}::date + interval '1 month')::date
    `.execute(tx);

    const faltantes = [...meta.resumen_cierre.faltantes];
    if (mediosPendientes.length > 0 && meta.resumen_cierre.estado !== 'cerrado') {
      faltantes.push('medios_pago_sin_asignar');
    }

    return {
      libro_id: libroId,
      mes: periodo,
      mes_anterior: periodoAnterior,
      moneda: registro.moneda_base,
      tiene_actividad: meta.tiene_actividad,
      personalizado: meta.personalizado,
      bloques: meta.personalizado ? normalizarBloquesInicio(meta.bloques) : [...TABLERO_INICIO_BASE],
      ventas,
      resultado: {
        total_ingresos_centavos: totalIngresos.toString(),
        total_egresos_centavos: totalEgresos.toString(),
        resultado_centavos: resultadoNeto.toString(),
        margen_decimas: margenDecimas(resultadoNeto, ingresosNetos),
        propuestas_pendientes_mes: pendientesMes.cantidad,
      },
      propinas,
      cierre: {
        estado: meta.resumen_cierre.estado,
        resultado_control: meta.resumen_cierre.resultado_control,
        propuestas_pendientes: meta.resumen_cierre.propuestas_pendientes,
        medios_pendientes: mediosPendientes,
        faltantes,
        stock,
      },
    };
  });
  return { ...inicio, terceros: await consultarResumenTercerosInicio(usuario, libroId) };
}

export type RespuestaTableroInicio = Readonly<{
  libro_id: string;
  personalizado: boolean;
  bloques: BloqueInicioConfig[];
}>;

export async function guardarTableroInicio(
  usuario: ActorOperacion,
  clave: unknown,
  entrada: unknown,
): Promise<RespuestaTableroInicio> {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(datosGuardarTableroInicio, entrada);
  return (await ejecutarComando(usuario, 'guardar_tablero_inicio', idempotencia, pedido)) as unknown as RespuestaTableroInicio;
}

export async function guardarMenuEmpresa(
  usuario: ActorOperacion,
  clave: unknown,
  entrada: unknown,
): Promise<RespuestaMenuEmpresa> {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(datosGuardarMenuEmpresa, entrada);
  return (await ejecutarComando(usuario, 'guardar_menu_empresa', idempotencia, pedido)) as unknown as RespuestaMenuEmpresa;
}

export * from './mis-finanzas';

const pedidoChatPersonal = z.strictObject({
  libro_id: identificador,
  texto: z.string().trim().min(1).max(400),
  fecha: z.iso.date().optional(),
});

export async function proponerMovimientoPersonalPorChat(
  usuario: ActorOperacion,
  clave: unknown,
  entrada: unknown,
) {
  const idempotencia = validarClaveIdempotencia(clave);
  const pedido = validar(pedidoChatPersonal, entrada);
  const cuentas = await listarCuentasPersonalesParaChat(usuario, pedido.libro_id);
  const negocios = await listarNegociosPersonalesParaChat(usuario, pedido.libro_id);
  const propuesta = interpretarTextoChatPersonal(pedido.texto, cuentas, negocios);
  asegurarPropuestaChatValida(propuesta, cuentas);
  return ejecutarComando(usuario, 'proponer_movimiento_personal', idempotencia, {
    libro_id: pedido.libro_id,
    tipo_movimiento: propuesta.tipo_movimiento,
    fecha: pedido.fecha,
    monto_centavos: propuesta.monto_centavos,
    texto_original: pedido.texto,
    cuenta_origen_id: propuesta.cuenta_origen_id ?? undefined,
    cuenta_destino_id: propuesta.cuenta_destino_id ?? undefined,
  });
}
