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

async function prepararDescalce(page: Page, { conDiferenciaManual = false, stockDespues = false } = {}) {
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
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, ...(stockDespues ? { modo: 'despues' } : { modo: 'total', total_centavos: '3000000' }) });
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

async function prepararCapitalNegativo(page: Page) {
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
    saldos: [{ fila: 'caja', centavos: '20000000' }],
    otras: [{ cuenta_codigo: '2.1.01.01', centavos: '27000000' }],
  });
  const caja = (await conBd(async (bd) => await bd<{ id: string; rol: string | null }[]>`
    select id, rol from public.cuentas where libro_id = ${negocio.libro_id}`)).find((c) => c.rol === 'caja')!.id;
  await operar('registrar_operacion_vinculada', {
    tipo: 'aporte', negocio_libro_id: negocio.libro_id, cuenta_negocio_id: caja,
    fecha: '2026-09-17', monto_centavos: '10000000',
  });
  const firma = 'finperz_privado.saldo_espejo_esperado(uuid,text)';
  const formula = 'greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0)';
  const original = await conBd(async (bd) => {
    const [{ def }] = await bd<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
    const vieja = def.replace(formula, '0');
    expect(vieja, 'La fórmula de #372 tiene que estar para armar el caso B.').not.toBe(def);
    await bd.unsafe(vieja);
    return def;
  });
  try {
    await operar('inicializar_mis_finanzas', {});
  } finally {
    await conBd((bd) => bd.unsafe(original));
  }
  const personal = await conBd(async (bd) => (await bd<{ id: string }[]>`
    select l.id from public.libros l join public.sujetos s on s.id = l.sujeto_id
    join auth.users u on u.id = s.titular_id where u.email = ${usuario.email} and l.plan = 'personal' limit 1`)[0].id);
  return { usuario, token, negocio, personal };
}

async function capturarEstado(page: Page, info: TestInfo, nombre: string, prefijo = '374') {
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
      await page.screenshot({ path: info.outputPath(`${prefijo}-${nombre}-${ancho}-${tema === 'dark' ? 'oscuro' : 'claro'}.png`), animations: 'disabled', fullPage: true });
    }
  }
}

test('374 · Inversión antes → después: confirmación con clave nueva ante cambio, resultado y aviso de asiento no reversible', async ({ page }, info) => {
  const { negocio, personal, operar, cuentas } = await prepararDescalce(page);
  const visa = await operar('crear_cuenta_personal', { libro_id: personal, tipo_cuenta: 'tarjetas_credito', nombre: 'Visa Inventada' });
  const efectivo = (await conBd(async (bd) => await bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${personal} and rol = 'efectivo_personal'`))[0].id;
  await operar('registrar_asiento', { libro_id: personal, fecha: '2026-09-17', tipo: 'manual', motivo: 'Adelanto inventado', renglones: [{ cuenta_id: efectivo, debe: '10000,00' }, { cuenta_id: visa.id, haber: '10000,00' }] });
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Ajuste de inversión' });
  const tarjetaInversion = page.locator('article.mf-tarjeta', { hasText: 'Inversión en Café Ejemplo' });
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
  await expect(tarjetaInversion).toContainText('$ 30.000,00');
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
  const patrimonio = page.getByRole('region', { name: 'Cómo quedó tu patrimonio' });
  await expect(patrimonio.getByRole('heading', { name: 'Total en pesos: $ 414.000,00' })).toBeVisible();
  await expect(patrimonio.locator('.mf-descalce-total')).toContainText('Total en pesos');
  await expect(patrimonio).toContainText('− $ 20.000,00');
  await expect(patrimonio).toContainText('Inversión en Café Ejemplo');
  await expect(patrimonio).toContainText('$ 444.000,00');
  await expect(patrimonio).toContainText('Visa Inventada');
  await expect(patrimonio).toContainText('− $ 10.000,00');
  await expect(patrimonio).toContainText('Patrimonio inicial $ 414.000,00 + Ganancias de negocios $ 0,00 = $ 414.000,00.');
  await expect(tarjetaInversion).toContainText('$ 444.000,00');
  await capturarEstado(page, info, '2-resultado');
  expect(await conBd(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${personal} and motivo like 'Inversión inicial en %'`)[0].n)).toBe(1);
});

test('374 · Diferencia que no se corrige sola: muestra el detalle sin botón y Volver sin cambios no escribe', async ({ page }, info) => {
  const { personal } = await prepararDescalce(page, { conDiferenciaManual: true });
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Diferencia en la inversión' });
  await expect(panel.getByRole('heading', { name: 'Hay una diferencia en tu inversión' })).toBeVisible();
  await expect(panel).toContainText('En Mis finanzas');
  await expect(panel).toContainText('Según el libro del negocio');
  await expect(panel).toContainText('$ 419.000,00');
  await expect(panel.locator('dt', { hasText: /^Detalle$/ })).toBeVisible();
  await expect(panel).toContainText('apertura $ 414.000,00 + aportes $ 0,00 − devoluciones $ 0,00 + cargado a mano en Capital $ 5.000,00 = $ 419.000,00');
  await expect(panel).toContainText('No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos.');
  await expect(panel).not.toContainText('La diferencia puede venir de un movimiento que el negocio revirtió');
  await expect(panel.getByRole('button', { name: 'Registrar inversión' })).toHaveCount(0);
  await expect(panel.locator('input[type="checkbox"]')).toHaveCount(0);
  await capturarEstado(page, info, '4-diferencia', '400B');
  const antes = await conBd(async (bd) => (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${personal}`)[0].n);
  await panel.getByRole('button', { name: 'Volver sin cambios' }).click();
  await expect(panel).toHaveCount(0);
  expect(await conBd(async (bd) => (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${personal}`)[0].n)).toBe(antes);
});

test('400-B · si el detalle no cierra contra el esperado, muestra los dos saldos sin Detalle', async ({ page }) => {
  await prepararDescalce(page, { conDiferenciaManual: true });
  const firma = 'finperz_privado.descalces_del_titular(uuid)';
  const original = await conBd(async (bd) => {
    const [{ def }] = await bd<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
    const roto = def.replace("'entradas_centavos', entradas_centavos::text", "'entradas_centavos', (entradas_centavos + 1)::text");
    expect(roto).not.toBe(def);
    await bd.unsafe(roto);
    return def;
  });
  try {
    await page.goto('/mis-finanzas');
    const panel = page.getByRole('region', { name: 'Diferencia en la inversión' });
    await expect(panel.getByRole('heading', { name: 'Hay una diferencia en tu inversión' })).toBeVisible();
    await expect(panel).toContainText('$ 419.000,00');
    await expect(panel.locator('dt', { hasText: /^Detalle$/ })).toHaveCount(0);
    await expect(panel).toContainText('No se puede corregir desde acá');
  } finally {
    await conBd((bd) => bd.unsafe(original));
  }
});

test('374 · AVISO capital negativo (causa B): se muestra sin frenar, se confirma y registra el asiento', async ({ page }, info) => {
  const { negocio, personal } = await prepararCapitalNegativo(page);
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Ajuste de inversión' });
  await expect(panel.getByRole('heading', { name: 'Inversión: antes → después' })).toBeVisible();
  await expect(panel).toContainText('$ 30.000,00 → $ 100.000,00');
  await expect(panel.getByRole('heading', { name: 'El capital del negocio queda negativo' })).toBeVisible();
  await expect(panel.getByText(/Podés registrar la inversión igual/)).toBeVisible();
  await expect(panel.getByText('Tu inversión figura $ 70.000,00 por debajo de lo que pusiste. Revisá el cambio: no se guarda nada hasta que lo confirmes vos.')).toBeVisible();
  await capturarEstado(page, info, '3-aviso-capital');
  await panel.locator(`#confirmar-inversion-${negocio.libro_id}`).check();
  await panel.getByRole('button', { name: 'Registrar inversión' }).click();
  const resultado = page.getByRole('region', { name: 'Inversión registrada' });
  await expect(resultado.getByRole('heading', { name: 'Se registró la inversión' })).toBeVisible();
  await expect(resultado).toContainText('Inversión en Café Ejemplo: $ 30.000,00 → $ 100.000,00');
  await expect(resultado).toContainText('Este asiento de corrección no se revierte a mano.');
  expect(await conBd(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${personal}
      and motivo = 'Ajuste de inversión por la apertura con capital negativo de Café Ejemplo'`)[0].n)).toBe(1);
});

test('374 · Si entre mirar y confirmar la diferencia deja de explicarse, muestra el error y no guarda nada', async ({ page }, info) => {
  const { negocio, personal, operar } = await prepararDescalce(page);
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Ajuste de inversión' });
  const tarjetaInversion = page.locator('article.mf-tarjeta', { hasText: 'Inversión en Café Ejemplo' });
  await expect(tarjetaInversion).toContainText('$ 0,00');
  const check = panel.locator(`#confirmar-inversion-${negocio.libro_id}`);
  const boton = panel.getByRole('button', { name: 'Registrar inversión' });
  await check.check();
  const cuentas = await conBd(async (bd) => await bd<{ id: string; rol: string | null }[]>`
    select id, rol from public.cuentas where libro_id = ${personal}`);
  const inversion = (await conBd(async (bd) => await bd<{ id: string }[]>`
    select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
    where c.libro_id = ${personal} and c.negocio_id = ${negocio.sujeto_id} and p.rol = 'inversion_negocios'`))[0].id;
  const patrimonio = cuentas.find((c) => c.rol === 'patrimonio_inicial')!.id;
  await operar('registrar_asiento', {
    libro_id: personal, fecha: '2026-09-17', tipo: 'manual', motivo: 'Movimiento inventado',
    renglones: [{ cuenta_id: inversion, debe: '5000,00' }, { cuenta_id: patrimonio, haber: '5000,00' }],
  });
  const asientos = async () => conBd(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${personal}`)[0].n);
  const antes = await asientos();
  await boton.click();
  const diferencia = page.getByRole('region', { name: 'Diferencia en la inversión' });
  await expect(diferencia.getByRole('heading', { name: 'Hay una diferencia en tu inversión' })).toBeVisible();
  await expect(diferencia).toContainText('$ 5.000,00');
  await expect(diferencia).toContainText('$ 414.000,00');
  await expect(diferencia).toContainText('$ 409.000,00');
  await expect(tarjetaInversion).toContainText('$ 5.000,00');
  const error = diferencia.getByRole('alert');
  await expect(error).toContainText('No se pudo ajustar la inversión.');
  await expect(error).toContainText('No se puede corregir desde acá');
  await expect(error).toContainText('No se guardó ningún cambio.');
  await expect(diferencia.getByRole('button', { name: 'Registrar inversión' })).toHaveCount(0);
  await expect(diferencia.locator('input[type="checkbox"]')).toHaveCount(0);
  await capturarEstado(page, info, '3-error');
  expect(await asientos()).toBe(antes);
});

test('374 · Nombres repetidos en patrimonio: cada inversión conserva su saldo y el total cierra', async ({ page }) => {
  const { negocio, personal, operar } = await prepararDescalce(page);
  const propia = await operar('crear_cuenta_personal', { libro_id: personal, tipo_cuenta: 'inversiones', nombre: 'Inversión en Café Ejemplo' });
  const patrimonioInicial = (await conBd(async (bd) => await bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${personal} and rol = 'patrimonio_inicial'`))[0].id;
  await operar('registrar_asiento', {
    libro_id: personal, fecha: '2026-09-17', tipo: 'manual', motivo: 'Inversión propia inventada',
    renglones: [{ cuenta_id: propia.id, debe: '25000,00' }, { cuenta_id: patrimonioInicial, haber: '25000,00' }],
  });
  await page.goto('/mis-finanzas');
  const panel = page.getByRole('region', { name: 'Ajuste de inversión' });
  await panel.locator(`#confirmar-inversion-${negocio.libro_id}`).check();
  await panel.getByRole('button', { name: 'Registrar inversión' }).click();
  const resultado = page.getByRole('region', { name: 'Inversión registrada' });
  await expect(resultado.getByRole('heading', { name: 'Se registró la inversión' })).toBeVisible();
  const patrimonio = page.getByRole('region', { name: 'Cómo quedó tu patrimonio' });
  const filas = patrimonio.locator('.mf-descalce-composicion > div').filter({ hasText: 'Inversión en Café Ejemplo' });
  await expect(filas).toHaveCount(2);
  await expect(filas.filter({ hasText: '$ 25.000,00' })).toHaveCount(1);
  await expect(filas.filter({ hasText: '$ 414.000,00' })).toHaveCount(1);
  await expect(patrimonio.getByRole('heading', { name: 'Total en pesos: $ 439.000,00' })).toBeVisible();
  await expect(patrimonio.locator('.mf-descalce-total')).toContainText('Total en pesos');
  await expect(patrimonio).toContainText('Patrimonio inicial $ 439.000,00 + Ganancias de negocios $ 0,00 = $ 439.000,00.');
});

test('#408 · Patrimonio con cuentas en dólares: solo pesos, con saldo en US$ y US$ 0,00 con pesos distintos de cero', async ({ page }, info) => {
  test.setTimeout(240_000);
  const escenarios = [
    { nombre: 'solo-pesos', movimientos: [] },
    { nombre: 'con-saldo-usd', movimientos: [
      { lado: 'debe', monto: '100,00', valor: '1040,00', pesos: '104000,00' }, { lado: 'debe', monto: '50,00', valor: '1100,00', pesos: '55000,00' }] },
    { nombre: 'usd-cero-con-pesos', movimientos: [
      { lado: 'debe', monto: '100,00', valor: '1000,00', pesos: '100000,00' }, { lado: 'haber', monto: '100,00', valor: '1100,00', pesos: '110000,00' }] },
  ] as const;
  for (const escenario of escenarios) {
    await page.context().clearCookies();
    const { negocio, personal, operar } = await prepararDescalce(page);
    const cuentas = await conBd(async (bd) => bd<{ id: string; rol: string | null }[]>`select id, rol from public.cuentas where libro_id = ${personal}`);
    const [efectivo, patrimonioInicial] = ['efectivo_personal', 'patrimonio_inicial'].map((rol) => cuentas.find((c) => c.rol === rol)!.id);
    const sujetoPersonal = await conBd(async (bd) => (await bd<{ sujeto_id: string }[]>`select sujeto_id from public.libros where id = ${personal}`)[0].sujeto_id);
    const fecha = '2026-09-10';
    await operar('registrar_asiento', { libro_id: personal, fecha: '2026-09-09', tipo: 'manual', motivo: 'Efectivo inventado', renglones: [{ cuenta_id: efectivo, debe: '200000,00' }, { cuenta_id: patrimonioInicial, haber: '200000,00' }] });
    if (escenario.movimientos.length > 0) {
      const banco = await operar('crear_cuenta_personal', { libro_id: personal, tipo_cuenta: 'bancos', nombre: 'Banco en dólares', moneda: 'USD' });
      for (const mov of escenario.movimientos) {
        const cotizacion = await operar('registrar_cotizacion', { sujeto_id: sujetoPersonal, fecha, origen: 'manual', valor: mov.valor });
        await operar('registrar_asiento', { libro_id: personal, fecha, tipo: 'manual', motivo: 'Movimiento en dólares inventado',
          renglones: mov.lado === 'debe'
            ? [{ cuenta_id: banco.id, debe: mov.monto, cotizacion_id: cotizacion.id }, { cuenta_id: patrimonioInicial, haber: mov.pesos }]
            : [{ cuenta_id: patrimonioInicial, debe: mov.pesos }, { cuenta_id: banco.id, haber: mov.monto, cotizacion_id: cotizacion.id }] });
      }
    }
    await page.goto('/mis-finanzas');
    const panel = page.getByRole('region', { name: 'Ajuste de inversión' });
    await panel.locator(`#confirmar-inversion-${negocio.libro_id}`).check();
    await panel.getByRole('button', { name: 'Registrar inversión' }).click();
    const patrimonio = page.getByRole('region', { name: 'Cómo quedó tu patrimonio' });
    await expect(patrimonio.getByRole('heading', { name: 'Total en pesos: $ 614.000,00' })).toBeVisible();
    const tarjetaUsd = page.locator('article.mf-tarjeta', { hasText: 'Banco en dólares' });
    if (escenario.nombre === 'solo-pesos') {
      await expect(patrimonio).not.toContainText('Fuera del total en pesos');
      await expect(tarjetaUsd).toHaveCount(0);
      await expect(patrimonio).toContainText('Patrimonio inicial $ 614.000,00 + Ganancias de negocios $ 0,00 = $ 614.000,00.');
    } else if (escenario.nombre === 'con-saldo-usd') {
      await expect(tarjetaUsd).toContainText('US$ 150,00');
      await expect(tarjetaUsd).toContainText('$ 159.000,00 al cargar');
      await expect(patrimonio).toContainText('Fuera del total en pesos: Banco en dólares, US$ 150,00 ($ 159.000,00 al cargar).');
      await expect(patrimonio).toContainText('Total en pesos $ 614.000,00 + pesos registrados fuera del total $ 159.000,00 = Patrimonio inicial $ 773.000,00 + Ganancias de negocios $ 0,00.');
    } else {
      await expect(tarjetaUsd).toContainText('US$ 0,00');
      await expect(tarjetaUsd).toContainText('− $ 10.000,00 al cargar');
      await expect(patrimonio).toContainText('Fuera del total en pesos: Banco en dólares, US$ 0,00 (− $ 10.000,00 al cargar).');
      await expect(patrimonio).toContainText('Total en pesos $ 614.000,00 + pesos registrados fuera del total − $ 10.000,00 = Patrimonio inicial $ 604.000,00 + Ganancias de negocios $ 0,00.');
    }
    await capturarEstado(page, info, escenario.nombre, '408');
  }
});

const cuantosAsientos = (libros: string[]) => conBd(async (bd) => (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = any(${libros})`)[0].n);

test('400 · Stock: con la inversión sin confirmar no guarda nada, manda a Mis finanzas y después se puede cargar', async ({ page }, info) => {
  const { negocio, personal } = await prepararDescalce(page, { stockDespues: true });
  const antes = await cuantosAsientos([negocio.libro_id, personal]);
  const cargar = async () => {
    await page.goto('/empezar/stock');
    await page.getByRole('radio', { name: /^Por total/ }).check();
    await page.getByLabel('Total del stock inicial').fill('10.000,00');
    await page.getByRole('button', { name: 'Seguir' }).click();
  };
  await cargar();
  await expect(page.locator('.error[role="alert"]')).toContainText('Antes de cargar el stock, confirmá tu inversión pendiente en Mis finanzas.');
  expect(await cuantosAsientos([negocio.libro_id, personal])).toBe(antes);
  await capturarEstado(page, info, '400-stock');
  await page.getByRole('link', { name: 'Ir a Mis finanzas' }).click();
  await expect(page).toHaveURL('/mis-finanzas');
  await page.locator(`#confirmar-inversion-${negocio.libro_id}`).check();
  await page.getByRole('button', { name: 'Registrar inversión' }).click();
  await expect(page.getByRole('heading', { name: 'Se registró la inversión' })).toBeVisible();
  await cargar();
  await expect(page).toHaveURL('/');
  await page.goto('/mis-finanzas');
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Inversión en Café Ejemplo' })).toContainText('$ 394.000,00');
});

test('400 · Inicio del libro: con la inversión sin confirmar avisa y el enlace lleva a Mis finanzas; sin explicación no lo ofrece', async ({ page, browser }, info) => {
  const { negocio, personal } = await prepararDescalce(page);
  const antes = await cuantosAsientos([negocio.libro_id, personal]);
  await page.goto(`/configuracion/inicio-libro?libro=${negocio.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Falta confirmar en Mis finanzas' })).toBeVisible();
  await expect(page.locator('.aviso.aviso--alerta')).toContainText('Antes de cambiar el inicio, confirmá tu inversión pendiente en Mis finanzas.');
  await capturarEstado(page, info, '400-inicio-libro');
  await page.getByRole('link', { name: 'Ir a Mis finanzas' }).click();
  await expect(page).toHaveURL('/mis-finanzas');
  await expect(page.getByRole('region', { name: 'Ajuste de inversión' })).toBeVisible();
  expect(await cuantosAsientos([negocio.libro_id, personal])).toBe(antes);
  const contexto = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const otra = await contexto.newPage();
    const sinExplicar = await prepararDescalce(otra, { conDiferenciaManual: true });
    await otra.goto(`/configuracion/inicio-libro?libro=${sinExplicar.negocio.libro_id}`);
    await expect(otra.locator('.aviso.aviso--alerta')).toContainText('ya no coincidía con este negocio');
    await expect(otra.getByRole('link', { name: 'Ir a Mis finanzas' })).toHaveCount(0);
  } finally { await contexto.close(); }
});
