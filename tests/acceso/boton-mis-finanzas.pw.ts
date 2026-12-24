// #327 (antes #207): «Mis finanzas» queda en la cabecera, al lado de «Salir», sin flotar ni tapar contenido.
// Datos inventados: Café Ejemplo, Caja $ 105.000,00, motivo «Vuelto mal dado».
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cuentaInventada, escanearQr, ingresar, tokenDePrueba, verificar } from './ayudas';

test.use({ locale: 'es-AR' });

const enlace = (page: Page) => page.locator('.cabecera-finanzas');

async function prepararNegocio(page: Page) {
  const token = await tokenDePrueba(page);
  const operar = async (operacion: string, datos: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
    });
    expect(respuesta.status(), operacion).toBe(200);
    return respuesta.json();
  };
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10500000' }],
  });
  return { sujeto, libro };
}

// Recorre la página y junta lo que el enlace de la cabecera pisa en cada posición.
async function contenidoTapado(page: Page) {
  return page.evaluate(async () => {
    const control = document.querySelector('.cabecera-finanzas')!;
    const tapados = new Set<string>();
    const tope = document.documentElement.scrollHeight - window.innerHeight;
    for (let y = 0; ; y = Math.min(y + 40, tope)) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      const b = control.getBoundingClientRect();
      for (const elemento of document.querySelectorAll('body *')) {
        if (elemento === control || elemento.contains(control) || control.contains(elemento) || !elemento.checkVisibility()) continue;
        const r = elemento.getBoundingClientRect();
        if (r.width && r.height && r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1) {
          tapados.add(`${elemento.tagName.toLowerCase()}.${elemento.className}`);
        }
      }
      if (y >= tope) return [...tapados];
    }
  });
}

test('#327 · «Mis finanzas» queda en la cabecera al lado de «Salir», sin flotar ni tapar contenido', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 375, height: 812 });

  // Mismas situaciones que antes: sin sesión y en el segundo factor no aparece.
  const usuario = await cuentaInventada('Titular Ejemplo');
  await page.goto('/entrar');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(enlace(page)).toHaveCount(0);
  await ingresar(page, usuario.email, usuario.contrasena);
  const generador = await escanearQr(page);
  await expect(page).toHaveURL(/\/segundo-factor/);
  await expect(enlace(page)).toHaveCount(0);
  await verificar(page, generador);

  // Con sesión personal ya se ve en el recorrido de entrada, en la cabecera.
  await expect(enlace(page)).toBeVisible();
  await expect(page.locator('.cabecera').getByRole('link', { name: 'Mis finanzas', exact: true })).toBeVisible();

  const { sujeto, libro } = await prepararNegocio(page);
  const pantallas = [
    { nombre: 'inicio', ruta: `/?sujeto=${sujeto}&mes=2026-11` },
    { nombre: 'movimientos', ruta: `/movimientos?libro=${libro}` },
    { nombre: 'arqueo', ruta: `/arqueo?libro=${libro}&mes=2026-11` },
  ];

  // Un arqueo con faltante, para que las pantallas tengan filas.
  await page.goto(pantallas[2].ruta);
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-21');
  await page.getByLabel('Efectivo contado ($)').fill('104500,00');
  await page.getByLabel('Motivo').fill('Vuelto mal dado');
  await page.getByRole('button', { name: 'Registrar arqueo' }).click();
  await expect(page.getByRole('heading', { name: 'Arqueos registrados (1)' })).toBeVisible();

  for (const { nombre, ruta } of pantallas) {
    for (const [ancho, alto] of [[320, 720], [375, 812], [390, 844], [920, 900], [1280, 900]]) {
      await page.setViewportSize({ width: ancho, height: alto });
      await page.goto(ruta);
      await expect(page.locator('.disposicion-libro')).toBeVisible();
      await expect(enlace(page)).toBeVisible();
      await expect(enlace(page)).toHaveAttribute('href', '/mis-finanzas');
      await expect(enlace(page)).toHaveCSS('position', 'static');

      // Al lado de «Salir», dentro de la cabecera en el flujo de la página.
      const cajas = await page.evaluate(() => {
        const cabecera = document.querySelector('.cabecera')!;
        const finanzas = document.querySelector('.cabecera-finanzas')!;
        const salir = [...cabecera.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Salir')!;
        const tema = document.querySelector('.cabecera .selector-de-tema')!;
        const r = (el: Element) => el.getBoundingClientRect();
        return {
          enCabecera: cabecera.contains(finanzas) && cabecera.contains(salir) && cabecera.contains(tema),
          finanzasAntesDeSalir: Boolean(finanzas.compareDocumentPosition(salir) & Node.DOCUMENT_POSITION_FOLLOWING),
          diferenciaY: Math.abs(r(finanzas).top - r(salir).top),
          mismaFilaTema: Math.abs((r(tema).top + r(tema).height / 2) - (r(salir).top + r(salir).height / 2)) <= 1,
          cabeceraDentroDelAncho: r(cabecera).left >= 0 && r(cabecera).right <= innerWidth,
        };
      });
      expect(cajas, `Cabecera a ${ancho} px`).toMatchObject({
        enCabecera: true, finanzasAntesDeSalir: true, cabeceraDentroDelAncho: true,
      });
      expect(cajas.diferenciaY, `«Mis finanzas» al lado de «Salir» a ${ancho} px`).toBeLessThanOrEqual(1);
      if (ancho >= 375) expect(cajas.mismaFilaTema, `Los controles caben en una fila a ${ancho} px`).toBe(true);

      // No tapa nada, se puede tocar y no hay desplazamiento horizontal.
      expect(await contenidoTapado(page), `«Mis finanzas» no tapa contenido en ${nombre} a ${ancho} px.`).toEqual([]);
      const caja = (await enlace(page).boundingBox())!;
      expect(caja.height, `Alto táctil a ${ancho} px`).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);

      if (ancho === 1280 || ancho === 375) {
        for (const tema of ['claro', 'oscuro']) {
          if ((await page.locator('html').getAttribute('data-theme')) !== (tema === 'oscuro' ? 'dark' : 'light')) {
            await page.getByRole('button', { name: tema === 'oscuro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
          }
          await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'oscuro' ? 'dark' : 'light');
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
          await page.screenshot({ path: info.outputPath(`mis-finanzas-cabecera-${nombre}-${ancho}-${tema}.png`), animations: 'disabled' });
        }
        await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
      }
    }
  }

  // Teclado: foco visible, Enter lleva a Mis finanzas y en esa pantalla el enlace desaparece.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(pantallas[0].ruta);
  await expect(page.locator('.disposicion-libro')).toBeVisible();
  await enlace(page).focus();
  await expect(enlace(page)).toBeFocused();
  await expect(enlace(page)).toHaveCSS('outline-style', 'solid');
  await expect(enlace(page)).toHaveCSS('outline-width', '2px');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/mis-finanzas');
  await expect(page.getByRole('button', { name: 'Activar Mis finanzas' })).toBeVisible();
  await expect(enlace(page)).toHaveCount(0);

  // En escritorio también queda en la cabecera y no flota.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(pantallas[0].ruta);
  await expect(enlace(page)).toBeVisible();
  await expect(enlace(page)).toHaveCSS('position', 'static');
  await expect(page.locator('.cabecera-cuenta .cabecera-finanzas')).toBeVisible();
});
