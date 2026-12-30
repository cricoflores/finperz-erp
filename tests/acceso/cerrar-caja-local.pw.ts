// #519 · En /movimientos, la caja local no se ofrece para cargar a mano en los meses con Fudo.
// Datos inventados: Café Ejemplo (con Fudo) y Panadería Sin Fudo Ejemplo (Fudo solo en noviembre).
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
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

async function importarGastoFudoNoviembre(page: Page, token: string, libroId: string) {
  const libro = new ExcelJS.Workbook();
  const gastos = libro.addWorksheet('Gastos');
  for (const fila of [['Id', 'Fecha', 'Estado del pago', 'Importe', 'Comentario'],
    ['G-519', '10/11/2026', 'Pagado', '500', 'Insumo inventado']]) gastos.addRow(fila);
  const pagos = libro.addWorksheet('Pagos');
  for (const fila of [['Id. Gasto', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja'],
    ['G-519', '10/11/2026', '500', 'Efectivo', 'No']]) pagos.addRow(fila);
  await operar(page, token, 'importar_fudo', {
    libro_id: libroId, formato: 'fudo_gastos', nombre_archivo: 'gastos-inventados.xlsx',
    contenido_base64: Buffer.from(await libro.xlsx.writeBuffer()).toString('base64'),
  });
}

async function cuentaPorCodigo(page: Page, token: string, libroId: string, codigo: string) {
  const respuesta = await page.request.get(`/api/v1/libros/${libroId}/cuentas`, {
    headers: { Authorization: 'Bearer ' + token },
  });
  expect(respuesta.status()).toBe(200);
  const cuentas = await respuesta.json() as { id: string; codigo: string }[];
  const cuenta = cuentas.find((c) => c.codigo === codigo);
  expect(cuenta, `Falta la cuenta ${codigo}`).toBeDefined();
  return cuenta!.id;
}

async function opciones(page: Page, selector: string) {
  return page.locator(selector).locator('option').allTextContents();
}

test('Criterio 5: en Café Ejemplo con Fudo se oculta la caja local en todos los meses y sigue en el filtro', async ({ page }, info) => {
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
    personas_que_retiran: [{ nombre: 'Persona Panadería' }],
  });
  await operar(page, token, 'guardar_estructura', { sujeto_id: panaderiaSujeto.id, estructura: estructura(false) });
  await abrirNegocio(page, token, cafe.libro_id);
  await abrirNegocio(page, token, panaderiaLibro);

  // Café Ejemplo (con Fudo): el filtro conserva la caja local; los formularios no la ofrecen en ningún mes.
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
  await form.locator('#manual-fecha').fill('2026-11-15');
  expect((await opciones(page, '#cuenta-1')).some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  await expect(form.getByText('La caja local solo se mueve desde Fudo y la Bandeja, o por arqueo.', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Salida a una persona', exact: true }).click();
  const medios = await opciones(page, '#salida-medio');
  expect(medios.some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  expect(medios.some((texto) => texto.includes('1.1.01.07'))).toBe(true);
  await expect(page.getByText('Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.', { exact: true })).toBeVisible();
  await form.locator('#salida-fecha').fill('2026-11-15');
  expect((await opciones(page, '#salida-medio')).some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  await expect(page.getByText('Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('movimientos-caja-local-fudo-1280.png'), fullPage: true, animations: 'disabled' });

  // Panadería Sin Fudo Ejemplo: el Fudo importado es solo de noviembre; diciembre ofrece y guarda la caja local.
  await importarGastoFudoNoviembre(page, token, panaderiaLibro);
  const caja = await cuentaPorCodigo(page, token, panaderiaLibro, '1.1.01.01');
  const ventas = await cuentaPorCodigo(page, token, panaderiaLibro, '4.1.01');
  await page.goto(`/movimientos?libro=${panaderiaLibro}`);
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-12-10');
  const cuentasDic = await opciones(page, '#cuenta-1');
  expect(cuentasDic.some((texto) => texto.includes('1.1.01.01'))).toBe(true);
  await expect(page.getByText('La caja local solo se mueve desde Fudo y la Bandeja, o por arqueo.', { exact: true })).toHaveCount(0);

  // Cambio de fecha con la caja local ya elegida: se limpia la cuenta y se conserva el resto.
  await form.locator('#cuenta-1').selectOption(caja);
  await form.locator('#cuenta-2').selectOption(ventas);
  await form.locator('#debe-1').fill('150,00');
  await form.locator('#haber-2').fill('150,00');
  await form.locator('#manual-motivo').fill('Movimiento de diciembre con caja local');
  await form.locator('#manual-fecha').fill('2026-11-15');
  expect((await opciones(page, '#cuenta-1')).some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  await expect(form.locator('#cuenta-1')).toHaveValue('');
  await expect(form.locator('#cuenta-2')).toHaveValue(ventas);
  await expect(form.locator('#debe-1')).toHaveValue('150,00');
  await expect(form.locator('#haber-2')).toHaveValue('150,00');
  await expect(form.locator('#manual-motivo')).toHaveValue('Movimiento de diciembre con caja local');
  await expect(form.getByText('La caja local solo se mueve desde Fudo y la Bandeja, o por arqueo.', { exact: true })).toBeVisible();

  await form.locator('#manual-fecha').fill('2026-12-10');
  expect((await opciones(page, '#cuenta-1')).some((texto) => texto.includes('1.1.01.01'))).toBe(true);
  await expect(form.locator('#cuenta-1')).toHaveValue('');
  await expect(form.locator('#debe-1')).toHaveValue('150,00');
  await expect(page.getByText('La caja local solo se mueve desde Fudo y la Bandeja, o por arqueo.', { exact: true })).toHaveCount(0);
  await form.locator('#cuenta-1').selectOption(caja);
  await form.getByRole('button', { name: 'Guardar movimiento', exact: true }).click();
  await expect(page).toHaveURL(/\/movimientos\?libro=.*&asiento=/);
  await expect(page.getByRole('heading', { level: 2, name: 'Movimiento de diciembre con caja local' })).toBeVisible();

  // Salida a una persona: misma regla por mes y misma limpieza al cambiar la fecha.
  await page.goto(`/movimientos?libro=${panaderiaLibro}`);
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await page.getByRole('tab', { name: 'Salida a una persona', exact: true }).click();
  await form.locator('#salida-fecha').fill('2026-12-10');
  expect((await opciones(page, '#salida-medio')).some((texto) => texto.includes('1.1.01.01'))).toBe(true);
  await expect(page.getByText('Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.', { exact: true })).toHaveCount(0);
  await form.locator('#salida-persona').selectOption({ label: 'Persona Panadería' });
  const personaElegida = await form.locator('#salida-persona').inputValue();
  await form.locator('input[name="clasificacion"][value="retiro"]').check();
  await form.locator('#salida-medio').selectOption(caja);
  await form.locator('#salida-importe').fill('100,00');
  await form.locator('#salida-motivo').fill('Salida de diciembre con caja local');
  await form.locator('#salida-fecha').fill('2026-11-15');
  expect((await opciones(page, '#salida-medio')).some((texto) => texto.includes('1.1.01.01'))).toBe(false);
  await expect(form.locator('#salida-medio')).toHaveValue('');
  await expect(form.locator('#salida-persona')).toHaveValue(personaElegida);
  await expect(form.locator('#salida-importe')).toHaveValue('100,00');
  await expect(form.locator('#salida-motivo')).toHaveValue('Salida de diciembre con caja local');
  await expect(form.locator('input[name="clasificacion"][value="retiro"]')).toBeChecked();
  await expect(page.getByText('Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.', { exact: true })).toBeVisible();

  await form.locator('#salida-fecha').fill('2026-12-10');
  expect((await opciones(page, '#salida-medio')).some((texto) => texto.includes('1.1.01.01'))).toBe(true);
  await expect(form.locator('#salida-medio')).toHaveValue('');
  await expect(form.locator('#salida-importe')).toHaveValue('100,00');
  await expect(page.getByText('Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.', { exact: true })).toHaveCount(0);
  await form.locator('#salida-medio').selectOption(caja);
  await form.getByRole('button', { name: 'Guardar salida', exact: true }).click();
  await expect(page).toHaveURL(/\/movimientos\?libro=.*&asiento=/);
  await expect(page.getByRole('heading', { level: 2, name: 'Salida de diciembre con caja local' })).toBeVisible();
});
