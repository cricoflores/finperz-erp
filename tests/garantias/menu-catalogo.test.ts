// Paridad del catálogo del menú web con el del motor (#245). Sin base ni datos.
import { describe, expect, test } from 'vitest';
import { CLAVES_MENU_OCULTABLES, CLAVES_MENU_RESERVADAS } from '../../apps/web/app/menu-catalogo';
import { ITEMS_MENU_OCULTABLES, ITEMS_MENU_RESERVADOS } from '../../packages/motor/src/menu';

describe('catálogo del menú web ↔ motor', () => {
  test('ocultables y reservadas coinciden, sin duplicados ni cruces', () => {
    expect(new Set(CLAVES_MENU_OCULTABLES).size, 'ocultables sin duplicados').toBe(CLAVES_MENU_OCULTABLES.length);
    expect(new Set(CLAVES_MENU_RESERVADAS).size, 'reservadas sin duplicados').toBe(CLAVES_MENU_RESERVADAS.length);
    expect([...CLAVES_MENU_OCULTABLES].sort()).toEqual([...ITEMS_MENU_OCULTABLES].sort());
    expect([...CLAVES_MENU_RESERVADAS].sort()).toEqual([...ITEMS_MENU_RESERVADOS].sort());
    const reservadas = new Set<string>(CLAVES_MENU_RESERVADAS);
    expect(CLAVES_MENU_OCULTABLES.filter((clave) => reservadas.has(clave))).toEqual([]);
  });
});
