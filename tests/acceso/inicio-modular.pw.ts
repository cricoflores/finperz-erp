// R1-E (#89): Inicio del negocio modular en navegador (escritorio, celular, claro/oscuro, personalización).
// Datos inventados: Ana, Café Ejemplo.
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

async function operar(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
    data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

async function crearVentasBase64() {
  const wb = new ExcelJS.Workbook();
  const hV = wb.addWorksheet('Ventas');
  hV.addRow(['Reporte inventado']);
  hV.addRow(['Café Ejemplo']);
  hV.addRow([]);
  hV.addRow(['Id', 'Fecha', 'Creación', 'Estado', 'Total']);
  hV.addRow(['V-10', '02/11/2026', '02/11/2026 09:30', 'Cerrada', '15000']);
  hV.addRow(['V-11', '05/11/2026', '05/11/2026 13:15', 'Cerrada', '20000']);

  const hP = wb.addWorksheet('Pagos');
  hP.addRow(['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado']);
  hP.addRow(['V-10', '02/11/2026', 'Efectivo', '15000', 'No']);
  hP.addRow(['V-11', '05/11/2026', 'Mercado Pago QR', '20000', 'No']);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf).toString('base64');
}

async function crearVentasGrandeSinHoraBase64() {
  const wb = new ExcelJS.Workbook();
  const hV = wb.addWorksheet('Ventas');
  hV.addRow(['Reporte inventado']);
  hV.addRow(['Café Ejemplo']);
  hV.addRow([]);
  hV.addRow(['Id', 'Fecha', 'Creación', 'Estado', 'Total']);
  hV.addRow(['V-OCT-243', '02/10/2026', '', 'Cerrada', '123456789']);

  const hP = wb.addWorksheet('Pagos');
  hP.addRow(['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado']);
  hP.addRow(['V-OCT-243', '02/10/2026', 'Efectivo', '123456789', 'No']);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf).toString('base64');
}

async function problemasDeInicio(page: Page, requiereImportes = true) {
  return page.evaluate((requiere) => {
    const problemas: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problemas.push(`La página se desplaza horizontalmente: ${document.documentElement.scrollWidth}px contra ${window.innerWidth}px.`);
    }
    const montos = [...document.querySelectorAll<HTMLElement>('.inicio-modular .monto, .inicio-modular .inicio-kpi')]
      .filter((el) => el.getClientRects().length > 0);
    if (requiere && montos.length === 0) problemas.push('No se encontraron importes visibles en el inicio.');
    for (const el of montos) {
      const texto = el.textContent?.trim() ?? '';
      const rango = document.createRange();
      rango.selectNodeContents(el);
      const tops = [...rango.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) => r.top).sort((a, b) => a - b);
      const lineas = tops.reduce((total, top, i) => (i === 0 || top - tops[i - 1] > 6 ? total + 1 : total), 0);
      if (lineas > 1) problemas.push(`«${texto}» se parte en ${lineas} líneas.`);
      if (getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1) {
        problemas.push(`«${texto}» se corta o desborda su caja.`);
      }
      const rect = el.getBoundingClientRect();
      if (rect.left < -0.5 || rect.right > window.innerWidth + 0.5) problemas.push(`«${texto}» sale de la pantalla.`);
      const tarjeta = el.closest<HTMLElement>('.inicio-bloque');
      if (tarjeta) {
        const caja = tarjeta.getBoundingClientRect();
        if (rect.left < caja.left - 0.5 || rect.right > caja.right + 0.5) problemas.push(`«${texto}» se sale de su tarjeta.`);
      }
    }
    return problemas;
  }, requiereImportes);
}

const fiscal = {
  cuit: '20-12345678-6', razon_social: 'Ana Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: ['Banco Norte'], billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo', 'mercado_pago_qr'],
  ecommerce: [], delivery: [],
};

test('R1-E · Inicio del negocio modular: métricas de Fudo y personalización persistida', async ({ page }, info) => {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal,
  });
  await operar(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar(page, 'guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar(page, 'guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'total', total_centavos: '120000000' });
  await operar(page, 'abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-10-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '18000000' }],
  });

  // Importar ventas inventadas de noviembre 2026.
  const token = await tokenDePrueba(page);
  const resImp = await page.request.post(`/api/v1/libros/${negocio.libro_id}/importaciones/fudo`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
    data: {
      formato: 'fudo_ventas',
      nombre_archivo: 'ventas-nov-inventado.xlsx',
      contenido_base64: await crearVentasBase64(),
    },
  });
  expect(resImp.status(), await resImp.text()).toBe(201);

  // Octubre: una venta de 9 cifras sin hora de creación y asientos manuales para probar el resultado y el margen actual.
  const resImpOct = await page.request.post(`/api/v1/libros/${negocio.libro_id}/importaciones/fudo`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
    data: {
      formato: 'fudo_ventas',
      nombre_archivo: 'ventas-oct-inventado-243.xlsx',
      contenido_base64: await crearVentasGrandeSinHoraBase64(),
    },
  });
  expect(resImpOct.status(), await resImpOct.text()).toBe(201);
  const cuentas = await (await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, {
    headers: { Authorization: `Bearer ${token}` },
  })).json() as { id: string; codigo: string }[];
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  const asiento = async (fecha: string, motivo: string, renglones: object[]) => {
    const res = await page.request.post(`/api/v1/libros/${negocio.libro_id}/asientos`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { fecha, tipo: 'manual', motivo, renglones },
    });
    expect(res.status(), await res.text()).toBe(201);
  };
  await asiento('2026-10-05', 'Ingreso inventado 243', [
    { cuenta_id: cuenta('1.1.01.01'), debe: '200000000,00' },
    { cuenta_id: cuenta('4.1.01'), haber: '200000000,00' },
  ]);
  await asiento('2026-10-06', 'Egreso inventado 243', [
    { cuenta_id: cuenta('5.3.01'), debe: '50000000,00' },
    { cuenta_id: cuenta('1.1.01.01'), haber: '50000000,00' },
  ]);

  await page.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-11`);
  await expect(page.getByRole('heading', { name: 'Cómo viene noviembre 2026' })).toBeVisible();
  await expect(page.locator('[data-bloque="k_ventas"]')).toContainText('$ 35.000,00');
  await expect(page.locator('[data-bloque="k_ticket"]')).toContainText('$ 17.500,00');
  await expect(page.locator('[data-bloque="k_ticket"]')).toContainText('2 tickets');
  await expect(page.locator('[data-bloque="g_franja"]')).toContainText('mediodía');
  await expect(page.locator('[data-bloque="c_cierre"]')).toContainText('Cierre de noviembre 2026');

  // M2: grilla de 2 columnas, Ventas en tinta y jerarquía de KPI.
  expect(await page.locator('.inicio-grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length)).toBe(2);
  const fuenteKpi = async (id: string) => parseFloat(await page.locator(`[data-bloque="${id}"] .inicio-kpi`).evaluate((el) => getComputedStyle(el).fontSize));
  expect(await fuenteKpi('k_ventas')).toBeGreaterThan(await fuenteKpi('k_ticket'));
  expect(await fuenteKpi('k_resultado')).toBeGreaterThan(await fuenteKpi('k_propinas'));
  expect(await page.locator('[data-bloque="k_ventas"]').evaluate((el) => getComputedStyle(el).backgroundColor))
    .not.toBe(await page.locator('[data-bloque="k_resultado"]').evaluate((el) => getComputedStyle(el).backgroundColor));
  expect(await problemasDeInicio(page)).toEqual([]);

  await page.screenshot({ path: info.outputPath('inicio-modular-escritorio.png'), animations: 'disabled', fullPage: true });

  // Personalizar: quitar una tarjeta, cambiar ancho de otra, mover orden, recargar y verificar persistencia.
  await page.getByRole('button', { name: 'Personalizar inicio' }).click();
  await page.getByRole('button', { name: 'Quitar Propinas del mes' }).click();
  await expect(page.locator('[data-bloque="k_propinas"]')).toHaveCount(0);

  await page.locator('[data-bloque="t_canal"]').getByRole('button', { name: 'Ancho', exact: true }).click();
  await expect(page.locator('[data-bloque="t_canal"]')).toHaveAttribute('data-ancho', '2');

  await page.getByRole('button', { name: 'Mover después: Ventas del mes' }).click();
  await expect(page.getByRole('status')).toContainText('Orden guardado.');

  await page.reload();
  await expect(page.locator('[data-bloque="k_propinas"]')).toHaveCount(0);
  await expect(page.locator('[data-bloque="t_canal"]')).toHaveAttribute('data-ancho', '2');
  const idsOrden = await page.locator('[data-bloque]').evaluateAll((els) => els.map((e) => e.getAttribute('data-bloque')));
  expect(idsOrden[0]).toBe('k_resultado');
  expect(idsOrden[1]).toBe('k_ventas');

  // Volver a agregar la tarjeta quitada desde el catálogo.
  await page.getByRole('button', { name: 'Personalizar inicio' }).click();
  await page.getByRole('button', { name: /Propinas del mes/ }).click();
  await expect(page.locator('[data-bloque="k_propinas"]')).toBeVisible();

  // Restablecer diseño base.
  await page.getByRole('button', { name: 'Volver a las de siempre' }).click();
  await expect(page.locator('[data-bloque="t_canal"]')).toHaveAttribute('data-ancho', '1');

  // Vista celular y modo oscuro.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: 'Listo' }).click();
  await expect(page.getByRole('heading', { name: 'Cómo viene noviembre 2026' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('inicio-modular-celular-oscuro.png'), animations: 'disabled', fullPage: true });

  // M2 · Octubre: importe de 9 cifras en una línea, margen actual sobre ingresos y franja sin datos al pie.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-10`);
  await expect(page.getByRole('heading', { name: 'Cómo viene octubre 2026' })).toBeVisible();
  await expect(page.locator('[data-bloque="k_ventas"]')).toContainText('$ 123.456.789,00');
  await expect(page.locator('[data-bloque="k_resultado"]')).toContainText('$ 150.000.000,00');
  await expect(page.locator('[data-bloque="k_resultado"]')).toContainText('Margen sobre ingresos');
  await expect(page.locator('[data-bloque="k_resultado"]')).toContainText('75,0 %');
  await expect(page.locator('[data-bloque="g_franja"]')).toHaveCount(0);
  const sinDatos = page.locator('.inicio-sin-datos');
  await expect(sinDatos.getByRole('heading', { name: 'Todavía sin datos' })).toBeVisible();
  await expect(sinDatos).toContainText('Ventas por franja horaria');
  await expect(sinDatos).toContainText('no traen la hora');
  expect(await problemasDeInicio(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath('inicio-243-2026-10-1440.png'), fullPage: true, animations: 'disabled' });

  // Diciembre sin ventas: tarjeta vacía amplia y Cierre, sin tarjetas KPI.
  await page.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-12`);
  await expect(page.getByRole('heading', { name: 'Todavía no hay ventas de Fudo cargadas para diciembre 2026.' })).toBeVisible();
  const vacia = page.locator('.inicio-vacia');
  await expect(vacia).toBeVisible();
  await expect(vacia.getByRole('link', { name: 'Importar ventas de Fudo' }))
    .toHaveAttribute('href', `/importar/fudo?libro=${encodeURIComponent(negocio.libro_id)}`);
  await expect(page.locator('[data-bloque="c_cierre"]')).toContainText('Cierre de diciembre 2026');
  await expect(page.locator('[data-bloque="k_ventas"]')).toHaveCount(0);
  await expect(page.locator('.inicio-sin-datos')).toHaveCount(0);
  const [anchoVacia, anchoGrilla] = await Promise.all([
    vacia.evaluate((el) => el.getBoundingClientRect().width),
    page.locator('.inicio-grid').evaluate((el) => el.getBoundingClientRect().width),
  ]);
  expect(Math.abs(anchoVacia - anchoGrilla)).toBeLessThan(2);
  expect(await problemasDeInicio(page, false)).toEqual([]);
  await page.screenshot({ path: info.outputPath('inicio-243-2026-12-1440.png'), fullPage: true, animations: 'disabled' });

  // Claro y oscuro a 1440, 1280 y 375.
  const ponerTema = async (tema: 'light' | 'dark') => {
    if ((await page.locator('html').getAttribute('data-theme')) === tema) return;
    await page.getByRole('button', { name: tema === 'dark' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
  };
  for (const { ancho, alto } of [{ ancho: 1440, alto: 900 }, { ancho: 1280, alto: 900 }, { ancho: 375, alto: 812 }]) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-11`);
    await expect(page.getByRole('heading', { name: 'Cómo viene noviembre 2026' })).toBeVisible();
    const columnas = await page.locator('.inicio-grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length);
    expect(columnas, `Columnas de la grilla a ${ancho} px.`).toBe(ancho === 375 ? 1 : 2);
    await ponerTema('light');
    for (const tema of ['light', 'dark'] as const) {
      await ponerTema(tema);
      expect(await problemasDeInicio(page), `${ancho}px en ${tema}`).toEqual([]);
      const fuente = async (id: string) => parseFloat(await page.locator(`[data-bloque="${id}"] .inicio-kpi`).evaluate((el) => getComputedStyle(el).fontSize));
      expect(await fuente('k_ventas')).toBeGreaterThan(await fuente('k_ticket'));
      expect(await fuente('k_resultado')).toBeGreaterThan(await fuente('k_propinas'));
      await page.screenshot({ path: info.outputPath(`inicio-243-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
    await ponerTema('light');
  }

  // Octubre a 375 en oscuro: el importe de 9 cifras y la línea «Todavía sin datos» también entran.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-10`);
  await expect(page.getByRole('heading', { name: 'Cómo viene octubre 2026' })).toBeVisible();
  await ponerTema('dark');
  await expect(page.locator('[data-bloque="k_ventas"]')).toContainText('$ 123.456.789,00');
  await expect(page.locator('.inicio-sin-datos')).toBeVisible();
  expect(await problemasDeInicio(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath('inicio-243-2026-10-375-dark.png'), fullPage: true, animations: 'disabled' });
  await ponerTema('light');
});
