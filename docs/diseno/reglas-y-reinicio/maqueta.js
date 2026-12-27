// Maqueta · Reglas en la Bandeja y reiniciar la empresa (#458) · finperz.
// Todo es inventado y vive en memoria: no guarda, no reinicia y no usa internet.
(function () {
  'use strict';

  const $ = (selector, raiz = document) => raiz.querySelector(selector);
  const $$ = (selector, raiz = document) => [...raiz.querySelectorAll(selector)];
  const NEGOCIO = 'Café Ejemplo';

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
    reiniciar: '<path d="M5 12a7 7 0 1 0 2.4-5.3L5 9"/><path d="M5 4.5V9h4.5"/>',
  };
  const PROX = { proximo: true };
  const DUENO = { dueno: true };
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
      ['Fudo', 'importar'], ['Movimientos desde planilla', 'importar'], ['Bancos', 'banco', PROX]] },
    { titulo: 'Conectores', desc: 'Conexiones automáticas con clave', aviso: 'Todavía sin conexiones automáticas · llega en R2', nodos: [['Inteligencia artificial', 'ia', PROX]] },
    { nodos: [['Agentes', 'agentes', PROX]] },
    { titulo: 'Configuración', nodos: [
      ['Configuración de Fudo', 'medios'], ['Plan de cuentas', 'cuentas'], ['Sucursales y turnos', 'sucursales'],
      ['Inicio del libro', 'cierre', DUENO], ['Personalizar menú', 'ajustar', DUENO],
      ['Reiniciar la empresa', 'reiniciar', { ir: 6, dueno: true }]] },
  ];

  const GASTOS_VARIOS = '5.3.07 Gastos varios';
  const CMV = '5.1.01 Costo de mercadería vendida';
  // Los 12 pendientes que coinciden con «hielo»: [fecha, comentario, importe, cuenta de hoy]
  const COINCIDEN = [
    ['17/12/2026', 'Hielo en bolsa, 4 kg', '7.200,00', GASTOS_VARIOS],
    ['16/12/2026', 'Bolsas de hielo', '14.400,00', null],
    ['15/12/2026', 'Hielo picado', '8.900,00', GASTOS_VARIOS],
    ['14/12/2026', 'Hielo para la barra', '9.600,00', GASTOS_VARIOS],
    ['12/12/2026', 'Hielo y limones', '16.350,00', null],
    ['11/12/2026', 'Hielo en bolsa, 2 kg', '4.100,00', GASTOS_VARIOS],
    ['10/12/2026', 'Hielo barra', '9.600,00', GASTOS_VARIOS],
    ['09/12/2026', 'Hielo, faltó el pedido', '12.000,00', null],
    ['07/12/2026', 'Hielo en cubos', '6.800,00', GASTOS_VARIOS],
    ['05/12/2026', 'Hielo barra, 3 bolsas', '14.400,00', GASTOS_VARIOS],
    ['04/12/2026', 'Bolsa de hielo', '4.800,00', null],
    ['02/12/2026', 'Hielo picado, 2 bolsas', '9.200,00', GASTOS_VARIOS],
  ];
  const OTROS = {
    afilado: ['16/12/2026', 'Afilado de cuchillos', '22.000,00', '5.3.04 Mantenimiento y limpieza'],
    mano: ['16/12/2026', 'Hielo para la degustación', '18.700,00', '5.3.09 Publicidad y promociones'],
  };

  const CANTIDADES = {
    movimientos: [['Movimientos del libro diario', '1.284'], ['Pendientes de la Bandeja', '22'], ['Importaciones de Fudo', '6'], ['Arqueos de caja', '31'], ['Cierres de mes', '2']],
    extraTodo: [['Cuentas que agregaste', '4'], ['Reglas de la Bandeja', '9'], ['Sucursales y turnos', '3']],
  };
  const TEXTOS = {
    movimientos: {
      modo: 'Solo los movimientos', queda: 'Quedan tus cuentas, la configuración, las reglas y las personas con acceso.',
      aviso: `Vas a reiniciar los movimientos de ${NEGOCIO}.`, boton: 'Reiniciar los movimientos',
    },
    todo: {
      modo: 'Todo', queda: 'Queda la empresa vacía, con el mismo nombre. Volvés a la introducción.',
      aviso: `Vas a reiniciar todo lo de ${NEGOCIO}.`, boton: 'Reiniciar todo',
    },
  };

  const NOTAS = {
    0: 'El recorrido arranca acá. Entrá a la Bandeja, o a Configuración, Reiniciar la empresa.',
    1: 'Una regla nueva con el texto «hielo». Probá también con «Hielo barra, 2 bolsas», que no coincide con ningún otro.',
    2: 'La pregunta aparece recién después de guardar la regla. Nada cambia hasta el sí.',
    3: 'Cambiaron de cuenta y siguen para revisar.',
    4: 'Sin coincidencias no se pregunta nada.',
    5: 'Todo o nada: si falla, no queda ninguno a medio cambiar.',
    6: 'Última opción de Configuración. Solo la ve el dueño.',
    7: 'Nada viene elegido.',
    8: 'Las cantidades son lo que sale de la app. Con «Todavía no» no se puede seguir.',
    9: 'Cuenta con contraseña. En la maqueta sirven cualquier contraseña y cualquier código de 6 números.',
    10: 'Cuenta que entra con Google. El código se pide igual.',
    11: 'La contraseña no era. Con un código equivocado pasa lo mismo.',
    12: 'Terminó «Solo los movimientos».',
    13: 'Quien no es dueño no ve «Reiniciar la empresa» en Configuración.',
    14: 'Dijo que no: la regla queda solo para lo próximo.',
    15: 'Aparece si lo que hay que dar vuelta en «Mis finanzas» no se puede tocar. Acá se ven los dos motivos juntos.',
    16: 'Terminó «Todo»: sigue la introducción.',
    17: 'Variante del error: la Bandeja cambió entre la pregunta y el sí. Se vuelve a preguntar con la lista al día.',
  };

  let estado = 0;
  let modo = 'movimientos';
  let googleListo = false;
  let coinciden = 12; // 11 si alguien confirmó uno mientras tanto (estado 17)

  const svg = (icono, clase = '') => `<svg viewBox="0 0 24 24" aria-hidden="true"${clase}>${ICONOS[icono]}</svg>`;
  const marcaProximo = '<span class="solo-lectura">, no disponible todavía</span><span class="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>';

  function pintarMenu() {
    const activo = estado >= 6 && estado <= 12 || estado === 15 || estado === 16 ? 6 : estado === 0 || estado === 13 ? 0 : 1;
    const pendientes = estado === 12 || estado === 16 ? 0 : estado <= 1 || estado === 13 ? 23 : coinciden + 10;
    const item = ([etiqueta, icono, extra = {}], i, seccion) => {
      if (extra.dueno && estado === 13) return '';
      if (extra.hijos) {
        const id = `grupo-${seccion}-${i}`;
        return `<li><button type="button" class="menu-lateral-item menu-lateral-toggle" aria-expanded="false" aria-controls="${id}">${svg(icono)}<span>${etiqueta}</span><svg class="menu-lateral-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button><ul id="${id}" class="menu-lateral-subnivel" hidden>${extra.hijos.map((h) => `<li><span class="menu-lateral-subitem menu-lateral-proximo"><span>${h}</span>${marcaProximo}</span></li>`).join('')}</ul></li>`;
      }
      if (extra.proximo) return `<li><span class="menu-lateral-item menu-lateral-proximo">${svg(icono)}<span>${etiqueta}</span>${marcaProximo}</span></li>`;
      const destino = extra.ir === undefined ? `data-nota="${etiqueta}"` : `data-ir="${extra.ir === 0 && estado === 13 ? 13 : extra.ir}"`;
      const num = extra.ir === 1 && pendientes ? `<span class="menu-lateral-num" aria-label="${pendientes} pendientes">${pendientes}</span>` : '';
      return `<li><a class="menu-lateral-item" href="#${extra.ir ?? estado}" ${destino}${extra.ir === activo ? ' aria-current="page"' : ''}>${svg(icono)}<span>${etiqueta}</span>${num}</a></li>`;
    };
    $('#menu').innerHTML = MENU.map((s, n) => `<section class="menu-lateral-seccion">${s.titulo ? `<div class="menu-lateral-grupo-cab"><h2 class="menu-lateral-titulo">${s.titulo.toUpperCase()}</h2>${s.desc ? `<p class="menu-lateral-desc">${s.desc}</p>` : ''}</div>` : ''}${s.aviso ? `<p class="menu-lateral-aviso">${s.aviso}</p>` : ''}<ul class="menu-lateral-lista">${s.nodos.map((x, i) => item(x, i, n)).join('')}</ul></section>`).join('');
  }

  function abrirMenu(abierto) {
    $('#menu').dataset.abierto = String(abierto);
    $('.menu-lateral-boton').setAttribute('aria-expanded', String(abierto));
  }

  function pintarTarjetas() {
    $$('[data-tarjetas]').forEach((lista, n) => {
      lista.innerHTML = lista.dataset.tarjetas.split(' ').map((clave, i) => {
        const cambiado = clave.endsWith('*');
        const [fecha, comentario, importe, cuentaHoy] = OTROS[clave] ?? COINCIDEN[parseInt(clave, 10)];
        const cuenta = cambiado ? CMV : cuentaHoy;
        const id = `p-${n}-${i}`;
        const marca = cambiado ? '<p class="ayuda">Cambió por la regla «hielo» · Sin confirmar</p>'
          : clave === 'mano' ? '<p class="ayuda">La corregiste a mano · Sin cambios</p>' : '';
        return `<article class="tarjeta bandeja-renglon" aria-labelledby="${id}"><div class="bandeja-cabecera"><div><p class="etiqueta">${fecha} · Fudo · Gastos</p><h2 id="${id}">Gasto de Fudo</h2></div><span class="monto bandeja-egreso">− $ ${importe}</span></div><p class="ayuda">Comentario · ${comentario}</p><p class="bandeja-cuenta">${cuenta ? `<strong>${cuenta}</strong> · Contra 1.1.01.01 Efectivo` : 'Sin cuenta propuesta'}</p>${marca}<div class="bandeja-botones">${cuenta ? '<button class="boton boton--secundario" type="button" data-nota="Confirmar">Confirmar</button>' : ''}<button class="boton boton--secundario" type="button" data-nota="Corregir">Corregir</button><button class="boton boton--secundario" type="button" data-nota="Asignar a una persona">Asignar a una persona</button><button class="boton boton--secundario" type="button" data-nota="Enseñar una regla">Enseñar una regla</button></div></article>`;
      }).join('');
    });
  }

  function pintarMuestra(todos) {
    const celda = (rotulo, valor, clase = '') => `<td${clase}><span class="mov-dato-etiqueta">${rotulo}</span><div>${valor}</div></td>`;
    const lista = COINCIDEN.filter((_, i) => coinciden === 12 || i !== 3);
    $('#muestra').innerHTML = lista.slice(0, todos ? coinciden : 4).map(([f, c, i, cuenta]) =>
      `<tr>${celda('Fecha', f)}${celda('Coment.', c)}${celda('Hoy', cuenta ?? 'Sin cuenta')}${celda('Importe', `<span class="monto">− $ ${i}</span>`, ' class="tabla-num"')}</tr>`).join('');
    const boton = $('#ver-todos');
    boton.textContent = todos ? 'Ver menos' : `Ver los ${coinciden}`;
    boton.setAttribute('aria-expanded', String(todos));
  }

  function pintarModo() {
    $$('[data-texto]').forEach((el) => { el.textContent = TEXTOS[modo][el.dataset.texto]; });
    const filas = (lista) => lista.map(([k, v]) => `<div><dt>${k}</dt><dd class="monto">${v}</dd></div>`).join('');
    $('#cantidades').innerHTML = filas(modo === 'todo' ? [...CANTIDADES.movimientos, ...CANTIDADES.extraTodo] : CANTIDADES.movimientos);
    $('#salieron').innerHTML = filas(CANTIDADES.movimientos);
  }

  // Muestra (o limpia) el error de un campo y dice si hay error.
  function error(id, texto) {
    $(`#${id}-error`).textContent = texto;
    const campo = document.getElementById(id === 'regla' ? 'regla-texto' : id);
    if (campo?.matches('input')) {
      if (texto) campo.setAttribute('aria-invalid', 'true'); else campo.removeAttribute('aria-invalid');
    }
    return Boolean(texto);
  }

  function ir(n, conFoco = true) {
    estado = NOTAS[n] ? n : 0;
    const enLista = (valor) => valor.split(' ').includes(String(estado));
    $$('[data-vista]').forEach((v) => { v.hidden = !enLista(v.dataset.vista); });
    $$('[data-solo]').forEach((v) => { v.hidden = !enLista(v.dataset.solo); });
    $$('.maqueta-recorrido [data-ir]').forEach((b) => {
      if (Number(b.dataset.ir) === estado) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    $('#nota').textContent = NOTAS[estado];
    const barra = $('.maqueta-recorrido');
    barra.scrollLeft = $('[aria-current]', barra).offsetLeft - barra.offsetLeft - 16;

    $('.columna-menu').hidden = estado === 16;
    if (estado === 12) modo = 'movimientos';
    if (estado === 16) modo = 'todo';
    if ([0, 1, 2, 5].includes(estado)) coinciden = 12;
    if (estado === 17) coinciden = 11;
    $$('[data-n]').forEach((el) => { el.textContent = coinciden; });
    $$('[data-quedan]').forEach((el) => { el.textContent = coinciden + 10; });
    pintarMuestra(false);
    ['regla', 'modo', 'archivos', 'nombre', 'clave', 'codigo', 'google'].forEach((id) => error(id, ''));
    if ([6, 7].includes(estado)) $$('[name="modo"], [name="archivos"]').forEach((r) => { r.checked = false; });
    $('#nombre').value = estado === 11 ? NEGOCIO : '';
    $('#clave').value = '';
    $('#codigo').value = '';
    googleListo = false;
    $('#google-listo').textContent = '';
    if (estado === 11) error('clave', 'La contraseña no es correcta. No se reinició nada.');

    pintarModo();
    pintarMenu();
    abrirMenu(estado === 13);
    if (location.hash !== `#${estado}`) history.pushState(null, '', `#${estado}`);
    if (conFoco) {
      window.scrollTo(0, 0);
      (estado === 11 ? $('#clave') : $('[data-vista]:not([hidden]) h1')).focus({ preventScroll: estado !== 11 });
    }
  }

  const ENVIOS = {
    regla() {
      const texto = $('#regla-texto').value.trim().toLowerCase();
      if (error('regla', texto.length < 2 ? 'Escribí al menos 2 letras.' : '')) return $('#regla-texto').focus();
      return ir('hielo'.includes(texto) ? 2 : 4);
    },
    modo() {
      const elegido = $('[name="modo"]:checked');
      if (error('modo', elegido ? '' : 'Elegí qué querés reiniciar.')) return $('[name="modo"]').focus();
      modo = elegido.value;
      return ir(8);
    },
    archivos() {
      const elegido = $('[name="archivos"]:checked');
      if (!elegido) { error('archivos', 'Contestá si guardaste tus archivos.'); return $('[name="archivos"]').focus(); }
      if (elegido.value === 'no') { error('archivos', 'Bajá los archivos desde Fudo y guardalos antes de seguir.'); return elegido.focus(); }
      return ir(9);
    },
    reiniciar() {
      const malNombre = error('nombre', $('#nombre').value.trim() === NEGOCIO ? '' : `El nombre no coincide. Escribilo igual: ${NEGOCIO}.`);
      const campo = estado === 10 ? 'google' : 'clave';
      const malClave = estado === 10
        ? error('google', googleListo ? '' : 'Volvé a entrar con Google antes de seguir.')
        : error('clave', $('#clave').value ? '' : 'Escribí tu contraseña.');
      const malCodigo = error('codigo', /^\d{6}$/.test($('#codigo').value) ? '' : 'El código tiene 6 números.');
      if (malNombre) return $('#nombre').focus();
      if (malClave) return document.getElementById(campo).focus();
      if (malCodigo) return $('#codigo').focus();
      return ir(modo === 'todo' ? 16 : 12);
    },
  };

  document.addEventListener('submit', (e) => { e.preventDefault(); ENVIOS[e.target.dataset.form]?.(); });
  document.addEventListener('click', (e) => {
    const boton = e.target.closest('button, a');
    if (!boton) return;
    if (boton.dataset.ir) { e.preventDefault(); ir(Number(boton.dataset.ir)); }
    else if (boton.dataset.nota) { e.preventDefault(); $('#nota').textContent = `«${boton.dataset.nota}» no se dibuja en esta maqueta.`; }
    else if (boton.matches('.menu-lateral-boton')) abrirMenu(boton.getAttribute('aria-expanded') !== 'true');
    else if (boton.matches('.menu-lateral-toggle')) {
      const abierto = boton.getAttribute('aria-expanded') !== 'true';
      boton.setAttribute('aria-expanded', String(abierto));
      boton.nextElementSibling.hidden = !abierto;
    } else if (boton.id === 'ver-todos') pintarMuestra(boton.getAttribute('aria-expanded') !== 'true');
    else if (boton.id === 'google') { googleListo = true; error('google', ''); $('#google-listo').textContent = 'Listo: confirmaste con Google.'; }
    else if (boton.matches('.selector-de-tema')) tema(document.documentElement.dataset.theme !== 'dark');
  });

  function tema(oscuro) {
    document.documentElement.dataset.theme = oscuro ? 'dark' : 'light';
    $('.selector-de-tema').setAttribute('aria-label', oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
  }

  const deHash = () => Number(location.hash.slice(1)) || 0;
  window.addEventListener('popstate', () => ir(deHash()));
  tema(new URLSearchParams(location.search).get('tema') === 'oscuro');
  pintarTarjetas();
  ir(deHash(), false);
}());
