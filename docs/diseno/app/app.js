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
    play: '<path d="M7 4.5v15l12-7.5z"/>',
    antes: '<path d="m15 6-6 6 6 6"/>',
    gnum: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
    gbarras: '<path d="M5 20V11M11 20V5M17 20v-7M3 20h18"/>',
    ghoriz: '<path d="M4 3v18"/><path d="M4 7h12M4 12h16M4 17h8"/>',
    gapiladas: '<rect x="4" y="11" width="5" height="9" rx="1"/><rect x="15" y="6" width="5" height="14" rx="1"/><path d="M4 15h5M15 12h5"/>',
    glinea: '<path d="m3 16 5-6 4 3 8-8"/><path d="M3 21h18"/>',
    bajar: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>'
  };
  function ic(n, cls) { return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" aria-hidden="true">' + (IC[n] || "") + "</svg>"; }

  /* ================= Datos inventados ================= */
  var NEG = {
    cafe: {
      id: "cafe", nombre: "Café Ejemplo", ini: "CE", forma: "Café Ejemplo SAS", cuit: "30-00000000-1", condicion: "Responsable inscripto",
      mes: "noviembre", mesTitulo: "Noviembre 2026", proximo: 455,
      cuentas: [["1.1.01", "Caja del local"], ["1.1.02", "Banco Norte"], ["1.1.03", "Banco Sur"], ["1.1.04", "Billetera virtual"], ["1.1.05", "Tarjetas a cobrar"], ["1.1.06", "Clientes con cuenta corriente"],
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
      cuentas: [["1.1.01", "Banco Norte"], ["1.1.02", "Billetera virtual"], ["1.2.01", "Clientes · lo que te deben"], ["2.1.01", "Proveedores"], ["3.1.01", "Retiros de la titular"],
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
      finTab: "resumen", presup: {}, categorias: [], arrastre: {}, metas: {}, chat: [], saldadoIdx: null,
      pagos: {}, cobros: {}, importados: {}, imp: {}, resumenes: {}, hon: {}, inicio: {}, infTab: "resultados", infVer: "oficial", estTab: "clientes" };
  }
  var S = (function () {
    var b = base(), d = null;
    try { d = JSON.parse(localStorage.getItem(CLAVE) || "null"); } catch (e) { d = null; }
    if (d && typeof d === "object") for (var k in b) if (Object.prototype.hasOwnProperty.call(d, k)) b[k] = d[k];
    return b;
  })();
  function guardar() { try { localStorage.setItem(CLAVE, JSON.stringify(S)); } catch (e) { /* sin almacenamiento: sigue andando en memoria */ } }

  var ui = { bandejaTab: "esperando", corrigiendo: null, personalizar: false, revertir: null, capa: null, carga: null, corriendo: false, resultadoCierre: null, filtrosAbiertos: false, mapeo: {} };
  var F = { desde: "2026-11-01", hasta: HOY, cuenta: "", origen: "", q: "" };

  /* ================= Cálculos ================= */
  function nombreCuenta(neg, cod) { var c = neg.cuentas.filter(function (x) { return x[0] === cod; })[0]; return c ? c[1] : cod; }
  function bandejaDe(neg) { return neg.bandeja.concat((S.importados || {})[neg.id] || []); }
  function pendientes(neg) { return bandejaDe(neg).filter(function (b) { return !S.bandeja[neg.id + ":" + b.id]; }); }
  function confirmados(neg) { return bandejaDe(neg).filter(function (b) { return S.bandeja[neg.id + ":" + b.id]; }); }
  function asientos(neg) {
    return neg.asientos.concat(S.extras[neg.id] || []).slice().sort(function (a, b) { return a.f === b.f ? b.n - a.n : (a.f < b.f ? 1 : -1); });
  }
  function asiento(neg, n) { return asientos(neg).filter(function (a) { return a.n === n; })[0]; }
  function total(a) { return a.l.reduce(function (s, x) { return s + x[1]; }, 0); }
  function proximoNro(neg) { var t = asientos(neg).reduce(function (m, a) { return Math.max(m, a.n); }, 0); return Math.max(t + 1, neg.proximo); }
  function controles(neg) {
    var p = pendientes(neg).filter(function (b) { return b.f <= FIN_NOV; }).length;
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
  function topeUsado() { return NEG.software.m.serie.reduce(function (s, x) { return s + x; }, 0) + honLote(); }

  /* ================= Ruteo por hash ================= */
  function ruta() {
    var p = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (!p.length || p[0] === "oficina") return { vista: "oficina" };
    if (p[0] === "estudio") return { vista: "estudio" };
    var neg = NEG[p[0]];
    if (!neg) return { vista: "oficina" };
    var sec = SECCIONES[p[1]] ? p[1] : "inicio";
    var vista = { inicio: "inicio", cierre: "cierre", bandeja: "bandeja", movimientos: "movimientos", ventas: "ventas", compras: "compras", tesoreria: "tesoreria", importar: "importar", informes: "informes" }[sec] || "pronto";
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
    var est = R.vista === "estudio";
    return '<button class="sel sel-oficina" type="button" data-act="menu-oficina" aria-haspopup="menu" aria-expanded="false">' + ic(est ? "estudio" : "oficina") +
      '<span class="txt">' + (est ? "Mi estudio" : "Mi oficina") + '</span>' + ic("chev", "chev") + "</button>" +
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
      '<ul class="nav">' + navLink("#/oficina", "oficina", "Mi oficina", R.vista === "oficina") + navLink("#/estudio", "estudio", "Mi estudio", R.vista === "estudio") + "</ul>" +
      '<div class="negocio-cab"><span class="label">Negocio</span><strong>· ' + n.nombre + "</strong></div>" +
      '<ul class="nav">' + navLink("#/" + n.id + "/inicio", "inicio", "Inicio", s === "inicio") + "</ul>" +
      '<div class="nav-grupo"><div class="nav-titulo"><span class="label">Gestión</span></div><ul class="nav">' +
      navLink("#/" + n.id + "/ventas", "ventas", "Ventas", s === "ventas") +
      navLink("#/" + n.id + "/compras", "compras", "Compras", s === "compras") +
      navLink("#/" + n.id + "/stock", "stock", "Stock", s === "stock", pronto) +
      navLink("#/" + n.id + "/tesoreria", "tesoreria", "Tesorería", s === "tesoreria") + "</ul></div>" +
      '<div class="nav-grupo"><div class="nav-titulo"><span class="label">Contabilidad</span></div><ul class="nav">' +
      navLink("#/" + n.id + "/cierre", "cierre", "Tablero de cierre", s === "cierre", S.cerrado[n.id] ? ic("candado") : "") +
      navLink("#/" + n.id + "/importar", "importar", "Importar", s === "importar") +
      navLink("#/" + n.id + "/bandeja", "bandeja", "Bandeja", s === "bandeja", p ? '<span class="cuenta-badge" aria-label="' + p + ' esperando">' + p + "</span>" : "") +
      navLink("#/" + n.id + "/movimientos", "movimientos", "Movimientos", s === "movimientos") +
      navLink("#/" + n.id + "/libro", "libro", "Libro", s === "libro", pronto) +
      navLink("#/" + n.id + "/informes", "informes", "Informes", s === "informes") + "</ul></div>" +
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
    { id: "plata", t: "Caja y bancos de tus negocios", v: function () { return suma(plataHoy(NEG.cafe)) + suma(plataHoy(NEG.software)); }, d: function () { return "Hoy, en 6 cuentas"; } },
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
        '<div><div class="label">Caja y bancos</div><div class="v">' + corto(suma(plataHoy(n))) + '</div><div class="d">Hoy</div></div></div>' +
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
  /* ---------- Tablero modular de Inicio: bloques, datos y gráficos ---------- */
  // Cada bloque: tipo kpi (una columna), lista o graf (angosto = media fila, ancho = fila entera). solo: negocios donde aplica.
  var BLOQUES = [
    { id: "k-ventas", tipo: "kpi", ic: "gnum", t: "Ventas del mes", d: "Con la comparación contra octubre y contra el año pasado." },
    { id: "k-resultado", tipo: "kpi", ic: "gnum", t: "Resultado del mes", d: "Lo que quedó después de los gastos, con el margen." },
    { id: "k-plata", tipo: "kpi", ic: "gnum", t: "Caja y bancos hoy", d: "La plata de todas las cuentas, al día de hoy." },
    { id: "k-ticket", tipo: "kpi", ic: "gnum", t: "Ticket promedio", d: "Cuánto deja cada venta, en promedio." },
    { id: "g-dia", tipo: "graf", w: 2, ic: "gbarras", t: "Ventas por día del mes", d: "Una barra por día, con la línea del promedio." },
    { id: "g-12", tipo: "graf", w: 1, ic: "gbarras", t: "Ventas de los últimos 12 meses", d: "Una barra por mes; el mes actual, resaltado." },
    { id: "g-rubro", tipo: "graf", w: 1, ic: "ghoriz", t: "Gastos por rubro", d: "Barras horizontales, de mayor a menor." },
    { id: "t-canal", tipo: "lista", w: 1, ic: "movimientos", t: "Ventas por canal", d: "El reparto del mes, con montos y porcentajes." },
    { id: "t-cuentas", tipo: "lista", w: 1, ic: "movimientos", t: "Caja y bancos, por cuenta", d: "El saldo de cada cuenta, hoy." },
    { id: "g-canal", tipo: "graf", w: 2, ic: "gapiladas", t: "Ventas por canal, semana a semana", d: "Barras apiladas por semana del mes." },
    { id: "g-res", tipo: "graf", w: 1, ic: "glinea", t: "Resultado de los últimos 12 meses", d: "Una línea, con el cero marcado." },
    { id: "g-caja", tipo: "graf", w: 2, ic: "gbarras", t: "Caja proyectada, próximas 4 semanas", d: "Entradas, salidas y el saldo que va quedando." },
    { id: "g-pres", tipo: "graf", w: 2, ic: "ghoriz", t: "Real contra presupuesto, por rubro", d: "El desvío desfavorable, en fuego." },
    { id: "g-franja", tipo: "graf", w: 1, ic: "gbarras", t: "Ventas por franja horaria", d: "Mañana, mediodía, tarde y noche.", solo: "cafe", no: "Este negocio no vende por mostrador: no tiene franjas." }
  ];
  var INICIO_BASE = [["k-ventas"], ["k-resultado"], ["k-plata"], ["k-ticket"], ["g-dia", 2], ["g-12", 1], ["g-rubro", 1], ["t-canal", 1], ["t-cuentas", 1]];
  function bloque(id) { return BLOQUES.filter(function (b) { return b.id === id; })[0]; }
  function aplica(b, neg) { return !b.solo || b.solo === neg.id; }
  function tituloBloque(b, neg) { return b.id === "k-ticket" ? neg.m.ticketTitulo : b.id === "k-ventas" ? "Ventas de " + neg.mes : b.t; }
  function tablero(neg) {
    var g = (S.inicio || {})[neg.id];
    var l = Array.isArray(g) ? g : INICIO_BASE.map(function (x) { return { id: x[0], w: x[1] || 1 }; });
    var vistos = {};
    return l.filter(function (x) { var b = x && bloque(x.id); if (!b || !aplica(b, neg) || vistos[x.id]) return false; vistos[x.id] = true; return true; })
      .map(function (x) { return { id: x.id, w: x.w === 2 ? 2 : 1 }; });
  }
  function fijarTablero(neg, l) { S.inicio = S.inicio || {}; S.inicio[neg.id] = l; guardar(); }

  // Datos de los gráficos, coherentes con neg.m: ventas del mes, canales, gastos, resultado (oct. y nov.) y el presupuesto de Informes.
  var DI = {
    cafe: {
      res12: [2104300, -318600, 152400, 618900, 784200, 1021500, 1483700, 1118200, 1607400, 1382900, 1495740, 2250670],
      franjas: [["Mañana", "7 a 12 h", 6172800, 812], ["Mediodía", "12 a 15 h", 4938250, 401], ["Tarde", "15 a 19 h", 5472610, 571], ["Noche", "19 a 23 h", 1842640, 203]],
      // Lo que entra cada semana por ventas (salón, tarjetas, QR y apps) y lo que sale fijo; aparte se suman facturas de Compras y de Ventas.
      proyE: [4310000, 4480000, 4960000, 3870000],
      proyS: [[["Sueldos de noviembre", 4230000], ["Cuota del préstamo", 905200], ["Mercadería y gastos de la semana", 980000]],
        [["Aguinaldo", 1980000], ["Mercadería y gastos de la semana", 1450000], ["Servicios", 340000]],
        [["Resumen de tarjetas de crédito", 1846320.40], ["Mercadería y gastos de la semana", 1520000]],
        [["Retiros de socios", 1000000], ["Mercadería y gastos de la semana", 1380000], ["Servicios", 360000]]]
    },
    software: {
      res12: [652000, 604000, 676000, 718000, 789000, 803000, 868000, 912000, 931000, 1012000, 980000, 1105000],
      franjas: null,
      // Abonos de noviembre: el 01/11; soporte por hora: 06, 13, 19 y 25; proyecto web: el 28/11. [día, canal, monto]
      ventasDia: [[1, 0, 1320000], [6, 2, 40000], [13, 2, 40000], [19, 2, 40000], [25, 2, 40000], [28, 1, 440000]],
      proyE: [1320000, 40000, 40000, 0],
      proyS: [[["Otros gastos", 60000]], [["Otros gastos", 60000]], [["Monotributo de diciembre", 47320], ["Otros gastos", 60000]], [["Coworking de enero", 180000], ["Retiros de la titular", 400000]]]
    }
  };
  var SEMANAS_NOV = [[1, 7], [8, 14], [15, 21], [22, 28], [29, 30]];
  var cacheDias = {};
  function ventasDia(neg) {
    if (cacheDias[neg.id]) return cacheDias[neg.id];
    var d = [], i;
    for (i = 0; i < 30; i++) d.push(0);
    if (DI[neg.id].ventasDia) DI[neg.id].ventasDia.forEach(function (x) { d[x[0] - 1] += x[2]; });
    else {
      // El 01/11 fue domingo. Pesos por día de la semana, con un poco de ruido fijo; el 01 y el 14 son los del libro.
      var peso = [1, .78, .84, .9, .96, 1.16, 1.24], fijos = { 1: 611000, 14: 620600 }, semilla = 11, w = [], sw = 0;
      var azar = function () { semilla = (semilla * 9301 + 49297) % 233280; return semilla / 233280; };
      for (i = 0; i < 30; i++) { var x = fijos[i + 1] ? 0 : peso[i % 7] * (.88 + azar() * .24); w.push(x); sw += x; }
      var resto = neg.m.ventas.act - 611000 - 620600, acum = 0, ult = 0;
      for (i = 0; i < 30; i++) {
        if (fijos[i + 1]) { d[i] = fijos[i + 1]; continue; }
        d[i] = Math.round(resto * w[i] / sw / 100) * 100; acum += d[i]; ult = i;
      }
      d[ult] += resto - acum;
    }
    cacheDias[neg.id] = d;
    return d;
  }
  function canalSemanas(neg) {
    var d = ventasDia(neg), tot = SEMANAS_NOV.map(function (s) { var t = 0; for (var i = s[0]; i <= s[1]; i++) t += d[i - 1]; return t; });
    var m = SEMANAS_NOV.map(function () { return [0, 0, 0]; });
    if (DI[neg.id].ventasDia) {
      DI[neg.id].ventasDia.forEach(function (x) { SEMANAS_NOV.forEach(function (s, k) { if (x[0] >= s[0] && x[0] <= s[1]) m[k][x[1]] += x[2]; }); });
    } else {
      // Delivery y apps se reparten por semana con un ajuste; el salón es lo que queda de cada semana.
      var mult = [[1.04, .97, 1.08, .93, .98], [.95, 1.06, .97, 1.09, .9]];
      [1, 2].forEach(function (c, k) {
        var ct = neg.m.canales[c][1], p = tot.map(function (t, i) { return t * mult[k][i]; }), sp = p.reduce(function (a, b) { return a + b; }, 0), ac = 0;
        p.forEach(function (x, i) { var v = i === p.length - 1 ? Math.round((ct - ac) * 100) / 100 : Math.round(ct * x / sp); m[i][c] = v; ac += v; });
      });
      m.forEach(function (r, i) { r[0] = Math.round((tot[i] - r[1] - r[2]) * 100) / 100; });
    }
    return { tot: tot, m: m };
  }
  function proyeccion(neg) {
    var D = DI[neg.id], ini = suma(plataHoy(neg)), saldo = ini, cs = cuentasCli(neg), pp = pendientesProv(neg), out = [];
    for (var k = 0; k < 4; k++) {
      var desde = sumarDias(HOY, 7 * k), hasta = sumarDias(HOY, 7 * k + 6);
      var e = D.proyE[k], s = D.proyS[k].reduce(function (a, x) { return a + x[1]; }, 0), ec = 0, sp = 0;
      cs.forEach(function (c) { c.fc.forEach(function (f) { if (f.pend > 0 && f.v >= desde && f.v <= hasta) ec += f.pend; }); });
      pp.forEach(function (f) { if ((k === 0 ? true : f.v >= desde) && f.v <= hasta) sp += f.m; });
      e += ec; s += sp; saldo += e - s;
      out.push({ desde: desde, hasta: hasta, e: e, s: s, ec: ec, sp: sp, saldo: saldo });
    }
    return { ini: ini, sem: out };
  }
  function presRubros(neg) {
    var p = ges(neg).inf.presGastos;
    return neg.m.gastos.map(function (g) { return { t: g[0], r: g[1], p: p[g[0]] !== undefined ? p[g[0]] : g[1] }; });
  }

  // Ayudas de SVG: se dibuja al ancho real de la caja, así el texto no se deforma.
  function eje(n) {
    var a = Math.abs(n), s = n < 0 ? "− " : "";
    if (a >= 1e6) return s + "$ " + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(".", ",").replace(/,?0+$/, "") + " M";
    if (a >= 1e3) return s + "$ " + Math.round(a / 1e3) + " mil";
    return s + "$ " + Math.round(a);
  }
  function r1(n) { return Math.round(n * 10) / 10; }
  function svgAbre(w, h, aria) { return '<svg class="gsvg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="' + esc(aria) + '">'; }
  function tx(x, y, s, cls, anchor) { return '<text x="' + r1(x) + '" y="' + r1(y) + '"' + (cls ? ' class="' + cls + '"' : "") + (anchor ? ' text-anchor="' + anchor + '"' : "") + ">" + s + "</text>"; }
  function rc(x, y, w, h, cls, tip, rx) {
    return '<rect class="' + cls + '" x="' + r1(x) + '" y="' + r1(y) + '" width="' + r1(Math.max(0, w)) + '" height="' + r1(Math.max(0, h)) + '"' + (rx === 0 ? "" : ' rx="' + (rx || 2) + '"') + (tip ? ' data-tip="' + esc(tip) + '"' : "") + "></rect>";
  }
  function ln(x1, y1, x2, y2, cls) { return '<line class="' + cls + '" x1="' + r1(x1) + '" y1="' + r1(y1) + '" x2="' + r1(x2) + '" y2="' + r1(y2) + '"></line>'; }
  function entre(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function pasoLindo(r) { var p = Math.pow(10, Math.floor(Math.log(r) / Math.LN10)), f = r / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
  var LETRAS12 = ["D", "E", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N"];
  var MESES12 = ["dic. 2025", "ene. 2026", "feb. 2026", "mar. 2026", "abr. 2026", "may. 2026", "jun. 2026", "jul. 2026", "ago. 2026", "sep. 2026", "oct. 2026", "nov. 2026"];

  var GRAF = {
    // 1. Ventas por día del mes: barras, línea del promedio y el mejor día en fuego.
    "g-dia": function (neg, W) {
      var d = ventasDia(neg), n = d.length, H = 210, top = 24, bot = 22, ah = H - top - bot, max = Math.max.apply(null, d);
      var prom = d.reduce(function (a, b) { return a + b; }, 0) / n, im = d.indexOf(max), slot = W / n, bw = Math.max(3, slot * .68), k = ah / (max * 1.04);
      var s = svgAbre(W, H, "Ventas por día de " + neg.mes + ". Promedio de " + fmt(prom) + " por día. El mejor día, el " + (im + 1) + ", con " + fmt(max) + ".");
      s += ln(0, top + ah, W, top + ah, "base");
      d.forEach(function (v, i) {
        var h = v * k, x = i * slot + (slot - bw) / 2, dia = i + 1;
        if (v) s += rc(x, top + ah - h, bw, h, i === im ? "fuego" : "m", flarga("2026-11-" + String(dia).padStart(2, "0")) + "|" + fmt(v), bw < 6 ? 1 : 2);
        if (slot >= 22 || dia === 1 || dia % 5 === 0) s += tx(x + bw / 2, H - 6, dia, i === im ? "fuego-t" : "", "middle");
      });
      var yp = top + ah - prom * k;
      s += ln(0, yp, W, yp, "prom");
      s += tx(entre(im * slot + slot / 2, 28, W - 28), top + ah - max * k - 8, eje(max), "val fuego-t halo", "middle");
      return s + "</svg>";
    },
    // 2. Ventas por canal, apiladas por semana.
    "g-canal": function (neg, W) {
      var c = canalSemanas(neg), H = 230, top = 24, bot = 26, ah = H - top - bot, n = c.tot.length, slot = W / n, bw = Math.min(64, slot * .56);
      var max = Math.max.apply(null, c.tot) * 1.04;
      var s = svgAbre(W, H, "Ventas por canal en cada semana de " + neg.mes + ": " + c.tot.map(function (t, i) { return "del " + SEMANAS_NOV[i][0] + " al " + SEMANAS_NOV[i][1] + ", " + fmt(t); }).join("; ") + ".");
      s += ln(0, top + ah, W, top + ah, "base");
      c.m.forEach(function (fila, i) {
        var x = i * slot + (slot - bw) / 2, y = top + ah, rango = SEMANAS_NOV[i][0] + " al " + SEMANAS_NOV[i][1] + " de " + neg.mes;
        fila.forEach(function (v, j) { if (!v) return; var h = v / max * ah; y -= h; s += rc(x, y, bw, h, "s" + (j + 1), neg.m.canales[j][0] + " · del " + rango + "|" + fmt(v), 0); });
        if (c.tot[i]) s += tx(x + bw / 2, y - 7, eje(c.tot[i]), "val", "middle");
        s += tx(x + bw / 2, H - 7, SEMANAS_NOV[i][0] + "–" + SEMANAS_NOV[i][1], "", "middle");
      });
      return s + "</svg>";
    },
    // 3. Gastos por rubro: barras horizontales de mayor a menor.
    "g-rubro": function (neg, W) {
      var g = neg.m.gastos.slice().sort(function (a, b) { return b[1] - a[1]; }), tot = suma(g), max = g[0][1], ancho = W >= 520;
      var fh = ancho ? 32 : 46, H = g.length * fh, labW = ancho ? 186 : 0, valW = ancho ? 132 : 0, bwMax = W - labW - valW - (ancho ? 12 : 0);
      var s = svgAbre(W, H, "Gastos por rubro de " + neg.mes + ", de mayor a menor: " + g.map(function (x) { return x[0] + " " + fmt(x[1]); }).join("; ") + ".");
      g.forEach(function (x, i) {
        var y = i * fh, tip = x[0] + " · " + pct(x[1] / tot * 100) + " del total|" + fmt(x[1]);
        if (ancho) {
          s += tx(0, y + fh / 2 + 4.5, esc(x[0]), "lbl");
          s += rc(labW, y + fh / 2 - 5, bwMax, 10, "pista", null, 2) + rc(labW, y + fh / 2 - 5, bwMax * x[1] / max, 10, "m-ink", tip, 2);
          s += tx(W, y + fh / 2 + 4.5, fmt(x[1]), "num", "end");
        } else {
          s += tx(0, y + 17, esc(x[0]), "lbl") + tx(W, y + 17, fmt(x[1]), "num", "end");
          s += rc(0, y + 25, W, 8, "pista", null, 2) + rc(0, y + 25, W * x[1] / max, 8, "m-ink", tip, 2);
        }
      });
      return s + "</svg>";
    },
    // 4. Resultado de los últimos 12 meses: línea con el cero marcado.
    "g-res": function (neg, W) {
      var r = DI[neg.id].res12, H = 210, top = 26, bot = 22, ah = H - top - bot, px = 16, pl = 54;
      var hi = Math.max(0, Math.max.apply(null, r)), lo = Math.min(0, Math.min.apply(null, r)), paso = pasoLindo((hi - lo) / 3);
      hi = Math.ceil(hi / paso) * paso; lo = Math.floor(lo / paso) * paso;
      var y = function (v) { return top + (hi - v) / (hi - lo) * ah; }, x = function (i) { return pl + i * (W - pl - px) / (r.length - 1); };
      var s = svgAbre(W, H, "Resultado de los últimos 12 meses, de diciembre 2025 a noviembre 2026: " + r.map(function (v, i) { return MESES12[i] + " " + (v < 0 ? "− " : "") + fmt(v); }).join("; ") + ".");
      for (var v = lo; v <= hi + 1; v += paso) { s += ln(0, y(v), W, y(v), v === 0 ? "cero" : "grilla"); s += tx(0, y(v) - 5, eje(Math.round(v)), "halo"); }
      var pts = r.map(function (v, i) { return r1(x(i)) + "," + r1(y(v)); });
      s += '<path class="area" d="M' + r1(x(0)) + "," + r1(y(0)) + "L" + pts.join("L") + "L" + r1(x(r.length - 1)) + "," + r1(y(0)) + 'Z"></path>';
      s += '<path class="linea" d="M' + pts.join("L") + '"></path>';
      var ult = r.length - 1;
      r.forEach(function (v, i) {
        s += '<circle class="pt' + (i === ult ? " fuego" : v < 0 ? " neg" : "") + '" cx="' + r1(x(i)) + '" cy="' + r1(y(v)) + '" r="' + (i === ult ? 4.5 : 3.5) + '" data-tip="' + esc(MESES12[i] + "|" + (v < 0 ? "− " : "") + fmt(v)) + '"></circle>';
        if (v < 0) s += tx(x(i) + 8, y(v) + 4, eje(v), "neg halo", "start");
        s += tx(x(i), H - 6, LETRAS12[i], i === ult ? "fuego-t" : "", "middle");
      });
      s += tx(x(ult) - 8, y(r[ult]) - 10, eje(r[ult]), "val fuego-t halo", "end");
      return s + "</svg>";
    },
    // 5. Caja proyectada: entradas y salidas por semana, y el saldo que queda (el punto más bajo en fuego).
    "g-caja": function (neg, W) {
      var p = proyeccion(neg), sem = p.sem, H = 260, top = 40, bot = 26, ah = H - top - bot, px = 8;
      var vals = [p.ini]; sem.forEach(function (x) { vals.push(x.e, x.s, x.saldo); });
      var hi = Math.max.apply(null, vals) * 1.08, lo = Math.min(0, Math.min.apply(null, vals) * 1.15);
      var y = function (v) { return top + (hi - v) / (hi - lo) * ah; }, l0 = px + 4, slot = (W - l0 - px - 4) / 4, bw = Math.min(26, slot * .24);
      var cx = function (k) { return l0 + slot * k + slot / 2; };
      var im = 0; sem.forEach(function (x, k) { if (x.saldo < sem[im].saldo) im = k; });
      var s = svgAbre(W, H, "Caja proyectada de las próximas 4 semanas. Hoy: " + fmt(p.ini) + ". " + sem.map(function (x) { return "Semana del " + fcorta(x.desde) + ": entra " + fmt(x.e) + ", sale " + fmt(x.s) + ", queda " + fmt(x.saldo); }).join(". ") + ".");
      s += ln(0, y(0), W, y(0), "base");
      sem.forEach(function (x, k) {
        var c = cx(k), sem_ = "Semana del " + fcorta(x.desde) + " al " + fcorta(x.hasta);
        s += rc(c - bw - 2, y(x.e), bw, y(0) - y(x.e), "s2", "Entradas · " + sem_ + "|" + fmt(x.e));
        s += rc(c + 2, y(x.s), bw, y(0) - y(x.s), "s3", "Salidas · " + sem_ + "|" + fmt(x.s));
        s += tx(c, H - 7, fcorta(x.desde), "", "middle");
      });
      // El saldo se marca al terminar cada semana (entre grupos); las cifras van en una fila arriba para no pisar las barras.
      var puntos = [[l0, p.ini]].concat(sem.map(function (x, k) { return [l0 + slot * (k + 1), x.saldo]; }));
      var angosto = W < 480;
      puntos.forEach(function (q, i) { s += ln(q[0], angosto && i % 2 ? 33 : 18, q[0], y(q[1]) - 5, "grilla"); });
      s += '<path class="linea" d="M' + puntos.map(function (q) { return r1(q[0]) + "," + r1(y(q[1])); }).join("L") + '"></path>';
      puntos.forEach(function (q, i) {
        var bajo = i - 1 === im, cls = "pt" + (bajo ? " fuego" : q[1] < 0 ? " neg" : "");
        s += '<circle class="' + cls + '" cx="' + r1(q[0]) + '" cy="' + r1(y(q[1])) + '" r="' + (bajo ? 4.5 : 3.5) + '" data-tip="' + esc((i ? "Saldo al " + fcorta(sem[i - 1].hasta) : "Caja y bancos hoy") + "|" + fmt(q[1])) + '"></circle>';
        s += tx(q[0], angosto && i % 2 ? 27 : 12, angosto ? eje(q[1]).replace("$ ", "") : eje(q[1]), "val" + (bajo ? " fuego-t" : ""), i === 0 ? "start" : i === puntos.length - 1 ? "end" : "middle");
      });
      return s + "</svg>";
    },
    // 6. Real contra presupuesto por rubro: marca del presupuesto y el exceso (desfavorable) en fuego.
    "g-pres": function (neg, W) {
      var f = presRubros(neg), max = Math.max.apply(null, f.map(function (x) { return Math.max(x.r, x.p); })), ancho = W >= 560;
      var fh = ancho ? 34 : 50, H = f.length * fh + 4, labW = ancho ? 186 : 0, dW = ancho ? 128 : 0, bwMax = W - labW - dW - (ancho ? 16 : 6);
      var s = svgAbre(W, H, "Gastos reales contra presupuesto de " + neg.mes + ": " + f.map(function (x) { var d = x.r - x.p; return x.t + " " + (d > 0 ? "se pasó " + fmt(d) : d < 0 ? "quedó " + fmt(-d) + " abajo" : "justo"); }).join("; ") + ".");
      f.forEach(function (x, i) {
        var y0 = i * fh, by = ancho ? y0 + fh / 2 - 5 : y0 + 27, bx = labW, k = bwMax / max, d = x.r - x.p;
        var txt = d > 0.005 ? "+ " + fmt(d) : d < -0.005 ? "− " + fmt(-d) : "En presupuesto", cls = d > 0.005 ? "num fuego-t" : "num mut";
        var tip = x.t + " · presupuesto " + fmt(x.p) + "|Real " + fmt(x.r);
        if (ancho) { s += tx(0, y0 + fh / 2 + 4.5, esc(x.t), "lbl") + tx(W, y0 + fh / 2 + 4.5, txt, cls, "end"); }
        else { s += tx(0, y0 + 17, esc(x.t), "lbl") + tx(W, y0 + 17, txt, cls, "end"); }
        s += rc(bx, by, bwMax, 10, "pista", null, 2);
        s += rc(bx, by, Math.min(x.r, x.p) * k, 10, "m-ink", tip, 2);
        if (d > 0.005) s += rc(bx + x.p * k, by, d * k, 10, "fuego", x.t + " · por encima del presupuesto|+ " + fmt(d), 0);
        s += ln(bx + x.p * k, by - 4, bx + x.p * k, by + 14, "tick");
      });
      return s + "</svg>";
    },
    // 7. Ventas por franja horaria.
    "g-franja": function (neg, W) {
      var f = DI[neg.id].franjas, H = 230, top = 26, bot = 40, ah = H - top - bot, slot = W / f.length, bw = Math.min(60, slot * .5);
      var tot = f.reduce(function (a, x) { return a + x[2]; }, 0), vs = f.map(function (x) { return x[2]; }), imx = vs.indexOf(Math.max.apply(null, vs)), max = vs[imx] * 1.04;
      var s = svgAbre(W, H, "Ventas por franja horaria en " + neg.mes + ": " + f.map(function (x) { return x[0] + " " + fmt(x[2]) + ", " + x[3] + " tickets"; }).join("; ") + ".");
      s += ln(0, top + ah, W, top + ah, "base");
      f.forEach(function (x, i) {
        var h = x[2] / max * ah, cx = i * slot + slot / 2, top_ = i === imx;
        s += rc(cx - bw / 2, top + ah - h, bw, h, top_ ? "m-ink" : "m", x[0] + " · " + x[1] + " · " + miles(x[3]) + " tickets de " + fmtEntero(x[2] / x[3]) + "|" + fmt(x[2]));
        s += tx(cx, top + ah - h - 8, eje(x[2]), "val", "middle");
        s += tx(cx, H - 22, x[0], "lbl", "middle") + tx(cx, H - 6, x[1] + " · " + pct(x[2] / tot * 100, 0), "", "middle");
      });
      return s + "</svg>";
    }
  };
  var ALTO = { "g-dia": 210, "g-canal": 230, "g-res": 210, "g-caja": 260, "g-franja": 230 };
  function lienzo(id) { return '<div class="lienzo" data-g="' + id + '" style="min-height:' + (ALTO[id] || 120) + 'px"></div>'; }
  function leyenda(items) { return '<div class="g-ley">' + items.map(function (x) { return '<span><i class="' + x[0] + '" aria-hidden="true"></i>' + x[1] + "</span>"; }).join("") + "</div>"; }
  function pie(t) { return '<p class="chico muted g-pie">' + t + "</p>"; }

  // Contenido de cada bloque (sin la caja).
  function contenidoBloque(id, neg) {
    var m = neg.m, plata = plataHoy(neg), dinero = suma(plata);
    function cmp(t, v) { return "<span>" + t + ' <b class="' + (v.v < 0 ? "neg" : "") + '">' + v.txt + "</b></span>"; }
    function cab(t, der) { return '<div class="card-cab"><h3>' + t + "</h3>" + der + "</div>"; }
    switch (id) {
      case "k-ventas": return '<span class="label">Ventas de ' + neg.mes + '</span><div class="kpi" data-cuenta="' + m.ventas.act + '">' + corto(m.ventas.act) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + fmt(m.ventas.act) + '</div><div class="compara">' + cmp("Contra octubre", variacion(m.ventas.act, m.ventas.ant)) + cmp("Contra nov. 2025", variacion(m.ventas.act, m.ventas.anio)) + "</div>";
      case "k-resultado": return '<span class="label">Resultado del mes</span><div class="kpi" data-cuenta="' + m.resultado.act + '">' + corto(m.resultado.act) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + fmt(m.resultado.act) + '</div><div class="compara"><span>Margen <b>' + pct(m.resultado.act / m.ventas.act * 100) + "</b></span>" + cmp("Contra octubre", variacion(m.resultado.act, m.resultado.ant)) + "</div>";
      case "k-plata": return '<span class="label">Caja y bancos hoy</span><div class="kpi" data-cuenta="' + dinero + '">' + corto(dinero) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + fmt(dinero) + '</div><div class="compara"><span>En ' + plata.length + " cuentas, al " + fcorta(HOY) + "</span></div>";
      case "k-ticket": {
        var tk = neg.id === "cafe" ? m.ventas.act / m.tickets.act : m.ticketBase / m.tickets.act, tkAnt = neg.id === "cafe" ? m.ventas.ant / m.tickets.ant : 1200000 / m.tickets.ant;
        return '<span class="label">' + m.ticketTitulo + '</span><div class="kpi">' + fmtEntero(tk) + '</div><div class="num muted" style="text-align:left;font-size:13px">' + miles(m.tickets.act) + " " + m.ticketUnidad + '</div><div class="compara">' + cmp("Contra octubre", variacion(tk, tkAnt)) + "</div>";
      }
      case "g-12": return cab("Ventas de los últimos 12 meses.", '<span class="label">Dic. 2025 – nov. 2026</span>') + graficoSVG(neg);
      case "g-dia": {
        var d = ventasDia(neg), prom = d.reduce(function (a, b) { return a + b; }, 0) / d.length, mx = Math.max.apply(null, d), im = d.indexOf(mx);
        return cab("Ventas por día del mes.", '<span class="label">' + neg.mesTitulo + "</span>") + lienzo(id) +
          pie("Promedio por día: <span class=\"num\">" + fmt(prom) + "</span> (la línea punteada). El mejor día, el " + flarga("2026-11-" + String(im + 1).padStart(2, "0")) + ": <span class=\"num\">" + fmt(mx) + "</span>.");
      }
      case "g-rubro": return cab("Gastos por rubro.", '<span class="num muted">' + fmt(suma(m.gastos)) + "</span>") + lienzo(id);
      case "t-canal": {
        var tc = suma(m.canales);
        return cab("Ventas por canal.", '<span class="label">' + neg.mes.charAt(0).toUpperCase() + neg.mes.slice(1) + "</span>") +
          '<div class="canal-barra" role="img" aria-label="Reparto de ventas por canal">' + m.canales.map(function (c) { return '<span style="flex:' + c[1] + '"></span>'; }).join("") + "</div>" +
          m.canales.map(function (c, i) { return '<div class="leyenda-fila c' + (i + 1) + '"><i aria-hidden="true"></i><span>' + c[0] + '</span><span class="chico muted">' + pct(c[1] / tc * 100, 0) + '</span><span class="num">' + fmt(c[1]) + "</span></div>"; }).join("");
      }
      case "t-cuentas": return cab("Caja y bancos.", '<span class="label">Hoy</span>') + '<div class="cuentas-lista">' + plata.map(function (x) { return '<div class="fila"><span>' + x[0] + '</span><span class="num">' + fmt(x[1]) + "</span></div>"; }).join("") +
        '<div class="fila" style="border-top:1px solid var(--ink);font-weight:500"><span>Total</span><span class="num" style="font-weight:500">' + fmt(dinero) + "</span></div></div>";
      case "g-canal": return cab("Ventas por canal, semana a semana.", '<span class="label">' + neg.mesTitulo + "</span>") + lienzo(id) +
        leyenda(m.canales.map(function (c, i) { return ["s" + (i + 1), c[0] + ' <span class="num">' + eje(c[1]) + "</span>"]; })) + pie("Semanas de " + neg.mes + "; la última tiene dos días. Suman " + fmt(m.ventas.act) + ", las ventas del mes.");
      case "g-res": {
        var r = DI[neg.id].res12, acu = r.reduce(function (a, b) { return a + b; }, 0), negs = r.map(function (v, i) { return v < 0 ? MESES12[i].split(" ")[0].replace(".", "") : null; }).filter(Boolean);
        var NOMBRE = { dic: "diciembre", ene: "enero", feb: "febrero", mar: "marzo", abr: "abril", may: "mayo", jun: "junio", jul: "julio", ago: "agosto", sep: "septiembre", oct: "octubre", nov: "noviembre" };
        return cab("Resultado de los últimos 12 meses.", '<span class="label">Dic. 2025 – nov. 2026</span>') + lienzo(id) +
          pie("Acumulado de los 12 meses: <span class=\"num\">" + fmt(acu) + "</span>. " + (negs.length ? (negs.length === 1 ? "Un mes dio pérdida: " : negs.length + " meses dieron pérdida: ") + negs.map(function (x) { return NOMBRE[x]; }).join(", ") + "." : "Ningún mes dio pérdida."));
      }
      case "g-caja": {
        var p = proyeccion(neg), u = p.sem[3];
        return cab("Caja proyectada.", '<span class="label">Del ' + fcorta(p.sem[0].desde) + " al " + fcorta(u.hasta) + "</span>") + lienzo(id) +
          leyenda([["s2", "Entradas"], ["s3", "Salidas"], ["linea", "Saldo: hoy y al terminar cada semana"], ["fuego redondo-i", "El punto más bajo"]]) +
          pie("Arranca con " + fmt(p.ini) + " de caja y bancos hoy y termina en " + fmt(u.saldo) + ". Suma las facturas que vencen en Compras y en Ventas; lo vencido de clientes no se cuenta.");
      }
      case "g-pres": {
        var f = presRubros(neg), tr = f.reduce(function (a, x) { return a + x.r; }, 0), tp = f.reduce(function (a, x) { return a + x.p; }, 0);
        return cab("Real contra presupuesto.", '<span class="label">' + neg.mesTitulo + "</span>") + lienzo(id) +
          leyenda([["m-ink", "Real"], ["tick", "Presupuesto"], ["fuego", "Por encima de lo presupuestado"]]) +
          pie("Gastos: real " + fmt(tr) + " contra " + fmt(tp) + " presupuestados (" + (tr > tp ? "+ " : "− ") + fmt(Math.abs(tr - tp)) + "). El mismo presupuesto de Informes, inventado.");
      }
      case "g-franja": {
        var fr = DI[neg.id].franjas, top = fr.slice().sort(function (a, b) { return b[2] - a[2]; })[0];
        return cab("Ventas por franja horaria.", '<span class="label">' + neg.mesTitulo + "</span>") + lienzo(id) +
          pie("La franja más fuerte: " + top[0].toLowerCase() + ", con " + miles(top[3]) + " tickets de " + fmtEntero(top[2] / top[3]) + " en promedio.");
      }
    }
    return "";
  }
  function herramientas(x, i, total, b, neg) {
    var t = esc(tituloBloque(b, neg));
    return '<div class="b-herr" role="group" aria-label="Acomodar ' + t + '">' +
      '<button class="redondo mov" type="button" data-act="b-mover" data-id="' + x.id + '" data-dir="-1" aria-label="Mover antes: ' + t + '"' + (i === 0 ? " disabled" : "") + ">" + ic("antes") + "</button>" +
      '<button class="redondo mov" type="button" data-act="b-mover" data-id="' + x.id + '" data-dir="1" aria-label="Mover después: ' + t + '"' + (i === total - 1 ? " disabled" : "") + ">" + ic("der") + "</button>" +
      (b.tipo === "kpi" ? "" : '<span class="seg" role="group" aria-label="Ancho del bloque"><button type="button" data-act="b-ancho" data-id="' + x.id + '" data-w="1" aria-pressed="' + (x.w === 1) + '">Angosto</button><button type="button" data-act="b-ancho" data-id="' + x.id + '" data-w="2" aria-pressed="' + (x.w === 2) + '">Ancho</button></span>') +
      '<button class="redondo quitar-b" type="button" data-act="b-quitar" data-id="' + x.id + '" aria-label="Quitar ' + t + '">' + ic("x") + "</button></div>";
  }
  function vistaInicio(neg) {
    var l = tablero(neg), ed = !!ui.editInicio, plata = plataHoy(neg), dinero = suma(plata), r = resumenCierre(neg), cerrado = S.cerrado[neg.id];
    var bloques = l.map(function (x, i) {
      var b = bloque(x.id), cls = b.tipo === "kpi" ? "b-kpi" : x.w === 2 ? "b-ancho" : "b-angosto";
      return '<section class="card bloque ' + cls + '" data-b="' + x.id + '" aria-label="' + esc(tituloBloque(b, neg)) + '">' + (ed ? herramientas(x, i, l.length, b, neg) : "") + '<div class="b-cuerpo">' + contenidoBloque(x.id, neg) + "</div></section>";
    }).join("") || '<div class="card bloque b-ancho vacio-tablero"><h3>El tablero quedó vacío.</h3><p class="small muted">Sumá métricas y gráficos desde el catálogo, o volvé a las de siempre.</p>' +
      (ed ? "" : '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn btn-ink btn-mini" type="button" data-act="inicio-editar" data-ir="agregar">' + ic("mas") + 'Agregar una métrica</button><button class="btn btn-tx" type="button" data-act="inicio-base">Volver a las de siempre</button></div>') + "</div>";
    var catalogo = "";
    if (ed) {
      var en = {}; l.forEach(function (x) { en[x.id] = true; });
      var libres = BLOQUES.filter(function (b) { return !en[b.id]; });
      catalogo = '<section class="seccion" aria-labelledby="t-agregar"><div class="seccion-cab"><h2 id="t-agregar">Agregar una métrica.</h2>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-tx" type="button" data-act="inicio-base">' + ic("deshacer") + 'Volver a las de siempre</button><button class="btn btn-ink btn-mini" type="button" data-act="inicio-editar">Listo</button></div></div>' +
        (libres.length ? '<div class="cat-b">' + libres.map(function (b) {
          var ok = aplica(b, neg);
          return '<button class="cat-item" type="button" data-act="b-agregar" data-id="' + b.id + '"' + (ok ? "" : " disabled") + '><span class="ic-caja">' + ic(b.ic) + '</span><span class="cat-t"><strong>' + esc(tituloBloque(b, neg)) + '</strong><span class="chico muted">' + (ok ? b.d : b.no) + "</span>" +
            '<span class="label">' + (b.tipo === "kpi" ? "Tarjeta" : b.tipo === "lista" ? "Tarjeta con lista" : "Gráfico") + "</span></span>" + (ok ? ic("mas", "mas-i") : "") + "</button>";
        }).join("") + "</div>" : '<p class="small muted">Ya están todas en el tablero.</p>') + "</section>";
    }
    var acc = [["ventas", "Ventas", textoVentas(neg)], ["compras", "Compras", textoCompras(neg)], ["stock", "Stock", neg.accesos.stock], ["tesoreria", "Tesorería", fmt(dinero) + " en " + plata.length + " cuentas"]].map(function (a) {
      return '<a class="card acceso" href="#/' + neg.id + "/" + a[0] + '"><div class="cab"><span class="ic-caja">' + ic(a[0]) + "</span>" + ic("flecha") + "</div><div><h3>" + a[1] + '</h3><div class="dato">' + a[2] + "</div></div></a>";
    }).join("");
    var segs = ""; for (var i = 0; i < r.total; i++) segs += "<span" + (i < r.ok ? ' class="' + (cerrado ? "ink" : "on") + '"' : "") + "></span>";
    var cierre = '<a class="cierre-mini" href="#/' + neg.id + '/cierre" style="text-decoration:none">' + ic(cerrado ? "candado" : "cierre") +
      "<span><strong style=\"font-weight:500\">Noviembre:</strong> " + (cerrado ? "cerrado y bloqueado" : r.ok + " de " + r.total + " controles cierran") + '</span><span class="segs" aria-hidden="true">' + segs + '</span><span class="ver link">Ver cierre ' + ic("der") + "</span></a>";
    var botones = ed ? '<button class="btn btn-ink btn-mini" type="button" data-act="inicio-editar">' + ic("check") + "Listo</button>" :
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-sec btn-mini" type="button" data-act="inicio-editar" data-ir="agregar">' + ic("mas") + 'Agregar una métrica</button><button class="btn btn-tx" type="button" data-act="inicio-editar">' + ic("lapiz") + "Personalizar</button></div>";

    return '<div class="encabezado"><div><span class="label">/ Inicio · ' + neg.mesTitulo + ", al " + fcorta(HOY) + " :</span><h1>Cómo viene " + neg.nombre + '.</h1><p class="bajada">' +
      (ed ? "Mové, agrandá o sacá cada bloque. Lo que saques queda en el catálogo, abajo. Se guarda solo." : "Los números del mes, de un vistazo.") + "</p></div>" + botones + "</div>" +
      '<div class="tablero' + (ed ? " editando" : "") + '" id="tablero">' + bloques + "</div>" + catalogo +
      '<section class="seccion"><div class="seccion-cab"><h2>Gestión.</h2></div><div class="accesos">' + acc + "</div></section>" +
      '<section class="seccion" aria-label="Cierre del mes">' + cierre + "</section>";
  }
  // Dibuja los gráficos al ancho real de su caja y los redibuja si la caja cambia de tamaño.
  var observador = null;
  function dibujarGraficos() {
    if (observador) { observador.disconnect(); observador = null; }
    var ls = $$("#main .lienzo"); if (!ls.length || !R.neg) return;
    var neg = R.neg;
    function uno(el) {
      var w = Math.floor(el.clientWidth); if (!w || el._w === w) return;
      el._w = w; el.innerHTML = GRAF[el.getAttribute("data-g")](neg, w) + '<div class="tip oculto" aria-hidden="true"></div>';
      el.style.minHeight = "";
    }
    ls.forEach(uno);
    if (window.ResizeObserver) {
      var pend = false;
      observador = new ResizeObserver(function () { if (pend) return; pend = true; requestAnimationFrame(function () { pend = false; ls.forEach(function (el) { if (el.isConnected) uno(el); }); }); });
      ls.forEach(function (el) { observador.observe(el); });
    }
  }
  function tipGrafico(mark, mostrar) {
    var lz = mark.closest(".lienzo"), tip = lz && $(".tip", lz); if (!tip) return;
    if (!mostrar) { tip.classList.add("oculto"); return; }
    var p = mark.getAttribute("data-tip").split("|"), lb = lz.getBoundingClientRect(), mb = mark.getBoundingClientRect();
    tip.innerHTML = "<span>" + esc(p[0]) + "</span><b>" + esc(p[1] || "") + "</b>";
    tip.classList.remove("oculto");
    var w = tip.offsetWidth, x = entre(mb.left - lb.left + mb.width / 2, w / 2, lb.width - w / 2);
    tip.style.left = x + "px"; tip.style.top = (mb.top - lb.top - 8) + "px";
  }
  document.addEventListener("mouseover", function (e) { var m = e.target.closest && e.target.closest(".lienzo [data-tip]"); if (m) tipGrafico(m, true); });
  document.addEventListener("mouseout", function (e) { var m = e.target.closest && e.target.closest(".lienzo [data-tip]"); if (m) tipGrafico(m, false); });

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
    var b = bandejaDe(neg).filter(function (x) { return x.id === id; })[0];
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
    return '<div class="encabezado"><div><span class="label">/ Contabilidad · ' + neg.nombre + ' :</span><h1>Movimientos.</h1><p class="bajada">El libro diario (asientos) de ' + neg.mes + " y lo que va de diciembre. Cada asiento muestra de dónde salió.</p></div>" +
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
    S.extras[neg.id].push({ n: nn, f: a.f > FIN_NOV ? HOY : "2026-11-30", c: "Reversión del asiento " + nro(n) + " · " + a.c, o: "Reversión", ref: "Revertido por Ana Ejemplo el " + fcorta(HOY), l: a.l.map(function (x) { return [x[0], x[2], x[1]]; }), de: n });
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

  /* ================= Gestión: datos inventados ================= */
  // Proveedores, clientes con cuenta corriente, lo que vence en los próximos 7 días, archivos de ejemplo e informes.
  // Los saldos al 30/11 son los del balance: Proveedores a pagar = facturas pendientes al 30/11; clientes = facturas sin cobrar.
  var FIN_NOV = "2026-11-30";
  function sumarDias(iso, n) { var d = fdate(iso); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function diasEntre(a, b) { return Math.round((fdate(b) - fdate(a)) / 864e5); }
  var EN7 = sumarDias(HOY, 7);
  var TRAMOS = ["Al día", "1 a 30 días", "31 a 60 días", "61 a 90 días", "Más de 90 días"];
  function tramo(v) { var d = diasEntre(v, HOY); return d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4; }
  function venceTxt(v) {
    var d = diasEntre(HOY, v);
    if (d < 0) return "Venció hace " + (-d) + (d === -1 ? " día" : " días");
    if (d === 0) return "Vence hoy";
    if (d === 1) return "Vence mañana";
    return "Vence en " + d + " días";
  }
  var GES = {
    cafe: {
      cajas: { "1.1.01": "Caja", "1.1.02": "Banco", "1.1.03": "Banco", "1.1.04": "Billetera" }, ctaCli: "1.1.06", ctaProv: "2.1.01", pagoDef: "1.1.02",
      prov: [
        { id: "ld", n: "Lácteos Inventados", datos: "CUIT 30-00000000-9 (inventado) · leche y crema · paga a 15 días", fact: [
          { id: "f3", comp: "FA 0004-00019230", f: "2026-11-12", v: "2026-11-27", m: 312400, q: "Leche y crema" },
          { id: "f7", comp: "FA 0004-00019388", f: "2026-12-03", v: "2026-12-18", m: 245600, q: "Leche y crema" }] },
        { id: "ds", n: "Distribuidora Sur", datos: "CUIT 30-00000000-8 (inventado) · bebidas · paga a 15 días", fact: [
          { id: "f4", comp: "FA 0001-00087412", f: "2026-11-18", v: "2026-12-03", m: 428700, q: "Bebidas" }] },
        { id: "de", n: "Descartables Modelo", datos: "CUIT 30-00000000-2 (inventado) · vasos y tapas · paga a 15 días", fact: [
          { id: "f5", comp: "FA 0007-00002251", f: "2026-11-24", v: "2026-12-09", m: 184300, q: "Vasos y tapas para llevar" }] },
        { id: "te", n: "Tostadero Ejemplo", datos: "CUIT 30-00000000-7 (inventado) · café en grano · paga a 15 días", fact: [
          { id: "f6", comp: "FA 0002-00004902", f: "2026-11-26", v: "2026-12-11", m: 393500, q: "Café en grano" }] },
        { id: "dm", n: "Distribuidora Modelo", datos: "CUIT 30-00000000-3 (inventado) · mercadería · paga a 15 días", fact: [
          { id: "f1", comp: "FA 0004-00012345", f: "2026-11-03", v: "2026-11-18", m: 482300, q: "Mercadería", pag: { f: "2026-11-20", n: 450, cuenta: "1.1.02" } }] },
        { id: "le", n: "Limpieza Ejemplo", datos: "CUIT 20-00000000-5 (inventado) · artículos de limpieza · paga al contado", fact: [
          { id: "f8", comp: "FC 0001-00000318", f: "2026-11-14", v: "2026-11-14", m: 12300, q: "Artículos de limpieza", pag: { f: "2026-11-14", n: 448, cuenta: "1.1.01" } }] }
      ],
      cli: [
        { id: "cw", n: "Coworking Ejemplo", datos: "CUIT 30-00000000-1 (inventado) · cafés de la oficina, a mes vencido · vence a 10 días", mail: "administracion@coworking.ejemplo",
          fc: [{ id: "c1", comp: "FC 0002-00000141", f: "2026-10-31", v: "2026-11-10", m: 162000, det: "Consumo de octubre" }, { id: "c2", comp: "FC 0002-00000163", f: "2026-11-30", v: "2026-12-10", m: 96400, det: "Consumo de noviembre" }],
          ab: [{ f: "2026-11-05", tipo: "NC", comp: "NC 0002-00000008", det: "Bonificación por un pedido incompleto", m: 4000, imp: { c1: 4000 } }, { f: "2026-11-28", tipo: "Cobro", comp: "Recibo 0001-00000412", det: "Transferencia al Banco Sur", m: 158000, imp: { c1: 158000 } }] },
        { id: "in", n: "Inmobiliaria Ejemplo", datos: "CUIT 30-00000000-4 (inventado) · desayunos para reuniones · vence a 10 días", mail: "pagos@inmobiliaria.ejemplo",
          fc: [{ id: "c3", comp: "FC 0002-00000140", f: "2026-10-31", v: "2026-11-10", m: 42000, det: "Consumo de octubre" }, { id: "c4", comp: "FC 0002-00000164", f: "2026-11-30", v: "2026-12-10", m: 38500, det: "Consumo de noviembre" }], ab: [] },
        { id: "ej", n: "Estudio Jurídico Ejemplo", datos: "CUIT 30-00000000-5 (inventado) · desayunos de trabajo · vence a 10 días", mail: "estudio@juridico.ejemplo",
          fc: [{ id: "c7", comp: "FC 0002-00000131", f: "2026-09-15", v: "2026-09-25", m: 64000, det: "Desayunos de septiembre" }], ab: [] },
        { id: "gm", n: "Gimnasio Modelo", datos: "CUIT 30-00000000-0 (inventado) · viandas · vence a 10 días", mail: "admin@gimnasio.ejemplo",
          fc: [{ id: "c8", comp: "FC 0002-00000150", f: "2026-11-20", v: "2026-11-30", m: 55000, det: "Viandas de noviembre" }], ab: [] },
        { id: "ac", n: "Academia Ejemplo", datos: "CUIT 30-00000000-6 (inventado) · catering de cursos · vence a 10 días", mail: "tesoreria@academia.ejemplo",
          fc: [{ id: "c5", comp: "FC 0002-00000098", f: "2026-07-20", v: "2026-07-30", m: 10000, det: "Catering de julio" }, { id: "c6", comp: "FC 0002-00000121", f: "2026-09-30", v: "2026-10-10", m: 30000, det: "Catering de septiembre" }],
          ab: [{ f: "2026-10-15", tipo: "Cobro", comp: "Recibo 0001-00000398", det: "Efectivo en el local, pago parcial", m: 12000, imp: { c6: 12000 } }] }
      ],
      prox: {
        pagos: [["2026-12-10", "Sueldos de noviembre", "Sueldos a pagar · sale de Banco Norte", 4230000], ["2026-12-12", "Cuota del préstamo", "Débito automático en Banco Norte", 905200]],
        cobros: [["2026-12-09", "Liquidación de tarjetas", "Lote de la semana · acredita en Banco Norte", 1214380], ["2026-12-14", "App Uno (delivery)", "Liquidación semanal, neta de comisión", 702300]]
      },
      archivos: [
        { nombre: "extracto-banco-norte-diciembre.pdf", fuente: "Banco Norte · extracto", periodo: "Del 01/12 al 06/12", items: [
          { id: "i1", f: "2026-12-02", txt: "AGUAS EJEMPLO DEB AUT", de: "Banco Norte · extracto de diciembre", monto: -41200, prop: "5.2.03", contra: "1.1.02", por: "Se parece a 2 pagos anteriores a Servicios", conf: 2 },
          { id: "i2", f: "2026-12-03", txt: "IMP DEB/CRED BANCARIOS", de: "Banco Norte · extracto de diciembre", monto: -6420, prop: "5.2.07", contra: "1.1.02", por: "Dice “IMP DEB/CRED”: va a Gastos bancarios", conf: 3 },
          { id: "i3", f: "2026-12-05", txt: "COMISION TRANSFERENCIA", de: "Banco Norte · extracto de diciembre", monto: -1850, prop: "5.2.07", contra: "1.1.02", por: "Dice “COMISION”: va a Gastos bancarios", conf: 2 }] },
        { nombre: "gastos-caja-diciembre.xlsx", fuente: "Fudo · gastos de caja", periodo: "Del 01/12 al 06/12", items: [
          { id: "i4", f: "2026-12-04", txt: "Hielo y descartables", de: "Fudo · gastos-caja-diciembre.xlsx", monto: -15600, prop: "5.1.01", contra: "1.1.01", por: "El mismo texto que un gasto de caja del 14/11", conf: 2 },
          { id: "i5", f: "2026-12-06", txt: "Artículos de limpieza", de: "Fudo · gastos-caja-diciembre.xlsx", monto: -8900, prop: "5.2.05", contra: "1.1.01", por: "Regla: “limpieza” va a Mantenimiento y limpieza", conf: 3 }] }
      ],
      inf: {
        presVentas: [11000000, 2600000, 4200000], costo: "Mercadería (costo)",
        presGastos: { "Mercadería (costo)": 6408000, "Sueldos y cargas": 4230000, "Alquiler": 2100000, "Comisiones de cobro": 1000000, "Servicios": 880000, "Mantenimiento y limpieza": 380000, "Otros gastos": 350000, "Intereses del préstamo": 300000 },
        entro: [["Salón, en efectivo", 2390000, 2300000], ["Salón, tarjetas y QR (liquidaciones)", 8802140, 8600000], ["Delivery propio", 2541300, 2550000], ["Apps de delivery (netas de comisión)", 3870410, 3800000]],
        salio: [["Proveedores de mercadería", 5864300, 5700000], ["Alquiler y servicios", 3021300, 2980000], ["Sueldos de octubre", 3890000, 3890000], ["Impuestos", 612480, 600000], ["Resumen de tarjetas de crédito", 1240600, 1300000], ["Cuota del préstamo", 905200, 905200], ["Retiros de socios", 1000000, 1000000], ["Mantenimiento y otros", 398700, 350000]],
        act: [["Caja y bancos", "DINERO", 4900000], ["Clientes con cuenta corriente", "CLI", 300000], ["Tarjetas, QR y apps a cobrar", 1588400, 1500000], ["Mercadería (stock contado)", 2480600, 2400000], ["Muebles, equipos y mejoras", 9850000, 9850000]],
        pas: [["Proveedores a pagar", "PROV", 1250000], ["Tarjetas de crédito a pagar", 1846320.40, 1700000], ["Sueldos a pagar", 4230000, 4230000], ["Aguinaldo a pagar (provisión)", 1980000, 1980000], ["Préstamo (inventado)", 5800000, 5800000]]
      }
    },
    software: {
      cajas: { "1.1.01": "Banco", "1.1.02": "Billetera" }, ctaCli: "1.2.01", ctaProv: "2.1.01", pagoDef: "1.1.01",
      prov: [
        { id: "li", n: "Licencias Ejemplo", datos: "CUIT 30-00000000-3 (inventado) · software y licencias · paga a 15 días", fact: [
          { id: "s4", comp: "FB 0001-00000412", f: "2026-11-20", v: "2026-12-05", m: 98500, q: "Licencias anuales" }] },
        { id: "nu", n: "Nube Ejemplo", datos: "CUIT 30-00000000-4 (inventado) · servicios en la nube · débito a 10 días", fact: [
          { id: "s1", comp: "FB 0003-00001790", f: "2026-11-05", v: "2026-11-15", m: 214000, q: "Servidores de noviembre", pag: { f: "2026-11-15", n: 204, cuenta: "1.1.01" } },
          { id: "s2", comp: "FB 0003-00001877", f: "2026-12-01", v: "2026-12-10", m: 221000, q: "Servidores de diciembre" }] },
        { id: "cc", n: "Coworking Centro Ejemplo", datos: "CUIT 30-00000000-6 (inventado) · escritorio fijo · paga a 5 días", fact: [
          { id: "s3", comp: "FC 0001-00000512", f: "2026-11-01", v: "2026-11-05", m: 180000, q: "Escritorio de noviembre", pag: { f: "2026-11-05", n: 202, cuenta: "1.1.01" } }] }
      ],
      cli: [
        { id: "ag", n: "Agencia Ejemplo", datos: "CUIT 30-00000000-7 (inventado) · proyecto web · vence a 30 días", mail: "pagos@agencia.ejemplo",
          fc: [{ id: "d1", comp: "FC 0002-00000031", f: "2026-11-28", v: "2026-12-28", m: 440000, det: "Proyecto web" }], ab: [] },
        { id: "tm", n: "Tienda Modelo", datos: "CUIT 30-00000000-8 (inventado) · abono mensual · vence a 10 días", mail: "admin@tienda.ejemplo",
          fc: [{ id: "d2", comp: "FC 0002-00000027", f: "2026-10-31", v: "2026-11-10", m: 120000, det: "Abono de octubre" }], ab: [] },
        { id: "ci", n: "Consultora Inventada", datos: "CUIT 30-00000000-9 (inventado) · soporte por hora · vence a 10 días", mail: "cuentas@consultora.ejemplo",
          fc: [{ id: "d3", comp: "FC 0002-00000019", f: "2026-08-31", v: "2026-09-10", m: 95000, det: "Soporte de agosto" }], ab: [] }
      ],
      prox: { pagos: [], cobros: [["2026-12-10", "Abonos de diciembre (estimado)", "11 clientes con abono · se cobran por transferencia", 1320000]] },
      archivos: [
        { nombre: "extracto-banco-norte-diciembre.pdf", fuente: "Banco Norte · extracto", periodo: "Del 01/12 al 06/12", items: [
          { id: "i1", f: "2026-12-02", txt: "SUSCRIPCION DISENO EJEMPLO", de: "Banco Norte · extracto de diciembre", monto: -18900, prop: "5.2.03", contra: "1.1.01", por: "Se parece a 4 pagos anteriores a Software y licencias", conf: 2 },
          { id: "i2", f: "2026-12-04", txt: "COMISION MANTENIMIENTO CUENTA", de: "Banco Norte · extracto de diciembre", monto: -3200, prop: "5.2.05", contra: "1.1.01", por: "Dice “COMISION”: va a Otros gastos", conf: 1 }] }
      ],
      inf: {
        presVentas: [1320000, 500000, 150000], costo: null,
        presGastos: { "Otros gastos": 250000, "Servicios en la nube": 200000, "Coworking": 180000, "Software y licencias": 100000, "Monotributo": 47320 },
        entro: [["Cobranza de abonos", 1320000, 1320000], ["Proyectos y soporte por hora", 160000, 300000]],
        salio: [["Coworking", 180000, 180000], ["Servicios en la nube", 214000, 200000], ["Monotributo", 47320, 47320], ["Otros gastos", 275180, 250000], ["Retiros de la titular", 400000, 400000]],
        act: [["Caja y bancos", "DINERO", 2300000], ["Clientes · lo que te deben", "CLI", 500000]],
        pas: [["Proveedores a pagar", "PROV", 100000]]
      }
    }
  };

  /* ================= Gestión: cálculos ================= */
  function ges(neg) { return GES[neg.id]; }
  function codigoDe(neg, nombre) { var c = neg.cuentas.filter(function (x) { return x[1] === nombre; })[0]; return c ? c[0] : null; }
  function revertido(neg, n) { return !!(S.revertidos[neg.id] || {})[n]; }
  // Saldos de hoy: los del libro al 30/11 más lo que se movió después (pagos, cobros, bandeja de diciembre).
  function plataHoy(neg) {
    var extra = (S.extras[neg.id] || []).filter(function (a) { return a.f > FIN_NOV; });
    return neg.m.dinero.map(function (d) {
      var cod = codigoDe(neg, d[0]), s = d[1];
      extra.forEach(function (a) { a.l.forEach(function (x) { if (x[0] === cod) s += x[1] - x[2]; }); });
      return [d[0], Math.round(s * 100) / 100, cod];
    });
  }
  function saldoCaja(neg, cod) { var d = plataHoy(neg).filter(function (x) { return x[2] === cod; })[0]; return d ? d[1] : 0; }
  function cajas(neg) { var g = ges(neg); return Object.keys(g.cajas).map(function (c) { return { c: c, n: nombreCuenta(neg, c), tipo: g.cajas[c], s: saldoCaja(neg, c) }; }); }
  function pagoHecho(neg, fid) {
    var p = ((S.pagos || {})[neg.id] || {})[fid];
    return p && !revertido(neg, p.n) ? p : null;
  }
  function facturas(neg) {
    var out = [];
    ges(neg).prov.forEach(function (p, pi) {
      p.fact.forEach(function (f) {
        var pg = f.pag || pagoHecho(neg, f.id);
        out.push({ id: f.id, prov: p, pi: pi, comp: f.comp, f: f.f, v: f.v, m: f.m, q: f.q, pag: pg, estado: pg ? "pagada" : f.v < HOY ? "vencida" : "apagar" });
      });
    });
    return out.sort(function (a, b) { var pa = a.estado === "pagada", pb = b.estado === "pagada"; if (pa !== pb) return pa ? 1 : -1; return a.v < b.v ? -1 : a.v > b.v ? 1 : 0; });
  }
  function factura(neg, fid) { return facturas(neg).filter(function (x) { return x.id === fid; })[0]; }
  function pendientesProv(neg) { return facturas(neg).filter(function (x) { return x.estado !== "pagada"; }); }
  // Proveedores a pagar al 30/11, como en el balance: facturas de noviembre que no estaban pagadas al 30/11.
  function provAl30(neg) {
    var t = 0;
    ges(neg).prov.forEach(function (p) { p.fact.forEach(function (f) { if (f.f <= FIN_NOV && !(f.pag && f.pag.f <= FIN_NOV)) t += f.m; }); });
    return t;
  }
  function cobrosHechos(neg) { return ((S.cobros || {})[neg.id] || []).filter(function (c) { return !revertido(neg, c.n); }); }
  function cuentaCli(neg, ci, soloHasta30) {
    var c = ges(neg).cli[ci];
    var ab = c.ab.slice();
    if (!soloHasta30) cobrosHechos(neg).filter(function (x) { return x.cli === c.id; }).forEach(function (x) {
      ab.push({ f: x.f, tipo: "Cobro", comp: "Recibo " + x.rec, det: "Cobro en " + nombreCuenta(neg, x.cuenta), m: x.m, imp: x.imp, n: x.n });
    });
    var fc = c.fc.map(function (f) {
      var ap = ab.reduce(function (s, a) { return s + ((a.imp || {})[f.id] || 0); }, 0);
      return { id: f.id, comp: f.comp, f: f.f, v: f.v, m: f.m, det: f.det, pend: Math.round((f.m - ap) * 100) / 100 };
    });
    var movs = fc.map(function (f) { return { f: f.f, comp: f.comp, det: f.det + " · vence el " + fcorta(f.v), debe: f.m, haber: 0 }; })
      .concat(ab.map(function (a) { return { f: a.f, comp: a.comp, det: a.det, debe: 0, haber: a.m, n: a.n }; }))
      .sort(function (a, b) { return a.f < b.f ? -1 : a.f > b.f ? 1 : (a.debe ? -1 : 1); });
    var s = 0; movs.forEach(function (x) { s += x.debe - x.haber; x.saldo = Math.round(s * 100) / 100; });
    var tr = [0, 0, 0, 0, 0];
    fc.forEach(function (f) { if (f.pend > 0) tr[tramo(f.v)] += f.pend; });
    var sumPend = fc.reduce(function (t, f) { return t + Math.max(0, f.pend); }, 0);
    var peor = -1; tr.forEach(function (v, i) { if (v > 0) peor = i; });
    return { c: c, ci: ci, fc: fc, movs: movs, saldo: Math.round(s * 100) / 100, tr: tr, peor: peor, aCuenta: Math.max(0, Math.round((sumPend - s) * 100) / 100) };
  }
  function cuentasCli(neg, hasta30) { return ges(neg).cli.map(function (_, i) { return cuentaCli(neg, i, hasta30); }); }
  function cliAl30(neg) { return cuentasCli(neg, true).reduce(function (s, c) { return s + c.saldo; }, 0); }
  function textoCompras(neg) {
    var p = pendientesProv(neg), venc = p.filter(function (x) { return x.estado === "vencida"; }).length, sem = p.filter(function (x) { return x.estado === "apagar" && x.v <= EN7; }).length;
    if (!venc && !sem) return "Nada para pagar esta semana";
    return (venc ? venc + (venc === 1 ? " vencida" : " vencidas") : "") + (venc && sem ? " y " : "") + (sem ? sem + (sem === 1 ? " vence esta semana" : " vencen esta semana") : "");
  }
  function textoVentas(neg) {
    var cs = cuentasCli(neg), venc = cs.reduce(function (s, c) { return s + c.tr[1] + c.tr[2] + c.tr[3] + c.tr[4]; }, 0);
    return "Te deben " + fmt(cs.reduce(function (s, c) { return s + c.saldo; }, 0)) + (venc ? "; " + fmt(venc) + " vencido" : "");
  }

  /* ================= Pantalla: Ventas y cuentas corrientes de clientes ================= */
  function chipTramo(i) {
    if (i < 0) return '<span class="estado cierra">' + ic("check") + "Sin saldo</span>";
    if (i === 0) return '<span class="estado esperando">' + ic("reloj") + "Al día</span>";
    return '<span class="estado fuego">' + ic("reloj") + TRAMOS[i] + "</span>";
  }
  function antiguedad(tr, total) {
    var max = Math.max.apply(null, tr) || 1;
    return '<ul class="antig">' + TRAMOS.map(function (t, i) {
      return '<li><span>' + t + ' <span class="muted">' + (total ? Math.round(tr[i] / total * 100) : 0) + ' %</span></span><span class="num">' + fmt(tr[i]) + '</span>' +
        '<span class="barra-prog" aria-hidden="true"><span class="' + (i > 0 && tr[i] > 0 ? "fuego" : "") + '" style="width:' + (tr[i] / max * 100) + '%"></span></span></li>';
    }).join("") + "</ul>";
  }
  function kpiCard(label, valor, que, neg) {
    return '<div class="card"><span class="label">' + label + '</span><div class="kpi' + (neg ? " neg" : "") + '">' + valor + '</div><div class="chico muted">' + que + "</div></div>";
  }
  function vistaVentas(neg) {
    if (R.param) return fichaCliente(neg, R.param - 1);
    var cs = cuentasCli(neg), tot = cs.reduce(function (s, c) { return s + c.saldo; }, 0);
    var tr = [0, 1, 2, 3, 4].map(function (i) { return cs.reduce(function (s, c) { return s + c.tr[i]; }, 0); });
    var venc = tr[1] + tr[2] + tr[3] + tr[4];
    var orden = cs.slice().sort(function (a, b) { return b.saldo - a.saldo; });
    var filas = orden.map(function (c) {
      return '<a class="cli-fila" href="#/' + neg.id + "/ventas/" + (c.ci + 1) + '"><span class="cn"><span class="nombre">' + c.c.n + '</span><span class="chico muted">' + c.c.datos.split(" · ").slice(1).join(" · ") + '</span></span>' +
        '<span class="ct">' + chipTramo(c.saldo > 0 ? c.peor : -1) + '</span><span class="num cs">' + fmt(c.saldo) + '</span><span class="flecha muted">' + ic("der") + "</span></a>";
    }).join("");
    return '<div class="encabezado"><div><span class="label">/ Gestión · ' + neg.nombre + ' :</span><h1>Ventas.</h1><p class="bajada">A quién le vendiste y qué te deben. Cada factura y cada cobro deja su asiento en el libro solo.</p></div></div>' +
      '<div class="grilla g3">' + kpiCard("Ventas de " + neg.mes, corto(neg.m.ventas.act), "La misma cifra de Inicio.") + kpiCard("Te deben hoy", corto(tot), cs.length + " clientes con cuenta corriente.") + kpiCard("Vencido", corto(venc), venc ? "Más de la mitad, con más de 30 días." : "Nada vencido.") + "</div>" +
      '<div class="grilla g-7-5 seccion"><section class="card" style="padding:0"><div class="card-cab" style="padding:24px 24px 0"><h3>Cuentas corrientes de clientes.</h3><span class="label">Saldo al ' + fcorta(HOY) + '</span></div><div class="cli-lista">' + filas + "</div></section>" +
      '<section class="card"><div class="card-cab"><h3>Antigüedad de la deuda.</h3><span class="num muted">' + fmt(tot) + "</span></div>" + antiguedad(tr, tot) +
      '<p class="chico muted" style="margin-top:12px">Por días de vencida cada factura. Lo vencido va en fuego. Las tarjetas, el QR y las apps se controlan con sus liquidaciones.</p></section></div>';
  }
  function fichaCliente(neg, ci) {
    var cc = ges(neg).cli[ci] ? cuentaCli(neg, ci) : null;
    if (!cc) return '<div class="card vacio"><h3>Ese cliente no existe.</h3><a class="btn btn-sec btn-mini" href="#/' + neg.id + '/ventas">Volver a Ventas</a></div>';
    var c = cc.c, enviado = (S.resumenes || {})[neg.id + ":" + c.id];
    var movs = '<div class="cc-fila th" aria-hidden="true"><span>Fecha</span><span>Comprobante</span><span>Detalle</span><span class="r">Debe</span><span class="r">Haber</span><span class="r">Saldo</span></div>' +
      cc.movs.map(function (m) {
        return '<div class="cc-fila' + (m.n ? " nuevo-mov" : "") + '"><span class="mf">' + fcorta(m.f) + '</span><span class="mc">' + (m.n ? '<a class="link" href="#/' + neg.id + "/movimientos/" + m.n + '">' + m.comp + "</a>" : m.comp) + '</span><span class="md">' + esc(m.det) + '</span><span class="num mdb">' + (m.debe ? fmt(m.debe) : "") + '</span><span class="num mhb">' + (m.haber ? "− " + fmt(m.haber) : "") + '</span><span class="num ms">' + fmt(m.saldo) + "</span></div>";
      }).join("") + '<div class="cc-fila tot"><span class="md">Saldo al ' + fcorta(HOY) + '</span><span class="num ms">' + fmt(cc.saldo) + "</span></div>";
    var asientos = cobrosHechos(neg).filter(function (x) { return x.cli === c.id; });
    var generados = asientos.length ? '<section class="card seccion"><div class="card-cab"><h3>Asientos generados.</h3><span class="label">Desde Ventas</span></div><div class="cuentas-lista">' + asientos.map(function (x) {
      return '<div class="fila"><a class="link" href="#/' + neg.id + "/movimientos/" + x.n + '">' + nro(x.n) + " · Cobro de " + c.n + '</a><span class="num">' + fmt(x.m) + "</span></div>";
    }).join("") + '</div><p class="chico muted" style="margin-top:8px">Un solo asiento por cobro, aunque cancele varias facturas: la imputación queda en la cuenta corriente, no en el libro.</p></section>' : "";
    var cobro = ui.cobro && ui.cobro.cli === c.id ? panelCobro(neg, cc) : "";
    return '<div class="encabezado"><div><a class="link chico" href="#/' + neg.id + '/ventas">' + ic("atras") + "Ventas</a><span class=\"label\" style=\"margin-top:12px\">/ Ficha de la cuenta corriente :</span><h1>" + c.n + '.</h1><p class="bajada">' + c.datos + "</p></div>" +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-sec" type="button" data-act="enviar-resumen" data-id="' + c.id + '">' + ic(enviado ? "check" : "afuera") + (enviado ? "Resumen enviado hoy" : "Enviar resumen") + "</button>" +
      '<button class="btn btn-ink" type="button" data-act="abrir-cobro" data-id="' + ci + '"' + (cc.saldo > 0 ? "" : " disabled") + ">" + ic("mas") + "Registrar un cobro</button></div></div>" +
      '<div class="grilla g-7-5"><section class="card"><span class="label">Saldo al ' + fcorta(HOY) + '</span><div class="kpi" style="margin:8px 0 16px">' + fmt(cc.saldo) + "</div>" + antiguedad(cc.tr, Math.max(cc.saldo, 0) + cc.aCuenta) +
      (cc.aCuenta ? '<p class="chico muted" style="margin-top:8px">Hay ' + fmt(cc.aCuenta) + " a cuenta, sin imputar.</p>" : "") + "</section>" +
      '<section class="card"><div class="card-cab"><h3>Facturas pendientes.</h3></div><div class="cuentas-lista">' + (cc.fc.filter(function (f) { return f.pend > 0; }).map(function (f) {
        return '<div class="fila"><span>' + f.comp + ' <span class="chico ' + (f.v < HOY ? "fuego-t" : "muted") + '">· ' + venceTxt(f.v) + '</span></span><span class="num">' + fmt(f.pend) + "</span></div>";
      }).join("") || '<div class="fila"><span class="muted">No debe nada.</span><span></span></div>') + "</div></section></div>" +
      '<div id="cobro">' + cobro + "</div>" +
      '<section class="seccion"><div class="seccion-cab"><h2>Movimientos.</h2><span class="label">Con saldo corrido</span></div><div class="mov-tabla cc-tabla">' + movs + "</div></section>" + generados;
  }
  function repartoCobro(cc, monto, sel) {
    var resto = monto, imp = {};
    cc.fc.filter(function (f) { return f.pend > 0 && sel[f.id]; }).sort(function (a, b) { return a.v < b.v ? -1 : 1; }).forEach(function (f) {
      var x = Math.min(resto, f.pend); if (x > 0) { imp[f.id] = Math.round(x * 100) / 100; resto -= x; }
    });
    return { imp: imp, aCuenta: Math.max(0, Math.round(resto * 100) / 100) };
  }
  function panelCobro(neg, cc) {
    var k = ui.cobro, g = ges(neg);
    var opciones = cajas(neg).map(function (x) { return '<option value="' + x.c + '"' + (x.c === k.cuenta ? " selected" : "") + ">" + x.n + "</option>"; }).join("");
    var lista = cc.fc.filter(function (f) { return f.pend > 0; }).sort(function (a, b) { return a.v < b.v ? -1 : 1; }).map(function (f) {
      return '<label class="imp-fila"><input type="checkbox" data-imp="' + f.id + '"' + (k.sel[f.id] ? " checked" : "") + '><span><span>' + f.comp + '</span><span class="chico ' + (f.v < HOY ? "fuego-t" : "muted") + '">' + f.det + " · " + venceTxt(f.v) + '</span></span><span class="num">' + fmt(f.pend) + '</span><span class="num aplica" id="ap-' + f.id + '"></span></label>';
    }).join("");
    return '<section class="card seccion imputar" aria-labelledby="t-cobro"><div class="card-cab"><h3 id="t-cobro">Registrar un cobro e imputarlo.</h3><span class="label">Hoy, ' + fcorta(HOY) + "</span></div>" +
      '<p class="small muted" style="margin-bottom:16px">finperz lo aplica a lo más viejo primero; marcás qué cancela. Lo que sobre queda a cuenta del cliente.</p>' +
      '<div class="form-gasto"><div class="campo"><label for="cb-monto">Monto cobrado</label><input class="monto" type="text" inputmode="decimal" id="cb-monto" value="' + esc(k.monto) + '"></div>' +
      '<div class="campo"><label for="cb-cuenta">Dónde entró</label><select id="cb-cuenta">' + opciones + "</select></div></div>" +
      '<div class="imp-lista"><div class="imp-fila th" aria-hidden="true"><span></span><span>Comprobante</span><span class="r">Pendiente</span><span class="r">Aplica</span></div>' + lista + "</div>" +
      '<div id="cb-prev"></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end"><button class="btn btn-tx" type="button" data-act="cancelar-cobro">Cancelar</button><button class="btn btn-ink" type="button" data-act="confirmar-cobro" id="cb-ok">' + ic("check") + "Registrar cobro</button></div></section>";
  }
  function actualizarCobro() {
    var neg = R.neg, k = ui.cobro; if (!k || !neg) return;
    var ci = ges(neg).cli.map(function (c) { return c.id; }).indexOf(k.cli), cc = cuentaCli(neg, ci);
    var monto = parsear(k.monto), r = repartoCobro(cc, monto, k.sel), g = ges(neg);
    cc.fc.forEach(function (f) { var el = $("#ap-" + f.id); if (el) el.textContent = r.imp[f.id] ? fmt(r.imp[f.id]) : "—"; });
    var ok = monto > 0 && monto <= cc.saldo + .005;
    var prev = '<div class="asiento-tabla" style="margin:16px 0"><div class="th">Asiento que se genera</div><div class="th r">Debe</div><div class="th r">Haber</div>' +
      "<div>" + nombreCuenta(neg, k.cuenta) + '<span class="codigo">' + k.cuenta + '</span></div><div class="r">' + fmt(monto) + '</div><div class="r"></div>' +
      "<div>" + nombreCuenta(neg, g.ctaCli) + " · " + cc.c.n + '<span class="codigo">' + g.ctaCli + '</span></div><div class="r"></div><div class="r">' + fmt(monto) + "</div></div>" +
      '<p class="chico ' + (ok ? "muted" : "neg") + '">' + (!(monto > 0) ? "Poné un monto mayor a cero." : !ok ? "El cobro no puede ser mayor que el saldo (" + fmt(cc.saldo) + ")." : r.aCuenta ? "Quedan " + fmt(r.aCuenta) + " a cuenta, sin imputar." : "Cancela justo lo marcado.") + "</p>";
    $("#cb-prev").innerHTML = prev;
    $("#cb-ok").disabled = !ok;
  }
  function registrarCobro(neg) {
    var k = ui.cobro, g = ges(neg), ci = g.cli.map(function (c) { return c.id; }).indexOf(k.cli), cc = cuentaCli(neg, ci);
    var monto = parsear(k.monto); if (!(monto > 0) || monto > cc.saldo + .005) return;
    var r = repartoCobro(cc, monto, k.sel), n = proximoNro(neg);
    S.cobros = S.cobros || {}; S.cobros[neg.id] = S.cobros[neg.id] || [];
    var rec = "0001-" + String(413 + S.cobros[neg.id].length).padStart(8, "0");
    var aplicadas = cc.fc.filter(function (f) { return r.imp[f.id]; }).map(function (f) { return f.comp; });
    S.extras[neg.id].push({ n: n, f: HOY, c: "Cobro de " + cc.c.n, o: "Gestión", ref: "Cobro cargado en Ventas · recibo " + rec + (aplicadas.length ? " · imputado a " + aplicadas.join(" y ") : " · a cuenta"), l: [[k.cuenta, monto, 0], [g.ctaCli, 0, monto]] });
    S.cobros[neg.id].push({ cli: cc.c.id, f: HOY, m: monto, cuenta: k.cuenta, imp: r.imp, n: n, rec: rec });
    guardar(); ui.cobro = null; ultimoNuevo = n;
    pintarTodo(true);
    toast("Cobro registrado. Asiento " + nro(n) + "; " + nombreCuenta(neg, k.cuenta) + " sube a " + fmt(saldoCaja(neg, k.cuenta)) + ".", { txt: "Ver asiento", href: "#/" + neg.id + "/movimientos/" + n });
  }

  /* ================= Pantalla: Compras y cuentas corrientes de proveedores ================= */
  var EST_FAC = { apagar: ["esperando", "reloj", "A pagar"], vencida: ["fuego", "nocierra", "Vencida"], pagada: ["cierra", "check", "Pagada"] };
  function chipFac(e) { var d = EST_FAC[e]; return '<span class="estado ' + d[0] + '">' + ic(d[1]) + d[2] + "</span>"; }
  function filaFactura(neg, x, conProv) {
    var nota = x.estado === "pagada" ? "Pagada el " + fcorta(x.pag.f) + " · " + nombreCuenta(neg, x.pag.cuenta) : venceTxt(x.v);
    return '<div class="fac-fila' + (x.estado === "vencida" ? " vencida" : "") + '"><span class="fp">' + (conProv ? '<a class="link" href="#/' + neg.id + "/compras/" + (x.pi + 1) + '">' + x.prov.n + "</a>" : "<span>" + x.comp + "</span>") + '<span class="chico muted">' + x.q + "</span></span>" +
      '<span class="fc">' + (conProv ? x.comp : "") + '</span><span class="ff">' + fcorta(x.f) + '</span><span class="fv"><span class="pre">Vence </span>' + fcorta(x.v) + '</span><span class="num fm">' + fmt(x.m) + "</span>" +
      '<span class="fe">' + chipFac(x.estado) + '<span class="chico ' + (x.estado === "vencida" ? "fuego-t" : "muted") + '">' + nota + "</span></span>" +
      '<span class="fa">' + (x.estado === "pagada" ? (x.pag.n ? '<a class="btn btn-tx btn-mini" href="#/' + neg.id + "/movimientos/" + x.pag.n + '">' + nro(x.pag.n) + "</a>" : "") : '<button class="btn btn-ink btn-mini" type="button" data-act="pagar" data-id="' + x.id + '">Pagar</button>') + "</span></div>";
  }
  function cabFacturas(conProv) { return '<div class="fac-fila th" aria-hidden="true"><span>' + (conProv ? "Proveedor" : "Comprobante") + "</span><span>" + (conProv ? "Comprobante" : "") + '</span><span>Fecha</span><span>Vence</span><span class="r">Importe</span><span>Estado</span><span></span></div>'; }
  function vistaCompras(neg) {
    if (R.param) return fichaProveedor(neg, R.param - 1);
    var todas = facturas(neg), filtro = ui.compFiltro || "todas";
    var pend = todas.filter(function (x) { return x.estado !== "pagada"; }), venc = pend.filter(function (x) { return x.estado === "vencida"; }), sem = pend.filter(function (x) { return x.estado === "apagar" && x.v <= EN7; });
    function tot(l) { return l.reduce(function (s, x) { return s + x.m; }, 0); }
    var vis = todas.filter(function (x) { return filtro === "todas" || x.estado === filtro; });
    var tabs = [["todas", "Todas", todas.length], ["apagar", "A pagar", todas.length - venc.length - todas.filter(function (x) { return x.estado === "pagada"; }).length], ["vencida", "Vencidas", venc.length], ["pagada", "Pagadas", todas.filter(function (x) { return x.estado === "pagada"; }).length]];
    var provs = ges(neg).prov.map(function (p, pi) {
      var s = pend.filter(function (x) { return x.pi === pi; });
      return { p: p, pi: pi, s: tot(s), n: s.length, v: s.some(function (x) { return x.estado === "vencida"; }) };
    });
    var listaProv = provs.map(function (x) {
      return '<a class="cli-fila" href="#/' + neg.id + "/compras/" + (x.pi + 1) + '"><span class="cn"><span class="nombre">' + x.p.n + '</span><span class="chico muted">' + x.p.datos.split(" · ").slice(1).join(" · ") + '</span></span><span class="ct">' +
        (x.n ? (x.v ? chipFac("vencida") : chipFac("apagar")) : chipFac("pagada").replace("Pagada", "Sin saldo")) + '</span><span class="num cs">' + fmt(x.s) + '</span><span class="flecha muted">' + ic("der") + "</span></a>";
    }).join("");
    return '<div class="encabezado"><div><span class="label">/ Gestión · ' + neg.nombre + ' :</span><h1>Compras.</h1><p class="bajada">A quién le compraste, qué le debés y cuándo vence. Pagar una factura genera el asiento y baja el saldo de la cuenta que elijas.</p></div></div>' +
      '<div class="grilla g3">' + kpiCard("A pagar", corto(tot(pend)), pend.length + (pend.length === 1 ? " factura pendiente." : " facturas pendientes.")) + kpiCard("Vencido", corto(tot(venc)), venc.length ? venc.map(function (x) { return x.prov.n; }).join(" y ") + "." : "Nada vencido.", false) + kpiCard("Vence en 7 días", corto(tot(sem)), sem.length ? "Hasta el " + fcorta(EN7) + "." : "Nada esta semana.") + "</div>" +
      '<section class="seccion"><div class="seccion-cab"><h2>Facturas de compra.</h2><div class="filtro-tabs" role="group" aria-label="Filtrar facturas">' + tabs.map(function (t) { return '<button type="button" data-act="comp-filtro" data-tab="' + t[0] + '" aria-pressed="' + (filtro === t[0]) + '">' + t[1] + " · " + t[2] + "</button>"; }).join("") + "</div></div>" +
      '<div class="mov-tabla fac-tabla">' + (vis.length ? cabFacturas(true) + vis.map(function (x) { return filaFactura(neg, x, true); }).join("") + '<div class="mov-pie"><span>' + vis.length + (vis.length === 1 ? " factura" : " facturas") + '</span><span>Total <span class="num" style="font-size:13px">' + fmt(tot(vis)) + "</span></span></div>" : '<div class="vacio"><h3>No hay facturas con ese estado.</h3></div>') + "</div></section>" +
      '<section class="seccion"><div class="seccion-cab"><h2>Cuentas corrientes de proveedores.</h2><span class="label">Saldo al ' + fcorta(HOY) + '</span></div><div class="mov-tabla cli-lista">' + listaProv + "</div></section>";
  }
  function fichaProveedor(neg, pi) {
    var p = ges(neg).prov[pi];
    if (!p) return '<div class="card vacio"><h3>Ese proveedor no existe.</h3><a class="btn btn-sec btn-mini" href="#/' + neg.id + '/compras">Volver a Compras</a></div>';
    var fs = facturas(neg).filter(function (x) { return x.pi === pi; });
    var movs = [];
    fs.forEach(function (x) {
      movs.push({ f: x.f, comp: x.comp, det: x.q + " · vence el " + fcorta(x.v), debe: x.m, haber: 0 });
      if (x.pag) movs.push({ f: x.pag.f, comp: "Pago", det: "Desde " + nombreCuenta(neg, x.pag.cuenta) + " · cancela la " + x.comp, debe: 0, haber: x.m, n: x.pag.n });
    });
    movs.sort(function (a, b) { return a.f < b.f ? -1 : a.f > b.f ? 1 : (a.debe ? -1 : 1); });
    var s = 0; movs.forEach(function (m) { s += m.debe - m.haber; m.saldo = s; });
    var filas = '<div class="cc-fila th" aria-hidden="true"><span>Fecha</span><span>Comprobante</span><span>Detalle</span><span class="r">Factura</span><span class="r">Pago</span><span class="r">Saldo</span></div>' + movs.map(function (m) {
      return '<div class="cc-fila"><span class="mf">' + fcorta(m.f) + '</span><span class="mc">' + (m.n ? '<a class="link" href="#/' + neg.id + "/movimientos/" + m.n + '">' + m.comp + " · " + nro(m.n) + "</a>" : m.comp) + '</span><span class="md">' + esc(m.det) + '</span><span class="num mdb">' + (m.debe ? fmt(m.debe) : "") + '</span><span class="num mhb">' + (m.haber ? "− " + fmt(m.haber) : "") + '</span><span class="num ms">' + fmt(m.saldo) + "</span></div>";
    }).join("") + '<div class="cc-fila tot"><span class="md">Le debés al ' + fcorta(HOY) + '</span><span class="num ms">' + fmt(s) + "</span></div>";
    return '<div class="encabezado"><div><a class="link chico" href="#/' + neg.id + '/compras">' + ic("atras") + "Compras</a><span class=\"label\" style=\"margin-top:12px\">/ Ficha del proveedor :</span><h1>" + p.n + '.</h1><p class="bajada">' + p.datos + "</p></div></div>" +
      '<div class="grilla g3">' + kpiCard("Le debés", fmt(s), fs.filter(function (x) { return x.estado !== "pagada"; }).length + " facturas pendientes.") + "</div>" +
      '<section class="seccion"><div class="seccion-cab"><h2>Facturas.</h2></div><div class="mov-tabla fac-tabla">' + cabFacturas(false) + fs.map(function (x) { return filaFactura(neg, x, false); }).join("") + "</div></section>" +
      '<section class="seccion"><div class="seccion-cab"><h2>Movimientos.</h2><span class="label">Con saldo corrido</span></div><div class="mov-tabla cc-tabla">' + filas + "</div></section>";
  }
  function hojaPago(neg) {
    var x = factura(neg, ui.pago); if (!x || x.estado === "pagada") return "";
    var g = ges(neg), cs = cajas(neg), sel = ui.pagoCta || g.pagoDef, c = cs.filter(function (y) { return y.c === sel; })[0] || cs[0];
    var queda = c.s - x.m;
    return '<div class="velo" data-act="cerrar-capa"></div><section class="hoja" role="dialog" aria-modal="true" aria-labelledby="t-pago"><span class="agarre" aria-hidden="true"></span>' +
      '<div class="hoja-cab"><div><span class="label">' + neg.nombre + " · pagar una factura</span><h2 id=\"t-pago\" style=\"font-size:24px;margin-top:6px\">" + x.prov.n + '.</h2></div><button class="redondo" type="button" data-act="cerrar-capa" aria-label="Cerrar">' + ic("x") + "</button></div>" +
      '<div class="hoja-cuerpo"><dl class="datos-lista"><dt>Factura</dt><dd>' + x.comp + " · " + x.q + "</dd><dt>Fecha</dt><dd>" + fcorta(x.f) + "</dd><dt>Vencimiento</dt><dd" + (x.estado === "vencida" ? ' class="fuego-t"' : "") + ">" + fcorta(x.v) + " · " + venceTxt(x.v) + '</dd><dt>Importe</dt><dd class="num" style="text-align:left">' + fmt(x.m) + "</dd></dl>" +
      '<div class="campo"><label for="pg-cuenta">Lo pagás desde</label><select id="pg-cuenta">' + cs.map(function (y) { return '<option value="' + y.c + '"' + (y.c === c.c ? " selected" : "") + ">" + y.n + " · " + fmt(y.s) + "</option>"; }).join("") + "</select></div>" +
      '<p class="small">' + c.n + " pasa de " + fmt(c.s) + " a <strong style=\"font-weight:500\" class=\"" + (queda < 0 ? "neg" : "") + '">' + (queda < 0 ? "− " : "") + fmt(queda) + "</strong>.</p>" +
      (queda < 0 ? '<div class="aviso error" role="alert">' + ic("nocierra") + "<div>No alcanza: " + c.n + " quedaría en negativo. Elegí otra cuenta.</div></div>" : "") +
      '<div><span class="label">El asiento que se genera · hoy, ' + fcorta(HOY) + '</span><div class="asiento-tabla" style="margin-top:8px"><div class="th">Cuenta</div><div class="th r">Debe</div><div class="th r">Haber</div>' +
      "<div>" + nombreCuenta(neg, g.ctaProv) + " · " + x.prov.n + '<span class="codigo">' + g.ctaProv + '</span></div><div class="r">' + fmt(x.m) + '</div><div class="r"></div>' +
      "<div>" + c.n + '<span class="codigo">' + c.c + '</span></div><div class="r"></div><div class="r">' + fmt(x.m) + "</div>" +
      '<div class="tot">Total</div><div class="r tot">' + fmt(x.m) + '</div><div class="r tot">' + fmt(x.m) + "</div></div></div></div>" +
      '<div class="hoja-pie"><button class="btn btn-tx" type="button" data-act="cerrar-capa">Cancelar</button><button class="btn btn-ink" type="button" data-act="confirmar-pago"' + (queda < 0 ? " disabled" : "") + ">" + ic("check") + "Pagar " + fmt(x.m) + "</button></div></section>";
  }
  function pagarFactura(neg) {
    var x = factura(neg, ui.pago); if (!x || x.estado === "pagada") return;
    var g = ges(neg), cta = ui.pagoCta || g.pagoDef; if (saldoCaja(neg, cta) < x.m) return;
    var n = proximoNro(neg);
    S.pagos = S.pagos || {}; S.pagos[neg.id] = S.pagos[neg.id] || {};
    var op = "0001-" + String(78 + Object.keys(S.pagos[neg.id]).length).padStart(8, "0");
    S.extras[neg.id].push({ n: n, f: HOY, c: "Pago a " + x.prov.n + " · " + x.comp, o: "Gestión", ref: "Pago cargado en Compras · orden de pago " + op + " · cancela la " + x.comp, l: [[g.ctaProv, x.m, 0], [cta, 0, x.m]] });
    S.pagos[neg.id][x.id] = { n: n, cuenta: cta, f: HOY };
    guardar(); ui.capa = null; ui.pago = null; ultimoNuevo = n;
    pintarTodo(true);
    toast("Pagada. Asiento " + nro(n) + "; " + nombreCuenta(neg, cta) + " queda en " + fmt(saldoCaja(neg, cta)) + ".", { txt: "Ver asiento", href: "#/" + neg.id + "/movimientos/" + n });
  }

  /* ================= Pantalla: Tesorería ================= */
  function proximos(neg) {
    var g = ges(neg), pagos = [], cobros = [];
    pendientesProv(neg).forEach(function (x) { if (x.v <= EN7) pagos.push({ f: x.v, t: x.prov.n, d: x.comp + " · " + venceTxt(x.v), m: x.m, fid: x.id, venc: x.estado === "vencida" }); });
    g.prox.pagos.forEach(function (x) { pagos.push({ f: x[0], t: x[1], d: x[2], m: x[3] }); });
    var atrasado = 0;
    cuentasCli(neg).forEach(function (cc) { cc.fc.forEach(function (f) { if (f.pend > 0 && f.v < HOY) atrasado += f.pend; else if (f.pend > 0 && f.v <= EN7) cobros.push({ f: f.v, t: cc.c.n, d: f.comp + " · " + venceTxt(f.v), m: f.pend, ci: cc.ci }); }); });
    g.prox.cobros.forEach(function (x) { cobros.push({ f: x[0], t: x[1], d: x[2], m: x[3] }); });
    function ord(a, b) { return a.f < b.f ? -1 : a.f > b.f ? 1 : 0; }
    return { pagos: pagos.sort(ord), cobros: cobros.sort(ord), atrasado: atrasado };
  }
  function vistaTesoreria(neg) {
    var cs = cajas(neg), total = cs.reduce(function (s, c) { return s + c.s; }, 0), pr = proximos(neg);
    var tp = pr.pagos.reduce(function (s, x) { return s + x.m; }, 0), tc = pr.cobros.reduce(function (s, x) { return s + x.m; }, 0), fin = total - tp + tc;
    var dic = (S.extras[neg.id] || []).filter(function (a) { return a.f > FIN_NOV; });
    var tarjetas = cs.map(function (c) {
      var n = dic.filter(function (a) { return a.l.some(function (x) { return x[0] === c.c; }); }).length;
      return '<button class="card cuenta-card" type="button" data-act="teso-cuenta" data-c="' + c.c + '"><span class="cab"><span class="ic-caja">' + ic(c.tipo === "Caja" ? "billetera" : c.tipo === "Banco" ? "banco" : "tarjeta") + '</span><span class="label">' + c.tipo + "</span></span>" +
        '<span class="nombre">' + c.n + '</span><span class="kpi" style="font-size:28px">' + fmt(c.s) + '</span><span class="chico muted">' + (n ? n + (n === 1 ? " movimiento" : " movimientos") + " en diciembre · ver" : "Sin movimientos en diciembre · ver el libro") + "</span></button>";
    }).join("");
    function lista(l, tipo) {
      if (!l.length) return '<p class="small muted">Nada en los próximos 7 días.</p>';
      return l.map(function (x) {
        var acc = x.fid ? '<button class="btn btn-sec btn-mini" type="button" data-act="pagar" data-id="' + x.fid + '">Pagar</button>' : x.ci !== undefined ? '<a class="btn btn-tx btn-mini" href="#/' + neg.id + "/ventas/" + (x.ci + 1) + '">Ver cuenta</a>' : "";
        return '<div class="prox-fila"><span class="pf' + (x.venc ? " fuego-t" : "") + '">' + (x.f < HOY ? "Vencido" : fcorta(x.f)) + '</span><span><span>' + x.t + '</span><span class="chico muted" style="display:block">' + x.d + '</span></span><span class="num' + (tipo === "p" ? " neg" : "") + '">' + (tipo === "p" ? "− " : "+ ") + fmt(x.m) + "</span><span>" + acc + "</span></div>";
      }).join("");
    }
    return '<div class="encabezado"><div><span class="label">/ Gestión · ' + neg.nombre + ' :</span><h1>Tesorería.</h1><p class="bajada">Dónde está la plata hoy y qué hay que pagar o cobrar en los próximos 7 días. Los saldos son los del libro, con todo lo cargado hasta hoy. Lo vencido a pagar se cuenta; lo vencido a cobrar, no.</p></div></div>' +
      '<div class="card-negra teso-total"><div><span class="label">Caja y bancos hoy · ' + flarga(HOY) + '</span><div class="kpi" data-cuenta="' + total + '">' + corto(total) + '</div><span class="chico muted">' + fmt(total) + " en " + cs.length + ' cuentas</span></div><div class="teso-proy"><span class="label">Al ' + fcorta(EN7) + ', si pasa lo de abajo</span><div class="kpi' + (fin < 0 ? " neg" : "") + '" style="font-size:28px">' + (fin < 0 ? "− " : "") + fmt(fin) + '</div><span class="chico muted">Entra ' + fmt(tc) + " · sale " + fmt(tp) + "</span></div></div>" +
      '<div class="grilla ' + (cs.length > 2 ? "g4" : "g2") + ' seccion">' + tarjetas + "</div>" +
      '<div class="grilla g2 seccion"><section class="card"><div class="card-cab"><h3>Pagos de los próximos 7 días.</h3><span class="num neg">− ' + fmt(tp) + "</span></div>" + lista(pr.pagos, "p") + "</section>" +
      '<section class="card"><div class="card-cab"><h3>Cobros de los próximos 7 días.</h3><span class="num">+ ' + fmt(tc) + "</span></div>" + lista(pr.cobros, "c") +
      (pr.atrasado ? '<p class="chico muted" style="margin-top:12px">Aparte, los clientes deben ' + fmt(pr.atrasado) + ' vencido. No lo contamos para la semana. <a class="link" href="#/' + neg.id + '/ventas">Ver cuentas corrientes</a></p>' : "") + "</section></div>";
  }

  /* ================= Pantalla: Informes ================= */
  var INF_TABS = [["resultados", "Estado de resultados"], ["flujo", "Flujo de fondos"], ["balance", "Balance"]];
  var INF_VER = [["oficial", "Oficial"], ["presupuesto", "Presupuesto"], ["comparado", "Comparado"]];
  // Cada fila: t concepto, c clase (grupo, det, sub, total), r real, p presupuesto, s sentido (+1 más es mejor, −1 más es peor).
  function modeloInforme(neg, tab) {
    var inf = ges(neg).inf, m = neg.m, f = [];
    function sumR(l) { return l.reduce(function (s, x) { return s + x.r; }, 0); }
    function sumP(l) { return l.reduce(function (s, x) { return s + x.p; }, 0); }
    if (tab === "resultados") {
      var v = m.canales.map(function (c, i) { return { t: c[0], c: "det", r: c[1], p: inf.presVentas[i], s: 1 }; });
      var costo = m.gastos.filter(function (g) { return g[0] === inf.costo; })[0];
      var gastos = m.gastos.filter(function (g) { return g[0] !== inf.costo; }).map(function (g) { return { t: g[0], c: "det", r: -g[1], p: -(inf.presGastos[g[0]] || g[1]), s: 1 }; });
      f.push({ t: "Ventas", c: "grupo" }); f = f.concat(v);
      var tv = { t: "Total ventas", c: "sub", r: sumR(v), p: sumP(v), s: 1 }; f.push(tv);
      var base = tv;
      if (costo) {
        var co = { t: "Costo de la mercadería vendida", c: "det", r: -costo[1], p: -inf.presGastos[costo[0]], s: 1 }; f.push(co);
        base = { t: "Margen bruto", c: "sub", r: tv.r + co.r, p: tv.p + co.p, s: 1 }; f.push(base);
      }
      f.push({ t: "Gastos", c: "grupo" }); f = f.concat(gastos);
      f.push({ t: "Total gastos", c: "sub", r: sumR(gastos), p: sumP(gastos), s: 1 });
      f.push({ t: "Resultado del mes", c: "total", r: base.r + sumR(gastos), p: base.p + sumP(gastos), s: 1 });
    } else if (tab === "flujo") {
      var e = inf.entro.map(function (x) { return { t: x[0], c: "det", r: x[1], p: x[2], s: 1 }; }), s = inf.salio.map(function (x) { return { t: x[0], c: "det", r: -x[1], p: -x[2], s: 1 }; });
      var fin = suma(m.dinero), ini = fin - sumR(e) - sumR(s);
      f.push({ t: "Saldo al 01/11", c: "sub", r: ini, p: ini, s: 1 }, { t: "Entró (cobros)", c: "grupo" }); f = f.concat(e);
      f.push({ t: "Total entró", c: "sub", r: sumR(e), p: sumP(e), s: 1 }, { t: "Salió (pagos)", c: "grupo" }); f = f.concat(s);
      f.push({ t: "Total salió", c: "sub", r: sumR(s), p: sumP(s), s: 1 });
      f.push({ t: "Saldo al 30/11 (caja y bancos)", c: "total", r: ini + sumR(e) + sumR(s), p: ini + sumP(e) + sumP(s), s: 1 });
    } else {
      function valor(x) { return x[1] === "DINERO" ? suma(m.dinero) : x[1] === "CLI" ? cliAl30(neg) : x[1] === "PROV" ? provAl30(neg) : x[1]; }
      var a = inf.act.map(function (x) { return { t: x[0], c: "det", r: valor(x), p: x[2], s: 1 }; }), pa = inf.pas.map(function (x) { return { t: x[0], c: "det", r: valor(x), p: x[2], s: -1 }; });
      f.push({ t: "Activo", c: "grupo" }); f = f.concat(a);
      var ta = { t: "Total activo", c: "sub", r: sumR(a), p: sumP(a), s: 1 }; f.push(ta);
      f.push({ t: "Pasivo", c: "grupo" }); f = f.concat(pa);
      var tp = { t: "Total pasivo", c: "sub", r: sumR(pa), p: sumP(pa), s: -1 }; f.push(tp);
      f.push({ t: "Patrimonio neto", c: "grupo" }, { t: "Lo que es de los dueños", c: "det", r: ta.r - tp.r, p: ta.p - tp.p, s: 1 });
      f.push({ t: "Pasivo más patrimonio", c: "total", r: ta.r, p: ta.p, s: 1 });
    }
    return f;
  }
  function firmadoInf(n) { return (n < 0 ? "− " : "") + fmt(n); }
  function desvio(x) { var d = x.r - x.p; return { d: d, pct: x.p ? d / Math.abs(x.p) * 100 : 0, malo: d * x.s < -0.005 }; }
  function tablaInforme(f, ver) {
    var cab = ver === "comparado" ? '<th scope="col" class="m">Real</th><th scope="col" class="m">Presupuesto</th><th scope="col" class="m">Desvío</th><th scope="col" class="m pct">%</th>' : '<th scope="col" class="m">' + (ver === "presupuesto" ? "Presupuesto" : "Noviembre 2026") + "</th>";
    var ncol = ver === "comparado" ? 5 : 2;
    return '<div class="tabla-wrap"><table class="informe' + (ver === "comparado" ? " comp" : "") + '"><thead><tr><th scope="col">Concepto</th>' + cab + "</tr></thead><tbody>" + f.map(function (x) {
      if (x.c === "grupo") return '<tr class="grupo"><td colspan="' + ncol + '">' + x.t + "</td></tr>";
      if (ver !== "comparado") return '<tr class="' + x.c + '"><td>' + x.t + '</td><td class="m">' + firmadoInf(ver === "presupuesto" ? x.p : x.r) + "</td></tr>";
      var d = desvio(x);
      return '<tr class="' + x.c + '"><td>' + x.t + '</td><td class="m">' + firmadoInf(x.r) + '</td><td class="m muted">' + firmadoInf(x.p) + '</td><td class="m' + (d.malo ? " fuego-t" : "") + '">' + (Math.abs(d.d) < .005 ? "—" : (d.d < 0 ? "− " : "+ ") + fmt(d.d)) + '</td><td class="m pct' + (d.malo ? " fuego-t" : "") + '">' + (Math.abs(d.d) < .005 ? "" : (d.pct < 0 ? "− " : "+ ") + pct(Math.abs(d.pct))) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
  }
  function vistaInformes(neg) {
    var tab = S.infTab || "resultados", ver = S.infVer || "oficial", f = modeloInforme(neg, tab), tot = f[f.length - 1];
    var notas = {
      resultados: "Lo que vendiste menos lo que costó vender, en " + neg.mes + ". Sale del libro.",
      flujo: "De dónde entró y adónde se fue la plata de " + neg.mes + ". El saldo final es el de caja y bancos del libro al 30/11.",
      balance: "Qué tiene el negocio, qué debe y cuánto es de los dueños, al 30/11. Proveedores y clientes son los saldos de Compras y Ventas a esa fecha."
    };
    var resumen = "";
    if (ver === "comparado") {
      var d = desvio(tot);
      resumen = '<div class="grilla g3" style="margin-bottom:16px">' + kpiCard(tot.t + " · real", corto(tot.r), "Según el libro oficial.") + kpiCard("Presupuesto", corto(tot.p), "Un libro aparte: no toca el oficial.") +
        '<div class="card"><span class="label">Desvío</span><div class="kpi' + (d.malo ? " fuego-t" : "") + '">' + (d.d < 0 ? "− " : "+ ") + corto(Math.abs(d.d)).replace("− ", "") + '</div><div class="chico ' + (d.malo ? "fuego-t" : "muted") + '">' + (Math.abs(d.d) < .005 ? "Justo lo presupuestado." : d.malo ? "Desfavorable: " + pct(Math.abs(d.pct)) + " por debajo de lo esperado." : "Favorable: " + pct(Math.abs(d.pct)) + " mejor que lo esperado.") + "</div></div></div>";
    }
    return '<div class="encabezado"><div><span class="label">/ Contabilidad · ' + neg.nombre + ' :</span><h1>Informes.</h1><p class="bajada">Tres informes que salen solos del libro. Elegís qué ver: lo oficial, el presupuesto (un libro aparte, que nunca toca el oficial) o los dos comparados, con el desvío.</p></div>' +
      '<button class="btn btn-sec" type="button" data-act="descargar">' + ic("bajar") + "Descargar</button></div>" +
      '<div class="inf-tabs fin-tabs" role="tablist" aria-label="Informe">' + INF_TABS.map(function (t) { return '<button type="button" role="tab" data-act="inf-tab" data-tab="' + t[0] + '" aria-selected="' + (tab === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>" +
      '<div class="seccion-cab" style="margin-top:16px"><p class="small muted" style="max-width:62ch">' + notas[tab] + '</p><div class="filtro-tabs" role="group" aria-label="Ver">' + INF_VER.map(function (v) { return '<button type="button" data-act="inf-ver" data-tab="' + v[0] + '" aria-pressed="' + (ver === v[0]) + '">' + v[1] + "</button>"; }).join("") + "</div></div>" +
      resumen + '<section class="card" style="padding:0">' + tablaInforme(f, ver) + "</section>" +
      (ver === "comparado" ? '<p class="chico muted" style="margin-top:12px">El desvío desfavorable va en fuego: menos ventas o saldo que lo presupuestado, más gastos o más deuda. Presupuesto inventado.</p>' : "");
  }
  function descargarInforme(neg) {
    var tab = S.infTab || "resultados", ver = S.infVer || "oficial", f = modeloInforme(neg, tab);
    function n(v) { return v === undefined ? "" : (Math.round(v * 100) / 100).toFixed(2).replace(".", ","); }
    var cab = ver === "comparado" ? ["Concepto", "Real", "Presupuesto", "Desvío", "Desvío %"] : ["Concepto", ver === "presupuesto" ? "Presupuesto" : "Noviembre 2026"];
    var filas = [cab].concat(f.map(function (x) {
      if (x.c === "grupo") return [x.t];
      if (ver === "comparado") { var d = desvio(x); return [x.t, n(x.r), n(x.p), n(d.d), x.p ? n(d.pct) : ""]; }
      return [x.t, n(ver === "presupuesto" ? x.p : x.r)];
    }));
    var csv = "﻿" + filas.map(function (r) { return r.map(function (c) { c = String(c); return /[;"\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(";"); }).join("\r\n");
    var nombre = [INF_TABS.filter(function (t) { return t[0] === tab; })[0][1], ver, neg.nombre, "2026-11"].join(" ").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-") + ".csv";
    try {
      var url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      var a = document.createElement("a"); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast("Descargado: " + nombre);
    } catch (e) { toast("No se pudo descargar en este navegador."); }
  }

  /* ================= Pantalla: Importar ================= */
  function vistaImportar(neg) {
    var g = ges(neg), est = (S.imp || {})[neg.id], arch = g.archivos;
    var nItems = arch.reduce(function (s, a) { return s + a.items.length; }, 0);
    var zona = '<div class="card zona"><span class="ilus">' + ic("importar") + '</span><div><h3>Subí los archivos del mes.</h3><p class="small muted" style="margin-top:4px">Ventas y gastos de caja de Fudo, extractos de bancos y billeteras, resúmenes de tarjetas. PDF, Excel o CSV.</p></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><label class="btn btn-ink" for="imp-file">' + ic("archivo") + 'Elegir archivos</label><input class="sr" type="file" id="imp-file" multiple accept=".pdf,.xlsx,.xls,.csv">' +
      '<button class="btn btn-sec" type="button" data-act="imp-ejemplo">Usar los de ejemplo</button></div><p class="chico muted">Simulado: en el prototipo, cualquier archivo se lee como los de ejemplo.</p></div>';
    var cuerpo = "";
    if (ui.leyendo) {
      cuerpo = '<div class="card seccion" role="status"><div class="imp-leyendo">' + ic("girando", "gira") + "<span>Leyendo " + (ui.impNombres || arch.map(function (a) { return a.nombre; })).length + " archivos…</span></div></div>";
    } else if (est === "leido" || est === "repetido") {
      var repetido = est === "repetido";
      var cards = arch.map(function (a) {
        var ent = a.items.filter(function (x) { return x.monto > 0; }).reduce(function (s, x) { return s + x.monto; }, 0), sal = a.items.filter(function (x) { return x.monto < 0; }).reduce(function (s, x) { return s - x.monto; }, 0);
        return '<article class="card archivo-card"><div class="card-cab"><div style="display:flex;gap:12px;align-items:center;min-width:0"><span class="ic-caja">' + ic(a.fuente.indexOf("Fudo") === 0 ? "archivo" : "banco") + '</span><div style="min-width:0"><h3 class="corta">' + a.nombre + '</h3><span class="chico muted">' + a.fuente + " · " + a.periodo + "</span></div></div></div>" +
          '<div class="tres"><div><div class="label">Leídos</div><div class="v">' + a.items.length + ' renglones</div></div><div><div class="label">Salidas</div><div class="v">' + fmt(sal) + '</div></div><div><div class="label">Entradas</div><div class="v">' + fmt(ent) + "</div></div></div>" +
          '<div class="cuentas-lista" style="margin-top:12px">' + a.items.map(function (x) { return '<div class="fila"><span><span class="mono chico">' + fcorta(x.f) + "</span> " + esc(x.txt) + ' <span class="chico muted">→ ' + nombreCuenta(neg, x.prop) + '</span></span><span class="num' + (x.monto < 0 ? " neg" : "") + '">' + firmado(x.monto) + "</span></div>"; }).join("") + "</div></article>";
      }).join("");
      cuerpo = '<section class="seccion"><div class="seccion-cab"><h2>Lo que leímos.</h2><span class="label">' + arch.length + " archivos · " + nItems + " renglones</span></div>" +
        (repetido ? '<div class="aviso fuego" style="margin-bottom:16px">' + ic("deshacer") + "<div>Estos renglones ya estaban importados: finperz no los duplica. No hay nada nuevo para la bandeja.</div></div>" : '<div class="aviso" style="margin-bottom:16px">' + ic("regla") + "<div>Cada renglón va a la bandeja con una cuenta propuesta. Vos confirmás; cada confirmación genera su asiento.</div></div>") +
        '<div class="grilla g2">' + cards + "</div>" +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px"><button class="btn btn-ink" type="button" data-act="imp-pasar"' + (repetido ? " disabled" : "") + ">" + ic("bandeja") + "Pasar a la bandeja (" + (repetido ? 0 : nItems) + ")</button>" +
        '<button class="btn btn-tx" type="button" data-act="imp-otro">Cancelar</button></div></section>';
    } else if (est === "pasado") {
      cuerpo = '<div class="card seccion vacio"><span class="ilus">' + ic("check") + '</span><h3>Listo: ' + nItems + ' renglones en la bandeja.</h3><p class="small muted">' + arch.map(function (a) { return a.nombre; }).join(" y ") + ". Esperan que confirmes la cuenta.</p>" +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-ink btn-mini" href="#/' + neg.id + '/bandeja">' + ic("bandeja") + "Ir a la bandeja</a></div></div>";
    }
    return '<div class="encabezado"><div><span class="label">/ Contabilidad · ' + neg.nombre + ' :</span><h1>Importar.</h1><p class="bajada">Subís el archivo, finperz lo lee y lo deja en la bandeja con una cuenta propuesta. Lo repetido no entra dos veces.</p></div></div>' +
      (est === "leido" || est === "repetido" || ui.leyendo ? "" : zona) + cuerpo;
  }
  function leerArchivos(neg, nombres) {
    ui.leyendo = true; ui.impNombres = nombres; pintarTodo(true);
    setTimeout(function () {
      ui.leyendo = false;
      S.imp = S.imp || {};
      S.imp[neg.id] = (S.importados || {})[neg.id] && S.importados[neg.id].length ? "repetido" : "leido";
      guardar(); if (R.neg && R.neg.id === neg.id && R.vista === "importar") pintarTodo(true);
    }, reducido ? 80 : 900);
  }

  /* ================= Pantalla: Mi estudio ================= */
  var EQUIPO = [
    { id: "ae", n: "Ana Ejemplo", rol: "Titular del estudio", p: "Ve todo, asigna clientes y aprueba cierres." },
    { id: "mm", n: "Martín Modelo", rol: "Contador", p: "Lleva sus clientes y aprueba cierres." },
    { id: "si", n: "Sofía Inventada", rol: "Auxiliar", p: "Prepara el mes; no aprueba." }
  ];
  var EST_CLI = { pendiente: ["esperando", "reloj", "Pendiente"], nocierra: ["nocierra", "nocierra", "Algo no cierra"], listo: ["cierra", "cierra", "Listo para aprobar"], cerrado: ["cierra", "candado", "Cerrado"] };
  var CLIENTES_EST = [
    { id: "k1", n: "Café Inventado", d: "Pablo Modelo · 4 de 6 controles cierran", e: "nocierra", q: "ae" },
    { id: "k2", n: "Panadería Modelo", d: "Rosa Inventada · todavía no importó nada", e: "pendiente", q: "si" },
    { id: "k3", n: "Verdulería Ejemplo", d: "Jorge Modelo · todos los controles cierran", e: "listo", q: "mm" },
    { id: "k4", n: "Bar Ejemplo", d: "Luis Inventado · cerrado el 03/12", e: "cerrado", q: "mm" },
    { id: "k5", n: "Heladería Ejemplo", d: "Clara Modelo · falta el extracto de Banco Sur", e: "pendiente", q: "si" },
    { id: "k6", n: "Librería Modelo", d: "Tomás Ejemplo · la caja no cierra el 21/11", e: "nocierra", q: "si" },
    { id: "k7", n: "Kiosco Inventado", d: "Elsa Ejemplo · cerrado el 02/12", e: "cerrado", q: "ae" },
    { id: "k8", n: "Ferretería Ejemplo", d: "Hugo Inventado · todos los controles cierran", e: "listo", q: "ae" }
  ];
  var HON = [
    { id: "h1", n: "Verdulería Ejemplo", d: "Noviembre · abono mensual", m: 150000, e: "facturar" },
    { id: "h2", n: "Bar Ejemplo", d: "Noviembre · abono más un trabajo extra", m: 240000, e: "facturar" },
    { id: "h3", n: "Ferretería Ejemplo", d: "Noviembre · FC 0003-00000232", m: 210000, e: "emitida", v: "2026-12-10" },
    { id: "h4", n: "Panadería Modelo", d: "Noviembre · FC 0003-00000233", m: 160000, e: "emitida", v: "2026-12-10" },
    { id: "h5", n: "Librería Modelo", d: "Octubre · FC 0003-00000219", m: 320000, e: "vencida", v: "2026-11-10" },
    { id: "h6", n: "Café Inventado", d: "Noviembre · FC 0003-00000231", m: 185000, e: "cobrada", c: "2026-12-03" },
    { id: "h7", n: "Heladería Ejemplo", d: "Noviembre · FC 0003-00000230", m: 140000, e: "cobrada", c: "2026-12-02" },
    { id: "h8", n: "Kiosco Inventado", d: "Noviembre · FC 0003-00000229", m: 120000, e: "cobrada", c: "2026-12-01" }
  ];
  var EST_HON = { facturar: ["esperando", "archivo", "Por facturar"], emitida: ["esperando", "reloj", "Emitida"], cobrada: ["cierra", "check", "Cobrada"], vencida: ["fuego", "nocierra", "Vencida"] };
  function honorarios() {
    var h = S.hon || {}, num = 234;
    return HON.map(function (x) {
      var y = { id: x.id, n: x.n, d: x.d, m: x.m, e: x.e, v: x.v, c: x.c };
      if (y.e === "facturar" && h.lote) { y.e = "emitida"; y.d = "Noviembre · FC 0003-" + String(num++).padStart(8, "0") + " · facturada hoy"; y.v = "2026-12-17"; }
      if ((h.cobradas || []).indexOf(y.id) >= 0) { y.e = "cobrada"; y.c = HOY; }
      return y;
    });
  }
  function honLote() { return (S.hon || {}).lote ? HON.filter(function (x) { return x.e === "facturar"; }).reduce(function (s, x) { return s + x.m; }, 0) : 0; }
  function ini(n) { return n.split(" ").map(function (p) { return p[0]; }).join(""); }
  function quien(id) { return EQUIPO.filter(function (x) { return x.id === id; })[0]; }
  function chipDe(mapa, k) { var d = mapa[k]; return '<span class="estado ' + d[0] + '">' + ic(d[1]) + d[2] + "</span>"; }
  function vistaEstudio() {
    var tab = S.estTab || "clientes", fe = ui.estE || "todos", fq = ui.estQ || "todos";
    var tabs = [["clientes", "Clientes"], ["equipo", "Equipo"], ["honorarios", "Honorarios"]];
    var cuerpo;
    if (tab === "clientes") {
      var resumen = Object.keys(EST_CLI).map(function (k) {
        var n = CLIENTES_EST.filter(function (c) { return c.e === k; }).length;
        return '<button class="card est-res" type="button" data-act="est-f" data-k="e" data-v="' + (fe === k ? "todos" : k) + '" aria-pressed="' + (fe === k) + '">' + chipDe(EST_CLI, k) + '<span class="kpi" style="font-size:36px">' + n + "</span></button>";
      }).join("");
      var vis = CLIENTES_EST.filter(function (c) { return (fe === "todos" || c.e === fe) && (fq === "todos" || c.q === fq); });
      var filas = vis.map(function (c) {
        var p = quien(c.q);
        return '<li class="est-fila"><span class="cn"><span class="nombre">' + c.n + '</span><span class="chico muted">' + c.d + '</span></span><span class="quien"><span class="iniciales" aria-hidden="true">' + ini(p.n) + "</span>" + p.n + "</span>" + chipDe(EST_CLI, c.e) +
          '<a class="btn btn-sec btn-mini" href="#/cafe/cierre" title="En el prototipo, abre el cierre de Café Ejemplo">Entrar<span class="sr"> a ' + c.n + "</span></a></li>";
      }).join("");
      var fQ = '<div class="filtro-tabs" role="group" aria-label="Responsable">' + [["todos", "Todos"]].concat(EQUIPO.map(function (p) { return [p.id, p.n.split(" ")[0]]; })).map(function (o) { return '<button type="button" data-act="est-f" data-k="q" data-v="' + o[0] + '" aria-pressed="' + (fq === o[0]) + '">' + o[1] + "</button>"; }).join("") + "</div>";
      var fE = '<label class="sr" for="est-e">Estado</label><select id="est-e" class="est-sel"><option value="todos">Todos los estados</option>' + Object.keys(EST_CLI).map(function (k) { return '<option value="' + k + '"' + (fe === k ? " selected" : "") + ">" + EST_CLI[k][2] + "</option>"; }).join("") + "</select>";
      cuerpo = '<div class="grilla g4">' + resumen + "</div>" +
        '<section class="seccion"><div class="seccion-cab"><h2>Clientes.</h2><div class="est-filtros">' + fE + fQ + "</div></div>" +
        '<section class="card" style="padding:0">' + (vis.length ? '<ul class="est-lista">' + filas + "</ul>" : '<div class="vacio"><span class="ilus">' + ic("filtro") + '</span><h3>Ningún cliente con ese estado y ese responsable.</h3><button class="btn btn-sec btn-mini" type="button" data-act="est-limpiar">Ver todos</button></div>') + "</section>" +
        '<p class="chico muted" style="margin-top:8px">' + vis.length + " de " + CLIENTES_EST.length + " clientes · " + neg0().mesTitulo + ". Clientes inventados.</p></section>";
    } else if (tab === "equipo") {
      cuerpo = '<div class="grilla g3">' + EQUIPO.map(function (p) {
        var suyos = CLIENTES_EST.filter(function (c) { return c.q === p.id; });
        return '<div class="card persona-card"><div class="persona"><span class="iniciales grande" aria-hidden="true">' + ini(p.n) + '</span><span><strong style="font-weight:500">' + p.n + '</strong><span class="label" style="display:block">' + p.rol + "</span></span></div>" +
          '<p class="small muted">' + p.p + '</p><div class="cuentas-lista">' + suyos.map(function (c) { return '<div class="fila"><span>' + c.n + "</span>" + chipDe(EST_CLI, c.e) + "</div>"; }).join("") + "</div></div>";
      }).join("") + "</div>" +
        '<div class="aviso seccion">' + ic("persona") + "<div>El rol define qué puede hacer cada uno. Cuando un cliente comparte su negocio con el estudio, lo ve el equipo según su rol; si el estudio suma o saca a alguien, el cliente no hace nada.</div></div>";
    } else {
      var hs = honorarios(), lote = HON.filter(function (x) { return x.e === "facturar"; });
      var porFacturar = hs.filter(function (x) { return x.e === "facturar"; });
      var res = Object.keys(EST_HON).map(function (k) {
        var l = hs.filter(function (x) { return x.e === k; });
        return '<div class="card"><span class="label">' + EST_HON[k][2] + '</span><div class="kpi' + (k === "vencida" && l.length ? " fuego-t" : "") + '" style="font-size:30px">' + corto(l.reduce(function (s, x) { return s + x.m; }, 0)) + '</div><span class="chico muted">' + l.length + (l.length === 1 ? " cliente" : " clientes") + "</span></div>";
      }).join("");
      var filas2 = hs.map(function (x) {
        var nota = x.e === "cobrada" ? "Cobrada el " + fcorta(x.c) : x.e === "facturar" ? "Sin facturar" : venceTxt(x.v);
        var acc = x.e === "emitida" ? '<button class="btn btn-sec btn-mini" type="button" data-act="hon-cobrada" data-id="' + x.id + '">Marcar cobrada</button>' :
          x.e === "vencida" ? '<button class="btn btn-tx btn-mini" type="button" data-act="hon-reclamar" data-id="' + x.id + '">Reclamar</button><button class="btn btn-sec btn-mini" type="button" data-act="hon-cobrada" data-id="' + x.id + '">Marcar cobrada</button>' : "";
        return '<li class="hon-fila"><span class="cn"><span class="nombre">' + x.n + '</span><span class="chico muted">' + x.d + '</span></span><span class="he">' + chipDe(EST_HON, x.e) + '<span class="chico ' + (x.e === "vencida" ? "fuego-t" : "muted") + '">' + nota + '</span></span><span class="num">' + fmt(x.m) + '</span><span class="ha">' + acc + "</span></li>";
      }).join("");
      var usado = topeUsado(), prop = usado / TOPE.tope;
      cuerpo = '<div class="seccion-cab"><p class="small muted" style="max-width:60ch">Lo que el estudio le cobra a cada cliente: un abono mensual más los trabajos extra, facturado en lote con tu CUIT. Cada factura pasa por emitida, cobrada o vencida. Lo cobrado entra en Mis finanzas.</p>' +
        '<button class="btn btn-ink" type="button" data-act="lote"' + (porFacturar.length ? "" : " disabled") + ">" + ic("archivo") + (porFacturar.length ? "Facturar en lote (" + porFacturar.length + ")" : "Todo facturado") + "</button></div>" +
        '<div class="grilla g4">' + res + "</div>" +
        '<section class="card seccion" style="padding:0"><ul class="est-lista">' + filas2 + "</ul></section>" +
        '<div class="aviso seccion">' + ic("regla") + "<div>Las facturas salen del CUIT " + TOPE.cuit + " (inventado) y suman al semáforo del monotributo de Mi oficina: usás el " + pct(prop * 100, 0) + " del tope" + (honLote() ? ", con " + fmt(honLote()) + " de honorarios facturados hoy" : "") + ". La factura electrónica de ARCA llega después de la v1; acá es simulada.</div></div>";
    }
    return '<div class="encabezado"><div><span class="label">/ ' + flarga(HOY).charAt(0).toUpperCase() + flarga(HOY).slice(1) + ' · Mi estudio :</span><h1>Mi estudio.</h1><p class="bajada">Tus clientes con el estado de su mes, quién del equipo lleva cada uno y lo que les cobrás.</p></div></div>' +
      '<div class="fin-tabs est-tabs" role="tablist" aria-label="Secciones de Mi estudio">' + tabs.map(function (t) { return '<button type="button" role="tab" data-act="est-tab" data-tab="' + t[0] + '" aria-selected="' + (tab === t[0]) + '">' + t[1] + "</button>"; }).join("") + "</div>" +
      '<div style="margin-top:24px">' + cuerpo + "</div>";
  }
  function neg0() { return NEG.cafe; }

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
    else if (ui.capa === "pagar" && R.neg) html = hojaPago(R.neg);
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
      case "ventas": html = vistaVentas(R.neg); titulo = "Ventas · " + R.neg.nombre; break;
      case "compras": html = vistaCompras(R.neg); titulo = "Compras · " + R.neg.nombre; break;
      case "tesoreria": html = vistaTesoreria(R.neg); titulo = "Tesorería · " + R.neg.nombre; break;
      case "importar": html = vistaImportar(R.neg); titulo = "Importar · " + R.neg.nombre; break;
      case "informes": html = vistaInformes(R.neg); titulo = "Informes · " + R.neg.nombre; break;
      case "estudio": html = vistaEstudio(); titulo = "Mi estudio"; break;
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
    dibujarGraficos();
    if (R.vista === "ventas" && ui.cobro) actualizarCobro();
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
        abrirMenu(el, op("#/oficina", "oficina", "Mi oficina", "Tus negocios y tus finanzas", R.vista === "oficina") + op("#/estudio", "estudio", "Mi estudio", "Tus clientes, tu equipo y tus honorarios", R.vista === "estudio")); break;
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
      case "inicio-editar": {
        ui.editInicio = !ui.editInicio; pintarTodo(true);
        if (ui.editInicio && el.getAttribute("data-ir") === "agregar") { var ta = $("#t-agregar"); if (ta && ta.scrollIntoView) ta.scrollIntoView({ block: "start", behavior: reducido ? "auto" : "smooth" }); var ci = $('[data-act="b-agregar"]:not([disabled])'); if (ci) ci.focus({ preventScroll: true }); }
        else { var be = $('[data-act="inicio-editar"]'); if (be) be.focus({ preventScroll: true }); }
        break;
      }
      case "b-mover": {
        var lm = tablero(neg), im = lm.map(function (x) { return x.id; }).indexOf(id), dir = +el.getAttribute("data-dir"), j = im + dir;
        if (im < 0 || j < 0 || j >= lm.length) break;
        var tmp = lm[im]; lm[im] = lm[j]; lm[j] = tmp; fijarTablero(neg, lm); pintarTodo(true);
        var bm = $('[data-act="b-mover"][data-id="' + id + '"][data-dir="' + dir + '"]'); if (bm && bm.disabled) bm = $('[data-act="b-mover"][data-id="' + id + '"][data-dir="' + (-dir) + '"]');
        if (bm) { bm.focus({ preventScroll: true }); if (bm.scrollIntoView) bm.closest(".bloque").scrollIntoView({ block: "nearest", behavior: reducido ? "auto" : "smooth" }); }
        break;
      }
      case "b-ancho": {
        var la = tablero(neg); la.forEach(function (x) { if (x.id === id) x.w = +el.getAttribute("data-w"); }); fijarTablero(neg, la); pintarTodo(true);
        var bw = $('[data-act="b-ancho"][data-id="' + id + '"][data-w="' + el.getAttribute("data-w") + '"]'); if (bw) bw.focus({ preventScroll: true }); break;
      }
      case "b-quitar": {
        var lq = tablero(neg), iq = lq.map(function (x) { return x.id; }).indexOf(id), bq = bloque(id);
        lq.splice(iq, 1); fijarTablero(neg, lq); pintarTodo(true);
        var sig = lq[Math.min(iq, lq.length - 1)], fq = sig ? $('[data-act="b-quitar"][data-id="' + sig.id + '"]') : $('[data-act="b-agregar"]:not([disabled])');
        if (fq) fq.focus({ preventScroll: true });
        toast("Quitaste “" + tituloBloque(bq, neg) + "”. Queda en el catálogo, por si la querés de vuelta."); break;
      }
      case "b-agregar": {
        var lg = tablero(neg), bg = bloque(id); if (!bg || !aplica(bg, neg) || lg.some(function (x) { return x.id === id; })) break;
        lg.push({ id: id, w: bg.w || 1 }); fijarTablero(neg, lg); pintarTodo(true);
        var nb = $('#tablero [data-b="' + id + '"]');
        if (nb) { if (nb.scrollIntoView) nb.scrollIntoView({ block: "nearest", behavior: reducido ? "auto" : "smooth" }); var fb = $('[data-act="b-quitar"]', nb); if (fb) fb.focus({ preventScroll: true }); }
        toast("Agregaste “" + tituloBloque(bg, neg) + "” al final del tablero."); break;
      }
      case "inicio-base": {
        if (S.inicio) delete S.inicio[neg.id]; guardar(); pintarTodo(true); toast("Listo. Volviste a las métricas de siempre."); break;
      }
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
      case "ver-origen": toast("El archivo original queda guardado junto con lo importado.", { txt: "Ir a Importar", href: "#/" + neg.id + "/importar" }); break;
      case "ver-confirmados": ui.bandejaTab = "confirmados"; break;
      case "filtros": ui.filtrosAbiertos = !ui.filtrosAbiertos; pintarTodo(true); break;
      case "limpiar-filtros": F = { desde: "2026-11-01", hasta: HOY, cuenta: "", origen: "", q: "" }; pintarTodo(true); break;
      case "comp-filtro": ui.compFiltro = el.getAttribute("data-tab"); pintarTodo(true); break;
      case "pagar": ui.capa = "pagar"; ui.pago = id; ui.pagoCta = ges(neg).pagoDef; pintarCapa(); break;
      case "confirmar-pago": pagarFactura(neg); break;
      case "abrir-cobro": {
        var cc0 = cuentaCli(neg, +id), sel0 = {};
        cc0.fc.forEach(function (f) { if (f.pend > 0) sel0[f.id] = true; });
        ui.cobro = { cli: cc0.c.id, monto: miles(Math.floor(cc0.saldo)) + "," + (cc0.saldo.toFixed(2).split(".")[1]), cuenta: ges(neg).pagoDef, sel: sel0 };
        pintarTodo(true); var cb = $("#cb-monto"); if (cb) { cb.focus(); cb.select(); var sc = $("#cobro"); if (sc && sc.scrollIntoView) sc.scrollIntoView({ block: "start", behavior: reducido ? "auto" : "smooth" }); }
        break;
      }
      case "cancelar-cobro": ui.cobro = null; pintarTodo(true); break;
      case "confirmar-cobro": registrarCobro(neg); break;
      case "enviar-resumen": {
        var cl = ges(neg).cli.filter(function (c) { return c.id === id; })[0];
        S.resumenes = S.resumenes || {}; S.resumenes[neg.id + ":" + id] = HOY; guardar(); pintarTodo(true);
        toast("Resumen de cuenta enviado a " + cl.mail + " (simulado)."); break;
      }
      case "teso-cuenta": F = { desde: "2026-11-01", hasta: HOY, cuenta: el.getAttribute("data-c"), origen: "", q: "" }; location.hash = "#/" + neg.id + "/movimientos"; break;
      case "inf-tab": S.infTab = el.getAttribute("data-tab"); guardar(); pintarTodo(true); var it = $('[data-act="inf-tab"][data-tab="' + S.infTab + '"]'); if (it) it.focus(); break;
      case "inf-ver": S.infVer = el.getAttribute("data-tab"); guardar(); pintarTodo(true); var iv = $('[data-act="inf-ver"][data-tab="' + S.infVer + '"]'); if (iv) iv.focus(); break;
      case "descargar": descargarInforme(neg); break;
      case "imp-ejemplo": leerArchivos(neg, null); break;
      case "imp-otro": S.imp = S.imp || {}; S.imp[neg.id] = (S.importados || {})[neg.id] && S.importados[neg.id].length ? "pasado" : null; guardar(); pintarTodo(true); break;
      case "imp-pasar": {
        var items = []; ges(neg).archivos.forEach(function (a) { items = items.concat(a.items); });
        S.importados = S.importados || {}; S.importados[neg.id] = items; S.imp[neg.id] = "pasado"; guardar(); pintarTodo(true);
        toast(items.length + " renglones nuevos en la bandeja.", { txt: "Ir a la bandeja", href: "#/" + neg.id + "/bandeja" }); break;
      }
      case "est-tab": S.estTab = el.getAttribute("data-tab"); guardar(); pintarTodo(true); var et = $('[data-act="est-tab"][data-tab="' + S.estTab + '"]'); if (et) et.focus(); break;
      case "est-f": if (el.getAttribute("data-k") === "e") ui.estE = el.getAttribute("data-v"); else ui.estQ = el.getAttribute("data-v"); pintarTodo(true); break;
      case "est-limpiar": ui.estE = "todos"; ui.estQ = "todos"; pintarTodo(true); break;
      case "lote": {
        var nl = HON.filter(function (x) { return x.e === "facturar"; });
        S.hon = S.hon || {}; S.hon.lote = true; guardar(); pintarTodo(true);
        toast("Facturaste " + nl.length + " abonos por " + fmt(honLote()) + ". Suman al semáforo de tu monotributo."); break;
      }
      case "hon-cobrada": {
        var hx = honorarios().filter(function (x) { return x.id === id; })[0]; if (!hx) break;
        S.hon = S.hon || {}; S.hon.cobradas = (S.hon.cobradas || []).concat([id]);
        S.ingresos.push({ monto: hx.m, cuenta: "bn", desc: "Honorarios de " + hx.n }); guardar(); pintarTodo(true);
        toast("Cobrada. " + fmt(hx.m) + " entran en Mis finanzas, en Banco Norte."); break;
      }
      case "hon-reclamar": { var hr = HON.filter(function (x) { return x.id === id; })[0]; toast("Le mandamos un recordatorio a " + hr.n + " (simulado)."); break; }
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
    if (t.id === "imp-file" && R.neg) { var nombres = Array.prototype.map.call(t.files || [], function (f) { return f.name; }); if (nombres.length) leerArchivos(R.neg, nombres); return; }
    if (t.id === "pg-cuenta") { ui.pagoCta = t.value; pintarCapa(); var pg = $("#pg-cuenta"); if (pg) pg.focus(); return; }
    if (t.id === "cb-cuenta" && ui.cobro) { ui.cobro.cuenta = t.value; actualizarCobro(); return; }
    if (t.matches("[data-imp]") && ui.cobro) { ui.cobro.sel[t.getAttribute("data-imp")] = t.checked; actualizarCobro(); return; }
    if (t.id === "est-e") { ui.estE = t.value; pintarTodo(true); var ee = $("#est-e"); if (ee) ee.focus(); return; }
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
    if (t.id === "cb-monto" && ui.cobro) { ui.cobro.monto = t.value; actualizarCobro(); return; }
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
    if (ui.capa === "finanzas" || ui.capa === "pagar") ui.capa = null;
    if (nueva.vista !== "ventas" || !nueva.param) ui.cobro = null;
    if (nueva.vista !== "bandeja") ui.corrigiendo = null;
    ui.editInicio = false;
    pintarTodo();
  });
  window.addEventListener("resize", function () { cerrarMenu(); });

  if (!location.hash) history.replaceState(null, "", "#/oficina");
  pintarTodo();
})();
