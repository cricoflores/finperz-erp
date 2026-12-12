'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type ReactNode,
} from 'react';
import {
  aplicarCambioCuit,
  aplicarEntradaCuit,
  errorDeCuit,
  formatearCuit,
  limpiarCuit,
  posicionEnCuitFormateado,
  reemplazarSeleccionCuit,
} from './cuit';

type PropsCampoCuit = {
  id: string;
  valor: string;
  alCambiar: (digitosSinGuiones: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  mostrarError?: boolean;
  requerido?: boolean;
  juntoA?: ReactNode;
};

export function CampoCuit({
  id,
  valor,
  alCambiar,
  placeholder = '20-00000000-0',
  ariaLabel,
  ariaDescribedBy,
  mostrarError = false,
  requerido = false,
  juntoA,
}: PropsCampoCuit) {
  const [tocado, marcarTocado] = useState(false);
  const [textoComposicion, definirTextoComposicion] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cursorPendienteRef = useRef<{ digitosAntes: number; total: number } | null>(null);
  const composicionRef = useRef<{ digitos: string; inicioDigitos: number; finDigitos: number } | null>(null);

  const digitos = limpiarCuit(valor);
  const formateado = formatearCuit(digitos);
  const error = errorDeCuit(digitos, { requerido });
  // Con 11 dígitos inválidos avisa al instante; si faltan dígitos o está vacío, al salir o intentar enviar.
  const avisoVisible = error !== null && (digitos.length === 11 || tocado || mostrarError);
  const errorId = `${id}-error`;
  const describedBy = [ariaDescribedBy, avisoVisible ? errorId : null].filter(Boolean).join(' ') || undefined;

  const estadoRef = useRef({ digitos, formateado, alCambiar });
  useLayoutEffect(() => {
    estadoRef.current = { digitos, formateado, alCambiar };
  }, [digitos, formateado, alCambiar]);

  // Posiciona el cursor de forma sincrónica justo después de que React actualiza el valor en el DOM.
  useLayoutEffect(() => {
    const pendiente = cursorPendienteRef.current;
    if (!pendiente) return;
    cursorPendienteRef.current = null;
    const el = inputRef.current;
    if (!el || document.activeElement !== el) return;
    const pos = posicionEnCuitFormateado(pendiente.digitosAntes, pendiente.total);
    el.setSelectionRange(pos, pos);
  }, [formateado, textoComposicion]);

  // Un solo punto de entrada para toda edición interactiva (tecla, insertText, pegado, dictado y borrado).
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;

    function manejarAntesDeEntrada(evento: InputEvent) {
      if (composicionRef.current !== null || evento.isComposing || !evento.cancelable) return;
      const objetivo = evento.currentTarget as HTMLInputElement;
      const inicio = objetivo.selectionStart;
      const fin = objetivo.selectionEnd;
      if (inicio === null || fin === null) return;

      const { digitos: actual, formateado: textoActual, alCambiar: emitir } = estadoRef.current;
      const inicioDigitos = textoActual.slice(0, inicio).replace(/\D/g, '').length;
      const finDigitos = textoActual.slice(0, fin).replace(/\D/g, '').length;
      const texto = evento.data ?? evento.dataTransfer?.getData('text/plain') ?? '';

      const resultado = aplicarEntradaCuit(actual, inicioDigitos, finDigitos, evento.inputType, texto);
      if (!resultado.manejado) return;
      evento.preventDefault();
      if (!resultado.cambiado) return;
      const nuevoFormateado = formatearCuit(resultado.digitos);
      const pos = posicionEnCuitFormateado(resultado.digitosAntesDelCursor, resultado.digitos.length);
      if (resultado.digitos === actual) {
        // Optimización: evita re-emitir cuando el reemplazo produce los mismos dígitos; igualmente colapsa la selección.
        cursorPendienteRef.current = null;
        objetivo.setSelectionRange(pos, pos);
        return;
      }
      estadoRef.current = { digitos: resultado.digitos, formateado: nuevoFormateado, alCambiar: emitir };
      cursorPendienteRef.current = { digitosAntes: resultado.digitosAntesDelCursor, total: resultado.digitos.length };
      // Actualiza DOM y cursor de inmediato para que teclas repetidas rápidas lean el estado nuevo antes del próximo render.
      objetivo.value = nuevoFormateado;
      objetivo.setSelectionRange(pos, pos);
      emitir(resultado.digitos);
    }

    el.addEventListener('beforeinput', manejarAntesDeEntrada);
    return () => el.removeEventListener('beforeinput', manejarAntesDeEntrada);
  }, []);

  // Composición de teclado (IME): insertCompositionText no es cancelable, así que se guarda la selección inicial
  // y al confirmar se reemplaza solo el rango original conservando los dígitos fuera de la selección.
  function manejarInicioComposicion(evento: CompositionEvent<HTMLInputElement>) {
    const objetivo = evento.currentTarget;
    const { digitos: actual, formateado: textoActual } = estadoRef.current;
    const inicio = objetivo.selectionStart ?? textoActual.length;
    const fin = objetivo.selectionEnd ?? inicio;
    composicionRef.current = {
      digitos: actual,
      inicioDigitos: textoActual.slice(0, inicio).replace(/\D/g, '').length,
      finDigitos: textoActual.slice(0, fin).replace(/\D/g, '').length,
    };
  }

  function manejarFinComposicion(evento: CompositionEvent<HTMLInputElement>) {
    const origen = composicionRef.current;
    composicionRef.current = null;
    definirTextoComposicion(null);
    if (!origen) return;
    const objetivo = evento.currentTarget;
    const resultado = reemplazarSeleccionCuit(origen.digitos, origen.inicioDigitos, origen.finDigitos, evento.data ?? '');
    const nuevoFormateado = formatearCuit(resultado.digitos);
    const pos = posicionEnCuitFormateado(resultado.digitosAntesDelCursor, resultado.digitos.length);
    estadoRef.current = { digitos: resultado.digitos, formateado: nuevoFormateado, alCambiar };
    cursorPendienteRef.current = { digitosAntes: resultado.digitosAntesDelCursor, total: resultado.digitos.length };
    objetivo.value = nuevoFormateado;
    objetivo.setSelectionRange(pos, pos);
    if (resultado.digitos !== origen.digitos) {
      alCambiar(resultado.digitos);
    }
  }

  // Respaldo para cambios directos del valor sin beforeinput (p. ej. relleno programático o autocompletado sin evento).
  function manejarCambio(evento: ChangeEvent<HTMLInputElement>) {
    if (composicionRef.current !== null) {
      definirTextoComposicion(evento.target.value);
      return;
    }
    const crudo = evento.target.value;
    const { digitos: actual, alCambiar: emitir } = estadoRef.current;
    const { digitos: limpios, digitosAntesDelCursor } = aplicarCambioCuit(actual, crudo);
    if (limpios === actual) {
      cursorPendienteRef.current = null;
      const formateadoActual = formatearCuit(actual);
      if (evento.target.value !== formateadoActual) {
        evento.target.value = formateadoActual;
      }
      return;
    }
    estadoRef.current = { digitos: limpios, formateado: formatearCuit(limpios), alCambiar: emitir };
    cursorPendienteRef.current = { digitosAntes: digitosAntesDelCursor, total: limpios.length };
    emitir(limpios);
  }

  const input = (
    <input
      ref={inputRef}
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder={placeholder}
      value={textoComposicion ?? formateado}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      aria-invalid={avisoVisible || undefined}
      onChange={manejarCambio}
      onCompositionStart={manejarInicioComposicion}
      onCompositionEnd={manejarFinComposicion}
      onBlur={() => marcarTocado(true)}
    />
  );

  return (
    <>
      {juntoA ? <div className="agregar agregar--ancho">{input}{juntoA}</div> : input}
      {avisoVisible && <p className="error" id={errorId} role="alert">{error}</p>}
    </>
  );
}
