// R1-G (#91, ficha G v4): la IA importa Fudo por MCP y confirma el resumen diario solo con permiso
// de su agente y con todos los controles del día al centavo. Datos inventados.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { estructuraCierreEjemplo } from '../../fixtures/fudo-cierre-ejemplo';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  crearCredencialAsistente, darBajaAgente, ejecutarComando, listarAgentes, listarPropuestas, otorgarPermisoAgente,
  renombrarAgente, revertirResumenVentasFudo, revocarCredencialAsistente, revocarPermisoAgente, UsuarioAutenticado,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';
import {
  archivoFudo, asumirRolDePrueba, bloqueadoOTerminado, cambiarFuncion, comoAprobadorSQL, esperarBloqueo, herramienta, pedidoMcp,
  RECHAZO_RESUELTO, servidorMcp, transaccionRetenida,
} from './mcp-agentes';

type Operacion = Parameters<typeof ejecutarComando>[1];
type Agente = { agente_id: string; id: string; token: string };

let servidor: Awaited<ReturnType<typeof servidorMcp>>;
let sesion: Sesion;
let sesionContador: Sesion;
let dueno: UsuarioAutenticado;
let contador: UsuarioAutenticado;
let sujeto: string;
let libro: string;
let otroSujeto: { id: string; libro: string };
let caja: string;
let ventas: string;
let gastos: string;
let retiros: string;
let uno: Agente;
let dos: Agente;
let delContador: Agente;
let deOtroNegocio: Agente;
let permisoUno: string;
let archivoVentas: Awaited<ReturnType<typeof archivoFudo>>;
const avisos: string[] = [];
const tokens: string[] = [];

const SQL_CONFIRMAR = 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)';
const SQL_PRIMERA_CAPA = 'finperz_privado.exigir_permiso_resumen_agente(uuid)';
const SQL_SEGUNDA_CAPA = 'finperz_privado.exigir_resumen_agente_en_curso(public.propuestas)';
const SQL_EXIGIR = 'finperz_privado.exigir_confirmacion(public.propuestas)';
const SQL_CONTROLES = 'finperz_privado.controles_dia_fudo(uuid,date,uuid)';
const SQL_CAJA = 'finperz_privado.caja_cierre_fudo(uuid,date,date)';
const confirmadoPor = (nombre: string) => `Confirmado por el agente "${nombre}" en nombre de Dueño de Ejemplo`;
const sinPermiso = 'El agente no tiene permiso vigente para confirmar el resumen diario de ventas de este libro: lo confirma una persona.';
const credencialNoValida = { estado: 401, error: 'La credencial del asistente no es válida.' };

const operar = (persona: UsuarioAutenticado, op: Operacion, datos: object) => ejecutarComando(persona, op, randomUUID(), datos);
const comando = (op: Operacion, datos: object) => operar(dueno, op, datos);
const ia = (agente: Agente, nombre: string, datos: object, opciones: { clave?: string; sujeto?: string } = {}) =>
  herramienta(servidor.url, agente.token, nombre, datos, opciones);
const confirmarIa = (agente: Agente, fecha: string, clave?: string) =>
  ia(agente, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha }, { clave });

async function abrirLibroCierre(persona: UsuarioAutenticado) {
  const responder = (op: Operacion, datos: object) => operar(persona, op, datos);
  await responder('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await responder('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const n = await responder('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia',
    forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: {
      cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo',
      categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
    },
  });
  const libroId = String(n.libro_id);
  await responder('guardar_estructura', { sujeto_id: n.sujeto_id, estructura: estructuraCierreEjemplo });
  await responder('guardar_mapa_cobro', { libro_id: libroId });
  await responder('guardar_stock_inicial', { libro_id: libroId, modo: 'total', total_centavos: '100000' });
  await responder('abrir_libro', {
    libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  return { libroId, sujetoId: String(n.sujeto_id) };
}

async function crearAgente(persona: UsuarioAutenticado, factor: Sesion, sujetoId: string, nombre: string, agente?: string) {
  const credencial = await crearCredencialAsistente(persona, randomUUID(), {
    sujeto_id: sujetoId, nombre, segundo_factor: factor.segundoFactor(), ...(agente ? { agente_id: agente } : {}),
  }) as Agente;
  tokens.push(credencial.token);
  return credencial;
}

function otorgar(agente: string, persona = dueno, factor: Sesion | null = sesion) {
  return otorgarPermisoAgente(persona, randomUUID(), {
    agente_id: agente, libro_id: libro, tarea: 'confirmar_resumen_ventas_fudo',
    ...(factor ? { segundo_factor: factor.segundoFactor() } : {}),
  }) as Promise<{ id: string }>;
}

async function enSql(tx: TransaccionPrueba, operacion: Operacion, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

function comoIaSQL(tx: TransaccionPrueba, agente: Agente, persona = sesion.id) {
  return comoUsuarioSQL(tx, persona, { actor_tipo: 'ia', canal: 'mcp', credencial_id: agente.id, agente_id: agente.agente_id });
}

function confirmarEnSql(tx: TransaccionPrueba, fecha: string, libroId = libro) {
  return tx.savepoint((sp) => enSql(sp, 'confirmar_resumen_ventas_fudo', { libro_id: libroId, fecha }));
}

type EstadoDia = { pendientes: number; asientos: number; resumenes: number };
async function estadoDia(bd: TransaccionPrueba | null, fecha: string): Promise<EstadoDia> {
  const consultar = (c: TransaccionPrueba) => c<EstadoDia[]>`select
    (select count(*)::int from public.propuestas where libro_id = ${libro} and fecha = ${fecha}
      and fudo_tipo in ('venta', 'anulacion') and asiento_id is null and not descartada) as pendientes,
    (select count(*)::int from public.asientos where libro_id = ${libro} and fecha = ${fecha}) as asientos,
    (select count(*)::int from public.resumenes_agente where libro_id = ${libro} and fecha = ${fecha} and revertido_en is null) as resumenes`;
  if (!bd) return (await conPostgres((c) => consultar(c as unknown as TransaccionPrueba)))[0];
  // Dentro de la transacción se mira sin RLS y se vuelve al rol que tenía la prueba.
  const [{ rol }] = await bd<{ rol: string }[]>`select current_user as rol`;
  await bd`reset role`;
  const [fila] = await consultar(bd);
  await bd.unsafe(`set local role ${rol}`);
  return fila;
}

/** Criterio 7: el rechazo deja el día como estaba, en la bandeja y sin asientos nuevos. */
async function rechazoSinEfecto(bd: TransaccionPrueba | null, fecha: string, intentar: () => Promise<unknown>, falla: RegExp) {
  const antes = await estadoDia(bd, fecha);
  await intentar().then(
    (r) => expect(r).toMatchObject({ estado: 409, error: expect.stringMatching(falla) }),
    (e) => expect(e).toMatchObject({ code: 'FZ409', constraint_name: 'controles_dia_fudo', message: expect.stringMatching(falla) }),
  );
  expect(await estadoDia(bd, fecha)).toEqual(antes);
  if (fecha < '2026-12-01') expect(antes.pendientes).toBeGreaterThan(0);
}

async function permisoDe(agente: string) {
  return conPostgres((bd) => bd<{ id: string; revocado_en: Date | null; motivo_revocacion: string | null }[]>`
    select id, revocado_en, motivo_revocacion from public.permisos_agente where agente_id = ${agente} order by otorgado_en`);
}

async function altaSujeto(nombre: string, cuit: string) {
  const { id } = await conEstado(crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-10-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(sesion.token, `/sujetos/${id}`), contexto(id)), 200);
  return { id: String(id), libro: String(libros.find(({ nombre: n }: { nombre: string }) => n === 'Negocio').id) };
}

beforeAll(async () => {
  await prepararMotor();
  vi.spyOn(console, 'warn').mockImplementation((...valores: unknown[]) => { avisos.push(valores.map(String).join(' ')); });
  servidor = await servidorMcp();
  sesion = await entrar(`dueno-caja-${randomUUID()}@example.com`, true);
  await conPostgres((bd) => bd`update auth.users set raw_user_meta_data = raw_user_meta_data || '{"nombre":"Dueño de Ejemplo"}'::jsonb
    where id = ${sesion.id}`);
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  ({ libroId: libro, sujetoId: sujeto } = await abrirLibroCierre(dueno));
  otroSujeto = await altaSujeto('Otro Negocio de Prueba', '20111111112');
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  [caja, ventas, gastos, retiros] = ['1.1.01.01', '4.1.01', '5.3.02', '3.1.02.01'].map(cuenta);
  await comando('configurar_medio_pago', { libro_id: libro, nombre: 'Efectivo', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: caja });

  const correo = `contador-caja-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(sesion.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo,
  }), contexto(sujeto)), 201);
  sesionContador = await entrar(correo, false);
  await conEstado(aceptar(solicitud(sesionContador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  contador = await UsuarioAutenticado.desdeToken(sesionContador.token, 'app');
  await comando('cambiar_permisos_contador', { sujeto_id: sujeto, usuario_id: sesionContador.id, permisos: ['ver', 'confirmar_propuestas'] });

  uno = await crearAgente(dueno, sesion, sujeto, 'Asistente Uno');
  dos = await crearAgente(dueno, sesion, sujeto, 'Asistente Dos');
  delContador = await crearAgente(contador, sesionContador, sujeto, 'Asistente del contador');
  deOtroNegocio = await crearAgente(dueno, sesion, otroSujeto.id, 'Asistente de otro negocio');

  const venta = (id: string, dia: string, total: string) => [id, `${dia}/11/2026`, 'Cerrada', total];
  const pago = (id: string, dia: string, medio: string, total: string) => [id, `${dia}/11/2026`, medio, total, 'No'];
  archivoVentas = await archivoFudo('fudo_ventas', 'ventas-noviembre-inventadas.xlsx', {
    Ventas: [['Id', 'Fecha', 'Estado', 'Total'], venta('V-1', '02', '100'), venta('V-2', '02', '50'), venta('V-3', '03', '30'),
      venta('V-4', '04', '40'), venta('V-5', '05', '50'), venta('V-6', '06', '60'), venta('V-7', '07', '70'), venta('V-8', '09', '90')],
    Pagos: [['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado'], pago('V-1', '02', 'Efectivo', '100'),
      pago('V-2', '02', 'QR de prueba', '50'), pago('V-3', '03', 'Efectivo', '30'), pago('V-4', '04', 'Efectivo', '40'),
      pago('V-5', '05', 'Efectivo', '50'), pago('V-6', '06', 'Efectivo', '60'), pago('V-7', '07', 'Efectivo', '70'),
      pago('V-8', '09', 'Efectivo', '90')],
    Propinas: [['Id. Venta', 'Valor', 'Cancelada'], ['V-2', '4', 'No']],
  });
}, 120_000);

beforeEach(async () => {
  // Este archivo prueba permisos y controles; los límites L1–L5 tienen su propio archivo.
  await conPostgres((bd) => bd`truncate finperz_privado.uso_mcp, finperz_privado.mcp_en_curso, finperz_privado.intentos_mcp_fallidos`);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await servidor?.cerrar();
  await liberarMotor();
});

test('criterios 13 y 1: un cliente MCP real lista, importa sin asientos y no duplica; filas no se aceptan', async () => {
  const cliente = new Client({ name: 'cliente de prueba', version: '1.0.0' });
  await cliente.connect(new StreamableHTTPClientTransport(new URL(servidor.url), {
    requestInit: { headers: { authorization: `Bearer ${uno.token}`, 'x-real-ip': '198.51.100.7' } },
  }));
  try {
    const { tools } = await cliente.listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['importar_fudo', 'confirmar_resumen_ventas_fudo']));
    const importar = () => cliente.callTool({
      name: 'importar_fudo', arguments: { datos: { libro_id: libro, ...archivoVentas }, clave_idempotencia: randomUUID() },
    });
    expect((await importar()).structuredContent).toMatchObject({ propuestas: 8, repetida: false });
    expect((await importar()).structuredContent).toMatchObject({
      propuestas: 0, repetida: true, aviso: expect.stringContaining('ya se importó'),
    });
    const conFilas = await cliente.callTool({
      name: 'importar_fudo',
      arguments: { datos: { libro_id: libro, ...archivoVentas, filas: [] }, clave_idempotencia: randomUUID() },
    });
    expect(conFilas.isError).toBe(true);
  } finally {
    await cliente.close();
  }
  const [{ propuestas, asientos }] = await conPostgres((bd) => bd<{ propuestas: number; asientos: number }[]>`
    select (select count(*)::int from public.propuestas where libro_id = ${libro} and fudo_tipo = 'venta') as propuestas,
      (select count(*)::int from public.asientos where libro_id = ${libro} and fecha >= '2026-11-02') as asientos`);
  expect({ propuestas, asientos }).toEqual({ propuestas: 8, asientos: 0 });

  // Sin permiso, la credencial válida recibe 403 en structuredContent (no 401).
  expect(await confirmarIa(uno, '2026-11-03')).toEqual({ estado: 403, error: sinPermiso });

  // Mes cerrado: el día se rechaza al importar (en una transacción que se deshace).
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, '2026-11-01', 'ok', ${sesion.id}, 'persona', 'app', ${sesion.id}, 'Dueño de Ejemplo', now())`;
    await tx`alter table public.periodos enable trigger user`;
    await comoIaSQL(tx, uno);
    expect(await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'cerrado.xlsx', huella: randomBytes(32).toString('hex'),
      filas: [{ linea: 2, fecha: '2026-11-10', concepto: 'Venta Fudo · Efectivo · #V-C', sentido: 'entrada', importe: '1000',
        propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-C', canal_origen: null, detalle: {}, requiere_ia: false }],
    })).toMatchObject({ propuestas: 0, dias_rechazados: [{ motivo: 'Período cerrado (11/2026)' }] });
  });
}, 60_000);

test('criterio 4: solo el dueño, como persona y con código nuevo, otorga el permiso', async () => {
  await expect(otorgar(uno.agente_id, dueno, null)).rejects.toMatchObject({
    codigo: 'prohibido', message: 'Confirmá con el código de tu autenticador.',
  });
  await expect(otorgarPermisoAgente(dueno, randomUUID(), {
    agente_id: uno.agente_id, libro_id: libro, tarea: 'confirmar_resumen_ventas_fudo',
    segundo_factor: { ...sesion.segundoFactor(), codigo: sesion.codigoIncorrecto() },
  })).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(otorgar(delContador.agente_id, contador, sesionContador)).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(otorgarPermisoAgente(dueno, randomUUID(), {
    agente_id: uno.agente_id, libro_id: libro, tarea: 'otra_tarea', segundo_factor: sesion.segundoFactor(),
  })).rejects.toMatchObject({ codigo: 'entrada' });
  expect(await permisoDe(uno.agente_id)).toEqual([]);

  await enTransaccionDePrueba(async (tx) => {
    const otorgarSql = (agente = uno.agente_id, tarea = 'confirmar_resumen_ventas_fudo', libroId = libro) => tx.savepoint((sp) => sp`
      select public.otorgar_permiso_agente(${randomUUID()}::uuid, ${agente}::uuid, ${libroId}::uuid, ${tarea})`);
    // La IA no tiene ejecución sobre la función ni la pasa con el rol aprobador.
    await comoIaSQL(tx, uno);
    await expect(otorgarSql()).rejects.toMatchObject({ code: '42501' });
    await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: uno.id, agente_id: uno.agente_id });
    await expect(otorgarSql()).rejects.toMatchObject({ code: '42501', constraint_name: 'agentes_gestion_persona' });
    await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(otorgarSql(uno.agente_id, 'otra_tarea')).rejects.toMatchObject({ code: 'FZ400' });
    await expect(otorgarSql(deOtroNegocio.agente_id)).rejects.toMatchObject({ code: 'FZ400', constraint_name: 'permiso_agente_otro_sujeto' });
    // El otorgante deja de ser dueño en el medio: ya no otorga.
    await tx`reset role`;
    await tx`update public.membresias set rol = 'profesional', especialidad = 'contador'
      where sujeto_id = ${sujeto} and usuario_id = ${sesion.id}`;
    await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(otorgarSql()).rejects.toMatchObject({ code: '42501', constraint_name: 'permiso_agente_solo_dueno' });
  });

  ({ id: permisoUno } = await otorgar(uno.agente_id));
  // Revocar también es solo del dueño con código nuevo.
  await expect(revocarPermisoAgente(dueno, randomUUID(), { permiso_id: permisoUno })).rejects.toMatchObject({
    codigo: 'prohibido', message: 'Confirmá con el código de tu autenticador.',
  });
  await expect(revocarPermisoAgente(contador, randomUUID(), { permiso_id: permisoUno, segundo_factor: sesionContador.segundoFactor() }))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  expect(await permisoDe(uno.agente_id)).toEqual([expect.objectContaining({ id: permisoUno, revocado_en: null })]);
  // Criterio 21: un segundo permiso vigente igual se rechaza, también sin el control previo de la función.
  await expect(otorgar(uno.agente_id)).rejects.toMatchObject({ codigo: 'conflicto' });
  for (const sinControlPrevio of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinControlPrevio) {
        await cambiarFuncion(tx, 'public.otorgar_permiso_agente(uuid,uuid,uuid,text)',
          'where agente_id = p_agente and libro_id = p_libro and tarea = p_tarea and revocado_en is null', 'where false');
      }
      await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
      await expect(tx.savepoint((sp) => sp`select public.otorgar_permiso_agente(${randomUUID()}::uuid, ${uno.agente_id}::uuid,
        ${libro}::uuid, 'confirmar_resumen_ventas_fudo')`)).rejects.toMatchObject({ code: 'FZ409' });
      if (sinControlPrevio) {
        await tx`reset role`;
        await tx`drop index public.permisos_agente_vigente`;
        await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
        await expect(expect(tx.savepoint((sp) => sp`select public.otorgar_permiso_agente(${randomUUID()}::uuid,
          ${uno.agente_id}::uuid, ${libro}::uuid, 'confirmar_resumen_ventas_fudo')`)).rejects.toMatchObject({ code: 'FZ409' }))
          .rejects.toThrow(RECHAZO_RESUELTO);
      }
    });
  }
  const agentes = await listarAgentes(dueno, sujeto);
  expect(agentes.find((a) => a.id === uno.agente_id)!.permisos).toEqual([expect.objectContaining({ id: permisoUno, libro_id: libro })]);
  expect(agentes.find((a) => a.id === dos.agente_id)!.permisos).toEqual([]);
}, 60_000);

test('criterios 2, 6, 7 y 10: A4, permiso por agente, auditoría y reversión del día', async () => {
  // A4: propina sin revisar y medio QR pendiente.
  await rechazoSinEfecto(null, '2026-11-02', () => confirmarIa(uno, '2026-11-02'), /^El agente no confirmó el día: A4: hay 1 ventas/);
  await comando('configurar_medio_pago', { libro_id: libro, nombre: 'QR de prueba', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: retiros });
  const conPropina = (await listarPropuestas(dueno, libro, 'pendiente')).find((p) => p.fudo_propina_centavos === '400')!;
  await comando('corregir_propuesta', { propuesta_id: conPropina.id, aprobar_revision_propina: true });

  // Permiso de otro agente, de otro negocio o con sujeto distinto: no confirma.
  expect(await confirmarIa(dos, '2026-11-02')).toEqual({ estado: 403, error: sinPermiso });
  expect(await confirmarIa(deOtroNegocio, '2026-11-02')).toEqual({ estado: 403, error: 'El libro no es del negocio del agente.' });
  expect(await ia(uno, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-02' }, { sujeto: otroSujeto.id }))
    .toEqual({ estado: 404, error: 'No se encontró el sujeto.' });
  expect(await estadoDia(null, '2026-11-02')).toEqual({ pendientes: 2, asientos: 0, resumenes: 0 });

  const confirmado = await confirmarIa(uno, '2026-11-02') as { asiento_id: string; propuestas: number };
  expect(confirmado).toMatchObject({ propuestas: 2, confirmado_por: confirmadoPor('Asistente Uno') });
  const [auditoria] = await conPostgres((bd) => bd<{ detalle: Record<string, unknown>; actor_tipo: string; canal: string }[]>`
    select detalle, actor_tipo, canal from public.auditoria
    where sujeto_id = ${sujeto} and accion = 'confirmar_resumen_ventas_fudo' and detalle->>'asiento_id' = ${confirmado.asiento_id}`);
  expect(auditoria).toMatchObject({ actor_tipo: 'ia', canal: 'mcp', detalle: {
    confirmado_por: confirmadoPor('Asistente Uno'), agente_id: uno.agente_id, permiso_id: permisoUno, otorgado_por: sesion.id,
    credencial_id: uno.id, lotes: [expect.any(String)],
  } });

  // Criterio 10: la reversa genérica no sirve; la propia va con fecha D, segundo factor y mes abierto.
  await expect(comando('revertir_asiento', { asiento_id: confirmado.asiento_id, motivo: 'Reversa de prueba' }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('revertir resumen de ventas') });
  const revertir = (fecha: string, factor = true) => revertirResumenVentasFudo(dueno, randomUUID(), {
    asiento_id: confirmado.asiento_id, fecha, ...(factor ? { segundo_factor: sesion.segundoFactor() } : {}),
  });
  await expect(revertir('2026-11-02', false)).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(revertir('2026-11-10')).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('02/11/2026') });
  await enTransaccionDePrueba(async (tx) => {
    const revertirSql = () => tx.savepoint((sp) => sp`select public.revertir_resumen_ventas_fudo(${randomUUID()}::uuid,
      ${confirmado.asiento_id}::uuid, '2026-11-02', null)`);
    await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: uno.id, agente_id: uno.agente_id });
    await expect(revertirSql()).rejects.toMatchObject({ code: '42501', constraint_name: 'resumen_reversa_solo_persona' });
    await tx`reset role`;
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${libro}, '2026-11-01', 'ok', ${sesion.id}, 'persona', 'app')`;
    await tx`alter table public.periodos enable trigger user`;
    await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(revertirSql()).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'resumen_reversa_cierre_preparado' });
    await tx`reset role`;
    await tx`alter table public.periodos disable trigger user`;
    await tx`update public.periodos set aprobado_por = ${sesion.id}, nombre_aprobador = 'Dueño de Ejemplo', aprobado_en = now()
      where libro_id = ${libro} and mes = '2026-11-01'`;
    await tx`alter table public.periodos enable trigger user`;
    await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(revertirSql()).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  });
  expect(await revertir('2026-11-02')).toMatchObject({ fecha: '2026-11-02', propuestas_liberadas: 2 });
  const [reversa] = await conPostgres((bd) => bd<{ fecha: string }[]>`
    select to_char(a.fecha, 'YYYY-MM-DD') as fecha from public.asientos a where a.revierte_a = ${confirmado.asiento_id}`);
  expect(reversa).toEqual({ fecha: '2026-11-02' });
  expect(await estadoDia(null, '2026-11-02')).toMatchObject({ pendientes: 2, resumenes: 0 });

  // A3: después de revertir, ese día lo confirma una persona.
  await rechazoSinEfecto(null, '2026-11-02', () => confirmarIa(uno, '2026-11-02'), /A3: el resumen de ese día ya se revirtió/);
  expect(await comando('confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-02' })).toMatchObject({ propuestas: 2 });
}, 60_000);

test('criterio 7: A5 con un gasto del día en la bandeja; resuelto, la IA confirma', async () => {
  const gasto = await archivoFudo('fudo_gastos', 'gastos-noviembre-inventados.xlsx', {
    Gastos: [['Id', 'Fecha', 'Estado del pago', 'Importe', 'Comentario'], ['G-1', '03/11/2026', 'Pagado', '8', 'Insumos de prueba']],
    Pagos: [['Id. Gasto', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja'], ['G-1', '03/11/2026', '8', 'Efectivo', 'Sí']],
  });
  expect(await ia(uno, 'importar_fudo', { libro_id: libro, ...gasto })).toMatchObject({ propuestas: 1 });
  await rechazoSinEfecto(null, '2026-11-03', () => confirmarIa(uno, '2026-11-03'), /A5: quedan 1 propuestas y 0 costos/);
  const [pendiente] = (await listarPropuestas(dueno, libro, 'pendiente')).filter((p) => p.fudo_tipo === 'gasto');
  await comando('corregir_propuesta', { propuesta_id: pendiente.id, contrapartida_id: gastos });
  await comando('confirmar_propuestas', { libro_id: libro, propuestas: [pendiente.id] });
  expect(await confirmarIa(uno, '2026-11-03')).toMatchObject({ propuestas: 1, confirmado_por: confirmadoPor('Asistente Uno') });
}, 60_000);

test('criterios 7, 8, 12, 15, 22, 23, 24 y 26 en transacciones que se deshacen', async () => {
  const dia = '2026-11-04';
  // Base: con los controles al centavo, la IA confirma.
  await enTransaccionDePrueba(async (tx) => {
    await comoIaSQL(tx, uno);
    expect(await confirmarEnSql(tx, dia)).toMatchObject({ propuestas: 1 });
  });
  // A1: el día todavía no terminó en Argentina.
  await enTransaccionDePrueba(async (tx) => {
    const [{ hoy }] = await tx<{ hoy: string }[]>`select finperz_privado.hoy_en_argentina()::text as hoy`;
    await comoIaSQL(tx, uno);
    await rechazoSinEfecto(tx, hoy, () => confirmarEnSql(tx, hoy), /^El agente no confirmó el día: A1: /);
  });
  // A2: el mes tiene el cierre preparado.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${libro}, '2026-11-01', 'ok', ${sesion.id}, 'persona', 'app')`;
    await tx`alter table public.periodos enable trigger user`;
    await comoIaSQL(tx, uno);
    await rechazoSinEfecto(tx, dia, () => confirmarEnSql(tx, dia), /^El agente no confirmó el día: A2: el mes 11\/2026/);
  });
  // C2: un centavo de ventas cargado a mano.
  for (const sinC2 of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinC2) await cambiarFuncion(tx, SQL_CONTROLES, "if v_ventas->>'estado' <> 'ok' then", 'if false then');
      await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
      await enSql(tx, 'registrar_asiento', {
        libro_id: libro, fecha: dia, tipo: 'manual', motivo: 'Ajuste de un centavo de prueba',
        renglones: [{ cuenta_id: retiros, debe: '1' }, { cuenta_id: ventas, haber: '1' }],
      });
      await comoIaSQL(tx, uno);
      const comprobar = () => rechazoSinEfecto(tx, dia, () => confirmarEnSql(tx, dia), /C2: ventas del libro .*\(diferencia -?\$0,01\)/);
      if (sinC2) await expect(comprobar()).rejects.toThrow();
      else await comprobar();
    });
  }
  // C5: un arqueo del mes que no coincide con Fudo ($1.000 de menos).
  for (const sinC5 of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinC5) await cambiarFuncion(tx, SQL_CONTROLES, 'if v_arqueo.diferencia_centavos <> 0 or', 'if false and');
      await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
      await enSql(tx, 'registrar_arqueo_caja', {
        libro_id: libro, fecha: '2026-11-03', saldo_contado_centavos: '12200', motivo: 'Arqueo de prueba con faltante',
      });
      await comoIaSQL(tx, uno);
      const intento = confirmarEnSql(tx, dia).then(() => '', (e: Error) => e.message);
      if (sinC5) expect(await intento).not.toContain('C5:');
      else expect(await intento).toContain('C5: el arqueo del 03/11/2026 difiere en -$1.000,00.');
    });
  }
  // Criterio 8: una sola función de caja para el cierre y para la IA.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CAJA, 'r.debe - r.haber as importe', 'r.haber - r.debe as importe');
    await comoIaSQL(tx, uno);
    await rechazoSinEfecto(tx, dia, () => confirmarEnSql(tx, dia), /C3: la caja al cierre del 03\/11\/2026 difiere de Fudo/);
  });

  // Criterio 22: credencial, agente y persona tienen que coincidir.
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: uno.id, agente_id: dos.agente_id });
    await expect(confirmarEnSql(tx, dia)).rejects.toMatchObject({ constraint_name: 'resumen_agente_no_coincide' });
    await comoIaSQL(tx, uno, sesionContador.id);
    await expect(confirmarEnSql(tx, dia)).rejects.toMatchObject({ constraint_name: 'resumen_agente_no_coincide' });
    expect(await estadoDia(tx, dia)).toEqual({ pendientes: 1, asientos: 0, resumenes: 0 });
  });
  // Segunda capa: un resumen de otra transacción (el del 03/11, ya confirmado) o de otra persona no habilita
  // la venta. Cada pilar con su control negativo.
  const segundaCapa = (tx: TransaccionPrueba, fecha: string) => tx.savepoint((sp) => sp`
    select finperz_privado.exigir_resumen_agente_en_curso(p) from public.propuestas p
    where p.libro_id = ${libro} and p.fecha = ${fecha} and p.fudo_tipo = 'venta' and p.asiento_id is not null limit 1`);
  const pilares = [
    ['transaccion', 'and r.transaccion = pg_current_xact_id() and r.revertido_en is null', 'and r.revertido_en is null'],
    ['persona', 'and a.baja_en is null and a.persona_id = auth.uid()', 'and a.baja_en is null'],
  ] as const;
  for (const [pilar, anterior, nuevo] of pilares) {
    for (const sinPilar of [false, true]) {
      await enTransaccionDePrueba(async (tx) => {
        if (sinPilar) await cambiarFuncion(tx, SQL_SEGUNDA_CAPA, anterior, nuevo);
        let fecha = '2026-11-03';
        let persona = sesion.id;
        if (pilar === 'persona') {
          await comoIaSQL(tx, uno);
          expect(await confirmarEnSql(tx, dia)).toMatchObject({ propuestas: 1 });
          fecha = dia;
          persona = sesionContador.id;
        }
        await tx`reset role`;
        await tx`select set_config('request.jwt.claims', ${JSON.stringify({
          sub: persona, role: 'authenticated', aal: 'aal2', actor_tipo: 'ia', canal: 'mcp', credencial_id: uno.id, agente_id: uno.agente_id,
        })}, true)`;
        const comprobar = () => expect(segundaCapa(tx, fecha)).rejects.toMatchObject({ constraint_name: 'propuesta_sin_permiso_agente' });
        if (sinPilar) await expect(comprobar()).rejects.toThrow(RECHAZO_RESUELTO);
        else await comprobar();
      });
    }
  }
  // Criterio 26: el libro de otro sujeto se rechaza en la base; sin ese bloque, el error ya no es ese.
  for (const sinBloque of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinBloque) await cambiarFuncion(tx, SQL_PRIMERA_CAPA, 'if v_sujeto is distinct from v_credencial.sujeto_id then', 'if false then');
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({
        sub: sesion.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'ia', canal: 'mcp', credencial_id: uno.id, agente_id: uno.agente_id,
      })}, true)`;
      const directo = tx.savepoint((sp) => sp`select ${sp.unsafe(SQL_CONFIRMAR.replace('(uuid,date)', ''))}(${otroSujeto.libro}::uuid, ${dia}::date)`);
      const comprobar = () => expect(directo).rejects.toMatchObject({ constraint_name: 'resumen_agente_otro_sujeto' });
      if (sinBloque) await expect(comprobar()).rejects.toThrow();
      else await comprobar();
    });
  }
  // Criterio 23: sin permiso, ni la llave prendida ni una regla aprobada ni un lote confirman ventas de Fudo.
  for (const sinRama of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinRama) await cambiarFuncion(tx, SQL_EXIGIR, "if p_propuesta.fudo_tipo in ('venta', 'anulacion') then", 'if false then');
      const [venta] = await tx<{ id: string }[]>`select id from public.propuestas
        where libro_id = ${libro} and fecha = ${dia} and fudo_tipo = 'venta'`;
      await tx`alter table public.reglas disable trigger user`;
      await tx`alter table public.propuestas disable trigger user`;
      const [{ id: regla }] = await tx<{ id: string }[]>`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por, aprobada_en, activa, campo)
        values (${libro}, 'venta fudo', ${ventas}, ${sesion.id}, now(), true, 'concepto') returning id`;
      await tx`update public.propuestas set regla_id = ${regla}, contrapartida_id = ${ventas} where id = ${venta.id}`;
      await tx`alter table public.reglas enable trigger user`;
      await tx`alter table public.propuestas enable trigger user`;
      await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
      await enSql(tx, 'cambiar_llave_ia', { libro_id: libro, modo: 'reglas_aprobadas' });
      await comoIaSQL(tx, dos);
      const lote = () => tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', { libro_id: libro, propuestas: [venta.id] }));
      const comprobar = () => expect(lote()).rejects.toMatchObject({ constraint_name: 'propuesta_sin_permiso_agente' });
      if (sinRama) await expect(comprobar()).rejects.toThrow();
      else await comprobar();
    });
  }

  // Criterio 12: nada nuevo de finperz_privado se ejecuta desde los roles de la API; no hay escritura directa.
  const expuestas = (bd: TransaccionPrueba) => bd<{ funcion: string }[]>`
    select p.oid::regprocedure::text as funcion from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    cross join (values ('anon'), ('authenticated'), ('service_role')) r(rol)
    where n.nspname = 'finperz_privado' and has_function_privilege(r.rol, p.oid, 'execute')`;
  const escrituras = (bd: TransaccionPrueba) => bd<{ tabla: string }[]>`
    select t.tabla from (values ('public.agentes'), ('public.permisos_agente'), ('public.resumenes_agente')) t(tabla)
    cross join (values ('anon'), ('authenticated'), ('service_role')) r(rol)
    where has_table_privilege(r.rol, t.tabla, 'insert, update, delete, truncate')`;
  await enTransaccionDePrueba(async (tx) => {
    expect(await expuestas(tx)).toEqual([]);
    expect(await escrituras(tx)).toEqual([]);
    await tx`grant execute on function ${tx.unsafe(SQL_CONTROLES)} to authenticated`;
    await tx`grant insert on public.permisos_agente to authenticated`;
    expect(await expuestas(tx)).toEqual([{ funcion: SQL_CONTROLES }]);
    expect(await escrituras(tx)).toEqual([{ tabla: 'public.permisos_agente' }]);
  });

  // Criterio 15: el bloque de migración convierte cada credencial vieja en un agente propio, sin permisos.
  const migracion = readFileSync('supabase/migrations/20261214100000_mcp_caja.sql', 'utf8');
  const bloque = migracion.split('-- migracion-credenciales:inicio')[1].split('-- migracion-credenciales:fin')[0];
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table finperz_privado.credenciales_mcp drop constraint credenciales_mcp_agente, alter column agente_id drop not null`;
    const hash = randomBytes(32).toString('hex');
    const [{ id }] = await tx<{ id: string }[]>`insert into finperz_privado.credenciales_mcp
      (sujeto_id, creador_id, nombre, hash, creada_en, vence_en)
      values (${sujeto}, ${sesion.id}, ' Asistente anterior ', ${hash}, now(), now() + interval '30 days') returning id`;
    await tx.unsafe(bloque);
    await tx`alter table finperz_privado.credenciales_mcp alter column agente_id set not null,
      add constraint credenciales_mcp_agente foreign key (agente_id, sujeto_id, creador_id) references public.agentes (id, sujeto_id, persona_id)`;
    expect(await tx`select a.nombre, a.persona_id, c.agente_id = a.id as propia,
        (select count(*)::int from public.permisos_agente p where p.agente_id = a.id) as permisos
      from finperz_privado.credenciales_mcp c join public.agentes a on a.id = c.agente_id where c.id = ${id}`)
      .toEqual([{ nombre: 'Asistente anterior', persona_id: sesion.id, propia: true, permisos: 0 }]);
    await asumirRolDePrueba(tx, 'finperz_mcp');
    expect(await tx`select agente_id from public.canjear_credencial_mcp(${hash})`).toEqual([{ agente_id: id }]);
  });

  // Criterio 24: la persona de un agente no cambia (disparador y, además, la clave foránea de la credencial).
  const cambiarPersona = (tx: TransaccionPrueba) => tx.savepoint((sp) => sp`
    update public.agentes set persona_id = ${sesionContador.id} where id = ${uno.agente_id}`);
  await enTransaccionDePrueba(async (tx) => {
    await expect(cambiarPersona(tx)).rejects.toMatchObject({ constraint_name: 'agentes_inmutables' });
    await tx`alter table public.agentes disable trigger agentes_inmutables`;
    await expect(cambiarPersona(tx)).rejects.toMatchObject({ code: '23503' });
    await tx`alter table finperz_privado.credenciales_mcp drop constraint credenciales_mcp_agente`;
    await expect(expect(cambiarPersona(tx)).rejects.toMatchObject({ code: '23503' })).rejects.toThrow(RECHAZO_RESUELTO);
  });
}, 120_000);

test('criterio 9: dos confirmaciones con claves distintas dejan un solo resumen', async () => {
  const [a, b] = await Promise.all([confirmarIa(uno, '2026-11-04'), confirmarIa(uno, '2026-11-04')]);
  expect([a, b].filter((r) => (r as { propuestas?: number }).propuestas === 1)).toHaveLength(1);
  expect(await estadoDia(null, '2026-11-04')).toEqual({ pendientes: 0, asientos: 1, resumenes: 1 });
}, 60_000);

test('criterios 9, 2 y 5: revocar mientras confirma gana; la segunda capa también frena; importar sigue', async () => {
  const revocacion = transaccionRetenida(async (tx) => {
    await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`select public.revocar_permiso_agente(${randomUUID()}::uuid, ${permisoUno}::uuid)`;
  });
  const pid = await revocacion.lista;
  const confirmacion = confirmarIa(uno, '2026-11-05');
  try {
    await esperarBloqueo(pid);
  } finally {
    revocacion.soltar();
    await revocacion.fin;
  }
  expect(await confirmacion).toEqual({ estado: 403, error: sinPermiso });
  expect(await estadoDia(null, '2026-11-05')).toEqual({ pendientes: 1, asientos: 0, resumenes: 0 });
  expect(await permisoDe(uno.agente_id)).toEqual([expect.objectContaining({ id: permisoUno, motivo_revocacion: 'revocado' })]);

  // Segunda capa: aunque la primera dejara pasar un permiso revocado, el disparador de propuestas lo frena.
  for (const sinSegunda of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, SQL_PRIMERA_CAPA, "p.tarea = 'confirmar_resumen_ventas_fudo' and p.revocado_en is null\n  for share;",
        "p.tarea = 'confirmar_resumen_ventas_fudo'\n  for share;");
      if (sinSegunda) await cambiarFuncion(tx, SQL_SEGUNDA_CAPA, 'and p.revocado_en is null and p.agente_id = r.agente_id', 'and p.agente_id = r.agente_id');
      await comoIaSQL(tx, uno);
      const comprobar = () => expect(confirmarEnSql(tx, '2026-11-05')).rejects.toMatchObject({ constraint_name: 'propuesta_sin_permiso_agente' });
      if (sinSegunda) await expect(comprobar()).rejects.toThrow(RECHAZO_RESUELTO);
      else await comprobar();
    });
  }

  // Criterio 5: revocar no corta la importación.
  const movimiento = await archivoFudo('fudo_movimientos_caja', 'movimientos-inventados.xlsx', {
    'Movimientos de caja': [['Id', 'Fecha', 'Tipo', 'Monto', 'Comentario'], ['M-1', '20/11/2026', 'Egreso', '5', 'Retiro de prueba']],
  });
  expect(await ia(uno, 'importar_fudo', { libro_id: libro, ...movimiento })).toMatchObject({ propuestas: 1, repetida: false });
}, 60_000);

test('criterio 9: importar mientras confirma no deja ventas afuera del resumen', async () => {
  ({ id: permisoUno } = await otorgar(uno.agente_id));
  const importacion = transaccionRetenida(async (tx) => {
    await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
    expect(await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ventas-tardias.xlsx', huella: randomBytes(32).toString('hex'),
      filas: [{ linea: 2, fecha: '2026-11-05', concepto: 'Venta Fudo · Efectivo · #V-5B', sentido: 'entrada', importe: '5000',
        propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-5B', canal_origen: null, detalle: {}, requiere_ia: false }],
    })).toMatchObject({ propuestas: 1 });
  });
  const pid = await importacion.lista;
  const confirmacion = confirmarIa(uno, '2026-11-05');
  try {
    await esperarBloqueo(pid);
  } finally {
    importacion.soltar();
    await importacion.fin;
  }
  expect(await confirmacion).toMatchObject({ propuestas: 2 });
  expect(await estadoDia(null, '2026-11-05')).toEqual({ pendientes: 0, asientos: 1, resumenes: 1 });
}, 60_000);

test('criterios 14, 5, 25 y 3: rotar conserva el permiso, la llave no da permiso, renombrar y baja', async () => {
  const anterior = uno.token;
  uno = await crearAgente(dueno, sesion, sujeto, 'Asistente Uno', uno.agente_id);
  expect((await pedidoMcp(servidor.url, anterior, 'tools/list', {})).estado).toBe(401);
  expect(await permisoDe(uno.agente_id)).toEqual([expect.anything(), expect.objectContaining({ id: permisoUno, revocado_en: null })]);
  expect(await confirmarIa(uno, '2026-11-06')).toMatchObject({ propuestas: 1 });

  // Criterio 5: con la llave prendida y sin permiso, no; con la llave apagada y con permiso, sí.
  await comando('cambiar_llave_ia', { libro_id: libro, modo: 'reglas_aprobadas' });
  expect(await confirmarIa(dos, '2026-11-07')).toEqual({ estado: 403, error: sinPermiso });
  // Criterio 11: la IA no cambia la llave ni aprueba cierres.
  expect(await ia(uno, 'cambiar_llave_ia', { libro_id: libro, modo: 'modo_aprobacion' }))
    .toEqual({ estado: 403, error: 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.' });
  expect(await ia(uno, 'aprobar_cierre', { periodo_id: randomUUID() })).toEqual({ estado: 403, error: 'Solo una persona puede aprobar el cierre.' });
  await comando('cambiar_llave_ia', { libro_id: libro, modo: 'modo_aprobacion' });
  expect(await confirmarIa(uno, '2026-11-07')).toMatchObject({ propuestas: 1 });

  // Criterio 25: el nombre del momento queda en el resumen y en la auditoría.
  await renombrarAgente(dueno, randomUUID(), { agente_id: uno.agente_id, nombre: 'Asistente Renombrado' });
  expect(await confirmarIa(uno, '2026-11-09')).toMatchObject({ confirmado_por: confirmadoPor('Asistente Renombrado') });
  const nombres = await conPostgres((bd) => bd<{ fecha: string; agente_nombre: string }[]>`
    select fecha::text, agente_nombre from public.resumenes_agente where libro_id = ${libro} and agente_id = ${uno.agente_id}
    and revertido_en is null order by fecha`);
  expect(nombres).toEqual([
    { fecha: '2026-11-03', agente_nombre: 'Asistente Uno' }, { fecha: '2026-11-04', agente_nombre: 'Asistente Uno' },
    { fecha: '2026-11-05', agente_nombre: 'Asistente Uno' }, { fecha: '2026-11-06', agente_nombre: 'Asistente Uno' },
    { fecha: '2026-11-07', agente_nombre: 'Asistente Uno' }, { fecha: '2026-11-09', agente_nombre: 'Asistente Renombrado' },
  ]);

  // Criterio 14 y 3: la baja corta el próximo pedido con 401 y revoca sus permisos.
  await darBajaAgente(dueno, randomUUID(), { agente_id: uno.agente_id });
  const baja = await pedidoMcp(servidor.url, uno.token, 'tools/list', {});
  const inexistente = await pedidoMcp(servidor.url, `fzia_${randomBytes(32).toString('base64url')}`, 'tools/list', {});
  expect({ estado: baja.estado, cuerpo: baja.cuerpo, autenticar: baja.autenticar })
    .toEqual({ estado: 401, cuerpo: { error: credencialNoValida.error }, autenticar: 'Bearer' });
  expect({ estado: baja.estado, cuerpo: baja.cuerpo, autenticar: baja.autenticar })
    .toEqual({ estado: inexistente.estado, cuerpo: inexistente.cuerpo, autenticar: inexistente.autenticar });
  expect((await permisoDe(uno.agente_id)).at(-1)).toMatchObject({ id: permisoUno, motivo_revocacion: 'baja_agente' });
}, 60_000);

test('criterios 3, 24 y 13: la delegación del contador se extingue y no vuelve; vencida da 401 igual', async () => {
  const { id: permisoContador } = await otorgar(delContador.agente_id);
  // Perder la membresía extingue la delegación (con control negativo del disparador).
  for (const sinDisparador of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      if (sinDisparador) await tx`alter table public.membresias disable trigger membresias_extinguir_permisos_agente`;
      await tx`delete from public.membresias where sujeto_id = ${sujeto} and usuario_id = ${sesionContador.id}`;
      const [{ motivo }] = await tx<{ motivo: string | null }[]>`
        select motivo_revocacion as motivo from public.permisos_agente where id = ${permisoContador}`;
      expect(motivo).toBe(sinDisparador ? null : 'perdida_de_acceso');
    });
  }
  await comando('cambiar_permisos_contador', { sujeto_id: sujeto, usuario_id: sesionContador.id, permisos: ['ver'] });
  expect((await permisoDe(delContador.agente_id)).at(-1)).toMatchObject({ motivo_revocacion: 'perdida_de_acceso' });
  await comando('cambiar_permisos_contador', { sujeto_id: sujeto, usuario_id: sesionContador.id, permisos: ['ver', 'confirmar_propuestas'] });
  expect((await permisoDe(delContador.agente_id)).at(-1)).toMatchObject({ motivo_revocacion: 'perdida_de_acceso' });
  expect(await confirmarIa(delContador, '2026-11-10')).toEqual({ estado: 403, error: sinPermiso });

  // Otorgar y retirar el acceso a la vez no deja una delegación viva, en ninguno de los dos órdenes.
  const acceso = (permisos: string[]) => comando('cambiar_permisos_contador', { sujeto_id: sujeto, usuario_id: sesionContador.id, permisos });
  const vigentes = async () => (await conPostgres((bd) => bd`
    select id from public.permisos_agente where agente_id = ${delContador.agente_id} and revocado_en is null`)).length;
  const otorgaPrimero = async () => {
    const otorgamiento = transaccionRetenida(async (tx) => {
      await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
      await tx`select public.otorgar_permiso_agente(${randomUUID()}::uuid, ${delContador.agente_id}::uuid, ${libro}::uuid,
        'confirmar_resumen_ventas_fudo')`;
    });
    const pid = await otorgamiento.lista;
    const retiro = acceso(['ver']);
    let espera: string;
    try {
      espera = await bloqueadoOTerminado(pid, retiro);
    } finally {
      otorgamiento.soltar();
      await otorgamiento.fin;
    }
    await retiro;
    return { espera, vigentes: await vigentes() };
  };
  const retiraPrimero = async () => {
    const retiro = transaccionRetenida(async (tx) => {
      await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
      await enSql(tx, 'cambiar_permisos_contador', { sujeto_id: sujeto, usuario_id: sesionContador.id, permisos: ['ver'] });
    });
    const pid = await retiro.lista;
    const otorgamiento = otorgar(delContador.agente_id)
      .then(() => 'otorgado', (e: { codigo?: string; message?: string }) => `${e.codigo}: ${e.message}`);
    let espera: string;
    try {
      espera = await bloqueadoOTerminado(pid, otorgamiento);
    } finally {
      retiro.soltar();
      await retiro.fin;
    }
    return { espera, otorgamiento: await otorgamiento, vigentes: await vigentes() };
  };
  const sinPersona = 'conflicto: La persona en cuyo nombre actúa el agente no puede confirmar propuestas en este negocio.';
  expect(await otorgaPrimero()).toEqual({ espera: 'bloqueado', vigentes: 0 });
  expect((await permisoDe(delContador.agente_id)).at(-1)).toMatchObject({ motivo_revocacion: 'perdida_de_acceso' });
  await acceso(['ver', 'confirmar_propuestas']);
  expect(await retiraPrimero()).toEqual({ espera: 'bloqueado', otorgamiento: sinPersona, vigentes: 0 });
  await acceso(['ver', 'confirmar_propuestas']);
  // Control negativo: sin bloquear la membresía, en los dos órdenes queda un permiso vigente.
  const SQL_OTORGAR = 'public.otorgar_permiso_agente(uuid,uuid,uuid,text)';
  const [{ original }] = await conPostgres((bd) => bd<{ original: string }[]>`
    select pg_get_functiondef(${SQL_OTORGAR}::regprocedure) as original`);
  try {
    await conPostgres((bd) => bd.begin((tx) => cambiarFuncion(tx, SQL_OTORGAR,
      "'confirmar_propuestas' = any(m.permisos)\n    for share;", "'confirmar_propuestas' = any(m.permisos);")));
    expect(await otorgaPrimero()).toEqual({ espera: 'terminado', vigentes: 1 });
    await acceso(['ver']);
    await acceso(['ver', 'confirmar_propuestas']);
    expect(await retiraPrimero()).toEqual({ espera: 'terminado', otorgamiento: 'otorgado', vigentes: 1 });
  } finally {
    await conPostgres((bd) => bd.unsafe(original));
  }
  // El permiso que dejó el control negativo se extingue retirando el acceso otra vez.
  await acceso(['ver', 'confirmar_propuestas']);
  await acceso(['ver']);
  await acceso(['ver', 'confirmar_propuestas']);
  // Con el acceso humano restituido, el agente sigue sin permiso y puede importar.
  expect(await vigentes()).toBe(0);
  expect(await confirmarIa(delContador, '2026-11-10')).toEqual({ estado: 403, error: sinPermiso });
  const movimiento = await archivoFudo('fudo_movimientos_caja', 'movimientos-contador-inventados.xlsx', {
    'Movimientos de caja': [['Id', 'Fecha', 'Tipo', 'Monto', 'Comentario'], ['M-2', '21/11/2026', 'Egreso', '3', 'Retiro de prueba']],
  });
  expect(await ia(delContador, 'importar_fudo', { libro_id: libro, ...movimiento })).toMatchObject({ propuestas: 1, repetida: false });

  // El dueño no rota la credencial de otra persona, pero sí la puede revocar.
  await expect(crearCredencialAsistente(dueno, randomUUID(), {
    sujeto_id: sujeto, nombre: 'Rotación ajena', agente_id: delContador.agente_id, segundo_factor: sesion.segundoFactor(),
  })).rejects.toMatchObject({ codigo: 'prohibido' });
  await revocarCredencialAsistente(dueno, randomUUID(), sujeto, delContador.id);
  expect(await pedidoMcp(servidor.url, delContador.token, 'tools/list', {})).toMatchObject({ estado: 401, cuerpo: { error: credencialNoValida.error } });

  // Vencida: misma respuesta que una credencial inexistente.
  await conPostgres((bd) => bd`update finperz_privado.credenciales_mcp set creada_en = now() - interval '2 days',
    vence_en = now() - interval '1 second' where id = ${dos.id}`);
  const vencida = await pedidoMcp(servidor.url, dos.token, 'tools/list', {});
  const inexistente = await pedidoMcp(servidor.url, `fzia_${randomBytes(32).toString('base64url')}`, 'tools/list', {});
  expect([vencida.estado, vencida.texto, vencida.autenticar]).toEqual([inexistente.estado, inexistente.texto, inexistente.autenticar]);
  expect(vencida.estado).toBe(401);
}, 60_000);

test('criterio 25: ni la credencial ni el archivo aparecen en la auditoría ni en el registro', async () => {
  const muestra = archivoVentas.contenido_base64.slice(100, 160);
  const [{ texto }] = await conPostgres((bd) => bd<{ texto: string }[]>`
    select coalesce(string_agg(detalle::text, ' '), '') as texto from public.auditoria where sujeto_id = ${sujeto}`);
  const registro = avisos.join('\n');
  expect(avisos.length).toBeGreaterThan(0);
  for (const fuente of [texto, registro]) {
    for (const token of tokens) expect(fuente).not.toContain(token);
    expect(fuente).not.toContain(muestra);
  }
});
