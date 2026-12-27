// Maqueta · ficha #460: clientes y proveedores (ficha, movimientos y saldo de cada uno).
// Estática y en memoria: no habla con ningún servidor, no lee archivos y no guarda datos.
(function () {
  "use strict";

  var CLAVE_TEMA = "finperz-tema";
  var SOL = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

  // Menú real de apps/web/app/menu-catalogo.ts con Clientes y Proveedores dentro de Finanzas (#460).
  var MENU = [
    { id: "inicio", fija: true, nodos: [
      { tipo: "item", clave: "inicio", etiqueta: "Inicio", icono: "inicio", vista: "1" },
      { tipo: "item", clave: "bandeja", etiqueta: "Bandeja", icono: "bandeja", nota: "La bandeja se ve en la maqueta de la ficha #333. El caso de Fudo de esta maqueta se abre desde el Inicio o en el estado 12." }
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
      { tipo: "item", clave: "clientes", etiqueta: "Clientes", icono: "clientes", vista: "2" },
      { tipo: "item", clave: "proveedores", etiqueta: "Proveedores", icono: "proveedores", vista: "8" },
      { tipo: "item", etiqueta: "Compras", icono: "compras", proximo: true },
      { tipo: "item", etiqueta: "Arqueos de caja", icono: "arqueos", nota: "El arqueo de caja se ve en la maqueta de la ficha #238." },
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
      { tipo: "item", etiqueta: "Libro diario", icono: "movimientos", nota: "El libro diario se ve en la app real." },
      { tipo: "item", etiqueta: "Libro mayor", icono: "mayor", nota: "El libro mayor se ve en la app real." },
      { tipo: "item", etiqueta: "Resultado", icono: "resultado", nota: "El resultado se ve en la app real." },
      { tipo: "item", etiqueta: "Cierre del mes", icono: "cierre", nota: "El cierre del mes se ve en la app real." }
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
      { tipo: "item", etiqueta: "Personalizar menú", icono: "ajustar", nota: "Personalizar menú se ve en la app real." }
    ] }
  ];
  var abiertos = { "puntos-venta": true };

  // ---------- Datos inventados (noviembre de 2026, Café Ejemplo) ----------
  // Cada movimiento: importe en centavos; positivo = sube lo que te deben o lo que le debés; negativo = lo baja.
  var DATOS = {
    clientes: [
      {
        id: "coworking", nombre: "Coworking Ejemplo", contacto: "admin@coworking.ejemplo · 11 5555-0101",
        cuit: "30-00000000-1 (inventado)", desde: "12/11/2026",
        mov: [
          { fecha: "12/11/2026", tipo: "Venta a cuenta", detalle: "FC 0002-00000141 · Consumo de noviembre", importe: 8400000 },
          { fecha: "20/11/2026", tipo: "Cobro", detalle: "Cobro parcial · Mercado Pago", importe: -3000000 },
          { fecha: "26/11/2026", tipo: "Venta a cuenta", detalle: "FC 0002-00000163 · Catering de reunión", importe: 4640000 }
        ]
      },
      {
        id: "inmobiliaria", nombre: "Inmobiliaria Ejemplo", contacto: "pagos@inmobiliaria.ejemplo · 11 5555-0102",
        cuit: "30-00000000-4 (inventado)", desde: "18/11/2026",
        mov: [
          { fecha: "18/11/2026", tipo: "Venta a cuenta", detalle: "FC 0002-00000152 · Desayunos para reuniones", importe: 4200000 }
        ]
      },
      {
        id: "academia", nombre: "Academia Ejemplo", contacto: "tesoreria@academia.ejemplo · 11 5555-0103",
        cuit: "30-00000000-6 (inventado)", desde: "24/11/2026",
        mov: [
          { fecha: "24/11/2026", tipo: "Venta a cuenta", detalle: "FC 0002-00000158 · Catering de cursos", importe: 1800000 },
          { fecha: "27/11/2026", tipo: "Cobro", detalle: "Transferencia a Banco Norte", importe: -1800000 }
        ]
      }
    ],
    proveedores: [
      {
        id: "tostadero", nombre: "Tostadero Ejemplo", contacto: "Café en grano",
        cuit: "30-00000000-7 (inventado)", desde: "24/11/2026",
        mov: [
          { fecha: "08/11/2026", tipo: "Compra", detalle: "FB 0002-00004811 · Café en grano", importe: 15000000 },
          { fecha: "15/11/2026", tipo: "Pago", detalle: "Transferencia desde Banco Norte", importe: -15000000 },
          { fecha: "24/11/2026", tipo: "Compra", detalle: "FB 0002-00004902 · Café en grano, sin pagar", importe: 9360000 }
        ]
      },
      {
        id: "distribuidora", nombre: "Distribuidora Sur", contacto: "Bebidas",
        cuit: "30-00000000-8 (inventado)", desde: "18/11/2026",
        mov: [
          { fecha: "18/11/2026", tipo: "Compra", detalle: "FB 0001-00087412 · Bebidas", importe: 12870000 }
        ]
      },
      {
        id: "lacteos", nombre: "Lácteos Inventados", contacto: "Leche y crema",
        cuit: "30-00000000-9 (inventado)", desde: "12/11/2026",
        mov: [
          { fecha: "12/11/2026", tipo: "Compra", detalle: "FB 0004-00019230 · Leche y crema", importe: 6440000 },
          { fecha: "21/11/2026", tipo: "Pago", detalle: "Pago parcial · Caja", importe: -2000000 }
        ]
      },
      {
        id: "limpieza", nombre: "Limpieza Ejemplo", contacto: "Artículos de limpieza",
        cuit: "20-00000000-5 (inventado)", desde: "10/11/2026",
        mov: [
          { fecha: "10/11/2026", tipo: "Compra", detalle: "FC 0001-00000318 · Artículos de limpieza", importe: 3680000 },
          { fecha: "13/11/2026", tipo: "Pago", detalle: "Por caja", importe: -3680000 }
        ]
      }
    ]
  };

  // ---------- Textos por lado: misma pantalla, distintos textos ----------
  var LADOS = {
    clientes: {
      id: "clientes", plural: "Clientes", singular: "Cliente", pluralMin: "clientes", singularMin: "cliente",
      ruta: "Clientes", vistaLista: "2", vistaAlta: "4", vistaFicha: "5", vistaMov: "6",
      nuevo: "Nuevo cliente", guardar: "Guardar cliente",
      bajadaLista: "Lo que te deben tus clientes. Cada uno tiene su cuenta corriente, creada sola al dar de alta la ficha.",
      totalLabel: "/ Te deben :",
      buscarLabel: "Buscar cliente", buscarPlaceholder: "Nombre o contacto",
      desde: "Debe desde", desdeLargo: "Desde el",
      datoLista: "Contacto", datoFicha: "Contacto",
      saldoCero: "Al día", saldoCeroTxt: "No te debe nada.",
      etiquetaFicha: "Cuenta corriente",
      accion: "Registrar cobro", accionMin: "cobro", accionTitulo: "Registrar cobro",
      importeLabel: "Importe que te paga",
      importeAyuda: "Podés poner un importe menor que la deuda: es un cobro parcial.",
      medioLegend: "¿Dónde entró el cobro?",
      queQueda: "Queda por cobrar", queQuedaFavor: "Saldo a favor del cliente",
      tituloMovimientos: "Ventas a cuenta y cobros",
      notaMov: "El saldo se calcula solo: cada venta a cuenta suma y cada cobro resta.",
      notaAlDia: "El saldo está en cero. La cuenta y su historial siguen guardados.",
      queSuma: "Venta a cuenta", queSumaTxt: "Sube lo que te debe. Se registra cuando ocurre, una sola vez en Ventas.",
      queResta: "Cobro", queRestaTxt: "Baja lo que te debe. Entra en Caja, Banco o Mercado Pago y solo cancela la deuda: no se cuenta otra vez como venta.",
      asientoSuma: "Debe <strong>Clientes · nombre del cliente</strong> / Haber <strong>Ventas</strong>",
      asientoResta: "Debe <strong>Caja, Banco o Mercado Pago</strong> / Haber <strong>Clientes · nombre del cliente</strong>",
      notaComo: "Un cobro no se cuenta otra vez como venta. El cobro no vuelve a sumar al semáforo del monotributo: la venta ya sumó cuando se registró.",
      notaMovExtra: "Las ventas cobradas en el momento no aparecen acá.",
      notaResumen: "Entra en el medio elegido y baja la deuda. No se cuenta otra vez como venta.",
      notaResumenFavor: "Entra entero en la misma cuenta. La próxima venta a cuenta descuenta el saldo a favor sola, sin asiento aparte. Si le devolvés esa plata, no es un gasto ni cambia tus ventas: solo baja el saldo a favor.",
      notaMedios: "Mercado Pago es solo para plata que ya está en tu saldo, por ejemplo una transferencia. Los cobros con QR o tarjeta, los descuentos al cobrar y los incobrables todavía no se registran desde acá.",
      excedeTitulo: function (diff) { return "El cobro es " + fmt(diff) + " más que la deuda"; },
      excedeTexto: function (ent, saldo, importe, diff) {
        return ent.nombre + " te debe " + fmt(saldo) + ". Si registrás " + fmt(importe) +
          ", entra entero en la misma cuenta y queda con saldo a favor del cliente por " + fmt(diff) +
          ". La próxima venta a cuenta lo descuenta sola, sin asiento aparte.";
      },
      excedeCheck: "Entiendo y quiero registrar el cobro igual",
      confirmarIgual: "Registrar cobro igual",
      exitoParcial: function (ent, importe, medio, queda) {
        return "Cobro registrado (ejemplo): " + fmt(importe) + " en " + medio + ". La deuda de " + ent.nombre +
          " baja a " + fmt(queda) + ". No se crea una venta nueva.";
      },
      exitoFavor: function (ent, importe, medio, diff) {
        return "Cobro registrado (ejemplo): " + fmt(importe) + " en " + medio + ". La cuenta de " + ent.nombre +
          " queda con saldo a favor del cliente por " + fmt(diff) + ". La próxima venta a cuenta lo descuenta sola, sin asiento aparte.";
      },
      codigoCuenta: "1.1.03.01", nombreCuenta: "Cuentas corrientes de clientes",
      ayudaAlta: "Cuando registres una venta a cuenta o un cobro, se ordenan en esta cuenta. La cuenta madre queda solo como agrupadora y no recibe asientos. No tenés que crear ni elegir la cuenta en el plan.",
      desactivar: "Desactivar cliente",
      notaDesactivar: "Se puede desactivar porque el saldo está en cero y no tiene propuestas pendientes. Con movimientos no se borra: se conserva la historia y se puede reactivar.",
      vacioTitulo: "Todavía no hay clientes.",
      vacioTexto: "Cuando cargues el primero, su cuenta corriente se crea sola en el plan. Vos solo ponés el nombre: el resto lo ordena finperz.",
      vacioCta: "Cargar el primer cliente"
    },
    proveedores: {
      id: "proveedores", plural: "Proveedores", singular: "Proveedor", pluralMin: "proveedores", singularMin: "proveedor",
      ruta: "Proveedores", vistaLista: "8", vistaAlta: "9", vistaFicha: "10", vistaMov: "11",
      nuevo: "Nuevo proveedor", guardar: "Guardar proveedor",
      bajadaLista: "Lo que les debés a tus proveedores. Cada uno tiene su cuenta corriente, creada sola al dar de alta la ficha.",
      totalLabel: "/ Les debés :",
      buscarLabel: "Buscar proveedor", buscarPlaceholder: "Nombre, CUIT o qué le comprás",
      desde: "Le debés desde", desdeLargo: "Desde el",
      datoLista: "Qué le comprás", datoFicha: "Qué le comprás",
      saldoCero: "Al día", saldoCeroTxt: "No le debés nada.",
      etiquetaFicha: "Cuenta corriente",
      accion: "Registrar pago", accionMin: "pago", accionTitulo: "Registrar pago",
      importeLabel: "Importe que le pagás",
      importeAyuda: "Podés poner un importe menor que la deuda: es un pago parcial.",
      medioLegend: "¿De dónde salió el pago?",
      queQueda: "Queda por pagar", queQuedaFavor: "Saldo a favor nuestro",
      tituloMovimientos: "Compras, servicios y pagos",
      notaMov: "El saldo se calcula solo: cada compra o servicio sin pagar suma y cada pago resta.",
      notaAlDia: "El saldo está en cero. La cuenta y su historial siguen guardados.",
      queSuma: "Compra o servicio sin pagar", queSumaTxt: "Sube lo que le debés. Se registra cuando ocurre, una sola vez en Compras o en el gasto.",
      queResta: "Pago", queRestaTxt: "Baja lo que le debés. Sale de Caja, Banco o Mercado Pago y solo cancela la deuda: no se cuenta otra vez como gasto.",
      asientoSuma: "Debe <strong>Compras o gasto</strong> / Haber <strong>Proveedores · nombre del proveedor</strong>",
      asientoResta: "Debe <strong>Proveedores · nombre del proveedor</strong> / Haber <strong>Caja, Banco o Mercado Pago</strong>",
      notaComo: "Un pago no se cuenta otra vez como gasto. Un pago que después aparece en el extracto se concilia con este asiento y no se registra de nuevo.",
      notaMovExtra: "Las compras pagadas en el momento no aparecen acá.",
      notaResumen: "Sale entero de la misma cuenta y baja la deuda. No se cuenta otra vez como gasto.",
      notaResumenFavor: "Queda entero en la cuenta del proveedor como saldo a favor nuestro. La próxima compra sin pagar lo descuenta sola. Si te devuelve esa plata, no es una venta ni un ingreso: solo baja el saldo a favor.",
      notaMedios: "",
      excedeTitulo: function (diff) { return "El pago es " + fmt(diff) + " más que la deuda"; },
      excedeTexto: function (ent, saldo, importe, diff) {
        return "Le debés " + fmt(saldo) + " a " + ent.nombre + ". Si registrás " + fmt(importe) +
          ", entra entero en la misma cuenta y queda un saldo a favor nuestro por " + fmt(diff) + ".";
      },
      excedeCheck: "Entiendo y quiero registrar el pago igual",
      confirmarIgual: "Registrar pago igual",
      exitoParcial: function (ent, importe, medio, queda) {
        return "Pago registrado (ejemplo): " + fmt(importe) + " desde " + medio + ". La deuda con " + ent.nombre +
          " baja a " + fmt(queda) + ". No se crea un gasto nuevo.";
      },
      exitoFavor: function (ent, importe, medio, diff) {
        return "Pago registrado (ejemplo): " + fmt(importe) + " desde " + medio + ". Queda un saldo a favor nuestro de " +
          fmt(diff) + " con " + ent.nombre + ".";
      },
      codigoCuenta: "2.1.01.01", nombreCuenta: "Proveedores",
      ayudaAlta: "Cuando registres una compra, un servicio facturado sin pagar o un pago, se ordenan en esta cuenta. La cuenta madre queda solo como agrupadora y no recibe asientos. No tenés que crear ni elegir la cuenta en el plan.",
      desactivar: "Desactivar proveedor",
      notaDesactivar: "Se puede desactivar porque el saldo está en cero y no tiene propuestas pendientes. Con movimientos no se borra: se conserva la historia y se puede reactivar.",
      vacioTitulo: "Todavía no hay proveedores.",
      vacioTexto: "Cargá el primero y su cuenta corriente se crea sola en el plan. Después, cada compra o pago se ordena en su ficha.",
      vacioCta: "Cargar el primer proveedor"
    }
  };

  var MEDIOS = [
    { v: "caja", nombre: "Caja", detalle: "Efectivo en poder · 1.1.01.01", icono: "caja" },
    { v: "banco", nombre: "Banco", detalle: "Banco Norte, cuenta corriente · 1.1.01.03.51", icono: "banco" },
    { v: "mp", nombre: "Mercado Pago", detalle: "Mercado Pago disponible · 1.1.01.03.50", icono: "billetera" }
  ];

  var GRABADO_SVG =
    '<svg viewBox="0 0 360 280" role="img" aria-label="Grabado inventado: un cuaderno de cuentas abierto como mesa, una taza humeante encima y una moneda-sol de fondo">' +
    '<defs>' +
      '<pattern id="cp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" stroke-width="1"/></pattern>' +
      '<pattern id="cp-hatch2" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-30)"><line x1="0" y1="0" x2="0" y2="9" stroke="currentColor" stroke-width=".8"/></pattern>' +
    '</defs>' +
    '<circle cx="272" cy="64" r="34" fill="url(#cp-hatch2)" stroke="currentColor" stroke-width="1.5"/>' +
    '<circle cx="272" cy="64" r="24" fill="var(--piedra-raised)" stroke="currentColor" stroke-width="1.2"/>' +
    '<path d="M272 52v24M281 59c-2.5-2.4-15-3-15 2.7 0 6 15 2.7 15 8.4 0 5.7-13 5.2-15.5 2.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
    '<path d="M272 13v-8M306 30l6-6M322 64h8M306 98l6 6M238 30l-6-6M222 64h-8M238 98l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/>' +
    '<path d="M18 238c52-20 100-18 146-4 42-24 96-32 138-8 20 11 34 12 46 8v30H18z" fill="url(#cp-hatch)" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M64 150l116-24 116 24-116 34z" fill="var(--piedra-raised)" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="M64 150l116 34v24L64 174z" fill="url(#cp-hatch2)" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M296 150l-116 34v24l116-34z" fill="url(#cp-hatch)" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M180 184v24" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M84 157l74-15M90 165l62-13M92 172l48-10M206 142l64 13M206 149l70 15M210 157l56 12" stroke="currentColor" stroke-width="1" opacity=".65"/>' +
    '<path d="M150 102h52v20a16 16 0 0 1-16 16h-20a16 16 0 0 1-16-16z" fill="var(--piedra-raised)" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="M202 108h9a10 10 0 0 1 0 20h-9" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="M150 124h52" stroke="currentColor" stroke-width="1.2"/>' +
    '<path d="M163 92c0-7 9-9 9-17M180 90c0-7 9-9 9-17M195 94c0-6 7-8 7-14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '<circle cx="108" cy="112" r="10" fill="var(--piedra-raised)" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M108 106.5v11M112 109c-1.2-.9-5.6-.9-5.6.9 0 1.9 5.6.9 5.6 2.8 0 1.8-5 1.6-6 .8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' +
    '<path d="M114 128l8 10M102 134l-8 10" stroke="currentColor" stroke-width="1" stroke-dasharray="2 4"/>' +
    '<path d="M56 70l3 8 8 3-8 3-3 8-3-8-8-3 8-3zM316 142l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="currentColor" opacity=".7"/>' +
    '</svg>';

  var vistaActual = "1";
  var foco = { clientes: "coworking", proveedores: "tostadero" };
  var relojNota = null;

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
    return (negativo ? "− " : "") + "$ " + s + "," + (dec < 10 ? "0" : "") + dec;
  }
  function parsearImporte(texto) {
    var limpio = String(texto || "").replace(/\s/g, "").replace(/\$/g, "");
    if (!limpio) return 0;
    if (limpio.indexOf(",") !== -1) limpio = limpio.replace(/\./g, "").replace(",", ".");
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
  function saldoDe(ent) {
    return ent.mov.reduce(function (s, m) { return s + m.importe; }, 0);
  }
  function entidad(lado, id) {
    var lista = DATOS[lado];
    for (var i = 0; i < lista.length; i++) if (lista[i].id === id) return lista[i];
    return lista[0];
  }
  function totalDe(lado) {
    return DATOS[lado].reduce(function (s, e) { return s + saldoDe(e); }, 0);
  }
  function metaDe(lado) {
    var L = LADOS[lado];
    var lista = DATOS[lado];
    var conSaldo = lista.filter(function (e) { return saldoDe(e) > 0; }).length;
    var alDia = lista.filter(function (e) { return saldoDe(e) <= 0; }).length;
    return lista.length + " " + (lista.length === 1 ? L.singularMin : L.pluralMin) + " · " +
      conSaldo + " con saldo · " + alDia + " al día";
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
    if (vistaActual === "12") return "bandeja";
    if (["2", "3", "4", "5", "6", "7", "13"].indexOf(vistaActual) !== -1) return "clientes";
    if (["8", "9", "10", "11"].indexOf(vistaActual) !== -1) return "proveedores";
    return "";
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
      return '<a class="' + claseBase + '" href="#' + esc(nodo.vista) + '" data-ir="' + esc(nodo.vista) + '"' +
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

  // ---------- Inicio ----------
  function llenarInicio() {
    var datos = {
      "total-clientes": fmt(totalDe("clientes")),
      "meta-clientes": metaDe("clientes"),
      "total-proveedores": fmt(totalDe("proveedores")),
      "meta-proveedores": metaDe("proveedores")
    };
    todos("[data-dato]").forEach(function (el) {
      var k = el.getAttribute("data-dato");
      if (Object.prototype.hasOwnProperty.call(datos, k)) el.textContent = datos[k];
    });
  }

  // ---------- Lista (clientes y proveedores: misma pantalla) ----------
  function filaHtml(lado, ent) {
    var L = LADOS[lado];
    var saldo = saldoDe(ent);
    var alDia = saldo === 0;
    var aFavor = saldo < 0;
    var desde = alDia ? L.saldoCero : L.desde + " " + ent.desde;
    var saldoTexto = aFavor ? (lado === "clientes" ? "A favor del cliente: " : "A favor nuestro: ") + fmt(-saldo) : fmt(saldo);
    return '<li><button class="cp-fila" type="button" data-abrir="' + lado + ":" + ent.id + '">' +
      '<span class="cp-fila-datos">' +
        '<span class="cp-fila-nombre">' + esc(ent.nombre) + "</span>" +
        '<span class="cp-fila-sub">' + esc(L.datoLista) + " · " + esc(ent.contacto) +
          '<span class="cp-fila-desde-movil"> · ' + esc(desde) + "</span></span>" +
      "</span>" +
      '<span class="cp-fila-desde">' + esc(desde) + "</span>" +
      '<span class="cp-fila-saldo' + (alDia ? " es-cero" : "") + '">' + saldoTexto + "</span>" +
      icono("flecha") +
      "</button></li>";
  }
  function pintarFilasLista(n, lado, consulta) {
    var L = LADOS[lado];
    var todas = DATOS[lado];
    var norm = String(consulta || "").trim().toLowerCase();
    var filtradas = todas.filter(function (e) {
      if (!norm) return true;
      return (e.nombre + " " + e.contacto + " " + e.cuit).toLowerCase().indexOf(norm) !== -1;
    });
    var ul = document.getElementById("cp-filas-" + n);
    if (!ul) return;
    ul.innerHTML = filtradas.length
      ? filtradas.map(function (e) { return filaHtml(lado, e); }).join("")
      : '<li><p class="cp-lista-vacia-busqueda">No encontramos ningún ' + L.singularMin + " con «" + esc(String(consulta).trim()) + "». Probá con otro nombre.</p></li>";
    var cant = document.getElementById("cp-cant-" + n);
    if (cant) {
      var cuantas = norm ? filtradas.length + " de " + todas.length : String(todas.length);
      cant.textContent = cuantas + " " + (todas.length === 1 ? L.singularMin : L.pluralMin);
    }
  }
  function renderLista(n, lado, vacia) {
    var cont = document.getElementById("cp-lista-" + n);
    if (!cont) return;
    var L = LADOS[lado];
    var otro = lado === "clientes" ? "proveedores" : "clientes";
    var LO = LADOS[otro];
    var tabs =
      '<nav class="cp-tabs" aria-label="Clientes y proveedores">' +
        '<a class="cp-tab" href="#' + L.vistaLista + '" data-ir="' + L.vistaLista + '" aria-current="page">' +
          icono(lado === "clientes" ? "clientes" : "proveedores") + "<span>" + L.plural + "</span></a>" +
        '<a class="cp-tab" href="#' + LO.vistaLista + '" data-ir="' + LO.vistaLista + '">' +
          icono(otro === "clientes" ? "clientes" : "proveedores") + "<span>" + LO.plural + "</span></a>" +
      "</nav>";
    var cabecera =
      '<header class="cp-cab">' +
        "<div>" +
          '<p class="migaja">/ ' + L.ruta + " · Café Ejemplo :</p>" +
          '<h2 class="pantalla-titulo">' + L.plural + "</h2>" +
          '<p class="panel-bajada">' + L.bajadaLista + "</p>" +
        "</div>" +
        '<button class="btn btn-ink" type="button" data-ir="' + L.vistaAlta + '">' + icono("mas") + L.nuevo + "</button>" +
      "</header>";
    var cuerpo;
    if (vacia) {
      cuerpo =
        '<section class="cp-vacio" aria-labelledby="cp-vacio-tit-' + n + '">' +
          '<div class="cp-vacio-texto">' +
            '<span class="label">/ ' + L.ruta + " · Todavía nada :</span>" +
            '<h3 class="cp-vacio-titulo" id="cp-vacio-tit-' + n + '">' + L.vacioTitulo + "</h3>" +
            "<p>" + L.vacioTexto + "</p>" +
            '<div class="cp-vacio-acciones">' +
              '<button class="btn btn-ink" type="button" data-ir="' + L.vistaAlta + '">' + L.vacioCta + "</button>" +
              '<button class="btn btn-sec" type="button" data-ir="' + LO.vistaLista + '">Ver ' + LO.pluralMin + "</button>" +
            "</div>" +
          "</div>" +
          '<figure class="cp-grabado">' + GRABADO_SVG + "<figcaption>Grabado inventado · datos de ejemplo</figcaption></figure>" +
        "</section>";
    } else {
      cuerpo =
        '<div class="cp-resumen-lista">' +
          '<div><p class="label">' + L.totalLabel + '</p><p class="cp-resumen-num">' + fmt(totalDe(lado)) + "</p></div>" +
          '<p class="cp-resumen-meta">' + esc(metaDe(lado)) + "</p>" +
        "</div>" +
        '<div class="cp-lista-herramientas">' +
          '<div class="cp-campo cp-buscar">' +
            '<label for="buscar-' + n + '">' + L.buscarLabel + "</label>" +
            '<div class="cp-buscar-caja">' + icono("buscar") +
              '<input id="buscar-' + n + '" type="search" autocomplete="off" placeholder="' + esc(L.buscarPlaceholder) + '">' +
            "</div>" +
          "</div>" +
          '<p class="cp-lista-cantidad" id="cp-cant-' + n + '" role="status" aria-live="polite"></p>' +
        "</div>" +
        '<div class="tarjeta cp-lista-card">' +
          '<div class="cp-lista-cab" aria-hidden="true"><span>Nombre</span><span>' + L.desde + "</span><span>Saldo</span><span></span></div>" +
          '<ul class="cp-filas" id="cp-filas-' + n + '"></ul>' +
        "</div>";
    }
    cont.innerHTML = cabecera + tabs + cuerpo;
    if (!vacia) {
      var input = document.getElementById("buscar-" + n);
      input.addEventListener("input", function () { pintarFilasLista(n, lado, input.value); });
      pintarFilasLista(n, lado, "");
    }
  }

  // ---------- Alta (misma pantalla para cliente y proveedor) ----------
  function renderAlta(n, lado) {
    var cont = document.getElementById("cp-alta-" + n);
    if (!cont) return;
    var L = LADOS[lado];
    var esCli = lado === "clientes";
    cont.innerHTML =
      '<button class="enlace-boton cp-volver" type="button" data-ir="' + L.vistaLista + '">← Volver a ' + L.pluralMin + "</button>" +
      '<header class="cp-cab">' +
        "<div>" +
          '<p class="migaja">/ ' + L.ruta + " · Alta :</p>" +
          '<h2 class="pantalla-titulo">' + L.nuevo + "</h2>" +
          '<p class="panel-bajada">Con el nombre alcanza para empezar. Al guardar, finperz crea la ficha y su cuenta corriente en el plan de cuentas.</p>' +
        "</div>" +
      "</header>" +
      '<div class="cp-alta-grid">' +
        '<form class="tarjeta cp-form" id="alta-' + n + '" novalidate>' +
          '<div class="cp-campo">' +
            '<label for="alta-nombre-' + n + '">Nombre</label>' +
            '<input id="alta-nombre-' + n + '" name="nombre" type="text" autocomplete="off" required aria-describedby="alta-error-' + n + '" placeholder="' + (esCli ? "Ej.: Coworking Ejemplo" : "Ej.: Tostadero Ejemplo") + '">' +
          "</div>" +
          '<div class="cp-form-fila">' +
            '<div class="cp-campo">' +
              '<label for="alta-cuit-' + n + '">CUIT (opcional)</label>' +
              '<input id="alta-cuit-' + n + '" name="cuit" type="text" inputmode="numeric" autocomplete="off" placeholder="30-00000000-0">' +
            "</div>" +
            '<div class="cp-campo">' +
              '<label for="alta-dato-' + n + '">' + (esCli ? "Contacto (opcional)" : "Qué le comprás (opcional)") + "</label>" +
              '<input id="alta-dato-' + n + '" name="dato" type="text" autocomplete="off" placeholder="' + (esCli ? "Teléfono o email" : "Ej.: Café en grano") + '">' +
            "</div>" +
          "</div>" +
          '<p class="cp-error" id="alta-error-' + n + '" role="alert"></p>' +
          '<div class="cp-acciones">' +
            '<button class="btn btn-ink" type="submit">' + L.guardar + "</button>" +
            '<button class="btn btn-sec" type="button" data-ir="' + L.vistaLista + '">Cancelar</button>' +
          "</div>" +
          '<p class="cp-estado" id="alta-estado-' + n + '" role="status" aria-live="polite"></p>' +
        "</form>" +
        '<aside class="cp-cuenta-preview" aria-labelledby="cp-cuenta-tit-' + n + '">' +
          '<p class="label">/ En el plan de cuentas :</p>' +
          '<h3 id="cp-cuenta-tit-' + n + '">Su cuenta corriente se crea sola</h3>' +
          '<div class="cp-cuenta-codigo">' + icono("libro") +
            "<span><strong>" + L.codigoCuenta + " · " + L.nombreCuenta + '</strong>' +
            '<small id="cp-cuenta-sub-' + n + '">Subcuenta nueva: se crea al guardar</small></span>' +
          "</div>" +
          '<div class="cp-cuenta-chips"><span class="etiqueta">Imputable</span><span class="etiqueta">Pesos</span><span class="etiqueta">Admite saldo a favor</span></div>' +
          '<p class="ayuda">' + L.ayudaAlta + "</p>" +
        "</aside>" +
      "</div>";

    var form = document.getElementById("alta-" + n);
    var nombre = document.getElementById("alta-nombre-" + n);
    var sub = document.getElementById("cp-cuenta-sub-" + n);
    var error = document.getElementById("alta-error-" + n);
    var estado = document.getElementById("alta-estado-" + n);
    nombre.addEventListener("input", function () {
      var v = nombre.value.trim();
      sub.textContent = v ? "Subcuenta nueva: " + v : "Subcuenta nueva: se crea al guardar";
      if (v) error.textContent = "";
    });
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var v = nombre.value.trim();
      if (!v) {
        error.textContent = "Poné el nombre para guardar.";
        estado.textContent = "";
        nombre.focus();
        return;
      }
      error.textContent = "";
      var msg = "En la app se guarda " + (esCli ? "el cliente" : "el proveedor") + " «" + v + "» y se crea su cuenta corriente como subcuenta de " +
        L.codigoCuenta + " · " + L.nombreCuenta + ". La maqueta no guarda datos.";
      estado.textContent = msg;
      nota(msg);
    });
  }

  // ---------- Ficha (misma pantalla para cliente y proveedor) ----------
  function renderFicha(n, lado, id) {
    var cont = document.getElementById("cp-ficha-" + n);
    if (!cont) return;
    var L = LADOS[lado];
    var ent = entidad(lado, id);
    var saldo = saldoDe(ent);
    var alDia = saldo === 0;
    var aFavor = saldo < 0;
    var esCli = lado === "clientes";
    var etiquetaSaldo = aFavor
      ? "/ Saldo a favor :"
      : (esCli ? "/ Te debe :" : "/ Le debés :");
    var detalleSaldo = alDia
      ? L.saldoCeroTxt
      : (aFavor ? (esCli ? "Saldo a favor del cliente" : "Saldo a favor nuestro") : L.desdeLargo + " " + esc(ent.desde));
    var corrido = 0;
    var filas = ent.mov.map(function (m) {
      corrido += m.importe;
      var esMas = m.importe >= 0;
      return "<tr>" +
        '<td class="fecha" data-etiqueta="Fecha">' + esc(m.fecha) + "</td>" +
        '<td class="cp-celda-mov" data-etiqueta="Movimiento"><span>' +
          '<span class="cp-mov-titulo">' + esc(m.tipo) + "</span>" +
          '<span class="cp-mov-detalle">' + esc(m.detalle) + "</span>" +
        "</span></td>" +
        '<td class="num ' + (esMas ? "cp-importe-mas" : "cp-importe-menos") + '" data-etiqueta="Importe">' +
          (esMas ? "+ " : "") + fmt(m.importe) + "</td>" +
        '<td class="num" data-etiqueta="Saldo">' + fmt(corrido) + "</td>" +
      "</tr>";
    }).join("");

    cont.innerHTML =
      '<button class="enlace-boton cp-volver" type="button" data-ir="' + L.vistaLista + '">← Volver a ' + L.pluralMin + "</button>" +
      '<header class="cp-ficha-cab">' +
        '<div class="cp-ficha-id">' +
          '<p class="migaja">/ ' + L.ruta + " · Café Ejemplo :</p>" +
          '<div class="cp-ficha-linea">' +
            '<h2 class="pantalla-titulo">' + esc(ent.nombre) + "</h2>" +
            '<span class="etiqueta">' + L.etiquetaFicha + "</span>" +
            (alDia ? '<span class="etiqueta etiqueta-ok">' + icono("check") + L.saldoCero + "</span>" : "") +
          "</div>" +
          '<p class="cp-ficha-datos">' + icono("persona") + "<span>" + esc(L.datoFicha) + " · " + esc(ent.contacto) + "</span></p>" +
          '<p class="cp-ficha-datos">' + icono("libro") + "<span>" + esc(ent.cuit) + " · Subcuenta de " + L.codigoCuenta + " · " + L.nombreCuenta + "</span></p>" +
        "</div>" +
        '<div class="cp-saldo-card' + (alDia ? " cp-saldo-cero" : "") + '">' +
          '<div class="cp-saldo-texto">' +
            '<p class="label">' + etiquetaSaldo + "</p>" +
            '<p class="cp-saldo-num">' + fmt(Math.abs(saldo)) + "</p>" +
            '<p class="cp-saldo-desde">' + detalleSaldo + "</p>" +
          "</div>" +
          '<div class="cp-saldo-acciones">' +
            '<button class="btn btn-ink" type="button" data-ir="' + L.vistaMov + '">' + L.accion + "</button>" +
            (alDia ? '<button class="btn btn-sec btn-chico" type="button" data-nota="' + esc(L.notaDesactivar) + '">' + L.desactivar + "</button>" : "") +
          "</div>" +
        "</div>" +
      "</header>" +
      '<section class="tarjeta cp-tabla-card" aria-labelledby="cp-mov-tit-' + n + '">' +
        '<div class="cp-tabla-cab">' +
          '<div><p class="label">/ Movimientos :</p><h3 id="cp-mov-tit-' + n + '">' + L.tituloMovimientos + "</h3></div>" +
          '<span class="label">' + ent.mov.length + " " + (ent.mov.length === 1 ? "movimiento" : "movimientos") + "</span>" +
        "</div>" +
        '<div class="tabla-scroll">' +
          '<table class="tabla cp-tabla">' +
            '<thead><tr><th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col" class="num">Importe</th><th scope="col" class="num">Saldo</th></tr></thead>' +
            "<tbody>" + filas +
              '<tr class="cp-total">' +
                '<td colspan="3" class="cp-total-etiqueta" data-etiqueta="Saldo de la cuenta">Saldo de la cuenta</td>' +
                '<td class="num" data-etiqueta="Saldo">' + fmt(corrido) + "</td>" +
              "</tr>" +
            "</tbody>" +
          "</table>" +
        "</div>" +
        '<p class="cp-tabla-nota">' + (alDia ? L.notaAlDia : L.notaMov) + "</p>" +
        '<p class="cp-tabla-nota cp-tabla-nota-fuerte">' + L.notaMovExtra + "</p>" +
      "</section>" +
      '<section class="tarjeta cp-como" aria-labelledby="cp-como-' + n + '">' +
        '<p class="label">/ Cómo se anota :</p>' +
        '<h3 id="cp-como-' + n + '">Cada movimiento tiene un solo efecto</h3>' +
        '<div class="cp-reglas">' +
          '<div class="cp-regla cp-regla-suma"><span class="etiqueta">Suma</span><h4>' + L.queSuma + "</h4><p>" + L.queSumaTxt + "</p></div>" +
          '<div class="cp-regla cp-regla-resta"><span class="etiqueta">Resta</span><h4>' + L.queResta + "</h4><p>" + L.queRestaTxt + "</p></div>" +
        "</div>" +
        '<details class="cp-asientos">' +
          "<summary>Ver el asiento contable</summary>" +
          '<div class="cp-asientos-lista">' +
            '<p class="cp-asiento"><span class="cp-asiento-caso">' + L.queSuma + "</span>" + L.asientoSuma + "</p>" +
            '<p class="cp-asiento"><span class="cp-asiento-caso">' + L.queResta + "</span>" + L.asientoResta + "</p>" +
          "</div>" +
        "</details>" +
        '<p class="cp-nota-chica">' + L.notaComo + "</p>" +
      "</section>";
  }

  // ---------- Registrar cobro / pago ----------
  function renderMov(n, lado, modo) {
    var cont = document.getElementById("cp-mov-" + n);
    if (!cont) return;
    var L = LADOS[lado];
    var esCli = lado === "clientes";
    var ent = entidad(lado, foco[lado]) || entidad(lado, esCli ? "coworking" : "tostadero");
    var saldo = saldoDe(ent);
    var vistaFicha = lado === "clientes" && saldo === 0 ? "13" : L.vistaFicha;
    var importeInicial = modo === "excedido" ? (esCli ? 12000000 : saldo + 2640000) : (esCli ? 2500000 : 3360000);
    var opciones = MEDIOS.map(function (m, i) {
      return '<label class="cp-opcion">' +
        '<input type="radio" name="medio-' + n + '" value="' + m.v + '"' + (i === 1 ? " checked" : "") + ">" +
        '<span class="cp-opcion-ico">' + icono(m.icono) + "</span>" +
        '<span class="cp-opcion-txt"><strong>' + m.nombre + "</strong><small>" + m.detalle + "</small></span>" +
      "</label>";
    }).join("");

    cont.innerHTML =
      '<button class="enlace-boton cp-volver" type="button" data-ir="' + vistaFicha + '">← Volver a la ficha de ' + esc(ent.nombre) + "</button>" +
      '<header class="cp-cab">' +
        "<div>" +
          '<p class="migaja">/ ' + L.ruta + " · " + (esCli ? "Cobro" : "Pago") + " :</p>" +
          '<h2 class="pantalla-titulo">' + L.accionTitulo + "</h2>" +
          '<p class="panel-bajada"><strong style="font-weight:500;color:var(--ink)">' + esc(ent.nombre) + "</strong> · " +
            (esCli ? "Te debe " : "Le debés ") + fmt(saldo) + " al 30/11/2026.</p>" +
        "</div>" +
      "</header>" +
      '<div class="cp-mov-grid">' +
        '<form class="tarjeta cp-mov-form" id="mov-' + n + '" novalidate>' +
          '<div class="cp-campo">' +
            '<label for="mov-importe-' + n + '">' + L.importeLabel + "</label>" +
            '<div class="cp-input-mono"><span aria-hidden="true">$</span>' +
              '<input id="mov-importe-' + n + '" name="importe" type="text" inputmode="decimal" autocomplete="off" value="' + fmt(importeInicial).replace("$ ", "") + '">' +
            "</div>" +
            '<p class="ayuda" id="cp-mov-ayuda-' + n + '">' + L.importeAyuda + "</p>" +
          "</div>" +
          '<fieldset class="cp-medios">' +
            "<legend>" + L.medioLegend + "</legend>" +
            opciones +
            (L.notaMedios ? '<p class="cp-medios-nota">' + L.notaMedios + "</p>" : "") +
          "</fieldset>" +
          '<div class="cp-campo">' +
            '<label for="mov-fecha-' + n + '">Fecha</label>' +
            '<input id="mov-fecha-' + n + '" name="fecha" type="text" inputmode="numeric" autocomplete="off" placeholder="dd/mm/aaaa" value="30/11/2026">' +
          "</div>" +
          '<div class="cp-mov-aviso" id="cp-mov-aviso-' + n + '"></div>' +
          '<div class="acciones-resultado cp-mov-acciones">' +
            '<button class="btn btn-ink" type="submit" id="cp-mov-btn-' + n + '">' + L.accion + "</button>" +
            '<button class="btn btn-sec" type="button" data-ir="' + vistaFicha + '">Cancelar</button>' +
          "</div>" +
          '<p class="cp-mov-estado" id="cp-mov-estado-' + n + '" role="status" aria-live="polite"></p>' +
        "</form>" +
        '<aside class="tarjeta cp-mov-resumen" aria-labelledby="cp-mov-res-tit-' + n + '">' +
          '<p class="label">/ Cómo queda la cuenta :</p>' +
          '<h3 id="cp-mov-res-tit-' + n + '">' + esc(ent.nombre) + "</h3>" +
          '<dl class="cp-res-lista">' +
            "<div><dt>Saldo actual</dt><dd>" + fmt(saldo) + "</dd></div>" +
            '<div class="es-menos"><dt>' + (esCli ? "Este cobro" : "Este pago") + '</dt><dd id="cp-mov-resta-' + n + '"></dd></div>' +
            '<div class="cp-res-total" id="cp-mov-total-' + n + '"><dt id="cp-mov-queda-lbl-' + n + '"></dt><dd id="cp-mov-queda-' + n + '"></dd></div>' +
          "</dl>" +
          '<p class="ayuda" id="cp-mov-nota-' + n + '">' + L.notaResumen + "</p>" +
        "</aside>" +
      "</div>";

    var form = document.getElementById("mov-" + n);
    var input = document.getElementById("mov-importe-" + n);
    var aviso = document.getElementById("cp-mov-aviso-" + n);
    var btn = document.getElementById("cp-mov-btn-" + n);
    var estado = document.getElementById("cp-mov-estado-" + n);
    var resta = document.getElementById("cp-mov-resta-" + n);
    var totalDiv = document.getElementById("cp-mov-total-" + n);
    var quedaLbl = document.getElementById("cp-mov-queda-lbl-" + n);
    var queda = document.getElementById("cp-mov-queda-" + n);
    var notaResumen = document.getElementById("cp-mov-nota-" + n);
    var ayudaParcial = document.getElementById("cp-mov-ayuda-" + n);

    function confirmado() {
      var c = aviso.querySelector("[data-confirmo]");
      return !!(c && c.checked);
    }
    function medioElegido() {
      var sel = form.querySelector('input[name="medio-' + n + '"]:checked');
      if (!sel) return "";
      var v = sel.value;
      for (var i = 0; i < MEDIOS.length; i++) if (MEDIOS[i].v === v) return MEDIOS[i].nombre;
      return "";
    }
    function actualizar() {
      var importe = parsearImporte(input.value);
      var excede = importe > saldo;
      ayudaParcial.hidden = excede;
      resta.textContent = fmt(importe);
      estado.textContent = "";
      estado.className = "cp-mov-estado";
      if (excede) {
        var diff = importe - saldo;
        totalDiv.className = "cp-res-total es-favor";
        quedaLbl.textContent = L.queQuedaFavor;
        queda.textContent = fmt(diff);
        notaResumen.textContent = L.notaResumenFavor;
        aviso.innerHTML =
          '<div class="aviso aviso-malo" role="alert">' + icono("alerta") +
            "<div><h3>" + L.excedeTitulo(diff) + "</h3><p>" + esc(L.excedeTexto(ent, saldo, importe, diff)) + "</p></div>" +
          "</div>" +
          '<label class="cp-check"><input type="checkbox" data-confirmo>' + L.excedeCheck + "</label>";
        btn.textContent = L.confirmarIgual;
        btn.disabled = !confirmado();
      } else {
        totalDiv.className = "cp-res-total";
        quedaLbl.textContent = L.queQueda;
        queda.textContent = fmt(Math.max(0, saldo - importe));
        notaResumen.textContent = L.notaResumen;
        aviso.innerHTML = "";
        btn.textContent = L.accion;
        btn.disabled = importe <= 0;
      }
    }
    input.addEventListener("input", actualizar);
    aviso.addEventListener("change", function (ev) {
      if (ev.target && ev.target.matches && ev.target.matches("[data-confirmo]")) {
        var importe = parsearImporte(input.value);
        btn.disabled = !(importe > saldo && confirmado()) && importe > saldo;
      }
    });
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var importe = parsearImporte(input.value);
      var medio = medioElegido();
      if (importe <= 0) {
        estado.textContent = "Poné un importe mayor que cero.";
        estado.className = "cp-mov-estado es-error";
        input.focus();
        return;
      }
      if (importe > saldo && !confirmado()) {
        estado.textContent = "Marcá la casilla para confirmar el " + L.accionMin + " igual.";
        estado.className = "cp-mov-estado es-error";
        return;
      }
      if (!medio) {
        estado.textContent = esCli ? "Elegí dónde entró el cobro." : "Elegí de dónde salió el pago.";
        estado.className = "cp-mov-estado es-error";
        return;
      }
      estado.className = "cp-mov-estado";
      if (importe > saldo) {
        estado.textContent = L.exitoFavor(ent, importe, medio, importe - saldo);
      } else {
        estado.textContent = L.exitoParcial(ent, importe, medio, saldo - importe);
      }
    });
    actualizar();
  }

  // ---------- Fudo: nombre nuevo con uno parecido ----------
  function renderFudo(n) {
    var cont = document.getElementById("cp-fudo-" + n);
    if (!cont) return;
    var ent = entidad("clientes", "coworking");
    var saldo = saldoDe(ent);
    cont.innerHTML =
      '<header class="cp-cab">' +
        "<div>" +
          '<p class="migaja">/ Bandeja · Fudo · Café Ejemplo :</p>' +
          '<h2 class="pantalla-titulo">Un nombre nuevo desde Fudo</h2>' +
          '<p class="panel-bajada">Fudo trajo una venta a cuenta corriente con un nombre que todavía no tiene ficha. Antes de crearla, finperz te pregunta.</p>' +
        "</div>" +
        '<button class="btn btn-sec" type="button" data-ir="2">Volver a clientes</button>' +
      "</header>" +
      '<div class="cp-fudo-grid">' +
        '<section class="tarjeta cp-fudo-venta" aria-labelledby="cp-fudo-venta-tit">' +
          '<p class="label">/ Venta de Fudo :</p>' +
          '<h3 id="cp-fudo-venta-tit">Venta a cuenta corriente</h3>' +
          '<div class="cp-fudo-dato"><span>Fecha</span><strong>27/11/2026</strong></div>' +
          '<div class="cp-fudo-dato"><span>Comprobante en Fudo</span><strong>Venta 1042</strong></div>' +
          '<div class="cp-fudo-dato"><span>Importe</span><strong>$ 15.000,00</strong></div>' +
          '<div class="cp-fudo-nombre"><span>Nombre que trajo Fudo</span><strong>Coworking Ejemplo SRL</strong></div>' +
          '<p class="ayuda">La venta ya está en Fudo: no se vuelve a cargar. Todavía no tiene ficha ni cuenta corriente.</p>' +
        "</section>" +
        '<section class="tarjeta cp-fudo-parecido" aria-labelledby="cp-fudo-par-tit">' +
          '<p class="label">/ Se parece a uno que ya tenés :</p>' +
          '<h3 id="cp-fudo-par-tit">' + esc(ent.nombre) + "</h3>" +
          '<div class="cp-fudo-dato"><span>Contacto</span><strong style="font-weight:400;font-family:var(--font-sans)">' + esc(ent.contacto) + "</strong></div>" +
          '<div class="cp-fudo-dato"><span>Subcuenta de</span><strong>' + LADOS.clientes.codigoCuenta + "</strong></div>" +
          '<div class="cp-fudo-dato"><span>Te debe al 30/11</span><strong>' + fmt(saldo) + "</strong></div>" +
          '<p class="ayuda">Revisalo antes de decidir: si es la misma persona, conviene usar esta cuenta y no crear otra ficha.</p>' +
        "</section>" +
      "</div>" +
      '<section class="tarjeta cp-fudo-pregunta" aria-labelledby="cp-fudo-preg-tit">' +
        '<p class="label">/ Qué hacemos con la venta :</p>' +
        '<h3 id="cp-fudo-preg-tit">¿Es el mismo cliente o es uno nuevo?</h3>' +
        '<fieldset class="cp-opciones" id="cp-fudo-opciones-' + n + '">' +
          "<legend class=\"sr\">Elegí una opción para el nombre nuevo de Fudo</legend>" +
          '<label class="cp-opcion"><input type="radio" name="fudo-destino-' + n + '" value="mismo">' +
            '<span class="cp-opcion-txt"><strong>Es el mismo: usar ' + esc(ent.nombre) + "</strong>" +
            '<small>La venta se suma a su cuenta corriente. No se crea una ficha nueva.</small></span></label>' +
          '<label class="cp-opcion"><input type="radio" name="fudo-destino-' + n + '" value="nuevo">' +
            '<span class="cp-opcion-txt"><strong>Es un cliente nuevo: crear ficha</strong>' +
            "<small>Se crea una ficha nueva con su cuenta corriente en el plan.</small></span></label>" +
        "</fieldset>" +
        '<div class="cp-fudo-nuevo" id="cp-fudo-nuevo-' + n + '" hidden>' +
          '<div class="cp-campo">' +
            '<label for="cp-fudo-nombre-' + n + '">Nombre de la ficha nueva</label>' +
            '<input id="cp-fudo-nombre-' + n + '" type="text" autocomplete="off" value="Coworking Ejemplo SRL">' +
          "</div>" +
          '<p class="ayuda">Se crea su cuenta corriente como subcuenta de ' + LADOS.clientes.codigoCuenta + " · " + LADOS.clientes.nombreCuenta + '.</p>' +
        "</div>" +
        '<p class="cp-error" id="cp-fudo-error-' + n + '" role="alert"></p>' +
        '<div class="acciones-resultado">' +
          '<button class="btn btn-ink" type="button" id="cp-fudo-confirmar-' + n + '" disabled>Confirmar</button>' +
          '<button class="btn btn-sec" type="button" id="cp-fudo-pendiente-' + n + '">Dejarlo pendiente</button>' +
        "</div>" +
        '<div class="cp-fudo-resultado" id="cp-fudo-resultado-' + n + '" role="status" aria-live="polite"></div>' +
        '<p class="ayuda">Hasta que confirmes no se crea ninguna ficha ni se mueve ninguna cuenta. La venta no se duplica: ya viene de Fudo y no se vuelve a cargar a mano.</p>' +
      "</section>" +
      '<section class="tarjeta cp-fudo-gasto" aria-labelledby="cp-fudo-gasto-tit">' +
        '<div class="cp-fudo-gasto-cab">' +
          '<div><p class="label">/ También desde Fudo · Gasto «A pagar» :</p>' +
          '<h3 id="cp-fudo-gasto-tit">Un gasto sin pagar suma deuda al proveedor</h3></div>' +
          '<span class="etiqueta">Segunda etapa</span>' +
        "</div>" +
        '<div class="cp-fudo-gasto-grid">' +
          '<div class="cp-fudo-gasto-dato"><span>Gasto en Fudo</span><strong>G-1 · 18/11/2026 · $ 8.000,00</strong></div>' +
          '<div class="cp-fudo-gasto-dato"><span>Proveedor con ficha</span><strong>Distribuidora Sur</strong></div>' +
          '<div class="cp-fudo-gasto-dato"><span>Propuesta en la bandeja</span><strong>Debe Compras o gasto / Haber Proveedores · Distribuidora Sur</strong></div>' +
        "</div>" +
        '<p class="ayuda">La propuesta espera confirmación: no cambia la cuenta hasta que la confirmes. Si la confirmaste, cuando llegue su pago se cruza por el número G-1 y baja la deuda (Proveedores / a Caja o banco): no se registra otro gasto. Si ya cargaste el pago a mano, se avisa como posible duplicado y no se registra solo. Reimportar no duplica la deuda ni el pago.</p>' +
      "</section>";

    var nuevo = document.getElementById("cp-fudo-nuevo-" + n);
    var nombreNuevo = document.getElementById("cp-fudo-nombre-" + n);
    var confirmar = document.getElementById("cp-fudo-confirmar-" + n);
    var pendiente = document.getElementById("cp-fudo-pendiente-" + n);
    var resultado = document.getElementById("cp-fudo-resultado-" + n);
    var error = document.getElementById("cp-fudo-error-" + n);
    var radios = todos('#cp-fudo-opciones-' + n + ' input[type="radio"]');
    var resuelto = false;

    function elegido() {
      for (var i = 0; i < radios.length; i++) if (radios[i].checked) return radios[i].value;
      return "";
    }
    function bloquear() {
      resuelto = true;
      radios.forEach(function (r) { r.disabled = true; });
      confirmar.disabled = true;
      pendiente.disabled = true;
      nombreNuevo.disabled = true;
    }
    radios.forEach(function (r) {
      r.addEventListener("change", function () {
        if (resuelto) return;
        var v = elegido();
        nuevo.hidden = v !== "nuevo";
        error.textContent = "";
        confirmar.disabled = !v;
        if (v === "nuevo") nombreNuevo.focus();
      });
    });
    nombreNuevo.addEventListener("input", function () { error.textContent = ""; });
    confirmar.addEventListener("click", function () {
      if (resuelto) return;
      var v = elegido();
      if (!v) { error.textContent = "Elegí una opción para poder confirmar."; return; }
      if (v === "mismo") {
        var nuevoSaldo = saldo + 1500000;
        resultado.innerHTML = '<div class="aviso aviso-ok">' + icono("check") +
          "<div><h3>La venta se sumó a " + esc(ent.nombre) + "</h3><p>Ejemplo: la venta de $ 15.000,00 queda en su cuenta corriente. Su saldo pasa de " +
          fmt(saldo) + " a " + fmt(nuevoSaldo) + ". No se creó ninguna ficha nueva ni se duplicó la cuenta.</p></div></div>";
        bloquear();
      } else {
        var nombre = nombreNuevo.value.trim();
        if (!nombre) { error.textContent = "Poné el nombre de la ficha nueva."; nombreNuevo.focus(); return; }
        resultado.innerHTML = '<div class="aviso aviso-ok">' + icono("check") +
          "<div><h3>Se crea la ficha " + esc(nombre) + "</h3><p>Ejemplo: se crea la ficha con su cuenta corriente, subcuenta de " +
          LADOS.clientes.codigoCuenta + " · " + LADOS.clientes.nombreCuenta + ". La venta de $ 15.000,00 queda en esa cuenta. " +
          esc(ent.nombre) + " no cambia.</p></div></div>";
        bloquear();
      }
    });
    pendiente.addEventListener("click", function () {
      if (resuelto) return;
      resultado.innerHTML = '<div class="aviso">' + icono("alerta") +
        "<div><h3>Queda pendiente en la bandeja</h3><p>No se creó ninguna ficha ni se movió ninguna cuenta. La venta sigue guardada en Fudo para cuando la decidas. La venta todavía no está anotada acá: resolvela antes de cerrar noviembre.</p></div></div>";
      bloquear();
    });
  }

  // ---------- Navegación entre estados ----------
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
  function resetFoco(id) {
    if (id === "5" || id === "6" || id === "7") foco.clientes = "coworking";
    if (id === "10" || id === "11") foco.proveedores = "tostadero";
    if (id === "13") foco.clientes = "academia";
  }
  function mostrarEstado(id, conservarFoco, inicial) {
    id = String(id || "1");
    var existe = todos(".vista").some(function (v) { return v.getAttribute("data-vista") === id; });
    if (!existe) id = "1";
    if (!conservarFoco) resetFoco(id);
    vistaActual = id;
    todos(".vista").forEach(function (v) { v.hidden = v.getAttribute("data-vista") !== id; });
    todos(".recorrido-maqueta [data-ir]").forEach(function (b) {
      if (b.getAttribute("data-ir") === id) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
    if (id === "5") renderFicha("5", "clientes", foco.clientes);
    if (id === "10") renderFicha("10", "proveedores", foco.proveedores);
    if (id === "13") renderFicha("13", "clientes", foco.clientes);
    if (id === "6") renderMov("6", "clientes", "parcial");
    if (id === "7") renderMov("7", "clientes", "excedido");
    if (id === "11") renderMov("11", "proveedores", "parcial");
    if (id === "12") renderFudo("12");
    renderMenu();
    cerrarMenu();
    cerrarSelector();
    if (!inicial) window.scrollTo(0, 0);
    try { history.replaceState(null, "", "#" + id); } catch (e) {}
  }
  function abrirEntidad(lado, id) {
    var ent = entidad(lado, id);
    if (!ent) return;
    foco[lado] = ent.id;
    if (lado === "clientes" && saldoDe(ent) === 0) mostrarEstado("13", true);
    else mostrarEstado(lado === "clientes" ? "5" : "10", true);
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

    llenarInicio();
    renderLista(2, "clientes", false);
    renderLista(3, "clientes", true);
    renderAlta(4, "clientes");
    renderLista(8, "proveedores", false);
    renderAlta(9, "proveedores");
    renderMenu();

    document.addEventListener("click", function (evento) {
      var objetivo = evento.target;
      if (!(objetivo instanceof Element)) return;

      var botonMenu = objetivo.closest(".menu-lateral-boton");
      if (botonMenu) {
        var nav = document.getElementById("menu-nav-principal");
        var abierto = nav && nav.getAttribute("data-abierto") === "true";
        if (nav) nav.setAttribute("data-abierto", abierto ? "false" : "true");
        botonMenu.setAttribute("aria-expanded", abierto ? "false" : "true");
        return;
      }
      var grupoBtn = objetivo.closest("[data-grupo]");
      if (grupoBtn) {
        var gid = grupoBtn.getAttribute("data-grupo");
        abiertos[gid] = !abiertos[gid];
        renderMenu();
        return;
      }
      var selActual = objetivo.closest(".selector-actual");
      if (selActual) {
        var cont = document.querySelector(".selector-empresa");
        var lista = document.getElementById("selector-lista-empresas");
        var abierto2 = cont && cont.getAttribute("data-abierto") === "true";
        if (cont) cont.setAttribute("data-abierto", abierto2 ? "false" : "true");
        selActual.setAttribute("aria-expanded", abierto2 ? "false" : "true");
        if (lista) lista.hidden = abierto2;
        return;
      }
      var opcionEmpresa = objetivo.closest(".selector-opcion");
      if (opcionEmpresa) {
        cerrarSelector();
        if (opcionEmpresa.getAttribute("aria-pressed") !== "true") {
          nota("La maqueta muestra siempre Café Ejemplo.");
        }
        return;
      }
      var abrir = objetivo.closest("[data-abrir]");
      if (abrir) {
        evento.preventDefault();
        var partes = abrir.getAttribute("data-abrir").split(":");
        cerrarMenu();
        cerrarSelector();
        abrirEntidad(partes[0], partes[1]);
        return;
      }
      var notaBtn = objetivo.closest("[data-nota]");
      if (notaBtn) {
        evento.preventDefault();
        nota(notaBtn.getAttribute("data-nota"));
        cerrarMenu();
        cerrarSelector();
        return;
      }
      var ir = objetivo.closest("[data-ir]");
      if (ir) {
        evento.preventDefault();
        cerrarMenu();
        cerrarSelector();
        var destino = ir.getAttribute("data-ir");
        var conservar = false;
        if ((vistaActual === "5" || vistaActual === "13") && destino === "6") conservar = true;
        if (vistaActual === "10" && destino === "11") conservar = true;
        if (vistaActual === "6" && (destino === "5" || destino === "13")) conservar = true;
        if (vistaActual === "7" && destino === "5") conservar = true;
        if (vistaActual === "11" && destino === "10") conservar = true;
        mostrarEstado(destino, conservar);
      }
    });

    document.addEventListener("keydown", function (evento) {
      if (evento.key === "Escape") {
        cerrarMenu();
        cerrarSelector();
      }
    });

    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace("#", "");
      if (!/^\d+$/.test(h)) h = "1";
      if (h === vistaActual) return;
      mostrarEstado(h);
    });

    var inicial = (location.hash || "").replace("#", "");
    if (!/^\d+$/.test(inicial)) inicial = "1";
    mostrarEstado(inicial, false, true);
  });
})();
