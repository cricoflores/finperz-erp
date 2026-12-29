// #491 · Clientes y proveedores: alta, desactivar y reactivar. Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';
import { aceptarInvitacion, ordenar, pedir, plano, prepararNegocio, revisarPantalla } from './terceros-ayudas';

test.use({ locale: 'es-AR', viewport: { width: 1280, height: 900 } });

const saldo = (page: Page) => page.getByRole('region', { name: 'Saldo', exact: true });
const error = (page: Page) => page.locator('.terceros [role="alert"]');
const fichas = (libro: string) => conPostgres((bd) => bd<{ nombre: string; activa: boolean; cuenta_activa: boolean; codigo: string; habitual: string | null; cuit: string | null; contacto: string | null }[]>`
  select t.nombre, t.activa, c.activa as cuenta_activa, c.codigo, h.codigo as habitual, t.cuit, t.contacto from public.terceros t
  join public.cuentas c on c.id = t.cuenta_id left join public.cuentas h on h.id = t.cuenta_compra_habitual_id
  where t.libro_id = ${libro} order by t.nombre`);

/** El pedido llega y se guarda, pero la respuesta se pierde en el camino. */
async function perderRespuesta(page: Page, hacer: () => Promise<void>, donde = '**/nuevo?*') {
  await page.route(donde, async (ruta) => {
    if (ruta.request().method() !== 'POST') return ruta.continue();
    await ruta.fetch({ maxRedirects: 0 });
    await ruta.abort();
  });
  await hacer();
  await expect(error(page)).toHaveText('No pudimos guardar el cambio. Probá de nuevo.');
  await page.unroute(donde);
}

async function alineados(page: Page, a: string, b: string) {
  const [uno, dos] = await Promise.all([page.locator(a).boundingBox(), page.locator(b).boundingBox()]);
  expect(Math.abs(uno!.y - dos!.y), 'CUIT y el tercer campo van a la misma altura.').toBeLessThanOrEqual(1);
  expect(Math.abs(uno!.height - dos!.height)).toBeLessThanOrEqual(1);
}

test('491 · Alta de cliente: errores en línea, vista previa, una sola ficha y nombre repetido', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro } = await prepararNegocio(page);
  await page.goto(`/clientes?libro=${libro}`);
  await expect(page.getByRole('link', { name: 'Ver proveedores' })).toBeVisible();
  await revisarPantalla(page, '.terceros', 'estado-3-clientes-vacia', info);
  await expect(page.getByRole('link', { name: 'Nuevo cliente' })).toHaveAttribute('href', `/clientes/nuevo?libro=${libro}`);
  await page.getByRole('link', { name: 'Cargar el primer cliente' }).click();
  await expect(page).toHaveURL(`/clientes/nuevo?libro=${libro}`);
  await expect(page.getByRole('heading', { name: 'Nuevo cliente', level: 1 })).toBeVisible();

  const nombre = page.getByLabel('Nombre', { exact: true });
  const cuit = page.getByLabel('CUIT (opcional)');
  const guardar = page.getByRole('button', { name: 'Guardar cliente' });
  const previa = page.getByRole('region', { name: 'Su cuenta corriente se crea sola' });
  await expect(page.getByLabel('Contacto (opcional)')).toHaveAttribute('placeholder', 'Teléfono o email');
  await expect(page.getByLabel(/Qué le comprás/)).toHaveCount(0);
  expect(await plano(previa.locator('.terceros-cuenta'))).toBe('1.1.03.01 · Cuentas corrientes de clientesSubcuenta nueva: se crea al guardar');
  await expect(previa).toContainText('La cuenta madre queda solo como agrupadora y no recibe asientos.');
  await revisarPantalla(page, '.terceros', 'estado-4-alta-cliente', info);

  await nombre.fill('   ');
  await guardar.click();
  await expect(error(page)).toHaveText('Poné el nombre para guardar.');
  await expect(nombre).toBeFocused();
  await nombre.fill('Coworking Ejemplo');
  await expect(error(page)).toHaveCount(0);
  await expect(previa).toContainText('Subcuenta nueva: Coworking Ejemplo');

  await cuit.fill('30712345672');
  await expect(error(page)).toHaveText('El dígito verificador del CUIT no corresponde. Revisá los números.');
  await guardar.click();
  await expect(cuit).toBeFocused();
  await alineados(page, '#tercero-cuit', '#tercero-contacto');
  await revisarPantalla(page, '.terceros', 'estado-4-alta-cliente-cuit-invalido', info);
  await cuit.fill('307123456711');
  await guardar.click();
  await expect(error(page), 'Un CUIT de más de 11 dígitos avisa, no se recorta.').toHaveText('Sobra 1 dígito: el CUIT tiene 11 dígitos.');
  await expect(page).toHaveURL(`/clientes/nuevo?libro=${libro}`);
  expect(await fichas(libro)).toHaveLength(0);

  await cuit.fill('30712345671');
  await expect(cuit).toHaveValue('30-71234567-1');
  await page.getByLabel('Contacto (opcional)').fill('ana@example.com');
  await guardar.dblclick();
  await expect(page).toHaveURL(new RegExp(`/clientes/[0-9a-f-]{36}\\?libro=${libro}$`));
  await expect(page.getByRole('heading', { name: 'Coworking Ejemplo', level: 1 })).toBeVisible();
  await expect(page.locator('.terceros-cabecera')).toContainText('Contacto: ana@example.com');
  const [unica, ...otras] = await fichas(libro);
  expect(otras, 'Un doble clic deja una sola ficha.').toHaveLength(0);
  expect(unica).toMatchObject({ nombre: 'Coworking Ejemplo', cuit: '30712345671', contacto: 'ana@example.com', activa: true });
  expect(unica.codigo).toMatch(/^1\.1\.03\.01\./);

  await page.goto(`/plan-de-cuentas?libro=${libro}`);
  await page.getByRole('searchbox').fill('Coworking Ejemplo');
  await expect(page.getByRole('button', { name: /Coworking Ejemplo/ })).toHaveCount(1);

  await page.goto(`/clientes/nuevo?libro=${libro}`);
  await nombre.fill(' COWORKING ejemplo ');
  await cuit.fill('30712345671');
  await page.getByLabel('Contacto (opcional)').fill('Ana Ejemplo');
  await guardar.click();
  await expect(error(page)).toHaveText('Ya existe un cliente con ese nombre en este libro. Si está desactivado, reactivalo desde “Ver desactivados”.');
  await expect(nombre).toHaveValue(' COWORKING ejemplo ');
  await expect(cuit).toHaveValue('30-71234567-1');
  await expect(page.getByLabel('Contacto (opcional)')).toHaveValue('Ana Ejemplo');
  await revisarPantalla(page, '.terceros', 'estado-4-nombre-repetido', info);

  await nombre.fill('Academia Ejemplo');
  await perderRespuesta(page, () => guardar.click());
  await guardar.click();
  await expect(page.getByRole('heading', { name: 'Academia Ejemplo', level: 1 }), 'Reintentar lo mismo no da un falso «Ya existe».').toBeVisible();
  expect((await fichas(libro)).map((f) => f.nombre)).toEqual(['Academia Ejemplo', 'Coworking Ejemplo']);
});

test('491 · Alta de proveedor: solo egresos activos en pesos, con cuenta habitual y con «Elegir después»', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, c } = await prepararNegocio(page);
  await pedir(page, 'crear_cuenta_compra', { libro_id: libro, nombre: 'Café en grano', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' });
  const inactiva = await pedir(page, 'crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Gasto viejo inventado', moneda: 'ARS' }) as { id: string };
  await ordenar(page, 'desactivar_cuenta', { libro_id: libro, cuenta_id: inactiva.id });
  await pedir(page, 'crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Gasto en dólares inventado', moneda: 'USD' });

  await page.goto(`/proveedores?libro=${libro}`);
  await page.getByRole('link', { name: 'Cargar el primer proveedor' }).click();
  await expect(page).toHaveURL(`/proveedores/nuevo?libro=${libro}`);
  const nombre = page.getByLabel('Nombre', { exact: true });
  const habitual = page.getByLabel('Qué le comprás habitualmente (opcional)');
  const guardar = page.getByRole('button', { name: 'Guardar proveedor' });
  const previa = page.getByRole('region', { name: 'Su cuenta corriente se crea sola' });
  await expect(page.getByLabel(/Contacto/)).toHaveCount(0);
  await expect(habitual.locator('option').first()).toHaveText('Elegir después');
  await expect(habitual).toHaveValue('');
  const opciones = (await habitual.locator('option').allTextContents()).join('\n');
  expect(opciones).toContain('Café en grano');
  expect(opciones, 'Una cuenta desactivada no se ofrece.').not.toContain('Gasto viejo inventado');
  expect(opciones, 'Una cuenta en dólares no se ofrece.').not.toContain('Gasto en dólares inventado');
  const ofrecidas = await habitual.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean));
  const validas = await conPostgres((bd) => bd<{ id: string }[]>`select id::text from public.cuentas
    where libro_id = ${libro} and tipo = 'egreso' and moneda = 'ARS' and imputable and activa`);
  expect([...ofrecidas].sort(), 'Ni stock ni cuentas que agrupan: solo egresos activos en pesos.').toEqual(validas.map((v) => v.id).sort());
  await nombre.fill('Tostadero Ejemplo');
  expect(await plano(previa.locator('.terceros-cuenta'))).toBe('2.1.01.01 · ProveedoresSubcuenta nueva: Tostadero Ejemplo');
  await alineados(page, '#tercero-cuit', '#tercero-habitual');
  await habitual.selectOption(c['5.1.01']);
  const elegida = page.getByText('Elegiste: Costo de mercadería vendida (5.1.01)', { exact: true });
  await expect(elegida).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(elegida, 'A 390 px la cuenta elegida se lee entera.').toBeVisible();
  expect(await elegida.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await revisarPantalla(page, '.terceros', 'estado-9-alta-proveedor', info);
  await guardar.click();
  await expect(page.getByRole('heading', { name: 'Tostadero Ejemplo', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/proveedores/[0-9a-f-]{36}\\?libro=${libro}$`));
  await expect(page.locator('.terceros-cabecera')).toContainText('(5.1.01)');

  await page.getByRole('link', { name: '← Volver a proveedores' }).click();
  await expect(page.locator('.terceros-lista')).toContainText('Tostadero Ejemplo');
  await page.getByRole('link', { name: 'Nuevo proveedor' }).click();
  await nombre.fill('Limpieza Ejemplo');
  await perderRespuesta(page, () => guardar.click());
  await nombre.fill('Imprenta Ejemplo');
  await guardar.click();
  await expect(page.getByRole('heading', { name: 'Imprenta Ejemplo', level: 1 }), 'Otro nombre es otro pedido.').toBeVisible();
  const cargados = await fichas(libro);
  expect(cargados.map((f) => [f.nombre, f.habitual])).toEqual([['Imprenta Ejemplo', null], ['Limpieza Ejemplo', null], ['Tostadero Ejemplo', '5.1.01']]);
  for (const f of cargados) expect(f.codigo).toMatch(/^2\.1\.01\.01\./);
});

test('491 · Desactivar y reactivar: solo en cero, con confirmación, y la lista sin activos lo dice', async ({ page }, info) => {
  test.setTimeout(150_000);
  const { libro, c, alta, asiento, mover } = await prepararNegocio(page);
  const academia = await alta('cliente', 'Academia Ejemplo');
  const desactivar = page.getByRole('button', { name: 'Desactivar cliente' });
  const reactivar = page.getByRole('button', { name: 'Reactivar cliente' });
  const confirmar = page.getByRole('button', { name: 'Sí, desactivar' });

  await page.goto(`/clientes/${academia.id}?libro=${libro}`);
  await expect(desactivar).toBeVisible();
  await revisarPantalla(page, '.terceros', 'estado-13-al-dia', info);
  await desactivar.click();
  await expect(confirmar).toBeFocused();
  await expect(saldo(page)).toContainText('Con movimientos no se borra: se conserva la historia y la podés reactivar cuando quieras.');
  await revisarPantalla(page, '.terceros', 'estado-13-confirmar', info);
  await saldo(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(desactivar).toBeFocused();
  expect((await fichas(libro))[0].activa).toBe(true);

  // Alguien deja un pendiente en la Bandeja mientras la ficha está abierta.
  const { sub } = JSON.parse(Buffer.from((await tokenDePrueba(page)).split('.')[1], 'base64url').toString('utf8')) as { sub: string };
  await conPostgres((bd) => bd.begin(async (tx) => {
    const [imp] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'inventado.csv', ${c['1.1.01.01']}, 1, ${sub}, 'persona', 'app') returning id`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
      values (${libro}, ${imp.id}, 2, '2026-11-10', 'Cobro inventado', 'entrada', 1000, ${c['1.1.01.01']}, ${academia.cuenta_id})`;
  }));
  await desactivar.click();
  await confirmar.click();
  await expect(error(page)).toHaveText('Academia Ejemplo tiene propuestas pendientes en la bandeja. Resolvelas antes de desactivarlo.');
  await revisarPantalla(page, '.terceros', 'estado-13-con-pendientes', info);
  await conPostgres((bd) => bd`update public.propuestas set descartada = true where libro_id = ${libro}`);

  // El saldo deja de ser cero con la confirmación abierta: decide el motor.
  await asiento('2026-11-12', 'Clase inventada', academia.cuenta_id, c['4.1.01'], '100,00');
  await confirmar.click();
  await expect(error(page)).toHaveText('Academia Ejemplo tiene saldo distinto de cero. Dejalo en cero antes de desactivarlo.');
  await page.reload();
  await expect(saldo(page)).toContainText('Te debe');
  await expect(desactivar, 'Con saldo no se ofrece desactivar.').toHaveCount(0);
  await mover(academia.id, 'cobro', '2026-11-13', '20000');
  await page.reload();
  await expect(saldo(page)).toContainText('Saldo a favor');
  await expect(desactivar, 'Con saldo a favor tampoco se ofrece desactivar.').toHaveCount(0);
  await asiento('2026-11-14', 'Otra clase inventada', academia.cuenta_id, c['4.1.01'], '100,00');

  await page.reload();
  await desactivar.click();
  await confirmar.click();
  await expect(reactivar).toBeFocused();
  await expect(saldo(page).getByRole('note')).toHaveText('Este cliente está desactivado. Su historia sigue guardada.');
  await expect(page.locator('.terceros tbody tr'), 'La historia se conserva.').toHaveCount(3);
  expect((await fichas(libro))[0]).toMatchObject({ activa: false, cuenta_activa: false });
  await revisarPantalla(page, '.terceros', 'estado-13-desactivado', info);

  await page.getByRole('link', { name: '← Volver a clientes' }).click();
  await expect(page.getByRole('heading', { name: 'No hay clientes activos.' })).toBeVisible();
  await expect(page.getByText('Hay 1 cliente desactivado, con su historia guardada.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Cargar el primer cliente' }), 'Con desactivados no se invita a cargar «el primero».').toHaveCount(0);
  await revisarPantalla(page, '.terceros', 'clientes-solo-desactivados', info);
  await page.locator('.terceros-vacio').getByRole('button', { name: 'Ver desactivados (1)' }).click();
  const ocultar = page.getByRole('button', { name: 'Ocultar desactivados (1)' });
  await expect(ocultar).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Ver desactivados (1)' })).toHaveCount(0);
  const fila = page.getByRole('link', { name: /Academia Ejemplo/ });
  await expect(fila).toContainText('Desactivado');
  await revisarPantalla(page, '.terceros', 'clientes-solo-desactivados-abiertos', info);
  await ocultar.click();
  await expect(fila).toHaveCount(0);

  await page.goto(`/plan-de-cuentas?libro=${libro}`);
  await page.getByLabel('Ver desactivadas', { exact: true }).check();
  await page.getByRole('searchbox').fill('Academia Ejemplo');
  await expect(page.getByRole('button', { name: /Academia Ejemplo/ })).toContainText('Inactiva');

  await page.goto(`/clientes/${academia.id}?libro=${libro}`);
  await reactivar.click();
  await expect(desactivar).toBeFocused();
  expect((await fichas(libro))[0]).toMatchObject({ activa: true, cuenta_activa: true });
  await page.getByRole('link', { name: '← Volver a clientes' }).click();
  await expect(fila).toBeVisible();
  await expect(fila).not.toContainText('Desactivado');
});

test('491 · Profesional de solo lectura: sin botones, sin formulario y sin escritura', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const profesional = await cuentaInventada('Beto Ejemplo');
  const { sujeto, libro, alta } = await prepararNegocio(page, profesional.email);
  const activo = await alta('cliente', 'Academia Ejemplo');
  const inactivo = await alta('cliente', 'Kiosco Ejemplo');
  await ordenar(page, 'desactivar_tercero', { libro_id: libro, tercero_id: inactivo.id });
  const contexto = await browser.newContext({ locale: 'es-AR', viewport: { width: 1280, height: 900 } });
  try {
    const otra = await contexto.newPage();
    await entrarConUsuario(otra, profesional);
    await aceptarInvitacion(otra, sujeto);
    for (const [ruta, volver] of [['/clientes', 'clientes'], ['/proveedores', 'proveedores']]) {
      await otra.goto(`${ruta}/nuevo?libro=${libro}`);
      await expect(otra.locator('form #tercero-nombre'), 'Sin ser la persona dueña no hay formulario de alta.').toHaveCount(0);
      await expect(otra.getByText(`Solo la persona dueña del negocio puede cargar ${volver}. Vos podés consultarlos.`)).toBeVisible();
      if (volver === 'clientes') await revisarPantalla(otra, '.terceros-vacio', 'alta-solo-lectura', info);
      await otra.getByRole('link', { name: `Volver a ${volver}` }).click();
      await expect(otra).toHaveURL(`${ruta}?libro=${libro}`);
      await expect(otra.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(otra.getByRole('link', { name: /^(Nuevo|Cargar el primer)/ })).toHaveCount(0);
    }
    for (const { id } of [activo, inactivo]) {
      await otra.goto(`/clientes/${id}?libro=${libro}`);
      await expect(saldo(otra)).toBeVisible();
      await expect(otra.locator('.terceros').getByRole('button')).toHaveCount(0);
    }

    // El mismo pedido que manda la pantalla de la persona dueña, con la sesión del profesional.
    await page.goto(`/clientes/nuevo?libro=${libro}`);
    await page.getByLabel('Nombre', { exact: true }).fill('Prohibido Ejemplo');
    await page.route('**/nuevo?*', (ruta) => ruta.request().method() === 'POST' ? ruta.abort() : ruta.continue());
    const [pedido] = await Promise.all([
      page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/clientes/nuevo')),
      page.getByRole('button', { name: 'Guardar cliente' }).click(),
    ]);
    const { 'next-action': accion, 'content-type': tipo, 'next-router-state-tree': arbol } = pedido.headers();
    const respuesta = await otra.request.post(pedido.url(), {
      headers: { 'next-action': accion, 'content-type': tipo, 'next-router-state-tree': arbol, accept: 'text/x-component', origin: new URL(pedido.url()).origin },
      data: pedido.postData()!,
    });
    expect(await respuesta.text()).toContain('No tenés permiso para esta operación.');
    await expect(ordenar(otra, 'crear_tercero', { libro_id: libro, rol: 'cliente', nombre: 'Prohibido Ejemplo' })).rejects.toMatchObject({ code: '42501' });
    await expect(ordenar(otra, 'desactivar_tercero', { libro_id: libro, tercero_id: activo.id })).rejects.toMatchObject({ code: '42501' });
    await expect(ordenar(otra, 'reactivar_tercero', { libro_id: libro, tercero_id: inactivo.id })).rejects.toMatchObject({ code: '42501' });
    expect((await fichas(libro)).map((f) => [f.nombre, f.activa])).toEqual([['Academia Ejemplo', true], ['Kiosco Ejemplo', false]]);
  } finally {
    await contexto.close();
  }
});

test('491 · Cuenta general con saldo: avisa antes de guardar y el motor rechaza sin perder lo escrito', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { libro, c, asiento } = await prepararNegocio(page);
  await asiento('2026-11-02', 'Ventas a cuenta inventadas', c['1.1.03.01'], c['4.1.01'], '10000,00');
  await page.goto(`/clientes/nuevo?libro=${libro}`);
  const aviso = page.getByRole('note');
  expect(await plano(aviso.locator('p'))).toBe('Hay $ 10.000,00 en la cuenta general de clientes (1.1.03.01) sin repartir por persona. Ese monto no suma en «Te deben». Para cargar clientes, primero hay que repartirlo entre ellos.');
  await expect(aviso.getByRole('link', { name: 'Ver la cuenta en el Libro mayor' })).toHaveAttribute('href', `/mayor?libro=${libro}&cuenta=${c['1.1.03.01']}`);
  await page.getByLabel('Nombre', { exact: true }).fill('Coworking Ejemplo');
  await page.getByRole('button', { name: 'Guardar cliente' }).click();
  await expect(error(page)).toHaveText('No se guardó. Primero hay que repartir por persona el saldo de la cuenta general (1.1.03.01). Todavía no se puede hacer desde la app.');
  await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('Coworking Ejemplo');
  expect(await fichas(libro)).toHaveLength(0);
  await revisarPantalla(page, '.terceros', 'alta-cuenta-general-con-saldo', info);

  await asiento('2026-11-03', 'Compras a cuenta inventadas', c['5.1.01'], c['2.1.01.01'], '5000,00');
  await page.goto(`/proveedores/nuevo?libro=${libro}`);
  await page.getByLabel('Nombre', { exact: true }).fill('Tostadero Ejemplo');
  await page.getByRole('button', { name: 'Guardar proveedor' }).click();
  await expect(error(page)).toHaveText('No se guardó. Primero hay que repartir por persona el saldo de la cuenta general (2.1.01.01). Todavía no se puede hacer desde la app.');
  await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('Tostadero Ejemplo');
  expect(await fichas(libro)).toHaveLength(0);
  await revisarPantalla(page, '.terceros', 'alta-proveedor-cuenta-general-con-saldo', info);
});

test('491 · Base sin actualizar: el alta avisa y las acciones no tapan otros errores', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { libro } = await prepararNegocio(page);
  await conPostgres((bd) => bd`alter table public.terceros rename to terceros_ausente`);
  try {
    for (const ruta of ['/clientes', '/proveedores']) {
      await page.goto(`${ruta}/nuevo?libro=${libro}`);
      await expect(page.getByText('Clientes y proveedores todavía no está habilitado en esta base de pruebas: falta aplicar la actualización de la base de datos.')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Volver al Inicio' })).toBeVisible();
    }
    await revisarPantalla(page, '.terceros-vacio', 'alta-base-sin-actualizar', info);
  } finally {
    await conPostgres((bd) => bd`alter table public.terceros_ausente rename to terceros`);
  }

  await page.goto(`/clientes/nuevo?libro=${libro}`);
  await page.getByLabel('Nombre', { exact: true }).fill('Coworking Ejemplo');
  const guardar = page.getByRole('button', { name: 'Guardar cliente' });
  await conPostgres((bd) => bd`alter function finperz_privado.crear_tercero(jsonb) rename to crear_tercero_ausente`);
  try {
    const falta = 'Todavía falta actualizar la base de datos para guardar este cambio.';
    await guardar.click();
    await expect(error(page)).toHaveText(falta);
    for (const [codigo, mensaje] of [['22023', falta], ['FZ409', 'Falla inventada'], ['53300', 'No pudimos guardar el cambio. Probá de nuevo.'], ['42501', 'No tenés permiso para esta operación.']]) {
      await conPostgres((bd) => bd.unsafe(`create or replace function finperz_privado.crear_tercero(p_datos jsonb) returns jsonb language plpgsql as
        $$ begin raise sqlstate '${codigo}' using message = 'Falla inventada'; end $$;
        grant execute on function finperz_privado.crear_tercero(jsonb) to authenticated`));
      await guardar.click();
      await expect(error(page), codigo).toHaveText(mensaje);
    }
    await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('Coworking Ejemplo');
  } finally {
    await conPostgres((bd) => bd.unsafe(`drop function if exists finperz_privado.crear_tercero(jsonb);
      alter function finperz_privado.crear_tercero_ausente(jsonb) rename to crear_tercero`));
  }
  await guardar.click();
  await expect(page.getByRole('heading', { name: 'Coworking Ejemplo', level: 1 })).toBeVisible();
});

test('491 · Estado de la ficha: base sin actualizar y corte de red al desactivar y reactivar', async ({ page }, info) => {
  test.setTimeout(120_000);
  const { libro, alta } = await prepararNegocio(page);
  const { id } = await alta('cliente', 'Academia Ejemplo');
  const desactivar = page.getByRole('button', { name: 'Desactivar cliente' });
  const confirmar = page.getByRole('button', { name: 'Sí, desactivar' });
  const reactivar = page.getByRole('button', { name: 'Reactivar cliente' });
  const activa = async () => (await fichas(libro))[0].activa;
  await page.goto(`/clientes/${id}?libro=${libro}`);
  await desactivar.click();
  for (const [comando, boton, antes, despues] of [['desactivar_tercero', confirmar, true, reactivar], ['reactivar_tercero', reactivar, false, desactivar]] as const) {
    await conPostgres((bd) => bd.unsafe(`alter function finperz_privado.${comando}(jsonb) rename to ${comando}_ausente`));
    try {
      await boton.click();
      await expect(error(page), comando).toHaveText('Todavía falta actualizar la base de datos para guardar este cambio.');
      await revisarPantalla(page, '.terceros', `estado-13-${comando.split('_')[0]}-sin-actualizar`, info);
    } finally {
      await conPostgres((bd) => bd.unsafe(`alter function finperz_privado.${comando}_ausente(jsonb) rename to ${comando}`));
    }
    expect(await activa()).toBe(antes);

    // Sin red el pedido no llega: nada cambia y el botón sigue ahí.
    await page.route(`**/clientes/${id}?*`, (ruta) => ruta.request().method() === 'POST' ? ruta.abort() : ruta.continue());
    await boton.click();
    await expect(error(page), comando).toHaveText('No pudimos guardar el cambio. Probá de nuevo.');
    await page.unroute(`**/clientes/${id}?*`);
    expect(await activa()).toBe(antes);

    // El pedido llega y se pierde la respuesta: reintentar lo mismo termina bien.
    await perderRespuesta(page, () => boton.click(), `**/clientes/${id}?*`);
    expect(await activa()).toBe(!antes);
    await boton.click();
    await expect(despues, 'Reintentar lo mismo no da un falso rechazo.').toBeFocused();
    await expect(error(page)).toHaveCount(0);
    expect(await activa()).toBe(!antes);
  }
});
