// EERR 6b-1 (#286): importar planilla con sucursal, turno y compra común. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import ExcelJS from 'exceljs';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

type Sucursal = { nombre: string; activa?: boolean };
type Dims = { sucursales: Sucursal[]; turnos: string[] };
const VARIOS: Dims = { sucursales: [{ nombre: 'Centro' }, { nombre: 'Norte' }, { nombre: 'Sur', activa: false }], turnos: ['Mañana', 'Tarde'] };
const csv = (filas: string[][]) => filas.map((fila) => fila.join(';')).join('\n');
const archivoCsv = (contenido: string, name = 'planilla-dimensiones.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(contenido) });
const boton = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const selector = (page: Page, nombre: string) => page.getByLabel(nombre, { exact: true });
const opcional = (page: Page, nombre: string) => page.getByLabel(`${nombre} (opcional)`, { exact: true });
const alerta = (page: Page) => page.locator('main').getByRole('alert');
const paso = (page: Page, nombre: string) =>
  expect(page.getByRole('list', { name: 'Pasos de la importación' }).locator('[aria-current="step"]')).toHaveText(nombre);
const tablaFilas = (page: Page) => page.getByRole('table', { name: 'Filas de tu planilla' });
const lecturas = (page: Page) => tablaFilas(page).locator('tbody.fila, tbody:not(.fila) > tr');
const filaDe = (page: Page, concepto: string) => tablaFilas(page).locator('tbody').filter({ hasText: concepto });
const celda = (page: Page, concepto: string, etiqueta: string) =>
  filaDe(page, concepto).locator(`td[data-etiqueta="${etiqueta}"]`);

async function comprobarTablaReal(page: Page) {
  const datos = await tablaFilas(page).evaluate((el) => {
    const t = el as HTMLTableElement;
    const cuerpo = t.tBodies[0];
    const fila = cuerpo.rows[0];
    return {
      tabla: getComputedStyle(t).display, thead: getComputedStyle(t.tHead!).display,
      tbody: getComputedStyle(cuerpo).display, fila: getComputedStyle(fila).display,
      celda: getComputedStyle(fila.cells[0]).display,
      cabeceras: t.tHead!.rows[0].cells.length, celdas: fila.cells.length,
      colSpan: cuerpo.rows[1].cells[0].colSpan, filasCuerpo: cuerpo.rows.length,
      scroll: t.parentElement!.scrollWidth, cliente: t.parentElement!.clientWidth,
    };
  });
  expect(datos).toMatchObject({ tabla: 'table', thead: 'table-header-group', tbody: 'table-row-group', fila: 'table-row', celda: 'table-cell', filasCuerpo: 2 });
  expect(datos.celdas).toBe(datos.cabeceras);
  expect(datos.colSpan).toBe(datos.cabeceras);
  expect(datos.scroll).toBeLessThanOrEqual(datos.cliente + 1);
}

async function preparar(page: Page, dims: Dims = VARIOS, profesional?: string) {
  await completarIngreso(page, 'Titular Planilla Dimensiones');
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', {
    nombre: 'Titular Planilla Dimensiones',
    profesionales: profesional ? [{ correo: profesional, especialidad: 'contador', confirmar_propuestas: false, aprobar_cierre: false }] : [],
  });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: sujeto, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const api = `/api/v1/libros/${libro}`;
  const crear = (nombre: string, moneda = 'ARS') => escribir(`${api}/cuentas/alta`, { tipo_cuenta: 'bancos', nombre, moneda }, 201);
  for (const nombre of ['Banco Norte', 'Mercado Pago']) await crear(nombre);
  const cuentas = await (await page.request.get(`${api}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  await escribir(`${api}/medios-pago`, {
    nombre: 'Caja', tipo_destino: 'cuenta', cuenta_id: cuentas.find(({ codigo }) => codigo === '1.1.01.01')!.id, canal: 'salon',
  }, 200, 'put');
  const crearDimension = (tabla: 'sucursales' | 'turnos', nombre: string, orden: number, activa = true) => conPostgres((bd) => (
    tabla === 'sucursales'
      ? bd`insert into public.sucursales (libro_id, nombre, orden, activa) values (${libro}, ${nombre}, ${orden}, ${activa})`
      : bd`insert into public.turnos (libro_id, nombre, orden, activa) values (${libro}, ${nombre}, ${orden}, ${activa})`));
  for (const [i, s] of dims.sucursales.entries()) await crearDimension('sucursales', s.nombre, i + 1, s.activa ?? true);
  for (const [i, t] of dims.turnos.entries()) await crearDimension('turnos', t, i + 1);
  const propuestas = () => conPostgres((bd) => bd<{
    id: string; linea: number; sucursal: string | null; turno: string | null; comun: boolean; motivo: string | null;
  }[]>`select p.id, p.linea, s.nombre as sucursal, t.nombre as turno, p.comun_confirmado as comun, p.motivo_comun as motivo
    from public.propuestas p
    join public.importaciones i on i.id = p.importacion_id
    left join public.sucursales s on s.id = p.sucursal_id
    left join public.turnos t on t.id = p.turno_id
    where p.libro_id = ${libro}::uuid order by i.importado_en, p.linea, p.id`);
  return { libro, propuestas };
}

async function subir(page: Page, archivo: ReturnType<typeof archivoCsv>) {
  const entrada = page.getByLabel('Archivo de movimientos');
  await expect(entrada).toBeEnabled();
  await entrada.setInputFiles(archivo);
  await boton(page, 'Seguir: asociar columnas').click();
  await paso(page, 'Asociar columnas');
}

async function asociar(page: Page, columnas: Record<string, string>) {
  const obligatorios = new Set(['Fecha', 'Motivo', 'Importe', 'Cuenta o medio de pago']);
  for (const [dato, columna] of Object.entries(columnas)) {
    await (obligatorios.has(dato) ? selector(page, dato) : opcional(page, dato)).selectOption({ label: columna });
  }
}

async function verPrevia(page: Page) {
  await boton(page, 'Ver la vista previa').click();
  await paso(page, 'Vista previa');
}

async function capturar(page: Page, info: TestInfo, nombre: string) {
  for (const [ancho, alto] of [[375, 812], [1280, 900]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['oscuro', 'claro'] as const) {
      const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
      if (await cambiar.count()) await cambiar.click();
      await expect(cambiar).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho}px`).toBeLessThanOrEqual(ancho);
      for (const control of await page.locator('main .boton, main .planilla-incluir, main .campo select').all()) {
        if (await control.isVisible()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.screenshot({ path: info.outputPath(`${nombre}-${ancho}-${tema}.png`), animations: 'disabled', fullPage: true });
    }
  }
}

async function espiarPedidos(page: Page) {
  await page.evaluate(() => {
    const ventana = window as unknown as { __pedidos?: string[]; __fetchOriginal?: typeof fetch };
    ventana.__pedidos = [];
    if (!ventana.__fetchOriginal) {
      ventana.__fetchOriginal = window.fetch;
      window.fetch = async (entrada, init) => {
        if (init?.method === 'POST' && String(entrada).includes('/importar/planilla')) {
          const cuerpo = init.body;
          if (typeof cuerpo === 'string') ventana.__pedidos!.push(cuerpo);
          else if (cuerpo instanceof FormData) {
            ventana.__pedidos!.push(JSON.stringify(Array.from(cuerpo.entries()).map(([clave, valor]) => [clave, typeof valor === 'string' ? valor : 'archivo'])));
          }
        }
        return ventana.__fetchOriginal!(entrada, init);
      };
    }
  });
}

async function mapeoDelPedido(page: Page) {
  const cuerpo = await page.evaluate(() => (window as unknown as { __pedidos?: string[] }).__pedidos ?? []);
  const ultimo = cuerpo[cuerpo.length - 1] ?? '';
  if (!ultimo) return {};
  const campos = JSON.parse(ultimo) as [string, string][];
  const valor = campos.find(([clave]) => clave === '0')?.[1] ?? '';
  const args = JSON.parse(valor) as [string, { mapeo?: Record<string, number> }];
  return args[1]?.mapeo ?? {};
}

const FILAS_COMPLETAS = [
  ['Día', 'Concepto', 'Monto', 'Medio', 'Local', 'Turno', '¿Común?', 'Motivo común', 'Aclaración'],
  ['03/11/2026', 'Alquiler del local Centro', '-150000', 'Banco Norte', 'Centro', '', 'No', '', 'Noviembre'],
  ['04/11/2026', 'Compra de café en grano', '-48000', 'Caja', '', '', 'Sí', 'Se compra junto para los dos locales', ''],
  ['05/11/2026', 'Pan para el salón', '-20000', 'Caja', 'Norte', 'Mañana', 'No', '', 'Proveedor del barrio'],
  ['06/11/2026', 'Seguro del local', '-30000', 'Banco Norte', 'Sur', '', 'No', '', 'Vence en diciembre'],
  ['07/11/2026', 'Compra de leche', '-9000', 'Caja', 'Centro', '', 'Sí', 'Mismo motivo', ''],
  ['09/11/2026', 'Gasto sin marca', '-5000', 'Mercado Pago', '', '', 'tal vez', '', ''],
];
const MAPEO_COMPLETO = {
  Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio',
  Sucursal: 'Local', Turno: 'Turno', '¿Es compra común?': '¿Común?', 'Por qué es común': 'Motivo común',
};

test('286 · Mapeo completo, claves opcionales y vista previa con problemas de la base', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro } = await preparar(page);
  await page.goto(`/importar/planilla?libro=${libro}`);
  await subir(page, archivoCsv(csv(FILAS_COMPLETAS)));

  await expect(page.getByRole('group', { name: 'Datos obligatorios' })).toBeVisible();
  const grupo = page.getByRole('group', { name: 'Columnas opcionales' });
  await expect(grupo).toBeVisible();
  for (const nombre of ['Sucursal', 'Turno', '¿Es compra común?', 'Por qué es común']) {
    await expect(opcional(page, nombre)).toBeVisible();
    await expect(page.locator(`#planilla-${nombre === 'Sucursal' ? 'sucursal' : nombre === 'Turno' ? 'turno' : nombre === '¿Es compra común?' ? 'comun' : 'motivo_comun'}-ayuda`)).toBeVisible();
  }
  await expect(page.getByText('Dejá la celda vacía o escribí «Total» si es de todos.')).toHaveCount(2);
  await expect(page.getByText('«Sí» o «No» (o vacío); vale solo para mercadería.')).toBeVisible();
  await expect(page.getByText('Si es común, tiene que traer su motivo.')).toBeVisible();

  // Las opcionales no son obligatorias, pero la columna repetida se controla sobre las ocho.
  await asociar(page, { Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio' });
  await opcional(page, 'Sucursal').selectOption({ label: 'Día' });
  await boton(page, 'Ver la vista previa').click();
  await expect(alerta(page)).toHaveText('Cada columna se usa una sola vez. Revisá que no hayas elegido la misma en dos datos.');
  await paso(page, 'Asociar columnas');
  await asociar(page, { ...MAPEO_COMPLETO });
  await capturar(page, info, 'mapeo');

  await espiarPedidos(page);
  await boton(page, 'Ver la vista previa').click();
  await paso(page, 'Vista previa');
  const mapeo = await mapeoDelPedido(page);
  expect(mapeo).toEqual({ fecha: 0, motivo: 1, importe: 2, cuenta: 3, sucursal: 4, turno: 5, comun: 6, motivo_comun: 7 });
  for (const valor of Object.values(mapeo)) expect(Number.isInteger(valor)).toBe(true);

  await expect(page.getByText('3 listas · 0 ya importadas · 3 con problemas', { exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Sucursal', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Turno', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Compra común', exact: true })).toBeVisible();
  await expect(lecturas(page)).toHaveCount(6);
  await expect(celda(page, 'Alquiler del local Centro', 'Sucursal')).toHaveText('Centro');
  await expect(celda(page, 'Alquiler del local Centro', 'Turno')).toHaveText('Total');
  await expect(celda(page, 'Alquiler del local Centro', 'Compra común')).toHaveText('No');
  await expect(celda(page, 'Compra de café en grano', 'Sucursal')).toHaveText('Total');
  await expect(celda(page, 'Compra de café en grano', 'Turno')).toHaveText('Total');
  await expect(celda(page, 'Compra de café en grano', 'Compra común')).toContainText('Común a todos los locales');
  await expect(celda(page, 'Compra de café en grano', 'Compra común')).toContainText('Se compra junto para los dos locales');
  await expect(celda(page, 'Pan para el salón', 'Sucursal')).toHaveText('Norte');
  await expect(celda(page, 'Pan para el salón', 'Turno')).toHaveText('Mañana');
  await expect(celda(page, 'Pan para el salón', 'Compra común')).toHaveText('No');

  await expect(celda(page, 'Seguro del local', 'Qué encontramos')).toContainText('Línea 5 («Seguro del local»):');
  await expect(celda(page, 'Seguro del local', 'Qué encontramos')).toContainText('La sucursal «Sur» no existe o está desactivada. Sucursales aceptadas: «Centro», «Norte» o vacío/«Total».');
  await expect(celda(page, 'Compra de leche', 'Qué encontramos')).toContainText('Línea 6 («Compra de leche»):');
  await expect(celda(page, 'Compra de leche', 'Qué encontramos')).toContainText('Una compra común no puede tener sucursal. Dejá Sucursal vacía o «Total».');
  await expect(celda(page, 'Gasto sin marca', 'Qué encontramos')).toContainText('Línea 7 («Gasto sin marca»):');
  await expect(celda(page, 'Gasto sin marca', 'Qué encontramos')).toContainText('No se entiende si es compra común «tal vez». Usá «Sí» o «No» (o dejalo vacío).');
  await expect(celda(page, 'Gasto sin marca', 'Compra común')).toHaveText('No se entiende');
  await expect(celda(page, 'Gasto sin marca', 'Compra común').locator('.planilla-mala')).toHaveText('No se entiende');
  await expect(celda(page, 'Seguro del local', 'Sucursal').locator('.planilla-mala')).toHaveText('Sur');
  await expect(celda(page, 'Compra de leche', 'Sucursal').locator('.planilla-mala')).toHaveText('Centro');
  await expect(page.getByText('En Sucursal y Turno, una celda vacía o «Total» se muestra «Total».')).toBeVisible();
  await capturar(page, info, 'vista-previa');
  await comprobarTablaReal(page);
});

test('286 · Mapeo sin columnas nuevas envía lo mismo que hoy', async ({ page }) => {
  test.setTimeout(120_000);
  const { libro } = await preparar(page);
  await page.goto(`/importar/planilla?libro=${libro}`);
  await subir(page, archivoCsv(csv([
    ['Día', 'Concepto', 'Monto', 'Medio'],
    ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte'],
  ])));
  await asociar(page, { Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio' });
  await espiarPedidos(page);
  await boton(page, 'Ver la vista previa').click();
  await paso(page, 'Vista previa');
  const mapeo = await mapeoDelPedido(page);
  expect(mapeo).toEqual({ fecha: 0, motivo: 1, importe: 2, cuenta: 3 });
  for (const valor of Object.values(mapeo)) expect(Number.isInteger(valor)).toBe(true);
  for (const nombre of ['Sucursal', 'Turno', 'Compra común']) {
    await expect(page.getByRole('columnheader', { name: nombre, exact: true })).toHaveCount(0);
  }
  await expect(page.getByText('1 lista · 0 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
  await expect(page.getByText('Las celdas «—» son datos del archivo que no se aplican a una fila ya cargada.')).toHaveCount(0);
});

test('286 · Fila ya importada: celdas «—», original intacta e «Incluir igual» con datos del archivo', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, propuestas } = await preparar(page);
  const base = [
    ['Día', 'Concepto', 'Monto', 'Medio', 'Local', 'Turno', '¿Común?', 'Motivo común'],
    ['03/11/2026', 'Alquiler del local', '-150000', 'Banco Norte', 'Centro', 'Mañana', 'No', ''],
    ['04/11/2026', 'Compra de café en grano', '-48000', 'Caja', '', '', 'Sí', 'Se compra junto para los dos locales'],
  ];
  await page.goto(`/importar/planilla?libro=${libro}`);
  await subir(page, archivoCsv(csv(base), 'original.csv'));
  await asociar(page, MAPEO_COMPLETO);
  await verPrevia(page);
  await boton(page, 'Importar 2 movimientos a la bandeja').click();
  await paso(page, 'Resultado');
  const originales = await propuestas();
  expect(originales).toHaveLength(2);
  expect(originales.map(({ sucursal, turno, comun, motivo }) => ({ sucursal, turno, comun, motivo }))).toEqual([
    { sucursal: 'Centro', turno: 'Mañana', comun: false, motivo: null },
    { sucursal: null, turno: null, comun: true, motivo: 'Se compra junto para los dos locales' },
  ]);

  const nueva = base.map((fila, i) => (i === 1
    ? ['03/11/2026', 'Alquiler del local', '-150000', 'Banco Norte', 'Norte', 'Tarde', 'No', '']
    : i === 2 ? ['04/11/2026', 'Compra de café en grano', '-48000', 'Caja', '', '', 'Sí', 'Otro motivo para los locales'] : fila));
  await boton(page, 'Importar otro archivo').click();
  await subir(page, archivoCsv(csv(nueva), 'segunda.csv'));
  await asociar(page, MAPEO_COMPLETO);
  await verPrevia(page);
  await expect(page.getByText('0 listas · 2 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
  for (const concepto of ['Alquiler del local', 'Compra de café en grano']) {
    await expect(celda(page, concepto, 'Sucursal')).toHaveText('—');
    await expect(celda(page, concepto, 'Turno')).toHaveText('—');
    await expect(celda(page, concepto, 'Compra común')).toHaveText('—');
    await expect(celda(page, concepto, 'Qué encontramos')).toContainText('Ya estaba cargada: queda como está, sin la sucursal, el turno ni la marca de este archivo. Cambialos en la Bandeja (si sigue pendiente) o en el Libro diario («Cambiar»).');
  }
  await expect(page.getByText('Las celdas «—» son datos del archivo que no se aplican a una fila ya cargada.')).toBeVisible();
  await expect(page.getByText('En Sucursal y Turno, una celda vacía o «Total» se muestra «Total».')).toHaveCount(0);
  expect(await propuestas()).toEqual(originales);
  await capturar(page, info, 'ya-importada');

  const incluirAlquiler = boton(page, 'Incluir igual la fila 2');
  await incluirAlquiler.click();
  await expect(incluirAlquiler).toHaveAttribute('aria-pressed', 'true');
  await expect(incluirAlquiler).toHaveText('Se incluye igual ✓');
  await expect(celda(page, 'Alquiler del local', 'Sucursal')).toHaveText('Norte');
  await expect(celda(page, 'Alquiler del local', 'Turno')).toHaveText('Tarde');
  await expect(celda(page, 'Alquiler del local', 'Compra común')).toHaveText('No');
  await expect(celda(page, 'Alquiler del local', 'Qué encontramos')).toContainText('Se carga como un movimiento nuevo, con la sucursal, el turno y la marca de este archivo.');
  await expect(celda(page, 'Compra de café en grano', 'Sucursal')).toHaveText('—');
  await expect(boton(page, 'Importar 1 movimiento a la bandeja')).toBeVisible();
  await expect(page.getByText('Las celdas «—» son datos del archivo que no se aplican a una fila ya cargada.')).toBeVisible();
  await expect(page.getByText('En Sucursal y Turno, una celda vacía o «Total» se muestra «Total».')).toBeVisible();

  const incluirCafe = boton(page, 'Incluir igual la fila 3');
  await incluirCafe.click();
  await expect(celda(page, 'Compra de café en grano', 'Sucursal')).toHaveText('Total');
  await expect(celda(page, 'Compra de café en grano', 'Turno')).toHaveText('Total');
  await expect(celda(page, 'Compra de café en grano', 'Compra común')).toContainText('Común a todos los locales');
  await expect(celda(page, 'Compra de café en grano', 'Compra común')).toContainText('Otro motivo para los locales');
  await expect(boton(page, 'Importar 2 movimientos a la bandeja')).toBeVisible();
  await expect(page.getByText('Las celdas «—» son datos del archivo que no se aplican a una fila ya cargada.')).toHaveCount(0);
  await capturar(page, info, 'ya-importada-incluida');

  await boton(page, 'Importar 2 movimientos a la bandeja').click();
  await paso(page, 'Resultado');
  const todas = await propuestas();
  expect(todas).toHaveLength(4);
  for (const original of originales) expect(todas.find((fila) => fila.id === original.id)).toEqual(original);
  const nuevas = todas.filter((fila) => !originales.some((original) => original.id === fila.id));
  expect(nuevas.map(({ linea, sucursal, turno, comun, motivo }) => ({ linea, sucursal, turno, comun, motivo }))).toEqual([
    { linea: 2, sucursal: 'Norte', turno: 'Tarde', comun: false, motivo: null },
    { linea: 3, sucursal: null, turno: null, comun: true, motivo: 'Otro motivo para los locales' },
  ]);
});

test('286 · Un solo local sin turnos: sin columnas opcionales y pantalla como hoy', async ({ page }, info) => {
  test.setTimeout(120_000);
  const sinTurnos = await preparar(page, { sucursales: [{ nombre: 'Centro' }], turnos: [] });
  await page.goto(`/importar/planilla?libro=${sinTurnos.libro}`);
  await subir(page, archivoCsv(csv([
    ['Día', 'Concepto', 'Monto', 'Medio', 'Aclaración'],
    ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte', 'Noviembre'],
    ['04/11/2026', 'Compra de café y leche', '-12850', 'Caja', ''],
    ['05/11/2026', 'Cobro de catering', '85000', 'Mercado Pago', ''],
  ]), 'un-local.csv'));
  await expect(page.getByRole('group', { name: 'Columnas opcionales' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Datos obligatorios' })).toHaveCount(0);
  await expect(page.getByText('Datos obligatorios', { exact: true })).toHaveCount(0);
  for (const nombre of ['Sucursal', 'Turno', '¿Es compra común?', 'Por qué es común']) await expect(opcional(page, nombre)).toHaveCount(0);
  await asociar(page, { Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio' });
  await capturar(page, info, 'un-local-mapeo');
  await verPrevia(page);
  for (const nombre of ['Sucursal', 'Turno', 'Compra común']) await expect(page.getByRole('columnheader', { name: nombre, exact: true })).toHaveCount(0);
  await expect(page.getByText('3 listas · 0 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
  await expect(lecturas(page)).toHaveCount(3);
  await capturar(page, info, 'un-local-vista-previa');
});

test('286 · Un solo local con turnos: solo se ofrece Turno', async ({ page }, info) => {
  test.setTimeout(150_000);
  const conTurnos = await preparar(page, { sucursales: [{ nombre: 'Centro' }], turnos: ['Mañana', 'Tarde'] });
  await page.goto(`/importar/planilla?libro=${conTurnos.libro}`);
  await subir(page, archivoCsv(csv([
    ['Día', 'Concepto', 'Monto', 'Medio', 'Turno'],
    ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte', 'Mañana'],
  ]), 'un-local-turnos.csv'));
  await expect(page.getByRole('group', { name: 'Columnas opcionales' })).toBeVisible();
  await expect(opcional(page, 'Turno')).toBeVisible();
  for (const nombre of ['Sucursal', '¿Es compra común?', 'Por qué es común']) await expect(opcional(page, nombre)).toHaveCount(0);
  await asociar(page, { Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio', Turno: 'Turno' });
  await verPrevia(page);
  await expect(page.getByRole('columnheader', { name: 'Turno', exact: true })).toBeVisible();
  for (const nombre of ['Sucursal', 'Compra común']) await expect(page.getByRole('columnheader', { name: nombre, exact: true })).toHaveCount(0);
  await expect(celda(page, 'Alquiler del local', 'Turno')).toHaveText('Mañana');
  await page.setViewportSize({ width: 1280, height: 900 });
  await comprobarTablaReal(page);
  await expect(tablaFilas(page).getByRole('columnheader')).toHaveCount(6);
  await capturar(page, info, 'una-opcional');
});

test('286 · Varios locales sin turnos: Sucursal y compra común, sin Turno', async ({ page }, info) => {
  test.setTimeout(150_000);
  const variosSinTurnos = await preparar(page, { sucursales: [{ nombre: 'Centro' }, { nombre: 'Norte' }], turnos: [] });
  await page.goto(`/importar/planilla?libro=${variosSinTurnos.libro}`);
  await subir(page, archivoCsv(csv([
    ['Día', 'Concepto', 'Monto', 'Medio', 'Local', '¿Común?', 'Motivo común'],
    ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte', 'Centro', 'No', ''],
  ]), 'varios-sin-turnos.csv'));
  await expect(page.getByRole('group', { name: 'Columnas opcionales' })).toBeVisible();
  for (const nombre of ['Sucursal', '¿Es compra común?', 'Por qué es común']) await expect(opcional(page, nombre)).toBeVisible();
  await expect(opcional(page, 'Turno')).toHaveCount(0);
  await asociar(page, {
    Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio',
    Sucursal: 'Local', '¿Es compra común?': '¿Común?', 'Por qué es común': 'Motivo común',
  });
  await verPrevia(page);
  await expect(page.getByRole('columnheader', { name: 'Sucursal', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Compra común', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Turno', exact: true })).toHaveCount(0);
  await expect(celda(page, 'Alquiler del local', 'Sucursal')).toHaveText('Centro');
  await page.setViewportSize({ width: 1280, height: 900 });
  await comprobarTablaReal(page);
  await expect(tablaFilas(page).getByRole('columnheader')).toHaveCount(7);
  const anchoComun = await celda(page, 'Alquiler del local', 'Compra común').evaluate((el) => el.getBoundingClientRect().width);
  expect(anchoComun).toBeGreaterThanOrEqual(120);
  await capturar(page, info, 'dos-opcionales');
});

test('286 · Fila con otro problema de lectura y «Sí» en el archivo: «—» en Compra común', async ({ page }) => {
  test.setTimeout(120_000);
  const { libro } = await preparar(page);
  await page.goto(`/importar/planilla?libro=${libro}`);
  await subir(page, archivoCsv(csv([
    ['Día', 'Concepto', 'Monto', 'Medio', 'Local', 'Turno', '¿Común?', 'Motivo común'],
    ['no es fecha', 'Compra con fecha ilegible', '-9000', 'Caja', 'Centro', 'Mañana', 'Sí', 'Mismo motivo'],
    ['31/11/2026', 'Compra con fecha inexistente', '-9000', 'Caja', 'Sur', 'Mañana', 'Sí', 'Mismo motivo'],
    ['03/11/2026', 'Compra con importe fórmula', '=1+1', 'Caja', 'Centro', 'Noche', 'Sí', 'Mismo motivo'],
    ['03/11/2026', 'Compra con cuenta inexistente', '-9000', 'Falta caja', 'Centro', 'Mañana', 'Sí', 'Mismo motivo'],
    ['03/11/2026', 'Compra con sucursal Falta definir', '-9000', 'Caja', 'Falta definir', 'Mañana', 'Sí', 'Mismo motivo'],
  ]), 'lectura.csv'));
  await asociar(page, MAPEO_COMPLETO);
  await verPrevia(page);
  await expect(celda(page, 'Compra con fecha ilegible', 'Sucursal')).toHaveText('Centro');
  await expect(celda(page, 'Compra con fecha ilegible', 'Turno')).toHaveText('Mañana');
  await expect(celda(page, 'Compra con fecha ilegible', 'Compra común')).toHaveText('—');
  await expect(celda(page, 'Compra con fecha ilegible', 'Qué encontramos')).toContainText('No se entiende la fecha');

  await expect(celda(page, 'Compra con fecha inexistente', 'Compra común')).toHaveText('—');
  await expect(celda(page, 'Compra con fecha inexistente', 'Compra común')).not.toHaveText('No');
  await expect(celda(page, 'Compra con fecha inexistente', 'Sucursal').locator('.planilla-mala')).toHaveText('Sur');
  await expect(celda(page, 'Compra con fecha inexistente', 'Qué encontramos')).toContainText('no existe. Revisá el día');

  await expect(celda(page, 'Compra con importe fórmula', 'Compra común')).toHaveText('—');
  await expect(celda(page, 'Compra con importe fórmula', 'Turno').locator('.planilla-mala')).toHaveText('Noche');
  await expect(celda(page, 'Compra con importe fórmula', 'Qué encontramos')).toContainText('es una fórmula');

  for (const concepto of ['Compra con cuenta inexistente', 'Compra con sucursal Falta definir']) {
    await expect(celda(page, concepto, 'Compra común')).toContainText('Común a todos los locales');
    await expect(celda(page, concepto, 'Compra común')).toContainText('Mismo motivo');
  }
  await expect(celda(page, 'Compra con cuenta inexistente', 'Qué encontramos')).toContainText('No existe una cuenta de dinero');
  await expect(celda(page, 'Compra con sucursal Falta definir', 'Sucursal').locator('.planilla-mala')).toHaveText('Falta definir');
});

test('286 · Celda de sucursal o turno ilegible: «—», no «Total»', async ({ page }) => {
  test.setTimeout(120_000);
  const { libro } = await preparar(page);
  await page.goto(`/importar/planilla?libro=${libro}`);
  const excel = new ExcelJS.Workbook();
  excel.addWorksheet('Noviembre').addRows([
    ['Día', 'Concepto', 'Monto', 'Medio', 'Local', 'Turno', '¿Común?', 'Motivo común'],
    ['03/11/2026', 'Compra con sucursal ilegible', '-9000', 'Caja', { error: '#VALUE!' }, 'Mañana', 'No', ''],
    ['04/11/2026', 'Compra con turno ilegible', '-8000', 'Caja', 'Centro', { error: '#VALUE!' }, 'No', ''],
  ]);
  await subir(page, {
    name: 'ilegibles.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await excel.xlsx.writeBuffer()),
  });
  await asociar(page, MAPEO_COMPLETO);
  await verPrevia(page);
  await expect(celda(page, 'Compra con sucursal ilegible', 'Sucursal')).toHaveText('—');
  await expect(celda(page, 'Compra con sucursal ilegible', 'Turno')).toHaveText('Mañana');
  await expect(celda(page, 'Compra con turno ilegible', 'Sucursal')).toHaveText('Centro');
  await expect(celda(page, 'Compra con turno ilegible', 'Turno')).toHaveText('—');
  await expect(celda(page, 'Compra con sucursal ilegible', 'Qué encontramos')).toContainText('No se puede leer la sucursal');
  await expect(celda(page, 'Compra con turno ilegible', 'Qué encontramos')).toContainText('No se puede leer el turno');
});

test('286 · En solo lectura, los nombres de sucursales y turnos no viajan en el HTML', async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const lector = await cuentaInventada('Lector Dimensiones 286');
  const { libro } = await preparar(page, {
    sucursales: [{ nombre: 'Sucursal Secreta' }, { nombre: 'Sucursal Oculta' }],
    turnos: ['Turno Secreto'],
  }, lector.email);
  const contexto = await browser.newContext({ baseURL, locale: 'es-AR' });
  try {
    const otra = await contexto.newPage();
    await entrarConUsuario(otra, lector);
    const headers = { Authorization: `Bearer ${await tokenDePrueba(otra)}` };
    const [invitacion] = await (await otra.request.get('/api/v1/invitaciones', { headers })).json();
    const aceptada = await otra.request.post('/api/v1/invitaciones', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    });
    expect(aceptada.status()).toBe(201);
    await otra.goto(`/importar/planilla?libro=${libro}`);
    await expect(otra.getByText('Tenés acceso de solo lectura a Café Ejemplo.')).toBeVisible();
    await expect(otra.getByLabel('Archivo de movimientos')).toHaveCount(0);
    const recibido = await (await otra.request.get(`/importar/planilla?libro=${libro}`)).text();
    expect(recibido).toContain('Tenés acceso de solo lectura');
    for (const nombre of ['Sucursal Secreta', 'Sucursal Oculta', 'Turno Secreto']) {
      expect(recibido, `El nombre ${nombre} no viaja al navegador.`).not.toContain(nombre);
    }
  } finally {
    await contexto.close();
  }
});

test('286 · Cambiar de empresa limpia el mapeo y usa los catálogos del libro activo', async ({ page }) => {
  test.setTimeout(150_000);
  await completarIngreso(page, 'Titular Dos Empresas 286');
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  const escribir = async (url: string, data: object, metodo: 'post' | 'put' = 'post', esperado = 200) => {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  };
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  const estructura = {
    locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  };
  const abrir = async (libro_id: string) => {
    await operar('guardar_mapa_cobro', { libro_id });
    await operar('guardar_stock_inicial', { libro_id, modo: 'despues' });
    await operar('abrir_libro', { libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '100000' }] });
  };
  await operar('responder_vos', { nombre: 'Titular Dos Empresas 286', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const cafe = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: cafe.sujeto_id, estructura,
    empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }] },
  });
  const sujetos = await (await page.request.get('/api/v1/sujetos', { headers })).json() as { id: string; nombre: string }[];
  const panaderiaSujeto = sujetos.find((s) => s.nombre === 'Panadería Ejemplo')!;
  const detalle = await (await page.request.get(`/api/v1/sujetos/${panaderiaSujeto.id}`, { headers })).json() as { libros: { id: string }[] };
  const panaderia = { sujeto_id: panaderiaSujeto.id, libro_id: detalle.libros[0].id };
  await operar('responder_negocio', {
    sujeto_id: panaderia.sujeto_id, lleva_negocio: true, tipo_negocio: 'comercio', nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operar('guardar_estructura', { sujeto_id: panaderia.sujeto_id, estructura });
  await abrir(cafe.libro_id);
  await abrir(panaderia.libro_id);
  for (const libroId of [cafe.libro_id, panaderia.libro_id]) {
    await escribir(`/api/v1/libros/${libroId}/cuentas/alta`, { tipo_cuenta: 'bancos', nombre: 'Banco Norte', moneda: 'ARS' }, 'post', 201);
  }
  await conPostgres(async (bd) => {
    await bd`insert into public.sucursales (libro_id, nombre, orden) values (${cafe.libro_id}, 'Centro', 1), (${cafe.libro_id}, 'Norte', 2), (${panaderia.libro_id}, 'Única', 1)`;
    await bd`insert into public.turnos (libro_id, nombre, orden) values (${cafe.libro_id}, 'Mañana', 1)`;
  });

  await page.goto(`/importar/planilla?libro=${cafe.libro_id}`);
  await subir(page, archivoCsv(csv([
    ['Día', 'Concepto', 'Monto', 'Medio', 'Local', 'Turno', '¿Común?', 'Motivo común'],
    ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte', 'Centro', 'Mañana', 'No', ''],
  ]), 'cafe.csv'));
  await asociar(page, {
    Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio',
    Sucursal: 'Local', Turno: 'Turno', '¿Es compra común?': '¿Común?', 'Por qué es común': 'Motivo común',
  });
  await expect(selector(page, 'Fecha')).toHaveValue('0');

  await page.getByRole('button', { name: 'Café Ejemplo, empresa activa', exact: true }).click();
  await page.getByRole('link', { name: 'Panadería Ejemplo, Comercio', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/importar/planilla\\?libro=${panaderia.libro_id}`));
  await paso(page, 'Subir archivo');
  await subir(page, archivoCsv(csv([
    ['Día', 'Concepto', 'Monto', 'Medio'],
    ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte'],
  ]), 'panaderia.csv'));
  await expect(selector(page, 'Fecha')).toHaveValue('');
  await expect(page.getByRole('group', { name: 'Columnas opcionales' })).toHaveCount(0);
  await asociar(page, { Fecha: 'Día', Motivo: 'Concepto', Importe: 'Monto', 'Cuenta o medio de pago': 'Medio' });
  await verPrevia(page);
  for (const nombre of ['Sucursal', 'Turno', 'Compra común']) await expect(page.getByRole('columnheader', { name: nombre, exact: true })).toHaveCount(0);
  await expect(page.getByText('1 lista · 0 ya importadas · 0 con problemas', { exact: true })).toBeVisible();
});
