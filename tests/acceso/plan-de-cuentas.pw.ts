// #299 · Plan de cuentas B: pantalla de lectura y menú. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
type CuentaApi = {
  id: string; padre_id: string | null; codigo: string; nombre: string; tipo: string; subcuentas: string | null;
  activa: boolean; es_base: boolean; nombre_original: string | null; es_minima: boolean; proteccion: string | null;
};

async function operar(page: Page, token: string, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

async function escribir(page: Page, token: string, metodo: 'post' | 'put' | 'patch', ruta: string, datos: object, estado = 200) {
  const respuesta = await page.request[metodo](ruta, {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), metodo + ' ' + ruta + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(estado);
  return respuesta.json();
}

async function cuentasDe(page: Page, token: string, libro: string) {
  const respuesta = await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers: { Authorization: 'Bearer ' + token } });
  expect(respuesta.status()).toBe(200);
  const lista = await respuesta.json() as CuentaApi[];
  return { lista, porCodigo: (codigo: string) => lista.find((c) => c.codigo === codigo)! };
}

async function prepararNegocio(page: Page, nombre = 'Café Ejemplo', tipo = 'gastronomia') {
  await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  await operar(page, token, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(page, token, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, token, 'responder_negocio', {
    nombre, lleva_negocio: true, tipo_negocio: tipo, forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, token, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operar(page, token, 'guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar(page, token, 'guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar(page, token, 'abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
  const inicial = await cuentasDe(page, token, negocio.libro_id);
  const alquiler = inicial.porCodigo('5.3.01');
  await escribir(page, token, 'put', `/api/v1/cuentas/${alquiler.id}/nombre`, { nombre: 'Alquiler inventado' });
  const propia = await operar(page, token, 'crear_cuenta', {
    cuenta_id: inicial.porCodigo('5.3').id, nombre: 'Alquiler de depósito inventado', moneda: 'ARS',
  }) as { id: string; codigo: string };
  const inactiva = await operar(page, token, 'crear_cuenta', {
    cuenta_id: inicial.porCodigo('5.3').id, nombre: 'Cuenta desactivada inventada', moneda: 'ARS',
  }) as { id: string; codigo: string };
  await escribir(page, token, 'patch', `/api/v1/libros/${negocio.libro_id}/cuentas/${inactiva.id}`, {});
  const mes = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit',
  }).format(new Date());
  await escribir(page, token, 'post', `/api/v1/libros/${negocio.libro_id}/asientos`, {
    fecha: `${mes}-15`, tipo: 'manual', motivo: 'Alquiler inventado',
    renglones: [
      { cuenta_id: alquiler.id, debe: '1500,00' },
      { cuenta_id: inicial.porCodigo('1.1.01.01').id, haber: '1500,00' },
    ],
  }, 201);
  return { token, ...negocio, alquiler, propia, inactiva, inicial };
}

async function sinDesborde(page: Page, ancho: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
}

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  if ((await page.locator('html').getAttribute('data-theme')) === (tema === 'oscuro' ? 'dark' : 'light')) return;
  await page.getByRole('button', { name: tema === 'oscuro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'oscuro' ? 'dark' : 'light');
}

async function aceptarInvitacion(page: Page, sujetoId: string) {
  const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(page) };
  const pendientes = await page.request.get('/api/v1/invitaciones', { headers: cabecera });
  expect(pendientes.status()).toBe(200);
  const invitacion = (await pendientes.json() as { id: string; sujeto_id: string }[])
    .find((item) => item.sujeto_id === sujetoId);
  expect(invitacion, 'La invitación al negocio existe.').toBeDefined();
  await escribir(page, await tokenDePrueba(page), 'post', '/api/v1/invitaciones', { invitacion_id: invitacion!.id }, 201);
}

const usuarioDelToken = (token: string) =>
  (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;

test('Plan de cuentas · árbol, búsqueda, detalle y Libro mayor en claro y oscuro', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, sujeto_id: sujetoId, libro_id: libroId, alquiler, propia, inicial } = await prepararNegocio(page);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });

  await page.goto(`/?sujeto=${encodeURIComponent(sujetoId)}&mes=2026-12`);
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await menu.getByRole('link', { name: 'Plan de cuentas', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${libroId}`));
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();

  // 1 · Cinco rubros y todas las cuentas activas, por código; la inactiva queda oculta por defecto.
  const rubros = page.locator('.plan-rubro');
  await expect(rubros).toHaveCount(5);
  await expect(rubros.locator('.plan-rubro-cab .plan-grupo-nombre')).toHaveText([
    'ACTIVO', 'PASIVO', 'PATRIMONIO NETO', 'INGRESOS', 'EGRESOS',
  ]);
  const cuentas = (await cuentasDe(page, token, libroId)).lista;
  const idsGrupo = new Set(cuentas.map((c) => c.padre_id).filter(Boolean));
  const hojasActivas = cuentas.filter((c) => c.subcuentas !== 'rubro' && !idsGrupo.has(c.id) && c.activa);
  const filas = page.locator('.plan-fila');
  await expect(filas).toHaveCount(hojasActivas.length);
  const filaAlquiler = page.getByRole('button', { name: `Ver detalle de 5.3.01 Alquiler inventado` });
  await expect(filaAlquiler).toContainText('Resultado: Administrativos');
  const filaPropia = page.getByRole('button', { name: `Ver detalle de ${propia.codigo} Alquiler de depósito inventado` });
  await expect(filaPropia).toContainText('Propia');
  await expect(filaPropia).toContainText('Resultado: Administrativos');
  await expect(page.getByRole('button', { name: `Ver detalle de 1.1.01.01 Efectivo en poder (caja)` })).toContainText('Protegida');
  await expect(page.getByRole('button', { name: `Ver detalle de 4.1.01 Ventas de salón` })).toContainText('Protegida');
  await expect(page.getByRole('button', { name: /Cuenta desactivada inventada/ })).toHaveCount(0);

  // Saldos a liquidar (saldo a liquidar de cobros, protegida) y cabecera de grupo con marcas y detalle aparte.
  const filaSaldos = page.getByRole('button', { name: 'Ver detalle de 1.1.01.06 Saldos a liquidar' });
  await expect(filaSaldos).toContainText('Protegida');
  const abrirProtegido = page.getByRole('button', { name: 'Ver detalle de 1.1.05 Otros créditos' });
  const cabProtegido = page.locator('.plan-grupo-cab').filter({ has: abrirProtegido });
  const toggleProtegido = cabProtegido.getByRole('button', { name: '1.1.05 Otros créditos', exact: true });
  await expect(cabProtegido).toContainText('Protegida');
  await expect(cabProtegido.getByRole('button')).toHaveCount(2);
  await expect(toggleProtegido).not.toContainText('Protegida');
  const abrirVacio = page.getByRole('button', { name: 'Ver detalle de 1.1.05.07 Anticipos de utilidades/dividendos' });
  const cabVacio = page.locator('.plan-grupo-cab').filter({ has: abrirVacio });
  await expect(cabVacio).toContainText('Sin cuentas');
  await expect(cabVacio.locator('svg.plan-flecha')).toHaveCount(0);
  await expect(cabVacio.locator('.plan-toggle--quiet')).toHaveCount(1);
  expect(await cabVacio.locator('.plan-toggle').evaluate((e) => getComputedStyle(e).cursor)).toBe('default');

  // Ningún botón de edición en la parte B, ni siquiera para la persona dueña.
  await expect(page.locator('.contenido').getByRole('button', { name: /Renombrar|Desactivar|Reactivar|Agregar cuenta/i })).toHaveCount(0);

  // 2 · Búsqueda sin distinguir mayúsculas ni tildes, conserva foco, abre rubros y cuenta con role=status.
  const buscar = page.getByLabel('Buscar', { exact: true });
  const estado = page.locator('.plan-resumen');
  await buscar.fill('iva');
  await expect(buscar).toBeFocused();
  await expect(estado).toHaveText('6 cuentas encontradas. 1 desactivada oculta.');
  await expect(page.getByRole('button', { name: /1\.1\.05\.03 Retenciones/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /1\.1\.05\.04 IVA crédito fiscal/ })).toBeVisible();
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await expect(estado).toHaveText('7 cuentas encontradas.');
  await expect(page.getByRole('button', { name: /Cuenta desactivada inventada/ })).toContainText('Inactiva');
  await buscar.fill('energia');
  await expect(buscar).toBeFocused();
  await expect(estado).toHaveText('1 cuenta encontrada.');
  await expect(page.getByRole('button', { name: /5\.3\.02 Energía eléctrica/ })).toBeVisible();
  await buscar.fill('zzzz-no-existe');
  await expect(page.locator('.plan-vacio')).toContainText('No encontramos cuentas con «zzzz-no-existe».');
  await expect(estado).toHaveText('0 cuentas encontradas.');
  await buscar.fill('');
  await page.getByLabel('Ver desactivadas', { exact: true }).uncheck();
  await expect(estado).toContainText('Mostrando');

  // 2b · Buscar por nombre de grupo lo muestra desplegado con sus descendientes visibles.
  const activasBajo = (prefijo: string) => cuentas.filter((c) => c.codigo.startsWith(prefijo) && c.activa && !idsGrupo.has(c.id)).length;
  await buscar.fill('disponibilidades');
  await expect(page.getByRole('button', { name: '1.1.01 Disponibilidades', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: `Ver detalle de 1.1.01.01 Efectivo en poder (caja)` })).toBeVisible();
  await expect(estado).toHaveText(`${activasBajo('1.1.01.')} cuentas encontradas. 1 desactivada oculta.`);
  const activasGastos = activasBajo('5.3.');
  await buscar.fill('gastos de funcionamiento');
  await expect(estado).toHaveText(`${activasGastos} cuentas encontradas. 1 desactivada oculta.`);
  await expect(page.getByRole('button', { name: /Cuenta desactivada inventada/ })).toHaveCount(0);
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await expect(estado).toHaveText(`${activasGastos + 1} cuentas encontradas.`);
  await expect(page.getByRole('button', { name: /Cuenta desactivada inventada/ })).toContainText('Inactiva');
  await page.getByLabel('Ver desactivadas', { exact: true }).uncheck();
  await buscar.fill('anticipos de utilidades');
  await expect(page.getByRole('button', { name: 'Ver detalle de 1.1.05.07 Anticipos de utilidades/dividendos' })).toBeVisible();
  await expect(page.locator('.plan-grupo-cab').filter({ hasText: '1.1.05.07' })).toContainText('Sin cuentas');
  await expect(estado).toHaveText('1 grupo encontrado sin cuentas. 1 desactivada oculta.');
  await expect(page.locator('.plan-vacio')).toHaveCount(0);
  await buscar.fill('');

  // Rubros plegables con teclado.
  const toggleActivo = page.locator('.plan-rubro-cab .plan-toggle').first();
  await expect(toggleActivo).toHaveAttribute('aria-expanded', 'true');
  await toggleActivo.focus();
  await page.keyboard.press('Enter');
  await expect(toggleActivo).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: `Ver detalle de 1.1.01.01 Efectivo en poder (caja)` })).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(toggleActivo).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(toggleActivo).toHaveAttribute('aria-expanded', 'false');
  await buscar.fill('efectivo');
  await expect(buscar).toBeFocused();
  await expect(toggleActivo).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: `Ver detalle de 1.1.01.01 Efectivo en poder (caja)` })).toBeVisible();
  await buscar.fill('');

  // 3 · Detalle de una cuenta base renombrada y enlace real al Libro mayor.
  await filaAlquiler.click();
  await expect(page.getByRole('heading', { name: 'Alquiler inventado', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Alquiler inventado', exact: true })).toBeFocused();
  await expect(page.getByText('Nombre en el plan base:')).toContainText('Alquiler');
  await expect(page.locator('.plan-detalle-cab')).toContainText('Del plan base');
  await expect(page.locator('.plan-detalle-cab')).toContainText('Activa');
  const datos = page.locator('.plan-datos');
  await expect(datos).toContainText('5.3.01');
  await expect(datos).toContainText('Egreso');
  await expect(datos).toContainText('5.3 Gastos de funcionamiento');
  await expect(datos).toContainText('Administrativos');
  await expect(datos).toContainText('Lo define el plan base; no se cambia desde acá.');
  await expect(datos).not.toContainText('Cada cuenta de abajo tiene su propio renglón.');
  await expect(datos).toContainText('ARS');
  await expect(page.locator('.contenido').getByRole('button', { name: /Renombrar|Desactivar|Reactivar|Agregar cuenta/i })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('plan-cuentas-detalle-1280-claro.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await sinDesborde(page, 390);
  await page.screenshot({ path: info.outputPath('plan-cuentas-detalle-390-claro.png'), animations: 'disabled', fullPage: true });
  await ponerTema(page, 'oscuro');
  await sinDesborde(page, 390);
  await page.screenshot({ path: info.outputPath('plan-cuentas-detalle-390-oscuro.png'), animations: 'disabled', fullPage: true });
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(filaAlquiler).toBeFocused();
  await expect(toggleActivo).toHaveAttribute('aria-expanded', 'false');
  await filaAlquiler.click();
  await page.getByRole('link', { name: 'Ver movimientos en el Libro mayor' }).click();
  await expect(page).toHaveURL(new RegExp(`/mayor\\?libro=${libroId}&cuenta=${alquiler.id}`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alquiler inventado');
  await expect(page.getByLabel('Cuenta', { exact: true })).toHaveValue(alquiler.id);
  await menu.getByRole('link', { name: 'Plan de cuentas', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${libroId}`));

  // 3b · Detalle de cuenta propia (renglón heredado) y de una protegida (no va al Resultado).
  await filaPropia.click();
  await expect(page.getByRole('heading', { name: 'Alquiler de depósito inventado', exact: true })).toBeFocused();
  await expect(page.locator('.plan-detalle-cab')).toContainText('Propia de este libro');
  await expect(page.locator('.plan-datos')).toContainText('Administrativos');
  await expect(page.locator('.plan-datos')).toContainText('Lo hereda de la cuenta de arriba.');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(filaPropia).toBeFocused();
  const filaCaja = page.getByRole('button', { name: 'Ver detalle de 1.1.01.01 Efectivo en poder (caja)' });
  await filaCaja.click();
  await expect(page.getByRole('heading', { name: 'Efectivo en poder (caja)', exact: true })).toBeFocused();
  await expect(page.locator('.plan-detalle-cab')).toContainText('Cuenta protegida');
  await expect(page.getByRole('note').first()).toContainText('La app la necesita para funcionar');
  await expect(page.locator('.plan-datos')).toContainText('No va al Resultado');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(filaCaja).toBeFocused();

  // 3c · Saldos a liquidar: protegida, detalle y enlace consolidado al Libro mayor.
  await operar(page, token, 'crear_cuenta', {
    libro_id: libroId, tipo_cuenta: 'plataforma_delivery', nombre: 'Delivery de Saldos inventado', moneda: 'ARS',
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await filaSaldos.click();
  const tituloSaldos = page.getByRole('heading', { name: 'Saldos a liquidar', exact: true });
  await expect(tituloSaldos).toBeFocused();
  await expect(page.locator('.plan-detalle-cab')).toContainText('Cuenta protegida');
  await expect(page.getByRole('note').first()).toContainText('no se puede renombrar ni desactivar');
  await expect(page.locator('.plan-movimientos')).toContainText('El Libro mayor de esta cuenta incluye los movimientos de las cuentas de abajo.');
  const linkSaldos = page.getByRole('link', { name: 'Ver movimientos en el Libro mayor' });
  await expect(linkSaldos).toHaveAttribute('href', `/mayor?libro=${libroId}&cuenta=${inicial.porCodigo('1.1.01.06').id}`);
  await linkSaldos.click();
  await expect(page).toHaveURL(new RegExp(`/mayor\\?libro=${libroId}&cuenta=${inicial.porCodigo('1.1.01.06').id}`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Saldos a liquidar');
  await menu.getByRole('link', { name: 'Plan de cuentas', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();

  // 3d · Grupo protegido: detalle propio, foco al volver y sin enlace al mayor en rubro puro.
  await abrirProtegido.click();
  await expect(page.getByRole('heading', { name: 'Otros créditos', exact: true })).toBeFocused();
  await expect(page.locator('.plan-detalle-cab')).toContainText('Cuenta protegida');
  await expect(page.getByRole('link', { name: 'Ver movimientos en el Libro mayor' })).toHaveCount(0);
  await expect(page.locator('.plan-movimientos')).toContainText('agrupa otras cuentas');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(abrirProtegido).toBeFocused();

  // 3e · Grupo vacío y detalle de un grupo de egreso con su texto propio; capturas 1280 y 390.
  await abrirVacio.click();
  await expect(page.getByRole('heading', { name: 'Anticipos de utilidades/dividendos', exact: true })).toBeFocused();
  await expect(page.locator('.plan-movimientos')).toContainText('Todavía no tiene cuentas.');
  await expect(page.getByRole('link', { name: 'Ver movimientos en el Libro mayor' })).toHaveCount(0);
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(abrirVacio).toBeFocused();
  const abrirGastos = page.getByRole('button', { name: 'Ver detalle de 5.3 Gastos de funcionamiento' });
  await abrirGastos.click();
  await expect(page.getByRole('heading', { name: 'Gastos de funcionamiento', exact: true })).toBeFocused();
  const datosGastos = page.locator('.plan-datos');
  await expect(datosGastos).toContainText('Cada cuenta de abajo tiene su propio renglón.');
  await expect(datosGastos).toContainText('Las cuentas nuevas que se creen acá heredan: Administrativos.');
  await expect(datosGastos).not.toContainText('Lo define el plan base');
  await expect(datosGastos).not.toContainText('Lo hereda de la cuenta de arriba.');
  await expect(page.locator('.plan-movimientos')).toContainText('Esta cuenta agrupa otras cuentas. Sus movimientos se consultan en cada cuenta de abajo.');
  await page.screenshot({ path: info.outputPath('plan-cuentas-grupo-5-3-detalle-1280-claro.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await sinDesborde(page, 390);
  await page.screenshot({ path: info.outputPath('plan-cuentas-grupo-5-3-detalle-390-claro.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(abrirGastos).toBeFocused();

  // 3f · Cuenta opcional sin subcuentas: movimientos propios y enlace al Libro mayor.
  const filaProveedores = page.getByRole('button', { name: 'Ver detalle de 2.1.01.01 Proveedores' });
  await filaProveedores.click();
  await expect(page.getByRole('heading', { name: 'Proveedores', exact: true })).toBeFocused();
  await expect(page.locator('.plan-movimientos')).toContainText('Los movimientos de esta cuenta están en el Libro mayor.');
  await expect(page.locator('.plan-movimientos')).not.toContainText('cuentas de abajo');
  await expect(page.getByRole('link', { name: 'Ver movimientos en el Libro mayor' })).toBeVisible();
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(filaProveedores).toBeFocused();

  // Capturas 1280 y 390, claro y oscuro, con cabecera de grupo con marca y control de detalle.
  await buscar.fill('otros créditos');
  await expect(abrirProtegido).toBeVisible();
  await page.screenshot({ path: info.outputPath('plan-cuentas-grupo-1280-claro.png'), animations: 'disabled', fullPage: true });
  await buscar.fill('');
  await page.screenshot({ path: info.outputPath('plan-cuentas-1280-claro.png'), animations: 'disabled', fullPage: true });
  await ponerTema(page, 'oscuro');
  await sinDesborde(page, 1280);
  await page.screenshot({ path: info.outputPath('plan-cuentas-1280-oscuro.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await ponerTema(page, 'claro');
  await sinDesborde(page, 390);
  const chicos = await page.locator('.contenido button:visible, .contenido a:visible').evaluateAll((elementos) =>
    elementos.map((e) => ({ texto: (e.textContent ?? '').trim().slice(0, 30), alto: e.getBoundingClientRect().height }))
      .filter((item) => item.alto < 44));
  expect(chicos, 'Objetivos táctiles de 44 px o más en celular.').toEqual([]);
  expect((await page.locator('label.plan-filtro').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByLabel('Buscar', { exact: true }).fill('otros créditos');
  await expect(page.getByRole('button', { name: 'Ver detalle de 1.1.05 Otros créditos' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('plan-cuentas-grupo-390-claro.png'), animations: 'disabled', fullPage: true });
  await page.getByLabel('Buscar', { exact: true }).fill('');
  await page.screenshot({ path: info.outputPath('plan-cuentas-390-claro.png'), animations: 'disabled', fullPage: true });
  await ponerTema(page, 'oscuro');
  await sinDesborde(page, 390);
  await page.screenshot({ path: info.outputPath('plan-cuentas-390-oscuro.png'), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'claro');
});

test('Plan de cuentas · filtro de desactivadas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro_id: libroId, inactiva } = await prepararNegocio(page);
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  const filaInactiva = page.getByRole('button', { name: `Ver detalle de ${inactiva.codigo} Cuenta desactivada inventada` });
  const verInactivas = page.getByLabel('Ver desactivadas', { exact: true });
  const buscar = page.getByLabel('Buscar', { exact: true });
  const estado = page.locator('.plan-resumen');
  await expect(verInactivas).not.toBeChecked();
  expect(await filaInactiva.count() === 0, 'El filtro de desactivadas viene desmarcado y oculta la cuenta inactiva.').toBe(true);
  await expect(estado).toContainText('1 desactivada oculta.');
  await verInactivas.check();
  await expect(filaInactiva).toBeVisible();
  await expect(filaInactiva).toContainText('Inactiva');
  await expect(estado).not.toContainText('desactivada oculta');
  await buscar.fill('desactivada');
  await filaInactiva.click();
  await expect(page.getByRole('heading', { name: 'Cuenta desactivada inventada', exact: true })).toBeFocused();
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(filaInactiva).toBeFocused();
  await expect(buscar).toHaveValue('desactivada');
  await expect(verInactivas).toBeChecked();
  await buscar.fill('');
  await verInactivas.uncheck();
  await expect(filaInactiva).toHaveCount(0);
});

test('Plan de cuentas · grupo activo con todas sus hijas desactivadas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId } = await prepararNegocio(page);
  const cuentas = await cuentasDe(page, token, libroId);
  const grupo = await operar(page, token, 'crear_cuenta', {
    cuenta_id: cuentas.porCodigo('5.3').id, nombre: 'Grupo activo inventado', moneda: 'ARS',
  }) as { id: string; codigo: string };
  const hija = await operar(page, token, 'crear_cuenta', {
    cuenta_id: grupo.id, nombre: 'Hija desactivada inventada', moneda: 'ARS',
  }) as { id: string; codigo: string };
  await escribir(page, token, 'patch', `/api/v1/libros/${libroId}/cuentas/${hija.id}`, {});
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  const abrirGrupo = page.getByRole('button', { name: `Ver detalle de ${grupo.codigo} Grupo activo inventado` });
  const cabecera = page.locator('.plan-grupo-cab').filter({ has: abrirGrupo });
  expect(await cabecera.count(), 'Un grupo activo con todas sus hijas desactivadas sigue visible con Sin cuentas.').toBe(1);
  await expect(cabecera).toContainText('Sin cuentas');
  await expect(cabecera.locator('svg.plan-flecha')).toHaveCount(0);
  await expect(cabecera.locator('.plan-toggle--quiet')).toHaveCount(1);
  expect(await cabecera.locator('.plan-toggle').evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  await expect(page.getByRole('button', { name: `Ver detalle de ${hija.codigo} Hija desactivada inventada` })).toHaveCount(0);
  const finales = (await cuentasDe(page, token, libroId)).lista;
  const idsGrupo = new Set(finales.map((c) => c.padre_id).filter(Boolean));
  const hojas = finales.filter((c) => c.subcuentas !== 'rubro' && !idsGrupo.has(c.id));
  const activas = hojas.filter((c) => c.activa).length;
  await expect(page.locator('.plan-fila')).toHaveCount(activas);
  await expect(page.locator('.plan-resumen')).toHaveText(`Mostrando ${activas} de ${hojas.length} cuentas. 2 desactivadas ocultas.`);
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await expect(cabecera).toContainText('1 cuenta');
  await expect(page.getByRole('button', { name: `Ver detalle de ${hija.codigo} Hija desactivada inventada` })).toContainText('Inactiva');
});

test('Plan de cuentas · rubro inactivo con marca y sin enlace al mayor', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId } = await prepararNegocio(page);
  const cuentas = await cuentasDe(page, token, libroId);
  // 5.2.01 es cuenta de rol protegida y no se puede desactivar por API; 5.4 tiene hijas desactivables.
  const rubro = cuentas.porCodigo('5.4');
  const hijas = new Map<string, CuentaApi[]>();
  for (const cuenta of cuentas.lista) {
    if (cuenta.padre_id) hijas.set(cuenta.padre_id, [...(hijas.get(cuenta.padre_id) ?? []), cuenta]);
  }
  const apagar = async (id: string): Promise<void> => {
    for (const hija of hijas.get(id) ?? []) await apagar(hija.id);
    if (cuentas.lista.find((cuenta) => cuenta.id === id)?.activa) {
      await escribir(page, token, 'patch', `/api/v1/libros/${libroId}/cuentas/${id}`, {});
    }
  };
  await apagar(rubro.id);
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  const abrir = page.getByRole('button', { name: `Ver detalle de ${rubro.codigo} ${rubro.nombre}` });
  const cabecera = page.locator('.plan-grupo-cab').filter({ has: abrir });
  await expect(cabecera).toContainText('Inactiva');
  await abrir.click();
  await expect(page.getByRole('heading', { name: rubro.nombre, exact: true })).toBeFocused();
  await expect(page.locator('.plan-detalle-cab')).toContainText('Inactiva');
  await expect(page.getByRole('link', { name: 'Ver movimientos en el Libro mayor' })).toHaveCount(0);
  await expect(page.locator('.plan-movimientos')).toContainText('agrupa otras cuentas');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(abrir).toBeFocused();
  await expect(cabecera).toContainText('Inactiva');
});

test('Plan de cuentas · cambio de empresa y solo lectura', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, sujeto_id: sujetoId, libro_id: libroId } = await prepararNegocio(page, 'Café Alfa');
  const cabecera = { Authorization: 'Bearer ' + token };
  const sujetoBeta = await escribir(page, token, 'post', '/api/v1/sujetos', {
    nombre: 'Panadería Beta', tipo: 'persona_humana', cuit: '20111111112',
    condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
  }, 201) as { id: string };
  const detalle = await (await page.request.get(`/api/v1/sujetos/${sujetoBeta.id}`, { headers: cabecera })).json() as {
    libros: { id: string }[];
  };
  const libroBeta = detalle.libros[0].id;
  await escribir(page, token, 'post', `/api/v1/libros/${libroBeta}/cuentas`, {}, 201);
  const cuentasBeta = await cuentasDe(page, token, libroBeta);
  await operar(page, token, 'crear_cuenta', {
    cuenta_id: cuentasBeta.porCodigo('5.3').id, nombre: 'Cuenta Beta inventada', moneda: 'ARS',
  });

  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Café Alfa, empresa activa/ }).click();
  await page.getByRole('link', { name: /Panadería Beta/ }).click();
  await expect(page).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${libroBeta}`));
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Cuenta Beta inventada/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Alquiler de depósito inventado/ })).toHaveCount(0);

  // Solo lectura: aviso visible, sin botones de edición y puede navegar al detalle y al mayor.
  const lector = await cuentaInventada('Lector Inventado');
  const invitacion = await escribir(page, token, 'post', `/api/v1/sujetos/${sujetoId}/invitaciones`, { correo: lector.email }, 201) as { id: string };
  const contexto = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', locale: 'es-AR' });
  try {
    const pagina = await contexto.newPage();
    await entrarConUsuario(pagina, lector);
    await aceptarInvitacion(pagina, sujetoId);
    expect(invitacion.id).toBeTruthy();
    const tokenLector = await tokenDePrueba(pagina);
    await escribir(page, token, 'patch', `/api/v1/sujetos/${sujetoId}/permisos`, {
      usuario_id: usuarioDelToken(tokenLector), permisos: ['ver'],
    });
    await pagina.setViewportSize({ width: 1280, height: 900 });
    await pagina.goto(`/plan-de-cuentas?libro=${libroId}`);
    const menuLector = pagina.getByRole('navigation', { name: 'Menú del negocio' });
    await expect(menuLector.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(menuLector.getByRole('link', { name: /Personalizar menú/ })).toHaveCount(0);
    await expect(pagina.getByRole('note')).toContainText('Solo lectura.');
    await expect(pagina.locator('.contenido').getByRole('button', { name: /Renombrar|Desactivar|Reactivar|Agregar cuenta/i })).toHaveCount(0);
    await pagina.getByLabel('Buscar', { exact: true }).fill('alquiler');
    await expect(pagina.getByRole('button', { name: /Alquiler inventado/ })).toBeVisible();
    await pagina.getByRole('button', { name: /Alquiler inventado/ }).click();
    await expect(pagina.getByRole('link', { name: 'Ver movimientos en el Libro mayor' })).toBeVisible();
    await pagina.getByRole('link', { name: 'Ver movimientos en el Libro mayor' }).click();
    await expect(pagina).toHaveURL(new RegExp(`/mayor\\?libro=${libroId}&cuenta=`));

    // Al quitarle el permiso de lectura, la URL directa ya no muestra cuentas del libro.
    await escribir(page, token, 'patch', `/api/v1/sujetos/${sujetoId}/permisos`, {
      usuario_id: usuarioDelToken(tokenLector), permisos: [],
    });
    await pagina.goto(`/plan-de-cuentas?libro=${libroId}`);
    await expect(pagina).not.toHaveURL(new RegExp('/plan-de-cuentas'));
    await expect(pagina.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toHaveCount(0);
    await expect(pagina.locator('body')).not.toContainText('Alquiler inventado');
  } finally {
    await contexto.close();
  }

  // Una persona sin permiso sobre el libro tampoco entra por URL ni ve sus cuentas.
  const tercero = await cuentaInventada('Tercero Inventado');
  const contextoAjeno = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', locale: 'es-AR' });
  try {
    const paginaAjena = await contextoAjeno.newPage();
    await entrarConUsuario(paginaAjena, tercero);
    await paginaAjena.goto(`/plan-de-cuentas?libro=${libroId}`);
    await expect(paginaAjena).not.toHaveURL(new RegExp('/plan-de-cuentas'));
    await expect(paginaAjena.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toHaveCount(0);
    await expect(paginaAjena.locator('body')).not.toContainText('Alquiler inventado');
  } finally {
    await contextoAjeno.close();
  }
});

test('Plan de cuentas · ítem oculto en Personalizar menú', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId } = await prepararNegocio(page);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await expect(page.locator('[data-item="plan-cuentas"]')).toBeVisible();
  await page.getByRole('button', { name: 'Ocultar Plan de cuentas', exact: true }).click();
  if (await page.getByRole('dialog').count() > 0) {
    await page.getByRole('dialog').getByRole('button', { name: 'Ocultar igual' }).click();
  }
  await expect(page.getByRole('status')).toContainText('Plan de cuentas: oculto en el menú');
  await expect(page.locator('[data-item="plan-cuentas"]')).toHaveText('Mostrar');

  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  expect(await menu.getByRole('link', { name: 'Plan de cuentas', exact: true }).count() > 0,
    'El ítem Plan de cuentas desaparece del menú cuando se oculta en Personalizar menú.').toBe(false);

  // Una empresa con un menú personalizado anterior conserva lo oculto y ve el ítem nuevo.
  await escribir(page, token, 'put', `/api/v1/libros/${libroId}/menu`, { items_ocultos: ['ia'] });
  await page.reload();
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await expect(menu.getByText('Inteligencia artificial', { exact: true })).toHaveCount(0);

  await escribir(page, token, 'put', `/api/v1/libros/${libroId}/menu`, { items_ocultos: [] });
  await page.reload();
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toBeVisible();
});
