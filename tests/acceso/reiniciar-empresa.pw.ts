// #497 (458-B2c) · «Reiniciar la empresa»: menú, los pasos, la confirmación y los finales.
// Datos 100% inventados: Café Ejemplo, Bar Ejemplo, Luisa de Ejemplo, Bruno y Carla.
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { expect, test, type Browser, type Page, type Request, type TestInfo } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import type { TOTP } from 'otpauth';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';
import { authLocal, clavePublica } from './entorno';

test.use({ actionTimeout: 10_000, navigationTimeout: 30_000, locale: 'es-AR', viewport: { width: 1280, height: 900 } });
test.describe.configure({ timeout: 150_000 });

const OPCION = 'Reiniciar la empresa';
const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
const SECRETO = 'clave-inventada-para-pruebas-'.repeat(2);
const CORTE = /no sabemos si el reinicio llegó a hacerse/;
const interruptor = (prendido: boolean) => conPostgres((bd) => bd`
  update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = ${prendido}`);

// El servidor de siempre tiene el interruptor apagado. Este es otro, prendido, que vive solo lo que dura el archivo.
let servidor: ChildProcess;
let prendida: string;

test.beforeAll(async () => {
  const libre = createServer().listen(0, '127.0.0.1');
  await new Promise((listo) => { libre.once('listening', listo); });
  const { port } = libre.address() as AddressInfo;
  await new Promise((listo) => { libre.close(listo); });
  prendida = `http://127.0.0.1:${port}`;
  const base = new URL(process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
  base.username = 'finperz_motor';
  base.password = process.env.FINPERZ_TEST_MOTOR_CLAVE!;
  servidor = spawn('pnpm', ['--filter', '@finperz/web', 'exec', 'next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    detached: true, stdio: 'ignore',
    env: {
      ...process.env, NEXT_TELEMETRY_DISABLED: '1', FINPERZ_DATABASE_URL: base.href, FINPERZ_SUPABASE_URL: authLocal,
      FINPERZ_SUPABASE_PUBLIC_KEY: clavePublica, FINPERZ_PERMITIR_REINICIO: 'true', FINPERZ_INGRESO_GOOGLE: 'true',
      FINPERZ_REINICIO_SECRETO: SECRETO, FINPERZ_APP_URL: prendida,
    },
  });
  await expect.poll(() => fetch(`${prendida}/entrar`).then((r) => r.status, () => 0), { timeout: 60_000 }).toBe(200);
  await interruptor(true);
});

test.afterAll(async () => {
  await interruptor(false);
  try {
    if (servidor?.pid) process.kill(-servidor.pid);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; // Ya había terminado.
  }
});

/** Para armar un estado de partida que la app no deja hacer a mano. */
const sinProtecciones = (armar: (tx: TransaccionPrueba) => Promise<unknown>) => conPostgres((bd) => bd.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await armar(tx as TransaccionPrueba);
}));

async function pedir<T = Record<string, string>>(page: Page, direccion: string, datos: object): Promise<T> {
  const respuesta = await page.request.post(direccion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.ok(), `${direccion} ${respuesta.ok() ? '' : await respuesta.text()}`).toBe(true);
  return respuesta.json();
}
const operar = (page: Page, operacion: string, datos: object) => pedir(page, `/app/operaciones/${operacion}`, datos);

type Negocio = { sujeto: string; libro: string };
type Mundo = Awaited<ReturnType<typeof preparar>>;

/** Café Ejemplo abierto, con una venta, un retiro hacia «Mis finanzas» (que ya anotó la inversión inicial) y una regla desactivada. Bar Ejemplo, si se pide. */
async function preparar(page: Page, { conBar = false } = {}) {
  const cuenta = await completarIngreso(page);
  await operar(page, 'responder_vos', { nombre: 'Luisa de Ejemplo', profesionales: [] });
  await operar(page, 'responder_finanzas', { lleva_finanzas_personales: true, cuentas_personales: [], uso_mixto: [] });
  const negocio = await operar(page, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  const cafe: Negocio = { sujeto: negocio.sujeto_id, libro: negocio.libro_id };
  await operar(page, 'guardar_estructura', {
    sujeto_id: cafe.sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
    ...(conBar && { empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Bar Ejemplo' }] } }),
  });
  const personal = await operar(page, 'inicializar_mis_finanzas', {});
  await operar(page, 'guardar_mapa_cobro', { libro_id: cafe.libro });
  await operar(page, 'guardar_stock_inicial', { libro_id: cafe.libro, modo: 'despues' });
  await operar(page, 'abrir_libro', {
    libro_id: cafe.libro, fecha_arranque: HOY, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '10000000' }],
  });
  const cuentas = await conPostgres((bd) => bd<{ id: string; libro_id: string; codigo: string; rol: string | null }[]>`
    select id, libro_id, codigo, rol from public.cuentas where libro_id in (${cafe.libro}, ${personal.libro_id})`);
  const de = (libro: string, clave: string) => cuentas.find((c) => c.libro_id === libro && (c.codigo === clave || c.rol === clave))!.id;
  const [caja, ventas] = [de(cafe.libro, '1.1.01.01'), de(cafe.libro, '4.1.01')];
  await operar(page, 'registrar_asiento', {
    libro_id: cafe.libro, fecha: HOY, tipo: 'manual', motivo: 'Venta inventada',
    renglones: [{ cuenta_id: caja, debe: '5000,00' }, { cuenta_id: ventas, haber: '5000,00' }],
  });
  await operar(page, 'registrar_operacion_vinculada', {
    tipo: 'retiro', negocio_libro_id: cafe.libro, cuenta_negocio_id: caja, cuenta_personal_id: de(personal.libro_id, 'efectivo_personal'),
    fecha: HOY, monto_centavos: '2000000', monto_ganancia_centavos: '0', monto_devolucion_centavos: '2000000',
  });
  const [{ usuario }] = await conPostgres((bd) => bd<{ usuario: string }[]>`select id as usuario from auth.users where email = ${cuenta.email}`);
  await sinProtecciones((tx) => tx`insert into public.reglas (libro_id, patron, contrapartida_id, activa, aprobada_por)
    values (${cafe.libro}, 'feria inventada', ${ventas}, false, ${usuario})`);
  const [bar] = await conPostgres((bd) => bd<Negocio[]>`select s.id as sujeto, l.id as libro from public.sujetos s
    join public.membresias m on m.sujeto_id = s.id join public.libros l on l.sujeto_id = s.id where m.usuario_id = ${usuario} and s.nombre = 'Bar Ejemplo'`);
  return { ...cuenta, usuario, cafe, bar, personal: personal.libro_id, patrimonio: de(personal.libro_id, 'patrimonio_inicial') };
}

const archivada = async (sujeto: string) => (await conPostgres((bd) => bd<{ si: boolean }[]>`
  select archivado_en is not null as si from public.sujetos where id = ${sujeto}`))[0].si;
const reinicios = async (usuario: string) => (await conPostgres((bd) => bd<{ n: number }[]>`
  select count(*)::int as n from public.sujetos s join public.membresias m on m.sujeto_id = s.id
  where m.usuario_id = ${usuario} and s.archivado_en is not null`))[0].n;
const cerrarMes = (libro: string, usuario: string) => sinProtecciones((tx) => tx`
  insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
  values (${libro}, ${HOY.slice(0, 7) + '-01'}, 'ok', ${usuario}, 'persona', 'app', ${usuario}, 'Luisa de Ejemplo', now())`);

const titulo = (page: Page, nombre: string | RegExp) => page.getByRole('heading', { level: 1, name: nombre });
const boton = (page: Page, nombre: string) => page.getByRole('button', { name: nombre, exact: true });
const menu = (page: Page) => page.getByRole('navigation', { name: 'Menú del negocio' });
const esAccion = (pedido: Request) => pedido.method() === 'POST' && Boolean(pedido.headers()['next-action']);

/** El tema va en la página, no en el sistema. Se pone directo para no mover el foco que se está revisando. */
async function ponerTema(page: Page, tema: 'light' | 'dark') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate((valor) => { document.documentElement.dataset.theme = valor; }, tema);
}

/** Lo que tiene que cumplir cada estado, a 1280 y 390 px, en claro y oscuro. Deja las capturas. */
async function revisar(page: Page, info: TestInfo, estado: string, conFoco = true) {
  await expect(page.locator('h1')).toHaveCount(1);
  if (conFoco) await expect(page.locator('h1')).toBeFocused();
  const texto = await page.locator('.reinicio').innerText();
  expect(texto).not.toMatch(/se borra|se elimina|importaciones de fudo|que agregaste/i);
  for (const ancho of [1280, 390]) {
    await page.setViewportSize({ width: ancho, height: ancho === 1280 ? 900 : 844 });
    for (const tema of ['light', 'dark'] as const) {
      await ponerTema(page, tema);
      const fallas = await page.evaluate(() => {
        const lienzo = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        const rgba = (color: string) => {
          lienzo.clearRect(0, 0, 1, 1);
          lienzo.fillStyle = color;
          lienzo.fillRect(0, 0, 1, 1);
          return [...lienzo.getImageData(0, 0, 1, 1).data];
        };
        const luz = (color: number[]) => color.slice(0, 3).map((c) => c / 255)
          .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
        const fondo = (elemento: Element | null): number[] => {
          if (!elemento) return [255, 255, 255, 255];
          const color = rgba(getComputedStyle(elemento).backgroundColor);
          return color[3] > 250 ? color : fondo(elemento.parentElement);
        };
        const lista: string[] = [];
        if (document.documentElement.scrollWidth > window.innerWidth) lista.push('desborda');
        for (const e of document.querySelectorAll<HTMLElement>('.reinicio *')) {
          const { width, height } = e.getBoundingClientRect();
          if (!width || !height || e.closest('.solo-lectura')) continue;
          if (e.matches('button, a, input:not([type=radio]), .opcion') && height < 43.9) lista.push(`${e.textContent} mide ${height}`);
          if (![...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) continue;
          const [a, b] = [luz(rgba(getComputedStyle(e).color)), luz(fondo(e))].sort((x, y) => y - x);
          if ((a + 0.05) / (b + 0.05) < 4.5) lista.push(`${e.textContent} contrasta ${(a + 0.05) / (b + 0.05)}`);
        }
        return lista;
      });
      expect(fallas, `${estado} a ${ancho} px, ${tema}`).toEqual([]);
      await page.screenshot({ path: info.outputPath(`${estado}-${ancho}-${tema === 'light' ? 'claro' : 'oscuro'}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await ponerTema(page, 'light');
}

const abrir = async (page: Page, { libro }: Negocio) => {
  await page.goto(`${prendida}/configuracion/reiniciar?libro=${libro}`);
  await expect(titulo(page, OPCION)).toBeVisible();
};

async function hastaConfirmar(page: Page, negocio: Negocio, modo: 'Todo' | 'Solo los movimientos') {
  await abrir(page, negocio);
  await boton(page, 'Elegir qué reiniciar').click();
  await page.getByRole('radio', { name: modo }).check();
  // Ese paso vuelve a pedir las cantidades y los motivos. Hay que esperarlos: lo que la prueba cambie después no tiene que entrar ahí.
  const actualizada = page.waitForResponse((r) => {
    const { rsc, 'next-router-prefetch': previa } = r.request().headers();
    return Boolean(rsc) && !previa && new URL(r.url()).pathname === '/configuracion/reiniciar';
  });
  await boton(page, 'Ver qué sale').click();
  await (await actualizada).finished();
  await page.getByRole('radio', { name: 'Sí, los tengo' }).check();
  await boton(page, 'Seguir').click();
  await expect(titulo(page, 'Confirmá que sos vos')).toBeFocused();
}

/** Deja la confirmación que firma la vuelta de Google. Con otro secreto, no vale. */
async function firmarVuelta(page: Page, { usuario, cafe }: Mundo, token: string, { modo = 'todo', secreto = SECRETO } = {}) {
  const contenido = Buffer.from(JSON.stringify({ usuario, sujeto: cafe.sujeto, modo, vence: Date.now() + 300_000, token })).toString('base64url');
  await page.context().addCookies([{
    name: 'finperz-reinicio-google', value: `${contenido}.${createHmac('sha256', secreto).update(contenido).digest('base64url')}`,
    url: prendida, httpOnly: true, sameSite: 'Lax',
  }]);
}

/** La dirección no salteó nada: está en la portada y al seguir no hay ninguna opción elegida. */
async function desdeElPrincipio(page: Page) {
  await expect(titulo(page, OPCION), 'La dirección sola no saltea los pasos.').toBeVisible();
  await boton(page, 'Elegir qué reiniciar').click();
  await expect(titulo(page, '¿Qué querés reiniciar?')).toBeFocused();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
}

async function completar(page: Page, { contrasena, generador }: { contrasena?: string; generador: TOTP }, nombre: string) {
  await page.getByLabel(/^Escribí el nombre del negocio/).fill(nombre);
  if (contrasena) await page.getByLabel('Tu contraseña').fill(contrasena);
  await page.getByLabel('Código del autenticador').fill(generador.generate());
}

/** Anota el pedido final tal como sale de la pantalla, sin dejar que llegue. */
async function capturarPedido(page: Page, mundo: Mundo) {
  await hastaConfirmar(page, mundo.cafe, 'Todo');
  await completar(page, mundo, 'Café Ejemplo');
  let pedido: { headers: Record<string, string>; data: string } | undefined;
  await page.route('**/configuracion/reiniciar**', (ruta, r) => {
    if (!esAccion(r)) return ruta.continue();
    const { 'next-action': accion, 'content-type': tipo } = r.headers();
    pedido = { headers: { 'next-action': accion, 'content-type': tipo, accept: 'text/x-component' }, data: r.postData()! };
    return ruta.abort();
  });
  await boton(page, 'Reiniciar todo').click();
  await expect(page.getByText(CORTE)).toBeVisible();
  await page.unroute('**/configuracion/reiniciar**');
  return pedido!;
}
const repetir = (page: Page, origen: string, { headers, data }: Awaited<ReturnType<typeof capturarPedido>>) =>
  page.request.post(`${origen}/`, { headers: { ...headers, origin: origen }, data });

async function invitar(browser: Browser, duena: Page, sujeto: string, nombre: string, rol: 'contador' | 'lectura') {
  const page = await (await browser.newContext({ locale: 'es-AR', viewport: { width: 1280, height: 900 }, baseURL: test.info().project.use.baseURL })).newPage();
  const { email } = await completarIngreso(page, nombre);
  await pedir(duena, `/api/v1/sujetos/${sujeto}/invitaciones`, { correo: email });
  const [{ id }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.invitaciones where correo = ${email}`);
  await pedir(page, '/api/v1/invitaciones', { invitacion_id: id });
  if (rol === 'lectura') {
    await sinProtecciones((tx) => tx`update public.membresias set rol = 'lectura', especialidad = null, permisos = array['ver'] where sujeto_id = ${sujeto}
      and usuario_id = (select id from auth.users where email = ${email})`);
  }
  return page;
}

test('497 · Apagado por defecto: ni la persona dueña lo ve, la dirección no existe y el pedido se rechaza', async ({ page, baseURL }) => {
  const mundo = await preparar(page);
  await page.goto(`/bandeja?libro=${mundo.cafe.libro}`);
  await expect(menu(page).getByRole('link', { name: 'Personalizar menú' })).toBeVisible();
  await expect(menu(page).getByRole('link', { name: OPCION }), 'Sin prender el interruptor, la opción no aparece en el menú.').toHaveCount(0);
  // La espera de la app ya se mandó con 200: lo que cuenta es que se vea «no existe» y nada del reinicio.
  await page.goto(`/configuracion/reiniciar?libro=${mundo.cafe.libro}`);
  await expect(page.getByText('This page could not be found.')).toBeVisible();
  await expect(page.locator('.reinicio')).toHaveCount(0);

  const respuesta = await repetir(page, baseURL!, await capturarPedido(page, mundo));
  expect(await respuesta.text()).toContain('Reiniciar la empresa no está habilitado.');
  expect(await archivada(mundo.cafe.sujeto)).toBe(false);

  // Prendido en la app pero apagado en la base: se explica y no se puede seguir.
  await interruptor(false);
  try {
    await abrir(page, mundo.cafe);
    await expect(page.getByRole('alert').filter({ hasText: 'no está habilitado en esta base' })).toBeVisible();
    await expect(boton(page, 'Elegir qué reiniciar')).toHaveCount(0);
  } finally {
    await interruptor(true);
  }
});

test('497 · Quien no es dueño: sin opción en el menú, la dirección lo lleva al Inicio y el pedido se rechaza', async ({ page, browser }, info) => {
  const mundo = await preparar(page);
  const pedido = await capturarPedido(page, mundo);
  for (const [nombre, rol] of [['Bruno de Ejemplo', 'contador'], ['Carla de Ejemplo', 'lectura']] as const) {
    const otra = await invitar(browser, page, mundo.cafe.sujeto, nombre, rol);
    await otra.goto(`${prendida}/plan-de-cuentas?libro=${mundo.cafe.libro}`);
    await expect(menu(otra).getByRole('link', { name: 'Plan de cuentas' })).toBeVisible();
    await expect(menu(otra).getByRole('link', { name: OPCION }), 'Quien no es dueño no ve la opción en el menú.').toHaveCount(0);
    if (rol === 'contador') {
      for (const [ancho, alto] of [[1280, 900], [390, 844]]) {
        await otra.setViewportSize({ width: ancho, height: alto });
        if (ancho === 390) await otra.getByRole('button', { name: 'Menú', exact: true }).click();
        for (const tema of ['light', 'dark'] as const) {
          await ponerTema(otra, tema);
          await otra.screenshot({ path: info.outputPath(`13-no-es-dueno-${ancho}-${tema === 'light' ? 'claro' : 'oscuro'}.png`), fullPage: true });
        }
      }
    }
    await otra.goto(`${prendida}/configuracion/reiniciar?libro=${mundo.cafe.libro}`);
    await expect(otra).toHaveURL(`${prendida}/?sujeto=${mundo.cafe.sujeto}`);
    const respuesta = await repetir(otra, prendida, pedido);
    expect(await respuesta.text()).toMatch(/Solo la persona dueña puede reiniciar la empresa.*"estado":403/);
    await otra.context().close();
  }
  expect(await archivada(mundo.cafe.sujeto)).toBe(false);
});

test('497 · Elegir y ver qué sale: nada viene elegido, las cantidades son las reales y sin los archivos no se sigue', async ({ page }, info) => {
  const mundo = await preparar(page, { conBar: true });
  await page.goto(`${prendida}/bandeja?libro=${mundo.cafe.libro}`);
  const enlaces = menu(page).locator('.menu-lateral-seccion').last().getByRole('link');
  await expect(enlaces.last()).toHaveText(OPCION);
  await enlaces.last().click();
  await expect(titulo(page, OPCION)).toBeVisible();
  await expect(menu(page).getByRole('link', { name: OPCION })).toHaveAttribute('aria-current', 'page');
  await revisar(page, info, '06-entrada', false);

  await boton(page, 'Elegir qué reiniciar').click();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await revisar(page, info, '07-que-reiniciar');
  await boton(page, 'Ver qué sale').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Elegí qué querés reiniciar.' })).toBeVisible();
  await expect(page.getByRole('radiogroup')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('radio', { name: 'Solo los movimientos' })).toBeFocused();
  await revisar(page, info, '07-sin-elegir', false);

  await page.getByRole('radio', { name: 'Todo' }).check();
  await boton(page, 'Ver qué sale').click();
  await expect(titulo(page, 'Qué sale de Café Ejemplo')).toBeFocused();
  const cantidad = (etiqueta: string) => page.locator('.reinicio-cantidades div').filter({ has: page.getByText(etiqueta, { exact: true }) }).locator('dd');
  for (const etiqueta of ['Arqueos de caja', 'Agentes', 'Cuentas propias', 'Sucursales y turnos']) await expect(cantidad(etiqueta)).toHaveText(/^\d+$/);
  await expect(page.getByText(/Las otras personas pierden el acceso/)).toBeVisible();
  await revisar(page, info, '08-que-sale-todo');

  await boton(page, 'Volver').click();
  await page.getByRole('radio', { name: 'Solo los movimientos' }).check();
  await boton(page, 'Ver qué sale').click();
  await expect(cantidad('Movimientos')).toHaveText('3');
  await expect(cantidad('Importaciones')).toHaveText('0');
  await expect(cantidad('Cuentas propias')).toHaveCount(0);
  await expect(page.getByText(/^Se dan vuelta, con su fecha original.*: 2\.$/)).toBeVisible();
  const completarDespues = page.locator('.tarjeta').filter({ has: page.getByRole('heading', { name: 'Qué vas a tener que completar después' }) });
  await expect(completarDespues, 'Antes de confirmar se ve qué hay que completar después.').toContainText('feria inventada');
  await revisar(page, info, '08-que-sale-movimientos');
});

test('497 · Sin los archivos de Fudo no se puede seguir', async ({ page }, info) => {
  const mundo = await preparar(page);
  await abrir(page, mundo.cafe);
  await boton(page, 'Elegir qué reiniciar').click();
  await page.getByRole('radio', { name: 'Todo' }).check();
  await boton(page, 'Ver qué sale').click();
  await boton(page, 'Seguir').click();
  await expect(page.getByText('Contestá si guardaste tus archivos.')).toBeVisible();
  await page.getByRole('radio', { name: 'Todavía no' }).check();
  await boton(page, 'Seguir').click();
  await expect(page.getByText('Bajá los archivos desde Fudo y guardalos antes de seguir.'), 'Sin los archivos guardados no se pasa a confirmar.').toBeVisible();
  await expect(page.getByRole('radio', { name: 'Todavía no' })).toBeFocused();
  await expect(titulo(page, 'Qué sale de Café Ejemplo')).toBeVisible();
  await revisar(page, info, '08-sin-archivos', false);
});

test('497 · Solo los movimientos: datos mal, doble clic, corte de conexión, repetir y terminar', async ({ page }, info) => {
  const mundo = await preparar(page);
  await hastaConfirmar(page, mundo.cafe, 'Solo los movimientos');
  await revisar(page, info, '09-nombre-y-clave');
  const reiniciar = boton(page, 'Reiniciar los movimientos');

  await reiniciar.click();
  const nombre = page.getByLabel(/^Escribí el nombre del negocio/);
  await expect(nombre).toBeFocused();
  await expect(nombre).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('El código tiene 6 números.')).toBeVisible();
  await completar(page, { ...mundo, contrasena: 'clave-inventada-mal' }, 'Café Ejemplo');
  await reiniciar.click();
  await expect(page.getByRole('alert').filter({ hasText: 'La contraseña no es correcta. No se reinició nada.' })).toBeVisible();
  await expect(page.getByLabel('Tu contraseña')).toBeFocused();
  await expect(nombre).toHaveValue('Café Ejemplo');
  await revisar(page, info, '11-clave-incorrecta', false);
  expect(await reinicios(mundo.usuario)).toBe(0);

  // El primer envío llega y se guarda, pero la respuesta se pierde.
  const claves: string[] = [];
  let cortar = true;
  await page.route('**/configuracion/reiniciar**', async (ruta, pedido) => {
    if (!esAccion(pedido)) return ruta.continue();
    claves.push(/"clave_idempotencia":"([^"]+)"/.exec(pedido.postData()!)![1]);
    if (!cortar) return ruta.continue();
    cortar = false;
    await ruta.fetch();
    return ruta.abort();
  });
  await completar(page, mundo, 'Café Ejemplo');
  await reiniciar.dblclick();
  await expect(page.getByRole('alert').filter({ hasText: CORTE })).toBeVisible();
  expect(claves).toHaveLength(1);
  expect(await reinicios(mundo.usuario)).toBe(1);
  await expect(page.locator('.reinicio')).not.toContainText('No se reinició nada');
  await expect(boton(page, 'Volver')).toHaveCount(0);
  await revisar(page, info, '11-corte', false);

  await completar(page, mundo, 'Café Ejemplo');
  await reiniciar.click();
  await expect.poll(() => claves.length).toBe(2);
  expect(claves[1], 'Después de un corte se repite el mismo pedido.').toBe(claves[0]);
  await expect(titulo(page, 'Café Ejemplo quedó sin movimientos')).toBeFocused();
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((clave) => clave.startsWith('finperz-reinicio')))).toEqual([]);
  expect(await reinicios(mundo.usuario)).toBe(1);
  const nuevo = new URL(page.url()).searchParams.get('libro');
  expect(nuevo).not.toBe(mundo.cafe.libro);
  const [{ sujeto }] = await conPostgres((bd) => bd<{ sujeto: string }[]>`select sujeto_id as sujeto from public.libros where id = ${nuevo}`);
  await expect(page.getByText('En «Mis finanzas»: 2 movimientos dados vuelta y 0 propuestas descartadas.')).toBeVisible();
  await expect(menu(page).getByRole('link', { name: 'Bandeja' })).toHaveAttribute('href', `/bandeja?libro=${nuevo}`);
  await expect(page.getByRole('link', { name: 'Ir al Inicio' })).toHaveAttribute('href', `/?sujeto=${sujeto}`);
  await revisar(page, info, '12-terminado-movimientos');
  await page.getByRole('link', { name: 'Cargar fecha de inicio y saldos' }).click();
  await expect(page).toHaveURL(`${prendida}/empezar/primer-dia?sujeto=${sujeto}`);
  // Volver a la dirección de la empresa que ya salió lleva al Inicio.
  await page.goto(`${prendida}/configuracion/reiniciar?libro=${mundo.cafe.libro}`);
  await expect(page).not.toHaveURL(/configuracion/);
});

test('497 · Todo en la única empresa: al terminar, a la introducción', async ({ page }, info) => {
  const mundo = await preparar(page);
  // Un mes cerrado del negocio no frena; se avisa cuántos salen.
  await cerrarMes(mundo.cafe.libro, mundo.usuario);
  await hastaConfirmar(page, mundo.cafe, 'Todo');
  await completar(page, mundo, 'Café Ejemplo');
  await boton(page, 'Reiniciar todo').click();
  await expect(titulo(page, 'Café Ejemplo empieza de cero')).toBeFocused();
  expect(await archivada(mundo.cafe.sujeto)).toBe(true);
  await revisar(page, info, '16-terminado-todo-unica');
  await page.getByRole('link', { name: 'Empezar la introducción' }).click();
  await expect(page).toHaveURL(/\/empezar/);
});

test('497 · Todo en una empresa secundaria: la otra queda igual y no se ofrece la introducción', async ({ page }, info) => {
  const mundo = await preparar(page, { conBar: true });
  await hastaConfirmar(page, mundo.bar, 'Todo');
  await boton(page, 'Volver').click();
  await expect(page.getByText(/Tus otras empresas no se tocan/)).toBeVisible();
  await revisar(page, info, '08-que-sale-secundaria');
  await boton(page, 'Seguir').click();
  await completar(page, mundo, 'Bar Ejemplo');
  await boton(page, 'Reiniciar todo').click();
  await expect(titulo(page, 'Bar Ejemplo empieza de cero')).toBeFocused();
  expect([await archivada(mundo.bar.sujeto), await archivada(mundo.cafe.sujeto)]).toEqual([true, false]);
  await expect(page.getByRole('link', { name: 'Empezar la introducción' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Sumar como empresa adicional' })).toHaveAttribute('href', '/empezar/estructura');
  await revisar(page, info, '16-terminado-todo-secundaria');
  await page.getByRole('link', { name: 'Ir al Inicio' }).click();
  await expect(page).toHaveURL(`${prendida}/`);
  await expect(page.locator('main')).toContainText('Café Ejemplo');
});

test('497 · La dirección no saltea pasos: con modo solo o sin una vuelta de Google válida se empieza de nuevo', async ({ page }) => {
  const mundo = await preparar(page, { conBar: true });
  const direccion = `${prendida}/configuracion/reiniciar?libro=${mundo.cafe.libro}&modo=todo`;
  await page.goto(direccion);
  await desdeElPrincipio(page);
  for (const google of ['error', 'ok']) {
    await page.goto(`${direccion}&google=${google}`);
    await expect(page.getByText(/No pudimos confirmar con Google/)).toBeVisible();
    await desdeElPrincipio(page);
  }
  // Con contraseña, ni una confirmación bien firmada saltea los pasos.
  await firmarVuelta(page, mundo, 'token-inventado');
  await page.goto(`${direccion}&google=ok`);
  await desdeElPrincipio(page);

  // Sin empresa en la dirección, va a la primera de la que es dueña, y no pierde el aviso.
  await page.goto(`${prendida}/configuracion/reiniciar`);
  await expect(page).toHaveURL(`${prendida}/configuracion/reiniciar?libro=${mundo.bar.libro}`);
  await sinProtecciones((tx) => tx`update public.membresias set rol = 'lectura', especialidad = null, permisos = array['ver']
    where sujeto_id = ${mundo.bar.sujeto} and usuario_id = ${mundo.usuario}`);
  await page.goto(`${prendida}/configuracion/reiniciar?google=error`);
  await expect(page).toHaveURL(`${prendida}/configuracion/reiniciar?libro=${mundo.cafe.libro}&google=error`);
  await expect(page.getByText(/No pudimos confirmar con Google/)).toBeVisible();
});

test('497 · Con Google: sin contraseña, avisa si algo salió mal y confirma con la cuenta y el código', async ({ page }, info) => {
  const mundo = await preparar(page);
  // La sesión aparte que deja la vuelta de Google, sacada con la contraseña antes de quitársela a la cuenta.
  const { data } = await createClient(authLocal, clavePublica, { auth: { persistSession: false, autoRefreshToken: false } })
    .auth.signInWithPassword({ email: mundo.email, password: mundo.contrasena });
  await conPostgres((bd) => bd`update auth.identities set provider = 'google' where user_id = ${mundo.usuario}`);

  await hastaConfirmar(page, mundo.cafe, 'Todo');
  await expect(page.getByLabel('Tu contraseña')).toHaveCount(0);
  await expect(page.getByText(/Elegí tu cuenta de Google y escribí un código nuevo del autenticador\..*después de 5 minutos seguro que no/)).toBeVisible();
  await completar(page, { generador: mundo.generador }, 'Café Ejemplo');
  await boton(page, 'Reiniciar todo').click();
  await expect(page.getByText('Confirmá con Google antes de seguir.')).toBeVisible();
  await expect(boton(page, 'Volver a entrar con Google')).toBeFocused();

  const vuelta = `${prendida}/configuracion/reiniciar?libro=${mundo.cafe.libro}&modo=todo&google=`;
  await page.goto(`${vuelta}otra-cuenta`);
  await expect(page.getByText('Elegiste otra cuenta de Google. Elegí la misma con la que entrás a finperz.')).toBeVisible();
  await revisar(page, info, '10-google-otra-cuenta', false);
  await desdeElPrincipio(page);
  // Decir «ok» en la dirección no alcanza: hace falta la confirmación firmada.
  await page.goto(`${vuelta}ok`);
  await expect(page.getByText(/No pudimos confirmar con Google/)).toBeVisible();
  await desdeElPrincipio(page);
  // Tampoco una mal firmada, ni una de otro modo.
  for (const falla of [{ secreto: 'otra-clave-inventada-para-pruebas' }, { modo: 'movimientos' }]) {
    await firmarVuelta(page, mundo, data.session!.access_token, falla);
    await page.goto(`${vuelta}ok`);
    await desdeElPrincipio(page);
  }

  await firmarVuelta(page, mundo, data.session!.access_token);
  // Si la base lo tiene apagado, eso va primero aunque la vuelta sea válida.
  await interruptor(false);
  try {
    await page.goto(`${vuelta}ok`);
    await expect(page.getByRole('alert').filter({ hasText: 'no está habilitado en esta base' })).toBeVisible();
    await expect(titulo(page, OPCION)).toBeVisible();
    await expect(boton(page, 'Elegir qué reiniciar')).toHaveCount(0);
  } finally {
    await interruptor(true);
  }
  await page.goto(`${vuelta}ok`);
  await expect(page.getByText('Listo: confirmaste con Google.')).toBeVisible();
  await revisar(page, info, '10-google');
  await completar(page, { generador: mundo.generador }, 'Café Ejemplo');
  await boton(page, 'Reiniciar todo').click();
  await expect(titulo(page, 'Café Ejemplo empieza de cero')).toBeFocused();
});

test('497 · No se puede reiniciar: muestra todos los motivos, al entrar o al confirmar', async ({ page }, info) => {
  const mundo = await preparar(page);
  await hastaConfirmar(page, mundo.cafe, 'Todo');
  await cerrarMes(mundo.personal, mundo.usuario);
  await completar(page, mundo, 'Café Ejemplo');
  await boton(page, 'Reiniciar todo').click();
  await expect(titulo(page, 'No se puede reiniciar')).toBeFocused();
  await expect(page.locator('.reinicio').getByText('No se reinició nada.')).toHaveCount(1);
  expect(await archivada(mundo.cafe.sujeto)).toBe(false);

  await sinProtecciones(async (tx) => {
    const [{ id }] = await tx<{ id: string }[]>`select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
      where c.negocio_id = ${mundo.cafe.sujeto} and p.rol = 'inversion_negocios'`;
    const [{ asiento }] = await tx<{ asiento: string }[]>`insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (${mundo.personal}, 900, ${HOY}, 'manual', 'Carga a mano inventada', ${mundo.usuario}, 'persona', 'app') returning id as asiento`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
      (${asiento}, 1, ${id}, 700, 0, 'ARS'), (${asiento}, 2, ${mundo.patrimonio}, 0, 700, 'ARS')`;
  });
  await page.goto(`${prendida}/configuracion/reiniciar?libro=${mundo.cafe.libro}`);
  await expect(titulo(page, 'No se puede reiniciar')).toBeVisible();
  await expect(page.locator('.reinicio-lista li')).toHaveCount(2);
  await revisar(page, info, '15-no-se-puede');
  await expect(page.getByRole('link', { name: 'Volver', exact: true })).toHaveAttribute('href', `/?sujeto=${mundo.cafe.sujeto}`);
});
