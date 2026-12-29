// #484 · Confirmar por regla desde la Bandeja. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { fudoGastosBandeja, fudoMovimientosCajaEjemplo } from '../../fixtures/fudo-ejemplo';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR', viewport: { width: 1280, height: 900 } });
test.setTimeout(120_000);

type Gasto = Parameters<typeof fudoGastosBandeja>[0][number];
const gasto = (id: string, comentario: string, dia = 10): Gasto => ({
  id, comentario, proveedor: `Proveedor ${id}`, fecha: `${String(dia).padStart(2, '0')}/12/2026`, importe: `${1000 + dia},50`,
});
const hielos = (n: number) => Array.from({ length: n }, (_, i) => gasto(`H${i + 1}`, `Bolsa de hielo ${i + 1}`, 1 + (i % 20)));

async function preparar(page: Page, gastos: Gasto[]) {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, metodo: 'post' | 'put' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.ok(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(true);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular de prueba', profesionales: [] });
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
  await operar('abrir_libro', { libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }] });
  const api = `/api/v1/libros/${libro}`;
  const cuentas = await (await page.request.get(`${api}/cuentas`, { headers })).json() as { id: string; codigo: string; nombre: string }[];
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;
  await escribir(`${api}/medios-pago`, { nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.01').id, canal: 'salon' }, 'put');
  const importar = async (formato: string, archivo: Uint8Array) => escribir(`${api}/importaciones/fudo`, {
    formato, nombre_archivo: 'grupo-ejemplo.xlsx', contenido_base64: Buffer.from(archivo).toString('base64'),
  });
  await importar('fudo_gastos', await fudoGastosBandeja([gasto('E', 'Hielo del local', 25), ...gastos]));
  const importarPlanilla = (lineas: string[]) => escribir(`${api}/importaciones/planilla`, {
    nombre_archivo: 'lote-ejemplo.csv', contenido_base64: Buffer.from(['Día;Motivo;Importe;Cuenta', ...lineas].join('\n')).toString('base64'),
    mapeo: { fecha: 0, motivo: 1, importe: 2, cuenta: 3 },
  });
  const contar = (estado: string) => conPostgres(async (bd) => Number((await bd`
    select count(*) as n from public.propuestas where libro_id = ${libro} and estado = ${estado} and not descartada`)[0].n));
  await page.goto(`/bandeja?libro=${libro}&mes=2026-12`);
  return { sujeto, libro, cuenta, importar, importarPlanilla, contar };
}
type Negocio = Awaited<ReturnType<typeof preparar>>;

/** Enseña «hielo» desde el movimiento E y acepta cambiar los demás. */
async function ensenar(page: Page, n: Negocio, movimiento = 'Hielo del local', texto = 'hielo') {
  const fila = page.getByRole('article').filter({ hasText: movimiento });
  await fila.getByRole('button', { name: 'Enseñar una regla' }).click();
  await fila.getByLabel('Texto del comentario').fill(texto);
  await fila.getByLabel('Va a la cuenta').selectOption(n.cuenta('5.1.01').id);
  await fila.getByRole('button', { name: 'Guardar la regla y confirmar' }).click();
  await page.getByRole('button', { name: /^Sí, cambiar/ }).click();
  await expect(aviso(page)).toContainText(/Cambi(ó|aron)/);
}
const aviso = (page: Page) => page.getByRole('region', { name: 'Regla y pendientes' });
const grupo = (page: Page, sufijo = '') => page.getByRole('region', { name: `El comentario contiene «hielo»${sufijo}`, exact: true });
const filas = (page: Page) => page.getByRole('table', { name: 'Movimientos del grupo' }).locator('tbody tr');
const tilde = (page: Page, texto: string) => page.getByRole('checkbox', { name: new RegExp(`${texto},`) });
const confirmar = (page: Page, nombre: string) => page.getByRole('button', { name: nombre, exact: true });

const aparte = (page: Page) => page.getByRole('group', { name: 'Resolver aparte' });
const resolver = (page: Page, texto: string) => page.getByRole('button', { name: new RegExp(`^Resolver aparte: ${texto},`) });
const agregarSucursales = (libro: string) => conPostgres((bd) => bd`
  insert into public.sucursales (libro_id, nombre, orden) values (${libro}, 'Centro', 1), (${libro}, 'Norte', 2)`);

/** 1280 y 390 px, claro y oscuro: sin desborde de costado, y con tildes y «Resolver aparte» de 44 px. */
async function capturar(page: Page, info: TestInfo, nombre: string) {
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    for (const ancho of [1280, 390]) {
      await page.setViewportSize({ width: ancho, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${nombre} entra en ${ancho} px`).toBeLessThanOrEqual(ancho);
      const chicos = await page.locator('.grupo-tilde, .grupo-resolver').evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length);
      expect(chicos, 'Cada tilde y cada «Resolver aparte» se tocan en 44 por 44.').toBe(0);
      await page.screenshot({ path: info.outputPath(`${nombre}-${ancho}-${tema}.png`), fullPage: true });
    }
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('#504 · en el celular el pie no tapa la fila del grupo', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const n = await preparar(page, hielos(1));
  await ensenar(page, n);
  const g = grupo(page);
  const tabla = g.getByRole('table', { name: 'Movimientos del grupo' });
  const pie = g.locator('.grupo-pie');
  await expect(filas(page)).toHaveCount(1);
  // La tabla arranca cerca del borde inferior: ahí el pie sticky la tapaba entera.
  await page.evaluate(() => {
    const t = document.querySelector('.grupo-tabla')!.getBoundingClientRect();
    window.scrollBy(0, t.top - (window.innerHeight - 150));
  });
  const [cajaTabla, cajaPie] = await Promise.all([tabla.boundingBox(), pie.boundingBox()]);
  expect(cajaPie!.y, 'El pie empieza donde termina la tabla o más abajo.').toBeGreaterThanOrEqual(cajaTabla!.y + cajaTabla!.height - 1);
  const casilla = page.getByRole('checkbox', { name: /Bolsa de hielo 1,/ });
  const centro = await casilla.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const enElCentro = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('input, label')?.tagName, centro);
  expect(['INPUT', 'LABEL'], 'En el centro de la casilla está la casilla o su etiqueta.').toContain(enElCentro);
  await casilla.click();
  await expect(casilla).not.toBeChecked();
  await casilla.click();
  await expect(casilla).toBeChecked();
  await expect(pie).toHaveCSS('position', 'static');
});

test('#504 · en escritorio el pie de un grupo corto no tapa las filas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const n = await preparar(page, [gasto('H1', 'Bolsa de hielo 1', 20), gasto('S0', 'Servilleta testigo', 10), gasto('S1', 'Servilleta uno', 10)]);
  await ensenar(page, n);
  await ensenar(page, n, 'Servilleta testigo', 'servilleta');
  await expect(page.locator('.grupo').nth(1)).toContainText('servilleta');
  const g = page.getByRole('region', { name: 'El comentario contiene «servilleta»', exact: true });
  const tabla = g.getByRole('table', { name: 'Movimientos del grupo' });
  const pie = g.locator('.grupo-pie');
  await expect(filas(page)).toHaveCount(1);
  const [cajaTabla, cajaPie] = await Promise.all([tabla.boundingBox(), pie.boundingBox()]);
  expect(cajaPie!.y, 'El pie no tapa ninguna fila del segundo grupo.').toBeGreaterThanOrEqual(cajaTabla!.y + cajaTabla!.height - 1);
  await expect(pie).toHaveCSS('position', 'static');
});

test('#484 · enseñar, abrir el grupo solo, destildar 2 y confirmar el resto', async ({ page }, info) => {
  const n = await preparar(page, [...hielos(12), gasto('A1', 'Servilletas'), gasto('A2', 'Leche')]);
  await expect(page.getByRole('heading', { name: 'Por regla' })).toHaveCount(0);
  await ensenar(page, n);
  await expect(aviso(page)).toContainText('Siguen sin confirmar: revisalos acá abajo.');
  await expect(aviso(page)).toBeFocused();
  await expect(filas(page), 'El grupo se abre solo.').toHaveCount(12);
  await expect(page.getByRole('link', { name: 'Para revisar (14)' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bandeja, 14 pendientes', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'De a uno' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Bolsa de hielo' }), 'Un movimiento del grupo no se repite de a uno.').toHaveCount(0);
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(grupo(page)).toContainText(`Va a 5.1.01 ${n.cuenta('5.1.01').nombre}`);
  await expect(grupo(page)).toContainText('12 salidas');
  // 12 × 1.000,50 + (1 + … + 12).
  await expect(grupo(page).locator('.grupo-cifras')).toContainText('− $ 12.084,00');
  await capturar(page, info, '1-abierto');

  // El pie queda a la vista aunque la tabla no entre.
  await expect(grupo(page).locator('.grupo-pie')).toHaveCSS('position', 'sticky');
  const todos = page.getByRole('checkbox', { name: 'Marcar todos' });
  await expect(todos).toBeChecked();
  await todos.focus();
  await page.keyboard.press('Space');
  await expect(grupo(page)).toContainText('0 de 12 marcados: $ 0,00');
  await expect(grupo(page)).toContainText('Marcá al menos uno.');
  await expect(confirmar(page, 'Confirmar')).toBeDisabled();
  await page.keyboard.press('Space');
  await tilde(page, 'Bolsa de hielo 3').uncheck();
  await expect(grupo(page)).toContainText('El que destildaste queda pendiente.');
  await tilde(page, 'Bolsa de hielo 7').uncheck();
  await expect(grupo(page)).toContainText('10 de 12 marcados: − $ 10.073,00');
  await expect(grupo(page)).toContainText('Los 2 que destildaste quedan pendientes.');
  expect(await todos.evaluate((e: HTMLInputElement) => e.indeterminate)).toBe(true);
  await expect(page.locator('tr[data-marcado="false"]')).toHaveCount(2);
  await capturar(page, info, '2-destildados');

  await confirmar(page, 'Confirmar los 10').dblclick();
  await expect(aviso(page)).toContainText(`Se confirmaron 10 movimientos en 5.1.01 ${n.cuenta('5.1.01').nombre}: − $ 10.073,00.`);
  await expect(aviso(page)).toContainText('De esta regla quedan 2 que destildaste.');
  await expect(aviso(page)).toContainText('Siguen pendientes 4: 2 por regla y 2 de a uno.');
  await expect(aviso(page)).toBeFocused();
  await expect(filas(page)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Para revisar (4)' })).toBeVisible();
  await capturar(page, info, '3-resultado');
  expect(await n.contar('pendiente')).toBe(4);
  expect(await n.contar('confirmada')).toBe(11);

  // Con teclado: abrir, cerrar y conservar el foco; después, los dos que quedaban.
  const abrir = grupo(page).locator('.grupo-cab').getByRole('button');
  await expect(abrir).toHaveText('Ver los 2');
  await abrir.focus();
  await page.keyboard.press('Enter');
  await expect(filas(page)).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(filas(page)).toHaveCount(0);
  await expect(abrir).toBeFocused();
  await page.keyboard.press('Enter');
  await tilde(page, 'Bolsa de hielo 3').uncheck();
  await confirmar(page, 'Confirmar 1').click();
  await expect(aviso(page)).toContainText('Se confirmó 1 movimiento en');
  await expect(aviso(page)).toContainText('De esta regla queda 1 que destildaste.');
  await page.getByRole('button', { name: 'Ver el que queda' }).click();
  await confirmar(page, 'Confirmar 1').click();
  await expect(aviso(page)).toContainText('Siguen pendientes 2: 0 por regla y 2 de a uno.');
  await expect(page.getByRole('heading', { name: 'Por regla' })).toHaveCount(0);
  // Al resolver lo que queda, el aviso con la cantidad vieja desaparece.
  for (const movimiento of ['Servilletas', 'Leche']) {
    const tarjeta = page.getByRole('article').filter({ hasText: movimiento });
    await tarjeta.getByRole('button', { name: 'Corregir' }).click();
    await tarjeta.getByLabel('Cuenta', { exact: true }).selectOption(n.cuenta('5.1.01').id);
    await tarjeta.getByRole('button', { name: 'Guardar y confirmar' }).click();
    await expect(tarjeta).toHaveCount(0);
  }
  await expect(page.getByRole('link', { name: 'Para revisar (0)' })).toBeVisible();
  await expect(page.getByText(/Siguen pendientes/)).toHaveCount(0);
  expect(await n.contar('pendiente')).toBe(0);
});

test('#506 · si el grupo deja la bandeja en cero, no se nombra ningún número', async ({ page }) => {
  const n = await preparar(page, hielos(2));
  await ensenar(page, n);
  await confirmar(page, 'Confirmar los 2').click();
  await expect(aviso(page)).toContainText('Se confirmaron 2 movimientos');
  await expect(page.getByText(/Siguen pendientes/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Para revisar (0)' })).toBeVisible();
  expect(await n.contar('pendiente')).toBe(0);
});

test('#484 · los que no se pueden confirmar van aparte y no frenan al resto', async ({ page }, info) => {
  const n = await preparar(page, [...hielos(4), { ...gasto('V', 'Hielo de noviembre'), fecha: '20/11/2026' }]);
  await ensenar(page, n);
  await conPostgres((bd) => bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    select ${n.libro}, '2026-11-01', 'ok', usuario_id, 'persona', 'app', usuario_id, 'Titular Ejemplo', now()
    from public.membresias where sujeto_id = ${n.sujeto} limit 1`);
  await page.reload();
  await page.getByRole('button', { name: 'Ver los 5' }).click();
  const frenados = page.getByRole('region', { name: '1 no se puede confirmar todavía' });
  await expect(frenados).toContainText('20/11/2026 · Hielo de noviembre');
  await expect(frenados).toContainText('− $ 1.010,50');
  await expect(frenados.locator('.grupo-motivo')).not.toBeEmpty();
  await expect(frenados.getByRole('checkbox')).toHaveCount(0);
  await expect(filas(page)).toHaveCount(4);
  await capturar(page, info, '4-frenados');
  await tilde(page, 'Bolsa de hielo 1').uncheck();
  await confirmar(page, 'Confirmar los 3').click();
  await expect(aviso(page)).toContainText('De esta regla quedan 1 que destildaste y 1 que no se podía confirmar.');

  // Con dos sucursales activas, a un gasto le falta elegir la suya: no queda nada para marcar.
  await agregarSucursales(n.libro);
  await page.reload();
  await page.getByRole('button', { name: 'Ver los 2' }).click();
  await expect(page.getByRole('region', { name: '2 no se pueden confirmar todavía' })).toContainText('Falta elegir la sucursal.');
  await expect(filas(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Confirmar/ }).and(grupo(page).getByRole('button'))).toHaveCount(0);
  await capturar(page, info, '5-todos-frenados');
});

test('#484 · si el grupo cambió, no confirma ninguno y muestra lo nuevo', async ({ page }, info) => {
  const n = await preparar(page, hielos(5));
  await ensenar(page, n);
  await tilde(page, 'Bolsa de hielo 2').uncheck();
  await n.importar('fudo_gastos', await fudoGastosBandeja([gasto('N', 'Hielo que entró recién', 22)]));
  await confirmar(page, 'Confirmar los 4').click();
  const alerta = grupo(page).getByRole('alert');
  await expect(alerta).toContainText('No se confirmó ninguno.');
  await expect(alerta, 'Ante un conflicto se ve la lista actualizada.').toContainText('La Bandeja cambió mientras decidías.');
  await expect(alerta).toContainText('Entró 1 nuevo, ya marcado. Ahora son 6: revisalo y volvé a confirmar.');
  await expect(alerta).toBeFocused();
  await expect(page.getByRole('checkbox', { name: /^Nuevo: Hielo que entró recién, 22\/12\/2026/ })).toBeChecked();
  await expect(page.locator('.grupo-nuevo')).toHaveText('Nuevo');
  await expect(tilde(page, 'Bolsa de hielo 2'), 'Sigue destildado.').not.toBeChecked();
  await capturar(page, info, '6-cambio');
  expect(await n.contar('confirmada')).toBe(1);
  await confirmar(page, 'Confirmar los 5').click();
  await expect(aviso(page)).toContainText('Se confirmaron 5 movimientos');
  expect(await n.contar('confirmada')).toBe(6);
});

test('#484 · con más de 50 va por tandas y los destildados pasan al final', async ({ page }, info) => {
  const n = await preparar(page, hielos(102));
  await page.goto(`/bandeja?libro=${n.libro}&mes=2026-12&pagina=3`); // El que enseña es el más nuevo: quedó en la última página.
  await ensenar(page, n);
  await expect(filas(page)).toHaveCount(50);
  await expect(grupo(page)).toContainText('Se ven 50 de 102. Al confirmarlos aparecen los que siguen.');
  await expect(grupo(page)).toContainText('Después quedan otros 52.');
  await expect(confirmar(page, 'Confirmar los 50 visibles')).toBeEnabled();
  await grupo(page).getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('button', { name: 'Ver los primeros 50' }).click();
  await tilde(page, 'Bolsa de hielo 20').uncheck();
  await tilde(page, 'Bolsa de hielo 40').uncheck();
  await capturar(page, info, '7-tanda');
  await confirmar(page, 'Confirmar los 48').click();
  await expect(aviso(page)).toContainText('Se confirmaron 48 movimientos');
  await expect(aviso(page)).toContainText('De esta regla quedan 2 que destildaste y 52 sin revisar. Acá abajo están los próximos 50.');
  await expect(grupo(page)).toContainText('Se ven 50 de 54.');
  await expect(filas(page).filter({ hasText: /Bolsa de hielo (20|40)(?!\d)/ }), 'Los destildados esperan al final.').toHaveCount(0);
  await confirmar(page, 'Confirmar los 50 visibles').click();
  await expect(aviso(page), 'La segunda tanda se confirma con los mismos pospuestos.').toContainText('Se confirmaron 50 movimientos');
  await expect(aviso(page)).toContainText('De esta regla quedan 2 que destildaste y 2 sin revisar. Acá abajo están los últimos 4.');
  await expect(filas(page)).toHaveCount(4);
  await expect(filas(page).nth(1)).toHaveAttribute('data-marcado', 'true');
  for (const i of [2, 3]) {
    await expect(filas(page).nth(i)).toContainText(/Bolsa de hielo (20|40)/);
    await expect(filas(page).nth(i).getByRole('checkbox')).not.toBeChecked();
  }
  await capturar(page, info, '8-ultima-tanda');
  await confirmar(page, 'Confirmar los 2').click();
  await expect(aviso(page)).toContainText('Se confirmaron 2 movimientos');
  await expect(aviso(page)).toContainText('De esta regla quedan 2 que destildaste.');
  expect(await n.contar('confirmada')).toBe(101);
});

test('#484 · una regla con salidas y entradas son dos grupos, y se abre uno por vez', async ({ page }, info) => {
  const n = await preparar(page, hielos(3));
  await n.importar('fudo_movimientos_caja', await fudoMovimientosCajaEjemplo([
    ['M-1', '12/12/2026', 'Ingreso', '100,00', 'Devolución de hielo uno', 'No'],
    ['M-2', '13/12/2026', 'Ingreso', '200,00', 'Devolución de hielo dos', 'No'],
  ]));
  await page.reload();
  await ensenar(page, n);
  // Las entradas toman la misma cuenta y la misma regla: se arma el segundo sentido.
  await conPostgres((bd) => bd`update public.propuestas p set regla_id = s.regla_id, contrapartida_id = s.contrapartida_id
    from (select regla_id, contrapartida_id from public.propuestas where libro_id = ${n.libro} and estado = 'pendiente' and regla_id is not null limit 1) s
    where p.libro_id = ${n.libro} and p.estado = 'pendiente' and p.sentido = 'entrada'`);
  await page.reload();
  await expect(grupo(page, ' · Salidas')).toContainText('3 salidas');
  await expect(grupo(page, ' · Entradas')).toContainText('2 entradas');
  await expect(grupo(page, ' · Entradas')).toContainText('+ $ 300,00');
  await grupo(page, ' · Salidas').getByRole('button').click();
  await expect(filas(page)).toHaveCount(3);
  await grupo(page, ' · Entradas').getByRole('button').click();
  await expect(filas(page)).toHaveCount(2);
  await expect(page.locator('.grupo-pie')).toHaveCount(1);
  await capturar(page, info, '9-dos-sentidos');
  await confirmar(page, 'Confirmar los 2').click();
  await expect(aviso(page)).toContainText('Se confirmaron 2 movimientos');
  await expect(grupo(page)).toContainText('3 salidas');
});

test('#484 · ante un error, un corte o sin permiso no confirma de más', async ({ page }, info) => {
  const n = await preparar(page, hielos(3));
  await ensenar(page, n);
  const boton = confirmar(page, 'Confirmar los 3');
  const alerta = grupo(page).getByRole('alert');

  const freno = `prueba_484_${randomUUID().replaceAll('-', '')}`;
  await conPostgres((bd) => bd.unsafe(`create function public.${freno}() returns trigger language plpgsql as $f$ begin
      if new.libro_id = '${n.libro}' then raise exception 'texto técnico de prueba'; end if; return new; end $f$;
    create trigger ${freno} before update on public.propuestas for each row execute function public.${freno}()`));
  try {
    await boton.click();
    await expect(alerta).toContainText('No se confirmó ninguno. Hubo un problema al confirmar: los 3 siguen pendientes. Probá de nuevo.');
    await expect(grupo(page)).not.toContainText('texto técnico');
    await capturar(page, info, '10-error');
  } finally {
    await conPostgres((bd) => bd.unsafe(`drop function public.${freno}() cascade`));
  }
  expect(await n.contar('confirmada')).toBe(1);

  // Pierde el permiso con el grupo abierto: el servidor lo rechaza y no nace ningún asiento.
  const asientos = () => conPostgres(async (bd) => Number((await bd`select count(*) as n from public.asientos where libro_id = ${n.libro}`)[0].n));
  const habia = await asientos();
  const antes = await conPostgres(async (bd) => {
    const [m] = await bd`select rol, permisos from public.membresias where sujeto_id = ${n.sujeto}`;
    await bd`update public.membresias set rol = 'lectura', permisos = array['ver'] where sujeto_id = ${n.sujeto}`;
    return m as { rol: string; permisos: string[] };
  });
  await boton.click();
  await expect(alerta).not.toContainText('Hubo un problema');
  await expect(alerta).toContainText('No se confirmó ninguno.');
  expect(await asientos(), 'Solo lectura no crea asientos.').toBe(habia);
  expect(await n.contar('confirmada')).toBe(1);

  // Al recargar ve el grupo y su detalle, sin tildes ni botón.
  await page.reload();
  await expect(page.getByText('Podés ver las propuestas. Para resolverlas necesitás permiso para confirmar.')).toBeVisible();
  await page.getByRole('button', { name: 'Ver los 3' }).click();
  await expect(filas(page)).toHaveCount(3);
  await expect(grupo(page).getByRole('checkbox')).toHaveCount(0);
  await expect(page.locator('.grupo-pie')).toHaveCount(0);
  await capturar(page, info, '11-solo-lectura');
  await conPostgres((bd) => bd`update public.membresias set rol = ${antes.rol}, permisos = ${antes.permisos} where sujeto_id = ${n.sujeto}`);

  // Se confirma, pero la respuesta se pierde: reintentar con la misma clave no repite.
  await page.reload();
  await page.getByRole('button', { name: 'Ver los 3' }).click();
  await expect(boton).toBeEnabled();
  let cortar = true;
  await page.route('**/bandeja*', async (ruta) => {
    if (!cortar || ruta.request().method() !== 'POST') return ruta.continue();
    cortar = false;
    await ruta.fetch();
    return ruta.abort();
  });
  await boton.click();
  await expect(alerta).toContainText('No sabemos si se confirmaron. Se cortó la conexión.');
  await boton.click();
  await expect(aviso(page)).toContainText('Se confirmaron 3 movimientos');
  expect(await n.contar('confirmada')).toBe(4);
  expect(await asientos()).toBe(habia + 3);
});

test('#484 · un frenado se resuelve aparte, con su tarjeta de siempre', async ({ page }, info) => {
  const n = await preparar(page, hielos(3));
  await ensenar(page, n);
  await expect(filas(page)).toHaveCount(3);
  // Quedan todos frenados mientras decide: el motivo está a la vista.
  await agregarSucursales(n.libro);
  await confirmar(page, 'Confirmar los 3').click();
  await expect(grupo(page).getByRole('alert')).toContainText('Ahora no se puede confirmar ninguno: abajo está el motivo.');
  await expect(page.getByRole('region', { name: '3 no se pueden confirmar todavía' })).toContainText('Falta elegir la sucursal.');
  expect(await n.contar('confirmada')).toBe(1);

  // Quien solo mira ve el motivo, sin la acción.
  const antes = await conPostgres(async (bd) => {
    const [m] = await bd`select rol, permisos from public.membresias where sujeto_id = ${n.sujeto}`;
    await bd`update public.membresias set rol = 'lectura', permisos = array['ver'] where sujeto_id = ${n.sujeto}`;
    return m as { rol: string; permisos: string[] };
  });
  await page.reload();
  await page.getByRole('button', { name: 'Ver los 3' }).click();
  await expect(grupo(page)).toContainText('Falta elegir la sucursal.');
  await expect(page.locator('.grupo-resolver'), 'Quien solo mira no ve «Resolver aparte».').toHaveCount(0);
  await conPostgres((bd) => bd`update public.membresias set rol = ${antes.rol}, permisos = ${antes.permisos} where sujeto_id = ${n.sujeto}`);

  // Con teclado: abrir lleva el foco a la tarjeta; cerrar lo deja en el botón.
  await page.reload();
  await page.getByRole('button', { name: 'Ver los 3' }).click();
  const primero = resolver(page, 'Bolsa de hielo 1');
  await primero.focus();
  await page.keyboard.press('Enter');
  await expect(aparte(page)).toBeFocused();
  await expect(primero).toHaveAttribute('aria-expanded', 'true');
  for (const nombre of ['Confirmar', 'Corregir', 'Asignar a una persona', 'Enseñar una regla']) {
    await expect(aparte(page).getByRole('button', { name: nombre, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('article'), 'Una sola tarjeta por vez.').toHaveCount(1);
  await capturar(page, info, '12-aparte-frenado');
  await primero.focus();
  await page.keyboard.press('Enter');
  await expect(aparte(page)).toHaveCount(0);
  await expect(primero).toBeFocused();

  for (const [i, quedan] of [[1, 2], [2, 1]]) {
    await resolver(page, `Bolsa de hielo ${i}`).click();
    await aparte(page).getByRole('button', { name: 'Confirmar', exact: true }).click();
    await expect(grupo(page)).toContainText(quedan === 1 ? '1 no se puede confirmar todavía' : '2 no se pueden confirmar todavía');
    await expect(resolver(page, `Bolsa de hielo ${i}`)).toHaveCount(0);
    await expect(grupo(page).getByRole('group')).toBeFocused();
    expect(await n.contar('confirmada')).toBe(1 + i);
  }
  await resolver(page, 'Bolsa de hielo 3').click();
  await aparte(page).getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(aviso(page)).toContainText('Ese movimiento ya está resuelto. No queda ninguno en su grupo.');
  await expect(aviso(page)).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Por regla' })).toHaveCount(0);
  expect(await n.contar('pendiente')).toBe(0);
});

test('#484 · un destildado se corrige aparte y el resto se confirma bien', async ({ page }, info) => {
  const n = await preparar(page, hielos(6));
  await ensenar(page, n);
  await expect(resolver(page, 'Bolsa de hielo 2'), 'Marcado, va con el grupo.').toHaveCount(0);
  await tilde(page, 'Bolsa de hielo 2').uncheck();
  await tilde(page, 'Bolsa de hielo 5').uncheck();
  await resolver(page, 'Bolsa de hielo 2').click();
  await expect(aparte(page)).toBeFocused();
  // Volver a marcarlo cierra la tarjeta: no se resuelve por dos lados.
  await tilde(page, 'Bolsa de hielo 2').check();
  await expect(aparte(page)).toHaveCount(0);
  await tilde(page, 'Bolsa de hielo 2').uncheck();
  await resolver(page, 'Bolsa de hielo 2').click();
  await aparte(page).getByRole('button', { name: 'Corregir', exact: true }).click();
  await capturar(page, info, '13-aparte-destildado');
  await aparte(page).getByRole('combobox').selectOption(n.cuenta('5.3.01').id);
  await aparte(page).getByRole('button', { name: 'Guardar y confirmar' }).click();
  await expect(filas(page), 'Sale del grupo.').toHaveCount(5);
  await expect(tilde(page, 'Bolsa de hielo 2')).toHaveCount(0);
  await expect(tilde(page, 'Bolsa de hielo 5'), 'El otro sigue destildado.').not.toBeChecked();
  await expect(grupo(page)).toContainText('4 de 5 marcados');
  await capturar(page, info, '14-aparte-resuelto');
  await confirmar(page, 'Confirmar los 4').click();
  await expect(aviso(page)).toContainText('Se confirmaron 4 movimientos');
  await expect(aviso(page)).toContainText('De esta regla queda 1 que destildaste.');
  expect(await conPostgres((bd) => bd`select c.codigo, count(*)::int as n from public.propuestas p join public.cuentas c on c.id = p.contrapartida_id
    where p.libro_id = ${n.libro} and p.estado = 'confirmada' group by c.codigo order by c.codigo`)).toEqual([{ codigo: '5.1.01', n: 5 }, { codigo: '5.3.01', n: 1 }]);
});

test('#484 · un lote de planilla se confirma aunque un grupo tenga fechas anteriores', async ({ page }) => {
  const n = await preparar(page, Array.from({ length: 40 }, (_, i) => gasto(`H${i + 1}`, `Bolsa de hielo ${i + 1}`, 1 + (i % 10))));
  await ensenar(page, n);
  await n.importarPlanilla(Array.from({ length: 12 }, (_, i) => `15/12/2026;Alquiler de ejemplo ${i + 1};-100,00;Efectivo en poder (caja)`));
  await conPostgres((bd) => bd`update public.propuestas set contrapartida_id = ${n.cuenta('5.3.01').id}
    where libro_id = ${n.libro} and estado = 'pendiente' and regla_id is null`);
  await page.reload();
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await lote.getByRole('button', { name: 'Confirmar los 12 con cuenta' }).click();
  await expect.poll(() => n.contar('confirmada'), 'El lote mira la misma página que se ve.').toBe(13);
  await expect(grupo(page)).toContainText('40 salidas');
});
