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
      { tipo: "item", clave: "cierre", etiqueta: "Cierre del mes", icono: "cierre", vista: "12" }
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
      enFudo: "Cargá el pago en Fudo como salida de caja.", cargado: "salida", baja: "lo que le debés"
    },
    clientes: {
      plural: "Clientes", min: "clientes", etiqueta: "Cliente", saldo: "Te debe", saldoMin: "Te debe",
      accion: "Registrar cobro", cosa: "cobro", Cosa: "Cobro", otra: "Venta a cuenta",
      movs: "Ventas a cuenta y cobros", importe: "Importe que te paga", medio: "¿Dónde entró el cobro?",
      queda: "Queda por cobrar", regla: "Baja la deuda. No se cuenta otra vez como venta.",
      enFudo: "Cargá el cobro en Fudo como entrada de caja.", cargado: "entrada", baja: "lo que te debe"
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
  function asignar(p, lado, id) {
    p.resuelto = lado + ":" + id;
    return anotarEnFicha(lado, id, p.fecha, "Caja local · vino de Fudo", p.importe);
  }
  function anotarSocio(b) {
    var prov = b.tipo === "proveedor";
    var destino = prov ? entidad("proveedores", b.destino).nombre : gasto(b.destino).nombre;
    S.varios.push({
      fecha: b.fecha, importe: b.importe, icono: "persona",
      titulo: b.quien + " pagó con su plata", detalle: destino + (b.detalle ? " · " + b.detalle : "")
    });
    if (prov) anotarEnFicha("proveedores", b.destino, b.fecha, "Lo pagó " + b.quien + " con su plata", b.importe);
  }
  function gasto(id) { return GASTOS.filter(function (g) { return g.id === id; })[0]; }
  function borradorSocio() {
    return { quien: "Ana Ejemplo", tipo: "gasto", destino: "mantenimiento", importe: 5200000, fecha: "24/11/2026", detalle: "Reparación de la máquina de café" };
  }

  // Cada estado del recorrido arranca siempre igual. Con los botones, lo anotado se conserva.
  function preparar(id) {
    var n = Number(id);
    DATOS = datosIniciales();
    S = {
      ficha: { lado: "proveedores", id: "distribuidora" }, exito: "", buscado: null, abierto: "", borrador: null, pase: "p3",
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
    if (n === 5) { S.buscado = { lado: "proveedores", id: "distribuidora" }; S.abierto = "p2"; }
    if (n >= 6) asignar(pendiente("p2"), "proveedores", "distribuidora");
    if (n === 7) { S.varios = []; S.admin = []; }
    if (n === 9) S.borrador = borradorSocio();
    if (n >= 11) {
      asignar(pendiente("p1"), "clientes", "coworking");
      anotarPase(pendiente("p3"));
      anotarPase(pendiente("p4"));
    }
    if (n >= 12) anotarSocio(borradorSocio());
    if (n === 13) {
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
    if (vistaActual === "12" || vistaActual === "13") return "cierre";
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

  // ---------- Inicio ----------
  function llenarInicio() {
    ["clientes", "proveedores"].forEach(function (lado) {
      var conSaldo = DATOS[lado].filter(function (e) { return saldoDe(e) > 0; });
      document.querySelector('[data-dato="total-' + lado + '"]').textContent = fmt(conSaldo.reduce(function (s, e) { return s + saldoDe(e); }, 0));
      document.querySelector('[data-dato="meta-' + lado + '"]').textContent = DATOS[lado].length + " " + lado + " · " + conSaldo.length + " con saldo";
    });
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

    var buscado = pendientes().filter(function (p) { return p.nombra === ent.id; })[0];
    el("mov-fudo").innerHTML =
      '<div class="aviso">' + icono("importar") + "<div><h3>La caja local se mueve desde Fudo</h3><p>" + T.enFudo + " Cuando llega a finperz, se lo asignás a " + esc(ent.nombre) +
      " en la Bandeja y baja " + T.baja + ". Acá no se escribe el importe: así la caja local siempre coincide con Fudo.</p></div></div>" +
      (buscado
        ? '<div class="cl-hallado"><p class="label">/ Ya está en la Bandeja :</p><div class="cl-hallado-linea"><strong>' + esc(buscado.texto) + '</strong><span class="cl-num">' + fmt(buscado.importe) +
          '</span></div><p class="ayuda">Fudo · ' + buscado.fecha + " · Efectivo</p></div>"
        : '<p class="ayuda">En la Bandeja no hay ningún movimiento de Fudo que nombre a ' + esc(ent.nombre) + ". Si lo acabás de cargar, volvé a importar Fudo.</p>") +
      '<div class="acciones-resultado cp-mov-acciones">' + boton(buscado ? "Asignarlo en la Bandeja" : "Buscarlo en la Bandeja", "data-a-bandeja") + boton("Cancelar", 'data-ir="2"', "btn-sec") + "</div>";

    function leer() { return { importe: parsearImporte(el("mov-importe").value), fecha: el("mov-fecha").value.trim(), medio: elegido("medio") }; }
    function extraAdmin(d) { return { fecha: d.fecha, importe: esCli ? d.importe : -d.importe }; }
    function actualizar() {
      var d = leer(), local = d.medio === "local";
      el("mov-amano").hidden = local;
      el("mov-fudo").hidden = !local;
      el("mov-error").textContent = "";
      var importe = local ? (buscado ? Math.abs(buscado.importe) : 0) : d.importe;
      var queda = saldo - importe;
      var html = '<section class="tarjeta cp-mov-resumen"><p class="label">/ Cómo queda la cuenta :</p><h3>' + esc(ent.nombre) + '</h3><dl class="cp-res-lista">' +
        renglon("Saldo actual", fmt(saldo)) + renglon(local && buscado ? "Si le asignás ese " + T.cosa : "Este " + T.cosa, local && !buscado ? "Está en Fudo" : fmt(-importe)) +
        renglon(queda < 0 ? "Queda a favor" : T.queda, fmt(Math.abs(queda)), "cp-res-total") + '</dl><p class="ayuda">' + T.regla + "</p></section>";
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

  // ---------- 5 · Bandeja ----------
  function opcionesCuenta(p) {
    var sale = p.importe < 0, lado = sale ? "proveedores" : "clientes", b = S.buscado;
    function grupo(nombre, lista) { return '<optgroup label="' + nombre + '">' + lista.join("") + "</optgroup>"; }
    function op(valor, texto, sel) { return '<option value="' + valor + '"' + (sel ? " selected" : "") + ">" + esc(texto) + "</option>"; }
    return op("", "Elegí una cuenta") +
      grupo(sale ? "Proveedores" : "Clientes", DATOS[lado].map(function (e) { return op(lado + ":" + e.id, e.cod + " " + e.nombre, b && b.lado === lado && b.id === e.id); })) +
      grupo("Cajas", [op("pase", ADMIN)]) +
      (sale ? grupo("Gastos", GASTOS.map(function (g) { return op("gasto:" + g.id, g.cod + " " + g.nombre); })) : "");
  }
  function efectoCuenta(p, valor) {
    if (!valor) return "";
    var partes = valor.split(":");
    if (valor === "pase") return '<p class="ayuda">La caja administración pasa de ' + fmt(suma(S.admin)) + " a " + fmt(suma(S.admin) - p.importe) + ".</p>" + avisoAdmin({ fecha: p.fecha, importe: -p.importe });
    if (partes[0] === "gasto") return '<p class="ayuda">Suma ' + fmt(Math.abs(p.importe)) + " a los gastos de noviembre.</p>";
    var ent = entidad(partes[0], partes[1]), T = TEXTOS[partes[0]], s = saldoDe(ent), q = s - Math.abs(p.importe);
    return '<dl class="cp-res-lista">' + renglon(T.saldo + " a " + ent.nombre, fmt(s)).replace("Te debe a ", "Te debe ") + renglon("Este " + T.cosa, fmt(-Math.abs(p.importe))) +
      renglon(q < 0 ? "Queda a favor" : T.queda, fmt(Math.abs(q)), "cp-res-total") + "</dl>" +
      (q < 0 ? aviso("malo", "Es más que la deuda", "Sobran " + fmt(-q) + ". Revisá que sea esta persona.") : "");
  }
  function renderBandeja() {
    var lista = pendientes(), b = S.buscado, quien = b && entidad(b.lado, b.id);
    if (b) {
      lista = lista.filter(function (p) { return (p.importe < 0) === (b.lado === "proveedores"); });
      lista.sort(function (x, y) { return (y.nombra === b.id) - (x.nombra === b.id) || porFecha(x, y); });
    }
    var T = b && TEXTOS[b.lado];
    el("vista-5").innerHTML = (b ? volver("Volver a la ficha de " + quien.nombre, "2") : "") + cabecera("Bandeja · Café Ejemplo", "Bandeja", "") + exito() +
      '<div class="cp-tabs"><span class="cp-tab" aria-current="page">Para revisar (' + pendientes().length + ')</span><button class="cp-tab" type="button" data-nota="Los ya resueltos se ven en la app real.">Ya resueltos</button></div>' +
      (b ? '<div class="aviso cl-filtro">' + icono("buscar") + "<div><h3>Buscás un " + T.cosa + (b.lado === "clientes" ? " de " : " a ") + esc(quien.nombre) + "</h3><p>Te mostramos las " + T.cargado + "s de caja que vinieron de Fudo. " +
        '<button class="enlace-boton" type="button" data-ver-todo>Ver toda la Bandeja</button></p></div></div>' : "") +
      (lista.length ? "" : '<section class="tarjeta"><h3>No hay nada para revisar</h3><p class="ayuda">' + (b ? "Si el " + T.cosa + " falta, cargalo en Fudo y volvé a importarlo." : "Todo lo que vino de Fudo ya tiene su cuenta.") + "</p></section>") +
      lista.map(function (p) {
        var abierto = S.abierto === p.id;
        return '<article class="tarjeta cl-propuesta"><div class="cl-propuesta-cab"><div><p class="fecha-mono">' + p.fecha + ' · Fudo · Movimientos de caja</p><h3>' + esc(p.texto) +
          '</h3></div><p class="cl-num">' + (p.importe > 0 ? "+\u00a0" : "") + fmt(p.importe) + '</p></div><p class="ayuda">Medio de pago · Efectivo · Caja local<br>Sin cuenta propuesta</p>' +
          (b && p.nombra === b.id ? '<p><span class="etiqueta etiqueta-ok">Nombra a ' + esc(quien.nombre) + "</span></p>" : "") +
          (abierto
            ? '<div class="cl-corregir"><div class="cp-campo"><label for="cuenta-' + p.id + '">Cuenta</label><select id="cuenta-' + p.id + '" data-cuenta="' + p.id + '">' + opcionesCuenta(p) + '</select></div><div data-efecto aria-live="polite">' +
              efectoCuenta(p, b ? b.lado + ":" + b.id : "") + '</div><p class="cp-error" role="alert"></p><div class="acciones-resultado">' + boton("Guardar y confirmar", 'data-guardar="' + p.id + '"') + boton("Cancelar", 'data-corregir=""', "btn-sec") + "</div></div>"
            : '<div class="acciones-resultado">' + boton("Corregir", 'data-corregir="' + p.id + '"', "btn-sec btn-chico") +
              (p.importe < 0 ? boton("Asignar a una persona", 'data-nota="Ya existe para retiros de socios y no cambia. Para un proveedor se usa «Corregir»."', "btn-sec btn-chico") : "") +
              boton("Enseñar una regla", 'data-nota="Las reglas ya existen y no cambian."', "btn-sec btn-chico") + "</div>") + "</article>";
      }).join("");
  }
  function guardarCuenta(id) {
    var p = pendiente(id), sel = el("cuenta-" + id), valor = sel.value;
    if (!valor) { sel.closest(".cl-corregir").querySelector(".cp-error").textContent = "Elegí una cuenta."; sel.focus(); return; }
    var partes = valor.split(":");
    S.abierto = "";
    if (partes[0] === "proveedores" || partes[0] === "clientes") {
      var ent = asignar(p, partes[0], partes[1]), T = TEXTOS[partes[0]];
      S.exito = aviso("ok", T.Cosa + " asignado a " + ent.nombre, fmt(Math.abs(p.importe)) + (partes[0] === "clientes" ? " en" : " desde") + " la caja local. " + textoQueda(partes[0], ent));
      S.ficha = { lado: partes[0], id: partes[1] };
      S.buscado = null;
      mostrarEstado("2", true);
      return;
    }
    if (valor === "pase") anotarPase(p); else p.resuelto = valor;
    S.exito = aviso("ok", "Movimiento confirmado", valor === "pase" ? "Quedó como un pase entre cajas. Lo ves en Movimientos financieros varios." : fmt(Math.abs(p.importe)) + " en " + gasto(partes[1]).nombre + ".");
    renderBandeja();
    window.scrollTo(0, 0);
  }

  // ---------- 6 y 7 · Movimientos financieros varios ----------
  function renderVarios(n) {
    var lista = S.varios.slice().sort(porFecha).reverse();
    var acciones = '<div class="cl-acciones">' +
      [["8", "persona", "Un socio pagó con su plata", "Un gasto o un proveedor que no salió de ninguna caja."],
        ["10", "flecha", "Pasar plata entre la caja local y la caja administración", "Elegís el movimiento que ya cargaste en Fudo."]].map(function (a) {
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
        : '<section class="tarjeta cl-vacia"><p class="label">/ Lo anotado en noviembre :</p><h3>Todavía no anotaste nada</h3><p class="ayuda">Cuando un socio pague algo o pases plata de una caja a la otra, lo vas a ver acá.</p></section>');
  }

  // ---------- 8 y 9 · Un socio pagó con su plata ----------
  function renderSocio() {
    var b = S.borrador || borradorSocio();
    el("vista-8").innerHTML = volver("Volver a movimientos varios", "6") + cabecera("Movimientos financieros varios · Socios", "Un socio pagó con su plata", "No sale de ninguna caja del negocio.") +
      '<form class="tarjeta cp-mov-form cl-angosto" id="form-socio" novalidate><div class="cp-campo"><label for="socio-quien">¿Quién puso la plata?</label><select id="socio-quien"><option>Ana Ejemplo</option></select><p class="ayuda">Titular de Café Ejemplo</p></div>' +
      '<fieldset class="cp-medios cl-dos"><legend>¿Qué pagó?</legend>' + opcion("socio-tipo", "gasto", "Un gasto", "Se anota como gasto de noviembre", "", b.tipo === "gasto") +
      opcion("socio-tipo", "proveedor", "Una deuda con un proveedor", "Baja lo que le debés", "", b.tipo === "proveedor") + "</fieldset>" +
      '<div class="cp-campo"><label for="socio-destino" id="socio-destino-lbl"></label><select id="socio-destino"></select></div>' +
      '<div class="cp-form-fila">' + campoImporte("socio-importe", "Importe", b.importe) + campo("socio-fecha", "Fecha", b.fecha, ' inputmode="numeric"') + "</div>" + campo("socio-detalle", "Detalle (opcional)", b.detalle) +
      '<p class="ayuda">Si ese pago también está en Fudo, no lo cargues acá: resolvelo en la Bandeja para no contarlo dos veces.</p>' +
      '<p class="cp-error" id="socio-error" role="alert"></p><div class="acciones-resultado cp-mov-acciones"><button class="btn btn-ink" type="submit">Ver el resumen</button>' + boton("Cancelar", 'data-ir="6"', "btn-sec") + "</div></form>";
    function destinos() {
      var prov = elegido("socio-tipo") === "proveedor";
      el("socio-destino-lbl").textContent = prov ? "Proveedor" : "Tipo de gasto";
      el("socio-destino").innerHTML = (prov ? DATOS.proveedores.filter(function (e) { return saldoDe(e) > 0; }).map(function (e) { return [e.id, e.nombre + " · le debés " + fmt(saldoDe(e))]; })
        : GASTOS.map(function (g) { return [g.id, g.nombre]; })).map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === b.destino ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("");
    }
    destinos();
    todos('input[name="socio-tipo"]').forEach(function (r) { r.addEventListener("change", destinos); });
    el("form-socio").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var nuevo = { quien: el("socio-quien").value, tipo: elegido("socio-tipo"), destino: el("socio-destino").value, importe: parsearImporte(el("socio-importe").value), fecha: el("socio-fecha").value.trim(), detalle: el("socio-detalle").value.trim() };
      if (nuevo.importe <= 0) { el("socio-error").textContent = "Poné un importe mayor que cero."; el("socio-importe").focus(); return; }
      if (!fechaValida(nuevo.fecha)) { el("socio-error").textContent = "Poné una fecha de noviembre de 2026, por ejemplo 24/11/2026."; el("socio-fecha").focus(); return; }
      S.borrador = nuevo;
      mostrarEstado("9", true);
    });
  }
  function renderResumen() {
    var b = S.borrador;
    if (!b) { b = S.borrador = borradorSocio(); }
    var prov = b.tipo === "proveedor", ent = prov && entidad("proveedores", b.destino), g = !prov && gasto(b.destino);
    var queda = prov && saldoDe(ent) - b.importe;
    el("vista-9").innerHTML = volver("Volver a cambiar los datos", "8") + cabecera("Movimientos financieros varios · Socios", "Revisá antes de confirmar", "") +
      '<div class="cp-mov-grid"><section class="tarjeta cp-mov-form"><dl class="cp-res-lista cl-datos">' + renglon("Puso la plata", b.quien) + renglon("Pagó", prov ? "Deuda con " + ent.nombre : g.nombre) +
      (b.detalle ? renglon("Detalle", b.detalle) : "") + renglon("Fecha", b.fecha) + renglon("Importe", fmt(b.importe), "cp-res-total") + "</dl>" +
      '<h3>Qué cambia</h3><ul class="cl-cambios"><li>' + icono("check") + "<span>" + (prov
        ? (queda < 0 ? "La cuenta de " + esc(ent.nombre) + " queda con " + fmt(-queda) + " a favor: el pago es más que la deuda." : "Lo que le debés a " + esc(ent.nombre) + " baja de " + fmt(saldoDe(ent)) + " a " + fmt(queda) + ".")
        : "Se suman " + fmt(b.importe) + " a los gastos de noviembre.") + "</span></li><li>" + icono("check") + "<span>Queda como plata que " + esc(b.quien) + " puso en el negocio. El negocio no se la debe.</span></li><li>" + icono("check") +
      "<span>Ninguna caja cambia. No cuenta como venta.</span></li><li>" + icono("check") + "<span>En Mis finanzas de " + esc(b.quien) + " queda anotado que puso esa plata en Café Ejemplo.</span></li></ul>" +
      asiento(prov ? ent.cod + " " + ent.nombre : g.cod + " " + g.nombre, "3.1.01 Capital (aporte de " + b.quien + ")") +
      '<div class="acciones-resultado cp-mov-acciones">' + boton("Confirmar", "data-confirmar-socio") + boton("Cambiar los datos", 'data-ir="8"', "btn-sec") + "</div></section>" +
      '<aside class="tarjeta cp-mov-resumen cl-despues"><p class="label">/ Si fuera una sociedad :</p><h3>La sociedad se la debe al socio</h3><p class="ayuda">Café Ejemplo es unipersonal: el negocio y Ana son la misma persona. En una sociedad, el pago queda anotado en la cuenta de ese socio como plata que la sociedad le debe. No cambia cuánto tiene cada socio de la empresa.</p></aside></div>';
  }

  // ---------- 10 y 11 · Pasar plata entre las cajas ----------
  function renderPase(n) {
    var lista = pendientes();
    var cab = volver("Volver a movimientos varios", "6") + cabecera("Movimientos financieros varios · Cajas", "Pasar plata entre las cajas", "Elegí el movimiento de Fudo con el que pasaste la plata.");
    if (!lista.length) {
      el("vista-" + n).innerHTML = volver("Volver a movimientos varios", "6") + cabecera("Movimientos financieros varios · Cajas", "Pasar plata entre las cajas", "") +
        '<section class="tarjeta cl-vacia"><p class="label">/ De Fudo, sin resolver :</p><h3>No hay movimientos para elegir</h3><p class="ayuda">El pase se carga primero en Fudo, porque ahí se mueve la caja local:</p><ul class="cl-lista"><li>Si sacaste plata de la caja local, cargá una salida.</li><li>Si pusiste plata en la caja local, cargá una entrada.</li></ul><p class="ayuda">Después volvé a importar Fudo y elegilo acá.</p><div class="acciones-resultado">' +
        boton("Importar Fudo", 'data-nota="Abre Importadores → Puntos de venta → Fudo, que ya existe."') + boton("Volver", 'data-ir="6"', "btn-sec") + "</div></section>";
      return;
    }
    if (!lista.some(function (p) { return p.id === S.pase; })) S.pase = lista[0].id;
    el("vista-" + n).innerHTML = cab +
      '<div class="cp-mov-grid"><section class="tarjeta cp-mov-form"><fieldset class="cp-medios"><legend>Movimientos de Fudo sin resolver</legend>' + lista.map(function (p) {
        return '<label class="cp-opcion cl-pase"><input type="radio" name="pase" value="' + p.id + '"' + (p.id === S.pase ? " checked" : "") + '><span class="cp-opcion-txt"><strong>' + esc(p.texto) + "</strong><small>" + p.fecha + " · " +
          (p.importe < 0 ? "Salió de la caja local" : "Entró a la caja local") + '</small></span><span class="cl-num">' + (p.importe > 0 ? "+\u00a0" : "") + fmt(p.importe) + "</span></label>";
      }).join("") + '</fieldset><div id="pase-aviso" aria-live="polite"></div><div class="acciones-resultado cp-mov-acciones">' + boton("Anotar el pase", "data-confirmar-pase") + boton("Cancelar", 'data-ir="6"', "btn-sec") + '</div></section><aside class="cl-lado" id="pase-queda" aria-live="polite"></aside></div>';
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

  // ---------- 12 y 13 · Cierre del mes ----------
  function renderCierre(n) {
    var bajo = diaMasBajo(), falta = bajo.saldo < 0, quedan = pendientes().length, listo = !falta && !quedan, corrido = 0;
    function control(ok, titulo, detalle) {
      return '<li><span class="cl-control-ico' + (ok ? "" : " es-malo") + '">' + icono(ok ? "check" : "alerta") + "</span><span><strong>" + esc(titulo) + "</strong><small>" + esc(detalle) + '</small></span><span class="etiqueta ' + (ok ? "etiqueta-ok" : "etiqueta-malo") + '">' + (ok ? "Completo" : "Revisar") + "</span></li>";
    }
    function dato(t, v, d, malo) { return '<div class="cl-dato' + (malo ? " es-malo" : "") + '"><p class="cl-dato-t">' + t + '</p><p class="cl-dato-n">' + v + "</p>" + (d ? '<p class="ayuda">' + d + "</p>" : "") + "</div>"; }
    el("vista-" + n).innerHTML = cabecera("Cierre del mes · Café Ejemplo", "Cierre de noviembre 2026", "") + exito() +
      (falta ? '<section class="aviso aviso-malo cl-frena">' + icono("alerta") + "<div><h3>La caja administración quedó en " + fmt(bajo.saldo) + " el " + corta(bajo.fecha) + "</h3><p>De una caja no puede salir más plata de la que tiene. Falta anotar algo o hay un dato mal cargado. No se resuelve con un motivo.</p>" +
        '<h4>¿Qué pasó?</h4><div class="cl-salidas">' +
        [["Falta anotar un pase de la caja local", "Lo elegís entre los movimientos de Fudo.", 'data-ir="10"'],
          ["Lo pagó un socio con su plata", "Corregí el pago del " + corta(bajo.fecha) + " en el Libro diario y anotalo como pago de un socio.", 'data-ir="8"'],
          ["La fecha, el importe o la caja está mal", "Corregí el movimiento en el Libro diario y cargalo bien.", 'data-nota="Abre el pago en el Libro diario, con «Corregir con reversa», que ya existe."'],
          ["La caja ya tenía plata al empezar", "Cargá el saldo inicial de la caja administración.", 'data-nota="Abre Configuración → Inicio del libro. No está dibujado en esta maqueta."']].map(function (o) {
          return '<button class="cl-accion" type="button" ' + o[2] + "><span><strong>" + o[0] + "</strong><small>" + o[1] + "</small></span>" + icono("flecha") + "</button>";
        }).join("") + "</div></div></section>" : "") +
      '<section class="tarjeta cl-caja"><h3>Caja local</h3><div class="cl-datos-grid">' + dato("Caja del libro", "$ 412.300,00") + dato("Caja según Fudo o arqueo", "$ 412.300,00") + dato("Diferencia", "$ 0,00") + "</div></section>" +
      '<section class="tarjeta cl-caja"><h3>Caja administración</h3><div class="cl-datos-grid cl-datos-dos">' + dato("Debería haber al 30/11", fmt(suma(S.admin)), "Según lo anotado. No hace falta contarla para cerrar.") +
      dato("El día con menos plata", fmt(bajo.saldo), "Al terminar el " + corta(bajo.fecha) + ".", falta) + "</div>" +
      '<details class="cp-asientos"' + (falta ? " open" : "") + '><summary>Ver los movimientos del mes</summary><table class="tabla cp-tabla"><thead><tr><th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col" class="num">Importe</th><th scope="col" class="num">Quedaba</th></tr></thead><tbody>' +
      S.admin.slice().sort(porFecha).map(function (m) {
        corrido += m.importe;
        return "<tr" + (corrido < 0 ? ' class="cl-fila-mala"' : "") + '><td class="fecha" data-etiqueta="Fecha">' + m.fecha + '</td><td data-etiqueta="Movimiento">' + esc(m.texto) + '</td><td class="num" data-etiqueta="Importe">' + (m.importe > 0 ? "+ " : "") + fmt(m.importe) + '</td><td class="num" data-etiqueta="Quedaba">' + fmt(corrido) + "</td></tr>";
      }).join("") + "</tbody></table></details></section>" +
      '<section class="cl-tinta"><h3>' + (listo ? "Listo para aprobar" : "Todavía no cierra") + '</h3><ul class="cl-controles">' +
      control(true, "Caja del libro contra Fudo, día por día", "Es la caja local. Coincide todos los días.") +
      control(!falta, "Caja administración sin días en negativo", falta ? "Quedó en " + fmt(bajo.saldo) + " el " + corta(bajo.fecha) + "." : "Todos los días alcanzó la plata.") +
      control(true, "Ventas del libro contra Fudo, sin propinas", "Coinciden.") +
      control(!quedan, "Bandeja de revisión vacía", quedan ? (quedan === 1 ? "Queda 1 movimiento" : "Quedan " + quedan + " movimientos") + " por resolver." : "No queda nada por resolver.") +
      control(true, "Arqueos con motivo", "No quedan diferencias sin explicar.") + control(true, "Stock de fin de mes contado", "Contado el 30/11.") +
      '</ul><div class="acciones-resultado"><button class="btn cl-fuego" type="button"' + (listo ? ' data-nota="Sigue como hoy: pide el código del autenticador, aprueba y bloquea el mes."' : " disabled") + ">Cerrar noviembre</button>" +
      (quedan ? boton("Ir a la Bandeja", 'data-ir="5"', "cl-tinta-sec") : "") + "</div></section>";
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
    if (!/^([1-9]|1[0-3])$/.test(id)) id = "1";
    if (!conservar) preparar(id);
    vistaActual = id;
    todos(".vista").forEach(function (v) { v.hidden = v.getAttribute("data-vista") !== id; });
    todos(".recorrido-maqueta [data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === id) {
        b.setAttribute("aria-current", "true");
        b.parentNode.scrollLeft = b.offsetLeft - 90;
      } else b.removeAttribute("aria-current");
    });
    if (id === "1") llenarInicio();
    if (id === "2") renderFicha();
    if (id === "3" || id === "4") renderMov(id, id === "3" ? "admin" : "local");
    if (id === "5") renderBandeja();
    if (id === "6" || id === "7") renderVarios(id);
    if (id === "8") renderSocio();
    if (id === "9") renderResumen();
    if (id === "10" || id === "11") renderPase(id);
    if (id === "12" || id === "13") renderCierre(id);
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
        S.buscado = { lado: S.ficha.lado, id: S.ficha.id };
        var hallado = pendientes().filter(function (p) { return p.nombra === S.ficha.id; })[0];
        S.abierto = hallado ? hallado.id : "";
        mostrarEstado("5", true);
      } else if (cerca("[data-ver-todo]")) {
        S.buscado = null; S.abierto = "";
        renderBandeja();
      } else if ((b = cerca("[data-corregir]"))) {
        S.abierto = b.getAttribute("data-corregir");
        renderBandeja();
        if (S.abierto) el("cuenta-" + S.abierto).focus();
      } else if ((b = cerca("[data-guardar]"))) {
        guardarCuenta(b.getAttribute("data-guardar"));
      } else if (cerca("[data-confirmar-socio]")) {
        anotarSocio(S.borrador);
        S.exito = aviso("ok", "Pago de " + S.borrador.quien + " anotado", fmt(S.borrador.importe) + ". Ninguna caja cambió.");
        S.borrador = null;
        mostrarEstado("6", true);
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
        // El menú abre la Bandeja completa; desde la ficha se abre buscando a esa persona.
        if (!enRecorrido && destino === "5") { S.buscado = null; S.abierto = ""; }
        if (!enRecorrido && destino === "8" && vistaActual !== "9") S.borrador = null;
        mostrarEstado(destino, !enRecorrido);
      }
    });
    document.addEventListener("change", function (evento) {
      var sel = evento.target;
      if (!(sel instanceof HTMLSelectElement) || !sel.hasAttribute("data-cuenta")) return;
      var caja = sel.closest(".cl-corregir");
      caja.querySelector("[data-efecto]").innerHTML = efectoCuenta(pendiente(sel.getAttribute("data-cuenta")), sel.value);
      caja.querySelector(".cp-error").textContent = "";
    });
    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") { cerrarMenu(); cerrarSelector(); }
    });
    window.addEventListener("hashchange", function () { mostrarEstado(location.hash.slice(1)); });
    mostrarEstado(location.hash.slice(1), false, true);
  });
})();
