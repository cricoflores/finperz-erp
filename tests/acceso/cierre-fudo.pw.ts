import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

import { estructuraCierreEjemplo, fudoCierreEjemplo } from '../../fixtures/fudo-cierre-ejemplo';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

test('R1-F · detecta un gasto pendiente, deja noviembre listo y lo bloquea con el autenticador', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { generador } = await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const cabeceras = () => ({ Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() });
  const operar = async (op: string, data: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + op, { headers: cabeceras(), data });
    expect(respuesta.status(), op + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
    return respuesta.json();
  };
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const n = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora',
    fiscal: {
      cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo',
      categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
    },
  });
  const base = '/api/v1/libros/' + n.libro_id;
  await operar('guardar_estructura', { sujeto_id: n.sujeto_id, estructura: estructuraCierreEjemplo });
  await operar('guardar_mapa_cobro', { libro_id: n.libro_id });
  await operar('guardar_stock_inicial', { libro_id: n.libro_id, modo: 'total', total_centavos: '100000' });
  await operar('abrir_libro', {
    libro_id: n.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });

  const inicio = Date.now();
  const listado = await page.request.get(base + '/cuentas', { headers: cabeceras() });
  const cuentas = await listado.json() as { codigo: string; id: string }[];
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  for (const [nombre, codigo] of [['Efectivo', '1.1.01.01'], ['QR de prueba', '1.1.01.06.50']]) {
    const respuesta = await page.request.put(base + '/medios-pago', {
      headers: cabeceras(), data: { nombre, tipo_destino: 'cuenta', canal: 'salon', cuenta_id: cuenta(codigo) },
    });
    expect(respuesta.status(), await respuesta.text()).toBe(200);
  }

  for (const data of await fudoCierreEjemplo()) {
    const respuesta = await page.request.post(base + '/importaciones/fudo', { headers: cabeceras(), data });
    expect(respuesta.status(), await respuesta.text()).toBe(201);
  }
  const antesDeConfirmar = await page.request.get(base + '/propuestas?estado=pendiente', { headers: cabeceras() });
  const ventaConPropina = (await antesDeConfirmar.json() as { id: string; fudo_propina_centavos?: string }[])
    .find((p) => p.fudo_propina_centavos === '400')!;
  const revisada = await page.request.patch('/api/v1/propuestas/' + ventaConPropina.id, {
    headers: cabeceras(), data: { aprobar_revision_propina: true },
  });
  expect(revisada.status(), await revisada.text()).toBe(200);
  for (const fecha of ['2026-11-02', '2026-11-17']) {
    await operar('confirmar_resumen_ventas_fudo', { libro_id: n.libro_id, fecha });
  }

  await page.goto(`/?sujeto=${n.sujeto_id}&mes=2026-11`);
  await page.getByRole('link', { name: 'Ver cierre' }).click();
  await expect(page.getByRole('heading', { name: 'Cierre de noviembre 2026' })).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
  await expect(page.getByText('Lo que falta', { exact: true })).toBeVisible();
  await page.getByText('Primer día en que se separan: 14/11/2026').click();
  await expect(page.getByRole('table', { name: 'Renglones del 14/11/2026' })).toContainText('Línea 2 · Insumos de prueba');
  await expect(page.getByRole('button', { name: 'Aprobar y bloquear noviembre' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('cierre-diferencia-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('cierre-diferencia-celular.png'), animations: 'disabled', fullPage: true });

  const listadoPendiente = await page.request.get(base + '/propuestas?estado=pendiente', { headers: cabeceras() });
  const propuestas = await listadoPendiente.json() as { id: string; fudo_tipo: string }[];
  expect(propuestas).toHaveLength(2);
  for (const propuesta of propuestas) {
    await operar('corregir_propuesta', {
      propuesta_id: propuesta.id, contrapartida_id: cuenta(propuesta.fudo_tipo === 'gasto' ? '5.3.02' : '3.1.02.01'),
    });
    await operar('confirmar_propuestas', { libro_id: n.libro_id, propuestas: [propuesta.id] });
  }
  await operar('registrar_arqueo_caja', {
    libro_id: n.libro_id, fecha: '2026-11-24', saldo_contado_centavos: '105999', motivo: 'Vuelto de prueba',
  });
  await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
  await expect(page.getByText('Listo para aprobar', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('cierre-listo-celular.png'), animations: 'disabled', fullPage: true });

  // Un pedido preparado por otro canal mantiene el control de meses anteriores.
  await operar('preparar_cierre', { libro_id: n.libro_id, mes: '2026-12', resultado_control: 'ok' });
  await page.goto(`/cierre?libro=${n.libro_id}&mes=2026-12`);
  await expect(page.getByText('Cerrá primero')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar y bloquear diciembre' })).toHaveCount(0);
  await page.goto(`/cierre?libro=${n.libro_id}&mes=2026-11`);
  await page.reload();
  await expect(page.getByText('Listo para aprobar', { exact: true })).toBeVisible();
  const codigo = page.getByLabel('Código del autenticador');
  await expect(codigo).toBeVisible();
  const codigosVigentes = [-30_000, 0, 30_000].map((lapso) => generador.generate({ timestamp: Date.now() + lapso }));
  await codigo.fill(['000000', '000001', '000002', '000003'].find((valor) => !codigosVigentes.includes(valor))!);
  await page.getByRole('button', { name: 'Aprobar y bloquear noviembre' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'El código del autenticador no es válido' })).toBeVisible();
  await codigo.fill(generador.generate());
  await page.getByRole('button', { name: 'Aprobar y bloquear noviembre' }).click();
  await expect(page.getByText('Noviembre está bloqueado', { exact: true })).toBeVisible();
  await expect(page.getByText(/Aprobado por Titular Ejemplo/)).toBeVisible();
  await page.reload();
  await expect(page.getByText('Noviembre está bloqueado', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('cierre-bloqueado-celular.png'), animations: 'disabled', fullPage: true });
  expect(Date.now() - inicio).toBeLessThan(15 * 60_000);
});
