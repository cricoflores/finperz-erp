// R0-A · pantallas del cuestionario de entrada (pasos 1 a 3). Datos inventados: Ana, Café Ejemplo, CUIT 20-12345678-6.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, cuentaInventada, tokenDePrueba } from './ayudas';

const cuitPersona = '20-12345678-6';
const cuitSociedad = '30-71234567-1';

async function operar(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion).toBe(200);
}

async function cuestionario(page: Page) {
  const respuesta = await page.request.get('/api/v1/cuestionario', { headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) } });
  expect(respuesta.status()).toBe(200);
  return respuesta.json();
}

async function elegir(page: Page, grupo: string, opcion: string) {
  await page.getByRole('group', { name: grupo }).getByRole('radio', { name: new RegExp('^' + opcion + '(?![A-Za-zÁ-ú])') }).check();
}

async function hastaElPaso(page: Page, paso: 'vos' | 'finanzas' | 'negocio') {
  await completarIngreso(page);
  if (paso !== 'vos') await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  if (paso === 'negocio') await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false });
  await page.goto('/empezar/' + paso);
}

function luminancia(color: string) {
  const [r, g, b] = (color.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((valor) => {
    const canal = parseFloat(valor) / 255;
    return canal <= 0.03928 ? canal / 12.92 : ((canal + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contraste = (a: string, b: string) => {
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (oscuro + 0.05);
};

async function contrasteDe(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((elemento) => {
    let fondo = elemento as HTMLElement | null;
    let color = 'rgba(0, 0, 0, 0)';
    while (fondo) {
      color = getComputedStyle(fondo).backgroundColor;
      if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') break;
      fondo = fondo.parentElement;
    }
    return { texto: getComputedStyle(elemento).color, fondo: color };
  });
}

test('0 · Bienvenida: un usuario nuevo llega al recorrido, con un solo botón fuego, claro, oscuro y movimiento reducido', async ({ page }, informacion) => {
  await completarIngreso(page);
  await page.goto('/');
  await expect(page).toHaveURL('/empezar');
  await expect(page.getByRole('heading', { name: 'Armemos tu finperz.' })).toBeVisible();
  await expect(page.getByText(/menos de media hora/)).toBeVisible();
  await expect(page.getByText(/Foto B&N surrealista · placeholder/)).toHaveCount(0);
  await expect(page.getByText(/PLACEHOLDER/)).toHaveCount(0);
  await expect(page.locator('.foto-nota')).toHaveCount(0);
  await expect(page.locator('.boton--fuego')).toHaveCount(1);
  await page.screenshot({ path: informacion.outputPath('bienvenida-claro.png'), animations: 'disabled', fullPage: true });

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(231, 228, 221)');
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(15, 15, 14)');
  await page.screenshot({ path: informacion.outputPath('bienvenida-oscuro.png'), animations: 'disabled', fullPage: true });
  for (const selector of ['.bajada', '.momentos p', '.boton--fuego']) {
    const { texto, fondo } = await contrasteDe(page, selector);
    expect(contraste(texto, fondo), selector + ' en oscuro').toBeGreaterThanOrEqual(4.5);
  }
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  for (const selector of ['.bajada', '.momentos p', '.boton--fuego']) {
    const { texto, fondo } = await contrasteDe(page, selector);
    expect(contraste(texto, fondo), selector + ' en claro').toBeGreaterThanOrEqual(4.5);
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  expect(await page.locator('.momentos li').first().evaluate((elemento) => getComputedStyle(elemento).animationName)).toBe('none');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: informacion.outputPath('bienvenida-celular.png'), animations: 'disabled', fullPage: true });

  await page.getByRole('link', { name: 'Empezar' }).click();
  await expect(page).toHaveURL('/empezar/vos');
});

test('1 · Paso 1: nombre y profesional; el aviso no cambia exista o no el email, y la invitación queda pendiente', async ({ page }, informacion) => {
  await hastaElPaso(page, 'vos');
  await expect(page.getByText('Paso 1 de 7')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Pasos' }).locator('[aria-current="step"]')).toHaveText(/Vos/);
  await expect(page.getByRole('heading', { name: '¿Cómo te llamás?' })).toBeVisible();
  await page.getByLabel('Nombre', { exact: true }).fill('Ana');
  await elegir(page, '¿Tenés contador o estudio? Invitalo.', 'Sí');
  const email = page.getByLabel('Email de tu contador o estudio');
  await expect(page.getByLabel('Qué hace')).toHaveValue('contador');

  // El mismo aviso para un email que ya es usuario y para uno que no.
  const registrado = (await cuentaInventada()).email;
  const aviso = page.getByRole('status');
  await email.fill(registrado);
  const textoRegistrado = (await aviso.textContent())!.replace(registrado, 'EMAIL');
  await email.fill('contador-' + randomUUID() + '@ejemplo.test');
  const textoNuevo = (await aviso.textContent())!.replace(/contador-[0-9a-f-]+@ejemplo\.test/, 'EMAIL');
  expect(textoRegistrado).toBe(textoNuevo);
  expect(textoNuevo).toMatch(/cuando abras el libro/);

  await page.getByLabel(/Aprobar el cierre del mes/).check();
  await page.screenshot({ path: informacion.outputPath('paso-1-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/finanzas');

  const guardado = await cuestionario(page);
  expect(guardado.nombre).toBe('Ana');
  expect(guardado.profesionales).toHaveLength(1);
  expect(guardado.profesionales[0].permisos).toEqual(['ver', 'aprobar_cierre']);
  expect(guardado.profesionales[0].especialidad).toBe('contador');

  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('Ana');
  await expect(page.getByLabel(/Aprobar el cierre del mes/)).toBeChecked();
});

test('1 · Paso 1: un email mal escrito se rechaza con el mensaje del servidor y no se guarda nada', async ({ page }) => {
  await hastaElPaso(page, 'vos');
  await page.getByLabel('Nombre', { exact: true }).fill('Ana');
  await elegir(page, '¿Tenés contador o estudio? Invitalo.', 'Sí');
  await page.getByLabel('Email de tu contador o estudio').fill('esto-no-es-un-email');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Profesional 1 · Email: debe ser un correo electrónico válido.');
  await expect(page).toHaveURL('/empezar/vos');
  expect((await cuestionario(page)).nombre).toBeNull();
});

test('2 · Paso 2: "No" a lo personal y "Sí" al uso mixto con la Tarjeta Visa personal', async ({ page }, informacion) => {
  await hastaElPaso(page, 'finanzas');
  await expect(page.getByText('Paso 2 de 7')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ana, ¿llevás tus finanzas personales?' })).toBeVisible();
  await elegir(page, '¿Llevás tus finanzas personales?', 'Por ahora no');
  await expect(page.getByLabel('Bancos', { exact: true })).toHaveCount(0);
  await elegir(page, '¿Usás alguna cuenta o tarjeta personal también para el negocio?', 'Sí');
  await page.getByLabel('Nombre de la cuenta o tarjeta').fill('Tarjeta Visa personal');
  await page.getByRole('button', { name: 'Agregar' }).click();
  await expect(page.getByRole('group', { name: 'Cuentas de uso mixto' })).toContainText('Tarjeta Visa personal');
  await page.screenshot({ path: informacion.outputPath('paso-2-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/negocio');

  const guardado = await cuestionario(page);
  expect(guardado.finanzas).toEqual({
    lleva_finanzas_personales: false, cuentas_personales: [], uso_mixto: [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }],
  });
  expect(guardado.personal).toBeNull();
});

test('2 · Paso 2: con finanzas personales se crea el libro personal y se marca una tarjeta de uso mixto', async ({ page }) => {
  await hastaElPaso(page, 'finanzas');
  await elegir(page, '¿Llevás tus finanzas personales?', 'Sí');
  await page.getByLabel('Bancos', { exact: true }).fill('Banco Norte');
  await page.getByRole('button', { name: 'Agregar' }).first().click();
  await page.getByLabel('Tarjetas de crédito').fill('Visa Banco Norte');
  await page.getByLabel('Tarjetas de crédito').press('Enter');
  await expect(page.getByRole('list', { name: 'Tarjetas de crédito' })).toContainText('Visa Banco Norte');
  await elegir(page, '¿Usás alguna cuenta o tarjeta personal también para el negocio?', 'Sí');
  await page.getByRole('group', { name: 'Cuentas de uso mixto' }).getByLabel('Visa Banco Norte').check();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/negocio');
  const guardado = await cuestionario(page);
  expect(guardado.personal).not.toBeNull();
  expect(guardado.finanzas.cuentas_personales).toEqual([
    { tipo: 'banco', nombre: 'Banco Norte' }, { tipo: 'tarjeta', nombre: 'Visa Banco Norte' },
  ]);
  expect(guardado.finanzas.uso_mixto).toEqual([{ tipo: 'tarjeta', nombre: 'Visa Banco Norte' }]);
});

test('3 · Paso 3: a mi nombre, monotributo D, venta de bienes y "Persona B" que retira', async ({ page }, informacion) => {
  await hastaElPaso(page, 'negocio');
  await expect(page.getByText('Paso 3 de 7')).toBeVisible();
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Café Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'Sí');
  await page.getByLabel(/¿Además de vos, alguien más retira plata/).fill('Persona B');
  await page.getByRole('button', { name: 'Agregar' }).click();
  await expect(page.getByText(/Un negocio a tu nombre no tiene socios ante ARCA/)).toBeVisible();
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  await expect(page.getByRole('button', { name: 'Traer de ARCA' })).toBeDisabled();
  await expect(page.getByText(/Traer de ARCA todavía no está disponible/)).toBeVisible();
  await page.getByLabel('CUIT', { exact: true }).fill(cuitPersona);
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Monotributo');
  await page.getByLabel('Categoría', { exact: true }).selectOption('D');
  await page.getByLabel('Actividad para el monotributo').selectOption('venta_de_bienes');
  await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
  await page.screenshot({ path: informacion.outputPath('paso-3-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Seguir' }).click();

  await expect(page).toHaveURL('/empezar/estructura');
  await page.goto('/empezar/resumen');
  await expect(page.getByRole('heading', { name: 'Guardamos tus respuestas y armamos tu base.' })).toBeVisible();
  await expect(page.getByText('Café Ejemplo')).toBeVisible();
  await expect(page.getByText('Monotributo, categoría D')).toBeVisible();
  await expect(page.getByText('Persona B')).toBeVisible();
  await expect(page.getByText('Si comparten el resultado del negocio, consultá con tu contador la figura.')).toBeVisible();
  await page.screenshot({ path: informacion.outputPath('resumen-escritorio.png'), animations: 'disabled', fullPage: true });
  const guardado = await cuestionario(page);
  expect(guardado.sujeto.semaforo_monotributo).toBe(true);
  expect(guardado.sujeto.personas_que_retiran).toEqual([{ nombre: 'Persona B' }]);

  // El negocio ya está creado: los pasos 1 a 3 no se pueden repetir y llevan al resumen.
  await page.goto('/empezar/vos');
  await expect(page).toHaveURL('/empezar/resumen');
  // Mientras falte la estructura, el inicio lleva al recorrido (paso 4).
  await page.goto('/');
  await expect(page).toHaveURL('/empezar/estructura');
});

test('3 · Paso 3: con prefijo 30 a mi nombre el servidor rechaza y dice por qué', async ({ page }) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Café Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  await page.getByLabel('CUIT', { exact: true }).fill(cuitSociedad);
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Monotributo');
  await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
  await page.getByRole('button', { name: 'Seguir' }).click();
  const alerta = page.getByRole('main').getByRole('alert');
  await expect(alerta).toContainText('CUIT:');
  await expect(alerta).toContainText(/20, 23, 24 o 27/);
  await expect(page).toHaveURL('/empezar/negocio');
  expect((await cuestionario(page)).sujeto).toBeNull();
});

test('3 · Paso 3: SRL con socios al 60 % y 30 % se rechaza y dice cuánto falta; con 40 % pasa; no se ofrece monotributo', async ({ page }) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Panadería Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'Sociedad');
  await elegir(page, '¿Qué tipo de sociedad?', 'SRL');
  await elegir(page, '¿Tenés socios en la empresa?', 'Sí');
  for (const [indice, [nombre, cuit, porcentaje]] of [['Socia Uno', '20-12345678-6', '60'], ['Socio Dos', '20-11111111-2', '30']].entries()) {
    await page.getByRole('button', { name: 'Agregar socio' }).click();
    const socio = page.getByRole('region', { name: 'Socio ' + (indice + 1) });
    await socio.getByLabel('Nombre del socio').fill(nombre);
    await socio.getByLabel('CUIT o CUIL').fill(cuit);
    await socio.getByLabel('Porcentaje').fill(porcentaje);
  }
  await expect(page.getByTestId('total-socios')).toHaveText('Suman 90 %. Faltan 10 %.');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  await expect(page.getByRole('radio', { name: /^Monotributo/ })).toHaveCount(0);
  await page.getByLabel('CUIT', { exact: true }).fill(cuitSociedad);
  await page.getByLabel('Razón social').fill('Panadería Ejemplo SRL');
  await elegir(page, 'Condición en IVA', 'Exento');
  await page.getByLabel('Ingresos Brutos').selectOption('contribuyente_local');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Socios: Los porcentajes de los socios suman 90 %: falta 10 %.');
  await expect(page).toHaveURL('/empezar/negocio');

  await page.getByRole('region', { name: 'Socio 2' }).getByLabel('Porcentaje').fill('40');
  await expect(page.getByTestId('total-socios')).toHaveText('Suman 100 %.');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');
  await page.goto('/empezar/resumen');
  await expect(page.getByText('SRL')).toBeVisible();
  await expect(page.getByRole('term').filter({ hasText: 'Socios' })).toBeVisible();
  const guardado = await cuestionario(page);
  expect(guardado.sujeto.socios.map((s: { porcentaje_centesimos: number }) => s.porcentaje_centesimos)).toEqual([6000, 4000]);
});

test('3 · Paso 3: una SA con un solo socio se rechaza y una SAU con uno pasa', async ({ page }) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Panadería Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'Sociedad');
  await elegir(page, '¿Qué tipo de sociedad?', 'SA');
  await elegir(page, '¿Tenés socios en la empresa?', 'Sí');
  await page.getByRole('button', { name: 'Agregar socio' }).click();
  const socio = page.getByRole('region', { name: 'Socio 1' });
  await socio.getByLabel('Nombre del socio').fill('Socia Uno');
  await socio.getByLabel('CUIT o CUIL').fill('20-12345678-6');
  await socio.getByLabel('Porcentaje').fill('100');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(/al menos 2 socios/);
  await elegir(page, '¿Qué tipo de sociedad?', 'SAU');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');
});

test('3 · Paso 3: Comercio avisa del plan de gastronomía, y "Después" deja seguir con el pendiente de datos fiscales', async ({ page }) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Comercio');
  await expect(page.getByText(/Por ahora el plan modelo es de gastronomía/)).toBeVisible();
  await page.getByLabel('¿Cómo se llama?').fill('Almacén Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  await expect(page.getByText(/Podés seguir\. Sin la condición fiscal/)).toBeVisible();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');
  await page.goto('/empezar/resumen');
  await expect(page.getByRole('region', { name: 'Pendientes' })).toContainText('Faltan tus datos fiscales');
  await expect(page.getByText(/Por ahora el plan modelo es de gastronomía: seguimos con ese plan/)).toBeVisible();
});

test('3 · Paso 3: responsable inscripto guarda el dato y avisa que el modelo con IVA no está disponible', async ({ page }) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Café Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  await page.getByLabel('CUIT', { exact: true }).fill(cuitPersona);
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Responsable inscripto');
  await page.getByLabel('Ingresos Brutos').selectOption('convenio_multilateral');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');
  await page.goto('/empezar/resumen');
  await expect(page.getByText(/el modelo con IVA todavía no está disponible/)).toBeVisible();
  expect((await cuestionario(page)).sujeto.semaforo_monotributo).toBe(false);
});

test('3 · Paso 3: "No" al negocio guarda las respuestas y no crea nada', async ({ page }, informacion) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'No');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByRole('heading', { name: 'Guardamos tus respuestas.' })).toBeVisible();
  await expect(page.getByText('Como no llevás un negocio, no armamos mapa, stock ni apertura.')).toBeVisible();
  await page.screenshot({ path: informacion.outputPath('resumen-sin-negocio.png'), animations: 'disabled', fullPage: true });
  expect((await cuestionario(page)).sujeto).toBeNull();
});

test('Pasos 1 a 3: el tema oscuro, el movimiento reducido, el celular y el contraste', async ({ page }, informacion) => {
  await hastaElPaso(page, 'vos');
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(15, 15, 14)');
  await elegir(page, '¿Tenés contador o estudio? Invitalo.', 'Sí');
  await page.getByLabel('Email de tu contador o estudio').fill('contador@ejemplo.test');
  for (const selector of ['.bajada', '.etiqueta', '.caja small', '.ayuda', '.boton--tinta', '.nombre-del-paso']) {
    const { texto, fondo } = await contrasteDe(page, selector);
    expect(contraste(texto, fondo), selector + ' en oscuro').toBeGreaterThanOrEqual(4.5);
  }
  await page.screenshot({ path: informacion.outputPath('paso-1-oscuro.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  for (const selector of ['.bajada', '.etiqueta', '.caja small', '.ayuda', '.boton--tinta', '.nombre-del-paso']) {
    const { texto, fondo } = await contrasteDe(page, selector);
    expect(contraste(texto, fondo), selector + ' en claro').toBeGreaterThanOrEqual(4.5);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  expect(await page.locator('.pasos .actual .segmento').evaluate((elemento) => getComputedStyle(elemento).animationName)).toBe('none');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: informacion.outputPath('paso-1-celular.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(page).toHaveURL('/empezar');
});

test('8 · Sin sesión, el recorrido manda a entrar', async ({ page }) => {
  for (const ruta of ['/empezar', '/empezar/vos', '/empezar/finanzas', '/empezar/negocio', '/empezar/estructura', '/empezar/datos-fiscales', '/empezar/resumen']) {
    await page.goto(ruta);
    await expect(page, 'Sin sesión, el recorrido manda a entrar.').toHaveURL('/entrar');
    await expect(page.getByRole('heading', { name: 'Entrá a tu cuenta.' })).toBeVisible();
  }
});

test('133 · cada forma pregunta por socios y la pantalla muestra los mismos rechazos que el motor', async ({ page }) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Café Inventado');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  const pregunta = '¿Tenés socios en la empresa?';
  const grupo = page.getByRole('group', { name: pregunta });

  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await expect(grupo, 'La pregunta de socios aparece también a nombre propio.').toBeVisible();
  await elegir(page, '¿Cómo está armado tu negocio?', 'Sociedad');
  const formas = [
    ['De hecho', 'sociedad_de_hecho'], ['SRL', 'srl'], ['SA', 'sa'], ['SAS', 'sas'], ['SAU', 'sau'], ['Otra', 'otra'],
  ];
  for (const [etiqueta, forma] of formas) {
    await page.getByRole('group', { name: '¿Qué tipo de sociedad?' }).getByRole('radio', {
      name: new RegExp(`^${etiqueta}(?![A-Za-z])`),
    }).check();
    await expect(grupo).toBeVisible();
    await elegir(page, pregunta, 'No');
    await expect(page.getByRole('button', { name: 'Agregar socio' })).toHaveCount(0);
    if (forma === 'otra') break;
    const respuesta = await page.request.post('/api/v1/cuestionario/negocio', {
      headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() },
      data: { lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Inventado', datos_fiscales: 'despues', forma },
    });
    expect(respuesta.status()).toBe(400);
    const { error } = await respuesta.json();
    await page.getByRole('button', { name: 'Seguir' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(error.replace(/^socios:/, 'Socios:'));
  }
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');
  expect((await cuestionario(page)).sujeto).toMatchObject({ forma: 'otra', socios: [], personas_que_retiran: [] });
});

test('133 · ofrece pasar las personas que retiran a socios al cambiar a De hecho', async ({ page }, info) => {
  await hastaElPaso(page, 'negocio');
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Kiosco Inventado');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'Sí');
  const patron = /¿Además de vos, alguien más retira plata/;
  await expect(page.getByText(/Un negocio a tu nombre no tiene socios ante ARCA/)).toBeVisible();
  await expect(page.getByRole('textbox', { name: patron })).toHaveCount(1);
  await expect(page.getByLabel('CUIT o CUIL')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('socios-nombre-propio-vacio.png'), animations: 'disabled', fullPage: true });
  for (const nombre of ['Persona D', ' pERSONA  d ']) {
    await page.getByRole('textbox', { name: patron }).fill(nombre);
    await page.getByRole('button', { name: 'Agregar', exact: true }).click();
  }
  await expect(page.getByRole('list', { name: patron }).getByRole('listitem')).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('socios-nombre-propio-celular.png'), animations: 'disabled', fullPage: true });

  await elegir(page, '¿Cómo está armado tu negocio?', 'Sociedad');
  await elegir(page, '¿Qué tipo de sociedad?', 'De hecho');
  await expect(page.getByText(/Querés pasar a socios.*persona\s+d/i)).toBeVisible();
  await page.getByRole('button', { name: 'Pasar a socios' }).click();
  const primera = page.getByRole('region', { name: 'Socio 1' });
  await expect(primera.getByLabel('Nombre del socio')).toHaveValue(/persona\s+d/i);

  // Al volver a nombre propio ya no figura en la otra lista.
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await expect(page.getByRole('list', { name: patron })).toHaveCount(0);
  await elegir(page, '¿Cómo está armado tu negocio?', 'Sociedad');
  await elegir(page, '¿Qué tipo de sociedad?', 'De hecho');
  await expect(page.getByRole('button', { name: 'Pasar a socios' })).toHaveCount(0);

  await primera.getByLabel('CUIT o CUIL').fill(cuitPersona);
  await primera.getByLabel('Porcentaje').fill('40');
  await page.getByRole('button', { name: 'Agregar socio' }).click();
  const segundo = page.getByRole('region', { name: 'Socio 2' });
  const nombreLargo = 'Persona C con un nombre inventado largo para comprobar el ancho del formulario en celular';
  await segundo.getByLabel('Nombre del socio').fill(nombreLargo);
  await segundo.getByLabel('CUIT o CUIL').fill('20-11111111-2');
  await segundo.getByLabel('Porcentaje').fill('60');
  await expect(page.evaluate(() => document.documentElement.scrollWidth)).resolves.toBe(390);
  await page.screenshot({ path: info.outputPath('socios-de-hecho-celular.png'), animations: 'disabled', fullPage: true });
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');
  const guardado = await cuestionario(page);
  expect(guardado.sujeto.personas_que_retiran).toEqual([]);
  expect(guardado.sujeto.socios).toMatchObject([
    { nombre: expect.stringMatching(/persona\s+d/i), cuit: '20123456786', porcentaje_centesimos: 4000 },
    { nombre: nombreLargo, cuit: '20111111112', porcentaje_centesimos: 6000 },
  ]);
});
