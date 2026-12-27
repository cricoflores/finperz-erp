// #429 · Introducción B: «Todavía no estoy inscripto» en las pantallas actuales. Datos inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, escanearQr, ingresar, tokenDePrueba, verificar } from './ayudas';

const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const FISCAL = {
  cuit: '20123456786', razon_social: 'Ana Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba', desde: '2026-09-15',
};
const MSG_STOCK_RI = 'Tu stock inicial se cargó por el total pagado. Como responsable inscripto puede corresponder otro valor: revisalo con tu contador. No lo cambiamos solo.';

async function operar(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
  return respuesta.json() as Promise<Record<string, unknown>>;
}

async function cuestionario(page: Page) {
  const respuesta = await page.request.get('/api/v1/cuestionario', {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) },
  });
  expect(respuesta.status()).toBe(200);
  return respuesta.json() as Promise<{
    sujeto: { libro_id: string; cuit: string | null; condicion: string | null; categoria: string | null;
      situacion_fiscal: string; sin_inscripcion_previa: boolean } | null;
    otros_negocios?: { sujeto_id: string; nombre: string }[];
  }>;
}

async function apiGet<T>(page: Page, ruta: string): Promise<T> {
  const respuesta = await page.request.get(ruta, { headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) } });
  expect(respuesta.status(), ruta).toBe(200);
  return respuesta.json() as Promise<T>;
}

async function elegir(page: Page, grupo: string, opcion: string) {
  await page.getByRole('group', { name: grupo }).getByRole('radio', {
    name: new RegExp('^' + opcion + '(?![A-Za-zÁ-ú])'),
  }).check();
}

const carpetaCapturas = process.env.FINPERZ_CAPTURAS_429;
async function capturar(page: Page, nombre: string, info: TestInfo) {
  await page.screenshot({
    path: carpetaCapturas ? `${carpetaCapturas}/${nombre}.png` : info.outputPath(`${nombre}.png`),
    animations: 'disabled', fullPage: true,
  });
}
async function capturarDosAnchos(page: Page, nombre: string, info: TestInfo) {
  for (const [ancho, alto] of [[1280, 900], [390, 844]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    const desborde = await page.evaluate(() => {
      const contenido = document.querySelector('main.contenido');
      if (!contenido) return false;
      const margen = contenido.getBoundingClientRect();
      const tarjetas = [...document.querySelectorAll('main.contenido form .tarjeta')].map((t) => t.getBoundingClientRect());
      return document.documentElement.scrollWidth > window.innerWidth + 0.5
        || tarjetas.some((r) => r.left < margen.left - 0.5 || r.right > margen.right + 0.5);
    });
    expect(desborde, `${nombre} a ${ancho}: el contenido queda dentro del margen.`).toBe(false);
    await capturar(page, `${nombre}-${ancho}`, info);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function idDeUsuario(email: string) {
  return conPostgres(async (bd) => {
    const [fila] = await bd<{ id: string }[]>`select id from auth.users where email = ${email}`;
    expect(fila).toBeDefined();
    return fila.id;
  });
}
async function entrarEnInicio(page: Page, usuario: { email: string; contrasena: string }) {
  await page.goto('/entrar');
  await ingresar(page, usuario.email, usuario.contrasena);
  const generador = await escanearQr(page);
  await verificar(page, generador, '/');
}

async function abrirLibroConStockTotal(page: Page, libroId: string, fechaArranque = '2026-09-01') {
  await operar(page, 'guardar_mapa_cobro', { libro_id: libroId });
  await operar(page, 'guardar_stock_inicial', { libro_id: libroId, modo: 'total', total_centavos: '1210000' });
  await operar(page, 'abrir_libro', {
    libro_id: libroId, fecha_arranque: fechaArranque, confirma_condicion_desde_arranque: false,
    saldos: [{ fila: 'caja', centavos: '1000000' }],
  });
}

async function agregarMiembro(sujetoId: string, usuarioId: string, rol: 'dueño' | 'lectura') {
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${usuarioId}) on conflict do nothing`;
    if (rol === 'dueño') {
      await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
        values (${sujetoId}, ${usuarioId}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
    } else {
      await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
        values (${sujetoId}, ${usuarioId}, 'lectura', array['ver'])`;
    }
  });
}

test('429 · De «todavía no estoy inscripto» al libro abierto con stock y después completo la condición', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await completarIngreso(page, 'Ana Ejemplo');
  await page.goto('/empezar/vos');
  await page.getByLabel('Nombre', { exact: true }).fill('Ana Ejemplo');
  await elegir(page, '¿Tenés contador o estudio? Invitalo.', 'No');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/finanzas');
  await elegir(page, '¿Llevás tus finanzas personales?', 'Por ahora no');
  await elegir(page, '¿Usás alguna cuenta o tarjeta personal también para el negocio?', 'No');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/negocio');

  // Paso 3: la tercera opción no pide CUIT ni IVA, conserva propinas y el rechazo del servidor no borra lo elegido.
  await elegir(page, '¿Llevás tu negocio?', 'Sí');
  await expect(page.getByRole('heading', { name: '¿Tu negocio maneja propinas?' })).toBeVisible();
  await elegir(page, '¿Tu negocio maneja propinas?', 'Sí');
  await page.getByLabel('¿Cómo se llama?').fill('Café Ejemplo');
  await elegir(page, '¿Cómo está armado tu negocio?', 'A mi nombre');
  await elegir(page, '¿Tenés socios en la empresa?', 'No');
  await elegir(page, '¿Querés cargar tus datos fiscales ahora?', 'Todavía no estoy inscripto');
  await expect(page.getByLabel('CUIT', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Condición en IVA' })).toHaveCount(0);
  await expect(page.getByText('Podés seguir. Registramos compras y ventas por el total. Cuando te inscribas, cargá tu condición y desde cuándo rige.')).toBeVisible();
  await capturarDosAnchos(page, 'negocio-no-inscripto', info);

  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Tipo de negocio:');
  await expect(page).toHaveURL('/empezar/negocio');
  await expect(page.getByRole('radio', { name: /^Todavía no estoy inscripto/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Sí, maneja propinas/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^A mi nombre/ })).toBeChecked();
  await expect(page.getByLabel('¿Cómo se llama?')).toHaveValue('Café Ejemplo');

  await elegir(page, '¿Qué tipo de negocio es?', 'Gastronomía');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/estructura');

  await elegir(page, '¿Tenés más de una empresa?', 'No');
  await elegir(page, '¿Tenés locales?', 'Sí');
  await page.getByLabel('¿Cuántos?').selectOption('1');
  await elegir(page, '¿Usás punto de venta?', 'Sí');
  await elegir(page, '¿Qué punto de venta usás?', 'Fudo');
  await page.getByLabel('Efectivo').check();
  await elegir(page, '¿Tenés e-commerce?', 'No');
  await elegir(page, '¿Tenés delivery?', 'No');
  await page.getByRole('button', { name: 'Guardar estructura' }).click();
  await expect(page).toHaveURL('/empezar/resumen');

  // Resumen: el recordatorio de «no inscripto» no es el bloqueo «Faltan tus datos fiscales».
  const pendientes = page.getByRole('region', { name: 'Pendientes' });
  await expect(pendientes).toContainText('Todavía no estás inscripto');
  await expect(pendientes).not.toContainText('Faltan tus datos fiscales');
  await expect(page.getByText(/Anotamos que todavía no estás inscripto\. Podés seguir/)).toBeVisible();

  await page.getByRole('link', { name: 'Armar tu mapa' }).click();
  await expect(page).toHaveURL('/empezar/mapa');
  await page.getByRole('button', { name: 'Está bien, seguir' }).click();
  await expect(page).toHaveURL('/empezar/stock');

  // Paso 6: stock sin condición, valuado por el total pagado; rechazo real y luego guarda.
  await expect(page.locator('p.aviso')).toContainText('Todavía no estás inscripto');
  await expect(page.locator('p.aviso')).toContainText('valuamos el stock por el total pagado, con IVA incluido');
  await expect(page.locator('p.aviso').getByRole('link', { name: 'Datos fiscales' })).toHaveAttribute('href', '/empezar/datos-fiscales');
  await expect(page.getByText('Faltan tus datos fiscales')).toHaveCount(0);
  await expect(page.locator('section.tarjeta')).toContainText('con IVA incluido');
  await capturarDosAnchos(page, 'stock-no-inscripto', info);

  await page.getByLabel('Insumo 1', { exact: true }).fill('Café en grano');
  await page.getByLabel('Unidad 1').selectOption('kg');
  await page.getByLabel('Cantidad 1').fill('2');
  await page.getByLabel('Costo unitario 1').fill('9.999.999.999.999.999,99');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('El total del stock excede el máximo de 18 dígitos en centavos.');
  await expect(page).toHaveURL('/empezar/stock');
  await expect(page.getByLabel('Insumo 1', { exact: true })).toHaveValue('Café en grano');
  await expect(page.getByLabel('Cantidad 1')).toHaveValue('2');
  await expect(page.getByLabel('Costo unitario 1')).toHaveValue('9.999.999.999.999.999,99');
  await expect(page.getByRole('radio', { name: /^Por detalle/ })).toBeChecked();

  await page.getByLabel('Cantidad 1').fill('10');
  await page.getByLabel('Costo unitario 1').fill('1.210,00');
  await expect(page.locator('.total-stock .kpi')).toHaveText('$ 12.100,00');
  await page.getByRole('button', { name: 'Seguir' }).click();
  await expect(page).toHaveURL('/empezar/primer-dia');

  // Paso 7: sin confirmación de condición; el rechazo del servidor conserva los campos.
  await expect(page.getByText(/Confirmo que mi condición fiscal ya era la misma/)).toHaveCount(0);
  await page.getByLabel('Fecha de arranque').fill('2026-09-01');
  await page.getByLabel('Efectivo en poder (caja)').fill('180.000,00');
  await page.getByLabel('Separar resultados de años anteriores (3.2.01)').check();
  await page.getByLabel('Resultados acumulados (3.2.01)').fill('1,00');
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('La apertura no cuadra por');
  await expect(page).toHaveURL('/empezar/primer-dia');
  await expect(page.getByLabel('Efectivo en poder (caja)')).toHaveValue('180.000,00');
  await expect(page.getByLabel('Resultados acumulados (3.2.01)')).toHaveValue('1,00');
  await expect(page.getByLabel('Fecha de arranque')).toHaveValue('2026-09-01');

  await page.getByLabel('Separar resultados de años anteriores (3.2.01)').uncheck();
  await page.getByRole('button', { name: 'Abrir el libro' }).click();
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Asiento de apertura' })).toContainText('$ 12.100,00');
  await expect(page.getByRole('region', { name: 'Asiento de apertura' })).toContainText('$ 180.000,00');
  await capturarDosAnchos(page, 'libro-abierto-no-inscripto', info);

  await page.goto('/empezar/stock');
  const stockGuardado = page.getByRole('region', { name: 'Stock inicial guardado' });
  await expect(stockGuardado).toContainText('Último costo de compra por el total pagado, con IVA incluido.');
  await expect(stockGuardado).not.toContainText('como monotributista');
  await capturarDosAnchos(page, 'stock-no-inscripto-guardado', info);
  await page.goto('/empezar/primer-dia');
  await expect(page.getByRole('heading', { name: 'Tu libro ya está abierto.' })).toBeVisible();
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL('/');
  const pendienteFiscal = page.locator('[data-pendiente="datos_fiscales"]');
  await expect(pendienteFiscal).toContainText('Todavía no estás inscripto: registramos compras y ventas por el total.');
  await expect(pendienteFiscal).not.toContainText('Faltan tus datos fiscales');
  await expect(pendienteFiscal.getByRole('link', { name: 'Completar datos fiscales' })).toHaveAttribute('href', '/empezar/datos-fiscales');
  await capturarDosAnchos(page, 'inicio-no-inscripto', info);

  const estadoAntes = await cuestionario(page);
  const libroId = estadoAntes.sujeto!.libro_id;
  const stockAntes = await apiGet<Record<string, unknown>>(page, `/api/v1/libros/${libroId}/stock-inicial`);
  const asientosAntes = await apiGet<unknown[]>(page, `/api/v1/libros/${libroId}/asientos`);

  await pendienteFiscal.getByRole('link', { name: 'Completar datos fiscales' }).click();
  await expect(page).toHaveURL('/empezar/datos-fiscales');
  const vigencia = page.getByLabel('Vigente desde');
  await expect(vigencia).toBeVisible();
  await expect(vigencia).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await capturarDosAnchos(page, 'datos-fiscales', info);

  // Rechazo del servidor (CUIT con prefijo de sociedad) y luego guarda sin tocar lo registrado.
  await page.getByLabel('CUIT', { exact: true }).fill('30-71234567-1');
  await page.getByLabel('Razón social').fill('Ana Ejemplo');
  await elegir(page, 'Condición en IVA', 'Monotributo');
  await page.getByLabel('Categoría', { exact: true }).selectOption('D');
  await page.getByLabel('Actividad para el monotributo').selectOption('venta_de_bienes');
  await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
  await vigencia.fill('2026-09-15');
  const datos = JSON.parse(await page.locator('input[name="datos"]').inputValue()) as { fiscal: { desde: string } };
  expect(datos.fiscal.desde).toBe('2026-09-15');
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('empieza con 20, 23, 24 o 27');
  await expect(page).toHaveURL('/empezar/datos-fiscales');
  await expect(page.getByLabel('Razón social')).toHaveValue('Ana Ejemplo');
  await expect(page.getByRole('radio', { name: /^Monotributo/ })).toBeChecked();
  await expect(page.getByLabel('Categoría', { exact: true })).toHaveValue('D');
  await expect(vigencia).toHaveValue('2026-09-15');

  await page.getByLabel('CUIT', { exact: true }).fill('20-12345678-6');
  await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
  await expect(page).toHaveURL('/empezar/resumen');
  await expect(page.getByText('Monotributo, categoría D')).toBeVisible();
  await expect(page.getByText('Faltan tus datos fiscales')).toHaveCount(0);
  await expect(page.getByText('Todavía no estás inscripto')).toHaveCount(0);
  const estadoDespues = await cuestionario(page);
  expect(estadoDespues.sujeto).toMatchObject({
    cuit: '20123456786', condicion: 'monotributo', categoria: 'D',
    situacion_fiscal: 'declarada', sin_inscripcion_previa: true,
  });
  expect(await apiGet(page, `/api/v1/libros/${libroId}/stock-inicial`)).toEqual(stockAntes);
  expect(await apiGet(page, `/api/v1/libros/${libroId}/asientos`)).toEqual(asientosAntes);

  // Inicio del libro: no ofrece cargar una condición anterior sobre días declarados sin inscripción.
  await page.goto(`/configuracion/inicio-libro?libro=${libroId}`);
  await expect(page.getByRole('heading', { name: 'Inicio del libro', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cambiar fecha de inicio' }).click();
  await page.locator('#nueva-fecha').fill('2026-08-15');
  await page.getByRole('button', { name: 'Seguir: saldos' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cargar la condición anterior' })).toHaveCount(0);
  await expect(page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/)).toHaveCount(0);
  await expect(page.getByText(/Los días anteriores a tu condición figuraban como no inscripto/)).toBeVisible();
  await expect(page.getByText(/antes del .* figurabas como no inscripto/)).toBeVisible();
  await expect(page.getByText('/ Sin inscripción previa :')).toBeVisible();
  await expect(page.getByText('No cubre el 15/08/2026')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Seguir: vista previa' })).toBeEnabled();
  await capturarDosAnchos(page, 'inicio-libro-sin-inscripcion', info);
});

test('429 · Stock con RI posterior al arranque y libro sin abrir va por el total con IVA', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await completarIngreso(page, 'Ana Ejemplo');
  await operar(page, 'responder_vos', { nombre: 'Ana Ejemplo', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'no_inscripto',
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, 'fijar_fecha_arranque', { libro_id: negocio.libro_id, fecha_arranque: '2026-01-01' });
  await operar(page, 'completar_datos_fiscales', {
    sujeto_id: negocio.sujeto_id,
    fiscal: {
      cuit: '20123456786', razon_social: 'Ana Ejemplo', condicion_iva: 'responsable_inscripto',
      regimen_iibb: 'simplificado_cordoba', desde: '2026-02-01',
    },
  });
  await page.goto('/empezar/stock');
  await expect(page.getByRole('heading', { name: '¿Cuánta mercadería tenés?' })).toBeVisible();
  const tarjeta = page.locator('section.tarjeta').first();
  await expect(tarjeta).toContainText('con IVA incluido');
  await expect(tarjeta).toContainText('por el total pagado');
  await expect(tarjeta).not.toContainText('sin IVA');
  await expect(page.getByText('Falta tu condición fiscal')).toHaveCount(0);
  await capturarDosAnchos(page, 'stock-ri-posterior-sin-abrir', info);
});

test('429 · Aviso de stock al declarar RI con vigencia hasta el arranque en la empresa principal y en una segunda', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await completarIngreso(page, 'Ana Ejemplo');
  await operar(page, 'responder_vos', { nombre: 'Ana Ejemplo', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const cafe = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'no_inscripto',
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, 'guardar_estructura', {
    sujeto_id: cafe.sujeto_id, estructura: ESTRUCTURA,
    empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo', cuit: '20111111112' }] },
  });
  const estado = await cuestionario(page);
  const panaderia = estado.otros_negocios!.find((n) => n.nombre === 'Panadería Ejemplo')!;
  await operar(page, 'responder_negocio', {
    sujeto_id: panaderia.sujeto_id, lleva_negocio: true, tipo_negocio: 'comercio',
    nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operar(page, 'guardar_estructura', { sujeto_id: panaderia.sujeto_id, estructura: ESTRUCTURA });
  const libros = await conPostgres(async (bd) => bd<{ libro_id: string; sujeto_id: string }[]>`
    select l.id as libro_id, l.sujeto_id from public.libros l
    where l.sujeto_id in (${cafe.sujeto_id}::uuid, ${panaderia.sujeto_id}::uuid)`);
  for (const libro of libros) await abrirLibroConStockTotal(page, libro.libro_id, '2026-09-01');

  async function completarComoRi(sujetoId: string, cuit: string, razon: string, captura: string) {
    await page.goto(sujetoId === cafe.sujeto_id ? '/empezar/datos-fiscales' : `/empezar/datos-fiscales?sujeto=${sujetoId}`);
    await page.getByLabel('CUIT', { exact: true }).fill(cuit);
    await page.getByLabel('Razón social').fill(razon);
    await elegir(page, 'Condición en IVA', 'Responsable inscripto');
    await page.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
    await page.getByLabel('Vigente desde').fill('2026-09-01');
    await page.getByRole('button', { name: 'Guardar datos fiscales' }).click();
    await expect(page.getByRole('heading', { name: 'Guardamos tus datos fiscales.' })).toBeVisible();
    await expect(page.getByText(MSG_STOCK_RI, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Guardar datos fiscales' })).toHaveCount(0);
    await expect(page.getByLabel('CUIT', { exact: true })).toHaveCount(0);
    const seguir = page.getByRole('link', { name: 'Seguir' });
    await expect(seguir).toHaveAttribute('href', '/empezar/resumen');
    await capturarDosAnchos(page, captura, info);
    await seguir.click();
    await expect(page).toHaveURL('/empezar/resumen');
    await expect(page.getByText(MSG_STOCK_RI, { exact: true })).toBeVisible();
  }
  await completarComoRi(cafe.sujeto_id, '20-12345678-6', 'Ana Ejemplo', 'datos-fiscales-aviso-principal');
  await completarComoRi(panaderia.sujeto_id, '20-11111111-2', 'Panadería Ejemplo', 'datos-fiscales-aviso-segunda');
});

test('429 · Otra persona dueña sin introducción completa datos fiscales; quien no es dueña no ve nada', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await completarIngreso(page, 'Ana Titular');
  await operar(page, 'responder_vos', { nombre: 'Ana Titular', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'no_inscripto',
  }) as { sujeto_id: string; libro_id: string };
  await operar(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura: ESTRUCTURA });
  await abrirLibroConStockTotal(page, negocio.libro_id, '2026-09-01');

  const duena = await cuentaInventada('Beto Dueño');
  const lectura = await cuentaInventada('Carla Lectura');
  await agregarMiembro(negocio.sujeto_id, await idDeUsuario(duena.email), 'dueño');
  await agregarMiembro(negocio.sujeto_id, await idDeUsuario(lectura.email), 'lectura');

  const contextoLectora = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const paginaLectora = await contextoLectora.newPage();
    await entrarEnInicio(paginaLectora, lectura);
    const pendienteLectora = paginaLectora.locator('[data-pendiente="datos_fiscales"]');
    await expect(pendienteLectora).toContainText('Faltan los datos fiscales del negocio: sin ellos no se prende el semáforo del monotributo.');
    await expect(pendienteLectora).not.toContainText('Todavía no estás inscripto');
    await expect(pendienteLectora.getByRole('link')).toHaveCount(0);
    await paginaLectora.goto(`/empezar/datos-fiscales?sujeto=${negocio.sujeto_id}`);
    await expect(paginaLectora.getByRole('main').getByRole('alert')).toContainText('Solo la persona dueña del negocio puede cargar sus datos fiscales.');
    await expect(paginaLectora.getByLabel('CUIT', { exact: true })).toHaveCount(0);
    await expect(paginaLectora.getByRole('button', { name: 'Guardar datos fiscales' })).toHaveCount(0);
    const intento = await paginaLectora.request.post('/app/operaciones/completar_datos_fiscales', {
      headers: { Authorization: 'Bearer ' + await tokenDePrueba(paginaLectora), 'Idempotency-Key': randomUUID() },
      data: { sujeto_id: negocio.sujeto_id, fiscal: { ...FISCAL, cuit: '20111111112' } },
    });
    expect(intento.status()).toBe(403);
  } finally {
    await contextoLectora.close();
  }

  const contextoDueña = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const paginaDueña = await contextoDueña.newPage();
    await entrarEnInicio(paginaDueña, duena);
    await paginaDueña.goto(`/empezar/datos-fiscales?sujeto=${negocio.sujeto_id}`);
    await expect(paginaDueña.getByRole('heading', { name: 'Completá los datos fiscales de Café Ejemplo' })).toBeVisible();
    await paginaDueña.getByLabel('CUIT', { exact: true }).fill('20-12345678-6');
    await paginaDueña.getByLabel('Razón social').fill('Ana Ejemplo');
    await elegir(paginaDueña, 'Condición en IVA', 'Responsable inscripto');
    await paginaDueña.getByLabel('Ingresos Brutos').selectOption('simplificado_cordoba');
    await paginaDueña.getByLabel('Vigente desde').fill('2026-09-01');
    await paginaDueña.getByRole('button', { name: 'Guardar datos fiscales' }).click();
    await expect(paginaDueña.getByRole('heading', { name: 'Guardamos tus datos fiscales.' })).toBeVisible();
    await expect(paginaDueña.getByText(MSG_STOCK_RI, { exact: true })).toBeVisible();
    await expect(paginaDueña.getByRole('button', { name: 'Guardar datos fiscales' })).toHaveCount(0);
    const seguir = paginaDueña.getByRole('link', { name: 'Seguir' });
    await expect(seguir).toHaveAttribute('href', `/?sujeto=${negocio.sujeto_id}`);
    await seguir.click();
    await expect(paginaDueña).toHaveURL(new RegExp(`/\\?sujeto=${negocio.sujeto_id}$`));
    const guardado = await conPostgres(async (bd) => {
      const [fila] = await bd<{ cuit: string; situacion_fiscal: string; sin_inscripcion_previa: boolean }[]>`
        select c.cuit, c.situacion_fiscal, l.sin_inscripcion_previa
        from public.sujetos s join public.contribuyentes c on c.id = s.contribuyente_id
        join public.libros l on l.sujeto_id = s.id
        where s.id = ${negocio.sujeto_id}`;
      return fila;
    });
    expect(guardado).toEqual({ cuit: '20123456786', situacion_fiscal: 'declarada', sin_inscripcion_previa: true });
  } finally {
    await contextoDueña.close();
  }
});

test('429 · Cambiar de empresa en Inicio muestra el recordatorio distinto de no inscripto y de después', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const duena = await completarIngreso(page, 'Ana Ejemplo');
  await operar(page, 'responder_vos', { nombre: 'Ana Ejemplo', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const cafe = await operar(page, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'no_inscripto',
  }) as { sujeto_id: string; libro_id: string };

  let panaderia!: { sujeto_id: string; libro_id: string };
  const contextoB = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
  try {
    const paginaB = await contextoB.newPage();
    await completarIngreso(paginaB, 'Beto Ejemplo');
    await operar(paginaB, 'responder_vos', { nombre: 'Beto Ejemplo', profesionales: [] });
    await operar(paginaB, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
    panaderia = await operar(paginaB, 'responder_negocio', {
      lleva_negocio: true, tipo_negocio: 'comercio', nombre: 'Panadería Ejemplo',
      forma: 'persona_humana', datos_fiscales: 'despues',
    }) as { sujeto_id: string; libro_id: string };
    await operar(paginaB, 'guardar_estructura', { sujeto_id: panaderia.sujeto_id, estructura: ESTRUCTURA });
  } finally {
    await contextoB.close();
  }
  await agregarMiembro(panaderia.sujeto_id, await idDeUsuario(duena.email), 'dueño');
  await operar(page, 'guardar_estructura', { sujeto_id: cafe.sujeto_id, estructura: ESTRUCTURA });
  const libros = await conPostgres(async (bd) => bd<{ libro_id: string; sujeto_id: string }[]>`
    select l.id as libro_id, l.sujeto_id from public.libros l
    where l.sujeto_id in (${cafe.sujeto_id}::uuid, ${panaderia.sujeto_id}::uuid)`);
  for (const libro of libros) {
    await operar(page, 'guardar_mapa_cobro', { libro_id: libro.libro_id });
    await operar(page, 'guardar_stock_inicial', { libro_id: libro.libro_id, modo: 'total', total_centavos: '100000' });
    await operar(page, 'abrir_libro', {
      libro_id: libro.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: false,
      saldos: [{ fila: 'caja', centavos: '1000000' }],
    });
  }

  await page.goto('/');
  const fiscalCafe = page.locator('[data-pendiente="datos_fiscales"]');
  await expect(fiscalCafe, 'El recordatorio de Inicio distingue a quien todavía no está inscripto.')
    .toContainText('Todavía no estás inscripto: registramos compras y ventas por el total.');
  await expect(fiscalCafe.getByRole('link', { name: 'Completar datos fiscales' })).toHaveAttribute('href', '/empezar/datos-fiscales');
  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: /^Panadería Ejemplo, Comercio/ }).click();
  await expect(page).toHaveURL(new RegExp(`\\?sujeto=${panaderia.sujeto_id}$`));
  const fiscalPanaderia = page.locator('[data-pendiente="datos_fiscales"]');
  await expect(fiscalPanaderia).toContainText('Falta tu condición fiscal: mientras tanto registramos por el total y sin cuentas de IVA. Completala cuando quieras.');
  await expect(fiscalPanaderia).not.toContainText('Todavía no estás inscripto');
  await expect(fiscalPanaderia).not.toContainText('Faltan tus datos fiscales');
  await expect(fiscalPanaderia.getByRole('link', { name: 'Completar datos fiscales' }))
    .toHaveAttribute('href', `/empezar/datos-fiscales?sujeto=${panaderia.sujeto_id}`);

  await page.getByRole('button', { name: 'Panadería Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: /^Café Ejemplo, Gastronomía/ }).click();
  await expect(page).toHaveURL(new RegExp(`\\?sujeto=${cafe.sujeto_id}$`));
  await expect(page.locator('[data-pendiente="datos_fiscales"]')).toContainText('Todavía no estás inscripto');
});
