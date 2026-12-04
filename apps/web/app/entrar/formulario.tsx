'use client';

import { useActionState } from 'react';
import { iniciarSesion } from '../../auth/acciones';

export function FormularioDeIngreso() {
  const [estado, ingresar, pendiente] = useActionState(iniciarSesion, {});
  return (
    <form className="formulario" action={ingresar} aria-busy={pendiente}>
      <div className="campo">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="username" autoCapitalize="none" maxLength={254} required />
      </div>
      <div className="campo">
        <label htmlFor="contrasena">Contraseña</label>
        <input id="contrasena" name="contrasena" type="password" autoComplete="current-password" required />
      </div>
      {estado.error && <p className="error" role="alert">{estado.error}</p>}
      <button className="boton boton--fuego" disabled={pendiente}>{pendiente ? 'Entrando…' : 'Entrar'}</button>
    </form>
  );
}
