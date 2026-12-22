// Maqueta · menú con módulos e Inicio con más aire · finperz (#237).
// Todo inventado y en memoria: no guarda nada ni habla con ningún servidor.
(function () {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  var raiz = document.documentElement;

  // ---------- Datos inventados (importes en centavos enteros) ----------
  var EMPRESAS = [["Café Ejemplo", "Gastronomía"], ["Panadería Ejemplo", "Gastronomía"], ["Almacén Ejemplo", "Comercio"], ["Estudio Ejemplo", "Servicios"]];
  var MESES = {
    "2026-10": {
      nombre: "octubre 2026", anterior: "septiembre 2026", ventasAnterior: 870215000, ticketAnterior: 838500, tickets: 1034,
      canal: [["Salón", 574180000], ["Mostrador", 201365000], ["Delivery", 113985000]],
      medio: [["Mercado Pago", 391240000], ["Efectivo", 258690000], ["Tarjeta de débito", 142100000], ["Tarjeta de crédito", 97500000]],
      franjas: [["Mañana", "6 a 12 h", 338056000], ["Mediodía", "12 a 15 h", 186821000], ["Tarde", "15 a 20 h", 275784000], ["Noche", "20 a 6 h", 88869000]],
      resultado: 121345000, propinas: 34210000, repartidas: 34210000, dias: 31, primerDia: 4,
      cierre: ["Cerrado", 0, 0, 0]
    },
    "2026-11": {
      nombre: "noviembre 2026", anterior: "octubre 2026", tickets: 1112,
      canal: [["Salón", 641230000], ["Mostrador", 215840000], ["Delivery", 127465000]],
      medio: [["Mercado Pago", 442185000], ["Efectivo", 271930000], ["Tarjeta de débito", 159420000], ["Tarjeta de crédito", 111000000]],
      franjas: null,
      resultado: 148792000, propinas: 38645000, repartidas: 31200000, dias: 30, primerDia: 0,
      cierre: ["Abierto", 3, 0, 2]
    },
    "2026-12": { nombre: "diciembre 2026", canal: null, cierre: ["Abierto", 0, 0, 4] }
  };
  var suma = function (lista) { return lista.reduce(function (t, x) { return t + x[1]; }, 0); };
  Object.keys(MESES).forEach(function (m) {
    var d = MESES[m];
    if (!d.canal) return;
    d.ventas = suma(d.canal);
    d.ticket = Math.round(d.ventas / d.tickets);
  });
  MESES["2026-11"].ventasAnterior = MESES["2026-10"].ventas;
  MESES["2026-11"].ticketAnterior = MESES["2026-10"].ticket;

  function pesos(c, conSigno) {
    var a = Math.abs(c), entero = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+$)/g, ".");
    return (c < 0 ? "−" : conSigno && c > 0 ? "+" : "") + "$\u00a0" + entero + "," + ("0" + (a % 100)).slice(-2);
  }
  function pct(parte, total, conSigno) {
    var d = Math.round(parte * 1000 / total), a = Math.abs(d);
    return (d < 0 ? "−" : conSigno && d > 0 ? "+" : "") + Math.floor(a / 10) + "," + (a % 10) + "\u00a0%";
  }

  // ---------- Menú ----------
  // Íconos de apps/web/app/menu-lateral.tsx; los de productos, agentes, IA y personalizar son nuevos.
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
    ajustar: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>'
  };
  // p: Próximo · fijo: no se puede ocultar · saldo/mov: aviso antes de ocultar
  var MENU = [
    { fijo: 1, items: [{ id: "inicio", n: "Inicio", i: "inicio" }, { id: "bandeja", n: "Bandeja", i: "bandeja", num: 3 }] },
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
      { id: "resultado", n: "Resultado", i: "resultado", mov: "412 movimientos en noviembre 2026" }, { id: "cierre", n: "Cierre del mes", i: "cierre", fijo: 1 }] },
    { t: "Importadores", d: "Subir un archivo a mano", items: [
      { id: "puntos-venta", n: "Puntos de venta", i: "importar", hijos: [{ id: "fudo", n: "Fudo", mov: "1.112 ventas importadas en noviembre 2026" }] },
      { id: "imp-bancos", n: "Bancos", i: "banco", p: 1 }] },
    { t: "Conectores", d: "Conexiones automáticas con clave", texto: "Todavía sin conexiones automáticas · llega en R2", items: [
      { id: "ia", n: "Inteligencia artificial", i: "ia", p: 1, abreTexto: "Todavía no hay ninguna conexión de este tipo." }] },
    { t: "Agentes", sinTitulo: 1, items: [{ id: "agentes", n: "Agentes", i: "agentes", p: 1 }] },
    { t: "Configuración", fijo: 1, items: [
      { id: "medios", n: "Medios de pago", i: "medios" }, { id: "cuenta", n: "Nueva cuenta", i: "cuenta" },
      { id: "personalizar", n: "Personalizar menú", i: "ajustar" }] }
  ];
  var estado = { vista: "inicio", mes: "2026-11", ocultos: {}, abiertos: {}, mensaje: "", largo: false };

  var svg = function (i) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICO[i] + "</svg>"; };
  var FLECHA = '<svg class="flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>';
  var MARCA = '<span class="solo-lectura">, no disponible todavía</span><span class="menu-marca" aria-hidden="true">Próximo</span>';
  var visible = function (x) { return x.hijos ? x.hijos.some(visible) : !estado.ocultos[x.id]; };

  function itemHtml(x, sub) {
    var clase = sub ? "menu-subitem" : "menu-item", ico = x.i ? svg(x.i) : "", nombre = "<span>" + x.n + "</span>";
    if (x.hijos || x.abreTexto) {
      var abierto = !!estado.abiertos[x.id];
      var dentro = x.hijos
        ? x.hijos.filter(visible).map(function (h) { return "<li>" + itemHtml(h, true) + "</li>"; }).join("")
        : '<li class="menu-texto">' + x.abreTexto + "</li>";
      return '<button type="button" class="' + clase + (x.p ? " menu-proximo" : "") + '" data-grupo="' + x.id + '" aria-expanded="' + abierto + '" aria-controls="sub-' + x.id + '">' + ico + nombre + (x.p ? MARCA : "") + FLECHA + "</button>" +
        '<ul class="menu-subnivel" id="sub-' + x.id + '"' + (abierto ? "" : " hidden") + ">" + dentro + "</ul>";
    }
    if (x.p) return '<span class="' + clase + ' menu-proximo">' + ico + nombre + MARCA + "</span>";
    var propio = x.id === "inicio" || x.id === "personalizar";
    var n = Object.keys(estado.ocultos).length;
    var cola = x.num ? '<span class="menu-num" aria-hidden="true">' + x.num + '</span><span class="solo-lectura">, ' + x.num + " pendientes</span>"
      : x.id === "personalizar" && n ? '<span class="menu-num">' + n + (n === 1 ? " oculto" : " ocultos") + "</span>" : "";
    return '<a class="' + clase + '" href="#' + (propio ? x.id : "") + '"' + (propio ? "" : ' data-en-app="' + x.n + ' se abre igual que hoy."') +
      (estado.vista === x.id ? ' aria-current="page"' : "") + ">" + ico + nombre + cola + "</a>";
  }
  function pintarMenu() {
    $("#menu-negocio").innerHTML = MENU.map(function (s) {
      var items = s.items.filter(visible);
      if (!items.length) return "";
      return '<section class="menu-seccion">' +
        (s.t && !s.sinTitulo ? '<div class="menu-cab"><h2>' + s.t + "</h2>" + (s.d ? "<p>" + s.d + "</p>" : "") + "</div>" : "") +
        (s.texto ? '<p class="menu-texto">' + s.texto + "</p>" : "") +
        "<ul>" + items.map(function (x) { return "<li>" + itemHtml(x) + "</li>"; }).join("") + "</ul></section>";
    }).join("");
  }

  // ---------- Inicio ----------
  function kpi(etiqueta, importe, detalle, clase, chico) {
    return '<section class="tarjeta tarjeta--kpi ' + (clase || "") + '"><p class="etiqueta">/ ' + etiqueta + ' :</p><p class="kpi' + (chico ? " kpi--chico" : "") + '">' + importe + '</p><p class="compara">' + detalle + "</p></section>";
  }
  function contra(ahora, antes, mes) { return "<span>Contra " + mes + " <strong>" + pct(ahora - antes, antes, true) + "</strong></span>"; }
  function cab(titulo, derecha) { return '<div class="tarjeta-cab"><h2>' + titulo + '</h2><p class="etiqueta">/ ' + derecha + " :</p></div>"; }
  function reparto(titulo, lista, d) {
    var total = suma(lista);
    return '<section class="tarjeta">' + cab(titulo, d.nombre) +
      '<div class="reparto" aria-hidden="true">' + lista.map(function (x, i) { return '<span class="tono-' + (i + 1) + '" style="flex-grow:' + Math.round(x[1] * 1000 / total) + '"></span>'; }).join("") + "</div>" +
      '<ul class="filas">' + lista.map(function (x, i) {
        return '<li class="con-tono"><span class="nombre"><i class="tono-' + (i + 1) + '" aria-hidden="true"></i>' + x[0] + '</span><span class="pct monto">' + pct(x[1], total) + '</span><span class="importe monto">' + pesos(x[1]) + "</span></li>";
      }).join("") + "</ul></section>";
  }
  function ventasPorDia(d) {
    // Reparte el total del mes con pesos inventados por día de semana (domingo = 0); el último día ajusta el resto.
    var peso = [132, 0, 84, 90, 97, 124, 141], onda = [6, -4, 2, -7, 5, 0, 8, -3], pesosDia = [], i;
    for (i = 0; i < d.dias; i++) { var p = peso[(d.primerDia + i) % 7]; pesosDia.push(p ? p + onda[i % 8] : 0); }
    var totalPeso = pesosDia.reduce(function (a, b) { return a + b; }, 0);
    var v = pesosDia.map(function (p) { return Math.floor(d.ventas * p / totalPeso); });
    var ultimo = d.dias - 1; while (!v[ultimo]) ultimo--;
    v[ultimo] += d.ventas - v.reduce(function (a, b) { return a + b; }, 0);
    var max = Math.max.apply(null, v), mejor = v.indexOf(max), prom = Math.round(d.ventas / v.filter(Boolean).length);
    var eje = [1, 5, 10, 15, 20, 25, d.dias];
    return '<section class="tarjeta tarjeta--entera">' + cab("Ventas por día", d.nombre) +
      '<div class="dias" role="img" aria-label="Ventas por día de ' + d.nombre + ". Promedio por día con ventas " + pesos(prom) + ". Mejor día: " + (mejor + 1) + ", con " + pesos(max) + '.">' +
      v.map(function (x, n) { return '<span' + (n === mejor ? ' class="mejor"' : "") + ' style="block-size:' + (x * 94 / max).toFixed(1) + '%" title="Día ' + (n + 1) + ": " + pesos(x) + '"></span>'; }).join("") +
      '<i style="inset-block-end:' + (prom * 94 / max).toFixed(1) + '%"></i></div>' +
      '<div class="dias-eje" aria-hidden="true">' + eje.map(function (n) { return '<span style="left:' + ((n - .5) * 100 / d.dias).toFixed(2) + '%">' + n + "</span>"; }).join("") + "</div>" +
      '<p class="ayuda">Mejor día: ' + (mejor + 1) + " de " + d.nombre + ', con <span class="monto">' + pesos(max) + '</span>. Promedio por día con ventas: <span class="monto">' + pesos(prom) + "</span> (línea punteada).</p></section>";
  }
  function franjas(d) {
    var total = d.franjas.reduce(function (t, x) { return t + x[2]; }, 0), max = Math.max.apply(null, d.franjas.map(function (x) { return x[2]; }));
    return '<section class="tarjeta tarjeta--entera">' + cab("Ventas por franja horaria", d.nombre) + '<ul class="filas">' + d.franjas.map(function (x) {
      return '<li><span>' + x[0] + ' <span class="pct">· ' + x[1] + '</span></span><span class="pct monto">' + pct(x[2], total) + '</span><span class="importe monto">' + pesos(x[2]) + '</span><span class="barra' + (x[2] === max ? " mejor" : "") + '" style="inline-size:' + (x[2] * 100 / max).toFixed(1) + '%"></span></li>';
    }).join("") + "</ul></section>";
  }
  function cierre(d) {
    var c = d.cierre, b = function (t) { return '<button type="button" class="boton boton--secundario boton--chico" data-en-app="«' + t + '» abre la misma pantalla que hoy.">' + t + "</button>"; };
    return '<section class="tarjeta tarjeta--entera">' + cab("Cierre de " + d.nombre, c[0]) +
      '<ul class="cierre"><li><strong>' + c[1] + "</strong><span>Propuestas pendientes</span></li><li><strong>" + c[2] + "</strong><span>Medios de pago sin asignar</span></li><li><strong>" + c[3] + "</strong><span>Controles pendientes</span></li></ul>" +
      '<div class="acciones">' + b("Ir a la bandeja") + b("Ver resultado") + b("Ver cierre") + "</div></section>";
  }
  function pintarInicio() {
    var d = MESES[estado.mes], cuerpo;
    if (!d.canal) {
      cuerpo = '<section class="tarjeta tarjeta--entera tarjeta--vacia"><h2>Todavía no hay ventas de Fudo cargadas para ' + d.nombre + '.</h2><p class="ayuda">Cuando las importes, acá aparecen las ventas, el resultado, las propinas, el ticket promedio y los repartos del mes.</p><div class="acciones"><button type="button" class="boton boton--tinta" data-en-app="«Importar ventas de Fudo» abre el importador que ya existe.">Importar ventas de Fudo</button></div></section>' + cierre(d);
    } else {
      // «largo» prueba que un importe de nueve cifras no se corte.
      var v = estado.largo ? 98453500000 : d.ventas, r = estado.largo ? -14879200000 : d.resultado;
      cuerpo = kpi("Ventas de " + d.nombre, pesos(v), contra(d.ventas, d.ventasAnterior, d.anterior) + "<span>Sin propinas</span>", "tarjeta--tinta") +
        kpi("Resultado del mes", '<span' + (r < 0 ? ' class="negativo"' : "") + ">" + pesos(r, true) + "</span>", "<span>Margen <strong>" + pct(r, v) + "</strong></span>" + (d.cierre[1] ? "<span>Provisorio (" + d.cierre[1] + " pendientes)</span>" : "")) +
        kpi("Ticket promedio", pesos(d.ticket), "<span>" + String(d.tickets).replace(/\B(?=(\d{3})+$)/g, ".") + " tickets</span>" + contra(d.ticket, d.ticketAnterior, d.anterior), "", true) +
        kpi("Propinas del mes", pesos(d.propinas), "<span>Repartidas <strong>" + pesos(d.repartidas) + "</strong></span><span>No suman a ventas</span>", "", true) +
        ventasPorDia(d) + reparto("Ventas por canal", d.canal, d) + reparto("Ventas por medio de pago", d.medio, d) +
        (d.franjas ? franjas(d) : "") + cierre(d);
    }
    $("#contenido").innerHTML = '<div class="pagina"><header class="encabezado"><div><p class="etiqueta">/ Inicio · Café Ejemplo :</p><h1 class="titulo">Cómo viene ' + d.nombre + '</h1></div><div class="controles"><form class="mes-form"><label for="mes">Mes</label><select id="mes">' +
      Object.keys(MESES).map(function (m) { return '<option value="' + m + '"' + (m === estado.mes ? " selected" : "") + ">" + MESES[m].nombre + "</option>"; }).join("") +
      '</select><button type="submit" class="boton boton--secundario boton--chico">Ver</button></form><button type="button" class="boton boton--secundario boton--chico" data-en-app="«Personalizar inicio» sigue igual que hoy.">Personalizar inicio</button></div></header><div class="grilla">' + cuerpo + "</div>" +
      (d.canal && !d.franjas ? '<section class="sin-datos"><h2>Todavía sin datos</h2><p class="ayuda">Ventas por franja horaria: las ventas de ' + d.nombre + " no traen la hora. Aparece sola cuando importes la columna «Creación» con hora.</p></section>" : "") + "</div>";
  }

  // ---------- Personalizar menú ----------
  function hojas(s) { var r = []; s.items.forEach(function (x) { x.hijos ? x.hijos.forEach(function (h) { r.push([h, x.n]); }) : r.push([x, ""]); }); return r; }
  function buscar(id) { var r; MENU.forEach(function (s) { hojas(s).forEach(function (h) { if (h[0].id === id) r = h[0]; }); }); return r; }
  function pintarPersonalizar() {
    var hay = Object.keys(estado.ocultos).length;
    $("#contenido").innerHTML = '<div class="pagina"><header class="encabezado"><div><p class="etiqueta">/ Configuración · Café Ejemplo :</p><h1 class="titulo">Personalizar menú</h1></div></header>' +
      '<p class="bajada">Ocultá lo que Café Ejemplo no usa. Ocultar no borra datos: solo deja de verse en el menú, y lo volvés a mostrar desde acá. Inicio, Bandeja, Cierre del mes y Configuración quedan siempre a la vista.</p>' +
      '<div class="tarjeta-cab"><p class="resultado" role="status">' + estado.mensaje + "</p>" + (hay ? '<button type="button" class="boton boton--secundario boton--chico" id="mostrar-todo">Mostrar todo</button>' : "") + "</div>" +
      MENU.filter(function (s) { return !s.fijo; }).map(function (s) {
        return '<section class="tarjeta"><h2>' + s.t + '</h2><ul class="lista-menu">' + hojas(s).filter(function (h) { return !h[0].fijo; }).map(function (h) {
          var x = h[0], oculto = !!estado.ocultos[x.id];
          var datos = [h[1], x.saldo ? "Tiene saldo" : x.mov ? "Tiene movimientos" : "", x.p ? "Próximo" : ""].filter(Boolean).join(" · ");
          return '<li data-oculto="' + (oculto ? "si" : "no") + '"><span class="que"><span>' + x.n + "</span>" + (datos || oculto ? "<small>" + (oculto ? "Oculto" + (datos ? " · " : "") : "") + datos + "</small>" : "") + '</span><button type="button" class="boton boton--chico ' + (oculto ? "boton--tinta" : "boton--secundario") + '" data-item="' + x.id + '" aria-label="' + (oculto ? "Mostrar " : "Ocultar ") + x.n + '">' + (oculto ? "Mostrar" : "Ocultar") + "</button></li>";
        }).join("") + "</ul></section>";
      }).join("") + "</div>";
  }
  function pintar() { pintarMenu(); estado.vista === "inicio" ? pintarInicio() : pintarPersonalizar(); }

  function poner(id, oculto) {
    if (oculto) estado.ocultos[id] = 1; else delete estado.ocultos[id];
    estado.mensaje = oculto ? buscar(id).n + ": oculto en el menú. No se borró nada." : buscar(id).n + ": de vuelta en el menú.";
    pintar();
    var b = $('[data-item="' + id + '"]');
    if (b) b.focus({ preventScroll: true });
  }
  var pendiente = null, dialogo = $(".aviso-saldo");
  function pedirOcultar(id) {
    var x = buscar(id);
    if (!x.saldo && !x.mov) return poner(id, true);
    pendiente = id;
    $("#aviso-etiqueta").textContent = "/ Antes de ocultar :";
    $("#aviso-titulo").textContent = x.n + (x.saldo ? " tiene saldo" : " tiene movimientos");
    $("#aviso-dato").innerHTML = (x.saldo ? '<p class="dato">' + pesos(x.saldo) + '</p><p class="ayuda">Saldo al 30/11/2026 · ' + x.mov + "</p>" : '<p class="ayuda">' + x.mov + "</p>");
    dialogo.showModal();
    $("#aviso-dejar").focus();
  }
  $("#aviso-dejar").addEventListener("click", function () { dialogo.close(); });
  $("#aviso-ocultar").addEventListener("click", function () { var id = pendiente; dialogo.close(); poner(id, true); });
  dialogo.addEventListener("close", function () { var b = $('[data-item="' + pendiente + '"]'); if (b) b.focus({ preventScroll: true }); });

  // ---------- Selector, menú del teléfono y tema ----------
  var tonoDe = function (n) { var s = 0; Array.from(n).forEach(function (c) { s = (s * 31 + c.codePointAt(0)) % 5; }); return s; };
  var iniciales = function (n) { return n.split(" ").map(function (p) { return p[0]; }).join("").toUpperCase(); };
  $("#lista-empresas").innerHTML = '<p class="etiqueta">Tus empresas</p><ul>' + EMPRESAS.map(function (e, i) {
    return '<li><button type="button" class="selector-opcion"' + (i ? "" : ' aria-current="true"') + ' data-empresa="' + e[0] + '"><span class="empresa-distintivo distintivo-tono-' + tonoDe(e[0]) + '" aria-hidden="true">' + iniciales(e[0]) + '</span><span class="selector-texto"><strong>' + e[0] + "</strong><small>" + e[1] + "</small></span>" + (i ? "" : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8"/></svg>') + "</button></li>";
  }).join("") + "</ul>";
  function abrirSelector(si) { $("#lista-empresas").hidden = !si; $(".selector-actual").setAttribute("aria-expanded", si); if (si) abrirMenu(false); }
  function abrirMenu(si) { $("#menu-negocio").dataset.abierto = si; $(".menu-boton").setAttribute("aria-expanded", si); if (si) abrirSelector(false); }
  $(".selector-actual").addEventListener("click", function () { abrirSelector(this.getAttribute("aria-expanded") !== "true"); });
  $(".menu-boton").addEventListener("click", function () { abrirMenu(this.getAttribute("aria-expanded") !== "true"); });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || dialogo.open) return;
    if (!$("#lista-empresas").hidden) { abrirSelector(false); $(".selector-actual").focus(); }
    else if ($("#menu-negocio").dataset.abierto === "true") { abrirMenu(false); $(".menu-boton").focus(); }
  });

  var SOL = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  function tema(t) {
    raiz.dataset.theme = t;
    $(".selector-de-tema").innerHTML = t === "dark" ? SOL : LUNA;
    $(".selector-de-tema").setAttribute("aria-label", t === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
  }
  $(".selector-de-tema").addEventListener("click", function () { tema(raiz.dataset.theme === "dark" ? "light" : "dark"); });

  // ---------- Clics ----------
  var reloj;
  function nota(t) { $(".nota-app").textContent = t; clearTimeout(reloj); if (t) reloj = setTimeout(function () { nota(""); }, 5000); }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-en-app],[data-grupo],[data-item],[data-empresa],#mostrar-todo,a[href]");
    if (!b) { if (!e.target.closest(".selector-empresa")) abrirSelector(false); return; }
    var d = b.dataset;
    if (d.enApp) { e.preventDefault(); nota(d.enApp + " No forma parte de esta maqueta."); }
    else if (d.grupo) { estado.abiertos[d.grupo] = !estado.abiertos[d.grupo]; pintarMenu(); $('[data-grupo="' + d.grupo + '"]').focus({ preventScroll: true }); }
    else if (d.item) { estado.ocultos[d.item] ? poner(d.item, false) : pedirOcultar(d.item); }
    else if (d.empresa) { abrirSelector(false); $(".selector-actual").focus(); if (d.empresa !== "Café Ejemplo") nota("En la app abre el Inicio de " + d.empresa + ". Esta maqueta solo tiene datos de Café Ejemplo."); }
    else if (b.id === "mostrar-todo") { estado.ocultos = {}; estado.mensaje = "Todo el menú está a la vista."; pintar(); $("#contenido").focus({ preventScroll: true }); }
    else if (b.getAttribute("href") === location.hash) { e.preventDefault(); irA(location.hash); }
  });
  document.addEventListener("submit", function (e) { e.preventDefault(); estado.mes = $("#mes").value; pintar(); $("#mes").focus(); });

  // ---------- Estados por enlace directo ----------
  function irA(hash) {
    var h = hash.slice(1) || "inicio", estaba = estado.vista;
    if (dialogo.open) dialogo.close();
    abrirMenu(false); abrirSelector(false); nota("");
    estado.vista = h.indexOf("personalizar") === 0 ? "personalizar" : "inicio";
    estado.mensaje = "";
    estado.largo = h === "inicio-importes-largos";
    if (h === "inicio-octubre") estado.mes = "2026-10";
    else if (h === "inicio-sin-ventas") estado.mes = "2026-12";
    else if (h !== "inicio" || estaba === "inicio") estado.mes = "2026-11";
    if (h === "menu-desplegado") { estado.abiertos = { "productos": 1, "puntos-venta": 1, ia: 1 }; }
    if (h === "personalizar-oculto") { estado.abiertos.tenencias = 1; estado.ocultos = {}; poner("cheques-terceros", true); }
    else pintar();
    if (h === "menu-desplegado") abrirMenu(true);
    if (h === "empresas") abrirSelector(true);
    if (h === "personalizar-aviso") pedirOcultar("cobro");
    else if (h === "personalizar-movimientos") pedirOcultar("arqueo");
    else window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", function () { irA(location.hash); if (!dialogo.open) $("#contenido").focus({ preventScroll: true }); });
  tema(/[?&]tema=oscuro/.test(location.search) ? "dark" : "light");
  irA(location.hash);
})();
