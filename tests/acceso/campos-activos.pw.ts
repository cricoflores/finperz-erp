// #208: lo que se escribe antes de que la pantalla termine de cargar no se pierde.
// La activación se demora reteniendo los scripts de la app. Datos inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

async function abrirSinActivar(page: Page, ruta: string) {
  let activar!: () => void;
  const permiso = new Promise<void>((resolver) => { activar = resolver; });
  await page.route('**/_next/static/**/*.js*', async (pedido) => { await permiso; await pedido.continue(); });
  await page.goto(ruta, { waitUntil: 'commit' });
  return activar;
}

const activado = (campo: Locator) => expect.poll(() => campo.evaluate((elemento) =>
  Object.keys(elemento).some((clave) => clave.startsWith('__reactProps'))), 'React toma el campo.').toBe(true);

// Caja, opacidad y colores de cada control. Una opción o casilla no pinta con `color`.
const aspecto = (formulario: Locator) => formulario.evaluate((elemento) =>
  [...elemento.querySelectorAll<HTMLElement>('input:not([type=hidden]), select, textarea, button')].map((control) => {
    const { x, y, width, height } = control.getBoundingClientRect();
    const { opacity, color, backgroundColor, borderColor } = getComputedStyle(control);
    const pintura = control.matches('[type=radio], [type=checkbox]') ? {} : { color, backgroundColor, borderColor };
    return { x, y: y + scrollY, width, height, opacity, ...pintura };
  }));

// Sin la protección, lo escrito queda a la vista pero la app lo cree vacío: se borra al tocar otro campo.
async function noPierdeLoEscrito(page: Page, ruta: string, etiqueta: string, texto: string, tocarOtro: () => Promise<unknown>) {
  const activar = await abrirSinActivar(page, ruta);
  const campo = page.getByLabel(etiqueta, { exact: true });
  await expect(campo).toBeVisible();
  const formulario = page.locator('form').filter({ has: campo });
  await page.evaluate(() => document.fonts.ready);
  const aspectoEnEspera = await aspecto(formulario);
  await campo.click({ force: true });
  await page.keyboard.type(texto);
  const escrito = await campo.inputValue();

  activar();
  await activado(campo);
  await expect(campo).toBeEnabled();
  await page.mouse.move(0, 0);
  await campo.blur();
  await expect.poll(() => aspecto(formulario), `${ruta}: activar no mueve ni cambia los controles.`).toEqual(aspectoEnEspera);
  await tocarOtro();
  expect(await campo.inputValue(), `${ruta}: lo escrito antes de activarse no se borra.`).toBe(escrito);
  expect(escrito, `${ruta}: el campo no acepta texto hasta estar activo.`).toBe('');

  await campo.fill(texto);
  await expect(campo).toHaveValue(texto);
  await page.unrouteAll({ behavior: 'wait' });
}

test('208 · Vos, Nueva cuenta y Arqueo no pierden lo escrito antes de activarse', async ({ page }) => {
  test.setTimeout(90_000);
  await completarIngreso(page);
  const autorizacion = 'Bearer ' + await tokenDePrueba(page);
  const operar = async (operacion: string, data: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { Authorization: autorizacion, 'Idempotency-Key': randomUUID() }, data,
    });
    expect(respuesta.status(), operacion).toBe(200);
    return respuesta.json();
  };

  await noPierdeLoEscrito(page, '/empezar/vos', 'Nombre', 'Luisa',
    () => page.getByRole('radio', { name: /^No, por ahora/ }).check());

  await operar('responder_vos', { nombre: 'Luisa', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id, libro_id } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await noPierdeLoEscrito(page, `/configuracion/cuentas/nueva?libro=${libro_id}`, 'Nombre', 'Banco Norte',
    () => page.getByLabel('Moneda', { exact: true }).selectOption('USD'));

  await operar('guardar_estructura', { sujeto_id, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await operar('guardar_mapa_cobro', { libro_id });
  await operar('guardar_stock_inicial', { libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10500000' }],
  });
  await noPierdeLoEscrito(page, `/arqueo?libro=${libro_id}&mes=2026-11`, 'Efectivo contado ($)', '104500,00',
    () => page.getByLabel('Fecha', { exact: true }).fill('2026-11-02'));
});

test('208 · Entrar y el segundo factor aceptan autocompletado y pegado antes de activarse, y lo conservan', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let activar = await abrirSinActivar(page, '/entrar');
  const email = page.getByLabel('Email');
  await expect(email).toBeVisible();
  await expect(email).toBeEnabled();
  await email.fill('luisa@example.com');
  await page.getByLabel('Contraseña').fill('clave-inventada');
  activar();
  await activado(email);
  await expect(email).toHaveValue('luisa@example.com');
  await expect(page.getByLabel('Contraseña')).toHaveValue('clave-inventada');
  await page.unrouteAll({ behavior: 'wait' });

  // Con el autenticador ya configurado, un ingreso nuevo pide el código desde el servidor.
  const { email: correo, contrasena } = await completarIngreso(page);
  await context.clearCookies();
  await page.goto('/entrar');
  await page.getByLabel('Email').fill(correo);
  await page.getByLabel('Contraseña').fill(contrasena);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Verificá el acceso.' })).toBeVisible();
  activar = await abrirSinActivar(page, page.url());
  const codigo = page.getByLabel('Código del autenticador');
  await expect(codigo).toBeVisible();
  await expect(codigo).toBeEnabled();
  await page.evaluate(() => navigator.clipboard.writeText('123456'));
  await codigo.click();
  await expect(codigo).toBeFocused();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(codigo).toHaveValue('123456');
  activar();
  await activado(codigo);
  await expect(codigo).toHaveValue('123456');
  await page.unrouteAll({ behavior: 'wait' });
});
