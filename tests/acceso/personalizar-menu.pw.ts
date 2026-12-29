// M4 (#245): «Personalizar menú» y menú filtrado. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, ingresar, tokenDePrueba } from './ayudas';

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
  const ventasId = cuentas.find((cuenta) => cuenta.codigo === '4.1.01')!.id;
  return { ...negocio, token, autorizacion, operar, cajaId, billeteraId, ventasId };
}

async function crearDosNegociosPropios(page: Page) {
  await completarIngreso(page, 'Titular Ejemplo');
  const operar = operador(page);
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const alfa = await operar('responder_negocio', {
    nombre: 'Café Alfa', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: alfa.sujeto_id, estructura,
    empresas: { primera: 0, negocios: [{ nombre: 'Café Alfa' }, { nombre: 'Panadería Beta' }] },
  });
  const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(page) };
  const lista = await page.request.get('/api/v1/sujetos', { headers: cabecera });
  expect(lista.status()).toBe(200);
  const sujetos = await lista.json() as { id: string; nombre: string }[];
  const sujetoBeta = sujetos.find((sujeto) => sujeto.nombre === 'Panadería Beta');
  expect(sujetoBeta, 'El segundo negocio propio existe.').toBeDefined();
  const detalle = await page.request.get(`/api/v1/sujetos/${sujetoBeta!.id}`, { headers: cabecera });
  expect(detalle.status()).toBe(200);
  const libroBeta = (await detalle.json() as { libros: { id: string }[] }).libros[0].id;
  const beta = { sujeto_id: sujetoBeta!.id, libro_id: libroBeta };
  await operar('responder_negocio', {
    sujeto_id: beta.sujeto_id, lleva_negocio: true, tipo_negocio: 'comercio', nombre: 'Panadería Beta',
    forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operar('guardar_estructura', { sujeto_id: beta.sujeto_id, estructura });
  for (const libroId of [alfa.libro_id, beta.libro_id]) {
    await operar('guardar_mapa_cobro', { libro_id: libroId });
    await operar('guardar_stock_inicial', { libro_id: libroId, modo: 'despues' });
    await operar('abrir_libro', {
      libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: '10000000' }],
    });
  }
  return { alfa, beta };
}

async function leerOcultos(page: Page, libroId: string, token: string) {
  const respuesta = await page.request.get(`/api/v1/libros/${libroId}/menu`, {
    headers: { Authorization: 'Bearer ' + token },
  });
  expect(respuesta.status()).toBe(200);
  return (await respuesta.json() as { items_ocultos: string[] }).items_ocultos;
}

function accionGuardarMenu() {
  const manifiesto = JSON.parse(readFileSync('apps/web/.next/server/server-reference-manifest.json', 'utf8')) as {
    node: Record<string, { filename: string; exportedName: string }>;
  };
  const entrada = Object.entries(manifiesto.node).find(([, accion]) => (
    accion.filename.endsWith('configuracion/personalizar-menu/acciones.ts')
    && accion.exportedName === 'guardarMenuPersonalizado'
  ));
  expect(entrada, 'La acción de guardar está registrada en el servidor.').toBeDefined();
  return entrada![0];
}

async function llamarGuardarDirecto(page: Page, accionId: string, libroId: string, itemsOcultos: string[]) {
  return page.request.post(`/configuracion/personalizar-menu?libro=${libroId}`, {
    headers: {
      'Next-Action': accionId,
      Accept: 'text/x-component',
      'Content-Type': 'text/plain;charset=UTF-8',
    },
    data: JSON.stringify([libroId, itemsOcultos]),
  });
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
  await expect(page.locator('[data-item]')).toHaveCount(24);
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
  await expect(dialogo).toContainText('Saldo actual · 2 movimientos.');
  await expect(dialogo).not.toContainText(/moneda base|en el libro/i);
  await expect(dialogo).not.toContainText('Saldo actual a pagar');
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
  await expect(page.getByRole('dialog')).toContainText('Saldo actual a pagar · 1 movimiento.');
  await expect(page.getByRole('dialog')).not.toContainText(/moneda base|en el libro/i);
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
  await expect(menu.getByText('Todavía sin conexiones automáticas · próximamente', { exact: true })).toHaveCount(0);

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

  const abrirAvisoConTeclado = async (nombre: string) => {
    await page.getByRole('button', { name: nombre }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' })).toBeFocused();
  };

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
        await abrirAvisoConTeclado('Ocultar Cajas');
        await sinDesborde(page, ancho);
        await page.screenshot({ path: info.outputPath('aviso-saldo-1440-light.png'), animations: 'disabled' });
        await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();
      }
      if (ancho === 375 && tema === 'dark') {
        await abrirAvisoConTeclado('Ocultar Cajas');
        await sinDesborde(page, ancho);
        await page.screenshot({ path: info.outputPath('aviso-saldo-375-dark.png'), animations: 'disabled' });
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await abrirAvisoConTeclado('Ocultar Arqueos de caja');
        await page.screenshot({ path: info.outputPath('aviso-movimientos-375-dark.png'), animations: 'disabled' });
        await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();
      }
    }
    await ponerTema('light');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await ponerTema('dark');
  await abrirAvisoConTeclado('Ocultar Arqueos de caja');
  await page.screenshot({ path: info.outputPath('aviso-movimientos-1440-dark.png'), animations: 'disabled' });
  await page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' }).click();
  await ponerTema('light');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await abrirAvisoConTeclado('Ocultar Cajas');
  await page.screenshot({ path: info.outputPath('aviso-saldo-375-light.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await ponerTema('dark');
  let fallo = true;
  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (fallo && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      fallo = false;
      await ruta.abort();
      return;
    }
    await ruta.continue();
  });
  await abrirAvisoConTeclado('Ocultar Arqueos de caja');
  await page.getByRole('dialog').getByRole('button', { name: 'Ocultar igual' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').locator('.error[role="alert"]')).toContainText('No pudimos guardar el menú');
  await page.screenshot({ path: info.outputPath('aviso-error-375-dark.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.unroute('**/configuracion/personalizar-menu**');

  const capturarErrorDeFila = async (archivo: string, clave: string, arriba: boolean, tema: 'light' | 'dark') => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
    await page.waitForLoadState('networkidle');
    await ponerTema(tema);
    await page.evaluate(({ clave, arriba }) => {
      const boton = document.querySelector<HTMLElement>(`[data-item="${clave}"]`)!;
      if (arriba) {
        const y = boton.getBoundingClientRect().top + window.scrollY;
        window.scrollTo(0, y - 24);
      } else {
        window.scrollTo(0, document.body.scrollHeight);
      }
    }, { clave, arriba });
    let fallarCaptura = true;
    await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
      if (fallarCaptura && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
        fallarCaptura = false;
        await ruta.abort();
        return;
      }
      await ruta.continue();
    });
    const boton = page.locator(`[data-item="${clave}"]`);
    await expect(boton).toBeVisible();
    await boton.focus();
    await expect(boton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.personalizar-menu > .error[role="alert"]')).toContainText('No pudimos guardar el menú');
    await expect(boton).toBeFocused();
    await page.screenshot({ path: info.outputPath(archivo), animations: 'disabled' });
    await page.unroute('**/configuracion/personalizar-menu**');
  };
  for (const tema of ['light', 'dark'] as const) {
    await capturarErrorDeFila(`error-fila-arriba-375-${tema}.png`, 'productos-reventa', true, tema);
    await capturarErrorDeFila(`error-fila-abajo-375-${tema}.png`, 'ia', false, tema);
  }
});

test('M4 (#245) · dos empresas propias: la lista sigue a cada una y no pisa los ocultos de la otra', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { alfa, beta } = await crearDosNegociosPropios(page);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });

  await page.goto(`/configuracion/personalizar-menu?libro=${alfa.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ocultar El resumen con los movimientos posibles' }).click();
  await expect(page.getByRole('status')).toContainText('oculto en el menú');
  await expect(page.locator('[data-item="resumen"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'si');
  await expect(menu.getByRole('link', { name: /Personalizar menú/ })).toContainText('1 oculto');

  await page.getByRole('button', { name: 'Café Alfa, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: 'Panadería Beta, Comercio', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/configuracion/personalizar-menu\\?libro=${beta.libro_id}`));
  await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();
  await expect(page.locator('.contenido .etiqueta').first()).toContainText('Panadería Beta');
  await expect(page.locator('[data-item="resumen"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'no');
  await expect(page.locator('[data-oculto="si"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Ocultar Inteligencia artificial' }).click();
  await expect(page.getByRole('status')).toContainText('Inteligencia artificial: oculto en el menú');
  const token = await tokenDePrueba(page);
  expect(await leerOcultos(page, beta.libro_id, token)).toEqual(['ia']);
  expect(await leerOcultos(page, alfa.libro_id, token)).toEqual(['resumen']);
});

test('M4 (#245) · doble clic guarda una sola vez, «Ocultar igual» espera y el cerrojo se libera aunque falle', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();

  let guardados = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.headers()['next-action']) guardados++;
  });

  const ocultarResumen = page.getByRole('button', { name: 'Ocultar El resumen con los movimientos posibles' });
  await ocultarResumen.evaluate((boton: HTMLButtonElement) => { boton.click(); boton.click(); });
  await expect(page.getByRole('status')).toContainText('El resumen con los movimientos posibles: oculto en el menú');
  await expect(page.locator('[data-item="resumen"]')).toHaveText('Mostrar');
  await expect(page.getByRole('button', { name: 'Mostrar El resumen con los movimientos posibles' })).toBeEnabled();
  await page.waitForTimeout(300);
  expect(guardados, 'Dos clics seguidos hacen un solo guardado.').toBe(1);

  await page.getByRole('button', { name: 'Ocultar De reventa' }).click();
  await expect(page.getByRole('status')).toContainText('De reventa: oculto en el menú');
  await expect(page.locator('[data-item="productos-reventa"]')).toHaveText('Mostrar');
  const token = await tokenDePrueba(page);
  expect(await leerOcultos(page, libroId, token)).toEqual(['resumen', 'productos-reventa']);

  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      await new Promise((listo) => setTimeout(listo, 400));
    }
    await ruta.continue();
  });
  await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  const ocultarIgual = dialogo.getByRole('button', { name: 'Ocultar igual' });
  await ocultarIgual.click();
  await expect(dialogo).toBeVisible();
  await expect(ocultarIgual).toBeDisabled();
  await expect(dialogo).toHaveCount(0);
  await expect(page.locator('[data-item="arqueo"]')).toHaveText('Mostrar');
  await page.unroute('**/configuracion/personalizar-menu**');

  let fallar = true;
  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (fallar && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      fallar = false;
      await ruta.abort();
      return;
    }
    await ruta.continue();
  });
  await page.getByRole('button', { name: 'Ocultar De fabricación propia' }).click();
  await expect(page.locator('.error')).toContainText('No pudimos guardar el menú');
  await expect(page.locator('[data-item="productos-fabricacion"]')).toHaveText('Ocultar');
  await page.getByRole('button', { name: 'Ocultar De fabricación propia' }).click();
  await expect(page.locator('[data-item="productos-fabricacion"]')).toHaveText('Mostrar');
  await page.unroute('**/configuracion/personalizar-menu**');
});

test('M4 (#245) · avisos: «Saldo actual», «Saldo actual a pagar» y singular/plural de arqueos y propuestas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId, operar, cajaId, ventasId, token } = await prepararNegocio(page);
  await operar('registrar_arqueo_caja', {
    libro_id: libroId, fecha: '2026-11-22', saldo_contado_centavos: '10500000', motivo: 'Segundo cuadre inventado',
  });
  const usuarioId = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub as string;
  const agregarPropuesta = async (linea: number) => {
    await conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        const [importacion] = await tx<{ id: string }[]>`
          insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas,
            importado_por, actor_tipo, canal)
          values (${libroId}, 'fudo_gastos', ${randomUUID().replaceAll('-', '').repeat(2)}, 'gastos-fudo.xlsx',
            ${cajaId}, 1, ${usuarioId}, 'persona', 'app')
          returning id`;
        await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id)
          values (${libroId}, ${importacion.id}, 2, '2026-11-04', ${'Gasto Fudo inventado ' + linea},
            'salida', 100, ${cajaId}, ${ventasId})`;
      });
    });
  };
  await agregarPropuesta(2);

  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await page.getByRole('button', { name: 'Ocultar Cajas' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toContainText('Saldo actual · 2 movimientos.');
  await expect(dialogo).not.toContainText(/moneda base|en el libro|Saldo actual a pagar/i);
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);

  await page.getByRole('button', { name: 'Ocultar Plataformas de cobro' }).click();
  await expect(page.getByRole('dialog')).toContainText('Saldo actual a pagar · 1 movimiento.');
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);

  await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
  await expect(page.getByRole('dialog')).toContainText('2 arqueos registrados.');
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);

  await page.getByRole('button', { name: 'Ocultar Fudo' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Fudo tiene movimientos' })).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('1 propuesta registrada.');
  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);

  await agregarPropuesta(3);
  await page.reload();
  await page.getByRole('button', { name: 'Ocultar Fudo' }).click();
  await expect(page.getByRole('dialog')).toContainText('2 propuestas registradas.');
  await page.keyboard.press('Escape');
});

test('#305 · empresa que ya tenía Plan de cuentas oculto lo vuelve a ver y puede guardar el menú', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId } = await prepararNegocio(page);
  const token = await tokenDePrueba(page);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  const guardar = await page.request.put(`/api/v1/libros/${libroId}/menu`, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: { items_ocultos: ['ia'] },
  });
  expect(guardar.status()).toBe(200);
  await conPostgres(async (bd) => {
    await bd`alter table public.menu_empresa drop constraint menu_empresa_items_validos`;
    await bd`update public.menu_empresa set items_ocultos = array['plan-cuentas', 'ia'] where libro_id = ${libroId}`;
  });
  try {
    await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
    await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();
    await expect(page.locator('[data-item="plan-cuentas"]')).toHaveCount(0);
    await expect(page.locator('.personalizar-menu').getByText('Plan de cuentas', { exact: true })).toHaveCount(0);
    const configuracion = menu.locator('section').filter({ has: page.getByRole('heading', { name: 'CONFIGURACIÓN' }) });
    await expect(configuracion.getByRole('link', { name: 'Plan de cuentas', exact: true })).toBeVisible();
    await expect(configuracion.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Ocultar igual' }).click();
    await expect(page.getByRole('status')).toContainText('Arqueos de caja: oculto en el menú');
    expect(await leerOcultos(page, libroId, token)).toEqual(['ia', 'arqueo']);
  } finally {
    await conPostgres(async (bd) => {
      await bd`update public.menu_empresa set items_ocultos = array_remove(items_ocultos, 'plan-cuentas') where libro_id = ${libroId}`;
      await bd`alter table public.menu_empresa add constraint menu_empresa_items_validos check (finperz_privado.items_menu_validos(items_ocultos))`;
    });
  }
  const configuracion = menu.locator('section').filter({ has: page.getByRole('heading', { name: 'CONFIGURACIÓN' }) });
  await expect(configuracion.getByRole('link', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);
});

test('#305 · la acción de guardar solo descarta plan-cuentas y rechaza claves desconocidas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  const accion = accionGuardarMenu();
  const token = await tokenDePrueba(page);
  const vieja = await llamarGuardarDirecto(page, accion, libroId, ['plan-cuentas', 'ia']);
  expect(vieja.status()).toBe(200);
  expect(await vieja.text()).toContain('"ok":true');
  expect(await leerOcultos(page, libroId, token)).toEqual(['ia']);
  const invalida = await llamarGuardarDirecto(page, accion, libroId, ['no-existe']);
  expect(invalida.status()).toBe(200);
  expect(await invalida.text()).toContain('"ok":false');
  expect(await invalida.text()).toContain('no existe en el catálogo del menú');
  expect(await leerOcultos(page, libroId, token)).toEqual(['ia']);
});

test('M4 (#245) · acción de guardar directa: otro rol y sesión sin segundo factor se rechazan sin cambios', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const titular = await cuentaInventada('Titular Ejemplo');
  await entrarConUsuario(page, titular);
  const profesional = await cuentaInventada('Beto Ejemplo');
  const { sujeto_id: sujetoId, libro_id: libroId } = await configurarNegocio(page, 'Café Ejemplo', 'gastronomia', profesional.email);

  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await page.getByRole('button', { name: 'Ocultar El resumen con los movimientos posibles' }).click();
  await expect(page.getByRole('status')).toContainText('oculto en el menú');
  const accion = accionGuardarMenu();
  const tokenDueno = await tokenDePrueba(page);
  expect(await leerOcultos(page, libroId, tokenDueno)).toEqual(['resumen']);

  // La llamada directa con el dueño (aal2) funciona: el intento de abajo sí prueba el rechazo.
  const directaDueno = await llamarGuardarDirecto(page, accion, libroId, ['resumen']);
  expect(directaDueno.status()).toBe(200);
  expect(await directaDueno.text()).toContain('"ok":true');

  const contextoMiembro = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const pagina = await contextoMiembro.newPage();
    await entrarConUsuario(pagina, profesional);
    await aceptarInvitacion(pagina, sujetoId);
    const intentoMiembro = await llamarGuardarDirecto(pagina, accion, libroId, ['ia']);
    expect(intentoMiembro.status()).toBe(200);
    expect(await intentoMiembro.text()).toContain('"ok":false');
    expect(await leerOcultos(pagina, libroId, await tokenDePrueba(pagina))).toEqual(['resumen']);
  } finally {
    await contextoMiembro.close();
  }

  const contextoPrimerFactor = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const pagina = await contextoPrimerFactor.newPage();
    await pagina.goto('/entrar');
    await ingresar(pagina, titular.email, titular.contrasena);
    await expect(pagina).toHaveURL(/\/segundo-factor$/);
    const intentoSinSegundoFactor = await llamarGuardarDirecto(pagina, accion, libroId, ['ia']);
    expect(intentoSinSegundoFactor.status()).toBe(200);
    expect(await intentoSinSegundoFactor.text()).toContain('"ok":false');
    expect(await leerOcultos(pagina, libroId, tokenDueno)).toEqual(['resumen']);
  } finally {
    await contextoPrimerFactor.close();
  }
});


test('M4 (#245) · Escape y «Dejarlo visible» no cierran el aviso mientras guarda y el foco no cae al cuerpo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { libro_id: libroId } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
  const dialogo = page.getByRole('dialog');
  await expect(dialogo).toBeVisible();
  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      await new Promise((listo) => setTimeout(listo, 600));
    }
    await ruta.continue();
  });
  const ocultarIgual = dialogo.getByRole('button', { name: 'Ocultar igual' });
  await ocultarIgual.click();
  await expect(ocultarIgual).toBeDisabled();
  await expect(dialogo.getByRole('button', { name: 'Dejarlo visible' })).toBeDisabled();
  await expect.poll(() => page.evaluate(() => {
    const activo = document.activeElement;
    const abierto = document.querySelector('dialog');
    return Boolean(activo && activo !== document.body && abierto?.contains(activo));
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByRole('button', { name: 'Dejarlo visible' })).toBeDisabled();
  await expect(dialogo).toHaveCount(0, { timeout: 5000 });
  await expect(page.locator('[data-item="arqueo"]')).toHaveText('Mostrar');
  await expect(page.getByRole('button', { name: 'Mostrar Arqueos de caja' })).toBeFocused();
  await page.unroute('**/configuracion/personalizar-menu**');
});

test('M4 (#245) · si falla «Ocultar igual» el aviso queda abierto con el error y se puede cancelar o reintentar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { libro_id: libroId, token } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  const abrir = async () => {
    await page.getByRole('button', { name: 'Ocultar Arqueos de caja' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  };
  await abrir();
  let fallos = 2;
  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (fallos > 0 && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      fallos--;
      await ruta.abort();
      return;
    }
    await ruta.continue();
  });
  const dialogo = page.getByRole('dialog');
  await dialogo.getByRole('button', { name: 'Ocultar igual' }).click();
  await expect(dialogo).toBeVisible();
  await expect(dialogo.locator('.error[role="alert"]')).toContainText('No pudimos guardar el menú. Probá de nuevo.');
  await expect(page.locator('.error[role="alert"]')).toHaveCount(1);
  await expect(page.locator('.personalizar-menu > .error')).toHaveCount(0);
  await expect(page.locator('[data-item="arqueo"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'no');
  await expect(dialogo.getByRole('button', { name: 'Dejarlo visible' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialogo).toHaveCount(0);
  await expect(page.locator('.error[role="alert"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ocultar Arqueos de caja' })).toBeFocused();

  await abrir();
  await page.getByRole('dialog').getByRole('button', { name: 'Ocultar igual' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').locator('.error[role="alert"]')).toContainText('No pudimos guardar el menú');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Dejarlo visible' })).toBeFocused();
  await page.getByRole('dialog').getByRole('button', { name: 'Ocultar igual' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Arqueos de caja: oculto en el menú');
  await expect(page.locator('[data-item="arqueo"]')).toHaveText('Mostrar');
  await expect(page.getByRole('button', { name: 'Mostrar Arqueos de caja' })).toBeFocused();
  expect(await leerOcultos(page, libroId, token)).toEqual(['arqueo']);
  await page.unroute('**/configuracion/personalizar-menu**');
});

test('M4 (#245) · si falla un guardado sin aviso abajo en la página, el error queda a la vista y el foco en el botón', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { libro_id: libroId, token } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  const boton = page.getByRole('button', { name: 'Ocultar Inteligencia artificial' });
  await boton.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(boton).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
  let fallar = true;
  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (fallar && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      fallar = false;
      await ruta.abort();
      return;
    }
    await ruta.continue();
  });
  await boton.click();
  const error = page.locator('.personalizar-menu > .error[role="alert"]');
  await expect(error).toContainText('No pudimos guardar el menú. Probá de nuevo.');
  await expect(page.locator('.error[role="alert"]')).toHaveCount(1);
  const caja = await error.boundingBox();
  expect(caja, 'El error tiene caja visible.').not.toBeNull();
  expect(caja!.y).toBeGreaterThanOrEqual(0);
  expect(caja!.y + caja!.height).toBeLessThanOrEqual(720);
  await expect(boton).toBeFocused();
  await expect(page.locator('[data-item="ia"]').locator('xpath=..')).toHaveAttribute('data-oculto', 'no');
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  await boton.click();
  await expect(error).toHaveCount(0);
  await expect(page.locator('[data-item="ia"]')).toHaveText('Mostrar');
  await expect(page.getByRole('button', { name: 'Mostrar Inteligencia artificial' })).toBeFocused();
  expect(await leerOcultos(page, libroId, token)).toEqual(['ia']);
  await page.unroute('**/configuracion/personalizar-menu**');
});


test('M4 (#245) · sin refresco de props, un fallo después de un guardado bueno no pierde el oculto ni el siguiente envío', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId, token } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  const enviados: string[][] = [];
  let intento = 0;
  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      intento++;
      enviados.push((JSON.parse(ruta.request().postData() ?? '[]') as [string, string[]])[1]);
      if (intento === 2) {
        await ruta.abort();
        return;
      }
      const respuesta = await ruta.fetch();
      const lineas = (await respuesta.text()).split('\n');
      const indice = lineas.findIndex((linea) => linea.startsWith('0:'));
      const raiz = JSON.parse(lineas[indice].slice(2)) as Record<string, unknown>;
      delete raiz.t;
      lineas[indice] = '0:' + JSON.stringify(raiz);
      await ruta.fulfill({ response: respuesta, body: lineas.join('\n') });
      return;
    }
    if (ruta.request().method() === 'GET' && ruta.request().headers()['rsc']) {
      const respuesta = await ruta.fetch();
      const texto = await respuesta.text();
      const viejo = texto.replace(/("itemsOcultos":)\[[^\]]*\]/g, '$1[]');
      await ruta.fulfill({ response: respuesta, body: viejo });
      return;
    }
    await ruta.continue();
  });
  const resumen = page.locator('[data-item="resumen"]');
  const reventa = page.locator('[data-item="productos-reventa"]');
  await page.getByRole('button', { name: 'Ocultar El resumen con los movimientos posibles' }).click();
  await expect(resumen).toHaveText('Mostrar');
  await expect(resumen.locator('xpath=..')).toHaveAttribute('data-oculto', 'si');

  await page.getByRole('button', { name: 'Ocultar De reventa' }).click();
  await expect(page.locator('.personalizar-menu > .error[role="alert"]')).toContainText('No pudimos guardar el menú');
  await expect(resumen).toHaveText('Mostrar');
  await expect(resumen.locator('xpath=..')).toHaveAttribute('data-oculto', 'si');
  await expect(reventa).toHaveText('Ocultar');

  await page.getByRole('button', { name: 'Ocultar De reventa' }).click();
  await expect(reventa).toHaveText('Mostrar');
  await expect(page.locator('.personalizar-menu > .error')).toHaveCount(0);
  expect(enviados).toEqual([
    ['resumen'], ['resumen', 'productos-reventa'], ['resumen', 'productos-reventa'],
  ]);
  expect(await leerOcultos(page, libroId, token)).toEqual(['resumen', 'productos-reventa']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('M4 (#245) · error en fila cerca del borde superior: el botón enfocado queda entero debajo de la franja', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { libro_id: libroId } = await prepararNegocio(page);
  for (const { ancho, alto } of [{ ancho: 375, alto: 812 }, { ancho: 1280, alto: 720 }]) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
    await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();
    await page.evaluate(() => {
      const boton = document.querySelector<HTMLElement>('[data-item="productos-reventa"]')!;
      const y = boton.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, y - 24);
    });
    const boton = page.locator('[data-item="productos-reventa"]');
    await expect(boton).toBeVisible();
    await expect.poll(async () => (await boton.boundingBox())?.y ?? 999).toBeLessThan(60);
    let fallar = true;
    await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
      if (fallar && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
        fallar = false;
        await ruta.abort();
        return;
      }
      await ruta.continue();
    });
    await page.getByRole('button', { name: 'Ocultar De reventa' }).click();
    await expect(page.locator('.personalizar-menu > .error[role="alert"]')).toContainText('No pudimos guardar el menú');
    await expect(page.getByRole('button', { name: 'Ocultar De reventa' })).toBeFocused();
    const posiciones = await page.evaluate(() => {
      const error = document.querySelector('.personalizar-menu > .error')!.getBoundingClientRect();
      const activo = document.activeElement!.getBoundingClientRect();
      return {
        errorTop: error.top, errorBottom: error.bottom,
        activoTop: activo.top, activoBottom: activo.bottom, alto: window.innerHeight,
      };
    });
    expect(posiciones.errorTop, `${ancho}: franja dentro de pantalla`).toBeGreaterThanOrEqual(0);
    expect(posiciones.errorBottom, `${ancho}: franja dentro de pantalla`).toBeLessThanOrEqual(posiciones.alto);
    expect(posiciones.activoTop, `${ancho}: botón debajo de la franja`).toBeGreaterThanOrEqual(posiciones.errorBottom);
    expect(posiciones.activoBottom, `${ancho}: botón dentro de pantalla`).toBeLessThanOrEqual(posiciones.alto);
    await page.unroute('**/configuracion/personalizar-menu**');
  }
});

test('M4 (#245) · con el error visible, Shift+Tab hacia arriba no deja ningún botón tapado por la franja', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { libro_id: libroId } = await prepararNegocio(page);
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  const boton = page.getByRole('button', { name: 'Ocultar Inteligencia artificial' });
  await boton.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  let fallar = true;
  await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
    if (fallar && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
      fallar = false;
      await ruta.abort();
      return;
    }
    await ruta.continue();
  });
  await boton.click();
  const franja = page.locator('.personalizar-menu > .error[role="alert"]');
  await expect(franja).toContainText('No pudimos guardar el menú');
  await expect(boton).toBeFocused();
  const enPantalla = async () => page.evaluate(() => {
    const error = document.querySelector('.personalizar-menu > .error')?.getBoundingClientRect();
    const activo = document.activeElement;
    if (!error) return { hayError: false, errorTop: 0, errorBottom: 0, alto: 0, tag: '', dentro: false, activoTop: 0, activoBottom: 0 };
    const caja = activo?.getBoundingClientRect();
    return {
      hayError: true,
      errorTop: error.top, errorBottom: error.bottom, alto: window.innerHeight,
      tag: activo?.tagName, dentro: Boolean(activo?.closest('.personalizar-menu')),
      activoTop: caja?.top, activoBottom: caja?.bottom,
    };
  });
  const inicial = await enPantalla();
  expect(inicial.hayError).toBe(true);
  expect(inicial.errorTop).toBeGreaterThanOrEqual(0);
  expect(inicial.errorBottom).toBeLessThanOrEqual(inicial.alto);
  expect(inicial.activoTop!, 'Fila de abajo: botón debajo de la franja').toBeGreaterThanOrEqual(inicial.errorBottom!);
  expect(inicial.activoBottom!, 'Fila de abajo: botón dentro de pantalla').toBeLessThanOrEqual(inicial.alto);

  let revisados = 0;
  for (let paso = 0; paso < 12; paso++) {
    await page.keyboard.press('Shift+Tab');
    const estado = await enPantalla();
    expect(estado.hayError).toBe(true);
    expect(estado.errorTop).toBeGreaterThanOrEqual(0);
    expect(estado.errorBottom).toBeLessThanOrEqual(estado.alto);
    if (!estado.dentro || estado.tag !== 'BUTTON') break;
    revisados++;
    expect(estado.activoTop!, `Paso ${paso + 1}: botón tapado por la franja`).toBeGreaterThanOrEqual(estado.errorBottom!);
    expect(estado.activoBottom!, `Paso ${paso + 1}: botón fuera de pantalla`).toBeLessThanOrEqual(estado.alto);
  }
  expect(revisados).toBeGreaterThanOrEqual(3);
  await page.unroute('**/configuracion/personalizar-menu**');
});

test('M4 (#245) · con el error visible, clic en texto de fila o espacio vacío de tarjeta no mueve el desplazamiento', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { libro_id: libroId } = await prepararNegocio(page);
  for (const { ancho, alto } of [{ ancho: 375, alto: 812 }, { ancho: 1280, alto: 720 }]) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
    await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const botonIa = page.locator('[data-item="ia"]');
    await expect(botonIa).toBeVisible();
    let fallar = true;
    await page.route('**/configuracion/personalizar-menu**', async (ruta) => {
      if (fallar && ruta.request().method() === 'POST' && ruta.request().headers()['next-action']) {
        fallar = false;
        await ruta.abort();
        return;
      }
      await ruta.continue();
    });
    await botonIa.click();
    await expect(page.locator('.personalizar-menu > .error[role="alert"]')).toContainText('No pudimos guardar el menú');
    await expect(botonIa).toBeFocused();
    const scrollY = () => page.evaluate(() => window.scrollY);
    const base = await scrollY();
    expect(base, `${ancho}: página desplazada con el error visible`).toBeGreaterThan(500);

    await botonIa.focus();
    await botonIa.locator('xpath=..').locator('.que > span').first().click();
    const trasTexto = await scrollY();
    expect(Math.abs(trasTexto - base), `${ancho}: clic en texto no mueve el scroll`).toBeLessThanOrEqual(1);
    await expect(page.locator('.personalizar-menu > .error[role="alert"]')).toBeVisible();

    await botonIa.focus();
    const tarjeta = page.locator('.personalizar-menu .tarjeta').filter({ hasText: 'Inteligencia artificial' });
    const caja = await tarjeta.boundingBox();
    expect(caja, `${ancho}: tarjeta visible`).not.toBeNull();
    const x = Math.max(1, caja!.x + 8);
    const y = Math.min(alto - 1, Math.max(1, caja!.y + caja!.height - 8));
    await page.mouse.click(x, y);
    const trasTarjeta = await scrollY();
    expect(Math.abs(trasTarjeta - base), `${ancho}: clic en espacio vacío de tarjeta no mueve el scroll`).toBeLessThanOrEqual(1);
    await expect(page.locator('.personalizar-menu > .error[role="alert"]')).toBeVisible();
    await page.unroute('**/configuracion/personalizar-menu**');
  }
});
