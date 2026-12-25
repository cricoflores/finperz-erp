// Maqueta · fichas #386 y #387 (madre #377): propinas por empresa,
// grupo de Mercado Pago y corrección de una sola propina.
// Estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  // Menú real de apps/web/app/menu-catalogo.ts, con «Configuración de Fudo»
  // como en las maquetas aprobadas y el ítem nuevo «Propinas» de #386.
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { tipo: "item", clave: "inicio", etiqueta: "Inicio", icono: "inicio", vista: "inicio" },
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
      { tipo: "grupo", id: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", hijos: [
        { tipo: "item", etiqueta: "Fudo", nota: "Importar Fudo" }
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
      { tipo: "item", etiqueta: "Configuración de Fudo", icono: "medios", nota: "Configuración de Fudo" },
      { tipo: "item", clave: "propinas", etiqueta: "Propinas", icono: "propinas", vista: "propinas" },
      { tipo: "item", etiqueta: "Plan de cuentas", icono: "cuentas", nota: "Plan de cuentas" },
      { tipo: "item", etiqueta: "Sucursales y turnos", icono: "sucursales", nota: "Sucursales y turnos" },
      { tipo: "item", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú" }
    ] }
  ];

  var EMPRESAS = {
    cafe: { nombre: "Café Ejemplo", sub: "Empresa activa", logo: "#logo-cafe", clase: "logo-cafe" },
    almacen: { nombre: "Almacén Ejemplo", sub: "Empresa activa", logo: "#logo-almacen", clase: "logo-almacen" },
    nueva: { nombre: "Nueva empresa", sub: "Alta de empresa", logo: "#logo-pan", clase: "logo-pan" }
  };

  var ESTADOS = {
    "1": { empresa: "cafe", menu: "inicio", nota: "Inicio de Café Ejemplo con propinas activas. El menú real lleva a Bandeja y a Configuración › Propinas; «Propinas» es el ítem nuevo de #386. Desde el selector de empresa se entra a la pregunta única de Almacén Ejemplo y al alta de una empresa nueva." },
    "2": { empresa: "nueva", menu: null, nota: "Alta de empresa nueva: la pregunta se hace antes de crear el libro, sin nada premarcado y sin dejar seguir si no se responde. Se llega desde «Crear una empresa nueva» en el selector de empresa." },
    "3": { empresa: "nueva", menu: null, nota: "La misma alta después de intentar seguir sin responder: aparece el error y no avanza. Al elegir una opción se habilita el paso siguiente." },
    "4": { empresa: "almacen", menu: "inicio", nota: "D3: empresa existente sin rastro de propinas. La pregunta única aparece en su Inicio, solo la ve la persona dueña y no vuelve a mostrarse después de responder. Hasta que responda, todo sigue como hoy." },
    "5": { empresa: "cafe", menu: "propinas", nota: "Configuración › Propinas con la opción encendida. Solo la persona dueña puede cambiarla. El menú lateral conserva el menú real y suma Propinas en Configuración." },
    "6": { empresa: "cafe", menu: "propinas", nota: "Configuración › Propinas con la opción apagada. La cuenta Propinas a distribuir no se borra: se oculta de los selectores y sigue en reportes de meses con movimientos. Desde acá se abre el detalle de un día con propina de Fudo (estado 13)." },
    "7": { empresa: "cafe", menu: "propinas", nota: "Empresa existente que ya tenía rastro de propinas: queda activada con origen «detectada» y muestra «Ya usás propinas». No se preguntó nada." },
    "8": { empresa: "cafe", menu: "propinas", nota: "Confirmación al encender: explica qué cambia y pide el sí de la persona dueña. Queda registrado quién y cuándo; no crea ni borra asientos." },
    "9": { empresa: "cafe", menu: "propinas", nota: "Confirmación al apagar: explica qué cambia, incluida la línea única en el detalle del día de Fudo (D1). Al confirmar se vuelve a controlar que no haya saldo ni propuestas pendientes." },
    "10": { empresa: "cafe", menu: "propinas", nota: "Apagado impedido por saldo: Propinas a distribuir (2.1.06.01) tiene $ 1.200,00 a favor. La app dice cuánto y dónde, y ofrece un enlace para corregir una propina o registrar la entrega. No manda el saldo sola a ingreso ni a gasto." },
    "11": { empresa: "cafe", menu: "propinas", nota: "Apagado impedido por propuestas pendientes: una entrada de Mercado Pago y una salida de caja. Cada una tiene su enlace para resolverla. Las respuestas pendientes de Fudo no mueven plata y no impiden desactivar." },
    "12": { empresa: "cafe", menu: "propinas", nota: "Vista de una persona que no es dueña (contadora vinculada): puede consultar el estado, pero los controles para activar o desactivar están deshabilitados. Solo la persona dueña cambia la opción." },
    "13": { empresa: "cafe", menu: "bandeja", nota: "D1: con propinas apagadas, Fudo informa $ 1.200,00 de propina en una venta de $ 12.000,00. Va una sola línea en el detalle de ese día; no frena, no pregunta y no se asienta. El día queda listo para confirmar." },
    "14": { empresa: "cafe", menu: "bandeja", nota: "Bandeja sin propinas de Mercado Pago: no hay grupo ni casillas de propinas. El resto de las propuestas sigue como siempre." },
    "15": { empresa: "cafe", menu: "bandeja", nota: "Grupo de Mercado Pago: 5 propinas listas de $ 1.200,00, cada una de una venta de $ 12.000,00. Nada viene premarcado y el botón «Seleccionar todas» arranca destildado. Cada propina tiene su desplegable de asiento." },
    "16": { empresa: "cafe", menu: "bandeja", nota: "Grupo con algunas elegidas: 3 de 5, total $ 3.600,00. La etiqueta y el botón se recalculan con la selección. «Seleccionar todas» sigue disponible y sin tildar." },
    "17": { empresa: "cafe", menu: "bandeja", nota: "Grupo con las 5 elegidas: total $ 6.000,00. «Seleccionar todas» queda tildado. Al confirmar se crean cinco asientos, uno por cada propina, nunca uno por la suma." },
    "18": { empresa: "cafe", menu: "bandeja", nota: "Quedan de a una las propinas con señal faltante, cobro sin acreditar, más de un cobro posible, posible duplicado, anulación, medios mezclados o cuenta corriente. Acá se ven tres ejemplos con su motivo y el enlace a «No es propina»." },
    "19": { empresa: "cafe", menu: "bandeja", nota: "Confirmación antes del sí: muestra cantidad, total y un asiento por propina. La lista se arma con lo elegido en el grupo; si se entra directo desde el recorrido, usa 3 propinas por $ 3.600,00." },
    "20": { empresa: "cafe", menu: "bandeja", nota: "Guardando: las propinas se registran una por una. Reintentar con la misma clave no duplica nada." },
    "21": { empresa: "cafe", menu: "bandeja", nota: "Confirmado: cada propina tiene su asiento con su número de operación y su desplegable. Las no elegidas siguen en la bandeja. Reimportar el archivo no crea nada." },
    "22": { empresa: "cafe", menu: "bandeja", nota: "«Cambió algo, mirá de nuevo»: si una propina deja de estar disponible entre la vista previa y la confirmación, no se registra ninguna y se pide actualizar la lista." },
    "23": { empresa: "cafe", menu: "bandeja", nota: "«No es propina» con sus tres respuestas. Ninguna viene premarcada. Las tres guardan quién y cuándo, y evitan que la reevaluación vuelva a proponerla. «No sé» devuelve el movimiento a Revisar." },
    "24": { empresa: "cafe", menu: "bandeja", nota: "Formulario para corregir una sola propina. No hay opción premarcada y el motivo es obligatorio. El botón de vista previa se habilita recién con la respuesta y el motivo completos." },
    "25": { empresa: "cafe", menu: "bandeja", nota: "Vista previa en mes abierto: reversa con la fecha original y asiento nuevo con esa misma fecha. Los asientos se muestran solo dentro del desplegable, cerrado por defecto." },
    "26": { empresa: "cafe", menu: "bandeja", nota: "Vista previa con cierre preparado: se rechaza sin cambios y se indica descartar el cierre, corregir y volver a prepararlo." },
    "27": { empresa: "cafe", menu: "bandeja", nota: "Vista previa en mes cerrado: noviembre no se reescribe. Se registra un solo asiento el 01/12/2026, primer día abierto, que cita el original #481. Si toca Ventas, el efecto impositivo queda a validar." },
    "28": { empresa: "cafe", menu: "bandeja", nota: "Mes cerrado con «No sé» no disponible: sacar la plata de la billetera sin saber a dónde va dejaría mal su saldo. La opción aparece deshabilitada con su explicación." },
    "29": { empresa: "cafe", menu: "bandeja", nota: "D2: corregir una propina ya entregada se permite, se avisa y deja Propinas a distribuir con $ 1.200,00 deudores. Se compensa solo con las próximas propinas confirmadas, sin otro asiento." },
    "30": { empresa: "cafe", menu: "bandeja", nota: "Si la propina de Mercado Pago también está marcada como consumo con propina en Fudo, la vista previa avisa que falta la otra corrección. No la hace sola." },
    "31": { empresa: "cafe", menu: "bandeja", nota: "Historia de una corrección en mes abierto: original, reversa y asiento nuevo. Cada asiento está dentro de un desplegable. El asiento original no se editó ni se borró." },
    "32": { empresa: "cafe", menu: "bandeja", nota: "Historia de una corrección en mes cerrado: el original queda en noviembre y el asiento #530 se registra el 01/12/2026 citando el original. No hay reversa en el mes cerrado." },
    "33": { empresa: "cafe", menu: "bandeja", nota: "Sin permiso para corregir: un usuario de solo lectura ve el detalle, pero no puede abrir el formulario ni confirmar. Hace falta permiso para confirmar propuestas; la IA tampoco puede." }
  };

  var TIPS = [
    { id: "884102", fecha: "25/11/2026 · 12:40", dia: "25/11/2026", venta: "1042", monto: 120000, billetera: "Billetera Sur A", asiento: "#481" },
    { id: "884117", fecha: "25/11/2026 · 13:15", dia: "25/11/2026", venta: "1047", monto: 120000, billetera: "Billetera Sur A", asiento: "#482" },
    { id: "884230", fecha: "26/11/2026 · 12:42", dia: "26/11/2026", venta: "1051", monto: 120000, billetera: "Billetera Sur B", asiento: "#483" },
    { id: "884301", fecha: "26/11/2026 · 20:05", dia: "26/11/2026", venta: "1060", monto: 120000, billetera: "Billetera Sur A", asiento: "#484" },
    { id: "884355", fecha: "27/11/2026 · 11:18", dia: "27/11/2026", venta: "1064", monto: 120000, billetera: "Billetera Sur B", asiento: "#485" }
  ];
  var LOTE_DEFAULT = ["884102", "884117", "884230"];
  var TODOS_IDS = TIPS.map(function (t) { return t.id; });

  var abiertos = {};
  var vistaActual = "1";
  var seleccionGrupo = { "15": [], "16": LOTE_DEFAULT.slice(), "17": TODOS_IDS.slice() };
  var loteConfirmacion = LOTE_DEFAULT.slice();
  var relojNota = null;

  function todos(selector) {
    return Array.prototype.slice.call(document.querySelectorAll(selector));
  }
  function esc(texto) {
    return String(texto == null ? "" : texto).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function icono(nombre) {
    if (!nombre) return "";
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + esc(nombre) + '"/></svg>';
  }
  function nota(texto) {
    var n = document.getElementById("nota-maqueta");
    if (!n) return;
    n.textContent = texto || "";
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 6000);
  }

  var fmtPesos = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function pesos(centavos) {
    return "$ " + fmtPesos.format(centavos / 100);
  }
  function tipPorId(id) {
    for (var i = 0; i < TIPS.length; i += 1) if (TIPS[i].id === id) return TIPS[i];
    return TIPS[0];
  }
  function totalDe(ids) {
    return ids.reduce(function (acc, id) { return acc + tipPorId(id).monto; }, 0);
  }

  // ---------- Tema ----------
  function temaActual() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t === "light" || t === "dark") return t;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function pintarTema(boton) {
    if (!boton) return;
    var oscuro = temaActual() === "dark";
    boton.innerHTML = oscuro ? SOL : LUNA;
    boton.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    boton.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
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
  function alternarTema() {
    var nuevo = temaActual() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nuevo);
    try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
    pintarTema(document.querySelector(".tema"));
  }

  // ---------- Menú ----------
  function itemHtml(nodo, sub) {
    var claseBase = sub ? "menu-subitem" : "menu-item";
    var marcaProximo = nodo.proximo ? ' <span class="menu-proximo-marca" aria-hidden="true">Próximo</span><span class="sr">, no disponible todavía</span>' : "";
    if (nodo.proximo) {
      return '<span class="' + claseBase + ' menu-proximo" data-proximo="true">' +
        (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span>" + marcaProximo + "</span>";
    }
    var estado = ESTADOS[vistaActual];
    var activo = false;
    if (nodo.vista === "inicio") activo = estado.menu === "inicio";
    else if (nodo.vista === "bandeja") activo = estado.menu === "bandeja";
    else if (nodo.vista === "propinas") activo = estado.menu === "propinas";

    if (nodo.vista === "bandeja") {
      var n = vistaActual === "14" ? 4 : (vistaActual === "21" ? Math.max(0, 8 - loteConfirmacion.length) : 8);
      var etiquetaBandeja = n === 1 ? "Bandeja, 1 pendiente" : "Bandeja, " + n + " pendientes";
      return '<a class="' + claseBase + '" href="#15" data-ir="15" aria-label="' + esc(n > 0 ? etiquetaBandeja : "Bandeja") + '"' +
        (activo ? ' aria-current="page"' : "") + ">" + icono(nodo.icono) +
        "<span>Bandeja</span>" + (n > 0 ? '<span class="menu-num" aria-hidden="true">' + n + "</span>" : "") + "</a>";
    }
    if (nodo.vista) {
      var destino = nodo.vista === "inicio" ? "1" : nodo.vista === "propinas" ? "5" : "15";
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

  function actualizarEmpresa(n) {
    var est = ESTADOS[n] || ESTADOS["1"];
    var emp = EMPRESAS[est.empresa] || EMPRESAS.cafe;
    var nombre = document.getElementById("selector-empresa");
    var sub = document.getElementById("selector-sub");
    var logo = document.getElementById("selector-logo");
    var uso = document.getElementById("selector-logo-uso");
    if (nombre) nombre.textContent = emp.nombre;
    if (sub) sub.textContent = emp.sub;
    if (logo) logo.className = "empresa-logo " + emp.clase;
    if (uso) uso.setAttribute("href", emp.logo);
    todos(".selector-opcion[data-selector-empresa]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-selector-empresa") === est.empresa ? "true" : "false");
    });
  }

  function cerrarMenu() {
    var nav = document.getElementById("menu-nav-principal");
    var boton = document.querySelector(".menu-lateral-boton");
    if (nav) nav.removeAttribute("data-abierto");
    if (boton) boton.setAttribute("aria-expanded", "false");
  }
  function cerrarSelector() {
    var lista = document.getElementById("selector-lista-empresas");
    var cont = document.querySelector(".selector-empresa");
    var boton = document.querySelector(".selector-actual");
    if (lista) lista.hidden = true;
    if (cont) cont.setAttribute("data-abierto", "false");
    if (boton) boton.setAttribute("aria-expanded", "false");
  }

  // ---------- Grupo de Mercado Pago ----------
  function asientoDetalle(t) {
    var monto = pesos(t.monto);
    return '<details class="pr-asientos">' +
      '<summary>Ver asiento de esta propina</summary>' +
      '<div class="pr-asientos-cuerpo"><div class="pr-asiento">' +
      '<p class="pr-asiento-cab">Propina · ' + esc(t.dia) + ' · asiento ' + esc(t.asiento) + '</p>' +
      '<p class="pr-asiento-nota">Cita la operación ' + esc(t.id) + ' y la venta ' + esc(t.venta) + '.</p>' +
      '<dl class="pr-lineas">' +
      '<div><dt>Debe</dt><dd>' + esc(t.billetera) + '</dd><dd class="num">' + monto + '</dd></div>' +
      '<div><dt>Haber</dt><dd>2.1.06.01 · Propinas a distribuir</dd><dd class="num">' + monto + '</dd></div>' +
      '</dl></div></div></details>';
  }

  function renderGrupo(n) {
    var cont = document.querySelector('[data-grupo-tips="' + n + '"]');
    if (!cont) return;
    cont.innerHTML = TIPS.map(function (t) {
      return '<div class="pr-tip" data-tip-fila="' + esc(t.id) + '" data-elegida="false">' +
        '<label class="pr-tip-check"><input type="checkbox" data-tip-check="' + n + '" data-tip-id="' + esc(t.id) + '" aria-label="Elegir propina de la operación ' + esc(t.id) + ' por ' + pesos(t.monto) + '"><span class="sr">Elegir propina de la operación ' + esc(t.id) + '</span></label>' +
        '<div class="pr-tip-datos">' +
          '<strong>' + esc(t.billetera) + ' · propina de ' + pesos(t.monto) + '</strong>' +
          '<span>' + esc(t.fecha) + '</span>' +
          '<span>Operación ' + esc(t.id) + ' · Venta ' + esc(t.venta) + ' · consumo $ 12.000,00</span>' +
        '</div>' +
        '<span class="pr-tip-monto">' + pesos(t.monto) + '</span>' +
        '<div class="pr-tip-acciones"><button class="enlace-boton" type="button" data-ir="23">No es propina</button></div>' +
        asientoDetalle(t) +
      '</div>';
    }).join("");
    syncGrupo(n);
  }

  function syncGrupo(n) {
    var clave = String(n);
    var sel = seleccionGrupo[clave] || [];
    todos('[data-tip-check="' + clave + '"]').forEach(function (cb) {
      var id = cb.getAttribute("data-tip-id");
      var elegida = sel.indexOf(id) !== -1;
      cb.checked = elegida;
      var fila = cb.closest(".pr-tip");
      if (fila) fila.setAttribute("data-elegida", elegida ? "true" : "false");
    });
    var botonTodas = document.querySelector('[data-sel-todas="' + clave + '"]');
    if (botonTodas) botonTodas.setAttribute("aria-pressed", sel.length === TIPS.length ? "true" : "false");
    var info = document.querySelector('[data-grupo-info="' + clave + '"]');
    if (info) {
      var total = totalDe(sel);
      info.innerHTML = sel.length + " de " + TIPS.length + " seleccionadas · <strong>" + pesos(total) + "</strong>";
    }
    var confirmar = document.querySelector('[data-grupo-confirmar="' + clave + '"]');
    if (confirmar) {
      confirmar.disabled = sel.length === 0;
      confirmar.textContent = sel.length === 0 ? "Registrar propinas seleccionadas" : "Registrar " + sel.length + (sel.length === 1 ? " propina" : " propinas");
    }
  }

  function toggleTodas(n) {
    var clave = String(n);
    var sel = seleccionGrupo[clave] || [];
    seleccionGrupo[clave] = sel.length === TIPS.length ? [] : TODOS_IDS.slice();
    syncGrupo(clave);
  }

  function confirmarGrupo(n) {
    var clave = String(n);
    var sel = (seleccionGrupo[clave] || []).slice();
    if (sel.length === 0) return;
    loteConfirmacion = sel;
    irA("19", { conservarLote: true, sinResetLote: true });
  }

  // ---------- Confirmación, guardando y resultado del lote ----------
  function renderLote() {
    var ids = loteConfirmacion.length ? loteConfirmacion.slice() : LOTE_DEFAULT.slice();
    var items = ids.map(tipPorId);
    var total = totalDe(ids);
    var count = items.length;

    var pr19Cantidad = document.getElementById("pr19-cantidad");
    var pr19Count = document.getElementById("pr19-count");
    var pr19Total = document.getElementById("pr19-total");
    var pr19Asientos = document.getElementById("pr19-asientos");
    var pr19Lista = document.getElementById("pr19-lista");
    var pr19Confirmar = document.getElementById("pr19-confirmar");
    if (pr19Cantidad) pr19Cantidad.textContent = count;
    if (pr19Count) pr19Count.textContent = count;
    if (pr19Total) pr19Total.textContent = pesos(total);
    if (pr19Asientos) pr19Asientos.textContent = count;
    if (pr19Confirmar) pr19Confirmar.textContent = "Confirmar y registrar " + count + (count === 1 ? " propina" : " propinas");
    if (pr19Lista) {
      pr19Lista.innerHTML = items.map(function (t) {
        return '<li><div><strong>' + esc(t.billetera) + ' · Operación ' + esc(t.id) + '</strong><span>' + esc(t.fecha) + ' · Venta ' + esc(t.venta) + ' · consumo $ 12.000,00</span></div><span class="pr-monto">' + pesos(t.monto) + '</span></li>';
      }).join("");
    }

    var pr20Cantidad = document.getElementById("pr20-cantidad");
    var pr20Total = document.getElementById("pr20-total");
    var pr20Progreso = document.getElementById("pr20-progreso");
    if (pr20Cantidad) pr20Cantidad.textContent = count;
    if (pr20Total) pr20Total.textContent = pesos(total);
    if (pr20Progreso) {
      var segs = "";
      for (var i = 0; i < count; i += 1) segs += '<span class="activo"></span>';
      pr20Progreso.innerHTML = segs;
    }

    var pr21Titulo = document.getElementById("pr21-cantidad-titulo");
    var pr21Cantidad = document.getElementById("pr21-cantidad");
    var pr21Total = document.getElementById("pr21-total");
    var pr21Lista = document.getElementById("pr21-lista");
    var pr21Restantes = document.getElementById("pr21-restantes");
    if (pr21Titulo) pr21Titulo.textContent = count;
    if (pr21Cantidad) pr21Cantidad.textContent = count;
    if (pr21Total) pr21Total.textContent = pesos(total);
    if (pr21Lista) {
      pr21Lista.innerHTML = items.map(function (t) {
        var corregir = t.id === "884102" ? '<div class="pr-tip-acciones"><button class="enlace-boton" type="button" data-ir="24">Corregir esta propina</button></div>' : "";
        return '<li class="pr-resultado-item">' +
          '<div class="pr-resultado-cab"><div><strong>' + esc(t.billetera) + ' · Operación ' + esc(t.id) + '</strong><span>' + esc(t.fecha) + ' · Venta ' + esc(t.venta) + ' · asiento ' + esc(t.asiento) + '</span></div>' +
          '<span class="pr-resultado-ok">' + icono("check") + 'Registrada</span></div>' +
          corregir + asientoDetalle(t) +
        '</li>';
      }).join("");
    }
    if (pr21Restantes) {
      var quedan = TIPS.length - count;
      if (quedan <= 0) pr21Restantes.textContent = "No quedan propinas de este grupo sin elegir.";
      else if (quedan === 1) pr21Restantes.textContent = "Queda 1 propina sin elegir; sigue en la bandeja sin cambios.";
      else pr21Restantes.textContent = "Quedan " + quedan + " propinas sin elegir; siguen en la bandeja sin cambios.";
    }
  }

  // ---------- Estado 23: No es propina ----------
  function reset23() {
    var form = document.getElementById("pr23-form");
    var res = document.getElementById("pr23-resultado");
    var campo = document.getElementById("pr23-cuenta-campo");
    var select = document.getElementById("pr23-cuenta-otra");
    var boton = document.getElementById("pr23-confirmar");
    if (form) { form.reset(); form.hidden = false; }
    if (res) { res.hidden = true; res.innerHTML = ""; }
    if (campo) campo.hidden = true;
    if (select) select.value = "";
    if (boton) boton.disabled = true;
  }
  function valorRadio(nombre) {
    var marcado = document.querySelector('input[name="' + nombre + '"]:checked');
    return marcado ? marcado.value : "";
  }
  function sync23() {
    var val = valorRadio("no-es-propina");
    var campo = document.getElementById("pr23-cuenta-campo");
    var select = document.getElementById("pr23-cuenta-otra");
    var boton = document.getElementById("pr23-confirmar");
    var otra = val === "otra";
    if (campo) campo.hidden = !otra;
    if (!otra && select) select.value = "";
    var cuenta = select ? select.value : "";
    if (boton) boton.disabled = !val || (otra && !cuenta);
  }
  function confirmar23() {
    var val = valorRadio("no-es-propina");
    if (!val) return;
    var cuenta = document.getElementById("pr23-cuenta-otra");
    var form = document.getElementById("pr23-form");
    var res = document.getElementById("pr23-resultado");
    if (!form || !res) return;
    var texto = "";
    if (val === "venta") {
      texto = "La propuesta pasa a <strong>A liquidar Mercado Pago (QR y Point)</strong>, pendiente de confirmar. Todavía no se registró nada.";
    } else if (val === "otra") {
      texto = "La propuesta pasa a <strong>" + esc(cuenta ? cuenta.value : "la cuenta elegida") + "</strong>, pendiente de confirmar. Todavía no se registró nada.";
    } else {
      texto = "La propuesta se retiró y el movimiento <strong>volvió a Revisar</strong>. No se registró nada en Propinas ni en otra cuenta.";
    }
    res.innerHTML = '<div class="aviso aviso-ok"><svg class="ico" aria-hidden="true"><use href="#i-check"/></svg><div>' +
      '<h3>Listo: guardamos que no era propina</h3>' +
      '<p>' + texto + '</p>' +
      '<p>Quedó guardado quién y cuándo lo dijo: Cristina Ejemplo (dueña), 27/11/2026 18:25. Mercado Pago no la vuelve a proponer en las próximas subidas.</p>' +
      '</div></div>' +
      '<div class="acciones-resultado"><button class="btn btn-ink" type="button" data-ir="15">Volver a la bandeja</button></div>';
    form.hidden = true;
    res.hidden = false;
  }

  // ---------- Estado 24: formulario de corrección ----------
  function reset24() {
    var form = document.getElementById("pr24-form");
    var campo = document.getElementById("pr24-cuenta-campo");
    var select = document.getElementById("pr24-cuenta-otra");
    var motivo = document.getElementById("pr24-motivo");
    var boton = document.getElementById("pr24-ver");
    if (form) form.reset();
    if (campo) campo.hidden = true;
    if (select) select.value = "";
    if (motivo) motivo.value = "";
    if (boton) boton.disabled = true;
  }
  function sync24() {
    var val = valorRadio("pr24-que-era");
    var campo = document.getElementById("pr24-cuenta-campo");
    var select = document.getElementById("pr24-cuenta-otra");
    var motivo = document.getElementById("pr24-motivo");
    var boton = document.getElementById("pr24-ver");
    var otra = val === "otra";
    if (campo) campo.hidden = !otra;
    if (!otra && select) select.value = "";
    var cuenta = select ? select.value : "";
    var texto = motivo ? motivo.value.trim() : "";
    if (boton) boton.disabled = !val || !texto || (otra && !cuenta);
  }

  // ---------- Estados 2 y 3: alta ----------
  function resetAlta(n) {
    todos('input[name="alta-propinas-' + n + '"]').forEach(function (r) { r.checked = false; });
    var err = document.getElementById("pr-alta-error");
    if (err) err.hidden = false;
  }

  // ---------- Estado 4: pregunta única ----------
  function resetUnica() {
    var form = document.getElementById("pr-unica-form");
    var res = document.getElementById("pr-unica-resultado");
    var boton = document.getElementById("pr-unica-confirmar");
    if (form) { form.reset(); form.hidden = false; }
    if (res) { res.hidden = true; res.innerHTML = ""; }
    if (boton) boton.disabled = true;
  }
  function confirmarUnica() {
    var val = valorRadio("unica-propinas");
    if (!val) return;
    var form = document.getElementById("pr-unica-form");
    var res = document.getElementById("pr-unica-resultado");
    if (!form || !res) return;
    var activadas = val === "si";
    res.innerHTML = '<div class="aviso aviso-ok"><svg class="ico" aria-hidden="true"><use href="#i-check"/></svg><div>' +
      '<h3>Listo: guardamos tu respuesta</h3>' +
      '<p>Almacén Ejemplo quedó con las propinas <strong>' + (activadas ? "activadas" : "desactivadas") + '</strong>. Esta pregunta no vuelve a aparecer y solo la ve la persona dueña.</p>' +
      '</div></div>' +
      '<div class="acciones-resultado"><button class="btn btn-ink" type="button" data-ir="' + (activadas ? "5" : "6") + '">Ver Configuración › Propinas</button></div>';
    form.hidden = true;
    res.hidden = false;
  }

  // ---------- Navegación entre estados ----------
  function pintarNota(n) {
    var el = document.getElementById("nota-maqueta-estado");
    if (el) el.textContent = (ESTADOS[n] || ESTADOS["1"]).nota;
  }

  function irA(n, opciones) {
    n = String(n);
    if (!ESTADOS[n]) n = "1";
    var opts = opciones || {};
    vistaActual = n;

    if (!opts.conservarLote && (n === "19" || n === "20" || n === "21")) {
      loteConfirmacion = LOTE_DEFAULT.slice();
    }
    if (n === "15") seleccionGrupo["15"] = [];
    if (n === "16") seleccionGrupo["16"] = LOTE_DEFAULT.slice();
    if (n === "17") seleccionGrupo["17"] = TODOS_IDS.slice();
    if (n === "23") reset23();
    if (n === "24") reset24();
    if (n === "2" || n === "3") resetAlta(n);
    if (n === "4") resetUnica();

    todos(".vista").forEach(function (v) {
      v.hidden = v.getAttribute("data-vista") !== n;
    });
    todos(".recorrido-maqueta button[data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === n) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });

    actualizarEmpresa(n);
    renderMenu();
    pintarNota(n);
    cerrarMenu();
    cerrarSelector();

    if (n === "15" || n === "16" || n === "17") renderGrupo(parseInt(n, 10));
    if (n === "19" || n === "20" || n === "21") renderLote();

    if (("" + location.hash) !== "#" + n) {
      try { history.replaceState(null, "", location.pathname + location.search + "#" + n); }
      catch (e) { location.hash = n; }
    }
    if (!opts.sinScroll) window.scrollTo(0, 0);
    document.body.setAttribute("data-vista-actual", n);
  }

  // ---------- Arranque e interacciones ----------
  document.addEventListener("DOMContentLoaded", function () {
    document.documentElement.setAttribute("data-theme", temaInicial());
    var botonTema = document.querySelector(".tema");
    pintarTema(botonTema);
    if (botonTema) botonTema.addEventListener("click", alternarTema);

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
    }

    document.addEventListener("click", function (evento) {
      var objetivo = evento.target;
      if (!objetivo || !objetivo.closest) return;

      var ir = objetivo.closest("[data-ir]");
      if (ir) {
        if (ir.disabled || ir.getAttribute("aria-disabled") === "true") {
          evento.preventDefault();
          return;
        }
        evento.preventDefault();
        irA(ir.getAttribute("data-ir"));
        return;
      }

      var selTodas = objetivo.closest("[data-sel-todas]");
      if (selTodas) {
        evento.preventDefault();
        toggleTodas(selTodas.getAttribute("data-sel-todas"));
        return;
      }

      var confirmarGrupoBtn = objetivo.closest("[data-grupo-confirmar]");
      if (confirmarGrupoBtn) {
        evento.preventDefault();
        if (!confirmarGrupoBtn.disabled) confirmarGrupo(confirmarGrupoBtn.getAttribute("data-grupo-confirmar"));
        return;
      }

      if (objetivo.closest("#pr19-confirmar")) {
        evento.preventDefault();
        irA("20", { conservarLote: true, sinResetLote: true });
        return;
      }

      if (objetivo.closest("#pr24-ver")) {
        evento.preventDefault();
        var b24 = document.getElementById("pr24-ver");
        if (b24 && !b24.disabled) irA("25");
        return;
      }

      if (objetivo.closest("#pr23-confirmar")) {
        evento.preventDefault();
        var b23 = document.getElementById("pr23-confirmar");
        if (b23 && !b23.disabled) confirmar23();
        return;
      }

      if (objetivo.closest("#pr-unica-confirmar")) {
        evento.preventDefault();
        var bu = document.getElementById("pr-unica-confirmar");
        if (bu && !bu.disabled) confirmarUnica();
        return;
      }

      var altaSeguir = objetivo.closest(".js-alta-seguir");
      if (altaSeguir) {
        evento.preventDefault();
        var nAlta = altaSeguir.getAttribute("data-alta-form");
        var elegido = valorRadio("alta-propinas-" + nAlta);
        if (!elegido) {
          if (nAlta === "2") {
            irA("3");
          } else {
            var err = document.getElementById("pr-alta-error");
            if (err) {
              err.hidden = false;
              err.focus();
            }
          }
          return;
        }
        nota("En la app sigue al paso siguiente del alta con la respuesta guardada. Acá volvemos al Inicio para continuar el recorrido.");
        irA("1");
        return;
      }

      var grupo = objetivo.closest("[data-grupo]");
      if (grupo) {
        evento.preventDefault();
        var id = grupo.getAttribute("data-grupo");
        abiertos[id] = !abiertos[id];
        renderMenu();
        var deNuevo = document.querySelector('[data-grupo="' + id + '"]');
        if (deNuevo) deNuevo.focus();
        return;
      }

      var noop = objetivo.closest("[data-en-app]");
      if (noop) {
        evento.preventDefault();
        nota("En la app, " + noop.getAttribute("data-en-app") + ".");
      }
    });

    document.addEventListener("change", function (evento) {
      var objetivo = evento.target;
      if (!objetivo) return;

      if (objetivo.matches && objetivo.matches("[data-alta-opcion]")) {
        var err = document.getElementById("pr-alta-error");
        if (err) err.hidden = true;
        return;
      }

      if (objetivo.name === "unica-propinas") {
        var bu = document.getElementById("pr-unica-confirmar");
        if (bu) bu.disabled = false;
        return;
      }

      if (objetivo.matches && objetivo.matches("[data-tip-check]")) {
        var n = objetivo.getAttribute("data-tip-check");
        var id = objetivo.getAttribute("data-tip-id");
        var sel = seleccionGrupo[n] || [];
        var idx = sel.indexOf(id);
        if (objetivo.checked && idx === -1) sel.push(id);
        if (!objetivo.checked && idx !== -1) sel.splice(idx, 1);
        seleccionGrupo[n] = sel;
        syncGrupo(n);
        return;
      }

      if (objetivo.name === "no-es-propina" || objetivo.id === "pr23-cuenta-otra") {
        sync23();
        return;
      }

      if (objetivo.name === "pr24-que-era" || objetivo.id === "pr24-cuenta-otra") {
        sync24();
      }
    });

    document.addEventListener("input", function (evento) {
      if (evento.target && evento.target.id === "pr24-motivo") sync24();
    });

    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") {
        cerrarMenu();
        cerrarSelector();
      }
    });

    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual) irA(h, { sinScroll: true });
    });

    var hash = (location.hash || "").replace(/^#/, "");
    irA(hash || "1", { sinScroll: true });
  });
})();
