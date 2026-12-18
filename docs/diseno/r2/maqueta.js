// Maquetas R2 · finperz. Bancos y billeteras, extractos y conciliación.
// Misma estructura que R1: tema claro/oscuro, formato de montos, íconos de estado y transiciones.
// Todos los datos son inventados (Café Ejemplo, noviembre 2026). Nada sale de este navegador.

var R2 = (function () {
  var CLAVE = "finperz-r2-maqueta-v1";

  // ---- Estado de la maqueta (importaciones y pendientes confirmados) ----
  function leer() {
    var d = {};
    try { d = JSON.parse(localStorage.getItem(CLAVE) || "{}") || {}; } catch (e) { d = {}; }
    d.confirmados = d.confirmados || {};
    d.importados = d.importados || {};
    return d;
  }
  function guardar(cambios) {
    var d = leer();
    for (var k in cambios) d[k] = cambios[k];
    try { localStorage.setItem(CLAVE, JSON.stringify(d)); } catch (e) {}
    return d;
  }
  function reiniciar() { try { localStorage.removeItem(CLAVE); } catch (e) {} }
  function confirmado(id) { return !!leer().confirmados[id]; }
  function confirmar(id) { var c = leer().confirmados; c[id] = true; guardar({ confirmados: c }); }
  function importado(cuenta) { return !!leer().importados[cuenta]; }
  function marcarImportado(cuenta) { var i = leer().importados; i[cuenta] = true; guardar({ importados: i }); }

  // ---- Tema claro / oscuro (igual que R1) ----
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
  function celda(c, conSigno, etiqueta) {
    return '<td class="num' + (c < 0 ? " neg" : "") + '"' + (etiqueta ? ' data-etiqueta="' + etiqueta + '"' : "") + '>' + pesos(c, conSigno) + "</td>";
  }
  function monto(c, conSigno) {
    return '<span class="num' + (c < 0 ? " neg" : "") + '">' + pesos(c, conSigno) + "</span>";
  }

  // ---- Íconos de estado: cierra, no cierra, esperando (de trazo, sin emojis) ----
  var ICONOS = {
    ok: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="8.2"/><path d="M6.2 10.3l2.5 2.5 5-5.3"/></svg>',
    aviso: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.2l8.3 14.8H1.7z"/><path d="M10 8v4.2"/><circle cx="10" cy="14.6" r=".4" fill="currentColor"/></svg>',
    espera: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="8.2"/><path d="M10 5.5V10l3 2"/></svg>',
    corriendo: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M10 1.8a8.2 8.2 0 1 1-8.2 8.2"/></svg>',
    nada: '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 3"><circle cx="10" cy="10" r="8.2"/></svg>'
  };
  var TEXTO_ESTADO = { ok: "Cierra", aviso: "No cierra", espera: "Esperando", corriendo: "Revisando", nada: "Sin revisar" };
  function estado(tipo, texto) {
    return '<span class="estado estado-' + tipo + '">' + ICONOS[tipo] + '<span class="estado-txt">' + (texto || TEXTO_ESTADO[tipo]) + "</span></span>";
  }

  // ---- Datos inventados de noviembre 2026 ----
  function li(c, nombre, debe, haber, nota) {
    return { c: c, nombre: nombre, debe: debe || 0, haber: haber || 0, nota: nota || "" };
  }

  var CUENTAS = {
    banco: {
      id: "banco", nombre: "Banco Norte", codigo: "1.1.02", tipo: "Cuenta corriente",
      archivo: "extracto-banco-norte-2026-11.xlsx", clave: "extracto-banco-norte-2026-11",
      saldoInicial: 185000000,
      movimientos: [
        {
          id: "liq-tarjeta", fecha: "03/11", det: "Acreditación liquidación de tarjetas · Payway (ventas del 01 y 02/11)",
          monto: 9587000, tipo: "liquidacion", etiqueta: "Liquidación R2.6",
          lineas: [
            li("1.1.02", "Banco Norte cuenta corriente", 9587000, 0, "Neto acreditado"),
            li("5.3.05", "Comisiones de tarjetas, QR y apps", 363000, 0, "Comisión $ 3.000,00 + IVA $ 630,00"),
            li("1.2.04", "IIBB a recuperar", 50000, 0, "Retención de IIBB"),
            li("1.2.01", "Tarjetas a acreditar", 0, 10000000, "Bruto de las ventas de esos días")
          ],
          aviso: "Retención de IIBB: $ 500,00 a 1.2.04 IIBB a recuperar. A un monotributista unificado de Córdoba en principio no le corresponde y se puede pedir de vuelta (validar con la norma vigente)."
        },
        {
          id: "comision-banco", fecha: "04/11", det: "Comisión de mantenimiento de cuenta", monto: -240000,
          lineas: [
            li("5.3.06", "Gastos bancarios e impuesto a débitos y créditos", 240000, 0),
            li("1.1.02", "Banco Norte cuenta corriente", 0, 240000)
          ]
        },
        {
          id: "impuesto-debitos", fecha: "05/11", det: "Impuesto Ley 25.413 · débitos y créditos", monto: -125000,
          lineas: [
            li("5.3.06", "Gastos bancarios e impuesto a débitos y créditos", 125000, 0),
            li("1.1.02", "Banco Norte cuenta corriente", 0, 125000)
          ]
        },
        {
          id: "proveedor", fecha: "12/11", det: "Transferencia a Proveedor Ejemplo SRL", monto: -8500000,
          lineas: [
            li("2.1.01", "Proveedores", 8500000, 0),
            li("1.1.02", "Banco Norte cuenta corriente", 0, 8500000)
          ]
        },
        {
          id: "traspaso-banco", fecha: "18/11", det: "Transferencia a Billetera Sur (cuenta propia)", monto: -20000000,
          traspaso: "traspaso-billetera",
          lineas: [
            li("1.1.03", "Billetera Sur", 20000000, 0),
            li("1.1.02", "Banco Norte cuenta corriente", 0, 20000000)
          ]
        },
        {
          id: "retiro-titular", fecha: "22/11", det: "Transferencia a Ana Ejemplo · cuenta particular", monto: -12000000,
          lineas: [
            li("3.1.02", "Cuenta particular del titular", 12000000, 0),
            li("1.1.02", "Banco Norte cuenta corriente", 0, 12000000)
          ]
        },
        {
          id: "desconocido", fecha: "28/11", det: "DB TRF 0293847", monto: -1250000, pend: "mov-desconocido",
          lineas: [
            li("5.3.05", "Gastos varios", 1250000, 0, "Propuesta de la bandeja, sin regla"),
            li("1.1.02", "Banco Norte cuenta corriente", 0, 1250000)
          ]
        }
      ],
      rechazados: [
        { fecha: "30/10", det: "Comisión de mantenimiento de cuenta", monto: -240000 },
        { fecha: "31/10", det: "Impuesto Ley 25.413 · débitos y créditos", monto: -110000 },
        { fecha: "31/10", det: "DB TRF 0111222", monto: -600000 }
      ]
    },
    billetera: {
      id: "billetera", nombre: "Billetera Sur", codigo: "1.1.03", tipo: "Billetera con QR y Point",
      archivo: "extracto-billetera-sur-2026-11.xlsx", clave: "extracto-billetera-sur-2026-11",
      saldoInicial: 12000000,
      movimientos: [
        {
          id: "traspaso-billetera", fecha: "18/11", det: "Transferencia recibida de Banco Norte (cuenta propia)", monto: 20000000,
          traspaso: "traspaso-banco",
          lineas: [
            li("1.1.03", "Billetera Sur", 20000000, 0),
            li("1.1.02", "Banco Norte cuenta corriente", 0, 20000000)
          ]
        },
        {
          id: "qr-billetera", fecha: "25/11", det: "Acreditación QR y Point · ventas del 24/11", monto: 3927400,
          tipo: "liquidacion", etiqueta: "Liquidación QR y Point",
          lineas: [
            li("1.1.03", "Billetera Sur", 3927400, 0, "Neto acreditado"),
            li("5.3.05", "Comisiones de tarjetas, QR y apps", 72600, 0, "Comisión $ 600,00 + IVA $ 126,00"),
            li("1.2.02", "QR y billeteras a acreditar", 0, 4000000, "Bruto de las ventas QR y Point")
          ]
        }
      ],
      rechazados: [
        { fecha: "31/10", det: "Acreditación QR y Point · ventas del 30/10", monto: 210000 }
      ]
    }
  };

  function leidos(cuentaId) {
    var c = CUENTAS[cuentaId], out = [];
    c.rechazados.forEach(function (r) {
      out.push({ fecha: r.fecha, det: r.det, monto: r.monto, rechazado: true });
    });
    c.movimientos.forEach(function (m) {
      out.push({ fecha: m.fecha, det: m.det, monto: m.monto, rechazado: false });
    });
    return out;
  }

  function diasRechazados(cuentaId) {
    var porDia = {};
    CUENTAS[cuentaId].rechazados.forEach(function (r) { porDia[r.fecha] = (porDia[r.fecha] || 0) + 1; });
    return Object.keys(porDia).map(function (f) {
      return { fecha: f, cantidad: porDia[f], motivo: "Período cerrado (octubre 2026)" };
    });
  }

  function saldos(cuentaId) {
    var c = CUENTAS[cuentaId];
    var extracto = c.saldoInicial, libro = c.saldoInicial, emparejados = 0, pendientes = 0;
    c.movimientos.forEach(function (m) {
      extracto += m.monto;
      if (!m.pend || confirmado(m.pend)) { libro += m.monto; emparejados++; }
      else pendientes++;
    });
    return {
      inicial: c.saldoInicial, extracto: extracto, libro: libro, diferencia: libro - extracto,
      movimientos: c.movimientos.length, emparejados: emparejados, pendientes: pendientes,
      rechazados: c.rechazados.length, diasRechazados: diasRechazados(cuentaId).length
    };
  }

  function pendientes() {
    var out = [];
    ["banco", "billetera"].forEach(function (k) {
      CUENTAS[k].movimientos.forEach(function (m) {
        if (m.pend && !confirmado(m.pend)) out.push({ cuenta: k, movimiento: m });
      });
    });
    return out;
  }

  var A_ACREDITAR = [
    { cuenta: "1.2.01", nombre: "Tarjetas a acreditar", venta: "20/10", monto: 4730000, dias: 41 },
    { cuenta: "1.2.02", nombre: "QR y billeteras a acreditar", venta: "21/10", monto: 840000, dias: 40 },
    { cuenta: "1.2.01", nombre: "Tarjetas a acreditar", venta: "29/11", monto: 3020000, dias: 1 },
    { cuenta: "1.2.02", nombre: "QR y billeteras a acreditar", venta: "30/11", monto: 410000, dias: 0 }
  ];
  function aAcreditarViejos() {
    return A_ACREDITAR.filter(function (x) { return x.dias > 30; });
  }

  document.addEventListener("DOMContentLoaded", function () {
    tema();
    document.querySelectorAll("[data-reiniciar]").forEach(function (a) {
      a.addEventListener("click", function (e) { e.preventDefault(); reiniciar(); location.reload(); });
    });
  });

  return {
    leer: leer, guardar: guardar, reiniciar: reiniciar, pesos: pesos, celda: celda, monto: monto,
    estado: estado, ICONOS: ICONOS, CUENTAS: CUENTAS, leidos: leidos, diasRechazados: diasRechazados,
    saldos: saldos, pendientes: pendientes, confirmado: confirmado, confirmar: confirmar,
    importado: importado, marcarImportado: marcarImportado, A_ACREDITAR: A_ACREDITAR,
    aAcreditarViejos: aAcreditarViejos
  };
})();

// Movimiento (igual que R1): transición al cambiar de página y esperas que respetan reduced-motion.
var R2Mov = (function () {
  var quieto = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href$='.html']");
    if (!a || quieto || e.metaKey || e.ctrlKey || a.getAttribute("aria-disabled") === "true") return;
    e.preventDefault();
    document.body.classList.add("saliendo");
    setTimeout(function () { location.href = a.href; }, 160);
  });
  window.addEventListener("pageshow", function () { document.body.classList.remove("saliendo"); });
  function esperar(ms) { return new Promise(function (ok) { setTimeout(ok, quieto ? 0 : ms); }); }
  return { quieto: quieto, esperar: esperar };
})();
