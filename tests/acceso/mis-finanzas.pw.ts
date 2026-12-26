import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

const palabrasContables = /\b(debe|haber|asiento|rengl[oó]n|imputable|deudora|acreedora|naturaleza)\b/i;

function escaparRegex(texto: string) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function leerTextosYAtributos(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const textos: string[] = [document.body.innerText];
    for (const el of document.querySelectorAll('[aria-label], [title], [placeholder]')) {
      for (const attr of ['aria-label', 'title', 'placeholder']) {
        const val = el.getAttribute(attr);
        if (val) textos.push(val);
      }
    }
    return textos.join('\n');
  });
}

test('R1b · Mis finanzas: enlace de la cabecera, activación explícita (no en GET), saldos iniciales, tres secciones, sin códigos ni vocabulario contable, chat G8 y presupuesto 80%/100%', async ({ page }) => {
  // Sin sesión, en /entrar NO aparece el enlace de la cabecera de Mis finanzas.
  await page.goto('/entrar');
  await expect(page.getByRole('link', { name: 'Mis finanzas' }), 'Sin sesión no debe verse el enlace de la cabecera de Mis finanzas.').toHaveCount(0);

  // Ingresa una persona con segundo factor (aal2).
  const usuario = await completarIngreso(page);

  // Enlace de la cabecera visible en la app para la persona autenticada.
  const botonFlotante = page.getByRole('link', { name: 'Mis finanzas' });
  await expect(botonFlotante, 'El enlace de la cabecera Mis finanzas debe ser visible para la persona autenticada.').toBeVisible();
  await botonFlotante.click();
  await expect(page).toHaveURL('/mis-finanzas');

  // Decisión 5b: abrir y recargar /mis-finanzas (GET) NO crea ningún sujeto/libro personal.
  await expect(page.getByRole('button', { name: 'Activar Mis finanzas' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Activar Mis finanzas' })).toBeVisible();

  const urlDb = process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
  const bdAntes = postgres(urlDb, { max: 1 });
  try {
    const [{ n }] = await bdAntes<{ n: number }[]>`
      select count(*)::int as n
      from public.sujetos s
      join auth.users u on u.id = s.titular_id
      where u.email = ${usuario.email} and s.clase = 'personal'
    `;
    expect(n, 'Abrir y recargar /mis-finanzas en GET no debe crear el libro personal.').toBe(0);
  } finally {
    await bdAntes.end();
  }

  // Activar explícitamente con el botón (POST).
  await page.getByRole('button', { name: 'Activar Mis finanzas' }).click();

  // 1. Tres secciones y nada más en la navegación de Mis finanzas.
  const tabs = page.getByRole('navigation', { name: 'Secciones de Mis finanzas' }).getByRole('button');
  await expect(tabs, 'La navegación de Mis finanzas debe tener exactamente tres secciones.').toHaveText([
    'Mis cuentas',
    'Categorías de gasto',
    'Presupuesto',
  ]);

  // Agregamos una tarjeta (Visa Banco Norte) y un banco (Banco Norte) desde la pantalla.
  await page.getByRole('button', { name: 'Agregar cuenta' }).click();
  await page.getByLabel('Tipo').selectOption('tarjetas_credito');
  await page.getByLabel('Nombre').fill('Visa Banco Norte');
  await page.locator('form').filter({ hasText: 'Tarjeta de crédito' }).getByRole('button', { name: 'Agregar cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Visa Banco Norte' })).toBeVisible();

  await page.getByLabel('Tipo').selectOption('bancos');
  await page.getByLabel('Nombre').fill('Banco Norte');
  await page.locator('form').filter({ hasText: 'Tarjeta de crédito' }).getByRole('button', { name: 'Agregar cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Banco Norte' })).toBeVisible();

  // Decisión 5a: cargamos saldos iniciales desde la pantalla (Efectivo $ 50.000).
  await page.getByRole('button', { name: 'Saldos iniciales' }).click();
  await page.getByLabel(/Efectivo/).fill('50.000');
  await page.getByRole('button', { name: 'Guardar saldos iniciales' }).click();
  await expect(page.getByText('$ 50.000,00').first()).toBeVisible();

  // Fijamos presupuesto de $ 100.000 para Súper y almacén.
  await page.getByRole('button', { name: 'Presupuesto' }).click();
  await page.getByLabel('Categoría').selectOption({ label: 'Súper y almacén' });
  await page.getByLabel('Tope mensual en pesos').fill('100.000');
  await page.getByRole('button', { name: 'Guardar presupuesto' }).click();
  await expect(page.getByText('Presupuesto guardado.')).toBeVisible();

  // Carga por chat (G8): propone «Gasté 80.000 en el súper con la Visa» sin registrar nada hasta confirmar.
  await page.getByRole('button', { name: 'Cargar por chat' }).click();
  await expect(page.getByText('El chat de «Mis finanzas» trabaja solo en pesos: si mencionás dólares o una cuenta en dólares, te avisa y no arma ninguna propuesta.')).toBeVisible();
  await page.getByLabel('Contanos el movimiento').fill('Gasté 80.000 en el súper con la Visa');
  await page.getByRole('button', { name: 'Armar propuesta' }).click();
  await expect(page.getByText('Propuesta lista para revisar y confirmar.')).toBeVisible();
  await expect(page.getByText('Gastaste $ 0,00 de $ 100.000,00')).toBeVisible();

  // Al confirmar la propuesta: llega al 80 % y aparece el aviso.
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Aviso: llegaste al 80 % del presupuesto')).toBeVisible();

  // Cargamos $ 20.001 más a mano → se pasa del presupuesto ($ 100.001).
  await page.getByRole('button', { name: 'Cargar movimiento' }).click();
  await page.getByLabel('Monto en pesos').fill('20.001');
  await page.getByRole('button', { name: 'Guardar movimiento' }).click();
  await expect(page.getByText('Te pasaste del presupuesto del mes')).toBeVisible();

  // Leemos TODOS los códigos de cuenta del libro personal desde la base para verificar que NINGUNO se muestra.
  const bd = postgres(urlDb, { max: 1 });
  let codigos: string[];
  try {
    const filas = await bd<{ codigo: string }[]>`
      select c.codigo
      from public.cuentas c
      join public.libros l on l.id = c.libro_id
      join public.sujetos s on s.id = l.sujeto_id
      join auth.users u on u.id = s.titular_id
      where u.email = ${usuario.email} and l.plan = 'personal' and c.codigo like '%.%'
    `;
    codigos = filas.map((f) => f.codigo);
  } finally {
    await bd.end();
  }
  expect(codigos.length).toBeGreaterThan(10);

  // Recorremos las 3 secciones y paneles comprobando: 0 códigos de cuenta y 0 vocabulario contable.
  for (const nombreSeccion of ['Mis cuentas', 'Categorías de gasto', 'Presupuesto']) {
    await page.getByRole('navigation', { name: 'Secciones de Mis finanzas' }).getByRole('button', { name: nombreSeccion }).click();
    const contenido = await leerTextosYAtributos(page);
    for (const codigo of codigos) {
      const rx = new RegExp(`(?<![\\d.,])${escaparRegex(codigo)}(?![\\d.,])`);
      expect(rx.test(contenido), 'Ningún código de cuenta debe aparecer visible en Mis finanzas.').toBe(false);
    }
    expect(palabrasContables.test(contenido), 'No debe aparecer vocabulario contable en Mis finanzas.').toBe(false);
  }
});

test('#432 · el pase entre cuentas por chat propone transferencia, muestra origen → destino y no suma a gastos', async ({ page }) => {
  await completarIngreso(page, 'Titular Pases');
  await page.getByRole('link', { name: 'Mis finanzas' }).click();
  await page.getByRole('button', { name: 'Activar Mis finanzas' }).click();
  await expect(page.getByRole('heading', { name: 'Tus cuentas y gastos' })).toBeVisible();

  await page.getByRole('button', { name: 'Agregar cuenta' }).click();
  await page.getByLabel('Tipo').selectOption('bancos');
  await page.getByLabel('Nombre').fill('Banco Norte');
  await page.locator('form').filter({ hasText: 'Tarjeta de crédito' }).getByRole('button', { name: 'Agregar cuenta' }).click();
  await expect(page.getByRole('heading', { name: 'Banco Norte' })).toBeVisible();

  await page.getByRole('button', { name: 'Saldos iniciales' }).click();
  await page.getByLabel(/Efectivo/).fill('20.000');
  await page.getByLabel(/Banco Norte/).fill('50.000');
  await page.getByRole('button', { name: 'Guardar saldos iniciales' }).click();
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Efectivo' })).toContainText('$ 20.000,00');
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Banco Norte' })).toContainText('$ 50.000,00');

  await page.getByRole('button', { name: 'Cargar por chat' }).click();
  await expect(page.getByText('Si escribís un pase entre tus cuentas en pesos, te propone la transferencia para que la confirmes.')).toBeVisible();
  await page.getByLabel('Contanos el movimiento').fill('Pasé 10.000 de Banco Norte a Efectivo');
  await page.getByRole('button', { name: 'Armar propuesta' }).click();
  await expect(page.getByText('Propuesta lista para revisar y confirmar.')).toBeVisible();

  const paraConfirmar = page.getByRole('region', { name: 'Propuestas para confirmar' });
  await expect(paraConfirmar).toContainText('Pase entre cuentas: Banco Norte → Efectivo · $ 10.000,00');
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Efectivo' })).toContainText('$ 20.000,00');
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Banco Norte' })).toContainText('$ 50.000,00');

  await paraConfirmar.getByRole('button', { name: 'Confirmar' }).click();
  await expect(paraConfirmar).toHaveCount(0);
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Efectivo' })).toContainText('$ 30.000,00');
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Banco Norte' })).toContainText('$ 40.000,00');
  await expect(page.locator('.mf-kpi').filter({ hasText: 'Lo que gastaste' }).locator('.mf-kpi__valor')).toHaveText('$ 0,00');
});

test('#407 · los botones principales de Mis finanzas usan boton--fuego en 1280 y 390, claro y oscuro, habilitados y deshabilitados', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await completarIngreso(page, 'Titular Ejemplo');
  await page.goto('/mis-finanzas');

  const activar = page.getByRole('button', { name: 'Activar Mis finanzas' });
  await expect(activar).toHaveClass(/boton--fuego/);
  await expect(page.locator('.boton--primario')).toHaveCount(0);
  await activar.click();
  await expect(page.getByRole('heading', { name: 'Tus cuentas y gastos' })).toBeVisible();
  await expect(page.locator('.boton--primario')).toHaveCount(0);

  const cargar = page.getByRole('button', { name: 'Cargar movimiento', exact: true });
  await expect(cargar).toHaveClass(/boton--fuego/);
  await cargar.click();
  const panel = page.getByRole('region', { name: 'Cargar movimiento a mano' });
  const botonGuardar = panel.locator('form button[type="submit"]');
  await expect(botonGuardar).toHaveText('Guardar movimiento');
  await expect(botonGuardar).toHaveClass(/boton--fuego/);
  await expect(botonGuardar).toBeEnabled();
  await panel.getByLabel('Monto en pesos').fill('12500');

  const ponerTema = async (tema: 'claro' | 'oscuro') => {
    if ((await page.locator('html').getAttribute('data-theme')) !== (tema === 'oscuro' ? 'dark' : 'light')) {
      await page.getByRole('button', { name: `Cambiar a modo ${tema}` }).click();
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'oscuro' ? 'dark' : 'light');
  };

  const capturar = async (estado: 'habilitado' | 'deshabilitado') => {
    for (const ancho of [1280, 390]) {
      await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
      for (const tema of ['claro', 'oscuro'] as const) {
        await ponerTema(tema);
        await expect(page.locator('.boton--primario')).toHaveCount(0);
        await expect(botonGuardar).toHaveClass(/boton--fuego/);
        await expect(botonGuardar).toHaveCSS('background-color', tema === 'claro' ? 'rgb(242, 84, 27)' : 'rgb(255, 106, 46)');
        await expect(botonGuardar).toHaveCSS('color', 'rgb(17, 17, 16)');
        if (estado === 'habilitado') await expect(botonGuardar).toBeEnabled();
        else await expect(botonGuardar).toBeDisabled();
        await expect(botonGuardar).toHaveCSS('opacity', estado === 'habilitado' ? '1' : '0.6');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
        await page.screenshot({
          path: info.outputPath(`mis-finanzas-boton-${ancho}-${tema}-${estado}.png`),
          animations: 'disabled',
          fullPage: true,
        });
      }
    }
  };

  await capturar('habilitado');

  let liberar!: () => void;
  const espera = new Promise<void>((resolve) => { liberar = resolve; });
  let marcarPedido!: () => void;
  const pedidoEnCurso = new Promise<void>((resolve) => { marcarPedido = resolve; });
  let terminarPedido!: () => void;
  const pedidoTerminado = new Promise<void>((resolve) => { terminarPedido = resolve; });
  let interceptado = false;
  await page.route('**/mis-finanzas**', async (route) => {
    if (route.request().method() === 'POST') {
      interceptado = true;
      marcarPedido();
      await espera;
      await route.continue();
      terminarPedido();
      return;
    }
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await ponerTema('claro');
    const guardando = botonGuardar.click();
    await pedidoEnCurso;
    await expect(botonGuardar).toBeDisabled();
    await expect(botonGuardar).toHaveText('Guardando…');
    await capturar('deshabilitado');
    liberar();
    await pedidoTerminado;
    await guardando;
  } finally {
    liberar();
    if (interceptado) await pedidoTerminado;
    await page.unroute('**/mis-finanzas**');
  }
  await expect(botonGuardar).toBeEnabled();
});

test('#408 · saldos iniciales y cargar movimiento piden pesos y no ofrecen cuentas en dólares', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await completarIngreso(page, 'Titular Dólares');
  const token = await tokenDePrueba(page);
  const operar = async (operacion: string, data: object) => {
    const r = await page.request.post('/app/operaciones/' + operacion, { headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data });
    expect(r.status(), `${operacion}: ${r.ok() ? '' : await r.text()}`).toBe(200);
    return r.json();
  };
  await operar('responder_vos', { nombre: 'Titular Dólares', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: true, cuentas_personales: [], uso_mixto: [] });
  const init = await operar('inicializar_mis_finanzas', {}) as { libro_id: string; sujeto_id: string };
  const cuentas = await conPostgres(async (bd) => {
    await bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${init.libro_id}`;
    return bd<{ id: string; rol: string | null; tipo: string; tipo_cuenta: string | null; imputable: boolean }[]>`select id, rol, tipo, tipo_cuenta, imputable from public.cuentas where libro_id = ${init.libro_id}`;
  });
  const [efectivo, patrimonio] = ['efectivo_personal', 'patrimonio_inicial'].map((rol) => cuentas.find((c) => c.rol === rol)!.id);
  const banco = await operar('crear_cuenta_personal', { libro_id: init.libro_id, tipo_cuenta: 'bancos', nombre: 'Banco en dólares', moneda: 'USD' });
  await operar('registrar_asiento', { libro_id: init.libro_id, fecha: '2026-02-01', tipo: 'manual', motivo: 'Efectivo inventado', renglones: [{ cuenta_id: efectivo, debe: '200000,00' }, { cuenta_id: patrimonio, haber: '200000,00' }] });
  const cot = await operar('registrar_cotizacion', { sujeto_id: init.sujeto_id, fecha: '2026-02-10', origen: 'manual', valor: '1060,00' });
  await operar('registrar_asiento', { libro_id: init.libro_id, fecha: '2026-02-10', tipo: 'manual', motivo: 'Dólares inventados', renglones: [{ cuenta_id: banco.id, debe: '150,00', cotizacion_id: cot.id }, { cuenta_id: patrimonio, haber: '159000,00' }] });

  await page.goto('/mis-finanzas');
  const tarjeta = page.locator('article.mf-tarjeta', { hasText: 'Banco en dólares' });
  await expect(tarjeta).toContainText('US$ 150,00');
  await expect(tarjeta).toContainText('$ 159.000,00 al cargar');

  const capturar = async (nombre: string) => {
    for (const ancho of [1280, 390]) {
      await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
      for (const tema of ['claro', 'oscuro'] as const) {
        if ((await page.locator('html').getAttribute('data-theme')) !== (tema === 'oscuro' ? 'dark' : 'light')) {
          await page.getByRole('button', { name: `Cambiar a modo ${tema}` }).click();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
        await page.screenshot({ path: info.outputPath(`408-${nombre}-${ancho}-${tema}.png`), animations: 'disabled', fullPage: true });
      }
    }
  };

  await page.getByRole('button', { name: 'Saldos iniciales' }).click();
  const panelSaldos = page.getByRole('region', { name: 'Cargar saldos iniciales' });
  await expect(panelSaldos).toContainText('Los saldos iniciales se cargan en pesos: las cuentas en dólares no se ofrecen acá.');
  await expect(panelSaldos.getByLabel(/Efectivo/)).toBeVisible();
  await expect(panelSaldos.getByLabel(/Banco en dólares/)).toHaveCount(0);
  await expect(panelSaldos.locator(`#mf-saldo-${banco.id}`)).toHaveCount(0);
  await capturar('saldos-iniciales');

  await page.getByRole('button', { name: 'Cargar movimiento', exact: true }).click();
  const panelMov = page.getByRole('region', { name: 'Cargar movimiento a mano' });
  await expect(panelMov).toContainText('Los movimientos se cargan en pesos: las cuentas en dólares no se ofrecen acá.');
  for (const tipo of ['gasto', 'ingreso', 'pago_tarjeta', 'transferencia']) {
    await panelMov.locator('#mf-tipo').selectOption(tipo);
    await expect(panelMov.locator('option', { hasText: 'Banco en dólares' })).toHaveCount(0);
    await expect(panelMov.locator('option', { hasText: 'Efectivo' }).first()).toHaveCount(1);
  }
  await panelMov.locator('#mf-tipo').selectOption('gasto');
  await capturar('cargar-movimiento');

  // Una cuenta en pesos sin rol ni tipo_cuenta con saldo no suma tarjeta ni aparece en los selectores.
  const sinTipo = cuentas.find((c) => c.tipo === 'activo' && c.rol === null && c.tipo_cuenta === null && c.imputable)!;
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'ARS' where id = ${sinTipo.id}`);
  await operar('registrar_asiento', { libro_id: init.libro_id, fecha: '2026-02-01', tipo: 'manual', motivo: 'Pesos sin rol inventados', renglones: [{ cuenta_id: sinTipo.id, debe: '500000,00' }, { cuenta_id: patrimonio, haber: '500000,00' }] });
  await page.reload();
  await expect(page.locator('article.mf-tarjeta', { hasText: 'Efectivo en otras monedas' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Saldos iniciales' }).click();
  await expect(panelSaldos.locator(`#mf-saldo-${sinTipo.id}`)).toHaveCount(0);
  await page.getByRole('button', { name: 'Cargar movimiento', exact: true }).click();
  for (const tipo of ['gasto', 'ingreso', 'pago_tarjeta', 'transferencia']) {
    await panelMov.locator('#mf-tipo').selectOption(tipo);
    await expect(panelMov.locator('option', { hasText: 'Efectivo en otras monedas' })).toHaveCount(0);
  }
});
