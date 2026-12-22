// #207: con 920 px o menos, «Mis finanzas» queda al final de la página y no tapa el contenido.
// Datos inventados: Café Ejemplo, Caja $ 105.000,00, motivo «Vuelto mal dado».
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { cuentaInventada, escanearQr, ingresar, tokenDePrueba, verificar } from './ayudas';

test.use({ locale: 'es-AR' });

const boton = (page: Page) => page.locator('.boton-flotante-finanzas');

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

// Recorre la página de arriba abajo y junta lo que el botón pisa en cada posición.
async function contenidoTapado(page: Page) {
  return page.evaluate(async () => {
    const enlace = document.querySelector('.boton-flotante-finanzas')!;
    const tapados = new Set<string>();
    const tope = document.documentElement.scrollHeight - window.innerHeight;
    for (let y = 0; ; y = Math.min(y + 40, tope)) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      const b = enlace.getBoundingClientRect();
      for (const elemento of document.querySelectorAll('body *')) {
        if (elemento === enlace || !elemento.checkVisibility()) continue;
        const r = elemento.getBoundingClientRect();
        if (r.width && r.height && r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1) {
          tapados.add(`${elemento.tagName.toLowerCase()}.${elemento.className}`);
        }
      }
      if (y >= tope) return [...tapados];
    }
  });
}

test('#207 · «Mis finanzas» no tapa el contenido con 920 px o menos y sigue flotando en la compu', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 375, height: 812 });

  // Criterio 5: oculto sin sesión y en el segundo factor.
  const usuario = await cuentaInventada('Titular Ejemplo');
  await page.goto('/entrar');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(boton(page)).toHaveCount(0);
  await ingresar(page, usuario.email, usuario.contrasena);
  const generador = await escanearQr(page);
  await expect(page).toHaveURL(/\/segundo-factor/);
  await expect(boton(page)).toHaveCount(0);
  await verificar(page, generador);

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
    for (const [ancho, alto] of [[375, 812], [390, 844], [920, 900]]) {
      await page.setViewportSize({ width: ancho, height: alto });
      await page.goto(ruta);
      await expect(page.locator('.disposicion-libro')).toBeVisible();
      await expect(boton(page)).toBeVisible();

      // Criterio 1: no pisa nada en ninguna posición de desplazamiento.
      expect(await contenidoTapado(page), `«Mis finanzas» no tapa contenido en ${nombre} a ${ancho} px.`).toEqual([]);

      // Criterio 2: abajo de todo se ve entero y mide al menos 44 px de alto.
      await expect(boton(page)).toBeInViewport({ ratio: 1 });
      expect((await boton(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      // Criterio 3: sin desplazamiento horizontal.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);

      if (ancho === 920) continue;
      // Criterio 7: capturas abajo de todo, en claro y oscuro.
      for (const tema of ['claro', 'oscuro']) {
        if (tema === 'oscuro') await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'claro' ? 'light' : 'dark');
        await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
        await expect(boton(page)).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: info.outputPath(`${nombre}-${ancho}-${tema}.png`), animations: 'disabled' });
      }
      await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    }
  }

  // Criterio 2: con teclado, es la última parada de la página, con foco visible, y lleva al mismo lugar.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(pantallas[0].ruta);
  await expect(page.locator('.disposicion-libro')).toBeVisible();
  await expect(boton(page)).toBeVisible();
  await page.evaluate(() => {
    const paradas = [...document.querySelectorAll<HTMLElement>('main a[href], main button:not(:disabled), main input, main select')]
      .filter((elemento) => elemento.checkVisibility());
    paradas.at(-1)!.focus();
  });
  await page.keyboard.press('Tab');
  await expect(boton(page)).toBeFocused();
  await expect(boton(page)).toBeInViewport({ ratio: 1 });
  await expect(boton(page)).toHaveCSS('outline-style', 'solid');
  await expect(boton(page)).toHaveCSS('outline-width', '2px');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/mis-finanzas');
  await expect(page.getByRole('button', { name: 'Activar Mis finanzas' })).toBeVisible();
  // Criterio 5: oculto en /mis-finanzas.
  await expect(boton(page)).toHaveCount(0);

  // Criterio 4: con más de 920 px sigue flotando a 16 px de la esquina.
  await page.setViewportSize({ width: 921, height: 900 });
  await page.goto(pantallas[0].ruta);
  await expect(page.locator('.disposicion-libro')).toBeVisible();
  await expect(boton(page)).toHaveCSS('position', 'fixed');
  const esquina = await boton(page).evaluate((elemento) => {
    const r = elemento.getBoundingClientRect();
    return [document.documentElement.clientWidth - r.right, window.innerHeight - r.bottom].map(Math.round);
  });
  expect(esquina).toEqual([16, 16]);
});
