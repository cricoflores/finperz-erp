'use client';

import { useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  aplicarCambioCuit,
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

  function rangoDeDigitos(el: HTMLInputElement): { inicio: number; fin: number; inicioDigitos: number; finDigitos: number } | null {
    const inicio = el.selectionStart;
    const fin = el.selectionEnd;
    if (inicio === null || fin === null) return null;
    const inicioDigitos = formateado.slice(0, inicio).replace(/\D/g, '').length;
    const finDigitos = formateado.slice(0, fin).replace(/\D/g, '').length;
    return { inicio, fin, inicioDigitos, finDigitos };
  }

  function manejarCambio(evento: ChangeEvent<HTMLInputElement>) {
    const crudo = evento.target.value;
    const cursor = evento.target.selectionStart ?? crudo.length;
    const { digitos: limpios, digitosAntesDelCursor } = aplicarCambioCuit(digitos, crudo, cursor);
    alCambiar(limpios);
    moverCursor(digitosAntesDelCursor, limpios.length);
  }

  function manejarPegado(evento: ClipboardEvent<HTMLInputElement>) {
    const rango = rangoDeDigitos(evento.currentTarget);
    if (!rango) return;
    evento.preventDefault();
    const texto = evento.clipboardData.getData('text');
    const resultado = reemplazarSeleccionCuit(digitos, rango.inicioDigitos, rango.finDigitos, texto);
    if (!resultado.cambiado) return;
    alCambiar(resultado.digitos);
    moverCursor(resultado.digitosAntesDelCursor, resultado.digitos.length);
  }

  function manejarTecla(evento: KeyboardEvent<HTMLInputElement>) {
    const rango = rangoDeDigitos(evento.currentTarget);
    if (!rango) return;
    const { inicio, fin, inicioDigitos, finDigitos } = rango;

    if (evento.key === 'Backspace') {
      if (inicio !== fin && inicioDigitos < finDigitos) {
        evento.preventDefault();
        const nuevos = digitos.slice(0, inicioDigitos) + digitos.slice(finDigitos);
        alCambiar(nuevos);
        moverCursor(inicioDigitos, nuevos.length);
        return;
      }
      if (inicio === 0 || (inicio === fin && formateado[inicio - 1] !== '-')) return;
      // Si el cursor está justo después de un guion (o seleccionó solo el guion), borra el dígito anterior.
      evento.preventDefault();
      if (inicioDigitos === 0) return;
      const nuevos = digitos.slice(0, inicioDigitos - 1) + digitos.slice(inicioDigitos);
      alCambiar(nuevos);
      moverCursor(inicioDigitos - 1, nuevos.length);
      return;
    }

    if (evento.key === 'Delete') {
      if (inicio !== fin && inicioDigitos < finDigitos) {
        evento.preventDefault();
        const nuevos = digitos.slice(0, inicioDigitos) + digitos.slice(finDigitos);
        alCambiar(nuevos);
        moverCursor(inicioDigitos, nuevos.length);
        return;
      }
      if (inicio === fin && formateado[inicio] !== '-') return;
      // Si el cursor está justo antes de un guion (o seleccionó solo el guion), borra el dígito siguiente.
      evento.preventDefault();
      if (inicioDigitos >= digitos.length) return;
      const nuevos = digitos.slice(0, inicioDigitos) + digitos.slice(inicioDigitos + 1);
      alCambiar(nuevos);
      moverCursor(inicioDigitos, nuevos.length);
      return;
    }

    if (evento.key.length === 1 && !evento.ctrlKey && !evento.metaKey && !evento.altKey) {
      evento.preventDefault();
      const resultado = reemplazarSeleccionCuit(digitos, inicioDigitos, finDigitos, evento.key);
      if (!resultado.cambiado) return;
      alCambiar(resultado.digitos);
      moverCursor(resultado.digitosAntesDelCursor, resultado.digitos.length);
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
      onPaste={manejarPegado}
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
