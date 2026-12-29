import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';

import {
  aprobarCierre, crearCredencialAsistente, ejecutarComando, importarArchivo,
  prepararCierre, registrarAsiento, registrarCotizacion, revocarCredencialAsistente, type ActorOperacion,
} from './index';

const id = randomUUID();
const actor: ActorOperacion = {
  id,
  contexto: { actor_tipo: 'persona', canal: 'api' },
  async confirmarSegundoFactor() { throw new Error('La entrada inválida no debe llegar a Auth.'); },
};
const sujeto = {
  nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786',
  condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
};

test.each([
  ['crear_sujeto', { ...sujeto, nombre: undefined }, 'nombre: es obligatorio'],
  ['crear_sujeto', { ...sujeto, tipo: 'empresa' }, 'tipo: debe ser «persona_humana» o «persona_juridica»'],
  ['crear_sujeto', { ...sujeto, cuit: '20-1234' }, 'cuit: debe tener 11 dígitos, con o sin guiones'],
  ['crear_sujeto', { ...sujeto, condicion: undefined }, 'condicion: elegí monotributo, responsable_inscripto o exento.'],
  ['crear_sujeto', { ...sujeto, condicion: 'RI' }, 'condicion: elegí monotributo, responsable_inscripto o exento'],
  ['crear_sujeto', { ...sujeto, condicion: '   ' }, 'condicion: elegí monotributo, responsable_inscripto o exento'],
  ['crear_sujeto', { ...sujeto, categoria: null }, 'categoria: elegí la categoría del monotributo, de la A a la K'],
  ['crear_sujeto', { ...sujeto, categoria: 'L' }, 'categoria: elegí la categoría del monotributo, de la A a la K'],
  ['crear_sujeto', { ...sujeto, condicion: 'exento', categoria: 'B' }, 'categoria: la categoría es solo para Monotributo'],
  ['cambiar_condicion_fiscal', { ...sujeto, sujeto_id: id, condicion: 'exento', categoria: 'B', desde: '2026-02-01' },
    'categoria: la categoría es solo para Monotributo'],
  ['cargar_condicion_fiscal_anterior', { ...sujeto, sujeto_id: id, condicion: 'RI', categoria: null,
    desde: '2025-12-01', primera_desde: '2026-01-01' },
    'condicion: debe ser «monotributo» o «responsable_inscripto» o «exento»'],
  ['crear_sujeto', { ...sujeto, categoria: 1 }, 'categoria: debe ser texto'],
  ['crear_sujeto', { ...sujeto, desde: '2026-02-30' }, 'desde: debe ser una fecha válida en formato AAAA-MM-DD'],
  ['cambiar_condicion_fiscal', { ...sujeto, sujeto_id: id, desde: 'ayer' }, 'desde: debe ser una fecha válida'],
  ['invitar_contador', { sujeto_id: id, correo: 'correo sin arroba' }, 'correo: debe ser un correo electrónico válido'],
  ['aceptar_invitacion', { invitacion_id: '123' }, 'invitacion_id: debe ser un UUID válido'],
  ['cambiar_permisos_contador', { sujeto_id: id, usuario_id: id, permisos: ['editar'] },
    'permisos[0]: debe ser «ver» o «confirmar_propuestas» o «aprobar_cierre»'],
  ['cargar_plan_gastronomia', { libro_id: 3 }, 'libro_id: debe ser texto'],
  ['desactivar_cuenta', { libro_id: id }, 'cuenta_id: es obligatorio'],
  ['borrar_cuenta', { libro_id: id, cuenta_id: 'caja' }, 'cuenta_id: debe ser un UUID válido'],
  ['guardar_cotizacion_manual', { sujeto_id: id, fecha: '2026-01-01', valor_millonesimas: '1,5' },
    'valor_millonesimas: debe ser un entero'],
  ['registrar_asiento', { libro_id: id, tipo: 'manual', motivo: 'Venta ficticia', renglones: [] },
    'renglones: debe incluir al menos 2 elementos'],
  ['revertir_asiento', { asiento_id: id, fecha: '4/1/26' }, 'fecha: debe ser una fecha válida'],
  ['preparar_cierre', { libro_id: id, mes: '2026-01-04', resultado_control: 'ok' }, 'mes: debe ser el primer día del mes'],
  ['importar_archivo', { libro_id: id, cuenta_id: id, formato: 'csv_generico', nombre_archivo: 'caja.csv', huella: 'x', filas: [] },
    'huella: debe tener 64 caracteres hexadecimales'],
  ['corregir_propuesta', { propuesta_id: id }, 'contrapartida_id: es obligatorio'],
  ['aplicar_regla_pendientes', { libro_id: id, regla_id: id, huella_pendientes: 'x' }, 'huella_pendientes: debe tener 64 caracteres hexadecimales'],
  ['confirmar_grupo_regla', { libro_id: id, regla_id: id, contrapartida_id: id, sentido: 'salida', huella_grupo: 'a'.repeat(64), propuestas_ids: [id, id] },
    'propuestas_ids: no puede repetir movimientos'],
  ['confirmar_propuestas', { libro_id: id, propuestas: ['x'] }, 'propuestas[0]: debe ser un UUID válido'],
  ['cambiar_llave_ia', { libro_id: id, modo: 'abierta' }, 'modo: debe ser «modo_aprobacion» o «reglas_aprobadas»'],
] satisfies readonly [Parameters<typeof ejecutarComando>[1], object, string][])(
  '%s identifica el campo de la entrada (%s)',
  async (comando, datos, mensaje) => {
    await expect(ejecutarComando(actor, comando, id, datos)).rejects.toMatchObject({
      codigo: 'entrada', message: expect.stringContaining(mensaje),
    });
  },
);

test.each([
  ['renglones[0].cuenta_id: debe ser un UUID válido', () => registrarAsiento(actor, id, {
    libro_id: id, tipo: 'manual', motivo: 'Venta ficticia',
    renglones: [{ cuenta_id: 'caja', debe: '150' }, { cuenta_id: id, haber: '150' }],
  })],
  ['origen: debe ser «manual» o «automatica»', () => registrarCotizacion(actor, id, { origen: 'otra' })],
  ['valor: es obligatorio', () => registrarCotizacion(actor, id, { sujeto_id: id, fecha: '2026-01-01', origen: 'manual' })],
  ['mes: debe ser un mes válido en formato AAAA-MM', () => prepararCierre(actor, id, {
    libro_id: id, mes: '2026-13', resultado_control: 'ok',
  })],
  ['segundo_factor.codigo: debe tener 6 dígitos', () => aprobarCierre(actor, id, id, {
    segundo_factor: { factor_id: id, codigo: '123' },
  })],
  ['contenido: es obligatorio', () => importarArchivo(actor, id, {
    libro_id: id, cuenta_id: id, formato: 'csv_generico', nombre_archivo: 'caja.csv',
  })],
  ['La credencial dura como máximo 90 días', () => crearCredencialAsistente(actor, id, {
    sujeto_id: id, nombre: 'Prueba', dias: 91,
  })],
  ['credencial_id: debe ser un UUID válido', () => revocarCredencialAsistente(actor, id, id, 'asistente')],
  ['Idempotency-Key: es obligatorio', () => ejecutarComando(actor, 'crear_sujeto', null, sujeto)],
  ['comando: no se reconoce la operación solicitada', () => ejecutarComando(actor, 'toString' as never, id, sujeto)],
] satisfies readonly [string, () => unknown][])('explica %s antes de escribir', async (mensaje, probar) => {
  await expect(Promise.resolve().then<unknown>(() => probar())).rejects.toMatchObject({
    codigo: 'entrada', message: expect.stringContaining(mensaje),
  });
});

test('enumera campos inválidos sin repetir sus valores', async () => {
  await expect(ejecutarComando(actor, 'crear_sujeto', id, {
    ...sujeto, nombre: undefined, cuit: 'valor privado de ejemplo',
  })).rejects.toMatchObject({
    codigo: 'entrada',
    message: 'nombre: es obligatorio. cuit: debe tener 11 dígitos, con o sin guiones.',
  });
});
