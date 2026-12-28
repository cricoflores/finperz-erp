import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

import { completarIngreso, tokenDePrueba } from './ayudas';

test('Nueva cuenta muestra los 6 tipos de R1, vista previa y crea par MP, cliente, proveedor y banco', async ({ page }) => {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function enviar(ruta: string, data: object, estado = 200) {
    const res = await page.request.post(ruta, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), ruta).toBe(estado);
    return res.json();
  }

  await enviar('/app/operaciones/responder_vos', { nombre: 'Titular A4', profesionales: [] });
  await enviar('/app/operaciones/responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { libro_id: libro } = await enviar('/app/operaciones/responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { libro_id: string };

  await page.goto(`/configuracion/cuentas/nueva?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Nueva cuenta' })).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Cancelar', exact: true }))
    .toHaveAttribute('href', `/plan-de-cuentas?libro=${libro}`);

  const selectorTipo = page.getByLabel('Tipo de cuenta');
  const opciones = await selectorTipo.locator('option').allTextContents();
  expect(opciones).toEqual([
    'Billetera (Mercado Pago)',
    'Plataforma de delivery',
    'Pasarela de cobro',
    'Cuenta corriente de cliente',
    'Proveedores',
    'Bancos',
  ]);

  // Billetera MP con QR o Point tildado muestra las dos líneas en la vista previa.
  const casillaQr = page.getByLabel('Cobra con QR o Point');
  await expect(casillaQr).toBeVisible();
  await expect(casillaQr).toBeChecked();
  await page.getByLabel('Nombre').fill('MP Local Centro');
  await expect(page.getByText('1.1.01.03.50')).toBeVisible();
  await expect(page.getByText('1.1.01.06.50')).toBeVisible();
  await expect(page.getByText('MP Local Centro · disponible')).toBeVisible();
  await expect(page.getByText('MP Local Centro · a acreditar')).toBeVisible();

  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('status')).toContainText('MP Local Centro · disponible');
  await expect(page.getByRole('status')).toContainText('MP Local Centro · a acreditar');
  await expect(page.getByRole('link', { name: 'Volver a Plan de cuentas', exact: true }))
    .toHaveAttribute('href', `/plan-de-cuentas?libro=${libro}`);

  // Al cambiar a Cuenta corriente de cliente, la casilla de QR/Point desaparece y muestra una sola línea.
  await selectorTipo.selectOption('cc_clientes');
  await expect(casillaQr).toHaveCount(0);
  await page.getByLabel('Nombre').fill('Cliente Ejemplo');
  await expect(page.getByText('1.1.03.01.050')).toBeVisible();
  await expect(page.getByText('Cliente Ejemplo')).toBeVisible();
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('status')).toContainText('Cliente Ejemplo');

  // Al cambiar a Proveedores, la casilla de QR/Point desaparece y crea una cuenta bajo 2.1.01.01.
  await selectorTipo.selectOption('proveedores');
  await expect(casillaQr).toHaveCount(0);
  await page.getByLabel('Nombre').fill('Distribuidora Sur Inventada');
  await expect(page.getByText('2.1.01.01.050')).toBeVisible();
  await expect(page.getByText('Distribuidora Sur Inventada')).toBeVisible();
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('status')).toContainText('Distribuidora Sur Inventada');
  await expect(page.getByRole('status')).toContainText('2.1.01.01.050');

  // Al cambiar a Bancos, la casilla de QR/Point no aparece y crea una cuenta bajo 1.1.01.03.
  await selectorTipo.selectOption('bancos');
  await expect(casillaQr).toHaveCount(0);
  await page.getByLabel('Nombre').fill('Banco Norte Inventado');
  await expect(page.getByText('Banco Norte Inventado')).toBeVisible();
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('status')).toContainText('Banco Norte Inventado');
  await expect(page.getByRole('status')).toContainText('1.1.01.03.51');
});
