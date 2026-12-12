'use client';

import { useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from 'react';
import { aplicarCambioCuit, errorDeCuit, formatearCuit, limpiarCuit, posicionEnCuitFormateado } from './cuit';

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
  const inputRef = useRef<HTMLInputElement>(null);

  const digitos = limpiarCuit(valor);
  const formateado = formatearCuit(digitos);
  const error = errorDeCuit(digitos, { requerido });
  // Con 11 dígitos inválidos avisa al instante; si faltan dígitos o está vacío, al salir o intentar enviar.
  const avisoVisible = error !== null && (digitos.length === 11 || tocado || mostrarError);
  const errorId = `${id}-error`;
  const describedBy = [ariaDescribedBy, avisoVisible ? errorId : null].filter(Boolean).join(' ') || undefined;

  function moverCursor(cantidadDigitosAntes: number, nuevoTotalDigitos: number) {
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el || document.activeElement !== el) return;
      const pos = posicionEnCuitFormateado(cantidadDigitosAntes, nuevoTotalDigitos);
      el.setSelectionRange(pos, pos);
    });
  }

  function manejarCambio(evento: ChangeEvent<HTMLInputElement>) {
    const crudo = evento.target.value;
    const cursor = evento.target.selectionStart ?? crudo.length;
    const { digitos: limpios, digitosAntesDelCursor } = aplicarCambioCuit(digitos, crudo, cursor);
    alCambiar(limpios);
    moverCursor(digitosAntesDelCursor, limpios.length);
  }

  function manejarTecla(evento: KeyboardEvent<HTMLInputElement>) {
    const el = evento.currentTarget;
    const inicio = el.selectionStart;
    const fin = el.selectionEnd;
    if (inicio === null || fin === null || inicio !== fin) return;

    if (evento.key === 'Backspace') {
      if (inicio === 0 || formateado[inicio - 1] !== '-') return;
      // Si el cursor está justo después de un guion, borra el dígito anterior para no trabarse.
      evento.preventDefault();
      const digitosAntes = formateado.slice(0, inicio).replace(/\D/g, '').length;
      if (digitosAntes === 0) return;
      const nuevos = digitos.slice(0, digitosAntes - 1) + digitos.slice(digitosAntes);
      alCambiar(nuevos);
      moverCursor(digitosAntes - 1, nuevos.length);
      return;
    }

    if (evento.key === 'Delete') {
      if (formateado[inicio] !== '-') return;
      // Si el cursor está justo antes de un guion, borra el dígito siguiente para no trabarse.
      evento.preventDefault();
      const digitosAntes = formateado.slice(0, inicio).replace(/\D/g, '').length;
      if (digitosAntes >= digitos.length) return;
      const nuevos = digitos.slice(0, digitosAntes) + digitos.slice(digitosAntes + 1);
      alCambiar(nuevos);
      moverCursor(digitosAntes, nuevos.length);
    }
  }

  const input = (
    <input
      ref={inputRef}
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder={placeholder}
      value={formateado}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      aria-invalid={avisoVisible || undefined}
      onChange={manejarCambio}
      onKeyDown={manejarTecla}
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
