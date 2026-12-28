// Maqueta · Confirmar juntos los que coinciden con una regla (#481) · finperz.
// Todo es inventado y vive en memoria: no guarda, no confirma y no usa internet.
(function () {
  'use strict';

  const $ = (selector, raiz = document) => raiz.querySelector(selector);
  const $$ = (selector, raiz = document) => [...raiz.querySelectorAll(selector)];

  // Íconos y orden de apps/web/app/menu-lateral.tsx y menu-catalogo.ts.
  const ICONOS = {
    inicio: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    bandeja: '<path d="M4 5.5h16v13H4z"/><path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20"/>',
    resumen: '<rect x="4" y="4.5" width="16" height="15" rx="2"/><path d="M8 9h8M8 12.5h8M8 16h5"/>',
    tenencias: '<path d="M12 4 3.5 8.5 12 13l8.5-4.5z"/><path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>',
    compras: '<path d="M4 7.5h16M4 7.5l2 12h12l2-12M9 11v4M15 11v4M8 7.5 9.5 4h5L16 7.5"/>',
    arqueo: '<rect x="3.5" y="6" width="17" height="12" rx="2"/><path d="M3.5 10h17M7 14.5h4"/><circle cx="16" cy="14.3" r="1.2"/>',
    varios: '<circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/>',
    ventas: '<path d="M6 4.5h12v15l-3-2-3 2-3-2-3 2z"/><path d="M9 9h6M9 12.5h6"/>',
    productos: '<path d="M4 8 12 4l8 4v8.5L12 20.5l-8-4z"/><path d="m4 8 8 4 8-4M12 12v8.5"/>',
    movimientos: '<path d="M4 8h14M15 5l3 3-3 3M20 16H6M9 13l-3 3 3 3"/>',
    mayor: '<path d="M5 4.5h11a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z"/><path d="M5 16.5h13M9 8.5h6M9 12h4"/>',
    resultado: '<path d="M4 19.5h16"/><path d="M7 16v-5M12 16V7M17 16v-8"/>',
    cierre: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M9 14.5l2 2 4-4"/>',
    importar: '<path d="M12 15V4M8.5 7.5 12 4l3.5 3.5"/><path d="M5 14v4.5h14V14"/>',
    banco: '<path d="M3.5 9.5h17M5 9.5 12 5l7 4.5M6.5 9.5v7M10 9.5v7M14 9.5v7M17.5 9.5v7M4.5 19h15"/>',
    ia: '<path d="M11 5.5 12.8 10.7 18 12.5 12.8 14.3 11 19.5 9.2 14.3 4 12.5 9.2 10.7zM18.5 4v4M16.5 6h4"/>',
    agentes: '<rect x="4.5" y="8" width="15" height="11" rx="2"/><path d="M12 8V4.5M9 12.5v1.5M15 12.5v1.5M2.5 12v3M21.5 12v3"/>',
    medios: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M3.5 10h17M7 14.5h4"/>',
    cuentas: '<path d="M4 6.5h16M8 12h12M12 17.5h8"/><path d="M4.7 12h.6M8.7 17.5h.6"/>',
    sucursales: '<path d="M4 10v9.5h16V10M3 10l2-5.5h14L21 10z"/><path d="M9.5 19.5V14h5v5.5"/>',
    ajustar: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2"/><circle cx="9" cy="16.5" r="2"/>',
    propinas: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.2v9.6M14.5 9.4c-.8-.8-4.7-1.1-4.7 1 0 2.2 4.8 1 4.8 3.1 0 2.1-4.1 1.9-4.9.8"/>',
  };
  const PROX = { proximo: true };
  // [etiqueta, ícono, extra]
  const MENU = [
    { nodos: [['Inicio', 'inicio', { ir: 0 }], ['Bandeja', 'bandeja', { ir: 1 }]] },
    { titulo: 'Mapa de movimientos', nodos: [['El resumen con los movimientos posibles', 'resumen', PROX]] },
    { titulo: 'Finanzas', nodos: [
      ['Mis tenencias', 'tenencias', { hijos: ['Cajas', 'Bancos', 'Plataformas de cobro', 'Plataformas de venta', 'Deliverys', 'Cheques propios', 'Cheques de terceros'] }],
      ['Compras', 'compras', PROX], ['Arqueos de caja', 'arqueo'], ['Movimientos financieros varios', 'varios', PROX]] },
    { titulo: 'Ventas', nodos: [['Punto de venta (POS)', 'ventas', PROX]] },
    { titulo: 'Productos', nodos: [['Mis productos', 'productos', { hijos: ['De reventa', 'De fabricación propia'] }]] },
    { titulo: 'Contabilidad y reportes', nodos: [['Libro diario', 'movimientos'], ['Libro mayor', 'mayor'], ['Resultado', 'resultado'], ['Cierre del mes', 'cierre']] },
    { titulo: 'Importadores', desc: 'Subir un archivo a mano', nodos: [
      ['Puntos de venta', 'importar', { hijos: ['Fudo'], listos: true }], ['Movimientos desde planilla', 'importar'], ['Bancos', 'banco', PROX]] },
    { titulo: 'Conectores', desc: 'Conexiones automáticas con clave', aviso: 'Todavía sin conexiones automáticas · llega en R2', nodos: [['Inteligencia artificial', 'ia', PROX]] },
    { nodos: [['Agentes', 'agentes', PROX]] },
    { titulo: 'Configuración', nodos: [
      ['Configuración de Fudo', 'medios'], ['Propinas', 'propinas'], ['Plan de cuentas', 'cuentas'], ['Sucursales y turnos', 'sucursales'],
      ['Inicio del libro', 'cierre'], ['Personalizar menú', 'ajustar']] },
  ];


  const CMV = '5.1.01 Costo de mercadería vendida';
  const GASTOS_VARIOS = '5.3.07 Gastos varios';
  const EFECTIVO = 'Efectivo';
  const MP = 'Mercado Pago';

  // Los importes van en centavos enteros. [día, comentario, centavos, cuenta de dinero]
  const TEXTOS_HIELO = ['Hielo en bolsa, 4 kg', 'Bolsas de hielo', 'Hielo picado', 'Hielo para la barra', 'Hielo y limones', 'Hielo en bolsa, 2 kg', 'Hielo, faltó el pedido', 'Hielo en cubos'];
  const IMPORTES_HIELO = [720000, 1440000, 890000, 960000, 1635000, 410000, 1200000, 680000];
  const hielo = Array.from({ length: 48 }, (_, i) => ({
    id: `hielo-${i}`,
    // De a dos por día desde el 25/12; los dos últimos son de noviembre.
    fecha: i < 46 ? `${String(25 - Math.floor(i / 2)).padStart(2, '0')}/12/2026` : `${76 - i}/11/2026`,
    texto: TEXTOS_HIELO[(i * 3) % 8], importe: IMPORTES_HIELO[(i * 3) % 8] + (i % 5) * 35000,
    dinero: i % 6 === 4 ? MP : EFECTIVO, antes: i % 3 === 1 ? null : GASTOS_VARIOS,
  }));
  const NUEVO = { id: 'hielo-nuevo', fecha: '26/12/2026', texto: 'Hielo en bolsa, 4 kg', importe: 985000, dinero: EFECTIVO };
  const serie = (clave, cantidad, textos, base, dinero) => Array.from({ length: cantidad }, (_, i) => ({
    id: `${clave}-${i}`, fecha: `${String(24 - i).padStart(2, '0')}/12/2026`, texto: textos[i % textos.length], importe: base + (i % 4) * 125000, dinero,
  }));
  const TANDA = 50; // lo que la Bandeja muestra por página
  const VERDURAS = ['Verdulería, tomate y lechuga', 'Verdulería, limones', 'Verdulería, palta', 'Verdulería, fruta para jugos'];
  const verduleria = Array.from({ length: 120 }, (_, i) => ({
    id: `verdu-${i}`, fecha: `${String(24 - Math.floor(i / 5)).padStart(2, '0')}/12/2026`, texto: VERDURAS[i % 4], importe: 640000 + (i % 7) * 85000, dinero: i % 6 === 4 ? MP : EFECTIVO,
  }));
  const ENVASES = 'El comentario contiene «envases»';
  // «solo»: el grupo existe nada más que en esa variante.
  const GRUPOS = [
    { clave: 'verdu', solo: 11, regla: 'El comentario contiene «verdulería»', cuenta: CMV, salida: true, items: verduleria },
    { clave: 'envases-sale', solo: 12, regla: `${ENVASES} · Salidas`, cuenta: GASTOS_VARIOS, salida: true, items: serie('envases-sale', 6, ['Envases, seña al proveedor'], 450000, EFECTIVO) },
    { clave: 'envases-entra', solo: 12, regla: `${ENVASES} · Entradas`, cuenta: GASTOS_VARIOS, salida: false, items: serie('envases-entra', 4, ['Envases devueltos'], 300000, EFECTIVO) },
    { clave: 'hielo', regla: 'El comentario contiene «hielo»', cuenta: CMV, salida: true, items: hielo },
    { clave: 'pan', regla: 'El proveedor es «Panificadora Ejemplo»', cuenta: 'Compras - Panificados', salida: true, items: serie('pan', 14, ['Medialunas', 'Pan de miga', 'Facturas surtidas'], 1850000, EFECTIVO) },
    { clave: 'aceite', regla: 'El comentario contiene «aceite usado»', cuenta: '4.2.01 Otros ingresos', salida: false, items: serie('aceite', 9, ['Venta de aceite usado'], 300000, EFECTIVO) },
  ];
  // [fecha, comentario, centavos, cuenta, nota]
  const SUELTOS = {
    origen: ['26/12/2026', 'Hielo barra, 2 bolsas', 960000, GASTOS_VARIOS],
    mano: ['16/12/2026', 'Hielo para la degustación', 1870000, '5.3.09 Publicidad y promociones', 'Corregido a mano: no entra en el grupo.'],
    afilado: ['16/12/2026', 'Afilado de cuchillos', 2200000, '5.3.04 Mantenimiento y limpieza'],
    flores: ['15/12/2026', 'Flores del salón', 1430000, null],
  };
  const OTROS_SUELTOS = 8; // 2 corregidos a mano y 6 sin regla

  const NOTAS = {
    0: 'El recorrido arranca acá. Entrá a la Bandeja.',
    1: 'Dos grupos de reglas de antes y los sueltos. Para seguir, usá «Enseñar una regla» en el primero de los sueltos.',
    2: 'Esta pantalla ya existe. Con el sí cambian de cuenta; todavía no se confirma nada.',
    3: 'El grupo nuevo ya viene abierto debajo del resultado: falta un solo clic.',
    4: 'El mismo grupo, abierto otro día desde la Bandeja. Vienen todos marcados.',
    5: 'Dos sin marcar: cambian la cantidad y el total de abajo. Podés tildar y destildar.',
    6: 'Los confirmados salen de la Bandeja. Lo demás sigue como estaba.',
    7: 'Van aparte y no frenan a los otros 45. La sucursal o el turno se piden solo si el negocio tiene dos o más activos.',
    8: 'Entró uno mientras decidías. No se confirmó nada: viene marcado como «Nuevo» y hay que volver a confirmar.',
    9: 'Todo o nada: si falla, no queda ninguno a medio confirmar.',
    10: 'Quien no puede confirmar ve lo mismo, sin tildes ni botones.',
    11: 'Variante: un grupo de 120. Se confirma de a 50, siempre lo que está a la vista.',
    12: 'Variante: una regla que sirve para salidas y entradas. Son dos grupos, cada uno con su total.',
  };

  let estado = 0;
  let mundo; // lo que hay en la Bandeja y lo que está elegido
  const DOS_DESTILDADOS = ['hielo-2', 'hielo-5'];

  function preparar(n) {
    mundo = { regla: n >= 3, variante: n > 10 ? n : null, abierto: n === 11 ? 'verdu' : [3, 4, 5, 7, 8, 9, 10].includes(n) ? 'hielo' : null, vistos: new Set(), afuera: new Set(), destildados: new Set(n === 5 ? DOS_DESTILDADOS : []), trabados: new Map(), hecho: null };
    if (n === 7) {
      const cerrado = 'El período 11/2026 está cerrado. Para corregir, registrá una reversa en un mes abierto.'; // el mismo aviso que da hoy la Bandeja
      mundo.trabados = new Map([['hielo-9', 'Falta elegir la sucursal.'], ['hielo-46', cerrado], ['hielo-47', cerrado]]);
    }
    mundo.nuevo = n === 8;
    if (n === 6) confirmar('hielo');
  }

  const pesos = (centavos, salida) => `${salida ? '−' : '+'} $ ${String(Math.trunc(centavos / 100)).replace(/\B(?=(\d{3})+$)/g, '.')},${String(centavos % 100).padStart(2, '0')}`;
  const monto = (centavos, salida) => `<span class="monto${salida ? ' bandeja-egreso' : ''}">${pesos(centavos, salida)}</span>`;
  const sumar = (items) => items.reduce((total, x) => total + x.importe, 0);
  const contar = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  const quedan = (g) => ((g.clave === 'hielo' && !mundo.regla) || (g.solo && g.solo !== mundo.variante) ? [] : [...(mundo.nuevo && g.clave === 'hielo' ? [NUEVO] : []), ...g.items].filter((x) => !mundo.afuera.has(x.id)));
  const listos = (g) => quedan(g).filter((x) => !mundo.trabados.has(x.id));
  // Lo que se ve: hasta 50. Los destildados de una tanda anterior pasan al final.
  const tanda = (g) => [...listos(g).filter((x) => !mundo.vistos.has(x.id)), ...listos(g).filter((x) => mundo.vistos.has(x.id))].slice(0, TANDA);
  const marcados = (g) => tanda(g).filter((x) => !mundo.destildados.has(x.id));
  const cuantos = () => {
    const enGrupo = GRUPOS.reduce((n, g) => n + quedan(g).length, 0);
    const sueltos = OTROS_SUELTOS + (mundo.regla ? 0 : 48 + (estado === 2 ? 0 : 1));
    return { enGrupo, sueltos, total: enGrupo + sueltos };
  };

  function confirmar(clave) {
    const g = GRUPOS.find((x) => x.clave === clave);
    const van = marcados(g);
    const vistos = tanda(g);
    const faltan = listos(g).length - vistos.length;
    mundo.hecho = { g, n: van.length, total: sumar(van), trabados: quedan(g).length - listos(g).length, destildados: vistos.length - van.length, faltan };
    van.forEach((x) => mundo.afuera.add(x.id));
    // Si falta otra tanda, el grupo sigue abierto con los que siguen.
    if (faltan) vistos.forEach((x) => mundo.vistos.add(x.id));
    else { mundo.destildados.clear(); mundo.abierto = null; }
  }

  const svg = (icono, clase = '') => `<svg viewBox="0 0 24 24" aria-hidden="true"${clase}>${ICONOS[icono]}</svg>`;
  const marcaProximo = '<span class="solo-lectura">, no disponible todavía</span><span class="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>';

  function pintarMenu() {
    const activo = estado === 0 ? 0 : 1;
    const pendientes = cuantos().total;
    const hijo = (h, listo) => (listo
      ? `<li><a class="menu-lateral-subitem" href="#${estado}" data-nota="${h}"><span>${h}</span></a></li>`
      : `<li><span class="menu-lateral-subitem menu-lateral-proximo"><span>${h}</span>${marcaProximo}</span></li>`);
    const item = ([etiqueta, icono, extra = {}], i, seccion) => {
      if (extra.hijos) {
        const id = `sub-${seccion}-${i}`;
        return `<li><button type="button" class="menu-lateral-item menu-lateral-toggle" aria-expanded="false" aria-controls="${id}">${svg(icono)}<span>${etiqueta}</span><svg class="menu-lateral-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button><ul id="${id}" class="menu-lateral-subnivel" hidden>${extra.hijos.map((h) => hijo(h, extra.listos)).join('')}</ul></li>`;
      }
      if (extra.proximo) return `<li><span class="menu-lateral-item menu-lateral-proximo">${svg(icono)}<span>${etiqueta}</span>${marcaProximo}</span></li>`;
      const destino = extra.ir === undefined ? `data-nota="${etiqueta}"` : `data-ir="${extra.ir}"`;
      const num = extra.ir === 1 ? `<span class="menu-lateral-num" aria-label="${pendientes} pendientes">${pendientes}</span>` : '';
      return `<li><a class="menu-lateral-item" href="#${extra.ir ?? estado}" ${destino}${extra.ir === activo ? ' aria-current="page"' : ''}>${svg(icono)}<span>${etiqueta}</span>${num}</a></li>`;
    };
    $('#menu').innerHTML = MENU.map((s, n) => `<section class="menu-lateral-seccion">${s.titulo ? `<div class="menu-lateral-grupo-cab"><h2 class="menu-lateral-titulo">${s.titulo.toUpperCase()}</h2>${s.desc ? `<p class="menu-lateral-desc">${s.desc}</p>` : ''}</div>` : ''}${s.aviso ? `<p class="menu-lateral-aviso">${s.aviso}</p>` : ''}<ul class="menu-lateral-lista">${s.nodos.map((x, i) => item(x, i, n)).join('')}</ul></section>`).join('');
  }

  function abrirMenu(abierto) {
    $('#menu').dataset.abierto = String(abierto);
    $('.menu-lateral-boton').setAttribute('aria-expanded', String(abierto));
  }

  const avisoGrupo = () => {
    if (estado === 8) return '<div class="aviso aviso--alerta" role="alert"><p><strong>No se confirmó ninguno.</strong> La Bandeja cambió mientras decidías.</p><p class="ayuda">Entró 1 nuevo, ya marcado. Ahora son 49: revisalo y volvé a confirmar.</p></div>';
    if (estado === 9) return '<div class="aviso aviso--alerta" role="alert"><p><strong>No se confirmó ninguno.</strong> Hubo un problema al confirmar: los 48 siguen pendientes. Probá de nuevo.</p></div>';
    return '';
  };

  function aparte(g) {
    const items = quedan(g).filter((x) => mundo.trabados.has(x.id));
    if (!items.length) return '';
    return `<section class="grupo-aparte" aria-labelledby="aparte-${g.clave}"><h4 id="aparte-${g.clave}">${items.length === 1 ? '1 no se puede confirmar todavía' : `${items.length} no se pueden confirmar todavía`}</h4><ul>${items.map((x) => `<li><span>${x.fecha} · ${x.texto}</span>${monto(x.importe, g.salida)}<span class="grupo-motivo">${mundo.trabados.get(x.id)}</span></li>`).join('')}</ul></section>`;
  }

  function detalle(g) {
    const puede = estado !== 10;
    const fila = (x) => {
      const marcado = !mundo.destildados.has(x.id);
      const tilde = puede ? `<td><label class="grupo-tilde"><input type="checkbox" data-item="${x.id}"${marcado ? ' checked' : ''} aria-label="${x === NUEVO ? 'Nuevo: ' : ''}${x.texto}, ${x.fecha}, ${pesos(x.importe, g.salida)}"></label></td>` : '';
      return `<tr${puede ? ` data-marcado="${marcado}"` : ''}>${tilde}<td class="grupo-fecha">${x.fecha}</td><td class="grupo-texto">${x.texto}${x === NUEVO ? ' <span class="grupo-nuevo">Nuevo</span>' : ''}</td><td class="grupo-dinero">${x.dinero}</td><td class="tabla-num">${monto(x.importe, g.salida)}</td></tr>`;
    };
    const cabeza = puede
      ? '<th scope="col"><label class="grupo-tilde"><input type="checkbox" data-todos aria-label="Marcar todos"></label></th><th scope="col"><span class="solo-ancho">Fecha</span><span class="solo-celular">Todos</span></th>'
      : '<th scope="col">Fecha</th>';
    const faltan = listos(g).length - tanda(g).length;
    return `${avisoGrupo()}${aparte(g)}${faltan ? `<p class="ayuda">Se ven ${TANDA} de ${listos(g).length}. Al confirmarlos aparecen los que siguen.</p>` : ''}
      <table class="tabla-fudo grupo-tabla${puede ? '' : ' grupo-tabla--ver'}"><caption class="solo-lectura">Movimientos del grupo</caption>
        <thead><tr>${cabeza}<th scope="col">Comentario</th><th scope="col">Cuenta de dinero</th><th scope="col" class="tabla-num">Importe</th></tr></thead>
        <tbody>${tanda(g).map(fila).join('')}</tbody></table>
      ${puede ? '<div class="grupo-pie"><div><p id="pie-total" aria-live="polite"></p><p class="ayuda" id="pie-ayuda"></p></div><button class="boton boton--tinta" type="button" id="confirmar"></button></div>' : ''}`;
  }

  function pintarPie() {
    const g = GRUPOS.find((x) => x.clave === mundo.abierto);
    if (!g || estado === 10) return;
    const van = marcados(g);
    const total = tanda(g).length;
    const faltan = listos(g).length - total;
    const sin = total - van.length;
    $('#pie-total').innerHTML = `<strong>${van.length} de ${total} marcados</strong>: ${van.length ? monto(sumar(van), g.salida) : '$ 0,00'}`;
    $('#pie-ayuda').textContent = !van.length ? 'Marcá al menos uno.' : sin ? `${sin === 1 ? 'El que destildaste queda pendiente' : `Los ${sin} que destildaste quedan pendientes`}.` : 'Podés destildar los que no van.';
    if (faltan) $('#pie-ayuda').textContent += ` Después quedan otros ${faltan}.`;
    const boton = $('#confirmar');
    boton.textContent = van.length > 1 ? `Confirmar los ${van.length}${faltan && !sin ? ' visibles' : ''}` : van.length ? 'Confirmar 1' : 'Confirmar';
    boton.disabled = !van.length;
    const todos = $('[data-todos]');
    todos.checked = van.length === total;
    todos.indeterminate = van.length > 0 && sin > 0;
  }

  function pintarGrupos() {
    $('#grupos').innerHTML = GRUPOS.map((g) => {
      const items = quedan(g);
      if (!items.length) return '';
      const abierto = mundo.abierto === g.clave;
      const cantidad = g.salida ? contar(items.length, 'salida', 'salidas') : contar(items.length, 'entrada', 'entradas');
      return `<section class="tarjeta grupo" aria-labelledby="g-${g.clave}">
        <div class="grupo-cab"><div><h3 id="g-${g.clave}">${g.regla}</h3><p class="ayuda">Va a <strong>${g.cuenta}</strong></p></div>
        <div class="grupo-cifras">${monto(sumar(items), g.salida)}<p class="ayuda">${cantidad}</p></div>
        <button class="boton boton--secundario boton--chico" type="button" id="abrir-${g.clave}" data-grupo="${g.clave}" aria-expanded="${abierto}" aria-describedby="g-${g.clave}">${abierto ? 'Cerrar' : items.length === 1 ? 'Ver el que queda' : items.length > TANDA ? `Ver los primeros ${TANDA}` : `Ver los ${items.length}`}</button></div>
        ${abierto ? `<div class="grupo-detalle">${detalle(g)}</div>` : ''}</section>`;
    }).join('');
    pintarPie();
  }

  function pintarSueltos() {
    const claves = mundo.regla ? ['mano', 'afilado', 'flores'] : ['origen', 'afilado', 'flores'];
    const boton = (texto) => `<button class="boton boton--secundario" type="button" data-nota="${texto}">${texto}</button>`;
    const formulario = `<form id="panel-regla" class="bandeja-formulario" novalidate hidden>
      <div class="campo"><label for="regla-campo">Cuando</label><select id="regla-campo"><option>El comentario contiene</option></select></div>
      <div class="campo"><label for="regla-texto">Texto del comentario</label><input id="regla-texto" type="text" value="hielo" maxlength="120" autocomplete="off" aria-describedby="regla-error"><p class="error" id="regla-error" role="alert"></p></div>
      <div class="campo"><label for="regla-cuenta">Va a la cuenta</label><select id="regla-cuenta"><option>${CMV}</option></select></div>
      <p class="ayuda">Se confirma este movimiento y la regla queda para las próximas importaciones. Si hay otros pendientes que coinciden, te preguntamos antes de cambiarlos.</p>
      <button class="boton boton--tinta" type="submit">Guardar la regla y confirmar</button></form>`;
    $('#sueltos').innerHTML = claves.map((clave) => {
      const [fecha, comentario, importe, cuenta, nota] = SUELTOS[clave];
      const ensenar = clave === 'origen'
        ? '<button class="boton boton--secundario" type="button" id="ensenar" aria-expanded="false" aria-controls="panel-regla">Enseñar una regla</button>' : boton('Enseñar una regla');
      return `<article class="tarjeta bandeja-renglon" aria-labelledby="s-${clave}"><div class="bandeja-cabecera"><div><p class="etiqueta">${fecha} · Fudo · Gastos</p><h3 class="tarjeta-titulo" id="s-${clave}">Gasto de Fudo</h3></div>${monto(importe, true)}</div>
        <p class="ayuda">Comentario · ${comentario}</p><p class="bandeja-cuenta">${cuenta ? `<strong>${cuenta}</strong> · Contra 1.1.01.01 Efectivo` : 'Sin cuenta propuesta'}</p>${nota ? `<p class="ayuda">${nota}</p>` : ''}
        ${estado === 10 ? '' : `<div class="bandeja-botones">${cuenta ? boton('Confirmar') : ''}${boton('Corregir')}${boton('Asignar a una persona')}${ensenar}</div>`}${clave === 'origen' ? formulario : ''}</article>`;
    }).join('');
    $('#sueltos-nota').textContent = `Se ven ${claves.length} de los ${cuantos().sueltos} sueltos.`;
  }

  function pintarResultado() {
    if (!mundo.hecho) return;
    const { g, n, total, trabados, destildados, faltan } = mundo.hecho;
    const siguen = Math.min(TANDA, faltan + destildados);
    const { enGrupo, sueltos, total: pendientes } = cuantos();
    const restos = [
      destildados && (destildados === 1 ? '1 que destildaste' : `${destildados} que destildaste`),
      trabados && (trabados === 1 ? '1 que no se podía confirmar' : `${trabados} que no se podían confirmar`),
      faltan && `${faltan} sin revisar`,
    ].filter(Boolean).join(' y ');
    $('#resultado').innerHTML = `<p><strong>${n === 1 ? 'Se confirmó 1 movimiento' : `Se confirmaron ${n} movimientos`}</strong> en ${g.cuenta}: ${monto(total, g.salida)}.</p>
      ${restos ? `<p>De esta regla ${destildados + trabados + faltan === 1 ? 'queda' : 'quedan'} ${restos}.${faltan ? ` Acá abajo están los ${siguen === TANDA ? 'próximos' : 'últimos'} ${siguen}.` : ''}</p>` : ''}
      <p class="ayuda">Siguen pendientes ${pendientes}: ${enGrupo} por regla y ${sueltos} de a uno.</p>`;
  }

  function pintarMuestra(todos) {
    const celda = (rotulo, valor, clase = '') => `<td${clase}><span class="mov-dato-etiqueta">${rotulo}</span><div>${valor}</div></td>`;
    $('#muestra').innerHTML = hielo.slice(0, todos ? 48 : 4).map((x) =>
      `<tr>${celda('Fecha', x.fecha)}${celda('Coment.', x.texto)}${celda('Hoy', x.antes ?? 'Sin cuenta')}${celda('Importe', monto(x.importe, true), ' class="tabla-num"')}</tr>`).join('');
    const boton = $('#ver-todos');
    boton.textContent = todos ? 'Ver menos' : 'Ver los 48';
    boton.setAttribute('aria-expanded', String(todos));
  }

  // Con «sigue», se conserva lo que la persona ya hizo; si no, el estado se arma de cero.
  function ir(n, { conFoco = true, sigue = false } = {}) {
    estado = NOTAS[n] ? n : 0;
    if (!sigue) preparar(estado);
    const enLista = (valor) => valor.split(' ').includes(String(estado));
    $$('[data-vista]').forEach((v) => { v.hidden = !enLista(v.dataset.vista); });
    $$('[data-solo]').forEach((v) => { v.hidden = !enLista(v.dataset.solo); });
    $$('.maqueta-recorrido [data-ir]').forEach((b) => {
      if (Number(b.dataset.ir) === estado) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    $('#nota').textContent = NOTAS[estado];
    const barra = $('.maqueta-recorrido');
    barra.scrollLeft = $('[aria-current]', barra).offsetLeft - barra.offsetLeft - 16;
    $$('[data-pendientes]').forEach((el) => { el.textContent = cuantos().total; });
    pintarResultado();
    pintarGrupos();
    pintarSueltos();
    pintarMuestra(false);
    pintarMenu();
    abrirMenu(false);
    if (location.hash !== `#${estado}`) history.pushState(null, '', `#${estado}`);
    if (conFoco) {
      window.scrollTo(0, 0);
      // Como hoy: después de la regla o de confirmar, el foco va al resultado.
      const aviso = [3, 6].includes(estado) && $$('.aviso[data-solo]').find((v) => !v.hidden);
      (aviso || $('[data-vista]:not([hidden]) h1')).focus({ preventScroll: true });
      if (aviso && innerWidth <= 640) aviso.scrollIntoView();
    }
  }

  document.addEventListener('submit', (e) => {
    e.preventDefault();
    const campo = $('#regla-texto');
    const mal = campo.value.trim().toLowerCase() !== 'hielo';
    $('#regla-error').textContent = mal ? 'En esta maqueta la regla es siempre «hielo».' : '';
    campo.setAttribute('aria-invalid', String(mal));
    if (mal) campo.focus(); else ir(2);
  });

  document.addEventListener('change', (e) => {
    const { item, todos } = e.target.dataset;
    if (item === undefined && todos === undefined) return;
    const cambiar = item ? [item] : $$('[data-item]').map((x) => x.dataset.item);
    cambiar.forEach((id) => { if (e.target.checked) mundo.destildados.delete(id); else mundo.destildados.add(id); });
    $$('[data-item]').forEach((x) => {
      x.checked = !mundo.destildados.has(x.dataset.item);
      x.closest('tr').dataset.marcado = String(x.checked);
    });
    pintarPie();
  });

  document.addEventListener('click', (e) => {
    const boton = e.target.closest('button, a');
    if (!boton) return;
    if (boton.dataset.ir) { e.preventDefault(); ir(Number(boton.dataset.ir)); }
    else if (boton.dataset.nota) { e.preventDefault(); $('#nota').textContent = `«${boton.dataset.nota}» no se dibuja en esta maqueta.`; }
    else if (boton.dataset.grupo) {
      const { grupo } = boton.dataset;
      mundo.destildados.clear();
      mundo.abierto = mundo.abierto === grupo ? null : grupo;
      pintarGrupos();
      const mismo = $(`#abrir-${grupo}`);
      mismo.focus({ preventScroll: true });
      mismo.closest('.grupo').scrollIntoView({ block: 'nearest' });
    } else if (boton.id === 'confirmar') { confirmar(mundo.abierto); ir(6, { sigue: true }); }
    else if (boton.id === 'ensenar') {
      const abierto = boton.getAttribute('aria-expanded') !== 'true';
      boton.setAttribute('aria-expanded', String(abierto));
      $('#panel-regla').hidden = !abierto;
    } else if (boton.matches('.menu-lateral-boton')) abrirMenu(boton.getAttribute('aria-expanded') !== 'true');
    else if (boton.matches('.menu-lateral-toggle')) {
      const abierto = boton.getAttribute('aria-expanded') !== 'true';
      boton.setAttribute('aria-expanded', String(abierto));
      boton.nextElementSibling.hidden = !abierto;
    } else if (boton.id === 'ver-todos') pintarMuestra(boton.getAttribute('aria-expanded') !== 'true');
    else if (boton.matches('.selector-de-tema')) tema(document.documentElement.dataset.theme !== 'dark');
  });

  function tema(oscuro) {
    document.documentElement.dataset.theme = oscuro ? 'dark' : 'light';
    $('.selector-de-tema path').setAttribute('d', oscuro ? 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4' : 'M20.8 14.5A8.9 8.9 0 0 1 9.5 3.2 9 9 0 1 0 20.8 14.5Z');
    $('.selector-de-tema').setAttribute('aria-label', oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
  }

  const deHash = () => Number(location.hash.slice(1)) || 0;
  window.addEventListener('popstate', () => ir(deHash()));
  tema(new URLSearchParams(location.search).get('tema') === 'oscuro');
  ir(deHash(), { conFoco: false });
}());
