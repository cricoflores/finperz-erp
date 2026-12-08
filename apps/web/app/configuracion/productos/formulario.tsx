'use client';

import { useActionState } from 'react';

import { resolverSugerenciaCombo } from './acciones';

export function DecisionCombo({ libroId, productoId }: { libroId: string; productoId: string }) {
  const [error, accion, enviando] = useActionState(resolverSugerenciaCombo, null);

  return (
    <form action={accion}>
      <input type="hidden" name="libro_id" value={libroId} />
      <input type="hidden" name="producto_id" value={productoId} />
      <div className="acciones acciones--tinta">
        <button className="boton boton--secundario boton--chico" name="decision" value="combo" disabled={enviando}>
          Es combo
        </button>
        <button className="boton boton--secundario boton--chico" name="decision" value="producto" disabled={enviando}>
          No es combo
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
