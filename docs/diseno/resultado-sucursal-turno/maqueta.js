// Maqueta · resultado por sucursal y turno (#238). Todo inventado y en memoria: no guarda nada ni habla con ningún servidor.
(function () {
  "use strict";
  var D = window.DATOS, C = window.CALCULO, M = window.MARCO, pesos = M.pesos;
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var est = { desde: "2026-09", hasta: "2026-11", suc: "", turno: "", col: 0, abiertas: {}, avisos: {}, lista: { mes: "2026-11", ver: "" }, form: null, editar: null, mensaje: "", error: "" };

  // ---------- Ayudas ----------
  var mesDe = function (id) { return D.MESES.filter(function (m) { return m.id === id; })[0]; };
  var sucDe = function (id) { return D.SUCURSALES.filter(function (s) { return s.id === id; })[0]; };
  var turnoDe = function (id) { return D.TURNOS.filter(function (t) { return t.id === id; })[0]; };
  var nomSuc = function (id) { return id ? esc(sucDe(id).nombre) : "Total"; };
  var nomTurno = function (id) { return id === "sin" ? "Sin turno" : id ? esc(turnoDe(id).nombre) : "Total"; };
  var activas = function (l) { return l.filter(function (x) { return x.activa; }); };
  var lista = function (l) { return l.length < 2 ? l.join("") : l.slice(0, -1).join(", ") + " y " + l[l.length - 1]; };
  var fecha = function (x) { return ("0" + x.dia).slice(-2) + "/" + x.mes.slice(5) + "/" + x.mes.slice(0, 4); };
  var may = function (t) { return t[0].toUpperCase() + t.slice(1); };
  function pct(v, a) {
    if (a <= 0) return "—";
    var n = Math.round(Math.abs(v) * 1000 / a);
    return (v < 0 && n ? "−" : "") + Math.floor(n / 10) + "," + (n % 10) + "\u00a0%";
  }
  var imp = function (v) { return '<span class="' + (v < 0 ? "negativo" : v ? "" : "cero") + '">' + pesos(v, true) + "</span>"; };
  var opciones = function (l, v) { return l.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === v ? " selected" : "") + ">" + o[1] + "</option>"; }).join(""); };
  var campo = function (id, rotulo, control, ayuda) { return '<div class="campo"><label for="' + id + '">' + rotulo + "</label>" + control + (ayuda ? '<p class="ayuda" id="' + id + '-ayuda">' + ayuda + "</p>" : "") + "</div>"; };
  var selector = function (id, l, v, extra) { return '<select id="' + id + '"' + (extra || "") + ">" + opciones(l, v) + "</select>"; };
  var encabezado = function (etiqueta, titulo, bajada, lado) { return '<header class="encabezado"><div><p class="etiqueta">/ ' + etiqueta + ' · Café Ejemplo :</p><h1 class="titulo">' + titulo + "</h1>" + (bajada ? '<p class="bajada">' + bajada + "</p>" : "") + "</div>" + (lado || "") + "</header>"; };
  var ambito = function () { return est.suc && est.turno ? nomSuc(est.suc) + ", " + nomTurno(est.turno) : est.suc ? nomSuc(est.suc) : est.turno ? nomTurno(est.turno) : ""; };
  var meses = function () { return D.MESES.filter(function (m) { return m.id >= est.desde && m.id <= est.hasta; }); };

  // Solo una compra de mercadería se puede marcar como común a propósito, y siempre con motivo.
  var esCompra = function (cuenta) { return cuenta === "5.1.01"; };
  var varias = function () { return activas(D.SUCURSALES).length > 1; };

  // ---------- Resultado ----------
  function haySinTurno(ms) { return ms.some(function (m) { return C.partirMes(D, m.id).base.some(function (c) { return c.turno === "sin" && c.base; }); }); }
  function columnas() {
    var ms = meses(), f = { suc: est.suc, turno: est.turno };
    var cols = ms.map(function (m) { return { t: m.nombre, corto: m.corto, e: C.estado(D, [m.id], f) }; });
    if (ms.length > 1) cols.push({ t: "Acumulado", corto: "Total", acum: true, e: C.estado(D, ms.map(function (m) { return m.id; }), f) });
    return cols;
  }
  function detalleDe(r, cols) {
    // Con filtro y varios meses se abre en propio y repartido; si no, en sus cuentas.
    if (ambito() && cols.length > 1) {
      return cols.some(function (c) { return c.e.renglones[r].repartido; }) ? [["Propio", function (c) { return c.e.renglones[r].propio; }], ["Parte de lo común", function (c) { return c.e.renglones[r].repartido; }]] : [];
    }
    var ids = {};
    cols.forEach(function (c) { c.e.cuentas.forEach(function (x) { if (x.renglon === r) ids[x.cuenta] = 1; }); });
    ids = Object.keys(ids).sort();
    return ids.length < 2 ? [] : ids.map(function (id) {
      return [D.CUENTAS[id][0], function (c, k) { var x = c.e.cuentas.filter(function (y) { return y.cuenta === id; })[0]; return x ? x[k || "total"] : 0; }];
    });
  }
  // Informativo: suma los ingresos antes de descuentos, comisiones e impuestos. No cambia ningún subtotal.
  var brutas = function (c, k) { return ["salon", "delivery", "otros-ing"].reduce(function (a, r) { return a + c.e.renglones[r][k]; }, 0); };
  var ayudaSub = function (e) { return e.ayuda ? '<small class="sub-ayuda">' + e.ayuda + ".</small>" : ""; };
  function tabla(cols) {
    var uno = cols.length === 1 && ambito();
    var celdas = function (valor) {
      return cols.map(function (c) {
        var v = valor(c, "total");
        return (uno ? '<td class="num monto">' + imp(valor(c, "propio")) + '</td><td class="num monto">' + imp(valor(c, "repartido")) + "</td>" : "") +
          '<td class="num monto' + (c.acum ? " acum" : "") + '">' + imp(v) + '</td><td class="num monto porc' + (c.acum ? " acum" : "") + '">' + pct(v, c.e.sub.A.total) + "</td>";
      }).join("");
    };
    var ancho = 1 + cols.length * 2 + (uno ? 2 : 0);
    var cuerpo = D.ESTRUCTURA.map(function (e) {
      if (e.seccion) return '<tr class="fila-seccion"><th colspan="' + ancho + '" scope="colgroup"><span>' + e.seccion + "</span></th></tr>";
      if (e.sub) return '<tr class="fila-sub' + (e.sub === "F" ? " fila-final" : "") + '" data-sub="' + e.sub + '"><th scope="row"><span class="letra">' + e.sub + "</span> " + e.n + ayudaSub(e) + "</th>" + celdas(function (c, k) { return c.e.sub[e.sub][k]; }) + "</tr>";
      var det = detalleDe(e.r, cols), abierta = !!est.abiertas[e.r];
      return '<tr data-renglon="' + e.r + '"><th scope="row">' + (det.length ? '<button type="button" class="abrir" data-abrir="' + e.r + '" aria-expanded="' + abierta + '">' + M.FLECHA + "<span>" + e.n + "</span></button>" : '<span class="sin-abrir">' + e.n + "</span>") + "</th>" + celdas(function (c, k) { return c.e.renglones[e.r][k]; }) + "</tr>" +
        (abierta ? det.map(function (d) { return '<tr class="fila-detalle"><th scope="row">' + d[0] + "</th>" + celdas(d[1]) + "</tr>"; }).join("") : "") +
        (e.r === "otros-ing" ? '<tr class="fila-info" data-brutas><th scope="row"><span class="sin-abrir">Ingresos antes de deducciones</span></th>' + celdas(brutas) + "</tr>" : "");
    }).join("");
    return '<div class="tabla-marco solo-ancho" tabindex="0" role="region" aria-label="Estado de resultados, tabla"><table class="tabla-res' + (uno ? " tabla-res--abierta" : "") + '"><thead><tr><th scope="col">En pesos</th>' + cols.map(function (c) {
      return uno ? '<th class="num" scope="col">Propio</th><th class="num" scope="col">Parte de lo común</th><th class="num" scope="col">' + c.t + '</th><th class="num porc" scope="col">%</th>'
        : '<th class="num' + (c.acum ? " acum" : "") + '" scope="col">' + c.t + '</th><th class="num porc' + (c.acum ? " acum" : "") + '" scope="col">%</th>';
    }).join("") + "</tr></thead><tbody>" + cuerpo + "</tbody></table></div>";
  }
  // En el teléfono: un mes por vez; al tocar un renglón se lo ve en todos los meses.
  function telefono(cols) {
    if (est.col >= cols.length) est.col = 0;
    var c = cols[est.col], a = c.e.sub.A.total, filtrado = !!ambito();
    var linea = function (nombre, v, p) { return '<li><span>' + nombre + '</span><span class="monto">' + imp(v) + '</span><span class="monto porc">' + p + "</span></li>"; };
    var partes = function (propio, comun) { return filtrado && comun ? '<span class="tel-pie">Propio ' + pesos(propio, true) + "<br>Común " + pesos(comun, true) + "</span>" : ""; };
    var filas = D.ESTRUCTURA.map(function (e) {
      if (e.seccion) return '<li class="tel-seccion"><h3>' + e.seccion + "</h3></li>";
      var valor = function (x) { return e.sub ? x.e.sub[e.sub] : x.e.renglones[e.r]; }, v = valor(c), id = e.sub || e.r, abierta = !!est.abiertas["tel-" + id];
      var det = e.r && !filtrado ? detalleDe(e.r, [c]) : [], abre = cols.length > 1 || det.length;
      var frente = '<span class="tel-izq"><span class="tel-nombre">' + (e.sub ? '<span class="letra">' + e.sub + "</span> " : "") + e.n + "</span>" + ayudaSub(e) + partes(v.propio, v.repartido) + '</span><span class="tel-der"><span class="monto">' + imp(v.total) + '</span><span class="monto porc">' + pct(v.total, a) + "</span></span>";
      return '<li class="tel-fila' + (e.sub ? " tel-sub" + (e.sub === "F" ? " fila-final" : "") : "") + '" data-tel="' + id + '">' + (abre ? '<button type="button" class="tel-abrir" data-abrir="tel-' + id + '" aria-expanded="' + abierta + '">' + frente + M.FLECHA + "</button>" : '<div class="tel-abrir">' + frente + "</div>") +
        (abre && abierta ? '<div class="tel-detalle">' + (det.length ? '<p class="etiqueta">Cuentas, ' + c.t + '</p><ul>' + det.map(function (d) { return linea(d[0], d[1](c), pct(d[1](c), a)); }).join("") + "</ul>" : "") +
          (cols.length > 1 ? '<p class="etiqueta">Mes a mes</p><ul>' + cols.map(function (x) { return linea(may(x.t), valor(x).total, pct(valor(x).total, x.e.sub.A.total)); }).join("") + "</ul>" : "") + "</div>" : "") + "</li>" +
        (e.r === "otros-ing" ? '<li class="tel-fila tel-info" data-tel="brutas"><div class="tel-abrir"><span class="tel-izq">Ingresos antes de deducciones' + partes(brutas(c, "propio"), brutas(c, "repartido")) + '</span><span class="tel-der"><span class="monto">' + imp(brutas(c, "total")) + '</span><span class="monto porc">' + pct(brutas(c, "total"), a) + "</span></span></div></li>" : "");
    }).join("");
    return '<div class="solo-angosto">' + (cols.length > 1 ? '<div class="meses-tel" role="group" aria-label="Mes a la vista">' + cols.map(function (x, i) { return '<button type="button" data-col="' + i + '" aria-pressed="' + (i === est.col) + '" aria-label="' + x.t + '">' + may(x.corto) + "</button>"; }).join("") + "</div>" : "") +
      '<p class="tel-mes"><strong>' + may(c.t) + "</strong><span>" + (cols.length > 1 ? "Tocá un renglón para verlo mes a mes" : "En pesos y % de ingresos netos") + '</span></p><ul class="tel-lista">' + filas + "</ul></div>";
  }
  function avisosHtml(ms) {
    return ms.map(function (m) {
      var a = C.avisos(D, m.id), items = [], sucs = activas(D.SUCURSALES).map(function (s) { return nomSuc(s.id); }), html = "";
      if (a.sinVentas) html += '<section class="aviso-mes aviso-mes--firme" role="note" data-aviso="partes-iguales"><h2>' + may(m.nombre) + " no tiene ventas: lo común se repartió en partes iguales</h2><p>Sin ventas no hay con qué calcular la participación. Cada gasto común se dividió en partes iguales entre " + lista(sucs) + ", y dentro de cada sucursal entre sus turnos. Cuando cargues ventas de " + m.nombre + ", el reparto pasa a seguirlas. Los porcentajes no se pueden calcular y se ven como «—».</p></section>";
      if (m.pendientes) items.push(["provisorio", m.pendientes + " propuestas pendientes en la bandeja", "El resultado es provisorio hasta que las confirmes.", '<button type="button" class="boton boton--secundario boton--chico" data-en-app="La bandeja se abre igual que hoy.">Ir a la bandeja</button>']);
      if (a.faltanCargas) items.push(["cargas", "Falta cargar cargas sociales", "Hay sueldos registrados y las cargas sociales están en cero. La utilidad se ve más alta de lo que es.", '<button type="button" class="boton boton--secundario boton--chico" data-cargar-cargas="' + m.id + '">Cargar cargas sociales</button>']);
      if (a.sinTurno) items.push(["sin-turno", "Ventas sin turno: " + pct(a.sinTurno, a.ventas) + " del mes", 'Son <span class="monto">' + pesos(a.sinTurno) + "</span> que llegaron sin hora. Cuentan en su sucursal y aparecen como «Sin turno».", '<a class="boton boton--secundario boton--chico" href="#diario" data-lista="sin-turno" data-mes="' + m.id + '">Asignar turno</a>']);
      if (a.sinSucursal.length) items.push(["sin-sucursal", "Falta asignar sucursal: " + (a.sinSucursal.length === 1 ? "1 movimiento" : a.sinSucursal.length + " movimientos"), "Son ventas o costos que deberían ser de una sola sucursal: " + a.sinSucursal.map(function (x) { return x.concepto + ' (<span class="monto">' + pesos(x.importe) + "</span>)"; }).join("; ") + ". Mientras tanto se reparten según las ventas." + (a.sinSucursal.some(function (x) { return esCompra(x.cuenta); }) ? " Si una compra es de todos los locales, marcala como común." : ""), '<a class="boton boton--secundario boton--chico" href="#diario" data-lista="sin-sucursal" data-mes="' + m.id + '">Asignar sucursal</a>']);
      if (items.length) html += '<details class="aviso-mes" data-mes-aviso="' + m.id + '"' + (est.avisos[m.id] ? " open" : "") + "><summary><span><strong>" + (items.length === 1 ? "1 aviso" : items.length + " avisos") + " en " + m.nombre + ".</strong> El resultado puede cambiar.</span>" + M.FLECHA + '</summary><ul class="lista-avisos">' + items.map(function (i) { return '<li data-aviso="' + i[0] + '"><div><h3>' + i[1] + "</h3><p>" + i[2] + "</p></div>" + i[3] + "</li>"; }).join("") + "</ul></details>";
      return html;
    }).join("");
  }
  // Sucursal × turno del período: muestra que las partes suman el total.
  function matriz(ms) {
    var ids = ms.map(function (m) { return m.id; }), v = function (s, t) { return C.estado(D, ids, { suc: s, turno: t }).sub.F.total; };
    var tt = D.TURNOS.map(function (t) { return t.id; }).concat(haySinTurno(ms) ? "sin" : []).filter(function (t) { return t === "sin" || turnoDe(t).activa || v("", t); }).concat(""), ss = D.SUCURSALES.filter(function (s) { return v(s.id, "") || s.activa; }).map(function (s) { return s.id; }).concat("");
    var boton = function (s, t) { var x = v(s, t), aqui = est.suc === s && est.turno === t; return '<button type="button" class="celda monto" data-suc="' + s + '" data-turno="' + t + '"' + (aqui ? ' aria-current="true"' : "") + ' aria-label="Ver ' + nomSuc(s) + ", " + nomTurno(t) + ": " + pesos(x, true) + '">' + imp(x) + "</button>"; };
    return '<section class="tarjeta"><div class="tarjeta-cab"><h2>Quién aporta a la utilidad neta</h2><p class="etiqueta">/ ' + (ms.length > 1 ? "Acumulado " + ms[0].corto + " a " + ms[ms.length - 1].corto : ms[0].nombre) + ' :</p></div><p class="ayuda">Utilidad neta con extraordinarios. Las sucursales suman el total, y los turnos también. Tocá un importe para filtrar por esa parte.</p>' +
      '<div class="tabla-marco tabla-marco--lisa solo-ancho" tabindex="0" role="region" aria-label="Utilidad por sucursal y turno"><table class="tabla-matriz"><thead><tr><th scope="col">Sucursal</th>' + tt.map(function (t) { return '<th class="num" scope="col">' + nomTurno(t) + "</th>"; }).join("") + "</tr></thead><tbody>" + ss.map(function (s) { return "<tr" + (s ? "" : ' class="fila-total"') + '><th scope="row">' + nomSuc(s) + "</th>" + tt.map(function (t) { return '<td class="num" data-celda="' + s + "|" + t + '">' + boton(s, t) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>" +
      '<div class="solo-angosto matriz-tel">' + ss.map(function (s) { return "<h3>" + (s ? nomSuc(s) : "Total de las sucursales") + "</h3><ul>" + tt.map(function (t) { return "<li" + (t ? "" : ' class="fila-total"') + "><span>" + nomTurno(t) + "</span>" + boton(s, t) + "</li>"; }).join("") + "</ul>"; }).join("") + "</div></section>";
  }
  function loComun(col) {
    var l = col.e.comunes, quien = ambito();
    if (!l.length) return "";
    var de = function (x) { return x.suc ? "Los turnos de " + nomSuc(x.suc) : x.turno ? "Las sucursales, turno " + nomTurno(x.turno) : "Todo el negocio"; };
    var suma = l.reduce(function (a, x) { return a + x.parte; }, 0);
    return '<section class="tarjeta"><h2>De dónde sale la parte de lo común</h2><p class="ayuda">' + (l.some(function (x) { return !x.parejo; }) ? "Cada importe común se reparte según las ventas del mes, ya descontados los descuentos. Esto es lo que le tocó a " + quien + "." : "Sin ventas en el mes, cada importe común se dividió en partes iguales. Esto es lo que le tocó a " + quien + ".") + '</p><ul class="lista-comun">' +
      l.map(function (x) { return '<li><span class="comun-que"><span>' + D.CUENTAS[x.cuenta][0] + "</span><small>" + de(x) + (x.parejo ? " · partes iguales" : "") + '</small></span><span class="comun-cuenta monto"><small>' + pct(Math.abs(x.parte), Math.abs(x.importe)) + " de " + pesos(x.importe, true) + "</small></span>" + '<span class="comun-parte monto">' + imp(x.parte) + "</span></li>"; }).join("") +
      '<li class="fila-total"><span>Parte de lo común en la utilidad neta</span><span></span><span class="comun-parte monto" data-suma-comun>' + imp(suma) + "</span></li></ul></section>";
  }
  // Propinas: usan los mismos números que el Inicio y no suman en A a F.
  function propinas(ms, periodo, quien) {
    var cobradas = 0, repartidas = 0, en = ms.length > 1 ? "en el período" : "en el mes";
    ms.forEach(function (m) { cobradas += D.PROPINAS[m.id].cobradas; repartidas += D.PROPINAS[m.id].repartidas; });
    var fila = function (n, v, clase) { return "<li" + (clase || "") + "><span>" + n + '</span><span class="importe monto">' + imp(v) + "</span></li>"; };
    return '<section class="tarjeta" id="propinas"><div class="tarjeta-cab"><h2>Propinas ' + (ms.length > 1 ? "del período" : "del mes") + '</h2><p class="etiqueta">/ ' + periodo + ' :</p></div><p class="ayuda">Van a Propinas a distribuir (pasivo). No son venta: no suman a los ingresos ni al resultado.' + (quien ? " Son de todo el negocio: no están abiertas por sucursal ni turno." : "") + "</p>" +
      '<ul class="filas filas--dos">' + fila("Cobradas " + en, cobradas) + fila("Repartidas " + en, -repartidas) + fila("Neto en propinas", cobradas - repartidas, ' class="fila-total"') + "</ul></section>";
  }
  // Cuántas compras se marcaron como comunes: que no den aviso no las vuelve invisibles.
  function comprasComunes(ms) {
    var l = ms.map(function (m) { return { m: m, x: C.avisos(D, m.id).comunes }; }).filter(function (y) { return y.x.length; });
    return l.length ? '<p class="ayuda" data-compras-comunes>Compras comunes a todos los locales: ' + lista(l.map(function (y) {
      return '<a class="enlace" href="#diario" data-lista="compras-comunes" data-mes="' + y.m.id + '">' + y.x.length + " en " + y.m.nombre + '</a> (<span class="monto">' + pesos(y.x.reduce(function (t, x) { return t + x.importe; }, 0)) + "</span>)";
    })) + ".</p>" : "";
  }
  function pintarResultado() {
    var ms = meses(), cols = columnas(), quien = ambito(), sin = haySinTurno(ms);
    if (est.turno === "sin" && !sin) { est.turno = ""; return pintarResultado(); }
    var periodo = ms.length > 1 ? ms[0].nombre + " a " + ms[ms.length - 1].nombre : ms[0].nombre;
    var opMeses = D.MESES.map(function (m) { return [m.id, m.nombre]; });
    var usables = function (l) { return l.map(function (x) { return [x.id, esc(x.nombre) + (x.activa ? "" : " (inactiva)")]; }); };
    $("#contenido").innerHTML = '<div class="pagina">' + encabezado("Resultado", "Resultado de" + (quien ? " " + quien : "l negocio"), "Estado de resultados, " + periodo + ".") +
      '<form class="filtros" id="filtros">' + campo("desde", "Desde", selector("desde", opMeses, est.desde)) + campo("hasta", "Hasta", selector("hasta", opMeses, est.hasta)) +
      campo("f-suc", "Sucursal", selector("f-suc", [["", "Total"]].concat(usables(D.SUCURSALES)), est.suc)) + campo("f-turno", "Turno", selector("f-turno", [["", "Total"]].concat(usables(D.TURNOS), sin ? [["sin", "Sin turno"]] : []), est.turno)) +
      '<button type="submit" class="boton boton--secundario boton--chico">Ver</button></form>' + avisosHtml(ms) +
      (quien ? '<div class="que-incluye"><p><strong>' + quien + "</strong> suma lo propio más su parte de lo común (lo que se cargó como «Total»)." + (cols.length > 1 ? '<span class="solo-ancho-linea"> Abrí un renglón para ver cada parte.</span>' : "") + '</p><button type="button" class="boton boton--secundario boton--chico" id="ver-todo">Ver todo el negocio</button></div>' : "") +
      '<section class="res-bloque" aria-label="Estado de resultados">' + tabla(cols) + telefono(cols) + '<p class="ayuda">Los porcentajes son sobre los ingresos netos (A) de cada columna. «Ingresos antes de deducciones» es informativo: va antes de descuentos, comisiones e impuestos, y por eso pasa el 100 %.</p>' + comprasComunes(ms) + '</section>' +
      matriz(ms) + (quien && cols.length === 1 ? loComun(cols[0]) : "") + propinas(ms, periodo, quien) + "</div>";
  }

  // ---------- Movimientos: asignar al cargar y corregir después ----------
  var esAsignable = function (l, actual) { return l.filter(function (x) { return x.activa || x.id === actual; }).map(function (x) { return [x.id, esc(x.nombre)]; }); };
  // suc "comun" es la compra marcada como común a todos los locales; motivo es por qué.
  function selectoresDe(pre, cuenta, suc, turno, motivo) {
    var venta = C.esVenta(cuenta), marcable = esCompra(cuenta) && (varias() || suc === "comun");
    return campo(pre + "-suc", "Sucursal", selector(pre + "-suc", [["", venta || marcable ? "Sin asignar" : "Total (común a todas)"]].concat(esAsignable(D.SUCURSALES, suc), marcable ? [["comun", "Común a todos los locales"]] : []), suc)) +
      campo(pre + "-turno", "Turno", selector(pre + "-turno", [["", venta ? "Sin turno" : "Total (todos los turnos)"]].concat(esAsignable(D.TURNOS, turno)), turno)) +
      (marcable ? '<div class="campo-comun" id="' + pre + '-caja-comun"' + (suc === "comun" ? "" : " hidden") + ">" + campo(pre + "-comun", "Por qué es común", '<input id="' + pre + '-comun" type="text" maxlength="300" required aria-describedby="' + pre + '-comun-ayuda" placeholder="Ej. Se compra junta para los dos locales" value="' + esc(motivo) + '">', "Obligatorio. Se reparte según las ventas del mes y no da aviso.") + "</div>" : "");
  }
  var FALTA_COMUN = "Falta escribir por qué la compra es común a todos los locales.";
  function mesCerradoDe(f) { var m = mesDe(String(f).slice(0, 7)); return m && m.cerrado ? m : null; }
  function formulario() {
    var f = est.form;
    if (!f) return '<section class="tarjeta"><div class="tarjeta-cab"><h2>Cargar movimiento a mano</h2><button type="button" class="boton boton--tinta boton--chico" id="nuevo-mov">Nuevo movimiento manual</button></div></section>';
    var cerrado = mesCerradoDe(f.fecha), ctas = Object.keys(D.CUENTAS).filter(function (c) { return !C.esVenta(c); }).map(function (c) { return [c, c + " " + D.CUENTAS[c][0]]; });
    return '<section class="tarjeta"><div class="tarjeta-cab"><h2>Cargar movimiento a mano</h2><button type="button" class="boton boton--secundario boton--chico" id="cerrar-form">Cerrar formulario</button></div><form id="form-mov" class="form-mov" novalidate>' +
      '<div class="dos">' + campo("m-fecha", "Fecha", '<input id="m-fecha" type="date" value="' + esc(f.fecha) + '"' + (cerrado ? ' aria-invalid="true" aria-describedby="m-cerrado"' : "") + ">") + campo("m-motivo", "Motivo", '<input id="m-motivo" type="text" maxlength="300" placeholder="Ej. Pago de mantenimiento en efectivo" value="' + esc(f.motivo) + '">') + "</div>" +
      (cerrado ? '<p class="aviso aviso--alerta" id="m-cerrado" role="alert">' + may(cerrado.nombre) + " está cerrado: no acepta movimientos ni cambios de sucursal o turno. Elegí una fecha de un mes abierto.</p>" : "") +
      '<fieldset class="renglon"><legend>Renglón 1</legend><div class="tres">' + campo("m-cuenta", "Cuenta", selector("m-cuenta", [["", "Elegí una cuenta"]].concat(ctas), f.cuenta)) + campo("m-debe", "Debe ($)", '<input id="m-debe" class="monto" type="text" inputmode="decimal" placeholder="0,00" value="' + esc(f.debe) + '">') + campo("m-haber", "Haber ($)", '<input id="m-haber" class="monto" type="text" inputmode="decimal" placeholder="0,00" value="' + esc(f.haber) + '">') + "</div>" +
      '<div class="asigna"><div class="dos">' + selectoresDe("m", f.cuenta, f.suc, f.turno, f.comun) + '</div><p class="ayuda">' + (esCompra(f.cuenta) && varias() ? "Si la compra es de un solo local, elegí esa sucursal. Si es de todos, marcala como común." : "Con «Total», el importe se reparte según las ventas del mes. Si es de un solo local, como el alquiler, elegí esa sucursal.") + '</p></div></fieldset>' +
      '<fieldset class="renglon"><legend>Renglón 2</legend><div class="tres">' + campo("m-medio", "Cuenta", selector("m-medio", [["caja", "1.1.01.01 Caja"], ["banco", "1.1.01.02 Banco"], ["pagar", "2.1.01 Sueldos y cargas a pagar"]], f.medio)) + campo("m-debe2", "Debe ($)", '<input id="m-debe2" class="monto" type="text" placeholder="0,00" readonly value="' + esc(f.haber) + '">') + campo("m-haber2", "Haber ($)", '<input id="m-haber2" class="monto" type="text" placeholder="0,00" readonly value="' + esc(f.debe) + '">') + '</div><p class="ayuda">Esta cuenta no forma parte del resultado: no lleva sucursal ni turno.</p></fieldset>' +
      (est.error ? '<p class="aviso aviso--alerta" role="alert">' + est.error + "</p>" : "") + '<div class="acciones"><button type="submit" class="boton boton--tinta"' + (cerrado ? " disabled" : "") + ">Guardar movimiento</button></div></form></section>";
  }
  function pintarDiario() {
    var L = est.lista, mes = mesDe(L.mes), av = C.avisos(D, L.mes), falta = av.sinSucursal, nc = av.comunes.length;
    var filas = D.MOVIMIENTOS.filter(function (x) {
      if (x.mes !== L.mes) return false;
      if (L.ver === "sin-sucursal") return falta.indexOf(x) >= 0;
      if (L.ver === "sin-turno") return C.esVenta(x.cuenta) && !x.turno;
      if (L.ver === "comunes") return !x.suc;
      if (L.ver === "compras-comunes") return !!x.comun;
      return !L.ver || x.suc === L.ver;
    }).sort(function (a, b) { return b.dia - a.dia || b.id - a.id; });
    var ver = [["", "Todas"]].concat(D.SUCURSALES.map(function (s) { return [s.id, esc(s.nombre)]; }), [["comunes", "Total (comunes)"], ["compras-comunes", "Compras comunes"], ["sin-sucursal", "Falta asignar sucursal"], ["sin-turno", "Ventas sin turno"]]);
    $("#contenido").innerHTML = '<div class="pagina">' + encabezado("Movimientos (libro diario)", "Movimientos del libro", "La sucursal y el turno se eligen al cargar y se pueden corregir después, mientras el mes esté abierto.") +
      '<p class="mensaje" role="status">' + est.mensaje + "</p>" + formulario() +
      '<section class="tarjeta"><div class="tarjeta-cab"><h2>' + may(mes.nombre) + '</h2><p class="etiqueta">/ ' + (mes.cerrado ? "Mes cerrado" : "Mes abierto") + " · " + filas.length + (filas.length === 1 ? " movimiento" : " movimientos") + ' :</p></div>' +
      '<form class="filtros filtros--lista" id="filtros-lista">' + campo("l-mes", "Mes", selector("l-mes", D.MESES.map(function (m) { return [m.id, m.nombre]; }), L.mes)) + campo("l-ver", "Sucursal", selector("l-ver", ver, L.ver)) + '<button type="submit" class="boton boton--secundario boton--chico">Filtrar</button></form>' +
      (mes.cerrado ? '<p class="aviso" role="note" data-aviso="mes-cerrado"><strong>' + may(mes.nombre) + " está cerrado.</strong> La sucursal y el turno de sus movimientos ya no se pueden cambiar, así el resultado que miraste al cerrar queda igual.</p>" : "") +
      (nc ? '<p class="ayuda" data-compras-comunes>' + (nc === 1 ? "1 compra marcada como común" : nc + " compras marcadas como comunes") + " a todos los locales en " + mes.nombre + ".</p>" : "") +
      (filas.length ? '<div class="mov-lista" role="table" aria-label="Movimientos de ' + mes.nombre + '"><div class="mov-fila mov-cab" role="row"><span role="columnheader">Fecha</span><span role="columnheader">Movimiento</span><span role="columnheader" class="num">Importe</span><span role="columnheader">Sucursal</span><span role="columnheader">Turno</span><span role="columnheader"><span class="solo-lectura">Acción</span></span></div>' + filas.map(function (x) {
        var venta = C.esVenta(x.cuenta), sg = D.ESTRUCTURA.filter(function (e) { return e.r === D.CUENTAS[x.cuenta][1]; })[0].signo, f = falta.indexOf(x) >= 0, ft = venta && !x.turno;
        return '<div class="mov-fila" role="row" data-mov="' + x.id + '"><span role="cell" class="mov-fecha monto">' + fecha(x) + '</span><span role="cell" class="mov-que"><span>' + esc(x.concepto) + "</span><small>" + x.cuenta + " " + D.CUENTAS[x.cuenta][0] + "</small>" + (x.comun ? "<small>Motivo: " + esc(x.comun) + "</small>" : "") + '</span><span role="cell" class="num monto mov-importe">' + imp(sg * x.importe) + '</span><span role="cell" class="mov-dim"><small>Sucursal</small>' + (f ? '<span class="falta">Falta asignar</span>' : x.comun ? "Común" : nomSuc(x.suc)) + '</span><span role="cell" class="mov-dim"><small>Turno</small>' + (ft ? '<span class="falta">Sin turno</span>' : nomTurno(x.turno)) + '</span><span role="cell" class="mov-accion">' + (mes.cerrado ? '<span class="cerrado">Cerrado</span>' : '<button type="button" class="boton boton--secundario boton--chico" data-editar="' + x.id + '" aria-label="Cambiar sucursal y turno de ' + esc(x.concepto) + '">Cambiar</button>') + "</span></div>";
      }).join("") + "</div>" : '<p class="ayuda">No hay movimientos con ese filtro en ' + mes.nombre + ".</p>") + "</section></div>";
  }

  // ---------- Sucursales y turnos ----------
  var hora = function (h) { return ("0" + h).slice(-2) + ":00"; };
  function pintarConfig() {
    var fila = function (tipo, x, detalle) { return '<li data-fila="' + tipo + "-" + x.id + '"' + (x.activa ? "" : ' class="inactiva"') + '><span class="que"><span>' + esc(x.nombre) + "</span><small>" + (x.activa ? "" : "Inactiva · conserva su historia" + (detalle ? " · " : "")) + detalle + '</small></span><span class="acciones"><button type="button" class="boton boton--secundario boton--chico" data-renombrar="' + tipo + "|" + x.id + '" aria-label="Editar ' + esc(x.nombre) + '">Editar</button><button type="button" class="boton boton--secundario boton--chico" data-activar="' + tipo + "|" + x.id + '" aria-label="' + (x.activa ? "Desactivar " : "Activar ") + esc(x.nombre) + '">' + (x.activa ? "Desactivar" : "Activar") + "</button></span></li>"; };
    var horas = function (id, v) { return selector(id, Array.from({ length: 24 }, function (_, h) { return [String(h), hora(h)]; }), String(v)); };
    $("#contenido").innerHTML = '<div class="pagina">' + encabezado("Configuración", "Sucursales y turnos", "Sirven para ver el resultado de cada parte del negocio. Si tenés un solo local, no hace falta cargar nada.") + '<p class="mensaje" role="status">' + est.mensaje + "</p>" + (est.error ? '<p class="aviso aviso--alerta" role="alert">' + est.error + "</p>" : "") +
      '<section class="tarjeta"><h2>Sucursales</h2><ul class="lista-menu">' + D.SUCURSALES.map(function (s) { return fila("suc", s, s.activa ? D.CAJAS.filter(function (c) { return c[1] === s.id; }).map(function (c) { return c[0] + " de Fudo"; }).join(", ") || "Sin caja de Fudo" : ""); }).join("") + '</ul><form class="agregar" data-agregar="suc">' + campo("n-suc", "Nueva sucursal", '<input id="n-suc" type="text" maxlength="60" placeholder="Ej. Sur">') + '<button type="submit" class="boton boton--tinta">Agregar sucursal</button></form></section>' +
      '<section class="tarjeta"><h2>Turnos</h2><p class="ayuda">Con el horario, las ventas de Fudo se asignan solas al turno que les toca. Los horarios no se pueden superponer.</p><ul class="lista-menu">' + D.TURNOS.map(function (t) { return fila("turno", t, "De " + hora(t.desde) + " a " + hora(t.hasta)); }).join("") + '</ul><form class="agregar agregar--turno" data-agregar="turno">' + campo("n-turno", "Nuevo turno", '<input id="n-turno" type="text" maxlength="60" placeholder="Ej. Noche">') + campo("n-desde", "Desde", horas("n-desde", 21)) + campo("n-hasta", "Hasta", horas("n-hasta", 23)) + '<button type="submit" class="boton boton--tinta">Agregar turno</button></form></section>' +
      '<section class="tarjeta"><h2>Cajas de Fudo</h2><p class="ayuda">Decí de qué sucursal es cada caja y las ventas entran asignadas. Elegí un turno solo si esa caja se usa siempre en el mismo; si no, se toma de la hora de la venta.</p><ul class="lista-cajas">' + D.CAJAS.map(function (c, i) { return "<li><strong>" + c[0] + "</strong>" + campo("caja-s-" + i, "Sucursal", selector("caja-s-" + i, [["", "Sin asignar"]].concat(esAsignable(D.SUCURSALES, c[1])), c[1], ' data-caja="' + i + '|1"')) + campo("caja-t-" + i, "Turno", selector("caja-t-" + i, [["", "Según la hora"]].concat(esAsignable(D.TURNOS, c[2])), c[2], ' data-caja="' + i + '|2"')) + (c[1] ? "" : '<p class="falta">Falta asignar: sus ventas quedan sin sucursal.</p>') + "</li>"; }).join("") + "</ul></section></div>";
  }

  // ---------- Diálogos ----------
  var dlg = $("#dialogo"), vuelta = "";
  function abrirDialogo(titulo, cuerpo, boton, foco, alVolver) {
    $("#dlg-titulo").innerHTML = titulo; $("#dlg-cuerpo").innerHTML = cuerpo; $("#dlg-ok").textContent = boton; vuelta = alVolver;
    dlg.showModal(); $(foco).focus();
  }
  function editarMov(id) {
    var x = D.MOVIMIENTOS.filter(function (m) { return m.id === id; })[0];
    est.editar = { mov: x };
    abrirDialogo("Cambiar sucursal y turno", '<p class="dlg-mov"><strong>' + esc(x.concepto) + '</strong><span class="monto">' + pesos(x.importe) + "</span><small>" + fecha(x) + " · " + x.cuenta + " " + D.CUENTAS[x.cuenta][0] + "</small></p>" + '<div class="dos">' + selectoresDe("e", x.cuenta, x.comun ? "comun" : x.suc, x.turno, x.comun) + '</div><p class="aviso aviso--alerta" id="dlg-error" role="alert" hidden></p><p class="ayuda">El movimiento registrado no cambia: ni la fecha, ni la cuenta, ni el importe. Solo cambia dónde se cuenta en el resultado, y queda anotado quién lo cambió.</p>', "Guardar cambio", "#e-suc", '[data-editar="' + id + '"]');
  }
  function editarCatalogo(clave) {
    var p = clave.split("|"), turno = p[0] === "turno", x = turno ? turnoDe(p[1]) : sucDe(p[1]);
    est.editar = { cat: x, turno: turno };
    var horas = function (id, v) { return selector(id, Array.from({ length: 24 }, function (_, h) { return [String(h), hora(h)]; }), String(v)); };
    abrirDialogo("Editar " + (turno ? "turno" : "sucursal"), campo("c-nombre", "Nombre", '<input id="c-nombre" type="text" maxlength="60" value="' + esc(x.nombre) + '">') + (turno ? '<div class="dos">' + campo("c-desde", "Desde", horas("c-desde", x.desde)) + campo("c-hasta", "Hasta", horas("c-hasta", x.hasta)) + '</div><p class="ayuda">El horario nuevo vale para las ventas que importes desde ahora. Las ya asignadas no cambian.</p>' : "") + '<p class="aviso aviso--alerta" id="dlg-error" role="alert" hidden></p>', "Guardar", "#c-nombre", '[data-renombrar="' + clave + '"]');
  }
  function problema(l, nombre, desde, hasta, yo) {
    if (!nombre) return "Falta el nombre.";
    if (l.some(function (x) { return x !== yo && x.nombre.toLowerCase() === nombre.toLowerCase(); })) return "Ya existe «" + esc(nombre) + "». Elegí otro nombre.";
    if (desde === undefined) return "";
    if (desde >= hasta) return "La hora de fin tiene que ser posterior a la de inicio.";
    var choca = l.filter(function (x) { return x !== yo && x.activa && desde < x.hasta && x.desde < hasta; })[0];
    return choca ? "Ese horario se superpone con " + esc(choca.nombre) + " (" + hora(choca.desde) + " a " + hora(choca.hasta) + ")." : "";
  }
  $("#dlg-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var ed = est.editar;
    if (ed.mov) {
      var comun = $("#e-suc").value === "comun", motivo = comun ? $("#e-comun").value.trim() : "";
      if (comun && !motivo) { $("#dlg-error").hidden = false; $("#dlg-error").textContent = FALTA_COMUN; $("#e-comun").setAttribute("aria-invalid", "true"); $("#e-comun").focus(); return; }
      ed.mov.comun = motivo; ed.mov.suc = comun ? "" : $("#e-suc").value; ed.mov.turno = $("#e-turno").value;
      est.mensaje = "Guardado. " + esc(ed.mov.concepto) + ": " + (comun ? "común a todos los locales" : "sucursal " + (ed.mov.suc ? nomSuc(ed.mov.suc) : C.avisos(D, ed.mov.mes).sinSucursal.indexOf(ed.mov) >= 0 ? "sin asignar" : "Total")) + ", turno " + (ed.mov.turno ? nomTurno(ed.mov.turno) : C.esVenta(ed.mov.cuenta) ? "sin asignar" : "Total") + ".";
    } else {
      var n = $("#c-nombre").value.trim(), d = ed.turno ? +$("#c-desde").value : undefined, h = ed.turno ? +$("#c-hasta").value : undefined, mal = problema(ed.turno ? D.TURNOS : D.SUCURSALES, n, d, h, ed.cat);
      if (mal) { $("#dlg-error").hidden = false; $("#dlg-error").innerHTML = mal; return; }
      ed.cat.nombre = n; if (ed.turno) { ed.cat.desde = d; ed.cat.hasta = h; }
      est.mensaje = "Guardado: " + esc(n) + ".";
    }
    pintar(); dlg.close();
  });
  $("#dlg-no").addEventListener("click", function () { dlg.close(); });
  dlg.addEventListener("close", function () { est.editar = null; ($(vuelta) || $("#contenido")).focus({ preventScroll: true }); });

  // ---------- Clics y formularios ----------
  var VISTAS = { inicio: M.pintarInicio, resultado: pintarResultado, diario: pintarDiario, sucursales: pintarConfig };
  function pintar() { M.pintarMenu(); $(".disposicion-libro").classList.toggle("disposicion-libro--ancha", M.estado.vista === "resultado" || M.estado.vista === "diario"); VISTAS[M.estado.vista](); }
  function foco(s) { var b = Array.from(document.querySelectorAll(s)).filter(function (x) { return x.offsetParent; })[0]; if (b) b.focus({ preventScroll: true }); }
  var reloj;
  function nota(t) { $(".nota-app").textContent = t; clearTimeout(reloj); if (t) reloj = setTimeout(function () { nota(""); }, 5000); }
  function leerForm() { var f = est.form; ["fecha", "motivo", "cuenta", "debe", "haber", "suc", "turno", "medio"].forEach(function (k) { f[k] = $("#m-" + k).value; }); f.comun = $("#m-comun") ? $("#m-comun").value : ""; if (f.suc === "comun" && !esCompra(f.cuenta)) f.suc = ""; return f; }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("button,a[href],summary"); if (!b) { if (!e.target.closest(".selector-empresa")) M.abrirSelector(false); return; }
    var d = b.dataset;
    if (d.enApp) { e.preventDefault(); nota(d.enApp + " No forma parte de esta maqueta."); }
    else if (d.grupo) { M.estado.abiertos[d.grupo] = !M.estado.abiertos[d.grupo]; M.pintarMenu(); $('[data-grupo="' + d.grupo + '"]').focus({ preventScroll: true }); }
    else if (d.empresa) { M.abrirSelector(false); $(".selector-actual").focus(); if (d.empresa !== "Café Ejemplo") nota("Esta maqueta solo tiene datos de Café Ejemplo."); }
    else if (d.abrir) { est.abiertas[d.abrir] = !est.abiertas[d.abrir]; pintar(); foco('[data-abrir="' + d.abrir + '"]'); }
    else if (d.col) { est.col = +d.col; pintar(); foco('[data-col="' + d.col + '"]'); }
    else if (d.suc !== undefined) { est.suc = d.suc; est.turno = d.turno; pintar(); $("#contenido").focus({ preventScroll: true }); window.scrollTo(0, 0); }
    else if (b.id === "ver-todo") { est.suc = est.turno = ""; pintar(); $("#contenido").focus({ preventScroll: true }); }
    else if (d.lista) { est.lista = { mes: d.mes, ver: d.lista }; est.saltar = true; }
    else if (d.cargarCargas) { est.form = nuevoForm(d.cargarCargas + "-" + mesDe(d.cargarCargas).dias, "5.2.02", "Cargas sociales de " + mesDe(d.cargarCargas).nombre, "pagar"); est.saltar = true; location.hash = "#diario"; }
    else if (d.editar) editarMov(+d.editar);
    else if (d.renombrar) editarCatalogo(d.renombrar);
    else if (d.activar) {
      var p = d.activar.split("|"), l = p[0] === "suc" ? D.SUCURSALES : D.TURNOS, x = l.filter(function (y) { return y.id === p[1]; })[0];
      est.error = !x.activa && p[0] === "turno" ? problema(l, x.nombre, x.desde, x.hasta, x) : x.activa && activas(l).length === 1 ? "Tiene que quedar al menos " + (p[0] === "suc" ? "una sucursal activa." : "un turno activo.") : "";
      if (est.error) est.mensaje = ""; else { x.activa = !x.activa; est.mensaje = esc(x.nombre) + (x.activa ? ": se puede volver a elegir." : ": ya no se puede elegir en movimientos nuevos. Lo que tenía cargado se sigue viendo."); }
      pintar(); foco('[data-activar="' + d.activar + '"]');
    }
    else if (b.id === "nuevo-mov") { est.form = nuevoForm("2026-12-22", "", "", "caja"); est.error = est.mensaje = ""; pintar(); foco("#m-fecha"); }
    else if (b.id === "cerrar-form") { est.form = null; est.error = ""; pintar(); foco("#nuevo-mov"); }
    else if (b.getAttribute("href") === location.hash) { e.preventDefault(); irA(location.hash); }
  });
  document.addEventListener("toggle", function (e) { var m = e.target.dataset && e.target.dataset.mesAviso; if (m && e.target.isConnected) est.avisos[m] = e.target.open; }, true);
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.dataset.caja) { var c = t.dataset.caja.split("|"); D.CAJAS[+c[0]][+c[1]] = t.value; est.mensaje = "Guardado. Vale para las ventas que importes desde ahora."; est.error = ""; var id = t.id; pintar(); foco("#" + id); }
    else if (t.id === "m-fecha") { leerForm(); est.error = ""; pintar(); foco("#m-fecha"); }
    else if (t.id === "m-cuenta") { leerForm(); est.error = ""; pintar(); foco("#m-cuenta"); }
    else if ((t.id === "m-suc" || t.id === "e-suc") && $("#" + t.id[0] + "-caja-comun")) $("#" + t.id[0] + "-caja-comun").hidden = t.value !== "comun";
    else if (t.id === "m-debe" || t.id === "m-haber") $(t.id === "m-debe" ? "#m-haber2" : "#m-debe2").value = t.value;
  });
  function centavos(t) { var p = /^(\d{1,12})(?:,(\d{1,2}))?$/.exec(t.trim().replace(/\.(?=\d{3}(\D|$))/g, "")); return p ? +p[1] * 100 + +(p[2] || "").padEnd(2, "0") : t.trim() ? null : 0; }
  document.addEventListener("submit", function (e) {
    if (e.target.id === "dlg-form") return;
    e.preventDefault();
    var id = e.target.id, tipo = e.target.dataset.agregar;
    if (id === "filtros") {
      est.desde = $("#desde").value; est.hasta = $("#hasta").value; est.suc = $("#f-suc").value; est.turno = $("#f-turno").value;
      if (est.desde > est.hasta) { var x = est.desde; est.desde = est.hasta; est.hasta = x; }
      est.col = Math.max(0, meses().length - 1); pintar(); foco("#filtros button");
    } else if (id === "filtros-lista") { est.lista = { mes: $("#l-mes").value, ver: $("#l-ver").value }; est.mensaje = ""; if (est.form) leerForm(); pintar(); foco("#filtros-lista button"); }
    else if (id === "form-mov") {
      var f = leerForm(), dv = centavos(f.debe), h = centavos(f.haber), mes = mesDe(f.fecha.slice(0, 7));
      est.error = !mes ? "Elegí una fecha entre septiembre y diciembre de 2026: son los meses de esta maqueta." : mes.cerrado ? "" : !f.motivo.trim() ? "Falta el motivo." : !f.cuenta ? "Falta elegir la cuenta." : dv === null || h === null || !(dv || h) || (dv && h) ? "Escribí el importe en el debe o en el haber, por ejemplo 12.500,00." : f.suc === "comun" && !f.comun.trim() ? FALTA_COMUN : "";
      if (!est.error && !mes.cerrado) {
        var ingreso = f.cuenta[0] === "4", comun = f.suc === "comun", nuevo;
        D.MOVIMIENTOS.push(nuevo = { id: D.MOVIMIENTOS.length + 101, mes: mes.id, dia: +f.fecha.slice(8), cuenta: f.cuenta, concepto: f.motivo.trim(), suc: comun ? "" : f.suc, turno: f.turno, comun: comun ? f.comun.trim() : "", importe: (dv - h) * (ingreso ? -1 : 1) });
        est.lista = { mes: mes.id, ver: "" }; est.form = null; est.mensaje = "Guardado en " + mes.nombre + ": " + (comun ? "común a todos los locales" : "sucursal " + (C.avisos(D, mes.id).sinSucursal.indexOf(nuevo) >= 0 ? "sin asignar" : nomSuc(f.suc))) + ", turno " + nomTurno(f.turno) + ".";
      }
      pintar(); foco(est.error === FALTA_COMUN ? "#m-comun" : est.form ? "#m-motivo" : "#nuevo-mov");
    } else if (tipo) {
      var turno = tipo === "turno", l = turno ? D.TURNOS : D.SUCURSALES, n = $("#n-" + tipo).value.trim(), de = turno ? +$("#n-desde").value : undefined, a = turno ? +$("#n-hasta").value : undefined;
      est.error = problema(l, n, de, a); est.mensaje = "";
      if (!est.error) { l.push({ id: tipo + (l.length + 1), nombre: n, desde: de, hasta: a, activa: true }); est.mensaje = "Agregado: " + esc(n) + "."; }
      pintar(); if (est.error) $("#n-" + tipo).value = n; foco("#n-" + tipo);
    } else if ($("#mes")) { M.estado.mes = $("#mes").value; pintar(); $("#mes").focus(); }
  });
  function nuevoForm(f, cuenta, motivo, medio) { return { fecha: f, motivo: motivo, cuenta: cuenta, debe: "", haber: "", suc: "", turno: "", comun: "", medio: medio }; }

  // ---------- Estados por enlace directo ----------
  function irA(hash) {
    var h = hash.slice(1) || "inicio", nov = "2026-11", dic = "2026-12";
    var R = { "resultado": ["2026-09", nov, "", ""], "resultado-sucursal": [nov, nov, "centro", ""], "resultado-sucursal-meses": ["2026-09", nov, "centro", ""], "resultado-sucursal-turno": [nov, nov, "centro", "manana"], "sin-ventas": [dic, dic, "", ""], "sin-ventas-sucursal": [dic, dic, "centro", ""], "avisos": [nov, nov, "", ""] };
    if (dlg.open) dlg.close();
    M.abrirMenu(false); M.abrirSelector(false); nota(""); est.mensaje = est.error = "";
    if (R[h]) {
      M.estado.vista = "resultado"; est.desde = R[h][0]; est.hasta = R[h][1]; est.suc = R[h][2]; est.turno = R[h][3];
      est.abiertas = h === "resultado-sucursal-meses" ? { personal: 1, administrativos: 1 } : {}; est.avisos = h === "avisos" ? { "2026-11": 1 } : {}; est.col = meses().length - 1;
    } else if (["diario", "cargar", "cargar-mes-cerrado", "compra-comun", "corregir", "corregir-comun", "compras-comunes", "sin-sucursal", "mes-cerrado"].indexOf(h) >= 0) {
      M.estado.vista = "diario";
      if (!est.saltar) { est.form = null; est.lista = { mes: h.indexOf("mes-cerrado") >= 0 ? "2026-10" : nov, ver: h === "compras-comunes" ? h : h.indexOf("corregir") === 0 || h === "sin-sucursal" ? "sin-sucursal" : "" }; }
      if (h.indexOf("cargar") === 0) { est.form = nuevoForm(h === "cargar" ? "2026-11-27" : "2026-10-27", "5.3.15", "Arreglo de la cafetera", "caja"); est.form.debe = "38.500,00"; est.form.suc = "norte"; est.form.turno = "tarde"; }
      if (h === "compra-comun") { est.form = nuevoForm("2026-11-27", "5.1.01", "Compra de té por caja", "caja"); est.form.debe = "24.000,00"; est.form.suc = "comun"; est.form.comun = "Se compra junto para los dos locales"; }
    } else M.estado.vista = h === "sucursales" ? "sucursales" : "inicio";
    est.saltar = false; pintar(); window.scrollTo(0, 0);
    if (h.indexOf("corregir") === 0) { var x = C.avisos(D, nov).sinSucursal.filter(function (y) { return h === "corregir" || esCompra(y.cuenta); })[0] || D.MOVIMIENTOS.filter(function (y) { return y.mes === nov; })[0]; editarMov(x.id); if (h === "corregir-comun" && $("#e-caja-comun")) { $("#e-suc").value = "comun"; $("#e-caja-comun").hidden = false; $("#e-comun").focus(); } }
  }
  window.addEventListener("hashchange", function () { irA(location.hash); if (!dlg.open) $("#contenido").focus({ preventScroll: true }); });
  M.tema(/[?&]tema=oscuro/.test(location.search) ? "dark" : "light");
  irA(location.hash);
})();
