// R1.4c (#220): pantalla «Movimientos desde planilla», del menú a la bandeja. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import ExcelJS from 'exceljs';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const FILAS = [
  ['Día', 'Concepto', 'Monto', 'Medio', 'Aclaración'],
  ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte', 'Noviembre'],
  ['04/11/2026', 'Compra de café y leche', '-12850', 'Caja', 'Proveedor del barrio'],
  ['31/11/2026', 'Expensas', '-42000', 'Banco Norte', 'Vence en diciembre'],
  ['05/11/2026', 'Cobro de catering', '85000', 'Mercado Pago', 'Salón'],
  ['06/11/2026', 'Pan y facturas', '', 'Banco Norte', 'Falta el monto'],
  ['07/11/2026', 'Venta de viandas', '32000', 'Mercado Pago', ''],
  ['09/11/2026', 'Compra de vasos', '-14500', 'Caja chica', 'Para el salón'],
  ['10/11/2026', 'Reposición de caja', '5000', 'Caja', ''],
  ['11/11/2026', 'Internet del local', '-18900', 'Banco Norte', 'Noviembre'],
];
const enCsv = (filas: string[][]) => filas.map((fila) => fila.join(';')).join('\n');
const CON_ERRORES = enCsv(FILAS);
const CORREGIDA = CON_ERRORES.replace('31/11/2026', '30/11/2026').replace('facturas;;', 'facturas;-9.800,00;').replace('Caja chica', 'Caja');
const archivoCsv = (contenido: string, name = 'movimientos-ejemplo.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(contenido) });

async function preparar(page: Page, profesional?: string, arranque = '2026-11-01') {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', {
    nombre: 'Titular Planilla',
    profesionales: profesional ? [{ correo: profesional, especialidad: 'contador', confirmar_propuestas: false, aprobar_cierre: false }] : [],
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: sujeto, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: arranque, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const api = `/api/v1/libros/${libro}`;
  const crear = (nombre: string, moneda = 'ARS') => escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'bancos', nombre, moneda }, 201);
  for (const nombre of ['Banco Norte', 'Mercado Pago', 'Banco Gemelo', 'Báncó  gemelo']) await crear(nombre);
  await crear('Banco Sur Dólares', 'USD');
  const cuentas = await (await page.request.get(`${api}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  await escribir(`${api}/medios-pago`, {
    nombre: 'Caja', tipo_destino: 'cuenta', cuenta_id: cuentas.find(({ codigo }) => codigo === '1.1.01.01')!.id, canal: 'salon',
  }, 200, 'put');
  const asientos = async () => (await (await page.request.get(`${api}/asientos`, { headers })).json() as unknown[]).length;
  const desactivar = async (codigo: string) => {
    const { id } = cuentas.find((cuenta) => cuenta.codigo === codigo)!;
    const res = await page.request.patch(`${api}/cuentas/${id}`, { headers: { ...headers, 'Idempotency-Key': randomUUID() } });
    expect(res.ok(), await res.text()).toBe(true);
  };
  return { libro, asientos, desactivar };
}

const alerta = (page: Page) => page.locator('main').getByRole('alert');
const boton = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const selector = (page: Page, nombre: string) => page.getByLabel(nombre, { exact: true });
const paso = (page: Page, nombre: string) =>
  expect(page.getByRole('list', { name: 'Pasos de la importación' }).locator('[aria-current="step"]')).toHaveText(nombre);
const lecturas = (page: Page) => page.getByRole('table', { name: 'Filas de tu planilla' }).locator('tbody tr');

async function subir(page: Page, archivo: ReturnType<typeof archivoCsv>) {
  const entrada = page.getByLabel('Archivo de movimientos');
  await expect(entrada).toBeEnabled(); // setInputFiles no espera a que el campo se active.
  await entrada.setInputFiles(archivo);
  await boton(page, 'Seguir: asociar columnas').click();
  await paso(page, 'Asociar columnas');
}

async function asociar(page: Page, columnas = ['Día', 'Concepto', 'Monto', 'Medio']) {
  for (const [i, dato] of ['Fecha', 'Motivo', 'Importe', 'Cuenta o medio de pago'].entries()) {
    await selector(page, dato).selectOption({ label: columnas[i] });
  }
}

async function verPrevia(page: Page) {
  await boton(page, 'Ver la vista previa').click();
  await paso(page, 'Vista previa');
}

async function revisarPantallas(page: Page, info: TestInfo, nombre: string) {
  for (const [ancho, alto] of [[375, 812], [390, 844], [1280, 900]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['oscuro', 'claro'] as const) {
      const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
      if (await cambiar.count()) await cambiar.click();
      await expect(cambiar).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho}px`).toBeLessThanOrEqual(ancho);
      for (const control of await page.locator('main .boton, main .planilla-incluir, main .campo select').all()) {
        if (await control.isVisible()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.screenshot({ path: info.outputPath(`${nombre}-${ancho}-${tema}.png`), animations: 'disabled', fullPage: true });
    }
  }
}

test('220 · Del menú a la bandeja: importa lo bueno, explica lo malo y en el segundo intento no duplica', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, asientos } = await preparar(page);
  await page.goto(`/bandeja?libro=${libro}`);
  const enlace = page.getByRole('navigation', { name: 'Menú del negocio' }).getByRole('link', { name: 'Movimientos desde planilla', exact: true });
  await enlace.click();
  await expect(page).toHaveURL(`/importar/planilla?libro=${libro}`);
  await expect(enlace).toHaveAttribute('aria-current', 'page');
  await paso(page, 'Subir archivo');
  await expect(page.getByText('queda cubierta por los saldos de apertura')).toBeVisible();
  await expect(page.getByText('Un importe positivo baja la deuda (un pago) y uno negativo la sube (un consumo).')).toBeVisible();

  // El archivo se controla antes de mandarlo.
  const entrada = page.getByLabel('Archivo de movimientos');
  await expect(entrada).toBeEnabled();
  await entrada.setInputFiles({ name: 'grande.csv', mimeType: 'text/csv', buffer: Buffer.alloc(5_000_001, 'a') });
  await expect(alerta(page)).toHaveText('El archivo supera el límite de 5 MB.');
  await entrada.setInputFiles({ name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') });
  await expect(alerta(page)).toHaveText('Elegí un archivo CSV (.csv) o Excel (.xlsx).');
  await expect(boton(page, 'Seguir: asociar columnas')).toHaveCount(0);
  await revisarPantallas(page, info, 'paso-1');

  // Paso 2: faltan columnas, columnas repetidas y, recién ahí, adelante.
  await subir(page, archivoCsv(CON_ERRORES));
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(selector(page, 'Fecha').locator('option')).toHaveText(['Elegí una columna…', ...FILAS[0]]);
  await boton(page, 'Ver la vista previa').click();
  await expect(alerta(page)).toHaveText('Elegí una columna para cada dato.');
  await asociar(page, ['Día', 'Concepto', 'Monto', 'Concepto']);
  let pedidos = 0;
  page.on('request', (r) => { if (r.method() === 'POST') pedidos += 1; });
  await boton(page, 'Ver la vista previa').click();
  await expect(alerta(page)).toHaveText('Cada columna se usa una sola vez. Revisá que no hayas elegido la misma en dos datos.');
  await paso(page, 'Asociar columnas');
  expect(pedidos, 'Con una columna repetida la pantalla no llega a pedir la vista previa.').toBe(0);
  await asociar(page);
  await expect(alerta(page), 'Al corregir, el aviso viejo se va.').toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Medio Cuenta o medio de pago' })).toBeVisible();
  await revisarPantallas(page, info, 'paso-2');

  // Paso 3: cada fila con su número de la planilla y su motivo.
  await verPrevia(page);
  await expect(page.getByText('6 listas · 0 ya importadas · 3 con problemas', { exact: true })).toBeVisible();
  await expect(lecturas(page)).toHaveCount(9);
  await expect(lecturas(page).locator('td:first-child')).toHaveText(['2', '3', '4', '5', '6', '7', '8', '9', '10']);
  await expect(lecturas(page).nth(2)).toContainText('31/11/2026');
  await expect(lecturas(page).nth(2)).toContainText('no existe');
  await expect(lecturas(page).nth(4)).toContainText('Falta el importe');
  await expect(lecturas(page).nth(6)).toContainText('No existe una cuenta de dinero ni un medio de pago con cuenta asignada que se llame «Caja chica».');
  const nombres = page.locator('main').getByText('Nombres que acepta este libro:').locator('..');
  await expect(nombres).toContainText(/Caja · .*Banco Norte · Mercado Pago/);
  await expect(nombres).toContainText(/1\.1\.01\.03\.\d+ \(Banco Gemelo\)/);
  await expect(nombres).not.toContainText('Banco Sur Dólares');
  await revisarPantallas(page, info, 'paso-3');
  await boton(page, 'Importar 6 movimientos a la bandeja').click();

  // Paso 4: totales exactos de lo que entró y de lo que quedó afuera.
  await paso(page, 'Resultado');
  await expect(page.getByRole('heading', { name: '6 movimientos entraron a la bandeja.' })).toBeVisible();
  await expect(page.getByText('3 filas quedaron afuera con problemas · 0 repetidas omitidas')).toBeVisible();
  await expect(page.getByText(/^movimientos-ejemplo\.csv · importado el \d{2}\/\d{2}\/\d{4} a las \d{2}:\d{2}$/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Entraron a la bandeja' }).locator('dd')).toHaveText(['+ $ 122.000,00', '− $ 76.750,00', '+ $ 45.250,00']);
  await expect(page.getByRole('region', { name: 'Quedaron afuera' }).locator('dd')).toHaveText(['$ 0,00', '− $ 56.500,00', '− $ 56.500,00']);
  await expect(page.getByText('Sin un importe válido, no suman en el total: fila 6.')).toBeVisible();
  await expect(page.getByText('«Quedaron afuera» incluye'), 'Sin repetidas omitidas no hay leyenda.').toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Filas que quedaron afuera' }).getByRole('listitem')).toHaveText([/^Fila 4Expensas/, /^Fila 6Pan y facturas/, /^Fila 8Compra de vasos/]);
  await expect(nombres).toContainText('Mercado Pago');
  await revisarPantallas(page, info, 'paso-4');

  expect(await asientos(), 'Solo está la apertura: importar no toca el libro diario.').toBe(1);
  await page.getByRole('link', { name: 'Ir a la bandeja' }).click();
  await expect(page).toHaveURL(`/bandeja?libro=${libro}`);
  await expect(page.getByRole('region', { name: 'Lote importado' }).locator('tbody tr')).toHaveCount(6);
  await expect(page.getByRole('link', { name: 'Bandeja, 6 pendientes', exact: true })).toBeVisible();

  // Segundo intento, con la planilla corregida.
  await enlace.click();
  await subir(page, archivoCsv(CORREGIDA));
  await asociar(page);
  await verPrevia(page);
  await expect(page.getByText('3 listas · 6 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
  await expect(boton(page, 'Importar 3 movimientos a la bandeja')).toBeVisible();
  const incluir = boton(page, 'Incluir igual la fila 3');
  await expect(incluir).toHaveAttribute('aria-pressed', 'false');
  await incluir.click();
  await expect(incluir).toHaveAttribute('aria-pressed', 'true');
  await expect(boton(page, 'Importar 4 movimientos a la bandeja')).toBeVisible();
  await incluir.click();
  await expect(boton(page, 'Importar 3 movimientos a la bandeja')).toBeVisible();
  await incluir.click();
  await revisarPantallas(page, info, 'paso-3-segundo-intento');

  // Se corta la conexión después de guardar: el reintento lleva la misma clave y devuelve lo hecho, sin duplicar.
  const ruta = '**/importar/planilla?*';
  await page.route(ruta, async (pedido) => { await pedido.fetch(); await pedido.abort(); }, { times: 1 });
  await boton(page, 'Importar 4 movimientos a la bandeja').click();
  await expect(alerta(page)).toContainText('Se cortó la conexión');
  await boton(page, 'Importar 4 movimientos a la bandeja').click();
  await expect(page.getByRole('heading', { name: '4 movimientos entraron a la bandeja.' })).toBeVisible();
  await expect(page.getByText('0 filas quedaron afuera con problemas · 5 repetidas omitidas')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Entraron a la bandeja' }).locator('dd')).toHaveText(['$ 0,00', '− $ 79.150,00', '− $ 79.150,00']);

  await expect(page.getByText('«Quedaron afuera» incluye 5 ya importadas, que no hace falta cargar de nuevo.', { exact: true })).toBeVisible();
  await revisarPantallas(page, info, 'paso-4-segundo-intento');

  // Todo repetido: no hay nada para importar y lo dice.
  await boton(page, 'Importar otro archivo').click();
  await subir(page, archivoCsv(CORREGIDA));
  await asociar(page);
  await verPrevia(page);
  await expect(page.getByText('0 listas · 9 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
  await expect(boton(page, 'Importar 0 movimientos a la bandeja')).toBeDisabled();
  await expect(page.getByText(/^No hay filas para importar/)).toBeVisible();
  await page.goto(`/bandeja?libro=${libro}`);
  await expect(page.getByRole('region', { name: 'Lote importado' }).locator('tbody tr')).toHaveCount(10);
  expect(await asientos()).toBe(1);
});

test('220 · Excel con varias hojas y sin títulos, y la plantilla del libro entra sin errores', async ({ page }) => {
  test.setTimeout(90_000);
  const { libro } = await preparar(page);
  await page.goto(`/importar/planilla?libro=${libro}`);
  const excel = new ExcelJS.Workbook();
  excel.addWorksheet('Notas').addRows([['Esto', 'no', 'son', 'movimientos'], ['a', 'b', 'c', 'd']]);
  excel.addWorksheet('Noviembre').addRows([
    [new Date('2026-11-03'), 'Alquiler del local', -45000.5, 'Banco Norte'], [new Date('2026-11-05'), 'Cobro de catering', 85000, 'Mercado Pago'],
  ]);
  await subir(page, {
    name: 'movimientos.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await excel.xlsx.writeBuffer()),
  });
  await selector(page, 'Hoja del Excel').selectOption('Noviembre');
  await expect(page.getByText('1 fila de movimientos')).toBeVisible();
  await page.getByLabel('La primera fila son datos').click();
  await expect(page.getByText('2 filas de movimientos')).toBeVisible();
  await expect(selector(page, 'Hoja del Excel')).toHaveValue('Noviembre');
  await asociar(page, ['Columna A', 'Columna B', 'Columna C', 'Columna D']);
  // Mientras se arma la vista previa no se pueden cambiar las columnas: lo que se ve es lo que se mandó.
  let seguir!: () => void;
  const permiso = new Promise<void>((resolver) => { seguir = resolver; });
  await page.route('**/importar/planilla?*', async (pedido) => { await permiso; await pedido.continue(); }, { times: 1 });
  await boton(page, 'Ver la vista previa').click();
  await expect(selector(page, 'Importe'), 'Los selectores esperan la respuesta.').toBeDisabled();
  seguir();
  await paso(page, 'Vista previa');
  await expect(page.getByText('2 listas · 0 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
  await expect(lecturas(page).first()).toContainText('− $ 45.000,50');
  await boton(page, 'Importar 2 movimientos a la bandeja').click();
  await expect(page.getByRole('region', { name: 'Entraron a la bandeja' }).locator('dd')).toHaveText(['+ $ 85.000,00', '− $ 45.000,50', '+ $ 39.999,50']);

  await boton(page, 'Importar otro archivo').click();
  const descarga = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Descargar una plantilla (CSV)' }).click();
  const plantilla = await readFile(await (await descarga).path(), 'utf8');
  await subir(page, archivoCsv(plantilla, 'plantilla-movimientos.csv'));
  await asociar(page, ['Fecha', 'Motivo', 'Importe', 'Cuenta o medio de pago']);
  await verPrevia(page);
  await expect(page.getByText('4 listas · 0 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
});

test('220 · El archivo no se puede elegir antes de que la pantalla esté activa', async ({ page }) => {
  const { libro } = await preparar(page);
  let activar!: () => void;
  const permiso = new Promise<void>((resolver) => { activar = resolver; });
  await page.route('**/_next/static/**/*.js*', async (pedido) => { await permiso; await pedido.continue(); });
  await page.goto(`/importar/planilla?libro=${libro}`, { waitUntil: 'commit' });
  const entrada = page.getByLabel('Archivo de movimientos');
  await expect(entrada).toBeDisabled();
  activar();
  await expect(entrada).toBeEnabled();
  await subir(page, archivoCsv(CON_ERRORES));
  await page.unrouteAll({ behavior: 'wait' });
});

test('220 · Con solo ver hay aviso y no hay formulario; sin sesión o con otro libro, afuera', async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  const lector = await cuentaInventada('Lector Ejemplo');
  const { libro } = await preparar(page, lector.email);
  const contexto = await browser.newContext({ baseURL, locale: 'es-AR' });
  try {
    const otra = await contexto.newPage();
    await otra.goto(`/importar/planilla?libro=${libro}`);
    await expect(otra).toHaveURL('/entrar');
    await entrarConUsuario(otra, lector);
    const headers = { Authorization: `Bearer ${await tokenDePrueba(otra)}` };
    const [invitacion] = await (await otra.request.get('/api/v1/invitaciones', { headers })).json();
    // Antes de aceptar la invitación, el libro no es visible: pasa por «/» y termina en la bienvenida.
    // Hay que esperar ese destino final: el último salto lo hace el navegador y corta la navegación que siga.
    await otra.goto(`/importar/planilla?libro=${libro}`);
    await expect(otra).toHaveURL('/empezar');
    await expect(otra.getByRole('heading', { name: 'Armemos tu finperz.' })).toBeVisible();
    await otra.waitForLoadState();
    expect((await otra.request.get(`/importar/planilla/plantilla?libro=${libro}`)).status()).toBe(404);
    const aceptada = await otra.request.post('/api/v1/invitaciones', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    });
    expect(aceptada.status()).toBe(201);
    await otra.goto(`/importar/planilla?libro=${libro}`);
    await expect(otra.getByText('Tenés acceso de solo lectura a Café Ejemplo.')).toBeVisible();
    await expect(otra.getByLabel('Archivo de movimientos')).toHaveCount(0);
    await expect(otra.locator('main').getByRole('button')).toHaveCount(0);
    const recibido = await (await otra.request.get(`/importar/planilla?libro=${libro}`)).text();
    expect(recibido).toContain('Tenés acceso de solo lectura');
    for (const cuenta of ['Banco Norte', 'Mercado Pago', '1.1.01.']) expect(recibido, 'La lista de cuentas no viaja al navegador.').not.toContain(cuenta);
    const intento = await otra.request.post(`/api/v1/libros/${libro}/importaciones/planilla`, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: { nombre_archivo: 'x.csv', contenido_base64: Buffer.from(CON_ERRORES).toString('base64'), mapeo: { fecha: 0, motivo: 1, importe: 2, cuenta: 3 } },
    });
    expect(intento.status()).toBe(403);
  } finally {
    await contexto.close();
  }
});

test('220 · Todo motivo sobre la cuenta muestra los nombres que se aceptan', async ({ page }) => {
  test.setTimeout(90_000);
  const { libro, desactivar } = await preparar(page);
  await desactivar('1.1.01.02');
  await page.goto(`/importar/planilla?libro=${libro}`);
  for (const [cuenta, motivo, muestra] of [
    ['Banco Gemelo', 'Hay más de una cuenta que coincide con «Banco Gemelo». Poné el código de la cuenta.', true],
    ['1.1.01.02', '«1.1.01.02» está desactivada. Reactivala o poné otra cuenta.', true],
    ['Banco Sur Dólares', '«Banco Sur Dólares» está en USD y la planilla se importa en ARS.', true],
    ['Caja', 'Falta el importe. Completalo en tu planilla.', false],
  ] as const) {
    await subir(page, archivoCsv(enCsv([FILAS[0], ['03/11/2026', 'Prueba', muestra ? '-100' : '', cuenta, '']])));
    await asociar(page);
    await verPrevia(page);
    await expect(page.getByText('0 listas · 0 ya importadas · 1 con problema', { exact: true })).toBeVisible();
    await expect(lecturas(page).first()).toContainText(motivo);
    await expect(page.locator('main').getByText('Nombres que acepta este libro:'), motivo).toHaveCount(muestra ? 1 : 0);
    await boton(page, 'Volver a asociar columnas').click();
    await boton(page, 'Volver y cambiar el archivo').click();
  }
});

test('220 · La plantilla de un libro que arranca más adelante usa la fecha de inicio y no se guarda en caché', async ({ page }) => {
  const { libro } = await preparar(page, undefined, '2099-03-01');
  await page.goto(`/importar/planilla?libro=${libro}`);
  const respuesta = await page.request.get(`/importar/planilla/plantilla?libro=${libro}`);
  expect(respuesta.headers()['cache-control']).toContain('private, no-store');
  await subir(page, archivoCsv(await respuesta.text(), 'plantilla-movimientos.csv'));
  await asociar(page, ['Fecha', 'Motivo', 'Importe', 'Cuenta o medio de pago']);
  await verPrevia(page);
  await expect(page.getByText('4 listas · 0 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
  await expect(lecturas(page).first()).toContainText('01/03/2099');
});
