// 01 · Tablero de la oficina: lo primero que ve una persona al entrar a finperz, antes de entrar a un negocio.
// Cinco perfiles de ejemplo. Personas, negocios, CUIT, clientes y montos inventados. Nada sale de este navegador.
// Los íconos, el tema y la transición entre páginas vienen de mapa.js.
(function () {
  "use strict";

  function ico(n) { return '<svg class="ico" aria-hidden="true"><use href="#i-' + n + '"/></svg>'; }
  function leer(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function escribir(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento: sigue andando */ } }
  var quieto = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- Formato ----------
  function fmt(n) {
    var p = Math.abs(n).toFixed(2).split(".");
    return "$ " + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + p[1];
  }
  function egreso(n) { return '<span class="num neg-num">− ' + fmt(n) + "</span>"; }
  function num(n) { return '<span class="num">' + fmt(n) + "</span>"; }
  function txt(t) { return '<span class="num">' + t + "</span>"; }
  function pct(n, d) { return n.toFixed(d === undefined ? 1 : d).replace(".", ",") + " %"; }
  function fila(t, v, cls) { return "<li" + (cls ? ' class="' + cls + '"' : "") + "><span>" + t + "</span>" + v + "</li>"; }
  function cifra(caption, valor) { return '<div class="cifra-fila"><span class="small muted">' + caption + '</span><span class="cifra-grande">' + valor + "</span></div>"; }
  function nota(t) { return '<p class="nota">' + t + "</p>"; }
  function ini(n) { return n.split(" ").map(function (p) { return p[0]; }).join("").slice(0, 2).toUpperCase(); }
  function nombre(n) { return n.split(" ")[0]; }
  function barras(items, total) {
    var max = Math.max.apply(null, items.map(function (x) { return x[1]; }));
    return '<ul class="filas">' + items.map(function (x, i) {
      return "<li><span>" + x[0] + ' <span class="muted">' + pct(x[1] / total * 100, 0) + "</span></span>" + num(x[1]) +
        '<span class="barra-h' + (i === 0 ? " fuego" : "") + '" aria-hidden="true"><span style="width:' + (x[1] / max * 100).toFixed(1) + '%"></span></span></li>';
    }).join("") + fila("Total", num(total), "total") + "</ul>";
  }
  function suma(a, k) { return a.reduce(function (s, x) { return s + (k === undefined ? x : x[k]); }, 0); }

  // ---------- Negocios (uno solo por empresa: Café Ejemplo es el mismo para Ana y para Bruno) ----------
  // m = 3 métricas clave según el tipo de negocio. cierre: controles que cierran de un total (va como una línea chica).
  var HERMANO = "Hermano de Diego";
  var NEGOCIOS = {
    cafe: {
      n: "Café Ejemplo", sub: "Cafetería · comercio", icono: "cafe", titular: "Ana Ejemplo",
      acceso: ["Ana Ejemplo", "Bruno Ejemplo"],
      m: [["Ventas de noviembre", num(18426300), "+ 7,7 % contra octubre"], ["Margen del mes", txt(pct(12.2)), fmt(2250670) + " de resultado"], ["Mercadería en stock", num(2184600), "Conteo del 30/11"]],
      cierre: { h: 3, t: 6, e: "aviso", txt: "3 no cierran" }
    },
    software: {
      n: "Software Ejemplo", sub: "Software · servicios", icono: "codigo", titular: "Ana Ejemplo",
      acceso: ["Ana Ejemplo"],
      m: [["Facturado en noviembre", num(1950000), "13 suscripciones"], ["Cobrado", num(1300000), "67 % de lo facturado"], ["A cobrar", num(650000), "4 facturas, ninguna vencida"]],
      cierre: { h: 5, t: 5, e: "ok", txt: "Listo para aprobar" }
    },
    foto: {
      n: "Fotografía Ejemplo", sub: "Fotografía · servicios", icono: "camara", titular: "Bruno Ejemplo",
      acceso: ["Bruno Ejemplo"],
      m: [["Facturado en noviembre", num(1420000), "6 trabajos"], ["Cobrado", num(980000), "69 % de lo facturado"], ["A cobrar", num(440000), "1 factura vencida"]],
      cierre: { h: 2, t: 4, e: "espera", txt: "Faltan 2 trabajos por facturar" }
    },
    consultorio: {
      n: "Consultorio Ejemplo", sub: "Psicología · servicios de salud", icono: "consultorio", titular: "Carla Ejemplo",
      acceso: ["Carla Ejemplo"],
      m: [["Facturado en noviembre", num(1088000), "Pacientes y obras sociales"], ["Cobrado", num(812000), "Pacientes particulares al día"], ["A cobrar", num(276000), "Obras sociales, a 30 y 60 días"]],
      cierre: { h: 3, t: 4, e: "espera", txt: "3 sesiones sin facturar" }
    },
    cosmetica: {
      n: "Cosmética Ejemplo", sub: "Reventa por catálogo · comercio", icono: "stock", titular: "Carla Ejemplo",
      acceso: ["Carla Ejemplo"],
      m: [["Ventas de noviembre", num(684300), "41 pedidos"], ["Margen", txt(pct(30, 0)), fmt(205290) + " de ganancia"], ["Stock", num(512900), "2 productos bajo el mínimo"]],
      cierre: { h: 4, t: 4, e: "ok", txt: "Listo para aprobar" }
    },
    gym: {
      n: "Gimnasio Ejemplo", sub: "Gimnasio · cuotas mensuales", icono: "pesa", titular: "Diego Ejemplo",
      acceso: ["Diego Ejemplo", HERMANO],
      m: [["Alumnos activos", txt("186"), "+ 9 altas, − 5 bajas"], ["Cuotas cobradas", num(4984000), "178 de 186 cuotas"], ["Cuotas vencidas", num(112000), "4 alumnos, más de 10 días"]],
      cierre: { h: 5, t: 6, e: "aviso", txt: "1 no cierra" }
    },
    fabrica: {
      n: "Fábrica Ejemplo", sub: "Fábrica de módulos · producción", icono: "fabrica", titular: "Diego Ejemplo",
      acceso: ["Diego Ejemplo", HERMANO],
      m: [["Producido en noviembre", txt("420 módulos"), "3 órdenes de producción"], ["Vendido", num(9264000), "386 módulos"], ["Insumos en stock", num(1870500), "2 insumos bajo el mínimo"]],
      cierre: { h: 3, t: 5, e: "aviso", txt: "Falta costear 1 orden" }
    },
    financiera: {
      n: "Financiera Ejemplo", sub: "Préstamos personales · financiera", icono: "prestamo", titular: "Eduardo Ejemplo",
      acceso: ["Eduardo Ejemplo"],
      // Una financiera se mira distinto: cartera, cobranza contra lo esperado, mora por tramos y lo prestado en el mes.
      m: [["Cartera vigente", num(186420000), "412 préstamos activos"],
        ["Cobranza de noviembre", txt(pct(89.1)), fmt(31284000) + " de " + fmt(35120000) + " esperados"],
        ["Mora", txt(pct(7.8)), fmt(14540760) + " · por tramos: 1-30 días $ 6,1 M · 31-60 $ 4,0 M · 61-90 $ 2,3 M · 90+ $ 2,1 M"],
        ["Préstamos otorgados en noviembre", num(22800000), "38 préstamos, a 12 y 18 cuotas"]],
      cierre: { h: 3, t: 5, e: "aviso", txt: "Falta devengar intereses" }
    }
  };
  var ESTADOS = {
    ok: { c: "estado-ok", i: "ok" }, aviso: { c: "estado-aviso", i: "aviso" }, espera: { c: "estado-espera", i: "espera" }
  };

  // ---------- Honorarios del estudio de Ana (los mismos clientes y montos que 06-estudio.html) ----------
  var HONORARIOS = [
    { n: "Verdulería Ejemplo", d: "Noviembre · abono mensual", monto: 150000, e: "facturar", det: "Sin facturar" },
    { n: "Bar Ejemplo", d: "Noviembre · abono más un trabajo extra", monto: 240000, e: "facturar", det: "Sin facturar" },
    { n: "Ferretería Ejemplo", d: "Noviembre · factura C 0003-00000232", monto: 210000, e: "emitida", det: "Vence el 10/12" },
    { n: "Panadería Modelo", d: "Noviembre · factura C 0003-00000233", monto: 160000, e: "emitida", det: "Vence el 10/12" },
    { n: "Librería Modelo", d: "Octubre · factura C 0003-00000219", monto: 320000, e: "vencida", det: "Venció el 10/11, hace 27 días" },
    { n: "Café Inventado", d: "Noviembre · factura C 0003-00000231", monto: 185000, e: "cobrada", det: "Cobrada el 03/12" },
    { n: "Heladería Ejemplo", d: "Noviembre · factura C 0003-00000230", monto: 140000, e: "cobrada", det: "Cobrada el 02/12" },
    { n: "Kiosco Inventado", d: "Noviembre · factura C 0003-00000229", monto: 120000, e: "cobrada", det: "Cobrada el 01/12" }
  ];

  // ---------- Perfiles de ejemplo ----------
  var PERFILES = [
    {
      id: "ana", n: "Ana Ejemplo", rol: "Contadora",
      bajada: "Tenés dos negocios, tu estudio con ocho clientes y tus finanzas. Arriba, lo que pide atención hoy en todo junto.",
      hoy: [
        { p: "hoy", t: "Facturar honorarios de noviembre a 2 clientes", d: "Verdulería Ejemplo y Bar Ejemplo", monto: 390000, neg: "Mi estudio", ic: "estudio", a: "Facturar" },
        { p: "hoy", t: "Reclamar honorarios vencidos de octubre", d: "Librería Modelo · venció el 10/11", monto: 320000, neg: "Mi estudio", ic: "estudio", a: "Mandar aviso" },
        { p: "hoy", t: "Confirmar 3 facturas de proveedores que cargó Bruno", d: "Te pidió que las revises antes de pagarlas", neg: "Café Ejemplo · compartido", ic: "cafe", pedido: "Bruno", a: "Revisar" },
        { p: "semana", t: "Café Ejemplo: 3 controles del cierre no cierran", d: "La caja se separa de Fudo desde el 14/11 y falta clasificar la tarjeta de Bruno", neg: "Café Ejemplo", ic: "cafe", a: "Ver qué falta" },
        { p: "semana", t: "Aprobar el cierre de noviembre de Software Ejemplo", d: "Los 5 controles cierran", neg: "Software Ejemplo", ic: "codigo", a: "Revisar y aprobar" },
        { p: "semana", t: "Pagar la Visa Banco Norte: vence el 10/12", d: "Resumen de noviembre", monto: 684210.4, neg: "Personal", ic: "casa", a: "Ver el resumen" },
        { p: "mes", t: "Vence el monotributo el 20/12", d: "Categoría H · débito automático", monto: 98400, neg: "CUIT 27-00000000-0", ic: "semaforo", a: "Ver el semáforo" }
      ],
      negocios: ["cafe", "software"],
      estudio: true,
      mono: [{ cuit: "27-00000000-0", quien: "Tu CUIT personal", cat: "H", act: [["Honorarios del estudio", 22800000]], tope: 32000000, cuota: 98400 }],
      noAplica: "Café Ejemplo y Software Ejemplo son responsables inscriptos (IVA): no tienen semáforo de monotributo.",
      personal: {
        cuentas: [["Banco Norte", 1284350], ["Billetera virtual", 312480.5], ["Plazo fijo", 2500000]],
        gastos: 1642300, presupuesto: 1800000, rubros: [["Súper", 512400], ["Casa y servicios", 438100], ["Salidas", 296700]],
        tarjetas: [["Visa Banco Norte", 684210.4, "10/12"], ["Master Banco Sur", 213980, "14/12"]]
      },
      metricas: {
        defecto: ["teDeben", "plata", "honorarios"],
        extra: {
          honorarios: { t: "Honorarios del estudio", d: "Facturado y cobrado a tus clientes, mes a mes.", html: function () {
            return cifra("Noviembre", fmt(1205000)) + '<ul class="filas">' + fila("Cobrado", num(445000)) + fila("Emitido sin cobrar", num(370000)) +
              fila("Por facturar", num(390000)) + fila("Vencido de meses anteriores", num(320000)) + "</ul>";
          } },
          clientesMes: { t: "Cierre de tus clientes", d: "En qué punto está el mes de cada cliente del estudio.", html: function () {
            return cifra("Noviembre", "2 de 8 cerrados") + '<ul class="filas">' + fila("Cerrados", txt("2")) + fila("Listos para aprobar", txt("2")) + fila("Algo no cierra", txt("2")) + fila("Pendientes", txt("2")) + "</ul>";
          } }
        }
      }
    },
    {
      id: "bruno", n: "Bruno Ejemplo", rol: "Fotógrafo",
      bajada: "Llevás tu negocio de fotografía y ves Café Ejemplo, que Ana te compartió. Lo de hoy, de los dos juntos.",
      hoy: [
        { p: "hoy", t: "Facturar 2 trabajos de noviembre", d: "Casamiento del 28/11 y book del 30/11", monto: 520000, neg: "Fotografía Ejemplo", ic: "camara", a: "Facturar" },
        { p: "hoy", t: "Cobrar 1 factura vencida", d: "Evento corporativo · venció el 30/11", monto: 180000, neg: "Fotografía Ejemplo", ic: "camara", a: "Mandar aviso" },
        { p: "semana", t: "Marcar los gastos personales de tu tarjeta en Café Ejemplo", d: "Ana te pidió revisar 6 consumos del resumen para cerrar noviembre", neg: "Café Ejemplo · compartido", ic: "cafe", pedido: "Ana", a: "Revisar" },
        { p: "semana", t: "Pagar la Master Banco Sur: vence el 12/12", d: "Resumen de noviembre", monto: 356420, neg: "Personal", ic: "casa", a: "Ver el resumen" },
        { p: "mes", t: "Vence el monotributo el 20/12", d: "Categoría F · te quedan 21 % hasta el tope", monto: 61700, neg: "CUIT 20-00000000-2", ic: "semaforo", a: "Ver el semáforo" }
      ],
      negocios: ["foto", "cafe"],
      mono: [{ cuit: "20-00000000-2", quien: "Tu CUIT", cat: "F", act: [["Fotografía Ejemplo", 14200000]], tope: 18000000, cuota: 61700 }],
      noAplica: "Café Ejemplo tiene otro CUIT: no suma a tu monotributo.",
      personal: {
        cuentas: [["Banco Sur", 845120], ["Billetera virtual", 128300.75]],
        gastos: 934500, presupuesto: 1000000, rubros: [["Súper", 318200], ["Equipo de foto", 240000], ["Transporte", 156300]],
        tarjetas: [["Master Banco Sur", 356420, "12/12"]]
      },
      metricas: {
        defecto: ["teDeben", "facturado", "plata"],
        extra: {
          trabajos: { t: "Trabajos por tipo", d: "Qué tipo de trabajo te deja más.", html: function () {
            return barras([["Casamientos", 820000], ["Books", 380000], ["Eventos corporativos", 220000]], 1420000);
          } }
        }
      }
    },
    {
      id: "carla", n: "Carla Ejemplo", rol: "Psicóloga",
      bajada: "Tu consultorio y tu reventa por catálogo van con el mismo CUIT, así que comparten un solo semáforo del monotributo.",
      hoy: [
        { p: "hoy", t: "Facturar 3 sesiones de noviembre", d: "Pacientes particulares del 25, 26 y 27/11", monto: 84000, neg: "Consultorio Ejemplo", ic: "consultorio", a: "Facturar" },
        { p: "hoy", t: "Presentar el lote de noviembre a la obra social", d: "12 sesiones · cierra la recepción el 10/12", monto: 216000, neg: "Consultorio Ejemplo", ic: "consultorio", a: "Armar el lote" },
        { p: "semana", t: "Recategorizarte: estás al 93 % del tope", d: "Suman las dos actividades. Mirá si te conviene subir de categoría en enero", neg: "Monotributo", ic: "semaforo", a: "Ver el semáforo" },
        { p: "semana", t: "Stock bajo: 2 productos del catálogo", d: "Crema corporal y perfume de la línea clásica · el pedido del ciclo cierra el 11/12", neg: "Cosmética Ejemplo", ic: "stock", a: "Armar el pedido" },
        { p: "semana", t: "Pagar la Visa Banco Norte: vence el 15/12", d: "Resumen de noviembre", monto: 248930.2, neg: "Personal", ic: "casa", a: "Ver el resumen" },
        { p: "mes", t: "Vence el monotributo el 20/12", d: "Categoría G · débito automático", monto: 79300, neg: "CUIT 27-00000000-3", ic: "semaforo", a: "Ver el semáforo" }
      ],
      negocios: ["consultorio", "cosmetica"],
      mono: [{ cuit: "27-00000000-3", quien: "Tu CUIT · dos actividades", cat: "G", act: [["Consultorio Ejemplo", 11300000], ["Cosmética Ejemplo", 6900000]], tope: 19500000, cuota: 79300 }],
      personal: {
        cuentas: [["Banco Norte", 602140.3], ["Billetera virtual", 87450]],
        gastos: 781200, presupuesto: 850000, rubros: [["Súper", 296000], ["Alquiler del consultorio", 260000], ["Salidas", 112400]],
        tarjetas: [["Visa Banco Norte", 248930.2, "15/12"]]
      },
      metricas: {
        defecto: ["teDeben", "sesiones", "catalogo"],
        extra: {
          sesiones: { t: "Sesiones del mes", d: "Cuántas sesiones diste, particulares y por obra social.", html: function () {
            return cifra("Noviembre", "68 sesiones") + '<ul class="filas">' + fila("Particulares", txt("44")) + fila("Obra social", txt("24")) +
              fila("Sin facturar", txt("3")) + fila("Valor promedio", num(16000)) + "</ul>";
          } },
          catalogo: { t: "Lo más vendido del catálogo", d: "Los productos que más rotan, con su margen.", html: function () {
            return barras([["Perfumes", 298400], ["Cremas corporales", 214600], ["Maquillaje", 171300]], 684300) + nota("Margen de reventa del 30 % (inventado).");
          } }
        }
      }
    },
    {
      id: "diego", n: "Diego Ejemplo", rol: "Gimnasio y fábrica",
      bajada: "El gimnasio y la fábrica los llevás con tu hermano, sin sociedad de por medio: los dos ven los mismos números. Lo de hoy, de las dos juntas.",
      hoy: [
        { p: "hoy", t: "4 cuotas vencidas en el gimnasio", d: "Más de 10 días · se puede mandar un recordatorio a cada alumno", monto: 112000, neg: "Gimnasio Ejemplo", ic: "pesa", a: "Mandar recordatorio" },
        { p: "hoy", t: "Aprobar la compra de 2 insumos bajo el mínimo", d: "Placas de aluminio y tornillería · tu hermano la armó y espera tu OK", monto: 1480000, neg: "Fábrica Ejemplo · compartida", ic: "fabrica", pedido: "tu hermano", a: "Revisar la compra" },
        { p: "semana", t: "Costear la orden 0047 para cerrar noviembre", d: "140 módulos sin costo de insumos", neg: "Fábrica Ejemplo", ic: "fabrica", a: "Costear" },
        { p: "semana", t: "Cobrar las cuotas de diciembre: vencen el 10/12", d: "186 alumnos · 121 por débito automático", monto: 5208000, neg: "Gimnasio Ejemplo", ic: "pesa", a: "Ver cuotas" },
        { p: "semana", t: "Pagar la Visa Banco Sur: vence el 11/12", d: "Resumen de noviembre", monto: 512700, neg: "Personal", ic: "casa", a: "Ver el resumen" },
        { p: "mes", t: "Vence el IVA de noviembre el 18/12", d: "Gimnasio Ejemplo y Fábrica Ejemplo", neg: "Impuestos", ic: "calendario", a: "Ver vencimientos" }
      ],
      negocios: ["gym", "fabrica"],
      mono: [],
      noAplica: "Gimnasio Ejemplo y Fábrica Ejemplo son responsables inscriptos (IVA): no tienen semáforo de monotributo.",
      personal: {
        cuentas: [["Banco Sur", 1934800], ["Billetera virtual", 210640.9]],
        gastos: 1288400, presupuesto: 1200000, rubros: [["Súper", 402300], ["Auto", 365000], ["Salidas", 241100]],
        tarjetas: [["Visa Banco Sur", 512700, "11/12"], ["Amex", 148250.6, "18/12"]]
      },
      metricas: {
        defecto: ["alumnos", "costoModulo", "teDeben"],
        extra: {
          alumnos: { t: "Altas y bajas de alumnos", d: "Cómo se mueve el padrón del gimnasio, mes a mes.", html: function () {
            return cifra("Activos al 30/11", "186") + '<ul class="filas">' + fila("Altas de noviembre", txt("+ 9")) + fila("Bajas de noviembre", '<span class="num baja">− 5</span>') +
              fila("Con débito automático", txt("121")) + fila("Cuota mensual", num(28000)) + "</ul>";
          } },
          costoModulo: { t: "Costo por módulo", d: "Insumos y mano de obra de cada módulo fabricado.", html: function () {
            return cifra("Noviembre", fmt(14820)) + '<ul class="filas">' + fila("Insumos", num(9640)) + fila("Mano de obra", num(4180)) + fila("Otros costos", num(1000)) +
              fila("Precio de venta promedio", num(24000)) + "</ul>" + nota("Sin la orden 0047, que falta costear.");
          } }
        }
      }
    },
    {
      id: "eduardo", n: "Eduardo Ejemplo", rol: "Financiera",
      bajada: "Tu financiera presta a personas en cuotas: lo que importa es cuánto se cobra, cuánto está en mora y cuándo hay que devolverle a quien te fondea. Abajo, tus finanzas personales.",
      hoy: [
        { p: "hoy", t: "12 cuotas vencen hoy", d: "Préstamos personales · 9 se debitan solas, 3 se cobran por transferencia o en el local", monto: 1476000, neg: "Financiera Ejemplo", ic: "prestamo", a: "Ver las cuotas" },
        { p: "hoy", t: "3 clientes pasaron a 60 días de mora", d: "Se les puede mandar el aviso o pasarlos a gestión de cobranza", monto: 864000, neg: "Financiera Ejemplo", ic: "prestamo", a: "Ver los clientes" },
        { p: "semana", t: "Fondeo: vence el pago a un inversor", d: "Inversor Ejemplo · intereses de noviembre y una cuota de capital · vence el 10/12", monto: 2400000, neg: "Financiera Ejemplo", ic: "prestamo", a: "Ver el fondeo" },
        { p: "semana", t: "Devengar los intereses de noviembre para cerrar el mes", d: "Los intereses se reconocen mes a mes, no cuando se cobran", neg: "Financiera Ejemplo", ic: "prestamo", a: "Devengar" },
        { p: "semana", t: "Pagar la Visa Banco Norte: vence el 14/12", d: "Resumen de noviembre", monto: 398640, neg: "Personal", ic: "casa", a: "Ver el resumen" },
        { p: "mes", t: "Vence el IVA de noviembre el 18/12", d: "Financiera Ejemplo", neg: "Impuestos", ic: "calendario", a: "Ver vencimientos" }
      ],
      negocios: ["financiera"],
      mono: [],
      noAplica: "Financiera Ejemplo es responsable inscripta (IVA): no tiene semáforo de monotributo.",
      personal: {
        cuentas: [["Banco Norte", 1120400], ["Billetera virtual", 254300]],
        gastos: 1105000, presupuesto: 1300000, rubros: [["Casa y servicios", 412500], ["Súper", 380200], ["Salidas", 312300]],
        tarjetas: [["Visa Banco Norte", 398640, "14/12"]]
      },
      metricas: {
        defecto: ["mora", "cobranza", "plata"],
        extra: {
          mora: { t: "Mora por tramos", d: "Cuotas vencidas sin cobrar, según los días de atraso.", html: function () {
            return cifra("Al 30/11 · " + pct(7.8) + " de la cartera", fmt(14540760)) +
              barras([["1 a 30 días", 6120000], ["31 a 60 días", 3980000], ["61 a 90 días", 2310760], ["Más de 90 días", 2130000]], 14540760);
          } },
          cobranza: { t: "Cobranza del mes contra lo esperado", d: "Lo que se cobró de las cuotas que vencían en el mes.", html: function () {
            return cifra("Noviembre", pct(89.1)) + '<ul class="filas">' + fila("Esperado (cuotas del mes)", num(35120000)) + fila("Cobrado", num(31284000)) +
              fila("Falta cobrar", egreso(3836000)) + fila("Cobrado de cuotas atrasadas", num(2148000)) + "</ul>";
          } },
          otorgados: { t: "Préstamos otorgados", d: "Cuántos préstamos salieron en el mes y por cuánto.", html: function () {
            return cifra("Noviembre", fmt(22800000)) + '<ul class="filas">' + fila("Préstamos", txt("38")) + fila("Monto promedio", num(600000)) +
              fila("Plazo más pedido", txt("12 cuotas")) + fila("Solicitudes rechazadas", txt("11")) + "</ul>";
          } }
        }
      }
    }
  ];

  // ---------- Métricas comunes del catálogo (juntan todos los negocios del perfil) ----------
  var TE_DEBEN = {
    ana: [["Honorarios del estudio", 690000], ["Software Ejemplo", 650000], ["Café Ejemplo", 214300]],
    bruno: [["Fotografía Ejemplo", 440000], ["Café Ejemplo (compartido)", 214300]],
    carla: [["Consultorio Ejemplo", 276000], ["Cosmética Ejemplo", 38600]],
    diego: [["Gimnasio Ejemplo", 112000], ["Fábrica Ejemplo", 1932000]],
    eduardo: [["Cuotas vencidas (mora)", 14540760], ["Cuotas que vencen esta semana", 8240000]]
  };
  var PLATA = {
    ana: [["Café Ejemplo", 4206400], ["Software Ejemplo", 1874500], ["Personal", 4096830.5]],
    bruno: [["Fotografía Ejemplo", 612300], ["Personal", 973420.75]],
    carla: [["Consultorio Ejemplo", 418200], ["Cosmética Ejemplo", 96400], ["Personal", 689590.3]],
    diego: [["Gimnasio Ejemplo", 2318900], ["Fábrica Ejemplo", 3104250], ["Personal", 2145440.9]],
    eduardo: [["Financiera Ejemplo", 9842300], ["Personal", 1374700]]
  };
  var FACTURADO = {
    ana: [["Café Ejemplo", 18426300], ["Software Ejemplo", 1950000], ["Honorarios del estudio", 1205000]],
    bruno: [["Fotografía Ejemplo", 1420000]],
    carla: [["Consultorio Ejemplo", 1088000], ["Cosmética Ejemplo", 684300]],
    diego: [["Fábrica Ejemplo", 9264000], ["Gimnasio Ejemplo", 4984000]],
    eduardo: [["Intereses devengados de Financiera Ejemplo", 9612000]]
  };
  var DEBES = {
    ana: [["Proveedores de Café Ejemplo", 1342800], ["Tarjetas personales", 898190.4]],
    bruno: [["Equipo de foto (cuota 4 de 6)", 120000], ["Tarjeta personal", 356420]],
    carla: [["Pedido del catálogo del ciclo", 182400], ["Tarjeta personal", 248930.2]],
    diego: [["Insumos de Fábrica Ejemplo", 1480000], ["Alquiler del gimnasio", 950000], ["Tarjetas personales", 660950.6]],
    eduardo: [["Pago a Inversor Ejemplo", 2400000], ["Tarjeta personal", 398640]]
  };
  function comunes(p) {
    return {
      teDeben: { t: "Lo que te deben", d: "Lo que tenés para cobrar, sumando todos tus negocios.", html: function () {
        return cifra("Al 07/12", fmt(suma(TE_DEBEN[p.id], 1))) + '<ul class="filas">' + TE_DEBEN[p.id].map(function (x) { return fila(x[0], num(x[1])); }).join("") + "</ul>";
      } },
      plata: { t: "Plata disponible hoy", d: "Caja, bancos y billeteras de tus negocios y lo tuyo.", html: function () {
        return cifra("Al 07/12", fmt(suma(PLATA[p.id], 1))) + '<ul class="filas">' + PLATA[p.id].map(function (x) { return fila(x[0], num(x[1])); }).join("") + "</ul>";
      } },
      facturado: { t: "Facturado en el mes", d: "Ventas y facturas de noviembre, negocio por negocio.", html: function () {
        return barras(FACTURADO[p.id], suma(FACTURADO[p.id], 1));
      } },
      debes: { t: "Lo que debés esta semana", d: "Proveedores, cuotas y tarjetas que vencen hasta el domingo.", html: function () {
        return cifra("Hasta el 13/12", fmt(suma(DEBES[p.id], 1))) + '<ul class="filas">' + DEBES[p.id].map(function (x) { return fila(x[0], egreso(x[1])); }).join("") + "</ul>";
      } },
      gastosPers: { t: "Gastos personales por rubro", d: "En qué se fue tu plata este mes.", html: function () {
        return barras(p.personal.rubros, suma(p.personal.rubros, 1));
      } }
    };
  }
  function catalogo(p) {
    var c = comunes(p), e = p.metricas.extra;
    for (var k in e) c[k] = e[k];
    return c;
  }

  // ---------- Pintar ----------
  var actual = null, elegidas = [], CAT = {}, nuevaId = null;
  var $ = function (id) { return document.getElementById(id); };

  function pintarTabs() {
    $("perfiles").innerHTML = PERFILES.map(function (p) {
      return '<button class="perfil-tab" role="tab" type="button" id="tab-' + p.id + '" aria-controls="tablero" aria-selected="false" tabindex="-1" data-perfil="' + p.id + '">' +
        '<span class="iniciales" aria-hidden="true">' + nombre(p.n)[0] + "</span>" + nombre(p.n) + ' <span class="rol">' + p.rol + "</span></button>";
    }).join("");
  }

  function pintarHoy(p) {
    var orden = { hoy: 0, semana: 1, mes: 2 };
    var items = p.hoy.slice().sort(function (a, b) { return orden[a.p] - orden[b.p]; });
    var nombres = { hoy: "Hoy", semana: "Esta semana", mes: "Este mes" };
    $("hoy").innerHTML = items.map(function (x, i) {
      var accion = i === 0 ? '<a class="btn btn-fuego" href="#">' + x.a + "</a>" : '<a class="link" href="#">' + x.a + "</a>";
      var pedido = x.pedido ? '<span class="tag-pedido">' + ico("compartido") + "Pedido de " + x.pedido + "</span>" : "";
      return '<li style="--i:' + i + '"' + (i === 0 ? ' class="primero"' : "") + '><span class="n">' + String(i + 1).padStart(2, "0") + "</span>" +
        '<span class="que"><strong>' + x.t + '</strong><span class="det"><span class="prio ' + (x.p === "hoy" ? "hoy-p" : x.p) + '">' + nombres[x.p] + "</span>" +
        '<span class="tag-neg">' + ico(x.ic) + x.neg + "</span>" + pedido + (x.monto ? num(x.monto) : "") + "<span>" + x.d + "</span></span></span>" +
        '<span class="ir">' + accion + "</span></li>";
    }).join("");
    var n = items.filter(function (x) { return x.p === "hoy"; }).length;
    $("hoy-cuenta").textContent = n + " para hoy · " + items.length + " en total, de todos tus negocios";
  }

  function alias(q) { return q === HERMANO ? "tu hermano" : nombre(q); }
  function caras(lista, yo) {
    return '<span class="caras" aria-hidden="true">' + lista.map(function (q) {
      return '<span class="iniciales' + (q === yo ? " vos" : "") + '">' + (q === HERMANO ? "HD" : ini(q)) + "</span>";
    }).join("") + "</span>";
  }
  function quienVe(neg, yo) {
    var otros = neg.acceso.filter(function (q) { return q !== yo; });
    if (!otros.length) return "Solo vos";
    return "Vos y " + otros.map(alias).join(", ");
  }

  function pintarNegocios(p) {
    $("negocios").innerHTML = p.negocios.map(function (id, i) {
      var g = NEGOCIOS[id], esTitular = g.titular === p.n, compartida = g.acceso.length > 1;
      var etiqueta = esTitular ? (compartida ? "Titular · compartido" : "Titular") : "Te lo compartió " + nombre(g.titular);
      var marca = "";
      if (id === "cafe") {
        marca = esTitular
          ? '<p class="marca-compartida">' + ico("compartido") + "<span>Bruno ve este mismo Café Ejemplo: un solo libro, los mismos números. Puede cargar y revisar; aprobar el cierre es tuyo. Lo que se piden entre ustedes aparece en “Para hoy”.</span></p>"
          : '<p class="marca-compartida">' + ico("compartido") + "<span>Es el mismo Café Ejemplo que lleva Ana, no una copia: lo que cargás vos lo ve ella y al revés. Podés cargar y revisar; el cierre lo aprueba ella.</span></p>";
      }
      if (id === "gym" || id === "fabrica") {
        marca = '<p class="marca-compartida">' + ico("compartido") + "<span>Tu hermano tiene acceso completo, sin figura societaria: cada uno entra con su usuario y ve lo mismo. Los pedidos entre ustedes aparecen en “Para hoy”.</span></p>";
      }
      var c = g.cierre, est = ESTADOS[c.e];
      var segs = ""; for (var s = 0; s < c.t; s++) segs += "<span" + (s < c.h ? ' class="' + (c.e === "ok" ? "ok" : "lleno") + '"' : "") + "></span>";
      return '<article class="card neg' + (compartida ? " compartida" : "") + '" style="--i:' + i + '" aria-labelledby="neg-' + id + '">' +
        '<div class="neg-cab"><span class="tipo">' + ico(g.icono) + '<span class="label">' + etiqueta + "</span></span></div>" +
        '<h3 id="neg-' + id + '">' + g.n + '</h3><p class="sub">' + g.sub + "</p>" +
        '<ul class="filas">' + g.m.map(function (m) { return "<li><span>" + m[0] + '</span><span class="v">' + m[1] + "<small>" + m[2] + "</small></span></li>"; }).join("") + "</ul>" +
        '<p class="cierre-linea"><span>Cierre de noviembre: ' + c.h + " de " + c.t + '</span><span class="segs" aria-hidden="true">' + segs + "</span>" +
        '<span class="estado ' + est.c + '">' + ico(est.i) + c.txt + "</span></p>" + marca +
        '<div class="neg-pie"><span class="accesos">' + caras(g.acceso, p.n) + "<span>" + quienVe(g, p.n) + "</span></span>" +
        '<a class="btn btn-sec" href="#">Entrar<span class="sr"> a ' + g.n + "</span></a></div></article>";
    }).join("");
  }

  var EST_HON = {
    facturar: { t: "Por facturar", c: "estado-espera", i: "factura" },
    emitida: { t: "Emitida", c: "estado-ok", i: "espera" },
    cobrada: { t: "Cobrada", c: "estado-ok", i: "ok" },
    vencida: { t: "Vencida", c: "estado-aviso", i: "aviso" }
  };
  function pintarEstudio(p) {
    var sec = $("sec-estudio");
    $("cambiador").hidden = !p.estudio;
    if (!p.estudio) { sec.hidden = true; $("estudio").innerHTML = ""; return; }
    sec.hidden = false;
    var cl = HONORARIOS;
    function deEstado(e) { return cl.filter(function (c) { return c.e === e; }); }
    var res = ["facturar", "emitida", "cobrada", "vencida"].map(function (e) {
      var h = EST_HON[e], l = deEstado(e);
      return '<div class="card"><span class="estado ' + h.c + '">' + ico(h.i) + h.t + '</span><span class="cifra-grande">' + fmt(suma(l, "monto")) + '</span><span class="small muted">' + l.length + (l.length === 1 ? " factura" : " facturas") + "</span></div>";
    }).join("");
    var lista = cl.filter(function (c) { return c.e !== "cobrada"; }).map(function (c) {
      var h = EST_HON[c.e];
      var accion = c.e === "facturar" ? '<button class="btn btn-sec" type="button">Facturar<span class="sr"> a ' + c.n + "</span></button>"
        : c.e === "vencida" ? '<a href="#">Mandar aviso<span class="sr"> a ' + c.n + "</span></a>"
        : '<a href="#">Ver la factura<span class="sr"> de ' + c.n + "</span></a>";
      return '<li class="honorario"><span><span class="nombre">' + c.n + '</span><span class="detalle">' + c.d + " · " + c.det + "</span></span>" +
        '<span class="estado ' + h.c + '">' + ico(h.i) + h.t + "</span>" +
        num(c.monto) + '<span class="accion">' + accion + "</span></li>";
    }).join("");
    $("estudio").innerHTML = '<div class="estudio-resumen">' + res + "</div>" +
      '<ul class="honorarios" aria-label="Honorarios sin cobrar">' + lista + "</ul>" +
      '<div class="estudio-pie"><span class="small muted">Salen de tu CUIT personal y suman a tu semáforo del monotributo. Lo cobrado entra en tus finanzas. <a href="06-estudio.html#honorarios">Ver todos en Mi estudio</a>.</span>' +
      '<button class="btn btn-ink" type="button">' + ico("factura") + "Facturar los 2 pendientes</button></div>";
  }

  function pintarMono(p) {
    var h = "";
    if (p.mono.length) {
      h += '<div class="semaforos">' + p.mono.map(function (m) {
        var tot = suma(m.act, 1), uso = tot / m.tope * 100, SEG = 20;
        var estado = uso >= 90 ? { c: "estado-aviso", i: "aviso", t: "Cerca del tope" } : uso >= 75 ? { c: "estado-aviso", i: "aviso", t: "Mirá de cerca" } : { c: "estado-ok", i: "ok", t: "Vas bien" };
        var varias = m.act.length > 1, segs = "", acum = 0;
        var cortes = m.act.map(function (a) { acum += a[1]; return Math.round(acum / m.tope * SEG); });
        for (var s = 0; s < SEG; s++) {
          var cls = "";
          if (s < cortes[cortes.length - 1]) cls = varias ? (s < cortes[0] ? "b1" : "b2") : "a1";
          segs += "<span" + (cls ? ' class="' + cls + '"' : "") + "></span>";
        }
        var desc = "Usaste el " + pct(uso, 0) + " del tope de la categoría " + m.cat + ".";
        return '<article class="card semaforo"><div class="cab"><div><span class="label">CUIT ' + m.cuit + " (inventado) · " + m.quien + "</span><h3>Categoría " + m.cat + ", al " + pct(uso, 0) + " del tope.</h3></div>" +
          '<span class="estado ' + estado.c + '">' + ico(estado.i) + estado.t + "</span></div>" +
          '<div class="barra-tope" role="img" aria-label="' + desc + '">' + segs + "</div>" +
          '<div class="escala" aria-hidden="true"><span>0</span><span>Tope ' + fmt(m.tope) + "</span></div>" +
          '<ul class="filas">' + m.act.map(function (a, i) {
            return fila((varias ? '<span class="muestra ' + (i === 0 ? "b1" : "b2") + '" aria-hidden="true"></span>' : "") + a[0] + ", últimos 12 meses", num(a[1]));
          }).join("") + (varias ? fila("Total del CUIT", num(tot), "total") : "") +
          fila("Te queda hasta el tope", num(m.tope - tot)) + fila("Cuota de diciembre, vence el 20/12", egreso(m.cuota)) + "</ul>" +
          (varias ? nota("Las dos actividades facturan con el mismo CUIT, así que suman al mismo tope. Topes y categorías inventados.") : nota("Topes y categorías inventados.")) +
          "</article>";
      }).join("") + "</div>";
    }
    if (p.noAplica) h += '<p class="aviso' + (p.mono.length ? " no-aplica" : "") + '">' + p.noAplica + "</p>";
    $("mono").innerHTML = h;
  }

  function pintarPersonal(p) {
    var f = p.personal, saldo = suma(f.cuentas, 1), tarj = suma(f.tarjetas, 1), uso = f.gastos / f.presupuesto * 100;
    $("personal").innerHTML = '<div class="personal">' +
      '<div class="card"><span class="label">Saldo</span><span class="cifra-grande">' + fmt(saldo) + '</span><ul class="filas">' + f.cuentas.map(function (c) { return fila(c[0], num(c[1])); }).join("") + "</ul></div>" +
      '<div class="card"><span class="label">Gastos de diciembre, al 07/12</span><span class="cifra-grande">' + fmt(f.gastos) + "</span>" +
      '<div class="barra-gasto" role="img" aria-label="Gastaste el ' + pct(uso, 0) + ' de lo que te propusiste"><span style="width:' + Math.min(uso, 100).toFixed(1) + '%"></span></div>' +
      '<ul class="filas">' + fila("Te propusiste", num(f.presupuesto)) + fila(uso > 100 ? "Te pasaste" : "Te queda", uso > 100 ? egreso(f.gastos - f.presupuesto) : num(f.presupuesto - f.gastos)) + "</ul></div>" +
      '<div class="card"><span class="label">Tarjetas a pagar</span><span class="cifra-grande">' + egreso(tarj) + '</span><ul class="filas">' +
      f.tarjetas.map(function (t) { return fila(t[0] + ' <span class="muted">vence ' + t[2] + "</span>", egreso(t[1])); }).join("") + "</ul></div></div>";
  }

  // ---------- Métricas personalizables ----------
  function clave() { return "finperz-mapa-oficina-metricas-" + actual.id; }
  function cargarMetricas() {
    var g = leer(clave()), lista = null;
    try { lista = g ? JSON.parse(g) : null; } catch (e) { lista = null; }
    if (!Array.isArray(lista)) lista = actual.metricas.defecto.slice();
    elegidas = lista.filter(function (id) { return CAT[id]; });
  }
  function guardarMetricas() { escribir(clave(), JSON.stringify(elegidas)); }
  function boton(acc, id, ic, etiqueta, off) {
    return '<button class="btn-ico" type="button" data-acc="' + acc + '" data-id="' + id + '" aria-label="' + etiqueta + '"' + (off ? " disabled" : "") + ">" + ico(ic) + "</button>";
  }
  function pintarMetricas() {
    var grilla = $("metricas");
    if (!elegidas.length) {
      grilla.innerHTML = '<div class="card punteado vacio-metricas" style="grid-column:1/-1">No elegiste ninguna métrica. Agregá una del catálogo.</div>';
      return;
    }
    grilla.innerHTML = elegidas.map(function (id, i) {
      var m = CAT[id];
      return '<article class="card metrica' + (id === nuevaId ? " nueva" : "") + '" data-id="' + id + '" aria-label="' + m.t + '">' +
        '<div class="metrica-cab"><span class="label">' + m.t + '</span><span class="metrica-herr">' +
        boton("antes", id, "izq", "Mover antes: " + m.t, i === 0) + boton("despues", id, "der", "Mover después: " + m.t, i === elegidas.length - 1) +
        boton("quitar", id, "cruz", "Quitar: " + m.t) + "</span></div>" + m.html() + "</article>";
    }).join("");
  }
  function pintarCatalogo() {
    $("lista-catalogo").innerHTML = Object.keys(CAT).map(function (id) {
      var m = CAT[id], esta = elegidas.indexOf(id) !== -1;
      return "<li><span><strong>" + m.t + '</strong><span class="que">' + m.d + "</span></span>" +
        (esta ? '<span class="ya">En tu tablero</span>' : '<button class="btn btn-sec" type="button" data-agregar="' + id + '">Agregar<span class="sr"> ' + m.t + "</span></button>") + "</li>";
    }).join("");
  }
  function enlazarMetricas() {
    var aviso = $("aviso-cambio");
    $("metricas").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-acc]");
      if (!b) return;
      var id = b.dataset.id, i = elegidas.indexOf(id), acc = b.dataset.acc;
      if (acc === "quitar") {
        elegidas.splice(i, 1);
        aviso.textContent = "Quitaste “" + CAT[id].t + "”. La podés volver a agregar desde el catálogo.";
      } else {
        var j = acc === "antes" ? i - 1 : i + 1;
        if (j < 0 || j >= elegidas.length) return;
        elegidas.splice(i, 1); elegidas.splice(j, 0, id);
        aviso.textContent = "Moviste “" + CAT[id].t + "” al lugar " + (j + 1) + ".";
      }
      nuevaId = null; guardarMetricas(); pintarMetricas();
      var foco = $("metricas").querySelector('button[data-acc="' + acc + '"][data-id="' + id + '"]:not([disabled])') || $("abrir-catalogo");
      foco.focus();
    });
    var dlg = $("catalogo");
    $("abrir-catalogo").addEventListener("click", function () {
      pintarCatalogo();
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
    });
    $("cerrar-catalogo").addEventListener("click", function () { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); });
    dlg.addEventListener("click", function (e) {
      if (e.target === dlg) { dlg.close(); return; }
      var b = e.target.closest("[data-agregar]");
      if (!b) return;
      var id = b.dataset.agregar;
      if (elegidas.indexOf(id) === -1) { elegidas.push(id); nuevaId = id; guardarMetricas(); pintarMetricas(); aviso.textContent = "Agregaste “" + CAT[id].t + "” al final de tus números."; }
      dlg.close();
      var c = $("metricas").querySelector('[data-id="' + id + '"]');
      if (c) c.scrollIntoView({ block: "center", behavior: quieto ? "auto" : "smooth" });
    });
    $("restablecer").addEventListener("click", function () {
      elegidas = actual.metricas.defecto.slice(); nuevaId = null; guardarMetricas(); pintarMetricas();
      aviso.textContent = "Volviste a las métricas de siempre.";
    });
  }

  // ---------- Botón flotante "Mis finanzas": panel lateral (hoja desde abajo en celular) ----------
  var CATEGORIAS = ["Súper", "Casa y servicios", "Salidas", "Transporte", "Salud", "Otros"];
  var cargados = {}; // gastos cargados en esta visita, por perfil
  function cuerpoFinanzas() {
    var p = actual, f = p.personal, saldo = suma(f.cuentas, 1), tarj = suma(f.tarjetas, 1), uso = f.gastos / f.presupuesto * 100;
    var mios = cargados[p.id] || [];
    var medios = ["Efectivo"].concat(f.cuentas.map(function (c) { return c[0]; }), f.tarjetas.map(function (t) { return t[0]; }));
    var opt = function (l) { return l.map(function (x) { return "<option>" + x + "</option>"; }).join(""); };
    return '<div class="bloque"><span class="label">Plata disponible</span><span class="cifra-grande">' + fmt(saldo) + '</span><ul class="filas">' +
        f.cuentas.map(function (c) { return fila(c[0], num(c[1])); }).join("") + "</ul></div>" +
      '<div class="bloque"><span class="label">Gastos de diciembre, al 07/12</span><span class="cifra-grande" id="fin-gastos">' + fmt(f.gastos) + "</span>" +
        '<div class="barra-gasto" role="img" aria-label="Gastaste el ' + pct(uso, 0) + ' de lo que te propusiste"><span style="width:' + Math.min(uso, 100).toFixed(1) + '%"></span></div>' +
        '<ul class="filas">' + fila("Te propusiste", num(f.presupuesto)) + fila(uso > 100 ? "Te pasaste" : "Te queda", uso > 100 ? egreso(f.gastos - f.presupuesto) : num(f.presupuesto - f.gastos)) + "</ul>" +
        '<ul class="filas" id="fin-lista" aria-label="Gastos del mes">' +
        mios.map(function (g, i) { return '<li class="' + (i === 0 && g.nuevo ? "gasto-nuevo" : "") + '"><span>' + g.cat + ' <span class="muted">· ' + g.medio + " · recién cargado</span></span>" + egreso(g.monto) + "</li>"; }).join("") +
        f.rubros.map(function (r) { return fila(r[0], egreso(r[1])); }).join("") + "</ul>" +
        '<div class="acciones" style="margin-top:var(--space-2)"><button class="btn btn-ink" type="button" id="cargar-gasto" aria-expanded="false" aria-controls="form-gasto">' + ico("mas") + "Cargar un gasto</button></div>" +
        '<form class="form-gasto" id="form-gasto" hidden novalidate>' +
          '<div class="campos"><label>Monto<input id="g-monto" type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" aria-describedby="g-error"></label>' +
          "<label>Categoría<select id=\"g-cat\">" + opt(CATEGORIAS) + "</select></label>" +
          "<label>Medio<select id=\"g-medio\">" + opt(medios) + "</select></label></div>" +
          '<p class="error" id="g-error" role="alert" hidden></p>' +
          '<div class="acciones"><button class="btn btn-ink" type="submit">Guardar el gasto</button><button class="btn btn-sec" type="button" id="g-cancelar">Cancelar</button></div>' +
        "</form></div>" +
      '<div class="bloque"><span class="label">Tarjetas a pagar</span><span class="cifra-grande">' + egreso(tarj) + '</span><ul class="filas">' +
        f.tarjetas.map(function (t) { return fila(t[0] + ' <span class="muted">vence ' + t[2] + "</span>", egreso(t[1])); }).join("") + "</ul></div>" +
      '<p class="nota" role="status" aria-live="polite" id="fin-aviso"></p>';
  }
  function pintarFinanzas(foco) {
    $("fin-quien").textContent = "/ " + actual.n + " · solo las ves vos :";
    $("fin-cuerpo").innerHTML = cuerpoFinanzas();
    if (foco) { var el = $(foco); if (el) el.focus(); }
  }
  function leerMonto(t) {
    t = (t || "").replace(/[$\s ]/g, "");
    if (t.indexOf(",") !== -1) t = t.replace(/\./g, "").replace(",", ".");
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
    var n = Number(t);
    return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  }
  function enlazarFinanzas() {
    var dlg = $("panel-finanzas"), fab = $("abrir-finanzas");
    fab.addEventListener("click", function () {
      pintarFinanzas();
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
      $("cerrar-finanzas").focus();
    });
    function cerrar() { if (dlg.open) { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); } }
    $("cerrar-finanzas").addEventListener("click", cerrar);
    dlg.addEventListener("close", function () { fab.focus(); });
    dlg.addEventListener("click", function (e) { if (e.target === dlg) cerrar(); });
    dlg.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); cerrar(); return; }
      if (e.key !== "Tab") return;
      var f = [].filter.call(dlg.querySelectorAll('button, input, select, a[href], [tabindex]:not([tabindex="-1"])'), function (el) { return !el.disabled && el.offsetParent !== null; });
      if (!f.length) return;
      var primero = f[0], ultimo = f[f.length - 1];
      if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
    });
    dlg.addEventListener("click", function (e) {
      var form = $("form-gasto"), btn = $("cargar-gasto");
      if (e.target.closest("#cargar-gasto")) {
        form.hidden = false; btn.setAttribute("aria-expanded", "true"); $("g-monto").focus();
      } else if (e.target.closest("#g-cancelar")) {
        form.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.focus();
      }
    });
    dlg.addEventListener("submit", function (e) {
      if (e.target.id !== "form-gasto") return;
      e.preventDefault();
      var monto = leerMonto($("g-monto").value), err = $("g-error");
      if (monto === null) { err.textContent = "Escribí un monto mayor a cero. Por ejemplo: 12.500,00."; err.hidden = false; $("g-monto").setAttribute("aria-invalid", "true"); $("g-monto").focus(); return; }
      var cat = $("g-cat").value, medio = $("g-medio").value, f = actual.personal;
      (cargados[actual.id] = cargados[actual.id] || []).forEach(function (g) { g.nuevo = false; });
      cargados[actual.id].unshift({ monto: monto, cat: cat, medio: medio, nuevo: true });
      f.gastos += monto;
      var r = f.rubros.filter(function (x) { return x[0] === cat; })[0];
      if (r) r[1] += monto; else f.rubros.push([cat, monto]);
      var cuenta = f.cuentas.filter(function (c) { return c[0] === medio; })[0];
      if (cuenta) cuenta[1] -= monto;
      pintarFinanzas("cargar-gasto");
      $("fin-aviso").textContent = "Cargaste " + fmt(monto) + " en " + cat + ", con " + medio + ". Ya suma a tus gastos de diciembre.";
      pintarPersonal(actual); pintarMetricas();
    });
  }

  // ---------- Dentro de un negocio (solo el marco, para ver que el botón flotante sigue a mano) ----------
  function entrarNegocio(n) {
    var main = $("tablero");
    $("neg-titulo").textContent = "Inicio de " + n + ".";
    $("neg-label").textContent = "/ Dentro del negocio · " + nombre(actual.n) + " :";
    main.classList.add("en-negocio"); $("vista-negocio").hidden = false;
    $("contexto").innerHTML = "<strong>" + actual.n + "</strong> · " + n;
    window.scrollTo(0, 0); $("neg-titulo").setAttribute("tabindex", "-1"); $("neg-titulo").focus();
  }
  function volverOficina() {
    $("tablero").classList.remove("en-negocio"); $("vista-negocio").hidden = true;
    $("contexto").innerHTML = "<strong>" + actual.n + "</strong> · tu oficina";
  }

  // ---------- Cambio de perfil ----------
  function elegir(id, foco) {
    var p = PERFILES.filter(function (x) { return x.id === id; })[0] || PERFILES[0];
    actual = p; CAT = catalogo(p); nuevaId = null;
    document.querySelectorAll(".perfil-tab").forEach(function (b) {
      var si = b.dataset.perfil === p.id;
      b.setAttribute("aria-selected", si ? "true" : "false");
      b.tabIndex = si ? 0 : -1;
      if (si && foco) b.focus();
    });
    volverOficina();
    var dlgF = $("panel-finanzas"); if (dlgF.open) dlgF.close();
    var main = $("tablero");
    main.setAttribute("aria-labelledby", "tab-" + p.id);
    $("saludo").textContent = "Buen día, " + nombre(p.n) + ".";
    $("bajada").textContent = p.bajada;
    pintarHoy(p); pintarNegocios(p); pintarEstudio(p);
    cargarMetricas(); pintarMetricas(); $("aviso-cambio").textContent = "";
    pintarMono(p); pintarPersonal(p);
    if (!quieto) { main.classList.remove("cambiando"); void main.offsetWidth; main.classList.add("cambiando"); }
    escribir("finperz-mapa-oficina-perfil", p.id);
    if (location.hash !== "#" + p.id) history.replaceState(null, "", "#" + p.id);
  }

  document.addEventListener("DOMContentLoaded", function () {
    pintarTabs(); enlazarMetricas(); enlazarFinanzas();
    $("negocios").addEventListener("click", function (e) {
      var a = e.target.closest(".neg-pie .btn");
      if (!a) return;
      e.preventDefault(); entrarNegocio(a.closest(".neg").querySelector("h3").textContent);
    });
    $("volver-oficina").addEventListener("click", function () { volverOficina(); $("t-hoy").scrollIntoView(); $("abrir-finanzas").focus(); });
    var tabs = $("perfiles");
    tabs.addEventListener("click", function (e) {
      var b = e.target.closest(".perfil-tab");
      if (b) elegir(b.dataset.perfil);
    });
    tabs.addEventListener("keydown", function (e) {
      var i = PERFILES.indexOf(actual), j = null;
      if (e.key === "ArrowRight") j = (i + 1) % PERFILES.length;
      else if (e.key === "ArrowLeft") j = (i - 1 + PERFILES.length) % PERFILES.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = PERFILES.length - 1;
      if (j === null) return;
      e.preventDefault(); elegir(PERFILES[j].id, true);
    });
    document.addEventListener("click", function (e) {
      var a = e.target.closest('a[href="#"]');
      if (a) e.preventDefault();
    });
    elegir(location.hash.slice(1) || leer("finperz-mapa-oficina-perfil") || "ana");
    window.addEventListener("hashchange", function () { var h = location.hash.slice(1); if (h && h !== actual.id) elegir(h); });
  });
})();
