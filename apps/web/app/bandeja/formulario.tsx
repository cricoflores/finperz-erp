'use client';

import { useActionState, useId, useState, type ReactNode } from 'react';
import { CamposActivos } from '../campos-activos';
import { revisar } from './acciones';
import { usePreguntaRegla } from './pregunta-regla';
import type { PendientesDeRegla } from './regla-pendientes';

export type Cuenta = { id: string; codigo: string; nombre: string; tipo_cuenta: string | null };
export type PersonaBandeja = {
  clave: string;
  tipo: 'socio' | 'beneficiario';
  id: string;
  nombre: string;
  es_titular: boolean;
  opciones: { valor: string; etiqueta: string }[];
};
type CampoRegla = 'proveedor' | 'comentario';

/** Avisa que el movimiento quedó resuelto, y si además hay que preguntar por una regla. */
export type AlResolver = (ensenada: boolean) => void;
type FormularioProps = { libroId: string; propuestaId: string; fecha: string; alResolver?: AlResolver };

export function FormularioRevision({ libroId, propuestaId, fecha, alEnsenar, alResolver, children }: FormularioProps & {
  alEnsenar?: (campos: FormData, pendientes: PendientesDeRegla) => void; children: ReactNode;
}) {
  const { limpiarAviso } = usePreguntaRegla();
  const [error, accion, enviando] = useActionState(async (previo: string | null, campos: FormData) => {
    const r = await revisar(previo, campos);
    if (typeof r === 'string') return r;
    // El renglón confirmado desaparece de la lista: la pregunta vive más arriba.
    if (r) alEnsenar?.(campos, r);
    if (!alResolver) limpiarAviso();
    alResolver?.(r !== null);
    return null;
  }, null);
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
      <CamposActivos className="bandeja-formulario" disabled={enviando}>
        {children}
      </CamposActivos>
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

export function RevisionDeCuenta({ cuentas, cuenta, proveedor, comentario, sentido, personas = [], ...formulario }: FormularioProps & {
  cuentas: Cuenta[]; cuenta: string | null; proveedor?: string | null; comentario?: string | null;
  sentido?: 'entrada' | 'salida'; personas?: PersonaBandeja[];
}) {
  const [panel, setPanel] = useState<'corregir' | 'ensenar' | 'persona' | null>(null);
  const [campo, setCampo] = useState<CampoRegla>(comentario ? 'comentario' : 'proveedor');
  const [personaClave, setPersonaClave] = useState('');
  const [clasificacion, setClasificacion] = useState('');
  const { preguntar } = usePreguntaRegla();
  const id = useId();
  const personaElegida = personas.find((p) => p.clave === personaClave) ?? null;
  const admitePersona = sentido === 'salida' && personas.length > 0;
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
        {admitePersona && (
          <button className="boton boton--secundario" type="button" aria-expanded={panel === 'persona'} aria-controls={id}
            onClick={() => setPanel(panel === 'persona' ? null : 'persona')}>Asignar a una persona</button>
        )}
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
        {panel === 'persona' && admitePersona && (
          <FormularioRevision {...formulario}>
            <div className="campo">
              <label htmlFor={`${id}-persona`}>Persona</label>
              <select
                id={`${id}-persona`}
                name="persona"
                value={personaClave}
                onChange={(e) => {
                  setPersonaClave(e.target.value);
                  setClasificacion('');
                }}
                required
              >
                <option value="">Elegí una persona</option>
                {personas.map((p) => (
                  <option key={p.clave} value={p.clave}>
                    {p.es_titular ? `${p.nombre} (titular)` : p.nombre}
                  </option>
                ))}
              </select>
            </div>
            {personaElegida && personaElegida.opciones.length > 0 && (
              <fieldset className="campo">
                <legend>¿Qué es esto para {personaElegida.nombre}?</legend>
                <div className="bandeja-botones">
                  {personaElegida.opciones.map((op) => (
                    <label key={op.valor}>
                      <input
                        type="radio"
                        name="clasificacion"
                        value={op.valor}
                        checked={clasificacion === op.valor}
                        onChange={(e) => setClasificacion(e.target.value)}
                        required
                      />{' '}
                      {op.etiqueta}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <BotonRevision accion="asignar_persona">Guardar y confirmar</BotonRevision>
          </FormularioRevision>
        )}
        {panel === 'ensenar' && (
          <FormularioRevision {...formulario} alEnsenar={(campos, pendientes) => {
            const destino = cuentas.find((c) => c.id === campos.get('cuenta'));
            preguntar({
              libroId: formulario.libroId, pendientes, contrapartidaId: String(campos.get('cuenta')), movimiento: (comentario || proveedor) ?? '',
              campo: campos.get('campo') as CampoRegla, texto: String(campos.get('texto')).trim(), sentido: sentido ?? 'salida',
              cuenta: destino ? `${destino.codigo} ${destino.nombre}` : 'la cuenta de la regla',
            });
          }}>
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
            <p className="ayuda">Se confirma este movimiento y la regla queda para las próximas importaciones. Si hay otros pendientes que coinciden, te preguntamos antes de cambiarlos.</p>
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
