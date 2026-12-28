import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { DELETE as borrarCuenta, PATCH as desactivarCuenta } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
import { GET as listarCuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as crearSubcuenta } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { POST as registrarAsiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { POST as prepararCierre } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { GET as consultarStock, PUT as guardarStock } from '../../apps/web/app/api/v1/libros/[id]/stock-inicial/route';
import { PUT as guardarInicio } from '../../apps/web/app/api/v1/libros/[id]/inicio/route';
import { POST as importar } from '../../apps/web/app/api/v1/libros/[id]/importaciones/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as revertirAsiento } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { GET as cotizaciones, POST as guardarCotizacion } from '../../apps/web/app/api/v1/sujetos/[id]/cotizaciones/route';
import { ejecutarComando, registrarCotizacion, UsuarioAutenticado } from '../../packages/motor/src';
import { GET as invitaciones, POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { GET as permiso, PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as sujeto, PATCH as cambiarCondicion } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { GET as sujetos, POST as crear } from '../../apps/web/app/api/v1/sujetos/route';
import { POST as responderVos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as responderFinanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as responderNegocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  api, comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

const claveInvitacion = randomUUID();
const correoContador = `contador-${randomUUID()}@example.com`;
const correoDueno = `dueno-${randomUUID()}@example.com`;

const cafe = {
  nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786',
  condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
};

let dueno: Sesion;
let tercero: Sesion;
let cafeId: string;
let sociedadId: string;
let titularId: string;
let titular: Sesion;
let panaderiaId: string;
let cafeContribuyenteId: string;
let sociedadContribuyenteId: string;
let otroId: string;
let libroCafeId: string;
let libroTitularId: string;
let libroPanaderiaId: string;
let otroContribuyenteId: string;
let cuentaConMovimientos: string;
let invitacionId: string;

function pedidoInvitacion() {
  return solicitud(dueno.token, `/sujetos/${cafeId}/invitaciones`, 'POST', { correo: correoContador }, claveInvitacion);
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(correoDueno, true);
  tercero = await entrar(`tercero-${randomUUID()}@example.com`, true);

  const clave = randomUUID();
  ({ id: cafeId } = await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', cafe, clave)), 201));
  expect(await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', cafe, clave)), 201)).toEqual({ id: cafeId });
  await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', { ...cafe, categoria: 'B' }, clave)), 409);
  ({ id: otroId } = await conEstado(crear(solicitud(tercero.token, '/sujetos', 'POST', {
    ...cafe, nombre: 'Otro Negocio de Prueba', cuit: '20111111112',
  })), 201));
  ({ id: invitacionId } = await conEstado(invitar(pedidoInvitacion(), contexto(cafeId)), 201));

  const detalle = await conEstado(sujeto(solicitud(dueno.token, `/sujetos/${cafeId}`), contexto(cafeId)), 200);
  libroCafeId = detalle.libros.find(({ nombre }: { nombre: string }) => nombre === 'Negocio').id;
  const ruta = `/libros/${libroCafeId}/cuentas`;
  await conEstado(cargarPlan(solicitud(dueno.token, ruta, 'POST'), contexto(libroCafeId)), 201);
  await conEstado(guardarStock(solicitud(dueno.token, `/libros/${libroCafeId}/stock-inicial`, 'PUT', {
    modo: 'total', total_centavos: '25000',
  }), contexto(libroCafeId)), 200);
  await conEstado(guardarInicio(solicitud(dueno.token, `/libros/${libroCafeId}/inicio`, 'PUT', {
    bloques: [{ id: 'k_ventas', ancho: 1 }],
  }), contexto(libroCafeId)), 200);
  const plan = await conEstado(listarCuentas(solicitud(dueno.token, ruta), contexto(libroCafeId)), 200);
  cuentaConMovimientos = plan.find(({ codigo }: { codigo: string }) => codigo === '1.1.01.01').id;
  // Ficha válida para el aislamiento de RLS, creada por el mismo alta que usan los clientes.
  await ejecutarComando(await UsuarioAutenticado.desdeToken(dueno.token, 'app'), 'crear_tercero', randomUUID(), {
    libro_id: libroCafeId, rol: 'cliente', nombre: 'Cliente G5 Inventado',
  });
  // Caja queda con movimientos y saldo cero: un asiento y su reversa (datos inventados).
  const capital = plan.find(({ codigo }: { codigo: string }) => codigo === '3.1.01').id;
  const movimiento = await conEstado(registrarAsiento(solicitud(dueno.token, `/libros/${libroCafeId}/asientos`, 'POST', {
    fecha: '2026-01-02', tipo: 'manual', motivo: 'Aporte inventado',
    renglones: [{ cuenta_id: cuentaConMovimientos, debe: '1000' }, { cuenta_id: capital, haber: '1000' }],
  }), contexto(libroCafeId)), 201);
  await conEstado(revertirAsiento(solicitud(dueno.token, `/asientos/${movimiento.id}/reversa`, 'POST', {
    fecha: '2026-01-02',
  }), contexto(movimiento.id)), 201);
  await conEstado(guardarCotizacion(solicitud(dueno.token, `/sujetos/${cafeId}/cotizaciones`, 'POST', {
    origen: 'manual', valor: '1000,000001', fecha: '2026-03-02',
  }), contexto(cafeId)), 200);
  await conEstado(prepararCierre(solicitud(dueno.token, `/libros/${libroCafeId}/periodos`, 'POST', {
    mes: '2026-10', resultado_control: 'advertencia',
  }), contexto(libroCafeId)), 201);
  // Una importación pendiente en la bandeja y una regla enseñada, para el aislamiento de sus tablas.
  const ventas = plan.find(({ codigo }: { codigo: string }) => codigo === '4.1.01').id;
  const cuentaCsv = plan.find(({ codigo }: { codigo: string }) => codigo === '1.1.01.05')?.id
    ?? plan.find(({ codigo }: { codigo: string }) => codigo === '1.1.05.01').id;
  const { id: importacionId } = await conEstado(importar(solicitud(dueno.token, `/libros/${libroCafeId}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: cuentaCsv, nombre_archivo: 'csv-inventado.csv',
    contenido: 'fecha;concepto;importe\n02/03/2026;Venta inventada;100\nfin;1;100\n',
  }), contexto(libroCafeId)), 201);
  const [{ id: propuestaId }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas where importacion_id = ${importacionId}`);
  const cajasG5 = plan.find(({ codigo }: { codigo: string }) => codigo === '1.1.01.04').id;
  const ventaG5 = await conEstado(registrarAsiento(solicitud(dueno.token, `/libros/${libroCafeId}/asientos`, 'POST', {
    fecha: '2026-01-03', tipo: 'manual', motivo: 'Venta G5 inventada',
    renglones: [{ cuenta_id: cajasG5, debe: '100' }, { cuenta_id: ventas, haber: '100' }],
  }), contexto(libroCafeId)), 201);
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${propuestaId}`, 'PATCH', {
    contrapartida_id: ventas, ensenar_regla: 'venta',
  }), contexto(propuestaId)), 200);

  // Cuestionarios de entrada (R0-A): la dueña arma una SRL con dos socios y otra persona, un negocio a su
  // nombre con una tarjeta de uso mixto y alguien más que retira. Sirven para el aislamiento de sus tablas.
  const cuestionario = async (sesion: Sesion, finanzas: object, negocio: object) => {
    await conEstado(responderVos(solicitud(sesion.token, '/cuestionario/vos', 'POST', { nombre: 'Ana', profesionales: [] })), 200);
    await conEstado(responderFinanzas(solicitud(sesion.token, '/cuestionario/finanzas', 'POST', {
      lleva_finanzas_personales: false, ...finanzas,
    })), 200);
    const { sujeto_id } = await conEstado(responderNegocio(solicitud(sesion.token, '/cuestionario/negocio', 'POST', {
      lleva_negocio: true, tipo_negocio: 'gastronomia', datos_fiscales: 'despues', ...negocio,
    })), 200);
    return sujeto_id as string;
  };
  sociedadId = await cuestionario(dueno, {}, {
    nombre: 'Sociedad Ejemplo', forma: 'srl', socios: [
      { nombre: 'Persona A', cuit: '20123456786', porcentaje: '60' },
      { nombre: 'Persona B', cuit: '20111111112', porcentaje: '40' },
    ],
  });
  titular = await entrar(`titular-${randomUUID()}@example.com`, true);
  titularId = await cuestionario(titular, { uso_mixto: [{ tipo: 'tarjeta', nombre: 'Tarjeta Visa personal' }] }, {
    nombre: 'Kiosco Ejemplo', forma: 'persona_humana', personas_que_retiran: [{ nombre: 'Persona B' }],
  });
  // Una salida a persona en el libro de Kiosco Ejemplo deja una fila en public.renglones_personas para probar su RLS.
  const detalleTitular = await conEstado(sujeto(solicitud(titular.token, `/sujetos/${titularId}`), contexto(titularId)), 200);
  libroTitularId = detalleTitular.libros.find(({ nombre }: { nombre: string }) => nombre === 'Negocio').id;
  const cuentasTitular = await conEstado(listarCuentas(solicitud(titular.token, `/libros/${libroTitularId}/cuentas`), contexto(libroTitularId)), 200);
  const cajaTitular = cuentasTitular.find(({ codigo }: { codigo: string }) => codigo === '1.1.01.01').id;
  const [personaRetira] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.beneficiarios_retiros where sujeto_id = ${titularId} and orden > 0 limit 1`);
  const actorTitular = await UsuarioAutenticado.desdeToken(titular.token, 'app');
  await ejecutarComando(actorTitular, 'registrar_salida_persona', randomUUID(), {
    libro_id: libroTitularId,
    beneficiario_retiro_id: personaRetira.id,
    clasificacion: 'sueldo',
    cuenta_medio_id: cajaTitular,
    monto_centavos: '100000',
  });

  // Un segundo negocio de la dueña con el mismo CUIT que Café Ejemplo: comparte el contribuyente.
  ({ id: panaderiaId } = await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', { ...cafe, nombre: 'Panadería Ejemplo' })), 201));
  const panaderia = await conEstado(sujeto(solicitud(dueno.token, `/sujetos/${panaderiaId}`), contexto(panaderiaId)), 200);
  libroPanaderiaId = panaderia.libros[0].id;
  const rutaPanaderia = `/libros/${libroPanaderiaId}`;
  await conEstado(cargarPlan(solicitud(dueno.token, `${rutaPanaderia}/cuentas`, 'POST'), contexto(libroPanaderiaId)), 201);
  const planPanaderia = await conEstado(listarCuentas(solicitud(dueno.token, `${rutaPanaderia}/cuentas`), contexto(libroPanaderiaId)), 200);
  const cuentaPanaderia = (codigo: string) => planPanaderia.find((cuenta: { codigo: string }) => cuenta.codigo === codigo).id;
  await conEstado(registrarAsiento(solicitud(dueno.token, `${rutaPanaderia}/asientos`, 'POST', {
    fecha: '2026-01-02', tipo: 'manual', motivo: 'Aporte inventado a Panadería',
    renglones: [{ cuenta_id: cuentaPanaderia('1.1.01.03'), debe: '900' }, { cuenta_id: cuentaPanaderia('3.1.01'), haber: '900' }],
  }), contexto(libroPanaderiaId)), 201);
  await conPostgres(async (bd) => {
    await bd`insert into public.mapas_cobro (libro_id, caminos) values (${libroCafeId}, '[]')`;
    await bd`insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id)
      values (${libroCafeId}, 'efectivo', 0, 'Venta en Fudo', null)`;
    [{ contribuyente_id: cafeContribuyenteId }] = await bd<{ contribuyente_id: string }[]>`
      select contribuyente_id from public.sujetos where id = ${cafeId}`;
    [{ contribuyente_id: otroContribuyenteId }] = await bd<{ contribuyente_id: string }[]>`
      select contribuyente_id from public.sujetos where id = ${otroId}`;
    [{ contribuyente_id: sociedadContribuyenteId }] = await bd<{ contribuyente_id: string }[]>`
      select contribuyente_id from public.sujetos where id = ${sociedadId}`;
    expect(await bd`select contribuyente_id from public.sujetos where id = ${panaderiaId}`)
      .toEqual([{ contribuyente_id: cafeContribuyenteId }]);
    // Apertura (R0-E) y el detalle de una tarjeta, cargados directo para probar sólo el aislamiento.
    await bd`insert into public.aperturas (libro_id, asiento_id, fecha_arranque, lineas, abierta_por)
      values (${libroCafeId}, ${movimiento.id}, '2026-01-01', '[]', ${dueno.id})`;
    await bd`insert into public.aperturas_tarjeta (libro_id, cuenta_id, total_declarado_centavos, motivo)
      select ${libroCafeId}, id, 100, 'Ejemplo' from public.cuentas where libro_id = ${libroCafeId} and codigo = '2.1.02'`;
    await bd`insert into public.medios_pago (libro_id, nombre) values (${libroCafeId}, 'Efectivo')`;
    await bd`alter table public.billeteras_mp disable trigger billeteras_mp_verificar_cuentas`;
    await bd`insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id)
      select ${libroCafeId}, 'Billetera inventada', a.id, d.id from public.cuentas a, public.cuentas d
      where a.libro_id = ${libroCafeId} and a.codigo = '1.1.01.06' and d.libro_id = ${libroCafeId} and d.codigo = '1.1.01.03'`;
    await bd`alter table public.billeteras_mp enable trigger billeteras_mp_verificar_cuentas`;
    const [{ id: producto }] = await bd<{ id: string }[]>`
      insert into public.productos (libro_id, nombre) values (${libroCafeId}, 'Café de prueba') returning id`;
    await bd`insert into public.costos_producto (libro_id, producto_id, vigente_desde, costo_centavos)
      values (${libroCafeId}, ${producto}, '2026-01-01', 100)`;
    await bd`insert into public.productos_equivalencias (libro_id, nombre, producto_id)
      values (${libroCafeId}, 'Café de prueba', ${producto})`;
    await bd`insert into public.costos_fudo_pendientes (libro_id, venta_id, fecha, adiciones, faltantes)
      values (${libroCafeId}, 'venta-inventada', '2026-01-01', '[]', '[{"motivo":"sin_costo"}]')`;
    await bd`insert into public.cuentas_qr_ambiguas (libro_id, cuenta_id, codigo_anterior)
      select ${libroCafeId}, id, codigo from public.cuentas where libro_id = ${libroCafeId} and codigo = '1.1.01.06'`;
    await bd`insert into public.movimientos_mp (libro_id, billetera_mp_id, importacion_id, operacion_mp_id, fecha, tipo_transaccion, monto_neto_centavos, estado_r1, mp_clave)
      select ${libroCafeId}, b.id, ${importacionId}, 'MP-G5-1', '2026-03-02', 'Rendimientos', 100, 'para_r2', repeat('a', 64)
      from public.billeteras_mp b where b.libro_id = ${libroCafeId} limit 1`;
    await bd`insert into public.arqueos_caja (libro_id, fecha, saldo_libro_centavos, saldo_contado_centavos, diferencia_centavos, registrado_por)
      values (${libroCafeId}, '2026-03-02', 0, 0, 0, ${dueno.id})`;
    await bd`insert into public.ventas_pasarela (libro_id, pasarela, billetera_mp_id, cuenta_acreditar_id, importacion_id, operacion_id, creada_en, estado, bruto_centavos)
      select ${libroCafeId}, 'mercado_pago', b.id, b.cuenta_acreditar_id, ${importacionId}, 'MP-G5-VENTA-1', '2026-03-02T10:00:00-03:00', 'approved', 100
      from public.billeteras_mp b where b.libro_id = ${libroCafeId} limit 1`;
    await bd`insert into public.respuestas_propina_fudo (libro_id, propuesta_id, tanda_id, respuesta, propina_centavos, respondida_por)
      select ${libroCafeId}, id, gen_random_uuid(), 'no_se', 100, ${dueno.id} from public.propuestas where libro_id = ${libroCafeId} limit 1`;
    await bd`insert into public.desvios_aceptados (libro_id, fecha, origen, billetera_mp_id, diferencia_centavos, aceptado_por)
      select ${libroCafeId}, '2026-03-02', 'fudo', id, 100, ${dueno.id} from public.billeteras_mp where libro_id = ${libroCafeId} limit 1`;
    // Un agente con permiso y un resumen confirmado (R1-G), cargados directo para probar sólo el aislamiento.
    const [{ id: agente }] = await bd<{ id: string }[]>`
      insert into public.agentes (sujeto_id, persona_id, nombre, creado_por)
      values (${cafeId}, ${dueno.id}, 'Asistente de prueba', ${dueno.id}) returning id`;
    const [{ id: credencial }] = await bd<{ id: string }[]>`
      insert into finperz_privado.credenciales_mcp (sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${cafeId}, ${dueno.id}, 'Asistente de prueba', ${randomBytes(32).toString('hex')}, statement_timestamp() + interval '1 day', ${agente})
      returning id`;
    const [{ id: permisoAgente }] = await bd<{ id: string }[]>`
      insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
      values (${cafeId}, ${agente}, ${libroCafeId}, 'confirmar_resumen_ventas_fudo', ${dueno.id}) returning id`;
    await bd`insert into public.resumenes_agente (libro_id, fecha, asiento_id, agente_id, agente_nombre, credencial_id,
        permiso_id, otorgado_por, persona_id)
      values (${libroCafeId}, '2026-01-02', ${movimiento.id}, ${agente}, 'Asistente de prueba', ${credencial},
        ${permisoAgente}, ${dueno.id}, ${dueno.id})`;
    await bd`insert into public.tandas_propinas_mp (libro_id, creada_por, cantidad, total_centavos, huella)
      values (${libroCafeId}, ${dueno.id}, 1, 100, repeat('b', 32))`;
    await bd`insert into public.correcciones_propina (libro_id, origen, movimiento_mp_id, destino, importe_centavos, motivo, corregida_por)
      select ${libroCafeId}, 'mp', id, 'revisar', 100, 'Corrección G5 inventada', ${dueno.id}
      from public.movimientos_mp where libro_id = ${libroCafeId} and operacion_mp_id = 'MP-G5-1' limit 1`;
    await bd`insert into public.conteos_stock (libro_id, mes, cuenta_compras_id, cuenta_stock_id, inicial, compras, final, registrado_por)
      select libro_id, '2026-11-01', cuenta_compras_id, cuenta_stock_id, 0, 0, 0, ${dueno.id} from public.pares_stock where libro_id = ${libroCafeId} limit 1`;
    await bd`insert into public.menu_empresa (libro_id, items_ocultos, actualizado_por)
      values (${libroCafeId}, array['cheques-terceros'], ${dueno.id})`;
    const [{ id: sucursalG5 }] = await bd<{ id: string }[]>`
      insert into public.sucursales (libro_id, nombre, orden) values (${libroCafeId}, 'Sucursal G5', 1) returning id`;
    const [{ id: turnoG5 }] = await bd<{ id: string }[]>`
      insert into public.turnos (libro_id, nombre, orden) values (${libroCafeId}, 'Turno G5', 1) returning id`;
    await bd`insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id)
      values (${libroCafeId}, 'Caja G5', ${sucursalG5}, ${turnoG5})`;
    const [{ id: renglonG5 }] = await bd<{ id: string }[]>`
      select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${ventaG5.id} and c.codigo = '4.1.01'`;
    await bd`insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, actualizado_por)
      values (${renglonG5}, ${libroCafeId}, ${sucursalG5}, ${turnoG5}, ${dueno.id})`;
    await bd`insert into public.presupuestos_personales (libro_id, cuenta_id, mes, monto_centavos, actualizado_por)
      select ${libroCafeId}, id, '2026-03-01', 100000, ${dueno.id}
      from public.cuentas where libro_id = ${libroCafeId} and id <> ${cuentaConMovimientos} limit 1`;
    await bd`insert into public.propuestas_personales (libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos, creada_por, actor_tipo)
      values (${libroCafeId}, 'chat', 'Gasto inventado G5', '2026-03-02', 'gasto', 10000, ${dueno.id}, 'persona')`;
    await bd`insert into public.operaciones_vinculadas (tipo, negocio_sujeto_id, negocio_libro_id, persona_usuario_id, asiento_negocio_id, monto_total_centavos, estado_espejo, creado_por)
      values ('aporte', ${cafeId}, ${libroCafeId}, ${dueno.id}, ${movimiento.id}, 100000, 'sin_libro_personal', ${dueno.id})`;
  });
}, 60_000);

afterAll(liberarMotor);

test('el contador entra con segundo factor y sus permisos cambian con la misma sesión', async () => {
  const ruta = `/sujetos/${cafeId}`;
  await conEstado(sujetos(solicitud(dueno.aal1, '/sujetos')), 403);
  await conEstado(invitar(solicitud(tercero.token, `${ruta}/invitaciones`, 'POST', { correo: correoContador }), contexto(cafeId)), 403);

  const id = invitacionId;
  expect(await conEstado(invitar(pedidoInvitacion(), contexto(cafeId)), 201)).toEqual({ id });
  const contador = await entrar(correoContador, false);

  await conEstado(invitaciones(solicitud(contador.aal1, '/invitaciones')), 403);
  expect(await conEstado(invitaciones(solicitud(contador.token, '/invitaciones')), 200)).toEqual([{ id, sujeto_id: cafeId }]);
  await conEstado(aceptar(solicitud(tercero.token, '/invitaciones', 'POST', { invitacion_id: id })), 403);
  await conEstado(aceptar(solicitud(contador.aal1, '/invitaciones', 'POST', { invitacion_id: id })), 403);
  await conEstado(sujeto(solicitud(contador.token, ruta), contexto(cafeId)), 404);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: id })), 201);
  const detalle = await conEstado(sujeto(solicitud(contador.token, `${ruta}?fecha=2026-03-01`), contexto(cafeId)), 200);
  // Un libro por sujeto: el libro personal es otro sujeto, de la persona.
  expect(detalle.libros.map(({ nombre }: { nombre: string }) => nombre)).toEqual(['Negocio']);
  expect(detalle.condicion_fiscal).toMatchObject({ condicion: 'monotributo', categoria: 'A' });

  const vistaDelDueno = await conEstado(sujeto(solicitud(dueno.token, ruta), contexto(cafeId)), 200);
  const vinculada = vistaDelDueno.membresias.find(({ invitacion_id }: { invitacion_id: string }) => invitacion_id === id);
  expect(vinculada).toMatchObject({ usuario_id: contador.id, correo: correoContador, permisos: ['ver'] });
  expect(detalle.membresias).toEqual([{
    usuario_id: contador.id, rol: 'profesional', permisos: ['ver'], invitacion_id: null, correo: null,
  }]);

  const comprobar = (nombre: string) => permiso(solicitud(contador.token, `${ruta}/permisos?permiso=${nombre}`), contexto(cafeId));
  const cambiar = (token: string, permisos: string[]) => cambiarPermisos(solicitud(token, `${ruta}/permisos`, 'PATCH', {
    usuario_id: vinculada.usuario_id, permisos,
  }), contexto(cafeId));

  await conEstado(comprobar('ver'), 200);
  await conEstado(comprobar('confirmar_propuestas'), 403);
  await conEstado(comprobar('aprobar_cierre'), 403);
  await conEstado(cambiar(contador.token, ['aprobar_cierre']), 403);
  await conEstado(cambiar(dueno.token, ['confirmar_propuestas', 'aprobar_cierre']), 200);
  await conEstado(comprobar('confirmar_propuestas'), 200);
  await conEstado(comprobar('aprobar_cierre'), 200);
  await conEstado(cambiar(dueno.token, []), 200);
  await conEstado(comprobar('ver'), 403);
  await conEstado(sujeto(solicitud(contador.token, ruta), contexto(cafeId)), 404);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: id })), 201);
  await conEstado(sujeto(solicitud(contador.token, ruta), contexto(cafeId)), 404);

  await conPostgres(async (bd) => {
    const filas = await bd`select actor_id, actor_tipo, canal, accion, detalle from auditoria
      where sujeto_id = ${cafeId}
        and accion in ('crear_sujeto', 'invitar_contador', 'aceptar_invitacion', 'cambiar_permisos_contador') order by id`;
    expect(filas.map(({ actor_id, actor_tipo, canal, accion }) => [actor_id, actor_tipo, canal, accion])).toEqual([
      [dueno.id, 'persona', 'api', 'crear_sujeto'],
      [dueno.id, 'persona', 'api', 'invitar_contador'],
      [contador.id, 'persona', 'api', 'aceptar_invitacion'],
      [dueno.id, 'persona', 'api', 'cambiar_permisos_contador'],
      [dueno.id, 'persona', 'api', 'cambiar_permisos_contador'],
    ]);
    expect(filas.at(-1)?.detalle).toMatchObject({ usuario_id: contador.id, actuales: [] });
  });
}, 30_000);

test('el historial fiscal distingue marzo y el día del cambio', async () => {
  const ruta = `/sujetos/${cafeId}`;
  await conEstado(cambiarCondicion(solicitud(dueno.token, ruta, 'PATCH', {
    condicion: 'responsable_inscripto', desde: '2026-04-01',
  }), contexto(cafeId)), 200);

  for (const [fecha, condicion] of [['2026-03-31', 'monotributo'], ['2026-04-01', 'responsable_inscripto']]) {
    const detalle = await conEstado(sujeto(solicitud(dueno.token, `${ruta}?fecha=${fecha}`), contexto(cafeId)), 200);
    expect(detalle.condicion_fiscal.condicion).toBe(condicion);
  }
  await conPostgres(async (bd) => {
    const filas = await bd`select actor_id, canal from auditoria
      where sujeto_id = ${cafeId} and accion = 'cambiar_condicion_fiscal'`;
    expect([...filas]).toEqual([{ actor_id: dueno.id, canal: 'api' }]);
  });
});

async function comoTercero(bd: TransaccionPrueba, aal = 'aal2') {
  await comoUsuarioSQL(bd, tercero.id, { actor_tipo: 'persona', canal: 'api' }, aal);
}

async function verificarAislamiento(bd: TransaccionPrueba) {
  const visibles = await bd<{ id: string }[]>`select id from public.sujetos order by id`;
  expect(visibles.map(({ id }) => id), 'aislamiento de public.sujetos').toEqual([otroId]);
  expect(await bd`select id from public.sujetos where id = ${cafeId}`).toHaveLength(0);
  expect(await bd`select id from public.libros where sujeto_id = ${cafeId}`, 'aislamiento de public.libros').toHaveLength(0);
  expect(await bd`select desde from public.condiciones_fiscales where contribuyente_id = ${cafeContribuyenteId}`,
    'aislamiento de public.condiciones_fiscales').toHaveLength(0);
  expect(await bd`select usuario_id from public.membresias where sujeto_id = ${cafeId}`, 'aislamiento de public.membresias').toHaveLength(0);
  expect(await bd`select id from public.auditoria where sujeto_id = ${cafeId}`, 'aislamiento de public.auditoria').toHaveLength(0);
  expect(await bd`select id from public.invitaciones where sujeto_id = ${cafeId}`, 'aislamiento de public.invitaciones').toHaveLength(0);

  const usuarios = await bd<{ id: string }[]>`select id from public.usuarios order by id`;
  expect(usuarios.map(({ id }) => id), 'aislamiento de public.usuarios').toEqual([tercero.id]);
  expect(await bd`select id from public.cuentas where libro_id = ${libroCafeId}`, 'aislamiento de public.cuentas').toHaveLength(0);
  expect(await bd`select libro_id from public.mapas_cobro where libro_id = ${libroCafeId}`, 'aislamiento de public.mapas_cobro')
    .toHaveLength(0);
  expect(await bd`select libro_id from public.mapas_cobro_nodos where libro_id = ${libroCafeId}`, 'aislamiento de public.mapas_cobro_nodos')
    .toHaveLength(0);
  expect(await bd`select id from public.renglones where cuenta_id = ${cuentaConMovimientos}`,
    'aislamiento de public.renglones').toHaveLength(0);
  expect(await bd`select renglon_id from public.renglones_personas where libro_id = ${libroTitularId}`,
    'aislamiento de public.renglones_personas').toHaveLength(0);
  expect(await bd`select id from public.asientos where libro_id = ${libroCafeId}`,
    'aislamiento de public.asientos').toHaveLength(0);
  expect(await bd`select id from public.importaciones where libro_id = ${libroCafeId}`,
    'aislamiento de public.importaciones').toHaveLength(0);
  expect(await bd`select id from public.propuestas where libro_id = ${libroCafeId}`,
    'aislamiento de public.propuestas').toHaveLength(0);
  expect(await bd`select id from public.reglas where libro_id = ${libroCafeId}`,
    'aislamiento de public.reglas').toHaveLength(0);
  expect(await bd`select usuario_id from public.cuestionarios where usuario_id = ${dueno.id}`,
    'aislamiento de public.cuestionarios').toHaveLength(0);
  expect(await bd`select id from public.socios where contribuyente_id = ${sociedadContribuyenteId}`,
    'aislamiento de public.socios').toHaveLength(0);
  expect(await bd`select id from public.contribuyentes where id in (${cafeContribuyenteId}, ${sociedadContribuyenteId})`,
    'aislamiento de public.contribuyentes').toHaveLength(0);
  expect(await bd`select sujeto_id from public.estructuras_negocio where sujeto_id = ${titularId}`,
    'aislamiento de public.estructuras_negocio').toHaveLength(0);
  expect(await bd`select id from public.beneficiarios_retiros where sujeto_id = ${titularId}`,
    'aislamiento de public.beneficiarios_retiros').toHaveLength(0);
  expect(await bd`select id from public.cuentas_uso_mixto where sujeto_id = ${titularId}`,
    'aislamiento de public.cuentas_uso_mixto').toHaveLength(0);
  expect(await bd`select id from public.periodos where libro_id = ${libroCafeId}`,
    'aislamiento de public.periodos').toHaveLength(0);
  expect(await bd`select id from public.sucursales where libro_id = ${libroCafeId}`,
    'aislamiento de public.sucursales').toHaveLength(0);
  expect(await bd`select id from public.turnos where libro_id = ${libroCafeId}`,
    'aislamiento de public.turnos').toHaveLength(0);
  expect(await bd`select id from public.mapeo_cajas_fudo where libro_id = ${libroCafeId}`,
    'aislamiento de public.mapeo_cajas_fudo').toHaveLength(0);
  expect(await bd`select renglon_id from public.renglones_dimensiones where libro_id = ${libroCafeId}`,
    'aislamiento de public.renglones_dimensiones').toHaveLength(0);
  expect(await bd`select libro_id from public.stock_inicial where libro_id = ${libroCafeId}`,
    'aislamiento de public.stock_inicial').toHaveLength(0);
  expect(await bd`select libro_id from public.aperturas where libro_id = ${libroCafeId}`,
    'aislamiento de public.aperturas').toHaveLength(0);
  expect(await bd`select cuenta_id from public.aperturas_tarjeta where libro_id = ${libroCafeId}`,
    'aislamiento de public.aperturas_tarjeta').toHaveLength(0);
  expect(await bd`select id from public.medios_pago where libro_id = ${libroCafeId}`,
    'aislamiento de public.medios_pago').toHaveLength(0);
  expect(await bd`select id from public.billeteras_mp where libro_id = ${libroCafeId}`,
    'aislamiento de public.billeteras_mp').toHaveLength(0);
  expect(await bd`select id from public.agentes where sujeto_id = ${cafeId}`, 'aislamiento de public.agentes').toHaveLength(0);
  expect(await bd`select id from public.permisos_agente where sujeto_id = ${cafeId}`,
    'aislamiento de public.permisos_agente').toHaveLength(0);
  expect(await bd`select id from public.resumenes_agente where libro_id = ${libroCafeId}`,
    'aislamiento de public.resumenes_agente').toHaveLength(0);
  expect(await bd`select id from public.tandas_propinas_mp where libro_id = ${libroCafeId}`,
    'aislamiento de public.tandas_propinas_mp').toHaveLength(0);
  expect(await bd`select id from public.correcciones_propina where libro_id = ${libroCafeId}`,
    'aislamiento de public.correcciones_propina').toHaveLength(0);
  for (const tabla of ['productos', 'costos_producto', 'productos_equivalencias', 'costos_fudo_pendientes', 'respuestas_propina_fudo', 'desvios_aceptados', 'cuentas_qr_ambiguas', 'movimientos_mp', 'arqueos_caja', 'ventas_pasarela', 'tableros_inicio', 'menu_empresa', 'pares_stock', 'conteos_stock', 'terceros', 'presupuestos_personales', 'propuestas_personales']) {
    expect(await bd`select libro_id from public.${bd(tabla)} where libro_id = ${libroCafeId}`,
      `aislamiento de public.${tabla}`).toHaveLength(0);
  }
  expect(await bd`select id from public.operaciones_vinculadas where negocio_libro_id = ${libroCafeId}`,
    'aislamiento de public.operaciones_vinculadas').toHaveLength(0);
  expect(await bd`select id from public.cotizaciones where sujeto_id = ${cafeId}`,
    'aislamiento de public.cotizaciones').toHaveLength(0);
  expect((await bd<{ codigo: string }[]>`select codigo from public.monedas order by codigo`).map(({ codigo }) => codigo))
    .toEqual(['ARS', 'USD']);
  expect(await bd`select codigo from public.tipos_cuenta`).toHaveLength(13);
  await comoTercero(bd, 'aal1');
  expect(await bd`select codigo from public.monedas`, 'aislamiento de public.monedas').toHaveLength(0);
  expect(await bd`select codigo from public.tipos_cuenta`, 'aislamiento de public.tipos_cuenta').toHaveLength(0);
}

test('G5 aísla a Otro Negocio por SQL y por API con un identificador ajeno', async () => {
  const visibles = await conEstado(sujetos(solicitud(tercero.token, '/sujetos')), 200);
  expect(visibles.map(({ id }: { id: string }) => id)).toEqual([otroId]);
  await conEstado(sujeto(solicitud(tercero.token, `/sujetos/${cafeId}`), contexto(cafeId)), 404);
  await conEstado(consultarStock(solicitud(tercero.token, `/libros/${libroCafeId}/stock-inicial`), contexto(libroCafeId)), 404);

  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      await comoTercero(tx);
      await verificarAislamiento(tx);
    });
    await bd.begin(async (tx) => {
      await comoTercero(tx, 'aal1');
      expect(await tx`select id from public.sujetos`).toHaveLength(0);
    });
    await expect(bd.begin(async (tx) => {
      await comoTercero(tx);
      await tx`update public.sujetos set nombre = 'Intento de prueba' where id = ${cafeId}`;
    })).rejects.toMatchObject({ code: '42501' });
    await expect(bd.begin(async (tx) => {
      await comoTercero(tx);
      await tx`select clave from finperz_privado.claves_idempotencia where usuario_id = ${dueno.id}`;
    })).rejects.toMatchObject({ code: '42501' });
  });
});

// Los esquemas propios se descubren en el catálogo. Estos pertenecen a Postgres o Supabase.
const esquemasAdministrados = [
  'information_schema', 'auth', 'storage', 'realtime', '_realtime', 'supabase_migrations', 'supabase_functions',
  'extensions', 'vault', 'cron', 'net', 'pgsodium', 'pgsodium_masks', 'graphql', 'graphql_public', 'pgbouncer',
];
const tablas = await conPostgres((bd) => bd<{
  esquema: string;
  tabla: string;
  rls: boolean;
  politica: boolean;
  escritura: boolean;
}[]>`
  select n.nspname as esquema, c.relname as tabla, c.relrowsecurity as rls,
    exists (
      select 1 from pg_catalog.pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname
    ) as politica,
    has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE')
      or has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE') as escritura
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p') and n.nspname !~ '^pg_'
    and n.nspname <> all(${esquemasAdministrados}::text[])
  order by n.nspname, c.relname
`);
const tablasPublicas = tablas.filter(({ esquema }) => esquema === 'public');

test('todas las tablas de la aplicación tienen RLS y política y prohíben cambios directos', () => {
  expect(tablasPublicas.length).toBeGreaterThan(0);
  for (const { esquema, tabla, rls, politica, escritura } of tablas) {
    expect({ rls, politica, escritura }, `${esquema}.${tabla}`).toEqual({ rls: true, politica: true, escritura: false });
  }
});

test.each(tablasPublicas)('control negativo de G5 en public.$tabla', async ({ tabla }) => {
  const deshacer = new Error('rollback del control negativo');
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => {
      await tx`alter table public.${tx(tabla)} disable row level security`;
      await comoTercero(tx);
      await expect(verificarAislamiento(tx)).rejects.toThrow(`aislamiento de public.${tabla}`);
      throw deshacer;
    })).rejects.toBe(deshacer);
    await bd.begin(async (tx) => {
      await comoTercero(tx);
      await verificarAislamiento(tx);
    });
  });
});

test('el gateway de Supabase no expone datos ni comandos con un token aal2 válido', async () => {
  await conEstado(sujetos(solicitud(dueno.token, '/sujetos')), 200);
  const headers = {
    apikey: process.env.FINPERZ_SUPABASE_PUBLIC_KEY!,
    authorization: `Bearer ${dueno.token}`,
    'content-type': 'application/json',
  };
  const solicitudes = [
    { metodo: 'GET', ruta: '/rest/v1/' },
    { metodo: 'GET', ruta: '/rest/v1/sujetos?select=id' },
    {
      metodo: 'POST',
      ruta: '/rest/v1/rpc/ejecutar_comando',
      body: JSON.stringify({
        p_clave: claveInvitacion,
        p_operacion: 'invitar_contador',
        p_datos: { sujeto_id: cafeId, correo: correoContador },
      }),
    },
  ];
  for (const { metodo, ruta, body } of solicitudes) {
    const respuesta = await fetch(new URL(ruta, api), { method: metodo, headers, body, redirect: 'error' });
    expect([404, 502, 503], `${metodo} ${ruta} devolvió ${respuesta.status}`).toContain(respuesta.status);
    console.info(`${metodo} ${ruta} → HTTP ${respuesta.status}`);
    await respuesta.body?.cancel();
  }
});

test('carga el modelo completo de gastronomía y protege la cuenta con movimientos', async () => {
  const uri = `/libros/${libroCafeId}/cuentas`;
  const consultar = (token = dueno.token) => listarCuentas(solicitud(token, uri), contexto(libroCafeId));
  const plan: { codigo: string; id: string; nombre: string; activa: boolean; es_base: boolean }[] = await conEstado(consultar(), 200);
  const rubros = ['activo', 'pasivo', 'patrimonio', 'ingreso', 'egreso'];
  const semillaEsperada = await conPostgres((bd) =>
    bd<{ codigo: string; padre: string | null; tipo: string; naturaleza: string; es_iva: boolean; rol: string | null }[]>`
      select codigo, padre, tipo, naturaleza, es_iva, rol from finperz_privado.plan_base
      where plan = 'negocio' and (semilla or rol = 'retiros_titular') order by codigo`);
  expect(plan.filter(({ es_base }) => es_base).map(({ codigo }) => codigo)).toEqual(semillaEsperada.map(({ codigo }) => codigo));
  const porCodigo = new Map(plan.map((cuenta) => [cuenta.codigo, cuenta]));
  const padresConHijas = new Set(semillaEsperada.map((c) => c.padre).filter(Boolean));
  for (const esperado of semillaEsperada) {
    const cuenta = porCodigo.get(esperado.codigo)!;
    const esHoja = esperado.padre !== null && !padresConHijas.has(esperado.codigo)
      && !['anticipos_utilidades', 'utilidades_a_pagar'].includes(esperado.rol ?? '');
    const conClienteG5 = esperado.codigo === '1.1.03.01';
    expect(cuenta, esperado.codigo).toMatchObject({
      padre_id: esperado.padre ? porCodigo.get(esperado.padre)?.id : null,
      tipo: esperado.tipo,
      imputable: conClienteG5 ? false : esHoja,
      // Única excepción del plan base (#370): 1.1.01.02 va en USD; el resto de las hojas exige ARS.
      moneda: conClienteG5 ? null : esHoja ? (esperado.codigo === '1.1.01.02' ? 'USD' : 'ARS') : null,
      naturaleza: esperado.naturaleza,
      activa: !esperado.es_iva,
    });
  }
  expect(rubros).toHaveLength(5);
  expect(plan.filter(({ nombre }) => /\biva\b/i.test(nombre)).map(({ codigo }) => codigo)).toEqual([
    '1.1.05.03', '1.1.05.04', '1.1.05.05', '1.1.05.06', '2.1.04.04', '2.1.04.05',
  ]);
  expect(porCodigo.get('2.1.06.01')?.nombre).toBe('Propinas a distribuir');
  expect(porCodigo.get('1.2.02')?.nombre).toBe('Amortización acumulada');
  const caja = porCodigo.get('1.1.01.01')!;
  await conEstado(consultar(tercero.token), 404);
  await conEstado(cargarPlan(solicitud(tercero.token, uri, 'POST'), contexto(libroCafeId)), 403);
  await conEstado(cargarPlan(solicitud(dueno.token, uri, 'POST'), contexto(libroCafeId)), 409);

  const paramsCuenta = (cuentaId: string) => ({ params: Promise.resolve({ id: libroCafeId, cuentaId }) });
  const protegida = `${uri}/${caja.id}`;
  // Caja es mínima del plan base: no se borra ni se desactiva (#95, #296). Una cuenta propia con movimientos tampoco; sin movimientos, sí.
  const rechazo = await conEstado(borrarCuenta(solicitud(dueno.token, protegida, 'DELETE'), paramsCuenta(caja.id)), 409);
  expect(rechazo.error).toContain('plan base');
  const rechazoDesactivar = await conEstado(desactivarCuenta(solicitud(dueno.token, protegida, 'PATCH'), paramsCuenta(caja.id)), 409);
  expect(rechazoDesactivar.error).toContain('mínima');
  await conEstado(borrarCuenta(solicitud(dueno.token, protegida, 'DELETE'), paramsCuenta(caja.id)), 409);
  const disponibilidades = porCodigo.get('1.1.01')!.id;
  const propia = await conEstado(crearSubcuenta(solicitud(dueno.token, `/cuentas/${disponibilidades}/subcuentas`, 'POST', {
    nombre: 'Caja chica inventada',
  }), contexto(disponibilidades)), 201);
  expect(propia).toMatchObject({ codigo: '1.1.01.50' });
  const capital = porCodigo.get('3.1.01')!.id;
  await conEstado(registrarAsiento(solicitud(dueno.token, `/libros/${libroCafeId}/asientos`, 'POST', {
    fecha: '2026-01-03', tipo: 'manual', motivo: 'Movimiento inventado en una cuenta propia',
    renglones: [{ cuenta_id: propia.id, debe: '500' }, { cuenta_id: capital, haber: '500' }],
  }), contexto(libroCafeId)), 201);
  const conMovimientos = await conEstado(borrarCuenta(solicitud(dueno.token, `${uri}/${propia.id}`, 'DELETE'), paramsCuenta(propia.id)), 409);
  expect(conMovimientos.error).toContain('movimientos');
  const vacia = await conEstado(crearSubcuenta(solicitud(dueno.token, `/cuentas/${disponibilidades}/subcuentas`, 'POST', {
    nombre: 'Cuenta propia sin movimientos',
  }), contexto(disponibilidades)), 201);
  expect(vacia).toMatchObject({ codigo: '1.1.01.51' });
  await conEstado(borrarCuenta(solicitud(dueno.token, `${uri}/${vacia.id}`, 'DELETE'), paramsCuenta(vacia.id)), 200);
  const desactivable = await conEstado(crearSubcuenta(solicitud(dueno.token, `/cuentas/${disponibilidades}/subcuentas`, 'POST', {
    nombre: 'Cuenta propia para desactivar',
  }), contexto(disponibilidades)), 201);
  expect(desactivable).toMatchObject({ codigo: '1.1.01.51' });
  await conEstado(desactivarCuenta(solicitud(dueno.token, `${uri}/${desactivable.id}`, 'PATCH'), paramsCuenta(desactivable.id)), 200);

  const luego = await conEstado(consultar(), 200);
  expect(luego).toContainEqual(expect.objectContaining({ id: caja.id, activa: true }));
  expect(luego).toContainEqual(expect.objectContaining({ id: desactivable.id, activa: false }));
  expect(luego).not.toContainEqual(expect.objectContaining({ id: vacia.id }));
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.renglones where cuenta_id = ${caja.id}`).toHaveLength(2);
  });
});

test('avisa si no hay fuente y registra cotizaciones manuales y simuladas conservando revisiones', async () => {
  const uri = `/sujetos/${cafeId}/cotizaciones`;
  const fecha = '2026-03-03';
  const consulta = `${uri}?fecha=${fecha}`;
  const leer = () => cotizaciones(solicitud(dueno.token, consulta), contexto(cafeId));
  const cargar = (datos: object, clave = randomUUID()) => guardarCotizacion(
    solicitud(dueno.token, uri, 'POST', { fecha, ...datos }, clave), contexto(cafeId),
  );
  const tipo = 'BNA vendedor';
  expect(await conEstado(leer(), 200)).toMatchObject({ estado: 'requiere_carga_manual', tipo, cotizaciones: [] });
  expect(await conEstado(cargar({ origen: 'automatica' }), 200)).toMatchObject({ estado: 'requiere_carga_manual', tipo });
  await conEstado(cargar({ origen: 'manual', valor: 1234.56789 }), 400);
  await conEstado(cargar({ origen: 'manual', valor: '0' }), 400);
  await conEstado(cargar({ origen: 'manual', valor: '1234,5678901' }), 400);
  for (const valor of ['1.450', '1.450,50']) {
    expect(await conEstado(cargar({ origen: 'manual', valor }), 400))
      .toEqual({ error: 'Usá coma para los decimales, sin puntos de miles' });
  }

  const actor = await UsuarioAutenticado.desdeToken(dueno.token, 'api');
  const pedido = { sujeto_id: cafeId, fecha, origen: 'automatica' };
  const noResponde = { consultar: vi.fn().mockRejectedValue(new Error('caída de prueba')) };
  await expect(registrarCotizacion(actor, randomUUID(), pedido, noResponde)).resolves.toMatchObject({
    estado: 'requiere_carga_manual', tipo, aviso: expect.stringContaining('manualmente'),
  });
  expect(noResponde.consultar).toHaveBeenCalledOnce();

  const simulada = { consultar: vi.fn(async () => {
    await conPostgres(async (bd) => {
      const activas = await bd`select pid from pg_stat_activity where usename = 'finperz_motor' and xact_start is not null`;
      if (activas.length) throw new Error('La fuente se consultó dentro de una transacción.');
    });
    return { fuente: 'Proveedor ficticio', valorMillonesimas: 1_234_567_890n };
  }) };
  const clave = randomUUID();
  const original = await registrarCotizacion(actor, clave, pedido, simulada);
  expect(original).toMatchObject({ estado: 'registrada' });
  expect(await registrarCotizacion(actor, clave, pedido, noResponde)).toEqual(original);
  expect(noResponde.consultar).toHaveBeenCalledOnce();
  expect(simulada.consultar).toHaveBeenCalledWith({ fecha, tipo }, expect.any(AbortSignal));
  await expect(registrarCotizacion(actor, clave, { ...pedido, tipo: 'MEP' }, simulada)).rejects.toMatchObject({ codigo: 'conflicto' });
  await conEstado(cargar({ origen: 'manual', valor: '1450,5' }, clave), 409);

  const manual = await conEstado(cargar({ origen: 'manual', valor: '1450,5' }), 200);
  const historial = await conEstado(leer(), 200);
  expect(historial.cotizaciones).toEqual([
    expect.objectContaining({ id: manual.id, tipo, fecha, origen: 'manual', fuente: 'manual', valor_millonesimas: '1450500000' }),
    expect.objectContaining({ tipo, fecha, origen: 'automatica', fuente: 'Proveedor ficticio', valor_millonesimas: '1234567890' }),
  ]);
  await conEstado(cotizaciones(solicitud(tercero.token, consulta), contexto(cafeId)), 404);
});

test('dos pedidos automáticos concurrentes con la misma clave guardan una sola cotización', async () => {
  const actor = await UsuarioAutenticado.desdeToken(dueno.token, 'api');
  const clave = randomUUID();
  const fecha = '2026-03-07';
  const solicitud = { sujeto_id: cafeId, fecha, origen: 'automatica' };
  const fuente = { consultar: async () => ({ fuente: 'Proveedor ficticio', valorMillonesimas: 1_450_000_000n }) };
  const [primera, segunda] = await Promise.all([
    registrarCotizacion(actor, clave, solicitud, fuente),
    registrarCotizacion(actor, clave, solicitud, fuente),
  ]);
  expect(primera).toMatchObject({ estado: 'registrada', id: expect.any(String) });
  expect(segunda).toEqual(primera);
  await conPostgres(async (bd) => {
    expect(await bd`select id::text from public.cotizaciones where sujeto_id = ${cafeId} and fecha = ${fecha}`)
      .toEqual([{ id: primera.id }]);
  });
});

async function comoDuenoSQL(tx: TransaccionPrueba) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
}

const fechaSinCotizaciones = '2026-03-06';

async function comprobarRechazoDeCotizacionAutomatica(tx: TransaccionPrueba) {
  await comoDuenoSQL(tx);
  await expect(tx.savepoint(async (usuario) => {
    await usuario`select public.guardar_cotizacion_automatica(${randomUUID()}::uuid, ${cafeId}::uuid,
      ${fechaSinCotizaciones}::date, 'BNA vendedor', 'Fuente ficticia', '1499000000')`;
  })).rejects.toMatchObject({ code: '42501' });
}

test('solo el rol del adaptador puede guardar cotizaciones automáticas', async () => {
  await enTransaccionDePrueba(async (tx) => {
    expect(await tx`select rolcanlogin,
      pg_has_role('finperz_motor', 'finperz_cotizador', 'SET') as motor,
      pg_has_role('authenticated', 'finperz_cotizador', 'SET') as authenticated
      from pg_roles where rolname = 'finperz_cotizador'`).toEqual([{ rolcanlogin: false, motor: true, authenticated: false }]);
    await comprobarRechazoDeCotizacionAutomatica(tx);
  });

  const entrada = {
    sujeto_id: cafeId, fecha: fechaSinCotizaciones, tipo: 'BNA vendedor',
    origen: 'automatica', fuente: 'Fuente ficticia', valor_millonesimas: '1499000000',
  };
  await enTransaccionDePrueba(async (tx) => {
    await comoDuenoSQL(tx);
    for (const comando of ['guardar_cotizacion', 'guardar_cotizacion_automatica', 'guardar_cotizacion_manual']) {
      await expect(tx.savepoint(async (usuario) => {
        await usuario`select * from public.ejecutar_comando(
          ${randomUUID()}::uuid, ${comando}, ${JSON.stringify(entrada)}::text::jsonb)`;
      })).rejects.toMatchObject({ code: '22023' });
    }
  });

  const actor = await UsuarioAutenticado.desdeToken(dueno.token, 'api');
  // @ts-expect-error El comando automático no forma parte del despachador del motor.
  await expect(ejecutarComando(actor, 'guardar_cotizacion_automatica', randomUUID(), entrada))
    .rejects.toMatchObject({ codigo: 'entrada' });

  const uri = `/sujetos/${cafeId}/cotizaciones`;
  for (const campos of [{ fuente: 'Fuente ficticia' }, { valor: '1499' }, { valor_millonesimas: '1499000000' }]) {
    await conEstado(guardarCotizacion(solicitud(dueno.token, uri, 'POST', {
      fecha: fechaSinCotizaciones, origen: 'automatica', ...campos,
    }), contexto(cafeId)), 400);
  }
  await conEstado(guardarCotizacion(solicitud(dueno.token, uri, 'POST', {
    fecha: fechaSinCotizaciones, origen: 'manual', valor: '1499', fuente: 'Fuente ficticia',
  }), contexto(cafeId)), 400);
});

test('control negativo de cotizaciones: si se concede EXECUTE a authenticated, falla el chequeo', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await tx`grant execute on function public.guardar_cotizacion_automatica(uuid, uuid, date, text, text, text)
      to authenticated`;
    await expect(comprobarRechazoDeCotizacionAutomatica(tx)).rejects.toThrow('promise resolved');
  });
  await enTransaccionDePrueba(comprobarRechazoDeCotizacionAutomatica);
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.cotizaciones where sujeto_id = ${cafeId} and fecha = ${fechaSinCotizaciones}`)
      .toHaveLength(0);
  });
});

function crearCuentaDePrueba(
  tx: TransaccionPrueba, codigo: string, padreId: string | null, tipo = 'activo',
) {
  return tx<{ id: string }[]>`insert into public.cuentas (libro_id, codigo, padre_id, nombre, tipo, naturaleza, moneda)
    values (${libroCafeId}, ${codigo}, ${padreId}, 'Cuenta inventada', ${tipo}, 'deudora', ${padreId ? 'ARS' : null})
    returning id`;
}

const reglasDelArbol = [
  {
    nombre: 'solo una hoja con padre es imputable y tiene moneda',
    errorSinProteccion: 'imputable',
    quitar: (tx: TransaccionPrueba) => tx`alter table public.cuentas disable trigger cuentas_actualizar_hijas`,
    comprobar: async (tx: TransaccionPrueba) => {
      const [raiz] = await crearCuentaDePrueba(tx, '9', null);
      const [intermedio] = await crearCuentaDePrueba(tx, '9.1', raiz.id);
      const estado = async (id: string) => (await tx`select imputable, moneda from public.cuentas where id = ${id}`)[0];
      expect(await estado(intermedio.id)).toEqual({ imputable: true, moneda: 'ARS' });
      const [hoja] = await crearCuentaDePrueba(tx, '9.1.01', intermedio.id);
      expect(await estado(raiz.id)).toEqual({ imputable: false, moneda: null });
      expect(await estado(intermedio.id)).toEqual({ imputable: false, moneda: null });
      expect(await estado(hoja.id)).toEqual({ imputable: true, moneda: 'ARS' });
      await tx`delete from public.cuentas where id = ${hoja.id}`;
      expect(await estado(intermedio.id)).toEqual({ imputable: true, moneda: 'ARS' });
    },
  },
  {
    nombre: 'una cuenta con saldo propio no puede quedar como agrupadora',
    errorSinProteccion: 'promise resolved',
    quitar: (tx: TransaccionPrueba) => tx`alter table public.cuentas disable trigger cuentas_saldo_propio_cero`,
    comprobar: async (tx: TransaccionPrueba) => {
      // 1.1.01.03 admite subcuentas y en Panadería tiene saldo.
      const [padre] = await tx<{ id: string }[]>`select id from public.cuentas
        where libro_id = ${libroPanaderiaId} and codigo = '1.1.01.03'`;
      await expect(tx.savepoint(async (intento) => {
        await intento`insert into public.cuentas (libro_id, codigo, padre_id, nombre, tipo, naturaleza, moneda)
          values (${libroPanaderiaId}, '1.1.01.03.50', ${padre.id}, 'Billetera inventada', 'activo', 'deudora', 'ARS')`;
        await intento`set constraints public.cuentas_saldo_propio_cero immediate`;
      })).rejects.toMatchObject({
        constraint_name: 'cuentas_saldo_propio_cero',
        message: 'La cuenta tiene saldo; reclasificalo a las subcuentas en la misma operación.',
      });
    },
  },
  {
    nombre: 'una subcuenta conserva el tipo del padre',
    errorSinProteccion: 'promise resolved',
    quitar: (tx: TransaccionPrueba) => tx`alter table public.cuentas drop constraint cuentas_padre_fk`,
    comprobar: async (tx: TransaccionPrueba) => {
      const [padre] = await crearCuentaDePrueba(tx, '9', null);
      await expect(tx.savepoint(async (intento) => {
        await crearCuentaDePrueba(intento, '9.01', padre.id, 'pasivo');
      })).rejects.toMatchObject({ constraint_name: 'cuentas_padre_fk' });
    },
  },
  {
    nombre: 'el código de la subcuenta comienza con el código del padre',
    errorSinProteccion: 'promise resolved',
    quitar: (tx: TransaccionPrueba) => tx`alter table public.cuentas drop constraint cuentas_codigo_hijo`,
    comprobar: async (tx: TransaccionPrueba) => {
      const [padre] = await crearCuentaDePrueba(tx, '9', null);
      await expect(tx.savepoint(async (intento) => {
        await crearCuentaDePrueba(intento, '8.01', padre.id);
      })).rejects.toMatchObject({ constraint_name: 'cuentas_codigo_hijo' });
    },
  },
  {
    nombre: 'un renglón nuevo solo referencia una cuenta imputable',
    errorSinProteccion: 'promise resolved',
    quitar: (tx: TransaccionPrueba) => tx`alter table public.renglones disable trigger renglones_verificar_imputable`,
    comprobar: async (tx: TransaccionPrueba) => {
      const [raiz] = await crearCuentaDePrueba(tx, '9', null);
      const [asiento] = await tx<{ id: string }[]>`insert into public.asientos
        (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
        values (${libroCafeId}, '2026-01-05', 'manual', 'Prueba inventada', ${dueno.id}, 'persona', 'api') returning id`;
      await expect(tx.savepoint(async (intento) => {
        await intento`insert into public.renglones (asiento_id, orden, cuenta_id, debe, moneda)
          values (${asiento.id}, 1, ${raiz.id}, 100, 'ARS')`;
      })).rejects.toMatchObject({ constraint_name: 'renglones_cuenta_imputable' });
    },
  },
];

test.each(reglasDelArbol)('estructura del plan: $nombre', async ({ comprobar }) => {
  await enTransaccionDePrueba(comprobar);
});

test.each(reglasDelArbol)('control negativo del plan: $nombre', async ({ quitar, comprobar, errorSinProteccion }) => {
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow(errorSinProteccion);
  });
  await enTransaccionDePrueba(comprobar);
});

test('normaliza el CUIT y valida dígito y prefijo por la API y en SQL', async () => {
  const alta = (datos: object, clave = randomUUID()) => crear(solicitud(dueno.token, '/sujetos', 'POST', {
    ...cafe, condicion: 'responsable_inscripto', categoria: undefined, ...datos,
  }, clave));
  const clave = randomUUID();
  const normalizado = await conEstado(alta({ cuit: '20-12345678-6' }, clave), 201);
  expect(await conEstado(alta({ cuit: '20123456786' }, clave), 201)).toEqual(normalizado);
  // Una sociedad no es monotributista (R0-A): la alta jurídica va como responsable inscripta.
  const juridico = await conEstado(alta({ cuit: '30712345671', tipo: 'persona_juridica', condicion: 'responsable_inscripto' }), 201);
  const cuit = '20123456780';
  const respuesta = await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', { ...cafe, cuit })), 400);
  expect(respuesta).toEqual({ error: 'El dígito verificador del CUIT no es válido.' });
  expect(await conEstado(alta({ cuit: '30712345671' }), 400))
    .toEqual({ error: 'El prefijo del CUIT no corresponde al tipo de sujeto.' });

  await conPostgres(async (bd) => {
    expect(await bd`select cuit from public.sujetos where id = ${normalizado.id}`).toEqual([{ cuit: '20123456786' }]);
    expect(await bd`select cuit from public.sujetos where id = ${juridico.id}`).toEqual([{ cuit: '30712345671' }]);
    expect(await bd`select cuit from public.sujetos where id = ${otroId}`).toEqual([{ cuit: '20111111112' }]);
    // El CUIT vive en el contribuyente; el negocio lo toma de ahí.
    await expect(bd`insert into public.contribuyentes (tipo, cuit) values ('persona_humana', ${cuit})`)
      .rejects.toMatchObject({ code: '23514', constraint_name: 'contribuyentes_cuit_digito_valido' });
    await expect(bd`insert into public.contribuyentes (tipo, cuit) values ('persona_humana', '30712345671')`)
      .rejects.toMatchObject({ code: '23514', constraint_name: 'contribuyentes_cuit_prefijo' });
  });
});

test('REST identifica el campo faltante al crear un sujeto y los rechazos de negocio de Postgres', async () => {
  const alta = (datos: object) => crear(solicitud(dueno.token, '/sujetos', 'POST', datos));
  expect(await conEstado(alta({ ...cafe, condicion: undefined }), 400))
    .toEqual({ error: 'condicion: elegí monotributo, responsable_inscripto o exento.' });
  expect(await conEstado(alta({ ...cafe, nombre: undefined }), 400))
    .toEqual({ error: 'nombre: es obligatorio.' });
  expect(await conEstado(alta({ ...cafe, cuit: '123' }), 400))
    .toEqual({ error: 'cuit: debe tener 11 dígitos, con o sin guiones.' });
  expect(await conEstado(alta({ ...cafe, desde: '0000-01-01' }), 400))
    .toEqual({ error: 'desde: la fecha no es válida o está fuera de rango.' });

  expect(await conEstado(cambiarCondicion(solicitud(dueno.token, `/sujetos/${cafeId}`, 'PATCH', {
    condicion: 'monotributo', categoria: 'D', desde: '2025-12-31',
  }), contexto(cafeId)), 400)).toEqual({
    error: 'desde: debe ser posterior a la fecha de inicio de la condición fiscal vigente.',
  });
  expect(await conEstado(invitar(solicitud(dueno.token, `/sujetos/${cafeId}/invitaciones`, 'POST', {
    correo: correoDueno,
  }), contexto(cafeId)), 400)).toEqual({ error: 'correo: indicá una dirección válida distinta de la tuya.' });
});

test.each([
  ['0', 'valor: la cotización debe ser mayor que cero.'],
  ['9999999999999999999', 'valor: el importe o su equivalente en pesos excede el máximo permitido.'],
])('explica el rechazo de la base para una cotización fuera de rango', async (valor_millonesimas, mensaje) => {
  const actor = await UsuarioAutenticado.desdeToken(dueno.token, 'api');
  await expect(ejecutarComando(actor, 'guardar_cotizacion_manual', randomUUID(), {
    sujeto_id: cafeId, fecha: '2026-03-04', valor_millonesimas,
  })).rejects.toMatchObject({ codigo: 'entrada', message: mensaje });
});

test('la base rechaza una cotización fraccionaria antes de convertirla a bigint', async () => {
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => {
      await comoDuenoSQL(tx);
      const entrada = { sujeto_id: cafeId, fecha: '2026-03-04', tipo: 'BNA vendedor', valor_millonesimas: '100.5' };
      await tx`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'guardar_cotizacion_manual', ${JSON.stringify(entrada)}::text::jsonb)`;
    })).rejects.toMatchObject({ code: '22023' });
  });
});

test('sin el respaldo de la base entraría el CUIT inválido y se borraría la cuenta con movimientos', async () => {
  const deshacer = new Error('rollback del control negativo de restricciones');
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => {
      await tx`alter table public.contribuyentes drop constraint contribuyentes_cuit_digito_valido`;
      await tx`alter table public.renglones drop constraint renglones_cuenta_fk`;
      // Caja también es del plan base (#95): este control quita los dos respaldos de la base.
      await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
      const comprobarCuit = async () => {
        await expect(tx`insert into public.contribuyentes (tipo, cuit)
          values ('persona_humana', '20123456780')`).rejects.toMatchObject({ code: '23514' });
      };
      const comprobarCuenta = async () => {
        await expect(tx`delete from public.cuentas where id = ${cuentaConMovimientos}`).rejects.toMatchObject({ code: '23503' });
      };

      await expect(comprobarCuit()).rejects.toThrow('promise resolved');
      await expect(comprobarCuenta()).rejects.toThrow('promise resolved');
      throw deshacer;
    })).rejects.toBe(deshacer);

    expect(await bd`select id from public.contribuyentes where cuit = '20123456780'`).toHaveLength(0);
    expect(await bd`select id from public.cuentas where id = ${cuentaConMovimientos}`).toHaveLength(1);
  });
});

async function comprobarAislamientoMismoCuit(tx: TransaccionPrueba) {
  for (const [sesion, negocio, libro] of [[titular, cafeId, libroCafeId], [tercero, panaderiaId, libroPanaderiaId]] as const) {
    await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'api' });
    const [fila] = await tx`
      select
        array(select id::text from public.sujetos where id in (${cafeId}, ${panaderiaId}) order by id) as sujetos,
        (select count(*)::int from public.libros where sujeto_id in (${cafeId}, ${panaderiaId})) as libros,
        (select count(distinct l.sujeto_id)::int from public.cuentas c join public.libros l on l.id = c.libro_id
          where l.sujeto_id in (${cafeId}, ${panaderiaId})) as cuentas,
        (select count(*)::int from public.contribuyentes where id = ${cafeContribuyenteId}) as contribuyente,
        array(select distinct libro_id::text from public.asientos
          where libro_id in (${libroCafeId}, ${libroPanaderiaId})) as libros_con_asientos,
        array(select distinct s.id::text from public.condiciones_fiscales f
          join public.sujetos s on s.contribuyente_id = f.contribuyente_id
          where s.id in (${cafeId}, ${panaderiaId})) as negocios_con_condicion,
        array(select distinct contribuyente_id::text from public.condiciones_fiscales
          where contribuyente_id in (${cafeContribuyenteId}, ${otroContribuyenteId})) as condiciones_fiscales
    `;
    await tx`reset role`;
    expect(fila, 'aislamiento de asientos y vigencias por negocio').toMatchObject({
      sujetos: [negocio], libros: 1, cuentas: 1, contribuyente: 1, libros_con_asientos: [libro],
      negocios_con_condicion: [negocio],
    });
    const condicionesEsperadas = sesion === tercero ? [cafeContribuyenteId, otroContribuyenteId] : [cafeContribuyenteId];
    expect(fila.condiciones_fiscales.sort(), 'aislamiento de condiciones fiscales de otros contribuyentes')
      .toEqual(condicionesEsperadas.sort());
  }
}

test('los disparadores de terceros quedan activos al terminar G5', async () => {
  expect(await conPostgres((bd) => bd<{ n: number; apagados: number }[]>`
    select count(*)::int as n, count(*) filter (where tgenabled <> 'O')::int as apagados
    from pg_trigger where not tgisinternal and tgname in (
      'cuentas_crear_tercero', 'cuentas_proteger_tercero', 'cuentas_sincronizar_tercero_activa',
      'cuentas_sincronizar_tercero_nombre', 'cuentas_tercero_al_desactivar', 'terceros_inmutables_truncate',
      'terceros_sincronizar_cuenta_activa', 'terceros_sincronizar_cuenta_nombre', 'terceros_verificar_cuenta')`))
    .toEqual([{ n: 9, apagados: 0 }]);
});

test.each([
  { tabla: null, efecto: '' },
  { tabla: 'asientos', efecto: 'aislamiento de asientos y vigencias por negocio' },
  { tabla: 'condiciones_fiscales', efecto: 'aislamiento de condiciones fiscales de otros contribuyentes' },
])('dos negocios del mismo CUIT: cada profesional ve su libro y la condición común (control: $tabla)', async ({ tabla, efecto }) => {
  await enTransaccionDePrueba(async (tx) => {
    // La dueña comparte Café con una persona y Panadería con otra. Las membresías se deshacen.
    for (const [sesion, negocio] of [[titular, cafeId], [tercero, panaderiaId]] as const) {
      await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
        values (${negocio}, ${sesion.id}, 'profesional', array['ver'], 'contador')`;
    }
    await comprobarAislamientoMismoCuit(tx);
    if (tabla) {
      await tx`alter table public.${tx(tabla)} disable row level security`;
      await expect(comprobarAislamientoMismoCuit(tx)).rejects.toThrow(efecto);
    }
  });
});
