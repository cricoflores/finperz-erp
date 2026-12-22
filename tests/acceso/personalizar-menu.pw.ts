// M4 (#245): «Personalizar menú» y menú filtrado. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

function operador(page: Page) {
  return async (operacion: string, datos: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
      data: datos,
    });
    expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
    return respuesta.json();
  };
}

async function configurarNegocio(page: Page, nombreNegocio: string, tipoNegocio: string, profesionalEmail?: string) {
  const operar = operador(page);
  await operar('responder_vos', {
    nombre: 'Titular Ejemplo',
    profesionales: profesionalEmail ? [{ correo: profesionalEmail }] : [],
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: nombreNegocio, lleva_negocio: true, tipo_negocio: tipoNegocio, forma: 'persona_humana',
    datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
  return negocio;
}

async function prepararNegocio(page: Page, nombreNegocio = 'Café Ejemplo', profesionales: string[] = []) {
  await completarIngreso(page, 'Titular Ejemplo');
  const negocio = await configurarNegocio(page, nombreNegocio, 'gastronomia', profesionales[0]);
  const token = await tokenDePrueba(page);
  const autorizacion = { Authorization: 'Bearer ' + token };
  const operar = operador(page);
  const cuentasRes = await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, { headers: autorizacion });
  expect(cuentasRes.status()).toBe(200);
  const cuentas = await cuentasRes.json() as { id: string; codigo: string; nombre: string }[];
  const cajaId = cuentas.find((cuenta) => cuenta.codigo === '1.1.01.01')!.id;
  await operar('crear_cuenta', { libro_id: negocio.libro_id, tipo_cuenta: 'billetera_mp', nombre: 'Billetera Ejemplo' });
  const cuentasRes2 = await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, { headers: autorizacion });
  const cuentas2 = await cuentasRes2.json() as { id: string; nombre: string }[];
  const billeteraId = cuentas2.find((cuenta) => cuenta.nombre === 'Billetera Ejemplo')!.id;
  await operar('registrar_asiento', {
    libro_id: negocio.libro_id, fecha: '2026-11-05', tipo: 'manual', motivo: 'Billetera inventada',
    renglones: [{ cuenta_id: cajaId, debe: '5000,00' }, { cuenta_id: billeteraId, haber: '5000,00' }],
  });
  await operar('registrar_arqueo_caja', {
    libro_id: negocio.libro_id, fecha: '2026-11-21', saldo_contado_centavos: '10500000', motivo: 'Cuadre inventado',
  });
  return { ...negocio, token, autorizacion, operar };
}

async function aceptarInvitacion(page: Page, sujetoId: string) {
  const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(page) };
  const pendientes = await page.request.get('/api/v1/invitaciones', { headers: cabecera });
  expect(pendientes.status()).toBe(200);
  const invitacion = (await pendientes.json() as { id: string; sujeto_id: string }[])
    .find((item) => item.sujeto_id === sujetoId);
  expect(invitacion, 'La invitación al negocio existe.').toBeDefined();
  const aceptada = await page.request.post('/api/v1/invitaciones', {
    headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion!.id },
  });
  expect(aceptada.status()).toBe(201);
}

async function sinDesborde(page: Page, ancho: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
}

test('M4 (#245) · ocultar sin datos, avisos de saldo y movimientos, Escape, foco y Mostrar todo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId } = await prepararNegocio(page);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });

  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Personalizar menú' })).toBeVisible();
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Café Ejemplo');
  await expect(page.locator('[data-item]')).toHaveCount(22);
  await expect(page.getByRole('button', { name: 'Mostrar todo' })).toHaveCount(0);
  await expect(page.locator('[data-item="cajas"]').locator('xpath=..')).toContainText('Mis tenencias · Tiene saldo');
  await expect(page.locator('[data-item="plataformas-cobro"]').locator('xpath=..')).toContainText('Mis tenencias · Tiene saldo');
  await expect(page.locator('[data-item="arqueo"]').locator('xpath=..')).toContainText('Tiene movimientos');
  await expect(page.locator('[data-item="resumen"]').locator('xpath=..')).toContainText('Próximo');

  // Criterio 2: sin datos actúa directo; el menú esconde la sección que queda vacía y muestra el contador.
  await page.getByRole('button', { name: 'Ocultar El resumen con los movimientos posibles' }).click();
  await expect(page.getByRole('status')).toContainText('El resumen con los movimientos posibles: oculto en el menú. No se borró nada.');
  await expect(page.locator('[data-item="resumen"]')).toHaveText('Mostrar');
  await expect(page.locator('[data-item="resumen"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'si');
  await expect(menu.getByRole('heading', { name: 'MAPA DE MOVIMIENTOS' })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: /Personalizar menú/ })).toContainText('1 oculto');
  await expect(page.getByRole('button', { name: 'Mostrar todo' })).toBeVisible();

  // Saldo positivo: muestra el importe real, foco inicial en «Dejarlo visible»; Escape cancela y devuelve el foco.
  const ocultarCajas = page.getByRole('button', { name: 'Ocultar Cajas' });
  await ocultarCajas.click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByRole('heading', { name: 'Cajas tiene saldo' })).toBeVisible();
  await expect(dialogo.locator('.dato')).toHaveText('$ 105.000,00');
  await expect(dialogo).toContainText(/Saldo en la moneda base del libro · \d+ movimientos/);
  await expect(dialogo.getByRole('button', { name: 'Dejarlo visible' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);
  await expect(ocultarCajas).toBeFocused();
  await expect(page.locator('[data-item="cajas"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'no');

  await ocultarCajas.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(ocultarCajas).toBeFocused();
  await expect(page.locator('[data-item="cajas"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'no');

  // Saldo negativo: se muestra con sentido para una persona, sin el signo de resta.
  await page.getByRole('button', { name: 'Ocultar Plataformas de cobro' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Plataformas de cobro tiene saldo' })).toBeVisible();
  await expect(page.getByRole('dialog').locator('.dato')).toHaveText('$ 5.000,00');
  await expect(page.getByRole('dialog')).toContainText('Saldo a pagar en la moneda base del libro');
  await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();

  // Movimientos: muestra el dato real y «Ocultar igual» guarda; la URL directa sigue andando y no se borra nada.
  await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
  const dialogoMov = page.getByRole('dialog');
  await expect(dialogoMov.getByRole('heading', { name: 'Arqueos de caja tiene movimientos' })).toBeVisible();
  await expect(dialogoMov.locator('.dato')).toHaveCount(0);
  await expect(dialogoMov).toContainText('1 arqueo registrado.');
  await dialogoMov.getByRole('button', { name: 'Ocultar igual' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Arqueos de caja: oculto en el menú. No se borró nada.');
  await expect(page.locator('[data-item="arqueo"]')).toHaveText('Mostrar');
  await expect(page.locator('[data-item="arqueo"]')).toBeFocused();
  await expect(menu.getByRole('link', { name: /Personalizar menú/ })).toContainText('2 ocultos');
  await expect(menu.getByRole('link', { name: 'Arqueos de caja', exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.locator('[data-item="arqueo"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'si');
  await expect(page.locator('[data-item="resumen"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'si');
  await expect(menu.getByRole('link', { name: /Personalizar menú/ })).toContainText('2 ocultos');

  // Criterio 6: entrar por URL a una pantalla oculta sigue andando y los datos siguen ahí.
  await page.goto(`/arqueo?libro=${libroId}&mes=2026-11`);
  await expect(page.getByRole('heading', { name: 'Arqueos de noviembre 2026' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (1)' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Arqueos de caja', exact: true })).toHaveCount(0);

  // Criterio 3: «Mostrar todo» restablece el menú y borra el contador.
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await page.getByRole('button', { name: 'Mostrar todo' }).click();
  await expect(page.getByRole('status')).toContainText('Todo el menú está a la vista.');
  await expect(page.getByRole('button', { name: 'Mostrar todo' })).toHaveCount(0);
  await expect(page.locator('[data-oculto="si"]')).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Personalizar menú', exact: true })).toBeVisible();
  await expect(menu.getByRole('heading', { name: 'MAPA DE MOVIMIENTOS' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Arqueos de caja', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/configuracion/personalizar-menu\\?libro=${libroId}`));
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Café Ejemplo');
  await expect(page.getByRole('heading', { name: 'Personalizar menú' })).toBeVisible();
});

test('M4 (#245) · menú filtrado, grupos vacíos, persistencia, mismo menú para miembros y solo dueño', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const profesional = await cuentaInventada('Beto Ejemplo');
  const { sujeto_id: sujetoId, libro_id: libroId } = await prepararNegocio(page, 'Café Ejemplo', [profesional.email]);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });

  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  for (const nombre of [
    'Ocultar El resumen con los movimientos posibles',
    'Ocultar De reventa',
    'Ocultar De fabricación propia',
    'Ocultar Inteligencia artificial',
  ]) {
    await page.getByRole('button', { name: nombre, exact: true }).click();
    await expect(page.getByRole('status')).toContainText('oculto en el menú');
  }
  await expect(menu.getByRole('link', { name: /Personalizar menú/ })).toContainText('4 ocultos');
  await expect(menu.getByRole('heading', { name: 'MAPA DE MOVIMIENTOS' })).toHaveCount(0);
  await expect(menu.getByRole('heading', { name: 'PRODUCTOS' })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Mis productos', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('heading', { name: 'CONECTORES' })).toHaveCount(0);
  await expect(menu.getByText('Inteligencia artificial', { exact: true })).toHaveCount(0);
  await expect(menu.getByText('Todavía sin conexiones automáticas · llega en R2', { exact: true })).toHaveCount(0);

  await page.reload();
  await expect(menu.getByRole('link', { name: /Personalizar menú/ })).toContainText('4 ocultos');
  await expect(menu.getByRole('heading', { name: 'MAPA DE MOVIMIENTOS' })).toHaveCount(0);
  await expect(menu.getByRole('heading', { name: 'PRODUCTOS' })).toHaveCount(0);
  await expect(menu.getByRole('heading', { name: 'CONECTORES' })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Cierre del mes', exact: true })).toBeVisible();

  // Criterios 1, 4 y 5: un miembro ve el mismo menú filtrado, no ve «Personalizar menú» ni el contador,
  // la pantalla lo redirige y la acción falla en el servidor.
  const contexto = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const pagina = await contexto.newPage();
    await entrarConUsuario(pagina, profesional);
    await aceptarInvitacion(pagina, sujetoId);
    const token = await tokenDePrueba(pagina);
    const cabecera = { Authorization: 'Bearer ' + token };

    await pagina.goto(`/?sujeto=${encodeURIComponent(sujetoId)}&mes=2026-11`);
    const menuMiembro = pagina.getByRole('navigation', { name: 'Menú del negocio' });
    await expect(menuMiembro).toBeVisible();
    await expect(menuMiembro.getByRole('heading', { name: 'MAPA DE MOVIMIENTOS' })).toHaveCount(0);
    await expect(menuMiembro.getByRole('heading', { name: 'PRODUCTOS' })).toHaveCount(0);
    await expect(menuMiembro.getByRole('heading', { name: 'CONECTORES' })).toHaveCount(0);
    await expect(menuMiembro.getByRole('link', { name: /Personalizar menú/ })).toHaveCount(0);
    await expect(menuMiembro.getByText('Personalizar menú', { exact: true })).toHaveCount(0);
    await expect(menuMiembro.getByText('4 ocultos', { exact: true })).toHaveCount(0);
    await expect(menuMiembro.getByRole('link', { name: 'Cierre del mes', exact: true })).toBeVisible();

    await pagina.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
    await expect(pagina).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:3000/\\?sujeto=${sujetoId}$`));
    await expect(pagina.getByRole('heading', { name: 'Personalizar menú' })).toHaveCount(0);

    const lectura = await pagina.request.get(`/api/v1/libros/${libroId}/menu`, { headers: cabecera });
    expect(lectura.status()).toBe(200);
    expect((await lectura.json() as { items_ocultos: string[] }).items_ocultos).toEqual([
      'resumen', 'productos-reventa', 'productos-fabricacion', 'ia',
    ]);
    const intentoApi = await pagina.request.put(`/api/v1/libros/${libroId}/menu`, {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { items_ocultos: [] },
    });
    expect(intentoApi.status()).toBe(403);
    const intentoApp = await pagina.request.post('/app/operaciones/guardar_menu_empresa', {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { libro_id: libroId, items_ocultos: [] },
    });
    expect(intentoApp.status()).toBe(403);
  } finally {
    await contexto.close();
  }
});

test('M4 (#245) · al pasar a una empresa donde no es dueño sale de Personalizar menú sin error', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const profesional = await cuentaInventada('Persona Propia');
  await entrarConUsuario(page, profesional);
  const propio = await configurarNegocio(page, 'Café Propio', 'gastronomia');

  const contextoAjeno = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  let ajeno: { sujeto_id: string; libro_id: string };
  try {
    const paginaAjena = await contextoAjeno.newPage();
    const titularAjeno = await cuentaInventada('Titular Ajeno');
    await entrarConUsuario(paginaAjena, titularAjeno);
    ajeno = await configurarNegocio(paginaAjena, 'Panadería Ajena', 'comercio', profesional.email);
    await aceptarInvitacion(page, ajeno.sujeto_id);
  } finally {
    await contextoAjeno.close();
  }

  await page.goto(`/configuracion/personalizar-menu?libro=${propio.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Café Propio, empresa activa', exact: true }).click();
  const opcionAjena = page.getByRole('link', { name: 'Panadería Ajena, Comercio', exact: true });
  await expect(opcionAjena).toBeVisible();
  await opcionAjena.click();
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:3000/\\?sujeto=${ajeno.sujeto_id}$`));
  await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toHaveCount(0);
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Panadería Ajena');
  await expect(page.locator('.error')).toHaveCount(0);

  await page.goto(`/configuracion/personalizar-menu?libro=${ajeno.libro_id}`);
  await expect(page).toHaveURL(new RegExp(`^http://127\\.0\\.0\\.1:3000/\\?sujeto=${ajeno.sujeto_id}$`));
  await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toHaveCount(0);
});

test('M4 (#245) · claro y oscuro a 1440 y 375, con avisos y capturas de cada estado', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { libro_id: libroId } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Personalizar menú' })).toBeVisible();

  const ponerTema = async (tema: 'light' | 'dark') => {
    if ((await page.locator('html').getAttribute('data-theme')) === tema) return;
    await page.getByRole('button', { name: tema === 'dark' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
  };

  await page.getByRole('button', { name: 'Ocultar El resumen con los movimientos posibles' }).click();
  await expect(page.getByRole('status')).toContainText('oculto en el menú');

  for (const { ancho, alto } of [{ ancho: 1440, alto: 900 }, { ancho: 375, alto: 812 }]) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
    await expect(page.getByRole('heading', { name: 'Personalizar menú' })).toBeVisible();
    await ponerTema('light');
    for (const tema of ['light', 'dark'] as const) {
      await ponerTema(tema);
      await sinDesborde(page, ancho);
      await page.screenshot({ path: info.outputPath(`personalizar-menu-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
      if (ancho === 1440 && tema === 'light') {
        await page.getByRole('button', { name: 'Ocultar Cajas' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await sinDesborde(page, ancho);
        await page.screenshot({ path: info.outputPath('aviso-saldo-1440-light.png'), animations: 'disabled' });
        await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();
      }
      if (ancho === 375 && tema === 'dark') {
        await page.getByRole('button', { name: 'Ocultar Cajas' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await sinDesborde(page, ancho);
        await page.screenshot({ path: info.outputPath('aviso-saldo-375-dark.png'), animations: 'disabled' });
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.screenshot({ path: info.outputPath('aviso-movimientos-375-dark.png'), animations: 'disabled' });
        await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();
      }
    }
    await ponerTema('light');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await ponerTema('dark');
  await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({ path: info.outputPath('aviso-movimientos-1440-dark.png'), animations: 'disabled' });
  await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();
  await ponerTema('light');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await page.getByRole('button', { name: 'Ocultar Cajas' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({ path: info.outputPath('aviso-saldo-375-light.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
});
