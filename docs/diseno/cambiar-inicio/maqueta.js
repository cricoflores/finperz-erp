// Maqueta · Cambiar la fecha de inicio del libro (#329) · finperz.
// Tema, carcasa actual de main (menú con «Inicio del libro» visible solo para el dueño),
// recorrido entre estados y saldos editables. No lee archivos ni guarda datos:
// todo es inventado (Café Ejemplo, septiembre de 2026).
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
      { tipo: "item", clave: "medios-pago", etiqueta: "Medios de pago", icono: "medios", nota: "Medios de pago" },
      { tipo: "item", clave: "plan-cuentas", etiqueta: "Plan de cuentas", icono: "cuentas", nota: "Plan de cuentas" },
      { tipo: "item", clave: "sucursales-turnos", etiqueta: "Sucursales y turnos", icono: "sucursales", nota: "Sucursales y turnos" },
      { tipo: "item", clave: "inicio-libro", etiqueta: "Inicio del libro", icono: "calendario", vista: "1", soloDueno: true },
      { tipo: "item", clave: "personalizar-menu", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú", soloDueno: true }
    ] }
  ];

  var VISTAS_CAMBIO = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
  var PENDIENTES = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0, "6": 0, "7": 0, "8": 0, "9": 0, "10": 0 };

  // Dólares: cantidad en USD por BNA vendedor del 31/08/2026 ($ 1.020,00).
  var COTIZACION_USD_CENTAVOS = 102000;
  var NOMBRE_CAMPO = {
    caja: "Caja",
    banco: "Banco",
    usd: "Dólares",
    stock: "Mercaderías e insumos",
    proveedores: "Proveedores",
    tarjetas: "Tarjetas de crédito"
  };

  // Variante de stock: por defecto (o desde el estado 3) es recontado.
  // Se puede abrir directo con ?stock=despues#5 y se mantiene al recorrer los estados.
  var varianteStock = new URLSearchParams(location.search).get("stock") === "despues" ? "despues" : "recontado";
  document.documentElement.setAttribute("data-stock", varianteStock);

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

  // ---------- Saldos editables (estados 3 y 4) ----------
  function parsearImporte(texto) {
    var limpio = String(texto || "").trim().replace(/^\$\s*/, "").replace(/\s+/g, "");
    if (!limpio) return { estado: "vacio" };
    if (limpio.charAt(0) === "-" || limpio.charAt(0) === "−") return { estado: "invalido" };
    var partes = limpio.split(",");
    if (partes.length > 2) return { estado: "invalido" };
    var entera = partes[0];
    var decimal = partes[1] || "";
    if (!entera || decimal.length > 2 || !/^\d*$/.test(decimal)) return { estado: "invalido" };
    var enteraValida = entera.indexOf(".") !== -1
      ? /^\d{1,3}(\.\d{3})+$/.test(entera)
      : /^\d{1,9}$/.test(entera);
    if (!enteraValida) return { estado: "invalido" };
    var digitos = entera.replace(/\./g, "");
    if (digitos.length > 9) return { estado: "invalido" };
    return { estado: "ok", centavos: Number(digitos) * 100 + Number((decimal + "00").slice(0, 2)) };
  }
  function separarMiles(entero) {
    return String(entero).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }
  function formatearNumero(centavos) {
    var abs = Math.abs(centavos);
    var entero = Math.floor(abs / 100);
    var decimal = String(abs % 100).padStart(2, "0");
    return separarMiles(entero) + "," + decimal;
  }
  function formatearPlata(centavos) {
    return (centavos < 0 ? "−$ " : "$ ") + formatearNumero(centavos);
  }
  function unirNombres(lista) {
    var unicos = lista.filter(function (v, i, a) { return a.indexOf(v) === i; });
    if (unicos.length <= 1) return unicos.join("");
    return unicos.slice(0, -1).join(", ") + " y " + unicos[unicos.length - 1];
  }
  function setOut(vista, clave, texto) {
    todos('[data-out="' + clave + '"]', vista).forEach(function (el) {
      el.textContent = texto;
    });
  }
  function setError(vista, texto) {
    var p = vista.querySelector('[data-out="error"]');
    if (!p) return;
    p.textContent = texto;
    p.hidden = !texto;
  }
  function actualizarBotonSeguir(vistaId, saldosOk) {
    if (vistaId === "4") {
      var btn4 = document.getElementById("s4-seguir");
      var fiscal4 = document.getElementById("confirmo-fiscal-4");
      var ayuda4 = document.getElementById("s4-ayuda-confirmar");
      var confirmado4 = !!(fiscal4 && fiscal4.checked);
      if (btn4) btn4.disabled = !(saldosOk && confirmado4);
      if (ayuda4) ayuda4.hidden = confirmado4;
      return;
    }
    var btn3 = document.getElementById("s3-seguir");
    var fiscal = document.getElementById("confirmo-fiscal");
    var ayuda = document.getElementById("s3-ayuda-confirmar");
    var confirmado = !!(fiscal && fiscal.checked);
    if (btn3) btn3.disabled = !(saldosOk && confirmado);
    if (ayuda) ayuda.hidden = confirmado;
  }
  function actualizarTabla(vistaId) {
    var vista = document.querySelector('.vista[data-vista="' + vistaId + '"]');
    if (!vista) return;
    var valores = {};
    var vacios = [];
    var invalidos = [];
    todos(".campo-saldo", vista).forEach(function (input) {
      var campo = input.getAttribute("data-campo");
      var nombre = input.getAttribute("data-nombre") || NOMBRE_CAMPO[campo] || campo;
      var resultado = parsearImporte(input.value);
      if (resultado.estado === "ok") {
        valores[campo] = resultado.centavos;
        input.removeAttribute("aria-invalid");
      } else {
        valores[campo] = null;
        input.setAttribute("aria-invalid", "true");
        if (resultado.estado === "vacio") vacios.push(nombre);
        else invalidos.push(nombre);
      }
    });
    if (!("stock" in valores)) valores.stock = 0;

    var dolaresOk = valores.usd !== null;
    var dolaresPesos = dolaresOk ? Math.round(valores.usd * COTIZACION_USD_CENTAVOS / 100) : null;
    setOut(vista, "usd-ars", dolaresPesos === null ? "—" : formatearPlata(dolaresPesos));

    var todoOk = vacios.length === 0 && invalidos.length === 0;
    var nota = vista.querySelector('[data-out="nota"]');
    if (todoOk) {
      var activos = valores.caja + valores.banco + dolaresPesos + valores.stock;
      var pasivos = valores.proveedores + valores.tarjetas;
      var capital = activos - pasivos;
      setOut(vista, "activos", formatearPlata(activos));
      setOut(vista, "pasivos", formatearPlata(pasivos));
      setOut(vista, "capital", formatearPlata(capital));
      if (nota) nota.textContent = nota.getAttribute("data-ok") || "";
      setError(vista, "");
      actualizarBotonSeguir(vistaId, true);
    } else {
      setOut(vista, "activos", "—");
      setOut(vista, "pasivos", "—");
      setOut(vista, "capital", "—");
      if (nota) nota.textContent = "La apertura no se puede calcular hasta completar los saldos.";
      var mensajes = [];
      if (vacios.length) mensajes.push("Vacío no es cero: completá " + unirNombres(vacios) + ".");
      if (invalidos.length) mensajes.push("Revisá los importes marcados (" + unirNombres(invalidos) + "): usá números en pesos, por ejemplo 30.000,00.");
      setError(vista, mensajes.join(" "));
      actualizarBotonSeguir(vistaId, false);
    }
  }
  function prepararTabla(vistaId) {
    var vista = document.querySelector('.vista[data-vista="' + vistaId + '"]');
    if (!vista) return;
    todos(".campo-saldo", vista).forEach(function (input) {
      input.addEventListener("input", function () { actualizarTabla(vistaId); });
      input.addEventListener("blur", function () {
        var resultado = parsearImporte(input.value);
        if (resultado.estado === "ok") input.value = formatearNumero(resultado.centavos);
        actualizarTabla(vistaId);
      });
    });
    actualizarTabla(vistaId);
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

  // ---------- Recorrido ----------
  function aplicarVarianteStock() {
    document.documentElement.setAttribute("data-stock", varianteStock);
  }
  function irAEstado(id) {
    if (id === "3") {
      varianteStock = "recontado";
    } else if (id === "5" || id === "6" || id === "7" || id === "10") {
      if (vistaActual === "4") varianteStock = "despues";
      else if (vistaActual === "3") varianteStock = "recontado";
    }
    aplicarVarianteStock();
    mostrarEstado(id);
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
    if (!inicial) window.scrollTo(0, 0);
    try {
      var params = new URLSearchParams(location.search);
      if (varianteStock === "despues") params.set("stock", "despues");
      else params.delete("stock");
      var consulta = params.toString();
      history.replaceState(null, "", location.pathname + (consulta ? "?" + consulta : "") + "#" + id);
    } catch (e) {}
  }

  document.addEventListener("DOMContentLoaded", function () {
    // Tema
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

    // Clics: recorrido, grupos del menú y pantallas que no están en la maqueta
    document.addEventListener("click", function (evento) {
      var ir = evento.target.closest ? evento.target.closest("[data-ir]") : null;
      if (ir) {
        evento.preventDefault();
        irAEstado(ir.getAttribute("data-ir"));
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
      if (h && h !== vistaActual) irAEstado(h);
    });

    // Saldos editables y confirmaciones
    prepararTabla("3");
    prepararTabla("4");

    var confirmoFiscal = document.getElementById("confirmo-fiscal");
    if (confirmoFiscal) {
      confirmoFiscal.addEventListener("change", function () { actualizarTabla("3"); });
    }
    var confirmoFiscal4 = document.getElementById("confirmo-fiscal-4");
    if (confirmoFiscal4) {
      confirmoFiscal4.addEventListener("change", function () { actualizarTabla("4"); });
    }

    var confirmoCambio = document.getElementById("confirmo-cambio");
    var btnConfirmar = document.getElementById("btn-confirmar-cambio");
    var ayudaConfirmar = document.getElementById("s7-ayuda-confirmar");
    function actualizarConfirmacionFinal() {
      var confirmado = !!(confirmoCambio && confirmoCambio.checked);
      if (btnConfirmar) btnConfirmar.disabled = !confirmado;
      if (ayudaConfirmar) ayudaConfirmar.hidden = confirmado;
    }
    if (confirmoCambio) confirmoCambio.addEventListener("change", actualizarConfirmacionFinal);
    actualizarConfirmacionFinal();

    // Stock: «Recontar stock» vuelve a los saldos con stock recontado (estado 3)
    todos('input[name="stock-opcion"]').forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (radio.checked && radio.value === "recontar") {
          var despues = document.querySelector('input[name="stock-opcion"][value="despues"]');
          if (despues) despues.checked = true;
          irAEstado("3");
        }
      });
    });

    var hash = (location.hash || "").replace(/^#/, "");
    mostrarEstado(hash || "1", true);
  });
})();
