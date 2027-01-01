// R1.1 (#180) + R1.3a (#190) + Menú 1 (#242): menú por secciones, grupos plegados, «Salir» arriba, próximos y responsive.
// Datos inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function prepararNegocio(page: Page, profesionales: string[] = []) {
  await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const autorizacion = { Authorization: 'Bearer ' + token };
  const operar = async (operacion: string, datos: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { ...autorizacion, 'Idempotency-Key': randomUUID() }, data: datos,
    });
    expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
    return respuesta.json();
  };
  await operar('responder_vos', {
    nombre: 'Titular Ejemplo',
    profesionales: profesionales.map((correo) => ({ correo })),
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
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

const GRUPOS = ['Mis tenencias', 'Mis productos', 'Puntos de venta', /^Inteligencia artificial/];

async function desplegar(menu: Locator, abierto = true) {
  for (const nombre of GRUPOS) {
    const grupo = menu.getByRole('button', { name: nombre, exact: true });
    if ((await grupo.getAttribute('aria-expanded')) !== String(abierto)) await grupo.click();
    await expect(grupo).toHaveAttribute('aria-expanded', String(abierto));
  }
}

async function unSoloSalir(page: Page) {
  await expect(page.getByRole('button', { name: 'Salir' }), 'Hay un solo «Salir» en pantalla.').toHaveCount(1);
  await expect(page.locator('.cabecera').getByRole('button', { name: 'Salir', exact: true })).toBeVisible();
}

async function sinDesborde(page: Page, ancho: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(ancho);
}

test('R1.3a (#190) · menú por secciones, próximos no navegables, Mis tenencias y pantallas vivas', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { sujeto_id: sujetoId, libro_id: libroId } = await prepararNegocio(page);

  await page.goto(`/?sujeto=${encodeURIComponent(sujetoId)}&mes=2026-11`);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu).toBeVisible();

  // 2. Secciones en orden, sin enlaces muertos ni aria-disabled navegables.
  await expect(menu.locator('.menu-lateral-titulo')).toHaveText([
    'MAPA DE MOVIMIENTOS', 'FINANZAS', 'VENTAS', 'PRODUCTOS', 'CONTABILIDAD Y REPORTES', 'IMPORTADORES', 'CONECTORES', 'CONFIGURACIÓN',
  ]);
  await expect(menu.locator('a[href="#"]')).toHaveCount(0);
  await expect(menu.locator('[aria-disabled="true"]')).toHaveCount(0);
  await expect(menu.locator('.menu-lateral-seccion').first().getByRole('link')).toHaveText(['Inicio', 'Bandeja']);
  for (const nombre of ['Importar extracto', 'Conciliación']) {
    await expect(menu.getByRole('link', { name: new RegExp(nombre) }), `${nombre} todavía no existe y no debe ir en el menú.`).toHaveCount(0);
  }
  await expect(menu.getByRole('link', { name: 'Inicio', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Movimientos financieros varios', exact: true })).toHaveAttribute('href', `/financieros-varios?libro=${libroId}`);
  const configuracion = menu.locator('section').filter({ has: page.getByRole('heading', { name: 'CONFIGURACIÓN' }) });
  await expect(configuracion.getByRole('link')).toHaveText([
    'Configuración de Fudo', 'Propinas', 'Plan de cuentas', 'Sucursales y turnos', 'Inicio del libro', 'Personalizar menú',
  ]);
  await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);
  await expect(menu.getByText('Nueva cuenta', { exact: true })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Sucursales y turnos', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true }).locator('.menu-lateral-num')).toHaveCount(0);
  await expect(menu.getByText('Subir un archivo a mano', { exact: true })).toBeVisible();
  await expect(menu.getByText('Conexiones automáticas con clave', { exact: true })).toBeVisible();

  // #242 · Sin tirita, un solo «Salir» y todos los grupos arrancan plegados.
  await expect(page.locator('.rail-empresas')).toHaveCount(0);
  await unSoloSalir(page);
  await expect(menu.locator('[aria-expanded]')).toHaveCount(GRUPOS.length);
  await expect(menu.locator('[aria-expanded="false"]')).toHaveCount(GRUPOS.length);
  await expect(menu.getByRole('link', { name: 'Importar Fudo', exact: true })).toHaveCount(0);
  await expect(menu.getByText('Cajas', { exact: true })).toBeHidden();
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('menu-lateral-escritorio-plegado.png'), animations: 'disabled', fullPage: true });
  await desplegar(menu);
  await expect(menu.getByRole('link', { name: 'Importar Fudo', exact: true })).toHaveText('Fudo');
  await expect(menu.locator('#menu-lateral-productos li')).toHaveText([/^De reventa/, /^De fabricación propia/]);
  await expect(menu.locator('#menu-lateral-puntos-venta li')).toHaveText(['Fudo']);
  await expect(menu.locator('#menu-lateral-ia li')).toHaveText(['Todavía no hay ninguna conexión de este tipo.']);

  // 4 y 5. Destinos próximos visibles, atenuados sin bajar opacidad, con etiqueta y sin navegar.
  const proximos = menu.locator('[data-proximo="true"]');
  await expect(proximos).toHaveCount(15);
  await expect(menu.getByRole('link')).toHaveCount(18);
  await expect(proximos.locator('a, [role="link"]')).toHaveCount(0);
  await expect(proximos.locator('.solo-lectura')).toHaveText(Array(15).fill(', no disponible todavía'));
  await expect(menu.getByText('Bancos', { exact: true })).toHaveCount(2);
  await expect(proximos.locator('.menu-lateral-proximo-marca')).toHaveText(Array(15).fill('Próximo'));
  await expect(proximos.locator('.menu-lateral-proximo-marca').first()).toHaveAttribute('aria-hidden', 'true');
  const datosProximos = await page.evaluate(() => {
    const sonda = document.createElement('span');
    sonda.style.color = 'var(--ink-muted)';
    document.body.append(sonda);
    const muted = getComputedStyle(sonda).color;
    sonda.remove();
    return {
      muted,
      items: [...document.querySelectorAll('[data-proximo="true"]')].map((elemento) => {
        const estilo = getComputedStyle(elemento);
        return {
          color: estilo.color,
          opacity: estilo.opacity,
          cursor: estilo.cursor,
          // El único que recibe foco es un grupo: se despliega en el lugar y no navega.
          grupo: elemento.matches('button[aria-expanded]'),
          foco: (elemento as HTMLElement).tabIndex >= 0 || elemento.querySelector('a, button, [tabindex]') !== null,
          href: elemento.getAttribute('href'),
          role: elemento.getAttribute('role'),
          ariaLabel: elemento.getAttribute('aria-label'),
          textoOculto: elemento.querySelector('.solo-lectura')?.textContent,
        };
      }),
    };
  });
  expect(datosProximos.items.filter((item) => item.foco)).toHaveLength(1);
  for (const item of datosProximos.items) {
    expect(item.foco).toBe(item.grupo);
    expect(item.color).toBe(datosProximos.muted);
    expect(item.opacity).toBe('1');
    expect(item.cursor).toBe(item.grupo ? 'pointer' : 'default');
    expect(item.href).toBeNull();
    expect(item.role).toBeNull();
    expect(item.ariaLabel).toBeNull();
    expect(item.textoOculto).toBe(', no disponible todavía');
  }
  for (const nombre of [
    'El resumen con los movimientos posibles', 'Cajas', 'Bancos', 'Plataformas de cobro', 'Plataformas de venta',
    'Deliverys', 'Cheques propios', 'Cheques de terceros', 'Compras',
    'Punto de venta (POS)', 'De reventa', 'De fabricación propia', 'Inteligencia artificial', 'Agentes',
  ]) {
    await expect(menu.getByText(nombre, { exact: true }).first()).toBeVisible();
  }
  const urlAntes = page.url();
  for (const proximo of await proximos.all()) await proximo.click();
  expect(page.url()).toBe(urlAntes);
  const inteligencia = menu.getByRole('button', { name: GRUPOS[3] });
  await expect(inteligencia).toHaveAttribute('aria-expanded', 'false');
  await inteligencia.press('Enter');
  await expect(inteligencia).toHaveAttribute('aria-expanded', 'true');
  expect(page.url()).toBe(urlAntes);

  const conectores = menu.locator('section', { hasText: 'CONECTORES' });
  await expect(conectores.getByText('Todavía sin conexiones automáticas · próximamente', { exact: true })).toBeVisible();
  await expect(page.getByText(/llega en R[12]/)).toHaveCount(0);
  await expect(conectores.getByText(/Conectado|Falta autorizar/)).toHaveCount(0);

  // 3. «Mis tenencias»: acordeón con clic y teclado; 7 subniveles y colapso fuera de foco.
  const tenencias = menu.getByRole('button', { name: 'Mis tenencias', exact: true });
  const subnivel = menu.locator('#menu-lateral-tenencias');
  await expect(tenencias).toHaveAttribute('aria-expanded', 'true');
  await expect(subnivel.locator('.menu-lateral-subitem')).toHaveCount(7);
  await expect(subnivel.getByRole('link')).toHaveCount(0);
  await expect(subnivel.locator('.menu-lateral-subitem > span:first-child')).toHaveText([
    'Cajas', 'Bancos', 'Plataformas de cobro', 'Plataformas de venta', 'Deliverys', 'Cheques propios', 'Cheques de terceros',
  ]);
  await tenencias.click();
  await expect(tenencias).toHaveAttribute('aria-expanded', 'false');
  await expect(subnivel).toHaveJSProperty('hidden', true);
  await expect(subnivel).toBeHidden();
  await tenencias.focus();
  await page.keyboard.press('Enter');
  await expect(tenencias).toHaveAttribute('aria-expanded', 'true');
  await expect(subnivel).toBeVisible();
  await page.keyboard.press('Space');
  await expect(tenencias).toHaveAttribute('aria-expanded', 'false');
  await expect(subnivel).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(tenencias).toHaveAttribute('aria-expanded', 'true');
  await expect(subnivel).toBeVisible();

  // 8. 1280×900 en claro y oscuro: sin scroll horizontal y capturas reales.
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('menu-lateral-escritorio-claro.png'), animations: 'disabled', fullPage: true });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('menu-lateral-escritorio-oscuro.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // 6. Cada pantalla viva sigue alcanzable en un clic conservando libro/sujeto/mes y marcando la actual.
  await menu.getByRole('link', { name: 'Libro diario', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Libro diario', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Libro mayor', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/mayor\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('noviembre 2026');
  await expect(menu.getByRole('link', { name: 'Libro mayor', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Resultado', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/resultado\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Resultado del negocio' })).toBeVisible();
  await expect(page.getByText('Estado de resultados, noviembre 2026.')).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Resultado', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Cierre del mes', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/cierre\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Cierre de noviembre 2026' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Cierre del mes', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Arqueos de caja', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/arqueo\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Arqueos de noviembre 2026' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Arqueos de caja', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/bandeja\\?libro=${libroId}&mes=2026-11`));
  await expect(page.getByRole('heading', { name: 'Bandeja', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Bandeja, 0 pendientes', exact: true })).toHaveAttribute('aria-current', 'page');

  // #242 · Fudo está dentro de «Puntos de venta»: al entrar, el grupo queda abierto; al salir, vuelve a arrancar plegado.
  const puntosVenta = menu.getByRole('button', { name: 'Puntos de venta', exact: true });
  await expect(puntosVenta).toHaveAttribute('aria-expanded', 'false');
  await puntosVenta.click();
  await menu.getByRole('link', { name: 'Importar Fudo', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/importar/fudo\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Paso 1 · Ventas' })).toBeVisible();
  await page.reload();
  await expect(menu.getByRole('link', { name: 'Importar Fudo', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(puntosVenta).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.locator('[aria-expanded="true"]')).toHaveCount(1);
  await expect(menu.locator('[aria-current="page"]')).toHaveCount(1);
  await unSoloSalir(page);
  await page.screenshot({ path: info.outputPath('menu-lateral-fudo.png'), animations: 'disabled', fullPage: true });

  await menu.getByRole('link', { name: 'Cierre del mes', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/cierre\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Cierre de');
  await expect(puntosVenta).toHaveAttribute('aria-expanded', 'false');

  await menu.getByRole('link', { name: 'Configuración de Fudo', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/configuracion/fudo\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Configuración de Fudo', exact: true })).toHaveAttribute('aria-current', 'page');

  await menu.getByRole('link', { name: 'Plan de cuentas', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Configuración de Fudo', exact: true })).not.toHaveAttribute('aria-current', 'page');

  await page.locator('.plan-cabecera').getByRole('link', { name: 'Nueva cuenta por tipo', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/configuracion/cuentas/nueva\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Nueva cuenta', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);

  // 8. En 375×812: cerrado/abierto sin desborde, Escape cierra y navegar también.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/?sujeto=${encodeURIComponent(sujetoId)}&mes=2026-11`);
  const boton = page.getByRole('button', { name: 'Menú', exact: true });
  await expect(boton).toBeVisible();
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Libro mayor', exact: true })).toBeHidden();
  await sinDesborde(page, 375);
  await page.screenshot({ path: info.outputPath('menu-lateral-celular-cerrado.png'), animations: 'disabled', fullPage: true });
  await boton.click();
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('link', { name: 'Libro mayor', exact: true })).toBeVisible();
  await unSoloSalir(page);
  await desplegar(menu);
  await sinDesborde(page, 375);
  const cortados = await menu.evaluate((nav) => [...nav.querySelectorAll<HTMLElement>('.menu-lateral-item, .menu-lateral-subitem')]
    .filter((fila) => fila.scrollWidth > fila.clientWidth || fila.getBoundingClientRect().height < 44)
    .map((fila) => fila.textContent));
  expect(cortados, 'Cada fila entra completa y se puede tocar con el dedo.').toEqual([]);
  await page.screenshot({ path: info.outputPath('menu-lateral-celular-abierto.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: info.outputPath('menu-lateral-celular-abierto-oscuro.png'), animations: 'disabled', fullPage: true });
  await page.keyboard.press('Escape');
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Libro mayor', exact: true })).toBeHidden();
  await boton.click();
  await menu.getByRole('link', { name: 'Libro mayor', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/mayor\\?libro=${libroId}&mes=2026-11`));
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await expect(menu.getByRole('link', { name: 'Libro mayor', exact: true })).toBeHidden();
});

test('R1.1 (#180) · profesional invitado: ve Medios de pago y Plan de cuentas, y no ve altas ni Personalizar menú', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const profesional = await cuentaInventada('Beto Ejemplo');
  const negocio = await prepararNegocio(page, [profesional.email]);

  const contexto = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const pagina = await contexto.newPage();
    await entrarConUsuario(pagina, profesional);
    const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(pagina) };
    const invitaciones = await pagina.request.get('/api/v1/invitaciones', { headers: cabecera });
    expect(invitaciones.status()).toBe(200);
    const [invitacion] = await invitaciones.json() as { id: string; sujeto_id: string }[];
    expect(invitacion.sujeto_id).toBe(negocio.sujeto_id);
    const aceptada = await pagina.request.post('/api/v1/invitaciones', {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    });
    expect(aceptada.status()).toBe(201);

    await pagina.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-11`);
    const menu = pagina.getByRole('navigation', { name: 'Menú del negocio' });
    await expect(menu).toBeVisible();
    await expect(menu.locator('a[href]')).toHaveCount(16);
    await unSoloSalir(pagina);
    await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true }),
      'Nueva cuenta sale del menú para todos.').toHaveCount(0);
    await expect(menu.getByText('Nueva cuenta', { exact: true })).toHaveCount(0);
    const plan = menu.getByRole('link', { name: 'Plan de cuentas', exact: true });
    await expect(plan).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Personalizar menú' })).toHaveCount(0);
    const medios = menu.getByRole('link', { name: 'Configuración de Fudo', exact: true });
    await expect(medios).toBeVisible();
    await medios.click();
    await expect(pagina).toHaveURL(new RegExp(`/configuracion/fudo\\?libro=${negocio.libro_id}`));
    await expect(pagina.getByRole('heading', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
    await expect(medios).toHaveAttribute('aria-current', 'page');
    await plan.click();
    await expect(pagina).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${negocio.libro_id}`));
    await expect(pagina.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
    await expect(plan).toHaveAttribute('aria-current', 'page');
    await expect(pagina.getByRole('link', { name: /Nueva cuenta/i }),
      'El profesional no ve el acceso general ni los enlaces de alta por tipo.').toHaveCount(0);
    await expect(pagina.getByRole('button', { name: /Agregar( una)? cuenta/i }),
      'El profesional no ve botones de alta libre.').toHaveCount(0);
  } finally {
    await contexto.close();
  }
});

test('R1.3d (#206) · escritorio: menú entero sin barra propia, página corta y teclado; capturas 720 y 900', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId } = await prepararNegocio(page);

  // Página con contenido más corto que el menú: el menú define el alto de la página.
  await page.goto(`/configuracion/productos?libro=${libroId}`);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  const columna = page.locator('.columna-menu');
  await expect(menu).toBeVisible();

  const medir = () => page.evaluate(() => {
    const c = document.querySelector('.columna-menu') as HTMLElement;
    const estiloC = getComputedStyle(c);
    return {
      columnaScroll: c.scrollHeight, columnaClient: c.clientHeight,
      columnaOverflow: estiloC.overflowY, columnaMax: estiloC.maxHeight, columnaPos: estiloC.position,
    };
  });

  // Criterio 1 y 4: sin tope ni barra propia, con los grupos desplegados y plegados.
  for (const abierto of [true, false]) {
    await desplegar(menu, abierto);
    const medidas = await medir();
    expect(medidas.columnaScroll, `Menú ${abierto ? 'desplegado' : 'plegado'}`).toBe(medidas.columnaClient);
    expect(medidas.columnaOverflow).toBe('visible');
    expect(medidas.columnaMax).toBe('none');
    expect(medidas.columnaPos).not.toBe('sticky');
  }

  // Criterio 5: el panel para elegir empresa abre completo y sin recortes.
  const selector = page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true });
  await selector.click();
  const panel = page.locator('.selector-panel');
  await expect(panel).toBeVisible();
  const cajaPanel = await panel.evaluate((elemento) => {
    const r = elemento.getBoundingClientRect();
    return {
      top: r.top, bottom: r.bottom, left: r.left, right: r.right,
      scroll: elemento.scrollHeight, client: elemento.clientHeight, vw: innerWidth, vh: innerHeight,
    };
  });
  expect(cajaPanel.scroll).toBe(cajaPanel.client);
  expect(cajaPanel.top).toBeGreaterThanOrEqual(0);
  expect(cajaPanel.bottom).toBeLessThanOrEqual(cajaPanel.vh);
  expect(cajaPanel.left).toBeGreaterThanOrEqual(0);
  expect(cajaPanel.right).toBeLessThanOrEqual(cajaPanel.vw);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // Criterio 3: 1280×720, contenido más corto que el menú; se llega al último ítem con la página.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/configuracion/productos?libro=${libroId}`);
  const ultimo = menu.getByRole('link', { name: 'Personalizar menú', exact: true });
  await expect(ultimo).toHaveCount(1);
  const alturas = await page.evaluate(() => {
    const c = document.querySelector('.columna-menu') as HTMLElement;
    const contenido = document.querySelector('.contenido') as HTMLElement;
    return { menu: c.getBoundingClientRect().height, contenido: contenido.getBoundingClientRect().height };
  });
  expect(alturas.contenido).toBeLessThan(alturas.menu);
  expect(alturas.menu).toBeGreaterThan(720);
  const medidas720 = await medir();
  expect(medidas720.columnaScroll).toBe(medidas720.columnaClient);
  expect(medidas720.columnaOverflow).toBe('visible');

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(ultimo).toBeInViewport();
  expect(await columna.evaluate((elemento) => elemento.scrollTop)).toBe(0);

  // Con teclado: Tab desde arriba llega al último ítem y el foco queda a la vista.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    (document.activeElement as HTMLElement | null)?.blur();
  });
  let enfocado = false;
  for (let pasos = 0; pasos < 40 && !enfocado; pasos++) {
    await page.keyboard.press('Tab');
    enfocado = await page.evaluate(() => Boolean(document.activeElement?.textContent?.includes('Personalizar menú')));
  }
  expect(enfocado, 'Tab tiene que llegar a Personalizar menú en el menú.').toBe(true);
  await expect(ultimo).toBeFocused();
  await expect(ultimo).toBeInViewport();
  expect(await columna.evaluate((elemento) => elemento.scrollTop)).toBe(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  // Criterio 6, 9: capturas en 1280×720 y 1440×900, claro y oscuro, desplegado y plegado.
  for (const [ancho, alto] of [[1280, 720], [1440, 900]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    await page.goto(`/arqueo?libro=${libroId}&mes=2026-11`);
    await expect(page.getByRole('heading', { name: 'Arqueos de noviembre 2026' })).toBeVisible();
    await sinDesborde(page, ancho);
    for (const oscuro of [false, true]) {
      const tema = oscuro ? 'dark' : 'light';
      if ((await page.locator('html').getAttribute('data-theme')) !== tema) {
        await page.getByRole('button', { name: oscuro ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', tema);
      }
      for (const abierto of [true, false]) {
        await desplegar(menu, abierto);
        await sinDesborde(page, ancho);
        await page.screenshot({
          path: info.outputPath(`menu-sin-barra-${ancho}x${alto}-${oscuro ? 'oscuro' : 'claro'}-${abierto ? 'desplegado' : 'plegado'}.png`),
          animations: 'disabled',
          fullPage: true,
        });
      }
    }
  }
});
