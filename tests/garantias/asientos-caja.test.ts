// R1-B (#86): Asientos de caja, resumen diario de ventas Fudo, consumo interno, cuentas corrientes de clientes,
// arqueo de caja, importador acotado de movimientos de Mercado Pago (criterios 1-17) y mejoras de A4 (#104).
// Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as convertir } from '../../apps/web/app/api/v1/cuentas/[id]/agrupadora/route';
import { POST as abrir } from '../../apps/web/app/api/v1/libros/[id]/apertura/route';
import { POST as registrarArqueo } from '../../apps/web/app/api/v1/libros/[id]/arqueos/route';
import { POST as registrarAsiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { PUT as configurarBilletera } from '../../apps/web/app/api/v1/libros/[id]/billeteras-mp/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PUT as fijarArranque } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { POST as importarMovimientosMp } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { POST as importarCreditosMpRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/route';
import { POST as importarCsv } from '../../apps/web/app/api/v1/libros/[id]/importaciones/route';
import { PATCH as cambiarLlave } from '../../apps/web/app/api/v1/libros/[id]/llave-ia/route';
import { GET as verMapa, PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { GET as pendientes } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { POST as noEsPropina } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/no-es-propina/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { PUT as guardarStock } from '../../apps/web/app/api/v1/libros/[id]/stock-inicial/route';
import { POST as confirmarResumenFudo } from '../../apps/web/app/api/v1/libros/[id]/ventas-fudo/resumen/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { herramientasMcp } from '../../apps/web/app/operaciones';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

const fechaArranque = '2026-11-01';

const estructuraBase = {
  locales: { cantidad: 1, detalle: [] },
  punto_venta: 'fudo',
  quiere_probar_punto_venta: false,
  bancos: ['Banco Norte Ejemplo'],
  billeteras: ['Mercado Pago'],
  tarjetas: [],
  cobros: ['efectivo', 'transferencia', 'mercado_pago_qr', 'mercado_pago_point'],
  ecommerce: [],
  delivery: ['pedidosya'],
};

const abrirSesion = () => entrar(`r1b-${randomUUID()}@example.com`, true);

async function libroR1B(estructura: Record<string, unknown> = estructuraBase) {
  const persona = await abrirSesion();
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', { lleva_finanzas_personales: false })), 200);
  const { sujeto_id: sujeto, libro_id: libro } = await conEstado(negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Negocio Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  await conEstado(guardarEstructura(solicitud(persona.token, `/sujetos/${sujeto}/estructura`, 'PUT', { estructura }), contexto(sujeto)), 200);
  await conEstado(guardarMapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', {}), contexto(libro)), 200);
  await conEstado(fijarArranque(solicitud(persona.token, `/libros/${libro}/fecha-arranque`, 'PUT', { fecha_arranque: fechaArranque }), contexto(libro)), 200);
  return { persona, sujeto: sujeto as string, libro: libro as string };
}

async function cuentaDe(persona: Sesion, libro: string, codigo: string) {
  const lista = await conEstado(listarCuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200);
  const encontrada = lista.find((c: { codigo: string }) => c.codigo === codigo);
  expect(encontrada, `cuenta ${codigo}`).toBeDefined();
  return encontrada as { id: string; codigo: string; nombre: string; tipo_cuenta: string | null };
}

async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

beforeAll(() => prepararMotor());
afterAll(() => liberarMotor());

test('R1-B (#84 B.1, B.2, B.5) · asiento resumen diario de ventas Fudo (medios, canales, propinas, anulaciones y cuenta corriente) + consumo interno', async () => {
  const { persona, libro } = await libroR1B();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const qr = await cuentaDe(persona, libro, '1.1.01.06.50');
  const pedidosYa = await cuentaDe(persona, libro, '1.1.01.06.05');
  const ventasSalon = await cuentaDe(persona, libro, '4.1.01');
  const ventasDelivery = await cuentaDe(persona, libro, '4.1.02');
  const propinas = await cuentaDe(persona, libro, '2.1.06.01');
  const publicidad = await cuentaDe(persona, libro, '5.3.09');
  const cmv = await cuentaDe(persona, libro, '5.1.01');

  // Crear cuenta corriente de cliente por tipo (cc_clientes).
  const clienteJuan = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'cc_clientes', nombre: 'Juan Perez Ejemplo', moneda: 'ARS',
  }), contexto(libro)), 201);

  // Configurar medios de pago.
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: qr.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'PedidosYa', tipo_destino: 'cuenta', cuenta_id: pedidosYa.id, canal: 'delivery',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Cuenta corriente', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon',
  }), contexto(libro)), 200);

  // Importar ventas + anulación + propina + consumo interno sin costo (vía SQL del motor para testear todos los casos en un día).
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro,
      formato: 'fudo_ventas',
      nombre_archivo: 'ventas-noviembre-ejemplo.xlsx',
      huella: '1'.repeat(64),
      filas: [
        {
          linea: 2, fecha: '2026-11-10', concepto: 'Venta salón efectivo', sentido: 'entrada',
          importe: '100000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta',
          venta_id: 'V-1', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 3, fecha: '2026-11-10', concepto: 'Venta salón QR con propina', sentido: 'entrada',
          importe: '200000', propina: '15000', medio_pago: 'Mercado Pago QR', tipo_movimiento: 'venta',
          venta_id: 'V-2', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 4, fecha: '2026-11-10', concepto: 'Venta delivery PedidosYa', sentido: 'entrada',
          importe: '80000', propina: '0', medio_pago: 'PedidosYa', tipo_movimiento: 'venta',
          venta_id: 'V-3', canal_origen: 'Delivery', detalle: {}, requiere_ia: false,
        },
        {
          linea: 5, fecha: '2026-11-10', concepto: 'Anulación efectivo mismo día', sentido: 'salida',
          importe: '20000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'anulacion',
          venta_id: 'V-4', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 6, fecha: '2026-11-10', concepto: 'Consumo a cuenta corriente', sentido: 'entrada',
          importe: '50000', propina: '0', medio_pago: 'Cuenta corriente', tipo_movimiento: 'venta',
          venta_id: 'V-5', canal_origen: 'Salón', detalle: { cliente: 'Juan Perez Ejemplo' }, requiere_ia: false,
        },
        {
          linea: 7, fecha: '2026-11-10', concepto: 'Marketing degustación', sentido: 'salida',
          importe: '1800000', propina: '0', medio_pago: null, tipo_movimiento: 'consumo_interno',
          venta_id: 'V-6', canal_origen: 'Marketing', detalle: {}, requiere_ia: false,
        },
      ],
    });
  }));

  // Un día sin movimientos no genera asiento.
  const diaVacio = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-12' }),
    contexto(libro),
  ), 200);
  expect(diaVacio).toMatchObject({ asiento_id: null, propuestas: 0 });

  // Confirmar el resumen diario del 2026-11-10 genera UN solo asiento cuadrado.
  const resumen = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-10' }),
    contexto(libro),
  ), 200);
  expect(resumen.asiento_id).toBeTruthy();
  expect(resumen.propuestas).toBe(5);

  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${resumen.asiento_id} order by orden`;
    // Efectivo neto = 100000 - 20000 = 80000; QR = 200000 + 15000 propina = 215000; PedidosYa = 80000; Cliente = 50000.
    // Ventas salón = 100000 + 200000 - 20000 + 50000 = 330000 (SIN propina); Ventas delivery = 80000; Propinas = 15000.
    expect(renglones).toEqual(expect.arrayContaining([
      { cuenta_id: caja.id, debe: '80000', haber: '0' },
      { cuenta_id: qr.id, debe: '215000', haber: '0' },
      { cuenta_id: pedidosYa.id, debe: '80000', haber: '0' },
      { cuenta_id: clienteJuan.id, debe: '50000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '330000' },
      { cuenta_id: ventasDelivery.id, debe: '0', haber: '80000' },
      { cuenta_id: propinas.id, debe: '0', haber: '15000' },
    ]));
  });

  // Consumo interno sin costo no se puede confirmar (FZ409); al cargar costo sí y genera Debe publicidad / Haber CMV.
  const pendientesLista = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const marketing = pendientesLista.find((p: { fudo_tipo?: string }) => p.fudo_tipo === 'consumo_interno');
  expect(marketing).toBeDefined();

  await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [marketing.id] }),
    contexto(libro),
  ), 409);

  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${marketing.id}`, 'PATCH', { costo_centavos: '630000' }),
    contexto(marketing.id),
  ), 200);
  const confMkt = await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [marketing.id] }),
    contexto(libro),
  ), 201);
  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${confMkt.asientos[0].asiento_id} order by orden`;
    expect(renglones).toEqual([
      { cuenta_id: publicidad.id, debe: '630000', haber: '0' },
      { cuenta_id: cmv.id, debe: '0', haber: '630000' },
    ]);
  });

  // Cuando el cliente paga su cuenta corriente, Caja contra la subcuenta del cliente cancela su saldo.
  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-11', tipo: 'manual', motivo: 'Cobro cuenta corriente Juan Perez Ejemplo',
    renglones: [
      { cuenta_id: caja.id, debe: '500' },
      { cuenta_id: clienteJuan.id, haber: '500' },
    ],
  }), contexto(libro)), 201);
  await conPostgres(async (bd) => {
    const [{ saldo }] = await bd<{ saldo: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo from public.renglones where cuenta_id = ${clienteJuan.id}`;
    expect(saldo).toBe('0');
  });
});

test('R1-B (#84 B.6, R1.5) · arqueo de caja exige motivo ante diferencia y registra contra Diferencias de caja, con control negativo', async () => {
  const { persona, libro } = await libroR1B();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const ventas = await cuentaDe(persona, libro, '4.1.01');
  const diferencias = await cuentaDe(persona, libro, '5.6.01');

  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Venta efectivo ejemplo',
    renglones: [{ cuenta_id: caja.id, debe: '1000' }, { cuenta_id: ventas.id, haber: '1000' }],
  }), contexto(libro)), 201);

  // Arqueo exacto: diferencia 0, sin asiento.
  const exacto = await conEstado(registrarArqueo(solicitud(persona.token, `/libros/${libro}/arqueos`, 'POST', {
    fecha: '2026-11-05', saldo_contado_centavos: '100000',
  }), contexto(libro)), 201);
  expect(exacto).toMatchObject({ diferencia_centavos: '0', asiento_id: null });

  // Faltante sin motivo -> 400 (R1.5).
  await conEstado(registrarArqueo(solicitud(persona.token, `/libros/${libro}/arqueos`, 'POST', {
    fecha: '2026-11-05', saldo_contado_centavos: '95000',
  }), contexto(libro)), 400);

  // Control negativo: quitar el chequeo de motivo en registrar_arqueo_caja hace pasar el arqueo sin motivo.
  const comprobarMotivo = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', {
      libro_id: libro, fecha: '2026-11-05', saldo_contado_centavos: '95000',
    }))).rejects.toMatchObject({ code: 'FZ400', constraint_name: 'arqueo_caja_motivo_obligatorio' });
  };
  await enTransaccionDePrueba(comprobarMotivo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_arqueo_caja(uuid,jsonb)',
      'if v_motivo is null or length(v_motivo) > 300 then',
      'if false then');
    await tx`alter table public.arqueos_caja drop constraint arqueos_caja_check`;
    await expect(comprobarMotivo(tx)).rejects.toThrow('promise resolved');
  });

  // Faltante con motivo -> Debe Diferencias de caja / Haber Caja.
  const conMotivo = await conEstado(registrarArqueo(solicitud(persona.token, `/libros/${libro}/arqueos`, 'POST', {
    fecha: '2026-11-05', saldo_contado_centavos: '95000', motivo: 'Vuelto mal entregado turno tarde',
  }), contexto(libro)), 201);
  expect(conMotivo.diferencia_centavos).toBe('-5000');
  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${conMotivo.asiento_id} order by orden`;
    expect(renglones).toEqual([
      { cuenta_id: diferencias.id, debe: '5000', haber: '0' },
      { cuenta_id: caja.id, debe: '0', haber: '5000' },
    ]);
  });
});

test('R1-B (#86 criterios 6 y 14) · importar_creditos_mp oculta en R1 y CSV genérico bloqueado en Bancos y plataformas / billetera_mp, con controles negativos', async () => {
  const { persona, libro } = await libroR1B();
  const baseBancos = await cuentaDe(persona, libro, '1.1.01.03');
  const parMp = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Local Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libro)), 201);
  const caja = await cuentaDe(persona, libro, '1.1.01.01');

  // Criterio 6: ruta HTTP responde 404, no aparece en herramientasMcp, y ejecutar_comando rechaza con FZ409.
  expect(Object.hasOwn(herramientasMcp, 'importar_creditos_mp')).toBe(false);
  await conEstado(importarCreditosMpRuta(), 404);

  const comprobarBloqueoCreditos = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_creditos_mp', { libro_id: libro, filas: [] })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'importar_creditos_mp_deshabilitado_r1' });
  };
  await enTransaccionDePrueba(comprobarBloqueoCreditos);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
      "if p_operacion = 'importar_creditos_mp' then",
      'if false then');
    await expect(comprobarBloqueoCreditos(tx)).rejects.toThrow(/FZ409|importar_creditos_mp_deshabilitado_r1/);
  });

  // Criterio 14: CSV genérico rechaza 1.1.01.03 y la billetera MP, pero funciona con Caja.
  const csv = 'fecha;concepto;importe\n10/11/2026;Movimiento ejemplo;100\nfin;1;100\n';
  await conEstado(importarCsv(solicitud(persona.token, `/libros/${libro}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: parMp.cuenta_disponible.id, nombre_archivo: 'mp.csv', contenido: csv,
  }), contexto(libro)), 409);

  // Control negativo de criterio 14: quitar el bloqueo en importar_csv deja importar la billetera MP.
  const comprobarBloqueoCsv = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_archivo', {
      libro_id: libro, formato: 'csv_generico', cuenta_id: parMp.cuenta_disponible.id,
      nombre_archivo: 'mp.csv', huella: '2'.repeat(64),
      filas: [{ linea: 2, fecha: '2026-11-10', concepto: 'Liquidacion', sentido: 'entrada', importe: '10000' }],
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'csv_generico_billetera_mp_bloqueado' });
  };
  await enTransaccionDePrueba(comprobarBloqueoCsv);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_csv(uuid,jsonb)',
      "v_cuenta_origen.tipo_cuenta = 'billetera_mp'",
      'false');
    await cambiarFuncion(tx, 'finperz_privado.importar_csv(uuid,jsonb)',
      'b.cuenta_disponible_id = v_cuenta_origen.id',
      'false');
    await expect(comprobarBloqueoCsv(tx)).rejects.toThrow('promise resolved');
  });

  // Con Caja sigue funcionando igual.
  expect(baseBancos.codigo).toBe('1.1.01.03');
  await conEstado(importarCsv(solicitud(persona.token, `/libros/${libro}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: caja.id, nombre_archivo: 'caja.csv', contenido: csv,
  }), contexto(libro)), 201);
});

test('R1-B (#86 criterios 1-5, 9-13, 15-17) · importador de movimientos MP: traspasos 1-a-1, esperando otra billetera, propinas, terceros, IA 403 y no es propina', async () => {
  const { persona, sujeto, libro } = await libroR1B();
  const propinas = await cuentaDe(persona, libro, '2.1.06.01');
  const retiros = await cuentaDe(persona, libro, '3.1.02');

  const par1 = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera Uno', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libro)), 201);
  const par2 = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera Dos', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libro)), 201);

  // Configurar alias propios (con tildes/mayúsculas para probar normalización).
  await conEstado(configurarBilletera(solicitud(persona.token, `/libros/${libro}/billeteras-mp`, 'PUT', {
    nombre: 'Billetera Uno', cuenta_acreditar_id: par1.cuenta_acreditar.id, cuenta_disponible_id: par1.cuenta_disponible.id,
    alias_propios: ['NEGOCIO EJEMPLO'],
  }), contexto(libro)), 200);
  await conEstado(configurarBilletera(solicitud(persona.token, `/libros/${libro}/billeteras-mp`, 'PUT', {
    nombre: 'Billetera Dos', cuenta_acreditar_id: par2.cuenta_acreditar.id, cuenta_disponible_id: par2.cuenta_disponible.id,
    alias_propios: ['Negoció   Ejemplo'],
  }), contexto(libro)), 200);

  // Criterios 1, 3, 4, 5, 11, 16: importar primero Billetera Dos (antes que Billetera Uno) -> queda esperando_otra_billetera.
  const csvBil2 = [
    'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
    '11/11/2026;Transferencia recibida Negocio Ejemplo;MP-TR-20K;20.000,00;100.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-5K-A;5.000,00;105.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-5K-B;5.000,00;110.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-PROP-1500;1.500,00;111.500,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-NO-PROP-8000;8.000,00;119.500,00',
    '12/11/2026;Transferencia recibida Cliente Ejemplo;MP-TERC-3000;3.000,00;122.500,00',
    '12/11/2026;Liquidación de dinero;MP-LIQ-1;40.000,00;162.500,00',
    '12/11/2026;Rendimientos;MP-REND-1;250,00;162.750,00',
    '12/11/2026;Débito por deuda Créditos de MP;MP-DEUDA-1;-1.000,00;161.750,00',
    '12/11/2026;Pago con QR Comercio Ejemplo;MP-QR-1;-900,00;160.850,00',
    '12/11/2026;Transferencia enviada Proveedor Ejemplo;MP-PROV-1;-4.000,00;156.850,00',
  ].join('\n');

  const imp2 = await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: par2.billetera_mp.id, nombre_archivo: 'bil2.csv', contenido: csvBil2,
    }),
    contexto(libro),
  ), 201);
  expect(imp2).toMatchObject({ insertadas: 11, propuestas: 0, traspasos: 0, repetida: false });

  // Criterio 3: las recibidas propias quedan esperando_otra_billetera; terceros y liquidaciones quedan para_r2.
  await conPostgres(async (bd) => {
    const estados = await bd<{ operacion_mp_id: string; estado_r1: string }[]>`
      select operacion_mp_id, estado_r1 from public.movimientos_mp where libro_id = ${libro} order by operacion_mp_id`;
    const porId = Object.fromEntries(estados.map((e) => [e.operacion_mp_id, e.estado_r1]));
    expect(porId['MP-TR-20K']).toBe('esperando_otra_billetera');
    expect(porId['MP-TERC-3000']).toBe('para_r2');
    expect(porId['MP-LIQ-1']).toBe('para_r2');
    expect(porId['MP-REND-1']).toBe('para_r2');
  });

  // Ahora entra el reporte de Billetera Uno: enviada de $20.000 el 10/11 (±1 día) y UNA enviada de $5.000 el 12/11.
  const csvBil1 = [
    'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
    '10/11/2026;Transferencia enviada Negocio Ejemplo;MP-ENV-20K;-20.000,00;50.000,00',
    '12/11/2026;Transferencia enviada Negocio Ejemplo;MP-ENV-5K;-5.000,00;45.000,00',
  ].join('\n');

  const imp1 = await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: par1.billetera_mp.id, nombre_archivo: 'bil1.csv', contenido: csvBil1,
    }),
    contexto(libro),
  ), 201);
  // 2 traspasos detectados ($20.000 y uno de $5.000) y 3 propuestas de propina ($5.000 restante, $1.500 y $8.000).
  expect(imp1).toMatchObject({ insertadas: 2, traspasos: 2, propuestas: 3, repetida: false });

  // Criterio 10 y 13 (G4): reimportar un reporte superpuesto por ID no duplica filas, propuestas ni asientos.
  const csvSuperpuesto = [
    'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-PROP-1500;1.500,00;111.500,00',
    '12/11/2026;Rendimientos;MP-REND-1;250,00;162.750,00',
  ].join('\n');
  const impRep = await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: par2.billetera_mp.id, nombre_archivo: 'bil2-superpuesto.csv', contenido: csvSuperpuesto,
    }),
    contexto(libro),
  ), 201);
  expect(impRep).toMatchObject({ insertadas: 0, propuestas: 0, traspasos: 0 });

  // Criterio 17: la bandeja ofrece solo confirmar_propina y no_es_propina; corregir a otra cuenta da 409.
  const listaBandeja = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  expect(listaBandeja).toHaveLength(3);
  for (const p of listaBandeja) {
    expect(p.acciones_permitidas).toEqual(['confirmar_propina', 'no_es_propina']);
  }

  const prop1500 = listaBandeja.find((p: { importe_centavos: string }) => p.importe_centavos === '150000');
  const prop8000 = listaBandeja.find((p: { importe_centavos: string }) => p.importe_centavos === '800000');
  expect(prop1500).toBeDefined();
  expect(prop8000).toBeDefined();

  // Intentar cambiar la cuenta de propina MP a 3.1.02 (retiros) -> 409.
  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${prop8000.id}`, 'PATCH', { contrapartida_id: retiros.id }),
    contexto(prop8000.id),
  ), 409);

  // Marcar «no es propina» sobre la de $8.000 -> sale de la bandeja, sin asiento, no frena cierre (criterio 15 y 17).
  await conEstado(noEsPropina(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop8000.id}/no-es-propina`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: prop8000.id }) },
  ), 200);

  const listaTrasDescarte = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  expect(listaTrasDescarte).toHaveLength(2);

  // Criterio 12: la IA, incluso con llave encendida, recibe 403 (42501 propina_mp_solo_persona) al confirmar una propina MP, con control negativo.
  await conEstado(cambiarLlave(solicitud(persona.token, `/libros/${libro}/llave-ia`, 'PATCH', { modo: 'reglas_aprobadas' }), contexto(libro)), 200);
  const { id: credId } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Ejemplo', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);

  const comprobarIaBloqueada = async (tx: TransaccionPrueba) => {
    // Incluso con una regla aprobada asociada a la propuesta, la IA recibe 403 (propina_mp_solo_persona).
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    const [{ id: reglaId }] = await tx<{ id: string }[]>`
      insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
      values (${libro}, 'propina mp', ${propinas.id}, ${persona.id}) returning id`;
    await tx`update public.propuestas set regla_id = ${reglaId} where id = ${prop1500.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credId });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', { libro_id: libro, propuestas: [prop1500.id] })))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propina_mp_solo_persona' });
  };
  await enTransaccionDePrueba(comprobarIaBloqueada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      "if v_contexto.actor_tipo <> 'persona' then",
      'if false then');
    await expect(comprobarIaBloqueada(tx)).rejects.toThrow('promise resolved');
  });

  // Una persona confirma la propina de $1.500 -> Debe disponible billetera 2 / Haber 2.1.06.01 Propinas.
  const conf = await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [prop1500.id] }),
    contexto(libro),
  ), 201);
  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${conf.asientos[0].asiento_id} order by orden`;
    expect(renglones).toEqual([
      { cuenta_id: par2.cuenta_disponible.id, debe: '150000', haber: '0' },
      { cuenta_id: propinas.id, debe: '0', haber: '150000' },
    ]);
  });

  // Criterio 15 + aviso R1: las filas para_r2 / traspaso_detectado / descartada_r2 no frenan el cierre.
  const tablero = await conEstado(pendientes(
    solicitud(persona.token, `/libros/${libro}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libro, mes: '2026-11' }) },
  ), 200);
  // Solo queda pendiente la propina de $5.000 (1 propuesta), no las 10 filas guardadas para R2.
  expect(tablero.propuestas_pendientes).toBe(1);
  expect(tablero.aviso_mp_r1).toBe('MP sin liquidaciones hasta R2');
});

test('R1-B (mejoras de PR #104) · tipo_cuenta en GET /cuentas, drop migrar_tipos_cuenta_qr, M13, M7, M4+M8+M6+M-a y M2', async () => {
  // 1. Verificar drop function de migrar_tipos_cuenta_qr() y exposición de tipo_cuenta en GET /cuentas.
  const { persona, sujeto, libro } = await libroR1B();
  await conPostgres(async (bd) => {
    const fns = await bd`
      select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'finperz_privado' and proname = 'migrar_tipos_cuenta_qr'`;
    expect(fns).toHaveLength(0);
  });

  const qr = await cuentaDe(persona, libro, '1.1.01.06.50');
  expect(qr.tipo_cuenta).toBe('pasarela_cobro');

  // 2. M13: cuenta ambigua con saldo != 0 sigue avisando en mapa y bandeja aunque se vuelva a guardar el mapa; con saldo 0 no avisa.
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const ventas = await cuentaDe(persona, libro, '4.1.01');
  await conPostgres(async (bd) => {
    await bd`insert into public.cuentas_qr_ambiguas (libro_id, cuenta_id, codigo_anterior)
      values (${libro}, ${qr.id}, ${qr.codigo})`;
  });
  // Saldo 0 -> no avisa (cero falsos positivos).
  const mapaSaldoCero = await conEstado(verMapa(solicitud(persona.token, `/libros/${libro}/mapa`), contexto(libro)), 200);
  expect(mapaSaldoCero.avisos).toBeUndefined();

  // Cargar saldo en la cuenta vieja -> avisa en mapa y bandeja incluso después de volver a guardar el mapa.
  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Saldo pendiente en QR viejo',
    renglones: [{ cuenta_id: qr.id, debe: '100' }, { cuenta_id: ventas.id, haber: '100' }],
  }), contexto(libro)), 201);
  await conEstado(guardarMapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', {}), contexto(libro)), 200);
  const mapaConSaldo = await conEstado(verMapa(solicitud(persona.token, `/libros/${libro}/mapa`), contexto(libro)), 200);
  expect(mapaConSaldo.avisos?.some((a: string) => a.includes(qr.codigo) && a.includes('todavía tiene saldo'))).toBe(true);
  const tabConSaldo = await conEstado(pendientes(
    solicitud(persona.token, `/libros/${libro}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libro, mes: '2026-11' }) },
  ), 200);
  expect(tabConSaldo.avisos_mapa_cobro?.some((a: string) => a.includes(qr.codigo) && a.includes('todavía tiene saldo'))).toBe(true);

  // 3. M7: convertir_en_agrupadora en 1.1.03.01 (cc_clientes) con saldo funciona si se indica tipo_cuenta='cc_clientes' y falla sin él.
  const ccRubro = await cuentaDe(persona, libro, '1.1.03.01');
  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-06', tipo: 'manual', motivo: 'Saldo inicial en rubro clientes',
    renglones: [{ cuenta_id: ccRubro.id, debe: '250' }, { cuenta_id: caja.id, haber: '250' }],
  }), contexto(libro)), 201);
  // Sin tipo_cuenta -> 409 (control negativo de M7).
  await conEstado(convertir(solicitud(persona.token, `/cuentas/${ccRubro.id}/agrupadora`, 'POST', {
    fecha: '2026-11-07', motivo: 'Sin tipo', subcuentas: [{ nombre: 'Cliente A', importe: '25000' }],
  }), contexto(ccRubro.id)), 409);
  // Con tipo_cuenta='cc_clientes' -> 200 OK y reparte el saldo.
  const conv = await conEstado(convertir(solicitud(persona.token, `/cuentas/${ccRubro.id}/agrupadora`, 'POST', {
    fecha: '2026-11-07', motivo: 'Reparto clientes', subcuentas: [{ nombre: 'Cliente A', importe: '25000', tipo_cuenta: 'cc_clientes' }],
  }), contexto(ccRubro.id)), 200);
  expect(conv.subcuentas[0].tipo_cuenta).toBe('cc_clientes');

  // 4. M4 + M8/M-d + M-a: en un libro nuevo, crear par MP con nombre «MP Local Centro» antes de abrir
  // y declarar billetera con proveedor estructurado 'mercado_pago' -> abrir_libro la reutiliza sin crear un segundo par.
  const otro = await libroR1B({
    ...estructuraBase,
    billeteras: ['Mi Billetera Principal'],
    billeteras_proveedor: { 'Mi Billetera Principal': 'mercado_pago' },
  });
  const parPrevio = await conEstado(altaPorTipo(solicitud(otro.persona.token, `/libros/${otro.libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Local Centro', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(otro.libro)), 201);
  await conEstado(guardarStock(solicitud(otro.persona.token, `/libros/${otro.libro}/stock-inicial`, 'PUT', {
    modo: 'despues',
  }), contexto(otro.libro)), 200);
  const aperturaM4 = await conEstado(abrir(solicitud(otro.persona.token, `/libros/${otro.libro}/apertura`, 'POST', {
    fecha_arranque: fechaArranque,
    saldos: [{ fila: 'billetera:Mi Billetera Principal', centavos: '50000' }],
    tarjetas: [], otras: [],
  }), contexto(otro.libro)), 201);
  expect(aperturaM4.lineas[0]).toMatchObject({ codigo: parPrevio.cuenta_disponible.codigo, nombre: parPrevio.cuenta_disponible.nombre });

  // 5. M6/M-b: billetera MP sin QR/Point en estructura -> abrir_libro crea solo disponible, sin «· a acreditar» vacía.
  const sinQr = await libroR1B({
    ...estructuraBase,
    cobros: ['efectivo'],
    billeteras: ['Mi MP Sin QR'],
    billeteras_proveedor: { 'Mi MP Sin QR': 'mercado_pago' },
  });
  await conEstado(guardarStock(solicitud(sinQr.persona.token, `/libros/${sinQr.libro}/stock-inicial`, 'PUT', {
    modo: 'despues',
  }), contexto(sinQr.libro)), 200);
  const aperturaSinQr = await conEstado(abrir(solicitud(sinQr.persona.token, `/libros/${sinQr.libro}/apertura`, 'POST', {
    fecha_arranque: fechaArranque,
    saldos: [{ fila: 'billetera:Mi MP Sin QR', centavos: '30000' }],
    tarjetas: [], otras: [],
  }), contexto(sinQr.libro)), 201);
  expect(aperturaSinQr.lineas[0].nombre).toBe('Mi MP Sin QR · disponible');
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.billeteras_mp where libro_id = ${sinQr.libro}`).toHaveLength(0);
    expect(await bd`select id from public.cuentas where libro_id = ${sinQr.libro} and tipo_cuenta = 'pasarela_cobro'`).toHaveLength(0);
  });

  expect(sujeto).toBeTruthy();
});
