// EERR 8 (#285) · Propinas: «Pendiente de repartir» como saldo corrido de meses anteriores. Datos inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

async function preparar(page: Page) {
  await completarIngreso(page, 'Titular Propinas 285');
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, esperado = 200) {
    const res = await page.request.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Propinas 285', profesionales: [] });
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
    libro_id: libro, fecha_arranque: '2025-12-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const lista = await (await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  const cuenta = (codigo: string) => lista.find((c) => c.codigo === codigo)!.id;
  const caja = cuenta('1.1.01.01');
  const propinas = cuenta('2.1.06.01');
  const asiento = (fecha: string, motivo: string, renglones: object[]) =>
    escribir(`/api/v1/libros/${libro}/asientos`, { fecha, tipo: 'manual', motivo, renglones }, 201);
  // Los importes van en pesos con coma: la API los guarda en centavos enteros.
  const cobrar = (fecha: string, importe: string) => asiento(fecha, 'Propina inventada #285', [
    { cuenta_id: caja, debe: importe }, { cuenta_id: propinas, haber: importe },
  ]);
  const repartir = (fecha: string, importe: string) => asiento(fecha, 'Reparto inventado #285', [
    { cuenta_id: propinas, debe: importe }, { cuenta_id: caja, haber: importe },
  ]);
  // Cambio de año: diciembre deja $ 8.000 para enero. Enero cobra $ 12.000 y reparte $ 15.000.
  await cobrar('2025-12-10', '8000,00');
  await cobrar('2026-01-10', '12000,00');
  await repartir('2026-01-20', '15000,00');
  // Febrero no tiene movimientos; marzo reparte de más y deja saldo negativo.
  await cobrar('2026-03-10', '3000,00');
  await repartir('2026-03-20', '10000,00');
  return { libro };
}

const ruta = (libro: string, datos: Record<string, string>) => `/resultado?${new URLSearchParams({ libro, ...datos })}`;
const tarjeta = (page: Page) => page.locator('section[aria-labelledby="titulo-propinas"]');

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await cambiar.count()) await cambiar.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'claro' ? 'light' : 'dark');
}

async function capturarTarjeta(page: Page, nombre: string, info: { outputPath: (nombre: string) => string }) {
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho} px`).toBeLessThanOrEqual(ancho);
      await expect(tarjeta(page).getByRole('listitem')).toHaveCount(4);
      await tarjeta(page).screenshot({ path: info.outputPath(`${nombre}-${ancho}-${tema}.png`), animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('EERR 8 (#285) · Propinas: saldo anterior, cobradas, repartidas y pendiente corrido en un mes, varios y negativo', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro } = await preparar(page);

  // Un mes: lo de diciembre es «Quedaba de antes» de enero.
  await page.goto(ruta(libro, { desde: '2026-01', hasta: '2026-01' }));
  const unMes = page.getByRole('region', { name: 'Propinas del mes' });
  await expect(unMes.getByRole('listitem')).toHaveText([
    /Quedaba de antes\+ \$\s8\.000,00/,
    /Cobradas en el mes\+ \$\s12\.000,00/,
    /Repartidas en el mes− \$\s15\.000,00/,
    /Pendiente de repartir\+ \$\s5\.000,00/,
  ]);
  expect(await unMes.getByRole('listitem').last().evaluate((el) => getComputedStyle(el).fontWeight)).toBe('500');
  await expect(unMes.getByRole('listitem').last().locator('.monto')).not.toHaveClass(/er-negativo/);
  await capturarTarjeta(page, 'propinas-un-mes', info);

  // Varios meses: enero y febrero; el acumulado toma el saldo inicial de enero y el final de febrero.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(ruta(libro, { desde: '2026-01', hasta: '2026-02' }));
  const varios = page.getByRole('region', { name: 'Propinas del período' });
  await expect(varios.getByRole('listitem')).toHaveText([
    /Quedaba de antes\+ \$\s8\.000,00/,
    /Cobradas en el período\+ \$\s12\.000,00/,
    /Repartidas en el período− \$\s15\.000,00/,
    /Pendiente de repartir\+ \$\s5\.000,00/,
  ]);
  await capturarTarjeta(page, 'propinas-varios-meses', info);

  // Saldo negativo: marzo venía con $ 5.000, cobró $ 3.000 y repartió $ 10.000.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(ruta(libro, { desde: '2026-03', hasta: '2026-03' }));
  const negativo = page.getByRole('region', { name: 'Propinas del mes' });
  await expect(negativo.getByRole('listitem')).toHaveText([
    /Quedaba de antes\+ \$\s5\.000,00/,
    /Cobradas en el mes\+ \$\s3\.000,00/,
    /Repartidas en el mes− \$\s10\.000,00/,
    /Pendiente de repartir− \$\s2\.000,00/,
  ]);
  const pendiente = negativo.getByRole('listitem').last().locator('.monto');
  await expect(pendiente).toHaveText('− $ 2.000,00');
  await expect(pendiente).toHaveClass(/er-negativo/);
  await capturarTarjeta(page, 'propinas-saldo-negativo', info);

  // En el teléfono los cuatro renglones se ven completos y sin desplazamiento horizontal.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(ruta(libro, { desde: '2026-03', hasta: '2026-03' }));
  await expect(negativo.getByRole('listitem')).toHaveCount(4);
  for (const item of await negativo.getByRole('listitem').all()) {
    const cajaItem = (await item.boundingBox())!;
    expect(cajaItem.x).toBeGreaterThanOrEqual(0);
    expect(cajaItem.x + cajaItem.width).toBeLessThanOrEqual(375);
  }
});
