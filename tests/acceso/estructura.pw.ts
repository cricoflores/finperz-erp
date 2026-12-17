// R0-B · pantallas de Tu estructura (paso 4) y datos fiscales pendientes. Datos inventados: Ana, Café Ejemplo, Panadería Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

const cuitPersona = '20-12345678-6';
const cuitSociedad = '30-71234567-1';

async function operar(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion).toBe(200);
  return respuesta.json();
}

async function cuestionario(page: Page) {
  const respuesta = await page.request.get('/api/v1/cuestionario', {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
  });
  expect(respuesta.status()).toBe(200);
  return respuesta.json();
}

async function verEstructura(page: Page, sujetoId: string) {
  const respuesta = await page.request.get(`/api/v1/sujetos/${sujetoId}/estructura`, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
  });
  expect(respuesta.status()).toBe(200);
  return respuesta.json();
}

async function elegir(page: Page, grupo: string | RegExp, opcion: string) {
  await page.getByRole('group', { name: grupo }).getByRole('radio', { name: new RegExp('^' + opcion + '(?![A-Za-zÁ-ú])') }).check();
}

async function hastaEstructura(page: Page, opciones: { conDatosFiscales?: boolean; conMixta?: boolean } = {}) {
  const { conDatosFiscales = true, conMixta = true } = opciones;
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', {
    lleva_finanzas_personales: false,
    uso_mixto: conMixta ? [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }] : [],
  });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true,
    tipo_negocio: 'gastronomia',
    nombre: 'Café Ejemplo',
    forma: 'persona_humana',
    datos_fiscales: conDatosFiscales ? 'ahora' : 'despues',
    ...(conDatosFiscales ? {
      fiscal: {
        cuit: cuitPersona,
        razon_social: 'Ana Ejemplo',
        condicion_iva: 'monotributo',
        categoria: 'D',
        actividad: 'venta_de_bienes',
        regimen_iibb: 'simplificado_cordoba',
      },
    } : {}),
  });
  await page.goto('/empezar/estructura');
  return negocio.sujeto_id as string;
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

test('9 · Paso 4: sin estructura el inicio lleva al paso 4; con Fudo, bancos del buscador, uso mixto, cobros, e-commerce y delivery sin Glovo', async ({ page }, informacion) => {
  const sujetoId = await hastaEstructura(page);

  await page.goto('/');
  await expect(page, 'Sin estructura, el inicio lleva al paso 4.').toHaveURL('/empezar/estructura');
  await expect(page.getByText('Paso 4 de 7')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Pasos' }).locator('[aria-current="step"]')).toHaveText(/Tu estructura/);
  await expect(page.getByRole('heading', { name: 'Tu estructura' })).toBeVisible();

  // Tarjeta de uso mixto del paso 2 ya aparece cargada y marcada.
  await expect(page.getByRole('list', { name: 'Tarjetas del negocio' })).toContainText('Tarjeta Visa personal');
  await expect(page.getByRole('list', { name: 'Tarjetas del negocio' })).toContainText('Uso mixto');

  // Punto de venta: Sí -> Fudo + interés en POS de finperz.
  await elegir(page, '¿Usás punto de venta?', 'Sí');
  await elegir(page, '¿Qué punto de venta usás?', 'Fudo');
  await page.getByLabel(/Quiero probar el punto de venta de finperz/).check();

  // Buscador de bancos con teclado y «Otro: …» con texto libre.
  const inputBanco = page.getByRole('combobox', { name: '¿Qué bancos tiene tu negocio?' });
  await inputBanco.fill('Provincia');
  await inputBanco.press('ArrowDown');
  await inputBanco.press('Enter');
  await expect(page.getByRole('list', { name: '¿Qué bancos tiene tu negocio?' })).toContainText('Banco Provincia');
  await inputBanco.fill('Banco Inventado del Sur');
  await expect(page.getByRole('option', { name: /Otro: Banco Inventado del Sur/ })).toBeVisible();
  await page.getByRole('option', { name: /Otro: Banco Inventado del Sur/ }).click();
  await expect(page.getByRole('list', { name: '¿Qué bancos tiene tu negocio?' })).toContainText('Banco Inventado del Sur');

  // Buscador de billeteras.
  const inputBilletera = page.getByRole('combobox', { name: '¿Y billeteras virtuales?' });
  await inputBilletera.fill('Mercado');
  await page.getByRole('option', { name: /Mercado Pago/ }).click();
  await expect(page.getByRole('list', { name: '¿Y billeteras virtuales?' })).toContainText('Mercado Pago');

  // Cobros: efectivo, transferencia, MP QR, MP Point, Payway, Getnet y Nave.
  for (const nombre of ['Efectivo', 'Transferencia', 'Mercado Pago QR', 'Mercado Pago Point', 'Payway', 'Getnet', 'Nave']) {
    await page.getByRole('checkbox', { name: new RegExp('^' + nombre) }).check();
  }

  // E-commerce: Tiendanube anotado (llega después).
  await elegir(page, '¿Tenés e-commerce?', 'Sí');
  await page.getByRole('checkbox', { name: 'Tiendanube' }).check();
  await expect(page.getByText(/Lo anotamos: llega después/)).toBeVisible();

  // Delivery: solo Mercado Pago Delivery, PedidosYa, Rappi y Uber Eats (Glovo no existe).
  await elegir(page, '¿Tenés delivery?', 'Sí');
  await expect(page.getByRole('checkbox', { name: /Glovo/i })).toHaveCount(0);
  for (const app of ['Rappi', 'PedidosYa', 'Mercado Pago Delivery', 'Uber Eats']) {
    await page.getByRole('checkbox', { name: app }).check();
  }

  await page.screenshot({ path: informacion.outputPath('paso-4-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Guardar estructura' }).click();

  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByText(/Fudo \(fuente del mapa\)/)).toBeVisible();
  await expect(page.getByText(/Tarjeta Visa personal \(uso mixto\)/)).toBeVisible();
  await expect(page.getByText(/Tiendanube \(anotado, llega después\)/)).toBeVisible();
  await expect(page.getByText(/Rappi, PedidosYa, Mercado Pago Delivery, Uber Eats/)).toBeVisible();
  await page.screenshot({ path: informacion.outputPath('resumen-con-estructura.png'), animations: 'disabled', fullPage: true });

  const vista = await verEstructura(page, sujetoId);
  expect(vista.fuente_ventas).toBe('fudo');
  expect(vista.estructura.quiere_probar_punto_venta).toBe(true);
  expect(vista.estructura.bancos).toEqual(['Banco Provincia', 'Banco Inventado del Sur']);
  expect(vista.estructura.billeteras).toEqual(['Mercado Pago']);
  expect(vista.ecommerce_anotado).toEqual(['tiendanube']);
  expect(vista.canales_del_mapa.delivery).toEqual(['rappi', 'pedidosya', 'mercado_pago_delivery', 'uber_eats']);

  // Con la estructura guardada pero el libro sin abrir, el inicio lleva al primer día.
  await page.goto('/');
  await expect(page).toHaveURL('/empezar/primer-dia');
});

test('10 · Paso 4: más de una empresa crea dos libros, configura Panadería primero y retoma Café desde el resumen', async ({ page }) => {
  await hastaEstructura(page, { conMixta: false });

  await elegir(page, '¿Tenés más de una empresa?', 'Sí');
  await page.getByLabel('¿Cuántas, contando esta?').selectOption('2');
  await page.getByLabel('Nombre de la empresa 1').fill('Café Ejemplo');
  await page.getByLabel('Nombre de la empresa 2').fill('Panadería Ejemplo');
  await page.getByLabel('Configurar primero la empresa 2').check();

  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  await expect(page.getByRole('definition').filter({ hasText: 'Panadería Ejemplo' })).toBeVisible();
  const seccionOtras = page.getByRole('region', { name: 'Otras empresas' });
  await expect(seccionOtras).toContainText('Café Ejemplo');
  await expect(seccionOtras).toContainText('Pendiente de configurar');

  const estado = await cuestionario(page);
  expect(estado.otros_negocios).toHaveLength(1);
  const cafeId = estado.otros_negocios[0].sujeto_id as string;

  // Ir directo a estructura de Café antes de completar su paso 3 redirige a Tu negocio.
  await page.goto(`/empezar/estructura?sujeto=${cafeId}`);
  await expect(page, 'Un negocio sin paso 3 vuelve a Tu negocio.').toHaveURL(`/empezar/negocio?sujeto=${cafeId}`);

  // Completar paso 3 y paso 4 de Café Ejemplo desde el mismo cuestionario.
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL(`/empezar/estructura?sujeto=${cafeId}`);
  await expect(page.getByRole('heading', { name: 'Tu estructura · Café Ejemplo' })).toBeVisible();

  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByRole('region', { name: 'Otras empresas' })).toContainText('Configurada');
});

test('11 · Paso 4: locales con reparto fijo != 100 % se rechaza; corregido pasa; 4 locales con monotributo avisa el tope', async ({ page }) => {
  const sujetoId = await hastaEstructura(page, { conMixta: false });

  await page.getByLabel('¿Cuántos?').selectOption('2');
  await expect(page.getByText(/Lo anotamos: varios locales llega después/)).toBeVisible();
  await page.getByLabel('Local 1').fill('Café Ejemplo Centro');
  await page.getByLabel('Local 2').fill('Café Ejemplo Norte');
  await elegir(page, /cómo los repartimos entre locales/, 'Con un porcentaje fijo');
  await page.getByLabel('Porcentaje de Café Ejemplo Centro').fill('60');
  await page.getByLabel('Porcentaje de Café Ejemplo Norte').fill('30');
  await expect(page.getByTestId('total-locales')).toContainText('Suman 90 %');

  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Locales: los porcentajes suman 90 %: falta 10 %.');
  await expect(page).toHaveURL('/empezar/estructura');

  await page.getByLabel('Porcentaje de Café Ejemplo Centro').fill('60,25');
  await page.getByLabel('Porcentaje de Café Ejemplo Norte').fill('39,75');
  await expect(page.getByTestId('total-locales')).toHaveText('Suman 100 %.');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByText(/Anotamos tus locales\. El reparto por local llega después\./)).toBeVisible();

  // 4 locales con monotributo muestra el aviso del tope.
  await page.goto('/empezar/estructura');
  await page.getByLabel('¿Cuántos?').selectOption('4');
  await expect(page.getByText(/Ojo con el monotributo/)).toBeVisible();
  await elegir(page, /cómo los repartimos entre locales/, 'Según lo que vende cada uno');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByText(/unidades de explotación/)).toBeVisible();
  expect((await verEstructura(page, sujetoId)).estructura.locales.cantidad).toBe(4);
});

test('12 · Datos fiscales pendientes: rechaza prefijo inválido, guarda el válido y quita el pendiente', async ({ page }, informacion) => {
  await hastaEstructura(page, { conDatosFiscales: false, conMixta: false });
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByRole('region', { name: 'Pendientes' })).toContainText('Faltan tus datos fiscales');

  await page.getByRole('link', { name: 'Completar datos fiscales' }).click();
  await expect(page).toHaveURL('/empezar/datos-fiscales');
  await expect(page.getByRole('button', { name: 'Traer de ARCA' })).toBeDisabled();

  await page.getByLabel('CUIT', { exact: true }).fill(cuitSociedad);
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Monotributo');
  await page.getByLabel('Categoría', { exact: true }).selectOption('D');
  await page.getByLabel('Actividad para el monotributo').selectOption('venta_de_bienes');
  await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(/prefijo|20, 23, 24 o 27/i);

  await page.getByLabel('CUIT', { exact: true }).fill(cuitPersona);
  await page.screenshot({ path: informacion.outputPath('datos-fiscales-escritorio.png'), animations: 'disabled', fullPage: true });
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByText('Faltan tus datos fiscales')).toHaveCount(0);
  await expect(page.getByText('Monotributo, categoría D')).toBeVisible();
});

test('13 · Paso 4: tema oscuro, contraste, movimiento reducido y celular sin desborde', async ({ page }, informacion) => {
  await hastaEstructura(page);
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(15, 15, 14)');
  for (const selector of ['.bajada', '.etiqueta', '.caja small', '.ayuda', '.boton--tinta', '.logo-iniciales']) {
    const { texto, fondo } = await contrasteDe(page, selector);
    expect(contraste(texto, fondo), selector + ' en oscuro').toBeGreaterThanOrEqual(4.5);
  }
  await page.screenshot({ path: informacion.outputPath('paso-4-oscuro.png'), animations: 'disabled', fullPage: true });

  await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
  for (const selector of ['.bajada', '.etiqueta', '.caja small', '.ayuda', '.boton--tinta', '.logo-iniciales']) {
    const { texto, fondo } = await contrasteDe(page, selector);
    expect(contraste(texto, fondo), selector + ' en claro').toBeGreaterThanOrEqual(4.5);
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  expect(await page.locator('.pasos .actual .segmento').evaluate((elemento) => getComputedStyle(elemento).animationName)).toBe('none');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: informacion.outputPath('paso-4-celular.png'), animations: 'disabled', fullPage: true });
});

test('14 · Paso 4: con 6 locales guardados, editar otro campo conserva los 6 locales y sus nombres', async ({ page }) => {
  const sujetoId = await hastaEstructura(page, { conMixta: false });
  const nombres = ['Local Uno', 'Local Dos', 'Local Tres', 'Local Cuatro', 'Local Cinco', 'Local Seis'];
  await operar(page, 'guardar_estructura', {
    sujeto_id: sujetoId,
    estructura: {
      locales: { cantidad: 6, reparto: 'ventas', detalle: nombres.map((nombre) => ({ nombre })) },
      punto_venta: null,
      quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: [], ecommerce: [], delivery: [],
    },
  });

  await page.goto('/empezar/estructura');
  await expect(page.getByLabel('Cantidad exacta de locales')).toHaveValue('6');
  await expect(page.getByLabel('Local 6')).toHaveValue('Local Seis');

  // Editamos solo otro campo (punto de venta) sin tocar locales.
  await elegir(page, '¿Usás punto de venta?', 'Sí');
  await elegir(page, '¿Qué punto de venta usás?', 'Fudo');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  const vista = await verEstructura(page, sujetoId);
  expect(vista.estructura.locales.cantidad, 'Al editar se conservan los 6 locales guardados.').toBe(6);
  expect(vista.estructura.locales.detalle.map((d: { nombre: string }) => d.nombre)).toEqual(nombres);
  expect(vista.estructura.punto_venta).toBe('fudo');
});

test('15 · Paso 4: un porcentaje inválido ("sin dato") no se guarda como 0 %; un 0 explícito sí se guarda', async ({ page }) => {
  const sujetoId = await hastaEstructura(page, { conMixta: false });

  await page.getByLabel('¿Cuántos?').selectOption('2');
  await page.getByLabel('Local 1').fill('Café Ejemplo Centro');
  await page.getByLabel('Local 2').fill('Café Ejemplo Norte');
  await elegir(page, /cómo los repartimos entre locales/, 'Con un porcentaje fijo');
  await page.getByLabel('Porcentaje de Café Ejemplo Centro').fill('100');
  await page.getByLabel('Porcentaje de Café Ejemplo Norte').fill('sin dato');
  await expect(page.getByTestId('total-locales')).toContainText(/Revisá los porcentajes/);

  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page.getByRole('main').getByRole('alert'), 'Un porcentaje inválido no se guarda.').toContainText(/Local 2 · Porcentaje/);
  await expect(page).toHaveURL('/empezar/estructura');
  expect((await verEstructura(page, sujetoId)).estructura).toBeNull();

  // Con 0 explícito sí se guarda como [10000, 0].
  await page.getByLabel('Porcentaje de Café Ejemplo Norte').fill('0');
  await expect(page.getByTestId('total-locales')).toHaveText('Suman 100 %.');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  const vista = await verEstructura(page, sujetoId);
  expect(vista.estructura.locales.detalle.map((d: { porcentaje_centesimos: number }) => d.porcentaje_centesimos)).toEqual([10000, 0]);
});

test('16 · Resumen: una empresa adicional sin CUIT muestra su pendiente fiscal y enlace a datos fiscales aunque la principal esté completa', async ({ page }) => {
  await hastaEstructura(page, { conDatosFiscales: true, conMixta: false });

  // Empresa principal ("Café Ejemplo") ya tiene CUIT; la segunda ("Panadería Ejemplo") queda con CUIT pendiente.
  await elegir(page, '¿Tenés más de una empresa?', 'Sí');
  await page.getByLabel('¿Cuántas, contando esta?').selectOption('2');
  await page.getByLabel('Nombre de la empresa 1').fill('Café Ejemplo');
  await page.getByLabel('Nombre de la empresa 2').fill('Panadería Ejemplo');
  await page.getByLabel('Configurar primero la empresa 1').check();
  await page.getByLabel('Contribuyente de la empresa 2').selectOption('despues');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  const estado = await cuestionario(page);
  expect(estado.pendientes).toEqual([]);
  const panaderiaId = estado.otros_negocios[0].sujeto_id as string;

  // Completamos paso 3 de Panadería con "Después" en datos fiscales y su paso 4.
  await page.getByRole('link', { name: 'Configurar ahora' }).click();
  await expect(page).toHaveURL(`/empezar/negocio?sujeto=${panaderiaId}`);
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL(`/empezar/estructura?sujeto=${panaderiaId}`);
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  const seccionOtras = page.getByRole('region', { name: 'Otras empresas' });
  await expect(seccionOtras, 'La empresa adicional sin CUIT muestra el pendiente fiscal.').toContainText('Faltan tus datos fiscales');
  const enlaceFiscal = seccionOtras.getByRole('link', { name: 'Completar datos fiscales' });
  await expect(enlaceFiscal).toHaveAttribute('href', `/empezar/datos-fiscales?sujeto=${panaderiaId}`);

  await enlaceFiscal.click();
  await expect(page).toHaveURL(`/empezar/datos-fiscales?sujeto=${panaderiaId}`);
  await page.getByLabel('CUIT', { exact: true }).fill('20-11111111-2');
  await page.getByLabel('Razón social').fill('Ana Panadería Ejemplo');
  await elegir(page, 'Condición en IVA', 'Exento');
  await page.getByLabel('Ingresos Brutos').selectOption('contribuyente_local');
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByRole('region', { name: 'Otras empresas' })).toContainText('Configurada');
  await expect(page.getByRole('region', { name: 'Otras empresas' })).not.toContainText('Faltan tus datos fiscales');
});

test('17 · Paso 4 y resumen: un canal de delivery guardado fuera de lista (Glovo) muestra nombre legible, avisa al editar y no se descarta', async ({ page }) => {
  const sujetoId = await hastaEstructura(page, { conMixta: false });
  await operar(page, 'guardar_estructura', {
    sujeto_id: sujetoId,
    estructura: {
      locales: { cantidad: 1, detalle: [] },
      punto_venta: null,
      quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: [], ecommerce: [],
      delivery: ['rappi', 'glovo'],
    },
  });

  await page.goto('/empezar/resumen');
  const filaDelivery = page.locator('.resumen div').filter({ hasText: 'Delivery' }).locator('dd');
  await expect(filaDelivery).toHaveText('Rappi, Glovo (anotado, llega después)');

  await page.goto('/empezar/estructura');
  await expect(page.getByRole('status')).toContainText('Glovo (anotado, llega después)');

  // Editamos otro campo sin quitar Glovo y guardamos.
  await page.getByLabel(/Quiero probar el punto de venta de finperz/).check();
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  const vista = await verEstructura(page, sujetoId);
  expect(vista.delivery_anotado, 'Un canal de delivery ya guardado no se descarta al editar otro campo.').toContain('glovo');
  expect(vista.canales_del_mapa.delivery).toContain('rappi');
  expect(vista.estructura.quiere_probar_punto_venta).toBe(true);
});

test('18 · Resumen: una empresa adicional con Otro CUIT y sin condición fiscal muestra su pendiente fiscal y enlace a datos fiscales', async ({ page }) => {
  await hastaEstructura(page, { conDatosFiscales: true, conMixta: false });

  await elegir(page, '¿Tenés más de una empresa?', 'Sí');
  await page.getByLabel('¿Cuántas, contando esta?').selectOption('2');
  await page.getByLabel('Nombre de la empresa 1').fill('Café Ejemplo');
  await page.getByLabel('Nombre de la empresa 2').fill('Taller Ejemplo');
  await page.getByLabel('Configurar primero la empresa 1').check();
  await page.getByLabel('Contribuyente de la empresa 2').selectOption('otro');
  await page.getByLabel('CUIT de la empresa 2').fill('20-11111111-2');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  const estado = await cuestionario(page);
  expect(estado.pendientes).toEqual([]);
  const tallerId = estado.otros_negocios[0].sujeto_id as string;

  await page.getByRole('link', { name: 'Configurar ahora' }).click();
  await expect(page).toHaveURL(`/empezar/negocio?sujeto=${tallerId}`);
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL(`/empezar/estructura?sujeto=${tallerId}`);
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  const seccionOtras = page.getByRole('region', { name: 'Otras empresas' });
  await expect(seccionOtras, 'La empresa adicional con CUIT pero sin condición fiscal muestra el pendiente fiscal.').toContainText('Faltan tus datos fiscales');
  const enlaceFiscal = seccionOtras.getByRole('link', { name: 'Completar datos fiscales' });
  await expect(enlaceFiscal).toHaveAttribute('href', `/empezar/datos-fiscales?sujeto=${tallerId}`);

  await enlaceFiscal.click();
  await expect(page).toHaveURL(`/empezar/datos-fiscales?sujeto=${tallerId}`);
  await expect(page.getByLabel('CUIT', { exact: true })).toHaveValue('20-11111111-2');
  await page.getByLabel('Razón social').fill('Ana Taller Ejemplo');
  await elegir(page, 'Condición en IVA', 'Exento');
  await page.getByLabel('Ingresos Brutos').selectOption('contribuyente_local');
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByRole('region', { name: 'Otras empresas' })).toContainText('Configurada');
  await expect(page.getByRole('region', { name: 'Otras empresas' })).not.toContainText('Faltan tus datos fiscales');
});

test('19 · Paso 4: cantidad exacta de locales desde la pantalla rechaza "6.5" y "6,5", limita filas dibujadas y guarda 6', async ({ page }) => {
  const sujetoId = await hastaEstructura(page, { conMixta: false });

  await page.getByLabel('¿Cuántos?').selectOption('mas');
  const campoCantidad = page.getByLabel('Cantidad exacta de locales');

  // "6.5" no se trunca a 6 ni se guarda.
  await campoCantidad.fill('6.5');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page.getByRole('main').getByRole('alert'), 'Una cantidad decimal de locales no se trunca ni se guarda.').toContainText(/Cantidad de locales/);
  await expect(page.getByTestId('error-cantidad-locales')).toContainText(/número entero/);
  expect((await verEstructura(page, sujetoId)).estructura).toBeNull();

  // "6,5" tampoco se guarda.
  await campoCantidad.fill('6,5');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(/Cantidad de locales/);
  expect((await verEstructura(page, sujetoId)).estructura).toBeNull();

  // Un número enorme no dibuja miles de filas.
  await campoCantidad.fill('5000');
  await expect(page.getByTestId('error-cantidad-locales')).toContainText(/50 locales/);
  expect(await page.locator('.fila-local').count()).toBeLessThanOrEqual(50);

  // Con un entero válido escrito en pantalla (6), guarda los 6 locales con sus nombres.
  await campoCantidad.fill('6');
  await page.getByLabel('Local 6').fill('Café Ejemplo Sexto');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  const vista = await verEstructura(page, sujetoId);
  expect(vista.estructura.locales.cantidad).toBe(6);
  expect(vista.estructura.locales.detalle[5].nombre).toBe('Café Ejemplo Sexto');
});
