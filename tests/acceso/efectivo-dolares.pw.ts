// #371 · Pantallas de efectivo en dólares: carga con cotización, moneda visible, avisos y salida frenada.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type Cuenta = { id: string; codigo: string; nombre: string; moneda: string | null; padre_id: string | null };
const usuarioDeToken = (token: string) =>
  (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;

async function capturarAmbos(page: Page, info: TestInfo, nombre: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath(`${nombre}-390.png`), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: info.outputPath(`${nombre}-1280.png`), animations: 'disabled', fullPage: true });
}

async function preparar(page: Page) {
  await completarIngreso(page, 'Titular Dólares');
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  const operar = async (operacion: string, data: object) => {
    const r = await page.request.post('/app/operaciones/' + operacion, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() }, data,
    });
    expect(r.status(), `${operacion}: ${r.ok() ? '' : await r.text()}`).toBe(200);
    return r.json();
  };
  await operar('responder_vos', { nombre: 'Titular Dólares', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: negocio.sujeto_id, estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const lista = await (await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, { headers })).json() as Cuenta[];
  const porCodigo = (codigo: string) => lista.find((c) => c.codigo === codigo)!;
  return { ...negocio, headers, api: `/api/v1/libros/${negocio.libro_id}`, porCodigo };
}

test('1 · carga en dólares con cotización, mayor en USD y pesos, moneda en el plan, aviso en medios de pago y salida frenada', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const b = await preparar(page);
  const dolares = b.porCodigo('1.1.01.02'), ventas = b.porCodigo('4.1.01'), caja = b.porCodigo('1.1.01.01');
  expect(dolares.moneda).toBe('USD');

  await page.goto(`/movimientos?libro=${b.libro_id}`);
  const form = page.locator('form.mov-form-manual');
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-11-18');
  await form.locator('#manual-motivo').fill('Venta de salón cobrada en dólares');
  await form.locator('#cuenta-1').selectOption(dolares.id);
  await expect(form.locator('label[for="debe-1"]')).toHaveText('Debe (USD)');
  await expect(form.locator('#cuenta-1 option', { hasText: `USD · ${dolares.codigo} ${dolares.nombre}` })).toHaveCount(1);
  await form.locator('#debe-1').fill('100,00');

  // Estado 2: sin cotización para la fecha no se registra, totales en «—» y guardar deshabilitado.
  await expect(form.getByRole('alert')).toContainText('No hay cotización para el 18/11/2026.');
  await expect(form.locator('.mov-totales-vivos')).toContainText('Debe: —');
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeDisabled();
  await capturarAmbos(page, info, 'movimientos-falta-cotizacion');

  // Enter con el campo vacío no hace nada.
  await form.locator('#cotizacion-manual-fecha').press('Enter');
  await page.waitForTimeout(300);
  await expect(form.getByRole('alert').filter({ hasText: 'Ingresá la cotización BNA vendedor' })).toHaveCount(0);

  // Un error al guardar la cotización renueva la clave de idempotencia cuando cambia el valor.
  const pedidoCotizacion = (valor: string) => page.waitForRequest((req) =>
    req.method() === 'POST' && !!req.headers()['next-action'] && (req.postData() ?? '').includes(valor));
  await form.locator('#cotizacion-manual-fecha').fill('sin-valor');
  const [pedidoError] = await Promise.all([
    pedidoCotizacion('sin-valor'),
    form.getByRole('button', { name: 'Guardar cotización', exact: true }).click(),
  ]);
  await expect(form.getByRole('alert').filter({ hasText: 'Ingresá la cotización BNA vendedor' })).toBeVisible();
  const [pedidoMismo] = await Promise.all([
    pedidoCotizacion('sin-valor'),
    form.getByRole('button', { name: 'Guardar cotización', exact: true }).click(),
  ]);
  await expect(form.getByRole('button', { name: 'Guardar cotización', exact: true })).toBeEnabled();
  await form.locator('#cotizacion-manual-fecha').fill('1040,00');
  const botonCotizacion = form.getByRole('button', { name: 'Guardar cotización', exact: true });
  await botonCotizacion.focus();
  await expect(botonCotizacion).toBeFocused();
  const [pedidoOk] = await Promise.all([
    pedidoCotizacion('1040,00'),
    botonCotizacion.press('Enter'),
  ]);
  const claves = [pedidoError.postData() ?? '', pedidoMismo.postData() ?? '', pedidoOk.postData() ?? ''].map((cuerpo) =>
    [...cuerpo.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)].map((m) => m[0]).at(-1));
  expect(claves[0]).toBeTruthy();
  expect(claves[1]).toBe(claves[0]);
  expect(claves[2]).not.toBe(claves[0]);
  const cotizacion = form.locator('.mov-cotizacion');
  await expect(cotizacion).toContainText('BNA vendedor');
  await expect(cotizacion).toContainText('Fecha: 18/11/2026');
  await expect(cotizacion).toContainText('Origen: carga manual');
  await expect(cotizacion).toContainText('USD 100,00 × $ 1.040,00');
  await expect(cotizacion).toContainText('= $ 104.000,00');
  await expect(cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true })).toBeVisible();
  await form.locator('#cuenta-2').selectOption(ventas.id);
  await form.locator('#haber-2').fill('104000,00');
  await expect(form.locator('.mov-totales-vivos')).toContainText('Diferencia: $ 0,00');
  await capturarAmbos(page, info, 'movimientos-carga-usd');

  // Con el cambio abierto, Enter sobre «Cancelar» lo cierra sin tocar la cotización.
  await cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  const cambioCancelar = cotizacion.locator('[aria-label="Cambiar cotización del día"]');
  await expect(cambioCancelar).toBeVisible();
  const botonCancelar = cambioCancelar.getByRole('button', { name: 'Cancelar', exact: true });
  await botonCancelar.focus();
  await expect(botonCancelar).toBeFocused();
  await botonCancelar.press('Enter');
  await expect(cambioCancelar).toHaveCount(0);
  await expect(cotizacion).toContainText('$ 1.040,00');
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeEnabled();

  // Cambiar cotización: reutiliza el formulario manual del día y guarda una revisión para la fecha.
  await cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  const cambio = cotizacion.locator('[aria-label="Cambiar cotización del día"]');
  await expect(cambio.locator('#cotizacion-manual-fecha')).toHaveValue('1040,00');
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeDisabled();
  await cambio.locator('#cotizacion-manual-fecha').fill('1050,00');
  await capturarAmbos(page, info, 'movimientos-cambiar-cotizacion');
  // Enter desde otro campo con el cambio abierto tampoco envía el movimiento.
  await form.locator('#manual-motivo').press('Enter');
  await expect(cambio).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Venta de salón cobrada en dólares' })).toHaveCount(0);
  expect((await conPostgres((bd) => bd<{ cantidad: number }[]>`
    select count(*)::int as cantidad from public.asientos
    where libro_id = ${b.libro_id} and motivo = 'Venta de salón cobrada en dólares'`))[0].cantidad).toBe(0);
  // Enter en el campo guarda la cotización y no envía el movimiento con la cotización vieja.
  await cambio.locator('#cotizacion-manual-fecha').press('Enter');
  await expect(cotizacion).toContainText('$ 1.050,00');
  await expect(cotizacion).toContainText('= $ 105.000,00');
  await expect(page.getByRole('heading', { name: 'Venta de salón cobrada en dólares' })).toHaveCount(0);
  expect((await conPostgres((bd) => bd<{ cantidad: number }[]>`
    select count(*)::int as cantidad from public.asientos
    where libro_id = ${b.libro_id} and motivo = 'Venta de salón cobrada en dólares'`))[0].cantidad).toBe(0);
  await expect(cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true })).toBeVisible();
  await cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  await cambio.locator('#cotizacion-manual-fecha').fill('1040,00');
  let liberarGuardado!: () => void;
  const esperaGuardado = new Promise<void>((resolve) => { liberarGuardado = resolve; });
  await page.route('**/movimientos**', async (route) => {
    if (route.request().method() === 'POST' && (route.request().postData() ?? '').includes('1040,00')) {
      await esperaGuardado;
    }
    await route.continue();
  });
  const guardandoCotizacion = cambio.getByRole('button', { name: 'Guardar cotización', exact: true }).click();
  await expect(form.getByRole('button', { name: 'Guardando cotización…', exact: true })).toBeDisabled();
  await expect(cambio.locator('#cotizacion-manual-fecha')).toBeDisabled();
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeDisabled();
  await form.locator('#manual-motivo').press('Enter');
  await expect(cambio).toBeVisible();
  liberarGuardado();
  await guardandoCotizacion;
  await page.unroute('**/movimientos**');
  await expect(cotizacion).toContainText('$ 1.040,00');
  await expect(cotizacion).toContainText('= $ 104.000,00');
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeEnabled();

  // Cambiar cotización se cierra si el bloque se oculta (cuenta en pesos o salida frenada).
  await cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  await expect(cambio).toBeVisible();
  await form.locator('#cuenta-1').selectOption(caja.id);
  await expect(form.locator('.mov-cotizacion')).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeEnabled();
  await form.locator('#cuenta-1').selectOption(dolares.id);
  await expect(form.locator('.mov-cotizacion')).toContainText('BNA vendedor');
  await expect(form.getByRole('button', { name: 'Cambiar cotización', exact: true })).toBeVisible();
  await expect(cambio).toHaveCount(0);
  await form.locator('.mov-cotizacion').getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  await expect(cambio).toBeVisible();
  await form.locator('#cuenta-2').selectOption(dolares.id);
  await expect(form.getByRole('alert', { name: 'Salida de dólares no disponible' })).toBeVisible();
  await expect(form.locator('.mov-cotizacion')).toHaveCount(0);
  await expect(cambio).toHaveCount(0);
  await form.locator('#cuenta-2').selectOption(ventas.id);
  await expect(form.locator('.mov-cotizacion')).toContainText('BNA vendedor');
  await expect(cambio).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeEnabled();

  await form.getByRole('button', { name: 'Guardar movimiento', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Venta de salón cobrada en dólares' })).toBeVisible();
  const urlAsiento = page.url();
  const renglonesAsiento = page.getByRole('table', { name: 'Renglones del asiento' });
  await expect(renglonesAsiento.locator('.mov-renglon-moneda')).toContainText('USD 100,00');
  await expect(renglonesAsiento.locator('.mov-renglon-moneda')).toContainText('cotización $ 1.040,00');
  const filas = await conPostgres((bd) => bd<{ moneda: string; debe: string; haber: string; original: string | null; tasa: string | null }[]>`
    select r.moneda, r.debe::text as debe, r.haber::text as haber, r.importe_original::text as original,
      r.cotizacion_millonesimas::text as tasa
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where a.libro_id = ${b.libro_id} and a.motivo = 'Venta de salón cobrada en dólares' order by r.orden`);
  expect(filas).toEqual([
    { moneda: 'USD', debe: '10400000', haber: '0', original: '10000', tasa: '1040000000' },
    { moneda: 'ARS', debe: '0', haber: '10400000', original: null, tasa: null },
  ]);

  // Estado 4: la salida de dólares se frena con aviso, totales en «—» y sin cotización.
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-11-18');
  await form.locator('#cuenta-2').selectOption(dolares.id);
  await expect(form.locator('label[for="haber-2"]')).toHaveText('Haber (USD)');
  await form.locator('#haber-2').fill('10,00');
  const avisoSalida = form.getByRole('alert', { name: 'Salida de dólares no disponible' });
  await expect(avisoSalida).toContainText('Todavía no se puede registrar la salida de dólares');
  await expect(avisoSalida).toContainText('No lo cargues como si fueran pesos.');
  await expect(form.locator('.mov-totales-vivos')).toContainText('Debe: —');
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeDisabled();
  await expect(form.locator('.mov-cotizacion')).toHaveCount(0);
  await capturarAmbos(page, info, 'movimientos-salida-frenada');
  await form.locator('#haber-2').fill('0,00');
  await expect(avisoSalida).toHaveCount(0);
  await expect(form.locator('.mov-cotizacion')).toContainText('BNA vendedor');

  // Cambiar la cotización del día después de registrar: el asiento y el mayor conservan los pesos originales.
  await form.locator('.mov-cotizacion').getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  const cambioPosterior = form.locator('[aria-label="Cambiar cotización del día"]');
  await cambioPosterior.locator('#cotizacion-manual-fecha').fill('1100,00');
  await cambioPosterior.locator('#cotizacion-manual-fecha').press('Enter');
  await expect(cambioPosterior).toHaveCount(0);
  await expect(form.locator('.mov-cotizacion').getByRole('button', { name: 'Cambiar cotización', exact: true })).toBeVisible();
  const vigente = await conPostgres((bd) => bd<{ valor: string }[]>`
    select valor_millonesimas::text as valor from public.cotizaciones
    where sujeto_id = ${b.sujeto_id} and fecha = '2026-11-18' order by id desc limit 1`);
  expect(vigente[0]?.valor).toBe('1100000000');
  expect((await conPostgres((bd) => bd<{ cantidad: number }[]>`
    select count(*)::int as cantidad from public.asientos
    where libro_id = ${b.libro_id} and motivo = 'Venta de salón cobrada en dólares'`))[0].cantidad).toBe(1);
  await page.goto(urlAsiento);
  const renglonesDespues = page.getByRole('table', { name: 'Renglones del asiento' });
  await expect(renglonesDespues).toContainText('$ 104.000,00');
  await expect(renglonesDespues.locator('.mov-renglon-moneda')).toContainText('USD 100,00');
  await expect(renglonesDespues.locator('.mov-renglon-moneda')).toContainText('cotización $ 1.040,00');
  const filasDespues = await conPostgres((bd) => bd<{ moneda: string; debe: string; haber: string; original: string | null; tasa: string | null }[]>`
    select r.moneda, r.debe::text as debe, r.haber::text as haber, r.importe_original::text as original,
      r.cotizacion_millonesimas::text as tasa
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where a.libro_id = ${b.libro_id} and a.motivo = 'Venta de salón cobrada en dólares' order by r.orden`);
  expect(filasDespues).toEqual(filas);

  // Estado 3: Libro mayor con dólares y pesos, cotización y moneda en el selector.
  await page.goto(`/mayor?libro=${b.libro_id}&cuenta=${dolares.id}&mes=2026-11`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Efectivo en otras monedas, noviembre 2026');
  await expect(page.locator('#mayor-cuenta option', { hasText: `USD · ${dolares.codigo} ${dolares.nombre}` })).toHaveCount(1);
  const resumenMayor = page.locator('section[aria-label="Resumen del mes"]');
  const kpiMayor = (etiqueta: string) => resumenMayor.locator('.tarjeta', { hasText: etiqueta });
  await expect(kpiMayor('Saldo anterior').locator('.mayor-monto-principal')).toHaveText('USD 0,00');
  await expect(kpiMayor('Saldo anterior').locator('.mayor-monto-pesos')).toHaveText('$ 0,00');
  await expect(kpiMayor('/ Debe').locator('.mayor-monto-principal')).toHaveText('USD 100,00');
  await expect(kpiMayor('/ Debe').locator('.mayor-monto-pesos')).toHaveText('$ 104.000,00');
  await expect(kpiMayor('/ Haber').locator('.mayor-monto-principal')).toHaveText('USD 0,00');
  await expect(kpiMayor('Saldo al cierre').locator('.mayor-monto-principal')).toHaveText('USD 100,00');
  await expect(kpiMayor('Saldo al cierre').locator('.mayor-monto-pesos')).toHaveText('$ 104.000,00');
  const tablaMayor = page.getByRole('table', { name: 'Mayor por día' });
  await expect(tablaMayor).toContainText('USD 100,00 · cotización $ 1.040,00 · equivalente $ 104.000,00');
  await expect(tablaMayor.locator('.mayor-monto-pesos', { hasText: '$ 104.000,00' })).not.toHaveCount(0);
  await expect(tablaMayor.locator('.mayor-monto-doble').first()).toBeVisible();
  expect(await page.locator('.mayor-monto-doble').first().evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
  await capturarAmbos(page, info, 'mayor-usd');

  // Mayor en celular: la tabla queda dentro de su recuadro y la página no se corre de costado.
  await page.setViewportSize({ width: 390, height: 844 });
  const medidasTabla = await tablaMayor.locator('..').evaluate((el) => ({
    scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
    overflowX: getComputedStyle(el).overflowX, pagina: document.documentElement.scrollWidth,
  }));
  expect(medidasTabla.overflowX).toBe('auto');
  expect(medidasTabla.pagina).toBeLessThanOrEqual(390);
  if (medidasTabla.scrollWidth > medidasTabla.clientWidth) {
    await tablaMayor.locator('..').evaluate((el) => { el.scrollLeft = 200; });
    expect(await tablaMayor.locator('..').evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Las cuentas en pesos conservan el importe en una sola línea.
  await page.goto(`/mayor?libro=${b.libro_id}&cuenta=${b.porCodigo('1.1.01.01').id}&mes=2026-11`);
  await expect(kpiMayor('Saldo al cierre').locator('.mov-kpi')).toHaveText(/^\$\s\d{1,3}(\.\d{3})*,\d{2}$/);
  await expect(page.locator('section[aria-label="Resumen del mes"] .mayor-monto-doble')).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Mayor por día' }).locator('.mayor-monto-doble')).toHaveCount(0);

  // Plan de cuentas con la moneda visible en la fila y el detalle.
  await page.goto(`/plan-de-cuentas?libro=${b.libro_id}`);
  const filaUsd = page.getByRole('button', { name: 'Ver detalle de 1.1.01.02 Efectivo en otras monedas' });
  await expect(filaUsd).toContainText('USD');
  await filaUsd.click();
  await expect(page.locator('.plan-datos')).toContainText('USD');

  // Medios de pago (Configuración de Fudo): aviso y la cuenta en dólares no se ofrece.
  await page.goto(`/configuracion/fudo?libro=${b.libro_id}`);
  const avisoMedios = page.getByRole('note', { name: 'Cuenta en dólares no disponible: Efectivo en otras monedas' });
  await expect(avisoMedios).toContainText('«Efectivo en otras monedas» no se puede elegir acá');
  await expect(avisoMedios).toContainText('La cuenta 1.1.01.02 está en dólares y los medios de pago solo pueden ir a cuentas en pesos. Elegí otra cuenta.');
  await expect(page.locator('main')).not.toContainText('Medios de pago');
  await expect(page.locator('#nuevo-destino option', { hasText: '1.1.01.02' })).toHaveCount(0);
  await capturarAmbos(page, info, 'medios-pago-aviso');
});

test('2 · libro que quedó en pesos: el aviso sigue el motivo real, crea «Efectivo en dólares» y muestra las dos monedas', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const b = await preparar(page);
  const dolares = b.porCodigo('1.1.01.02'), caja = b.porCodigo('1.1.01.01');
  await conPostgres(async (bd) => {
    await bd`update public.cuentas set moneda = 'ARS' where id = ${dolares.id}`;
    await bd`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
      values (${b.libro_id}, 'Efectivo viejo inventado', 'cuenta', ${dolares.id}, 'salon')`;
  });
  await page.goto(`/plan-de-cuentas?libro=${b.libro_id}`);
  const aviso = page.getByRole('note', { name: 'Aviso de efectivo en otras monedas' });
  await expect(aviso).toContainText('"Efectivo en otras monedas" queda en pesos porque es destino de un medio de pago.');
  await expect(aviso).not.toContainText('ya tiene movimientos en pesos');
  await expect(page.getByRole('button', { name: 'Ver detalle de 1.1.01.02 Efectivo en otras monedas' })).toContainText('ARS');

  // Sin el uso como medio de pago y con movimientos en pesos, el motivo cambia.
  await conPostgres((bd) => bd`delete from public.medios_pago where libro_id = ${b.libro_id} and nombre = 'Efectivo viejo inventado'`);
  const asiento = await page.request.post(`${b.api}/asientos`, {
    headers: { ...b.headers, 'Idempotency-Key': randomUUID() },
    data: { fecha: '2026-11-10', tipo: 'manual', motivo: 'Pesos viejos inventados', renglones: [
      { cuenta_id: dolares.id, debe: '500,00' }, { cuenta_id: caja.id, haber: '500,00' },
    ] },
  });
  expect(asiento.status(), await asiento.text()).toBe(201);
  await page.reload();
  await expect(aviso).toContainText('"Efectivo en otras monedas" ya tiene movimientos en pesos, así que queda en pesos.');
  await expect(aviso).toContainText('Para tus dólares, creá la cuenta "Efectivo en dólares".');
  await expect(aviso).toContainText('Lo ya cargado no cambia.');
  await capturarAmbos(page, info, 'plan-aviso-pesos');

  await aviso.getByRole('button', { name: 'Crear cuenta en dólares', exact: true }).click();
  await expect(page.locator('.plan-resumen')).toContainText('Cuenta creada:');
  await expect(page.locator('.plan-resumen')).toContainText('Efectivo en dólares.');
  await expect(page.getByRole('note', { name: 'Aviso de efectivo en otras monedas' })).toHaveCount(0);
  const cuentas = await (await page.request.get(`${b.api}/cuentas`, { headers: b.headers })).json() as Cuenta[];
  const nueva = cuentas.find((c) => c.nombre === 'Efectivo en dólares');
  expect(nueva).toMatchObject({ moneda: 'USD', padre_id: dolares.padre_id });
  await expect(page.getByRole('button', { name: 'Ver detalle de 1.1.01.02 Efectivo en otras monedas' })).toContainText('ARS');
  await expect(page.getByRole('button', { name: `Ver detalle de ${nueva!.codigo} Efectivo en dólares` })).toContainText('USD');
  await capturarAmbos(page, info, 'plan-dos-cuentas');
});

test('3 · contador no carga ni cambia la cotización del día; solo la persona dueña', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const b = await preparar(page);
  const dolares = b.porCodigo('1.1.01.02');
  const cotizacionDia = await page.request.post('/app/operaciones/registrar_cotizacion', {
    headers: { ...b.headers, 'Idempotency-Key': randomUUID() },
    data: { sujeto_id: b.sujeto_id, fecha: '2026-11-18', origen: 'manual', valor: '1040,00' },
  });
  expect(cotizacionDia.status(), await cotizacionDia.text()).toBe(200);

  const contador = await cuentaInventada('Contador Dólares');
  const invitacion = await page.request.post(`/api/v1/sujetos/${b.sujeto_id}/invitaciones`, {
    headers: { ...b.headers, 'Idempotency-Key': randomUUID() }, data: { correo: contador.email },
  });
  expect(invitacion.status(), await invitacion.text()).toBe(201);
  const { id: invitacionId } = await invitacion.json() as { id: string };
  const paginaContador = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'es-AR' })).newPage();
  try {
    await entrarConUsuario(paginaContador, contador);
    const token = await tokenDePrueba(paginaContador);
    const aceptada = await paginaContador.request.post('/api/v1/invitaciones', {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { invitacion_id: invitacionId },
    });
    expect(aceptada.status(), await aceptada.text()).toBe(201);
    const permisos = await page.request.patch(`/api/v1/sujetos/${b.sujeto_id}/permisos`, {
      headers: { ...b.headers, 'Idempotency-Key': randomUUID() },
      data: { usuario_id: usuarioDeToken(token), permisos: ['ver', 'confirmar_propuestas'] },
    });
    expect(permisos.status(), await permisos.text()).toBe(200);

    await paginaContador.goto(`/movimientos?libro=${b.libro_id}`);
    const formContador = paginaContador.locator('form.mov-form-manual');
    await paginaContador.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
    await formContador.locator('#manual-fecha').fill('2026-11-19');
    await formContador.locator('#cuenta-1').selectOption(dolares.id);
    await expect(formContador).toContainText('La cotización de este día la carga la persona dueña.');
    await expect(formContador.locator('#cotizacion-manual-fecha')).toHaveCount(0);
    await expect(formContador.getByRole('button', { name: 'Guardar cotización', exact: true })).toHaveCount(0);
    await expect(formContador.getByRole('button', { name: 'Cambiar cotización', exact: true })).toHaveCount(0);

    await formContador.locator('#manual-fecha').fill('2026-11-18');
    await expect(formContador.locator('.mov-cotizacion')).toContainText('BNA vendedor');
    await expect(formContador.locator('.mov-cotizacion')).toContainText('Origen: carga manual');
    await expect(formContador.getByRole('button', { name: 'Cambiar cotización', exact: true })).toHaveCount(0);
    await expect(formContador.locator('#cotizacion-manual-fecha')).toHaveCount(0);

    const intento = await paginaContador.request.post('/app/operaciones/registrar_cotizacion', {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { sujeto_id: b.sujeto_id, fecha: '2026-11-19', origen: 'manual', valor: '1040,00' },
    });
    expect(intento.status(), await intento.text()).toBe(403);
    expect((await conPostgres((bd) => bd<{ cantidad: number }[]>`
      select count(*)::int as cantidad from public.cotizaciones
      where sujeto_id = ${b.sujeto_id} and fecha = '2026-11-19'`))[0].cantidad).toBe(0);
  } finally {
    await paginaContador.context().close();
  }
});

test('4 · Cancelar tras un error vuelve a consultar la cotización del día', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const b = await preparar(page);
  const dolares = b.porCodigo('1.1.01.02');
  const cargarCotizacion = (valor: string) => page.request.post('/app/operaciones/registrar_cotizacion', {
    headers: { ...b.headers, 'Idempotency-Key': randomUUID() },
    data: { sujeto_id: b.sujeto_id, fecha: '2026-11-18', origen: 'manual', valor },
  });
  expect((await cargarCotizacion('1040,00')).status()).toBe(200);
  await page.goto(`/movimientos?libro=${b.libro_id}`);
  const form = page.locator('form.mov-form-manual');
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-11-18');
  await form.locator('#cuenta-1').selectOption(dolares.id);
  await form.locator('#debe-1').fill('100,00');
  const cotizacion = form.locator('.mov-cotizacion');
  await expect(cotizacion).toContainText('= $ 104.000,00');
  await cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  const cambio = cotizacion.locator('[aria-label="Cambiar cotización del día"]');
  await cambio.locator('#cotizacion-manual-fecha').fill('sin-valor');
  await cambio.getByRole('button', { name: 'Guardar cotización', exact: true }).click();
  await expect(form.getByRole('alert').filter({ hasText: 'Ingresá la cotización BNA vendedor' })).toBeVisible();
  expect((await cargarCotizacion('1075,00')).status()).toBe(200);
  await cambio.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(cotizacion).toContainText('$ 1.075,00');
  await expect(cotizacion).toContainText('= $ 107.500,00');
  await expect(cambio).toHaveCount(0);

  // Una respuesta vieja de la reconsulta no pisa la cotización de la fecha nueva.
  expect((await page.request.post('/app/operaciones/registrar_cotizacion', {
    headers: { ...b.headers, 'Idempotency-Key': randomUUID() },
    data: { sujeto_id: b.sujeto_id, fecha: '2026-11-19', origen: 'manual', valor: '1080,00' },
  })).status()).toBe(200);
  await cotizacion.getByRole('button', { name: 'Cambiar cotización', exact: true }).click();
  await cambio.locator('#cotizacion-manual-fecha').fill('sin-valor');
  await cambio.getByRole('button', { name: 'Guardar cotización', exact: true }).click();
  await expect(form.getByRole('alert').filter({ hasText: 'Ingresá la cotización BNA vendedor' })).toBeVisible();
  let liberarVieja!: () => void;
  const esperaVieja = new Promise<void>((resolve) => { liberarVieja = resolve; });
  let marcarVieja!: () => void;
  const viejaEnMarcha = new Promise<void>((resolve) => { marcarVieja = resolve; });
  let terminarVieja!: () => void;
  const viejaTerminada = new Promise<void>((resolve) => { terminarVieja = resolve; });
  let liberarNueva!: () => void;
  const esperaNueva = new Promise<void>((resolve) => { liberarNueva = resolve; });
  let marcarNueva!: () => void;
  const nuevaEnMarcha = new Promise<void>((resolve) => { marcarNueva = resolve; });
  let terminarNueva!: () => void;
  const nuevaTerminada = new Promise<void>((resolve) => { terminarNueva = resolve; });
  let interceptoVieja = false, interceptoNueva = false;
  await page.route('**/movimientos**', async (route) => {
    const cuerpo = route.request().postData() ?? '';
    if (route.request().method() === 'POST' && cuerpo.includes('2026-11-18')) {
      interceptoVieja = true;
      marcarVieja();
      await esperaVieja;
      await route.continue();
      terminarVieja();
      return;
    }
    if (route.request().method() === 'POST' && cuerpo.includes('2026-11-19')) {
      interceptoNueva = true;
      marcarNueva();
      await esperaNueva;
      await route.continue();
      terminarNueva();
      return;
    }
    await route.continue();
  });
  try {
    await cambio.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await viejaEnMarcha;
    await form.locator('#manual-fecha').fill('2026-11-19');
    liberarVieja();
    await viejaTerminada;
    await nuevaEnMarcha;
    await expect(cotizacion).toContainText('Consultando la cotización del 19/11/2026…');
    await expect(form.getByText('No hay cotización para el 19/11/2026.')).toHaveCount(0);
    liberarNueva();
    await nuevaTerminada;
    await expect(cotizacion).toContainText('Fecha: 19/11/2026');
    await expect(cotizacion).toContainText('$ 1.080,00');
  } finally {
    liberarVieja();
    liberarNueva();
    if (interceptoVieja) await viejaTerminada;
    if (interceptoNueva) await nuevaTerminada;
    await page.unroute('**/movimientos**');
  }
});
