// #485 · Pantalla del conteo de stock de fin de mes. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });
type Cuenta = { id: string; codigo: string; nombre: string };
const centavos = (n: number) => String(n * 100);

async function pedir(page: Page, token: string, ruta: string, data: object, estado = 200, metodo: 'post' | 'patch' = 'post') {
  const r = await page.request[metodo](ruta, { headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data });
  expect(r.status(), ruta + ' ' + await r.text()).toBe(estado);
  return r.json();
}

// Noviembre con tres cuentas con stock. Mercaderías: 390.000 + 1.200.000. Leche: 0 + 80.000. Hielo: 10.000 + 50.000.
async function preparar(page: Page) {
  const { generador } = await completarIngreso(page, 'Titular Ejemplo');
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
  await op('guardar_stock_inicial', { libro_id: libro, modo: 'total', total_centavos: centavos(400_000) });
  await op('abrir_libro', { libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: centavos(100_000) }] });
  const par = async (nombre: string) => await op('crear_cuenta_compra', { libro_id: libro, nombre, tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' }) as { id: string; cuenta_stock: { id: string } };
  const leche = await par('Leche');
  const hielo = await par('Hielo');
  // Un par nace en el mes en que se crea: para contar noviembre, estos dos existían desde el arranque.
  await sql(`update public.pares_stock set creado_en = '2026-11-01 12:00-03', mes_inicio = '2026-11-01' where libro_id = '${libro}'`);
  const cuentas = await (await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers: { Authorization: 'Bearer ' + token } })).json() as Cuenta[];
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  const [compras, stock, capital] = ['5.1.01', '1.1.06.01', '3.1.02.01'].map(cuenta);
  const asentar = (fecha: string, debe: string, haber: string, importe: number, motivo: string) => op('registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo, renglones: [{ cuenta_id: debe, debe: String(importe) }, { cuenta_id: haber, haber: String(importe) }],
  });
  await asentar('2026-11-01', hielo.cuenta_stock.id, stock, 10_000, 'Lo que había de hielo');
  await asentar('2026-11-10', compras, capital, 1_200_000, 'Compra de mercadería');
  await asentar('2026-11-11', leche.id, capital, 80_000, 'Compra de leche');
  await asentar('2026-11-12', hielo.id, capital, 50_000, 'Compra de hielo');
  return { token, op, sujeto, libro, generador, asentar, capital, compras, leche: leche.id, hielo: hielo.id };
}

// Prepara situaciones que la app no deja armar desde afuera (fechas viejas, cuentas ya desactivadas).
const sql = (texto: string) => conPostgres((bd) => bd.begin(async (tx) => {
  await tx.unsafe('set local session_replication_role = replica');
  await tx.unsafe(texto);
}));
const contar = (libro: string, donde: string) => conPostgres(async (bd) =>
  Number((await bd.unsafe(`select count(*) as n from public.${donde} and libro_id = '${libro}'`))[0].n));

// Rompe el control de stock de un solo libro y siempre lo deja como estaba.
async function conFallaDeStock(libro: string, hacer: () => Promise<void>) {
  const firma = 'finperz_privado.control_cierre_fudo(uuid,date,text)';
  const [{ original }] = await conPostgres((bd) => bd.unsafe(`select pg_get_functiondef('${firma}'::regprocedure) as original`)) as unknown as { original: string }[];
  const roto = original.replace(/\bbegin\b/i, `begin if p_control = 'stock' and p_libro = '${libro}' then raise division_by_zero; end if;`);
  expect(roto).not.toBe(original);
  try {
    await conPostgres((bd) => bd.unsafe(roto));
    await hacer();
  } finally {
    await conPostgres((bd) => bd.unsafe(original));
  }
}

const boton = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const titulo = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const quedo = (page: Page, nombre: string) => page.getByLabel(`Cuánto vale lo que quedó de ${nombre}`, { exact: true });
const costos = (page: Page) => page.getByRole('table', { name: 'Costo por cuenta, en pesos' });
const irAContar = (page: Page, libro: string, mes = '2026-11') => page.goto(`/cierre/stock?libro=${libro}&mes=${mes}`);
async function cargar(page: Page, mercaderias: string, leche: string, hielo: string) {
  await quedo(page, 'Mercaderías e insumos').fill(mercaderias);
  await quedo(page, 'Leche').fill(leche);
  await quedo(page, 'Hielo').fill(hielo);
}

// Entra en computadora y en celular, en claro y en oscuro; vuelve a la medida en que estaba.
async function mirar(page: Page, nombre: string) {
  const antes = page.viewportSize()!;
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const tema of ['dark', 'light']) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} ${width} ${tema}`).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `.cache/485/${nombre}-${width}-${tema}.png`, fullPage: true, animations: 'disabled' });
    }
  }
  await page.setViewportSize(antes);
}

for (const [ancho, alto] of [[1280, 900], [390, 844]]) {
  test(`Conteo de stock · cargar, ver el costo, guardar y corregir a ${ancho} px`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: ancho, height: alto });
    const { libro, sujeto } = await preparar(page);

    // Tres caminos llevan a la pantalla.
    await page.goto(`/?sujeto=${sujeto}&mes=2026-11`);
    const cierre = page.locator('[data-bloque="c_cierre"]');
    await expect(cierre.getByRole('listitem').filter({ hasText: 'Stock por contar' })).toContainText('3');
    await expect(cierre).toContainText('Hasta que cuentes el stock, el costo de las cuentas que faltan es solo lo que compraste.');
    await mirar(page, '01-inicio');
    await cierre.getByRole('link', { name: 'Cargar stock de fin de mes' }).click();
    await expect(page).toHaveURL(new RegExp(`/cierre/stock\\?libro=${libro}&mes=2026-11$`));
    await titulo(page, 'Stock de fin de mes');
    await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
    await page.getByRole('link', { name: 'Stock de fin de mes', exact: true }).click();
    await titulo(page, 'Stock de fin de mes');
    await page.goto(`/plan-de-cuentas?libro=${libro}`);
    await expect(page.locator('body')).not.toContainText('El conteo de fin de mes todavía no está');
    await boton(page, /^Ver detalle de [\d.]+ Compras - Leche$/).click();
    await page.getByRole('link', { name: 'Ver stock de fin de mes' }).click();
    await titulo(page, 'Stock de fin de mes');
    await page.getByLabel('Mes', { exact: true }).fill('2026-11');
    await boton(page, 'Ver mes').click();
    await expect(page.getByText('Falta contar el stock de 3 cuentas.')).toBeVisible();

    // Vacío o solo «$» no es cero: marca cada campo, lleva el foco y no guarda nada.
    const filas = page.getByRole('table', { name: /^Stock de fin de mes por cuenta/ }).locator('tbody');
    await expect(filas.filter({ hasText: 'Mercaderías' })).toContainText(/Todo lo que no tiene cuenta propia.*390\.000,00.*1\.200\.000,00/);
    await expect(filas.filter({ hasText: 'Hielo' })).toContainText(/10\.000,00.*50\.000,00/);
    await expect(page.getByText('«Compraste» es neto: ya tiene descontado lo que devolviste.', { exact: true })).toBeVisible();
    await mirar(page, '02-carga');
    for (const vacio of ['', '$']) {
      await cargar(page, '350.000,00', vacio, '5.000,00');
      await boton(page, 'Calcular el costo').click();
      await expect(quedo(page, 'Leche'), 'Un casillero vacío no cuenta como cero.').toHaveAccessibleDescription('Falta este dato. Si no quedó nada, escribí 0.', { timeout: 5_000 });
      await expect(quedo(page, 'Leche')).toBeFocused();
      await expect(quedo(page, 'Leche')).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('alert').filter({ hasText: 'Hay un dato para revisar.' })).toContainText('Todavía no se guardó nada.');
    }
    await quedo(page, 'Leche').fill('-5');
    await boton(page, 'Calcular el costo').click();
    await expect(quedo(page, 'Leche')).toHaveAccessibleDescription('Escribilo en pesos. Ej. 5.000,00.');
    // Más de lo que había y se compró: tampoco pasa.
    await cargar(page, '350.000,00', '', '75.000,00');
    await boton(page, 'Calcular el costo').press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Hay 2 datos para revisar.' })).toBeVisible();
    await expect(quedo(page, 'Hielo')).toHaveAccessibleDescription(/^Revisá el conteo o faltan compras\. .*60\.000,00: no puede quedar más que eso\.$/);
    await mirar(page, '03-errores');
    expect(await contar(libro, 'conteos_stock where true')).toBe(0);

    // Vista previa: solo calcula. Al volver con «Corregir» sigue lo escrito.
    await cargar(page, '350.000,00', '10.000,00', '5.000,00');
    await boton(page, 'Calcular el costo').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Costo del mes', exact: true })).toBeFocused();
    await expect(costos(page).getByRole('row', { name: /^Mercaderías/ })).toContainText('1.240.000,00');
    await expect(costos(page).getByRole('row', { name: /^Leche/ })).toContainText('70.000,00');
    await expect(costos(page).getByRole('row', { name: /^Hielo/ })).toContainText('55.000,00');
    await expect(costos(page).getByRole('row', { name: /^Total/ })).toContainText(/400\.000,00.*1\.330\.000,00.*365\.000,00.*1\.365\.000,00/);
    await expect(page.getByRole('region', { name: 'Qué cambia al guardar' })).toContainText(/Mercaderías e insumos: quedó \$\s*40\.000,00 menos que al empezar\. El costo sube eso\..*Leche: quedó \$\s*10\.000,00 más que al empezar\. El costo baja eso\./);
    await mirar(page, '04-previa');
    await boton(page, 'Corregir').click();
    await expect(quedo(page, 'Leche')).toHaveValue('10.000,00');
    expect(await contar(libro, 'conteos_stock where true')).toBe(0);
    await boton(page, 'Calcular el costo').click();

    // Doble clic: un solo conteo y un solo ajuste por cuenta.
    await boton(page, 'Guardar stock y costo').dblclick();
    await expect(page.getByRole('heading', { level: 1, name: 'Stock guardado', exact: true })).toBeFocused();
    await expect(page.getByText('Lo que quedó pasa a ser lo que hay al empezar diciembre.')).toBeVisible();
    expect(await contar(libro, 'conteos_stock where true')).toBe(3);
    expect(await contar(libro, "asientos where tipo = 'ajuste_stock'")).toBe(3);
    await mirar(page, '05-guardado');
    await page.reload();
    await titulo(page, 'Stock guardado');
    await expect(costos(page).getByRole('row', { name: /^Total/ })).toContainText('1.365.000,00');

    // El Resultado, el Libro diario, Inicio y Cierre ya lo muestran.
    await page.goto(`/resultado?libro=${libro}&mes=2026-11`);
    await expect(page.locator('.contenido').getByText(/1\.365\.000,00/).filter({ visible: true }).first()).toBeVisible();
    await page.goto(`/movimientos?libro=${libro}&origen=ajuste_stock`);
    const diario = page.getByRole('table', { name: 'Libro diario' });
    await expect(diario.getByText('Ajuste por conteo de stock: Leche', { exact: true })).toBeVisible();
    await page.goto(`/?sujeto=${sujeto}&mes=2026-11`);
    await expect(cierre.getByRole('link', { name: 'Ver stock de fin de mes' })).toBeVisible();
    await expect(cierre).not.toContainText('Hasta que cuentes el stock');
    await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
    await expect(page.getByRole('listitem').filter({ hasText: 'Stock de fin de mes contado' })).toContainText('Completo');
    await expect(page.getByRole('region', { name: 'Aviso de stock' })).toHaveCount(0);

    // Corregir con el mes abierto: se anula el ajuste y se hace otro; las cuentas iguales no se tocan.
    await irAContar(page, libro);
    await boton(page, 'Corregir el conteo').click();
    await expect(quedo(page, 'Mercaderías e insumos')).toHaveValue('350.000,00');
    await quedo(page, 'Leche').fill('0');
    await boton(page, 'Calcular el costo').click();
    await expect(costos(page).getByRole('row', { name: /^Total/ })).toContainText('1.375.000,00');
    // Leche queda igual que al empezar el mes, pero el costo guardado (70.000) sí cambia.
    const cambia = page.getByRole('region', { name: 'Qué cambia al guardar' });
    await expect(cambia).toContainText(/Mercaderías e insumos: el costo del mes queda en \$\s*1\.240\.000,00\..*Leche: el costo del mes queda en \$\s*80\.000,00\./);
    await expect(cambia).not.toContainText(/no cambia nada|al empezar/);
    await mirar(page, '13-corregir-previa');
    await boton(page, 'Guardar stock y costo').click();
    await titulo(page, 'Stock guardado');
    await expect(costos(page).getByRole('row', { name: /^Leche/ })).toContainText('80.000,00');
    expect(await contar(libro, "asientos where tipo = 'reversa'")).toBe(1);
    expect(await contar(libro, 'conteos_stock where reemplazado_en is null')).toBe(3);
    expect(await contar(libro, 'conteos_stock where reemplazado_en is not null')).toBe(1);
  });
}

test('Conteo de stock · cambia mientras contás, avisa en el cierre sin frenarlo y después es solo lectura', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, op, sujeto, libro, generador, asentar, capital, compras, leche, hielo } = await preparar(page);
  const aviso = page.getByRole('region', { name: 'Aviso de stock' });

  // Una cuenta de compras desactivada: su stock se avisa aparte y no se cuenta como cero.
  await sql(`update public.cuentas set activa = false where id = '${hielo}'`);
  await irAContar(page, libro);
  await expect(page.getByRole('region', { name: 'Stock que no se puede contar' })).toContainText(/Hielo: \$\s*10\.000,00\. .*está desactivada/);
  await expect(quedo(page, 'Hielo')).toHaveCount(0);
  await mirar(page, '06-sin-contar');
  await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
  await expect(aviso).toContainText('Sin cuenta de compras activa: Hielo.');
  await expect(aviso).toContainText('Falta contar: Mercaderías e insumos, Leche.');
  await sql(`update public.cuentas set activa = true where id = '${hielo}'`);

  // Entra una compra mientras contás: no guarda, y «Actualizar lista» trae lo nuevo sin perder lo escrito.
  await irAContar(page, libro);
  await cargar(page, '350.000,00', '10.000,00', '5.000,00');
  await boton(page, 'Calcular el costo').click();
  await asentar('2026-11-20', compras, capital, 1_000, 'Compra de último momento');
  await boton(page, 'Guardar stock y costo').click();
  await expect(page.getByRole('alert').filter({ hasText: 'cambiaron mientras contabas' })).toBeVisible();
  await mirar(page, '07-cambio');
  expect(await contar(libro, 'conteos_stock where true')).toBe(0);
  await boton(page, 'Actualizar lista').click();
  await expect(page.getByRole('table', { name: /^Stock de fin de mes por cuenta/ })).toContainText('1.201.000,00');
  await expect(quedo(page, 'Leche')).toHaveValue('10.000,00');
  await boton(page, 'Calcular el costo').click();
  await boton(page, 'Guardar stock y costo').click();
  await titulo(page, 'Stock guardado');

  // Otra compra después de contar: queda para revisar.
  await asentar('2026-11-25', leche, capital, 2_000, 'Compra de leche atrasada');
  await irAContar(page, libro);
  await expect(page.getByText('Para revisar: Leche.')).toBeVisible();

  // Solo lectura: ve el conteo, no lo cambia y el servidor también lo rechaza.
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
    await irAContar(lectura, libro);
    await expect(lectura.getByText('Podés ver el conteo, pero no cargarlo')).toBeVisible();
    await expect(quedo(lectura, 'Leche')).toBeDisabled();
    await expect(boton(lectura, 'Calcular el costo')).toHaveCount(0);
    await pedir(lectura, suyo, '/app/operaciones/registrar_conteo_stock', { libro_id: libro, mes: '2026-11', huella: 'a'.repeat(64), conteos: [{ cuenta_compras_id: leche, contado: '0' }] }, 403);
  } finally {
    await contexto.close();
  }

  // Si el control de stock falla de verdad, el cierre lo dice y se puede seguir.
  await conFallaDeStock(libro, async () => {
    await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
    await expect(aviso).toContainText('No sabemos si el stock de noviembre está completo');
    await boton(page, 'Cerrar noviembre').click();
    await expect(boton(page, 'Aprobar y bloquear noviembre')).toBeVisible({ timeout: 15_000 });
    await expect(aviso).toContainText('No pudimos revisar si falta contar algo.');
    await expect(page.getByRole('listitem').filter({ hasText: 'Stock de fin de mes contado' })).toContainText('Sin revisar');
    await mirar(page, '14-cierre-falla');
  });
  // El mes vuelve a quedar sin preparar: lo que sigue empieza de cero.
  await sql(`delete from public.periodos where libro_id = '${libro}' and mes = '2026-11-01'`);

  // El cierre avisa antes de aprobar y deja aprobar igual.
  await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
  await expect(aviso, 'El cierre avisa qué stock hay que revisar.').toContainText('Para revisar: Leche.', { timeout: 5_000 });
  await expect(aviso.getByRole('link', { name: 'Revisar el stock' })).toHaveAttribute('href', `/cierre/stock?libro=${libro}&mes=2026-11`);
  await mirar(page, '08-cierre-aviso');
  await boton(page, 'Cerrar noviembre').click();
  const aprobar = boton(page, 'Aprobar y bloquear noviembre');
  await expect(aprobar, 'El stock sin contar avisa, pero no frena el cierre.').toBeVisible({ timeout: 15_000 });
  await expect(aviso).toContainText('Podés cerrar igual, pero el costo de noviembre queda como está hoy.');
  await mirar(page, '09-cierre-aprobar');
  await page.getByLabel('Código del autenticador').fill(generador.generate());
  await aprobar.click();
  await expect(page.getByRole('status').filter({ hasText: 'Noviembre está bloqueado' })).toBeVisible();

  // Con el mes cerrado se ve y no se cambia.
  await irAContar(page, libro);
  await expect(page.getByText('Noviembre está cerrado: podés ver el conteo, pero no cambiarlo.')).toBeVisible();
  await expect(quedo(page, 'Leche')).toBeDisabled();
  await expect(boton(page, /^(Calcular el costo|Guardar stock y costo|Corregir.*)$/)).toHaveCount(0);
  await mirar(page, '10-cerrado');
  await op('registrar_conteo_stock', { libro_id: libro, mes: '2026-11', huella: 'a'.repeat(64), conteos: [{ cuenta_compras_id: leche, contado: '0' }] }, 409);
});

test('Conteo de stock · contar antes de fin de mes y cómo valuar según la condición fiscal', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { sujeto, libro } = await preparar(page);

  // La ayuda usa la condición que rige el último día del mes.
  const ayuda = page.getByRole('listitem').filter({ hasText: 'Contá lo que quedó al último precio que pagaste' });
  const conIva = 'Contá lo que quedó al último precio que pagaste, con IVA incluido.';
  await irAContar(page, libro);
  await expect(ayuda).toContainText('igual que cargaste la compra');
  await sql(`update public.contribuyentes set situacion_fiscal = 'no_inscripto' where id = (select contribuyente_id from public.sujetos where id = '${sujeto}')`);
  await page.reload();
  await expect(ayuda).toContainText(conIva);
  await sql(`update public.contribuyentes set situacion_fiscal = 'declarada' where id = (select contribuyente_id from public.sujetos where id = '${sujeto}');
    insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde) select contribuyente_id, 'monotributo', 'D', '2026-11-01' from public.sujetos where id = '${sujeto}'`);
  await page.reload();
  await expect(ayuda).toContainText(conIva);
  for (const [condicion, texto] of [['exento', 'porque ese IVA no lo recuperás.'], ['responsable_inscripto', 'Si ya le descontaste el IVA, va sin IVA; si la cargaste por el total, va con IVA.']]) {
    await sql(`update public.condiciones_fiscales set condicion = '${condicion}', categoria = null where contribuyente_id = (select contribuyente_id from public.sujetos where id = '${sujeto}')`);
    await page.reload();
    await expect(ayuda).toContainText(texto);
  }

  // Un mes anterior al arranque o futuro lo explica y no se cae.
  for (const mes of ['2026-10', '2099-01']) {
    await irAContar(page, libro, mes);
    await expect(page.getByRole('status').filter({ hasText: 'elegí un mes desde el inicio del libro hasta el actual' })).toBeVisible();
  }

  // El mes en curso, salvo que hoy sea su último día: avisa, guarda y queda para revisar.
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  const [anio, numero, dia] = hoy.split('-').map(Number);
  const anticipado = dia < new Date(Date.UTC(anio, numero, 0)).getUTCDate();
  await irAContar(page, libro, hoy.slice(0, 7));
  await expect(page.getByText('Estás contando antes de que termine')).toHaveCount(anticipado ? 1 : 0);
  // Leche no figura: en este mes no tiene saldo ni compras.
  await expect(quedo(page, 'Leche')).toHaveCount(0);
  await quedo(page, 'Mercaderías e insumos').fill('380.000,00');
  await quedo(page, 'Hielo').fill('0');
  await boton(page, 'Calcular el costo').click();
  await mirar(page, '11-anticipado-previa');
  await boton(page, 'Guardar stock y costo').click();
  await titulo(page, anticipado ? 'Guardado — Revisar al cierre del mes' : 'Stock guardado');
  await mirar(page, '12-anticipado-guardado');
  await page.reload();
  await expect(page.getByText('Para revisar: Mercaderías e insumos, Hielo.')).toHaveCount(anticipado ? 1 : 0);
});
