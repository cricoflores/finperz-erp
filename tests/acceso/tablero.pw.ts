// R0-F · tablero vacío y textos. Datos inventados: Ana, Café Ejemplo, Panadería Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, responderCuestionarioSinNegocio, tokenDePrueba } from './ayudas';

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

async function negocioAbierto(page: Page, opciones: { fiscal: boolean; stock: boolean }) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: opciones.fiscal ? 'ahora' : 'despues', ...(opciones.fiscal ? { fiscal } : {}),
  });
  await operar(page, 'guardar_estructura', {
    sujeto_id: negocio.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Norte'], billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo', 'mercado_pago_qr'],
      ecommerce: [], delivery: [],
    },
  });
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

test('2 · Con el libro sin abrir, el inicio lleva al resumen del recorrido', async ({ page }) => {
  await negocioAbierto(page, { fiscal: true, stock: true });
  await page.goto('/');
  await expect(page, 'Con el libro sin abrir, el inicio lleva al resumen.').toHaveURL('/empezar/resumen');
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
  const boton = page.getByRole('button', { name: /^Abrir / });
  await expect(boton, 'Abrir el mes sigue deshabilitado: todavía no existe esa operación.').toBeDisabled();
  await expect(page.locator('.boton--fuego')).toHaveCount(1);
  await expect(page.getByText(/Hola, /)).toHaveCount(0);
  await expect(page.getByRole('note')).toHaveCount(0);
  await page.screenshot({ path: informacion.outputPath('tablero-vacio.png'), animations: 'disabled', fullPage: true });
});

test('4 · Con stock y datos fiscales para después, los pendientes aparecen con su enlace', async ({ page }, informacion) => {
  const negocio = await negocioAbierto(page, { fiscal: false, stock: false });
  await abrir(page, negocio.libro_id);
  await page.goto('/');
  await expect(page.locator('[data-pendiente="stock"]'), 'El stock para después aparece como pendiente.')
    .toContainText('Falta el stock inicial: podés cargar el mes, pero no cerrarlo sin él.');
  const fiscales = page.locator('[data-pendiente="datos_fiscales"]');
  await expect(fiscales).toContainText('Faltan tus datos fiscales: sin ellos no prendemos el semáforo del monotributo.');
  await expect(fiscales.getByRole('link', { name: 'Completar datos fiscales' })).toHaveAttribute('href', '/empezar/datos-fiscales');
  await page.screenshot({ path: informacion.outputPath('tablero-con-pendientes.png'), animations: 'disabled', fullPage: true });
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
