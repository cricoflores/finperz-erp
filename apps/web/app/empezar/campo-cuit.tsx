'use client';

import {
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  errorDeCuit,
  formatearCuit,
  limpiarCuit,
  posicionEnCuitFormateado,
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
  const [ajusteCursor, reubicarCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const cursorPendienteRef = useRef<{ digitosAntes: number; total: number } | null>(null);

  const digitos = limpiarCuit(valor);
  const formateado = formatearCuit(digitos);
  const error = errorDeCuit(digitos, { requerido });
  // Con 11 o más dígitos inválidos avisa al instante; si faltan dígitos o está vacío, al salir o intentar enviar.
  const avisoVisible = error !== null && (digitos.length >= 11 || tocado || mostrarError);
  const errorId = `${id}-error`;
  const describedBy = [ariaDescribedBy, avisoVisible ? errorId : null].filter(Boolean).join(' ') || undefined;

  // Posiciona el cursor de forma sincrónica justo después de que React actualiza el valor en el DOM.
  useLayoutEffect(() => {
    const pendiente = cursorPendienteRef.current;
    if (!pendiente) return;
    cursorPendienteRef.current = null;
    const el = inputRef.current;
    if (!el || document.activeElement !== el) return;
    const pos = posicionEnCuitFormateado(pendiente.digitosAntes, pendiente.total);
    el.setSelectionRange(pos, pos);
  }, [formateado, ajusteCursor]);

  // Salta los guiones automáticos al borrar con Retroceso o Suprimir para no trabarse.
  function manejarTecla(evento: KeyboardEvent<HTMLInputElement>) {
    if (evento.key !== 'Backspace' && evento.key !== 'Delete') return;
    const objetivo = evento.currentTarget;
    const inicio = objetivo.selectionStart;
    const fin = objetivo.selectionEnd;
    if (inicio === null || fin === null || inicio !== fin) return;
    if (evento.key === 'Backspace' && inicio > 0 && objetivo.value[inicio - 1] === '-') {
      objetivo.setSelectionRange(inicio - 1, inicio - 1);
    } else if (evento.key === 'Delete' && inicio < objetivo.value.length && objetivo.value[inicio] === '-') {
      objetivo.setSelectionRange(inicio + 1, inicio + 1);
    }
  }

  function aplicarValorCrudo(crudo: string, cursorCrudo: number) {
    const digitosAntes = crudo.slice(0, cursorCrudo).replace(/\D/g, '').length;
    const limpios = limpiarCuit(crudo);
    cursorPendienteRef.current = { digitosAntes, total: limpios.length };
    if (limpios === digitos) {
      // Si los dígitos no cambiaron (p. ej. pegar "06" sobre "0-6"), React restaura el valor formateado
      // y el navegador manda el cursor al final: reubicamos el cursor tras lo editado.
      reubicarCursor((n) => n + 1);
      return;
    }
    alCambiar(limpios);
  }

  function manejarCambio(evento: ChangeEvent<HTMLInputElement>) {
    if (textoComposicion !== null) {
      definirTextoComposicion(evento.target.value);
      return;
    }
    aplicarValorCrudo(evento.target.value, evento.target.selectionStart ?? evento.target.value.length);
  }

  function manejarFinComposicion(evento: CompositionEvent<HTMLInputElement>) {
    definirTextoComposicion(null);
    const crudo = evento.currentTarget.value;
    aplicarValorCrudo(crudo, evento.currentTarget.selectionStart ?? crudo.length);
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
      onKeyDown={manejarTecla}
      onChange={manejarCambio}
      onCompositionStart={(evento) => definirTextoComposicion(evento.currentTarget.value)}
      onCompositionEnd={manejarFinComposicion}
      onDragStart={(evento) => evento.preventDefault()}
      onDrop={(evento) => evento.preventDefault()}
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
