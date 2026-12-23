// EERR 7b-2 (#279) · Resultado: brutas, aportes, origen de lo común, compras comunes y avisos.
// Datos 100% inventados (Café Ejemplo, Centro, Norte, Mañana, Tarde).
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type Donde = { sucursal_id?: string; turno_id?: string; comun_confirmado?: boolean; motivo_comun?: string };
type Nombre = string;
const slug = (texto: string) => texto.normalize('NFD').replace(/[^a-z]/gi, '').toLowerCase();

async function preparar(page: Page, nombre: string, dims: { sucursales: Nombre[]; turnos: Nombre[] } = {
  sucursales: ['Centro', 'Norte'], turnos: ['Mañana', 'Tarde'],
}) {
  await completarIngreso(page, nombre);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  const escribir = async (url: string, data: object, esperado = 200) => {
    const res = await page.request.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json() as Promise<Record<string, unknown>>;
  };
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre, profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-08-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const lista = await (await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  const cuenta = (codigo: string) => lista.find((c) => c.codigo === codigo)!.id;
  const crear = async (tabla: 'sucursales' | 'turnos', titulo: string, orden: number) => (await conPostgres((bd) => (
    tabla === 'sucursales'
      ? bd<{ id: string }[]>`insert into public.sucursales (libro_id, nombre, orden) values (${libro}, ${titulo}, ${orden}) returning id`
      : bd<{ id: string }[]>`insert into public.turnos (libro_id, nombre, orden)
          values (${libro}, ${titulo}, ${orden}) returning id`)))[0].id;
  const sucursales: Record<string, string> = {};
  for (const [i, titulo] of dims.sucursales.entries()) sucursales[slug(titulo)] = await crear('sucursales', titulo, i + 1);
  const turnos: Record<string, string> = {};
  for (const [i, titulo] of dims.turnos.entries()) turnos[slug(titulo)] = await crear('turnos', titulo, i + 1);
  const mover = (fecha: string, codigo: string, importe: string, donde: Donde = {}) => {
    const sale = codigo.startsWith('5.') || codigo === '4.1.03';
    const [lado, contra] = sale ? ['debe', 'haber'] : ['haber', 'debe'];
    return escribir(`/api/v1/libros/${libro}/asientos`, {
      fecha, tipo: 'manual', motivo: 'Movimiento inventado 279',
      renglones: [{ cuenta_id: cuenta(codigo), [lado]: importe, ...donde }, { cuenta_id: cuenta('1.1.01.01'), [contra]: importe }],
    }, 201);
  };
  const cerrar = async (mes: string, nombreAprobador: string, conFoto: boolean | { sucursales: string[]; turnos: string[] } = true) => conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    const [{ autor }] = await tx<{ autor: string }[]>`select registrado_por as autor from public.asientos where libro_id = ${libro}::uuid limit 1`;
    const dims = conFoto === true ? { sucursales: Object.values(sucursales), turnos: Object.values(turnos) } : conFoto === false ? null : conFoto;
    const foto = dims && {
      sucursales: dims.sucursales.map((id, i) => ({ id, orden: i + 1, activa: true })),
      turnos: dims.turnos.map((id, i) => ({ id, orden: i + 1, activa: true })),
    };
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
        preparado_canal, aprobado_por, nombre_aprobador, aprobado_en, dimensiones_cierre)
      values (${libro}, ${`${mes}-01`}, 'ok', ${autor}, 'persona', 'app', ${autor}, ${nombreAprobador}, now(),
        ${foto === null ? null : tx.json(foto as never)})`;
  }));
  return { headers, libro, cuenta, mover, d: { ...sucursales, ...turnos }, sucursales, turnos, cerrar, operar };
}

const ruta = (libro: string, datos: Record<string, string>) => `/resultado?${new URLSearchParams({ libro, ...datos })}`;
const limpiar = (textos: string[]) => textos.map((t) => t.replaceAll('\u00a0', ' ').trim());
const fila = (page: Page, id: string) => page.locator(`tr[data-fila="${id}"]`);
const celdas = (filaDom: ReturnType<typeof fila>) => filaDom.locator('td').allTextContents();
const pesos = (centavos: string | bigint) => {
  const valor = BigInt(centavos), signo = valor < 0n, abs = signo ? -valor : valor;
  const entero = new Intl.NumberFormat('es-AR').format(abs / 100n);
  return `${signo ? '− ' : valor > 0n ? '+ ' : ''}$ ${entero},${(abs % 100n).toString().padStart(2, '0')}`;
};
const estadoDe = async (page: Page, headers: { Authorization: string }, libro: string, params: Record<string, string>) =>
  await (await page.request.get(`/api/v1/libros/${libro}/estado-resultados?${new URLSearchParams(params)}`, { headers })).json() as Promise<{
    meses: { meses?: unknown; subtotales: { F: { total_centavos: string; repartido_centavos: string } } }[];
    aportes: {
      filas: { sucursal_id: string | null; total_centavos: string; celdas: { turno_id: string | null; importe_centavos: string }[] }[];
      columnas: { turno_id: string | null; total_centavos: string }[];
      total_centavos: string; sin_repartir_centavos: string;
    };
    detalle_comun?: { importe_base_centavos: string; parte_centavos: string; partes_iguales: boolean }[];
    sucursales: { id: string; nombre: string }[]; turnos: { id: string; nombre: string }[];
  }>;

const bordeDerecho = (loc: Locator) => loc.evaluate((el) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent?.trim()) last = n as Text;
  if (!last) throw new Error('Sin texto visible');
  const rango = document.createRange();
  rango.selectNodeContents(last);
  return rango.getBoundingClientRect().right;
});
async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await cambiar.count()) await cambiar.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'claro' ? 'light' : 'dark');
}

async function capturar(page: Page, nombre: string) {
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho} px`).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: `${nombre}-${ancho}-${tema}.png`, animations: 'disabled', fullPage: true });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('EERR 7b-2 · brutas, aportes y su filtro, origen de lo común y compras comunes', async ({ page }, info) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Aportes');
  const { libro, d, mover, headers } = base;
  await mover('2026-11-02', '4.1.01', '300000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '4.1.01', '200000,00', { sucursal_id: d.centro, turno_id: d.tarde });
  await mover('2026-11-04', '4.1.01', '100000,00', { sucursal_id: d.norte, turno_id: d.manana });
  await mover('2026-11-05', '4.1.01', '100000,00', { sucursal_id: d.norte, turno_id: d.tarde });
  await mover('2026-11-06', '4.1.02', '50000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-07', '4.2.01', '20000,00', { sucursal_id: d.norte, turno_id: d.tarde });
  await mover('2026-11-08', '4.1.03', '10000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-09', '5.3.11', '20000,00', { turno_id: d.tarde });
  await mover('2026-11-10', '5.1.01', '30000,00', { comun_confirmado: true, motivo_comun: 'Compra de mercadería inventada' });

  const estado = await estadoDe(page, headers, libro, { meses: '2026-11' });
  await page.goto(ruta(libro, { mes: '2026-11' }));
  await expect(fila(page, 'brutas')).toBeVisible();
  expect(limpiar(await celdas(fila(page, 'brutas')))).toEqual(['+ $ 770.000,00', '101,3 %']);
  expect(limpiar(await celdas(fila(page, 'F')))).toEqual(['+ $ 710.000,00', '93,4 %']);
  expect(await fila(page, 'brutas').locator('th').evaluate((el) => getComputedStyle(el).fontStyle)).toBe('italic');
  await expect(fila(page, 'brutas').locator('button')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'De dónde sale la parte de lo común' })).toHaveCount(0);

  const compras = page.locator('[data-compras-comunes]');
  await expect(compras).toContainText('Compras comunes a todos los locales:');
  await expect(compras).toContainText('$ 30.000,00');
  expect((await compras.innerText()).trim().endsWith('.')).toBe(true);
  await expect(compras.getByRole('link', { name: '1 en noviembre 2026' })).toHaveAttribute('href',
    `/movimientos?${new URLSearchParams({ libro, desde: '2026-11-01', hasta: '2026-11-30', comun_confirmado: 'true' })}`);
  await compras.getByRole('link', { name: '1 en noviembre 2026' }).click();
  await expect(page).toHaveURL((u) => u.pathname === '/movimientos' && u.searchParams.get('comun_confirmado') === 'true');
  await expect(page.locator('#filtro-comunes')).toHaveValue('true');
  await page.goBack();
  const tablaMatriz = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  await expect(tablaMatriz.locator('thead th')).toHaveText(['Sucursal', 'Mañana', 'Tarde', 'Total']);
  const filasMatriz = tablaMatriz.locator('tbody tr');
  const nombreSuc = Object.fromEntries(estado.sucursales.map((s) => [s.id, s.nombre]));
  const nombreTurno = Object.fromEntries(estado.turnos.map((t) => [t.id, t.nombre]));
  for (const [i, f] of estado.aportes.filas.entries()) {
    const row = filasMatriz.nth(i);
    await expect(row.locator('th')).toHaveText(nombreSuc[f.sucursal_id!]);
    expect(limpiar(await row.locator('td').allTextContents())).toEqual([
      ...estado.aportes.columnas.map((c) => pesos(f.celdas.find((x) => x.turno_id === c.turno_id)!.importe_centavos)),
      pesos(f.total_centavos),
    ]);
  }
  const totalEsperado = pesos(BigInt(estado.aportes.total_centavos) + BigInt(estado.aportes.sin_repartir_centavos));
  expect(limpiar(await filasMatriz.last().locator('td').allTextContents()).at(-1)).toBe(totalEsperado);
  expect(limpiar([(await filasMatriz.last().locator('td').last().textContent())!])[0])
    .toBe(limpiar(await celdas(fila(page, 'F'))).at(-2));
  for (const [i, c] of estado.aportes.columnas.entries()) {
    expect(nombreTurno[c.turno_id!]).toBeTruthy();
    expect(limpiar([(await filasMatriz.last().locator('td').nth(i).textContent())!])[0]).toBe(pesos(c.total_centavos));
  }
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveText(totalEsperado);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveText(totalEsperado);
  await capturar(page, info.outputPath('7b2-resultado'));

  const celda = filasMatriz.nth(0).locator('td').nth(0).getByRole('link');
  const montoCelda = limpiar([(await celda.textContent())!])[0];
  await celda.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado de Centro, Mañana' })).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.get('libro')).toBe(libro);
  expect(url.searchParams.get('sucursal')).toBe(d.centro);
  expect(url.searchParams.get('turno')).toBe(d.manana);
  expect(limpiar([(await celdas(fila(page, 'F')))[2]])[0]).toBe(montoCelda);
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).locator('.er-celda[aria-current="true"]')).toHaveText(montoCelda);

  const comun = page.getByRole('region', { name: 'De dónde sale la parte de lo común' });
  await expect(comun).toBeVisible();
  await expect(comun).toContainText('Costo de mercadería vendida');
  await expect(comun).toContainText('Todo el negocio');
  await expect(comun).toContainText('− $ 30.000,00');
  const filtrado = await estadoDe(page, headers, libro, { meses: '2026-11', sucursal_id: d.centro, turno_id: d.manana });
  await expect(comun.locator('[data-suma-comun]')).toHaveText(pesos(filtrado.meses[0].subtotales.F.repartido_centavos));
  await capturar(page, info.outputPath('7b2-comun'));

  await page.goto(ruta(libro, { desde: '2026-10', hasta: '2026-11', sucursal: d.centro }));
  await expect(page.getByRole('heading', { name: 'De dónde sale la parte de lo común' })).toHaveCount(0);
});

test('EERR 7b-2 · avisos con mes abierto y cerrado, enlaces al Libro diario y texto del motor', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Avisos');
  const { libro, d, mover, cerrar } = base;
  for (const mes of ['2026-11', '2026-10']) {
    await mover(`${mes}-02`, '4.1.01', '100000,00', { sucursal_id: d.centro });
    await mover(`${mes}-03`, '4.1.03', '150000,00', { sucursal_id: d.centro, turno_id: d.manana });
    await mover(`${mes}-04`, '5.1.01', '10000,00', { turno_id: d.manana });
  }
  await cerrar('2026-10', 'Titular 279 Avisos');

  await page.goto(ruta(libro, { mes: '2026-11' }));
  const abierto = page.locator('details.er-aviso');
  await abierto.locator('summary').click();
  await expect(abierto).toContainText('Las ventas netas del mes no son positivas (descuentos, devoluciones o anulaciones).');
  const turnoAbierto = abierto.locator('li').filter({ hasText: 'Ventas sin turno' });
  await expect(turnoAbierto.locator('a')).toHaveText('Asignar turno');
  const hrefTurno = new URL((await turnoAbierto.locator('a').getAttribute('href'))!, 'http://x');
  expect(hrefTurno.searchParams.get('turno_id')).toBe('sin_turno');
  expect(hrefTurno.searchParams.get('desde')).toBe('2026-11-01');
  expect(hrefTurno.searchParams.get('hasta')).toBe('2026-11-30');
  const sucursalAbierta = abierto.locator('li').filter({ hasText: 'Falta asignar sucursal' });
  await expect(sucursalAbierta.locator('a')).toHaveText('Asignar sucursal');
  const hrefSucursal = new URL((await sucursalAbierta.locator('a').getAttribute('href'))!, 'http://x');
  expect(hrefSucursal.searchParams.get('sucursal_id')).toBe('sin_asignar');
  expect(hrefSucursal.searchParams.get('desde')).toBe('2026-11-01');
  await turnoAbierto.locator('a').click();
  await expect(page).toHaveURL((u) => u.pathname === '/movimientos' && u.searchParams.get('turno_id') === 'sin_turno');
  await expect(page.locator('#filtro-turno')).toHaveValue('sin_turno');
  await page.goBack();

  await page.goto(ruta(libro, { mes: '2026-10' }));
  const cerrado = page.locator('details.er-aviso');
  await cerrado.locator('summary').click();
  await expect(cerrado).toContainText('Las ventas netas del mes no son positivas (descuentos, devoluciones o anulaciones).');
  const turnoCerrado = cerrado.locator('li').filter({ hasText: 'Ventas sin turno' });
  await expect(turnoCerrado.locator('a')).toHaveText('Ver en el Libro diario');
  const hrefTurnoCerrado = new URL((await turnoCerrado.locator('a').getAttribute('href'))!, 'http://x');
  expect(hrefTurnoCerrado.searchParams.get('turno_id')).toBe('sin_turno');
  expect(hrefTurnoCerrado.searchParams.get('desde')).toBe('2026-10-01');
  expect(hrefTurnoCerrado.searchParams.get('hasta')).toBe('2026-10-31');
  const sucursalCerrada = cerrado.locator('li').filter({ hasText: 'Falta asignar sucursal' });
  await expect(sucursalCerrada.locator('a')).toHaveText('Ver en el Libro diario');
  const hrefSucursalCerrada = new URL((await sucursalCerrada.locator('a').getAttribute('href'))!, 'http://x');
  expect(hrefSucursalCerrada.searchParams.get('sucursal_id')).toBe('sin_asignar');
  expect(hrefSucursalCerrada.searchParams.get('desde')).toBe('2026-10-01');
});

test('EERR 7b-2 · la frase del reparto nombra las dimensiones usadas y no las inactivas', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Frase', {
    sucursales: ['Centro', 'Norte', 'Sur'], turnos: ['Mañana', 'Tarde', 'Noche'],
  });
  const { libro, d, mover } = base;
  await conPostgres(async (bd) => {
    await bd`update public.sucursales set activa = false where id = ${d.sur}`;
    await bd`update public.turnos set activa = false where id = ${d.noche}`;
  });
  await mover('2026-11-02', '5.3.01', '90000,00');

  await page.goto(ruta(libro, { mes: '2026-11' }));
  const firme = page.getByRole('note').filter({ hasText: 'no tiene ventas: lo común se repartió en partes iguales' });
  await expect(firme).toContainText('entre las sucursales Centro y Norte y, dentro de cada una, entre los turnos Mañana y Tarde');
  await expect(firme).not.toContainText('Sur');
  await expect(firme).not.toContainText('Noche');
  const matriz = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' });
  await expect(matriz).not.toContainText('Sur');
  await expect(matriz).not.toContainText('Noche');
});

test('EERR 7b-2 · solo sucursales: tabla de una dimensión y filtro sin turno', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Sucursales', { sucursales: ['Centro', 'Norte'], turnos: [] });
  const { libro, d, mover, headers } = base;
  await mover('2026-11-02', '4.1.01', '60000,00', { sucursal_id: d.centro });
  await mover('2026-11-03', '4.1.01', '40000,00', { sucursal_id: d.norte });
  await mover('2026-11-04', '5.3.11', '10000,00', { sucursal_id: d.centro });
  const estado = await estadoDe(page, headers, libro, { meses: '2026-11' });
  await page.goto(ruta(libro, { mes: '2026-11' }));
  const tabla = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  await expect(tabla.locator('thead th')).toHaveText(['Sucursal', 'Total']);
  await expect(tabla.locator('tbody th')).toHaveText(['Centro', 'Norte', 'Total']);
  const links = tabla.locator('tbody .er-celda');
  for (const [i, f] of estado.aportes.filas.entries()) await expect(links.nth(i)).toHaveText(pesos(f.total_centavos));
  await expect(links.last()).toHaveText(pesos(estado.aportes.total_centavos));
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveText(pesos(estado.aportes.total_centavos));
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveText(pesos(estado.aportes.total_centavos));
  await capturar(page, info.outputPath('7b2-solo-sucursales'));
  const monto = limpiar([(await links.first().textContent())!])[0];
  await links.first().click();
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveText(monto);
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado de Centro' })).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.get('sucursal')).toBe(d.centro);
  expect(url.searchParams.get('turno')).toBeNull();
  expect(limpiar([(await celdas(fila(page, 'F')))[2]])[0]).toBe(monto);
});

test('EERR 7b-2 · solo turnos: tabla de una dimensión y filtro sin sucursal', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Turnos', { sucursales: [], turnos: ['Mañana', 'Tarde'] });
  const { libro, d, mover, headers } = base;
  await mover('2026-11-02', '4.1.01', '60000,00', { turno_id: d.manana });
  await mover('2026-11-03', '4.1.01', '40000,00', { turno_id: d.tarde });
  await mover('2026-11-04', '5.3.11', '10000,00', { turno_id: d.tarde });
  const estado = await estadoDe(page, headers, libro, { meses: '2026-11' });
  await page.goto(ruta(libro, { mes: '2026-11' }));
  const tabla = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  await expect(tabla.locator('thead th')).toHaveText(['Turno', 'Total']);
  await expect(tabla.locator('tbody th')).toHaveText(['Mañana', 'Tarde', 'Total']);
  const links = tabla.locator('tbody .er-celda');
  for (const [i, c] of estado.aportes.columnas.entries()) await expect(links.nth(i)).toHaveText(pesos(c.total_centavos));
  await expect(links.last()).toHaveText(pesos(estado.aportes.total_centavos));
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveText(pesos(estado.aportes.total_centavos));
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveText(pesos(estado.aportes.total_centavos));
  await capturar(page, info.outputPath('7b2-solo-turnos'));
  const monto = limpiar([(await links.nth(1).textContent())!])[0];
  await links.nth(1).click();
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveText(monto);
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado de Tarde' })).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.get('turno')).toBe(d.tarde);
  expect(url.searchParams.get('sucursal')).toBeNull();
  expect(limpiar([(await celdas(fila(page, 'F')))[2]])[0]).toBe(monto);
});

test('EERR 7b-2 · sin repartir en la tabla de aportes', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Sin Repartir');
  const { libro, d, mover, cerrar } = base;
  await mover('2026-10-02', '5.3.01', '90000,00');
  await cerrar('2026-10', 'Titular 279 Sin Repartir', false);
  await mover('2026-11-02', '4.1.01', '300000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '4.1.01', '200000,00', { sucursal_id: d.norte, turno_id: d.tarde });
  await page.goto(ruta(libro, { desde: '2026-10', hasta: '2026-11' }));
  const tabla = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  const sinRepartir = tabla.getByRole('row').filter({ hasText: 'Sin repartir' });
  await expect(sinRepartir).toContainText('− $ 90.000,00');
  expect(await tabla.locator('tbody th').allTextContents()).toEqual(['Centro', 'Norte', 'Sin repartir', 'Total']);
  await capturar(page, info.outputPath('7b2-sin-repartir'));
  await page.setViewportSize({ width: 375, height: 812 });
  const tel = page.locator('.er-matriz-tel');
  await expect(tel.locator('li.er-fila-total')).toHaveCount(3);
  const ultima = tel.locator('ul').last();
  await expect(ultima.locator('li.er-sin-repartir + li.er-fila-total')).toHaveCount(1);
  const alto = await ultima.locator('li.er-sin-repartir').evaluate((el) => el.getBoundingClientRect().height);
  expect(alto).toBeGreaterThanOrEqual(44);
});

test('EERR 7b-2 · un único local con un turno no muestra la tabla de aportes', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Único', { sucursales: ['Centro'], turnos: ['Mañana'] });
  const { libro, d, mover } = base;
  await mover('2026-11-02', '4.1.01', '60000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '5.3.11', '10000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await page.goto(ruta(libro, { mes: '2026-11' }));
  await expect(fila(page, 'F')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Quién aporta a la utilidad neta' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' })).toHaveCount(0);
  await capturar(page, info.outputPath('7b2-unico'));
});

test('EERR 7b-2 · rango mixto: una sola fila Total, Sin sucursal sin enlace y un solo aria-current', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Mixto');
  const { libro, d, mover, cerrar, headers } = base;
  await mover('2026-10-05', '4.1.01', '100000,00', { turno_id: d.manana });
  await cerrar('2026-10', 'Titular 279 Mixto', { sucursales: [], turnos: [d.manana, d.tarde] });
  await mover('2026-11-02', '4.1.01', '200000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '4.1.01', '100000,00', { sucursal_id: d.norte, turno_id: d.tarde });
  const rango = { desde: '2026-10', hasta: '2026-11' };
  const estado = await estadoDe(page, headers, libro, { meses: '2026-10,2026-11' });
  expect(estado.aportes.filas.map((f) => f.sucursal_id)).toContain(null);
  expect(estado.aportes.filas).toHaveLength(3);
  await page.goto(ruta(libro, rango));
  const tabla = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  await expect(tabla.locator('tbody th')).toHaveText(['Centro', 'Norte', 'Sin sucursal', 'Total']);
  await expect(tabla.getByRole('rowheader', { name: 'Total', exact: true })).toHaveCount(1);
  const filaSin = tabla.locator('tbody tr').filter({ has: page.locator('th', { hasText: 'Sin sucursal' }) });
  await expect(filaSin).toHaveCount(1);
  await expect(filaSin.locator('a')).toHaveCount(0);
  await expect(filaSin.locator('[aria-current]')).toHaveCount(0);
  const sin = estado.aportes.filas.find((f) => f.sucursal_id === null)!;
  expect(limpiar(await filaSin.locator('td').allTextContents())).toEqual([
    ...estado.aportes.columnas.map((c) => pesos(sin.celdas.find((x) => x.turno_id === c.turno_id)!.importe_centavos)),
    pesos(sin.total_centavos),
  ]);
  const totalMixto = pesos(BigInt(estado.aportes.total_centavos) + BigInt(estado.aportes.sin_repartir_centavos));
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveText(totalMixto);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveText(totalMixto);
  await expect(tabla.locator('tbody tr.er-fila-total [aria-current="true"]')).toHaveCount(1);
  await capturar(page, info.outputPath('7b2-mixto'));
  await page.goto(ruta(libro, { ...rango, sucursal: d.centro, turno: d.manana }));
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('.er-matriz-tel [aria-current="true"]')).toHaveCount(1);
  const centroManana = estado.aportes.filas.find((f) => f.sucursal_id === d.centro)!
    .celdas.find((c) => c.turno_id === d.manana)!.importe_centavos;
  await expect(page.locator('.er-matriz-marco [aria-current="true"]')).toHaveText(pesos(centroManana));
});

test('EERR 7b-2 · sin sucursales ni turnos con movimientos no muestra la tarjeta de aportes', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Sin Dimensiones', { sucursales: [], turnos: [] });
  const { libro, mover, headers } = base;
  await mover('2026-11-02', '4.1.01', '60000,00');
  await mover('2026-11-03', '5.3.11', '10000,00');
  const estado = await estadoDe(page, headers, libro, { meses: '2026-11' });
  expect(BigInt(estado.aportes.sin_repartir_centavos)).not.toBe(0n);
  await page.goto(ruta(libro, { mes: '2026-11' }));
  await expect(fila(page, 'F')).toContainText('+ $ 50.000,00');
  await expect(page.getByRole('heading', { name: 'Quién aporta a la utilidad neta' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' })).toHaveCount(0);
});

test('EERR 7b-2 · un local con dos turnos usa tabla de una dimensión', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Un Local Dos Turnos', { sucursales: ['Centro'], turnos: ['Mañana', 'Tarde'] });
  const { libro, d, mover, headers } = base;
  await mover('2026-11-02', '4.1.01', '60000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '4.1.01', '40000,00', { sucursal_id: d.centro, turno_id: d.tarde });
  const estado = await estadoDe(page, headers, libro, { meses: '2026-11' });
  expect(estado.aportes.filas).toHaveLength(1);
  expect(estado.aportes.columnas).toHaveLength(2);
  await page.goto(ruta(libro, { mes: '2026-11' }));
  const tabla = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  await expect(tabla.locator('thead th')).toHaveText(['Turno', 'Total']);
  await expect(tabla.locator('tbody th')).toHaveText(['Mañana', 'Tarde', 'Total']);
  const links = tabla.locator('tbody .er-celda');
  for (const [i, c] of estado.aportes.columnas.entries()) await expect(links.nth(i)).toHaveText(pesos(c.total_centavos));
  await expect(links.last()).toHaveText(pesos(estado.aportes.total_centavos));
  await capturar(page, info.outputPath('7b2-una-dimension-dos-turnos'));
});

test('EERR 7b-2 · un local, un turno y ventas sin turno usa una dimensión con Sin turno', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Un Local Un Turno', { sucursales: ['Centro'], turnos: ['Mañana'] });
  const { libro, d, mover, headers } = base;
  await mover('2026-11-02', '4.1.01', '60000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '4.1.01', '30000,00', { sucursal_id: d.centro });
  const estado = await estadoDe(page, headers, libro, { meses: '2026-11' });
  expect(estado.aportes.filas).toHaveLength(1);
  expect(estado.aportes.columnas.map((c) => c.turno_id)).toEqual([d.manana, null]);
  await page.goto(ruta(libro, { mes: '2026-11' }));
  const tabla = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  await expect(tabla.locator('thead th')).toHaveText(['Turno', 'Total']);
  await expect(tabla.locator('tbody th')).toHaveText(['Mañana', 'Sin turno', 'Total']);
  const links = tabla.locator('tbody .er-celda');
  for (const [i, c] of estado.aportes.columnas.entries()) await expect(links.nth(i)).toHaveText(pesos(c.total_centavos));
  await expect(links.last()).toHaveText(pesos(estado.aportes.total_centavos));
  await capturar(page, info.outputPath('7b2-una-dimension-sin-turno'));
});

test('EERR 7b-2 · origen de lo común: frase de mezcla, de partes iguales y de ventas', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Mezcla');
  const { libro, d, mover, headers } = base;
  await mover('2026-11-02', '4.1.01', '100000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '5.1.01', '30000,00', { comun_confirmado: true, motivo_comun: 'Compra común inventada con ventas' });
  await mover('2026-11-04', '5.3.11', '10000,00', { turno_id: d.tarde });
  const api = await estadoDe(page, headers, libro, { meses: '2026-11', sucursal_id: d.centro });
  expect(api.detalle_comun?.map((x) => x.partes_iguales).sort()).toEqual([false, true]);
  const comun = page.getByRole('region', { name: 'De dónde sale la parte de lo común' });
  await page.goto(ruta(libro, { mes: '2026-11', sucursal: d.centro }));
  await expect(comun.locator('p.ayuda')).toHaveText('Cada importe común se reparte según las ventas del mes, ya descontados los descuentos. Donde no hubo ventas, se dividió en partes iguales y queda marcado. Esto es lo que le tocó a Centro.');
  await expect(comun.locator('li')).toHaveCount(3);
  await capturar(page, info.outputPath('7b2-frase-mezcla'));
  await page.goto(ruta(libro, { mes: '2026-11', sucursal: d.norte }));
  await expect(comun.locator('p.ayuda')).toHaveText('Donde se reparte no hubo ventas, así que cada importe común se dividió en partes iguales. Esto es lo que le tocó a Norte.');
  await capturar(page, info.outputPath('7b2-frase-iguales'));
  await page.goto(ruta(libro, { mes: '2026-11', sucursal: d.centro, turno: d.manana }));
  await expect(comun.locator('p.ayuda')).toHaveText('Cada importe común se reparte según las ventas del mes, ya descontados los descuentos. Esto es lo que le tocó a Centro, Mañana.');
  await capturar(page, info.outputPath('7b2-frase-ventas'));
});

test('EERR 7b-2 · alineación de importes y total igual a la utilidad neta que se ve', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Alineación');
  const { libro, d, mover, cerrar, headers } = base;
  await mover('2026-10-02', '5.3.01', '90000,00');
  await cerrar('2026-10', 'Titular 279 Alineación', false);
  await mover('2026-11-02', '4.1.01', '300000,00', { sucursal_id: d.centro, turno_id: d.manana });
  await mover('2026-11-03', '4.1.01', '200000,00', { sucursal_id: d.norte, turno_id: d.tarde });
  const estado = await estadoDe(page, headers, libro, { meses: '2026-10,2026-11' });
  expect(BigInt(estado.aportes.sin_repartir_centavos)).not.toBe(0n);
  await page.goto(ruta(libro, { desde: '2026-10', hasta: '2026-11' }));
  const tabla = page.getByRole('region', { name: 'Quién aporta a la utilidad neta, tabla' }).getByRole('table');
  await expect(tabla.getByRole('rowheader', { name: 'Sin repartir' })).toBeVisible();
  const cabeceras = tabla.locator('thead th');
  const filas = tabla.locator('tbody tr');
  const cantidadColumnas = await cabeceras.count();
  const cantidadFilas = await filas.count();
  for (let col = 1; col < cantidadColumnas; col++) {
    const bordeTitulo = await bordeDerecho(cabeceras.nth(col));
    for (let r = 0; r < cantidadFilas; r++) {
      const borde = await bordeDerecho(filas.nth(r).locator('td').nth(col - 1));
      expect(Math.abs(borde - bordeTitulo), `columna ${col}, fila ${r}`).toBeLessThanOrEqual(2);
    }
  }
  const total = limpiar([(await tabla.locator('tbody tr.er-fila-total td').last().textContent())!])[0];
  expect(total).toBe(limpiar(await celdas(fila(page, 'F'))).at(-2));
  expect(total).toBe(pesos(BigInt(estado.aportes.total_centavos) + BigInt(estado.aportes.sin_repartir_centavos)));
});

test('EERR 7b-2 · compra común con reversa en otro mes muestra su línea en negativo', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page, 'Titular 279 Reversa');
  const { libro, mover, headers } = base;
  const compra = await mover('2026-11-04', '5.1.01', '30000,00', {
    comun_confirmado: true, motivo_comun: 'Compra común con reversa inventada',
  }) as { id: string };
  const reversa = await page.request.post(`/api/v1/asientos/${encodeURIComponent(compra.id)}/reversa`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: { fecha: '2026-12-05', motivo: 'Reversa de compra común inventada' },
  });
  expect(reversa.status(), await reversa.text()).toBe(201);
  await page.goto(ruta(libro, { desde: '2026-11', hasta: '2026-12' }));
  const compras = page.locator('[data-compras-comunes]');
  await expect(compras).toContainText('1 en noviembre 2026 ($ 30.000,00) y 1 en diciembre 2026 (− $ 30.000,00).');
  await expect(compras.locator('.er-negativo')).toHaveText('− $ 30.000,00');
  await expect(compras.getByRole('link', { name: '1 en diciembre 2026' })).toHaveAttribute('href',
    `/movimientos?${new URLSearchParams({ libro, desde: '2026-12-01', hasta: '2026-12-31', comun_confirmado: 'true' })}`);
});
