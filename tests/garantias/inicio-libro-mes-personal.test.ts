// #389: si no se pueden leer los meses cerrados de Mis finanzas, la vista previa avisa en vez de callarse.
import { expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ consultar: vi.fn(), cerrados: vi.fn() }));
vi.mock('@finperz/motor', () => ({
  consultarMisFinanzas: (...args: unknown[]) => mocks.consultar(...args),
  listarMesesCerrados: (...args: unknown[]) => mocks.cerrados(...args),
}));

import { avisosMesPersonalCerrado, AVISO_MESES_SIN_REVISAR } from '../../apps/web/app/configuracion/inicio-libro/mes-personal';

const vista = {
  mis_finanzas: [{ concepto: 'inversión', cuenta: 'Inversión en Café Ejemplo', antes_centavos: '0', despues_centavos: '0', fecha: '2026-10-01' }],
} as never;

test('si falla la consulta de Mis finanzas devuelve el aviso para revisar la fecha antes de confirmar', async () => {
  mocks.consultar.mockRejectedValueOnce(new Error('falla simulada'));
  await expect(avisosMesPersonalCerrado({} as never, vista)).resolves.toEqual([AVISO_MESES_SIN_REVISAR]);
});

test('si falla la lectura de meses cerrados también devuelve el aviso', async () => {
  mocks.consultar.mockResolvedValueOnce({ libro_id: 'personal-1' });
  mocks.cerrados.mockRejectedValueOnce(new Error('falla simulada'));
  await expect(avisosMesPersonalCerrado({} as never, vista)).resolves.toEqual([AVISO_MESES_SIN_REVISAR]);
});
