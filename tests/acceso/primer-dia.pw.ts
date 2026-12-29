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
const visperasIso = (() => {
  const dia = new Date(`${arranque}T12:00:00Z`);
  dia.setUTCDate(dia.getUTCDate() - 1);
  return dia.toISOString().slice(0, 10);
})();
const visperasEnArgentino = visperasIso.split('-').reverse().join('/');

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
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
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
  await expect(page.getByRole('link', { name: 'Armar tu mapa' })).toBeVisible();

  // Sin apertura, ir a / encamina al paso 7.
  await page.goto('/');
  await expect(page).toHaveURL('/empezar/primer-dia');
  await page.goto('/empezar/resumen');

  // Entra al paso 5 desde el resumen, guarda el mapa, sigue al paso 6 y deja el stock para después.
  await page.getByRole('link', { name: 'Armar tu mapa' }).click();
  await expect(page).toHaveURL('/empezar/mapa');
  await expect(page.getByRole('heading', { name: 'Por dónde entra la plata de Café Ejemplo' })).toBeVisible();
  await page.getByRole('button', { name: 'Está bien, seguir' }).click();
  await expect(page).toHaveURL('/empezar/stock');
  await expect(page.getByRole('heading', { name: '¿Cuánta mercadería tenés?' })).toBeVisible();
  await elegir(page, 'Cómo cargás el stock', 'Lo cargo después');
  await page.getByRole('button', { name: 'Seguir' }).click();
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
  await expect(page.getByRole('region', { name: 'Asiento de apertura' }).getByRole('columnheader')).toHaveText([
    'Cuenta', 'Lo que tenés', 'Lo que debés y tu capital',
  ]);
  await page.screenshot({ path: informacion.outputPath('primer-dia-confirmado.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: informacion.outputPath('primer-dia-confirmado-390.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Toca «Ir al inicio» y ve el tablero en / con la apertura cuadrada.
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Todavía no abriste ningún mes. Arrancá por el primero.' })).toBeVisible();
  await expect(page.getByText('El libro arranca el ' + enArgentino + ', con la apertura cuadrada.')).toBeVisible();
});

test('149-2 · Apertura descuadrada y saldo faltante: el motor rechaza, no abre el libro y no deja mapa ni stock (B1 Muse)', async ({ page }) => {
  const negocio = await negocioSinAbrir(page);
  const token = await tokenDePrueba(page);
  const apertura = async () => {
    const respuesta = await page.request.get(`/api/v1/libros/${negocio.libro_id}/apertura`, {
      headers: { Authorization: 'Bearer ' + token },
    });
    expect(respuesta.status()).toBe(200);
    return respuesta.json();
  };
  await page.goto('/empezar/primer-dia');
  await page.getByLabel('Fecha de arranque').fill(arranque);
  await page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/).check();

  // Sin ningún saldo cargado, el motor rechaza y no quedan creados el mapa por defecto ni el stock «después».
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('Cargá al menos un saldo para abrir el libro.');
  expect((await apertura()).pendientes, 'El rechazo no debe dejar creados el mapa ni el stock.').toEqual(['mapa', 'stock']);

  // Con saldo pero resultados anteriores que no cierran, el motor rechaza la transacción completa.
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');
  await page.getByLabel(/Separar resultados de años anteriores/).check();
  await page.getByLabel('Capital (3.1.01)').fill('100.000,00');
  await page.getByLabel('Resultados acumulados (3.2.01)').fill('50.000,00');
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(
    page.locator('.error[role="alert"]'),
    'Con resultados anteriores descuadrados, el motor rechaza la apertura.',
  ).toContainText('La apertura no cuadra por');
  expect((await apertura()).pendientes, 'El rechazo no debe dejar creados el mapa ni el stock.').toEqual(['mapa', 'stock']);

  // El libro sigue sin abrir: volver a / sigue llevando a /empezar/primer-dia.
  await page.goto('/');
  await expect(page).toHaveURL('/empezar/primer-dia');
});

test('149-3 · B1/B2: regularizadoras restan del activo, "Otras cuentas" no ofrece rubros que el motor rechaza, y capturas reales', async ({ page }, informacion) => {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'servicios', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal,
  });
  await operar(page, 'guardar_estructura', {
    sujeto_id: negocio.sujeto_id,
    estructura: {
      ...estructura,
      bancos: ['Banco Norte', 'Banco con un nombre muy largo para probar cómo se parte en pantalla'],
      billeteras: ['Mercado Pago'],
      tarjetas: ['Tarjeta Visa con un nombre muy largo para probar cómo se parte en pantalla'],
    },
  });
  await page.goto('/empezar/primer-dia');
  await expect(page.getByRole('heading', { name: '¿Desde qué día llevás finperz?' })).toBeVisible();

  // Capturas reales: formulario vacío en escritorio y celular.
  await page.screenshot({ path: informacion.outputPath('primer-dia-vacio-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: informacion.outputPath('primer-dia-vacio-celular.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // B2: no ofrece mercaderías (servicios no tiene fila de stock), ni el padre de cobros, ni madres que recibirán subcuentas al abrir.
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  const selector = page.locator('.apertura-otra-fila select').first();
  const opciones = await selector.locator('option').allTextContents();
  for (const prohibido of ['1.1.06.01', '1.1.01.06', '1.1.01.03', '2.1.02']) {
    expect(opciones.some((texto) => texto.startsWith(prohibido + ' ')), `no debe ofrecer ${prohibido}`).toBe(false);
  }

  // B1: ejemplo inventado del Experto. Caja 180.000 + Bienes de uso 1.000.000 - Amortización 200.000 = Activo 980.000;
  // Sueldos a pagar 1.200.000 de Pasivo; Capital -220.000.
  await selector.selectOption('1.2.02');
  await page.locator('.apertura-otra-fila').first().getByLabel(/^Saldo/).fill('200.000,00');
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  await page.locator('.apertura-otra-fila select').nth(1).selectOption('1.2.01');
  await page.locator('.apertura-otra-fila').nth(1).getByLabel(/^Saldo/).fill('1.000.000,00');
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  await page.locator('.apertura-otra-fila select').nth(2).selectOption('2.1.03.01');
  await page.locator('.apertura-otra-fila').nth(2).getByLabel(/^Saldo/).fill('1.200.000,00');
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');

  const resumen = page.getByRole('region', { name: 'Resumen de cuadre' });
  await expect(resumen, 'La amortización acumulada resta de lo que tenés.').toContainText('$ 980.000,00');
  await expect(resumen).toContainText('$ 1.200.000,00');
  await expect(resumen).toContainText('− $ 220.000,00');

  // Capturas reales con textos largos en escritorio y celular.
  await page.screenshot({ path: informacion.outputPath('primer-dia-textos-largos-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: informacion.outputPath('primer-dia-textos-largos-celular.png'), animations: 'disabled', fullPage: true });
});

test('149-4 · B3: sin cotización hay un solo aviso USD; al cargar la manual se convierte, cuadra y abre', async ({ page }, informacion) => {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'servicios', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal,
  });
  await operar(page, 'guardar_estructura', {
    sujeto_id: negocio.sujeto_id,
    estructura: { ...estructura, bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'] },
  });
  const token = await tokenDePrueba(page);
  const cuentasResp = await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, {
    headers: { Authorization: 'Bearer ' + token },
  });
  expect(cuentasResp.status()).toBe(200);
  const cuentas = await cuentasResp.json() as { id: string; codigo: string }[];
  const prestamos = cuentas.find((c) => c.codigo === '2.1.05')!;
  const subResp = await page.request.post(`/api/v1/cuentas/${prestamos.id}/subcuentas`, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() },
    data: { nombre: 'Préstamo en USD inventado', moneda: 'USD' },
  });
  expect(subResp.ok(), await subResp.text()).toBe(true);
  const { codigo: codigoUsd } = await subResp.json() as { codigo: string };

  await page.goto('/empezar/primer-dia');
  await page.getByLabel('Efectivo en poder (caja)').fill('7.000.000,00');
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  const fila = page.locator('.apertura-otra-fila').first();
  const opciones = await fila.locator('select option').allTextContents();
  expect(opciones.some((texto) => texto.startsWith(codigoUsd + ' ') && texto.includes('(USD)'))).toBe(true);
  await fila.locator('select').selectOption(codigoUsd);
  await fila.getByLabel(/^Saldo/).fill('5.000,00');

  await expect(
    page.getByText(/Falta la cotización BNA vendedor/),
    'Sin cotización vigente hay exactamente un aviso USD y la pantalla no afirma el cuadre.',
  ).toHaveCount(1);
  await expect(page.getByText(/Totales en pesos no incluyen/)).toHaveCount(0);
  await expect(
    page.getByText('La apertura cuadra: lo que tenés es igual a lo que debés más tu capital.'),
    'Con moneda extranjera la pantalla no afirma que la apertura cuadra.',
  ).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Resumen de cuadre' })).toContainText('$ 7.000.000,00');
  await page.getByLabel(/Separar resultados de años anteriores/).check();
  await expect(page.getByLabel('Capital (3.1.01)')).toHaveValue('');
  await expect(page.getByLabel('Resultados acumulados (3.2.01)')).toHaveValue('');

  await page.screenshot({ path: informacion.outputPath('primer-dia-moneda-extranjera-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: informacion.outputPath('primer-dia-moneda-extranjera-celular.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Carga manual desde la misma pantalla: la cotización entra en el cuadre al instante.
  await page.getByLabel(/Cotización manual del/).fill('1200,00');
  await page.getByRole('button', { name: 'Guardar cotización' }).click();
  await expect(page.getByText(/Falta la cotización BNA vendedor/)).toHaveCount(0);
  const detalleUsd = page.locator('.apertura-detalle', { hasText: 'USD 5.000,00' });
  await expect(detalleUsd).toContainText('$ 1.200,00');
  await expect(detalleUsd).toContainText('$ 6.000.000,00');
  const resumenConvertido = page.getByRole('region', { name: 'Resumen de cuadre' });
  await expect(resumenConvertido).toContainText('$ 6.000.000,00');
  await expect(resumenConvertido).toContainText('$ 1.000.000,00');
  await expect(page.getByLabel('Capital (3.1.01)')).toHaveValue('1.000.000,00');
  await expect(page.getByLabel('Resultados acumulados (3.2.01)')).toHaveValue('0,00');

  const casillaCondicion = page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/);
  if (await casillaCondicion.isVisible()) await casillaCondicion.check();
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();
  const asiento = page.getByRole('region', { name: 'Asiento de apertura' });
  await expect(asiento).toContainText(codigoUsd);
  await expect(asiento).toContainText('BNA vendedor');
  await expect(asiento).toContainText('manual');
});

test('57-USD · con cotización BNA vigente el préstamo USD entra en el cuadre, muestra fuente y no repite avisos', async ({ page }, informacion) => {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'servicios', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal,
  });
  await operar(page, 'guardar_estructura', {
    sujeto_id: negocio.sujeto_id,
    estructura: { ...estructura, bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'] },
  });
  const token = await tokenDePrueba(page);
  const cuentasResp = await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, {
    headers: { Authorization: 'Bearer ' + token },
  });
  expect(cuentasResp.status()).toBe(200);
  const cuentas = await cuentasResp.json() as { id: string; codigo: string }[];
  const prestamos = cuentas.find((c) => c.codigo === '2.1.05')!;
  const subResp = await page.request.post(`/api/v1/cuentas/${prestamos.id}/subcuentas`, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() },
    data: { nombre: 'Préstamo en USD inventado', moneda: 'USD' },
  });
  expect(subResp.ok(), await subResp.text()).toBe(true);
  const { codigo: codigoUsd } = await subResp.json() as { codigo: string };
  await operar(page, 'registrar_cotizacion', {
    sujeto_id: negocio.sujeto_id, fecha: visperasIso, tipo: 'BNA vendedor', origen: 'manual', valor: '1200,00',
  });

  await page.goto('/empezar/primer-dia');
  await page.getByLabel('Efectivo en poder (caja)').fill('7.000.000,00');
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  const fila = page.locator('.apertura-otra-fila').first();
  await fila.locator('select').selectOption(codigoUsd);
  await fila.getByLabel(/^Saldo/).fill('5.000,00');

  // Al mover el arranque a la ventana de la cotización registrada, la pantalla la consulta y convierte.
  await page.getByLabel('Fecha de arranque').fill(arranque);
  const detalleUsd = page.locator('.apertura-detalle', { hasText: 'USD 5.000,00' });
  await expect(detalleUsd).toContainText('$ 1.200,00');
  await expect(detalleUsd).toContainText(visperasEnArgentino);
  await expect(detalleUsd).toContainText('$ 6.000.000,00');
  const resumen = page.getByRole('region', { name: 'Resumen de cuadre' });
  await expect(resumen, 'El préstamo USD convertido entra en el cuadre con su fuente.').toContainText('$ 6.000.000,00');
  await expect(resumen).toContainText('$ 1.000.000,00');
  await expect(page.getByText(/Falta la cotización BNA vendedor/)).toHaveCount(0);
  await expect(page.getByText(/Totales en pesos no incluyen/)).toHaveCount(0);
  await expect(page.getByText(/Totales parciales/)).toHaveCount(0);

  await page.screenshot({ path: informacion.outputPath('primer-dia-usd-con-cotizacion-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: informacion.outputPath('primer-dia-usd-con-cotizacion-celular.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  const casillaCondicion = page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/);
  if (await casillaCondicion.isVisible()) await casillaCondicion.check();
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();
  const asiento = page.getByRole('region', { name: 'Asiento de apertura' });
  await expect(asiento).toContainText(codigoUsd);
  await expect(asiento).toContainText('USD 5.000,00');
  await expect(asiento).toContainText('BNA vendedor');
  await expect(asiento).toContainText(visperasEnArgentino);
  await expect(asiento).toContainText('manual');
});
