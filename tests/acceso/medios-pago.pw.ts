// R1-A (#85) · Recorrido desde Inicio con dos negocios inventados:
// elegir negocio -> Importar Fudo (estructura real) -> Configuración de Fudo.
// Datos inventados: Ana, Café Ejemplo y Panadería Ejemplo.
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

async function dosNegociosParaFudo(page: Page) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const primero = await operar(page, 'responder_negocio', {
    lleva_negocio: true,
    tipo_negocio: 'gastronomia',
    nombre: 'Café Ejemplo',
    forma: 'persona_humana',
    datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };

  await operar(page, 'guardar_estructura', {
    sujeto_id: primero.sujeto_id,
    estructura,
    empresas: {
      primera: 0,
      negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }],
    },
  });
  await operar(page, 'guardar_mapa_cobro', { libro_id: primero.libro_id });
  await operar(page, 'guardar_stock_inicial', { libro_id: primero.libro_id, modo: 'despues' });
  await operar(page, 'abrir_libro', {
    libro_id: primero.libro_id,
    fecha_arranque: '2026-10-01',
    confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '18000000' }],
  });

  const token = await tokenDePrueba(page);
  const listaRes = await page.request.get('/api/v1/sujetos', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(listaRes.status()).toBe(200);
  const sujetos = await listaRes.json() as { id: string; nombre: string }[];
  const panaderia = sujetos.find((s) => s.nombre === 'Panadería Ejemplo');
  expect(panaderia).toBeDefined();

  const detalleRes = await page.request.get(`/api/v1/sujetos/${panaderia!.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(detalleRes.status()).toBe(200);
  const detalle = await detalleRes.json() as { id: string; libros: { id: string }[] };
  const libroSegundo = detalle.libros[0].id;

  await operar(page, 'responder_negocio', {
    sujeto_id: panaderia!.id,
    lleva_negocio: true,
    tipo_negocio: 'gastronomia',
    nombre: 'Panadería Ejemplo',
    forma: 'persona_humana',
    datos_fiscales: 'despues',
  });
  await operar(page, 'guardar_estructura', { sujeto_id: panaderia!.id, estructura });
  await operar(page, 'guardar_mapa_cobro', { libro_id: libroSegundo });
  await operar(page, 'guardar_stock_inicial', { libro_id: libroSegundo, modo: 'despues' });
  await operar(page, 'abrir_libro', {
    libro_id: libroSegundo,
    fecha_arranque: '2026-10-01',
    confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '18000000' }],
  });

  return { primero, segundo: { sujeto_id: panaderia!.id, libro_id: libroSegundo } };
}

test('1 · Sin sesión, Configuración de Fudo e Importar Fudo mandan a entrar', async ({ page }) => {
  await page.goto('/configuracion/medios-pago');
  await expect(page).toHaveURL(/\/entrar$/);

  await page.goto('/importar/fudo');
  await expect(page).toHaveURL(/\/entrar$/);
});

test('2 · Desde Inicio elige el segundo negocio, importa Fudo, frena duplicados y guarda Configuración de Fudo en ese negocio', async ({ page }) => {
  await dosNegociosParaFudo(page);
  const bytes = await fudoVentasInicial();

  // Arranca en Inicio (sin escribir ?libro= a mano) y cambia al segundo negocio.
  await page.goto('/');
  await page.getByRole('button', { name: /, empresa activa$/ }).click();
  await page.getByRole('link', { name: /^Panadería Ejemplo, / }).click();
  await expect(page.locator('.etiqueta').first()).toContainText('Panadería Ejemplo');

  // Entra a Importar Fudo desde Inicio.
  await page.getByRole('button', { name: 'Puntos de venta', exact: true }).click();
  await page.getByRole('link', { name: 'Importar Fudo' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 1 · Ventas' })).toBeVisible();
  await expect(page.getByRole('button', { name: /, empresa activa$/ })).toContainText('Panadería Ejemplo');

  await expect(page.getByLabel('Archivo de Ventas de Fudo')).toBeEnabled();
  await page.getByLabel('Archivo de Ventas de Fudo').setInputFiles({
    name: 'ventas-noviembre-ejemplo.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(bytes),
  });
  await page.getByRole('button', { name: 'Importar ventas' }).click();

  const resultado = page.locator('[data-resultado-fudo="true"]');
  await expect(resultado).toBeVisible();
  await expect(resultado).toContainText('Faltan asignar medios de pago');
  await expect(resultado).toContainText('Efectivo');
  await expect(resultado).toContainText('Cuenta corriente');

  // Repetir el mismo archivo muestra 0 propuestas nuevas y conserva el conteo anterior (G4).
  await page.getByRole('button', { name: 'Volver a ventas' }).click();
  await page.getByLabel('Archivo de Ventas de Fudo').setInputFiles({
    name: 'ventas-noviembre-ejemplo.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(bytes),
  });
  await page.getByRole('button', { name: 'Importar ventas' }).click();
  await expect(resultado).toContainText(/ya se importó/i);
  await expect(resultado).toContainText('Importación anterior');

  // Ir a Configuración de Fudo del negocio elegido.
  await page.getByRole('navigation', { name: 'Configuración del negocio' }).getByRole('link', { name: 'Configuración de Fudo' }).click();
  await expect(page.getByRole('heading', { name: 'Configuración de Fudo' })).toBeVisible();
  await expect(page.locator('.etiqueta').first()).toContainText('Panadería Ejemplo');
  await expect(page.getByText(/Faltan? asignar \d+ medios?/)).toBeVisible();

  // Asignar Efectivo → 1.1.01 Caja (Salón)
  const tarjetaEfectivo = page.locator('form[data-medio="Efectivo"]');
  await tarjetaEfectivo.getByLabel('Destino').selectOption({ label: '1.1.01.01 · Efectivo en poder (caja)' });
  await tarjetaEfectivo.getByLabel('Canal').selectOption('salon');
  await tarjetaEfectivo.getByRole('button', { name: 'Guardar' }).click();
  await expect(tarjetaEfectivo).toHaveAttribute('data-estado', 'asignado');
  await expect(page.getByRole('status').filter({ hasText: 'Guardado: Efectivo.' })).toBeVisible();

  // Asignar Cuenta corriente → Cuenta corriente de clientes (Salón)
  const tarjetaCtaCte = page.locator('form[data-medio="Cuenta corriente"]');
  await tarjetaCtaCte.getByLabel('Destino').selectOption('cuenta_corriente_clientes');
  await tarjetaCtaCte.getByLabel('Canal').selectOption('salon');
  await tarjetaCtaCte.getByRole('button', { name: 'Guardar' }).click();
  await expect(tarjetaCtaCte).toHaveAttribute('data-estado', 'asignado');
  await expect(page.getByRole('status').filter({ hasText: 'Guardado: Cuenta corriente.' })).toBeVisible();

  // Al recargar, ambos medios quedan en estado asignado en Panadería Ejemplo.
  await page.reload();
  await expect(page.locator('form[data-medio="Efectivo"]')).toHaveAttribute('data-estado', 'asignado');
  await expect(page.locator('form[data-medio="Cuenta corriente"]')).toHaveAttribute('data-estado', 'asignado');

  // Al cambiar al primer negocio (Café Ejemplo), no aparecen los medios de Panadería Ejemplo.
  await page.getByRole('navigation', { name: 'Elegir negocio' }).getByRole('link', { name: 'Café Ejemplo' }).click();
  await expect(page.locator('.etiqueta').first()).toContainText('Café Ejemplo');
  await expect(page.getByText(/todavía no hay medios de pago/i)).toBeVisible();
});
