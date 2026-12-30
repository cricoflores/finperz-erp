// R1.1 · Ensayo previo del cierre de noviembre con los 3 .xlsx inventados del repo.
// Recorre la UI real: Importar Fudo -> Configuración de Fudo -> Bandeja -> Cierre -> Aprobación TOTP (aal2).
// Mide los tiempos por paso. Única llamada por API: el arqueo, a la espera de su pantalla web.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { CUADRO_ESPERADO } from '../../fixtures/fudo-mes-ejemplo/generar';
import { completarIngreso, tokenDePrueba } from './ayudas';

test.use({ locale: 'es-AR' });

const FIXTURES = path.join(process.cwd(), 'fixtures', 'fudo-mes-ejemplo');
const archivo = (nombre: string) => ({
  name: nombre,
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  buffer: readFileSync(path.join(FIXTURES, nombre)),
});
const pesos = (centavos: number) => {
  const abs = Math.abs(centavos);
  const enteros = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${centavos < 0 ? '− ' : ''}$ ${enteros},${String(abs % 100).padStart(2, '0')}`;
};

test('R1.1 · ensaya el cierre de noviembre con Fudo inventado, mide tiempos y bloquea el mes con TOTP', async ({ page }, info) => {
  test.setTimeout(10 * 60_000);
  const { generador } = await completarIngreso(page, 'Titular Ejemplo');
  const token = await tokenDePrueba(page);
  const cabeceras = () => ({ Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() });
  const operar = async (op: string, data: object) => {
    const respuesta = await page.request.post('/app/operaciones/' + op, { headers: cabeceras(), data });
    expect(respuesta.status(), op + ' ' + (respuesta.ok() ? '' : await respuesta.text())).toBe(200);
    return respuesta.json();
  };

  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const n = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana',
    datos_fiscales: 'ahora',
    fiscal: {
      cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo',
      categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
    },
  });
  const base = '/api/v1/libros/' + n.libro_id;
  await operar('guardar_estructura', {
    sujeto_id: n.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: [], billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo', 'mercado_pago_qr'],
      ecommerce: [], delivery: ['pedidosya'],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: n.libro_id });
  await operar('guardar_stock_inicial', { libro_id: n.libro_id, modo: 'total', total_centavos: '25000000' });
  await operar('abrir_libro', {
    libro_id: n.libro_id, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: String(CUADRO_ESPERADO.cajaInicialCentavos) }],
  });
  const listado = await page.request.get(base + '/cuentas', { headers: cabeceras() });
  const cuentas = await listado.json() as { codigo: string; id: string }[];
  const cuenta = (codigo: string) => {
    const encontrada = cuentas.find((c) => c.codigo === codigo);
    if (!encontrada) throw new Error('Falta la cuenta ' + codigo);
    return encontrada.id;
  };

  const tiempos = { importacion: 0, medios: 0, bandeja: 0, cierre: 0, aprobacion: 0 };
  async function medir<T>(paso: keyof typeof tiempos, accion: () => Promise<T>): Promise<T> {
    const desde = Date.now();
    try { return await accion(); } finally { tiempos[paso] += Date.now() - desde; }
  }
  const pendientes = async () => {
    const res = await page.request.get(base + '/propuestas?estado=pendiente', { headers: cabeceras() });
    expect(res.status()).toBe(200);
    return await res.json() as { id: string; concepto: string }[];
  };
  const asientos = async () => {
    const res = await page.request.get(base + '/asientos', { headers: cabeceras() });
    expect(res.status()).toBe(200);
    return await res.json() as unknown[];
  };
  async function subir(paso: string, nombreArchivo: string, propuestas: number) {
    const entrada = page.getByLabel(`Archivo de ${paso} de Fudo`);
    await expect(entrada).toBeEnabled(); // setInputFiles no espera a que el campo se active.
    await entrada.setInputFiles(archivo(nombreArchivo));
    await page.getByRole('button', { name: `Importar ${paso.toLowerCase()}`, exact: true }).click();
    await expect(page.locator('[data-resultado-fudo="true"] dl dd').first()).toHaveText(String(propuestas));
  }
  async function resolverBotones(nombreBoton: string) {
    let clics = 0;
    const botones = page.getByRole('button', { name: nombreBoton, exact: true });
    for (let restantes = await botones.count(); restantes > 0; restantes = await botones.count()) {
      await botones.first().click();
      clics += 1;
      await expect.poll(() => botones.count()).toBeLessThan(restantes);
    }
    return clics;
  }
  async function corregirArticulos(texto: string, cuentaId: string) {
    const articulos = page.getByRole('article').filter({ hasText: texto });
    for (let restantes = await articulos.count(); restantes > 0; restantes = await articulos.count()) {
      const articulo = articulos.first();
      await articulo.getByRole('button', { name: 'Corregir' }).click();
      await articulo.getByLabel('Cuenta', { exact: true }).selectOption(cuentaId);
      await articulo.getByRole('button', { name: 'Guardar y confirmar' }).click();
      await expect.poll(() => articulos.count()).toBeLessThan(restantes);
    }
  }

  const inicio = Date.now();

  await medir('importacion', async () => {
    await page.goto(`/importar/fudo?libro=${n.libro_id}`);
    await expect(page.getByRole('heading', { name: 'Paso 1 · Ventas' })).toBeVisible();
    await subir('Ventas', 'ventas-noviembre-ejemplo.xlsx', 40);
    await expect(page.locator('[data-resultado-fudo="true"]')).toContainText('Faltan asignar medios de pago');
    await page.getByRole('button', { name: 'Seguir: gastos' }).click();
    await subir('Gastos', 'gastos-noviembre-ejemplo.xlsx', 8);
    await page.getByRole('button', { name: 'Seguir: movimientos de caja' }).click();
    await subir('Movimientos de caja', 'movimientos-caja-noviembre-ejemplo.xlsx', 1);

    // G4: reimportar el mismo .xlsx desde la UI no duplica propuestas ni asientos.
    const antesPropuestas = (await pendientes()).length;
    const antesAsientos = (await asientos()).length;
    expect(antesPropuestas).toBe(40 + 8 + 1);
    await page.goto(`/importar/fudo?libro=${n.libro_id}`);
    await subir('Ventas', 'ventas-noviembre-ejemplo.xlsx', 0);
    const repetido = page.locator('[data-resultado-fudo="true"]');
    await expect(repetido).toContainText(/ya se importó/i);
    await expect(repetido).toContainText('Importación anterior');
    expect((await pendientes()).length).toBe(antesPropuestas);
    expect((await asientos()).length).toBe(antesAsientos);
  });

  // G2/R1.3 antes de resolver medios: el cierre muestra lo que falta y no habilita aprobar.
  await medir('cierre', async () => {
    await page.goto(`/cierre?libro=${n.libro_id}&mes=2026-11`);
    await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
    await expect(page.getByText('Lo que falta', { exact: true })).toBeVisible();
    await expect(page.getByText(/Medios sin asignar:/)).toBeVisible();
    await expect(page.getByText('Ventas del libro contra Fudo, sin propinas').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aprobar y bloquear noviembre' })).toHaveCount(0);
  });

  await medir('medios', async () => {
    await page.goto(`/configuracion/fudo?libro=${n.libro_id}`);
    await expect(page.getByRole('heading', { name: 'Configuración de Fudo' })).toBeVisible();
    const asignar = async (nombreMedio: string, cuentaId: string, canal: string) => {
      const form = page.locator(`form[data-medio="${nombreMedio}"]`);
      await expect(form).toHaveAttribute('data-estado', 'pendiente');
      await form.getByLabel('Destino').selectOption(cuentaId);
      await form.getByLabel('Canal').selectOption(canal);
      await form.getByRole('button', { name: 'Guardar' }).click();
      await expect(form).toHaveAttribute('data-estado', 'asignado');
    };
    await asignar('Efectivo', cuenta('1.1.01.01'), 'salon');
    await asignar('Mercado Pago QR', cuenta('1.1.01.06.50'), 'salon');
    await asignar('Billetera Nueva Ejemplo', cuenta('1.1.01.06.50'), 'salon');
    await asignar('PedidosYa', cuenta('1.1.01.06.05'), 'delivery');
    await expect(page.getByText('Control del cierre en Esperando.')).toHaveCount(0);
  });

  await medir('bandeja', async () => {
    await page.goto(`/bandeja?libro=${n.libro_id}&mes=2026-11`);
    await expect(page.getByRole('heading', { name: 'Bandeja', exact: true })).toBeVisible();

    // Propinas de Fudo: ambas de Mercado Pago frenan hasta responder.
    expect(await resolverBotones('Confirmar que la propina se toma de Mercado Pago')).toBe(2);

    // Gastos repetidos: regla por proveedor y regla por comentario; el último se corrige.
    const verdes = page.getByRole('article').filter({ hasText: 'Verdulería Ejemplo' });
    expect(await verdes.count()).toBe(4);
    await verdes.first().getByRole('button', { name: 'Enseñar una regla' }).click();
    await verdes.first().getByLabel('Cuando').selectOption('proveedor');
    await expect(verdes.first().getByLabel('Proveedor')).toHaveValue('Verdulería Ejemplo');
    await verdes.first().getByLabel('Va a la cuenta').selectOption(cuenta('5.1.01'));
    await verdes.first().getByRole('button', { name: 'Guardar la regla y confirmar' }).click();
    await page.getByRole('button', { name: 'No, dejarlos como están' }).click();
    await expect.poll(() => verdes.count()).toBeLessThan(4);
    await corregirArticulos('Verdulería Ejemplo', cuenta('5.1.01'));

    const limpieza = page.getByRole('article').filter({ hasText: 'Limpieza Ejemplo' });
    expect(await limpieza.count()).toBe(3);
    await limpieza.first().getByRole('button', { name: 'Enseñar una regla' }).click();
    await limpieza.first().getByLabel('Cuando').selectOption('comentario');
    await limpieza.first().getByLabel('Texto del comentario').fill('Detergente');
    await limpieza.first().getByLabel('Va a la cuenta').selectOption(cuenta('5.3.04'));
    await limpieza.first().getByRole('button', { name: 'Guardar la regla y confirmar' }).click();
    await page.getByRole('button', { name: 'No, dejarlos como están' }).click();
    await expect.poll(() => limpieza.count()).toBeLessThan(3);
    await corregirArticulos('Limpieza Ejemplo', cuenta('5.3.04'));

    const energia = page.getByRole('article').filter({ hasText: 'Energía Ejemplo' });
    await expect(energia).toHaveCount(1);
    await energia.getByRole('button', { name: 'Corregir' }).click();
    await energia.getByLabel('Cuenta', { exact: true }).selectOption(cuenta('5.3.02'));
    await energia.getByRole('button', { name: 'Guardar y confirmar' }).click();
    await expect(energia).toHaveCount(0);

    // Resúmenes diarios: los 29 días con ventas (el 10/11 no tiene movimientos), en un solo lote.
    await expect(page.getByRole('button', { name: 'Confirmar el resumen del día' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Seleccionar todos los días listos' }).click();
    await expect(page.getByRole('button', { name: 'Quitar selección' })).toBeVisible();
    await page.getByRole('button', { name: 'Elegir días y confirmar' }).click();
    await expect(page.getByRole('heading', { name: 'Elegir días y confirmar' })).toBeVisible();
    const fuera = page.locator('.confirmacion-fuera');
    await expect(fuera).toContainText('19 días que no están a la vista');
    const casillaFuera = fuera.getByRole('checkbox');
    await expect(casillaFuera).not.toBeChecked();
    const confirmarDias = page.getByRole('button', { name: 'Confirmar 29 días' });
    await expect(confirmarDias).toBeDisabled();
    await casillaFuera.check();
    await expect(confirmarDias).toBeEnabled();
    await confirmarDias.click();
    await expect(page.getByRole('heading', { name: 'Resultado de la confirmación' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Confirmados' })).toContainText('29 días');
    await page.getByRole('button', { name: 'Volver a la bandeja' }).click();
    await expect(page.getByRole('heading', { name: 'Bandeja', exact: true })).toBeVisible();
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('article')).toContainText('Retiro del titular');
    expect((await pendientes()).map((p) => p.concepto)).toEqual([expect.stringContaining('Retiro del titular')]);
  });

  // Segunda comprobación G2/R1.3: con el retiro pendiente todavía no deja aprobar.
  await medir('cierre', async () => {
    await page.goto(`/cierre?libro=${n.libro_id}&mes=2026-11`);
    await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
    await expect(page.getByText('Lo que falta', { exact: true })).toBeVisible();
    await expect(page.getByText('Bandeja de revisión vacía', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aprobar y bloquear noviembre' })).toHaveCount(0);
  });

  await medir('bandeja', async () => {
    await page.goto(`/bandeja?libro=${n.libro_id}&mes=2026-11`);
    const retiro = page.getByRole('article').filter({ hasText: 'Retiro del titular' });
    await expect(retiro).toHaveCount(1);
    await retiro.getByRole('button', { name: 'Corregir' }).click();
    await retiro.getByLabel('Cuenta', { exact: true }).selectOption(cuenta('3.1.02.01'));
    await retiro.getByRole('button', { name: 'Guardar y confirmar' }).click();
    await expect(page.getByText('No queda nada para revisar.')).toBeVisible();

    // Punto de reemplazo: cuando exista la pantalla web de arqueo, esta llamada por API pasa a la UI.
    const arqueo = await page.request.post('/app/operaciones/registrar_arqueo_caja', {
      headers: cabeceras(),
      data: {
        libro_id: n.libro_id, fecha: CUADRO_ESPERADO.arqueo.fecha,
        saldo_contado_centavos: String(CUADRO_ESPERADO.saldoFinalCajaCentavos),
        motivo: CUADRO_ESPERADO.arqueo.motivo,
      },
    });
    expect(arqueo.status(), await arqueo.text()).toBe(200);
    expect(await arqueo.json()).toMatchObject({
      diferencia_centavos: String(CUADRO_ESPERADO.arqueo.diferenciaCentavos),
    });
  });

  await medir('cierre', async () => {
    await page.goto(`/cierre?libro=${n.libro_id}&mes=2026-11`);
    await page.getByRole('button', { name: 'Cerrar noviembre', exact: true }).click();
    await expect(page.getByText('Listo para aprobar', { exact: true })).toBeVisible();
    const controles = page.locator('.cierre-controles li');
    const controlesEsperados = [
      ['Caja del libro contra Fudo, día por día', 'Completo'],
      ['Caja administración sin días en negativo', 'Completo'],
      ['Ventas del libro contra Fudo, sin propinas', 'Completo'],
      ['Bandeja de revisión vacía', 'Completo'],
      ['Arqueos con motivo', 'Completo'],
      ['Stock de fin de mes contado', 'Revisar'],
    ] as const;
    await expect(controles, 'Los controles del cierre van en este orden.').toHaveCount(controlesEsperados.length);
    for (const [i, [titulo, estado]] of controlesEsperados.entries()) {
      await expect(controles.nth(i).locator('strong')).toHaveText(titulo);
      await expect(controles.nth(i).getByRole('status')).toHaveText(estado);
    }
    // El stock sin contar avisa, pero no frena la aprobación (#485).
    await expect(controles.nth(5)).toContainText(/Falta contar: Mercaderías e insumos\./);
    await expect(page.getByText('Lo que falta', { exact: true })).toHaveCount(0);
    const ventas = pesos(CUADRO_ESPERADO.ventasTotalesSinPropinasCentavos);
    await expect(page.getByText(`Libro: ${ventas} · Fudo: ${ventas}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aprobar y bloquear noviembre' })).toBeVisible();
  });

  await medir('aprobacion', async () => {
    const codigo = page.getByLabel('Código del autenticador');
    await expect(codigo).toBeVisible();
    const vigentes = [-30_000, 0, 30_000].map((lapso) => generador.generate({ timestamp: Date.now() + lapso }));
    await codigo.fill(['000000', '000001', '000002', '000003'].find((valor) => !vigentes.includes(valor))!);
    await page.getByRole('button', { name: 'Aprobar y bloquear noviembre' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'El código del autenticador no es válido' })).toBeVisible();
    await codigo.fill(generador.generate());
    await page.getByRole('button', { name: 'Aprobar y bloquear noviembre' }).click();
    await expect(page.getByText('Noviembre está bloqueado', { exact: true })).toBeVisible();
    await expect(page.getByText(/Aprobado por Titular Ejemplo/)).toBeVisible();
    await page.reload();
    await expect(page.getByText('Noviembre está bloqueado', { exact: true })).toBeVisible();
    await expect(page.getByText(/Aprobado por Titular Ejemplo/)).toBeVisible();
  });

  // G2: con noviembre bloqueado, se rechaza cargar un movimiento y también importar un archivo nuevo de noviembre.
  const cerrado = await page.request.post('/app/operaciones/registrar_asiento', {
    headers: cabeceras(),
    data: {
      libro_id: n.libro_id, fecha: '2026-11-29', tipo: 'manual', motivo: 'Movimiento con el mes cerrado',
      renglones: [{ cuenta_id: cuenta('5.3.07'), debe: '100' }, { cuenta_id: cuenta('1.1.01.01'), haber: '100' }],
    },
  });
  expect(cerrado.status()).toBe(409);
  expect((await cerrado.json() as { error: string }).error).toMatch(/cerrado/i);
  const libroCerrado = new ExcelJS.Workbook();
  await libroCerrado.xlsx.load(readFileSync(path.join(FIXTURES, 'movimientos-caja-noviembre-ejemplo.xlsx')) as unknown as ExcelJS.Buffer);
  // #312: un mismo Id con fecha distinta se informa como diferencia; para probar el día cerrado va un Id nuevo.
  libroCerrado.getWorksheet('Movimientos de caja')!.getCell('A5').value = 'M-20261129-01';
  libroCerrado.getWorksheet('Movimientos de caja')!.getCell('B5').value = '29/11/2026';
  await page.goto(`/importar/fudo?libro=${n.libro_id}`);
  await page.getByRole('button', { name: 'No tengo este archivo' }).click();
  await expect(page.getByRole('heading', { name: 'Paso 2 · Gastos' })).toBeVisible();
  await page.getByRole('button', { name: 'No tengo este archivo' }).click();
  await page.getByLabel('Archivo de Movimientos de caja de Fudo').setInputFiles({
    name: 'movimientos-mes-cerrado.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await libroCerrado.xlsx.writeBuffer()),
  });
  await page.getByRole('button', { name: 'Importar movimientos de caja' }).click();
  const resultadoCerrado = page.locator('[data-resultado-fudo="true"]');
  await expect(resultadoCerrado.locator('dl dd').first()).toHaveText('0');
  await expect(resultadoCerrado).toContainText('períodos cerrados');
  await expect(resultadoCerrado).not.toContainText('Entraron 0 propuestas nuevas');
  await expect(resultadoCerrado).not.toContainText('Todos los movimientos de este archivo ya estaban cargados');

  // Cuadre final contra el cuadro de saldos al centavo.
  const saldo = async (codigo: string) => {
    const res = await page.request.get(`${base}/cuentas/${cuenta(codigo)}/saldo?fecha=2026-11-30`, { headers: cabeceras() });
    expect(res.status(), codigo).toBe(200);
    return BigInt((await res.json() as { saldo_centavos: string }).saldo_centavos);
  };
  expect(await saldo('1.1.01.01')).toBe(BigInt(CUADRO_ESPERADO.saldoFinalCajaCentavos));
  expect(await saldo('1.1.01.06.50')).toBe(BigInt(CUADRO_ESPERADO.saldosMediosCentavos['1.1.01.06.50']));
  expect(await saldo('1.1.01.06.05')).toBe(BigInt(CUADRO_ESPERADO.saldosMediosCentavos['1.1.01.06.05']));
  expect(-(await saldo('4.1.01'))).toBe(BigInt(CUADRO_ESPERADO.ventasSalonCentavos));
  expect(-(await saldo('4.1.02'))).toBe(BigInt(CUADRO_ESPERADO.ventasDeliveryCentavos));
  expect(await saldo('2.1.06.01')).toBe(0n);
  // Mercaderías queda solo con el stock inicial; las compras de Verdulería van al gasto 5.1.01.
  expect(await saldo('1.1.06.01')).toBe(25_000_000n);
  for (const codigo of ['5.1.01', '5.3.04', '5.3.02']) {
    expect(await saldo(codigo)).toBe(BigInt(CUADRO_ESPERADO.gastosPorCuentaCentavos[codigo] ?? 0));
  }
  expect(await saldo('3.1.02.01')).toBe(BigInt(CUADRO_ESPERADO.retiroTitularCentavos));
  expect(await saldo('5.6.01')).toBe(BigInt(-CUADRO_ESPERADO.arqueo.diferenciaCentavos));

  const total = Date.now() - inicio;
  const resumen = { ...tiempos, total };
  console.log('R1.1 · tiempos del ensayo previo (ms): ' + JSON.stringify(resumen));
  await info.attach('tiempos-r1-1.json', {
    body: Buffer.from(JSON.stringify(resumen, null, 2)), contentType: 'application/json',
  });
  expect(total, 'El recorrido completo debe quedar holgadamente por debajo de 15 minutos').toBeLessThan(15 * 60_000);
  expect(Object.values(tiempos).every((ms) => ms > 0)).toBe(true);
});
