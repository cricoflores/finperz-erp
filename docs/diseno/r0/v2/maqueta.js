// Maquetas R0 · finperz. Guarda las respuestas del cuestionario en el navegador
// para que el mapa del flujo de cobro se arme con lo que se eligió.
// Todos los datos son inventados.

var R0 = (function () {
  var CLAVE = "finperz-r0-maqueta-v3";
  var BASE = {
    nombre: "Ana",
    personal: "si",
    personalBancos: ["Banco Norte"],
    personalBilleteras: ["Billetera Ejemplo"],
    personalInversiones: ["Fondo común Ejemplo"],
    personalTarjetas: ["Visa Banco Norte"],
    empresa: "si",
    negocio: "Café Ejemplo",
    forma: "humana",
    razonSocial: "Ana Ejemplo",
    cuit: "20-00000000-0",
    condicion: "monotributo",
    categoria: "D",
    actividad: "bienes",
    iibb: "simplificado",
    cierre: "12-31",
    socios: [{ nombre: "Ana Ejemplo", cuit: "20-00000000-0", pct: 60 }, { nombre: "Socio Ejemplo SA", cuit: "30-00000000-0", pct: 40 }],
    beneficiarios: ["Persona B"],
    usaMixtas: "si",
    compartidas: ["Visa Banco Norte"],
    mixtasPropias: [],
    tieneContador: "si",
    profesionales: [{ email: "estudio@ejemplo.com", confirmar: true, aprobar: false }],
    tipoNegocio: "gastronomia",
    datosFiscales: "si",
    masEmpresas: "no",
    cantEmpresas: "2",
    nombresEmpresas: ["Café Ejemplo", "Panadería Ejemplo"],
    empresaPrimera: 0,
    tieneLocales: "si",
    locales: "1",
    nombresLocales: ["Café Ejemplo Centro", "Café Ejemplo Norte", "Local 3", "Local 4", "Local 5"],
    reparto: "ventas",
    usaPOS: "si",
    interesPOS: false,
    tarjetasNegocio: [],
    ecommerce: "no",
    ecommerceCanales: [],
    delivery: "si",
    deliveryCanales: ["PedidosYa", "Mercado Pago Delivery"],
    stockModo: "detalle",
    stockTotal: 120000000,
    stockItems: [
      { insumo: "Café en grano", unidad: "kg", cantidad: 12, costo: 2800000 },
      { insumo: "Leche", unidad: "l", cantidad: 60, costo: 120000 },
      { insumo: "Harina 000", unidad: "kg", cantidad: 25, costo: 150000 },
      { insumo: "Medialunas congeladas", unidad: "u", cantidad: 400, costo: 110000 },
      { insumo: "Azúcar", unidad: "kg", cantidad: 20, costo: 140000 },
      { insumo: "Vasos descartables", unidad: "u", cantidad: 1000, costo: 28650 }
    ],
    pos: "fudo",
    bancos: ["Banco Norte", "Banco Sur"],
    billeteras: ["Mercado Pago"],
    cobros: ["efectivo", "mercadopago", "payway"],
    arranque: "2026-12-01"
  };

  function leer() {
    var d = {};
    try { d = JSON.parse(localStorage.getItem(CLAVE) || "{}") || {}; } catch (e) { d = {}; }
    var r = {};
    for (var k in BASE) r[k] = d.hasOwnProperty(k) ? d[k] : BASE[k];
    return r;
  }
  function guardar(cambios) {
    var d = leer();
    for (var k in cambios) d[k] = cambios[k];
    try { localStorage.setItem(CLAVE, JSON.stringify(d)); } catch (e) {}
    document.dispatchEvent(new Event("r0:guardado"));
    return d;
  }
  function reiniciar() {
    try { localStorage.removeItem(CLAVE); } catch (e) {}
  }

  // Tema claro / oscuro: el botón muestra el ícono del modo al que se cambia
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

  // Lista editable: <div data-lista="clave"> con .chips y un form .agregar
  // Catálogos con los nombres de bancos, billeteras y canales de venta (uso nominativo).
  // En la maqueta el "logo" es un círculo con iniciales en color neutro: los logos
  // reales son marcas de terceros y van fuera del código AGPL (ver README).
  var CATALOGO = {
    bancos: ["Banco Nación", "Banco Provincia", "Banco Ciudad", "Bancor (Banco de Córdoba)", "Banco Galicia", "Galicia Más", "Santander",
      "BBVA", "Banco Macro", "ICBC", "Banco Credicoop", "Banco Supervielle", "Banco Patagonia", "Banco Comafi", "Banco Hipotecario",
      "Banco Santa Fe", "Banco Entre Ríos", "Banco San Juan", "Banco del Chubut", "Banco Columbia", "Banco Industrial (BIND)", "Brubank", "Banco del Sol", "Openbank"],
    billeteras: ["Mercado Pago", "Ualá", "Naranja X", "MODO", "Cuenta DNI", "Personal Pay", "Prex", "Lemon", "Belo", "Claro Pay", "Bimo", "Viumi"],
    cobros: [["efectivo", "Efectivo", ""], ["transferencia", "Transferencia", "Directo al banco."], ["mercadopago", "Mercado Pago", "QR y posnet."], ["payway", "Payway", "Posnet con tarjetas."], ["getnet", "Getnet", "Posnet con tarjetas."], ["nave", "Nave", "Posnet con tarjetas."]],
    ecommerce: ["Empretienda", "Tiendanube", "Wix", "Mercado Libre", "Shopify"],
    delivery: ["Rappi", "PedidosYa", "Mercado Pago Delivery", "Glovo", "Uber Eats"]
  };
  function iniciales(nombre) {
    var p = nombre.replace(/\(.*?\)/g, "").split(/\s+/).filter(function (w) { return w && !/^(banco|de|del|la|el|y|o)$/i.test(w); });
    if (!p.length) p = nombre.split(/\s+/);
    return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[1][0]).toUpperCase();
  }
  function logo(nombre) {
    var e = document.createElement("span");
    e.className = "logo-ph"; e.setAttribute("aria-hidden", "true"); e.textContent = iniciales(nombre);
    return e;
  }

  // Buscador con sugerencias del catálogo y "Otro" con texto libre
  function buscador(input, catalogo, alElegir) {
    var lista = document.createElement("ul");
    lista.className = "sugerencias oculto"; lista.setAttribute("role", "listbox");
    lista.id = input.id + "-lista";
    input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false"); input.setAttribute("aria-controls", lista.id);
    input.setAttribute("autocomplete", "off");
    input.parentNode.style.position = "relative";
    input.parentNode.appendChild(lista);
    var activo = -1, opciones = [];
    function cerrar() { lista.classList.add("oculto"); input.setAttribute("aria-expanded", "false"); activo = -1; }
    function abrir() {
      var q = input.value.trim().toLowerCase();
      var norm = function (t) { return t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); };
      opciones = catalogo.filter(function (n) { return !q || norm(n).indexOf(norm(q)) >= 0; }).slice(0, 8);
      if (q && !catalogo.some(function (n) { return norm(n) === norm(q); })) opciones.push({ otro: input.value.trim() });
      lista.innerHTML = "";
      opciones.forEach(function (o, i) {
        var li = document.createElement("li"); li.setAttribute("role", "option"); li.id = lista.id + "-" + i;
        var nombre = o.otro ? o.otro : o;
        li.appendChild(logo(nombre));
        var t = document.createElement("span"); t.textContent = o.otro ? "Otro: " + o.otro : o; li.appendChild(t);
        li.addEventListener("mousedown", function (e) { e.preventDefault(); elegir(i); });
        lista.appendChild(li);
      });
      lista.classList.toggle("oculto", !opciones.length);
      input.setAttribute("aria-expanded", opciones.length ? "true" : "false");
    }
    function marcar() {
      lista.querySelectorAll("li").forEach(function (li, i) { li.setAttribute("aria-selected", i === activo ? "true" : "false"); });
      if (activo >= 0) input.setAttribute("aria-activedescendant", lista.id + "-" + activo); else input.removeAttribute("aria-activedescendant");
    }
    function elegir(i) {
      var o = opciones[i]; if (o == null) return;
      alElegir(o.otro ? o.otro : o); input.value = ""; cerrar();
    }
    input.addEventListener("input", abrir);
    input.addEventListener("focus", abrir);
    input.addEventListener("blur", function () { setTimeout(cerrar, 100); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); if (lista.classList.contains("oculto")) abrir(); activo = Math.min(opciones.length - 1, activo + 1); marcar(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); activo = Math.max(0, activo - 1); marcar(); }
      else if (e.key === "Enter") { if (activo >= 0) { e.preventDefault(); e.stopPropagation(); elegir(activo); } }
      else if (e.key === "Escape") { cerrar(); }
    });
  }

  function listas() {
    var datos = leer();
    document.querySelectorAll("[data-lista]").forEach(function (cont) {
      var clave = cont.getAttribute("data-lista");
      var chips = cont.querySelector(".chips");
      var form = cont.querySelector(".agregar");
      var input = form.querySelector("input");
      var items = (datos[clave] || []).slice();
      function pintar() {
        chips.innerHTML = "";
        var tipoMix = cont.getAttribute("data-mixtas");
        if (tipoMix) mixtas(leer()).filter(function (n) { return tipoCuenta(n) === tipoMix; }).forEach(function (n) {
          var c = document.createElement("span"); c.className = "chip chip-mixta";
          if (cont.hasAttribute("data-catalogo")) c.appendChild(logo(n));
          c.appendChild(document.createTextNode(n));
          var tg = document.createElement("span"); tg.className = "label"; tg.textContent = "uso mixto"; tg.style.marginRight = "6px";
          c.appendChild(tg); chips.appendChild(c);
        });
        items.forEach(function (t, i) {
          var c = document.createElement("span");
          c.className = "chip";
          if (cont.hasAttribute("data-catalogo")) c.appendChild(logo(t));
          c.appendChild(document.createTextNode(t));
          var b = document.createElement("button");
          b.type = "button";
          b.setAttribute("aria-label", "Quitar " + t);
          b.textContent = "×";
          b.addEventListener("click", function () { items.splice(i, 1); guardarLista(); });
          c.appendChild(b);
          chips.appendChild(c);
        });
        if (!items.length && !chips.children.length) {
          var v = document.createElement("span");
          v.className = "small muted";
          v.textContent = "Todavía no agregaste ninguno.";
          chips.appendChild(v);
        }
      }
      function guardarLista() { var o = {}; o[clave] = items; guardar(o); pintar(); }
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var t = input.value.trim();
        if (t) { items.push(t); input.value = ""; guardarLista(); }
      });
      var cat = cont.getAttribute("data-catalogo");
      if (cat) buscador(input, CATALOGO[cat], function (n) { if (items.indexOf(n) < 0) items.push(n); guardarLista(); });
      pintar();
    });
  }

  // Campos simples: data-campo="clave" en inputs de texto, radios y checkboxes
  function campos() {
    var datos = leer();
    document.querySelectorAll("[data-campo]").forEach(function (el) {
      var clave = el.getAttribute("data-campo");
      if (el.type === "radio") {
        el.checked = datos[clave] === el.value;
        el.addEventListener("change", function () { var o = {}; o[clave] = el.value; guardar(o); mostrarSegun(); });
      } else if (el.type === "checkbox") {
        el.checked = (datos[clave] || []).indexOf(el.value) >= 0;
        el.addEventListener("change", function () {
          var lista = [];
          document.querySelectorAll('[data-campo="' + clave + '"]:checked').forEach(function (x) { lista.push(x.value); });
          var o = {}; o[clave] = lista; guardar(o);
        });
      } else {
        el.value = datos[clave] || "";
        el.addEventListener("input", function () { var o = {}; o[clave] = el.value; guardar(o); });
      }
    });
    mostrarSegun();
  }

  // Bloques que aparecen según una respuesta: data-si="clave=valor"
  function mostrarSegun() {
    var datos = leer();
    document.querySelectorAll("[data-si]").forEach(function (el) {
      var p = el.getAttribute("data-si").split("=");
      el.classList.toggle("oculto", datos[p[0]] !== p[1]);
    });
    document.querySelectorAll("[data-no]").forEach(function (el) {
      var p = el.getAttribute("data-no").split("=");
      el.classList.toggle("oculto", datos[p[0]] === p[1]);
    });
    document.dispatchEvent(new Event("r0:cambio"));
  }

  // Formato argentino: $ 1.284.350,00
  function pesos(n) {
    var neg = n < 0;
    var s = Math.abs(n).toFixed(2).split(".");
    s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return (neg ? "− " : "") + "$ " + s[0] + "," + s[1];
  }

  document.addEventListener("DOMContentLoaded", function () {
    tema(); listas(); campos();
    document.querySelectorAll("[data-nombre]").forEach(function (el) { el.textContent = leer().nombre || "Ana"; });
    var r = document.querySelector("[data-reiniciar]");
    if (r) r.addEventListener("click", function (e) { e.preventDefault(); reiniciar(); location.reload(); });
  });

  // Cuentas de uso mixto vigentes: solo persona humana con negocio.
  // Salen de las cuentas personales marcadas (si llevás finanzas personales)
  // y de las que se agregan directo en "Tu negocio".
  function mixtas(d) {
    d = d || leer();
    if (d.empresa !== "si" || d.forma !== "humana" || d.usaMixtas !== "si") return [];
    var personales = d.personal === "si" ? [].concat(d.personalBancos || [], d.personalBilleteras || [], d.personalTarjetas || []) : [];
    var r = [];
    (d.compartidas || []).forEach(function (n) { if (personales.indexOf(n) >= 0 && r.indexOf(n) < 0) r.push(n); });
    (d.mixtasPropias || []).forEach(function (n) { if (r.indexOf(n) < 0) r.push(n); });
    return r;
  }
  // Tipo de una cuenta por su nombre y las listas personales
  function tipoCuenta(n, d) {
    d = d || leer();
    if ((d.personalTarjetas || []).indexOf(n) >= 0 || /^(tarjeta|visa|master|amex)/i.test(n)) return "tarjeta";
    if ((d.personalBilleteras || []).indexOf(n) >= 0 || /^billetera/i.test(n) || CATALOGO.billeteras.indexOf(n) >= 0) return "billetera";
    return "banco";
  }
  var PROCESADORES = ["payway", "getnet", "nave"];
  var POR_COBRO = { efectivo: 2, transferencia: 1, mercadopago: 3, payway: 3, getnet: 3, nave: 3 };
  // Cantidad de controles del mapa (misma lógica que 06-mapa.html)
  function contarControles(d) {
    d = d || leer();
    if (d.empresa !== "si") return 0;
    var locales = d.tieneLocales === "si" ? Math.max(1, parseInt(d.locales, 10) || 1) : 1, n = 0;
    (d.cobros || []).forEach(function (k) { n += (POR_COBRO[k] || 0) * locales; });
    if (d.ecommerce === "si") n += 3 * (d.ecommerceCanales || []).length;
    if (d.delivery === "si") n += 3 * (d.deliveryCanales || []).length;
    return n + mixtas(d).length;
  }
  // Total del stock inicial en centavos (0 si lo carga después)
  function stockCentavos(d) {
    d = d || leer();
    if (d.stockModo === "despues") return 0;
    if (d.stockModo === "total") return d.stockTotal || 0;
    var t = 0;
    (d.stockItems || []).forEach(function (i) { t += Math.round((i.cantidad || 0) * (i.costo || 0)); });
    return t;
  }

  return { leer: leer, guardar: guardar, pesos: pesos, mixtas: mixtas, stockCentavos: stockCentavos, logo: logo, buscador: buscador, CATALOGO: CATALOGO, tipoCuenta: tipoCuenta, contarControles: contarControles, PROCESADORES: PROCESADORES, refrescar: function () { mostrarSegun(); } };
})();

// Versión 2: transición al cambiar de paso (apagada con prefers-reduced-motion)
var R0Mov = (function () {
  var quieto = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href$='.html']");
    if (!a || quieto || e.metaKey || e.ctrlKey || a.getAttribute("aria-disabled") === "true") return;
    e.preventDefault();
    document.body.classList.add("saliendo");
    setTimeout(function () { location.href = a.href; }, 160);
  });
  // Al volver con el botón "atrás" del navegador, sacar el estado de salida
  window.addEventListener("pageshow", function () { document.body.classList.remove("saliendo"); });

  // Cuenta desde 0 hasta el valor (en centavos) y formatea
  function contar(el, centavos, fmt) {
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
  return { quieto: quieto, contar: contar };
})();
