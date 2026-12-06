import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  completarIngreso, cuentaInventada, escanearQr, ingresar, nombre, responderCuestionarioSinNegocio, tokenDePrueba, verificar,
} from './ayudas';
import { authLocal, clavePublica } from './entorno';

const encabezadoDeIngreso = 'Entrá a tu cuenta.';
const mensajeDeIngreso = 'El email o la contraseña no son correctos. Revisalos y probá de nuevo.';

test('1 · La contraseña sola no deja entrar ni consultar un libro', async ({ page, request }) => {
  const usuario = await cuentaInventada();
  await page.goto('/entrar');
  await ingresar(page, usuario.email, usuario.contrasena);
  await expect(page.getByRole('heading', { name: 'Configurá tu autenticador.' }),
    'La contraseña sola debe llevar al segundo factor.').toBeVisible();
  await expect(page).toHaveURL('/segundo-factor');

  const token = await tokenDePrueba(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: encabezadoDeIngreso })).toBeVisible();
  await expect(page.getByText('Guardamos tus respuestas.')).toHaveCount(0);

  const contabilidad = await request.get('/api/v1/libros/' + randomUUID() + '/asientos', {
    headers: { Authorization: 'Bearer ' + token },
  });
  expect(contabilidad.status()).toBe(403);
  expect(await contabilidad.json()).toEqual({ error: 'Verificá el segundo factor para continuar.' });
});

test('2 · Escanea el QR real, rechaza un código inválido y entra con TOTP', async ({ page }) => {
  const usuario = await cuentaInventada();
  await page.goto('/entrar');
  await ingresar(page, usuario.email, usuario.contrasena);
  const generador = await escanearQr(page);
  const ahora = Date.now();
  const posibles = [-30_000, 0, 30_000].map((diferencia) => generador.generate({ timestamp: ahora + diferencia }));
  const incorrecto = ['000000', '000001', '000002', '000003'].find((opcion) => !posibles.includes(opcion))!;
  await page.getByLabel('Código del autenticador').fill(incorrecto);
  await page.getByRole('button', { name: 'Verificar código' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('El código no es válido o venció.');
  await verificar(page, generador);
  await responderCuestionarioSinNegocio(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Guardamos tus respuestas.' })).toBeVisible();
});

test('3 · Un email inexistente y una contraseña incorrecta muestran el mismo mensaje', async ({ page }) => {
  const usuario = await cuentaInventada();
  await page.goto('/entrar');
  await ingresar(page, usuario.email, 'una contraseña de prueba equivocada');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(mensajeDeIngreso);
  await page.reload();
  await ingresar(page, 'no-existe-' + randomUUID() + '@example.com', 'una contraseña de prueba equivocada');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(mensajeDeIngreso);
  await expect(page).toHaveURL('/entrar');
});

test('4 · Salir borra la sesión y Atrás no muestra datos de la cuenta', async ({ page }, informacion) => {
  const nombreLargo = 'Luisa de Ejemplo con un nombre largo para probar la bienvenida';
  const usuario = await completarIngreso(page, nombreLargo);
  await responderCuestionarioSinNegocio(page, nombreLargo);
  await page.goto('/');
  const saludo = 'Guardamos tus respuestas.';
  await expect(page.getByRole('heading', { name: saludo })).toBeVisible();
  await expect(page.getByText(nombreLargo).first()).toBeVisible();
  await page.screenshot({ path: informacion.outputPath('bienvenida-nombre-largo.png'), animations: 'disabled' });

  const inicio = await page.goto('/?visita=anterior');
  expect(inicio?.headers()['cache-control']).toContain('no-store');
  const pedidoAjeno = await page.request.post('/acceso/salir', { headers: { Origin: 'http://otro.example.com' } });
  expect(pedidoAjeno.status()).toBe(403);
  const salida = page.waitForResponse((respuesta) => new URL(respuesta.url()).pathname === '/acceso/salir');
  await page.getByRole('button', { name: 'Salir' }).click();
  expect((await salida).status()).toBe(303);
  await expect.poll(async () => (await page.context().cookies()).some(({ name }) => name.startsWith('finperz-sesion')),
    { message: 'Salir borra las cookies de sesión.' }).toBe(false);
  await expect(page.getByRole('heading', { name: encabezadoDeIngreso })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: encabezadoDeIngreso })).toBeVisible();
  await expect(page.getByText(saludo)).toHaveCount(0);

  await ingresar(page, usuario.email, usuario.contrasena);
  await expect(page.getByRole('heading', { name: 'Verificá el acceso.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mostrar código QR' })).toHaveCount(0);
});

test('5 · La clave de asistente no sirve como contraseña ni en el adaptador app', async ({ page, request }) => {
  const credencial = 'fzia_' + randomBytes(32).toString('base64url');
  // Supabase admite el valor como contraseña de esta cuenta inventada. Lo rechaza la app.
  const usuario = await cuentaInventada(nombre, credencial);
  await page.goto('/entrar');
  await ingresar(page, usuario.email, credencial);
  await expect(page.getByRole('main').getByRole('alert'),
    'El formulario rechaza fzia_ como contraseña.').toHaveText(mensajeDeIngreso);
  await expect(page).toHaveURL('/entrar');
  const resultado = await request.post('/app/operaciones/consultar_sujeto', {
    headers: { Authorization: 'Bearer ' + credencial },
    data: { sujeto_id: randomUUID() },
  });
  expect(resultado.status()).toBe(401);
  expect(await resultado.json()).toEqual({ error: 'Esta credencial es solo para el asistente de IA' });
});

test('6 · Los tokens, el tema persistente y el movimiento reducido funcionan en escritorio y celular', async ({ page }, informacion) => {
  await page.goto('/entrar');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(231, 228, 221)');
  await page.screenshot({ path: informacion.outputPath('acceso-escritorio.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(15, 15, 14)');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Cambiar a modo claro' })).toBeVisible();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('.retrato__corte').evaluate((elemento) => getComputedStyle(elemento, '::after').animationName))
    .toBe('none');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: informacion.outputPath('acceso-celular-oscuro.png'), animations: 'disabled', fullPage: true });
});

test('7 · Auth permite aal2 y la API de datos de Supabase no publica el libro', async ({ page, request }) => {
  const pedidosDirectos = new Set<string>();
  page.on('request', (pedido) => {
    const url = new URL(pedido.url());
    if (url.origin === authLocal) pedidosDirectos.add(url.pathname);
  });
  await completarIngreso(page);
  expect([...pedidosDirectos]).toEqual([]);
  const token = await tokenDePrueba(page);
  const [, claims] = token.split('.');
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')).aal).toBe('aal2');
  const datos = await request.get(authLocal + '/rest/v1/', {
    headers: { apikey: clavePublica, Authorization: 'Bearer ' + token },
  });
  expect([404, 502, 503]).toContain(datos.status());
  expect((await datos.text()).includes('asientos')).toBe(false);
});
