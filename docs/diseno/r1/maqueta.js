// Maquetas R1 · finperz. Caja con Fudo y un primer cierre de punta a punta.
// Misma estructura que R0 v2: tema claro/oscuro, formato de montos y transiciones.
// Todos los datos son inventados (Café Ejemplo). Nada sale de este navegador.

var R1 = (function () {
  var CLAVE = "finperz-r1-maqueta-v1";

  // ---- Estado de la maqueta (bandeja confirmada, mes bloqueado) ----
  function leer() {
    var d = {};
    try { d = JSON.parse(localStorage.getItem(CLAVE) || "{}") || {}; } catch (e) { d = {}; }
    d.confirmados = d.confirmados || {};
    return d;
  }
  function guardar(cambios) {
    var d = leer();
    for (var k in cambios) d[k] = cambios[k];
    try { localStorage.setItem(CLAVE, JSON.stringify(d)); } catch (e) {}
    return d;
  }
  function reiniciar() { try { localStorage.removeItem(CLAVE); } catch (e) {} }
  var PENDIENTES = ["gasto-hielo", "retiro", "billetera"];
  function confirmado(id) { return !!leer().confirmados[id]; }
  function confirmar(id) { var c = leer().confirmados; c[id] = true; guardar({ confirmados: c }); }
  function resolverTodo() { var c = {}; PENDIENTES.forEach(function (p) { c[p] = true; }); guardar({ confirmados: c }); }
  function resuelto() { return PENDIENTES.every(confirmado); }
  function faltan() { return PENDIENTES.filter(function (p) { return !confirmado(p); }); }

  // ---- Tema claro / oscuro (igual que R0 v2) ----
  var SOL = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  function temaActual() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t;
    return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function tema() {
    var btn = document.querySelector(".tema");
    if (!btn) return;
    var guardado = null;
    try { guardado = localStorage.getItem("finperz-tema"); } catch (e) {}
    if (guardado) document.documentElement.setAttribute("data-theme", guardado);
    function pintar() {
      var oscuro = temaActual() === "dark";
      btn.innerHTML = oscuro ? SOL : LUNA;
      btn.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
      btn.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
    }
    btn.addEventListener("click", function () {
      var nuevo = temaActual() === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", nuevo);
      try { localStorage.setItem("finperz-tema", nuevo); } catch (e) {}
      pintar();
    });
    pintar();
  }

  // ---- Formato argentino: $ 1.284.350,00 (los montos se guardan en centavos) ----
  function pesos(c, conSigno) {
    var neg = c < 0;
    var s = (Math.abs(c) / 100).toFixed(2).split(".");
    s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    var signo = neg ? "− " : (conSigno && c > 0 ? "+ " : "");
    return signo + "$ " + s[0] + "," + s[1];
  }
  // Celda de monto: ingresos en tinta con "+", egresos en negativo con "−"
  function celda(c, conSigno) {
    return '<td class="num' + (c < 0 ? " neg" : "") + '">' + pesos(c, conSigno) + "</td>";
  }
  var DIAS_SEM = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  function fecha(d) { return (d < 10 ? "0" : "") + d + "/11"; }
  function diaSemana(d) { return DIAS_SEM[new Date(2026, 10, d).getDay()]; }

  // ---- Íconos de estado: ✅ cierra, ⚠️ no cierra, ⏳ esperando ----
  var ICONOS = {
    ok: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="8.2"/><path d="M6.2 10.3l2.5 2.5 5-5.3"/></svg>',
    aviso: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.2l8.3 14.8H1.7z"/><path d="M10 8v4.2"/><circle cx="10" cy="14.6" r=".4" fill="currentColor"/></svg>',
    espera: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="8.2"/><path d="M10 5.5V10l3 2"/></svg>',
    corriendo: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M10 1.8a8.2 8.2 0 1 1-8.2 8.2"/></svg>',
    nada: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 3"><circle cx="10" cy="10" r="8.2"/></svg>'
  };
  var TEXTO_ESTADO = { ok: "Cierra", aviso: "No cierra", espera: "Esperando", corriendo: "Revisando", nada: "Sin revisar" };
  function estado(tipo) {
    return '<span class="estado estado-' + tipo + '">' + ICONOS[tipo] + '<span class="estado-txt">' + TEXTO_ESTADO[tipo] + "</span></span>";
  }

  // ---- Datos inventados de noviembre 2026 ----
  // Generador con semilla fija: los números son siempre los mismos en todas las páginas.
  function rng(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  var CUENTAS = {
    "1.1.01": "Caja",
    "1.1.02": "Banco Norte cuenta corriente",
    "1.2.01.01": "Tarjetas a acreditar · Payway",
    "1.2.02": "Mercado Pago QR a acreditar",
    "1.2.05.01": "PedidosYa a cobrar",
    "1.2.05.02": "Mercado Pago Delivery a cobrar",
    "1.2.06": "Billetera Nueva a acreditar",
    "2.1.06.01": "Propinas a distribuir",
    "3.1.02": "Cuenta particular del titular",
    "4.1.01": "Ventas de salón",
    "4.1.02": "Delivery y apps",
    "5.3.01": "Limpieza",
    "5.3.02": "Insumos y descartables",
    "5.3.03": "Mantenimiento y arreglos",
    "5.3.04": "Fletes",
    "5.3.05": "Gastos varios",
    "5.6.01": "Diferencias de caja"
  };
  var GASTOS = [
    ["Lavandina y trapos", "5.3.01", 9000, 16000], ["Detergente y esponjas", "5.3.01", 6000, 12000],
    ["Servilletas", "5.3.02", 12000, 22000], ["Vasos para llevar", "5.3.02", 18000, 34000], ["Azúcar en sobres", "5.3.02", 8000, 15000],
    ["Arreglo de canilla", "5.3.03", 25000, 45000], ["Flete de proveedor", "5.3.04", 10000, 20000],
    ["Pilas y cinta", "5.3.05", 4000, 9000], ["Fotocopias", "5.3.05", 2000, 5000]
  ];
  var SALDO_INICIAL = 18500000; // $ 185.000,00
  var CERRADO = 23;             // día sin movimientos: no hay asiento

  var _dias = null;
  function dias() {
    if (_dias) return _dias;
    var r = rng(20261130), lista = [], saldoFudo = SALDO_INICIAL;
    function redondo(min, max, paso) { return Math.round((min + r() * (max - min)) / paso) * paso * 100; }
    for (var d = 1; d <= 30; d++) {
      var ren = [];
      if (d !== CERRADO) {
        var efectivo = redondo(110000, 245000, 100);
        ren.push({ det: "Asiento resumen de Fudo · cobros en efectivo", cta: "4.1.01", m: efectivo, origen: "Ventas · Pagos" });
        if (d === 9) ren.push({ det: "Anulación del ticket 4.512 (se resta de la venta del día)", cta: "4.1.01", m: -680000, origen: "Ventas · Pagos" });
        if (d === 17) ren.push({ det: "Anulación del ticket 5.207 (se resta de la venta del día)", cta: "4.1.01", m: -710000, origen: "Ventas · Pagos" });
        var ng = 1 + (r() < 0.45 ? 1 : 0);
        for (var g = 0; g < ng; g++) {
          var gx = GASTOS[Math.floor(r() * GASTOS.length)];
          ren.push({ det: gx[0], cta: gx[1], m: -redondo(gx[2], gx[3], 100), origen: "Gastos" });
        }
        if (d === 14) ren.push({ det: "Varios · comentario: “hielo y limones, verdulería”", cta: "5.3.02", m: -1840000, origen: "Gastos", pend: "gasto-hielo" });
        if (d === 22) ren.push({ det: "Egreso · comentario: “retiro Ana”", cta: "3.1.02", m: -12000000, origen: "Movimientos de caja", pend: "retiro" });
        if (d % 7 === 1 && d > 1) ren.push({ det: "Reparto de propinas", cta: "2.1.06.01", m: -redondo(30000, 52000, 500), origen: "Movimientos de caja" });
        if (d === 21) ren.push({ det: "Arqueo · motivo: vuelto mal dado", cta: "5.6.01", m: -50000, origen: "Movimientos de caja" });
        if (d % 7 === 0) {
          var antes = saldoFudo; ren.forEach(function (x) { antes += x.m; });
          var dep = Math.floor((antes - 15000000) / 1000000) * 1000000;
          if (dep > 0) ren.push({ det: "Depósito en el banco", cta: "1.1.02", m: -dep, origen: "Movimientos de caja" });
        }
      }
      var mov = 0; ren.forEach(function (x) { mov += x.m; });
      saldoFudo += mov;
      lista.push({ dia: d, ren: ren, saldoFudo: saldoFudo, cerrado: d === CERRADO });
    }
    _dias = lista;
    return lista;
  }
  // Mayor de Caja: el libro no tiene lo que espera en la bandeja
  function mayor() {
    var saldo = SALDO_INICIAL, out = [];
    dias().forEach(function (x) {
      var ent = 0, sal = 0, ren = [];
      x.ren.forEach(function (y) {
        if (y.pend && !confirmado(y.pend)) return;
        ren.push(y);
        if (y.m > 0) ent += y.m; else sal += y.m;
      });
      saldo += ent + sal;
      out.push({ dia: x.dia, cerrado: x.cerrado, ren: ren, todos: x.ren, entradas: ent, salidas: sal, saldo: saldo, fudo: x.saldoFudo, dif: saldo - x.saldoFudo });
    });
    return out;
  }
  function primerDiaSeparado() {
    var m = mayor();
    for (var i = 0; i < m.length; i++) if (m[i].dif !== 0) return m[i];
    return null;
  }
  // Ventas y propinas del mes (Fudo, sin propinas)
  var VENTAS = { salon: 987425000, delivery: 214690000, propinas: 18640000, billetera: 4230000, anulaciones: 1390000 };
  function ventasLibro() {
    var falta = confirmado("billetera") ? 0 : VENTAS.billetera;
    return { salon: VENTAS.salon - falta, delivery: VENTAS.delivery, fudo: VENTAS.salon + VENTAS.delivery };
  }
  function gastosPorCuenta() {
    var t = {};
    mayor().forEach(function (x) {
      x.ren.forEach(function (y) {
        if (/^5\./.test(y.cta)) t[y.cta] = (t[y.cta] || 0) + y.m;
      });
    });
    return t;
  }

  document.addEventListener("DOMContentLoaded", function () {
    tema();
    var r = document.querySelectorAll("[data-reiniciar]");
    r.forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); reiniciar(); location.reload(); }); });
    document.querySelectorAll("[data-resolver]").forEach(function (a) { a.addEventListener("click", function (e) { e.preventDefault(); resolverTodo(); location.reload(); }); });
  });

  return {
    leer: leer, guardar: guardar, reiniciar: reiniciar, pesos: pesos, celda: celda, estado: estado, ICONOS: ICONOS,
    fecha: fecha, diaSemana: diaSemana, CUENTAS: CUENTAS, dias: dias, mayor: mayor, primerDiaSeparado: primerDiaSeparado,
    VENTAS: VENTAS, ventasLibro: ventasLibro, gastosPorCuenta: gastosPorCuenta, SALDO_INICIAL: SALDO_INICIAL,
    confirmado: confirmado, confirmar: confirmar, resuelto: resuelto, faltan: faltan, resolverTodo: resolverTodo, PENDIENTES: PENDIENTES
  };
})();

// Movimiento (igual que R0 v2): transición al cambiar de página y totales que cuentan.
// Todo se apaga con prefers-reduced-motion.
var R1Mov = (function () {
  var quieto = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href$='.html']");
    if (!a || quieto || e.metaKey || e.ctrlKey || a.getAttribute("aria-disabled") === "true") return;
    e.preventDefault();
    document.body.classList.add("saliendo");
    setTimeout(function () { location.href = a.href; }, 160);
  });
  window.addEventListener("pageshow", function () { document.body.classList.remove("saliendo"); });

  function contar(el, centavos, fmt) {
    fmt = fmt || function (c) { return R1.pesos(c); };
    if (quieto) { el.textContent = fmt(centavos); return; }
    var t0 = null, dur = 900;
    function paso(t) {
      if (!t0) t0 = t;
      var k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(Math.round(centavos * e));
      if (k < 1) requestAnimationFrame(paso);
    }
    requestAnimationFrame(paso);
  }
  function esperar(ms) { return new Promise(function (ok) { setTimeout(ok, quieto ? 0 : ms); }); }
  return { quieto: quieto, contar: contar, esperar: esperar };
})();
