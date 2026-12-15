// R0-E (#149) · pantalla de primer día (paso 7) y formato de CUIT en resumen (#135).
// Datos inventados: Ana, Café Ejemplo, CUIT 20-12345678-6, Banco Norte, Mercado Pago.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

async function operar(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

async function elegir(page: Page, grupo: string, opcion: string) {
  await page.getByRole('group', { name: grupo }).getByRole('radio', { name: new RegExp('^' + opcion + '(?![A-Za-zÁ-ú])') }).check();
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

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: ['Banco Norte'], billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo', 'mercado_pago_qr'],
  ecommerce: [], delivery: [],
};

async function negocioSinAbrir(page: Page) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal,
  });
  await operar(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  return negocio as { sujeto_id: string; libro_id: string };
}

test('149-1 · Punta a punta: cuestionario, CUIT con guiones en resumen, paso 7 y tablero en /', async ({ page }, informacion) => {
  await completarIngreso(page);

  // Paso 1: Vos
  await page.goto('/empezar/vos');
  await page.getByLabel('Nombre', { exact: true }).fill('Ana');
  await elegir(page, '¿Tenés contador o estudio? Invitalo.', 'No');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/finanzas');

  // Paso 2: Tus finanzas
  await elegir(page, '¿Llevás tus finanzas personales?', 'Por ahora no');
  await elegir(page, '¿Usás alguna cuenta o tarjeta personal también para el negocio?', 'No');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/negocio');

  // Paso 3: Tu negocio con CUIT 20-12345678-6
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Café Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  await page.getByLabel('CUIT', { exact: true }).fill('20123456786');
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Monotributo');
  await page.getByLabel('Categoría', { exact: true }).selectOption('D');
  await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');

  // Paso 4: Tu estructura
  await elegir(page, '¿Tenés más de una empresa?', 'No');
  await elegir(page, '¿Tenés locales?', 'Sí');
  await page.getByLabel('¿Cuántos?').selectOption('1');
  await elegir(page, '¿Usás punto de venta?', 'Sí');
  await elegir(page, '¿Qué punto de venta usás?', 'Fudo');
  await page.getByLabel('Efectivo').check();
  await page.getByLabel('Mercado Pago QR').check();
  await elegir(page, '¿Tenés e-commerce?', 'No');
  await elegir(page, '¿Tenés delivery?', 'No');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  // Criterio 2 (#135): en /empezar/resumen, el CUIT se ve con guiones (XX-XXXXXXXX-X).
  const resumenCuit = page.locator('dl.resumen div', { hasText: 'CUIT' }).locator('dd');
  await expect(resumenCuit, 'En el resumen el CUIT se muestra formateado con guiones.').toHaveText('20-12345678-6');
  await expect(page.getByText(/Los pasos 5 y 6/)).toBeVisible();

  // Sin apertura, ir a / encamina al paso 7.
  await page.goto('/');
  await expect(page).toHaveURL('/empezar/primer-dia');
  await page.goto('/empezar/resumen');

  // Entra al paso 7 desde el resumen.
  await page.getByRole('link', { name: 'Cargar tu primer día' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  await expect(page.getByRole('heading', { name: '¿Desde qué día llevás finperz?' })).toBeVisible();
  await expect(page.locator('.boton--fuego')).toHaveCount(1);

  // Carga fecha de arranque (1° del mes pasado) y saldos iniciales.
  await page.getByLabel('Fecha de arranque').fill(arranque);
  await page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/).check();
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');

  // Confirma la apertura.
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Asiento de apertura' })).toContainText('$ 180.000,00');
  await expect(page.getByRole('region', { name: 'Asiento de apertura' })).toContainText('3.1.01');
  await page.screenshot({ path: informacion.outputPath('primer-dia-confirmado.png'), animations: 'disabled', fullPage: true });

  // Toca «Ir al inicio» y ve el tablero en / con la apertura cuadrada.
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Todavía no abriste ningún mes. Arrancá por el primero.' })).toBeVisible();
  await expect(page.getByText('El libro arranca el ' + enArgentino + ', con la apertura cuadrada.')).toBeVisible();
});

test('149-2 · Apertura descuadrada y saldo faltante: el motor rechaza y no abre el libro', async ({ page }) => {
  await negocioSinAbrir(page);
  await page.goto('/empezar/primer-dia');
  await page.getByLabel('Fecha de arranque').fill(arranque);
  await page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/).check();

  // Sin ningún saldo cargado, el motor rechaza.
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('Cargá al menos un saldo para abrir el libro.');

  // Con saldo pero resultados anteriores que no cierran, el motor rechaza y no abre el libro.
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');
  await page.getByLabel(/Separar resultados de años anteriores/).check();
  await page.getByLabel('Capital (3.1.01)').fill('100.000,00');
  await page.getByLabel('Resultados acumulados (3.2.01)').fill('50.000,00');
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(
    page.locator('.error[role="alert"]'),
    'Con resultados anteriores descuadrados, el motor rechaza la apertura.',
  ).toContainText('La apertura no cuadra por');

  // El libro sigue sin abrir: volver a / sigue llevando a /empezar/primer-dia.
  await page.goto('/');
  await expect(page).toHaveURL('/empezar/primer-dia');
});
