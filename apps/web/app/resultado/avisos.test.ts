import type { EstadoResultados } from '@finperz/motor';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { AvisosResultado } from './avisos';

// #268, criterio 5: un aviso que la pantalla todavía no conoce se muestra igual, con texto y sin su código.
it('muestra los avisos desconocidos con el texto del motor o, si no trae, con uno propio', () => {
  const estado = {
    libro_id: '00000000-0000-4000-8000-000000000268', moneda: 'ARS', sucursales: [], turnos: [],
    meses: [{
      mes: '2026-11', renglones: [], estado_periodo: 'abierto', margen_decimas: '100',
      avisos: [{ codigo: 'aviso_futuro', mensaje: 'Aviso inventado del motor.' }, { codigo: 'otro_futuro', mensaje: '' }],
    }],
  } as unknown as EstadoResultados;
  const pagina = renderToStaticMarkup(createElement(AvisosResultado, { estado }));
  expect(pagina).toContain('2 avisos');
  expect(pagina).toContain('Aviso inventado del motor.');
  expect(pagina).toContain('Hay algo para revisar en este mes');
  expect(pagina).not.toContain('_futuro');
});
