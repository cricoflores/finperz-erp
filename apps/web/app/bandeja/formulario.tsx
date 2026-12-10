'use client';

import { useActionState, useId, useState, type ReactNode } from 'react';
import { revisar } from './acciones';

export type Cuenta = { id: string; codigo: string; nombre: string; tipo_cuenta: string | null };
type CampoRegla = 'proveedor' | 'comentario';

type FormularioProps = { libroId: string; propuestaId: string; fecha: string };

export function FormularioRevision({ libroId, propuestaId, fecha, children }: FormularioProps & { children: ReactNode }) {
  const [error, accion, enviando] = useActionState(revisar, null);
  const [clave, setClave] = useState('');
  return (
    <form action={accion} onSubmit={(evento) => {
      // La clave identifica el envío. Se genera al editar los datos o tomar otra decisión.
      const boton = (evento.nativeEvent as SubmitEvent).submitter;
      const valores = new FormData(evento.currentTarget, boton);
      const huella = JSON.stringify([...valores].filter(([campo]) => campo !== 'clave'));
      if (evento.currentTarget.dataset.ultimoEnvio !== huella) {
        evento.currentTarget.dataset.ultimoEnvio = huella;
        const campo = evento.currentTarget.elements.namedItem('clave') as HTMLInputElement;
        campo.value = crypto.randomUUID();
        setClave(campo.value);
      }
    }}>
      <input type="hidden" name="clave" value={clave} readOnly />
      <input type="hidden" name="libro_id" value={libroId} />
      <input type="hidden" name="propuesta_id" value={propuestaId} />
      <input type="hidden" name="fecha" value={fecha} />
      <fieldset className="bandeja-formulario" disabled={enviando}>
        {children}
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

function ElegirCuenta({ cuentas, actual, etiqueta = 'Cuenta' }: { cuentas: Cuenta[]; actual?: string | null; etiqueta?: string }) {
  const id = useId();
  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      <select id={id} name="cuenta" defaultValue={actual ?? ''} required>
        <option value="">Elegí una cuenta</option>
        {cuentas.map((cuenta) => <option key={cuenta.id} value={cuenta.id}>{cuenta.codigo} {cuenta.nombre}</option>)}
      </select>
    </div>
  );
}

export function RevisionDeCuenta({ cuentas, cuenta, proveedor, comentario, ...formulario }: FormularioProps & {
  cuentas: Cuenta[]; cuenta: string | null; proveedor?: string | null; comentario?: string | null;
}) {
  const [panel, setPanel] = useState<'corregir' | 'ensenar' | null>(null);
  const [campo, setCampo] = useState<CampoRegla>(comentario ? 'comentario' : 'proveedor');
  const id = useId();
  return (
    <>
      <div className="bandeja-botones">
        {cuenta && (
          <FormularioRevision {...formulario}>
            <BotonRevision accion="confirmar">Confirmar</BotonRevision>
          </FormularioRevision>
        )}
        <button className="boton boton--secundario" type="button" aria-expanded={panel === 'corregir'} aria-controls={id}
          onClick={() => setPanel(panel === 'corregir' ? null : 'corregir')}>Corregir</button>
        {(proveedor || comentario) && (
          <button className="boton boton--secundario" type="button" aria-expanded={panel === 'ensenar'} aria-controls={id}
            onClick={() => setPanel(panel === 'ensenar' ? null : 'ensenar')}>Enseñar una regla</button>
        )}
      </div>
      <div id={id} hidden={panel === null}>
        {panel === 'corregir' && (
          <FormularioRevision {...formulario}>
            <ElegirCuenta cuentas={cuentas} actual={cuenta} />
            <BotonRevision accion="corregir">Guardar y confirmar</BotonRevision>
          </FormularioRevision>
        )}
        {panel === 'ensenar' && (
          <FormularioRevision {...formulario}>
            <div className="campo">
              <label htmlFor={`${id}-campo`}>Cuando</label>
              <select id={`${id}-campo`} name="campo" value={campo} onChange={(e) => setCampo(e.target.value as CampoRegla)}>
                {comentario && <option value="comentario">El comentario contiene</option>}
                {proveedor && <option value="proveedor">El proveedor es</option>}
              </select>
            </div>
            <div className="campo">
              <label htmlFor={`${id}-texto`}>{campo === 'proveedor' ? 'Proveedor' : 'Texto del comentario'}</label>
              {campo === 'proveedor'
                ? <input id={`${id}-texto`} name="texto" value={proveedor ?? ''} readOnly />
                : <input id={`${id}-texto`} name="texto" minLength={2} maxLength={120} required />}
            </div>
            <ElegirCuenta cuentas={cuentas} actual={cuenta} etiqueta="Va a la cuenta" />
            <p className="ayuda">La regla se usa desde la próxima importación.</p>
            <BotonRevision accion="ensenar">Guardar la regla y confirmar</BotonRevision>
          </FormularioRevision>
        )}
      </div>
    </>
  );
}

export function BotonRevision({ accion, children, secundario = false }: { accion: string; children: ReactNode; secundario?: boolean }) {
  return (
    <button className={`boton boton--${secundario ? 'secundario' : 'tinta'}`} name="accion" value={accion}>{children}</button>
  );
}

export function ElegirCliente({ cuentas }: { cuentas: Cuenta[] }) {
  return <ElegirCuenta cuentas={cuentas} etiqueta="Cuenta del cliente" />;
}

export function CostoConsumo() {
  const id = useId();
  return (
    <div className="campo">
      <label htmlFor={id}>Costo en pesos</label>
      <input id={id} name="costo" inputMode="decimal" required />
    </div>
  );
}
