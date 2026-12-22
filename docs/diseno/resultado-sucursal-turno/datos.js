// Datos INVENTADOS de «Café Ejemplo» (#238). Importes en pesos al escribirlos; se pasan a centavos enteros abajo.
(function (raiz) {
  "use strict";
  var MESES = [
    { id: "2026-09", nombre: "septiembre 2026", corto: "sep", dias: 30, cerrado: true, pendientes: 0 },
    { id: "2026-10", nombre: "octubre 2026", corto: "oct", dias: 31, cerrado: true, pendientes: 0 },
    { id: "2026-11", nombre: "noviembre 2026", corto: "nov", dias: 30, cerrado: false, pendientes: 3 },
    { id: "2026-12", nombre: "diciembre 2026", corto: "dic", dias: 31, cerrado: false, pendientes: 0 }
  ];
  var SUCURSALES = [
    { id: "centro", nombre: "Centro", activa: true, usada: true },
    { id: "norte", nombre: "Norte", activa: true, usada: true },
    { id: "feria", nombre: "Puesto de feria", activa: false, usada: true }
  ];
  var TURNOS = [
    { id: "manana", nombre: "Mañana", desde: 7, hasta: 14, activa: true, usada: true },
    { id: "tarde", nombre: "Tarde", desde: 14, hasta: 21, activa: true, usada: true }
  ];
  var CAJAS = [["Caja 1", "centro", ""], ["Caja 2", "norte", ""], ["Caja 3", "", ""]];

  // Estructura A a F. signo: +1 suma, -1 resta. sub: subtotal que cierra la sección.
  var ESTRUCTURA = [
    { seccion: "Ingresos" },
    { r: "salon", n: "Ventas de salón", signo: 1 },
    { r: "delivery", n: "Ventas por delivery y apps", signo: 1 },
    { r: "otros-ing", n: "Otros ingresos operativos", signo: 1 },
    { r: "descuentos", n: "Descuentos y promociones de apps", signo: -1 },
    { r: "comisiones", n: "Comisiones de tarjetas, QR y apps", signo: -1 },
    { r: "imp-ventas", n: "Impuestos directos sobre ventas", signo: -1 },
    { sub: "A", n: "Ingresos netos" },
    { seccion: "Costo de ventas" },
    { r: "mercaderia", n: "Mercadería", signo: -1 },
    { r: "descartables", n: "Descartables y envases", signo: -1 },
    { r: "otros-costos", n: "Otros costos de venta", signo: -1 },
    { sub: "B", n: "Utilidad bruta" },
    { seccion: "Gastos fijos" },
    { r: "personal", n: "Personal", signo: -1 },
    { r: "administrativos", n: "Administrativos", signo: -1 },
    { r: "comercializacion", n: "Comercialización", signo: -1 },
    { r: "bancarios", n: "Bancarios", signo: -1 },
    { r: "dif-caja", n: "Diferencias de caja y redondeo", signo: -1 },
    { sub: "C", n: "EBITDA", ayuda: "Lo que deja el negocio antes de amortizaciones, intereses e impuestos" },
    { r: "amortizaciones", n: "Depreciaciones y amortizaciones", signo: -1 },
    { sub: "D", n: "Utilidad operativa" },
    { r: "financieros", n: "Intereses y costos financieros", signo: -1 },
    { r: "int-ganados", n: "Intereses ganados", signo: 1 },
    { r: "impuestos", n: "Monotributo e Ingresos Brutos", signo: -1 },
    { sub: "E", n: "Utilidad neta normal" },
    { r: "gastos-ext", n: "Gastos extraordinarios", signo: -1 },
    { r: "ing-ext", n: "Ingresos extraordinarios", signo: 1 },
    { sub: "F", n: "Utilidad neta con extraordinarios" }
  ];
  var CUENTAS = {
    "4.1.01": ["Ventas de salón", "salon"], "4.1.02": ["Ventas por delivery y apps", "delivery"], "4.1.03": ["Descuentos y promociones de apps", "descuentos"],
    "4.2.01": ["Otros ingresos operativos", "otros-ing"], "4.2.02": ["Intereses ganados", "int-ganados"], "4.3.01": ["Ingresos extraordinarios", "ing-ext"],
    "5.1.01": ["Mercadería", "mercaderia"], "5.1.02": ["Descartables y envases", "descartables"], "5.1.03": ["Otros costos de venta", "otros-costos"],
    "5.2.01": ["Sueldos", "personal"], "5.2.02": ["Cargas sociales", "personal"], "5.2.04": ["Personal eventual", "personal"],
    "5.3.01": ["Alquiler", "administrativos"], "5.3.02": ["Energía", "administrativos"], "5.3.03": ["Gas, agua e internet", "administrativos"], "5.3.04": ["Limpieza y mantenimiento", "administrativos"],
    "5.3.05": ["Comisiones de tarjetas, QR y apps", "comisiones"], "5.3.06": ["Gastos bancarios", "bancarios"], "5.3.08": ["Amortizaciones", "amortizaciones"],
    "5.3.09": ["Publicidad y promociones", "comercializacion"], "5.3.10": ["Honorarios", "administrativos"], "5.3.11": ["Software", "administrativos"], "5.3.12": ["Seguros", "administrativos"],
    "5.3.13": ["Viáticos y movilidad", "administrativos"], "5.3.14": ["Librería y papelería", "administrativos"], "5.3.15": ["Reparaciones", "administrativos"],
    "5.4.01": ["Monotributo, componente impositivo", "impuestos"], "5.4.02": ["Monotributo, aportes del titular", "impuestos"], "5.4.03": ["Ingresos Brutos, régimen simplificado", "impuestos"], "5.4.04": ["Tasa municipal sobre ventas", "imp-ventas"],
    "5.5.01": ["Intereses de préstamos", "financieros"], "5.5.04": ["Costo financiero de ventas con tarjeta", "financieros"],
    "5.6.01": ["Diferencias de caja", "dif-caja"], "5.7.01": ["Gastos extraordinarios", "gastos-ext"]
  };
  // cuenta, concepto, sucursal ("" = Total), turno ("" = Total; en ventas, sin turno), día, sep, oct, nov, dic,
  // motivo si es una compra común a todos los locales a propósito
  var c = "centro", n = "norte", m = "manana", t = "tarde";
  var FILAS = [
    ["4.1.01", "Ventas de salón, Caja 1", c, m, 30, 2845100, 2890250, 3120400, 0],
    ["4.1.01", "Ventas de salón, Caja 1", c, t, 30, 1998750, 2031400, 2214600, 0],
    ["4.1.01", "Ventas de salón, Caja 2", n, m, 30, 1478900, 1512300, 1486200, 0],
    ["4.1.01", "Ventas de salón, Caja 2", n, t, 30, 1297400, 1321500, 1203500, 0],
    ["4.1.01", "Ventas de salón, Caja 2, sin hora", n, "", 30, 0, 0, 450000, 0],
    ["4.1.01", "Ventas de salón, Caja 3", "", t, 28, 0, 0, 96000, 0],
    ["4.1.02", "Ventas por apps, Caja 1", c, m, 30, 271000, 289400, 318650, 0],
    ["4.1.02", "Ventas por apps, Caja 1", c, t, 30, 447500, 468150, 524000, 0],
    ["4.1.02", "Ventas por apps, Caja 2", n, m, 30, 129000, 138600, 151000, 0],
    ["4.1.02", "Ventas por apps, Caja 2", n, t, 30, 234500, 243700, 281000, 0],
    ["4.2.01", "Alquiler del salón para un evento", c, t, 18, 0, 60000, 85000, 0],
    ["4.1.03", "Promociones en apps", c, m, 30, 35300, 37900, 41200, 0],
    ["4.1.03", "Promociones en apps", c, t, 30, 81200, 88600, 96400, 0],
    ["4.1.03", "Promociones en apps", n, t, 30, 44800, 47100, 52300, 0],
    ["5.3.05", "Comisiones de cobro", c, m, 30, 107900, 109750, 118300, 0],
    ["5.3.05", "Comisiones de cobro", c, t, 30, 119400, 122300, 131700, 0],
    ["5.3.05", "Comisiones de cobro", n, m, 30, 60100, 62250, 62400, 0],
    ["5.3.05", "Comisiones de cobro", n, t, 30, 68200, 70500, 71900, 0],
    ["5.4.04", "Tasa municipal", c, "", 20, 88900, 91200, 98450, 0],
    ["5.4.04", "Tasa municipal", n, "", 20, 48300, 49700, 51200, 0],
    ["5.1.01", "Compra de café, lácteos y panificados", c, "", 12, 1181816.67, 1208256.67, 1494646.67, 0],
    ["5.1.01", "Compra de café, lácteos y panificados", n, "", 12, 694200, 721400, 738500, 0],
    ["5.1.01", "Compra de café en grano", "", "", 24, 0, 0, 110000, 0],
    ["5.1.01", "Compra de azúcar por bulto", "", "", 18, 0, 0, 70000, 0, "Se compra junta para los dos locales"],
    ["5.1.02", "Vasos, tapas y bolsas", c, "", 9, 121300, 128400, 142600, 0],
    ["5.1.02", "Vasos, tapas y bolsas", n, "", 9, 70200, 74100, 78900, 0],
    ["5.1.03", "Flete de mercadería", c, "", 15, 28000, 31500, 36000, 0],
    ["5.2.01", "Sueldos", c, m, 30, 560000, 560000, 640000, 0],
    ["5.2.01", "Sueldos", c, t, 30, 512000, 512000, 585000, 0],
    ["5.2.01", "Sueldos", n, m, 30, 359000, 359000, 410000, 0],
    ["5.2.01", "Sueldos", n, t, 30, 348000, 348000, 398000, 0],
    ["5.2.01", "Sueldo de encargado general", "", "", 30, 255000, 255000, 320000, 0],
    ["5.2.02", "Cargas sociales", "", "", 30, 384000, 384000, 0, 0],
    ["5.2.04", "Refuerzo de cajero", "", t, 22, 80000, 90000, 120000, 0],
    ["5.3.01", "Alquiler del local", c, "", 5, 560000, 560000, 560000, 560000],
    ["5.3.01", "Alquiler del local", n, "", 5, 380000, 380000, 380000, 380000],
    ["5.3.02", "Energía", c, "", 14, 126400, 131900, 148700, 139250],
    ["5.3.02", "Energía", n, "", 14, 84100, 87600, 96300, 91480],
    ["5.3.03", "Internet y teléfono", "", "", 10, 45333.33, 45333.33, 45333.33, 45333.33],
    ["5.3.04", "Limpieza", c, "", 16, 54000, 54000, 62000, 0],
    ["5.3.04", "Limpieza", n, "", 16, 36000, 36000, 41000, 0],
    ["5.3.10", "Honorarios del contador", "", "", 8, 170000, 170000, 190000, 210000],
    ["5.3.11", "Software de gestión", "", "", 3, 70000, 70000, 70000, 70000],
    ["5.3.12", "Seguro integral", "", "", 6, 88400, 88400, 88400, 88400],
    ["5.3.13", "Traslados entre locales y trámites", "", "", 27, 20000, 20000, 20000, 0],
    ["5.3.14", "Resmas y rollos", "", "", 11, 14200, 16900, 18600, 0],
    ["5.3.15", "Reparación de heladera", n, m, 19, 0, 0, 54000, 0],
    ["5.3.09", "Publicidad en redes", "", "", 17, 110000, 120000, 150000, 0],
    ["5.3.09", "Consumo interno", c, "", 30, 18700, 20300, 22400, 0],
    ["5.3.06", "Gastos bancarios e impuesto al cheque", "", "", 28, 54100, 56800, 61250, 21700],
    ["5.6.01", "Sobrante de arqueo", c, m, 21, 0, -940, -1850, 0],
    ["5.6.01", "Faltante de arqueo", n, t, 25, 2100, 1300, 3200, 0],
    ["5.3.08", "Amortización de equipos", c, "", 30, 95000, 95000, 95000, 0],
    ["5.3.08", "Amortización de equipos", n, "", 30, 60000, 60000, 60000, 0],
    ["5.5.01", "Interés del préstamo", "", "", 13, 126500, 122400, 118300, 114200],
    ["5.5.04", "Acreditación anticipada", "", "", 28, 41200, 43800, 47900, 0],
    ["4.2.02", "Rendimiento de la cuenta de cobro", "", "", 28, 27800, 29900, 32600, 0],
    ["5.4.01", "Monotributo", "", "", 20, 96500, 96500, 96500, 96500],
    ["5.4.02", "Aportes del titular", "", "", 20, 84200, 84200, 84200, 84200],
    ["5.4.03", "Ingresos Brutos simplificado", "", "", 20, 61300, 61300, 61300, 61300],
    ["5.7.01", "Vidriera rota", n, "", 26, 0, 0, 75000, 0],
    ["4.3.01", "Venta de una cafetera usada", c, "", 23, 0, 0, 40000, 0]
  ];
  var MOVIMIENTOS = [];
  FILAS.forEach(function (f) {
    MESES.forEach(function (mes, i) {
      var importe = Math.round(f[5 + i] * 100);
      if (importe) MOVIMIENTOS.push({ id: MOVIMIENTOS.length + 101, mes: mes.id, dia: f[4], cuenta: f[0], concepto: f[1], suc: f[2], turno: f[3], importe: importe, comun: f[9] || "" });
    });
  });
  // Medios de pago (solo se ven en el Inicio) y propinas, en centavos. Son de todo el negocio y no suman en A a F.
  var MEDIOS = {
    "2026-10": [["Mercado Pago", 391240000], ["Efectivo", 258690000], ["Tarjeta de débito", 142100000], ["Tarjeta de crédito", 97500000]],
    "2026-11": [["Mercado Pago", 442185000], ["Efectivo", 271930000], ["Tarjeta de débito", 159420000], ["Tarjeta de crédito", 111000000]],
    "2026-12": []
  };
  var PROPINAS = {
    "2026-09": { cobradas: 32780000, repartidas: 32780000 }, "2026-10": { cobradas: 34210000, repartidas: 34210000 },
    "2026-11": { cobradas: 38645000, repartidas: 31200000 }, "2026-12": { cobradas: 0, repartidas: 0 }
  };
  var datos = { MESES: MESES, SUCURSALES: SUCURSALES, TURNOS: TURNOS, CAJAS: CAJAS, ESTRUCTURA: ESTRUCTURA, CUENTAS: CUENTAS, MOVIMIENTOS: MOVIMIENTOS, MEDIOS: MEDIOS, PROPINAS: PROPINAS };
  raiz.DATOS = datos;
})(globalThis);
