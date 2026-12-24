// R1 (#310): Importar Fudo por pasos, de Ventas al resumen y a la bandeja. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  fudoGastosEjemplo, fudoVentasBandeja, fudoVentasConMesCerrado, fudoVentasInicial,
} from '../../fixtures/fudo-ejemplo';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type Paso = 'Ventas' | 'Gastos' | 'Movimientos de caja';
const xlsx = (name: string, bytes: Uint8Array) => ({
  name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes),
});
const delMes = (nombre: string) => xlsx(nombre, readFileSync(path.join(process.cwd(), 'fixtures', 'fudo-mes-ejemplo', nombre)));
const VENTAS = delMes('ventas-noviembre-ejemplo.xlsx');
const GASTOS = delMes('gastos-noviembre-ejemplo.xlsx');
const MOVIMIENTOS = delMes('movimientos-caja-noviembre-ejemplo.xlsx');

const SIN_VENTAS = 'Sin Ventas, no entran las ventas del mes y el resultado y el cierre quedan incompletos.';
const SIN_GASTOS = 'Sin Gastos, la caja y el resultado del mes quedan incompletos y el cierre no lo avisa.';
const SIN_MOVIMIENTOS = 'Sin Movimientos de caja, la caja del mes queda incompleta y el cierre no lo avisa.';

async function preparar(page: Page, { arranque = '2026-11-01', profesional, segundo = false }: { arranque?: string; profesional?: string; segundo?: boolean } = {}) {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, metodo: 'post' | 'put' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(200);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', {
    nombre: 'Titular Ejemplo',
    profesionales: profesional ? [{ correo: profesional, especialidad: 'contador', confirmar_propuestas: false, aprobar_cierre: false }] : [],
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: [], billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: ['pedidosya'],
    },
    ...(segundo ? { empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }] } } : {}),
  });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: arranque, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
  const api = `/api/v1/libros/${libro}`;
  const cuentas = await (await page.request.get(`${api}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  for (const [nombre, codigo, canal] of [['Efectivo', '1.1.01.01', 'salon'], ['Mercado Pago QR', '1.1.01.06.50', 'salon'], ['PedidosYa', '1.1.01.06.05', 'delivery']]) {
    await escribir(`${api}/medios-pago`, { nombre, tipo_destino: 'cuenta', cuenta_id: cuentas.find((c) => c.codigo === codigo)!.id, canal }, 'put');
  }
  const pendientes = async () => (await (await page.request.get(`${api}/propuestas?estado=pendiente`, { headers })).json() as unknown[]).length;
  return { libro, sujeto, pendientes };
}

async function cerrarMes(libro: string, mes: string) {
  await conPostgres(async (bd) => {
    await bd`alter table public.periodos disable trigger user`;
    await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
      select l.id, ${mes}::date, 'ok', m.usuario_id, 'persona', 'app', m.usuario_id, 'Titular Ejemplo', now()
      from public.libros l join public.membresias m on m.sujeto_id = l.sujeto_id and m.rol = 'dueño' where l.id = ${libro}`;
    await bd`alter table public.periodos enable trigger user`;
  });
}

const boton = (page: Page, name: string) => page.locator('main').getByRole('button', { name, exact: true });
const titulo = (page: Page, name: string) => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
const resultado = (page: Page) => page.locator('[data-resultado-fudo="true"]');
const cifra = (page: Page, dato: string) => resultado(page).locator('.fudo-cifras > div').filter({ hasText: dato }).locator('dd');
const pasos = (page: Page) => page.getByRole('list', { name: 'Pasos de la importación de Fudo' }).getByRole('listitem');
const filas = (page: Page) => page.getByRole('region', { name: 'Lo que entró en cada paso' }).getByRole('listitem');
const falta = (page: Page) => page.getByRole('region', { name: /Qué falta resolver/ });
const saltear = (page: Page) => boton(page, 'No tengo este archivo').click();
const abrir = async (page: Page, libro: string, mes = '2026-11') => {
  await page.goto(`/importar/fudo?libro=${libro}&mes=${mes}`);
  await titulo(page, 'Paso 1 · Ventas');
};

async function elegir(page: Page, paso: Paso, archivo: ReturnType<typeof xlsx>) {
  const entrada = page.getByLabel(`Archivo de ${paso} de Fudo`);
  await expect(entrada).toBeEnabled(); // setInputFiles no espera a que el campo se active.
  await entrada.setInputFiles(archivo);
}
async function subir(page: Page, paso: Paso, archivo: ReturnType<typeof xlsx>, propuestas: number) {
  await elegir(page, paso, archivo);
  await boton(page, `Importar ${paso.toLowerCase()}`).click();
  await expect(resultado(page).locator('dl dd').first()).toHaveText(String(propuestas));
}

/** Escritorio y celular, claro y oscuro: sin desborde, con botones de 44 px y sin prometer que el mes está «completo». */
async function revisar(page: Page, info: TestInfo, nombre: string) {
  const texto = await page.locator('main').innerText();
  expect(texto, `${nombre}: no promete que esté todo`).not.toMatch(/\bcompleto|al día|exitosamente|!/i);
  for (const [ancho, alto] of [[375, 812], [390, 844], [1280, 900]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho}px`).toBeLessThanOrEqual(ancho);
    for (const control of await page.locator('main .boton:visible').all()) {
      expect((await control.boundingBox())!.height, `${nombre}: botón a ${ancho}px`).toBeGreaterThanOrEqual(44);
    }
    if (ancho === 375) continue;
    for (const tema of ['oscuro', 'claro'] as const) {
      const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
      if (await cambiar.count()) await cambiar.click();
      await expect(cambiar).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`${nombre}-${ancho}-${tema}.png`), animations: 'disabled', fullPage: true });
    }
  }
}

test('310 · Recorre los tres pasos, resume y lleva a la bandeja sin asentar nada', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, pendientes } = await preparar(page);
  await abrir(page, libro);
  const bandeja = (n: number) => page.getByRole('navigation', { name: 'Menú del negocio' })
    .getByRole('link', { name: n === 1 ? 'Bandeja, 1 pendiente' : `Bandeja, ${n} pendientes`, exact: true });
  await expect(pasos(page)).toHaveText([/Ventas\s*Ahora/, 'Gastos', 'Movimientos de caja']);
  await expect(page.getByRole('list', { name: 'Hojas del archivo de Ventas' })).toContainText('Propinas opcional');
  await expect(page.locator('main select')).toHaveCount(0);
  await expect(page.locator('main').getByRole('link', { name: 'Productos', exact: true })).toHaveAttribute('href', `/configuracion/productos?libro=${libro}`);
  await revisar(page, info, '01-ventas');

  // Con el teclado: el campo es el primer control y muestra el foco en su zona.
  await page.getByLabel('Archivo de Ventas de Fudo').focus();
  expect(await page.locator('.fudo-zona').evaluate((zona) => getComputedStyle(zona).outlineWidth)).toBe('2px');
  await boton(page, 'Importar ventas').click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('Elegí un archivo Excel (.xlsx) exportado de Fudo.');

  await subir(page, 'Ventas', VENTAS, 40);
  await titulo(page, 'Ventas: quedaron en la bandeja');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(cifra(page, 'propuestas creadas')).toHaveText('40');
  await expect(cifra(page, 'propinas detectadas')).toHaveText(/^\$\s400,00$/);
  await expect(resultado(page)).toContainText('Faltan asignar medios de pago: Billetera Nueva Ejemplo.');
  await expect(resultado(page)).toContainText('Esas ventas no se pueden confirmar en la bandeja y el control del cierre queda en Esperando hasta asignarlos.');
  await expect(resultado(page).getByRole('link', { name: 'Ir a Medios de pago' })).toHaveAttribute('href', `/configuracion/medios-pago?libro=${libro}`);
  await expect(page.getByText('Nada se anota en el libro diario hasta confirmarlo en la bandeja.')).toHaveCount(1);
  await revisar(page, info, '02-ventas-resultado');
  await expect(bandeja(40), 'El menú muestra lo importado sin recargar.').toBeVisible();

  await boton(page, 'Seguir: gastos').click();
  await titulo(page, 'Paso 2 · Gastos');
  await expect(pasos(page)).toHaveText([/Ventas\s*Hecho/, /Gastos\s*Ahora/, 'Movimientos de caja']);
  await expect(page.getByText('Ya importaste las ventas. Ahora, los gastos del mes.')).toBeVisible();
  await revisar(page, info, '03-gastos');
  await subir(page, 'Gastos', GASTOS, 8);
  await revisar(page, info, '04-gastos-resultado');

  await boton(page, 'Seguir: movimientos de caja').click();
  await expect(page.getByText('Ya importaste Ventas y Gastos. Falta Movimientos de caja.')).toBeVisible();
  await revisar(page, info, '05-movimientos');
  await subir(page, 'Movimientos de caja', MOVIMIENTOS, 1);
  await expect(cifra(page, 'propuesta creada')).toHaveText('1');
  await revisar(page, info, '06-movimientos-resultado');

  await boton(page, 'Ver resumen final').click();
  await titulo(page, 'Resumen final');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(filas(page)).toHaveText([/Hecho\s*40 propuestas/, /Hecho\s*8 propuestas/, /Hecho\s*1 propuesta$/]);
  await expect(page.locator('.fudo-total-cifra')).toHaveText('49 propuestas nuevas por confirmar');
  await expect(falta(page).getByRole('listitem')).toHaveText([
    /^Medios de pago sin asignar: Billetera Nueva Ejemplo\. Hasta asignarlos, no se pueden confirmar las propuestas que los usan y, si son ventas, el control del cierre queda en Esperando\./,
    /^Propinas por confirmar: \$\s400,00 \(no se asientan\)\.$/, 'Revisá y confirmá el resto en la bandeja.',
  ]);
  await revisar(page, info, '07-resumen');
  expect(await pendientes()).toBe(49);

  // Volver no pierde lo hecho; salir empieza de nuevo, pero lo importado sigue en la bandeja.
  await boton(page, 'Volver a movimientos de caja').click();
  await expect(cifra(page, 'propuesta creada')).toHaveText('1');
  await boton(page, 'Ver resumen final').click();
  await expect(bandeja(49)).toBeVisible();
  await page.locator('main').getByRole('link', { name: 'Ir a la bandeja' }).click();
  await expect(page).toHaveURL(`/bandeja?libro=${libro}&mes=2026-11`);
  await expect(page.getByRole('heading', { name: 'Bandeja', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('27-bandeja-destino.png'), animations: 'disabled', fullPage: true });
  await abrir(page, libro);
  await expect(pasos(page)).toHaveText([/Ventas\s*Ahora/, 'Gastos', 'Movimientos de caja']);
});

test('310 · Saltear avisa lo que falta y volver permite subirlo', async ({ page }, info) => {
  test.setTimeout(300_000);
  const { libro, pendientes } = await preparar(page);
  const lineas = page.locator('.fudo-info p');

  // Los tres salteados.
  await abrir(page, libro);
  await saltear(page);
  await titulo(page, 'Paso 2 · Gastos');
  await expect(pasos(page)).toHaveText([/Ventas\s*Salteado/, /Gastos\s*Ahora/, 'Movimientos de caja']);
  await expect(lineas).toHaveText([SIN_VENTAS]);
  await expect(page.getByText('Ventas quedó salteado. Ahora, los gastos del mes.')).toBeVisible();
  await revisar(page, info, '16-paso-2-ventas-salteado');
  await saltear(page);
  await expect(lineas).toHaveText([SIN_VENTAS, SIN_GASTOS]);
  await expect(page.getByText('Ventas y Gastos quedaron salteados. Seguí con Movimientos de caja.')).toBeVisible();
  await revisar(page, info, '21-paso-3-ventas-y-gastos-salteados');
  await saltear(page);
  await expect(lineas).toHaveText([SIN_VENTAS, SIN_GASTOS, SIN_MOVIMIENTOS]);
  await expect(filas(page)).toHaveText([/Salteado\s*0 propuestas/, /Salteado\s*0 propuestas/, /Salteado\s*0 propuestas/]);
  await expect(falta(page)).toContainText('No hay propuestas para confirmar.');
  await expect(page.locator('.fudo-total-cifra')).toHaveText('0 propuestas nuevas');
  await expect(page.locator('main').getByRole('link', { name: 'Volver al inicio' })).toBeVisible();
  await revisar(page, info, '24-resumen-todo-salteado');
  expect(await pendientes()).toBe(0);

  // Solo movimientos; del resumen se vuelve a Ventas, el primero salteado.
  await abrir(page, libro);
  await saltear(page);
  await saltear(page);
  await subir(page, 'Movimientos de caja', MOVIMIENTOS, 1);
  await revisar(page, info, '22-movimientos-sin-ventas-ni-gastos');
  await boton(page, 'Ver resumen final').click();
  await expect(lineas).toHaveText([SIN_VENTAS, SIN_GASTOS]);
  await expect(falta(page)).toContainText('Revisá y confirmá las propuestas en la bandeja.');
  await revisar(page, info, '23-resumen-solo-movimientos');
  await boton(page, 'Volver a ventas').click();
  await titulo(page, 'Paso 1 · Ventas');

  // Se retoma Ventas: suma al mismo recorrido, y queda Gastos salteado.
  await subir(page, 'Ventas', VENTAS, 40);
  await boton(page, 'Seguir: gastos').click();
  await saltear(page);
  await titulo(page, 'Paso 3 · Movimientos de caja');
  await expect(lineas).toHaveText([SIN_GASTOS]);
  await revisar(page, info, '08-gastos-salteado');
  await saltear(page);
  await expect(filas(page)).toHaveText([/Hecho\s*40 propuestas/, /Salteado\s*0 propuestas/, /Hecho\s*1 propuesta$/]);
  await expect(lineas, 'Con movimientos ya cargados solo falta Gastos.').toHaveText([SIN_GASTOS]);
  await revisar(page, info, '09-resumen-sin-gastos');
  await boton(page, 'Volver a gastos').click();
  await titulo(page, 'Paso 2 · Gastos');
  await boton(page, 'Volver a ventas').click();
  await expect(cifra(page, 'propuestas creadas'), 'Volver a un paso hecho muestra su resultado.').toHaveText('40');
});

test('310 · Los demás recorridos con salteos muestran solo lo que falta', async ({ page }, info) => {
  test.setTimeout(300_000);
  const { libro } = await preparar(page);
  const lineas = page.locator('.fudo-info p');
  await abrir(page, libro);
  await saltear(page);
  await subir(page, 'Gastos', GASTOS, 8);
  await expect(lineas).toHaveText([SIN_VENTAS]);
  await revisar(page, info, '17-gastos-sin-ventas');
  await boton(page, 'Seguir: movimientos de caja').click();
  await expect(page.getByText('Gastos hecho. Seguí con Movimientos de caja.')).toBeVisible();
  await revisar(page, info, '18-paso-3-sin-ventas');
  await saltear(page);
  await expect(lineas).toHaveText([SIN_VENTAS, SIN_MOVIMIENTOS]);
  await revisar(page, info, '25-resumen-sin-ventas-ni-movimientos');
  await boton(page, 'Volver a gastos').click();
  await boton(page, 'Seguir: movimientos de caja').click();
  await subir(page, 'Movimientos de caja', MOVIMIENTOS, 1);
  await revisar(page, info, '19-movimientos-sin-ventas');
  await boton(page, 'Ver resumen final').click();
  await expect(page.locator('.fudo-total-cifra')).toHaveText('9 propuestas nuevas por confirmar');
  await expect(lineas).toHaveText([SIN_VENTAS]);
  await revisar(page, info, '20-resumen-sin-ventas');
});

test('310 · Saltear algo ya importado para el mes no avisa', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, pendientes } = await preparar(page);
  await abrir(page, libro);
  await subir(page, 'Ventas', VENTAS, 40);
  await boton(page, 'Seguir: gastos').click();
  await saltear(page);
  await saltear(page);
  const lineas = page.locator('.fudo-info p');
  await expect(lineas).toHaveText([SIN_GASTOS, SIN_MOVIMIENTOS]);
  await revisar(page, info, '26-resumen-sin-gastos-ni-movimientos');
  await boton(page, 'Volver a gastos').click();
  await subir(page, 'Gastos', GASTOS, 8);
  await boton(page, 'Seguir: movimientos de caja').click();
  await saltear(page);
  await expect(lineas).toHaveText([SIN_MOVIMIENTOS]);
  await revisar(page, info, '10-resumen-sin-movimientos');

  // En otra visita, Ventas y Gastos de noviembre ya están: saltearlos no es un faltante.
  await abrir(page, libro);
  await saltear(page);
  await titulo(page, 'Paso 2 · Gastos');
  await expect(lineas, 'Saltear Ventas ya importadas para el mes no avisa que faltan.').toHaveCount(0);
  await saltear(page);
  await subir(page, 'Movimientos de caja', MOVIMIENTOS, 1);
  await boton(page, 'Ver resumen final').click();
  await expect(lineas).toHaveCount(0);
  // El total cuenta solo lo de este recorrido, aunque la bandeja ya tenga 48 de antes.
  await expect(page.locator('.fudo-total')).toContainText('Total de esta carga');
  await expect(page.locator('.fudo-total-cifra')).toHaveText('1 propuesta nueva por confirmar');
  expect(await pendientes()).toBe(49);
  await revisar(page, info, '36-resumen-bandeja-ya-cargada');

  // Para octubre no hay nada importado: ahí sí avisa.
  await abrir(page, libro, '2026-10');
  await saltear(page);
  await expect(lineas).toHaveText([SIN_VENTAS]);
});

test('310 · Un archivo equivocado dice en qué paso va y no crea nada', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, pendientes } = await preparar(page);
  await abrir(page, libro);
  await elegir(page, 'Ventas', { ...GASTOS, name: 'notas.txt' });
  await expect(page.locator('main').getByRole('alert')).toHaveText('Elegí un archivo Excel (.xlsx) exportado de Fudo.');
  await elegir(page, 'Ventas', xlsx('grande.xlsx', new Uint8Array(5_000_001)));
  await expect(page.locator('main').getByRole('alert')).toHaveText('El archivo supera el límite de 5 MB.');

  await elegir(page, 'Ventas', GASTOS);
  await expect(page.getByRole('status')).toHaveText('Elegiste gastos-noviembre-ejemplo.xlsx');
  await boton(page, 'Importar ventas').click();
  await expect(page.getByRole('heading', { name: 'Este archivo no es el de Ventas.' })).toBeVisible();
  const alerta = page.locator('main').getByRole('alert');
  await expect(alerta, 'El archivo de otro paso dice en cuál va.').toContainText('El de Gastos va en el paso 2.');
  await expect(alerta).toContainText('El archivo de Ventas de Fudo debe incluir la hoja "Ventas".');
  await expect(resultado(page)).toHaveCount(0);
  await revisar(page, info, '14-archivo-equivocado');
  await boton(page, 'Elegir otro archivo').click();
  await saltear(page);

  await elegir(page, 'Gastos', MOVIMIENTOS);
  await boton(page, 'Importar gastos').click();
  await expect(page.getByRole('heading', { name: 'Este archivo no es el de Gastos.' })).toBeVisible();
  await expect(alerta).toContainText('El de Movimientos de caja va en el paso 3.');
  await boton(page, 'Elegir otro archivo').click();

  // Un Excel que no es de Fudo: sin detalles técnicos.
  const { default: ExcelJS } = await import('exceljs');
  const ajeno = new ExcelJS.Workbook();
  ajeno.addWorksheet('Lista de compras').addRow(['Café', 'Leche']);
  await elegir(page, 'Gastos', xlsx('lista-de-compras.xlsx', new Uint8Array(await ajeno.xlsx.writeBuffer())));
  await boton(page, 'Importar gastos').click();
  await expect(alerta).toHaveText('Este archivo no parece ser de Fudo. Revisá cuál exportaste.');
  await revisar(page, info, '14b-archivo-ajeno');
  expect(await pendientes()).toBe(0);
});

test('310 · Repetido, ya estaban, pagos que no coinciden y gastos «A pagar» se explican sin duplicar', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, pendientes } = await preparar(page);
  const venta = (id: string, importe: string) => ({ id, medio: 'Efectivo', estado: 'Cerrada', importe, dia: '10/11/2026' });
  // Se genera una sola vez: el .xlsx guarda la hora, y generarlo de nuevo daría otro archivo.
  const ventas1 = xlsx('ventas-1.xlsx', await fudoVentasBandeja([venta('V-1', '1.000,00'), venta('V-2', '2.000,00')]));
  await abrir(page, libro);
  await subir(page, 'Ventas', ventas1, 2);

  // El mismo archivo otra vez (G4).
  await boton(page, 'Volver a ventas').click();
  await subir(page, 'Ventas', ventas1, 0);
  await titulo(page, 'Paso 1 · Ventas');
  await expect(resultado(page)).toContainText(/ya se importó el .*\(2 propuestas\)\. No se creó ninguna propuesta nueva\./);
  await expect(cifra(page, 'Importación anterior')).toHaveText('2');
  await revisar(page, info, '13-archivo-repetido');

  // Uno que se superpone: una igual, una con otro importe y una nueva (#312).
  await boton(page, 'Elegir otro archivo').click();
  await subir(page, 'Ventas', xlsx('ventas-2.xlsx', await fudoVentasBandeja([venta('V-1', '1.000,00'), venta('V-2', '2.500,00'), venta('V-3', '3.000,00')])), 1);
  await expect(resultado(page)).toContainText('Entró 1 propuesta nueva. 1 ya estaba y no se volvió a cargar.');
  await expect(cifra(page, 'Ya estaban')).toHaveText('1');
  await expect(resultado(page)).toContainText('1 pago no coincide con lo que ya estaba cargado. No se cargó ni se tocó nada: revisalo en Fudo.');
  await expect(resultado(page).locator('.aviso li')).toHaveText(/^Venta #V-2.* · 10\/11\/2026 · Efectivo · \$\s2\.500,00$/);
  await revisar(page, info, '28-ya-estaban-y-no-coinciden');

  // Todo lo del archivo ya estaba.
  await boton(page, 'Volver a ventas').click();
  await subir(page, 'Ventas', xlsx('ventas-3.xlsx', await fudoVentasBandeja([venta('V-3', '3.000,00')])), 0);
  await expect(resultado(page)).toContainText('Todas las ventas de este archivo ya estaban cargadas. No se creó ninguna propuesta nueva.');
  await revisar(page, info, '29-todo-ya-estaba');

  // Detalle de lo que el lector omite; un gasto pagado con plata de la caja se ve solo en Gastos.
  await boton(page, 'Elegir otro archivo').click();
  await elegir(page, 'Ventas', xlsx('ventas-con-detalle.xlsx', await fudoVentasInicial()));
  await boton(page, 'Importar ventas').click();
  const detalle = page.getByRole('region', { name: 'Detalle del archivo' });
  await expect(detalle).toContainText('Pagos divididos');
  await expect(detalle).toContainText('Canceladas omitidas');
  await revisar(page, info, '30-ventas-con-detalle');
  await boton(page, 'Seguir: gastos').click();
  await subir(page, 'Gastos', xlsx('gastos-a-pagar.xlsx', await fudoGastosEjemplo()), 2);
  await expect(detalle.locator('div').last()).toHaveText('Gastos «A pagar»1 · No entran: se importan cuando se pagan.');
  await revisar(page, info, '31-gastos-a-pagar');
  await boton(page, 'Seguir: movimientos de caja').click();
  await saltear(page);
  await expect(falta(page)).toContainText('Pagos que no coinciden con lo que ya estaba cargado: 1. Revisalos en Fudo.');
  await expect(page.locator('.fudo-total-cifra strong')).toHaveText(String(await pendientes()));
});

test('310 · El mes cerrado no recibe nada y dice qué días quedaron afuera', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, pendientes } = await preparar(page, { arranque: '2026-10-01' });
  await cerrarMes(libro, '2026-10-01');

  // Mes cerrado en parte: entra lo de noviembre y lo de octubre queda afuera.
  await abrir(page, libro);
  await subir(page, 'Ventas', xlsx('ventas-octubre-noviembre.xlsx', await fudoVentasConMesCerrado()), 1);
  await titulo(page, 'Ventas: quedaron en la bandeja');
  await expect(resultado(page)).toContainText('Octubre está cerrado y no acepta movimientos nuevos. No se importó nada de esos días.');
  await expect(resultado(page).getByRole('table').locator('tbody tr')).toHaveText([/30\/10\/2026\s*1\s*Período cerrado \(10\/2026\)/, /31\/10\/2026\s*1\s*Período cerrado/]);
  await revisar(page, info, '32-mes-cerrado-en-parte');
  await boton(page, 'Seguir: gastos').click();
  await saltear(page);
  await saltear(page);
  await expect(filas(page).first()).toHaveText(/Hecho\s*1 propuesta\s*Quedó afuera por mes cerrado: 30\/10 y 31\/10\./);
  await expect(falta(page)).toContainText('Las ventas del 30/10 y 31/10 no están en el libro: octubre no las acepta.');
  await revisar(page, info, '33-resumen-mes-cerrado-en-parte');
  expect(await pendientes()).toBe(1);

  // Todo el archivo cae en un mes cerrado.
  await cerrarMes(libro, '2026-11-01');
  await abrir(page, libro);
  await saltear(page);
  await saltear(page);
  await subir(page, 'Movimientos de caja', MOVIMIENTOS, 0);
  await titulo(page, 'Paso 3 · Movimientos de caja');
  await expect(pasos(page)).toHaveText([/Ventas\s*Salteado/, /Gastos\s*Salteado/, /Movimientos de caja\s*Ahora/]);
  await expect(resultado(page).getByRole('alert')).toContainText('Rechazamos 1 día de períodos cerrados.');
  await expect(resultado(page)).toContainText('Noviembre está cerrado y no acepta movimientos nuevos. No se importó nada de esos días.');
  await expect(page.locator('.fudo-info')).toHaveCount(0);
  await revisar(page, info, '12-mes-cerrado');
  await boton(page, 'Ver resumen final').click();
  await expect(page.getByText('No se anotó nada de este archivo.')).toBeVisible();
  await expect(filas(page).last()).toHaveText(/No entró por mes cerrado\s*0 propuestas/);
  await expect(falta(page)).toContainText('Los movimientos del 22/11 no están en el libro: noviembre no los acepta.');
  await expect(page.locator('main')).not.toContainText('Sin Ventas');
  await revisar(page, info, '15-resumen-mes-cerrado');
  expect(await pendientes()).toBe(1);
});

test('310 · Si se corta la conexión, reintentar no importa dos veces', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, pendientes } = await preparar(page);
  await abrir(page, libro);
  // El servidor importa, pero la respuesta no llega.
  await page.route('**/importar/fudo?**', async (ruta) => {
    if (ruta.request().method() !== 'POST') return ruta.continue();
    await ruta.fetch();
    await ruta.abort('connectionreset');
  });
  await elegir(page, 'Ventas', VENTAS);
  await boton(page, 'Importar ventas').click();
  await expect(page.locator('main').getByRole('alert')).toHaveText('Se cortó la conexión o cambió el archivo. Probá de nuevo; si sigue, volvé a elegir el archivo.');
  await revisar(page, info, '34-conexion-cortada');
  expect(await pendientes()).toBe(40);
  await page.unroute('**/importar/fudo?**');
  await boton(page, 'Importar ventas').click();
  await expect(resultado(page)).toBeVisible();
  await expect(resultado(page).locator('dl dd').first(), 'Reintentar tras un corte devuelve la misma importación.').toHaveText('40');
  await expect(resultado(page)).not.toContainText('ya se importó');
  expect(await pendientes()).toBe(40);
});

test('310 · Con solo ver no hay formulario y se explica qué permiso falta', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(150_000);
  const lector = await cuentaInventada('Lector Ejemplo');
  const { libro } = await preparar(page, { profesional: lector.email });
  const contexto = await browser.newContext({ baseURL, locale: 'es-AR' });
  try {
    const otra = await contexto.newPage();
    await entrarConUsuario(otra, lector);
    const headers = { Authorization: `Bearer ${await tokenDePrueba(otra)}` };
    const [invitacion] = await (await otra.request.get('/api/v1/invitaciones', { headers })).json();
    expect((await otra.request.post('/api/v1/invitaciones', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    })).status()).toBe(201);
    await otra.waitForLoadState();
    await otra.goto(`/importar/fudo?libro=${libro}`);
    await expect(otra.getByRole('navigation', { name: 'Menú del negocio' })).toBeVisible();
    await expect(otra.locator('main input[type="file"]'), 'Sin permiso para confirmar no aparece la subida.').toHaveCount(0);
    await expect(otra.locator('main').getByRole('button')).toHaveCount(0);
    await expect(otra.getByRole('note')).toHaveText('Tenés acceso de solo lectura a Café Ejemplo. Para importar archivos de Fudo necesitás permiso para confirmar; pedíselo a quien administra el negocio.');
    await revisar(otra, info, '35-solo-lectura');
  } finally {
    await contexto.close();
  }
});

test('310 · Cambiar de empresa empieza el recorrido de nuevo', async ({ page }) => {
  test.setTimeout(150_000);
  const { libro } = await preparar(page, { segundo: true });
  await abrir(page, libro);
  await saltear(page);
  await titulo(page, 'Paso 2 · Gastos');
  await page.getByRole('button', { name: /, empresa activa$/ }).click();
  await page.getByRole('link', { name: /^Panadería Ejemplo, / }).click();
  await expect(page.getByRole('button', { name: 'Panadería Ejemplo, empresa activa', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paso 2 · Gastos' })).toHaveCount(0);
  await expect(page.getByText('Ventas quedó salteado.')).toHaveCount(0);
});

// #331: lo anterior al inicio del libro se saltea y se avisa aparte del mes cerrado.
const anteriores = (page: Page) => resultado(page).getByRole('status').filter({ has: page.getByRole('heading', { name: /al inicio del libro\.$/ }) });
const CUBIERTAS = 'Las filas anteriores al inicio del libro no se importaron: quedan cubiertas por los saldos de apertura.';
const importaciones = (libro: string) => conPostgres(async (bd) =>
  (await bd<{ n: number }[]>`select count(*)::integer as n from public.importaciones where libro_id = ${libro}`)[0].n);
async function revisarAnteriores(page: Page, info: TestInfo, nombre: string) {
  await revisar(page, info, nombre);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: info.outputPath(`${nombre}-375-claro.png`), animations: 'disabled', fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
}
async function libroExcel(nombre: string, hojas: Record<string, string[][]>) {
  const { default: ExcelJS } = await import('exceljs');
  const libro = new ExcelJS.Workbook();
  for (const [hoja, renglones] of Object.entries(hojas)) libro.addWorksheet(hoja).addRows(renglones);
  return xlsx(nombre, new Uint8Array(await libro.xlsx.writeBuffer()));
}

test('331 · Un archivo mixto entra desde el inicio del libro y avisa aparte lo anterior', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, pendientes } = await preparar(page);
  const ventas = xlsx('ventas-octubre-noviembre.xlsx', await fudoVentasConMesCerrado());
  await abrir(page, libro);
  await subir(page, 'Ventas', ventas, 1);
  await titulo(page, 'Ventas: quedaron en la bandeja');
  await expect(anteriores(page), 'Lo anterior al inicio se avisa en su propia sección.').toHaveCount(1);
  await expect(anteriores(page).getByRole('heading')).toHaveText('No importamos 2 filas de 2 días anteriores al inicio del libro.');
  await expect(anteriores(page)).toContainText(/Quedan cubiertas por los saldos de apertura\. Total: \$\s11\.000,00\./);
  await expect(anteriores(page).locator('tbody tr')).toHaveText([
    /^30\/10\/2026\s*1\s*\$\s5\.000,00\s*Anterior al inicio del libro \(01\/11\/2026\)$/, /^31\/10\/2026\s*1\s*\$\s6\.000,00\s*Anterior al inicio/,
  ]);
  await expect(resultado(page)).toContainText('2 filas del 30/10 y 31/10 son anteriores al inicio del libro: quedan cubiertas por los saldos de apertura.');
  await expect(resultado(page)).not.toContainText(/cerrado|Rechazamos/);
  await revisarAnteriores(page, info, '37-anteriores-en-parte');

  // El mismo archivo otra vez conserva el aviso.
  await boton(page, 'Volver a ventas').click();
  await subir(page, 'Ventas', ventas, 0);
  await expect(resultado(page)).toContainText('Este archivo ya se importó.');
  await expect(anteriores(page).locator('tbody tr')).toHaveCount(2);
  await revisar(page, info, '38-anteriores-repetido');

  await boton(page, 'Seguir: gastos').click();
  const gasto = (id: string, dia: string, importe: string) => [id, dia, 'Proveedor Ejemplo', 'Varios', 'Gasto inventado', 'Pagado', importe, 'No'];
  await subir(page, 'Gastos', await libroExcel('gastos-mixto.xlsx', {
    Gastos: [['Id', 'Fecha', 'Proveedor', 'Categoría', 'Comentario', 'Estado del pago', 'Importe', 'Cancelado'], gasto('G-1', '31/10/2026', '700,00'), gasto('G-2', '01/11/2026', '800,00')],
    Pagos: [['Id. Gasto', 'Id. Pago', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja', 'Cancelado'],
      ['G-1', 'P-1', '31/10/2026', '700,00', 'Efectivo', 'No', 'No'], ['G-2', 'P-2', '01/11/2026', '800,00', 'Efectivo', 'No', 'No']],
  }), 1);
  await expect(anteriores(page)).toContainText(/No importamos 1 fila de 1 día anterior al inicio del libro\.\s*Queda cubierta por los saldos de apertura\. Total: \$\s700,00\./);
  await boton(page, 'Seguir: movimientos de caja').click();
  const caja = (id: string, dia: string, tipo: string, importe: string) => [id, dia, 'Caja Principal', tipo, importe, 'Movimiento inventado', 'No'];
  await subir(page, 'Movimientos de caja', await libroExcel('caja-mixto.xlsx', { 'Movimientos de caja': [
    ['Id', 'Fecha', 'Caja', 'Tipo', 'Monto', 'Comentario', 'Cancelado'],
    caja('M-1', '30/10/2026', 'Ingreso', '1.500,00'), caja('M-2', '30/10/2026', 'Egreso', '400,00'), caja('M-3', '02/11/2026', 'Ingreso', '20,00'),
  ] }), 1);
  await expect(anteriores(page), 'En caja, lo que entró y lo que salió van por separado.').toContainText(/Entradas: \$\s1\.500,00\. Salidas: \$\s400,00\./);
  await revisarAnteriores(page, info, '39-anteriores-movimientos');
  await boton(page, 'Ver resumen final').click();
  await expect(filas(page)).toHaveText([/Hecho\s*1 propuesta\s*Quedó afuera por ser anterior al inicio: 30\/10 y 31\/10\./,
    /Hecho\s*1 propuesta\s*Quedó afuera por ser anterior al inicio: 31\/10\./, /Hecho\s*1 propuesta\s*Quedó afuera por ser anterior al inicio: 30\/10\./]);
  await expect(page.locator('.fudo-info p')).toHaveText([CUBIERTAS]);
  await expect(falta(page), 'No falta nada: lo anterior ya está en los saldos.').not.toContainText('no están en el libro');
  await revisar(page, info, '40-resumen-anteriores');
  expect(await pendientes()).toBe(3);
});

test('331 · Un archivo entero anterior al inicio avisa y no registra nada', async ({ page }, info) => {
  test.setTimeout(240_000);
  const { libro, pendientes } = await preparar(page, { arranque: '2026-12-01' });
  await abrir(page, libro);
  for (const [i, [paso, archivo]] of ([['Ventas', VENTAS], ['Gastos', GASTOS], ['Movimientos de caja', MOVIMIENTOS]] as const).entries()) {
    await subir(page, paso, archivo, 0);
    await titulo(page, `Paso ${i + 1} · ${paso}`);
    await expect(resultado(page)).toContainText('Todas las filas del archivo son anteriores al inicio del libro (01/12/2026): quedan cubiertas por los saldos de apertura. No se creó ninguna propuesta.');
    await expect(anteriores(page)).toHaveCount(1);
    await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
    if (i === 0) await revisarAnteriores(page, info, '41-todo-anterior');
    await boton(page, i === 2 ? 'Ver resumen final' : i === 0 ? 'Seguir: gastos' : 'Seguir: movimientos de caja').click();
  }
  await expect(filas(page)).toHaveText(Array(3).fill(/Anterior al inicio\s*0 propuestas/));
  await expect(page.getByText('No se anotó nada de este archivo.')).toBeVisible();
  await expect(page.locator('.fudo-info p')).toHaveText([CUBIERTAS]);
  await revisar(page, info, '42-resumen-todo-anterior');
  expect(await pendientes()).toBe(0);
  expect(await importaciones(libro)).toBe(0);
});

test('331 · Con mes cerrado aparecen los dos avisos, cada uno con lo suyo', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, pendientes } = await preparar(page, { arranque: '2026-10-31' });
  await cerrarMes(libro, '2026-10-01');
  await abrir(page, libro);
  await subir(page, 'Ventas', xlsx('ventas-octubre-noviembre.xlsx', await fudoVentasConMesCerrado()), 1);
  await expect(anteriores(page).locator('tbody tr')).toHaveText([/^30\/10\/2026.*Anterior al inicio del libro \(31\/10\/2026\)$/]);
  await expect(resultado(page).getByRole('alert')).toContainText('Rechazamos 1 día de períodos cerrados.');
  await expect(resultado(page).getByRole('alert').locator('tbody tr')).toHaveText([/^31\/10\/2026\s*1\s*Período cerrado \(10\/2026\)$/]);
  await revisarAnteriores(page, info, '43-anteriores-y-mes-cerrado');
  await boton(page, 'Seguir: gastos').click();
  await saltear(page);
  await saltear(page);
  await expect(filas(page).first()).toHaveText(/Quedó afuera por mes cerrado: 31\/10\.\s*Quedó afuera por ser anterior al inicio: 30\/10\./);
  await expect(falta(page)).toContainText('Las ventas del 31/10 no están en el libro: octubre no las acepta.');
  await revisar(page, info, '44-resumen-anteriores-y-mes-cerrado');
  expect(await pendientes()).toBe(1);
});

test('331 · Un pago ya cargado que pasa a antes del inicio y una fila sin importe legible se avisan juntos', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, pendientes } = await preparar(page);
  const caja = (id: string, dia: string, importe: string) => [id, dia, 'Caja Principal', 'Ingreso', importe, 'Movimiento inventado', 'No'];
  const archivo = (nombre: string, ...renglones: string[][]) => libroExcel(nombre, {
    'Movimientos de caja': [['Id', 'Fecha', 'Caja', 'Tipo', 'Monto', 'Comentario', 'Cancelado'], ...renglones],
  });
  await abrir(page, libro);
  await saltear(page);
  await saltear(page);
  await subir(page, 'Movimientos de caja', await archivo('caja-1.xlsx', caja('M-1', '02/11/2026', '100,00')), 1);
  await boton(page, 'Volver a movimientos de caja').click();
  await subir(page, 'Movimientos de caja', await archivo('caja-2.xlsx',
    caja('M-1', '30/10/2026', '100,00'), caja('M-2', '30/10/2026', '40,00'), caja('M-3', '31/10/2026', '12.50')), 0);
  await expect(resultado(page)).toContainText('1 pago no coincide con lo que ya estaba cargado. No se cargó ni se tocó nada: revisalo en Fudo.');
  await expect(resultado(page).getByRole('listitem').filter({ hasText: '#M-1' })).toHaveText(/^Movimiento #M-1 · 30\/10\/2026 · Sin medio de pago · \$\s100,00$/);
  await expect(resultado(page)).toContainText('2 filas del 30/10 y 31/10 son anteriores al inicio del libro: quedan cubiertas por los saldos de apertura.');
  await expect(resultado(page)).not.toContainText('Todas las filas del archivo son anteriores');
  await expect(anteriores(page)).toContainText(/Entradas: \$\s40,00\. Salidas: \$\s0,00\./);
  await expect(anteriores(page)).toContainText('1 fila tiene un importe negativo o ilegible y no está incluida en el total.');
  await revisarAnteriores(page, info, '45-anteriores-y-no-coincide');
  expect(await pendientes()).toBe(1);
});
