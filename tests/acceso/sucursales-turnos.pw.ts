// EERR 5 (#257) · Pantalla «Sucursales y turnos» en Configuración. Datos inventados (Café Ejemplo).
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { fudoGastosBandeja } from '../../fixtures/fudo-ejemplo';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

const usuarioDeToken = (token: string) =>
  (JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;

async function crearSucursalSql(libro: string, nombre: string, orden: number) {
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.sucursales (libro_id, nombre, orden) values (${libro}, ${nombre}, ${orden}) returning id`);
  return fila;
}

async function crearTurnoSql(libro: string, nombre: string, desde: number, hasta: number, orden: number) {
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.turnos (libro_id, nombre, hora_desde, hora_hasta, orden)
    values (${libro}, ${nombre}, ${desde}, ${hasta}, ${orden}) returning id`);
  return fila;
}

async function mapearCajaSql(libro: string, caja: string, sucursal: string, turno: string | null = null) {
  await conPostgres((bd) => bd`
    insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id)
    values (${libro}, ${caja}, ${sucursal}, ${turno})`);
}

async function preparar(page: Page, conSegundaEmpresa = false) {
  await completarIngreso(page, 'Titular Sucursales');
  const token = await tokenDePrueba(page);
  const headers = { Authorization: `Bearer ${token}` };
  async function escribir(url: string, data: object, esperado = 200) {
    const res = await page.request.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Sucursales', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: negocio.sujeto_id, estructura: ESTRUCTURA,
    ...(conSegundaEmpresa ? { empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }] } } : {}),
  });
  const abrir = async (libro_id: string) => {
    await operar('guardar_mapa_cobro', { libro_id });
    await operar('guardar_stock_inicial', { libro_id, modo: 'despues' });
    await operar('abrir_libro', {
      libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: '100000' }],
    });
  };
  await abrir(negocio.libro_id);
  let otraEmpresa: { sujeto_id: string; libro_id: string } | null = null;
  if (conSegundaEmpresa) {
    const sujetos = await (await page.request.get('/api/v1/sujetos', { headers })).json() as { id: string; nombre: string }[];
    const sujetoPanaderia = sujetos.find((s) => s.nombre === 'Panadería Ejemplo')!;
    const detalle = await (await page.request.get(`/api/v1/sujetos/${sujetoPanaderia.id}`, { headers })).json() as {
      libros: { id: string }[];
    };
    const libroPanaderia = detalle.libros[0].id;
    otraEmpresa = { sujeto_id: sujetoPanaderia.id, libro_id: libroPanaderia };
    await operar('responder_negocio', {
      sujeto_id: sujetoPanaderia.id, lleva_negocio: true, tipo_negocio: 'comercio', nombre: 'Panadería Ejemplo',
      forma: 'persona_humana', datos_fiscales: 'despues',
    });
    await operar('guardar_estructura', { sujeto_id: sujetoPanaderia.id, estructura: ESTRUCTURA });
    await abrir(libroPanaderia);
  }
  const api = `/api/v1/libros/${negocio.libro_id}`;
  async function importarGastos() {
    return escribir(`${api}/importaciones/fudo`, {
      formato: 'fudo_gastos', nombre_archivo: 'gastos-cajas-inventado.xlsx',
      contenido_base64: Buffer.from(await fudoGastosBandeja([
        { id: 'G-257', proveedor: 'Proveedor Inventado', comentario: 'Compra de prueba' },
      ])).toString('base64'),
    }, 201);
  }
  return { token, headers, escribir, operar, libro: negocio.libro_id, sujeto: negocio.sujeto_id, otraEmpresa, importarGastos };
}

const alerta = (page: Page) => page.locator('main').getByRole('alert');
const fila = (page: Page, texto: string) => page.locator('.sst-fila').filter({ has: page.getByText(texto, { exact: true }) });
const caja = (page: Page, nombre: string) => page.locator('.sst-cajas li').filter({ has: page.locator('strong', { hasText: nombre }) });
const boton = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await cambiar.count()) await cambiar.click();
  await expect(cambiar).toHaveCount(0);
}

test('Sucursales y turnos · dueño: alta, edición, baja, horarios, cajas, errores, red y doble clic', async ({ page }, info) => {
  test.setTimeout(240_000);
  const base = await preparar(page);
  const { libro, importarGastos } = base;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/configuracion/sucursales-turnos?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Sucursales y turnos' })).toBeVisible();
  await expect(page.getByText('/ Configuración · Café Ejemplo :')).toBeVisible();
  await expect(page.getByText('Todavía no hay sucursales cargadas.')).toBeVisible();
  await expect(page.getByText('Todavía no hay turnos cargados.')).toBeVisible();

  // Criterio 5: sin cajas de Fudo se dice con texto corto, sin lista vacía.
  await expect(page.getByText('Todavía no hay cajas de Fudo. Cuando importes ventas o gastos, aparecen acá.')).toBeVisible();
  await expect(page.locator('.sst-cajas')).toHaveCount(0);

  // Criterio 1: alta de sucursal y de turno desde la pantalla.
  await page.getByLabel('Nueva sucursal').fill('Centro');
  await boton(page, 'Agregar sucursal').click();
  await expect(page.locator('.sst-mensaje')).toHaveText('Agregado: Centro.');
  await expect(fila(page, 'Centro')).toContainText('Sin caja de Fudo');
  await page.getByLabel('Nuevo turno').fill('Mañana');
  await page.getByLabel('Desde', { exact: true }).selectOption('7');
  await page.getByLabel('Hasta', { exact: true }).selectOption('14');
  await boton(page, 'Agregar turno').click();
  await expect(page.locator('.sst-mensaje')).toHaveText('Agregado: Mañana.');
  await expect(fila(page, 'Mañana')).toContainText('De 07:00 a 14:00');
  const [{ id: centroId }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.sucursales where libro_id = ${libro} and nombre = 'Centro'`);
  const [{ id: mananaId }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.turnos where libro_id = ${libro} and nombre = 'Mañana'`);

  // Se suman una caja importada y una ya asignada por fuera de la pantalla.
  await importarGastos();
  await mapearCajaSql(libro, 'Caja Ya Asignada', centroId, mananaId);
  await page.reload();
  const asignada = caja(page, 'Caja Ya Asignada');
  const importada = caja(page, 'Caja Principal');
  await expect(asignada.locator('select').nth(0)).toHaveValue(centroId);
  await expect(asignada.locator('select').nth(1)).toHaveValue(mananaId);
  await expect(importada.locator('select').nth(0)).toHaveValue('');
  await expect(importada.locator('select').nth(1)).toBeDisabled();
  await expect(importada.getByText('Falta asignar: sus ventas quedan sin sucursal.')).toBeVisible();
  await expect(fila(page, 'Centro')).toContainText('Caja Ya Asignada de Fudo');

  // Criterio 1: agregar otra, editar (nombre repetido y válido), desactivar y reactivar sucursal.
  await page.getByLabel('Nueva sucursal').fill('Norte');
  await boton(page, 'Agregar sucursal').click();
  await expect(page.locator('.sst-mensaje')).toHaveText('Agregado: Norte.');
  await expect(fila(page, 'Norte')).toContainText('Sin caja de Fudo');
  await boton(page, 'Editar Centro').click();
  await expect(page.getByRole('dialog', { name: 'Editar sucursal' })).toBeVisible();
  await expect(page.getByLabel('Nombre')).toBeFocused();
  await page.getByLabel('Nombre').fill('Norte');
  await boton(page, 'Guardar').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Ya existe una sucursal o un turno con ese nombre');
  await expect(page.getByLabel('Nombre')).toHaveValue('Norte');
  await expect(page.getByLabel('Nombre')).toBeFocused();
  await page.getByLabel('Nombre').fill('Centro renovado');
  await boton(page, 'Guardar').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.locator('.sst-mensaje')).toHaveText('Guardado: Centro renovado.');
  await expect(fila(page, 'Centro renovado')).toBeVisible();
  await expect(boton(page, 'Editar Centro renovado')).toBeFocused();
  await boton(page, 'Desactivar Norte').click();
  await expect(fila(page, 'Norte')).toContainText('Inactiva · conserva su historia');
  await expect(boton(page, 'Activar Norte')).toBeVisible();
  await boton(page, 'Activar Norte').click();
  await expect(fila(page, 'Norte')).toContainText('Sin caja de Fudo');
  await expect(boton(page, 'Desactivar Norte')).toBeVisible();

  // Un doble clic no duplica la sucursal (G4).
  await page.getByLabel('Nueva sucursal').fill('Sur');
  await boton(page, 'Agregar sucursal').dblclick();
  await expect(page.locator('.sst-mensaje')).toHaveText('Agregado: Sur.');
  const [cuentaSur] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.sucursales where libro_id = ${libro} and nombre = 'Sur'`);
  expect(cuentaSur.n).toBe(1);

  // Criterio 2: horario entero, superposición con error y valores conservados, cruce de medianoche y 00:00.
  await page.getByLabel('Nuevo turno').fill('Tarde');
  await page.getByLabel('Desde', { exact: true }).selectOption('13');
  await page.getByLabel('Hasta', { exact: true }).selectOption('16');
  await boton(page, 'Agregar turno').click();
  await expect(alerta(page)).toContainText('superpone');
  await expect(page.getByLabel('Nuevo turno')).toHaveValue('Tarde');
  await expect(page.getByLabel('Desde', { exact: true })).toHaveValue('13');
  await expect(page.getByLabel('Hasta', { exact: true })).toHaveValue('16');
  await expect(fila(page, 'Tarde')).toHaveCount(0);
  await page.getByLabel('Desde', { exact: true }).selectOption('14');
  await page.getByLabel('Hasta', { exact: true }).selectOption('22');
  await boton(page, 'Agregar turno').click();
  await expect(fila(page, 'Tarde')).toContainText('De 14:00 a 22:00');
  await page.getByLabel('Nuevo turno').fill('Mañana');
  await page.getByLabel('Desde', { exact: true }).selectOption('0');
  await page.getByLabel('Hasta', { exact: true }).selectOption('7');
  await boton(page, 'Agregar turno').click();
  await expect(alerta(page)).toContainText('Ya existe una sucursal o un turno con ese nombre');
  await expect(page.getByLabel('Nuevo turno')).toHaveValue('Mañana');
  await expect(page.getByLabel('Nuevo turno')).toBeFocused();
  await page.getByLabel('Nuevo turno').fill('Noche');
  await page.getByLabel('Desde', { exact: true }).selectOption('22');
  await page.getByLabel('Hasta', { exact: true }).selectOption('0');
  await boton(page, 'Agregar turno').click();
  await expect(fila(page, 'Noche')).toContainText('De 22:00 a 00:00');
  await boton(page, 'Editar Tarde').click();
  const dialogoTurno = page.getByRole('dialog', { name: 'Editar turno' });
  await expect(dialogoTurno).toBeVisible();
  await dialogoTurno.getByLabel('Nombre').fill('Tarde editada');
  await dialogoTurno.getByLabel('Desde', { exact: true }).selectOption('15');
  await dialogoTurno.getByLabel('Hasta', { exact: true }).selectOption('17');
  await dialogoTurno.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(fila(page, 'Tarde editada')).toContainText('De 15:00 a 17:00');
  await boton(page, 'Desactivar Tarde editada').click();
  await expect(fila(page, 'Tarde editada')).toContainText('Inactiva · conserva su historia · De 15:00 a 17:00');
  await boton(page, 'Activar Tarde editada').click();
  await expect(fila(page, 'Tarde editada')).toContainText('De 15:00 a 17:00');

  // Criterios 3 y 7: error del servidor y corte de red en cajas, sin cambio a medias.
  await expect(importada.locator('select').nth(1)).toBeDisabled();
  await importada.locator('select').nth(0).selectOption({ label: 'Sur' });
  await expect(importada.locator('select').nth(1)).toBeEnabled();
  await expect(importada.getByText('Falta asignar: sus ventas quedan sin sucursal.')).toHaveCount(0);
  await expect(page.locator('.sst-mensaje')).toHaveText('Guardado. Vale para las ventas que importes desde ahora.');
  const surId = await importada.locator('select').nth(0).inputValue();
  await page.route('**/*', (route) => {
    const req = route.request();
    if (req.method() === 'POST' && req.headers()['next-action']) return route.abort();
    return route.continue();
  });
  await importada.locator('select').nth(0).selectOption(centroId);
  await expect(importada.getByRole('alert')).toContainText('No pudimos guardar la asignación');
  await expect(importada.locator('select').nth(0)).toHaveValue(surId);
  await expect(importada.getByRole('alert')).toBeFocused();
  await page.unroute('**/*');
  await importada.locator('select').nth(1).selectOption(mananaId);
  await expect(page.locator('.sst-mensaje')).toHaveText('Guardado. Vale para las ventas que importes desde ahora.');
  await importada.locator('select').nth(1).selectOption('');
  await expect(importada.locator('select').nth(1)).toHaveValue('');
  await expect(page.locator('.sst-mensaje')).toHaveText('Guardado. Vale para las ventas que importes desde ahora.');

  // Criterio 7: corte de red al agregar una sucursal conserva lo escrito y no deja cambio a medias.
  await page.route('**/*', (route) => {
    const req = route.request();
    if (req.method() === 'POST' && req.headers()['next-action']) return route.abort();
    return route.continue();
  });
  await page.getByLabel('Nueva sucursal').fill('Cortada');
  await boton(page, 'Agregar sucursal').click();
  await expect(alerta(page)).toContainText('No pudimos guardar la sucursal');
  await expect(page.getByLabel('Nueva sucursal')).toHaveValue('Cortada');
  await expect(page.getByLabel('Nueva sucursal')).toBeFocused();
  await expect(fila(page, 'Cortada')).toHaveCount(0);
  await page.unroute('**/*');
  await boton(page, 'Agregar sucursal').click();
  await expect(page.locator('.sst-mensaje')).toHaveText('Agregado: Cortada.');
  await expect(fila(page, 'Cortada')).toBeVisible();

  // Teclado y foco del diálogo: Escape cancela y vuelve al botón que lo abrió.
  await boton(page, 'Editar Sur').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Nombre')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(boton(page, 'Editar Sur')).toBeFocused();

  // Criterio 9: 1280 y 375, claro y oscuro, sin desborde y sin que algo tape un botón enfocado.
  for (const [ancho, alto] of [[1280, 900], [375, 812]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${ancho} ${tema}`).toBeLessThanOrEqual(ancho);
      const controles = page.locator('main button:visible, main input:visible, main select:visible');
      for (let i = 0; i < await controles.count(); i += 1) {
        const control = controles.nth(i);
        await control.focus();
        const tapado = await control.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          const boton = document.querySelector('.boton-flotante-finanzas')?.getBoundingClientRect();
          const visible = rect.top >= 0 && rect.bottom <= window.innerHeight && rect.left >= 0 && rect.right <= window.innerWidth;
          const cruza = boton ? !(rect.right <= boton.left || rect.left >= boton.right || rect.bottom <= boton.top || rect.top >= boton.bottom) : false;
          return { visible, cruza };
        });
        expect(tapado, `Control ${i} a ${ancho} ${tema}`).toEqual({ visible: true, cruza: false });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: info.outputPath(`sucursales-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
});

test('Sucursales y turnos · permisos por rol y cambio de empresa sin restos de la anterior', async ({ page, browser }, info) => {
  test.setTimeout(240_000);
  const base = await preparar(page, true);
  const { libro, sujeto, headers, otraEmpresa } = base;
  const centro = await crearSucursalSql(libro, 'Centro', 1);
  const norte = await crearSucursalSql(libro, 'Norte', 2);
  const manana = await crearTurnoSql(libro, 'Mañana', 7, 14, 1);
  await base.importarGastos();
  await mapearCajaSql(libro, 'Caja Principal', centro.id, manana.id);

  // Criterio 8: se escribe y se provoca un error en Café; al cambiar a Panadería no queda nada.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/configuracion/sucursales-turnos?libro=${libro}`);
  await page.getByLabel('Nueva sucursal').fill('Copiado de Café');
  await boton(page, 'Agregar sucursal').click();
  await expect(page.locator('.sst-mensaje')).toHaveText('Agregado: Copiado de Café.');
  await page.getByLabel('Nueva sucursal').fill('Borrador Café');
  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: 'Panadería Ejemplo, Comercio', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/configuracion/sucursales-turnos\\?libro=${otraEmpresa!.libro_id}`));
  await expect(page.getByLabel('Nueva sucursal')).toHaveValue('');
  await expect(page.locator('.sst-mensaje')).toHaveText('');
  await expect(page.getByText('Todavía no hay sucursales cargadas.')).toBeVisible();
  await expect(page.getByText('Centro', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Copiado de Café')).toHaveCount(0);
  await page.getByRole('button', { name: 'Panadería Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: 'Café Ejemplo, Gastronomía', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/configuracion/sucursales-turnos\\?libro=${libro}`));
  await expect(page.getByLabel('Nueva sucursal')).toHaveValue('');
  await expect(page.locator('.sst-mensaje')).toHaveText('');

  const contador = await cuentaInventada('Contador Sucursales');
  const invitacion = await page.request.post(`/api/v1/sujetos/${sujeto}/invitaciones`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: { correo: contador.email },
  });
  expect(invitacion.status(), await invitacion.text()).toBe(201);
  const { id: invitacionId } = await invitacion.json() as { id: string };
  const paginaProfesional = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'es-AR' })).newPage();
  try {
    await entrarConUsuario(paginaProfesional, contador);
    const tokenContador = await tokenDePrueba(paginaProfesional);
    const aceptada = await paginaProfesional.request.post('/api/v1/invitaciones', {
      headers: { Authorization: `Bearer ${tokenContador}`, 'Idempotency-Key': randomUUID() },
      data: { invitacion_id: invitacionId },
    });
    expect(aceptada.status(), await aceptada.text()).toBe(201);
    const permisos = await page.request.patch(`/api/v1/sujetos/${sujeto}/permisos`, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: { usuario_id: usuarioDeToken(tokenContador), permisos: ['ver', 'confirmar_propuestas'] },
    });
    expect(permisos.status(), await permisos.text()).toBe(200);

    await paginaProfesional.setViewportSize({ width: 1280, height: 900 });
    await paginaProfesional.goto(`/configuracion/sucursales-turnos?libro=${libro}`);
    await expect(paginaProfesional.getByRole('heading', { name: 'Sucursales y turnos' })).toBeVisible();
    await expect(paginaProfesional.getByRole('main').getByRole('button')).toHaveCount(0);
    await expect(paginaProfesional.getByLabel('Nueva sucursal')).toHaveCount(0);
    await expect(paginaProfesional.getByLabel('Nuevo turno')).toHaveCount(0);
    await expect(fila(paginaProfesional, 'Centro')).toBeVisible();
    await expect(fila(paginaProfesional, 'Mañana')).toBeVisible();
    const cajaContador = caja(paginaProfesional, 'Caja Principal');
    await expect(cajaContador.locator('select').nth(0)).toBeEnabled();
    await cajaContador.locator('select').nth(0).selectOption({ label: 'Norte' });
    await expect(paginaProfesional.locator('.sst-mensaje')).toHaveText('Guardado. Vale para las ventas que importes desde ahora.');
    await expect(cajaContador.locator('select').nth(0)).toHaveValue(norte.id);
    await expect(cajaContador.locator('select').nth(1)).toBeEnabled();
    await expect(cajaContador.locator('select').nth(1)).toHaveValue(manana.id);
    await paginaProfesional.screenshot({ path: info.outputPath('sucursales-contador.png'), fullPage: true, animations: 'disabled' });
  } finally {
    await paginaProfesional.context().close();
  }

  const lector = await cuentaInventada('Lector Sucursales');
  const invitacionLector = await page.request.post(`/api/v1/sujetos/${sujeto}/invitaciones`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: { correo: lector.email },
  });
  expect(invitacionLector.status(), await invitacionLector.text()).toBe(201);
  const { id: invitacionLectorId } = await invitacionLector.json() as { id: string };
  const paginaLector = await (await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'es-AR' })).newPage();
  try {
    await entrarConUsuario(paginaLector, lector);
    const tokenLector = await tokenDePrueba(paginaLector);
    const aceptada = await paginaLector.request.post('/api/v1/invitaciones', {
      headers: { Authorization: `Bearer ${tokenLector}`, 'Idempotency-Key': randomUUID() },
      data: { invitacion_id: invitacionLectorId },
    });
    expect(aceptada.status(), await aceptada.text()).toBe(201);
    const permisos = await page.request.patch(`/api/v1/sujetos/${sujeto}/permisos`, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: { usuario_id: usuarioDeToken(tokenLector), permisos: ['ver'] },
    });
    expect(permisos.status(), await permisos.text()).toBe(200);

    await paginaLector.setViewportSize({ width: 1280, height: 900 });
    await paginaLector.goto(`/configuracion/sucursales-turnos?libro=${libro}`);
    await expect(paginaLector.getByRole('heading', { name: 'Sucursales y turnos' })).toBeVisible();
    await expect(paginaLector.getByRole('main').getByRole('button')).toHaveCount(0);
    await expect(paginaLector.getByRole('main').getByRole('combobox')).toHaveCount(0);
    await expect(paginaLector.getByRole('main').getByRole('textbox')).toHaveCount(0);
    await expect(paginaLector.getByText('Centro', { exact: true })).toBeVisible();
    const cajaLector = caja(paginaLector, 'Caja Principal');
    await expect(cajaLector).toContainText('Norte');
    await expect(cajaLector).toContainText('Mañana');
    await paginaLector.screenshot({ path: info.outputPath('sucursales-lector.png'), fullPage: true, animations: 'disabled' });
  } finally {
    await paginaLector.context().close();
  }
});

test('Sucursales y turnos · dejar una caja Sin asignar usa el cambio de la ficha 2b (#256)', async ({ page }) => {
  const base = await preparar(page);
  const centro = await crearSucursalSql(base.libro, 'Centro', 1);
  await base.importarGastos();
  await mapearCajaSql(base.libro, 'Caja Principal', centro.id);
  await page.goto(`/configuracion/sucursales-turnos?libro=${base.libro}`);
  const filaCaja = caja(page, 'Caja Principal');
  await filaCaja.locator('select').nth(0).selectOption('');
  await expect(filaCaja.locator('select').nth(0)).toHaveValue('');
  await expect(filaCaja.locator('select').nth(1)).toBeDisabled();
  await expect(filaCaja.getByText('Falta asignar: sus ventas quedan sin sucursal.')).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Guardado.');
  const [mapeos] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.mapeo_cajas_fudo
    where libro_id = ${base.libro} and public.normalizar_nombre(caja_fudo) = public.normalizar_nombre('Caja Principal')`);
  expect(mapeos.n).toBe(0);
});
