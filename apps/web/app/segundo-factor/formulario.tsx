'use client';

import { useActionState } from 'react';
import { prepararAutenticador, verificarAutenticador } from '../../auth/acciones';

export function SegundoFactor({ factorVerificado }: { factorVerificado?: string }) {
  const [estadoAlta, preparar, preparando] = useActionState(prepararAutenticador, {});
  const [estadoCodigo, verificar, verificando] = useActionState(verificarAutenticador, {});
  const factor = factorVerificado ?? estadoAlta.alta?.factor;

  return (
    <div className="segundo-factor">
      <h1 className="display">{factorVerificado ? 'Verificá el acceso.' : 'Configurá tu autenticador.'}</h1>
      <p className="indicacion">
        {factorVerificado
          ? 'Ingresá el código de 6 dígitos que muestra el autenticador de tu celular.'
          : 'Usá Google Authenticator, Microsoft Authenticator u otra app de autenticación. Escaneá el QR e ingresá el código de 6 dígitos que te muestre.'}
      </p>
      {estadoAlta.alta && (
        <img className="codigo-qr" src={estadoAlta.alta.qr} width={208} height={208}
          alt="Código QR para agregar finperz a tu autenticador" />
      )}
      {factor ? (
        <form className="formulario" action={verificar} aria-busy={verificando}>
          <input name="factor" type="hidden" value={factor} />
          <div className="campo">
            <label htmlFor="codigo">Código del autenticador</label>
            <input id="codigo" name="codigo" className="campo-codigo" inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" maxLength={6} required />
          </div>
          {estadoCodigo.error && <p className="error" role="alert">{estadoCodigo.error}</p>}
          <button className="boton boton--fuego" disabled={verificando}>{verificando ? 'Verificando…' : 'Verificar código'}</button>
        </form>
      ) : (
        <form className="formulario" action={preparar} aria-busy={preparando}>
          {estadoAlta.error && <p className="error" role="alert">{estadoAlta.error}</p>}
          <button className="boton boton--fuego" disabled={preparando}>{preparando ? 'Generando…' : 'Mostrar código QR'}</button>
        </form>
      )}
      <form className="volver" method="post" action="/acceso/salir">
        <button className="enlace">Volver al inicio de sesión</button>
      </form>
    </div>
  );
}
