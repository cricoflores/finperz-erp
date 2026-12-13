import { expect, test } from '@playwright/test';
import { cuentaInventada, ingresar } from './ayudas';

test('1 · Interruptor de Google apagado por defecto: botón desactivado con «Próximamente», vuelta rechaza sin cookie y correo sigue andando', async ({ page, request }) => {
  await page.goto('/entrar');

  const botonGoogle = page.getByRole('button', { name: 'Ingresar con Google' });
  await expect(botonGoogle).toBeVisible();
  await expect(botonGoogle, 'Con el interruptor apagado, el botón de Google queda desactivado.').toBeDisabled();
  await expect(page.getByText('Próximamente'), 'Con el interruptor apagado, aparece la leyenda Próximamente.').toBeVisible();
  await expect(botonGoogle).toHaveAttribute('aria-describedby', 'google-proximamente');

  // No es un enlace ni está dentro de un formulario que se pueda enviar.
  expect(await botonGoogle.evaluate((el) => el.closest('form') === null && el.closest('a') === null)).toBe(true);

  // Intentar clic forzado no navega ni dispara llamadas a Auth.
  let llamoAuth = false;
  page.on('request', (req) => {
    if (req.url().includes('/auth/v1/authorize') || req.url().includes('accounts.google.com')) {
      llamoAuth = true;
    }
  });
  await botonGoogle.click({ force: true });
  await expect(page).toHaveURL('/entrar');
  expect(llamoAuth).toBe(false);

  // La ruta de vuelta con un código cualquiera rechaza sin cookie de sesión y muestra mensaje genérico.
  const vuelta = await request.get('/acceso/google?code=codigo-inventado', { maxRedirects: 0 });
  expect(vuelta.status()).toBe(303);
  expect(vuelta.headers()['location']).toBe('/entrar?error=google');
  expect(vuelta.headers()['set-cookie'] ?? '').not.toContain('finperz-sesion');

  await page.goto('/entrar?error=google');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'No pudimos completar el ingreso. Si te invitaron, usá el mismo correo de la invitación.',
  );

  // El ingreso con correo y contraseña sigue andando igual.
  const usuario = await cuentaInventada();
  await page.goto('/entrar');
  await ingresar(page, usuario.email, usuario.contrasena);
  await expect(page).toHaveURL('/segundo-factor');
});
