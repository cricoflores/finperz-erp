// Maqueta · ficha #509: caja local, caja administración y plata de los socios.
// Estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  // Menú real de apps/web/app/menu-catalogo.ts con Movimientos financieros varios habilitado (#509).
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { tipo: "item", clave: "inicio", etiqueta: "Inicio", icono: "inicio", vista: "1" },
      { tipo: "item", clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja", vista: "5" }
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
      { tipo: "item", clave: "clientes", etiqueta: "Clientes", icono: "clientes", vista: "lista-clientes" },
      { tipo: "item", clave: "proveedores", etiqueta: "Proveedores", icono: "proveedores", vista: "lista-proveedores" },
      { tipo: "item", etiqueta: "Compras", icono: "compras", proximo: true },
      { tipo: "item", etiqueta: "Arqueos de caja", icono: "arqueos", nota: "El arqueo de caja se ve en la maqueta de la ficha #238." },
      { tipo: "item", clave: "varios", etiqueta: "Movimientos financieros varios", icono: "varios", vista: "6" }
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
      { tipo: "item", etiqueta: "Libro diario", icono: "movimientos", nota: "El libro diario se ve en la app real." },
      { tipo: "item", etiqueta: "Libro mayor", icono: "mayor", nota: "El libro mayor se ve en la app real." },
      { tipo: "item", etiqueta: "Resultado", icono: "resultado", nota: "El resultado se ve en la app real." },
      { tipo: "item", clave: "cierre", etiqueta: "Cierre del mes", icono: "cierre", vista: "13" }
    ] },
    { id: "importadores", titulo: "Importadores", descripcion: "Subir un archivo a mano", nodos: [
      { tipo: "grupo", id: "puntos-venta", etiqueta: "Puntos de venta", icono: "importar", hijos: [
        { tipo: "item", etiqueta: "Fudo", nota: "La importación de Fudo se ve en la maqueta de la ficha #333." }
      ] },
      { tipo: "item", etiqueta: "Movimientos desde planilla", icono: "importar", nota: "La importación desde planilla se ve en su maqueta." },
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
      { tipo: "item", etiqueta: "Configuración de Fudo", icono: "medios", nota: "Configuración de Fudo se ve en la maqueta de la ficha #334." },
      { tipo: "item", etiqueta: "Propinas", icono: "propinas", nota: "Propinas se ve en su maqueta de la ficha #386." },
      { tipo: "item", etiqueta: "Plan de cuentas", icono: "cuentas", nota: "El plan de cuentas se ve en su maqueta." },
      { tipo: "item", etiqueta: "Sucursales y turnos", icono: "sucursales", nota: "Sucursales y turnos se ve en su maqueta." },
      { tipo: "item", etiqueta: "Inicio del libro", icono: "calendario", nota: "Inicio del libro se ve en la maqueta de la ficha #329." },
      { tipo: "item", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú se ve en la app real." },
      { tipo: "item", etiqueta: "Reiniciar la empresa", icono: "reiniciar", nota: "Reiniciar la empresa se ve en la app real." }
    ] }
  ];
  var abiertos = { "puntos-venta": true };

  // ---------- Datos inventados (noviembre de 2026, Café Ejemplo) ----------
  // Importes en centavos. En una cuenta: + sube la deuda, − la baja. En una caja: + entra, − sale.
  function datosIniciales() {
    return {
      clientes: [
        { id: "coworking", nombre: "Coworking Ejemplo", contacto: "admin@coworking.ejemplo", cod: "1.1.03.01.001", mov: [
          { fecha: "12/11/2026", tipo: "Venta a cuenta", detalle: "Consumo de noviembre", importe: 8400000 },
          { fecha: "20/11/2026", tipo: "Cobro", detalle: "Mercado Pago", importe: -3000000 },
          { fecha: "24/11/2026", tipo: "Venta a cuenta", detalle: "Catering de reunión", importe: 4640000 }
        ] },
        { id: "inmobiliaria", nombre: "Inmobiliaria Ejemplo", contacto: "pagos@inmobiliaria.ejemplo", cod: "1.1.03.01.002", mov: [
          { fecha: "18/11/2026", tipo: "Venta a cuenta", detalle: "Desayunos para reuniones", importe: 4200000 }
        ] }
      ],
      proveedores: [
        { id: "distribuidora", nombre: "Distribuidora Sur", contacto: "Bebidas", cod: "2.1.01.01.001", mov: [
          { fecha: "18/11/2026", tipo: "Compra", detalle: "Bebidas, sin pagar", importe: 12870000 }
        ] },
        { id: "lacteos", nombre: "Lácteos Inventados", contacto: "Leche y crema", cod: "2.1.01.01.002", mov: [
          { fecha: "12/11/2026", tipo: "Compra", detalle: "Leche y crema, sin pagar", importe: 6440000 },
          { fecha: "21/11/2026", tipo: "Pago", detalle: "Caja local · vino de Fudo", importe: -2000000 }
        ] },
        { id: "limpieza", nombre: "Limpieza Ejemplo", contacto: "Artículos de limpieza", cod: "2.1.01.01.003", mov: [
          { fecha: "10/11/2026", tipo: "Compra", detalle: "Artículos de limpieza, sin pagar", importe: 3680000 },
          { fecha: "13/11/2026", tipo: "Pago", detalle: "Caja administración", importe: -3680000 }
        ] },
        { id: "tostadero", nombre: "Tostadero Ejemplo", contacto: "Café en grano", cod: "2.1.01.01.004", mov: [
          { fecha: "08/11/2026", tipo: "Compra", detalle: "Café en grano, sin pagar", importe: 15000000 },
          { fecha: "15/11/2026", tipo: "Pago", detalle: "Banco Norte", importe: -15000000 },
          { fecha: "24/11/2026", tipo: "Compra", detalle: "Café en grano, sin pagar", importe: 9360000 }
        ] }
      ]
    };
  }
  // Movimientos de efectivo que ya vinieron de Fudo y esperan en la Bandeja.
  function pendientesIniciales() {
    return [
      { id: "p1", fecha: "25/11/2026", texto: "Cobro Coworking", importe: 4640000, nombra: "coworking" },
      { id: "p2", fecha: "27/11/2026", texto: "Pago Distribuidora Sur", importe: -2870000, nombra: "distribuidora" },
      { id: "p3", fecha: "28/11/2026", texto: "Retiro para administración", importe: -6000000 },
      { id: "p4", fecha: "29/11/2026", texto: "Cambio que trajo administración", importe: 1500000 }
    ];
  }
  var GASTOS = [
    { id: "mantenimiento", cod: "5.3.04", nombre: "Mantenimiento y limpieza" },
    { id: "internet", cod: "5.3.03", nombre: "Gas, agua e internet" },
    { id: "varios", cod: "5.3.07", nombre: "Gastos varios" }
  ];
  var LOCAL = "1.1.01.01 Caja local";
  var ADMIN = "1.1.01.07 Caja administración";
  var TEXTOS = {
    proveedores: {
      plural: "Proveedores", min: "proveedores", etiqueta: "Proveedor", saldo: "Le debés", saldoMin: "Le debés",
      accion: "Registrar pago", cosa: "pago", Cosa: "Pago", otra: "Compra o servicio sin pagar",
      movs: "Compras, servicios y pagos", importe: "Importe que le pagás", medio: "¿De dónde salió el pago?",
      queda: "Queda por pagar", regla: "Baja la deuda. No se cuenta otra vez como gasto.",
      enFudo: "Cargá el pago en Fudo como salida de caja.", cargado: "salida", yaEsta: "Si ya lo confirmaste como gasto, no lo cargues de nuevo en Fudo.", baja: "lo que le debés"
    },
    clientes: {
      plural: "Clientes", min: "clientes", etiqueta: "Cliente", saldo: "Te debe", saldoMin: "Te debe",
      accion: "Registrar cobro", cosa: "cobro", Cosa: "Cobro", otra: "Venta a cuenta",
      movs: "Ventas a cuenta y cobros", importe: "Importe que te paga", medio: "¿Dónde entró el cobro?",
      queda: "Queda por cobrar", regla: "Baja la deuda. No se cuenta otra vez como venta.",
      enFudo: "Cargá el cobro en Fudo como entrada de caja.", cargado: "entrada", yaEsta: "Si ya lo confirmaste como venta, no lo cargues de nuevo en Fudo.", baja: "lo que te debe"
    }
  };
  var MEDIOS = [
    { v: "local", nombre: "Caja local", detalle: "La caja que llevás en Fudo", icono: "caja" },
    { v: "admin", nombre: "Caja administración", detalle: "El efectivo que manejás fuera de Fudo", icono: "billetera" },
    { v: "banco", nombre: "Banco", detalle: "Banco Norte, cuenta corriente", icono: "banco" },
    { v: "mp", nombre: "Mercado Pago", detalle: "Mercado Pago disponible", icono: "medios" }
  ];

  var vistaActual = "1";
  var relojNota = null;
  var DATOS, S;

  // ---------- Utilidades ----------
  function todos(selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); }
  function esc(texto) {
    return String(texto == null ? "" : texto).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function icono(nombre, clase) {
    if (!nombre) return "";
    return '<svg class="' + (clase || "ico") + '" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + esc(nombre) + '"/></svg>';
  }
  function fmt(centavos) {
    var negativo = centavos < 0;
    var n = Math.abs(Math.round(centavos));
    var entero = Math.floor(n / 100);
    var dec = n % 100;
    var s = String(entero).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    return (negativo ? "−\u00a0" : "") + "$\u00a0" + s + "," + (dec < 10 ? "0" : "") + dec;
  }
  function parsearImporte(texto) {
    var limpio = String(texto || "").replace(/\s/g, "").replace(/\$/g, "");
    if (!limpio) return 0;
    if (limpio.indexOf(",") !== -1) limpio = limpio.replace(/\./g, "").replace(",", ".");
    else if (/^\d{1,3}(\.\d{3})+$/.test(limpio)) limpio = limpio.replace(/\./g, "");
    var n = parseFloat(limpio);
    if (!isFinite(n) || n < 0) return 0;
    return Math.round(n * 100);
  }
  function nota(texto) {
    var n = document.getElementById("nota-maqueta");
    if (!n) return;
    n.textContent = texto || "";
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 6000);
  }
  function dia(f) { return f.split("/").reverse().join(""); }
  function porFecha(a, b) { return dia(a.fecha) < dia(b.fecha) ? -1 : dia(a.fecha) > dia(b.fecha) ? 1 : 0; }
  function corta(f) { return f.slice(0, 5); }
  function fechaValida(f) { return /^(0[1-9]|[12]\d|30)\/11\/2026$/.test(f); }
  function suma(lista) { return lista.reduce(function (s, m) { return s + m.importe; }, 0); }
  function saldoDe(ent) { return suma(ent.mov); }
  function entidad(lado, id) { return DATOS[lado].filter(function (e) { return e.id === id; })[0]; }
  function pendientes() { return S.pend.filter(function (p) { return !p.resuelto; }); }
  function pendiente(id) { return S.pend.filter(function (p) { return p.id === id; })[0]; }
  function el(id) { return document.getElementById(id); }
  function elegido(nombre) {
    var r = document.querySelector('input[name="' + nombre + '"]:checked');
    return r ? r.value : "";
  }

  // Saldo de la caja administración al terminar cada día con movimientos.
  function diasAdmin(extra) {
    var total = 0, dias = [];
    S.admin.concat(extra ? [extra] : []).sort(porFecha).forEach(function (m) {
      total += m.importe;
      if (dias.length && dias[dias.length - 1].fecha === m.fecha) dias[dias.length - 1].saldo = total;
      else dias.push({ fecha: m.fecha, saldo: total });
    });
    return dias;
  }
  function diaMasBajo(extra) {
    return diasAdmin(extra).reduce(function (min, d) { return !min || d.saldo < min.saldo ? d : min; }, null);
  }
  function avisoAdmin(extra) {
    var bajo = diaMasBajo(extra);
    if (!bajo || bajo.saldo >= 0) return "";
    return aviso("malo", "La caja administración queda en " + fmt(bajo.saldo) + " el " + corta(bajo.fecha),
      "No había tanta plata ese día. Podés anotarlo igual, pero noviembre no se cierra hasta que anotes de dónde salió.");
  }

  // ---------- Lo que cambia al anotar ----------
  function anotarEnFicha(lado, id, fecha, detalle, importe) {
    var ent = entidad(lado, id);
    ent.mov.push({ fecha: fecha, tipo: TEXTOS[lado].Cosa, detalle: detalle, importe: -Math.abs(importe) });
    ent.mov.sort(porFecha);
    return ent;
  }
  function anotarPase(p) {
    var sale = p.importe < 0;
    p.resuelto = "pase";
    S.admin.push({ fecha: p.fecha, texto: sale ? "Vino de la caja local" : "Pasó a la caja local", importe: -p.importe });
    S.varios.push({
      fecha: p.fecha, importe: Math.abs(p.importe), icono: "flecha",
      titulo: sale ? "De la caja local a la caja administración" : "De la caja administración a la caja local",
      detalle: "Vino de Fudo · " + p.texto
    });
  }
  // Lo que sale baja lo que debés y lo que entra baja lo que te deben; al revés, sube.
  function asignar(p, lado, id) {
    var ent = entidad(lado, id), importe = lado === "proveedores" ? p.importe : -p.importe;
    p.resuelto = lado + ":" + id;
    ent.mov.push({ fecha: p.fecha, tipo: importe < 0 ? TEXTOS[lado].Cosa : "Devolución", detalle: "Caja local · vino de Fudo", importe: importe });
    ent.mov.sort(porFecha);
    return ent;
  }
  function anotarSocio(b) {
    var prov = b.tipo === "proveedor", efectivo = b.tipo === "efectivo";
    var destino = efectivo ? "Caja administración" : prov ? entidad("proveedores", b.destino).nombre : gasto(b.destino).nombre;
    S.varios.push({
      fecha: b.fecha, importe: b.importe, icono: "persona",
      titulo: b.quien + (efectivo ? " puso efectivo" : " pagó con su plata"), detalle: destino + (b.detalle ? " · " + b.detalle : "")
    });
    if (prov) anotarEnFicha("proveedores", b.destino, b.fecha, "Lo pagó " + b.quien + " con su plata", b.importe);
    if (efectivo) S.admin.push({ fecha: b.fecha, texto: "Efectivo que puso " + b.quien, importe: b.importe });
  }
  function gasto(id) { return GASTOS.filter(function (g) { return g.id === id; })[0]; }
  // Ejemplo de cada forma de poner plata. «cuenta» es la cuenta propia de quien puso la plata.
  function borradorSocio(tipo) {
    var b = { quien: "Ana Ejemplo", tipo: tipo || "gasto", destino: "mantenimiento", importe: 5200000, fecha: "24/11/2026", detalle: "Reparación de la máquina de café", cuenta: "" };
    if (tipo === "efectivo") { b.importe = 5000000; b.detalle = ""; b.cuenta = "efectivo"; }
    if (tipo === "proveedor") { b.destino = "lacteos"; b.importe = 3000000; b.detalle = ""; }
    return b;
  }

  // Cada estado del recorrido arranca siempre igual. Con los botones, lo anotado se conserva.
  function preparar(id) {
    var n = Number(id);
    DATOS = datosIniciales();
    S = {
      ficha: { lado: "proveedores", id: "distribuidora" }, exito: "", filtro: false, abierto: "", borrador: null, cargaOtro: false, pase: "p3",
      pend: pendientesIniciales(),
      admin: [
        { fecha: "05/11/2026", texto: "Vino de la caja local", importe: 10000000 },
        { fecha: "13/11/2026", texto: "Pago a Limpieza Ejemplo", importe: -3680000 }
      ],
      varios: [
        { fecha: "05/11/2026", importe: 10000000, icono: "flecha", titulo: "De la caja local a la caja administración", detalle: "Vino de Fudo · Retiro para administración" },
        { fecha: "14/11/2026", importe: 1850000, icono: "persona", titulo: "Ana Ejemplo pagó con su plata", detalle: "Gas, agua e internet · Internet del local" }
      ]
    };
    if (n >= 4) {
      anotarEnFicha("proveedores", "distribuidora", "26/11/2026", "Caja administración", 4500000);
      S.admin.push({ fecha: "26/11/2026", texto: "Pago a Distribuidora Sur", importe: -4500000 });
    }
    if (n === 5) { S.filtro = true; S.abierto = "p2"; }
    if (n >= 6) asignar(pendiente("p2"), "proveedores", "distribuidora");
    if (n === 7) { S.varios = []; S.admin = []; }
    if (n === 9) S.borrador = borradorSocio("efectivo");
    if (n === 10) { S.borrador = borradorSocio("proveedor"); S.cargaOtro = true; }
    if (n >= 12) {
      asignar(pendiente("p1"), "clientes", "coworking");
      anotarPase(pendiente("p3"));
      anotarPase(pendiente("p4"));
    }
    if (n >= 13) anotarSocio(borradorSocio());
    if (n === 14) {
      anotarEnFicha("proveedores", "lacteos", "27/11/2026", "Caja administración", 3000000);
      S.admin.push({ fecha: "27/11/2026", texto: "Pago a Lácteos Inventados", importe: -3000000 });
    }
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

  // ---------- Menú ----------
  function claveActiva() {
    if (vistaActual === "1") return "inicio";
    if (["2", "3", "4"].indexOf(vistaActual) !== -1) return S.ficha.lado;
    if (vistaActual === "5") return "bandeja";
    if (vistaActual === "13" || vistaActual === "14") return "cierre";
    return "varios";
  }
  function itemHtml(nodo, sub) {
    var claseBase = sub ? "menu-subitem" : "menu-item";
    var marcaProximo = nodo.proximo ? ' <span class="menu-proximo-marca" aria-hidden="true">Próximo</span><span class="sr">, no disponible todavía</span>' : "";
    if (nodo.proximo) {
      return '<span class="' + claseBase + ' menu-proximo" data-proximo="true">' +
        (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span>" + marcaProximo + "</span>";
    }
    if (nodo.vista) {
      var activo = nodo.clave === claveActiva();
      return '<a class="' + claseBase + '" href="#' + esc(/^\d+$/.test(nodo.vista) ? nodo.vista : "2") + '" data-ir="' + esc(nodo.vista) + '"' +
        (activo ? ' aria-current="page"' : "") + ">" + (sub ? "" : icono(nodo.icono)) +
        "<span>" + esc(nodo.etiqueta) + "</span></a>";
    }
    var activoNota = nodo.clave && nodo.clave === claveActiva();
    return '<button class="' + claseBase + '" type="button" data-nota="' + esc(nodo.nota || nodo.etiqueta) + '"' +
      (activoNota ? ' aria-current="page"' : "") + ">" +
      (sub ? "" : icono(nodo.icono)) + "<span>" + esc(nodo.etiqueta) + "</span></button>";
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
  function renderMenu() {
    var nav = document.getElementById("menu-nav-principal");
    if (!nav) return;
    nav.innerHTML = MENU.map(function (seccion) {
      var cabecera = "";
      if (seccion.titulo && !seccion.sinTituloMenu) {
        cabecera = '<div class="menu-grupo-cab"><h2 class="menu-grupo-titulo">' + esc(seccion.titulo) + "</h2>" +
          (seccion.descripcion ? '<p class="menu-grupo-desc">' + esc(seccion.descripcion) + "</p>" : "") + "</div>";
      }
      var nodos = (seccion.nodos || []).map(function (nodo) {
        return "<li>" + (nodo.tipo === "grupo" ? grupoHtml(nodo) : itemHtml(nodo, false)) + "</li>";
      }).join("");
      return '<section class="menu-grupo" data-seccion="' + esc(seccion.id) + '">' + cabecera +
        (seccion.aviso ? '<p class="menu-aviso">' + esc(seccion.aviso) + "</p>" : "") +
        '<ul class="menu-lista">' + nodos + "</ul></section>";
    }).join("");
  }

  // ---------- Piezas ----------
  function aviso(clase, titulo, texto, extra) {
    return '<div class="aviso aviso-' + clase + '">' + icono(clase === "ok" ? "check" : "alerta") +
      "<div><h3>" + esc(titulo) + "</h3><p>" + esc(texto) + "</p>" + (extra || "") + "</div></div>";
  }
  function boton(texto, atributos, clase) {
    return '<button class="btn ' + (clase || "btn-ink") + '" type="button" ' + atributos + ">" + esc(texto) + "</button>";
  }
  function volver(texto, destino) {
    return '<button class="enlace-boton cp-volver" type="button" data-ir="' + destino + '">← ' + esc(texto) + "</button>";
  }
  function cabecera(migaja, titulo, bajada, extra) {
    return '<header class="cp-cab"><div><p class="migaja">/ ' + esc(migaja) + ' :</p><h2 class="pantalla-titulo">' + esc(titulo) + "</h2>" +
      (bajada ? '<p class="panel-bajada">' + esc(bajada) + "</p>" : "") + "</div>" + (extra || "") + "</header>";
  }
  function renglon(nombre, valor, clase) {
    return "<div" + (clase ? ' class="' + clase + '"' : "") + "><dt>" + esc(nombre) + "</dt><dd>" + esc(valor) + "</dd></div>";
  }
  function opcion(nombre, valor, titulo, detalle, ico, marcado) {
    return '<label class="cp-opcion"><input type="radio" name="' + nombre + '" value="' + valor + '"' + (marcado ? " checked" : "") + ">" +
      (ico ? '<span class="cp-opcion-ico">' + icono(ico) + "</span>" : "") +
      '<span class="cp-opcion-txt"><strong>' + esc(titulo) + "</strong>" + (detalle ? "<small>" + esc(detalle) + "</small>" : "") + "</span></label>";
  }
  function campo(id, etiqueta, valor, extra) {
    return '<div class="cp-campo"><label for="' + id + '">' + esc(etiqueta) + '</label><input id="' + id + '" type="text" autocomplete="off" value="' + esc(valor) + '"' + (extra || "") + "></div>";
  }
  function campoImporte(id, etiqueta, centavos) {
    return '<div class="cp-campo"><label for="' + id + '">' + esc(etiqueta) + '</label><div class="cp-input-mono"><span aria-hidden="true">$</span>' +
      '<input id="' + id + '" type="text" inputmode="decimal" autocomplete="off" value="' + fmt(centavos).replace("$\u00a0", "") + '"></div></div>';
  }
  function asiento(debe, haber) {
    return '<details class="cp-asientos"><summary>Ver el asiento contable</summary><div class="cp-asientos-lista"><p class="cp-asiento"><strong>Debe</strong> ' +
      esc(debe) + " / <strong>Haber</strong> " + esc(haber) + "</p></div></details>";
  }
  function exito() {
    var html = S.exito ? '<div role="status">' + S.exito + "</div>" : "";
    S.exito = "";
    return html;
  }

  // ---------- 1 · Inicio (copia de apps/web/app/inicio, sin cambios) ----------
  var VENTAS_DIA = [412, 268, 301, 295, 322, 418, 497, 455, 274, 310, 306, 338, 441, 521, 468, 281, 297, 318, 329, 436, 508, 472, 263, 305, 333, 347, 452, 534, 486, 276].map(function (v) { return v * 100000; });
  var TOTAL_VENTAS = VENTAS_DIA.reduce(function (a, v) { return a + v; }, 0);
  function pct(parte, total) { return (Math.round(parte * 1000 / total) / 10).toFixed(1).replace(".", ",") + " %"; }
  // Reparte el total: el último se lleva el resto, así la suma da exacta.
  function repartir(partes) {
    var resto = TOTAL_VENTAS;
    return partes.map(function (p, i) {
      var v = i === partes.length - 1 ? resto : Math.round(TOTAL_VENTAS * p[1] / 100000) * 1000;
      resto -= v;
      return { nombre: p[0], importe: v, rango: p[2], tickets: p[3] };
    });
  }
  function bloqueInicio(clase, cuerpo) { return '<section class="tarjeta inicio-bloque ' + clase + '">' + cuerpo + "</section>"; }
  function cabBloque(titulo, dato) { return '<div class="inicio-cab-bloque"><h3>' + titulo + '</h3><span class="label">/ ' + (dato || "noviembre 2026") + " :</span></div>"; }
  function kpi(etiqueta, valor, comparaciones, chico) {
    return '<p class="label">/ ' + etiqueta + ' :</p><p class="inicio-kpi' + (chico ? " inicio-kpi--chico" : "") + '">' + valor + '</p><div class="inicio-compara">' + comparaciones.map(function (c) { return "<span>" + c + "</span>"; }).join("") + "</div>";
  }
  function listaReparto(titulo, items) {
    return cabBloque(titulo) + '<div class="inicio-barra-reparto" aria-hidden="true">' + items.map(function (it, i) { return '<span class="inicio-tono--' + (i + 1) + '" style="flex-grow:' + Math.round(it.importe * 1000 / TOTAL_VENTAS) + '"></span>'; }).join("") + '</div><ul class="inicio-lista">' +
      items.map(function (it, i) { return '<li><span><i class="inicio-tono--' + (i + 1) + '" aria-hidden="true"></i>' + it.nombre + "</span><span>" + pct(it.importe, TOTAL_VENTAS) + "</span><span>" + fmt(it.importe) + "</span></li>"; }).join("") + "</ul>";
  }
  function barras(valores, ancho, anchoBarra, clases, promedio) {
    var maximo = Math.max.apply(null, valores), paso = ancho / valores.length;
    return '<svg class="inicio-svg" viewBox="0 0 ' + ancho + ' 156" aria-hidden="true"><line x1="0" x2="' + ancho + '" y1="148" y2="148" class="inicio-svg-base"/>' + valores.map(function (v, i) {
      var h = v / maximo * 128;
      return '<rect x="' + (i * paso + (paso - anchoBarra) / 2).toFixed(1) + '" y="' + (148 - h).toFixed(1) + '" width="' + anchoBarra + '" height="' + h.toFixed(1) + '" rx="2" class="inicio-barra' + (v === maximo ? " " + clases : "") + '"/>';
    }).join("") + (promedio ? '<line x1="0" x2="' + ancho + '" y1="' + (148 - promedio / maximo * 128).toFixed(1) + '" y2="' + (148 - promedio / maximo * 128).toFixed(1) + '" class="inicio-svg-promedio"/>' : "") + "</svg>";
  }
  function renderInicio() {
    var tickets = 1284, promedio = Math.round(TOTAL_VENTAS / 30), mejor = Math.max.apply(null, VENTAS_DIA), resultado = 218430000, quedan = pendientes().length;
    var franjas = repartir([["Mañana", 34, "6 a 12", 461], ["Mediodía", 21, "12 a 16", 249], ["Tarde", 36, "16 a 20", 448], ["Noche", 9, "20 a 6", 126]]);
    var fuerte = franjas.reduce(function (a, f) { return f.importe > a.importe ? f : a; });
    el("vista-1").innerHTML = '<div class="inicio-modular"><header class="inicio-encabezado"><div><p class="migaja">/ Inicio · Café Ejemplo :</p><h2 class="pantalla-titulo">Cómo viene noviembre 2026</h2></div><div class="inicio-controles">' + selectorMes("Ver") +
      boton("Personalizar inicio", 'data-nota="Personalizar inicio ya existe y no cambia."', "btn-sec btn-chico") + "</div></header>" +
      '<section class="terceros-inicio"><div><p class="label">/ Clientes y proveedores :</p><h3>Las cuentas del día, en un solo lugar.</h3></div>' +
      [["clientes", "Clientes · Lo que te deben"], ["proveedores", "Proveedores · Lo que les debés"]].map(function (l) {
        var conSaldo = DATOS[l[0]].filter(function (e) { return saldoDe(e) > 0; });
        return '<article class="tarjeta"><h4>' + l[1] + '</h4><p class="terceros-total">' + fmt(suma(conSaldo.map(function (e) { return { importe: saldoDe(e) }; }))) + '</p><p class="ayuda">Saldo actual, no el del mes elegido.</p><p class="ayuda">' + DATOS[l[0]].length + " " + l[0] + " activos</p>" + boton("Ver " + l[0], 'data-ir="lista-' + l[0] + '"', "btn-sec btn-chico") + "</article>";
      }).join("") + "</section>" +
      '<div class="inicio-grid">' +
      bloqueInicio("inicio-bloque--tinta", kpi("Ventas de noviembre 2026", fmt(TOTAL_VENTAS), ["Contra octubre 2026 <strong>+6,4 %</strong>", "Sin propinas"])) +
      bloqueInicio("", kpi("Resultado del mes", "+\u00a0" + fmt(resultado), ["Margen sobre ingresos netos <strong>" + pct(resultado, TOTAL_VENTAS) + "</strong>", "Provisorio (" + quedan + " pendientes)"])) +
      bloqueInicio("", kpi("Propinas del mes", fmt(31840000), ["Repartidas <strong>" + fmt(31840000) + "</strong>", "No suman a ventas"], true)) +
      bloqueInicio("", kpi("Ticket promedio", fmt(TOTAL_VENTAS / tickets), ["1.284 tickets", "Contra octubre 2026 <strong>+2,1 %</strong>"], true)) +
      bloqueInicio("inicio-bloque--ancho", cabBloque("Ventas por día") + barras(VENTAS_DIA, 600, 13.6, "inicio-barra--fuego", promedio) +
        '<div class="inicio-eje-dias" aria-hidden="true"><span>1</span><span>10</span><span>20</span><span>30</span></div><p class="ayuda">Promedio diario: <strong>' + fmt(promedio) + "</strong> (línea punteada). Mejor día: <strong>" + (VENTAS_DIA.indexOf(mejor) + 1) + " de noviembre 2026</strong> con <strong>" + fmt(mejor) + "</strong>.</p>") +
      bloqueInicio("", listaReparto("Ventas por canal", repartir([["Salón", 78], ["Delivery", 22]]))) +
      bloqueInicio("", listaReparto("Ventas por medio de pago", repartir([["Mercado Pago", 46], ["Efectivo", 31], ["Tarjeta de débito", 23]]))) +
      bloqueInicio("", cabBloque("Ventas por franja horaria") + barras(franjas.map(function (f) { return f.importe; }), 480, 62, "inicio-barra--ink") + '<div class="inicio-franja-rotulos">' +
        franjas.map(function (f) { return "<div><strong>" + f.nombre + "</strong><span>" + f.rango + "</span><span>" + pct(f.importe, TOTAL_VENTAS) + "</span></div>"; }).join("") + '</div><p class="ayuda">Franja más fuerte: <strong>' + fuerte.nombre.toLowerCase() + "</strong> (" + fuerte.rango + ") con <strong>" + fmt(fuerte.importe) + "</strong> en " + fuerte.tickets + " tickets.</p>") +
      bloqueInicio("", cabBloque("Cierre de noviembre 2026", "Abierto") + '<ul class="inicio-cierre-lista">' + [[quedan, "Propuestas pendientes"], [0, "Medios sin asignar"], [quedan ? 1 : 0, "Controles pendientes"], [0, "Stock por contar"]].map(function (c) { return "<li><strong>" + c[0] + "</strong><span>" + c[1] + "</span></li>"; }).join("") +
        '</ul><div class="acciones-resultado">' + boton("Ver stock de fin de mes", 'data-nota="El stock de fin de mes ya existe y no cambia."', "btn-sec btn-chico") + boton("Ir a la bandeja", 'data-ir="5"', "btn-sec btn-chico") + boton("Ver resultado", 'data-nota="El resultado se ve en la app real."', "btn-sec btn-chico") + boton("Ver cierre", 'data-ir="13"', "btn-sec btn-chico") + "</div>") +
      "</div></div>";
  }
  function selectorMes(texto) {
    return '<div class="inicio-mes-form"><span class="inicio-mes-label">Mes</span><span class="cp-mes-valor">' + icono("calendario") + "Noviembre 2026</span>" + boton(texto, 'data-nota="La maqueta muestra siempre noviembre de 2026."', "btn-sec btn-chico") + "</div>";
  }

  // ---------- 2 · Lista y ficha (misma pantalla para cliente y proveedor) ----------
  function renderLista(cont) {
    var T = TEXTOS[S.ficha.lado];
    cont.innerHTML = cabecera("Finanzas · Café Ejemplo", T.plural, "") +
      '<section class="tarjeta cp-lista-card"><ul class="cp-filas">' + DATOS[S.ficha.lado].map(function (e) {
        var s = saldoDe(e);
        return '<li><button class="cp-fila" type="button" data-abrir="' + e.id + '"><span class="cp-fila-datos"><span class="cp-fila-nombre">' + esc(e.nombre) +
          '</span><span class="cp-fila-sub">' + esc(e.contacto) + '</span></span><span class="cp-fila-desde">' + (s ? T.saldo : "Al día") +
          '</span><span class="cp-fila-saldo">' + fmt(s) + "</span>" + icono("flecha") + "</button></li>";
      }).join("") + "</ul></section>";
  }
  function renderFicha() {
    var cont = el("vista-2");
    if (!S.ficha.id) { renderLista(cont); return; }
    var T = TEXTOS[S.ficha.lado], ent = entidad(S.ficha.lado, S.ficha.id), saldo = saldoDe(ent), corrido = 0;
    cont.innerHTML = volver("Volver a " + T.min, "lista-" + S.ficha.lado) + exito() +
      '<header class="cp-ficha-cab"><div class="cp-ficha-id"><p class="migaja">/ ' + T.plural + ' · Café Ejemplo :</p><div class="cp-ficha-linea"><h2 class="pantalla-titulo">' +
      esc(ent.nombre) + '</h2><span class="etiqueta">' + T.etiqueta + '</span></div><p class="cp-ficha-datos">' + icono("persona") + "<span>" + esc(ent.contacto) + "</span></p></div>" +
      '<div class="cp-saldo-card"><div class="cp-saldo-texto"><p class="label">/ ' + (saldo < 0 ? "Saldo a favor" : T.saldo) + ' :</p><p class="cp-saldo-num">' + fmt(Math.abs(saldo)) +
      '</p><p class="cp-saldo-desde">Al 30/11/2026</p></div><div class="cp-saldo-acciones">' + boton(T.accion, 'data-ir="3"') +
      boton(T.otra, 'data-nota="Esto ya existe y no cambia: se ve en la maqueta de la ficha #460."', "btn-sec btn-chico") + "</div></div></header>" +
      '<section class="tarjeta cp-tabla-card"><div class="cp-tabla-cab"><h3>' + T.movs + '</h3></div><div class="tabla-scroll"><table class="tabla cp-tabla"><thead><tr><th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col" class="num">Importe</th><th scope="col" class="num">Saldo</th></tr></thead><tbody>' +
      ent.mov.map(function (m) {
        corrido += m.importe;
        return '<tr><td class="fecha" data-etiqueta="Fecha">' + m.fecha + '</td><td class="cp-celda-mov" data-etiqueta="Movimiento"><span><span class="cp-mov-titulo">' + esc(m.tipo) +
          '</span><span class="cp-mov-detalle">' + esc(m.detalle) + '</span></span></td><td class="num" data-etiqueta="Importe">' + (m.importe > 0 ? "+ " : "") + fmt(m.importe) +
          '</td><td class="num" data-etiqueta="Saldo">' + fmt(corrido) + "</td></tr>";
      }).join("") +
      '<tr class="cp-total"><td colspan="3" class="cp-total-etiqueta">Saldo de la cuenta</td><td class="num">' + fmt(saldo) + "</td></tr></tbody></table></div></section>";
  }

  // ---------- 3 y 4 · Registrar un pago o un cobro ----------
  function renderMov(n, medio) {
    var cont = el("vista-" + n), lado = S.ficha.lado, T = TEXTOS[lado];
    if (!S.ficha.id) S.ficha.id = DATOS[lado][0].id;
    var ent = entidad(lado, S.ficha.id), saldo = saldoDe(ent), esCli = lado === "clientes";
    el("vista-" + (n === "3" ? "4" : "3")).innerHTML = "";
    cont.innerHTML = volver("Volver a la ficha de " + ent.nombre, "2") +
      cabecera(T.plural + " · " + T.Cosa, T.accion, ent.nombre + " · " + T.saldoMin + " " + fmt(saldo) + ".") +
      '<div class="cp-mov-grid"><form class="tarjeta cp-mov-form" id="form-mov" novalidate><fieldset class="cp-medios"><legend>' + T.medio + "</legend>" +
      MEDIOS.map(function (m) { return opcion("medio", m.v, m.nombre, m.detalle, m.icono, m.v === medio); }).join("") + "</fieldset>" +
      '<div class="cl-bloque" id="mov-amano">' + campoImporte("mov-importe", T.importe, Math.min(4500000, Math.max(saldo, 0))) +
      '<div class="cp-form-fila">' + campo("mov-fecha", "Fecha", "26/11/2026", ' inputmode="numeric"') + campo("mov-detalle", "Detalle (opcional)", "") + "</div>" +
      '<div id="mov-aviso" aria-live="polite"></div><p class="cp-error" id="mov-error" role="alert"></p>' +
      '<div class="acciones-resultado cp-mov-acciones"><button class="btn btn-ink" type="submit" id="mov-guardar">' + T.accion + "</button>" + boton("Cancelar", 'data-ir="2"', "btn-sec") + "</div></div>" +
      '<div class="cl-bloque" id="mov-fudo"></div></form><aside class="cl-lado" id="mov-queda" aria-live="polite"></aside></div>';

    el("mov-fudo").innerHTML =
      '<div class="aviso">' + icono("importar") + "<div><h3>La caja local se mueve desde Fudo</h3><p>" + T.enFudo + " Cuando llega a finperz, en la Bandeja elegís la cuenta de " + esc(ent.nombre) +
      " y baja " + T.baja + ". Acá no se escribe el importe: así la caja local siempre coincide con Fudo.</p></div></div>" +
      '<p class="ayuda">' + T.yaEsta + '</p><div class="acciones-resultado cp-mov-acciones">' + boton("Ir a la Bandeja", "data-a-bandeja") + boton("Cancelar", 'data-ir="2"', "btn-sec") + "</div>";

    function leer() { return { importe: parsearImporte(el("mov-importe").value), fecha: el("mov-fecha").value.trim(), medio: elegido("medio") }; }
    function extraAdmin(d) { return { fecha: d.fecha, importe: esCli ? d.importe : -d.importe }; }
    function actualizar() {
      var d = leer(), local = d.medio === "local";
      el("mov-amano").hidden = local;
      el("mov-fudo").hidden = !local;
      el("mov-error").textContent = "";
      var queda = saldo - d.importe;
      var html = '<section class="tarjeta cp-mov-resumen"><p class="label">/ Cómo queda la cuenta :</p><h3>' + esc(ent.nombre) + '</h3><dl class="cp-res-lista">' + (local
        ? renglon(T.saldo + " hoy", fmt(saldo), "cp-res-total") + '</dl><p class="ayuda">Baja cuando le asignes el movimiento en la Bandeja.</p>'
        : renglon("Saldo actual", fmt(saldo)) + renglon("Este " + T.cosa, fmt(-d.importe)) + renglon(queda < 0 ? "Queda a favor" : T.queda, fmt(Math.abs(queda)), "cp-res-total") + '</dl><p class="ayuda">' + T.regla + "</p>") + "</section>";
      if (d.medio === "admin") {
        var antes = suma(S.admin), x = extraAdmin(d);
        html += '<section class="tarjeta cp-mov-resumen"><p class="label">/ Cómo queda la caja :</p><h3>Caja administración</h3><dl class="cp-res-lista">' +
          renglon("Hay ahora", fmt(antes)) + renglon("Este " + T.cosa, (x.importe > 0 ? "+ " : "") + fmt(x.importe)) + renglon("Debería quedar", fmt(antes + x.importe), "cp-res-total") + "</dl></section>";
      }
      el("mov-queda").innerHTML = html;
      el("mov-aviso").innerHTML = (d.medio === "admin" && fechaValida(d.fecha) ? avisoAdmin(extraAdmin(d)) : "") +
        (!local && d.importe > saldo ? aviso("malo", "Es más que la deuda", "Sobran " + fmt(d.importe - saldo) + ". Quedan a favor en la cuenta de " + ent.nombre + ".") : "");
      el("mov-guardar").textContent = d.importe > saldo ? T.accion + " igual" : T.accion;
      // El estado del recorrido acompaña a la caja elegida.
      marcar(local ? "4" : "3");
    }
    function marcar(id) {
      todos(".recorrido-maqueta [data-ir]").forEach(function (b) {
        if (b.getAttribute("data-ir") === id) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
      });
    }
    el("form-mov").addEventListener("input", actualizar);
    el("form-mov").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var d = leer();
      if (d.medio === "local") return;
      if (d.importe <= 0) { el("mov-error").textContent = "Poné un importe mayor que cero."; el("mov-importe").focus(); return; }
      if (!fechaValida(d.fecha)) { el("mov-error").textContent = "Poné una fecha de noviembre de 2026, por ejemplo 26/11/2026."; el("mov-fecha").focus(); return; }
      var nombre = MEDIOS.filter(function (m) { return m.v === d.medio; })[0].nombre, detalle = el("mov-detalle").value.trim();
      anotarEnFicha(lado, ent.id, d.fecha, nombre + (detalle ? " · " + detalle : ""), d.importe);
      if (d.medio === "admin") {
        var x = extraAdmin(d);
        S.admin.push({ fecha: d.fecha, texto: (esCli ? "Cobro de " : "Pago a ") + ent.nombre, importe: x.importe });
      }
      S.exito = aviso("ok", T.Cosa + " registrado", fmt(d.importe) + (esCli ? " en " : " desde ") + nombre + ". " + textoQueda(lado, ent) +
        (d.medio === "admin" ? " En la caja administración deberían quedar " + fmt(suma(S.admin)) + "." : ""));
      mostrarEstado("2", true);
    });
    actualizar();
  }
  function textoQueda(lado, ent) {
    var s = saldoDe(ent);
    if (s < 0) return "La cuenta de " + ent.nombre + " queda con " + fmt(-s) + " a favor.";
    return (lado === "clientes" ? "La deuda de " : "La deuda con ") + ent.nombre + " baja a " + fmt(s) + ". " + (lado === "clientes" ? "No se crea una venta nueva." : "No se crea un gasto nuevo.");
  }

  // ---------- 5 · Bandeja (la de hoy; solo se agrega llegar con el filtro de caja local) ----------
  function opcionesCuenta() {
    var cuentas = DATOS.clientes.map(function (e) { return ["clientes:" + e.id, e.cod + " " + e.nombre]; })
      .concat(DATOS.proveedores.map(function (e) { return ["proveedores:" + e.id, e.cod + " " + e.nombre]; }), GASTOS.map(function (g) { return ["gasto:" + g.id, g.cod + " " + g.nombre]; }), [["pase", ADMIN]]);
    cuentas.sort(function (a, b) { return a[1] < b[1] ? -1 : 1; });
    return '<option value="">Elegí una cuenta</option>' + cuentas.map(function (c) { return '<option value="' + c[0] + '">' + esc(c[1]) + "</option>"; }).join("");
  }
  function renderBandeja() {
    var lista = pendientes();
    el("vista-5").innerHTML = (S.filtro && S.ficha.id ? volver("Volver a la ficha de " + entidad(S.ficha.lado, S.ficha.id).nombre, "2") : "") + cabecera("Bandeja · Café Ejemplo", "Bandeja", "") + exito() +
      '<div class="cp-tabs"><span class="cp-tab" aria-current="page">Para revisar (' + lista.length + ')</span><button class="cp-tab" type="button" data-nota="Los ya resueltos se ven en la app real.">Ya resueltos</button></div>' +
      (S.filtro ? '<p class="cl-filtro">Pendientes de la caja local <button class="enlace-boton" type="button" data-ver-todo>Ver toda la Bandeja</button></p>' : "") +
      (lista.length ? "" : '<section class="tarjeta"><p class="ayuda">No queda nada para revisar.</p></section>') +
      lista.map(function (p) {
        var abierto = S.abierto === p.id;
        return '<article class="tarjeta cl-propuesta"><div class="cl-propuesta-cab"><div><p class="fecha-mono">' + p.fecha + ' · Fudo · Movimientos de caja</p><h3>' + esc(p.texto) +
          '</h3></div><p class="cl-num">' + (p.importe > 0 ? "+\u00a0" : "") + fmt(p.importe) + '</p></div><p class="ayuda">Medio de pago · Efectivo<br>Sin cuenta propuesta</p>' +
          '<div class="acciones-resultado"><button class="btn btn-sec btn-chico" type="button" aria-expanded="' + abierto + '" data-corregir="' + p.id + '">Corregir</button>' +
          (p.importe < 0 ? boton("Asignar a una persona", 'data-nota="Ya existe para retiros de socios y no cambia. Para un proveedor se usa «Corregir»."', "btn-sec btn-chico") : "") +
          boton("Enseñar una regla", 'data-nota="Las reglas ya existen y no cambian."', "btn-sec btn-chico") + "</div>" +
          (abierto ? '<div class="cl-corregir"><div class="cp-campo"><label for="cuenta-' + p.id + '">Cuenta</label><select id="cuenta-' + p.id + '">' + opcionesCuenta() + '</select></div><p class="cp-error" role="alert"></p><div class="acciones-resultado">' + boton("Guardar y confirmar", 'data-guardar="' + p.id + '"') + "</div></div>" : "") + "</article>";
      }).join("");
  }
  function guardarCuenta(id) {
    var p = pendiente(id), sel = el("cuenta-" + id), valor = sel.value, partes = valor.split(":"), detalle;
    if (!valor) { sel.closest(".cl-corregir").querySelector(".cp-error").textContent = "Elegí una cuenta."; sel.focus(); return; }
    S.abierto = "";
    if (DATOS[partes[0]]) {
      var ent = asignar(p, partes[0], partes[1]), queda = saldoDe(ent);
      detalle = fmt(Math.abs(p.importe)) + " en la cuenta de " + ent.nombre + ". " + (queda < 0 ? "Queda a favor " + fmt(-queda) + "." : TEXTOS[partes[0]].saldo + " " + fmt(queda) + ".");
    } else if (valor === "pase") { anotarPase(p); detalle = "Quedó como un pase entre cajas. Lo ves en Movimientos financieros varios."; }
    else { p.resuelto = valor; detalle = fmt(Math.abs(p.importe)) + " en " + gasto(partes[1]).nombre + "."; }
    S.exito = aviso("ok", "Movimiento confirmado", detalle);
    renderBandeja();
    window.scrollTo(0, 0);
  }

  // ---------- 6 y 7 · Movimientos financieros varios ----------
  function renderVarios(n) {
    var lista = S.varios.slice().sort(porFecha).reverse();
    var acciones = '<div class="cl-acciones">' +
      [["8", "persona", "Un socio puso plata", "Pagó un gasto, pagó a un proveedor o puso efectivo en la caja administración."],
        ["11", "flecha", "Pasar plata entre la caja local y la caja administración", "Elegís el movimiento que ya cargaste en Fudo."]].map(function (a) {
        return '<button class="cl-accion" type="button" data-ir="' + a[0] + '"><span class="cp-opcion-ico">' + icono(a[1]) + "</span><span><strong>" + a[2] + "</strong><small>" + a[3] + "</small></span>" + icono("flecha") + "</button>";
      }).join("") + "</div>";
    el("vista-" + n).innerHTML = cabecera("Finanzas · Café Ejemplo", "Movimientos financieros varios", "La plata que se mueve sin ser una venta ni una compra.") + exito() + acciones +
      (lista.length
        ? '<section class="tarjeta cp-tabla-card"><div class="cp-tabla-cab"><h3>Lo anotado en noviembre</h3></div><table class="tabla cp-tabla"><thead><tr><th scope="col">Fecha</th><th scope="col">Qué pasó</th><th scope="col" class="num">Importe</th></tr></thead><tbody>' +
          lista.map(function (m) {
            return '<tr><td class="fecha" data-etiqueta="Fecha">' + m.fecha + '</td><td class="cp-celda-mov" data-etiqueta="Qué pasó"><span><span class="cp-mov-titulo">' + esc(m.titulo) + '</span><span class="cp-mov-detalle">' + esc(m.detalle) +
              '</span></span></td><td class="num" data-etiqueta="Importe">' + fmt(m.importe) + "</td></tr>";
          }).join("") + "</tbody></table></section>" +
          '<section class="tarjeta cl-caja-linea"><div><p class="label">/ Caja administración :</p><p class="ayuda">Lo que debería haber al 30/11/2026, según lo anotado.</p></div><p class="cl-num cl-num-grande">' + fmt(suma(S.admin)) + "</p></section>"
        : '<section class="tarjeta cl-vacia"><p class="label">/ Lo anotado en noviembre :</p><h3>Todavía no anotaste nada</h3><p class="ayuda">Cuando un socio ponga plata o pases plata de una caja a la otra, lo vas a ver acá.</p></section>');
  }

  // ---------- 8, 9 y 10 · Un socio puso plata ----------
  // Cuentas propias de Ana en pesos: efectivo, bancos y billeteras. Ni dólares ni tarjeta.
  var CUENTAS_ANA = [["efectivo", "Efectivo"], ["banco", "Banco Sur, caja de ahorro en pesos"], ["billetera", "Mercado Pago personal"]];
  function renderSocio(n) {
    var b = S.borrador || borradorSocio(), otro = S.cargaOtro;
    ["8", "9", "10"].forEach(function (v) { el("vista-" + v).innerHTML = ""; });
    el("vista-" + n).innerHTML = volver("Volver a movimientos varios", "6") + cabecera("Movimientos financieros varios · Socios", "Un socio puso plata", otro ? "Entraste como profesional de Café Ejemplo." : "") +
      '<div class="cp-mov-grid"><form class="tarjeta cp-mov-form" id="form-socio" novalidate><div class="cp-campo"><label for="socio-quien">¿Quién puso la plata?</label><select id="socio-quien"><option>Ana Ejemplo</option></select><p class="ayuda">Titular de Café Ejemplo</p></div>' +
      '<fieldset class="cp-medios"><legend>¿Qué hizo?</legend>' + opcion("socio-tipo", "gasto", "Pagó un gasto", "Se suma a los gastos del mes", "", b.tipo === "gasto") +
      opcion("socio-tipo", "proveedor", "Pagó a un proveedor", "Baja lo que le debés", "", b.tipo === "proveedor") +
      opcion("socio-tipo", "efectivo", "Puso efectivo en la caja administración", "Sube lo que hay en esa caja", "", b.tipo === "efectivo") + "</fieldset>" +
      '<div class="cp-campo" id="socio-destino-campo"><label for="socio-destino" id="socio-destino-lbl"></label><select id="socio-destino"></select></div>' +
      '<div class="cp-form-fila">' + campoImporte("socio-importe", "Importe", b.importe) + campo("socio-fecha", "Fecha", b.fecha, ' inputmode="numeric"') + "</div>" +
      (otro ? "" : '<div class="cp-campo"><label for="socio-cuenta">¿De qué cuenta salió?</label><select id="socio-cuenta" required aria-describedby="socio-cuenta-ayuda"><option value="">Elegí una cuenta</option>' +
        CUENTAS_ANA.map(function (c) { return '<option value="' + c[0] + '"' + (c[0] === b.cuenta ? " selected" : "") + ">" + c[1] + "</option>"; }).join("") + '</select><p class="ayuda" id="socio-cuenta-ayuda">Tu efectivo, tus bancos y tus billeteras en pesos, de «Mis finanzas».</p></div>') +
      campo("socio-detalle", "Detalle (opcional)", b.detalle) + '<p class="ayuda" id="socio-fudo"></p>' +
      '<p class="cp-error" id="socio-error" role="alert"></p><div class="acciones-resultado cp-mov-acciones"><button class="btn btn-ink" type="submit">Anotar</button>' + boton("Cancelar", 'data-ir="6"', "btn-sec") + '</div></form><aside class="cl-lado" id="socio-queda" aria-live="polite"></aside></div>';
    function leer() {
      return { quien: el("socio-quien").value, tipo: elegido("socio-tipo"), destino: el("socio-destino").value, importe: parsearImporte(el("socio-importe").value), fecha: el("socio-fecha").value.trim(), detalle: el("socio-detalle").value.trim(), cuenta: otro ? "" : el("socio-cuenta").value };
    }
    function destinos() {
      var tipo = elegido("socio-tipo"), prov = tipo === "proveedor";
      el("socio-destino-campo").hidden = tipo === "efectivo";
      el("socio-destino-lbl").textContent = prov ? "Proveedor" : "Tipo de gasto";
      el("socio-destino").innerHTML = (prov ? DATOS.proveedores.filter(function (e) { return saldoDe(e) > 0; }).map(function (e) { return [e.id, e.nombre + " · le debés " + fmt(saldoDe(e))]; })
        : GASTOS.map(function (g) { return [g.id, g.nombre]; })).map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === b.destino ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("");
      el("socio-fudo").textContent = tipo === "efectivo" ? "Si la plata entró a la caja local, cargala en Fudo." : "Si ese pago también está en Fudo, no lo cargues acá: resolvelo en la Bandeja para no contarlo dos veces.";
      actualizar();
    }
    function actualizar() {
      var d = leer(), nombre = d.quien.split(" ")[0], debe, filas, frase, extra = "";
      el("socio-error").textContent = "";
      if (d.tipo === "efectivo") {
        var hay = suma(S.admin);
        debe = ADMIN;
        filas = renglon("Caja administración ahora", fmt(hay)) + renglon("Pone " + nombre, "+ " + fmt(d.importe)) + renglon("Debería quedar", fmt(hay + d.importe), "cp-res-total");
        frase = "No cuenta como venta.";
      } else if (d.tipo === "proveedor") {
        var ent = entidad("proveedores", d.destino), saldo = saldoDe(ent), queda = saldo - d.importe;
        debe = ent.cod + " " + ent.nombre;
        filas = renglon("Le debés a " + ent.nombre, fmt(saldo)) + renglon("Pagó " + nombre, fmt(-d.importe)) + renglon(queda < 0 ? "Queda a favor" : "Queda por pagar", fmt(Math.abs(queda)), "cp-res-total");
        frase = "Ninguna caja cambia y no se cuenta otra vez como gasto.";
        if (queda < 0) extra = aviso("malo", "Es más que la deuda", "Sobran " + fmt(-queda) + ". Quedan a favor en la cuenta de " + ent.nombre + ".");
      } else {
        var g = gasto(d.destino);
        debe = g.cod + " " + g.nombre;
        filas = renglon(g.nombre, "+ " + fmt(d.importe), "cp-res-total");
        frase = "Ninguna caja cambia y no cuenta como venta.";
      }
      var cuenta = CUENTAS_ANA.filter(function (c) { return c[0] === d.cuenta; })[0];
      el("socio-queda").innerHTML = '<section class="tarjeta cp-mov-resumen cl-despues"><p class="label">/ Se anota en el negocio :</p><h3>Café Ejemplo</h3><dl class="cp-res-lista">' + filas + '</dl>' + extra + '<p class="ayuda">' + frase + " Queda como plata que " + esc(nombre) + " puso en el negocio: el negocio no se la debe.</p>" +
        asiento(debe, "3.1.01 Capital (aporte de " + d.quien + ")") + (otro ? '<p class="ayuda">' + pendienteDe(nombre) + "</p>" : "") + "</section>" +
        (otro ? "" : '<section class="tarjeta cp-mov-resumen cl-despues"><p class="label">/ Se anota en «Mis finanzas» :</p><h3>' + esc(d.quien) + '</h3><dl class="cp-res-lista">' +
          renglon(cuenta ? cuenta[1] : "La cuenta que elijas", fmt(-d.importe)) + renglon("Inversión en Café Ejemplo", "+ " + fmt(d.importe)) + '</dl><p class="ayuda">Los dos lados se anotan juntos.' + (d.tipo === "efectivo" ? "" : " Si ya lo habías cargado como gasto personal, primero revertí ese gasto para no contarlo dos veces.") + "</p>" +
          asiento("Inversión en el negocio", cuenta ? cuenta[1] : "la cuenta que elijas") + "</section>");
    }
    destinos();
    todos('input[name="socio-tipo"]').forEach(function (r) { r.addEventListener("input", destinos); });
    el("form-socio").addEventListener("input", actualizar);
    el("form-socio").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var d = leer();
      function falta(texto, id) { el("socio-error").textContent = texto; el(id).focus(); }
      if (d.importe <= 0) return falta("Poné un importe mayor que cero.", "socio-importe");
      if (!fechaValida(d.fecha)) return falta("Poné una fecha de noviembre de 2026, por ejemplo 24/11/2026.", "socio-fecha");
      if (!otro && !d.cuenta) return falta("Elegí de qué cuenta salió la plata.", "socio-cuenta");
      anotarSocio(d);
      S.borrador = null;
      S.exito = aviso("ok", fmt(d.importe) + " que puso " + d.quien, otro ? "Quedó anotado en el negocio. " + pendienteDe(d.quien.split(" ")[0])
        : "Quedó anotado en el negocio y en «Mis finanzas»." + (d.tipo === "efectivo" ? " En la caja administración deberían quedar " + fmt(suma(S.admin)) + "." : ""));
      mostrarEstado("6", true);
    });
  }
  // No dice si la persona lleva o no «Mis finanzas».
  function pendienteDe(nombre) { return "Si " + nombre + " lleva «Mis finanzas», le queda pendiente elegir de qué cuenta salió."; }

  // ---------- 11 y 12 · Pasar plata entre las cajas ----------
  // Lo que nombra a un cliente o proveedor es un cobro o un pago: no se ofrece como pase.
  function renderPase(n) {
    var lista = pendientes().filter(function (p) { return !p.nombra; }), otros = pendientes().length > lista.length;
    var deOtros = otros ? '<p class="ayuda">Los que nombran a un cliente o proveedor se resuelven en la Bandeja.</p>' : "";
    el("vista-" + (n === "11" ? "12" : "11")).innerHTML = "";
    var cab = volver("Volver a movimientos varios", "6") + cabecera("Movimientos financieros varios · Cajas", "Pasar plata entre las cajas", "Elegí el movimiento de Fudo con el que pasaste la plata.");
    if (!lista.length) {
      el("vista-" + n).innerHTML = volver("Volver a movimientos varios", "6") + cabecera("Movimientos financieros varios · Cajas", "Pasar plata entre las cajas", "") +
        '<section class="tarjeta cl-vacia"><p class="label">/ De Fudo, sin resolver :</p><h3>No hay movimientos para elegir</h3><p class="ayuda">El pase se carga primero en Fudo, porque ahí se mueve la caja local:</p><ul class="cl-lista"><li>Si sacaste plata de la caja local, cargá una salida.</li><li>Si pusiste plata en la caja local, cargá una entrada.</li></ul><p class="ayuda">Después volvé a importar Fudo y elegilo acá.</p>' + deOtros + '<div class="acciones-resultado">' +
        boton("Importar Fudo", 'data-nota="Abre Importadores → Puntos de venta → Fudo, que ya existe."') + boton("Volver", 'data-ir="6"', "btn-sec") + "</div></section>";
      return;
    }
    if (!lista.some(function (p) { return p.id === S.pase; })) S.pase = lista[0].id;
    el("vista-" + n).innerHTML = cab +
      '<div class="cp-mov-grid"><section class="tarjeta cp-mov-form"><fieldset class="cp-medios"><legend>Movimientos de Fudo sin resolver</legend><p class="ayuda">Son movimientos de la caja de Fudo. Elegí solo el que fue un pase entre cajas.</p>' + lista.map(function (p) {
        return '<label class="cp-opcion cl-pase"><input type="radio" name="pase" value="' + p.id + '"' + (p.id === S.pase ? " checked" : "") + '><span class="cp-opcion-txt"><strong>' + esc(p.texto) + "</strong><small>" + p.fecha + " · " +
          (p.importe < 0 ? "Salió de la caja local" : "Entró a la caja local") + '</small></span><span class="cl-num">' + (p.importe > 0 ? "+\u00a0" : "") + fmt(p.importe) + "</span></label>";
      }).join("") + '</fieldset>' + deOtros + '<div id="pase-aviso" aria-live="polite"></div><div class="acciones-resultado cp-mov-acciones">' + boton("Anotar el pase", "data-confirmar-pase") + boton("Cancelar", 'data-ir="6"', "btn-sec") + '</div></section><aside class="cl-lado" id="pase-queda" aria-live="polite"></aside></div>';
    function actualizar() {
      S.pase = elegido("pase");
      var p = pendiente(S.pase), antes = suma(S.admin), sale = p.importe < 0;
      el("pase-aviso").innerHTML = avisoAdmin({ fecha: p.fecha, importe: -p.importe });
      el("pase-queda").innerHTML = '<section class="tarjeta cp-mov-resumen"><p class="label">/ Cómo queda :</p><h3>' + (sale ? "De la caja local a la caja administración" : "De la caja administración a la caja local") + '</h3><dl class="cp-res-lista">' +
        renglon("Caja administración ahora", fmt(antes)) + renglon("Este pase", (sale ? "+ " : "") + fmt(-p.importe)) + renglon("Debería quedar", fmt(antes - p.importe), "cp-res-total") +
        '</dl><p class="ayuda">La caja local ya coincide con Fudo. No es un gasto ni una venta.</p>' + asiento(sale ? ADMIN : LOCAL, sale ? LOCAL : ADMIN) + "</section>";
    }
    todos('input[name="pase"]').forEach(function (r) { r.addEventListener("change", actualizar); });
    actualizar();
  }

  // ---------- 13 y 14 · Cierre del mes (la pantalla de hoy más la tarjeta y el control de la caja administración) ----------
  function renderCierre(n) {
    var bajo = diaMasBajo() || { saldo: 0, fecha: "30/11/2026" }, falta = bajo.saldo < 0, quedan = pendientes().length, listo = !falta && !quedan, corrido = 0;
    function control(titulo, estado, detalle) { return '<li class="tarjeta"><strong>' + titulo + "</strong><span>" + estado + "</span>" + (detalle || "") + "</li>"; }
    function saldo(t, v) { return '<div class="tarjeta"><span>' + t + "</span><strong>" + v + "</strong></div>"; }
    var movimientos = S.admin.length ? '<details><summary>Ver los movimientos del mes</summary><table class="tabla cp-tabla"><thead><tr><th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col" class="num">Importe</th><th scope="col" class="num">Quedaba</th></tr></thead><tbody>' +
      S.admin.slice().sort(porFecha).map(function (m) {
        corrido += m.importe;
        return "<tr" + (corrido < 0 ? ' class="cl-fila-mala"' : "") + '><td class="fecha" data-etiqueta="Fecha">' + m.fecha + '</td><td data-etiqueta="Movimiento">' + esc(m.texto) + '</td><td class="num" data-etiqueta="Importe">' + (m.importe > 0 ? "+ " : "") + fmt(m.importe) + '</td><td class="num" data-etiqueta="Quedaba">' + fmt(corrido) + "</td></tr>";
      }).join("") + "</tbody></table></details>" : "";
    var salidas = "<p><b>El " + corta(bajo.fecha) + " quedó en " + fmt(bajo.saldo) + ".</b> De una caja no puede salir más plata de la que tiene. No se puede cerrar igual explicando un motivo: primero hay que corregir el saldo.</p>" +
      '<ul class="cl-caminos"><li><span>Si falta anotar plata que vino de la caja local:</span>' + boton("Pasar plata entre cajas", 'data-ir="11"', "btn-sec btn-chico") +
      "</li><li><span>Si un socio puso plata en esta caja:</span>" + boton("Un socio puso efectivo", "data-socio-efectivo", "btn-sec btn-chico") +
      "</li><li><span>Si un pago tiene mal la caja, la fecha o el importe, corregilo con una reversa de la misma fecha del pago:</span>" + boton("Libro diario", 'data-nota="Abre el pago en el Libro diario, con «Corregir con reversa», que ya existe."', "btn-sec btn-chico") +
      '</li></ul><p class="ayuda">Si la caja ya tenía plata al empezar, ese saldo inicial se carga a mano en el Libro diario.</p>';
    el("vista-" + n).innerHTML = cabecera("Cierre del mes · Café Ejemplo", "Cierre de noviembre 2026", "", selectorMes("Ver mes")) + exito() +
      '<p class="cl-enlace"><button class="enlace-boton" type="button" data-nota="El stock de fin de mes ya existe y no cambia.">Stock de fin de mes</button></p>' +
      '<div class="cierre-saldos">' + saldo("Caja del libro", "$\u00a0412.300,00") + saldo("Caja según Fudo o arqueo", "$\u00a0412.300,00") + saldo("Diferencia", "$\u00a00,00") + saldo("Caja administración al 30/11", fmt(suma(S.admin))) + "</div>" +
      '<section class="cl-tinta"><h3>' + (listo ? "Listo para aprobar" : "Todavía no cierra") + '</h3><div class="acciones-resultado"><button class="btn cl-fuego" type="button" data-nota="Corre los controles de nuevo, como hoy.">Cerrar noviembre</button></div></section>' +
      '<ul class="cierre-controles">' +
      control("Caja del libro contra Fudo, día por día", "Completo") +
      control("Caja administración sin días en negativo", falta ? "Revisar" : "Completo", (falta ? salidas : S.admin.length ? "<p>El día con menos plata fue el " + corta(bajo.fecha) + ", con " + fmt(bajo.saldo) + ". No hace falta contarla para cerrar.</p>" : "<p>Sin movimientos en el mes.</p>") + movimientos) +
      control("Ventas del libro contra Fudo, sin propinas", "Completo", "<p>Libro: " + fmt(TOTAL_VENTAS) + " · Fudo: " + fmt(TOTAL_VENTAS) + "</p>") +
      control("Bandeja de revisión vacía", quedan ? "Esperando" : "Completo", quedan ? "<p>" + quedan + " propuestas y 0 costos pendientes. " + '<button class="enlace-boton" type="button" data-ir="5">Ir a la bandeja</button></p>' : "") +
      control("Arqueos con motivo", "Completo") +
      control("Stock de fin de mes contado", "Completo", '<p><button class="enlace-boton" type="button" data-nota="El stock de fin de mes ya existe y no cambia. Es un aviso: nunca frena el cierre.">Ver el conteo de stock</button></p>') + "</ul>" +
      (listo ? '<section class="tarjeta cl-aprobar"><h3>Aprobá y bloqueá noviembre</h3><div class="cp-campo"><label for="codigo-cierre">Código del autenticador</label><input id="codigo-cierre" type="text" inputmode="numeric" maxlength="6" autocomplete="off"></div>' + boton("Aprobar y bloquear noviembre", 'data-nota="Sigue como hoy: pide el código del autenticador, aprueba y bloquea el mes."') + "</section>"
        : '<section class="aviso"><div><strong>Lo que falta</strong><ul class="cl-lista">' + (falta ? "<li>Caja administración sin días en negativo</li>" : "") + (quedan ? "<li>Bandeja de revisión vacía</li>" : "") + "</ul></div></section>");
    el("vista-" + (n === "13" ? "14" : "13")).innerHTML = "";
  }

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
  // ---------- Navegación entre estados ----------
  function mostrarEstado(id, conservar, inicial) {
    id = String(id || "1");
    var lista = /^lista-(clientes|proveedores)$/.exec(id);
    if (lista) { S.ficha = { lado: lista[1], id: null }; id = "2"; }
    if (!/^([1-9]|1[0-4])$/.test(id)) id = "1";
    if (!conservar) preparar(id);
    vistaActual = id;
    todos(".vista").forEach(function (v) { v.hidden = v.getAttribute("data-vista") !== id; });
    todos(".recorrido-maqueta [data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === id) {
        b.setAttribute("aria-current", "true");
        b.parentNode.scrollLeft = b.offsetLeft - 90;
      } else b.removeAttribute("aria-current");
    });
    if (id === "1") renderInicio();
    if (id === "2") renderFicha();
    if (id === "3" || id === "4") renderMov(id, id === "3" ? "admin" : "local");
    if (id === "5") renderBandeja();
    if (id === "6" || id === "7") renderVarios(id);
    if (id === "8" || id === "9" || id === "10") renderSocio(id);
    if (id === "11" || id === "12") renderPase(id);
    if (id === "13" || id === "14") renderCierre(id);
    el("nota-sociedad").hidden = ["8", "9", "10"].indexOf(id) === -1;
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
    btnTema.addEventListener("click", function () {
      var nuevo = temaActual() === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", nuevo);
      try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
      pintarTema(btnTema);
    });

    document.addEventListener("click", function (evento) {
      var objetivo = evento.target;
      if (!(objetivo instanceof Element)) return;
      function cerca(sel) { return objetivo.closest(sel); }
      var b;
      if ((b = cerca(".menu-lateral-boton"))) {
        var nav = el("menu-nav-principal"), abierto = nav.getAttribute("data-abierto") === "true";
        nav.setAttribute("data-abierto", abierto ? "false" : "true");
        b.setAttribute("aria-expanded", abierto ? "false" : "true");
      } else if ((b = cerca("[data-grupo]"))) {
        var gid = b.getAttribute("data-grupo");
        abiertos[gid] = !abiertos[gid];
        renderMenu();
        document.querySelector('[data-grupo="' + gid + '"]').focus();
      } else if ((b = cerca(".selector-actual"))) {
        var cont = document.querySelector(".selector-empresa"), ab = cont.getAttribute("data-abierto") === "true";
        cont.setAttribute("data-abierto", ab ? "false" : "true");
        b.setAttribute("aria-expanded", ab ? "false" : "true");
        el("selector-lista-empresas").hidden = ab;
      } else if ((b = cerca(".selector-opcion"))) {
        cerrarSelector();
        if (b.getAttribute("aria-pressed") !== "true") nota("La maqueta muestra siempre Café Ejemplo.");
      } else if ((b = cerca("[data-abrir]"))) {
        S.ficha.id = b.getAttribute("data-abrir");
        mostrarEstado("2", true);
      } else if (cerca("[data-a-bandeja]")) {
        S.filtro = true; S.abierto = "";
        mostrarEstado("5", true);
      } else if (cerca("[data-ver-todo]")) {
        S.filtro = false; S.abierto = "";
        renderBandeja();
      } else if ((b = cerca("[data-corregir]"))) {
        var cual = b.getAttribute("data-corregir");
        S.abierto = S.abierto === cual ? "" : cual;
        renderBandeja();
        (S.abierto ? el("cuenta-" + cual) : document.querySelector('[data-corregir="' + cual + '"]')).focus();
      } else if ((b = cerca("[data-guardar]"))) {
        guardarCuenta(b.getAttribute("data-guardar"));
      } else if (cerca("[data-socio-efectivo]")) {
        S.borrador = borradorSocio("efectivo");
        S.borrador.fecha = diaMasBajo().fecha;
        mostrarEstado("9", true);
      } else if (cerca("[data-confirmar-pase]")) {
        anotarPase(pendiente(S.pase));
        S.exito = aviso("ok", "Pase anotado", "En la caja administración deberían quedar " + fmt(suma(S.admin)) + ".");
        mostrarEstado("6", true);
      } else if ((b = cerca("[data-nota]"))) {
        nota(b.getAttribute("data-nota"));
        cerrarMenu();
        cerrarSelector();
      } else if ((b = cerca("[data-ir]"))) {
        evento.preventDefault();
        var destino = b.getAttribute("data-ir"), enRecorrido = !!b.closest(".recorrido-maqueta");
        // El menú abre la Bandeja completa; desde la ficha se abre filtrada a la caja local.
        if (!enRecorrido && destino === "5") { S.filtro = false; S.abierto = ""; }
        if (!enRecorrido && destino === "8") S.borrador = null;
        mostrarEstado(destino, !enRecorrido);
      }
    });
    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") { cerrarMenu(); cerrarSelector(); }
    });
    window.addEventListener("hashchange", function () { mostrarEstado(location.hash.slice(1)); });
    mostrarEstado(location.hash.slice(1), false, true);
  });
})();
