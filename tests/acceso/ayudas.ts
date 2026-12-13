import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import jsQR from 'jsqr';
import { Secret, TOTP } from 'otpauth';
import { conPostgres } from '../../packages/db/test/postgres';
import { authLocal, clavePublica, mailpitLocal } from './entorno';

export const nombre = 'Luisa de Ejemplo';

export async function cuentaInventada(nombreVisible = nombre, contrasena = randomBytes(24).toString('base64url')) {
  const email = 'acceso-' + randomUUID() + '@example.com';
  const auth = createClient(authLocal, clavePublica, {
    auth: { persistSession: false, autoRefreshToken: false },
  }).auth;
  // Registro solo por invitación (#130): el operador habilita el correo inventado antes del alta.
  await conPostgres((bd) => bd`insert into finperz_privado.altas_autorizadas (correo) values (${email})`);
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

export async function ingresar(page: Page, email: string, contrasena: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Contraseña').fill(contrasena);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

export async function escanearQr(page: Page) {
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

export async function verificar(page: Page, generador: TOTP, destino = '/empezar') {
  await page.getByLabel('Código del autenticador').fill(generador.generate());
  await page.getByRole('button', { name: 'Verificar código' }).click();
  // Un usuario nuevo todavía no respondió el cuestionario: el inicio lo lleva al recorrido.
  await expect(page).toHaveURL(destino);
}

// Entra con una cuenta que ya existe (la primera vez configura el autenticador).
export async function entrarConUsuario(page: Page, usuario: { email: string; contrasena: string }) {
  await page.goto('/entrar');
  await ingresar(page, usuario.email, usuario.contrasena);
  const generador = await escanearQr(page);
  await verificar(page, generador);
  return { ...usuario, generador };
}

export async function completarIngreso(page: Page, nombreVisible = nombre) {
  return entrarConUsuario(page, await cuentaInventada(nombreVisible));
}

export async function tokenDePrueba(page: Page) {
  const partes = (await page.context().cookies())
    .filter(({ name }) => /^finperz-sesion(?:\.\d+)?$/.test(name))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  expect(partes.length).toBeGreaterThan(0);
  expect(partes.every(({ httpOnly }) => httpOnly)).toBe(true);
  const valor = partes.map(({ value }) => value).join('');
  const sesion = JSON.parse(Buffer.from(valor.slice('base64-'.length), 'base64url').toString('utf8'));
  return sesion.access_token as string;
}


// Responde el cuestionario con «No» a lo personal y al negocio, por la misma operación que usan las pantallas.
export async function responderCuestionarioSinNegocio(page: Page, nombre = 'Luisa') {
  const token = await tokenDePrueba(page);
  for (const [operacion, datos] of [
    ['responder_vos', { nombre, profesionales: [] }],
    ['responder_finanzas', { lleva_finanzas_personales: false }],
    ['responder_negocio', { lleva_negocio: false }],
  ] as const) {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
    });
    expect(respuesta.status(), operacion).toBe(200);
  }
}
