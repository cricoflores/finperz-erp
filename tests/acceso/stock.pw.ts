// R0-D (#57) · Paso 6: Tu stock (/empezar/stock). Datos inventados: Ana, Café Ejemplo, insumos y Banco Norte.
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

async function stockApi(page: Page, libroId: string) {
  const respuesta = await page.request.get(`/api/v1/libros/${libroId}/stock-inicial`, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
  });
  expect(respuesta.status()).toBe(200);
  return respuesta.json() as Promise<Record<string, unknown>>;
}

async function asientosApi(page: Page, libroId: string) {
  const respuesta = await page.request.get(`/api/v1/libros/${libroId}/asientos`, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
  });
  expect(respuesta.status()).toBe(200);
  return respuesta.json() as Promise<{ tipo: string; fecha: string; renglones: { debe_centavos?: string; haber_centavos?: string }[] }[]>;
}

const arranque = (() => {
  const dia = new Date(Date.now() - 3 * 3600_000);
  return new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
})();
const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());

const fiscal = {
  cuit: '20-12345678-6', razon_social: 'Ana Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: ['Banco Norte'], billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo'],
  ecommerce: [], delivery: [],
};

async function nuevoNegocio(page: Page, opciones: { tipoNegocio?: string; datosFiscales?: boolean; condicion?: string; fiscalDesde?: string } = {}) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const datosFiscales = opciones.datosFiscales !== false;
  const condicion = opciones.condicion ?? 'monotributo';
  const datosFiscal = condicion === 'monotributo'
    ? { ...fiscal, condicion_iva: condicion }
    : { cuit: fiscal.cuit, razon_social: fiscal.razon_social, condicion_iva: condicion, regimen_iibb: fiscal.regimen_iibb };
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: opciones.tipoNegocio ?? 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: datosFiscales ? 'ahora' : 'despues',
    ...(datosFiscales ? { fiscal: { ...datosFiscal, ...(opciones.fiscalDesde ? { desde: opciones.fiscalDesde } : {}) } } : {}),
  });
  await operar(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar(page, 'guardar_mapa_cobro', { libro_id: negocio.libro_id });
  return negocio as { sujeto_id: string; libro_id: string };
}

function fechaFuturaEnArgentina() {
  const fecha = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).format(fecha);
}

async function elegirModo(page: Page, opcion: string) {
  await page.getByRole('group', { name: 'Cómo cargás el stock' })
    .getByRole('radio', { name: new RegExp('^' + opcion + '(?![A-Za-zÁ-ú])') }).check();
}

test('57-1 · Paso 6: detalle al centavo con empate .5, leyenda con IVA y fila fija en primer día', async ({ page }) => {
  const negocio = await nuevoNegocio(page);
  await page.goto('/empezar/stock');
  await expect(page.getByText('Paso 6 de 7')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Pasos' }).locator('[aria-current="step"]')).toHaveText(/Tu stock/);
  await expect(page.getByRole('heading', { name: '¿Cuánta mercadería tenés?' })).toBeVisible();
  await expect(page.locator('section.tarjeta')).toContainText('con IVA incluido');
  await expect(page.locator('.boton--fuego')).toHaveCount(1);

  await page.getByLabel('Insumo 1', { exact: true }).fill('Café en grano');
  await page.getByLabel('Unidad 1').selectOption('kg');
  await page.getByLabel('Cantidad 1').fill('2,5');
  await page.getByLabel('Costo unitario 1').fill('18.000,00');
  await page.getByRole('button', { name: 'Agregar insumo' }).click();
  await page.getByLabel('Insumo 2', { exact: true }).fill('Leche entera');
  await page.getByLabel('Unidad 2').selectOption('u');
  await page.getByLabel('Cantidad 2').fill('40');
  await page.getByLabel('Costo unitario 2').fill('1.500,00');
  await page.getByRole('button', { name: 'Agregar insumo' }).click();
  await page.getByLabel('Insumo 3', { exact: true }).fill('Canela molida');
  await page.getByLabel('Unidad 3').selectOption('kg');
  await page.getByLabel('Cantidad 3').fill('0,125');
  await page.getByLabel('Costo unitario 3').fill('33,32');

  const filas = page.locator('.items tbody tr');
  await expect(filas.nth(0).locator('td').nth(4)).toContainText('$ 45.000,00');
  await expect(filas.nth(1).locator('td').nth(4)).toContainText('$ 60.000,00');
  await expect(filas.nth(2).locator('td').nth(4)).toContainText('$ 4,17');
  await expect(page.locator('.total-stock .kpi')).toHaveText('$ 105.004,17');

  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  const guardado = await stockApi(page, negocio.libro_id);
  expect(guardado).toMatchObject({
    modo: 'detalle', total_centavos: '10500417', criterio_valuacion: 'ultimo_costo_con_iva',
  });
  expect(guardado.items).toMatchObject([
    { insumo: 'Café en grano', unidad: 'kg', cantidad_milesimas: '2500', subtotal_centavos: '4500000' },
    { insumo: 'Leche entera', unidad: 'u', cantidad_milesimas: '40000', subtotal_centavos: '6000000' },
    { insumo: 'Canela molida', unidad: 'kg', cantidad_milesimas: '125', subtotal_centavos: '417' },
  ]);

  const filaMercaderias = page.locator('table.tabla-fudo tbody tr').filter({ hasText: 'Mercaderías' });
  await expect(filaMercaderias).toContainText('$ 105.004,17');
  await expect(filaMercaderias.getByRole('link', { name: 'Editar stock' })).toHaveAttribute('href', '/empezar/stock');
  await expect(page.getByRole('link', { name: 'Volver', exact: true })).toHaveAttribute('href', '/empezar/stock');
});

test('57-2 · Paso 6: cantidad negativa o 4 decimales marca inválido y sin datos fiscales guarda por total y después', async ({ page }) => {
  const negocio = await nuevoNegocio(page);
  await page.goto('/empezar/stock');
  const cantidad1 = page.getByLabel('Cantidad 1');
  await expect(cantidad1, 'Una cantidad negativa o con más de 3 decimales marca el campo inválido.')
    .not.toHaveAttribute('aria-invalid', 'true');
  await cantidad1.fill('-1');
  await expect(cantidad1, 'Una cantidad negativa o con más de 3 decimales marca el campo inválido.')
    .toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Revisá las cantidades marcadas: no pueden ser negativas ni tener más de 3 decimales.')).toBeVisible();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/stock');
  await cantidad1.fill('0,1234');
  await expect(cantidad1, 'Una cantidad negativa o con más de 3 decimales marca el campo inválido.')
    .toHaveAttribute('aria-invalid', 'true');
  const directa = await page.request.put(`/api/v1/libros/${negocio.libro_id}/stock-inicial`, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
    data: { modo: 'detalle', items: [{ insumo: 'Café en grano', unidad: 'kg', cantidad: '0,1234', costo_unitario_centavos: '1800000' }] },
  });
  expect(directa.status()).toBe(400);

  await page.context().clearCookies();
  const sinFiscal = await nuevoNegocio(page, { datosFiscales: false });
  await page.goto('/empezar/stock');
  await expect(page.locator('p.aviso')).toContainText('Falta tu condición fiscal');
  await expect(page.locator('p.aviso').getByRole('link', { name: 'Datos fiscales' })).toHaveAttribute('href', '/empezar/datos-fiscales');
  await elegirModo(page, 'Por total');
  await page.getByLabel('Total del stock inicial').fill('1000,00');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  expect(await stockApi(page, sinFiscal.libro_id)).toMatchObject({
    modo: 'total', total_centavos: '100000', criterio_valuacion: 'ultimo_costo_con_iva',
  });

  await page.context().clearCookies();
  const sinFiscalDespues = await nuevoNegocio(page, { datosFiscales: false });
  await page.goto('/empezar/stock');
  await elegirModo(page, 'Lo cargo después');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  expect(await stockApi(page, sinFiscalDespues.libro_id)).toMatchObject({
    modo: 'despues', total_centavos: '0', criterio_valuacion: 'ultimo_costo_con_iva',
  });
});

test('57-3 · Paso 6: responsable inscripto valúa sin IVA y por total guarda $ 1.200.000,00', async ({ page }) => {
  const negocio = await nuevoNegocio(page, { condicion: 'responsable_inscripto' });
  await page.goto('/empezar/stock');
  await expect(page.locator('section.tarjeta')).toContainText('sin IVA');
  await elegirModo(page, 'Por total');
  await page.getByLabel('Total del stock inicial').fill('1.200.000,00');
  await expect(page.locator('.total-stock .kpi')).toHaveText('$ 1.200.000,00');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  expect(await stockApi(page, negocio.libro_id)).toMatchObject({
    modo: 'total', total_centavos: '120000000', criterio_valuacion: 'ultimo_costo_sin_iva',
  });
  const filaMercaderias = page.locator('table.tabla-fudo tbody tr').filter({ hasText: 'Mercaderías' });
  await expect(filaMercaderias).toContainText('$ 1.200.000,00');
  await page.goto('/empezar/stock');
  await expect(page.getByLabel('Total del stock inicial')).toHaveValue('1.200.000,00');
});

test('57-4 · Paso 6: lo cargo después, enlace del tablero y complemento de apertura al cargarlo', async ({ page }) => {
  const negocio = await nuevoNegocio(page);
  await page.goto('/empezar/stock');
  await elegirModo(page, 'Lo cargo después');
  await expect(page.locator('p.aviso')).toContainText('Falta el stock inicial');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  expect(await stockApi(page, negocio.libro_id)).toMatchObject({ modo: 'despues', total_centavos: '0' });

  await page.getByLabel('Fecha de arranque').fill(arranque);
  await page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/).check();
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL('/');
  const pendiente = page.locator('[data-pendiente="stock"]');
  await expect(pendiente).toContainText('Falta el stock inicial');
  await expect(pendiente.getByRole('link', { name: 'Cargar tu stock inicial' }),
    'El pendiente de stock del tablero enlaza a cargar el stock inicial.').toHaveAttribute('href', '/empezar/stock');
  await pendiente.getByRole('link', { name: 'Cargar tu stock inicial' }).click();
  await expect(page).toHaveURL('/empezar/stock');
  await expect(page.getByRole('heading', { name: '¿Cuánta mercadería tenés?' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Lo cargo después/ }),
    'Con el libro abierto no se ofrece cargar el stock después.').toHaveCount(0);

  await elegirModo(page, 'Por total');
  const total = page.getByLabel('Total del stock inicial');
  await expect(page.locator('.total-stock .kpi')).toHaveText('—');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.locator('.error[role="alert"]'), 'El total vacío no se guarda como cero.')
    .toContainText('Completá el total del stock inicial.');
  await expect(page).toHaveURL('/empezar/stock');
  expect(await stockApi(page, negocio.libro_id)).toMatchObject({ modo: 'despues', total_centavos: '0' });
  await total.fill('500.000,00');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.locator('[data-pendiente="stock"]')).toHaveCount(0);
  const guardado = await stockApi(page, negocio.libro_id);
  expect(guardado).toMatchObject({ modo: 'total', total_centavos: '50000000' });
  expect(guardado.asiento_complementario_id).toBeTruthy();
  const asientos = await asientosApi(page, negocio.libro_id);
  const complemento = asientos.find((asiento) => asiento.tipo === 'complemento_apertura');
  expect(complemento).toMatchObject({ tipo: 'complemento_apertura', fecha: arranque });
  expect(complemento?.renglones.some((renglon) => renglon.debe_centavos === '50000000')).toBe(true);
  expect(complemento?.renglones.some((renglon) => renglon.haber_centavos === '50000000')).toBe(true);

  await page.goto('/empezar/stock');
  await expect(page.getByRole('heading', { name: 'Tu stock inicial está guardado' })).toBeVisible();
  await expect(page.getByText(/Criterio de valuación: Último costo de compra por el total pagado, con IVA incluido\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Seguir' })).toHaveCount(0);
});

test('57-5 · Paso 6: sin negocio, servicios, capturas reales y celular sin desborde', async ({ page }, informacion) => {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  await operar(page, 'responder_negocio', { lleva_negocio: false });
  await page.goto('/empezar/stock');
  await expect(page.getByText('No cargaste un negocio, así que no hay stock que cargar.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Volver a Tu negocio' })).toHaveAttribute('href', '/empezar/negocio');
  await expect(page.getByRole('button', { name: 'Seguir' })).toHaveCount(0);

  await page.context().clearCookies();
  const servicios = await nuevoNegocio(page, { tipoNegocio: 'servicios' });
  await page.goto('/empezar/stock');
  await expect(page.locator('p.aviso')).toContainText('En un negocio de servicios no hay mercadería: este paso no aplica. Podés seguir.');
  const seguir = page.getByRole('link', { name: 'Seguir al primer día' });
  await expect(seguir).toHaveAttribute('href', '/empezar/primer-dia');
  const rechazo = await page.request.post('/app/operaciones/guardar_stock_inicial', {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
    data: { libro_id: servicios.libro_id, modo: 'despues' },
  });
  expect(rechazo.status()).toBe(409);
  await seguir.click();
  await expect(page).toHaveURL('/empezar/primer-dia');

  await page.context().clearCookies();
  await nuevoNegocio(page);
  await page.goto('/empezar/stock');
  await expect(page.getByRole('heading', { name: '¿Cuánta mercadería tenés?' })).toBeVisible();
  await page.screenshot({ path: informacion.outputPath('stock-detalle-vacio-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.getByLabel('Insumo 1', { exact: true }).fill('Café en grano tostado de origen inventado para probar nombres largos en pantalla');
  await page.getByLabel('Unidad 1').selectOption('kg');
  await page.getByLabel('Cantidad 1').fill('1,5');
  await page.getByLabel('Costo unitario 1').fill('12.345,67');
  await page.getByRole('button', { name: 'Agregar insumo' }).click();
  await page.getByLabel('Insumo 2', { exact: true }).fill('Leche entera de tambo inventado con un nombre bastante largo para el celular');
  await page.getByLabel('Unidad 2').selectOption('u');
  await page.getByLabel('Cantidad 2').fill('40');
  await page.getByLabel('Costo unitario 2').fill('1.500,00');
  await page.screenshot({ path: informacion.outputPath('stock-detalle-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Sin desborde horizontal en celular.').toBe(true);
  await page.screenshot({ path: informacion.outputPath('stock-detalle-celular.png'), animations: 'disabled', fullPage: true });
});

test('57-6 · Paso 6: B1 condición fiscal a la fecha de arranque', async ({ page }) => {
  const negocio = await nuevoNegocio(page);
  await operar(page, 'guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await page.goto('/empezar/primer-dia');
  await page.getByLabel('Fecha de arranque').fill(arranque);
  await page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/).check();
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();

  // El libro arrancó como monotributista y hoy la condición pasó a responsable inscripto.
  await operar(page, 'cambiar_condicion_fiscal', { sujeto_id: negocio.sujeto_id, condicion: 'responsable_inscripto', desde: hoy });
  const leerSujeto = async (fecha: string) => {
    const respuesta = await page.request.get(`/api/v1/sujetos/${negocio.sujeto_id}?fecha=${fecha}`, {
      headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
    });
    expect(respuesta.status()).toBe(200);
    return ((await respuesta.json()) as { condicion_fiscal: { condicion: string } }).condicion_fiscal.condicion;
  };
  expect(await leerSujeto(arranque)).toBe('monotributo');
  expect(await leerSujeto(hoy)).toBe('responsable_inscripto');

  await page.goto('/empezar/stock');
  await expect(page.locator('section.tarjeta'), 'La leyenda de IVA usa la condición fiscal de la fecha de arranque.')
    .toContainText('con IVA incluido');
  await elegirModo(page, 'Por total');
  await page.getByLabel('Total del stock inicial').fill('100,00');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/');
  expect(await stockApi(page, negocio.libro_id)).toMatchObject({
    modo: 'total', total_centavos: '10000', criterio_valuacion: 'ultimo_costo_con_iva',
  });
});

test('57-7 · Paso 6: B2 campos vacíos no guardan cero', async ({ page }) => {
  const negocio = await nuevoNegocio(page);
  await page.goto('/empezar/stock');
  await page.getByLabel('Insumo 1', { exact: true }).fill('Café en grano');
  await page.getByLabel('Unidad 1').selectOption('kg');
  await page.getByLabel('Cantidad 1').fill('2,5');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.locator('.error[role="alert"]'), 'El costo unitario vacío no se guarda como cero.')
    .toContainText('Costo unitario 1: completá el costo unitario.');
  await expect(page).toHaveURL('/empezar/stock');
  expect((await stockApi(page, negocio.libro_id)).modo).toBeNull();
  await page.getByLabel('Costo unitario 1').fill('0');
  await expect(page.locator('.total-stock .kpi')).toHaveText('$ 0,00');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  expect(await stockApi(page, negocio.libro_id)).toMatchObject({
    modo: 'detalle', total_centavos: '0', criterio_valuacion: 'ultimo_costo_con_iva',
  });

  await page.context().clearCookies();
  const enTotal = await nuevoNegocio(page);
  await page.goto('/empezar/stock');
  await elegirModo(page, 'Por total');
  await expect(page.locator('.total-stock .kpi')).toHaveText('—');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.locator('.error[role="alert"]'), 'El total vacío no se guarda como cero.')
    .toContainText('Completá el total del stock inicial.');
  await expect(page).toHaveURL('/empezar/stock');
  expect((await stockApi(page, enTotal.libro_id)).modo).toBeNull();
  await page.getByLabel('Total del stock inicial').fill('0');
  await expect(page.locator('.total-stock .kpi')).toHaveText('$ 0,00');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  expect(await stockApi(page, enTotal.libro_id)).toMatchObject({
    modo: 'total', total_centavos: '0', criterio_valuacion: 'ultimo_costo_con_iva',
  });
});

test('422 · Paso 6: tras un rechazo queda marcado el modo abierto con sus datos, a 1280 y 390', async ({ page }, informacion) => {
  test.setTimeout(120_000);
  for (const caso of [
    { ancho: 1280, alto: 800, captura: 'stock-rechazo-1280.png' },
    { ancho: 390, alto: 844, captura: 'stock-rechazo-390.png' },
  ]) {
    await page.setViewportSize({ width: caso.ancho, height: caso.alto });
    await page.context().clearCookies();
    // Condición fiscal vigente desde una fecha futura: el criterio de valuación no existe todavía
    // a la fecha de arranque y el servidor rechaza los modos detalle y total.
    const negocio = await nuevoNegocio(page, { fiscalDesde: fechaFuturaEnArgentina() });
    await page.goto('/empezar/stock');
    await expect(page.getByRole('heading', { name: '¿Cuánta mercadería tenés?' })).toBeVisible();

    // Rechazo del servidor con el detalle abierto: se conserva lo escrito.
    const esperarEnvio = async (enviar: () => Promise<void>) => {
      const respuesta = page.waitForResponse((r) => r.request().method() === 'POST'
        && new URL(r.url()).pathname === '/empezar/stock');
      await enviar();
      expect((await respuesta).status()).toBe(200);
      await expect(page.locator('form.formulario')).toHaveAttribute('aria-busy', 'false');
      await expect(page.getByRole('button', { name: 'Seguir' })).toBeEnabled();
    };
    const faltaCriterio = 'Completá tus datos fiscales para fijar el criterio de valuación del stock inicial.';
    await page.getByLabel('Insumo 1', { exact: true }).fill('Café inventado');
    await page.getByLabel('Cantidad 1').fill('2');
    await page.getByLabel('Costo unitario 1').fill('1.000,00');
    await esperarEnvio(() => page.getByRole('button', { name: 'Seguir' }).click());
    await expect(page.locator('.error[role="alert"]')).toContainText(faltaCriterio);
    await expect(page).toHaveURL('/empezar/stock');
    await expect(page.getByRole('radio', { name: /^Por detalle/ })).toBeChecked();
    await expect(page.getByLabel('Insumo 1', { exact: true })).toHaveValue('Café inventado');
    await expect(page.getByLabel('Cantidad 1')).toHaveValue('2');
    await expect(page.getByLabel('Costo unitario 1')).toHaveValue('1.000,00');

    // Por total con teclado en los dos anchos: flechas para elegir el modo, se completa el total
    // y Enter envía de verdad al servidor; tras el rechazo quedan marcados el modo y los datos.
    await page.getByRole('radio', { name: /^Por detalle/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: /^Por total/ })).toBeChecked();
    const total = page.getByLabel('Total del stock inicial');
    await total.fill('1.000,00');
    await esperarEnvio(() => total.press('Enter'));
    await expect(page.locator('.error[role="alert"]')).toContainText(faltaCriterio);
    await expect(page).toHaveURL('/empezar/stock');
    await expect(page.getByRole('radio', { name: /^Por total/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /^Por detalle/ })).not.toBeChecked();
    await expect(total).toHaveValue('1.000,00');
    await expect(page.locator('.total-stock .kpi')).toHaveText('$ 1.000,00');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Sin desborde horizontal.').toBe(true);
    await page.screenshot({ path: informacion.outputPath(caso.captura), animations: 'disabled', fullPage: true });

    // Con mouse se cambia a detalle (conserva los renglones) y después a «Lo cargo después»:
    // lo que se envía es lo que se ve.
    await page.getByRole('radio', { name: /^Por detalle/ }).check();
    await expect(page.getByRole('radio', { name: /^Por detalle/ })).toBeChecked();
    await expect(page.getByLabel('Insumo 1', { exact: true })).toHaveValue('Café inventado');
    await expect(page.getByLabel('Total del stock inicial')).toHaveCount(0);
    await page.getByRole('radio', { name: /^Lo cargo después/ }).check();
    await expect(page.getByLabel('Insumo 1', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/La apertura sale con la mercadería/)).toBeVisible();
    await page.getByRole('button', { name: 'Seguir' }).click();
    await expect(page).toHaveURL('/empezar/primer-dia');
    // Con vigencia futura, «Lo cargo después» se acepta igual; todavía no hay criterio a la fecha de arranque.
    expect(await stockApi(page, negocio.libro_id)).toMatchObject({
      modo: 'despues', total_centavos: '0', criterio_valuacion: null,
    });
  }
});

test('422 · Doble envío con rechazo: un solo pedido y se puede volver a enviar', async ({ page }) => {
  const negocio = await nuevoNegocio(page, { datosFiscales: false });
  await page.goto('/empezar/stock');
  await elegirModo(page, 'Por detalle');
  await page.getByLabel('Insumo 1', { exact: true }).fill('Café inventado');
  await page.getByLabel('Cantidad 1').fill('2');
  await page.getByLabel('Costo unitario 1').fill('9.999.999.999.999.999,99');
  const solicitudes: string[] = [];
  const respuestas: number[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/empezar/stock') solicitudes.push(r.postData() ?? '');
  });
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && new URL(r.url()).pathname === '/empezar/stock') respuestas.push(r.status());
  });
  await page.locator('form.formulario').evaluate((form) => {
    const formulario = form as HTMLFormElement;
    formulario.requestSubmit();
    formulario.requestSubmit();
  });
  await expect(page.locator('.error[role="alert"]')).toContainText('El total del stock excede el máximo de 18 dígitos en centavos.');
  await expect(page.locator('form.formulario')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByRole('button', { name: 'Seguir' })).toBeEnabled();
  await page.waitForLoadState('networkidle');
  expect(solicitudes, 'El segundo disparo no se encola si el primero fue rechazado.').toHaveLength(1);
  expect(respuestas).toEqual([200]);
  await expect(page.getByRole('radio', { name: /^Por detalle/ })).toBeChecked();
  await expect(page.getByLabel('Insumo 1', { exact: true })).toHaveValue('Café inventado');
  await expect(page.getByLabel('Cantidad 1')).toHaveValue('2');
  await expect(page.getByLabel('Costo unitario 1')).toHaveValue('9.999.999.999.999.999,99');

  await page.getByRole('radio', { name: /^Lo cargo después/ }).check();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');
  await expect.poll(() => solicitudes.length).toBe(2);
  expect(await stockApi(page, negocio.libro_id)).toMatchObject({
    modo: 'despues', total_centavos: '0', criterio_valuacion: 'ultimo_costo_con_iva',
  });
});
