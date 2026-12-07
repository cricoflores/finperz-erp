// finperz · prototipo navegable de la app.
// Todo es inventado: Ana Ejemplo, Café Ejemplo y Software Ejemplo, bancos Norte y Sur.
// El estado se guarda en el navegador (localStorage) y se puede volver a los datos de ejemplo desde el menú de la persona.
(function () {
  "use strict";

  /* ================= Utilidades ================= */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function miles(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "."); }
  function fmt(n) { var p = Math.abs(n).toFixed(2).split("."); return "$ " + miles(p[0]) + "," + p[1]; }
  function fmtEntero(n) { return "$ " + miles(Math.round(Math.abs(n))); }
  function firmado(n) { return (n < 0 ? "− " : "+ ") + fmt(n); }
  function corto(n) {
    var a = Math.abs(n), s = n < 0 ? "− " : "";
    if (a >= 1e6) return s + "$ " + (a / 1e6).toFixed(2).replace(".", ",") + " M";
    return s + fmtEntero(a);
  }
  function pct(n, d) { return (n).toFixed(d === undefined ? 1 : d).replace(".", ",") + " %"; }
  function variacion(a, b) { var v = (a / b - 1) * 100; return { v: v, txt: (v < 0 ? "− " : "+ ") + pct(Math.abs(v)) }; }
  function parsear(t) { t = String(t || "").replace(/\s|\$/g, ""); if (t.indexOf(",") >= 0) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); var n = parseFloat(t); return isNaN(n) ? 0 : Math.round(n * 100) / 100; }
  function nro(n) { return "N.º " + String(n).padStart(4, "0"); }
  var DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  var MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  function fdate(iso) { var p = iso.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fcorta(iso) { var p = iso.split("-"); return p[2] + "/" + p[1]; }
  function flarga(iso) { var d = fdate(iso); return DIAS[d.getDay()] + " " + d.getDate() + " de " + MESES[d.getMonth()]; }
  function sinTildes(s) { return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
  var HOY = "2026-12-07";
  var reducido = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ================= Íconos (trazo 1,6, currentColor) ================= */
  var IC = {
    oficina: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M3 12.5h18"/>',
    inicio: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>',
    ventas: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    compras: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.6 12.2a1 1 0 0 0 1 .8h9.7a1 1 0 0 0 1-.8L21 7H6"/>',
    stock: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/>',
    tesoreria: '<path d="M3 21h18"/><path d="M4 10h16"/><path d="M12 3 4 7h16z"/><path d="M6 10v8M10 10v8M14 10v8M18 10v8"/>',
    cierre: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="m9 13 2 2 4-4"/>',
    importar: '<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    bandeja: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z"/>',
    movimientos: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    libro: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3"/>',
    informes: '<path d="M5 20V11M11 20V5M17 20v-7M3 20h18"/>',
    estudio: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    luna: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    chev: '<path d="m7 10 5 5 5-5"/>',
    der: '<path d="m9 6 6 6-6 6"/>',
    flecha: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    atras: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    buscar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    nocierra: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
    cierra: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.5 2.5L16 9.5"/>',
    girando: '<path d="M12 3a9 9 0 1 0 9 9"/>',
    deshacer: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    billetera: '<path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6"/><path d="M16 14h.01"/>',
    tarjeta: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6 15h4"/>',
    candado: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    regla: '<path d="M6 3v12"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
    archivo: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
    lapiz: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    filtro: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
    tacho: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    banco: '<path d="M3 21h18"/><path d="M4 10h16"/><path d="M12 3 4 7h16z"/><path d="M6 10v8M10 10v8M14 10v8M18 10v8"/>',
    afuera: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    persona: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    play: '<path d="M7 4.5v15l12-7.5z"/>'
  };
  function ic(n, cls) { return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" aria-hidden="true">' + (IC[n] || "") + "</svg>"; }

  /* ================= Datos inventados ================= */
  var NEG = {
    cafe: {
      id: "cafe", nombre: "Café Ejemplo", ini: "CE", forma: "Café Ejemplo SAS", cuit: "30-00000000-1", condicion: "Responsable inscripto",
      mes: "noviembre", mesTitulo: "Noviembre 2026", proximo: 455,
      cuentas: [["1.1.01", "Caja del local"], ["1.1.02", "Banco Norte"], ["1.1.03", "Banco Sur"], ["1.1.04", "Billetera virtual"], ["1.1.05", "Tarjetas a cobrar"],
        ["2.1.01", "Proveedores"], ["2.1.02", "Sueldos a pagar"], ["3.1.02", "Cuenta particular de socios"],
        ["4.1.01", "Ventas salón"], ["4.1.02", "Ventas delivery propio"], ["4.1.03", "Ventas apps de delivery"],
        ["5.1.01", "Mercadería (costo)"], ["5.2.01", "Sueldos y cargas"], ["5.2.02", "Alquiler"], ["5.2.03", "Servicios"], ["5.2.04", "Comisiones de cobro"],
        ["5.2.05", "Mantenimiento y limpieza"], ["5.2.06", "Otros gastos"], ["5.2.07", "Gastos bancarios"], ["5.3.01", "Intereses del préstamo"]],
      asientos: [
        { n: 441, f: "2026-11-01", c: "Ventas del 01/11", o: "Fudo", ref: "ventas-noviembre.xlsx · renglón 12", l: [["1.1.01", 212400, 0], ["1.1.05", 398600, 0], ["4.1.01", 0, 611000]] },
        { n: 442, f: "2026-11-03", c: "Compra de mercadería · Distribuidora Modelo", o: "Gestión", ref: "Factura A 0004-00012345 (inventada), cargada en Compras", l: [["5.1.01", 482300, 0], ["2.1.01", 0, 482300]] },
        { n: 443, f: "2026-11-05", c: "Alquiler de noviembre", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 18", l: [["5.2.02", 2100000, 0], ["1.1.02", 0, 2100000]] },
        { n: 444, f: "2026-11-08", c: "Liquidación de tarjetas", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 31", l: [["1.1.02", 1236420, 0], ["5.2.04", 48180, 0], ["1.1.05", 0, 1284600]] },
        { n: 445, f: "2026-11-10", c: "Ventas de apps de delivery · semana 2", o: "Fudo", ref: "ventas-noviembre.xlsx · renglón 88", l: [["1.1.04", 640200, 0], ["4.1.03", 0, 640200]] },
        { n: 446, f: "2026-11-12", c: "Sueldos de octubre pagados", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 44", l: [["2.1.02", 3890000, 0], ["1.1.02", 0, 3890000]] },
        { n: 447, f: "2026-11-14", c: "Ventas del 14/11", o: "Fudo", ref: "ventas-noviembre.xlsx · renglón 214", l: [["1.1.01", 198700, 0], ["1.1.05", 421900, 0], ["4.1.01", 0, 620600]] },
        { n: 448, f: "2026-11-14", c: "Gastos de caja del 14/11", o: "Fudo", ref: "gastos-caja-noviembre.xlsx · renglón 37", l: [["5.2.05", 12300, 0], ["1.1.01", 0, 12300]] },
        { n: 449, f: "2026-11-18", c: "Luz del local", o: "Extracto", ref: "Banco Sur · extracto de noviembre · línea 9", l: [["5.2.03", 312450, 0], ["1.1.03", 0, 312450]] },
        { n: 450, f: "2026-11-20", c: "Pago a Distribuidora Modelo", o: "Gestión", ref: "Pago cargado en Compras · orden de pago 0001-00000077", l: [["2.1.01", 482300, 0], ["1.1.02", 0, 482300]] },
        { n: 451, f: "2026-11-22", c: "Ajuste de redondeo de caja", o: "A mano", ref: "Cargado por Ana Ejemplo el 23/11", l: [["5.2.06", 1250, 0], ["1.1.01", 0, 1250]] },
        { n: 452, f: "2026-11-25", c: "Intereses del préstamo", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 63", l: [["5.3.01", 318400, 0], ["1.1.02", 0, 318400]] },
        { n: 453, f: "2026-11-28", c: "Ventas delivery propio · semana 4", o: "Fudo", ref: "ventas-noviembre.xlsx · renglón 402", l: [["1.1.04", 702880, 0], ["4.1.02", 0, 702880]] },
        { n: 454, f: "2026-11-30", c: "Sueldos de noviembre (devengado)", o: "A mano", ref: "Cargado por Ana Ejemplo el 01/12", l: [["5.2.01", 4230000, 0], ["2.1.02", 0, 4230000]] }
      ],
      bandeja: [
        { id: "b1", f: "2026-11-21", txt: "DISTRIBUIDORA MODELO SRL TRF 000123", de: "Banco Norte · extracto de noviembre", monto: -356900, prop: "2.1.01", contra: "1.1.02", por: "Regla: “DISTRIBUIDORA MODELO” va a Proveedores", conf: 3 },
        { id: "b2", f: "2026-11-24", txt: "FIBRA VELOZ INTERNET DEB AUT", de: "Banco Sur · extracto de noviembre", monto: -28900, prop: "5.2.03", contra: "1.1.03", por: "Se parece a 3 pagos anteriores a Servicios", conf: 2 },
        { id: "b3", f: "2026-11-26", txt: "TRF A ANA EJEMPLO CA 0000-EJEMPLO", de: "Banco Norte · extracto de noviembre", monto: -250000, prop: "3.1.02", contra: "1.1.02", tipo: "retiro", por: "La cuenta de destino es tuya, personal", conf: 3 },
        { id: "b4", f: "2026-11-27", txt: "Ventas · medio de pago “QR Ejemplo Pagos”", de: "Fudo · ventas-noviembre.xlsx", monto: 184350, prop: "4.1.01", contra: null, tipo: "medio", medio: "QR Ejemplo Pagos", conf: 0 },
        { id: "b5", f: "2026-11-29", txt: "COMISION MANTENIMIENTO CUENTA", de: "Banco Sur · extracto de noviembre", monto: -9680, prop: "5.2.04", contra: "1.1.03", por: "Dice “COMISION”, como las de tarjetas", conf: 1 }
      ],
      m: {
        ventas: { act: 18426300, ant: 17102850, anio: 12940100 }, tickets: { act: 1987, ant: 1954 }, ticketTitulo: "Ticket promedio", ticketUnidad: "tickets",
        resultado: { act: 2250670, ant: 1495740 },
        serie: [14986200, 11843900, 12355700, 13620300, 14108800, 14795100, 15930600, 15204400, 16433900, 16208700, 17102850, 18426300],
        canales: [["Salón", 11424306], ["Delivery propio", 2579682], ["Apps de delivery", 4422312]],
        gastos: [["Mercadería (costo)", 6745180], ["Sueldos y cargas", 4230000], ["Alquiler", 2100000], ["Comisiones de cobro", 1034900], ["Servicios", 948700], ["Mantenimiento y limpieza", 412300], ["Otros gastos", 386150], ["Intereses del préstamo", 318400]],
        dinero: [["Caja del local", 384200], ["Banco Norte", 2915640.55], ["Banco Sur", 1108300], ["Billetera virtual", 642910.30]]
      },
      accesos: { ventas: "Hoy: $ 612.400,00 en 64 tickets", compras: "3 facturas vencen esta semana", stock: "2 insumos por debajo del mínimo", tesoreria: null }
    },
    software: {
      id: "software", nombre: "Software Ejemplo", ini: "SE", forma: "Ana Ejemplo (monotributo)", cuit: "27-00000000-0", condicion: "Monotributo",
      mes: "noviembre", mesTitulo: "Noviembre 2026", proximo: 207,
      cuentas: [["1.1.01", "Banco Norte"], ["1.1.02", "Billetera virtual"], ["1.2.01", "Clientes · lo que te deben"], ["3.1.01", "Retiros de la titular"],
        ["4.1.01", "Ventas de abonos"], ["4.1.02", "Ventas de proyectos"], ["4.1.03", "Soporte por hora"],
        ["5.2.01", "Servicios en la nube"], ["5.2.02", "Monotributo"], ["5.2.03", "Software y licencias"], ["5.2.04", "Coworking"], ["5.2.05", "Otros gastos"]],
      asientos: [
        { n: 201, f: "2026-11-01", c: "Abonos de noviembre facturados", o: "Gestión", ref: "11 facturas C emitidas en Ventas", l: [["1.2.01", 1320000, 0], ["4.1.01", 0, 1320000]] },
        { n: 202, f: "2026-11-05", c: "Coworking de noviembre", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 4", l: [["5.2.04", 180000, 0], ["1.1.01", 0, 180000]] },
        { n: 203, f: "2026-11-10", c: "Cobranza de abonos", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 12", l: [["1.1.01", 1320000, 0], ["1.2.01", 0, 1320000]] },
        { n: 204, f: "2026-11-15", c: "Servicios en la nube", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 19", l: [["5.2.01", 214000, 0], ["1.1.01", 0, 214000]] },
        { n: 205, f: "2026-11-20", c: "Monotributo de noviembre", o: "Extracto", ref: "Banco Norte · extracto de noviembre · línea 27", l: [["5.2.02", 47320, 0], ["1.1.01", 0, 47320]] },
        { n: 206, f: "2026-11-28", c: "Proyecto web para un cliente", o: "Gestión", ref: "Factura C 0002-00000031 (inventada)", l: [["1.2.01", 440000, 0], ["4.1.02", 0, 440000]] }
      ],
      bandeja: [],
      m: {
        ventas: { act: 1920000, ant: 1760000, anio: 1240000 }, tickets: { act: 11, ant: 10 }, ticketTitulo: "Abono promedio", ticketUnidad: "clientes con abono", ticketBase: 1320000,
        resultado: { act: 1105000, ant: 980000 },
        serie: [1240000, 1180000, 1260000, 1310000, 1390000, 1420000, 1500000, 1560000, 1610000, 1700000, 1760000, 1920000],
        canales: [["Abonos mensuales", 1320000], ["Proyectos", 440000], ["Soporte por hora", 160000]],
        gastos: [["Otros gastos", 275180], ["Servicios en la nube", 214000], ["Coworking", 180000], ["Software y licencias", 98500], ["Monotributo", 47320]],
        dinero: [["Banco Norte", 1984900], ["Billetera virtual", 400000]]
      },
      accesos: { ventas: "2 abonos de diciembre para facturar", compras: "Nada para pagar esta semana", stock: "Este negocio no usa stock", tesoreria: null }
    }
  };
  var TOPE = { cuit: "27-00000000-0", titular: "Ana Ejemplo", categoria: "D", tope: 22000000 };
  var PERSONAL = {
    cuentas: [{ id: "bn", n: "Banco Norte · caja de ahorro", s: 1284350 }, { id: "bv", n: "Billetera virtual", s: 312640.5 }, { id: "ef", n: "Efectivo", s: 48000 }],
    // p: presupuesto de diciembre · g: gastado al 07/12 · sobra: lo que quedó de noviembre · arr: pasa lo que sobra al mes siguiente
    rubros: [
      { id: "super", n: "Súper y almacén", p: 420000, g: 318540, sobra: 35000, arr: true },
      { id: "salidas", n: "Salidas", p: 150000, g: 162300, sobra: 0, arr: false },
      { id: "transporte", n: "Transporte", p: 90000, g: 41200, sobra: 12400, arr: false },
      { id: "servicios", n: "Servicios", p: 210000, g: 151300, sobra: 0, arr: false },
      { id: "salud", n: "Salud", p: 80000, g: 22000, sobra: 18000, arr: true },
      { id: "hogar", n: "Hogar", p: 120000, g: 103600, sobra: 0, arr: false }
    ],
    tarjetas: [{ id: "visa", n: "Visa Banco Norte", vence: "2026-12-10", s: 412380 }, { id: "master", n: "Mastercard Banco Sur", vence: "2026-12-17", s: 186720.4 }],
    metas: [
      { id: "emergencia", n: "Fondo de emergencia", objetivo: 1500000, ahorrado: 960000, fecha: "2027-06-30" },
      { id: "vacaciones", n: "Vacaciones en la costa", objetivo: 900000, ahorrado: 315000, fecha: "2027-01-15" }
    ],
    cuotas: [
      { tarjeta: "Visa Banco Norte", que: "Heladera", n: 4, de: 12, cuota: 58300 },
      { tarjeta: "Visa Banco Norte", que: "Zapatillas", n: 2, de: 3, cuota: 24900 },
      { tarjeta: "Mastercard Banco Sur", que: "Notebook", n: 7, de: 18, cuota: 41250 }
    ],
    prestamo: { n: "Préstamo personal · Banco Sur", n_: 9, de: 24, cuota: 96800, proxima: "2026-12-15", tasa: "Tasa fija (inventada)" },
    pareja: "Leo Ejemplo",
    compartidos: [
      { desc: "Súper del sábado", monto: 64000, pago: "yo", mia: 50, f: "2026-12-05" },
      { desc: "Luz de noviembre", monto: 38600, pago: "otro", mia: 50, f: "2026-12-03" },
      { desc: "Regalo para la abuela", monto: 45000, pago: "yo", mia: 60, f: "2026-12-01" }
    ]
  };
  var DIAS_QUEDAN = 25; // del 07/12 al 31/12, contando hoy
  var PRONTO = {
    ventas: ["Ventas llega pronto.", "A quién le vendiste, cuánto y qué te deben.", ["Clientes y cuentas corrientes", "Ventas del día por canal y medio de pago", "Cobranzas de tarjetas, QR y apps", "Facturación electrónica ARCA, después de la v1"]],
    compras: ["Compras llega pronto.", "A quién le compraste, qué le debés y cuándo vence.", ["Proveedores", "Facturas de compra y gastos", "Lo que vence esta semana", "Cargar una factura con una foto, más adelante"]],
    stock: ["Stock llega pronto.", "Qué tenés, cuánto vale y cuánto se fue en lo que vendiste.", ["Productos e insumos", "Conteos de fin de mes", "Costo de la mercadería vendida", "Recetas, más adelante"]],
    tesoreria: ["Tesorería llega pronto.", "Dónde está la plata hoy y qué hay que pagar o cobrar.", ["Caja, bancos y billeteras", "Lo que entra y lo que sale esta semana", "Transferencias entre cuentas"]],
    importar: ["Importar llega pronto.", "Subís el archivo y finperz lo deja en la bandeja con una cuenta propuesta.", ["Ventas y gastos de caja de Fudo", "Extractos de bancos y billeteras", "Resúmenes de tarjetas"]],
    libro: ["El libro llega pronto.", "El mayor de cada cuenta, con sus movimientos y su saldo.", ["Mayor por cuenta", "Sumas y saldos", "Exportar a planilla"]],
    informes: ["Informes llega pronto.", "Lo que pasó en el mes, en tres miradas.", ["Estado de resultados", "Flujo de fondos", "Balance"]],
    estudio: ["Mi estudio llega pronto.", "Para contadores: tus clientes, el estado de su mes y tu equipo, en un solo lugar.", ["Clientes con el estado del cierre", "Equipo y roles: titular, contador y auxiliar", "Vencimientos, más adelante"]]
  };
  var SECCIONES = {
    inicio: "Inicio", ventas: "Ventas", compras: "Compras", stock: "Stock", tesoreria: "Tesorería",
    cierre: "Tablero de cierre", importar: "Importar", bandeja: "Bandeja", movimientos: "Movimientos", libro: "Libro", informes: "Informes"
  };

  /* ================= Estado (localStorage con try/catch) ================= */
  var CLAVE = "finperz-app-v1";
  function base() {
    return { negocio: "cafe", hechos: [], metricas: ["ventas", "resultado", "plata", "gasto"], bandeja: {}, reglas: [], extras: { cafe: [], software: [] },
      revertidos: { cafe: {}, software: {} }, cajaArreglada: false, cerrado: {}, gastos: [], ingresos: [], avisos: [],
      finTab: "resumen", presup: {}, categorias: [], arrastre: {}, metas: {}, chat: [], saldadoIdx: null };
  }
  var S = (function () {
    var b = base(), d = null;
    try { d = JSON.parse(localStorage.getItem(CLAVE) || "null"); } catch (e) { d = null; }
    if (d && typeof d === "object") for (var k in b) if (Object.prototype.hasOwnProperty.call(d, k)) b[k] = d[k];
    return b;
  })();
  function guardar() { try { localStorage.setItem(CLAVE, JSON.stringify(S)); } catch (e) { /* sin almacenamiento: sigue andando en memoria */ } }

  var ui = { bandejaTab: "esperando", corrigiendo: null, personalizar: false, revertir: null, capa: null, carga: null, corriendo: false, resultadoCierre: null, filtrosAbiertos: false, mapeo: {} };
  var F = { desde: "2026-11-01", hasta: "2026-11-30", cuenta: "", origen: "", q: "" };

  /* ================= Cálculos ================= */
  function nombreCuenta(neg, cod) { var c = neg.cuentas.filter(function (x) { return x[0] === cod; })[0]; return c ? c[1] : cod; }
  function pendientes(neg) { return neg.bandeja.filter(function (b) { return !S.bandeja[neg.id + ":" + b.id]; }); }
  function confirmados(neg) { return neg.bandeja.filter(function (b) { return S.bandeja[neg.id + ":" + b.id]; }); }
  function asientos(neg) {
    return neg.asientos.concat(S.extras[neg.id] || []).slice().sort(function (a, b) { return a.f === b.f ? b.n - a.n : (a.f < b.f ? 1 : -1); });
  }
  function asiento(neg, n) { return asientos(neg).filter(function (a) { return a.n === n; })[0]; }
  function total(a) { return a.l.reduce(function (s, x) { return s + x[1]; }, 0); }
  function proximoNro(neg) { var t = asientos(neg).reduce(function (m, a) { return Math.max(m, a.n); }, 0); return Math.max(t + 1, neg.proximo); }
  function controles(neg) {
    var p = pendientes(neg).length;
    if (neg.id === "software") {
      return [
        { id: "s1", que: "Facturas emitidas contra el libro", det: "11 abonos y 1 proyecto: " + fmt(1760000) + " en los dos lados.", estado: "cierra" },
        { id: "s2", que: "Banco Norte contra el extracto", det: "Saldo al 30/11: " + fmt(1984900) + " en el extracto y en el libro.", estado: "cierra" },
        { id: "s3", que: "Bandeja vacía", det: p ? p + " renglones esperando." : "No queda nada sin cuenta.", estado: p ? "esperando" : "cierra" },
        { id: "s4", que: "Billetera virtual contra el resumen", det: "Saldo al 30/11: " + fmt(400000) + ".", estado: "cierra" }
      ];
    }
    var retiro = !!S.bandeja["cafe:b3"];
    return [
      { id: "c1", que: "Ventas de Fudo contra el libro", det: fmt(18426300) + " en Fudo y en el libro.", estado: "cierra" },
      { id: "c2", que: "Caja del local contra Fudo", det: S.cajaArreglada ? "Saldo al 30/11: " + fmt(384200) + " en Fudo y en el libro." : "Se separa desde el sábado 14/11: diferencia de " + firmado(-18400) + ".", estado: S.cajaArreglada ? "cierra" : "nocierra", ir: "dia" },
      { id: "c3", que: "Bandeja vacía", det: p ? (p === 1 ? "1 renglón esperando una cuenta." : p + " renglones esperando una cuenta.") : "No queda nada sin cuenta.", estado: p ? "esperando" : "cierra", ir: "bandeja" },
      { id: "c4", que: "Banco Norte contra el extracto", det: "Saldo al 30/11: " + fmt(2915640.55) + " en el extracto y en el libro.", estado: "cierra" },
      { id: "c5", que: "Cuenta particular de socios", det: retiro ? "Los retiros del mes están clasificados." : "Falta clasificar un retiro del 26/11 que está en la bandeja.", estado: retiro ? "cierra" : "esperando", ir: retiro ? null : "bandeja" },
      { id: "c6", que: "Billetera virtual contra el resumen", det: "Saldo al 30/11: " + fmt(642910.30) + ".", estado: "cierra" }
    ];
  }
  function resumenCierre(neg) { var c = controles(neg); return { ok: c.filter(function (x) { return x.estado === "cierra"; }).length, total: c.length, lista: c }; }
  function personal() {
    var cuentas = PERSONAL.cuentas.map(function (c) { return { id: c.id, n: c.n, s: c.s }; });
    var tarjetas = PERSONAL.tarjetas.map(function (t) { return { id: t.id, n: t.n, vence: t.vence, s: t.s }; });
    var rubros = PERSONAL.rubros.concat(S.categorias || []).map(function (r) {
      var p = S.presup && S.presup[r.id] !== undefined ? S.presup[r.id] : r.p;
      var arr = S.arrastre && S.arrastre[r.id] !== undefined ? S.arrastre[r.id] : !!r.arr;
      return { id: r.id, n: r.n, p: p, g: r.g || 0, sobra: r.sobra || 0, arr: arr, nueva: !!r.nueva };
    });
    var saldo = S.saldadoIdx !== null && S.saldadoIdx !== undefined;
    var compartidos = saldo ? [] : PERSONAL.compartidos.slice();
    S.ingresos.forEach(function (i) { cuentas.forEach(function (c) { if (c.id === i.cuenta) c.s += i.monto; }); });
    S.gastos.forEach(function (g, gi) {
      var parte = g.comp ? g.monto * g.comp / 100 : g.monto;
      var cat = rubros.filter(function (r) { return r.id === g.rubro; })[0] || rubros[0];
      cat.g += parte;
      cuentas.forEach(function (c) { if (c.id === g.medio) c.s -= g.monto; });
      tarjetas.forEach(function (t) { if (t.id === g.medio) t.s += g.monto; });
      if (g.comp && !(saldo && gi < S.saldadoIdx)) compartidos.unshift({ desc: g.desc, monto: g.monto, pago: "yo", mia: g.comp, f: g.fecha });
    });
    rubros.forEach(function (r) { r.tope = r.p + (r.arr ? r.sobra : 0); r.ratio = r.tope ? r.g / r.tope : 0; r.estado = r.ratio >= 1 ? "pasado" : r.ratio >= .8 ? "aviso" : "ok"; });
    var disp = cuentas.reduce(function (s, c) { return s + c.s; }, 0);
    var gast = rubros.reduce(function (s, r) { return s + r.g; }, 0), pres = rubros.reduce(function (s, r) { return s + r.tope; }, 0);
    var tarj = tarjetas.reduce(function (s, t) { return s + t.s; }, 0);
    var teDeben = 0, debes = 0;
    compartidos.forEach(function (c) { if (c.pago === "yo") teDeben += c.monto * (100 - c.mia) / 100; else debes += c.monto * c.mia / 100; });
    var metas = PERSONAL.metas.map(function (m) { return { id: m.id, n: m.n, objetivo: m.objetivo, fecha: m.fecha, ahorrado: m.ahorrado + ((S.metas || {})[m.id] || 0) }; });
    return { cuentas: cuentas, tarjetas: tarjetas, rubros: rubros, disp: disp, gast: gast, pres: pres, tarj: tarj, compartidos: compartidos, teDeben: teDeben, debes: debes, metas: metas };
  }
  function suma(arr) { return arr.reduce(function (s, x) { return s + x[1]; }, 0); }
  function topeUsado() { return NEG.software.m.serie.reduce(function (s, x) { return s + x; }, 0); }

  /* ================= Ruteo por hash ================= */
  function ruta() {
    var p = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (!p.length || p[0] === "oficina") return { vista: "oficina" };
    if (p[0] === "estudio") return { vista: "pronto", sec: "estudio" };
    var neg = NEG[p[0]];
    if (!neg) return { vista: "oficina" };
    var sec = SECCIONES[p[1]] ? p[1] : "inicio";
    var vista = { inicio: "inicio", cierre: "cierre", bandeja: "bandeja", movimientos: "movimientos" }[sec] || "pronto";
    return { vista: vista, neg: neg, sec: sec, param: p[2] ? parseInt(p[2], 10) : null };
  }
  var R = ruta(), rutaPrevia = "";

  /* ================= Marco: barra lateral, encabezado, barra inferior ================= */
  function negActual() { return NEG[S.negocio] || NEG.cafe; }
  function navLink(href, icono, texto, activo, extra) {
    return '<li><a href="' + href + '"' + (activo ? ' aria-current="page"' : "") + ">" + ic(icono) + "<span>" + texto + "</span>" + (extra || "") + "</a></li>";
  }
  function selectores(dentroDelCajon) {
    var enNeg = !!R.neg, n = negActual();
    return '<button class="sel sel-oficina" type="button" data-act="menu-oficina" aria-haspopup="menu" aria-expanded="false">' + ic("oficina") +
      '<span class="txt">Mi oficina</span>' + ic("chev", "chev") + "</button>" +
      (dentroDelCajon ? "" : '<span class="barra" aria-hidden="true">/</span>') +
      '<button class="sel sel-negocio" type="button" data-act="menu-negocio" aria-haspopup="menu" aria-expanded="false" aria-label="Elegir negocio">' +
      (enNeg ? '<span class="chip-ini" aria-hidden="true">' + n.ini + '</span><span class="txt">' + n.nombre + "</span>" : '<span class="txt vacio"><span class="solo-ancho">Elegí un negocio</span><span class="solo-movil">Negocios</span></span>') + ic("chev", "chev") + "</button>";
  }
  function pintarLado() {
    var n = negActual(), s = R.neg ? R.sec : null, p = pendientes(n).length;
    var pronto = '<span class="pronto">Pronto</span>';
    $("#lado").innerHTML =
      '<div class="lado-cab"><a class="logo" href="#/oficina" aria-label="finperz, ir a tu oficina">finperz<i aria-hidden="true"></i></a>' +
      '<button class="redondo hamburguesa" type="button" data-act="cerrar-cajon" aria-label="Cerrar el menú">' + ic("x") + "</button></div>" +
      '<div class="lado-sel">' + selectores(true) + "</div>" +
      '<ul class="nav">' + navLink("#/oficina", "oficina", "Mi oficina", R.vista === "oficina") + "</ul>" +
      '<div class="negocio-cab"><span class="label">Negocio</span><strong>· ' + n.nombre + "</strong></div>" +
      '<ul class="nav">' + navLink("#/" + n.id + "/inicio", "inicio", "Inicio", s === "inicio") + "</ul>" +
      '<div class="nav-grupo"><div class="nav-titulo"><span class="label">Gestión</span></div><ul class="nav">' +
      navLink("#/" + n.id + "/ventas", "ventas", "Ventas", s === "ventas", pronto) +
      navLink("#/" + n.id + "/compras", "compras", "Compras", s === "compras", pronto) +
      navLink("#/" + n.id + "/stock", "stock", "Stock", s === "stock", pronto) +
      navLink("#/" + n.id + "/tesoreria", "tesoreria", "Tesorería", s === "tesoreria", pronto) + "</ul></div>" +
      '<div class="nav-grupo"><div class="nav-titulo"><span class="label">Contabilidad</span></div><ul class="nav">' +
      navLink("#/" + n.id + "/cierre", "cierre", "Tablero de cierre", s === "cierre", S.cerrado[n.id] ? ic("candado") : "") +
      navLink("#/" + n.id + "/importar", "importar", "Importar", s === "importar", pronto) +
      navLink("#/" + n.id + "/bandeja", "bandeja", "Bandeja", s === "bandeja", p ? '<span class="cuenta-badge" aria-label="' + p + ' esperando">' + p + "</span>" : "") +
      navLink("#/" + n.id + "/movimientos", "movimientos", "Movimientos", s === "movimientos") +
      navLink("#/" + n.id + "/libro", "libro", "Libro", s === "libro", pronto) +
      navLink("#/" + n.id + "/informes", "informes", "Informes", s === "informes", pronto) + "</ul></div>" +
      '<div class="lado-pie"><span class="label">Prototipo · datos inventados</span><button class="link chico muted reiniciar-movil" type="button" data-act="reiniciar" style="margin-top:8px">Volver a los datos de ejemplo</button></div>';
  }
  function temaActual() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function pintarTop() {
    var osc = temaActual() === "dark";
    $("#top").innerHTML =
      '<button class="redondo hamburguesa" type="button" data-act="abrir-cajon" aria-label="Abrir el menú" aria-controls="lado">' + ic("menu") + "</button>" +
      '<a class="logo logo-movil" href="#/oficina" aria-label="finperz, ir a tu oficina">finperz<i aria-hidden="true"></i></a>' +
      '<div class="selectores">' + selectores(false) + "</div>" +
      '<div class="top-der">' + (R.neg ? '<span class="periodo">' + R.neg.mesTitulo + "</span>" : "") +
      '<button class="redondo" type="button" data-act="tema" aria-label="' + (osc ? "Cambiar a modo claro" : "Cambiar a modo oscuro") + '">' + ic(osc ? "sol" : "luna") + "</button>" +
      '<button class="avatar" type="button" data-act="menu-usuario" aria-haspopup="menu" aria-expanded="false" aria-label="Ana Ejemplo, opciones">AE</button></div>';
  }
  function pintarAbajo() {
    var n = negActual(), p = pendientes(n).length, s = R.neg ? R.sec : null;
    function a(href, icono, txt, act, extra) { return '<a href="' + href + '"' + (act ? ' aria-current="page"' : "") + ">" + ic(icono) + "<span>" + txt + "</span>" + (extra || "") + "</a>"; }
    $("#abajo").innerHTML = a("#/oficina", "oficina", "Oficina", R.vista === "oficina") + a("#/" + n.id + "/inicio", "inicio", "Inicio", s === "inicio") +
      a("#/" + n.id + "/bandeja", "bandeja", "Bandeja", s === "bandeja", p ? '<span class="cuenta-badge">' + p + "</span>" : "") +
      a("#/" + n.id + "/movimientos", "movimientos", "Movimientos", s === "movimientos");
  }

  /* ================= Pantalla 1: Oficina ================= */
  function tareas() {
    var c = NEG.cafe, p = pendientes(c).length;
    var t = [
      { id: "bandeja", prio: "alta", que: p ? (p === 1 ? "1 renglón espera una cuenta en la bandeja" : p + " renglones esperan una cuenta en la bandeja") : "La bandeja quedó vacía", donde: "Café Ejemplo", extra: "Hace falta para cerrar noviembre", href: "#/cafe/bandeja", auto: p === 0 },
      { id: "caja", prio: "alta", que: "La caja del local no cierra desde el sábado 14/11", donde: "Café Ejemplo", extra: "Diferencia de " + fmt(18400), href: "#/cafe/cierre", auto: S.cajaArreglada },
      { id: "visa", prio: "media", que: "Pagá la Visa Banco Norte antes del jueves 10/12", donde: "Personal", extra: fmt(personal().tarjetas[0].s), act: "finanzas" },
      { id: "mono", prio: "media", que: "Pagá el monotributo de diciembre antes del 21/12", donde: "Software Ejemplo", extra: fmt(47320) },
      { id: "abonos", prio: "baja", que: "Facturá los abonos de diciembre a 2 clientes", donde: "Software Ejemplo", href: "#/software/ventas" }
    ];
    var orden = { alta: 0, media: 1, baja: 2 };
    t.forEach(function (x) { x.hecho = x.auto || S.hechos.indexOf(x.id) >= 0; });
    return t.sort(function (a, b) { return (a.hecho - b.hecho) || (orden[a.prio] - orden[b.prio]); });
  }
  var CATALOGO = [
    { id: "ventas", t: "Ventas de tus negocios", v: function () { return NEG.cafe.m.ventas.act + NEG.software.m.ventas.act; }, d: function () { var a = NEG.cafe.m.ventas.ant + NEG.software.m.ventas.ant; return variacion(NEG.cafe.m.ventas.act + NEG.software.m.ventas.act, a).txt + " contra octubre"; } },
    { id: "resultado", t: "Resultado sumado de noviembre", v: function () { return NEG.cafe.m.resultado.act + NEG.software.m.resultado.act; }, d: function () { return "Café Ejemplo y Software Ejemplo"; } },
    { id: "plata", t: "Caja y bancos de tus negocios", v: function () { return suma(NEG.cafe.m.dinero) + suma(NEG.software.m.dinero); }, d: function () { return "Hoy, en 6 cuentas"; } },
    { id: "gasto", t: "Tu gasto de diciembre", v: function () { return personal().gast; }, d: function () { var p = personal(); return "De " + fmt(p.pres) + " de presupuesto"; } },
    { id: "disponible", t: "Tu plata disponible", v: function () { return personal().disp; }, d: function () { return "Bancos, billetera y efectivo"; } },
    { id: "deben", t: "Lo que te deben", v: function () { return 1886400; }, d: function () { return "Tarjetas a cobrar y clientes"; } },
    { id: "debes", t: "Lo que debés", v: function () { return 2360900; }, d: function () { return "Proveedores, sueldos y tarjetas"; } },
    { id: "tope", t: "Uso del tope del monotributo", v: function () { return topeUsado() / TOPE.tope * 100; }, pct: true, d: function () { return "CUIT " + TOPE.cuit; } }
  ];
  function vistaOficina() {
    var t = tareas(), pend = t.filter(function (x) { return !x.hecho; }).length;
    var hoy = flarga(HOY);
    var lista = t.map(function (x) {
      var cuerpo = '<div class="que">' + (x.href ? '<a class="link" href="' + x.href + '">' + x.que + "</a>" : x.act ? '<button class="link" type="button" data-act="' + x.act + '">' + x.que + "</button>" : x.que) + "</div>" +
        '<div class="meta"><span class="prio ' + x.prio + '">' + { alta: "Urgente", media: "Esta semana", baja: "Cuando puedas" }[x.prio] + "</span><span>· " + x.donde + "</span>" + (x.extra ? "<span>· " + x.extra + "</span>" : "") + "</div>";
      return '<li class="' + (x.hecho ? "hecho" : "") + '"><button class="tilde-btn" type="button" data-act="hecho" data-id="' + x.id + '" aria-pressed="' + x.hecho + '" aria-label="' + (x.hecho ? "Marcar como pendiente" : "Marcar como hecho") + '"' + (x.auto ? " disabled" : "") + ">" + ic("check") + "</button><div>" + cuerpo + "</div>" + (x.href ? '<a class="redondo" href="' + x.href + '" aria-label="Ir">' + ic("der") + "</a>" : "<span></span>") + "</li>";
    }).join("");

    var negs = [NEG.cafe, NEG.software].map(function (n) {
      var r = resumenCierre(n), m = n.m, cerrado = S.cerrado[n.id];
      var segs = ""; for (var i = 0; i < r.total; i++) segs += "<span" + (i < r.ok ? ' class="' + (cerrado ? "ink" : "on") + '"' : "") + "></span>";
      return '<a class="card neg-card" href="#/' + n.id + '/inicio">' +
        '<div class="tit"><span class="chip-ini" aria-hidden="true">' + n.ini + '</span><div><h3>' + n.nombre + '</h3><div class="chico muted">' + n.condicion + " · CUIT " + n.cuit + "</div></div>" + ic("flecha", "ir") + "</div>" +
        '<div class="tres"><div><div class="label">Ventas nov.</div><div class="v">' + corto(m.ventas.act) + '</div><div class="d">' + variacion(m.ventas.act, m.ventas.ant).txt + "</div></div>" +
        '<div><div class="label">Resultado</div><div class="v">' + corto(m.resultado.act) + '</div><div class="d">Margen ' + pct(m.resultado.act / m.ventas.act * 100) + "</div></div>" +
        '<div><div class="label">Caja y bancos</div><div class="v">' + corto(suma(m.dinero)) + '</div><div class="d">Hoy</div></div></div>' +
        '<div class="linea-cierre"><div class="segs" aria-hidden="true">' + segs + "</div><span>" +
        (cerrado ? "Noviembre cerrado" : "Cierre de noviembre: " + r.ok + " de " + r.total + " controles cierran") + "</span></div></a>";
    }).join("");

    var usado = topeUsado(), proporcion = usado / TOPE.tope, segsT = "";
    for (var i = 0; i < 10; i++) segsT += "<span" + (i < Math.round(proporcion * 10) ? ' class="on"' : "") + "></span>";
    var nivel = proporcion < .6 ? 1 : proporcion < .85 ? 2 : 3, nivelTxt = ["", "Tranquila", "Atenta", "Cerca del tope"][nivel];
    var semaforo = '<div class="card"><div class="card-cab"><h3>Monotributo, por CUIT.</h3><span class="label">Últimos 12 meses</span></div>' +
      '<div class="semaforo-fila"><div class="arriba"><div><strong class="small" style="font-weight:500">' + TOPE.titular + '</strong> <span class="chico muted">· CUIT ' + TOPE.cuit + " · Categoría " + TOPE.categoria + '</span></div>' +
      '<span class="luz"><span class="pts" aria-hidden="true"><i class="on"></i><i' + (nivel >= 2 ? ' class="on"' : "") + "></i><i" + (nivel >= 3 ? ' class="on"' : "") + "></i></span>" + nivelTxt + "</span></div>" +
      '<div class="segs" role="img" aria-label="Usaste el ' + pct(proporcion * 100, 0) + ' del tope">' + segsT + "</div>" +
      '<div class="chico muted">Facturaste ' + fmt(usado) + " de " + fmt(TOPE.tope) + ". Te quedan " + fmt(TOPE.tope - usado) + ". Suma Software Ejemplo.</div></div>" +
      '<div class="semaforo-fila"><div class="arriba"><div><strong class="small" style="font-weight:500">Café Ejemplo SAS</strong> <span class="chico muted">· CUIT ' + NEG.cafe.cuit + '</span></div><span class="luz muted">No aplica</span></div>' +
      '<div class="chico muted">Responsable inscripto: no tiene tope de monotributo.</div></div></div>';

    var p = personal();
    var finanzas = '<div class="card"><div class="card-cab"><h3>Tus finanzas.</h3><span class="label">Diciembre</span></div>' +
      '<div class="tres" style="margin-bottom:16px"><div><div class="label">Disponible</div><div class="v">' + corto(p.disp) + '</div></div><div><div class="label">Gastado</div><div class="v">' + corto(p.gast) + '</div><div class="d">de ' + corto(p.pres) + '</div></div><div><div class="label">Tarjetas</div><div class="v neg">' + corto(-p.tarj) + '</div><div class="d">a pagar</div></div></div>' +
      '<div class="barra-prog" style="margin-bottom:16px" role="img" aria-label="Gastaste el ' + pct(p.gast / p.pres * 100, 0) + ' del presupuesto"><span style="width:' + Math.min(100, p.gast / p.pres * 100) + '%"></span></div>' +
      '<button class="btn btn-sec btn-mini" type="button" data-act="finanzas">' + ic("billetera") + "Abrir Mis finanzas</button></div>";

    var elegidas = S.metricas.map(function (id) { return CATALOGO.filter(function (c) { return c.id === id; })[0]; }).filter(Boolean);
    var metricas = elegidas.map(function (c) {
      var v = c.v();
      return '<div class="card metrica"><span class="label">' + c.t + "</span>" +
        (c.pct ? '<div class="kpi">' + pct(v, 0) + "</div>" : '<div class="kpi" data-cuenta="' + v + '">' + corto(v) + "</div>") +
        '<div class="var">' + c.d() + "</div>" +
        (ui.personalizar ? '<button class="redondo quitar" type="button" data-act="quitar-metrica" data-id="' + c.id + '" aria-label="Quitar ' + c.t + '">' + ic("x") + "</button>" : "") + "</div>";
    }).join("") || '<div class="card muted small">No elegiste ninguna métrica. Sumá alguna desde Personalizar.</div>';
    var catalogo = ui.personalizar ? '<div class="catalogo" role="group" aria-label="Catálogo de métricas">' + CATALOGO.map(function (c) {
      return '<label><input type="checkbox" data-act="metrica" value="' + c.id + '"' + (S.metricas.indexOf(c.id) >= 0 ? " checked" : "") + ">" + c.t + "</label>";
    }).join("") + '</div><div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ink btn-mini" type="button" data-act="personalizar">Listo</button><button class="btn btn-tx" type="button" data-act="metricas-base">Volver a las de siempre</button></div>' : "";

    return '<div class="encabezado"><div><span class="label">/ ' + hoy.charAt(0).toUpperCase() + hoy.slice(1) + " · Mi oficina :</span><h1>Buen día, Ana.</h1>" +
      '<p class="bajada">' + (pend ? "Tenés " + pend + (pend === 1 ? " cosa" : " cosas") + " para hoy. Lo urgente va primero." : "No te queda nada para hoy.") + "</p></div></div>" +
      '<div class="grilla g-7-5"><section class="card" aria-labelledby="t-hoy"><div class="card-cab"><h2 id="t-hoy" style="font-size:24px">Para hoy.</h2><span class="label">' + pend + " pendientes</span></div>" +
      '<ul class="para-hoy">' + lista + "</ul></section>" + '<div class="grilla">' + finanzas + semaforo + "</div></div>" +
      '<section class="seccion" aria-labelledby="t-neg"><div class="seccion-cab"><h2 id="t-neg">Tus negocios.</h2><button class="btn btn-tx" type="button" data-act="sumar-negocio">' + ic("mas") + "Sumar un negocio</button></div>" +
      '<div class="grilla g2">' + negs + "</div></section>" +
      '<section class="seccion" aria-labelledby="t-met"><div class="seccion-cab"><h2 id="t-met">Tus métricas.</h2>' +
      (ui.personalizar ? "" : '<button class="btn btn-tx" type="button" data-act="personalizar">' + ic("lapiz") + "Personalizar</button>") + "</div>" +
      '<div class="metricas">' + metricas + "</div>" + catalogo + "</section>";
  }

  /* ================= Pantalla 2: Inicio del negocio ================= */
  function graficoSVG(neg) {
    var s = neg.m.serie, max = Math.max.apply(null, s) * 1.08, W = 600, H = 180, ancho = W / s.length, gap = 10;
    var prom = s.reduce(function (a, b) { return a + b; }, 0) / s.length, yProm = H - prom / max * H;
    var etiquetas = ["dic. 2025", "ene.", "feb.", "mar.", "abr.", "may.", "jun.", "jul.", "ago.", "sep.", "oct.", "nov. 2026"];
    var barras = s.map(function (v, i) {
      var h = v / max * H, act = i === s.length - 1;
      return '<rect class="b' + (act ? " act" : "") + '" tabindex="0" x="' + (i * ancho + gap / 2) + '" y="' + (H - h) + '" width="' + (ancho - gap) + '" height="' + h + '" rx="2" data-i="' + i + '" data-v="' + v + '" data-m="' + etiquetas[i] + '" style="animation-delay:' + (i * 30) + 'ms" aria-label="' + etiquetas[i] + ": " + fmt(v) + '"></rect>';
    }).join("");
    var letras = ["D", "E", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N"].map(function (l, i) { return "<span" + (i === 11 ? ' class="act"' : "") + ">" + l + "</span>"; }).join("");
    return '<div class="grafico" id="grafico"><svg class="barras" viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none" role="img" aria-label="Ventas de los últimos 12 meses">' +
      barras + '<line class="prom" x1="0" x2="' + W + '" y1="' + yProm + '" y2="' + yProm + '" vector-effect="non-scaling-stroke"></line></svg>' +
      '<div class="mes-lbl" aria-hidden="true">' + letras + '</div><div class="tip oculto" id="tip"></div></div>' +
      '<div class="chico muted" style="margin-top:12px;display:flex;gap:16px;flex-wrap:wrap"><span>Promedio mensual: <span class="num" style="font-size:13px">' + fmt(prom) + '</span></span><span>La línea punteada es el promedio.</span></div>';
  }
  function vistaInicio(neg) {
    var m = neg.m, vA = variacion(m.ventas.act, m.ventas.ant), vY = variacion(m.ventas.act, m.ventas.anio);
    var tk = neg.id === "cafe" ? m.ventas.act / m.tickets.act : m.ticketBase / m.tickets.act;
    var tkAnt = neg.id === "cafe" ? m.ventas.ant / m.tickets.ant : 1200000 / m.tickets.ant;
    var dinero = suma(m.dinero), totGastos = suma(m.gastos), totCanales = suma(m.canales), r = resumenCierre(neg), cerrado = S.cerrado[neg.id];
    function cmp(t, v) { return "<span>" + t + ' <b class="' + (v.v < 0 ? "neg" : "") + '">' + v.txt + "</b></span>"; }
    var kpis = '<div class="kpis">' +
      '<div class="card"><span class="label">Ventas de noviembre</span><div class="kpi" data-cuenta="' + m.ventas.act + '">' + corto(m.ventas.act) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + fmt(m.ventas.act) + '</div><div class="compara">' + cmp("Contra octubre", vA) + cmp("Contra nov. 2025", vY) + "</div></div>" +
      '<div class="card"><span class="label">Resultado del mes</span><div class="kpi" data-cuenta="' + m.resultado.act + '">' + corto(m.resultado.act) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + fmt(m.resultado.act) + '</div><div class="compara"><span>Margen <b>' + pct(m.resultado.act / m.ventas.act * 100) + "</b></span>" + cmp("Contra octubre", variacion(m.resultado.act, m.resultado.ant)) + "</div></div>" +
      '<div class="card"><span class="label">Caja y bancos hoy</span><div class="kpi" data-cuenta="' + dinero + '">' + corto(dinero) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + fmt(dinero) + '</div><div class="compara"><span>En ' + m.dinero.length + " cuentas, al " + fcorta(HOY) + "</span></div></div>" +
      '<div class="card"><span class="label">' + m.ticketTitulo + '</span><div class="kpi">' + fmtEntero(tk) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + miles(m.tickets.act) + " " + m.ticketUnidad + '</div><div class="compara">' + cmp("Contra octubre", variacion(tk, tkAnt)) + "</div></div></div>";
    var maxG = m.gastos[0][1];
    var rubros = m.gastos.map(function (g) {
      return '<div class="rubro"><span>' + g[0] + '</span><span class="num">' + fmt(g[1]) + '</span><div class="barra-prog"><span style="width:' + (g[1] / maxG * 100) + '%"></span></div></div>';
    }).join("");
    var canales = '<div class="canal-barra" role="img" aria-label="Reparto de ventas por canal">' + m.canales.map(function (c) { return '<span style="flex:' + c[1] + '"></span>'; }).join("") + "</div>" +
      m.canales.map(function (c, i) { return '<div class="leyenda-fila c' + (i + 1) + '"><i aria-hidden="true"></i><span>' + c[0] + '</span><span class="chico muted">' + pct(c[1] / totCanales * 100, 0) + '</span><span class="num">' + fmt(c[1]) + "</span></div>"; }).join("");
    var cuentas = '<div class="cuentas-lista">' + m.dinero.map(function (d) { return '<div class="fila"><span>' + d[0] + '</span><span class="num">' + fmt(d[1]) + "</span></div>"; }).join("") +
      '<div class="fila" style="border-top:1px solid var(--ink);font-weight:500"><span>Total</span><span class="num" style="font-weight:500">' + fmt(dinero) + "</span></div></div>";
    var acc = [["ventas", "Ventas", neg.accesos.ventas], ["compras", "Compras", neg.accesos.compras], ["stock", "Stock", neg.accesos.stock], ["tesoreria", "Tesorería", fmt(dinero) + " en " + m.dinero.length + " cuentas"]].map(function (a) {
      return '<a class="card acceso" href="#/' + neg.id + "/" + a[0] + '"><div class="cab"><span class="ic-caja">' + ic(a[0]) + "</span>" + ic("flecha") + "</div><div><h3>" + a[1] + '</h3><div class="dato">' + a[2] + "</div></div></a>";
    }).join("");
    var segs = ""; for (var i = 0; i < r.total; i++) segs += "<span" + (i < r.ok ? ' class="' + (cerrado ? "ink" : "on") + '"' : "") + "></span>";
    var cierre = '<a class="cierre-mini" href="#/' + neg.id + '/cierre" style="text-decoration:none">' + ic(cerrado ? "candado" : "cierre") +
      "<span><strong style=\"font-weight:500\">Noviembre:</strong> " + (cerrado ? "cerrado y bloqueado" : r.ok + " de " + r.total + " controles cierran") + '</span><span class="segs" aria-hidden="true">' + segs + '</span><span class="ver link">Ver cierre ' + ic("der") + "</span></a>";

    return '<div class="encabezado"><div><span class="label">/ Inicio · ' + neg.mesTitulo + ", al " + fcorta(HOY) + " :</span><h1>Cómo viene " + neg.nombre + '.</h1><p class="bajada">Los números del mes, de un vistazo.</p></div></div>' +
      kpis +
      '<div class="grilla g-7-5 seccion" style="margin-top:16px"><section class="card"><div class="card-cab"><h3>Ventas de los últimos 12 meses.</h3><span class="label">Dic. 2025 – nov. 2026</span></div>' + graficoSVG(neg) + "</section>" +
      '<section class="card"><div class="card-cab"><h3>Gastos por rubro.</h3><span class="num muted">' + fmt(totGastos) + '</span></div><div class="rubros">' + rubros + "</div></section></div>" +
      '<div class="grilla g2" style="margin-top:16px"><section class="card"><div class="card-cab"><h3>Ventas por canal.</h3><span class="label">Noviembre</span></div>' + canales + "</section>" +
      '<section class="card"><div class="card-cab"><h3>Caja y bancos.</h3><span class="label">Hoy</span></div>' + cuentas + "</section></div>" +
      '<section class="seccion"><div class="seccion-cab"><h2>Gestión.</h2></div><div class="accesos">' + acc + "</div></section>" +
      '<section class="seccion" aria-label="Cierre del mes">' + cierre + "</section>";
  }

  /* ================= Pantalla 3: Tablero de cierre ================= */
  function estadoChip(e) {
    var d = { cierra: ["cierra", "Cierra"], nocierra: ["nocierra", "No cierra"], esperando: ["reloj", "Esperando"], revisando: ["girando", "Revisando"] }[e];
    return '<span class="estado ' + e + '">' + ic(d[0]) + d[1] + "</span>";
  }
  function filaControl(c, i, neg) {
    var ir = c.ir === "bandeja" ? '<a class="btn btn-tx btn-mini" href="#/' + neg.id + '/bandeja">Ir a la bandeja</a>' : c.ir === "dia" ? '<a class="btn btn-tx btn-mini" href="#dia" data-act="ir-dia">Ver el día</a>' : "";
    return '<li class="control" id="ctl-' + c.id + '"><span class="n">' + String(i + 1).padStart(2, "0") + '</span><div><div class="que">' + c.que + '</div><div class="det">' + c.det + '</div></div><div class="der">' + (c.estado !== "cierra" ? ir : "") + estadoChip(c.estado) + "</div></li>";
  }
  function vistaCierre(neg) {
    var r = resumenCierre(neg), cerrado = S.cerrado[neg.id], primerNo = r.lista.filter(function (c) { return c.estado === "nocierra"; })[0];
    var segs = ""; for (var i = 0; i < r.total; i++) segs += "<span" + (i < r.ok ? ' class="' + (cerrado ? "ink" : "on") + '"' : "") + "></span>";
    var resultado = "";
    if (cerrado) {
      resultado = '<div class="card-negra" style="margin-top:16px;display:flex;gap:16px;align-items:center;flex-wrap:wrap">' + ic("candado") + '<div><h3>Noviembre cerrado.</h3><p class="small muted">Quedó bloqueado. Si hace falta corregir algo, se reabre con un motivo.</p></div></div>';
    } else if (ui.resultadoCierre === neg.id) {
      var no = r.lista.filter(function (c) { return c.estado !== "cierra"; });
      resultado = '<div class="aviso error" style="margin-top:16px" role="alert">' + ic("nocierra") + '<div><strong style="font-weight:500">Noviembre todavía no cierra.</strong> ' + no.length + (no.length === 1 ? " control no cierra: " : " controles no cierran: ") + no.map(function (c) { return c.que.charAt(0).toLowerCase() + c.que.slice(1); }).join(", ") + ". Arreglalos y volvé a correrlo.</div></div>";
    }
    var dia = "";
    if (neg.id === "cafe" && primerNo && primerNo.id === "c2") {
      dia = '<section class="seccion" id="dia" aria-labelledby="t-dia"><div class="seccion-cab"><h2 id="t-dia">El primer día que no cierra.</h2><span class="label">Caja del local · sábado 14/11</span></div>' +
        '<div class="grilla g-7-5"><div class="card" style="padding:8px 16px"><div class="dia-tabla">' +
        '<div class="th">Caja del local</div><div class="th r">Fudo</div><div class="th r">Libro</div>' +
        "<div>Saldo al empezar el día</div><div class=\"r\">" + fmt(386000) + '</div><div class="r">' + fmt(386000) + "</div>" +
        "<div>Ventas en efectivo</div><div class=\"r\">" + firmado(198700) + '</div><div class="r">' + firmado(198700) + "</div>" +
        '<div class="marca">Gastos pagados con la caja</div><div class="r marca neg">' + firmado(-30700) + '</div><div class="r marca neg">' + firmado(-12300) + "</div>" +
        '<div class="tot">Saldo al cerrar el día</div><div class="r tot">' + fmt(554000) + '</div><div class="r tot">' + fmt(572400) + "</div>" +
        "</div></div>" +
        '<div class="card" style="display:grid;gap:12px;align-content:start"><span class="label">Diferencia</span><div class="kpi neg">' + firmado(-18400) + "</div>" +
        '<p class="small">En Fudo hay un gasto de caja de ' + fmt(18400) + ' (“Hielo y descartables”) que no está en el libro. Desde ese día, la caja arrastra la diferencia.</p>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ink btn-mini" type="button" data-act="arreglar-caja">' + ic("lapiz") + 'Cargarlo a mano</button><button class="btn btn-sec btn-mini" type="button" data-act="ver-dia">Ver movimientos del 14/11</button></div></div></div></section>';
    }
    return '<div class="encabezado"><div><span class="label">/ Contabilidad · ' + neg.nombre + ' :</span><h1>Tablero de cierre.</h1><p class="bajada">' + neg.mesTitulo + ". Cada control compara el libro con su fuente. Cuando todos cierran, cerrás el mes y queda bloqueado.</p></div></div>" +
      '<div class="card resumen-cierre"><div style="display:grid;gap:12px"><span class="label">Noviembre · ' + (cerrado ? "cerrado" : "abierto") + '</span><h2 id="cuenta-cierre">' + r.ok + " de " + r.total + ' controles cierran.</h2><div class="segs" id="segs-cierre" aria-hidden="true">' + segs + '</div><p class="chico muted">Último repaso: hoy, 09:12. Datos importados hasta el 30/11.</p></div>' +
      '<button class="btn btn-fuego" type="button" data-act="cerrar-mes"' + (cerrado ? " disabled" : "") + ">" + ic(cerrado ? "candado" : "play") + (cerrado ? "Noviembre cerrado" : "Cerrar noviembre") + "</button></div>" +
      '<div id="resultado-cierre">' + resultado + "</div>" +
      '<section class="card" style="padding:0;margin-top:16px" aria-label="Controles"><ul class="controles" id="controles">' + r.lista.map(function (c, i) { return filaControl(c, i, neg); }).join("") + "</ul></section>" + dia;
  }
  function correrCierre(neg) {
    if (ui.corriendo || S.cerrado[neg.id]) return;
    ui.corriendo = true;
    var lista = controles(neg), btn = $('[data-act="cerrar-mes"]');
    btn.disabled = true; btn.innerHTML = ic("girando") + "Revisando…";
    $("#resultado-cierre").innerHTML = "";
    lista.forEach(function (c) { var el = $("#ctl-" + c.id + " .der"); if (el) el.innerHTML = estadoChip("revisando"); });
    var ok = 0, paso = reducido ? 60 : 480;
    function sig(i) {
      $$(".control").forEach(function (x) { x.classList.remove("activo"); });
      if (i >= lista.length) { terminar(); return; }
      var c = lista[i], fila = $("#ctl-" + c.id);
      if (fila) fila.classList.add("activo");
      setTimeout(function () {
        if (c.estado === "cierra") ok++;
        if (fila) { fila.outerHTML = filaControl(c, i, neg); var nf = $("#ctl-" + c.id); nf.classList.add("pulso"); }
        $("#cuenta-cierre").textContent = ok + " de " + lista.length + " controles cierran.";
        $$("#segs-cierre span").forEach(function (s, k) { s.className = k < ok ? "on" : ""; });
        sig(i + 1);
      }, paso);
    }
    function terminar() {
      ui.corriendo = false;
      if (ok === lista.length) { S.cerrado[neg.id] = true; guardar(); ui.resultadoCierre = null; toast("Noviembre cerrado. Quedó bloqueado."); }
      else { ui.resultadoCierre = neg.id; }
      pintarTodo(true);
      var d = $("#resultado-cierre"); if (d && d.firstChild) d.firstChild.setAttribute("tabindex", "-1");
    }
    sig(0);
  }

  /* ================= Pantalla 4: Bandeja ================= */
  function confianza(n) { var s = ""; for (var i = 0; i < 3; i++) s += "<i" + (i < n ? ' class="on"' : "") + "></i>"; return '<span class="confianza" aria-label="Confianza ' + ["nula", "baja", "media", "alta"][n] + '">' + s + "</span>"; }
  function opcionesCuentas(neg, sel) { return neg.cuentas.map(function (c) { return '<option value="' + c[0] + '"' + (c[0] === sel ? " selected" : "") + ">" + c[0] + " · " + c[1] + "</option>"; }).join(""); }
  function renglon(neg, b) {
    var monto = '<span class="num' + (b.monto < 0 ? " neg" : "") + '">' + firmado(b.monto) + "</span>";
    var arriba = '<div class="arriba"><span class="fecha">' + fcorta(b.f) + '</span><div><div class="texto">' + esc(b.txt) + '</div><div class="de">' + ic(b.de.indexOf("Fudo") === 0 ? "archivo" : "banco") + b.de + "</div></div>" + monto + "</div>";
    var prop, botones, extra = "";
    if (b.tipo === "medio") {
      var elegido = ui.mapeo[b.id] || "";
      prop = '<div class="prop-txt"><div><span class="fuego-t" style="font-weight:500">Medio de pago sin mapear.</span> Fudo trae un medio nuevo: “' + b.medio + '”. ¿A qué cuenta entra esa plata?</div>' +
        '<div style="display:grid;grid-template-columns:minmax(0,320px);gap:8px;margin-top:8px"><label class="sr" for="map-' + b.id + '">Cuenta para ' + b.medio + "</label>" +
        '<select id="map-' + b.id + '" data-act="mapear" data-id="' + b.id + '"><option value="">Elegí una cuenta…</option>' + ["1.1.04", "1.1.02", "1.1.03", "1.1.01"].map(function (c) { return '<option value="' + c + '"' + (elegido === c ? " selected" : "") + ">" + nombreCuenta(neg, c) + "</option>"; }).join("") + "</select>" +
        '<label class="check"><input type="checkbox" id="rec-' + b.id + '" checked>Recordarlo para todas las ventas con este medio</label></div></div>';
      botones = '<button class="btn btn-ink btn-mini" type="button" data-act="confirmar" data-id="' + b.id + '"' + (elegido ? "" : " disabled") + ">" + ic("check") + "Confirmar</button>";
    } else if (b.tipo === "retiro") {
      prop = '<div class="prop-txt"><div>Va a: <span class="cta">' + nombreCuenta(neg, b.prop) + '</span> <span class="chico muted">' + b.prop + '</span></div><div class="por">' + confianza(b.conf) + " Es un retiro: sale a una cuenta personal de Ana Ejemplo. No es gasto del negocio.</div>" +
        '<label class="check" style="margin-top:8px"><input type="checkbox" id="fin-' + b.id + '" checked>Anotarlo también en Mis finanzas, como plata que entra a Banco Norte</label></div>';
      botones = '<button class="btn btn-sec btn-mini" type="button" data-act="corregir" data-id="' + b.id + '">Corregir</button><button class="btn btn-ink btn-mini" type="button" data-act="confirmar" data-id="' + b.id + '">' + ic("check") + "Confirmar</button>";
    } else {
      prop = '<div class="prop-txt"><div>Va a: <span class="cta">' + nombreCuenta(neg, b.prop) + '</span> <span class="chico muted">' + b.prop + '</span></div><div class="por">' + confianza(b.conf) + esc(b.por) + "</div></div>";
      botones = '<button class="btn btn-sec btn-mini" type="button" data-act="corregir" data-id="' + b.id + '">Corregir</button><button class="btn btn-ink btn-mini" type="button" data-act="confirmar" data-id="' + b.id + '">' + ic("check") + "Confirmar</button>";
    }
    if (ui.corrigiendo === b.id) {
      var palabras = b.txt.split(" ").slice(0, 2).join(" ");
      extra = '<div class="corregir"><div class="fila"><div class="campo"><label for="cta-' + b.id + '">¿A qué cuenta va?</label><select id="cta-' + b.id + '">' + opcionesCuentas(neg, b.id === "b5" ? "5.2.07" : b.prop) + "</select></div></div>" +
        '<label class="check"><input type="checkbox" id="regla-' + b.id + '" checked><span>' + ic("regla") + ' Enseñar una regla: los renglones que digan <input type="text" id="texto-' + b.id + '" value="' + esc(palabras) + '" aria-label="Texto de la regla" style="display:inline-block;width:220px;height:32px;margin:4px 0;font-family:var(--font-mono);font-size:13px"> van siempre a esta cuenta.</span></label>' +
        '<div class="botones" style="justify-content:flex-start"><button class="btn btn-ink btn-mini" type="button" data-act="aplicar-corr" data-id="' + b.id + '">Guardar y confirmar</button><button class="btn btn-tx" type="button" data-act="cancelar-corr">Cancelar</button></div></div>';
    }
    return '<article class="card renglon' + (b.tipo ? " especial" : "") + '" id="r-' + b.id + '">' + arriba + '<div class="propuesta">' + prop + '<div class="botones">' + (ui.corrigiendo === b.id ? "" : botones) + "</div></div>" + extra + "</article>";
  }
  function vistaBandeja(neg) {
    var p = pendientes(neg), c = confirmados(neg), tab = ui.bandejaTab;
    var cuerpo;
    if (tab === "esperando") {
      cuerpo = p.length ? '<div class="bandeja-lista">' + p.map(function (b) { return renglon(neg, b); }).join("") + "</div>" :
        '<div class="card vacio"><span class="ilus">' + ic("bandeja") + '</span><h3>La bandeja está vacía.</h3><p class="muted small">Todo lo importado ya tiene cuenta y su asiento en el libro.</p><a class="btn btn-sec btn-mini" href="#/' + neg.id + '/cierre">Ver el tablero de cierre</a></div>';
    } else {
      cuerpo = c.length ? '<div class="mov-tabla">' + c.map(function (b) {
        var st = S.bandeja[neg.id + ":" + b.id];
        return '<a class="mov-fila" href="#/' + neg.id + "/movimientos/" + st.n + '"><span class="nro">' + nro(st.n) + '</span><span class="fch">' + fcorta(b.f) + '</span><span class="con">' + esc(b.txt) + ' → ' + nombreCuenta(neg, st.cuenta) + '</span><span class="org"><span class="tag">Bandeja</span></span><span class="num' + (b.monto < 0 ? " neg" : "") + '">' + firmado(b.monto) + '</span><span class="flecha">' + ic("der") + "</span></a>";
      }).join("") + "</div>" : '<div class="card vacio"><span class="ilus">' + ic("check") + '</span><h3>Todavía no confirmaste nada.</h3><p class="muted small">Lo que confirmes aparece acá, con el asiento que generó.</p></div>';
    }
    var reglas = S.reglas.filter(function (r) { return r.neg === neg.id; }).length + (neg.id === "cafe" ? 1 : 0);
    return '<div class="encabezado"><div><span class="label">/ Contabilidad · ' + neg.nombre + ' :</span><h1>Bandeja.</h1><p class="bajada">Lo que importaste y todavía no tiene cuenta. finperz propone; vos confirmás. Cada confirmación genera su asiento.</p></div>' +
      '<a class="btn btn-sec" href="#/' + neg.id + '/importar">' + ic("importar") + "Importar un archivo</a></div>" +
      '<div class="seccion-cab"><div class="filtro-tabs" role="group" aria-label="Ver"><button type="button" data-act="tab" data-tab="esperando" aria-pressed="' + (tab === "esperando") + '">Esperando · ' + p.length + '</button><button type="button" data-act="tab" data-tab="confirmados" aria-pressed="' + (tab === "confirmados") + '">Confirmados · ' + c.length + "</button></div>" +
      '<span class="chico muted" style="display:inline-flex;gap:6px;align-items:center">' + ic("regla") + reglas + (reglas === 1 ? " regla aprendida" : " reglas aprendidas") + "</span></div>" + cuerpo;
  }
  function confirmarRenglon(neg, id, cuentaElegida, regla) {
    var b = neg.bandeja.filter(function (x) { return x.id === id; })[0];
    if (!b) return;
    var cuenta = cuentaElegida || b.prop, contra = b.contra, n = proximoNro(neg);
    if (b.tipo === "medio") { contra = ui.mapeo[id]; if (!contra) return; }
    var abs = Math.abs(b.monto);
    var l = b.monto < 0 ? [[cuenta, abs, 0], [contra, 0, abs]] : [[contra, abs, 0], [cuenta, 0, abs]];
    S.extras[neg.id].push({ n: n, f: b.f, c: b.tipo === "retiro" ? "Retiro de Ana Ejemplo a su cuenta personal" : b.tipo === "medio" ? "Ventas cobradas con " + b.medio : b.txt.charAt(0) + b.txt.slice(1).toLowerCase(), o: "Bandeja", ref: b.de + " · confirmado por Ana Ejemplo el " + fcorta(HOY), l: l, bandeja: b.id });
    S.bandeja[neg.id + ":" + id] = { n: n, cuenta: cuenta };
    var msg = "Confirmado. Se generó el asiento " + nro(n) + ".";
    if (regla) { S.reglas.push({ neg: neg.id, texto: regla, cuenta: cuenta }); msg = "Confirmado y regla guardada: lo que diga “" + regla + "” va a " + nombreCuenta(neg, cuenta) + "."; }
    if (b.tipo === "medio") { var rec = $("#rec-" + id); if (!rec || rec.checked) msg = "Confirmado. Desde ahora, “" + b.medio + "” entra a " + nombreCuenta(neg, contra) + "."; }
    if (b.tipo === "retiro") { var chk = $("#fin-" + id); if (!chk || chk.checked) { S.ingresos.push({ monto: abs, cuenta: "bn", desc: "Retiro de Café Ejemplo" }); msg = "Confirmado. Asiento " + nro(n) + " y " + fmt(abs) + " sumados a Mis finanzas."; } }
    guardar();
    ui.corrigiendo = null;
    var card = $("#r-" + id);
    var seguir = function () { pintarTodo(); toast(msg, { txt: "Ver asiento", href: "#/" + neg.id + "/movimientos/" + n }); };
    if (card && !reducido) { card.classList.add("sale"); setTimeout(seguir, 280); } else seguir();
  }

  /* ================= Pantalla 5: Movimientos ================= */
  var ORIGENES = ["Fudo", "Extracto", "Bandeja", "Gestión", "A mano", "Reversión"];
  function filtrar(neg) {
    var q = sinTildes(F.q.trim());
    return asientos(neg).filter(function (a) {
      if (F.desde && a.f < F.desde) return false;
      if (F.hasta && a.f > F.hasta) return false;
      if (F.origen && a.o !== F.origen) return false;
      if (F.cuenta && !a.l.some(function (x) { return x[0] === F.cuenta; })) return false;
      if (q && sinTildes(a.c + " " + a.ref + " " + a.n).indexOf(q) < 0) return false;
      return true;
    });
  }
  function filasMov(neg, ultimo) {
    var lista = filtrar(neg);
    if (!lista.length) return '<div class="vacio"><span class="ilus">' + ic("buscar") + '</span><h3>No hay movimientos con esos filtros.</h3><button class="btn btn-sec btn-mini" type="button" data-act="limpiar-filtros">Limpiar filtros</button></div>';
    var rev = S.revertidos[neg.id] || {};
    return '<div class="mov-fila th" aria-hidden="true"><span>N.º</span><span>Fecha</span><span>Concepto</span><span>Origen</span><span style="text-align:right">Importe</span><span></span></div>' +
      lista.map(function (a) {
        return '<a class="mov-fila' + (rev[a.n] ? " revertido" : "") + (a.n === ultimo ? " nuevo" : "") + '" href="#/' + neg.id + "/movimientos/" + a.n + '"><span class="nro">' + nro(a.n) + '</span><span class="fch">' + fcorta(a.f) + '</span><span class="con">' + esc(a.c) + (rev[a.n] ? ' <span class="chico">(revertido)</span>' : "") + '</span><span class="org"><span class="tag">' + a.o + '</span></span><span class="num">' + fmt(total(a)) + '</span><span class="flecha muted">' + ic("der") + "</span></a>";
      }).join("") +
      '<div class="mov-pie"><span>' + lista.length + (lista.length === 1 ? " asiento" : " asientos") + '</span><span>Debe = Haber · <span class="num" style="font-size:13px">' + fmt(lista.reduce(function (s, a) { return s + total(a); }, 0)) + "</span></span></div>";
  }
  var ultimoNuevo = null;
  function vistaMovimientos(neg) {
    var cuentas = '<option value="">Todas</option>' + opcionesCuentas(neg, F.cuenta);
    var origenes = '<option value="">Todos</option>' + ORIGENES.map(function (o) { return '<option' + (F.origen === o ? " selected" : "") + ">" + o + "</option>"; }).join("");
    return '<div class="encabezado"><div><span class="label">/ Contabilidad · ' + neg.nombre + ' :</span><h1>Movimientos.</h1><p class="bajada">El libro diario (asientos) de ' + neg.mes + ". Cada asiento muestra de dónde salió.</p></div>" +
      '<button class="btn btn-ink" type="button" data-act="abrir-carga"' + (S.cerrado[neg.id] ? ' disabled title="Noviembre está cerrado"' : "") + ">" + ic("mas") + "Cargar a mano</button></div>" +
      '<div class="filtros' + (ui.filtrosAbiertos ? " abiertos" : "") + '" role="search">' +
      '<div class="campo buscar-campo"><label for="f-q">Buscar</label><div class="buscar">' + ic("buscar") + '<input type="search" id="f-q" data-f="q" placeholder="Concepto, número o archivo" value="' + esc(F.q) + '"></div></div>' +
      '<div class="campo mas"><label for="f-desde">Desde</label><input type="date" id="f-desde" data-f="desde" value="' + F.desde + '"></div>' +
      '<div class="campo mas"><label for="f-hasta">Hasta</label><input type="date" id="f-hasta" data-f="hasta" value="' + F.hasta + '"></div>' +
      '<div class="campo mas"><label for="f-cuenta">Cuenta</label><select id="f-cuenta" data-f="cuenta">' + cuentas + "</select></div>" +
      '<div class="campo mas"><label for="f-origen">Origen</label><select id="f-origen" data-f="origen">' + origenes + "</select></div></div>" +
      '<div class="seccion-cab" style="margin-bottom:12px"><button class="btn btn-tx btn-filtros-movil" type="button" data-act="filtros">' + ic("filtro") + (ui.filtrosAbiertos ? "Menos filtros" : "Más filtros") + '</button><span></span></div>' +
      '<div class="mov-tabla" id="mov-lista">' + filasMov(neg, ultimoNuevo) + "</div>";
  }
  function origenInfo(a) {
    return {
      "Fudo": ["archivo", "Importado de Fudo", "Ver el archivo"],
      "Extracto": ["banco", "Importado de un extracto bancario", "Ver el extracto"],
      "Bandeja": ["bandeja", "Confirmado en la bandeja", "Ver en la bandeja"],
      "Gestión": ["ventas", "Generado por Gestión", "Ver la operación"],
      "A mano": ["lapiz", "Cargado a mano", null],
      "Reversión": ["deshacer", "Reversión de otro asiento", "Ver el original"]
    }[a.o];
  }
  function hojaAsiento(neg, n) {
    var a = asiento(neg, n);
    if (!a) return "";
    var rev = (S.revertidos[neg.id] || {})[a.n], o = origenInfo(a), cerrado = S.cerrado[neg.id];
    var filas = a.l.map(function (x) {
      return "<div>" + nombreCuenta(neg, x[0]) + '<span class="codigo">' + x[0] + '</span></div><div class="r">' + (x[1] ? fmt(x[1]) : "") + '</div><div class="r">' + (x[2] ? fmt(x[2]) : "") + "</div>";
    }).join("");
    var tD = a.l.reduce(function (s, x) { return s + x[1]; }, 0), tH = a.l.reduce(function (s, x) { return s + x[2]; }, 0);
    var link = "";
    if (a.o === "Bandeja") link = '<a class="link" href="#/' + neg.id + '/bandeja" data-act="ver-confirmados">' + o[2] + " " + ic("der") + "</a>";
    else if (a.o === "Reversión") link = '<a class="link" href="#/' + neg.id + "/movimientos/" + a.de + '">' + o[2] + " " + nro(a.de) + " " + ic("der") + "</a>";
    else if (o[2]) link = '<button class="link" type="button" data-act="ver-origen">' + o[2] + " " + ic("afuera") + "</button>";
    var pie;
    if (rev) pie = '<a class="btn btn-sec" href="#/' + neg.id + "/movimientos/" + rev + '">Ver la reversión ' + nro(rev) + "</a>";
    else if (a.o === "Reversión") pie = "";
    else if (cerrado) pie = '<span class="chico muted" style="margin-right:auto;align-self:center">' + ic("candado") + " Noviembre está cerrado: no se puede revertir.</span>";
    else if (ui.revertir === a.n) pie = '<button class="btn btn-tx" type="button" data-act="cancelar-revertir">Cancelar</button><button class="btn btn-ink" type="button" data-act="revertir" data-n="' + a.n + '">' + ic("deshacer") + "Sí, revertir</button>";
    else pie = '<button class="btn btn-sec" type="button" data-act="pedir-revertir" data-n="' + a.n + '">' + ic("deshacer") + "Revertir</button>";
    return '<div class="velo" data-act="cerrar-hoja"></div><section class="hoja" role="dialog" aria-modal="true" aria-labelledby="t-asiento"><span class="agarre" aria-hidden="true"></span>' +
      '<div class="hoja-cab"><div><span class="label">Asiento ' + nro(a.n) + " · " + flarga(a.f) + '</span><h2 id="t-asiento" style="font-size:24px;margin-top:6px">' + esc(a.c) + "</h2></div>" +
      '<button class="redondo" type="button" data-act="cerrar-hoja" aria-label="Cerrar">' + ic("x") + "</button></div>" +
      '<div class="hoja-cuerpo">' + (rev ? '<div class="aviso">' + ic("deshacer") + "<div>Revertido por el asiento " + nro(rev) + ". El original queda en el libro, compensado.</div></div>" : "") +
      (ui.revertir === a.n ? '<div class="aviso fuego" role="alert">' + ic("deshacer") + "<div>Se genera un asiento igual con el debe y el haber invertidos, con fecha de hoy. El original queda en el libro, marcado como revertido.</div></div>" : "") +
      '<div class="asiento-tabla"><div class="th">Cuenta</div><div class="th r">Debe</div><div class="th r">Haber</div>' + filas +
      '<div class="tot">Total</div><div class="r tot">' + fmt(tD) + '</div><div class="r tot">' + fmt(tH) + "</div></div>" +
      '<div><span class="label">Origen</span><div class="origen-caja" style="margin-top:8px"><span class="ic-caja">' + ic(o[0]) + '</span><div><div style="font-weight:500">' + o[1] + '</div><div class="small muted">' + esc(a.ref) + "</div>" + (link ? '<div style="margin-top:8px">' + link + "</div>" : "") + "</div></div></div>" +
      '<dl class="datos-lista"><dt>Estado</dt><dd>' + (rev ? "Revertido" : cerrado ? "En un mes cerrado" : "En un mes abierto") + "</dd><dt>Negocio</dt><dd>" + neg.nombre + "</dd><dt>Debe = Haber</dt><dd>" + (Math.abs(tD - tH) < .005 ? "Sí" : "No") + "</dd></dl></div>" +
      (pie ? '<div class="hoja-pie">' + pie + "</div>" : "") + "</section>";
  }
  function revertir(neg, n) {
    var a = asiento(neg, n); if (!a) return;
    var nn = proximoNro(neg);
    S.extras[neg.id].push({ n: nn, f: "2026-11-30", c: "Reversión del asiento " + nro(n) + " · " + a.c, o: "Reversión", ref: "Revertido por Ana Ejemplo el " + fcorta(HOY), l: a.l.map(function (x) { return [x[0], x[2], x[1]]; }), de: n });
    S.revertidos[neg.id] = S.revertidos[neg.id] || {}; S.revertidos[neg.id][n] = nn;
    guardar(); ui.revertir = null; ultimoNuevo = nn;
    location.hash = "#/" + neg.id + "/movimientos/" + nn;
    toast("Revertido. Se generó el asiento " + nro(nn) + ".");
  }
  /* Carga a mano */
  function nuevaCarga(pre) {
    if (pre === "caja") return { pre: "caja", fecha: "2026-11-14", concepto: "Hielo y descartables (gasto de caja del 14/11)", l: [{ c: "5.1.01", d: "18.400,00", h: "" }, { c: "1.1.01", d: "", h: "18.400,00" }] };
    return { pre: null, fecha: "2026-11-30", concepto: "", l: [{ c: "", d: "", h: "" }, { c: "", d: "", h: "" }] };
  }
  function cuadre(carga) {
    var d = 0, h = 0; carga.l.forEach(function (x) { d += parsear(x.d); h += parsear(x.h); });
    d = Math.round(d * 100) / 100; h = Math.round(h * 100) / 100;
    var ok = d > 0 && Math.abs(d - h) < .005 && carga.concepto.trim() && carga.l.every(function (x) { return x.c && (parsear(x.d) > 0) !== (parsear(x.h) > 0); });
    return { d: d, h: h, ok: !!ok };
  }
  function hojaCarga(neg) {
    var k = ui.carga, cu = cuadre(k);
    var lineas = k.l.map(function (x, i) {
      return '<div class="linea-carga"><select aria-label="Cuenta del renglón ' + (i + 1) + '" data-l="' + i + '" data-k="c"><option value="">Elegí la cuenta…</option>' + opcionesCuentas(neg, x.c) + "</select>" +
        '<input class="monto" type="text" inputmode="decimal" placeholder="Debe" aria-label="Debe del renglón ' + (i + 1) + '" data-l="' + i + '" data-k="d" value="' + esc(x.d) + '">' +
        '<input class="monto" type="text" inputmode="decimal" placeholder="Haber" aria-label="Haber del renglón ' + (i + 1) + '" data-l="' + i + '" data-k="h" value="' + esc(x.h) + '">' +
        '<button class="redondo quitar-l" type="button" data-act="quitar-linea" data-l="' + i + '" aria-label="Quitar el renglón ' + (i + 1) + '"' + (k.l.length <= 2 ? " disabled" : "") + ">" + ic("tacho") + "</button></div>";
    }).join("");
    return '<div class="velo" data-act="cerrar-capa"></div><section class="hoja" role="dialog" aria-modal="true" aria-labelledby="t-carga"><span class="agarre" aria-hidden="true"></span>' +
      '<div class="hoja-cab"><div><span class="label">' + neg.nombre + ' · nuevo asiento</span><h2 id="t-carga" style="font-size:24px;margin-top:6px">Cargar un movimiento.</h2></div><button class="redondo" type="button" data-act="cerrar-capa" aria-label="Cerrar">' + ic("x") + "</button></div>" +
      '<div class="hoja-cuerpo">' + (k.pre === "caja" ? '<div class="aviso fuego">' + ic("lapiz") + "<div>Lo completamos con el gasto que falta del 14/11. Revisá la cuenta y guardalo.</div></div>" : "") +
      '<div class="form-gasto"><div class="campo"><label for="c-fecha">Fecha</label><input type="date" id="c-fecha" data-k="fecha" value="' + k.fecha + '" min="2026-11-01" max="2026-11-30"></div>' +
      '<div class="campo ancho"><label for="c-concepto">Concepto</label><input type="text" id="c-concepto" data-k="concepto" value="' + esc(k.concepto) + '" placeholder="Por ejemplo: ajuste de caja"></div></div>' +
      '<div class="lineas-carga"><div class="linea-carga cab"><span>Cuenta</span><span>Debe</span><span>Haber</span><span></span></div>' + lineas + "</div>" +
      '<button class="btn btn-tx" type="button" data-act="agregar-linea" style="justify-self:start">' + ic("mas") + "Agregar renglón</button>" +
      '<div class="cuadre"><span>Total</span><span class="r" id="tot-d">' + fmt(cu.d) + '</span><span class="r" id="tot-h">' + fmt(cu.h) + "</span><span></span></div>" +
      '<div class="cuadre-msg" id="cuadre-msg" aria-live="polite">' + mensajeCuadre(cu) + "</div></div>" +
      '<div class="hoja-pie"><button class="btn btn-tx" type="button" data-act="cerrar-capa">Cancelar</button><button class="btn btn-ink" type="button" data-act="guardar-carga" id="guardar-carga"' + (cu.ok ? "" : " disabled") + ">Guardar asiento</button></div></section>";
  }
  function mensajeCuadre(cu) {
    if (!cu.d && !cu.h) return '<span class="muted">' + ic("reloj") + " Cargá los importes: el debe tiene que ser igual al haber.</span>";
    if (Math.abs(cu.d - cu.h) < .005) return ic("cierra") + " Debe y haber son iguales." + (cu.ok ? "" : ' <span class="muted">Falta el concepto o alguna cuenta.</span>');
    var dif = cu.d - cu.h;
    return '<span class="neg" style="display:inline-flex;gap:8px;align-items:center">' + ic("nocierra") + " Falta " + fmt(Math.abs(dif)) + " en el " + (dif > 0 ? "haber" : "debe") + ".</span>";
  }
  function actualizarCuadre() {
    var cu = cuadre(ui.carga);
    $("#tot-d").textContent = fmt(cu.d); $("#tot-h").textContent = fmt(cu.h);
    $("#cuadre-msg").innerHTML = mensajeCuadre(cu); $("#guardar-carga").disabled = !cu.ok;
  }
  function guardarCarga(neg) {
    var k = ui.carga, cu = cuadre(k); if (!cu.ok) return;
    var n = proximoNro(neg);
    S.extras[neg.id].push({ n: n, f: k.fecha, c: k.concepto.trim(), o: "A mano", ref: "Cargado por Ana Ejemplo el " + fcorta(HOY), l: k.l.map(function (x) { return [x.c, parsear(x.d), parsear(x.h)]; }) });
    var arreglo = k.pre === "caja" && Math.abs(cu.d - 18400) < .005 && k.l.some(function (x) { return x.c === "1.1.01" && Math.abs(parsear(x.h) - 18400) < .005; });
    if (arreglo) S.cajaArreglada = true;
    guardar(); ui.capa = null; ui.carga = null; ultimoNuevo = n;
    pintarTodo(true);
    toast(arreglo ? "Guardado. La caja del 14/11 ya cierra." : "Guardado. Asiento " + nro(n) + ".", arreglo ? { txt: "Ver el tablero", href: "#/" + neg.id + "/cierre" } : { txt: "Ver asiento", href: "#/" + neg.id + "/movimientos/" + n });
  }

  /* ================= Pantalla 6: Mis finanzas ================= */
  // Carga rápida: el asistente (simulado) entiende frases como "Gasté 12.500 en el súper con la Visa".
  var PALABRAS = [
    ["super", /s[uú]per|almac[eé]n|verduler|carnicer|chino|mercado de/],
    ["salidas", /salida|bar\b|cine|restaur|cena|birra|helado|caf[eé]\b|delivery/],
    ["transporte", /nafta|uber|taxi|remis|colectivo|sube|peaje|estacionamiento/],
    ["servicios", /luz|gas\b|agua|internet|celular|cable|streaming/],
    ["salud", /farmacia|m[eé]dic|remedio|dentista|prepaga|an[aá]lisis/],
    ["hogar", /ferreter|limpieza|hogar|bazar|mueble|pintura/]
  ];
  function interpretar(t) {
    var s = sinTildes(t);
    var m = t.match(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*(mil|lucas|k)?\b/i);
    if (!m) return null;
    var monto = parsear(m[1]); if (m[2]) monto *= 1000;
    if (!(monto > 0)) return null;
    var cat = null, conf = 2;
    PALABRAS.forEach(function (p) { if (!cat && p[1].test(s)) cat = p[0]; });
    if (!cat) { cat = "hogar"; conf = 1; }
    var medio = /visa/.test(s) ? "visa" : /master/.test(s) ? "master" : /efectivo|cash|en mano/.test(s) ? "ef" : /billetera|qr|transferencia/.test(s) ? "bv" : /debito|banco/.test(s) ? "bn" : "ef";
    var d = t.match(/\ben (?:el |la |los |las |lo de )?(.+?)(?= con | a medias| compartid|[.,]|$)/i);
    var desc = d ? d[1].trim() : "";
    desc = desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : nombreRubro(cat);
    var comp = /a medias|compartid|mitad|con leo|entre los dos/.test(s);
    return { monto: monto, cat: cat, medio: medio, desc: desc, comp: comp, conf: conf, estado: "pendiente" };
  }
  function nombreRubro(id) { var r = personal().rubros.filter(function (x) { return x.id === id; })[0]; return r ? r.n : id; }
  function nombreMedio(id) { var p = personal(); var x = p.cuentas.concat(p.tarjetas).filter(function (c) { return c.id === id; })[0]; return x ? x.n : id; }
  function opcionesMedios(p, sel) { return p.cuentas.concat(p.tarjetas).map(function (c) { return '<option value="' + c.id + '"' + (c.id === sel ? " selected" : "") + ">" + c.n + "</option>"; }).join(""); }
  function opcionesRubros(p, sel) { return p.rubros.map(function (r) { return '<option value="' + r.id + '"' + (r.id === sel ? " selected" : "") + ">" + r.n + "</option>"; }).join(""); }
  function barraRubro(r, clave) {
    var w = Math.min(100, r.ratio * 100);
    return '<div class="barra-prog"><span class="mueve ' + (r.estado === "pasado" ? "fuego" : r.estado === "aviso" ? "fuego-suave" : "") + '" data-bar="' + clave + '" style="width:' + w + '%"></span></div>';
  }
  function estadoRubro(r) {
    if (r.estado === "pasado") return '<span class="chico fuego-t" style="grid-column:1/-1">Te pasaste ' + fmt(r.g - r.tope) + ".</span>";
    if (r.estado === "aviso") return '<span class="chico fuego-t" style="grid-column:1/-1">Usaste el ' + pct(r.ratio * 100, 0) + ". Te quedan " + fmt(r.tope - r.g) + ".</span>";
    return "";
  }
  function totalMes(p) {
    var queda = p.pres - p.gast, ratio = p.gast / p.pres, est = ratio >= 1 ? "pasado" : ratio >= .8 ? "aviso" : "ok";
    return '<div class="card" style="display:grid;gap:10px"><div class="card-cab" style="margin:0"><h3>Diciembre.</h3><span class="num muted">' + fmt(p.gast) + " / " + corto(p.pres) + "</span></div>" +
      '<div class="barra-prog"><span class="mueve ' + (est === "pasado" ? "fuego" : est === "aviso" ? "fuego-suave" : "") + '" data-bar="total" style="width:' + Math.min(100, ratio * 100) + '%"></span></div>' +
      '<p class="small">' + (queda >= 0 ? "Te quedan <strong style=\"font-weight:500\">" + fmt(queda) + "</strong> para " + DIAS_QUEDAN + " días: unos " + fmtEntero(queda / DIAS_QUEDAN) + " por día." : "Te pasaste " + fmt(-queda) + " del presupuesto del mes.") + "</p></div>";
  }
  function chatHTML(p) {
    var msgs = (S.chat || []).map(function (m, i) {
      if (m.de === "yo") return '<div class="msg yo">' + esc(m.txt) + "</div>";
      var cuerpo = '<div class="msg asis">' + m.txt;
      var x = m.prop;
      if (x && x.estado === "pendiente") {
        cuerpo += '<div class="propuesta-gasto"><div class="pg-monto num">' + firmado(-x.monto) + '</div>' +
          '<div class="pg-grilla"><label class="campo"><span class="chico muted">Categoría</span><select data-chat="cat" data-i="' + i + '">' + opcionesRubros(p, x.cat) + "</select></label>" +
          '<label class="campo"><span class="chico muted">Medio</span><select data-chat="medio" data-i="' + i + '">' + opcionesMedios(p, x.medio) + "</select></label></div>" +
          '<label class="check"><input type="checkbox" data-chat="comp" data-i="' + i + '"' + (x.comp ? " checked" : "") + ">Compartido con " + PERSONAL.pareja + " (50/50)</label>" +
          '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-ink btn-mini" type="button" data-act="chat-confirmar" data-i="' + i + '">' + ic("check") + 'Confirmar</button><button class="btn btn-tx" type="button" data-act="chat-descartar" data-i="' + i + '">Descartar</button></div></div>';
      } else if (x && x.estado === "confirmado") cuerpo += '<div class="chico muted" style="margin-top:6px">' + ic("check") + " Cargado.</div>";
      else if (x && x.estado === "descartado") cuerpo += '<div class="chico muted" style="margin-top:6px">Descartado.</div>';
      return cuerpo + "</div>";
    }).join("");
    return '<section class="chat" aria-labelledby="t-chat"><div class="card-cab" style="margin-bottom:8px"><h3 id="t-chat">Contame un gasto.</h3><span class="label">Asistente</span></div>' +
      '<div class="msgs" id="msgs" aria-live="polite"><div class="msg asis">Escribilo como lo dirías. Por ejemplo: “Gasté 12.500 en el súper con la Visa”. Yo propongo la categoría y el medio; vos confirmás.</div>' + msgs + "</div>" +
      '<form id="chat-form" class="chat-form" autocomplete="off"><label class="sr" for="chat-txt">Contame un gasto</label><input type="text" id="chat-txt" placeholder="Gasté 12.500 en el súper con la Visa"><button class="btn btn-ink" type="submit" aria-label="Enviar">' + ic("flecha") + "</button></form>" +
      '<p class="chico muted" style="margin-top:8px">Más adelante, también por WhatsApp.</p></section>';
  }
  function tabResumen(p) {
    var cuentas = p.cuentas.map(function (c) { return '<div class="fila"><span>' + c.n + '</span><span class="num">' + fmt(c.s) + "</span></div>"; }).join("");
    var mini = p.rubros.map(function (r) {
      return '<div class="rubro"><span>' + r.n + '</span><span class="num">' + corto(r.g) + ' <span class="muted">/ ' + corto(r.tope) + "</span></span>" + barraRubro(r, "r-" + r.id) + "</div>";
    }).join("");
    var medios = opcionesMedios(p, "bn");
    return '<div class="card-negra fin-total"><span class="label">Plata disponible hoy</span><div class="kpi">' + fmt(p.disp) + '</div><span class="chico muted">Bancos, billetera y efectivo. No incluye lo de tus negocios.</span></div>' +
      chatHTML(p) + totalMes(p) +
      '<div><div class="card-cab" style="margin-bottom:12px"><h3>Por categoría.</h3><button class="btn btn-tx btn-mini" type="button" data-act="fin-tab" data-tab="presupuestos">Ver presupuestos ' + ic("der") + '</button></div><div class="rubros">' + mini + "</div></div>" +
      '<div class="cuentas-lista">' + cuentas + "</div>" +
      '<details class="card plegable"><summary><h3>Cargar un gasto a mano.</h3>' + ic("chev") + '</summary><form id="form-gasto" style="display:grid;gap:12px;margin-top:12px" novalidate><div class="form-gasto">' +
      '<div class="campo"><label for="g-monto">Monto</label><input class="monto" type="text" inputmode="decimal" id="g-monto" placeholder="$ 0,00" autocomplete="off"></div>' +
      '<div class="campo"><label for="g-fecha">Fecha</label><input type="date" id="g-fecha" value="' + HOY + '"></div>' +
      '<div class="campo"><label for="g-rubro">Categoría</label><select id="g-rubro">' + opcionesRubros(p, "super") + "</select></div>" +
      '<div class="campo"><label for="g-medio">Lo pagaste con</label><select id="g-medio">' + medios + "</select></div>" +
      '<div class="campo ancho"><label for="g-desc">Qué fue</label><input type="text" id="g-desc" placeholder="Por ejemplo: verdulería"></div>' +
      '<div class="campo ancho"><label class="check"><input type="checkbox" id="g-comp">Compartido con ' + PERSONAL.pareja + "</label>" +
      '<label class="sr" for="g-pct">Tu parte</label><select id="g-pct"><option value="50">Mitad y mitad (50/50)</option><option value="60">Vos 60 %, ' + PERSONAL.pareja + ' 40 %</option><option value="70">Vos 70 %, ' + PERSONAL.pareja + " 30 %</option><option value=\"40\">Vos 40 %, " + PERSONAL.pareja + " 60 %</option></select></div></div>" +
      '<div id="g-error" class="aviso error oculto" role="alert"></div>' +
      '<button class="btn btn-ink" type="submit" style="justify-self:start">' + ic("mas") + "Cargar gasto</button></form></details>";
  }
  function tabPresupuestos(p) {
    var filas = p.rubros.map(function (r) {
      var edit = ui.editPres === r.id;
      return '<div class="pres-fila"><div class="rubro"><span style="font-weight:500">' + r.n + '</span><span class="num">' + fmt(r.g) + ' <span class="muted">/ ' + fmt(r.tope) + "</span></span>" + barraRubro(r, "p-" + r.id) + estadoRubro(r) + "</div>" +
        (edit ? '<form class="pres-edit" data-id="' + r.id + '"><label class="sr" for="pe-' + r.id + '">Presupuesto de ' + r.n + '</label><input class="monto" type="text" inputmode="decimal" id="pe-' + r.id + '" value="' + miles(Math.round(r.p)) + '"><button class="btn btn-ink btn-mini" type="submit">Guardar</button><button class="btn btn-tx" type="button" data-act="cancelar-pres">Cancelar</button></form>' :
          '<div class="pres-pie"><label class="check chico"><input type="checkbox" data-act="arrastre" data-id="' + r.id + '"' + (r.arr ? " checked" : "") + ">Lo que sobra pasa a enero</label>" +
          '<button class="btn btn-tx btn-mini" type="button" data-act="editar-pres" data-id="' + r.id + '">' + ic("lapiz") + "Editar " + fmtEntero(r.p) + "</button></div>") +
        (r.arr && r.sobra ? '<p class="chico muted">Incluye ' + fmt(r.sobra) + " que sobraron en noviembre.</p>" : "") + "</div>";
    }).join("");
    return totalMes(p) + '<div><div class="card-cab" style="margin-bottom:4px"><h3>Presupuesto por categoría.</h3><span class="label">Mensual</span></div>' +
      '<p class="chico muted" style="margin-bottom:8px">Avisamos al llegar al 80 % y cuando te pasás.</p>' + filas + "</div>" +
      '<form id="form-cat" class="card" style="display:grid;gap:12px" novalidate><h3>Crear una categoría.</h3><div class="form-gasto">' +
      '<div class="campo"><label for="nc-nombre">Nombre</label><input type="text" id="nc-nombre" placeholder="Por ejemplo: mascotas"></div>' +
      '<div class="campo"><label for="nc-monto">Presupuesto mensual</label><input class="monto" type="text" inputmode="decimal" id="nc-monto" placeholder="$ 0,00"></div></div>' +
      '<div id="nc-error" class="aviso error oculto" role="alert"></div><button class="btn btn-sec" type="submit" style="justify-self:start">' + ic("mas") + "Crear categoría</button></form>";
  }
  function mesesHasta(iso) { var d = fdate(iso), h = fdate(HOY); return Math.max(1, (d.getFullYear() - h.getFullYear()) * 12 + d.getMonth() - h.getMonth()); }
  function tabMetas(p) {
    return '<p class="small muted">Plata que separás para algo. No sale de tu presupuesto de gastos.</p>' + p.metas.map(function (m) {
      var r = Math.min(1, m.ahorrado / m.objetivo), falta = Math.max(0, m.objetivo - m.ahorrado), meses = mesesHasta(m.fecha), segs = "";
      for (var i = 0; i < 10; i++) segs += "<span" + (i < Math.floor(r * 10) ? ' class="on"' : "") + "></span>";
      return '<article class="card" style="display:grid;gap:12px"><div class="card-cab" style="margin:0"><h3>' + m.n + '.</h3><span class="label">Para el ' + fcorta(m.fecha) + "/" + m.fecha.slice(0, 4) + "</span></div>" +
        '<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap"><span class="kpi" style="font-size:32px">' + pct(r * 100, 0) + '</span><span class="num muted">' + fmt(m.ahorrado) + " de " + fmt(m.objetivo) + "</span></div>" +
        '<div class="segs" role="img" aria-label="Llevás el ' + pct(r * 100, 0) + '">' + segs + "</div>" +
        '<p class="small">' + (falta ? "Te faltan " + fmt(falta) + ": unos " + fmtEntero(falta / meses) + " por mes durante " + meses + (meses === 1 ? " mes." : " meses.") : "Llegaste a la meta.") + "</p>" +
        '<form class="aportar" data-id="' + m.id + '"><label class="sr" for="ap-' + m.id + '">Sumar a ' + m.n + '</label><input class="monto" type="text" inputmode="decimal" id="ap-' + m.id + '" placeholder="$ 0,00"><button class="btn btn-sec btn-mini" type="submit">' + ic("mas") + "Sumar</button></form></article>";
    }).join("");
  }
  function tabDeudas(p) {
    var neto = p.teDeben - p.debes;
    var comp = p.compartidos.slice(0, 5).map(function (c) {
      var saldo = c.pago === "yo" ? c.monto * (100 - c.mia) / 100 : -c.monto * c.mia / 100;
      return '<div class="fila"><span>' + esc(c.desc) + ' <span class="chico muted">· ' + fcorta(c.f) + " · pagó " + (c.pago === "yo" ? "vos" : PERSONAL.pareja.split(" ")[0]) + " · " + c.mia + "/" + (100 - c.mia) + '</span></span><span class="num' + (saldo < 0 ? " neg" : "") + '">' + firmado(saldo) + "</span></div>";
    }).join("");
    var cuotas = PERSONAL.cuotas.map(function (c) {
      var faltan = c.de - c.n;
      return '<div class="tarjeta-pagar"><span class="ic-caja">' + ic("tarjeta") + "</span><div><div>" + c.que + ' <span class="chico muted">· ' + c.tarjeta + '</span></div><div class="chico muted">Cuota ' + c.n + " de " + c.de + " · " + (faltan === 1 ? "falta 1" : "faltan " + faltan) + " · " + fmt(faltan * c.cuota) + ' en total</div></div><span class="num neg">' + firmado(-c.cuota) + '<span class="chico muted" style="display:block;text-align:right">por mes</span></span></div>';
    }).join("");
    var totalCuotas = PERSONAL.cuotas.reduce(function (s, c) { return s + c.cuota; }, 0);
    var pr = PERSONAL.prestamo, faltanP = pr.de - pr.n_, segs = "";
    for (var i = 0; i < 12; i++) segs += "<span" + (i < Math.round(pr.n_ / pr.de * 12) ? ' class="ink"' : "") + "></span>";
    var tarjetas = p.tarjetas.map(function (t) {
      return '<div class="tarjeta-pagar"><span class="ic-caja">' + ic("tarjeta") + "</span><div><div>" + t.n + '</div><div class="chico muted">Vence el ' + flarga(t.vence) + '</div></div><span class="num neg">' + firmado(-t.s) + "</span></div>";
    }).join("");
    return '<section class="card" style="display:grid;gap:8px" aria-labelledby="t-comp"><div class="card-cab" style="margin:0"><h3 id="t-comp">Gastos compartidos.</h3><span class="label">Con ' + PERSONAL.pareja + "</span></div>" +
      '<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap"><span class="kpi" style="font-size:30px">' + fmt(Math.abs(neto)) + '</span><span class="small muted">' + (neto >= 0 ? PERSONAL.pareja + " te debe" : "Le debés a " + PERSONAL.pareja) + "</span></div>" +
      '<p class="chico muted">Te deben ' + fmt(p.teDeben) + " · debés " + fmt(p.debes) + '.</p><div class="cuentas-lista">' + comp + "</div>" +
      '<button class="btn btn-sec btn-mini" type="button" data-act="saldar" style="justify-self:start">' + ic("check") + "Marcar como saldado</button></section>" +
      '<div><div class="card-cab" style="margin-bottom:4px"><h3>Tarjetas a pagar.</h3><span class="num neg">' + firmado(-p.tarj) + "</span></div>" + tarjetas + "</div>" +
      '<div><div class="card-cab" style="margin-bottom:4px"><h3>Cuotas pendientes.</h3><span class="num neg">' + firmado(-totalCuotas) + '<span class="chico muted"> /mes</span></span></div>' + cuotas + "</div>" +
      '<section class="card" style="display:grid;gap:10px"><div class="card-cab" style="margin:0"><h3>' + pr.n + '.</h3><span class="label">' + pr.tasa + "</span></div>" +
      '<div class="segs" role="img" aria-label="Pagaste ' + pr.n_ + " de " + pr.de + ' cuotas">' + segs + "</div>" +
      '<div class="tres"><div><div class="label">Cuota</div><div class="v">' + corto(pr.cuota) + '</div></div><div><div class="label">Faltan</div><div class="v">' + faltanP + ' cuotas</div></div><div><div class="label">Saldo</div><div class="v">' + corto(faltanP * pr.cuota) + "</div></div></div>" +
      '<p class="chico muted">Pagaste ' + pr.n_ + " de " + pr.de + ". Próxima cuota: " + flarga(pr.proxima) + ".</p></section>";
  }
  function hojaFinanzas() {
    var p = personal(), tab = S.finTab || "resumen";
    var tabs = [["resumen", "Resumen"], ["presupuestos", "Presupuestos"], ["metas", "Metas"], ["deudas", "Deudas"]];
    var cuerpo = tab === "presupuestos" ? tabPresupuestos(p) : tab === "metas" ? tabMetas(p) : tab === "deudas" ? tabDeudas(p) : tabResumen(p);
    return '<div class="velo" data-act="cerrar-capa"></div><section class="hoja" role="dialog" aria-modal="true" aria-labelledby="t-fin"><span class="agarre" aria-hidden="true"></span>' +
      '<div class="hoja-cab" style="padding-bottom:0;border-bottom:0"><div><span class="label">Personal · Ana Ejemplo</span><h2 id="t-fin" style="font-size:24px;margin-top:6px">Mis finanzas.</h2></div><button class="redondo" type="button" data-act="cerrar-capa" aria-label="Cerrar">' + ic("x") + "</button></div>" +
      '<div class="fin-tabs" role="tablist" aria-label="Secciones de Mis finanzas">' + tabs.map(function (t) { return '<button type="button" role="tab" data-act="fin-tab" data-tab="' + t[0] + '" aria-selected="' + (tab === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>" +
      '<div class="hoja-cuerpo" role="tabpanel">' + cuerpo + "</div></section>";
  }

  /* ================= Llega pronto ================= */
  function vistaPronto(sec, neg) {
    var d = PRONTO[sec] || PRONTO.ventas;
    var volver = neg ? "#/" + neg.id + "/inicio" : "#/oficina";
    var arte = '<svg viewBox="0 0 200 200" aria-hidden="true"><rect class="m" x="46" y="38" width="108" height="136" rx="6"/><rect class="m" x="38" y="30" width="108" height="136" rx="6"/>' +
      '<rect class="t" x="30" y="22" width="108" height="136" rx="6" style="fill:var(--piedra-raised)"/><path class="t" d="M48 52h56M48 70h72M48 88h40"/><path class="m" d="M48 112h72M48 128h72M48 144h52"/>' +
      '<circle class="t" cx="150" cy="150" r="26" style="fill:var(--piedra)"/><path class="t" d="M150 136v14l9 6"/><circle class="f" cx="150" cy="124" r="3"/></svg>';
    return '<div class="pronto-vista"><div><span class="label">/ ' + (neg ? neg.nombre + " · " : "") + "En camino :</span><span class=\"acento\" style=\"margin-top:16px\"></span>" +
      "<h1>" + d[0] + '</h1><p class="bajada muted" style="margin-top:12px;max-width:48ch">' + d[1] + '</p><ul class="pronto-lista">' + d[2].map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ul>" +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-ink" href="' + volver + '">' + ic("atras") + "Volver al inicio</a>" +
      '<button class="btn btn-sec" type="button" data-act="avisame" data-sec="' + sec + '">' + (S.avisos.indexOf(sec) >= 0 ? ic("check") + "Te avisamos" : "Avisame cuando esté") + "</button></div></div>" +
      '<div class="pronto-arte">' + arte + "</div></div>";
  }

  /* ================= Pintar ================= */
  function contar() {
    if (reducido) return;
    $$("#main [data-cuenta]").forEach(function (el) {
      var fin = parseFloat(el.getAttribute("data-cuenta"));
      var t0 = null, dur = 650;
      function paso(t) {
        if (!t0) t0 = t;
        var k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3), v = fin * e;
        el.textContent = corto(v);
        if (k < 1) requestAnimationFrame(paso);
      }
      requestAnimationFrame(paso);
    });
  }
  function pintarCapa() {
    var cont = $("#capas"), html = "";
    if (R.vista === "movimientos" && R.param) html = hojaAsiento(R.neg, R.param);
    else if (ui.capa === "finanzas") html = hojaFinanzas();
    else if (ui.capa === "carga" && R.neg) html = hojaCarga(R.neg);
    var abierta = !!html, antes = cont.innerHTML !== "";
    var previo = {}, cuerpoPrev = $(".hoja-cuerpo", cont), scroll = cuerpoPrev ? cuerpoPrev.scrollTop : 0, mismaHoja = antes && ui.capa === "finanzas" && $("#t-fin", cont);
    $$("[data-bar]", cont).forEach(function (b) { previo[b.getAttribute("data-bar")] = b.style.width; });
    cont.innerHTML = html;
    if (mismaHoja && ui.mismoTab) { var cu = $(".hoja-cuerpo", cont); if (cu) cu.scrollTop = scroll; }
    ui.mismoTab = true;
    if (!reducido) $$("[data-bar]", cont).forEach(function (b) {
      var k = b.getAttribute("data-bar"), fin = b.style.width;
      if (previo[k] !== undefined && previo[k] !== fin) { b.style.width = previo[k]; void b.offsetWidth; requestAnimationFrame(function () { b.style.width = fin; }); }
    });
    document.body.style.overflow = abierta ? "hidden" : "";
    $("#fab").setAttribute("aria-expanded", ui.capa === "finanzas");
    if (abierta && !antes) { var b = $(".hoja .redondo", cont); if (b) b.focus(); }
  }
  function pintarTodo(sinAnimar) {
    R = ruta();
    if (R.neg) { S.negocio = R.neg.id; guardar(); }
    var clave = location.hash.replace(/\/\d+$/, ""), cambio = clave !== rutaPrevia;
    rutaPrevia = clave;
    pintarLado(); pintarTop(); pintarAbajo();
    var main = $("#main"), html, titulo;
    switch (R.vista) {
      case "inicio": html = vistaInicio(R.neg); titulo = "Inicio · " + R.neg.nombre; break;
      case "cierre": html = vistaCierre(R.neg); titulo = "Tablero de cierre · " + R.neg.nombre; break;
      case "bandeja": html = vistaBandeja(R.neg); titulo = "Bandeja · " + R.neg.nombre; break;
      case "movimientos": html = vistaMovimientos(R.neg); titulo = "Movimientos · " + R.neg.nombre; break;
      case "pronto": html = vistaPronto(R.sec, R.neg); titulo = (R.sec === "estudio" ? "Mi estudio" : SECCIONES[R.sec]) + " · llega pronto"; break;
      default: html = vistaOficina(); titulo = "Mi oficina";
    }
    var y = window.scrollY;
    main.innerHTML = '<div class="vista' + (cambio && !sinAnimar ? "" : '" style="animation:none') + '">' + html + "</div>";
    document.title = titulo + " · finperz";
    if (cambio) { window.scrollTo(0, 0); if (!sinAnimar) contar(); }
    else window.scrollTo(0, y);
    if (cambio) main.focus({ preventScroll: true });
    pintarCapa();
    ligarGrafico();
    ultimoNuevo = null;
  }
  function ligarGrafico() {
    var g = $("#grafico"); if (!g) return;
    var tip = $("#tip");
    function mostrar(r) {
      var gb = g.getBoundingClientRect(), rb = r.getBoundingClientRect();
      tip.innerHTML = '<span>' + r.getAttribute("data-m") + "</span><b>" + fmt(+r.getAttribute("data-v")) + "</b>";
      tip.classList.remove("oculto");
      var x = rb.left - gb.left + rb.width / 2, w = tip.offsetWidth;
      x = Math.max(w / 2, Math.min(gb.width - w / 2, x));
      tip.style.left = x + "px"; tip.style.top = (rb.top - gb.top - 8) + "px";
    }
    function ocultar() { tip.classList.add("oculto"); }
    $$("rect.b", g).forEach(function (r) {
      r.addEventListener("mouseenter", function () { mostrar(r); }); r.addEventListener("focus", function () { mostrar(r); });
      r.addEventListener("mouseleave", ocultar); r.addEventListener("blur", ocultar);
    });
  }

  /* ================= Aviso flotante ================= */
  var tTimer = null;
  function toast(msg, accion) {
    var t = $("#toast");
    t.innerHTML = '<div class="toast">' + ic("check") + "<span>" + msg + "</span>" + (accion ? '<a class="btn btn-tx" href="' + accion.href + '">' + accion.txt + "</a>" : "") + "</div>";
    clearTimeout(tTimer); tTimer = setTimeout(function () { t.innerHTML = ""; }, 5000);
  }

  /* ================= Menús ================= */
  var menuAbierto = null;
  function cerrarMenu() { if (menuAbierto) { menuAbierto.el.remove(); menuAbierto.btn.setAttribute("aria-expanded", "false"); menuAbierto = null; } }
  function abrirMenu(btn, html) {
    var mismo = menuAbierto && menuAbierto.btn === btn;
    cerrarMenu(); if (mismo) return;
    var el = document.createElement("div");
    el.className = "menu"; el.setAttribute("role", "menu"); el.innerHTML = html;
    el.style.position = "fixed"; el.style.visibility = "hidden";
    document.body.appendChild(el);
    var r = btn.getBoundingClientRect(), w = el.offsetWidth;
    var left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    el.style.left = left + "px"; el.style.top = (r.bottom + 6) + "px"; el.style.visibility = "";
    btn.setAttribute("aria-expanded", "true");
    menuAbierto = { el: el, btn: btn };
    var primero = el.querySelector(".op"); if (primero) primero.focus();
  }
  function op(href, icono, txt, sub, check, act) {
    var tag = href ? 'a href="' + href + '"' : 'button type="button" data-act="' + act + '"';
    return "<" + tag + ' class="op" role="menuitem">' + (icono ? ic(icono) : "") + "<span>" + txt + (sub ? "<small>" + sub + "</small>" : "") + "</span>" + (check ? '<span class="tilde">' + ic("check") + "</span>" : "") + "</" + (href ? "a" : "button") + ">";
  }

  /* ================= Eventos ================= */
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-act]");
    if (menuAbierto && !e.target.closest(".menu") && (!el || el !== menuAbierto.btn)) cerrarMenu();
    if (e.target.closest(".menu a")) cerrarMenu();
    if (!el) return;
    var act = el.getAttribute("data-act"), neg = R.neg, id = el.getAttribute("data-id");
    switch (act) {
      case "tema": {
        var nuevo = temaActual() === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", nuevo);
        try { localStorage.setItem("finperz-app-tema", nuevo); } catch (err) {}
        pintarTop(); $('[data-act="tema"]').focus(); break;
      }
      case "menu-oficina":
        abrirMenu(el, op("#/oficina", "oficina", "Mi oficina", "Tus negocios y tus finanzas", R.vista === "oficina") + op("#/estudio", "estudio", "Mi estudio", "Para contadores · llega pronto", R.sec === "estudio")); break;
      case "menu-negocio": {
        var sec = R.neg && R.sec ? R.sec : "inicio";
        abrirMenu(el, Object.keys(NEG).map(function (k) { var n = NEG[k]; return op("#/" + n.id + "/" + sec, null, '<span style="display:inline-flex;gap:10px;align-items:center"><span class="chip-ini" style="width:24px;height:24px;border-radius:4px;display:inline-grid;place-items:center;background:var(--ink);color:var(--piedra-raised);font:500 11px/1 var(--font-mono)">' + n.ini + "</span>" + n.nombre + "</span>", n.condicion, R.neg && R.neg.id === n.id); }).join("") +
          '<div class="sep"></div>' + op("#/oficina", "atras", "Volver a Mi oficina") + op(null, "mas", "Sumar un negocio", null, false, "sumar-negocio")); break;
      }
      case "menu-usuario":
        abrirMenu(el, '<div class="op" style="cursor:default">' + ic("persona") + "<span>Ana Ejemplo<small>ana@ejemplo.com</small></span></div><div class=\"sep\"></div>" + op(null, "deshacer", "Volver a los datos de ejemplo", "Borra lo que hiciste en el prototipo", false, "reiniciar")); break;
      case "reiniciar":
        cerrarMenu(); try { localStorage.removeItem(CLAVE); } catch (err) {}
        S = base(); ui.capa = null; ui.resultadoCierre = null; guardar(); location.hash = "#/oficina"; pintarTodo(); toast("Listo. Volviste a los datos de ejemplo."); break;
      case "sumar-negocio": cerrarMenu(); toast("Sumar un negocio pasa por el cuestionario de entrada."); break;
      case "abrir-cajon": $("#lado").classList.add("abierto"); abrirVelo(); setTimeout(function () { var b = $('#lado [data-act="cerrar-cajon"]'); if (b) b.focus(); }, 50); break;
      case "cerrar-cajon": cerrarCajon(); break;
      case "hecho": {
        var i = S.hechos.indexOf(id); if (i >= 0) S.hechos.splice(i, 1); else S.hechos.push(id);
        guardar(); pintarTodo(true); var b2 = $('[data-act="hecho"][data-id="' + id + '"]'); if (b2) b2.focus(); break;
      }
      case "personalizar": ui.personalizar = !ui.personalizar; pintarTodo(true); break;
      case "quitar-metrica": S.metricas = S.metricas.filter(function (m) { return m !== id; }); guardar(); pintarTodo(true); break;
      case "metricas-base": S.metricas = base().metricas; guardar(); pintarTodo(true); break;
      case "finanzas": ui.capa = "finanzas"; ui.mismoTab = false; pintarCapa(); break;
      case "cerrar-capa": ui.capa = null; ui.carga = null; pintarCapa(); $("#fab").focus(); break;
      case "fin-tab": S.finTab = el.getAttribute("data-tab"); ui.mismoTab = false; ui.editPres = null; guardar(); pintarCapa(); var tb = $('.fin-tabs [data-tab="' + S.finTab + '"]'); if (tb) tb.focus(); break;
      case "editar-pres": ui.editPres = id; pintarCapa(); var pe = $("#pe-" + id); if (pe) { pe.focus(); pe.select(); } break;
      case "cancelar-pres": ui.editPres = null; pintarCapa(); break;
      case "saldar": S.saldadoIdx = S.gastos.length; guardar(); pintarCapa(); toast("Listo. Quedaron a mano con " + PERSONAL.pareja + "."); break;
      case "chat-descartar": { var cd = S.chat[+el.getAttribute("data-i")]; if (cd && cd.prop) cd.prop.estado = "descartado"; guardar(); pintarCapa(); break; }
      case "chat-confirmar": {
        var cm = S.chat[+el.getAttribute("data-i")]; if (!cm || !cm.prop || cm.prop.estado !== "pendiente") break;
        var x = cm.prop; x.estado = "confirmado";
        S.gastos.push({ monto: x.monto, rubro: x.cat, medio: x.medio, desc: x.desc, fecha: HOY, comp: x.comp ? 50 : 0 });
        var rr = personal().rubros.filter(function (r) { return r.id === x.cat; })[0];
        S.chat.push({ de: "asis", txt: "Listo: " + fmt(x.monto) + " en " + rr.n + " con " + nombreMedio(x.medio) + (x.comp ? ", mitad para " + PERSONAL.pareja : "") + ". " + (rr.g > rr.tope ? "Con esto te pasaste " + fmt(rr.g - rr.tope) + " en esa categoría." : "Te quedan " + fmt(rr.tope - rr.g) + " en esa categoría.") });
        S.chat = S.chat.slice(-8); guardar(); pintarCapa();
        if (R.vista === "oficina") { var yy = window.scrollY; pintarTodo(true); window.scrollTo(0, yy); }
        break;
      }
      case "cerrar-hoja": ui.revertir = null; location.hash = "#/" + neg.id + "/movimientos"; break;
      case "tab": ui.bandejaTab = el.getAttribute("data-tab"); pintarTodo(true); break;
      case "corregir": ui.corrigiendo = id; pintarTodo(true); var s = $("#cta-" + id); if (s) s.focus(); break;
      case "cancelar-corr": ui.corrigiendo = null; pintarTodo(true); break;
      case "confirmar": confirmarRenglon(neg, id, null, null); break;
      case "aplicar-corr": {
        var cta = $("#cta-" + id).value, reg = $("#regla-" + id).checked ? $("#texto-" + id).value.trim() : null;
        confirmarRenglon(neg, id, cta, reg || null); break;
      }
      case "cerrar-mes": correrCierre(neg); break;
      case "ir-dia": e.preventDefault(); var d = $("#dia"); if (d) d.scrollIntoView({ behavior: reducido ? "auto" : "smooth" }); break;
      case "arreglar-caja": ui.capa = "carga"; ui.carga = nuevaCarga("caja"); F.desde = "2026-11-01"; F.hasta = "2026-11-30"; location.hash = "#/" + neg.id + "/movimientos"; break;
      case "ver-dia": F.desde = "2026-11-14"; F.hasta = "2026-11-14"; F.cuenta = ""; F.origen = ""; F.q = ""; location.hash = "#/" + neg.id + "/movimientos"; break;
      case "abrir-carga": ui.capa = "carga"; ui.carga = nuevaCarga(null); pintarCapa(); break;
      case "agregar-linea": ui.carga.l.push({ c: "", d: "", h: "" }); pintarCapa(); $$(".linea-carga select").pop().focus(); break;
      case "quitar-linea": if (ui.carga.l.length > 2) { ui.carga.l.splice(+el.getAttribute("data-l"), 1); pintarCapa(); } break;
      case "guardar-carga": guardarCarga(neg); break;
      case "pedir-revertir": ui.revertir = +el.getAttribute("data-n"); pintarCapa(); var sb = $('[data-act="revertir"]'); if (sb) sb.focus(); break;
      case "cancelar-revertir": ui.revertir = null; pintarCapa(); break;
      case "revertir": revertir(neg, +el.getAttribute("data-n")); break;
      case "ver-origen": toast("El archivo de origen se abre desde Importar, que llega pronto."); break;
      case "ver-confirmados": ui.bandejaTab = "confirmados"; break;
      case "filtros": ui.filtrosAbiertos = !ui.filtrosAbiertos; pintarTodo(true); break;
      case "limpiar-filtros": F = { desde: "2026-11-01", hasta: "2026-11-30", cuenta: "", origen: "", q: "" }; pintarTodo(true); break;
      case "avisame": if (S.avisos.indexOf(el.getAttribute("data-sec")) < 0) S.avisos.push(el.getAttribute("data-sec")); guardar(); pintarTodo(true); toast("Listo. Te avisamos cuando llegue."); break;
    }
  });
  function abrirVelo() { var v = document.createElement("div"); v.className = "velo"; v.id = "velo-cajon"; v.addEventListener("click", cerrarCajon); document.body.appendChild(v); }
  function cerrarCajon() { $("#lado").classList.remove("abierto"); var v = $("#velo-cajon"); if (v) v.remove(); }

  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.matches('[data-act="metrica"]')) {
      if (t.checked) { if (S.metricas.indexOf(t.value) < 0) S.metricas.push(t.value); } else S.metricas = S.metricas.filter(function (m) { return m !== t.value; });
      guardar(); pintarTodo(true); var c = $('[data-act="metrica"][value="' + t.value + '"]'); if (c) c.focus(); return;
    }
    if (t.matches('[data-act="arrastre"]')) { S.arrastre = S.arrastre || {}; S.arrastre[t.getAttribute("data-id")] = t.checked; guardar(); pintarCapa(); var ca = $('[data-act="arrastre"][data-id="' + t.getAttribute("data-id") + '"]'); if (ca) ca.focus(); return; }
    if (t.matches("[data-chat]")) { var pm = S.chat[+t.getAttribute("data-i")].prop, k = t.getAttribute("data-chat"); pm[k] = k === "comp" ? t.checked : t.value; guardar(); return; }
    if (t.matches('[data-act="mapear"]')) {
      ui.mapeo[t.getAttribute("data-id")] = t.value;
      var b = $('[data-act="confirmar"][data-id="' + t.getAttribute("data-id") + '"]'); if (b) b.disabled = !t.value; return;
    }
    if (t.matches("[data-f]") && t.tagName === "SELECT" || t.matches('input[type="date"][data-f]')) { F[t.getAttribute("data-f")] = t.value; $("#mov-lista").innerHTML = filasMov(R.neg); return; }
    if (ui.carga && t.closest(".hoja") && t.matches("select[data-l]")) { ui.carga.l[+t.getAttribute("data-l")].c = t.value; actualizarCuadre(); }
    if (ui.carga && t.matches('[data-k="fecha"]')) ui.carga.fecha = t.value;
  });
  document.addEventListener("input", function (e) {
    var t = e.target;
    if (t.matches('input[data-f="q"]')) { F.q = t.value; $("#mov-lista").innerHTML = filasMov(R.neg); return; }
    if (ui.carga && t.closest(".hoja")) {
      if (t.matches("input[data-l]")) ui.carga.l[+t.getAttribute("data-l")][t.getAttribute("data-k")] = t.value;
      else if (t.matches('[data-k="concepto"]')) ui.carga.concepto = t.value;
      else if (t.matches('[data-k="fecha"]')) ui.carga.fecha = t.value;
      actualizarCuadre();
    }
  });
  function cargarGasto(g) {
    S.gastos.push(g); guardar();
    pintarCapa();
    if (R.vista === "oficina") { var y = window.scrollY; pintarTodo(true); window.scrollTo(0, y); }
  }
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (f.id === "form-gasto") {
      e.preventDefault();
      var monto = parsear($("#g-monto").value), err = $("#g-error");
      if (!(monto > 0)) { err.textContent = "Poné un monto mayor a cero."; err.classList.remove("oculto"); $("#g-monto").focus(); return; }
      var desc = $("#g-desc").value.trim() || "Gasto";
      cargarGasto({ monto: monto, rubro: $("#g-rubro").value, medio: $("#g-medio").value, desc: desc, fecha: $("#g-fecha").value, comp: $("#g-comp").checked ? +$("#g-pct").value : 0 });
      toast("Gasto cargado: " + esc(desc) + ", " + fmt(monto) + ".");
      return;
    }
    if (f.id === "chat-form") {
      e.preventDefault();
      var t = $("#chat-txt").value.trim(); if (!t) return;
      S.chat = (S.chat || []).concat([{ de: "yo", txt: t }]);
      var x = interpretar(t);
      if (x) S.chat.push({ de: "asis", txt: "Entendí esto. Revisalo y confirmá" + (x.conf < 2 ? "; la categoría no la tengo clara." : "."), prop: x });
      else S.chat.push({ de: "asis", txt: "No encontré el monto. Probá con algo como “Gasté 8.000 en la farmacia con efectivo”." });
      S.chat = S.chat.slice(-8); guardar(); pintarCapa();
      var msgs = $("#msgs"); if (msgs) { var ult = msgs.lastElementChild; if (ult && ult.scrollIntoView) ult.scrollIntoView({ block: "nearest" }); }
      var inp = $("#chat-txt"); if (inp) inp.focus();
      return;
    }
    if (f.id === "form-cat") {
      e.preventDefault();
      var nom = $("#nc-nombre").value.trim(), m2 = parsear($("#nc-monto").value), er = $("#nc-error");
      if (!nom || !(m2 > 0)) { er.textContent = "Poné un nombre y un presupuesto mayor a cero."; er.classList.remove("oculto"); return; }
      S.categorias = (S.categorias || []).concat([{ id: "c" + Date.now(), n: nom.charAt(0).toUpperCase() + nom.slice(1), p: m2, g: 0, sobra: 0, arr: false, nueva: true }]);
      guardar(); pintarCapa(); toast("Categoría creada: " + esc(nom) + ".");
      return;
    }
    if (f.classList.contains("pres-edit")) {
      e.preventDefault();
      var id = f.getAttribute("data-id"), v = parsear($("#pe-" + id).value);
      if (!(v > 0)) return;
      S.presup = S.presup || {}; S.presup[id] = v; ui.editPres = null; guardar(); pintarCapa(); toast("Presupuesto guardado: " + fmt(v) + ".");
      return;
    }
    if (f.classList.contains("aportar")) {
      e.preventDefault();
      var mid = f.getAttribute("data-id"), a = parsear($("#ap-" + mid).value);
      if (!(a > 0)) return;
      S.metas = S.metas || {}; S.metas[mid] = (S.metas[mid] || 0) + a; guardar(); pintarCapa(); toast("Sumaste " + fmt(a) + " a la meta.");
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (menuAbierto) { var b = menuAbierto.btn; cerrarMenu(); b.focus(); return; }
    if ($("#lado").classList.contains("abierto")) { cerrarCajon(); return; }
    if (ui.capa) { ui.capa = null; ui.carga = null; pintarCapa(); return; }
    if (R.vista === "movimientos" && R.param) { ui.revertir = null; location.hash = "#/" + R.neg.id + "/movimientos"; }
  });
  window.addEventListener("hashchange", function () {
    cerrarMenu(); cerrarCajon();
    var nueva = ruta();
    if (ui.capa === "carga" && nueva.vista !== "movimientos") { ui.capa = null; ui.carga = null; }
    if (ui.capa === "finanzas") ui.capa = null;
    if (nueva.vista !== "bandeja") ui.corrigiendo = null;
    pintarTodo();
  });
  window.addEventListener("resize", function () { cerrarMenu(); });

  if (!location.hash) history.replaceState(null, "", "#/oficina");
  pintarTodo();
})();
