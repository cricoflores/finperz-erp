// R1.2c (#216): Anterior y Siguiente en /movimientos y /bandeja. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fudoVentasBandeja } from '../../fixtures/fudo-ejemplo';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

async function preparar(page: Page) {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Paginado', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Paginado', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const api = `/api/v1/libros/${libro}`;
  async function consultar<T>(ruta: string) {
    const res = await page.request.get(api + ruta, { headers });
    expect(res.status(), ruta).toBe(200);
    return res.json() as Promise<T>;
  }
  const cuentas = await consultar<{ id: string; codigo: string }[]>('/cuentas');
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  await escribir(`${api}/medios-pago`, { nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.01'), canal: 'salon' }, 200, 'put');
  const importarVentas = async (ventas: { id: string; importe: string; dia: string }[]) => escribir(`${api}/importaciones/fudo`, {
    formato: 'fudo_ventas', nombre_archivo: `ventas-${randomUUID()}.xlsx`,
    contenido_base64: Buffer.from(await fudoVentasBandeja(
      ventas.map((v) => ({ ...v, medio: 'Efectivo', estado: 'Cerrada' })))).toString('base64'),
  }, 201);
  return { libro, consultar, importarVentas, caja: cuenta('1.1.01.01'), gasto: cuenta('5.3.01') };
}

const cargar = (sembrar: (tx: TransaccionPrueba) => Promise<unknown>) => conPostgres((bd) => bd.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await sembrar(tx);
}));

// Asientos manuales 1001..1000+n: diez por día desde el 02/11, con importe distinto cada uno.
const sembrarAsientos = (tx: TransaccionPrueba, libro: string, n: number, gasto: string, caja: string) => tx`
  with nuevos as (
    insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    select ${libro}::uuid, 1000 + g, date '2026-11-02' + ((g - 1) / 10), 'manual', 'Compra inventada ' || g, a.registrado_por, 'persona', 'app'
    from generate_series(1, ${n}::int) g, (select registrado_por from public.asientos where libro_id = ${libro}::uuid limit 1) a
    returning id, numero)
  insert into public.renglones (cuenta_id, asiento_id, orden, debe, haber, moneda)
  select case when o = 1 then ${gasto}::uuid else ${caja}::uuid end, id, o,
    case when o = 1 then numero * 100 else 0 end, case when o = 2 then numero * 100 else 0 end, 'ARS'
  from nuevos cross join generate_series(1, 2) o`;

const paginacion = (page: Page) => page.getByRole('navigation', { name: 'Paginación' });

async function irA(page: Page, enlace: Locator, query: Record<string, string | null>) {
  await enlace.click();
  await page.waitForURL((url) => Object.entries(query).every(([k, v]) => url.searchParams.get(k) === v));
  await expect(page.locator('.disposicion-libro')).toBeVisible();
}

async function abrir(page: Page, ruta: string) {
  await page.goto(ruta);
  await expect(page.locator('.disposicion-libro')).toBeVisible();
}

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const boton = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await boton.count()) await boton.click();
  await expect(boton).toHaveCount(0);
}

// Los tres anchos pedidos, claro y oscuro: sin desborde, botones de 44 px o más, y captura.
async function revisarPantallas(page: Page, nombre: string, captura: (archivo: string) => string) {
  for (const [ancho, alto] of [[1280, 900], [375, 812], [390, 844]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
      for (const paso of await paginacion(page).locator('a, button').all()) {
        expect((await paso.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await paginacion(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: captura(`${nombre}-${ancho}-${tema}.png`), animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('Movimientos · pasar de página conserva los filtros, y un filtro nuevo vuelve a la primera', async ({ page }, info) => {
  test.setTimeout(90_000);
  const { libro, consultar, caja, gasto } = await preparar(page);
  await cargar((tx) => sembrarAsientos(tx, libro, 122, gasto, caja));
  const filas = page.getByRole('table', { name: 'Libro diario' }).locator('tbody tr');
  const total = (await consultar<unknown[]>('/asientos')).length;
  expect(total).toBe(123);

  await abrir(page, `/movimientos?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Asientos (123)' }), 'El título dice el total, no el tamaño de la página.').toBeVisible();
  await expect(page.getByText('Mostrando 1–50 de 123', { exact: true })).toBeVisible();
  await expect(filas).toHaveCount(50);
  await expect(paginacion(page).getByRole('button', { name: 'Anterior' })).toBeDisabled();
  await expect(paginacion(page).getByRole('link', { name: 'Anterior' })).toHaveCount(0);

  // Con teclado: el foco se ve y Enter pasa de página.
  const siguiente = paginacion(page).getByRole('link', { name: 'Siguiente' });
  await filas.last().getByRole('link', { name: 'Abrir' }).focus();
  await page.keyboard.press('Tab');
  await expect(siguiente).toBeFocused();
  expect(await siguiente.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe('none');
  await page.keyboard.press('Enter');
  await page.waitForURL(/pagina=2/);
  await expect(page.getByText('Mostrando 51–100 de 123', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Asientos (123)' })).toBeVisible();
  await revisarPantallas(page, 'movimientos', (a) => info.outputPath(a));

  // Filtros por formulario; la página 2 los lleva todos y sobrevive a la recarga.
  await page.getByLabel('Desde').fill('2026-11-02');
  await page.getByLabel('Hasta').fill('2026-11-12');
  await page.getByLabel('Cuenta', { exact: true }).selectOption(gasto);
  await page.getByLabel('Origen').selectOption('manual');
  await page.locator('#filtro-texto').fill('inventada');
  const filtros = { libro, desde: '2026-11-02', hasta: '2026-11-12', cuenta_id: gasto, origen: 'manual', texto: 'inventada' };
  await irA(page, page.getByRole('button', { name: 'Filtrar', exact: true }), { ...filtros, pagina: null });
  await expect(page.getByRole('heading', { name: 'Asientos (110)' })).toBeVisible();
  await irA(page, siguiente, { ...filtros, pagina: '2' });
  await page.reload();
  await expect(page.getByText('Mostrando 51–100 de 110', { exact: true })).toBeVisible();

  // Abrir y cerrar un asiento de la página 2: conserva todo y el detalle está completo.
  await expect(filas.first()).toContainText('Compra inventada 51');
  await irA(page, filas.first().getByRole('link', { name: 'Abrir' }), { ...filtros, pagina: '2' });
  await page.waitForURL(/asiento=/);
  const cerrar = page.getByRole('link', { name: 'Cerrar detalle' });
  await expect(cerrar).toBeVisible();
  await expect(page.getByText('$ 1.051,00').first()).toBeVisible();
  await expect(page.getByText('Mostrando 51–100 de 110', { exact: true })).toBeVisible();
  await irA(page, cerrar, { ...filtros, pagina: '2', asiento: null });

  await irA(page, siguiente, { ...filtros, pagina: '3' });
  await expect(filas).toHaveCount(10);
  await expect(paginacion(page).getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await irA(page, paginacion(page).getByRole('link', { name: 'Anterior' }), { ...filtros, pagina: '2' });
  await page.locator('#filtro-texto').fill('Compra');
  await irA(page, page.getByRole('button', { name: 'Filtrar', exact: true }), { ...filtros, texto: 'Compra', pagina: null });
  await irA(page, page.getByRole('link', { name: 'Limpiar filtros' }), { libro, texto: null, pagina: null });

  // Una página imposible muestra la más cercana, nunca una lista vacía falsa.
  for (const [pedida, rango] of [['0', '1–50'], ['-1', '1–50'], ['hola', '1–50'], ['99', '101–123']]) {
    await abrir(page, `/movimientos?libro=${libro}&pagina=${pedida}`);
    await expect(page.getByText(`Mostrando ${rango} de 123`, { exact: true })).toBeVisible();
    await expect(page.getByText(/^(Todavía no hay movimientos|No hay movimientos)/)).toHaveCount(0);
  }
});

test('Bandeja · pasar de página conserva mes y vista, y vaciar la última no dice que no queda nada', async ({ page }, info) => {
  test.setTimeout(90_000);
  const { libro, caja, gasto } = await preparar(page);
  await cargar(async (tx) => {
    await sembrarAsientos(tx, libro, 60, gasto, caja);
    const [imp] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      select ${libro}, 'fudo_gastos', ${randomUUID().replaceAll('-', '').repeat(2)}, 'gastos-inventados.xlsx', ${caja}, 111, registrado_por, 'persona', 'app'
      from public.asientos where libro_id = ${libro} limit 1 returning id`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, asiento_id)
      select ${libro}::uuid, ${imp.id}::uuid, g + 1, date '2026-11-02' + ((g - 1) / 10), 'Compra inventada ' || g, 'salida', 100000 + g * 100,
        ${caja}::uuid, ${gasto}::uuid, a.id
      from generate_series(1, 111) g left join public.asientos a on a.libro_id = ${libro}::uuid and a.numero = 1000 + g`;
  });
  const ruta = `/bandeja?libro=${libro}&mes=2026-10`;
  const pestania = page.getByRole('navigation', { name: 'Qué mostrar' });
  const siguiente = paginacion(page).getByRole('link', { name: 'Siguiente' });

  await abrir(page, ruta);
  await expect(pestania.getByRole('link', { name: 'Para revisar (51)' })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(50);
  await expect(page.getByText('Mostrando 1–50 de 51', { exact: true })).toBeVisible();

  // Ya resueltos: el contador de pendientes no cambia y la página 2 conserva mes y vista.
  await irA(page, pestania.getByRole('link', { name: 'Ya resueltos' }), { mes: '2026-10', vista: 'resueltos', pagina: null });
  await irA(page, siguiente, { libro, mes: '2026-10', vista: 'resueltos', pagina: '2' });
  await expect(page.getByRole('article')).toHaveCount(10);
  await expect(pestania.getByRole('link', { name: 'Para revisar (51)' })).toBeVisible();
  await irA(page, pestania.getByRole('link', { name: /^Para revisar/ }), { mes: '2026-10', vista: null, pagina: null });

  await irA(page, siguiente, { libro, mes: '2026-10', vista: null, pagina: '2' });
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(pestania.getByRole('link', { name: 'Para revisar (51)' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bandeja, 51 pendientes', exact: true })).toBeVisible();
  await revisarPantallas(page, 'bandeja', (a) => info.outputPath(a));

  // Cambiar el mes de los avisos vuelve a la primera página.
  await page.getByLabel('Mes de los avisos').fill('2026-11');
  await irA(page, page.getByRole('button', { name: 'Ver avisos' }), { libro, mes: '2026-11', pagina: null });

  await abrir(page, `${ruta}&pagina=2`);
  await page.getByRole('article').getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(pestania.getByRole('link', { name: 'Para revisar (50)' })).toBeVisible();
  await expect(page.getByRole('article'), 'Sin la página 2, se ve la última que tiene filas.').toHaveCount(50);
  await expect(page.getByText('No queda nada para revisar.')).toHaveCount(0);
  await expect(paginacion(page)).toHaveCount(0);
});

test('Bandeja · días elegidos: confirma por lote los 3 días y suma los 60 renglones en el servidor', async ({ page }, info) => {
  test.setTimeout(90_000);
  const { libro, consultar, importarVentas } = await preparar(page);
  await importarVentas(Array.from({ length: 60 }, (_, i) => ({
    id: `P-${i + 1}`, importe: `1.0${String(i).padStart(2, '0')},25`, dia: i < 25 ? '02/11/2026' : i < 50 ? '03/11/2026' : '04/11/2026',
  })));
  const centavos = Array.from({ length: 60 }, (_, i) => 100_025n + BigInt(i) * 100n).reduce((a, b) => a + b, 0n);
  expect(centavos).toBe(6_178_500n);
  type Asiento = { tipo: string; fecha: string; renglones: { debe_centavos: string; haber_centavos: string }[] };
  const resumenes = async () => (await consultar<Asiento[]>('/asientos')).filter((a) => a.tipo === 'automatico');

  await abrir(page, `/bandeja?libro=${libro}&mes=2026-11`);
  const listos = page.getByRole('region', { name: 'Días listos para confirmar' });
  await expect(listos.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(3);
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.locator('.bandeja-resumen')).toContainText('$ 61.785,00');
  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const conf = page.locator('.confirmacion-lote');
  await expect(conf).toContainText('3 días elegidos');
  await expect(conf.locator('.confirmacion-cifras')).toContainText('$ 61.785,00');
  await expect(page.locator('.confirmacion-fuera')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('confirmacion-dias-3.png'), fullPage: true });
  const envio = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/bandeja'));
  await conf.getByRole('button', { name: 'Confirmar 3 días' }).click();
  const original = await envio;
  await expect(page.getByRole('heading', { name: 'Resultado de la confirmación' })).toBeVisible();
  const confirmados = await resumenes();
  expect(confirmados.map((a) => a.fecha).sort()).toEqual(['2026-11-02', '2026-11-03', '2026-11-04']);
  const sumar = (lado: 'debe_centavos' | 'haber_centavos') =>
    confirmados.flatMap((a) => a.renglones).reduce((suma, r) => suma + BigInt(r[lado]), 0n);
  expect([sumar('debe_centavos'), sumar('haber_centavos')]).toEqual([centavos, centavos]);

  // En «Ya resueltos» no aparece el bloque de días ni controles de lote.
  await abrir(page, `/bandeja?libro=${libro}&mes=2026-11&vista=resueltos`);
  await expect(page.locator('.bandeja-fudo')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Días listos para confirmar' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elegir días y confirmar' })).toHaveCount(0);
  await abrir(page, `/bandeja?libro=${libro}&mes=2026-11`);

  // Reintento del mismo envío tras importar otra venta: devuelve lo hecho, sin duplicar asientos ni pedir otro sí.
  await importarVentas([{ id: 'P-61', importe: '700,00', dia: '05/11/2026' }]);
  const reintento = await page.request.post(original.url(), {
    headers: Object.fromEntries(Object.entries(await original.allHeaders()).filter(([k]) => !k.startsWith(':') && k !== 'content-length')),
    data: original.postDataBuffer()!,
  });
  expect(reintento.status()).toBe(200);
  const cuerpo = await reintento.text();
  expect(cuerpo).not.toContain('El lote cambió');
  expect(cuerpo).toContain('2026-11-05');
  expect(await resumenes()).toHaveLength(3);
});

test('Bandeja · con muchos días los totales del servidor no se cortan y la confirmación avisa los días fuera de vista', async ({ page }, info) => {
  const { libro, importarVentas } = await preparar(page);
  const dias = Array.from({ length: 29 }, (_, i) => i + 2).filter((d) => d !== 15);
  await importarVentas(dias.map((d) => ({ id: `D-${d}`, importe: '1.234.567,89', dia: `${String(d).padStart(2, '0')}/11/2026` })));
  await abrir(page, `/bandeja?libro=${libro}&mes=2026-11`);
  await expect(page.locator('.bandeja-resumen')).toContainText('28');
  await expect(page.locator('.bandeja-resumen')).toContainText('$ 34.567.900,92');
  for (const [ancho, alto] of [[1280, 900], [390, 844], [375, 812]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: info.outputPath(`dias-muchos-${ancho}-${tema}.png`), animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  await expect(page.locator('.confirmacion-fuera')).toContainText('18 días que no están a la vista');
  await expect(page.locator('.confirmacion-cifras')).toContainText('$ 34.567.900,92');
  for (const [ancho, alto] of [[390, 844], [375, 812]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
    const casilla = page.locator('.confirmacion-fuera .confirmacion-casilla');
    expect((await casilla.boundingBox())!.height, 'La casilla de fuera de vista mide 44 px o más.').toBeGreaterThanOrEqual(44);
    const total = page.locator('.confirmacion-cifras .monto');
    await expect(total).toHaveText('$ 34.567.900,92');
    const lineas = await total.evaluate((el) => {
      const rango = document.createRange();
      rango.selectNodeContents(el);
      return new Set([...rango.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) => Math.round(r.top))).size;
    });
    expect(lineas, 'El importe largo no se corta entre líneas.').toBe(1);
    await page.screenshot({ path: info.outputPath(`confirmacion-dias-muchos-${ancho}.png`), fullPage: true, animations: 'disabled' });
  }
});
