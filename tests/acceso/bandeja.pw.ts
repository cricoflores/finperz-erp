import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { fudoGastosBandeja, fudoVentasBandeja } from '../../fixtures/fudo-ejemplo';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

async function preparar(page: Page, abrir = false, forma = 'persona_humana', profesional?: string) {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };

  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', {
    nombre: 'Titular de prueba',
    profesionales: profesional ? [{ correo: profesional, especialidad: 'contador', confirmar_propuestas: false, aprobar_cierre: false }] : [],
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma, datos_fiscales: 'despues',
    ...(forma === 'srl' ? { socios: [
      { nombre: 'Persona A', cuit: '20123456786', porcentaje: '60' },
      { nombre: 'Persona B', cuit: '20111111112', porcentaje: '40' },
    ] } : {}),
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  if (abrir) {
    await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
    await operar('abrir_libro', {
      libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: '100000' }],
    });
  } else {
    await operar('fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' });
  }
  const api = `/api/v1/libros/${libro}`;
  async function consultar(ruta: string) {
    const res = await page.request.get(api + ruta, { headers });
    expect(res.status(), ruta).toBe(200);
    return res.json();
  }
  async function importar(formato: 'fudo_gastos' | 'fudo_ventas', archivo: Uint8Array) {
    return escribir(`${api}/importaciones/fudo`, {
      formato, nombre_archivo: 'fudo-bandeja-ejemplo.xlsx', contenido_base64: Buffer.from(archivo).toString('base64'),
    }, 201);
  }
  const cuentas = await consultar('/cuentas') as { id: string; codigo: string; imputable: boolean; tipo: string }[];
  const caja = cuentas.find((c) => c.codigo === '1.1.01.01')!;
  await escribir(`${api}/medios-pago`, { nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon' }, 200, 'put');
  return { libro, api, consultar, escribir, importar, cuentas, ruta: `/bandeja?libro=${libro}&mes=2026-11` };
}

test('Bandeja · corregir y confirmar actualiza el menú; ambas reglas solo leen su campo', async ({ page }, info) => {
  const { cuentas, consultar, importar } = await preparar(page, true);
  const contraparte = cuentas.find((c) => c.codigo === '5.3.01')!;
  const alternativa = cuentas.find((c) => c.codigo === '5.3.02')!;
  await importar('fudo_gastos', await fudoGastosBandeja([
    { id: 'uno', proveedor: 'Verdulería de prueba', comentario: 'Compra del turno' },
    { id: 'dos', proveedor: 'Proveedor común', comentario: 'Hielo molido' },
    { id: 'tres', proveedor: 'Proveedor de la corrección', comentario: 'Un texto largo '.repeat(18).trim() },
  ]));
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu.getByRole('link', { name: 'Bandeja, 3 pendientes', exact: true }), 'El menú cuenta las tres propuestas del negocio.').toBeVisible();
  await menu.getByRole('link', { name: 'Bandeja, 3 pendientes', exact: true }).click();
  await expect(menu.getByRole('link', { name: 'Bandeja, 3 pendientes', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Inicio', exact: true })).not.toHaveAttribute('aria-current', 'page');
  const porProveedor = page.getByRole('article').filter({ hasText: 'Verdulería de prueba' });
  await expect(porProveedor.getByText('Sin cuenta propuesta'), 'Una fila sin cuenta muestra que le falta clasificar.').toBeVisible();
  await expect(porProveedor.getByText('− $ 320,50')).toBeVisible();
  await expect(porProveedor.getByRole('button', { name: 'Confirmar', exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('bandeja-escritorio.png'), fullPage: true });

  await porProveedor.getByRole('button', { name: 'Enseñar una regla' }).click();
  await porProveedor.getByLabel('Cuando').selectOption('proveedor');
  await expect(porProveedor.getByLabel('Proveedor')).toHaveValue('Verdulería de prueba');
  await porProveedor.getByLabel('Va a la cuenta').selectOption(contraparte.id);
  await porProveedor.getByRole('button', { name: 'Guardar la regla y confirmar' }).click();
  await expect(menu.getByRole('link', { name: 'Bandeja, 2 pendientes', exact: true })).toBeVisible();

  const porComentario = page.getByRole('article').filter({ hasText: 'Hielo molido' });
  await porComentario.getByRole('button', { name: 'Enseñar una regla' }).click();
  await porComentario.getByLabel('Texto del comentario').fill('hielo');
  await porComentario.getByLabel('Va a la cuenta').selectOption(alternativa.id);
  await porComentario.getByRole('button', { name: 'Guardar la regla y confirmar' }).click();
  await expect(menu.getByRole('link', { name: 'Bandeja, 1 pendiente', exact: true })).toBeVisible();

  const correccion = page.getByRole('article').filter({ hasText: 'Proveedor de la corrección' });
  await correccion.getByRole('button', { name: 'Corregir' }).click();
  await correccion.getByLabel('Cuenta', { exact: true }).selectOption(alternativa.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('bandeja-celular.png'), fullPage: true });
  await correccion.getByRole('button', { name: 'Guardar y confirmar' }).click();
  const botonMenu = page.getByRole('button', { name: 'Menú', exact: true });
  await expect(botonMenu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true })).toBeHidden();
  await botonMenu.click();
  await expect(botonMenu).toHaveAttribute('aria-expanded', 'true');
  const bandejaVacia = menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true });
  await expect(bandejaVacia).toBeVisible();
  await expect(bandejaVacia.locator('.menu-lateral-num')).toHaveCount(0);
  await expect(page.getByText('No queda nada para revisar.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('bandeja-vacia-celular.png'), fullPage: true });
  await botonMenu.click();
  await expect(botonMenu).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole('link', { name: 'Ya resueltos' }).click();
  await expect(page.getByRole('article')).toHaveCount(3);
  expect(await consultar('/propuestas?estado=confirmada')).toEqual(expect.arrayContaining([
    expect.objectContaining({ proveedor: 'Proveedor de la corrección', contrapartida_id: alternativa.id, asiento_id: expect.any(String) }),
  ]));

  await importar('fudo_gastos', await fudoGastosBandeja([
    { id: 'a', proveedor: 'VERDULERÍA DE PRUEBA', comentario: 'Bananas' },
    { id: 'b', proveedor: 'Otro proveedor', comentario: 'Dos bolsas de hielo' },
    { id: 'c', proveedor: 'Verdulería de prueba y más', comentario: 'Proveedor parecido' },
    { id: 'd', proveedor: 'Hielo', comentario: 'Verdulería de prueba', categoria: 'Hielo' },
  ]));
  await menu.getByRole('button', { name: 'Puntos de venta', exact: true }).click();
  await menu.getByRole('link', { name: 'Importar Fudo', exact: true }).click();
  await page.getByRole('link', { name: 'Bandeja, 4 pendientes', exact: true }).click();
  // Los que tomaron la cuenta de una regla se ven en su grupo, y los demás de a uno.
  await expect(page.getByRole('region', { name: 'El comentario contiene «hielo»' }).getByText(/^5\.3\.02 /)).toBeVisible();
  const sugerida = page.getByRole('region', { name: /^El proveedor es «/ });
  await expect(sugerida.getByText(/^5\.3\.01 /)).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').filter({ hasText: 'Proveedor parecido' }).getByText('Sin cuenta propuesta')).toBeVisible();
  await expect(page.getByRole('article', { name: 'Hielo', exact: true }).getByText('Sin cuenta propuesta')).toBeVisible();
  await sugerida.getByRole('button', { name: 'Ver el que queda' }).click();
  await expect(sugerida.getByRole('table')).toContainText('Bananas');
  await sugerida.getByRole('button', { name: 'Confirmar 1', exact: true }).click();
  await expect(menu.getByRole('link', { name: 'Bandeja, 3 pendientes', exact: true })).toBeVisible();
});

test('Bandeja · decisiones de consumo interno y aviso al descartar la anulación', async ({ page }, info) => {
  const { api, escribir, importar, consultar, ruta } = await preparar(page);
  const interno = 'Consumo de prueba';
  await escribir(`${api}/medios-pago`, { nombre: interno, tipo_destino: 'consumo_interno', canal: 'salon' }, 200, 'put');
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'V-1', medio: interno, estado: 'Eliminada', importe: '1200', dia: '10/11/2026' },
    { id: 'V-2', medio: interno, estado: 'Eliminada', importe: '1500', dia: '11/11/2026' },
    { id: 'V-3', medio: 'Efectivo', estado: 'Eliminada', importe: '900', dia: '12/11/2026' },
    { id: 'V-4', medio: interno, estado: 'Cerrada', importe: '800', dia: '13/11/2026' },
    { id: 'V-4', medio: interno, estado: 'Cerrada', importe: '-800', dia: '14/11/2026' },
  ]));
  await page.goto(ruta);
  const si = page.getByRole('article').filter({ hasText: '10/11/2026' });
  const no = page.getByRole('article').filter({ hasText: '11/11/2026' });
  const habitual = page.getByRole('article').filter({ hasText: '12/11/2026' });
  await expect.soft(si.getByRole('button', { name: 'Sí fue un consumo interno', exact: true }),
    'La propuesta de consumo muestra la decisión afirmativa aprobada.').toBeVisible();
  await expect.soft(no.getByRole('button', { name: 'No fue un consumo interno', exact: true }),
    'La propuesta de consumo muestra la decisión negativa aprobada.').toBeVisible();
  await expect.soft(habitual.getByRole('button', { name: 'Sí fue una venta', exact: true }),
    'La etiqueta de consumo no se usa en ventas de efectivo.').toBeVisible();
  const anulacion = page.getByRole('article').filter({ hasText: '14/11/2026' });
  await expect.soft(anulacion.getByText('Descartar la anulación no revierte el consumo ya registrado', { exact: true }),
    'La anulación muestra el aviso aprobado antes de descartar.').toBeVisible();
  expect(info.errors).toHaveLength(0);
  await page.screenshot({ path: info.outputPath('decisiones-consumo-interno.png'), fullPage: true });

  await si.getByRole('button', { name: 'Sí fue un consumo interno', exact: true }).click();
  const costo = si.getByLabel('Costo en pesos');
  await expect(costo).toBeVisible();
  expect((await costo.boundingBox())?.width).toBeGreaterThan(120);
  await no.getByRole('button', { name: 'No fue un consumo interno', exact: true }).click();
  await expect(no).toHaveCount(0);

  const registrado = page.getByRole('article').filter({ hasText: '13/11/2026' });
  await registrado.getByLabel('Costo en pesos').fill('450,25');
  await registrado.getByRole('button', { name: 'Guardar el costo' }).click();
  await registrado.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(registrado).toHaveCount(0);
  const asientos = await consultar('/asientos');
  await anulacion.getByRole('button', { name: 'Descartar la anulación' }).click();
  await expect(anulacion).toHaveCount(0);
  expect(await consultar('/asientos')).toEqual(asientos);
  expect(await consultar('/propuestas?estado=confirmada')).toEqual([
    expect.objectContaining({ fudo_venta_id: 'V-4', asiento_id: expect.any(String) }),
  ]);
});

test('Bandeja · desvío de Mercado Pago en solo lectura y sin sumar pendientes', async ({ page }, info) => {
  const { api, escribir, consultar, ruta } = await preparar(page);
  const par = await escribir(`${api}/cuentas/alta`, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP del Café Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }, 201);
  const contenido = [
    'Fecha (date_created);Aprobación (date_approved);Operación (operation_id);Estado (status);Monto (transaction_amount)',
    '2026-11-10T12:00:00-03:00;2026-11-10T12:00:00-03:00;op-ejemplo-01;approved;320,50',
  ].join('\n');
  await escribir(`${api}/importaciones/mercado-pago/ventas`, {
    billetera_id: par.billetera_mp.id, nombre_archivo: 'reporte-mp-inventado.csv', contenido,
  }, 201);

  const respuesta = await consultar('/desvios-mp?mes=2026-11') as { avisos: { mensaje: string }[] };
  expect(respuesta.avisos).toHaveLength(1);
  const asientos = await consultar('/asientos');
  await page.goto(ruta);
  const avisos = page.getByRole('region', { name: 'Avisos de Mercado Pago' });
  await expect.soft(avisos.getByText(respuesta.avisos[0].mensaje, { exact: true }), 'La pantalla muestra el aviso que calcula el motor.').toBeVisible();
  await expect.soft(avisos.getByRole('button'), 'El aviso no ofrece acciones contables.').toHaveText(['Ver avisos']);
  await expect(page.getByRole('navigation', { name: 'Menú del negocio' }).getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('bandeja-aviso-mercado-pago.png'), fullPage: true });
  await avisos.getByLabel('Mes de los avisos').fill('2026-10');
  await avisos.getByRole('button', { name: 'Ver avisos' }).click();
  await expect(avisos.getByText('No hay avisos para este mes.'), 'Cambiar de mes no arrastra avisos de noviembre.').toBeVisible();
  expect(await consultar('/asientos')).toEqual(asientos);
});

test('Bandeja · sin sesión y con un libro ajeno no se ven las propuestas', async ({ browser, page }) => {
  const { ruta, importar } = await preparar(page);
  await importar('fudo_gastos', await fudoGastosBandeja([{ id: 'privado', proveedor: 'Proveedor solo de prueba', comentario: 'Detalle privado inventado' }]));
  const ajeno = await browser.newPage();
  await ajeno.goto(ruta);
  await expect(ajeno).toHaveURL(/\/entrar$/);
  await completarIngreso(ajeno);
  await ajeno.goto(ruta);
  await expect(ajeno).toHaveURL(/\/empezar$/);
  await expect(ajeno.getByText('Detalle privado inventado')).toHaveCount(0);
  await ajeno.close();
});

test('133 · la bandeja de una SRL ofrece las cuentas de sus socios y ninguna 3.1.02', async ({ page }) => {
  const { ruta, importar } = await preparar(page, true, 'srl');
  await importar('fudo_gastos', await fudoGastosBandeja([
    { id: 'gasto-srl', proveedor: 'Proveedor inventado', comentario: 'Gasto por cuenta de Persona A' },
  ]));
  await page.goto(ruta);
  const propuesta = page.getByRole('article').filter({ hasText: 'Proveedor inventado' });
  await propuesta.getByRole('button', { name: 'Corregir' }).click();
  const opciones = propuesta.getByLabel('Cuenta', { exact: true }).getByRole('option');
  await expect(opciones.filter({ hasText: /1[.]1[.]04[.]50.*Persona A/ })).toHaveCount(1);
  await expect(opciones.filter({ hasText: /3[.]1[.]02/ })).toHaveCount(0);
});


test('R1.1 · elegir días listos, ver totales y confirmar en lote desde la Bandeja', async ({ page }, info) => {
  const { api, escribir, consultar, ruta } = await preparar(page, true);
  const par = await escribir(`${api}/cuentas/alta`, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Lote Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }, 201);
  await escribir(`${api}/medios-pago`, {
    nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: par.cuenta_acreditar.id, canal: 'salon',
  }, 200, 'put');
  const archivo = await fudoVentasBandeja([
    { id: 'L-02', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026' },
    { id: 'L-03', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '03/11/2026' },
    { id: 'L-04', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '04/11/2026' },
    { id: 'L-05', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '05/11/2026' },
    { id: 'L-06', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '06/11/2026' },
    { id: 'L-09', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '09/11/2026', propina: '100,00' },
    { id: 'L-10', medio: 'Billetera Nueva Ejemplo', estado: 'Cerrada', importe: '1.000,00', dia: '10/11/2026' },
    { id: 'L-11', medio: 'Efectivo', estado: 'Eliminada', importe: '1.000,00', dia: '11/11/2026' },
    { id: 'L-12', medio: 'Mercado Pago QR', estado: 'Cerrada', importe: '1.000,00', dia: '12/11/2026', propina: '100,00' },
  ]);
  await escribir(`${api}/importaciones/fudo`, {
    formato: 'fudo_ventas', nombre_archivo: 'ventas-lote-ejemplo.xlsx', contenido_base64: Buffer.from(archivo).toString('base64'),
  }, 201);
  const reporteMp = [
    'Fecha (date_created);Aprobación (date_approved);Operación (operation_id);Estado (status);Monto (transaction_amount)',
    '2026-11-12T12:00:00-03:00;2026-11-12T12:00:00-03:00;op-lote-01;approved;1.500,00',
  ].join('\n');
  await escribir(`${api}/importaciones/mercado-pago/ventas`, {
    billetera_id: par.billetera_mp.id, nombre_archivo: 'ventas-mp-lote.csv', contenido: reporteMp,
  }, 201);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(ruta);
  const listos = page.getByRole('region', { name: 'Días listos para confirmar' });
  await expect(listos).toBeVisible();
  await expect(listos.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(6);
  const frenados = page.getByRole('region', { name: 'Días frenados y sus motivos' });
  await expect(frenados).toContainText('Medio sin asignar');
  await expect(frenados).toContainText('Venta en revisión');
  await expect(frenados).toContainText('Propina sin revisar');
  await expect(page.getByRole('button', { name: 'Elegir días y confirmar' })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('bandeja-por-dia-escritorio.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await page.screenshot({ path: info.outputPath('bandeja-por-dia-escritorio-oscuro.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();

  const todos = page.getByRole('button', { name: 'Seleccionar todos los días listos' });
  await expect(todos).toBeVisible();
  await todos.click();
  await expect(page.getByRole('button', { name: 'Quitar selección' })).toBeVisible();
  await expect(listos.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(6);
  for (const casilla of await listos.getByRole('checkbox', { name: /^Elegir el día/ }).all()) await expect(casilla).toBeChecked();
  await expect(page.locator('.bandeja-sel-info')).toContainText('6 días seleccionados');
  await expect(page.locator('.bandeja-sel-info')).toContainText('$ 6.000,00');

  await page.getByRole('checkbox', { name: 'Elegir el día 09/11/2026' }).uncheck();
  await expect(page.locator('.bandeja-sel-info')).toContainText('5 días seleccionados');
  await expect(page.locator('.bandeja-sel-info')).toContainText('$ 5.000,00');
  await expect(page.getByRole('button', { name: 'Seleccionar todos los días listos' })).toBeVisible();
  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await expect(page.locator('.bandeja-sel-info')).toContainText('6 días seleccionados');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('bandeja-por-dia-celular.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await page.screenshot({ path: info.outputPath('bandeja-por-dia-celular-oscuro.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const conf = page.locator('.confirmacion-lote');
  await expect(page.getByRole('heading', { name: 'Elegir días y confirmar' })).toBeVisible();
  await expect(conf).toContainText('6 días elegidos');
  await expect(conf).toContainText('Ventas y anulaciones');
  await expect(conf.locator('.confirmacion-cifras')).toContainText('$ 6.000,00');
  await expect(conf.getByRole('list', { name: 'Total por medio de pago' })).toContainText('$ 6.000,00');
  await expect(conf.getByRole('list', { name: 'Total por canal' })).toContainText('$ 6.000,00');
  await expect(conf).toContainText('$ 100,00');
  await page.screenshot({ path: info.outputPath('confirmacion-lote-escritorio.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await page.screenshot({ path: info.outputPath('confirmacion-lote-escritorio-oscuro.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  await conf.getByRole('button', { name: 'Confirmar 6 días' }).click();
  await expect(page.getByRole('heading', { name: 'Resultado de la confirmación' })).toBeVisible();
  const ok = page.getByRole('region', { name: 'Confirmados' });
  const no = page.getByRole('region', { name: 'No se confirmaron' });
  await expect(ok).toContainText('6');
  await expect(ok).toContainText('$ 6.000,00');
  await expect(no).toContainText('3 días');
  await expect(no).toContainText('Medio sin asignar');
  await expect(no).toContainText('Venta en revisión');
  await expect(no).toContainText('Propina sin revisar');
  // El refresco del servidor actualiza la pestaña y el menú antes de las capturas del resultado.
  await expect(page.getByRole('navigation', { name: 'Qué mostrar' }).getByRole('link', { name: 'Para revisar (3)', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Menú del negocio' }).getByRole('link', { name: 'Bandeja, 3 pendientes', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('resultado-lote-escritorio.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await page.screenshot({ path: info.outputPath('resultado-lote-escritorio-oscuro.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();

  const asientos = await consultar('/asientos') as {
    fecha: string; tipo: string; renglones: { debe_centavos: string; haber_centavos: string }[];
  }[];
  expect(asientos.filter((a) => a.tipo === 'automatico').map((a) => a.fecha).sort())
    .toEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09']);
  const conPropina = asientos.find((a) => a.tipo === 'automatico' && a.fecha === '2026-11-09')!;
  const total = (lado: 'debe_centavos' | 'haber_centavos') => conPropina.renglones.reduce((s, r) => s + BigInt(r[lado]), 0n);
  expect([total('debe_centavos'), total('haber_centavos')], 'La propina en efectivo no entra en el asiento.').toEqual([100000n, 100000n]);
  const pendientes = await consultar('/propuestas?estado=pendiente') as { fecha: string }[];
  expect(pendientes.map((p) => p.fecha).sort()).toEqual(['2026-11-10', '2026-11-11', '2026-11-12']);

  await page.getByRole('button', { name: 'Volver a la bandeja' }).click();
  await expect(page.getByRole('heading', { name: 'Bandeja', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(0);
  await expect(frenados.getByRole('row')).toHaveCount(4);
  await expect(page.getByRole('article')).toHaveCount(3);
  const cardPropina = page.getByRole('article').filter({ hasText: '12/11/2026' });
  await cardPropina.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true }).click();
  await expect(cardPropina.getByRole('link', { name: 'Ver el día' })).toBeVisible();
  await expect(frenados).not.toContainText('Propina sin revisar');
  await expect(page.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(0);
});

test('R1.1 · con permiso solo ver no aparece el botón de lote y el intento forzado da 403', async ({ page, browser, baseURL }) => {
  const lector = await cuentaInventada('Lector Ejemplo');
  const { libro, importar, consultar, ruta } = await preparar(page, true, 'persona_humana', lector.email);
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'V-L1', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026' },
  ]));
  await page.goto(ruta);
  await expect(page.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' })).toBeVisible();

  const contextoLector = await browser.newContext({ baseURL });
  try {
    const paginaLector = await contextoLector.newPage();
    await entrarConUsuario(paginaLector, lector);
    const token = await tokenDePrueba(paginaLector);
    const cabecera = { Authorization: 'Bearer ' + token };
    const invitaciones = await paginaLector.request.get('/api/v1/invitaciones', { headers: cabecera });
    expect(invitaciones.status()).toBe(200);
    const [invitacion] = await invitaciones.json();
    const aceptada = await paginaLector.request.post('/api/v1/invitaciones', {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    });
    expect(aceptada.status()).toBe(201);
    await paginaLector.goto(ruta);
    const lista = paginaLector.getByRole('region', { name: 'Días listos para confirmar' });
    await expect(lista).toContainText('$ 1.000,00');
    await expect(paginaLector.getByRole('checkbox')).toHaveCount(0);
    await expect(paginaLector.getByText('Podés ver las propuestas. Para resolverlas necesitás permiso para confirmar.')).toBeVisible();
    await expect(paginaLector.getByRole('button', { name: /Seleccionar todos los días listos/ })).toHaveCount(0);
    await paginaLector.getByRole('link', { name: 'Ver ventas del 02/11/2026' }).click();
    await expect(paginaLector.getByRole('table', { name: 'Ventas de la fecha' })).toContainText('Venta V-L1');
    await expect(paginaLector.getByRole('button', { name: /^Confirmar/ }), 'Quien solo mira abre el día, pero no lo confirma.').toHaveCount(0);
    const intento = await paginaLector.request.post(`/api/v1/libros/${libro}/ventas-fudo/resumen-lote`, {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { mes: '2026-11' },
    });
    expect(intento.status()).toBe(403);
    expect(await intento.json()).toEqual({ error: 'No tenés permiso para confirmar propuestas.' });
    const asientos = await consultar('/asientos') as { tipo: string }[];
    expect(asientos.filter((a) => a.tipo === 'automatico')).toEqual([]);
  } finally {
    await contextoLector.close();
  }
});

test('368 · propinas que no frenan se informan: efectivo, tarjeta, delivery y transferencia', async ({ page }, info) => {
  const { api, escribir, importar, ruta } = await preparar(page, true);
  const tarjeta = await escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'pasarela_cobro', nombre: 'Tarjeta Ejemplo', moneda: 'ARS' }, 201);
  const delivery = await escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'plataforma_delivery', nombre: 'PedidosYa Ejemplo', moneda: 'ARS' }, 201);
  const banco = await escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'bancos', nombre: 'Banco Ejemplo', moneda: 'ARS' }, 201);
  for (const [nombre, cuenta_id, canal] of [
    ['Tarjeta', tarjeta.id, 'salon'], ['PedidosYa', delivery.id, 'delivery'], ['Transferencia', banco.id, 'salon'],
  ] as const) {
    await escribir(`${api}/medios-pago`, { nombre, tipo_destino: 'cuenta', cuenta_id, canal }, 200, 'put');
  }
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'T-1', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026', propina: '100,00' },
    { id: 'T-2', medio: 'Tarjeta', estado: 'Cerrada', importe: '1.000,00', dia: '03/11/2026', propina: '100,00' },
    { id: 'T-3', medio: 'PedidosYa', estado: 'Cerrada', importe: '1.000,00', dia: '04/11/2026', propina: '100,00' },
    { id: 'T-4', medio: 'Transferencia', estado: 'Cerrada', importe: '1.000,00', dia: '05/11/2026', propina: '100,00' },
    // Un día frenado por otro motivo conserva la tarjeta y muestra la propina informada, sin ofrecer «se toma de Mercado Pago».
    { id: 'T-5', medio: 'Tarjeta', estado: 'Cerrada', importe: '1.000,00', dia: '06/11/2026', propina: '100,00' },
    { id: 'T-6', medio: 'Billetera Nueva Ejemplo', estado: 'Cerrada', importe: '1.000,00', dia: '06/11/2026' },
  ]));
  await page.goto(ruta);
  const listos = page.getByRole('region', { name: 'Días listos para confirmar' });
  await expect(listos.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago' })).toHaveCount(0);
  const frenados = page.getByRole('region', { name: 'Días frenados y sus motivos' });
  await expect(frenados).toContainText('Medio sin asignar');
  const tarjetaFrenada = page.getByRole('article').filter({ hasText: '06/11/2026' }).filter({ hasText: 'Tarjeta' });
  await expect(tarjetaFrenada).toContainText('Propina informada: no frena el día ni entra en el asiento.');
  await expect(tarjetaFrenada.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago' })).toHaveCount(0);
  await expect(tarjetaFrenada.getByRole('link', { name: 'Ver el día' })).toBeVisible();

  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await expect(page.locator('.bandeja-sel-info')).toContainText('4 días seleccionados');
  await expect(page.locator('.bandeja-sel-info')).toContainText('$ 4.000,00');
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const conf = page.locator('.confirmacion-lote');
  await expect(conf.locator('.confirmacion-cifras')).toContainText('$ 4.000,00');
  await expect(conf).toContainText('$ 400,00');
  await expect(conf).toContainText('no entran en estos asientos');
  await page.screenshot({ path: info.outputPath('propinas-informadas-confirmacion.png'), fullPage: true });
  await conf.getByRole('button', { name: 'Confirmar 4 días' }).click();
  await expect(page.getByRole('heading', { name: 'Resultado de la confirmación' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Confirmados' })).toContainText('$ 4.000,00');
  await expect(page.getByRole('region', { name: 'No se confirmaron' })).toContainText('1 día');
  await expect(page.getByRole('region', { name: 'No se confirmaron' })).toContainText('Medio sin asignar');
});

test('368 · días fuera de vista: botón de todos, casilla vacía, reseteo y totales nuevos tras cambiar el lote', async ({ page }, info) => {
  const { libro, importar, ruta, consultar } = await preparar(page, true);
  await importar('fudo_ventas', await fudoVentasBandeja(
    Array.from({ length: 12 }, (_, i) => ({ id: `D-${i + 2}`, medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: `${String(i + 2).padStart(2, '0')}/11/2026` })),
  ));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(ruta);
  const todos = page.getByRole('button', { name: 'Seleccionar todos los días listos' });
  await todos.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Quitar selección' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(12);
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const fuera = page.locator('.confirmacion-fuera');
  await expect(fuera).toContainText('2 días que no están a la vista');
  const casilla = fuera.getByRole('checkbox');
  const confirmar12 = page.getByRole('button', { name: 'Confirmar 12 días' });
  await expect(casilla).not.toBeChecked();
  await expect(confirmar12).toBeDisabled();
  await casilla.focus();
  await page.keyboard.press('Space');
  await expect(casilla).toBeChecked();
  await expect(confirmar12).toBeEnabled();
  await page.getByRole('checkbox', { name: 'Elegir el día 12/11/2026' }).uncheck();
  await expect(casilla).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Confirmar 11 días' })).toBeDisabled();
  await expect(page.locator('.confirmacion-cifras')).toContainText('$ 11.000,00');
  await page.screenshot({ path: info.outputPath('fuera-de-vista-escritorio.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Volver a la bandeja' }).last().click();
  await page.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' }).uncheck();
  await expect(page.locator('.bandeja-sel-info')).toContainText('10 días seleccionados');
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  await expect(fuera).toContainText('7 días que no están a la vista');
  await expect(page.locator('.confirmacion-visibles').getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(3);
  await expect(casilla).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Confirmar 10 días' })).toBeDisabled();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('fuera-de-vista-celular.png'), fullPage: true });
  await casilla.check();

  // Cambia el importe de un día mientras se ve la confirmación: no confirma, muestra los totales nuevos y vuelve a pedir el sí.
  await conPostgres(async (bd) => {
    await bd`update public.propuestas set importe = importe + 50000 where libro_id = ${libro} and fecha = '2026-11-05'`;
  });
  const confirmar10 = page.getByRole('button', { name: 'Confirmar 10 días' });
  await confirmar10.click();
  await expect(page.locator('.confirmacion-lote .error')).toContainText('El lote cambió mientras lo mirabas');
  await expect(page.locator('.confirmacion-cifras')).toContainText('$ 10.500,00');
  await expect(casilla).not.toBeChecked();
  await expect(confirmar10).toBeDisabled();
  await casilla.check();
  await expect(confirmar10).toBeEnabled();
  await confirmar10.click();
  await expect(page.getByRole('heading', { name: 'Resultado de la confirmación' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Confirmados' })).toContainText('10 días');
  await expect(page.getByRole('region', { name: 'Confirmados' })).toContainText('$ 10.500,00');
  const asientos = await consultar('/asientos') as { tipo: string }[];
  expect(asientos.filter((a) => a.tipo === 'automatico')).toHaveLength(10);
});

test('368 · días frenados: tarjeta, tabla y resultado cuentan las mismas ventas', async ({ page }) => {
  const { importar, ruta } = await preparar(page, true);
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'C-1', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026' },
    { id: 'C-2', medio: 'Billetera Nueva Ejemplo', estado: 'Cerrada', importe: '1.000,00', dia: '03/11/2026' },
    { id: 'C-3', medio: 'Efectivo', estado: 'Eliminada', importe: '1.000,00', dia: '04/11/2026' },
    { id: 'C-4', medio: 'Billetera Nueva Ejemplo', estado: 'Cerrada', importe: '1.000,00', dia: '05/11/2026' },
  ]));
  await page.goto(ruta);
  const frenados = page.getByRole('region', { name: 'Días frenados y sus motivos' });
  await expect(frenados.getByRole('row')).toHaveCount(4);
  await expect(frenados).toContainText('Medio sin asignar');
  await expect(frenados).toContainText('Venta en revisión');
  const ventasFilas = await frenados.locator('tbody tr .bandeja-ventas-numero').allTextContents();
  expect(ventasFilas.map((v) => Number(v.trim())).reduce((a, b) => a + b, 0), 'La tabla no suma las ventas en revisión.').toBe(2);
  await expect(frenados.locator('tbody tr').filter({ hasText: '04 nov' })).toContainText('1 en revisión');
  await expect(page.locator('section[aria-labelledby="bf-frenados-titulo"]')).toContainText('2 ventas');
  await expect(page.locator('section[aria-labelledby="bf-frenados-titulo"]')).toContainText('1 en revisión');

  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const conf = page.locator('.confirmacion-lote');
  await expect(conf).toContainText('1 día elegido');
  await expect(conf).toContainText('1 día a la vista · 1 seleccionado');
  await expect(conf.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' })).toBeChecked();
  await page.getByRole('button', { name: 'Confirmar 1 día' }).click();
  const ok = page.getByRole('region', { name: 'Confirmados' });
  await expect(ok).toContainText('1 día');
  await expect(ok).toContainText('1 venta o anulación');
  await expect(ok).toContainText('en 1 asiento resumen');
  await expect(page.locator('.confirmacion-ok')).toContainText('Se confirmó 1 día');
  await expect(page.locator('.confirmacion-ok')).toContainText('Se generó 1 asiento resumen.');
  const noConfirmados = page.getByRole('region', { name: 'No se confirmaron' });
  await expect(noConfirmados).toContainText('2 ventas siguen en la bandeja');
  await expect(noConfirmados).toContainText('2 días · 2 ventas');
  await expect(noConfirmados).toContainText('1 día · 0 ventas · 1 en revisión');
});

test('368 · elegir días y confirmar: casilla maestra tildada con todo elegido y un solo control en celular', async ({ page }) => {
  const { importar, ruta } = await preparar(page, true);
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'M-1', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026' },
    { id: 'M-2', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '03/11/2026' },
    { id: 'M-3', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '04/11/2026' },
  ]));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(ruta);
  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Quitar selección' })).toHaveCount(1);
  await expect(page.getByText('Quitar selección', { exact: true })).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const conf = page.locator('.confirmacion-lote');
  const maestra = conf.getByRole('checkbox', { name: 'Elegir todos los días listos' });
  await expect(conf.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(3);
  await expect(maestra).toBeChecked();
  expect(await maestra.evaluate((el) => (el as HTMLInputElement).indeterminate), 'Con todos los días tildados no debe quedar en selección parcial.').toBe(false);
  await conf.getByRole('checkbox', { name: 'Elegir el día 03/11/2026' }).uncheck();
  await expect(conf.locator('.confirmacion-cifras')).toContainText('$ 2.000,00');
  await expect(maestra).not.toBeChecked();
  expect(await maestra.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true);
  // El día destildado sigue a la vista para poder volver a marcarlo, sin saltar filas.
  await expect(conf.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(3);
  await expect(conf.getByRole('checkbox', { name: 'Elegir el día 03/11/2026' })).toBeVisible();
  await maestra.click();
  await expect(conf.locator('.confirmacion-cifras')).toContainText('$ 3.000,00');
  await expect(maestra).toBeChecked();
  expect(await maestra.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);
  for (const casilla of await conf.getByRole('checkbox', { name: /^Elegir el día/ }).all()) await expect(casilla).toBeChecked();
});

test('368 · propina que frena se decide por venta en el mismo día y también en otro mes', async ({ page }, info) => {
  const { api, escribir, importar, ruta } = await preparar(page, true);
  const mp = await escribir(`${api}/cuentas/alta`, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Propina Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }, 201);
  await escribir(`${api}/medios-pago`, {
    nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: mp.cuenta_acreditar.id, canal: 'salon',
  }, 200, 'put');
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'PV-MP-1', medio: 'Mercado Pago QR', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026', propina: '100,00' },
    { id: 'PV-EF-1', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026', propina: '100,00' },
    { id: 'PV-EF-2', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '03/11/2026', propina: '100,00' },
    { id: 'PV-MP-DIC', medio: 'Mercado Pago QR', estado: 'Cerrada', importe: '1.000,00', dia: '05/12/2026', propina: '100,00' },
  ]));
  await page.goto(ruta);
  const listos = page.getByRole('region', { name: 'Días listos para confirmar' });
  await expect(listos.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(1);
  await expect(listos.getByRole('checkbox', { name: 'Elegir el día 03/11/2026' })).not.toBeChecked();
  const frenados = page.getByRole('region', { name: 'Días frenados y sus motivos' });
  await expect(frenados).toContainText('Propina sin revisar');

  const mismoDia = page.getByRole('article').filter({ hasText: '02/11/2026' });
  await expect(mismoDia).toHaveCount(2);
  const mpMismoDia = mismoDia.filter({ hasText: 'Mercado Pago QR' });
  const efMismoDia = mismoDia.filter({ hasText: 'Efectivo' });
  await expect(mpMismoDia.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true })).toBeVisible();
  await expect(mpMismoDia).toContainText('Falta revisar la propina: $ 100,00');
  await expect(mpMismoDia).not.toContainText('Sin cuenta propuesta');
  await expect(mpMismoDia).not.toContainText('Propina informada');
  await page.screenshot({ path: info.outputPath('506-propina-1280.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('506-propina-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(efMismoDia).toContainText('Propina informada: no frena el día ni entra en el asiento.');
  await expect(efMismoDia.getByRole('link', { name: 'Ver el día' })).toBeVisible();
  await expect(efMismoDia.getByRole('button', { name: /propina se toma de Mercado Pago/ })).toHaveCount(0);

  const otroMes = page.getByRole('article').filter({ hasText: '05/12/2026' });
  await expect(otroMes).toHaveCount(1);
  await expect(otroMes.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true })).toBeVisible();
  await expect(otroMes).not.toContainText('Propina informada');

  // Al revisar la propina de Mercado Pago, la venta en efectivo del mismo día no frena y el día pasa a listo.
  await mpMismoDia.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true }).click();
  await expect(listos.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' })).toBeVisible();
  await expect(listos.getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(2);
  await expect(frenados).toHaveCount(0);
});

test('368 · en la confirmación se ven los días elegidos, aunque sean los dos primeros de doce', async ({ page }) => {
  const { consultar, importar, ruta } = await preparar(page, true);
  await importar('fudo_ventas', await fudoVentasBandeja(
    Array.from({ length: 12 }, (_, i) => ({ id: `VE-${i + 2}`, medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: `${String(i + 2).padStart(2, '0')}/11/2026` })),
  ));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(ruta);
  // Un solo día fuera de vista: textos en singular y casilla vacía.
  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await page.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' }).uncheck();
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const fuera = page.locator('.confirmacion-fuera');
  await expect(fuera).toContainText('Se va a confirmar 1 día que no está a la vista');
  await expect(fuera.getByText('Sí, confirmo también 1 día que no está a la vista.')).toBeVisible();
  await page.getByRole('button', { name: 'Volver a la bandeja' }).last().click();
  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await page.getByRole('button', { name: 'Quitar selección' }).click();
  await page.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' }).check();
  await page.getByRole('checkbox', { name: 'Elegir el día 03/11/2026' }).check();
  await expect(page.locator('.bandeja-sel-info')).toContainText('2 días seleccionados');
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const conf = page.locator('.confirmacion-lote');
  const visibles = conf.locator('.confirmacion-visibles').getByRole('checkbox', { name: /^Elegir el día/ });
  await expect(visibles).toHaveCount(2);
  await expect(conf.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' })).toBeChecked();
  await expect(conf.getByRole('checkbox', { name: 'Elegir el día 03/11/2026' })).toBeChecked();
  await expect(conf.locator('.confirmacion-fuera')).toHaveCount(0);
  await expect(conf).not.toContainText('días que no están a la vista');
  await expect(conf.locator('.confirmacion-cifras')).toContainText('$ 2.000,00');
  await conf.getByRole('button', { name: 'Confirmar 2 días' }).click();
  await expect(page.getByRole('heading', { name: 'Resultado de la confirmación' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Confirmados' })).toContainText('2 días');
  const asientos = await consultar('/asientos') as { tipo: string; fecha: string }[];
  expect(asientos.filter((a) => a.tipo === 'automatico').map((a) => a.fecha).sort()).toEqual(['2026-11-02', '2026-11-03']);
});

test('368 · conflicto: el día que se frena sale de la selección y de los días a la vista', async ({ page }) => {
  const { libro, consultar, importar, ruta } = await preparar(page, true);
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'VF-1', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026' },
    { id: 'VF-2', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '03/11/2026' },
    { id: 'VF-3', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '04/11/2026' },
  ]));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(ruta);
  await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
  await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
  const conf = page.locator('.confirmacion-lote');
  await expect(conf.locator('.confirmacion-visibles').getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(3);
  await conPostgres(async (bd) => {
    await bd`update public.propuestas set requiere_ia = true where libro_id = ${libro} and fecha = '2026-11-04'`;
  });
  await conf.getByRole('button', { name: 'Confirmar 3 días' }).click();
  await expect(conf.locator('.error')).toContainText('El 04/11/2026 no está listo: hay una venta en revisión');
  await expect(conf.locator('.confirmacion-visibles').getByRole('checkbox', { name: /^Elegir el día/ })).toHaveCount(2);
  await expect(conf.getByRole('checkbox', { name: 'Elegir el día 04/11/2026' })).toHaveCount(0);
  await expect(conf.locator('.confirmacion-cifras')).toContainText('$ 2.000,00');
  await expect(conf.locator('.confirmacion-fuera')).toHaveCount(0);
  const confirmar2 = conf.getByRole('button', { name: 'Confirmar 2 días' });
  await expect(confirmar2).toBeEnabled();
  await confirmar2.click();
  await expect(page.getByRole('heading', { name: 'Resultado de la confirmación' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Confirmados' })).toContainText('2 días');
  const noConfirmados = page.getByRole('region', { name: 'No se confirmaron' });
  await expect(noConfirmados).toContainText('1 día');
  await expect(noConfirmados).toContainText('Venta en revisión');
  await expect(noConfirmados).toContainText('1 día · 0 ventas · 1 en revisión');
  const asientos = await consultar('/asientos') as { tipo: string; fecha: string }[];
  expect(asientos.filter((a) => a.tipo === 'automatico').map((a) => a.fecha).sort()).toEqual(['2026-11-02', '2026-11-03']);
});

const fotografiar = (page: Page, info: TestInfo) => async (nombre: string) => {
  for (const [tamano, width, height] of [['1280', 1280, 900], ['390', 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${nombre} no desborda a ${width} px`).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`${nombre}-${tamano}-claro.png`), fullPage: true });
    await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
    await page.screenshot({ path: info.outputPath(`${nombre}-${tamano}-oscuro.png`), fullPage: true });
    await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
};

test('369 · abrir un día, ver lo frenado por motivo, confirmar el resto y un día con desvío', async ({ page }, info) => {
  test.setTimeout(180_000);
  const { api, escribir, consultar, importar, ruta } = await preparar(page, true);
  const par = await escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'billetera_mp', nombre: 'MP Día Ejemplo', moneda: 'ARS', cobra_qr_point: true }, 201);
  await escribir(`${api}/medios-pago`, { nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: par.cuenta_acreditar.id, canal: 'salon' }, 200, 'put');
  await escribir(`${api}/medios-pago`, { nombre: 'Fiado', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon' }, 200, 'put');
  const venta = (id: string, dia: string, medio = 'Efectivo', importe = '1.000,00', extra: { estado?: string; propina?: string } = {}) =>
    ({ id, medio, estado: 'Cerrada', importe, dia: `${dia}/11/2026`, ...extra });
  await importar('fudo_ventas', await fudoVentasBandeja([
    venta('D-02A', '02'), venta('D-02B', '02', 'Efectivo', '500,00', { propina: '100,00' }), venta('D-03', '03'),
    venta('D-05A', '05', 'Mercado Pago QR'), venta('D-05B', '05', 'Mercado Pago QR', '250,00', { estado: 'Eliminada' }), venta('D-05C', '05', 'Efectivo', '400,00'),
    venta('D-10A', '10'), venta('D-10B', '10'), venta('D-10C', '10', 'Efectivo', '300,00', { estado: 'Eliminada' }),
    venta('D-11', '11', 'Billetera Nueva Ejemplo'), venta('D-12', '12', 'Mercado Pago QR', '1.000,00', { propina: '100,00' }), venta('D-13', '13', 'Fiado'),
  ]));
  await escribir(`${api}/importaciones/mercado-pago/ventas`, { billetera_id: par.billetera_mp.id, nombre_archivo: 'ventas-mp-dia.csv', contenido: [
    'Fecha (date_created);Aprobación (date_approved);Operación (operation_id);Estado (status);Monto (transaction_amount)',
    '2026-11-05T12:00:00-03:00;2026-11-05T12:00:00-03:00;op-dia-05;approved;5.000,00',
    '2026-11-12T12:00:00-03:00;2026-11-12T12:00:00-03:00;op-dia-12;approved;1.000,00',
  ].join('\n') }, 201);
  const automaticos = async () => (await consultar('/asientos') as { tipo: string; fecha: string }[]).filter((a) => a.tipo === 'automatico').map((a) => a.fecha).sort();
  const fotos = fotografiar(page, info);

  await page.goto(ruta);
  await page.getByRole('checkbox', { name: 'Elegir el día 03/11/2026' }).check();
  await fotos('1-bandeja');

  // Una venta suelta de un día agrupado no confirma desde su tarjeta: lleva al día, que muestra el desvío antes del sí.
  await expect(page.getByRole('button', { name: 'Confirmar el resumen del día' })).toHaveCount(0);
  await page.getByRole('article').filter({ hasText: '#D-05A' }).getByRole('link', { name: 'Ver el día' }).click();
  await expect(page.getByRole('heading', { name: 'Jueves 5 de noviembre de 2026' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirmar este día igual' })).toBeVisible();
  await page.getByRole('link', { name: 'Volver a la bandeja' }).click();

  // Un día listo: se abre, se mira y se vuelve sin perder lo elegido.
  await page.getByRole('link', { name: 'Ver ventas del 02/11/2026' }).click();
  await expect(page.getByRole('heading', { name: 'Lunes 2 de noviembre de 2026' })).toBeVisible();
  const ventas = page.getByRole('table', { name: 'Ventas de la fecha' });
  await expect(ventas.getByRole('row')).toHaveCount(3);
  await expect(ventas.getByRole('row').filter({ hasText: 'D-02B' })).toContainText('$ 100,00 solo informada');
  await expect(page.getByRole('heading', { name: 'Para resolver de a una' })).toHaveCount(0);
  await fotos('2-dia-listo');
  await page.getByRole('link', { name: 'Volver a la bandeja' }).click();
  await expect(page.getByRole('checkbox', { name: 'Elegir el día 03/11/2026' }), 'Abrir un día no pierde la selección.').toBeChecked();

  // Lo frenado, agrupado por motivo.
  await page.getByRole('link', { name: 'Ver lo frenado' }).click();
  await expect(page.getByRole('heading', { name: 'Lo frenado', exact: true })).toBeVisible();
  const motivo = (nombre: string) => page.getByRole('region', { name: nombre, exact: true });
  await expect(motivo('Medio sin asignar')).toContainText('Billetera Nueva Ejemplo');
  await expect(motivo('Medio sin asignar').getByRole('link', { name: 'Ir a Configuración de Fudo' })).toBeVisible();
  await expect(motivo('Propina sin revisar')).toContainText('1 de Mercado Pago en grupo · 0 aparte · 1 solo informada');
  await expect(motivo('Cliente sin elegir').getByRole('link', { name: 'Elegir cliente · 13/11' })).toBeVisible();
  const desvio = motivo('Desvío de Mercado Pago o posible cruce');
  await expect(desvio).toContainText('Esta diferencia incluye 1 venta en revisión por $ 250,00.');
  await expect(desvio).toContainText('$ 5.000,00');
  await expect(desvio).toContainText('$ 1.250,00');
  await expect(desvio).toContainText('$ 3.750,00');
  await expect(desvio).toContainText('$ 400,00');
  await fotos('3-lo-frenado');
  await motivo('Propina sin revisar').getByRole('link', { name: 'Revisar propinas' }).click();
  await expect(page.getByRole('heading', { name: 'Revisar propinas en grupo' })).toBeVisible();
  await page.goto(`${ruta}&mes=2026-11&vista=dia&dia=2026-11-12`);
  await expect(page.getByRole('article').getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true })).toBeVisible();
  await fotos('4-dia-con-propina');
  await page.goto(`${ruta}&mes=2026-11&vista=frenado`);

  // Confirmar el resto, todo con teclado: el foco entra al recuadro y Cancelar lo devuelve.
  const resto = motivo('Venta en revisión').getByRole('button', { name: 'Confirmar el resto (2 ventas)' });
  await resto.focus(); await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: /^Lo que vas a confirmar del/ });
  await expect(panel.getByRole('heading')).toBeFocused();
  await expect(panel).toContainText('2 ventas por $ 2.000,00');
  await expect(panel).toContainText('Queda aparte 1 venta en revisión por $ 300,00');
  await expect(panel.getByRole('list', { name: 'Total por medio de pago' }).getByRole('listitem')).toHaveCount(1);
  await fotos('5-confirmar-el-resto');
  await panel.getByRole('button', { name: 'Cancelar' }).focus(); await page.keyboard.press('Enter');
  await expect(panel).toHaveCount(0);
  await expect(resto).toBeFocused();
  expect(await automaticos(), 'Mirar y cancelar no registra nada.').toEqual([]);
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('heading')).toBeFocused();
  await page.keyboard.press('Tab'); await page.keyboard.press('Enter');
  const hecho = page.getByRole('status').filter({ hasText: 'Se confirmó el martes 10 de noviembre de 2026: 2 ventas por $ 2.000,00. Quedó aparte 1 venta en revisión por $ 300,00.' });
  await expect(hecho).toBeVisible();
  await expect(resto, 'La pantalla ya muestra el día sin nada más para confirmar.').toHaveCount(0);
  await fotos('6-resto-confirmado');
  expect(await automaticos()).toEqual(['2026-11-10']);

  // Día con desvío: el sí explícito, y si algo cambió entre medio no se registra nada.
  await desvio.getByRole('link', { name: 'Ver ventas del 05/11/2026' }).click();
  await expect(page.getByRole('heading', { name: 'Para resolver de a una' })).toBeVisible();
  await fotos('7-dia-con-desvio');
  await page.getByRole('button', { name: 'Confirmar este día igual' }).click();
  const confirmar = panel.getByRole('button', { name: 'Confirmar este día', exact: true });
  const si = panel.getByRole('checkbox', { name: 'Sí, confirmo este día igual aunque tenga un desvío de Mercado Pago.' });
  await expect(panel).toContainText('Esta diferencia incluye 1 venta en revisión por $ 250,00.');
  await expect(si).not.toBeChecked();
  await expect(confirmar).toBeDisabled();
  await fotos('8-confirmar-con-desvio');
  await si.focus(); await page.keyboard.press('Space');
  await expect(confirmar).toBeEnabled();
  await importar('fudo_ventas', await fudoVentasBandeja([venta('D-05D', '05', 'Mercado Pago QR', '700,00')]));
  await confirmar.click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(panel, 'El recuadro se actualiza con lo que hay ahora.').toContainText('$ 3.050,00');
  await expect(si, 'La diferencia cambió: hay que volver a dar el sí.').not.toBeChecked();
  await expect(confirmar).toBeDisabled();
  expect(await automaticos()).toEqual(['2026-11-10']);
  await expect(page.getByRole('region', { name: 'Desvío de Mercado Pago', exact: true }), 'La tarjeta de arriba también queda con los números nuevos.').toContainText('$ 3.050,00');
  await fotos('9-algo-cambio');
  await si.check(); await confirmar.click();
  await expect(page.getByRole('status').filter({ hasText: 'Se confirmó el jueves 5 de noviembre de 2026: 3 ventas por $ 2.100,00.' })).toBeVisible();
  expect(await automaticos()).toEqual(['2026-11-05', '2026-11-10']);
  await expect(page.getByRole('button', { name: /^Confirmar este día/ })).toHaveCount(0);
  await expect(ventas.getByRole('row')).toHaveCount(2);
  await expect(page.getByRole('note')).toHaveText('Esta diferencia incluye 1 venta en revisión por $ 250,00.');
  await expect(page.getByText('1 en revisión por $ 250,00, aparte', { exact: true })).toBeVisible();
  await expect(page.getByText('0 ventas')).toHaveCount(0);
  await fotos('10-desvio-confirmado');
});

test('369 · dos clientes en cuenta corriente se distinguen, y una venta de otro mes abre su día', async ({ page }, info) => {
  const { api, escribir, consultar, importar, ruta } = await preparar(page, true);
  for (const nombre of ['Cliente Uno Ejemplo', 'Cliente Dos Ejemplo']) {
    await escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'cc_clientes', nombre, moneda: 'ARS' }, 201);
  }
  await escribir(`${api}/medios-pago`, { nombre: 'Fiado', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon' }, 200, 'put');
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'CC-1', medio: 'Fiado', estado: 'Cerrada', importe: '1.000,00', dia: '13/11/2026' },
    { id: 'CC-2', medio: 'Fiado', estado: 'Cerrada', importe: '2.000,00', dia: '13/11/2026' },
    { id: 'CC-3', medio: 'Efectivo', estado: 'Cerrada', importe: '-300,00', dia: '14/11/2026', propina: '50,00' },
    { id: 'CC-3', medio: 'Efectivo', estado: 'Cerrada', importe: '800,00', dia: '14/11/2026' },
    { id: 'OM-1', medio: 'Efectivo', estado: 'Cerrada', importe: '700,00', dia: '05/12/2026' },
  ]));

  await page.goto(ruta);
  await expect(page.getByRole('button', { name: 'Confirmar el resumen del día' })).toHaveCount(0);
  await page.getByRole('article').filter({ hasText: '#OM-1' }).getByRole('link', { name: 'Ver el día' }).click();
  await expect(page.getByRole('heading', { name: 'Sábado 5 de diciembre de 2026' })).toBeVisible();
  await expect(page).toHaveURL(/mes=2026-12/);
  const panel = page.getByRole('region', { name: /^Lo que vas a confirmar del/ });
  await page.getByRole('button', { name: 'Confirmar el día', exact: true }).click();
  await expect(panel).toContainText('1 venta por $ 700,00');
  expect((await consultar('/asientos') as { tipo: string }[]).filter((a) => a.tipo === 'automatico'), 'Abrir el día no registra nada.').toEqual([]);

  await page.goto(`${ruta}&vista=dia&dia=2026-11-13`);
  for (const [venta, cliente] of [['#CC-1', 'Cliente Uno Ejemplo'], ['#CC-2', 'Cliente Dos Ejemplo']] as const) {
    const tarjeta = page.getByRole('article').filter({ hasText: venta });
    const cuenta = tarjeta.getByLabel('Cuenta del cliente');
    await cuenta.selectOption(await cuenta.locator('option').filter({ hasText: cliente }).getAttribute('value') ?? '');
    await tarjeta.getByRole('button', { name: 'Asignar cuenta del cliente' }).click();
    await expect(tarjeta).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Confirmar el día', exact: true }).click();
  await expect(panel).toContainText('2 ventas por $ 3.000,00');
  for (const lugar of [panel, page.getByRole('region', { name: 'Total por medio de pago', exact: true })]) {
    const linea = lugar.getByRole('list', { name: 'Total por medio de pago' }).getByRole('listitem');
    await expect(linea).toHaveCount(2);
    await expect(linea.filter({ hasText: 'Cliente Uno Ejemplo' })).toContainText('$ 1.000,00');
    await expect(linea.filter({ hasText: 'Cliente Dos Ejemplo' })).toContainText('$ 2.000,00');
  }
  await fotografiar(page, info)('11-dos-clientes');

  await page.goto(`${ruta}&vista=dia&dia=2026-11-14`);
  await expect(page.getByRole('row').filter({ hasText: '− $ 300,00' }), 'La propina de una anulación lleva su mismo signo.').toContainText('− $ 50,00 por revisar');
});

test('369 · propinas en grupo: nada premarcado, se responden juntas, lo informado y lo de aparte no entra', async ({ page }, info) => {
  test.setTimeout(180_000);
  const { api, escribir, importar, ruta } = await preparar(page, true);
  const fotos = fotografiar(page, info);
  const mp = await escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'billetera_mp', nombre: 'MP Propinas Ejemplo', moneda: 'ARS', cobra_qr_point: true }, 201);
  await escribir(`${api}/medios-pago`, { nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: mp.cuenta_acreditar.id, canal: 'salon' }, 200, 'put');
  const venta = (id: string, dia: string, medio = 'Mercado Pago QR', estado = 'Cerrada', propina = '100,00') =>
    ({ id, medio, estado, importe: '1.000,00', dia: `${dia}/11/2026`, propina });
  await importar('fudo_ventas', await fudoVentasBandeja([
    venta('G-1', '02'), venta('G-2', '02', undefined, undefined, '50,00'), venta('G-3', '03'),
    venta('G-EF', '02', 'Efectivo'), venta('G-REV', '04', undefined, 'Eliminada'),
  ]));
  const grupo = `${ruta}&mes=2026-11&vista=propinas`;
  const listos = page.getByRole('region', { name: 'Días listos para confirmar' });
  const lista = page.getByRole('table', { name: 'Ventas cobradas por Mercado Pago' });
  const guardar = page.getByRole('button', { name: 'Guardar respuesta y volver a la bandeja' });
  const seleccion = page.getByText(/^\d+ seleccionadas?/);
  await page.goto(grupo);
  await expect(lista.getByRole('checkbox')).toHaveCount(3);
  await expect(lista.getByRole('checkbox', { checked: true }), 'Nada viene marcado.').toHaveCount(0);
  await expect(guardar).toBeDisabled();
  await expect(page.getByRole('region', { name: 'Propinas que no se registran' })).toContainText('$ 100,00');
  await expect(page.getByRole('region', { name: 'Propinas que no entran en el grupo' })).toContainText('G-REV');
  const recuadro = page.getByRole('region', { name: 'Estas propinas no se asientan con la venta. ¿Entran por Mercado Pago?' });
  await expect(recuadro).toContainText('Elegí al menos una propina para responder.');
  await expect(recuadro).not.toContainText(/seleccionada|a la bandeja para confirmar/);
  await expect(guardar).toBeDisabled();
  await fotos('12-propinas-sin-elegir');

  // «No sé» con el teclado: todo sigue pendiente.
  await page.getByRole('button', { name: 'Seleccionar todas' }).focus(); await page.keyboard.press('Enter');
  await expect(seleccion).toContainText('3 seleccionadas · $ 250,00');
  await expect(guardar, 'Sin respuesta no se guarda.').toBeDisabled();
  await expect(recuadro).toContainText('2 días vuelven a la bandeja para confirmar');
  await page.getByRole('radio', { name: 'Sí, entran por Mercado Pago' }).check();
  await expect(recuadro).toContainText('2 días vuelven a la bandeja para confirmar');
  await fotos('13-propinas-elegidas-si');
  await page.getByRole('radio', { name: 'No sé / no: dejarlas pendientes' }).focus(); await page.keyboard.press('Space');
  await expect(recuadro).toContainText('Las 3 propinas seleccionadas quedan pendientes de revisar y sus 2 días siguen frenados.');
  await expect(recuadro).not.toContainText('a la bandeja para confirmar');
  await fotos('13-propinas-elegidas-no-se');
  await guardar.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: '3 propinas por $ 250,00 siguen pendientes de revisar.' })).toBeVisible();
  await expect(listos).toHaveCount(0);

  // Si una cambia mientras se mira, no se guarda ninguna.
  await page.goto(grupo);
  await page.getByRole('button', { name: 'Seleccionar todas' }).click();
  await expect(seleccion).toContainText('$ 250,00');
  await page.getByRole('radio', { name: 'Sí, entran por Mercado Pago' }).check();
  const otra = await page.context().newPage();
  await otra.goto(ruta);
  await otra.getByRole('article').filter({ hasText: '03/11/2026' }).getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true }).click();
  await expect(otra.getByRole('article').filter({ hasText: '03/11/2026' }).getByRole('button', { name: /propina se toma/ })).toHaveCount(0);
  await otra.close();
  await guardar.click();
  await expect(page.getByRole('alert').filter({ hasText: 'No se guardó ninguna respuesta.' })).toBeVisible();
  await expect(lista.getByRole('checkbox')).toHaveCount(2);
  await expect(seleccion).toContainText('2 seleccionadas · $ 150,00');
  await expect(guardar, 'Hay que volver a responder.').toBeDisabled();
  await fotos('14-propinas-cambio');
  await page.getByRole('radio', { name: 'Sí, entran por Mercado Pago' }).check();
  await guardar.click();
  await expect(page.getByRole('status').filter({ hasText: 'Se guardó la respuesta de 2 propinas por $ 150,00.' })).toBeVisible();
  await expect(listos.getByRole('checkbox', { name: 'Elegir el día 02/11/2026' })).toBeVisible();
  await fotos('15-propinas-respondidas');

  // Con más de 500 dice cuántas entran y cuántas quedan.
  await importar('fudo_ventas', await fudoVentasBandeja(Array.from({ length: 503 }, (_, i) => venta(`M-${i}`, '05', undefined, undefined, '1,00'))));
  await page.goto(grupo);
  await expect(page.getByText('en esta tanda entran 500 y quedan 3 para la siguiente')).toBeVisible();
  await page.getByRole('button', { name: 'Seleccionar todas' }).click();
  await expect(seleccion).toContainText('500 seleccionadas · $ 500,00 · 450 en otras páginas');
  await fotos('16-propinas-mas-de-500');
  const responderAparte = async (id: string) => {
    const pestana = await page.context().newPage();
    await pestana.goto(`${ruta}&mes=2026-11&vista=dia&dia=2026-11-05`);
    const tarjeta = pestana.getByRole('article').filter({ hasText: `#${id}` });
    await tarjeta.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true }).click();
    await expect(tarjeta).toHaveCount(0);
    await pestana.close();
  };
  // La que salió de la lista tras un conflicto no ocupa lugar en el tope: entra otra, desde la última página.
  await page.getByRole('radio', { name: 'Sí, entran por Mercado Pago' }).check();
  await responderAparte('M-0');
  await guardar.click();
  await expect(seleccion).toContainText('499 seleccionadas · $ 499,00');
  for (let i = 1; i < 11; i += 1) await page.getByRole('button', { name: 'Siguiente' }).click();
  await lista.getByRole('checkbox', { name: /venta M-502 / }).check();
  await expect(seleccion).toContainText('500 seleccionadas · $ 500,00 · 499 en otras páginas');
  await expect(lista.getByRole('checkbox', { name: /venta M-501 / }), 'El tope sigue siendo 500.').toBeDisabled();
  await page.getByRole('radio', { name: 'Sí, entran por Mercado Pago' }).check();
  await guardar.click();
  await expect(page.getByRole('status').filter({ hasText: '500 propinas por $ 500,00' })).toBeVisible();

  // Si una ya se respondió en otro lado, elegirla no da un total: se refresca la lista.
  await page.goto(grupo);
  await expect(lista.getByRole('checkbox')).toHaveCount(2);
  await responderAparte('M-500');
  await page.getByRole('button', { name: 'Seleccionar todas' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Alguna de las propinas elegidas ya no está para responder.' })).toBeVisible();
  await expect(lista.getByRole('checkbox')).toHaveCount(1);
  await expect(seleccion).toContainText('1 seleccionada · $ 1,00');
  await expect(guardar).toBeDisabled();
  await page.getByRole('radio', { name: 'No sé / no: dejarlas pendientes' }).check();
  await expect(recuadro).toContainText('La propina seleccionada queda pendiente de revisar y su día sigue frenado.');
});
