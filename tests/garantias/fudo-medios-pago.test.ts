// R1-A (#85): medios de pago por negocio e importador determinista de Fudo.
// Garantías G3, G4, G5, G6, G8 y criterio R1.7, con sus controles negativos.
// Todos los datos son inventados ("Café Ejemplo").
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as aprobar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { GET as listarAsientos } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PUT as fijarArranque } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { GET as listarMedios, PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { GET as pendientesCierre } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import {
  fudoGastoNegativoEjemplo,
  fudoGastosEjemplo,
  fudoMovimientosCajaEjemplo,
  fudoVentaEliminadaConPagoVigente,
  fudoVentasConMedioNuevo,
  fudoVentasConMesCerrado,
  fudoVentasInicial,
  fudoVentasSoloMesCerrado,
} from '../../fixtures/fudo-ejemplo';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

let dueno: Sesion;
let contador: Sesion;
let tercero: Sesion;
let sujetoId: string;
let libroId: string;
let cuentaNoImputableId: string;
let archivoVentasInicial: Uint8Array;
const cuentas = new Map<string, string>();
const cuenta = (codigo: string): string => {
  const id = cuentas.get(codigo);
  if (!id) throw new Error(`No está la cuenta ${codigo}.`);
  return id;
};

type PropuestaBandeja = {
  id: string;
  concepto: string;
  fecha: string;
  cuenta_origen_id: string;
  contrapartida_id: string | null;
  asiento_id: string | null;
};

function aBase64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString('base64');
}

function subirFudo(
  sesion: Sesion,
  formato: 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja',
  nombre_archivo: string,
  bytes: Uint8Array,
  clave = randomUUID(),
) {
  return importarFudoRuta(solicitud(sesion.token, `/libros/${libroId}/importaciones/fudo`, 'POST', {
    formato,
    nombre_archivo,
    contenido_base64: aBase64(bytes),
  }, clave), contexto(libroId));
}

function guardarMedio(
  sesion: Sesion,
  datos: { nombre: string; tipo_destino: 'cuenta' | 'cuenta_corriente_clientes'; cuenta_id?: string | null; canal: 'salon' | 'delivery' },
  clave = randomUUID(),
) {
  return configurarMedio(solicitud(sesion.token, `/libros/${libroId}/medios-pago`, 'PUT', datos, clave), contexto(libroId));
}

beforeAll(async () => {
  await prepararMotor();
  const correo = (rol: string) => `r1a-${rol}-${randomUUID()}@example.com`;
  const correoContador = correo('contador');
  dueno = await entrar(correo('dueno'), true);
  tercero = await entrar(correo('tercero'), true);

  await conEstado(vos(solicitud(dueno.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(dueno.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  })), 200);
  const alta = await conEstado(negocio(solicitud(dueno.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  sujetoId = alta.sujeto_id;
  libroId = alta.libro_id;

  await conEstado(guardarEstructura(solicitud(dueno.token, `/sujetos/${sujetoId}/estructura`, 'PUT', {
    estructura: {
      locales: { cantidad: 1, detalle: [] },
      punto_venta: 'fudo',
      quiere_probar_punto_venta: false,
      bancos: ['Banco Norte Ejemplo'],
      billeteras: ['Mercado Pago'],
      tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr', 'mercado_pago_point'],
      ecommerce: [],
      delivery: ['mercado_pago_delivery', 'pedidosya', 'rappi', 'uber_eats'],
    },
  }), contexto(sujetoId)), 200);

  await conEstado(guardarMapa(solicitud(dueno.token, `/libros/${libroId}/mapa`, 'PUT', {}), contexto(libroId)), 200);
  await conEstado(fijarArranque(solicitud(dueno.token, `/libros/${libroId}/fecha-arranque`, 'PUT', {
    fecha_arranque: '2026-10-01',
  }), contexto(libroId)), 200);

  const plan = await conEstado(listarCuentas(solicitud(dueno.token, `/libros/${libroId}/cuentas`), contexto(libroId)), 200);
  for (const item of plan as { codigo: string; id: string; imputable: boolean }[]) {
    cuentas.set(item.codigo, item.id);
    if (!item.imputable && !cuentaNoImputableId) cuentaNoImputableId = item.id;
  }

  const { id: invitacionId } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujetoId}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujetoId)), 201);
  contador = await entrar(correoContador, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacionId })), 201);
});

afterAll(async () => {
  try {
    const pendientes = await conPostgres((bd) => bd`
      select destinatario from finperz_privado.correos_salientes where enviado_en is null limit 1`);
    expect(pendientes, 'La cola de correos debe quedar vacía al terminar Fudo.').toEqual([]);
  } finally {
    await liberarMotor();
  }
});

test('1 · Primera importación de Fudo Ventas (estructura real) detecta medios, omite cancelados, conserva pagos divididos y propina', async () => {
  archivoVentasInicial = await fudoVentasInicial();
  const res = await conEstado(subirFudo(dueno, 'fudo_ventas', 'ventas-noviembre-ejemplo.xlsx', archivoVentasInicial), 201);

  expect(res.repetida).toBe(false);
  expect(res.propuestas).toBe(7); // 8 filas en Pagos menos 1 pago con Cancelado = Si
  expect(res.ventas_canceladas_omitidas).toBe(1);
  expect(res.pagos_divididos).toBe(1);
  expect(res.total_propinas_centavos).toBe('100000'); // $1.000 de hoja Propinas, una sola vez para V-2001
  expect(res.medios_nuevos).toHaveLength(7);

  // G8: propuestas en bandeja, ningún asiento en el mayor.
  const asientos = await conEstado(listarAsientos(solicitud(dueno.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200);
  expect(asientos).toHaveLength(0);

  const medios = await conEstado(listarMedios(solicitud(dueno.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 200);
  expect(medios).toHaveLength(7);
  expect(medios.every((m: { estado: string }) => m.estado === 'pendiente')).toBe(true);

  const cierre = await conEstado(pendientesCierre(
    solicitud(dueno.token, `/libros/${libroId}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libroId, mes: '2026-11' }) },
  ), 200);
  expect(cierre.faltantes).toContain('medios_pago_sin_asignar');
  expect(cierre.control_medios_pago).toBe('esperando');
  expect(cierre.medios_pago_pendientes).toHaveLength(7);
});

test('2 · Bloqueo en el motor: confirmar una venta con medio pendiente falla (409) y no genera asiento contra Caja', async () => {
  const pendientes = (await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200)) as PropuestaBandeja[];
  const propMpQr = pendientes.find((p) => p.concepto.includes('Mercado Pago QR'));
  expect(propMpQr).toBeDefined();

  // Incluso si se corrige la contrapartida manualmente, el motor bloquea mientras el medio siga pendiente.
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${propMpQr!.id}`, 'PATCH', {
    contrapartida_id: cuenta('4.1.01'),
  }), contexto(propMpQr!.id)), 200);

  const fallo = await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [propMpQr!.id],
  }), contexto(libroId)), 409);
  expect(fallo.error).toMatch(/pendiente de asignar/i);
  expect(fallo.error).toContain('Asignalo en Configuración de Fudo');

  const asientos = await conEstado(listarAsientos(solicitud(dueno.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200);
  expect(asientos).toHaveLength(0);
});

test('3 · Asignar medios destraba el cierre, recalcula canal, bloquea Cuenta corriente y bloquea ventas/anulaciones de Fudo (FZ409) hasta B', async () => {
  const asignaciones: { nombre: string; tipo_destino: 'cuenta' | 'cuenta_corriente_clientes'; cuenta_id?: string | null; canal: 'salon' | 'delivery' }[] = [
    { nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.01'), canal: 'salon' },
    { nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.50'), canal: 'salon' },
    { nombre: 'MP Delivery', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.04'), canal: 'delivery' },
    { nombre: 'PedidosYa', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.05'), canal: 'delivery' },
    { nombre: 'Rappi', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.06'), canal: 'delivery' },
    { nombre: 'Uber Eats', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.07'), canal: 'delivery' },
    { nombre: 'Cuenta corriente', tipo_destino: 'cuenta_corriente_clientes', cuenta_id: null, canal: 'salon' },
  ];

  for (const item of asignaciones) {
    const guardado = await conEstado(guardarMedio(dueno, item), 200);
    expect(guardado.estado).toBe('asignado');
  }

  // Cambio de canal: MP Delivery pasa de delivery (4.1.02) a salon (4.1.01) y vuelve a delivery (4.1.02).
  // La propuesta automática pendiente se recalcula; la corregida manualmente (Mercado Pago QR) conserva su cuenta manual.
  await conEstado(guardarMedio(dueno, {
    nombre: 'MP Delivery', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.04'), canal: 'salon',
  }), 200);
  let pendientes = (await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200)) as PropuestaBandeja[];
  expect(pendientes.find((p) => p.concepto.includes('MP Delivery'))?.contrapartida_id).toBe(cuenta('4.1.01'));

  await conEstado(guardarMedio(dueno, {
    nombre: 'MP Delivery', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.04'), canal: 'delivery',
  }), 200);
  pendientes = (await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200)) as PropuestaBandeja[];
  expect(pendientes.find((p) => p.concepto.includes('MP Delivery'))?.contrapartida_id).toBe(cuenta('4.1.02'));

  // Transición de cuenta asignada -> cuenta_corriente_clientes: invalida destino anterior y bloquea confirmación.
  await conEstado(guardarMedio(dueno, {
    nombre: 'Rappi', tipo_destino: 'cuenta_corriente_clientes', cuenta_id: null, canal: 'delivery',
  }), 200);
  pendientes = (await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200)) as PropuestaBandeja[];
  const propRappi = pendientes.find((p) => p.concepto.includes('Rappi'))!;
  expect(propRappi.contrapartida_id).toBeNull();
  await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [propRappi.id],
  }), contexto(libroId)), 409);
  // Restauramos Rappi a su cuenta.
  await conEstado(guardarMedio(dueno, {
    nombre: 'Rappi', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.06'), canal: 'delivery',
  }), 200);

  // Bloqueo en el motor para Cuenta corriente: incluso corrigiendo contrapartida, no se puede confirmar contra Caja.
  const propCtaCte = pendientes.find((p) => p.concepto.includes('Cuenta corriente'))!;
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${propCtaCte.id}`, 'PATCH', {
    contrapartida_id: cuenta('4.1.01'),
  }), contexto(propCtaCte.id)), 200);
  const falloCtaCte = await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [propCtaCte.id],
  }), contexto(libroId)), 409);
  expect(falloCtaCte.error).toMatch(/cuenta corriente de clientes/i);

  // Decisión técnica (#85): las ventas y anulaciones de Fudo (incluso con medio asignado) se registran en el
  // asiento resumen diario de la ficha B y no se pueden confirmar individualmente (FZ409).
  const propMpQr = pendientes.find((p) => p.concepto.includes('Mercado Pago QR'))!;
  const falloVentaAsignada = await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [propMpQr.id],
  }), contexto(libroId)), 409);
  expect(falloVentaAsignada.error).toMatch(/asiento resumen del día/i);

  // Venta "Eliminada" con pago vigente (requiere_ia = true) y medio ya asignado (Efectivo):
  // entra sin contrapartida automática y, aun corrigiéndola a mano, confirmar_propuestas la bloquea con 409.
  const resEliminada = await conEstado(
    subirFudo(dueno, 'fudo_ventas', 'venta-eliminada-pago-vigente.xlsx', await fudoVentaEliminadaConPagoVigente()),
    201,
  );
  expect(resEliminada.propuestas).toBe(1);
  expect(resEliminada.clasificadas).toBe(0);
  pendientes = (await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200)) as PropuestaBandeja[];
  const propEliminada = pendientes.find((p) => p.concepto.includes('V-2099'))!;
  expect(propEliminada).toBeDefined();
  expect(propEliminada.contrapartida_id).toBeNull();
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${propEliminada.id}`, 'PATCH', {
    contrapartida_id: cuenta('4.1.01'),
  }), contexto(propEliminada.id)), 200);
  const falloEliminada = await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [propEliminada.id],
  }), contexto(libroId)), 409);
  expect(falloEliminada.error).toMatch(/asiento resumen del día/i);

  const asientosTrasVentas = await conEstado(listarAsientos(solicitud(dueno.token, `/libros/${libroId}/asientos`), contexto(libroId)), 200);
  expect(asientosTrasVentas).toHaveLength(0);

  const cierre = await conEstado(pendientesCierre(
    solicitud(dueno.token, `/libros/${libroId}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libroId, mes: '2026-11' }) },
  ), 200);
  expect(cierre.faltantes).not.toContain('medios_pago_sin_asignar');
  expect(cierre.control_medios_pago).toBeUndefined();
});

test('3b · N8: configurar_medio_pago y el trigger rechazan (FZ400) cuenta de otro libro, no imputable, inactiva o en otra moneda', async () => {
  // 1. Cuenta no imputable del mismo libro -> 400
  expect(cuentaNoImputableId).toBeDefined();
  const falloNoImputable = await conEstado(guardarMedio(dueno, {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuentaNoImputableId, canal: 'salon',
  }), 400);
  expect(falloNoImputable.error).toMatch(/imputable, activa y en la moneda/i);

  // 2. Cuenta de otro libro -> 400
  await conEstado(vos(solicitud(tercero.token, '/cuestionario/vos', 'POST', { nombre: 'Tercero Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(tercero.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  })), 200);
  const otroAlta = await conEstado(negocio(solicitud(tercero.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Otro Local Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  const planOtro = (await conEstado(listarCuentas(solicitud(tercero.token, `/libros/${otroAlta.libro_id}/cuentas`), contexto(otroAlta.libro_id)), 200)) as {
    codigo: string; id: string;
  }[];
  const cajaAjenaId = planOtro.find((c) => c.codigo === '1.1.01.01')!.id;

  const falloOtroLibro = await conEstado(guardarMedio(dueno, {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cajaAjenaId, canal: 'salon',
  }), 400);
  expect(falloOtroLibro.error).toMatch(/imputable, activa y en la moneda/i);

  // 3. Cuenta inactiva, cuenta en otra moneda (USD) y verificación directa del trigger medios_pago_verificar_cuenta
  await enTransaccionDePrueba(async (tx) => {
    const [{ id: padreId }] = await tx`
      select id from public.cuentas where libro_id = ${libroId} and codigo = '1.1.01' limit 1`;
    const [{ id: cuentaInactivaId }] = await tx`
      insert into public.cuentas (libro_id, codigo, nombre, tipo, naturaleza, padre_id, moneda, activa)
      values (${libroId}, '1.1.01.98', 'Caja Inactiva Ejemplo', 'activo', 'deudora', ${padreId}, 'ARS', false)
      returning id`;
    const [{ id: cuentaUsdId }] = await tx`
      insert into public.cuentas (libro_id, codigo, nombre, tipo, naturaleza, padre_id, moneda, activa)
      values (${libroId}, '1.1.01.99', 'Caja USD Ejemplo', 'activo', 'deudora', ${padreId}, 'USD', true)
      returning id`;

    // Defensa en profundidad: el trigger medios_pago_verificar_cuenta bloquea incluso un UPDATE directo.
    await tx`savepoint antes_trigger`;
    await expect(tx`
      update public.medios_pago set cuenta_id = ${cajaAjenaId}
      where libro_id = ${libroId} and nombre = 'Efectivo'
    `).rejects.toThrow(/imputable, activa y en la moneda/i);
    await tx`rollback to savepoint antes_trigger`;

    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });

    await tx`savepoint antes_inactiva`;
    await expect(tx`
      select * from public.ejecutar_comando(
        ${randomUUID()}::uuid,
        'configurar_medio_pago',
        ${JSON.stringify({
          libro_id: libroId, nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuentaInactivaId, canal: 'salon',
        })}::text::jsonb
      )`).rejects.toThrow(/imputable, activa y en la moneda/i);
    await tx`rollback to savepoint antes_inactiva`;

    await tx`savepoint antes_usd`;
    await expect(tx`
      select * from public.ejecutar_comando(
        ${randomUUID()}::uuid,
        'configurar_medio_pago',
        ${JSON.stringify({
          libro_id: libroId, nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuentaUsdId, canal: 'salon',
        })}::text::jsonb
      )`).rejects.toThrow(/imputable, activa y en la moneda/i);
    await tx`rollback to savepoint antes_usd`;
  });
});

test('4 · G4: importar dos veces el mismo archivo devuelve 0 nuevas (con conteo anterior) y reusar clave con otro archivo da 409', async () => {
  const antes = await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200);

  const clave1 = randomUUID();
  const repetida = await conEstado(subirFudo(dueno, 'fudo_ventas', 'ventas-noviembre-ejemplo.xlsx', archivoVentasInicial, clave1), 201);
  expect(repetida.repetida).toBe(true);
  expect(repetida.propuestas).toBe(0);
  expect(repetida.propuestas_anteriores).toBe(7);
  expect(repetida.aviso).toMatch(/ya se importó/i);

  const despues = await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200);
  expect(despues).toHaveLength(antes.length);

  // Reusar la misma clave de idempotencia con otro archivo → conflicto 409.
  const otroArchivo = await fudoVentasConMedioNuevo();
  await conEstado(subirFudo(dueno, 'fudo_ventas', 'otro.xlsx', otroArchivo, clave1), 409);
});

test('5 · Medio nuevo en una importación posterior queda en la bandeja y vuelve el cierre a Esperando', async () => {
  const bytes = await fudoVentasConMedioNuevo();
  const res = await conEstado(subirFudo(dueno, 'fudo_ventas', 'ventas-medio-nuevo.xlsx', bytes), 201);

  expect(res.repetida).toBe(false);
  expect(res.propuestas).toBe(2);
  expect(res.clasificadas).toBe(1); // Efectivo ya estaba asignado; Billetera Nueva Ejemplo no
  expect(res.medios_nuevos).toEqual(['Billetera Nueva Ejemplo']);
  expect(res.medios_pendientes).toEqual(['Billetera Nueva Ejemplo']);

  const cierre = await conEstado(pendientesCierre(
    solicitud(dueno.token, `/libros/${libroId}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libroId, mes: '2026-11' }) },
  ), 200);
  expect(cierre.faltantes).toContain('medios_pago_sin_asignar');
  expect(cierre.control_medios_pago).toBe('esperando');
  expect(cierre.medios_pago_pendientes).toEqual(['Billetera Nueva Ejemplo']);

  await conEstado(guardarMedio(dueno, {
    nombre: 'Billetera Nueva Ejemplo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.06.50'), canal: 'salon',
  }), 200);
});

test('6 · Gastos (hoja Pagos, deuda A pagar omitida, negativo rechazado) y Movimientos de caja (regla desde Comentario)', async () => {
  // Gasto con monto negativo: rechazado con 400 (no se da vuelta el signo).
  const falloNegativo = await conEstado(
    subirFudo(dueno, 'fudo_gastos', 'gasto-negativo.xlsx', await fudoGastoNegativoEjemplo()),
    400,
  );
  expect(falloNegativo.error).toMatch(/negativo/i);

  // Movimientos de caja: se importan y el Comentario queda en el concepto para reglas de bandeja.
  const caja = await conEstado(
    subirFudo(dueno, 'fudo_movimientos_caja', 'movimientos-caja-noviembre.xlsx', await fudoMovimientosCajaEjemplo()),
    201,
  );
  expect(caja.propuestas).toBe(2); // 3 filas menos 1 con Cancelado = Sí
  expect(caja.ventas_canceladas_omitidas).toBe(1);

  const pendientes = (await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200)) as PropuestaBandeja[];
  const retiro = pendientes.find((p) => p.concepto.includes('Retiro del titular'));
  expect(retiro).toBeDefined();

  // Control negativo del bloqueo de ventas: un movimiento de caja de Fudo SÍ puede confirmarse individualmente.
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${retiro!.id}`, 'PATCH', {
    contrapartida_id: cuenta('3.1.02.01'),
  }), contexto(retiro!.id)), 200);
  const confirmado = await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [retiro!.id],
  }), contexto(libroId)), 201);
  expect(confirmado.asientos).toHaveLength(1);
});

test('7 · R1.7 persistido + control negativo: octubre cerrado no crea propuestas ni medios, pero gasto de octubre pagado en noviembre sí entra', async () => {
  const { id: cierreOctubre } = await conEstado(preparar(
    solicitud(dueno.token, `/libros/${libroId}/periodos`, 'POST', { mes: '2026-10', resultado_control: 'ok' }),
    contexto(libroId),
  ), 201);
  await conEstado(aprobar(
    solicitud(dueno.token, `/cierres/${cierreOctubre}`, 'POST', {
      segundo_factor: dueno.segundoFactor(),
    }),
    contexto(cierreOctubre),
  ), 200);

  const archivoMixto = await fudoVentasConMesCerrado();
  const res = await conEstado(
    subirFudo(dueno, 'fudo_ventas', 'ventas-oct-nov.xlsx', archivoMixto),
    201,
  );
  expect(res.propuestas).toBe(1); // Solo el 06/11/2026
  expect(res.dias_rechazados).toEqual([
    { fecha: '2026-10-30', renglones: 1, motivo: 'Período cerrado (10/2026)' },
    { fecha: '2026-10-31', renglones: 1, motivo: 'Período cerrado (10/2026)' },
  ]);

  // Comprobación persistida R1.7: ningún renglón ni medio exclusivo de octubre quedó en la base.
  const pendientes = (await conEstado(bandeja(solicitud(dueno.token, `/libros/${libroId}/propuestas`), contexto(libroId)), 200)) as PropuestaBandeja[];
  expect(pendientes.filter((p) => p.fecha.startsWith('2026-10'))).toHaveLength(0);
  const medios = (await conEstado(listarMedios(solicitud(dueno.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 200)) as { nombre: string }[];
  expect(medios.some((m) => m.nombre === 'Billetera Octubre Cerrado')).toBe(false);

  // Reimportación conserva los días rechazados del primer intento y devuelve 0 propuestas nuevas.
  const repetida = await conEstado(subirFudo(dueno, 'fudo_ventas', 'ventas-oct-nov.xlsx', archivoMixto), 201);
  expect(repetida.repetida).toBe(true);
  expect(repetida.propuestas).toBe(0);
  expect(repetida.dias_rechazados).toEqual(res.dias_rechazados);

  // Gasto de octubre (29/10) pagado en noviembre (04/11) sí se importa en noviembre aunque octubre esté cerrado;
  // el gasto "A pagar" sin pago queda como deuda (gastos_pendientes_pago = 1) y no genera salida de caja.
  const gastos = await conEstado(
    subirFudo(dueno, 'fudo_gastos', 'gastos-noviembre.xlsx', await fudoGastosEjemplo()),
    201,
  );
  expect(gastos.propuestas).toBe(2);
  expect(gastos.gastos_pendientes_pago).toBe(1);
  expect(gastos.ventas_canceladas_omitidas).toBe(1);
  expect(gastos.dias_rechazados).toEqual([]);

  // Archivo con TODOS los días en octubre cerrado: no registra nada y avisa.
  const soloCerrado = await conEstado(
    subirFudo(dueno, 'fudo_ventas', 'ventas-solo-oct.xlsx', await fudoVentasSoloMesCerrado()),
    201,
  );
  expect(soloCerrado.id).toBeNull();
  expect(soloCerrado.propuestas).toBe(0);
  expect(soloCerrado.dias_rechazados).toEqual([
    { fecha: '2026-10-28', renglones: 1, motivo: 'Período cerrado (10/2026)' },
  ]);
  expect(soloCerrado.aviso).toMatch(/períodos cerrados/i);

  // Control negativo R1.7: si octubre no está aprobado, el mismo renglón de octubre sí se importa.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`delete from public.periodos where libro_id = ${libroId} and mes = '2026-10-01'`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ respuesta }] = await tx`
      select respuesta from public.ejecutar_comando(
        ${randomUUID()}::uuid,
        'importar_fudo',
        ${JSON.stringify({
          libro_id: libroId,
          formato: 'fudo_ventas',
          nombre_archivo: 'control-negativo-octubre.xlsx',
          huella: createHash('sha256').update('cn-octubre-' + randomUUID()).digest('hex'),
          filas: [{
            linea: 2, fecha: '2026-10-28', concepto: 'Venta Fudo · Efectivo · #V-CN', sentido: 'entrada',
            importe: '310000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta',
            venta_id: 'V-CN', canal_origen: null, detalle: {}, requiere_ia: false,
          }],
        })}::text::jsonb
      )`;
    expect(respuesta.propuestas).toBe(1);
    expect(respuesta.dias_rechazados).toEqual([]);
  });
});

test('8 · G3 atomicidad: un fallo tras la primera escritura revierte importación, medios nuevos y propuestas', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const [{ n: impAntes }] = await tx`select count(*)::int as n from public.importaciones where libro_id = ${libroId}`;
    const [{ n: propAntes }] = await tx`select count(*)::int as n from public.propuestas where libro_id = ${libroId}`;

    await tx`savepoint antes_fallo_g3`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    // Fila 1 válida con medio nuevo + Fila 2 con importe '0' que provoca FZ400 después de crear la importación y el medio.
    await expect(tx`
      select * from public.ejecutar_comando(
        ${randomUUID()}::uuid,
        'importar_fudo',
        ${JSON.stringify({
          libro_id: libroId,
          formato: 'fudo_ventas',
          nombre_archivo: 'fallo-mitad.xlsx',
          huella: createHash('sha256').update('g3-' + randomUUID()).digest('hex'),
          filas: [
            {
              linea: 2, fecha: '2026-11-10', concepto: 'Venta Fudo · Medio Rollback Ejemplo · #V-G3-1',
              sentido: 'entrada', importe: '500000', propina: '0', medio_pago: 'Medio Rollback Ejemplo',
              tipo_movimiento: 'venta', venta_id: 'V-G3-1', canal_origen: null, detalle: {}, requiere_ia: false,
            },
            {
              linea: 3, fecha: '2026-11-10', concepto: 'Venta Fudo · Efectivo · #V-G3-2',
              sentido: 'entrada', importe: '0', propina: '0', medio_pago: 'Efectivo',
              tipo_movimiento: 'venta', venta_id: 'V-G3-2', canal_origen: null, detalle: {}, requiere_ia: false,
            },
          ],
        })}::text::jsonb
      )`).rejects.toThrow(/importe no es válido/i);
    await tx`rollback to savepoint antes_fallo_g3`;

    const [{ n: impDespues }] = await tx`select count(*)::int as n from public.importaciones where libro_id = ${libroId}`;
    const [{ n: propDespues }] = await tx`select count(*)::int as n from public.propuestas where libro_id = ${libroId}`;
    const mediosRollback = await tx`select id from public.medios_pago where libro_id = ${libroId} and nombre = 'Medio Rollback Ejemplo'`;

    expect(impDespues).toBe(impAntes);
    expect(propDespues).toBe(propAntes);
    expect(mediosRollback).toHaveLength(0);
  });
});

test('9 · G5 permisos y controles negativos (RLS en medios_pago y huella única en importaciones)', async () => {
  await conEstado(listarMedios(solicitud(tercero.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 404);
  await conEstado(guardarMedio(tercero, {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.01'), canal: 'salon',
  }), 404);
  await conEstado(subirFudo(tercero, 'fudo_gastos', 'ajeno.xlsx', await fudoGastosEjemplo()), 404);

  // Contador solo con 'ver' puede leer medios, no editar ni importar.
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujetoId}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: ['ver'],
  }), contexto(sujetoId)), 200);

  await conEstado(listarMedios(solicitud(contador.token, `/libros/${libroId}/medios-pago`), contexto(libroId)), 200);
  await conEstado(guardarMedio(contador, {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.01'), canal: 'salon',
  }), 403);
  await conEstado(subirFudo(contador, 'fudo_gastos', 'contador.xlsx', await fudoGastosEjemplo()), 403);

  const verificarAislamiento = async (tx: TransaccionPrueba) => {
    await tx`savepoint como_tercero`;
    try {
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
      const filas = await tx`select id from public.medios_pago where libro_id = ${libroId}`;
      expect(filas).toHaveLength(0);
    } finally {
      await tx`rollback to savepoint como_tercero`;
    }
  };

  await enTransaccionDePrueba(async (tx) => {
    await verificarAislamiento(tx);
    await tx`alter table public.medios_pago disable row level security`;
    await expect(verificarAislamiento(tx)).rejects.toThrow();
  });

  await enTransaccionDePrueba(async (tx) => {
    const [{ huella, formato, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal }] =
      await tx`select huella, formato, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal
        from public.importaciones where libro_id = ${libroId} and formato = 'fudo_ventas' limit 1`;

    const intentarDuplicar = () => tx`
      insert into public.importaciones
        (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libroId}, ${formato}, ${huella}, ${nombre_archivo}, ${cuenta_origen_id}, ${filas}, ${importado_por}, ${actor_tipo}, ${canal})`;

    await tx`savepoint antes_duplicado`;
    await expect(intentarDuplicar()).rejects.toThrow();
    await tx`rollback to savepoint antes_duplicado`;

    await tx`drop index public.importaciones_huella_unica`;
    await expect(intentarDuplicar()).resolves.toBeDefined();
  });
});
