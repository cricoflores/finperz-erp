// EERR 6b-2 (#287): sucursal, turno y compra común en el lote de planilla. Datos 100% inventados (Café Ejemplo).
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type CuentaApi = { id: string; codigo: string; nombre: string };
type AsientoApi = { id: string; renglones: { debe_centavos: string; haber_centavos: string }[] };
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const usuarioDeToken = (token: string) =>
  (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;

async function preparar(page: Page, nombreNegocio = 'Café Ejemplo') {
  await completarIngreso(page, 'Titular Lote Dimensiones');
  const token = await tokenDePrueba(page);
  const headers = { Authorization: `Bearer ${token}` };
  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' | 'patch' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Lote Dimensiones', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: nombreNegocio,
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  const { sujeto_id: sujeto, libro_id: libro } = negocio;
  await operar('guardar_estructura', { sujeto_id: sujeto, estructura: ESTRUCTURA });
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
  const cuentas = await consultar<CuentaApi[]>('/cuentas');
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;
  for (const [codigo, nombre] of [['4.1.01', 'Ventas'], ['5.3.01', 'Alquileres'], ['5.3.07', 'Gastos varios']] as const) {
    const cuenta = porCodigo(codigo);
    if (cuenta) await escribir(`/api/v1/cuentas/${cuenta.id}/nombre`, { nombre }, 200, 'put');
  }
  const crearSucursal = async (nombre: string) => (await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.sucursales (libro_id, nombre, orden)
    values (${libro}::uuid, ${nombre}, (select count(*)::int + 1 from public.sucursales where libro_id = ${libro}::uuid))
    returning id`))[0];
  const crearTurno = async (nombre: string, hora_desde: number, hora_hasta: number) => (await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.turnos (libro_id, nombre, hora_desde, hora_hasta, orden)
    values (${libro}::uuid, ${nombre}, ${hora_desde}, ${hora_hasta}, (select count(*)::int + 1 from public.turnos where libro_id = ${libro}::uuid))
    returning id`))[0];
  async function importar(nombre_archivo: string, filas: string[][], ext = true) {
    const encabezado = ext ? 'Día;Motivo;Importe;Cuenta;Sucursal;Turno;Común;Motivo común' : 'Día;Motivo;Importe;Cuenta';
    const contenido = [encabezado, ...filas.map((f) => f.join(';'))].join('\n');
    const mapeo = ext ? { fecha: 0, motivo: 1, importe: 2, cuenta: 3, sucursal: 4, turno: 5, comun: 6, motivo_comun: 7 }
      : { fecha: 0, motivo: 1, importe: 2, cuenta: 3 };
    return escribir(`${api}/importaciones/planilla`, {
      nombre_archivo, contenido_base64: Buffer.from(contenido).toString('base64'), mapeo,
    }, 201) as Promise<{ id: string; importadas: number }>;
  }
  async function ensenarReglas(reglas: { motivo: string; patron: string; codigo: string }[]) {
    const { importadas } = await importar('reglas-inventadas.csv',
      reglas.map((r, i) => [`0${i + 1}/10/2026`, r.motivo, '-1,00', 'Efectivo en poder (caja)']), false);
    expect(importadas).toBe(reglas.length);
    const pendientes = await consultar<{ id: string; concepto: string }[]>('/propuestas?estado=pendiente');
    const ids: string[] = [];
    for (const regla of reglas) {
      const propuesta = pendientes.find((p) => p.concepto === regla.motivo)!;
      await operar('corregir_propuesta', {
        propuesta_id: propuesta.id, contrapartida_id: porCodigo(regla.codigo).id, ensenar_regla: regla.patron,
      });
      ids.push(propuesta.id);
    }
    await operar('confirmar_propuestas', { libro_id: libro, propuestas: ids });
  }
  async function venta(fecha: string, motivo: string, monto: string, sucursal_id: string, turno_id: string) {
    await escribir(`${api}/asientos`, {
      fecha, tipo: 'manual', motivo, renglones: [
        { cuenta_id: porCodigo('1.1.01.01').id, debe: monto },
        { cuenta_id: porCodigo('4.1.01').id, haber: monto, sucursal_id, turno_id },
      ],
    }, 201);
  }
  return { token, headers, sujeto, libro, api, escribir, operar, consultar, importar, ensenarReglas, venta, porCodigo, crearSucursal, crearTurno };
}

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await cambiar.count()) await cambiar.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'claro' ? 'light' : 'dark');
}

test('Bandeja lote dimensiones · selectores, común, errores, avisos y Resultado', async ({ page }, info) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page);
  const { libro, headers, porCodigo, importar, ensenarReglas, venta, consultar, crearSucursal, crearTurno } = base;
  const centro = await crearSucursal('Centro');
  const norte = await crearSucursal('Norte');
  const sur = await crearSucursal('Sur');
  const manana = await crearTurno('Mañana', 8, 14);
  await crearTurno('Tarde', 14, 22);
  await conPostgres((bd) => bd`update public.sucursales set activa = false where id = ${sur.id}::uuid`);
  await ensenarReglas([
    { motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' },
    { motivo: 'Compra de café de prueba', patron: 'compra de café', codigo: '5.1.01' },
    { motivo: 'Catering de prueba', patron: 'catering', codigo: '4.1.01' },
  ]);
  await venta('2026-11-02', 'Venta inventada Centro', '300000,00', centro.id, manana.id);
  await venta('2026-11-03', 'Venta inventada Norte', '100000,00', norte.id, manana.id);
  const importada = await importar('movimientos-cafe-ejemplo-noviembre.csv', [
    ['03/11/2026', 'Alquiler del local', '-150000,00', 'Efectivo en poder (caja)', 'Centro', '', 'No', ''],
    ['04/11/2026', 'Compra de café en grano', '-48000,00', 'Efectivo en poder (caja)', '', '', 'Sí', 'Se compra junto para los dos locales'],
    ['05/11/2026', 'Pan para el salón', '-20000,00', 'Efectivo en poder (caja)', 'Norte', 'Mañana', 'No', ''],
    ['10/11/2026', 'Cobro de catering', '85000,00', 'Efectivo en poder (caja)', 'Centro', 'Mañana', 'No', ''],
  ]);
  expect(importada.importadas).toBe(4);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  await expect(lote).toBeVisible();
  await expect(lote.getByText('3 con cuenta · 1 sin asignar', { exact: true })).toBeVisible();
  const tabla = lote.getByRole('table', { name: 'Movimientos del lote importado' });
  await expect(tabla.locator('tr.lote-principal')).toHaveCount(4);
  await expect(tabla.locator('thead th')).toHaveText(['Fecha', 'Motivo', 'Importe', 'Cuenta o medio de pago', 'Cuenta contable']);
  const principal = (motivo: string) => tabla.locator('tr.lote-principal').filter({ hasText: motivo });
  const dims = (motivo: string) => principal(motivo).locator('xpath=following-sibling::tr[1]');

  // Opciones vacías según la cuenta y textos de la maqueta.
  const alquiler = dims('Alquiler del local');
  await expect(alquiler.getByLabel('Sucursal')).toHaveValue(centro.id);
  await expect(alquiler.getByLabel('Sucursal').locator('option[value=""]')).toHaveText('Total (común a todas)');
  await expect(alquiler.getByLabel('Sucursal').locator('option[value="__comun"]')).toHaveCount(0);
  await expect(alquiler.getByLabel('Turno').locator('option[value=""]')).toHaveText('Total (todos los turnos)');
  const cafe = dims('Compra de café en grano');
  await expect(cafe.getByLabel('Sucursal')).toHaveValue('__comun');
  await expect(cafe.getByLabel('Sucursal').locator('option[value=""]')).toHaveText('Sin asignar');
  await expect(cafe.getByLabel(/^Por qué es común/)).toHaveValue('Se compra junto para los dos locales');
  await expect(cafe.getByLabel('Turno').locator('option[value=""]')).toHaveText('Total (todos los turnos)');
  const pan = dims('Pan para el salón');
  await expect(pan.getByLabel('Sucursal')).toHaveValue(norte.id);
  await expect(pan.getByLabel('Sucursal').locator('option[value=""]')).toHaveText('Total');
  await expect(pan.getByLabel('Sucursal').locator('option[value="__comun"]')).toHaveCount(0);
  await expect(pan.getByLabel('Turno')).toHaveValue(manana.id);
  const catering = dims('Cobro de catering');
  await expect(catering.getByLabel('Sucursal').locator('option[value=""]')).toHaveText('Sin asignar');
  await expect(catering.getByLabel('Turno').locator('option[value=""]')).toHaveText('Sin turno');
  await expect(catering.getByLabel('Sucursal').locator('option[value="__comun"]')).toHaveCount(0);
  // La sucursal desactivada no aparece como opción nueva, pero sí si la fila la tiene.
  const opcionesSucursal = await pan.getByLabel('Sucursal').locator('option').allTextContents();
  expect(opcionesSucursal).toEqual(['Total', 'Centro', 'Norte']);

  // Capturas principales a 1280 y 375, claro y oscuro.
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
      await lote.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`lote-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
      await page.screenshot({ path: info.outputPath(`punto4-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Error de motivo vacío: mensaje arriba, marcado en la fila y no se pierde lo elegido en las demás.
  const panTurno = pan.getByLabel('Turno');
  await panTurno.selectOption(''); // Total (todos los turnos)
  const cafeMotivo = cafe.getByLabel(/^Por qué es común/);
  await cafeMotivo.fill('');
  const asientosAntes = (await consultar<AsientoApi[]>('/asientos')).length;
  await lote.getByRole('button', { name: 'Confirmar los 3 con cuenta', exact: true }).click();
  const alerta = lote.getByRole('alert');
  await expect(alerta).toContainText('No se confirmó nada. Corregí y volvé a confirmar.');
  await expect(alerta).toContainText('Línea 3 («Compra de café en grano»): Falta escribir por qué la compra es común a todos los locales.');
  await expect(cafe.getByText('Línea 3 («Compra de café en grano»): Falta escribir por qué la compra es común a todos los locales.')).toBeVisible();
  await expect(cafe.getByLabel(/^Por qué es común/)).toHaveAttribute('aria-invalid', 'true');
  await expect(cafe.getByLabel(/^Por qué es común/)).toBeFocused();
  await expect(pan.getByLabel('Turno')).toHaveValue('');
  expect((await consultar<AsientoApi[]>('/asientos')).length).toBe(asientosAntes);
  await page.screenshot({ path: info.outputPath('lote-error-1280-claro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: info.outputPath('lote-error-375-claro.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 900 });

  // Pasar de común a una sucursal quita la marca y el motivo y lo avisa.
  await cafeMotivo.fill('Se compra junto para los dos locales');
  await cafe.getByLabel('Sucursal').selectOption(centro.id);
  await expect(cafe.getByText('Al confirmar se quita la marca de compra común y su motivo.')).toBeVisible();
  await expect(cafe.getByLabel(/^Por qué es común/)).toHaveCount(0);
  await cafe.getByLabel('Sucursal').selectOption('__comun');
  await expect(cafe.getByLabel(/^Por qué es común/)).toBeVisible();
  await cafe.getByLabel(/^Por qué es común/).fill('Se compra junto para los dos locales');

  // Común con otro ingreso o gasto: motivo deshabilitado, aviso y sucursal/turno siguen editables.
  await principal('Compra de café en grano').getByRole('combobox', { name: /^Cuenta contable para / })
    .selectOption(porCodigo('5.3.07').id);
  await expect(cafe.getByLabel(/^Por qué es común/)).toBeDisabled();
  await expect(cafe.getByText('La compra común solo vale para mercadería (5.1.01): al confirmar se quitan la marca y su motivo.')).toBeVisible();
  await expect(cafe.getByLabel('Sucursal').locator('option[value=""]')).toHaveText('Total (común a todas)');
  await expect(cafe.getByLabel('Turno')).toBeEnabled();
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await page.screenshot({ path: info.outputPath(`lote-comun-otra-cuenta-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
  await principal('Compra de café en grano').getByRole('combobox', { name: /^Cuenta contable para / })
    .selectOption(porCodigo('5.1.01').id);
  await expect(cafe.getByLabel(/^Por qué es común/)).toBeEnabled();
  await expect(cafe.getByLabel(/^Por qué es común/)).toHaveValue('Se compra junto para los dos locales');

  // Cuenta que no es ingreso ni gasto: controles deshabilitados, aviso, y al confirmar se limpia.
  await principal('Pan para el salón').getByRole('combobox', { name: /^Cuenta contable para / })
    .selectOption(porCodigo('2.1.01.01').id);
  await expect(pan.getByLabel('Sucursal')).toBeDisabled();
  await expect(pan.getByLabel('Turno')).toBeDisabled();
  await expect(pan.getByText('Sucursal, turno y compra común solo van en cuentas de ingreso o gasto: al confirmar se quitan.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('lote-otra-cuenta-1280-claro.png'), fullPage: true, animations: 'disabled' });
  await principal('Pan para el salón').getByRole('combobox', { name: /^Cuenta contable para / })
    .selectOption(porCodigo('5.1.01').id);

  // Fila que no venía marcada común no avisa que se quita la marca al volver a una sucursal.
  await pan.getByLabel('Sucursal').selectOption('__comun');
  await expect(pan.getByLabel(/^Por qué es común/)).toBeVisible();
  await pan.getByLabel('Sucursal').selectOption(centro.id);
  await expect(pan.getByText('Al confirmar se quita la marca de compra común y su motivo.')).toHaveCount(0);
  await expect(pan.getByLabel(/^Por qué es común/)).toHaveCount(0);
  await pan.getByLabel('Sucursal').selectOption(norte.id);
  await pan.getByLabel('Turno').selectOption(manana.id);

  // Se confirman alquiler, café común y pan; catering se descarta para comprobar los números de Resultado.
  const cateringRow = principal('Cobro de catering');
  await cateringRow.getByRole('button', { name: 'Descartar', exact: true }).click();
  await cateringRow.getByRole('button', { name: 'Sí, descartar', exact: true }).click();
  await expect(lote.getByText('Cobro de catering', { exact: true })).toHaveCount(0);
  await expect(pan.getByLabel('Sucursal')).toHaveValue(norte.id);
  await principal('Pan para el salón').getByRole('combobox', { name: /^Cuenta contable para / })
    .selectOption(porCodigo('5.1.01').id);
  await lote.getByRole('button', { name: 'Confirmar los 3 con cuenta', exact: true }).click();
  await expect(page.getByText('No queda nada para revisar.')).toBeVisible();
  expect((await consultar<AsientoApi[]>('/asientos')).length).toBe(asientosAntes + 3);
  await page.goto(`/movimientos?libro=${libro}&desde=2026-11-01&hasta=2026-11-30`);
  const diario = page.getByRole('table', { name: 'Libro diario' });
  for (const motivo of ['Alquiler del local', 'Compra de café en grano', 'Pan para el salón']) {
    await expect(diario.getByText(motivo, { exact: true })).toBeVisible();
  }
  const filaDiario = (motivo: string) => diario.locator('tbody tr').filter({ hasText: motivo });
  await expect(filaDiario('Alquiler del local')).toContainText('Centro');
  await expect(filaDiario('Compra de café en grano')).toContainText('Común a todos los locales: Se compra junto para los dos locales');
  await expect(filaDiario('Pan para el salón')).toContainText('Norte');
  await expect(filaDiario('Pan para el salón')).toContainText('Mañana');
  const estado = await (await page.request.get(`/api/v1/libros/${libro}/estado-resultados?meses=2026-11`, { headers })).json() as {
    meses: { subtotales: { F: { total_centavos: string } }; renglones: { codigo: string; total_centavos: string }[] }[];
    detalle_comun?: unknown;
  };
  expect(estado.meses[0].subtotales.F.total_centavos).toBe('18200000');
  expect(estado.meses[0].renglones.find((r) => r.codigo === 'cmv_mercaderia')?.total_centavos).toBe('-6800000');
  expect(estado.meses[0].renglones.find((r) => r.codigo === 'administrativos')?.total_centavos).toBe('-15000000');
  for (const [sucursal, parte] of [[centro.id, '-3600000'], [norte.id, '-1200000']] as const) {
    const filtrado = await (await page.request.get(`/api/v1/libros/${libro}/estado-resultados?meses=2026-11&sucursal_id=${sucursal}`, { headers })).json() as {
      detalle_comun?: { codigo: string; importe_base_centavos: string; parte_centavos: string }[];
    };
    expect(filtrado.detalle_comun?.find((d) => d.codigo === '5.1.01')).toMatchObject({
      importe_base_centavos: '-4800000', parte_centavos: parte,
    });
  }
});

test('Bandeja lote dimensiones · un solo local sin turnos y con turnos', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro, importar, crearSucursal, crearTurno, porCodigo } = await preparar(page);
  await importar('lote-un-local-inventado.csv', [
    ['03/11/2026', 'Alquiler del local', '-45000,00', 'Efectivo en poder (caja)'],
    ['05/11/2026', 'Cobro de catering', '85000,00', 'Efectivo en poder (caja)'],
  ], false);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  const tabla = lote.getByRole('table', { name: 'Movimientos del lote importado' });
  await expect(tabla).not.toHaveClass(/lote-tabla--dim/);
  await expect(lote.locator('tr.lote-dim-fila')).toHaveCount(0);
  await expect(lote.getByLabel('Sucursal')).toHaveCount(0);
  await expect(lote.getByLabel('Turno')).toHaveCount(0);
  await expect(lote.getByText(/Sucursal y turno se eligen por fila/)).toHaveCount(0);
  await expect(lote.getByText('0 con cuenta · 2 sin asignar', { exact: true })).toBeVisible();
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: info.outputPath(`un-local-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Punto 2: un solo local sin turnos y cuenta no resultado no activa la fila de dimensiones ni avisa.
  const filaUnLocal = tabla.locator('tbody tr').filter({ hasText: 'Alquiler del local' });
  await filaUnLocal.getByRole('combobox', { name: /^Cuenta contable para / }).selectOption(porCodigo('2.1.01.01').id);
  await expect(tabla).not.toHaveClass(/lote-tabla--dim/);
  await expect(lote.locator('tr.lote-dim-fila')).toHaveCount(0);
  await expect(lote.getByLabel('Sucursal')).toHaveCount(0);
  await expect(lote.getByText('Sucursal, turno y compra común solo van en cuentas de ingreso o gasto: al confirmar se quitan.')).toHaveCount(0);
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: info.outputPath(`punto2-un-local-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  const centro = await crearSucursal('Centro');
  await crearTurno('Mañana', 8, 14);
  const [primera] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas where libro_id = ${libro}::uuid order by linea limit 1`);
  await conPostgres((bd) => bd`update public.propuestas set sucursal_id = ${centro.id}::uuid where id = ${primera.id}::uuid`);
  await page.reload();
  const lote2 = page.getByRole('region', { name: 'Lote importado' });
  const tabla2 = lote2.getByRole('table', { name: 'Movimientos del lote importado' });
  await expect(tabla2).toHaveClass(/lote-tabla--dim/);
  await expect(lote2.getByLabel('Sucursal')).toHaveCount(0);
  await expect(lote2.getByLabel('Turno')).toHaveCount(2);
  await expect(lote2.getByLabel('Turno').first().locator('option[value=""]')).toHaveText('Total (todos los turnos)');
  await expect(lote2.getByLabel('Turno').first().locator('option[value="__comun"]')).toHaveCount(0);
  const principal = (motivo: string) => tabla2.locator('tr.lote-principal').filter({ hasText: motivo });
  const dims = (motivo: string) => principal(motivo).locator('xpath=following-sibling::tr[1]');
  await expect(dims('Alquiler del local')).toContainText('Sucursal');
  await expect(dims('Alquiler del local')).toContainText('Centro');
  await expect(dims('Alquiler del local').locator('select')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('un-local-turnos-1280-claro.png'), fullPage: true, animations: 'disabled' });
});

test('Bandeja lote dimensiones · sucursal desactivada y cuenta que no es de resultado', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro, porCodigo, importar, crearSucursal, crearTurno, consultar } = await preparar(page);
  const centro = await crearSucursal('Centro');
  await crearSucursal('Norte');
  const sur = await crearSucursal('Sur');
  const manana = await crearTurno('Mañana', 8, 14);
  const tarde = await crearTurno('Tarde', 14, 22);
  await importar('lote-desactivada-inventado.csv', [
    ['03/11/2026', 'Seguro del local', '-30000,00', 'Efectivo en poder (caja)', 'Sur', 'Tarde', 'No', ''],
    ['04/11/2026', 'Alquiler activo', '-1000,00', 'Efectivo en poder (caja)', 'Centro', '', 'No', ''],
    ['05/11/2026', 'Gasto sin dimensiones', '-500,00', 'Efectivo en poder (caja)', '', '', 'No', ''],
  ]);
  await conPostgres(async (bd) => {
    await bd`update public.sucursales set activa = false where id = ${sur.id}::uuid`;
    await bd`update public.turnos set activa = false where id = ${tarde.id}::uuid`;
  });
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  const tabla = lote.getByRole('table', { name: 'Movimientos del lote importado' });
  const principal = (motivo: string) => tabla.locator('tr.lote-principal').filter({ hasText: motivo });
  const dims = (motivo: string) => principal(motivo).locator('xpath=following-sibling::tr[1]');
  const seguro = dims('Seguro del local');
  await expect(seguro.getByLabel('Sucursal')).toHaveValue(sur.id);
  expect(await seguro.getByLabel('Sucursal').locator('option').allTextContents()).toEqual(['Total', 'Centro', 'Norte', 'Sur (inactiva)']);
  await expect(seguro.getByLabel('Turno')).toHaveValue(tarde.id);
  expect(await seguro.getByLabel('Turno').locator('option').allTextContents()).toEqual(['Total (todos los turnos)', 'Mañana', 'Tarde (inactivo)']);
  // La opción inactiva original se conserva para poder volver a ella.
  await seguro.getByLabel('Sucursal').selectOption(centro.id);
  await expect(seguro.getByLabel('Sucursal').locator(`option[value="${sur.id}"]`)).toHaveText('Sur (inactiva)');
  await seguro.getByLabel('Sucursal').selectOption(sur.id);
  await expect(seguro.getByLabel('Sucursal')).toHaveValue(sur.id);
  await seguro.getByLabel('Turno').selectOption(manana.id);
  await expect(seguro.getByLabel('Turno').locator(`option[value="${tarde.id}"]`)).toHaveText('Tarde (inactivo)');
  await seguro.getByLabel('Turno').selectOption(tarde.id);
  await expect(seguro.getByLabel('Turno')).toHaveValue(tarde.id);
  const alquiler = dims('Alquiler activo');
  expect(await alquiler.getByLabel('Sucursal').locator('option').allTextContents()).toEqual(['Total', 'Centro', 'Norte']);
  expect(await alquiler.getByLabel('Turno').locator('option').allTextContents()).toEqual(['Total (todos los turnos)', 'Mañana']);
  await page.screenshot({ path: info.outputPath('lote-desactivada-1280-claro.png'), fullPage: true, animations: 'disabled' });

  // Punto 2: varios locales, fila sin dimensiones y cuenta no resultado: selectores deshabilitados y sin aviso.
  const sinDims = dims('Gasto sin dimensiones');
  const cuentaSinDims = principal('Gasto sin dimensiones').getByRole('combobox', { name: /^Cuenta contable para / });
  await cuentaSinDims.selectOption(porCodigo('2.1.01.01').id);
  await expect(sinDims.getByLabel('Sucursal')).toBeDisabled();
  await expect(sinDims.getByLabel('Turno')).toBeDisabled();
  await expect(sinDims.getByText('Sucursal, turno y compra común solo van en cuentas de ingreso o gasto: al confirmar se quitan.')).toHaveCount(0);
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await page.screenshot({ path: info.outputPath(`punto2-varias-sin-aviso-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
  await cuentaSinDims.selectOption('');

  await principal('Seguro del local').getByRole('combobox', { name: /^Cuenta contable para / })
    .selectOption(porCodigo('2.1.01.01').id);
  await expect(seguro.getByLabel('Sucursal')).toBeDisabled();
  await expect(seguro.getByLabel('Turno')).toBeDisabled();
  await expect(seguro.getByText('Sucursal, turno y compra común solo van en cuentas de ingreso o gasto: al confirmar se quitan.')).toBeVisible();
  await lote.getByRole('button', { name: 'Confirmar 1 con cuenta', exact: true }).click();
  await expect(lote.getByRole('status')).toHaveText('Se confirmó 1 movimiento.');
  const dimsAsiento = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.renglones_dimensiones d
      join public.renglones r on r.id = d.renglon_id join public.asientos a on a.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id
    where a.libro_id = ${libro}::uuid and a.motivo = 'Seguro del local' and c.codigo = '2.1.01.01'`);
  expect(dimsAsiento[0].n).toBe(0);
  expect((await consultar<AsientoApi[]>('/asientos')).some((a) => (a as unknown as { motivo: string }).motivo === 'Seguro del local')).toBe(true);
});

test('Bandeja lote dimensiones · solo lectura muestra dimensiones como texto y sin selectores', async ({ page, browser }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, sujeto, libro, importar, crearSucursal, crearTurno } = await preparar(page);
  await crearSucursal('Centro');
  await crearSucursal('Norte');
  await crearTurno('Mañana', 8, 14);
  await importar('lote-lectura-dimensiones.csv', [
    ['03/11/2026', 'Compra común de lectura', '-100,00', 'Efectivo en poder (caja)', '', '', 'Sí', 'Motivo inventado'],
    ['04/11/2026', 'Gasto de lectura', '-200,00', 'Efectivo en poder (caja)', 'Centro', 'Mañana', 'No', ''],
  ]);
  const lector = await cuentaInventada('Lector Dimensiones');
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
    const lote = lectorPagina.getByRole('region', { name: 'Lote importado' });
    await expect(lote).toBeVisible();
    await expect(lote.locator('select')).toHaveCount(0);
    await expect(lote.locator('input')).toHaveCount(0);
    await expect(lote.getByRole('button')).toHaveCount(0);
    const tabla = lote.getByRole('table', { name: 'Movimientos del lote importado' });
    const principal = (motivo: string) => tabla.locator('tr.lote-principal').filter({ hasText: motivo });
    const dims = (motivo: string) => principal(motivo).locator('xpath=following-sibling::tr[1]');
    await expect(dims('Compra común de lectura')).toContainText('Común a todos los locales');
    await expect(dims('Compra común de lectura')).toContainText('Por qué es común: Motivo inventado');
    await expect(dims('Gasto de lectura')).toContainText('Centro');
    await expect(dims('Gasto de lectura')).toContainText('Mañana');
    await expect(lote.getByText(/Sucursal y turno se eligen por fila/)).toHaveCount(0);
    for (const ancho of [1280, 375]) {
      await lectorPagina.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
      for (const tema of ['claro', 'oscuro'] as const) {
        await ponerTema(lectorPagina, tema);
        await lectorPagina.screenshot({ path: info.outputPath(`punto5-solo-lectura-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
      }
    }
  } finally {
    await contexto.close();
  }
});

test('Bandeja lote dimensiones · mes cerrado entre importar y confirmar falla con línea y concepto', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro, importar, ensenarReglas, consultar, crearSucursal } = await preparar(page);
  await crearSucursal('Centro');
  await crearSucursal('Norte');
  await ensenarReglas([{ motivo: 'Alquiler de prueba', patron: 'alquiler', codigo: '5.3.01' }]);
  await importar('lote-mes-cerrado.csv', [
    ['20/10/2026', 'Alquiler octubre abierto', '-1000,00', 'Efectivo en poder (caja)', 'Centro', '', 'No', ''],
    ['21/11/2026', 'Alquiler noviembre cerrado', '-2000,00', 'Efectivo en poder (caja)', 'Centro', '', 'No', ''],
  ]);
  const usuario = usuarioDeToken(token);
  await conPostgres(async (bd) => {
    await bd`alter table public.periodos disable trigger user`;
    await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}::uuid, '2026-11-01'::date, 'ok', ${usuario}::uuid, 'persona', 'app', ${usuario}::uuid, 'Titular Lote Dimensiones', now())`;
    await bd`alter table public.periodos enable trigger user`;
  });
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  const antes = (await consultar<AsientoApi[]>('/asientos')).length;
  await lote.getByRole('button', { name: 'Confirmar los 2 con cuenta', exact: true }).click();
  await expect(lote.getByRole('alert')).toContainText('No se confirmó nada. Corregí y volvé a confirmar.');
  await expect(lote.getByRole('alert')).toContainText('Línea 3 («Alquiler noviembre cerrado»): El período 11/2026 está cerrado.');
  const tabla = lote.getByRole('table', { name: 'Movimientos del lote importado' });
  const principal = (motivo: string) => tabla.locator('tr.lote-principal').filter({ hasText: motivo });
  await expect(principal('Alquiler noviembre cerrado').locator('xpath=following-sibling::tr[1]'))
    .toContainText('Línea 3 («Alquiler noviembre cerrado»): El período 11/2026 está cerrado.');
  expect((await consultar<AsientoApi[]>('/asientos')).length).toBe(antes);
  await page.screenshot({ path: info.outputPath('lote-mes-cerrado-1280-claro.png'), fullPage: true, animations: 'disabled' });
});

test('Bandeja lote dimensiones · común sin cuenta no avisa y cambio de empresa limpia lo elegido', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await completarIngreso(page, 'Titular Dos Empresas');
  const token = await tokenDePrueba(page);
  const headers = { Authorization: `Bearer ${token}` };
  async function escribir(url: string, data: object, esperado = 200) {
    const res = await page.request.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Dos Empresas', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const cafe = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: cafe.sujeto_id, estructura: ESTRUCTURA,
    empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }] },
  });
  const sujetos = await (await page.request.get('/api/v1/sujetos', { headers })).json() as { id: string; nombre: string }[];
  const panSujeto = sujetos.find((s) => s.nombre === 'Panadería Ejemplo')!;
  const detalle = await (await page.request.get(`/api/v1/sujetos/${panSujeto.id}`, { headers })).json() as { libros: { id: string }[] };
  const pan = { sujeto_id: panSujeto.id, libro_id: detalle.libros[0].id };
  await operar('responder_negocio', {
    sujeto_id: pan.sujeto_id, lleva_negocio: true, tipo_negocio: 'comercio', nombre: 'Panadería Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operar('guardar_estructura', { sujeto_id: pan.sujeto_id, estructura: ESTRUCTURA });
  for (const libro of [cafe.libro_id, pan.libro_id]) {
    await operar('guardar_mapa_cobro', { libro_id: libro });
    await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
    await operar('abrir_libro', {
      libro_id: libro, fecha_arranque: '2026-10-01', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: '100000' }],
    });
    await conPostgres(async (bd) => {
      await bd`insert into public.sucursales (libro_id, nombre, orden) values (${libro}::uuid, 'Centro', 1), (${libro}::uuid, 'Norte', 2)`;
      await bd`insert into public.turnos (libro_id, nombre, orden) values (${libro}::uuid, 'Mañana', 1)`;
    });
  }
  async function importar(libroId: string, filas: string[][]) {
    const contenido = ['Día;Motivo;Importe;Cuenta;Sucursal;Turno;Común;Motivo común', ...filas.map((f) => f.join(';'))].join('\n');
    const res = await page.request.post(`/api/v1/libros/${libroId}/importaciones/planilla`, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: {
        nombre_archivo: 'lote-empresa.csv', contenido_base64: Buffer.from(contenido).toString('base64'),
        mapeo: { fecha: 0, motivo: 1, importe: 2, cuenta: 3, sucursal: 4, turno: 5, comun: 6, motivo_comun: 7 },
      },
    });
    expect(res.status()).toBe(201);
  }
  await importar(cafe.libro_id, [
    ['03/11/2026', 'Gasto de prueba', '-100,00', '1.1.01.01', '', '', 'No', ''],
    ['04/11/2026', 'Compra común sin cuenta', '-50,00', '1.1.01.01', '', '', 'Sí', 'Motivo inventado'],
  ]);
  await importar(pan.libro_id, [['03/11/2026', 'Gasto de prueba', '-200,00', '1.1.01.01', '', '', 'No', '']]);
  await page.goto(`/bandeja?libro=${cafe.libro_id}&mes=2026-11`);
  const tabla = () => page.getByRole('region', { name: 'Lote importado' }).getByRole('table', { name: 'Movimientos del lote importado' });
  const principal = (motivo: string) => tabla().locator('tr.lote-principal').filter({ hasText: motivo });
  const dims = (motivo: string) => principal(motivo).locator('xpath=following-sibling::tr[1]');
  const comun = dims('Compra común sin cuenta');
  await expect(comun.getByLabel(/^Por qué es común/)).toBeEnabled();
  await expect(comun.getByLabel(/^Por qué es común/)).toHaveValue('Motivo inventado');
  await expect(comun.getByText(/La compra común solo vale para mercadería/)).toHaveCount(0);
  await expect(comun.getByLabel('Sucursal')).toHaveValue('__comun');
  const gasto = dims('Gasto de prueba');
  await gasto.getByLabel('Sucursal').selectOption('Centro');
  await expect(gasto.getByLabel('Sucursal')).not.toHaveValue('');
  // Cambiar de empresa limpia lo elegido: la otra empresa arranca con sus valores iniciales.
  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: 'Panadería Ejemplo, Comercio', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/bandeja\\?libro=${pan.libro_id}`));
  const gastoPan = dims('Gasto de prueba');
  await expect(gastoPan.getByLabel('Sucursal')).toHaveValue('');
  await expect(gastoPan.getByLabel('Turno')).toHaveValue('');
  await expect(principal('Gasto de prueba').getByRole('combobox', { name: /^Cuenta contable para / })).toHaveValue('');
  await gastoPan.getByLabel('Sucursal').selectOption('Norte');
  await page.getByRole('button', { name: 'Panadería Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: 'Café Ejemplo, Gastronomía', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/bandeja\\?libro=${cafe.libro_id}`));
  await expect(dims('Gasto de prueba').getByLabel('Sucursal')).toHaveValue('');
  await page.screenshot({ path: info.outputPath('lote-cambio-empresa-1280-claro.png'), fullPage: true, animations: 'disabled' });
});

test('Bandeja lote dimensiones · fila sin cuenta común sin motivo no traba la confirmación de las demás', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro, porCodigo, importar, crearSucursal } = await preparar(page);
  await crearSucursal('Centro');
  await crearSucursal('Norte');
  const importada = await importar('lote-sin-cuenta-comun.csv', [
    ['03/11/2026', 'Alquiler con cuenta', '-1000,00', 'Efectivo en poder (caja)', 'Centro', '', 'No', ''],
    ['04/11/2026', 'Compra común sin cuenta', '-500,00', 'Efectivo en poder (caja)', '', '', 'Sí', 'Motivo guardado inventado'],
  ]);
  expect(importada.importadas).toBe(2);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-11`);
  const lote = page.getByRole('region', { name: 'Lote importado' });
  const tabla = lote.getByRole('table', { name: 'Movimientos del lote importado' });
  const principal = (motivo: string) => tabla.locator('tr.lote-principal').filter({ hasText: motivo });
  const dims = (motivo: string) => principal(motivo).locator('xpath=following-sibling::tr[1]');
  await principal('Alquiler con cuenta').getByRole('combobox', { name: /^Cuenta contable para / })
    .selectOption(porCodigo('5.3.01').id);
  const comun = dims('Compra común sin cuenta');
  await expect(comun.getByLabel(/^Por qué es común/)).toHaveValue('Motivo guardado inventado');
  await comun.getByLabel(/^Por qué es común/).fill('');
  await lote.getByRole('button', { name: 'Confirmar 1 con cuenta', exact: true }).click();
  await expect(lote.getByRole('status')).toHaveText('Se confirmó 1 movimiento.');
  const estado = await conPostgres((bd) => bd<{ estado: string; comun_confirmado: boolean; motivo_comun: string | null; asiento_id: string | null }[]>`
    select estado, comun_confirmado, motivo_comun, asiento_id from public.propuestas
    where libro_id = ${libro}::uuid order by linea`);
  expect(estado[0].asiento_id).not.toBeNull();
  expect(estado[1]).toMatchObject({ estado: 'pendiente', asiento_id: null, comun_confirmado: true, motivo_comun: 'Motivo guardado inventado' });
  await expect(dims('Compra común sin cuenta').getByLabel(/^Por qué es común/)).toHaveValue('Motivo guardado inventado');
  await page.screenshot({ path: info.outputPath('lote-sin-cuenta-comun-1280-claro.png'), fullPage: true, animations: 'disabled' });
});
