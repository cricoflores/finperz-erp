// #515 · Caja local y Caja administración en la ficha, Bandeja filtrada y Cierre. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { fudoGastosBandeja } from '../../fixtures/fudo-ejemplo';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';
import { pedir, plano, prepararNegocio, revisarPantalla } from './terceros-ayudas';

test.use({ locale: 'es-AR', viewport: { width: 1280, height: 900 }, actionTimeout: 15_000 });

const saldo = (page: Page) => page.getByRole('region', { name: 'Saldo', exact: true });
const importe = (page: Page) => page.locator('#mov-importe');
const fecha = (page: Page) => page.locator('#mov-fecha');
const enviar = (page: Page) => page.locator('.terceros form button[type="submit"]');
const aviso = (page: Page) => page.locator('.terceros [role="status"]');
const avisoCaja = (page: Page) => page.locator('.terceros-aviso-caja');
const medio = (page: Page, nombre: string) => page.getByRole('radio', { name: new RegExp(`^${nombre}`) });

async function mirar(page: Page, nombre: string, info: TestInfo) {
  const antes = page.viewportSize()!;
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      const lugar = `${nombre}-${width}-${tema === 'light' ? 'claro' : 'oscuro'}`;
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${lugar} sin desborde` }).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`${lugar}.png`), animations: 'disabled', fullPage: true });
    }
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize(antes);
}

async function prepararCierre(page: Page) {
  await completarIngreso(page, 'Titular Ejemplo');
  await pedir(page, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await pedir(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await pedir(page, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'servicios', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await pedir(page, 'guardar_estructura', { sujeto_id: sujeto, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await pedir(page, 'guardar_mapa_cobro', { libro_id: libro });
  await pedir(page, 'abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '100000000' }],
  });
  // El control de caja compara la apertura contra Fudo: un arqueo con el mismo saldo y motivo deja el control en orden.
  await pedir(page, 'registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-01', saldo_contado_centavos: '100000000', motivo: 'Saldo de apertura inventado',
  });
  const res = await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) } });
  expect(res.status()).toBe(200);
  const c = Object.fromEntries((await res.json() as { id: string; codigo: string }[]).map((x) => [x.codigo, x.id]));
  const asiento = (fechaAsiento: string, motivo: string, debe: string, haber: string, importeAsiento: string) => pedir(page, 'registrar_asiento', {
    libro_id: libro, fecha: fechaAsiento, tipo: 'manual', motivo, renglones: [{ cuenta_id: debe, debe: importeAsiento }, { cuenta_id: haber, haber: importeAsiento }],
  }) as Promise<{ id: string }>;
  return { libro, c, asiento };
}

async function importarGastos(page: Page, libro: string, filas: Parameters<typeof fudoGastosBandeja>[0]) {
  const contenido = Buffer.from(await fudoGastosBandeja(filas)).toString('base64');
  const r = await page.request.post(`/api/v1/libros/${libro}/importaciones/fudo`, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
    data: { formato: 'fudo_gastos', nombre_archivo: 'fudo-gastos-inventados.xlsx', contenido_base64: contenido },
  });
  expect(r.status(), await r.text()).toBe(201);
}

test('515 · Ficha: caja local y caja administración', async ({ page }, info) => {
  test.setTimeout(240_000);
  const negocio = await prepararNegocio(page);
  const { libro, c } = negocio;
  const proveedor = await negocio.alta('proveedor', 'Distribuidora Sur');
  await negocio.mover(proveedor.id, 'compra_sin_pagar', '2026-11-18', '12870000');
  const cliente = await negocio.alta('cliente', 'Coworking Ejemplo');
  await negocio.asiento('2026-11-12', 'Alquiler de sala inventado', cliente.cuenta_id, c['4.1.01'], '100400,00');
  await negocio.asiento('2026-11-05', 'Aporte inventado a caja administración', c['1.1.01.07'], c['3.1.01'], '100000,00');
  await negocio.asiento('2026-11-13', 'Salida inventada de caja administración', c['3.1.01'], c['1.1.01.07'], '36800,00');

  await page.goto(`/proveedores/${proveedor.id}?libro=${libro}`);
  await expect(saldo(page)).toContainText('$ 128.700,00');
  await revisarPantalla(page, '.terceros', 'estado-2-ficha-proveedor', info);
  await saldo(page).getByRole('link', { name: 'Registrar pago' }).click();
  await expect(page.getByRole('heading', { name: 'Registrar pago', level: 1 })).toBeVisible();

  const leyenda = page.locator('.terceros form fieldset legend');
  await expect(leyenda).toHaveText('¿De dónde salió el pago?');
  const posLeyenda = await leyenda.boundingBox();
  const posImporte = await importe(page).boundingBox();
  expect(posLeyenda!.y, 'La pregunta del medio va antes del importe.').toBeLessThan(posImporte!.y);
  const radios = await page.locator('.terceros form label.opcion').allTextContents();
  expect(radios[0]).toContain('Caja local');
  expect(radios[0]).toContain('La caja que llevás en Fudo');
  expect(radios[1], 'Caja administración va justo después de Caja local.').toContain('Caja administración');
  expect(radios[1]).toContain('El efectivo que manejás fuera de Fudo');

  // Foco en orden visual al enviar con errores: medio, importe, fecha.
  await fecha(page).fill('');
  await enviar(page).click();
  await expect(medio(page, 'Caja local')).toBeFocused();
  await medio(page, 'Caja administración').check();
  await enviar(page).click();
  await expect(importe(page)).toBeFocused();
  await importe(page).fill('1.000');
  await enviar(page).click();
  await expect(fecha(page)).toBeFocused();

  // Estado 4 · Caja local: no se escribe nada y lleva a la Bandeja filtrada.
  await medio(page, 'Caja local').check();
  await expect(page.locator('#mov-importe'), 'Con Caja local no se escribe el importe.').toHaveCount(0);
  await expect(page.locator('#mov-fecha')).toHaveCount(0);
  await expect(page.locator('#mov-motivo')).toHaveCount(0);
  await expect(page.locator('.terceros form button[type="submit"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'La caja local se mueve desde Fudo' })).toBeVisible();
  await expect(page.locator('.terceros-local')).toContainText('Cargá el pago en Fudo como salida de caja. Cuando llega a finperz, en la Bandeja elegís la cuenta de Distribuidora Sur y baja lo que le debés. Acá no se escribe el importe: así la caja local siempre coincide con Fudo.');
  await expect(page.locator('.terceros-local')).toContainText('Si ya lo confirmaste como gasto, no lo cargues de nuevo en Fudo.');
  await expect(page.getByRole('link', { name: 'Ir a la Bandeja' })).toHaveAttribute('href', `/bandeja?libro=${libro}&caja=local&desde_tercero=proveedor:${proveedor.id}`);
  await expect(page.getByRole('link', { name: 'Cancelar' })).toHaveAttribute('href', `/proveedores/${proveedor.id}?libro=${libro}`);
  const panelCuenta = page.locator('.terceros-lado .terceros-previa').filter({ hasText: 'Cómo queda la cuenta' });
  expect(await plano(panelCuenta.locator('dl'))).toBe('Le debés hoy$ 128.700,00');
  await expect(panelCuenta).toContainText('Baja cuando le asignes el movimiento en la Bandeja.');
  await expect(panelCuenta).not.toContainText('Este pago');
  await revisarPantalla(page, '.terceros', 'estado-4-caja-local', info);

  // Volver a Caja administración: reaparece el formulario y se ve cómo queda la caja.
  await medio(page, 'Caja administración').check();
  await expect(importe(page)).toBeVisible();
  await expect(enviar(page)).toBeVisible();
  await importe(page).fill('45.000');
  await fecha(page).fill('2026-11-26');
  const panelCaja = page.locator('.terceros-lado .terceros-previa').filter({ hasText: 'Cómo queda la caja' });
  await expect(panelCaja).toBeVisible();
  expect(await plano(panelCaja.locator('dl'))).toBe('Hay ahora$ 63.200,00Este pago− $ 45.000,00Debería quedar$ 18.200,00');
  await expect(avisoCaja(page)).toHaveCount(0);
  await revisarPantalla(page, '.terceros', 'estado-3-caja-administracion', info);

  await importe(page).fill('75.000');
  await fecha(page).fill('2026-11-27');
  await expect(avisoCaja(page)).toHaveText('La caja administración queda en − $ 11.800,00 el 27/11. No había tanta plata ese día. Podés anotarlo igual, pero noviembre no se cierra hasta que anotes de dónde salió.');
  await expect(panelCaja).toContainText('Debería quedar− $ 11.800,00');
  await expect(page.locator('#mov-acepta')).toHaveCount(0);
  await expect(enviar(page), 'El aviso de caja administración no frena el guardado.').toBeEnabled();
  await revisarPantalla(page, '.terceros', 'estado-3-caja-administracion-negativa', info);

  const asientosAntes = (await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${libro}`))[0].n;
  await importe(page).fill('45.000');
  await fecha(page).fill('2026-11-26');
  await expect(avisoCaja(page)).toHaveCount(0);
  await enviar(page).dblclick();
  await expect(page).toHaveURL(new RegExp(`/proveedores/${proveedor.id}\\?libro=${libro}&registrado=`));
  await expect(aviso(page)).toHaveText('Pago registrado: $ 45.000,00 desde Caja administración. La deuda con Distribuidora Sur baja a $ 83.700,00. No se crea un gasto nuevo. En la caja administración deberían quedar $ 18.200,00.');
  const asientosDespues = (await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${libro}`))[0].n;
  expect(asientosDespues, 'Doble clic en Caja administración no duplica el asiento.').toBe(asientosAntes + 1);
  await expect(saldo(page)).toContainText('$ 83.700,00');

  // Cobro espejo con Caja local.
  await page.goto(`/clientes/${cliente.id}/cobro?libro=${libro}`);
  await medio(page, 'Caja local').check();
  await expect(page.locator('.terceros-local')).toContainText('Cargá el cobro en Fudo como entrada de caja. Cuando llega a finperz, en la Bandeja elegís la cuenta de Coworking Ejemplo y baja lo que te debe. Acá no se escribe el importe: así la caja local siempre coincide con Fudo.');
  await expect(page.locator('.terceros-local')).toContainText('Si ya lo confirmaste como venta, no lo cargues de nuevo en Fudo.');
  expect(await plano(panelCuenta.locator('dl'))).toBe('Te debe hoy$ 100.400,00');
  await revisarPantalla(page, '.terceros', 'estado-4-caja-local-cobro', info);

  // Compra sin pagar: el foco va importe, cuenta, fecha.
  await page.goto(`/proveedores/${proveedor.id}/compra?libro=${libro}`);
  await page.waitForLoadState('networkidle');
  await enviar(page).click();
  await expect(importe(page)).toBeFocused();
  await importe(page).fill('1.000');
  await enviar(page).click();
  await expect(page.locator('#mov-cuenta')).toBeFocused();
  await page.locator('#mov-cuenta').selectOption({ index: 1 });
  await fecha(page).fill('');
  await expect(fecha(page)).toHaveValue('');
  await enviar(page).click();
  await expect(fecha(page)).toBeFocused();
});

test('515 · Bandeja filtrada a la caja local', async ({ page }, info) => {
  test.setTimeout(240_000);
  const negocio = await prepararNegocio(page);
  const { libro, c } = negocio;
  const proveedor = await negocio.alta('proveedor', 'Distribuidora Sur');
  await negocio.mover(proveedor.id, 'compra_sin_pagar', '2026-11-18', '12870000');
  const token = await tokenDePrueba(page);
  const medioPago = await page.request.put(`/api/v1/libros/${libro}/medios-pago`, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() },
    data: { nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: c['1.1.01.01'], canal: 'salon' },
  });
  expect(medioPago.status(), await medioPago.text()).toBe(200);
  await importarGastos(page, libro, [
    { id: 'local-distribuidora', proveedor: 'Distribuidora Sur', categoria: 'Bebidas', comentario: 'Pago de bebidas inventado', fecha: '27/11/2026', importe: '28.700,00', deCaja: 'Si' },
    { id: 'local-verdura', proveedor: 'Verdulería Ejemplo', categoria: 'Varios', comentario: 'Verdura inventada', fecha: '28/11/2026', importe: '1.000,00', deCaja: 'Si' },
    { id: 'admin-alquiler', proveedor: 'Alquiler Inventado', categoria: 'Varios', comentario: 'Alquiler inventado', fecha: '29/11/2026', importe: '2.000,00', deCaja: 'No' },
  ]);

  await page.goto(`/proveedores/${proveedor.id}/pago?libro=${libro}`);
  await medio(page, 'Caja local').check();
  await page.getByRole('link', { name: 'Ir a la Bandeja' }).click();
  await expect(page).toHaveURL(new RegExp(`/bandeja\\?libro=${libro}&caja=local&desde_tercero=proveedor:${proveedor.id}$`));
  await expect(page.getByRole('link', { name: '← Volver a la ficha de Distribuidora Sur' })).toHaveAttribute('href', `/proveedores/${proveedor.id}?libro=${libro}`);
  await expect(await plano(page.locator('.bandeja-filtro'))).toContain('Pendientes de la caja local');
  await expect(page.getByRole('link', { name: 'Ver toda la Bandeja' })).toHaveAttribute('href', `/bandeja?libro=${libro}`);
  await expect(page.getByRole('article'), 'El filtro de caja local oculta los movimientos de la caja administración.').toHaveCount(2);
  await expect(page.getByText('Alquiler Inventado')).toHaveCount(0);
  await mirar(page, 'estado-5-bandeja-filtrada', info);

  await page.getByRole('link', { name: 'Ver toda la Bandeja' }).click();
  await expect(page).toHaveURL(new RegExp(`/bandeja\\?libro=${libro}$`));
  await expect(page.getByRole('article')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Alquiler Inventado', exact: true })).toBeVisible();

  await page.goto(`/bandeja?libro=${libro}&caja=local&desde_tercero=proveedor:${proveedor.id}`);
  const tarjeta = page.getByRole('article').filter({ hasText: 'Distribuidora Sur' });
  await tarjeta.getByRole('button', { name: 'Corregir' }).click();
  const selector = tarjeta.getByLabel('Cuenta', { exact: true });
  await expect(selector, 'El selector no viene con una cuenta preseleccionada.').toHaveValue('');
  await selector.selectOption(proveedor.cuenta_id);
  await tarjeta.getByRole('button', { name: 'Guardar y confirmar' }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('link', { name: '← Volver a la ficha de Distribuidora Sur' }).click();
  await expect(page).toHaveURL(`/proveedores/${proveedor.id}?libro=${libro}`);
  await expect(saldo(page)).toContainText('$ 100.000,00');

  // Un desde_tercero inválido o de otro libro se ignora sin error.
  await page.goto(`/bandeja?libro=${libro}&caja=local&desde_tercero=proveedor:00000000-0000-4000-8000-000000000000`);
  await expect(page.getByRole('link', { name: /Volver a la ficha/ })).toHaveCount(0);
  await expect(page.locator('.bandeja-filtro')).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(1);

  // Con caja=local no se consulta el desvío de Mercado Pago: sin permiso en esa función la vista sigue.
  await conPostgres((bd) => bd.unsafe('revoke execute on function public.consultar_desvio_mp(uuid, date, uuid) from authenticated'));
  try {
    await page.goto(`/bandeja?libro=${libro}&caja=local`);
    await expect(page.locator('.bandeja-filtro')).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(1);
  } finally {
    await conPostgres((bd) => bd.unsafe('grant execute on function public.consultar_desvio_mp(uuid, date, uuid) to authenticated'));
  }

  // Con más de una página, el filtro muestra el rango visible.
  await importarGastos(page, libro, Array.from({ length: 50 }, (_, i) => ({
    id: `paginado-local-${i + 1}`, proveedor: 'Verdulería Ejemplo', categoria: 'Varios',
    comentario: `Verdura paginada inventada ${i + 1}`, fecha: '28/11/2026', importe: '1.000,00', deCaja: 'Si',
  })));
  await page.goto(`/bandeja?libro=${libro}&caja=local`);
  await expect(page.getByText('Mostrando 1–50 de 51', { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Paginación' })).toContainText('Página 1 de 2');
  await page.getByRole('navigation', { name: 'Paginación' }).getByRole('link', { name: 'Siguiente' }).click();
  await expect(page).toHaveURL(/caja=local.*pagina=2/);
  await expect(page.getByText('Mostrando 51–51 de 51', { exact: true })).toBeVisible();
});

test('515 · Cierre en orden con stock sin contar', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, c, asiento } = await prepararCierre(page);
  await asiento('2026-11-05', 'Aporte inventado a caja administración', c['1.1.01.07'], c['3.1.01'], '100000,00');
  await asiento('2026-11-13', 'Salida inventada de caja administración', c['3.1.01'], c['1.1.01.07'], '36800,00');
  await asiento('2026-11-26', 'Compra inventada pagada en efectivo', c['3.1.01'], c['1.1.01.07'], '45000,00');
  await asiento('2026-11-30', 'Aporte inventado de fin de mes', c['1.1.01.07'], c['3.1.01'], '45000,00');
  const compra = await pedir(page, 'crear_cuenta_compra', { libro_id: libro, nombre: 'Café en grano', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' }) as { id: string };
  await conPostgres((bd) => bd`update public.pares_stock set creado_en = '2026-11-01 12:00-03', mes_inicio = '2026-11-01' where libro_id = ${libro}`);
  await asiento('2026-11-10', 'Compra inventada de café en grano', compra.id, c['3.1.01'], '10000,00');

  await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
  await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
  await expect(page.getByText('Listo para aprobar', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Aviso de stock' })).toBeVisible();
  await expect(page.getByText('Podés cerrar igual, pero el costo de noviembre queda como está hoy.')).toBeVisible();
  const saldos = page.locator('.cierre-saldos');
  await expect(saldos).toContainText('Caja administración al 30/11');
  await expect(saldos).toContainText('$ 63.200,00');
  const control = page.locator('.cierre-controles li').filter({ hasText: 'Caja administración sin días en negativo' });
  await expect(control).toContainText('Completo');
  await expect(control).toContainText('El día con menos plata fue al arrancar el mes, el 01/11, con $ 0,00. No hace falta contarla para cerrar.');
  await expect(page.getByText('Si esa plata ya la tenías cuando empezaste')).toHaveCount(0);
  await control.getByText('Ver los movimientos del mes').click();
  const tabla = control.getByRole('region', { name: 'Movimientos de Caja administración' });
  for (const titulo of ['Fecha', 'Movimiento', 'Importe', 'Quedaba']) {
    await expect(tabla.getByRole('columnheader', { name: titulo, exact: true })).toBeVisible();
  }
  await expect(tabla.locator('tbody tr')).toHaveCount(4);
  await expect(tabla.locator('tbody tr.cl-fila-mala')).toHaveCount(0);
  await expect(tabla.locator('tbody td.cl-fecha')).toHaveText(['05/11/2026', '13/11/2026', '26/11/2026', '30/11/2026']);
  for (const celda of await tabla.locator('thead th.cl-fecha, tbody td.cl-fecha').all()) {
    expect(await celda.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('nowrap');
  }
  const tituloTabla = control.getByText('Movimientos de Caja administración en el mes', { exact: true });
  await expect(tituloTabla).toBeVisible();
  await mirar(page, 'estado-13-cierre-en-orden', info);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await tituloTabla.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('515 · Cierre con día negativo y nota del saldo inicial', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, c, asiento } = await prepararCierre(page);
  await asiento('2026-11-05', 'Aporte inventado a caja administración', c['1.1.01.07'], c['3.1.01'], '100000,00');
  await asiento('2026-11-13', 'Salida inventada de caja administración', c['3.1.01'], c['1.1.01.07'], '36800,00');
  await asiento('2026-11-26', 'Compra inventada pagada en efectivo', c['3.1.01'], c['1.1.01.07'], '45000,00');
  const negativo = await asiento('2026-11-27', 'Pago inventado que deja la caja en negativo', c['3.1.01'], c['1.1.01.07'], '30000,00');
  await asiento('2026-11-30', 'Aporte inventado de fin de mes', c['1.1.01.07'], c['3.1.01'], '45000,00');

  await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
  await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
  const control = page.locator('.cierre-controles li').filter({ hasText: 'Caja administración sin días en negativo' });
  await expect(control, 'El cierre controla la caja administración sin días en negativo.').toHaveCount(1);
  await expect(control).toContainText('Revisar');
  await expect(page.getByText('Todavía no cierra', { exact: true })).toBeVisible();
  await expect(page.getByText('Lo que falta', { exact: true })).toBeVisible();
  await expect(page.locator('section').filter({ has: page.locator('#cierre-faltantes') })).toContainText('Caja administración sin días en negativo');
  await expect(page.getByRole('button', { name: /Aprobar y bloquear/ })).toHaveCount(0);
  await expect(page.getByLabel('Código del autenticador')).toHaveCount(0);
  const saldos = page.locator('.cierre-saldos');
  await expect(saldos).toContainText('Caja administración al 30/11');
  await expect(saldos).toContainText('$ 33.200,00');
  await expect(control).toContainText('El 27/11 quedó en − $ 11.800,00. De una caja no puede salir más plata de la que tiene. No se puede cerrar igual explicando un motivo: primero hay que corregir el saldo.');
  await expect(control.getByRole('link', { name: 'Pasar plata entre cajas' })).toHaveAttribute('href', `/financieros-varios/pase?libro=${libro}`);
  await expect(control.getByRole('link', { name: 'Un socio puso efectivo' })).toHaveAttribute('href', `/financieros-varios/socio?libro=${libro}&tipo=efectivo`);
  await expect(control).toContainText('Si falta anotar plata que vino de la caja local:');
  await expect(control).toContainText('Si un socio puso plata en esta caja:');
  await expect(control).toContainText('Si un pago tiene mal la caja, la fecha o el importe, corregilo con una reversa de la misma fecha del pago:');
  const diario = control.getByRole('link', { name: 'Libro diario' });
  await expect(diario).toHaveAttribute('href', `/movimientos?libro=${libro}&desde=2026-11-01&hasta=2026-11-30&cuenta_id=${c['1.1.01.07']}`);
  await expect(control).toContainText('Si esa plata ya la tenías cuando empezaste, cargala en el Libro diario con la fecha de inicio (si ese mes está cerrado, el primer día abierto): Caja administración contra Resultados acumulados. Si llegó después, no va ahí: anotala como lo que fue (un pase, plata de un socio, una extracción del banco o un cobro).');
  await control.getByText('Ver los movimientos del mes').click();
  const filaMala = control.locator('tbody tr.cl-fila-mala');
  await expect(filaMala).toHaveCount(1);
  await expect(filaMala).toContainText('27/11');
  await expect(filaMala).toContainText('− $ 11.800,00');
  await mirar(page, 'estado-14-cierre-con-negativo', info);

  await diario.click();
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${libro}.*cuenta_id=${c['1.1.01.07']}`));
  await expect(page.locator('#filtro-cuenta')).toHaveValue(c['1.1.01.07']);
  await expect(page.locator('#filtro-desde')).toHaveValue('2026-11-01');
  await expect(page.locator('#filtro-hasta')).toHaveValue('2026-11-30');

  // G1/G2: una reversa en la misma fecha saca el día negativo y el mes vuelve a estar listo.
  await pedir(page, 'revertir_asiento', { asiento_id: negativo.id, fecha: '2026-11-27', motivo: 'Reversa inventada de la misma fecha' });
  await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
  await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
  await expect(page.getByText('Listo para aprobar', { exact: true })).toBeVisible();
  const controlFinal = page.locator('.cierre-controles li').filter({ hasText: 'Caja administración sin días en negativo' });
  await expect(controlFinal).toContainText('Completo');
  await expect(page.getByText('Si esa plata ya la tenías cuando empezaste')).toHaveCount(0);
});

test('515 · Cierre distingue la migración pendiente de un permiso rechazado', async ({ page }) => {
  test.setTimeout(180_000);
  const { libro } = await prepararCierre(page);
  const firma = 'public.consultar_control_cierre_fudo(uuid,date,text)';
  let original = '';
  const redefinir = (cuerpo: string) => conPostgres((bd) => bd.unsafe(`create or replace function public.consultar_control_cierre_fudo(p_libro uuid, p_mes date, p_control text) returns jsonb language plpgsql security definer set search_path = '' as $$
    begin
      ${cuerpo}
      return public.consultar_control_cierre_fudo_original(p_libro, p_mes, p_control);
    end $$`));
  const probar = async (cuerpo: string, esperado: string) => {
    await redefinir(cuerpo);
    await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
    await expect(page.locator('p.error[role="alert"]')).toHaveText(esperado);
  };
  const migracion = 'Falta actualizar la base de datos para revisar la caja administración. Aplicá la actualización pendiente y probá de nuevo.';
  try {
    await conPostgres(async (bd) => {
      const [fila] = await bd.unsafe(`select pg_get_functiondef('${firma}'::regprocedure) as def`) as unknown as { def: string }[];
      original = fila.def;
      await bd.unsafe(`alter function ${firma} rename to consultar_control_cierre_fudo_original`);
      await bd.unsafe(`create function public.consultar_control_cierre_fudo(p_libro uuid, p_mes date, p_control text) returns jsonb language plpgsql security definer set search_path = '' as $$
        begin
          return public.consultar_control_cierre_fudo_original(p_libro, p_mes, p_control);
        end $$`);
      await bd.unsafe(`grant execute on function ${firma} to authenticated, finperz_motor`);
    });
    await page.goto(`/cierre?libro=${libro}&mes=2026-11`);
    await probar("if p_control = 'caja_admin' then raise sqlstate '22023'; end if;", migracion);
    await probar("if p_control = 'caja_admin' then raise sqlstate '42501'; end if;", 'No tenés permiso para esta operación.');
    await probar("if p_control = 'caja_admin' then raise sqlstate '42883'; end if;", migracion);
    await probar("if p_control = 'ventas' then raise sqlstate '22023'; end if;", 'mes: indicá un mes válido.');
    await probar("if p_control = 'ventas' then raise sqlstate '42883'; end if;", 'No pudimos terminar los controles. Probá de nuevo.');
  } finally {
    await conPostgres(async (bd) => {
      await bd.unsafe(`drop function if exists ${firma}`);
      if (original) await bd.unsafe(`alter function public.consultar_control_cierre_fudo_original(uuid,date,text) rename to consultar_control_cierre_fudo`);
    });
  }
});
