// Reparto y subtotales de la maqueta (#238). Solo para que los números dibujados cierren: no es el motor de la app.
(function (raiz) {
  "use strict";
  var VENTAS = ["4.1.01", "4.1.02"], BASE = VENTAS.concat("4.1.03");
  // Lo que sigue a la venta no debería ser común: si llega sin sucursal, se avisa. No avisa si es una compra
  // marcada como común con su motivo, ni si hay un solo local.
  var DE_SUCURSAL = ["salon", "delivery", "descuentos", "comisiones", "mercaderia"];

  // Reparte centavos enteros por mayor resto; a igual resto, por orden de la lista.
  function repartir(importe, pesos) {
    var signo = importe < 0 ? -1n : 1n, abs = BigInt(importe) * signo;
    var total = pesos.reduce(function (a, p) { return a + BigInt(p); }, 0n);
    var partes = pesos.map(function (p, i) { return { i: i, q: abs * BigInt(p) / total, resto: abs * BigInt(p) % total }; });
    var sobra = abs - partes.reduce(function (a, p) { return a + p.q; }, 0n);
    partes.slice().sort(function (a, b) { return a.resto === b.resto ? a.i - b.i : a.resto > b.resto ? -1 : 1; })
      .slice(0, Number(sobra)).forEach(function (p) { p.q += 1n; });
    return partes.map(function (p) { return Number(p.q * signo); });
  }

  // Devuelve cada cuenta del mes partida en celdas sucursal × turno.
  function partirMes(datos, mes) {
    var grupos = {}, base = {}, ventasMes = 0;
    datos.MOVIMIENTOS.forEach(function (x) {
      if (x.mes !== mes) return;
      var k = [x.cuenta, x.suc, x.turno].join("|");
      grupos[k] = grupos[k] || { cuenta: x.cuenta, suc: x.suc, turno: x.turno, importe: 0 };
      grupos[k].importe += x.importe;
      if (BASE.indexOf(x.cuenta) < 0) return;
      var v = x.cuenta === "4.1.03" ? -x.importe : x.importe;
      ventasMes += v;
      if (x.suc) { var celda = x.suc + "|" + (x.turno || "sin"); base[celda] = (base[celda] || 0) + v; }
    });
    var turnos = datos.TURNOS.map(function (t) { return t.id; }).concat("sin"), celdas = [];
    datos.SUCURSALES.forEach(function (s) { turnos.forEach(function (t) { celdas.push({ suc: s.id, turno: t, base: Math.max(0, base[s.id + "|" + t] || 0) }); }); });

    var partes = Object.keys(grupos).map(function (k) {
      var g = grupos[k], venta = BASE.indexOf(g.cuenta) >= 0, turno = g.turno || (venta && g.suc ? "sin" : ""), reparto, parejo = false;
      if (g.suc && turno) reparto = [{ suc: g.suc, turno: turno, importe: g.importe }];
      else {
        var abarca = celdas.filter(function (c) { return (!g.suc || c.suc === g.suc) && (!turno || c.turno === turno); });
        var conVentas = abarca.filter(function (c) { return c.base > 0; });
        if (conVentas.length) {
          var q = repartir(g.importe, conVentas.map(function (c) { return c.base; }));
          reparto = conVentas.map(function (c, i) { return { suc: c.suc, turno: c.turno, importe: q[i] }; });
        } else {
          // Sin ventas: partes iguales entre sucursales y, dentro de cada una, entre turnos.
          parejo = true; reparto = [];
          var ss = g.suc ? [g.suc] : datos.SUCURSALES.filter(function (s) { return s.activa; }).map(function (s) { return s.id; });
          var tt = turno ? [turno] : datos.TURNOS.filter(function (t) { return t.activa; }).map(function (t) { return t.id; });
          repartir(g.importe, ss.map(function () { return 1; })).forEach(function (parte, i) {
            repartir(parte, tt.map(function () { return 1; })).forEach(function (x, j) { reparto.push({ suc: ss[i], turno: tt[j], importe: x }); });
          });
        }
      }
      return { cuenta: g.cuenta, renglon: datos.CUENTAS[g.cuenta][1], suc: g.suc, turno: turno, importe: g.importe, parejo: parejo, reparto: reparto };
    });
    return { partes: partes, base: celdas, ventas: ventasMes };
  }

  // filtro: { suc, turno }, vacío = Total. Los importes salen con el signo con que afectan al resultado.
  function estado(datos, meses, filtro) {
    var signo = {}, cuentas = {}, renglones = {}, comunes = [];
    datos.ESTRUCTURA.forEach(function (e) { if (e.r) { signo[e.r] = e.signo; renglones[e.r] = { propio: 0, repartido: 0, total: 0 }; } });
    meses.forEach(function (mes) {
      partirMes(datos, mes).partes.forEach(function (p) {
        var s = signo[p.renglon], suma = 0, dentro = false;
        p.reparto.forEach(function (c) { if ((!filtro.suc || c.suc === filtro.suc) && (!filtro.turno || c.turno === filtro.turno)) { suma += c.importe; dentro = true; } });
        if (!dentro) return;
        var propio = (!filtro.suc || p.suc === filtro.suc) && (!filtro.turno || p.turno === filtro.turno);
        var cta = cuentas[p.cuenta] = cuentas[p.cuenta] || { cuenta: p.cuenta, renglon: p.renglon, propio: 0, repartido: 0, total: 0 };
        [cta, renglones[p.renglon]].forEach(function (x) { x[propio ? "propio" : "repartido"] += s * suma; x.total += s * suma; });
        if (!propio) comunes.push({ mes: mes, cuenta: p.cuenta, suc: p.suc, turno: p.turno, importe: s * p.importe, parte: s * suma, parejo: p.parejo });
      });
    });
    var acum = { propio: 0, repartido: 0, total: 0 }, sub = {};
    datos.ESTRUCTURA.forEach(function (e) {
      if (e.r) Object.keys(acum).forEach(function (k) { acum[k] += renglones[e.r][k]; });
      if (e.sub) sub[e.sub] = { propio: acum.propio, repartido: acum.repartido, total: acum.total };
    });
    return { renglones: renglones, sub: sub, cuentas: Object.keys(cuentas).sort().map(function (k) { return cuentas[k]; }), comunes: comunes };
  }

  function avisos(datos, mes) {
    var del = datos.MOVIMIENTOS.filter(function (x) { return x.mes === mes; }), total = function (f) { return del.filter(f).reduce(function (a, x) { return a + x.importe; }, 0); };
    var ventas = total(function (x) { return VENTAS.indexOf(x.cuenta) >= 0; });
    var varios = datos.SUCURSALES.filter(function (s) { return s.activa; }).length > 1;
    var sinSuc = del.filter(function (x) { return varios && !x.suc && !x.comun && DE_SUCURSAL.indexOf(datos.CUENTAS[x.cuenta][1]) >= 0; });
    return {
      sinVentas: ventas <= 0 && del.length > 0,
      faltanCargas: total(function (x) { return x.cuenta === "5.2.01"; }) > 0 && total(function (x) { return x.cuenta === "5.2.02"; }) === 0,
      ventas: ventas, sinTurno: total(function (x) { return VENTAS.indexOf(x.cuenta) >= 0 && !x.turno; }),
      sinSucursal: sinSuc, comunes: del.filter(function (x) { return x.comun; })
    };
  }
  var api = { repartir: repartir, partirMes: partirMes, estado: estado, avisos: avisos, esVenta: function (c) { return BASE.indexOf(c) >= 0; }, DE_SUCURSAL: DE_SUCURSAL };
  raiz.CALCULO = api;
})(globalThis);
