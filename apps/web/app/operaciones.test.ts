import { randomUUID } from 'node:crypto';
import type { ActorOperacion } from '@finperz/motor';
import { expect, test } from 'vitest';

import { herramientasMcp, operarEnApp } from './operaciones';

const id = randomUUID();
const actor: ActorOperacion = {
  id, contexto: { actor_tipo: 'persona', canal: 'app' },
  async confirmarSegundoFactor() { throw new Error('La entrada inválida no debe llegar a Auth.'); },
};

test.each([
  [{}, undefined, 'Idempotency-Key: es obligatorio.'],
  [{}, 'llave', 'Idempotency-Key: debe ser un UUID válido.'],
  [{ libro_id: id, mes: '2026-01' }, id, 'resultado_control: es obligatorio.'],
  [{ libro_id: id, mes: '2026-01', resultado_control: 'ok', canal: 'mcp' }, id, 'canal: no se admite este campo.'],
])('la app identifica el error de entrada (%s)', (datos, clave, mensaje) => {
  expect(() => operarEnApp(actor, 'preparar_cierre', datos, clave)).toThrow(mensaje);
});

test('descartar un cierre preparado no se expone al asistente por MCP', () => {
  expect(Object.keys(herramientasMcp)).not.toContain('descartar_cierre_preparado');
});
