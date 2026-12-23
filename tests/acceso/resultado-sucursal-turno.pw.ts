// EERR 7a (#268) · Pantalla Resultado con varios meses, sucursal y turno. Datos inventados (Café Ejemplo).
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type Donde = { sucursal_id?: string; turno_id?: string };

async function preparar(page: Page, { dimensiones = true, personal = false } = {}) {
  await completarIngreso(page, 'Titular Resultado');
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, esperado = 200) {
    const res = await page.request.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Resultado', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: personal, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-08-01', confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const lista = await (await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  const cuenta = (codigo: string) => lista.find((c) => c.codigo === codigo)!.id;
  // Un movimiento contra la caja: ventas y propinas entran; descuentos, costos y gastos salen.
  const mover = (fecha: string, codigo: string, importe: string, donde: Donde = {}, sale = codigo.startsWith('5.') || codigo === '4.1.03') => {
    const [lado, contra] = sale ? ['debe', 'haber'] : ['haber', 'debe'];
    return escribir(`/api/v1/libros/${libro}/asientos`, {
      fecha, tipo: 'manual', motivo: 'Movimiento inventado 268',
      renglones: [{ cuenta_id: cuenta(codigo), [lado]: importe, ...donde }, { cuenta_id: cuenta('1.1.01.01'), [contra]: importe }],
    }, 201);
  };
  const crear = async (tabla: 'sucursales' | 'turnos', nombre: string, orden: number, desde = 0) => (await conPostgres((bd) => (
    tabla === 'sucursales'
      ? bd<{ id: string }[]>`insert into public.sucursales (libro_id, nombre, orden) values (${libro}, ${nombre}, ${orden}) returning id`
      : bd<{ id: string }[]>`insert into public.turnos (libro_id, nombre, hora_desde, hora_hasta, orden)
          values (${libro}, ${nombre}, ${desde}, ${desde + 7}, ${orden}) returning id`)))[0].id;
  const d = dimensiones ? {
    centro: await crear('sucursales', 'Centro', 1), norte: await crear('sucursales', 'Norte', 2),
    manana: await crear('turnos', 'Mañana', 1, 7), tarde: await crear('turnos', 'Tarde', 2, 14),
  } : { centro: '', norte: '', manana: '', tarde: '' };
  return { headers, sujeto, libro, cuenta, mover, d };
}
type Base = Awaited<ReturnType<typeof preparar>>;

// Octubre lleva descuentos y comisiones, noviembre es el ejemplo del Experto y diciembre no tiene ventas.
async function cargarTrimestre({ mover, d }: Base) {
  const cm = { sucursal_id: d.centro, turno_id: d.manana };
  await mover('2026-10-05', '4.1.01', '1000000,00', cm);
  await mover('2026-10-06', '4.1.03', '100000,00', cm);
  await mover('2026-10-07', '5.3.05', '50000,00', cm);
  await mover('2026-10-08', '5.1.01', '300000,00', cm);
  await mover('2026-11-02', '4.1.01', '300000,00', cm);
  await mover('2026-11-03', '4.1.01', '200000,00', { sucursal_id: d.centro, turno_id: d.tarde });
  await mover('2026-11-04', '4.1.01', '100000,00', { sucursal_id: d.norte, turno_id: d.manana });
  await mover('2026-11-05', '4.1.01', '100000,00', { sucursal_id: d.norte, turno_id: d.tarde });
  await mover('2026-11-06', '5.3.11', '70000,00');
  await mover('2026-11-07', '5.3.04', '10000,00', { sucursal_id: d.centro });
  await mover('2026-11-08', '5.2.04', '20000,00', { turno_id: d.tarde });
  await mover('2026-11-09', '5.3.15', '15000,00', { sucursal_id: d.norte, turno_id: d.manana });
  await mover('2026-11-10', '2.1.06.01', '40000,00');
  await mover('2026-11-11', '2.1.06.01', '15000,00', {}, true);
  await mover('2026-12-03', '5.3.11', '100000,00');
  await mover('2026-12-04', '5.3.04', '60000,00', { sucursal_id: d.centro });
}

// Inicio arma sus tarjetas cuando el mes tiene ventas de Fudo; sin confirmar, no cambian el resultado.
async function importarVentaDeOctubre(page: Page, { headers, libro }: Base) {
  const planilla = new ExcelJS.Workbook();
  planilla.addWorksheet('Ventas').addRows([
    ['Reporte inventado'], ['Café Ejemplo'], [],
    ['Id', 'Fecha', 'Creación', 'Estado', 'Total'], ['V-268', '05/10/2026', '05/10/2026 09:30', 'Cerrada', '1000000'],
  ]);
  planilla.addWorksheet('Pagos').addRows([
    ['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado'], ['V-268', '05/10/2026', 'Efectivo', '1000000', 'No'],
  ]);
  const res = await page.request.post(`/api/v1/libros/${libro}/importaciones/fudo`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: {
      formato: 'fudo_ventas', nombre_archivo: 'ventas-inventadas.xlsx',
      contenido_base64: Buffer.from(await planilla.xlsx.writeBuffer()).toString('base64'),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
}

const ruta = (libro: string, datos: Record<string, string>) => `/resultado?${new URLSearchParams({ libro, ...datos })}`;
const tabla = (page: Page) => page.getByRole('table', { name: 'Estado de resultados' });
const celdas = (fila: Locator) => fila.locator('td').allTextContents();
const limpiar = (textos: string[]) => textos.map((t) => t.replaceAll('\u00a0', ' '));
const fila = (page: Page, id: string) => page.locator(`tr[data-fila="${id}"]`);

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await cambiar.count()) await cambiar.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'claro' ? 'light' : 'dark');
}

// Recorre la página de arriba abajo y junta lo que «Mis finanzas» pisa en cada posición.
async function contenidoTapado(page: Page) {
  return page.evaluate(async () => {
    const enlace = document.querySelector('.boton-flotante-finanzas')!;
    const tapados = new Set<string>();
    const tope = document.documentElement.scrollHeight - window.innerHeight;
    for (let y = 0; ; y = Math.min(y + 80, tope)) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise(requestAnimationFrame);
      const b = enlace.getBoundingClientRect();
      for (const el of document.querySelectorAll('.er-vista :is(td, th, a, button, li, p, input, select)')) {
        if (!el.checkVisibility()) continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1) tapados.add(el.textContent!);
      }
      if (y >= tope) return [...tapados];
    }
  });
}

test('EERR 7a · meses, filtros en la dirección, propio y común, mayor, partes iguales y mismo margen que Inicio', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page);
  await cargarTrimestre(base);
  const { libro, sujeto, d, cuenta } = base;

  // Criterio 1: estructura A a F, importe y porcentaje por mes, y acumulado con más de un mes.
  await page.goto(ruta(libro, { desde: '2026-10', hasta: '2026-12' }));
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado del negocio' })).toBeVisible();
  await expect(page.getByText('Estado de resultados, octubre 2026 a diciembre 2026.')).toBeVisible();
  await expect(tabla(page).locator('thead th')).toHaveText(
    ['En pesos', 'octubre 2026', '%', 'noviembre 2026', '%', 'diciembre 2026', '%', 'Acumulado', '%'], { ignoreCase: true });
  await expect(page.locator('tr.er-sub .er-letra')).toHaveText(['A', 'B', 'C', 'D', 'E', 'F']);
  expect(limpiar(await celdas(fila(page, 'A')))).toEqual(
    ['+ $ 850.000,00', '100,0 %', '+ $ 700.000,00', '100,0 %', '$ 0,00', '—', '+ $ 1.550.000,00', '100,0 %']);
  // Criterio 7: sin ingresos el porcentaje es «—», no cero.
  expect(limpiar(await celdas(fila(page, 'F')))).toEqual(
    ['+ $ 550.000,00', '64,7 %', '+ $ 585.000,00', '83,6 %', '− $ 160.000,00', '—', '+ $ 975.000,00', '62,9 %']);

  // El porcentaje del renglón final se lee igual que su importe, sobre el fondo oscuro.
  const colores = await fila(page, 'F').locator('td').evaluateAll((tds) => tds.map((td) => getComputedStyle(td.querySelector('span') ?? td).color));
  expect(new Set(colores).size).toBe(1);
  // Tres meses y el acumulado entran a 1280 px sin desplazar la tabla.
  expect(await page.locator('.er-marco').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

  // Criterio 4: el aviso de partes iguales está a la vista y no se puede plegar.
  const firme = page.getByRole('note').filter({ hasText: 'Diciembre 2026 no tiene ventas: lo común se repartió en partes iguales' });
  await expect(firme).toBeVisible();
  await expect(firme).toContainText('en partes iguales entre las sucursales Centro y Norte y, dentro de cada una, entre los turnos Mañana y Tarde.');
  await expect(firme.locator('summary, button')).toHaveCount(0);
  expect(await firme.evaluate((el) => el.closest('details'))).toBeNull();

  // Con varios meses, cada importe de una cuenta lleva a su mayor de ese mes.
  await page.getByRole('button', { name: 'Administrativos' }).click();
  await tabla(page).getByRole('link', { name: /^Mayor de .*, noviembre 2026: − \$\s70\.000,00$/i }).click();
  await expect(page).toHaveURL(new RegExp(`/mayor\\?libro=${libro}&cuenta=${cuenta('5.3.11')}&mes=2026-11`));

  // Criterio 2: el filtro se elige en la pantalla, queda en la dirección y sobrevive a recargar y volver.
  await page.goto(ruta(libro, { mes: '2026-11' }));
  await expect(page.getByText('Estado de resultados, noviembre 2026.')).toBeVisible();
  await expect(page.locator('#er-turno option')).toHaveText(['Total', 'Mañana', 'Tarde', 'Sin turno']);
  await page.getByLabel('Sucursal').selectOption({ label: 'Centro' });
  await page.getByRole('button', { name: 'Ver', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`desde=2026-11&hasta=2026-11&sucursal=${d.centro}`));
  const deCentro = page.getByRole('heading', { level: 1, name: 'Resultado de Centro' });
  await expect(deCentro).toBeVisible();
  await page.reload();
  await expect(deCentro).toBeVisible();
  await expect(page.getByLabel('Sucursal')).toHaveValue(d.centro);

  // Criterio 3: propio, parte de lo común y total; abierto muestra las cuentas y cada una lleva a su mayor.
  await expect(tabla(page).locator('thead th')).toHaveText(['En pesos', 'Propio', 'Parte de lo común', 'noviembre 2026', '%'], { ignoreCase: true });
  expect(limpiar(await celdas(fila(page, 'F')))).toEqual(['+ $ 490.000,00', '− $ 63.333,33', '+ $ 426.666,67', '85,3 %']);
  expect(limpiar(await celdas(fila(page, 'administrativos')))).toEqual(['− $ 10.000,00', '− $ 50.000,00', '− $ 60.000,00', '−12,0 %']);
  // Se abre con el teclado.
  const abrir = page.getByRole('button', { name: 'Administrativos' });
  await expect(abrir).toHaveAttribute('aria-expanded', 'false');
  await abrir.focus();
  await page.keyboard.press('Enter');
  await expect(abrir).toHaveAttribute('aria-expanded', 'true');
  const delSoftware = tabla(page).getByRole('row').filter({ hasText: '5.3.11' });
  expect(limpiar(await celdas(delSoftware))).toEqual(['$ 0,00', '− $ 50.000,00', '− $ 50.000,00', '−10,0 %']);
  await delSoftware.getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/mayor\\?libro=${libro}&cuenta=${cuenta('5.3.11')}&mes=2026-11`));
  await page.goBack();
  await expect(deCentro).toBeVisible();
  await expect(page.getByLabel('Sucursal')).toHaveValue(d.centro);

  // Criterio 9: las propinas van aparte y con filtro se aclara que son de todo el negocio.
  const propinas = page.getByRole('region', { name: 'Propinas del mes' });
  await expect(propinas.getByRole('listitem')).toHaveText([
    /Quedaba de antes\$\s0,00/, /Cobradas en el mes\+ \$\s40\.000,00/, /Repartidas en el mes− \$\s15\.000,00/,
    /Pendiente de repartir\+ \$\s25\.000,00/,
  ]);
  await expect(propinas).toContainText('Son de todo el negocio');
  await expect(tabla(page)).not.toContainText('Propina');

  // Sucursal y turno juntos, turno solo, y «Sin turno».
  await page.getByLabel('Turno').selectOption({ label: 'Mañana' });
  await page.getByRole('button', { name: 'Ver', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado de Centro, Mañana' })).toBeVisible();
  await expect(fila(page, 'F')).toContainText('+ $ 264.000,00');
  await page.getByRole('link', { name: 'Ver todo el negocio' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado del negocio' })).toBeVisible();
  await expect(fila(page, 'F')).toContainText('+ $ 585.000,00');
  await page.getByLabel('Turno').selectOption({ label: 'Sin turno' });
  await page.getByRole('button', { name: 'Ver', exact: true }).click();
  await expect(page).toHaveURL(/turno=sin_turno/);
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado de Sin turno' })).toBeVisible();

  // Varios meses con filtro: el renglón abierto muestra propio y común.
  await page.goto(ruta(libro, { desde: '2026-11', hasta: '2026-12', sucursal: d.centro }));
  await page.getByRole('button', { name: 'Administrativos' }).click();
  const partes = tabla(page).locator('tr.er-detalle');
  expect(limpiar(await celdas(partes.nth(0)))).toEqual(['− $ 10.000,00', '', '− $ 60.000,00', '', '− $ 70.000,00', '']);
  expect(limpiar(await celdas(partes.nth(1)))).toEqual(['− $ 50.000,00', '', '− $ 50.000,00', '', '− $ 100.000,00', '']);

  // Criterio 2: rango al revés, de más de 12 meses o mal escrito avisan sin mostrar números; 12 meses justos sí.
  for (const [desde, hasta, texto] of [
    ['2026-12', '2026-10', 'El mes de Desde tiene que ser anterior o igual al de Hasta.'],
    ['2025-12', '2026-12', 'Se ven hasta 12 meses juntos y elegiste 13. Acortá el período.'],
    ['2026-13', '2026-12', 'Elegí un mes válido en Desde y en Hasta.'],
  ]) {
    await page.goto(ruta(libro, { desde, hasta }));
    await expect(page.locator('main').getByRole('alert')).toHaveText(texto);
    await expect(tabla(page)).toHaveCount(0);
  }
  await page.goto(ruta(libro, { desde: '2026-01', hasta: '2026-12' }));
  await expect(tabla(page).locator('thead th')).toHaveCount(1 + 13 * 2);

  // Criterio 8: Inicio y Resultado muestran el mismo margen, con descuentos y comisiones de por medio.
  await page.goto(ruta(libro, { mes: '2026-10' }));
  expect(limpiar(await celdas(fila(page, 'F')))).toEqual(['+ $ 550.000,00', '64,7 %']);
  await importarVentaDeOctubre(page, base);
  await page.goto(`/?sujeto=${sujeto}&mes=2026-10`);
  await expect(page.locator('[data-bloque="k_resultado"]')).toContainText('$ 550.000,00');
  await expect(page.locator('[data-bloque="k_resultado"]')).toContainText(/64,7\s%/);
});

test('EERR 7a · avisos por mes, sin repartir y mes cerrado', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page);
  const { libro, d, cuenta, mover } = base;
  const cm = { sucursal_id: d.centro, turno_id: d.manana };
  // Agosto se cerró sin foto; septiembre, con una foto que no tiene a Norte.
  await mover('2026-08-10', '4.1.01', '30000,00', cm);
  await mover('2026-09-10', '4.1.01', '30000,00', cm);
  await mover('2026-09-11', '4.1.01', '10000,00', { sucursal_id: d.norte, turno_id: d.manana });
  // Noviembre junta los demás avisos.
  await mover('2026-11-10', '4.1.01', '300000,00', cm);
  await mover('2026-11-11', '4.1.01', '100000,00', { sucursal_id: d.norte });
  await mover('2026-11-12', '5.1.01', '20000,00');
  await mover('2026-11-13', '5.2.01', '50000,00');
  await mover('2026-11-14', '5.3.15', '5000,00');
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`update public.cuentas set renglon_resultado = null where id = ${cuenta('5.3.15')}`;
    const [{ importado_por }] = await tx<{ importado_por: string }[]>`
      select registrado_por as importado_por from public.asientos where libro_id = ${libro} limit 1`;
    const [importacion] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'inventado.csv', ${cuenta('1.1.01.01')}, 2,
        ${importado_por}, 'persona', 'app') returning id`;
    await tx`
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
      select ${libro}, ${importacion.id}, n + 1, '2026-11-20', 'Compra inventada', 'salida', 1000, ${cuenta('1.1.01.01')}, ${cuenta('5.3.11')}
      from generate_series(1, 2) n`;
    // Un cierre viejo no se puede volver a hacer: solo la prueba, sin disparadores, lo simula.
    await tx`set local session_replication_role = replica`;
    for (const [mes, foto] of [['2026-08-01', null], ['2026-09-01', {
      sucursales: [{ id: d.centro, orden: 1, activa: true }], turnos: [{ id: d.manana, orden: 1, activa: true }],
    }]] as const) {
      await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
          aprobado_por, nombre_aprobador, aprobado_en, dimensiones_cierre)
        values (${libro}, ${mes}, 'ok', ${importado_por}, 'persona', 'app', ${importado_por}, 'Titular Resultado', now(),
          ${foto === null ? null : tx.json(foto as never)})`;
    }
  }));

  // Criterio 5: agrupados por mes, con texto claro. Criterio 10: el provisorio lleva a la bandeja.
  await page.goto(ruta(libro, { desde: '2026-08', hasta: '2026-11' }));
  const deMes = (mes: string) => page.locator('details.er-aviso').filter({ has: page.locator('summary', { hasText: mes }) });
  await expect(deMes('agosto 2026').locator('summary')).toContainText('1 aviso en agosto 2026.');
  const noviembre = deMes('noviembre 2026');
  await noviembre.locator('summary').click();
  await expect(noviembre.getByRole('heading', { level: 3 })).toHaveText([
    '2 propuestas pendientes en la bandeja', /^Ventas sin turno: 25,0\s% del mes$/, 'Falta asignar sucursal: 1 cuenta',
    'Falta cargar cargas sociales', 'Hay 1 cuenta sin renglón en el resultado',
  ]);
  await expect(noviembre.getByRole('link', { name: 'Ir a la bandeja' })).toHaveAttribute('href', `/bandeja?libro=${libro}&mes=2026-11`);
  await deMes('agosto 2026').locator('summary').click();
  await expect(deMes('agosto 2026').getByRole('heading', { level: 3 })).toHaveText(['El mes se cerró sin guardar sus sucursales y turnos']);
  await deMes('septiembre 2026').locator('summary').click();
  await expect(deMes('septiembre 2026').getByRole('heading', { level: 3 })).toHaveText(['Hay movimientos con una sucursal o un turno que no estaban al cerrar']);
  await expect(deMes('septiembre 2026')).toContainText(/Suman \$\s10\.000,00 y quedan sin repartir/);
  // Ningún código interno del motor llega a la pantalla.
  expect(await page.locator('.er-vista').innerText()).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
  await capturar(page, info.outputPath('avisos'));

  // Criterio 6: lo que no se pudo repartir se muestra y el total es el del motor.
  const estado = await (await page.request.get(`/api/v1/libros/${libro}/estado-resultados?meses=2026-08,2026-09,2026-11`, { headers: base.headers })).json();
  const motor = (estado.meses as { subtotales: { F: { total_centavos: string } } }[] | undefined)?.map((m) => m.subtotales.F.total_centavos);
  expect(motor).toEqual(['3000000', '4000000', '32500000']);
  expect(limpiar(await celdas(fila(page, 'F'))).filter((_, i) => i % 2 === 0)).toEqual(
    ['+ $ 30.000,00', '+ $ 40.000,00', '$ 0,00', '+ $ 325.000,00', '+ $ 395.000,00']);
  const sinRepartir = page.getByRole('region', { name: 'Sin repartir' });
  await expect(sinRepartir.getByRole('listitem')).toHaveText([/Agosto 2026\+ \$\s30\.000,00/, /Septiembre 2026\+ \$\s10\.000,00/, /Acumulado\+ \$\s40\.000,00/]);
  await expect(sinRepartir).toContainText('Ya está sumado en el total del negocio.');
  await page.goto(ruta(libro, { mes: '2026-08', sucursal: d.centro }));
  await expect(fila(page, 'F')).toContainText('$ 0,00');
  await expect(sinRepartir).toContainText('No está sumado en Centro; sí en el total del negocio.');
});

test('EERR 7a · sin sucursales ni turnos, libro personal, y nada ajeno desde la dirección', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { libro, mover, headers } = await preparar(page, { dimensiones: false, personal: true });
  await mover('2026-11-10', '4.1.01', '300000,00');
  await mover('2026-11-11', '5.1.01', '100000,00');

  // Criterio 11: sin sucursales ni turnos no hay filtros, ni «Sin repartir», ni avisos de asignación.
  await page.goto(ruta(libro, { mes: '2026-11' }));
  expect(limpiar(await celdas(fila(page, 'F')))).toEqual(['+ $ 200.000,00', '66,7 %']);
  await expect(page.getByLabel('Desde')).toBeVisible();
  await expect(page.getByLabel('Sucursal')).toHaveCount(0);
  await expect(page.getByLabel('Turno')).toHaveCount(0);
  await expect(page.locator('.er-aviso')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Sin repartir' })).toHaveCount(0);

  // Criterio 11: el libro personal pedido por la dirección sigue llevando al Inicio.
  const usuario = (JSON.parse(Buffer.from(headers.Authorization.split('.')[1], 'base64url').toString('utf8')) as { sub: string }).sub;
  const [personal] = await conPostgres((bd) => bd<{ id: string }[]>`
    select l.id from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${usuario} and s.clase = 'personal'`);
  expect(personal?.id, 'La persona tiene un libro personal.').toBeTruthy();
  await page.goto(ruta(personal.id, { mes: '2026-11' }));
  await expect(page).toHaveURL((url) => url.pathname === '/');

  // Criterio 15: ni un libro ajeno ni sus sucursales o turnos se ven desde la dirección.
  const otroContexto = await browser.newContext({ locale: 'es-AR' });
  const ajeno = await preparar(await otroContexto.newPage());
  await otroContexto.close();
  await page.goto(ruta(ajeno.libro, { mes: '2026-11' }));
  await expect(page).toHaveURL((url) => url.pathname === '/');
  for (const pedido of [{ sucursal: ajeno.d.centro }, { turno: ajeno.d.manana }, { turno: 'sin_turno' }, { sucursal: 'cualquiera' }] as Record<string, string>[]) {
    await page.goto(ruta(libro, { mes: '2026-11', ...pedido }));
    await expect(page.locator('main').getByRole('alert')).toContainText('No encontramos esa sucursal o ese turno en este negocio.');
    await expect(tabla(page)).toHaveCount(0);
  }
});

async function capturar(page: Page, nombre: string) {
  for (const ancho of [1280, 375]) {
    await page.setViewportSize({ width: ancho, height: ancho === 375 ? 812 : 900 });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho} px`).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: `${nombre}-${ancho}-${tema}.png`, animations: 'disabled', fullPage: true });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('EERR 7a · celular de a un mes, tabla con nombre fijo, «Mis finanzas» sin tapar y capturas', async ({ page }, info) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = await preparar(page);
  await cargarTrimestre(base);
  const { libro, d } = base;
  const tres = { desde: '2026-10', hasta: '2026-12' };

  for (const [nombre, datos] of [
    ['resultado', tres], ['resultado-sucursal', { mes: '2026-11', sucursal: d.centro }],
    ['resultado-sucursal-meses', { ...tres, sucursal: d.centro }],
    ['resultado-sucursal-turno', { mes: '2026-11', sucursal: d.centro, turno: d.manana }],
    ['sin-ventas', { mes: '2026-12' }], ['sin-ventas-sucursal', { mes: '2026-12', sucursal: d.norte }],
  ] as [string, Record<string, string>][]) {
    await page.goto(ruta(libro, datos));
    await expect(tabla(page)).toBeVisible();
    // Un renglón abierto, como en la maqueta.
    if (nombre !== 'resultado') await page.locator('.er-abrir', { hasText: 'Administrativos' }).click();
    await capturar(page, info.outputPath(nombre));
  }

  // Criterio 12: en el celular se ve un mes por vez, en lista y sin tabla para arrastrar.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(ruta(libro, tres));
  const resultadoFinal = page.locator('[data-tel="F"]');
  await expect(page.locator('.er-marco')).toBeHidden();
  const meses = page.getByRole('group', { name: 'Mes a la vista' });
  await expect(meses.getByRole('button')).toHaveText(['Oct', 'Nov', 'Dic', 'Total']);
  await expect(resultadoFinal).toContainText('+ $ 550.000,00');
  await expect(resultadoFinal).not.toContainText('+ $ 585.000,00');
  await meses.getByRole('button', { name: 'noviembre 2026' }).click();
  await expect(meses.getByRole('button', { name: 'noviembre 2026' })).toHaveAttribute('aria-pressed', 'true');
  await expect(resultadoFinal).toContainText('+ $ 585.000,00');
  await expect(resultadoFinal).not.toContainText('+ $ 550.000,00');
  await page.locator('[data-tel="administrativos"] button').click();
  await expect(page.locator('[data-tel="administrativos"]').getByRole('link')).toHaveCount(3);

  // Entre 641 y 1180 px con 12 meses la tabla se desplaza dentro de su recuadro, con el nombre fijo.
  await page.goto(ruta(libro, { desde: '2026-01', hasta: '2026-12' }));
  for (const ancho of [641, 900, 1180]) {
    await page.setViewportSize({ width: ancho, height: 900 });
    const marco = page.locator('.er-marco');
    await expect(marco).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${ancho} px`).toBeLessThanOrEqual(ancho);
    const primera = fila(page, 'F').locator('th');
    const antes = (await primera.boundingBox())!.x;
    const movido = await marco.evaluate((el) => { el.scrollLeft = 9999; return el.scrollLeft; });
    expect(movido, `La tabla se desplaza a ${ancho} px`).toBeGreaterThan(0);
    expect(Math.abs((await primera.boundingBox())!.x - antes)).toBeLessThanOrEqual(1);
  }

  await page.goto(ruta(libro, tres));
  // Criterio 13: «Mis finanzas» no tapa importes ni botones en ningún ancho.
  for (const [ancho, alto] of [[375, 812], [641, 900], [920, 900], [1000, 800], [1280, 900], [1440, 900]]) {
    await page.setViewportSize({ width: ancho, height: alto });
    await expect(page.locator('.boton-flotante-finanzas')).toBeVisible();
    expect(await contenidoTapado(page), `«Mis finanzas» no tapa nada a ${ancho} px`).toEqual([]);
  }
});
