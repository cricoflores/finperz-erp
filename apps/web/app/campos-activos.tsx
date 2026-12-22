'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import './campos-activos.css';

const sinCambios = () => () => {};

// Deshabilita los campos del HTML que manda el servidor hasta que React toma el formulario (#208).
// Lo que se monta después de un clic ya nace activo, sin parpadeo.
// `disabled` suma la regla propia del formulario (por ejemplo, un envío en curso).
export function CamposActivos({ children, className = 'campos-activos', disabled = false }: {
  children: ReactNode; className?: string; disabled?: boolean;
}) {
  const activo = useSyncExternalStore(sinCambios, () => true, () => false);
  return (
    <fieldset className={className} disabled={!activo || disabled} data-en-espera={activo ? undefined : ''}>
      {children}
    </fieldset>
  );
}
