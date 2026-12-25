// R1.1 / R1.5 (#165): pantalla web de arqueo de caja desde /cierre.
// Datos inventados: Café Ejemplo, Caja $ 105.000,00, motivo «Vuelto mal dado».
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const mes = '2026-11';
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
  });
  const sujetoId = negocio.sujeto_id as string;
  const libroId = negocio.libro_id as string;
  await operar('guardar_estructura', { sujeto_id: sujetoId, estructura });
  await operar('guardar_mapa_cobro', { libro_id: libroId });
  await operar('guardar_stock_inicial', { libro_id: libroId, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10500000' }],
  });
  const respuesta = await page.request.get(`/api/v1/libros/${libroId}/cuentas`, { headers: autorizacion });
  expect(respuesta.status()).toBe(200);
  const cuentas = await respuesta.json() as { id: string; codigo: string; nombre: string }[];
  return { token, autorizacion, sujetoId, libroId, cuentas };
}

const contarArqueos = (libro: string) => conPostgres(async (bd) => {
  const [fila] = await bd<{ cantidad: number }[]>`
    select count(*)::int as cantidad from public.arqueos_caja where libro_id = ${libro}`;
  return fila.cantidad;
});

const contarAsientosDeArqueo = (libro: string) => conPostgres(async (bd) => {
  const [fila] = await bd<{ cantidad: number }[]>`
    select count(*)::int as cantidad from public.asientos
    where libro_id = ${libro} and motivo like 'Arqueo de caja:%'`;
  return fila.cantidad;
});

const usuarioDelToken = (token: string) =>
  (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;

async function sinDesbordeHorizontal(page: Page, ancho: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
}

test('R1.1 (#165) · desde /cierre cargo arqueos con motivo, cuadre sin motivo y sobrante; listado, mayor, resultado y control', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libroId, cuentas } = await prepararNegocio(page);
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;

  // Desde /cierre, con el mes en la URL, se llega a la pantalla de arqueo.
  await page.goto(`/cierre?libro=${libroId}&mes=${mes}`);
  await expect(page.getByRole('heading', { name: 'Cierre de noviembre 2026' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Menú del negocio' }).getByRole('link', { name: 'Arqueos de caja' }).click();
  await expect(page).toHaveURL(new RegExp(`/arqueo\\?libro=${libroId}&mes=${mes}`));
  await expect(page.getByRole('heading', { name: 'Arqueos de noviembre 2026' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (0)' })).toBeVisible();
  await expect(page.getByText('Todavía no hay arqueos de caja en noviembre 2026.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('arqueo-vacio-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await sinDesbordeHorizontal(page, 390);
  await page.screenshot({ path: info.outputPath('arqueo-vacio-celular.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  const carga = page.locator('section[aria-labelledby="titulo-cargar-arqueo"]');
  const recordatorio = 'Contá sin las propinas en efectivo: no se registran en el libro. Si quedaron en el cajón, apartalas antes de contar.';
  const contado = carga.getByLabel('Efectivo contado ($)');
  await expect(carga.getByText(recordatorio, { exact: true })).toBeVisible();
  await expect(contado).toHaveAttribute('aria-describedby', 'arqueo-contado-ayuda');
  await expect(contado).toHaveAccessibleDescription(recordatorio);
  await carga.getByLabel('Fecha').fill('2026-11-21');
  await contado.fill('104500,00');
  await expect(carga.getByText('Faltante de efectivo.', { exact: true })).toBeVisible();
  await expect(carga.getByText('− $ 500,00', { exact: true })).toBeVisible();
  await expect(carga.getByLabel('Motivo')).toHaveAttribute('required');
  await page.screenshot({ path: info.outputPath('arqueo-formulario-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 375, height: 812 });
  const ayudaContado = carga.locator('#arqueo-contado-ayuda');
  for (const tema of ['claro', 'oscuro']) {
    if ((await page.locator('html').getAttribute('data-theme')) !== (tema === 'oscuro' ? 'dark' : 'light')) {
      await page.getByRole('button', { name: tema === 'oscuro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
    }
    await sinDesbordeHorizontal(page, 375);
    await expect(ayudaContado).toHaveText(recordatorio);
    const caja = (await ayudaContado.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(375);
    expect(await ayudaContado.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`arqueo-formulario-375-${tema}.png`), animations: 'disabled', fullPage: true });
  }
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  await page.setViewportSize({ width: 1280, height: 900 });

  // Contraejemplo: saltar la validación HTML del motivo no saltea el motor ni Postgres.
  await page.locator('#arqueo-motivo').evaluate((elemento) => elemento.removeAttribute('required'));
  await carga.getByRole('button', { name: 'Registrar arqueo' }).click();
  await expect(carga.getByRole('alert')).toContainText('exige un motivo');
  expect(await contarArqueos(libroId)).toBe(0);
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (0)' })).toBeVisible();

  // Faltante de $ 500,00 con motivo «Vuelto mal dado»: registra, lista y va a 5.6.01 contra Caja.
  await carga.getByLabel('Motivo').fill('Vuelto mal dado');
  await carga.getByRole('button', { name: 'Registrar arqueo' }).click();
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (1)' })).toBeVisible();
  const tabla = page.getByRole('table', { name: 'Arqueos de caja del mes' });
  const filaFaltante = tabla.getByRole('row', { name: /21\/11\/2026/ });
  await expect(filaFaltante).toContainText('$ 105.000,00');
  await expect(filaFaltante).toContainText('$ 104.500,00');
  await expect(filaFaltante).toContainText('− $ 500,00');
  await expect(filaFaltante).toContainText('Vuelto mal dado');
  await page.screenshot({ path: info.outputPath('arqueo-listado-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await sinDesbordeHorizontal(page, 390);
  await page.screenshot({ path: info.outputPath('arqueo-listado-celular.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Criterio 1: con solo el faltante de $ 500,00 el asiento ya se ve en /mayor y /resultado.
  await page.goto(`/mayor?libro=${libroId}&mes=${mes}&cuenta=${cuenta('5.6.01').id}`);
  await expect(page.getByRole('heading', { name: 'Diferencias de caja, noviembre 2026' })).toBeVisible();
  await expect(page.getByText('Arqueo de caja: Vuelto mal dado')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Mayor por día' })).toContainText('$ 500,00');
  await page.goto(`/mayor?libro=${libroId}&mes=${mes}&cuenta=${cuenta('1.1.01.01').id}`);
  await expect(page.getByRole('heading', { name: 'Efectivo en poder (caja), noviembre 2026' })).toBeVisible();
  await expect(page.getByText('Arqueo de caja: Vuelto mal dado')).toBeVisible();
  await page.goto(`/resultado?libro=${libroId}&mes=${mes}`);
  const egresos = page.getByRole('table', { name: 'Estado de resultados' });
  await egresos.getByRole('button', { name: 'Diferencias de caja y redondeo' }).click();
  await expect(egresos.getByRole('row', { name: /5\.6\.01/ })).toContainText('Diferencias de caja');
  await expect(egresos.getByRole('row', { name: /5\.6\.01/ })).toContainText('− $ 500,00');

  await page.goto(`/arqueo?libro=${libroId}&mes=${mes}`);
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (1)' })).toBeVisible();
  const carga2 = page.locator('section[aria-labelledby="titulo-cargar-arqueo"]');
  const tabla2 = page.getByRole('table', { name: 'Arqueos de caja del mes' });

  // Criterio 2: arqueo que cuadra en cero, sin motivo, se acepta y no genera asiento.
  await carga2.getByLabel('Fecha').fill('2026-11-22');
  await expect(carga2.getByText('$ 104.500,00').first()).toBeVisible();
  await carga2.getByLabel('Efectivo contado ($)').fill('104500,00');
  await expect(carga2.getByText('El arqueo cuadra en cero.', { exact: true })).toBeVisible();
  await expect(carga2.getByLabel('Motivo')).not.toHaveAttribute('required');
  await carga2.getByRole('button', { name: 'Registrar arqueo' }).click();
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (2)' })).toBeVisible();
  const filaCuadra = tabla2.getByRole('row', { name: /22\/11\/2026/ });
  await expect(filaCuadra).toContainText('$ 0,00');
  await expect(filaCuadra).toContainText('Sin motivo');
  expect(await contarArqueos(libroId)).toBe(2);
  expect(await contarAsientosDeArqueo(libroId)).toBe(1);

  // Criterio 3 y sobrante: doble clic del mismo envío no duplica arqueo ni asiento (G4).
  await carga2.getByLabel('Fecha').fill('2026-11-23');
  await expect(carga2.getByText('$ 104.500,00').first()).toBeVisible();
  await carga2.getByLabel('Efectivo contado ($)').fill('104800,00');
  await expect(carga2.getByText('Sobrante de efectivo.', { exact: true })).toBeVisible();
  await expect(carga2.getByText('+ $ 300,00', { exact: true })).toBeVisible();
  await carga2.getByLabel('Motivo').fill('Sobrante de caja');
  await carga2.getByRole('button', { name: 'Registrar arqueo' }).dblclick();
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (3)' })).toBeVisible();
  const filaSobrante = tabla2.getByRole('row', { name: /23\/11\/2026/ });
  await expect(filaSobrante).toContainText('+ $ 300,00');
  await expect(filaSobrante).toContainText('Sobrante de caja');
  expect(await contarArqueos(libroId)).toBe(3);
  expect(await contarAsientosDeArqueo(libroId)).toBe(2);

  // Caja contada en cero ($ 0,00): se acepta con motivo y genera asiento; negativo se rechaza.
  await carga2.getByLabel('Fecha').fill('2026-11-24');
  await expect(carga2.getByText('$ 104.800,00').first()).toBeVisible();
  await carga2.getByLabel('Efectivo contado ($)').fill('-1');
  await carga2.getByRole('button', { name: 'Registrar arqueo' }).click();
  await expect(carga2.getByRole('alert')).toContainText('cero o más');
  expect(await contarArqueos(libroId)).toBe(3);
  await carga2.getByLabel('Efectivo contado ($)').fill('0,00');
  await expect(carga2.getByText('Faltante de efectivo.', { exact: true })).toBeVisible();
  await expect(carga2.getByText('− $ 104.800,00', { exact: true })).toBeVisible();
  await expect(carga2.getByLabel('Motivo')).toHaveAttribute('required');
  await carga2.getByLabel('Motivo').fill('Caja vaciada');
  await carga2.getByRole('button', { name: 'Registrar arqueo' }).click();
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (4)' })).toBeVisible();
  const filaCero = tabla2.getByRole('row', { name: /24\/11\/2026/ });
  await expect(filaCero).toContainText('$ 0,00');
  await expect(filaCero).toContainText('− $ 104.800,00');
  await expect(filaCero).toContainText('Caja vaciada');
  expect(await contarArqueos(libroId)).toBe(4);
  expect(await contarAsientosDeArqueo(libroId)).toBe(3);

  await page.goto(`/cierre?libro=${libroId}&mes=${mes}`);
  await page.getByRole('button', { name: 'Cerrar noviembre' }).click();
  const controlArqueos = page.locator('.cierre-controles li').filter({ hasText: 'Arqueos con motivo' });
  await expect(controlArqueos.getByRole('status')).toHaveText('Completo');
  await page.screenshot({ path: info.outputPath('arqueo-cierre-control.png'), animations: 'disabled', fullPage: true });

  // En «Mis finanzas» (libro personal) el recordatorio no aparece.
  await page.goto('/mis-finanzas');
  await page.getByRole('button', { name: 'Activar Mis finanzas' }).click();
  await expect(page.getByRole('button', { name: 'Agregar cuenta' })).toBeVisible();
  await expect(page.getByText(recordatorio)).toHaveCount(0);
  await expect(page.getByText('propinas en efectivo')).toHaveCount(0);
});

test('R1.1 (#165) · solo lectura ve el listado sin formulario, no puede registrar y un negocio ajeno no ve el libro', async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const { autorizacion, sujetoId, libroId } = await prepararNegocio(page);

  const lector = await cuentaInventada('Lector Ejemplo');
  const contextoLector = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', locale: 'es-AR' });
  try {
    const paginaLector = await contextoLector.newPage();
    await entrarConUsuario(paginaLector, lector);
    const tokenLector = await tokenDePrueba(paginaLector);
    const autorizacionLector = { Authorization: 'Bearer ' + tokenLector };

    const invitacion = await page.request.post(`/api/v1/sujetos/${sujetoId}/invitaciones`, {
      headers: { ...autorizacion, 'Idempotency-Key': randomUUID() }, data: { correo: lector.email },
    });
    expect(invitacion.status(), await invitacion.text()).toBe(201);
    const { id: invitacionId } = await invitacion.json() as { id: string };
    const aceptada = await paginaLector.request.post('/api/v1/invitaciones', {
      headers: { ...autorizacionLector, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacionId },
    });
    expect(aceptada.status(), await aceptada.text()).toBe(201);
    const permisos = await page.request.patch(`/api/v1/sujetos/${sujetoId}/permisos`, {
      headers: { ...autorizacion, 'Idempotency-Key': randomUUID() },
      data: { usuario_id: usuarioDelToken(tokenLector), permisos: ['ver'] },
    });
    expect(permisos.status(), await permisos.text()).toBe(200);

    await paginaLector.setViewportSize({ width: 1280, height: 900 });
    await paginaLector.goto(`/arqueo?libro=${libroId}&mes=${mes}`);
    await expect(paginaLector.getByRole('heading', { name: 'Arqueos de noviembre 2026' })).toBeVisible();
    await expect(paginaLector.getByRole('note')).toContainText('Solo lectura');
    await expect(paginaLector.getByText('Todavía no hay arqueos de caja en noviembre 2026.')).toBeVisible();
    await expect(paginaLector.getByRole('button', { name: 'Registrar arqueo' })).toHaveCount(0);
    await expect(paginaLector.getByLabel('Efectivo contado ($)')).toHaveCount(0);
    await paginaLector.screenshot({ path: info.outputPath('arqueo-solo-lectura-escritorio.png'), animations: 'disabled', fullPage: true });

    const forzado = await paginaLector.request.post(`/api/v1/libros/${libroId}/arqueos`, {
      headers: { ...autorizacionLector, 'Idempotency-Key': randomUUID() },
      data: { fecha: '2026-11-21', saldo_contado_centavos: '10450000', motivo: 'Intento lector' },
    });
    expect(forzado.status(), await forzado.text()).toBe(403);
    expect((await forzado.json() as { error: string }).error).toContain('permiso');
    expect(await contarArqueos(libroId)).toBe(0);
  } finally {
    await contextoLector.close();
  }

  const ajeno = await cuentaInventada('Ajeno Ejemplo');
  const contextoAjeno = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', locale: 'es-AR' });
  try {
    const paginaAjena = await contextoAjeno.newPage();
    await entrarConUsuario(paginaAjena, ajeno);
    const tokenAjeno = await tokenDePrueba(paginaAjena);
    await paginaAjena.goto(`/arqueo?libro=${libroId}&mes=${mes}`);
    await expect(paginaAjena).not.toHaveURL(/\/arqueo/);
    await expect(paginaAjena.getByRole('heading', { name: 'Arqueos de noviembre 2026' })).toHaveCount(0);
    const forzadoAjeno = await paginaAjena.request.post(`/api/v1/libros/${libroId}/arqueos`, {
      headers: { Authorization: 'Bearer ' + tokenAjeno, 'Idempotency-Key': randomUUID() },
      data: { fecha: '2026-11-21', saldo_contado_centavos: '10450000', motivo: 'Intento ajeno' },
    });
    expect(forzadoAjeno.status(), await forzadoAjeno.text()).toBe(404);
    expect(await contarArqueos(libroId)).toBe(0);
  } finally {
    await contextoAjeno.close();
  }
});
