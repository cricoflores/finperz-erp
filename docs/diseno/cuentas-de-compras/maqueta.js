// Maqueta · fichas #459 y #508: cuentas de compras (qué estás pagando y si lleva stock) y stock de fin de mes.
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

  var ESTADOS = ["Inicio", "Plan de cuentas", "Elegir qué pagás", "¿Lleva stock?", "Resumen con stock", "Resumen sin stock",
    "Gasto sin stock", "Cuentas creadas", "Stock de fin de mes", "Costo calculado", "Conteo que no cierra", "Cuenta que ya existe",
    "Nombre repetido", "Stock guardado", "Casillero vacío", "Pasar a llevar stock", "Había y no se cargó", "Detalle con stock", "Solo lectura",
    "Desde qué mes", "Resumen con el mes", "Compras de un mes anterior", "Falta contar noviembre"];

  // #508 · Meses que se pueden ofrecer: solo los abiertos, del más viejo al mes en curso.
  var MESES = { noviembre: "Es el más viejo sin cerrar.", diciembre: "Es el mes en curso." };

  // Los seis tipos de la ficha. «rubro» es dónde se crea una cuenta nueva.
  var TIPOS = [
    { id: "mercaderia", n: "Mercadería e insumos", d: "Lo que vendés o usás para prepararlo.", rubro: "5.1", renglon: "Mercadería", ej: "Ej. Hielo" },
    { id: "personal", n: "Sueldos y personal", d: "Sueldos, cargas sociales, personal eventual.", rubro: "5.2", renglon: "Personal", ej: "Ej. Uniformes" },
    { id: "administrativo", n: "Administrativo", d: "Alquiler, luz, honorarios.", rubro: "5.3", renglon: "Administrativos", ej: "Ej. Fumigación" },
    { id: "comercial", n: "Comercial", d: "Publicidad, promociones, volantes.", rubro: "5.3", renglon: "Comercialización", ej: "Ej. Volantes" },
    { id: "financiero", n: "Bancario y financiero", d: "Intereses y cargos financieros.", rubro: "5.5", renglon: "Intereses y costos financieros", ej: "Ej. Intereses por mora" },
    { id: "impuestos", n: "Impuestos", d: "Monotributo, Ingresos Brutos, tasas.", rubro: "5.4", ej: "Ej. Sellos" }
  ];
  // Correspondencia de la ficha (Experto Contable y Arquitecto). Lo que no figura queda «Sin clasificar», a la vista.
  var TIPO_DE_CUENTA = { "5.3.05": "comercial", "5.3.09": "comercial", "5.3.06": "financiero", "5.5.01": "financiero", "5.5.02": "financiero", "5.5.04": "financiero" };
  ["01", "02", "03", "04", "07", "10", "11", "12", "13", "14", "15"].forEach(function (c) { TIPO_DE_CUENTA["5.3." + c] = "administrativo"; });
  // No son algo que se paga: no se les pide clasificación.
  var NO_SE_PAGA = ["5.3.08", "5.5.03", "5.6.01", "5.6.02"];

  // código | nombre | renglón del Resultado | p: propia, i: inactiva, g: agrupa otras
  var PLAN = [
    "1|ACTIVO||g",
    "1.1|Activo corriente||g",
    "1.1.01|Disponibilidades||g",
    "1.1.01.01|Efectivo en poder (caja)||",
    "1.1.01.02|Efectivo en otras monedas||",
    "1.1.01.03|Bancos y plataformas||",
    "1.1.01.04|Cajas de locales||",
    "1.1.01.05|Valores a depositar (cheques al día)||",
    "1.1.01.06|Saldos a liquidar||",
    "1.1.01.06.01|Payway a acreditar||",
    "1.1.01.06.02|Getnet a acreditar||",
    "1.1.01.06.03|Nave a acreditar||",
    "1.1.01.06.04|Mercado Pago Delivery a acreditar||",
    "1.1.01.06.05|PedidosYa a acreditar||",
    "1.1.01.06.06|Rappi a acreditar||",
    "1.1.01.06.07|Uber Eats a acreditar||",
    "1.1.02|Inversiones de corto plazo||",
    "1.1.03|Créditos por ventas||g",
    "1.1.03.01|Cuentas corrientes de clientes||",
    "1.1.03.02|Cheques diferidos en cartera||",
    "1.1.04|Préstamos y cuentas de socios||",
    "1.1.05|Otros créditos||g",
    "1.1.05.01|Adelantos al personal||",
    "1.1.05.02|Retenciones y percepciones de IIBB (SIRCREB)||",
    "1.1.05.03|Retenciones y percepciones de IVA y Ganancias||",
    "1.1.05.04|IVA crédito fiscal||i",
    "1.1.05.05|IVA saldo técnico||i",
    "1.1.05.06|IVA libre disponibilidad||i",
    "1.1.05.07|Anticipos de utilidades/dividendos||g",
    "1.1.06|Bienes de cambio||g",
    "1.1.06.01|Mercaderías e insumos||",
    "1.2|Activo no corriente||g",
    "1.2.01|Bienes de uso||",
    "1.2.02|Amortización acumulada||",
    "1.2.03|Inversiones de largo plazo||",
    "1.2.04|Intangibles||",
    "1.2.05|Depósitos en garantía||",
    "2|PASIVO||g",
    "2.1|Pasivo corriente||g",
    "2.1.01|Deudas comerciales||g",
    "2.1.01.01|Proveedores||",
    "2.1.01.02|Servicios y gastos devengados a pagar||",
    "2.1.01.03|Cheques diferidos emitidos a pagar||",
    "2.1.02|Tarjetas de crédito a pagar||",
    "2.1.03|Remuneraciones y cargas sociales||g",
    "2.1.03.01|Sueldos y jornales a pagar||",
    "2.1.03.02|Cargas sociales a pagar||",
    "2.1.03.03|SAC a pagar (provisión)||",
    "2.1.03.04|Vacaciones a pagar (provisión)||",
    "2.1.04|Deudas fiscales||g",
    "2.1.04.01|Monotributo a pagar||",
    "2.1.04.02|Tasa municipal a pagar||",
    "2.1.04.03|IIBB a pagar||",
    "2.1.04.04|IVA débito fiscal||i",
    "2.1.04.05|IVA a pagar||i",
    "2.1.05|Préstamos de corto plazo||g",
    "2.1.05.01|Intereses a pagar||",
    "2.1.06|Otras deudas||g",
    "2.1.06.01|Propinas a distribuir||",
    "2.1.06.02|Señas de clientes||",
    "2.1.06.03|Deudas con socios||",
    "2.1.06.04|Utilidades/dividendos a pagar||g",
    "2.2|Pasivo no corriente||g",
    "2.2.01|Préstamos de largo plazo||",
    "3|PATRIMONIO NETO||g",
    "3.1|Capital||g",
    "3.1.01|Capital||",
    "3.1.02|Cuentas particulares (retiros y aportes)||g",
    "3.1.02.01|Cuenta particular del titular (retiros y aportes)||",
    "3.2|Resultados||g",
    "3.2.01|Resultados acumulados||",
    "3.2.02|Resultado del ejercicio||",
    "4|INGRESOS||g",
    "4.1|Ventas||g",
    "4.1.01|Ventas de salón|Ventas de salón|",
    "4.1.02|Ventas por delivery y apps|Ventas por delivery y apps|",
    "4.1.03|Descuentos y promociones de apps|Descuentos y promociones de apps|",
    "4.2|Otros ingresos||g",
    "4.2.01|Otros ingresos operativos|Otros ingresos operativos|",
    "4.2.02|Intereses ganados|Intereses ganados|",
    "4.3|Ingresos extraordinarios||g",
    "4.3.01|Ingresos extraordinarios|Ingresos extraordinarios|",
    "5|EGRESOS||g",
    "5.1|Costo de ventas||g",
    "5.1.01|Costo de mercadería vendida|Mercadería|",
    "5.1.02|Descartables y envases|Descartables y envases|",
    "5.1.03|Otros costos de venta|Otros costos de venta|",
    "5.2|Gastos de personal||g",
    "5.2.01|Sueldos y jornales|Personal|",
    "5.2.02|Cargas sociales|Personal|",
    "5.2.03|SAC y vacaciones|Personal|",
    "5.2.04|Personal eventual|Personal|",
    "5.3|Gastos de funcionamiento||g",
    "5.3.01|Alquiler|Administrativos|",
    "5.3.02|Energía eléctrica|Administrativos|",
    "5.3.03|Gas, agua e internet|Administrativos|",
    "5.3.04|Mantenimiento y limpieza|Administrativos|",
    "5.3.05|Comisiones de tarjetas, QR y apps|Comisiones de tarjetas, QR y apps|",
    "5.3.06|Gastos bancarios e impuesto a débitos y créditos|Bancarios|",
    "5.3.07|Gastos varios|Administrativos|",
    "5.3.08|Amortizaciones|Depreciaciones y amortizaciones|",
    "5.3.09|Publicidad y promociones|Comercialización|",
    "5.3.10|Honorarios|Administrativos|",
    "5.3.11|Software y suscripciones|Administrativos|",
    "5.3.12|Seguros|Administrativos|",
    "5.3.13|Viáticos y movilidad|Administrativos|",
    "5.3.14|Librería y papelería|Administrativos|",
    "5.3.15|Reparaciones|Administrativos|",
    "5.4|Impuestos||g",
    "5.4.01|Monotributo – componente impositivo|Monotributo e Ingresos Brutos|",
    "5.4.02|Monotributo – aportes del titular|Monotributo e Ingresos Brutos|",
    "5.4.03|IIBB – régimen simplificado|Monotributo e Ingresos Brutos|",
    "5.4.04|Tasa municipal|Impuestos directos sobre ventas|",
    "5.5|Resultados financieros||g",
    "5.5.01|Intereses de préstamos|Intereses y costos financieros|",
    "5.5.02|Intereses y cargos de tarjetas|Intereses y costos financieros|",
    "5.5.03|Diferencia de cambio|Intereses y costos financieros|",
    "5.5.04|Costo financiero de ventas con tarjeta|Intereses y costos financieros|",
    "5.6|Otros resultados||g",
    "5.6.01|Diferencias de caja|Diferencias de caja y redondeo|",
    "5.6.02|Diferencias de redondeo|Diferencias de caja y redondeo|",
    "5.7|Gastos extraordinarios||g",
    "5.7.01|Gastos extraordinarios|Gastos extraordinarios|",
    "5.3.50|Alquiler de depósito|Administrativos|p",
    "5.1.50|Compras - Leche|Mercadería|p",
    "1.1.06.50|Stock - Leche||p",
    "5.1.51|Café en grano|Mercadería|p"
  ];

  // Compras inventadas de Café en grano en noviembre.
  var COMPRAS_CAFE = 30000000;
  var est = {};
  var relojNota = null;

  function pesos(centavos) {
    var abs = Math.abs(centavos);
    var entero = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, ".");
    return (centavos < 0 ? "−\u00a0" : "") + "$\u00a0" + entero + "," + ("0" + (abs % 100)).slice(-2);
  }
  // Devuelve centavos, o null si está vacío o no es un importe.
  function leerImporte(texto) {
    var t = String(texto || "").replace(/[\s$]/g, "");
    if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(t)) return null;
    var p = t.replace(/\./g, "").split(",");
    return Number(p[0]) * 100 + Number(((p[1] || "") + "00").slice(0, 2));
  }
  function nota(texto) {
    var n = $(".nota-app");
    n.textContent = texto;
    clearTimeout(relojNota);
    if (texto) relojNota = setTimeout(function () { n.textContent = ""; }, 6000);
  }

  // ---------- Tema ----------
  function aplicarTema(t) {
    document.documentElement.setAttribute("data-theme", t);
    var b = $(".selector-de-tema"), oscuro = t === "dark";
    b.innerHTML = oscuro ? SOL : LUNA;
    b.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
    b.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
  }
  function temaInicial() {
    var q = new URLSearchParams(location.search).get("tema");
    if (q === "oscuro") return "dark";
    if (q === "claro") return "light";
    try { var g = localStorage.getItem(CLAVE_TEMA); if (g === "dark" || g === "light") return g; } catch (e) {}
    return "light";
  }

  // ---------- Cuentas ----------
  function padreDe(codigo) { var i = codigo.lastIndexOf("."); return i < 0 ? null : codigo.slice(0, i); }
  function cuenta(codigo) { return est.cuentas.filter(function (c) { return c.codigo === codigo; })[0] || null; }
  function hijosDe(codigo) {
    return est.cuentas.filter(function (c) { return padreDe(c.codigo) === codigo; })
      .sort(function (a, b) { return Number(a.codigo.split(".").pop()) - Number(b.codigo.split(".").pop()); });
  }
  function esGrupo(c) { return c.grupo || hijosDe(c.codigo).length > 0; }
  function tipo(id) { return TIPOS.filter(function (t) { return t.id === id; })[0] || null; }
  function tipoInicial(codigo) {
    if (/^5\.1\./.test(codigo)) return "mercaderia";
    if (/^5\.2\./.test(codigo)) return "personal";
    if (/^5\.4\./.test(codigo)) return "impuestos";
    return TIPO_DE_CUENTA[codigo] || null;
  }
  function siguienteCodigo(padre) {
    var max = 49;
    hijosDe(padre).forEach(function (h) { max = Math.max(max, Number(h.codigo.split(".").pop())); });
    return padre + "." + (max + 1);
  }
  function normalizar(t) { return String(t || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " "); }
  function sinPrefijo(nombre) { return nombre.replace(/^(Compras|Stock) - /, ""); }
  function repetida(nombre) {
    var q = normalizar(sinPrefijo(nombre));
    return est.cuentas.filter(function (c) { return c.codigo[0] === "5" && !esGrupo(c) && normalizar(sinPrefijo(c.nombre)) === q; })[0] || null;
  }
  function parDe(codigo) { return est.pares.filter(function (p) { return p.compra === codigo || p.stock === codigo; })[0] || null; }
  function nombrePar(p) { return sinPrefijo(cuenta(p.stock).nombre); }
  function general() { return est.pares[0]; }

  function crearPar(codigoCompra, nombre, inicial, compras, desde) {
    var cod = siguienteCodigo("1.1.06");
    est.cuentas.push({ codigo: cod, nombre: "Stock - " + nombre, renglon: "", propia: true, activa: true, tipo: null });
    // Lo que ya estaba en Mercaderías e insumos se pasa: el total del stock no cambia.
    // Si se cuenta desde diciembre, noviembre queda como estaba: la cuenta no entra en su conteo.
    var enNoviembre = desde === "noviembre";
    if (enNoviembre) general().inicial -= inicial;
    est.pares.push({ compra: codigoCompra, stock: cod, inicial: enNoviembre ? inicial : 0, compras: enNoviembre ? compras : 0, desde: desde, alEmpezar: inicial });
    if (enNoviembre) { est.guardado = false; est.conteo = {}; }
    return cod;
  }
  function crearDesdeForm() {
    var f = est.form, t = tipo(f.tipo), cod = siguienteCodigo(t.rubro), nombre = f.nombre.trim();
    var esMerc = f.tipo === "mercaderia";
    est.cuentas.push({ codigo: cod, nombre: (esMerc ? "Compras - " : "") + nombre, renglon: t.renglon || "", propia: true, activa: true, tipo: f.tipo });
    var creadas = [cod];
    // 50.000 de compras inventadas del mes, para poder seguir el recorrido hasta el conteo.
    if (esMerc && f.stock === "si") creadas.push(crearPar(cod, nombre, inicialDe(f), est.comprasNuevas, f.desde));
    est.creadas = creadas;
    est.form = formVacio();
  }
  function formVacio() { return { tipo: "", nombre: "", stock: "", habia: "", monto: "", desde: "noviembre", err: {} }; }
  // Lo que hay en Mercaderías al empezar el mes elegido. Al empezar diciembre es lo contado a fin de noviembre, menos lo que ya se pasó.
  function disponible() {
    if (est.form.desde !== "diciembre") return general().inicial;
    return est.pares.reduce(function (s, p) { return s - (p.desde === "diciembre" ? p.alEmpezar : 0); }, leerImporte(est.conteo[general().stock]) || 0);
  }
  // El pase desde Mercaderías espera el conteo del mes anterior abierto. «No había nada» no se frena.
  function faltaContar() { return est.form.desde === "diciembre" && est.form.habia === "mercaderias" && !est.guardado; }
  function frenado() { return est.form.habia === "sin-cargar" || faltaContar(); }
  function variosMeses() { return est.meses.length > 1; }
  function inicialDe(f) { return f.habia === "mercaderias" ? leerImporte(f.monto) || 0 : 0; }

  // ---------- Estados ----------
  function iniciar(n) {
    est = { n: n, vista: "inicio", soloLectura: false, busqueda: "", creadas: [], guardado: false, conteo: {}, errores: {}, codigo: null, meses: ["noviembre"], comprasNuevas: 5000000,
      form: formVacio(), abiertos: { "1": false, "2": false, "3": false, "4": false }, menuAbierto: false, menuGrupos: {}, selectorAbierto: false };
    est.cuentas = PLAN.map(function (l) {
      var p = l.split("|");
      return { codigo: p[0], nombre: p[1], renglon: p[2], propia: p[3].indexOf("p") >= 0, activa: p[3].indexOf("i") < 0, grupo: p[3].indexOf("g") >= 0, tipo: tipoInicial(p[0]) };
    });
    est.pares = [
      { compra: "5.1.01", stock: "1.1.06.01", inicial: 40000000, compras: 120000000 },
      { compra: "5.1.50", stock: "1.1.06.50", inicial: 0, compras: 8000000 }
    ];
    var hielo = { tipo: "mercaderia", nombre: "Hielo", stock: "si", habia: "mercaderias", monto: "10.000,00", desde: "noviembre", err: {} };
    var crearHielo = function () { est.form = hielo; crearDesdeForm(); };
    var contar = function (g, l, h) { est.conteo = { "1.1.06.01": g, "1.1.06.50": l, "1.1.06.51": h }; };
    if (n === 1) est.vista = "plan";
    if (n === 2) est.vista = "tipo";
    if (n === 3) { est.vista = "datos"; est.form = hielo; }
    if (n === 4) { est.vista = "resumen"; est.form = hielo; }
    if (n === 5) { est.vista = "resumen"; est.form = Object.assign(hielo, { stock: "no", habia: "", monto: "" }); }
    if (n === 6) { est.vista = "datos"; est.form = Object.assign(formVacio(), { tipo: "administrativo", nombre: "Fumigación" }); }
    if (n === 7) { crearHielo(); est.vista = "plan"; abrirCreadas(); }
    if (n === 8) { crearHielo(); est.vista = "stock"; }
    if (n === 9) { crearHielo(); est.vista = "costo"; contar("350.000", "10.000", "5.000"); }
    if (n === 10) { crearHielo(); contar("350.000", "10.000", "75.000"); est.vista = "stock"; revisarConteo(); }
    if (n === 11) { est.vista = "clasificar"; est.codigo = "5.3.50"; est.form.tipo = "administrativo"; }
    if (n === 12) { crearHielo(); est.vista = "datos"; est.form = Object.assign(formVacio(), { tipo: "mercaderia", nombre: "hielo", stock: "no" }); validarDatos(); }
    if (n === 13) { crearHielo(); est.vista = "costo"; contar("350.000", "10.000", "5.000"); est.guardado = true; }
    if (n === 14) { crearHielo(); contar("350.000", "", "5.000"); est.vista = "stock"; revisarConteo(); }
    // Desde acá hay dos meses abiertos: es 5 de diciembre y se está cargando noviembre.
    if (n === 15 || n >= 19) est.meses = ["noviembre", "diciembre"];
    if (n === 19 || n === 20 || n === 22) {
      // Ejemplo de la ficha #508: Mercaderías suma 200.000 y se compran 120.000 de cerveza.
      est.pares = [{ compra: "5.1.01", stock: "1.1.06.01", inicial: 20000000, compras: 0 }, { compra: "5.1.50", stock: "1.1.06.50", inicial: 0, compras: 0 }];
      est.comprasNuevas = 12000000;
      est.vista = n === 20 ? "resumen" : "datos";
      est.form = Object.assign(formVacio(), { tipo: "mercaderia", nombre: "Cervezas", stock: "si", habia: "mercaderias", monto: "50.000,00" });
      if (n === 22) { est.form.desde = "diciembre"; est.form.monto = ""; }
    }
    if (n === 21) { est.vista = "pasar"; est.codigo = "5.1.51"; est.form = Object.assign(formVacio(), { tipo: "mercaderia", nombre: "Café en grano", stock: "si", desde: "diciembre" }); }
    if (n === 15) { est.vista = "pasar"; est.codigo = "5.1.51"; est.form = Object.assign(formVacio(), { tipo: "mercaderia", nombre: "Café en grano", stock: "si", habia: "mercaderias", monto: "120.000,00" }); }
    if (n === 16) { est.vista = "datos"; est.form = Object.assign(hielo, { habia: "sin-cargar", monto: "" }); }
    if (n === 17) { crearHielo(); est.vista = "detalle"; est.codigo = "5.1.52"; }
    if (n === 18) { crearHielo(); est.creadas = []; est.vista = "plan"; est.soloLectura = true; }
  }
  function abrirCreadas() {
    est.creadas.forEach(function (c) { for (var p = padreDe(c); p; p = padreDe(p)) est.abiertos[p] = true; });
    if (est.creadas.length > 1) ["1.1.01", "1.1.03", "1.1.05", "1.2"].forEach(function (c) { est.abiertos[c] = false; });
  }
  function vistaActual() { var n = Number(location.hash.slice(1)); return ESTADOS[n] && location.hash !== "" ? n : 0; }
  // Navegar dentro de la app conserva lo cargado; el Recorrido vuelve a armar el ejemplo.
  function ir(vista, n) {
    est.vista = vista; est.n = n;
    est.menuAbierto = false; est.selectorAbierto = false;
    if (location.hash !== "#" + n) history.pushState(null, "", "#" + n);
    nota("");
    pintar();
    window.scrollTo(0, 0);
    var h = $("#contenido h1");
    if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); }
  }
  function pasoDatos() { return variosMeses() ? 19 : 3; }
  function irPlan() { ir("plan", est.soloLectura ? 18 : est.creadas.length ? 7 : 1); }

  // ---------- Menú ----------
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
      var dentro = item.hijos ? item.hijos.map(function (h) { return "<li>" + itemMenuHtml(h, true) + "</li>"; }).join("") : '<li class="menu-lateral-aviso">' + esc(item.abreTexto) + "</li>";
      return '<button type="button" id="menu-boton-' + item.clave + '" class="' + clase + " menu-lateral-toggle" + (item.proximo ? " menu-lateral-proximo" : "") + '" data-menu-grupo="' + item.clave + '" aria-expanded="' + abierto + '" aria-controls="menu-lateral-sub-' + item.clave + '">' + icono + nombre + marca +
        '<svg class="menu-lateral-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button>' +
        '<ul class="menu-lateral-subnivel" id="menu-lateral-sub-' + item.clave + '"' + (abierto ? "" : " hidden") + ">" + dentro + "</ul>";
    }
    if (item.proximo) return '<span class="' + clase + ' menu-lateral-proximo">' + icono + nombre + marca + "</span>";
    var destino = { inicio: "inicio", "plan-cuentas": "plan", cierre: "stock" }[item.clave];
    if (destino) {
      var enStock = est.vista === "stock" || est.vista === "costo";
      var actual = destino === "inicio" ? est.vista === "inicio" : destino === "stock" ? enStock : est.vista !== "inicio" && !enStock;
      return '<a class="' + clase + '" href="#" data-app="' + destino + '"' + (actual ? ' aria-current="page"' : "") + ">" + icono + nombre + "</a>";
    }
    return '<a class="' + clase + '" href="#" data-en-app="' + esc(item.etiqueta) + ' se abre igual que hoy.">' + icono + nombre +
      (item.num ? '<span class="menu-lateral-num" aria-label="' + item.num + ' pendientes">' + item.num + "</span>" : "") + "</a>";
  }
  function renderMenu() {
    var nav = $("#menu-lateral-negocio");
    nav.setAttribute("data-abierto", est.menuAbierto ? "true" : "false");
    $(".menu-lateral-boton").setAttribute("aria-expanded", est.menuAbierto ? "true" : "false");
    nav.innerHTML = MENU.map(function (s) {
      var items = s.items.map(function (i) { return itemMenuHtml(i, false); }).filter(Boolean);
      return '<section class="menu-lateral-seccion">' +
        (s.titulo && !s.sinTitulo ? '<div class="menu-lateral-grupo-cab"><h2 class="menu-lateral-titulo">' + esc(s.titulo.toUpperCase()) + "</h2>" + (s.descripcion ? '<p class="menu-lateral-desc">' + esc(s.descripcion) + "</p>" : "") + "</div>" : "") +
        (s.aviso ? '<p class="menu-lateral-aviso">' + esc(s.aviso) + "</p>" : "") +
        '<ul class="menu-lateral-lista">' + items.map(function (h) { return "<li>" + h + "</li>"; }).join("") + "</ul></section>";
    }).join("");
  }
  function renderRecorrido() {
    $("#recorrido").innerHTML = '<span class="recorrido-titulo">Recorrido</span>' + ESTADOS.map(function (t, n) {
      return '<button type="button" data-ir="' + n + '"' + (est.n === n ? ' aria-current="page"' : "") + ">" + (n ? n + " · " : "") + esc(t) + "</button>";
    }).join("") + (est.n === 15 || est.n >= 19 ? '<p class="recorrido-nota"><strong>Nota de la maqueta:</strong> hoy es 5 de diciembre y noviembre sigue abierto. Con un solo mes abierto no se pregunta: en lugar de las opciones se lee «Contamos el stock desde diciembre 2026».</p>' : "");
  }

  // ---------- Piezas ----------
  function cab(ruta, titulo, bajada) {
    return '<header class="plan-cabecera"><p class="etiqueta">/ ' + esc(ruta) + ' :</p><h1 class="titulo">' + esc(titulo) + "</h1>" + (bajada ? '<p class="bajada">' + bajada + "</p>" : "") + "</header>";
  }
  function pagina(html) { return '<div class="pagina plan-pagina">' + html + "</div>"; }
  function volver(app, texto) { return '<div><button type="button" class="plan-volver" data-app="' + app + '">← ' + texto + "</button></div>"; }
  function radio(grupo, valor, actual, titulo, detalle) {
    var id = grupo + "-" + valor;
    return '<label class="opcion" for="' + id + '"><input type="radio" id="' + id + '" name="' + grupo + '" value="' + valor + '"' + (actual === valor ? " checked" : "") + '><span class="caja"><strong>' + esc(titulo) + "</strong>" + (detalle ? "<small>" + esc(detalle) + "</small>" : "") + "</span></label>";
  }
  function error(campo) { return est.form.err[campo] ? '<p class="error" role="alert" id="err-' + campo + '">' + est.form.err[campo] + "</p>" : ""; }
  function invalido(campo) { return est.form.err[campo] ? ' aria-invalid="true" aria-describedby="err-' + campo + '"' : ""; }
  function radiosTipo(leyenda) {
    return '<fieldset class="campo"><legend class="cdc-oculto">' + leyenda + '</legend><div class="opciones">' +
      TIPOS.map(function (t) { return radio("tipo", t.id, est.form.tipo, t.n, t.d); }).join("") + "</div>" + error("tipo") + "</fieldset>";
  }
  function marcaTipo(c) {
    if (c.codigo[0] !== "5") return "";
    return '<span class="plan-marca">' + (c.tipo ? esc(tipo(c.tipo).n) : "Sin clasificar") + "</span>";
  }

  // ---------- 0 · Inicio ----------
  function htmlInicio() {
    var kpi = function (etiqueta, importe, detalle, clase) {
      return '<section class="tarjeta inicio-bloque inicio-bloque--kpi ' + (clase || "") + '"><div class="inicio-bloque-cuerpo"><p class="etiqueta">/ ' + etiqueta + ' :</p><p class="inicio-kpi">' + importe + '</p><p class="inicio-compara"><span class="inicio-compara-item">' + detalle + "</span></p></div></section>";
    };
    var faltan = est.guardado ? 0 : est.pares.filter(function (p) { return p.inicial || p.compras; }).length;
    return '<div class="inicio-modular"><header class="inicio-encabezado"><div><p class="etiqueta">/ Inicio · Café Ejemplo :</p><h1 class="titulo">Cómo viene noviembre 2026</h1></div></header>' +
      '<div class="inicio-grid">' +
        kpi("Ventas del mes", pesos(400000000), "Sin propinas", "inicio-bloque--tinta") +
        kpi("Compras de mercadería", pesos(est.pares.reduce(function (s, p) { return s + p.compras; }, 0)), "Cuentas que llevan stock") +
        '<section class="tarjeta inicio-bloque inicio-bloque--ancho" aria-label="Cierre de noviembre 2026"><div class="inicio-bloque-cuerpo">' +
          '<div class="inicio-cab-bloque"><h2>Cierre de noviembre 2026</h2><span class="etiqueta">/ Abierto :</span></div>' +
          '<ul class="inicio-cierre-lista"><li><strong>2</strong><span>Propuestas pendientes</span></li><li><strong>0</strong><span>Medios de pago sin asignar</span></li><li><strong>' + faltan + "</strong><span>Cuentas con stock sin contar</span></li></ul>" + avisoSinContar() +
          '<div class="acciones inicio-cierre-acciones"><button type="button" class="boton boton--tinta boton--chico" data-app="stock">' + (est.guardado ? "Ver el stock de fin de mes" : "Cargar stock de fin de mes") + '</button><button type="button" class="boton boton--secundario boton--chico" data-app="plan">Ver plan de cuentas</button></div>' +
        "</div></section></div></div>";
  }

  // ---------- 1, 7 y 18 · Plan de cuentas ----------
  function visible(c, q) {
    if (!c.activa) return false;
    if (esGrupo(c) && hijosDe(c.codigo).some(function (h) { return visible(h, q); })) return true;
    if (!q) return true;
    return normalizar(c.codigo + " " + c.nombre + " " + (c.tipo ? tipo(c.tipo).n : c.codigo[0] === "5" && !esGrupo(c) ? "sin clasificar" : "")).indexOf(q) >= 0;
  }
  function contar(c, q) {
    if (!esGrupo(c)) return visible(c, q) ? 1 : 0;
    return hijosDe(c.codigo).reduce(function (s, h) { return s + contar(h, q); }, 0);
  }
  function nodo(c, nivel, q) {
    if (!visible(c, q)) return "";
    if (!esGrupo(c)) {
      var par = parDe(c.codigo), nueva = est.creadas.indexOf(c.codigo) >= 0;
      return '<div class="plan-cuenta-bloque"><button type="button" class="plan-fila" data-cuenta="' + c.codigo + '" id="fila-' + c.codigo + '">' +
        '<span class="plan-codigo">' + c.codigo + '</span><span class="plan-nombre">' + esc(c.nombre) + '</span><span class="plan-fila-lado"><span class="plan-marcas">' +
        (nueva ? '<span class="plan-marca plan-marca--activa">Nueva</span>' : "") + marcaTipo(c) +
        (par ? '<span class="plan-marca">' + (par.compra === c.codigo ? "Lleva stock" : "Stock") + "</span>" : "") +
        (c.propia ? '<span class="plan-marca plan-marca--propia">Propia</span>' : "") + "</span></span></button></div>";
    }
    var raiz = nivel === 0, abierto = q ? true : est.abiertos[c.codigo] !== false, total = contar(c, q);
    var hijos = hijosDe(c.codigo).filter(function (h) { return visible(h, q); });
    var dentro = FLECHA + '<span class="plan-codigo">' + c.codigo + '</span><span class="plan-grupo-nombre">' + esc(c.nombre) + '</span><span class="plan-cuenta-num">' + (total === 0 ? "Sin cuentas" : total === 1 ? "1 cuenta" : total + " cuentas") + "</span>";
    var cabecera = '<div class="' + (raiz ? "plan-rubro-cab" : "plan-grupo-cab") + '">' + (hijos.length
      ? '<button type="button" class="plan-toggle" id="abrir-' + c.codigo + '" data-toggle="' + c.codigo + '" aria-expanded="' + abierto + '">' + dentro + "</button>"
      : '<div class="plan-toggle">' + dentro.replace(FLECHA, "") + "</div>") + "</div>";
    var cuerpo = abierto && hijos.length ? '<div class="' + (raiz ? "plan-rubro-cuerpo" : "plan-grupo-cuerpo") + '">' + hijos.map(function (h) { return nodo(h, nivel + 1, q); }).join("") + "</div>" : "";
    return raiz ? '<section class="plan-rubro">' + cabecera + cuerpo + "</section>" : '<div class="plan-grupo">' + cabecera + cuerpo + "</div>";
  }
  function htmlRubros() {
    var q = normalizar(est.busqueda);
    var h = est.cuentas.filter(function (c) { return !padreDe(c.codigo); }).map(function (r) { return nodo(r, 0, q); }).join("");
    return h || '<div class="plan-vacio" role="status"><h2>No encontramos cuentas con «' + esc(est.busqueda) + '».</h2><p class="ayuda">Probá con un código, un nombre o lo que se paga. Ej. Comercial.</p></div>';
  }
  function htmlPlan() {
    var creadas = est.creadas.map(cuenta);
    var aviso = creadas.length === 2
      ? '<p class="aviso" role="status"><strong>Se crearon ' + creadas.map(function (c) { return esc(c.codigo + " " + c.nombre); }).join(" y ") + ".</strong> Las compras cargalas en la primera. A fin de mes te pedimos cuánto quedó.</p>"
      : creadas.length ? '<p class="aviso" role="status"><strong>Se creó ' + esc(creadas[0].codigo + " " + creadas[0].nombre) + ".</strong> Ya la podés elegir al cargar un pago.</p>" : "";
    return pagina('<div class="cdc-entrada">' + cab("Contabilidad y reportes · Plan de cuentas", "Plan de cuentas", "Todas las cuentas del libro, ordenadas por rubro. En las de egresos ves qué se paga con cada una.") +
      (est.soloLectura ? "" : '<button type="button" class="boton boton--tinta" data-app="tipo">Agregar cuenta de compras o gastos</button>') + "</div>" +
      (est.soloLectura ? '<p class="aviso" role="note"><strong>Solo lectura.</strong> Podés ver las cuentas y qué se paga con cada una. Para crearlas o clasificarlas necesitás ser la persona dueña del libro.</p>' : "") + aviso +
      '<section class="plan-herramientas" aria-label="Buscar cuentas"><div class="plan-busqueda"><label for="plan-buscar">Buscar</label><input id="plan-buscar" type="search" value="' + esc(est.busqueda) + '" placeholder="Nombre, código o qué se paga" autocomplete="off"></div></section>' +
      '<div class="plan-rubros" id="plan-rubros">' + htmlRubros() + "</div>");
  }

  // ---------- 2 · ¿Qué estás pagando? ----------
  function delPlan(codigo) {
    var p = PLAN.filter(function (l) { return l.indexOf(codigo + "|") === 0; })[0].split("|");
    return "<strong>" + esc(p[0] + " " + p[1]) + "</strong>";
  }
  var AVISO_BIENES = '<p class="aviso" role="note"><strong>¿Es algo que te va a durar años?</strong> Una heladera, una máquina de café o un mueble no van acá: se cargan aparte, como bienes del negocio (bienes de uso).</p>';
  // Una cuenta nueva iría a otro renglón del Resultado: para esto se usan las del plan.
  var AVISO_YA_ESTAN = '<div class="aviso" role="note"><strong>Estas cuentas ya están, no crees otra:</strong><ul class="cdc-lista"><li>Comisiones de apps: ' + delPlan("5.3.05") + '.</li><li>Gastos del banco: ' + delPlan("5.3.06") + '.</li></ul></div>';
  function htmlTipo() {
    return pagina(volver("plan", "Volver al plan de cuentas") + cab("Cuenta nueva · Paso 1 de 3", "¿Qué estás pagando?", "Elegí una opción. Así sabemos dónde crear la cuenta.") +
      '<form class="tarjeta cdc-form" data-form="tipo" novalidate>' + radiosTipo("¿Qué estás pagando?") + AVISO_YA_ESTAN + AVISO_BIENES +
      '<div class="acciones"><button type="submit" class="boton boton--tinta">Seguir</button><button type="button" class="boton boton--secundario" data-app="plan">Cancelar</button></div></form>');
  }

  // ---------- 3, 6, 12 y 16 · Nombre y stock ----------
  // Un solo mes abierto: no se pregunta (ver README).
  function preguntaMes() {
    if (!variosMeses()) return "";
    return '<fieldset class="campo"><legend>¿Desde qué mes contamos el stock?</legend><div class="opciones">' +
      est.meses.map(function (m) { return radio("desde", m, est.form.desde, mayuscula(m) + " 2026", MESES[m]); }).join("") +
      '</div><p class="ayuda">Los meses cerrados no se pueden elegir.</p></fieldset>' + avisoAnteriores();
  }
  function mayuscula(t) { return t[0].toUpperCase() + t.slice(1); }
  // Solo en una cuenta que ya existe: una nueva todavía no tiene compras.
  function avisoAnteriores() {
    if (est.vista !== "pasar" || est.form.desde !== "diciembre") return "";
    var n = esc(sinPrefijo(cuenta(est.codigo).nombre));
    return '<p class="aviso" role="status"><strong>Las compras de noviembre quedan enteras como costo.</strong> En noviembre cargaste <span class="monto">' + pesos(COMPRAS_CAFE) + "</span> de " + n + ". Si querés descontar lo que quedó a fin de noviembre, elegí noviembre.</p>";
  }
  function preguntaInicial(nombre) {
    var f = est.form, n = esc(nombre || "esto"), varios = variosMeses();
    return '<div class="cdc-sub">' + preguntaMes() + '<fieldset class="campo"><legend>¿Cuánto había al empezar ' + (varios ? f.desde : "este mes") + '?</legend>' + (varios && f.desde === "diciembre" ? '<p class="ayuda cdc-ayuda-pregunta">Si te quedaba algo de las compras de noviembre, elegí noviembre: se descuenta cuando contás.</p>' : "") + '<div class="opciones">' +
      radio("habia", "nada", f.habia, "No había nada", "Arranca en cero.") +
      radio("habia", "mercaderias", f.habia, "Había, y está en Mercaderías e insumos", "Lo pasamos de ahí a la cuenta nueva.") +
      radio("habia", "sin-cargar", f.habia, "Había, pero nunca se cargó", "Por ahora se resuelve a mano.") + "</div>" + error("habia") + "</fieldset>" +
      (faltaContar() ? '<p class="aviso aviso--alerta" role="alert"><strong>Para pasar stock desde diciembre, primero contá el stock de noviembre.</strong> O elegí noviembre.</p>' : f.habia === "mercaderias" ? '<div class="campo"><label for="monto">¿Cuánto valía, en pesos?</label><input id="monto" class="monto" type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" value="' + esc(f.monto) + '"' + invalido("monto") + '>' + error("monto") + '<p class="ayuda">En Mercaderías e insumos había ' + pesos(disponible()) + " al empezar " + f.desde + ". El total no cambia.</p></div>" : "") +
      (f.habia === "sin-cargar" ? '<p class="aviso aviso--alerta" role="alert"><strong>Esto todavía no se puede hacer desde acá.</strong> Hablalo con quien lleva la contabilidad: primero hay que cargar lo que había. Después volvés y creás la cuenta.</p>' : "") +
      '<p class="ayuda">Si ' + (varios ? "desde " + f.desde : "este mes") + ' ya cargaste compras de ' + n + " en otra cuenta, también hay que acomodarlas a mano.</p></div>";
  }
  function htmlDatos() {
    var f = est.form, t = tipo(f.tipo), merc = f.tipo === "mercaderia";
    return pagina(volver("tipo", "Cambiar qué estás pagando") + cab("Cuenta nueva · Paso 2 de 3", t.n, merc ? "Ponele nombre y decinos si a fin de mes contás lo que quedó." : "Ponele nombre a la cuenta.") +
      '<form class="tarjeta cdc-form" data-form="datos" novalidate><div class="campo"><label for="nombre">' + (merc ? "¿Qué comprás?" : "Nombre de la cuenta") + '</label><input id="nombre" type="text" maxlength="100" autocomplete="off" placeholder="' + t.ej + '" value="' + esc(f.nombre) + '"' + invalido("nombre") + ">" + error("nombre") + (merc ? '<p class="ayuda">Para vasos y envases usá Descartables y envases.</p>' : "") + "</div>" +
      (merc ? '<fieldset class="campo"><legend>¿Lleva stock?</legend><div class="opciones">' + radio("stock", "si", f.stock, "Sí, a fin de mes cuento lo que quedó", "El costo del mes es lo que usaste.") + radio("stock", "no", f.stock, "No, se usa enseguida", "Toda la compra va al costo del mes.") + "</div>" + error("stock") + "</fieldset>" +
        (f.stock === "si" ? preguntaInicial(f.nombre) : "") : "") +
      '<div class="acciones"><button type="submit" class="boton boton--tinta"' + (merc && f.stock === "si" && frenado() ? " disabled" : "") + '>Ver resumen</button><button type="button" class="boton boton--secundario" data-app="plan">Cancelar</button></div></form>');
  }
  function validarInicial() {
    var f = est.form;
    if (!f.habia) f.err.habia = "Elegí una opción.";
    if (f.habia === "mercaderias") {
      var m = leerImporte(f.monto);
      if (m === null || m === 0) f.err.monto = "Escribí cuánto valía. Ej. 10.000,00.";
      else if (m > disponible()) f.err.monto = "No puede ser más que lo que había en Mercaderías e insumos.";
    }
  }
  function validarDatos() {
    var f = est.form, r = repetida(f.nombre);
    f.err = {};
    if (!f.nombre.trim()) f.err.nombre = "Escribí un nombre.";
    else if (r) f.err.nombre = "Ya tenés una cuenta con ese nombre: <strong>" + esc(r.codigo + " " + r.nombre) + "</strong>. Usá esa o poné otro nombre.";
    if (f.tipo === "mercaderia") {
      if (!f.stock) f.err.stock = "Elegí una opción.";
      if (f.stock === "si") validarInicial();
    }
    return !Object.keys(f.err).length;
  }

  // ---------- 4 y 5 · Resumen ----------
  function tarjetaCuenta(codigo, nombre, texto) { return '<li><span class="plan-codigo">' + codigo + "</span><strong>" + esc(nombre) + '</strong><span class="ayuda">' + texto + "</span></li>"; }
  function textoInicial(f) {
    return inicialDe(f) ? "Pasamos <span class=\"monto\">" + pesos(inicialDe(f)) + "</span> de Mercaderías e insumos a la cuenta de stock. Es lo que había al empezar " + f.desde + ": el Resultado no cambia." : "El stock arranca en <span class=\"monto\">" + pesos(0) + "</span>.";
  }
  function htmlResumen() {
    var f = est.form, t = tipo(f.tipo), nombre = f.nombre.trim(), merc = f.tipo === "mercaderia", conStock = merc && f.stock === "si", cod = siguienteCodigo(t.rubro), rubro = cuenta(t.rubro);
    var lista = conStock
      ? ["Las compras de " + esc(nombre) + " se cargan siempre en la primera.", textoInicial(f), (variosMeses() ? "Contamos el stock <strong>desde " + f.desde + " 2026</strong>. A fin de cada mes te pedimos cuánto quedó y calculamos el costo." : "A fin de mes te pedimos cuánto quedó y calculamos el costo.")]
      : merc ? ["Toda la compra va al costo del mes en que la cargás.", "A fin de mes no te pedimos contar nada.", "Si más adelante querés contar lo que queda, lo cambiás desde la cuenta."]
        : ["No lleva stock: el gasto cuenta en el mes en que lo cargás.", "En el Resultado lo vas a ver dentro de " + esc(t.renglon || t.n) + "."];
    return pagina(volver("datos", "Volver a los datos") + cab("Cuenta nueva · Paso 3 de 3", "Revisá antes de crear", conStock ? "Son dos cuentas que trabajan juntas." : "Es una sola cuenta.") +
      '<section class="tarjeta cdc-resumen" aria-labelledby="resumen-titulo"><h2 class="plan-seccion-titulo" id="resumen-titulo">' + (conStock ? "Se van a crear" : "Se va a crear") + '</h2><ul class="cdc-par">' +
      tarjetaCuenta(cod, (merc ? "Compras - " : "") + nombre, "En " + esc(rubro.codigo + " " + rubro.nombre) + ". " + esc(t.n) + ".") +
      (conStock ? tarjetaCuenta(siguienteCodigo("1.1.06"), "Stock - " + nombre, "En 1.1.06 Bienes de cambio. Guarda lo que quedó de un mes para el otro.") : "") + '</ul><ul class="cdc-lista">' +
      lista.map(function (l) { return "<li>" + l + "</li>"; }).join("") + '</ul><div class="acciones cdc-acciones"><button type="button" class="boton boton--tinta" data-crear>' + (conStock ? "Crear las dos cuentas" : "Crear cuenta") + '</button><button type="button" class="boton boton--secundario" data-app="datos">Corregir</button></div></section>');
  }

  // ---------- 17 · Detalle ----------
  function htmlDetalle() {
    var c = cuenta(est.codigo), par = parDe(c.codigo), padre = cuenta(padreDe(c.codigo)), egreso = c.codigo[0] === "5", accion = "", explica = "";
    var dato = function (t, d) { return "<div><dt>" + t + "</dt><dd>" + d + "</dd></div>"; };
    if (par) {
      var otra = cuenta(par.compra === c.codigo ? par.stock : par.compra);
      explica = dato("Trabaja junto con", esc(otra.codigo + " " + otra.nombre)) + (variosMeses() && par.desde ? dato("Contamos el stock desde", mayuscula(par.desde) + " 2026") : "") + dato("Había al empezar " + (par.desde || "noviembre"), '<span class="monto">' + pesos(par.desde ? par.alEmpezar : par.inicial) + "</span>");
      accion = '<button type="button" class="boton boton--secundario boton--chico" data-app="stock">Ver stock de fin de mes</button>';
    } else if (egreso && !est.soloLectura) {
      if (/^5\.1\./.test(c.codigo)) accion = '<button type="button" class="boton boton--secundario boton--chico" data-app="pasar">Empezar a llevar stock</button>';
      else if (NO_SE_PAGA.indexOf(c.codigo) < 0 && (c.propia || !c.tipo)) accion = '<button type="button" class="boton boton--secundario boton--chico" data-app="clasificar">Elegir qué se paga</button>';
    }
    return pagina(volver("plan", "Volver al plan de cuentas") + '<header class="plan-detalle-cab"><div><p class="etiqueta">/ Contabilidad y reportes · Plan de cuentas :</p><div class="plan-detalle-titulo"><span class="plan-codigo plan-codigo--grande">' + c.codigo + '</span><h1 class="titulo">' + esc(c.nombre) + "</h1></div></div>" + (accion ? '<div class="plan-acciones">' + accion + "</div>" : "") + "</header>" +
      '<section class="tarjeta plan-datos" aria-labelledby="datos-titulo"><h2 class="plan-seccion-titulo" id="datos-titulo">Datos de la cuenta</h2><dl class="plan-dl">' +
      (egreso ? dato("Qué se paga", (c.tipo ? esc(tipo(c.tipo).n) : "Sin clasificar") + (NO_SE_PAGA.indexOf(c.codigo) >= 0 ? '<p class="ayuda">No es algo que se paga: no hace falta clasificarla.</p>' : "")) + dato("Lleva stock", par ? "Sí" : "No") : "") + explica + (c.renglon ? dato("Va al Resultado", esc(c.renglon)) : "") +
      dato("Rubro de arriba", esc(padre.codigo + " " + padre.nombre)) + dato("Origen", c.propia ? "Propia de este libro" : "Del plan base") + "</dl></section>");
  }

  // ---------- 11 · Ponerle tipo a una cuenta que ya existe ----------
  function htmlClasificar() {
    var c = cuenta(est.codigo);
    return pagina(volver("detalle", "Volver a la cuenta") + cab("Plan de cuentas · " + c.codigo, c.nombre, "¿Qué estás pagando con esta cuenta? Hoy figura " + (c.tipo ? "en " + esc(tipo(c.tipo).n) : "sin clasificar") + ".") +
      '<form class="tarjeta cdc-form" data-form="clasificar" novalidate>' + radiosTipo("¿Qué estás pagando con esta cuenta?") +
      '<p class="aviso" role="note"><strong>No cambia dónde aparece en el Resultado.</strong> La cuenta sigue en el mismo lugar, con el mismo código y los mismos movimientos. Los números que ya cargaste no cambian.</p>' +
      (est.form.tipo === "mercaderia" ? '<p class="ayuda">Esta cuenta no va a llevar stock: por ahora solo se puede en las cuentas de 5.1 Costo de ventas.</p>' : "") +
      '<div class="acciones"><button type="submit" class="boton boton--tinta">Guardar</button><button type="button" class="boton boton--secundario" data-app="detalle">Cancelar</button></div></form>');
  }

  // ---------- 15 · Pasar una cuenta a llevar stock ----------
  function htmlPasar() {
    var c = cuenta(est.codigo), f = est.form;
    return pagina(volver("detalle", "Volver a la cuenta") + cab("Plan de cuentas · " + c.codigo, "Empezar a llevar stock de " + sinPrefijo(c.nombre), variosMeses() ? "Elegí el mes y decinos cuánto había. Después, a fin de cada mes te vamos a pedir cuánto quedó." : "Desde noviembre 2026, a fin de mes te vamos a pedir cuánto quedó.") +
      '<form class="tarjeta cdc-form" data-form="pasar" novalidate>' + preguntaInicial(sinPrefijo(c.nombre)) +
      '<div class="cdc-resumen"><h2 class="plan-seccion-titulo">Cómo queda</h2><ul class="cdc-par">' + tarjetaCuenta(c.codigo, c.nombre, "Ya existe. Las compras se siguen cargando acá.") + tarjetaCuenta(siguienteCodigo("1.1.06"), "Stock - " + sinPrefijo(c.nombre), "Se crea ahora. Guarda lo que quedó de un mes para el otro.") + "</ul></div>" +
      '<p class="aviso" role="note"><strong>Los meses cerrados no se tocan.</strong> Las compras de los meses cerrados quedan donde están.</p>' +
      '<div class="acciones"><button type="submit" class="boton boton--tinta"' + (frenado() ? " disabled" : "") + '>Empezar a llevar stock</button><button type="button" class="boton boton--secundario" data-app="detalle">Cancelar</button></div></form>');
  }

  // ---------- 8, 10 y 14 · Stock de fin de mes ----------
  function revisarConteo() {
    est.errores = {};
    est.pares.forEach(function (p) {
      if (!p.inicial && !p.compras) return;
      var texto = String(est.conteo[p.stock] || "").trim(), v = leerImporte(texto);
      if (!texto) est.errores[p.stock] = "Falta este dato. Si no quedó nada, escribí 0.";
      else if (v === null) est.errores[p.stock] = "Escribilo en pesos. Ej. 5.000,00.";
      else if (v > p.inicial + p.compras) est.errores[p.stock] = "<strong>Revisá el conteo o faltan compras.</strong> Entre lo que había y lo que compraste suman " + pesos(p.inicial + p.compras) + ": no puede quedar más que eso.";
    });
    return !Object.keys(est.errores).length;
  }
  // Avisa sin prometer que frena el cierre: eso lo decide Cristian.
  function avisoSinContar() {
    var n = est.guardado ? 0 : est.pares.filter(function (p) { return p.inicial || p.compras; }).length;
    return n ? '<p class="aviso" role="note"><strong>Falta contar el stock de ' + n + (n === 1 ? " cuenta" : " cuentas") + ".</strong> Hasta que lo guardes, el costo de noviembre es solo lo que compraste.</p>" : "";
  }
  function htmlStock() {
    var hay = Object.keys(est.errores).length;
    var filas = est.pares.filter(function (p) { return p.inicial || p.compras; }).map(function (p) {
      var e = est.errores[p.stock], id = "quedo-" + p.stock.replace(/\./g, "-");
      return "<tr" + (e ? ' class="cdc-con-error"' : "") + '><th scope="row">' + esc(nombrePar(p)) + (p === general() ? "<small>Todo lo que no tiene cuenta propia</small>" : "") + '</th><td class="num" data-etiqueta="Había al empezar">' + pesos(p.inicial) + '</td><td class="num" data-etiqueta="Compraste">' + pesos(p.compras) + '</td><td class="num" data-etiqueta="Quedó"><label class="cdc-oculto" for="' + id + '">Cuánto vale lo que quedó de ' + esc(nombrePar(p)) + '</label><input id="' + id + '" data-conteo="' + p.stock + '" type="text" inputmode="decimal" autocomplete="off" placeholder="Sin cargar" value="' + esc(est.conteo[p.stock] || "") + '"' + (e ? ' aria-invalid="true" aria-describedby="err-' + id + '"' : "") + (est.soloLectura ? " disabled" : "") + "></td></tr>" +
        (e ? '<tr class="cdc-fila-error"><td colspan="4"><p class="error" id="err-' + id + '">' + e + "</p></td></tr>" : "");
    }).join("");
    return pagina(volver("inicio", "Volver al Inicio") + cab("Cierre del mes · Noviembre 2026", "Stock de fin de mes", "¿Cuánto vale lo que quedó, al último precio de compra?") +
      (hay ? '<p class="aviso aviso--alerta" role="alert"><strong>' + (hay === 1 ? "Hay un dato para revisar." : "Hay " + hay + " datos para revisar.") + "</strong> Miramos cada cuenta por separado. Todavía no se guardó nada.</p>" : avisoSinContar()) +
      '<form class="tarjeta cdc-form" data-form="stock" novalidate><table class="cdc-tabla"><caption class="cdc-oculto">Stock de fin de mes por cuenta, en pesos</caption><thead><tr><th scope="col">Cuenta</th><th scope="col" class="num">Había al empezar</th><th scope="col" class="num">Compraste</th><th scope="col" class="num">Quedó</th></tr></thead><tbody>' + filas + "</tbody></table>" +
      '<ul class="cdc-lista"><li>Contá lo que quedó y multiplicalo por lo que pagaste la última vez. Usá la misma forma todos los meses.</li><li>Si no quedó nada, escribí 0. Un casillero vacío no cuenta como cero.</li><li>«Compraste» ya tiene descontado lo que devolviste.</li></ul>' +
      (est.soloLectura ? "" : '<div class="acciones"><button type="submit" class="boton boton--tinta">Calcular el costo</button></div>') + "</form>");
  }

  // ---------- 9 y 13 · Costo ----------
  function htmlCosto() {
    var tot = { i: 0, c: 0, f: 0 }, cambios = [];
    var filas = est.pares.filter(function (p) { return p.inicial || p.compras; }).map(function (p) {
      var f = leerImporte(est.conteo[p.stock]), dif = f - p.inicial;
      tot.i += p.inicial; tot.c += p.compras; tot.f += f;
      cambios.push("<li>" + esc(nombrePar(p)) + ": " + (dif === 0 ? "quedó lo mismo que al empezar, no cambia nada." : "quedó <span class=\"monto\">" + pesos(Math.abs(dif)) + "</span> " + (dif < 0 ? "menos" : "más") + " que al empezar. El costo " + (dif < 0 ? "sube" : "baja") + " eso.") + "</li>");
      return fila(nombrePar(p), p.inicial, p.compras, f);
    }).join("");
    function fila(n, i, c, f) {
      return '<tr><th scope="row">' + esc(n) + '</th><td class="num" data-etiqueta="Había">' + pesos(i) + '</td><td class="num" data-etiqueta="+ Compraste">' + pesos(c) + '</td><td class="num" data-etiqueta="− Quedó">' + pesos(-f) + '</td><td class="num cdc-costo" data-etiqueta="= Costo">' + pesos(i + c - f) + "</td></tr>";
    }
    var costo = tot.i + tot.c - tot.f;
    return pagina((est.guardado ? volver("inicio", "Volver al Inicio") : volver("corregir", "Volver al conteo")) + cab("Cierre del mes · Noviembre 2026", est.guardado ? "Stock guardado" : "Costo del mes", est.guardado ? "Lo que quedó pasa a ser lo que hay al empezar diciembre." : "Revisalo antes de guardar.") +
      '<section class="tarjeta cdc-resumen" aria-labelledby="costo-titulo"><div class="cdc-total"><h2 class="plan-seccion-titulo" id="costo-titulo">Costo de las cuentas con stock</h2><strong>' + pesos(costo) + '</strong><p class="ayuda">Lo que había, más lo que compraste, menos lo que quedó.</p></div>' +
      '<table class="cdc-tabla"><caption class="cdc-oculto">Costo por cuenta</caption><thead><tr><th scope="col">Cuenta</th><th scope="col" class="num">Había</th><th scope="col" class="num">+ Compraste</th><th scope="col" class="num">− Quedó</th><th scope="col" class="num">= Costo</th></tr></thead><tbody>' + filas + "</tbody><tfoot>" + fila("Total", tot.i, tot.c, tot.f) + "</tfoot></table></section>" +
      '<section class="tarjeta cdc-resumen" aria-labelledby="cambia-titulo"><h2 class="plan-seccion-titulo" id="cambia-titulo">' + (est.guardado ? "Qué cambió" : "Qué cambia al guardar") + '</h2><p class="ayuda">Tus compras ya estaban en el costo del mes: no se suman de nuevo. Solo se ajusta la diferencia de stock.</p><ul class="cdc-lista">' + cambios.join("") + "</ul>" +
      (est.guardado ? '<p class="ayuda">¿Contaste mal? Mientras noviembre siga abierto lo podés corregir: se anula este ajuste y se hace uno nuevo.</p>' : "") +
      (est.soloLectura ? "" : '<div class="acciones cdc-acciones">' + (est.guardado ? '<button type="button" class="boton boton--secundario" data-app="corregir">Corregir el conteo</button>' : '<button type="button" class="boton boton--tinta" data-guardar-stock>Guardar stock y costo</button><button type="button" class="boton boton--secundario" data-app="corregir">Corregir</button>') + "</div>") + "</section>");
  }

  // ---------- Pintar ----------
  var VISTAS = { inicio: htmlInicio, plan: htmlPlan, tipo: htmlTipo, datos: htmlDatos, resumen: htmlResumen, detalle: htmlDetalle, clasificar: htmlClasificar, pasar: htmlPasar, stock: htmlStock, costo: htmlCosto };
  function pintar(foco) {
    renderRecorrido(); renderSelector(); renderMenu();
    $("#contenido").innerHTML = VISTAS[est.vista]();
    var e = foco && document.getElementById(foco);
    if (e) e.focus();
  }
  function enfocarError() { var e = $("#contenido [aria-invalid='true']") || $("#contenido fieldset:has(.error) input"); if (e) e.focus(); }

  function abrirApp(destino) {
    var c = est.codigo && cuenta(est.codigo);
    if (destino === "inicio") return ir("inicio", 0);
    if (destino === "plan") return irPlan();
    if (destino === "stock") { est.errores = {}; return est.guardado ? ir("costo", 13) : ir("stock", 8); }
    if (destino === "corregir") { est.guardado = false; est.errores = {}; return ir("stock", 8); }
    if (destino === "tipo") { if (est.vista === "plan") { est.form = formVacio(); est.creadas = []; } return ir("tipo", 2); }
    if (destino === "datos") return ir("datos", est.form.tipo === "mercaderia" ? pasoDatos() : 6);
    if (destino === "detalle") return ir("detalle", 17);
    if (destino === "clasificar") { est.form = formVacio(); est.form.tipo = c.tipo || ""; return ir("clasificar", 11); }
    if (destino === "pasar") { est.form = Object.assign(formVacio(), { tipo: "mercaderia", stock: "si", nombre: sinPrefijo(c.nombre) }); return ir("pasar", 15); }
  }

  document.addEventListener("click", function (ev) {
    var b = ev.target.closest("button, a");
    if (!b) return;
    var d = b.dataset;
    if (b.tagName === "A") ev.preventDefault();
    if (d.ir !== undefined) {
      var n = Number(d.ir);
      if (vistaActual() === n) { iniciar(n); pintar(); } else location.hash = "#" + n;
    } else if (d.app) abrirApp(d.app);
    else if (d.enApp) nota(d.enApp);
    else if (d.empresa) { est.selectorAbierto = false; renderSelector(); nota("Cambiar de empresa funciona igual que hoy."); }
    else if (d.menuGrupo) { est.menuGrupos[d.menuGrupo] = !est.menuGrupos[d.menuGrupo]; renderMenu(); document.getElementById(b.id).focus(); }
    else if (d.toggle) { est.abiertos[d.toggle] = est.abiertos[d.toggle] === false; $("#plan-rubros").innerHTML = htmlRubros(); document.getElementById(b.id).focus(); }
    else if (d.cuenta) { est.codigo = d.cuenta; ir("detalle", 17); }
    else if (d.crear !== undefined) { crearDesdeForm(); abrirCreadas(); est.busqueda = ""; ir("plan", 7); }
    else if (d.guardarStock !== undefined) { est.guardado = true; ir("costo", 13); }
    else if (b.classList.contains("selector-actual")) { est.selectorAbierto = !est.selectorAbierto; renderSelector(); $(".selector-actual").focus(); }
    else if (b.classList.contains("menu-lateral-boton")) { est.menuAbierto = !est.menuAbierto; renderMenu(); }
    else if (b.classList.contains("selector-de-tema")) {
      var nuevo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      aplicarTema(nuevo);
      try { localStorage.setItem(CLAVE_TEMA, nuevo); } catch (e) {}
    }
  });
  document.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t.id === "nombre") est.form.nombre = t.value;
    if (t.id === "monto") est.form.monto = t.value;
    if (t.dataset.conteo) est.conteo[t.dataset.conteo] = t.value;
    if (t.id === "plan-buscar") { est.busqueda = t.value; $("#plan-rubros").innerHTML = htmlRubros(); }
  });
  document.addEventListener("change", function (ev) {
    var t = ev.target;
    if (t.type !== "radio") return;
    est.form[t.name] = t.value;
    delete est.form.err[t.name];
    if (t.name === "desde") {
      // Otro mes es otra pregunta: lo que había se responde de nuevo.
      est.form.habia = ""; est.form.monto = ""; est.form.err = {};
    }
    if (variosMeses() && (est.vista === "pasar" || est.vista === "datos") && est.form.tipo === "mercaderia") {
      est.n = est.vista === "pasar" ? (est.form.desde === "diciembre" ? 21 : 15) : faltaContar() ? 22 : 19;
      history.replaceState(null, "", "#" + est.n);
    }
    pintar(t.id);
  });
  document.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var cual = ev.target.dataset.form, f = est.form, c = est.codigo && cuenta(est.codigo);
    if (cual === "tipo" || cual === "clasificar") {
      f.err = f.tipo ? {} : { tipo: "Elegí una opción para seguir." };
      if (!f.tipo) { pintar(); return enfocarError(); }
      if (cual === "tipo") return ir("datos", f.tipo === "mercaderia" ? pasoDatos() : 6);
      c.tipo = f.tipo;
      ir("detalle", 17);
      return nota("Listo: " + c.nombre + " figura en " + tipo(c.tipo).n + ". Sus movimientos no cambiaron.");
    }
    if (cual === "datos") {
      if (!validarDatos()) { pintar(); return enfocarError(); }
      return ir("resumen", f.tipo === "mercaderia" && f.stock === "si" ? (variosMeses() ? 20 : 4) : 5);
    }
    if (cual === "pasar") {
      f.err = {}; validarInicial();
      if (Object.keys(f.err).length) { pintar(); return enfocarError(); }
      est.creadas = [];
      crearPar(c.codigo, sinPrefijo(c.nombre), inicialDe(f), COMPRAS_CAFE, f.desde);
      ir("detalle", 17);
      return nota("Listo: " + c.nombre + " lleva stock desde " + f.desde + " 2026.");
    }
    if (cual === "stock") {
      if (revisarConteo()) return ir("costo", 9);
      est.n = Object.keys(est.errores).some(function (k) { return est.errores[k].indexOf("Revisá") >= 0; }) ? 10 : 14;
      history.replaceState(null, "", "#" + est.n);
      pintar(); enfocarError();
    }
  });
  window.addEventListener("hashchange", function () { iniciar(vistaActual()); nota(""); pintar(); window.scrollTo(0, 0); });

  aplicarTema(temaInicial());
  iniciar(vistaActual());
  pintar();
})();
