// #395 (parte B) · cargar la condición fiscal anterior desde Inicio del libro. Datos inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import postgres, { type Sql } from 'postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });
test.describe.configure({ timeout: 180_000 });

const URL_BD = process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const FRENO_RI = 'No se puede adelantar el inicio: en alguno de los días que sumás eras Responsable Inscripto y el sistema todavía no lleva el IVA.';
const FRENO_NO_RECONOCIDA = 'No se puede adelantar el inicio: en alguno de los días que sumás hay una condición fiscal que el sistema no reconoce.';
const AVISO_NEGOCIOS = 'Esta condición vale también para: Almacén Ejemplo y Panadería Ejemplo. No cambia lo que ya tienen cargado, pero se va a usar si cambiás su inicio o cargás su stock.';
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
type Negocio = { sujeto_id: string; libro_id: string; contribuyente_id: string; token: string };

async function conBd<T>(fn: (bd: Sql) => Promise<T>): Promise<T> {
  const bd = postgres(URL_BD, { max: 1, connect_timeout: 5 });
  try { return await fn(bd); } finally { await bd.end(); }
}
const historia = (n: Negocio) => conBd((bd) => bd<{ condicion: string; categoria: string | null; desde: string; hasta: string | null }[]>`
  select condicion, categoria, desde::text, hasta::text from public.condiciones_fiscales where contribuyente_id = ${n.contribuyente_id} order by desde`);

// Un negocio abierto el 16/09/2026 (salvo aviso) cuya única condición empieza en la fecha pedida (10/09/2026 salvo aviso).
async function preparar(page: Page, { condicion = 'monotributo', categoria = 'D' as string | null, desde = '2026-09-10', otros = false, inicio = '2026-09-16' } = {}): Promise<Negocio> {
  await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const operar = async (operacion: string, datos: object) => {
    const res = await page.request.post('/app/operaciones/' + operacion, { headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos });
    expect(res.status(), operacion + ' ' + (res.ok() ? '' : await res.text())).toBe(200);
    return res.json() as Promise<Record<string, unknown>>;
  };
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const n = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' },
  }) as unknown as Negocio;
  await operar('guardar_estructura', { sujeto_id: n.sujeto_id, estructura: ESTRUCTURA, ...(otros ? { empresas: { primera: 0, negocios: [
    { nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo', cuit: '20123456786' }, { nombre: 'Almacén Ejemplo', cuit: '20123456786' }, { nombre: 'Kiosco Ajeno', cuit: '27123456780' },
  ] } } : {}) });
  await operar('guardar_mapa_cobro', { libro_id: n.libro_id });
  await operar('guardar_stock_inicial', { libro_id: n.libro_id, modo: 'total', total_centavos: '3000000' });
  await operar('abrir_libro', { libro_id: n.libro_id, fecha_arranque: inicio, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '8000000' }] });
  await conBd((bd) => bd`update public.condiciones_fiscales set condicion = ${condicion}, categoria = ${categoria}, desde = ${desde}::date,
    actividad = case when ${condicion} = 'monotributo' then actividad else null end where contribuyente_id = ${n.contribuyente_id}`);
  return { ...n, token };
}

// Deja una condición heredada que la base ya no acepta de nuevo: por eso el update va sin triggers.
const cambiar = (n: Negocio, condicion: string, desde: string) => conBd((bd) => bd.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`update public.condiciones_fiscales set condicion = ${condicion}, categoria = null, actividad = null, desde = ${desde}::date where contribuyente_id = ${n.contribuyente_id}`;
}));
// Reemplaza la historia entera, como si se hubiera cambiado en otra pestaña.
type Tramo = [condicion: string, categoria: string | null, desde: string, hasta: string | null];
const ponerHistoria = (n: Negocio, tramos: Tramo[]) => conBd((bd) => bd.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`delete from public.condiciones_fiscales where contribuyente_id = ${n.contribuyente_id}`;
  for (const [condicion, categoria, desde, hasta] of tramos) await tx`
    insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde, hasta) values (${n.contribuyente_id}, ${condicion}, ${categoria}, ${desde}::date, ${hasta}::date)`;
}));

const tarjeta = (page: Page) => page.getByRole('region', { name: 'Condición fiscal', exact: true });
const seguir = (page: Page) => page.getByRole('button', { name: 'Seguir: vista previa' });
const cargar = (page: Page) => page.getByRole('button', { name: 'Cargar la condición anterior' });
async function elegirFecha(page: Page, n: Negocio, fecha = '2026-09-01') {
  await page.goto(`/configuracion/inicio-libro?libro=${n.libro_id}`);
  await page.getByRole('button', { name: 'Cambiar fecha de inicio' }).click();
  await page.locator('#nueva-fecha').fill(fecha);
  await page.getByRole('button', { name: 'Seguir: saldos' }).click();
}
async function irASaldos(page: Page, n: Negocio) {
  await elegirFecha(page, n);
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeVisible();
}
async function escribirSaldos(page: Page) {
  await page.getByLabel('Efectivo en poder (caja)', { exact: true }).fill('35.000,00');
  await page.getByLabel('Mercaderías e insumos (stock recontado)').fill('12.345,67');
}
async function saldosIntactos(page: Page) {
  await expect(page.getByLabel('Efectivo en poder (caja)', { exact: true }), 'Los saldos escritos siguen al volver de la condición.').toHaveValue('35.000,00');
  await expect(page.getByLabel('Mercaderías e insumos (stock recontado)')).toHaveValue('12.345,67');
}
async function completar(page: Page, condicion: string, categoria: string | null, desde: string) {
  await page.getByLabel('Condición', { exact: true }).selectOption({ label: condicion });
  if (categoria) await page.getByLabel(/^Categoría/).selectOption(categoria);
  await page.getByLabel('Fecha desde').fill(desde);
}
async function guardar(page: Page) {
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.locator('#confirmo-condicion')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Guardar condición anterior' })).toBeDisabled();
  await page.locator('#confirmo-condicion').check();
  await page.getByRole('button', { name: 'Guardar condición anterior' }).click();
}
async function capturar(page: Page, info: TestInfo, nombre: string) {
  for (const ancho of [1280, 390, 320]) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 760 });
    for (const tema of ['light', 'dark'] as const) {
      if ((await page.locator('html').getAttribute('data-theme')) !== tema) await page.getByRole('button', { name: tema === 'dark' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho}`).toBeLessThanOrEqual(ancho);
      if (ancho !== 320) await page.screenshot({ path: info.outputPath(`condicion-${nombre}-${ancho}-${tema === 'dark' ? 'oscuro' : 'claro'}.png`), animations: 'disabled', fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  if ((await page.locator('html').getAttribute('data-theme')) === 'dark') await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
}

test('395-B · cargar la condición anterior sin perder los saldos y seguir sin casilla hasta confirmar', async ({ page }, info) => {
  const n = await preparar(page, { otros: true });
  await irASaldos(page, n);
  await escribirSaldos(page);
  await expect(tarjeta(page), 'La frase mira la condición que cubre el día nuevo, no la actual.').toContainText('Tu condición fiscal registrada es Monotributo (categoría D) desde el 10/09/2026. El día nuevo es el 01/09/2026 y tu historia fiscal todavía no lo cubre.');
  await expect(page.locator('#confirmo-fiscal')).not.toBeChecked();
  await expect(seguir(page)).toBeDisabled();
  await capturar(page, info, '1-sin-cubrir');
  const direccion = page.url();

  // Con teclado; nada premarcado; cancelar no cambia nada.
  await cargar(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Cargar la condición anterior' })).toBeFocused();
  await expect(page.getByLabel('Condición', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Fecha desde')).toHaveValue('');
  await expect(seguir(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await saldosIntactos(page);
  expect(await historia(n)).toHaveLength(1);

  await cargar(page).click();
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('Elegí la condición.');
  await expect(page.locator('.error[role="alert"]')).toContainText('Poné la fecha desde.');
  await page.getByLabel('Condición', { exact: true }).selectOption({ label: 'Monotributo' });
  await expect(page.getByLabel(/^Categoría/)).toHaveValue('');
  await page.getByLabel('Fecha desde').fill('2026-03-01');
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.locator('.error[role="alert"]')).toHaveText('Elegí la categoría del monotributo, de la A a la K.');
  await expect(page.getByLabel('Condición', { exact: true }), 'La opción elegida sigue marcada después del error.').toHaveValue('monotributo');
  await page.getByLabel(/^Categoría/).selectOption('B');
  await expect(page.getByLabel('Hasta el 09/09/2026, se calcula solo')).toHaveText('09/09/2026');
  await expect(page.getByText('Cargá la condición que regía antes del 10/09/2026. Vale para todos los negocios del CUIT 20-12345678-6; la condición que ya tenés registrada no se toca.')).toBeVisible();
  await expect(page.getByText(AVISO_NEGOCIOS)).toBeVisible();
  await expect(page.getByText('Kiosco Ajeno')).toHaveCount(0);

  await page.getByLabel('Fecha desde').fill('2026-09-10');
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Revisá la fecha.' })).toHaveText('Revisá la fecha. La fecha desde tiene que ser anterior al 10/09/2026, que es cuando empieza tu condición vigente.');
  await expect(page.getByLabel('Fecha desde')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Fecha desde')).toBeFocused();
  await expect(page.getByLabel(/^Categoría/)).toHaveValue('B');
  await capturar(page, info, '6-error-de-fecha');
  await page.getByLabel('Fecha desde').fill('2026-03-01');
  await capturar(page, info, '2-formulario');

  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.locator('.resumen')).toContainText('Café Ejemplo, Almacén Ejemplo y Panadería Ejemplo. La condición vigente desde el 10/09/2026 no cambia.');
  await expect(page.getByText('Revisá bien la fecha y la categoría: una vez guardada, esta condición no se puede corregir ni borrar.')).toBeVisible();
  await expect(page.getByText(/Tus saldos cargados quedan como están: Efectivo en poder \(caja\) \$\s35\.000,00/)).toBeVisible();
  await capturar(page, info, '3-resumen');
  await page.getByRole('button', { name: 'Volver al formulario' }).click();
  await expect(page.getByLabel(/^Categoría/)).toHaveValue('B');
  await guardar(page);

  await expect(page.getByRole('status').filter({ hasText: 'Se guardó la condición anterior' })).toContainText('La historia fiscal ya cubre el 01/09/2026: regía Monotributo · Categoría B. La condición vigente desde el 10/09/2026 no cambió.');
  const tramos = page.getByRole('list', { name: 'Tramos de la condición fiscal' }).getByRole('listitem');
  await expect(tramos.nth(0)).toHaveText(/Monotributo · Categoría B.*01\/03\/2026 al 09\/09\/2026.*Cubre el 01\/09\/2026/);
  await expect(tramos.nth(1)).toHaveText(/Monotributo · Categoría D.*Desde el 10\/09\/2026$/);
  await expect(page.getByText('El stock se sigue valuando con IVA. Lo que ya habías escrito en los saldos quedó igual.')).toBeVisible();
  await expect(page.locator('#confirmo-fiscal')).toHaveCount(0);
  await saldosIntactos(page);
  expect(page.url()).toBe(direccion);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/35\.000|12\.345|monotributo/i);
  await capturar(page, info, '4-guardado');
  await seguir(page).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await expect(page.locator('#confirmo-cambio')).toBeVisible();
  await expect(page.getByText(/pasa a regir desde/)).toHaveCount(0);
  await page.locator('#confirmo-cambio').check();
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.getByRole('heading', { name: 'Listo: la fecha de inicio cambió' })).toBeVisible();
  expect(await historia(n)).toEqual([
    { condicion: 'monotributo', categoria: 'B', desde: '2026-03-01', hasta: '2026-09-10' },
    { condicion: 'monotributo', categoria: 'D', desde: '2026-09-10', hasta: null },
  ]);
});

test('395-B · una condición que no cubre el día deja frenado; al reabrir, «Hasta» es 04/09 y Exento avisa por el stock sin tocarlo', async ({ page }, info) => {
  const n = await preparar(page);
  await irASaldos(page, n);
  await escribirSaldos(page);
  await page.locator('#confirmo-fiscal').check();
  await cargar(page).click();
  await expect(page.getByRole('heading', { name: 'Cargar la condición anterior' })).toBeVisible();
  await expect(page.getByText(/Esta condición vale también para/)).toHaveCount(0);
  await completar(page, 'Monotributo', 'B', '2026-09-05');
  await guardar(page);
  await expect(page.getByRole('status').filter({ hasText: 'Se guardó, pero' })).toHaveText('Se guardó, pero tu historia todavía no cubre el 01/09/2026. Cargá la condición anterior al 05/09/2026.');
  await expect(page.getByText('No hay casilla para tildar: el 01/09/2026 todavía no tiene condición.')).toBeVisible();
  await expect(page.getByText('Seguir está deshabilitado hasta que la historia cubra el 01/09/2026.')).toBeVisible();
  await expect(page.locator('#confirmo-fiscal')).toHaveCount(0);
  await expect(seguir(page)).toBeDisabled();
  await saldosIntactos(page);
  await capturar(page, info, '5-no-cubre-el-dia');

  await irASaldos(page, n);
  await escribirSaldos(page);
  await expect(seguir(page)).toBeDisabled();
  await cargar(page).click();
  await expect(page.locator('.hasta-fija'), 'Al reabrir, «Hasta» sale de la primera condición registrada.').toHaveText('04/09/2026');
  await capturar(page, info, '5b-formulario-hasta-04-09');
  await completar(page, 'Monotributo', 'B', '2026-03-01');
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.locator('.error[role="alert"]')).toHaveText('Es la misma condición que ya tenés registrada desde el 05/09/2026. Por ahora no se puede extender hacia atrás desde acá: elegí una fecha de inicio desde ese día.');
  await expect(page.locator('.resumen')).toHaveCount(0);
  await expect(page.getByLabel(/^Categoría/)).toHaveValue('B');
  await capturar(page, info, '11-misma-condicion-varias');
  await completar(page, 'Exento', null, '2026-03-01');
  await expect(page.locator('.error[role="alert"]')).toHaveCount(0);
  await expect(page.getByLabel(/^Categoría/)).toHaveCount(0);
  await guardar(page);
  await expect(page.getByText('El stock al 01/09/2026 pasa a valuarse sin IVA. Revisá el total: no se cambia solo. Lo que ya habías escrito en los saldos quedó igual.'), 'Si cambia el criterio, se avisa que hay que revisar el stock.').toBeVisible();
  await saldosIntactos(page);
  await capturar(page, info, '4b-guardado-exento');
  await seguir(page).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  await expect(page.locator('tr').filter({ hasText: '12.345,67' }).first()).toContainText('Mercaderías');
  expect((await historia(n)).map((h) => [h.condicion, h.desde, h.hasta])).toEqual([
    ['exento', '2026-03-01', '2026-09-05'], ['monotributo', '2026-09-05', '2026-09-10'], ['monotributo', '2026-09-10', null],
  ]);
});

test('395-B · Responsable Inscripto: no se guarda, no ofrece confirmar y los frenos se leen claros', async ({ page }, info) => {
  const n = await preparar(page, { otros: true });
  await irASaldos(page, n);
  await cargar(page).click();
  await page.getByLabel('Condición', { exact: true }).selectOption({ label: 'Responsable Inscripto' });
  await expect(page.getByRole('alert').filter({ hasText: FRENO_RI })).toHaveText(FRENO_RI);
  await expect(page.getByText('Si eras Responsable Inscripto en esos días, elegí una fecha de inicio desde el 10/09/2026.')).toBeVisible();
  await expect(page.getByText(/Esta condición vale también para/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ver resumen' })).toHaveCount(0);
  await capturar(page, info, '7-responsable-inscripto');
  await page.getByLabel('Fecha desde').press('Enter');
  await expect(page.locator('.resumen')).toHaveCount(0);
  await page.getByRole('button', { name: 'Volver a la fecha' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 1 · Elegí la nueva fecha' })).toBeVisible();
  expect(await historia(n)).toHaveLength(1);

  await cambiar(n, 'responsable_inscripto', '2026-09-10');
  await elegirFecha(page, n);
  await expect(page.getByRole('heading', { name: 'No se puede cambiar la fecha de inicio' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: FRENO_RI })).toBeVisible();
  await expect(page.getByText('Qué hacer: elegí una fecha de inicio que no sume esos días. Fecha de inicio actual: 16/09/2026.')).toBeVisible();
  await capturar(page, info, '8-freno-responsable-inscripto');
  await page.getByRole('button', { name: 'Volver a la fecha' }).click();
  await expect(page.locator('#nueva-fecha')).toHaveValue('2026-09-01');

  await cambiar(n, 'otra_inventada', '2026-09-10');
  await elegirFecha(page, n);
  await expect(page.getByRole('alert').filter({ hasText: FRENO_NO_RECONOCIDA })).toBeVisible();
  await capturar(page, info, '9-freno-no-reconocida');

  // La única condición es Responsable Inscripto y empieza con el libro: no hay casilla, solo cargar la anterior.
  await cambiar(n, 'responsable_inscripto', '2026-09-16');
  await irASaldos(page, n);
  await expect(page.locator('#confirmo-fiscal'), 'Si la única condición es Responsable Inscripto no se ofrece confirmar.').toHaveCount(0);
  await expect(tarjeta(page)).toContainText('Si el 01/09/2026 ya eras Responsable Inscripto, no se puede adelantar el inicio: el sistema todavía no lleva el IVA.');
  await expect(seguir(page)).toBeDisabled();
  await capturar(page, info, '10-unica-responsable-inscripto');
  await escribirSaldos(page);
  await cargar(page).click();
  await completar(page, 'Monotributo', 'B', '2026-03-01');
  await guardar(page);
  await expect(page.getByRole('status').filter({ hasText: 'Se guardó la condición anterior' })).toBeVisible();
  const criterio = tarjeta(page).getByText('Lo que ya habías escrito en los saldos quedó igual.');
  await expect(criterio).toHaveText('El stock al 01/09/2026 pasa a valuarse con IVA. Revisá el total: no se cambia solo. Lo que ya habías escrito en los saldos quedó igual.');
  await expect(criterio).toHaveClass('aviso');
  // Con «Cargar después» no hay un total para revisar: queda solo la frase de los saldos y sin resaltar.
  await page.getByRole('radio', { name: /Cargar después/ }).check();
  await expect(criterio).toHaveText('Lo que ya habías escrito en los saldos quedó igual.');
  await expect(criterio).toHaveClass('ayuda');
  await seguir(page).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
});

test('395-B · el servidor rechaza vacíos, y si la historia cambió se relee sin perder lo elegido', async ({ page }) => {
  const n = await preparar(page);
  const datos = { sujeto_id: n.sujeto_id, condicion: 'monotributo', categoria: 'B', desde: '2026-03-01', primera_desde: '2026-09-10' };
  for (const vacio of [{ condicion: '' }, { categoria: '' }, { categoria: null }, { desde: '' }, { primera_desde: '' }]) {
    const res = await page.request.post('/app/operaciones/cargar_condicion_fiscal_anterior', { headers: { Authorization: 'Bearer ' + n.token, 'Idempotency-Key': randomUUID() }, data: { ...datos, ...vacio } });
    expect(res.status(), JSON.stringify(vacio)).toBe(400);
  }
  await irASaldos(page, n);
  await escribirSaldos(page);
  await cargar(page).click();
  await completar(page, 'Monotributo', 'B', '2026-03-01');

  // El pedido de la pantalla llega con la condición o la categoría vacía: no se completa sola.
  let vaciar: Record<string, unknown> | null = { condicion: '' };
  await page.route('**/configuracion/inicio-libro*', async (ruta) => {
    const cuerpo = ruta.request().postData();
    if (ruta.request().method() !== 'POST' || !vaciar || !cuerpo?.includes('primera_desde')) return ruta.continue();
    const [pedido, clave] = JSON.parse(cuerpo) as [object, string];
    return ruta.continue({ postData: JSON.stringify([{ ...pedido, ...vaciar }, clave]) });
  });
  await guardar(page);
  await expect(page.locator('.error[role="alert"]'), 'El servidor rechaza una condición vacía en vez de asumir una.').toHaveText('Elegí la condición.');
  vaciar = { categoria: '' };
  await page.getByRole('button', { name: 'Guardar condición anterior' }).click();
  await expect(page.locator('.error[role="alert"]')).toHaveText('Elegí la categoría del monotributo, de la A a la K.');
  expect(await historia(n)).toHaveLength(1);
  await expect(page.locator('#confirmo-condicion'), 'Lo tildado sigue tildado después del error.').toBeChecked();
  vaciar = null;

  await conBd((bd) => bd.begin(async (tx) => {
    await tx`update public.condiciones_fiscales set desde = '2026-09-08' where contribuyente_id = ${n.contribuyente_id}`;
  }));
  await page.getByRole('button', { name: 'Guardar condición anterior' }).click();
  await expect(page.locator('.error[role="alert"]')).toHaveText('Tu historia fiscal cambió. Revisala de nuevo.');
  await expect(page.locator('.resumen')).toContainText('07/09/2026');
  await page.getByRole('button', { name: 'Volver al formulario' }).click();
  await expect(page.getByLabel('Hasta el 07/09/2026, se calcula solo')).toBeVisible();
  await expect(page.getByLabel('Condición', { exact: true })).toHaveValue('monotributo');
  await expect(page.getByLabel(/^Categoría/)).toHaveValue('B');
  await guardar(page);
  await expect(page.getByRole('status').filter({ hasText: 'Se guardó la condición anterior' })).toBeVisible();
  await saldosIntactos(page);
});

test('395-B · la misma condición que la única registrada no pasa al resumen: se cancela y se confirma', async ({ page }, info) => {
  const n = await preparar(page);
  await irASaldos(page, n);
  await escribirSaldos(page);
  await cargar(page).click();
  await completar(page, 'Monotributo', 'D', '2026-03-01');
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.locator('.error[role="alert"]')).toHaveText('Es la misma condición que ya tenés registrada. Cancelá y tildá la confirmación de que ya era la misma.');
  await expect(page.locator('.resumen')).toHaveCount(0);
  await capturar(page, info, '12-misma-condicion-unica');
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await saldosIntactos(page);
  await page.locator('#confirmo-fiscal').check();
  await seguir(page).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  expect(await historia(n)).toHaveLength(1);
});

test('395-B · si el día nuevo lo cubre una condición que frena, no dice que se puede seguir', async ({ page }, info) => {
  const n = await preparar(page);
  for (const [condicion, freno, captura] of [
    ['responsable_inscripto', FRENO_RI, '13-dia-cubierto-responsable-inscripto'],
    ['otra_inventada', FRENO_NO_RECONOCIDA, '14-dia-cubierto-no-reconocida'],
  ] as const) {
    await cambiar(n, 'exento', '2026-09-10');
    await irASaldos(page, n);
    await escribirSaldos(page);
    await cargar(page).click();
    await completar(page, 'Monotributo', 'B', '2026-03-01');
    // Otra pestaña cambia la historia: al guardar se relee, se vuelve a la tarjeta y el día nuevo queda cubierto por la que frena.
    await cambiar(n, condicion, '2026-08-20');
    await guardar(page);
    await expect(tarjeta(page).getByRole('alert')).toHaveText(freno);
    await expect(tarjeta(page)).toContainText('Tu historia fiscal cambió. Revisala de nuevo.');
    await expect(tarjeta(page)).toContainText('Cubre el 01/09/2026');
    await expect(page.getByText('podés seguir cuando quieras')).toHaveCount(0);
    await expect(tarjeta(page).getByText(/El stock/)).toHaveCount(0);
    await expect(page.getByText('Seguir está deshabilitado: volvé a la fecha y elegí un inicio que no sume esos días.')).toBeVisible();
    await expect(seguir(page)).toBeDisabled();
    await saldosIntactos(page);
    await capturar(page, info, captura);
    // El servidor frena igual al volver a revisar la fecha.
    await page.getByRole('button', { name: 'Volver a la fecha' }).click();
    await page.getByRole('button', { name: 'Seguir: saldos' }).click();
    await expect(page.getByRole('heading', { name: 'No se puede cambiar la fecha de inicio' })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: freno })).toBeVisible();
  }
});

// Con freno la pantalla no invita a cargar ni a confirmar, aunque el día nuevo todavía no esté cubierto.
async function frenado(page: Page, freno: string) {
  await expect(tarjeta(page).getByRole('alert'), 'Frena cualquier día que se suma, no solo el día nuevo.').toHaveText(freno);
  await expect(page.getByText('Por la condición fiscal de alguno de los días que sumás no se puede adelantar el inicio.')).toBeVisible();
  await expect(cargar(page)).toHaveCount(0);
  await expect(page.locator('#confirmo-fiscal')).toHaveCount(0);
  await expect(seguir(page)).toBeDisabled();
  await saldosIntactos(page);
}

test('395-B · un día intermedio que frena no deja cargar, confirmar ni seguir', async ({ page }, info) => {
  const n = await preparar(page, { inicio: '2026-09-10' });
  // Cada caso: la historia que deja otra pestaña mientras esta tiene abierto el resumen.
  for (const [tramos, freno, captura] of [
    [[['responsable_inscripto', null, '2026-09-05', null]], FRENO_RI, '15-dia-intermedio-unica'],
    [[['exento', null, '2026-09-03', '2026-09-05'], ['responsable_inscripto', null, '2026-09-05', '2026-09-08'], ['monotributo', 'D', '2026-09-08', null]], FRENO_RI, '16-dia-intermedio-varias'],
    [[['exento', null, '2026-09-03', '2026-09-05'], ['otra_inventada', null, '2026-09-05', '2026-09-08'], ['monotributo', 'D', '2026-09-08', null]], FRENO_NO_RECONOCIDA, null],
  ] as [Tramo[], string, string | null][]) {
    await ponerHistoria(n, [['monotributo', 'D', '2026-09-10', null]]);
    await irASaldos(page, n);
    await escribirSaldos(page);
    await cargar(page).click();
    await completar(page, 'Monotributo', 'B', '2026-03-01');
    await ponerHistoria(n, tramos);
    await guardar(page);
    await frenado(page, freno);
    await expect(tarjeta(page)).toContainText('No cubre el 01/09/2026');
    if (captura) await capturar(page, info, captura);
    expect(await historia(n)).toHaveLength(tramos.length);
    // El servidor frena igual al volver a revisar la fecha.
    await page.getByRole('button', { name: 'Volver a la fecha' }).click();
    await page.getByRole('button', { name: 'Seguir: saldos' }).click();
    await expect(page.getByRole('heading', { name: 'No se puede cambiar la fecha de inicio' })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: freno })).toBeVisible();
  }

  // Si la primera no cambió, se llega a guardar: igual queda frenado y no invita a cargar otra.
  await ponerHistoria(n, [['monotributo', 'D', '2026-09-08', null]]);
  await irASaldos(page, n);
  await escribirSaldos(page);
  await cargar(page).click();
  await completar(page, 'Monotributo', 'B', '2026-09-04');
  await ponerHistoria(n, [['monotributo', 'D', '2026-09-08', '2026-09-09'], ['responsable_inscripto', null, '2026-09-09', null]]);
  await guardar(page);
  await expect(page.getByRole('status').filter({ hasText: 'Se guardó, pero' })).toHaveText('Se guardó, pero tu historia todavía no cubre el 01/09/2026.');
  await expect(tarjeta(page).getByRole('alert')).toHaveText(FRENO_RI);
  await expect(cargar(page)).toHaveCount(0);
  await expect(seguir(page)).toBeDisabled();

  // Caso borde: Responsable Inscripto desde el mismo día del inicio actual no suma ningún día y se puede cargar la anterior.
  await ponerHistoria(n, [['responsable_inscripto', null, '2026-09-10', null]]);
  await irASaldos(page, n);
  await escribirSaldos(page);
  await cargar(page).click();
  await completar(page, 'Monotributo', 'B', '2026-03-01');
  await guardar(page);
  await expect(page.getByRole('status').filter({ hasText: 'Se guardó la condición anterior' })).toBeVisible();
  await seguir(page).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
});

test('395-B · si la historia releída empieza antes de lo elegido, vuelve a la fecha; sin CUIT no se muestra vacío', async ({ page }) => {
  const n = await preparar(page);
  await conBd((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.sujetos set cuit = null where id = ${n.sujeto_id}`;
  }));
  await irASaldos(page, n);
  await escribirSaldos(page);
  await cargar(page).click();
  await expect(page.getByText('Vale para todos los negocios que comparten estos datos fiscales; la condición que ya tenés registrada no se toca.')).toBeVisible();
  await completar(page, 'Monotributo', 'B', '2026-08-20');
  await page.getByRole('button', { name: 'Ver resumen' }).click();
  await expect(page.locator('.resumen dt').last()).toHaveText('Negocios');
  await page.getByRole('button', { name: 'Volver al formulario' }).click();

  await ponerHistoria(n, [['monotributo', 'D', '2026-08-20', null]]);
  await guardar(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Revisá la fecha.' })).toHaveText('Revisá la fecha. La fecha desde tiene que ser anterior al 20/08/2026, que es cuando empieza tu condición vigente.');
  await expect(page.locator('.error[role="alert"]')).toHaveText('Tu historia fiscal cambió. Revisala de nuevo.');
  await expect(page.locator('.resumen')).toHaveCount(0);
  await expect(page.getByLabel('Condición', { exact: true })).toHaveValue('monotributo');
  await expect(page.getByLabel(/^Categoría/)).toHaveValue('B');
  await expect(page.getByLabel('Fecha desde')).toHaveValue('2026-08-20');
  await expect(page.getByLabel('Fecha desde')).toHaveAttribute('aria-invalid', 'true');
  expect(await historia(n)).toHaveLength(1);
});
