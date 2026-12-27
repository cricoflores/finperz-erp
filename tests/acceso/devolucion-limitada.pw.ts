// #401-B · Aviso de devolución limitada al confirmar un retiro en «Mis finanzas». Datos inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import postgres, { type Sql } from 'postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });
test.describe.configure({ timeout: 120_000 });

const URL_BD = process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const FISCAL = {
  cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const $ = (pesos: number) => String(pesos * 100);

async function conBd<T>(fn: (bd: Sql) => Promise<T>): Promise<T> {
  const bd = postgres(URL_BD, { max: 1, connect_timeout: 5 });
  try { return await fn(bd); } finally { await bd.end(); }
}

async function prepararRetiro(page: Page, opciones: { proveedores: number; aporte: number; venta: number; ganancia: number; devolucion: number }) {
  const usuario = await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const operar = async (operacion: string, datos: object) => {
    const res = await page.request.post('/app/operaciones/' + operacion, {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
    });
    expect(res.status(), operacion + ' ' + (res.ok() ? '' : await res.text())).toBe(200);
    return res.json() as Promise<Record<string, string>>;
  };
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal: FISCAL,
  });
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura: ESTRUCTURA });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-09-16', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: $(200_000) }],
    otras: opciones.proveedores > 0 ? [{ cuenta_codigo: '2.1.01.01', centavos: $(opciones.proveedores) }] : [],
  });
  const { caja, capital, ventas } = await conBd(async (bd) => {
    const filas = await bd<{ id: string; codigo: string; rol: string | null }[]>`
      select id, codigo, rol from public.cuentas where libro_id = ${negocio.libro_id}`;
    return {
      caja: filas.find((c) => c.rol === 'caja')!.id,
      capital: filas.find((c) => c.rol === 'capital')!.id,
      ventas: filas.find((c) => c.codigo === '4.1.01')!.id,
    };
  });
  if (opciones.aporte > 0) {
    await operar('registrar_operacion_vinculada', {
      tipo: 'aporte', negocio_libro_id: negocio.libro_id, cuenta_negocio_id: caja,
      fecha: '2026-09-17', monto_centavos: $(opciones.aporte),
    });
  }
  await operar('inicializar_mis_finanzas', {});
  const { personal, efectivo } = await conBd(async (bd) => {
    const [libro] = await bd<{ id: string }[]>`
      select l.id from public.libros l join public.sujetos s on s.id = l.sujeto_id
      join auth.users u on u.id = s.titular_id where u.email = ${usuario.email} and l.plan = 'personal' limit 1`;
    const [cta] = await bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${libro.id} and rol = 'efectivo_personal' limit 1`;
    return { personal: libro.id, efectivo: cta.id };
  });
  const hoy = (await conBd(async (bd) => (await bd<{ h: string }[]>`
    select to_char(finperz_privado.hoy_en_argentina(), 'YYYY-MM-DD') as h`)[0].h));
  if (opciones.venta > 0) {
    await operar('registrar_asiento', {
      libro_id: negocio.libro_id, fecha: '2026-09-17', tipo: 'manual', motivo: 'Venta inventada',
      renglones: [{ cuenta_id: caja, debe: $(opciones.venta) }, { cuenta_id: ventas, haber: $(opciones.venta) }],
    });
  }
  const retiro = await operar('registrar_operacion_vinculada', {
    tipo: 'retiro', negocio_libro_id: negocio.libro_id, cuenta_negocio_id: caja, fecha: hoy,
    monto_centavos: $(opciones.ganancia + opciones.devolucion),
    monto_ganancia_centavos: $(opciones.ganancia), monto_devolucion_centavos: $(opciones.devolucion),
  });
  return { usuario, token, negocio, personal, efectivo, caja, capital, propuestaId: retiro.propuesta_personal_id };
}

async function capturar(page: Page, info: TestInfo, nombre: string) {
  for (const ancho of [1280, 390]) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
    for (const tema of ['claro', 'oscuro'] as const) {
      if ((await page.locator('html').getAttribute('data-theme')) !== (tema === 'oscuro' ? 'dark' : 'light')) {
        await page.getByRole('button', { name: tema === 'oscuro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho}`).toBeLessThanOrEqual(ancho);
      await page.screenshot({
        path: info.outputPath(`401B-${nombre}-${ancho}-${tema}.png`), animations: 'disabled', fullPage: true,
      });
    }
  }
}

test('#401-B estado 1 · sin devolución disponible: aviso, campo editable, rechazo si se pide de más y retiro como ganancia confirmable', async ({ page }, info) => {
  const datos = await prepararRetiro(page, { proveedores: 270_000, aporte: 40_000, venta: 10_000, ganancia: 10_000, devolucion: 0 });
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Propuestas para confirmar' });
  const aviso = panel.getByRole('note');
  await expect(aviso).toContainText('Te quedan puestos $ 40.000,00. Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.');
  await expect(aviso).toContainText('Las ganancias van por su camino: esto no las impide.');
  const devolucion = panel.getByLabel('Como devolución de tu inversión en pesos');
  await expect(devolucion).toBeEditable();
  await expect(devolucion).toHaveValue('0');
  await capturar(page, info, 'estado1-sin-devolucion');

  // El servidor rechaza pedir devolución y explica con el mismo texto.
  await panel.getByLabel('Como ganancia en pesos').fill('9.999,00');
  await devolucion.fill('1,00');
  await panel.getByRole('button', { name: 'Confirmar' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Te quedan puestos $ 40.000,00. Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.');

  // Vuelto a ganancia pura, se confirma con el aviso visible.
  await panel.getByLabel('Como ganancia en pesos').fill('10.000,00');
  await devolucion.fill('0');
  await panel.getByRole('button', { name: 'Confirmar' }).click();
  await expect(panel).toHaveCount(0);
  const [prop] = await conBd(async (bd) => await bd<{ estado: string }[]>`
    select estado from public.propuestas_personales where id = ${datos.propuestaId}`);
  expect(prop!.estado).toBe('confirmada');
});

test('#401-B estado 2 · devolución limitada: suma la devolución pendiente, rechaza pasarse y confirma el reparto válido', async ({ page }, info) => {
  const datos = await prepararRetiro(page, { proveedores: 270_000, aporte: 100_000, venta: 20_000, ganancia: 20_000, devolucion: 30_000 });
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Propuestas para confirmar' });
  const aviso = panel.getByRole('note');
  await expect(aviso).toContainText('Te quedan puestos $ 100.000,00. Hoy podés pedir hasta $ 30.000,00 porque el negocio arrancó debiendo más de lo que tenía.');
  await expect(aviso).toContainText('Las ganancias van por su camino: esto no las impide.');
  await expect(panel.getByLabel('Como devolución de tu inversión en pesos')).toHaveValue('30000');
  await capturar(page, info, 'estado2-devolucion-limitada');

  await panel.getByLabel('Como ganancia en pesos').fill('19.999,00');
  await panel.getByLabel('Como devolución de tu inversión en pesos').fill('30.001,00');
  await panel.getByRole('button', { name: 'Confirmar' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Te quedan puestos $ 100.000,00. Hoy podés pedir hasta $ 30.000,00 porque el negocio arrancó debiendo más de lo que tenía.');
  await expect(panel).toBeVisible();

  await panel.getByLabel('Como ganancia en pesos').fill('20.000,00');
  await panel.getByLabel('Como devolución de tu inversión en pesos').fill('30.000,00');
  await panel.getByRole('button', { name: 'Confirmar' }).click();
  await expect(panel).toHaveCount(0);
  const [prop] = await conBd(async (bd) => await bd<{ estado: string }[]>`
    select estado from public.propuestas_personales where id = ${datos.propuestaId}`);
  expect(prop!.estado).toBe('confirmada');
});

test('#401-B estado 3 · apertura positiva: confirmación normal sin aviso', async ({ page }, info) => {
  await prepararRetiro(page, { proveedores: 0, aporte: 0, venta: 5_000, ganancia: 5_000, devolucion: 15_000 });
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Propuestas para confirmar' });
  await expect(panel).toContainText('Retiro de Café Ejemplo');
  await expect(panel.getByRole('note')).toHaveCount(0);
  await expect(panel).not.toContainText('Te quedan puestos');
  await expect(panel).not.toContainText('arrancó debiendo');
  await expect(panel.getByLabel('Como devolución de tu inversión en pesos')).toHaveValue('15000');
  await capturar(page, info, 'estado3-sin-aviso');
});
