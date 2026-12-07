// Mapa general de finperz (fase 2). Tema claro/oscuro, íconos de trazo y transición entre páginas.
// Misma base que las maquetas de R1. Todos los datos son inventados. Nada sale de este navegador.
(function () {
  // ---- Íconos de trazo (1.6px, currentColor). Se usan con <svg class="ico"><use href="#i-nombre"/></svg> ----
  var ICONOS = {
    tablero: '<rect x="3" y="3" width="7" height="8" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="15" width="7" height="6" rx="1.5"/>',
    importar: '<path d="M12 3v11"/><path d="M7.5 9.5L12 14l4.5-4.5"/><path d="M4 15v3.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V15"/>',
    bandeja: '<path d="M3 13l2.6-7.2A2 2 0 0 1 7.5 4.5h9a2 2 0 0 1 1.9 1.3L21 13v5.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>',
    libro: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M8.5 8h7M8.5 11.5h5"/>',
    config: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    personas: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4"/><path d="M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
    asistente: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-5 4v-4.2A2.5 2.5 0 0 1 4 13.5z"/><path d="M8.5 9.5h.01M12 9.5h.01M15.5 9.5h.01"/>',
    casa: '<path d="M3.5 11L12 4l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5.5h4V20"/>',
    negocio: '<path d="M3.5 9.5L5 4h14l1.5 5.5"/><path d="M3.5 9.5a2.8 2.8 0 0 0 5.6 0 2.8 2.8 0 0 0 5.8 0 2.8 2.8 0 0 0 5.6 0"/><path d="M5 12.5V20h14v-7.5"/><path d="M10 20v-4.5h4V20"/>',
    compartido: '<circle cx="8" cy="9" r="3"/><path d="M3 19a5 5 0 0 1 10 0"/><path d="M15 8h6M18 5v6"/>',
    candado: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    ok: '<circle cx="12" cy="12" r="9"/><path d="M7.8 12.3l2.8 2.8 5.6-5.9"/>',
    aviso: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5"/><path d="M12 17.3h.01"/>',
    espera: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
    futuro: '<circle cx="12" cy="12" r="9" stroke-dasharray="2.5 3"/>',
    estudio: '<rect x="3" y="7.5" width="18" height="12.5" rx="2"/><path d="M9 7.5V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5v2"/><path d="M3 13h18"/><path d="M11 13v2h2v-2"/>',
    calendario: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    inicio: '<path d="M3 12.5h4l2.5-6.5 5 13 2.5-6.5H21"/>',
    informe: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9.5 17.5v-3M12.5 17.5v-6M15.5 17.5v-4.5"/>',
    mas: '<path d="M12 5v14M5 12h14"/>',
    cruz: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    izq: '<path d="M14.5 6l-6 6 6 6"/>',
    der: '<path d="M9.5 6l6 6-6 6"/>',
    enviar: '<path d="M4 12h15"/><path d="M13 6l6 6-6 6"/>',
    ventas: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/>',
    compras: '<path d="M3 4h2.5l2.2 11h10.6l2-8H6.6"/><circle cx="9.5" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
    stock: '<path d="M12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z"/><path d="M3.5 7.5L12 12l8.5-4.5"/><path d="M12 12v9"/>',
    receta: '<path d="M7 3h10a2 2 0 0 1 2 2v16l-3-1.8-3 1.8-3-1.8L7 21z" transform="translate(-1 0)"/><path d="M9.5 8h6M9.5 11.5h6M9.5 15h3"/>',
    copiar: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    ojo: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
    cafe: '<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3.5c0 1.5 1 1.5 1 3M12 3.5c0 1.5 1 1.5 1 3"/>',
    codigo: '<path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5"/>',
    camara: '<path d="M3.5 8.5A2 2 0 0 1 5.5 6.5h2l1.5-2.5h6l1.5 2.5h2a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.8"/>',
    consultorio: '<path d="M5 20V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5V20"/><path d="M3 20h18"/><path d="M12 8v5M9.5 10.5h5"/>',
    pesa: '<path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/>',
    fabrica: '<path d="M3 20V10l5 3V10l5 3V10l5 3V4h3v16z"/><path d="M7 17h2M12 17h2"/>',
    factura: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/>',
    tarjeta: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>',
    billetera: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><path d="M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-3"/><path d="M4 7.5A1.5 1.5 0 0 0 5.5 9H19a1 1 0 0 1 1 1v3"/><path d="M20 13h-3.5a1.5 1.5 0 0 0 0 3H20z"/>',
    semaforo: '<rect x="8" y="2.5" width="8" height="19" rx="3"/><circle cx="12" cy="7" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="17" r="1.5"/>',
    tesoreria: '<rect x="3" y="6.5" width="18" height="13" rx="2"/><path d="M3 10.5h18"/><path d="M16 15h2"/><path d="M6 6.5l9-3 1.5 3"/>',
    prestamo: '<circle cx="12" cy="12" r="9"/><path d="M9 15l6-6"/><circle cx="9.3" cy="9.3" r="1.1"/><circle cx="14.7" cy="14.7" r="1.1"/>',
    cuenta: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/><path d="M15 16h1"/>',
    presupuesto: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M7.5 15l4-4.5 3 2.5 5-6" stroke-dasharray="2.2 2.2"/><path d="M7.5 17l4-3 3 1.5 5-4"/>'
  };
  function sprite() {
    var s = '<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">';
    for (var k in ICONOS) s += '<symbol id="i-' + k + '" viewBox="0 0 24 24">' + ICONOS[k] + '</symbol>';
    // El "tipito" del agente (Auxiliar IA): avatar simple, con los colores del tema.
    s += '<symbol id="tipito" viewBox="0 0 48 48">' +
      '<circle cx="24" cy="24" r="23" style="fill:var(--piedra);stroke:var(--line);stroke-width:1"/>' +
      '<path d="M11.5 41.5C13 35 17.8 31.5 24 31.5s11 3.5 12.5 10A22.5 22.5 0 0 1 11.5 41.5z" style="fill:var(--ink)"/>' +
      '<path d="M24 9.5V6" style="fill:none;stroke:var(--ink);stroke-width:1.6;stroke-linecap:round"/>' +
      '<circle cx="24" cy="5" r="2.4" style="fill:var(--fuego)"/>' +
      '<rect x="13.5" y="9.5" width="21" height="18.5" rx="7" style="fill:var(--piedra-raised);stroke:var(--ink);stroke-width:1.6"/>' +
      '<circle cx="19.8" cy="17.5" r="1.9" style="fill:var(--ink)"/><circle cx="28.2" cy="17.5" r="1.9" style="fill:var(--ink)"/>' +
      '<path d="M20.6 22.2q3.4 2.6 6.8 0" style="fill:none;stroke:var(--ink);stroke-width:1.6;stroke-linecap:round"/>' +
      '</symbol>';
    document.body.insertAdjacentHTML("afterbegin", s + "</svg>");
  }

  // ---- Tema claro / oscuro (igual que R1): muestra el ícono del modo al que se cambia ----
  var SOL = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  var LUNA = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';
  try { var g = localStorage.getItem("finperz-tema"); if (g) document.documentElement.setAttribute("data-theme", g); } catch (e) {}
  function temaActual() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t;
    return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function tema() {
    var btn = document.querySelector(".tema");
    if (!btn) return;
    function pintar() {
      var oscuro = temaActual() === "dark";
      btn.innerHTML = oscuro ? SOL : LUNA;
      btn.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
      btn.setAttribute("title", oscuro ? "Modo claro" : "Modo oscuro");
    }
    btn.addEventListener("click", function () {
      var nuevo = temaActual() === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", nuevo);
      try { localStorage.setItem("finperz-tema", nuevo); } catch (e) {}
      pintar();
    });
    pintar();
  }

  // ---- Transición al cambiar de página (se apaga con prefers-reduced-motion) ----
  var quieto = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[href$='.html']");
    if (!a || quieto || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    document.body.classList.add("saliendo");
    setTimeout(function () { location.href = a.href; }, 160);
  });
  window.addEventListener("pageshow", function () { document.body.classList.remove("saliendo"); });

  document.addEventListener("DOMContentLoaded", function () { sprite(); tema(); });
})();
