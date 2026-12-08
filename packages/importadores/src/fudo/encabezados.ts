// Encabezados esperados de las exportaciones de Fudo (Excel .xlsx).
// PENDIENTE DE CONFIRMAR POR CRISTIAN ANTES DEL MERGE:
// si los nombres exactos de hojas o columnas difieren, alcanza con cambiar este archivo.
// La comparación ignora mayúsculas, espacios extras y tildes.

export const ENCABEZADOS_FUDO = Object.freeze({
  ventas: Object.freeze({
    hojaPagos: 'Pagos',
    hojaAdiciones: 'Adiciones',
    pagos: Object.freeze({
      ventaId: 'ID Venta',
      fecha: 'Fecha',
      medioPago: 'Medio de pago',
      importe: 'Monto',
      propina: 'Propina',
      estado: 'Estado',
      cliente: 'Cliente',
      canal: 'Origen',
      comentario: 'Comentario',
    }),
    adiciones: Object.freeze({
      ventaId: 'ID Venta',
      fecha: 'Fecha',
      canal: 'Origen',
      total: 'Total',
      descuento: 'Descuento',
      propina: 'Propina',
      estado: 'Estado',
      cliente: 'Cliente',
      comentario: 'Comentario',
    }),
    estadosCancelados: Object.freeze(['cancelada', 'cancelado', 'anulada', 'anulado']),
    estadosCortesia: Object.freeze(['cortesia', 'invitacion']),
  }),
  gastos: Object.freeze({
    hoja: 'Gastos',
    columnas: Object.freeze({
      fecha: 'Fecha',
      importe: 'Monto',
      proveedor: 'Proveedor',
      categoria: 'Categoría',
      comentario: 'Comentario',
      medioPago: 'Medio de pago',
      estado: 'Estado',
    }),
    estadosCancelados: Object.freeze(['cancelado', 'cancelada', 'anulado', 'anulada']),
  }),
  movimientosCaja: Object.freeze({
    hoja: 'Movimientos de caja',
    columnas: Object.freeze({
      fecha: 'Fecha',
      tipo: 'Tipo',
      importe: 'Monto',
      comentario: 'Comentario',
      medioPago: 'Medio de pago',
      estado: 'Estado',
    }),
    tiposEntrada: Object.freeze(['ingreso', 'entrada', 'aporte', 'aporte del titular']),
    tiposSalida: Object.freeze(['egreso', 'salida', 'retiro', 'retiro del titular', 'deposito', 'adelanto', 'reparto de propinas']),
    estadosCancelados: Object.freeze(['cancelado', 'cancelada', 'anulado', 'anulada']),
  }),
});
