import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  consultarApertura: vi.fn(),
  consultarEstructura: vi.fn(),
  consultarMapaCobro: vi.fn(),
  consultarStockInicial: vi.fn(),
  consultarInicioNegocio: vi.fn(),
  consultarSujeto: vi.fn(),
  consultarPermiso: vi.fn(),
  listarSujetos: vi.fn(),
  listarLibrosVisibles: vi.fn(),
}));

vi.mock('@finperz/motor', () => ({
  consultarApertura: (...args: unknown[]) => mocks.consultarApertura(...args),
  consultarEstructura: (...args: unknown[]) => mocks.consultarEstructura(...args),
  consultarMapaCobro: (...args: unknown[]) => mocks.consultarMapaCobro(...args),
  consultarStockInicial: (...args: unknown[]) => mocks.consultarStockInicial(...args),
  consultarInicioNegocio: (...args: unknown[]) => mocks.consultarInicioNegocio(...args),
  consultarSujeto: (...args: unknown[]) => mocks.consultarSujeto(...args),
  consultarPermiso: (...args: unknown[]) => mocks.consultarPermiso(...args),
  listarSujetos: (...args: unknown[]) => mocks.listarSujetos(...args),
  ErrorOperacion: class ErrorOperacion extends Error {
    codigo: string;
    constructor(codigo: string, mensaje: string) {
      super(mensaje);
      this.codigo = codigo;
    }
  },
}));
vi.mock('./libro-actual', () => ({
  listarLibrosVisibles: (...args: unknown[]) => mocks.listarLibrosVisibles(...args),
}));

import { ErrorOperacion, type ActorOperacion } from '@finperz/motor';
import type { Cuestionario } from './empezar/cuestionario';
import { cargarTablero } from './tablero';

const persona = {} as unknown as ActorOperacion;
const libroVisible = (sujetoId: string, libroId: string, esDueno: boolean) => ({
  libroId, sujetoId, negocio: 'Negocio', tipoNegocio: 'gastronomia', monedaBase: 'ARS' as const,
  esDueno, pendientes: 0, itemsOcultos: [], propinasActivadas: true,
  propinasEstado: 'sin_responder' as const, propinasOrigen: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consultarApertura.mockResolvedValue({ abierto: true, fecha_arranque: '2026-09-01' } as never);
  mocks.consultarEstructura.mockResolvedValue({ fuente_ventas: 'venta_manual' } as never);
  mocks.consultarMapaCobro.mockResolvedValue({ cantidad_controles: 1 } as never);
  mocks.consultarStockInicial.mockResolvedValue({ modo: 'total' } as never);
  mocks.consultarInicioNegocio.mockResolvedValue({ tiene_actividad: false } as never);
  mocks.consultarPermiso.mockResolvedValue({ permitido: true } as never);
  mocks.listarSujetos.mockResolvedValue([] as never);
  mocks.consultarSujeto.mockResolvedValue({
    id: 'sujeto-b', nombre: 'Panadería Ejemplo', cuit: null, situacion_fiscal: 'no_inscripto', libros: [{ id: 'libro-b' }],
  } as never);
  mocks.listarLibrosVisibles.mockResolvedValue([] as never);
});

test('persona con solo lectura ve el aviso genérico del negocio y sin enlace (#429)', async () => {
  mocks.consultarPermiso.mockRejectedValue(new ErrorOperacion('prohibido', 'No tenés ese permiso.'));
  mocks.listarLibrosVisibles.mockResolvedValue([libroVisible('sujeto-b', 'libro-b', false)]);
  for (const caso of [
    { cuit: null, situacion: 'no_inscripto' },
    { cuit: '20123456786', situacion: 'despues' },
  ]) {
    mocks.consultarSujeto.mockResolvedValue({
      id: 'sujeto-b', nombre: 'Panadería Ejemplo', cuit: caso.cuit, situacion_fiscal: caso.situacion, libros: [{ id: 'libro-b' }],
    } as never);
    const tablero = await cargarTablero(persona, 'sujeto-b', null, null);
    expect(tablero.esDueno).toBe(false);
    expect(tablero.apruebaCierre).toBe(false);
    expect(tablero.pendientes.filter((p) => p.codigo === 'datos_fiscales')).toEqual([{
      codigo: 'datos_fiscales',
      texto: 'Faltan los datos fiscales del negocio: sin ellos no se prende el semáforo del monotributo.',
    }]);
  }
});

test('persona dueña conserva el recordatorio específico con enlace (#429)', async () => {
  mocks.listarLibrosVisibles.mockResolvedValue([libroVisible('sujeto-b', 'libro-b', true)]);
  const tablero = await cargarTablero(persona, 'sujeto-b', null, null);
  expect(tablero.pendientes.find((p) => p.codigo === 'datos_fiscales')).toEqual({
    codigo: 'datos_fiscales',
    texto: 'Todavía no estás inscripto: registramos compras y ventas por el total. Cuando te inscribas, cargá tu condición y desde cuándo rige.',
    enlace: { texto: 'Completar datos fiscales', ruta: '/empezar/datos-fiscales?sujeto=sujeto-b' },
  });
});

test('tablero vacío: enlace de importación según Fudo y permiso para confirmar (#506)', async () => {
  mocks.consultarEstructura.mockResolvedValue({ fuente_ventas: 'fudo' } as never);
  const tableroFudo = await cargarTablero(persona, 'sujeto-b', null, null);
  expect(tableroFudo.puedeImportar).toBe(true);
  expect(tableroFudo.usaFudo).toBe(true);
  mocks.consultarEstructura.mockResolvedValue({ fuente_ventas: 'venta_manual' } as never);
  const tableroPlanilla = await cargarTablero(persona, 'sujeto-b', null, null);
  expect(tableroPlanilla.usaFudo).toBe(false);
  // Solo delivery con Fudo: el mapa no nombra a Fudo, pero la estructura sí.
  mocks.consultarEstructura.mockResolvedValue({ fuente_ventas: 'fudo' } as never);
  mocks.consultarMapaCobro.mockResolvedValue({
    cantidad_controles: 3, caminos: [{ flechas: [{ fuentes: ['ventas_libro', 'reporte_pedidosya'] }] }],
  } as never);
  const soloDelivery = await cargarTablero(persona, 'sujeto-b', null, null);
  expect(soloDelivery.usaFudo).toBe(true);
  mocks.consultarPermiso.mockRejectedValue(new ErrorOperacion('prohibido', 'No tenés ese permiso.'));
  const sinPermiso = await cargarTablero(persona, 'sujeto-b', null, null);
  expect(sinPermiso.puedeImportar).toBe(false);
});

test('dueña de A y B no ve en B el profesional invitado en A (#429)', async () => {
  const cuestionario = {
    nombre: 'Ana',
    profesionales: [{ correo: 'contador@ejemplo.test', especialidad: 'contador', permisos: [] }],
    finanzas: null, negocio: { lleva_negocio: true },
    sujeto: { id: 'sujeto-a', nombre: 'Café Ejemplo', cuit: '20123456786', situacion_fiscal: 'declarada', libro_id: 'libro-a' },
    pendientes: [], arca: { disponible: false, aviso: '' }, otros_negocios: [],
  } as unknown as Cuestionario;
  mocks.listarLibrosVisibles.mockResolvedValue([
    libroVisible('sujeto-a', 'libro-a', true),
    libroVisible('sujeto-b', 'libro-b', true),
  ]);
  mocks.consultarSujeto.mockResolvedValue({
    id: 'sujeto-b', nombre: 'Panadería Ejemplo', cuit: '20111111112', situacion_fiscal: 'despues', libros: [{ id: 'libro-b' }],
  } as never);
  const enB = await cargarTablero(persona, 'sujeto-b', cuestionario, null);
  expect(enB.esDueno).toBe(true);
  expect(enB.pendientes.some((p) => p.codigo === 'profesional')).toBe(false);
  expect(JSON.stringify(enB.pendientes)).not.toContain('contador@ejemplo.test');
  const enA = await cargarTablero(persona, 'sujeto-a', cuestionario, null);
  expect(enA.pendientes.find((p) => p.codigo === 'profesional')?.texto).toContain('contador@ejemplo.test');
});
