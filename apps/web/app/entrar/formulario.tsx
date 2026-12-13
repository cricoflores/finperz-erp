'use client';

import { useActionState } from 'react';
import { iniciarSesion, iniciarSesionConGoogle } from '../../auth/acciones';

type Props = {
  googleHabilitado?: boolean;
  errorInicial?: string;
};

export function FormularioDeIngreso({ googleHabilitado = false, errorInicial }: Props) {
  const [estado, ingresar, pendiente] = useActionState(iniciarSesion, {});
  const errorVisible = estado.error ?? errorInicial;

  return (
    <div className="acceso-bloque">
      <form className="formulario" action={ingresar} aria-busy={pendiente}>
        <div className="campo">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="username" autoCapitalize="none" maxLength={254} required />
        </div>
        <div className="campo">
          <label htmlFor="contrasena">Contraseña</label>
          <input id="contrasena" name="contrasena" type="password" autoComplete="current-password" required />
        </div>
        {errorVisible && <p className="error" role="alert">{errorVisible}</p>}
        <button className="boton boton--fuego" disabled={pendiente}>{pendiente ? 'Entrando…' : 'Entrar'}</button>
      </form>

      <div className="acceso-alternativo">
        {googleHabilitado ? (
          <form className="formulario" action={iniciarSesionConGoogle}>
            <button type="submit" className="boton boton--secundario">Ingresar con Google</button>
          </form>
        ) : (
          <div className="acceso-alternativo__pendiente">
            <button
              type="button"
              className="boton boton--secundario"
              disabled
              aria-describedby="google-proximamente"
            >
              Ingresar con Google
            </button>
            <p id="google-proximamente" className="indicacion">Próximamente</p>
          </div>
        )}
      </div>
    </div>
  );
}
