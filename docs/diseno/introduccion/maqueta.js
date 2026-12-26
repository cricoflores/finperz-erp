// Maqueta estática · ficha #415: introducción nueva de finperz.
// Solo HTML, CSS y JS sin dependencias. Los datos son inventados y nada sale del navegador.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  var NOTAS = {
    "1": "Primer paso: una pregunta por vez y nada marcado de entrada. Persona y empresa van en libros separados; al marcar «mis finanzas personales» se activa tu plan de cuentas personal, con sus propias cuentas.",
    "2": "Tu empresa activa su plan de cuentas aparte del personal. Con Monotributo no se crean cuentas de IVA y se puede ajustar si cambia. La app recomienda y no obliga a una estructura fiscal.",
    "3": "Cómo cobrás sin nada marcado: los medios reales de cobro y las apps de delivery de la app. Ninguna opción viene activada de antes, por eso las preguntas de Mercado Pago todavía no aparecen. Marcá Mercado Pago para verlas aparecer; «Seguir» lleva al estado 4 para ver el mismo paso con Mercado Pago marcado y «Saltear» pasa a Bancos.",
    "4": "Mercado Pago marcado: solo ahora aparecen sus preguntas, una por vez en las pestañas. Si se desmarca Mercado Pago, las preguntas desaparecen y su bloque no se activa. Las opciones de cobro y delivery son las reales de la app (sin Glovo).",
    "5": "Bancos: Banco Galicia (con importador previsto) y «Otro banco» con un nombre inventado se activan igual. La lista muestra bancos reales del catálogo de la app y se puede buscar; si no está, se agrega con «Otro banco».",
    "6": "Propinas con cuatro preguntas simples, una por vez en las pestañas: ¿recibís?, ¿por qué medio?, ¿en efectivo?, ¿pasan por la caja? Nada viene marcado de entrada. Las respuestas del resumen son un ejemplo para mostrar el bloque activo.",
    "7": "Resumen de lo que se activa, con «Cambiar» por bloque. Muestra los dos libros separados, el plan sin IVA para Monotributo, los bancos con o sin importador, las preguntas de Mercado Pago y las propinas. Todo se puede cambiar antes de abrir el Inicio.",
    "8": "Inicio con primeros pasos armados según lo contestado: primer día, cuentas separadas, movimientos e importadores, y propinas. Los datos son inventados; lo que todavía no está conectado en la app se marca como próximo cuando corresponde."
  };

  var vistaActual = "1";
  var temporizadorAviso = null;

  function todos(selector, raiz) {
    return Array.prototype.slice.call((raiz || document).querySelectorAll(selector));
  }

  function temaActual() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function temaInicial() {
    var params = new URLSearchParams(location.search);
    var q = params.get("tema");
    if (q === "oscuro" || q === "dark") return "dark";
    if (q === "claro" || q === "light") return "light";
    try {
      var guardado = localStorage.getItem(CLAVE_TEMA);
      if (guardado === "dark" || guardado === "light") return guardado;
    } catch (e) {}
    return "light";
  }

  function pintarTema(boton) {
    if (!boton) return;
    var oscuro = temaActual() === "dark";
    boton.innerHTML = oscuro ? SOL : LUNA;
    boton.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    boton.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
  }

  function alternarTema() {
    var nuevo = temaActual() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nuevo);
    try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
    pintarTema(document.querySelector(".tema"));
  }

  function normalizar(texto) {
    return String(texto || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  function avisar(texto) {
    var el = document.getElementById("aviso-maqueta");
    if (!el) return;
    el.textContent = texto;
    el.hidden = false;
    if (temporizadorAviso) clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(function () { el.hidden = true; }, 3400);
  }

  function vistaDe(n) {
    return document.querySelector('.vista[data-vista="' + n + '"]');
  }

  function actualizarMp(vista) {
    if (!vista) return;
    var bloque = vista.querySelector(".bloque-mp");
    if (!bloque) return;
    var marcados = todos('input[data-mp]', vista).some(function (input) { return input.checked; });
    bloque.hidden = !marcados;
  }

  function actualizarPlanEmpresa(form2) {
    var avance = form2.querySelector('[data-plan-empresa="2"]');
    if (!avance) return;
    var tipo = form2.querySelector('input[name="tipo-2"]:checked');
    var fiscal = form2.querySelector('input[name="fiscal-2"]:checked');
    if (!tipo && !fiscal) {
      avance.textContent = "Elegí una opción y te mostramos el plan de cuentas que se activa.";
      return;
    }
    var cajaTipo = tipo ? tipo.parentElement.querySelector(".caja strong") : null;
    var cajaFiscal = fiscal ? fiscal.parentElement.querySelector(".caja strong") : null;
    var nombreTipo = cajaTipo ? cajaTipo.textContent : "tu actividad";
    var nombreFiscal = cajaFiscal ? cajaFiscal.textContent : "";
    var texto = "Se activa: plan de " + (tipo ? nombreTipo.toLowerCase() : "tu actividad");
    if (fiscal && fiscal.value === "monotributo") texto += ", sin cuentas de IVA (Monotributo)";
    else if (fiscal) texto += " · " + nombreFiscal;
    texto += ". Se puede ajustar después.";
    avance.textContent = texto;
  }

  function actualizarPersonal(vista) {
    var check = vista.querySelector("[data-personal]");
    var plan = vista.querySelector("[data-plan-personal]");
    if (check && plan) plan.hidden = !check.checked;
  }

  function activarSubtab(boton) {
    var vista = boton.closest(".vista");
    if (!vista) return;
    var id = boton.getAttribute("data-sub");
    todos('.subtab[data-sub]', vista).forEach(function (b) {
      b.setAttribute("aria-selected", b === boton ? "true" : "false");
    });
    todos(".subpregunta[data-sub-panel]", vista).forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-sub-panel") !== id;
    });
  }

  function filtrarBancos(vista, texto) {
    var consulta = normalizar(texto.trim());
    var lista = vista.querySelector("[data-bancos]");
    if (!lista) return;
    todos(".opcion", lista).forEach(function (opcion) {
      var fijo = opcion.hasAttribute("data-fijo");
      var nombre = normalizar(opcion.getAttribute("data-nombre") || "");
      opcion.hidden = !fijo && consulta !== "" && nombre.indexOf(consulta) === -1;
    });
  }

  function irA(n, opciones) {
    n = String(n);
    if (!NOTAS[n]) n = "1";
    var opts = opciones || {};
    vistaActual = n;

    todos(".vista").forEach(function (v) {
      v.hidden = v.getAttribute("data-vista") !== n;
    });
    todos('.recorrido-maqueta button[data-ir]').forEach(function (b) {
      if (b.getAttribute("data-ir") === n) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });

    var etiqueta = document.getElementById("nota-etiqueta");
    if (etiqueta) etiqueta.textContent = "Nota de maqueta · Estado " + n;
    var nota = document.getElementById("nota-estado");
    if (nota) nota.textContent = NOTAS[n];

    var vista = vistaDe(n);
    if (vista) {
      actualizarMp(vista);
      actualizarPersonal(vista);
      if (n === "2") actualizarPlanEmpresa(vista.querySelector('[data-form="2"]'));
    }

    if (!opts.sinHash) {
      var destino = location.pathname + location.search + "#" + n;
      try {
        if (opts.push) history.pushState(null, "", destino);
        else history.replaceState(null, "", destino);
      } catch (e) {
        try { location.hash = n; } catch (e2) {}
      }
    }
    if (!opts.sinScroll) window.scrollTo(0, 0);
    document.body.setAttribute("data-vista-actual", n);
  }

  function init() {
    document.documentElement.setAttribute("data-theme", temaInicial());
    var botonTema = document.querySelector(".tema");
    pintarTema(botonTema);
    if (botonTema) botonTema.addEventListener("click", alternarTema);

    // Navegación entre estados.
    document.addEventListener("click", function (evento) {
      var ir = evento.target.closest("[data-ir]");
      if (ir) {
        evento.preventDefault();
        irA(ir.getAttribute("data-ir"), { push: true });
        return;
      }
      var subtab = evento.target.closest(".subtab[data-sub]");
      if (subtab) {
        activarSubtab(subtab);
        return;
      }
      var enApp = evento.target.closest("[data-en-app]");
      if (enApp) {
        avisar(enApp.getAttribute("data-en-app"));
        var menu = document.getElementById("menu-inicio");
        var btnMenu = document.querySelector(".menu-boton");
        if (menu && btnMenu && window.matchMedia("(max-width: 920px)").matches) {
          menu.removeAttribute("data-abierto");
          btnMenu.setAttribute("aria-expanded", "false");
        }
      }
    });

    // Subpestañas: flechas del teclado.
    document.addEventListener("keydown", function (evento) {
      var subtab = evento.target.closest && evento.target.closest(".subtab[data-sub]");
      if (subtab && (evento.key === "ArrowRight" || evento.key === "ArrowLeft")) {
        var lista = todos(".subtab[data-sub]", subtab.closest(".subtabs"));
        var indice = lista.indexOf(subtab);
        var siguiente = evento.key === "ArrowRight" ? (indice + 1) % lista.length : (indice - 1 + lista.length) % lista.length;
        evento.preventDefault();
        activarSubtab(lista[siguiente]);
        lista[siguiente].focus();
      }
      if (evento.key === "Escape") {
        var menuAbierto = document.getElementById("menu-inicio");
        var btn = document.querySelector(".menu-boton");
        if (menuAbierto && btn && menuAbierto.getAttribute("data-abierto") === "true") {
          menuAbierto.removeAttribute("data-abierto");
          btn.setAttribute("aria-expanded", "false");
          btn.focus();
        }
      }
    });

    // Casillas y radios con comportamiento condicional.
    document.addEventListener("change", function (evento) {
      var input = evento.target;
      var vista = input.closest && input.closest(".vista");
      if (!vista) return;
      if (input.matches("input[data-mp]")) {
        actualizarMp(vista);
        return;
      }
      if (input.matches("input[data-personal]")) {
        actualizarPersonal(vista);
        return;
      }
      if (input.matches('input[name="tipo-2"], input[name="fiscal-2"]')) {
        actualizarPlanEmpresa(vista.querySelector('[data-form="2"]'));
        return;
      }
      if (input.matches("input[data-otro-banco]")) {
        var campo = vista.querySelector("[data-otro-campo]");
        if (campo) campo.hidden = !input.checked;
        return;
      }
      if (input.matches('[data-buscar-banco]')) {
        filtrarBancos(vista, input.value);
      }
    });

    document.addEventListener("input", function (evento) {
      var input = evento.target;
      if (input.matches && input.matches("[data-buscar-banco]")) {
        filtrarBancos(input.closest(".vista"), input.value);
      }
    });

    // Menú de Inicio en pantallas chicas.
    var botonMenu = document.querySelector(".menu-boton");
    var menuInicio = document.getElementById("menu-inicio");
    if (botonMenu && menuInicio) {
      botonMenu.addEventListener("click", function () {
        var abierto = menuInicio.getAttribute("data-abierto") === "true";
        if (abierto) {
          menuInicio.removeAttribute("data-abierto");
          botonMenu.setAttribute("aria-expanded", "false");
        } else {
          menuInicio.setAttribute("data-abierto", "true");
          botonMenu.setAttribute("aria-expanded", "true");
        }
      });
    }

    // Hash y botón atrás.
    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual && NOTAS[h]) irA(h, { sinHash: true });
    });
    window.addEventListener("popstate", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual && NOTAS[h]) irA(h, { sinHash: true });
    });

    var inicial = (location.hash || "").replace(/^#/, "");
    irA(NOTAS[inicial] ? inicial : "1", { sinHash: true });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
