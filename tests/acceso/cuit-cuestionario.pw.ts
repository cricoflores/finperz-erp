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

test('R0-133 · Campo CUIT: negocio, socio, empresa y datos fiscales (formato, pegado, borrado, validación, envío y recarga)', async ({ page }) => {
  // === 1. Pantalla de negocio + socio ===
  await prepararPasoNegocio(page);
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByLabel('¿Cómo se llama?').fill('Café Ejemplo');

  // 1a. Campo CUIT o CUIL en socio (Sociedad -> SRL).
  await elegir(page, '¿Cómo está armado tu negocio?', 'Sociedad');
  await elegir(page, '¿Qué tipo de sociedad?', 'SRL');
  await page.getByRole('button', { name: 'Agregar socio' }).click();
  const campoSocio = page.getByRole('region', { name: 'Socio 1' }).getByLabel('CUIT o CUIL');
  await campoSocio.click();
  await campoSocio.pressSequentially('20123456786');
  await expect(campoSocio, 'El campo CUIT formatea 20123456786 como 20-12345678-6.').toHaveValue('20-12345678-6');
  // Letras, símbolos y dígito 12 no cambian el valor.
  await campoSocio.pressSequentially('abc$%9');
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
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Sí');
  const campoNegocio = page.getByLabel('CUIT', { exact: true });

  // Criterio 1 y 2: escribir solo números pone guiones; letras/símbolos y dígito 12 (al final o en el medio) no cambian el valor.
  await campoNegocio.click();
  await campoNegocio.pressSequentially('20123456786');
  await expect(campoNegocio, 'El campo CUIT formatea 20123456786 como 20-12345678-6.').toHaveValue('20-12345678-6');
  await campoNegocio.pressSequentially('x!@9');
  await expect(campoNegocio).toHaveValue('20-12345678-6');

  // Dígito 12 en el medio (cursor después del primer dígito tras el guion) conserva el CUIT sin mutarlo.
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 4);
  });
  await campoNegocio.pressSequentially('9');
  await expect(campoNegocio, 'Con 11 dígitos completos, escribir un dígito 12 en el medio no cambia el CUIT.').toHaveValue('20-12345678-6');

  // Edición con texto seleccionado (seleccionando solo el "2" en 20-12345678-6):
  // 1) insertText sin evento de tecla ("19" y "x", como teclado móvil/dictado/autocompletado) conserva los dígitos fuera de la selección.
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await page.keyboard.insertText('19');
  await expect(
    campoNegocio,
    'Editar o insertar texto con selección conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-11345678-6');

  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await page.keyboard.insertText('x');
  await expect(
    campoNegocio,
    'Editar o insertar texto con selección conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-12345678-6');

  // 2) Escribir una letra con teclado no borra el dígito seleccionado.
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await campoNegocio.press('x');
  await expect(
    campoNegocio,
    'Editar o insertar texto con selección conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-12345678-6');

  // 3) Pegar dos dígitos ("19") sobre un solo dígito seleccionado conserva el "6" final fuera de la selección.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(async () => {
    await navigator.clipboard.writeText('19');
  });
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await page.keyboard.press('ControlOrMeta+v');
  await expect(
    campoNegocio,
    'Editar o insertar texto con selección conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-11345678-6');

  // 3b) Composición de teclado (IME): insertCompositionText no cancelable conserva los dígitos fuera de la selección
  // incluso cuando el pre-edit temporal contiene caracteres no numéricos antes de confirmar.
  const cdp = await page.context().newCDPSession(page);
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await cdp.send('Input.imeSetComposition', { text: 'a', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '19', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '19' });
  await expect(
    campoNegocio,
    'La composición de teclado (IME) con selección conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-11345678-6');

  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await cdp.send('Input.imeSetComposition', { text: 'x', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: 'x' });
  await expect(
    campoNegocio,
    'La composición de teclado (IME) con selección conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-12345678-6');
  await cdp.detach();

  // 3c) Reemplazar una selección ("23") por el mismo texto ("23") colapsa el cursor y la inserción siguiente ("18") se ignora.
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 6);
  });
  await page.keyboard.insertText('23');
  await page.keyboard.insertText('18');
  await expect(
    campoNegocio,
    'Reemplazar una selección por el mismo texto colapsa el cursor al final del reemplazo.',
  ).toHaveValue('20-12345678-6');

  // 3d) Cambio directo por evento input sin beforeinput (autocompletado / relleno programático) formatea el CUIT.
  await campoNegocio.fill('');
  await expect(campoNegocio).toHaveValue('');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    descriptor?.set?.call(el, '20123456786');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(
    campoNegocio,
    'Un cambio directo por evento input sin beforeinput formatea el CUIT.',
  ).toHaveValue('20-12345678-6');

  // 3e) Reemplazo parcial por evento input sin beforeinput (execCommand y setter nativo) conserva dígitos fuera de la selección.
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
    document.execCommand('insertText', false, '19');
  });
  await expect(
    campoNegocio,
    'El respaldo onChange sin beforeinput conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-11345678-6');

  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
    document.execCommand('insertText', false, 'x');
  });
  await expect(
    campoNegocio,
    'El respaldo onChange sin beforeinput conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-12345678-6');

  await campoNegocio.evaluate((el: HTMLInputElement) => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    descriptor?.set?.call(el, '20-119345678-6');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: '19' }));
  });
  await expect(
    campoNegocio,
    'El respaldo onChange sin beforeinput conserva los dígitos fuera de la selección.',
  ).toHaveValue('20-11345678-6');

  // 3f) Durante una composición activa, un beforeinput cancelable no se cancela ni altera el valor antes de compositionend.
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  const resultadoGuardiaComposicion = await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '2' }));
    const evento = new InputEvent('beforeinput', {
      cancelable: true,
      bubbles: true,
      isComposing: true,
      inputType: 'insertText',
      data: '9',
    });
    const noCancelado = el.dispatchEvent(evento);
    const valorDurante = el.value;
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '2' }));
    return { noCancelado, valorDurante };
  });
  expect(
    resultadoGuardiaComposicion,
    'Durante una composición activa, beforeinput no cancela ni altera el valor.',
  ).toEqual({ noCancelado: true, valorDurante: '20-12345678-6' });

  // 4) Borrar con selección (Backspace sobre un dígito y Delete sobre un rango con guion).
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
  });
  await campoNegocio.press('Backspace');
  await expect(campoNegocio).toHaveValue('20-13456786');

  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(1, 5);
  });
  await campoNegocio.press('Delete');
  await expect(campoNegocio).toHaveValue('23-456786');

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

  // Dos beforeinput seguidos sin esperar el render de React aplican ambos borrados.
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(2, 2);
    el.dispatchEvent(new InputEvent('beforeinput', { cancelable: true, bubbles: true, inputType: 'deleteContentForward' }));
    el.dispatchEvent(new InputEvent('beforeinput', { cancelable: true, bubbles: true, inputType: 'deleteContentForward' }));
  });
  await expect(
    campoNegocio,
    'Dos ediciones seguidas sin esperar el render aplican ambos cambios.',
  ).toHaveValue('20-3456786');

  // Al terminar una composición, una edición beforeinput inmediata sin esperar el render aplica ambos cambios.
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');
  await campoNegocio.evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(4, 5);
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '2' }));
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '1' }));
    el.dispatchEvent(new InputEvent('beforeinput', { cancelable: true, bubbles: true, inputType: 'deleteContentForward' }));
  });
  await expect(
    campoNegocio,
    'Al terminar la composición, una edición inmediata sin esperar el render aplica ambos cambios.',
  ).toHaveValue('20-11456786');

  // Criterio 3: pegar con guiones muestra 20-12345678-6 sin guiones dobles.
  await campoNegocio.fill('');
  await campoNegocio.fill('20-12345678-6');
  await expect(campoNegocio).toHaveValue('20-12345678-6');

  // Menos de 11 dígitos avisa que faltan y no manda.
  await campoNegocio.fill('2012345');
  await campoNegocio.blur();
  await comprobarAvisoAccesible(page, campoNegocio, /Faltan 4 dígitos/i, 'Con menos de 11 dígitos avisa cuántos faltan.');

  // Criterio 4: con 20-12345678-9 aparece aviso de dígito verificador y NO manda el formulario (0 POST).
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Monotributo');
  await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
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
