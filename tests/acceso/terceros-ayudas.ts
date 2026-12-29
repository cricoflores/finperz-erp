// Lo que comparten las pruebas de clientes y proveedores (#490, #491 y #492). Datos 100% inventados: Café Ejemplo.
import { randomUUID } from 'node:crypto';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { conPostgres } from '../../packages/db/test/postgres';
import { completarIngreso, tokenDePrueba } from './ayudas';

const estructura = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const pantallas = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];

export async function pedir(page: Page, operacion: string, datos: object) {
  const respuesta = await page.request.post('/app/operaciones/' + operacion, {
    headers: { Authorization: 'Bearer ' + await tokenDePrueba(page), 'Idempotency-Key': randomUUID() }, data: datos,
  });
  expect(respuesta.status(), operacion + ' ' + (respuesta.status() === 200 ? '' : await respuesta.text())).toBe(200);
  return respuesta.json();
}

/** Para preparar datos sin pasar por la pantalla: va por el mismo comando de la base, con la sesión de la persona. */
export async function ordenar(page: Page, comando: string, datos: object) {
  const { sub, aal } = JSON.parse(Buffer.from((await tokenDePrueba(page)).split('.')[1], 'base64url').toString('utf8')) as { sub: string; aal: string };
  const claims = JSON.stringify({ sub, aal, role: 'authenticated', actor_tipo: 'persona', canal: 'app' });
  return conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local role authenticated`;
    await tx`select set_config('request.jwt.claims', ${claims}, true)`;
    const [{ respuesta }] = await tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
    return respuesta;
  }));
}

export async function prepararNegocio(page: Page, profesional?: string) {
  await completarIngreso(page, 'Titular Ejemplo');
  await pedir(page, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: profesional ? [{ correo: profesional }] : [] });
  await pedir(page, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await pedir(page, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await pedir(page, 'guardar_estructura', { sujeto_id: sujeto, estructura });
  await pedir(page, 'guardar_mapa_cobro', { libro_id: libro });
  await pedir(page, 'guardar_stock_inicial', { libro_id: libro, modo: 'despues' });
  await pedir(page, 'abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: '100000000' }],
  });
  const respuesta = await page.request.get(`/api/v1/libros/${libro}/cuentas`, { headers: { Authorization: 'Bearer ' + await tokenDePrueba(page) } });
  expect(respuesta.status()).toBe(200);
  const c = Object.fromEntries((await respuesta.json() as { id: string; codigo: string }[]).map((x) => [x.codigo, x.id]));
  const asiento = (fecha: string, motivo: string, debe: string, haber: string, importe: string) => pedir(page, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo, renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
  });
  const alta = (rol: 'cliente' | 'proveedor', nombre: string, extra: object = {}) =>
    ordenar(page, 'crear_tercero', { libro_id: libro, rol, nombre, ...extra }) as Promise<{ id: string; cuenta_id: string; cuenta_codigo: string }>;
  const mover = (tercero: string, tipo: 'cobro' | 'pago' | 'compra_sin_pagar', fecha: string, centavos: string) =>
    ordenar(page, 'registrar_movimiento_tercero', {
      libro_id: libro, tercero_id: tercero, tipo_movimiento: tipo, fecha, importe_centavos: centavos,
      cuenta_id: tipo === 'compra_sin_pagar' ? c['5.1.01'] : c['1.1.01.01'], ...(tipo === 'compra_sin_pagar' ? {} : { confirmar_exceso: true }),
    });
  return { sujeto, libro, c, asiento, alta, mover };
}
export type Negocio = Awaited<ReturnType<typeof prepararNegocio>>;

export const plano = async (l: Locator) => ((await l.textContent()) ?? '').replace(/\s+/g, ' ').trim();

/** Desborde, contraste de todo texto visible y captura, en las dos pantallas y los dos temas. */
export async function revisarPantalla(page: Page, zona: string, nombre: string, info: TestInfo) {
  for (const tema of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, tema);
    for (const pantalla of pantallas) {
      await page.setViewportSize(pantalla);
      const lugar = `${nombre}-${pantalla.width}-${tema === 'light' ? 'claro' : 'oscuro'}`;
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${lugar} sin desborde` }).toBeLessThanOrEqual(pantalla.width);
      await page.screenshot({ path: info.outputPath(`${lugar}.png`), animations: 'disabled', fullPage: true });
      const angostas = await page.locator(`${zona} :is(tbody td:nth-child(2), tfoot th)`).evaluateAll((celdas) => celdas.filter((c) => c.getBoundingClientRect().width < 120).length);
      expect(angostas, `${lugar}: el detalle del movimiento se lee sin partirse letra por letra`).toBe(0);
      const flojos = await page.locator(zona).evaluateAll((raices) => {
        const canales = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
        const luz = (color: number[]) => {
          const [r, g, b] = color.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const textos = raices.flatMap((raiz) => [...raiz.querySelectorAll<HTMLElement>('*')]).filter((el) => (
          el.getClientRects().length > 0 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())));
        if (textos.length === 0) return ['No hay textos para medir.'];
        return textos.flatMap((el) => {
          let fondo: HTMLElement | null = el;
          while (fondo && (canales(getComputedStyle(fondo).backgroundColor)[3] ?? 1) === 0) fondo = fondo.parentElement;
          const [a, b] = [luz(canales(getComputedStyle(el).color)), luz(canales(getComputedStyle(fondo ?? document.body).backgroundColor))].sort((x, y) => y - x);
          const razon = (a + 0.05) / (b + 0.05);
          return razon < 4.5 ? [`${el.textContent?.trim().slice(0, 40)}: ${razon.toFixed(2)}`] : [];
        });
      });
      expect(flojos, `${lugar} con contraste suficiente`).toEqual([]);
    }
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize(pantallas[0]);
}

/** El profesional invitado al preparar el negocio acepta y queda de solo lectura. */
export async function aceptarInvitacion(page: Page, sujeto: string) {
  const cabecera = { Authorization: 'Bearer ' + await tokenDePrueba(page) };
  const pendientes = await (await page.request.get('/api/v1/invitaciones', { headers: cabecera })).json() as { id: string; sujeto_id: string }[];
  const aceptada = await page.request.post('/api/v1/invitaciones', {
    headers: { ...cabecera, 'Idempotency-Key': randomUUID() }, data: { invitacion_id: pendientes.find((i) => i.sujeto_id === sujeto)!.id },
  });
  expect(aceptada.status()).toBe(201);
}
