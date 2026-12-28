// #327 · Versión visible en la app, panel «Qué cambió», «Mis finanzas» en la cabecera y Plan de cuentas.
// Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ULTIMAS_VERSIONES, VERSION_ACTUAL } from '../../apps/web/app/version';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function operar(page: Page, token: string, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

async function escribir(page: Page, token: string, metodo: 'post' | 'put' | 'patch', ruta: string, datos: object) {
  const respuesta = await page.request[metodo](ruta, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), `${metodo} ${ruta} ${respuesta.ok() ? '' : await respuesta.text()}`).toBe(200);
  return respuesta.json();
}

async function prepararNegocio(page: Page) {
  await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  await operar(page, token, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(page, token, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, token, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, token, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar(page, token, 'guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar(page, token, 'guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar(page, token, 'abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
  return { token, ...negocio };
}

async function sinDesborde(page: Page, ancho: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
}

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  if ((await page.locator('html').getAttribute('data-theme')) === (tema === 'oscuro' ? 'dark' : 'light')) return;
  await page.getByRole('button', { name: tema === 'oscuro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'oscuro' ? 'dark' : 'light');
}

test('#327 · versión al pie del menú, panel «Qué cambió» y teclado en 1280, 375 y 320 px', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { sujeto_id: sujetoId } = await prepararNegocio(page);
  await page.goto(`/?sujeto=${sujetoId}&mes=2026-11`);

  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  const version = menu.getByRole('button', { name: `Versión ${VERSION_ACTUAL}`, exact: true });
  const dialogo = page.locator('dialog.cambio-dialogo');
  const abrir = async () => {
    await version.click();
    await expect(dialogo).toBeVisible();
  };
  const cerrarYVolverFoco = async () => {
    await expect(dialogo).toBeHidden();
    await expect(version).toBeFocused();
  };

  // 1 · Número vigente al pie del menú, después de Configuración.
  await expect(version).toBeVisible();
  await expect(version).toHaveText(`Versión ${VERSION_ACTUAL}`);
  const orden = await page.evaluate(() => {
    const nav = document.querySelector('.menu-lateral-nav')!;
    const ultima = nav.querySelector('.menu-lateral-seccion:last-of-type')!;
    const pie = nav.querySelector('.menu-pie-version')!;
    const r = (el: Element) => el.getBoundingClientRect();
    return {
      ultimaEsConfiguracion: ultima.textContent?.includes('CONFIGURACIÓN'),
      pieDespuesDeConfiguracion: Boolean(ultima.compareDocumentPosition(pie) & Node.DOCUMENT_POSITION_FOLLOWING),
      pieDebajo: r(pie).top >= r(ultima).bottom - 1,
    };
  });
  expect(orden).toEqual({ ultimaEsConfiguracion: true, pieDespuesDeConfiguracion: true, pieDebajo: true });
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('version-1280-claro.png'), animations: 'disabled' });

  // 2 · «Qué cambió»: últimas cuatro versiones, en palabras simples, sin fichas, PR ni tiempos prometidos.
  await abrir();
  await expect(page.getByRole('dialog', { name: 'Qué cambió' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Qué cambió', exact: true })).toBeVisible();
  await expect(dialogo.locator('.cambio-version h3')).toHaveText(ULTIMAS_VERSIONES.map((v) => `Versión ${v.version}`));
  await expect(dialogo.locator('.cambio-version')).toHaveCount(4);
  await expect(dialogo.locator('.cambio-version').first()).toHaveClass(/cambio-version--actual/);
  await expect(dialogo).toContainText(`/ Versión actual ${VERSION_ACTUAL} :`);
  await expect(dialogo).toContainText(`Estás viendo la versión ${VERSION_ACTUAL}.`);
  const textoPanel = await dialogo.innerText();
  expect(textoPanel, 'Sin números de ficha ni PR.').not.toMatch(/#\s*\d+|\bPR\b|\bficha\b/i);
  expect(textoPanel, 'Sin tiempos no medidos en la versión publicada.').not.toMatch(/\b\d+\s*(?:segundos?|minutos?)\b/i);
  expect(await page.evaluate(() => Boolean(document.querySelector('dialog[open]')?.contains(document.activeElement)))).toBe(true);
  await page.screenshot({ path: info.outputPath('que-cambio-1280-claro.png'), animations: 'disabled' });

  // Cierres: X, Cerrar, Escape y tocando afuera; todos devuelven el foco al botón que lo abrió.
  await page.getByRole('button', { name: 'Cerrar Qué cambió' }).click();
  await cerrarYVolverFoco();

  await abrir();
  await dialogo.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await cerrarYVolverFoco();

  await abrir();
  await page.keyboard.press('Escape');
  await cerrarYVolverFoco();

  await abrir();
  const caja = (await dialogo.boundingBox())!;
  await page.mouse.click(4, Math.min(400, caja.y + caja.height / 2));
  await cerrarYVolverFoco();

  // Teclado: Enter abre, Escape cierra y el foco vuelve.
  await version.focus();
  await page.keyboard.press('Enter');
  await expect(dialogo).toBeVisible();
  await page.keyboard.press('Escape');
  await cerrarYVolverFoco();

  // Oscuro a 1280.
  await ponerTema(page, 'oscuro');
  await abrir();
  await page.screenshot({ path: info.outputPath('que-cambio-1280-oscuro.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await cerrarYVolverFoco();
  await ponerTema(page, 'claro');

  // 375 y 320: menú del celular abierto, versión al pie, panel sin desborde y Escape no cierra el menú.
  for (const ancho of [375, 320]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 720 });
    await page.goto(`/?sujeto=${sujetoId}&mes=2026-11`);
    const botonMenu = page.getByRole('button', { name: 'Menú', exact: true });
    await botonMenu.click();
    await expect(botonMenu).toHaveAttribute('aria-expanded', 'true');
    await expect(version).toBeVisible();
    await expect(version).toHaveText(`Versión ${VERSION_ACTUAL}`);
    await sinDesborde(page, ancho);
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await page.screenshot({ path: info.outputPath(`menu-version-${ancho}-${tema}.png`), animations: 'disabled' });
      await abrir();
      await expect(dialogo.locator('.cambio-version')).toHaveCount(4);
      await expect(page.getByRole('dialog', { name: 'Qué cambió' })).toBeVisible();
      const cajaDialogo = (await dialogo.boundingBox())!;
      expect(cajaDialogo.x).toBeGreaterThanOrEqual(0);
      expect(cajaDialogo.x + cajaDialogo.width).toBeLessThanOrEqual(ancho);
      expect(cajaDialogo.y).toBeGreaterThanOrEqual(0);
      expect(cajaDialogo.y + cajaDialogo.height).toBeLessThanOrEqual(ancho === 375 ? 812 : 720);
      await sinDesborde(page, ancho);
      await page.screenshot({ path: info.outputPath(`que-cambio-${ancho}-${tema}.png`), animations: 'disabled' });
      // Ese Escape cierra el panel y el menú del celular sigue abierto.
      await page.keyboard.press('Escape');
      await cerrarYVolverFoco();
      await expect(dialogo).toBeHidden();
      await expect(botonMenu).toHaveAttribute('aria-expanded', 'true');
      await expect(menu.getByRole('link', { name: 'Libro mayor', exact: true })).toBeVisible();
    }
    await ponerTema(page, 'claro');
    // Un segundo Escape, ya sin panel, sí cierra el menú.
    await page.keyboard.press('Escape');
    await expect(botonMenu).toHaveAttribute('aria-expanded', 'false');
    await expect(menu.getByRole('link', { name: 'Libro mayor', exact: true })).toBeHidden();
  }
});

test('Plan de cuentas · botón alineado a 1280, ancho completo en el celular y pista de desactivadas ocultas', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId } = await prepararNegocio(page);
  // Desactivamos una hoja propia debajo del rubro 5.3 Gastos de funcionamiento.
  const iniciales = await (await page.request.get(`/api/v1/libros/${libroId}/cuentas`, {
    headers: { Authorization: 'Bearer ' + token },
  })).json() as { id: string; codigo: string; activa: boolean }[];
  const iva = ['1.1.05.04', '1.1.05.05', '1.1.05.06', '2.1.04.04', '2.1.04.05'];
  expect(iniciales.filter((c) => iva.includes(c.codigo)).map((c) => [c.codigo, c.activa]))
    .toEqual(iva.map((codigo) => [codigo, false]));
  const grupo = iniciales.find((c) => c.codigo === '5.3');
  expect(grupo, 'El plan base trae 5.3 Gastos de funcionamiento.').toBeDefined();
  const cuenta = await operar(page, token, 'crear_cuenta', {
    cuenta_id: grupo!.id, nombre: 'Cuenta a desactivar inventada', moneda: 'ARS',
  }) as { id: string; codigo: string };
  await escribir(page, token, 'patch', `/api/v1/libros/${libroId}/cuentas/${cuenta.id}`, {});

  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  const resumen = page.locator('.plan-resumen');
  const pista = page.locator('.plan-pista');
  const verDesactivadas = page.getByLabel('Ver desactivadas', { exact: true });
  const alta = page.locator('.plan-cabecera').getByRole('link', { name: 'Nueva cuenta por tipo', exact: true });
  await expect(alta).toBeVisible();
  await expect(pista).toBeVisible();
  await expect(pista).toHaveText('Quedan 6 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.');
  await expect(resumen).toContainText('Mostrando');
  await expect(resumen).not.toContainText('desactivada');
  expect(await pista.evaluate((el) => getComputedStyle(el, '::before').content)).toContain('""');

  // Alineación a 1280: botón a la derecha, en la misma fila que el título (sin caer debajo de la bajada).
  const medidas = async () => page.evaluate(() => {
    const cab = document.querySelector('.plan-cabecera') as HTMLElement;
    const boton = cab.querySelector('.boton') as HTMLElement; // La primera acción de la cabecera (#468).
    const h1 = cab.querySelector('h1') as HTMLElement;
    const bajada = cab.querySelector('.bajada') as HTMLElement;
    const r = (el: Element) => el.getBoundingClientRect();
    return {
      cab: { x: r(cab).x, ancho: r(cab).width, derecha: r(cab).right },
      boton: { x: r(boton).x, y: r(boton).y, ancho: r(boton).width, alto: r(boton).height, derecha: r(boton).right, abajo: r(boton).bottom },
      h1: { x: r(h1).x, y: r(h1).y, ancho: r(h1).width, alto: r(h1).height },
      bajada: { y: r(bajada).y, alto: r(bajada).height },
    };
  });
  const m1280 = await medidas();
  expect(Math.abs(m1280.boton.derecha - m1280.cab.derecha)).toBeLessThanOrEqual(1);
  expect(m1280.boton.x).toBeGreaterThan(m1280.h1.x + m1280.h1.ancho);
  expect(m1280.boton.y, 'El botón no cae debajo de la bajada.').toBeLessThan(m1280.bajada.y + m1280.bajada.alto);
  expect(Math.abs(m1280.boton.y - m1280.h1.y), 'El botón queda alineado con el título.').toBeLessThanOrEqual(8);
  expect(m1280.boton.alto).toBeGreaterThanOrEqual(44);
  await sinDesborde(page, 1280);

  for (const tema of ['claro', 'oscuro'] as const) {
    await ponerTema(page, tema);
    await page.screenshot({ path: info.outputPath(`plan-cabecera-1280-${tema}.png`), animations: 'disabled' });
  }
  await ponerTema(page, 'claro');

  // Pista: desaparece al marcar «Ver desactivadas» y vuelve al desmarcar.
  await verDesactivadas.check();
  await expect(pista).toBeHidden();
  await expect(page.getByRole('button', { name: `Ver detalle de ${cuenta.codigo} Cuenta a desactivar inventada` })).toBeVisible();
  await expect(resumen).not.toContainText('desactivada');
  await page.screenshot({ path: info.outputPath('plan-pista-oculta-1280-claro.png'), animations: 'disabled' });
  await verDesactivadas.uncheck();
  await expect(pista).toBeVisible();

  for (const [ancho, alto] of [[375, 812], [320, 720]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto(`/plan-de-cuentas?libro=${libroId}`);
    await expect(alta).toBeVisible();
    await expect(pista).toBeVisible();
    const m = await medidas();
    expect(Math.abs(m.boton.ancho - m.cab.ancho), `Botón a ancho completo a ${ancho} px`).toBeLessThanOrEqual(1);
    expect(m.boton.x, `Botón alineado al borde del contenido a ${ancho} px`).toBeGreaterThanOrEqual(m.cab.x - 1);
    expect(m.boton.y).toBeGreaterThan(m.bajada.y + m.bajada.alto - 1);
    expect(m.boton.alto).toBeGreaterThanOrEqual(44);
    await sinDesborde(page, ancho);
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await page.screenshot({ path: info.outputPath(`plan-cabecera-${ancho}-${tema}.png`), animations: 'disabled' });
    }
    await ponerTema(page, 'claro');
  }

  // Al reactivar la cuenta propia quedan las cinco cuentas de IVA inactivas: la pista las sigue contando.
  await escribir(page, token, 'post', `/api/v1/libros/${libroId}/cuentas/${cuenta.id}/reactivar`, {});
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await expect(pista).toBeVisible();
  await expect(pista).toHaveText('Quedan 5 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.');
  const filaReactivada = page.getByRole('button', { name: /Cuenta a desactivar inventada/ });
  await expect(filaReactivada).toBeVisible();
  await expect(filaReactivada).not.toContainText('Inactiva');
  await expect(resumen).toContainText('Mostrando');
  await expect(resumen).not.toContainText('desactivada');

  // Teclado: el botón recibe foco y navega.
  await page.setViewportSize({ width: 1280, height: 900 });
  await alta.focus();
  await expect(alta).toBeFocused();
  await expect(alta).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/configuracion/cuentas/nueva\\?libro=${libroId}`));
});
