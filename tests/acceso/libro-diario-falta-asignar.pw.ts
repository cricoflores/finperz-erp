// EERR 6c (#271): Falta asignar y ventas sin turno en el Libro diario. Datos 100% inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function preparar(page: Page) {
  await completarIngreso(page, 'Titular Falta');
  const token = await tokenDePrueba(page);
  const headers = { Authorization: `Bearer ${token}` };
  async function escribir(url: string, data: object, esperado = 200) {
    const res = await page.request.post(url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Falta', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura: ESTRUCTURA });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-10-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '1000000' }],
  });
  const cuentas = await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, { headers });
  expect(cuentas.status()).toBe(200);
  const porCodigo = Object.fromEntries((await cuentas.json() as { id: string; codigo: string }[]).map((c) => [c.codigo, c.id]));
  const catalogo = await conPostgres(async (bd) => {
    const sucursales = await bd<{ id: string; nombre: string }[]>`
      insert into public.sucursales (libro_id, nombre, orden)
      values (${negocio.libro_id}, 'Centro', 1), (${negocio.libro_id}, 'Norte', 2) returning id, nombre`;
    const turnos = await bd<{ id: string; nombre: string }[]>`
      insert into public.turnos (libro_id, nombre, hora_desde, hora_hasta, orden)
      values (${negocio.libro_id}, 'Mañana', 8, 14, 1), (${negocio.libro_id}, 'Tarde', 14, 22, 2) returning id, nombre`;
    return {
      centro: sucursales.find((s) => s.nombre === 'Centro')!, norte: sucursales.find((s) => s.nombre === 'Norte')!,
      manana: turnos.find((t) => t.nombre === 'Mañana')!, tarde: turnos.find((t) => t.nombre === 'Tarde')!,
    };
  });
  return { headers, libro: negocio.libro_id, porCodigo, ...catalogo };
}

async function ponerTema(page: Page, tema: 'claro' | 'oscuro') {
  const cambiar = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
  if (await cambiar.count()) await cambiar.click();
  await expect(cambiar).toHaveCount(0);
}

const filaDiario = (page: Page, motivo: string) =>
  page.getByRole('table', { name: 'Libro diario' }).locator('tbody tr').filter({ hasText: motivo });
const celdaSucursal = (fila: ReturnType<typeof filaDiario>) => fila.locator('td').nth(4);
const celdaTurno = (fila: ReturnType<typeof filaDiario>) => fila.locator('td').nth(5);

test('Libro diario · Falta asignar y ventas sin turno: marcas, filtros, un solo local y capturas', async ({ page }, info) => {
  test.setTimeout(180_000);
  const base = await preparar(page);
  const { libro, porCodigo, centro, norte, manana, tarde } = base;
  const urlLista = `/movimientos?libro=${libro}`;
  const operar = async (op: string, data: object) => {
    const res = await page.request.post(`/app/operaciones/${op}`, {
      headers: { ...base.headers, 'Idempotency-Key': randomUUID() }, data,
    });
    expect(res.status(), `${op}: ${res.ok() ? '' : await res.text()}`).toBe(200);
    return res.json();
  };
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-02', tipo: 'manual', motivo: 'Venta sin local ni turno', renglones: [
      { cuenta_id: porCodigo['1.1.01.01'], debe: '1500' },
      { cuenta_id: porCodigo['4.1.01'], haber: '1500' },
    ],
  });
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-03', tipo: 'manual', motivo: 'Venta sin turno en Centro', renglones: [
      { cuenta_id: porCodigo['1.1.01.01'], debe: '1500' },
      { cuenta_id: porCodigo['4.1.01'], haber: '1500', sucursal_id: centro.id },
    ],
  });
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-04', tipo: 'manual', motivo: 'Compra común inventada', renglones: [
      { cuenta_id: porCodigo['5.1.01'], debe: '1000', comun_confirmado: true, motivo_comun: 'Compra conjunta inventada' },
      { cuenta_id: porCodigo['1.1.01.01'], haber: '1000' },
    ],
  });
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-05', tipo: 'manual', motivo: 'Compra sin local', renglones: [
      { cuenta_id: porCodigo['5.1.01'], debe: '2000' },
      { cuenta_id: porCodigo['1.1.01.01'], haber: '2000' },
    ],
  });
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-06', tipo: 'manual', motivo: 'Gasto administrativo sin local', renglones: [
      { cuenta_id: porCodigo['5.3.11'], debe: '500' },
      { cuenta_id: porCodigo['1.1.01.01'], haber: '500' },
    ],
  });
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-07', tipo: 'manual', motivo: 'Venta asignada', renglones: [
      { cuenta_id: porCodigo['1.1.01.01'], debe: '2500' },
      { cuenta_id: porCodigo['4.1.01'], haber: '2500', sucursal_id: norte.id, turno_id: tarde.id },
    ],
  });
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-08', tipo: 'manual', motivo: 'Venta y gasto en dos locales', renglones: [
      { cuenta_id: porCodigo['1.1.01.01'], debe: '2000' },
      { cuenta_id: porCodigo['4.1.01'], haber: '3000', sucursal_id: centro.id, turno_id: manana.id },
      { cuenta_id: porCodigo['5.3.01'], debe: '1000', sucursal_id: norte.id, turno_id: tarde.id },
    ],
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(urlLista);
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Libro diario' })).toBeVisible();

  // Criterio 1: Falta asignar en ventas y en 5.1.01 no común; no en administrativos ni en compra común.
  const filaVentaSin = filaDiario(page, 'Venta sin local ni turno');
  await expect(celdaSucursal(filaVentaSin).getByText('Falta asignar', { exact: true })).toHaveClass(/mov-dim-falta/);
  await expect(celdaTurno(filaVentaSin).getByText('Sin turno', { exact: true })).toHaveClass(/mov-dim-falta/);
  const filaVentaCentro = filaDiario(page, 'Venta sin turno en Centro');
  await expect(celdaSucursal(filaVentaCentro)).toContainText('Centro');
  await expect(celdaSucursal(filaVentaCentro).getByText('Falta asignar', { exact: true })).toHaveCount(0);
  await expect(celdaTurno(filaVentaCentro).getByText('Sin turno', { exact: true })).toHaveClass(/mov-dim-falta/);
  const filaComun = filaDiario(page, 'Compra común inventada');
  await expect(celdaSucursal(filaComun)).toContainText('Común');
  await expect(celdaSucursal(filaComun).getByText('Falta asignar', { exact: true })).toHaveCount(0);
  await expect(celdaTurno(filaComun).getByText('Sin turno', { exact: true })).toHaveCount(0);
  await expect(celdaSucursal(filaDiario(page, 'Compra sin local')).getByText('Falta asignar', { exact: true })).toHaveClass(/mov-dim-falta/);
  await expect(celdaTurno(filaDiario(page, 'Compra sin local')).getByText('Sin turno', { exact: true })).toHaveCount(0);
  await expect(celdaSucursal(filaDiario(page, 'Gasto administrativo sin local'))).toContainText('Total');
  await expect(celdaSucursal(filaDiario(page, 'Gasto administrativo sin local')).getByText('Falta asignar', { exact: true })).toHaveCount(0);
  const filaDoble = filaDiario(page, 'Venta y gasto en dos locales');
  await expect(celdaSucursal(filaDoble)).toContainText('Centro, Norte');
  await expect(celdaTurno(filaDoble)).toContainText('Mañana, Tarde');

  // Varias sucursales: Cambiar queda a la vista a 1280 y Sucursal/Turno ya no fuerzan nowrap.
  expect(await celdaSucursal(filaDoble).evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('normal');
  await filaDoble.scrollIntoViewIfNeeded();
  const botonDobleCambiar = filaDoble.getByRole('button', { name: /^Cambiar sucursal y turno/ });
  await expect(botonDobleCambiar).toBeVisible();
  const scrollTabla = page.locator('section[aria-labelledby="titulo-lista-movimientos"] .tabla-scroll');
  expect(await scrollTabla.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const cajaBoton = await botonDobleCambiar.boundingBox();
  const cajaTabla = await scrollTabla.boundingBox();
  expect(cajaBoton!.x).toBeGreaterThanOrEqual(cajaTabla!.x - 1);
  expect(cajaBoton!.x + cajaBoton!.width).toBeLessThanOrEqual(cajaTabla!.x + cajaTabla!.width + 1);

  for (const [ancho, alto] of [[1280, 900], [375, 812]] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const tema of ['claro', 'oscuro'] as const) {
      await ponerTema(page, tema);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${ancho} ${tema}`).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: info.outputPath(`libro-diario-falta-asignar-${ancho}-${tema}.png`), fullPage: true, animations: 'disabled' });
    }
  }
  await ponerTema(page, 'claro');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Criterio 4: filtro Falta asignar sucursal en la URL, total del filtro y sin la compra común.
  await page.getByLabel('Sucursal', { exact: true }).selectOption('sin_asignar');
  await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
  await expect(page).toHaveURL(/sucursal_id=sin_asignar/);
  await expect(page.getByRole('heading', { name: 'Asientos (2)' })).toBeVisible();
  await expect(filaVentaSin).toBeVisible();
  await expect(filaDiario(page, 'Compra sin local')).toBeVisible();
  await expect(filaComun).toHaveCount(0);
  await expect(filaDiario(page, 'Gasto administrativo sin local')).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Sucursal', { exact: true })).toHaveValue('sin_asignar');
  await expect(page.getByRole('heading', { name: 'Asientos (2)' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Libro diario' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('libro-diario-filtro-sin-asignar-1280-claro.png'), fullPage: true, animations: 'disabled' });

  // Criterio 4: filtro Ventas sin turno en la URL, sin compras ni gastos sin turno.
  await page.goto(urlLista);
  await page.getByLabel('Turno', { exact: true }).selectOption('sin_turno');
  await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
  await expect(page).toHaveURL(/turno_id=sin_turno/);
  await expect(page.getByRole('heading', { name: 'Asientos (2)' })).toBeVisible();
  await expect(filaVentaSin).toBeVisible();
  await expect(filaVentaCentro).toBeVisible();
  await expect(filaDiario(page, 'Compra sin local')).toHaveCount(0);
  await expect(filaComun).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('libro-diario-filtro-sin-turno-1280-claro.png'), fullPage: true, animations: 'disabled' });

  // Criterio 3: con una sola sucursal activa no aparece Falta asignar (ni la opción del filtro).
  await conPostgres((bd) => bd`update public.sucursales set activa=false where id=${norte.id}`);
  try {
    await page.goto(urlLista);
    await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Libro diario' }).getByText('Falta asignar', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Sucursal', { exact: true }).locator('option[value="sin_asignar"]')).toHaveCount(0);
    await expect(celdaSucursal(filaDiario(page, 'Venta sin local ni turno'))).toContainText('Total');
    await expect(celdaTurno(filaDiario(page, 'Venta sin local ni turno')).getByText('Sin turno', { exact: true })).toHaveClass(/mov-dim-falta/);
  } finally {
    await conPostgres((bd) => bd`update public.sucursales set activa=true where id=${norte.id}`);
  }

  // Criterio 4: el total y la paginación del filtro corresponden; Siguiente conserva los filtros.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      select ${libro}::uuid, 1000 + g, '2026-11-15'::date, 'manual', 'Venta paginada ' || g, a.registrado_por, 'persona', 'app'
      from generate_series(1, 52) g, (select registrado_por from public.asientos where libro_id = ${libro}::uuid limit 1) a`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      select a.id, 1, ${porCodigo['1.1.01.01']}::uuid, 1000, 0, 'ARS' from public.asientos a
        where a.libro_id = ${libro}::uuid and a.motivo like 'Venta paginada %'
      union all
      select a.id, 2, ${porCodigo['4.1.01']}::uuid, 0, 1000, 'ARS' from public.asientos a
        where a.libro_id = ${libro}::uuid and a.motivo like 'Venta paginada %'`;
  }));
  await page.goto(`${urlLista}&desde=2026-11-01&hasta=2026-11-30&sucursal_id=sin_asignar`);
  await expect(page.getByRole('heading', { name: 'Asientos (54)' })).toBeVisible();
  await expect(page.getByText('Mostrando 1–50 de 54', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Paginación' }).getByRole('link', { name: 'Siguiente', exact: true }).click();
  await expect(page).toHaveURL(/sucursal_id=sin_asignar/);
  await expect(page).toHaveURL(/pagina=2/);
  await expect(page.getByText('Mostrando 51–54 de 54', { exact: true })).toBeVisible();
});

test('Libro diario · mes cerrado con dos sucursales y hoy una sola activa conserva el filtro al re-filtrar', async ({ page }) => {
  test.setTimeout(120_000);
  const base = await preparar(page);
  const { libro, porCodigo, norte } = base;
  const operar = async (op: string, data: object) => {
    const res = await page.request.post(`/app/operaciones/${op}`, {
      headers: { ...base.headers, 'Idempotency-Key': randomUUID() }, data,
    });
    expect(res.status(), `${op}: ${res.ok() ? '' : await res.text()}`).toBe(200);
    return res.json();
  };
  await operar('registrar_asiento', {
    libro_id: libro, fecha: '2026-10-05', tipo: 'manual', motivo: 'Venta octubre sin local', renglones: [
      { cuenta_id: porCodigo['1.1.01.01'], debe: '1500' },
      { cuenta_id: porCodigo['4.1.01'], haber: '1500' },
    ],
  });
  const foto = await conPostgres(async (bd) => {
    const sucursales = await bd<{ id: string; orden: number; activa: boolean }[]>`
      select id, orden, activa from public.sucursales where libro_id = ${libro}::uuid order by orden, id`;
    const turnos = await bd<{ id: string; orden: number; activa: boolean }[]>`
      select id, orden, activa from public.turnos where libro_id = ${libro}::uuid order by orden, id`;
    const [fila] = await bd<{ usuario_id: string }[]>`
      select registrado_por as usuario_id from public.asientos
      where libro_id = ${libro}::uuid and motivo = 'Venta octubre sin local'`;
    return { dimensiones: { sucursales, turnos }, usuarioId: fila.usuario_id };
  });
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
        preparado_canal, aprobado_por, nombre_aprobador, aprobado_en, dimensiones_cierre)
      values (${libro}::uuid, '2026-10-01'::date, 'ok', ${foto.usuarioId}::uuid, 'persona',
        'app', ${foto.usuarioId}::uuid, 'Titular Falta', now(), ${tx.json(foto.dimensiones)}::jsonb)`;
  }));

  await conPostgres((bd) => bd`update public.sucursales set activa=false where id=${norte.id}`);
  try {
    await page.goto(`/movimientos?libro=${libro}&desde=2026-10-01&hasta=2026-10-31&sucursal_id=sin_asignar`);
    const selectSucursal = page.getByLabel('Sucursal', { exact: true });
    await expect(page.getByRole('heading', { name: 'Asientos (1)' })).toBeVisible();
    await expect(selectSucursal).toHaveValue('sin_asignar');
    await expect(selectSucursal.locator('option[value="sin_asignar"]')).toHaveCount(1);
    const filaOctubre = filaDiario(page, 'Venta octubre sin local');
    await expect(celdaSucursal(filaOctubre).getByText('Falta asignar', { exact: true })).toHaveClass(/mov-dim-falta/);

    await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
    await expect(page).toHaveURL(/sucursal_id=sin_asignar/);
    await expect(page.getByRole('heading', { name: 'Asientos (1)' })).toBeVisible();
    await expect(selectSucursal).toHaveValue('sin_asignar');
    await expect(celdaSucursal(filaDiario(page, 'Venta octubre sin local')).getByText('Falta asignar', { exact: true }))
      .toHaveClass(/mov-dim-falta/);
  } finally {
    await conPostgres((bd) => bd`update public.sucursales set activa=true where id=${norte.id}`);
  }
});
