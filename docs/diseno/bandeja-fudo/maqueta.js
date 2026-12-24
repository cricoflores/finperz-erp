// Maqueta · fichas #333 y #334: Bandeja de ventas de Fudo por día y Configuración de Fudo.
// Estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  // Menú real (apps/web/app/menu-catalogo.ts) con «Configuración de Fudo» en lugar de «Medios de pago» (#334).
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { tipo: "item", clave: "inicio", etiqueta: "Inicio", icono: "inicio", vista: "1" },
      { tipo: "item", clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja", vista: "bandeja", contador: true }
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
      { tipo: "item", etiqueta: "Arqueos de caja", icono: "arqueo", nota: "Arqueos de caja" },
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
      { tipo: "grupo", id: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", abierto: true, hijos: [
        { tipo: "item", clave: "fudo", etiqueta: "Fudo", ariaLabel: "Importar Fudo", nota: "Importar Fudo" }
      ] },
      { tipo: "item", etiqueta: "Movimientos desde planilla", icono: "importar", nota: "Movimientos desde planilla" },
      { tipo: "item", etiqueta: "Bancos", icono: "banco", proximo: true }
    ] },
    { id: "conectores", titulo: "Conectores", descripcion: "Conexiones automáticas con clave",
      aviso: "Todavía sin conexiones automáticas · llega en R2", nodos: [
        { tipo: "item", etiqueta: "Inteligencia artificial", icono: "ia", proximo: true }
      ] },
    { id: "agentes", sinTituloMenu: true, nodos: [
      { tipo: "item", etiqueta: "Agentes", icono: "agentes", proximo: true }
    ] },
    { id: "configuracion", titulo: "Configuración", fija: true, nodos: [
      { tipo: "item", etiqueta: "Configuración de Fudo", icono: "medios", vista: "config-fudo" },
      { tipo: "item", etiqueta: "Plan de cuentas", icono: "cuentas", nota: "Plan de cuentas" },
      { tipo: "item", etiqueta: "Sucursales y turnos", icono: "sucursales", nota: "Sucursales y turnos" },
      { tipo: "item", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú" }
    ] }
  ];

  var PENDIENTES = { "1": 430, "2": 430, "3": 430, "4": 430, "5": 430, "6": 430, "7": 430, "8": 430, "9": 98, "10": 430 };
  var abiertos = { "puntos-venta": true };
  var vistaActual = "1";
  var diaAbierto = 13;
  var diaPagina = 1;
  var POR_PAGINA_DIA = 8;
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
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 5000);
  }
  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // ---------- Datos inventados de noviembre 2026 (Café Ejemplo) ----------
  var MEDIOS = {
    efectivo: { nombre: "Efectivo", corto: "Efectivo" },
    mp: { nombre: "Mercado Pago QR", corto: "Mercado Pago QR" },
    tarjeta: { nombre: "Tarjeta", corto: "Tarjeta" },
    pedidosya: { nombre: "PedidosYa", corto: "PedidosYa" },
    efectivo_mostrador: { nombre: "Efectivo mostrador", corto: "Efectivo mostrador" },
    cc: { nombre: "Cuenta corriente", corto: "Cuenta corriente" }
  };
  var ORDEN_MEDIOS = ["efectivo", "mp", "tarjeta", "pedidosya", "efectivo_mostrador", "cc"];
  var ROTACION = ["efectivo", "mp", "tarjeta", "pedidosya"];
  var DIAS_SEMANA = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  var DIAS_LARGOS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  var MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

  var BLOQUEOS = {
    20: ["medio"], 21: ["medio"],
    23: ["propina"], 25: ["propina"],
    27: ["cliente"], 28: ["revision"],
    29: ["desvio"], 30: ["desvio"]
  };
  var CANTIDAD_BLOQUEADA = { 20: 12, 21: 12, 23: 11, 25: 11, 27: 15, 28: 13, 29: 12, 30: 12 };
  var MOTIVOS = {
    medio: {
      titulo: "Medio sin asignar",
      texto: "«Efectivo mostrador» todavía no tiene destino ni canal. Las ventas de esos días no se pueden confirmar hasta asignarlo.",
      boton: "Resolver medio de pago", accion: "ir", destino: "5"
    },
    propina: {
      titulo: "Propina sin revisar",
      texto: "Hay propinas de Mercado Pago sin confirmar. Si la respuesta es la misma, se revisan todas juntas.",
      boton: "Revisar propinas", accion: "ir", destino: "7"
    },
    cliente: {
      titulo: "Cliente sin elegir",
      texto: "Una venta es a cuenta corriente y falta elegir la cuenta del cliente.",
      boton: "Elegir cliente", accion: "nota", nota: "se elige la cuenta corriente del cliente"
    },
    revision: {
      titulo: "Venta en revisión",
      texto: "Una venta de Fudo quedó marcada para revisar antes de confirmar el día.",
      boton: "Revisar venta", accion: "nota", nota: "se abre la venta que quedó en revisión"
    },
    desvio: {
      titulo: "Desvío de Mercado Pago",
      texto: "Mercado Pago informa un importe distinto al de las ventas de Fudo en esos días.",
      boton: "Revisar desvío", accion: "nota", nota: "se abre el aviso de desvío de Mercado Pago"
    }
  };
  var ORDEN_MOTIVOS = ["medio", "propina", "cliente", "revision", "desvio"];

  var fmtPesos = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function pesos(centavos) {
    return "$ " + fmtPesos.format(centavos / 100);
  }
  function fechaCorta(dia) {
    var d = new Date(Date.UTC(2026, 10, dia));
    return DIAS_SEMANA[d.getUTCDay()] + " " + pad2(dia) + " nov";
  }
  function fechaLarga(dia) {
    var d = new Date(Date.UTC(2026, 10, dia));
    return DIAS_LARGOS[d.getUTCDay()] + " " + dia + " de noviembre de 2026";
  }

  var DIAS = [];
  var secuencia = 0;
  for (var dia = 1; dia <= 30; dia += 1) {
    var bloqueos = BLOQUEOS[dia] || [];
    var cantidad = bloqueos.length ? CANTIDAD_BLOQUEADA[dia] : ((dia === 1 || dia === 2) ? 16 : 15);
    var ventas = [];
    for (var i = 0; i < cantidad; i += 1) {
      secuencia += 1;
      var esPropina = (dia === 23 && [2, 6, 9].indexOf(i) !== -1) || (dia === 25 && [1, 7].indexOf(i) !== -1);
      var medioId = ROTACION[(dia + i) % 4];
      if (bloqueos.indexOf("medio") !== -1) medioId = "efectivo_mostrador";
      if (bloqueos.indexOf("cliente") !== -1 && i === cantidad - 1) medioId = "cc";
      if (esPropina) medioId = "mp";
      var importe = 180000 + ((secuencia * 13711) % 520000);
      var propina = esPropina ? Math.round((importe * 0.1) / 100) * 100 : 0;
      var hora = 9 + Math.floor((i * 45) / 60);
      var minuto = (i * 45) % 60;
      ventas.push({
        numero: secuencia, hora: pad2(hora) + ":" + pad2(minuto), medioId: medioId,
        importe: importe, propina: propina
      });
    }
    var total = 0;
    var porMedio = {};
    ventas.forEach(function (v) {
      total += v.importe;
      porMedio[v.medioId] = (porMedio[v.medioId] || 0) + v.importe;
    });
    DIAS.push({
      dia: dia, etiqueta: fechaCorta(dia), etiquetaLarga: fechaLarga(dia),
      ventas: ventas, bloqueos: bloqueos, total: total, porMedio: porMedio
    });
  }

  function porNumero(n) {
    for (var j = 0; j < DIAS.length; j += 1) if (DIAS[j].dia === n) return DIAS[j];
    return DIAS[12];
  }
  function sumarVentas(lista) {
    return lista.reduce(function (acc, d) { return acc + d.ventas.length; }, 0);
  }
  function sumarTotales(lista) {
    return lista.reduce(function (acc, d) { return acc + d.total; }, 0);
  }
  var LISTOS = DIAS.filter(function (d) { return d.bloqueos.length === 0; });
  var FRENADOS = DIAS.filter(function (d) { return d.bloqueos.length > 0; });
  var KPIS = {
    diasListos: LISTOS.length,
    ventasListos: sumarVentas(LISTOS),
    totalListos: sumarTotales(LISTOS),
    diasFrenados: FRENADOS.length,
    ventasFrenados: sumarVentas(FRENADOS),
    totalFrenados: sumarTotales(FRENADOS),
    totalVentas: DIAS.length ? sumarVentas(DIAS) : 0,
    totalGeneral: sumarTotales(DIAS)
  };
  var PROPINAS = [];
  DIAS.forEach(function (d) {
    d.ventas.forEach(function (v) {
      if (v.propina > 0) PROPINAS.push({ dia: d, venta: v });
    });
  });
  var PROPINAS_TOTAL = PROPINAS.reduce(function (acc, p) { return acc + p.venta.propina; }, 0);
  var PROPINAS_DIAS = [];
  PROPINAS.forEach(function (p) { if (PROPINAS_DIAS.indexOf(p.dia.dia) === -1) PROPINAS_DIAS.push(p.dia.dia); });
  var MOTIVOS_STATS = {};
  ORDEN_MOTIVOS.forEach(function (clave) {
    var dias = FRENADOS.filter(function (d) { return d.bloqueos.indexOf(clave) !== -1; });
    MOTIVOS_STATS[clave] = { dias: dias, ventas: sumarVentas(dias) };
  });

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
    var activo = false;
    if (nodo.vista === "inicio" || nodo.vista === "1") activo = vistaActual === "1";
    else if (nodo.vista === "bandeja") activo = ["2", "3", "4", "7", "8", "9", "10"].indexOf(vistaActual) !== -1;
    else if (nodo.vista === "config-fudo") activo = vistaActual === "5" || vistaActual === "6";
    if (nodo.clave === "bandeja") {
      var n = PENDIENTES[vistaActual] || 0;
      var etiquetaBandeja = n === 1 ? "Bandeja, 1 pendiente" : "Bandeja, " + n + " pendientes";
      return '<a class="' + claseBase + '" href="#2" data-ir="2" aria-label="' + esc(n > 0 ? etiquetaBandeja : "Bandeja") + '"' +
        (activo ? ' aria-current="page"' : "") + ">" + icono(nodo.icono) +
        "<span>Bandeja</span>" + (n > 0 ? '<span class="menu-num" aria-hidden="true">' + n + "</span>" : "") + "</a>";
    }
    if (nodo.vista) {
      var destino = nodo.vista === "config-fudo" ? "5" : nodo.vista;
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

  // ---------- Render de datos ----------
  function llenarDatos() {
    var datos = {
      "total-ventas": String(KPIS.totalVentas),
      "dias-listos": String(KPIS.diasListos),
      "ventas-listos": String(KPIS.ventasListos),
      "total-listos": pesos(KPIS.totalListos),
      "dias-frenados": String(KPIS.diasFrenados),
      "ventas-frenados": String(KPIS.ventasFrenados),
      "total-frenados": pesos(KPIS.totalFrenados),
      "tips-cantidad": String(PROPINAS.length),
      "tips-dias": String(PROPINAS_DIAS.length),
      "tips-total": pesos(PROPINAS_TOTAL),
      "dias-ocultos": String(Math.max(0, KPIS.diasListos - 10))
    };
    todos("[data-dato]").forEach(function (el) {
      var k = el.getAttribute("data-dato");
      if (Object.prototype.hasOwnProperty.call(datos, k)) el.textContent = datos[k];
    });
  }

  function desgloseHtml(d) {
    return ORDEN_MEDIOS.filter(function (id) { return d.porMedio[id]; }).map(function (id) {
      return '<span class="bf-medio-desglose"><span class="bf-medio-nombre">' + esc(MEDIOS[id].corto) +
        "</span><span>" + pesos(d.porMedio[id]) + "</span></span>";
    }).join("");
  }

  function renderDiasListos() {
    var tbody = document.getElementById("bf-dias-listos");
    if (!tbody) return;
    tbody.innerHTML = LISTOS.slice().sort(function (a, b) { return b.dia - a.dia; }).map(function (d) {
      return "<tr>" +
        '<td class="bf-col-check"><input type="checkbox" checked aria-label="Elegir el día ' + esc(d.etiqueta) + '"></td>' +
        '<td data-etiqueta="Día"><strong class="bf-dia-nombre">' + esc(d.etiqueta) + "</strong></td>" +
        '<td data-etiqueta="Ventas" class="num">' + d.ventas.length + "</td>" +
        '<td data-etiqueta="Total" class="num"><strong>' + pesos(d.total) + "</strong></td>" +
        '<td data-etiqueta="Por medio de pago"><div class="bf-medios-celda">' + desgloseHtml(d) + "</div></td>" +
        '<td data-etiqueta=""><button class="enlace-boton" type="button" data-dia="' + d.dia + '">Ver ventas</button></td>' +
        "</tr>";
    }).join("");
  }

  function renderDia() {
    var d = porNumero(diaAbierto);
    var titulo = document.getElementById("bf-dia-titulo");
    var resumen = document.getElementById("bf-dia-resumen");
    var total = document.getElementById("bf-dia-total");
    var medios = document.getElementById("bf-dia-medios");
    if (!titulo) return;
    titulo.textContent = d.etiquetaLarga;
    resumen.textContent = d.ventas.length + " ventas";
    total.textContent = pesos(d.total);
    medios.innerHTML = ORDEN_MEDIOS.filter(function (id) { return d.porMedio[id]; }).map(function (id) {
      return '<span class="bf-medio-total"><span class="label">' + esc(MEDIOS[id].nombre) + "</span><strong>" + pesos(d.porMedio[id]) + "</strong></span>";
    }).join("");
    var totalPaginas = Math.max(1, Math.ceil(d.ventas.length / POR_PAGINA_DIA));
    if (diaPagina > totalPaginas) diaPagina = totalPaginas;
    if (diaPagina < 1) diaPagina = 1;
    var desde = (diaPagina - 1) * POR_PAGINA_DIA;
    var hasta = Math.min(desde + POR_PAGINA_DIA, d.ventas.length);
    var tbody = document.getElementById("bf-dia-filas");
    tbody.innerHTML = d.ventas.slice(desde, hasta).map(function (v) {
      return "<tr>" +
        '<td data-etiqueta="Hora" class="fecha">' + esc(v.hora) + "</td>" +
        '<td data-etiqueta="Venta"><strong>Venta ' + pad2(v.numero) + "</strong></td>" +
        '<td data-etiqueta="Medio">' + esc(MEDIOS[v.medioId].nombre) + "</td>" +
        '<td data-etiqueta="Propina" class="num">' + (v.propina ? pesos(v.propina) : "—") + "</td>" +
        '<td data-etiqueta="Importe" class="num"><strong>' + pesos(v.importe) + "</strong></td>" +
        "</tr>";
    }).join("");
    var info = document.getElementById("bf-dia-paginacion-info");
    if (info) info.textContent = "Mostrando " + (desde + 1) + "–" + hasta + " de " + d.ventas.length + " ventas";
    var paginas = document.getElementById("bf-dia-paginas");
    if (paginas) {
      var botones = "";
      for (var p = 1; p <= totalPaginas; p += 1) {
        botones += '<button type="button" class="btn btn-chico ' + (p === diaPagina ? "btn-ink" : "btn-sec") +
          '" data-pagina="' + p + '" aria-label="Página ' + p + '">' + p + "</button>";
      }
      paginas.innerHTML = botones;
    }
    var anterior = document.getElementById("bf-dia-anterior");
    var siguiente = document.getElementById("bf-dia-siguiente");
    if (anterior) anterior.disabled = diaPagina <= 1;
    if (siguiente) siguiente.disabled = diaPagina >= totalPaginas;
  }

  function renderBloqueados() {
    var cont = document.getElementById("bf-bloqueados");
    if (!cont) return;
    cont.innerHTML = ORDEN_MOTIVOS.map(function (clave) {
      var m = MOTIVOS[clave];
      var st = MOTIVOS_STATS[clave];
      var diasTexto = st.dias.length === 1 ? "1 día" : st.dias.length + " días";
      var ventasTexto = st.ventas === 1 ? "1 venta" : st.ventas + " ventas";
      var extra = clave === "propina" ? " · " + PROPINAS.length + " propinas" : "";
      var boton = m.accion === "ir"
        ? '<button class="btn btn-tinta btn-chico" type="button" data-ir="' + m.destino + '">' + esc(m.boton) + "</button>"
        : '<button class="btn btn-sec btn-chico" type="button" data-en-app="' + esc(m.nota) + '">' + esc(m.boton) + "</button>";
      return '<article class="tarjeta bf-motivo">' +
        '<div class="bf-motivo-cab"><div><p class="label">/ Motivo :</p><h3>' + esc(m.titulo) + "</h3></div>" +
        '<span class="etiqueta etiqueta-fuego">' + diasTexto + " · " + ventasTexto + "</span></div>" +
        '<p class="ayuda">' + esc(m.texto) + "</p>" +
        '<p class="ayuda bf-motivo-dias">Días: ' + st.dias.map(function (d) { return pad2(d.dia) + "/11"; }).join(", ") + extra + "</p>" +
        '<div class="acciones">' + boton + "</div></article>";
    }).join("");
  }

  function renderPropinas() {
    var tbody = document.getElementById("bf-propinas-filas");
    if (!tbody) return;
    tbody.innerHTML = PROPINAS.map(function (p) {
      return "<tr>" +
        '<td class="bf-col-check"><input type="checkbox" checked aria-label="Elegir la propina de la venta ' + pad2(p.venta.numero) + '"></td>' +
        '<td data-etiqueta="Día"><strong class="bf-dia-nombre">' + esc(p.dia.etiqueta) + "</strong></td>" +
        '<td data-etiqueta="Venta"><strong>Venta ' + pad2(p.venta.numero) + "</strong></td>" +
        '<td data-etiqueta="Medio">' + esc(MEDIOS[p.venta.medioId].nombre) + "</td>" +
        '<td data-etiqueta="Propina" class="num"><strong>' + pesos(p.venta.propina) + "</strong></td>" +
        "</tr>";
    }).join("");
  }

  function renderResultadoMotivos() {
    var cont = document.getElementById("bf-resultado-motivos");
    if (!cont) return;
    cont.innerHTML = ORDEN_MOTIVOS.map(function (clave) {
      var st = MOTIVOS_STATS[clave];
      if (!st.dias.length) return "";
      return "<li><strong>" + esc(MOTIVOS[clave].titulo) + "</strong>: " +
        (st.dias.length === 1 ? "1 día" : st.dias.length + " días") + " · " +
        (st.ventas === 1 ? "1 venta" : st.ventas + " ventas") + "</li>";
    }).join("");
  }

  function renderMobile() {
    var bandeja = document.getElementById("bf-mobile-bandeja");
    var confirmacion = document.getElementById("bf-mobile-confirmacion");
    if (!bandeja || !confirmacion) return;
    var primeras = LISTOS.slice().sort(function (a, b) { return b.dia - a.dia; }).slice(0, 3);
    bandeja.innerHTML =
      '<div class="bf-movil-cab"><p class="label">/ Bandeja · Café Ejemplo :</p><h3>Bandeja</h3>' +
      '<p class="ayuda">Ventas de Fudo de noviembre 2026.</p></div>' +
      '<div class="bf-movil-tabs"><span class="bf-movil-tab bf-movil-tab--activa">Para revisar (430)</span><span class="bf-movil-tab">Ya resueltos</span></div>' +
      '<div class="bf-movil-resumen">' +
        '<div class="tarjeta bf-movil-dato"><p class="label">/ Días listos :</p><p class="bf-cifra"><strong>' + KPIS.diasListos + "</strong><span>días</span></p><p class=\"ayuda\">" + KPIS.ventasListos + " ventas · " + pesos(KPIS.totalListos) + "</p></div>" +
        '<div class="tarjeta bf-movil-dato"><p class="label">/ Días frenados :</p><p class="bf-cifra"><strong>' + KPIS.diasFrenados + "</strong><span>días</span></p><p class=\"ayuda\">" + KPIS.ventasFrenados + " ventas · 5 motivos</p></div>" +
      "</div>" +
      '<div class="bf-movil-dias">' + primeras.map(function (d) {
        return '<div class="tarjeta bf-movil-dia"><div class="bf-movil-dia-cab"><strong>' + esc(d.etiqueta) + "</strong><span>" + d.ventas.length + " ventas · " + pesos(d.total) + "</span></div>" +
          '<div class="bf-medios-celda">' + desgloseHtml(d) + "</div>" +
          '<button class="enlace-boton" type="button" data-dia="' + d.dia + '">Ver ventas</button></div>';
      }).join("") + "</div>" +
      '<p class="ayuda">Se muestran 3 de ' + KPIS.diasListos + " días listos.</p>" +
      '<button class="btn btn-fuego bf-movil-btn" type="button" data-ir="8">Elegir días y confirmar</button>';
    confirmacion.innerHTML =
      '<div class="bf-movil-cab"><p class="label">/ Bandeja · Confirmar días :</p><h3>Elegir días y confirmar</h3></div>' +
      '<p class="ayuda">Un día se confirma entero y genera un solo asiento resumen.</p>' +
      '<div class="tarjeta bf-movil-dato"><p class="label">/ Lo que vas a confirmar :</p>' +
      '<p class="bf-cifra"><strong>' + KPIS.diasListos + "</strong><span>días</span></p>" +
      '<dl class="bf-resumen-lineas"><div><dt>Ventas</dt><dd>' + KPIS.ventasListos + "</dd></div><div><dt>Total</dt><dd><strong>" + pesos(KPIS.totalListos) + "</strong></dd></div><div><dt>Asientos</dt><dd>" + KPIS.diasListos + " · uno por día</dd></div></dl></div>" +
      '<div class="aviso aviso-fuego bf-aviso-ocultos"><svg class="ico" aria-hidden="true"><use href="#i-alerta"/></svg><div><p>Incluye <strong>' + Math.max(0, KPIS.diasListos - 10) + " días</strong> que no están en esta página. Si confirmás, también se aprueban.</p></div></div>" +
      '<label class="bf-check"><input type="checkbox" checked><span>Sí, confirmo también los ' + Math.max(0, KPIS.diasListos - 10) + " días que no están a la vista.</span></label>" +
      '<div class="acciones-resultado bf-movil-acciones"><button class="btn btn-sec" type="button" data-ir="2">Volver</button><button class="btn btn-fuego" type="button" data-ir="9">Confirmar ' + KPIS.diasListos + " días</button></div>";
  }

  // ---------- Navegación y eventos ----------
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
  function mostrarEstado(id, inicial) {
    if (id === "inicio" || id === "bandeja") id = id === "inicio" ? "1" : "2";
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
    cerrarMenu();
    cerrarSelector();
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

    llenarDatos();
    renderDiasListos();
    renderDia();
    renderBloqueados();
    renderPropinas();
    renderResultadoMotivos();
    renderMobile();

    document.addEventListener("click", function (evento) {
      var diaBtn = evento.target.closest ? evento.target.closest("[data-dia]") : null;
      if (diaBtn) {
        evento.preventDefault();
        diaAbierto = parseInt(diaBtn.getAttribute("data-dia"), 10) || 13;
        diaPagina = 1;
        renderDia();
        mostrarEstado("3");
        return;
      }
      var paginaBtn = evento.target.closest ? evento.target.closest("[data-pagina]") : null;
      if (paginaBtn) {
        evento.preventDefault();
        diaPagina = parseInt(paginaBtn.getAttribute("data-pagina"), 10) || 1;
        renderDia();
        return;
      }
      if (evento.target && evento.target.id === "bf-dia-anterior") {
        diaPagina = Math.max(1, diaPagina - 1);
        renderDia();
        return;
      }
      if (evento.target && evento.target.id === "bf-dia-siguiente") {
        diaPagina += 1;
        renderDia();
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

    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual) mostrarEstado(h);
    });

    var hash = (location.hash || "").replace(/^#/, "");
    mostrarEstado(hash || "1", true);
  });
})();
