// R0 (#133 parte b) · Campo único de CUIT en las 4 pantallas del cuestionario (negocio, socio, empresa, datos fiscales).
// Datos inventados: Ana, Café Ejemplo, Taller Ejemplo, Socia Uno, CUITs 20-12345678-6, 20-11111111-2, 30-71234567-1 y 20-12345678-9.
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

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

async function elegir(page: Page, grupo: string | RegExp, opcion: string) {
  await page.getByRole('group', { name: grupo }).getByRole('radio', { name: new RegExp('^' + opcion + '(?![A-Za-zÁ-ú])') }).check();
}

async function prepararPasoNegocio(page: Page) {
  await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Ana', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false });
  await page.goto('/empezar/negocio');
}

async function comprobarAvisoAccesible(page: Page, campo: Locator, patron: RegExp, mensaje: string) {
  await expect(campo, mensaje).toHaveAttribute('aria-invalid', 'true');
  const ids = ((await campo.getAttribute('aria-describedby')) ?? '').split(/\s+/).filter(Boolean);
  expect(ids.length, mensaje).toBeGreaterThan(0);
  let textos = '';
  for (const id of ids) {
    textos += ' ' + (await page.locator(`[id="${id}"]`).textContent() ?? '');
  }
  expect(textos, mensaje).toMatch(patron);
}

async function puntoEnInput(campo: Locator, indice: number): Promise<{ x: number; y: number }> {
  return campo.evaluate((el: HTMLInputElement, pos: number) => {
    const rect = el.getBoundingClientRect();
    const estilo = window.getComputedStyle(el);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    let ancho = 0;
    if (ctx) {
      ctx.font = estilo.font || `${estilo.fontSize} ${estilo.fontFamily}`;
      ancho = ctx.measureText(el.value.slice(0, pos)).width;
    }
    const bordeIzq = parseFloat(estilo.borderLeftWidth) || 0;
    const rellenoIzq = parseFloat(estilo.paddingLeft) || 0;
    return {
      x: rect.left + bordeIzq + rellenoIzq + ancho - el.scrollLeft,
      y: rect.top + rect.height / 2,
    };
  }, indice);
}

test('R0-133 · Campo CUIT: negocio, socio, empresa y datos fiscales (formato, pegado, borrado, validación, envío y recarga)', async ({ page }) => {
  test.setTimeout(60_000);
  // === 1. Pantalla de negocio + socio ===
  await prepararPasoNegocio(page);
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Café Ejemplo');

  // 1a. Campo CUIT o CUIL en socio (Sociedad -> SRL).
  await elegir(page, '¿Cómo está armado tu negocio?', 'Sociedad');
  await elegir(page, '¿Qué tipo de sociedad?', 'SRL');
  await elegir(page, '¿Tenés socios en la empresa?', 'Sí');
  await page.getByRole('button', { name: 'Agregar socio' }).click();
  const campoSocio = page.getByRole('region', { name: 'Socio 1' }).getByLabel('CUIT o CUIL');
  await campoSocio.click();
  await campoSocio.pressSequentially('20123456786');
  await expect(campoSocio, 'El campo CUIT formatea 20123456786 como 20-12345678-6.').toHaveValue('20-12345678-6');
  // Letras y símbolos no cambian el valor.
  await campoSocio.pressSequentially('abc$%');
  await expect(campoSocio).toHaveValue('20-12345678-6');

  // Validar dígito verificador inválido en socio (aviso y 0 POST al intentar Seguir).
  const tarjetaSocio = page.getByRole('region', { name: 'Socio 1' });
  await tarjetaSocio.getByLabel('Nombre del socio').fill('Socia Uno');
  await tarjetaSocio.getByLabel('Porcentaje').fill('100');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Después');
  await campoSocio.fill('20-12345678-9');
  await comprobarAvisoAccesible(page, campoSocio, /dígito verificador/i, 'Con dígito verificador inválido muestra aviso y no manda el formulario.');
  let enviosSocio = 0;
  const contarPostSocio = (req: { method: () => string }) => {
    if (req.method() === 'POST') enviosSocio += 1;
  };
  page.on('request', contarPostSocio);
  await page.getByRole('button', { name: 'Seguir' }).click();
  await page.waitForTimeout(300);
  page.off('request', contarPostSocio);
  expect(enviosSocio, 'Con dígito verificador inválido muestra aviso y no manda el formulario.').toBe(0);
  await expect(page).toHaveURL('/empezar/negocio');

  await campoSocio.fill('20-12345678-6');
  const datosConSocio = JSON.parse(await page.locator('input[name="datos"]').inputValue()) as { socios: { cuit: string }[] };
  expect(datosConSocio.socios[0].cuit, 'El formulario envía el CUIT de 11 dígitos sin guiones al motor.').toBe('20123456786');

  // 1b. Campo CUIT del negocio (A mi nombre).
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  const campoNegocio = page.getByLabel('CUIT', { exact: true });

  // Criterio 1: escribir solo números pone guiones; letras y símbolos no cambian el valor.
  await campoNegocio.click();
  await campoNegocio.pressSequentially('20123456786');
  await expect(campoNegocio, 'El campo CUIT formatea 20123456786 como 20-12345678-6.').toHaveValue('20-12345678-6');
  await campoNegocio.pressSequentially('x!@');
  await expect(campoNegocio).toHaveValue('20-12345678-6');

  // Decisión del CEO: más de 11 dígitos (al final, en el medio, por insertText, pegado o IME)
  // conserva todo lo tipeado/pegado, muestra error y bloquea el envío; nunca muta a otro CUIT válido.
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 4);
  });
  await campoNegocio.pressSequentially('9');
  await expect(
    campoNegocio,
    'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.',
  ).toHaveValue('20-19234567-86');
  await comprobarAvisoAccesible(
    page,
    campoNegocio,
    /Sobra 1 dígito/i,
    'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.',
  );

  // Con 12 dígitos tampoco manda el formulario (0 POST).
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Monotributo');
  await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
  let enviosDoceDigitos = 0;
  const contarPostDoce = (req: { method: () => string }) => {
    if (req.method() === 'POST') enviosDoceDigitos += 1;
  };
  page.on('request', contarPostDoce);
  await page.getByRole('button', { name: 'Seguir' }).click();
  await page.waitForTimeout(300);
  page.off('request', contarPostDoce);
  expect(enviosDoceDigitos, 'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.').toBe(0);

  // Pegar o insertar 2 dígitos ("19") sobre 1 seleccionado (insertText, portapapeles, IME e input nativo)
  // deja los 12 dígitos y muestra el error en lugar de descartar el "6" final y dejar el CUIT válido 20-11934567-8.
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await page.keyboard.insertText('19');
  await expect(
    campoNegocio,
    'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.',
  ).toHaveValue('20-11934567-86');
  await comprobarAvisoAccesible(
    page,
    campoNegocio,
    /Sobra 1 dígito/i,
    'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.',
  );

  const cdp = await page.context().newCDPSession(page);
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await cdp.send('Input.imeSetComposition', { text: '19', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '19' });
  await expect(
    campoNegocio,
    'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.',
  ).toHaveValue('20-11934567-86');
  await comprobarAvisoAccesible(
    page,
    campoNegocio,
    /Sobra 1 dígito/i,
    'Con más de 11 dígitos muestra aviso y no guarda otro CUIT válido.',
  );
  await cdp.detach();

  // Arrastrar texto con el mouse (dentro del campo o soltando desde afuera) está bloqueado:
  // mover "24" (pos 7..9) después del "6" en 20-68872457-1 no puede mutar el CUIT a 24-20688757-1.
  await campoNegocio.fill('20-68872457-1');
  await expect(campoNegocio).toHaveValue('20-68872457-1');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(7, 9);
  });
  const origenInterno = await puntoEnInput(campoNegocio, 8);
  const destinoInterno = await puntoEnInput(campoNegocio, 4);
  await page.mouse.move(origenInterno.x, origenInterno.y);
  await page.mouse.down();
  await page.mouse.move(destinoInterno.x, destinoInterno.y, { steps: 10 });
  await page.mouse.up();
  await expect(
    campoNegocio,
    'El campo CUIT bloquea arrastrar o soltar texto con el mouse.',
  ).toHaveValue('20-68872457-1');

  // Tampoco deja llenar un CUIT vacío soltando texto arrastrado desde otro campo.
  const campoRazon = page.getByLabel('Razón social');
  await campoRazon.fill('20-12345678-6');
  await campoNegocio.fill('');
  await expect(campoNegocio).toHaveValue('');
  await campoRazon.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(0, el.value.length);
  });
  const origenExterno = await puntoEnInput(campoRazon, 5);
  const destinoExterno = await puntoEnInput(campoNegocio, 0);
  await page.mouse.move(origenExterno.x, origenExterno.y);
  await page.mouse.down();
  await page.mouse.move(destinoExterno.x + 12, destinoExterno.y, { steps: 10 });
  await page.mouse.up();
  await expect(
    campoNegocio,
    'El campo CUIT bloquea arrastrar o soltar texto con el mouse.',
  ).toHaveValue('');

  // Tampoco deja arrastrar dígitos desde el CUIT hacia otro campo.
  await campoNegocio.fill('20-68872457-1');
  await expect(campoNegocio).toHaveValue('20-68872457-1');
  await campoRazon.fill('');
  await expect(campoRazon).toHaveValue('');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(7, 9);
  });
  const origenSalida = await puntoEnInput(campoNegocio, 8);
  const destinoSalida = await puntoEnInput(campoRazon, 0);
  await page.mouse.move(origenSalida.x, origenSalida.y);
  await page.mouse.down();
  await page.mouse.move(destinoSalida.x + 12, destinoSalida.y, { steps: 10 });
  await page.mouse.up();
  await expect(
    campoNegocio,
    'El campo CUIT no permite arrastrar dígitos hacia otro campo.',
  ).toHaveValue('20-68872457-1');
  await expect(
    campoRazon,
    'El campo CUIT no permite arrastrar dígitos hacia otro campo.',
  ).toHaveValue('');

  // Pegar los mismos dígitos sin el guion ("06" sobre "0-6" en 20-68170014) deja el cursor
  // justo después de lo pegado contando el guion (posición 4), no al final.
  await campoRazon.fill('06');
  await campoRazon.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(0, el.value.length);
  });
  await page.keyboard.press('ControlOrMeta+c');
  await campoNegocio.fill('20-68170014');
  await expect(campoNegocio).toHaveValue('20-68170014');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(1, 4);
  });
  await page.keyboard.press('ControlOrMeta+v');
  await expect(campoNegocio).toHaveValue('20-68170014');
  const cursorTrasPegar = await campoNegocio.evaluate((el: HTMLInputElement) => ({
    inicio: el.selectionStart,
    fin: el.selectionEnd,
  }));
  expect(
    cursorTrasPegar,
    'Después de pegar sobre un guion sin cambiar dígitos, el cursor queda justo después de lo pegado.',
  ).toEqual({ inicio: 4, fin: 4 });
  await campoNegocio.press('6');
  await expect(
    campoNegocio,
    'Después de pegar sobre un guion sin cambiar dígitos, el cursor queda justo después de lo pegado.',
  ).toHaveValue('20-66817001-4');
  await campoRazon.fill('Ana Ejemplo');

  // Borrar funciona sin trabarse en los guiones con Suprimir (cursor justo antes del primer guion) y con Retroceso.
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(2, 2);
  });
  await campoNegocio.press('Delete');
  await expect(campoNegocio, 'Suprimir frente a un guion borra el dígito siguiente sin trabarse.').toHaveValue('20-23456786');
  await campoNegocio.press('Delete');
  await expect(campoNegocio, 'Suprimir frente a un guion borra el dígito siguiente sin trabarse.').toHaveValue('20-3456786');

  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(3, 3);
  });
  await campoNegocio.press('Backspace');
  await expect(campoNegocio).toHaveValue('21-23456786');

  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.press('Backspace');
  await expect(campoNegocio).toHaveValue('20-12345678');
  await campoNegocio.press('Backspace');
  await expect(campoNegocio).toHaveValue('20-1234567');

  // Criterio 3: pegar con guiones y espacios muestra 20-12345678-6 sin guiones dobles.
  await campoNegocio.fill('');
  await campoNegocio.fill('  20-12345678-6  ');
  await expect(campoNegocio).toHaveValue('20-12345678-6');

  // Menos de 11 dígitos avisa que faltan y no manda.
  await campoNegocio.fill('2012345');
  await campoNegocio.blur();
  await comprobarAvisoAccesible(page, campoNegocio, /Faltan 4 dígitos/i, 'Con menos de 11 dígitos avisa cuántos faltan.');

  // Criterio 4: con 20-12345678-9 aparece aviso de dígito verificador y NO manda el formulario (0 POST).
  await campoNegocio.fill('20-12345678-9');
  await comprobarAvisoAccesible(page, campoNegocio, /dígito verificador/i, 'Con dígito verificador inválido muestra aviso y no manda el formulario.');

  let enviosPost = 0;
  const contarPost = (req: { method: () => string }) => {
    if (req.method() === 'POST') enviosPost += 1;
  };
  page.on('request', contarPost);
  await page.getByRole('button', { name: 'Seguir' }).click();
  await page.waitForTimeout(300);
  page.off('request', contarPost);
  expect(enviosPost, 'Con dígito verificador inválido muestra aviso y no manda el formulario.').toBe(0);
  await expect(page).toHaveURL('/empezar/negocio');

  // Criterio 5: con 20-12345678-6 manda 11 dígitos sin guiones y la base guarda 20123456786.
  await campoNegocio.fill('20123456786');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  const datosNegocio = JSON.parse(await page.locator('input[name="datos"]').inputValue()) as { fiscal: { cuit: string } };
  expect(datosNegocio.fiscal.cuit, 'El formulario envía el CUIT de 11 dígitos sin guiones al motor.').toBe('20123456786');

  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');

  const estado = await cuestionario(page);
  const sujetoPrincipalId = estado.sujeto.id as string;
  await conPostgres(async (bd) => {
    const [fila] = await bd<{ cuit: string }[]>`select cuit from public.sujetos where id = ${sujetoPrincipalId}::uuid`;
    expect(fila?.cuit).toBe('20123456786');
  });

  // === 2. Pantalla de estructura: CUIT de empresa adicional ===
  await elegir(page, '¿Tenés más de una empresa?', 'Sí');
  await page.getByLabel('¿Cuántas, contando esta?').selectOption('2');
  await page.getByLabel('Nombre de la empresa 1').fill('Café Ejemplo');
  await page.getByLabel('Nombre de la empresa 2').fill('Taller Ejemplo');
  await page.getByLabel('Configurar primero la empresa 1').check();
  await page.getByLabel('Contribuyente de la empresa 2').selectOption('otro');

  const campoEmpresa = page.getByLabel('CUIT de la empresa 2');
  await campoEmpresa.click();
  await campoEmpresa.pressSequentially('20123456786');
  await expect(campoEmpresa, 'El campo CUIT formatea 20123456786 como 20-12345678-6.').toHaveValue('20-12345678-6');

  // Dígito verificador inválido en empresa adicional bloquea el envío (0 POST).
  await campoEmpresa.fill('20-12345678-9');
  await comprobarAvisoAccesible(page, campoEmpresa, /dígito verificador/i, 'Con dígito verificador inválido muestra aviso y no manda el formulario.');
  let enviosEstructura = 0;
  const contarPostEstructura = (req: { method: () => string }) => {
    if (req.method() === 'POST') enviosEstructura += 1;
  };
  page.on('request', contarPostEstructura);
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await page.waitForTimeout(300);
  page.off('request', contarPostEstructura);
  expect(enviosEstructura, 'Con dígito verificador inválido muestra aviso y no manda el formulario.').toBe(0);

  // Con CUIT válido 20111111112 envía sin guiones y guarda.
  await campoEmpresa.fill('20111111112');
  await expect(campoEmpresa).toHaveValue('20-11111111-2');
  const datosEstructura = JSON.parse(await page.locator('input[name="datos"]').inputValue()) as {
    empresas: { negocios: { cuit?: string | null }[] };
  };
  expect(datosEstructura.empresas.negocios[1].cuit, 'El formulario envía el CUIT de 11 dígitos sin guiones al motor.').toBe('20111111112');

  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  const estadoConDos = await cuestionario(page);
  const tallerId = estadoConDos.otros_negocios[0].sujeto_id as string;

  // === 2b. Criterio 7 en «Tu negocio» de la empresa adicional ===
  await page.goto(`/empezar/negocio?sujeto=${encodeURIComponent(tallerId)}`);
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  await expect(
    page.getByLabel('CUIT', { exact: true }),
    'En Tu negocio, la empresa adicional muestra su CUIT guardado con guiones.',
  ).toHaveValue('20-11111111-2');

  // === 3. Pantalla de datos fiscales + Criterio 7 (CUIT guardado se muestra con guiones) ===
  await page.goto(`/empezar/datos-fiscales?sujeto=${encodeURIComponent(tallerId)}`);
  const campoFiscales = page.getByLabel('CUIT', { exact: true });
  // Criterio 7: al volver con CUIT guardado, el campo muestra guiones.
  await expect(campoFiscales, 'Al volver con un CUIT guardado se muestra con guiones.').toHaveValue('20-11111111-2');

  // También comprobar criterio 7 con 20-12345678-6 en el sujeto principal.
  await page.goto(`/empezar/datos-fiscales?sujeto=${encodeURIComponent(sujetoPrincipalId)}`);
  await expect(page.getByLabel('CUIT', { exact: true }), 'Al volver con un CUIT guardado se muestra con guiones.').toHaveValue('20-12345678-6');

  // Escribir 20123456786, probar inválido 20-12345678-9 (0 POST) y guardar válido.
  await page.goto(`/empezar/datos-fiscales?sujeto=${encodeURIComponent(tallerId)}`);
  await campoFiscales.fill('');
  await campoFiscales.pressSequentially('20123456786');
  await expect(campoFiscales, 'El campo CUIT formatea 20123456786 como 20-12345678-6.').toHaveValue('20-12345678-6');
  await campoFiscales.fill('20-12345678-9');
  await comprobarAvisoAccesible(page, campoFiscales, /dígito verificador/i, 'Con dígito verificador inválido muestra aviso y no manda el formulario.');

  await page.getByLabel('Razón social').fill('Ana Taller Ejemplo');
  await elegir(page, 'Condición en IVA', 'Exento');
  await page.getByLabel('Ingresos Brutos').selectOption('contribuyente_local');
  let enviosFiscales = 0;
  const contarPostFiscales = (req: { method: () => string }) => {
    if (req.method() === 'POST') enviosFiscales += 1;
  };
  page.on('request', contarPostFiscales);
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await page.waitForTimeout(300);
  page.off('request', contarPostFiscales);
  expect(enviosFiscales, 'Con dígito verificador inválido muestra aviso y no manda el formulario.').toBe(0);

  await campoFiscales.fill('20-11111111-2');
  const datosFiscales = JSON.parse(await page.locator('input[name="datos"]').inputValue()) as { fiscal: { cuit: string } };
  expect(datosFiscales.fiscal.cuit, 'El formulario envía el CUIT de 11 dígitos sin guiones al motor.').toBe('20111111112');
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  await conPostgres(async (bd) => {
    const [fila] = await bd<{ cuit: string }[]>`select cuit from public.sujetos where id = ${tallerId}::uuid`;
    expect(fila?.cuit).toBe('20111111112');
  });
});
