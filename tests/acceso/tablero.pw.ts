// R0-F · tablero vacío y textos. Datos inventados: Ana, Café Ejemplo, Panadería Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, cuentaInventada, entrarConUsuario, responderCuestionarioSinNegocio, tokenDePrueba } from './ayudas';

async function operar(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

// Primer día del mes anterior: siempre en el pasado.
const arranque = (() => {
  const dia = new Date(Date.now() - 3 * 3600_000);
  return new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
})();
const enArgentino = arranque.split('-').reverse().join('/');
const fiscal = {
  cuit: '20-12345678-6', razon_social: 'Ana Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};

const estructura = (puntoVenta = 'fudo', soloDelivery = false) => ({
  locales: { cantidad: 1, detalle: [] }, punto_venta: puntoVenta, quiere_probar_punto_venta: false,
  bancos: ['Banco Norte'], billeteras: ['Mercado Pago'], tarjetas: [],
  cobros: soloDelivery ? [] : ['efectivo', 'mercado_pago_qr'],
  ecommerce: [], delivery: soloDelivery ? ['pedidosya'] : [],
});

async function negocioAbierto(page: Page, opciones: { fiscal: boolean; stock: boolean; profesional?: string; puntoVenta?: string; soloDelivery?: boolean }) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', {
    nombre: 'Ana', profesionales: opciones.profesional ? [{ correo: opciones.profesional, aprobar_cierre: false }] : [],
  });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: opciones.fiscal ? 'ahora' : 'despues', ...(opciones.fiscal ? { fiscal } : {}),
  });
  await operar(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura: estructura(opciones.puntoVenta, opciones.soloDelivery) });
  await operar(page, 'guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar(page, 'guardar_stock_inicial', opciones.stock
    ? { libro_id: negocio.libro_id, modo: 'total', total_centavos: '120000000' }
    : { libro_id: negocio.libro_id, modo: 'despues' });
  return negocio as { sujeto_id: string; libro_id: string };
}
const abrir = (page: Page, libro: string) => operar(page, 'abrir_libro', {
  libro_id: libro, fecha_arranque: arranque, confirma_condicion_desde_arranque: true,
  saldos: [{ fila: 'caja', centavos: '18000000' }],
});

test('1 · Sin negocio: el tablero dice qué guardamos y qué llega después', async ({ page }, informacion) => {
  await completarIngreso(page);
  await responderCuestionarioSinNegocio(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Guardamos tus respuestas.' })).toBeVisible();
  await expect(page.getByText('No cargaste cuentas: podés hacerlo cuando quieras.')).toBeVisible();
  await expect(page.getByText('En esta versión finperz lleva el libro del negocio. Te avisamos cuando llegue el libro personal.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Tengo un negocio: cargarlo/ })).toHaveAttribute('href', '/empezar/negocio');
  await expect(page.getByText(/Hola, /)).toHaveCount(0);
  await page.screenshot({ path: informacion.outputPath('tablero-sin-negocio.png'), animations: 'disabled', fullPage: true });
});

test('2 · Con el libro sin abrir, el inicio lleva al primer día', async ({ page }) => {
  await negocioAbierto(page, { fiscal: true, stock: true });
  await page.goto('/');
  await expect(page, 'Con el libro sin abrir, el inicio lleva al primer día.').toHaveURL('/empezar/primer-dia');
});

test('3 · Libro abierto sin pendientes: tablero vacío, un solo botón fuego y sin saludo', async ({ page }, informacion) => {
  const negocio = await negocioAbierto(page, { fiscal: true, stock: true });
  await abrir(page, negocio.libro_id);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Todavía no abriste ningún mes. Arrancá por el primero.' })).toBeVisible();
  await expect(page.getByText('El libro arranca el ' + enArgentino + ', con la apertura cuadrada.')).toBeVisible();
  await expect(page.getByText(/\d+ controles? armados? a partir de tu mapa\./)).toBeVisible();
  // Lo único pendiente es el aviso amable de invitar al contador: no hay stock ni datos fiscales por completar.
  await expect(page.locator('[data-pendiente]')).toHaveCount(1);
  await expect(page.locator('[data-pendiente="profesional"]')).toContainText('Ya podés invitar a tu contador.');
  const importar = page.getByRole('link', { name: 'Importar desde Fudo' });
  await expect(importar, 'Con Fudo, el botón de Inicio lleva a Importar Fudo.').toHaveAttribute('href', `/importar/fudo?libro=${negocio.libro_id}`);
  await expect(page.getByRole('button', { name: /^Abrir / })).toHaveCount(0);
  await expect(page.getByText('Abrir el mes llega con el próximo recorrido: la caja.')).toHaveCount(0);
  await expect(page.locator('.boton--fuego')).toHaveCount(1);
  await expect(page.getByText(/Hola, /)).toHaveCount(0);
  await expect(page.getByRole('note')).toHaveCount(0);
  await expect(page.getByText(/Foto B&N surrealista|PLACEHOLDER/)).toHaveCount(0);
  await page.screenshot({ path: informacion.outputPath('tablero-vacio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: informacion.outputPath('tablero-vacio-390.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await importar.click();
  await expect(page).toHaveURL(`/importar/fudo?libro=${negocio.libro_id}`);
  await expect(page.getByRole('heading', { name: /^Paso 1 · / })).toBeVisible();
});

test('3b · Sin Fudo, el botón de Inicio es Cargar desde una planilla y llega a la pantalla', async ({ page }) => {
  const negocio = await negocioAbierto(page, { fiscal: true, stock: true, puntoVenta: 'otro' });
  await abrir(page, negocio.libro_id);
  await page.goto('/');
  const planilla = page.getByRole('link', { name: 'Cargar desde una planilla' });
  await expect(planilla).toHaveAttribute('href', `/importar/planilla?libro=${negocio.libro_id}`);
  await expect(page.getByRole('link', { name: 'Importar desde Fudo' })).toHaveCount(0);
  await planilla.click();
  await expect(page).toHaveURL(`/importar/planilla?libro=${negocio.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Importá muchos movimientos de una vez.' })).toBeVisible();
});

test('3c · Solo delivery con Fudo: el botón de Inicio es Importar desde Fudo', async ({ page }) => {
  const negocio = await negocioAbierto(page, { fiscal: true, stock: true, soloDelivery: true });
  await abrir(page, negocio.libro_id);
  await page.goto('/');
  const importar = page.getByRole('link', { name: 'Importar desde Fudo' });
  await expect(importar, 'Aunque el mapa de solo delivery no nombre a Fudo, la estructura sí lo elige.')
    .toHaveAttribute('href', `/importar/fudo?libro=${negocio.libro_id}`);
  await expect(page.getByRole('link', { name: 'Cargar desde una planilla' })).toHaveCount(0);
  await importar.click();
  await expect(page).toHaveURL(`/importar/fudo?libro=${negocio.libro_id}`);
  await expect(page.getByRole('heading', { name: /^Paso 1 · / })).toBeVisible();
});

test('4 · Con stock y datos fiscales para después, los pendientes aparecen con su enlace', async ({ page }, informacion) => {
  const negocio = await negocioAbierto(page, { fiscal: false, stock: false });
  await abrir(page, negocio.libro_id);
  await page.goto('/');
  await expect(page.locator('[data-pendiente="stock"]'), 'El stock para después aparece como pendiente.')
    .toContainText('Falta el stock inicial: podés cargar el mes, pero no cerrarlo sin él.');
  await expect(page.locator('[data-pendiente="stock"]').getByRole('link', { name: 'Cargar tu stock inicial' }))
    .toHaveAttribute('href', '/empezar/stock');
  const fiscales = page.locator('[data-pendiente="datos_fiscales"]');
  await expect(fiscales).toContainText('Falta tu condición fiscal: mientras tanto registramos por el total y sin cuentas de IVA. Completala cuando quieras.');
  await expect(fiscales).toHaveClass('hecho-lista-pendiente');
  expect(await fiscales.evaluate((el) => getComputedStyle(el, '::before').content), 'Lo pendiente lleva círculo, no tilde.')
    .toBe('"○"');
  await expect(page.locator('[data-pendiente="stock"]')).toHaveClass('hecho-lista-pendiente');
  const profesional = page.locator('[data-pendiente="profesional"]');
  await expect(profesional).not.toHaveClass('hecho-lista-pendiente');
  expect(await profesional.evaluate((el) => getComputedStyle(el, '::before').content), 'Lo que ya está disponible lleva tilde.')
    .toBe('"✓"');
  await expect(fiscales.getByRole('link', { name: 'Completar datos fiscales' })).toHaveAttribute('href', '/empezar/datos-fiscales');
  await page.screenshot({ path: informacion.outputPath('tablero-con-pendientes.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: informacion.outputPath('tablero-con-pendientes-390.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
});

test('5 · El tablero se ve en claro y oscuro, con foco visible y sin saludo', async ({ page }) => {
  const negocio = await negocioAbierto(page, { fiscal: true, stock: true });
  await abrir(page, negocio.libro_id);
  await page.goto('/');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.getByRole('heading', { name: /Todavía no abriste/ })).toBeVisible();
  await page.keyboard.press('Tab');
  const foco = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
  expect(foco).not.toBe('none');
});

test('6 · Salir desde el tablero cierra la sesión', async ({ page }) => {
  const negocio = await negocioAbierto(page, { fiscal: true, stock: true });
  await abrir(page, negocio.libro_id);
  await page.goto('/');
  await page.getByRole('button', { name: 'Salir' }).click();
  await expect(page.getByRole('heading', { name: /Todavía no abriste/ })).toHaveCount(0);
});

test('7 · Profesional invitado sin aprobar el cierre: entra al tablero, ve el aviso y no puede aprobar', async ({ page, browser }, informacion) => {
  const profesional = await cuentaInventada('Beto Ejemplo');
  const negocio = await negocioAbierto(page, { fiscal: true, stock: true, profesional: profesional.email });
  await abrir(page, negocio.libro_id);

  const contexto = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const paginaProfesional = await contexto.newPage();
    await entrarConUsuario(paginaProfesional, profesional);
    const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(paginaProfesional) };
    const pendientes = await paginaProfesional.request.get('/api/v1/invitaciones', { headers: cabecera });
    expect(pendientes.status()).toBe(200);
    const [invitacion] = await pendientes.json();
    expect(invitacion.sujeto_id).toBe(negocio.sujeto_id);
    const aceptada = await paginaProfesional.request.post('/api/v1/invitaciones', {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    });
    expect(aceptada.status()).toBe(201);

    await paginaProfesional.goto('/');
    await expect(paginaProfesional.getByRole('heading', { name: 'Todavía no abriste ningún mes. Arrancá por el primero.' }),
      'El profesional invitado entra al tablero del negocio.').toBeVisible();
    await expect(paginaProfesional.getByRole('note'), 'El profesional ve el aviso de que no aprueba el cierre.')
      .toHaveText('Entraste como profesional de Café Ejemplo: ves todo, pero no podés aprobar el cierre del mes.');
    await expect(paginaProfesional.getByRole('link', { name: 'Importar desde Fudo' }),
      'Quien no tiene permiso para importar no ve el enlace.').toHaveCount(0);
    await expect(paginaProfesional.getByRole('link', { name: 'Cargar desde una planilla' })).toHaveCount(0);
    await expect(paginaProfesional.getByText('El libro arranca el ' + enArgentino + ', con la apertura cuadrada.')).toBeVisible();
    await paginaProfesional.screenshot({ path: informacion.outputPath('tablero-profesional.png'), animations: 'disabled', fullPage: true });
  } finally {
    await contexto.close();
  }
});
