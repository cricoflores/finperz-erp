// #490 · Clientes y proveedores de solo lectura: Inicio, menú, listas y fichas. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR', viewport: { width: 1280, height: 900 } });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const pantallas = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];

async function pedir(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

/** Las altas y movimientos todavía no tienen pantalla: van por el mismo comando de la base, con la sesión de la persona. */
async function ordenar(page: Page, comando: string, datos: object) {
  const { sub, aal } = JSON.parse(Buffer.from((await tokenDePrueba(page)).split('.')[1], 'base64url').toString('utf8')) as { sub: string; aal: string };
  const claims = JSON.stringify({ sub, aal, role: 'authenticated', actor_tipo: 'persona', canal: 'app' });
  return conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${claims}, true)`;
    const [{ respuesta }] = await tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
    return respuesta;
  }));
}

async function prepararNegocio(page: Page, profesional?: string) {
  await completarIngreso(page, 'Titular Ejemplo');
  await pedir(page, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: profesional ? [{ correo: profesional }] : [] });
  await pedir(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await pedir(page, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await pedir(page, 'guardar_estructura', { sujeto_id: sujeto, estructura });
  await pedir(page, 'guardar_mapa_cobro', { libro_id: libro });
  await pedir(page, 'guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await pedir(page, 'abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '100000000' }],
  });
  const respuesta = await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) } });
  expect(respuesta.status()).toBe(200);
  const c = Object.fromEntries((await respuesta.json() as { id: string; codigo: string }[]).map((x) => [x.codigo, x.id]));
  const asiento = (fecha: string, motivo: string, debe: string, haber: string, importe: string) => pedir(page, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo, renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
  });
  const alta = (rol: 'cliente' | 'proveedor', nombre: string, extra: object = {}) =>
    ordenar(page, 'crear_tercero', { libro_id: libro, rol, nombre, ...extra }) as Promise<{ id: string; cuenta_id: string; cuenta_codigo: string }>;
  const mover = (tercero: string, tipo: 'cobro' | 'pago' | 'compra_sin_pagar', fecha: string, centavos: string) =>
    ordenar(page, 'registrar_movimiento_tercero', {
      libro_id: libro, tercero_id: tercero, tipo_movimiento: tipo, fecha, importe_centavos: centavos,
      cuenta_id: tipo === 'compra_sin_pagar' ? c['5.1.01'] : c['1.1.01.01'], ...(tipo === 'compra_sin_pagar' ? {} : { confirmar_exceso: true }),
    });
  return { sujeto, libro, c, asiento, alta, mover };
}
type Negocio = Awaited<ReturnType<typeof prepararNegocio>>;

/** Los ejemplos de la maqueta, más un saldo a favor y una ficha desactivada de cada lado. */
async function cargarPersonas(page: Page, { libro, c, asiento, alta, mover }: Negocio) {
  const coworking = await alta('cliente', 'Coworking Ejemplo', { contacto: 'Ana Ejemplo' });
  const inmobiliaria = await alta('cliente', 'Inmobiliaria Ejemplo');
  const academia = await alta('cliente', 'Academia Ejemplo');
  const taller = await alta('cliente', 'Taller Ejemplo');
  const kiosco = await alta('cliente', 'Kiosco Ejemplo');
  await ordenar(page, 'desactivar_tercero', { libro_id: libro, tercero_id: kiosco.id });
  await asiento('2026-11-05', 'Desayunos de la semana', coworking.cuenta_id, c['4.1.01'], '60000,00');
  await mover(coworking.id, 'cobro', '2026-11-08', '6000000');
  await asiento('2026-11-12', 'Almuerzo de equipo', coworking.cuenta_id, c['4.1.01'], '100400,00');
  await asiento('2026-11-18', 'Café para reuniones', inmobiliaria.cuenta_id, c['4.1.01'], '42000,00');
  await mover(taller.id, 'cobro', '2026-11-19', '1960000');
  const tostadero = await alta('proveedor', 'Tostadero Ejemplo', { cuit: '30712345671', cuenta_compra_habitual_id: c['5.1.01'] });
  const limpieza = await alta('proveedor', 'Limpieza Ejemplo');
  const imprenta = await alta('proveedor', 'Imprenta Ejemplo');
  await mover(tostadero.id, 'compra_sin_pagar', '2026-11-24', '12000000');
  await mover(tostadero.id, 'pago', '2026-11-26', '2640000');
  await mover(imprenta.id, 'pago', '2026-11-27', '500000');
  return { coworking, academia, taller, kiosco, tostadero, limpieza, imprenta };
}

const plano = async (l: Locator) => ((await l.textContent()) ?? '').replace(/\s+/g, ' ').trim();

async function sinNegativosSueltos(zona: Locator) {
  // En la columna Importe el signo es parte de la suma o resta; en cualquier otro lugar no va.
  expect((await zona.innerText()).replace(/\s+/g, ' '), 'Un saldo a favor se dice en palabras, nunca con un negativo suelto.').not.toMatch(/[-−–]\s*\$/);
}

/** Desborde, contraste de todo texto visible y captura, en las dos pantallas y los dos temas. */
async function revisarPantalla(page: Page, zona: string, nombre: string, info: TestInfo) {
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    for (const pantalla of pantallas) {
      await page.setViewportSize(pantalla);
      const lugar = `${nombre}-${pantalla.width}-${tema === 'light' ? 'claro' : 'oscuro'}`;
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${lugar} sin desborde` }).toBeLessThanOrEqual(pantalla.width);
      await page.screenshot({ path: info.outputPath(`${lugar}.png`), animations: 'disabled', fullPage: true });
      const angostas = await page.locator(`${zona} :is(tbody td:nth-child(2), tfoot th)`).evaluateAll((celdas) => celdas.filter((c) => c.getBoundingClientRect().width < 120).length);
      expect(angostas, `${lugar}: el detalle del movimiento se lee sin partirse letra por letra`).toBe(0);
      const flojos = await page.locator(zona).evaluateAll((raices) => {
        const canales = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
        const luz = (color: number[]) => {
          const [r, g, b] = color.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const textos = raices.flatMap((raiz) => [...raiz.querySelectorAll<HTMLElement>('*')]).filter((el) => (
          el.getClientRects().length > 0 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())));
        if (textos.length === 0) return ['No hay textos para medir.'];
        return textos.flatMap((el) => {
          let fondo: HTMLElement | null = el;
          while (fondo && (canales(getComputedStyle(fondo).backgroundColor)[3] ?? 1) === 0) fondo = fondo.parentElement;
          const [a, b] = [luz(canales(getComputedStyle(el).color)), luz(canales(getComputedStyle(fondo ?? document.body).backgroundColor))].sort((x, y) => y - x);
          const razon = (a + 0.05) / (b + 0.05);
          return razon < 4.5 ? [`${el.textContent?.trim().slice(0, 40)}: ${razon.toFixed(2)}`] : [];
        });
      });
      expect(flojos, `${lugar} con contraste suficiente`).toEqual([]);
    }
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize(pantallas[0]);
}

test('490 · Inicio y menú: tarjetas sin ventas de Fudo, enlaces, saldos a favor aparte y Personalizar menú', async ({ page }, info) => {
  test.setTimeout(120_000);
  const negocio = await prepararNegocio(page);
  const { sujeto, libro } = negocio;
  await page.goto(`/?sujeto=${sujeto}&mes=2026-11`);
  const bloque = page.locator('.terceros-inicio');
  const clientes = bloque.getByRole('article', { name: 'Clientes' });
  const proveedores = bloque.getByRole('article', { name: 'Proveedores' });
  await expect(clientes).toContainText('0 clientes · 0 con deuda · 0 al día');
  await expect(bloque).not.toContainText('Saldo a favor');

  await cargarPersonas(page, negocio);
  await page.reload();
  await expect(clientes.getByRole('heading')).toHaveText('Clientes · Lo que te deben');
  expect(await plano(clientes.locator('.terceros-total')), 'El saldo a favor no se resta de «Te deben» en Inicio.').toBe('$ 142.400,00');
  await expect(clientes).toContainText('4 clientes · 2 con deuda · 1 a favor · 1 al día');
  expect(await plano(clientes)).toContain('Saldo a favor de clientes: $ 19.600,00');
  await expect(proveedores.getByRole('heading')).toHaveText('Proveedores · Lo que les debés');
  expect(await plano(proveedores.locator('.terceros-total'))).toBe('$ 93.600,00');
  await expect(proveedores).toContainText('3 proveedores · 1 por pagar · 1 a favor · 1 al día');
  for (const tarjeta of [clientes, proveedores]) await expect(tarjeta).toContainText('Saldo actual, no el del mes elegido.');
  expect(await plano(proveedores)).toContain('Saldo a favor nuestro: $ 5.000,00');
  await expect(bloque).not.toContainText('sin repartir');
  await sinNegativosSueltos(bloque);
  await revisarPantalla(page, '.terceros-inicio', 'inicio', info);

  await clientes.getByRole('link', { name: 'Ver clientes' }).click();
  await expect(page).toHaveURL(`/clientes?libro=${libro}`);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  const enMenu = (nombre: string) => menu.getByRole('link', { name: nombre, exact: true });
  await expect(enMenu('Clientes')).toHaveAttribute('aria-current', 'page');
  await enMenu('Proveedores').click();
  await expect(page).toHaveURL(`/proveedores?libro=${libro}`);
  await expect(enMenu('Proveedores')).toHaveAttribute('aria-current', 'page');
  await expect(enMenu('Clientes')).not.toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: /Tostadero Ejemplo/ }).click();
  await expect(page.getByRole('heading', { name: 'Tostadero Ejemplo' })).toBeVisible();
  await expect(enMenu('Proveedores')).toHaveAttribute('aria-current', 'page');

  await page.goto(`/configuracion/personalizar-menu?libro=${libro}`);
  await expect(page.locator('[data-item="clientes"]').locator('xpath=..')).toContainText('Tiene saldo');
  await expect(page.locator('[data-item="proveedores"]').locator('xpath=..')).toContainText('Tiene saldo');
  await page.locator('[data-item="clientes"]').click();
  await page.getByRole('dialog').getByRole('button', { name: /^Ocultar/ }).click();
  await expect(enMenu('Clientes')).toHaveCount(0);
  await expect(enMenu('Proveedores')).toBeVisible();
  await page.goto(`/clientes?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Clientes', level: 1 })).toBeVisible();
  await page.goto(`/configuracion/personalizar-menu?libro=${libro}`);
  await page.locator('[data-item="clientes"]').click();
  await expect(enMenu('Clientes')).toBeVisible();
});

test('490 · Cuenta general sin repartir y reparto: aviso con lista vacía y Repartido el', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { sujeto, libro, c, asiento } = await prepararNegocio(page);
  await page.goto(`/clientes?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Todavía no hay clientes.' })).toBeVisible();
  await expect(page.getByRole('note')).toHaveCount(0);

  await asiento('2026-11-02', 'Ventas a cuenta inventadas', c['1.1.03.01'], c['4.1.01'], '10000,00');
  await asiento('2026-11-02', 'Pago adelantado inventado', c['2.1.01.01'], c['1.1.01.01'], '3000,00');
  await page.goto(`/?sujeto=${sujeto}&mes=2026-11`);
  const inicio = page.locator('.terceros-inicio');
  expect(await plano(inicio.getByRole('article', { name: 'Clientes' }))).toContain('Además hay $ 10.000,00 sin repartir en la cuenta general; no suma en «Te deben».');
  expect(await plano(inicio.getByRole('article', { name: 'Proveedores' }))).toContain('Además hay $ 3.000,00 a favor nuestro sin repartir en la cuenta general; no suma en «Les debés».');
  expect(await plano(inicio.locator('.terceros-total').first())).toBe('$ 0,00');

  await page.goto(`/clientes?libro=${libro}`);
  const aviso = page.getByRole('note');
  expect(await plano(aviso.locator('p'))).toBe('Hay $ 10.000,00 en la cuenta general de clientes (1.1.03.01) sin repartir por persona. Ese monto no suma en «Te deben». Para cargar clientes, primero hay que repartirlo entre ellos.');
  await expect(aviso.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Todavía no hay clientes.' })).toBeVisible();
  await expect(page.getByLabel('Buscar cliente')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Resumen' })).toHaveCount(0);
  await revisarPantalla(page, '.terceros', 'clientes-vacia-sin-repartir', info);
  await page.getByRole('link', { name: 'Ver proveedores' }).click();
  await expect(page.getByRole('heading', { name: 'Todavía no hay proveedores.' })).toBeVisible();
  expect(await plano(aviso.locator('p'))).toBe('Hay $ 3.000,00 a favor nuestro en la cuenta general (2.1.01.01) sin repartir por persona. No suma en «Les debés». Para cargar proveedores, primero hay que repartirlo entre ellos.');
  await aviso.getByRole('link', { name: 'Ver la cuenta en el Libro mayor' }).click();
  await expect(page).toHaveURL(`/mayor?libro=${libro}&cuenta=${c['2.1.01.01']}`);

  await pedir(page, 'convertir_en_agrupadora', {
    cuenta_id: c['1.1.03.01'], fecha: '2026-11-15', motivo: 'Reparto inventado',
    subcuentas: [{ nombre: 'Coworking Ejemplo', importe: '700000', tipo_cuenta: 'cc_clientes' }, { nombre: 'Inmobiliaria Ejemplo', importe: '300000', tipo_cuenta: 'cc_clientes' }],
  });
  await page.goto(`/clientes?libro=${libro}`);
  await expect(page.getByRole('note')).toHaveCount(0);
  const fila = page.getByRole('link', { name: /Coworking Ejemplo/ });
  await expect(fila, 'Después de un reparto la lista dice «Repartido», no «Debe desde».').toContainText('Repartido el 15/11/2026');
  await expect(page.locator('.terceros-lista')).not.toContainText('Debe desde');
  await revisarPantalla(page, '.terceros', 'clientes-repartidos', info);
  await fila.click();
  await expect(page.getByRole('region', { name: 'Saldo', exact: true })).toContainText('Saldo repartido el 15/11/2026 (es la fecha del reparto, no la de la deuda original)');
  await expect(page.locator('.terceros tbody tr')).toContainText('Reparto · Asiento');
  await expect(page.locator('.terceros tbody')).not.toContainText('Reclasificación');
  await revisarPantalla(page, '.terceros', 'cliente-repartido-ficha', info);
});

test('490 · Listas: totales, buscador, desactivados y cambio de lado', async ({ page }, info) => {
  test.setTimeout(120_000);
  const negocio = await prepararNegocio(page);
  const { kiosco } = await cargarPersonas(page, negocio);
  await page.goto(`/clientes?libro=${negocio.libro}`);
  const resumen = page.getByRole('region', { name: 'Resumen' });
  const lista = page.locator('.terceros-lista');
  expect(await plano(resumen.locator('.terceros-total')), 'El saldo a favor no se resta de «Te deben».').toBe('$ 142.400,00');
  await expect(resumen, 'Quien tiene saldo a favor no cuenta como al día.').toContainText('4 clientes · 2 con deuda · 1 a favor · 1 al día');
  expect(await plano(resumen)).toContain('Saldo a favor de clientes: $ 19.600,00');
  const fila = (nombre: string) => lista.getByRole('link', { name: new RegExp(nombre) });
  expect(await plano(fila('Coworking'))).toContain('Debe desde el 12/11/2026$ 100.400,00');
  await expect(fila('Inmobiliaria')).toContainText('Debe desde el 18/11/2026');
  await expect(fila('Academia')).toContainText('Al día');
  expect(await plano(fila('Taller'))).toContain('A favor desde el 19/11/2026A favor del cliente: $ 19.600,00');
  await expect(page.getByText('Desde cuándo esta cuenta tiene saldo. No es la antigüedad de cada factura.')).toBeVisible();
  await sinNegativosSueltos(page.locator('.terceros'));
  await revisarPantalla(page, '.terceros', 'clientes', info);

  const buscar = page.getByLabel('Buscar cliente');
  const conteo = page.getByRole('status');
  await expect(conteo).toHaveText('4 de 4 clientes');
  await buscar.fill('ANA');
  await expect(conteo).toHaveText('1 de 4 clientes');
  await expect(fila('Coworking')).toBeVisible();
  await buscar.fill('zzz');
  await expect(conteo).toHaveText('0 de 4 clientes');
  await expect(page.getByText('No encontramos ningún cliente con «zzz». Probá con otro nombre.')).toBeVisible();
  await buscar.fill('');

  const desactivados = page.getByRole('button', { name: 'Ver desactivados (1)' });
  await expect(fila('Kiosco')).toHaveCount(0);
  await desactivados.focus();
  await page.keyboard.press('Enter');
  await expect(desactivados).toHaveAttribute('aria-pressed', 'true');
  await expect(fila('Kiosco')).toContainText('Desactivado');
  await expect(resumen).toContainText('4 clientes');
  await fila('Kiosco').click();
  await expect(page).toHaveURL(`/clientes/${kiosco.id}?libro=${negocio.libro}`);
  await expect(page.locator('.terceros-cabecera')).toContainText('Desactivado');
  await expect(page.getByText('Todavía no hay movimientos en esta cuenta corriente.')).toBeVisible();

  await page.goto(`/clientes?libro=${negocio.libro}`);
  await page.getByRole('navigation', { name: 'Clientes y proveedores' }).getByRole('link', { name: 'Proveedores' }).click();
  await expect(page).toHaveURL(`/proveedores?libro=${negocio.libro}`);
  expect(await plano(resumen.locator('.terceros-total'))).toBe('$ 93.600,00');
  await expect(resumen).toContainText('3 proveedores · 1 por pagar · 1 a favor · 1 al día');
  await expect(fila('Tostadero')).toContainText('Le debés desde el 24/11/2026');
  expect(await plano(fila('Imprenta'))).toContain('A favor nuestro: $ 5.000,00');
  await page.getByLabel('Buscar proveedor').fill('30-71234567-1');
  await expect(conteo).toHaveText('1 de 3 proveedores');
  await page.getByLabel('Buscar proveedor').fill('');
  await sinNegativosSueltos(page.locator('.terceros'));
  await revisarPantalla(page, '.terceros', 'proveedores', info);
});

test('490 · Fichas: movimientos, signo de proveedores, saldo a favor en palabras y asiento cerrado', async ({ page }, info) => {
  test.setTimeout(120_000);
  const negocio = await prepararNegocio(page);
  const { libro } = negocio;
  const { coworking, academia, taller, tostadero, limpieza, imprenta } = await cargarPersonas(page, negocio);
  const saldo = page.getByRole('region', { name: 'Saldo', exact: true });
  const celda = (fila: number, columna: number) => plano(page.locator('.terceros tbody tr').nth(fila).locator('td').nth(columna));
  const sinNegativos = async () => {
    await sinNegativosSueltos(saldo);
    for (const t of await page.locator('.terceros tr > :last-child').allInnerTexts()) expect(t, 'El saldo corrido no lleva negativos sueltos.').not.toMatch(/[-−–]\s*\$/);
  };

  await page.goto(`/clientes/${coworking.id}?libro=${libro}`);
  await expect(saldo).toContainText('Te debe');
  expect(await plano(saldo.locator('.terceros-total'))).toBe('$ 100.400,00');
  await expect(saldo).toContainText('Desde el 12/11/2026');
  await expect(page.locator('.terceros-cabecera')).toContainText('Contacto: Ana Ejemplo');
  await expect(page.locator('.terceros-cabecera')).toContainText('Subcuenta de 1.1.03.01');
  await expect(page.getByRole('link', { name: `Ver ${coworking.cuenta_codigo} en el Libro mayor` })).toHaveAttribute('href', `/mayor?libro=${libro}&cuenta=${coworking.cuenta_id}`);
  expect([await celda(0, 2), await celda(1, 2), await celda(2, 2)]).toEqual(['+ $ 60.000,00', '− $ 60.000,00', '+ $ 100.400,00']);
  expect([await celda(0, 3), await celda(1, 3), await celda(2, 3)]).toEqual(['$ 60.000,00', '$ 0,00 · Al día', '$ 100.400,00']);
  expect(await plano(page.locator('.terceros tfoot'))).toBe('Saldo de la cuenta$ 100.400,00');
  await expect(page.getByText('Las ventas cobradas en el momento no aparecen acá.')).toBeVisible();
  await expect(page.getByText('El cobro no vuelve a sumar al semáforo del monotributo: la venta ya sumó cuando se registró.')).toBeVisible();
  await sinNegativos();

  const detalle = page.locator('.terceros details');
  await expect(detalle).not.toHaveAttribute('open');
  await expect(page.getByText('Clientes · nombre del cliente').first()).toBeHidden();
  await detalle.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(detalle).toHaveAttribute('open');
  await page.keyboard.press('Space');
  await expect(detalle).not.toHaveAttribute('open');
  expect(await detalle.locator('summary').evaluate((e) => getComputedStyle(e).outlineStyle), 'El foco se ve.').not.toBe('none');
  await revisarPantalla(page, '.terceros', 'cliente-ficha', info);

  await page.goto(`/proveedores/${tostadero.id}?libro=${libro}`);
  await expect(saldo).toContainText('Le debés');
  expect(await plano(saldo.locator('.terceros-total'))).toBe('$ 93.600,00');
  await expect(page.locator('.terceros-cabecera')).toContainText('30-71234567-1');
  await expect(page.locator('.terceros-cabecera')).toContainText('Qué le comprás:');
  expect([await celda(0, 2), await celda(1, 2)], 'En proveedores la compra suma y el pago resta.').toEqual(['+ $ 120.000,00', '− $ 26.400,00']);
  expect([await celda(0, 3), await celda(1, 3)]).toEqual(['$ 120.000,00', '$ 93.600,00']);
  await expect(page.getByText('Las compras pagadas en el momento no aparecen acá.')).toBeVisible();
  await expect(page.getByText('Un pago que después aparece en el extracto se cruza con este movimiento y no se registra de nuevo.')).toBeVisible();
  await sinNegativos();
  await revisarPantalla(page, '.terceros', 'proveedor-ficha', info);

  await page.goto(`/clientes/${taller.id}?libro=${libro}`);
  await expect(saldo).toContainText('Saldo a favor del cliente desde el 19/11/2026');
  expect(await celda(0, 3)).toBe('$ 19.600,00 · A favor del cliente');
  await sinNegativos();
  await revisarPantalla(page, '.terceros', 'cliente-a-favor', info);
  await page.goto(`/proveedores/${imprenta.id}?libro=${libro}`);
  await expect(saldo).toContainText('Saldo a favor nuestro desde el 27/11/2026');
  expect(await celda(0, 3)).toBe('$ 5.000,00 · A favor nuestro');
  await sinNegativos();

  for (const [ruta, frase] of [[`/clientes/${academia.id}`, 'No te debe nada.'], [`/proveedores/${limpieza.id}`, 'No le debés nada.']]) {
    await page.goto(`${ruta}?libro=${libro}`);
    await expect(saldo).toContainText(frase);
    await expect(page.getByText('El saldo está en cero. La cuenta y su historial siguen guardados.')).toBeVisible();
  }
  await revisarPantalla(page, '.terceros', 'proveedor-al-dia', info);

  await page.goto(`/clientes/${tostadero.id}?libro=${libro}`);
  await expect(page, 'Un proveedor abierto como cliente va a su ruta.').toHaveURL(`/proveedores/${tostadero.id}?libro=${libro}`);
  await page.goto(`/clientes/${randomUUID()}?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'No encontramos ese cliente' })).toBeVisible();
  await page.goto(`/proveedores/no-es-un-id?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'No encontramos ese proveedor' })).toBeVisible();
});

test('490 · Profesional de solo lectura: consulta Inicio, listas y fichas', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const profesional = await cuentaInventada('Beto Ejemplo');
  const negocio = await prepararNegocio(page, profesional.email);
  const { coworking, tostadero } = await cargarPersonas(page, negocio);
  const contexto = await browser.newContext({ locale: 'es-AR' });
  try {
    const otra = await contexto.newPage();
    await entrarConUsuario(otra, profesional);
    const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(otra) };
    const pendientes = await (await otra.request.get('/api/v1/invitaciones', { headers: cabecera })).json() as { id: string; sujeto_id: string }[];
    const aceptada = await otra.request.post('/api/v1/invitaciones', {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: pendientes.find((i) => i.sujeto_id === negocio.sujeto)!.id },
    });
    expect(aceptada.status()).toBe(201);
    await otra.goto(`/?sujeto=${negocio.sujeto}`);
    await expect(otra.locator('.terceros-inicio').getByRole('article', { name: 'Clientes' })).toContainText('4 clientes');
    await otra.goto(`/clientes?libro=${negocio.libro}`);
    await otra.getByRole('link', { name: /Coworking Ejemplo/ }).click();
    await expect(otra).toHaveURL(`/clientes/${coworking.id}?libro=${negocio.libro}`);
    await expect(otra.getByRole('heading', { name: 'Coworking Ejemplo' })).toBeVisible();
    await otra.goto(`/proveedores/${tostadero.id}?libro=${negocio.libro}`);
    await expect(otra.getByRole('heading', { name: 'Tostadero Ejemplo' })).toBeVisible();
    await expect(otra.locator('.terceros').getByRole('button')).toHaveCount(0);
  } finally {
    await contexto.close();
  }
});

test('490 · Base sin actualizar: avisa sin romper Inicio y no tapa un error de permisos', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { sujeto, libro } = await prepararNegocio(page);
  const aviso = page.getByText('Clientes y proveedores todavía no está habilitado en esta base de pruebas: falta aplicar la actualización de la base de datos.');
  await conPostgres((bd) => bd`alter table public.terceros rename to terceros_ausente`);
  try {
    expect((await page.goto(`/?sujeto=${sujeto}&mes=2026-11`))?.status()).toBe(200);
    await expect(page.locator('.terceros-inicio')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Menú del negocio' })).toBeVisible();
    for (const ruta of ['/clientes', '/proveedores', `/clientes/${randomUUID()}`, `/proveedores/${randomUUID()}`]) {
      await page.goto(`${ruta}?libro=${libro}`);
      await expect(aviso, ruta).toBeVisible();
    }
    await revisarPantalla(page, '.terceros-vacio', 'base-sin-actualizar', info);
    for (const ruta of ['/bandeja', '/cierre', '/plan-de-cuentas', '/movimientos', '/mayor', '/resultado', '/arqueo', '/configuracion/personalizar-menu']) {
      expect((await page.goto(`${ruta}?libro=${libro}`))?.status(), ruta).toBe(200);
      await expect(page.getByRole('heading').first(), ruta).toBeVisible();
    }
    await page.goto(`/clientes?libro=${libro}`);
    await page.getByRole('link', { name: 'Volver al Inicio' }).click();
    await expect(page).toHaveURL(`/?sujeto=${sujeto}`);
  } finally {
    await conPostgres((bd) => bd`alter table public.terceros_ausente rename to terceros`);
  }

  await conPostgres((bd) => bd`revoke select on public.terceros from authenticated`);
  try {
    // Next responde con su pantalla de error; el código queda en el registro de errores.
    for (const ruta of [`/clientes?libro=${libro}`, `/?sujeto=${sujeto}&mes=2026-11`]) {
      await page.goto(ruta);
      await expect(page.getByText('A server error occurred'), 'Un error de permisos no se tapa con el aviso de base sin actualizar.').toBeVisible();
      await expect(aviso).toHaveCount(0);
    }
  } finally {
    await conPostgres((bd) => bd`grant select on public.terceros to authenticated`);
  }
  await page.goto(`/clientes?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Todavía no hay clientes.' })).toBeVisible();
});
