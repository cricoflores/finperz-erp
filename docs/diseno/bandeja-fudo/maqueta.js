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

  var PENDIENTES = { "1": 439, "2": 439, "3": 439, "4": 439, "5": 439, "6": 439, "7": 439, "8": 439, "9": 107, "10": 439 };
  var abiertos = { "puntos-venta": true };
  var vistaActual = "1";
  var diaAbierto = 13;
  var diaPagina = 1;
  var POR_PAGINA_DIA = 50;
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
    efectivo: { nombre: "Efectivo", corto: "Efectivo", cuenta: "1.1.01.01 · Efectivo en poder (caja)", canal: "Salón" },
    mp: { nombre: "Mercado Pago QR", corto: "Mercado Pago QR", cuenta: "1.1.01.06.50 · Mercado Pago QR y Point a acreditar", canal: "Salón" },
    tarjeta: { nombre: "Tarjeta", corto: "Tarjeta", cuenta: "1.1.01.06.02 · Getnet a acreditar", canal: "Salón" },
    pedidosya: { nombre: "PedidosYa", corto: "PedidosYa", cuenta: "1.1.01.06.05 · PedidosYa a acreditar", canal: "Delivery" },
    transferencia: { nombre: "Transferencia", corto: "Transferencia", cuenta: "1.1.02 · Banco – cuenta corriente (ejemplo)", canal: "Salón" },
    efectivo_mostrador: { nombre: "Efectivo mostrador", corto: "Efectivo mostrador", cuenta: "Falta asignar destino y canal", canal: "—" },
    cc: { nombre: "Cuenta corriente", corto: "Cuenta corriente", cuenta: "Cuenta corriente de clientes (subcuenta por persona)", canal: "Salón" }
  };
  var ORDEN_MEDIOS = ["efectivo", "mp", "tarjeta", "pedidosya", "transferencia", "efectivo_mostrador", "cc"];
  var ROTACION = ["efectivo", "mp", "tarjeta", "pedidosya", "transferencia"];
  var DIAS_SEMANA = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  var DIAS_LARGOS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  var MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  var GASTOS_CANTIDAD = 8;
  var MOVIMIENTOS_CANTIDAD = 1;

  var BLOQUEOS = {
    20: ["medio"], 21: ["medio"],
    23: ["propina"], 25: ["propina"],
    27: ["cliente"], 28: ["revision"],
    29: ["desvio"], 30: ["desvio"]
  };
  var CANTIDAD_BLOQUEADA = { 20: 12, 21: 12, 23: 11, 25: 11, 27: 15, 28: 13, 29: 12, 30: 12 };

  var fmtPesos = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function pesos(centavos) {
    return "$ " + fmtPesos.format(centavos / 100);
  }
  function textoDiferencia(centavos) {
    if (centavos === 0) return "Sin diferencia";
    return (centavos > 0 ? "Sobra " : "Falta ") + pesos(Math.abs(centavos));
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
    var tieneDesvio = bloqueos.indexOf("desvio") !== -1;
    var ventas = [];
    for (var i = 0; i < cantidad; i += 1) {
      secuencia += 1;
      var esPropinaMp = (dia === 23 && [2, 6, 9].indexOf(i) !== -1) || (dia === 25 && [1, 7].indexOf(i) !== -1);
      var esPropinaTarjeta = (dia === 23 && i === 4);
      var esPropinaDelivery = (dia === 25 && i === 5);
      var esPropinaEfectivo = (dia === 8 && i === 3) || (dia === 17 && i === 7);
      var esPropina = esPropinaMp || esPropinaTarjeta || esPropinaDelivery || esPropinaEfectivo;
      var medioId = ROTACION[(dia + i) % ROTACION.length];
      if (bloqueos.indexOf("medio") !== -1) medioId = "efectivo_mostrador";
      if (bloqueos.indexOf("cliente") !== -1 && i === cantidad - 1) medioId = "cc";
      if (tieneDesvio) medioId = (i % 3 === 0) ? "efectivo" : ((i % 3 === 1) ? "mp" : "tarjeta");
      if (esPropinaMp) medioId = "mp";
      if (esPropinaTarjeta) medioId = "tarjeta";
      if (esPropinaDelivery) medioId = "pedidosya";
      if (esPropinaEfectivo) medioId = "efectivo";
      var importe = 180000 + ((secuencia * 13711) % 520000);
      var propina = esPropina ? Math.round((importe * 0.1) / 100) * 100 : 0;
      var propinaTipo = esPropinaMp ? "mp" : esPropinaTarjeta ? "tarjeta" : esPropinaDelivery ? "delivery" : esPropinaEfectivo ? "efectivo" : null;
      var hora = 9 + Math.floor((i * 45) / 60);
      var minuto = (i * 45) % 60;
      ventas.push({
        numero: secuencia, hora: pad2(hora) + ":" + pad2(minuto), medioId: medioId,
        importe: importe, propina: propina, propinaTipo: propinaTipo,
        enRevision: bloqueos.indexOf("revision") !== -1 && i === cantidad - 1
      });
    }
    var total = 0;
    var porMedio = {};
    var ventasMp = 0;
    ventas.forEach(function (v) {
      total += v.importe;
      porMedio[v.medioId] = (porMedio[v.medioId] || 0) + v.importe;
      if (v.medioId === "mp") ventasMp += v.importe;
    });
    DIAS.push({
      dia: dia, etiqueta: fechaCorta(dia), etiquetaLarga: fechaLarga(dia),
      ventas: ventas, bloqueos: bloqueos, total: total, porMedio: porMedio, ventasMp: ventasMp,
      cobrosMp: tieneDesvio ? ventasMp + (dia === 29 ? 245000 : -178000) : null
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
  function sumarPropinas(lista) {
    return lista.reduce(function (acc, p) { return acc + p.venta.propina; }, 0);
  }
  var LISTOS = DIAS.filter(function (d) { return d.bloqueos.length === 0; });
  var FRENADOS = DIAS.filter(function (d) { return d.bloqueos.length > 0; });
  var DESVIO_DIAS = FRENADOS.filter(function (d) { return d.bloqueos.indexOf("desvio") !== -1; });

  var PROPINAS_MP = [];
  var PROPINAS_OTRAS = [];
  var PROPINAS_EFECTIVO = [];
  DIAS.forEach(function (d) {
    d.ventas.forEach(function (v) {
      if (!v.propina) return;
      if (v.propinaTipo === "mp") PROPINAS_MP.push({ dia: d, venta: v });
      else if (v.propinaTipo === "efectivo") PROPINAS_EFECTIVO.push({ dia: d, venta: v });
      else PROPINAS_OTRAS.push({ dia: d, venta: v });
    });
  });
  var PROPINAS_MP_DIAS = [];
  PROPINAS_MP.forEach(function (p) { if (PROPINAS_MP_DIAS.indexOf(p.dia.dia) === -1) PROPINAS_MP_DIAS.push(p.dia.dia); });
  var PROPINAS_MP_TOTAL = sumarPropinas(PROPINAS_MP);
  var PROPINAS_EFECTIVO_TOTAL = sumarPropinas(PROPINAS_EFECTIVO);

  var VENTAS_POR_MEDIO = {};
  DIAS.forEach(function (d) {
    d.ventas.forEach(function (v) {
      if (!VENTAS_POR_MEDIO[v.medioId]) VENTAS_POR_MEDIO[v.medioId] = { cantidad: 0, total: 0 };
      VENTAS_POR_MEDIO[v.medioId].cantidad += 1;
      VENTAS_POR_MEDIO[v.medioId].total += v.importe;
    });
  });

  var KPIS = {
    diasListos: LISTOS.length,
    ventasListos: sumarVentas(LISTOS),
    totalListos: sumarTotales(LISTOS),
    diasFrenados: FRENADOS.length,
    ventasFrenados: sumarVentas(FRENADOS),
    totalFrenados: sumarTotales(FRENADOS),
    totalVentas: sumarVentas(DIAS),
    totalGeneral: sumarTotales(DIAS),
    controlesPendientes: DESVIO_DIAS.length,
    gastos: GASTOS_CANTIDAD,
    movimientos: MOVIMIENTOS_CANTIDAD,
    propuestasPendientes: sumarVentas(DIAS) + GASTOS_CANTIDAD + MOVIMIENTOS_CANTIDAD
  };

  var MOTIVOS_STATS = {};
  var ORDEN_MOTIVOS = ["medio", "propina", "cliente", "revision", "desvio"];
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
      if (vistaActual === "9") {
        var confirmadosBadge = CONFIRMADOS || LISTOS;
        var listosPendientes = LISTOS.filter(function (d) { return confirmadosBadge.indexOf(d) === -1; });
        n = sumarVentas(FRENADOS) + sumarVentas(listosPendientes) + GASTOS_CANTIDAD + MOVIMIENTOS_CANTIDAD;
      }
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

  // ---------- Estado de selección ----------
  var seleccionDias = {};
  var seleccionPropinas = {};
  var respuestaPropinas = null;
  var confirmoOcultos8 = false;
  var confirmoOcultos10 = false;
  var CONFIRMADOS = null;

  LISTOS.forEach(function (d) { seleccionDias[d.dia] = true; });
  PROPINAS_MP.forEach(function (p) { seleccionPropinas[p.venta.numero] = true; });

  function diasSeleccionados() {
    return LISTOS.filter(function (d) { return !!seleccionDias[d.dia]; }).sort(function (a, b) { return a.dia - b.dia; });
  }
  var VISIBLES_8 = LISTOS.slice().sort(function (a, b) { return a.dia - b.dia; }).slice(0, 10);
  var PRIMERAS_MOVIL = LISTOS.slice().sort(function (a, b) { return b.dia - a.dia; }).slice(0, 3);

  function calcularTotalesSel() {
    var dias = diasSeleccionados();
    var total = 0;
    var ventas = 0;
    var propinasEfectivo = 0;
    var propinasOtras = 0;
    var porMedio = {};
    var porCanal = { "Salón": 0, "Delivery": 0 };
    dias.forEach(function (d) {
      total += d.total;
      ventas += d.ventas.length;
      d.ventas.forEach(function (v) {
        porMedio[v.medioId] = (porMedio[v.medioId] || 0) + v.importe;
        var canal = MEDIOS[v.medioId].canal === "Delivery" ? "Delivery" : "Salón";
        porCanal[canal] += v.importe;
        if (v.propina > 0) {
          if (v.propinaTipo === "efectivo") propinasEfectivo += v.propina;
          else propinasOtras += v.propina;
        }
      });
    });
    return {
      dias: dias, diasCount: dias.length, ventas: ventas, total: total, asientos: dias.length,
      porMedio: porMedio, porCanal: porCanal, propinasEfectivo: propinasEfectivo, propinasOtras: propinasOtras
    };
  }

  function llenarDatos() {
    var datos = {
      "total-ventas": String(KPIS.totalVentas),
      "total-propuestas": String(KPIS.propuestasPendientes),
      "controles-pendientes": String(KPIS.controlesPendientes),
      "dias-listos": String(KPIS.diasListos),
      "ventas-listos": String(KPIS.ventasListos),
      "total-listos": pesos(KPIS.totalListos),
      "dias-frenados": String(KPIS.diasFrenados),
      "ventas-frenados": String(KPIS.ventasFrenados),
      "total-frenados": pesos(KPIS.totalFrenados),
      "gastos-cantidad": String(KPIS.gastos),
      "otras-resumen": KPIS.gastos + " gastos · " + KPIS.movimientos + " movimiento",
      "movimientos-cantidad": String(KPIS.movimientos),
      "tips-cantidad": String(PROPINAS_MP.length),
      "tips-dias": String(PROPINAS_MP_DIAS.length),
      "tips-total": pesos(PROPINAS_MP_TOTAL),
      "tips-otras-cantidad": String(PROPINAS_OTRAS.length),
      "tips-efectivo-cantidad": String(PROPINAS_EFECTIVO.length),
      "tips-efectivo-total": pesos(PROPINAS_EFECTIVO_TOTAL),
      "dias-ocultos": String(Math.max(0, KPIS.diasListos - VISIBLES_8.length))
    };
    todos("[data-dato]").forEach(function (el) {
      var k = el.getAttribute("data-dato");
      if (Object.prototype.hasOwnProperty.call(datos, k)) el.textContent = datos[k];
    });
  }

  // ---------- Bandeja y días ----------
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
      var marcada = seleccionDias[d.dia] ? " checked" : "";
      return "<tr>" +
        '<td class="bf-col-check"><input type="checkbox" data-check-dia="' + d.dia + '"' + marcada + ' aria-label="Elegir el día ' + esc(d.etiqueta) + '"></td>' +
        '<td data-etiqueta="Día"><strong class="bf-dia-nombre">' + esc(d.etiqueta) + "</strong></td>" +
        '<td data-etiqueta="Ventas" class="num">' + d.ventas.length + "</td>" +
        '<td data-etiqueta="Total" class="num"><strong>' + pesos(d.total) + "</strong></td>" +
        '<td data-etiqueta="Por medio de pago"><div class="bf-medios-celda">' + desgloseHtml(d) + "</div></td>" +
        '<td data-etiqueta=""><button class="enlace-boton" type="button" data-dia="' + d.dia + '">Ver ventas</button></td>' +
        "</tr>";
    }).join("");
  }

  function renderBandejaSeleccion() {
    var calc = calcularTotalesSel();
    var elDias = document.getElementById("bf2-sel-dias");
    var elVentas = document.getElementById("bf2-sel-ventas");
    var elTotal = document.getElementById("bf2-sel-total");
    if (elDias) elDias.textContent = String(calc.diasCount);
    if (elVentas) elVentas.textContent = String(calc.ventas);
    if (elTotal) elTotal.textContent = pesos(calc.total);
    var btn = document.getElementById("bf2-elegir");
    if (btn) btn.disabled = calc.diasCount === 0;
    var master = document.getElementById("bf2-todos");
    if (master) {
      master.checked = calc.diasCount === LISTOS.length;
      master.indeterminate = calc.diasCount > 0 && calc.diasCount < LISTOS.length;
    }
    todos("[data-check-dia]").forEach(function (cb) {
      cb.checked = !!seleccionDias[cb.getAttribute("data-check-dia")];
    });
    var masterMovil = document.getElementById("bf10-todos");
    if (masterMovil) {
      masterMovil.checked = calc.diasCount === LISTOS.length;
      masterMovil.indeterminate = calc.diasCount > 0 && calc.diasCount < LISTOS.length;
    }
  }

  function renderDia() {
    var d = porNumero(diaAbierto);
    var titulo = document.getElementById("bf-dia-titulo");
    var resumen = document.getElementById("bf-dia-resumen");
    var total = document.getElementById("bf-dia-total");
    var medios = document.getElementById("bf-dia-medios");
    var estado = document.getElementById("bf-dia-estado");
    var acciones = document.getElementById("bf-dia-acciones");
    var desvioCont = document.getElementById("bf-dia-desvio");
    if (!titulo) return;
    var tieneDesvio = d.bloqueos.indexOf("desvio") !== -1;
    var tieneRevision = d.bloqueos.indexOf("revision") !== -1;
    titulo.textContent = d.etiquetaLarga;
    resumen.textContent = d.ventas.length + " ventas";
    total.textContent = pesos(d.total);
    if (estado) {
      if (tieneDesvio) estado.textContent = "Fuera del lote · aviso de desvío";
      else if (tieneRevision) estado.textContent = "1 venta en revisión";
      else if (d.bloqueos.length) estado.textContent = "Con algo pendiente";
      else estado.textContent = "Listo para confirmar";
    }
    medios.innerHTML = ORDEN_MEDIOS.filter(function (id) { return d.porMedio[id]; }).map(function (id) {
      return '<span class="bf-medio-total"><span class="label">' + esc(MEDIOS[id].nombre) + "</span><strong>" + pesos(d.porMedio[id]) + "</strong></span>";
    }).join("");
    if (acciones) {
      if (tieneDesvio) {
        acciones.innerHTML = "";
      } else if (tieneRevision) {
        var sanas = d.ventas.filter(function (v) { return !v.enRevision; }).length;
        acciones.innerHTML =
          '<button class="btn btn-sec btn-chico" type="button" data-en-app="se abre la venta que quedó en revisión">Revisar venta</button>' +
          '<button class="btn btn-fuego" type="button" data-en-app="se confirman las ' + sanas + ' ventas sanas del día y la venta en revisión queda aparte">Confirmar el resto (' + sanas + ' ventas)</button>';
      } else {
        acciones.innerHTML = '<button class="btn btn-fuego" type="button" data-en-app="se confirma este día entero con un solo asiento resumen">Confirmar el día</button>';
      }
    }
    if (desvioCont) {
      if (tieneDesvio) {
        desvioCont.hidden = false;
        var dif = d.cobrosMp - d.ventasMp;
        var panelId = "bf-dia-desvio-panel";
        desvioCont.innerHTML =
          '<div class="aviso aviso-fuego bf-aviso-desvio">' +
            '<svg class="ico" aria-hidden="true"><use href="#i-alerta"/></svg>' +
            '<div><strong>Desvío de Mercado Pago</strong>' +
            '<p>Es un aviso, no un error de las ventas. Se comparan solo las ventas de Fudo cobradas por Mercado Pago, sin propinas; el resto de los medios del día no entra en este control. Este día queda fuera del lote y se confirma de a un día, con un sí explícito.</p></div>' +
          '</div>' +
          '<dl class="bf-desvio-lineas">' +
            '<div><dt>Ventas de Fudo cobradas por Mercado Pago (sin propinas)</dt><dd>' + pesos(d.ventasMp) + '</dd></div>' +
            '<div><dt>Cobros de Mercado Pago</dt><dd>' + pesos(d.cobrosMp) + '</dd></div>' +
            '<div><dt>Diferencia</dt><dd><strong>' + textoDiferencia(dif) + '</strong></dd></div>' +
            '<div><dt>Otras ventas del día (no se comparan)</dt><dd>' + pesos(d.total - d.ventasMp) + '</dd></div>' +
          '</dl>' +
          '<div class="acciones bf-desvio-acciones">' +
            '<button class="btn btn-sec" type="button" data-confirmar-desvio="' + d.dia + '" data-panel="' + panelId + '">Confirmar este día igual</button>' +
            '<div class="bf-confirmar-desvio" id="' + panelId + '" hidden>' +
              '<label class="bf-check"><input type="checkbox" data-check-desvio="' + panelId + '"><span>Sí, confirmo este día igual aunque tenga un desvío de Mercado Pago.</span></label>' +
              '<button class="btn btn-fuego" type="button" data-btn-desvio="' + panelId + '" disabled data-en-app="se confirma este día igual, con un sí explícito">Confirmar este día</button>' +
            '</div>' +
          '</div>';
      } else {
        desvioCont.hidden = true;
        desvioCont.innerHTML = "";
      }
    }
    var totalPaginas = Math.max(1, Math.ceil(d.ventas.length / POR_PAGINA_DIA));
    if (diaPagina > totalPaginas) diaPagina = totalPaginas;
    if (diaPagina < 1) diaPagina = 1;
    var desde = (diaPagina - 1) * POR_PAGINA_DIA;
    var hasta = Math.min(desde + POR_PAGINA_DIA, d.ventas.length);
    var tbody = document.getElementById("bf-dia-filas");
    tbody.innerHTML = d.ventas.slice(desde, hasta).map(function (v) {
      var propinaHtml = "—";
      if (v.propina) {
        propinaHtml = "<strong>" + pesos(v.propina) + "</strong>" +
          (v.propinaTipo === "efectivo" ? '<span class="bf-propina-no-registra">no se registra</span>' : "");
      }
      var ventaHtml = "<strong>Venta " + pad2(v.numero) + "</strong>" +
        (v.enRevision ? ' <span class="etiqueta etiqueta-fuego">En revisión</span>' : "");
      return "<tr>" +
        '<td data-etiqueta="Hora" class="fecha">' + esc(v.hora) + "</td>" +
        '<td data-etiqueta="Venta">' + ventaHtml + "</td>" +
        '<td data-etiqueta="Medio">' + esc(MEDIOS[v.medioId].nombre) + "</td>" +
        '<td data-etiqueta="Propina" class="num">' + propinaHtml + "</td>" +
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

  // ---------- Lo frenado ----------
  function bloqueDesvioDia(d, prefijo) {
    var dif = d.cobrosMp - d.ventasMp;
    var panelId = "bf-desvio-panel-" + prefijo + "-" + d.dia;
    return '<div class="bf-desvio-dia">' +
      '<div class="bf-desvio-cab"><strong>' + esc(d.etiquetaLarga) + '</strong><span>' + d.ventas.length + ' ventas</span></div>' +
      '<dl class="bf-desvio-lineas">' +
        '<div><dt>Ventas de Fudo cobradas por Mercado Pago (sin propinas)</dt><dd>' + pesos(d.ventasMp) + '</dd></div>' +
        '<div><dt>Cobros de Mercado Pago</dt><dd>' + pesos(d.cobrosMp) + '</dd></div>' +
        '<div><dt>Diferencia</dt><dd><strong>' + textoDiferencia(dif) + '</strong></dd></div>' +
        '<div><dt>Otras ventas del día (no se comparan)</dt><dd>' + pesos(d.total - d.ventasMp) + '</dd></div>' +
      '</dl>' +
      '<div class="acciones bf-desvio-acciones">' +
        '<button class="enlace-boton" type="button" data-dia="' + d.dia + '">Ver ventas</button>' +
        '<button class="btn btn-sec btn-chico" type="button" data-confirmar-desvio="' + d.dia + '" data-panel="' + panelId + '">Confirmar este día igual</button>' +
      '</div>' +
      '<div class="bf-confirmar-desvio" id="' + panelId + '" hidden>' +
        '<label class="bf-check"><input type="checkbox" data-check-desvio="' + panelId + '"><span>Sí, confirmo este día igual aunque tenga un desvío de Mercado Pago.</span></label>' +
        '<button class="btn btn-fuego" type="button" data-btn-desvio="' + panelId + '" disabled data-en-app="se confirma este día igual, con un sí explícito">Confirmar este día</button>' +
      '</div>' +
    '</div>';
  }

  function renderBloqueados() {
    var cont = document.getElementById("bf-bloqueados");
    if (!cont) return;
    cont.innerHTML = ORDEN_MOTIVOS.map(function (clave) {
      var st = MOTIVOS_STATS[clave];
      var diasTexto = st.dias.length === 1 ? "1 día" : st.dias.length + " días";
      var ventasTexto = st.ventas === 1 ? "1 venta" : st.ventas + " ventas";
      var titulo, texto, botones, extra = "";
      if (clave === "medio") {
        titulo = "Medio sin asignar";
        texto = "«Efectivo mostrador» todavía no tiene destino ni canal. Las ventas de esos días no se pueden confirmar hasta asignarlo en Configuración de Fudo.";
        botones = '<button class="btn btn-ink btn-chico" type="button" data-ir="5">Ir a Configuración de Fudo</button>';
      } else if (clave === "propina") {
        titulo = "Propina sin revisar";
        texto = "Las propinas de Mercado Pago sin revisar se responden en grupo. Las de tarjeta, delivery, cuenta corriente, anulaciones o medios mezclados quedan aparte, pendientes de revisión; las de efectivo no se registran.";
        botones = '<button class="btn btn-ink btn-chico" type="button" data-ir="7">Revisar propinas</button>';
        extra = " · " + PROPINAS_MP.length + " de Mercado Pago en grupo · " + PROPINAS_OTRAS.length + " aparte · " + PROPINAS_EFECTIVO.length + " en efectivo informadas";
      } else if (clave === "cliente") {
        titulo = "Cliente sin elegir";
        texto = "Una venta es a cuenta corriente y falta elegir la cuenta del cliente.";
        botones = '<button class="btn btn-sec btn-chico" type="button" data-en-app="se elige la cuenta corriente del cliente">Elegir cliente</button>';
      } else if (clave === "revision") {
        var diaRev = st.dias[0];
        var sanas = diaRev ? diaRev.ventas.filter(function (v) { return !v.enRevision; }).length : 0;
        titulo = "Venta en revisión";
        texto = "Una venta de Fudo quedó marcada para revisar antes de confirmar el día. Las demás se pueden confirmar igual: una venta con problema no obliga a revisar de a una las demás.";
        botones = '<button class="enlace-boton" type="button" data-dia="' + (diaRev ? diaRev.dia : 28) + '">Ver ventas</button>' +
          '<button class="btn btn-sec btn-chico" type="button" data-en-app="se abre la venta que quedó en revisión">Revisar venta</button>' +
          '<button class="btn btn-ink btn-chico" type="button" data-en-app="se confirman las ' + sanas + ' ventas sanas del día y la venta en revisión queda aparte">Confirmar el resto (' + sanas + ' ventas)</button>';
      } else {
        titulo = "Desvío de Mercado Pago o posible cruce";
        texto = "Es un aviso, no un error de las ventas. Se comparan solo las ventas de Fudo cobradas por Mercado Pago, sin propinas, contra los cobros de Mercado Pago; el resto de los medios del día no entra en este control. También marca un posible cruce. Quedan fuera del lote y se confirman de a un día, con un sí explícito.";
        botones = "";
      }
      var cuerpo = '<p class="ayuda">' + esc(texto) + "</p>";
      if (clave === "desvio") {
        cuerpo += '<div class="bf-desvio-lista">' + st.dias.map(function (d) { return bloqueDesvioDia(d, "frenado"); }).join("") + "</div>";
      } else {
        cuerpo += '<p class="ayuda bf-motivo-dias">Días: ' + st.dias.map(function (d) { return pad2(d.dia) + "/11"; }).join(", ") + esc(extra) + '</p>' +
          '<div class="acciones">' + botones + '</div>';
      }
      return '<article class="tarjeta bf-motivo">' +
        '<div class="bf-motivo-cab"><div><p class="label">/ Motivo :</p><h3>' + esc(titulo) + "</h3></div>" +
        '<span class="etiqueta etiqueta-fuego">' + diasTexto + " · " + ventasTexto + "</span></div>" +
        cuerpo + "</article>";
    }).join("");
  }

  // ---------- Propinas ----------
  function renderPropinasFilas() {
    var tbody = document.getElementById("bf-propinas-filas");
    if (!tbody) return;
    tbody.innerHTML = PROPINAS_MP.map(function (p) {
      var marcada = seleccionPropinas[p.venta.numero] ? " checked" : "";
      return "<tr>" +
        '<td class="bf-col-check"><input type="checkbox" data-check-propina="' + p.venta.numero + '"' + marcada + ' aria-label="Elegir la propina de la venta ' + pad2(p.venta.numero) + '"></td>' +
        '<td data-etiqueta="Día"><strong class="bf-dia-nombre">' + esc(p.dia.etiqueta) + "</strong></td>" +
        '<td data-etiqueta="Venta"><strong>Venta ' + pad2(p.venta.numero) + "</strong></td>" +
        '<td data-etiqueta="Medio">' + esc(MEDIOS[p.venta.medioId].nombre) + "</td>" +
        '<td data-etiqueta="Propina" class="num"><strong>' + pesos(p.venta.propina) + "</strong></td>" +
        "</tr>";
    }).join("");
  }

  function renderPropinas() {
    renderPropinasFilas();
    var contAp = document.getElementById("bf-propinas-aparte");
    if (contAp) {
      contAp.innerHTML = PROPINAS_OTRAS.map(function (p) {
        return '<li><div><strong>Venta ' + pad2(p.venta.numero) + " · " + esc(p.dia.etiqueta) + "</strong>" +
          '<span>' + esc(MEDIOS[p.venta.medioId].nombre) + " · se revisa de a una</span></div>" +
          '<strong class="bf-monto">' + pesos(p.venta.propina) + "</strong></li>";
      }).join("");
    }
    var contEf = document.getElementById("bf-propinas-efectivo");
    if (contEf) {
      contEf.innerHTML = PROPINAS_EFECTIVO.map(function (p) {
        return '<li><div><strong>Venta ' + pad2(p.venta.numero) + " · " + esc(p.dia.etiqueta) + "</strong>" +
          '<span>Efectivo · solo informada · no frena la venta ni el día</span></div>' +
          '<strong class="bf-monto">' + pesos(p.venta.propina) + "</strong></li>";
      }).join("");
    }
    syncPropinasUI();
  }

  function propinasSeleccionadas() {
    return PROPINAS_MP.filter(function (p) { return !!seleccionPropinas[p.venta.numero]; });
  }

  function syncPropinasUI() {
    todos("[data-check-propina]").forEach(function (cb) {
      cb.checked = !!seleccionPropinas[cb.getAttribute("data-check-propina")];
    });
    var sel = propinasSeleccionadas();
    var total = sumarPropinas(sel);
    var master = document.getElementById("bf-propinas-todos");
    if (master) {
      master.checked = sel.length === PROPINAS_MP.length;
      master.indeterminate = sel.length > 0 && sel.length < PROPINAS_MP.length;
    }
    var cant = document.getElementById("bf-propinas-sel-cantidad");
    var info = document.getElementById("bf-propinas-sel-info");
    if (cant) cant.textContent = String(sel.length);
    if (info) info.textContent = sel.length + (sel.length === 1 ? " seleccionada" : " seleccionadas") + " · " + pesos(total);
    var guardar = document.getElementById("bf-propinas-guardar");
    if (guardar) guardar.disabled = sel.length === 0 || !respuestaPropinas;
  }

  // ---------- Configuración de Fudo ----------
  var OPCIONES_DESTINO = [
    { grupo: null, opciones: [
      { valor: "", texto: "Elegí un destino" },
      { valor: "cuenta_corriente_clientes", texto: "Cuenta corriente de clientes (subcuenta por persona)" },
      { valor: "consumo_interno", texto: "Consumo interno al costo (Publicidad / CMV)" }
    ] },
    { grupo: "Efectivo", opciones: [
      { valor: "1.1.01.01", texto: "1.1.01.01 · Efectivo en poder (caja)" }
    ] },
    { grupo: "Cuentas a acreditar", opciones: [
      { valor: "1.1.01.06.01", texto: "1.1.01.06.01 · Payway a acreditar" },
      { valor: "1.1.01.06.02", texto: "1.1.01.06.02 · Getnet a acreditar" },
      { valor: "1.1.01.06.03", texto: "1.1.01.06.03 · Nave a acreditar" },
      { valor: "1.1.01.06.04", texto: "1.1.01.06.04 · Mercado Pago Delivery a acreditar" },
      { valor: "1.1.01.06.05", texto: "1.1.01.06.05 · PedidosYa a acreditar" },
      { valor: "1.1.01.06.06", texto: "1.1.01.06.06 · Rappi a acreditar" },
      { valor: "1.1.01.06.07", texto: "1.1.01.06.07 · Uber Eats a acreditar" },
      { valor: "1.1.01.06.50", texto: "1.1.01.06.50 · Mercado Pago QR y Point a acreditar" }
    ] },
    { grupo: "Bancos", opciones: [
      { valor: "1.1.02", texto: "1.1.02 · Banco – cuenta corriente (ejemplo)" }
    ] },
    { grupo: "Cuenta disponible de Mercado Pago", opciones: [
      { valor: "1.1.01.03.50", texto: "1.1.01.03.50 · Mercado Pago disponible" }
    ] }
  ];
  function opcionesDestinoHtml(seleccionado) {
    return OPCIONES_DESTINO.map(function (g) {
      var opts = g.opciones.map(function (o) {
        return '<option value="' + esc(o.valor) + '"' + (o.valor === seleccionado ? " selected" : "") + ">" + esc(o.texto) + "</option>";
      }).join("");
      return g.grupo ? '<optgroup label="' + esc(g.grupo) + '">' + opts + "</optgroup>" : opts;
    }).join("");
  }
  function etiquetaDestino(valor) {
    for (var i = 0; i < OPCIONES_DESTINO.length; i += 1) {
      var ops = OPCIONES_DESTINO[i].opciones;
      for (var j = 0; j < ops.length; j += 1) if (ops[j].valor === valor) return ops[j].texto;
    }
    return valor;
  }
  function canalTexto(canal) {
    return canal === "delivery" ? "Delivery" : "Salón";
  }
  function mediosConfigIniciales() {
    return [
      { id: "efectivo", nombre: "Efectivo", tipo: "efectivo", sub: "Efectivo · ventas de Fudo", destino: "1.1.01.01", canal: "salon" },
      { id: "mp", nombre: "Mercado Pago QR", tipo: "billetera", sub: "Billetera · ventas de Fudo", destino: "1.1.01.06.50", canal: "salon" },
      { id: "pedidosya", nombre: "PedidosYa", tipo: "delivery", sub: "App de delivery · ventas de Fudo", destino: "1.1.01.06.05", canal: "delivery" },
      { id: "tarjeta", nombre: "Tarjeta", tipo: "tarjeta", sub: "Tarjeta · ventas de Fudo", destino: "1.1.01.06.02", canal: "salon" },
      { id: "transferencia", nombre: "Transferencia", tipo: "transferencia", sub: "Transferencia: a la cuenta donde entra", destino: "1.1.02", canal: "salon" }
    ];
  }
  var config5 = { medios: mediosConfigIniciales(), editando: null };
  var config6 = { medios: mediosConfigIniciales(), editando: "mp" };
  config6.medios.forEach(function (m) {
    if (m.id === "mp") { m.destino = "1.1.01.03.50"; m.canal = "salon"; }
  });

  function renderGuias() {
    var html = [
      '<li><strong>Efectivo</strong><span>Va a <strong>Caja · 1.1.01.01 Efectivo en poder (caja)</strong>. El canal se elige: puede ser <strong>Salón</strong> o <strong>Delivery</strong>.</span></li>',
      '<li><strong>Billetera o tarjeta</strong><span>Va a su cuenta <strong>«a acreditar»</strong>. Nunca a la cuenta <strong>«disponible»</strong> de una billetera de Mercado Pago.</span></li>',
      '<li><strong>App de delivery</strong><span>Va a su cuenta <strong>«a acreditar»</strong>, por ejemplo <strong>1.1.01.06.05 · PedidosYa a acreditar</strong>, y lleva canal <strong>Delivery</strong>.</span></li>',
      '<li><strong>Transferencia</strong><span>Va a la cuenta donde entra la plata, por ejemplo <strong>1.1.02 · Banco – cuenta corriente (ejemplo)</strong>.</span></li>',
      '<li><strong>Cuenta corriente de clientes</strong><span>Va a la subcuenta de cada cliente; se elige en la bandeja.</span></li>',
      '<li><strong>Consumo interno</strong><span>Va al costo, <strong>Publicidad / CMV</strong>.</span></li>'
    ].join("");
    ["bf-guia-5", "bf-guia-6"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.innerHTML = html;
    });
  }

  function renderConfigEstado(n) {
    var estado = n === 5 ? config5 : config6;
    var cont = document.getElementById("bf-config-" + n);
    if (!cont) return;
    cont.innerHTML = estado.medios.map(function (m) {
      if (estado.editando === m.id) {
        var avisoVisible = m.tipo === "billetera" && m.destino === "1.1.01.03.50";
        var pendientes = (VENTAS_POR_MEDIO[m.id] && VENTAS_POR_MEDIO[m.id].cantidad) || 0;
        return '<li class="bf-medio-con-aviso">' +
          '<div class="bf-medio-editando" data-config-form="' + esc(m.id) + '" data-config-tipo="' + esc(m.tipo) + '">' +
            '<div class="bf-config-cab">' +
              '<div><strong>' + esc(m.nombre) + '</strong><span>' + esc(m.sub) + '</span></div>' +
              '<span class="etiqueta">Editando</span>' +
            '</div>' +
            '<div class="bf-campos bf-campos-inline">' +
              '<div class="campo"><label for="destino-' + n + '-' + esc(m.id) + '">Destino</label>' +
                '<select id="destino-' + n + '-' + esc(m.id) + '" data-config-destino="' + esc(m.id) + '" data-config-estado="' + n + '">' +
                  opcionesDestinoHtml(m.destino) +
                '</select></div>' +
              '<div class="campo"><label for="canal-' + n + '-' + esc(m.id) + '">Canal</label>' +
                '<select id="canal-' + n + '-' + esc(m.id) + '" data-config-canal="' + esc(m.id) + '" data-config-estado="' + n + '">' +
                  '<option value="salon"' + (m.canal === "salon" ? " selected" : "") + '>Salón</option>' +
                  '<option value="delivery"' + (m.canal === "delivery" ? " selected" : "") + '>Delivery</option>' +
                '</select></div>' +
              '<button class="btn btn-ink" type="button" data-config-guardar="' + esc(m.id) + '" data-config-estado="' + n + '">Guardar</button>' +
            '</div>' +
            '<div class="aviso aviso-malo bf-aviso-disponible" data-config-aviso' + (avisoVisible ? "" : " hidden") + ' role="alert">' +
              '<strong>Vas a ver como disponible plata que todavía no se acreditó, y no se podrá controlar contra Mercado Pago.</strong>' +
              '<span>Para las ventas de Fudo elegí la cuenta «a acreditar»: 1.1.01.06.50 · Mercado Pago QR y Point a acreditar.</span>' +
            '</div>' +
            '<p class="ayuda bf-config-nota-guardar"><strong>' + pendientes + '</strong> ventas pendientes pasan a la cuenta nueva. Las ya confirmadas (0) no cambian; si estaban mal, se corrigen con un asiento manual (Debe cuenta correcta / Haber cuenta anterior).</p>' +
            '<div class="acciones bf-config-acciones">' +
              '<button class="enlace-boton" type="button" data-config-cancelar="' + esc(m.id) + '" data-config-estado="' + n + '">Cancelar</button>' +
            '</div>' +
          '</div>' +
        '</li>';
      }
      return '<li>' +
        '<div><strong>' + esc(m.nombre) + '</strong><span>' + esc(etiquetaDestino(m.destino)) + ' · ' + esc(canalTexto(m.canal)) + '</span></div>' +
        '<div class="bf-medio-derecha">' +
          '<span class="etiqueta">Asignado</span>' +
          '<button class="btn btn-sec btn-chico" type="button" data-config-cambiar="' + esc(m.id) + '" data-config-estado="' + n + '">Cambiar</button>' +
        '</div>' +
      '</li>';
    }).join("");
  }
  function renderConfig() {
    renderGuias();
    renderConfigEstado(5);
    renderConfigEstado(6);
  }

  // ---------- Elegir días y confirmar ----------
  function listaDesgloseMediosHtml(calc) {
    var ids = ORDEN_MEDIOS.filter(function (id) { return calc.porMedio[id]; });
    if (!ids.length) return '<li class="bf-desglose-vacio"><span>No hay ventas en los días elegidos.</span></li>';
    return ids.map(function (id) {
      return '<li><div><strong>' + esc(MEDIOS[id].nombre) + '</strong><span>' + esc(MEDIOS[id].cuenta) + '</span></div>' +
        '<strong class="bf-monto">' + pesos(calc.porMedio[id]) + '</strong></li>';
    }).join("");
  }
  function listaDesgloseCanalHtml(calc) {
    return ["Salón", "Delivery"].map(function (canal) {
      return '<li><div><strong>' + canal + '</strong></div><strong class="bf-monto">' + pesos(calc.porCanal[canal] || 0) + '</strong></li>';
    }).join("");
  }
  function propinasAparteHtml(calc) {
    var detalle = calc.propinasEfectivo > 0
      ? "En los días elegidos son propinas en efectivo informadas: no se registran."
      : "Las propinas en efectivo no se registran.";
    return '<p class="label">/ Propinas aparte :</p>' +
      '<p class="bf-propinas-aparte-monto"><strong class="bf-monto">' + pesos(calc.propinasEfectivo) + '</strong> <span>no entran en estos asientos</span></p>' +
      '<p class="ayuda">' + esc(detalle) + ' Las propinas de Mercado Pago tampoco entran en estos asientos: llegan como transferencia aparte en los movimientos de Mercado Pago y se registran cuando confirmás ese movimiento.</p>';
  }
  function cuentaOcultos(calc) {
    return calc.dias.filter(function (d) { return VISIBLES_8.indexOf(d) === -1; }).length;
  }

  function renderConfirmar8() {
    var calc = calcularTotalesSel();
    var ocultos = cuentaOcultos(calc);
    if (ocultos === 0) confirmoOcultos8 = false;
    var titulo = document.getElementById("bf8-titulo");
    if (titulo) titulo.textContent = calc.diasCount === 1 ? "1 día elegido" : calc.diasCount + " días elegidos";
    var el;
    el = document.getElementById("bf8-dias"); if (el) el.textContent = String(calc.diasCount);
    el = document.getElementById("bf8-ventas"); if (el) el.textContent = String(calc.ventas);
    el = document.getElementById("bf8-total"); if (el) el.textContent = pesos(calc.total);
    el = document.getElementById("bf8-asientos"); if (el) el.textContent = String(calc.asientos);
    el = document.getElementById("bf8-badge"); if (el) el.textContent = "10 días a la vista · " + calc.diasCount + " seleccionados";
    var tbody = document.getElementById("bf8-dias-filas");
    if (tbody) {
      tbody.innerHTML = VISIBLES_8.map(function (d) {
        var marcada = seleccionDias[d.dia] ? " checked" : "";
        return "<tr>" +
          '<td class="bf-col-check"><input type="checkbox" data-check-dia="' + d.dia + '"' + marcada + ' aria-label="Elegir el día ' + esc(d.etiqueta) + '"></td>' +
          '<td data-etiqueta="Día"><strong class="bf-dia-nombre">' + esc(d.etiqueta) + '</strong></td>' +
          '<td data-etiqueta="Ventas" class="num">' + d.ventas.length + '</td>' +
          '<td data-etiqueta="Total" class="num"><strong>' + pesos(d.total) + '</strong></td>' +
          '</tr>';
      }).join("");
    }
    el = document.getElementById("bf8-por-medio"); if (el) el.innerHTML = listaDesgloseMediosHtml(calc);
    el = document.getElementById("bf8-por-canal"); if (el) el.innerHTML = listaDesgloseCanalHtml(calc);
    el = document.getElementById("bf8-propinas-aparte"); if (el) el.innerHTML = propinasAparteHtml(calc);
    var ocultosCont = document.getElementById("bf8-ocultos");
    if (ocultosCont) {
      if (calc.diasCount === 0) {
        ocultosCont.innerHTML = '<p class="label">/ Elegí días :</p><h3 id="t-confirmar-visible">No hay días elegidos</h3>' +
          '<p class="ayuda">Volvé a la bandeja para elegir días listos y confirmar.</p>';
      } else if (ocultos > 0) {
        ocultosCont.innerHTML = '<p class="label">/ Días que no están a la vista :</p>' +
          '<h3 id="t-confirmar-visible">Incluye ' + ocultos + ' días que no están a la vista</h3>' +
          '<p class="ayuda">En esta lista se ven ' + VISIBLES_8.length + ' días. Además hay <strong>' + ocultos + ' días seleccionados</strong> que no están a la vista. Si confirmás, también se aprueban.</p>' +
          '<div class="aviso aviso-fuego bf-aviso-ocultos"><svg class="ico" aria-hidden="true"><use href="#i-alerta"/></svg>' +
            '<div><p>Se van a confirmar ' + ocultos + ' días que no están a la vista. Revisá los totales antes de dar el sí.</p></div></div>' +
          '<label class="bf-check"><input type="checkbox" data-check-ocultos-8' + (confirmoOcultos8 ? " checked" : "") + '>' +
            '<span>Sí, confirmo también los ' + ocultos + ' días que no están a la vista.</span></label>';
      } else {
        ocultosCont.innerHTML = '<p class="label">/ Días a la vista :</p><h3 id="t-confirmar-visible">Todos los días elegidos están a la vista</h3>' +
          '<p class="ayuda">No hace falta una confirmación extra por días fuera de la vista.</p>';
      }
    }
    var btn = document.getElementById("bf8-confirmar");
    var btnDias = document.getElementById("bf8-confirmar-dias");
    if (btnDias) btnDias.textContent = String(calc.diasCount);
    if (btn) btn.disabled = calc.diasCount === 0 || (ocultos > 0 && !confirmoOcultos8);
  }

  // ---------- Resultado ----------
  function renderResultado() {
    var confirmados = CONFIRMADOS || LISTOS;
    var diasConf = confirmados.length;
    var ventasConf = sumarVentas(confirmados);
    var totalConf = sumarTotales(confirmados);
    var sinElegir = LISTOS.filter(function (d) { return confirmados.indexOf(d) === -1; });
    var noConfDias = FRENADOS.length + sinElegir.length;
    var noConfVentas = sumarVentas(FRENADOS) + sumarVentas(sinElegir);
    var el;
    el = document.getElementById("bf9-titulo");
    if (el) el.textContent = "Se confirmaron " + diasConf + (diasConf === 1 ? " día" : " días");
    el = document.getElementById("bf9-bajada");
    if (el) el.textContent = "Se confirmaron " + diasConf + (diasConf === 1 ? " día" : " días") + ". Los días con algo pendiente siguen en la bandeja.";
    el = document.getElementById("bf9-aviso-ventas");
    if (el) el.textContent = ventasConf + (ventasConf === 1 ? " venta" : " ventas");
    el = document.getElementById("bf9-aviso-total");
    if (el) el.textContent = pesos(totalConf);
    el = document.getElementById("bf9-conf-dias");
    if (el) el.textContent = String(diasConf);
    el = document.getElementById("bf9-conf-ayuda");
    if (el) el.textContent = ventasConf + (ventasConf === 1 ? " venta confirmada en " : " ventas confirmadas en ") + diasConf +
      (diasConf === 1 ? " asiento resumen. Nada de esto se repite al reimportar." : " asientos resumen. Nada de esto se repite al reimportar.");
    el = document.getElementById("bf9-noconf-dias");
    if (el) el.textContent = String(noConfDias);
    el = document.getElementById("bf9-noconf-ayuda");
    if (el) el.textContent = noConfVentas + " ventas siguen en la bandeja. Cada motivo dice cuántos días y ventas frena.";
    var cont = document.getElementById("bf-resultado-motivos");
    if (cont) {
      var html = ORDEN_MOTIVOS.map(function (clave) {
        var st = MOTIVOS_STATS[clave];
        if (!st.dias.length) return "";
        var titulo = clave === "desvio" ? "Desvío de Mercado Pago o posible cruce" :
          clave === "medio" ? "Medio sin asignar" :
          clave === "propina" ? "Propina sin revisar" :
          clave === "cliente" ? "Cliente sin elegir" :
          clave === "revision" ? "Venta en revisión" : clave;
        return "<li><strong>" + esc(titulo) + "</strong>: " +
          (st.dias.length === 1 ? "1 día" : st.dias.length + " días") + " · " +
          (st.ventas === 1 ? "1 venta" : st.ventas + " ventas") + "</li>";
      }).join("");
      if (sinElegir.length > 0) {
        html += "<li><strong>Días listos sin elegir</strong>: " + (sinElegir.length === 1 ? "1 día" : sinElegir.length + " días") +
          " · " + sumarVentas(sinElegir) + " ventas</li>";
      }
      cont.innerHTML = html;
    }
    el = document.getElementById("bf9-otras");
    if (el) {
      el.textContent = "Además siguen en la bandeja los " + GASTOS_CANTIDAD + " gastos y el movimiento de caja, como hoy.";
    }
  }

  // ---------- Celular ----------
  function renderMobile() {
    var bandeja = document.getElementById("bf-mobile-bandeja");
    var confirmacion = document.getElementById("bf-mobile-confirmacion");
    if (!bandeja || !confirmacion) return;
    var calc = calcularTotalesSel();
    var ocultos = calc.dias.filter(function (d) { return PRIMERAS_MOVIL.indexOf(d) === -1; }).length;
    if (ocultos === 0) confirmoOcultos10 = false;
    var primeras = PRIMERAS_MOVIL;
    var todosMarcados = calc.diasCount === LISTOS.length;
    var algunoMarcado = calc.diasCount > 0 && calc.diasCount < LISTOS.length;
    bandeja.innerHTML =
      '<div class="bf-movil-cab"><p class="label">/ Bandeja · Café Ejemplo :</p><h3>Bandeja</h3>' +
      '<p class="ayuda">Ventas de Fudo de noviembre 2026.</p></div>' +
      '<div class="bf-movil-tabs"><span class="bf-movil-tab bf-movil-tab--activa">Para revisar (439)</span><span class="bf-movil-tab">Ya resueltos</span></div>' +
      '<div class="bf-movil-resumen">' +
        '<div class="tarjeta bf-movil-dato"><p class="label">/ Días listos :</p><p class="bf-cifra"><strong>' + KPIS.diasListos + "</strong><span>días</span></p><p class=\"ayuda\">" + KPIS.ventasListos + " ventas · " + pesos(KPIS.totalListos) + "</p></div>" +
        '<div class="tarjeta bf-movil-dato"><p class="label">/ Días frenados :</p><p class="bf-cifra"><strong>' + KPIS.diasFrenados + "</strong><span>días</span></p><p class=\"ayuda\">" + KPIS.ventasFrenados + " ventas · 5 motivos</p></div>" +
      "</div>" +
      '<label class="bf-movil-check-todos"><input type="checkbox" id="bf10-todos" data-check-todos-movil' + (todosMarcados ? " checked" : "") + (algunoMarcado ? ' aria-checked="mixed"' : "") + '><span>Elegir todos los días listos (' + calc.diasCount + ' de ' + LISTOS.length + ')</span></label>' +
      '<div class="bf-movil-dias">' + primeras.map(function (d) {
        var marcada = seleccionDias[d.dia] ? " checked" : "";
        return '<div class="tarjeta bf-movil-dia">' +
          '<label class="bf-movil-dia-check"><input type="checkbox" data-check-dia="' + d.dia + '"' + marcada + ' aria-label="Elegir el día ' + esc(d.etiqueta) + '">' +
          '<span class="bf-movil-dia-cab"><strong>' + esc(d.etiqueta) + '</strong><span>' + d.ventas.length + " ventas · " + pesos(d.total) + "</span></span></label>" +
          '<div class="bf-medios-celda">' + desgloseHtml(d) + "</div>" +
          '<button class="enlace-boton" type="button" data-dia="' + d.dia + '">Ver ventas</button></div>';
      }).join("") + "</div>" +
      '<p class="ayuda">Se muestran 3 de ' + KPIS.diasListos + " días listos.</p>" +
      '<button class="btn btn-fuego bf-movil-btn" type="button" data-ir="8"' + (calc.diasCount === 0 ? " disabled" : "") + '>Elegir días y confirmar</button>';

    var confirmOk = calc.diasCount > 0 && (ocultos === 0 || confirmoOcultos10);
    var ocultosHtml = "";
    if (calc.diasCount === 0) {
      ocultosHtml = '<div class="bf-movil-bloque"><p class="label">/ Días elegidos :</p><p class="ayuda">No hay días elegidos. Volvé a la bandeja para elegir días listos.</p></div>';
    } else if (ocultos > 0) {
      ocultosHtml = '<div class="bf-movil-bloque bf-movil-ocultos">' +
        '<p class="label">/ Días que no están a la vista :</p>' +
        '<p class="bf-movil-subtitulo">Incluye ' + ocultos + ' días que no están a la vista</p>' +
        '<div class="aviso aviso-fuego bf-aviso-ocultos"><svg class="ico" aria-hidden="true"><use href="#i-alerta"/></svg>' +
          '<div><p>Si confirmás, también se aprueban los ' + ocultos + ' días seleccionados que no se ven.</p></div></div>' +
        '<label class="bf-check"><input type="checkbox" data-check-ocultos-10' + (confirmoOcultos10 ? " checked" : "") + '>' +
          '<span>Sí, confirmo también los ' + ocultos + ' días que no están a la vista.</span></label>' +
      '</div>';
    }
    confirmacion.innerHTML =
      '<div class="bf-movil-cab"><p class="label">/ Bandeja · Confirmar días :</p><h3>Elegir días y confirmar</h3></div>' +
      '<p class="ayuda bf-movil-ayuda">Un día se confirma entero y genera un solo asiento resumen.</p>' +
      '<div class="tarjeta bf-movil-dato bf-movil-totales"><p class="label">/ Lo que vas a confirmar :</p>' +
        '<p class="bf-movil-titulo">' + calc.diasCount + (calc.diasCount === 1 ? " día elegido" : " días elegidos") + '</p>' +
        '<dl class="bf-resumen-lineas bf-movil-lineas">' +
          '<div><dt>Días</dt><dd>' + calc.diasCount + '</dd></div>' +
          '<div><dt>Ventas netas de anulaciones</dt><dd>' + calc.ventas + '</dd></div>' +
          '<div><dt>Total</dt><dd><strong>' + pesos(calc.total) + '</strong></dd></div>' +
          '<div><dt>Asientos</dt><dd>' + calc.asientos + ' · uno por día</dd></div>' +
        '</dl></div>' +
      '<div class="tarjeta bf-movil-dato bf-movil-bloque"><p class="label">/ Total por medio de pago :</p>' +
        '<ul class="bf-desglose-lista bf-desglose-movil">' + listaDesgloseMediosHtml(calc) + '</ul></div>' +
      '<div class="tarjeta bf-movil-dato bf-movil-bloque"><p class="label">/ Total por canal :</p>' +
        '<ul class="bf-desglose-lista bf-desglose-movil">' + listaDesgloseCanalHtml(calc) + '</ul></div>' +
      '<div class="tarjeta bf-movil-dato bf-movil-bloque bf-propinas-aparte">' + propinasAparteHtml(calc) + '</div>' +
      ocultosHtml +
      '<div class="acciones-resultado bf-movil-acciones"><button class="btn btn-sec" type="button" data-ir="2">Volver</button>' +
        '<button class="btn btn-fuego" type="button" data-confirmar-dias="mobile" data-boton-confirmar-movil' + (confirmOk ? "" : " disabled") + '>Confirmar ' + calc.diasCount + ' días</button></div>';
  }

  function actualizarSeleccion() {
    renderDiasListos();
    renderBandejaSeleccion();
    renderConfirmar8();
    renderMobile();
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
  function cerrarPanelesDesvio() {
    todos(".bf-confirmar-desvio").forEach(function (p) { p.hidden = true; });
    todos("[data-check-desvio]").forEach(function (c) { c.checked = false; });
    todos("[data-btn-desvio]").forEach(function (b) { b.disabled = true; });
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
    if (id === "8") confirmoOcultos8 = false;
    if (id === "10") confirmoOcultos10 = false;
    if (id === "3" || id === "4") cerrarPanelesDesvio();
    if (id === "8") renderConfirmar8();
    if (id === "9") renderResultado();
    if (id === "10") renderMobile();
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
    renderConfig();
    renderBandejaSeleccion();
    renderConfirmar8();
    renderResultado();
    renderMobile();

    document.addEventListener("click", function (evento) {
      var objetivo = evento.target;
      var diaBtn = objetivo.closest ? objetivo.closest("[data-dia]") : null;
      if (diaBtn) {
        evento.preventDefault();
        diaAbierto = parseInt(diaBtn.getAttribute("data-dia"), 10) || 13;
        diaPagina = 1;
        renderDia();
        mostrarEstado("3");
        return;
      }
      var paginaBtn = objetivo.closest ? objetivo.closest("[data-pagina]") : null;
      if (paginaBtn) {
        evento.preventDefault();
        diaPagina = parseInt(paginaBtn.getAttribute("data-pagina"), 10) || 1;
        renderDia();
        return;
      }
      if (objetivo && objetivo.id === "bf-dia-anterior") {
        diaPagina = Math.max(1, diaPagina - 1);
        renderDia();
        return;
      }
      if (objetivo && objetivo.id === "bf-dia-siguiente") {
        diaPagina += 1;
        renderDia();
        return;
      }
      var confirmarDesvio = objetivo.closest ? objetivo.closest("[data-confirmar-desvio]") : null;
      if (confirmarDesvio) {
        evento.preventDefault();
        var panel = document.getElementById(confirmarDesvio.getAttribute("data-panel"));
        if (panel) {
          cerrarPanelesDesvio();
          panel.hidden = false;
          var check = panel.querySelector("[data-check-desvio]");
          if (check) check.focus();
        }
        return;
      }
      var cambiarConfig = objetivo.closest ? objetivo.closest("[data-config-cambiar]") : null;
      if (cambiarConfig) {
        evento.preventDefault();
        var nCambiar = cambiarConfig.getAttribute("data-config-estado") === "6" ? 6 : 5;
        var estadoCambiar = nCambiar === 5 ? config5 : config6;
        estadoCambiar.editando = cambiarConfig.getAttribute("data-config-cambiar");
        renderConfigEstado(nCambiar);
        return;
      }
      var cancelarConfig = objetivo.closest ? objetivo.closest("[data-config-cancelar]") : null;
      if (cancelarConfig) {
        evento.preventDefault();
        var nCancelar = cancelarConfig.getAttribute("data-config-estado") === "6" ? 6 : 5;
        var estadoCancelar = nCancelar === 5 ? config5 : config6;
        estadoCancelar.editando = null;
        renderConfigEstado(nCancelar);
        return;
      }
      var guardarConfig = objetivo.closest ? objetivo.closest("[data-config-guardar]") : null;
      if (guardarConfig) {
        evento.preventDefault();
        var nGuardar = guardarConfig.getAttribute("data-config-estado") === "6" ? 6 : 5;
        var estadoGuardar = nGuardar === 5 ? config5 : config6;
        var idMedio = guardarConfig.getAttribute("data-config-guardar");
        var form = guardarConfig.closest("[data-config-form]");
        if (form) {
          var selDest = form.querySelector("[data-config-destino]");
          var selCanal = form.querySelector("[data-config-canal]");
          estadoGuardar.medios.forEach(function (m) {
            if (m.id !== idMedio) return;
            if (selDest) m.destino = selDest.value;
            if (selCanal) m.canal = selCanal.value;
            nota("En la app, se guarda el destino y el canal de " + m.nombre + ".");
          });
        }
        estadoGuardar.editando = null;
        renderConfigEstado(nGuardar);
        return;
      }
      var confirmarDias = objetivo.closest ? objetivo.closest("[data-confirmar-dias]") : null;
      if (confirmarDias) {
        evento.preventDefault();
        if (confirmarDias.disabled) return;
        var sel = diasSeleccionados();
        if (!sel.length) return;
        CONFIRMADOS = sel.slice();
        renderResultado();
        mostrarEstado("9");
        return;
      }
      var ir = objetivo.closest ? objetivo.closest("[data-ir]") : null;
      if (ir) {
        evento.preventDefault();
        if (ir.disabled) return;
        mostrarEstado(ir.getAttribute("data-ir"));
        return;
      }
      var grupo = objetivo.closest ? objetivo.closest("[data-grupo]") : null;
      if (grupo) {
        evento.preventDefault();
        var id = grupo.getAttribute("data-grupo");
        abiertos[id] = !abiertos[id];
        renderMenu();
        var deNuevo = document.querySelector('[data-grupo="' + id + '"]');
        if (deNuevo) deNuevo.focus();
        return;
      }
      var noop = objetivo.closest ? objetivo.closest("[data-en-app]") : null;
      if (noop) {
        evento.preventDefault();
        nota("En la app, " + noop.getAttribute("data-en-app") + ".");
      }
    });

    document.addEventListener("change", function (evento) {
      var objetivo = evento.target;
      if (!objetivo) return;
      if (objetivo.matches && objetivo.matches("[data-check-dia]")) {
        var diaClave = parseInt(objetivo.getAttribute("data-check-dia"), 10);
        seleccionDias[diaClave] = !!objetivo.checked;
        confirmoOcultos8 = false;
        confirmoOcultos10 = false;
        actualizarSeleccion();
        return;
      }
      if (objetivo.id === "bf2-todos" || objetivo.hasAttribute("data-check-todos-movil")) {
        var marcar = !!objetivo.checked;
        LISTOS.forEach(function (d) { seleccionDias[d.dia] = marcar; });
        confirmoOcultos8 = false;
        confirmoOcultos10 = false;
        actualizarSeleccion();
        return;
      }
      if (objetivo.id === "bf-propinas-todos") {
        var marcarP = !!objetivo.checked;
        PROPINAS_MP.forEach(function (p) { seleccionPropinas[p.venta.numero] = marcarP; });
        syncPropinasUI();
        return;
      }
      if (objetivo.matches && objetivo.matches("[data-check-propina]")) {
        seleccionPropinas[objetivo.getAttribute("data-check-propina")] = !!objetivo.checked;
        syncPropinasUI();
        return;
      }
      if (objetivo.name === "respuesta-propinas") {
        respuestaPropinas = objetivo.value;
        syncPropinasUI();
        return;
      }
      if (objetivo.matches && objetivo.matches("[data-check-ocultos-8]")) {
        confirmoOcultos8 = !!objetivo.checked;
        renderConfirmar8();
        return;
      }
      if (objetivo.matches && objetivo.matches("[data-check-ocultos-10]")) {
        confirmoOcultos10 = !!objetivo.checked;
        renderMobile();
        return;
      }
      if (objetivo.matches && objetivo.matches("[data-check-desvio]")) {
        var panelId = objetivo.getAttribute("data-check-desvio");
        var btn = document.querySelector('[data-btn-desvio="' + panelId + '"]');
        if (btn) btn.disabled = !objetivo.checked;
        return;
      }
      if (objetivo.matches && objetivo.matches("[data-config-destino]")) {
        var formCfg = objetivo.closest("[data-config-form]");
        if (!formCfg) return;
        var tipo = formCfg.getAttribute("data-config-tipo");
        var aviso = formCfg.querySelector("[data-config-aviso]");
        if (aviso) aviso.hidden = !(tipo === "billetera" && objetivo.value === "1.1.01.03.50");
        return;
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
        cerrarPanelesDesvio();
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
