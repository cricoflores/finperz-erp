// Maqueta · ficha 6b de #238: sucursal, turno y compra común en la planilla y su lote.
// Solo estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var $ = function (s) { return document.querySelector(s); };
  var todos = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var esc = function (t) {
    return String(t == null ? "" : t).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  };
  var svg = function (view, contenido, clase) {
    return '<svg class="' + (clase || "ico") + '" viewBox="0 0 24 24" aria-hidden="true">' + contenido + "</svg>";
  };

  var SOL = svg("0 0 24 24", '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>', "");
  var LUNA = svg("0 0 24 24", '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>', "");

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
    importar: '<path d="M12 15V4M8.5 7.5 12 4l3.5 3.5"/><path d="M5 14v4.5h14V14"/>',
    cierre: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M9 14.5l2 2 4-4"/>',
    arqueo: '<rect x="3.5" y="6" width="17" height="12" rx="2"/><path d="M3.5 10h17M7 14.5h4"/><circle cx="16" cy="14.3" r="1.2"/>',
    medios: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M3.5 10h17M7 14.5h4"/>',
    cuenta: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
    productos: '<path d="M4 8 12 4l8 4v8.5L12 20.5l-8-4z"/><path d="m4 8 8 4 8-4M12 12v8.5"/>',
    agentes: '<rect x="4.5" y="8" width="15" height="11" rx="2"/><path d="M12 8V4.5M9 12.5v1.5M15 12.5v1.5M2.5 12v3M21.5 12v3"/>',
    ia: '<path d="M11 5.5 12.8 10.7 18 12.5 12.8 14.3 11 19.5 9.2 14.3 4 12.5 9.2 10.7zM18.5 4v4M16.5 6h4"/>',
    sucursales: '<path d="M4 10v9.5h16V10M3 10l2-5.5h14L21 10z"/><path d="M9.5 19.5V14h5v5.5"/>',
    ajustar: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>',
    check: '<path d="m5 12.5 4.2 4.2L19 6.8"/>',
    alerta: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.2M12 16v.2"/>',
    planilla: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9h16M4 14.5h16M9.5 3.5v17"/>'
  };
  var ico = function (nombre, clase) { return svg("0 0 24 24", ICO[nombre] || "", clase); };

  // Menú actual de main (menu-catalogo.ts), incluido «Movimientos desde planilla».
  var MENU = [
    { items: [{ id: "inicio", n: "Inicio", i: "inicio" }, { id: "bandeja", n: "Bandeja", i: "bandeja" }] },
    { t: "Mapa de movimientos", items: [{ id: "resumen", n: "El resumen con los movimientos posibles", i: "resumen", p: 1 }] },
    { t: "Finanzas", items: [
      { id: "tenencias", n: "Mis tenencias", i: "tenencias", hijos: [
        { id: "cajas", n: "Cajas", p: 1 }, { id: "bancos", n: "Bancos", p: 1 },
        { id: "cobro", n: "Plataformas de cobro", p: 1, saldo: 41260000, mov: "38 movimientos en noviembre 2026" },
        { id: "plat-venta", n: "Plataformas de venta", p: 1 }, { id: "deliverys", n: "Deliverys", p: 1 },
        { id: "cheques-propios", n: "Cheques propios", p: 1 }, { id: "cheques-terceros", n: "Cheques de terceros", p: 1 }] },
      { id: "compras", n: "Compras", i: "compras", p: 1 },
      { id: "arqueo", n: "Arqueos de caja", i: "arqueo", mov: "4 arqueos registrados en noviembre 2026" },
      { id: "varios", n: "Movimientos financieros varios", i: "varios", p: 1 }] },
    { t: "Ventas", items: [{ id: "pos", n: "Punto de venta (POS)", i: "ventas", p: 1 }] },
    { t: "Productos", items: [{ id: "productos", n: "Mis productos", i: "productos", hijos: [
      { id: "reventa", n: "De reventa", p: 1 }, { id: "fabricacion", n: "De fabricación propia", p: 1 }] }] },
    { t: "Contabilidad y reportes", items: [
      { id: "diario", n: "Libro diario", i: "movimientos", mov: "412 movimientos en noviembre 2026" }, { id: "mayor", n: "Libro mayor", i: "mayor", mov: "412 movimientos en noviembre 2026" },
      { id: "resultado", n: "Resultado", i: "resultado", mov: "412 movimientos en noviembre 2026" }, { id: "cierre", n: "Cierre del mes", i: "cierre" }] },
    { t: "Importadores", d: "Subir un archivo a mano", items: [
      { id: "puntos-venta", n: "Puntos de venta", i: "importar", hijos: [{ id: "fudo", n: "Fudo", mov: "1.112 ventas importadas en noviembre 2026" }] },
      { id: "importar-planilla", n: "Movimientos desde planilla", i: "importar" },
      { id: "imp-bancos", n: "Bancos", i: "banco", p: 1 }] },
    { t: "Conectores", d: "Conexiones automáticas con clave", texto: "Todavía sin conexiones automáticas · llega en R2", items: [
      { id: "ia", n: "Inteligencia artificial", i: "ia", p: 1, abreTexto: "Todavía no hay ninguna conexión de este tipo." }] },
    { t: "Agentes", sinTitulo: 1, items: [{ id: "agentes", n: "Agentes", i: "agentes", p: 1 }] },
    { t: "Configuración", items: [
      { id: "medios", n: "Medios de pago", i: "medios" }, { id: "cuenta", n: "Nueva cuenta", i: "cuenta" },
      { id: "sucursales", n: "Sucursales y turnos", i: "sucursales" }, { id: "personalizar", n: "Personalizar menú", i: "ajustar" }] }
  ];
  var EMPRESAS = [["Café Ejemplo", "Gastronomía"], ["Panadería Ejemplo", "Gastronomía"], ["Almacén Ejemplo", "Comercio"], ["Estudio Ejemplo", "Servicios"]];
  var ESTADOS = [
    { id: "mapeo", n: "1 · Mapeo" },
    { id: "vista-previa", n: "2 · Vista previa" },
    { id: "ya-importada", n: "3 · Ya importada" },
    { id: "ya-importada-incluida", n: "3b · Ya importada incluida" },
    { id: "lote", n: "4 · Lote" },
    { id: "lote-comun", n: "5 · Lote común" },
    { id: "lote-comun-otra-cuenta", n: "5b · Común con gasto" },
    { id: "lote-error", n: "6 · Lote con error" },
    { id: "lote-otra-cuenta", n: "7 · Otra cuenta" },
    { id: "un-local", n: "8 · Un local" },
    { id: "un-local-mapeo", n: "8b · Mapeo de un local" },
    { id: "un-local-vista-previa", n: "8c · Vista previa de un local" }
  ];

  // Datos inventados.
  var SUCURSALES = [{ id: "centro", nombre: "Centro" }, { id: "norte", nombre: "Norte" }];
  var TURNOS = [{ id: "manana", nombre: "Mañana" }, { id: "tarde", nombre: "Tarde" }];
  var CUENTAS = [
    { id: "ventas", codigo: "4.1.01", nombre: "Ventas", grupo: "Ingresos", tipo: "venta" },
    { id: "mercaderias", codigo: "5.1.01", nombre: "Mercaderías", grupo: "Costo de ventas", tipo: "mercaderia" },
    { id: "alquileres", codigo: "5.3.01", nombre: "Alquileres", grupo: "Gastos", tipo: "gasto" },
    { id: "gastos_varios", codigo: "5.3.07", nombre: "Gastos varios", grupo: "Gastos", tipo: "gasto" },
    { id: "pasivo", codigo: "2.1.01.01", nombre: "Cuentas a pagar", grupo: "Pasivo", tipo: "pasivo" }
  ];
  var CUENTAS_POR_ID = {};
  CUENTAS.forEach(function (c) { CUENTAS_POR_ID[c.id] = c; });
  var GRUPOS_CUENTAS = ["Ingresos", "Costo de ventas", "Gastos", "Pasivo"];

  function pesos(centavos, conSigno) {
    var abs = Math.abs(centavos);
    var entero = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, ".");
    var signo = centavos < 0 ? "−" : (conSigno && centavos > 0 ? "+" : "");
    return (signo ? signo + "\u00a0" : "") + "$ " + entero + "," + ("0" + (abs % 100)).slice(-2);
  }
  function contar(n, uno, varios) { return n + " " + (n === 1 ? uno : varios); }

  var MUESTRA_PLANILLA = [
    { "Día": "03/11/2026", "Concepto": "Alquiler del local Centro", "Monto": "-150000", "Medio": "Banco Norte", "Local": "Centro", "Turno": "", "¿Común?": "No", "Motivo común": "", "Aclaración": "Noviembre" },
    { "Día": "04/11/2026", "Concepto": "Compra de café en grano", "Monto": "-48000", "Medio": "Caja", "Local": "", "Turno": "", "¿Común?": "Sí", "Motivo común": "Se compra junto para los dos locales", "Aclaración": "" },
    { "Día": "05/11/2026", "Concepto": "Pan para el salón", "Monto": "-20000", "Medio": "Caja", "Local": "Norte", "Turno": "Mañana", "¿Común?": "No", "Motivo común": "", "Aclaración": "Proveedor del barrio" },
    { "Día": "06/11/2026", "Concepto": "Seguro del local", "Monto": "-30000", "Medio": "Banco Norte", "Local": "Sur", "Turno": "", "¿Común?": "No", "Motivo común": "", "Aclaración": "Vence en diciembre" },
    { "Día": "10/11/2026", "Concepto": "Cobro de catering", "Monto": "85000", "Medio": "Mercado Pago", "Local": "Centro", "Turno": "Mañana", "¿Común?": "No", "Motivo común": "", "Aclaración": "" }
  ];
  var MUESTRA_UN_LOCAL = [
    { "Día": "03/11/2026", "Concepto": "Alquiler del local", "Monto": "-45000", "Medio": "Banco Norte", "Aclaración": "Noviembre" },
    { "Día": "04/11/2026", "Concepto": "Compra de café y leche", "Monto": "-12850", "Medio": "Caja", "Aclaración": "" },
    { "Día": "05/11/2026", "Concepto": "Cobro de catering", "Monto": "85000", "Medio": "Mercado Pago", "Aclaración": "" }
  ];

  var PREVIEW_ROWS = [
    { linea: 2, fecha: "03/11/2026", motivo: "Alquiler del local Centro", importe: -15000000, medio: "Banco Norte", sucursal: "Centro", turno: "Total", comun: "No", estado: "lista" },
    { linea: 3, fecha: "04/11/2026", motivo: "Compra de café en grano", importe: -4800000, medio: "Caja", sucursal: "Total", turno: "Total", comun: "Común a todos los locales", motivoComun: "Se compra junto para los dos locales", estado: "lista" },
    { linea: 4, fecha: "05/11/2026", motivo: "Pan para el salón", importe: -2000000, medio: "Caja", sucursal: "Norte", turno: "Mañana", comun: "No", estado: "lista" },
    { linea: 5, fecha: "06/11/2026", motivo: "Seguro del local", importe: -3000000, medio: "Banco Norte", sucursal: "Sur", sucursalMala: true, turno: "Total", comun: "No", estado: "problema", problema: "La sucursal «Sur» no existe o está desactivada. Sucursales aceptadas: «Centro», «Norte» o vacío/«Total»." },
    { linea: 6, fecha: "07/11/2026", motivo: "Compra de leche", importe: -900000, medio: "Caja", sucursal: "Centro", sucursalMala: true, turno: "Total", comun: "Común a todos los locales", motivoComun: "Mismo motivo", estado: "problema", problema: "Una compra común no puede tener sucursal. Dejá Sucursal vacía o «Total»." },
    { linea: 7, fecha: "09/11/2026", motivo: "Gasto sin marca", importe: -500000, medio: "Mercado Pago", sucursal: "Total", turno: "Total", comun: "tal vez", comunMala: true, estado: "problema", problema: "No se entiende si es compra común «tal vez». Usá «Sí» o «No» (o dejalo vacío)." },
    { linea: 8, fecha: "10/11/2026", motivo: "Cobro de catering", importe: 8500000, medio: "Mercado Pago", sucursal: "Centro", turno: "Mañana", comun: "No", estado: "lista" }
  ];
  var PREVIEW_ROWS_UN_LOCAL = [
    { linea: 2, fecha: "03/11/2026", motivo: "Alquiler del local", importe: -4500000, medio: "Banco Norte", estado: "lista" },
    { linea: 3, fecha: "04/11/2026", motivo: "Compra de café y leche", importe: -1285000, medio: "Caja", estado: "lista" },
    { linea: 4, fecha: "05/11/2026", motivo: "Cobro de catering", importe: 8500000, medio: "Mercado Pago", estado: "lista" }
  ];
  var TEXTO_YA = "Ya estaba cargada: queda como está, sin la sucursal, el turno ni la marca de este archivo. Cambialos en la Bandeja (si sigue pendiente) o en el Libro diario («Cambiar»).";
  var TEXTO_YA_INCLUIDA = "Se carga como un movimiento nuevo, con la sucursal, el turno y la marca de este archivo.";
  var YA_ROWS = [
    { linea: 2, fecha: "03/11/2026", motivo: "Alquiler del local Centro", importe: -15000000, medio: "Banco Norte", sucursal: "Centro", turno: "Total", comun: "No", estado: "ya_importada" },
    { linea: 5, fecha: "06/11/2026", motivo: "Seguro del local", importe: -3000000, medio: "Banco Norte", sucursal: "Centro", turno: "Total", comun: "No", estado: "lista" },
    { linea: 6, fecha: "07/11/2026", motivo: "Compra de leche", importe: -900000, medio: "Caja", sucursal: "Total", turno: "Total", comun: "Común a todos los locales", motivoComun: "Mismo motivo", estado: "lista" },
    { linea: 7, fecha: "09/11/2026", motivo: "Gasto sin marca", importe: -500000, medio: "Mercado Pago", sucursal: "Total", turno: "Total", comun: "No", estado: "lista" }
  ];

  var est = { vista: "mapeo", modoLocal: false, abiertos: {}, mapeo: null, lote: null };
  var relojNota = null;

  function nota(texto) {
    var n = $(".nota-app");
    if (!n) return;
    n.textContent = texto;
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 5000);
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
    try {
      var g = localStorage.getItem(CLAVE_TEMA);
      if (g === "dark" || g === "light") return g;
    } catch (e) {}
    return "light";
  }

  // ---------- Menú y selector ----------
  var FLECHA = '<svg class="flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
  var MARCA = '<span class="solo-lectura">, no disponible todavía</span><span class="menu-marca" aria-hidden="true">Próximo</span>';

  function itemHtml(x, sub) {
    var clase = sub ? "menu-subitem" : "menu-item";
    var icono = x.i ? ico(x.i) : "";
    var nombre = "<span>" + esc(x.n) + "</span>";
    if (x.hijos || x.abreTexto) {
      var abierto = !!est.abiertos[x.id];
      var dentro = x.hijos
        ? x.hijos.map(function (h) { return "<li>" + itemHtml(h, true) + "</li>"; }).join("")
        : '<li class="menu-texto">' + esc(x.abreTexto) + "</li>";
      return '<button type="button" class="' + clase + (x.p ? " menu-proximo" : "") + '" data-grupo="' + x.id + '" aria-expanded="' + abierto + '" aria-controls="sub-' + x.id + '">' +
        icono + nombre + (x.p ? MARCA : "") + FLECHA + "</button>" +
        '<ul class="menu-subnivel" id="sub-' + x.id + '"' + (abierto ? "" : " hidden") + ">" + dentro + "</ul>";
    }
    if (x.p) return '<span class="' + clase + ' menu-proximo">' + icono + nombre + MARCA + "</span>";
    if (x.id === "bandeja") {
      var hrefBandeja = est.modoLocal ? "#un-local" : "#lote";
      var esBandeja = est.vista === "un-local" || est.vista.indexOf("lote") === 0;
      var num = est.modoLocal ? 3 : 4;
      return '<a class="' + clase + '" href="' + hrefBandeja + '"' + (esBandeja ? ' aria-current="page"' : "") +
        ' aria-label="Bandeja' + (esBandeja ? ", " + num + " pendientes" : "") + '">' + icono + nombre +
        (esBandeja ? '<span class="menu-num" aria-hidden="true">' + num + "</span>" : "") + "</a>";
    }
    if (x.id === "importar-planilla") {
      var esImport = est.vista === "mapeo" || est.vista === "vista-previa" || est.vista === "ya-importada" || est.vista === "ya-importada-incluida" || est.vista === "un-local-mapeo" || est.vista === "un-local-vista-previa";
      var hrefImport = est.modoLocal ? "#un-local-mapeo" : "#mapeo";
      return '<a class="' + clase + '" href="' + hrefImport + '"' + (esImport ? ' aria-current="page"' : "") + ">" + icono + nombre + "</a>";
    }
    if (x.id === "fudo") return '<a class="' + clase + '" href="#" data-en-app="Fudo se abre igual que hoy.">' + icono + nombre + "</a>";
    if (x.id === "inicio") return '<a class="' + clase + '" href="#" data-en-app="Inicio se abre igual que hoy.">' + icono + nombre + "</a>";
    return '<a class="' + clase + '" href="#" data-en-app="' + esc(x.n) + ' se abre igual que hoy.">' + icono + nombre + "</a>";
  }

  function renderMenu() {
    var nav = $("#menu-negocio");
    if (!nav) return;
    nav.innerHTML = MENU.map(function (s) {
      var items = s.items;
      return '<section class="menu-seccion">' +
        (s.t && !s.sinTitulo ? '<div class="menu-cab"><h2>' + esc(s.t) + "</h2>" + (s.d ? "<p>" + esc(s.d) + "</p>" : "") + "</div>" : "") +
        (s.texto ? '<p class="menu-texto">' + esc(s.texto) + "</p>" : "") +
        "<ul>" + items.map(function (x) { return "<li>" + itemHtml(x) + "</li>"; }).join("") + "</ul></section>";
    }).join("");
  }

  function renderSelector() {
    var cont = $("#selector-empresa");
    if (!cont) return;
    cont.innerHTML = '<button class="selector-actual" type="button" aria-expanded="false" aria-controls="lista-empresas" aria-label="Café Ejemplo, empresa activa">' +
      '<span class="empresa-distintivo distintivo-tono-2" aria-hidden="true">CE</span>' +
      '<span class="selector-texto"><strong>Café Ejemplo</strong><small>Empresa activa</small></span>' +
      FLECHA + "</button>" +
      '<div id="lista-empresas" class="selector-panel" hidden>' +
      '<p class="etiqueta">Tus empresas</p><ul>' +
      EMPRESAS.map(function (e, i) {
        return '<li><button type="button" class="selector-opcion" data-empresa="' + esc(e[0]) + '"' + (i === 0 ? ' aria-current="true"' : "") + ">" +
          '<span class="empresa-distintivo distintivo-tono-' + (i === 0 ? 2 : 3) + '" aria-hidden="true">' + e[0].split(" ").map(function (p) { return p[0]; }).join("") + "</span>" +
          '<span class="selector-texto"><strong>' + esc(e[0]) + "</strong><small>" + esc(e[1]) + "</small></span>" +
          (i === 0 ? ico("check") : "") + "</button></li>";
      }).join("") + "</ul></div>";
  }
  function cerrarSelector() {
    var panel = $("#lista-empresas");
    var b = $(".selector-actual");
    if (panel) panel.hidden = true;
    if (b) b.setAttribute("aria-expanded", "false");
  }
  function cerrarMenu() {
    var nav = $("#menu-negocio");
    var b = $(".menu-boton");
    if (nav) nav.setAttribute("data-abierto", "false");
    if (b) b.setAttribute("aria-expanded", "false");
  }

  function renderRecorrido() {
    var nav = $("#recorrido");
    if (!nav) return;
    nav.innerHTML = '<span class="recorrido-titulo">Recorrido</span>' + ESTADOS.map(function (e) {
      return '<a href="#' + e.id + '"' + (est.vista === e.id ? ' aria-current="page"' : "") + ">" + esc(e.n) + "</a>";
    }).join("");
  }

  // ---------- 1 · Mapeo ----------
  function crearMapeo(unLocal) {
    var columnas = unLocal ? ["Día", "Concepto", "Monto", "Medio", "Aclaración"] : ["Día", "Concepto", "Monto", "Medio", "Local", "Turno", "¿Común?", "Motivo común", "Aclaración"];
    var campos = [
      { k: "fecha", label: "Fecha", chip: "Fecha", req: true, valor: "Día", ayuda: "Cuándo entró o salió la plata. Por ejemplo, 05/11/2026." },
      { k: "motivo", label: "Motivo", chip: "Motivo", req: true, valor: "Concepto", ayuda: "Una descripción corta para reconocerlo. Por ejemplo, «Compra de café y leche»." },
      { k: "importe", label: "Importe", chip: "Importe", req: true, valor: "Monto", ayuda: "Cuánto fue. Si salió, con signo menos. Por ejemplo, -12850." },
      { k: "cuenta", label: "Cuenta o medio de pago", chip: "Cuenta o medio", req: true, valor: "Medio", ayuda: "De dónde salió o dónde entró: Caja, Banco Norte o Mercado Pago." }
    ];
    if (!unLocal) {
      campos = campos.concat([
        { k: "sucursal", label: "Sucursal", chip: "Sucursal", req: false, valor: "Local", ayuda: "Dejá la celda vacía o escribí «Total» si es de todos." },
        { k: "turno", label: "Turno", chip: "Turno", req: false, valor: "Turno", ayuda: "Dejá la celda vacía o escribí «Total» si es de todos." },
        { k: "comun", label: "¿Es compra común?", chip: "Común", req: false, valor: "¿Común?", ayuda: "«Sí» o «No» (o vacío); vale solo para mercadería." },
        { k: "motivo_comun", label: "Por qué es común", chip: "Motivo común", req: false, valor: "Motivo común", ayuda: "Si es común, tiene que traer su motivo." }
      ]);
    }
    return { unLocal: unLocal, columnas: columnas, campos: campos };
  }

  function validarMapeo() {
    var campos = est.mapeo.campos;
    if (campos.some(function (f) { return f.req && !f.valor; })) return "Elegí una columna para cada dato.";
    var usadas = {};
    for (var i = 0; i < campos.length; i += 1) {
      var v = campos[i].valor;
      if (!v) continue;
      if (usadas[v]) return "Cada columna se usa una sola vez. Revisá que no hayas elegido la misma en dos datos.";
      usadas[v] = true;
    }
    return "";
  }

  function campoMapeoHtml(f) {
    var opciones = '<option value="">' + (f.req ? "Elegí una columna…" : "No usar") + "</option>" +
      est.mapeo.columnas.map(function (c) {
        return '<option value="' + esc(c) + '"' + (c === f.valor ? " selected" : "") + ">" + esc(c) + "</option>";
      }).join("");
    return '<div class="campo-mapa">' +
      '<label for="map-' + f.k + '">' + esc(f.label) + (f.req ? "" : ' <span class="mapa-opcional">(opcional)</span>') + "</label>" +
      '<select id="map-' + f.k + '" data-mapa="' + f.k + '" aria-describedby="map-' + f.k + '-ayuda">' + opciones + "</select>" +
      '<p class="ayuda" id="map-' + f.k + '-ayuda">' + esc(f.ayuda) + "</p></div>";
  }

  function renderMapeoHtml() {
    var m = est.mapeo;
    var req = m.campos.filter(function (f) { return f.req; });
    var opc = m.campos.filter(function (f) { return !f.req; });
    var error = validarMapeo();
    var rolPorCol = {};
    m.campos.forEach(function (f) { if (f.valor) rolPorCol[f.valor] = f.chip; });
    var colsMuestra = m.columnas.filter(function (c) { return c !== "Aclaración"; });
    var filasFuente = m.unLocal ? MUESTRA_UN_LOCAL : MUESTRA_PLANILLA;
    var filasMuestra = filasFuente.map(function (fila) {
      return "<tr>" + colsMuestra.map(function (col) {
        var valor = fila[col];
        var rol = rolPorCol[col];
        var etiqueta = col + (rol ? " · " + rol : "");
        return '<td data-etiqueta="' + esc(etiqueta) + '"' + (valor ? "" : ' class="vacio"') + ">" + (valor ? esc(valor) : "—") + "</td>";
      }).join("") + "</tr>";
    }).join("");

    return '<div class="pagina">' +
      '<header class="encabezado"><div>' +
        '<p class="etiqueta">/ Importadores · Movimientos desde planilla :</p>' +
        '<h1 class="titulo">Decinos qué hay en cada columna de tu planilla.</h1>' +
        '<p class="bajada">Tu planilla puede nombrar las columnas como quiera. Elegí qué columna de tu archivo tiene cada dato que necesitamos. Abajo te mostramos las primeras filas para ayudarte.</p>' +
      "</div></header>" +
      renderPasos(2) +
      '<div class="chip-archivo">' +
        '<span class="chip-archivo-ico" aria-hidden="true">' + ico("planilla") + "</span>" +
        '<span class="chip-archivo-texto"><strong>movimientos-cafe-ejemplo-noviembre.csv</strong><small>CSV · ' + (m.unLocal ? "3" : String(PREVIEW_ROWS.length)) + " filas de movimientos</small></span>" +
        '<button class="enlace-boton" type="button" data-note="En la maqueta el archivo es el de ejemplo.">Cambiar archivo</button>' +
      "</div>" +
      '<section class="tarjeta" aria-labelledby="t-mapeo">' +
        '<p class="etiqueta">/ Asociar columnas :</p>' +
        '<h2 class="tarjeta-titulo" id="t-mapeo">¿Qué es cada columna?</h2>' +
        '<div class="mapa-clientes">' +
          '<div class="mapa-grupo" role="group" aria-labelledby="t-obligatorios">' +
            '<h3 class="mapa-grupo-titulo" id="t-obligatorios">Datos obligatorios</h3>' +
            '<div class="mapa-grid">' + req.map(campoMapeoHtml).join("") + "</div>" +
          "</div>" +
          (opc.length ? '<div class="mapa-grupo mapa-grupo--opcionales" role="group" aria-labelledby="t-opcionales">' +
            '<h3 class="mapa-grupo-titulo" id="t-opcionales">Columnas opcionales</h3>' +
            '<div class="mapa-grid">' + opc.map(campoMapeoHtml).join("") + "</div>" +
          "</div>" : "") +
        "</div>" +
        '<p class="aviso aviso--alerta" id="mapa-aviso" role="alert"' + (error ? "" : " hidden") + ">" + esc(error) + "</p>" +
        '<p class="ayuda">Cada columna se usa una sola vez. La columna «Aclaración» no se usa.</p>' +
      "</section>" +
      '<section class="tarjeta tarjeta-tabla" aria-labelledby="t-primeras">' +
        '<div class="tarjeta-cab"><h2 class="tarjeta-titulo" id="t-primeras">Así vienen las primeras filas</h2><span class="etiqueta">/ Tu archivo :</span></div>' +
        '<div class="tabla-archivo-scroll"><table class="tabla-archivo" aria-label="Primeras filas de tu planilla">' +
          "<thead><tr>" + colsMuestra.map(function (col) {
            return '<th scope="col">' + esc(col) + ' <span class="marca-col">' + esc(rolPorCol[col] || "") + "</span></th>";
          }).join("") + "</tr></thead><tbody>" + filasMuestra + "</tbody></table></div>" +
        '<p class="ayuda">' + (m.unLocal ? "Mostramos las " + filasFuente.length + " filas." : "Mostramos las primeras " + filasFuente.length + " filas. En la vista previa ves todas.") + "</p>" +
      "</section>" +
      '<div class="acciones-pasos">' +
        '<button class="boton boton--secundario" type="button" data-note="Volver al paso anterior es igual que hoy.">Volver</button>' +
        '<button class="boton boton--fuego" type="button" data-ir="' + (m.unLocal ? "un-local-vista-previa" : "vista-previa") + '" id="ver-preview"' + (error ? " disabled" : "") + ">Ver la vista previa</button>" +
      "</div>" +
    "</div>";
  }

  function renderPasos(actual) {
    var nombres = ["Subir archivo", "Asociar columnas", "Vista previa", "Resultado"];
    return '<ol class="pasos" aria-label="Pasos de la importación">' + nombres.map(function (n, i) {
      var clase = i + 1 < actual ? "hecho" : i + 1 === actual ? "actual" : "";
      return "<li" + (clase ? ' class="' + clase + '"' : "") + (i + 1 === actual ? ' aria-current="step"' : "") + '><span class="paso-barra"></span><span class="paso-nombre">' + n + "</span></li>";
    }).join("") + "</ol>";
  }

  // ---------- 2 y 3 · Vista previa y ya importada ----------
  function celda(etiqueta, contenido, clase) {
    return '<td data-etiqueta="' + esc(etiqueta) + '"' + (clase ? ' class="' + clase + '"' : "") + ">" + contenido + "</td>";
  }

  function filaPreviewHtml(f, opciones) {
    opciones = opciones || {};
    var unLocal = !!opciones.unLocal;
    var incluida = !!opciones.incluida && f.estado === "ya_importada";
    var esProblema = f.estado === "problema";
    var esYa = f.estado === "ya_importada";
    var clase = "fila" + (esProblema ? " fila-problema" : esYa ? " fila-repetida" + (incluida ? " fila-incluida" : "") : "");
    var ocultarYa = esYa && !incluida;
    var suc = ocultarYa ? "—" : (f.sucursal || "Total");
    var tur = ocultarYa ? "—" : (f.turno || "Total");
    var sucHtml = f.sucursalMala && !ocultarYa ? '<span class="celda-mala">' + esc(suc) + "</span>" : esc(suc);
    var turHtml = esc(tur);
    var comunHtml;
    if (ocultarYa) comunHtml = "—";
    else if (f.comun === "Común a todos los locales") {
      comunHtml = '<span class="celda-comun"><strong>' + esc(f.comun) + "</strong>" + (f.motivoComun ? "<small>" + esc(f.motivoComun) + "</small>" : "") + "</span>";
    } else {
      comunHtml = f.comunMala ? '<span class="celda-mala">' + esc(f.comun) + "</span>" : esc(f.comun);
    }
    var estadoHtml;
    if (esProblema) {
      estadoHtml = '<div class="problema">' + ico("alerta") + "<span><strong>Línea " + f.linea + " («" + esc(f.motivo) + "»):</strong> " + esc(f.problema) + "</span></div>";
    } else if (esYa) {
      var textoYa = incluida ? TEXTO_YA_INCLUIDA : TEXTO_YA;
      var botonIncluir = '<button type="button" class="enlace-boton planilla-incluir" aria-pressed="' + (incluida ? "true" : "false") +
        '" aria-label="Incluir igual la fila ' + f.linea + '" data-ir="' + (incluida ? "ya-importada" : "ya-importada-incluida") + '">' +
        (incluida ? "Se incluye igual ✓" : "Incluir igual") + "</button>";
      estadoHtml = '<div class="estado-ya"><span class="estado-repetida">Ya importada</span><span>' + esc(textoYa) + "</span>" + botonIncluir + "</div>";
    } else {
      estadoHtml = '<span class="estado-lista">' + ico("check") + "Lista</span>";
    }
    var dims = unLocal ? "" :
      celda("Sucursal", sucHtml) +
      celda("Turno", turHtml) +
      celda("Compra común", comunHtml);
    var columnas = unLocal ? 5 : 8;
    return '<tbody class="' + clase + '">' +
      '<tr class="fila-datos">' +
        celda("Fila", String(f.linea), "fila-num") +
        celda("Fecha", '<span class="fecha-dato">' + esc(f.fecha) + "</span>") +
        celda("Motivo", esc(f.motivo)) +
        celda("Importe", '<span class="monto' + (f.importe < 0 ? " negativo" : "") + '">' + pesos(f.importe, true) + "</span>", "num") +
        celda("Cuenta o medio de pago", esc(f.medio)) +
        dims +
      "</tr>" +
      '<tr class="fila-estado"><td colspan="' + columnas + '"><div class="estado-contenido"><span class="estado-etiqueta">Qué encontramos</span><div class="estado-texto">' + estadoHtml + "</div></div></td></tr>" +
    "</tbody>";
  }

  function renderPreviewHtml(tipo) {
    var unLocal = tipo === "un-local-vista-previa";
    var esYa = tipo === "ya-importada" || tipo === "ya-importada-incluida";
    var incluida = tipo === "ya-importada-incluida";
    var filas = unLocal ? PREVIEW_ROWS_UN_LOCAL : esYa ? YA_ROWS : PREVIEW_ROWS;
    var listas = filas.filter(function (f) { return f.estado === "lista"; }).length;
    var problemas = filas.filter(function (f) { return f.estado === "problema"; }).length;
    var yaImportadas = filas.filter(function (f) { return f.estado === "ya_importada"; }).length;
    var resumen = [
      contar(listas, "lista", "listas"),
      contar(yaImportadas, "ya importada", "ya importadas"),
      contar(problemas, "con problema", "con problemas")
    ].join(" · ");
    var aImportar = listas + (incluida ? 1 : 0);
    var filasLeidas = filas.length + " filas leídas";
    var colgroup = unLocal
      ? '<colgroup><col class="col-fila"><col class="col-fecha"><col class="col-motivo"><col class="col-importe"><col class="col-medio"></colgroup>'
      : '<colgroup><col class="col-fila"><col class="col-fecha"><col class="col-motivo"><col class="col-importe"><col class="col-medio"><col class="col-sucursal"><col class="col-turno"><col class="col-comun"></colgroup>';
    var thead = unLocal
      ? '<thead><tr><th scope="col">Fila</th><th scope="col">Fecha</th><th scope="col">Motivo</th><th scope="col" class="num">Importe</th><th scope="col">Cuenta o medio de pago</th></tr></thead>'
      : '<thead><tr><th scope="col">Fila</th><th scope="col">Fecha</th><th scope="col">Motivo</th><th scope="col" class="num">Importe</th><th scope="col">Cuenta o medio de pago</th><th scope="col">Sucursal</th><th scope="col">Turno</th><th scope="col">Compra común</th></tr></thead>';
    var ayudaEspecial = "";
    if (!unLocal) {
      if (esYa && !incluida) ayudaEspecial = '<p class="ayuda">Las celdas «—» son datos del archivo que no se aplican a una fila ya cargada.</p>';
      else if (!esYa) ayudaEspecial = '<p class="ayuda">En Sucursal y Turno, una celda vacía o «Total» se muestra «Total».</p>';
    }
    return '<div class="pagina">' +
      '<header class="encabezado"><div>' +
        '<p class="etiqueta">/ Importadores · Movimientos desde planilla :</p>' +
        '<h1 class="titulo">Mirá qué leímos de tu planilla.</h1>' +
        '<p class="bajada">Todavía no guardamos nada. Las filas con un problema quedan afuera para que las corrijas; las demás van a la bandeja como pendientes, y ahí completás la cuenta contable.</p>' +
      "</div></header>" +
      renderPasos(3) +
      '<div class="resumen-filas"><p class="planilla-resumen" role="status">' + resumen + '</p><span class="etiqueta">/ ' + filasLeidas + " :</span></div>" +
      '<section class="tarjeta tarjeta-tabla" aria-labelledby="t-filas">' +
        '<div class="tarjeta-cab"><h2 class="tarjeta-titulo" id="t-filas">Fila por fila</h2><span class="etiqueta">/ Tu archivo :</span></div>' +
        '<div class="tabla-scroll"><table class="tabla-planilla" aria-label="Filas de tu planilla">' +
          colgroup + thead +
          filas.map(function (f) { return filaPreviewHtml(f, { unLocal: unLocal, incluida: incluida }); }).join("") +
        "</table></div>" +
        '<p class="ayuda">La fila es la de tu planilla: los títulos están en la fila 1. La cuenta contable (a qué rubro va cada movimiento) se completa en la bandeja. Los importes son en pesos; el signo menos indica que salió de ese medio.</p>' +
        ayudaEspecial +
      "</section>" +
      '<div class="acciones-pasos">' +
        '<button class="boton boton--secundario" type="button" data-ir="' + (unLocal ? "un-local-mapeo" : "mapeo") + '">Volver a asociar columnas</button>' +
        '<button class="boton boton--fuego" type="button" data-ir="' + (unLocal ? "un-local" : "lote") + '">Importar ' + contar(aImportar, "movimiento", "movimientos") + " a la bandeja</button>" +
      "</div>" +
    "</div>";
  }

  // ---------- 4 a 8 · Lote en la Bandeja ----------
  function crearLote(tipo) {
    var filas = [
      { id: "l2", linea: 2, fecha: "03/11/2026", motivo: "Alquiler del local Centro", importe: -15000000, medio: "Banco Norte", cuentaId: "alquileres", sucursal: "centro", turno: "", comun: false, motivoComun: "", avisoQuita: false, sugerida: true },
      { id: "l3", linea: 3, fecha: "04/11/2026", motivo: "Compra de café en grano", importe: -4800000, medio: "Caja", cuentaId: "mercaderias", sucursal: "", turno: "", comun: true, motivoComun: "Se compra junto para los dos locales", avisoQuita: false, sugerida: true },
      { id: "l4", linea: 4, fecha: "05/11/2026", motivo: "Pan para el salón", importe: -2000000, medio: "Caja", cuentaId: "", sucursal: "norte", turno: "manana", comun: false, motivoComun: "", avisoQuita: false, sugerida: false },
      { id: "l5", linea: 8, fecha: "10/11/2026", motivo: "Cobro de catering", importe: 8500000, medio: "Mercado Pago", cuentaId: "ventas", sucursal: "centro", turno: "manana", comun: false, motivoComun: "", avisoQuita: false, sugerida: true }
    ];
    var l = { tipo: tipo, unLocal: false, filas: filas, error: null };
    function fila(id) { return l.filas.filter(function (f) { return f.id === id; })[0]; }
    if (tipo === "lote-comun") {
      var f3 = fila("l3");
      f3.comun = false;
      f3.sucursal = "centro";
      f3.motivoComun = "";
      f3.avisoQuita = true;
    }
    if (tipo === "lote-comun-otra-cuenta") {
      var f3g = fila("l3");
      f3g.cuentaId = "gastos_varios";
      f3g.sugerida = false;
    }
    if (tipo === "lote-error") {
      var f3e = fila("l3");
      f3e.comun = true;
      f3e.motivoComun = "";
      l.error = [{ filaId: "l3", linea: 3, concepto: "Compra de café en grano", texto: "Línea 3 («Compra de café en grano»): Falta escribir por qué la compra es común a todos los locales." }];
    }
    if (tipo === "lote-otra-cuenta") {
      var f2 = fila("l2");
      f2.cuentaId = "pasivo";
      f2.sugerida = false;
    }
    return l;
  }

  function crearLoteUnLocal() {
    return {
      tipo: "un-local",
      unLocal: true,
      error: null,
      filas: [
        { id: "u2", linea: 2, fecha: "03/11/2026", motivo: "Alquiler del local", importe: -4500000, medio: "Banco Norte", cuentaId: "alquileres", sugerida: true },
        { id: "u3", linea: 3, fecha: "04/11/2026", motivo: "Compra de café y leche", importe: -1285000, medio: "Caja", cuentaId: "mercaderias", sugerida: true },
        { id: "u4", linea: 4, fecha: "05/11/2026", motivo: "Cobro de catering", importe: 8500000, medio: "Mercado Pago", cuentaId: "", sugerida: false }
      ]
    };
  }

  function buscarFila(id) {
    if (!est.lote) return null;
    return est.lote.filas.filter(function (f) { return f.id === id; })[0] || null;
  }
  function cuentaDe(fila) { return fila.cuentaId ? CUENTAS_POR_ID[fila.cuentaId] || null : null; }
  function esNoResultado(fila) {
    var c = cuentaDe(fila);
    return !!c && ["venta", "gasto", "mercaderia"].indexOf(c.tipo) < 0;
  }
  function tieneDimensiones(fila) {
    return !!(fila.sucursal || fila.turno || fila.comun || fila.motivoComun);
  }
  function puedeComun(fila) {
    var c = cuentaDe(fila);
    return !!c && c.tipo === "mercaderia" && SUCURSALES.length > 1;
  }

  function opcionesCuenta(selected) {
    var html = "";
    if (!selected) html += '<option value="" selected>Sin asignar</option>';
    GRUPOS_CUENTAS.forEach(function (grupo) {
      var lista = CUENTAS.filter(function (c) { return c.grupo === grupo; });
      if (!lista.length) return;
      html += '<optgroup label="' + esc(grupo) + '">' + lista.map(function (c) {
        return '<option value="' + c.id + '"' + (c.id === selected ? " selected" : "") + ">" + esc(c.codigo + " " + c.nombre) + "</option>";
      }).join("") + "</optgroup>";
    });
    return html;
  }

  function opcionesSucursal(fila) {
    var c = cuentaDe(fila);
    var vacia = !c ? "Total" : (c.tipo === "venta" || c.tipo === "mercaderia") ? "Sin asignar" : "Total (común a todas)";
    var ofreceComun = puedeComun(fila);
    var seleccion = fila.comun && ofreceComun ? "comun" : (fila.sucursal || "");
    var html = '<option value=""' + (!seleccion ? " selected" : "") + ">" + esc(vacia) + "</option>";
    SUCURSALES.forEach(function (s) {
      html += '<option value="' + s.id + '"' + (seleccion === s.id ? " selected" : "") + ">" + esc(s.nombre) + "</option>";
    });
    if (ofreceComun) html += '<option value="comun"' + (seleccion === "comun" ? " selected" : "") + ">Común a todos los locales</option>";
    return html;
  }

  function opcionesTurno(fila) {
    var c = cuentaDe(fila);
    var vacia = c && c.tipo === "venta" ? "Sin turno" : "Total (todos los turnos)";
    var html = '<option value=""' + (!fila.turno ? " selected" : "") + ">" + esc(vacia) + "</option>";
    TURNOS.forEach(function (t) {
      html += '<option value="' + t.id + '"' + (fila.turno === t.id ? " selected" : "") + ">" + esc(t.nombre) + "</option>";
    });
    return html;
  }

  function errorDeFila(fila) {
    if (!est.lote || !est.lote.error) return null;
    return est.lote.error.filter(function (e) { return e.filaId === fila.id; })[0] || null;
  }

  function celdaCuentaHtml(fila) {
    return '<td data-etiqueta="Cuenta contable"><div class="control-cuenta">' +
      '<select class="select-cuenta" id="cta-' + fila.id + '" data-lote-cuenta="' + fila.id + '" aria-label="Cuenta contable para ' + esc(fila.motivo) + '">' +
        opcionesCuenta(fila.cuentaId) +
      "</select>" +
      '<span class="cuenta-origen">' + (!fila.cuentaId ? "Elegila acá" : fila.sugerida ? "Sugerida por regla" : "Elegida por vos") + "</span>" +
    "</div></td>";
  }

  function filaLoteHtml(fila, unLocal) {
    var principal = '<tr class="lote-principal">' +
      '<td data-etiqueta="Fecha"><span class="fecha-dato">' + esc(fila.fecha) + "</span></td>" +
      '<td data-etiqueta="Motivo">' + esc(fila.motivo) + "</td>" +
      '<td class="num" data-etiqueta="Importe"><span class="monto' + (fila.importe < 0 ? " negativo" : "") + '">' + pesos(fila.importe, true) + "</span></td>" +
      '<td data-etiqueta="Cuenta o medio de pago">' + esc(fila.medio) + "</td>" +
      celdaCuentaHtml(fila) +
    "</tr>";
    if (unLocal) return '<tbody class="lote-fila">' + principal + "</tbody>";

    var noRes = esNoResultado(fila);
    var dims = tieneDimensiones(fila);
    var conAviso = noRes && dims;
    var avisoId = conAviso ? "aviso-" + fila.id : "";
    var error = errorDeFila(fila);
    var disabled = noRes ? " disabled" : "";
    var desc = avisoId ? ' aria-describedby="' + avisoId + '"' : "";
    var sucSelect = '<select class="select-dim" id="suc-' + fila.id + '" data-lote-suc="' + fila.id + '"' + disabled + desc + ">" + opcionesSucursal(fila) + "</select>";
    var turSelect = '<select class="select-dim" id="tur-' + fila.id + '" data-lote-turno="' + fila.id + '"' + disabled + desc + ">" + opcionesTurno(fila) + "</select>";
    var cta = cuentaDe(fila);
    var comunNoVale = fila.comun && !noRes && !(cta && cta.tipo === "mercaderia");
    var motivoHtml = "";
    if (fila.comun) {
      var inv = error ? ' aria-invalid="true"' : "";
      var motivoDisabled = (noRes || comunNoVale) ? " disabled" : "";
      var idsDescritos = [];
      if (error) idsDescritos.push("err-" + fila.id);
      if (comunNoVale) idsDescritos.push("aviso-comun-" + fila.id);
      var descMotivo = idsDescritos.length ? ' aria-describedby="' + idsDescritos.join(" ") + '"' : "";
      motivoHtml = '<div class="dim-campo dim-campo--motivo">' +
        '<label for="mot-' + fila.id + '">Por qué es común <span class="dim-obligatorio">Obligatorio</span></label>' +
        '<input class="input-motivo" id="mot-' + fila.id + '" data-lote-motivo="' + fila.id + '" type="text" maxlength="300" aria-required="true" placeholder="Ej. Se compra junto para todos los locales" value="' + esc(fila.motivoComun || "") + '"' + motivoDisabled + inv + descMotivo + ">" +
        (error ? '<p class="campo-error" id="err-' + fila.id + '">' + esc(error.texto) + "</p>" : "") +
      "</div>";
    }
    var extra = '<tr class="dim-fila"><td colspan="5"><div class="dimensiones">' +
      '<div class="dim-campo dim-campo--sucursal"><label for="suc-' + fila.id + '">Sucursal</label>' + sucSelect + "</div>" +
      '<div class="dim-campo dim-campo--turno"><label for="tur-' + fila.id + '">Turno</label>' + turSelect + "</div>" +
      motivoHtml +
      (fila.avisoQuita ? '<p class="dim-aviso">Al confirmar se quita la marca de compra común y su motivo.</p>' : "") +
      (comunNoVale ? '<p class="dim-aviso dim-aviso--alerta" id="aviso-comun-' + fila.id + '">La compra común solo vale para mercadería (5.1.01): al confirmar se quitan la marca y su motivo.</p>' : "") +
      (conAviso ? '<p class="dim-aviso dim-aviso--alerta" id="' + avisoId + '">Sucursal, turno y compra común solo van en cuentas de ingreso o gasto: al confirmar se quitan.</p>' : "") +
    "</div></td></tr>";
    return '<tbody class="lote-fila" data-lote-fila="' + fila.id + '">' + principal + extra + "</tbody>";
  }

  function renderLoteHtml() {
    var l = est.lote;
    var unLocal = l.unLocal;
    var conCuenta = l.filas.filter(function (f) { return !!f.cuentaId; }).length;
    var total = l.filas.length;
    var sinAsignar = total - conCuenta;
    var textoBoton = conCuenta === 1 ? "Confirmar 1 con cuenta" : "Confirmar los " + conCuenta + " con cuenta";
    var alerta = "";
    if (l.error && l.error.length) {
      var hasta = l.error.slice(0, 10);
      alerta = '<div class="aviso aviso--alerta lote-alerta" role="alert">' +
        "<p><strong>No se confirmó nada. Corregí y volvé a confirmar.</strong></p>" +
        hasta.map(function (e) { return "<p>" + esc(e.texto) + "</p>"; }).join("") +
        (l.error.length > 10 ? "<p>y " + (l.error.length - 10) + " más</p>" : "") +
      "</div>";
    }
    return '<div class="pagina">' +
      '<header class="encabezado"><div>' +
        '<p class="etiqueta">/ Bandeja · Café Ejemplo :</p>' +
        '<h1 class="titulo">Bandeja</h1>' +
        '<p class="bajada">Lo que llegó para revisar y confirmar. Nada de esto está todavía en el libro diario.</p>' +
      "</div></header>" +
      '<section class="tarjeta lote-importado" aria-labelledby="t-lote">' +
        '<header class="lote-cab">' +
          '<div class="lote-cab-texto">' +
            '<span class="etiqueta-lote">Lote importado</span>' +
            '<h2 id="t-lote">' + total + (total === 1 ? " movimiento de una planilla." : " movimientos de una planilla.") + "</h2>" +
            '<p class="lote-archivo">' + ico("planilla") + " movimientos-cafe-ejemplo-noviembre.csv</p>" +
            '<p class="lote-fecha">Importado el 21/12/2026 a las 09:15</p>' +
          "</div>" +
          '<span class="lote-cantidad">' + conCuenta + " con cuenta · " + sinAsignar + " sin asignar</span>" +
        "</header>" +
        alerta +
        '<div class="tabla-lote-scroll"><table class="tabla-lote" aria-label="Movimientos del lote importado">' +
          '<thead><tr><th scope="col">Fecha</th><th scope="col">Motivo</th><th scope="col" class="num">Importe</th><th scope="col">Cuenta o medio de pago</th><th scope="col">Cuenta contable</th></tr></thead>' +
          l.filas.map(function (f) { return filaLoteHtml(f, unLocal); }).join("") +
        "</table></div>" +
        '<p class="ayuda">La cuenta o medio de pago es la cuenta de plata (dónde entró o salió). La cuenta contable es el rubro al que va: algunas filas ya la traen sugerida por una regla y las demás dicen «Sin asignar» hasta que las elijas.</p>' +
        (unLocal ? "" : '<p class="ayuda">Sucursal y turno se eligen por fila. Si la cuenta contable es mercadería, podés marcar «Común a todos los locales» y escribir por qué es común.</p>') +
        '<footer class="lote-pie">' +
          '<p class="ayuda">Se confirman de una sola vez los movimientos que ya tienen cuenta contable. Los que siguen «Sin asignar» quedan pendientes en la bandeja. Recién al confirmar pasan al libro diario.</p>' +
          '<button class="boton boton--tinta" type="button" id="confirmar-lote"' + (conCuenta === 0 ? " disabled" : "") + ">" + textoBoton + "</button>" +
        "</footer>" +
      "</section>" +
    "</div>";
  }

  function renderContenido() {
    var main = $("#contenido");
    if (!main) return;
    var html;
    if (est.vista === "mapeo" || est.vista === "un-local-mapeo") html = renderMapeoHtml();
    else if (est.vista === "vista-previa" || est.vista === "ya-importada" || est.vista === "ya-importada-incluida" || est.vista === "un-local-vista-previa") html = renderPreviewHtml(est.vista);
    else html = renderLoteHtml();
    main.innerHTML = html;
  }

  function focusById(id) {
    var el = document.getElementById(id);
    if (el) el.focus({ preventScroll: true });
  }

  function confirmarLote() {
    if (!est.lote) return;
    var errores = [];
    est.lote.filas.forEach(function (fila) {
      if (fila.comun && !String(fila.motivoComun || "").trim()) {
        errores.push({
          filaId: fila.id,
          linea: fila.linea,
          concepto: fila.motivo,
          texto: "Línea " + fila.linea + " («" + fila.motivo + "»): Falta escribir por qué la compra es común a todos los locales."
        });
      }
    });
    est.lote.error = errores.length ? errores : null;
    renderContenido();
    if (errores.length) {
      focusById("mot-" + errores[0].filaId);
    } else {
      var conCuenta = est.lote.filas.filter(function (f) { return !!f.cuentaId; }).length;
      nota("Se confirmarían " + conCuenta + " movimientos. En la maqueta no se registra nada.");
    }
  }

  // ---------- Estados y hash ----------
  function idDeHash() {
    var id = (location.hash || "").replace(/^#/, "");
    return ESTADOS.some(function (e) { return e.id === id; }) ? id : "mapeo";
  }

  function cargarEstado() {
    var id = idDeHash();
    est.vista = id;
    est.modoLocal = id === "un-local" || id === "un-local-mapeo" || id === "un-local-vista-previa";
    est.mapeo = null;
    est.lote = null;
    if (id === "mapeo") est.mapeo = crearMapeo(false);
    else if (id === "un-local-mapeo") est.mapeo = crearMapeo(true);
    else if (id === "un-local") est.lote = crearLoteUnLocal();
    else if (id.indexOf("lote") === 0) est.lote = crearLote(id);
    renderMenu();
    renderRecorrido();
    renderContenido();
    cerrarMenu();
    cerrarSelector();
    window.scrollTo(0, 0);
    var actual = ESTADOS.filter(function (e) { return e.id === id; })[0];
    document.title = (actual ? actual.n.replace(/^\d+b? · /, "") : "Maqueta") + " · Maqueta · finperz";
  }

  // ---------- Eventos ----------
  document.addEventListener("DOMContentLoaded", function () {
    aplicarTema(temaInicial());
    renderSelector();
    cargarEstado();

    document.addEventListener("click", function (e) {
      var a = e.target.closest("a, button");
      if (!a) {
        if (!e.target.closest(".selector-empresa")) cerrarSelector();
        return;
      }
      var d = a.dataset || {};
      if (a.classList.contains("selector-de-tema")) {
        var nuevo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (err) {}
        aplicarTema(nuevo);
        return;
      }
      if (a.classList.contains("menu-boton")) {
        var nav = $("#menu-negocio");
        var abierto = nav && nav.getAttribute("data-abierto") === "true";
        if (nav) nav.setAttribute("data-abierto", abierto ? "false" : "true");
        a.setAttribute("aria-expanded", abierto ? "false" : "true");
        cerrarSelector();
        return;
      }
      if (a.classList.contains("selector-actual")) {
        var panel = $("#lista-empresas");
        var abiertoPanel = panel && !panel.hidden;
        if (abiertoPanel) cerrarSelector();
        else {
          cerrarMenu();
          if (panel) panel.hidden = false;
          a.setAttribute("aria-expanded", "true");
        }
        return;
      }
      if (d.empresa) {
        cerrarSelector();
        var actual = $(".selector-actual");
        if (actual) actual.focus({ preventScroll: true });
        if (d.empresa !== "Café Ejemplo") nota("Esta maqueta solo tiene datos de Café Ejemplo.");
        return;
      }
      if (d.grupo) {
        est.abiertos[d.grupo] = !est.abiertos[d.grupo];
        renderMenu();
        var boton = document.querySelector('[data-grupo="' + d.grupo + '"]');
        if (boton) boton.focus({ preventScroll: true });
        return;
      }
      if (d.enApp) {
        e.preventDefault();
        nota(d.enApp + " No forma parte de esta maqueta.");
        return;
      }
      if (d.note) {
        e.preventDefault();
        nota(d.note);
        return;
      }
      if (d.ir) {
        e.preventDefault();
        if (location.hash === "#" + d.ir) cargarEstado();
        else location.hash = d.ir;
        return;
      }
      if (a.id === "confirmar-lote") {
        e.preventDefault();
        confirmarLote();
        return;
      }
    });

    document.addEventListener("change", function (e) {
      var t = e.target;
      if (t.matches("[data-mapa]")) {
        var k = t.getAttribute("data-mapa");
        var campo = est.mapeo.campos.filter(function (f) { return f.k === k; })[0];
        if (campo) campo.valor = t.value;
        renderContenido();
        focusById(t.id);
        return;
      }
      if (!est.lote) return;
      if (t.matches("[data-lote-cuenta]")) {
        var f1 = buscarFila(t.getAttribute("data-lote-cuenta"));
        if (!f1) return;
        f1.cuentaId = t.value;
        f1.sugerida = false;
        est.lote.error = null;
        renderContenido();
        focusById(t.id);
        return;
      }
      if (t.matches("[data-lote-suc]")) {
        var f2 = buscarFila(t.getAttribute("data-lote-suc"));
        if (!f2) return;
        var valor = t.value;
        var eraComun = f2.comun;
        if (valor === "comun") {
          f2.comun = true;
          f2.sucursal = "";
          f2.avisoQuita = false;
        } else {
          f2.comun = false;
          if (eraComun) {
            f2.motivoComun = "";
            f2.avisoQuita = true;
          } else {
            f2.avisoQuita = false;
          }
          f2.sucursal = valor;
        }
        est.lote.error = null;
        renderContenido();
        focusById(t.id);
        return;
      }
      if (t.matches("[data-lote-turno]")) {
        var f3 = buscarFila(t.getAttribute("data-lote-turno"));
        if (!f3) return;
        f3.turno = t.value;
        est.lote.error = null;
        renderContenido();
        focusById(t.id);
        return;
      }
    });

    document.addEventListener("input", function (e) {
      var t = e.target;
      if (!t.matches("[data-lote-motivo]") || !est.lote) return;
      var fila = buscarFila(t.getAttribute("data-lote-motivo"));
      if (fila) fila.motivoComun = t.value;
    });

    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if ($("#lista-empresas") && !$("#lista-empresas").hidden) {
        cerrarSelector();
        var b = $(".selector-actual");
        if (b) b.focus({ preventScroll: true });
      } else if ($("#menu-negocio") && $("#menu-negocio").getAttribute("data-abierto") === "true") {
        cerrarMenu();
        var mb = $(".menu-boton");
        if (mb) mb.focus({ preventScroll: true });
      }
    });

    window.addEventListener("hashchange", function () {
      cargarEstado();
      var main = $("#contenido");
      if (main) main.focus({ preventScroll: true });
    });
  });
})();
