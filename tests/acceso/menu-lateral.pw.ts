// R1.1 (#180): menú lateral de las pantallas del libro, contador de Bandeja y menú colapsable en celular.
// Datos inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function prepararNegocio(page: Page) {
  await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const autorizacion = { Authorization: 'Bearer ' + token };
  const operar = async (operacion: string, datos: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { ...autorizacion, 'Idempotency-Key': randomUUID() }, data: datos,
    });
    expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
    return respuesta.json();
  };
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
  return negocio;
}

test('R1.1 (#180) · menú lateral: destinos existentes, actual marcado, sin rotos y colapsable en celular', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { sujeto_id: sujetoId, libro_id: libroId } = await prepararNegocio(page);

  await page.goto(`/?sujeto=${encodeURIComponent(sujetoId)}&mes=2026-11`);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('link')).toHaveCount(8);
  await expect(menu.getByRole('link', { name: 'Inicio', exact: true })).toHaveAttribute('aria-current', 'page');
  for (const nombre of ['Importar extracto', 'Conciliación', 'Medios de pago', 'Nueva cuenta']) {
    await expect(menu.getByRole('link', { name: new RegExp(nombre) }), `${nombre} todavía no existe y no debe ir en el menú.`).toHaveCount(0);
  }
  await expect(menu.locator('[aria-disabled="true"]')).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true }).locator('.menu-lateral-num')).toHaveCount(0);

  // Desde el Inicio y desde cada pantalla siguiente se llega en un clic al próximo destino.
  await menu.getByRole('link', { name: 'Movimientos', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Movimientos', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Mayor', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/mayor\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('noviembre 2026');
  await expect(menu.getByRole('link', { name: 'Mayor', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Resultado', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/resultado\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Lo que entró y lo que salió en noviembre 2026' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Resultado', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Cierre del mes', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/cierre\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Cierre de noviembre 2026' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Cierre del mes', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Arqueos de caja', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/arqueo\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Arqueos de noviembre 2026' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Arqueos de caja', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/bandeja\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Bandeja', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Importar Fudo', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/importar/fudo\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Importar Fudo' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Importar Fudo', exact: true })).toHaveAttribute('aria-current', 'page');

  // Desde Importar Fudo también se llega en un clic a Cierre del mes, conservando el libro.
  await menu.getByRole('link', { name: 'Cierre del mes', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/cierre\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Cierre de');

  // En celular el menú se colapsa a un botón que lo abre y cierra sin desborde horizontal.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/?sujeto=${encodeURIComponent(sujetoId)}&mes=2026-11`);
  const boton = page.getByRole('button', { name: 'Menú', exact: true });
  await expect(boton).toBeVisible();
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Mayor', exact: true })).toBeHidden();
  await boton.click();
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('link', { name: 'Mayor', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath('menu-lateral-celular-abierto.png'), animations: 'disabled', fullPage: true });
  await boton.click();
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Mayor', exact: true })).toBeHidden();
});
