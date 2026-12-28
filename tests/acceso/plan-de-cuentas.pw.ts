// #299 · Plan de cuentas B: pantalla de lectura y menú. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const IVA = ['1.1.05.04', '1.1.05.05', '1.1.05.06', '2.1.04.04', '2.1.04.05'];
type CuentaApi = {
  id: string; padre_id: string | null; codigo: string; nombre: string; tipo: string; subcuentas: string | null;
  activa: boolean; es_base: boolean; nombre_original: string | null; es_minima: boolean; proteccion: string | null;
  moneda: string | null;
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

  // 1 · Cinco rubros, cuentas activas por código y las cinco de IVA inactivas; la inactiva propia queda oculta por defecto.
  const rubros = page.locator('.plan-rubro');
  await expect(rubros).toHaveCount(5);
  await expect(rubros.locator('.plan-rubro-cab .plan-grupo-nombre')).toHaveText([
    'ACTIVO', 'PASIVO', 'PATRIMONIO NETO', 'INGRESOS', 'EGRESOS',
  ]);
  const cuentas = (await cuentasDe(page, token, libroId)).lista;
  const porCodigo = new Map(cuentas.map((c) => [c.codigo, c]));
  expect(IVA.map((codigo) => [codigo, porCodigo.get(codigo)?.activa]), 'Las cinco cuentas de IVA de un libro nuevo están inactivas.')
    .toEqual(IVA.map((codigo) => [codigo, false]));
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
  await expect(toggleProtegido).toBeVisible();
  await expect(abrirProtegido).toBeVisible();
  await expect(toggleProtegido).not.toContainText('Protegida');
  const abrirVacio = page.getByRole('button', { name: 'Ver detalle de 1.1.05.07 Anticipos de utilidades/dividendos' });
  const cabVacio = page.locator('.plan-grupo-cab').filter({ has: abrirVacio });
  await expect(cabVacio).toContainText('Sin cuentas');
  await expect(cabVacio.locator('svg.plan-flecha')).toHaveCount(0);
  await expect(cabVacio.locator('.plan-toggle--quiet')).toHaveCount(1);
  expect(await cabVacio.locator('.plan-toggle').evaluate((e) => getComputedStyle(e).cursor)).toBe('default');

  // La persona dueña ve el alta libre en los rubros habilitados.
  await expect(page.getByRole('button', { name: 'Agregar cuenta en 5.3 Gastos de funcionamiento' })).toBeVisible();

  // 2 · Búsqueda sin distinguir mayúsculas ni tildes, conserva foco, abre rubros y cuenta con role=status.
  const buscar = page.getByLabel('Buscar', { exact: true });
  const estado = page.locator('.plan-resumen');
  const pista = page.locator('.plan-pista');
  await buscar.fill('iva');
  await expect(buscar).toBeFocused();
  await expect(estado).toHaveText('1 cuenta encontrada.');
  await expect(pista).toBeVisible();
  await expect(pista).toHaveText('Quedan 6 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.');
  await expect(page.getByRole('button', { name: /1\.1\.05\.03 Retenciones/ })).toBeVisible();
  for (const codigo of IVA) {
    await expect(page.getByRole('button', { name: new RegExp(`${codigo.replaceAll('.', '\\.')} IVA`) })).toHaveCount(0);
  }
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await expect(estado).toHaveText('7 cuentas encontradas.');
  await expect(pista).toBeHidden();
  for (const codigo of IVA) {
    const boton = page.getByRole('button', { name: new RegExp(`${codigo.replaceAll('.', '\\.')} IVA`) });
    await expect(boton).toBeVisible();
    await expect(boton).toContainText('Inactiva');
  }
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
  await expect(estado).toHaveText(`${activasBajo('1.1.01.')} cuentas encontradas.`);
  await expect(pista).toHaveText('Quedan 6 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.');
  const activasGastos = activasBajo('5.3.');
  await buscar.fill('gastos de funcionamiento');
  await expect(estado).toHaveText(`${activasGastos} cuentas encontradas.`);
  await expect(pista).toBeVisible();
  await expect(page.getByRole('button', { name: /Cuenta desactivada inventada/ })).toHaveCount(0);
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await expect(estado).toHaveText(`${activasGastos + 1} cuentas encontradas.`);
  await expect(pista).toBeHidden();
  await expect(page.getByRole('button', { name: /Cuenta desactivada inventada/ })).toContainText('Inactiva');
  await page.getByLabel('Ver desactivadas', { exact: true }).uncheck();
  await buscar.fill('anticipos de utilidades');
  await expect(page.getByRole('button', { name: 'Ver detalle de 1.1.05.07 Anticipos de utilidades/dividendos' })).toBeVisible();
  await expect(page.locator('.plan-grupo-cab').filter({ hasText: '1.1.05.07' })).toContainText('Sin cuentas');
  await expect(estado).toHaveText('1 grupo encontrado sin cuentas.');
  await expect(pista).toHaveText('Quedan 6 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.');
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
  await expect(page.getByRole('button', { name: 'Renombrar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desactivar cuenta', exact: true })).toBeVisible();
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
  expect(await page.locator('.plan-acciones').getByRole('button', { name: /Renombrar|Desactivar|Reactivar/ }).count() === 0,
    'Una cuenta mínima protegida no ofrece Renombrar ni Desactivar.').toBe(true);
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
  const pista = page.locator('.plan-pista');
  await expect(estado).toContainText('Mostrando');
  await expect(estado).not.toContainText('desactivada oculta');
  await expect(pista).toHaveText('Quedan 6 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.');
  // A 375 y 320 px la pista no puede partir palabras entre líneas (p. ej. «Que / da»).
  const palabrasPartidas = () => page.evaluate(() => {
    const pista = document.querySelector('.plan-pista')!;
    const partidas: string[] = [];
    const caminante = document.createTreeWalker(pista, NodeFilter.SHOW_TEXT);
    for (let nodo = caminante.nextNode(); nodo; nodo = caminante.nextNode()) {
      const texto = nodo.textContent ?? '';
      for (const encontrada of texto.matchAll(/\S+/g)) {
        const rango = document.createRange();
        rango.setStart(nodo, encontrada.index!);
        rango.setEnd(nodo, encontrada.index! + encontrada[0].length);
        const lineas = new Set(Array.from(rango.getClientRects())
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => Math.round(r.top + r.height / 2)));
        if (lineas.size > 1) partidas.push(encontrada[0]);
      }
    }
    return partidas;
  });
  const partidas: { ancho: number; palabras: string[] }[] = [];
  for (const ancho of [375, 320]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 720 });
    await expect(pista).toBeVisible();
    partidas.push({ ancho, palabras: await palabrasPartidas() });
  }
  expect(partidas, 'La pista no parte palabras a 375 ni a 320 px.').toEqual([
    { ancho: 375, palabras: [] },
    { ancho: 320, palabras: [] },
  ]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await verInactivas.check();
  await expect(filaInactiva).toBeVisible();
  await expect(filaInactiva).toContainText('Inactiva');
  await expect(pista).toBeHidden();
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
  await expect(page.locator('.plan-resumen')).toHaveText(`Mostrando ${activas} de ${hojas.length} cuentas.`);
  await expect(page.locator('.plan-pista')).toHaveText('Quedan 7 cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.');
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await expect(page.locator('.plan-pista')).toBeHidden();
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
  const { token, sujeto_id: sujetoId, libro_id: libroId, alquiler, propia, inactiva } = await prepararNegocio(page, 'Café Alfa');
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
    const botonesEdicion = /Renombrar|Desactivar|Reactivar|Agregar( una)? cuenta/i;
    const enlacesAlta = /Nueva cuenta/i;
    expect(await pagina.locator('.contenido').getByRole('button', { name: botonesEdicion }).count() === 0,
      'En solo lectura no aparecen botones de edición.').toBe(true);
    expect(await pagina.locator('.contenido').getByRole('link', { name: enlacesAlta }).count() === 0,
      'En solo lectura no aparecen enlaces de alta por tipo.').toBe(true);
    await expect(pagina.getByRole('link', { name: 'Nueva cuenta por tipo', exact: true })).toHaveCount(0);
    await pagina.getByLabel('Buscar', { exact: true }).fill('alquiler');
    await expect(pagina.getByRole('button', { name: /Alquiler inventado/ })).toBeVisible();
    await pagina.getByRole('button', { name: /Alquiler inventado/ }).click();
    await expect(pagina.getByRole('link', { name: 'Ver movimientos en el Libro mayor' })).toBeVisible();
    expect(await pagina.locator('.contenido').getByRole('button', { name: botonesEdicion }).count() === 0,
      'En solo lectura tampoco aparecen botones en el detalle.').toBe(true);
    expect(await pagina.locator('.contenido').getByRole('link', { name: enlacesAlta }).count() === 0,
      'En solo lectura tampoco aparecen enlaces de alta por tipo en el detalle.').toBe(true);
    const urlApi = `/api/v1/libros/${libroId}/cuentas`;
    const cabeceraLector = () => ({ Authorization: 'Bearer ' + tokenLector, 'Idempotency-Key': randomUUID() });
    const rechazos = [
      await pagina.request.put(`/api/v1/cuentas/${alquiler.id}/nombre`, { headers: cabeceraLector(), data: { nombre: 'Nombre prohibido inventado' } }),
      await pagina.request.patch(`${urlApi}/${propia.id}`, { headers: cabeceraLector(), data: {} }),
      await pagina.request.post(`${urlApi}/${inactiva.id}/reactivar`, { headers: cabeceraLector(), data: {} }),
      await pagina.request.post('/app/operaciones/crear_cuenta', { headers: cabeceraLector(), data: { libro_id: libroId, tipo_cuenta: 'plataforma_delivery', nombre: 'Cuenta prohibida inventada' } }),
      await pagina.request.post(`/api/v1/cuentas/${alquiler.id}/subcuentas`, { headers: cabeceraLector(), data: { nombre: 'Cuenta libre prohibida inventada', moneda: 'ARS' } }),
    ];
    expect(rechazos.map((r) => r.status()), 'El servidor rechaza las acciones de un lector.').toEqual([403, 403, 403, 403, 403]);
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

test('Plan de cuentas · fijo en Configuración y fuera de Personalizar menú', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId } = await prepararNegocio(page);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await page.goto(`/configuracion/personalizar-menu?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Personalizar menú', exact: true })).toBeVisible();
  const enMenu = await menu.getByRole('link', { name: 'Plan de cuentas', exact: true }).count();
  expect(enMenu > 0, 'Plan de cuentas queda fijo y visible en el menú.').toBe(true);
  const enPersonalizar = await page.locator('[data-item="plan-cuentas"]').count();
  expect(enPersonalizar === 0, 'Plan de cuentas no se ofrece en Personalizar menú.').toBe(true);
  await expect(page.locator('.personalizar-menu').getByText('Plan de cuentas', { exact: true })).toHaveCount(0);

  const configuracion = menu.locator('section').filter({ has: page.getByRole('heading', { name: 'CONFIGURACIÓN' }) });
  await expect(configuracion.getByRole('link')).toHaveText([
    'Configuración de Fudo', 'Propinas', 'Plan de cuentas', 'Sucursales y turnos', 'Inicio del libro', 'Personalizar menú',
  ]);
  const contabilidad = menu.locator('section').filter({ has: page.getByRole('heading', { name: 'CONTABILIDAD Y REPORTES' }) });
  await expect(contabilidad.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);

  // Una empresa con un menú personalizado anterior conserva lo oculto y ve el ítem fijo en Configuración.
  await escribir(page, token, 'put', `/api/v1/libros/${libroId}/menu`, { items_ocultos: ['ia'] });
  await page.reload();
  const enConfiguracion = configuracion.getByRole('link', { name: 'Plan de cuentas', exact: true });
  await expect(enConfiguracion).toBeVisible();
  await expect(enConfiguracion).toHaveAttribute('href', `/plan-de-cuentas?libro=${libroId}`);
  await expect(menu.getByText('Inteligencia artificial', { exact: true }),
    'Inteligencia artificial sigue oculta cuando el menú la oculta.').toHaveCount(0);
  await enConfiguracion.click();
  await expect(page).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('Plan de cuentas · acceso general al alta por tipo, vuelta y menú activo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId } = await prepararNegocio(page);
  await operar(page, token, 'crear_cuenta', {
    libro_id: libroId, tipo_cuenta: 'plataforma_delivery', nombre: 'Delivery previo inventado', moneda: 'ARS',
  });
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  const acceso = page.locator('.plan-cabecera').getByRole('link', { name: 'Nueva cuenta por tipo', exact: true });
  await expect(acceso).toBeVisible();
  await expect(acceso).toHaveAttribute('href', `/configuracion/cuentas/nueva?libro=${libroId}`);
  const porRubro = page.getByRole('link', { name: 'Nueva cuenta por tipo en 1.1.01.06 Saldos a liquidar' });
  await page.getByLabel('Buscar', { exact: true }).fill('saldos a liquidar');
  await expect(porRubro).toBeVisible();
  await expect(porRubro).toHaveText('Nueva cuenta por tipo');
  await page.getByLabel('Buscar', { exact: true }).fill('');
  await expect(page.getByRole('button', { name: 'Agregar cuenta en 5.3 Gastos de funcionamiento' })).toBeVisible();

  await acceso.click();
  await expect(page).toHaveURL(new RegExp(`/configuracion/cuentas/nueva\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Nueva cuenta', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Plan de cuentas', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Nueva cuenta', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Cancelar', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/plan-de-cuentas\\?libro=${libroId}`));
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
});

test('Plan de cuentas · acciones del dueño: renombrar, desactivar, reactivar y agregar', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId, alquiler, propia } = await prepararNegocio(page);
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();

  // 1 · Renombrar una cuenta base con historial: valida, cierra con Escape, guarda y conserva código y nombre original.
  await page.getByLabel('Buscar', { exact: true }).fill('alquiler inventado');
  const filaAlquiler = page.getByRole('button', { name: 'Ver detalle de 5.3.01 Alquiler inventado' });
  await filaAlquiler.click();
  await expect(page.getByRole('heading', { name: 'Alquiler inventado', exact: true })).toBeFocused();
  const dlg = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Renombrar', exact: true }).click();
  await expect(dlg.getByRole('heading', { name: 'Renombrar cuenta' })).toBeVisible();
  const nombreInput = dlg.getByLabel('Nombre nuevo');
  await expect(nombreInput).toHaveValue('Alquiler inventado');
  await nombreInput.fill('   ');
  await dlg.getByRole('button', { name: 'Guardar nombre' }).click();
  await expect(dlg.getByRole('alert')).toContainText('1 a 120 caracteres');
  await nombreInput.fill('Alquiler renombrado inventado');
  await expect(nombreInput).toBeFocused();
  await page.screenshot({ path: info.outputPath('plan-cuentas-acciones-renombrar-1280-claro.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Renombrar', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Renombrar', exact: true }).click();
  await dlg.getByLabel('Nombre nuevo').fill('Alquiler renombrado inventado');
  await dlg.getByRole('button', { name: 'Guardar nombre' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Nombre guardado: Alquiler renombrado inventado.');
  await expect(page.getByRole('heading', { name: 'Alquiler renombrado inventado', exact: true })).toBeVisible();
  await expect(page.locator('.plan-detalle-cab')).toContainText('5.3.01');
  await expect(page.getByText('Nombre en el plan base:')).toContainText('Alquiler');
  expect((await cuentasDe(page, token, libroId)).porCodigo('5.3.01')).toMatchObject({
    id: alquiler.id, nombre: 'Alquiler renombrado inventado', nombre_original: 'Alquiler',
  });
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(page.locator('.plan-resumen')).not.toContainText('Nombre guardado');
  await page.getByLabel('Buscar', { exact: true }).fill('');

  // 2 · Desactivar y reactivar una cuenta propia, con Escape, foco, aviso y resultado guardado.
  const filaPropia = page.getByRole('button', { name: `Ver detalle de ${propia.codigo} Alquiler de depósito inventado` });
  await filaPropia.click();
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('heading', { name: 'Desactivar cuenta' })).toBeVisible();
  await expect(dlg).toContainText('no se puede elegir en movimientos nuevos');
  await expect(dlg).toContainText('conserva');
  await expect(dlg).toContainText('reactivar');
  await page.screenshot({ path: info.outputPath('plan-cuentas-acciones-desactivar-1280-claro.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Desactivar cuenta', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await dlg.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Cuenta desactivada: Alquiler de depósito inventado.');
  await expect(page.getByRole('heading', { name: 'Alquiler de depósito inventado', exact: true })).toBeFocused();
  await expect(page.locator('.plan-detalle-cab')).toContainText('Inactiva');
  await expect(page.getByRole('button', { name: 'Reactivar cuenta', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desactivar cuenta', exact: true })).toHaveCount(0);
  expect((await cuentasDe(page, token, libroId)).porCodigo(propia.codigo).activa).toBe(false);
  await page.screenshot({ path: info.outputPath('plan-cuentas-acciones-inactiva-1280-claro.png'), animations: 'disabled', fullPage: true });
  await ponerTema(page, 'oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await sinDesborde(page, 390);
  await page.getByRole('button', { name: 'Reactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('heading', { name: 'Reactivar cuenta' })).toBeVisible();
  await expect(dlg).toContainText('mismo código, nombre y renglón');
  await expect(dlg).toContainText('no reactiva el rubro de arriba');
  await page.screenshot({ path: info.outputPath('plan-cuentas-acciones-reactivar-390-oscuro.png'), animations: 'disabled' });
  await dlg.getByRole('button', { name: 'Reactivar cuenta', exact: true }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Cuenta reactivada: Alquiler de depósito inventado.');
  await expect(page.getByRole('heading', { name: 'Alquiler de depósito inventado', exact: true })).toBeFocused();
  await expect(page.locator('.plan-detalle-cab')).toContainText('Activa');
  expect((await cuentasDe(page, token, libroId)).porCodigo(propia.codigo).activa).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'claro');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await expect(page.locator('.plan-resumen')).not.toContainText('Cuenta reactivada');

  // 3 · Agregar cuenta: alta libre, código estimado, renglón heredado, moneda, doble envío y enlace de alta por tipo.
  const agregarHeader = page.getByRole('button', { name: 'Agregar cuenta en 5.3 Gastos de funcionamiento' });
  await agregarHeader.click();
  await expect(dlg.getByRole('heading', { name: 'Nueva cuenta en 5.3 Gastos de funcionamiento' })).toBeVisible();
  await expect(dlg.locator('.plan-previa')).toContainText('5.3.52');
  await expect(dlg.locator('.plan-previa')).toContainText('lo confirma el sistema al guardar');
  await expect(dlg.locator('.plan-previa')).toContainText('Administrativos');
  await expect(dlg.locator('.plan-previa')).toContainText('no se cambia después');
  await expect(dlg.getByLabel('Moneda')).toHaveValue('ARS');
  await page.screenshot({ path: info.outputPath('plan-cuentas-acciones-agregar-1280-claro.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(agregarHeader).toBeFocused();
  await page.getByRole('button', { name: 'Ver detalle de 5.3 Gastos de funcionamiento' }).click();
  await expect(page.getByRole('heading', { name: 'Gastos de funcionamiento', exact: true })).toBeFocused();
  await expect(page.locator('.plan-aviso')).toHaveText('');
  await expect(page.locator('.plan-aviso')).toHaveCSS('position', 'absolute');
  await ponerTema(page, 'oscuro');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Agregar una cuenta', exact: true }).click();
  const nombreNueva = 'Limpieza de vidrieras inventada';
  await dlg.getByLabel('Nombre', { exact: true }).fill(nombreNueva);
  await dlg.getByLabel('Moneda').selectOption('USD');
  await sinDesborde(page, 390);
  await page.screenshot({ path: info.outputPath('plan-cuentas-acciones-agregar-390-oscuro.png'), animations: 'disabled' });
  await dlg.getByRole('button', { name: 'Crear cuenta' }).evaluate((button) => {
    const b = button as HTMLButtonElement;
    b.click();
    b.click();
  });
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText(`Cuenta creada: 5.3.52 ${nombreNueva}.`);
  await expect(page.getByRole('button', { name: 'Agregar una cuenta', exact: true })).toBeFocused();
  const finales = await cuentasDe(page, token, libroId);
  const creadas = finales.lista.filter((c) => c.nombre === nombreNueva);
  expect(creadas, 'El doble envío no duplica la cuenta.').toHaveLength(1);
  expect(creadas[0]).toMatchObject({ codigo: '5.3.52', activa: true, es_base: false, moneda: 'USD' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'claro');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await page.getByLabel('Buscar', { exact: true }).fill('limpieza de vidrieras');
  const filaNueva = page.getByRole('button', { name: `Ver detalle de 5.3.52 ${nombreNueva}` });
  await expect(filaNueva).toContainText('Propia');
  await expect(filaNueva).toContainText('Resultado: Administrativos');
  await filaNueva.click();
  await expect(page.getByRole('heading', { name: nombreNueva, exact: true })).toBeFocused();
  await expect(page.locator('.plan-detalle-cab').getByRole('link', { name: 'Nueva cuenta por tipo', exact: true })).toHaveCount(0);
  await expect(page.locator('.plan-detalle-cab').getByRole('button', { name: /Agregar una cuenta|Agregar cuenta/i })).toHaveCount(0);
  for (const [ancho, tema] of [[1280, 'claro'], [1280, 'oscuro'], [390, 'claro'], [390, 'oscuro']] as const) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
    await ponerTema(page, tema);
    await sinDesborde(page, ancho);
    await page.screenshot({ path: info.outputPath(`plan-cuentas-detalle-hoja-${ancho}-${tema}.png`), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'claro');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await operar(page, token, 'crear_cuenta', {
    libro_id: libroId, tipo_cuenta: 'plataforma_delivery', nombre: 'Delivery de tipo inventado', moneda: 'ARS',
  });
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await page.getByLabel('Buscar', { exact: true }).fill('saldos a liquidar');
  await expect(page.getByRole('link', { name: 'Nueva cuenta por tipo en 1.1.01.06 Saldos a liquidar' })).toBeVisible();
  for (const [ancho, tema] of [[1280, 'claro'], [1280, 'oscuro'], [390, 'claro'], [390, 'oscuro']] as const) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
    await ponerTema(page, tema);
    await sinDesborde(page, ancho);
    await page.screenshot({ path: info.outputPath(`plan-cuentas-alta-por-tipo-${ancho}-${tema}.png`), animations: 'disabled', fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'claro');
  await page.getByRole('button', { name: 'Ver detalle de 1.1.01.06 Saldos a liquidar' }).click();
  const linkAltaTipo = page.locator('.plan-detalle-cab').getByRole('link', { name: 'Nueva cuenta por tipo', exact: true });
  await expect(linkAltaTipo).toHaveAttribute('href', `/configuracion/cuentas/nueva?libro=${libroId}`);
  await expect(page.locator('.plan-detalle-cab').getByRole('button', { name: /Agregar una cuenta|Agregar cuenta/i })).toHaveCount(0);
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await page.getByLabel('Buscar', { exact: true }).fill('proveedores');
  await page.getByRole('button', { name: 'Ver detalle de 2.1.01.01 Proveedores' }).click();
  // #469 habilitó el tipo de cuenta Proveedores: la base 2.1.01.01 ya ofrece alta por tipo.
  await expect(page.locator('.plan-detalle-cab').getByRole('link', { name: 'Nueva cuenta por tipo', exact: true }))
    .toHaveAttribute('href', `/configuracion/cuentas/nueva?libro=${libroId}`);
  await expect(page.locator('.plan-detalle-cab').getByRole('button', { name: /Agregar una cuenta|Agregar cuenta/i })).toHaveCount(0);
});

test('Plan de cuentas · motivos de desactivación y reactivación', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId, inicial, inactiva } = await prepararNegocio(page);
  const dlg = page.getByRole('dialog');
  const abrirDetalle = async (nombre: string, texto: string) => {
    await page.goto(`/plan-de-cuentas?libro=${libroId}`);
    await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
    await page.getByLabel('Buscar', { exact: true }).fill(texto);
    await page.getByRole('button', { name: `Ver detalle de ${nombre}` }).click();
  };

  // Rubro con cuentas activas en un nivel más abajo, también con Ver desactivadas y búsqueda activa.
  await abrirDetalle('5 EGRESOS', 'egresos');
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('heading', { name: 'No se puede desactivar 5 EGRESOS' })).toBeVisible();
  await expect(dlg.locator('.plan-dialogo-cuenta')).toHaveCount(0);
  await expect(dlg.getByRole('alert')).toContainText('Tiene cuentas activas adentro:');
  await expect(dlg.getByRole('alert')).toContainText(/y \d+ más/);
  await expect(dlg.getByRole('alert')).toContainText('Desactivá primero esas cuentas.');
  await expect(dlg).not.toContainText('Podés ver sus movimientos en el Libro mayor.');
  await page.keyboard.press('Escape');
  for (const [ancho, tema] of [[1280, 'claro'], [1280, 'oscuro'], [390, 'claro'], [390, 'oscuro']] as const) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
    await ponerTema(page, tema);
    await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
    await expect(dlg.getByRole('alert')).toContainText('Tiene cuentas activas adentro:');
    await sinDesborde(page, ancho);
    await page.screenshot({ path: info.outputPath(`plan-cuentas-bloqueo-rubro-${ancho}-${tema}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'claro');
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await page.getByLabel('Buscar', { exact: true }).fill('energia');
  await expect(page.getByRole('button', { name: 'Ver detalle de 5 EGRESOS' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver detalle de 5 EGRESOS' }).click();
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('alert')).toContainText('Tiene cuentas activas adentro:');
  await expect(dlg.getByRole('alert')).toContainText('Desactivá primero esas cuentas.');
  await expect(dlg).not.toContainText('Podés ver sus movimientos en el Libro mayor.');
  await page.keyboard.press('Escape');
  expect((await cuentasDe(page, token, libroId)).porCodigo('5').activa).toBe(true);

  // Cuenta con rol protegido: conserva Renombrar pero no ofrece Desactivar.
  await abrirDetalle('4.1.01 Ventas de salón', 'ventas de salon');
  await expect(page.getByRole('button', { name: 'Renombrar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Desactivar cuenta', exact: true })).toHaveCount(0);
  await expect(page.getByRole('note').first()).toContainText('no se puede desactivar');

  // Usada en el mapa de cobro.
  const cuentaMapa = await operar(page, token, 'crear_cuenta', {
    cuenta_id: inicial.porCodigo('5.3').id, nombre: 'Cuenta en mapa inventada', moneda: 'ARS',
  }) as { id: string; codigo: string };
  await conPostgres(async (bd) => {
    await bd`insert into public.mapas_cobro (libro_id, caminos) values (${libroId}, '[]'::jsonb) on conflict (libro_id) do nothing`;
    await bd`insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id)
      values (${libroId}, 'mercado_pago', 1, 'Nodo mapa inventado', ${cuentaMapa.id})`;
  });
  await abrirDetalle(`${cuentaMapa.codigo} Cuenta en mapa inventada`, 'cuenta en mapa');
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('alert')).toContainText('Se usa en el mapa de cobro. Cambiá ese mapa para que use otra cuenta y volvé a intentar.');
  await page.keyboard.press('Escape');
  expect((await cuentasDe(page, token, libroId)).porCodigo(cuentaMapa.codigo).activa).toBe(true);

  // Con saldo (cuenta de activo no protegida).
  const mes = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit' }).format(new Date());
  await escribir(page, token, 'post', `/api/v1/libros/${libroId}/asientos`, {
    fecha: `${mes}-15`, tipo: 'manual', motivo: 'Saldo inventado en pesos',
    renglones: [
      { cuenta_id: inicial.porCodigo('1.1.01.04').id, debe: '100,00' },
      { cuenta_id: inicial.porCodigo('1.1.01.01').id, haber: '100,00' },
    ],
  }, 201);
  await abrirDetalle('1.1.01.04 Cajas de locales', 'cajas de locales');
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('alert')).toContainText('Tiene saldo. Para desactivarla, primero tiene que quedar en cero.');
  await page.keyboard.press('Escape');

  // Movimientos en meses abiertos: el servidor rechaza y se muestra su mensaje.
  await abrirDetalle('5.3.01 Alquiler inventado', 'alquiler inventado');
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await dlg.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('heading', { name: 'No se puede desactivar 5.3.01 Alquiler inventado' })).toBeVisible();
  await expect(dlg.getByRole('alert')).toContainText('La cuenta tiene movimientos en meses abiertos. Cerrá esos meses antes de desactivarla.');
  await page.keyboard.press('Escape');
  expect((await cuentasDe(page, token, libroId)).porCodigo('5.3.01').activa).toBe(true);

  // Propuesta pendiente que la usa.
  const cuentaPropuesta = await operar(page, token, 'crear_cuenta', {
    cuenta_id: inicial.porCodigo('5.3').id, nombre: 'Gasto con propuesta inventada', moneda: 'ARS',
  }) as { id: string; codigo: string };
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      const [imp] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
        values (${libroId}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'inventado.csv', ${inicial.porCodigo('1.1.01.01').id}, 1,
          ${usuarioDelToken(token)}, 'persona', 'app') returning id`;
      await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
        values (${libroId}, ${imp.id}, 2, '2026-11-10', 'Propuesta inventada', 'salida', 1000, ${inicial.porCodigo('1.1.01.01').id}, ${cuentaPropuesta.id})`;
    });
  });
  await abrirDetalle(`${cuentaPropuesta.codigo} Gasto con propuesta inventada`, 'gasto con propuesta');
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await dlg.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('alert')).toContainText('La cuenta tiene propuestas pendientes en la bandeja. Resolvelas antes de desactivarla.');
  await page.keyboard.press('Escape');
  expect((await cuentasDe(page, token, libroId)).porCodigo(cuentaPropuesta.codigo).activa).toBe(true);

  // Regla activa que la usa.
  const cuentaRegla = await operar(page, token, 'crear_cuenta', {
    cuenta_id: inicial.porCodigo('5.3').id, nombre: 'Gasto con regla inventada', moneda: 'ARS',
  }) as { id: string; codigo: string };
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({
      sub: usuarioDelToken(token), role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
    })}, true)`;
    await tx`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
      values (${libroId}, 'concepto', 'regla inventada', ${cuentaRegla.id}, ${usuarioDelToken(token)})`;
  }));
  await abrirDetalle(`${cuentaRegla.codigo} Gasto con regla inventada`, 'gasto con regla');
  await page.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await dlg.getByRole('button', { name: 'Desactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('alert')).toContainText('La cuenta está usada en una regla activa. Desactivá la regla antes de desactivar la cuenta.');
  await page.keyboard.press('Escape');
  expect((await cuentasDe(page, token, libroId)).porCodigo(cuentaRegla.codigo).activa).toBe(true);

  // Reactivar con el rubro de arriba inactivo: no se reactiva solo y se muestra el motivo.
  const grupo = await operar(page, token, 'crear_cuenta', {
    cuenta_id: inicial.porCodigo('5.3').id, nombre: 'Grupo a reactivar inventado', moneda: 'ARS',
  }) as { id: string; codigo: string };
  const hija = await operar(page, token, 'crear_cuenta', {
    cuenta_id: grupo.id, nombre: 'Cuenta hija a reactivar inventada', moneda: 'ARS',
  }) as { id: string; codigo: string };
  await escribir(page, token, 'patch', `/api/v1/libros/${libroId}/cuentas/${hija.id}`, {});
  await escribir(page, token, 'patch', `/api/v1/libros/${libroId}/cuentas/${grupo.id}`, {});
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await page.getByLabel('Buscar', { exact: true }).fill('cuenta hija a reactivar');
  await page.getByRole('button', { name: `Ver detalle de ${hija.codigo} Cuenta hija a reactivar inventada` }).click();
  await page.getByRole('button', { name: 'Reactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('heading', { name: `No se puede reactivar ${hija.codigo} Cuenta hija a reactivar inventada` })).toBeVisible();
  await expect(dlg.getByRole('alert')).toContainText(`El rubro de arriba (${grupo.codigo} Grupo a reactivar inventado) está inactivo. Primero reactivá ese rubro y después esta cuenta.`);
  await page.keyboard.press('Escape');
  expect((await cuentasDe(page, token, libroId)).porCodigo(hija.codigo).activa).toBe(false);

  // Reactivar rechazado por el servidor: la cuenta ya fue reactivada mientras el diálogo estaba abierto.
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await page.getByLabel('Buscar', { exact: true }).fill('cuenta desactivada inventada');
  await page.getByRole('button', { name: `Ver detalle de ${inactiva.codigo} Cuenta desactivada inventada` }).click();
  await page.getByRole('button', { name: 'Reactivar cuenta', exact: true }).click();
  await escribir(page, token, 'post', `/api/v1/libros/${libroId}/cuentas/${inactiva.id}/reactivar`, {});
  await dlg.getByRole('button', { name: 'Reactivar cuenta', exact: true }).click();
  await expect(dlg.getByRole('heading', { name: `No se puede reactivar ${inactiva.codigo} Cuenta desactivada inventada` })).toBeVisible();
  await expect(dlg.locator('.plan-dialogo-cuenta')).toHaveCount(0);
  await expect(dlg.getByRole('alert')).toContainText('ya está activa');
  await expect(dlg).not.toContainText('sigue inactiva');
  await page.keyboard.press('Escape');
  expect((await cuentasDe(page, token, libroId)).porCodigo(inactiva.codigo).activa).toBe(true);
});

test('Plan de cuentas · corte de red: diálogo destrabado y reintento sin duplicar', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroId } = await prepararNegocio(page);
  await page.goto(`/plan-de-cuentas?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Plan de cuentas', exact: true })).toBeVisible();
  const dlg = page.getByRole('dialog');

  // 1 · Renombrar con corte total de red: aviso, botones habilitados, Escape cierra y devuelve el foco.
  let cortar = false;
  await page.route('**/plan-de-cuentas**', async (route) => {
    if (route.request().method() !== 'POST' || !cortar) return route.continue();
    cortar = false;
    await route.abort();
  });
  await page.getByLabel('Buscar', { exact: true }).fill('alquiler inventado');
  await page.getByRole('button', { name: 'Ver detalle de 5.3.01 Alquiler inventado' }).click();
  for (const [ancho, tema] of [[1280, 'claro'], [1280, 'oscuro'], [390, 'claro'], [390, 'oscuro']] as const) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
    await ponerTema(page, tema);
    await page.getByRole('button', { name: 'Renombrar', exact: true }).click();
    await dlg.getByLabel('Nombre nuevo').fill('Alquiler con corte inventado');
    cortar = true;
    await dlg.getByRole('button', { name: 'Guardar nombre' }).click();
    await expect(dlg.getByRole('alert')).toContainText('No pudimos guardar el cambio. Probá de nuevo.');
    await expect(dlg.getByRole('button', { name: 'Guardar nombre' })).toBeEnabled();
    await expect(dlg.getByRole('button', { name: 'Cancelar' })).toBeEnabled();
    await sinDesborde(page, ancho);
    await page.screenshot({ path: info.outputPath(`plan-cuentas-error-red-${ancho}-${tema}.png`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Renombrar', exact: true })).toBeFocused();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'claro');
  await page.unroute('**/plan-de-cuentas**');
  await page.getByRole('button', { name: 'Renombrar', exact: true }).click();
  await dlg.getByLabel('Nombre nuevo').fill('Alquiler con corte inventado');
  await dlg.getByRole('button', { name: 'Guardar nombre' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Alquiler con corte inventado', exact: true })).toBeVisible();

  // 2 · Agregar: el servidor procesa pero se pierde la respuesta; reintentar en el mismo diálogo conserva la clave.
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await page.getByLabel('Buscar', { exact: true }).fill('gastos de funcionamiento');
  await page.getByRole('button', { name: 'Ver detalle de 5.3 Gastos de funcionamiento' }).click();
  let primera = true;
  await page.route('**/plan-de-cuentas**', async (route) => {
    if (route.request().method() !== 'POST' || !primera) return route.continue();
    primera = false;
    await route.fetch();
    await route.abort();
  });
  await page.getByRole('button', { name: 'Agregar una cuenta', exact: true }).click();
  const nombre = 'Cuenta con red cortada inventada';
  await dlg.getByLabel('Nombre', { exact: true }).fill(nombre);
  await dlg.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(dlg.getByRole('alert')).toContainText('No pudimos guardar el cambio. Probá de nuevo.');
  await expect(dlg.getByRole('button', { name: 'Crear cuenta' })).toBeEnabled();
  expect((await cuentasDe(page, token, libroId)).lista.filter((c) => c.nombre === nombre)).toHaveLength(1);
  await dlg.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText(nombre);
  expect((await cuentasDe(page, token, libroId)).lista.filter((c) => c.nombre === nombre),
    'El reintento con la misma clave no duplica la cuenta.').toHaveLength(1);
  await page.unroute('**/plan-de-cuentas**');
});

test('Plan de cuentas · coherencia entre empresas del mismo dueño', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { token, libro_id: libroA } = await prepararNegocio(page, 'Café Alfa');
  const sujetoB = await escribir(page, token, 'post', '/api/v1/sujetos', {
    nombre: 'Panadería Beta', tipo: 'persona_humana', cuit: '20111111112',
    condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
  }, 201) as { id: string };
  const detalle = await (await page.request.get(`/api/v1/sujetos/${sujetoB.id}`, { headers: { Authorization: 'Bearer ' + token } })).json() as {
    libros: { id: string }[];
  };
  const libroB = detalle.libros[0].id;
  await escribir(page, token, 'post', `/api/v1/libros/${libroB}/cuentas`, {}, 201);
  const nombreB = (await cuentasDe(page, token, libroB)).porCodigo('5.3.01').nombre;
  let cruzar = false;
  let reemplazo = false;
  await page.route('**/plan-de-cuentas**', async (route) => {
    if (!cruzar || route.request().method() !== 'POST') return route.continue();
    cruzar = false;
    const body = route.request().postData() ?? '';
    if (!body.includes(libroA)) return route.continue();
    reemplazo = true;
    return route.continue({ postData: body.replaceAll(libroA, libroB) });
  });
  await page.goto(`/plan-de-cuentas?libro=${libroA}`);
  await page.getByLabel('Buscar', { exact: true }).fill('alquiler inventado');
  await page.getByRole('button', { name: 'Ver detalle de 5.3.01 Alquiler inventado' }).click();
  const dlg = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Renombrar', exact: true }).click();
  await dlg.getByLabel('Nombre nuevo').fill('Nombre cruzado inventado');
  cruzar = true;
  await dlg.getByRole('button', { name: 'Guardar nombre' }).click();
  await expect(dlg.getByRole('alert')).toContainText('La cuenta no pertenece al libro.');
  expect(reemplazo, 'La petición cambió el libro declarado por la otra empresa.').toBe(true);
  expect((await cuentasDe(page, token, libroA)).porCodigo('5.3.01').nombre).toBe('Alquiler inventado');
  expect((await cuentasDe(page, token, libroB)).porCodigo('5.3.01').nombre).toBe(nombreB);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '← Volver al plan de cuentas' }).click();
  await page.getByLabel('Buscar', { exact: true }).fill('gastos de funcionamiento');
  await page.getByRole('button', { name: 'Ver detalle de 5.3 Gastos de funcionamiento' }).click();
  await page.getByRole('button', { name: 'Agregar una cuenta', exact: true }).click();
  await dlg.getByLabel('Nombre', { exact: true }).fill('Cuenta cruzada inventada');
  cruzar = true;
  reemplazo = false;
  await dlg.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(dlg.getByRole('alert')).toContainText('El rubro no pertenece al libro.');
  expect(reemplazo).toBe(true);
  expect((await cuentasDe(page, token, libroA)).lista.some((c) => c.nombre === 'Cuenta cruzada inventada')).toBe(false);
  expect((await cuentasDe(page, token, libroB)).lista.some((c) => c.nombre === 'Cuenta cruzada inventada')).toBe(false);
  await page.unroute('**/plan-de-cuentas**');
});
