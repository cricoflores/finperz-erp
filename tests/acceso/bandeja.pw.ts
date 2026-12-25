import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { fudoGastosBandeja, fudoVentasBandeja } from '../../fixtures/fudo-ejemplo';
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
  const sugerida = page.getByRole('article').filter({ hasText: 'Bananas' });
  await expect(sugerida.getByText(/^5\.3\.01 /)).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Dos bolsas de hielo' }).getByText(/^5\.3\.02 /)).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: 'Proveedor parecido' }).getByText('Sin cuenta propuesta')).toBeVisible();
  await expect(page.getByRole('article', { name: 'Hielo', exact: true }).getByText('Sin cuenta propuesta')).toBeVisible();
  await sugerida.getByRole('button', { name: 'Confirmar', exact: true }).click();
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


test('R1.1 · confirmar resúmenes sin observaciones en lote desde la Bandeja', async ({ page }, info) => {
  const { api, escribir, consultar, importar, ruta } = await preparar(page, true);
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
    { id: 'L-12', medio: 'Mercado Pago QR', estado: 'Cerrada', importe: '1.000,00', dia: '12/11/2026' },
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
  const lote = page.getByRole('region', { name: 'Resúmenes diarios de Fudo' });
  await expect(lote).toBeVisible();
  await expect(lote.getByText('Quedan 3 días con observaciones para revisar de a uno.')).toBeVisible();
  const boton = lote.getByRole('button', { name: 'Confirmar resúmenes sin observaciones (6 días)' });
  await expect(boton).toBeVisible();
  await page.screenshot({ path: info.outputPath('lote-bandeja-escritorio-antes.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('lote-bandeja-celular-antes.png'), fullPage: true });

  await page.setViewportSize({ width: 1280, height: 900 });
  await boton.click();
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu.getByRole('link', { name: 'Bandeja, 3 pendientes', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Confirmar resúmenes sin observaciones/ })).toHaveCount(0);
  await expect(page.getByRole('article')).toHaveCount(3);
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
  await page.screenshot({ path: info.outputPath('lote-bandeja-escritorio-despues.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('lote-bandeja-celular-despues.png'), fullPage: true });

  // Una propina cobrada por Mercado Pago sí frena: el día queda fuera del lote hasta revisarla.
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'L-13', medio: 'Mercado Pago QR', estado: 'Cerrada', importe: '1.000,00', dia: '13/11/2026', propina: '100,00' },
  ]));
  await page.goto(ruta);
  await expect(page.getByRole('article')).toHaveCount(4);
  await expect(page.getByRole('button', { name: /Confirmar resúmenes sin observaciones/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Confirmar que la propina se toma de Mercado Pago', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Confirmar resúmenes sin observaciones (1 día)' })).toBeVisible();
});

test('R1.1 · con permiso solo ver no aparece el botón de lote y el intento forzado da 403', async ({ page, browser }) => {
  const lector = await cuentaInventada('Lector Ejemplo');
  const { libro, importar, consultar, ruta } = await preparar(page, true, 'persona_humana', lector.email);
  await importar('fudo_ventas', await fudoVentasBandeja([
    { id: 'V-L1', medio: 'Efectivo', estado: 'Cerrada', importe: '1.000,00', dia: '02/11/2026' },
  ]));
  await page.goto(ruta);
  await expect(page.getByRole('button', { name: 'Confirmar resúmenes sin observaciones (1 día)' })).toBeVisible();

  const contextoLector = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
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
    await expect(paginaLector.getByRole('article')).toHaveCount(1);
    await expect(paginaLector.getByText('Podés ver las propuestas. Para resolverlas necesitás permiso para confirmar.')).toBeVisible();
    await expect(paginaLector.getByRole('button', { name: /Confirmar resúmenes sin observaciones/ })).toHaveCount(0);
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
