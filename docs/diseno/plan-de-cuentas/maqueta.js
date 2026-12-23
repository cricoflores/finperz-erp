// Maqueta · ficha #294: Plan de cuentas (ver, renombrar, desactivar y agregar).
// Solo estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (t) {
    return String(t == null ? "" : t).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  };
  var svg = function (contenido, clase) {
    return '<svg class="' + (clase || "ico") + '" viewBox="0 0 24 24" aria-hidden="true">' + contenido + "</svg>";
  };

  var SOL = svg('<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>', "");
  var LUNA = svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>', "");
  var FLECHA = '<svg class="plan-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';

  // Íconos del menú lateral real (apps/web/app/menu-lateral.tsx) + uno para Plan de cuentas.
  var ICO = {
    inicio: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    bandeja: '<path d="M4 5.5h16v13H4z"/><path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20"/>',
    resumen: '<rect x="4" y="4.5" width="16" height="15" rx="2"/><path d="M8 9h8M8 12.5h8M8 16h5"/>',
    tenencias: '<path d="M12 4 3.5 8.5 12 13l8.5-4.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>',
    compras: '<path d="M4 7.5h16M4 7.5l2 12h12l2-12M9 11v4M15 11v4M8 7.5 9.5 4h5L16 7.5"/>',
    ventas: '<path d="M6 4.5h12v15l-3-2-3 2-3-2-3 2z"/><path d="M9 9h6M9 12.5h6"/>',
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
    productos: '<path d="M4 8 12 4l8 4v8.5L12 20.5l-8-4z"/><path d="m4 8 8 4 8-4M12 12v8.5"/>',
    agentes: '<rect x="4.5" y="8" width="15" height="11" rx="2"/><path d="M12 8V4.5M9 12.5v1.5M15 12.5v1.5M2.5 12v3M21.5 12v3"/>',
    ia: '<path d="M11 5.5 12.8 10.7 18 12.5 12.8 14.3 11 19.5 9.2 14.3 4 12.5 9.2 10.7zM18.5 4v4M16.5 6h4"/>',
    sucursales: '<path d="M4 10v9.5h16V10M3 10l2-5.5h14L21 10z"/><path d="M9.5 19.5V14h5v5.5"/>',
    ajustar: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>'
  };
  var ico = function (nombre) { return svg(ICO[nombre] || ""); };

  // Menú actual de main (menu-catalogo.ts), con «Plan de cuentas» propuesto en Contabilidad y reportes.
  var MENU = [
    { fija: true, items: [{ clave: "inicio", etiqueta: "Inicio", icono: "inicio" }, { clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja", num: 2 }] },
    { titulo: "Mapa de movimientos", items: [{ clave: "resumen", etiqueta: "El resumen con los movimientos posibles", icono: "resumen", proximo: true }] },
    { titulo: "Finanzas", items: [
      { clave: "tenencias", etiqueta: "Mis tenencias", icono: "tenencias", hijos: [
        { clave: "cajas", etiqueta: "Cajas", proximo: true }, { clave: "bancos", etiqueta: "Bancos", proximo: true },
        { clave: "plataformas-cobro", etiqueta: "Plataformas de cobro", proximo: true },
        { clave: "plataformas-venta", etiqueta: "Plataformas de venta", proximo: true },
        { clave: "deliverys", etiqueta: "Deliverys", proximo: true }, { clave: "cheques-propios", etiqueta: "Cheques propios", proximo: true },
        { clave: "cheques-terceros", etiqueta: "Cheques de terceros", proximo: true }] },
      { clave: "compras", etiqueta: "Compras", icono: "compras", proximo: true },
      { clave: "arqueo", etiqueta: "Arqueos de caja", icono: "arqueo" },
      { clave: "financieros-varios", etiqueta: "Movimientos financieros varios", icono: "varios", proximo: true }] },
    { titulo: "Ventas", items: [{ clave: "pos", etiqueta: "Punto de venta (POS)", icono: "ventas", proximo: true }] },
    { titulo: "Productos", items: [{ clave: "productos", etiqueta: "Mis productos", icono: "productos", hijos: [
      { clave: "productos-reventa", etiqueta: "De reventa", proximo: true },
      { clave: "productos-fabricacion", etiqueta: "De fabricación propia", proximo: true }] }] },
    { titulo: "Contabilidad y reportes", items: [
      { clave: "diario", etiqueta: "Libro diario", icono: "movimientos" },
      { clave: "mayor", etiqueta: "Libro mayor", icono: "mayor" },
      { clave: "resultado", etiqueta: "Resultado", icono: "resultado" },
      { clave: "plan-cuentas", etiqueta: "Plan de cuentas", icono: "cuentas" },
      { clave: "cierre", etiqueta: "Cierre del mes", icono: "cierre", fijo: true }] },
    { titulo: "Importadores", descripcion: "Subir un archivo a mano", items: [
      { clave: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", hijos: [{ clave: "fudo", etiqueta: "Fudo" }] },
      { clave: "importar-planilla", etiqueta: "Movimientos desde planilla", icono: "importar" },
      { clave: "imp-bancos", etiqueta: "Bancos", icono: "banco", proximo: true }] },
    { titulo: "Conectores", descripcion: "Conexiones automáticas con clave", aviso: "Todavía sin conexiones automáticas · llega en R2", items: [
      { clave: "ia", etiqueta: "Inteligencia artificial", icono: "ia", proximo: true, abreTexto: "Todavía no hay ninguna conexión de este tipo." }] },
    { titulo: "Agentes", sinTitulo: true, items: [{ clave: "agentes", etiqueta: "Agentes", icono: "agentes", proximo: true }] },
    { titulo: "Configuración", fija: true, items: [
      { clave: "medios-pago", etiqueta: "Medios de pago", icono: "medios" },
      { clave: "nueva-cuenta", etiqueta: "Nueva cuenta", icono: "cuenta", soloDueno: true },
      { clave: "sucursales-turnos", etiqueta: "Sucursales y turnos", icono: "sucursales" },
      { clave: "personalizar-menu", etiqueta: "Personalizar menú", icono: "ajustar", soloDueno: true }] }
  ];

  var EMPRESAS = [["Café Ejemplo", "Gastronomía"], ["Panadería Ejemplo", "Gastronomía"], ["Almacén Ejemplo", "Comercio"], ["Estudio Ejemplo", "Servicios"]];
  var ESTADOS = [
    { id: "inicio", n: "Inicio" },
    { id: "arbol", n: "1 · Árbol por rubro" },
    { id: "buscar", n: "2 · Buscar y desactivadas" },
    { id: "detalle", n: "3 · Detalle" },
    { id: "mayor", n: "3b · Libro mayor" },
    { id: "renombrar", n: "4 · Renombrar" },
    { id: "desactivar", n: "5 · Desactivar" },
    { id: "desactivar-no", n: "5b · No se puede desactivar" },
    { id: "minima", n: "5c · Cuenta protegida" },
    { id: "desactivar-activo", n: "5d · Activo con saldo" },
    { id: "protegida-rol", n: "5e · Protegida con rol" },
    { id: "agregar", n: "6 · Agregar cuenta" },
    { id: "solo-lectura", n: "7 · Solo lectura" },
    { id: "celular", n: "8 · Celular" },
    { id: "reactivar", n: "9 · Reactivar cuenta" },
    { id: "reactivar-no", n: "9b · No se puede reactivar" }
  ];
  var TIPOS = { activo: "Activo", pasivo: "Pasivo", patrimonio: "Patrimonio neto", ingreso: "Ingreso", egreso: "Egreso" };
  var ROLES_ALTA_POR_TIPO = ["bancos_plataformas", "saldos_a_liquidar", "cc_clientes"];
  // Cuentas protegidas según la ficha #296: las mínimas de la visión no se renombran ni se desactivan;
  // las demás cuentas del plan base con rol se pueden renombrar pero no desactivar.
  var CUENTAS_PROTEGIDAS_VISION = [
    "1.1.01.01", "1.1.01.06", "1.1.05.02", "1.1.06.01", "2.1.02", "2.1.03.01",
    "2.1.06.01", "3.1.01", "3.1.02", "3.1.02.01", "3.2.01", "5.1.01", "5.5.03",
    "5.6.01", "5.6.02"
  ];
  var CUENTAS_PROTEGIDAS_ROL = [
    "1.1.01.03", "1.1.03.01", "1.1.04", "1.1.05", "1.1.05.01", "1.1.05.07",
    "1.2.02", "2.1.01.01", "2.1.06.04", "4.1.01", "4.1.02", "4.1.03",
    "5.2.01", "5.3.09"
  ];
  var CUENTAS_IVA = ["1.1.05.04", "1.1.05.05", "1.1.05.06", "2.1.04.04", "2.1.04.05"];
  var CONDICION_FISCAL_EJEMPLO = "monotributo";
  var SALDOS_INVENTADOS = { "1.1.01.01": 10000000, "1.1.01.03": 32000000, "1.2.05": 25000000, "5.3.01": 15000000 };
  var EN_MAPA_COBRO = { "1.1.01.01": true, "1.1.01.03": true };

  var est = {
    vista: "inicio", vistaBase: "inicio", soloLectura: false, cuentas: [],
    abiertos: {}, busqueda: "", verInactivas: false, detalle: null, mayorCodigo: null,
    dialogo: null, menuAbierto: false, menuGrupos: {}, selectorAbierto: false, reactivada: false
  };
  var relojNota = null;

  function pesos(centavos) {
    var abs = Math.abs(centavos);
    var entero = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, ".");
    return (centavos < 0 ? "−\u00a0" : "") + "$\u00a0" + entero + "," + ("0" + (abs % 100)).slice(-2);
  }
  function nota(texto) {
    var n = $(".nota-app");
    if (!n) return;
    n.textContent = texto;
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 6000);
  }

  // ---------- Tema ----------
  function aplicarTema(t) {
    document.documentElement.setAttribute("data-theme", t);
    var b = $(".selector-de-tema");
    if (!b) return;
    var oscuro = t === "dark";
    b.innerHTML = oscuro ? SOL : LUNA;
    b.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    b.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
  }
  function temaInicial() {
    var q = new URLSearchParams(location.search).get("tema");
    if (q === "oscuro" || q === "dark") return "dark";
    if (q === "claro" || q === "light") return "light";
    try { var g = localStorage.getItem(CLAVE_TEMA); if (g === "dark" || g === "light") return g; } catch (e) {}
    return "light";
  }
  function alternarTema() {
    var nuevo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    aplicarTema(nuevo);
    try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
  }

  // ---------- Datos y árbol ----------
  function clonarCuentas() {
    return CUENTAS_INICIALES.map(function (c) {
      var copia = Object.assign({}, c);
      copia.nombreOriginal = copia.propia ? null : copia.nombre;
      return copia;
    });
  }
  function padreDe(codigo) {
    var i = String(codigo).lastIndexOf(".");
    return i < 0 ? null : String(codigo).slice(0, i);
  }
  function cmpCodigo(a, b) {
    var pa = a.split("."), pb = b.split(".");
    for (var i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      var na = Number(pa[i] || 0), nb = Number(pb[i] || 0);
      if (na !== nb) return na - nb;
    }
    return pa.length - pb.length;
  }
  function cuenta(codigo) {
    for (var i = 0; i < est.cuentas.length; i += 1) if (est.cuentas[i].codigo === codigo) return est.cuentas[i];
    return null;
  }
  function hijosDe(codigo) {
    return est.cuentas.filter(function (c) { return padreDe(c.codigo) === codigo; }).sort(function (a, b) { return cmpCodigo(a.codigo, b.codigo); });
  }
  function raices() {
    return est.cuentas.filter(function (c) { return padreDe(c.codigo) === null; }).sort(function (a, b) { return cmpCodigo(a.codigo, b.codigo); });
  }
  function esGrupo(c) { return c.subcuentas === "rubro" || hijosDe(c.codigo).length > 0; }
  function esProtegidaVision(c) { return CUENTAS_PROTEGIDAS_VISION.indexOf(c.codigo) >= 0; }
  function esProtegidaRol(c) { return CUENTAS_PROTEGIDAS_ROL.indexOf(c.codigo) >= 0; }
  function esProtegida(c) { return esProtegidaVision(c) || esProtegidaRol(c); }
  function motivoProteccion(c) {
    if (esProtegidaVision(c)) return "La app la necesita para funcionar: no se puede renombrar ni desactivar.";
    if (esProtegidaRol(c)) return "La app la necesita para funcionar: no se puede desactivar.";
    return "";
  }
  function normalizar(t) {
    return String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  function ordenarCuentas() {
    est.cuentas.sort(function (a, b) { return cmpCodigo(a.codigo, b.codigo); });
  }
  function siguienteCodigo(padreCodigo) {
    var hijos = hijosDe(padreCodigo);
    var max = 49;
    hijos.forEach(function (h) {
      var ultimo = h.codigo.slice(padreCodigo.length + 1);
      if (/^\d{2,3}$/.test(ultimo)) max = Math.max(max, Number(ultimo));
    });
    return padreCodigo + "." + String(max + 1).padStart(2, "0");
  }
  function motivoBloqueo(c) {
    var proteccion = motivoProteccion(c);
    if (proteccion) return proteccion;
    if (EN_MAPA_COBRO[c.codigo]) {
      return "Se usa en el mapa de cobro. Cambiá ese mapa para que use otra cuenta y volvé a intentar.";
    }
    var saldo = SALDOS_INVENTADOS[c.codigo] || 0;
    if (saldo !== 0) {
      if (c.tipo === "ingreso" || c.tipo === "egreso") {
        return "Tiene movimientos en noviembre de 2026, que sigue abierto. Vas a poder desactivarla cuando cierres ese mes, si no queda nada pendiente que la use.";
      }
      return "Tiene saldo de " + pesos(saldo) + ". Para desactivarla, primero tiene que quedar en cero.";
    }
    return "";
  }
  function motivoBloqueoReactivar(c) {
    if (!c || c.activa) return "";
    var codigoPadre = padreDe(c.codigo);
    var padre = codigoPadre ? cuenta(codigoPadre) : null;
    if (padre && !padre.activa) {
      return "El rubro de arriba (" + padre.codigo + " " + padre.nombre + ") está inactivo. Primero reactivá ese rubro y después esta cuenta.";
    }
    if (CUENTAS_IVA.indexOf(c.codigo) >= 0 && CONDICION_FISCAL_EJEMPLO === "monotributo") {
      return "Es una cuenta de IVA y la condición fiscal vigente es monotributo. Para reactivarla tiene que cambiar la condición fiscal.";
    }
    if (c.codigo.indexOf("3.1.02.") === 0) {
      return "Las cuentas particulares de socios se reactivan desde su flujo, no desde acá.";
    }
    return "";
  }
  function puedeAgregar(c) {
    if (est.soloLectura || !c || !esGrupo(c) || !c.activa) return false;
    if (c.codigo === "1.1.05.07" || c.codigo === "2.1.06.04" || c.codigo === "3.1" || c.codigo === "3.2" || c.codigo === "3.1.02") return false;
    var actual = c;
    while (actual) {
      if (ROLES_ALTA_POR_TIPO.indexOf(actual.rol) >= 0) return false;
      actual = padreDe(actual.codigo) ? cuenta(padreDe(actual.codigo)) : null;
    }
    return true;
  }

  // ---------- Filtro ----------
  function crearFiltro() {
    return { q: normalizar(est.busqueda.trim()), verInactivas: est.verInactivas };
  }
  function cuentaVisible(c, filtro) {
    var hijos = hijosDe(c.codigo);
    if (esGrupo(c)) {
      if (filtro.q) return hijos.some(function (h) { return cuentaVisible(h, filtro); });
      if (!hijos.length) return true;
      return hijos.some(function (h) { return cuentaVisible(h, filtro); });
    }
    if (!filtro.verInactivas && !c.activa) return false;
    if (filtro.q && normalizar(c.codigo + " " + c.nombre).indexOf(filtro.q) < 0) return false;
    return true;
  }
  function contarVisibles(c, filtro) {
    if (!esGrupo(c)) return cuentaVisible(c, filtro) ? 1 : 0;
    return hijosDe(c.codigo).reduce(function (suma, h) { return suma + contarVisibles(h, filtro); }, 0);
  }
  function contarCuentas(c) {
    if (!esGrupo(c)) return 1;
    return hijosDe(c.codigo).reduce(function (suma, h) { return suma + contarCuentas(h); }, 0);
  }

  // ---------- Menú y selector ----------
  function renderSelector() {
    var cont = $("#selector-empresa");
    if (!cont) return;
    cont.innerHTML =
      '<button class="selector-actual" type="button" aria-expanded="' + (est.selectorAbierto ? "true" : "false") + '" aria-controls="lista-empresas" aria-label="Café Ejemplo, empresa activa">' +
        '<span class="empresa-distintivo distintivo-tono-2" aria-hidden="true">CE</span>' +
        '<span class="selector-texto"><strong>Café Ejemplo</strong><small>Empresa activa</small></span>' +
        '<svg class="selector-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>' +
      "</button>" +
      '<div id="lista-empresas" class="selector-panel"' + (est.selectorAbierto ? "" : " hidden") + '>' +
        '<p class="selector-lista-titulo">Tus empresas</p><ul class="selector-lista">' +
        EMPRESAS.map(function (e, i) {
          return '<li><a class="selector-opcion" href="#" data-empresa="' + esc(e[0]) + '"' + (i === 0 ? ' aria-current="true" aria-label="' + esc(e[0] + ", " + e[1] + ", empresa activa") + '"' : ' aria-label="' + esc(e[0] + ", " + e[1]) + '"') + '>' +
            '<span class="empresa-distintivo distintivo-tono-' + (i === 0 ? 2 : 3) + '" aria-hidden="true">' + e[0].split(" ").map(function (p) { return p[0]; }).join("") + "</span>" +
            '<span class="selector-opcion-texto"><strong>' + esc(e[0]) + "</strong><small>" + esc(e[1]) + "</small></span>" +
            (i === 0 ? '<svg class="selector-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8"/></svg>' : "") +
          "</a></li>";
        }).join("") + "</ul></div>";
  }

  function itemMenuHtml(item, sub) {
    if (item.soloDueno && est.soloLectura) return "";
    var clase = sub ? "menu-lateral-subitem" : "menu-lateral-item";
    var icono = !sub && item.icono ? ico(item.icono) : "";
    var marca = item.proximo ? '<span class="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>' : "";
    var nombre = "<span>" + esc(item.etiqueta) + "</span>";
    if (item.hijos || item.abreTexto) {
      var abierto = !!est.menuGrupos[item.clave];
      var dentro = item.hijos
        ? item.hijos.map(function (h) { return "<li>" + itemMenuHtml(h, true) + "</li>"; }).join("")
        : '<li class="menu-lateral-aviso">' + esc(item.abreTexto) + "</li>";
      return '<button type="button" class="' + clase + " menu-lateral-toggle" + (item.proximo ? " menu-lateral-proximo" : "") + '" data-menu-grupo="' + esc(item.clave) + '" aria-expanded="' + abierto + '" aria-controls="menu-lateral-sub-' + esc(item.clave) + '">' +
        icono + nombre + marca +
        '<svg class="menu-lateral-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>' +
      "</button>" +
      '<ul class="menu-lateral-subnivel" id="menu-lateral-sub-' + esc(item.clave) + '"' + (abierto ? "" : " hidden") + ">" + dentro + "</ul>";
    }
    if (item.proximo) return '<span class="' + clase + " menu-lateral-proximo\">" + icono + nombre + marca + "</span>";
    if (item.clave === "inicio") {
      return '<a class="' + clase + '" href="#inicio"' + (est.vista === "inicio" ? ' aria-current="page"' : "") + ' aria-label="Inicio">' + icono + nombre + "</a>";
    }
    if (item.clave === "mayor") {
      return '<a class="' + clase + '" href="#mayor"' + (est.vistaBase === "mayor" ? ' aria-current="page"' : "") + ' aria-label="Libro mayor">' + icono + nombre + "</a>";
    }
    if (item.clave === "plan-cuentas") {
      return '<a class="' + clase + '" href="#arbol"' + (est.vista !== "inicio" && est.vistaBase !== "mayor" ? ' aria-current="page"' : "") + ' aria-label="Plan de cuentas">' + icono + nombre + "</a>";
    }
    if (item.clave === "bandeja") {
      return '<a class="' + clase + '" href="#" data-en-app="Bandeja se abre igual que hoy." aria-label="Bandeja, 2 pendientes">' + icono + nombre + '<span class="menu-lateral-num" aria-hidden="true">2</span></a>';
    }
    return '<a class="' + clase + '" href="#" data-en-app="' + esc(item.etiqueta) + ' se abre igual que hoy.">' + icono + nombre + "</a>";
  }

  function renderMenu() {
    var nav = $("#menu-lateral-negocio");
    if (!nav) return;
    nav.setAttribute("data-abierto", est.menuAbierto ? "true" : "false");
    var boton = $(".menu-lateral-boton");
    if (boton) boton.setAttribute("aria-expanded", est.menuAbierto ? "true" : "false");
    nav.innerHTML = MENU.map(function (seccion) {
      var items = seccion.items.map(function (item) { return itemMenuHtml(item, false); }).filter(Boolean);
      if (!items.length) return "";
      return '<section class="menu-lateral-seccion">' +
        (seccion.titulo && !seccion.sinTitulo ? '<div class="menu-lateral-grupo-cab"><h2 class="menu-lateral-titulo">' + esc(seccion.titulo.toUpperCase()) + "</h2>" +
          (seccion.descripcion ? '<p class="menu-lateral-desc">' + esc(seccion.descripcion) + "</p>" : "") + "</div>" : "") +
        (seccion.aviso ? '<p class="menu-lateral-aviso">' + esc(seccion.aviso) + "</p>" : "") +
        '<ul class="menu-lateral-lista">' + items.map(function (h) { return "<li>" + h + "</li>"; }).join("") + "</ul></section>";
    }).join("");
  }

  function renderRecorrido() {
    var nav = $("#recorrido");
    if (!nav) return;
    nav.innerHTML = '<span class="recorrido-titulo">Recorrido</span>' + ESTADOS.map(function (e) {
      return '<a href="#' + e.id + '"' + (est.vista === e.id ? ' aria-current="page"' : "") + ">" + esc(e.n) + "</a>";
    }).join("");
  }

  // ---------- Inicio ----------
  function htmlInicio() {
    var kpi = function (etiqueta, importe, detalle, clase, chico) {
      return '<section class="tarjeta inicio-bloque inicio-bloque--kpi ' + (clase || "") + '">' +
        '<div class="inicio-bloque-cuerpo"><p class="etiqueta">/ ' + esc(etiqueta) + ' :</p>' +
        '<p class="inicio-kpi' + (chico ? " inicio-kpi--chico" : "") + '">' + importe + "</p>" +
        '<p class="inicio-compara">' + detalle + "</p></div></section>";
    };
    return '<div class="inicio-modular">' +
      '<header class="inicio-encabezado"><div>' +
        '<p class="etiqueta">/ Inicio · Café Ejemplo :</p>' +
        '<h1 class="titulo">Cómo viene noviembre 2026</h1>' +
      "</div><div class=\"inicio-controles\">" +
        '<form class="inicio-mes-form" onsubmit="return false">' +
          '<label for="inicio-mes" class="etiqueta">Mes</label>' +
          '<select id="inicio-mes" name="mes"><option>octubre 2026</option><option selected>noviembre 2026</option><option>diciembre 2026</option></select>' +
          '<button type="button" class="boton boton--secundario boton--chico" data-en-app="Cambiar de mes funciona igual que hoy.">Ver</button>' +
        "</form></div></header>" +
      '<div class="inicio-grid">' +
        kpi("Ventas del mes", pesos(40000000), "<span class=\"inicio-compara-item\">Sin propinas</span>", "inicio-bloque--tinta") +
        kpi("Resultado del mes", pesos(18200000), "<span class=\"inicio-compara-item\">Margen <strong>45,5 %</strong> sobre ingresos netos</span>") +
        kpi("Propinas del mes", pesos(1850000), "<span class=\"inicio-compara-item\">Repartidas <strong>" + pesos(1850000) + "</strong></span>", "", true) +
        kpi("Ticket promedio", pesos(425000), "<span class=\"inicio-compara-item\">94 tickets</span>", "", true) +
        '<section class="tarjeta inicio-bloque inicio-bloque--ancho" aria-label="Cierre de noviembre 2026">' +
          '<div class="inicio-bloque-cuerpo">' +
            '<div class="inicio-cab-bloque"><h2>Cierre de noviembre 2026</h2><span class="etiqueta">/ Abierto :</span></div>' +
            '<ul class="inicio-cierre-lista">' +
              "<li><strong>2</strong><span>Propuestas pendientes</span></li>" +
              "<li><strong>0</strong><span>Medios de pago sin asignar</span></li>" +
              "<li><strong>2</strong><span>Controles pendientes</span></li>" +
            "</ul>" +
            '<div class="acciones inicio-cierre-acciones">' +
              '<button type="button" class="boton boton--secundario boton--chico" data-en-app="Ir a la bandeja se abre igual que hoy.">Ir a la bandeja</button>' +
              '<button type="button" class="boton boton--secundario boton--chico" data-en-app="Ver resultado se abre igual que hoy.">Ver resultado</button>' +
              '<button type="button" class="boton boton--secundario boton--chico" data-en-app="Ver cierre se abre igual que hoy.">Ver cierre</button>' +
            "</div>" +
          "</div>" +
        "</section>" +
      "</div></div>";
  }

  // ---------- 1, 2, 6, 8 · Árbol ----------
  function cabeceraGrupo(c, total, conHijos, esRaiz, abierto, filtro) {
    var texto = total === 0 ? "Sin cuentas" : total === 1 ? "1 cuenta" : total + " cuentas";
    var contenido = FLECHA + '<span class="plan-codigo">' + esc(c.codigo) + '</span><span class="plan-grupo-nombre">' + esc(c.nombre) + '</span><span class="plan-cuenta-num">' + texto + "</span>";
    var toggle = conHijos
      ? '<button type="button" class="plan-toggle" data-toggle="' + esc(c.codigo) + '" aria-expanded="' + (abierto ? "true" : "false") + '" aria-controls="plan-grupo-' + esc(c.codigo) + '">' + contenido + "</button>"
      : '<div class="plan-toggle">' + contenido + "</div>";
    var agregar = (conHijos && abierto && !esRaiz && !filtro.q && puedeAgregar(c))
      ? '<button type="button" class="plan-agregar" data-agregar="' + esc(c.codigo) + '" aria-label="Agregar cuenta en ' + esc(c.codigo + " " + c.nombre) + '">+ Agregar cuenta</button>'
      : "";
    return '<div class="' + (esRaiz ? "plan-rubro-cab" : "plan-grupo-cab") + '">' + toggle + agregar + "</div>";
  }

  function renderGrupo(c, nivel, filtro) {
    if (!cuentaVisible(c, filtro)) return "";
    var esRaiz = nivel === 0;
    var hijos = hijosDe(c.codigo).filter(function (h) { return cuentaVisible(h, filtro); });
    var total = contarVisibles(c, filtro);
    if (!hijos.length) {
      return '<div class="' + (esRaiz ? "plan-rubro" : "plan-grupo") + '">' + cabeceraGrupo(c, total, false, esRaiz, false, filtro) + "</div>";
    }
    var abierto = filtro.q ? true : est.abiertos[c.codigo] !== false;
    var cuerpo = abierto
      ? '<div id="plan-grupo-' + esc(c.codigo) + '" class="' + (esRaiz ? "" : "plan-grupo-cuerpo") + '">' + hijos.map(function (h) { return renderNodo(h, nivel + 1, filtro); }).join("") + "</div>"
      : "";
    var cab = cabeceraGrupo(c, total, true, esRaiz, abierto, filtro);
    return esRaiz ? '<section class="plan-rubro">' + cab + cuerpo + "</section>"
      : '<div class="plan-grupo">' + cab + cuerpo + "</div>";
  }

  function filaCuenta(c) {
    var marcas = "";
    if (c.propia) marcas += '<span class="plan-marca plan-marca--propia">Propia</span>';
    if (!c.activa) marcas += '<span class="plan-marca plan-marca--inactiva">Inactiva</span>';
    var renglon = c.renglon && RENGLONES[c.renglon]
      ? '<span class="plan-renglon">Resultado: <strong>' + esc(RENGLONES[c.renglon]) + "</strong></span>"
      : "";
    return '<button type="button" class="plan-fila' + (c.activa ? "" : " plan-fila--inactiva") + '" data-cuenta="' + esc(c.codigo) + '" aria-label="Ver detalle de ' + esc(c.codigo + " " + c.nombre) + '">' +
      '<span class="plan-codigo">' + esc(c.codigo) + "</span>" +
      '<span class="plan-nombre">' + esc(c.nombre) + "</span>" +
      '<span class="plan-fila-lado">' + renglon + (marcas ? '<span class="plan-marcas">' + marcas + "</span>" : "") + "</span>" +
    "</button>";
  }

  function renderNodo(c, nivel, filtro) {
    if (esGrupo(c)) return renderGrupo(c, nivel, filtro);
    if (!cuentaVisible(c, filtro)) return "";
    var hijos = hijosDe(c.codigo).filter(function (h) { return cuentaVisible(h, filtro); });
    var hijosHtml = hijos.length
      ? '<div class="plan-grupo-cuerpo">' + hijos.map(function (h) { return renderNodo(h, nivel + 1, filtro); }).join("") + "</div>"
      : "";
    return '<div class="plan-cuenta-bloque">' + filaCuenta(c) + hijosHtml + "</div>";
  }

  function htmlArbol() {
    var filtro = crearFiltro();
    var cuentasHoja = est.cuentas.filter(function (c) { return !esGrupo(c); });
    var visibles = cuentasHoja.filter(function (c) { return cuentaVisible(c, filtro); }).length;
    var inactivasOcultas = !est.verInactivas ? cuentasHoja.filter(function (c) { return !c.activa; }).length : 0;
    var resumen = filtro.q
      ? (visibles === 1 ? "1 cuenta encontrada." : visibles + " cuentas encontradas.")
      : "Mostrando " + visibles + " de " + cuentasHoja.length + " cuentas.";
    if (inactivasOcultas) resumen += " " + inactivasOcultas + " desactivadas ocultas.";
    var cuerpo = raices().map(function (r) { return renderGrupo(r, 0, filtro); }).filter(Boolean).join("");
    if (!cuerpo) {
      cuerpo = '<div class="plan-vacio" role="status">' +
        "<h2>No encontramos cuentas con «" + esc(est.busqueda) + "».</h2>" +
        '<p class="ayuda">Probá con un código o un nombre. Si buscás una cuenta desactivada, marcá «Ver desactivadas».</p>' +
        "</div>";
    }
    var banner = est.soloLectura
      ? '<p class="aviso" role="note"><strong>Solo lectura.</strong> Podés ver el plan de cuentas. Para crear, renombrar o desactivar cuentas necesitás ser la persona dueña del libro.</p>'
      : "";
    return '<div class="pagina plan-pagina">' +
      '<header class="plan-cabecera">' +
        '<p class="etiqueta">/ Contabilidad y reportes · Plan de cuentas :</p>' +
        '<h1 class="titulo">Plan de cuentas</h1>' +
        '<p class="bajada">Todas las cuentas del libro, ordenadas por rubro. Tocá una cuenta para ver su detalle o ir a sus movimientos.</p>' +
      "</header>" +
      banner +
      '<section class="plan-herramientas" aria-label="Buscar y filtrar cuentas">' +
        '<div class="plan-busqueda">' +
          '<label for="plan-buscar">Buscar</label>' +
          '<input id="plan-buscar" type="search" value="' + esc(est.busqueda) + '" placeholder="Nombre o código. Ej. 5.3.01" autocomplete="off">' +
        "</div>" +
        '<label class="casilla plan-filtro" for="plan-inactivas">' +
          '<input id="plan-inactivas" type="checkbox"' + (est.verInactivas ? " checked" : "") + ">" +
          "<span>Ver desactivadas</span>" +
        "</label>" +
      "</section>" +
      '<div class="plan-resumen-fila"><p class="plan-resumen" role="status">' + esc(resumen) + '</p><span class="etiqueta">/ ' + (filtro.q ? "Búsqueda" : "Plan del negocio") + " :</span></div>" +
      '<div class="plan-rubros">' + cuerpo + "</div>" +
    "</div>";
  }

  // ---------- 3 y 7 · Detalle ----------
  function htmlDetalle(codigo) {
    var c = cuenta(codigo);
    if (!c || esGrupo(c)) return htmlArbol();
    var padre = padreDe(c.codigo) ? cuenta(padreDe(c.codigo)) : null;
    var renglon = c.renglon && RENGLONES[c.renglon] ? RENGLONES[c.renglon] : null;
    var esResultado = c.tipo === "ingreso" || c.tipo === "egreso";
    var protegidaVision = esProtegidaVision(c);
    var protegida = esProtegida(c);
    var botones = "";
    if (!est.soloLectura) {
      if (!protegidaVision) botones += '<button type="button" class="boton boton--secundario boton--chico" data-renombrar="' + esc(c.codigo) + '">Renombrar</button>';
      if (c.activa) {
        if (!protegida) botones += '<button type="button" class="boton boton--secundario boton--chico plan-boton-peligro" data-desactivar="' + esc(c.codigo) + '">Desactivar cuenta</button>';
      } else {
        botones += '<button type="button" class="boton boton--tinta boton--chico" data-reactivar="' + esc(c.codigo) + '">Reactivar cuenta</button>';
      }
      if (puedeAgregar(c)) botones += '<button type="button" class="boton boton--tinta boton--chico" data-agregar="' + esc(c.codigo) + '">Agregar una cuenta</button>';
    }
    var banner = est.soloLectura
      ? '<p class="aviso" role="note"><strong>Solo lectura.</strong> Podés ver esta cuenta y sus movimientos. Para renombrarla, desactivarla, reactivarla o crear cuentas, necesitás ser la persona dueña del libro.</p>'
      : "";
    var motivoProtegida = motivoProteccion(c);
    var proteccion = motivoProtegida
      ? '<p class="aviso" role="note"><strong>Cuenta protegida.</strong> ' + esc(motivoProtegida) + '</p>'
      : "";
    var avisoReactivada = est.reactivada && c.activa
      ? '<p class="aviso" role="note"><strong>Cuenta reactivada.</strong> Vuelve a estar activa con el mismo código, nombre y renglón: ya se puede elegir en movimientos nuevos.</p>'
      : "";
    var renglonHtml = renglon
      ? "<strong>" + esc(renglon) + "</strong>" + '<p class="ayuda">' + (c.propia ? "Lo hereda de la cuenta de arriba." : "Lo define el plan base; no se cambia desde acá.") + "</p>"
      : (esResultado ? "Sin renglón asignado" : "No va al Resultado");
    return '<div class="pagina plan-pagina">' +
      '<button type="button" class="plan-volver" data-volver>← Volver al plan de cuentas</button>' +
      banner +
      '<header class="plan-detalle-cab">' +
        "<div>" +
          '<p class="etiqueta">/ Contabilidad y reportes · Plan de cuentas :</p>' +
          '<div class="plan-detalle-titulo"><span class="plan-codigo plan-codigo--grande">' + esc(c.codigo) + '</span><h1 class="titulo">' + esc(c.nombre) + "</h1></div>" +
          '<div class="plan-marcas">' +
            '<span class="plan-marca">' + (c.propia ? "Propia de este libro" : "Del plan base") + "</span>" +
            '<span class="plan-marca ' + (c.activa ? "plan-marca--activa" : "plan-marca--inactiva") + '">' + (c.activa ? "Activa" : "Inactiva") + "</span>" +
            (protegida ? '<span class="plan-marca">Cuenta protegida</span>' : "") +
            (c.moneda ? '<span class="plan-marca">' + esc(c.moneda) + "</span>" : "") +
          "</div>" +
          (c.nombreOriginal && c.nombreOriginal !== c.nombre
            ? '<p class="ayuda plan-original">Nombre en el plan base: <strong>' + esc(c.nombreOriginal) + "</strong></p>" : "") +
        "</div>" +
        (botones ? '<div class="plan-acciones">' + botones + "</div>" : "") +
      "</header>" +
      proteccion +
      avisoReactivada +
      (!c.activa ? '<p class="aviso" role="note">Esta cuenta está inactiva: no se puede elegir en movimientos nuevos ni acepta reversas de asientos viejos. Se conserva su historial.</p>' : "") +
      '<section class="tarjeta plan-datos" aria-labelledby="plan-datos-titulo">' +
        '<h2 class="plan-seccion-titulo" id="plan-datos-titulo">Datos de la cuenta</h2>' +
        '<dl class="plan-dl">' +
          "<div><dt>Código</dt><dd class=\"plan-codigo\">" + esc(c.codigo) + "</dd></div>" +
          "<div><dt>Tipo</dt><dd>" + esc(TIPOS[c.tipo] || c.tipo) + "</dd></div>" +
          "<div><dt>Rubro de arriba</dt><dd>" + (padre ? esc(padre.codigo + " " + padre.nombre) : "—") + "</dd></div>" +
          "<div><dt>Va al Resultado</dt><dd>" + renglonHtml + "</dd></div>" +
          "<div><dt>Moneda</dt><dd>" + esc(c.moneda || "—") + "</dd></div>" +
          "<div><dt>Origen</dt><dd>" + (c.propia ? "Propia de este libro" : "Del plan base") + "</dd></div>" +
        "</dl>" +
      "</section>" +
      '<section class="tarjeta plan-movimientos" aria-labelledby="plan-mov-titulo">' +
        '<div><h2 class="plan-seccion-titulo" id="plan-mov-titulo">Movimientos</h2>' +
        '<p class="ayuda">Los movimientos de esta cuenta están en el Libro mayor.</p></div>' +
        '<a class="boton boton--secundario boton--chico" href="#mayor" data-mayor="' + esc(c.codigo) + '">Ver movimientos en el Libro mayor</a>' +
      "</section>" +
    "</div>";
  }

  // ---------- 3b · Libro mayor (referencia de pantalla existente) ----------
  function htmlMayor(codigo) {
    var c = cuenta(codigo) || cuenta("5.3.01");
    var filas = c.codigo === "5.3.01"
      ? '<tr><td data-etiqueta="Fecha">03/11/2026</td><td data-etiqueta="Detalle">Alquiler del local</td><td data-etiqueta="Debe" class="num">' + pesos(15000000) + '</td><td data-etiqueta="Haber" class="num">—</td><td data-etiqueta="Saldo" class="num">' + pesos(15000000) + "</td></tr>"
      : '<tr><td data-etiqueta="Fecha">—</td><td data-etiqueta="Detalle">Sin movimientos en noviembre 2026</td><td data-etiqueta="Debe" class="num">—</td><td data-etiqueta="Haber" class="num">—</td><td data-etiqueta="Saldo" class="num">—</td></tr>';
    return '<div class="pagina plan-pagina">' +
      '<button type="button" class="plan-volver" data-volver-detalle="' + esc(c.codigo) + '">← Volver al detalle de la cuenta</button>' +
      '<header class="plan-cabecera">' +
        '<p class="etiqueta">/ Libro mayor · Café Ejemplo :</p>' +
        '<h1 class="titulo">' + esc(c.codigo + " " + c.nombre) + ", noviembre 2026</h1>" +
        '<p class="bajada">Los movimientos al debe y al haber de la cuenta, con el saldo al cierre de cada día.</p>' +
      "</header>" +
      '<p class="aviso" role="note">Pantalla que ya existe en la app. Acá se muestra como referencia del enlace desde el detalle; los datos son inventados.</p>' +
      '<section class="tarjeta" aria-labelledby="plan-mayor-titulo">' +
        '<h2 class="plan-seccion-titulo" id="plan-mayor-titulo">Movimientos de noviembre 2026</h2>' +
        '<div class="tabla-scroll"><table class="plan-mayor-tabla" aria-label="Libro mayor de ' + esc(c.codigo + " " + c.nombre) + '">' +
          '<thead><tr><th scope="col">Fecha</th><th scope="col">Detalle</th><th scope="col" class="num">Debe</th><th scope="col" class="num">Haber</th><th scope="col" class="num">Saldo</th></tr></thead>' +
          "<tbody>" + filas + "</tbody>" +
        "</table></div>" +
      "</section>" +
    "</div>";
  }

  // ---------- Diálogos ----------
  function htmlDialogo(d) {
    if (d.tipo === "renombrar") {
      var c = cuenta(d.codigo) || { nombre: "" };
      return '<form class="plan-dialogo-form" id="plan-dialogo-form" novalidate>' +
        '<h2 id="plan-dialogo-titulo">Renombrar cuenta</h2>' +
        '<p class="plan-dialogo-cuenta"><span class="plan-codigo">' + esc(c.codigo) + "</span> " + esc(c.nombre) + "</p>" +
        '<div class="campo"><label for="plan-nombre">Nombre nuevo</label>' +
        '<input id="plan-nombre" name="nombre" type="text" maxlength="120" autocomplete="off" placeholder="Ej. Luz y gas" value="' + esc(d.nombre) + '">' +
        '<p class="ayuda">De 1 a 120 caracteres. El código no cambia y los movimientos siguen en esta cuenta.</p></div>' +
        (d.error ? '<p class="aviso aviso--alerta" role="alert">' + esc(d.error) + "</p>" : "") +
        '<div class="plan-dialogo-acciones">' +
          '<button type="button" class="boton boton--secundario" data-cerrar-dialogo>Cancelar</button>' +
          '<button type="submit" class="boton boton--tinta">Guardar nombre</button>' +
        "</div></form>";
    }
    if (d.tipo === "desactivar") {
      var cd = cuenta(d.codigo) || { nombre: "" };
      return '<form class="plan-dialogo-form" id="plan-dialogo-form">' +
        '<h2 id="plan-dialogo-titulo">Desactivar cuenta</h2>' +
        '<p class="plan-dialogo-cuenta"><span class="plan-codigo">' + esc(cd.codigo) + "</span> " + esc(cd.nombre) + "</p>" +
        '<p class="ayuda">La cuenta queda inactiva: no se puede elegir en movimientos nuevos y tampoco acepta reversas de asientos viejos. Los movimientos que ya tiene se conservan.</p>' +
        '<p class="aviso">Para revertir un asiento viejo o volver a usarla, primero hay que reactivarla. La podés reactivar después, con el mismo código. Se puede seguir viendo si marcás «Ver desactivadas».</p>' +
        '<div class="plan-dialogo-acciones">' +
          '<button type="button" class="boton boton--secundario" data-cerrar-dialogo>Cancelar</button>' +
          '<button type="submit" class="boton boton--fuego">Desactivar cuenta</button>' +
        "</div></form>";
    }
    if (d.tipo === "reactivar") {
      var cr = cuenta(d.codigo) || { nombre: "" };
      return '<form class="plan-dialogo-form" id="plan-dialogo-form">' +
        '<h2 id="plan-dialogo-titulo">Reactivar cuenta</h2>' +
        '<p class="plan-dialogo-cuenta"><span class="plan-codigo">' + esc(cr.codigo) + "</span> " + esc(cr.nombre) + "</p>" +
        '<p class="ayuda">Vuelve a estar activa con el mismo código, nombre y renglón. Se puede elegir en movimientos nuevos y conserva su historial.</p>' +
        '<p class="ayuda">Si el rubro de arriba está inactivo, primero se reactiva ese.</p>' +
        '<div class="plan-dialogo-acciones">' +
          '<button type="button" class="boton boton--secundario" data-cerrar-dialogo>Cancelar</button>' +
          '<button type="submit" class="boton boton--tinta">Reactivar cuenta</button>' +
        "</div></form>";
    }
    if (d.tipo === "bloqueo-reactivar") {
      var crb = cuenta(d.codigo) || { nombre: "" };
      var motivoRe = d.motivo || motivoBloqueoReactivar(crb);
      return '<div class="plan-dialogo-form">' +
        '<h2 id="plan-dialogo-titulo">No se puede reactivar ' + esc(crb.codigo + " " + crb.nombre) + "</h2>" +
        '<p class="aviso aviso--alerta" role="alert">' + esc(motivoRe) + "</p>" +
        '<p class="ayuda">Mientras tanto la cuenta sigue inactiva y no se puede elegir en movimientos nuevos.</p>' +
        '<div class="plan-dialogo-acciones">' +
          '<button type="button" class="boton boton--secundario" data-cerrar-dialogo>Entendido</button>' +
        "</div></div>";
    }
    if (d.tipo === "bloqueo") {
      var cb = cuenta(d.codigo) || { nombre: "" };
      var motivo = d.motivo || motivoBloqueo(cb);
      return '<div class="plan-dialogo-form">' +
        '<h2 id="plan-dialogo-titulo">No se puede desactivar ' + esc(cb.codigo + " " + cb.nombre) + "</h2>" +
        '<p class="aviso aviso--alerta" role="alert">' + esc(motivo) + "</p>" +
        '<p class="ayuda">Podés ver sus movimientos en el Libro mayor.</p>' +
        '<div class="plan-dialogo-acciones">' +
          '<button type="button" class="boton boton--secundario" data-cerrar-dialogo>Entendido</button>' +
          '<button type="button" class="boton boton--tinta" data-mayor="' + esc(cb.codigo) + '">Ver movimientos en el Libro mayor</button>' +
        "</div></div>";
    }
    if (d.tipo === "agregar") {
      var padre = cuenta(d.padre);
      var codigoNuevo = padre ? siguienteCodigo(padre.codigo) : "";
      var renglonPadre = padre && padre.renglon && RENGLONES[padre.renglon] ? RENGLONES[padre.renglon] : "No va al Resultado";
      return '<form class="plan-dialogo-form" id="plan-dialogo-form" novalidate>' +
        '<h2 id="plan-dialogo-titulo">Nueva cuenta en ' + esc(padre ? padre.codigo + " " + padre.nombre : "") + "</h2>" +
        '<p class="ayuda">Va a quedar dentro de este rubro.</p>' +
        '<div class="campo"><label for="plan-nombre">Nombre</label>' +
        '<input id="plan-nombre" name="nombre" type="text" maxlength="120" autocomplete="off" placeholder="Ej. Limpieza de vidrieras" value="' + esc(d.nombre) + '">' +
        '<p class="ayuda">De 1 a 120 caracteres.</p></div>' +
        '<div class="campo"><label for="plan-moneda">Moneda</label>' +
        '<select id="plan-moneda" name="moneda"><option value="ARS"' + (d.moneda !== "USD" ? " selected" : "") + '>ARS</option><option value="USD"' + (d.moneda === "USD" ? " selected" : "") + ">USD</option></select></div>" +
        '<div class="plan-previa">' +
          "<p><strong>Código estimado:</strong> <span class=\"plan-codigo\">" + esc(codigoNuevo) + "</span> · lo confirma el sistema al guardar.</p>" +
          "<p><strong>Va al Resultado:</strong> " + esc(renglonPadre) + " · lo hereda de " + esc(padre ? padre.codigo + " " + padre.nombre : "") + ".</p>" +
          '<p class="ayuda">No se elige el renglón: las cuentas propias van al mismo renglón que la cuenta de arriba.</p>' +
        "</div>" +
        (d.error ? '<p class="aviso aviso--alerta" role="alert">' + esc(d.error) + "</p>" : "") +
        '<div class="plan-dialogo-acciones">' +
          '<button type="button" class="boton boton--secundario" data-cerrar-dialogo>Cancelar</button>' +
          '<button type="submit" class="boton boton--tinta">Crear cuenta</button>' +
        "</div></form>";
    }
    return "";
  }

  function sincronizarDialogo() {
    var dlg = $("#plan-dialogo");
    if (!dlg) return;
    if (!est.dialogo) {
      if (dlg.open) dlg.close();
      dlg.innerHTML = "";
      return;
    }
    dlg.innerHTML = htmlDialogo(est.dialogo);
    if (!dlg.open) {
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
    }
  }
  function cerrarDialogo() {
    est.dialogo = null;
    pintar();
  }

  // ---------- Pintar ----------
  function pintar(opts) {
    opts = opts || {};
    renderSelector();
    renderMenu();
    renderRecorrido();
    var cont = $("#contenido");
    if (!cont) return;
    if (est.vistaBase === "inicio") cont.innerHTML = htmlInicio();
    else if (est.vistaBase === "detalle") cont.innerHTML = htmlDetalle(est.detalle);
    else if (est.vistaBase === "mayor") cont.innerHTML = htmlMayor(est.mayorCodigo);
    else cont.innerHTML = htmlArbol();
    sincronizarDialogo();
    if (opts.foco) {
      var el = document.getElementById(opts.foco);
      if (el) {
        el.focus();
        if (el.setSelectionRange && el.value) el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }

  // ---------- Estados ----------
  function todosAbiertos(valor) {
    var mapa = {};
    est.cuentas.forEach(function (c) { if (esGrupo(c)) mapa[c.codigo] = valor; });
    return mapa;
  }
  function soloAbiertos(codigos) {
    est.abiertos = todosAbiertos(false);
    codigos.forEach(function (c) { est.abiertos[c] = true; });
  }
  function iniciarVista(vista) {
    est.vista = vista;
    est.cuentas = clonarCuentas();
    ordenarCuentas();
    est.soloLectura = false;
    est.abiertos = todosAbiertos(true);
    est.busqueda = "";
    est.verInactivas = false;
    est.detalle = "5.3.01";
    est.mayorCodigo = "5.3.01";
    est.vistaBase = "arbol";
    est.dialogo = null;
    est.menuAbierto = false;
    est.selectorAbierto = false;
    est.reactivada = false;
    if (vista === "inicio") { est.vistaBase = "inicio"; return; }
    if (vista === "arbol") return;
    if (vista === "buscar") { est.busqueda = "iva"; est.verInactivas = true; return; }
    if (vista === "detalle") { est.vistaBase = "detalle"; est.detalle = "5.3.01"; return; }
    if (vista === "mayor") { est.vistaBase = "mayor"; est.mayorCodigo = "5.3.01"; return; }
    if (vista === "renombrar") {
      est.vistaBase = "detalle"; est.detalle = "5.3.02";
      est.dialogo = { tipo: "renombrar", codigo: "5.3.02", nombre: "Energía eléctrica", error: "" };
      return;
    }
    if (vista === "desactivar") {
      est.vistaBase = "detalle"; est.detalle = "5.3.50";
      est.dialogo = { tipo: "desactivar", codigo: "5.3.50" };
      return;
    }
    if (vista === "desactivar-no") {
      est.vistaBase = "detalle"; est.detalle = "5.3.01";
      var c01 = cuenta("5.3.01");
      est.dialogo = { tipo: "bloqueo", codigo: "5.3.01", motivo: motivoBloqueo(c01) };
      return;
    }
    if (vista === "minima") {
      est.vistaBase = "detalle"; est.detalle = "1.1.01.01";
      return;
    }
    if (vista === "desactivar-activo") {
      est.vistaBase = "detalle"; est.detalle = "1.2.05";
      var cAct = cuenta("1.2.05");
      est.dialogo = { tipo: "bloqueo", codigo: "1.2.05", motivo: motivoBloqueo(cAct) };
      return;
    }
    if (vista === "protegida-rol") {
      est.vistaBase = "detalle"; est.detalle = "4.1.01";
      return;
    }
    if (vista === "agregar") {
      est.vistaBase = "arbol";
      soloAbiertos(["5", "5.3"]);
      est.dialogo = { tipo: "agregar", padre: "5.3", nombre: "Limpieza de vidrieras", moneda: "ARS", error: "" };
      return;
    }
    if (vista === "solo-lectura") {
      est.soloLectura = true; est.vistaBase = "detalle"; est.detalle = "5.3.01";
      return;
    }
    if (vista === "celular") {
      est.vistaBase = "arbol";
      soloAbiertos(["5", "5.3"]);
      return;
    }
    if (vista === "reactivar") {
      est.vistaBase = "detalle"; est.detalle = "5.3.50";
      var cRe = cuenta("5.3.50");
      if (cRe) cRe.activa = false;
      est.dialogo = { tipo: "reactivar", codigo: "5.3.50" };
      return;
    }
    if (vista === "reactivar-no") {
      est.vistaBase = "detalle"; est.detalle = "1.1.05.04";
      var cIva = cuenta("1.1.05.04");
      est.dialogo = { tipo: "bloqueo-reactivar", codigo: "1.1.05.04", motivo: motivoBloqueoReactivar(cIva) };
      return;
    }
  }
  function vistaActual() {
    var h = String(location.hash || "").replace(/^#/, "");
    for (var i = 0; i < ESTADOS.length; i += 1) if (ESTADOS[i].id === h) return h;
    return "inicio";
  }

  // ---------- Interacción ----------
  document.addEventListener("click", function (evento) {
    var objetivo = evento.target;
    if (!(objetivo instanceof Element)) return;

    var tema = objetivo.closest(".selector-de-tema");
    if (tema) { alternarTema(); return; }

    var selector = objetivo.closest(".selector-actual");
    if (selector) {
      est.selectorAbierto = !est.selectorAbierto;
      est.menuAbierto = false;
      pintar();
      return;
    }
    var empresa = objetivo.closest("[data-empresa]");
    if (empresa) {
      evento.preventDefault();
      est.selectorAbierto = false;
      pintar();
      nota("En la maqueta, cambiar de empresa abre el plan de cuentas de esa empresa.");
      return;
    }
    var menuBoton = objetivo.closest(".menu-lateral-boton");
    if (menuBoton) {
      est.menuAbierto = !est.menuAbierto;
      est.selectorAbierto = false;
      renderMenu();
      return;
    }
    var menuGrupo = objetivo.closest("[data-menu-grupo]");
    if (menuGrupo) {
      var clave = menuGrupo.getAttribute("data-menu-grupo");
      est.menuGrupos[clave] = !est.menuGrupos[clave];
      renderMenu();
      return;
    }
    var enApp = objetivo.closest("[data-en-app]");
    if (enApp) {
      evento.preventDefault();
      nota(enApp.getAttribute("data-en-app"));
      return;
    }
    var toggle = objetivo.closest("[data-toggle]");
    if (toggle) {
      var cod = toggle.getAttribute("data-toggle");
      est.abiertos[cod] = !(est.abiertos[cod] !== false);
      pintar();
      return;
    }
    var fila = objetivo.closest("[data-cuenta]");
    if (fila) {
      est.detalle = fila.getAttribute("data-cuenta");
      est.vistaBase = "detalle";
      est.mensaje = "";
      est.reactivada = false;
      pintar();
      window.scrollTo(0, 0);
      return;
    }
    var volver = objetivo.closest("[data-volver]");
    if (volver) {
      est.vistaBase = "arbol";
      est.detalle = null;
      est.reactivada = false;
      pintar();
      window.scrollTo(0, 0);
      return;
    }
    var volverDetalle = objetivo.closest("[data-volver-detalle]");
    if (volverDetalle) {
      est.detalle = volverDetalle.getAttribute("data-volver-detalle");
      est.vistaBase = "detalle";
      pintar();
      window.scrollTo(0, 0);
      return;
    }
    var reactivar = objetivo.closest("[data-reactivar]");
    if (reactivar) {
      var cRe = cuenta(reactivar.getAttribute("data-reactivar"));
      if (!cRe) return;
      var motivoRe = motivoBloqueoReactivar(cRe);
      est.dialogo = motivoRe
        ? { tipo: "bloqueo-reactivar", codigo: cRe.codigo, motivo: motivoRe }
        : { tipo: "reactivar", codigo: cRe.codigo };
      pintar();
      return;
    }
    var renombrar = objetivo.closest("[data-renombrar]");
    if (renombrar) {
      var cr = cuenta(renombrar.getAttribute("data-renombrar"));
      if (!cr || esProtegidaVision(cr)) return;
      est.dialogo = { tipo: "renombrar", codigo: cr.codigo, nombre: cr.nombre, error: "" };
      pintar({ foco: "plan-nombre" });
      return;
    }
    var desactivar = objetivo.closest("[data-desactivar]");
    if (desactivar) {
      var cd = cuenta(desactivar.getAttribute("data-desactivar"));
      if (!cd) return;
      var motivo = motivoBloqueo(cd);
      est.dialogo = motivo
        ? { tipo: "bloqueo", codigo: cd.codigo, motivo: motivo }
        : { tipo: "desactivar", codigo: cd.codigo };
      pintar();
      return;
    }
    var agregar = objetivo.closest("[data-agregar]");
    if (agregar) {
      var padre = cuenta(agregar.getAttribute("data-agregar"));
      if (!padre) return;
      est.dialogo = { tipo: "agregar", padre: padre.codigo, nombre: "", moneda: "ARS", error: "" };
      pintar({ foco: "plan-nombre" });
      return;
    }
    var mayor = objetivo.closest("[data-mayor]");
    if (mayor) {
      evento.preventDefault();
      est.mayorCodigo = mayor.getAttribute("data-mayor");
      est.vistaBase = "mayor";
      est.dialogo = null;
      pintar();
      window.scrollTo(0, 0);
      return;
    }
    if (objetivo.closest("[data-cerrar-dialogo]")) {
      cerrarDialogo();
      return;
    }
  });

  document.addEventListener("input", function (evento) {
    var objetivo = evento.target;
    if (!(objetivo instanceof Element)) return;
    if (objetivo.id === "plan-buscar") {
      est.busqueda = objetivo.value;
      pintar({ foco: "plan-buscar" });
    }
  });
  document.addEventListener("change", function (evento) {
    var objetivo = evento.target;
    if (!(objetivo instanceof Element)) return;
    if (objetivo.id === "plan-inactivas") {
      est.verInactivas = objetivo.checked;
      pintar();
    }
  });

  var dialogo = $("#plan-dialogo");
  if (dialogo) {
    dialogo.addEventListener("click", function (evento) {
      if (evento.target === dialogo) {
        evento.preventDefault();
        cerrarDialogo();
      }
    });
    dialogo.addEventListener("close", function () {
      if (est.dialogo) {
        est.dialogo = null;
        pintar();
      }
    });
    dialogo.addEventListener("submit", function (evento) {
      evento.preventDefault();
      if (!est.dialogo) return;
      var form = evento.target;
      var datos = new FormData(form);
      var nombre = String(datos.get("nombre") || "").trim();
      if (est.dialogo.tipo === "renombrar") {
        if (!nombre || nombre.length > 120) {
          est.dialogo.nombre = String(datos.get("nombre") || "");
          est.dialogo.error = "Escribí un nombre de 1 a 120 caracteres.";
          pintar({ foco: "plan-nombre" });
          return;
        }
        var c = cuenta(est.dialogo.codigo);
        if (c) {
          if (!c.propia && !c.nombreOriginal) c.nombreOriginal = c.nombre;
          c.nombre = nombre;
        }
        est.dialogo = null;
        est.vistaBase = "detalle";
        est.detalle = c ? c.codigo : est.detalle;
        pintar();
        nota("Se renombró " + (c ? c.codigo : "la cuenta") + ". El código y los movimientos no cambian.");
        return;
      }
      if (est.dialogo.tipo === "desactivar") {
        var cd = cuenta(est.dialogo.codigo);
        if (cd) cd.activa = false;
        est.dialogo = null;
        est.vistaBase = "detalle";
        est.detalle = cd ? cd.codigo : est.detalle;
        est.reactivada = false;
        pintar();
        nota("Se desactivó " + (cd ? cd.codigo + " " + cd.nombre : "la cuenta") + ". Se conserva su historial.");
        return;
      }
      if (est.dialogo.tipo === "reactivar") {
        var cReact = cuenta(est.dialogo.codigo);
        if (cReact) cReact.activa = true;
        est.dialogo = null;
        est.vistaBase = "detalle";
        est.detalle = cReact ? cReact.codigo : est.detalle;
        est.reactivada = true;
        pintar();
        nota("Se reactivó " + (cReact ? cReact.codigo + " " + cReact.nombre : "la cuenta") + ". Conserva código, nombre y renglón; ya se puede elegir en movimientos nuevos.");
        return;
      }
      if (est.dialogo.tipo === "agregar") {
        if (!nombre || nombre.length > 120) {
          est.dialogo.nombre = String(datos.get("nombre") || "");
          est.dialogo.moneda = String(datos.get("moneda") || "ARS");
          est.dialogo.error = "Escribí un nombre de 1 a 120 caracteres.";
          pintar({ foco: "plan-nombre" });
          return;
        }
        var padre = cuenta(est.dialogo.padre);
        if (!padre) return;
        var moneda = String(datos.get("moneda") || "ARS");
        if (moneda !== "ARS" && moneda !== "USD") moneda = "ARS";
        var codigoNuevo = siguienteCodigo(padre.codigo);
        est.cuentas.push({
          codigo: codigoNuevo, nombre: nombre, tipo: padre.tipo, naturaleza: padre.naturaleza,
          subcuentas: null, renglon: padre.renglon || null, propia: true, activa: true,
          moneda: moneda, rol: null, nombreOriginal: null
        });
        ordenarCuentas();
        var actual = padre.codigo;
        while (actual) { est.abiertos[actual] = true; actual = padreDe(actual); }
        est.dialogo = null;
        est.vistaBase = "arbol";
        est.busqueda = "";
        est.verInactivas = false;
        pintar();
        nota("Se creó la cuenta " + codigoNuevo + " " + nombre + ".");
        return;
      }
    });
  }

  window.addEventListener("hashchange", function () {
    iniciarVista(vistaActual());
    est.menuAbierto = false;
    est.selectorAbierto = false;
    pintar();
    window.scrollTo(0, 0);
  });

  // ---------- Arranque ----------
  aplicarTema(temaInicial());
  iniciarVista(vistaActual());
  pintar();
})();
