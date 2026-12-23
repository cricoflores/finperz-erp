import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

import { fudoCostosEjemplo } from '../../fixtures/fudo-costos-ejemplo';
import { completarIngreso, tokenDePrueba } from './ayudas';

test('Productos permite aceptar o rechazar la sugerencia y libera la venta al rechazarla', async ({ page }) => {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function enviar(ruta: string, data: object, estado = 200) {
    const res = await page.request.post(ruta, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), ruta).toBe(estado);
    return res.json();
  }

  await enviar('/app/operaciones/responder_vos', { nombre: 'Titular de prueba', profesionales: [] });
  await enviar('/app/operaciones/responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { libro_id: libro } = await enviar('/app/operaciones/responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { libro_id: string };
  await enviar('/app/operaciones/fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-10-01' });
  const api = `/api/v1/libros/${libro}`;
  const nombre = 'Café con leche opcional';
  const archivo = await fudoCostosEjemplo({
    productos: [['01', 'Bebidas', 'Calientes', nombre, 'Sí'], ['02', 'Comidas', 'Promos', 'Desayuno de prueba', 'Sí']],
    adiciones: [['venta-1', '10/11/2026 09:30:00', nombre, 'Bebidas', 1, 100, 50, 0, 50, '', '', 'No']],
  });
  const contenido_base64 = Buffer.from(archivo).toString('base64');
  await enviar(`${api}/importaciones/fudo-productos`, { contenido_base64 }, 201);
  const { productos } = await (await page.request.get(`${api}/productos`, { headers })).json() as {
    productos: { id: string; nombre: string }[];
  };
  const producto = productos.find((p) => p.nombre === nombre)!;
  await enviar(`${api}/productos`, { comando: 'asignar_equivalencia', nombre, producto_id: producto.id });
  const valorar = () => enviar(`${api}/importaciones/fudo-costos`, { contenido_base64, venta_id: 'venta-1', fecha: '2026-11-10' });
  expect(await valorar()).toMatchObject({ estado: 'esperando', faltantes: [{ motivo: 'combo_sin_confirmar' }] });

  await page.goto(`/importar/fudo?libro=${libro}`);
  await page.getByRole('link', { name: 'Productos', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/configuracion/productos');
  // El menú tiene un grupo con el mismo nombre (h2): acá importa el título de la pantalla.
  await expect(page.getByRole('heading', { level: 1, name: 'Productos' })).toBeVisible();
  const cafe = page.getByRole('article', { name: nombre });
  await expect(cafe.getByRole('button', { name: 'Es combo', exact: true })).toBeVisible();
  await cafe.getByRole('button', { name: 'No es combo', exact: true }).click();
  await expect(cafe.getByRole('status')).toHaveText('Producto');
  await expect(cafe.getByRole('button', { name: 'No es combo', exact: true })).toHaveCount(0);
  const pendientes = await page.request.get(`${api}/propuestas?tipo=costos_fudo`, { headers });
  expect(pendientes.status()).toBe(200);
  expect(await pendientes.json()).toEqual([]);
  expect(await valorar()).toMatchObject({ estado: 'valuado', costo_centavos: '5000' });

  const desayuno = page.getByRole('article', { name: 'Desayuno de prueba' });
  await desayuno.getByRole('button', { name: 'Es combo', exact: true }).click();
  await expect(desayuno.getByRole('status')).toHaveText('Combo confirmado');
  await page.reload();
  await expect(desayuno.getByRole('status')).toHaveText('Combo confirmado');
  await expect(cafe.getByText('Fudo sugirió revisar si es un combo.')).toHaveCount(0);
});
