// #374 (358-C) · Pantalla de inversión en «Mis finanzas»: antes → después, confirmación y avisos. Datos inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import postgres, { type Sql } from 'postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });
test.describe.configure({ timeout: 90_000 });

const URL_BD = process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const FISCAL = {
  cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function conBd<T>(fn: (bd: Sql) => Promise<T>): Promise<T> {
  const bd = postgres(URL_BD, { max: 1, connect_timeout: 5 });
  try { return await fn(bd); } finally { await bd.end(); }
}

async function prepararDescalce(page: Page, { conDiferenciaManual = false } = {}) {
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
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'total', total_centavos: '3000000' });
  await operar('inicializar_mis_finanzas', {});
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-09-16', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '8000000' }],
    otras: [{ cuenta_codigo: '1.1.01.03', centavos: '30400000' }],
  });
  const personal = await conBd(async (bd) => (await bd<{ id: string }[]>`
    select l.id from public.libros l join public.sujetos s on s.id = l.sujeto_id
    join auth.users u on u.id = s.titular_id where u.email = ${usuario.email} and l.plan = 'personal' limit 1`)[0].id);
  await conBd((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.libros set fecha_arranque = '2026-08-01'::date where id = ${personal}`;
    await tx`delete from public.renglones where asiento_id in (select id from public.asientos where libro_id = ${personal})`;
    await tx`delete from public.asientos where libro_id = ${personal}`;
  }));
  const cuentas = async () => conBd(async (bd) => bd<{ id: string; rol: string | null }[]>`
    select id, rol from public.cuentas where libro_id = ${negocio.libro_id}`);
  if (conDiferenciaManual) {
    const plan = await cuentas();
    const caja = plan.find((c) => c.rol === 'caja')!.id;
    const capital = plan.find((c) => c.rol === 'capital')!.id;
    await operar('registrar_asiento', {
      libro_id: negocio.libro_id, fecha: '2026-09-17', tipo: 'manual', motivo: 'Movimiento inventado',
      renglones: [{ cuenta_id: caja, debe: '5000,00' }, { cuenta_id: capital, haber: '5000,00' }],
    });
  }
  return { usuario, token, negocio, personal, operar, cuentas };
}

async function capturarEstado(page: Page, info: TestInfo, nombre: string) {
  const fondos = ['light', 'dark'] as const;
  for (const ancho of [1280, 390]) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
    for (const tema of fondos) {
      const objetivo = tema === 'dark' ? 'dark' : 'light';
      if ((await page.locator('html').getAttribute('data-theme')) !== objetivo) {
        await page.getByRole('button', { name: objetivo === 'dark' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
      }
      await expect(page.locator('html')).toHaveAttribute('data-theme', objetivo);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho}`).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: info.outputPath(`374-${nombre}-${ancho}-${tema === 'dark' ? 'oscuro' : 'claro'}.png`), animations: 'disabled', fullPage: true });
    }
  }
}

test('374 · Inversión antes → después: confirmación con clave nueva ante cambio, resultado y aviso de asiento no reversible', async ({ page }, info) => {
  const { negocio, personal, operar, cuentas } = await prepararDescalce(page);
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Ajuste de inversión' });
  await expect(panel.getByRole('heading', { name: 'Inversión: antes → después' })).toBeVisible();
  await expect(panel).toContainText('$ 0,00 → $ 414.000,00');
  await expect(panel).toContainText('16/09/2026');
  const check = panel.locator(`#confirmar-inversion-${negocio.libro_id}`);
  const boton = panel.getByRole('button', { name: 'Registrar inversión' });
  await expect(check).not.toBeChecked();
  await expect(boton).toBeDisabled();
  const claveInicial = await panel.locator('input[name="clave"]').inputValue();
  await capturarEstado(page, info, '1-confirmar');

  // Cambia la inversión entre mirar y confirmar: la respuesta «cambió» muestra la vista nueva y pide otra clave.
  const plan = await cuentas();
  const caja = plan.find((c) => c.rol === 'caja')!.id;
  const efectivoPersonal = await conBd(async (bd) => (await bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${personal} and rol = 'efectivo_personal'`)[0].id);
  await operar('registrar_operacion_vinculada', {
    tipo: 'aporte', negocio_libro_id: negocio.libro_id, cuenta_negocio_id: caja, cuenta_personal_id: efectivoPersonal,
    fecha: '2026-09-17', monto_centavos: '3000000',
  });
  await check.check();
  await expect(boton).toBeEnabled();
  await boton.click();
  await expect(panel.getByText(/Los datos cambiaron desde que los miraste/)).toBeVisible();
  await expect(panel).toContainText('$ 30.000,00 → $ 444.000,00');
  await expect(check).not.toBeChecked();
  const claveNueva = await panel.locator('input[name="clave"]').inputValue();
  expect(claveNueva, 'Cada confirmación usa una clave nueva, también después de «cambió».').not.toBe(claveInicial);

  await check.check();
  await boton.click();
  const resultado = page.getByRole('region', { name: 'Inversión registrada' });
  await expect(resultado.getByRole('heading', { name: 'Se registró la inversión' })).toBeVisible();
  await expect(resultado).toContainText('Inversión en Café Ejemplo: $ 30.000,00 → $ 444.000,00 con fecha 16/09/2026.');
  await expect(resultado).toContainText('Patrimonio inicial');
  await expect(resultado).toContainText('Este asiento de corrección no se revierte a mano.');
  await expect(resultado).toContainText('Efectivo y banco personales no cambiaron.');
  await capturarEstado(page, info, '2-resultado');
  expect(await conBd(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${personal} and motivo like 'Inversión inicial en %'`)[0].n)).toBe(1);
});

test('374 · Diferencia que no se corrige sola: muestra el detalle sin botón y Volver sin cambios no escribe', async ({ page }, info) => {
  const { negocio, personal } = await prepararDescalce(page, { conDiferenciaManual: true });
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Diferencia en la inversión' });
  await expect(panel.getByRole('heading', { name: 'Hay una diferencia en tu inversión' })).toBeVisible();
  await expect(panel).toContainText('En Mis finanzas');
  await expect(panel).toContainText('Según el libro del negocio');
  await expect(panel).toContainText('$ 419.000,00');
  await expect(panel.getByText(/No se puede corregir desde acá/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Registrar inversión' })).toHaveCount(0);
  await expect(panel.locator('input[type="checkbox"]')).toHaveCount(0);
  await capturarEstado(page, info, '4-diferencia');
  const antes = await conBd(async (bd) => (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${personal}`)[0].n);
  await panel.getByRole('button', { name: 'Volver sin cambios' }).click();
  await expect(panel).toHaveCount(0);
  expect(await conBd(async (bd) => (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${personal}`)[0].n)).toBe(antes);
});
