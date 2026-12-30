// #386 · pantalla de propinas: alta, pregunta única, configuración, bloqueos y ocultamiento.
// Datos inventados: Café Ejemplo, Almacén Ejemplo, Ana y Marta.
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';

import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type Negocio = {
  sujeto_id: string; libro_id: string; token: string; headers: Record<string, string>;
  operar: (operacion: string, datos: object) => Promise<unknown>;
};

async function operar(page: Page, token: string, operacion: string, datos: object, clave = randomUUID()): Promise<unknown> {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': clave }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

async function entrar(page: Page, nombre = 'Titular Ejemplo') {
  await completarIngreso(page, nombre);
  return tokenDePrueba(page);
}

async function prepararNegocio(page: Page, opciones: { propinas?: boolean; nombre?: string; abrir?: boolean } = {}): Promise<Negocio> {
  await page.context().clearCookies();
  const token = await entrar(page);
  const headers = { Authorization: 'Bearer ' + token };
  const operarAca = (operacion: string, datos: object) => operar(page, token, operacion, datos);
  await operarAca('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operarAca('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operarAca('responder_negocio', {
    nombre: opciones.nombre ?? 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'despues',
    ...(opciones.propinas === undefined ? {} : { propinas_activadas: opciones.propinas }),
  }) as { sujeto_id: string; libro_id: string };
  await operarAca('guardar_estructura', {
    sujeto_id: negocio.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operarAca('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operarAca('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  if (opciones.abrir !== false) {
    await operarAca('abrir_libro', {
      libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: '10000000' }],
    });
  }
  return { ...negocio, token, headers, operar: operarAca };
}

async function prepararDosNegocios(page: Page) {
  await page.context().clearCookies();
  await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const operarAca = (operacion: string, datos: object) => operar(page, token, operacion, datos);
  const estructura = {
    locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  };
  await operarAca('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operarAca('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const cafe = await operarAca('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operarAca('guardar_estructura', {
    sujeto_id: cafe.sujeto_id, estructura,
    empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }] },
  });
  const headers = { Authorization: 'Bearer ' + token };
  const lista = await page.request.get('/api/v1/sujetos', { headers });
  expect(lista.status()).toBe(200);
  const sujetos = await lista.json() as { id: string; nombre: string }[];
  const sujetoPanaderia = sujetos.find((sujeto) => sujeto.nombre === 'Panadería Ejemplo')!;
  const detalle = await page.request.get(`/api/v1/sujetos/${sujetoPanaderia.id}`, { headers });
  expect(detalle.status()).toBe(200);
  const panaderia = { sujeto_id: sujetoPanaderia.id, libro_id: (await detalle.json() as { libros: { id: string }[] }).libros[0].id };
  await operarAca('responder_negocio', {
    sujeto_id: panaderia.sujeto_id, nombre: 'Panadería Ejemplo', lleva_negocio: true, tipo_negocio: 'comercio',
    forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operarAca('guardar_estructura', { sujeto_id: panaderia.sujeto_id, estructura });
  for (const libroId of [cafe.libro_id, panaderia.libro_id]) {
    await operarAca('guardar_mapa_cobro', { libro_id: libroId });
    await operarAca('guardar_stock_inicial', { libro_id: libroId, modo: 'despues' });
    await operarAca('abrir_libro', {
      libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: '10000000' }],
    });
  }
  return { cafe, panaderia };
}

async function cuentasDe(page: Page, n: Negocio) {
  const respuesta = await page.request.get(`/api/v1/libros/${n.libro_id}/cuentas`, { headers: n.headers });
  expect(respuesta.status()).toBe(200);
  const cuentas = await respuesta.json() as { id: string; codigo: string; nombre: string; rol: string | null }[];
  return {
    caja: cuentas.find((c) => c.rol === 'caja')!.id,
    cajaAdmin: cuentas.find((c) => c.codigo === '1.1.01.07')!.id,
    propinas: cuentas.find((c) => c.rol === 'propinas')!.id,
  };
}

async function asientoPropinas(page: Page, n: Negocio, motivo: string, desdePropinas = false, conCajaAdmin = false) {
  const { caja, cajaAdmin, propinas } = await cuentasDe(page, n);
  const cuentaCaja = conCajaAdmin ? cajaAdmin : caja;
  const renglones = desdePropinas
    ? [{ cuenta_id: propinas, debe: '1200,00' }, { cuenta_id: cuentaCaja, haber: '1200,00' }]
    : [{ cuenta_id: cuentaCaja, debe: '1200,00' }, { cuenta_id: propinas, haber: '1200,00' }];
  await n.operar('registrar_asiento', { libro_id: n.libro_id, fecha: '2026-11-05', tipo: 'manual', motivo, renglones });
}

async function pensanPendientes(libroId: string, cantidadMp: number, cantidadCaja: number) {
  await conPostgres((bd) => bd.begin(async (tx) => {
    const [{ id: dueno }] = await tx<{ id: string }[]>`
      select usuario_id as id from public.membresias m
      join public.sujetos s on s.id = m.sujeto_id
      join public.libros l on l.sujeto_id = s.id
      where l.id = ${libroId} and m.rol = 'dueño' limit 1`;
    const [cuentas] = await tx<{ caja: string; propinas: string }[]>`
      select (select id from public.cuentas where libro_id = ${libroId} and rol = 'caja') as caja,
        (select id from public.cuentas where libro_id = ${libroId} and rol = 'propinas') as propinas`;
    const total = cantidadMp + cantidadCaja;
    if (total === 0) return;
    const [{ id: importacion }] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libroId}, 'mercado_pago_movimientos', ${'a'.repeat(64)}, 'propinas-pendientes.mp', ${cuentas.caja}, ${total}, ${dueno}, 'persona', 'app')
      returning id`;
    let linea = 2;
    for (let i = 0; i < cantidadMp; i += 1) {
      await tx`
        insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id, fudo_tipo, fudo_propina, requiere_ia)
        values (${libroId}, ${importacion}, ${linea++}, '2026-11-10'::date, ${`Propina de Mercado Pago ${i + 1}`}, 'entrada',
          120000, ${cuentas.caja}, ${cuentas.propinas}, 'propina_mp', 0, false)`;
    }
    for (let i = 0; i < cantidadCaja; i += 1) {
      await tx`
        insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id, fudo_tipo, fudo_propina, requiere_ia, fudo_detalle)
        values (${libroId}, ${importacion}, ${linea++}, '2026-11-11'::date, ${`Salida de caja con propina ${i + 1}`}, 'salida',
          120000, ${cuentas.caja}, ${cuentas.propinas}, 'movimiento_caja', 0, false, '{"comentario":"propina inventada"}')`;
    }
  }));
}

async function capturar(page: Page, info: { outputPath: (nombre: string) => string }, nombre: string) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: info.outputPath(`${nombre}-1280.png`), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Sin desborde horizontal.').toBe(true);
  await page.screenshot({ path: info.outputPath(`${nombre}-390.png`), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function profesionalDe(browser: Browser, sujetoId: string) {
  const profesional = await cuentaInventada('Marta Ejemplo');
  const contexto = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  const pagina = await contexto.newPage();
  await entrarConUsuario(pagina, profesional);
  await conPostgres(async (bd) => {
    const [usuario] = await bd<{ id: string }[]>`select id from auth.users where email = ${profesional.email}`;
    await bd`insert into public.usuarios (id) values (${usuario.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${sujetoId}, ${usuario.id}, 'profesional', 'contador', array['ver'])`;
  });
  return { contexto, pagina };
}

async function ventaFudo(libroId: string, propina = 0, medioNombre = 'Efectivo') {
  await conPostgres((bd) => bd.begin(async (tx) => {
    const [{ id: dueno }] = await tx<{ id: string }[]>`
      select usuario_id as id from public.membresias m join public.sujetos s on s.id = m.sujeto_id
      join public.libros l on l.sujeto_id = s.id where l.id = ${libroId} and m.rol = 'dueño' limit 1`;
    const [{ id: caja }] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libroId} and rol = 'caja' limit 1`;
    const [{ id: medio }] = await tx<{ id: string }[]>`
      insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
      values (${libroId}, ${medioNombre}, 'cuenta', ${caja}, 'salon') returning id`;
    const [{ id: importacion }] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libroId}, 'fudo_ventas', ${'b'.repeat(64)}, 'ventas-inventadas.xlsx', ${caja}, 1, ${dueno}, 'persona', 'app')
      returning id`;
    await tx`
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, medio_pago_id, fudo_venta_id, fudo_tipo, fudo_propina, requiere_ia, fudo_detalle)
      values (${libroId}, ${importacion}, 2, '2026-11-05'::date, 'Venta inventada', 'entrada', 120000, ${caja}, null,
        ${medio}, '1042', 'venta', ${propina}, false, '{"hora_venta":"12"}'::jsonb)`;
  }));
}

test('386-1 · Alta: la pregunta de propinas arranca sin marcar, no deja seguir y guarda la respuesta', async ({ page }, info) => {
  await completarIngreso(page, 'Ana');
  await page.goto('/empezar/vos');
  await page.getByLabel('Nombre', { exact: true }).fill('Ana');
  await page.getByRole('group', { name: '¿Tenés contador o estudio? Invitalo.' }).getByRole('radio', { name: /^No/ }).check();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/finanzas');
  await page.getByRole('group', { name: '¿Llevás tus finanzas personales?' }).getByRole('radio', { name: /^Por ahora no/ }).check();
  await page.getByRole('group', { name: '¿Usás alguna cuenta o tarjeta personal también para el negocio?' }).getByRole('radio', { name: /^No/ }).check();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/negocio');

  await page.getByRole('group', { name: '¿Llevás tu negocio?' }).getByRole('radio', { name: /^Sí/ }).check();
  const grupo = page.getByRole('group', { name: '¿Tu negocio maneja propinas?' });
  await expect(page.getByRole('heading', { name: '¿Tu negocio maneja propinas?' })).toBeVisible();
  await expect(grupo.getByRole('radio', { name: /^Sí, maneja propinas/ })).not.toBeChecked();
  await expect(grupo.getByRole('radio', { name: /^No, no maneja propinas/ })).not.toBeChecked();
  await capturar(page, info, 'alta-propinas-sin-responder');

  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/negocio');
  const alerta = page.locator('main').getByRole('alert');
  await expect(alerta).toHaveText('Elegí una opción para poder seguir. No hay ninguna respuesta marcada de antemano.');
  await expect(alerta).toBeFocused();
  await expect(grupo.getByRole('radio', { name: /^Sí, maneja propinas/ })).not.toBeChecked();
  await expect(grupo.getByRole('radio', { name: /^No, no maneja propinas/ })).not.toBeChecked();
  await capturar(page, info, 'alta-propinas-error');
  await grupo.getByRole('radio', { name: /^Sí, maneja propinas/ }).focus();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(alerta).toBeFocused();

  await grupo.getByRole('radio', { name: /^Sí, maneja propinas/ }).check();
  await page.getByRole('group', { name: '¿Qué tipo de negocio es?' }).getByRole('radio', { name: /^Gastronomía/ }).check();
  await page.getByLabel('¿Cómo se llama?').fill('Café Nuevo Ejemplo');
  await page.getByRole('group', { name: '¿Cómo está armado tu negocio?' }).getByRole('radio', { name: /^A mi nombre/ }).check();
  await page.getByRole('group', { name: '¿Tenés socios en la empresa?' }).getByRole('radio', { name: /^No/ }).check();
  await page.getByRole('group', { name: '¿Querés cargar tus datos fiscales ahora?' }).getByRole('radio', { name: /^Después/ }).check();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');

  const token = await tokenDePrueba(page);
  const cuestionario = await (await page.request.get('/api/v1/cuestionario', { headers: { Authorization: 'Bearer ' + token } })).json();
  const fila = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_origen: string; propinas_por: string | null; propinas_en: string | null }[]>`
    select l.propinas_estado, l.propinas_origen, l.propinas_por, l.propinas_en from public.libros l
    where l.sujeto_id = ${cuestionario.sujeto.id}`);
  expect(fila).toHaveLength(1);
  expect(fila[0]).toMatchObject({ propinas_estado: 'activadas', propinas_origen: 'dueno' });
  expect(fila[0].propinas_por).toBeTruthy();
  expect(fila[0].propinas_en).toBeTruthy();
});

test('386-2 · Pregunta única: solo dueño, sin marcar, no vuelve a aparecer; responde y abre la configuración', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page); // pedido viejo sin respuesta: queda sin_responder
  const profesional = await profesionalDe(browser, n.sujeto_id);
  try {
    await profesional.pagina.goto(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&mes=2026-11`);
    await expect(profesional.pagina.getByRole('heading', { name: 'Cómo viene noviembre 2026' })).toBeVisible();
    await expect(profesional.pagina.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toHaveCount(0);
    await expect(profesional.pagina.getByText('No encontramos movimientos de propinas en esta empresa.')).toHaveCount(0);
  } finally {
    await profesional.contexto.close();
  }

  await page.goto(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&mes=2026-11`);
  const titulo = page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' });
  await expect(titulo).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Sí, maneja propinas/ })).not.toBeChecked();
  await expect(page.getByRole('radio', { name: /^No, no maneja propinas/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Confirmar respuesta' })).toBeDisabled();
  await capturar(page, info, 'pregunta-unica');

  await page.getByRole('radio', { name: /^No, no maneja propinas/ }).check();
  await expect(page.getByRole('button', { name: 'Confirmar respuesta' })).toBeEnabled();
  await page.getByRole('button', { name: 'Confirmar respuesta' }).click();
  await expect(page.getByRole('status')).toContainText('Listo: guardamos tu respuesta');
  await expect(page.getByRole('status')).toContainText('Café Ejemplo quedó con las propinas desactivadas.');
  await expect(page.getByRole('link', { name: 'Ver Configuración › Propinas' })).toHaveAttribute('href', `/configuracion/propinas?libro=${n.libro_id}`);
  await capturar(page, info, 'pregunta-unica-respondida');

  const [fila] = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_origen: string }[]>`
    select propinas_estado, propinas_origen from public.libros where id = ${n.libro_id}`);
  expect(fila).toEqual({ propinas_estado: 'desactivadas', propinas_origen: 'dueno' });

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Cómo viene noviembre 2026' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toHaveCount(0);
  await page.goto(`/configuracion/propinas?libro=${n.libro_id}`);
  await expect(page).toHaveURL(new RegExp(`/configuracion/propinas\\?libro=${n.libro_id}`));
  await expect(page.getByRole('heading', { name: 'Propinas', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Las propinas están desactivadas' })).toBeVisible();
});

test('386-3 · Configuración: activar y apagar con confirmación; estado detectado; vista sin ser dueño', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const n = await prepararNegocio(page, { propinas: true });
  const url = `/configuracion/propinas?libro=${n.libro_id}`;
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Las propinas están activadas' })).toBeVisible();
  await expect(page.getByText('Activadas', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Desactivar propinas' })).toBeVisible();
  await capturar(page, info, 'config-activadas');

  await page.getByRole('link', { name: 'Desactivar propinas' }).click();
  await expect(page).toHaveURL(`${url}&paso=desactivar`);
  await expect(page.getByRole('heading', { name: '¿Querés desactivar las propinas?' })).toBeVisible();
  await capturar(page, info, 'confirmar-apagar');
  await page.getByRole('button', { name: 'Sí, desactivar propinas' }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { name: 'Las propinas están desactivadas' })).toBeVisible();
  await expect(page.getByText('Desactivadas', { exact: true })).toBeVisible();
  await expect(page.getByText(/La venta se asienta/)).toBeVisible();
  await capturar(page, info, 'config-desactivadas');
  expect((await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`))[0].propinas_estado).toBe('desactivadas');

  await page.getByRole('link', { name: 'Activar propinas' }).click();
  await expect(page).toHaveURL(`${url}&paso=activar`);
  await expect(page.getByRole('heading', { name: '¿Querés activar las propinas?' })).toBeVisible();
  await capturar(page, info, 'confirmar-encender');
  await page.getByRole('button', { name: 'Sí, activar propinas' }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { name: 'Las propinas están activadas' })).toBeVisible();
  expect((await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`))[0].propinas_estado).toBe('activadas');

  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.libros disable trigger user`;
    await tx`update public.libros set propinas_origen = 'detectada', propinas_por = null, propinas_en = null where id = ${n.libro_id}`;
    await tx`alter table public.libros enable trigger user`;
  }));
  await page.goto(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&mes=2026-11`);
  await expect(page.getByRole('heading', { name: 'Cómo viene noviembre 2026' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toHaveCount(0);
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Ya usás propinas' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'La detectamos, no la respondiste' })).toBeVisible();
  await expect(page.getByText('Activadas · detectada', { exact: true })).toBeVisible();
  await expect(page.getByText(/al detectar propinas en la empresa/)).toBeVisible();
  await capturar(page, info, 'config-detectadas');

  const profesional = await profesionalDe(browser, n.sujeto_id);
  try {
    await profesional.pagina.goto(url);
    await expect(profesional.pagina.getByRole('heading', { name: 'Solo la persona dueña puede cambiar esta opción' })).toBeVisible();
    await expect(profesional.pagina.getByRole('button', { name: 'Desactivar propinas' })).toBeDisabled();
    await expect(profesional.pagina.getByRole('heading', { name: 'Ya usás propinas' })).toBeVisible();
    await capturar(profesional.pagina, info, 'config-sin-dueno');
  } finally {
    await profesional.contexto.close();
  }
});

test('386-4 · Apagar impedido por saldo: muestra el motivo y el rechazo del servidor', async ({ page }, info) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page, { propinas: true });
  const url = `/configuracion/propinas?libro=${n.libro_id}`;
  await page.goto(`${url}&paso=desactivar`);
  await expect(page.getByRole('heading', { name: '¿Querés desactivar las propinas?' })).toBeVisible();
  await asientoPropinas(page, n, 'Propina inventada a favor');
  await page.getByRole('button', { name: 'Sí, desactivar propinas' }).click();
  await expect(page.getByRole('heading', { name: 'No se puede desactivar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Propinas a distribuir tiene $ 1.200,00 por entregar' })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('a favor');
  await expect(page.getByRole('button', { name: 'Desactivar propinas' }).last()).toBeDisabled();
  await expect(page.getByText('2.1.06.01 · Propinas a distribuir')).toBeVisible();
  await expect(page.getByText('Propinas por entregar', { exact: true })).toBeVisible();
  await expect(page.getByText(/registrá la entrega con su fecha/)).toBeVisible();
  await expect(page.getByText(/entregala y registrala/)).toBeVisible();
  await expect(page.getByText(/e intentá desactivar de nuevo/)).toBeVisible();
  await capturar(page, info, 'apagar-impedido-saldo');
  expect((await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`))[0].propinas_estado).toBe('activadas');
});

test('386-5 · Apagar impedido por pendientes: muestra los grupos y enlaces', async ({ page }, info) => {
  const n = await prepararNegocio(page, { propinas: true });
  await pensanPendientes(n.libro_id, 2, 1);
  await page.goto(`/configuracion/propinas?libro=${n.libro_id}`);
  await page.getByRole('link', { name: 'Desactivar propinas' }).click();
  await expect(page.getByRole('heading', { name: 'No se puede desactivar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hay 3 propuestas de propinas pendientes' })).toBeVisible();
  await expect(page.getByText('2 propinas de Mercado Pago', { exact: true })).toBeVisible();
  await expect(page.getByText('Salida de caja de Fudo', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Revisar en la bandeja' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desactivar propinas' })).toBeDisabled();
  await capturar(page, info, 'apagar-impedido-pendientes');
});

test('386-6 · Pregunta única: si el servidor rechaza, queda visible el error y no se responde', async ({ page }, info) => {
  const n = await prepararNegocio(page);
  await pensanPendientes(n.libro_id, 0, 1);
  await page.goto(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&mes=2026-11`);
  await page.getByRole('radio', { name: /^No, no maneja propinas/ }).check();
  await page.getByRole('button', { name: 'Confirmar respuesta' }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('No se pueden desactivar las propinas: hay 1 salida de caja contra Propinas pendientes');
  await expect(page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /^No, no maneja propinas/ })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Confirmar respuesta' })).toBeEnabled();
  const [fila] = await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`);
  expect(fila.propinas_estado).toBe('sin_responder');
  await capturar(page, info, 'pregunta-unica-error');
  await page.locator('input[name="activar"]').evaluateAll((campos) => campos.forEach((campo) => campo.removeAttribute('name')));
  await page.getByRole('button', { name: 'Confirmar respuesta' }).click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('Elegí «Sí» o «No» para guardar tu respuesta.');
  const [trasSinOpcion] = await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`);
  expect(trasSinOpcion.propinas_estado).toBe('sin_responder');
});

test('386-7 · Con propinas apagadas se oculta en Inicio, Resultado y selectores; con movimientos vuelve a mostrarse', async ({ page }, info) => {
  test.setTimeout(150_000);
  const apagado = await prepararNegocio(page, { propinas: false });
  await ventaFudo(apagado.libro_id);
  await page.goto(`/?sujeto=${encodeURIComponent(apagado.sujeto_id)}&mes=2026-11`);
  await expect(page.locator('[data-bloque="k_ventas"]')).toBeVisible();
  await expect(page.locator('[data-bloque="k_propinas"]')).toHaveCount(0);
  await capturar(page, info, 'inicio-propinas-apagadas');
  await page.goto(`/resultado?libro=${apagado.libro_id}&desde=2026-11&hasta=2026-11`);
  await expect(page.getByRole('heading', { name: 'Resultado del negocio' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Propinas del mes' })).toHaveCount(0);
  await capturar(page, info, 'resultado-propinas-apagadas');

  await page.goto(`/movimientos?libro=${apagado.libro_id}`);
  await expect(page.locator('#filtro-cuenta')).toContainText('Propinas a distribuir');
  await page.getByRole('button', { name: 'Nuevo movimiento manual' }).click();
  const opciones = page.locator('select[name="cuenta_id"]').first().locator('option');
  await expect(opciones.filter({ hasText: 'Propinas a distribuir' })).toHaveCount(0);

  await conPostgres((bd) => bd`insert into public.medios_pago (libro_id, nombre) values (${apagado.libro_id}, 'Mostrador')`);
  await page.goto(`/configuracion/fudo?libro=${apagado.libro_id}`);
  await expect(page.locator('select[name="destino"]').first()).not.toContainText('Propinas a distribuir');

  await page.context().clearCookies();
  const conHistoria = await prepararNegocio(page, { propinas: true });
  await ventaFudo(conHistoria.libro_id);
  await asientoPropinas(page, conHistoria, 'Cobro inventado de propinas', false, true);
  await asientoPropinas(page, conHistoria, 'Reparto inventado de propinas', true, true);
  await operar(page, conHistoria.token, 'configurar_propinas', { libro_id: conHistoria.libro_id, activar: false });
  await page.goto(`/?sujeto=${encodeURIComponent(conHistoria.sujeto_id)}&mes=2026-11`);
  await expect(page.locator('[data-bloque="k_propinas"]')).toBeVisible();
  await page.goto(`/resultado?libro=${conHistoria.libro_id}&desde=2026-11&hasta=2026-11`);
  await expect(page.getByRole('heading', { name: 'Resultado del negocio' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Propinas del mes' })).toBeVisible();
  await capturar(page, info, 'resultado-con-historial-apagado');
});

test('386-8 · Día de Fudo con propinas apagadas: una sola línea, sin frenar ni ofrecer la columna de propina', async ({ page }, info) => {
  const n = await prepararNegocio(page, { propinas: false });
  await ventaFudo(n.libro_id, 120000, 'Mercado Pago QR');
  await page.goto(`/bandeja?libro=${n.libro_id}&mes=2026-11&vista=dia&dia=2026-11-05`);
  await expect(page.getByText('Listo para confirmar')).toBeVisible();
  await expect(page.locator('.pr-linea-dato')).toHaveText('Fudo informa $ 1.200,00 de propina; propinas desactivadas');
  await expect(page.getByRole('columnheader', { name: 'Propina', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /propina se toma de Mercado Pago/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Confirmar el día' })).toBeVisible();
  await capturar(page, info, 'dia-fudo-propina-apagada');
  await page.goto(`/bandeja?libro=${n.libro_id}&mes=2026-11&vista=frenado`);
  await expect(page.getByRole('heading', { name: 'Lo frenado' })).toBeVisible();
  await expect(page.getByText('No hay días frenados.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Propina sin revisar' })).toHaveCount(0);
  await page.goto(`/bandeja?libro=${n.libro_id}&mes=2026-11&vista=propinas`);
  await expect(page.getByRole('heading', { name: 'Revisar propinas en grupo' })).toBeVisible();
  await expect(page.getByText('No hay propinas de Mercado Pago para revisar.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Ventas cobradas por Mercado Pago' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Propinas que no se registran' })).toContainText('Mercado Pago QR');
});

test('386-9 · Personalizar inicio con propinas apagadas: mover conserva el orden visible y k_propinas guardada', async ({ page }) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page, { propinas: false });
  await ventaFudo(n.libro_id);
  await page.goto(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&mes=2026-11`);
  await expect(page.locator('[data-bloque="k_ventas"]')).toBeVisible();
  await expect(page.locator('[data-bloque="k_propinas"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Personalizar inicio' }).click();
  const visibles = async () => page.locator('.inicio-grid [data-bloque]').evaluateAll((bloques) => bloques.map((b) => b.getAttribute('data-bloque')));
  expect((await visibles()).slice(0, 3)).toEqual(['k_ventas', 'k_resultado', 'k_ticket']);
  await page.getByRole('button', { name: 'Mover antes: Ticket promedio' }).click();
  await expect(page.getByRole('status')).toContainText('Orden guardado.');
  expect((await visibles()).slice(0, 3)).toEqual(['k_ventas', 'k_ticket', 'k_resultado']);
  const [tablero] = await conPostgres((bd) => bd<{ bloques: { id: string }[] }[]>`
    select bloques from public.tableros_inicio where libro_id = ${n.libro_id}`);
  expect(tablero.bloques.map((b) => b.id)).toEqual([
    'k_ventas', 'k_ticket', 'k_propinas', 'k_resultado', 'g_ventas_dia', 't_canal', 't_medio_pago', 'g_franja', 'c_cierre',
  ]);
  await page.reload();
  await expect(page.locator('[data-bloque="k_ventas"]')).toBeVisible();
  await expect(page.locator('[data-bloque="k_propinas"]')).toHaveCount(0);
  expect((await visibles()).slice(0, 3)).toEqual(['k_ventas', 'k_ticket', 'k_resultado']);
});

test('386-10 · Pregunta única con libro sin abrir: se responde desde Configuración en Inicio y queda guardado', async ({ page }, info) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page, { abrir: false });
  await page.goto(`/configuracion/propinas?libro=${n.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Las propinas siguen igual que hoy' })).toBeVisible();
  await page.getByRole('link', { name: 'Responder la pregunta en Inicio' }).click();
  await expect(page).toHaveURL(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&propinas=1`);
  await expect(page.getByRole('heading', { name: 'Este libro todavía no se abrió.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toBeVisible();
  await capturar(page, info, 'pregunta-unica-libro-sin-abrir');
  await page.getByRole('radio', { name: /^No, no maneja propinas/ }).check();
  await page.getByRole('button', { name: 'Confirmar respuesta' }).click();
  await expect(page.getByRole('status')).toContainText('Café Ejemplo quedó con las propinas desactivadas.');
  const [fila] = await conPostgres((bd) => bd<{ propinas_estado: string; propinas_origen: string }[]>`
    select propinas_estado, propinas_origen from public.libros where id = ${n.libro_id}`);
  expect(fila).toEqual({ propinas_estado: 'desactivadas', propinas_origen: 'dueno' });
  await page.goto(`/configuracion/propinas?libro=${n.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Las propinas están desactivadas' })).toBeVisible();
});

test('386-11 · Error al desactivar que el refresco no refleja: muestra el mensaje real del motor', async ({ page }, info) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page, { propinas: true });
  const { caja } = await cuentasDe(page, n);
  const lista = await (await page.request.get(`/api/v1/libros/${n.libro_id}/cuentas`, { headers: n.headers })).json() as { id: string; codigo: string }[];
  const ventas = lista.find((c) => c.codigo === '4.1.01')!.id;
  const fija = '11111111-1111-4111-8111-111111111111';
  await operar(page, n.token, 'registrar_asiento', {
    libro_id: n.libro_id, fecha: '2026-11-06', tipo: 'manual', motivo: 'Clave usada en un asiento inventado',
    renglones: [{ cuenta_id: caja, debe: '100,00' }, { cuenta_id: ventas, haber: '100,00' }],
  }, fija);
  await page.goto(`/configuracion/propinas?libro=${n.libro_id}&paso=desactivar`);
  await expect(page.getByRole('heading', { name: '¿Querés desactivar las propinas?' })).toBeVisible();
  // React genera la clave al hidratar: esperar que tome el control evita que pise la clave fija.
  await page.waitForFunction(() => {
    const formulario = document.querySelector('.pr-acciones-form');
    return formulario !== null && Object.keys(formulario).some((clave) => clave.startsWith('__reactProps$'));
  });
  const clave = page.locator('input[name="clave"]');
  await clave.evaluate((campo, valor) => { (campo as HTMLInputElement).value = valor; }, fija);
  await expect(clave).toHaveValue(fija);
  await page.getByRole('button', { name: 'Sí, desactivar propinas' }).click();
  await expect(page.locator('.pr-acciones-form').getByRole('alert')).toContainText('conflicto con datos existentes');
  await expect(page.getByRole('heading', { name: '¿Querés desactivar las propinas?' })).toBeVisible();
  expect((await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`))[0].propinas_estado).toBe('activadas');
  await capturar(page, info, 'confirmar-apagar-error');
});

test('386-12 · Apagar impedido por saldo entregado de más: explica el signo y los caminos correctos', async ({ page }, info) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page, { propinas: true });
  const url = `/configuracion/propinas?libro=${n.libro_id}`;
  await page.goto(`${url}&paso=desactivar`);
  await expect(page.getByRole('heading', { name: '¿Querés desactivar las propinas?' })).toBeVisible();
  await asientoPropinas(page, n, 'Reparto inventado de más', true);
  await page.getByRole('button', { name: 'Sí, desactivar propinas' }).click();
  await expect(page.getByRole('heading', { name: 'No se puede desactivar' })).toBeVisible();
  await expect(page.getByText('Se entregó más de lo registrado como cobrado en Propinas a distribuir.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Propinas a distribuir tiene $ 1.200,00 entregado de más' })).toBeVisible();
  await expect(page.getByText('Si la salida se cargó dos veces o no era de propinas, revertí ese asiento en Movimientos.')).toBeVisible();
  await expect(page.getByText('Si falta registrar una propina que sí entró, registrala.')).toBeVisible();
  await expect(page.getByText('Si se entregó de más, dejá las propinas activadas hasta que las próximas lo compensen.')).toBeVisible();
  await expect(page.getByText('Propinas entregadas de más', { exact: true })).toBeVisible();
  await expect(page.getByText('Propinas entregado de más', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/registrá la entrega con su fecha/)).toHaveCount(0);
  await expect(page.getByText(/entregala y registrala/)).toHaveCount(0);
  await expect(page.getByText(/e intentá desactivar de nuevo/)).toBeVisible();
  await capturar(page, info, 'apagar-impedido-saldo-de-mas');
  expect((await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`))[0].propinas_estado).toBe('activadas');
});

test('386-13 · Saldos iniciales: con propinas apagadas no ofrecen la cuenta y sin responder sí', async ({ page }) => {
  test.setTimeout(180_000);
  await prepararNegocio(page, { propinas: false, abrir: false });
  await page.goto('/empezar/primer-dia');
  await expect(page.getByRole('heading', { name: '¿Desde qué día llevás finperz?' })).toBeVisible();
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  const primerDia = await page.locator('.apertura-otra-fila select').first().locator('option').allTextContents();
  expect(primerDia.some((texto) => texto.includes('Propinas a distribuir'))).toBe(false);

  await page.context().clearCookies();
  await prepararNegocio(page, { abrir: false });
  await page.goto('/empezar/primer-dia');
  await expect(page.getByRole('heading', { name: '¿Desde qué día llevás finperz?' })).toBeVisible();
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  const sinResponder = await page.locator('.apertura-otra-fila select').first().locator('option').allTextContents();
  expect(sinResponder.some((texto) => texto.includes('Propinas a distribuir'))).toBe(true);

  await page.context().clearCookies();
  const abierto = await prepararNegocio(page, { propinas: false });
  await page.goto(`/configuracion/inicio-libro?libro=${abierto.libro_id}`);
  await page.getByRole('button', { name: 'Cambiar fecha de inicio' }).click();
  await page.locator('#nueva-fecha').fill('2026-09-01');
  await page.getByRole('button', { name: 'Seguir: saldos' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeVisible();
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  const inicioLibro = await page.getByLabel('Cuenta', { exact: true }).locator('option').allTextContents();
  expect(inicioLibro.some((texto) => texto.includes('Propinas a distribuir'))).toBe(false);
});

test('386-14 · Estado detectado con saldo y pendientes: muestra signo y pendientes sin llamar listas a las dudosas', async ({ page }, info) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page, { propinas: true });
  await pensanPendientes(n.libro_id, 1, 0);
  await asientoPropinas(page, n, 'Cobro inventado de propinas');
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.libros disable trigger user`;
    await tx`update public.libros set propinas_origen = 'detectada', propinas_por = null, propinas_en = null where id = ${n.libro_id}`;
    await tx`alter table public.libros enable trigger user`;
  }));
  await page.goto(`/configuracion/propinas?libro=${n.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Ya usás propinas' })).toBeVisible();
  const detectado = page.locator('main p').filter({ hasText: 'Encontramos $ 1.200,00 por entregar en Propinas a distribuir' });
  await expect(detectado).toContainText('1 propina de Mercado Pago pendiente de registrar');
  await expect(page.getByText(/listas para registrar/)).toHaveCount(0);
  await expect(page.getByText(/al detectar propinas en la empresa/)).toBeVisible();
  await capturar(page, info, 'config-detectada-con-pendientes');
});

test('386-15 · Pregunta única: la clave de idempotencia cambia según la opción elegida', async ({ page }) => {
  const n = await prepararNegocio(page);
  await page.goto(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&mes=2026-11`);
  await expect(page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toBeVisible();
  const clave = page.locator('input[name="clave"]');
  await page.getByRole('radio', { name: /^Sí, maneja propinas/ }).check();
  const claveSi = await clave.inputValue();
  await page.getByRole('radio', { name: /^No, no maneja propinas/ }).check();
  const claveNo = await clave.inputValue();
  expect(claveSi).toMatch(/^[0-9a-f-]{36}$/);
  expect(claveNo).toMatch(/^[0-9a-f-]{36}$/);
  expect(claveNo).not.toBe(claveSi);
  await page.getByRole('radio', { name: /^Sí, maneja propinas/ }).check();
  await expect(clave).toHaveValue(claveSi);
});

test('386-16 · Pregunta única: doble envío con rechazo deja un solo pedido y permite reenviar', async ({ page }) => {
  test.setTimeout(120_000);
  const n = await prepararNegocio(page);
  await pensanPendientes(n.libro_id, 0, 1);
  await page.goto(`/?sujeto=${encodeURIComponent(n.sujeto_id)}&mes=2026-11`);
  await expect(page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toBeVisible();
  await page.getByRole('radio', { name: /^No, no maneja propinas/ }).check();
  const solicitudes: string[] = [];
  const respuestas: number[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/') solicitudes.push(r.postData() ?? '');
  });
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && new URL(r.url()).pathname === '/') respuestas.push(r.status());
  });
  await page.locator('form.pr-form').evaluate((form) => {
    const formulario = form as HTMLFormElement;
    formulario.requestSubmit();
    formulario.requestSubmit();
  });
  await expect(page.locator('main').getByRole('alert')).toContainText('No se pueden desactivar las propinas: hay 1 salida de caja contra Propinas pendientes');
  await expect(page.locator('main').getByRole('alert')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Confirmar respuesta' })).toBeEnabled();
  await page.waitForLoadState('networkidle');
  expect(solicitudes, 'El segundo disparo no se encola si el primero fue rechazado.').toHaveLength(1);
  expect(respuestas).toEqual([200]);
  await expect(page.getByRole('radio', { name: /^No, no maneja propinas/ })).toBeChecked();

  const radioSi = page.getByRole('radio', { name: /^Sí, maneja propinas/ });
  await radioSi.focus();
  await page.keyboard.press('Space');
  await expect(radioSi).toBeChecked();
  await expect(radioSi).toBeFocused();
  await expect(page.locator('main').getByRole('alert')).not.toBeFocused();
  await page.getByRole('button', { name: 'Confirmar respuesta' }).click();
  await expect(page.getByRole('status')).toContainText('Café Ejemplo quedó con las propinas activadas.');
  await expect.poll(() => solicitudes.length).toBe(2);
  const [fila] = await conPostgres((bd) => bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro_id}`);
  expect(fila.propinas_estado).toBe('activadas');
});

test('386-17 · Pregunta única: al cambiar de empresa en Inicio no se conserva la respuesta anterior', async ({ page }) => {
  test.setTimeout(120_000);
  const { cafe, panaderia } = await prepararDosNegocios(page);
  await page.goto(`/?sujeto=${encodeURIComponent(cafe.sujeto_id)}`);
  await expect(page.getByRole('heading', { name: '¿Café Ejemplo maneja propinas?' })).toBeVisible();
  await page.getByRole('radio', { name: /^No, no maneja propinas/ }).check();
  await page.getByRole('button', { name: 'Confirmar respuesta' }).click();
  await expect(page.getByRole('status')).toContainText('Café Ejemplo quedó con las propinas desactivadas.');

  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: /^Panadería Ejemplo, Comercio/ }).click();
  await expect(page).toHaveURL(new RegExp(`\\?sujeto=${panaderia.sujeto_id}$`));
  await expect(page.getByRole('heading', { name: '¿Panadería Ejemplo maneja propinas?' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /^No, no maneja propinas/ })).not.toBeChecked();
  await expect(page.getByText('Listo: guardamos tu respuesta')).toHaveCount(0);
  await expect(page.getByText(/Panadería Ejemplo quedó con las propinas/)).toHaveCount(0);
  const [filaPanaderia] = await conPostgres((bd) => bd<{ propinas_estado: string }[]>`
    select propinas_estado from public.libros where id = ${panaderia.libro_id}`);
  expect(filaPanaderia.propinas_estado).toBe('sin_responder');
});
