import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { GET as asientos, POST as asentar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as cuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as costear } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo-costos/route';
import { POST as importar } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo-productos/route';
import { GET as cierre } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { GET as catalogo, POST as producto } from '../../apps/web/app/api/v1/libros/[id]/productos/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src';
import { fudoCostosEjemplo } from '../../fixtures/fudo-costos-ejemplo';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';

import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud,
  type Sesion } from './entorno';

let persona: Sesion;
let tercero: Sesion;
let sujeto: string;
let libro: string;
let otroLibro: string;
let tokenMcp: string;
let idMcp: string;
let cafe: string;
let medialuna: string;
let desayuno: string;
let archivoProductos: string;

const fechaVenta = '2026-11-10';
const instante = '10/11/2026 09:30:00';

function adicion(venta: string, nombre: string, cantidad: number | string, base: number | null,
  { cancelada = 'No', costoMods = 0, total = base ?? 0 } = {}) {
  return [venta, instante, nombre, 'Ejemplo', cantidad, 7000, base, costoMods, total, '', '', cancelada];
}

function modificador(venta: string, padre: string, nombre: string, cantidad: number, costo: number | null, cancelada = 'No') {
  return [venta, instante, 'adicion-1', padre, 'Componentes de ejemplo', nombre, cantidad, 0, costo, '', '', '', cancelada];
}

async function archivo(contenido: Parameters<typeof fudoCostosEjemplo>[0]) {
  return Buffer.from(await fudoCostosEjemplo(contenido)).toString('base64');
}

function cmd(comando: string, datos: object, id = libro, sesion = persona, clave = randomUUID()) {
  return producto(solicitud(sesion.token, '/productos', 'POST', { comando, ...datos }, clave), contexto(id));
}

function fijar(producto_id: string, costo_centavos: string, vigente_desde = '2026-11-01') {
  return conEstado(cmd('fijar_costo', { producto_id, costo_centavos, vigente_desde }), 200);
}

function asignar(nombre: string, producto_id: string) {
  return conEstado(cmd('asignar_equivalencia', { nombre, producto_id }), 200);
}

async function valorar(venta_id: string, contenido: Parameters<typeof fudoCostosEjemplo>[0], id = libro, sesion = persona) {
  return costear(solicitud(sesion.token, '/fudo-costos', 'POST', {
    fecha: fechaVenta, venta_id, contenido_base64: await archivo(contenido),
  }), contexto(id));
}

function pendientes(id = libro) {
  return bandeja(solicitud(persona.token, '/propuestas?tipo=costos_fudo'), contexto(id));
}

function controlDelMes() {
  return conEstado(cierre(solicitud(persona.token, '/pendientes'), {
    params: Promise.resolve({ id: libro, mes: '2026-11' }),
  }), 200);
}

async function porMcp(nombre: string, datos: object, clave = randomUUID()) {
  const res = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${tokenMcp}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: nombre, arguments: { sujeto_id: sujeto, datos, clave_idempotencia: clave },
    } }),
  }));
  const cuerpo = await res.json();
  expect(res.status).toBe(200);
  expect(cuerpo.result?.structuredContent).toBeDefined();
  return cuerpo.result.structuredContent;
}

async function alta(sesion: Sesion, nombre: string) {
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'api');
  await ejecutarComando(actor, 'responder_vos', randomUUID(), { nombre: 'Titular de prueba' });
  await ejecutarComando(actor, 'responder_finanzas', randomUUID(), {
    lleva_finanzas_personales: false, uso_mixto: [],
  });
  const negocio = await ejecutarComando(actor, 'responder_negocio', randomUUID(), {
    nombre, lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await ejecutarComando(actor, 'fijar_fecha_arranque', randomUUID(), {
    libro_id: negocio.libro_id, fecha_arranque: '2026-10-01',
  });
  return { id: String(negocio.sujeto_id), libro: String(negocio.libro_id) };
}

beforeAll(async () => {
  await prepararMotor();
  persona = await entrar(`bp-${randomUUID()}@example.com`, true);
  tercero = await entrar(`bp-${randomUUID()}@example.com`, true);
  ({ id: sujeto, libro } = await alta(persona, 'Café Ejemplo'));
  ({ libro: otroLibro } = await alta(tercero, 'Otro Negocio de Prueba'));
  ({ token: tokenMcp, id: idMcp } = await conEstado(credencial(solicitud(persona.token, '/credenciales', 'POST', {
    nombre: 'Asistente inventado', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201));

  archivoProductos = await archivo({ productos: [
    ['001', 'Bebidas', 'Calientes', 'Café', 'No'],
    ['002', 'Comidas', 'Panadería', 'Medialuna', 'No'],
    ['003', 'Comidas', 'Promos', 'Desayuno', 'Sí'],
  ] });
  const inicial = await conEstado(importar(solicitud(persona.token, '/fudo-productos', 'POST', {
    contenido_base64: archivoProductos,
  }), contexto(libro)), 201);
  expect(inicial).toMatchObject({ creados: 3, repetidos: 0 });
  const { productos } = await conEstado(catalogo(solicitud(persona.token, '/productos'), contexto(libro)), 200);
  cafe = productos.find((p: { codigo_fudo: string }) => p.codigo_fudo === '001').id;
  medialuna = productos.find((p: { codigo_fudo: string }) => p.codigo_fudo === '002').id;
  desayuno = productos.find((p: { codigo_fudo: string }) => p.codigo_fudo === '003').id;
  await asignar('Café', cafe);
  await asignar('Medialuna', medialuna);
  await asignar('Desayuno', desayuno);
  await fijar(cafe, '80000');
  await fijar(medialuna, '30000');
}, 60_000);

afterAll(liberarMotor);

test('importa Productos por código, propone el combo y rechaza el mismo nombre normalizado', async () => {
  const pedido = { contenido_base64: archivoProductos };
  const subir = (clave: string) => importar(solicitud(persona.token, '/fudo-productos', 'POST', pedido, clave), contexto(libro));
  const clave = randomUUID();
  expect(await conEstado(subir(clave), 201)).toEqual({ creados: 0, repetidos: 3 });
  expect(await conEstado(subir(clave), 201)).toEqual({ creados: 0, repetidos: 3 });
  const { productos } = await conEstado(catalogo(solicitud(persona.token, '/productos'), contexto(libro)), 200);
  expect(productos).toHaveLength(3);
  expect(productos).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: cafe, codigo_fudo: '001', nombre: 'Café', categoria: 'Bebidas',
      subcategoria: 'Calientes', tipo: 'producto', unidad: 'unidad', activo: true }),
    expect.objectContaining({ id: desayuno, sugiere_combo_fudo: true, costo_de_componentes: false }),
  ]));
  await conEstado(cmd('crear_producto', { nombre: '  CAFE  ' }), 409);
  await conEstado(cmd('crear_producto', { nombre: 'CAFÉ' }, otroLibro, tercero), 200);
  const conflictivo = await archivo({ productos: [
    ['004', 'Ejemplo', 'Pruebas', 'Tostado'], ['005', 'Ejemplo', 'Pruebas', 'CAFÉ'],
  ] });
  await conEstado(importar(solicitud(persona.token, '/fudo-productos', 'POST', {
    contenido_base64: conflictivo,
  }), contexto(libro)), 409);
  expect((await conEstado(catalogo(solicitud(persona.token, '/productos'), contexto(libro)), 200)).productos).toHaveLength(3);
  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.operar_productos(text,uuid,jsonb)'::regprocedure) as definicion`;
    const sinDeduplicar = definicion.replace('on conflict (libro_id, codigo_fudo) do nothing', '');
    expect(sinDeduplicar).not.toBe(definicion);
    await tx.unsafe(sinDeduplicar);
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((bd) => bd`select respuesta from public.ejecutar_comando(
      ${randomUUID()}, 'importar_productos_fudo', ${bd.json({ libro_id: libro, productos: [
        { codigo_fudo: '001', nombre: 'Café con otro nombre', sugiere_combo: false },
      ] })})`)).rejects.toMatchObject({ code: '23505' });
  });
});

test('historial vigente por fecha y contabilización existente intacta, con auditoría', async () => {
  const libroCtx = contexto(libro);
  const plan = await conEstado(cuentas(solicitud(persona.token, '/cuentas'), libroCtx), 200);
  const cuenta = (codigo: string) => plan.find((c: { codigo: string }) => c.codigo === codigo).id;
  await conEstado(asentar(solicitud(persona.token, '/asientos', 'POST', {
    fecha: fechaVenta, tipo: 'manual', motivo: 'Aporte inventado independiente del canje',
    renglones: [{ cuenta_id: cuenta('1.1.01.01'), debe: '800,00' }, { cuenta_id: cuenta('3.1.01'), haber: '800,00' }],
  }), libroCtx), 201);
  const leerAsientos = () => conEstado(asientos(solicitud(persona.token, '/asientos'), libroCtx), 200);
  const antes = await leerAsientos();
  await fijar(cafe, '90000', '2026-11-15');
  await conEstado(cmd('fijar_costo', { producto_id: cafe, costo_centavos: '5', vigente_desde: '2026-11-01' }), 409);
  const venta = await conEstado(valorar('historico', { adiciones: [adicion('historico', 'Cafe', 1, 0)] }), 200);
  expect(venta).toMatchObject({ costo_centavos: '80000', estado: 'valuado', moneda: 'ARS' });
  expect(await leerAsientos()).toEqual(antes);
  await conPostgres(async (bd) => {
    expect(await bd`select accion from public.auditoria where sujeto_id = ${sujeto}
      and accion = 'fijar_costo' and detalle->>'producto_id' = ${cafe} and actor_tipo = 'persona' and canal = 'api'`).toHaveLength(2);
    await expect(bd`update public.costos_producto set costo_centavos = 0 where producto_id = ${cafe}`)
      .rejects.toMatchObject({ code: 'FZ409' });
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.costos_producto disable trigger costos_producto_inmutables`;
    expect(await tx`update public.costos_producto set costo_centavos = 0 where producto_id = ${cafe} returning producto_id`)
      .toHaveLength(2);
  });
});

test('G1 impide vaciar el historial de costos con TRUNCATE', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const costosDelCafe = () => tx`select vigente_desde from public.costos_producto where producto_id = ${cafe}`;
    expect(await costosDelCafe()).not.toHaveLength(0);
    await expect(tx.savepoint((bd) => bd`truncate table public.costos_producto`)).rejects.toMatchObject({ code: 'FZ409' });
    expect(await costosDelCafe()).not.toHaveLength(0);

    await tx`alter table public.costos_producto disable trigger costos_producto_no_vaciar`;
    await tx`truncate table public.costos_producto`;
    expect(await costosDelCafe()).toHaveLength(0);
  });
});

test('Cana y Caña son productos y equivalencias distintos, con 409 para una variante de Caña', async () => {
  const { id: cana } = await conEstado(cmd('crear_producto', { nombre: 'Cana' }), 200);
  const { id: cania } = await conEstado(cmd('crear_producto', { nombre: 'Caña' }), 200);
  await conEstado(cmd('crear_producto', { nombre: '  CÁN\u0303A  ' }), 409);
  await asignar('Cana', cana);
  await asignar('CAÑA', cania);
  await fijar(cana, '200');
  await fijar(cania, '300');
  const venta = 'nombres-con-enie';
  expect(await conEstado(valorar(venta, { adiciones: [
    adicion(venta, 'Cana', 1, 0), adicion(venta, 'CAN\u0303A', 1, 0),
  ] }), 200)).toMatchObject({ estado: 'valuado', costo_centavos: '500' });

  await conEstado(cmd('editar_producto', { producto_id: cania, costo_de_componentes: true }), 200);
  expect(await conEstado(valorar(venta, {
    adiciones: [adicion(venta, 'Cana', 1, 0), adicion(venta, 'Caña', 1, 0)],
    modificadores: [modificador(venta, 'CÁN\u0303A', 'Café', 1, 0)],
  }), 200)).toMatchObject({ estado: 'valuado', costo_centavos: '80200' });

  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('public.normalizar_nombre_producto(text)'::regprocedure) as definicion`;
    const sinEnie = definicion.replace(
      String.raw`regexp_replace(normalize(p_nombre, NFD), U&'[Nn]\0303', 'ñ', 'g')`, 'normalize(p_nombre, NFD)');
    expect(sinEnie).not.toBe(definicion);
    const normalizar = async () => (await tx`select
      public.normalizar_nombre_producto('Cana') as cana,
      public.normalizar_nombre_producto(${'CÁN\u0303A'}) as cania`)[0];
    const verificarEnie = (nombres: Awaited<ReturnType<typeof normalizar>>) =>
      expect(nombres).toEqual({ cana: 'cana', cania: 'caña' });
    verificarEnie(await normalizar());
    await tx.unsafe(sinEnie);
    const normalizados = await normalizar();
    expect(() => verificarEnie(normalizados)).toThrow();
  });
});

test('prioriza el total del renglón Fudo y usa la lista con 0 o vacío, en centavos exactos', async () => {
  const adiciones = [
    adicion('costos', 'Café', 2, 150.01, { costoMods: 60, total: 210.01 }),
    adicion('costos', 'Café', 2, 0),
    adicion('costos', 'Medialuna', 1, null),
  ];
  const modificadores = [modificador('costos', 'Café', 'Medialuna', 2, 60)];
  // El nombre repetido y la misma creación no identifican un padre para el modificador.
  await conEstado(valorar('costos', { adiciones, modificadores }), 400);
  expect(await conEstado(valorar('costos', { adiciones: adiciones.slice(0, 1), modificadores }), 200))
    .toMatchObject({ costo_centavos: '21001' });
  expect(await conEstado(valorar('costos', { adiciones: adiciones.slice(1) }), 200))
    .toMatchObject({ costo_centavos: '190000' });
  const { id } = await conEstado(cmd('crear_producto', { nombre: 'Fracción inventada' }), 200);
  await asignar('Fracción inventada', id);
  await fijar(id, '3');
  expect(await conEstado(valorar('centavos', { adiciones: [adicion('centavos', 'Fracción inventada', '0,500', 0)] }), 200))
    .toMatchObject({ costo_centavos: '2' });
  await conEstado(valorar('precision', { adiciones: [adicion('precision', 'Café', '0,0001', 0)] }), 400);
  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.calcular_costo_fudo(uuid,date,jsonb)'::regprocedure) as definicion`;
    const sinRedondear = definicion.replace(' + 500, 1000)', ', 1000)');
    expect(sinRedondear).not.toBe(definicion);
    await tx.unsafe(sinRedondear);
    const [resultado] = await tx`select costo_centavos::text from finperz_privado.calcular_costo_fudo(
      ${libro}, ${fechaVenta}, ${tx.json([
        { nombre: 'Fracción inventada', cantidad_milesimas: '500', costo_fudo_centavos: '0', modificadores: [] },
      ])})`;
    expect(resultado.costo_centavos).toBe('1');
  });
});

test('la bandeja espera la confirmación del combo y rechaza más de un combo por renglón', async () => {
  const venta = 'combo-de-ejemplo';
  const modificadores = [
    modificador(venta, 'Desayuno', 'Café', 2, 0),
    modificador(venta, 'Desayuno', 'Medialuna', 1, 0),
  ];
  const valorarCombo = (cantidad: number) => conEstado(valorar(venta, {
    adiciones: [adicion(venta, 'Desayuno', cantidad, 3000)], modificadores,
  }), 200);
  const verificarPendiente = async (cantidad: number, motivo: string) => {
    const faltantes = [{ nombre: 'Desayuno', motivo, es_modificador: false }];
    expect(await valorarCombo(cantidad)).toMatchObject({ estado: 'esperando', costo_centavos: null, faltantes });
    expect(await conEstado(pendientes(), 200)).toEqual([{ venta_id: venta, fecha: fechaVenta, faltantes }]);
    expect(await controlDelMes()).toMatchObject({ control_costos_fudo: 'esperando', costos_fudo_pendientes: 1 });

    await enTransaccionDePrueba(async (tx) => {
      const [{ definicion }] = await tx<{ definicion: string }[]>`
        select pg_get_functiondef('finperz_privado.calcular_costo_fudo(uuid,date,jsonb)'::regprocedure) as definicion`;
      const sinRegla = definicion.replace(new RegExp(`^ *when .* then '${motivo}'\\n`, 'm'), '');
      expect(sinRegla).not.toBe(definicion);
      const costearPendiente = async () => (await tx`select c.costo_centavos, c.faltantes
        from public.costos_fudo_pendientes p
        cross join lateral finperz_privado.calcular_costo_fudo(p.libro_id, p.fecha, p.adiciones) c
        where p.libro_id = ${libro} and p.fecha = ${fechaVenta} and p.venta_id = ${venta}`)[0];
      const verificarRegla = (resultado: Awaited<ReturnType<typeof costearPendiente>>) =>
        expect(resultado).toEqual({ costo_centavos: null, faltantes });
      verificarRegla(await costearPendiente());
      await tx.unsafe(sinRegla);
      const sinProteccion = await costearPendiente();
      expect(() => verificarRegla(sinProteccion)).toThrow();
    });
  };

  await verificarPendiente(1, 'combo_sin_confirmar');
  await conEstado(cmd('editar_producto', { producto_id: desayuno, costo_de_componentes: true }), 200);
  const { productos } = await conEstado(catalogo(solicitud(persona.token, '/productos'), contexto(libro)), 200);
  expect(productos).toContainEqual(expect.objectContaining({ id: desayuno, sugiere_combo_fudo: false, costo_de_componentes: true }));
  expect(await conEstado(pendientes(), 200)).toEqual([]);
  expect(await valorarCombo(1)).toMatchObject({ estado: 'valuado', costo_centavos: '190000' });
  await verificarPendiente(2, 'combo_cantidad_mayor_a_uno');
  expect(await valorarCombo(1)).toMatchObject({ estado: 'valuado', costo_centavos: '190000' });
  expect(await conEstado(pendientes(), 200)).toEqual([]);
});

test('rechazar una sugerencia de combo libera juntas las ventas trabadas y queda en auditoría', async () => {
  const nombre = 'Infusión con leche opcional';
  const archivo = await fudoCostosEjemplo({ productos: [['004', 'Bebidas', 'Calientes', nombre, 'Sí']] });
  await conEstado(importar(solicitud(persona.token, '/fudo-productos', 'POST', {
    contenido_base64: Buffer.from(archivo).toString('base64'),
  }), contexto(libro)), 201);
  const { productos } = await conEstado(catalogo(solicitud(persona.token, '/productos'), contexto(libro)), 200);
  const id = productos.find((p: { nombre: string }) => p.nombre === nombre).id;
  await asignar(nombre, id);
  const ventas = ['leche-opcional-1', 'leche-opcional-2'];
  const calcular = (venta: string) => conEstado(valorar(venta, {
    adiciones: [adicion(venta, nombre, 1, 50)],
    modificadores: [modificador(venta, nombre, 'Medialuna', 1, 10)],
  }), 200);
  for (const venta of ventas) {
    expect(await calcular(venta)).toMatchObject({ estado: 'esperando', faltantes: [{ motivo: 'combo_sin_confirmar' }] });
  }
  await conEstado(cmd('editar_producto', { producto_id: id, subcategoria: 'Infusiones' }), 200);
  expect(await conEstado(pendientes(), 200)).toHaveLength(2);
  expect(await controlDelMes()).toMatchObject({ control_costos_fudo: 'esperando', costos_fudo_pendientes: 2 });
  await enTransaccionDePrueba(async (tx) => {
    const aprobar = await prepararAprobacionDePrueba(tx);
    await expect(tx.savepoint(aprobar)).rejects.toMatchObject({ code: 'FZ409' });
  });

  await conEstado(cmd('editar_producto', { producto_id: id, costo_de_componentes: false }), 200);
  expect(await conEstado(pendientes(), 200)).toEqual([]);
  expect((await controlDelMes()).faltantes).not.toContain('costos_fudo_sin_resolver');
  await enTransaccionDePrueba(async (tx) => {
    const aprobar = await prepararAprobacionDePrueba(tx);
    expect(await aprobar(tx)).toEqual([{ estado: 'cerrado' }]);
  });
  for (const venta of ventas) {
    expect(await calcular(venta)).toMatchObject({ estado: 'valuado', costo_centavos: '6000', faltantes: [] });
  }
  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, fecha is not null as tiene_fecha from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'editar_producto'
        and detalle->>'producto_id' = ${id} and detalle->'cambio'->>'costo_de_componentes' = 'false'`)
      .toEqual([{ actor_id: persona.id, tiene_fecha: true }]);
  });
});

test('un combo suma los componentes de precio cero y espera si le falta un costo', async () => {
  await conEstado(cmd('editar_producto', { producto_id: desayuno, costo_de_componentes: true }), 200);
  const venta = 'combo';
  const adiciones = [adicion(venta, 'Desayuno', 1, 3000), adicion(venta, 'Cancelado inventado', 1, 200, { cancelada: 'Sí' })];
  const modificadores = [
    modificador(venta, 'Desayuno', 'Café', 1, 0),
    modificador(venta, 'Desayuno', 'Medialuna', 1, null),
    modificador(venta, 'Desayuno', 'Cancelado inventado', 1, 999, 'Sí'),
  ];
  expect(await conEstado(valorar(venta, { adiciones, modificadores }), 200)).toMatchObject({ costo_centavos: '110000' });
  const { id } = await conEstado(cmd('crear_producto', { nombre: 'Componente sin costo' }), 200);
  await asignar('Componente sin costo', id);
  modificadores.push(modificador(venta, 'Desayuno', 'Componente sin costo', 1, 0));
  const resultado = await conEstado(valorar(venta, { adiciones, modificadores }), 200);
  expect(resultado).toMatchObject({ costo_centavos: null, estado: 'esperando', faltantes: [
    { nombre: 'Componente sin costo', motivo: 'sin_costo', es_modificador: true },
  ] });
  expect(await conEstado(pendientes(), 200)).toEqual(expect.arrayContaining([expect.objectContaining({ venta_id: venta })]));
  const resumen = await controlDelMes();
  expect(resumen).toMatchObject({ control_costos_fudo: 'esperando', costos_fudo_pendientes: 1 });
  expect(resumen.faltantes).toContain('costos_fudo_sin_resolver');
  await probarBloqueoDeCierre();
  await fijar(id, '0'); // Cero registrado por una persona sí es un costo conocido.
  expect(await conEstado(pendientes(), 200)).toEqual([]);
});

async function prepararAprobacionDePrueba(tx: TransaccionPrueba, libroId = libro, usuarioId = persona.id) {
  const [{ id }] = await tx<{ id: string }[]>`insert into public.periodos
      (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${libroId}, '2026-11-01', 'ok', ${usuarioId}, 'persona', 'api') returning id`;
  return (bd: TransaccionPrueba) => bd`update public.periodos
      set aprobado_por = ${usuarioId}, nombre_aprobador = 'Persona de prueba', aprobado_en = now()
      where id = ${id} returning estado`;
}

async function probarBloqueoDeCierre() {
  await enTransaccionDePrueba(async (tx) => {
    const aprobar = await prepararAprobacionDePrueba(tx);
    await expect(tx.savepoint(aprobar)).rejects.toMatchObject({ code: 'FZ409' });
    await tx`alter table public.periodos disable trigger periodos_costos_fudo_resueltos`;
    expect(await aprobar(tx)).toEqual([{ estado: 'cerrado' }]);
  });
}

test('equivalencia sin confirmar espera aun con costo Fudo, y la IA solo puede proponerla', async () => {
  const venta = 'equivalencia';
  const nombre = 'Filtrado de ejemplo';
  const adiciones = [adicion(venta, nombre, 1, 12), adicion(venta, 'Café', 1, 5)];
  const modificadores = [modificador(venta, 'Café', nombre, 1, 7)];
  const recalcular = () => conEstado(valorar(venta, { adiciones, modificadores }), 200);
  const faltantes = [
    { nombre, motivo: 'sin_equivalencia', es_modificador: false },
    { nombre, motivo: 'sin_equivalencia', es_modificador: true },
  ];
  const sinEquivalencia = { estado: 'esperando', costo_centavos: null, faltantes };
  expect(await recalcular()).toMatchObject(sinEquivalencia);
  const datos = { libro_id: libro, nombre: 'Filtrádo de ejemplo', producto_id: cafe };
  await conEstado(app(solicitud(persona.token, '/app/operaciones/cambiar_llave_ia', 'POST', {
    libro_id: libro, modo: 'reglas_aprobadas',
  }), { params: Promise.resolve({ operacion: 'cambiar_llave_ia' }) }), 200);
  expect(await porMcp('proponer_equivalencia', datos)).toEqual({ id: cafe });
  expect(await recalcular()).toMatchObject(sinEquivalencia);

  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.calcular_costo_fudo(uuid,date,jsonb)'::regprocedure) as definicion`;
    const conPropuesta = definicion.replaceAll('e.producto_id', 'coalesce(e.producto_id, e.producto_propuesto_id)');
    expect(conPropuesta).not.toBe(definicion);
    await tx.unsafe(conPropuesta);
    expect(await tx`select c.costo_centavos::text, c.faltantes from public.costos_fudo_pendientes p
      cross join lateral finperz_privado.calcular_costo_fudo(p.libro_id, p.fecha, p.adiciones) c
      where p.libro_id = ${libro} and p.fecha = ${fechaVenta} and p.venta_id = ${venta}`)
      .toEqual([{ costo_centavos: '2400', faltantes: [] }]);
  });

  expect(await porMcp('asignar_equivalencia', datos)).toMatchObject({ estado: 403 });
  expect(await conEstado(pendientes(), 200)).toEqual(expect.arrayContaining([expect.objectContaining({ venta_id: venta })]));
  await asignar(datos.nombre, cafe);
  expect(await conEstado(pendientes(), 200)).toEqual([]);
  expect(await recalcular()).toMatchObject({ costo_centavos: '2400' });

  // Control negativo sobre la misma barrera que usa MCP, en una transacción que se revierte.
  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as definicion`;
    const sinBarrera = definicion.replace(
      / {2}if v_actor_tipo <> 'persona' and p_operacion = 'asignar_equivalencia' then[\s\S]*? {2}end if;\n/, '');
    expect(sinBarrera).not.toBe(definicion);
    await tx.unsafe(sinBarrera);
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: idMcp });
    expect(await tx`select respuesta from public.ejecutar_comando(
      ${randomUUID()}, 'asignar_equivalencia', ${tx.json(datos)})`).toEqual([{ respuesta: { id: cafe } }]);
  });
});

test('G5 impide leer o usar un producto ajeno, y quitar el filtro de la política hace visible la fila', async () => {
  await conEstado(catalogo(solicitud(tercero.token, '/productos'), contexto(libro)), 404);
  await conEstado(cmd('asignar_equivalencia', { nombre: 'Ajeno', producto_id: cafe }, otroLibro, tercero), 400);
  await conEstado(cmd('fijar_costo', { producto_id: cafe, vigente_desde: fechaVenta, costo_centavos: '7' }, otroLibro, tercero), 400);
  const verificar = async (tx: TransaccionPrueba) => {
    expect(await tx`select id from public.productos where id = ${cafe}`).toHaveLength(0);
  };
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    await verificar(tx);
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter policy productos_visibles on public.productos
      using (exists (select 1 from public.libros l))`;
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(verificar(tx)).rejects.toThrow();
  });
});

test('G5 ignora el producto y el costo de otro libro al valuar adiciones y modificadores', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const nombre = `Galleta de ejemplo ${randomUUID()}`;
    const nombreLocal = `Café de ejemplo ${randomUUID()}`;
    const [{ id }] = await tx<{ id: string }[]>`insert into public.productos (libro_id, nombre)
      values (${otroLibro}, ${nombre}) returning id`;
    await tx`insert into public.productos_equivalencias (libro_id, nombre, producto_id)
      values (${otroLibro}, ${nombre}, ${id}), (${libro}, ${nombreLocal}, ${cafe})`;
    await tx`insert into public.costos_producto (libro_id, producto_id, vigente_desde, costo_centavos)
      values (${otroLibro}, ${id}, '2026-11-01', 4321)`;

    const linea = { nombre, cantidad_milesimas: '1000', costo_fudo_centavos: '0' };
    const adiciones = [
      { ...linea, modificadores: [] },
      { nombre: nombreLocal, cantidad_milesimas: '1000', costo_fudo_centavos: '200', modificadores: [linea] },
    ];
    const calcular = () => tx`select costo_centavos::text, faltantes
      from finperz_privado.calcular_costo_fudo(${libro}, ${fechaVenta}, ${tx.json(adiciones)})`;
    expect(await calcular()).toEqual([{ costo_centavos: null, faltantes: [
      { nombre, motivo: 'sin_equivalencia', es_modificador: false },
      { nombre, motivo: 'sin_equivalencia', es_modificador: true },
    ] }]);

    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.calcular_costo_fudo(uuid,date,jsonb)'::regprocedure) as definicion`;
    const sinFiltroDeLibro = definicion.replaceAll(/[epc]\.libro_id = p_libro and /g, '');
    expect(sinFiltroDeLibro).not.toBe(definicion);
    await tx.unsafe(sinFiltroDeLibro);
    expect(await calcular()).toEqual([{ costo_centavos: '8842', faltantes: [] }]);
  });
});

test('G5 permite leer el catálogo con ver y devuelve 403 al intentar cambiarlo', async () => {
  const lector = await entrar(`bp-lector-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id})`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`;
  });
  const { productos } = await conEstado(catalogo(solicitud(lector.token, '/productos'), contexto(libro)), 200);
  expect(productos).toContainEqual(expect.objectContaining({ id: cafe }));
  const datos = { producto_id: cafe, nombre: 'Cambio inventado' };
  await conEstado(cmd('editar_producto', datos, libro, lector), 403);

  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.operar_productos(text,uuid,jsonb)'::regprocedure) as definicion`;
    const sinVerificarPermiso = definicion.replace('perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);', '');
    expect(sinVerificarPermiso).not.toBe(definicion);
    await tx.unsafe(sinVerificarPermiso);
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select respuesta from public.ejecutar_comando(
      ${randomUUID()}, 'editar_producto', ${tx.json({ ...datos, libro_id: libro })})`)
      .toEqual([{ respuesta: { id: cafe } }]);
  });
});

test('los comandos SQL de un producto rechazan el identificador nulo o ausente', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    for (const [operacion, datos] of [
      ['editar_producto', { nombre: 'Cambio inventado' }],
      ['fijar_costo', { vigente_desde: fechaVenta, costo_centavos: '7' }],
      ['proponer_equivalencia', { nombre: 'Equivalencia inventada' }],
      ['asignar_equivalencia', { nombre: 'Equivalencia inventada' }],
    ] as const) {
      for (const producto of [{}, { producto_id: null }]) {
        await expect(tx.savepoint((bd) => bd`select respuesta from public.ejecutar_comando(
          ${randomUUID()}, ${operacion}, ${bd.json({ ...datos, ...producto, libro_id: libro })})`))
          .rejects.toMatchObject({ code: 'FZ400', message: 'Elegí un producto de este libro.' });
      }
    }
  });
});

test('repetir una clave de producto da 403 si el usuario perdió el permiso de confirmar', async () => {
  const operador = await entrar(`bp-operador-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${operador.id})`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${sujeto}, ${operador.id}, 'profesional', array['ver', 'confirmar_propuestas'], 'contador')`;
  });
  const clave = randomUUID();
  const datos = { producto_id: cafe, subcategoria: 'Cafés de ejemplo' };
  const editar = () => cmd('editar_producto', datos, libro, operador, clave);
  expect(await conEstado(editar(), 200)).toEqual({ id: cafe });
  await conPostgres((bd) => bd`update public.membresias set permisos = array['ver']
    where sujeto_id = ${sujeto} and usuario_id = ${operador.id}`);
  await conEstado(catalogo(solicitud(operador.token, '/productos'), contexto(libro)), 200);
  expect(await conEstado(editar(), 403)).toMatchObject({ error: 'No tenés permiso para confirmar propuestas.' });

  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as definicion`;
    const sinRevalidar = definicion.replace(
      '      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);\n    end if;\n    return query select v_pedido.respuesta, true;',
      '    end if;\n    return query select v_pedido.respuesta, true;');
    expect(sinRevalidar).not.toBe(definicion);
    await tx.unsafe(sinRevalidar);
    await comoUsuarioSQL(tx, operador.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select respuesta, repetido from public.ejecutar_comando(
      ${clave}, 'editar_producto', ${tx.json({ ...datos, libro_id: libro })})`)
      .toEqual([{ respuesta: { id: cafe }, repetido: true }]);
  });
});

test('G2 impide costear una venta en un mes cerrado', async () => {
  await conPostgres((bd) => bd.begin(async (tx) => {
    const aprobar = await prepararAprobacionDePrueba(tx, otroLibro, tercero.id);
    expect(await aprobar(tx)).toEqual([{ estado: 'cerrado' }]);
  }));
  const venta = 'venta-de-mes-cerrado';
  const nombre = 'Galleta de ejemplo';
  expect(await conEstado(valorar(venta, { adiciones: [adicion(venta, nombre, 1, 0)] }, otroLibro, tercero), 409))
    .toMatchObject({ error: expect.stringContaining('El período 11/2026 está cerrado.') });

  await enTransaccionDePrueba(async (tx) => {
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.operar_productos(text,uuid,jsonb)'::regprocedure) as definicion`;
    const sinComprobarMes = definicion.replace('perform finperz_privado.exigir_periodo_abierto(p_libro, v_fecha);', '');
    expect(sinComprobarMes).not.toBe(definicion);
    await tx.unsafe(sinComprobarMes);
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    const datos = { libro_id: otroLibro, fecha: fechaVenta, venta_id: venta, adiciones: [
      { nombre, cantidad_milesimas: '1000', costo_fudo_centavos: '0', modificadores: [] },
    ] };
    expect(await tx`select respuesta from public.ejecutar_comando(${randomUUID()}, 'costear_venta_fudo', ${tx.json(datos)})`)
      .toMatchObject([{ respuesta: { estado: 'esperando', venta_id: venta } }]);
    expect(await tx`select venta_id from public.costos_fudo_pendientes
      where libro_id = ${otroLibro} and fecha = ${fechaVenta} and venta_id = ${venta}`).toEqual([{ venta_id: venta }]);
  });
});
