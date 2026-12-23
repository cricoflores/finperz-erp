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
  await conPostgres((bd) => bd`
    insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
    values (${base.sujeto}, 1, 'Persona Inventada') on conflict (sujeto_id, orden) do nothing`);
  const token = await tokenDePrueba(page);
  const operar = async <T = unknown>(op: string, data: object): Promise<T> => {
    const res = await page.request.post(`/app/operaciones/${op}`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data,
    });
    expect(res.status(), `${op}: ${res.ok() ? '' : await res.text()}`).toBe(200);
    return res.json() as Promise<T>;
  };
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-25', tipo: 'manual', motivo: 'Venta inventada mostrador', renglones: [
      { cuenta_id: porCodigo['1.1.01.01'], debe: '1500' },
      { cuenta_id: porCodigo['4.1.01'], haber: '1500', sucursal_id: centro.id, turno_id: manana.id },
    ],
  });
  const doble = await operar<{ id: string }>('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-26', tipo: 'manual', motivo: 'Compra y gasto en dos locales', renglones: [
      { cuenta_id: porCodigo['5.1.01'], debe: '1000', sucursal_id: centro.id, turno_id: manana.id },
      { cuenta_id: porCodigo['5.3.01'], debe: '2000', sucursal_id: norte.id, turno_id: tarde.id },
      { cuenta_id: porCodigo['1.1.01.01'], haber: '3000' },
    ],
  });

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
  await expect(filaDiario(page, 'Compra y gasto en dos locales')).toContainText('Centro, Norte');
  await expect(filaDiario(page, 'Compra y gasto en dos locales')).toContainText('Mañana, Tarde');

  // Criterio 1 y 2: cargar un gasto con sucursal y turno; los renglones que no son de resultado no los muestran.
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-11-27');
  await form.locator('#manual-motivo').fill('Arreglo de la cafetera');

  // Textos de la maqueta por cuenta: gasto común, compra de mercadería y venta.
  await form.locator('#cuenta-1').selectOption(porCodigo['5.3.01']);
  await expect(form.locator('#sucursal-1')).toBeVisible();
  await expect(form.locator('#sucursal-2')).toHaveCount(0);
  await expect(form.locator('#sucursal-1 option[value=""]')).toHaveText('Total (común a todas)');
  await expect(form.locator('#turno-1 option[value=""]')).toHaveText('Total (todos los turnos)');
  await expect(form.locator('#sucursal-1 option[value="__comun"]')).toHaveCount(0);
  await expect(form.locator('.mov-dim-ayuda')).toContainText('Con «Total»');
  await form.locator('#cuenta-1').selectOption(porCodigo['5.1.01']);
  await expect(form.locator('#sucursal-1 option[value=""]')).toHaveText('Sin asignar');
  await expect(form.locator('#sucursal-1 option[value="__comun"]')).toHaveCount(1);
  await expect(form.locator('.mov-dim-ayuda')).toContainText('Si la compra es de un solo local');
  await form.locator('#cuenta-1').selectOption(porCodigo['4.1.01']);
  await expect(form.locator('#sucursal-1 option[value=""]')).toHaveText('Sin asignar');
  await expect(form.locator('#turno-1 option[value=""]')).toHaveText('Sin turno');
  await expect(form.locator('#sucursal-1 option[value="__comun"]')).toHaveCount(0);
  await form.locator('#cuenta-1').selectOption(porCodigo['5.3.01']);
  await expect(form.locator('#sucursal-1 option[value=""]')).toHaveText('Total (común a todas)');
  await expect(form.locator('.mov-dim-ayuda')).toContainText('Con «Total»');

  await form.locator('#sucursal-1').selectOption(norte.id);
  await form.locator('#turno-1').selectOption(tarde.id);
  await form.locator('#debe-1').fill('38500,00');
  await form.locator('#cuenta-2').selectOption(porCodigo['1.1.01.01']);
  await form.locator('#haber-2').fill('38500,00');
  const guardarMovimiento = form.getByRole('button', { name: 'Guardar movimiento', exact: true });
  await expect(guardarMovimiento).toHaveClass(/boton--tinta/);
  await guardarMovimiento.click();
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
  await ponerTema(page, 'oscuro');
  await page.screenshot({ path: info.outputPath('libro-diario-formulario-1280-oscuro.png'), fullPage: true, animations: 'disabled' });
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath('libro-diario-formulario-375-claro.png'), fullPage: true, animations: 'disabled' });
  await ponerTema(page, 'oscuro');
  await page.screenshot({ path: info.outputPath('libro-diario-formulario-375-oscuro.png'), fullPage: true, animations: 'disabled' });
  await ponerTema(page, 'claro');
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

  // Criterio 6 y 7: diálogo de un renglón con fecha/importe, Cancelar a 375 y foco devuelto.
  const antesAsiento = await conPostgres((bd) => bd`
    select to_jsonb(a) as asiento, (select jsonb_agg(to_jsonb(r) order by r.orden) from public.renglones r where r.asiento_id = a.id) as renglones
    from public.asientos a where a.id = ${comunId.id}`);
  const botonCambiar = page.getByRole('button', { name: 'Cambiar sucursal y turno de Compra de té por caja', exact: true });
  await botonCambiar.click();
  const dialogo = page.getByRole('dialog', { name: 'Cambiar sucursal y turno' });
  await expect(dialogo).toBeVisible();
  await expect(dialogo).toContainText('27/11/2026');
  await expect(dialogo).toContainText('$ 24.000,00');
  await expect(dialogo.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeDisabled();
  await expect(dialogo.getByRole('button', { name: 'Cancelar', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-1280-claro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-375-claro.png'), fullPage: true, animations: 'disabled' });
  await dialogo.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(botonCambiar).toBeFocused();

  // Capturas del diálogo en oscuro (cerrando para cambiar el tema, porque el diálogo modal bloquea el fondo).
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'oscuro');
  await botonCambiar.click();
  await expect(dialogo).toBeVisible();
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-1280-oscuro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-375-oscuro.png'), fullPage: true, animations: 'disabled' });
  await dialogo.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(dialogo).toHaveCount(0);
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Criterio 6 y 7: cambiar la compra común a sucursal avisa que quita la marca, sin tocar el asiento;
  // volver a marcarla común exige motivo. Escape cierra y devuelve el foco.
  await botonCambiar.click();
  await expect(dialogo).toBeVisible();
  await dialogo.getByLabel('Sucursal', { exact: true }).selectOption(centro.id);
  await expect(dialogo.getByText('Al guardar se quita la marca de compra común y su motivo.')).toBeVisible();
  await expect(dialogo.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeEnabled();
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

  // Diálogo con dos renglones: guardado por renglón sin cerrar, edición del otro intacta y Cerrar con foco.
  const botonDoble = page.getByRole('button', { name: 'Cambiar sucursal y turno de Compra y gasto en dos locales', exact: true });
  await botonDoble.click();
  const dialogoDoble = page.getByRole('dialog', { name: 'Cambiar sucursal y turno' });
  await expect(dialogoDoble).toBeVisible();
  await expect(dialogoDoble).toContainText('26/11/2026');
  const formsDoble = dialogoDoble.locator('form.mov-dim-form');
  await expect(formsDoble).toHaveCount(2);
  const formDoble1 = formsDoble.filter({ hasText: '5.1.01' });
  const formDoble2 = formsDoble.filter({ hasText: '5.3.01' });
  await expect(formDoble1).toContainText('$ 1.000,00');
  await expect(formDoble2).toContainText('$ 2.000,00');
  await expect(formDoble1.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeDisabled();
  await expect(formDoble2.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeDisabled();
  await expect(dialogoDoble.getByRole('button', { name: 'Cerrar', exact: true })).toBeVisible();
  await expect(dialogoDoble.getByRole('button', { name: 'Cancelar', exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-dos-renglones-1280-claro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(await dialogoDoble.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-dos-renglones-375-claro.png'), fullPage: true, animations: 'disabled' });
  await dialogoDoble.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(dialogoDoble).toHaveCount(0);
  await expect(botonDoble).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'oscuro');
  await botonDoble.click();
  await expect(dialogoDoble).toBeVisible();
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-dos-renglones-1280-oscuro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: info.outputPath('libro-diario-dialogo-dos-renglones-375-oscuro.png'), fullPage: true, animations: 'disabled' });
  await dialogoDoble.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(dialogoDoble).toHaveCount(0);
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  await botonDoble.click();
  await expect(dialogoDoble).toBeVisible();
  await formDoble1.getByLabel('Sucursal', { exact: true }).selectOption(norte.id);
  await formDoble2.getByLabel('Turno', { exact: true }).selectOption(manana.id);
  await expect(formDoble1.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeEnabled();
  await expect(formDoble2.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeEnabled();
  await formDoble1.getByRole('button', { name: 'Guardar cambio', exact: true }).click();
  await expect(formDoble1.getByRole('status')).toHaveText('Guardado');
  await expect(formDoble1.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeDisabled();
  await expect(dialogoDoble).toBeVisible();
  await expect(formDoble2.getByLabel('Turno', { exact: true })).toHaveValue(manana.id);
  await expect(formDoble2.getByRole('button', { name: 'Guardar cambio', exact: true })).toBeEnabled();
  await formDoble2.getByRole('button', { name: 'Guardar cambio', exact: true }).click();
  await expect(formDoble2.getByRole('status')).toHaveText('Guardado');
  await expect(dialogoDoble).toBeVisible();
  await dialogoDoble.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(dialogoDoble).toHaveCount(0);
  await expect(botonDoble).toBeFocused();
  const dimDoble = await conPostgres((bd) => bd<{ codigo: string; sucursal_id: string | null; turno_id: string | null }[]>`
    select c.codigo, d.sucursal_id, d.turno_id from public.renglones_dimensiones d
    join public.renglones r on r.id = d.renglon_id join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${doble.id} order by c.codigo`);
  expect(dimDoble).toEqual([
    { codigo: '5.1.01', sucursal_id: norte.id, turno_id: manana.id },
    { codigo: '5.3.01', sucursal_id: norte.id, turno_id: manana.id },
  ]);

  // Punto 6: «Común a todos los locales» no se ofrece con un solo local activo, salvo si el renglón ya es común.
  await conPostgres((bd) => bd`update public.sucursales set activa=false where id=${norte.id}`);
  try {
    await page.goto(urlLista);
    await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
    await form.locator('#cuenta-1').selectOption(porCodigo['5.1.01']);
    await expect(form.locator('#sucursal-1 option[value="__comun"]')).toHaveCount(0);
    await expect(form.locator('#sucursal-1 option[value=""]')).toHaveText('Sin asignar');
    await expect(form.locator('.mov-dim-ayuda')).toContainText('Con «Total»');
    await page.getByRole('button', { name: 'Cerrar formulario', exact: true }).click();
    const botonComun = page.getByRole('button', { name: 'Cambiar sucursal y turno de Compra de té por caja', exact: true });
    await botonComun.click();
    const dialogoUnico = page.getByRole('dialog', { name: 'Cambiar sucursal y turno' });
    await expect(dialogoUnico.getByLabel('Sucursal', { exact: true }).locator('option[value="__comun"]')).toHaveCount(1);
    await dialogoUnico.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(dialogoUnico).toHaveCount(0);
  } finally {
    await conPostgres((bd) => bd`update public.sucursales set activa=true where id=${norte.id}`);
  }
  await page.goto(urlLista);
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Libro diario' })).toBeVisible();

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

  // Criterio 8: revertido y reversa ya no ofrecen «Cambiar» y explican por qué; la reversa tampoco.
  const filaGasto = filaDiario(page, 'Arreglo de la cafetera');
  await filaGasto.getByRole('link', { name: 'Abrir', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Arreglo de la cafetera' })).toBeVisible();
  await page.getByRole('button', { name: 'Corregir con reversa', exact: true }).click();
  const confirmarReversa = page.getByRole('button', { name: 'Confirmar reversa', exact: true });
  await expect(confirmarReversa).toHaveClass(/boton--tinta/);
  await confirmarReversa.click();
  await expect(page.getByText(/Reversa del asiento #/)).toBeVisible();
  await page.goto(urlLista);
  const filaRevertida = filaDiario(page, 'Arreglo de la cafetera');
  await expect(filaRevertida).toContainText(/Revertido por #\d+/);
  await expect(filaRevertida.getByRole('button', { name: /^Cambiar sucursal y turno/ })).toHaveCount(0);
  await expect(filaRevertida.getByText('No se cambia: está revertido', { exact: true })).toBeVisible();
  const filaReversa = page.getByRole('table', { name: 'Libro diario' }).locator('tbody tr').filter({ hasText: 'Reversa del asiento #' });
  await expect(filaReversa.getByRole('button', { name: /^Cambiar sucursal y turno/ })).toHaveCount(0);
  await expect(filaReversa.getByText('No se cambia: es una reversa', { exact: true })).toBeVisible();

  // Criterio 5 y 8: mes cerrado avisa en carga manual y salida a una persona, y en la lista dice «Cerrado».
  const duenoId = usuarioDeToken(await tokenDePrueba(page));
  await conPostgres((bd) => bd`
    insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${libro}, '2026-11-01'::date, 'ok', ${duenoId}, 'persona', 'app', ${duenoId}, 'Titular Diario', now())`);
  await page.goto(`${urlLista}&desde=2026-11-01&hasta=2026-11-30`);
  await expect(page.getByRole('button', { name: /^Cambiar sucursal y turno/ })).toHaveCount(0);
  await expect(filaDiario(page, 'Compra de té por caja').getByText('Cerrado', { exact: true })).toBeVisible();
  await expect(page.getByText('Los movimientos con “Cerrado” son de un mes cerrado. Su sucursal y su turno ya no se pueden cambiar, así el resultado que miraste al cerrar queda igual.')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: info.outputPath('libro-diario-mes-cerrado-1280-claro.png'), fullPage: true, animations: 'disabled' });
  await ponerTema(page, 'oscuro');
  await page.screenshot({ path: info.outputPath('libro-diario-mes-cerrado-1280-oscuro.png'), fullPage: true, animations: 'disabled' });
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: info.outputPath('libro-diario-mes-cerrado-375-claro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await form.locator('#manual-fecha').fill('2026-11-27');
  await expect(page.getByRole('alert').filter({ hasText: 'Noviembre 2026 está cerrado' })).toBeVisible();
  const guardar = form.getByRole('button', { name: 'Guardar movimiento', exact: true });
  await expect(guardar).toBeDisabled();
  await expect(guardar).toHaveClass(/boton--tinta/);
  await page.getByRole('tab', { name: 'Salida a una persona', exact: true }).click();
  await form.locator('#salida-fecha').fill('2026-11-27');
  await expect(page.getByRole('alert').filter({ hasText: 'Noviembre 2026 está cerrado' })).toBeVisible();
  const guardarSalida = form.getByRole('button', { name: 'Guardar salida', exact: true });
  await expect(guardarSalida).toBeDisabled();
  await expect(guardarSalida).toHaveClass(/boton--tinta/);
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
