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

  await page.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-11`);
  await expect(page.getByRole('heading', { name: 'Cómo viene noviembre 2026' })).toBeVisible();
  await expect(page.locator('[data-bloque="k_ventas"]')).toContainText('$ 35.000,00');
  await expect(page.locator('[data-bloque="k_ticket"]')).toContainText('$ 17.500,00');
  await expect(page.locator('[data-bloque="k_ticket"]')).toContainText('2 tickets');
  await expect(page.locator('[data-bloque="g_franja"]')).toContainText('mediodía');
  await expect(page.locator('[data-bloque="c_cierre"]')).toContainText('Cierre de noviembre 2026');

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
});
