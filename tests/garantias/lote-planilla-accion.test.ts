// #236: reintento de la Server Action del lote después del COMMIT, con el mismo FormData y la misma clave.
// Datos inventados (Café Ejemplo, noviembre 2026).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ persona: null as unknown }));

vi.mock('../../apps/web/auth/sesion', () => ({ leerPersona: async () => mocks.persona }));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (ruta: string) => { throw new Error(`redirección inesperada a ${ruta}`); },
}));

import { guardarYConfirmarLote } from '../../apps/web/app/bandeja/acciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarBandeja, ejecutarComando, importarPlanilla, UsuarioAutenticado,
} from '../../packages/motor/src';
import { entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

const MAPEO = { fecha: 0, motivo: 1, importe: 2, cuenta: 3 };

let sesion: Sesion;
let dueno: UsuarioAutenticado;
let libro: string;
let cuentas: Record<string, string>;

const csv = (...filas: string[][]) => ['Día;Motivo;Importe;Cuenta', ...filas.map((f) => f.join(';'))].join('\n');
const operar = (operacion: string, datos: object) => ejecutarComando(dueno, operacion as Parameters<typeof ejecutarComando>[1], randomUUID(), datos);

beforeAll(async () => {
  await prepararMotor();
  sesion = await entrar(`accion-lote-${randomUUID()}@example.com`, true);
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  mocks.persona = dueno;
  await operar('responder_vos', { nombre: 'Titular Acción Inventado', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { libro_id: string };
  libro = negocio.libro_id;
  await operar('fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-10-01' });
  const plan = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  cuentas = {
    caja: plan.find((c) => c.codigo === '1.1.01.01')!.id,
    gastos: plan.find((c) => c.codigo === '5.3.02')!.id,
  };
}, 60_000);

afterAll(liberarMotor);

test('la Server Action con el mismo FormData tras el COMMIT devuelve lo confirmado y no duplica', async () => {
  const contenido = csv(['28/11/2026', 'Acción atómica inventada', '-100', '1.1.01.01']);
  const importada = await importarPlanilla(dueno, randomUUID(), {
    libro_id: libro, nombre_archivo: 'accion-inventada.csv',
    contenido_base64: Buffer.from(contenido).toString('base64'), mapeo: MAPEO,
  });
  expect(importada.importadas).toBe(1);
  const importacionId = importada.id!;
  const pendiente = await consultarBandeja(dueno, libro, 'pendiente');
  const fila = pendiente.propuestas.find((p) => p.importacion_id === importacionId)!;
  await operar('corregir_propuesta', { propuesta_id: fila.id, contrapartida_id: cuentas.gastos });
  const huella = (await consultarBandeja(dueno, libro, 'pendiente')).lotes_planilla
    ?.find((lote) => lote.importacion_id === importacionId)?.huella;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);

  const clave = randomUUID();
  const form = new FormData();
  form.set('libro_id', libro);
  form.set('importacion_id', importacionId);
  form.set('pagina', '1');
  form.set('huella', huella!);
  form.set('clave', clave);
  form.set('alcance_confirmado', '');
  form.set('asignaciones', '[]');

  const asientos = async () => (await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${libro}`))[0].n;
  const antes = await asientos();
  expect(await guardarYConfirmarLote(null, form)).toEqual({ confirmados: 1 });
  expect(await asientos()).toBe(antes + 1);

  // El mismo FormData, tras el COMMIT, vuelve a pasar por la acción y devuelve lo ya hecho.
  expect(await guardarYConfirmarLote(null, form)).toEqual({ confirmados: 1 });
  expect(await asientos()).toBe(antes + 1);
  const [guardada] = await conPostgres((bd) => bd<{ datos: object }[]>`
    select datos from finperz_privado.claves_idempotencia where usuario_id = ${sesion.id} and clave = ${clave}`);
  expect(guardada.datos).toEqual({
    libro_id: libro, importacion_id: importacionId, huella, asignaciones: [],
  });

  // La misma clave con otros datos sigue siendo un conflicto explícito.
  const otraHuella = new FormData();
  for (const [campo, valor] of form.entries()) otraHuella.set(campo, campo === 'huella' ? '0'.repeat(32) : String(valor));
  const rechazo = await guardarYConfirmarLote(null, otraHuella);
  expect(rechazo.error).toMatch(/conflicto/i);
  expect(await asientos()).toBe(antes + 1);
});
