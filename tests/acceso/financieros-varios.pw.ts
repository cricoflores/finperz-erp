// #518 · Movimientos financieros varios (estados 6 a 12 y 14) y accesos desde el Cierre.
// Datos 100% inventados: Café Ejemplo, Ana Ejemplo, Distribuidora Sur, Lácteos Inventados y Beto Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { fudoMovimientosCajaEjemplo } from '../../fixtures/fudo-ejemplo';
import { conPostgres } from '../../packages/db/test/postgres';
import { cuentaInventada, entrarConUsuario, ingresar, tokenDePrueba } from './ayudas';
import { aceptarInvitacion, ordenar, revisarPantalla } from './terceros-ayudas';

test.use({ locale: 'es-AR', viewport: { width: 1280, height: 900 }, actionTimeout: 15_000 });

const BASE = 'http://127.0.0.1:3000';
const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const hoy = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

async function operarEn(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
  return respuesta.json() as Promise<Record<string, unknown>>;
}

type Profesional = { correo: string; confirmar: boolean };

async function prepararCafe(page: Page, opciones: { conFinanzas?: boolean; profesionales?: Profesional[] } = {}) {
  const ana = await entrarConUsuario(page, await cuentaInventada('Ana Ejemplo'));
  await operarEn(page, 'responder_vos', {
    nombre: 'Ana Ejemplo',
    profesionales: (opciones.profesionales ?? []).map((p) => ({ correo: p.correo, especialidad: 'contador', confirmar_propuestas: p.confirmar, aprobar_cierre: false })),
  });
  await operarEn(page, 'responder_finanzas', { lleva_finanzas_personales: Boolean(opciones.conFinanzas), uso_mixto: [] });
  const token = await tokenDePrueba(page);
  let personalLibro: string | null = null;
  if (opciones.conFinanzas) {
    const init = await operarEn(page, 'inicializar_mis_finanzas', {}) as unknown as { libro_id: string };
    personalLibro = init.libro_id;
    await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-11-10'::date where id = ${init.libro_id}`);
    await operarEn(page, 'crear_cuenta_personal', { libro_id: init.libro_id, tipo_cuenta: 'bancos', nombre: 'Banco Sur', moneda: 'ARS' });
  }
  const negocio = await operarEn(page, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as unknown as { sujeto_id: string; libro_id: string };
  await operarEn(page, 'guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura });
  await operarEn(page, 'guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operarEn(page, 'guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'total', total_centavos: '0' });
  await operarEn(page, 'abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000000' }],
  });
  const cuentas = await page.request.get(`/api/v1/libros/${negocio.libro_id}/cuentas`, { headers: { Authorization: 'Bearer ' + token } });
  expect(cuentas.status(), await cuentas.text()).toBe(200);
  const c = Object.fromEntries((await cuentas.json() as { id: string; codigo: string }[]).map((x) => [x.codigo, x.id]));
  const asiento = (fecha: string, motivo: string, debe: string, haber: string, importe: string) =>
    operarEn(page, 'registrar_asiento', { libro_id: negocio.libro_id, fecha, tipo: 'manual', motivo, renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }] });
  return { ...negocio, negocio: 'Café Ejemplo', token, c, personalLibro, ana, operar: (op: string, datos: object) => operarEn(page, op, datos), asiento };
}

async function altaProfesional(page: Page, invitado: { email: string; contrasena: string }, sujeto: string) {
  const contexto = await page.context().browser()!.newContext({ baseURL: BASE, locale: 'es-AR', viewport: { width: 1280, height: 900 } });
  const pagina = await contexto.newPage();
  const { generador } = await entrarConUsuario(pagina, invitado);
  await aceptarInvitacion(pagina, sujeto);
  return { contexto, pagina, generador };
}

async function entrarDeNuevo(page: Page, usuario: Awaited<ReturnType<typeof entrarConUsuario>>) {
  await page.goto('/entrar');
  await ingresar(page, usuario.email, usuario.contrasena);
  await expect(page.getByRole('heading', { name: 'Verificá el acceso.' })).toBeVisible();
  await page.getByLabel('Código del autenticador').fill(usuario.generador.generate());
  await page.getByRole('button', { name: 'Verificar código' }).click();
  await expect(page).not.toHaveURL(/\/(entrar|segundo-factor)/);
}

async function titularId(sujeto: string) {
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.beneficiarios_retiros where sujeto_id = ${sujeto} order by orden limit 1`);
  expect(fila, 'El titular del negocio tiene beneficiario de retiros orden 0.').toBeDefined();
  return fila.id;
}

async function pagarEfectivo(page: Page, n: { libro_id: string; sujeto_id: string }, fecha = '2026-11-20', importe = '6000000', motivo = 'Efectivo que puso Ana') {
  return operarEn(page, 'registrar_pago_socio', {
    libro_id: n.libro_id, destino_tipo: 'efectivo', beneficiario_retiro_id: await titularId(n.sujeto_id),
    importe_centavos: importe, fecha, motivo,
  });
}

async function capturar(page: Page, zona: string, nombre: string, info: TestInfo) {
  await revisarPantalla(page, zona, nombre, info);
  if (zona !== '.varios') return;
  for (const pantalla of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(pantalla);
    const partidos = await page.locator(`${zona} :is(.monto, .varios-saldo, .terceros-queda dd)`).filter({ hasText: /\$/ }).evaluateAll((elementos) => elementos.flatMap((el) => {
      if (!el.getClientRects().length) return [];
      const rango = document.createRange();
      rango.selectNodeContents(el);
      const lineas = new Set([...rango.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
      return lineas.size > 1 ? [`${el.textContent?.trim()}: ${lineas.size} líneas`] : [];
    }));
    expect(partidos, `${nombre}-${pantalla.width}: ningún importe se parte en dos líneas`).toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('#518 · Menú y estados 6 y 7: la pantalla vacía y con movimientos', async ({ page }, info) => {
  test.setTimeout(180_000);
  const n = await prepararCafe(page);
  await page.goto(`/?sujeto=${n.sujeto_id}&mes=2026-11`);
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  const enlace = menu.getByRole('link', { name: 'Movimientos financieros varios', exact: true });
  await expect(enlace).toBeVisible();
  await expect(enlace).toHaveAttribute('href', `/financieros-varios?libro=${n.libro_id}`);
  await expect(enlace.locator('[data-proximo="true"], .menu-lateral-proximo-marca')).toHaveCount(0);
  await enlace.click();
  await expect(page).toHaveURL(`/financieros-varios?libro=${n.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Movimientos financieros varios', level: 1 })).toBeVisible();
  await expect(page.getByText('La plata que se mueve sin ser una venta ni una compra.')).toBeVisible();
  await expect(page.getByLabel('Mes')).toHaveValue(/^\d{4}-\d{2}$/);
  const socio = page.getByRole('link', { name: /Un socio puso plata/ });
  const pase = page.getByRole('link', { name: /Pasar plata entre la caja local y la caja administración/ });
  await expect(socio).toHaveAttribute('href', `/financieros-varios/socio?libro=${n.libro_id}`);
  await expect(pase).toHaveAttribute('href', `/financieros-varios/pase?libro=${n.libro_id}`);
  await expect(socio).toContainText('Pagó un gasto, pagó a un proveedor o puso efectivo en la caja administración.');
  await expect(pase).toContainText('Elegís el movimiento que ya cargaste en Fudo.');
  await page.goto(`/financieros-varios?libro=${n.libro_id}&mes=2026-11`);
  await expect(page.getByText('Todavía no anotaste nada')).toBeVisible();
  await expect(page.getByText('Cuando un socio ponga plata o pases plata de una caja a la otra, lo vas a ver acá.')).toBeVisible();
  await capturar(page, '.varios', 'estado-7-sin-anotar', info);
  await pagarEfectivo(page, n);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Lo anotado en noviembre' })).toBeVisible();
  const tabla = page.locator('.tabla-scroll table');
  await expect(tabla.getByRole('columnheader')).toHaveText(['Fecha', 'Qué pasó', 'Importe']);
  await expect(tabla.locator('tbody tr')).toHaveCount(1);
  await expect(tabla.locator('tbody tr')).toContainText('20/11/2026');
  await expect(tabla.locator('tbody tr')).toContainText('Efectivo que puso Ana');
  await expect(tabla.locator('tbody tr')).toContainText('$ 60.000,00');
  await expect(page.locator('.varios-caja')).toContainText('Lo que debería haber al 30/11/2026, según lo anotado.');
  await expect(page.locator('.varios-caja')).toContainText('$ 60.000,00');
  await capturar(page, '.varios', 'estado-6-con-movimientos', info);
});

test('#518 · Estados 8 y 9: un socio puso plata con «Mis finanzas»', async ({ page }, info) => {
  test.setTimeout(240_000);
  const n = await prepararCafe(page, { conFinanzas: true });
  await n.asiento('2026-11-05', 'Aporte inventado a Caja administración', n.c['1.1.01.07'], n.c['3.1.01'], '18200,00');
  const proveedor = await ordenar(page, 'crear_tercero', { libro_id: n.libro_id, rol: 'proveedor', nombre: 'Distribuidora Sur' }) as { id: string };
  await ordenar(page, 'registrar_movimiento_tercero', {
    libro_id: n.libro_id, tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: n.c['5.1.01'],
    fecha: '2026-11-18', importe_centavos: '4440000',
  });
  await page.goto(`/financieros-varios?libro=${n.libro_id}&mes=2026-11`);
  await page.getByRole('link', { name: /Un socio puso plata/ }).click();
  await expect(page).toHaveURL(new RegExp(`/financieros-varios/socio\\?libro=${n.libro_id}`));
  await expect(page.getByRole('heading', { name: 'Un socio puso plata', level: 1 })).toBeVisible();
  const importe = page.locator('#socio-importe');
  const cuenta = page.locator('#socio-cuenta');
  const detalle = page.locator('#socio-detalle');
  const fecha = page.locator('#socio-fecha');
  await expect(importe, 'El formulario abre con el importe vacío.').toHaveValue('');
  await expect(detalle, 'El formulario abre con el detalle vacío.').toHaveValue('');
  await expect(cuenta, 'El formulario abre sin cuenta elegida.').toHaveValue('');
  await expect(fecha).toHaveValue(hoy());
  await expect(page.getByRole('radio', { name: /^Pagó un gasto/ })).toBeChecked();
  const opcionesCuenta = await cuenta.locator('option').allTextContents();
  expect(opcionesCuenta[0]).toBe('Elegí una cuenta');
  expect(opcionesCuenta).toContain('Banco Sur');
  expect(opcionesCuenta.join(' ')).not.toMatch(/dólar|tarjeta|inversi/i);
  await expect(page.getByLabel('¿Quién puso la plata?')).toContainText('Ana Ejemplo');
  await expect(page.locator('.terceros-lado')).toContainText('Se anota en el negocio');
  await expect(page.locator('.terceros-lado')).toContainText('Queda como plata que Ana puso en el negocio: el negocio no se la debe.');
  await expect(page.locator('.terceros-lado')).toContainText('Queda como plata que Ana puso en el negocio');
  await expect(page.locator('.terceros-lado')).toContainText('3.1.01 Capital (aporte de Ana Ejemplo)');
  await expect(page.locator('.terceros-lado')).toContainText('Se anota en «Mis finanzas»');
  await expect(page.locator('.terceros-lado')).toContainText('Los dos lados se anotan juntos.');
  await expect(page.locator('.terceros-lado')).toContainText('Si ya lo habías cargado como gasto personal, primero revertí ese gasto para no contarlo dos veces.');

  // Control negativo: sin cuenta personal no se envía y el foco va al campo.
  await importe.fill('52.000');
  await fecha.fill('2026-11-24');
  await page.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page.locator('.varios [role="alert"]'), 'El titular con «Mis finanzas» no envía sin elegir cuenta personal.').toHaveText('Elegí de qué cuenta salió la plata.');
  await expect(cuenta).toBeFocused();
  await capturar(page, '.varios', 'estado-8-gasto', info);

  await cuenta.selectOption({ label: 'Banco Sur' });
  await detalle.fill('Reparación de la máquina de café');
  const asientosAntes = (await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${n.libro_id}`))[0].n;
  const boton = page.getByRole('button', { name: 'Anotar', exact: true });
  await boton.evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toContainText('Quedó anotado en el negocio y en «Mis finanzas».');
  const asientosDespues = (await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${n.libro_id}`))[0].n;
  expect(asientosDespues, 'El doble clic no duplica el asiento del negocio.').toBe(asientosAntes + 1);
  const [opGasto] = await conPostgres((bd) => bd<{ estado_espejo: string; asiento_personal_id: string | null }[]>`
    select estado_espejo, asiento_personal_id::text from public.operaciones_vinculadas
    where negocio_libro_id = ${n.libro_id} order by creado_en desc limit 1`);
  expect(opGasto).toEqual({ estado_espejo: 'completo', asiento_personal_id: expect.any(String) });
  await expect(page.locator('.tabla-scroll')).toContainText('Reparación de la máquina de café');
  await expect(page.locator('.tabla-scroll')).toContainText('Plata de un socio · No mueve Caja administración');
  const filaGasto = page.locator('.tabla-scroll tbody tr').filter({ hasText: 'Reparación de la máquina de café' });
  await expect(filaGasto.locator('td').nth(2), 'Pagar un gasto no mueve la caja administración ni se muestra como salida.').toHaveText('$ 52.000,00');
  await expect(page.locator('.varios-caja')).toContainText('$ 18.200,00');

  // Pagó a un proveedor: exceso con casilla obligatoria que se desmarca al editar el importe.
  await page.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
  await page.getByRole('radio', { name: /^Pagó a un proveedor/ }).check();
  await page.locator('#socio-destino').selectOption({ label: 'Distribuidora Sur · le debés $ 44.400,00' });
  await importe.fill('50.000');
  await fecha.fill('2026-11-25');
  await cuenta.selectOption({ label: 'Banco Sur' });
  await expect(page.locator('.terceros-exceso')).toContainText('Es más que la deuda');
  await expect(page.locator('.terceros-exceso')).toContainText('Sobran $ 5.600,00. Quedan a favor en la cuenta de Distribuidora Sur.');
  const anotar = page.getByRole('button', { name: 'Anotar', exact: true });
  await expect(anotar, 'Sin marcar la casilla no se puede confirmar el exceso.').toBeDisabled();
  await page.locator('#socio-acepta').check();
  await expect(anotar).toBeEnabled();
  await importe.fill('50.001');
  await expect(page.locator('#socio-acepta'), 'Editar el importe desmarca la casilla de exceso.').not.toBeChecked();
  await expect(anotar).toBeDisabled();
  await importe.fill('50.000');
  await page.locator('#socio-acepta').check();
  await anotar.click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toContainText('Quedó anotado en el negocio y en «Mis finanzas».');
  const filaProveedor = page.locator('.tabla-scroll tbody tr').filter({ hasText: 'Distribuidora Sur' });
  await expect(filaProveedor).toContainText('Plata de un socio · No mueve Caja administración');
  await expect(filaProveedor.locator('td').nth(2), 'Pagar a un proveedor no mueve la caja administración ni se muestra como salida.').toHaveText('$ 50.000,00');
  await expect(page.locator('.varios-caja')).toContainText('$ 18.200,00');

  // Puso efectivo en la caja administración: proyección en vivo y guardado de los dos lados.
  await page.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
  await page.getByRole('radio', { name: /^Puso efectivo en la caja administración/ }).check();
  await expect(page.locator('#socio-destino')).toHaveCount(0);
  await expect(page.getByText('Si la plata entró a la caja local, cargala en Fudo.')).toBeVisible();
  await importe.fill('50.000');
  await fecha.fill('2026-11-26');
  await cuenta.selectOption({ label: 'Banco Sur' });
  await expect(page.locator('.terceros-lado')).toContainText('Caja administración ahora');
  await expect(page.locator('.terceros-lado')).toContainText('$ 18.200,00');
  await expect(page.locator('.terceros-lado')).toContainText('$ 68.200,00');
  await expect(page.getByText('No cuenta como venta.')).toBeVisible();
  await capturar(page, '.varios', 'estado-9-efectivo', info);
  await anotar.click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toContainText('En la caja administración deberían quedar $ 68.200,00.');
  const filaEfectivo = page.locator('.tabla-scroll tbody tr').filter({ hasText: 'puso efectivo en Caja administración' });
  await expect(filaEfectivo).toContainText('Plata de un socio · Sumó a Caja administración');
  await expect(filaEfectivo.locator('td').nth(2), 'El efectivo del socio suma a la caja administración y se muestra en positivo.').toHaveText('$ 50.000,00');
  await expect(page.locator('.varios-caja')).toContainText('$ 68.200,00');

  // Fecha anterior al inicio de Mis finanzas: no pide cuenta y suma a la inversión / Patrimonio inicial.
  await page.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
  await page.getByRole('radio', { name: /^Puso efectivo en la caja administración/ }).check();
  await fecha.fill('2026-11-04');
  await expect(page.locator('#socio-cuenta')).toHaveCount(0);
  const lado = page.locator('.terceros-lado');
  await expect(lado).toContainText('También se suma a tu inversión desde el inicio de Mis finanzas. No sale de ninguna cuenta.');
  await expect(lado).toContainText('Inversión en Café Ejemplo');
  await expect(lado).toContainText('Patrimonio inicial');
  await expect(lado).toContainText('10/11/2026');
  await expect(lado).toContainText('3.1.01 Patrimonio inicial');
  await expect(lado).not.toContainText('Se anota solo en el negocio');
  await importe.fill('18.000');
  await capturar(page, '.varios', 'estado-8-previa', info);
  await anotar.click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toContainText('Quedó anotado en el negocio y en «Mis finanzas».');
  const [opPrevio] = await conPostgres((bd) => bd<{ estado_espejo: string; asiento_personal_id: string | null }[]>`
    select estado_espejo, asiento_personal_id::text from public.operaciones_vinculadas
    where negocio_libro_id = ${n.libro_id} order by creado_en desc limit 1`);
  expect(opPrevio).toEqual({ estado_espejo: 'completo', asiento_personal_id: expect.any(String) });
});

test('#518 · Estado 10: profesional, sin datos personales y queda pendiente', async ({ page }, info) => {
  test.setTimeout(240_000);
  const invitado = await cuentaInventada('Beto Ejemplo');
  const n = await prepararCafe(page, { conFinanzas: true, profesionales: [{ correo: invitado.email, confirmar: true }] });
  const proveedor = await ordenar(page, 'crear_tercero', { libro_id: n.libro_id, rol: 'proveedor', nombre: 'Lácteos Inventados' }) as { id: string };
  await ordenar(page, 'registrar_movimiento_tercero', {
    libro_id: n.libro_id, tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: n.c['5.1.01'],
    fecha: '2026-11-18', importe_centavos: '4440000',
  });
  const { contexto, pagina: profe } = await altaProfesional(page, invitado, n.sujeto_id);
  try {
    await profe.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
    await expect(profe.getByRole('heading', { name: 'Un socio puso plata', level: 1 })).toBeVisible();
    await expect(profe.getByText('Entraste como profesional de Café Ejemplo.')).toBeVisible();
    await expect(profe.locator('#socio-cuenta'), 'Cargar por otra persona no muestra datos personales.').toHaveCount(0);
    await expect(profe.locator('.terceros-lado')).not.toContainText('Se anota en «Mis finanzas»');
    await expect(profe.locator('.terceros-lado')).toContainText('Si Ana lleva «Mis finanzas», le queda pendiente elegir de qué cuenta salió.');
    const html = await profe.content();
    expect(html).not.toContain('Banco Sur');
    await profe.getByRole('radio', { name: /^Pagó a un proveedor/ }).check();
    await profe.locator('#socio-destino').selectOption({ label: 'Lácteos Inventados · le debés $ 44.400,00' });
    await profe.locator('#socio-importe').fill('30.000');
    await profe.locator('#socio-fecha').fill('2026-11-19');
    await capturar(profe, '.varios', 'estado-10-profesional', info);
    await profe.getByRole('button', { name: 'Anotar', exact: true }).click();
    await expect(profe).toHaveURL(/\/financieros-varios\?.*registrado=/);
    await expect(profe.locator('.varios [role="status"]')).toContainText('Quedó anotado en el negocio. Si Ana lleva «Mis finanzas», le queda pendiente elegir de qué cuenta salió.');
    const [op] = await conPostgres((bd) => bd<{ id: string; estado_espejo: string; asiento_negocio_id: string; asiento_personal_id: string | null }[]>`
      select id::text, estado_espejo, asiento_negocio_id::text, asiento_personal_id::text from public.operaciones_vinculadas
      where negocio_libro_id = ${n.libro_id} order by creado_en desc limit 1`);
    expect(op).toMatchObject({ estado_espejo: 'pendiente_personal', asiento_personal_id: null });
  } finally {
    await contexto.close();
  }
});

test('#518 · Estados 11 y 12: pasar plata entre cajas', async ({ page }, info) => {
  test.setTimeout(240_000);
  const n = await prepararCafe(page);
  await ordenar(page, 'crear_tercero', { libro_id: n.libro_id, rol: 'proveedor', nombre: 'Distribuidora Sur' });
  const archivo = await fudoMovimientosCajaEjemplo([
    ['M-518-1', '28/11/2026', 'Egreso', '60.000,00', 'Retiro para administración', 'No'],
    ['M-518-2', '29/11/2026', 'Ingreso', '15.000,00', 'Cambio que trajo administración', 'No'],
    ['M-518-3', '27/11/2026', 'Egreso', '28.700,00', 'Pago Distribuidora Sur', 'No'],
  ]);
  const importacion = await page.request.post(`/api/v1/libros/${n.libro_id}/importaciones/fudo`, {
    headers: { Authorization: 'Bearer ' + n.token, 'Idempotency-Key': randomUUID() },
    data: { formato: 'fudo_movimientos_caja', nombre_archivo: 'movimientos-inventados.xlsx', contenido_base64: Buffer.from(archivo).toString('base64') },
  });
  expect(importacion.status(), await importacion.text()).toBe(201);
  await page.goto(`/financieros-varios/pase?libro=${n.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Pasar plata entre las cajas', level: 1 })).toBeVisible();
  await expect(page.getByText('Los que nombran a un cliente o proveedor se resuelven en la Bandeja.')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(page.getByRole('radio', { name: /Pago Distribuidora Sur/ })).toHaveCount(0);
  const entrada = page.getByRole('radio', { name: /Cambio que trajo administración/ });
  await expect(entrada).toBeVisible();
  await entrada.check();
  const aviso = page.locator('.varios [role="status"]');
  await expect(aviso).toContainText('La caja administración queda en − $ 15.000,00 el 29/11.');
  await expect(page.getByRole('button', { name: 'Anotar el pase' }), 'El aviso de caja administración no frena el pase.').toBeEnabled();
  await expect(page.locator('.terceros-previa')).toContainText('De la caja administración a la caja local');
  await expect(page.locator('.terceros-previa')).toContainText('Debería quedar');
  await expect(page.locator('.terceros-previa')).toContainText('− $ 15.000,00');
  await expect(page.locator('.terceros-previa')).toContainText('La caja local ya coincide con Fudo. No es un gasto ni una venta.');
  await capturar(page, '.varios', 'estado-11-pase', info);
  await page.getByRole('button', { name: 'Anotar el pase' }).click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toContainText('Pase anotado. En la caja administración deberían quedar − $ 15.000,00.');
  await expect(page.locator('.tabla-scroll')).toContainText('De la caja administración a la caja local');
  await expect(page.locator('.tabla-scroll')).toContainText('Vino de Fudo · Cambio que trajo administración');

  await page.goto(`/financieros-varios/pase?libro=${n.libro_id}`);
  await expect(page.getByRole('radio')).toHaveCount(1);
  await expect(page.locator('.terceros-previa')).toContainText('De la caja local a la caja administración');
  await expect(page.locator('.terceros-previa')).toContainText('$ 45.000,00');
  await page.getByRole('button', { name: 'Anotar el pase' }).click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toContainText('Pase anotado. En la caja administración deberían quedar $ 45.000,00.');
  await expect(page.locator('.tabla-scroll tbody tr')).toHaveCount(2);
  await expect(page.locator('.varios-caja')).toContainText('$ 45.000,00');

  await page.goto(`/financieros-varios/pase?libro=${n.libro_id}`);
  await expect(page.getByRole('heading', { name: 'No hay movimientos para elegir' })).toBeVisible();
  await expect(page.getByText('Si sacaste plata de la caja local, cargá una salida.')).toBeVisible();
  await expect(page.getByText('Si pusiste plata en la caja local, cargá una entrada.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Importar Fudo' })).toHaveAttribute('href', `/importar/fudo?libro=${n.libro_id}`);
  await expect(page.getByRole('link', { name: 'Volver', exact: true })).toHaveAttribute('href', `/financieros-varios?libro=${n.libro_id}`);
  await capturar(page, '.varios', 'estado-12-sin-pases', info);
});

test('#518 · Estado 14: desde el cierre, formulario vacío y cierre destrabado', async ({ page }, info) => {
  test.setTimeout(240_000);
  const n = await prepararCafe(page, { conFinanzas: true });
  await n.asiento('2026-11-05', 'Aporte inventado a Caja administración', n.c['1.1.01.07'], n.c['3.1.01'], '18200,00');
  await n.asiento('2026-11-27', 'Pago inventado que deja la caja en negativo', n.c['3.1.01'], n.c['1.1.01.07'], '30000,00');
  await n.asiento('2026-11-30', 'Aporte inventado de fin de mes', n.c['1.1.01.07'], n.c['3.1.01'], '45000,00');
  await operarEn(page, 'registrar_arqueo_caja', { libro_id: n.libro_id, fecha: '2026-11-01', saldo_contado_centavos: '100000000', motivo: 'Saldo de apertura inventado' });
  await page.goto(`/cierre?libro=${n.libro_id}&mes=2026-11`);
  await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
  const control = page.locator('.cierre-controles li').filter({ hasText: 'Caja administración sin días en negativo' });
  await expect(control).toContainText('Revisar');
  await expect(control).toContainText('El 27/11 quedó en − $ 11.800,00.');
  const pasar = control.getByRole('link', { name: 'Pasar plata entre cajas' });
  const efectivo = control.getByRole('link', { name: 'Un socio puso efectivo' });
  await expect(pasar).toHaveAttribute('href', `/financieros-varios/pase?libro=${n.libro_id}`);
  await expect(efectivo).toHaveAttribute('href', `/financieros-varios/socio?libro=${n.libro_id}&tipo=efectivo`);
  await capturar(page, '.cierre-controles', 'estado-14-cierre-no-cierra', info);
  await efectivo.click();
  await expect(page).toHaveURL(new RegExp(`/financieros-varios/socio\\?libro=${n.libro_id}&tipo=efectivo`));
  await expect(page.getByRole('radio', { name: /^Puso efectivo en la caja administración/ })).toBeChecked();
  await expect(page.locator('#socio-importe'), 'El formulario desde el Cierre abre vacío.').toHaveValue('');
  await expect(page.locator('#socio-cuenta')).toHaveValue('');
  await expect(page.locator('#socio-detalle')).toHaveValue('');
  await expect(page.locator('#socio-fecha')).toHaveValue(hoy());
  await page.locator('#socio-importe').fill('50.000');
  await page.locator('#socio-fecha').fill('2026-11-27');
  await page.locator('#socio-cuenta').selectOption({ label: 'Banco Sur' });
  await page.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toContainText('Quedó anotado en el negocio y en «Mis finanzas».');
  await page.goto(`/cierre?libro=${n.libro_id}&mes=2026-11`);
  await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
  const controlFinal = page.locator('.cierre-controles li').filter({ hasText: 'Caja administración sin días en negativo' });
  await expect(controlFinal).toContainText('Completo');
  await expect(page.getByText('Listo para aprobar', { exact: true })).toBeVisible();
  await capturar(page, '.cierre-controles', 'estado-13-cierre-en-orden', info);
});

test('#518 · Solo lectura: ve lista y saldo, sin botones de alta ni formularios', async ({ page }) => {
  test.setTimeout(180_000);
  const lector = await cuentaInventada('Beto Ejemplo');
  const n = await prepararCafe(page, { profesionales: [{ correo: lector.email, confirmar: false }] });
  await pagarEfectivo(page, n);
  const { contexto, pagina } = await altaProfesional(page, lector, n.sujeto_id);
  try {
    await pagina.goto(`/financieros-varios?libro=${n.libro_id}&mes=2026-11`);
    await expect(pagina.getByRole('heading', { name: 'Movimientos financieros varios', level: 1 })).toBeVisible();
    await expect(pagina.locator('.tabla-scroll')).toContainText('Efectivo que puso Ana');
    await expect(pagina.locator('.varios-caja')).toContainText('$ 60.000,00');
    await expect(pagina.getByRole('link', { name: /Un socio puso plata/ })).toHaveCount(0);
    await expect(pagina.getByRole('link', { name: /Pasar plata entre la caja local y la caja administración/ })).toHaveCount(0);
    for (const ruta of [`/financieros-varios/socio?libro=${n.libro_id}`, `/financieros-varios/pase?libro=${n.libro_id}`]) {
      await pagina.goto(ruta);
      await expect(pagina.getByRole('heading', { name: 'Solo lectura' })).toBeVisible();
      await expect(pagina.locator('.varios form')).toHaveCount(0);
    }
  } finally {
    await contexto.close();
  }
});

test('#518 · El aviso de éxito no se falsifica ni se reutiliza en otra sesión', async ({ page }) => {
  test.setTimeout(240_000);
  const invitado = await cuentaInventada('Beto Ejemplo');
  const n = await prepararCafe(page, { conFinanzas: true, profesionales: [{ correo: invitado.email, confirmar: true }] });
  await page.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
  await page.getByRole('radio', { name: /^Puso efectivo en la caja administración/ }).check();
  await page.locator('#socio-importe').fill('50.000');
  await page.locator('#socio-fecha').fill('2026-11-20');
  await page.locator('#socio-cuenta').selectOption({ label: 'Banco Sur' });
  await page.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  const urlReal = page.url();
  const asientoId = new URL(urlReal).searchParams.get('registrado');
  expect(asientoId).toBeTruthy();
  await expect(page.locator('.varios [role="status"]')).toContainText('En la caja administración deberían quedar $ 50.000,00.');

  // La confirmación es de un solo uso: recargar la misma dirección ya no muestra el aviso.
  await page.reload();
  await expect(page.locator('.varios [role="status"]')).toHaveCount(0);
  await expect(page.locator('.varios')).not.toContainText('Quedó anotado');

  // Una URL con parámetros de confirmación inventados no muestra aviso ni datos financieros.
  await page.goto(`/financieros-varios?libro=${n.libro_id}&mes=2026-11&aviso=socio&resultado=completo&destino=efectivo&nombre=Ana&saldo=999999999`);
  await expect(page.locator('.varios [role="status"]')).toHaveCount(0);
  await expect(page.locator('.varios')).not.toContainText('999.999');
  await expect(page.locator('.varios')).not.toContainText('Quedó anotado');
  await page.goto(`/financieros-varios?libro=${n.libro_id}&mes=2026-11&registrado=${randomUUID()}`);
  await expect(page.locator('.varios [role="status"]')).toHaveCount(0);

  // Otra sesión con acceso al mismo libro tampoco puede usurpar la confirmación.
  const { contexto, pagina: profe } = await altaProfesional(page, invitado, n.sujeto_id);
  try {
    await profe.goto(`/financieros-varios?libro=${n.libro_id}&mes=2026-11&registrado=${asientoId}`);
    await expect(profe.locator('.varios [role="status"]')).toHaveCount(0);
    await expect(profe.locator('.varios')).not.toContainText('Quedó anotado');
  } finally {
    await contexto.close();
  }

  // Otra sesión de la misma autora abriendo el enlace tampoco ve el aviso.
  const contextoAutora = await page.context().browser()!.newContext({ baseURL: BASE, locale: 'es-AR', viewport: { width: 1280, height: 900 } });
  try {
    const paginaAutora = await contextoAutora.newPage();
    await entrarDeNuevo(paginaAutora, n.ana);
    await paginaAutora.goto(`/financieros-varios?libro=${n.libro_id}&mes=2026-11&registrado=${asientoId}`);
    await expect(paginaAutora.getByRole('heading', { name: 'Lo anotado en noviembre' })).toBeVisible();
    await expect(paginaAutora.locator('.varios [role="status"]')).toHaveCount(0);
    await expect(paginaAutora.locator('.varios')).not.toContainText('Quedó anotado');
  } finally {
    await contextoAutora.close();
  }
});

test('#518 · El aviso no se muestra si el autor pierde confirmar_propuestas', async ({ page }) => {
  test.setTimeout(240_000);
  const autor = await cuentaInventada('Profe Ejemplo');
  const n = await prepararCafe(page, { conFinanzas: true, profesionales: [{ correo: autor.email, confirmar: true }] });
  const { contexto, pagina: profe } = await altaProfesional(page, autor, n.sujeto_id);
  try {
    const { sub: autorId } = JSON.parse(Buffer.from((await tokenDePrueba(profe)).split('.')[1], 'base64url').toString('utf8')) as { sub: string };
    let revocado = false;
    await profe.route(/\/financieros-varios\?.*registrado=/, async (ruta) => {
      if (!revocado) {
        revocado = true;
        await conPostgres((bd) => bd`update public.membresias set permisos = array['ver'] where sujeto_id = ${n.sujeto_id} and usuario_id = ${autorId}`);
      }
      await ruta.continue();
    });
    await profe.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
    await profe.getByRole('radio', { name: /^Puso efectivo en la caja administración/ }).check();
    await profe.locator('#socio-importe').fill('50.000');
    await profe.locator('#socio-fecha').fill('2026-11-20');
    await profe.getByRole('button', { name: 'Anotar', exact: true }).click();
    await expect(profe).toHaveURL(/\/financieros-varios\?.*registrado=/);
    expect(revocado, 'El permiso se retiró antes de renderizar el aviso.').toBe(true);
    await expect(profe.getByRole('heading', { name: 'Lo anotado en noviembre' })).toBeVisible();
    await expect(profe.locator('.varios [role="status"]')).toHaveCount(0);
    await expect(profe.locator('.varios')).not.toContainText('Quedó anotado');
    await expect(profe.getByRole('link', { name: /Un socio puso plata/ })).toHaveCount(0);
  } finally {
    await contexto.close();
  }
});

test('#518 · Lector con Caja administración negativa no ve accesos de carga en el Cierre', async ({ page }) => {
  test.setTimeout(240_000);
  const lector = await cuentaInventada('Beto Ejemplo');
  const n = await prepararCafe(page, { profesionales: [{ correo: lector.email, confirmar: false }] });
  await pagarEfectivo(page, n);
  await n.asiento('2026-11-27', 'Pago inventado que deja la caja en negativo', n.c['3.1.01'], n.c['1.1.01.07'], '70000,00');
  const { contexto, pagina } = await altaProfesional(page, lector, n.sujeto_id);
  try {
    await pagina.goto(`/cierre?libro=${n.libro_id}&mes=2026-11`);
    await pagina.getByRole('button', { name: 'Revisar controles', exact: true }).click();
    const control = pagina.locator('.cierre-controles li').filter({ hasText: 'Caja administración sin días en negativo' });
    await expect(control).toContainText('Revisar');
    await expect(control).toContainText('El 27/11 quedó en − $ 10.000,00.');
    await expect(control.getByRole('link', { name: 'Pasar plata entre cajas' })).toHaveCount(0);
    await expect(control.getByRole('link', { name: 'Un socio puso efectivo' })).toHaveCount(0);
    await expect(control.getByRole('link', { name: 'Libro diario' })).toBeVisible();
  } finally {
    await contexto.close();
  }
});

test('#518 · Unipersonal: una persona no titular no crea espejo ni anuncia pendiente', async ({ page }) => {
  test.setTimeout(240_000);
  const profesional = await cuentaInventada('Profe Ejemplo');
  const n = await prepararCafe(page, { conFinanzas: true, profesionales: [{ correo: profesional.email, confirmar: true }] });
  await conPostgres((bd) => bd`insert into public.beneficiarios_retiros (sujeto_id, orden, nombre) values (${n.sujeto_id}, 1, 'Beto Ejemplo')`);

  await page.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
  await page.locator('#socio-persona').selectOption({ label: 'Beto Ejemplo' });
  await expect(page.locator('.terceros-lado')).toContainText('Se anota solo en el negocio.');
  await expect(page.locator('.terceros-lado')).not.toContainText('Se anota en «Mis finanzas»');
  await expect(page.locator('.terceros-lado')).not.toContainText('le queda pendiente');
  await page.locator('#socio-importe').fill('25.000');
  await page.locator('#socio-fecha').fill('2026-11-20');
  await page.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toHaveText('Quedó anotado en el negocio.');

  // Efectivo de una persona no titular: sin espejo, pero el aviso sí muestra el saldo de Caja administración.
  await page.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
  await page.locator('#socio-persona').selectOption({ label: 'Beto Ejemplo' });
  await page.getByRole('radio', { name: /^Puso efectivo en la caja administración/ }).check();
  await page.locator('#socio-importe').fill('5.000');
  await page.locator('#socio-fecha').fill('2026-11-22');
  await page.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toHaveText('Quedó anotado en el negocio. En la caja administración deberían quedar $ 5.000,00.');

  const { contexto, pagina: profe } = await altaProfesional(page, profesional, n.sujeto_id);
  try {
    await profe.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
    await profe.locator('#socio-persona').selectOption({ label: 'Beto Ejemplo' });
    await expect(profe.locator('.terceros-lado')).toContainText('Se anota solo en el negocio.');
    await expect(profe.locator('.terceros-lado')).not.toContainText('Se anota en «Mis finanzas»');
    await expect(profe.locator('.terceros-lado')).not.toContainText('le queda pendiente');
    await profe.locator('#socio-importe').fill('15.000');
    await profe.locator('#socio-fecha').fill('2026-11-21');
    await profe.getByRole('button', { name: 'Anotar', exact: true }).click();
    await expect(profe).toHaveURL(/\/financieros-varios\?.*registrado=/);
    await expect(profe.locator('.varios [role="status"]')).toHaveText('Quedó anotado en el negocio.');
    expect(await profe.content()).not.toContain('Banco Sur');
    const operaciones = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.operaciones_vinculadas where negocio_libro_id = ${n.libro_id}`);
    expect(operaciones[0].n, 'Un pago de una persona no titular no crea operación vinculada.').toBe(0);
    const propuestas = await conPostgres((bd) => bd<{ n: number }[]>`
      select count(*)::int as n from public.propuestas_personales where libro_id = ${n.personalLibro}`);
    expect(propuestas[0].n, 'Un pago de una persona no titular no crea propuesta personal.').toBe(0);
  } finally {
    await contexto.close();
  }
});

test('#518 · Proveedores: sin activos no deja anotar y el que está al día se ofrece', async ({ page }) => {
  test.setTimeout(180_000);
  const n = await prepararCafe(page);
  await page.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
  await page.getByRole('radio', { name: /^Pagó a un proveedor/ }).check();
  await expect(page.getByText('No hay proveedores activos. Cargá uno desde Proveedores para registrar este pago.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anotar', exact: true }), 'Sin proveedores activos no se deja anotar.').toBeDisabled();

  await ordenar(page, 'crear_tercero', { libro_id: n.libro_id, rol: 'proveedor', nombre: 'Distribuidora Sur' });
  await page.reload();
  await page.getByRole('radio', { name: /^Pagó a un proveedor/ }).check();
  const destino = page.locator('#socio-destino');
  await expect(destino.locator('option')).toHaveText(['Elegí un proveedor', 'Distribuidora Sur · al día']);
  await destino.selectOption({ label: 'Distribuidora Sur · al día' });
  await page.locator('#socio-importe').fill('10.000');
  await page.locator('#socio-fecha').fill('2026-11-20');
  await expect(page.locator('.terceros-exceso')).toContainText('Sobran $ 10.000,00. Quedan a favor en la cuenta de Distribuidora Sur.');
  await page.locator('#socio-acepta').check();
  await page.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page).toHaveURL(/\/financieros-varios\?.*registrado=/);
  await expect(page.locator('.varios [role="status"]')).toHaveText('Quedó anotado en el negocio.');
});

test('#518 · Reversa en Mis finanzas: aviso, confirmación, doble clic y mes cerrado', async ({ page }, info) => {
  test.setTimeout(300_000);
  const profesional = await cuentaInventada('Lucía Contadora');
  const n = await prepararCafe(page, { conFinanzas: true, profesionales: [{ correo: profesional.email, confirmar: true }] });
  const { contexto: contextoProfesional, pagina: profe } = await altaProfesional(page, profesional, n.sujeto_id);

  const saldosPersonales = () => conPostgres((bd) => bd<{ cuenta: string; saldo: string }[]>`
    select c.nombre as cuenta, coalesce(sum(r.debe - r.haber), 0)::text as saldo
    from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = ${n.personalLibro}
    group by c.id, c.nombre
    order by c.nombre`);
  const reversasPersonales = async () => (await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${n.personalLibro} and tipo = 'reversa'`))[0].n;
  const ultimaOperacion = async () => (await conPostgres((bd) => bd<{ asiento_negocio_id: string; asiento_personal_id: string | null }[]>`
    select asiento_negocio_id::text, asiento_personal_id::text from public.operaciones_vinculadas
    where negocio_libro_id = ${n.libro_id} order by creado_en desc limit 1`))[0];

  try {
    // Criterio 1: sin reversiones confirmadas no hay aviso.
    await page.goto('/mis-finanzas');
    await expect(page.locator('.mf-reversa'), 'Sin reversiones pendientes no se muestra el aviso.').toHaveCount(0);
    const saldosIniciales = await saldosPersonales();

    // Criterio 2: Lucía registra el pago de Ana y Ana lo confirma en Mis finanzas.
    await profe.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
    await profe.locator('#socio-importe').fill('30.000');
    await profe.locator('#socio-fecha').fill('2026-11-20');
    await profe.getByRole('button', { name: 'Anotar', exact: true }).click();
    await expect(profe).toHaveURL(/\/financieros-varios\?.*registrado=/);
    await expect(profe.locator('.varios [role="status"]')).toContainText('Quedó anotado en el negocio. Si Ana lleva «Mis finanzas», le queda pendiente elegir de qué cuenta salió.');
    const op1 = await ultimaOperacion();

    await page.goto('/mis-finanzas');
    const propuestas1 = page.locator('section[aria-label="Propuestas para confirmar"]');
    await expect(propuestas1).toBeVisible();
    await propuestas1.locator('select[name="cuenta_personal_id"]').selectOption({ label: 'Banco Sur' });
    await propuestas1.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await expect(propuestas1).toHaveCount(0);
    const saldosConAporte = await saldosPersonales();
    expect(saldosConAporte, 'Confirmar el pago cambia los saldos personales.').not.toEqual(saldosIniciales);

    // Seguridad: la profesional no puede revertir el asiento personal de Ana; recibe el mismo rechazo que con un ID inexistente.
    const op1Confirmada = await ultimaOperacion();
    expect(op1Confirmada.asiento_personal_id, 'Ana ya tiene su asiento personal confirmado.').not.toBeNull();
    const intentoAjeno = async (asiento_id: string) => {
      const respuesta = await profe.request.post('/app/operaciones/revertir_asiento', {
        headers: { Authorization: 'Bearer ' + await tokenDePrueba(profe), 'Idempotency-Key': randomUUID() },
        data: { asiento_id, fecha: '2026-11-22', motivo: 'Intento inventado de reversa' },
      });
      return { status: respuesta.status(), cuerpo: await respuesta.text() };
    };
    const rechazoInexistente = await intentoAjeno(randomUUID());
    const rechazoPersonal = await intentoAjeno(op1Confirmada.asiento_personal_id!);
    expect(rechazoPersonal, 'La profesional recibe el mismo rechazo que con un ID inexistente.').toEqual(rechazoInexistente);
    expect(rechazoPersonal.status, 'El intento de la profesional se rechaza.').toBeGreaterThanOrEqual(400);
    expect(await saldosPersonales(), 'El intento de la profesional no toca los saldos personales.').toEqual(saldosConAporte);
    expect(await reversasPersonales(), 'El intento de la profesional no revierte el lado personal.').toBe(0);

    // Lucía revierte el pago en el negocio: el lado personal sigue intacto y Lucía no ve nada personal.
    await ordenar(profe, 'revertir_asiento', { asiento_id: op1.asiento_negocio_id, fecha: '2026-11-22', motivo: 'Reversa inventada en Café Ejemplo' });
    expect(await saldosPersonales(), 'G1: la reversa del negocio no toca los saldos personales.').toEqual(saldosConAporte);
    expect(await reversasPersonales(), 'G1: la reversa del negocio no revierte el lado personal.').toBe(0);
    await profe.goto('/mis-finanzas');
    await expect(profe.locator('.mf-reversa')).toHaveCount(0);
    expect(await profe.content(), 'G5: el profesional no ve el aviso personal.').not.toContain('Café Ejemplo');

    // Ana ve el aviso con negocio, fecha, importe y botón, sin vocabulario contable ni códigos.
    await page.goto('/mis-finanzas');
    const aviso = page.locator('.mf-reversa');
    await expect(aviso, 'El titular ve el aviso de reversa en Mis finanzas.').toBeVisible();
    await expect(aviso).toContainText('Café Ejemplo');
    await expect(aviso).toContainText('20/11/2026');
    await expect(aviso).toContainText('$ 30.000,00');
    await expect(aviso.getByRole('button', { name: 'Revertir en Mis finanzas', exact: true })).toBeVisible();
    await expect(aviso).toContainText('no se cambió solo');
    const descalce = page.locator('.mf-descalce');
    await expect(descalce, 'Con un aviso pendiente, la diferencia aparece con el texto que lo relaciona.').toContainText('Hay una diferencia en tu inversión');
    await expect(descalce).toContainText('La diferencia puede venir de un movimiento que el negocio revirtió. Miralo en el aviso de arriba: si lo revertís acá, se vuelve a calcular.');
    await expect(descalce).not.toContainText('no tiene una explicación conocida');
    await revisarPantalla(page, '.mf-descalce', 'reversa-descalce', info);
    expect(await aviso.innerText(), 'Criterio 5: sin vocabulario contable ni códigos.').not.toMatch(/\b(debe|haber|asiento|rengl[oó]n|imputable|deudora|acreedora|naturaleza)\b|\b\d+\.\d+\.\d+/i);
    await revisarPantalla(page, '.mf-reversa', 'reversa-aviso', info);

    // Criterio 3: pide confirmación, Cancelar no toca la base y Confirmar revierte una sola vez.
    await aviso.getByRole('button', { name: 'Revertir en Mis finanzas', exact: true }).click();
    await expect(aviso.getByLabel('Fecha de la reversa')).toHaveValue(hoy());
    await expect(aviso.getByRole('button', { name: 'Confirmar reversa', exact: true })).toBeVisible();
    expect(await reversasPersonales(), 'Abrir la confirmación no revierte todavía.').toBe(0);
    await revisarPantalla(page, '.mf-reversa', 'reversa-confirmar', info);
    await aviso.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(aviso.getByRole('button', { name: 'Confirmar reversa', exact: true })).toHaveCount(0);
    expect(await reversasPersonales(), 'Cancelar no revierte.').toBe(0);
    expect(await saldosPersonales()).toEqual(saldosConAporte);
    await aviso.getByRole('button', { name: 'Revertir en Mis finanzas', exact: true }).click();
    const confirmar = aviso.getByRole('button', { name: 'Confirmar reversa', exact: true });
    await confirmar.evaluate((boton: HTMLButtonElement) => { boton.click(); boton.click(); });
    await expect(page.locator('.mf-reversa'), 'Confirmar la reversa revierte el movimiento personal y quita el aviso.').toHaveCount(0);
    await expect(page.locator('.mf-descalce'), 'Al confirmar la reversa, el bloque de diferencia desaparece sin recargar.').toHaveCount(0);
    expect(await reversasPersonales(), 'G4: el doble clic registra una sola reversa.').toBe(1);
    expect(await saldosPersonales(), 'Confirmar la reversa restaura los saldos personales.').toEqual(saldosIniciales);

    // Criterio 4: mes actual cerrado → FZ409 visible y sigue el aviso; con fecha de mes abierto revierte.
    await profe.goto(`/financieros-varios/socio?libro=${n.libro_id}`);
    await profe.locator('#socio-importe').fill('12.000');
    await profe.locator('#socio-fecha').fill('2026-11-21');
    await profe.getByRole('button', { name: 'Anotar', exact: true }).click();
    await expect(profe).toHaveURL(/\/financieros-varios\?.*registrado=/);
    const op2 = await ultimaOperacion();
    await page.goto('/mis-finanzas');
    const propuestas2 = page.locator('section[aria-label="Propuestas para confirmar"]');
    await expect(propuestas2).toBeVisible();
    await propuestas2.locator('select[name="cuenta_personal_id"]').selectOption({ label: 'Banco Sur' });
    await propuestas2.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await expect(propuestas2).toHaveCount(0);
    await ordenar(profe, 'revertir_asiento', { asiento_id: op2.asiento_negocio_id, fecha: '2026-11-23', motivo: 'Reversa inventada en Café Ejemplo' });
    const { sub } = JSON.parse(Buffer.from((await tokenDePrueba(page)).split('.')[1], 'base64url').toString('utf8')) as { sub: string };
    await conPostgres(async (bd) => {
      await bd`alter table public.periodos disable trigger user`;
      await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
        values (${n.personalLibro}, date_trunc('month', now() at time zone 'America/Argentina/Buenos_Aires')::date, 'ok', ${sub}, 'persona', 'app', ${sub}, 'Ana Ejemplo', now())`;
      await bd`alter table public.periodos enable trigger user`;
    });
    await page.goto('/mis-finanzas');
    const aviso2 = page.locator('.mf-reversa');
    await expect(aviso2).toContainText('$ 12.000,00');
    await aviso2.getByRole('button', { name: 'Revertir en Mis finanzas', exact: true }).click();
    await aviso2.getByRole('button', { name: 'Confirmar reversa', exact: true }).click();
    await expect(aviso2.getByRole('alert'), 'El rechazo por mes cerrado se muestra en el aviso.').toContainText('está cerrado');
    await expect(aviso2).toBeVisible();
    expect(await reversasPersonales(), 'El rechazo por mes cerrado no revierte.').toBe(1);
    await aviso2.getByLabel('Fecha de la reversa').fill('2026-12-10');
    await aviso2.getByRole('button', { name: 'Confirmar reversa', exact: true }).click();
    await expect(page.locator('.mf-reversa')).toHaveCount(0);
    expect(await reversasPersonales(), 'Con un mes abierto la reversa se registra.').toBe(2);

    // Sin aviso pendiente de ese negocio, la diferencia vuelve a mostrar el texto actual.
    const inversion = (await conPostgres((bd) => bd<{ id: string; patrimonio: string }[]>`
      select c.id, (select id from public.cuentas where libro_id = ${n.personalLibro} and rol = 'patrimonio_inicial') as patrimonio
      from public.cuentas c join public.cuentas p on p.id = c.padre_id
      where c.libro_id = ${n.personalLibro} and c.negocio_id = ${n.sujeto_id} and p.rol = 'inversion_negocios' limit 1`))[0];
    await operarEn(page, 'registrar_asiento', {
      libro_id: n.personalLibro, fecha: '2026-11-25', tipo: 'manual', motivo: 'Movimiento inventado en Mis finanzas',
      renglones: [{ cuenta_id: inversion.id, debe: '1000,00' }, { cuenta_id: inversion.patrimonio, haber: '1000,00' }],
    });
    await page.goto('/mis-finanzas');
    const descalceSinAviso = page.locator('.mf-descalce');
    await expect(descalceSinAviso, 'Sin aviso pendiente, la diferencia muestra el texto actual.').toContainText('No se corrige sola porque hay $ 1.000,00 cargados a mano en «Mis finanzas». Revisá esos movimientos.');
    await expect(descalceSinAviso).not.toContainText('La diferencia puede venir de un movimiento que el negocio revirtió');
  } finally {
    await contextoProfesional.close();
  }
});
