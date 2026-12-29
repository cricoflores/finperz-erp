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

// El mes en curso o uno anterior, en formato AAAA-MM.
function mesHace(cuantos: number) {
  const [anio, mes] = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).split('-').map(Number);
  return new Date(Date.UTC(anio, mes - 1 - cuantos, 1)).toISOString().slice(0, 7);
}
const nombreDe = (mes: string) => new Date(`${mes}-15T12:00Z`).toLocaleDateString('es-AR', { month: 'long', timeZone: 'UTC' });

async function preparar(page: Page, mesesAntes = 0, stock = '40000000') {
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
  await op('guardar_stock_inicial', { libro_id: libro, modo: 'total', total_centavos: stock });
  // Si empieza este mes hay uno solo abierto: con un mes anterior sin contar no se puede pasar stock (#508).
  await op('abrir_libro', { libro_id: libro, fecha_arranque: `${mesHace(mesesAntes)}-01`, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '10000000' }] });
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

const cerrarEsteMes = (sujeto: string, libro: string) => conPostgres(async (bd) => {
  await bd`alter table public.periodos disable trigger user`;
  await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
    aprobado_por, nombre_aprobador, aprobado_en)
    select ${libro}, date_trunc('month', now() at time zone 'America/Argentina/Buenos_Aires')::date, 'ok', usuario_id, 'persona', 'app',
      usuario_id, 'Titular Ejemplo', now() from public.membresias where sujeto_id = ${sujeto} and rol = 'dueño'`;
  await bd`alter table public.periodos enable trigger user`;
});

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
    await expect(monto).toHaveAccessibleDescription(/^Desde [a-z]+ podés pasar hasta .* de Mercaderías e insumos\. El total no cambia\.$/);
    for (const sinImporte of ['', '$', ' $ ']) {
      await monto.fill(sinImporte);
      await expect(monto).not.toHaveAttribute('aria-invalid');
      await boton(page, 'Ver resumen').click();
      await expect(monto).toBeFocused();
      await expect(monto).toHaveAttribute('aria-invalid', 'true');
      await expect(monto).toHaveAccessibleDescription(/^Escribí cuánto valía\. .*Desde [a-z]+ podés pasar hasta/);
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
  await cerrarEsteMes(sujeto, libro);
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

// Tres meses abiertos. Mercaderías: 400.000 al arrancar, 450.000 al empezar el mes siguiente, 500.000 hoy. Café en grano, sin stock: 300.000 el primer mes.
async function prepararMeses(page: Page) {
  const todo = await preparar(page, 2);
  const { op, libro, cuentas } = todo;
  const cafe = await op('crear_cuenta_compra', { libro_id: libro, nombre: 'Café en grano', tipo_gasto: 'mercaderia', lleva_stock: false }) as Cuenta;
  const lista = await cuentas();
  const [stock, capital] = ['1.1.06.01', '3.1.02.01'].map((codigo) => lista.find((c) => c.codigo === codigo)!.id);
  const [m0, m1, m2] = [2, 1, 0].map(mesHace);
  for (const [mes, cuenta, importe] of [[m0, stock, '50000'], [m1, stock, '50000'], [m0, cafe.id, '300000']]) {
    await op('registrar_asiento', { libro_id: libro, fecha: `${mes}-10`, tipo: 'manual', motivo: 'Movimiento inventado', renglones: [{ cuenta_id: cuenta, debe: importe }, { cuenta_id: capital, haber: importe }] });
  }
  await page.reload();
  return { ...todo, cafe: cafe.id, m0, m1, m2, n0: nombreDe(m0), n1: nombreDe(m1), n2: nombreDe(m2) };
}
const mesDe = (page: Page, nombre: string) => page.getByRole('group', { name: '¿Desde qué mes contamos el stock?' }).getByRole('radio', { name: new RegExp(`^${nombre} `, 'i') });
const mesGuardado = (libro: string, nombre: string) => conPostgres(async (bd) => (await bd`select to_char(p.mes_inicio, 'YYYY-MM') as mes
  from public.pares_stock p join public.cuentas c on c.id = p.cuenta_compras_id where p.libro_id = ${libro} and c.nombre = ${nombre}`)[0]?.mes);

// Cuenta lo que quedó en un mes, desde la pantalla de fin de mes.
async function contarMercaderias(page: Page, libro: string, mes: string, importe: string) {
  await page.goto(`/cierre/stock?libro=${libro}&mes=${mes}`);
  await page.getByLabel('Cuánto vale lo que quedó de Mercaderías e insumos').fill(importe);
  await boton(page, 'Calcular el costo').click();
  await boton(page, 'Guardar stock y costo').click();
  await titulo(page, 'Stock guardado');
}

test('508 · Cervezas desde el mes más viejo sin cerrar, con teclado', async ({ page }) => {
  test.setTimeout(150_000);
  const { libro, m0, n0, n1, n2 } = await prepararMeses(page);
  await datos(page, /^Mercadería e insumos/, 'Cervezas');
  await page.getByRole('radio', { name: /^Sí, a fin de mes/ }).check();
  await expect(page.getByRole('group', { name: '¿Desde qué mes contamos el stock?' }).getByRole('radio')).toHaveCount(3);
  await expect(mesDe(page, n0)).toBeChecked();
  const habia = page.getByRole('radio', { name: /^Había, y está en/ });
  const monto = page.getByLabel('¿Cuánto valía, en pesos?');
  await habia.check();
  await expect(monto, 'El disponible es el del mes elegido, no el de hoy.').toHaveAccessibleDescription(new RegExp(`^Desde ${n0} podés pasar hasta \\$\\s*400\\.000,00 de Mercaderías e insumos\\. El total no cambia\\.$`));
  await monto.fill('10.000,00');
  await mirar(page, '508-19-mes');

  // Con las flechas cambia de mes y lo que había se responde de nuevo.
  await mesDe(page, n0).press('ArrowDown');
  await expect(mesDe(page, n1)).toBeChecked();
  await expect(mesDe(page, n1)).toBeFocused();
  await expect(habia).not.toBeChecked();
  await expect(monto).toHaveCount(0);
  await expect(page.getByRole('group', { name: `¿Cuánto había al empezar ${n1}?` })).toHaveAccessibleDescription(
    `Si te quedaba algo de las compras de ${n0}, elegí ${n0}: se descuenta cuando contás.`);
  await mesDe(page, n1).press('ArrowDown');
  await expect(mesDe(page, n2)).toBeChecked();
  await mesDe(page, n2).press('ArrowUp');
  await mesDe(page, n1).press('ArrowUp');
  await habia.press('Space');
  await expect(monto).toHaveValue('');
  await monto.fill('10.000,00');
  await monto.press('Enter');
  await expect(page.locator('.plan-compra-resumen')).toContainText(`Contamos el stock desde ${n0} ${m0.slice(0, 4)}. A fin de cada mes`);
  await expect(page.locator('.plan-compra-resumen')).toContainText(`Es lo que había al empezar ${n0}`);
  await mirar(page, '508-20-resumen');
  await boton(page, 'Crear las dos cuentas').press('Enter');
  await expect(page.locator('#plan-creadas')).toContainText('Compras - Cervezas');
  expect(await mesGuardado(libro, 'Compras - Cervezas')).toBe(m0);
});

test('508 · Empezar a llevar stock: compras anteriores, regla 1 y mes anterior sin contar', async ({ page }) => {
  test.setTimeout(150_000);
  const { libro, m0, m1, n0, n1, n2 } = await prepararMeses(page);
  const empezar = async (cuenta: string) => {
    await page.goto(`/plan-de-cuentas?libro=${libro}`);
    await fila(page, cuenta).click();
    await boton(page, 'Empezar a llevar stock').click();
  };
  const habia = page.getByRole('radio', { name: /^Había, y está en/ });
  const compras = page.getByRole('status').filter({ hasText: 'quedan enteras como costo.' });
  const freno = page.getByRole('alert').filter({ hasText: `Para pasar stock desde ${n1}, primero contá el stock de ${n0}. O elegí ${n0}.` });
  await empezar('Compras - Café en grano');
  await expect(mesDe(page, n0)).toBeChecked();
  await expect(compras).toHaveCount(0);
  await expect(page.getByText('Si te quedaba algo de las compras')).toHaveCount(0);
  await mesDe(page, n1).check();
  await expect(compras, 'Avisa qué compras anteriores quedan como costo.').toContainText(new RegExp(`Las compras de ${n0} .*En ${n0} cargaste \\$\\s*300\\.000,00 de Café en grano\\. .*elegí ${n0}\\.`));
  await expect(page.getByText(`Si te quedaba algo de las compras de ${n0}, elegí ${n0}: se descuenta cuando contás.`)).toBeVisible();
  await mirar(page, '508-21-compras');
  await habia.check();
  await expect(freno, 'Sin contar el mes anterior no se pasa stock.').toBeVisible();
  await expect(boton(page, 'Empezar a llevar stock')).toBeDisabled();
  await mirar(page, '508-22-freno');
  // Con tres meses sin contar, el anterior también está frenado: la salida es el más viejo.
  await mesDe(page, n2).check();
  await habia.check();
  await expect(page.getByRole('alert').filter({ hasText: 'Para pasar stock desde' }), 'Ofrece el mes abierto más viejo, que nunca se frena.')
    .toHaveText(`Para pasar stock desde ${n2}, primero contá el stock de ${n1}. O elegí ${n0}.`);
  await mesDe(page, n1).check();
  // Sin nada que pasar no hay freno: el mes anterior puede seguir sin contar.
  await page.getByRole('radio', { name: /^No había nada/ }).check();
  await expect(freno).toHaveCount(0);
  await boton(page, 'Empezar a llevar stock').click();
  await expect(page.locator('.plan-dl')).toContainText(/Trabaja junto con[\d.]+ Stock - Café en grano/);
  expect(await mesGuardado(libro, 'Compras - Café en grano'), 'Se guarda el mes elegido.').toBe(m1);

  // Contado el mes anterior, el freno se levanta y ese mes avisa que ya tiene conteo.
  await contarMercaderias(page, libro, m0, '450.000,00');
  await empezar('Descartables y envases');
  await expect(page.getByText(`Ya contaste el stock de ${n0}. Si esto lo cambia, te vamos a pedir que lo revises.`)).toBeVisible();
  await mesDe(page, n1).check();
  await habia.check();
  await expect(freno).toHaveCount(0);
  await page.getByLabel('¿Cuánto valía, en pesos?').fill('20.000,00');
  await boton(page, 'Empezar a llevar stock').click();
  await expect(page.locator('.plan-dl')).toContainText(/Trabaja junto con[\d.]+ Stock - Descartables y envases/);
  expect(await mesGuardado(libro, 'Descartables y envases')).toBe(m1);
});

test('508 · Con un pase posterior, la ayuda dice cuánto se puede pasar y no cuánto había', async ({ page }) => {
  test.setTimeout(150_000);
  const { op, libro } = await preparar(page, 2, '20000000');
  const [m0, m1, m2] = [2, 1, 0].map(mesHace);
  await contarMercaderias(page, libro, m0, '200.000,00');
  await contarMercaderias(page, libro, m1, '200.000,00');
  await op('crear_cuenta_compra', { libro_id: libro, nombre: 'Cervezas', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '15000000', mes_inicio: m2 });
  await page.goto(`/plan-de-cuentas?libro=${libro}`);
  await datos(page, /^Mercadería e insumos/, 'Gaseosas');
  await page.getByRole('radio', { name: /^Sí, a fin de mes/ }).check();
  await expect(mesDe(page, nombreDe(m0))).toBeChecked();
  await page.getByRole('radio', { name: /^Había, y está en/ }).check();
  await expect(page.getByLabel('¿Cuánto valía, en pesos?')).toHaveAccessibleDescription(
    new RegExp(`^Desde ${nombreDe(m0)} podés pasar hasta \\$\\s*50\\.000,00 de Mercaderías e insumos\\. El total no cambia\\.$`));
});

test('508 · Base sin actualizar, un solo mes abierto y ninguno', async ({ page }) => {
  test.setTimeout(150_000);
  const { sujeto, libro } = await preparar(page);
  const abrir = async (nombre: string) => {
    expect((await page.goto(`/plan-de-cuentas?libro=${libro}`))?.status()).toBe(200);
    await datos(page, /^Mercadería e insumos/, nombre);
    await page.getByRole('radio', { name: /^Sí, a fin de mes/ }).check();
  };
  const elegirMes = page.getByRole('group', { name: '¿Desde qué mes contamos el stock?' });
  await conPostgres((bd) => bd`alter function public.consultar_inicio_stock(uuid) rename to consultar_inicio_stock_ausente`);
  try {
    await abrir('Hielo');
    await expect(elegirMes).toHaveCount(0);
    await page.getByRole('radio', { name: /^Había, y está en/ }).check();
    await expect(page.getByLabel('¿Cuánto valía, en pesos?')).toHaveAccessibleDescription(/^Hoy Mercaderías e insumos tiene/);
    await page.getByRole('radio', { name: /^No había nada/ }).check();
    await boton(page, 'Ver resumen').click();
    await boton(page, 'Crear las dos cuentas').click();
    await expect(page.locator('#plan-creadas')).toContainText('Compras - Hielo');
  } finally {
    await conPostgres((bd) => bd`alter function public.consultar_inicio_stock_ausente(uuid) rename to consultar_inicio_stock`);
  }
  await abrir('Leche');
  await expect(elegirMes).toHaveCount(0);
  await expect(page.getByText(`Contamos el stock desde ${nombreDe(mesHace(0))} ${mesHace(0).slice(0, 4)}.`)).toBeVisible();
  await cerrarEsteMes(sujeto, libro);
  await abrir('Leche');
  await expect(page.getByRole('alert').filter({ hasText: 'No hay ningún mes abierto.' })).toBeVisible();
  await expect(boton(page, 'Ver resumen')).toBeDisabled();
});
