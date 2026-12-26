'use client';
import Link from 'next/link';
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from 'react';
import { cambiarPropinas } from '../configuracion/propinas/acciones';
import '../configuracion/propinas/estilos-propinas.css';
export function PreguntaPropinas({ libroId, negocio, mostrar = true }: { libroId: string; negocio: string; mostrar?: boolean }) {
  const [estado, accion, pendiente] = useActionState(cambiarPropinas, {});
  const [valor, setValor] = useState<'si' | 'no' | null>(null);
  const [respuesta, setRespuesta] = useState<'si' | 'no' | null>(null);
  const [claves] = useState(() => ({ si: crypto.randomUUID(), no: crypto.randomUUID() }));
  const errorRef = useRef<HTMLParagraphElement>(null);
  const enviandoRef = useRef(false);
  useEffect(() => {
    if (estado.ok) setRespuesta(valor);
  }, [estado, valor]);
  useEffect(() => {
    if (estado.error) errorRef.current?.focus();
  }, [estado]);
  useEffect(() => { if (!pendiente) enviandoRef.current = false; }, [pendiente]);
  const enviar = (evento: FormEvent<HTMLFormElement>) => {
    evento.preventDefault();
    if (pendiente || enviandoRef.current || !valor) return;
    const datos = new FormData(evento.currentTarget);
    enviandoRef.current = true;
    startTransition(() => accion(datos));
  };
  if (respuesta) {
    return (
      <section className="tarjeta pr-estado-pregunta" aria-labelledby="pr-unica-list">
        <div className="aviso pr-aviso-ok" role="status">
          <div><h2 id="pr-unica-list">Listo: guardamos tu respuesta</h2>
            <p>{negocio} quedó con las propinas <strong>{respuesta === 'si' ? 'activadas' : 'desactivadas'}</strong>. Esta pregunta no vuelve a aparecer y solo la ve la persona dueña.</p></div>
        </div>
        <div className="acciones"><Link className="boton boton--tinta" href={`/configuracion/propinas?libro=${encodeURIComponent(libroId)}`}>Ver Configuración › Propinas</Link></div>
      </section>
    );
  }
  if (!mostrar) return null;
  return (
    <section className="tarjeta pr-estado-pregunta" aria-labelledby="pr-unica-titulo">
      <div className="pr-estado-cab">
        <p className="etiqueta">/ UNA PREGUNTA · SOLO LA VE LA PERSONA DUEÑA :</p>
        <span className="pr-tag">Aparece una sola vez</span>
      </div>
      <h2 className="pr-estado-titulo" id="pr-unica-titulo">¿{negocio} maneja propinas?</h2>
      <p>No encontramos movimientos de propinas en esta empresa. Hasta que respondas, las propinas siguen igual que hoy.</p>
      <form onSubmit={enviar} className="pr-form">
        <input type="hidden" name="libro_id" value={libroId} /><input type="hidden" name="clave" value={valor ? claves[valor] : claves.si} />
        {estado.error && <p ref={errorRef} className="error" role="alert" tabIndex={-1}>{estado.error}</p>}
        <div className="pr-opciones" role="radiogroup" aria-label={`¿${negocio} maneja propinas?`}>
          <label className="pr-opcion">
            <input type="radio" name="activar" value="si" checked={valor === 'si'} disabled={pendiente} onChange={() => setValor('si')} />
            <span><strong>Sí, maneja propinas</strong><small>Habilitamos las cuentas y los avisos de propinas de la empresa.</small></span>
          </label>
          <label className="pr-opcion">
            <input type="radio" name="activar" value="no" checked={valor === 'no'} disabled={pendiente} onChange={() => setValor('no')} />
            <span><strong>No, no maneja propinas</strong><small>Ocultamos cuentas, preguntas y avisos de propinas. Podés activarlas cuando quieras.</small></span>
          </label>
        </div>
        <div className="acciones">
          <button type="submit" className="boton boton--tinta" disabled={!valor || pendiente}>{pendiente ? 'Guardando…' : 'Confirmar respuesta'}</button>
        </div>
      </form>
    </section>
  );
}
