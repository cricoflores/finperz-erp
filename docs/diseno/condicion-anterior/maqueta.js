// Maqueta · Cargar la condición anterior (#395-B) · finperz.
// Tema, carcasa de main, recorrido entre estados y formulario en memoria.
// No lee archivos ni guarda datos: todo es inventado (Café Ejemplo, septiembre de 2026).
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 14.5A8.9 8.9 0 0 1 9.5 3.2 9 9 0 1 0 20.8 14.5Z"/></svg>';

  // Menú de apps/web/app/menu-catalogo.ts (main), con la entrada nueva
  // «Inicio del libro» en Configuración. Igual que «Personalizar menú», solo la ve el dueño.
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { tipo: "item", clave: "inicio", etiqueta: "Inicio", icono: "inicio", vista: "inicio" },
      { tipo: "item", clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja", vista: "bandeja", contador: true }
    ] },
    { id: "mapa", titulo: "Mapa de movimientos", nodos: [
      { tipo: "item", clave: "resumen", etiqueta: "El resumen con los movimientos posibles", icono: "resumen", proximo: true }
    ] },
    { id: "finanzas", titulo: "Finanzas", nodos: [
      { tipo: "grupo", id: "tenencias", etiqueta: "Mis tenencias", icono: "tenencias", hijos: [
        { etiqueta: "Cajas", proximo: true }, { etiqueta: "Bancos", proximo: true },
        { etiqueta: "Plataformas de cobro", proximo: true }, { etiqueta: "Plataformas de venta", proximo: true },
        { etiqueta: "Deliverys", proximo: true }, { etiqueta: "Cheques propios", proximo: true },
        { etiqueta: "Cheques de terceros", proximo: true }
      ] },
      { tipo: "item", clave: "compras", etiqueta: "Compras", icono: "compras", proximo: true },
      { tipo: "item", clave: "arqueo", etiqueta: "Arqueos de caja", icono: "arqueo", nota: "Arqueos de caja" },
      { tipo: "item", clave: "financieros-varios", etiqueta: "Movimientos financieros varios", icono: "varios", proximo: true }
    ] },
    { id: "ventas", titulo: "Ventas", nodos: [
      { tipo: "item", clave: "pos", etiqueta: "Punto de venta (POS)", icono: "ventas", proximo: true }
    ] },
    { id: "productos", titulo: "Productos", nodos: [
      { tipo: "grupo", id: "productos", etiqueta: "Mis productos", icono: "productos", hijos: [
        { etiqueta: "De reventa", proximo: true }, { etiqueta: "De fabricación propia", proximo: true }
      ] }
    ] },
    { id: "contabilidad", titulo: "Contabilidad y reportes", nodos: [
      { tipo: "item", clave: "diario", etiqueta: "Libro diario", icono: "movimientos", nota: "Libro diario" },
      { tipo: "item", clave: "mayor", etiqueta: "Libro mayor", icono: "mayor", nota: "Libro mayor" },
      { tipo: "item", clave: "resultado", etiqueta: "Resultado", icono: "resultado", nota: "Resultado" },
      { tipo: "item", clave: "cierre", etiqueta: "Cierre del mes", icono: "cierre", nota: "Cierre del mes" }
    ] },
    { id: "importadores", titulo: "Importadores", descripcion: "Subir un archivo a mano", nodos: [
      { tipo: "grupo", id: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", hijos: [
        { tipo: "item", clave: "fudo", etiqueta: "Fudo", ariaLabel: "Importar Fudo", nota: "Importar Fudo" }
      ] },
      { tipo: "item", clave: "importar-planilla", etiqueta: "Movimientos desde planilla", icono: "importar", nota: "Movimientos desde planilla" },
      { tipo: "item", clave: "imp-bancos", etiqueta: "Bancos", icono: "banco", proximo: true }
    ] },
    { id: "conectores", titulo: "Conectores", descripcion: "Conexiones automáticas con clave",
      aviso: "Todavía sin conexiones automáticas · llega en R2", nodos: [
        { tipo: "grupo", id: "ia", clave: "ia", etiqueta: "Inteligencia artificial", icono: "ia", proximo: true,
          texto: "Todavía no hay ninguna conexión de este tipo." }
      ] },
    { id: "agentes", titulo: "Agentes", sinTituloMenu: true, nodos: [
      { tipo: "item", clave: "agentes", etiqueta: "Agentes", icono: "agentes", proximo: true }
    ] },
    { id: "configuracion", titulo: "Configuración", fija: true, nodos: [
      { tipo: "item", clave: "medios-pago", etiqueta: "Configuración de Fudo", icono: "medios", nota: "Configuración de Fudo" },
      { tipo: "item", clave: "plan-cuentas", etiqueta: "Plan de cuentas", icono: "cuentas", nota: "Plan de cuentas" },
      { tipo: "item", clave: "sucursales-turnos", etiqueta: "Sucursales y turnos", icono: "sucursales", nota: "Sucursales y turnos" },
      { tipo: "item", clave: "inicio-libro", etiqueta: "Inicio del libro", icono: "calendario", vista: "1", soloDueno: true },
      { tipo: "item", clave: "personalizar-menu", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú", soloDueno: true }
    ] }
  ];

  var VISTAS_CAMBIO = ["1", "2", "3", "4", "5", "6", "7"];
  var PENDIENTES = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0, "7": 0 };

  var abiertos = {};
  var vistaActual = "1";
  var relojNota = null;

  function todos(selector, raiz) {
    return Array.prototype.slice.call((raiz || document).querySelectorAll(selector));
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

  // ---------- Menú (mismas clases y estructura que MenuLateral de main) ----------
  function itemHtml(nodo, sub) {
    var claseBase = sub ? "menu-lateral-subitem" : "menu-lateral-item";
    if (nodo.proximo) {
      return '<span class="' + claseBase + ' menu-lateral-proximo" data-proximo="true">' +
        (sub ? "" : icono(nodo.icono)) +
        "<span>" + esc(nodo.etiqueta) + "</span>" +
        '<span class="sr">, no disponible todavía</span>' +
        '<span class="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>' +
        "</span>";
    }

    if (nodo.clave === "bandeja") {
      var n = PENDIENTES[vistaActual] || 0;
      var etiquetaBandeja = n === 1 ? "Bandeja, 1 pendiente" : "Bandeja, " + n + " pendientes";
      return '<a class="' + claseBase + '" href="#" data-en-app="Bandeja" aria-label="' + esc(etiquetaBandeja) + '">' +
        icono(nodo.icono) + "<span>Bandeja</span>" +
        (n > 0 ? '<span class="menu-lateral-num" aria-hidden="true">' + n + "</span>" : "") + "</a>";
    }

    if (nodo.clave === "inicio-libro") {
      var esCambio = VISTAS_CAMBIO.indexOf(vistaActual) !== -1;
      return '<a class="' + claseBase + '" href="#1" data-ir="1" aria-label="Inicio del libro"' +
        (esCambio ? ' aria-current="page"' : "") + ">" +
        icono(nodo.icono) + "<span>" + esc(nodo.etiqueta) + "</span></a>";
    }

    if (nodo.vista) {
      return '<a class="' + claseBase + '" href="#" data-en-app="' + esc(nodo.etiqueta) + '">' +
        icono(nodo.icono) + "<span>" + esc(nodo.etiqueta) + "</span></a>";
    }
    return '<a class="' + claseBase + '" href="#" data-en-app="' + esc(nodo.nota || nodo.etiqueta) + '">' +
      (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span></a>";
  }

  function grupoHtml(grupo) {
    var abierto = !!abiertos[grupo.id];
    var hijos = grupo.hijos || [];
    var contenido = hijos.length
      ? hijos.map(function (h) { return "<li>" + itemHtml(h, true) + "</li>"; }).join("")
      : '<li class="menu-lateral-aviso">' + esc(grupo.texto || "") + "</li>";
    return "<li>" +
      '<button type="button" class="menu-lateral-item menu-lateral-toggle' + (grupo.proximo ? " menu-lateral-proximo" : "") + '" data-grupo="' + esc(grupo.id) + '" aria-expanded="' + (abierto ? "true" : "false") + '" aria-controls="menu-lateral-' + esc(grupo.id) + '">' +
      icono(grupo.icono) + "<span>" + esc(grupo.etiqueta) + "</span>" +
      (grupo.proximo ? '<span class="sr">, no disponible todavía</span><span class="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>' : "") +
      '<svg class="menu-lateral-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>' +
      "</button>" +
      '<ul class="menu-lateral-subnivel" id="menu-lateral-' + esc(grupo.id) + '"' + (abierto ? "" : " hidden") + ">" + contenido + "</ul>" +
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
        cabecera = '<div class="menu-lateral-grupo-cab"><h2 class="menu-lateral-titulo">' + esc(seccion.titulo) + "</h2>" +
          (seccion.descripcion ? '<p class="menu-lateral-desc">' + esc(seccion.descripcion) + "</p>" : "") + "</div>";
      }
      return '<section class="menu-lateral-seccion" data-seccion="' + esc(seccion.id) + '">' + cabecera +
        (seccion.aviso ? '<p class="menu-lateral-aviso">' + esc(seccion.aviso) + "</p>" : "") +
        '<ul class="menu-lateral-lista">' + (seccion.nodos || []).map(nodoHtml).join("") + "</ul></section>";
    }).join("");
  }


  // ---------- Cierre de menú y selector ----------
  function cerrarMenu(devolverFoco) {
    var nav = document.getElementById("menu-nav-principal");
    var boton = document.querySelector(".menu-lateral-boton");
    if (!nav) return;
    var estaba = nav.getAttribute("data-abierto") === "true";
    nav.removeAttribute("data-abierto");
    if (boton) boton.setAttribute("aria-expanded", "false");
    if (estaba && devolverFoco && boton) boton.focus();
  }
  function cerrarSelector(devolverFoco) {
    var cont = document.querySelector(".selector-empresa");
    var boton = document.querySelector(".selector-actual");
    var lista = document.getElementById("selector-lista-empresas");
    var estaba = !!(lista && !lista.hidden);
    if (cont) cont.setAttribute("data-abierto", "false");
    if (boton) boton.setAttribute("aria-expanded", "false");
    if (lista) lista.hidden = true;
    if (estaba && devolverFoco && boton) boton.focus();
  }

  var CONDICIONES = {
    monotributo: "Monotributo",
    exento: "Exento",
    responsable_inscripto: "Responsable Inscripto"
  };
  var LIMITE_DESDE = Date.UTC(2026, 8, 10);
  var DIA_NUEVO = Date.UTC(2026, 8, 1);
  var ultimaSeleccion = { cond: "monotributo", cat: "B", desde: "01/03/2026" };
  var seleccionUsuario = false;

  function parsearFecha(texto) {
    var m = String(texto || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return null;
    var dia = Number(m[1]), mes = Number(m[2]), anio = Number(m[3]);
    var fecha = new Date(Date.UTC(anio, mes - 1, dia));
    if (fecha.getUTCFullYear() !== anio || fecha.getUTCMonth() !== mes - 1 || fecha.getUTCDate() !== dia) return null;
    return fecha.getTime();
  }

  function sincronizarCategoria(vista) {
    var sel = vista.querySelector("[data-condicion]");
    var campo = vista.querySelector("[data-campo-categoria]");
    if (!sel || !campo) return;
    var esMonotributo = sel.value === "monotributo";
    campo.hidden = !esMonotributo;
    var selectCat = campo.querySelector("[data-categoria]");
    if (selectCat) {
      if (esMonotributo) selectCat.setAttribute("required", "required");
      else selectCat.removeAttribute("required");
    }
  }

  function actualizarBotonSeguir() {
    var check = document.getElementById("confirmo-fiscal");
    var boton = document.getElementById("s1-seguir");
    var ayuda = document.getElementById("s1-ayuda");
    var marcado = !!(check && check.checked);
    if (boton) boton.disabled = !marcado;
    if (ayuda) ayuda.hidden = marcado;
  }
  function actualizarBotonGuardar() {
    var check = document.getElementById("confirmo-condicion");
    var boton = document.getElementById("btn-guardar-condicion");
    var ayuda = document.getElementById("s3-ayuda");
    var marcado = !!(check && check.checked);
    if (boton) boton.disabled = !marcado;
    if (ayuda) ayuda.hidden = marcado;
  }

  function actualizarResumen(cond, cat, desde) {
    ultimaSeleccion = { cond: cond, cat: cat, desde: desde };
    var nombre = CONDICIONES[cond] || cond;
    var esMono = cond === "monotributo";
    var texto = nombre + (esMono ? " · Categoría " + cat : "");
    todos('[data-resumen="condicion"]').forEach(function (el) { el.textContent = nombre; });
    todos('[data-resumen="categoria"]').forEach(function (el) { el.textContent = esMono ? cat : "—"; });
    todos("[data-fila-categoria]").forEach(function (el) { el.hidden = !esMono; });
    todos('[data-resumen="desde"]').forEach(function (el) { el.textContent = desde; });
    todos('[data-resumen="exito"]').forEach(function (el) { el.textContent = texto; });
    todos('[data-resumen="tramo-nombre"]').forEach(function (el) { el.textContent = texto; });
    todos('[data-resumen="tramo-fechas"]').forEach(function (el) { el.textContent = desde + " al 09/09/2026"; });
    var avisoStock = esMono
      ? "El stock se sigue valuando con IVA."
      : cond === "exento"
        ? "El stock al 01/09/2026 pasa a valuarse sin IVA. Revisá el total: no se cambia solo."
        : "";
    todos('[data-resumen="stock"]').forEach(function (el) { el.textContent = avisoStock; });
    todos('[data-resumen="no-cubre"]').forEach(function (el) {
      el.textContent = "Se guardó, pero tu historia todavía no cubre el 01/09/2026. Cargá la condición anterior al " + desde + ".";
    });
    todos('[data-resumen="fecha-corta"]').forEach(function (el) { el.textContent = desde; });
  }

  function actualizarResumenSaldos() {
    var out = document.getElementById("saldos-resumen");
    if (!out) return;
    var valores = {};
    todos('.vista[data-vista="1"] [data-saldo]').forEach(function (input) {
      valores[input.getAttribute("data-saldo")] = input.value;
    });
    out.textContent = "Tus saldos cargados quedan como están: Caja $ " + valores.caja +
      " · Banco $ " + valores.banco + " · Proveedores $ " + valores.proveedores +
      " · Tarjetas $ " + valores.tarjetas + ".";
  }

  function mostrarEstado(id, inicial) {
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
    renderMenu();
    cerrarMenu(false);
    cerrarSelector(false);
    if (id === "1") {
      var check1 = document.getElementById("confirmo-fiscal");
      if (check1) check1.checked = false;
      actualizarBotonSeguir();
    }
    if (id === "3") {
      var check3 = document.getElementById("confirmo-condicion");
      if (check3) check3.checked = false;
      actualizarBotonGuardar();
    }
    if (id === "4" || (id === "5" && seleccionUsuario)) actualizarResumen(ultimaSeleccion.cond, ultimaSeleccion.cat, ultimaSeleccion.desde);
    if (!inicial) window.scrollTo(0, 0);
    try { history.replaceState(null, "", "#" + id); } catch (e) {}
  }

  function volverAlFormulario(vistaId) {
    var vista = document.querySelector('.vista[data-vista="' + vistaId + '"]');
    if (!vista) return;
    var cond = vista.querySelector("[data-condicion]");
    var cat = vista.querySelector("[data-categoria]");
    var desde = vista.querySelector("[data-desde]");
    var valorCond = cond ? cond.value : "monotributo";
    var valorCat = cat && !vista.querySelector("[data-campo-categoria]").hidden ? cat.value : "";
    var valorDesde = desde ? desde.value.trim() : "";
    if (valorCond === "responsable_inscripto") {
      mostrarEstado("7");
      return;
    }
    var fecha = parsearFecha(valorDesde);
    if (fecha === null || fecha >= LIMITE_DESDE) {
      mostrarEstado("6");
      return;
    }
    seleccionUsuario = true;
    actualizarResumen(valorCond, valorCat, valorDesde);
    mostrarEstado("3");
  }

  document.addEventListener("DOMContentLoaded", function () {
    var btnTema = document.querySelector(".selector-de-tema");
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

    todos(".vista").forEach(function (vista) {
      if (vista.querySelector("[data-condicion]")) sincronizarCategoria(vista);
    });
    todos("[data-condicion]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var vista = sel.closest ? sel.closest(".vista") : null;
        if (vista) sincronizarCategoria(vista);
      });
    });
    todos("[data-saldo]").forEach(function (input) {
      input.addEventListener("input", function () {
        var clave = input.getAttribute("data-saldo");
        todos('[data-saldo="' + clave + '"]').forEach(function (otro) {
          if (otro !== input) otro.value = input.value;
        });
        actualizarResumenSaldos();
      });
    });
    var check1 = document.getElementById("confirmo-fiscal");
    if (check1) check1.addEventListener("change", actualizarBotonSeguir);
    var check3 = document.getElementById("confirmo-condicion");
    if (check3) check3.addEventListener("change", actualizarBotonGuardar);
    actualizarBotonSeguir();
    actualizarBotonGuardar();
    actualizarResumenSaldos();

    document.addEventListener("click", function (evento) {
      var accion = evento.target.closest ? evento.target.closest("[data-accion]") : null;
      if (accion) {
        evento.preventDefault();
        var vista = accion.closest ? accion.closest(".vista") : null;
        if (accion.getAttribute("data-accion") === "ver-resumen" && vista) {
          volverAlFormulario(vista.getAttribute("data-vista"));
        }
        return;
      }
      if (evento.target && evento.target.id === "btn-guardar-condicion") {
        evento.preventDefault();
        if (evento.target.disabled) return;
        var fechaGuardada = parsearFecha(ultimaSeleccion.desde);
        mostrarEstado(fechaGuardada !== null && fechaGuardada <= DIA_NUEVO ? "4" : "5");
        return;
      }
      var ir = evento.target.closest ? evento.target.closest("[data-ir]") : null;
      if (ir) {
        evento.preventDefault();
        mostrarEstado(ir.getAttribute("data-ir"));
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
      var noop = evento.target.closest ? evento.target.closest("[data-en-app]") : null;
      if (noop) {
        evento.preventDefault();
        nota("En la app, " + noop.getAttribute("data-en-app") + ".");
      }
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
        if (abierto) cerrarSelector(false);
        else {
          listaEmpresas.hidden = false;
          if (contSelector) contSelector.setAttribute("data-abierto", "true");
          botonSelector.setAttribute("aria-expanded", "true");
        }
      });
      document.addEventListener("click", function (evento) {
        if (contSelector && !contSelector.contains(evento.target)) cerrarSelector(false);
      });
      todos(".selector-opcion").forEach(function (b) {
        b.addEventListener("click", function () { cerrarSelector(true); });
      });
    }

    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") {
        cerrarMenu(true);
        cerrarSelector(true);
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
