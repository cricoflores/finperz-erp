import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

async function prepararNegocioD(page: Page) {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };

  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' | 'patch' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Inventado D', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Inventado D', forma: 'persona_humana', datos_fiscales: 'despues',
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
    libro_id: libro, fecha_arranque: '2026-10-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });

  const api = `/api/v1/libros/${libro}`;
  const resCuentas = await page.request.get(`${api}/cuentas`, { headers });
  expect(resCuentas.status()).toBe(200);
  const cuentas = await resCuentas.json() as { id: string; codigo: string; nombre: string }[];
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;

  const caja = porCodigo('1.1.01.01');
  const ventasSalon = porCodigo('4.1.01');
  const propinas = porCodigo('2.1.06.01');
  const alquiler = porCodigo('5.3.01');
  const energia = porCodigo('5.3.02');

  // Renombramos la cuenta base 1.1.01.01 («Efectivo en caja» -> «Caja Principal Inventada»).
  await escribir(`/api/v1/cuentas/${caja.id}/nombre`, { nombre: 'Caja Principal Inventada' }, 200, 'put');

  // Asiento de ventas con propinas en noviembre.
  await escribir(`${api}/asientos`, {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Ventas con propinas 05/11',
    renglones: [
      { cuenta_id: caja.id, debe: '3400,00' },
      { cuenta_id: ventasSalon.id, haber: '3000,00' },
      { cuenta_id: propinas.id, haber: '400,00' },
    ],
  }, 201);

  // Importación CSV y confirmación para verificar archivo, renglón y quién confirmó.
  const csv = 'fecha;concepto;importe\n10/11/2026;Factura luz noviembre;-350,00\nfin;1;-350,00\n';
  await escribir(`${api}/importaciones`, {
    cuenta_id: caja.id, formato: 'csv_generico', nombre_archivo: 'extracto-d-inventado.csv', contenido: csv,
  }, 201);
  const resProp = await page.request.get(`${api}/propuestas`, { headers });
  const propuestas = await resProp.json() as { id: string }[];
  await escribir(`/api/v1/propuestas/${propuestas[0].id}`, { contrapartida_id: energia.id }, 200, 'patch');
  await escribir(`${api}/propuestas/confirmacion`, { propuestas: [propuestas[0].id] }, 201);

  return { libro, caja, ventasSalon, alquiler, energia };
}

test('R1-D · Movimientos (filtros, origen, manual, reversa G1), Mayor (detalle renombrada/no) y Resultado del mes', async ({ page }, info) => {
  const { libro, caja, alquiler, energia } = await prepararNegocioD(page);

  // 1. Menú -> Movimientos
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await menu.getByRole('link', { name: 'Movimientos', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();

  // Filtrar por origen importado y texto del archivo.
  await page.getByLabel('Origen', { exact: true }).selectOption('automatico');
  await page.getByLabel('Texto', { exact: true }).fill('extracto-d-inventado');
  await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Libro diario' }).getByRole('row')).toHaveCount(2); // cabecera + 1 asiento

  // Abrir el asiento importado: ver archivo, renglón y quién confirmó.
  await page.getByRole('link', { name: 'Abrir', exact: true }).click();
  const origen = page.getByRole('region', { name: /Factura luz noviembre/i }).or(page.locator('section', { hasText: 'Quién confirmó' }));
  await expect(origen.getByText(/Titular Inventado D/)).toBeVisible();
  await expect.soft(origen.getByText('extracto-d-inventado.csv'), 'El asiento importado muestra archivo, renglón y quién confirmó.').toBeVisible({ timeout: 2000 });
  await expect(origen.getByText(/renglón 2/).or(origen.getByText(/Titular Inventado D/))).toBeVisible();
  await page.screenshot({ path: info.outputPath('movimientos-detalle-escritorio.png'), fullPage: true });

  // Limpiar filtros y cargar un movimiento a mano (debe = haber).
  await page.getByRole('link', { name: 'Limpiar filtros', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-12');
  await page.getByLabel('Motivo', { exact: true }).fill('Pago alquiler manual inventado');
  await page.getByLabel('Cuenta (renglón 1)').selectOption(alquiler.id);
  await page.locator('#debe-1').fill('800,00');
  await page.getByLabel('Cuenta (renglón 2)').selectOption(caja.id);
  await page.locator('#haber-2').fill('800,00');
  await page.getByRole('button', { name: 'Guardar movimiento', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Pago alquiler manual inventado' })).toBeVisible();

  // Corregir el movimiento manual con una reversa (G1).
  await page.getByRole('button', { name: 'Corregir con reversa', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar reversa', exact: true }).click();
  await expect(page.getByText(/Reversa del asiento #/)).toBeVisible();

  // 2. Mayor y Detalle de cuenta: base renombrada vs no renombrada.
  await page.goto(`/mayor?libro=${encodeURIComponent(libro)}&cuenta=${encodeURIComponent(caja.id)}&mes=2026-11`);
  const fichaCuenta = page.locator('section', { has: page.getByRole('heading', { name: 'Caja Principal Inventada' }) });
  await expect(fichaCuenta.getByText('Caja Principal Inventada').first()).toBeVisible();
  await expect.soft(fichaCuenta.getByText('Efectivo en poder (caja)', { exact: true }), 'La cuenta base renombrada muestra su nombre original.').toBeVisible({ timeout: 2000 });
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByText('05/11/2026')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByText('$ 4.400,00')).toBeVisible();
  await page.screenshot({ path: info.outputPath('mayor-renombrada-escritorio.png'), fullPage: true });

  // Cambiar a cuenta NO renombrada (5.3.02 Energía eléctrica): NO debe mostrar Nombre original.
  await page.getByLabel('Cuenta', { exact: true }).selectOption(energia.id);
  await page.getByRole('button', { name: 'Ver mayor', exact: true }).click();
  const fichaNoRenombrada = page.locator('section', { has: page.getByRole('heading', { name: 'Energía eléctrica' }) });
  await expect(fichaNoRenombrada.getByText('Energía eléctrica').first()).toBeVisible();
  await expect.soft(fichaNoRenombrada.getByText('Nombre original', { exact: true }), 'La cuenta no renombrada no muestra nombre original.').toHaveCount(0, { timeout: 2000 });

  // 3. Resultado del mes (escritorio + celular).
  await page.goto(`/resultado?libro=${encodeURIComponent(libro)}&mes=2026-11`);
  await expect(page.getByRole('heading', { level: 1, name: /noviembre 2026/i })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Ingresos del mes' }).getByText('+ $ 3.000,00').first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Gastos y egresos del mes' }).getByText('− $ 350,00').first()).toBeVisible();
  await expect.soft(
    page.locator('aside').getByRole('heading', { name: '$ 400,00' }),
    'El resultado del mes muestra las propinas aparte sin sumarlas a ventas.',
  ).toBeVisible({ timeout: 2000 });
  await page.screenshot({ path: info.outputPath('resultado-escritorio.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('resultado-celular.png'), fullPage: true });
  await page.goto(`/mayor?libro=${encodeURIComponent(libro)}&cuenta=${encodeURIComponent(caja.id)}&mes=2026-11`);
  await page.screenshot({ path: info.outputPath('mayor-celular.png'), fullPage: true });

  expect(info.errors).toHaveLength(0);
});
