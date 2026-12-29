// #468 · Pantalla de cuentas de compras y gastos. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });
type Cuenta = { id: string; codigo: string; nombre: string };

async function pedir(page: Page, token: string, ruta: string, data: object, estado = 200, metodo: 'post' | 'patch' = 'post') {
  const r = await page.request[metodo](ruta, { headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data });
  expect(r.status(), ruta + ' ' + await r.text()).toBe(estado);
  return r.json();
}

async function preparar(page: Page) {
  await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const op = (operacion: string, datos: object, estado = 200) => pedir(page, token, '/app/operaciones/' + operacion, datos, estado);
  await op('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await op('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await op('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await op('guardar_estructura', { sujeto_id: sujeto, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await op('guardar_mapa_cobro', { libro_id: libro });
  await op('guardar_stock_inicial', { libro_id: libro, modo: 'total', total_centavos: '40000000' });
  // Empieza este mes: con un mes anterior sin contar no se puede pasar stock (#508).
  const mes = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).slice(0, 7);
  await op('abrir_libro', { libro_id: libro, fecha_arranque: `${mes}-01`, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '10000000' }] });
  const cuentas = async () => await (await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers: { Authorization: 'Bearer ' + token } })).json() as Cuenta[];
  await page.goto(`/plan-de-cuentas?libro=${libro}`);
  return { token, op, sujeto, libro, cuentas };
}

const boton = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const titulo = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeFocused();
const fila = (page: Page, nombre: string) => boton(page, new RegExp(`^Ver detalle de [\\d.]+ ${nombre}$`));
const saldo = (page: Page, texto: string) => expect(page.locator('.plan-dl')).toContainText(new RegExp(`Saldo de hoy\\$\\s*${texto}`));

// La pantalla entra en computadora y en celular, en claro y en oscuro; vuelve a la medida en que estaba.
async function mirar(page: Page, nombre: string) {
  const antes = page.viewportSize()!;
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const tema of ['dark', 'light']) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} ${width} ${tema}`).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `.cache/468/${nombre}-${width}-${tema}.png`, fullPage: true });
    }
  }
  await page.setViewportSize(antes);
}

async function datos(page: Page, tipo: RegExp, nombre: string) {
  await boton(page, 'Agregar cuenta de compras o gastos').click();
  await titulo(page, '¿Qué estás pagando?');
  await page.getByRole('radio', { name: tipo }).check();
  await boton(page, 'Seguir').click();
  await page.getByRole('textbox').first().fill(nombre);
}

for (const [ancho, alto] of [[1280, 900], [390, 844]]) {
  test(`Cuentas de compras · Hielo, Fumigación, nombre repetido y rechazos a ${ancho} px`, async ({ page }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: ancho, height: alto });
    const { cuentas } = await preparar(page);
    const alInicio = (await cuentas()).length;
    await expect(fila(page, 'Mercaderías e insumos')).toContainText('Stock');
    await expect(boton(page, /^Ver detalle de 5\.3\.08 /)).toContainText('Sin clasificar');
    await mirar(page, '01-plan');

    // Paso 1 con teclado: sin elegir avisa y lleva el foco; Espacio y flechas eligen.
    await boton(page, 'Agregar cuenta de compras o gastos').press('Enter');
    await titulo(page, '¿Qué estás pagando?');
    await expect(page.getByRole('radio')).toHaveCount(6);
    await expect(page.getByRole('note').first()).toContainText(/Comisiones de apps: 5\.3\.05 .*Gastos del banco: 5\.3\.06 /);
    await boton(page, 'Seguir').press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Elegí una opción.' })).toBeVisible();
    const mercaderia = page.getByRole('radio', { name: /Mercadería e insumos/ });
    await expect(mercaderia).toBeFocused();
    await mercaderia.press('Space');
    await mirar(page, '02-que-pagas');
    await mercaderia.press('Enter');

    // Paso 2: vacío no es cero y lo que nunca se cargó no crea nada.
    await titulo(page, 'Mercadería e insumos');
    await page.getByLabel('¿Qué comprás?').fill('Hielo');
    await page.getByRole('radio', { name: /^Sí, a fin de mes/ }).check();
    await page.getByRole('radio', { name: /nunca se cargó/ }).check();
    await expect(page.getByRole('alert').filter({ hasText: 'Esto todavía no se puede hacer desde acá.' })).toBeVisible();
    await expect(boton(page, 'Ver resumen')).toBeDisabled();
    await page.getByRole('radio', { name: /^Había, y está en Mercaderías e insumos/ }).check();
    const monto = page.getByLabel('¿Cuánto valía, en pesos?');
    await expect(monto).toHaveAccessibleDescription(/^Hoy Mercaderías e insumos tiene/);
    for (const sinImporte of ['', '$', ' $ ']) {
      await monto.fill(sinImporte);
      await expect(monto).not.toHaveAttribute('aria-invalid');
      await boton(page, 'Ver resumen').click();
      await expect(monto).toBeFocused();
      await expect(monto).toHaveAttribute('aria-invalid', 'true');
      await expect(monto).toHaveAccessibleDescription(/^Escribí cuánto valía\. .*Hoy Mercaderías e insumos tiene/);
    }

    // El servidor rechaza un monto mayor al que había: no crea nada y conserva lo escrito.
    await monto.fill('500.000,00');
    await boton(page, 'Ver resumen').click();
    await boton(page, 'Crear las dos cuentas').click();
    await expect(page.getByRole('alert').filter({ hasText: 'No puede ser más que lo que había' })).toBeVisible();
    await expect(monto).toHaveValue('500.000,00');
    await expect(page.getByLabel('¿Qué comprás?')).toHaveValue('Hielo');
    expect(await cuentas()).toHaveLength(alInicio);
    await monto.fill('10.000,00');
    await mirar(page, '03-hielo');
    await boton(page, 'Ver resumen').click();

    // Pasos 3 y plan: resumen, doble clic y una sola creación.
    await titulo(page, 'Revisá antes de crear');
    await expect(page.locator('.plan-compra-par li strong')).toHaveText(['Compras - Hielo', 'Stock - Hielo']);
    await expect(page.locator('.plan-compra-resumen')).toContainText(/Pasamos \$\s*10\.000,00 de Mercaderías e insumos/);
    await mirar(page, '05-resumen');
    await boton(page, 'Crear las dos cuentas').dblclick();
    await expect(page.locator('#plan-creadas')).toContainText(/Se crearon .*Compras - Hielo y .*Stock - Hielo/);
    await expect(page.locator('#plan-creadas')).toBeFocused();
    expect((await cuentas()).filter((c) => c.nombre.endsWith('- Hielo'))).toHaveLength(2);
    await expect(fila(page, 'Compras - Hielo')).toContainText(/Nueva.*Mercadería e insumos.*Lleva stock/);
    await mirar(page, '07-creada');
    await fila(page, 'Compras - Hielo').click();
    await expect(page.locator('.plan-dl')).toContainText(/Lleva stockSí.*Trabaja junto con[\d.]+ Stock - Hielo/);
    await mirar(page, '17-detalle');
    await boton(page, '← Volver al plan de cuentas').click();
    await fila(page, 'Mercaderías e insumos').click();
    await saldo(page, '390\\.000,00');
    await boton(page, '← Volver al plan de cuentas').click();

    // Mercadería sin stock: el resumen anuncia una sola cuenta y nace solo esa.
    await datos(page, /^Mercadería e insumos/, 'Café en grano');
    await page.getByRole('radio', { name: /^No, se usa enseguida/ }).check();
    await boton(page, 'Ver resumen').click();
    await expect(page.locator('.plan-compra-par li strong')).toHaveText(['Compras - Café en grano']);
    await expect(page.locator('.plan-compra-resumen')).toContainText('Toda la compra va al costo del mes de su fecha.');
    await boton(page, 'Crear cuenta').click();
    await expect(page.locator('#plan-creadas')).toContainText(/Se creó .*Compras - Café en grano\./);
    expect((await cuentas()).filter((c) => c.nombre.includes('Café en grano'))).toHaveLength(1);

    // Un gasto no pregunta por stock y crea una sola cuenta; el nombre repetido avisa en el campo.
    for (const nombre of ['Fumigación', 'fumigación']) {
      await datos(page, /^Administrativo/, nombre);
      await expect(page.getByRole('radio')).toHaveCount(0);
      await boton(page, 'Ver resumen').click();
      await expect(page.locator('.plan-compra-par li')).toHaveCount(1);
      await boton(page, 'Crear cuenta').click();
      if (nombre === 'Fumigación') await expect(page.locator('#plan-creadas')).toContainText(/Se creó .*Fumigación\./);
    }
    const repetido = page.getByLabel('Nombre de la cuenta');
    await expect(repetido).toBeFocused();
    await expect(repetido).toHaveValue('fumigación');
    await expect(page.getByRole('alert').filter({ hasText: 'Ya tenés una cuenta con ese nombre' })).toBeVisible();
    await mirar(page, '12-repetido');
    expect(await cuentas()).toHaveLength(alInicio + 4);
  });
}

test('Cuentas de compras · cuentas que ya existen, mes cerrado y solo lectura', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, op, sujeto, libro, cuentas } = await preparar(page);
  await op('crear_cuenta_compra', { libro_id: libro, nombre: 'Café en grano', tipo_gasto: 'mercaderia', lleva_stock: false });
  const flete = await op('crear_cuenta_compra', { libro_id: libro, nombre: 'Flete inventado', tipo_gasto: 'administrativo' }) as Cuenta;
  await page.reload();

  // Otro tipo de pago no mueve la cuenta: mismo código y mismo renglón del Resultado.
  await fila(page, 'Flete inventado').click();
  const renglon = page.locator('.plan-dl > div').filter({ hasText: 'Resultado' });
  const antes = await renglon.allTextContents();
  await boton(page, 'Elegir qué se paga').click();
  await expect(page.getByRole('note')).toContainText('No cambia dónde aparece en el Resultado.');
  await page.getByRole('radio', { name: /^Comercial/ }).check();
  await mirar(page, '11-clasificar');
  await boton(page, 'Guardar').click();
  await expect(page.locator('.plan-dl')).toContainText('Qué se pagaComercial');
  expect(await renglon.allTextContents()).toEqual(antes);
  expect((await cuentas()).find((c) => c.id === flete.id)?.codigo).toBe(flete.codigo);
  await boton(page, '← Volver al plan de cuentas').click();

  // Una cuenta propia y la 5.1.02 del plan base empiezan a llevar stock.
  for (const [cuenta, valor, stock] of [['Compras - Café en grano', '20.000,00', 'Stock - Café en grano'], ['Descartables y envases', '0', 'Stock - Descartables y envases']]) {
    await fila(page, cuenta).click();
    await boton(page, 'Empezar a llevar stock').click();
    await page.getByRole('radio', { name: /nunca se cargó/ }).check();
    await expect(boton(page, 'Empezar a llevar stock')).toBeDisabled();
    await page.getByRole('radio', { name: /^Había, y está en/ }).check();
    await page.getByLabel('¿Cuánto valía, en pesos?').fill(valor);
    if (valor !== '0') await mirar(page, '15-pasar');
    await boton(page, 'Empezar a llevar stock').click();
    await expect(page.locator('.plan-dl')).toContainText(new RegExp(`Trabaja junto con[\\d.]+ ${stock}`));
    await boton(page, '← Volver al plan de cuentas').click();
  }
  await fila(page, 'Mercaderías e insumos').click();
  await saldo(page, '380\\.000,00');
  await boton(page, '← Volver al plan de cuentas').click();

  // Con el mes cerrado el servidor frena, lo dice claro y no crea nada.
  const total = (await cuentas()).length;
  await conPostgres(async (bd) => {
    await bd`alter table public.periodos disable trigger user`;
    await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
      select ${libro}, date_trunc('month', now() at time zone 'America/Argentina/Buenos_Aires')::date, 'ok', usuario_id, 'persona', 'app',
        usuario_id, 'Titular Ejemplo', now() from public.membresias where sujeto_id = ${sujeto} and rol = 'dueño'`;
    await bd`alter table public.periodos enable trigger user`;
  });
  await datos(page, /^Mercadería e insumos/, 'Azúcar');
  await page.getByRole('radio', { name: /^Sí, a fin de mes/ }).check();
  await page.getByRole('radio', { name: /^Había, y está en/ }).check();
  await page.getByLabel('¿Cuánto valía, en pesos?').fill('100,00');
  await boton(page, 'Ver resumen').click();
  await boton(page, 'Crear las dos cuentas').click();
  await expect(page.getByRole('alert').filter({ hasText: /cerrado/ })).toBeFocused();
  await expect(page.getByLabel('¿Qué comprás?')).toHaveValue('Azúcar');
  expect(await cuentas()).toHaveLength(total);

  // Solo lectura: ve qué se paga con cada cuenta, no ve acciones y el servidor rechaza igual.
  const lector = await cuentaInventada('Lector Inventado');
  const { id: invitacion } = await pedir(page, token, `/api/v1/sujetos/${sujeto}/invitaciones`, { correo: lector.email }, 201) as { id: string };
  const contexto = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', locale: 'es-AR' });
  try {
    const lectura = await contexto.newPage();
    await entrarConUsuario(lectura, lector);
    const suyo = await tokenDePrueba(lectura);
    await pedir(lectura, suyo, '/api/v1/invitaciones', { invitacion_id: invitacion }, 201);
    const { sub } = JSON.parse(Buffer.from(suyo.split('.')[1], 'base64url').toString()) as { sub: string };
    await pedir(page, token, `/api/v1/sujetos/${sujeto}/permisos`, { usuario_id: sub, permisos: ['ver'] }, 200, 'patch');
    await lectura.goto(`/plan-de-cuentas?libro=${libro}`);
    const acciones = lectura.locator('.contenido').getByRole('button', { name: /Agregar|Empezar a llevar|Elegir qué/ });
    await expect(fila(lectura, 'Compras - Café en grano')).toContainText('Lleva stock');
    await expect(acciones).toHaveCount(0);
    await mirar(lectura, '18-solo-lectura');
    await fila(lectura, 'Flete inventado').click();
    await expect(lectura.locator('.plan-dl')).toContainText('Qué se pagaComercial');
    await expect(acciones).toHaveCount(0);
    await pedir(lectura, suyo, '/app/operaciones/crear_cuenta_compra', { libro_id: libro, nombre: 'Prohibida', tipo_gasto: 'comercial' }, 403);
    const otros = (await cuentas()).find((c) => c.nombre === 'Otros costos de venta')!;
    await pedir(lectura, suyo, '/app/operaciones/llevar_stock_cuenta', { libro_id: libro, cuenta_id: otros.id, stock_inicial: '0' }, 403);
    await pedir(lectura, suyo, '/app/operaciones/asignar_tipo_gasto', { libro_id: libro, cuenta_id: flete.id, tipo_gasto: 'comercial' }, 403);
  } finally {
    await contexto.close();
  }
});
