import {
  aprobarCierre, consultarDescalceEspejo, comandosMisFinanzas, comandosProducto, comandosSalidaPersona, darBajaAgente, importarFudo, importarPlanilla, listarAgentes, otorgarPermisoAgente, renombrarAgente,
  revertirResumenVentasFudo, revocarPermisoAgente, costearVentaFudo, consultarApertura, consultarAsiento, consultarCuestionario, consultarEstructura, consultarMapaCobro, consultarMayor, consultarMisFinanzas, consultarPendientesCierre,
  consultarCuenta, consultarDesvioMp, consultarEstadoResultados, consultarInicioNegocio, consultarLotePropinasMp, consultarMenuEmpresa, consultarResultadoMes, consultarSaldo, consultarStockInicial, consultarSujeto, crearCredencialAsistente, datosApertura, datosGuardarMenuEmpresa, datosStockInicial,
  ejecutarComando, ErrorOperacion, fijarToleranciaDesvioMp, guardarMenuEmpresa, guardarTableroInicio, importarArchivo, importarMovimientosMp, importarProductosFudo, importarVentasMp, listarAsientos, listarBilleterasMp, listarCredencialesAsistente,
  listarCostosFudoPendientes, listarMovimientosMp, listarPersonasParaSalida, listarProductos, listarPropuestas, listarTiposCuenta, pedidoCatalogoFudo, pedidoCostoFudo,
  prepararCierre, proponerMovimientoPersonalPorChat, rechazarCambioDeAsiento, registrarAsiento, responderNegocio, registrarCotizacion, revocarCredencialAsistente,
  validarClaveIdempotencia, validarEntrada, type ActorOperacion,
} from '@finperz/motor';
import { z } from 'zod';

const id = z.uuid();
const libro = { libro_id: id };
const segundoFactor = z.strictObject({ factor_id: id, codigo: z.string().regex(/^\d{6}$/, 'debe tener 6 dígitos') });

function operacion<S extends z.ZodObject>(
  esquema: S,
  ejecutar: (actor: ActorOperacion, datos: z.output<S>, clave: unknown) => unknown,
  escritura = false,
) {
  return {
    esquema,
    escritura,
    ejecutar(actor: ActorOperacion, datos: unknown, clave?: unknown) {
      if (escritura) validarClaveIdempotencia(clave);
      return ejecutar(actor, validarEntrada(esquema, datos), clave);
    },
  };
}

const operacionesMcp = {
  listar_productos: operacion(z.strictObject(libro), (actor, d) => listarProductos(actor, d.libro_id)),
  pendientes_costos_fudo: operacion(z.strictObject(libro), (actor, d) => listarCostosFudoPendientes(actor, d.libro_id)),
  crear_producto: operacion(comandosProducto.crear_producto,
    (actor, d, clave) => ejecutarComando(actor, 'crear_producto', clave, d), true),
  editar_producto: operacion(comandosProducto.editar_producto,
    (actor, d, clave) => ejecutarComando(actor, 'editar_producto', clave, d), true),
  fijar_costo: operacion(comandosProducto.fijar_costo,
    (actor, d, clave) => ejecutarComando(actor, 'fijar_costo', clave, d), true),
  proponer_equivalencia: operacion(comandosProducto.proponer_equivalencia,
    (actor, d, clave) => ejecutarComando(actor, 'proponer_equivalencia', clave, d), true),
  asignar_equivalencia: operacion(comandosProducto.asignar_equivalencia,
    (actor, d, clave) => ejecutarComando(actor, 'asignar_equivalencia', clave, d), true),
  importar_productos_fudo: operacion(pedidoCatalogoFudo, (actor, d, clave) => importarProductosFudo(actor, clave, d), true),
  costear_venta_fudo: operacion(pedidoCostoFudo, (actor, d, clave) => costearVentaFudo(actor, clave, d), true),
  saldo: operacion(z.strictObject({ ...libro, cuenta_id: id, fecha: z.iso.date().optional() }),
    (actor, d) => consultarSaldo(actor, d.libro_id, d.cuenta_id, d.fecha ?? null)),
  pendientes_cierre: operacion(z.strictObject({ ...libro, mes: z.string() }),
    (actor, d) => consultarPendientesCierre(actor, d.libro_id, d.mes)),
  consultar_sujeto: operacion(z.strictObject({ sujeto_id: id, fecha: z.iso.date().optional() }),
    (actor, d) => consultarSujeto(actor, d.sujeto_id, d.fecha ?? null)),
  listar_propuestas: operacion(z.strictObject({ ...libro, estado: z.enum(['pendiente', 'confirmada']).optional() }),
    (actor, d) => listarPropuestas(actor, d.libro_id, d.estado ?? null)),
  preparar_cierre: operacion(z.strictObject({ ...libro, mes: z.string(), resultado_control: z.enum(['ok', 'advertencia']) }),
    (actor, d, clave) => prepararCierre(actor, clave, d), true),
  confirmar_propuestas: operacion(z.strictObject({ ...libro, propuestas: z.array(id).min(1).max(500) }),
    (actor, d, clave) => ejecutarComando(actor, 'confirmar_propuestas', clave, d), true),
  aprobar_cierre: operacion(z.strictObject({
    periodo_id: id, motivo_diferencia: z.string().optional(), segundo_factor: segundoFactor.optional(),
  }), (actor, { periodo_id, ...d }, clave) => aprobarCierre(actor, clave, periodo_id, d), true),
  cambiar_llave_ia: operacion(z.strictObject({ ...libro, modo: z.enum(['modo_aprobacion', 'reglas_aprobadas']) }),
    (actor, d, clave) => ejecutarComando(actor, 'cambiar_llave_ia', clave, d), true),
  corregir_propuesta: operacion(z.strictObject({
    propuesta_id: id,
    contrapartida_id: id.optional(),
    ensenar_regla: z.string().optional(),
    socio_id: id.optional(),
    beneficiario_retiro_id: id.optional(),
    clasificacion_retiro: z.enum(['retiro', 'anticipo_utilidades', 'prestamo', 'sueldo']).optional(),
    confirmar: z.literal(true).optional(),
    sucursal_id: id.nullable().optional(),
    turno_id: id.nullable().optional(),
    comun_confirmado: z.boolean().optional(),
    motivo_comun: z.string().trim().max(300).nullable().optional(),
  }), (actor, d, clave) => ejecutarComando(actor, 'corregir_propuesta', clave, d), true),
  registrar_asiento: operacion(z.strictObject({
    ...libro, fecha: z.iso.date().optional(), tipo: z.enum(['apertura', 'manual']), motivo: z.string(),
    renglones: z.array(z.union([
      z.strictObject({
        cuenta_id: id, debe: z.string(), cotizacion_id: z.string().optional(),
        socio_id: id.optional(), beneficiario_retiro_id: id.optional(),
        sucursal_id: id.nullable().optional(), turno_id: id.nullable().optional(),
        comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().max(300).nullable().optional(),
      }),
      z.strictObject({
        cuenta_id: id, haber: z.string(), cotizacion_id: z.string().optional(),
        socio_id: id.optional(), beneficiario_retiro_id: id.optional(),
        sucursal_id: id.nullable().optional(), turno_id: id.nullable().optional(),
        comun_confirmado: z.boolean().optional(), motivo_comun: z.string().trim().max(300).nullable().optional(),
      }),
    ])).min(2).max(1000),
  }), (actor, d, clave) => registrarAsiento(actor, clave, d), true),
  editar_asiento: operacion(z.strictObject({ asiento_id: id }),
    (actor, d) => rechazarCambioDeAsiento(actor, d.asiento_id), true),
  borrar_asiento: operacion(z.strictObject({ asiento_id: id }),
    (actor, d) => rechazarCambioDeAsiento(actor, d.asiento_id), true),
  registrar_cotizacion: operacion(z.strictObject({
    sujeto_id: id, fecha: z.iso.date(), tipo: z.string().optional(),
    origen: z.enum(['manual', 'automatica']), valor: z.string().optional(),
  }), (actor, d, clave) => registrarCotizacion(actor, clave, d), true),
  consultar_cuestionario: operacion(z.strictObject({}), (actor) => consultarCuestionario(actor)),
  responder_vos: operacion(z.object({}).passthrough(), (actor, d, clave) => ejecutarComando(actor, 'responder_vos', clave, d), true),
  responder_finanzas: operacion(z.object({}).passthrough(),
    (actor, d, clave) => ejecutarComando(actor, 'responder_finanzas', clave, d), true),
  responder_negocio: operacion(z.object({}).passthrough(), (actor, d, clave) => responderNegocio(actor, clave, d), true),
  consultar_estructura: operacion(z.strictObject({ sujeto_id: id }), (actor, d) => consultarEstructura(actor, d.sujeto_id)),
  completar_datos_fiscales: operacion(z.object({}).passthrough(),
    (actor, d, clave) => ejecutarComando(actor, 'completar_datos_fiscales', clave, d), true),
  guardar_estructura: operacion(z.object({}).passthrough(),
    (actor, d, clave) => ejecutarComando(actor, 'guardar_estructura', clave, d), true),
  cambiar_condicion_fiscal: operacion(z.object({}).passthrough(),
    (actor, d, clave) => ejecutarComando(actor, 'cambiar_condicion_fiscal', clave, d), true),
  emitir_invitaciones: operacion(z.strictObject({ sujeto_id: id }),
    (actor, d, clave) => ejecutarComando(actor, 'emitir_invitaciones', clave, d), true),
  consultar_mapa_cobro: operacion(z.strictObject(libro), (actor, d) => consultarMapaCobro(actor, d.libro_id)),
  guardar_mapa_cobro: operacion(z.object({}).passthrough(),
    (actor, d, clave) => ejecutarComando(actor, 'guardar_mapa_cobro', clave, d), true),
  consultar_stock_inicial: operacion(z.strictObject(libro), (actor, d) => consultarStockInicial(actor, d.libro_id)),
  guardar_stock_inicial: operacion(datosStockInicial,
    (actor, d, clave) => ejecutarComando(actor, 'guardar_stock_inicial', clave, d), true),
  consultar_apertura: operacion(z.strictObject(libro), (actor, d) => consultarApertura(actor, d.libro_id)),
  fijar_fecha_arranque: operacion(z.strictObject({
    ...libro, fecha_arranque: z.iso.date(), confirma_condicion_desde_arranque: z.boolean().optional(),
  }),
    (actor, d, clave) => ejecutarComando(actor, 'fijar_fecha_arranque', clave, d), true),
  abrir_libro: operacion(datosApertura, (actor, d, clave) => ejecutarComando(actor, 'abrir_libro', clave, d), true),
  consultar_descalce_espejo: operacion(z.strictObject(libro), (actor, d) => consultarDescalceEspejo(actor, d.libro_id)),
  corregir_descalce_espejo: operacion(z.strictObject({ ...libro, huella: z.string() }),
    (actor, d, clave) => ejecutarComando(actor, 'corregir_descalce_espejo', clave, d), true),
  convertir_en_agrupadora: operacion(z.object({}).passthrough(),
    (actor, d, clave) => ejecutarComando(actor, 'convertir_en_agrupadora', clave, d), true),
  confirmar_resumen_ventas_fudo: operacion(z.strictObject({ ...libro, fecha: z.iso.date() }),
    (actor, d, clave) => ejecutarComando(actor, 'confirmar_resumen_ventas_fudo', clave, d), true),
  // G v4: la IA manda el archivo, nunca filas; el lector y la huella son los del motor.
  importar_fudo: operacion(z.strictObject({
    ...libro, formato: z.enum(['fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja']),
    nombre_archivo: z.string(), contenido_base64: z.string(),
  }), (actor, d, clave) => importarFudo(actor, clave, d), true),
  registrar_arqueo_caja: operacion(z.strictObject({
    ...libro, fecha: z.iso.date(), saldo_contado_centavos: z.string(), motivo: z.string().optional(),
    sucursal_id: id.nullable().optional(), turno_id: id.nullable().optional(),
  }), (actor, d, clave) => ejecutarComando(actor, 'registrar_arqueo_caja', clave, d), true),
  importar_movimientos_mp: operacion(z.strictObject({
    ...libro, billetera_id: id, nombre_archivo: z.string(), contenido: z.string().max(5_000_000),
  }), (actor, d, clave) => importarMovimientosMp(actor, clave, d), true),
  listar_movimientos_mp: operacion(z.strictObject(libro), (actor, d) => listarMovimientosMp(actor, d.libro_id)),
  importar_ventas_mp: operacion(z.strictObject({
    ...libro, billetera_id: id, nombre_archivo: z.string(), contenido: z.string().max(5_000_000),
  }), (actor, d, clave) => importarVentasMp(actor, clave, d), true),
  desvios_mp: operacion(z.strictObject({ ...libro, mes: z.string(), billetera_id: id.optional() }),
    (actor, d) => consultarDesvioMp(actor, d.libro_id, d.mes, d.billetera_id)),
  fijar_tolerancia_desvio_mp: operacion(z.strictObject({ ...libro, tolerancia_pesos: z.string() }),
    (actor, d, clave) => fijarToleranciaDesvioMp(actor, clave, d), true),
  descartar_propina_mp: operacion(z.strictObject({
    ...libro, propuesta_id: id,
    respuesta: z.enum(['era_venta', 'era_otra_cosa', 'no_se']),
    cuenta_id: id.optional(),
  }).superRefine((datos, ctx) => {
    if (datos.respuesta === 'era_otra_cosa' && !datos.cuenta_id) {
      ctx.addIssue({ code: 'custom', path: ['cuenta_id'], message: 'elegí la cuenta a la que corresponde' });
    }
    if (datos.respuesta !== 'era_otra_cosa' && datos.cuenta_id) {
      ctx.addIssue({ code: 'custom', path: ['cuenta_id'], message: 'solo se indica cuando era otra cosa' });
    }
  }), (actor, d, clave) => ejecutarComando(actor, 'descartar_propina_mp', clave, d), true),
  consultar_lote_propinas_mp: operacion(z.strictObject(libro),
    (actor, d) => consultarLotePropinasMp(actor, d.libro_id)),
  confirmar_lote_propinas_mp: operacion(z.strictObject({
    ...libro, movimientos: z.array(id).min(1).max(500),
    huella: z.string().regex(/^[0-9a-f]{32}$/, 'tiene que ser la huella del grupo que se mostró'),
  }).refine((datos) => new Set(datos.movimientos).size === datos.movimientos.length, {
    path: ['movimientos'], message: 'no repitas una propina',
  }), (actor, d, clave) => ejecutarComando(actor, 'confirmar_lote_propinas_mp', clave, d), true),
  resolver_venta_fudo: operacion(z.strictObject({
    ...libro, propuesta_id: id, decision: z.enum(['no_fue_venta', 'si_fue_venta']), motivo: z.string().optional(),
  }), (actor, d, clave) => ejecutarComando(actor, 'resolver_venta_fudo', clave, d), true),
  descartar_anulacion_consumo_interno: operacion(z.strictObject({
    ...libro, propuesta_id: id, motivo: z.string().optional(),
  }), (actor, d, clave) => ejecutarComando(actor, 'descartar_anulacion_consumo_interno', clave, d), true),
  consultar_cuenta: operacion(z.strictObject({ ...libro, cuenta_id: id }),
    (actor, d) => consultarCuenta(actor, d.libro_id, d.cuenta_id)),
  listar_tipos_cuenta: operacion(z.strictObject(libro), (actor, d) => listarTiposCuenta(actor, d.libro_id)),
  crear_cuenta: (() => {
    const esquema = z.union([
      z.strictObject({ cuenta_id: id, nombre: z.string(), moneda: z.enum(['ARS', 'USD']).optional() }),
      z.strictObject({
        ...libro, tipo_cuenta: z.string(), nombre: z.string(),
        moneda: z.enum(['ARS', 'USD']).optional(), cobra_qr_point: z.boolean().optional(),
      }),
    ]);
    return {
      esquema,
      escritura: true as const,
      ejecutar(actor: ActorOperacion, datos: unknown, clave?: unknown) {
        validarClaveIdempotencia(clave);
        return ejecutarComando(actor, 'crear_cuenta', clave, validarEntrada(esquema, datos));
      },
    };
  })(),
  renombrar_cuenta: operacion(z.strictObject({ cuenta_id: id, nombre: z.string() }),
    (actor, d, clave) => ejecutarComando(actor, 'renombrar_cuenta', clave, d), true),
  reactivar_cuenta: operacion(z.strictObject({ libro_id: id, cuenta_id: id }),
    (actor, d, clave) => ejecutarComando(actor, 'reactivar_cuenta', clave, d), true),
  listar_billeteras_mp: operacion(z.strictObject(libro), (actor, d) => listarBilleterasMp(actor, d.libro_id)),
  configurar_billetera_mp: operacion(z.strictObject({
    ...libro, nombre: z.string(), cuenta_acreditar_id: id, cuenta_disponible_id: id,
    alias_propios: z.array(z.string()).max(20).optional(),
  }), (actor, d, clave) => ejecutarComando(actor, 'configurar_billetera_mp', clave, d), true),
  importar_planilla: operacion(z.strictObject({
    ...libro, nombre_archivo: z.string(), contenido_base64: z.string(),
    mapeo: z.strictObject({
      fecha: z.int(), motivo: z.int(), importe: z.int(), cuenta: z.int(),
      sucursal: z.int().optional(), turno: z.int().optional(), comun: z.int().optional(),
      motivo_comun: z.int().optional(),
    }),
    hoja: z.string().optional(), primera_fila_son_datos: z.boolean().optional(), incluir_lineas: z.array(z.int()).optional(),
  }), (actor, d, clave) => importarPlanilla(actor, clave, d), true),
  confirmar_lote_planilla: operacion(z.strictObject({
    ...libro, importacion_id: id.optional(), propuestas: z.array(id).optional(),
  }), (actor, d, clave) => ejecutarComando(actor, 'confirmar_lote_planilla', clave, d), true),
  descartar_propuesta_planilla: operacion(z.strictObject({ ...libro, propuesta_id: id }),
    (actor, d, clave) => ejecutarComando(actor, 'descartar_propuesta_planilla', clave, d), true),
  importar_archivo: operacion(z.strictObject({
    ...libro, cuenta_id: id, formato: z.literal('csv_generico'), nombre_archivo: z.string(),
    contenido: z.string().max(1_000_000),
  }), (actor, d, clave) => importarArchivo(actor, clave, d), true),
  listar_asientos: operacion(z.strictObject({
    ...libro,
    desde: z.iso.date().optional(),
    hasta: z.iso.date().optional(),
    cuenta_id: id.optional(),
    origen: z.enum(['apertura', 'manual', 'reversa', 'automatico', 'reclasificacion', 'complemento_apertura']).optional(),
    texto: z.string().max(200).optional(),
    sucursal_id: z.union([id, z.literal('sin_asignar')]).optional(),
    turno_id: z.union([id, z.literal('sin_turno')]).optional(),
    comun_confirmado: z.boolean().optional(),
  }), (actor, { libro_id, ...filtros }) => listarAsientos(actor, libro_id, Object.keys(filtros).length > 0 ? filtros : undefined)),
  consultar_asiento: operacion(z.strictObject({ asiento_id: id }),
    (actor, d) => consultarAsiento(actor, d.asiento_id)),
  revertir_asiento: operacion(z.strictObject({
    asiento_id: id, fecha: z.iso.date().optional(), motivo: z.string().optional(),
  }), (actor, d, clave) => ejecutarComando(actor, 'revertir_asiento', clave, d), true),
  consultar_mayor: operacion(z.strictObject({ ...libro, cuenta_id: id, mes: z.string().optional() }),
    (actor, d) => consultarMayor(actor, d.libro_id, d.cuenta_id, d.mes ?? null)),
  consultar_resultado_mes: operacion(z.strictObject({ ...libro, mes: z.string().optional() }),
    (actor, d) => consultarResultadoMes(actor, d.libro_id, d.mes ?? null)),
  consultar_estado_resultados: operacion(z.strictObject({ ...libro, meses: z.array(z.string()).min(1).max(12), sucursal_id: z.union([z.uuid(), z.literal('todas')]).optional(), turno_id: z.union([z.uuid(), z.literal('todos'), z.literal('sin_turno')]).optional() }), (actor, d) => consultarEstadoResultados(actor, d.libro_id, { meses: d.meses, sucursal_id: d.sucursal_id, turno_id: d.turno_id })),
  consultar_inicio_negocio: operacion(z.strictObject({ ...libro, mes: z.string().optional() }),
    (actor, d) => consultarInicioNegocio(actor, d.libro_id, d.mes ?? null)),
  guardar_tablero_inicio: operacion(z.strictObject({
    ...libro,
    restablecer: z.literal(true).optional(),
    bloques: z.array(z.strictObject({ id: z.string(), ancho: z.union([z.literal(1), z.literal(2)]) })).optional(),
  }), (actor, d, clave) => guardarTableroInicio(actor, clave, d), true),
  consultar_menu_empresa: operacion(z.strictObject(libro),
    (actor, d) => consultarMenuEmpresa(actor, d.libro_id)),
  guardar_menu_empresa: operacion(datosGuardarMenuEmpresa,
    (actor, d, clave) => guardarMenuEmpresa(actor, clave, d), true),
  consultar_mis_finanzas: operacion(z.strictObject({ mes: z.string().optional() }),
    (actor, d) => consultarMisFinanzas(actor, d.mes ?? null)),
  inicializar_mis_finanzas: operacion(comandosMisFinanzas.inicializar_mis_finanzas,
    (actor, d, clave) => ejecutarComando(actor, 'inicializar_mis_finanzas', clave, d), true),
  registrar_saldos_iniciales_personales: operacion(comandosMisFinanzas.registrar_saldos_iniciales_personales,
    (actor, d, clave) => ejecutarComando(actor, 'registrar_saldos_iniciales_personales', clave, d), true),
  crear_cuenta_personal: operacion(comandosMisFinanzas.crear_cuenta_personal,
    (actor, d, clave) => ejecutarComando(actor, 'crear_cuenta_personal', clave, d), true),
  crear_categoria_gasto_personal: operacion(comandosMisFinanzas.crear_categoria_gasto_personal,
    (actor, d, clave) => ejecutarComando(actor, 'crear_categoria_gasto_personal', clave, d), true),
  fijar_presupuesto_personal: operacion(comandosMisFinanzas.fijar_presupuesto_personal,
    (actor, d, clave) => ejecutarComando(actor, 'fijar_presupuesto_personal', clave, d), true),
  registrar_movimiento_personal: operacion(comandosMisFinanzas.registrar_movimiento_personal,
    (actor, d, clave) => ejecutarComando(actor, 'registrar_movimiento_personal', clave, d), true),
  proponer_movimiento_personal_chat: operacion(z.strictObject({
    ...libro, texto: z.string().min(1).max(400), fecha: z.iso.date().optional(),
  }), (actor, d, clave) => proponerMovimientoPersonalPorChat(actor, clave, d), true),
  confirmar_propuesta_personal: operacion(comandosMisFinanzas.confirmar_propuesta_personal,
    (actor, d, clave) => ejecutarComando(actor, 'confirmar_propuesta_personal', clave, d), true),
  descartar_propuesta_personal: operacion(comandosMisFinanzas.descartar_propuesta_personal,
    (actor, d, clave) => ejecutarComando(actor, 'descartar_propuesta_personal', clave, d), true),
  registrar_operacion_vinculada: operacion(comandosMisFinanzas.registrar_operacion_vinculada,
    (actor, d, clave) => ejecutarComando(actor, 'registrar_operacion_vinculada', clave, d), true),
  listar_personas_salida: operacion(z.strictObject(libro),
    (actor, d) => listarPersonasParaSalida(actor, d.libro_id)),
  registrar_salida_persona: operacion(comandosSalidaPersona.registrar_salida_persona,
    (actor, d, clave) => ejecutarComando(actor, 'registrar_salida_persona', clave, d), true),
  proponer_salida_persona: operacion(comandosSalidaPersona.proponer_salida_persona,
    (actor, d, clave) => ejecutarComando(actor, 'proponer_salida_persona', clave, d), true),
};

export const herramientasMcp = {
  listar_productos: 'Consultá los productos, su historial de costos y las equivalencias con Fudo.',
  pendientes_costos_fudo: 'Consultá las ventas de Fudo que esperan un costo o una equivalencia.',
  crear_producto: 'Creá un producto en el catálogo del libro. Requiere una persona.',
  editar_producto: 'Editá un producto o confirmá que su costo sale de sus componentes. Requiere una persona.',
  fijar_costo: 'Agregá un costo por unidad en centavos desde una fecha. Requiere una persona.',
  proponer_equivalencia: 'Proponé qué producto corresponde a un nombre de Fudo para que una persona lo confirme.',
  asignar_equivalencia: 'Confirmá qué producto corresponde a un nombre de Fudo. Requiere una persona.',
  importar_productos_fudo: 'Cargá el catálogo desde la hoja Productos de Fudo. Requiere una persona.',
  costear_venta_fudo: 'Calculá el costo de una venta de Fudo para la fecha indicada. Requiere una persona.',
  saldo: 'Consultá el saldo de una cuenta del sujeto en centavos.',
  pendientes_cierre: 'Consultá el estado y los pasos pendientes del cierre de un mes.',
  consultar_sujeto: 'Consultá los datos del sujeto asociado a la credencial.',
  listar_propuestas: 'Consultá la bandeja de propuestas del libro.',
  preparar_cierre: 'Dejá el pedido de cierre listo para que lo apruebe una persona.',
  confirmar_propuestas: 'Confirmá propuestas que salgan de reglas aprobadas, si el libro lo permite.',
  aprobar_cierre: 'La aprobación del cierre está reservada a una persona.',
  cambiar_llave_ia: 'El cambio de la llave está reservado a la persona dueña del sujeto.',
  corregir_propuesta: 'Las correcciones y la aprobación de reglas están reservadas a personas.',
  registrar_asiento: 'El registro manual de asientos está reservado a personas.',
  editar_asiento: 'Consultá el rechazo que protege un asiento registrado al intentar editarlo.',
  borrar_asiento: 'Consultá el rechazo que protege un asiento registrado al intentar borrarlo.',
  registrar_cotizacion: 'La registración de una cotización está reservada a personas.',
  importar_planilla: 'La importación de una planilla de movimientos está reservada a personas.',
  confirmar_lote_planilla: 'Confirmar las filas con cuenta contable de una planilla está reservado a personas.',
  descartar_propuesta_planilla: 'Descartar una fila pendiente de una planilla está reservado a personas.',
  importar_archivo: 'La importación de un archivo está reservada a personas.',
  consultar_cuestionario: 'Consultá el cuestionario de entrada con el que se creó el sujeto, sus pendientes y avisos.',
  responder_vos: 'Responder el cuestionario de entrada está reservado a la persona titular.',
  responder_finanzas: 'Responder el cuestionario de entrada está reservado a la persona titular.',
  responder_negocio: 'Responder el cuestionario de entrada está reservado a la persona titular.',
  consultar_mapa_cobro: 'Consultá los caminos de cobro y los controles pendientes del libro.',
  guardar_mapa_cobro: 'Guardar el mapa y sus cuentas está reservado a la persona dueña del libro.',
  consultar_stock_inicial: 'Consultá la valuación y el pendiente de stock inicial del libro.',
  guardar_stock_inicial: 'Guardar el stock inicial está reservado a la persona dueña del libro. Los importes van en centavos de ARS.',
  consultar_apertura: 'Consultá las filas de la apertura del libro o la apertura ya registrada.',
  fijar_fecha_arranque: 'Fijar la fecha de arranque del libro está reservado a la persona dueña.',
  abrir_libro: 'Abrir el libro y registrar su apertura está reservado a la persona dueña. Los importes van en centavos.',
  consultar_descalce_espejo: 'Consultar por qué «Mis finanzas» no coincide con el negocio está reservado a la persona titular.',
  corregir_descalce_espejo: 'Corregir la diferencia entre «Mis finanzas» y el negocio está reservado a la persona titular.',
  convertir_en_agrupadora: 'Reclasificar el saldo de la cuenta de tarjetas está reservado a la persona dueña del libro.',
  confirmar_resumen_ventas_fudo: 'Confirmá el asiento resumen diario de las ventas de Fudo del día indicado. La IA lo hace solo si su agente tiene permiso para el libro y todos los controles del día cuadran al centavo; si no, el día queda en la bandeja.',
  importar_fudo: 'Importá un archivo de Fudo (Ventas, Gastos o Movimientos de caja, .xlsx en base64, hasta 5 MB). Crea solo propuestas, nunca asientos; el mismo archivo dos veces no duplica nada.',
  registrar_arqueo_caja: 'Registrá un arqueo de caja y su diferencia con motivo obligatorio. Requiere una persona.',
  importar_movimientos_mp: 'Importá el reporte de movimientos de una billetera de Mercado Pago para detectar propinas y traspasos en R1. Requiere una persona.',
  listar_movimientos_mp: 'Consultá los movimientos importados de Mercado Pago y su estado en R1.',
  importar_ventas_mp: 'Importar el reporte de ventas de Mercado Pago (gestor de cobros) está reservado a una persona.',
  desvios_mp: 'Consultá el aviso de desvío Fudo-cobradores del mes (AAAA-MM) por día y billetera de Mercado Pago, con el cruce contra el arqueo. En el canal Delivery, billetera_id es la cuenta a liquidar y no sirve como filtro; si filtrás por billetera, Delivery no se incluye. Solo lectura; no genera asientos.',
  fijar_tolerancia_desvio_mp: 'Cambiar la tolerancia del desvío de Mercado Pago (en pesos) está reservado a una persona.',
  descartar_propina_mp: 'Marcá una propina de Mercado Pago como «no es propina» indicando qué era (venta, otra cosa o no sé). Requiere una persona.',
  consultar_lote_propinas_mp: 'Consultá las propinas de Mercado Pago elegibles para confirmar en grupo, el total, las que quedan afuera con su motivo y la huella de lo visto.',
  confirmar_lote_propinas_mp: 'Confirmá en grupo las propinas de Mercado Pago elegidas con la huella de la vista previa. Requiere una persona; la IA no puede.',
  resolver_venta_fudo: 'Resolvé una venta eliminada o anulada de Fudo («no_fue_venta» o «si_fue_venta»). Requiere una persona.',
  descartar_anulacion_consumo_interno: 'Descartá sin asiento una anulación con medio de consumo interno. Requiere una persona.',
  consultar_cuenta: 'Consultá el detalle de una cuenta: su nombre actual, su nombre original si es del plan base y si admite subcuentas.',
  listar_tipos_cuenta: 'Consultá los tipos de cuenta habilitados para crear cuentas propias en el libro y sus próximos códigos libres.',
  crear_cuenta: 'Crear una cuenta propia está reservado a la persona dueña del libro.',
  renombrar_cuenta: 'Renombrar una cuenta está reservado a la persona dueña del libro.',
  reactivar_cuenta: 'Reactivar una cuenta está reservado a la persona dueña del libro.',
  listar_billeteras_mp: 'Consultá las billeteras de Mercado Pago del libro y sus cuentas a acreditar y disponible.',
  configurar_billetera_mp: 'Configurar una billetera de Mercado Pago está reservado a personas con permiso para confirmar propuestas.',
  consultar_estructura: 'Consultá los locales, cuentas y canales del negocio asociado a la credencial.',
  completar_datos_fiscales: 'Completar los datos fiscales está reservado a la persona dueña del negocio.',
  guardar_estructura: 'Guardar la estructura está reservado a la persona dueña del negocio.',
  cambiar_condicion_fiscal: 'Cambiar la condición fiscal está reservado a la persona dueña del contribuyente.',
  emitir_invitaciones: 'Emitir las invitaciones a profesionales está reservado a la persona dueña.',
  listar_asientos: 'Consultá los movimientos (libro diario) del libro con filtros opcionales por fecha, cuenta, origen, texto, sucursal (o sin_asignar), turno (o sin_turno) y compras comunes (comun_confirmado).',
  consultar_asiento: 'Consultá el detalle de un asiento con sus renglones y origen (archivo, renglón y quién confirmó).',
  revertir_asiento: 'Revertir un asiento está reservado a personas con permiso para confirmar propuestas.',
  consultar_mayor: 'Consultá el mayor de una cuenta para un mes (AAAA-MM), con detalle de la cuenta, saldo inicial y saldo acumulado por día.',
  consultar_resultado_mes: 'Consultá el resultado del mes (AAAA-MM): ingresos, egresos, resultado neto y propinas aparte.',
  consultar_estado_resultados: 'Consultá el estado de resultados A–F de 1 a 12 meses por sucursal y turno, con lo propio, lo repartido, el total, aportes por sucursal y turno, detalle de lo común con filtro, compras comunes por mes, propinas con saldo anterior, cobradas, repartidas y pendiente por mes y en el acumulado, y el porcentaje sobre ingresos netos. El acumulado de propinas suma solo los meses pedidos: con meses seguidos cierra (anterior + cobradas − repartidas = final) y con meses salteados la diferencia es lo movido en los omitidos.',
  consultar_inicio_negocio: 'Consultá el Inicio del negocio para un mes (AAAA-MM): ventas contra el mes anterior, ventas por día, por canal, por medio de pago y por franja horaria, propinas, resultado, ticket promedio y estado compacto del cierre.',
  guardar_tablero_inicio: 'Personalizar los bloques, el orden o el ancho del tablero de Inicio está reservado a personas.',
  consultar_menu_empresa: 'Consultá qué ítems del menú de la empresa están ocultos y, por ítem, su saldo en centavos, cantidad de movimientos y si tiene datos.',
  guardar_menu_empresa: 'Guardar qué ítems del menú de la empresa se ocultan está reservado a la persona dueña.',
  consultar_mis_finanzas: 'Consultá las cuentas personales, categorías de gasto, presupuestos, movimientos y propuestas pendientes de Mis finanzas.',
  inicializar_mis_finanzas: 'Inicializar el libro personal de Mis finanzas está reservado a la persona titular.',
  registrar_saldos_iniciales_personales: 'Cargar los saldos iniciales de Mis finanzas está reservado a la persona titular.',
  crear_cuenta_personal: 'Crear una cuenta personal está reservado a la persona titular.',
  crear_categoria_gasto_personal: 'Crear una categoría de gasto personal está reservado a la persona titular.',
  fijar_presupuesto_personal: 'Fijar el presupuesto mensual de una categoría está reservado a la persona titular.',
  registrar_movimiento_personal: 'Registrar movimientos personales está reservado a la persona titular.',
  proponer_movimiento_personal_chat: 'Proponé un movimiento personal a partir de un texto cotidiano para que la persona lo confirme.',
  confirmar_propuesta_personal: 'Confirmar una propuesta de Mis finanzas está reservado a la persona titular.',
  descartar_propuesta_personal: 'Descartar una propuesta de Mis finanzas está reservado a la persona titular.',
  registrar_operacion_vinculada: 'Registrar aportes, retiros o préstamos entre el negocio y Mis finanzas está reservado a personas.',
  listar_personas_salida: 'Consultá las personas del negocio (titular, personas que retiran o socios) y las opciones válidas para registrar una salida de plata.',
  registrar_salida_persona: 'Registrar una salida de plata a una persona (retiro, anticipo de utilidades/dividendos, préstamo o sueldo) está reservado a personas.',
  proponer_salida_persona: 'Proponé una salida de plata a una persona (retiro, anticipo de utilidades/dividendos, préstamo o sueldo) para que una persona la confirme en la bandeja.',
} satisfies Record<keyof typeof operacionesMcp, string>;

export function operacionMcp(nombre: keyof typeof herramientasMcp) {
  return operacionesMcp[nombre];
}

const operacionesApp = {
  ...operacionesMcp,
  crear_credencial_asistente: operacion(z.strictObject({
    sujeto_id: id, nombre: z.string(), dias: z.int().optional(), agente_id: id.optional(), segundo_factor: segundoFactor.optional(),
  }), (actor, d, clave) => crearCredencialAsistente(actor, clave, d), true),
  listar_credenciales_asistente: operacion(z.strictObject({ sujeto_id: id }),
    (actor, d) => listarCredencialesAsistente(actor, d.sujeto_id)),
  revocar_credencial_asistente: operacion(z.strictObject({ sujeto_id: id, credencial_id: id }),
    (actor, d, clave) => revocarCredencialAsistente(actor, clave, d.sujeto_id, d.credencial_id), true),
  listar_agentes: operacion(z.strictObject({ sujeto_id: id }), (actor, d) => listarAgentes(actor, d.sujeto_id)),
  otorgar_permiso_agente: operacion(z.strictObject({
    agente_id: id, libro_id: id, tarea: z.string(), segundo_factor: segundoFactor.optional(),
  }), (actor, d, clave) => otorgarPermisoAgente(actor, clave, d), true),
  revocar_permiso_agente: operacion(z.strictObject({ permiso_id: id, segundo_factor: segundoFactor.optional() }),
    (actor, d, clave) => revocarPermisoAgente(actor, clave, d), true),
  revertir_resumen_ventas_fudo: operacion(z.strictObject({
    asiento_id: id, fecha: z.iso.date(), motivo: z.string().optional(), segundo_factor: segundoFactor.optional(),
  }), (actor, d, clave) => revertirResumenVentasFudo(actor, clave, d), true),
  dar_baja_agente: operacion(z.strictObject({ agente_id: id }), (actor, d, clave) => darBajaAgente(actor, clave, d), true),
  renombrar_agente: operacion(z.strictObject({ agente_id: id, nombre: z.string() }),
    (actor, d, clave) => renombrarAgente(actor, clave, d), true),
};

export function operarEnApp(actor: ActorOperacion, nombre: string, datos: unknown, clave: unknown) {
  if (!Object.hasOwn(operacionesApp, nombre)) {
    throw new ErrorOperacion('no_encontrado', 'No se encontró la operación.');
  }
  return operacionesApp[nombre as keyof typeof operacionesApp].ejecutar(actor, datos, clave);
}
