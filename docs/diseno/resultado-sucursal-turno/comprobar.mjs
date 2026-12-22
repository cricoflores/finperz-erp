// Comprueba que los números de la maqueta cierran. Uso: node comprobar.mjs
// Rehace las cuentas por su lado desde los movimientos: de calculo.js solo toma lo que se compara.
import "./datos.js";
import "./calculo.js";
const D = globalThis.DATOS, C = globalThis.CALCULO;
let hechas = 0; const fallas = [];
const igual = (que, a, b) => { hechas++; if (a !== b) fallas.push(`${que}: ${a} ≠ ${b}`); };
const cerca = (que, a, b, tope) => { hechas++; if (Math.abs(a - b) > tope) fallas.push(`${que}: ${a} lejos de ${b}`); };
const suma = (l) => l.reduce((a, x) => a + x, 0);

// Ejemplo del Experto (ficha #238) y casos límite del reparto.
igual("20.000 con pesos 2 y 1", C.repartir(2000000, [2, 1]).join(), "1333333,666667");
igual("un centavo entre tres", C.repartir(1, [1, 1, 1]).join(), "1,0,0");
igual("importe negativo", C.repartir(-100, [1, 1, 1]).join(), "-34,-33,-33");
igual("cero", suma(C.repartir(0, [3, 7])), 0);

const renglones = D.ESTRUCTURA.filter((e) => e.r), sucs = D.SUCURSALES.map((s) => s.id), turnos = [...D.TURNOS.map((t) => t.id), "sin"];
const VENTA = ["4.1.01", "4.1.02", "4.1.03"], efecto = (x) => renglones.find((e) => e.r === D.CUENTAS[x.cuenta][1]).signo * x.importe;
const periodos = [...D.MESES.map((m) => [m.id]), ["2026-09", "2026-10", "2026-11"], D.MESES.map((m) => m.id)];

for (const p of periodos) {
  const movs = D.MOVIMIENTOS.filter((x) => p.includes(x.mes)), E = (suc, turno) => C.estado(D, p, { suc, turno });
  const todo = E("", ""), S = sucs.map((s) => E(s, "")), T = turnos.map((t) => E("", t)), celdas = sucs.map((s) => turnos.map((t) => E(s, t)));
  for (const e of renglones) {
    const v = (x) => x.renglones[e.r].total, n = `${p} ${e.r}`;
    igual(`${n}: total contra movimientos`, v(todo), suma(movs.filter((x) => D.CUENTAS[x.cuenta][1] === e.r).map(efecto)));
    igual(`${n}: sucursales`, suma(S.map(v)), v(todo));
    igual(`${n}: turnos`, suma(T.map(v)), v(todo));
    sucs.forEach((s, i) => igual(`${n}: turnos de ${s}`, suma(celdas[i].map(v)), v(S[i])));
    turnos.forEach((t, j) => igual(`${n}: sucursales en ${t}`, suma(celdas.map((f) => v(f[j]))), v(T[j])));
  }
  for (const [nombre, x, suc, turno] of [["total", todo, "", ""], ...S.map((x, i) => [sucs[i], x, sucs[i], ""]), ...T.map((x, j) => [turnos[j], x, "", turnos[j]]), ...celdas.flatMap((f, i) => f.map((x, j) => [`${sucs[i]} ${turnos[j]}`, x, sucs[i], turnos[j]]))]) {
    const n = `${p} ${nombre}`;
    let corrido = 0;
    for (const e of D.ESTRUCTURA) {
      if (e.r) { const r = x.renglones[e.r]; corrido += r.total; igual(`${n} ${e.r}: propio + común`, r.propio + r.repartido, r.total); igual(`${n} ${e.r}: cuentas`, suma(x.cuentas.filter((c) => c.renglon === e.r).map((c) => c.total)), r.total); }
      if (e.sub) igual(`${n} subtotal ${e.sub}`, x.sub[e.sub].total, corrido);
    }
    igual(`${n}: detalle de lo común`, suma(x.comunes.map((c) => c.parte)), x.sub.F.repartido);
    const turnoDe = (m) => m.turno || (VENTA.includes(m.cuenta) && m.suc ? "sin" : "");
    igual(`${n}: lo propio`, x.sub.F.propio, suma(movs.filter((m) => (!suc || m.suc === suc) && (!turno || turnoDe(m) === turno)).map(efecto)));
  }
}

// Reparto: con ventas sigue la participación; sin ventas, partes iguales entre las sucursales activas.
for (const m of D.MESES) {
  const del = D.MOVIMIENTOS.filter((x) => x.mes === m.id), neta = (s) => suma(del.filter((x) => VENTA.includes(x.cuenta) && (s ? x.suc === s : x.suc)).map((x) => (x.cuenta === "4.1.03" ? -1 : 1) * x.importe));
  const comunes = {}; del.filter((x) => !x.suc && !x.turno).forEach((x) => { comunes[x.cuenta] = (comunes[x.cuenta] || 0) + efecto(x); });
  for (const s of D.SUCURSALES) for (const cta of Object.keys(comunes)) {
    const parte = suma(C.estado(D, [m.id], { suc: s.id, turno: "" }).comunes.filter((c) => c.cuenta === cta && !c.suc && !c.turno).map((c) => c.parte));
    const activas = D.SUCURSALES.filter((x) => x.activa).length;
    // Cada celda redondea a lo sumo un centavo.
    cerca(`${m.id} ${cta} en ${s.id}`, parte, neta("") ? comunes[cta] * neta(s.id) / neta("") : s.activa ? comunes[cta] / activas : 0, 3);
  }
}
// Los medios de pago del Inicio suman las ventas del mes, y las propinas no entran en A a F.
for (const m of D.MESES) {
  const p = D.PROPINAS[m.id];
  if (D.MEDIOS[m.id]) igual(`${m.id}: medios de pago contra ventas`, suma(D.MEDIOS[m.id].map((x) => x[1])), suma(D.MOVIMIENTOS.filter((x) => x.mes === m.id && ["4.1.01", "4.1.02"].includes(x.cuenta)).map((x) => x.importe)));
  igual(`${m.id}: propinas repartidas hasta lo cobrado`, p.repartidas <= p.cobradas, true);
}
igual("las propinas no están en ningún renglón", Object.values(D.CUENTAS).some((c) => /propina/i.test(c[0])), false);
// Viáticos y movilidad está en Administrativos y tiene importe en los meses con ventas.
igual("5.3.13 en Administrativos", D.CUENTAS["5.3.13"].join(), "Viáticos y movilidad,administrativos");
for (const m of D.MESES.slice(0, 3)) igual(`${m.id}: 5.3.13 cargada`, D.MOVIMIENTOS.filter((x) => x.mes === m.id && x.cuenta === "5.3.13").length, 1);
// Compra común a propósito: deja de dar aviso y no cambia ningún importe. Con un solo local no se pide sucursal.
const nov = "2026-11", foto = () => JSON.stringify(["", ...sucs].flatMap((suc) => ["", ...turnos].map((turno) => C.estado(D, [nov], { suc, turno }).sub)));
const antes = foto(), sinAsignar = C.avisos(D, nov).sinSucursal, compra = sinAsignar.find((x) => x.cuenta === "5.1.01");
igual("toda marca de común es de una compra sin sucursal", D.MOVIMIENTOS.filter((x) => x.comun).every((x) => x.cuenta === "5.1.01" && !x.suc), true);
igual("compras comunes de noviembre", C.avisos(D, nov).comunes.length, 1);
compra.comun = "Prueba";
igual("marcarla saca su aviso", C.avisos(D, nov).sinSucursal.length, sinAsignar.length - 1);
igual("marcarla suma al contador", C.avisos(D, nov).comunes.length, 2);
igual("marcarla no cambia el resultado", foto(), antes);
compra.comun = "";
D.SUCURSALES[1].activa = false;
igual("con un solo local no falta asignar", C.avisos(D, nov).sinSucursal.length, 0);
D.SUCURSALES[1].activa = true;
if (fallas.length) { console.error(fallas.slice(0, 20).join("\n")); console.error(`${fallas.length} fallas en ${hechas} comprobaciones.`); process.exit(1); }
console.log(`${hechas} comprobaciones, todas cierran.`);
