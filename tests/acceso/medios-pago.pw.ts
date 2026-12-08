// R1-A (#85) · Configuración → Medios de pago e Importar Fudo desde el navegador.
// Datos inventados: Ana, Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

import { fudoVentasInicial } from '../../fixtures/fudo-ejemplo';
import { completarIngreso, tokenDePrueba } from './ayudas';

async function operar(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
    data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

const estructura = {
  locales: { cantidad: 1, detalle: [] },
  punto_venta: 'fudo',
  quiere_probar_punto_venta: false,
  bancos: ['Banco Norte'],
  billeteras: ['Mercado Pago'],
  tarjetas: [],
  cobros: ['efectivo', 'mercado_pago_qr', 'mercado_pago_point'],
  ecommerce: [],
  delivery: ['mercado_pago_delivery', 'pedidosya', 'rappi', 'uber_eats'],
};

async function negocioParaFudo(page: Page) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true,
    tipo_negocio: 'gastronomia',
    nombre: 'Café Ejemplo',
    forma: 'persona_humana',
    datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar(page, 'guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar(page, 'fijar_fecha_arranque', { libro_id: negocio.libro_id, fecha_arranque: '2026-10-01' });
  return negocio;
}

test('1 · Sin sesión, Medios de pago e Importar Fudo mandan a entrar', async ({ page }) => {
  await page.goto('/configuracion/medios-pago');
  await expect(page).toHaveURL(/\/entrar$/);

  await page.goto('/importar/fudo');
  await expect(page).toHaveURL(/\/entrar$/);
});

test('2 · Importar Fudo detecta medios, frena duplicados y Medios de pago guarda destino y canal', async ({ page }) => {
  const { libro_id } = await negocioParaFudo(page);
  const bytes = await fudoVentasInicial();

  await page.goto(`/importar/fudo?libro=${encodeURIComponent(libro_id)}`);
  await expect(page.getByRole('heading', { name: 'Importar Fudo' })).toBeVisible();

  await page.getByLabel('Archivo Excel (.xlsx)').setInputFiles({
    name: 'ventas-noviembre-ejemplo.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(bytes),
  });
  await page.getByRole('button', { name: 'Importar archivo' }).click();

  const resultado = page.locator('[data-resultado-fudo="true"]');
  await expect(resultado).toBeVisible();
  await expect(resultado).toContainText('Faltan asignar medios de pago');
  await expect(resultado).toContainText('Efectivo');
  await expect(resultado).toContainText('Cuenta corriente');

  // Repetir el mismo archivo avisa y no duplica (G4).
  await page.getByLabel('Archivo Excel (.xlsx)').setInputFiles({
    name: 'ventas-noviembre-ejemplo.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(bytes),
  });
  await page.getByRole('button', { name: 'Importar archivo' }).click();
  await expect(resultado).toContainText(/ya se importó/i);

  // Ir a Configuración → Medios de pago.
  await page.getByRole('link', { name: 'Configuración · Medios de pago' }).click();
  await expect(page.getByRole('heading', { name: 'Medios de pago' })).toBeVisible();
  await expect(page.getByText('Control del cierre en Esperando.')).toBeVisible();

  // Asignar Efectivo → 1.1.01 Caja (Salón)
  const tarjetaEfectivo = page.locator('form[data-medio="Efectivo"]');
  await tarjetaEfectivo.getByLabel('Destino').selectOption({ label: '1.1.01 · Caja' });
  await tarjetaEfectivo.getByLabel('Canal').selectOption('salon');
  await tarjetaEfectivo.getByRole('button', { name: 'Guardar' }).click();
  await expect(tarjetaEfectivo.getByText('Guardado: Efectivo.')).toBeVisible();

  // Asignar Cuenta corriente → Cuenta corriente de clientes (Salón)
  const tarjetaCtaCte = page.locator('form[data-medio="Cuenta corriente"]');
  await tarjetaCtaCte.getByLabel('Destino').selectOption('cuenta_corriente_clientes');
  await tarjetaCtaCte.getByLabel('Canal').selectOption('salon');
  await tarjetaCtaCte.getByRole('button', { name: 'Guardar' }).click();
  await expect(tarjetaCtaCte.getByText('Guardado: Cuenta corriente.')).toBeVisible();

  // Al recargar, ambos medios quedan en estado asignado.
  await page.reload();
  await expect(page.locator('form[data-medio="Efectivo"]')).toHaveAttribute('data-estado', 'asignado');
  await expect(page.locator('form[data-medio="Cuenta corriente"]')).toHaveAttribute('data-estado', 'asignado');
});
