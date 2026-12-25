// Maqueta · #358-C: confirmación de la inversión en «Mis finanzas», resultado y avisos.
// Estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  var vistaActual = "1";
  var relojNota = null;

  function todos(selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); }
  function nota(texto) {
    var n = document.getElementById("nota-maqueta");
    if (!n) return;
    n.textContent = texto || "";
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 5000);
  }

  function temaActual() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t === "light" || t === "dark") return t;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function pintarTema(btn) {
    if (!btn) return;
    var oscuro = temaActual() === "dark";
    btn.innerHTML = oscuro ? SOL : LUNA;
    btn.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    btn.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
  }
  function temaInicial() {
    var params = new URLSearchParams(location.search);
    var q = params.get("tema");
    if (q === "oscuro" || q === "dark") return "dark";
    if (q === "claro" || q === "light") return "light";
    try {
      var g = localStorage.getItem(CLAVE_TEMA);
      if (g === "dark" || g === "light") return g;
    } catch (e) {}
    return "light";
  }

  function sincronizarConfirmacion() {
    var check = document.getElementById("confirmar-inversion");
    var boton = document.getElementById("btn-confirmar-inversion");
    if (check && boton) boton.disabled = !check.checked;
  }

  function mostrarEstado(id, inicial) {
    var existe = todos(".vista").some(function (v) { return v.getAttribute("data-vista") === id; });
    if (!existe) id = "1";
    vistaActual = id;
    todos(".vista").forEach(function (v) {
      v.hidden = v.getAttribute("data-vista") !== id;
    });
    todos("[data-nota]").forEach(function (n) {
      n.hidden = n.getAttribute("data-nota") !== id;
    });
    todos(".recorrido-maqueta [data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === id) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
    if (id === "1") {
      var check = document.getElementById("confirmar-inversion");
      if (check) check.checked = false;
      sincronizarConfirmacion();
    }
    if (!inicial) window.scrollTo(0, 0);
    try { history.replaceState(null, "", "#" + id); } catch (e) {}
  }

  document.addEventListener("DOMContentLoaded", function () {
    var btnTema = document.querySelector(".tema");
    document.documentElement.setAttribute("data-theme", temaInicial());
    pintarTema(btnTema);
    if (btnTema) {
      btnTema.addEventListener("click", function () {
        var nuevo = temaActual() === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", nuevo);
        try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
        pintarTema(btnTema);
      });
    }

    sincronizarConfirmacion();

    document.addEventListener("change", function (evento) {
      var objetivo = evento.target;
      if (objetivo && objetivo.id === "confirmar-inversion") sincronizarConfirmacion();
    });

    document.addEventListener("click", function (evento) {
      var objetivo = evento.target;
      if (objetivo && objetivo.id === "btn-confirmar-inversion") {
        evento.preventDefault();
        if (objetivo.disabled) return;
        mostrarEstado("2");
        return;
      }
      var ir = objetivo.closest ? objetivo.closest("[data-ir]") : null;
      if (ir) {
        evento.preventDefault();
        if (ir.disabled) return;
        mostrarEstado(ir.getAttribute("data-ir"));
        return;
      }
      var noop = objetivo.closest ? objetivo.closest("[data-en-app]") : null;
      if (noop) {
        evento.preventDefault();
        nota("En la app, " + noop.getAttribute("data-en-app") + ".");
      }
    });

    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual) mostrarEstado(h);
    });

    var hash = (location.hash || "").replace(/^#/, "");
    mostrarEstado(hash || "1", true);
  });
})();
