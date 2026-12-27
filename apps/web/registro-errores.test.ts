import { afterEach, describe, expect, test, vi } from 'vitest';

import { onRequestError } from './instrumentation';
import { clasificarError, lineaDeError } from './registro-errores';

const falla = (code: string | undefined, message = 'texto inventado', extra: object = {}) =>
  Object.assign(new Error(message), { code, ...extra });
const SATURADO = '(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15';
const PEDIDO = { method: 'GET' };
const CONTEXTO = { routePath: '/bandeja', routeType: 'render' };

afterEach(() => vi.restoreAllMocks());

describe('clasificarError (#451)', () => {
  test('reconoce el caso real del pooler: EMAXCONNSESSION con código XX000', () => {
    expect(clasificarError(falla('XX000', SATURADO))).toEqual({ categoria: 'pool_agotado', codigo: 'XX000' });
  });

  test('no toma por pool agotado un XX000 sin la marca, ni la marca sin el código', () => {
    expect(clasificarError(falla('XX000', 'internal error'))).toEqual({ categoria: 'desconocido', codigo: 'XX000' });
    expect(clasificarError(falla(undefined, SATURADO))).toEqual({ categoria: 'desconocido', codigo: null });
  });

  test.each([
    ['53300', 'pool_agotado'],
    ['CONNECT_TIMEOUT', 'timeout_conexion'],
    ['ETIMEDOUT', 'timeout_conexion'],
    ['ECONNRESET', 'timeout_conexion'],
    ['42703', 'migracion_faltante'],
    ['42P01', 'migracion_faltante'],
    ['42883', 'migracion_faltante'],
    ['UND_ERR_CONNECT_TIMEOUT', 'auth_fallo'],
    ['23505', 'desconocido'],
  ])('clasifica %s como %s', (codigo, categoria) => {
    expect(clasificarError(falla(codigo))).toEqual({ categoria, codigo });
  });

  test('reconoce la falla de Auth aunque la causa sea un corte de red', () => {
    expect(clasificarError(new TypeError('fetch failed', { cause: falla('ECONNRESET') })))
      .toEqual({ categoria: 'auth_fallo', codigo: 'ECONNRESET' });
    expect(clasificarError(falla(undefined, 'x', { name: 'AuthRetryableFetchError' })).categoria).toBe('auth_fallo');
  });

  test('sigue la causa envuelta y corta si la causa da vueltas', () => {
    expect(clasificarError(new Error('envuelto', { cause: falla('53300') })))
      .toEqual({ categoria: 'pool_agotado', codigo: '53300' });
    const circular = new Error('circular');
    circular.cause = circular;
    expect(clasificarError(circular)).toEqual({ categoria: 'desconocido', codigo: null });
  });

  test.each([[undefined], [null], ['texto suelto'], [42], [{}]])('tolera algo que no es un error: %s', (valor) => {
    expect(clasificarError(valor)).toEqual({ categoria: 'desconocido', codigo: null });
  });
});

describe('registro seguro (#451)', () => {
  test('onRequestError escribe una sola línea con los campos permitidos y nada del mensaje, los encabezados o la URL', () => {
    const consola = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = falla('XX000', `${SATURADO}\npersona-inventada@example.com 20-12345678-6`, {
      digest: '3141592653', detail: 'Key (correo)=(persona-inventada@example.com)', query: 'select secreto_inventado', parameters: ['Juana Inventada'],
    });
    void onRequestError(
      error,
      { path: '/bandeja?libro=dato-del-pedido', method: 'GET', headers: { cookie: 'sesion=galleta-inventada', authorization: 'Bearer token-inventado' } },
      { routerKind: 'App Router', routePath: '/bandeja', routeType: 'render', renderSource: 'react-server-components', revalidateReason: undefined },
    );
    expect(consola.mock.calls).toEqual([[
      '{"categoria":"pool_agotado","codigo":"XX000","digest":"3141592653","ruta":"/bandeja","tipo_ruta":"render","metodo":"GET"}',
    ]]);
  });

  test('conserva las rutas con parámetros sin resolver y tapa cualquier valor concreto', () => {
    const ruta = (routePath: string) => JSON.parse(lineaDeError(new Error('x'), PEDIDO, { ...CONTEXTO, routePath })).ruta;
    expect(ruta('/')).toBe('/');
    expect(ruta('/api/v1/libros/[id]/inicio')).toBe('/api/v1/libros/[id]/inicio');
    expect(ruta('/(app)/mis-finanzas/[[...resto]]')).toBe('/(app)/mis-finanzas/[[...resto]]');
    expect(ruta('/bandeja?correo=persona@example.com')).toBe('/bandeja');
    expect(ruta('/libros/20123456786/persona@example.com')).toBe('/libros/[oculto]/[oculto]');
    expect(ruta('/libros/abcdef01-2345-4678-9abc-def012345678')).toBe('/libros/[oculto]');
  });

  test('descarta código, digest, método y tipo de ruta con formato inesperado', () => {
    const linea = lineaDeError(
      falla('persona@example.com', 'x', { digest: 'NEXT_REDIRECT;/entrar?correo=persona@example.com' }),
      { method: 'Juana' }, { routePath: '/', routeType: 'otra cosa' },
    );
    expect(JSON.parse(linea)).toEqual({
      categoria: 'desconocido', codigo: null, digest: null, ruta: '/', tipo_ruta: null, metodo: null,
    });
  });
});
