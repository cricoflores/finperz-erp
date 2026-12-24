// Maqueta #327: versión visible en la app, panel «Qué cambió», ubicación de Mis finanzas
// y ajustes chicos del Plan de cuentas. Solo estática y en memoria: no habla con ningún servidor,
// no lee archivos, no guarda datos y todos los datos son inventados.
(function () {
  "use strict";

  var VERSION = "0.0.5";
  var $ = function (selector, raiz) { return (raiz || document).querySelector(selector); };
  var todos = function (selector, raiz) { return Array.prototype.slice.call((raiz || document).querySelectorAll(selector)); };
  var esc = function (texto) {
    return String(texto == null ? "" : texto).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  // ---------- Íconos del menú lateral real (apps/web/app/menu-lateral.tsx) ----------
  var ICONOS = {
    inicio: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    bandeja: '<path d="M4 5.5h16v13H4z"/><path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20"/>',
    resumen: '<rect x="4" y="4.5" width="16" height="15" rx="2"/><path d="M8 9h8M8 12.5h8M8 16h5"/>',
    tenencias: '<path d="M12 4 3.5 8.5 12 13l8.5-4.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>',
    compras: '<path d="M4 7.5h16M4 7.5l2 12h12l2-12M9 11v4M15 11v4M8 7.5 9.5 4h5L16 7.5"/>',
    ventas: '<path d="M6 4.5h12v15l-3-2-3 2-3-2-3 2z"/><path d="M9 9h6M9 12.5h6"/>',
    productos: '<path d="M4 8 12 4l8 4v8.5L12 20.5l-8-4z"/><path d="m4 8 8 4 8-4M12 12v8.5"/>',
    ia: '<path d="M11 5.5 12.8 10.7 18 12.5 12.8 14.3 11 19.5 9.2 14.3 4 12.5 9.2 10.7zM18.5 4v4M16.5 6h4"/>',
    agentes: '<rect x="4.5" y="8" width="15" height="11" rx="2"/><path d="M12 8V4.5M9 12.5v1.5M15 12.5v1.5M2.5 12v3M21.5 12v3"/>',
    varios: '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>',
    banco: '<path d="M3.5 9.5h17M5 9.5 12 5l7 4.5M6.5 9.5v7M10 9.5v7M14 9.5v7M17.5 9.5v7M4.5 19h15"/>',
    movimientos: '<path d="M4 8h14M15 5l3 3-3 3M20 16H6M9 13l-3 3 3 3"/>',
    mayor: '<path d="M5 4.5h11a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z"/><path d="M5 16.5h13M9 8.5h6M9 12h4"/>',
    resultado: '<path d="M4 19.5h16"/><path d="M7 16v-5M12 16V7M17 16v-8"/>',
    cuentas: '<path d="M4 6.5h16M8 12h12M12 17.5h8"/><path d="M4.7 12h.6M8.7 17.5h.6"/>',
    importar: '<path d="M12 15V4M8.5 7.5 12 4l3.5 3.5"/><path d="M5 14v4.5h14V14"/>',
    cierre: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M9 14.5l2 2 4-4"/>',
    arqueo: '<rect x="3.5" y="6" width="17" height="12" rx="2"/><path d="M3.5 10h17M7 14.5h4"/><circle cx="16" cy="14.3" r="1.2"/>',
    medios: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M3.5 10h17M7 14.5h4"/>',
    cuenta: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
    sucursales: '<path d="M4 10v9.5h16V10M3 10l2-5.5h14L21 10z"/><path d="M9.5 19.5V14h5v5.5"/>',
    ajustar: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>'
  };

  function icono(nombre, clase) {
    var contenido = ICONOS[nombre] || "";
    if (!contenido) return "";
    return '<svg' + (clase ? ' class="' + esc(clase) + '"' : "") + ' viewBox="0 0 24 24" aria-hidden="true">' + contenido + "</svg>";
  }

  var ICO_MENU = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16"/></svg>';
  var ICO_FLECHA_MENU = '<svg class="menu-lateral-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
  var ICO_FLECHA_PLAN = '<svg class="plan-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
  var ICO_CHECK = '<svg class="selector-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8"/></svg>';

  // ---------- Menú actual del negocio (apps/web/app/menu-catalogo.ts) ----------
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { clave: "inicio", etiqueta: "Inicio", icono: "inicio" },
      { clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja" }
    ] },
    { id: "mapa", titulo: "Mapa de movimientos", nodos: [
      { clave: "resumen", etiqueta: "El resumen con los movimientos posibles", icono: "resumen", proximo: true }
    ] },
    { id: "finanzas", titulo: "Finanzas", nodos: [
      { grupo: "tenencias", etiqueta: "Mis tenencias", icono: "tenencias", hijos: [
        { clave: "cajas", etiqueta: "Cajas", proximo: true },
        { clave: "bancos", etiqueta: "Bancos", proximo: true },
        { clave: "plataformas-cobro", etiqueta: "Plataformas de cobro", proximo: true },
        { clave: "plataformas-venta", etiqueta: "Plataformas de venta", proximo: true },
        { clave: "deliverys", etiqueta: "Deliverys", proximo: true },
        { clave: "cheques-propios", etiqueta: "Cheques propios", proximo: true },
        { clave: "cheques-terceros", etiqueta: "Cheques de terceros", proximo: true }
      ] },
      { clave: "compras", etiqueta: "Compras", icono: "compras", proximo: true },
      { clave: "arqueo", etiqueta: "Arqueos de caja", icono: "arqueo" },
      { clave: "financieros-varios", etiqueta: "Movimientos financieros varios", icono: "varios", proximo: true }
    ] },
    { id: "ventas", titulo: "Ventas", nodos: [
      { clave: "pos", etiqueta: "Punto de venta (POS)", icono: "ventas", proximo: true }
    ] },
    { id: "productos", titulo: "Productos", nodos: [
      { grupo: "productos", etiqueta: "Mis productos", icono: "productos", hijos: [
        { clave: "productos-reventa", etiqueta: "De reventa", proximo: true },
        { clave: "productos-fabricacion", etiqueta: "De fabricación propia", proximo: true }
      ] }
    ] },
    { id: "contabilidad", titulo: "Contabilidad y reportes", nodos: [
      { clave: "diario", etiqueta: "Libro diario", icono: "movimientos" },
      { clave: "mayor", etiqueta: "Libro mayor", icono: "mayor" },
      { clave: "resultado", etiqueta: "Resultado", icono: "resultado" },
      { clave: "cierre", etiqueta: "Cierre del mes", icono: "cierre", fijo: true }
    ] },
    { id: "importadores", titulo: "Importadores", descripcion: "Subir un archivo a mano", nodos: [
      { grupo: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", hijos: [
        { clave: "fudo", etiqueta: "Fudo" }
      ] },
      { clave: "importar-planilla", etiqueta: "Movimientos desde planilla", icono: "importar" },
      { clave: "imp-bancos", etiqueta: "Bancos", icono: "banco", proximo: true }
    ] },
    { id: "conectores", titulo: "Conectores", descripcion: "Conexiones automáticas con clave",
      aviso: "Todavía sin conexiones automáticas · llega en R2", nodos: [
        { grupo: "ia", clave: "ia", etiqueta: "Inteligencia artificial", icono: "ia", proximo: true,
          texto: "Todavía no hay ninguna conexión de este tipo." }
      ] },
    { id: "agentes", titulo: "Agentes", sinTituloMenu: true, nodos: [
      { clave: "agentes", etiqueta: "Agentes", icono: "agentes", proximo: true }
    ] },
    { id: "configuracion", titulo: "Configuración", fija: true, nodos: [
      { clave: "medios-pago", etiqueta: "Medios de pago", icono: "medios" },
      { clave: "plan-cuentas", etiqueta: "Plan de cuentas", icono: "cuentas" },
      { clave: "sucursales-turnos", etiqueta: "Sucursales y turnos", icono: "sucursales" },
      { clave: "personalizar-menu", etiqueta: "Personalizar menú", icono: "ajustar" }
    ] }
  ];

  var EMPRESAS = [
    { nombre: "Café Ejemplo", rubro: "Gastronomía", iniciales: "CE", tono: 1, activa: true },
    { nombre: "Panadería Ejemplo", rubro: "Panadería", iniciales: "PE", tono: 2 },
    { nombre: "Almacén Ejemplo", rubro: "Almacén de barrio", iniciales: "AE", tono: 3 },
    { nombre: "Estudio Ejemplo", rubro: "Estudio contable", iniciales: "EE", tono: 4 }
  ];

  // ---------- Estado de la maqueta ----------
  var estado = 1;
  var ignorarCierreDialogo = false;
  var botonCambio = null;
  var planEstado = { busqueda: "", verInactivas: false, plegados: {} };
  var planCuentas = [];

  // ---------- Utilidades de cuentas (Plan de cuentas) ----------
  var RENGLONES = typeof window.RENGLONES !== "undefined" ? window.RENGLONES : {};
  var CUENTAS_INICIALES = typeof window.CUENTAS_INICIALES !== "undefined" ? window.CUENTAS_INICIALES : [];
  var PROTEGIDAS_MIN = ["1.1.01.01", "1.1.01.06", "1.1.05.02", "1.1.06.01", "2.1.02", "2.1.03.01", "2.1.06.01", "3.1.01", "3.1.02", "3.1.02.01", "3.2.01", "5.1.01", "5.5.03", "5.6.01", "5.6.02"];
  var PROTEGIDAS_ROL = ["1.1.01.03", "1.1.03.01", "1.1.04", "1.1.05", "1.1.05.01", "1.1.05.07", "1.2.02", "2.1.01.01", "2.1.06.04", "4.1.01", "4.1.02", "4.1.03", "5.2.01", "5.3.09"];
  var ROLES_ALTA_POR_TIPO = ["bancos_plataformas", "saldos_a_liquidar", "cc_clientes"];

  function normalizar(texto) {
    return String(texto || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  function compararCodigo(a, b) {
    var pa = String(a || "").split(".");
    var pb = String(b || "").split(".");
    for (var i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      if (pa[i] === undefined) return -1;
      if (pb[i] === undefined) return 1;
      var na = /^\d+$/.test(pa[i]) ? Number(pa[i]) : NaN;
      var nb = /^\d+$/.test(pb[i]) ? Number(pb[i]) : NaN;
      if (!isNaN(na) && !isNaN(nb)) {
        if (na !== nb) return na - nb;
      } else if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
    }
    return 0;
  }
  function inicializarPlan() {
    planCuentas = CUENTAS_INICIALES.map(function (c) {
      return { codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, naturaleza: c.naturaleza, subcuentas: c.subcuentas, renglon: c.renglon, propia: c.propia, activa: c.activa, moneda: c.moneda, rol: c.rol };
    }).sort(function (a, b) { return compararCodigo(a.codigo, b.codigo); });
  }
  function padreDe(codigo) {
    var partes = String(codigo || "").split(".");
    if (partes.length <= 1) return null;
    return partes.slice(0, -1).join(".");
  }
  function hijosDe(codigo) {
    return planCuentas.filter(function (c) { return padreDe(c.codigo) === codigo; });
  }
  function raicesCuentas() {
    return planCuentas.filter(function (c) { return padreDe(c.codigo) === null; });
  }
  function esGrupo(c) { return c.subcuentas === "rubro" || hijosDe(c.codigo).length > 0; }
  function puedeAgregar(c) {
    if (!c || !esGrupo(c) || !c.activa) return false;
    if (["1.1.05.07", "2.1.06.04", "3.1", "3.2", "3.1.02"].indexOf(c.codigo) >= 0) return false;
    var actual = c;
    while (actual) {
      if (ROLES_ALTA_POR_TIPO.indexOf(actual.rol) >= 0) return false;
      actual = planCuentas.find(function (x) { return x.codigo === padreDe(actual.codigo); });
    }
    return true;
  }
  function marcasCuenta(c) {
    var html = "";
    if (c.propia) html += '<span class="plan-marca plan-marca--propia">Propia</span>';
    if (!c.activa) html += '<span class="plan-marca plan-marca--inactiva">Inactiva</span>';
    if (PROTEGIDAS_MIN.indexOf(c.codigo) >= 0 || PROTEGIDAS_ROL.indexOf(c.codigo) >= 0) {
      html += '<span class="plan-marca">Protegida</span>';
    }
    return html;
  }

  // ---------- Render de la app ----------
  function renderMenu(activa, sufijo) {
    function renderItem(nodo, sub) {
      if (nodo.proximo) {
        return '<span class="' + (sub ? "menu-lateral-subitem" : "menu-lateral-item") + ' menu-lateral-proximo" data-proximo="true">' +
          (!sub ? icono(nodo.icono) : "") +
          '<span>' + esc(nodo.etiqueta) + "</span>" +
          '<span class="solo-lectura">, no disponible todavía</span>' +
          '<span class="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>' +
        "</span>";
      }
      var actual = nodo.clave === activa;
      return '<a class="' + (sub ? "menu-lateral-subitem" : "menu-lateral-item") + '" href="#"' +
        (actual ? ' aria-current="page"' : "") +
        (nodo.clave === "fudo" ? ' aria-label="Importar Fudo"' : "") +
        ' data-en-app="' + esc("La pantalla " + nodo.etiqueta + " se abre igual que hoy; esta maqueta no cambia esa pantalla.") + '">' +
        (!sub ? icono(nodo.icono) : "") +
        "<span>" + esc(nodo.etiqueta) + "</span></a>";
    }
    function renderGrupo(grupo) {
      var clave = grupo.grupo || grupo.clave;
      var id = "menu-" + sufijo + "-" + clave;
      var hijos = grupo.hijos && grupo.hijos.length
        ? grupo.hijos.map(function (h) { return "<li>" + renderItem(h, true) + "</li>"; }).join("")
        : (grupo.texto ? '<li class="menu-lateral-aviso">' + esc(grupo.texto) + "</li>" : "");
      var marca = grupo.proximo
        ? '<span class="solo-lectura">, no disponible todavía</span><span class="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>'
        : "";
      return '<li><button type="button" class="menu-lateral-item menu-lateral-toggle' + (grupo.proximo ? " menu-lateral-proximo" : "") + '"' +
        (grupo.proximo ? ' data-proximo="true"' : "") +
        ' aria-expanded="false" aria-controls="' + esc(id) + '">' +
        icono(grupo.icono) + "<span>" + esc(grupo.etiqueta) + "</span>" + marca + ICO_FLECHA_MENU +
        "</button>" +
        '<ul id="' + esc(id) + '" class="menu-lateral-subnivel" hidden>' + hijos + "</ul></li>";
    }
    var secciones = MENU.map(function (seccion) {
      var header = "";
      if (seccion.titulo && !seccion.sinTituloMenu) {
        header = '<div class="menu-lateral-grupo-cab"><h2 class="menu-lateral-titulo">' + esc(seccion.titulo.toUpperCase()) + "</h2>" +
          (seccion.descripcion ? '<p class="menu-lateral-desc">' + esc(seccion.descripcion) + "</p>" : "") + "</div>";
      }
      var aviso = seccion.aviso ? '<p class="menu-lateral-aviso">' + esc(seccion.aviso) + "</p>" : "";
      var nodos = seccion.nodos.map(function (nodo) {
        return "<li>" + (nodo.grupo ? renderGrupo(nodo) : renderItem(nodo, false)) + "</li>";
      }).join("");
      return '<section class="menu-lateral-seccion">' + header + aviso + '<ul class="menu-lateral-lista">' + nodos + "</ul></section>";
    }).join("");
    return secciones +
      '<div class="menu-pie-version"><button type="button" class="menu-version" data-abrir-cambio>Versión ' + VERSION + "</button></div>";
  }

  function renderSelector(sufijo) {
    var opciones = EMPRESAS.map(function (empresa) {
      return "<li>" +
        (empresa.activa
          ? '<button type="button" class="selector-opcion" aria-current="true" data-empresa="' + esc(empresa.nombre) + '">'
          : '<button type="button" class="selector-opcion" data-empresa="' + esc(empresa.nombre) + '">') +
        '<span class="empresa-distintivo distintivo-tono-' + empresa.tono + '" aria-hidden="true">' + esc(empresa.iniciales) + "</span>" +
        '<span class="selector-opcion-texto"><strong>' + esc(empresa.nombre) + "</strong><small>" + esc(empresa.rubro) + "</small></span>" +
        ICO_CHECK + "</button></li>";
    }).join("");
    return '<button type="button" class="selector-actual" aria-expanded="false" aria-controls="selector-lista-' + esc(sufijo) + '" aria-label="Café Ejemplo, empresa activa" title="Café Ejemplo">' +
      '<span class="empresa-distintivo distintivo-tono-1" aria-hidden="true">CE</span>' +
      '<span class="selector-texto"><strong>Café Ejemplo</strong><small>Empresa activa</small></span>' +
      '<svg class="selector-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>' +
    "</button>" +
    '<div class="selector-panel" id="selector-lista-' + esc(sufijo) + '" hidden>' +
      '<p class="selector-lista-titulo">Tus empresas</p>' +
      '<ul class="selector-lista">' + opciones + "</ul>" +
    "</div>";
  }

  function renderCabecera(opciones) {
    return '<header class="cabecera">' +
      '<span class="marca">finperz</span>' +
      '<div class="cabecera-cuenta">' +
        '<a class="boton boton--secundario boton--chico cabecera-finanzas' + (opciones.focoFinanzas ? " cabecera-finanzas--foco" : "") + '" href="#" data-en-app="Mis finanzas abre el espacio personal, igual que hoy.">Mis finanzas</a>' +
        '<button class="boton boton--secundario boton--chico" type="button" data-en-app="Salir cierra la sesión, igual que hoy.">Salir</button>' +
        '<button class="selector-de-tema" type="button" data-tema aria-label="Cambiar a modo oscuro" title="Modo oscuro"></button>' +
      "</div>" +
    "</header>";
  }

  function renderInicio(sufijo) {
    var idMes = "inicio-mes-" + sufijo;
    return '<div class="inicio-modular">' +
      '<header class="inicio-encabezado">' +
        "<div>" +
          '<p class="etiqueta">/ Inicio · Café Ejemplo :</p>' +
          '<h1 class="titulo">Cómo viene noviembre 2026</h1>' +
        "</div>" +
        '<div class="inicio-controles">' +
          '<form class="inicio-mes-form" data-sin-envio>' +
            '<label for="' + esc(idMes) + '" class="inicio-mes-label">Mes</label>' +
            '<input id="' + esc(idMes) + '" name="mes" type="month" value="2026-11">' +
            '<button type="button" class="boton boton--secundario boton--chico" data-en-app="Cambiar de mes funciona igual que hoy.">Ver</button>' +
          "</form>" +
          '<button type="button" class="boton boton--secundario boton--chico" data-en-app="Personalizar inicio abre la edición del tablero, igual que hoy.">Personalizar inicio</button>' +
        "</div>" +
      "</header>" +
      '<div class="inicio-grid" data-editando="no">' +
        '<section class="tarjeta inicio-bloque inicio-bloque--ancho inicio-vacia" aria-label="Sin ventas del mes">' +
          "<h2>Todavía no hay ventas de Fudo cargadas para noviembre 2026.</h2>" +
          '<p class="ayuda">Cuando las importes, acá aparecen las ventas, el resultado, las propinas, el ticket promedio y los repartos del mes.</p>' +
          '<div class="acciones"><a class="boton boton--tinta" href="#" data-en-app="Importar ventas de Fudo abre el recorrido de importación, igual que hoy.">Importar ventas de Fudo</a></div>' +
        "</section>" +
        '<section class="tarjeta inicio-bloque inicio-bloque--ancho" data-bloque="c_cierre" aria-label="Cierre de noviembre 2026">' +
          '<div class="inicio-bloque-cuerpo">' +
            '<div class="inicio-cab-bloque"><h2>Cierre de noviembre 2026</h2><span class="etiqueta">/ Abierto :</span></div>' +
            '<ul class="inicio-cierre-lista">' +
              "<li><strong>0</strong><span>Propuestas pendientes</span></li>" +
              "<li><strong>0</strong><span>Medios de pago sin asignar</span></li>" +
              "<li><strong>0</strong><span>Controles pendientes</span></li>" +
            "</ul>" +
            '<div class="acciones inicio-cierre-acciones">' +
              '<a class="boton boton--secundario boton--chico" href="#" data-en-app="Ir a la bandeja se abre igual que hoy.">Ir a la bandeja</a>' +
              '<a class="boton boton--secundario boton--chico" href="#" data-en-app="Ver resultado se abre igual que hoy.">Ver resultado</a>' +
              '<a class="boton boton--secundario boton--chico" href="#" data-en-app="Ver cierre se abre igual que hoy.">Ver cierre</a>' +
            "</div>" +
          "</div>" +
        "</section>" +
      "</div>" +
    "</div>";
  }

  function filtroPlan() {
    return { q: normalizar(planEstado.busqueda.trim()), verInactivas: planEstado.verInactivas };
  }
  function cuentaVisible(c, filtro, memo) {
    if (memo.has(c.codigo)) return memo.get(c.codigo);
    var resultado;
    if (esGrupo(c)) {
      resultado = hijosDe(c.codigo).some(function (h) { return cuentaVisible(h, filtro, memo); });
    } else {
      resultado = (filtro.verInactivas || c.activa) &&
        (filtro.q === "" || normalizar(c.codigo + " " + c.nombre).indexOf(filtro.q) >= 0);
    }
    memo.set(c.codigo, resultado);
    return resultado;
  }
  function contarVisibles(c, filtro, memo) {
    if (!esGrupo(c)) return cuentaVisible(c, filtro, memo) ? 1 : 0;
    return hijosDe(c.codigo).reduce(function (suma, h) { return suma + contarVisibles(h, filtro, memo); }, 0);
  }
  function renderPlanRubros(sufijo) {
    var filtro = filtroPlan();
    var memo = new Map();
    function renderNodo(c, nivel) {
      if (!cuentaVisible(c, filtro, memo)) return "";
      if (esGrupo(c)) {
        var esRaiz = nivel === 0;
        var hijos = hijosDe(c.codigo).filter(function (h) { return cuentaVisible(h, filtro, memo); });
        var total = contarVisibles(c, filtro, memo);
        var abierto = filtro.q !== "" ? true : planEstado.plegados[c.codigo] !== true;
        var idGrupo = "plan-grupo-" + sufijo + "-" + c.codigo.replace(/\./g, "-");
        var textoCuentas = total === 0 ? "Sin cuentas" : total === 1 ? "1 cuenta" : total + " cuentas";
        var marcas = marcasCuenta(c);
        var toggle = hijos.length
          ? '<button type="button" class="plan-toggle" data-plan-toggle="' + esc(c.codigo) + '" aria-expanded="' + (abierto ? "true" : "false") + '" aria-controls="' + esc(idGrupo) + '">' +
              ICO_FLECHA_PLAN +
              '<span class="plan-codigo">' + esc(c.codigo) + "</span>" +
              '<span class="plan-grupo-nombre' + (c.activa ? "" : " plan-grupo-nombre--inactiva") + '">' + esc(c.nombre) + "</span>" +
            "</button>"
          : '<div class="plan-toggle plan-toggle--quiet"><span class="plan-codigo">' + esc(c.codigo) + "</span>" +
              '<span class="plan-grupo-nombre">' + esc(c.nombre) + "</span></div>";
        var lado = '<span class="plan-grupo-lado">' +
          (marcas ? '<span class="plan-marcas">' + marcas + "</span>" : "") +
          '<span class="plan-cuenta-num">' + esc(textoCuentas) + "</span>" +
          (puedeAgregar(c) && abierto && !filtro.q
            ? '<button type="button" class="plan-agregar" data-en-app="' + esc("Agregar cuenta en " + c.codigo + " " + c.nombre + " abre el alta desde el rubro, igual que hoy.") + '">+ Agregar cuenta</button>'
            : "") +
          '<button type="button" class="plan-detalle-btn" data-en-app="' + esc("El detalle de " + c.codigo + " " + c.nombre + " se ve igual que hoy.") + '">Detalle</button>' +
        "</span>";
        var cabecera = '<div class="' + (esRaiz ? "plan-rubro-cab" : "plan-grupo-cab") + '">' + toggle + lado + "</div>";
        var cuerpo = abierto && hijos.length
          ? '<div id="' + esc(idGrupo) + '" class="' + (esRaiz ? "plan-rubro-cuerpo" : "plan-grupo-cuerpo") + '">' +
              hijos.map(function (h) { return renderNodo(h, nivel + 1); }).join("") +
            "</div>"
          : "";
        return esRaiz
          ? '<section class="plan-rubro">' + cabecera + cuerpo + "</section>"
          : '<div class="plan-grupo">' + cabecera + cuerpo + "</div>";
      }
      var renglon = (c.tipo === "ingreso" || c.tipo === "egreso") && c.renglon && RENGLONES[c.renglon] ? RENGLONES[c.renglon] : null;
      var marcasFila = marcasCuenta(c);
      return '<div class="plan-cuenta-bloque">' +
        '<button type="button" class="plan-fila' + (c.activa ? "" : " plan-fila--inactiva") + '" data-en-app="' + esc("El detalle de " + c.codigo + " " + c.nombre + " se ve igual que hoy.") + '" aria-label="Ver detalle de ' + esc(c.codigo + " " + c.nombre) + '">' +
          '<span class="plan-codigo">' + esc(c.codigo) + "</span>" +
          '<span class="plan-nombre">' + esc(c.nombre) + "</span>" +
          '<span class="plan-fila-lado">' +
            (renglon ? '<span class="plan-renglon">Resultado: <strong>' + esc(renglon) + "</strong></span>" : "") +
            (marcasFila ? '<span class="plan-marcas">' + marcasFila + "</span>" : "") +
          "</span>" +
        "</button>" +
      "</div>";
    }
    var cuerpo = raicesCuentas().map(function (r) { return renderNodo(r, 0); }).filter(Boolean).join("");
    if (!cuerpo) {
      cuerpo = '<div class="plan-vacio" role="status">' +
        "<h2>No encontramos cuentas con «" + esc(planEstado.busqueda) + "».</h2>" +
        '<p class="ayuda">Probá con un código o un nombre. Si buscás una cuenta desactivada, marcá «Ver desactivadas».</p>' +
      "</div>";
    }
    return cuerpo;
  }
  function resumenPlan() {
    var filtro = filtroPlan();
    var memo = new Map();
    var hojas = planCuentas.filter(function (c) { return !esGrupo(c); });
    var visibles = hojas.filter(function (c) { return cuentaVisible(c, filtro, memo); }).length;
    var inactivasOcultas = !planEstado.verInactivas ? hojas.filter(function (c) { return !c.activa; }).length : 0;
    var resumen = filtro.q
      ? (visibles === 1 ? "1 cuenta encontrada." : visibles + " cuentas encontradas.")
      : "Mostrando " + visibles + " de " + hojas.length + " cuentas.";
    var pista = "";
    if (inactivasOcultas > 0) {
      pista = inactivasOcultas === 1
        ? "Queda 1 cuenta desactivada oculta: marcá «Ver desactivadas» para verla."
        : "Quedan " + inactivasOcultas + " cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.";
    }
    return { resumen: resumen, pista: pista };
  }
  function renderPlan(sufijo) {
    var idBuscar = "plan-buscar-" + sufijo;
    return '<div class="plan-pagina" data-plan-sufijo="' + esc(sufijo) + '">' +
      '<header class="plan-cabecera">' +
        "<div>" +
          '<p class="etiqueta">/ Configuración · Plan de cuentas :</p>' +
          '<h1 class="titulo">Plan de cuentas</h1>' +
          '<p class="bajada">Todas las cuentas del libro, ordenadas por rubro. Tocá una cuenta para ver su detalle o ir a sus movimientos.</p>' +
        "</div>" +
        '<a class="boton boton--tinta" href="#" data-en-app="Nueva cuenta por tipo se abre igual que hoy.">Nueva cuenta por tipo</a>' +
      "</header>" +
      '<section class="plan-herramientas" aria-label="Buscar y filtrar cuentas">' +
        '<div class="plan-busqueda">' +
          '<label for="' + esc(idBuscar) + '">Buscar</label>' +
          '<input id="' + esc(idBuscar) + '" data-plan-buscar type="search" value="' + esc(planEstado.busqueda) + '" placeholder="Nombre o código. Ej. 5.3.01" autocomplete="off">' +
        "</div>" +
        '<label class="casilla plan-filtro" for="plan-inactivas-' + esc(sufijo) + '">' +
          '<input id="plan-inactivas-' + esc(sufijo) + '" data-plan-inactivas type="checkbox"' + (planEstado.verInactivas ? " checked" : "") + ">" +
          "<span>Ver desactivadas</span>" +
        "</label>" +
      "</section>" +
      '<div class="plan-resumen-fila">' +
        '<div class="plan-resumen-bloque">' +
          '<p class="plan-resumen" role="status" data-plan-resumen></p>' +
          '<p class="plan-pista" data-plan-pista></p>' +
        "</div>" +
        '<span class="etiqueta">/ Plan del negocio :</span>' +
      "</div>" +
      '<div class="plan-rubros" data-plan-rubros>' + renderPlanRubros(sufijo) + "</div>" +
    "</div>";
  }

  function renderShell(opciones) {
    var sufijo = opciones.sufijo;
    var vista = opciones.vista || "inicio";
    var activa = vista === "plan" ? "plan-cuentas" : "inicio";
    var contenido = vista === "plan" ? renderPlan(sufijo) : renderInicio(sufijo);
    return '<div class="marco marco--recorrido' + (opciones.movil ? " es-movil" : "") + '">' +
      '<div class="panel">' +
        renderCabecera({ focoFinanzas: opciones.focoFinanzas }) +
        '<div class="disposicion-libro">' +
          '<div class="columna-menu">' +
            '<div class="selector-empresa">' + renderSelector(sufijo) + "</div>" +
            '<aside class="menu-lateral">' +
              '<button class="menu-lateral-boton" type="button" aria-expanded="' + (opciones.menuAbierto ? "true" : "false") + '" aria-controls="menu-lateral-' + esc(sufijo) + '">' +
                ICO_MENU + "<span>Menú</span>" +
              "</button>" +
              '<nav id="menu-lateral-' + esc(sufijo) + '" class="menu-lateral-nav" data-abierto="' + (opciones.menuAbierto ? "true" : "false") + '" aria-label="Menú del negocio">' +
                renderMenu(activa, sufijo) +
              "</nav>" +
            "</aside>" +
          "</div>" +
          '<main class="contenido">' + contenido + "</main>" +
        "</div>" +
      "</div>" +
    "</div>";
  }

  function render() {
    var cont = $("#pagina-maqueta");
    if (!cont) return;
    if (estado === 1) {
      cont.innerHTML = '<section class="estado-maqueta" data-estado="1">' +
        renderShell({ vista: "inicio", sufijo: "e1" }) + "</section>";
    } else if (estado === 2) {
      cont.innerHTML = '<section class="estado-maqueta" data-estado="2">' +
        renderShell({ vista: "inicio", sufijo: "e2" }) + "</section>";
    } else if (estado === 3) {
      cont.innerHTML = '<section class="estado-maqueta" data-estado="3">' +
        '<div class="estado-celular-muestra">' +
          '<p class="etiqueta">/ Celular · 375 px :</p>' +
          '<div class="dispositivo-celular">' +
            renderShell({ vista: "inicio", movil: true, menuAbierto: true, sufijo: "e3" }) +
          "</div>" +
        "</div>" +
      "</section>";
    } else if (estado === 4) {
      cont.innerHTML = '<section class="estado-maqueta" data-estado="4">' +
        renderShell({ vista: "inicio", focoFinanzas: true, sufijo: "e4" }) +
        '<p class="nota-estado"><strong>Ubicación propuesta: cabecera.</strong> «Mis finanzas» queda en el flujo normal de la página, al lado de «Salir» y del cambio de tema. Se ve igual en computadora y en celular, sin flotar ni tapar contenido.</p>' +
        '<div class="estado-celular-muestra">' +
          '<p class="etiqueta">/ En celular · 375 px :</p>' +
          '<div class="dispositivo-celular">' +
            renderShell({ vista: "inicio", movil: true, menuAbierto: false, focoFinanzas: true, sufijo: "e4m" }) +
          "</div>" +
        "</div>" +
      "</section>";
    } else {
      cont.innerHTML = '<section class="estado-maqueta" data-estado="5">' +
        renderShell({ vista: "plan", sufijo: "e5" }) + "</section>";
    }
    sincronizarTemaBotones();
    actualizarPlanTextos();
  }

  function actualizarPlanTextos() {
    var zona = $("[data-plan-rubros]");
    if (!zona) return;
    var datos = resumenPlan();
    var resumen = $("[data-plan-resumen]");
    var pista = $("[data-plan-pista]");
    if (resumen) resumen.textContent = datos.resumen;
    if (pista) {
      pista.innerHTML = datos.pista;
      pista.hidden = datos.pista === "";
    }
  }
  function actualizarPlanRubros() {
    var cont = $("[data-estado='5']");
    if (!cont) return;
    var plan = $("[data-plan-sufijo]", cont);
    if (!plan) return;
    var sufijo = plan.getAttribute("data-plan-sufijo");
    var zona = $("[data-plan-rubros]", cont);
    if (zona) zona.innerHTML = renderPlanRubros(sufijo);
    actualizarPlanTextos();
  }

  // ---------- Tema ----------
  function svgTema() {
    var oscuro = document.documentElement.getAttribute("data-theme") === "dark";
    var destino = oscuro ? "light" : "dark";
    var etiqueta = destino === "dark" ? "Cambiar a modo oscuro" : "Cambiar a modo claro";
    var paths = destino === "dark"
      ? '<path d="M20.8 14.5A8.9 8.9 0 0 1 9.5 3.2 9 9 0 1 0 20.8 14.5Z"/>'
      : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>';
    return {
      etiqueta: etiqueta,
      html: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + paths + "</svg>"
    };
  }
  function sincronizarTemaBotones() {
    var t = svgTema();
    todos("[data-tema]").forEach(function (boton) {
      boton.setAttribute("aria-label", t.etiqueta);
      boton.setAttribute("title", t.etiqueta.replace("Cambiar a ", "").replace(/^modo /, "Modo "));
      boton.innerHTML = t.html;
    });
  }
  function alternarTema() {
    var actual = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", actual === "dark" ? "light" : "dark");
    sincronizarTemaBotones();
  }

  // ---------- Navegación de estados y diálogo ----------
  function actualizarRecorrido() {
    todos("#recorrido [data-ir]").forEach(function (boton) {
      if (Number(boton.getAttribute("data-ir")) === estado) boton.setAttribute("aria-current", "page");
      else boton.removeAttribute("aria-current");
    });
  }
  function abrirDialogo(disparador) {
    var dialogo = $("#cambio-dialogo");
    if (!dialogo) return;
    if (disparador) botonCambio = disparador;
    dialogo.classList.toggle("cambio-dialogo--movil", estado === 3);
    if (!dialogo.open) {
      if (typeof dialogo.showModal === "function") dialogo.showModal();
      else dialogo.setAttribute("open", "");
    }
  }
  function cerrarDialogo() {
    var dialogo = $("#cambio-dialogo");
    var disparador = botonCambio;
    botonCambio = null;
    if (dialogo && dialogo.open) {
      ignorarCierreDialogo = true;
      dialogo.close();
      ignorarCierreDialogo = false;
    }
    if (estado === 2) {
      estado = 1;
      if (location.hash === "#2") history.replaceState(null, "", "#1");
      render();
      actualizarRecorrido();
      var abrir = $("[data-abrir-cambio]");
      if (abrir) abrir.focus();
      return;
    }
    if (disparador && document.contains(disparador)) disparador.focus();
    else {
      var actual = $("[data-abrir-cambio]");
      if (actual) actual.focus();
    }
  }
  function irA(n) {
    var dialogo = $("#cambio-dialogo");
    if (dialogo && dialogo.open) {
      ignorarCierreDialogo = true;
      botonCambio = null;
      dialogo.close();
      ignorarCierreDialogo = false;
    }
    estado = n;
    if (n !== 5) {
      // cada estado de inicio arranca limpio, salvo el tema
    }
    render();
    actualizarRecorrido();
    if (n === 2) abrirDialogo();
    var nota = $("#nota-maqueta");
    if (nota) nota.textContent = "";
  }
  function leerHash() {
    var h = String(location.hash || "").replace(/^#/, "");
    if (h === "inicio") return 1;
    var n = Number(h);
    return n >= 1 && n <= 5 ? n : 1;
  }
  function mostrarNota(texto) {
    var nota = $("#nota-maqueta");
    if (nota) nota.textContent = texto || "";
  }

  // ---------- Interacción ----------
  function cerrarSelector(raiz) {
    todos(".selector-empresa", raiz).forEach(function (selector) {
      var boton = $(".selector-actual", selector);
      var panel = $(".selector-panel", selector);
      if (boton) boton.setAttribute("aria-expanded", "false");
      if (panel) panel.hidden = true;
    });
  }

  document.addEventListener("click", function (evento) {
    var objetivo = evento.target;
    if (!(objetivo instanceof Element)) return;

    var ir = objetivo.closest("[data-ir]");
    if (ir) {
      var n = Number(ir.getAttribute("data-ir"));
      if (n >= 1 && n <= 5) {
        if (location.hash !== "#" + n) history.replaceState(null, "", "#" + n);
        irA(n);
      }
      return;
    }

    var tema = objetivo.closest("[data-tema]");
    if (tema) { alternarTema(); return; }

    var cerrar = objetivo.closest("[data-cerrar-cambio]");
    if (cerrar) {
      cerrarDialogo();
      return;
    }

    var abrirCambio = objetivo.closest("[data-abrir-cambio]");
    if (abrirCambio) {
      evento.preventDefault();
      if (estado === 1) {
        if (location.hash !== "#2") history.replaceState(null, "", "#2");
        irA(2);
      } else {
        abrirDialogo(abrirCambio);
      }
      return;
    }

    var menuBoton = objetivo.closest(".menu-lateral-boton");
    if (menuBoton) {
      var marco = menuBoton.closest(".marco");
      var nav = marco ? $(".menu-lateral-nav", marco) : null;
      if (!nav) return;
      var abierto = nav.getAttribute("data-abierto") === "true";
      nav.setAttribute("data-abierto", abierto ? "false" : "true");
      menuBoton.setAttribute("aria-expanded", abierto ? "false" : "true");
      return;
    }

    var menuToggle = objetivo.closest(".menu-lateral-toggle");
    if (menuToggle) {
      var controla = menuToggle.getAttribute("aria-controls");
      var subnivel = controla ? document.getElementById(controla) : null;
      var abiertoGrupo = menuToggle.getAttribute("aria-expanded") === "true";
      menuToggle.setAttribute("aria-expanded", abiertoGrupo ? "false" : "true");
      if (subnivel) subnivel.hidden = abiertoGrupo;
      return;
    }

    var selectorActual = objetivo.closest(".selector-actual");
    if (selectorActual) {
      var contenedor = selectorActual.closest(".selector-empresa");
      var panelSelector = $(".selector-panel", contenedor);
      var abiertoSelector = selectorActual.getAttribute("aria-expanded") === "true";
      cerrarSelector(contenedor.parentNode);
      if (!abiertoSelector && panelSelector) {
        panelSelector.hidden = false;
        selectorActual.setAttribute("aria-expanded", "true");
      }
      return;
    }
    var opcionEmpresa = objetivo.closest(".selector-opcion");
    if (opcionEmpresa) {
      var nombre = opcionEmpresa.getAttribute("data-empresa") || "";
      cerrarSelector(opcionEmpresa.closest(".marco"));
      mostrarNota("En la maqueta, cambiar a " + nombre + " abre el inicio de esa empresa igual que hoy.");
      return;
    }
    if (!objetivo.closest(".selector-empresa")) {
      cerrarSelector(document);
    }

    var planToggle = objetivo.closest("[data-plan-toggle]");
    if (planToggle) {
      var codigo = planToggle.getAttribute("data-plan-toggle");
      planEstado.plegados[codigo] = !planEstado.plegados[codigo];
      actualizarPlanRubros();
      var nuevoBoton = document.querySelector('[data-plan-toggle="' + codigo.replace(/"/g, '\\"') + '"]');
      if (nuevoBoton) nuevoBoton.focus();
      return;
    }

    var enApp = objetivo.closest("[data-en-app]");
    if (enApp) {
      evento.preventDefault();
      mostrarNota(enApp.getAttribute("data-en-app"));
      return;
    }
  });

  document.addEventListener("input", function (evento) {
    var buscador = evento.target.closest("[data-plan-buscar]");
    if (!buscador) return;
    planEstado.busqueda = buscador.value;
    actualizarPlanRubros();
  });
  document.addEventListener("change", function (evento) {
    var inactivas = evento.target.closest("[data-plan-inactivas]");
    if (!inactivas) return;
    planEstado.verInactivas = inactivas.checked;
    actualizarPlanRubros();
  });
  document.addEventListener("submit", function (evento) {
    if (evento.target.closest && evento.target.closest("[data-sin-envio]")) evento.preventDefault();
  });

  document.addEventListener("keydown", function (evento) {
    if (evento.key !== "Escape") return;
    var dialogo = $("#cambio-dialogo");
    if (dialogo && dialogo.open) return;
    var abiertoSelector = $(".selector-actual[aria-expanded='true']");
    if (abiertoSelector) {
      var cont = abiertoSelector.closest(".selector-empresa");
      cerrarSelector(cont);
      abiertoSelector.focus();
      return;
    }
    var navAbierto = $(".menu-lateral-nav[data-abierto='true']");
    if (navAbierto && (window.matchMedia("(max-width: 920px)").matches || navAbierto.closest(".es-movil"))) {
      var marco = navAbierto.closest(".marco");
      var boton = marco ? $(".menu-lateral-boton", marco) : null;
      navAbierto.setAttribute("data-abierto", "false");
      if (boton) { boton.setAttribute("aria-expanded", "false"); boton.focus(); }
    }
  });

  function iniciar() {
    var params = new URLSearchParams(location.search);
    if (params.get("tema") === "oscuro") document.documentElement.setAttribute("data-theme", "dark");
    var dialogo = $("#cambio-dialogo");
    if (dialogo) {
      dialogo.addEventListener("cancel", function (evento) {
        evento.preventDefault();
        cerrarDialogo();
      });
      dialogo.addEventListener("click", function (evento) {
        if (evento.target === dialogo) cerrarDialogo();
      });
      dialogo.addEventListener("close", function () {
        if (ignorarCierreDialogo) return;
        if (estado === 2) cerrarDialogo();
      });
    }
    if (typeof CUENTAS_INICIALES !== "undefined") inicializarPlan();
    estado = leerHash();
    render();
    actualizarRecorrido();
    if (estado === 2) abrirDialogo();
    window.addEventListener("hashchange", function () {
      var n = leerHash();
      if (n !== estado) irA(n);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
})();
