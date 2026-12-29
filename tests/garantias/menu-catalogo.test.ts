// Paridad del catálogo del menú web con el del motor (#245). Sin base ni datos.
import { describe, expect, test } from 'vitest';
import { CLAVES_MENU_OCULTABLES, CLAVES_MENU_RESERVADAS, SECCIONES_MENU, esGrupoMenu } from '../../apps/web/app/menu-catalogo';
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

  test('Plan de cuentas queda fijo en Configuración en lugar de Nueva cuenta, que sale del menú', () => {
    const configuracion = SECCIONES_MENU.find((seccion) => seccion.id === 'configuracion');
    expect(configuracion?.fija).toBe(true);
    expect(configuracion?.nodos.map((nodo) => ('etiqueta' in nodo ? nodo.etiqueta : ''))).toEqual([
      'Configuración de Fudo', 'Propinas', 'Plan de cuentas', 'Sucursales y turnos', 'Inicio del libro', 'Personalizar menú',
      'Reiniciar la empresa',
    ]);
    expect(configuracion?.nodos.find((nodo) => nodo.clave === 'plan-cuentas')).toMatchObject({
      clave: 'plan-cuentas', etiqueta: 'Plan de cuentas', fijo: true, ruta: '/plan-de-cuentas',
    });
    expect(configuracion?.nodos.find((nodo) => nodo.clave === 'medios-pago')).toMatchObject({
      clave: 'medios-pago', etiqueta: 'Configuración de Fudo', fijo: true, ruta: '/configuracion/fudo',
    });
    const contabilidad = SECCIONES_MENU.find((seccion) => seccion.id === 'contabilidad');
    expect(contabilidad?.nodos.some((nodo) => !esGrupoMenu(nodo) && nodo.clave === 'plan-cuentas')).toBe(false);
    expect(SECCIONES_MENU.some((seccion) => seccion.nodos.some((nodo) => !esGrupoMenu(nodo) && (nodo.clave as string) === 'nueva-cuenta'))).toBe(false);
    expect((ITEMS_MENU_OCULTABLES as readonly string[])).not.toContain('plan-cuentas');
    expect((ITEMS_MENU_RESERVADOS as readonly string[])).toContain('plan-cuentas');
    expect((ITEMS_MENU_RESERVADOS as readonly string[])).not.toContain('nueva-cuenta');
  });
});
