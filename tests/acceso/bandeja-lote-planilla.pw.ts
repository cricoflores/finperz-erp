// R1.4d (#221): lote importado en la bandeja, pases entre cuentas propias, descarte, confirmación parcial y paginada.
// Todos los datos son inventados (Café Inventado, Caja, Banco Norte).
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type CuentaApi = { id: string; codigo: string; nombre: string; tipo: string };
type AsientoApi = {
  id: string; tipo: string; fecha: string;
  renglones: { cuenta_id: string; debe_centavos: string; haber_centavos: string }[];
};

const usuarioDeToken = (token: string) =>
  (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;

const csv = (filas: string[][]) => ['Día;Motivo;Importe;Cuenta', ...filas.map((f) => f.join(';'))].join('\n');

async function preparar(page: Page) {
  await completarIngreso(page, 'Titular Lote Inventado');
  const token = await tokenDePrueba(page);
  const headers = { Authorization: `Bearer ${token}` };
  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' | 'patch' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (operacion: string, data: object) => escribir(`/app/operaciones/${operacion}`, data);
  await operar('responder_vos', { nombre: 'Titular Lote Inventado', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: `Café Inventado ${randomUUID().slice(0, 5)}`,
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  const { sujeto_id: sujeto, libro_id: libro } = negocio;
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
    libro_id: libro, fecha_arranque: '2026-10-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const api = `/api/v1/libros/${libro}`;
  async function consultar<T>(ruta: string): Promise<T> {
    const res = await page.request.get(api + ruta, { headers });
    expect(res.status(), ruta).toBe(200);
    return res.json() as Promise<T>;
  }
  const iniciales = await consultar<CuentaApi[]>('/cuentas');
  const caja = iniciales.find((c) => c.codigo === '1.1.01.01')!;
  await escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'bancos', nombre: 'Banco Norte', moneda: 'ARS' }, 201);
  const cuentas = await consultar<CuentaApi[]>('/cuentas');
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;
  const banco = cuentas.find((c) => c.nombre === 'Banco Norte')!;
  async function importar(nombre_archivo: string, filas: string[][], extra: object = {}) {
    return escribir(`${api}/importaciones/planilla`, {
      nombre_archivo, contenido_base64: Buffer.from(csv(filas)).toString('base64'),
      mapeo: { fecha: 0, motivo: 1, importe: 2, cuenta: 3 }, ...extra,
    }, 201) as Promise<{ id: string; importadas: number }>;
  }
  async function ensenarReglas(reglas: { motivo: string; patron: string; codigo: string }[]) {
    const { importadas } = await importar('reglas-inventadas.csv',
      reglas.map((r, i) => [`0${i + 1}/10/2026`, r.motivo, '-1,00', 'Efectivo en poder (caja)']));
    expect(importadas).toBe(reglas.length);
    const pendientes = await consultar<{ id: string; concepto: string }[]>('/propuestas?estado=pendiente');
    const ids: string[] = [];
    for (const regla of reglas) {
      const propuesta = pendientes.find((p) => p.concepto === regla.motivo);
      expect(propuesta, regla.motivo).toBeDefined();
      await operar('corregir_propuesta', {
        propuesta_id: propuesta!.id, contrapartida_id: porCodigo(regla.codigo).id, ensenar_regla: regla.patron,
      });
      ids.push(propuesta!.id);
    }
    await operar('confirmar_propuestas', { libro_id: libro, propuestas: ids });
  }
  return {
    token, headers, sujeto, libro, api, escribir, operar, consultar, importar, ensenarReglas,
    caja, banco, porCodigo,
  };
}

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const boton = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await boton.count()) await boton.click();
  await expect(boton).toHaveCount(0);
}

async function cerrarMes(libro: string, usuarioId: string, fechaMes: string) {
  await conPostgres(async (bd) => {
    await bd`alter table public.periodos disable trigger user`;
    await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, ${fechaMes}::date, 'ok', ${usuarioId}, 'persona', 'app', ${usuarioId}, 'Titular Lote Inventado', now())`;
    await bd`alter table public.periodos enable trigger user`;
  });
}

const REGLAS_LOTE = [
  { motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' },
  { motivo: 'Compra de prueba', patron: 'compra', codigo: '5.1.01' },
  { motivo: 'Catering de prueba', patron: 'catering', codigo: '4.1.02' },
  { motivo: 'Viandas de prueba', patron: 'viandas', codigo: '4.1.01' },
];

const FILAS_LOTE = [
  ['03/11/2026', 'Alquiler del local', '-45.000,00', 'Banco Norte'],
  ['04/11/2026', 'Compra de café y leche', '-12.850,00', 'Efectivo en poder (caja)'],
  ['05/11/2026', 'Cobro de catering', '85.000,00', 'Banco Norte'],
  ['07/11/2026', 'Venta de viandas', '32.000,00', 'Efectivo en poder (caja)'],
  ['10/11/2026', 'Reposición de caja', '5.000,00', 'Efectivo en poder (caja)'],
  ['11/11/2026', 'Internet del local', '-18.900,00', 'Banco Norte'],
];

test('Lote importado · contadores, pase entre cuentas propias, capturas, confirmación parcial y descarte', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, banco, caja, consultar, importar, ensenarReglas } = await preparar(page);
  await ensenarReglas(REGLAS_LOTE);
  const importado = await importar('lote-planilla-inventado.csv', FILAS_LOTE);
  expect(importado.importadas).toBe(6);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);

  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu.getByRole('link', { name: 'Bandeja, 6 pendientes', exact: true })).toBeVisible();
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote).toBeVisible();
  await expect(lote.getByText('lote-planilla-inventado.csv', { exact: true })).toBeVisible();
  await expect(lote).toContainText(/Importado el \d{2}\/\d{2}\/\d{4} a las \d{2}:\d{2}/);
  await expect(lote.getByRole('heading', { name: '6 movimientos de una planilla.' })).toBeVisible();
  await expect(lote.getByText('4 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  await expect(lote).toContainText('confirmá una y descartá la otra con «Descartar». Si confirmás las dos, el pase queda dos veces en el libro.');
  const tabla = lote.getByRole('table', { name: 'Movimientos del lote importado' });
  await expect(tabla.getByRole('columnheader')).toHaveText([
    'Fecha', 'Motivo', 'Importe', 'Cuenta o medio de pago', 'Cuenta contable',
  ]);
  await expect(tabla.locator('tbody tr')).toHaveCount(6);
  await expect(tabla.locator('tbody tr').first().getByRole('cell')).toHaveCount(5);
  await expect(lote.getByText('Sugerida por regla', { exact: true })).toHaveCount(4);
  await expect(lote.getByRole('button', { name: 'Confirmar los 4 con cuenta', exact: true })).toBeEnabled();

  const fila = (motivo: string) => tabla.locator('tbody tr').filter({ hasText: motivo });
  const alquiler = fila('Alquiler del local');
  await expect(alquiler.getByRole('cell').nth(0)).toContainText('03/11/2026');
  await expect(alquiler.getByRole('cell').nth(2)).toContainText('− $ 45.000,00');
  await expect(fila('Cobro de catering').getByRole('cell').nth(2)).toContainText('+ $ 85.000,00');
  await expect(alquiler.getByRole('cell').nth(3)).toContainText('Banco Norte');

  // Asignar una quinta cuenta cambia el botón y volver a «Sin asignar» lo devuelve a cuatro.
  const reposicion = fila('Reposición de caja');
  const selectReposicion = reposicion.getByRole('combobox', { name: /^Cuenta contable para Reposición de caja del \d{2}\/\d{2}\/\d{4}$/ });
  await expect(selectReposicion).toHaveValue('');
  await selectReposicion.selectOption(banco.id);
  await expect(lote.getByText('5 con cuenta · 1 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('button', { name: 'Confirmar los 5 con cuenta', exact: true })).toBeEnabled();
  await selectReposicion.selectOption('');
  await expect(lote.getByText('4 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('button', { name: 'Confirmar los 4 con cuenta', exact: true })).toBeEnabled();
  await expect(fila('Internet del local').getByRole('combobox')).toHaveValue('');

  // Pase entre cuentas propias: la misma cuenta de origen no se ofrece y sí las demás cuentas de dinero.
  const opciones = await selectReposicion.locator('option').evaluateAll((els) =>
    els.map((e) => ({ valor: (e as HTMLOptionElement).value, texto: e.textContent, grupo: (e.parentElement as HTMLOptGroupElement).label })));
  expect(opciones.some((o) => o.valor === caja.id)).toBe(false);
  expect(opciones.some((o) => o.valor === banco.id && o.texto?.includes('Banco Norte'))).toBe(true);
  const grupos = [...new Set(opciones.map((o) => o.grupo).filter(Boolean))];
  expect(grupos).toEqual(expect.arrayContaining([
    'Egresos', 'Ingresos', 'Activos, pasivos y patrimonio', 'Otras cuentas de dinero (pase entre cuentas propias)',
  ]));
  expect(opciones.find((o) => o.valor === banco.id)!.grupo).toBe('Otras cuentas de dinero (pase entre cuentas propias)');
  // Un rubro de resultado usa el nombre real del plan de cuentas vigente.
  expect(opciones.some((o) => o.texto?.includes('Costo de mercadería vendida'))).toBe(true);

  // Capturas reales: escritorio y los dos celulares, claro y oscuro, sin desborde ni scroll interno.
  for (const [ancho, alto] of [[1280, 900], [375, 812], [390, 844]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
      if (ancho === 1280) {
        const desplazamiento = await lote.locator('.tabla-scroll').evaluate((e) => e.scrollWidth - e.clientWidth);
        expect(desplazamiento, 'En escritorio la tabla del lote no tiene scroll horizontal interno.').toBeLessThanOrEqual(1);
      }
      await lote.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`lote-planilla-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Confirmación parcial: se confirman las 4 con cuenta y las 2 sin asignar siguen pendientes.
  const asientosAntes = await consultar<AsientoApi[]>('/asientos');
  await lote.getByRole('button', { name: 'Confirmar los 4 con cuenta', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (2)', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Bandeja, 2 pendientes', exact: true })).toBeVisible();
  await expect(lote.getByText('0 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('status')).toHaveText('Se confirmaron 4 movimientos.');
  await expect(lote.getByRole('button', { name: 'Confirmar los 0 con cuenta', exact: true })).toBeDisabled();
  await expect(lote.getByRole('combobox')).toHaveCount(2);
  const asientosDespues = await consultar<AsientoApi[]>('/asientos');
  const nuevos = asientosDespues.filter((a) => !asientosAntes.some((b) => b.id === a.id));
  expect(nuevos).toHaveLength(4);
  for (const asiento of nuevos) {
    const debe = asiento.renglones.reduce((s, r) => s + BigInt(r.debe_centavos), 0n);
    const haber = asiento.renglones.reduce((s, r) => s + BigInt(r.haber_centavos), 0n);
    expect([debe, haber]).toEqual([haber, haber]);
    expect(debe).toBeGreaterThan(0n);
  }
  await expect(lote.getByText('Alquiler del local', { exact: true })).toHaveCount(0);

  await page.goto(`/movimientos?libro=${libro}&desde=2026-11-01&hasta=2026-11-30`);
  const diario = page.getByRole('table', { name: 'Libro diario' });
  await expect(diario.locator('tbody tr')).toHaveCount(4);
  for (const motivo of ['Alquiler del local', 'Compra de café y leche', 'Cobro de catering', 'Venta de viandas']) {
    await expect(diario.getByText(motivo, { exact: true })).toBeVisible();
  }
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  await expect(lote).toBeVisible();

  // Descartar una fila con confirmación simple: no toca la otra pendiente ni los asientos confirmados.
  const internet = fila('Internet del local');
  await internet.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(internet.getByText('¿Descartar esta fila?', { exact: true })).toBeVisible();
  await expect(lote.getByRole('combobox')).toHaveCount(2);
  await internet.getByRole('button', { name: 'Sí, descartar', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (1)', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Bandeja, 1 pendiente', exact: true })).toBeVisible();
  await expect(lote.getByText('Internet del local', { exact: true })).toHaveCount(0);
  await expect(lote.getByText('Reposición de caja', { exact: true })).toBeVisible();
  expect(await consultar<AsientoApi[]>('/asientos')).toEqual(asientosDespues);

  // El pase asignado ahora sí confirma: Caja suma +$ 5.000,00 y Banco Norte resta −$ 5.000,00 en sus mayores.
  const mayorCajaAntes = await consultar<{ saldo_final_centavos: string }>(`/cuentas/${caja.id}/mayor?mes=2026-11`);
  const mayorBancoAntes = await consultar<{ saldo_final_centavos: string }>(`/cuentas/${banco.id}/mayor?mes=2026-11`);
  const reposicionActual = fila('Reposición de caja');
  await reposicionActual.getByRole('combobox', { name: /^Cuenta contable para Reposición de caja del \d{2}\/\d{2}\/\d{4}$/ }).selectOption(banco.id);
  await expect(lote.getByText('1 con cuenta · 0 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('button', { name: 'Confirmar 1 con cuenta', exact: true })).toBeEnabled();
  await lote.getByRole('button', { name: 'Confirmar 1 con cuenta', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (0)', exact: true })).toBeVisible();
  await expect(page.getByText('No queda nada para revisar.')).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true })).toBeVisible();
  const mayorCajaDespues = await consultar<{ saldo_final_centavos: string }>(`/cuentas/${caja.id}/mayor?mes=2026-11`);
  const mayorBancoDespues = await consultar<{ saldo_final_centavos: string }>(`/cuentas/${banco.id}/mayor?mes=2026-11`);
  expect(BigInt(mayorCajaDespues.saldo_final_centavos) - BigInt(mayorCajaAntes.saldo_final_centavos)).toBe(500000n);
  expect(BigInt(mayorBancoAntes.saldo_final_centavos) - BigInt(mayorBancoDespues.saldo_final_centavos)).toBe(500000n);
  const finales = await consultar<AsientoApi[]>('/asientos');
  const ultimos = finales.filter((a) => !asientosDespues.some((b) => b.id === a.id));
  expect(ultimos).toHaveLength(1);
  expect(ultimos[0].renglones.reduce((s, r) => s + BigInt(r.debe_centavos), 0n))
    .toBe(ultimos[0].renglones.reduce((s, r) => s + BigInt(r.haber_centavos), 0n));
  // El asiento del pase queda también visible en el mayor de Caja.
  await page.goto(`/mayor?libro=${libro}&cuenta=${caja.id}&mes=2026-11`);
  await expect(page.getByRole('table', { name: 'Mayor por día' })).toContainText('Reposición de caja');
  await expect(page.getByRole('table', { name: 'Mayor por día' })).toContainText('$ 5.000,00');
});

test('Lote importado · paginado: contador global, aviso explícito y reubicación al vaciar la última página', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, consultar, importar, ensenarReglas } = await preparar(page);
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  const filas: string[][] = Array.from({ length: 55 }, (_, i) => i < 54
    ? ['05/11/2026', `Alquiler inventado ${i + 1}`, '-100,00', 'Banco Norte']
    : ['05/11/2026', 'Cafetera sin regla inventada', '-1.000,00', 'Banco Norte']);
  const importado = await importar('lote-paginado-inventado.csv', filas);
  expect(importado.importadas).toBe(55);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu.getByRole('link', { name: 'Bandeja, 55 pendientes', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Para revisar (55)', exact: true })).toBeVisible();
  let lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote.getByText('54 con cuenta · 1 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('button', { name: 'Confirmar los 54 con cuenta', exact: true })).toBeVisible();
  await expect(lote.locator('tbody tr')).toHaveCount(50);

  // Página 2: el contador y el botón siguen siendo los del lote completo, no los de las 4 filas con cuenta visibles.
  await page.getByRole('navigation', { name: 'Paginación' }).getByRole('link', { name: 'Siguiente' }).click();
  await page.waitForURL(/pagina=2/);
  lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote.locator('tbody tr')).toHaveCount(5);
  await expect(lote.getByText('54 con cuenta · 1 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('button', { name: 'Confirmar los 54 con cuenta', exact: true })).toBeVisible();

  const asientosAntes = await consultar<AsientoApi[]>('/asientos');
  expect(asientosAntes).toHaveLength(2);
  await lote.getByRole('button', { name: 'Confirmar los 54 con cuenta', exact: true }).click();
  const aviso = lote.getByRole('note');
  await expect(aviso).toContainText('En esta página hay 4 filas con cuenta y en otras páginas hay 50. En total se van a confirmar 54.');
  expect(await consultar<AsientoApi[]>('/asientos'), 'El primer clic no confirma en silencio.').toHaveLength(2);
  await page.screenshot({ path: info.outputPath('lote-planilla-aviso-alcance.png'), fullPage: true, animations: 'disabled' });

  // Cancelar cierra el aviso y no confirma; el segundo sí explícito sí ejecuta.
  await aviso.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(lote.getByRole('note')).toHaveCount(0);
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(2);
  await lote.getByRole('button', { name: 'Confirmar los 54 con cuenta', exact: true }).click();
  await expect(lote.getByRole('note')).toContainText('En esta página hay 4 filas con cuenta y en otras páginas hay 50.');
  await lote.getByRole('button', { name: 'Sí, confirmar los 54 con cuenta', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (1)', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Bandeja, 1 pendiente', exact: true })).toBeVisible();
  await expect(page.getByText('No queda nada para revisar.')).toHaveCount(0);
  lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote).toContainText('Cafetera sin regla inventada');
  await expect(lote.getByText('0 con cuenta · 1 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('heading', { name: '1 movimiento de una planilla.' })).toBeVisible();

  const asientosDespues = await consultar<AsientoApi[]>('/asientos');
  expect(asientosDespues).toHaveLength(56);
  const nuevos = asientosDespues.filter((a) => !asientosAntes.some((b) => b.id === a.id));
  expect(nuevos).toHaveLength(54);
  for (const asiento of nuevos) {
    const debe = asiento.renglones.reduce((s, r) => s + BigInt(r.debe_centavos), 0n);
    const haber = asiento.renglones.reduce((s, r) => s + BigInt(r.haber_centavos), 0n);
    expect(debe).toBe(haber);
    expect(debe).toBeGreaterThan(0n);
  }
  // Se vació la página 2 y quedaba 1 pendiente: se ve la página válida sin falso vacío.
  await expect(page).toHaveURL(/pagina=2/);
  await expect(page.getByRole('link', { name: 'Para revisar (1)', exact: true })).toBeVisible();
  await page.goto(`/movimientos?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Asientos (56)' })).toBeVisible();
  await expect(page.getByText('Mostrando 1–50 de 56', { exact: true })).toBeVisible();
});

test('Lote importado · con permiso solo «ver» la tabla es de solo lectura, sin select ni confirmar ni descartar', async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  const { token, sujeto, libro, importar } = await preparar(page);
  await importar('lote-lectura-inventado.csv', [
    ['03/11/2026', 'Movimiento para lectura 1', '-2.000,00', 'Efectivo en poder (caja)'],
    ['04/11/2026', 'Movimiento para lectura 2', '3.500,00', 'Banco Norte'],
  ]);
  const lector = await cuentaInventada('Lector Lote Inventado');
  const invitacionRes = await page.request.post(`/api/v1/sujetos/${sujeto}/invitaciones`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data: { correo: lector.email },
  });
  expect(invitacionRes.status()).toBe(201);
  const { id: invitacionId } = await invitacionRes.json() as { id: string };
  const contexto = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'es-AR' });
  try {
    const lectorPagina = await contexto.newPage();
    await entrarConUsuario(lectorPagina, lector);
    const tokenLector = await tokenDePrueba(lectorPagina);
    const aceptada = await lectorPagina.request.post('/api/v1/invitaciones', {
      headers: { Authorization: `Bearer ${tokenLector}`, 'Idempotency-Key': randomUUID() },
      data: { invitacion_id: invitacionId },
    });
    expect(aceptada.status()).toBe(201);
    const permisos = await page.request.patch(`/api/v1/sujetos/${sujeto}/permisos`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { usuario_id: usuarioDeToken(tokenLector), permisos: ['ver'] },
    });
    expect(permisos.status()).toBe(200);

    await lectorPagina.setViewportSize({ width: 1280, height: 900 });
    await lectorPagina.goto(`/bandeja?libro=${libro}&mes=2026-11`);
    await expect(lectorPagina.getByText('Podés ver las propuestas. Para resolverlas necesitás permiso para confirmar.')).toBeVisible();
    const lote = lectorPagina.getByRole('region', { name: 'Lote importado' });
    await expect(lote).toBeVisible();
    await expect(lote.getByText('lote-lectura-inventado.csv', { exact: true })).toBeVisible();
    await expect(lote.getByText('0 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
    await expect(lote.locator('tbody tr')).toHaveCount(2);
    await expect(lote.getByText('Sin asignar', { exact: true })).toHaveCount(2);
    await expect(lote.getByRole('combobox')).toHaveCount(0);
    await expect(lote.getByRole('button')).toHaveCount(0);
    await expect(lote.getByRole('button', { name: /Confirmar|Descartar/ })).toHaveCount(0);
    expect(await lectorPagina.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
    await lectorPagina.screenshot({ path: info.outputPath('lote-planilla-solo-lectura.png'), fullPage: true, animations: 'disabled' });
  } finally {
    await contexto.close();
  }
});

test('Lote importado · asignaciones de otro lote o de otro libro se rechazan sin tocar contrapartidas', async ({ page }) => {
  test.setTimeout(180_000);
  const { libro, headers, banco, escribir, consultar, importar, ensenarReglas } = await preparar(page);
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  await importar('lote-a-inventado.csv', [['03/11/2026', 'Alquiler del lote A', '-1.000,00', 'Banco Norte']]);
  await importar('lote-b-inventado.csv', [['04/11/2026', 'Fila del lote B', '-2.000,00', 'Efectivo en poder (caja)']]);

  const { id: sujeto2 } = await escribir('/api/v1/sujetos', {
    nombre: 'Café Inventado Segundo', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  }, 201) as { id: string };
  const vista2 = await (await page.request.get(`/api/v1/sujetos/${sujeto2}`, { headers })).json() as { libros: { id: string }[] };
  const libro2 = vista2.libros[0].id;
  await escribir(`/api/v1/libros/${libro2}/cuentas`, {}, 201);
  const api2 = `/api/v1/libros/${libro2}`;
  const loteC = await escribir(`${api2}/importaciones/planilla`, {
    nombre_archivo: 'lote-c-inventado.csv',
    contenido_base64: Buffer.from(csv([['05/11/2026', 'Fila de otro libro', '-3.000,00', '1.1.01.01']])).toString('base64'),
    mapeo: { fecha: 0, motivo: 1, importe: 2, cuenta: 3 },
  }, 201) as { importadas: number };
  expect(loteC.importadas).toBe(1);

  const pendientes = await consultar<{ id: string; concepto: string; contrapartida_id: string | null; asiento_id: string | null }[]>(
    '/propuestas?estado=pendiente');
  const deA = pendientes.find((p) => p.concepto === 'Alquiler del lote A')!;
  const deB = pendientes.find((p) => p.concepto === 'Fila del lote B')!;
  const propuestas2 = await (await page.request.get(`${api2}/propuestas?estado=pendiente`, { headers })).json() as {
    id: string; concepto: string; contrapartida_id: string | null;
  }[];
  const deC = propuestas2.find((p) => p.concepto === 'Fila de otro libro')!;
  expect(deA.asiento_id).toBeNull();
  expect(deB.contrapartida_id).toBeNull();
  expect(deC.contrapartida_id).toBeNull();

  const antes = await consultar<AsientoApi[]>('/asientos');
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' }).filter({ hasText: 'lote-a-inventado.csv' });
  await expect(lote).toBeVisible();
  const boton = lote.getByRole('button', { name: 'Confirmar 1 con cuenta', exact: true });
  const asignaciones = lote.locator('input[name="asignaciones"]');

  await expect(boton).toBeEnabled(); // Recién ahí la pantalla terminó de cargar.
  await asignaciones.evaluate((el, valor) => { (el as HTMLInputElement).value = valor; },
    JSON.stringify([{ id: deB.id, cuenta: banco.id }]));
  await boton.click();
  await expect(lote.getByRole('alert')).toContainText('no pertenece a este lote');
  const trasB = await consultar<{ id: string; contrapartida_id: string | null; asiento_id: string | null }[]>(
    '/propuestas?estado=pendiente');
  expect(trasB.find((p) => p.id === deB.id)).toMatchObject({ contrapartida_id: null, asiento_id: null });
  expect(trasB.find((p) => p.id === deA.id)).toMatchObject({ asiento_id: null });
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(antes.length);

  await expect(boton).toBeEnabled();
  await asignaciones.evaluate((el, valor) => { (el as HTMLInputElement).value = valor; },
    JSON.stringify([{ id: deC.id, cuenta: banco.id }]));
  await boton.click();
  await expect(lote.getByRole('alert')).toContainText('no pertenece a este lote');
  const props2Despues = await (await page.request.get(`${api2}/propuestas?estado=pendiente`, { headers })).json() as {
    id: string; contrapartida_id: string | null;
  }[];
  expect(props2Despues.find((p) => p.id === deC.id)?.contrapartida_id).toBeNull();
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(antes.length);
});

test('Lote importado · paginado rechaza el segundo sí si asignan cuentas entre el aviso y la confirmación', async ({ page }) => {
  test.setTimeout(240_000);
  const { libro, consultar, importar, ensenarReglas, operar, porCodigo } = await preparar(page);
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  const filas: string[][] = [
    ...Array.from({ length: 53 }, (_, i): string[] => ['05/11/2026', `Alquiler paginado ${i + 1}`, '-100,00', 'Banco Norte']),
    ['05/11/2026', 'Sin regla asignada A', '-1.000,00', 'Banco Norte'],
    ['05/11/2026', 'Sin regla asignada B', '-1.000,00', 'Banco Norte'],
  ];
  await importar('lote-paginado-asignan-inventado.csv', filas);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote.getByText('53 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  const asientosAntes = await consultar<AsientoApi[]>('/asientos');
  await lote.getByRole('button', { name: 'Confirmar los 53 con cuenta', exact: true }).click();
  await expect(lote.getByRole('note')).toContainText(
    'En esta página hay 50 filas con cuenta y en otras páginas hay 3. En total se van a confirmar 53.');
  const pendientes = await consultar<{ id: string; concepto: string }[]>('/propuestas?estado=pendiente');
  for (const motivo of ['Sin regla asignada A', 'Sin regla asignada B']) {
    const propuesta = pendientes.find((p) => p.concepto === motivo)!;
    await operar('corregir_propuesta', { propuesta_id: propuesta.id, contrapartida_id: porCodigo('5.3.01').id });
  }
  await lote.getByRole('button', { name: 'Sí, confirmar los 53 con cuenta', exact: true }).click();
  await expect(lote.getByRole('alert')).toContainText('El lote cambió mientras lo mirabas');
  await expect(lote.getByRole('button', { name: 'Confirmar los 55 con cuenta', exact: true })).toBeVisible();
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(asientosAntes.length);
});

test('Lote importado · paginado rechaza el segundo sí si descartan una fila entre el aviso y la confirmación', async ({ page }) => {
  test.setTimeout(240_000);
  const { libro, consultar, importar, ensenarReglas, operar } = await preparar(page);
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  const filas: string[][] = [
    ...Array.from({ length: 54 }, (_, i): string[] => ['05/11/2026', `Alquiler descartado ${i + 1}`, '-100,00', 'Banco Norte']),
    ['05/11/2026', 'Sin regla a descartar', '-1.000,00', 'Banco Norte'],
  ];
  await importar('lote-paginado-descartan-inventado.csv', filas);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  const asientosAntes = await consultar<AsientoApi[]>('/asientos');
  await lote.getByRole('button', { name: 'Confirmar los 54 con cuenta', exact: true }).click();
  await expect(lote.getByRole('note')).toContainText(
    'En esta página hay 50 filas con cuenta y en otras páginas hay 4. En total se van a confirmar 54.');
  const pendientes = await consultar<{ id: string; concepto: string }[]>('/propuestas?estado=pendiente');
  const sinRegla = pendientes.find((p) => p.concepto === 'Sin regla a descartar')!;
  await operar('descartar_propuesta_planilla', { libro_id: libro, propuesta_id: sinRegla.id });
  await lote.getByRole('button', { name: 'Sí, confirmar los 54 con cuenta', exact: true }).click();
  await expect(lote.getByRole('alert')).toContainText('El lote cambió mientras lo mirabas');
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(asientosAntes.length);
});

test('Lote importado · GET /api/v1/libros/:id/propuestas conserva las claves de main', async ({ page }) => {
  const { libro, headers, importar } = await preparar(page);
  await importar('claves-propuestas-inventado.csv', [['03/11/2026', 'Clave inventada', '-100,00', 'Efectivo en poder (caja)']]);
  const res = await page.request.get(`/api/v1/libros/${libro}/propuestas?estado=pendiente`, { headers });
  expect(res.status()).toBe(200);
  const propuestas = await res.json() as Record<string, unknown>[];
  expect(propuestas).toHaveLength(1);
  expect(Object.keys(propuestas[0]).sort()).toEqual([
    'id', 'importacion_id', 'linea', 'fecha', 'concepto', 'sentido', 'importe_centavos',
    'cuenta_origen_id', 'cuenta_origen_codigo', 'cuenta_origen_nombre',
    'contrapartida_id', 'contrapartida_codigo', 'contrapartida_nombre',
    'regla_id', 'regla_patron', 'regla_aprobada_por', 'corregida_por', 'estado', 'asiento_id',
    'formato', 'socio_id', 'beneficiario_retiro_id', 'clasificacion_retiro', 'persona_nombre',
  ].sort());
  expect(propuestas[0]).not.toHaveProperty('nombre_archivo');
  expect(propuestas[0]).not.toHaveProperty('importado_en');
});

test('Lote importado · tarjeta de crédito: pago positivo y consumo negativo con su asiento', async ({ page }) => {
  test.setTimeout(180_000);
  const { libro, banco, porCodigo, consultar, importar } = await preparar(page);
  const tarjetaId = await conPostgres(async (bd) => {
    const [fila] = await bd<{ id: string }[]>`insert into public.cuentas
      (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
      select ${libro}::uuid, padre.id, '2.1.02.50', 'Tarjeta de crédito inventada', padre.tipo, padre.naturaleza, 'ARS', true
      from public.cuentas padre where padre.libro_id = ${libro}::uuid and padre.codigo = '2.1.02'
      returning id`;
    if (!fila) throw new Error('No se creó la tarjeta de prueba');
    return fila.id;
  });
  const importado = await importar('tarjeta-inventada.csv', [
    ['05/11/2026', 'Pago de tarjeta inventado', '5.000,00', 'Tarjeta de crédito inventada'],
    ['06/11/2026', 'Consumo de tarjeta inventado', '-3.000,00', 'Tarjeta de crédito inventada'],
  ]);
  expect(importado.importadas).toBe(2);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  const pago = lote.locator('tbody tr').filter({ hasText: 'Pago de tarjeta inventado' });
  const consumo = lote.locator('tbody tr').filter({ hasText: 'Consumo de tarjeta inventado' });
  await expect(pago.getByRole('cell').nth(2)).toContainText('+ $ 5.000,00');
  await expect(consumo.getByRole('cell').nth(2)).toContainText('− $ 3.000,00');
  await expect(pago.getByRole('cell').nth(3)).toContainText('Tarjeta de crédito inventada');
  const selectPago = pago.getByRole('combobox');
  const valoresPago = await selectPago.locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
  expect(valoresPago).not.toContain(tarjetaId);
  expect(valoresPago).toContain(banco.id);
  await selectPago.selectOption(banco.id);
  await consumo.getByRole('combobox').selectOption(porCodigo('5.3.01').id);
  const antes = await consultar<AsientoApi[]>('/asientos');
  await expect(lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true })).toBeEnabled();
  await lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (0)', exact: true })).toBeVisible();
  const despues = await consultar<AsientoApi[]>('/asientos');
  const nuevos = despues.filter((a) => !antes.some((b) => b.id === a.id));
  expect(nuevos).toHaveLength(2);
  for (const asiento of nuevos) {
    expect(asiento.renglones.reduce((s, r) => s + BigInt(r.debe_centavos), 0n))
      .toBe(asiento.renglones.reduce((s, r) => s + BigInt(r.haber_centavos), 0n));
  }
  const asientoPago = nuevos.find((a) => a.renglones.some((r) => r.cuenta_id === tarjetaId && r.debe_centavos === '500000'))!;
  expect(asientoPago).toBeDefined();
  expect(asientoPago.renglones).toEqual(expect.arrayContaining([
    expect.objectContaining({ cuenta_id: tarjetaId, debe_centavos: '500000', haber_centavos: '0' }),
    expect.objectContaining({ cuenta_id: banco.id, debe_centavos: '0', haber_centavos: '500000' }),
  ]));
  const asientoConsumo = nuevos.find((a) => a.renglones.some((r) => r.cuenta_id === tarjetaId && r.haber_centavos === '300000'))!;
  expect(asientoConsumo).toBeDefined();
  expect(asientoConsumo.renglones).toEqual(expect.arrayContaining([
    expect.objectContaining({ cuenta_id: porCodigo('5.3.01').id, debe_centavos: '300000', haber_centavos: '0' }),
    expect.objectContaining({ cuenta_id: tarjetaId, debe_centavos: '0', haber_centavos: '300000' }),
  ]));
});

test('Lote importado · página 1: si otra sesión asigna 2 sin asignar, avisa, actualiza el contador y el reintento confirma 54', async ({ page }) => {
  test.setTimeout(240_000);
  const { libro, consultar, importar, ensenarReglas, operar, porCodigo } = await preparar(page);
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  const sinRegla = (i: number) => i === 3 ? 'Sin regla página 1 A' : i === 4 ? 'Sin regla página 1 B' : i === 52 ? 'Sin regla página 2 C' : null;
  const filas = Array.from({ length: 55 }, (_, i): string[] => [
    '05/11/2026', sinRegla(i) ?? `Alquiler página inventado ${i + 1}`, '-100,00', 'Banco Norte',
  ]);
  await importar('lote-pagina1-asignan-inventado.csv', filas);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote.getByText('52 con cuenta · 3 sin asignar', { exact: true })).toBeVisible();

  // Elegir y volver a «Sin asignar» una fila sin cuenta no deja una cuenta vacía en el envío.
  const filaA = lote.locator('tbody tr').filter({ hasText: 'Sin regla página 1 A' });
  await filaA.getByRole('combobox').selectOption(porCodigo('5.3.01').id);
  await expect(lote.getByText('53 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  await filaA.getByRole('combobox').selectOption('');
  await expect(lote.getByText('52 con cuenta · 3 sin asignar', { exact: true })).toBeVisible();

  const asientosAntes = await consultar<AsientoApi[]>('/asientos');
  await lote.getByRole('button', { name: 'Confirmar los 52 con cuenta', exact: true }).click();
  await expect(lote.getByRole('note')).toContainText(
    'En esta página hay 48 filas con cuenta y en otras páginas hay 4. En total se van a confirmar 52.');
  const pendientes = await consultar<{ id: string; concepto: string }[]>('/propuestas?estado=pendiente');
  for (const motivo of ['Sin regla página 1 A', 'Sin regla página 1 B']) {
    const propuesta = pendientes.find((p) => p.concepto === motivo)!;
    await operar('corregir_propuesta', { propuesta_id: propuesta.id, contrapartida_id: porCodigo('5.3.01').id });
  }
  await lote.getByRole('button', { name: 'Sí, confirmar los 52 con cuenta', exact: true }).click();
  await expect(lote.getByRole('alert')).toContainText('El lote cambió mientras lo mirabas');
  await expect(lote.getByText('54 con cuenta · 1 sin asignar', { exact: true })).toBeVisible();
  await expect(lote.getByRole('button', { name: 'Confirmar los 54 con cuenta', exact: true })).toBeEnabled();
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(asientosAntes.length);

  await lote.getByRole('button', { name: 'Confirmar los 54 con cuenta', exact: true }).click();
  await expect(lote.getByRole('note')).toContainText(
    'En esta página hay 50 filas con cuenta y en otras páginas hay 4. En total se van a confirmar 54.');
  await lote.getByRole('button', { name: 'Sí, confirmar los 54 con cuenta', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (1)', exact: true })).toBeVisible();
  const asientosDespues = await consultar<AsientoApi[]>('/asientos');
  expect(asientosDespues.filter((a) => !asientosAntes.some((b) => b.id === a.id))).toHaveLength(54);
});

test('Lote importado · si otra sesión cambia la cuenta de una fila asignada, tras el aviso el selector y el asiento usan la nueva', async ({ page }) => {
  test.setTimeout(240_000);
  const { libro, consultar, importar, ensenarReglas, operar, porCodigo } = await preparar(page);
  await ensenarReglas([
    { motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' },
    { motivo: 'Compra de prueba', patron: 'compra', codigo: '5.1.01' },
  ]);
  await importar('lote-cambio-cuenta-inventado.csv', [
    ['03/11/2026', 'Alquiler con cambio inventado', '-45.000,00', 'Banco Norte'],
    ['04/11/2026', 'Compra con cambio inventado', '-12.000,00', 'Efectivo en poder (caja)'],
  ]);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote.getByText('2 con cuenta · 0 sin asignar', { exact: true })).toBeVisible();
  const fila = lote.locator('tbody tr').filter({ hasText: 'Alquiler con cambio inventado' });
  const select = fila.getByRole('combobox');
  const cuentaVieja = porCodigo('5.3.01').id;
  const cuentaNueva = porCodigo('5.1.01').id;
  await expect(select).toHaveValue(cuentaVieja);
  const asientosAntes = await consultar<AsientoApi[]>('/asientos');
  const pendientes = await consultar<{ id: string; concepto: string }[]>('/propuestas?estado=pendiente');
  const propuesta = pendientes.find((p) => p.concepto === 'Alquiler con cambio inventado')!;
  await operar('corregir_propuesta', { propuesta_id: propuesta.id, contrapartida_id: cuentaNueva });
  await lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true }).click();
  await expect(lote.getByRole('alert')).toContainText('El lote cambió mientras lo mirabas');
  await expect(select).toHaveValue(cuentaNueva);
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(asientosAntes.length);

  await lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (0)', exact: true })).toBeVisible();
  const asientosDespues = await consultar<AsientoApi[]>('/asientos');
  const nuevos = asientosDespues.filter((a) => !asientosAntes.some((b) => b.id === a.id));
  expect(nuevos).toHaveLength(2);
  expect(nuevos.some((a) => a.renglones.some((r) => r.cuenta_id === cuentaNueva && r.debe_centavos === '4500000'))).toBe(true);
  expect(nuevos.some((a) => a.renglones.some((r) => r.cuenta_id === cuentaVieja))).toBe(false);
});

test('Lote importado · si el mes se cerró después de importar, falla sin asientos y revierte la cuenta recién asignada', async ({ page }) => {
  test.setTimeout(240_000);
  const { libro, token, consultar, importar, ensenarReglas, porCodigo } = await preparar(page);
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  await importar('lote-mes-cerrado-inventado.csv', [
    ['05/11/2026', 'Alquiler con mes cerrado', '-20.000,00', 'Banco Norte'],
    ['06/11/2026', 'Sin regla con mes cerrado', '-3.000,00', 'Banco Norte'],
  ]);
  await cerrarMes(libro, usuarioDeToken(token), '2026-11-01');
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote.getByText('1 con cuenta · 1 sin asignar', { exact: true })).toBeVisible();
  const asientosAntes = await consultar<AsientoApi[]>('/asientos');
  const fila = lote.locator('tbody tr').filter({ hasText: 'Sin regla con mes cerrado' });
  await fila.getByRole('combobox').selectOption(porCodigo('5.1.01').id);
  await expect(lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true })).toBeEnabled();
  await lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true }).click();
  await expect(lote.getByRole('alert')).toContainText('está cerrado');
  expect(await consultar<AsientoApi[]>('/asientos')).toHaveLength(asientosAntes.length);
  const pendientes = await consultar<{ concepto: string; contrapartida_id: string | null; asiento_id: string | null }[]>(
    '/propuestas?estado=pendiente');
  const recienAsignada = pendientes.find((p) => p.concepto === 'Sin regla con mes cerrado')!;
  expect(recienAsignada.contrapartida_id).toBeNull();
  expect(recienAsignada.asiento_id).toBeNull();
  const alquiler = pendientes.find((p) => p.concepto === 'Alquiler con mes cerrado')!;
  expect(alquiler.contrapartida_id).toBe(porCodigo('5.3.01').id);
});

test('Lote importado · segunda tanda sin tocar selectores usa una clave nueva si cambió la huella', async ({ page }) => {
  test.setTimeout(240_000);
  const { libro, porCodigo, importar, ensenarReglas, consultar, operar } = await preparar(page);
  await ensenarReglas([
    { motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' },
    { motivo: 'Compra de prueba', patron: 'compra', codigo: '5.1.01' },
  ]);
  await importar('lote-segunda-tanda-inventado.csv', [
    ['03/11/2026', 'Alquiler primera tanda', '-1.000,00', 'Banco Norte'],
    ['04/11/2026', 'Compra primera tanda', '-2.000,00', 'Banco Norte'],
    ['05/11/2026', 'Sin regla para segunda tanda', '-3.000,00', 'Efectivo en poder (caja)'],
    ['06/11/2026', 'Fila a descartar para revalidar', '-4.000,00', 'Efectivo en poder (caja)'],
  ]);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote.getByText('2 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  const asientosAntes = await consultar<AsientoApi[]>('/asientos');

  await lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (2)', exact: true })).toBeVisible();
  await expect(lote.getByText('0 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  const asientosTanda1 = await consultar<AsientoApi[]>('/asientos');
  expect(asientosTanda1.filter((a) => !asientosAntes.some((b) => b.id === a.id))).toHaveLength(2);

  const pendientes = await consultar<{ id: string; concepto: string }[]>('/propuestas?estado=pendiente');
  const aConfirmar = pendientes.find((p) => p.concepto === 'Sin regla para segunda tanda')!;
  await operar('corregir_propuesta', { propuesta_id: aConfirmar.id, contrapartida_id: porCodigo('5.3.01').id });
  const filaDescartar = lote.locator('tbody tr').filter({ hasText: 'Fila a descartar para revalidar' });
  await filaDescartar.getByRole('button', { name: 'Descartar', exact: true }).click();
  await filaDescartar.getByRole('button', { name: 'Sí, descartar', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Para revisar (1)', exact: true })).toBeVisible();
  await expect(lote.getByText('1 con cuenta · 0 sin asignar', { exact: true })).toBeVisible();
  const fila = lote.locator('tbody tr').filter({ hasText: 'Sin regla para segunda tanda' });
  await expect(fila.getByRole('combobox')).toHaveValue(porCodigo('5.3.01').id);

  await lote.getByRole('button', { name: 'Confirmar 1 con cuenta', exact: true }).click();
  await expect(page.getByText('No queda nada para revisar.')).toBeVisible();
  const asientosFinal = await consultar<AsientoApi[]>('/asientos');
  expect(asientosFinal.filter((a) => !asientosTanda1.some((b) => b.id === a.id))).toHaveLength(1);
});

test('Lote importado · doble envío de la misma tanda conserva la clave', async ({ page }) => {
  test.setTimeout(180_000);
  const { libro, importar, ensenarReglas } = await preparar(page);
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  await importar('lote-doble-envio-inventado.csv', [
    ['03/11/2026', 'Alquiler doble envío', '-100,00', 'Banco Norte'],
  ]);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const form = page.getByRole('region', { name: 'Lote importado' }).locator('form.lote-confirmar');
  await expect(form.getByRole('button', { name: 'Confirmar 1 con cuenta', exact: true })).toBeEnabled();
  await page.route('**/bandeja?**', (ruta) => ruta.request().method() === 'POST' ? ruta.abort() : ruta.continue());
  const claves = await form.evaluate((elemento) => {
    const formulario = elemento as HTMLFormElement;
    const input = formulario.elements.namedItem('clave') as HTMLInputElement;
    const enviar = () => formulario.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    enviar();
    const primera = input.value;
    enviar();
    return { primera, segunda: input.value };
  });
  expect(claves.primera).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  expect(claves.segunda).toBe(claves.primera);
});
