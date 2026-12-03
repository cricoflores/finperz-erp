// Maquetas R0 · finperz. Guarda las respuestas del cuestionario en el navegador
// para que el mapa del flujo de cobro se arme con lo que se eligió.
// Todos los datos son inventados.

var R0 = (function () {
  var CLAVE = "finperz-r0-maqueta";
  var BASE = {
    nombre: "Ana",
    personal: "si",
    personalBancos: ["Banco Norte"],
    personalBilleteras: ["Billetera Ejemplo"],
    personalInversiones: ["Fondo común Ejemplo"],
    personalTarjetas: ["Visa Banco Norte"],
    empresa: "si",
    negocio: "Café Ejemplo",
    pos: "fudo",
    bancos: ["Banco Norte", "Banco Sur"],
    billeteras: ["Billetera Ejemplo"],
    cobros: ["efectivo", "tarjeta", "qr"],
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
    return d;
  }
  function reiniciar() {
    try { localStorage.removeItem(CLAVE); } catch (e) {}
  }

  // Tema claro / oscuro
  function tema() {
    var btn = document.querySelector(".tema");
    if (!btn) return;
    var guardado = null;
    try { guardado = localStorage.getItem("finperz-tema"); } catch (e) {}
    if (guardado) document.documentElement.setAttribute("data-theme", guardado);
    btn.addEventListener("click", function () {
      var actual = document.documentElement.getAttribute("data-theme");
      if (!actual) actual = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      var nuevo = actual === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", nuevo);
      try { localStorage.setItem("finperz-tema", nuevo); } catch (e) {}
    });
  }

  // Lista editable: <div data-lista="clave"> con .chips y un form .agregar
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
        items.forEach(function (t, i) {
          var c = document.createElement("span");
          c.className = "chip";
          c.textContent = t;
          var b = document.createElement("button");
          b.type = "button";
          b.setAttribute("aria-label", "Quitar " + t);
          b.textContent = "×";
          b.addEventListener("click", function () { items.splice(i, 1); guardarLista(); });
          c.appendChild(b);
          chips.appendChild(c);
        });
        if (!items.length) {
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

  return { leer: leer, guardar: guardar, pesos: pesos };
})();
