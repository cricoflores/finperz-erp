// #519 · En /movimientos, la caja local no se ofrece para cargar a mano en negocios con Fudo.
// Datos inventados: Café Ejemplo (con Fudo) y Panadería Sin Fudo Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = (fudo: boolean) => ({
  locales: { cantidad: 1, detalle: [] }, punto_venta: fudo ? 'fudo' : null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
});

async function operar(page: Page, token: string, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

async function abrirNegocio(page: Page, token: string, libroId: string) {
  await operar(page, token, 'guardar_mapa_cobro', { libro_id: libroId });
  await operar(page, token, 'guardar_stock_inicial', { libro_id: libroId, modo: 'total', total_centavos: '0' });
  await operar(page, token, 'abrir_libro', {
    libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
}

async function opciones(page: Page, selector: string) {
  return page.locator(selector).locator('option').allTextContents();
}

test('Criterio 5: en Café Ejemplo con Fudo se oculta la caja local en los formularios y sigue en el filtro', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await completarIngreso(page, 'Titular Caja Local');
  const token = await tokenDePrueba(page);
  await operar(page, token, 'responder_vos', { nombre: 'Titular Caja Local', profesionales: [] });
  await operar(page, token, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const cafe = await operar(page, token, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'despues', personas_que_retiran: [{ nombre: 'Persona Inventada' }],
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, token, 'guardar_estructura', {
    sujeto_id: cafe.sujeto_id, estructura: estructura(true),
    empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Sin Fudo Ejemplo' }] },
  });
  const headers = { Authorization: 'Bearer ' + token };
  const lista = await page.request.get('/api/v1/sujetos', { headers });
  expect(lista.status()).toBe(200);
  const panaderiaSujeto = (await lista.json() as { id: string; nombre: string }[])
    .find((s) => s.nombre === 'Panadería Sin Fudo Ejemplo')!;
  const detalle = await page.request.get(`/api/v1/sujetos/${panaderiaSujeto.id}`, { headers });
  const panaderiaLibro = (await detalle.json() as { libros: { id: string }[] }).libros[0].id;
  await operar(page, token, 'responder_negocio', {
    sujeto_id: panaderiaSujeto.id, nombre: 'Panadería Sin Fudo Ejemplo', lleva_negocio: true,
    tipo_negocio: 'comercio', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operar(page, token, 'guardar_estructura', { sujeto_id: panaderiaSujeto.id, estructura: estructura(false) });
  await abrirNegocio(page, token, cafe.libro_id);
  await abrirNegocio(page, token, panaderiaLibro);

  // Café Ejemplo (con Fudo): el filtro conserva la caja local, los formularios no la ofrecen.
  await page.goto(`/movimientos?libro=${cafe.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(page.locator('#filtro-cuenta option', { hasText: '1.1.01.01' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  const form = page.locator('form.mov-form-manual');
  const cuentas1 = await opciones(page, '#cuenta-1');
  const cuentas2 = await opciones(page, '#cuenta-2');
  expect(cuentas1.some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  expect(cuentas2.some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  expect(cuentas1.some((texto) => texto.includes('1.1.01.07'))).toBe(true);
  expect(cuentas1.some((texto) => texto.includes('5.6.01'))).toBe(true);
  await expect(form.getByText('La caja local solo se mueve desde Fudo y la Bandeja, o por arqueo.', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Salida a una persona', exact: true }).click();
  const medios = await opciones(page, '#salida-medio');
  expect(medios.some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  expect(medios.some((texto) => texto.includes('1.1.01.07'))).toBe(true);
  await expect(page.getByText('Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('movimientos-caja-local-fudo-1280.png'), fullPage: true, animations: 'disabled' });

  // Panadería Sin Fudo Ejemplo (sin Fudo): la caja local sigue disponible en los dos formularios y no hay ayuda de Fudo.
  await page.goto(`/movimientos?libro=${panaderiaLibro}`);
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  const cuentasSinFudo = await opciones(page, '#cuenta-1');
  expect(cuentasSinFudo.some((texto) => texto.includes('1.1.01.01'))).toBe(true);
  await expect(page.getByText('La caja local solo se mueve desde Fudo y la Bandeja, o por arqueo.', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Salida a una persona', exact: true }).click();
  const mediosSinFudo = await opciones(page, '#salida-medio');
  expect(mediosSinFudo.some((texto) => texto.includes('1.1.01.01'))).toBe(true);
  await expect(page.getByText('Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.', { exact: true })).toHaveCount(0);
});
