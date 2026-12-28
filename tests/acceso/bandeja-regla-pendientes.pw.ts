// #471 · Aplicar una regla a los pendientes desde la Bandeja. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { fudoGastosBandeja, fudoMovimientosCajaEjemplo } from '../../fixtures/fudo-ejemplo';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR', viewport: { width: 1280, height: 900 } });
test.setTimeout(120_000);

type Propuesta = { id: string; comentario: string; contrapartida_id: string | null; asiento_id: string | null };
type Gasto = Parameters<typeof fudoGastosBandeja>[0][number];

const gasto = (id: string, comentario: string, dia = 10): Gasto => ({
  id, comentario, proveedor: `Proveedor ${id}`, fecha: `${String(dia).padStart(2, '0')}/12/2026`, importe: `${1000 + dia},50`,
});
/** 23 pendientes: el que enseña, 12 que coinciden, 2 que se corrigen a mano y 8 ajenos. */
const caso = [
  gasto('E', 'Hielo del local', 15),
  ...Array.from({ length: 12 }, (_, i) => gasto(`C${i + 1}`, `Bolsa de hielo ${i + 1}`, i + 1)),
  gasto('M1', 'Hielo corregido 1', 16), gasto('M2', 'Hielo corregido 2', 17),
  gasto('A1', 'Verduras del lunes'), gasto('A2', 'Verduras del martes'), gasto('A3', 'Servilletas'), gasto('A4', 'Leche'),
  gasto('A5', 'Pan'), gasto('A6', 'Café en grano'), gasto('A7', 'Azúcar'), gasto('A8', 'Vasos'),
];

async function preparar(page: Page, gastos: Gasto[]) {
  await completarIngreso(page);
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };
  async function escribir(url: string, data: object, metodo: 'post' | 'put' | 'patch' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.ok(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(true);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);
  await operar('responder_vos', { nombre: 'Titular de prueba', profesionales: [] });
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
  await operar('abrir_libro', { libro_id: libro, fecha_arranque: '2026-12-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10000000' }] });
  const api = `/api/v1/libros/${libro}`;
  async function consultar(ruta: string) {
    const res = await page.request.get(api + ruta, { headers });
    expect(res.status(), ruta).toBe(200);
    return res.json();
  }
  const cuentas = await consultar('/cuentas') as { id: string; codigo: string; nombre: string }[];
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;
  await escribir(`${api}/medios-pago`, { nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.01').id, canal: 'salon' }, 'put');
  const importar = async (formato: string, archivo: Uint8Array) => escribir(`${api}/importaciones/fudo`, {
    formato, nombre_archivo: 'regla-ejemplo.xlsx', contenido_base64: Buffer.from(archivo).toString('base64'),
  });
  await importar('fudo_gastos', await fudoGastosBandeja(gastos));

  const pendientes = () => consultar('/propuestas?estado=pendiente') as Promise<Propuesta[]>;
  const corregir = async (comentario: string, codigo: string, confirmar = false) => {
    const p = (await pendientes()).find((x) => x.comentario === comentario)!;
    await escribir(`/api/v1/propuestas/${p.id}`, { contrapartida_id: cuenta(codigo).id, ...(confirmar && { confirmar }) }, 'patch');
  };
  /** Pendientes con ese texto que hoy están en esa cuenta. */
  const enCuenta = async (texto: string, codigo: string | null) => (await pendientes())
    .filter((p) => p.comentario.toLowerCase().includes(texto) && p.contrapartida_id === (codigo && cuenta(codigo).id)).length;
  const vecesAplicada = () => conPostgres(async (bd) => (await bd`
    select 1 from public.auditoria where sujeto_id = ${sujeto} and accion = 'aplicar_regla_pendientes'`).length);
  await page.goto(`/bandeja?libro=${libro}&mes=2026-12`);
  return { sujeto, libro, cuenta, importar, pendientes, corregir, enCuenta, vecesAplicada };
}

async function prepararCaso(page: Page) {
  const n = await preparar(page, caso);
  await n.corregir('Hielo corregido 1', '5.3.02');
  await n.corregir('Hielo corregido 2', '5.3.02');
  await page.reload();
  return n;
}

async function abrirRegla(page: Page, movimiento: string, texto: string, cuentaId: string) {
  const fila = page.getByRole('article').filter({ hasText: movimiento });
  await fila.getByRole('button', { name: 'Enseñar una regla' }).click();
  await fila.getByLabel('Texto del comentario').fill(texto);
  await fila.getByLabel('Va a la cuenta').selectOption(cuentaId);
  return fila;
}
async function ensenar(page: Page, movimiento: string, texto: string, cuentaId: string) {
  await (await abrirRegla(page, movimiento, texto, cuentaId)).getByRole('button', { name: 'Guardar la regla y confirmar' }).click();
}
const region = (page: Page) => page.getByRole('region', { name: 'Regla y pendientes' });
const titulo = (page: Page, nombre: string) => page.getByRole('heading', { name: nombre, exact: true });
const si = (page: Page) => page.getByRole('button', { name: /^Sí, cambiar/ });

/** Captura a 1280 y 390 px, claro y oscuro, sin desborde de costado. */
async function capturar(page: Page, info: TestInfo, nombre: string) {
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    for (const ancho of [1280, 390]) {
      await page.setViewportSize({ width: ancho, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), `${nombre} entra en ${ancho} px`).toBeLessThanOrEqual(ancho);
      await page.screenshot({ path: info.outputPath(`${nombre}-${ancho}-${tema}.png`), fullPage: true });
    }
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('#471 · pregunta, muestra y aplica a los 12 sin confirmarlos', async ({ page }, info) => {
  const n = await prepararCaso(page);
  const fila = await abrirRegla(page, 'Hielo del local', 'hielo', n.cuenta('5.1.01').id);
  await expect(fila.getByText('Se confirma este movimiento y la regla queda para las próximas importaciones. Si hay otros pendientes que coinciden, te preguntamos antes de cambiarlos.')).toBeVisible();
  await capturar(page, info, '1-ensenar');
  await fila.getByRole('button', { name: 'Guardar la regla y confirmar' }).click();

  await expect(page.getByRole('link', { name: 'Bandeja, 22 pendientes', exact: true })).toBeVisible();
  await expect(titulo(page, 'Hay 12 pendientes que coinciden. ¿Los cambio también?'), 'La pregunta sigue aunque la lista se recargue.').toBeVisible();
  await expect(region(page)).toBeFocused();
  await expect(region(page)).toContainText('El comentario contiene «hielo» y son salidas de plata.');
  await expect(region(page)).toContainText(`Pasan a ${n.cuenta('5.1.01').codigo} ${n.cuenta('5.1.01').nombre}`);
  await expect(region(page)).toContainText('Otros 2 también coinciden, pero están corregidos a mano: no se tocan.');
  const filas = page.getByRole('table', { name: 'Pendientes que cambiarían de cuenta' }).locator('tbody tr');
  await expect(filas).toHaveCount(4);
  await expect(filas.first()).toContainText('12/12/2026');
  await expect(filas.first()).toContainText('Bolsa de hielo 12');
  await expect(filas.first()).toContainText('Sin cuenta');
  await expect(filas.first()).toContainText('− $ 1.012,50');
  await capturar(page, info, '2-pregunta');
  expect(await n.enCuenta('hielo', null), 'Preguntar no cambia nada.').toBe(12);

  // Con teclado: del aviso a «Ver los 12», y de ahí a «Sí».
  await region(page).focus();
  await page.keyboard.press('Tab');
  const ver = page.getByRole('button', { name: 'Ver los 12' });
  await expect(ver).toBeFocused();
  await expect(ver).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(filas).toHaveCount(12);
  await expect(page.getByRole('button', { name: 'Ver menos' })).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(si(page)).toBeFocused();
  await si(page).dblclick();

  await expect(region(page)).toContainText('Cambiaron 12 pendientes a 5.1.01');
  await expect(region(page), 'El resultado aclara que siguen sin confirmar.').toContainText('Siguen sin confirmar: revisalos acá abajo.');
  await expect(region(page)).toContainText('Quedaron 2 como estaban, porque están corregidos a mano.');
  await expect(region(page)).toBeFocused();
  await expect(page.getByRole('region', { name: 'El comentario contiene «hielo»' })).toContainText('Va a 5.1.01');
  await expect(page.getByRole('article').filter({ hasText: 'Bolsa de hielo 7' }), 'Se ve en su grupo y no de a uno.').toHaveCount(0);
  await capturar(page, info, '3-resultado');
  expect(await n.pendientes(), 'Ninguno quedó confirmado.').toHaveLength(22);
  expect(await n.enCuenta('hielo', '5.1.01')).toBe(12);
  expect(await n.enCuenta('hielo', '5.3.02'), 'Los corregidos a mano no se tocan.').toBe(2);
  expect(await n.vecesAplicada(), 'El doble clic aplica una sola vez.').toBe(1);
});

test('#471 · con «No» no cambia ninguno y sin coincidencias no se pregunta', async ({ page }, info) => {
  const n = await prepararCaso(page);
  await ensenar(page, 'Hielo del local', 'hielo', n.cuenta('5.1.01').id);
  await page.getByRole('button', { name: 'No, dejarlos como están' }).click();
  await expect(region(page)).toContainText('Los 12 pendientes quedaron como estaban.');
  await expect(region(page)).toContainText('La regla se usa desde la próxima importación.');
  await capturar(page, info, '14-no');
  expect(await n.enCuenta('hielo', null)).toBe(12);
  expect(await n.vecesAplicada()).toBe(0);

  await ensenar(page, 'Servilletas', 'servilletas', n.cuenta('5.3.02').id);
  await expect(region(page)).toContainText('No hay otros pendientes para cambiar por «servilletas».');
  await expect(si(page)).toHaveCount(0);
  await expect(page.getByRole('article').filter({ hasText: 'Azúcar' })).toBeVisible();
  await capturar(page, info, '4-sin-coincidencias');

  await n.importar('fudo_gastos', await fudoGastosBandeja([gasto('N1', 'Hielo de la importación nueva', 20)]));
  expect(await n.enCuenta('importación nueva', '5.1.01'), 'La regla quedó para la próxima importación.').toBe(1);
});

test('#471 · si la Bandeja cambió, no toca ninguno y pregunta con la lista nueva', async ({ page }, info) => {
  const n = await prepararCaso(page);
  await ensenar(page, 'Hielo del local', 'hielo', n.cuenta('5.1.01').id);
  await expect(titulo(page, 'Hay 12 pendientes que coinciden. ¿Los cambio también?')).toBeVisible();
  await n.corregir('Bolsa de hielo 12', '5.3.02', true);
  await si(page).click();
  await expect(titulo(page, 'Hay 11 pendientes que coinciden. ¿Los cambio también?')).toBeVisible();
  await expect(region(page).getByRole('alert')).toContainText('No se cambió ninguno. La Bandeja cambió mientras decidías.');
  await expect(region(page).getByRole('table')).not.toContainText('Bolsa de hielo 12');
  await capturar(page, info, '17-cambio');
  expect(await n.enCuenta('hielo', null)).toBe(11);
  await si(page).click();
  await expect(region(page)).toContainText('Cambiaron 11 pendientes a 5.1.01');

  await ensenar(page, 'Verduras del lunes', 'verduras', n.cuenta('5.1.01').id);
  await expect(titulo(page, 'Hay 1 pendiente que coincide. ¿Lo cambio también?')).toBeVisible();
  await n.corregir('Verduras del martes', '5.3.02', true);
  await si(page).click();
  await expect(region(page)).toContainText('Ya no queda ninguno para cambiar.');
  await expect(si(page)).toHaveCount(0);
  await capturar(page, info, '17-ninguno');
});

test('#471 · ante un error no cambia ninguno, y reintentar no aplica dos veces', async ({ page }, info) => {
  const n = await prepararCaso(page);
  await ensenar(page, 'Hielo del local', 'hielo', n.cuenta('5.1.01').id);
  await expect(si(page)).toBeVisible();
  const reintentar = page.getByRole('button', { name: 'Probar de nuevo' });

  // Una falla de la base a mitad del cambio.
  const freno = `prueba_471_${randomUUID().replaceAll('-', '')}`;
  await conPostgres((bd) => bd.unsafe(`create function public.${freno}() returns trigger language plpgsql as $f$ begin
      if new.libro_id = '${n.libro}' then raise exception 'texto técnico de prueba'; end if; return new; end $f$;
    create trigger ${freno} before update on public.propuestas for each row execute function public.${freno}()`));
  try {
    await si(page).click();
    await expect(region(page).getByRole('alert')).toContainText('No se cambió ninguno. Hubo un problema al cambiar los 12 pendientes: siguen con la cuenta que tenían.');
    await expect(region(page)).not.toContainText('texto técnico');
    await capturar(page, info, '5-error');
  } finally {
    await conPostgres((bd) => bd.unsafe(`drop function public.${freno}() cascade`));
  }
  expect(await n.enCuenta('hielo', null)).toBe(12);

  // G5: si perdió el permiso mientras decidía, no cambia nada.
  const membresia = await conPostgres(async (bd) => {
    const [antes] = await bd`select rol, permisos from public.membresias where sujeto_id = ${n.sujeto}`;
    await bd`update public.membresias set rol = 'lectura', permisos = array['ver'] where sujeto_id = ${n.sujeto}`;
    return antes as { rol: string; permisos: string[] };
  });
  await reintentar.click();
  await expect(region(page).getByRole('alert')).toContainText('No se cambió ninguno.');
  await expect(region(page).getByRole('alert')).not.toContainText('Hubo un problema');
  await conPostgres((bd) => bd`update public.membresias set rol = ${membresia.rol}, permisos = ${membresia.permisos} where sujeto_id = ${n.sujeto}`);
  expect(await n.enCuenta('hielo', null)).toBe(12);

  // G4: el cambio se hace, pero la respuesta se pierde. Reintentar no lo repite.
  let cortar = true;
  await page.route('**/bandeja*', async (ruta) => {
    if (!cortar || ruta.request().method() !== 'POST') return ruta.continue();
    cortar = false;
    await ruta.fetch();
    return ruta.abort();
  });
  await reintentar.click();
  await expect(region(page).getByRole('alert')).toContainText('No sabemos si el cambio se hizo.');
  await capturar(page, info, '5-sin-respuesta');
  await reintentar.click();
  await expect(region(page), 'Reintentar con la misma clave devuelve el mismo resultado.').toContainText('Cambiaron 12 pendientes a 5.1.01');
  expect(await n.enCuenta('hielo', '5.1.01')).toBe(12);
  expect(await n.vecesAplicada()).toBe(1);
});

test('#471 · desde un movimiento de caja, con un solo pendiente y su cuenta de hoy', async ({ page }) => {
  const n = await preparar(page, [gasto('G1', 'Hielo en cubos'), gasto('G2', 'Hielo en rolito', 11)]);
  await n.importar('fudo_movimientos_caja', await fudoMovimientosCajaEjemplo([
    ['M-1', '12/12/2026', 'Egreso', '900,00', 'Hielo en cubos de urgencia', 'No'],
    ['M-2', '12/12/2026', 'Ingreso', '100,00', 'Devolución de hielo en cubos', 'No'],
  ]));
  await page.reload();
  await ensenar(page, 'Hielo en cubos de urgencia', 'hielo en cubos', n.cuenta('5.1.01').id);
  await expect(titulo(page, 'Hay 1 pendiente que coincide. ¿Lo cambio también?')).toBeVisible();
  await expect(region(page)).toContainText('es una salida de plata. Pasa a');
  await expect(region(page)).not.toContainText('corregido');
  await expect(region(page)).not.toContainText('1 pendientes');
  await page.getByRole('button', { name: 'Sí, cambiarlo' }).click();
  await expect(region(page)).toContainText('Cambió 1 pendiente a 5.1.01');
  await expect(region(page)).toContainText('Sigue sin confirmar: revisalo acá abajo.');

  await ensenar(page, 'Hielo en rolito', 'hielo', n.cuenta('5.3.02').id);
  await expect(region(page).getByRole('table')).toContainText(`5.1.01 ${n.cuenta('5.1.01').nombre}`);
  await page.getByRole('button', { name: 'No, dejarlo como está' }).click();
  await expect(region(page)).toContainText('El pendiente quedó como estaba.');
});

test('#471 · con más de 20 dice cuántos muestra del total', async ({ page }, info) => {
  const n = await preparar(page, [gasto('E', 'Leche del local', 25), ...Array.from({ length: 22 }, (_, i) => gasto(`L${i + 1}`, `Leche ${i + 1}`, i + 1))]);
  await ensenar(page, 'Leche del local', 'leche', n.cuenta('5.1.01').id);
  await expect(titulo(page, 'Hay 22 pendientes que coinciden. ¿Los cambio también?')).toBeVisible();
  await expect(region(page)).toContainText('Acá se ven hasta 20 de los 22. Si decís que sí, cambian los 22.');
  await page.getByRole('button', { name: 'Ver 20 de los 22' }).click();
  await expect(region(page).locator('tbody tr')).toHaveCount(20);
  await capturar(page, info, '2-mas-de-20');
  await si(page).click();
  await expect(region(page)).toContainText('Cambiaron 22 pendientes a 5.1.01');
});
