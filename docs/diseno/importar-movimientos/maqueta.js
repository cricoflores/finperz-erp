// Maqueta · Importar movimientos desde una planilla · finperz.
// Solo tema claro/oscuro, recorrido entre estados y ayudas de pantalla.
// No lee archivos, no guarda datos y no usa la red: todo es inventado.
(function () {
  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  var PENDIENTES_BANDEJA = "6";

  function todos(selector) {
    return Array.prototype.slice.call(document.querySelectorAll(selector));
  }

  function temaActual() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t === "light" || t === "dark") return t;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function pintarTema(btn) {
    var oscuro = temaActual() === "dark";
    btn.innerHTML = oscuro ? SOL : LUNA;
    btn.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    btn.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
  }

  function esImportacion(id) {
    return id === "1" || id === "2" || id === "3" || id === "4";
  }

  function cerrarMenu() {
    var nav = document.getElementById("menu-nav-principal");
    var boton = document.querySelector(".menu-lateral-boton");
    if (nav) nav.removeAttribute("data-abierto");
    if (boton) boton.setAttribute("aria-expanded", "false");
  }

  function cerrarSelector() {
    var cont = document.querySelector(".selector-empresa");
    var boton = document.querySelector(".selector-actual");
    var lista = document.getElementById("selector-lista-empresas");
    if (cont) cont.setAttribute("data-abierto", "false");
    if (boton) boton.setAttribute("aria-expanded", "false");
    if (lista) lista.hidden = true;
  }

  function mostrarEstado(id) {
    var vistas = todos(".vista");
    var existe = vistas.some(function (v) { return v.getAttribute("data-vista") === id; });
    if (!existe) return;
    vistas.forEach(function (v) {
      v.hidden = v.getAttribute("data-vista") !== id;
    });

    todos(".recorrido-maqueta [data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === id) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });

    todos(".menu-nav [data-menu]").forEach(function (b) {
      var menu = b.getAttribute("data-menu");
      var activo = menu === id || (menu === "importar" && esImportacion(id));
      if (activo) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });

    var num = document.getElementById("menu-bandeja-num");
    var bandeja = document.getElementById("menu-bandeja");
    var hayLote = id === "4" || id === "5";
    if (num) {
      num.hidden = !hayLote;
      num.textContent = hayLote ? PENDIENTES_BANDEJA : "0";
    }
    if (bandeja) {
      bandeja.setAttribute("aria-label", hayLote ? "Bandeja, " + PENDIENTES_BANDEJA + " pendientes" : "Bandeja");
    }

    cerrarMenu();
    cerrarSelector();
    window.scrollTo(0, 0);
  }

  document.addEventListener("DOMContentLoaded", function () {
    // ---- Tema claro / oscuro ----
    var btnTema = document.querySelector(".tema");
    if (btnTema) {
      var guardado = null;
      try { guardado = localStorage.getItem(CLAVE_TEMA); } catch (e) {}
      if (guardado === "light" || guardado === "dark") {
        document.documentElement.setAttribute("data-theme", guardado);
      }
      pintarTema(btnTema);
      btnTema.addEventListener("click", function () {
        var nuevo = temaActual() === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", nuevo);
        try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
        pintarTema(btnTema);
      });
    }

    // ---- Enlaces de ejemplo: no saltar al principio de la página ----
    todos('a[href="#"]').forEach(function (a) {
      a.addEventListener("click", function (evento) { evento.preventDefault(); });
    });

    // ---- Recorrido entre estados ----
    todos("[data-ir]").forEach(function (el) {
      el.addEventListener("click", function (evento) {
        evento.preventDefault();
        mostrarEstado(el.getAttribute("data-ir"));
      });
    });

    // ---- Menú lateral y selector de empresas ----
    todos(".menu-nav [data-menu]").forEach(function (el) {
      el.addEventListener("click", function (evento) {
        evento.preventDefault();
        var menu = el.getAttribute("data-menu");
        if (menu === "inicio") mostrarEstado("inicio");
        else if (menu === "5") mostrarEstado("5");
        else mostrarEstado("1");
      });
    });

    var botonMenu = document.querySelector(".menu-lateral-boton");
    var menuNav = document.getElementById("menu-nav-principal");
    if (botonMenu && menuNav) {
      botonMenu.addEventListener("click", function () {
        var abierto = menuNav.getAttribute("data-abierto") === "true";
        if (abierto) menuNav.removeAttribute("data-abierto");
        else menuNav.setAttribute("data-abierto", "true");
        botonMenu.setAttribute("aria-expanded", abierto ? "false" : "true");
      });
    }

    var botonSelector = document.querySelector(".selector-actual");
    var listaEmpresas = document.getElementById("selector-lista-empresas");
    var contSelector = document.querySelector(".selector-empresa");
    if (botonSelector && listaEmpresas) {
      botonSelector.addEventListener("click", function () {
        var abierto = !listaEmpresas.hidden;
        if (abierto) cerrarSelector();
        else {
          listaEmpresas.hidden = false;
          if (contSelector) contSelector.setAttribute("data-abierto", "true");
          botonSelector.setAttribute("aria-expanded", "true");
        }
      });
      document.addEventListener("click", function (evento) {
        if (contSelector && !contSelector.contains(evento.target)) cerrarSelector();
      });
      todos(".selector-opcion").forEach(function (b) {
        b.addEventListener("click", function () { cerrarSelector(); });
      });
    }

    var toggleTenencias = document.querySelector(".menu-toggle");
    var subTenencias = document.getElementById("sub-tenencias");
    if (toggleTenencias && subTenencias) {
      toggleTenencias.addEventListener("click", function () {
        var abierto = toggleTenencias.getAttribute("aria-expanded") === "true";
        toggleTenencias.setAttribute("aria-expanded", abierto ? "false" : "true");
        subTenencias.hidden = abierto;
      });
    }

    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") {
        cerrarMenu();
        cerrarSelector();
      }
    });

    // ---- Estado 1: archivo elegido o arrastrado (solo se muestra el nombre) ----
    var zona = document.getElementById("zona-subida");
    var archivo = document.getElementById("archivo-movs");
    var elegido = document.getElementById("archivo-elegido");
    var accionesSubida = document.getElementById("acciones-subida");
    function mostrarArchivo(nombre) {
      if (!nombre || !elegido || !accionesSubida) return;
      elegido.textContent = "Archivo elegido: " + nombre;
      elegido.hidden = false;
      accionesSubida.hidden = false;
    }
    if (archivo) {
      archivo.addEventListener("change", function () {
        var f = archivo.files && archivo.files[0];
        if (f) mostrarArchivo(f.name);
      });
    }
    if (zona) {
      ["dragenter", "dragover", "drop"].forEach(function (ev) {
        zona.addEventListener(ev, function (evento) { evento.preventDefault(); });
      });
      zona.addEventListener("drop", function (evento) {
        var f = evento.dataTransfer && evento.dataTransfer.files && evento.dataTransfer.files[0];
        if (f) mostrarArchivo(f.name);
      });
    }

    // ---- Estado 2: qué columna es cada dato ----
    var selects = todos(".campo-mapeo select");
    var avisoMapa = document.getElementById("mapeo-aviso");
    var verPreview = document.getElementById("ver-preview");
    function pintarMapeo() {
      var rolPorColumna = {};
      var usadas = {};
      var problema = "";
      selects.forEach(function (s) {
        var rol = s.getAttribute("data-rol");
        var col = s.value;
        if (!col) {
          problema = problema || "Elegí una columna para cada dato.";
        } else if (usadas[col]) {
          problema = problema || "Cada columna se usa una sola vez. Revisá que no hayas elegido la misma en dos datos.";
        } else {
          usadas[col] = true;
          rolPorColumna[col] = rol;
        }
      });

      todos(".marca-col").forEach(function (marca) {
        var col = marca.id.replace("marca-", "");
        marca.textContent = rolPorColumna[col] || "";
      });
      todos("[data-columna]").forEach(function (td) {
        var col = td.getAttribute("data-columna");
        var rol = rolPorColumna[col];
        td.setAttribute("data-etiqueta", rol ? col + " · " + rol : col);
      });

      if (avisoMapa) {
        avisoMapa.hidden = !problema;
        avisoMapa.textContent = problema;
      }
      if (verPreview) verPreview.disabled = Boolean(problema);
    }
    selects.forEach(function (s) { s.addEventListener("change", pintarMapeo); });
    pintarMapeo();

    // ---- Vista previa: una fila repetida se puede incluir igual ----
    todos(".incluir-igual").forEach(function (boton) {
      boton.addEventListener("click", function () {
        var incluida = boton.getAttribute("aria-pressed") === "true";
        boton.setAttribute("aria-pressed", incluida ? "false" : "true");
        boton.textContent = incluida ? "Incluir igual" : "Se incluye igual";
        var fila = boton.closest("tr");
        if (fila) fila.classList.toggle("fila-incluida", !incluida);
      });
    });

    // ---- Bandeja: el botón cuenta solo las filas que ya tienen cuenta contable ----
    var cuentasContables = todos(".cuenta-contable");
    var confirmarLote = document.getElementById("confirmar-lote");
    var loteCantidad = document.getElementById("lote-cantidad");
    function pintarBandeja() {
      var conCuenta = cuentasContables.filter(function (s) { return s.value !== ""; }).length;
      var sinCuenta = cuentasContables.length - conCuenta;
      if (confirmarLote) {
        confirmarLote.textContent = conCuenta === 1
          ? "Confirmar 1 con cuenta"
          : "Confirmar los " + conCuenta + " con cuenta";
        confirmarLote.disabled = conCuenta === 0;
      }
      if (loteCantidad) loteCantidad.textContent = conCuenta + " con cuenta · " + sinCuenta + " sin asignar";
    }
    cuentasContables.forEach(function (s) { s.addEventListener("change", pintarBandeja); });
    pintarBandeja();
  });
})();
