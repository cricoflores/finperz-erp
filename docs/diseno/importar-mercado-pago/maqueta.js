// Maqueta · Importar extractos de Mercado Pago en dos pasos · finperz.
// Solo tema, menú real, recorrido entre 12 estados, cuenta de ejemplo, la
// ayuda visual de la zona de subida y la previa de las opciones de resolver.
// No lee archivos ni guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  var EMBEBIDO = false;
  try { EMBEBIDO = window.self !== window.top; } catch (e) { EMBEBIDO = true; }

  // Menú de apps/web/app/menu-catalogo.ts con los cambios pedidos en #305 y #334:
  // «Plan de cuentas» pasa a Configuración en el lugar de «Nueva cuenta», «Nueva cuenta» sale
  // y «Medios de pago» pasa a llamarse «Configuración de Fudo».
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { tipo: "item", clave: "inicio", etiqueta: "Inicio", icono: "inicio", vista: "1" },
      { tipo: "item", clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja", vista: "11" }
    ] },
    { id: "mapa", titulo: "Mapa de movimientos", nodos: [
      { tipo: "item", etiqueta: "El resumen con los movimientos posibles", icono: "resumen", proximo: true }
    ] },
    { id: "finanzas", titulo: "Finanzas", nodos: [
      { tipo: "grupo", id: "tenencias", etiqueta: "Mis tenencias", icono: "tenencias", hijos: [
        { etiqueta: "Cajas", proximo: true }, { etiqueta: "Bancos", proximo: true },
        { etiqueta: "Plataformas de cobro", proximo: true }, { etiqueta: "Plataformas de venta", proximo: true },
        { etiqueta: "Deliverys", proximo: true }, { etiqueta: "Cheques propios", proximo: true },
        { etiqueta: "Cheques de terceros", proximo: true }
      ] },
      { tipo: "item", etiqueta: "Compras", icono: "compras", proximo: true },
      { tipo: "item", etiqueta: "Arqueos de caja", icono: "arqueos", nota: "Arqueos de caja" },
      { tipo: "item", etiqueta: "Movimientos financieros varios", icono: "varios", proximo: true }
    ] },
    { id: "ventas", titulo: "Ventas", nodos: [
      { tipo: "item", etiqueta: "Punto de venta (POS)", icono: "ventas", proximo: true }
    ] },
    { id: "productos", titulo: "Productos", nodos: [
      { tipo: "grupo", id: "productos", etiqueta: "Mis productos", icono: "productos", hijos: [
        { etiqueta: "De reventa", proximo: true }, { etiqueta: "De fabricación propia", proximo: true }
      ] }
    ] },
    { id: "contabilidad", titulo: "Contabilidad y reportes", nodos: [
      { tipo: "item", etiqueta: "Libro diario", icono: "movimientos", nota: "Libro diario" },
      { tipo: "item", etiqueta: "Libro mayor", icono: "mayor", nota: "Libro mayor" },
      { tipo: "item", etiqueta: "Resultado", icono: "resultado", nota: "Resultado" },
      { tipo: "item", etiqueta: "Cierre del mes", icono: "cierre", nota: "Cierre del mes" }
    ] },
    { id: "importadores", titulo: "Importadores", descripcion: "Subir un archivo a mano", nodos: [
      { tipo: "grupo", id: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", hijos: [
        { tipo: "item", etiqueta: "Fudo", nota: "Importar Fudo" }
      ] },
      { tipo: "item", etiqueta: "Movimientos desde planilla", icono: "importar", nota: "Movimientos desde planilla" },
      { tipo: "item", clave: "imp-bancos", etiqueta: "Bancos y billeteras", icono: "banco", vista: "bancos" }
    ] },
    { id: "conectores", titulo: "Conectores", descripcion: "Conexiones automáticas con clave",
      aviso: "Todavía sin conexiones automáticas · llega en R2", nodos: [
        { tipo: "item", etiqueta: "Inteligencia artificial", icono: "ia", proximo: true }
      ] },
    { id: "agentes", sinTituloMenu: true, nodos: [
      { tipo: "item", etiqueta: "Agentes", icono: "agentes", proximo: true }
    ] },
    { id: "configuracion", titulo: "Configuración", fija: true, nodos: [
      { tipo: "item", etiqueta: "Configuración de Fudo", icono: "medios", nota: "Configuración de Fudo" },
      { tipo: "item", etiqueta: "Plan de cuentas", icono: "cuentas", nota: "Plan de cuentas" },
      { tipo: "item", etiqueta: "Sucursales y turnos", icono: "sucursales", nota: "Sucursales y turnos" },
      { tipo: "item", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú" }
    ] }
  ];

  var VISTAS_BANCOS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "12"];
  var abiertos = {};
  var vistaActual = "1";
  var cuentaSeleccionada = "a";
  var cuenta2Elegida = null;
  var archivo2Elegido = false;
  var paso7DesdePaso1 = false;
  var relojNota = null;

  function todos(selector) {
    return Array.prototype.slice.call(document.querySelectorAll(selector));
  }
  function esc(texto) {
    return String(texto == null ? "" : texto).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function icono(nombre, clase) {
    if (!nombre) return "";
    return '<svg class="' + (clase || "ico") + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + esc(nombre) + '"/></svg>';
  }
  function nota(texto) {
    var n = document.getElementById("nota-maqueta");
    if (!n) return;
    n.textContent = texto || "";
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 4500);
  }

  // ---------- Tema ----------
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

  // ---------- Menú ----------
  function itemHtml(nodo, sub) {
    var claseBase = sub ? "menu-subitem" : "menu-item";
    var marcaProximo = nodo.proximo ? ' <span class="menu-proximo-marca" aria-hidden="true">Próximo</span><span class="sr">, no disponible todavía</span>' : "";
    if (nodo.proximo) {
      return '<span class="' + claseBase + ' menu-proximo" data-proximo="true">' +
        (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span>" + marcaProximo + "</span>";
    }
    if (nodo.vista) {
      var destino = nodo.vista === "bancos" ? "2" : nodo.vista;
      var activo = nodo.vista === "bancos"
        ? VISTAS_BANCOS.indexOf(vistaActual) !== -1
        : vistaActual === nodo.vista;
      var etiqueta = nodo.ariaLabel || nodo.etiqueta;
      return '<a class="' + claseBase + '" href="#' + esc(destino) + '" data-ir="' + esc(destino) + '" aria-label="' + esc(etiqueta) + '"' +
        (activo ? ' aria-current="page"' : "") + ">" + (sub ? "" : icono(nodo.icono)) +
        "<span>" + esc(nodo.etiqueta) + "</span></a>";
    }
    return '<a class="' + claseBase + '" href="#" data-en-app="' + esc(nodo.nota || nodo.etiqueta) + '">' +
      (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span></a>";
  }

  function grupoHtml(grupo) {
    var abierto = !!abiertos[grupo.id];
    var hijos = (grupo.hijos || []).map(function (h) { return "<li>" + itemHtml(h, true) + "</li>"; }).join("");
    return "<li>" +
      '<button type="button" class="menu-item menu-toggle" data-grupo="' + esc(grupo.id) + '" aria-expanded="' + (abierto ? "true" : "false") + '" aria-controls="sub-' + esc(grupo.id) + '">' +
      icono(grupo.icono) + "<span>" + esc(grupo.etiqueta) + "</span>" +
      '<svg class="ico ico-chebron" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chebron"/></svg>' +
      "</button>" +
      '<ul class="menu-subnivel" id="sub-' + esc(grupo.id) + '"' + (abierto ? "" : " hidden") + ">" + hijos + "</ul>" +
      "</li>";
  }

  function nodoHtml(nodo) {
    if (nodo.tipo === "grupo") return grupoHtml(nodo);
    return "<li>" + itemHtml(nodo, false) + "</li>";
  }

  function renderMenu() {
    var nav = document.getElementById("menu-nav-principal");
    if (!nav) return;
    nav.innerHTML = MENU.map(function (seccion) {
      var cabecera = "";
      if (seccion.titulo && !seccion.sinTituloMenu) {
        cabecera = '<div class="menu-grupo-cab"><h2 class="menu-grupo-titulo">' + esc(seccion.titulo) + "</h2>" +
          (seccion.descripcion ? '<p class="menu-grupo-desc">' + esc(seccion.descripcion) + "</p>" : "") + "</div>";
      }
      return '<section class="menu-grupo" data-seccion="' + esc(seccion.id) + '">' + cabecera +
        (seccion.aviso ? '<p class="menu-aviso">' + esc(seccion.aviso) + "</p>" : "") +
        '<ul class="menu-lista">' + (seccion.nodos || []).map(nodoHtml).join("") + "</ul></section>";
    }).join("");
  }

  // ---------- Navegación y estados ----------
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
  function normalizarEstado(id) {
    var valor = String(id || "");
    if (valor === "inicio") return "1";
    if (valor === "bandeja") return "11";
    return valor;
  }
  function actualizarCuenta() {
    todos("[data-solo-cuenta]").forEach(function (el) {
      el.hidden = el.getAttribute("data-solo-cuenta") !== cuentaSeleccionada;
    });
    todos('input[name="cuenta-mp"]').forEach(function (radio) {
      radio.checked = radio.value === cuentaSeleccionada;
    });
  }
  function actualizarImportar2() {
    var boton = document.getElementById("importar-2");
    if (!boton) return;
    boton.disabled = !(cuenta2Elegida && archivo2Elegido);
  }
  function actualizarIframe() {
    var iframe = document.getElementById("marco-celular");
    if (!iframe) return;
    var tema = temaActual() === "dark" ? "oscuro" : "claro";
    var destino = "index.html?tema=" + tema + "&cuenta=" + cuentaSeleccionada + "#8";
    if (iframe.getAttribute("src") !== destino) iframe.setAttribute("src", destino);
  }
  function actualizarPaso7() {
    var li = document.getElementById("paso7-movimientos");
    var marca = document.getElementById("paso7-movimientos-marca");
    if (!li) return;
    li.classList.toggle("hecho", paso7DesdePaso1);
    if (marca) marca.hidden = !paso7DesdePaso1;
  }
  function mostrarEstado(id, inicial) {
    id = normalizarEstado(id);
    var existe = todos(".vista").some(function (v) { return v.getAttribute("data-vista") === id; });
    if (!existe) id = "1";
    vistaActual = id;
    todos(".vista").forEach(function (v) {
      v.hidden = v.getAttribute("data-vista") !== id;
    });
    todos(".recorrido-maqueta [data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === id) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
    actualizarCuenta();
    actualizarImportar2();
    actualizarPaso7();
    renderMenu();
    cerrarMenu();
    cerrarSelector();
    if (id === "12") actualizarIframe();
    if (!inicial) {
      window.scrollTo(0, 0);
      var titulo = document.querySelector('.vista[data-vista="' + id + '"] .pantalla-titulo');
      if (titulo) {
        titulo.setAttribute("tabindex", "-1");
        titulo.focus({ preventScroll: true });
      }
    }
    try { history.replaceState(null, "", "#" + id); } catch (e) {}
  }

  // ---------- Archivo elegido (solo visual) ----------
  function mostrarArchivo(input, nombre) {
    if (!input || !nombre) return;
    var n = input.getAttribute("data-subida");
    var elegido = document.getElementById("archivo-" + n);
    if (elegido) {
      elegido.textContent = "Archivo elegido: " + nombre;
      elegido.hidden = false;
    }
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (EMBEBIDO) document.documentElement.classList.add("embed");

    // Tema
    var btnTema = document.querySelector(".tema");
    document.documentElement.setAttribute("data-theme", temaInicial());
    pintarTema(btnTema);
    if (btnTema) {
      btnTema.addEventListener("click", function () {
        var nuevo = temaActual() === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", nuevo);
        try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
        pintarTema(btnTema);
        if (vistaActual === "12") actualizarIframe();
      });
    }

    // Clics: recorrido, enlaces sin pantalla y grupos del menú
    document.addEventListener("click", function (evento) {
      var ir = evento.target.closest ? evento.target.closest("[data-ir]") : null;
      if (ir) {
        evento.preventDefault();
        var elegir = ir.getAttribute("data-elegir");
        if (elegir === "a" || elegir === "b") {
          cuentaSeleccionada = elegir;
        } else if (ir.closest(".recorrido-maqueta") || ir.closest(".menu-nav") || ir.closest(".marca")) {
          cuentaSeleccionada = "a";
        }
        var destino = ir.getAttribute("data-ir");
        if (destino === "2") {
          if (elegir === "a" || elegir === "b") {
            cuenta2Elegida = elegir;
            var radio2 = document.querySelector('input[name="cuenta-mp-2"][value="' + elegir + '"]');
            if (radio2) radio2.checked = true;
          } else if (ir.closest(".recorrido-maqueta") || ir.closest(".menu-nav") || ir.closest(".marca")) {
            cuenta2Elegida = null;
            archivo2Elegido = false;
            todos('input[name="cuenta-mp-2"]').forEach(function (r) { r.checked = false; });
            var input2 = document.querySelector('section.vista[data-vista="2"] input[type="file"]');
            if (input2) input2.value = "";
            var archivo2 = document.getElementById("archivo-2");
            if (archivo2) { archivo2.textContent = ""; archivo2.hidden = true; }
          }
          actualizarImportar2();
        }
        if (destino === "7") {
          paso7DesdePaso1 = ir.hasAttribute("data-desde-paso1");
        }
        mostrarEstado(destino);
        return;
      }
      var grupo = evento.target.closest ? evento.target.closest("[data-grupo]") : null;
      if (grupo) {
        evento.preventDefault();
        var id = grupo.getAttribute("data-grupo");
        abiertos[id] = !abiertos[id];
        renderMenu();
        var deNuevo = document.querySelector('[data-grupo="' + id + '"]');
        if (deNuevo) deNuevo.focus();
        return;
      }
      var ejemplo = evento.target.closest ? evento.target.closest("[data-ejemplo]") : null;
      if (ejemplo) {
        evento.preventDefault();
        archivo2Elegido = true;
        var inputEjemplo = document.querySelector('section.vista[data-vista="2"] input[type="file"]');
        mostrarArchivo(inputEjemplo, ejemplo.getAttribute("data-ejemplo"));
        actualizarImportar2();
        return;
      }
      var noop = evento.target.closest ? evento.target.closest("[data-en-app]") : null;
      if (noop) {
        evento.preventDefault();
        nota("En la app, " + noop.getAttribute("data-en-app") + ".");
      }
    });

    // Cuenta elegida en el paso 1 (estado 2): sin cuenta ni archivo no se puede importar
    todos('input[name="cuenta-mp-2"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        cuenta2Elegida = radio.value;
        cuentaSeleccionada = radio.value;
        archivo2Elegido = false;
        var inputCuenta = document.querySelector('section.vista[data-vista="2"] input[type="file"]');
        if (inputCuenta) inputCuenta.value = "";
        var archivoCuenta = document.getElementById("archivo-2");
        if (archivoCuenta) { archivoCuenta.textContent = ""; archivoCuenta.hidden = true; }
        actualizarCuenta();
        actualizarImportar2();
      });
    });
    todos('input[name="cuenta-mp"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        cuentaSeleccionada = radio.value;
        actualizarCuenta();
      });
    });

    // Menú móvil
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

    // Selector de empresa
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

    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") {
        cerrarMenu();
        cerrarSelector();
      }
    });

    // Zona de subida: solo muestra el nombre del archivo elegido
    todos('input[type="file"][data-subida]').forEach(function (input) {
      input.addEventListener("change", function () {
        var f = input.files && input.files[0];
        if (f) {
          mostrarArchivo(input, f.name);
          if (input.getAttribute("data-subida") === "2") {
            archivo2Elegido = true;
            actualizarImportar2();
          }
        }
      });
      var zona = input.closest(".zona-subida");
      if (zona) {
        ["dragenter", "dragover", "drop"].forEach(function (ev) {
          zona.addEventListener(ev, function (evento) { evento.preventDefault(); });
        });
        zona.addEventListener("drop", function (evento) {
          var f = evento.dataTransfer && evento.dataTransfer.files && evento.dataTransfer.files[0];
          if (f) {
            mostrarArchivo(input, f.name);
            if (input.getAttribute("data-subida") === "2") {
              archivo2Elegido = true;
              actualizarImportar2();
            }
          }
        });
      }
    });

    // Resolver: sin opción premarcada; muestra qué se registra y pide
    // cliente o medio antes de habilitar la confirmación.
    function actualizarResolver(panel) {
      if (!panel) return;
      var elegido = panel.querySelector('.resolver-opciones input[type="radio"]:checked');
      var previa = panel.querySelector(".resolver-previa-texto");
      var boton = panel.querySelector(".btn-resolver-accion");
      var resultado = panel.querySelector(".resolver-resultado");
      if (resultado) {
        resultado.hidden = true;
        resultado.textContent = "";
      }
      todos(".resolver-campo").forEach(function (caja) {
        if (panel.contains(caja)) {
          var idCaja = caja.getAttribute("data-campo-de");
          caja.hidden = !(elegido && elegido.getAttribute("data-campo") === idCaja);
        }
      });
      if (!elegido) {
        if (previa) previa.textContent = panel.getAttribute("data-previa-vacia") || "Elegí una opción para ver qué se registra.";
        if (boton) {
          boton.hidden = false;
          boton.disabled = true;
          boton.textContent = "Confirmar y registrar";
          boton.setAttribute("data-modo", "registrar");
        }
        return;
      }
      var accion = elegido.getAttribute("data-accion") || "registrar";
      var registra = elegido.getAttribute("data-registra") || "";
      if (accion === "nada") {
        if (previa) previa.textContent = registra;
        if (boton) {
          boton.hidden = true;
          boton.disabled = true;
        }
        return;
      }
      if (boton) {
        boton.hidden = false;
        boton.textContent = accion === "guardar" ? "Guardar" : "Confirmar y registrar";
        boton.setAttribute("data-modo", accion);
      }
      var campoId = elegido.getAttribute("data-campo");
      if (campoId) {
        var control = document.getElementById(campoId);
        var valor = control ? String(control.value || "").trim() : "";
        if (!valor) {
          var esLista = control && control.tagName === "SELECT";
          if (previa) previa.textContent = esLista
            ? "Elegí el medio para ver qué se registra; hace falta para confirmar."
            : "Escribí el cliente para ver qué se registra; hace falta para confirmar.";
          if (boton) boton.disabled = true;
          return;
        }
        registra = registra.replace("{valor}", valor);
      }
      if (previa) previa.textContent = registra;
      if (boton) boton.disabled = false;
    }
    todos(".resolver-opciones").forEach(function (opciones) {
      actualizarResolver(opciones.closest(".resolver-panel"));
    });
    document.addEventListener("change", function (evento) {
      var control = evento.target;
      if (!control || !control.matches) return;
      if (!control.matches('.resolver-opciones input[type="radio"], .resolver-campo .campo-control')) return;
      var panel = control.closest(".resolver-panel");
      if (panel) actualizarResolver(panel);
    });
    document.addEventListener("input", function (evento) {
      var control = evento.target;
      if (!control || !control.matches || !control.matches(".resolver-campo .campo-control")) return;
      var panel = control.closest(".resolver-panel");
      if (panel) actualizarResolver(panel);
    });
    document.addEventListener("click", function (evento) {
      var boton = evento.target.closest ? evento.target.closest(".btn-resolver-accion") : null;
      if (!boton || boton.disabled) return;
      var panel = boton.closest(".resolver-panel");
      var resultado = panel && panel.querySelector(".resolver-resultado");
      if (!resultado) return;
      var modo = boton.getAttribute("data-modo") || "registrar";
      resultado.textContent = modo === "guardar"
        ? "Listo: quedó guardado. No registra nada en el libro."
        : "Listo: quedó registrado en el libro.";
      resultado.hidden = false;
    });

    // Lote: confirmar todo el alcance solo se habilita al marcar la casilla
    var casillaAlcance = document.getElementById("alcance-lote");
    var botonAlcance = document.getElementById("confirmar-alcance");
    if (casillaAlcance && botonAlcance) {
      var actualizarAlcance = function () { botonAlcance.disabled = !casillaAlcance.checked; };
      casillaAlcance.addEventListener("change", actualizarAlcance);
      actualizarAlcance();
    }

    window.addEventListener("hashchange", function () {
      var h = normalizarEstado((location.hash || "").replace(/^#/, ""));
      if (h && h !== vistaActual) {
        if (h === "7") paso7DesdePaso1 = false;
        mostrarEstado(h);
      }
    });

    var cuentaUrl = new URLSearchParams(location.search).get("cuenta");
    if (cuentaUrl === "a" || cuentaUrl === "b") {
      cuentaSeleccionada = cuentaUrl;
      cuenta2Elegida = cuentaUrl;
      var radio2Url = document.querySelector('input[name="cuenta-mp-2"][value="' + cuentaUrl + '"]');
      if (radio2Url) radio2Url.checked = true;
    }
    actualizarImportar2();
    var hash = normalizarEstado((location.hash || "").replace(/^#/, ""));
    mostrarEstado(hash || (EMBEBIDO ? "8" : "1"), true);
  });
})();
