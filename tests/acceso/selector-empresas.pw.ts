// R1.3b (#191): selector de empresas en tirita y desplegable. Datos inventados: Café Ejemplo y Panadería Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

function operador(page: Page) {
  return async (operacion: string, datos: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
      data: datos,
    });
    expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
    return respuesta.json();
  };
}

async function abrirNegocio(operar: (operacion: string, datos: object) => Promise<unknown>, libroId: string) {
  await operar('guardar_mapa_cobro', { libro_id: libroId });
  await operar('guardar_stock_inicial', { libro_id: libroId, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
}

async function crearDosEmpresas(page: Page, profesionalEmail?: string) {
  await completarIngreso(page, 'Ana Ejemplo');
  const operar = operador(page);
  await operar('responder_vos', {
    nombre: 'Ana Ejemplo',
    profesionales: profesionalEmail ? [{ correo: profesionalEmail }] : [],
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const cafe = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: cafe.sujeto_id,
    estructura,
    empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }] },
  });
  const token = await tokenDePrueba(page);
  const cabecera = { Authorization: 'Bearer ' + token };
  const lista = await page.request.get('/api/v1/sujetos', { headers: cabecera });
  expect(lista.status()).toBe(200);
  const sujetos = await lista.json() as { id: string; nombre: string }[];
  const panaderiaSujeto = sujetos.find((sujeto) => sujeto.nombre === 'Panadería Ejemplo');
  expect(panaderiaSujeto).toBeDefined();
  const detalle = await page.request.get(`/api/v1/sujetos/${panaderiaSujeto!.id}`, { headers: cabecera });
  expect(detalle.status()).toBe(200);
  const libroId = (await detalle.json() as { libros: { id: string }[] }).libros[0].id;
  const panaderia = { sujeto_id: panaderiaSujeto!.id, libro_id: libroId };
  await operar('responder_negocio', {
    sujeto_id: panaderia.sujeto_id, lleva_negocio: true, tipo_negocio: 'comercio',
    nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operar('guardar_estructura', { sujeto_id: panaderia.sujeto_id, estructura });
  await abrirNegocio(operar, cafe.libro_id);
  await abrirNegocio(operar, panaderia.libro_id);
  return { cafe, panaderia };
}

async function configurarNegocio(page: Page, nombreNegocio: string, tipoNegocio: string, profesionalEmail?: string) {
  const operar = operador(page);
  await operar('responder_vos', {
    nombre: 'Titular Inventado',
    profesionales: profesionalEmail ? [{ correo: profesionalEmail }] : [],
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: tipoNegocio, nombre: nombreNegocio,
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await abrirNegocio(operar, negocio.libro_id);
  return negocio;
}

async function aceptarInvitacion(page: Page, sujetoId: string) {
  const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(page) };
  const pendientes = await page.request.get('/api/v1/invitaciones', { headers: cabecera });
  expect(pendientes.status()).toBe(200);
  const invitacion = (await pendientes.json() as { id: string; sujeto_id: string }[])
    .find((item) => item.sujeto_id === sujetoId);
  expect(invitacion, 'La invitación al negocio existe.').toBeDefined();
  const aceptada = await page.request.post('/api/v1/invitaciones', {
    headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion!.id },
  });
  expect(aceptada.status()).toBe(201);
}

async function sinDesborde(page: Page, ancho: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(ancho);
}

test('R1.3b (#191) · dos empresas: tirita, desplegable y cambio conservando la pantalla', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { cafe, panaderia } = await crearDosEmpresas(page);

  await page.goto(`/?sujeto=${encodeURIComponent(cafe.sujeto_id)}`);
  const rail = page.getByRole('navigation', { name: 'Empresas' });
  await expect(rail).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Elegir negocio' })).toHaveCount(0);
  await expect(rail.getByRole('link')).toHaveCount(2);
  const railCafe = rail.getByRole('link', { name: 'Café Ejemplo', exact: true });
  const railPanaderia = rail.getByRole('link', { name: 'Panadería Ejemplo', exact: true });
  await expect(railCafe).toHaveAttribute('aria-current', 'true');
  await expect(railCafe).toHaveAttribute('title', 'Café Ejemplo');
  await expect(railPanaderia).not.toHaveAttribute('aria-current', 'true');
  await expect(railPanaderia).toHaveAttribute('title', 'Panadería Ejemplo');
  const marcas = await railCafe.evaluate((elemento) => {
    const sonda = document.createElement('span');
    sonda.style.color = 'var(--fuego)';
    document.body.append(sonda);
    const fuego = getComputedStyle(sonda).color;
    sonda.remove();
    const estilo = getComputedStyle(elemento);
    const barra = getComputedStyle(elemento, '::before');
    return { fuego, borde: estilo.borderTopColor, barra: barra.backgroundColor, anchoBarra: parseFloat(barra.width) };
  });
  expect(marcas.borde).toBe(marcas.fuego);
  expect(marcas.barra).toBe(marcas.fuego);
  expect(marcas.anchoBarra).toBeGreaterThan(0);

  const disparador = page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true });
  await expect(disparador).toBeVisible();
  await expect(disparador).toHaveAttribute('title', 'Café Ejemplo');
  await expect(disparador).toHaveAttribute('aria-expanded', 'false');
  await expect(disparador).not.toHaveAttribute('aria-pressed');
  await expect(disparador).not.toHaveAttribute('aria-haspopup');
  await expect(disparador).toContainText('Empresa activa');

  // Desde el desplegable en Inicio: cambia ?sujeto= y los datos visibles.
  await disparador.click();
  await expect(disparador).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('Tus empresas', { exact: true })).toBeVisible();
  const opcionCafe = page.getByRole('link', { name: 'Café Ejemplo, Gastronomía, empresa activa', exact: true });
  const opcionPanaderia = page.getByRole('link', { name: 'Panadería Ejemplo, Comercio', exact: true });
  await expect(opcionCafe).toHaveAttribute('aria-current', 'true');
  await expect(opcionCafe.locator('.selector-check')).toBeVisible();
  await expect(opcionPanaderia).not.toHaveAttribute('aria-current', 'true');
  await expect(opcionPanaderia.locator('.selector-check')).toHaveCount(0);
  await expect(opcionPanaderia).toContainText('Panadería Ejemplo');
  await expect(opcionPanaderia).toContainText('Comercio');
  await expect(opcionPanaderia).toHaveAttribute('title', 'Panadería Ejemplo');
  await opcionPanaderia.click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:3000/\\?sujeto=${panaderia.sujeto_id}$`));
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Panadería Ejemplo');
  await expect(railPanaderia).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: 'Panadería Ejemplo, empresa activa', exact: true })).toBeVisible();

  // Desde la tirita en Inicio: vuelve a Café Ejemplo.
  await railCafe.click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:3000/\\?sujeto=${cafe.sujeto_id}$`));
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Café Ejemplo');

  // En otra pantalla: conserva la ruta y cambia ?libro= desde el desplegable y desde la tirita.
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await menu.getByRole('link', { name: 'Libro diario', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${cafe.libro_id}`));
  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: 'Panadería Ejemplo, Comercio', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${panaderia.libro_id}`));
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Panadería Ejemplo');
  await page.getByRole('navigation', { name: 'Empresas' }).getByRole('link', { name: 'Café Ejemplo', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${cafe.libro_id}`));
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Café Ejemplo');
});

test('R1.3b (#191) · teclado completo del desplegable y foco al salir', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { cafe, panaderia } = await crearDosEmpresas(page);
  await page.goto(`/movimientos?libro=${encodeURIComponent(cafe.libro_id)}`);

  const disparador = page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true });
  const opcionCafe = page.getByRole('link', { name: 'Café Ejemplo, Gastronomía, empresa activa', exact: true });
  const opcionPanaderia = page.getByRole('link', { name: 'Panadería Ejemplo, Comercio', exact: true });

  await disparador.focus();
  await page.keyboard.press('Enter');
  await expect(disparador).toHaveAttribute('aria-expanded', 'true');
  await expect(opcionCafe).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(opcionPanaderia).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(opcionCafe).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(opcionPanaderia).toBeFocused();
  await page.keyboard.press('Home');
  await expect(opcionCafe).toBeFocused();
  await page.keyboard.press('End');
  await expect(opcionPanaderia).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(disparador).toHaveAttribute('aria-expanded', 'false');
  await expect(disparador).toBeFocused();
  await expect(page.locator('.selector-panel')).toHaveCount(0);

  // Space abre y enfoca la opción activa; Tab fuera cierra sin atrapar el foco.
  await page.keyboard.press('Space');
  await expect(disparador).toHaveAttribute('aria-expanded', 'true');
  await expect(opcionCafe).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(opcionPanaderia).toBeFocused();
  await expect(disparador).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(page.locator('.selector-panel')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Menú del negocio' }).getByRole('link', { name: 'Inicio', exact: true })).toBeFocused();

  // ArrowDown en el disparador abre, recorre con flechas y Enter navega y cierra.
  await disparador.focus();
  await page.keyboard.press('ArrowDown');
  await expect(disparador).toHaveAttribute('aria-expanded', 'true');
  await expect(opcionCafe).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(opcionPanaderia).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${panaderia.libro_id}`));
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Panadería Ejemplo, empresa activa', exact: true })).toHaveAttribute('aria-expanded', 'false');

  // Clic fuera cierra el desplegable.
  const disparadorPanaderia = page.getByRole('button', { name: 'Panadería Ejemplo, empresa activa', exact: true });
  await disparadorPanaderia.click();
  await expect(page.locator('.selector-panel')).toBeVisible();
  await page.locator('.contenido h1').click();
  await expect(page.locator('.selector-panel')).toHaveCount(0);
  await expect(disparadorPanaderia).toHaveAttribute('aria-expanded', 'false');
});

test('R1.3b (#191) · nueva cuenta no deja cambiar a una empresa donde no sos dueño', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const profesional = await cuentaInventada('Persona Propia');
  await entrarConUsuario(page, profesional);
  const propio = await configurarNegocio(page, 'Café Propio', 'gastronomia');

  const contextoAjeno = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  let ajeno: { sujeto_id: string; libro_id: string };
  try {
    const paginaAjena = await contextoAjeno.newPage();
    const titularAjeno = await cuentaInventada('Titular Ajeno');
    await entrarConUsuario(paginaAjena, titularAjeno);
    ajeno = await configurarNegocio(paginaAjena, 'Panadería Ajena', 'comercio', profesional.email);
    await aceptarInvitacion(page, ajeno.sujeto_id);
  } finally {
    await contextoAjeno.close();
  }

  await page.goto(`/configuracion/cuentas/nueva?libro=${encodeURIComponent(propio.libro_id)}`);
  await expect(page.getByRole('heading', { name: 'Nueva cuenta', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Café Propio, empresa activa', exact: true }).click();
  const opcionAjena = page.getByRole('link', { name: 'Panadería Ajena, Comercio', exact: true });
  await expect(opcionAjena).toBeVisible();
  await opcionAjena.click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:3000/\\?sujeto=${ajeno.sujeto_id}$`));
  await expect(page.getByRole('heading', { name: 'Todavía no abriste ningún mes. Arrancá por el primero.' })).toBeVisible();
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Panadería Ajena');
  await expect(page.getByRole('heading', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);
});

test('R1.3b (#191) · aislamiento: el invitado solo ve la empresa a la que pertenece', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const invitado = await cuentaInventada('Beto Ejemplo');
  const { cafe } = await crearDosEmpresas(page, invitado.email);

  const contextoInvitado = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const paginaInvitado = await contextoInvitado.newPage();
    await entrarConUsuario(paginaInvitado, invitado);
    await aceptarInvitacion(paginaInvitado, cafe.sujeto_id);
    await paginaInvitado.goto('/');
    const rail = paginaInvitado.getByRole('navigation', { name: 'Empresas' });
    await expect(rail.getByRole('link')).toHaveCount(1);
    await expect(rail.getByRole('link', { name: 'Café Ejemplo', exact: true })).toHaveAttribute('aria-current', 'true');
    await expect(paginaInvitado.getByText('Panadería Ejemplo')).toHaveCount(0);
    const disparador = paginaInvitado.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true });
    await disparador.click();
    await expect(paginaInvitado.locator('.selector-opcion')).toHaveCount(1);
    await expect(paginaInvitado.locator('.selector-opcion')).toContainText('Café Ejemplo');
    await expect(paginaInvitado.getByText('Panadería Ejemplo')).toHaveCount(0);
  } finally {
    await contextoInvitado.close();
  }
});

test('R1.3b (#191) · 1280×900 y 375×812: sin desborde y capturas en claro y oscuro', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await crearDosEmpresas(page);
  await page.goto('/');

  const rails = page.getByRole('navigation', { name: 'Empresas' });
  const disparador = page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true });
  await expect(rails).toBeVisible();
  await expect(disparador).toBeVisible();
  await sinDesborde(page, 1280);
  const escritorio = await page.evaluate(() => {
    const disposicion = document.querySelector('.disposicion-libro')!;
    const rail = disposicion.querySelector('.rail-empresas')!.getBoundingClientRect();
    const columna = disposicion.querySelector('.columna-menu')!.getBoundingClientRect();
    const contenido = disposicion.querySelector('.contenido')!.getBoundingClientRect();
    return { rail: rail.width, columna: columna.width, contenido: contenido.width, columnas: getComputedStyle(disposicion).gridTemplateColumns };
  });
  expect(escritorio.rail).toBe(68);
  expect(escritorio.columna).toBeGreaterThanOrEqual(280);
  expect(escritorio.columna).toBeLessThanOrEqual(320);
  expect(escritorio.contenido).toBeGreaterThan(0);
  expect(escritorio.columnas.split(' ')).toHaveLength(3);
  await page.screenshot({ path: info.outputPath('selector-escritorio-claro-cerrado.png'), animations: 'disabled', fullPage: true });

  await disparador.click();
  await expect(page.getByText('Tus empresas', { exact: true })).toBeVisible();
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('selector-escritorio-claro-abierto.png'), animations: 'disabled', fullPage: true });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('selector-escritorio-oscuro-cerrado.png'), animations: 'disabled', fullPage: true });
  await disparador.click();
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('selector-escritorio-oscuro-abierto.png'), animations: 'disabled', fullPage: true });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(rails).toBeVisible();
  await expect(page.getByRole('button', { name: 'Menú', exact: true })).toBeVisible();
  await sinDesborde(page, 375);
  const railMovil = (await page.locator('.rail-empresas').boundingBox())!;
  expect(railMovil.width).toBe(52);
  await page.screenshot({ path: info.outputPath('selector-celular-claro-cerrado.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await expect(page.getByText('Tus empresas', { exact: true })).toBeVisible();
  await sinDesborde(page, 375);
  await page.screenshot({ path: info.outputPath('selector-celular-claro-abierto.png'), animations: 'disabled', fullPage: true });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await sinDesborde(page, 375);
  await page.screenshot({ path: info.outputPath('selector-celular-oscuro-cerrado.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await expect(page.getByText('Tus empresas', { exact: true })).toBeVisible();
  await sinDesborde(page, 375);
  await page.screenshot({ path: info.outputPath('selector-celular-oscuro-abierto.png'), animations: 'disabled', fullPage: true });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
});
