import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import jsQR from 'jsqr';
import { Secret, TOTP } from 'otpauth';
import { authLocal, clavePublica, mailpitLocal } from './entorno';

const encabezadoDeIngreso = 'Entrá a tu cuenta.';
const mensajeDeIngreso = 'El email o la contraseña no son correctos. Revisalos y probá de nuevo.';
const nombre = 'Luisa de Ejemplo';

async function cuentaInventada(nombreVisible = nombre, contrasena = randomBytes(24).toString('base64url')) {
  const email = 'acceso-' + randomUUID() + '@example.com';
  const auth = createClient(authLocal, clavePublica, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).auth;
  const alta = await auth.signUp({ email, password: contrasena, options: { data: { nombre: nombreVisible } } });
  if (alta.error) throw new Error('Auth local no creó la cuenta de prueba (' + alta.error.code + ').');

  const buzón = new URL('/view/latest.html', mailpitLocal);
  buzón.searchParams.set('query', 'to:' + email);
  for (let intento = 0; intento < 30; intento++) {
    const correo = await fetch(buzón, { redirect: 'error' });
    if (correo.ok) {
      for (const [, href] of (await correo.text()).matchAll(/href=["']([^"']+)["']/g)) {
        const enlace = new URL(href.replaceAll('&amp;', '&'), authLocal);
        if (enlace.origin === authLocal && enlace.pathname === '/auth/v1/verify') {
          const token_hash = enlace.searchParams.get('token');
          if (!token_hash || enlace.searchParams.get('type') !== 'signup') continue;
          const confirmacion = await auth.verifyOtp({ type: 'signup', token_hash });
          if (confirmacion.error || !confirmacion.data.session) throw new Error('No se confirmó el correo de prueba.');
          return { email, contrasena, primerFactor: confirmacion.data.session.access_token };
        }
      }
    }
    await setTimeout(150);
  }
  throw new Error('Mailpit no recibió el correo de prueba.');
}

async function ingresar(page: Page, email: string, contrasena: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Contraseña').fill(contrasena);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

async function escanearQr(page: Page) {
  await expect(page.getByRole('heading', { name: 'Configurá tu autenticador.' })).toBeVisible();
  await expect(page.getByText(/Google Authenticator, Microsoft Authenticator/)).toBeVisible();
  await page.getByRole('button', { name: 'Mostrar código QR' }).click();
  const qr = page.getByRole('img', { name: /Código QR/ });
  await expect(qr).toBeVisible();
  await expect.poll(() => qr.evaluate((elemento: HTMLImageElement) => elemento.naturalWidth)).toBeGreaterThan(0);
  const imagen = await qr.evaluate((elemento: HTMLImageElement) => {
    const lienzo = document.createElement('canvas');
    const lado = 416;
    lienzo.width = lado;
    lienzo.height = lado;
    const contexto = lienzo.getContext('2d')!;
    contexto.fillStyle = 'white';
    contexto.fillRect(0, 0, lado, lado);
    contexto.drawImage(elemento, 0, 0, lado, lado);
    return { datos: Array.from(contexto.getImageData(0, 0, lado, lado).data), lado };
  });
  const qrLeido = jsQR(Uint8ClampedArray.from(imagen.datos), imagen.lado, imagen.lado);
  if (!qrLeido) throw new Error('El autenticador no pudo escanear el QR.');
  const alta = new URL(qrLeido.data);
  const semilla = alta.searchParams.get('secret');
  if (alta.protocol !== 'otpauth:' || alta.hostname !== 'totp' || !semilla) throw new Error('El QR no es de TOTP.');
  return new TOTP({ secret: Secret.fromBase32(semilla) });
}

async function verificar(page: Page, generador: TOTP) {
  await page.getByLabel('Código del autenticador').fill(generador.generate());
  await page.getByRole('button', { name: 'Verificar código' }).click();
  await expect(page).toHaveURL('/');
}

async function completarIngreso(page: Page, nombreVisible = nombre) {
  const usuario = await cuentaInventada(nombreVisible);
  await page.goto('/entrar');
  await ingresar(page, usuario.email, usuario.contrasena);
  const generador = await escanearQr(page);
  await verificar(page, generador);
  return { ...usuario, generador };
}

async function tokenDePrueba(page: Page) {
  const partes = (await page.context().cookies())
    .filter(({ name }) => /^finperz-sesion(?:\.\d+)?$/.test(name))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  expect(partes.length).toBeGreaterThan(0);
  expect(partes.every(({ httpOnly }) => httpOnly)).toBe(true);
  const valor = partes.map(({ value }) => value).join('');
  const sesion = JSON.parse(Buffer.from(valor.slice('base64-'.length), 'base64url').toString('utf8'));
  return sesion.access_token as string;
}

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
  await expect(page.getByText('Hola, ' + nombre + '.')).toHaveCount(0);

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
  await expect(page.getByRole('heading', { name: 'Hola, ' + nombre + '.' })).toBeVisible();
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
  const saludo = 'Hola, ' + nombreLargo + '.';
  await expect(page.getByRole('heading', { name: saludo })).toBeVisible();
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
