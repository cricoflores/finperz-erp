// #209 · En /resultado ningún importe se parte en dos líneas ni se recorta, con importes inventados
// de 11 dígitos enteros, positivos y negativos, en escritorio y celular.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

async function prepararResultadoGrande(page: Page) {
  await completarIngreso(page, 'Titular Inventado 209');
  const headers = { Authorization: `Bearer ${await tokenDePrueba(page)}` };

  async function escribir(url: string, data: object, esperado = 200, metodo: 'post' | 'put' | 'patch' = 'post') {
    const res = await page.request[metodo](url, { headers: { ...headers, 'Idempotency-Key': randomUUID() }, data });
    expect(res.status(), res.ok() ? url : `${url}: ${await res.text()}`).toBe(esperado);
    return res.json();
  }
  const operar = (op: string, data: object) => escribir(`/app/operaciones/${op}`, data);

  await operar('responder_vos', { nombre: 'Titular Inventado 209', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, libro_id: libro } = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Inventado 209',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  await operar('guardar_estructura', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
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
  const cuentas = await (await page.request.get(`${api}/cuentas`, { headers })).json() as { id: string; codigo: string }[];
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;
  const caja = porCodigo('1.1.01.01');
  const ventas = porCodigo('4.1.01');
  const propinas = porCodigo('2.1.06.01');
  const gasto = porCodigo('5.3.01');
  const asiento = (fecha: string, motivo: string, renglones: object[]) =>
    escribir(`${api}/asientos`, { fecha, tipo: 'manual', motivo, renglones }, 201);
  const ONCE = '12345678901,00';
  const ONCE_MAS = '23456789012,00';

  // Noviembre: ingreso 23.456.789.012,00; egreso 12.345.678.901,00; neto positivo 11.111.110.111,00.
  // Propinas cobradas y repartidas de 12.345.678.901,00 para probar el indicador y su detalle.
  await asiento('2026-11-05', 'Venta inventada 209', [
    { cuenta_id: caja.id, debe: ONCE_MAS }, { cuenta_id: ventas.id, haber: ONCE_MAS },
  ]);
  await asiento('2026-11-06', 'Gasto inventado 209', [
    { cuenta_id: gasto.id, debe: ONCE }, { cuenta_id: caja.id, haber: ONCE },
  ]);
  await asiento('2026-11-07', 'Propinas cobradas inventadas 209', [
    { cuenta_id: caja.id, debe: ONCE }, { cuenta_id: propinas.id, haber: ONCE },
  ]);
  await asiento('2026-11-08', 'Propinas repartidas inventadas 209', [
    { cuenta_id: propinas.id, debe: ONCE }, { cuenta_id: caja.id, haber: ONCE },
  ]);
  // Diciembre: ingreso 12.345.678.901,00; egreso 23.456.789.012,00; neto negativo 11.111.110.111,00.
  await asiento('2026-12-05', 'Venta inventada diciembre 209', [
    { cuenta_id: caja.id, debe: ONCE }, { cuenta_id: ventas.id, haber: ONCE },
  ]);
  await asiento('2026-12-06', 'Gasto inventado diciembre 209', [
    { cuenta_id: gasto.id, debe: ONCE_MAS }, { cuenta_id: caja.id, haber: ONCE_MAS },
  ]);

  return { libro };
}

async function problemasDeImportes(page: Page) {
  return page.evaluate(() => {
    const problemas: string[] = [];
    const raiz = document.documentElement;
    if (raiz.scrollWidth > window.innerWidth) {
      problemas.push(`La página se desplaza horizontalmente: ${raiz.scrollWidth}px de ancho contra ${window.innerWidth}px visibles.`);
    }
    const montos = [...document.querySelectorAll<HTMLElement>('.monto')].filter((el) => el.getClientRects().length > 0);
    if (montos.length === 0) problemas.push('No se encontraron importes visibles en la pantalla.');
    for (const el of montos) {
      const texto = el.textContent?.trim() ?? '';
      const nodos = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      const rango = document.createRange();
      const tops: number[] = [];
      for (const nodo of nodos) {
        rango.selectNodeContents(nodo);
        for (const r of rango.getClientRects()) if (r.width > 1 && r.height > 1) tops.push(r.top);
      }
      tops.sort((a, b) => a - b);
      const lineas = tops.reduce((total, top, i) => (i === 0 || top - tops[i - 1] > 6 ? total + 1 : total), 0);
      if (lineas > 1) problemas.push(`«${texto}» se parte en ${lineas} líneas.`);
      const rect = el.getBoundingClientRect();
      if (rect.left < -0.5 || rect.right > window.innerWidth + 0.5) {
        problemas.push(`«${texto}» sale de la pantalla (${Math.round(rect.left)}..${Math.round(rect.right)} de ${window.innerWidth}px).`);
      }
      let contenedor = el.parentElement;
      while (contenedor && contenedor !== document.body) {
        const estilo = getComputedStyle(contenedor);
        if (['hidden', 'clip', 'auto', 'scroll'].includes(estilo.overflowX)) {
          const caja = contenedor.getBoundingClientRect();
          if (rect.left < caja.left - 0.5 || rect.right > caja.right + 0.5) {
            problemas.push(`«${texto}» queda recortado por «${contenedor.className || contenedor.tagName}».`);
          }
          if (contenedor.scrollWidth > contenedor.clientWidth + 1) {
            problemas.push(`«${texto}» obliga a desplazar «${contenedor.className || contenedor.tagName}» horizontalmente.`);
          }
          break;
        }
        contenedor = contenedor.parentElement;
      }
    }
    return problemas;
  });
}

test('#209 · En /resultado ningún importe de 11 dígitos se parte, se recorta ni desborda', async ({ page }, info) => {
  const { libro } = await prepararResultadoGrande(page);
  const casos = [
    { ancho: 1280, alto: 900 }, { ancho: 1440, alto: 900 }, { ancho: 390, alto: 844 }, { ancho: 375, alto: 812 },
  ];
  for (const { ancho, alto } of casos) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const mes of ['2026-11', '2026-12']) {
      await page.goto(`/resultado?libro=${encodeURIComponent(libro)}&mes=${mes}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const texto = mes === '2026-11' ? 'noviembre 2026' : 'diciembre 2026';
      await expect(page.getByRole('heading', { level: 1, name: new RegExp(texto, 'i') })).toBeVisible();
      await expect(page.locator('.res-propinas .mov-kpi')).toBeVisible();
      const problemas = await problemasDeImportes(page);
      expect(problemas, `A ${ancho}×${alto} en ${mes}`).toEqual([]);
      if (ancho === 1280 || ancho === 375) {
        await page.screenshot({ path: info.outputPath(`resultado-${mes}-${ancho}.png`), fullPage: true });
      }
    }
  }
});
