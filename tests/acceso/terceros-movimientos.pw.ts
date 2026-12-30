// #492 · Clientes y proveedores: cobros, pagos y compras sin pagar desde la ficha. Datos 100% inventados: Café Ejemplo.
import { expect, test, type Page } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { cuentaInventada, entrarConUsuario, tokenDePrueba } from './ayudas';
import { aceptarInvitacion, ordenar, pedir, plano, prepararNegocio, revisarPantalla, type Negocio } from './terceros-ayudas';

test.use({ locale: 'es-AR', viewport: { width: 1280, height: 900 }, actionTimeout: 15_000 });

const saldo = (page: Page) => page.getByRole('region', { name: 'Saldo', exact: true });
const error = (page: Page) => page.locator('.terceros [role="alert"]');
const aviso = (page: Page) => page.locator('.terceros [role="status"]');
const resumen = (page: Page) => page.locator('.terceros [aria-labelledby="como-queda"]');
const casilla = (page: Page) => page.locator('#mov-acepta');
const importe = (page: Page) => page.locator('#mov-importe');
const fecha = (page: Page) => page.locator('#mov-fecha');
const enviar = (page: Page) => page.locator('.terceros form button[type="submit"]');
const medio = (page: Page, nombre: string) => page.getByRole('radio', { name: new RegExp(`^${nombre}`) });
const falta = 'Todavía falta actualizar la base de datos para registrar movimientos desde acá.';
const sinRed = 'No pudimos guardar el cambio. Probá de nuevo.';

const cuantos = async (libro: string) => (await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${libro}`))[0].n;

async function conCuentas(page: Page, { libro }: Negocio) {
  const crear = (tipo_cuenta: string, nombre: string, extra: object = {}) =>
    pedir(page, 'crear_cuenta', { libro_id: libro, tipo_cuenta, nombre, moneda: 'ARS', ...extra });
  const banco = await crear('bancos', 'Banco Ejemplo') as { id: string };
  const mp = await crear('billetera_mp', 'Billetera Ejemplo', { cobra_qr_point: true }) as Record<'cuenta_disponible' | 'cuenta_acreditar', { id: string; nombre: string }>;
  return { banco, mp };
}

async function conCoworking(page: Page, negocio: Negocio, dia = '2026-11-12') {
  const coworking = await negocio.alta('cliente', 'Coworking Ejemplo');
  await negocio.asiento(dia, 'Alquiler de sala inventado', coworking.cuenta_id, negocio.c['4.1.01'], '100400,00');
  return coworking;
}
async function conTostadero(page: Page, negocio: Negocio, dia = '2026-11-24') {
  const tostadero = await negocio.alta('proveedor', 'Tostadero Ejemplo', { cuenta_compra_habitual_id: negocio.c['5.1.01'] });
  await negocio.mover(tostadero.id, 'compra_sin_pagar', dia, '9360000');
  return tostadero;
}

const resultado = async (page: Page, libro: string) => {
  await page.goto(`/resultado?libro=${libro}&mes=2026-11`);
  // Mientras carga hay otro main con «Cargando…»: se espera y se lee el que trae el Resultado.
  const titulo = page.getByRole('heading', { level: 1, name: /^Resultado de/ });
  await expect(titulo).toBeVisible();
  return plano(page.locator('main').filter({ has: titulo }));
};

test('492 · Cobro parcial: baja la deuda, no cambia el Resultado y un doble clic no duplica', async ({ page }, info) => {
  test.setTimeout(150_000);
  const negocio = await prepararNegocio(page);
  const { libro } = negocio;
  const { banco, mp } = await conCuentas(page, negocio);
  const { id } = await conCoworking(page, negocio);
  const antes = await resultado(page, libro);
  const asientos = await cuantos(libro);

  await page.goto(`/clientes/${id}?libro=${libro}`);
  const cobrar = saldo(page).getByRole('link', { name: 'Registrar cobro' });
  await expect(cobrar).toHaveAttribute('href', `/clientes/${id}/cobro?libro=${libro}`);
  await revisarPantalla(page, '.terceros', 'estado-5-ficha-con-botones', info);
  await cobrar.click();
  await expect(page.getByRole('heading', { name: 'Registrar cobro', level: 1 })).toBeVisible();
  await expect(page.locator('.terceros header')).toContainText('Coworking Ejemplo');
  await expect(page.locator('.terceros header')).toContainText('$ 100.400,00');
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  await expect(fecha(page)).toHaveValue(hoy);

  const medios = await page.getByRole('radio').evaluateAll((rs) => rs.map((r) => (r as HTMLInputElement).value));
  expect(medios[0]).toBe('caja_local');
  expect(medios, 'Una cuenta a acreditar no se ofrece.').not.toContain(mp.cuenta_acreditar.id);
  expect(medios).toEqual(expect.arrayContaining([negocio.c['1.1.01.07'], banco.id, mp.cuenta_disponible.id]));
  for (const local of ['1.1.01.01', '1.1.01.04']) expect(medios, 'La plata de los locales no se ofrece.').not.toContain(negocio.c[local]);
  await expect(page.getByText('Mercado Pago es solo para plata que ya está en tu saldo, por ejemplo una transferencia. Los cobros con QR o tarjeta, los descuentos al cobrar y los incobrables todavía no se registran desde acá.')).toBeVisible();

  for (const malo of ['', 'abc', '0', '-100', ',']) {
    await importe(page).fill(malo);
    await enviar(page).click();
    await expect(page.locator('#mov-importe-error'), malo).toHaveText('Poné un importe mayor que cero.');
    await expect(page.getByRole('radio', { name: /^Caja local/ }), 'El foco sigue el orden visual: primero el medio.').toBeFocused();
  }
  await expect(importe(page)).toHaveAccessibleDescription('Poné un importe mayor que cero. Podés poner un importe menor que la deuda: es un cobro parcial.');
  await expect(page.locator('#mov-cuenta-error')).toHaveText('Elegí dónde entró el cobro.');
  await revisarPantalla(page, '.terceros', 'estado-6-cobro-con-errores', info);
  expect(await cuantos(libro)).toBe(asientos);

  await medio(page, 'Banco Ejemplo').check();
  await enviar(page).click();
  await expect(importe(page), 'Después del medio, el foco va al importe.').toBeFocused();
  await importe(page).fill('25.000,00');
  await fecha(page).fill('2026-11-25');
  await expect(page.getByText('Podés poner un importe menor que la deuda: es un cobro parcial.')).toBeVisible();
  await expect(error(page)).toHaveCount(0);
  await expect(aviso(page)).toBeEmpty();
  expect(await plano(resumen(page).locator('dl'))).toBe('Saldo actual$ 100.400,00Este cobro$ 25.000,00Queda por cobrar$ 75.400,00');
  await expect(resumen(page)).toContainText('No se cuenta otra vez como venta.');
  await revisarPantalla(page, '.terceros', 'estado-6-cobro-parcial', info);

  await enviar(page).dblclick();
  await expect(page).toHaveURL(new RegExp(`/clientes/${id}\\?libro=${libro}&registrado=[0-9a-f-]{36}$`));
  await expect(aviso(page)).toHaveText('Cobro registrado: $ 25.000,00 en Banco Ejemplo. La deuda de Coworking Ejemplo baja a $ 75.400,00. No se crea una venta nueva.');
  await expect(saldo(page)).toContainText('$ 75.400,00');
  await expect(page.locator('.terceros tbody tr')).toHaveCount(2);
  await expect(page.locator('.terceros tbody')).toContainText('$ 75.400,00');
  await revisarPantalla(page, '.terceros', 'estado-6-cobro-registrado', info);
  expect(await cuantos(libro), 'Un doble clic deja un solo cobro.').toBe(asientos + 1);
  expect(await resultado(page, libro), 'Cobrar una deuda no es vender otra vez.').toBe(antes);

  await page.goto(`/clientes?libro=${libro}`);
  await expect(page.getByRole('link', { name: /Coworking Ejemplo/ })).toContainText('$ 75.400,00');
});

test('492 · Cobro mayor que la deuda: alerta, casilla obligatoria y saldo a favor', async ({ page }, info) => {
  test.setTimeout(150_000);
  const negocio = await prepararNegocio(page);
  const { libro } = negocio;
  const { id } = await conCoworking(page, negocio);
  await page.goto(`/clientes/${id}/cobro?libro=${libro}`);
  await medio(page, 'Caja administración').check();
  await fecha(page).fill('2026-11-25');
  await importe(page).fill('100.400');
  await expect(casilla(page), 'Cobrar justo la deuda no pide confirmar.').toHaveCount(0);
  await expect(enviar(page)).toBeEnabled();

  await importe(page).fill('120.000,00');
  await expect(page.getByText('Podés poner un importe menor que la deuda: es un cobro parcial.')).toHaveCount(0);
  await expect(error(page)).toContainText('El cobro es $ 19.600,00 más que la deuda');
  await expect(error(page)).toContainText('Coworking Ejemplo te debe $ 100.400,00. Si registrás $ 120.000,00, entra entero en la misma cuenta y queda con saldo a favor del cliente por $ 19.600,00. La próxima venta a cuenta lo descuenta sola, sin asiento aparte.');
  await expect(enviar(page)).toHaveText('Registrar cobro igual');
  await expect(enviar(page), 'Sin marcar la casilla no se puede confirmar el exceso.').toBeDisabled();
  expect(await plano(resumen(page).locator('dl'))).toBe('Saldo actual$ 100.400,00Este cobro$ 120.000,00Saldo a favor del cliente$ 19.600,00');
  await revisarPantalla(page, '.terceros', 'estado-7-cobro-mayor', info);

  await page.getByLabel('Entiendo y quiero registrar el cobro igual').check();
  await expect(enviar(page)).toBeEnabled();
  await importe(page).fill('120.000,01');
  await expect(casilla(page), 'Otro importe pide confirmar de nuevo.').not.toBeChecked();
  await expect(enviar(page)).toBeDisabled();
  await importe(page).fill('120.000,00');
  await casilla(page).check();
  await revisarPantalla(page, '.terceros', 'estado-7-cobro-mayor-confirmado', info);
  await enviar(page).click();
  await expect(aviso(page)).toHaveText('Cobro registrado: $ 120.000,00 en Caja administración. La cuenta de Coworking Ejemplo queda con saldo a favor del cliente por $ 19.600,00. La próxima venta a cuenta lo descuenta sola, sin asiento aparte. No se crea una venta nueva. En la caja administración deberían quedar $ 120.000,00.');
  await expect(saldo(page)).toContainText('Saldo a favor del cliente');
  await expect(saldo(page)).toContainText('$ 19.600,00');
  expect(await plano(saldo(page)) + await plano(aviso(page)) + await plano(page.locator('.terceros tbody tr').last().locator('td').last()), 'El saldo nunca es un negativo suelto.').not.toMatch(/[-−]\s?\$|\$\s?[-−]/);
  await revisarPantalla(page, '.terceros', 'estado-7-saldo-a-favor', info);

  // Con saldo a favor, y también sin deuda, cualquier cobro es un excedente.
  await saldo(page).getByRole('link', { name: 'Registrar cobro' }).click();
  await importe(page).fill('400');
  await expect(error(page)).toContainText('El cobro es $ 400,00 más que la deuda');
  await expect(error(page)).toContainText('Coworking Ejemplo ya tiene $ 19.600,00 a favor.');
  await expect(resumen(page)).toContainText('$ 20.000,00');
  await expect(enviar(page)).toBeDisabled();
  const nuevo = await negocio.alta('cliente', 'Academia Ejemplo');
  await page.goto(`/clientes/${nuevo.id}/cobro?libro=${libro}`);
  await importe(page).fill('500');
  await expect(error(page)).toContainText('Academia Ejemplo no te debe nada.');
  await expect(enviar(page)).toBeDisabled();
});

test('492 · Cobro que se cruza con otro: el servidor frena, muestra la deuda real y pide confirmar', async ({ page }, info) => {
  test.setTimeout(120_000);
  const negocio = await prepararNegocio(page);
  const { libro } = negocio;
  const { id } = await conCoworking(page, negocio);
  await page.goto(`/clientes/${id}/cobro?libro=${libro}`);
  await importe(page).fill('100.000');
  await medio(page, 'Caja administración').check();
  await fecha(page).fill('2026-11-25');
  await page.getByLabel('Detalle (opcional)').fill('Transferencia inventada');
  await negocio.mover(id, 'cobro', '2026-11-25', '5000000');
  const asientos = await cuantos(libro);
  await enviar(page).click();
  await expect(error(page)).toHaveText('El cobro supera lo que debe Coworking Ejemplo: la deuda es de $ 50.400,00 y el excedente es de $ 49.600,00. Confirmá el exceso para registrarlo como saldo a favor.');
  await expect(casilla(page)).toBeFocused();
  await expect(casilla(page)).not.toBeChecked();
  await expect(enviar(page)).toBeDisabled();
  await expect(resumen(page), 'La cuenta se vuelve a leer.').toContainText('$ 50.400,00');
  await expect(importe(page)).toHaveValue('100.000');
  await expect(page.getByLabel('Detalle (opcional)')).toHaveValue('Transferencia inventada');
  expect(await cuantos(libro)).toBe(asientos);
  await revisarPantalla(page, '.terceros', 'estado-7-exceso-del-servidor', info);
  await casilla(page).check();
  await enviar(page).click();
  await expect(aviso(page)).toContainText('saldo a favor del cliente por $ 49.600,00');
  await expect(page.locator('.terceros tbody')).toContainText('Transferencia inventada');
  expect(await cuantos(libro)).toBe(asientos + 1);
});

test('492 · Fecha anterior a la deuda: avisa sin frenar, en cobros y en pagos', async ({ page }, info) => {
  test.setTimeout(150_000);
  const negocio = await prepararNegocio(page);
  const { libro } = negocio;
  const coworking = await conCoworking(page, negocio, '2026-11-20');
  const tostadero = await conTostadero(page, negocio, '2026-11-20');
  for (const [ruta, id, quien, favor, boton] of [
    ['clientes', coworking.id, 'Coworking Ejemplo', 'del cliente', 'cobro'], ['proveedores', tostadero.id, 'Tostadero Ejemplo', 'nuestro', 'pago'],
  ]) {
    await page.goto(`/${ruta}/${id}/${boton}?libro=${libro}`);
    await importe(page).fill('25.000');
    await medio(page, 'Caja administración').check();
    await fecha(page).fill('2026-11-20');
    await expect(aviso(page), 'El mismo día de la deuda no avisa.').not.toContainText('Con esta fecha');
    await fecha(page).fill('2026-11-10');
    const texto = `Con esta fecha, la cuenta de ${quien} queda con $ 25.000,00 a favor ${favor} al 10/11/2026. Si fue un adelanto, podés registrarlo igual. Si te equivocaste de fecha, corregila antes de guardar.`;
    await expect(aviso(page), 'La fecha anterior a la deuda se avisa.').toContainText(texto);
    await expect(enviar(page), 'El aviso por fecha no frena el guardado.').toBeEnabled();
    await expect(casilla(page)).toHaveCount(0);
    await revisarPantalla(page, '.terceros', `aviso-por-fecha-${boton}`, info);

    // Si además supera la deuda, el aviso va adentro del otro y hay una sola casilla.
    await importe(page).fill('200.000');
    await expect(aviso(page)).not.toContainText('Con esta fecha');
    await expect(error(page)).toContainText(`queda con $ 200.000,00 a favor ${favor} al 10/11/2026`);
    await expect(page.getByRole('checkbox')).toHaveCount(1);
    await revisarPantalla(page, '.terceros', `aviso-por-fecha-y-exceso-${boton}`, info);
    await importe(page).fill('25.000');
    await enviar(page).click();
    await expect(aviso(page)).toContainText(boton === 'cobro' ? 'baja a $ 75.400,00' : 'baja a $ 68.600,00');
  }
});

test('492 · Compra sin pagar y pagos: cuenta habitual, stock, exceso y saldo a favor que se descuenta', async ({ page }, info) => {
  test.setTimeout(180_000);
  const negocio = await prepararNegocio(page);
  const { libro, c } = negocio;
  await conCuentas(page, negocio);
  await pedir(page, 'crear_cuenta_compra', { libro_id: libro, nombre: 'Café en grano', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' });
  const servicio = await pedir(page, 'crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Servicio inventado', moneda: 'ARS' }) as { id: string };
  const tostadero = await negocio.alta('proveedor', 'Tostadero Ejemplo', { cuenta_compra_habitual_id: servicio.id });
  const cuenta = page.getByLabel('¿Qué compraste o qué servicio es?');
  const notaStock = page.getByText('Esta compra entra en el conteo de stock de fin de mes igual que una compra pagada.');
  const comprar = saldo(page).getByRole('link', { name: 'Compra o servicio sin pagar' });
  const pagar = saldo(page).getByRole('link', { name: 'Registrar pago' });

  await page.goto(`/proveedores/${tostadero.id}?libro=${libro}`);
  await expect(comprar).toHaveAttribute('href', `/proveedores/${tostadero.id}/compra?libro=${libro}`);
  await expect(pagar).toHaveAttribute('href', `/proveedores/${tostadero.id}/pago?libro=${libro}`);
  await comprar.click();
  await expect(page.getByRole('heading', { name: 'Compra o servicio sin pagar', level: 1 })).toBeVisible();
  await expect(cuenta, 'La cuenta habitual viene sugerida.').toHaveValue(servicio.id);
  await expect(cuenta).toHaveAccessibleDescription('Las compras pagadas en el momento no se cargan desde acá.');
  await expect(page.getByText('Las compras pagadas en el momento no se cargan desde acá.')).toBeVisible();
  await expect(notaStock).toHaveCount(0);
  await cuenta.selectOption({ label: await cuenta.locator('option', { hasText: 'Café en grano' }).innerText() });
  await expect(notaStock).toBeVisible();
  await expect(page.getByText('Las compras pagadas en el momento no se cargan desde acá.')).toBeVisible();
  await expect(page.locator('#mov-cuenta option', { hasText: /^Stock/ }), 'Una cuenta de stock no se ofrece.').toHaveCount(0);
  await importe(page).fill('93.600');
  await fecha(page).fill('2026-11-24');
  await page.getByLabel('Detalle (opcional)').fill('Factura inventada');
  expect(await plano(resumen(page).locator('dl'))).toBe('Saldo actual$ 0,00Esta compra$ 93.600,00Queda por pagar$ 93.600,00');
  await revisarPantalla(page, '.terceros', 'estado-10-compra-sin-pagar', info);
  await enviar(page).click();
  await expect(aviso(page)).toHaveText('Compra o servicio sin pagar registrado: $ 93.600,00 en Compras - Café en grano. La deuda con Tostadero Ejemplo queda en $ 93.600,00.');
  await expect(page.locator('.terceros tbody')).toContainText('Factura inventada');
  await revisarPantalla(page, '.terceros', 'estado-10-proveedor-con-botones', info);
  const antes = await resultado(page, libro);

  await page.goto(`/proveedores/${tostadero.id}/pago?libro=${libro}`);
  await expect(page.getByText(/^Mercado Pago es solo/), 'La nota es de los cobros.').toHaveCount(0);
  await importe(page).fill('33.600');
  await medio(page, 'Banco Ejemplo').check();
  await fecha(page).fill('2026-11-26');
  await expect(page.getByText('Podés poner un importe menor que la deuda: es un pago parcial.')).toBeVisible();
  await expect(resumen(page)).toContainText('$ 60.000,00');
  await revisarPantalla(page, '.terceros', 'estado-11-pago-parcial', info);
  await enviar(page).dblclick();
  await expect(aviso(page)).toHaveText('Pago registrado: $ 33.600,00 desde Banco Ejemplo. La deuda con Tostadero Ejemplo baja a $ 60.000,00. No se crea un gasto nuevo.');
  await expect(page.locator('.terceros tbody tr'), 'Un doble clic deja un solo pago.').toHaveCount(2);
  expect(await resultado(page, libro), 'Pagar una deuda no es gastar otra vez.').toBe(antes);

  await page.goto(`/proveedores/${tostadero.id}/pago?libro=${libro}`);
  await importe(page).fill('80.000');
  await medio(page, 'Caja administración').check();
  await fecha(page).fill('2026-11-27');
  await expect(error(page)).toContainText('El pago es $ 20.000,00 más que la deuda');
  await expect(error(page)).toContainText('Le debés $ 60.000,00 a Tostadero Ejemplo. Si registrás $ 80.000,00, entra entero en la misma cuenta y queda un saldo a favor nuestro por $ 20.000,00. La próxima compra sin pagar lo descuenta sola.');
  await expect(enviar(page)).toBeDisabled();
  await revisarPantalla(page, '.terceros', 'estado-11-pago-mayor', info);
  await page.getByLabel('Entiendo y quiero registrar el pago igual').check();
  await enviar(page).click();
  await expect(aviso(page)).toContainText('Queda un saldo a favor nuestro de $ 20.000,00 con Tostadero Ejemplo.');

  await comprar.click();
  await fecha(page).fill('2026-11-28');
  for (const [monto, texto, nombre] of [
    ['5.000', 'Esta compra lo descuenta y te quedan $ 15.000,00 a favor.', 'alcanza'],
    ['50.000', 'Esta compra lo descuenta y vas a quedar debiendo $ 30.000,00.', 'no-alcanza'],
    ['20.000', 'Esta compra lo descuenta y la cuenta queda al día.', 'justo'],
  ]) {
    await importe(page).fill(monto);
    await expect(resumen(page)).toContainText(`Tenés $ 20.000,00 a favor con Tostadero Ejemplo. ${texto}`);
    await revisarPantalla(page, '.terceros', `estado-10-compra-con-saldo-a-favor-${nombre}`, info);
  }
  await enviar(page).click();
  await expect(aviso(page)).toContainText('La cuenta de Tostadero Ejemplo queda al día.');
});

test('492 · Cuenta habitual desactivada: no queda elegida ni se ofrece', async ({ page }, info) => {
  test.setTimeout(120_000);
  const negocio = await prepararNegocio(page);
  const { libro, c } = negocio;
  const vieja = await pedir(page, 'crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Gasto viejo inventado', moneda: 'ARS' }) as { id: string };
  const { id } = await negocio.alta('proveedor', 'Imprenta Ejemplo', { cuenta_compra_habitual_id: vieja.id });
  await ordenar(page, 'desactivar_cuenta', { libro_id: libro, cuenta_id: vieja.id });
  await page.goto(`/proveedores/${id}/compra?libro=${libro}`);
  await importe(page).fill('1.000');
  await fecha(page).fill('2026-11-24');
  await enviar(page).click();
  await expect(page.locator('.terceros form [role="alert"]'), 'Una cuenta habitual desactivada no queda elegida.').toHaveText('Elegí la cuenta de compras o de gasto.');
  await expect(page.locator('#mov-cuenta')).toBeFocused();
  await expect(page.locator('#mov-cuenta')).toHaveValue('');
  await expect(page.locator('#mov-cuenta option', { hasText: 'Gasto viejo inventado' })).toHaveCount(0);
  await revisarPantalla(page, '.terceros', 'estado-10-habitual-desactivada', info);
});

test('492 · Rechazos del motor: mes cerrado, fecha anterior al arranque, ficha y cuenta desactivadas, sin perder lo escrito', async ({ page }, info) => {
  test.setTimeout(150_000);
  const negocio = await prepararNegocio(page);
  const { libro } = negocio;
  const { banco } = await conCuentas(page, negocio);
  const { id } = await negocio.alta('cliente', 'Academia Ejemplo');
  const { sub } = JSON.parse(Buffer.from((await tokenDePrueba(page)).split('.')[1], 'base64url').toString('utf8')) as { sub: string };
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, '2026-11-01', 'ok', ${sub}, 'persona', 'api', ${sub}, 'Titular Ejemplo', now())`;
  }));
  const asientos = await cuantos(libro);
  await page.goto(`/clientes/${id}/cobro?libro=${libro}`);
  await importe(page).fill('1.000');
  await medio(page, 'Banco Ejemplo').check();
  const probar = async (dia: string, mensaje: RegExp | string) => {
    await fecha(page).fill(dia);
    await casilla(page).check();
    await enviar(page).click();
    await expect(page.locator('#mov-error')).toContainText(mensaje);
    await expect(page.locator('#mov-error')).toBeFocused();
    await expect(importe(page)).toHaveValue('1.000');
    await expect(fecha(page)).toHaveValue(dia);
    await expect(medio(page, 'Banco Ejemplo')).toBeChecked();
  };
  await probar('2026-11-10', 'está cerrado');
  await revisarPantalla(page, '.terceros', 'cobro-mes-cerrado', info);
  await probar('2026-10-10', /arran|anterior/i);
  await ordenar(page, 'desactivar_cuenta', { libro_id: libro, cuenta_id: banco.id });
  await probar('2026-12-10', 'Elegí una cuenta activa e imputable en pesos de este negocio.');
  await ordenar(page, 'desactivar_tercero', { libro_id: libro, tercero_id: id });
  await probar('2026-12-11', 'está desactivado');
  expect(await cuantos(libro)).toBe(asientos);

  // Con la ficha desactivada no hay botones, y por dirección directa hay un aviso en vez del formulario.
  await page.goto(`/clientes/${id}?libro=${libro}`);
  await expect(page.getByRole('link', { name: 'Registrar cobro' })).toHaveCount(0);
  await page.goto(`/clientes/${id}/cobro?libro=${libro}`);
  await expect(page.getByText('Academia Ejemplo está desactivado. Para registrar movimientos, primero hay que reactivarlo desde su ficha.')).toBeVisible();
  await expect(page.locator('.terceros form')).toHaveCount(0);
  await revisarPantalla(page, '.terceros-vacio', 'cobro-desactivado', info);
  await page.getByRole('link', { name: 'Volver a la ficha de Academia Ejemplo' }).click();
  await expect(page).toHaveURL(`/clientes/${id}?libro=${libro}`);
});

test('492 · Aviso de registrado: solo sale si el asiento es de la operación que anuncia', async ({ page }) => {
  test.setTimeout(120_000);
  const negocio = await prepararNegocio(page);
  const { libro, c, asiento, mover } = negocio;
  const cliente = await negocio.alta('cliente', 'Coworking Ejemplo');
  const proveedor = await negocio.alta('proveedor', 'Tostadero Ejemplo');
  const otro = await negocio.alta('proveedor', 'Imprenta Ejemplo');
  const abrir = async (ruta: string, id: string, registrado: string) => {
    await page.goto(`/${ruta}/${id}?libro=${libro}&registrado=${registrado}`);
    await expect(saldo(page)).toBeVisible();
  };
  // Asientos cargados a mano sobre las mismas cuentas: mueven el saldo, pero no son un cobro, un pago ni una compra de la ficha.
  const venta = await asiento('2026-11-12', 'Venta a cuenta inventada', cliente.cuenta_id, c['4.1.01'], '100400,00') as { id: string };
  const compra = await asiento('2026-11-12', 'Compra a mano inventada', c['5.1.01'], proveedor.cuenta_id, '93600,00') as { id: string };
  const pago = await asiento('2026-11-13', 'Pago a mano inventado', proveedor.cuenta_id, c['1.1.01.01'], '100,00') as { id: string };
  for (const [ruta, id, registrado, caso] of [
    ['clientes', cliente.id, venta.id, 'Una venta a cuenta no se anuncia como cobro.'],
    ['proveedores', proveedor.id, compra.id, 'Un asiento a mano no se anuncia como compra.'],
    ['proveedores', proveedor.id, pago.id, 'Un asiento a mano no se anuncia como pago.'],
    ['clientes', cliente.id, 'cualquier-cosa', 'Una dirección rota no anuncia nada.'],
  ]) {
    await abrir(ruta, id, registrado);
    await expect(aviso(page), caso).toHaveCount(0);
  }

  for (const [ruta, id, tipo, texto] of [
    ['clientes', cliente.id, 'cobro', 'Cobro registrado: $ 1.000,00'],
    ['proveedores', proveedor.id, 'pago', 'Pago registrado: $ 1.000,00'],
    ['proveedores', proveedor.id, 'compra_sin_pagar', 'Compra o servicio sin pagar registrado: $ 1.000,00'],
  ] as const) {
    const { id: registrado } = await mover(id, tipo, '2026-11-20', '100000') as { id: string };
    await abrir(ruta, id, registrado);
    await expect(aviso(page), tipo).toContainText(texto);
    await abrir('proveedores', otro.id, registrado);
    await expect(aviso(page), 'En otra ficha no se anuncia.').toHaveCount(0);
  }
});

test('492 · Profesional de solo lectura: sin botones, sin formulario y sin escritura', async ({ page, browser }, info) => {
  test.setTimeout(150_000);
  const profesional = await cuentaInventada('Beto Ejemplo');
  const negocio = await prepararNegocio(page, profesional.email);
  const { sujeto, libro, c } = negocio;
  const coworking = await conCoworking(page, negocio);
  const tostadero = await conTostadero(page, negocio);
  const asientos = await cuantos(libro);
  const contexto = await browser.newContext({ locale: 'es-AR', viewport: { width: 1280, height: 900 } });
  try {
    const otra = await contexto.newPage();
    await entrarConUsuario(otra, profesional);
    await aceptarInvitacion(otra, sujeto);
    for (const ficha of [`/clientes/${coworking.id}`, `/proveedores/${tostadero.id}`]) {
      await otra.goto(`${ficha}?libro=${libro}`);
      await expect(saldo(otra)).toBeVisible();
      await expect(saldo(otra).getByRole('link'), 'Sin permiso para asentar no hay botones.').toHaveCount(0);
    }
    for (const ruta of [`/clientes/${coworking.id}/cobro`, `/proveedores/${tostadero.id}/pago`, `/proveedores/${tostadero.id}/compra`]) {
      await otra.goto(`${ruta}?libro=${libro}`);
      await expect(otra.getByText('No tenés permiso para registrar movimientos en este negocio. Vos podés consultarlos.')).toBeVisible();
      await expect(otra.locator('#mov-importe')).toHaveCount(0);
    }
    await revisarPantalla(otra, '.terceros-vacio', 'movimiento-solo-lectura', info);

    // El mismo pedido que manda la pantalla de la persona dueña, con la sesión del profesional.
    await page.goto(`/clientes/${coworking.id}/cobro?libro=${libro}`);
    await importe(page).fill('1.000');
    await medio(page, 'Caja administración').check();
    await page.route('**/cobro?*', (ruta) => ruta.request().method() === 'POST' ? ruta.abort() : ruta.continue());
    const [pedido] = await Promise.all([
      page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/cobro')), enviar(page).click(),
    ]);
    const { 'next-action': accion, 'content-type': tipo, 'next-router-state-tree': arbol } = pedido.headers();
    const respuesta = await otra.request.post(pedido.url(), {
      headers: { 'next-action': accion, 'content-type': tipo, 'next-router-state-tree': arbol, accept: 'text/x-component', origin: new URL(pedido.url()).origin },
      data: pedido.postData()!,
    });
    expect(await respuesta.text()).toContain('No tenés permiso para esta operación.');
    for (const [tercero, tipoMovimiento, cuenta] of [[coworking.id, 'cobro', '1.1.01.07'], [tostadero.id, 'pago', '1.1.01.07'], [tostadero.id, 'compra_sin_pagar', '5.1.01']]) {
      await expect(ordenar(otra, 'registrar_movimiento_tercero', {
        libro_id: libro, tercero_id: tercero, tipo_movimiento: tipoMovimiento, cuenta_id: c[cuenta], fecha: '2026-11-25', importe_centavos: '100',
      })).rejects.toMatchObject({ code: '42501' });
    }
    expect(await cuantos(libro)).toBe(asientos);
  } finally {
    await contexto.close();
  }
});

test('492 · Base sin actualizar y corte de red: las tres operaciones avisan, conservan lo escrito y no duplican', async ({ page }, info) => {
  test.setTimeout(240_000);
  const negocio = await prepararNegocio(page);
  const { libro } = negocio;
  const coworking = await conCoworking(page, negocio);
  const tostadero = await conTostadero(page, negocio);
  const operaciones = [
    ['cobro', `/clientes/${coworking.id}/cobro`, 'Cobro registrado: $ 1.000,00'],
    ['pago', `/proveedores/${tostadero.id}/pago`, 'Pago registrado: $ 1.000,00'],
    ['compra', `/proveedores/${tostadero.id}/compra`, 'Compra o servicio sin pagar registrado: $ 1.000,00'],
  ];

  await conPostgres((bd) => bd`alter table public.terceros rename to terceros_ausente`);
  try {
    for (const [, ruta] of operaciones) {
      await page.goto(`${ruta}?libro=${libro}`);
      await expect(page.getByText('Clientes y proveedores todavía no está habilitado en esta base de pruebas: falta aplicar la actualización de la base de datos.')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Volver al Inicio' })).toBeVisible();
    }
  } finally {
    await conPostgres((bd) => bd`alter table public.terceros_ausente rename to terceros`);
  }

  const funcion = 'finperz_privado.registrar_movimiento_tercero';
  for (const [nombre, ruta, exito] of operaciones) {
    const asientos = await cuantos(libro);
    await page.goto(`${ruta}?libro=${libro}`);
    await importe(page).fill('1.000');
    if (nombre !== 'compra') await medio(page, 'Caja administración').check();
    await fecha(page).fill('2026-11-26');
    await page.getByLabel('Detalle (opcional)').fill('Detalle inventado');
    const conserva = async (mensaje: string, caso: string) => {
      await expect(page.locator('#mov-error'), `${nombre}: ${caso}`).toHaveText(mensaje);
      await expect(importe(page)).toHaveValue('1.000');
      await expect(page.getByLabel('Detalle (opcional)')).toHaveValue('Detalle inventado');
    };

    await conPostgres((bd) => bd.unsafe(`alter function ${funcion}(jsonb) rename to registrar_movimiento_tercero_ausente`));
    try {
      await enviar(page).click();
      await conserva(falta, 'sin la función');
      await revisarPantalla(page, '.terceros', `${nombre}-base-sin-actualizar`, info);
      for (const [codigo, mensaje] of [['FZ409', 'Falla inventada'], ['22023', falta], ['53300', sinRed], ['42501', 'No tenés permiso para esta operación.']]) {
        await conPostgres((bd) => bd.unsafe(`create or replace function ${funcion}(p_datos jsonb) returns jsonb language plpgsql as
          $$ begin raise sqlstate '${codigo}' using message = 'Falla inventada'; end $$;
          grant execute on function ${funcion}(jsonb) to authenticated`));
        await enviar(page).click();
        await conserva(mensaje, codigo);
      }
    } finally {
      await conPostgres((bd) => bd.unsafe(`drop function if exists ${funcion}(jsonb); alter function ${funcion}_ausente(jsonb) rename to registrar_movimiento_tercero`));
    }
    expect(await cuantos(libro)).toBe(asientos);

    // Sin red el pedido no llega: nada cambia.
    const donde = `**/${nombre}?*`;
    await page.route(donde, (r) => r.request().method() === 'POST' ? r.abort() : r.continue());
    await enviar(page).click();
    await conserva(sinRed, 'sin red');
    await revisarPantalla(page, '.terceros', `${nombre}-sin-red`, info);
    await page.unroute(donde);
    expect(await cuantos(libro)).toBe(asientos);

    // El pedido llega y se pierde la respuesta: reintentar lo mismo termina bien y no carga otro.
    await importe(page).fill('1.000,00');
    await importe(page).fill('1.000');
    await expect(page.locator('#mov-error')).toHaveCount(0);
    await page.route(donde, async (r) => {
      if (r.request().method() !== 'POST') return r.continue();
      await r.fetch({ maxRedirects: 0 });
      await r.abort();
    });
    await enviar(page).click();
    await conserva(sinRed, 'respuesta perdida');
    await page.unroute(donde);
    expect(await cuantos(libro)).toBe(asientos + 1);
    await enviar(page).click();
    await expect(aviso(page)).toContainText(exito);
    expect(await cuantos(libro), `${nombre}: reintentar lo mismo no duplica.`).toBe(asientos + 1);
  }
});
