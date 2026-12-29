// R0-C (#57) · Paso 5: Tu mapa (/empezar/mapa). Datos inventados: Ana, Café Ejemplo, Banco Norte, Banco Sur.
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

async function mapaApi(page: Page, libroId: string) {
  const respuesta = await page.request.get(`/api/v1/libros/${libroId}/mapa`, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
  });
  expect(respuesta.status()).toBe(200);
  return respuesta.json();
}

async function cuentasApi(page: Page, libroId: string) {
  const respuesta = await page.request.get(`/api/v1/libros/${libroId}/cuentas`, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
  });
  expect(respuesta.status()).toBe(200);
  return respuesta.json() as Promise<{ id: string; codigo: string }[]>;
}

const arranque = (() => {
  const dia = new Date(Date.now() - 3 * 3600_000);
  return new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
})();

const fiscal = {
  cuit: '20-12345678-6', razon_social: 'Ana Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};

async function nuevoNegocio(page: Page, estructura: object, usoMixto: { tipo: string; nombre: string }[] = []) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: usoMixto });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal,
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  return negocio;
}

test('57-1 · Paso 5: mapa completo, GET sin escrituras, destino Banco Sur y conteo igual al tablero', async ({ page }, informacion) => {
  const negocio = await nuevoNegocio(page, {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: ['Banco Norte Ejemplo', 'Banco Sur Ejemplo'], billeteras: ['Mercado Pago'], tarjetas: [],
    cobros: ['efectivo', 'mercado_pago_qr', 'payway'], ecommerce: ['tiendanube'],
    delivery: ['rappi', 'mercado_pago_delivery', 'glovo'],
  }, [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }]);

  await page.goto('/empezar/resumen');
  await expect(page.getByRole('link', { name: 'Armar tu mapa' })).toBeVisible();
  await page.getByRole('link', { name: 'Armar tu mapa' }).click();
  await expect(page).toHaveURL('/empezar/mapa');
  await expect(page.getByText('Paso 5 de 7')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Pasos' }).locator('[aria-current="step"]')).toHaveText(/Tu mapa/);
  await expect(page.getByRole('heading', { name: 'Por dónde entra la plata de Café Ejemplo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cambiar a modo oscuro' })).toBeVisible();

  // Abrir en GET no persiste el mapa ni crea cuentas de cobro.
  expect(await mapaApi(page, negocio.libro_id)).toMatchObject({ caminos: [], cantidad_controles: 0 });
  const antes = await cuentasApi(page, negocio.libro_id);
  expect(antes.some(({ codigo }) => ['1.1.01.06.01', '1.1.01.06.50'].includes(codigo))).toBe(false);

  await expect(page.locator('.mapa-kpi'), 'El contador del mapa cuenta solo los controles activos, sin sumar los anotados.').toHaveText('15');
  await expect(page.locator('.controles li')).toHaveCount(15);
  await expect(page.locator('.camino')).toHaveCount(6);
  await expect(page.locator('.flecha')).toHaveCount(15);
  await expect(page.locator('.boton--fuego')).toHaveCount(1);
  await expect(page.locator('.bajada')).toContainText('es un control de tu cierre: finperz compara');
  expect(await page.locator('.bajada').textContent()).not.toContain('cierre.:');
  const etiquetas = await page.locator('.controles li .cuando').allTextContents();
  expect(etiquetas[0], 'El primer control de efectivo ya funciona: solo nombra la fuente.').toBe('caja');
  expect(etiquetas[1], 'Los depósitos de caja todavía no funcionan: se anuncian como próximamente.').toBe('Próximamente · bancos');
  expect(etiquetas[2], 'Los cobros de Mercado Pago todavía no funcionan.').toBe('Próximamente · billeteras');
  expect(etiquetas[4], 'Los retiros de la billetera todavía no funcionan.').toBe('Próximamente · bancos');
  expect(etiquetas[5], 'Los controles de Payway todavía no funcionan.').toBe('Próximamente · bancos');
  expect(etiquetas[8], 'Los controles de delivery todavía no funcionan.')
    .toBe('Próximamente · liquidación a mano o CSV');
  expect(etiquetas[14], 'El control de uso mixto todavía no funciona.').toBe('Próximamente · bancos y tarjetas');
  expect(etiquetas.join(' '), 'Ninguna etiqueta del mapa muestra recorridos internos.').not.toMatch(/\bR[12]\b|Desde R|PLACEHOLDER/);
  const anotados = page.getByRole('region', { name: 'Anotado · llega después' });
  await expect(anotados).toContainText('Tiendanube');
  await expect(anotados).toContainText('Glovo');

  // Con dos bancos se elige destino: Payway va a Banco Sur sin error aunque haya delivery MP y uso mixto.
  await page.getByLabel('Banco destino para Payway').selectOption('Banco Sur Ejemplo');
  await expect(page.getByRole('region', { name: 'Payway' }).locator('.nodo').last()).toContainText('Banco Sur Ejemplo');
  await expect(page.locator('.mapa-kpi')).toHaveText('15');
  await page.screenshot({ path: informacion.outputPath('mapa-escritorio.png'), animations: 'disabled', fullPage: true });

  await page.getByRole('button', { name: 'Está bien, seguir' }).click();
  await expect(page).toHaveURL('/empezar/stock');
  await expect(page.getByRole('heading', { name: '¿Cuánta mercadería tenés?' })).toBeVisible();
  const guardado = await mapaApi(page, negocio.libro_id);
  expect(guardado.cantidad_controles).toBe(15);
  expect(guardado.caminos.map(({ canal }: { canal: string }) => canal))
    .toEqual(['efectivo', 'mercado_pago', 'payway', 'rappi', 'mercado_pago_delivery', 'uso_mixto_1']);
  const payway = guardado.caminos.find(({ canal }: { canal: string }) => canal === 'payway');
  expect(payway.nodos.at(-1).nombre, 'El banco destino elegido para Payway debe guardarse en el mapa.').toBe('Banco Sur Ejemplo');
  expect(payway.nodos[1]).toMatchObject({ cuenta_codigo: '1.1.01.06.01', cuenta_nombre: 'Payway a acreditar' });

  // Al recargar muestra lo guardado con códigos reales y el destino elegido.
  await page.goto('/empezar/mapa');
  await expect(page.locator('.mapa-kpi')).toHaveText('15');
  await expect(page.getByLabel('Banco destino para Payway')).toHaveValue('Banco Sur Ejemplo');
  await expect(page.getByRole('region', { name: 'Payway' })).toContainText('Banco Sur Ejemplo');
  await expect(page.getByRole('region', { name: 'Payway' })).toContainText('1.1.01.06.01');

  // Tablero tras abrir: el conteo coincide con el mapa.
  await page.goto('/empezar/primer-dia');
  await page.getByLabel('Fecha de arranque').fill(arranque);
  await page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/).check();
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByText('15 controles armados a partir de tu mapa.')).toBeVisible();
});

test('57-2 · Paso 5: sin negocio, sin estructura y sin cobros muestran avisos y enlaces', async ({ page }) => {
  // Sin negocio.
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  await operar(page, 'responder_negocio', { lleva_negocio: false });
  await page.goto('/empezar/mapa');
  await expect(page.getByText('No cargaste un negocio, así que no hay mapa de cobro.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Volver a Tu negocio' })).toHaveAttribute('href', '/empezar/negocio');
  await expect(page.getByRole('button', { name: 'Está bien, seguir' })).toHaveCount(0);

  // Sin estructura.
  await page.context().clearCookies();
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await page.goto('/empezar/mapa');
  await expect(page.getByText(/Antes de armar tu mapa completá Tu estructura/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Cargar tu estructura' }).last()).toHaveAttribute('href', '/empezar/estructura');
  await expect(page.getByRole('button', { name: 'Está bien, seguir' })).toHaveCount(0);

  // Sin cobros activos: estado vacío y anotados no suman.
  await page.context().clearCookies();
  await nuevoNegocio(page, {
    locales: { cantidad: 0, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: [], ecommerce: ['tiendanube'], delivery: ['glovo'],
  });
  await page.goto('/empezar/mapa');
  await expect(page.getByRole('heading', { name: 'Todavía no elegiste por dónde te pagan.' })).toBeVisible();
  await expect(page.locator('.mapa-kpi')).toHaveText('0');
  await expect(page.locator('.camino')).toHaveCount(0);
  await expect(page.locator('.mapa-vacio').getByRole('link', { name: 'Cambiá tus respuestas' })).toHaveAttribute('href', '/empezar/estructura');
  const anotados = page.getByRole('region', { name: 'Anotado · llega después' });
  await expect(anotados).toContainText('Tiendanube');
  await expect(anotados).toContainText('Glovo');
});

test('57-3 · Paso 5: varios locales no inflan controles, error 409 del motor visible y celular sin desborde', async ({ page }, informacion) => {
  const negocio = await nuevoNegocio(page, {
    locales: { cantidad: 2, detalle: [{ nombre: 'Café Centro' }, { nombre: 'Café Norte' }], reparto: 'ventas' },
    punto_venta: null, quiere_probar_punto_venta: false,
    bancos: ['Banco Inventado del Sur con un Nombre Muy Largo', 'Segundo Banco Inventado del Sur'],
    billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo', 'mercado_pago_qr', 'payway'],
    ecommerce: [], delivery: [],
  });

  // Saldo en 1.1.01.06 antes de guardar el mapa: el motor rechaza con 409.
  const cuentas = await cuentasApi(page, negocio.libro_id);
  const saldos = cuentas.find(({ codigo }) => codigo === '1.1.01.06')!;
  const ventas = cuentas.find(({ codigo }) => codigo === '4.1.01')!;
  await operar(page, 'registrar_asiento', {
    libro_id: negocio.libro_id, fecha: '2090-01-10', tipo: 'manual', motivo: 'Saldo inventado de prueba',
    renglones: [{ cuenta_id: saldos.id, debe: '10,00' }, { cuenta_id: ventas.id, haber: '10,00' }],
  });

  await page.goto('/empezar/mapa');
  await expect(page.getByText(/Varios locales llega después/)).toBeVisible();
  await expect(page.locator('.mapa-kpi')).toHaveText('8');
  await expect(page.locator('.camino')).toHaveCount(3);

  await page.setViewportSize({ width: 390, height: 844 });
  const sinDesborde = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(sinDesborde, 'Sin desborde horizontal en celular.').toBe(true);
  await page.screenshot({ path: informacion.outputPath('mapa-celular.png'), animations: 'disabled', fullPage: true });

  await page.getByRole('button', { name: 'Está bien, seguir' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('1.1.01.06 tiene saldo');
  await expect(page).toHaveURL('/empezar/mapa');
});
