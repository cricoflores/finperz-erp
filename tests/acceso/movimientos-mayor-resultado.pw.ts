import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

async function sinDesbordeHorizontal(page: Page, ancho: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
  expect(await page.evaluate(() => window.innerWidth)).toBe(ancho);
}

function palabrasPartidasEnPantalla() {
  const raiz = document.querySelector('.contenido');
  if (!raiz) return ['sin contenido'];
  const partidas: string[] = [];
  const walker = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  let nodo: Node | null;
  while ((nodo = walker.nextNode())) {
    const padre = nodo.parentElement;
    if (!padre || padre.closest('.solo-lectores, .solo-lectura')) continue;
    if (!(padre as HTMLElement).getClientRects().length) continue;
    for (const coincidencia of (nodo.textContent ?? '').matchAll(/\S+/g)) {
      if (coincidencia[0].length < 3) continue;
      const inicio = coincidencia.index ?? 0;
      const primero = document.createRange();
      primero.setStart(nodo, inicio);
      primero.setEnd(nodo, inicio + 1);
      const ultimo = document.createRange();
      ultimo.setStart(nodo, inicio + coincidencia[0].length - 1);
      ultimo.setEnd(nodo, inicio + coincidencia[0].length);
      const a = primero.getBoundingClientRect();
      const b = ultimo.getBoundingClientRect();
      if (a.width > 0 && b.width > 0 && Math.abs(a.top - b.top) > 1) {
        partidas.push(`${coincidencia[0]} en ${padre.textContent?.trim().slice(0, 40)}`);
      }
    }
  }
  return partidas.slice(0, 20);
}

async function prepararLibroD(page: Page, nombre: string, cajaInicial: string) {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };

  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' | 'patch' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular Inventado D', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre, forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  await operar('guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-10-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: cajaInicial }],
  });

  const api = `/api/v1/libros/${libro}`;
  const resCuentas = await page.request.get(`${api}/cuentas`, { headers });
  expect(resCuentas.status()).toBe(200);
  const cuentas = await resCuentas.json() as { id: string; codigo: string; naturaleza: string; tipo: string }[];
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;
  return { headers, libro, api, escribir, porCodigo };
}

async function prepararNegocioD(page: Page) {
  const { headers, libro, api, escribir, porCodigo } = await prepararLibroD(page, 'Café Inventado D', '100000');
  const rubroActivo = porCodigo('1');
  const caja = porCodigo('1.1.01.01');
  const capital = porCodigo('3.1.01');
  const ventasSalon = porCodigo('4.1.01');
  const propinas = porCodigo('2.1.06.01');
  const alquiler = porCodigo('5.3.01');
  const energia = porCodigo('5.3.02');

  // Renombramos una cuenta base con rol (4.1.01, que sí se puede renombrar).
  await escribir(`/api/v1/cuentas/${ventasSalon.id}/nombre`, { nombre: 'Ventas Salón Inventadas' }, 200, 'put');

  // Saldo anterior en octubre para la cuenta acreedora 2.1.06.01 Propinas ($ 100,00).
  await escribir(`${api}/asientos`, {
    fecha: '2026-10-20', tipo: 'manual', motivo: 'Propina cobrada octubre',
    renglones: [
      { cuenta_id: caja.id, debe: '100,00' },
      { cuenta_id: propinas.id, haber: '100,00' },
    ],
  }, 201);

  // Asiento de ventas con propinas en noviembre (saldo de Propinas pasa a $ 500,00 normal).
  await escribir(`${api}/asientos`, {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Ventas con propinas 05/11',
    renglones: [
      { cuenta_id: caja.id, debe: '3400,00' },
      { cuenta_id: ventasSalon.id, haber: '3000,00' },
      { cuenta_id: propinas.id, haber: '400,00' },
    ],
  }, 201);

  // Reparto de propinas mayor al saldo disponible: deja 2.1.06.01 con saldo contrario (-$ 150,00).
  await escribir(`${api}/asientos`, {
    fecha: '2026-11-15', tipo: 'manual', motivo: 'Reparto propinas excedido 15/11',
    renglones: [
      { cuenta_id: propinas.id, debe: '650,00' },
      { cuenta_id: caja.id, haber: '650,00' },
    ],
  }, 201);

  // Asientos con _ en noviembre y % en diciembre para controles de hasta y comodines LIKE.
  const asientoGuion = await escribir(`${api}/asientos`, {
    fecha: '2026-11-18', tipo: 'manual', motivo: 'Aporte servicio_nov',
    renglones: [
      { cuenta_id: caja.id, debe: '50,00' },
      { cuenta_id: capital.id, haber: '50,00' },
    ],
  }, 201) as { id: string };
  const asientoDic = await escribir(`${api}/asientos`, {
    fecha: '2026-12-02', tipo: 'manual', motivo: 'Venta 100% diciembre',
    renglones: [
      { cuenta_id: caja.id, debe: '100,00' },
      { cuenta_id: ventasSalon.id, haber: '100,00' },
    ],
  }, 201) as { id: string };

  // Importación CSV y confirmación para verificar archivo, renglón y quién confirmó.
  const csv = 'fecha;concepto;importe\n10/11/2026;Factura luz noviembre;-350,00\nfin;1;-350,00\n';
  await escribir(`${api}/importaciones`, {
    cuenta_id: caja.id, formato: 'csv_generico', nombre_archivo: 'extracto-d-inventado.csv', contenido: csv,
  }, 201);
  const resProp = await page.request.get(`${api}/propuestas`, { headers });
  const propuestas = await resProp.json() as { id: string }[];
  await escribir(`/api/v1/propuestas/${propuestas[0].id}`, { contrapartida_id: energia.id }, 200, 'patch');
  await escribir(`${api}/propuestas/confirmacion`, { propuestas: [propuestas[0].id] }, 201);

  // Dos propuestas de noviembre: una pendiente y otra descartada (no debe contar en pendientes del mes).
  await escribir(`${api}/importaciones`, {
    cuenta_id: caja.id, formato: 'csv_generico', nombre_archivo: 'pendiente-d-inventado.csv',
    contenido: 'fecha;concepto;importe\n20/11/2026;Gasto pendiente D;-100,00\n21/11/2026;Gasto descartado D;-50,00\nfin;2;-150,00\n',
  }, 201);
  const resPropPend = await page.request.get(`${api}/propuestas`, { headers });
  const propPend = await resPropPend.json() as { id: string; concepto: string }[];
  const descartada = propPend.find((p) => p.concepto === 'Gasto descartado D');
  expect(descartada).toBeDefined();
  await conPostgres(async (bd) => {
    await bd`update public.propuestas set descartada = true where id = ${descartada!.id}::uuid`;
  });

  // Segundo libro del mismo dueño para probar que el mayor rechaza una cuenta de otro libro.
  const { id: sujeto2 } = await escribir('/api/v1/sujetos', {
    nombre: 'Café Inventado D2', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  }, 201) as { id: string };
  const vista2 = await (await page.request.get(`/api/v1/sujetos/${sujeto2}`, { headers })).json() as { libros: { id: string }[] };
  const libro2 = vista2.libros[0].id;
  await escribir(`/api/v1/libros/${libro2}/cuentas`, {}, 201);
  const cuentas2 = await (await page.request.get(`/api/v1/libros/${libro2}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  const cajaOtroLibroId = cuentas2.find((c) => c.codigo === '1.1.01.01')!.id;

  return {
    headers, libro, rubroActivo, caja, propinas, ventasSalon, alquiler, energia,
    asientoGuionId: asientoGuion.id, asientoDicId: asientoDic.id, cajaOtroLibroId,
  };
}

test('R1-D · Movimientos (filtros, origen, manual, reversa G1), Mayor (detalle renombrada/no) y Resultado del mes', async ({ page }, info) => {
  const { headers, libro, rubroActivo, caja, propinas, ventasSalon, alquiler, energia, asientoGuionId, asientoDicId, cajaOtroLibroId } = await prepararNegocioD(page);
  const correoDueno = (JSON.parse(
    Buffer.from(headers.Authorization.slice(7).split('.')[1], 'base64url').toString('utf8'),
  ) as { email: string }).email;

  // 1. Menú -> Movimientos
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await menu.getByRole('link', { name: 'Libro diario', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();

  // Filtrar por origen importado y texto del archivo.
  await page.getByLabel('Origen', { exact: true }).selectOption('automatico');
  await page.getByLabel('Texto', { exact: true }).fill('extracto-d-inventado');
  await page.getByRole('button', { name: 'Filtrar', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Libro diario' }).getByRole('row')).toHaveCount(2); // cabecera + 1 asiento

  // Abrir el asiento importado: ver archivo, renglón y quién confirmó (nombre visible, correo solo en tooltip).
  await page.getByRole('link', { name: 'Abrir', exact: true }).click();
  const origen = page.getByRole('region', { name: /Factura luz noviembre/i }).or(page.locator('section', { hasText: 'Quién confirmó' }));
  const quienConfirmo = origen.locator('span', { hasText: 'Titular Inventado D' });
  await expect(quienConfirmo).toBeVisible();
  await expect.soft(quienConfirmo, 'El detalle del asiento muestra el nombre de quien confirmó y el correo en el tooltip.').toHaveAttribute('title', correoDueno, { timeout: 500 });
  await expect(origen.locator('dd', { hasText: 'Titular Inventado D' })).not.toContainText(correoDueno);
  await expect.soft(origen.getByText(/extracto-d-inventado\.csv.*renglón 2/), 'El asiento importado muestra archivo, renglón y quién confirmó.').toBeVisible({ timeout: 500 });
  await page.screenshot({ path: info.outputPath('movimientos-detalle-escritorio.png'), fullPage: true });

  // Limpiar filtros y cargar un movimiento a mano (debe = haber).
  await page.getByRole('link', { name: 'Limpiar filtros', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo movimiento manual', exact: true }).click();
  await page.getByLabel('Fecha', { exact: true }).fill('2026-11-12');
  await page.getByLabel('Motivo', { exact: true }).fill('Pago alquiler manual inventado');
  await page.getByLabel('Cuenta (renglón 1)').selectOption(alquiler.id);
  await page.locator('#debe-1').fill('800,00');
  await page.getByLabel('Cuenta (renglón 2)').selectOption(caja.id);
  await page.locator('#haber-2').fill('800,00');
  await page.getByRole('button', { name: 'Guardar movimiento', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Pago alquiler manual inventado' })).toBeVisible();

  // Corregir el movimiento manual con una reversa (G1).
  await page.getByRole('button', { name: 'Corregir con reversa', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar reversa', exact: true }).click();
  await expect(page.getByText(/Reversa del asiento #/)).toBeVisible();

  // 2. Mayor y Detalle de cuenta: base renombrada (Ventas de salón) vs no renombrada (Caja mínima).
  await page.goto(`/mayor?libro=${encodeURIComponent(libro)}&cuenta=${encodeURIComponent(ventasSalon.id)}&mes=2026-11`);
  const fichaRenombrada = page.locator('section', { has: page.getByRole('heading', { name: 'Ventas Salón Inventadas' }) });
  await expect(fichaRenombrada.getByText('Ventas Salón Inventadas').first()).toBeVisible();
  await expect.soft(fichaRenombrada.getByText('Ventas de salón', { exact: true }), 'La cuenta base renombrada muestra su nombre original.').toBeVisible({ timeout: 500 });
  await page.screenshot({ path: info.outputPath('mayor-renombrada-escritorio.png'), fullPage: true });
  await page.goto(`/mayor?libro=${encodeURIComponent(libro)}&cuenta=${encodeURIComponent(caja.id)}&mes=2026-11`);
  const fichaCuenta = page.locator('section', { has: page.getByRole('heading', { name: 'Efectivo en poder (caja)' }) });
  await expect(fichaCuenta.getByText('Efectivo en poder (caja)').first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByRole('columnheader')).toHaveText([
    'Día y detalle', /^(Debe|Entradas \(debe\))$/, /^(Haber|Salidas \(haber\))$/, 'Saldo del día',
  ]);
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByText('05/11/2026')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByText('$ 4.500,00')).toBeVisible();

  // Propinas a distribuir: saldo normal sin leyenda y saldo contrario como «saldo deudor».
  await page.goto(`/mayor?libro=${encodeURIComponent(libro)}&cuenta=${encodeURIComponent(propinas.id)}&mes=2026-11`);
  const tablaPropinas = page.getByRole('table', { name: 'Mayor por día' });
  await expect(tablaPropinas).toBeVisible();
  const kpiSaldoCierre = page.locator('section[aria-label="Resumen del mes"] .tarjeta', { hasText: 'Saldo al cierre' }).locator('.mov-kpi');
  const saldoAnteriorPropinas = tablaPropinas.getByRole('row', { name: /Saldo anterior/ }).getByRole('cell').nth(3);
  const saldoNormalDia = tablaPropinas.getByRole('row', { name: /05\/11\/2026/ }).getByRole('cell').nth(3);
  const saldoContrarioDia = tablaPropinas.getByRole('row', { name: /15\/11\/2026/ }).getByRole('cell').nth(3);
  const saldoTotalMes = tablaPropinas.getByRole('row', { name: /Total noviembre 2026/ }).getByRole('cell').nth(3);
  await expect.soft(saldoAnteriorPropinas, 'El mayor de una cuenta acreedora muestra su saldo normal en positivo y sin rojo.').toHaveText('$ 100,00', { timeout: 500 });
  await expect.soft(saldoAnteriorPropinas, 'El mayor de una cuenta acreedora muestra su saldo normal en positivo y sin rojo.').not.toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await expect.soft(saldoNormalDia, 'El mayor de una cuenta acreedora muestra su saldo normal en positivo y sin rojo.').toHaveText('$ 500,00', { timeout: 500 });
  await expect.soft(saldoNormalDia, 'El mayor de una cuenta acreedora muestra su saldo normal en positivo y sin rojo.').not.toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await expect.soft(saldoContrarioDia).toHaveText('$ 150,00 saldo deudor', { timeout: 500 });
  await expect.soft(saldoContrarioDia).not.toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await expect.soft(kpiSaldoCierre).toHaveText('$ 150,00 saldo deudor', { timeout: 500 });
  await expect.soft(kpiSaldoCierre).not.toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await expect.soft(saldoTotalMes).toHaveText('$ 150,00 saldo deudor', { timeout: 500 });
  await expect.soft(saldoTotalMes).not.toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await page.screenshot({ path: info.outputPath('mayor-acreedora-escritorio.png'), fullPage: true });

  // Cambiar a cuenta NO renombrada (5.3.02 Energía eléctrica): NO debe mostrar Nombre original.
  await page.getByLabel('Cuenta', { exact: true }).selectOption(energia.id);
  await page.getByRole('button', { name: 'Ver mayor', exact: true }).click();
  const fichaNoRenombrada = page.locator('section', { has: page.getByRole('heading', { name: 'Energía eléctrica' }) });
  await expect(fichaNoRenombrada.getByText('Energía eléctrica').first()).toBeVisible();
  await expect.soft(fichaNoRenombrada.getByText('Nombre original', { exact: true }), 'La cuenta no renombrada no muestra nombre original.').toHaveCount(0, { timeout: 500 });

  // 3. Resultado del mes (escritorio + celular).
  await page.goto(`/resultado?libro=${encodeURIComponent(libro)}&mes=2026-11`);
  await expect(page.getByRole('heading', { level: 1, name: 'Resultado del negocio' })).toBeVisible();
  await expect(page.getByText('Estado de resultados, noviembre 2026.')).toBeVisible();
  const informe = page.getByRole('table', { name: 'Estado de resultados' });
  await expect(informe.getByRole('row', { name: /Ingresos netos/ })).toContainText('+ $ 3.000,00');
  await expect(informe.locator('tr:not(.er-sub)').getByText('− $ 350,00').first()).toBeVisible();
  await expect.soft(
    page.getByRole('region', { name: 'Propinas del mes' }).getByRole('listitem').filter({ hasText: 'Cobradas' }).getByText('+ $ 400,00', { exact: true }),
    'El resultado del mes muestra las propinas aparte sin sumarlas a ventas.',
  ).toBeVisible({ timeout: 500 });
  await page.screenshot({ path: info.outputPath('resultado-escritorio.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('resultado-celular.png'), fullPage: true });
  await page.goto(`/mayor?libro=${encodeURIComponent(libro)}&cuenta=${encodeURIComponent(caja.id)}&mes=2026-11`);
  await page.screenshot({ path: info.outputPath('mayor-celular.png'), fullPage: true });

  // 4. Controles de motor: filtro hasta, escape % y _, cuenta no imputable en mayor y propuestas descartadas.
  const api = `/api/v1/libros/${libro}`;
  const listaHasta = await (await page.request.get(`${api}/asientos?desde=2026-11-01&hasta=2026-11-30`, { headers })).json() as { id: string }[];
  expect.soft(listaHasta.map((a) => a.id), 'El filtro hasta excluye asientos posteriores a la fecha elegida.').not.toContain(asientoDicId);

  const listaPct = await (await page.request.get(`${api}/asientos?texto=%25`, { headers })).json() as { id: string }[];
  expect.soft(listaPct.map((a) => a.id), 'La búsqueda de texto escapa los comodines % y _.').toEqual([asientoDicId]);
  const listaGuion = await (await page.request.get(`${api}/asientos?texto=_`, { headers })).json() as { id: string }[];
  expect.soft(listaGuion.map((a) => a.id), 'La búsqueda de texto escapa los comodines % y _.').toEqual([asientoGuionId]);

  const resNoImputable = await page.request.get(`${api}/cuentas/${rubroActivo.id}/mayor?mes=2026-11`, { headers });
  expect.soft(resNoImputable.status(), 'El mayor rechaza cuentas no imputables.').toBe(400);

  const resOtroLibro = await page.request.get(`${api}/cuentas/${cajaOtroLibroId}/mayor?mes=2026-11`, { headers });
  expect.soft(resOtroLibro.status(), 'El mayor rechaza una cuenta de otro libro del mismo dueño.').toBe(404);

  const resMes = await (await page.request.get(`${api}/resultado?mes=2026-11`, { headers })).json() as { propuestas_pendientes_mes: number };
  expect.soft(resMes.propuestas_pendientes_mes, 'El resultado del mes excluye propuestas descartadas del conteo de pendientes.').toBe(1);

  // 5. Identidad en pantalla y listado: exmiembro muestra «Exmiembro» sin nombre ni correo; listado sin nombre no devuelve correo.
  const exId = randomUUID();
  const correoEx = `exmiembro-pw-${exId}@example.com`;
  let asientoExId = '';
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      await tx`insert into finperz_privado.altas_autorizadas (correo) values (${correoEx})`;
      await tx`insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
        values (${exId}::uuid, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated',
          ${correoEx}, jsonb_build_object('nombre', 'Exmiembro PW Inventado'), now(), now())`;
      await tx`insert into public.usuarios (id) values (${exId}::uuid) on conflict do nothing`;
      const [{ max: ultimo }] = await tx<{ max: number }[]>`select coalesce(max(numero), 0)::int as max from public.asientos where libro_id = ${libro}::uuid`;
      const [{ id: nuevoId }] = await tx<{ id: string }[]>`
        insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
        values (${libro}::uuid, ${ultimo + 1}, '2026-11-25', 'manual', 'Asiento de exmiembro inventado', ${exId}::uuid, 'persona', 'app')
        returning id`;
      await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
        values
          (${nuevoId}::uuid, 1, ${caja.id}::uuid, 1000, 0, 'ARS'),
          (${nuevoId}::uuid, 2, ${alquiler.id}::uuid, 0, 1000, 'ARS')`;
      asientoExId = nuevoId;
    });
  });

  await page.goto(`/movimientos?libro=${encodeURIComponent(libro)}&asiento=${encodeURIComponent(asientoExId)}`);
  const detalleEx = page.getByRole('region', { name: 'Asiento de exmiembro inventado' });
  const quienEx = detalleEx.locator('dd', { hasText: /App/ }).locator('span').first();
  await expect.soft(quienEx, 'El asiento confirmado por un exmiembro muestra Exmiembro sin nombre ni correo.').toHaveText('Exmiembro', { timeout: 500 });
  await expect.soft(quienEx, 'El asiento confirmado por un exmiembro muestra Exmiembro sin nombre ni correo.').not.toHaveAttribute('title', /.+/, { timeout: 500 });
  await expect.soft(detalleEx, 'El asiento confirmado por un exmiembro muestra Exmiembro sin nombre ni correo.').not.toContainText('Exmiembro PW Inventado', { timeout: 500 });
  await expect.soft(detalleEx, 'El asiento confirmado por un exmiembro muestra Exmiembro sin nombre ni correo.').not.toContainText(correoEx, { timeout: 500 });

  // Si un miembro vigente no tiene nombre cargado, el listado REST usa el respaldo «Usuario» y no expone el correo.
  await conPostgres(async (bd) => {
    const uid = (JSON.parse(
      Buffer.from(headers.Authorization.slice(7).split('.')[1], 'base64url').toString('utf8'),
    ) as { sub: string }).sub;
    await bd`update public.cuestionarios set nombre = null where usuario_id = ${uid}::uuid`;
    await bd`update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'nombre' - 'full_name' where id = ${uid}::uuid`;
  });
  const listaSinNombre = await (await page.request.get(`${api}/asientos?texto=100%25`, { headers })).json() as {
    confirmado_por: string;
    registrado_por_nombre: string;
  }[];
  expect.soft(listaSinNombre[0]?.confirmado_por, 'El listado de asientos no devuelve el correo cuando falta el nombre.').toBe('Usuario');
  expect.soft(listaSinNombre[0]?.registrado_por_nombre, 'El listado de asientos no devuelve el correo cuando falta el nombre.').toBe('Usuario');

  expect(info.errors).toHaveLength(0);
});

test('Mayor · debe, haber y saldo por naturaleza', async ({ page }, info) => {
  const { libro, api, escribir, porCodigo } = await prepararLibroD(page, 'Café Inventado del Mayor', '1000000');
  const caja = porCodigo('1.1.01.01');
  const proveedores = porCodigo('2.1.01.01');
  // Es la regularizadora del ejemplo. El plan vigente la numera 1.2.02.
  const amortizacion = porCodigo('1.2.02');
  expect(amortizacion).toMatchObject({ tipo: 'activo', naturaleza: 'acreedora' });
  const amortizaciones = porCodigo('5.3.08');
  const capital = porCodigo('3.1.01');
  const banco = await escribir(`${api}/cuentas/alta`, {
    tipo_cuenta: 'bancos', nombre: 'Banco Inventado Cooperativo de la Plaza',
  }, 201) as { id: string };

  async function registrar(fecha: string, motivo: string, debe: { id: string }, haber: { id: string }, importe: string) {
    await escribir(`${api}/asientos`, {
      fecha, tipo: 'manual', motivo,
      renglones: [{ cuenta_id: debe.id, debe: importe }, { cuenta_id: haber.id, haber: importe }],
    }, 201);
  }
  await registrar('2026-10-20', 'Saldo inicial de Proveedores', capital, proveedores, '8000,00');
  await registrar('2026-10-20', 'Saldo inicial de Banco', banco, capital, '1000,00');
  await registrar('2026-11-03', 'Aporte en efectivo', caja, capital, '5000,00');
  await registrar('2026-11-04', 'Retiro en efectivo', capital, caja, '2000,00');
  await registrar('2026-11-05', 'Pago a Proveedores', proveedores, capital, '15000,00');
  await registrar('2026-11-09', 'Cargo de Proveedores', capital, proveedores, '3000,00');
  await registrar('2026-11-02', 'Retiro bancario', capital, banco, '3000,00');
  await registrar('2026-11-07', 'Aporte bancario', banco, capital, '5000,00');
  await registrar('2026-11-30', 'Amortización de noviembre', amortizaciones, amortizacion, '500,00');

  const tabla = page.getByRole('table', { name: 'Mayor por día' });
  const resumen = page.getByRole('region', { name: 'Resumen del mes' });
  const tarjeta = (etiqueta: string) => resumen.locator('.tarjeta', { hasText: `/ ${etiqueta} :` }).locator('.mov-kpi');

  async function abrirMayor(cuenta: { id: string }, mes = '2026-11') {
    await page.goto(`/mayor?${new URLSearchParams({ libro, cuenta: cuenta.id, mes })}`);
    await expect(page.getByText('Los movimientos al debe y al haber de la cuenta, con el saldo al cierre de cada día.', { exact: true })).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText(/entradas|salidas|entró|salió/i);
    await expect(resumen).not.toContainText(/[+−]/);
    await expect(tarjeta('Haber'), 'El Haber de las tarjetas se muestra sin color de alerta.').not.toHaveClass(/bandeja-egreso/);
  }

  async function comprobarResumen(anterior: string, debe: string, haber: string, cierre: string) {
    await expect(tarjeta('Saldo anterior'), 'El saldo anterior de la tarjeta respeta la naturaleza.').toHaveText(anterior);
    await expect(tarjeta('Debe')).toHaveText(debe);
    await expect(tarjeta('Haber')).toHaveText(haber);
    await expect(tarjeta('Saldo al cierre'), 'El saldo al cierre identifica si el saldo es contrario.').toHaveText(cierre);
  }

  async function comprobarTabla(filas: [string, string, string, string][]) {
    await expect(tabla.getByRole('columnheader')).toHaveText(['Día y detalle', 'Debe', 'Haber', 'Saldo del día']);
    const celdasHaber = tabla.locator('tbody td:nth-child(3)');
    await expect(celdasHaber.and(page.locator('.bandeja-egreso')), 'Las celdas del Haber se muestran sin color de alerta.').toHaveCount(0);
    const filasVisibles = tabla.locator('tbody tr');
    await expect(filasVisibles).toHaveCount(filas.length);
    for (const [indice, [nombre, debe, haber, saldo]] of filas.entries()) {
      const celdas = filasVisibles.nth(indice).getByRole('cell');
      await expect(celdas.nth(0)).toContainText(nombre);
      await expect(celdas.nth(1)).toHaveText(debe);
      await expect(celdas.nth(2)).toHaveText(haber);
      await expect(celdas.nth(3), `Saldo visible en ${nombre}.`).toHaveText(saldo);
    }
  }

  await abrirMayor(caja);
  await comprobarResumen('$ 10.000,00', '$ 5.000,00', '$ 2.000,00', '$ 13.000,00');
  await comprobarTabla([
    ['Saldo anterior', '', '', '$ 10.000,00'],
    ['03/11/2026', '$ 5.000,00', '', '$ 15.000,00'],
    ['04/11/2026', '', '$ 2.000,00', '$ 13.000,00'],
    ['Total noviembre 2026', '$ 5.000,00', '$ 2.000,00', '$ 13.000,00'],
  ]);

  await abrirMayor(proveedores);
  await comprobarResumen('$ 8.000,00', '$ 15.000,00', '$ 3.000,00', '$ 4.000,00 saldo deudor');
  await comprobarTabla([
    ['Saldo anterior', '', '', '$ 8.000,00'],
    ['05/11/2026', '$ 15.000,00', '', '$ 7.000,00 saldo deudor'],
    ['09/11/2026', '', '$ 3.000,00', '$ 4.000,00 saldo deudor'],
    ['Total noviembre 2026', '$ 15.000,00', '$ 3.000,00', '$ 4.000,00 saldo deudor'],
  ]);
  await page.screenshot({ path: info.outputPath('acreedor-saldo-contrario.png'), fullPage: true });

  await abrirMayor(proveedores, '2026-10');
  await comprobarResumen('$ 0,00', '$ 0,00', '$ 8.000,00', '$ 8.000,00');
  await page.screenshot({ path: info.outputPath('acreedor-saldo-normal.png'), fullPage: true });

  await abrirMayor(proveedores, '2026-12');
  await comprobarResumen('$ 4.000,00 saldo deudor', '$ 0,00', '$ 0,00', '$ 4.000,00 saldo deudor');
  await expect(tabla).toHaveCount(0);
  await expect(page.getByText('Esta cuenta no tiene movimientos en diciembre 2026. Saldo arrastrado: $ 4.000,00 saldo deudor.', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('mayor-sin-movimientos.png'), fullPage: true });

  await abrirMayor(banco);
  await comprobarResumen('$ 1.000,00', '$ 5.000,00', '$ 3.000,00', '$ 3.000,00');
  await comprobarTabla([
    ['Saldo anterior', '', '', '$ 1.000,00'],
    ['02/11/2026', '', '$ 3.000,00', '$ 2.000,00 saldo acreedor'],
    ['07/11/2026', '$ 5.000,00', '', '$ 3.000,00'],
    ['Total noviembre 2026', '$ 5.000,00', '$ 3.000,00', '$ 3.000,00'],
  ]);
  await abrirMayor(amortizacion);
  await expect(tarjeta('Saldo al cierre'), 'La regularizadora respeta su naturaleza acreedora aunque sea activo.').toHaveText('$ 500,00');
  await comprobarResumen('$ 0,00', '$ 0,00', '$ 500,00', '$ 500,00');
  await comprobarTabla([
    ['Saldo anterior', '', '', '$ 0,00'],
    ['30/11/2026', '', '$ 500,00', '$ 500,00'],
    ['Total noviembre 2026', '$ 0,00', '$ 500,00', '$ 500,00'],
  ]);

  await page.setViewportSize({ width: 390, height: 844 });
  await abrirMayor(banco);
  const retiroBancario = tabla.getByRole('row', { name: /02\/11\/2026/ });
  await expect(retiroBancario.getByRole('cell').nth(2)).toHaveCSS('white-space', 'nowrap');
  await expect(retiroBancario.getByRole('cell').nth(3)).toHaveCSS('white-space', 'nowrap');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await retiroBancario.getByText('saldo acreedor', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('banco-celular.png'), fullPage: true });
});

test('R1.3c (#203) · teléfono: asientos y renglones como tarjetas etiquetadas sin desborde', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const { headers, libro, caja, alquiler } = await prepararNegocioD(page);
  const manualRes = await page.request.post(`/api/v1/libros/${encodeURIComponent(libro)}/asientos`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: {
      fecha: '2026-11-12', tipo: 'manual', motivo: 'Pago alquiler inventado en tarjeta',
      renglones: [
        { cuenta_id: alquiler.id, debe: '80,00' },
        { cuenta_id: caja.id, haber: '80,00' },
      ],
    },
  });
  expect(manualRes.status(), await manualRes.text()).toBe(201);
  const manual = await manualRes.json() as { id: string; numero: number };
  const reversaRes = await page.request.post(`/api/v1/asientos/${encodeURIComponent(manual.id)}/reversa`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: { fecha: '2026-11-12', motivo: 'Reversa en tarjeta inventada' },
  });
  expect(reversaRes.status(), await reversaRes.text()).toBe(201);
  const reversa = await reversaRes.json() as { numero: number };

  await page.goto(`/movimientos?libro=${encodeURIComponent(libro)}`);
  const tabla = page.locator('table.mov-tabla-diario');
  await expect(tabla).toBeVisible();
  await expect(tabla.getByRole('columnheader')).toHaveText(['#', 'Fecha', 'Origen', 'Motivo', 'Importe', 'Acción']);
  expect(await tabla.evaluate((el) => getComputedStyle(el).display)).toBe('table');
  await expect(tabla.locator('.mov-dato-etiqueta').first()).toBeHidden();
  const filas = await tabla.locator('tbody tr').count();
  expect(filas).toBeGreaterThanOrEqual(7);
  const filaManual = tabla.locator('tbody tr').filter({ hasText: 'Pago alquiler inventado en tarjeta' });
  await expect(filaManual).toContainText(`Revertido por #${reversa.numero}`);
  const filaReversa = tabla.locator('tbody tr').filter({ hasText: 'Reversa en tarjeta inventada' });
  await expect(filaReversa).toContainText(`Reversa de #${manual.numero}`);
  for (const width of [641, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/movimientos?libro=${encodeURIComponent(libro)}`);
    expect(await tabla.evaluate((el) => getComputedStyle(el).display)).toBe('table');
    await expect(tabla.locator('thead')).toBeVisible();
    await expect(tabla.locator('.mov-dato-etiqueta').first()).toBeHidden();
    await sinDesbordeHorizontal(page, width);
  }

  for (const { width, height } of [{ width: 375, height: 812 }, { width: 390, height: 844 }]) {
    await page.setViewportSize({ width, height });
    await page.goto(`/movimientos?libro=${encodeURIComponent(libro)}`);
    await expect(page.getByRole('heading', { name: 'Movimientos del libro' })).toBeVisible();
    await expect(tabla).toBeVisible();
    expect(await tabla.evaluate((el) => getComputedStyle(el).display)).toBe('block');
    await expect(tabla.locator('thead')).toBeHidden();
    await expect(tabla.locator('tbody')).toHaveCSS('display', 'grid');
    await sinDesbordeHorizontal(page, width);
    expect(await page.evaluate(palabrasPartidasEnPantalla)).toEqual([]);

    const filasTarjeta = tabla.locator('tbody tr');
    await expect(filasTarjeta).toHaveCount(filas);
    const datos = await filasTarjeta.evaluateAll((filasDom) => filasDom.map((fila) => {
      const celdas = [...fila.children] as HTMLElement[];
      const valorDe = (celda: HTMLElement) => {
        const copia = celda.cloneNode(true) as HTMLElement;
        copia.querySelectorAll('.mov-dato-etiqueta, .mov-dato-vacio').forEach((nodo) => nodo.remove());
        return copia.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      };
      const rect = fila.getBoundingClientRect();
      return {
        display: getComputedStyle(fila).display,
        ancho: rect.width,
        alto: rect.height,
        etiquetas: celdas.map((celda) => celda.querySelector('.mov-dato-etiqueta')?.textContent?.trim() ?? ''),
        etiquetasVisibles: celdas.every((celda) => {
          const etiqueta = celda.querySelector('.mov-dato-etiqueta') as HTMLElement | null;
          if (!etiqueta) return false;
          const r = etiqueta.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(etiqueta).display !== 'none';
        }),
        valores: celdas.map(valorDe),
        celdasSinCorte: celdas.every((celda) => celda.scrollWidth <= celda.clientWidth + 1),
        enlaces: [...fila.querySelectorAll('a')].map((a) => ({
          href: a.getAttribute('href') ?? '',
          texto: a.textContent?.trim() ?? '',
          alto: a.getBoundingClientRect().height,
        })),
      };
    }));
    expect(datos).toHaveLength(filas);
    const anchos = await tabla.evaluate((el) => {
      const t = el.getBoundingClientRect();
      const c = document.querySelector('.contenido')!.getBoundingClientRect();
      return { tablaAncho: t.width, tablaDerecha: t.right, contenidoDerecha: c.right };
    });
    expect(anchos.tablaDerecha).toBeLessThanOrEqual(anchos.contenidoDerecha + 1);
    for (const [indice, fila] of datos.entries()) {
      expect(fila.display, `fila ${indice + 1} tarjeta`).toBe('grid');
      expect(fila.etiquetasVisibles, `fila ${indice + 1} etiquetas visibles`).toBe(true);
      expect(fila.etiquetas, `fila ${indice + 1} etiquetas`).toEqual([
        'Asiento #', 'Fecha', 'Origen', 'Motivo', 'Importe', 'Acción',
      ]);
      expect(fila.valores[0], `fila ${indice + 1} número`).toMatch(/^\d+$/);
      expect(fila.valores[1], `fila ${indice + 1} fecha`).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
      expect(fila.valores[4], `fila ${indice + 1} importe`).toMatch(/^\$ [\d.]+,\d{2}$/);
      expect(fila.valores[5], `fila ${indice + 1} acción`).toBe('Abrir');
      expect(fila.celdasSinCorte, `fila ${indice + 1} sin recorte`).toBe(true);
      expect(fila.alto, `fila ${indice + 1} alto`).toBeGreaterThan(44);
      expect(fila.ancho, `fila ${indice + 1} ancho`).toBeGreaterThan(250);
      expect(fila.ancho).toBeLessThanOrEqual(anchos.tablaAncho + 1);
      expect(fila.enlaces, `fila ${indice + 1} enlace`).toHaveLength(1);
      expect(fila.enlaces[0].href).toContain(`/movimientos?libro=${libro}&asiento=`);
      expect(fila.enlaces[0].alto, `fila ${indice + 1} alto táctil`).toBeGreaterThanOrEqual(44);
    }

    await expect(filaManual.locator('td').nth(2)).toContainText('Manual');
    await expect(filaManual.locator('td').nth(3)).toContainText('Pago alquiler inventado en tarjeta');
    await expect(filaManual.locator('td').nth(3)).toContainText(`Revertido por #${reversa.numero}`);
    await expect(filaManual.locator('td').nth(4)).toHaveText(/^\s*Importe\s*\$ 80,00\s*$/);
    await expect(filaReversa.locator('td').nth(2)).toContainText('Reversa');
    await expect(filaReversa.locator('td').nth(4)).toHaveText(/^\s*Importe\s*\$ 80,00\s*$/);
    const estiloImporte = await filaManual.locator('td').nth(4).evaluate((el) => {
      const estilo = getComputedStyle(el);
      return { textAlign: estilo.textAlign, fontFamily: estilo.fontFamily, whiteSpace: estilo.whiteSpace };
    });
    expect(estiloImporte.textAlign).toBe('right');
    expect(estiloImporte.fontFamily).toContain('Mono');
    expect(estiloImporte.whiteSpace).toBe('nowrap');

    await page.screenshot({ path: info.outputPath(`movimientos-${width}-claro.png`), animations: 'disabled', fullPage: true });
    await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await sinDesbordeHorizontal(page, width);
    expect(await page.evaluate(palabrasPartidasEnPantalla)).toEqual([]);
    await page.screenshot({ path: info.outputPath(`movimientos-${width}-oscuro.png`), animations: 'disabled', fullPage: true });
    await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  }

  // Abrir el asiento con teclado desde la tarjeta y ver los renglones como tarjetas etiquetadas.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/movimientos?libro=${encodeURIComponent(libro)}`);
  const accion = filaManual.getByRole('link', { name: 'Abrir', exact: true });
  await accion.focus();
  await expect(accion).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/movimientos\\?libro=${libro}&asiento=${manual.id}$`));
  await expect(page.getByRole('heading', { level: 2, name: 'Pago alquiler inventado en tarjeta' })).toBeVisible();
  await expect(tabla.locator('tr.mov-fila-activa')).toHaveCount(1);
  await expect(tabla.locator('tr.mov-fila-activa')).toContainText('Pago alquiler inventado en tarjeta');

  const renglones = page.locator('table.mov-tabla-renglones');
  await expect(renglones).toBeVisible();
  await expect(renglones.locator('thead')).toBeHidden();
  await expect(renglones.locator('tbody tr')).toHaveCount(3);
  const filaDebe = renglones.locator('tbody tr').first();
  await expect(filaDebe.locator('.mov-dato-etiqueta')).toHaveText(['Cuenta', 'Debe', 'Haber']);
  await expect(filaDebe.locator('td').nth(1)).toContainText('$ 80,00');
  await expect(filaDebe.locator('td').nth(2).locator('.mov-dato-vacio')).toHaveText('—');
  await expect(filaDebe.locator('td').nth(2).locator('.mov-dato-vacio')).toBeVisible();
  const filaHaber = renglones.locator('tbody tr').nth(1);
  await expect(filaHaber.locator('td').nth(1).locator('.mov-dato-vacio')).toBeVisible();
  await expect(filaHaber.locator('td').nth(2)).toContainText('$ 80,00');
  const filaTotal = renglones.locator('tbody tr.mov-fila-total');
  await expect(filaTotal.locator('td').first()).toBeHidden();
  await expect(filaTotal.locator('.mov-dato-etiqueta')).toHaveText(['Total debe', 'Total haber']);
  await expect(filaTotal.locator('td').nth(1)).toContainText('$ 80,00');
  await expect(filaTotal.locator('td').nth(2)).toContainText('$ 80,00');
  const enlacesCuenta = renglones.locator('tbody tr:not(.mov-fila-total) a.enlace');
  await expect(enlacesCuenta).toHaveCount(2);
  for (const enlace of await enlacesCuenta.all()) {
    await expect(enlace).toHaveAttribute('href', /^\/mayor\?/);
    expect((await enlace.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  for (const etiqueta of await renglones.locator('.mov-dato-etiqueta').all()) {
    await expect(etiqueta).toBeVisible();
  }
  await sinDesbordeHorizontal(page, 375);
  expect(await page.evaluate(palabrasPartidasEnPantalla)).toEqual([]);
  await page.screenshot({ path: info.outputPath('movimientos-detalle-375-claro.png'), animations: 'disabled', fullPage: true });
});
