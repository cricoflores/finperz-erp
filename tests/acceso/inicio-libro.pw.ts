// #389 (parte 4 de #329) · pantalla Configuración › Inicio del libro. Datos inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import postgres, { type Sql } from 'postgres';
import { completarIngreso, cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });
test.describe.configure({ timeout: 180_000 });

const BASE = 'http://127.0.0.1:3000';
const URL_BD = process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const FISCAL = {
  cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
  actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
};
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const fechaAr = (iso: string) => iso.split('-').reverse().join('/');
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const hoyIso = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
type PedidoConfirmar = { datos: Record<string, unknown>; clave: string };
function leerPedidoConfirmar(postData: string | null): PedidoConfirmar | null {
  if (!postData) return null;
  try {
    const parsed = JSON.parse(postData) as unknown;
    if (Array.isArray(parsed) && parsed.length >= 2 && parsed[0] && typeof parsed[0] === 'object' && typeof parsed[1] === 'string') {
      return { datos: parsed[0] as Record<string, unknown>, clave: parsed[1] };
    }
  } catch { /* otro formato de pedido */ }
  return null;
}
const mesSiguiente = (iso: string) => {
  const [anio, mes] = iso.split('-').map(Number);
  return `${mes === 12 ? anio + 1 : anio}-${String(mes === 12 ? 1 : mes + 1).padStart(2, '0')}-01`;
};

async function conBd<T>(fn: (bd: Sql) => Promise<T>): Promise<T> {
  const bd = postgres(URL_BD, { max: 1, connect_timeout: 5 });
  try { return await fn(bd); } finally { await bd.end(); }
}

type Negocio = {
  sujeto_id: string; libro_id: string; token: string; usdCodigo: string;
  usuario: { email: string; contrasena: string };
  operar: (operacion: string, datos: object, clave?: string) => Promise<Record<string, unknown>>;
  cuentas: (libroId?: string) => Promise<{ id: string; codigo: string; nombre: string }[]>;
};

async function prepararNegocio(page: Page, { conCotizacionNueva = true, conMisFinanzas = false, conResultados = false, profesionalEmail }: {
  conCotizacionNueva?: boolean; conMisFinanzas?: boolean; conResultados?: boolean; profesionalEmail?: string;
} = {}): Promise<Negocio> {
  const usuario = await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const cuentas = async (libroId?: string) => {
    const res = await page.request.get(`/api/v1/libros/${libroId ?? negocio.libro_id}/cuentas`, { headers: { Authorization: 'Bearer ' + token } });
    expect(res.status(), await res.text()).toBe(200);
    return res.json() as Promise<{ id: string; codigo: string; nombre: string }[]>;
  };
  const operar = async (operacion: string, datos: object, clave = randomUUID()) => {
    const res = await page.request.post('/app/operaciones/' + operacion, {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': clave }, data: datos,
    });
    expect(res.status(), operacion + ' ' + (res.ok() ? '' : await res.text())).toBe(200);
    return res.json() as Promise<Record<string, unknown>>;
  };
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: profesionalEmail ? [{ correo: profesionalEmail }] : [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal: FISCAL,
  }) as unknown as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', { sujeto_id: negocio.sujeto_id, estructura: ESTRUCTURA });
  const plan = await cuentas();
  const disponibilidades = plan.find((c) => c.codigo === '1.1.01')!;
  await operar('crear_cuenta', { cuenta_id: disponibilidades.id, nombre: 'Dólares en efectivo', moneda: 'USD' });
  const usd = (await cuentas()).find((c) => c.nombre === 'Dólares en efectivo')!;
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('registrar_cotizacion', { sujeto_id: negocio.sujeto_id, fecha: '2026-09-15', tipo: 'BNA vendedor', origen: 'manual', valor: '1040' });
  if (conCotizacionNueva) await operar('registrar_cotizacion', { sujeto_id: negocio.sujeto_id, fecha: '2026-08-31', tipo: 'BNA vendedor', origen: 'manual', valor: '1020' });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'total', total_centavos: '3000000' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-09-16', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '8000000' }],
    otras: [{ cuenta_codigo: '1.1.01.03', centavos: '20000000' }, { cuenta_codigo: usd.codigo, centavos: '10000' }],
    ...(conResultados ? { resultados_anteriores: { capital_centavos: '33000000', resultados_centavos: '8400000' } } : {}),
  });
  if (conMisFinanzas) await operar('inicializar_mis_finanzas', {});
  return { ...negocio, token, usuario, operar: operar as unknown as Negocio['operar'], cuentas, usdCodigo: usd.codigo };
}

async function irASaldos(page: Page, negocio: Negocio, fecha = '2026-09-01') {
  await page.goto(`/configuracion/inicio-libro?libro=${negocio.libro_id}`);
  await expect(page.getByRole('button', { name: 'Cambiar fecha de inicio' })).toBeVisible();
  await page.getByRole('button', { name: 'Cambiar fecha de inicio' }).click();
  await page.locator('#nueva-fecha').fill(fecha);
  await page.getByRole('button', { name: 'Seguir: saldos' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeVisible();
}

async function cargarEjemplo(page: Page, { conStock = true } = {}) {
  await page.getByLabel('Efectivo en poder (caja)', { exact: true }).fill('30.000,00');
  await page.getByLabel('Bancos y plataformas', { exact: true }).fill('260.000,00');
  await page.getByLabel('Dólares en efectivo', { exact: true }).fill('100,00');
  if (conStock) await page.getByLabel('Mercaderías e insumos (stock recontado)').fill('35.000,00');
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  await page.getByLabel('Cuenta', { exact: true }).selectOption({ label: '2.1.01.01 · Proveedores (ARS)' });
  await page.getByLabel('Importe (ARS)').fill('60.000,00');
}

async function confirmarCondicion(page: Page) {
  await page.getByLabel(/Confirmo que mi condición fiscal ya era la misma/).check();
}

async function capturar(page: Page, info: TestInfo, nombre: string) {
  for (const ancho of [1280, 375, 320]) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 760 });
    for (const tema of ['claro', 'oscuro'] as const) {
      const objetivo = tema === 'oscuro' ? 'dark' : 'light';
      if ((await page.locator('html').getAttribute('data-theme')) !== objetivo) {
        await page.getByRole('button', { name: objetivo === 'dark' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro' }).click();
      }
      await expect(page.locator('html')).toHaveAttribute('data-theme', objetivo);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${nombre} a ${ancho}`).toBeLessThanOrEqual(ancho);
      if (ancho === 1280 && tema === 'claro') {
        const separacion = await page.locator('.inicio-libro').evaluate((el) => {
          const cajas = Array.from(el.children).map((hijo) => hijo.getBoundingClientRect());
          const huecos = cajas.slice(1).map((caja, i) => caja.top - cajas[i].bottom);
          return { fila: getComputedStyle(el).rowGap, bloques: cajas.length, minima: Math.min(...huecos) };
        });
        expect(separacion.fila, `${nombre}: separación vertical entre bloques en escritorio`).toBe('16px');
        expect(separacion.bloques, `${nombre}: bloques visibles en escritorio`).toBeGreaterThan(1);
        expect(separacion.minima, `${nombre}: los bloques no salen pegados en escritorio`).toBeGreaterThanOrEqual(16);
      }
      await page.screenshot({ path: info.outputPath(`inicio-libro-${nombre}-${ancho}-${tema}.png`), animations: 'disabled', fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  if ((await page.locator('html').getAttribute('data-theme')) === 'dark') await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
}

async function insertarPeriodo(libroId: string, mes: string, usuarioId: string, aprobado: boolean) {
  await conBd((bd) => bd`
    insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${libroId}, ${mes}, 'ok', ${usuarioId}, 'persona', 'app',
      ${aprobado ? usuarioId : null}, ${aprobado ? 'Titular Ejemplo' : null}, ${aprobado ? new Date() : null})
    on conflict (libro_id, mes) do nothing`);
}

test('389 · Criterio 1 · solo deja elegir una fecha anterior y un saldo vacío no es cero', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await page.goto(`/configuracion/inicio-libro?libro=${negocio.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Inicio del libro', exact: true })).toBeVisible();
  await expect(page.getByText('16/09/2026').first()).toBeVisible();
  await page.getByRole('button', { name: 'Cambiar fecha de inicio' }).click();
  const fecha = page.locator('#nueva-fecha');
  await expect(fecha).toHaveAttribute('max', '2026-09-15');
  await expect(page.getByText('Fecha actual de inicio: 16/09/2026. Podés elegir hasta el 15/09/2026.')).toBeVisible();
  await expect(page.getByText('Te conviene el primer día de un mes: así el primer cierre es un mes entero.')).toBeVisible();
  await fecha.fill('2026-09-16');
  await page.getByRole('button', { name: 'Seguir: saldos' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('tiene que ser anterior al inicio actual (16/09/2026)');
  await expect(page.getByRole('heading', { name: 'Paso 1 · Elegí la nueva fecha' })).toBeVisible();
  await fecha.fill('2026-09-01');
  await expect(page.getByText('La nueva fecha es el 01/09/2026 y se suman los días del 01/09/2026 al 15/09/2026.')).toBeVisible();
  await page.getByRole('button', { name: 'Seguir: saldos' }).click();
  await expect(page.getByLabel('Efectivo en poder (caja)', { exact: true })).toHaveValue('');
  await expect(page.getByText('Completá todos los saldos (y la cotización, si hay dólares) para ver la estimación.')).toBeVisible();
  await expect(page.locator('.inicio-total')).toHaveCount(0);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('Efectivo en poder (caja): completá el saldo. Si no había nada, escribí 0.');
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeVisible();
  await cargarEjemplo(page);
  await page.getByLabel('Mercaderías e insumos (stock recontado)').fill('');
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('Mercaderías e insumos: completá el stock recontado o elegí «Cargar después».');
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeVisible();
});

test('389 · Criterio 2 · antes de confirmar se ven saldo viejo y nuevo por cuenta e Inversión: antes → después con fecha', async ({ page }) => {
  const negocio = await prepararNegocio(page, { conMisFinanzas: true });
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  const fila = (codigo: string) => page.locator('tr').filter({ has: page.locator('.cuenta-codigo', { hasText: codigo }) });
  await expect(fila('1.1.01.01')).toContainText('$ 80.000,00');
  await expect(fila('1.1.01.01')).toContainText('$ 30.000,00');
  await expect(fila('1.1.01.03')).toContainText('$ 200.000,00');
  await expect(fila('1.1.01.03')).toContainText('$ 260.000,00');
  await expect(fila(negocio.usdCodigo)).toContainText('$ 104.000,00');
  await expect(fila(negocio.usdCodigo)).toContainText('$ 102.000,00');
  await expect(fila(negocio.usdCodigo)).toContainText('USD 100,00 → USD 100,00');
  await expect(fila('2.1.01.01')).toContainText('$ 60.000,00');
  await expect(page.getByRole('heading', { name: 'Inversión: antes → después' })).toBeVisible();
  await expect(page.locator('.inicio-inversion')).toContainText('$ 414.000,00 → $ 367.000,00');
  await expect(page.getByText(`El ajuste se registra el ${fechaAr(hoyIso())}.`)).toBeVisible();
  await expect(page.getByText(/Mis finanzas tiene cerrado/)).toHaveCount(0);
});

test('389 · Criterio 3 · las confirmaciones arrancan destildadas (condición fiscal y confirmación final)', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await irASaldos(page, negocio);
  await expect(page.getByText('Si el 01/09/2026 no era la misma, cargá la condición anterior: puede cambiar cómo se valúa el stock.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cargar la condición anterior' })).toBeVisible();
  const fiscal = page.locator('#confirmo-fiscal');
  await expect(fiscal).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Seguir: vista previa' })).toBeDisabled();
  await expect(page.getByText('Tildá la confirmación de la condición fiscal para poder seguir.')).toBeVisible();
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await expect(page.getByRole('button', { name: 'Seguir: vista previa' })).toBeEnabled();
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  const final = page.locator('#confirmo-cambio');
  await expect(page.getByText('Monotributo (categoría D) pasa a regir desde el 01/09/2026, como confirmaste.')).toBeVisible();
  await expect(final).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Confirmar cambio' })).toBeDisabled();
  await final.check();
  await expect(page.getByRole('button', { name: 'Confirmar cambio' })).toBeEnabled();
});

test('389 · Criterio 4 · dólares con última BNA vendedor anterior al día nuevo, recálculo en vivo y sin cotización no se confirma', async ({ page }) => {
  const negocio = await prepararNegocio(page, { conCotizacionNueva: false });
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Falta la cotización BNA vendedor' })).toContainText('sin ella no se puede confirmar.');
  await expect(page.getByRole('button', { name: 'Seguir: vista previa' })).toBeDisabled();
  await expect(page.getByText('Cargá la cotización BNA vendedor para poder seguir.')).toBeVisible();
  await expect(page.locator('.inicio-total')).toHaveCount(0);
  await expect(page.getByText('Completá todos los saldos (y la cotización, si hay dólares) para ver la estimación.')).toBeVisible();
  await page.getByLabel('Cotización manual del 31/08/2026').fill('1020,00');
  await page.getByRole('button', { name: 'Guardar cotización' }).click();
  await expect(page.getByText(/Cotización disponible: \$\s+1\.020,00 del 31\/08\/2026 \(manual\)\./)).toBeVisible();
  await expect(page.getByText(/USD 100,00 × \$\s+1\.020,00 .* = \$\s+102\.000,00/)).toBeVisible();
  await expect(page.locator('.inicio-total')).toHaveCount(3);
  await page.getByLabel('Dólares en efectivo', { exact: true }).fill('200,00');
  await expect(page.getByText(/USD 200,00 × \$\s+1\.020,00 .* = \$\s+204\.000,00/)).toBeVisible();
  await page.getByLabel('Dólares en efectivo', { exact: true }).fill('100,00');
  await expect(page.getByRole('button', { name: 'Seguir: vista previa' })).toBeEnabled();
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  const fila = page.locator('tr').filter({ has: page.locator('.cuenta-codigo', { hasText: negocio.usdCodigo }) });
  await expect(fila).toContainText('USD 100,00 → USD 100,00');
  await expect(fila).toContainText('$ 104.000,00');
  await expect(fila).toContainText('$ 102.000,00');
});

test('389 · Criterio 5 · quien no es dueño no ve la entrada ni entra por la dirección; control negativo de la guarda', async ({ page, browser }) => {
  const profesional = await cuentaInventada('Beto Ejemplo');
  const negocio = await prepararNegocio(page, { profesionalEmail: profesional.email });
  const permitida = await page.request.get(`/configuracion/inicio-libro?libro=${negocio.libro_id}`, { maxRedirects: 0 });
  expect(permitida.status(), 'El dueño sí entra a la dirección del libro.').toBe(200);
  const menuDueno = page.getByRole('navigation', { name: 'Menú del negocio' });
  await page.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-09`);
  const enlaceDueno = menuDueno.getByRole('link', { name: 'Inicio del libro', exact: true });
  await expect(enlaceDueno).toBeVisible();
  await expect(enlaceDueno).toHaveAttribute('href', `/configuracion/inicio-libro?libro=${negocio.libro_id}`);
  await enlaceDueno.click();
  await expect(page.getByRole('heading', { name: 'Inicio del libro', exact: true })).toBeVisible();

  const contexto = await browser.newContext({ baseURL: BASE });
  try {
    const pagina = await contexto.newPage();
    await entrarConUsuario(pagina, profesional);
    const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(pagina) };
    const invitaciones = await pagina.request.get('/api/v1/invitaciones', { headers: cabecera });
    expect(invitaciones.status()).toBe(200);
    const [invitacion] = await invitaciones.json() as { id: string; sujeto_id: string }[];
    expect(invitacion.sujeto_id).toBe(negocio.sujeto_id);
    const aceptada = await pagina.request.post('/api/v1/invitaciones', {
      headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: invitacion.id },
    });
    expect(aceptada.status()).toBe(201);

    await pagina.goto(`/?sujeto=${encodeURIComponent(negocio.sujeto_id)}&mes=2026-09`);
    const menu = pagina.getByRole('navigation', { name: 'Menú del negocio' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Inicio del libro', exact: true })).toHaveCount(0);
    await expect(menu.getByText('Inicio del libro', { exact: true })).toHaveCount(0);
    await pagina.goto(`/configuracion/inicio-libro?libro=${negocio.libro_id}`);
    await expect(pagina).not.toHaveURL(/\/configuracion\/inicio-libro/);
    await expect(pagina).toHaveURL(new RegExp(`\\?sujeto=${negocio.sujeto_id}`));
    await expect(pagina.getByRole('heading', { name: 'Inicio del libro', exact: true })).toHaveCount(0);
    await expect(pagina.getByText('Fecha de inicio actual')).toHaveCount(0);
  } finally {
    await contexto.close();
  }
});

test('389 · Criterio 6 · reintentar no duplica y un rechazo de la base se muestra con su motivo sin cambiar el libro', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  const pedidos: PedidoConfirmar[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'POST') return;
    const pedido = leerPedidoConfirmar(req.postData());
    if (pedido) pedidos.push(pedido);
  });
  const usuarioId = await conBd(async (bd) => (await bd<{ id: string }[]>`select id from auth.users where email = ${negocio.usuario.email}`)[0].id);
  const contar = () => conBd(async (bd) => (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${negocio.libro_id}`)[0].n);
  const fechaLibro = () => conBd(async (bd) => (await bd<{ f: string }[]>`select fecha_arranque::text as f from public.libros where id = ${negocio.libro_id}`)[0].f);
  const asientosAntes = await contar();

  await insertarPeriodo(negocio.libro_id, '2026-09-01', usuarioId, false);
  await page.locator('#confirmo-cambio').check();
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('No se puede cambiar la fecha de inicio: este libro ya tiene meses cerrados o listos para cerrar.');
  await expect(page.getByRole('heading', { name: 'Antes de confirmar' })).toBeVisible();
  expect(await fechaLibro()).toBe('2026-09-16');
  expect(await contar()).toBe(asientosAntes);
  await expect.poll(() => pedidos.length).toBeGreaterThan(0);
  const { clave, datos } = pedidos[0];

  await conBd((bd) => bd`delete from public.periodos where libro_id = ${negocio.libro_id} and mes = '2026-09-01'`);
  let cortar = true;
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (cortar && req.method() === 'POST' && leerPedidoConfirmar(req.postData())) {
      cortar = false;
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('Se cortó la conexión al confirmar: no sabemos si el cambio quedó guardado. Probá de nuevo; se reintenta con el mismo pedido y no se duplica.');
  await expect(page.getByRole('button', { name: 'Confirmar cambio' })).toBeEnabled();
  await expect.poll(() => pedidos.length).toBeGreaterThan(1);
  expect(pedidos.at(-1)!.clave, 'Al reintentar después de un corte se conserva la misma clave.').toBe(clave);
  expect(pedidos.at(-1)!.datos, 'Al reintentar después de un corte se conservan los mismos datos.').toEqual(datos);
  expect(await fechaLibro()).toBe('2026-09-16');
  expect(await contar()).toBe(asientosAntes);
  await page.unroute('**/*');

  const repetido = await page.request.post('/app/operaciones/adelantar_fecha_arranque', {
    headers: { Authorization: 'Bearer ' + negocio.token, 'Idempotency-Key': clave }, data: datos,
  });
  expect(repetido.status(), await repetido.text()).toBe(200);
  const asientosTrasApi = await contar();
  expect(asientosTrasApi).toBeGreaterThan(asientosAntes);
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.getByRole('heading', { name: 'Listo: la fecha de inicio cambió' })).toBeVisible();
  expect(await contar(), 'El mismo pedido repetido con la misma clave no duplica asientos.').toBe(asientosTrasApi);
  expect(await fechaLibro()).toBe('2026-09-01');
});

test('389 · Criterio 6b · si se corta la respuesta después de aplicar el cambio, el reintento muestra Listo sin duplicar', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await page.locator('#confirmo-cambio').check();
  let clave = '';
  let cortar = true;
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (cortar && req.method() === 'POST') {
      const pedido = leerPedidoConfirmar(req.postData());
      if (pedido) {
        cortar = false; clave = pedido.clave;
        await route.fetch();
        await route.abort('connectionreset');
        return;
      }
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('no sabemos si el cambio quedó guardado');
  await expect(page.getByRole('button', { name: 'Confirmar cambio' })).toBeEnabled();
  expect(clave).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  const estado = () => conBd(async (bd) => (await bd<{ fecha: string; reemplazos: number; asientos: number }[]>`
    select l.fecha_arranque::text as fecha,
      (select count(*)::int from finperz_privado.aperturas_reemplazadas r where r.libro_id = l.id) as reemplazos,
      (select count(*)::int from public.asientos a where a.libro_id = l.id) as asientos
    from public.libros l where l.id = ${negocio.libro_id}`)[0]);
  const trasCorte = await estado();
  expect(trasCorte.fecha, 'La base ya aplicó el cambio antes de cortar la respuesta.').toBe('2026-09-01');
  expect(trasCorte.reemplazos).toBe(1);
  await page.unroute('**/*');
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.getByRole('heading', { name: 'Listo: la fecha de inicio cambió' })).toBeVisible();
  expect(await estado()).toEqual(trasCorte);
});

test('389 · Criterio 6c · una clave inválida se rechaza con un error claro y no cambia el libro', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await page.locator('#confirmo-cambio').check();
  let cambiada = false;
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (!cambiada && req.method() === 'POST') {
      const parsed = JSON.parse(req.postData() ?? 'null') as unknown;
      if (Array.isArray(parsed) && parsed.length >= 2 && typeof parsed[1] === 'string') {
        cambiada = true;
        parsed[1] = 'no-es-una-clave-valida';
        await route.continue({ postData: JSON.stringify(parsed) });
        return;
      }
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.locator('.error[role="alert"]')).toContainText('La clave del pedido no es válida. Recargá la página y probá de nuevo.');
  await expect(page.getByRole('button', { name: 'Confirmar cambio' })).toBeEnabled();
  const fecha = await conBd(async (bd) => (await bd<{ f: string }[]>`select fecha_arranque::text as f from public.libros where id = ${negocio.libro_id}`)[0].f);
  expect(fecha).toBe('2026-09-16');
});

test('389 · Criterio 7 · 10 estados y variante a 1280, 375 y 320 px, claro y oscuro, con teclado', async ({ page, browser }, info) => {
  const negocio = await prepararNegocio(page, { conMisFinanzas: true });
  await page.goto(`/configuracion/inicio-libro?libro=${negocio.libro_id}`);
  await expect(page.getByRole('heading', { name: 'Inicio del libro', exact: true })).toBeVisible();
  await capturar(page, info, '1-entrada');
  const botonEntrada = page.getByRole('button', { name: 'Cambiar fecha de inicio' });
  await botonEntrada.focus();
  await expect(botonEntrada).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Paso 1 · Elegí la nueva fecha' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paso 1 · Elegí la nueva fecha' })).toBeFocused();
  await capturar(page, info, '2-fecha');
  await page.locator('#nueva-fecha').fill('2026-09-01');
  const seguirSaldos = page.getByRole('button', { name: 'Seguir: saldos' });
  await seguirSaldos.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paso 2 · Saldos y condición fiscal' })).toBeFocused();
  await cargarEjemplo(page);
  const fiscal = page.locator('#confirmo-fiscal');
  await fiscal.focus();
  await page.keyboard.press('Space');
  await expect(fiscal).toBeChecked();
  await capturar(page, info, '3-saldos-recontado');
  const seguirPreview = page.getByRole('button', { name: 'Seguir: vista previa' });
  await seguirPreview.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  await capturar(page, info, '5-vista-previa-recontado');

  const personal = await conBd(async (bd) => (await bd<{ libro_id: string; usuario_id: string }[]>`
    select l.id as libro_id, u.id as usuario_id from public.libros l
    join public.sujetos s on s.id = l.sujeto_id join auth.users u on u.id = s.titular_id
    where u.email = ${negocio.usuario.email} and l.plan = 'personal' limit 1`)[0]);
  const hoy = hoyIso();
  await insertarPeriodo(personal.libro_id, `${hoy.slice(0, 7)}-01`, personal.usuario_id, true);
  await page.getByRole('button', { name: 'Volver a saldos' }).click();
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.getByText(`Mis finanzas tiene cerrado ${nombreMes(hoy.slice(0, 7))}. Ese mes queda como está y el ajuste se registra el ${fechaAr(mesSiguiente(hoy))}.`)).toBeVisible();
  await expect(page.locator('.inicio-finanzas').getByText(`El ajuste se registra el ${fechaAr(mesSiguiente(hoy))}.`)).toBeVisible();
  await capturar(page, info, '6-mes-personal-cerrado');

  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await expect(page.getByRole('heading', { name: 'Antes de confirmar' })).toBeVisible();
  await expect(page.getByText('Revisá estos avisos antes de registrar el cambio.')).toBeVisible();
  await capturar(page, info, '7-avisos');
  await page.getByRole('button', { name: 'Volver a la vista previa' }).click();
  await page.getByRole('button', { name: 'Volver a saldos' }).click();
  await page.getByRole('radio', { name: /^Cargar después/ }).check();
  await expect(page.getByText(/Al cargarlo después, el capital y la Inversión vuelven a subir por ese importe\./).first()).toBeVisible();
  await expect(page.getByLabel('Mercaderías e insumos (stock recontado)')).toHaveCount(0);
  await page.locator('#confirmo-fiscal').uncheck();
  await expect(page.locator('#confirmo-fiscal')).not.toBeChecked();
  await capturar(page, info, '4-stock-cargar-despues');
  await page.locator('#confirmo-fiscal').check();
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  await expect(page.locator('.inicio-inversion')).toContainText('$ 414.000,00 → $ 332.000,00');
  await expect(page.getByText('El stock queda pendiente en $ 0,00. Hasta cargarlo no se puede aprobar el cierre del primer mes. Al cargarlo después, el capital y la Inversión vuelven a subir por ese importe.').first()).toBeVisible();
  await capturar(page, info, '5b-vista-previa-cargar-despues');
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await expect(page.getByText('El stock quedará pendiente en $ 0,00. Hasta cargarlo no se puede aprobar el cierre del primer mes. Al cargarlo después, el capital y la Inversión vuelven a subir por ese importe.').first()).toBeVisible();
  const final = page.locator('#confirmo-cambio');
  await final.focus();
  await page.keyboard.press('Space');
  await expect(final).toBeChecked();
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.getByRole('heading', { name: 'Listo: la fecha de inicio cambió' })).toBeVisible();
  await expect(page.getByText(/Volvé a subir el mismo archivo de Fudo que ya usaste/)).toBeVisible();
  await expect(page.getByText(/Cargá el stock pendiente antes de cerrar el primer mes/)).toBeVisible();
  await expect(page.locator('.hecho-lista')).toContainText('$ 332.000,00');
  await capturar(page, info, '10-listo-cargar-despues');

  // Estado 8: bloqueo por mes listo para cerrar, con enlace a /cierre.
  const ctx8 = await browser.newContext({ baseURL: BASE });
  try {
    const p8 = await ctx8.newPage();
    const n8 = await prepararNegocio(p8);
    const u8 = await conBd(async (bd) => (await bd<{ id: string }[]>`select id from auth.users where email = ${n8.usuario.email}`)[0].id);
    await insertarPeriodo(n8.libro_id, '2026-09-01', u8, false);
    await p8.goto(`/configuracion/inicio-libro?libro=${n8.libro_id}`);
    await expect(p8.getByRole('heading', { name: 'No se puede cambiar la fecha de inicio' })).toBeVisible();
    await expect(p8.locator('.aviso.aviso--alerta')).toContainText('ya tiene meses cerrados o listos para cerrar.');
    const enlaceCierre = p8.getByRole('link', { name: 'Ir a Cierre del mes' });
    await expect(enlaceCierre).toHaveAttribute('href', `/cierre?libro=${n8.libro_id}`);
    await capturar(p8, info, '8-bloqueo-mes-cerrado');
    await conBd((bd) => bd`delete from public.periodos where libro_id = ${n8.libro_id} and mes = '2026-09-01'`);
    await p8.getByRole('link', { name: 'Volver a Inicio del libro' }).click();
    await expect(p8.getByRole('heading', { name: 'Inicio del libro', exact: true })).toBeVisible();
  } finally { await ctx8.close(); }

  // Estado 9: bloqueo por saldos si la inversión en Mis finanzas ya no coincidía.
  const ctx9 = await browser.newContext({ baseURL: BASE });
  try {
    const p9 = await ctx9.newPage();
    const n9 = await prepararNegocio(p9, { conMisFinanzas: true });
    const cuentasPersonales = await conBd(async (bd) => (await bd<{ libro_id: string; inversion: string; patrimonio: string; usuario_id: string }[]>`
      select l.id as libro_id, u.id as usuario_id,
        (select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
          where c.libro_id = l.id and c.negocio_id = ${n9.sujeto_id} and p.rol = 'inversion_negocios' limit 1) as inversion,
        (select c.id from public.cuentas c where c.libro_id = l.id and c.rol = 'patrimonio_inicial' limit 1) as patrimonio
      from public.libros l join public.sujetos s on s.id = l.sujeto_id join auth.users u on u.id = s.titular_id
      where u.email = ${n9.usuario.email} and l.plan = 'personal' limit 1`)[0]);
    await conBd((bd) => bd.begin(async (tx) => {
      const [asiento] = await tx<{ id: string }[]>`
        insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
        values (${cuentasPersonales.libro_id}, ${hoy}, 'manual', 'Descalce inventado', ${cuentasPersonales.usuario_id}, 'proceso', 'app')
        returning id`;
      await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
        values (${asiento.id}, 1, ${cuentasPersonales.patrimonio}, 100, 0, 'ARS'), (${asiento.id}, 2, ${cuentasPersonales.inversion}, 0, 100, 'ARS')`;
    }));
    await p9.goto(`/configuracion/inicio-libro?libro=${n9.libro_id}`);
    await expect(p9.getByRole('heading', { name: 'No se puede cambiar la fecha con estos saldos' })).toBeVisible();
    await expect(p9.locator('.aviso.aviso--alerta')).toContainText('ya no coincidía con este negocio');
    await expect(p9.getByRole('link', { name: 'Volver a Inicio del libro' })).toBeVisible();
    await capturar(p9, info, '9-bloqueo-saldos');
  } finally { await ctx9.close(); }
});

test('389 · Condición fiscal anterior al día nuevo no cambia y sin Mis finanzas se nombra solo el capital', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await conBd((bd) => bd`update public.condiciones_fiscales c set desde = '2025-01-01'::date
    from public.sujetos s where s.contribuyente_id = c.contribuyente_id and s.id = ${negocio.sujeto_id}`);
  await irASaldos(page, negocio);
  await expect(page.getByText('La historia fiscal cubre el 01/09/2026. No hace falta tildar ninguna casilla: podés seguir cuando quieras.')).toBeVisible();
  await expect(page.locator('#confirmo-fiscal')).toHaveCount(0);
  await expect(page.getByText(/Al cargarlo después, el capital vuelve a subir por ese importe\./).first()).toBeVisible();
  await expect(page.getByText(/el capital y la Inversión vuelven a subir/)).toHaveCount(0);
  await cargarEjemplo(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  await expect(page.getByText(/Tu condición fiscal rige desde/)).toHaveCount(0);
});

test('389 · Totales del paso 2 · estimación en vivo con dólares y regularizadora coincide con la vista previa', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  const regularizadora = await conBd(async (bd) => (await bd<{ codigo: string }[]>`
    select codigo from public.cuentas
    where libro_id = ${negocio.libro_id} and tipo = 'activo' and naturaleza = 'acreedora'
      and imputable and activa and rol is distinct from 'mercaderias' order by codigo limit 1`)[0]);
  expect(regularizadora, 'El plan tiene una cuenta regularizadora activa.').toBeTruthy();
  await irASaldos(page, negocio);
  const totales = page.locator('.inicio-totales');
  await expect(page.locator('.inicio-total')).toHaveCount(0);
  await cargarEjemplo(page);
  await expect(totales).toContainText('$ 427.000,00');
  await page.getByRole('button', { name: 'Sumar otra cuenta' }).click();
  await expect(totales).toContainText('$ 427.000,00');
  await expect(page.getByText('Completá todos los saldos (y la cotización, si hay dólares) para ver la estimación.')).toHaveCount(0);
  await page.locator('#extra-cta-1').selectOption({ value: regularizadora.codigo });
  await page.locator('#extra-imp-1').fill('10.000,00');
  await expect(page.locator('#extra-cta-1 option[value="2.1.01.01"]'), 'No repite en otra fila una cuenta ya elegida.').toHaveCount(0);
  await expect(totales).toContainText('Lo que tenés');
  await expect(totales).toContainText('$ 417.000,00');
  await expect(totales).toContainText('Lo que debés');
  await expect(totales).toContainText('$ 60.000,00');
  await expect(totales).toContainText('Capital resultante');
  await expect(totales).toContainText('$ 357.000,00');
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  const filaCapital = page.locator('tr').filter({ has: page.locator('.cuenta-codigo', { hasText: '3.1.01' }) });
  await expect(filaCapital).toContainText('$ 357.000,00');
});

test('389 · Listo · importes y fecha salen de la respuesta y no de la vista previa', async ({ page }) => {
  const negocio = await prepararNegocio(page, { conMisFinanzas: true });
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.locator('.inicio-inversion')).toContainText('$ 414.000,00 → $ 367.000,00');
  await negocio.operar('registrar_cotizacion', { sujeto_id: negocio.sujeto_id, fecha: '2026-08-31', tipo: 'BNA vendedor', origen: 'manual', valor: '2000' });
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await page.locator('#confirmo-cambio').check();
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page.getByRole('heading', { name: 'Listo: la fecha de inicio cambió' })).toBeVisible();
  const lineas = await conBd(async (bd) => (await bd<{ lineas: { codigo: string; debe_centavos?: string; haber_centavos?: string }[] }[]>`
    select lineas from public.aperturas where libro_id = ${negocio.libro_id}`)[0].lineas);
  const lineaUsd = lineas.find((l) => l.codigo === negocio.usdCodigo)!;
  expect(lineaUsd.haber_centavos ?? lineaUsd.debe_centavos).toBe('20000000');
  const ajuste = await conBd(async (bd) => (await bd<{ fecha: string }[]>`
    select a.fecha::text as fecha from public.asientos a
    join public.libros l on l.id = a.libro_id and l.plan = 'personal'
    join public.sujetos s on s.id = l.sujeto_id join auth.users u on u.id = s.titular_id
    where u.email = ${negocio.usuario.email} and a.motivo like 'Ajuste de inversión por cambio de fecha de inicio%'
    order by a.numero desc, a.fecha desc limit 1`)[0]);
  const hecho = page.locator('.hecho-lista');
  await expect(hecho).toContainText('$ 200.000,00');
  await expect(hecho).not.toContainText('$ 102.000,00');
  await expect(hecho).toContainText('$ 465.000,00');
  await expect(hecho).toContainText(`con fecha de ajuste ${fechaAr(ajuste.fecha)}.`);
});

test('389 · Clave de confirmación · conserva la misma si no cambian los datos y la renueva si cambian', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  const claves: string[] = [];
  await page.route('**/*', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const pedido = leerPedidoConfirmar(req.postData());
      if (pedido) { claves.push(pedido.clave); await route.abort('connectionreset'); return; }
    }
    await route.continue();
  });
  const intentar = async () => {
    await page.locator('#confirmo-cambio').check();
    await page.getByRole('button', { name: 'Confirmar cambio' }).click();
    await expect(page.locator('.error[role="alert"]')).toContainText('Se cortó la conexión al confirmar');
    await expect(page.getByRole('button', { name: 'Confirmar cambio' })).toBeEnabled();
  };
  await intentar();
  expect(claves).toHaveLength(1);
  await page.getByRole('button', { name: 'Volver a la vista previa' }).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await intentar();
  expect(claves).toHaveLength(2);
  expect(claves[1], 'Sin cambiar datos conserva la misma clave.').toBe(claves[0]);
  await page.getByRole('button', { name: 'Volver a la vista previa' }).click();
  await page.getByRole('button', { name: 'Volver a saldos' }).click();
  await page.getByLabel('Efectivo en poder (caja)', { exact: true }).fill('31.000,00');
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await intentar();
  expect(claves).toHaveLength(3);
  expect(claves[2], 'Si cambian los datos renueva la clave.').not.toBe(claves[0]);
  expect(claves[2]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
});

test('389 · Sesión vencida al confirmar · redirige a entrar y no muestra error de red', async ({ page }) => {
  const negocio = await prepararNegocio(page);
  await irASaldos(page, negocio);
  await cargarEjemplo(page);
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await page.locator('#confirmo-cambio').check();
  await page.context().clearCookies();
  await page.getByRole('button', { name: 'Confirmar cambio' }).click();
  await expect(page).toHaveURL(/\/entrar/);
  await expect(page.getByText(/no sabemos si el cambio quedó guardado/)).toHaveCount(0);
});

test('389 · Capital y resultados del reparto usan el código real de la cuenta y siguen el flujo', async ({ page }) => {
  const negocio = await prepararNegocio(page, { conResultados: true });
  await irASaldos(page, negocio);
  await expect(page.getByLabel('Capital (3.1.01)', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Resultados acumulados (3.2.01)', { exact: true })).toBeVisible();
  await cargarEjemplo(page);
  await page.getByLabel('Capital (3.1.01)', { exact: true }).fill('300.000,00');
  await page.getByLabel('Resultados acumulados (3.2.01)', { exact: true }).fill('67.000,00');
  await confirmarCondicion(page);
  await page.getByRole('button', { name: 'Seguir: vista previa' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 3 · Vista previa' })).toBeVisible();
  await page.getByRole('button', { name: 'Seguir: confirmar' }).click();
  await expect(page.getByRole('heading', { name: 'Antes de confirmar' })).toBeVisible();
  await expect(page.locator('section[aria-label="Lo que se va a registrar"]')).toContainText('El capital pasa de');
});
