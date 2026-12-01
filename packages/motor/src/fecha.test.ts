import { expect, test } from 'vitest';

import { hoyEnArgentina } from './fecha';

test('a las 22:30 de Argentina sigue vigente el día argentino', () => {
  expect(hoyEnArgentina(new Date('2026-04-01T01:30:00Z'))).toBe('2026-03-31');
  expect(hoyEnArgentina(new Date('2026-04-01T03:00:00Z'))).toBe('2026-04-01');
});
