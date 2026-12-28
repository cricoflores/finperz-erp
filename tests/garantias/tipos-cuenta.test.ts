// R1-A4 (#100): catálogo de tipos de cuenta, columna tipo_cuenta inmutable,
// alta por tipo, par MP atómico y validación de billeteras_mp por tipo. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as convertirAgrupadora } from '../../apps/web/app/api/v1/cuentas/[id]/agrupadora/route';
import { POST as crearSubcuenta } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as listarBilleteras, PUT as configurarBilletera } from '../../apps/web/app/api/v1/libros/[id]/billeteras-mp/route';
import { POST as crearPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { GET as detalleCuenta } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
import { GET as cuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { GET as pendientesCierre } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { GET as listarTipos } from '../../apps/web/app/api/v1/libros/[id]/tipos-cuenta/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, conEstado, contexto, despacharCorreosDePrueba, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

beforeAll(prepararMotor);
afterAll(liberarMotor);

const fecha = '2026-02-10';
const enRojo = { name: 'AssertionError' };

async function libroNuevo() {
  const persona = await entrar(`tipos-cuenta-${randomUUID()}@example.com`, true);
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(persona.token, '/sujetos', 'POST', {
    nombre: 'Café Inventado A4', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201);
  const vista = await conEstado(verSujeto(solicitud(persona.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = vista.libros[0].id as string;
  await conEstado(cargarPlan(solicitud(persona.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  return { persona, sujeto: sujeto as string, libro };
}

function altaPorTipo(persona: Sesion, libro: string, datos: object, clave = randomUUID()) {
  return crearPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', datos, clave), contexto(libro));
}

function detalle(persona: Sesion, libro: string, cuenta: string) {
  return detalleCuenta(solicitud(persona.token, `/libros/${libro}/cuentas/${cuenta}`),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

function billetera(persona: Sesion, libro: string, datos: object, clave = randomUUID()) {
  return configurarBilletera(solicitud(persona.token, `/libros/${libro}/billeteras-mp`, 'PUT', datos, clave), contexto(libro));
}

async function enSql(tx: TransaccionPrueba, comando: string, datos: object) {
  return tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

test('R1-A4 / R1-A5 · catálogo tipos_cuenta trae los 11 tipos con módulo y los 6 tipos activos (incluyendo Proveedores y bancos)', async () => {
  const { persona, libro } = await libroNuevo();
  await conPostgres(async (bd) => {
    const todos = await bd<{ codigo: string; modulo: string; ronda: string; activo: boolean; requiere_plazo: boolean; admite_par_cobro: boolean }[]>`
      select codigo, modulo, ronda, activo, requiere_plazo, admite_par_cobro
      from public.tipos_cuenta where disponible_negocio order by orden`;
    expect(todos).toHaveLength(11);
    expect(todos.every((t) => t.modulo.trim().length > 0)).toBe(true);
    expect(todos.filter((t) => t.activo).map((t) => t.codigo)).toEqual([
      'billetera_mp', 'plataforma_delivery', 'pasarela_cobro', 'cc_clientes', 'proveedores', 'bancos',
    ]);
    expect(todos.filter((t) => !t.activo).map((t) => t.codigo)).toEqual([
      'tarjetas_credito', 'ecommerce', 'inversiones', 'cheques_cartera', 'cheques_emitidos',
    ]);
    expect(todos.filter((t) => t.requiere_plazo).map((t) => t.codigo)).toEqual([
      'inversiones', 'cheques_cartera', 'cheques_emitidos',
    ]);
  });

  const disponibles = await conEstado(listarTipos(solicitud(persona.token, `/libros/${libro}/tipos-cuenta`), contexto(libro)), 200);
  expect(disponibles).toEqual([
    {
      codigo: 'billetera_mp', nombre: 'Billetera (Mercado Pago)', modulo: 'Billeteras',
      admite_par_cobro: true, siguiente_codigo: '1.1.01.03.50', siguiente_codigo_secundario: '1.1.01.06.50',
    },
    {
      codigo: 'plataforma_delivery', nombre: 'Plataforma de delivery', modulo: 'Delivery',
      admite_par_cobro: false, siguiente_codigo: '1.1.01.06.50', siguiente_codigo_secundario: null,
    },
    {
      codigo: 'pasarela_cobro', nombre: 'Pasarela de cobro', modulo: 'Cobros/pasarelas',
      admite_par_cobro: false, siguiente_codigo: '1.1.01.06.50', siguiente_codigo_secundario: null,
    },
    {
      codigo: 'cc_clientes', nombre: 'Cuenta corriente de cliente', modulo: 'Clientes',
      admite_par_cobro: false, siguiente_codigo: '1.1.03.01.050', siguiente_codigo_secundario: null,
    },
    {
      codigo: 'proveedores', nombre: 'Proveedores', modulo: 'Proveedores',
      admite_par_cobro: false, siguiente_codigo: '2.1.01.01.050', siguiente_codigo_secundario: null,
    },
    {
      codigo: 'bancos', nombre: 'Bancos', modulo: 'Bancos',
      admite_par_cobro: false, siguiente_codigo: '1.1.01.03.50', siguiente_codigo_secundario: null,
    },
  ]);
});

test('R1-A4 · alta por cada uno de los 4 tipos de R1 ubica la cuenta en su rubro y fija tipo_cuenta, con control negativo', async () => {
  const { persona, libro } = await libroNuevo();

  const casos: { tipo: string; nombre: string; codigoEsperado: string; rubroEsperado: string }[] = [
    { tipo: 'billetera_mp', nombre: 'MP Solo Disponible Inventada', codigoEsperado: '1.1.01.03.50', rubroEsperado: '1.1.01.03' },
    { tipo: 'pasarela_cobro', nombre: 'Pasarela Propia Inventada', codigoEsperado: '1.1.01.06.50', rubroEsperado: '1.1.01.06' },
    { tipo: 'plataforma_delivery', nombre: 'App Delivery Propia Inventada', codigoEsperado: '1.1.01.06.51', rubroEsperado: '1.1.01.06' },
    { tipo: 'cc_clientes', nombre: 'Cliente Inventado Uno', codigoEsperado: '1.1.03.01.050', rubroEsperado: '1.1.03.01' },
  ];

  for (const caso of casos) {
    const clave = randomUUID();
    const creada = await conEstado(altaPorTipo(persona, libro, {
      tipo_cuenta: caso.tipo, nombre: caso.nombre, moneda: 'ARS',
    }, clave), 201);
    expect(creada, caso.tipo).toMatchObject({
      codigo: caso.codigoEsperado, nombre: caso.nombre, moneda: 'ARS', tipo_cuenta: caso.tipo,
    });
    // G4: misma clave devuelve la misma respuesta sin duplicar.
    expect(await conEstado(altaPorTipo(persona, libro, {
      tipo_cuenta: caso.tipo, nombre: caso.nombre, moneda: 'ARS',
    }, clave), 201)).toEqual(creada);

    expect(await conEstado(detalle(persona, libro, creada.id), 200)).toMatchObject({
      codigo: caso.codigoEsperado, tipo_cuenta: caso.tipo, es_base: false,
    });

    await conPostgres(async (bd) => {
      const [fila] = await bd<{ padre_codigo: string; tipo_cuenta: string }[]>`
        select p.codigo as padre_codigo, c.tipo_cuenta
        from public.cuentas c join public.cuentas p on p.id = c.padre_id
        where c.id = ${creada.id}`;
      expect(fila).toEqual({ padre_codigo: caso.rubroEsperado, tipo_cuenta: caso.tipo });
    });

    // Control negativo: si se intenta insertar una cuenta con ese tipo bajo un rubro ajeno (5.3),
    // clasificar_cuenta_nueva la rechaza; sin ese chequeo, la prueba se pone en rojo.
    const comprobarRubro = async (tx: TransaccionPrueba) => {
      await expect(tx.savepoint((sp) => sp`
        insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
        select ${libro}, id, '5.3.80', 'Mal ubicada inventada', 'egreso', 'deudora', 'ARS', ${caso.tipo}
        from public.cuentas where libro_id = ${libro} and codigo = '5.3'`), caso.tipo)
        .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_tipo_en_su_rubro' });
    };
    await enTransaccionDePrueba(comprobarRubro);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()',
        'if new.padre_id is null or not finperz_privado.pertenece_a_rubro(new.padre_id, new.libro_id, v_tipo.rubro_rol) then',
        'if false then');
      await expect(comprobarRubro(tx)).rejects.toMatchObject(enRojo);
    });
  }
});

test('R1-A4 · par MP en un solo comando crea las dos cuentas y la billetera, o nada (G3), y engancha con mapas_cobro (#103)', async () => {
  const persona = await entrar(`tipos-cuenta-par-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular Inventado A4', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const negocio = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Inventado A4',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const sujeto = negocio.sujeto_id as string;
  const libro = negocio.libro_id as string;

  const par = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Local Centro', moneda: 'ARS', cobra_qr_point: true,
  }), 201);

  expect(par).toMatchObject({
    codigo: '1.1.01.03.50',
    nombre: 'MP Local Centro · disponible',
    tipo_cuenta: 'billetera_mp',
    cuenta_disponible: { codigo: '1.1.01.03.50', nombre: 'MP Local Centro · disponible', tipo_cuenta: 'billetera_mp' },
    cuenta_acreditar: { codigo: '1.1.01.06.50', nombre: 'MP Local Centro · a acreditar', tipo_cuenta: 'pasarela_cobro' },
    billetera_mp: { nombre: 'MP Local Centro' },
  });
  expect(par.billetera_mp.cuenta_disponible_id).toBe(par.cuenta_disponible.id);
  expect(par.billetera_mp.cuenta_acreditar_id).toBe(par.cuenta_acreditar.id);

  const billeteras = await conEstado(listarBilleteras(solicitud(persona.token, `/libros/${libro}/billeteras-mp`), contexto(libro)), 200);
  expect(billeteras).toEqual([
    expect.objectContaining({
      nombre: 'MP Local Centro',
      cuenta_disponible_codigo: '1.1.01.03.50',
      cuenta_acreditar_codigo: '1.1.01.06.50',
    }),
  ]);

  // Compatible con #103: guardar_mapa_cobro toma cuenta_acreditar_id del par MP por cuenta_id.
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: sujeto,
    estructura: {
      locales: { cantidad: 1, detalle: [] },
      punto_venta: 'fudo',
      quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'],
      billeteras: ['Mercado Pago'],
      tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr'],
      ecommerce: [],
      delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  const mapa = await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  const caminoMp = (mapa.caminos as { canal: string; nodos: { nombre: string; cuenta_id: string | null }[] }[])
    .find((c) => c.canal === 'mercado_pago')!;
  expect(caminoMp.nodos[1].cuenta_id).toBe(par.cuenta_acreditar.id);

  // Atomicidad G3: si falla al crear el segundo paso (ej. nombre duplicado de billetera),
  // NO queda ninguna de las dos cuentas nuevas ni otra fila en billeteras_mp.
  const contar = async () => (await conPostgres((bd) => bd`select
    (select count(*)::int from public.cuentas where libro_id = ${libro}) as cuentas,
    (select count(*)::int from public.billeteras_mp where libro_id = ${libro}) as billeteras`))[0];
  const antes = await contar();
  expect((await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Local Centro', moneda: 'ARS', cobra_qr_point: true,
  }), 409)).error).toContain('Ya existe una billetera');
  expect(await contar()).toEqual(antes);

  // Control negativo de atomicidad: si el insert en billeteras_mp falla (trigger de validación),
  // las dos cuentas creadas antes en el mismo comando se revierten por completo;
  // si se quita la atomicidad tragando el error en crear_cuenta_por_tipo, las cuentas quedan creadas y la prueba se pone en rojo.
  const comprobarTodoONada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ total: antesTx }] = await tx<{ total: number }[]>`select count(*)::int as total from public.cuentas where libro_id = ${libro}`;
    await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta', {
      libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Fallida Inventada', moneda: 'ARS', cobra_qr_point: true,
    })), 'fallo en billeteras_mp revierte el par').rejects.toMatchObject({ code: 'FZ400', constraint_name: 'billeteras_mp_cuentas_validas' });
    const [{ total: despuesTx }] = await tx<{ total: number }[]>`select count(*)::int as total from public.cuentas where libro_id = ${libro}`;
    expect(despuesTx).toBe(antesTx);
  };
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_cuentas_billetera_mp()',
      "or v_disponible.tipo_cuenta is distinct from 'billetera_mp'",
      'or true');
    await comprobarTodoONada(tx);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_cuentas_billetera_mp()',
      "or v_disponible.tipo_cuenta is distinct from 'billetera_mp'",
      'or true');
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta_por_tipo(uuid,text,text,text,boolean)',
      'insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, actualizada_en, actualizada_por)\n    values (p_libro, v_nombre, v_id_acred, v_id_disp, now(), auth.uid())\n    returning * into v_billetera;',
      'begin insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, actualizada_en, actualizada_por) values (p_libro, v_nombre, v_id_acred, v_id_disp, now(), auth.uid()) returning * into v_billetera; exception when others then null; end;');
    await expect(comprobarTodoONada(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 · un tipo inactivo da error por API y por SQL; sin el bloqueo, la prueba se pone en rojo', async () => {
  const { persona, libro } = await libroNuevo();

  for (const tipoInactivo of ['tarjetas_credito', 'ecommerce', 'inversiones', 'cheques_cartera', 'cheques_emitidos']) {
    const respuesta = await conEstado(altaPorTipo(persona, libro, {
      tipo_cuenta: tipoInactivo, nombre: `Cuenta ${tipoInactivo} inventada`,
    }), 409);
    expect(respuesta.error, tipoInactivo).toContain('no está habilitado');
  }

  // Control negativo en crear_cuenta_por_tipo: si se saltea `if not v_tipo.activo`, el alta de 'tarjetas_credito' pasa y la prueba da rojo.
  const comprobarComando = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta', {
      libro_id: libro, tipo_cuenta: 'tarjetas_credito', nombre: 'Tarjeta Inactiva Inventada',
    })), 'tipo inactivo en comando').rejects.toMatchObject({ code: 'FZ409', constraint_name: 'tipos_cuenta_inactivo' });
  };
  await enTransaccionDePrueba(comprobarComando);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta_por_tipo(uuid,text,text,text,boolean)',
      'if not v_tipo.activo then', 'if false then');
    await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()',
      'if not found or not v_tipo.activo then', 'if not found then');
    await expect(comprobarComando(tx)).rejects.toMatchObject(enRojo);
  });

  // Control negativo en el trigger de cuentas (SQL directo): si se quita `not v_tipo.activo`, el insert entra y la prueba da rojo.
  const comprobarTrigger = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
      select ${libro}, id, '2.1.02.088', 'Tarjeta SQL Directo', 'pasivo', 'acreedora', 'ARS', 'tarjetas_credito'
      from public.cuentas where libro_id = ${libro} and codigo = '2.1.02'`), 'tipo inactivo en trigger')
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_tipo_inactivo' });
  };
  await enTransaccionDePrueba(comprobarTrigger);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()',
      'if not found or not v_tipo.activo then', 'if not found then');
    await expect(comprobarTrigger(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 · tipo_cuenta es inmutable en public.cuentas (409); sin la protección, la prueba se pone en rojo', async () => {
  const { persona, libro } = await libroNuevo();
  const creada = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'cc_clientes', nombre: 'Cliente Inmutable Inventado',
  }), 201);

  const comprobar = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set tipo_cuenta = 'pasarela_cobro' where id = ${creada.id}`),
      'cambiar tipo_cuenta').rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_tipo_inmutable' });
    await expect(tx.savepoint((sp) => sp`update public.cuentas set tipo_cuenta = null where id = ${creada.id}`),
      'vaciar tipo_cuenta').rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_tipo_inmutable' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.proteger_cuenta_base()',
      'if new.tipo_cuenta is distinct from old.tipo_cuenta then', 'if false then');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 · configurar_billetera_mp valida por tipo_cuenta y rechaza delivery bajo 1.1.01.06, con control negativo', async () => {
  const { persona, libro } = await libroNuevo();
  const disp = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Disponible Inventada',
  }), 201);
  const delivery = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'plataforma_delivery', nombre: 'Delivery Propio Inventado',
  }), 201);
  const pasarela = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'pasarela_cobro', nombre: 'Pasarela Propia Inventada',
  }), 201);
  const cliente = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'cc_clientes', nombre: 'Cliente Inventado',
  }), 201);

  // Aunque delivery cuelga de 1.1.01.06 (saldos_a_liquidar), su tipo_cuenta es plataforma_delivery y debe dar 400.
  await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Con Delivery', cuenta_acreditar_id: delivery.id, cuenta_disponible_id: disp.id,
  }), 400);
  await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Con Cliente', cuenta_acreditar_id: pasarela.id, cuenta_disponible_id: cliente.id,
  }), 400);
  // Con pasarela_cobro + billetera_mp pasa.
  await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Valida', cuenta_acreditar_id: pasarela.id, cuenta_disponible_id: disp.id,
  }), 200);

  // Control negativo: si verificar_cuentas_billetera_mp deja de validar tipo_cuenta y acepta cualquier cuenta de saldos_a_liquidar,
  // la cuenta de delivery entra y la prueba se pone en rojo.
  const dispLibre = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Disponible Libre Inventada',
  }), 201);
  const rechazaDelivery = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'configurar_billetera_mp', {
      libro_id: libro, nombre: 'Billetera Delivery SQL',
      cuenta_acreditar_id: delivery.id, cuenta_disponible_id: dispLibre.id,
    })), 'delivery rechazado por tipo_cuenta').rejects.toMatchObject({ code: 'FZ400', constraint_name: 'billeteras_mp_cuentas_validas' });
  };
  await enTransaccionDePrueba(rechazaDelivery);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_cuentas_billetera_mp()',
      "or v_acreditar.tipo_cuenta is distinct from 'pasarela_cobro'",
      "or not finperz_privado.es_rol_o_descendiente(new.cuenta_acreditar_id, new.libro_id, 'saldos_a_liquidar')");
    await expect(rechazaDelivery(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 · G5 y G7: solo el dueño da de alta por tipo; contador e IA reciben 403, otro libro 404, y saldo en padre bloquea el par', async () => {
  const { persona: dueno, sujeto, libro } = await libroNuevo();
  const otro = await libroNuevo();

  const correoContador = `tipos-cuenta-contador-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujeto)), 201);
  const contador = await entrar(correoContador, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujeto}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: ['ver', 'confirmar_propuestas'],
  }), contexto(sujeto)), 200);

  // Contador puede listar tipos pero no crear cuenta por tipo.
  await conEstado(listarTipos(solicitud(contador.token, `/libros/${libro}/tipos-cuenta`), contexto(libro)), 200);
  await conEstado(altaPorTipo(contador, libro, { tipo_cuenta: 'cc_clientes', nombre: 'Cliente del contador' }), 403);

  // Otro negocio recibe 404 al listar tipos o intentar crear.
  await conEstado(listarTipos(solicitud(otro.persona.token, `/libros/${libro}/tipos-cuenta`), contexto(libro)), 404);
  await conEstado(altaPorTipo(otro.persona, libro, { tipo_cuenta: 'cc_clientes', nombre: 'Intruso' }), 404);

  // IA por MCP recibe 403 en crear_cuenta por tipo, y puede leer listar_tipos_cuenta.
  const { token } = await conEstado(credencial(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente A4', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201);
  const mcpCrear = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'crear_cuenta',
        arguments: {
          sujeto_id: sujeto,
          datos: { libro_id: libro, tipo_cuenta: 'cc_clientes', nombre: 'Cliente de la IA' },
          clave_idempotencia: randomUUID(),
        },
      },
    }),
  }));
  expect((await mcpCrear.json()).result?.structuredContent).toMatchObject({ estado: 403 });

  // Si 1.1.01.06 tiene saldo, crear el par MP da 409 y no crea tampoco la cuenta disponible en 1.1.01.03.
  const lista = await conEstado(cuentas(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string }[];
  const saldos = lista.find((c) => c.codigo === '1.1.01.06')!.id;
  const ventas = lista.find((c) => c.codigo === '4.1.01')!.id;
  await conEstado(registrar(solicitud(dueno.token, `/libros/${libro}/asientos`, 'POST', {
    fecha, tipo: 'manual', motivo: 'Saldo previo en saldos a liquidar',
    renglones: [{ cuenta_id: saldos, debe: '100' }, { cuenta_id: ventas, haber: '100' }],
  }), contexto(libro)), 201);
  expect((await conEstado(altaPorTipo(dueno, libro, {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Con Saldo Previo', cobra_qr_point: true,
  }), 409)).error).toContain('convertila en agrupadora');
  const despues = await conEstado(cuentas(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { codigo: string }[];
  expect(despues.some((c) => c.codigo === '1.1.01.03.50')).toBe(false);
});

test('R1-A4 (B1) · alta genérica por padre cerrada en rubros con tipo (activos e inactivos), sin herencia y sin par falso, con controles negativos', async () => {
  const { persona, libro } = await libroNuevo();
  const lista = await conEstado(cuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string; tipo_cuenta: string | null }[];
  const idPorCodigo = (codigo: string) => lista.find((c) => c.codigo === codigo)!.id;

  // Los rubros compartidos (1.1.01.03 y 1.1.01.06) y el rubro de tipo inactivo (2.1.02) NO llevan tipo_cuenta;
  // Proveedores (2.1.01.01) sí lo lleva desde #469.
  await conPostgres(async (bd) => {
    const rubros = await bd<{ codigo: string; tipo_cuenta: string | null }[]>`
      select codigo, tipo_cuenta from public.cuentas
      where libro_id = ${libro} and codigo in ('1.1.01.03', '1.1.01.06', '2.1.01.01', '2.1.02')
      order by codigo`;
    expect(rubros).toEqual([
      { codigo: '1.1.01.03', tipo_cuenta: null },
      { codigo: '1.1.01.06', tipo_cuenta: null },
      { codigo: '2.1.01.01', tipo_cuenta: 'proveedores' },
      { codigo: '2.1.02', tipo_cuenta: null },
    ]);
  });

  // 1. Alta genérica por padre (API /cuentas/{id}/subcuentas) cerrada en rubros con tipo activo
  //    (1.1.01.03, 1.1.01.06, 1.1.03.01, 2.1.01.01) y en rubros de tipos inactivos (2.1.02).
  for (const [codigo, nombre] of [
    ['1.1.01.03', 'Banco Inventado Por Padre'],
    ['1.1.01.06', 'App Delivery Inventada Por Padre'],
    ['1.1.03.01', 'Cliente Inventado Por Padre'],
    ['2.1.01.01', 'Proveedor Inventado Por Padre'],
  ] as const) {
    const padreId = idPorCodigo(codigo);
    const resp = await conEstado(crearSubcuenta(
      solicitud(persona.token, `/cuentas/${padreId}/subcuentas`, 'POST', { nombre }),
      contexto(padreId),
    ), 409);
    expect(resp.error, codigo).toContain('alta por tipo');
  }

  for (const [codigo, nombre] of [
    ['2.1.02', 'Tarjeta Inventada Por Padre'],
  ] as const) {
    const padreId = idPorCodigo(codigo);
    const resp = await conEstado(crearSubcuenta(
      solicitud(persona.token, `/cuentas/${padreId}/subcuentas`, 'POST', { nombre }),
      contexto(padreId),
    ), 409);
    expect(resp.error, codigo).toContain('no está habilitado');
  }

  // Controles negativos de cada camino cerrado en crear_cuenta(cuenta_id):
  // si se quita la validación de rubro con tipo en finperz_privado.crear_cuenta, cada caso pasa y la prueba se pone en rojo.
  const casosCerrados: { codigo: string; nombre: string; constraint: string }[] = [
    { codigo: '1.1.01.03', nombre: 'Banco Por Padre SQL', constraint: 'cuentas_rubro_exige_tipo' },
    { codigo: '1.1.01.06', nombre: 'Delivery Por Padre SQL', constraint: 'cuentas_rubro_exige_tipo' },
    { codigo: '1.1.03.01', nombre: 'Cliente Por Padre SQL', constraint: 'cuentas_rubro_exige_tipo' },
    { codigo: '2.1.01.01', nombre: 'Proveedor Por Padre SQL', constraint: 'cuentas_rubro_exige_tipo' },
  ];
  for (const caso of casosCerrados) {
    const padreId = idPorCodigo(caso.codigo);
    const comprobarCerrado = async (tx: TransaccionPrueba) => {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
      await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta', {
        cuenta_id: padreId, nombre: caso.nombre,
      })), caso.codigo).rejects.toMatchObject({ code: 'FZ409', constraint_name: caso.constraint });
    };
    await enTransaccionDePrueba(comprobarCerrado);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'finperz_privado.crear_cuenta(uuid,text,text)',
        'if exists (\n    select 1 from public.tipos_cuenta t',
        'if false and exists (\n    select 1 from public.tipos_cuenta t');
      await expect(comprobarCerrado(tx)).rejects.toMatchObject(enRojo);
    });
  }

  // 2. Sin herencia desde el rubro + par falso en configurar_billetera_mp rechazado, con control negativo.
  // Una cuenta propia bajo 1.1.01.03 (ej. banco de apertura/migración) o bajo 1.1.01.06 sin tipo queda con tipo_cuenta = null,
  // y configurar_billetera_mp rechaza armar una billetera con ese par falso.
  const comprobarParFalso = async (tx: TransaccionPrueba) => {
    const [banco] = await tx<{ id: string; tipo_cuenta: string | null }[]>`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${libro}, ${idPorCodigo('1.1.01.03')}, '1.1.01.03.81', 'Banco Sin Tipo Inventado', 'activo', 'deudora', 'ARS')
      returning id, tipo_cuenta`;
    const [deliverySinTipo] = await tx<{ id: string; tipo_cuenta: string | null }[]>`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${libro}, ${idPorCodigo('1.1.01.06')}, '1.1.01.06.81', 'Delivery Sin Tipo Inventado', 'activo', 'deudora', 'ARS')
      returning id, tipo_cuenta`;
    expect(banco.tipo_cuenta).toBeNull();
    expect(deliverySinTipo.tipo_cuenta).toBeNull();

    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'configurar_billetera_mp', {
      libro_id: libro, nombre: 'Billetera Par Falso',
      cuenta_acreditar_id: deliverySinTipo.id, cuenta_disponible_id: banco.id,
    })), 'par falso en configurar_billetera_mp').rejects.toMatchObject({ code: 'FZ400', constraint_name: 'billeteras_mp_cuentas_validas' });
  };
  await enTransaccionDePrueba(comprobarParFalso);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_cuentas_billetera_mp()',
      "or v_acreditar.tipo_cuenta is distinct from 'pasarela_cobro'\n      or v_disponible.tipo_cuenta is distinct from 'billetera_mp'",
      '');
    await expect(comprobarParFalso(tx)).rejects.toMatchObject(enRojo);
  });

  // 3. M1: guardar_mapa_cobro sin billetera no toma una plataforma_delivery propia bajo 1.1.01.06;
  //    crea una cuenta propia de tipo pasarela_cobro para Mercado Pago QR y Point.
  const personaM1 = await entrar(`tipos-cuenta-m1-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(personaM1.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular M1', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(personaM1.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const negM1 = await conEstado(app(solicitud(personaM1.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café M1 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const deliveryM1 = await conEstado(altaPorTipo(personaM1, negM1.libro_id, {
    tipo_cuenta: 'plataforma_delivery', nombre: 'Delivery Propia M1',
  }), 201);
  await conEstado(app(solicitud(personaM1.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: negM1.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  const mapaM1 = await conEstado(app(solicitud(personaM1.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: negM1.libro_id, destinos: { mercado_pago: 'Banco Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  const nodoQrM1 = (mapaM1.caminos as { canal: string; nodos: { cuenta_id: string | null }[] }[])
    .find((c) => c.canal === 'mercado_pago')!.nodos[1];
  expect(nodoQrM1.cuenta_id).not.toBe(deliveryM1.id);
  expect(await conEstado(detalle(personaM1, negM1.libro_id, nodoQrM1.cuenta_id!), 200)).toMatchObject({
    tipo_cuenta: 'pasarela_cobro',
  });
});

test('R1-A4 (B1-bis) · convertir_en_agrupadora rechaza subcuentas sin tipo en los 5 rubros con tipo, con control negativo por rubro', async () => {
  const { persona, libro } = await libroNuevo();
  const lista = await conEstado(cuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string }[];
  const idPorCodigo = (codigo: string) => lista.find((c) => c.codigo === codigo)!.id;

  const casos: { codigo: string; nombre: string; constraint: string; fragmento: string }[] = [
    { codigo: '1.1.01.03', nombre: 'Banco Por Agrupadora', constraint: 'cuentas_rubro_exige_tipo', fragmento: 'alta por tipo' },
    { codigo: '1.1.01.06', nombre: 'Delivery Por Agrupadora', constraint: 'cuentas_rubro_exige_tipo', fragmento: 'alta por tipo' },
    { codigo: '1.1.03.01', nombre: 'Cliente Por Agrupadora', constraint: 'cuentas_rubro_exige_tipo', fragmento: 'alta por tipo' },
    { codigo: '2.1.01.01', nombre: 'Proveedor Por Agrupadora', constraint: 'cuentas_rubro_exige_tipo', fragmento: 'alta por tipo' },
    { codigo: '2.1.02', nombre: 'Tarjeta Por Agrupadora', constraint: 'cuentas_tipo_inactivo', fragmento: 'no está habilitado' },
  ];

  for (const caso of casos) {
    const cuentaId = idPorCodigo(caso.codigo);
    const resp = await conEstado(convertirAgrupadora(
      solicitud(persona.token, `/cuentas/${cuentaId}/agrupadora`, 'POST', {
        fecha, motivo: 'Intento de subcuenta sin tipo', subcuentas: [{ nombre: caso.nombre, importe: '0' }],
      }),
      contexto(cuentaId),
    ), 409);
    expect(resp.error, caso.codigo).toContain(caso.fragmento);

    const comprobar = async (tx: TransaccionPrueba) => {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
      await expect(tx.savepoint((sp) => enSql(sp, 'convertir_en_agrupadora', {
        cuenta_id: cuentaId,
        fecha,
        motivo: 'Intento SQL de subcuenta sin tipo',
        subcuentas: [{ nombre: caso.nombre, importe: '0' }],
      })), caso.codigo).rejects.toMatchObject({ code: 'FZ409', constraint_name: caso.constraint });
    };
    await enTransaccionDePrueba(comprobar);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'finperz_privado.convertir_en_agrupadora(uuid,date,text,jsonb)',
        'if v_es_rubro_con_tipo then',
        'if false and v_es_rubro_con_tipo then');
      await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
    });
  }
});

test('R1-A4 (B2) · la billetera Mercado Pago de la apertura se crea por alta por tipo (par MP), sin duplicar y aceptada por configurar_billetera_mp', async () => {
  const prepararNegocio = async (cobros: string[]) => {
    const persona = await entrar(`tipos-cuenta-b2-${randomUUID()}@example.com`, true);
    await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
      nombre: 'Titular B2', profesionales: [],
    }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
    await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
      lleva_finanzas_personales: false, uso_mixto: [],
    }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
    const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
      lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B2 Inventado',
      forma: 'persona_humana', datos_fiscales: 'despues',
    }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
    await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
      sujeto_id: neg.sujeto_id,
      estructura: {
        locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
        bancos: ['Banco Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
        cobros, ecommerce: [], delivery: [],
      },
    }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
    await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
      libro_id: neg.libro_id,
      destinos: cobros.includes('mercado_pago_qr') ? { mercado_pago: 'Banco Inventado' } : {},
    }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
    await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
      libro_id: neg.libro_id, modo: 'despues',
    }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);
    return { persona, sujeto: neg.sujeto_id as string, libro: neg.libro_id as string };
  };

  // Caso 1: con MP QR en cobros (flujo principal). La apertura tipa la billetera como billetera_mp,
  // reutiliza la cuenta a acreditar del mapa sin duplicarla, registra el par en billeteras_mp y configurar_billetera_mp la acepta.
  const conQr = await prepararNegocio(['efectivo', 'mercado_pago_qr']);
  const pedidoAperturaQr = {
    libro_id: conQr.libro,
    fecha_arranque: fecha,
    confirma_condicion_desde_arranque: true,
    saldos: [
      { fila: 'billetera:Mercado Pago', centavos: '300000' },
      { fila: 'cobro:mercado_pago', centavos: '120000' },
    ],
  };

  // Control negativo de B2: sin el alta por tipo en abrir_libro, la billetera queda con tipo_cuenta null
  // y configurar_billetera_mp la rechaza con FZ400.
  const comprobarAperturaMp = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, conQr.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'abrir_libro', pedidoAperturaQr);
    const [disp] = await tx<{ id: string; codigo: string; tipo_cuenta: string | null }[]>`
      select id, codigo, tipo_cuenta from public.cuentas
      where libro_id = ${conQr.libro} and codigo = '1.1.01.03.51'`;
    const acred = await tx<{ id: string; codigo: string; tipo_cuenta: string | null }[]>`
      select id, codigo, tipo_cuenta from public.cuentas
      where libro_id = ${conQr.libro} and codigo like '1.1.01.06.5%' and activa order by codigo`;
    expect(disp?.tipo_cuenta, 'billetera MP tipada en apertura').toBe('billetera_mp');
    expect(acred, 'sin duplicar cuenta a acreditar').toHaveLength(1);
    expect(acred[0].tipo_cuenta).toBe('pasarela_cobro');
    const [resConfig] = await enSql(tx, 'configurar_billetera_mp', {
      libro_id: conQr.libro,
      nombre: 'Mercado Pago',
      cuenta_acreditar_id: acred[0].id,
      cuenta_disponible_id: disp.id,
    });
    expect(resConfig.respuesta).toMatchObject({
      nombre: 'Mercado Pago',
      cuenta_acreditar_id: acred[0].id,
      cuenta_disponible_id: disp.id,
    });
  };
  await enTransaccionDePrueba(comprobarAperturaMp);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)',
      "if v_fila->>'clave' like 'billetera:%' and coalesce((v_fila->>'es_mercado_pago')::boolean, false) then",
      "if false and v_fila->>'clave' like 'billetera:%' and coalesce((v_fila->>'es_mercado_pago')::boolean, false) then");
    await expect(comprobarAperturaMp(tx)).rejects.toMatchObject(enRojo);
  });

  // Verificación completa por API para el caso 1 (con QR).
  await conEstado(app(solicitud(conQr.persona.token, '/app/operaciones/abrir_libro', 'POST', pedidoAperturaQr),
    { params: Promise.resolve({ operacion: 'abrir_libro' }) }), 200);
  const listaQr = await conEstado(cuentas(solicitud(conQr.persona.token, `/libros/${conQr.libro}/cuentas`), contexto(conQr.libro)), 200) as { id: string; codigo: string }[];
  const dispQr = listaQr.find((c) => c.codigo === '1.1.01.03.51')!;
  const acredQr = listaQr.filter((c) => c.codigo.startsWith('1.1.01.06.5'));
  expect(acredQr).toHaveLength(1);
  expect(await conEstado(detalle(conQr.persona, conQr.libro, dispQr.id), 200)).toMatchObject({ tipo_cuenta: 'billetera_mp' });
  expect(await conEstado(detalle(conQr.persona, conQr.libro, acredQr[0].id), 200)).toMatchObject({ tipo_cuenta: 'pasarela_cobro' });
  const billeterasQr = await conEstado(listarBilleteras(solicitud(conQr.persona.token, `/libros/${conQr.libro}/billeteras-mp`), contexto(conQr.libro)), 200);
  expect(billeterasQr).toMatchObject([{
    nombre: 'Mercado Pago',
    cuenta_acreditar_id: acredQr[0].id,
    cuenta_disponible_id: dispQr.id,
  }]);
  await conEstado(billetera(conQr.persona, conQr.libro, {
    nombre: 'Mercado Pago',
    cuenta_acreditar_id: acredQr[0].id,
    cuenta_disponible_id: dispQr.id,
  }), 200);

  // Caso 2 (M6/M-b): sin MP QR en cobros, la apertura crea solo la cuenta disponible billetera_mp (sin «· a acreditar» vacía ni fila en billeteras_mp).
  const sinQr = await prepararNegocio(['efectivo']);
  await conEstado(app(solicitud(sinQr.persona.token, '/app/operaciones/abrir_libro', 'POST', {
    libro_id: sinQr.libro,
    fecha_arranque: fecha,
    confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'billetera:Mercado Pago', centavos: '250000' }],
  }), { params: Promise.resolve({ operacion: 'abrir_libro' }) }), 200);
  const billeterasSinQr = await conEstado(listarBilleteras(solicitud(sinQr.persona.token, `/libros/${sinQr.libro}/billeteras-mp`), contexto(sinQr.libro)), 200) as {
    nombre: string; cuenta_acreditar_id: string; cuenta_disponible_id: string;
  }[];
  expect(billeterasSinQr).toHaveLength(0);
  const cuentasSinQr = await conEstado(cuentas(solicitud(sinQr.persona.token, `/libros/${sinQr.libro}/cuentas`), contexto(sinQr.libro)), 200) as {
    id: string; codigo: string; nombre: string; tipo_cuenta: string | null;
  }[];
  const dispSinQr = cuentasSinQr.find((c) => c.tipo_cuenta === 'billetera_mp');
  expect(dispSinQr).toMatchObject({ nombre: 'Mercado Pago · disponible', tipo_cuenta: 'billetera_mp' });
  expect(cuentasSinQr.filter((c) => c.codigo.startsWith('1.1.01.06.5'))).toHaveLength(0);
});

test('R1-A4 (B3) · filas_de_apertura toma la cuenta del nodo QR del mapa o billeteras_mp, no una delivery propia previa, con control negativo', async () => {
  const persona = await entrar(`tipos-cuenta-b3-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular B3', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B3 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro = neg.libro_id as string;

  // 1. Antes del mapa, alta por tipo de una delivery propia bajo 1.1.01.06 (queda en .50).
  const delivery = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'plataforma_delivery', nombre: 'App Propia Inventada',
  }), 201);
  expect(delivery.codigo).toBe('1.1.01.06.50');

  // 2. Estructura + mapa con MP QR (crea 1.1.01.06.51 pasarela_cobro) + stock después.
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  const mapa = await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  const nodoQr = (mapa.caminos as { canal: string; nodos: { cuenta_id: string | null }[] }[])
    .find((c) => c.canal === 'mercado_pago')!.nodos[1];
  expect(nodoQr.cuenta_id).not.toBe(delivery.id);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
    libro_id: libro, modo: 'despues',
  }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);

  const pedidoApertura = {
    libro_id: libro,
    fecha_arranque: fecha,
    confirma_condicion_desde_arranque: true,
    saldos: [
      { fila: 'billetera:Mercado Pago', centavos: '300000' },
      { fila: 'cobro:mercado_pago', centavos: '120000' },
    ],
  };

  // 3. Control negativo de B3: con el arreglo, el saldo del QR va a .51 (pasarela_cobro),
  //    la delivery .50 queda en 0 y hay una sola pasarela_cobro propia bajo 1.1.01.06.
  const comprobarB3 = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'abrir_libro', pedidoApertura);
    const pasarelas = await tx<{ id: string; codigo: string }[]>`
      select id, codigo from public.cuentas
      where libro_id = ${libro} and codigo like '1.1.01.06.5%' and tipo_cuenta = 'pasarela_cobro' and activa
      order by codigo`;
    expect(pasarelas, 'una sola cuenta pasarela_cobro propia de MP').toHaveLength(1);
    expect(pasarelas[0].id).toBe(nodoQr.cuenta_id);
    const [{ saldo_delivery }] = await tx<{ saldo_delivery: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo_delivery from public.renglones where cuenta_id = ${delivery.id}`;
    const [{ saldo_qr }] = await tx<{ saldo_qr: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo_qr from public.renglones where cuenta_id = ${nodoQr.cuenta_id}`;
    expect(saldo_delivery, 'delivery no recibe el saldo del QR').toBe('0');
    expect(saldo_qr, 'la cuenta QR del mapa recibe el saldo').toBe('120000');
  };
  await enTransaccionDePrueba(comprobarB3);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.filas_de_apertura(uuid)',
      `    select c.* into v_mp_qr
      from public.mapas_cobro_nodos n
      join public.cuentas c on c.id = n.cuenta_id
      where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1
        and c.libro_id = p_libro and c.activa and c.imputable and c.tipo_cuenta = 'pasarela_cobro'
      limit 1;`,
      `    select * into v_mp_qr from public.cuentas
      where libro_id = p_libro and padre_id = v_saldos.id and not es_base and activa
      order by codigo limit 1;`);
    await expect(comprobarB3(tx)).rejects.toMatchObject(enRojo);
  });

  // 4. Control negativo de la defensa :927 en abrir_libro (filtro c.tipo_cuenta = 'pasarela_cobro'):
  //    si filas_de_apertura devolviera una delivery en cobro:mercado_pago, abrir_libro con el filtro no la
  //    pasa a configurar_billetera_mp; si se quita el filtro, configurar_billetera_mp falla con FZ400.
  const comprobarFiltro927 = async (tx: TransaccionPrueba) => {
    await cambiarFuncion(tx, 'finperz_privado.filas_de_apertura(uuid)',
      `    select c.* into v_mp_qr
      from public.mapas_cobro_nodos n
      join public.cuentas c on c.id = n.cuenta_id
      where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1
        and c.libro_id = p_libro and c.activa and c.imputable and c.tipo_cuenta = 'pasarela_cobro'
      limit 1;`,
      `    select * into v_mp_qr from public.cuentas
      where libro_id = p_libro and padre_id = v_saldos.id and not es_base and activa
      order by codigo limit 1;`);
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'abrir_libro', pedidoApertura);
  };
  await enTransaccionDePrueba(comprobarFiltro927);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)',
      "and c.libro_id = p_libro and c.tipo_cuenta = 'pasarela_cobro'",
      'and c.libro_id = p_libro');
    await expect(comprobarFiltro927(tx)).rejects.toMatchObject({ code: 'FZ400', constraint_name: 'billeteras_mp_cuentas_validas' });
  });
});

test('R1-A4 (B4) · en la apertura solo Mercado Pago va por el par MP; Ualá u otras billeteras no quedan como billetera_mp ni en billeteras_mp, con control negativo', async () => {
  const persona = await entrar(`tipos-cuenta-b4-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular B4', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B4 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro = neg.libro_id as string;

  // Ualá va PRIMERA en la lista para probar que no roba el par MP ni la cuenta QR del mapa.
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'], billeteras: ['Ualá', 'Mercado Pago'], tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
    libro_id: libro, modo: 'despues',
  }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);

  const pedidoApertura = {
    libro_id: libro,
    fecha_arranque: fecha,
    confirma_condicion_desde_arranque: true,
    saldos: [
      { fila: 'billetera:Ualá', centavos: '150000' },
      { fila: 'billetera:Mercado Pago', centavos: '300000' },
    ],
  };

  const comprobarB4 = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'abrir_libro', pedidoApertura);
    const [uala] = await tx<{ codigo: string; nombre: string; tipo_cuenta: string | null }[]>`
      select codigo, nombre, tipo_cuenta from public.cuentas
      where libro_id = ${libro} and lower(nombre) like 'ualá%'`;
    const [mp] = await tx<{ id: string; codigo: string; nombre: string; tipo_cuenta: string | null }[]>`
      select id, codigo, nombre, tipo_cuenta from public.cuentas
      where libro_id = ${libro} and lower(nombre) like 'mercado pago%' and codigo like '1.1.01.03.%'`;
    const billeteras = await tx<{ nombre: string; cuenta_disponible_id: string }[]>`
      select nombre, cuenta_disponible_id from public.billeteras_mp where libro_id = ${libro}`;
    const acred = await tx<{ codigo: string }[]>`
      select codigo from public.cuentas where libro_id = ${libro} and codigo like '1.1.01.06.5%' and activa`;
    expect(uala.tipo_cuenta, 'Ualá no queda como billetera_mp').toBeNull();
    expect(mp.tipo_cuenta, 'Mercado Pago sí queda como billetera_mp').toBe('billetera_mp');
    expect(billeteras, 'solo Mercado Pago en billeteras_mp').toEqual([{ nombre: 'Mercado Pago', cuenta_disponible_id: mp.id }]);
    expect(acred, 'una sola cuenta a acreditar (no se crea par para Ualá)').toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarB4);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)',
      "if v_fila->>'clave' like 'billetera:%' and coalesce((v_fila->>'es_mercado_pago')::boolean, false) then",
      "if v_fila->>'clave' like 'billetera:%' then");
    await expect(comprobarB4(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 · cobertura de ramas :491 (hija base sin tipo en convertir_en_agrupadora) y :972 (cobro:mercado_pago nueva en abrir_libro), con controles negativos', async () => {
  // 1. Rama :491 en convertir_en_agrupadora: una hija del plan base con tipo_cuenta null o inactivo se rechaza con FZ409.
  const { persona, libro } = await libroNuevo();
  const lista = await conEstado(cuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string }[];
  const saldosId = lista.find((c) => c.codigo === '1.1.01.06')!.id;
  const comprobar491 = async (tx: TransaccionPrueba) => {
    await tx`update finperz_privado.plan_base set tipo_cuenta = null where codigo = '1.1.01.06.01'`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'convertir_en_agrupadora', {
      cuenta_id: saldosId,
      fecha,
      motivo: 'Hija base sin tipo',
      subcuentas: [{ codigo: '1.1.01.06.01', nombre: 'Payway a acreditar', importe: '0' }],
    })), 'hija base sin tipo rechazada').rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_rubro_exige_tipo' });
  };
  await enTransaccionDePrueba(comprobar491);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.convertir_en_agrupadora(uuid,date,text,jsonb)',
      "and (pb.tipo_cuenta is null or not coalesce(tc.activo, false))",
      'and false');
    await expect(comprobar491(tx)).rejects.toMatchObject(enRojo);
  });

  // 2. Rama :972 en abrir_libro: si cobro:mercado_pago llega nueva (ej. 1.1.01.06 agrupadora con Payway pero sin
  //    pasarela_cobro propia), abrir_libro la crea vía crear_cuenta_por_tipo con tipo_cuenta = 'pasarela_cobro'.
  const p2 = await entrar(`tipos-cuenta-972-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(p2.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular 972', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(p2.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg2 = await conEstado(app(solicitud(p2.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café 972 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro2 = neg2.libro_id as string;
  await conEstado(app(solicitud(p2.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg2.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'], billeteras: [], tarjetas: [],
      cobros: ['efectivo', 'payway', 'mercado_pago_qr'], ecommerce: [], delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  await conEstado(app(solicitud(p2.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro2, destinos: { payway: 'Banco Inventado', mercado_pago: 'Banco Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  await conEstado(app(solicitud(p2.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
    libro_id: libro2, modo: 'despues',
  }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);

  const comprobar972 = async (tx: TransaccionPrueba) => {
    // Quitamos la cuenta QR previa del nodo y la borramos (1.1.01.06 sigue agrupadora por Payway .01),
    // forzando que filas_de_apertura marque cobro:mercado_pago como nueva = true.
    await tx`update public.mapas_cobro_nodos set cuenta_id = null where libro_id = ${libro2} and canal = 'mercado_pago' and orden = 1`;
    await tx`delete from public.cuentas where libro_id = ${libro2} and codigo = '1.1.01.06.50'`;
    await comoUsuarioSQL(tx, p2.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'abrir_libro', {
      libro_id: libro2,
      fecha_arranque: fecha,
      confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'cobro:mercado_pago', centavos: '80000' }],
    });
    const [qrNueva] = await tx<{ tipo_cuenta: string | null }[]>`
      select tipo_cuenta from public.cuentas where libro_id = ${libro2} and codigo = '1.1.01.06.50'`;
    expect(qrNueva?.tipo_cuenta, 'cobro:mercado_pago nueva nace con tipo pasarela_cobro').toBe('pasarela_cobro');
  };
  await enTransaccionDePrueba(comprobar972);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)',
      "elsif v_fila->>'clave' = 'cobro:mercado_pago' then",
      "elsif false and v_fila->>'clave' = 'cobro:mercado_pago' then");
    await expect(comprobar972(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 (B5) · en un libro migrado con mapa MP QR y sin billetera, la migración tipa la cuenta QR y la apertura deja una sola a acreditar con el saldo en ella, con control negativo', async () => {
  const persona = await entrar(`tipos-cuenta-b5-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular B5', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B5 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro = neg.libro_id as string;

  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  const mapa = await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  const qrId = (mapa.caminos as { canal: string; nodos: { cuenta_id: string | null }[] }[])
    .find((c) => c.canal === 'mercado_pago')!.nodos[1].cuenta_id!;
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
    libro_id: libro, modo: 'despues',
  }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);

  const sqlMigracion = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/20261209053000_tipos_cuenta_alta.sql'),
    'utf8',
  );
  const inicioSeccion3 = sqlMigracion.indexOf('-- 3. Migración de cuentas existentes');
  const finSeccion3 = sqlMigracion.indexOf('-- 4. Triggers de cuentas:');
  expect(inicioSeccion3).toBeGreaterThan(0);
  expect(finSeccion3).toBeGreaterThan(inicioSeccion3);
  const seccion3 = sqlMigracion.slice(inicioSeccion3, finSeccion3);
  expect(seccion3).toContain('public.mapas_cobro_nodos');

  const comprobarB5 = async (tx: TransaccionPrueba) => {
    // Cargar temporalmente migrar_tipos_cuenta_qr() dentro de la transacción de prueba (fue eliminada del esquema en R1-B por pedido del Arquitecto).
    const inicioFn = sqlMigracion.indexOf('create or replace function finperz_privado.migrar_tipos_cuenta_qr()');
    const finFn = sqlMigracion.indexOf('$$;', inicioFn) + 3;
    await tx.unsafe(sqlMigracion.slice(inicioFn, finFn));
    // Simular libro anterior a A4: la cuenta QR del mapa no tiene tipo_cuenta y no existe billeteras_mp.
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set tipo_cuenta = null where id = ${qrId}`;
    const [{ res }] = await tx<{ res: { tipadas: number; ambiguos: number } }[]>`
      select finperz_privado.migrar_tipos_cuenta_qr() as res`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;

    expect(res.tipadas, 'la migración tipa la cuenta QR inequívoca').toBe(1);
    expect(res.ambiguos, 'sin nodos QR ambiguos').toBe(0);

    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'abrir_libro', {
      libro_id: libro,
      fecha_arranque: fecha,
      confirma_condicion_desde_arranque: true,
      saldos: [
        { fila: 'billetera:Mercado Pago', centavos: '300000' },
        { fila: 'cobro:mercado_pago', centavos: '80000' },
      ],
    });

    const propias = await tx<{ id: string; codigo: string; tipo_cuenta: string | null }[]>`
      select id, codigo, tipo_cuenta from public.cuentas
      where libro_id = ${libro} and codigo like '1.1.01.06.5%' and activa
      order by codigo`;
    expect(propias, 'una sola cuenta a acreditar de MP').toHaveLength(1);
    expect(propias[0]).toMatchObject({ id: qrId, tipo_cuenta: 'pasarela_cobro' });

    const [{ saldo_qr }] = await tx<{ saldo_qr: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo_qr from public.renglones where cuenta_id = ${qrId}`;
    expect(saldo_qr, 'el saldo del QR cae en la cuenta migrada').toBe('80000');

    const [billetera] = await tx<{ cuenta_acreditar_id: string }[]>`
      select cuenta_acreditar_id from public.billeteras_mp where libro_id = ${libro}`;
    expect(billetera?.cuenta_acreditar_id, 'billeteras_mp apunta a la cuenta QR migrada').toBe(qrId);
  };

  await enTransaccionDePrueba(comprobarB5);
  // Control negativo (M9): quitar SOLO el update de tipado QR dentro de migrar_tipos_cuenta_qr hace que la prueba dé rojo.
  await enTransaccionDePrueba(async (tx) => {
    const inicioFn = sqlMigracion.indexOf('create or replace function finperz_privado.migrar_tipos_cuenta_qr()');
    const finFn = sqlMigracion.indexOf('$$;', inicioFn) + 3;
    const fnAlterada = sqlMigracion.slice(inicioFn, finFn).replace(
      "and lower(btrim(c.nombre)) = 'mercado pago qr y point a acreditar'",
      'and false',
    );
    await tx.unsafe(fnAlterada);
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set tipo_cuenta = null where id = ${qrId}`;
    const [{ res }] = await tx<{ res: { tipadas: number; ambiguos: number } }[]>`
      select finperz_privado.migrar_tipos_cuenta_qr() as res`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    expect(res.tipadas).toBe(0);
  });
});

test('R1-A4 (B6) · una pasarela propia que no es MP dada de alta antes del mapa nunca queda como a acreditar de MP ni recibe el saldo del QR, con controles negativos', async () => {
  const persona = await entrar(`tipos-cuenta-b6-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular B6', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B6 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro = neg.libro_id as string;

  // 1. Antes del mapa, alta por tipo pasarela_cobro de una pasarela propia que NO es Mercado Pago (.50).
  const pasarelaAjena = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'pasarela_cobro', nombre: 'Pasarela Propia Inventada',
  }), 201);
  expect(pasarelaAjena.codigo).toBe('1.1.01.06.50');

  // 2. Estructura con Mercado Pago + QR y stock inicial (todavía sin guardar mapa).
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
    libro_id: libro, modo: 'despues',
  }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);

  // 3. Sin mapa ni billeteras_mp, filas_de_apertura NO toma la pasarela propia ajena (.50), con control negativo.
  const comprobarFilasSinMapa = async (tx: TransaccionPrueba) => {
    const [{ filas }] = await tx<{ filas: { clave: string; cuenta_id: string | null; nueva: boolean }[] }[]>`
      select finperz_privado.filas_de_apertura(${libro}::uuid) as filas`;
    const filaQr = filas.find((f) => f.clave === 'cobro:mercado_pago');
    expect(filaQr?.cuenta_id, 'filas_de_apertura sin mapa no toma otra pasarela del rubro').not.toBe(pasarelaAjena.id);
    expect(filaQr?.nueva).toBe(true);
  };
  await enTransaccionDePrueba(comprobarFilasSinMapa);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.filas_de_apertura(uuid)',
      `        order by b.actualizada_en desc, b.id
        limit 1;
    end if;`,
      `        order by b.actualizada_en desc, b.id
        limit 1;
    end if;
    if not found then
      select * into v_mp_qr from public.cuentas
        where libro_id = p_libro and padre_id = v_saldos.id and not es_base and activa
          and tipo_cuenta = 'pasarela_cobro'
        order by codigo limit 1;
    end if;`);
    await expect(comprobarFilasSinMapa(tx)).rejects.toMatchObject(enRojo);
  });

  // 4. Guardar mapa + abrir libro: la pasarela ajena (.50) queda en 0 y desvinculada; MP crea .51,
  //    re-guardar el mapa reutiliza .51 (sin crear .52) y el saldo del QR va a .51.
  const comprobarB6 = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'guardar_mapa_cobro', { libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' } });
    const [nodoQr1] = await tx<{ cuenta_id: string }[]>`
      select cuenta_id from public.mapas_cobro_nodos
      where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
    expect(nodoQr1.cuenta_id, 'guardar_mapa_cobro no toma la pasarela propia ajena').not.toBe(pasarelaAjena.id);

    // Re-guardar el mapa sin billetera reutiliza el nodo QR anterior sin crear otra cuenta.
    await enSql(tx, 'guardar_mapa_cobro', { libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' } });
    const [nodoQr2] = await tx<{ cuenta_id: string }[]>`
      select cuenta_id from public.mapas_cobro_nodos
      where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
    expect(nodoQr2.cuenta_id, 're-guardar el mapa reutiliza la cuenta del nodo QR anterior').toBe(nodoQr1.cuenta_id);

    await enSql(tx, 'abrir_libro', {
      libro_id: libro,
      fecha_arranque: fecha,
      confirma_condicion_desde_arranque: true,
      saldos: [
        { fila: 'billetera:Mercado Pago', centavos: '300000' },
        { fila: 'cobro:mercado_pago', centavos: '120000' },
      ],
    });

    const [{ saldo_ajena }] = await tx<{ saldo_ajena: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo_ajena from public.renglones where cuenta_id = ${pasarelaAjena.id}`;
    const [{ saldo_qr }] = await tx<{ saldo_qr: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo_qr from public.renglones where cuenta_id = ${nodoQr1.cuenta_id}`;
    expect(saldo_ajena, 'la pasarela propia ajena queda en 0').toBe('0');
    expect(saldo_qr, 'el saldo del QR va a la cuenta propia de MP').toBe('120000');

    const [billetera] = await tx<{ cuenta_acreditar_id: string }[]>`
      select cuenta_acreditar_id from public.billeteras_mp where libro_id = ${libro}`;
    expect(billetera.cuenta_acreditar_id, 'billeteras_mp apunta a la a acreditar de MP y no a la ajena').toBe(nodoQr1.cuenta_id);
  };
  await enTransaccionDePrueba(comprobarB6);
  // Control negativo 1: si guardar_mapa_cobro vuelve a buscar cualquier pasarela_cobro por menor código, roba .50.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.guardar_mapa_cobro(uuid,jsonb)',
      `    if not found then
      select c.* into v_cuenta_mp_qr
        from public.mapas_cobro_nodos n
        join public.cuentas c on c.id = n.cuenta_id
        where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1
          and c.libro_id = p_libro and c.activa and c.imputable and not c.es_base
          and c.tipo_cuenta = 'pasarela_cobro'
        limit 1;
    end if;`,
      `    if not found then
      select * into v_cuenta_mp_qr from public.cuentas
        where libro_id = p_libro and padre_id = v_cuenta_saldos.id and not es_base and activa
          and tipo_cuenta = 'pasarela_cobro'
        order by codigo limit 1;
    end if;`);
    await expect(comprobarB6(tx)).rejects.toMatchObject(enRojo);
  });
  // Control negativo 2: si guardar_mapa_cobro no lee el nodo QR anterior ni el previo recordado, al re-guardar crea otra cuenta.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.guardar_mapa_cobro(uuid,jsonb)',
      "where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1",
      'where false');
    await cambiarFuncion(tx, 'finperz_privado.guardar_mapa_cobro(uuid,jsonb)',
      'where q.libro_id = p_libro',
      'where false');
    await expect(comprobarB6(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 (B7 y M10) · la migración no tipa cuentas ambiguas en el nodo QR (delivery previa o renombrada): las deja intactas, avisa en la bandeja y la apertura crea una sola a acreditar de MP, con controles negativos', async () => {
  const persona = await entrar(`tipos-cuenta-b7-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular B7', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B7 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro = neg.libro_id as string;

  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg.sujeto_id,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
      bancos: ['Banco Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
      cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
    },
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  const mapa = await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  const cuentaPreviaId = (mapa.caminos as { canal: string; nodos: { cuenta_id: string | null }[] }[])
    .find((c) => c.canal === 'mercado_pago')!.nodos[1].cuenta_id!;
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
    libro_id: libro, modo: 'despues',
  }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);

  const sqlMigracionB7 = readFileSync(
    new URL('../../supabase/migrations/20261209053000_tipos_cuenta_alta.sql', import.meta.url),
    'utf8',
  );
  const inicioFnB7 = sqlMigracionB7.indexOf('create or replace function finperz_privado.migrar_tipos_cuenta_qr()');
  const finFnB7 = sqlMigracionB7.indexOf('$$;', inicioFnB7) + 3;
  const fnMigrarQr = sqlMigracionB7.slice(inicioFnB7, finFnB7);

  const comprobarAmbigua = async (tx: TransaccionPrueba, nombrePrevio: string, fnSql = fnMigrarQr) => {
    await tx.unsafe(fnSql);
    // Simular libro anterior a A4 donde el nodo QR apuntaba a una cuenta propia previa sin tipo
    // (B7: delivery propia creada antes del mapa; M10: cuenta renombrada a otro nombre).
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set tipo_cuenta = null, nombre = ${nombrePrevio} where id = ${cuentaPreviaId}`;
    const [{ res }] = await tx<{ res: { tipadas: number; ambiguos: number } }[]>`
      select finperz_privado.migrar_tipos_cuenta_qr() as res`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;

    expect(res, 'no tipa la cuenta ambigua y cuenta 1 nodo ambiguo').toEqual({ tipadas: 0, ambiguos: 1 });

    const [previa] = await tx<{ tipo_cuenta: string | null; codigo: string }[]>`
      select tipo_cuenta, codigo from public.cuentas where id = ${cuentaPreviaId}`;
    expect(previa.tipo_cuenta, 'la cuenta ambigua queda sin tipo (intacta)').toBeNull();

    const [nodoQr] = await tx<{ cuenta_id: string | null; codigo_sin_resolver: string | null }[]>`
      select cuenta_id, codigo_sin_resolver from public.mapas_cobro_nodos
      where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
    expect(nodoQr, 'el nodo QR queda sin resolver para avisar en la bandeja').toEqual({
      cuenta_id: null,
      codigo_sin_resolver: previa.codigo,
    });

    const [evento] = await tx<{ accion: string; detalle: { nodos_qr_ambiguos: number; codigos: string[] } }[]>`
      select accion, detalle from public.auditoria
      where sujeto_id = ${neg.sujeto_id} and accion = 'migrar_tipos_cuenta'
      order by id desc limit 1`;
    expect(evento?.detalle, 'auditoría registra el conteo y código del nodo ambiguo').toMatchObject({
      nodos_qr_ambiguos: 1,
      codigos: [previa.codigo],
    });

    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'abrir_libro', {
      libro_id: libro,
      fecha_arranque: fecha,
      confirma_condicion_desde_arranque: true,
      saldos: [
        { fila: 'billetera:Mercado Pago', centavos: '300000' },
        { fila: 'cobro:mercado_pago', centavos: '80000' },
      ],
    });

    const [{ saldo_previa }] = await tx<{ saldo_previa: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo_previa from public.renglones where cuenta_id = ${cuentaPreviaId}`;
    expect(saldo_previa, 'la cuenta ambigua no recibe el saldo del QR').toBe('0');

    const pasarelasMp = await tx<{ id: string; codigo: string; tipo_cuenta: string | null }[]>`
      select id, codigo, tipo_cuenta from public.cuentas
      where libro_id = ${libro} and codigo like '1.1.01.06.5%' and tipo_cuenta = 'pasarela_cobro' and activa
      order by codigo`;
    expect(pasarelasMp, 'se crea una sola pasarela_cobro nueva para MP (sin duplicar)').toHaveLength(1);
    expect(pasarelasMp[0].id).not.toBe(cuentaPreviaId);

    const [{ saldo_mp }] = await tx<{ saldo_mp: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo_mp from public.renglones where cuenta_id = ${pasarelasMp[0].id}`;
    expect(saldo_mp, 'el saldo del QR va a la nueva cuenta de MP').toBe('80000');

    const [billetera] = await tx<{ cuenta_acreditar_id: string }[]>`
      select cuenta_acreditar_id from public.billeteras_mp where libro_id = ${libro}`;
    expect(billetera.cuenta_acreditar_id, 'billeteras_mp queda atada a la nueva cuenta de MP y no a la ambigua').toBe(pasarelasMp[0].id);
  };

  // B7: delivery propia creada antes del mapa en libro anterior a A4.
  await enTransaccionDePrueba((tx) => comprobarAmbigua(tx, 'App Delivery Propia Inventada'));
  // M10: cuenta QR vieja renombrada -> nodo sin resolver y apertura sin duplicar a acreditar.
  await enTransaccionDePrueba((tx) => comprobarAmbigua(tx, 'Cobros QR Inventados'));

  // Control negativo de B7: si migrar_tipos_cuenta_qr quita el filtro de nombre inequívoco, tipa la delivery y falla.
  await enTransaccionDePrueba(async (tx) => {
    const fnSinFiltro = fnMigrarQr.replace("and lower(btrim(c.nombre)) = 'mercado pago qr y point a acreditar'", '');
    await expect(comprobarAmbigua(tx, 'App Delivery Propia Inventada', fnSinFiltro)).rejects.toMatchObject(enRojo);
  });

  // Control negativo de M10 (no duplicación en abrir_libro): si cobro:mercado_pago ignora v_mp_acred_creada, crea dos a acreditar y falla.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.abrir_libro(uuid,jsonb,text)',
      'if v_mp_acred_creada is not null then',
      'if false and v_mp_acred_creada is not null then');
    await expect(comprobarAmbigua(tx, 'Cobros QR Inventados')).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 (B8) · cambiar Tu estructura y volver a guardar el mapa reutiliza la cuenta QR vinculada por cuenta_id sin crear otra, con control negativo', async () => {
  const persona = await entrar(`tipos-cuenta-b8-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular B8', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B8 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro = neg.libro_id as string;

  const estructuraBase = {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: ['Banco Norte Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
    cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
  };
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg.sujeto_id, estructura: estructuraBase,
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  const mapa1 = await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro, destinos: { mercado_pago: 'Banco Norte Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  const qr1 = (mapa1.caminos as { canal: string; nodos: { cuenta_id: string | null }[] }[])
    .find((c) => c.canal === 'mercado_pago')!.nodos[1].cuenta_id!;

  const comprobarB8 = async (tx: TransaccionPrueba) => {
    // Renombrar la cuenta QR demuestra que se reutiliza por cuenta_id y no por nombre.
    await tx`update public.cuentas set nombre = 'QR Renombrada Inventada' where id = ${qr1}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    // Cambiar Tu estructura invalida mapas_cobro (y borra mapas_cobro_nodos en cascada).
    await enSql(tx, 'guardar_estructura', {
      sujeto_id: neg.sujeto_id,
      estructura: { ...estructuraBase, bancos: ['Banco Norte Inventado', 'Banco Sur Inventado'] },
    });
    // Volver a guardar el mapa debe reusar qr1 por cuenta_id sin crear una segunda cuenta QR.
    await enSql(tx, 'guardar_mapa_cobro', { libro_id: libro, destinos: { mercado_pago: 'Banco Sur Inventado' } });

    const [nodoQr2] = await tx<{ cuenta_id: string }[]>`
      select cuenta_id from public.mapas_cobro_nodos
      where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
    expect(nodoQr2.cuenta_id, 'volver a guardar el mapa tras cambiar Tu estructura reutiliza la cuenta QR por cuenta_id').toBe(qr1);

    const propias = await tx<{ id: string }[]>`
      select id from public.cuentas
      where libro_id = ${libro} and codigo like '1.1.01.06.5%' and activa`;
    expect(propias, 'no se crea una segunda cuenta QR bajo 1.1.01.06').toHaveLength(1);
  };

  await enTransaccionDePrueba(comprobarB8);
  // Control negativo: si guardar_mapa_cobro no consulta mapas_cobro_qr_previo, crea una segunda cuenta QR y falla.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.guardar_mapa_cobro(uuid,jsonb)',
      'where q.libro_id = p_libro',
      'where false');
    await expect(comprobarB8(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 (B9) · libro con mapa previo a A4, migración, invalidación y re-guardado reutiliza la cuenta QR sin duplicar, con control negativo en invalidar_mapa_cobro', async () => {
  const persona = await entrar(`tipos-cuenta-b9-${randomUUID()}@example.com`, true);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
    nombre: 'Titular B9', profesionales: [],
  }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
  await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
    lleva_finanzas_personales: false, uso_mixto: [],
  }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
  const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café B9 Inventado',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
  const libro = neg.libro_id as string;

  const estructuraBase = {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: ['Banco Norte Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
    cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
  };
  await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
    sujeto_id: neg.sujeto_id, estructura: estructuraBase,
  }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
  const mapa1 = await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
    libro_id: libro, destinos: { mercado_pago: 'Banco Norte Inventado' },
  }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
  const qr1 = (mapa1.caminos as { canal: string; nodos: { cuenta_id: string | null }[] }[])
    .find((c) => c.canal === 'mercado_pago')!.nodos[1].cuenta_id!;

  const comprobarB9 = async (tx: TransaccionPrueba) => {
    const sqlMigracionB9 = readFileSync(
      new URL('../../supabase/migrations/20261209053000_tipos_cuenta_alta.sql', import.meta.url),
      'utf8',
    );
    const inicioFn = sqlMigracionB9.indexOf('create or replace function finperz_privado.migrar_tipos_cuenta_qr()');
    const finFn = sqlMigracionB9.indexOf('$$;', inicioFn) + 3;
    await tx.unsafe(sqlMigracionB9.slice(inicioFn, finFn));
    // Camino real previo a A4: la cuenta QR existe sin tipo y mapas_cobro_qr_previo está vacío.
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set tipo_cuenta = null where id = ${qr1}`;
    await tx`delete from finperz_privado.mapas_cobro_qr_previo where libro_id = ${libro}`;
    const [{ res }] = await tx<{ res: { tipadas: number; ambiguos: number } }[]>`
      select finperz_privado.migrar_tipos_cuenta_qr() as res`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    expect(res, 'la migración tipa la cuenta QR del libro previo a A4').toEqual({ tipadas: 1, ambiguos: 0 });

    const previos = await tx<{ libro_id: string }[]>`
      select libro_id from finperz_privado.mapas_cobro_qr_previo where libro_id = ${libro}`;
    expect(previos, 'antes de invalidar el mapa, mapas_cobro_qr_previo está vacío').toHaveLength(0);

    // Invalidar el mapa al cambiar Tu estructura y volver a guardarlo.
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'guardar_estructura', {
      sujeto_id: neg.sujeto_id,
      estructura: { ...estructuraBase, bancos: ['Banco Norte Inventado', 'Banco Sur Inventado'] },
    });
    await enSql(tx, 'guardar_mapa_cobro', { libro_id: libro, destinos: { mercado_pago: 'Banco Sur Inventado' } });

    const [nodoQr2] = await tx<{ cuenta_id: string }[]>`
      select cuenta_id from public.mapas_cobro_nodos
      where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
    expect(nodoQr2.cuenta_id, 'reutiliza la cuenta QR migrada tras invalidar y volver a guardar').toBe(qr1);

    const propias = await tx<{ id: string }[]>`
      select id from public.cuentas
      where libro_id = ${libro} and codigo like '1.1.01.06.5%' and activa`;
    expect(propias, 'no se duplica la cuenta QR a acreditar').toHaveLength(1);
  };

  await enTransaccionDePrueba(comprobarB9);
  // Control negativo de B9: si se anula el insert en invalidar_mapa_cobro, se duplica la cuenta QR y la prueba da rojo.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.invalidar_mapa_cobro()',
      'and n.cuenta_id is not null',
      'and false');
    await expect(comprobarB9(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A4 (M11) · aviso en bandeja para nodo QR sin resolver advierte sobre saldo en la cuenta vieja solo en libros ya abiertos', async () => {
  const crearLibroConNodoAmbiguo = async (abrirAntes: boolean) => {
    const persona = await entrar(`tipos-cuenta-m11-${randomUUID()}@example.com`, true);
    await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_vos', 'POST', {
      nombre: 'Titular M11', profesionales: [],
    }), { params: Promise.resolve({ operacion: 'responder_vos' }) }), 200);
    await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_finanzas', 'POST', {
      lleva_finanzas_personales: false, uso_mixto: [],
    }), { params: Promise.resolve({ operacion: 'responder_finanzas' }) }), 200);
    const neg = await conEstado(app(solicitud(persona.token, '/app/operaciones/responder_negocio', 'POST', {
      lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café M11 Inventado',
      forma: 'persona_humana', datos_fiscales: 'despues',
    }), { params: Promise.resolve({ operacion: 'responder_negocio' }) }), 200);
    const libro = neg.libro_id as string;

    await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_estructura', 'POST', {
      sujeto_id: neg.sujeto_id,
      estructura: {
        locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
        bancos: ['Banco Inventado'], billeteras: ['Mercado Pago'], tarjetas: [],
        cobros: ['efectivo', 'mercado_pago_qr'], ecommerce: [], delivery: [],
      },
    }), { params: Promise.resolve({ operacion: 'guardar_estructura' }) }), 200);
    const mapa = await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_mapa_cobro', 'POST', {
      libro_id: libro, destinos: { mercado_pago: 'Banco Inventado' },
    }), { params: Promise.resolve({ operacion: 'guardar_mapa_cobro' }) }), 200);
    const qrId = (mapa.caminos as { canal: string; nodos: { cuenta_id: string | null }[] }[])
      .find((c) => c.canal === 'mercado_pago')!.nodos[1].cuenta_id!;

    if (abrirAntes) {
      await conEstado(app(solicitud(persona.token, '/app/operaciones/guardar_stock_inicial', 'POST', {
        libro_id: libro, modo: 'despues',
      }), { params: Promise.resolve({ operacion: 'guardar_stock_inicial' }) }), 200);
      await conEstado(app(solicitud(persona.token, '/app/operaciones/abrir_libro', 'POST', {
        libro_id: libro,
        fecha_arranque: fecha,
        confirma_condicion_desde_arranque: true,
        saldos: [
          { fila: 'billetera:Mercado Pago', centavos: '300000' },
          { fila: 'cobro:mercado_pago', centavos: '80000' },
        ],
      }), { params: Promise.resolve({ operacion: 'abrir_libro' }) }), 200);
    }

    // M-i: simula el nodo QR sin resolver sin deshabilitar triggers fuera de transacción.
    await conPostgres(async (bd) => {
      await bd`update public.mapas_cobro_nodos set cuenta_id = null, codigo_sin_resolver = '1.1.01.06.50'
        where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
      expect(qrId).toBeTruthy();
    });

    const mes = abrirAntes ? '2026-02' : '2090-01';
    const tablero = await conEstado(pendientesCierre(
      solicitud(persona.token, `/libros/${libro}/periodos/${mes}/pendientes`),
      { params: Promise.resolve({ id: libro, mes }) },
    ), 200);
    const vistaMapa = await conEstado(app(
      solicitud(persona.token, '/app/operaciones/consultar_mapa_cobro', 'POST', { libro_id: libro }),
      { params: Promise.resolve({ operacion: 'consultar_mapa_cobro' }) },
    ), 200);
    return { tablero, vistaMapa };
  };

  // Libro todavía no abierto: aviso corto sin mención de saldo en la cuenta vieja (en bandeja y mapa, M-h).
  const sinAbrir = await crearLibroConNodoAmbiguo(false);
  expect(sinAbrir.tablero.faltantes).toContain('mapa_cobro_cuentas_sin_resolver');
  expect(sinAbrir.tablero.avisos_mapa_cobro).toHaveLength(1);
  expect(sinAbrir.tablero.avisos_mapa_cobro[0]).toContain('Volvé a guardar el mapa de cobro.');
  expect(sinAbrir.tablero.avisos_mapa_cobro[0]).not.toContain('puede tener saldo');
  expect(sinAbrir.vistaMapa.avisos).toHaveLength(1);
  expect(sinAbrir.vistaMapa.avisos[0]).toContain('Volvé a guardar el mapa de cobro.');
  expect(sinAbrir.vistaMapa.avisos[0]).not.toContain('puede tener saldo');

  // Libro ya abierto: el aviso en bandeja (y en mapa) advierte que la cuenta vieja puede tener saldo y hay que revisarla antes de usar la nueva.
  const abierto = await crearLibroConNodoAmbiguo(true);
  expect(abierto.tablero.faltantes).toContain('mapa_cobro_cuentas_sin_resolver');
  expect(abierto.tablero.avisos_mapa_cobro).toHaveLength(1);
  expect(abierto.tablero.avisos_mapa_cobro[0]).toContain(
    'La cuenta vieja puede tener saldo: revisala antes de usar la nueva.',
  );
  expect(abierto.vistaMapa.avisos).toHaveLength(1);
  expect(abierto.vistaMapa.avisos[0]).toContain(
    'La cuenta vieja puede tener saldo: revisala antes de usar la nueva.',
  );
});

test('R1-A4 (B10 · G7) · el alta por tipo de cuenta única y el par MP registran auditoría con acción crear_cuenta y detalle completo, con controles negativos', async () => {
  const { persona, sujeto, libro } = await libroNuevo();

  const comprobarAuditoriaUnica = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [fila] = await enSql(tx, 'crear_cuenta', {
      libro_id: libro,
      tipo_cuenta: 'cc_clientes',
      nombre: 'Cliente Auditoría Inventado',
    });
    const respuesta = fila.respuesta as { id: string; codigo: string; nombre: string; moneda: string; tipo_cuenta: string };

    const filas = await tx<{ accion: string; detalle: Record<string, unknown> }[]>`
      select accion, detalle from public.auditoria
      where sujeto_id = ${sujeto}
        and accion = 'crear_cuenta'
        and detalle->>'cuenta_id' = ${respuesta.id}`;
    expect(filas, 'el alta por tipo de cuenta única debe registrar una fila en auditoría').toHaveLength(1);
    expect(filas[0].detalle).toMatchObject({
      libro_id: libro,
      cuenta_id: respuesta.id,
      codigo: respuesta.codigo,
      nombre: 'Cliente Auditoría Inventado',
      moneda: 'ARS',
      tipo_cuenta: 'cc_clientes',
    });
  };

  const comprobarAuditoriaParMp = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [fila] = await enSql(tx, 'crear_cuenta', {
      libro_id: libro,
      tipo_cuenta: 'billetera_mp',
      nombre: 'MP Auditoría Inventada',
      cobra_qr_point: true,
    });
    const respuesta = fila.respuesta as {
      cuenta_disponible: { id: string; codigo: string; nombre: string };
      cuenta_acreditar: { id: string; codigo: string; nombre: string };
      billetera_mp: { id: string };
    };

    const filas = await tx<{ accion: string; detalle: Record<string, unknown> }[]>`
      select accion, detalle from public.auditoria
      where sujeto_id = ${sujeto}
        and accion = 'crear_cuenta'
        and detalle->>'billetera_id' = ${respuesta.billetera_mp.id}`;
    expect(filas, 'el alta del par MP debe registrar una fila en auditoría').toHaveLength(1);
    expect(filas[0].detalle).toMatchObject({
      libro_id: libro,
      tipo_cuenta: 'billetera_mp',
      par_mp: true,
      cuenta_disponible_id: respuesta.cuenta_disponible.id,
      codigo_disponible: respuesta.cuenta_disponible.codigo,
      nombre_disponible: respuesta.cuenta_disponible.nombre,
      cuenta_acreditar_id: respuesta.cuenta_acreditar.id,
      codigo_acreditar: respuesta.cuenta_acreditar.codigo,
      nombre_acreditar: respuesta.cuenta_acreditar.nombre,
      billetera_id: respuesta.billetera_mp.id,
      moneda: 'ARS',
    });
  };

  await enTransaccionDePrueba(comprobarAuditoriaUnica);
  await enTransaccionDePrueba(comprobarAuditoriaParMp);

  // Control negativo 1 (cuenta única): si se anula el auditar del camino de cuenta única, la prueba da rojo.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta_por_tipo(uuid,text,text,text,boolean)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', v_id,`,
      `  perform num_nonnulls(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', v_id,`);
    await expect(comprobarAuditoriaUnica(tx)).rejects.toMatchObject(enRojo);
  });

  // Control negativo 2 (par MP): si se anula el auditar del par MP, la prueba da rojo.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta_por_tipo(uuid,text,text,text,boolean)',
      `    perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
      'libro_id', p_libro, 'tipo_cuenta', v_tipo.codigo, 'par_mp', true,`,
      `    perform num_nonnulls(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
      'libro_id', p_libro, 'tipo_cuenta', v_tipo.codigo, 'par_mp', true,`);
    await expect(comprobarAuditoriaParMp(tx)).rejects.toMatchObject(enRojo);
  });
});

test('R1-A5 (#105) · alta de cuenta tipo banco bajo 1.1.01.03, auditoría (G7), RLS/permisos (G5) y controles negativos', async () => {
  const { persona, sujeto, libro } = await libroNuevo();
  const otro = await entrar(`banco-otro-${randomUUID()}@example.com`, true);
  const correoContador = `banco-contador-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(persona.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujeto)), 201);
  const contador = await entrar(correoContador, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  await conEstado(cambiarPermisos(solicitud(persona.token, `/sujetos/${sujeto}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: ['ver', 'confirmar_propuestas'],
  }), contexto(sujeto)), 200);
  const { token: tokenMcp } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Banco Inventado', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);

  // Alta por API en ARS bajo 1.1.01.03 + idempotencia (G4).
  const clave = randomUUID();
  const bancoArs = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'bancos', nombre: 'Banco Norte Inventado',
  }, clave), 201);
  expect(bancoArs).toMatchObject({
    codigo: '1.1.01.03.50', nombre: 'Banco Norte Inventado', moneda: 'ARS', tipo_cuenta: 'bancos',
  });
  const repetida = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'bancos', nombre: 'Banco Norte Inventado',
  }, clave), 201);
  expect(repetida.id).toBe(bancoArs.id);

  // Alta en USD también permitida bajo 1.1.01.03.
  const bancoUsd = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'bancos', nombre: 'Banco Sur USD Inventado', moneda: 'USD',
  }), 201);
  expect(bancoUsd).toMatchObject({
    codigo: '1.1.01.03.51', nombre: 'Banco Sur USD Inventado', moneda: 'USD', tipo_cuenta: 'bancos',
  });

  // No admite par MP ni puede configurarse como cuenta disponible de billeteras_mp.
  await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'bancos', nombre: 'Banco Con QR Rechazado', cobra_qr_point: true,
  }), 400);
  const pasarela = await conEstado(altaPorTipo(persona, libro, {
    tipo_cuenta: 'pasarela_cobro', nombre: 'Pasarela Para Test Banco',
  }), 201);
  await conEstado(billetera(persona, libro, {
    nombre: 'Billetera Con Banco', cuenta_acreditar_id: pasarela.id, cuenta_disponible_id: bancoArs.id,
  }), 400);

  // G5 / G7: contador, IA por MCP y usuario ajeno no pueden dar de alta cuentas banco.
  await conEstado(altaPorTipo(contador, libro, {
    tipo_cuenta: 'bancos', nombre: 'Banco Por Contador',
  }), 403);
  await conEstado(altaPorTipo(otro, libro, {
    tipo_cuenta: 'bancos', nombre: 'Banco Ajeno',
  }), 404);
  const porMcp = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${tokenMcp}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'crear_cuenta',
        arguments: {
          sujeto_id: sujeto,
          datos: { libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Por IA' },
          clave_idempotencia: randomUUID(),
        },
      },
    }),
  }));
  expect((await porMcp.json()).result?.structuredContent).toMatchObject({ estado: 403 });

  // Comprobación SQL de auditoría (G7), rubro (1.1.01.03) y permisos (G5) con controles negativos.
  const comprobarAltaBanco = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [fila] = await enSql(tx, 'crear_cuenta', {
      libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Control Inventado',
    });
    const creada = fila.respuesta as { id: string; codigo: string; nombre: string; moneda: string; tipo_cuenta: string };
    expect(creada.codigo.startsWith('1.1.01.03.5'), 'queda bajo 1.1.01.03').toBe(true);
    expect(creada.tipo_cuenta).toBe('bancos');

    const filasAuditoria = await tx<{ accion: string; detalle: Record<string, unknown> }[]>`
      select accion, detalle from public.auditoria
      where sujeto_id = ${sujeto}
        and accion = 'crear_cuenta'
        and detalle->>'cuenta_id' = ${creada.id}`;
    expect(filasAuditoria, 'el alta de banco debe registrar auditoría').toHaveLength(1);
    expect(filasAuditoria[0].detalle).toMatchObject({
      libro_id: libro,
      cuenta_id: creada.id,
      codigo: creada.codigo,
      nombre: 'Banco Control Inventado',
      moneda: 'ARS',
      tipo_cuenta: 'bancos',
    });
  };
  await enTransaccionDePrueba(comprobarAltaBanco);

  // Control negativo 1 (auditoría G7): quitar auditar en crear_cuenta_por_tipo da rojo.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta_por_tipo(uuid,text,text,text,boolean)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', v_id,`,
      `  perform num_nonnulls(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', v_id,`);
    await expect(comprobarAltaBanco(tx)).rejects.toMatchObject(enRojo);
  });

  // Control negativo 2 (rubro 1.1.01.03): insertar tipo_cuenta = 'bancos' bajo 1.1.01.06 se rechaza; sin la guarda, da rojo.
  const comprobarRubroBanco = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
      select ${libro}, id, '1.1.01.06.88', 'Banco Rubro Erróneo', 'activo', 'deudora', 'ARS', 'bancos'
      from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.06'`), 'banco fuera de 1.1.01.03')
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_tipo_en_su_rubro' });
  };
  await enTransaccionDePrueba(comprobarRubroBanco);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.clasificar_cuenta_nueva()',
      'if new.padre_id is null or not finperz_privado.pertenece_a_rubro(new.padre_id, new.libro_id, v_tipo.rubro_rol) then',
      'if false then');
    await expect(comprobarRubroBanco(tx)).rejects.toMatchObject(enRojo);
  });

  // Control negativo 3 (G5, solo dueño): contador en SQL recibe insufficient_privilege; sin la guarda es_dueno, da rojo.
  const comprobarSoloDueno = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta', {
      libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Contador SQL',
    })), 'contador no puede crear banco').rejects.toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(comprobarSoloDueno);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta_por_tipo(uuid,text,text,text,boolean)',
      'if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;',
      'if false then raise insufficient_privilege; end if;');
    await expect(comprobarSoloDueno(tx)).rejects.toMatchObject(enRojo);
  });

  expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });
});
