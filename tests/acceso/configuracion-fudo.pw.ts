// #334 · Configuración de Fudo: nombre nuevo, dirección vieja, pendientes primero, guía por tipo de cuenta y aviso disponible.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, cuentaInventada, escanearQr, ingresar, tokenDePrueba, verificar } from './ayudas';

test.use({ locale: 'es-AR' });

type Cuenta = {
  id: string; padre_id: string | null; codigo: string; nombre: string; tipo: string; activa: boolean; imputable: boolean;
  moneda: string | null; rol: string | null; tipo_cuenta: string | null;
};
type Billetera = { id: string; nombre: string; cuenta_acreditar_id: string; cuenta_disponible_id: string };
type Libro = {
  libro_id: string; sujeto_id: string; headers: Record<string, string>; api: string; cuentas: Cuenta[];
  billeteras: Billetera[]; operar: (operacion: string, datos: object) => Promise<unknown>;
};

async function preparar(page: Page, opciones: { billeteras?: string[]; cobros?: string[]; delivery?: string[] } = {}): Promise<Libro> {
  await completarIngreso(page);
  const headers = { Authorization: 'Bearer ' + await tokenDePrueba(page) };
  const operar = async (operacion: string, datos: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + operacion, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: datos,
    });
    if (respuesta.status() !== 200) throw new Error(`${operacion}: ${respuesta.status()} ${await respuesta.text()}`);
    return respuesta.json();
  };
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: negocio.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Norte Ejemplo'], billeteras: opciones.billeteras ?? ['Mercado Pago'], tarjetas: [],
      cobros: opciones.cobros ?? ['efectivo', 'mercado_pago_qr', 'mercado_pago_point'], ecommerce: [],
      delivery: opciones.delivery ?? ['mercado_pago_delivery', 'pedidosya'],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: negocio.libro_id });
  await operar('guardar_stock_inicial', { libro_id: negocio.libro_id, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: negocio.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
  const api = `/api/v1/libros/${negocio.libro_id}`;
  const cuentas = await (await page.request.get(`${api}/cuentas`, { headers })).json() as Cuenta[];
  const billeteras = await (await page.request.get(`${api}/billeteras-mp`, { headers })).json() as Billetera[];
  return { ...negocio, headers, api, cuentas, billeteras, operar };
}

async function crearMedioPendiente(n: Libro, nombre: string, fechas: string[] = []) {
  return conPostgres((bd) => bd.begin(async (tx) => {
    const [medio] = await tx<{ id: string }[]>`
      insert into public.medios_pago (libro_id, nombre) values (${n.libro_id}, ${nombre}) returning id`;
    if (fechas.length === 0) return medio.id;
    const [caja] = await tx<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${n.libro_id} and rol = 'caja'`;
    const [dueno] = await tx<{ usuario_id: string }[]>`
      select usuario_id from public.membresias where sujeto_id = ${n.sujeto_id} and rol = 'dueño' limit 1`;
    const [imp] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${n.libro_id}, 'fudo_ventas', ${randomUUID().replaceAll('-', '').repeat(2)}, 'ventas-config-fudo.xlsx',
        ${caja.id}, ${fechas.length}, ${dueno.usuario_id}, 'persona', 'app') returning id`;
    for (const [i, fecha] of fechas.entries()) {
      await tx`
        insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id, medio_pago_id, fudo_tipo, fudo_propina, requiere_ia)
        values (${n.libro_id}, ${imp.id}, ${i + 2}, ${fecha}::date, ${`Venta Fudo · ${nombre} · #V-${i + 1}`},
          'entrada', 100000, ${caja.id}, null, ${medio.id}, 'venta', 0, false)`;
    }
    return medio.id;
  }));
}

const fotoAsientos = (libroId: string) => conPostgres((bd) => bd`
  select (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from public.asientos a where a.libro_id = ${libroId}) as asientos,
    (select md5(coalesce(string_agg(r::text, '|' order by r.id), ''))
      from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libroId}) as renglones`);

test('1 · dirección vieja redirige, menú conserva la clave y lo pendiente muestra ventas y días', async ({ page }) => {
  const n = await preparar(page);
  await page.goto(`/configuracion/medios-pago?libro=${n.libro_id}&mes=2026-11&extra=valor`);
  await expect(page).toHaveURL(new RegExp(`/configuracion/fudo\\?libro=${n.libro_id}&mes=2026-11&extra=valor`));
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ libro: n.libro_id, mes: '2026-11', extra: 'valor' });
  await expect(page.getByRole('heading', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'Menú del negocio' });
  await expect(menu.getByRole('link', { name: 'Configuración de Fudo', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('main')).not.toContainText('Medios de pago');
  await expect(page.locator('section[aria-labelledby="guia-destino"]')).not.toContainText('1.1.02');

  // Menú personalizado: conserva lo oculto y muestra el nombre nuevo del ítem fijo.
  const guardar = await page.request.put(`${n.api}/menu`, {
    headers: { ...n.headers, 'Idempotency-Key': randomUUID() }, data: { items_ocultos: ['ia'] },
  });
  expect(guardar.status()).toBe(200);
  await page.reload();
  await expect(menu.getByRole('link', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
  await expect(menu.getByText('Inteligencia artificial', { exact: true })).toHaveCount(0);

  // Dos ventas el 20 y una el 21, pendientes de asignar: 3 ventas y 2 días.
  await crearMedioPendiente(n, 'Efectivo mostrador', ['2026-11-20', '2026-11-20', '2026-11-21']);
  await page.reload();
  const alerta = page.locator('section[aria-label="Falta asignar medios de pago"]');
  await expect(alerta).toContainText('Falta asignar 1 medio: Efectivo mostrador.');
  await expect(alerta).toContainText('Frena 2 días y 3 ventas en la bandeja. Las ventas de esos días quedan esperando hasta que tenga destino y canal.');
  const form = page.locator('form[data-medio="Efectivo mostrador"]');
  await expect(form).toHaveAttribute('data-estado', 'pendiente');
  await expect(form).toContainText('Frena 3 ventas en 2 días');
  const caja = n.cuentas.find((c) => c.rol === 'caja')!;
  await form.getByLabel('Destino').selectOption(caja.id);
  await form.getByLabel('Canal').selectOption('salon');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(form).toHaveAttribute('data-estado', 'asignado');
  await expect(page.getByRole('status').filter({ hasText: 'Guardado: Efectivo mostrador.' })).toBeVisible();
  // Un guardado fallido posterior borra la confirmación anterior.
  const nuevo = page.locator('form').filter({ has: page.locator('#nuevo-nombre') });
  await nuevo.getByLabel('Nombre en el punto de venta').fill('   ');
  await nuevo.getByLabel('Destino').selectOption(caja.id);
  await nuevo.getByLabel('Canal').selectOption('salon');
  await nuevo.getByRole('button', { name: 'Agregar' }).click();
  await expect(nuevo.getByRole('alert')).toContainText('Escribí el nombre del medio de pago.');
  await expect(page.getByRole('status').filter({ hasText: 'Guardado:' })).toHaveCount(0);
  await expect(alerta).toHaveCount(0);
  const medios = await (await page.request.get(`${n.api}/medios-pago`, { headers: n.headers })).json() as {
    nombre: string; estado: string; ventas_pendientes: number; dias_pendientes: number;
  }[];
  expect(medios.find((m) => m.nombre === 'Efectivo mostrador')).toMatchObject({
    estado: 'asignado', ventas_pendientes: 3, dias_pendientes: 2,
  });
  const cierre = await (await page.request.get(`${n.api}/periodos/2026-11/pendientes`, { headers: n.headers })).json() as { faltantes: string[] };
  expect(cierre.faltantes).not.toContain('medios_pago_sin_asignar');

  // Al cambiar un medio asignado dice cuántas ventas sin confirmar van a pasar a la cuenta nueva; el foco vuelve.
  await form.getByRole('button', { name: 'Cambiar' }).click();
  await expect(form.getByLabel('Destino')).toBeFocused();
  await expect(form).toContainText('3 ventas pendientes pasan a la cuenta nueva.');
  await form.getByRole('button', { name: 'Cancelar' }).click();
  await expect(form.getByRole('button', { name: 'Cambiar' })).toBeFocused();

  // Sin ventas no muestra la línea de «Frena»; con una venta y un día usa singular; dos medios el mismo día cuentan 1 día.
  await crearMedioPendiente(n, 'Medio sin ventas');
  await crearMedioPendiente(n, 'Medio con una venta', ['2026-11-22']);
  await crearMedioPendiente(n, 'Medio con dos ventas', ['2026-11-22', '2026-11-22']);
  await page.reload();
  const sinVentas = page.locator('form[data-medio="Medio sin ventas"]');
  await expect(sinVentas).toContainText('Falta asignar');
  await expect(sinVentas).not.toContainText('Frena');
  const unaVenta = page.locator('form[data-medio="Medio con una venta"]');
  await expect(unaVenta).toContainText('Frena 1 venta en 1 día');
  await expect(page.locator('section[aria-label="Falta asignar medios de pago"]')).toContainText(
    'Frena 1 día y 3 ventas en la bandeja. Las ventas de ese día quedan esperando hasta que tengan destino y canal.',
  );
  await unaVenta.getByLabel('Destino').selectOption(caja.id);
  await unaVenta.getByLabel('Canal').selectOption('salon');
  await unaVenta.getByRole('button', { name: 'Guardar' }).click();
  await expect(unaVenta).toHaveAttribute('data-estado', 'asignado');
  await expect(page.getByRole('status').filter({ hasText: 'Guardado: Medio con una venta.' })).toBeVisible();
  await unaVenta.getByRole('button', { name: 'Cambiar' }).click();
  await expect(unaVenta).toContainText('1 venta pendiente pasa a la cuenta nueva.');
});

test('2 · guía por tipo de cuenta, aviso de disponible y cambiar destino no toca asientos confirmados', async ({ page }, info) => {
  const n = await preparar(page);
  const billetera = n.billeteras[0];
  expect(billetera, 'El negocio tiene una billetera de Mercado Pago.').toBeDefined();
  const disponible = n.cuentas.find((c) => c.id === billetera.cuenta_disponible_id)!;
  const acreditar = n.cuentas.find((c) => c.id === billetera.cuenta_acreditar_id)!;
  const alta = await page.request.post(`${n.api}/cuentas/alta`, {
    headers: { ...n.headers, 'Idempotency-Key': randomUUID() },
    data: { libro_id: n.libro_id, tipo_cuenta: 'bancos', nombre: 'Banco Guía Ejemplo', moneda: 'ARS' },
  });
  expect(alta.status()).toBe(201);
  const banco = await alta.json() as { id: string; codigo: string };
  const renombrar = await page.request.put(`/api/v1/cuentas/${banco.id}/nombre`, {
    headers: { ...n.headers, 'Idempotency-Key': randomUUID() }, data: { nombre: 'Banco Renombrado Ejemplo' },
  });
  expect(renombrar.status()).toBe(200);

  await crearMedioPendiente(n, 'Mercado Pago QR');
  await crearMedioPendiente(n, 'Transferencia');
  await page.goto(`/configuracion/fudo?libro=${n.libro_id}`);
  const guia = page.locator('section[aria-labelledby="guia-destino"]');
  await expect(guia).toContainText(banco.codigo);
  await expect(guia).toContainText('Banco Renombrado Ejemplo');
  await expect(guia).not.toContainText('1.1.02');
  await expect(guia).toContainText('Si la transferencia entra a la billetera, va a su cuenta disponible.');
  await expect(guia).toContainText('No es venta ni cobro. Se registra al costo: sube Publicidad y promociones y baja Costo de mercadería vendida.');
  const billeteraLi = guia.locator('li').filter({ hasText: 'Billetera o tarjeta' });
  await expect(billeteraLi).toContainText(acreditar.codigo);
  await expect(billeteraLi).not.toContainText('PedidosYa');

  const formQr = page.locator('form[data-medio="Mercado Pago QR"]');
  await formQr.getByLabel('Destino').selectOption(disponible.id);
  await expect(formQr.getByRole('alert')).toContainText('Vas a ver como disponible plata que todavía no se acreditó, y no se podrá controlar contra Mercado Pago.');
  await expect(formQr.getByRole('alert')).toContainText(acreditar.codigo);
  await formQr.getByLabel('Destino').selectOption(acreditar.id);
  await expect(formQr.getByRole('alert')).toHaveCount(0);
  const formTransf = page.locator('form[data-medio="Transferencia"]');
  await formTransf.getByLabel('Destino').selectOption(banco.id);
  await expect(formTransf.getByRole('alert')).toHaveCount(0);
  await formTransf.getByLabel('Destino').selectOption(disponible.id);
  await expect(formTransf.getByRole('alert')).toHaveCount(0);
  await formTransf.getByLabel('Destino').selectOption(banco.id);

  const cajaAdmin = n.cuentas.find((c) => c.rol === 'caja_admin')!;
  const ventas = n.cuentas.find((c) => c.codigo === '4.1.01')!;
  await n.operar('registrar_asiento', {
    libro_id: n.libro_id, fecha: '2026-11-05', tipo: 'manual', motivo: 'Asiento inventado para configuración',
    renglones: [{ cuenta_id: cajaAdmin.id, debe: '10000' }, { cuenta_id: ventas.id, haber: '10000' }],
  });
  const antes = await fotoAsientos(n.libro_id);

  // Guardar en la cuenta disponible: avisa y deja guardar.
  await formQr.getByLabel('Destino').selectOption(disponible.id);
  await formQr.getByLabel('Canal').selectOption('salon');
  await formQr.getByRole('button', { name: 'Guardar' }).click();
  await expect(formQr).toHaveAttribute('data-estado', 'asignado');
  await expect(formQr.getByRole('alert')).toContainText('Vas a ver como disponible');
  expect(await fotoAsientos(n.libro_id)).toEqual(antes);

  // Cambiar el destino desde el medio ya asignado no toca asientos confirmados.
  await formQr.getByRole('button', { name: 'Cambiar' }).click();
  await formQr.getByLabel('Destino').selectOption(acreditar.id);
  await formQr.getByLabel('Canal').selectOption('salon');
  await formQr.getByRole('button', { name: 'Guardar' }).click();
  await expect(formQr.getByRole('alert')).toHaveCount(0);
  expect(await fotoAsientos(n.libro_id)).toEqual(antes);

  // Guardar la transferencia al banco y sumar un pendiente con ventas reales de prueba para la foto.
  await formTransf.getByLabel('Canal').selectOption('salon');
  await formTransf.getByRole('button', { name: 'Guardar' }).click();
  await expect(formTransf).toHaveAttribute('data-estado', 'asignado');
  await expect(page.getByRole('button', { name: 'Guardando…' })).toHaveCount(0);
  await crearMedioPendiente(n, 'Efectivo mostrador', ['2026-11-20', '2026-11-20', '2026-11-21']);
  await page.goto(`/configuracion/fudo?libro=${n.libro_id}`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
  await expect(page.locator('form[data-medio="Efectivo mostrador"]')).toContainText('Frena 3 ventas en 2 días');
  await expect(page.locator('form[data-medio="Mercado Pago QR"]')).toHaveAttribute('data-estado', 'asignado');

  // Capturas para revisión: escritorio y celular, claro y oscuro, con la pantalla quieta.
  for (const [ancho, alto, nombre] of [[1280, 900, 'escritorio'], [375, 812, 'celular']] as const) {
    await page.setViewportSize({ width: ancho, height: alto });
    await expect(page.getByRole('heading', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
    for (const tema of ['claro', 'oscuro'] as const) {
      const boton = page.getByRole('button', { name: `Cambiar a modo ${tema}` });
      if (await boton.count()) {
        await boton.click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', tema === 'oscuro' ? 'dark' : 'light');
      }
      await expect(page.locator('main')).not.toContainText('Cargando');
      await expect(page.getByRole('heading', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
      await expect(page.locator('form[data-medio="Efectivo mostrador"]')).toContainText('Frena 3 ventas en 2 días');
      await expect(page.getByRole('button', { name: 'Guardando…' })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`config-fudo-${nombre}-${tema}.png`), animations: 'disabled', fullPage: true });
    }
  }
});

test('3 · sin permiso para asignar no hay botones y el servidor rechaza', async ({ page, browser }) => {
  const n = await preparar(page);
  const lector = await cuentaInventada('Lectora Ejemplo');
  const [{ id: lectorId }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from auth.users where email = ${lector.email}`);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lectorId}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${n.sujeto_id}, ${lectorId}, 'lectura', array['ver'])`;
  });
  const contexto = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const pagina = await contexto.newPage();
    await pagina.goto('/entrar');
    await ingresar(pagina, lector.email, lector.contrasena);
    const generador = await escanearQr(pagina);
    await verificar(pagina, generador, '/');
    await pagina.goto(`/configuracion/fudo?libro=${n.libro_id}`);
    await expect(pagina.getByRole('heading', { name: 'Configuración de Fudo', exact: true })).toBeVisible();
    await expect(pagina.getByText(/solo lectura/i)).toBeVisible();
    await expect(pagina.getByText('Todavía no hay medios de pago cargados.', { exact: true })).toBeVisible();
    await expect(pagina.getByText(/agregá el primero abajo/i)).toHaveCount(0);
    await expect(pagina.locator('main select')).toHaveCount(0);

    await crearMedioPendiente(n, 'Efectivo mostrador', ['2026-11-20']);
    await pagina.reload();
    await expect(pagina.getByText(/Falta asignar destino y canal\./).first()).toBeVisible();
    await expect(pagina.locator('main select')).toHaveCount(0);
    for (const boton of ['Guardar', 'Cambiar', 'Agregar']) {
      await expect(pagina.getByRole('button', { name: boton, exact: true })).toHaveCount(0);
    }
    const caja = n.cuentas.find((c) => c.rol === 'caja')!;
    const rechazo = await pagina.request.put(`${n.api}/medios-pago`, {
      headers: { Authorization: 'Bearer ' + await tokenDePrueba(pagina), 'Idempotency-Key': randomUUID() },
      data: { nombre: 'Efectivo mostrador', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon' },
    });
    expect(rechazo.status()).toBe(403);
  } finally {
    await contexto.close();
  }
});

test('4 · la guía de billetera o tarjeta no usa cuentas de delivery como ejemplo', async ({ page }) => {
  const n = await preparar(page, { billeteras: [], cobros: ['efectivo'], delivery: ['pedidosya'] });
  await page.goto(`/configuracion/fudo?libro=${n.libro_id}`);
  const guia = page.locator('section[aria-labelledby="guia-destino"]');
  const billeteraLi = guia.locator('li').filter({ hasText: 'Billetera o tarjeta' });
  await expect(billeteraLi).toContainText('Nunca a la cuenta «disponible» de una billetera de Mercado Pago.');
  await expect(billeteraLi).not.toContainText('PedidosYa');
  await expect(billeteraLi).not.toContainText('Por ejemplo');
});

test('5 · Consumo interno cuenta su venta pendiente y no cambia los avisos de los demás pendientes', async ({ page }) => {
  const n = await preparar(page);
  await crearMedioPendiente(n, 'Consumo mostrador', ['2026-11-24']);
  await crearMedioPendiente(n, 'Tarjeta pendiente', ['2026-11-25', '2026-11-26']);
  await page.goto(`/configuracion/fudo?libro=${n.libro_id}`);
  const alerta = page.locator('section[aria-label="Falta asignar medios de pago"]');
  const consumo = page.locator('form[data-medio="Consumo mostrador"]');
  const tarjeta = page.locator('form[data-medio="Tarjeta pendiente"]');
  await expect(alerta).toContainText('Faltan asignar 2 medios');
  await expect(alerta).toContainText('Frena 3 días y 3 ventas en la bandeja.');
  await expect(tarjeta).toContainText('Frena 2 ventas en 2 días');

  await consumo.getByLabel('Destino').selectOption('consumo_interno');
  await consumo.getByLabel('Canal').selectOption('salon');
  await consumo.getByRole('button', { name: 'Guardar' }).click();
  await expect(consumo).toHaveAttribute('data-estado', 'asignado');
  await expect(alerta).toContainText('Falta asignar 1 medio: Tarjeta pendiente.');
  await expect(alerta).toContainText('Frena 2 días y 2 ventas en la bandeja. Las ventas de esos días quedan esperando hasta que tenga destino y canal.');
  await expect(tarjeta).toContainText('Frena 2 ventas en 2 días');

  await consumo.getByRole('button', { name: 'Cambiar' }).click();
  await expect(consumo).toContainText('1 venta pendiente pasa a la cuenta nueva.');
  const medios = await (await page.request.get(`${n.api}/medios-pago`, { headers: n.headers })).json() as {
    nombre: string; estado: string; ventas_pendientes: number; dias_pendientes: number; tipo_destino: string | null;
  }[];
  expect(medios.find((m) => m.nombre === 'Consumo mostrador')).toMatchObject({
    estado: 'asignado', tipo_destino: 'consumo_interno', ventas_pendientes: 1, dias_pendientes: 1,
  });
  expect(medios.find((m) => m.nombre === 'Tarjeta pendiente')).toMatchObject({
    estado: 'pendiente', ventas_pendientes: 2, dias_pendientes: 2,
  });
});

