// #209 · En /resultado ningún importe se parte en dos líneas ni se recorta, y las palabras y
// códigos de cuenta de la tabla no se cortan a mitad. Todo con datos inventados, en escritorio y celular.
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
  const cuentas = await (await page.request.get(`${api}/cuentas`, { headers })).json() as { id: string; codigo: string; nombre: string }[];
  const porCodigo = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!;
  const caja = porCodigo('1.1.01.01');
  const ventas = porCodigo('4.1.01');
  const propinas = porCodigo('2.1.06.01');
  const gasto = porCodigo('5.3.01');
  const grupoVentas = porCodigo('4.1');
  const grupoGastos = porCodigo('5.3');
  // Cuentas propias de nombre largo inventadas, para comprobar que no se parten a mitad de palabra.
  const ventaLarga = await escribir(`/api/v1/cuentas/${grupoVentas.id}/subcuentas`, {
    nombre: 'Catering de celebraciones extraordinarias',
  }, 201) as { id: string; codigo: string; nombre: string };
  const gastoLargo = await escribir(`/api/v1/cuentas/${grupoGastos.id}/subcuentas`, {
    nombre: 'Mantenimiento preventivo extraordinario',
  }, 201) as { id: string; codigo: string; nombre: string };
  const asiento = (fecha: string, motivo: string, renglones: object[]) =>
    escribir(`${api}/asientos`, { fecha, tipo: 'manual', motivo, renglones }, 201);
  const ONCE = '12345678901,00';
  const ONCE_MAS = '23456789012,00';
  const SIETE = '1234567,00';
  const SIETE_MAS = '2345678,00';

  // Noviembre: importes de 11 dígitos enteros, positivos y negativos, en cuentas cortas y largas.
  // Ingresos 35.802.467.913,00; egresos 24.691.357.802,00; neto positivo 11.111.110.111,00.
  // Propinas cobradas y repartidas de 12.345.678.901,00 para probar el indicador y su detalle.
  await asiento('2026-11-05', 'Venta inventada 209', [
    { cuenta_id: caja.id, debe: ONCE_MAS }, { cuenta_id: ventas.id, haber: ONCE_MAS },
  ]);
  await asiento('2026-11-05', 'Catering inventado 209', [
    { cuenta_id: caja.id, debe: ONCE }, { cuenta_id: ventaLarga.id, haber: ONCE },
  ]);
  await asiento('2026-11-06', 'Gasto inventado 209', [
    { cuenta_id: gasto.id, debe: ONCE }, { cuenta_id: caja.id, haber: ONCE },
  ]);
  await asiento('2026-11-06', 'Mantenimiento inventado 209', [
    { cuenta_id: gastoLargo.id, debe: ONCE }, { cuenta_id: caja.id, haber: ONCE },
  ]);
  await asiento('2026-11-07', 'Propinas cobradas inventadas 209', [
    { cuenta_id: caja.id, debe: ONCE }, { cuenta_id: propinas.id, haber: ONCE },
  ]);
  await asiento('2026-11-08', 'Propinas repartidas inventadas 209', [
    { cuenta_id: propinas.id, debe: ONCE }, { cuenta_id: caja.id, haber: ONCE },
  ]);

  // Diciembre: importes de 11 dígitos enteros con neto negativo 11.111.110.111,00.
  await asiento('2026-12-05', 'Venta inventada diciembre 209', [
    { cuenta_id: caja.id, debe: ONCE }, { cuenta_id: ventas.id, haber: ONCE },
  ]);
  await asiento('2026-12-05', 'Catering inventado diciembre 209', [
    { cuenta_id: caja.id, debe: ONCE }, { cuenta_id: ventaLarga.id, haber: ONCE },
  ]);
  await asiento('2026-12-06', 'Gasto inventado diciembre 209', [
    { cuenta_id: gasto.id, debe: ONCE_MAS }, { cuenta_id: caja.id, haber: ONCE_MAS },
  ]);
  await asiento('2026-12-06', 'Mantenimiento inventado diciembre 209', [
    { cuenta_id: gastoLargo.id, debe: ONCE }, { cuenta_id: caja.id, haber: ONCE },
  ]);

  // Octubre: importes comunes de 7 dígitos enteros, también en las cuentas de nombre largo.
  // Ingresos 3.580.245,00; egresos 2.469.134,00; neto positivo 1.111.111,00.
  await asiento('2026-10-05', 'Venta común inventada 209', [
    { cuenta_id: caja.id, debe: SIETE_MAS }, { cuenta_id: ventas.id, haber: SIETE_MAS },
  ]);
  await asiento('2026-10-05', 'Catering común inventado 209', [
    { cuenta_id: caja.id, debe: SIETE }, { cuenta_id: ventaLarga.id, haber: SIETE },
  ]);
  await asiento('2026-10-06', 'Gasto común inventado 209', [
    { cuenta_id: gasto.id, debe: SIETE }, { cuenta_id: caja.id, haber: SIETE },
  ]);
  await asiento('2026-10-06', 'Mantenimiento común inventado 209', [
    { cuenta_id: gastoLargo.id, debe: SIETE }, { cuenta_id: caja.id, haber: SIETE },
  ]);
  await asiento('2026-10-07', 'Propinas cobradas comunes 209', [
    { cuenta_id: caja.id, debe: SIETE }, { cuenta_id: propinas.id, haber: SIETE },
  ]);
  await asiento('2026-10-08', 'Propinas repartidas comunes 209', [
    { cuenta_id: propinas.id, debe: SIETE }, { cuenta_id: caja.id, haber: SIETE },
  ]);

  return { libro };
}

async function problemasDeResultado(page: Page) {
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
      const rango = document.createRange();
      const tops: number[] = [];
      const textos = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let nodo = textos.nextNode(); nodo; nodo = textos.nextNode()) {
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

    // Ninguna palabra ni código de cuenta del informe se parte a mitad, en la tabla ni en la lista del celular.
    const tablas = [...document.querySelectorAll<HTMLElement>('.er-tabla, .er-telefono')].filter((el) => el.getClientRects().length > 0);
    if (tablas.length !== 1) problemas.push(`Se esperaba 1 vista del informe y hay ${tablas.length}.`);
    for (const tabla of tablas) {
      const nombreTabla = tabla.getAttribute('aria-label') ?? 'lista del celular';
      for (const celda of tabla.querySelectorAll<HTMLElement>('th, td, li')) {
        if (celda.getClientRects().length === 0) continue;
        const recorrido = document.createTreeWalker(celda, NodeFilter.SHOW_TEXT);
        for (let nodo = recorrido.nextNode(); nodo; nodo = recorrido.nextNode()) {
          const texto = nodo.textContent ?? '';
          for (const coincidencia of texto.matchAll(/\S+/g)) {
            const rango = document.createRange();
            const inicio = coincidencia.index ?? 0;
            rango.setStart(nodo, inicio);
            rango.setEnd(nodo, inicio + coincidencia[0].length);
            const tops: number[] = [];
            for (const r of rango.getClientRects()) {
              if (r.width <= 1 || r.height <= 1) continue;
              if (!tops.some((t) => Math.abs(t - r.top) <= 4)) tops.push(r.top);
            }
            if (tops.length > 1) {
              problemas.push(`En «${nombreTabla}», «${coincidencia[0]}» se parte a mitad de palabra en ${tops.length} líneas.`);
            }
          }
        }
      }
      let contenedor = tabla.closest<HTMLElement>('.er-marco');
      while (contenedor && contenedor !== document.body) {
        if (contenedor.scrollWidth > contenedor.clientWidth + 1) {
          problemas.push(`La tabla «${nombreTabla}» obliga a desplazar «${contenedor.className}» horizontalmente.`);
          break;
        }
        contenedor = contenedor.parentElement?.closest<HTMLElement>('.er-marco') ?? null;
      }
    }
    return problemas;
  });
}

// Espera la pantalla del mes y abre los renglones que tienen las cuentas de nombre largo.
async function abrirInforme(page: Page, mes: string) {
  await expect(page.getByText(`Estado de resultados, ${mes}.`)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Propinas del mes' })).toBeVisible();
  const informe = page.locator('.er-marco:visible, .er-telefono:visible');
  await informe.getByRole('button', { name: /Ventas de salón/ }).click();
  await informe.getByRole('button', { name: /Administrativos/ }).click();
  return informe;
}

test('#209 · En /resultado los importes, palabras y códigos de cuenta se leen enteros sin desbordar', async ({ page }, info) => {
  const { libro } = await prepararResultadoGrande(page);
  const casos = [
    { ancho: 1280, alto: 900 }, { ancho: 1440, alto: 900 }, { ancho: 390, alto: 844 }, { ancho: 375, alto: 812 },
  ];
  const meses = [
    { mes: '2026-11', nombre: 'noviembre 2026' },
    { mes: '2026-12', nombre: 'diciembre 2026' },
    { mes: '2026-10', nombre: 'octubre 2026' },
  ];
  const problemas: string[] = [];
  let visitado = false;
  for (const { ancho, alto } of casos) {
    await page.setViewportSize({ width: ancho, height: alto });
    for (const { mes, nombre } of meses) {
      await page.goto(`/resultado?libro=${encodeURIComponent(libro)}&mes=${mes}`);
      const informe = await abrirInforme(page, nombre);
      if (!visitado) {
        // La semántica de tabla está disponible para lectores de pantalla.
        const tabla = page.getByRole('table', { name: 'Estado de resultados' });
        await expect(tabla).toBeVisible();
        await expect(tabla.locator('thead').getByRole('columnheader')).toHaveCount(3);
        await expect(tabla.getByRole('cell').first()).toBeVisible();
        visitado = true;
      }
      await expect(informe.getByText('Mantenimiento preventivo extraordinario')).toBeVisible();
      await expect(informe.getByText('Catering de celebraciones extraordinarias')).toBeVisible();
      for (const problema of await problemasDeResultado(page)) {
        problemas.push(`${ancho}×${alto} ${mes}: ${problema}`);
      }
      if (ancho === 1280 || ancho === 375) {
        await page.screenshot({ path: info.outputPath(`resultado-${mes}-${ancho}.png`), fullPage: true });
      }
    }
  }
  expect(problemas, 'Resultado con importes y nombres inventados').toEqual([]);

  // Captura de celular en modo oscuro, con los mismos datos inventados.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/resultado?libro=${encodeURIComponent(libro)}&mes=2026-11`);
  await abrirInforme(page, 'noviembre 2026');
  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.er-tel-detalle').first()).toBeVisible();
  expect(
    await problemasDeResultado(page),
    'A 375×812 en 2026-11, modo oscuro',
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath('resultado-2026-11-375-oscuro.png'), fullPage: true });
});
