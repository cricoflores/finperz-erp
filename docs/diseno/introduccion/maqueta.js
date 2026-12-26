// Maqueta estática · ficha #415: introducción nueva de finperz.
// Solo HTML, CSS y JS sin dependencias. Los datos son inventados y nada sale del navegador.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  var TIPOS = { gastronomia: "Gastronomía", comercio: "Comercio", servicios: "Servicios", otro: "Otro" };
  var ORIGENES = { persona: "Una persona", sociedad: "Una sociedad" };
  var FISCALES = { monotributo: "Monotributo", responsable_inscripto: "Responsable inscripto", exento: "Exento", despues: "Lo vemos después" };
  var SISTEMAS = { fudo: "Fudo", cucina: "Cucina", maxirest: "Maxirest", otro: "Otro", ninguno: "Ninguno" };
  var COBROS = { efectivo: "Efectivo", transferencia: "Transferencia", "mp-qr": "Mercado Pago QR", "mp-point": "Mercado Pago Point", payway: "Payway", getnet: "Getnet", nave: "Nave" };
  var DELIVERY = { rappi: "Rappi", pedidosya: "PedidosYa", "mp-delivery": "Mercado Pago Delivery", "uber-eats": "Uber Eats" };
  var BANCOS = {
    galicia: { nombre: "Banco Galicia", importador: true },
    nacion: { nombre: "Banco Nación" },
    bancor: { nombre: "Bancor (Banco de Córdoba)" },
    brubank: { nombre: "Brubank" },
    ciudad: { nombre: "Banco Ciudad" },
    otro: { nombre: "Otro banco", otro: true }
  };
  var CUENTAS_PERSONALES = { efectivo: "Efectivo", bancos: "Bancos y billeteras", tarjetas: "Tarjetas de crédito" };
  var PROPINAS_MEDIOS = { "mercado-pago": "Mercado Pago", tarjeta: "Tarjeta", transferencia: "Transferencia", delivery: "Delivery" };

  var EJEMPLO = {
    nombre: "Cristina Ejemplo",
    personal: true,
    cuentasPersonales: ["efectivo", "bancos", "tarjetas"],
    soloPersonal: false,
    empresa: "Café Ejemplo",
    origen: "persona",
    tipo: "gastronomia",
    fiscal: "monotributo",
    cobros: ["efectivo", "mp-qr", "mp-point"],
    delivery: ["rappi"],
    sistema: "fudo",
    mpDestino: "billetera",
    bancos: ["galicia", "otro"],
    otroBanco: "Banco Ejemplo",
    propinas: "si",
    propinasMedios: ["mercado-pago", "tarjeta", "delivery"],
    propinasEfectivo: "si",
    propinasCaja: "no"
  };

  var NOTAS = {
    "1": "Primer paso: una pregunta por vez y nada marcado de entrada. El nombre es obligatorio, por eso no hay «Saltear». Al marcar «mis finanzas personales» aparece «¿Qué usás en lo personal?» con Efectivo, Bancos y billeteras y Tarjetas de crédito, todo sin marcar.",
    "2": "Tu empresa activa su plan de cuentas aparte del personal. Se pregunta de a una: nombre, a nombre de quién está, tipo de negocio y cómo facturás. Con «Una sociedad» no se ofrece Monotributo. Podés elegir «Por ahora, solo mis finanzas personales» y se saltean cobros, bancos y propinas.",
    "3": "Cómo cobrás sin nada marcado: medios reales de cobro, delivery y sistema de ventas (Fudo, Cucina, Maxirest, Otro o Ninguno). La pregunta de Mercado Pago aparece solo si marcás Mercado Pago. «Seguir» pasa a Bancos sin cargar nada; «Saltear» deja el bloque pendiente y sin cuentas.",
    "4": "Mercado Pago marcado y Fudo elegido como ejemplo. Hay una sola pregunta de Mercado Pago para QR, Point y Delivery. Si elegís «Directo en un banco», se activa solo la cuenta a acreditar, sin billetera. Si desmarcás Mercado Pago, la pregunta desaparece.",
    "5": "Bancos: Banco Galicia (con importador previsto) y «Otro banco» con un nombre inventado se activan igual. La lista muestra bancos reales del catálogo de la app y se puede buscar; si no está, se agrega con «Otro banco». «Volver» vuelve a la vista 4 si marcaste Mercado Pago o a la 3 si no; «Saltear» deja bancos pendiente y sin cuentas.",
    "6": "Propinas: si no recibís, elegí «No, por ahora no». Si recibís, aparecen las preguntas de medio y efectivo; la de caja aparece solo si recibís en efectivo. Solo las de Mercado Pago se registran; las demás se informan, no se registran. El efectivo nunca va al libro.",
    "7": "Resumen armado con lo que contestaste, no con texto fijo: datos, cuentas de cada respuesta, pendientes y propinas. «Cambiar» vuelve al bloque sin perder las demás respuestas. Si elegiste solo finanzas personales, se muestra solo el libro personal.",
    "8": "Inicio armado con lo elegido: primeros pasos en el orden pedido y solo los que corresponden, Fudo solo si elegiste Fudo, cuentas y pendientes a la vista. El menú de la app queda disponible; en celular, detrás de «Menú»."
  };

  var vistaActual = "1";
  var temporizadorAviso = null;
  var estado = estadoVacio();

  function estadoVacio() {
    return {
      nombre: "", personal: false, cuentasPersonales: [], soloPersonal: false,
      empresa: "", origen: "", tipo: "", fiscal: "",
      cobros: [], delivery: [], sistema: "", mpDestino: "",
      bancos: [], otroBanco: "",
      propinas: "", propinasMedios: [], propinasEfectivo: "", propinasCaja: ""
    };
  }

  function todos(selector, raiz) {
    return Array.prototype.slice.call((raiz || document).querySelectorAll(selector));
  }

  function esc(texto) {
    return String(texto == null ? "" : texto).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function unir(lista, conjuncion) {
    var conj = conjuncion || " y ";
    if (!lista || !lista.length) return "";
    if (lista.length === 1) return lista[0];
    return lista.slice(0, -1).join(", ") + conj + lista[lista.length - 1];
  }

  function tiene(lista, valor) { return lista.indexOf(valor) !== -1; }

  function alternar(lista, valor, activo) {
    var i = lista.indexOf(valor);
    if (activo && i === -1) lista.push(valor);
    if (!activo && i !== -1) lista.splice(i, 1);
  }

  function unicos(lista) {
    var res = [];
    lista.forEach(function (x) { if (res.indexOf(x) === -1) res.push(x); });
    return res;
  }

  function chip(texto, clase) {
    return '<span class="chip' + (clase ? " " + clase : "") + '">' + esc(texto) + "</span>";
  }

  function chips(lista) {
    return '<span class="chips">' + lista.map(function (x) { return chip(x); }).join("") + "</span>";
  }

  function pendienteHtml() { return '<span class="pendiente">Pendiente</span>'; }

  function filaResumen(dt, ddHtml) {
    return '<div class="dato-fila"><dt>' + esc(dt) + "</dt><dd>" + ddHtml + "</dd></div>";
  }

  function botonHtml(texto, clase, aviso) {
    return '<button class="boton ' + clase + '" type="button" data-en-app="' + esc(aviso) + '">' + esc(texto) + "</button>";
  }

  function temaActual() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function temaInicial() {
    var params = new URLSearchParams(location.search);
    var q = params.get("tema");
    if (q === "oscuro" || q === "dark") return "dark";
    if (q === "claro" || q === "light") return "light";
    try {
      var guardado = localStorage.getItem(CLAVE_TEMA);
      if (guardado === "dark" || guardado === "light") return guardado;
    } catch (e) {}
    return "light";
  }

  function pintarTema(boton) {
    if (!boton) return;
    var oscuro = temaActual() === "dark";
    boton.innerHTML = oscuro ? SOL : LUNA;
    boton.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    boton.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
  }

  function alternarTema() {
    var nuevo = temaActual() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", nuevo);
    try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
    pintarTema(document.querySelector(".tema"));
  }

  function normalizar(texto) {
    return String(texto || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  function avisar(texto) {
    var el = document.getElementById("aviso-maqueta");
    if (!el) return;
    el.textContent = texto;
    el.hidden = false;
    if (temporizadorAviso) clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(function () { el.hidden = true; }, 3400);
  }

  function vistaDe(n) {
    return document.querySelector('.vista[data-vista="' + n + '"]');
  }

  // ===== Estado de ejemplo y presets =====

  function cargarEjemplo(partes) {
    var e = EJEMPLO;
    if (tiene(partes, 1)) {
      estado.nombre = e.nombre;
      estado.personal = e.personal;
      estado.cuentasPersonales = e.cuentasPersonales.slice();
    }
    if (tiene(partes, 2)) {
      estado.empresa = e.empresa;
      estado.origen = e.origen;
      estado.tipo = e.tipo;
      estado.fiscal = e.fiscal;
    }
    if (tiene(partes, 3)) {
      estado.cobros = e.cobros.slice();
      estado.delivery = e.delivery.slice();
      estado.sistema = e.sistema;
      estado.mpDestino = e.mpDestino;
    }
    if (tiene(partes, 4)) {
      estado.bancos = e.bancos.slice();
      estado.otroBanco = e.otroBanco;
    }
    if (tiene(partes, 5)) {
      estado.propinas = e.propinas;
      estado.propinasMedios = e.propinasMedios.slice();
      estado.propinasEfectivo = e.propinasEfectivo;
      estado.propinasCaja = e.propinasCaja;
    }
  }

  function cargarPreset(n) {
    estado = estadoVacio();
    if (n === "1") return;
    if (n === "2") { cargarEjemplo([1]); return; }
    if (n === "3") { cargarEjemplo([1, 2]); return; }
    if (n === "4") { cargarEjemplo([1, 2, 3]); return; }
    if (n === "5" || n === "6") { cargarEjemplo([1, 2, 3, 4]); return; }
    if (n === "7" || n === "8") { cargarEjemplo([1, 2, 3, 4, 5]); return; }
  }

  function limpiarPaso(n) {
    if (n === 1) { estado.nombre = ""; estado.personal = false; estado.cuentasPersonales = []; estado.soloPersonal = false; }
    if (n === 2) { estado.empresa = ""; estado.origen = ""; estado.tipo = ""; estado.fiscal = ""; estado.soloPersonal = false; }
    if (n === 3 || n === 4) { estado.cobros = []; estado.delivery = []; estado.sistema = ""; estado.mpDestino = ""; }
    if (n === 5) { estado.bancos = []; estado.otroBanco = ""; }
    if (n === 6) { estado.propinas = ""; estado.propinasMedios = []; estado.propinasEfectivo = ""; estado.propinasCaja = ""; }
  }

  // ===== Derivaciones =====

  function hayMp() {
    return tiene(estado.cobros, "mp-qr") || tiene(estado.cobros, "mp-point") || tiene(estado.delivery, "mp-delivery");
  }

  function hayDatosCobros() {
    return estado.cobros.length > 0 || estado.delivery.length > 0 || !!estado.sistema || !!estado.mpDestino;
  }

  function pasoCobrosPendiente() { return !hayDatosCobros(); }

  function tienePersonal() { return estado.soloPersonal || estado.personal; }

  function fiscalPendiente() { return !estado.fiscal || estado.fiscal === "despues"; }

  function nombresCuentasPersonales() {
    return Object.keys(CUENTAS_PERSONALES).filter(function (k) { return tiene(estado.cuentasPersonales, k); }).map(function (k) { return CUENTAS_PERSONALES[k]; });
  }

  function nombreCobroIndividual(v) { return COBROS[v] || v; }

  function nombresCobros() {
    var res = [];
    if (tiene(estado.cobros, "efectivo")) res.push("Efectivo");
    if (tiene(estado.cobros, "transferencia")) res.push("Transferencia");
    var qr = tiene(estado.cobros, "mp-qr");
    var point = tiene(estado.cobros, "mp-point");
    if (qr && point) res.push("Mercado Pago QR y Point");
    else if (qr) res.push("Mercado Pago QR");
    else if (point) res.push("Mercado Pago Point");
    ["payway", "getnet", "nave"].forEach(function (k) { if (tiene(estado.cobros, k)) res.push(COBROS[k]); });
    return res;
  }

  function nombresDelivery() {
    return Object.keys(DELIVERY).filter(function (k) { return tiene(estado.delivery, k); }).map(function (k) { return DELIVERY[k]; });
  }

  function nombresBancos() {
    return estado.bancos.map(function (b) {
      if (b === "otro") return estado.otroBanco.trim() || "Otro banco";
      return BANCOS[b] ? BANCOS[b].nombre : b;
    });
  }

  function nombresBancosRail() {
    return estado.bancos.map(function (b) {
      if (b === "otro") return "Otro banco: " + (estado.otroBanco.trim() || "sin nombre");
      return BANCOS[b] ? BANCOS[b].nombre : b;
    });
  }

  function nombresPropinasMedios() {
    return Object.keys(PROPINAS_MEDIOS).filter(function (k) { return tiene(estado.propinasMedios, k); }).map(function (k) { return PROPINAS_MEDIOS[k]; });
  }

  function nombresPropinasInformados() {
    return ["tarjeta", "transferencia", "delivery"].filter(function (k) { return tiene(estado.propinasMedios, k); }).map(function (k) { return PROPINAS_MEDIOS[k]; });
  }

  function cuentasCobros() {
    var c = [];
    if (tiene(estado.cobros, "efectivo")) c.push("Efectivo en poder (caja)");
    if (tiene(estado.cobros, "transferencia")) c.push("Cuenta bancaria");
    if (tiene(estado.cobros, "mp-qr") || tiene(estado.cobros, "mp-point")) c.push("Mercado Pago QR y Point a acreditar");
    if (hayMp() && estado.mpDestino === "billetera") c.push("Billetera de Mercado Pago");
    if (tiene(estado.cobros, "payway")) c.push("Payway a acreditar");
    if (tiene(estado.cobros, "getnet")) c.push("Getnet a acreditar");
    if (tiene(estado.cobros, "nave")) c.push("Nave a acreditar");
    if (tiene(estado.delivery, "rappi")) c.push("Rappi a acreditar");
    if (tiene(estado.delivery, "pedidosya")) c.push("PedidosYa a acreditar");
    if (tiene(estado.delivery, "mp-delivery")) c.push("Mercado Pago Delivery a acreditar");
    if (tiene(estado.delivery, "uber-eats")) c.push("Uber Eats a acreditar");
    if (estado.cobros.length > 0) c.push("Ventas de salón");
    if (estado.delivery.length > 0) c.push("Ventas por delivery y apps");
    return unicos(c);
  }

  function cuentasPropinas() {
    var c = [];
    if (estado.propinas === "si" && tiene(estado.propinasMedios, "mercado-pago")) {
      c.push("Propinas a distribuir");
      c.push("Billetera de Mercado Pago");
    }
    return c;
  }

  function cuentasEmpresa() {
    return unicos(cuentasCobros().concat(cuentasPropinas()));
  }

  function hayMedioAcreditaEnBanco() {
    if (tiene(estado.cobros, "transferencia") || tiene(estado.cobros, "payway") || tiene(estado.cobros, "getnet") || tiene(estado.cobros, "nave")) return true;
    return estado.delivery.length > 0;
  }

  function propinasIncompletas() {
    if (estado.propinas !== "si") return false;
    if (!estado.propinasMedios.length) return true;
    if (!estado.propinasEfectivo) return true;
    if (estado.propinasEfectivo === "si" && !estado.propinasCaja) return true;
    return false;
  }

  function billeteraSoloPorPropinas() {
    return estado.mpDestino === "banco" && hayMp() && estado.propinas === "si" && tiene(estado.propinasMedios, "mercado-pago");
  }

  function textoPropinasCorto() {
    if (!estado.propinas) return "Pendiente";
    if (estado.propinas === "no") return "No, por ahora no";
    var partes = ["Sí"];
    var medios = nombresPropinasMedios();
    partes.push(medios.length ? unir(medios) : "medios pendientes");
    if (estado.propinasEfectivo === "si") {
      var efectivo = "Efectivo sí";
      if (estado.propinasCaja === "si") efectivo += " · Quedan un rato en la caja";
      else if (estado.propinasCaja === "no") efectivo += " · Se entregan aparte";
      else efectivo += " · caja pendiente";
      partes.push(efectivo);
    } else if (estado.propinasEfectivo === "no") {
      partes.push("Sin efectivo");
    } else {
      partes.push("Efectivo pendiente");
    }
    return partes.join(" · ");
  }

  function respuestaRail(n) {
    if (n === 1) {
      var nombre = estado.nombre.trim();
      if (!nombre && !estado.personal && !estado.cuentasPersonales.length && !estado.soloPersonal) return "Pendiente";
      var pers;
      if (estado.soloPersonal) pers = "Solo finanzas personales";
      else if (estado.personal) pers = "Personal: " + (estado.cuentasPersonales.length ? unir(nombresCuentasPersonales()) : "sin cuentas marcadas");
      else pers = "Sin finanzas personales";
      return (nombre || "Sin nombre") + " · " + pers;
    }
    if (n === 2) {
      if (estado.soloPersonal) return "Solo finanzas personales";
      var p2 = [];
      if (estado.empresa.trim()) p2.push(estado.empresa.trim());
      if (estado.tipo) p2.push(TIPOS[estado.tipo]);
      if (estado.fiscal === "despues") p2.push("Fiscal pendiente");
      else if (estado.fiscal) p2.push(FISCALES[estado.fiscal]);
      return p2.length ? p2.join(" · ") : "Pendiente";
    }
    if (n >= 3 && n <= 5 && estado.soloPersonal) return "No aplica";
    if (n === 3) {
      if (pasoCobrosPendiente()) return "Pendiente";
      var p3 = nombresCobros().concat(nombresDelivery());
      if (estado.sistema) p3.push(SISTEMAS[estado.sistema]);
      return p3.length ? p3.join(" · ") : "Pendiente";
    }
    if (n === 4) {
      var b = nombresBancosRail();
      return b.length ? b.join(" · ") : "Pendiente";
    }
    if (n === 5) return textoPropinasCorto();
    return "";
  }

  // ===== Sincronizar DOM con el estado =====

  function setVal(id, valor) {
    var el = document.getElementById(id);
    if (el && el.value !== valor) el.value = valor;
  }

  function setRadio(name, valor) {
    todos('input[name="' + name + '"]').forEach(function (el) { el.checked = el.value === valor; });
  }

  function sincronizarFormularios() {
    setVal("nombre-1", estado.nombre);
    var pers = document.getElementById("personal-1");
    if (pers) pers.checked = estado.personal;
    todos('input[name="personal-cuenta-1"]').forEach(function (el) {
      el.checked = tiene(estado.cuentasPersonales, el.value);
    });

    var solo = document.getElementById("solo-personal-2");
    if (solo) solo.checked = estado.soloPersonal;
    setVal("empresa-2", estado.empresa);
    setRadio("origen-2", estado.origen);
    setRadio("tipo-2", estado.tipo);
    setRadio("fiscal-2", estado.fiscal);

    todos('input[name^="cobro-"]').forEach(function (el) {
      el.checked = tiene(estado.cobros, el.value);
    });
    todos('input[name^="delivery-"]').forEach(function (el) {
      el.checked = tiene(estado.delivery, el.value);
    });
    ["3", "4"].forEach(function (n) {
      setRadio("sistema-" + n, estado.sistema);
      setRadio("mp-destino-" + n, estado.mpDestino);
    });

    todos('input[name="banco-5"]').forEach(function (el) {
      el.checked = tiene(estado.bancos, el.value);
    });
    setVal("otro-banco-5", estado.otroBanco);

    setRadio("propinas-6", estado.propinas);
    todos('input[name="propinas-medio-6"]').forEach(function (el) {
      el.checked = tiene(estado.propinasMedios, el.value);
    });
    setRadio("propinas-efectivo-6", estado.propinasEfectivo);
    setRadio("propinas-caja-6", estado.propinasCaja);
  }

  // ===== Visibilidad condicional =====

  function actualizarMp() {
    var visible = hayMp();
    todos(".bloque-mp").forEach(function (bloque) { bloque.hidden = !visible; });
  }

  function textoPlanEmpresa() {
    var tipoTxt = estado.tipo ? TIPOS[estado.tipo].toLowerCase() : "tu actividad";
    var texto = "Se activa: plan de " + tipoTxt;
    if (estado.fiscal === "monotributo") texto += ", sin cuentas de IVA (Monotributo)";
    else if (estado.fiscal === "responsable_inscripto") texto += " · Responsable inscripto: las cuentas de IVA llegan más adelante";
    else if (estado.fiscal === "exento") texto += " · Exento: sin cuentas de IVA";
    else if (estado.fiscal === "despues") texto += ", sin cuentas de IVA por ahora. La condición fiscal se pide antes de cargar el primer día";
    texto += ". Se puede ajustar después.";
    return texto;
  }

  function actualizarEmpresa() {
    var v2 = vistaDe("2");
    if (!v2) return;
    var campos = v2.querySelector('[data-empresa-campos="2"]');
    var avisoSolo = v2.querySelector('[data-solo-personal-aviso="2"]');
    if (campos) campos.hidden = estado.soloPersonal;
    if (avisoSolo) avisoSolo.hidden = !estado.soloPersonal;
    var pNombre = v2.querySelector('[data-paso-empresa="nombre"]');
    var pOrigen = v2.querySelector('[data-paso-empresa="origen"]');
    var pTipo = v2.querySelector('[data-paso-empresa="tipo"]');
    var pFiscal = v2.querySelector('[data-paso-empresa="fiscal"]');
    var pAviso = v2.querySelector('[data-empresa-aviso="2"]');
    var pPlan = v2.querySelector('[data-plan-empresa="2"]');
    if (!pOrigen || !pTipo || !pFiscal) return;
    var hayNombre = estado.empresa.trim() !== "";
    var mostrarOrigen = !estado.soloPersonal && hayNombre;
    var mostrarTipo = mostrarOrigen && !!estado.origen;
    var mostrarFiscal = mostrarTipo && !!estado.tipo;
    var mostrarPlan = mostrarFiscal && !!estado.fiscal;
    if (pNombre) pNombre.hidden = estado.soloPersonal;
    pOrigen.hidden = !mostrarOrigen;
    pTipo.hidden = !mostrarTipo;
    pFiscal.hidden = !mostrarFiscal;
    if (pAviso) pAviso.hidden = !mostrarFiscal;
    if (pPlan) {
      pPlan.hidden = !mostrarPlan;
      if (mostrarPlan) pPlan.textContent = textoPlanEmpresa();
    }
    var esSociedad = estado.origen === "sociedad";
    todos('[data-opcion-monotributo="2"]', v2).forEach(function (el) { el.hidden = esSociedad; });
    var radioMono = v2.querySelector('input[name="fiscal-2"][value="monotributo"]');
    if (radioMono) radioMono.disabled = esSociedad;
    var notaSoc = v2.querySelector('[data-fiscal-sociedad-nota="2"]');
    if (notaSoc) notaSoc.hidden = !(esSociedad && mostrarFiscal);
  }

  function actualizarTabsPropinas() {
    var v6 = vistaDe("6");
    if (!v6) return;
    var permitidas = { "prop6-1": true };
    if (estado.propinas === "si") {
      permitidas["prop6-2"] = true;
      permitidas["prop6-3"] = true;
      if (estado.propinasEfectivo === "si") permitidas["prop6-4"] = true;
    }
    var tabs = todos(".subtab[data-sub]", v6);
    var visible = tabs.filter(function (t) { return !!permitidas[t.getAttribute("data-sub")]; });
    var activo = visible.filter(function (t) { return t.getAttribute("aria-selected") === "true"; })[0] || visible[0];
    tabs.forEach(function (t) {
      var ok = !!permitidas[t.getAttribute("data-sub")];
      t.hidden = !ok;
      var sel = t === activo;
      t.setAttribute("aria-selected", sel ? "true" : "false");
      t.tabIndex = sel ? 0 : -1;
    });
    todos(".subpregunta[data-sub-panel]", v6).forEach(function (p) {
      var id = p.getAttribute("data-sub-panel");
      var tab = tabs.filter(function (t) { return t.getAttribute("data-sub") === id; })[0];
      p.hidden = !(tab && tab === activo && !tab.hidden);
    });
  }

  function actualizarVisibilidades() {
    var v1 = vistaDe("1");
    if (v1) {
      var plan = v1.querySelector("[data-plan-personal]");
      if (plan) plan.hidden = !estado.personal;
      var seguir1 = v1.querySelector(".acciones .boton--fuego");
      if (seguir1) seguir1.disabled = estado.nombre.trim() === "";
    }
    actualizarEmpresa();
    var v2 = vistaDe("2");
    if (v2) {
      var seguir2 = v2.querySelector(".acciones .boton--fuego");
      if (seguir2) {
        seguir2.disabled = !(estado.soloPersonal || (estado.empresa.trim() !== "" && !!estado.origen && !!estado.tipo && !!estado.fiscal));
        seguir2.setAttribute("data-ir", estado.soloPersonal ? "7" : "3");
      }
    }
    actualizarMp();
    var v5 = vistaDe("5");
    if (v5) {
      var campoOtro = v5.querySelector('[data-otro-campo="5"]');
      if (campoOtro) campoOtro.hidden = !tiene(estado.bancos, "otro");
    }
    actualizarTabsPropinas();
    var v6 = vistaDe("6");
    if (v6) {
      var seguir6 = v6.querySelector(".acciones .boton--fuego");
      if (seguir6) seguir6.disabled = !(estado.propinas === "si" || estado.propinas === "no");
    }
  }

  // ===== Recorrido lateral =====

  function actualizarRails() {
    todos(".rail-pasos").forEach(function (lista) {
      var pasos = [];
      for (var i = 0; i < lista.children.length; i++) {
        if (lista.children[i].classList.contains("rail-paso")) pasos.push(lista.children[i]);
      }
      pasos.forEach(function (li, indice) {
        var n = indice + 1;
        if (n > 5) return;
        var resp = li.querySelector(".rail-paso-resp");
        if (!resp && li.classList.contains("hecho")) {
          resp = document.createElement("span");
          resp.className = "rail-paso-resp";
          var txt = li.querySelector(".rail-paso-txt");
          if (txt) txt.appendChild(resp);
        }
        if (!resp) return;
        var texto = respuestaRail(n);
        if (!texto) resp.textContent = "Pendiente";
        else resp.textContent = texto;
      });
    });
  }

  // ===== Resumen =====

  function renderResumen() {
    var esSolo = estado.soloPersonal;
    todos("[data-bloque-resumen]").forEach(function (b) {
      b.hidden = esSolo && b.getAttribute("data-bloque-resumen") !== "personal";
    });
    var aviso = document.querySelector("[data-resumen-aviso]");
    var nombreEmpresa = estado.empresa.trim() || "tu empresa";
    if (aviso) {
      if (esSolo) aviso.innerHTML = "<strong>Solo libro personal.</strong> No hay libro de negocio ni cuentas de cobro, bancos o propinas. Tu espacio personal tiene su propio plan de cuentas.";
      else if (tienePersonal()) aviso.innerHTML = "<strong>Dos libros separados.</strong> Tu espacio personal y " + esc(nombreEmpresa) + " tienen su propio plan de cuentas. La app recomienda y no obliga a una estructura fiscal.";
      else aviso.innerHTML = "<strong>Un libro para tu empresa.</strong> " + esc(nombreEmpresa) + " tiene su propio plan de cuentas. No activaste finanzas personales. La app recomienda y no obliga a una estructura fiscal.";
    }

    // Personal
    var pers = document.querySelector("[data-resumen-personal]");
    var notaPers = document.querySelector("[data-nota-personal]");
    if (pers) {
      var filasP = [];
      filasP.push(filaResumen("Titular", estado.nombre.trim() ? esc(estado.nombre.trim()) : pendienteHtml()));
      if (esSolo) filasP.push(filaResumen("Finanzas personales", "Sí, solo tu libro personal"));
      else if (estado.personal) filasP.push(filaResumen("Finanzas personales", "Sí, en un libro aparte"));
      else filasP.push(filaResumen("Finanzas personales", "No, por ahora no"));
      if (tienePersonal()) {
        var cuentasP = nombresCuentasPersonales();
        filasP.push(filaResumen("Cuentas activas", cuentasP.length ? chips(cuentasP) : pendienteHtml()));
      } else {
        filasP.push(filaResumen("Cuentas activas", "Sin cuentas personales"));
      }
      pers.innerHTML = filasP.join("");
      if (notaPers) {
        if (tienePersonal()) {
          notaPers.textContent = "No se mezcla con las cuentas de la empresa." + (tiene(estado.cuentasPersonales, "tarjetas") ? " Las tarjetas de crédito se registran como deuda, no como dinero disponible." : "");
        } else {
          notaPers.textContent = "Podés activarlo cuando quieras.";
        }
      }
    }

    // Empresa
    var emp = document.querySelector("[data-resumen-empresa]");
    var notaEmp = document.querySelector("[data-nota-empresa]");
    if (emp) {
      var filasE = [];
      filasE.push(filaResumen("Empresa", estado.empresa.trim() ? esc(estado.empresa.trim()) : pendienteHtml()));
      filasE.push(filaResumen("A nombre de", estado.origen ? esc(ORIGENES[estado.origen]) : pendienteHtml()));
      filasE.push(filaResumen("Actividad", estado.tipo ? esc(TIPOS[estado.tipo]) : pendienteHtml()));
      filasE.push(filaResumen("Fiscal", fiscalPendiente() ? pendienteHtml() : esc(FISCALES[estado.fiscal])));
      var chipsPlan = [];
      if (estado.tipo) chipsPlan.push(TIPOS[estado.tipo]);
      if (estado.fiscal === "monotributo" || estado.fiscal === "exento") chipsPlan.push("Sin cuentas de IVA");
      else if (estado.fiscal === "responsable_inscripto") chipsPlan.push("Cuentas de IVA llegan más adelante");
      else chipsPlan.push("Cuentas de IVA apagadas");
      if (estado.tipo || estado.fiscal) filasE.push(filaResumen("Plan", chips(chipsPlan)));
      else filasE.push(filaResumen("Plan", pendienteHtml()));
      emp.innerHTML = filasE.join("");
      if (notaEmp) {
        if (fiscalPendiente()) notaEmp.textContent = "La condición fiscal se pide antes de cargar el primer día. Mientras tanto, las cuentas de IVA quedan apagadas.";
        else if (estado.fiscal === "monotributo") notaEmp.textContent = "Plan recomendado para monotributo. Se puede ajustar si cambia tu situación.";
        else if (estado.fiscal === "responsable_inscripto") notaEmp.textContent = "Las cuentas de IVA llegan más adelante. El plan se puede ajustar cuando quieras.";
        else notaEmp.textContent = "La app recomienda; el plan se puede ajustar cuando quieras.";
      }
    }

    // Cobros
    var cob = document.querySelector("[data-resumen-cobros]");
    var notaCob = document.querySelector("[data-nota-cobros]");
    if (cob) {
      var filasC = [];
      if (pasoCobrosPendiente()) {
        filasC.push(filaResumen("Cobros", pendienteHtml()));
        if (notaCob) notaCob.textContent = "Salteaste este bloque: no se activan cuentas de cobro.";
      } else {
        var medios = nombresCobros();
        var delivery = nombresDelivery();
        filasC.push(filaResumen("Medios", medios.length ? esc(medios.join(", ")) : pendienteHtml()));
        if (delivery.length) filasC.push(filaResumen("Delivery", esc(delivery.join(", "))));
        filasC.push(filaResumen("Sistema de ventas", estado.sistema ? esc(SISTEMAS[estado.sistema]) : pendienteHtml()));
        if (hayMp()) {
          var destino = estado.mpDestino === "billetera" ? "Cae en la billetera de Mercado Pago" : estado.mpDestino === "banco" ? "Cae directo en un banco" : pendienteHtml();
          filasC.push(filaResumen("Mercado Pago", destino));
        }
        var ctas = cuentasCobros();
        filasC.push(filaResumen("Cuentas", ctas.length ? chips(ctas) : "Sin cuentas de cobro"));
        if (notaCob) {
          var notaC = hayMp()
            ? "La pregunta de Mercado Pago se activó porque marcaste Mercado Pago. La misma respuesta vale para QR, Point y Delivery."
            : "Sin Mercado Pago marcado, no hay pregunta que responder.";
          if (billeteraSoloPorPropinas()) notaC += " La billetera se activa para tus propinas de Mercado Pago.";
          notaCob.textContent = notaC;
        }
      }
      cob.innerHTML = filasC.join("");
    }
    var cambiarCobros = document.querySelector("[data-cambiar-cobros]");
    if (cambiarCobros) cambiarCobros.setAttribute("data-ir", hayMp() ? "4" : "3");
    var volverResumen = document.querySelector('[data-vista="7"] .acciones .boton--secundario');
    if (volverResumen) volverResumen.setAttribute("data-ir", esSolo ? "2" : "6");

    // Bancos
    var banc = document.querySelector("[data-resumen-bancos]");
    var notaBanc = document.querySelector("[data-nota-bancos]");
    if (banc) {
      var filasB = [];
      if (!estado.bancos.length) {
        filasB.push(filaResumen("Bancos", pendienteHtml()));
        if (notaBanc) notaBanc.textContent = "Salteaste este bloque: no se activan cuentas bancarias.";
      } else {
        estado.bancos.forEach(function (b) {
          if (b === "otro") {
            var nombreOtro = estado.otroBanco.trim() || "Otro banco";
            filasB.push(filaResumen("Otro banco", esc(nombreOtro) + " " + chips(["Sin importador previsto", "Cuenta bancaria"])));
          } else if (b === "galicia") {
            filasB.push(filaResumen("Banco Galicia", chips(["Importador previsto", "Cuenta bancaria"])));
          } else {
            filasB.push(filaResumen(BANCOS[b] ? BANCOS[b].nombre : b, chips(["Cuenta bancaria"])));
          }
        });
        if (notaBanc) {
          var conImportador = tiene(estado.bancos, "galicia");
          var sinImportador = estado.bancos.length > (conImportador ? 1 : 0);
          if (conImportador && sinImportador) notaBanc.textContent = "Los bancos se activan igual, tengan importador previsto o no.";
          else if (conImportador) notaBanc.textContent = "Banco Galicia se activa igual, tenga importador previsto o no.";
          else notaBanc.textContent = "Los bancos se activan igual, tengan importador previsto o no.";
        }
      }
      banc.innerHTML = filasB.join("");
    }

    // Propinas
    var prop = document.querySelector("[data-resumen-propinas]");
    var notaProp = document.querySelector("[data-nota-propinas]");
    if (prop) {
      var filasPr = [];
      if (estado.propinas !== "si" && estado.propinas !== "no") {
        filasPr.push(filaResumen("¿Recibís?", pendienteHtml()));
        if (notaProp) notaProp.textContent = "Pendiente: no se activan cuentas ni avisos de propinas.";
      } else if (estado.propinas === "no") {
        filasPr.push(filaResumen("¿Recibís?", "No, por ahora no"));
        if (notaProp) notaProp.textContent = "No se activan cuentas ni avisos de propinas.";
      } else {
        filasPr.push(filaResumen("¿Recibís?", "Sí, recibimos propinas"));
        var mediosPr = nombresPropinasMedios();
        filasPr.push(filaResumen("¿Por qué medio?", mediosPr.length ? esc(mediosPr.join(", ")) : pendienteHtml()));
        if (estado.propinasEfectivo === "si") filasPr.push(filaResumen("¿En efectivo?", "Sí, recibimos en efectivo"));
        else if (estado.propinasEfectivo === "no") filasPr.push(filaResumen("¿En efectivo?", "No recibimos en efectivo"));
        else filasPr.push(filaResumen("¿En efectivo?", pendienteHtml()));
        if (estado.propinasEfectivo === "si") {
          var textoCaja;
          if (estado.propinasCaja === "si") textoCaja = "Sí, quedan un rato en la caja. No se registran: al contar la caja te recordamos separarlas.";
          else if (estado.propinasCaja === "no") textoCaja = "No, se entregan aparte. No pasan por la caja ni por el libro.";
          else textoCaja = pendienteHtml();
          filasPr.push(filaResumen("¿Pasan por la caja?", textoCaja));
        }
        var informados = nombresPropinasInformados();
        if (informados.length) filasPr.push(filaResumen("Medios informados", esc(unir(informados)) + ": por ahora se informan, no se registran."));
        var cuentasPr = cuentasPropinas();
        if (cuentasPr.length) filasPr.push(filaResumen("Cuentas", chips(cuentasPr)));
        else if (!mediosPr.length && !estado.propinasEfectivo) filasPr.push(filaResumen("Cuentas", pendienteHtml()));
        else filasPr.push(filaResumen("Cuentas", "Sin cuentas de propinas"));
        if (notaProp) {
          var notasPr = [];
          if (tiene(estado.propinasMedios, "mercado-pago")) notasPr.push("Mercado Pago se registra en Propinas a distribuir y la billetera de Mercado Pago.");
          if (informados.length) notasPr.push(unir(informados) + ": por ahora se informan, no se registran.");
          if (estado.propinasEfectivo === "si") {
            notasPr.push("Las propinas en efectivo no se registran en el libro.");
          } else if (estado.propinasEfectivo === "no") {
            notasPr.push("No recibís propinas en efectivo.");
          }
          notaProp.textContent = notasPr.join(" ") || "Sin cuentas de propinas por ahora.";
        }
      }
      prop.innerHTML = filasPr.join("");
    }
  }

  // ===== Inicio =====

  function iniciales(nombre) {
    var partes = String(nombre || "").trim().split(/\s+/).filter(Boolean);
    if (!partes.length) return "TE";
    if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
    return (partes[0][0] + partes[1][0]).toUpperCase();
  }

  function pasosEmpresa() {
    var pasos = [];
    var nombreEmpresa = estado.empresa.trim() || "Tu empresa";
    var tipoTxt = estado.tipo ? TIPOS[estado.tipo] : "";
    var fiscalPend = fiscalPendiente();
    var cuentasCobro = cuentasCobros();
    var cuentasProp = cuentasPropinas();
    var hayAcreditar = cuentasCobro.some(function (c) { return c.indexOf("a acreditar") !== -1; });
    var tieneBilletera = cuentasCobro.indexOf("Billetera de Mercado Pago") !== -1 || cuentasProp.indexOf("Billetera de Mercado Pago") !== -1;
    var tieneCaja = cuentasCobro.indexOf("Efectivo en poder (caja)") !== -1;
    var tienePropinasDeber = cuentasProp.indexOf("Propinas a distribuir") !== -1;
    var bancosNombres = nombresBancos();

    // 1. Datos fiscales
    var descFiscal;
    if (fiscalPend) descFiscal = "Antes de cargar el primer día te pedimos la condición fiscal. Después completás tu CUIT y los datos que falten; mientras tanto, las cuentas de IVA quedan apagadas.";
    else if (estado.fiscal === "monotributo") descFiscal = "Completá tu CUIT y los datos que falten. La condición fiscal ya está elegida como Monotributo, sin cuentas de IVA.";
    else if (estado.fiscal === "responsable_inscripto") descFiscal = "Completá tu CUIT y los datos que falten. Las cuentas de IVA llegan más adelante.";
    else descFiscal = "Completá tu CUIT y los datos que falten. Quedaste como Exento, sin cuentas de IVA.";
    pasos.push({
      titulo: "Completá tus datos fiscales",
      chip: fiscalPend ? "Pendiente" : "Datos fiscales",
      chipClase: fiscalPend ? "chip--pendiente" : "",
      desc: descFiscal,
      acciones: [{
        texto: "Completar datos fiscales",
        clase: fiscalPend ? "boton--fuego" : "boton--secundario",
        msg: fiscalPend ? "En la app, primero se pide la condición fiscal pendiente; después se completan el CUIT y los datos que falten." : "En la app, Datos fiscales pide el CUIT y lo que falte."
      }]
    });

    // 2. Dónde acredita cada medio
    var necesitaMapa = !pasoCobrosPendiente() && (estado.mpDestino === "banco" || (estado.bancos.length > 1 && hayMedioAcreditaEnBanco()));
    if (necesitaMapa) {
      var descAcredita;
      if (estado.mpDestino === "banco") descAcredita = "Mercado Pago cae directo en un banco: elegí cuál y a qué cuenta acredita cada medio de cobro y delivery.";
      else descAcredita = "Tenés " + bancosNombres.length + " bancos (" + unir(bancosNombres) + "): definí a qué cuenta acredita cada medio de cobro y delivery.";
      pasos.push({
        titulo: "Elegí dónde acredita cada medio",
        chip: "Mapa de cobro",
        desc: descAcredita,
        acciones: [{ texto: "Asignar cuentas", clase: "boton--secundario", msg: "En la app, el mapa de cobro define a qué cuenta acredita cada medio." }]
      });
    }

    // 3. Stock inicial
    if (estado.tipo === "gastronomia" || estado.tipo === "comercio") {
      pasos.push({
        titulo: "Cargá tu stock inicial",
        chip: "Stock inicial",
        desc: "Cargá lo que tenés para vender o usar en " + tipoTxt.toLowerCase() + ". Si todavía no tenés el detalle, podés elegir «Cargar después» y completarlo más adelante.",
        acciones: [
          { texto: "Cargar stock", clase: "boton--secundario", msg: "En la app, Stock inicial carga lo que tenés para vender o usar." },
          { texto: "Cargar después", clase: "boton--texto", msg: "En la app, Stock inicial permite cargar después y te lo recuerda en Inicio." }
        ]
      });
    }

    // 4. Abrir primer día
    var saldos = [];
    if (tieneCaja) saldos.push("tu caja");
    if (estado.bancos.length) saldos.push(estado.bancos.length === 1 ? "tu banco" : "tus bancos");
    if (tieneBilletera) saldos.push("la billetera de Mercado Pago");
    if (hayAcreditar) saldos.push("lo que está por acreditar");
    if (tienePropinasDeber) saldos.push("las propinas que se deban al equipo");
    var descPrimerDia = (fiscalPend ? "Antes de cargar el primer día te pedimos la condición fiscal. " : "") +
      "Elegí desde qué fecha arrancás y cargá los saldos de " + (saldos.length ? unir(saldos) : "lo que tengas activo") + ". Con eso el libro empieza a moverse.";
    pasos.push({
      titulo: "Abrí tu primer día",
      chip: "Apertura",
      desc: descPrimerDia,
      acciones: [{
        texto: "Cargar primer día",
        clase: fiscalPend ? "boton--secundario" : "boton--fuego",
        msg: fiscalPend ? "En la app, primero se pide la condición fiscal; después Cargar primer día abre la apertura del libro." : "En la app, Cargar primer día abre el paso de apertura del libro."
      }]
    });

    // 5. Revisar cuentas
    var planClause;
    if (estado.fiscal === "monotributo" || estado.fiscal === "exento") planClause = "sin cuentas de IVA";
    else if (estado.fiscal === "responsable_inscripto") planClause = "con las cuentas de IVA más adelante";
    else if (fiscalPend) planClause = "con las cuentas de IVA apagadas hasta que definas la condición fiscal";
    else planClause = "con el plan de cuentas a ajustar";
    var descCuentas = nombreEmpresa + " arranca con el plan de " + (tipoTxt ? tipoTxt.toLowerCase() : "tu actividad") + ", " + planClause + ".";
    descCuentas += tienePersonal() ? " Tu espacio personal tiene sus propias cuentas: no se mezclan." : " No activaste finanzas personales: por ahora solo llevás el libro de tu empresa.";
    pasos.push({
      titulo: "Revisá tus cuentas",
      chip: "",
      desc: descCuentas,
      acciones: [{ texto: "Ver plan de cuentas", clase: "boton--secundario", msg: "En la app, Plan de cuentas muestra las cuentas activas de cada libro." }]
    });

    // 6. Sumar movimientos
    var descMov = [];
    if (estado.sistema === "fudo") descMov.push("Importá tus ventas de Fudo o una planilla, o cargá un movimiento a mano.");
    else if (estado.sistema === "cucina" || estado.sistema === "maxirest" || estado.sistema === "otro") descMov.push("Cargá tus ventas a mano o con una planilla; también podés importar una planilla o cargar un movimiento a mano.");
    else if (estado.sistema === "ninguno") descMov.push("Cargá tus ventas y movimientos a mano o importá una planilla.");
    else descMov.push("Podés importar una planilla o cargar un movimiento a mano.");
    if (tiene(estado.bancos, "galicia")) descMov.push("Banco Galicia queda preparado para cuando conectemos su importador.");
    if (tiene(estado.bancos, "otro")) descMov.push((estado.otroBanco.trim() || "Otro banco") + " se carga a mano o con planilla.");
    var otrosBancos = estado.bancos.filter(function (b) { return b !== "galicia" && b !== "otro"; });
    if (otrosBancos.length) descMov.push((otrosBancos.length === 1 ? "El otro banco se carga" : "Los otros bancos se cargan") + " a mano o con planilla.");
    if (hayMp()) descMov.push("Los reportes de Mercado Pago quedan preparados para cuando conectemos sus importadores.");
    if (!estado.bancos.length) descMov.push("No marcaste bancos: podés agregarlos más adelante.");
    var msgImportadores = "En la app, Importadores reúne " + (estado.sistema === "fudo" ? "Fudo, " : "") + "bancos y movimientos desde planilla.";
    pasos.push({
      titulo: "Sumá tus primeros movimientos",
      chip: "Importadores",
      desc: descMov.join(" "),
      acciones: [{ texto: "Abrir importadores", clase: "boton--secundario", msg: msgImportadores }]
    });

    // 7. Propinas
    if (estado.propinas === "si") {
      var descProp = [];
      descProp.push(estado.sistema === "fudo" ? "Revisamos las propinas que informa Fudo." : "Cargás las propinas a mano o con una planilla.");
      if (tiene(estado.propinasMedios, "mercado-pago")) descProp.push("Las de Mercado Pago se registran en Propinas a distribuir y la billetera de Mercado Pago.");
      var informados = nombresPropinasInformados();
      if (informados.length) descProp.push(unir(informados) + ": por ahora se informan, no se registran.");
      if (estado.propinasEfectivo === "si") {
        if (estado.propinasCaja === "si") descProp.push("Las propinas en efectivo no se registran en el libro: aunque queden un rato en la caja, al contar la caja te recordamos separarlas.");
        else if (estado.propinasCaja === "no") descProp.push("Las propinas en efectivo no se registran en el libro: se entregan aparte y no pasan por la caja.");
        else descProp.push("Las propinas en efectivo no se registran en el libro: se cuentan aparte en el arqueo.");
      } else if (estado.propinasEfectivo === "no") {
        descProp.push("No recibís propinas en efectivo.");
      }
      if (!estado.propinasMedios.length) descProp.push("Pendiente: elegí por qué medios recibís propinas además del efectivo.");
      if (!estado.propinasEfectivo) descProp.push("Pendiente: contestá si recibís propinas en efectivo.");
      else if (estado.propinasEfectivo === "si" && !estado.propinasCaja) descProp.push("Pendiente: contestá si las propinas en efectivo pasan por la caja.");
      var propinasPendientes = propinasIncompletas();
      pasos.push({
        titulo: "Prepará tus propinas",
        chip: propinasPendientes ? "Pendiente" : "Activadas",
        chipClase: propinasPendientes ? "chip--pendiente" : "",
        desc: descProp.join(" "),
        acciones: [{ texto: "Ver propinas", clase: "boton--secundario", msg: "En la app, Configuración › Propinas muestra el estado y lo que cambia." }]
      });
    } else if (!estado.propinas) {
      pasos.push({
        titulo: "Completá tus propinas",
        chip: "Pendiente",
        chipClase: "chip--pendiente",
        desc: "Todavía no contestaste si recibís propinas. En una empresa nueva hay que responder Sí o No.",
        acciones: [{ texto: "Completar propinas", clase: "boton--secundario", msg: "En la app, Configuración › Propinas permite responder si recibís propinas." }]
      });
    }
    // Si respondió «No, por ahora no», no se agrega paso de propinas.

    return pasos;
  }

  function pasosPersonales() {
    var cuentas = nombresCuentasPersonales();
    var desc1 = cuentas.length ? "Tu libro personal arranca con: " + unir(cuentas) + "." : "Pendiente: elegí qué usás en lo personal desde «Cambiar» en el resumen.";
    if (tiene(estado.cuentasPersonales, "tarjetas")) desc1 += " Las tarjetas de crédito se registran como deuda, no como dinero disponible.";
    return [
      {
        titulo: "Revisá tus cuentas personales",
        chip: cuentas.length ? "Libro personal" : "Pendiente",
        chipClase: cuentas.length ? "" : "chip--pendiente",
        desc: desc1,
        acciones: [{ texto: "Ver plan de cuentas", clase: "boton--secundario", msg: "En la app, Plan de cuentas muestra las cuentas activas de tu libro personal." }]
      },
      {
        titulo: "Cargá tus primeros movimientos",
        chip: "Importadores",
        desc: "Podés importar una planilla o cargar un movimiento a mano en tu libro personal. No se mezcla con ninguna cuenta de empresa.",
        acciones: [{ texto: "Abrir importadores", clase: "boton--secundario", msg: "En la app, Importadores permite cargar movimientos desde una planilla en tu libro personal." }]
      }
    ];
  }

  function pasoHtml(paso, indice) {
    var num = (indice + 1 < 10 ? "0" : "") + (indice + 1);
    var chipHtml = paso.chip ? '<span class="chip' + (paso.chipClase ? " " + paso.chipClase : "") + '">' + esc(paso.chip) + "</span>" : "";
    var acciones = (paso.acciones || []).map(function (a) { return botonHtml(a.texto, a.clase, a.msg); }).join("");
    return '<li class="paso-item"><span class="paso-num">' + num + '</span><div class="paso-cont"><div class="paso-cab"><strong>' + esc(paso.titulo) + "</strong>" + chipHtml + '</div><p class="paso-desc">' + esc(paso.desc) + '</p><div class="paso-acciones">' + acciones + "</div></div></li>";
  }

  function renderInicio() {
    var esSolo = estado.soloPersonal;
    var nombreEmpresa = estado.empresa.trim() || "Tu empresa";
    var sidebar = document.getElementById("inicio-sidebar");
    var select = document.getElementById("selector-empresa");
    var selNombre = document.getElementById("selector-nombre");
    var selSub = document.getElementById("selector-sub");
    var logo = document.getElementById("empresa-logo");
    var nav = document.getElementById("menu-inicio");
    var btnMenu = document.querySelector(".menu-boton");

    if (sidebar) sidebar.setAttribute("aria-label", esSolo ? "Espacio personal" : "Menú de " + nombreEmpresa);
    if (select) select.setAttribute("aria-label", esSolo ? "Espacio personal" : "Empresa activa: " + nombreEmpresa);
    if (selNombre) selNombre.textContent = esSolo ? "Mis finanzas personales" : nombreEmpresa;
    if (selSub) selSub.textContent = esSolo ? "Sin empresa" : "Empresa activa";
    if (logo) logo.textContent = esSolo ? "MF" : iniciales(nombreEmpresa);
    if (nav) {
      nav.hidden = esSolo;
      nav.setAttribute("aria-label", "Menú de " + nombreEmpresa);
    }
    if (btnMenu) btnMenu.hidden = esSolo;
    todos("[data-solo-fudo]").forEach(function (li) {
      li.hidden = esSolo || estado.sistema !== "fudo";
    });

    var migaja = document.getElementById("inicio-migaja");
    if (migaja) migaja.textContent = esSolo ? "Inicio · Tus finanzas" : "Inicio · " + nombreEmpresa;
    var h2 = document.getElementById("t-8");
    if (h2) h2.textContent = esSolo ? "Tu espacio personal está listo para arrancar" : "Tu libro está listo para arrancar";
    var bajada = document.getElementById("inicio-bajada");
    if (bajada) {
      if (esSolo) {
        bajada.textContent = "Elegiste solo tus finanzas personales. No hay libro de negocio ni cobros, bancos o propinas que configurar. Estos son los primeros pasos según lo que contestaste.";
      } else {
        var armados = ["tu empresa"];
        if (tienePersonal()) armados.push("tu espacio personal");
        if (hayDatosCobros()) armados.push("tus cobros");
        if (estado.bancos.length) armados.push("tus bancos");
        if (estado.propinas === "si") armados.push("tus propinas");
        bajada.textContent = "Armamos " + unir(armados, " y también ") + ". Estos son los primeros pasos según lo que contestaste.";
      }
    }
    var bajadaPasos = document.getElementById("inicio-bajada-pasos");
    if (bajadaPasos) {
      if (!esSolo && fiscalPendiente()) bajadaPasos.textContent = "La condición fiscal se elige antes de abrir tu primer día. Después podés hacer los demás pasos en el orden que quieras; la app te los recuerda hasta que estén listos.";
      else bajadaPasos.textContent = "Podés hacerlos en el orden que quieras. La app te los recuerda hasta que estén listos.";
    }

    var chipsCont = document.getElementById("inicio-chips");
    if (chipsCont) {
      var arr = [];
      if (esSolo) {
        arr.push(chip("Solo finanzas personales"));
        arr.push(chip("Libro personal"));
      } else {
        if (fiscalPendiente()) arr.push(chip("Fiscal pendiente", "chip--pendiente"));
        else if (estado.fiscal === "monotributo") arr.push(chip("Monotributo · sin IVA"));
        else if (estado.fiscal === "responsable_inscripto") arr.push(chip("Responsable inscripto · IVA llega más adelante"));
        else if (estado.fiscal === "exento") arr.push(chip("Exento · sin cuentas de IVA"));
        if (pasoCobrosPendiente()) {
          arr.push(chip("Cobros pendientes", "chip--pendiente"));
        } else {
          var mpPartes = [];
          var qr = tiene(estado.cobros, "mp-qr") || tiene(estado.cobros, "mp-point");
          if (qr) mpPartes.push("Mercado Pago QR y Point");
          if (tiene(estado.delivery, "mp-delivery")) mpPartes.push("Mercado Pago Delivery");
          if (mpPartes.length) arr.push(chip(mpPartes.join(" · ")));
          if (estado.sistema) arr.push(chip("Sistema: " + SISTEMAS[estado.sistema]));
        }
        if (estado.bancos.length) arr.push(chip(estado.bancos.length === 1 ? "1 banco activo" : estado.bancos.length + " bancos activos"));
        else arr.push(chip("Bancos pendientes", "chip--pendiente"));
        if (estado.propinas === "si") {
          if (propinasIncompletas()) arr.push(chip("Propinas pendientes", "chip--pendiente"));
          else arr.push(chip("Propinas activas"));
        } else if (estado.propinas === "no") arr.push(chip("Sin propinas"));
        else arr.push(chip("Propinas pendientes", "chip--pendiente"));
        if (tienePersonal()) arr.push(chip("Libro personal activo"));
      }
      chipsCont.innerHTML = arr.join("");
    }

    var pasos = esSolo ? pasosPersonales() : pasosEmpresa();
    var pasosCont = document.getElementById("inicio-pasos");
    if (pasosCont) pasosCont.innerHTML = pasos.map(pasoHtml).join("");

    // Lo que quedó activo
    var persTexto = document.getElementById("inicio-personal-texto");
    var persChips = document.getElementById("inicio-personal-chips");
    if (tienePersonal()) {
      var txtP = esSolo ? "Solo tus finanzas personales, en un libro aparte con su propio plan de cuentas." : "Libro aparte con su propio plan de cuentas.";
      if (tiene(estado.cuentasPersonales, "tarjetas")) txtP += " Las tarjetas de crédito se registran como deuda, no como dinero disponible.";
      if (!estado.cuentasPersonales.length) txtP += " Pendiente: elegí qué usás en lo personal.";
      if (persTexto) persTexto.textContent = txtP;
      var cp = nombresCuentasPersonales();
      if (persChips) persChips.innerHTML = cp.length ? cp.map(function (x) { return chip(x); }).join("") : chip("Pendiente", "chip--pendiente");
    } else {
      if (persTexto) persTexto.textContent = "No llevás finanzas personales por ahora. Lo podés activar cuando quieras.";
      if (persChips) persChips.innerHTML = chip("No activado");
    }

    var bloqueEmpresa = document.querySelector('[data-inicio-bloque="empresa"]');
    if (bloqueEmpresa) bloqueEmpresa.hidden = esSolo;
    if (!esSolo) {
      var empTitulo = document.getElementById("inicio-empresa-titulo");
      if (empTitulo) empTitulo.textContent = nombreEmpresa;
      var empResumen = document.getElementById("inicio-empresa-resumen");
      if (empResumen) {
        var act = estado.tipo ? esc(TIPOS[estado.tipo]) : pendienteHtml();
        var fis = fiscalPendiente() ? pendienteHtml() : esc(FISCALES[estado.fiscal]);
        var iva = (estado.fiscal === "monotributo" || estado.fiscal === "exento") ? "sin cuentas de IVA" : estado.fiscal === "responsable_inscripto" ? "las cuentas de IVA llegan más adelante" : "cuentas de IVA apagadas";
        var resumenEmp = act + " · " + fis + " · " + iva + ".";
        if (fiscalPendiente()) resumenEmp += " La condición fiscal se pide antes de cargar el primer día.";
        empResumen.innerHTML = resumenEmp;
      }
      var empLista = document.getElementById("inicio-empresa-lista");
      if (empLista) {
        var li = [];
        if (pasoCobrosPendiente()) li.push('<li><span class="pendiente">Cobros: Pendiente</span></li>');
        else {
          var partesC = [];
          var nc = nombresCobros();
          var nd = nombresDelivery();
          if (nc.length) partesC.push(esc(nc.join(", ")));
          if (nd.length) partesC.push(esc(nd.join(", ")));
          var txtC = partesC.length ? partesC.join(" · ") : '<span class="pendiente">Medios pendientes</span>';
          var txtSis = estado.sistema ? " · Sistema: " + esc(SISTEMAS[estado.sistema]) : ' · <span class="pendiente">Sistema pendiente</span>';
          li.push("<li>Cobros: " + txtC + txtSis + "</li>");
        }
        if (!estado.bancos.length) li.push('<li><span class="pendiente">Bancos: Pendiente</span></li>');
        else {
          estado.bancos.forEach(function (b) {
            if (b === "galicia") li.push('<li>Banco Galicia <small>importador previsto</small></li>');
            else if (b === "otro") li.push("<li>" + esc(estado.otroBanco.trim() || "Otro banco") + " <small>Otro banco, sin importador previsto</small></li>");
            else li.push("<li>" + esc(BANCOS[b] ? BANCOS[b].nombre : b) + "</li>");
          });
        }
        if (estado.propinas === "si") {
          var pp = [];
          pp.push(nombresPropinasMedios().length ? unir(nombresPropinasMedios()) : "medios pendientes");
          if (estado.propinasEfectivo === "si") {
            if (estado.propinasCaja === "si") pp.push("efectivo aparte: quedan un rato en la caja");
            else if (estado.propinasCaja === "no") pp.push("efectivo aparte: se entregan aparte");
            else pp.push("efectivo aparte");
          } else if (estado.propinasEfectivo === "no") pp.push("sin efectivo");
          else pp.push("efectivo pendiente");
          if (propinasIncompletas()) li.push('<li><span class="pendiente">Propinas: Pendiente</span> <small>' + esc(pp.join(" · ")) + "</small></li>");
          else li.push("<li>Propinas activas: " + esc(pp.join(" · ")) + "</li>");
        } else if (estado.propinas === "no") {
          li.push("<li>No recibís propinas por ahora.</li>");
        } else {
          li.push('<li><span class="pendiente">Propinas: Pendiente</span></li>');
        }
        empLista.innerHTML = li.join("");
      }
      var ctasCont = document.getElementById("inicio-empresa-cuentas");
      if (ctasCont) {
        var ce = cuentasEmpresa();
        if (ce.length) ctasCont.innerHTML = ce.map(function (x) { return chip(x); }).join("");
        else if (pasoCobrosPendiente() || (!estado.propinas)) ctasCont.innerHTML = chip("Cuentas pendientes", "chip--pendiente");
        else ctasCont.innerHTML = "";
      }
      var contDesp = document.getElementById("inicio-para-despues");
      var listaDesp = document.getElementById("inicio-para-despues-lista");
      var desp = [];
      if (hayMp()) desp.push('<li class="proximo">Importar reportes de Mercado Pago <small>Llega con los importadores de billeteras.</small></li>');
      if (tiene(estado.bancos, "galicia")) desp.push('<li class="proximo">Importar extractos de Banco Galicia <small>Importador previsto; llega más adelante.</small></li>');
      if (contDesp) contDesp.hidden = !desp.length;
      if (listaDesp) listaDesp.innerHTML = desp.join("");
    } else {
      var contDespSolo = document.getElementById("inicio-para-despues");
      if (contDespSolo) contDespSolo.hidden = true;
    }
  }

  function renderTodo() {
    sincronizarFormularios();
    actualizarVisibilidades();
    var volverBancos = document.querySelector("[data-volver-bancos]");
    if (volverBancos) volverBancos.setAttribute("data-ir", hayMp() ? "4" : "3");
    actualizarRails();
    renderResumen();
    renderInicio();
  }

  // ===== Subpestañas =====

  function activarSubtab(boton) {
    var vista = boton.closest(".vista");
    var cont = boton.closest(".subtabs");
    if (!vista || !cont) return;
    var id = boton.getAttribute("data-sub");
    var tabs = todos(".subtab[data-sub]", cont).filter(function (t) { return !t.hidden; });
    tabs.forEach(function (b) {
      var sel = b === boton;
      b.setAttribute("aria-selected", sel ? "true" : "false");
      b.tabIndex = sel ? 0 : -1;
    });
    todos("[data-sub-panel]", vista).forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-sub-panel") !== id;
    });
  }

  function filtrarBancos(vista, texto) {
    var consulta = normalizar(texto.trim());
    var lista = vista.querySelector("[data-bancos]");
    if (!lista) return;
    todos(".opcion", lista).forEach(function (opcion) {
      var fijo = opcion.hasAttribute("data-fijo");
      var nombre = normalizar(opcion.getAttribute("data-nombre") || "");
      opcion.hidden = !fijo && consulta !== "" && nombre.indexOf(consulta) === -1;
    });
  }

  // ===== Navegación =====

  function irA(n, opciones) {
    n = String(n);
    if (!NOTAS[n]) n = "1";
    var opts = opciones || {};
    if (opts.preset) cargarPreset(n);
    vistaActual = n;

    renderTodo();

    todos(".vista").forEach(function (v) {
      v.hidden = v.getAttribute("data-vista") !== n;
    });
    todos('.recorrido-maqueta button[data-ir]').forEach(function (b) {
      if (b.getAttribute("data-ir") === n) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });

    var etiqueta = document.getElementById("nota-etiqueta");
    if (etiqueta) etiqueta.textContent = "Nota de maqueta · Estado " + n;
    var nota = document.getElementById("nota-estado");
    if (nota) nota.textContent = NOTAS[n];

    if (!opts.sinHash) {
      var destino = location.pathname + location.search + "#" + n;
      try {
        if (opts.push) history.pushState(null, "", destino);
        else history.replaceState(null, "", destino);
      } catch (e) {
        try { location.hash = n; } catch (e2) {}
      }
    }
    if (!opts.sinScroll) window.scrollTo(0, 0);
    document.body.setAttribute("data-vista-actual", n);
  }

  // ===== Eventos =====

  function init() {
    document.documentElement.setAttribute("data-theme", temaInicial());
    var botonTema = document.querySelector(".tema");
    pintarTema(botonTema);
    if (botonTema) botonTema.addEventListener("click", alternarTema);

    document.addEventListener("click", function (evento) {
      var subtab = evento.target.closest(".subtab[data-sub]");
      if (subtab) {
        activarSubtab(subtab);
        return;
      }
      var enApp = evento.target.closest("[data-en-app]");
      if (enApp) {
        avisar(enApp.getAttribute("data-en-app"));
        var menu = document.getElementById("menu-inicio");
        var btnMenu = document.querySelector(".menu-boton");
        if (menu && btnMenu && window.matchMedia("(max-width: 920px)").matches) {
          menu.removeAttribute("data-abierto");
          btnMenu.setAttribute("aria-expanded", "false");
        }
        return;
      }
      var ir = evento.target.closest("[data-ir]");
      if (ir) {
        evento.preventDefault();
        var destino = ir.getAttribute("data-ir");
        var saltear = ir.getAttribute("data-saltear");
        if (saltear) {
          limpiarPaso(parseInt(saltear, 10));
          renderTodo();
        }
        var esRecorrido = !!ir.closest(".recorrido-maqueta");
        irA(destino, { push: true, preset: esRecorrido });
        return;
      }
    });

    document.addEventListener("keydown", function (evento) {
      var subtab = evento.target.closest && evento.target.closest(".subtab[data-sub]");
      if (subtab && (evento.key === "ArrowRight" || evento.key === "ArrowLeft")) {
        var cont = subtab.closest(".subtabs");
        var lista = todos(".subtab[data-sub]", cont).filter(function (t) { return !t.hidden; });
        var indice = lista.indexOf(subtab);
        if (indice === -1 || lista.length < 2) return;
        var siguiente = evento.key === "ArrowRight" ? (indice + 1) % lista.length : (indice - 1 + lista.length) % lista.length;
        evento.preventDefault();
        activarSubtab(lista[siguiente]);
        lista[siguiente].focus();
      }
      if (evento.key === "Escape") {
        var menuAbierto = document.getElementById("menu-inicio");
        var btn = document.querySelector(".menu-boton");
        if (menuAbierto && btn && menuAbierto.getAttribute("data-abierto") === "true") {
          menuAbierto.removeAttribute("data-abierto");
          btn.setAttribute("aria-expanded", "false");
          btn.focus();
        }
      }
    });

    document.addEventListener("change", function (evento) {
      var input = evento.target;
      var vista = input.closest && input.closest(".vista");
      if (!vista) return;

      if (input.id === "personal-1") {
        estado.personal = input.checked;
        if (!input.checked) estado.cuentasPersonales = [];
      } else if (input.name === "personal-cuenta-1") {
        alternar(estado.cuentasPersonales, input.value, input.checked);
      } else if (input.id === "solo-personal-2") {
        estado.soloPersonal = input.checked;
        if (input.checked) {
          estado.personal = true;
          estado.empresa = ""; estado.origen = ""; estado.tipo = ""; estado.fiscal = "";
          estado.cobros = []; estado.delivery = []; estado.sistema = ""; estado.mpDestino = "";
          estado.bancos = []; estado.otroBanco = "";
          estado.propinas = ""; estado.propinasMedios = []; estado.propinasEfectivo = ""; estado.propinasCaja = "";
        }
      } else if (input.name === "origen-2") {
        estado.origen = input.value;
        if (estado.origen === "sociedad" && estado.fiscal === "monotributo") estado.fiscal = "";
      } else if (input.name === "tipo-2") {
        estado.tipo = input.value;
      } else if (input.name === "fiscal-2") {
        estado.fiscal = input.value;
      } else if (input.name.indexOf("cobro-") === 0) {
        alternar(estado.cobros, input.value, input.checked);
        if (!hayMp()) estado.mpDestino = "";
      } else if (input.name.indexOf("delivery-") === 0) {
        alternar(estado.delivery, input.value, input.checked);
        if (!hayMp()) estado.mpDestino = "";
      } else if (input.name.indexOf("sistema-") === 0) {
        estado.sistema = input.value;
      } else if (input.name.indexOf("mp-destino-") === 0) {
        estado.mpDestino = input.value;
      } else if (input.name === "banco-5") {
        alternar(estado.bancos, input.value, input.checked);
      } else if (input.name === "propinas-6") {
        estado.propinas = input.value;
        if (estado.propinas !== "si") {
          estado.propinasMedios = []; estado.propinasEfectivo = ""; estado.propinasCaja = "";
        }
      } else if (input.name === "propinas-medio-6") {
        alternar(estado.propinasMedios, input.value, input.checked);
      } else if (input.name === "propinas-efectivo-6") {
        estado.propinasEfectivo = input.value;
        if (estado.propinasEfectivo !== "si") estado.propinasCaja = "";
      } else if (input.name === "propinas-caja-6") {
        estado.propinasCaja = input.value;
      }
      renderTodo();
    });

    document.addEventListener("input", function (evento) {
      var input = evento.target;
      if (!input.matches) return;
      if (input.matches("[data-buscar-banco]")) {
        filtrarBancos(input.closest(".vista"), input.value);
        return;
      }
      if (input.id === "nombre-1") { estado.nombre = input.value; renderTodo(); return; }
      if (input.id === "empresa-2") { estado.empresa = input.value; renderTodo(); return; }
      if (input.id === "otro-banco-5") { estado.otroBanco = input.value; renderTodo(); }
    });

    var botonMenu = document.querySelector(".menu-boton");
    var menuInicio = document.getElementById("menu-inicio");
    if (botonMenu && menuInicio) {
      botonMenu.addEventListener("click", function () {
        var abierto = menuInicio.getAttribute("data-abierto") === "true";
        if (abierto) {
          menuInicio.removeAttribute("data-abierto");
          botonMenu.setAttribute("aria-expanded", "false");
        } else {
          menuInicio.setAttribute("data-abierto", "true");
          botonMenu.setAttribute("aria-expanded", "true");
        }
      });
    }

    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual && NOTAS[h]) irA(h, { sinHash: true });
    });
    window.addEventListener("popstate", function () {
      var h = (location.hash || "").replace(/^#/, "");
      if (h && h !== vistaActual && NOTAS[h]) irA(h, { sinHash: true });
    });

    var inicial = (location.hash || "").replace(/^#/, "");
    if (!NOTAS[inicial]) inicial = "1";
    irA(inicial, { sinHash: true, preset: true });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
