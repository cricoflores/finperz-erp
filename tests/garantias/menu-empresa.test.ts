// M3 (#244): «Personalizar menú» — tabla menu_empresa, comando solo dueño, consulta agregada,
// listarLibrosVisibles sin N+1, RLS y controles negativos. Datos 100% inventados.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { GET as consultarMenuApi, PUT as guardarMenuApi } from '../../apps/web/app/api/v1/libros/[id]/menu/route';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { GET as listarCuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as crearSujetoApi } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as detalleSujetoApi } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import {
  consultarMenuEmpresa, consultarResultadoMes, crearCredencialAsistente, ejecutarComando,
  guardarMenuEmpresa, ITEMS_MENU_OCULTABLES, listarLibrosVisibles, UsuarioAutenticado,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor,
  solicitud, type Sesion,
} from './entorno';
import { conPostgres } from '../../packages/db/test/postgres';

let dueno: Sesion;
let contador: Sesion;
let lectura: Sesion;
let tercero: Sesion;
let actorDueno: UsuarioAutenticado;
let actorContador: UsuarioAutenticado;
let actorLectura: UsuarioAutenticado;
let actorTercero: UsuarioAutenticado;
let sujetoCafe: string;
let libroCafe: string;
let libroOtro: string;
let sujetoOtro: string;
let tokenMcp: string;
let cajaId: string;
let bancoId: string;
let ventasId: string;
let estadoInicial: Awaited<ReturnType<typeof consultarMenuEmpresa>>;

const hex = () => randomUUID().replaceAll('-', '').repeat(2);

async function llamarMcp(token: string, nombre: string, args: Record<string, unknown>) {
  const req = new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: nombre, arguments: args } }),
  });
  const res = await mcp(req);
  expect(res.status).toBe(200);
  const cuerpo = await res.json();
  return cuerpo.result as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: { type: string; text: string }[];
  };
}

async function crearActor(sesion: Sesion): Promise<UsuarioAutenticado> {
  return UsuarioAutenticado.desdeToken(sesion.token, 'app');
}

describe('M3 (#244) · base, permisos y API de Personalizar menú', () => {
  beforeAll(async () => {
    await prepararMotor();
    dueno = await entrar(`menu-dueno-${randomUUID()}@example.com`, true);
    contador = await entrar(`menu-contador-${randomUUID()}@example.com`, true);
    lectura = await entrar(`menu-lectura-${randomUUID()}@example.com`, true);
    tercero = await entrar(`menu-tercero-${randomUUID()}@example.com`, true);

    ({ id: sujetoCafe } = await conEstado(crearSujetoApi(solicitud(dueno.token, '/sujetos', 'POST', {
      nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786',
      condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
    })), 201));
    const detalle = await conEstado(
      detalleSujetoApi(solicitud(dueno.token, `/sujetos/${sujetoCafe}`), contexto(sujetoCafe)), 200,
    );
    libroCafe = detalle.libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id;
    await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libroCafe}/cuentas`, 'POST'), contexto(libroCafe)), 201);

    ({ id: sujetoOtro } = await conEstado(crearSujetoApi(solicitud(tercero.token, '/sujetos', 'POST', {
      nombre: 'Otro Negocio de Prueba', tipo: 'persona_humana', cuit: '20111111112',
      condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
    })), 201));
    const detalleOtro = await conEstado(
      detalleSujetoApi(solicitud(tercero.token, `/sujetos/${sujetoOtro}`), contexto(sujetoOtro)), 200,
    );
    libroOtro = detalleOtro.libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id;
    await conEstado(cargarPlan(solicitud(tercero.token, `/libros/${libroOtro}/cuentas`, 'POST'), contexto(libroOtro)), 201);

    await conPostgres(async (bd) => {
      await bd`insert into public.usuarios (id) values (${contador.id}), (${lectura.id}) on conflict do nothing`;
      await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
        values (${sujetoCafe}, ${contador.id}, 'profesional', array['ver', 'confirmar_propuestas', 'aprobar_cierre'], 'contador')`;
      await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
        values (${sujetoCafe}, ${lectura.id}, 'lectura', array['ver'])`;
    });

    actorDueno = await crearActor(dueno);
    actorContador = await crearActor(contador);
    actorLectura = await crearActor(lectura);
    actorTercero = await crearActor(tercero);

    const cred = await crearCredencialAsistente(actorDueno, randomUUID(), {
      sujeto_id: sujetoCafe, nombre: 'Asistente Mensual', dias: 7, segundo_factor: dueno.segundoFactor(),
    });
    if (!('token' in cred)) throw new Error('Se esperaba el token de la credencial MCP.');
    tokenMcp = cred.token;

    const cuentas = await conEstado(listarCuentas(solicitud(dueno.token, `/libros/${libroCafe}/cuentas`), contexto(libroCafe)), 200);
    cajaId = cuentas.find((c: { codigo: string }) => c.codigo === '1.1.01.01').id;
    ventasId = cuentas.find((c: { codigo: string }) => c.codigo === '4.1.01').id;
    const banco = await ejecutarComando(actorDueno, 'crear_cuenta', randomUUID(), {
      libro_id: libroCafe, tipo_cuenta: 'bancos', nombre: 'Banco Inventado de Prueba', moneda: 'ARS',
    }) as { id: string };
    bancoId = banco.id;

    // Movimientos, arqueo e importaciones inventadas para consultarMenuEmpresa.
    await ejecutarComando(actorDueno, 'registrar_asiento', randomUUID(), {
      libro_id: libroCafe, fecha: '2026-11-02', tipo: 'manual', motivo: 'Aporte inventado',
      renglones: [{ cuenta_id: cajaId, debe: '120000' }, { cuenta_id: ventasId, haber: '120000' }],
    });
    await ejecutarComando(actorDueno, 'registrar_asiento', randomUUID(), {
      libro_id: libroCafe, fecha: '2026-11-03', tipo: 'manual', motivo: 'Cobro inventado',
      renglones: [{ cuenta_id: bancoId, debe: '50000' }, { cuenta_id: ventasId, haber: '50000' }],
    });
    await conPostgres(async (bd) => {
      await bd.begin(async (tx) => {
        await tx`insert into public.arqueos_caja (libro_id, fecha, saldo_libro_centavos, saldo_contado_centavos,
          diferencia_centavos, registrado_por) values (${libroCafe}, '2026-11-02', 0, 0, 0, ${dueno.id})`;
        const [impFudo] = await tx<{ id: string }[]>`
          insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas,
            importado_por, actor_tipo, canal)
          values (${libroCafe}, 'fudo_gastos', ${hex()}, 'gastos-fudo.xlsx', ${cajaId}, 1, ${dueno.id}, 'persona', 'app')
          returning id`;
        await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id)
          values (${libroCafe}, ${impFudo.id}, 2, '2026-11-04', 'Gasto Fudo inventado', 'salida', 100,
            ${cajaId}, ${ventasId})`;
        const [impPlanilla] = await tx<{ id: string }[]>`
          insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas,
            importado_por, actor_tipo, canal)
          values (${libroCafe}, 'planilla_generica', ${hex()}, 'planilla.xlsx', null, 1, ${dueno.id}, 'persona', 'app')
          returning id`;
        await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id, huella_fila)
          values (${libroCafe}, ${impPlanilla.id}, 2, '2026-11-05', 'Movimiento de planilla inventado', 'entrada', 200,
            ${cajaId}, ${ventasId}, ${hex()})`;
      });
    });
    estadoInicial = await consultarMenuEmpresa(actorDueno, libroCafe);
  }, 60_000);

  afterAll(liberarMotor);

  test('comando: solo dueño, idempotente, auditado y con catálogo/CHECK', async () => {
    const clave = randomUUID();
    const guardar = (token: string, items: unknown, k = randomUUID()) => guardarMenuApi(
      solicitud(token, `/libros/${libroCafe}/menu`, 'PUT', { items_ocultos: items }, k), contexto(libroCafe),
    );
    const primero = await conEstado(guardar(dueno.token, ['cheques-terceros', 'ia'], clave), 200);
    expect(primero).toEqual({ libro_id: libroCafe, items_ocultos: ['cheques-terceros', 'ia'] });
    expect(await conEstado(guardar(dueno.token, ['cheques-terceros', 'ia'], clave), 200)).toEqual(primero);
    await conEstado(guardar(dueno.token, ['ia'], clave), 409);

    // Contador con todos los permisos, lectura e IA: 403. Tercero: 404.
    await conEstado(guardar(contador.token, ['ia']), 403);
    await conEstado(guardar(lectura.token, ['ia']), 403);
    const mcpGuardar = await llamarMcp(tokenMcp, 'guardar_menu_empresa', {
      sujeto_id: sujetoCafe, clave_idempotencia: randomUUID(), datos: { libro_id: libroCafe, items_ocultos: ['ia'] },
    });
    expect(mcpGuardar.isError).toBe(true);
    expect(mcpGuardar.structuredContent?.estado).toBe(403);
    await conEstado(guardar(tercero.token, ['ia']), 404);

    for (const protegido of ['inicio', 'bandeja', 'cierre', 'medios-pago', 'plan-cuentas', 'sucursales-turnos', 'personalizar-menu']) {
      const r = await conEstado(guardar(dueno.token, [protegido]), 400);
      expect(r.error, protegido).toContain('no se puede ocultar');
    }
    for (const invalido of [['no-existe'], ['ia', 'ia'], [''], [null]]) {
      const r = await conEstado(guardar(dueno.token, invalido), 400);
      expect(JSON.stringify(r)).not.toContain('500');
    }

    await conPostgres(async (bd) => {
      const [fila] = await bd`select items_ocultos, actualizado_por from public.menu_empresa where libro_id = ${libroCafe}`;
      expect(fila).toEqual({ items_ocultos: ['cheques-terceros', 'ia'], actualizado_por: dueno.id });
      const auditoria = await bd`select actor_id, accion, detalle from public.auditoria
        where sujeto_id = ${sujetoCafe} and accion = 'guardar_menu_empresa' order by id`;
      expect(auditoria[0].detalle).toMatchObject({ libro_id: libroCafe, items_antes: [], items_ocultos: ['cheques-terceros', 'ia'] });

      // CHECK de la base: nulos, repetidos y claves fuera del catálogo.
      for (const invalidos of [
        [null], ['ia', 'ia'], ['inicio'], ['fuera-del-catalogo'],
      ]) {
        await expect(bd`insert into public.menu_empresa (libro_id, items_ocultos, actualizado_por)
          values (${libroOtro}, ${invalidos as unknown as string[]}, ${dueno.id})`)
          .rejects.toMatchObject({ code: '23514', constraint_name: 'menu_empresa_items_validos' });
      }
    });

    // Cambio posterior deja antes/después en auditoría; el reintento con la clave vieja no duplica.
    const clave2 = randomUUID();
    await conEstado(guardar(dueno.token, ['resultado', 'cajas'], clave2), 200);
    await conPostgres(async (bd) => {
      const filas = await bd`select detalle from public.auditoria
        where sujeto_id = ${sujetoCafe} and accion = 'guardar_menu_empresa' order by id`;
      expect(filas.at(-1)?.detalle).toMatchObject({
        items_antes: ['cheques-terceros', 'ia'], items_ocultos: ['resultado', 'cajas'],
      });
    });
  });

  test('catálogo SQL y motor tienen exactamente los mismos ítems ocultables', async () => {
    const [fila] = await conPostgres((bd) => bd<{ catalogo: string[] }[]>`
      select finperz_privado.catalogo_menu_ocultable() as catalogo`);
    expect([...fila.catalogo].sort()).toEqual([...ITEMS_MENU_OCULTABLES].sort());
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
      await expect(tx`select finperz_privado.catalogo_menu_ocultable()`).rejects.toMatchObject({ code: '42501' });
    });
  });

  test('consulta agregada: por ítem saldo bigint, movimientos y datos; mismo resultado en app, REST y MCP', async () => {
    expect(Object.keys(estadoInicial.uso_por_item).sort()).toEqual([...ITEMS_MENU_OCULTABLES].sort());
    expect(estadoInicial.uso_por_item.cajas).toEqual({
      saldo_centavos: '120000', cantidad_movimientos: 1, tiene_datos: true,
    });
    expect(estadoInicial.uso_por_item.bancos).toEqual({
      saldo_centavos: '50000', cantidad_movimientos: 1, tiene_datos: true,
    });
    expect(estadoInicial.uso_por_item.resultado).toEqual({
      saldo_centavos: '0', cantidad_movimientos: 2, tiene_datos: true,
    });
    expect(estadoInicial.uso_por_item.diario.cantidad_movimientos).toBe(2);
    expect(estadoInicial.uso_por_item.mayor.tiene_datos).toBe(true);
    expect(estadoInicial.uso_por_item.arqueo).toMatchObject({ cantidad_movimientos: 1, tiene_datos: true });
    expect(estadoInicial.uso_por_item.fudo).toMatchObject({ cantidad_movimientos: 1, tiene_datos: true });
    expect(estadoInicial.uso_por_item['importar-planilla']).toMatchObject({ cantidad_movimientos: 1, tiene_datos: true });
    expect(estadoInicial.uso_por_item.pos).toEqual({
      saldo_centavos: '0', cantidad_movimientos: 0, tiene_datos: false,
    });

    const porMotor = await consultarMenuEmpresa(actorDueno, libroCafe);
    const porApi = await conEstado(consultarMenuApi(
      solicitud(dueno.token, `/libros/${libroCafe}/menu`), contexto(libroCafe),
    ), 200);
    const porMcp = await llamarMcp(tokenMcp, 'consultar_menu_empresa', {
      sujeto_id: sujetoCafe, datos: { libro_id: libroCafe },
    });
    expect(porApi).toEqual(porMotor);
    expect(porMcp.isError).not.toBe(true);
    expect(porMcp.structuredContent).toEqual(porMotor);
    expect(porMotor.uso_por_item.cajas.tiene_datos).toBe(true);
  });

  test('listarLibrosVisibles trae itemsOcultos por libro y los ve todo miembro que ve el libro', async () => {
    const clave = randomUUID();
    await conEstado(guardarMenuApi(solicitud(dueno.token, `/libros/${libroCafe}/menu`, 'PUT', {
      items_ocultos: ['cheques-terceros', 'ia'],
    }, clave), contexto(libroCafe)), 200);
    const delDueno = await listarLibrosVisibles(actorDueno);
    expect(delDueno.find((l) => l.libroId === libroCafe)?.itemsOcultos).toEqual(['cheques-terceros', 'ia']);
    expect(delDueno.find((l) => l.libroId === libroOtro)).toBeUndefined();
    expect((await listarLibrosVisibles(actorContador)).find((l) => l.libroId === libroCafe)?.itemsOcultos)
      .toEqual(['cheques-terceros', 'ia']);
    expect((await listarLibrosVisibles(actorLectura)).find((l) => l.libroId === libroCafe)?.itemsOcultos)
      .toEqual(['cheques-terceros', 'ia']);
    expect((await listarLibrosVisibles(actorTercero)).find((l) => l.libroId === libroCafe)).toBeUndefined();

    // Otro libro oculta otra cosa y no pisa al primero.
    const claveOtro = randomUUID();
    await conEstado(guardarMenuApi(solicitud(tercero.token, `/libros/${libroOtro}/menu`, 'PUT', {
      items_ocultos: ['agentes'],
    }, claveOtro), contexto(libroOtro)), 200);
    expect((await listarLibrosVisibles(actorDueno)).find((l) => l.libroId === libroCafe)?.itemsOcultos)
      .toEqual(['cheques-terceros', 'ia']);
    expect((await listarLibrosVisibles(actorTercero)).find((l) => l.libroId === libroOtro)?.itemsOcultos)
      .toEqual(['agentes']);
  });

  test('ocultar no borra ni cambia números, permisos ni la lectura de los datos', async () => {
    await conEstado(guardarMenuApi(solicitud(dueno.token, `/libros/${libroCafe}/menu`, 'PUT', {
      items_ocultos: ['resultado', 'cajas', 'diario', 'fudo'],
    }), contexto(libroCafe)), 200);
    const resultado = await consultarResultadoMes(actorDueno, libroCafe, '2026-11');
    expect(resultado.total_ingresos_centavos).toBe('170000');
    expect(resultado.total_egresos_centavos).toBe('0');
    const trasOcultar = await consultarMenuEmpresa(actorDueno, libroCafe);
    expect(trasOcultar.items_ocultos).toEqual(['resultado', 'cajas', 'diario', 'fudo']);
    expect(trasOcultar.uso_por_item).toEqual(estadoInicial.uso_por_item);
    await comPostgresCounts(sujetoCafe, libroCafe);
  });

  test('RLS: todo miembro lee lo oculto; tercero no ve nada; controles negativos de RLS, TRUNCATE y dueño', async () => {
    await conEstado(guardarMenuApi(solicitud(dueno.token, `/libros/${libroCafe}/menu`, 'PUT', {
      items_ocultos: ['cheques-terceros'],
    }), contexto(libroCafe)), 200);
    for (const sesion of [contador, lectura]) {
      await enTransaccionDePrueba(async (tx) => {
        await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
        const filas = await tx`select items_ocultos from public.menu_empresa where libro_id = ${libroCafe}`;
        expect(filas).toEqual([{ items_ocultos: ['cheques-terceros'] }]);
      });
    }
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
      expect(await tx`select libro_id from public.menu_empresa where libro_id = ${libroCafe}`).toHaveLength(0);
      await expect(tx`insert into public.menu_empresa (libro_id, items_ocultos, actualizado_por)
        values (${libroOtro}, array['ia'], ${tercero.id})`).rejects.toMatchObject({ code: '42501' });
    });

    // Control negativo RLS: al apagarla, el tercero SÍ vería la fila ajena.
    await enTransaccionDePrueba(async (tx) => {
      await tx`alter table public.menu_empresa disable row level security`;
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
      const filasSinRls = await tx`select libro_id from public.menu_empresa where libro_id = ${libroCafe}`;
      expect(filasSinRls).toHaveLength(1);
    });

    // Control negativo TRUNCATE.
    await enTransaccionDePrueba(async (tx) => {
      await tx`savepoint antes_truncate`;
      await expect(tx`truncate table public.menu_empresa`).rejects.toThrow();
      await tx`rollback to savepoint antes_truncate`;
      await tx`drop trigger menu_empresa_inmutables_truncate on public.menu_empresa`;
      await expect(tx`truncate table public.menu_empresa`).resolves.toBeDefined();
    });

    // Control negativo dueño: contador rechazado; sacando el chequeo de rol, el comando lo deja guardar.
    await expect(guardarMenuEmpresa(actorContador, randomUUID(), {
      libro_id: libroCafe, items_ocultos: ['ia'],
    })).rejects.toMatchObject({ codigo: 'prohibido' });
    await enTransaccionDePrueba(async (tx) => {
      const [fila] = await tx<{ def: string }[]>`
        select pg_get_functiondef('finperz_privado.guardar_menu_empresa(uuid,jsonb)'::regprocedure) as def`;
      const sinChequeo = fila.def.replace("m.rol = 'dueño'", 'true');
      expect(sinChequeo).not.toBe(fila.def);
      await tx.unsafe(sinChequeo);
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'api' });
      const respuesta = await tx`select * from public.ejecutar_comando(
        ${randomUUID()}::uuid, 'guardar_menu_empresa',
        ${JSON.stringify({ libro_id: libroCafe, items_ocultos: ['ia'] })}::text::jsonb)`;
      expect(respuesta).toHaveLength(1);
    });
  });

  test('dos guardados simultáneos dejan items_antes exacto en la auditoría', async () => {
    await conEstado(guardarMenuApi(solicitud(dueno.token, `/libros/${libroCafe}/menu`, 'PUT', {
      items_ocultos: ['pos'],
    }), contexto(libroCafe)), 200);

    let primeraLista!: () => void;
    const esperarPrimeraLista = new Promise<void>((r) => { primeraLista = r; });
    let soltarPrimera!: () => void;
    const esperarSoltarPrimera = new Promise<void>((r) => { soltarPrimera = r; });
    let segundaTermino = false;

    await conPostgres((bd1) => conPostgres(async (bd2) => {
      const txA = bd1.begin(async (tx1) => {
        await comoUsuarioSQL(tx1, dueno.id, { actor_tipo: 'persona', canal: 'app' });
        await tx1`select respuesta from public.ejecutar_comando(
          ${randomUUID()}::uuid, 'guardar_menu_empresa',
          ${JSON.stringify({ libro_id: libroCafe, items_ocultos: ['bancos'] })}::text::jsonb)`;
        primeraLista();
        await esperarSoltarPrimera;
      });

      await esperarPrimeraLista;

      const txB = bd2.begin(async (tx2) => {
        await comoUsuarioSQL(tx2, dueno.id, { actor_tipo: 'persona', canal: 'app' });
        await tx2`select respuesta from public.ejecutar_comando(
          ${randomUUID()}::uuid, 'guardar_menu_empresa',
          ${JSON.stringify({ libro_id: libroCafe, items_ocultos: ['compras'] })}::text::jsonb)`;
        segundaTermino = true;
      });

      try {
        await new Promise((r) => setTimeout(r, 150));
        expect(segundaTermino).toBe(false);
      } finally {
        soltarPrimera();
      }
      await Promise.all([txA, txB]);
    }));

    await conPostgres(async (bd) => {
      const [fila] = await bd`select items_ocultos from public.menu_empresa where libro_id = ${libroCafe}`;
      expect(fila).toEqual({ items_ocultos: ['compras'] });
      const [ultima] = await bd`select detalle from public.auditoria
        where sujeto_id = ${sujetoCafe} and accion = 'guardar_menu_empresa'
        order by id desc limit 1`;
      expect(ultima.detalle).toMatchObject({
        libro_id: libroCafe, items_antes: ['bancos'], items_ocultos: ['compras'],
      });
    });
  });
});

async function comPostgresCounts(sujeto: string, libro: string) {
  await conPostgres(async (bd) => {
    expect(await bd`select count(*)::int as c from public.asientos where libro_id = ${libro}`).toEqual([{ c: 2 }]);
    expect(await bd`select count(*)::int as c from public.renglones r join public.asientos a on a.id = r.asiento_id
      where a.libro_id = ${libro}`).toEqual([{ c: 4 }]);
    expect(await bd`select count(*)::int as c from public.propuestas where libro_id = ${libro}`).toEqual([{ c: 2 }]);
    expect(await bd`select count(*)::int as c from public.membresias where sujeto_id = ${sujeto}`).toEqual([{ c: 3 }]);
  });
}
