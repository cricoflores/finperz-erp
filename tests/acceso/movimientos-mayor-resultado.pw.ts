import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

async function prepararNegocioD(page: Page) {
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
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Inventado D', forma: 'persona_humana', datos_fiscales: 'despues',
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
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });

  const api = `/api/v1/libros/${libro}`;
  const resCuentas = await page.request.get(`${api}/cuentas`, { headers });
  expect(resCuentas.status()).toBe(200);
  const cuentas = await resCuentas.json() as { id: string; codigo: string; nombre: string }[];
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;

  const rubroActivo = porCodigo('1');
  const caja = porCodigo('1.1.01.01');
  const capital = porCodigo('3.1.01');
  const ventasSalon = porCodigo('4.1.01');
  const propinas = porCodigo('2.1.06.01');
  const alquiler = porCodigo('5.3.01');
  const energia = porCodigo('5.3.02');

  // Renombramos la cuenta base 1.1.01.01 («Efectivo en caja» -> «Caja Principal Inventada»).
  await escribir(`/api/v1/cuentas/${caja.id}/nombre`, { nombre: 'Caja Principal Inventada' }, 200, 'put');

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
  const { headers, libro, rubroActivo, caja, propinas, alquiler, energia, asientoGuionId, asientoDicId, cajaOtroLibroId } = await prepararNegocioD(page);
  const correoDueno = (JSON.parse(
    Buffer.from(headers.Authorization.slice(7).split('.')[1], 'base64url').toString('utf8'),
  ) as { email: string }).email;

  // 1. Menú -> Movimientos
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await menu.getByRole('link', { name: 'Movimientos', exact: true }).click();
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

  // 2. Mayor y Detalle de cuenta: base renombrada vs no renombrada.
  await page.goto(`/mayor?libro=${encodeURIComponent(libro)}&cuenta=${encodeURIComponent(caja.id)}&mes=2026-11`);
  const fichaCuenta = page.locator('section', { has: page.getByRole('heading', { name: 'Caja Principal Inventada' }) });
  await expect(fichaCuenta.getByText('Caja Principal Inventada').first()).toBeVisible();
  await expect.soft(fichaCuenta.getByText('Efectivo en poder (caja)', { exact: true }), 'La cuenta base renombrada muestra su nombre original.').toBeVisible({ timeout: 500 });
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByRole('columnheader')).toHaveText([
    'Día y detalle', /^(Debe|Entradas \(debe\))$/, /^(Haber|Salidas \(haber\))$/, 'Saldo del día',
  ]);
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByText('05/11/2026')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Mayor por día' }).getByText('$ 4.500,00')).toBeVisible();
  await page.screenshot({ path: info.outputPath('mayor-renombrada-escritorio.png'), fullPage: true });

  // Cuenta de naturaleza acreedora (2.1.06.01 Propinas a distribuir): saldo normal positivo sin rojo; saldo contrario negativo y en rojo.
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
  await expect.soft(saldoContrarioDia, 'El mayor de una cuenta acreedora muestra en rojo y negativo solo el saldo contrario a su naturaleza.').toHaveText('− $ 150,00', { timeout: 500 });
  await expect.soft(saldoContrarioDia, 'El mayor de una cuenta acreedora muestra en rojo y negativo solo el saldo contrario a su naturaleza.').toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await expect.soft(kpiSaldoCierre, 'El saldo al cierre y el total del mayor respetan la naturaleza de la cuenta.').toHaveText('− $ 150,00', { timeout: 500 });
  await expect.soft(kpiSaldoCierre, 'El saldo al cierre y el total del mayor respetan la naturaleza de la cuenta.').toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await expect.soft(saldoTotalMes, 'El saldo al cierre y el total del mayor respetan la naturaleza de la cuenta.').toHaveText('− $ 150,00', { timeout: 500 });
  await expect.soft(saldoTotalMes, 'El saldo al cierre y el total del mayor respetan la naturaleza de la cuenta.').toHaveClass(/bandeja-egreso/, { timeout: 500 });
  await page.screenshot({ path: info.outputPath('mayor-acreedora-escritorio.png'), fullPage: true });

  // Cambiar a cuenta NO renombrada (5.3.02 Energía eléctrica): NO debe mostrar Nombre original.
  await page.getByLabel('Cuenta', { exact: true }).selectOption(energia.id);
  await page.getByRole('button', { name: 'Ver mayor', exact: true }).click();
  const fichaNoRenombrada = page.locator('section', { has: page.getByRole('heading', { name: 'Energía eléctrica' }) });
  await expect(fichaNoRenombrada.getByText('Energía eléctrica').first()).toBeVisible();
  await expect.soft(fichaNoRenombrada.getByText('Nombre original', { exact: true }), 'La cuenta no renombrada no muestra nombre original.').toHaveCount(0, { timeout: 500 });

  // 3. Resultado del mes (escritorio + celular).
  await page.goto(`/resultado?libro=${encodeURIComponent(libro)}&mes=2026-11`);
  await expect(page.getByRole('heading', { level: 1, name: /noviembre 2026/i })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Ingresos del mes' }).getByText('+ $ 3.000,00').first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Gastos y egresos del mes' }).getByText('− $ 350,00').first()).toBeVisible();
  await expect.soft(
    page.locator('aside').getByRole('heading', { name: '$ 400,00' }),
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
