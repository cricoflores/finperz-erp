// #364 · /cierre: el dueño descarta un cierre preparado, con confirmación y resultado. Datos inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function preparar(page: Page, contadorEmail: string) {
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
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [
    { correo: contadorEmail, especialidad: 'contador', confirmar_propuestas: true, aprobar_cierre: true },
  ] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-09-16', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const septiembre = await operar('preparar_cierre', { libro_id: negocio.libro_id, mes: '2026-09', resultado_control: 'ok' });
  const octubre = await operar('preparar_cierre', { libro_id: negocio.libro_id, mes: '2026-10', resultado_control: 'ok' });
  return { autorizacion, septiembre: septiembre.id as string, octubre: octubre.id as string, libro: negocio.libro_id };
}

test('R1.1 (#364) · el dueño ve el botón también con bloqueos, confirma, descarta y ve los otros meses; el contador no lo ve', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const contador = await cuentaInventada('Contador Ejemplo');
  const { autorizacion, libro, octubre } = await preparar(page, contador.email);
  const periodo = async (mes: string) => (await page.request.get(`/api/v1/libros/${libro}/periodos/${mes}`, { headers: autorizacion })).json();

  // Septiembre preparado con falta de stock inicial: la aprobación está oculta, el botón del dueño no.
  await page.goto(`/cierre?libro=${libro}&mes=2026-09`);
  await expect(page.getByRole('heading', { name: 'Cierre de septiembre 2026' })).toBeVisible();
  await expect(page.getByText('Falta el stock inicial', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar y bloquear septiembre' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Descartar cierre preparado' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('364-septiembre-falta-stock-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('364-septiembre-falta-stock-celular.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Octubre preparado con septiembre pendiente: la aprobación está oculta, el botón del dueño sigue visible.
  await page.goto(`/cierre?libro=${libro}&mes=2026-10`);
  await expect(page.getByRole('heading', { name: 'Cierre de octubre 2026' })).toBeVisible();
  await expect(page.getByText('Cerrá primero')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar y bloquear octubre' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Descartar cierre preparado' })).toBeVisible();

  // Confirmación cancelada: no cambia nada.
  await page.goto(`/cierre?libro=${libro}&mes=2026-09`);
  await page.getByRole('button', { name: 'Descartar cierre preparado' }).click();
  const dialogo = page.getByRole('dialog', { name: '¿Descartar el cierre preparado de septiembre?' });
  await expect(dialogo).toBeVisible();
  await expect(dialogo).toContainText('No se toca ningún movimiento: los asientos, saldos y stock quedan igual.');
  await expect(dialogo).toContainText('El mes sigue abierto y queda como nunca preparado.');
  await expect(dialogo).toContainText('Queda registrado que lo descartaste vos y cuándo. No pide código del autenticador.');
  await page.screenshot({ path: info.outputPath('364-confirmacion-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('364-confirmacion-celular.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo).toHaveCount(0);
  await expect.poll(async () => (await periodo('2026-09')).estado).toBe('listo_para_cerrar');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Confirmar: descarta septiembre, sigue abierto, sin tocar movimientos y muestra octubre preparado.
  await page.getByRole('button', { name: 'Descartar cierre preparado' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Descartar cierre preparado' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Descartaste el cierre preparado de septiembre' })).toBeVisible();
  await expect(page.getByText('El mes sigue abierto y no se tocó ningún movimiento. Si querés volver a cerrarlo, prepará los controles otra vez.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Todavía queda 1 mes listo para cerrar' })).toBeVisible();
  await expect(page.getByText('Octubre 2026', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ver octubre 2026' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Descartar cierre preparado' })).toHaveCount(0);
  expect(await periodo('2026-09')).toMatchObject({ estado: 'abierto' });
  expect(await periodo('2026-10')).toMatchObject({ id: octubre, estado: 'listo_para_cerrar' });
  await page.screenshot({ path: info.outputPath('364-resultado-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('364-resultado-celular.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  // El contador con permiso de aprobar ve el cierre, pero no el botón de descartar.
  const contextoContador = await browser.newContext({ baseURL, locale: 'es-AR' });
  try {
    const paginaContador = await contextoContador.newPage();
    await entrarConUsuario(paginaContador, contador);
    const tokenContador = await tokenDePrueba(paginaContador);
    const autorizacionContador = { Authorization: 'Bearer ' + tokenContador };
    const [invitacion] = await (await paginaContador.request.get('/api/v1/invitaciones', { headers: autorizacionContador })).json() as { id: string }[];
    const aceptada = await paginaContador.request.post('/api/v1/invitaciones', {
      headers: { ...autorizacionContador, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    });
    expect(aceptada.status(), await aceptada.text()).toBe(201);
    await paginaContador.goto(`/cierre?libro=${libro}&mes=2026-10`);
    await expect(paginaContador.getByRole('heading', { name: 'Cierre de octubre 2026' })).toBeVisible();
    await expect(paginaContador.getByText('Cerrá primero')).toBeVisible();
    await expect(paginaContador.getByRole('button', { name: 'Descartar cierre preparado' })).toHaveCount(0);
    await paginaContador.goto(`/cierre?libro=${libro}&mes=2026-09`);
    await expect(paginaContador.getByRole('heading', { name: 'Cierre de septiembre 2026' })).toBeVisible();
    await expect(paginaContador.getByRole('button', { name: 'Descartar cierre preparado' })).toHaveCount(0);
  } finally {
    await contextoContador.close();
  }
  await page.getByRole('button', { name: 'Volver al cierre del mes' }).click();
  await expect(page.getByRole('button', { name: 'Cerrar septiembre' })).toBeVisible();
});

test('R1.1 (#364) · si el pedido cambió, avisa, actualiza los datos y descarta el nuevo', async ({ page }, info) => {
  test.setTimeout(180_000);
  const contador = await cuentaInventada('Contador Ejemplo');
  const { autorizacion, libro, septiembre } = await preparar(page, contador.email);
  const operar = async (ruta: string, datos: object) => {
    const respuesta = await page.request.post(ruta, {
      headers: { ...autorizacion, 'Idempotency-Key': randomUUID() }, data: datos,
    });
    expect(respuesta.ok(), ruta + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(true);
    return respuesta.json();
  };
  await page.goto(`/cierre?libro=${libro}&mes=2026-09`);
  await expect(page.getByRole('button', { name: 'Descartar cierre preparado' })).toBeVisible();
  expect(await operar(`/api/v1/libros/${libro}/periodos/2026-09/descartar`, { pedido_id: septiembre }))
    .toMatchObject({ descartado: true });
  const nuevo = await operar('/app/operaciones/preparar_cierre', { libro_id: libro, mes: '2026-09', resultado_control: 'ok' });
  expect(nuevo.id).not.toBe(septiembre);

  await page.getByRole('button', { name: 'Descartar cierre preparado' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Descartar cierre preparado' }).click();
  await expect(page.locator('p.error[role="alert"]')).toHaveText('El pedido de cierre cambió. Mirá el mes de nuevo antes de descartarlo.');
  await expect(page.getByRole('button', { name: 'Descartar cierre preparado' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Descartar cierre preparado' })).toBeVisible();

  await page.getByRole('button', { name: 'Descartar cierre preparado' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Descartar cierre preparado' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Descartaste el cierre preparado de septiembre' })).toBeVisible();
  expect(await (await page.request.get(`/api/v1/libros/${libro}/periodos/2026-09`, { headers: autorizacion })).json())
    .toMatchObject({ estado: 'abierto' });
  await page.screenshot({ path: info.outputPath('364-pedido-cambiado.png'), animations: 'disabled', fullPage: true });
});
