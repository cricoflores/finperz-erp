// #451: varias instancias de la app contra un tope de conexiones, con las opciones reales de Supabase.
// Usa un rol temporal con CONNECTION LIMIT, sin tocar finperz_motor. Datos 100% inventados.
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { GET as detalleSujetoApi } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujetoApi } from '../../apps/web/app/api/v1/sujetos/route';
import { opcionesConexionMotor } from '../../packages/db/src';
import { abrirInstancia, sql, type InstanciaPrueba, type TransaccionInstancia } from '../../packages/db/test/instancia';
import { conPostgres, urlPostgresDePrueba } from '../../packages/db/test/postgres';
import { conEstado, contexto, entrar, liberarMotor, prepararMotor, solicitud } from './entorno';

const PROYECTO = 'abcdefghijklmnopqrst';
const SUPABASE = `https://${PROYECTO}.supabase.co`;
const opcionesDelPooler = (puerto: 5432 | 6543) => opcionesConexionMotor(
  `postgresql://finperz_motor.${PROYECTO}:clave-inventada@aws-0-sa-east-1.pooler.supabase.com:${puerto}/postgres`, SUPABASE,
).opciones;

const TOPE = 6;

// Da un rol temporal con tope de conexiones; al terminar cierra las instancias y borra el rol, pase lo que pase.
async function conRolTemporal(
  probar: (abrir: (puerto: 5432 | 6543) => InstanciaPrueba, rol: string) => Promise<void>,
) {
  const rol = `prueba_451_${randomBytes(6).toString('hex')}`;
  const clave = randomBytes(24).toString('hex');
  const url = urlPostgresDePrueba();
  url.username = rol;
  url.password = clave;
  const instancias: InstanciaPrueba[] = [];
  try {
    await conPostgres(async (bd) => {
      await bd.unsafe(`create role ${rol} login noinherit connection limit ${TOPE} password '${clave}'`);
      await bd.unsafe(`grant authenticated to ${rol}`);
    });
    await probar((puerto) => {
      const instancia = abrirInstancia(url.href, opcionesDelPooler(puerto));
      instancias.push(instancia);
      return instancia;
    }, rol);
  } finally {
    await Promise.allSettled(instancias.map((instancia) => instancia.destroy()));
    await conPostgres((bd) => bd.unsafe(`drop role if exists ${rol}`));
  }
}

// Como una pantalla: varias transacciones a la vez. Devuelve los códigos de las que fallaron.
async function cargarPantalla(instancia: InstanciaPrueba, transacciones: number, segundos = 0.3) {
  const resultados = await Promise.allSettled(Array.from({ length: transacciones }, () =>
    instancia.transaction().execute((tx) => sql`select pg_sleep(${segundos})`.execute(tx))));
  return resultados.flatMap((r) => (r.status === 'rejected' ? [String(r.reason?.code ?? r.reason)] : []));
}

function conexionesAbiertas(rol: string) {
  return conPostgres(async (bd) => {
    const [fila] = await bd<{ total: number }[]>`select count(*)::int as total from pg_stat_activity where usename = ${rol}`;
    return fila.total;
  });
}

describe('#451 · conexiones a la base', () => {
  test('tope: dos instancias con seis transacciones a la vez no agotan las plazas', async () => {
    await conRolTemporal(async (abrir, rol) => {
      // postgres.js espera en vez de fallar si la instancia ya tiene alguna conexión viva: el corte real
      // aparece cuando la otra ya tomó todas las plazas. Por eso la segunda entra con la primera en curso.
      const primera = cargarPantalla(abrir(5432), 6, 1.5);
      const limite = Date.now() + 1_000;
      let tomadas = 0;
      while (tomadas < TOPE && Date.now() < limite) {
        await esperar(50);
        tomadas = await conexionesAbiertas(rol);
      }
      const fallas = await Promise.all([primera, cargarPantalla(abrir(5432), 6)]);
      expect(tomadas, 'La primera instancia ya estaba conectada.').toBeGreaterThan(0);
      expect(fallas.flat(), 'Las doce transacciones terminan sin 53300.').toEqual([]);
    });
  }, 30_000);

  test('liberación: las conexiones ociosas se sueltan y una tercera instancia entra', async () => {
    await conRolTemporal(async (abrir, rol) => {
      expect(await cargarPantalla(abrir(5432), 3)).toEqual([]);
      expect(await cargarPantalla(abrir(5432), 3)).toEqual([]);
      expect(await conexionesAbiertas(rol), 'Las dos primeras ocupan todas las plazas.').toBe(TOPE);

      // Nadie cierra las instancias: tiene que alcanzar con el idle_timeout real.
      const limite = Date.now() + 15_000;
      while (await conexionesAbiertas(rol) > 0 && Date.now() < limite) await esperar(250);

      expect(await cargarPantalla(abrir(5432), 3), 'La tercera instancia entra sin 53300.').toEqual([]);
    });
  }, 45_000);
});

describe('#451 · Transaction pooler (6543)', () => {
  type Persona = { id: string; sujeto: string; libro: string; bloques: { id: string; ancho: number }[] };
  let personas: Persona[];

  const comoPersona = <T>(instancia: InstanciaPrueba, id: string, operacion: (tx: TransaccionInstancia) => Promise<T>) =>
    instancia.transaction().execute(async (tx) => {
      const identidad = JSON.stringify({ sub: id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app' });
      await sql`select set_config('role', 'authenticated', true), set_config('request.jwt.claims', ${identidad}, true)`.execute(tx);
      return operacion(tx);
    });

  async function altaPersona(nombre: string, cuit: string, bloques: Persona['bloques']): Promise<Persona> {
    const sesion = await entrar(`${randomUUID()}@example.com`, true);
    const { id: sujeto } = await conEstado(crearSujetoApi(solicitud(sesion.token, '/sujetos', 'POST', {
      nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
    })), 201);
    const detalle = await conEstado(detalleSujetoApi(solicitud(sesion.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
    return { id: sesion.id, sujeto, libro: detalle.libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id, bloques };
  }

  beforeAll(async () => {
    await prepararMotor();
    personas = [
      await altaPersona('Café Ejemplo 451', '20123456786', [{ id: 'k_ventas', ancho: 1 }]),
      await altaPersona('Panadería Ejemplo 451', '20222222223', [{ id: 't_canal', ancho: 2 }, { id: 'k_ticket', ancho: 1 }]),
    ];
  }, 60_000);
  afterAll(liberarMotor);

  test('aislamiento: dos personas a la vez, sin sentencias preparadas, ven solo lo suyo', async () => {
    await conRolTemporal(async (abrir) => {
      const instancia = abrir(6543);

      // Escritura real: el comando recibe UUID y JSONB.
      await Promise.all(personas.map((p) => comoPersona(instancia, p.id, (tx) => sql`
        select * from public.ejecutar_comando(${randomUUID()}::uuid, 'guardar_tablero_inicio',
          ${JSON.stringify({ libro_id: p.libro, bloques: p.bloques })}::text::jsonb)`.execute(tx))));

      const ids = personas.map((p) => p.sujeto);
      const libros = personas.map((p) => p.libro);
      const lecturas = await Promise.all(Array.from({ length: 12 }, (_, i) => personas[i % 2]).map(async (persona) => ({
        persona,
        visto: await comoPersona(instancia, persona.id, async (tx) => {
          const sujetos = await tx.selectFrom('sujetos').select('id').where('id', 'in', ids).execute();
          await sql`select pg_sleep(0.05)`.execute(tx);
          const susLibros = await sql<{ id: string; fecha_arranque: Date }>`
            select id, fecha_arranque from public.libros
            where id = any(${libros}::uuid[]) and fecha_arranque >= ${new Date('2020-01-01T00:00:00Z')}::date`.execute(tx);
          const tableros = await sql<{ usuario_id: string; bloques: Persona['bloques'] }>`
            select usuario_id, bloques from public.tableros_inicio
            where libro_id = any(${libros}::uuid[]) and bloques @> ${JSON.stringify([])}::text::jsonb`.execute(tx);
          const membresias = await tx.selectFrom('membresias').select(['usuario_id', 'permisos'])
            .where('sujeto_id', 'in', ids).execute();
          const preparadas = await sql<{ total: number }>`select count(*)::int as total from pg_prepared_statements`.execute(tx);
          return {
            sujetos, libros: susLibros.rows, tableros: tableros.rows, membresias, preparadas: preparadas.rows[0].total,
          };
        }),
      })));

      expect(lecturas).toHaveLength(12);
      for (const { persona, visto } of lecturas) {
        expect(visto.sujetos, 'Cada persona ve solo su sujeto.').toEqual([{ id: persona.sujeto }]);
        expect(visto.libros).toEqual([{ id: persona.libro, fecha_arranque: expect.any(Date) }]);
        expect(visto.tableros).toEqual([{ usuario_id: persona.id, bloques: persona.bloques }]);
        expect(visto.membresias).toEqual([{ usuario_id: persona.id, permisos: expect.any(Array) }]);
      }

      // Al terminar cada transacción no queda identidad ni rol en la conexión que va a usar otro.
      const restos = await Promise.all(Array.from({ length: 6 }, () => instancia.transaction().execute((tx) => sql<{ limpio: boolean }>`
        select current_user = session_user and coalesce(current_setting('request.jwt.claims', true), '') = '' as limpio
        from pg_sleep(0.05)`.execute(tx))));
      expect(restos.map((r) => r.rows[0].limpio)).toEqual(Array(6).fill(true));

      expect(lecturas.map((l) => l.visto.preparadas), 'Ninguna sentencia queda preparada en la sesión.').toEqual(Array(12).fill(0));
    });
  }, 60_000);
});
