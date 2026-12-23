// EERR 6a (#267): Libro diario con sucursal, turno y compra común. Datos 100% inventados (Café Ejemplo).
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const usuarioDeToken = (token: string) =>
  (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;

async function preparar(page: Page) {
  await completarIngreso(page, 'Titular Diario');
  const token = await tokenDePrueba(page);
  const headers = { Authorization: `Bearer ${token}` };
  async function escribir(url: string, data: object, esperado = 200) {
    const res = await page.request.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Diario', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura: ESTRUCTURA });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-10-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '1000000' }],
  });
  const cuentas = await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, { headers });
  expect(cuentas.status()).toBe(200);
  const porCodigo = Object.fromEntries((await cuentas.json() as { id: string; codigo: string }[]).map((c) => [c.codigo, c.id]));
  const sucursales = await conPostgres(async (bd) => {
    const creadas = await bd<{ id: string; nombre: string }[]>`
      insert into public.sucursales (libro_id, nombre, orden)
      values (${negocio.libro_id}, 'Centro', 1), (${negocio.libro_id}, 'Norte', 2)
      returning id, nombre`;
    const turnos = await bd<{ id: string; nombre: string }[]>`
      insert into public.turnos (libro_id, nombre, hora_desde, hora_hasta, orden)
      values (${negocio.libro_id}, 'Mañana', 8, 14, 1), (${negocio.libro_id}, 'Tarde', 14, 22, 2)
      returning id, nombre`;
    return { centro: creadas.find((s) => s.nombre === 'Centro')!, norte: creadas.find((s) => s.nombre === 'Norte')!,
      manana: turnos.find((t) => t.nombre === 'Mañana')!, tarde: turnos.find((t) => t.nombre === 'Tarde')! };
  });
  return { headers, sujeto: negocio.sujeto_id, libro: negocio.libro_id, porCodigo, ...sucursales };
}

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await cambiar.count()) await cambiar.click();
  await expect(cambiar).toHaveCount(0);
}

const filaDiario = (page: Page, motivo: string) =>
  page.getByRole('table', { name: 'Libro diario' }).locator('tbody tr').filter({ hasText: motivo });

test('Libro diario · cargar con sucursal y turno, compra común, corregir, reversa, mes cerrado y solo lectura', async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const base = await preparar(page);
  const { libro, porCodigo, centro, norte, manana, tarde } = base;
  const urlLista = `/movimientos?libro=${libro}`;
  const form = page.locator('form.mov-form-manual');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(urlLista);
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(page.locator('table.mov-tabla--dim')).toHaveCount(1);
  expect(await page.getByRole('columnheader', { name: 'Fecha', exact: true }).evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
  await expect(page.getByRole('columnheader', { name: 'Sucursal', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Turno', exact: true })).toBeVisible();
  await expect(page.getByLabel('Sucursal', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Turno', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Compras comunes', { exact: true })).toBeVisible();

  // Criterio 1 y 2: cargar un gasto con sucursal y turno; los renglones que no son de resultado no los muestran.
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-11-27');
  await form.locator('#manual-motivo').fill('Arreglo de la cafetera');
  await form.locator('#cuenta-1').selectOption(porCodigo['5.3.01']);
  await expect(form.locator('#sucursal-1')).toBeVisible();
  await expect(form.locator('#sucursal-2')).toHaveCount(0);
  await form.locator('#sucursal-1').selectOption(norte.id);
  await form.locator('#turno-1').selectOption(tarde.id);
  await form.locator('#debe-1').fill('38500,00');
  await form.locator('#cuenta-2').selectOption(porCodigo['1.1.01.01']);
  await form.locator('#haber-2').fill('38500,00');
  await form.getByRole('button', { name: 'Guardar movimiento', exact: true }).click();
  await expect(page).toHaveURL(/\/movimientos\?libro=.*&asiento=/);
  await expect(page.getByRole('heading', { level: 2, name: 'Arreglo de la cafetera' })).toBeVisible();
  await page.goto(urlLista);
  await expect(filaDiario(page, 'Arreglo de la cafetera')).toContainText('Norte');
  await expect(filaDiario(page, 'Arreglo de la cafetera')).toContainText('Tarde');
  const [dimGasto] = await conPostgres((bd) => bd<{ sucursal_id: string | null; turno_id: string | null }[]>`
    select d.sucursal_id, d.turno_id from public.renglones_dimensiones d
    join public.renglones r on r.id = d.renglon_id join public.asientos a on a.id = r.asiento_id
    where a.libro_id = ${libro} and a.motivo = 'Arreglo de la cafetera'`);
  expect(dimGasto).toEqual({ sucursal_id: norte.id, turno_id: tarde.id });

  // Criterio 3 y 4: «Común a todos los locales» solo en 5.1.01 y motivo obligatorio; guarda la compra común.
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#cuenta-1').selectOption(porCodigo['5.3.01']);
  await expect(form.locator('#sucursal-1 option[value="__comun"]')).toHaveCount(0);
  await form.locator('#cuenta-1').selectOption(porCodigo['5.1.01']);
  await expect(form.locator('#sucursal-1 option[value="__comun"]')).toHaveCount(1);
  await form.locator('#manual-fecha').fill('2026-11-27');
  await form.locator('#manual-motivo').fill('Compra de té por caja');
  await form.locator('#sucursal-1').selectOption('__comun');
  await expect(form.locator('#motivo-comun-1')).toBeVisible();
  expect(await form.locator('#motivo-comun-1').evaluate((el) => (el as HTMLInputElement).required)).toBe(true);
  await form.locator('#motivo-comun-1').fill('Se compra junto para los dos locales');
  await form.locator('#debe-1').fill('24000,00');
  await form.locator('#cuenta-2').selectOption(porCodigo['1.1.01.01']);
  await form.locator('#haber-2').fill('24000,00');
  await page.screenshot({ path: info.outputPath('libro-diario-formulario-1280-claro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: info.outputPath('libro-diario-formulario-375-claro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await form.getByRole('button', { name: 'Guardar movimiento', exact: true }).click();
  await expect(page).toHaveURL(/\/movimientos\?libro=.*&asiento=/);
  await page.goto(urlLista);
  const filaComun = filaDiario(page, 'Compra de té por caja');
  await expect(filaComun).toContainText('Común a todos los locales: Se compra junto para los dos locales');
  await expect(filaComun).toContainText('Común');
  const [comunId] = await conPostgres((bd) => bd<{ id: string; comun_confirmado: boolean; motivo_comun: string | null }[]>`
    select a.id, d.comun_confirmado, d.motivo_comun from public.asientos a
    join public.renglones r on r.asiento_id = a.id join public.cuentas c on c.id = r.cuenta_id
    join public.renglones_dimensiones d on d.renglon_id = r.id
    where a.libro_id = ${libro} and a.motivo = 'Compra de té por caja' and c.codigo = '5.1.01'`);
  expect(comunId).toMatchObject({ comun_confirmado: true, motivo_comun: 'Se compra junto para los dos locales' });

  // Criterio 6 y 7: cambiar una compra común a sucursal avisa que quita la marca, no toca el asiento;
  // volver a marcarla común exige motivo. Escape cierra y devuelve el foco.
  const antesAsiento = await conPostgres((bd) => bd`
    select to_jsonb(a) as asiento, (select jsonb_agg(to_jsonb(r) order by r.orden) from public.renglones r where r.asiento_id = a.id) as renglones
    from public.asientos a where a.id = ${comunId.id}`);
  const botonCambiar = page.getByRole('button', { name: 'Cambiar sucursal y turno de Compra de té por caja', exact: true });
  await botonCambiar.click();
  const dialogo = page.getByRole('dialog', { name: 'Cambiar sucursal y turno' });
  await expect(dialogo).toBeVisible();
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-1280-claro.png'), fullPage: true, animations: 'disabled' });
  await dialogo.getByLabel('Sucursal', { exact: true }).selectOption(centro.id);
  await expect(dialogo.getByText('Al guardar se quita la marca de compra común y su motivo.')).toBeVisible();
  await dialogo.getByLabel('Turno', { exact: true }).selectOption(manana.id);
  await dialogo.getByRole('button', { name: 'Guardar cambio', exact: true }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(filaComun).toContainText('Centro');
  await expect(filaComun).toContainText('Mañana');
  await expect(filaComun).not.toContainText('Común a todos los locales');
  expect(await conPostgres((bd) => bd`
    select to_jsonb(a) as asiento, (select jsonb_agg(to_jsonb(r) order by r.orden) from public.renglones r where r.asiento_id = a.id) as renglones
    from public.asientos a where a.id = ${comunId.id}`)).toEqual(antesAsiento);

  await botonCambiar.click();
  await expect(dialogo).toBeVisible();
  await dialogo.getByLabel('Sucursal', { exact: true }).selectOption('__comun');
  await dialogo.getByLabel('Por qué es común', { exact: true }).fill('Compra conjunta inventada');
  await dialogo.getByRole('button', { name: 'Guardar cambio', exact: true }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(filaComun).toContainText('Común a todos los locales: Compra conjunta inventada');

  await botonCambiar.focus();
  await page.keyboard.press('Enter');
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByLabel('Sucursal', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);
  await expect(botonCambiar).toBeFocused();

  // Capturas de la pantalla con datos inventados, 1280 y 375, claro y oscuro.
  for (const [ancho, alto] of [[1280, 900], [375, 812]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${ancho} ${tema}`).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: info.outputPath(`libro-diario-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Criterio 8: un asiento revertido ya no ofrece «Cambiar»; la reversa tampoco.
  const filaGasto = filaDiario(page, 'Arreglo de la cafetera');
  await filaGasto.getByRole('link', { name: 'Abrir', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Arreglo de la cafetera' })).toBeVisible();
  await page.getByRole('button', { name: 'Corregir con reversa', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar reversa', exact: true }).click();
  await expect(page.getByText(/Reversa del asiento #/)).toBeVisible();
  await page.goto(urlLista);
  await expect(filaDiario(page, 'Arreglo de la cafetera')).toContainText(/Revertido por #\d+/);
  await expect(filaDiario(page, 'Arreglo de la cafetera').getByRole('button', { name: /^Cambiar sucursal y turno/ })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Libro diario' }).locator('tbody tr').filter({ hasText: 'Reversa del asiento #' }).getByRole('button', { name: /^Cambiar sucursal y turno/ })).toHaveCount(0);

  // Criterio 5 y 8: mes cerrado avisa en el formulario y no ofrece «Cambiar» en sus filas.
  const duenoId = usuarioDeToken(await tokenDePrueba(page));
  await conPostgres((bd) => bd`
    insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${libro}, '2026-11-01'::date, 'ok', ${duenoId}, 'persona', 'app', ${duenoId}, 'Titular Diario', now())`);
  await page.goto(`${urlLista}&desde=2026-11-01&hasta=2026-11-30`);
  await expect(page.getByRole('button', { name: /^Cambiar sucursal y turno/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-11-27');
  await expect(page.getByRole('alert').filter({ hasText: 'Noviembre 2026 está cerrado' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Guardar movimiento', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cerrar formulario', exact: true }).click();

  // Criterio 12: usuario de solo lectura ve datos y filtros, sin botones de carga, cambio ni reversa.
  const lector = await cuentaInventada('Lector Diario');
  const invitacion = await page.request.post(`/api/v1/sujetos/${base.sujeto}/invitaciones`, {
    headers: { ...base.headers, 'Idempotency-Key': randomUUID() }, data: { correo: lector.email },
  });
  expect(invitacion.status(), await invitacion.text()).toBe(201);
  const { id: invitacionId } = await invitacion.json() as { id: string };
  const contexto = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'es-AR' });
  try {
    const paginaLector = await contexto.newPage();
    await entrarConUsuario(paginaLector, lector);
    const tokenLector = await tokenDePrueba(paginaLector);
    expect((await paginaLector.request.post('/api/v1/invitaciones', {
      headers: { Authorization: `Bearer ${tokenLector}`, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacionId },
    })).status()).toBe(201);
    expect((await page.request.patch(`/api/v1/sujetos/${base.sujeto}/permisos`, {
      headers: { ...base.headers, 'Idempotency-Key': randomUUID() }, data: { usuario_id: usuarioDeToken(tokenLector), permisos: ['ver'] },
    })).status()).toBe(200);
    await paginaLector.setViewportSize({ width: 1280, height: 900 });
    await paginaLector.goto(urlLista);
    await expect(paginaLector.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
    await expect(filaDiario(paginaLector, 'Compra de té por caja')).toContainText('Compra conjunta inventada');
    await expect(paginaLector.getByLabel('Sucursal', { exact: true })).toBeVisible();
    await expect(paginaLector.getByRole('button', { name: 'Nuevo movimiento manual', exact: true })).toHaveCount(0);
    await expect(paginaLector.getByRole('button', { name: /^Cambiar sucursal y turno/ })).toHaveCount(0);
    await expect(paginaLector.getByRole('button', { name: 'Corregir con reversa', exact: true })).toHaveCount(0);
  } finally {
    await contexto.close();
  }
});
