'use client';

import type { CuentaGeneralTerceros } from '@finperz/motor';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';

import { CampoCuit } from '../empezar/campo-cuit';
import { errorDeCuit } from '../empezar/cuit';
import { crearTerceroAccion } from './acciones';
import { AvisoCuentaGeneral } from './aviso-general';
import { enlaceTercero, textos, type Rol } from './textos';

export type CuentaHabitual = { id: string; codigo: string; nombre: string };

export function AltaDeTercero({ rol, libro, general, cuentas }: {
  rol: Rol; libro: string; general: CuentaGeneralTerceros | null; cuentas: CuentaHabitual[];
}) {
  const t = textos[rol];
  const [f, setF] = useState({ nombre: '', cuit: '', contacto: '', habitual: '' });
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [intento, setIntento] = useState(false);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cerrojo = useRef(false);
  const formulario = useRef<HTMLFormElement>(null);
  const nombre = f.nombre.trim();
  const sinNombre = intento && !nombre;
  const elegida = cuentas.find((c) => c.id === f.habitual);

  // Otro dato es otro pedido: la clave se repite solo si se reintenta lo mismo.
  const cambiar = (dato: Partial<typeof f>) => { setF((antes) => ({ ...antes, ...dato })); setError(''); setClave(crypto.randomUUID()); };

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (cerrojo.current) return;
    setIntento(true);
    const falla = !nombre ? 'nombre' : errorDeCuit(f.cuit) ? 'cuit' : null;
    if (falla) { formulario.current?.querySelector<HTMLElement>(`#tercero-${falla}`)?.focus(); return; }
    cerrojo.current = true;
    setEnviando(true);
    setError('');
    const contacto = f.contacto.trim();
    // Si sale bien, la acción lleva a la ficha nueva y esta pantalla se va.
    const r = await crearTerceroAccion(clave, {
      libro_id: libro, rol, nombre, ...(f.cuit ? { cuit: f.cuit } : {}),
      ...(rol === 'cliente' && contacto ? { contacto } : {}),
      ...(rol === 'proveedor' && f.habitual ? { cuenta_compra_habitual_id: f.habitual } : {}),
    }).catch(() => ({ error: 'No pudimos guardar el cambio. Probá de nuevo.' }));
    if (!r?.error) return;
    setError(r.error);
    cerrojo.current = false;
    setEnviando(false);
  }

  return (
    <div className="terceros">
      <Link className="enlace terceros-enlace" href={enlaceTercero(rol, libro)}>← Volver a {t.plural}</Link>
      <header>
        <p className="etiqueta">/ {t.titulo} · Alta :</p>
        <h1 className="titulo">Nuevo {t.singular}</h1>
        <p className="ayuda">Con el nombre alcanza para empezar. Al guardar, finperz crea la ficha y su cuenta corriente en el plan de cuentas.</p>
      </header>
      <AvisoCuentaGeneral rol={rol} libro={libro} cuenta={general} />
      <div className="terceros-alta">
        <form className="tarjeta" ref={formulario} noValidate onSubmit={enviar}>
          <div className="campo">
            <label htmlFor="tercero-nombre">Nombre</label>
            <input id="tercero-nombre" type="text" autoComplete="off" maxLength={120} placeholder={t.ejemplo} value={f.nombre} aria-required="true"
              aria-invalid={sinNombre || undefined} aria-describedby={sinNombre ? 'tercero-nombre-error' : undefined}
              onChange={(e) => cambiar({ nombre: e.target.value })} />
            {sinNombre && <p className="error" id="tercero-nombre-error" role="alert">Poné el nombre para guardar.</p>}
          </div>
          <div className="terceros-par">
            <div className="campo">
              <label htmlFor="tercero-cuit">CUIT (opcional)</label>
              <CampoCuit id="tercero-cuit" valor={f.cuit} alCambiar={(cuit) => cambiar({ cuit })} mostrarError={intento} requerido={false} />
            </div>
            {rol === 'cliente' ? (
              <div className="campo">
                <label htmlFor="tercero-contacto">Contacto (opcional)</label>
                <input id="tercero-contacto" type="text" autoComplete="off" maxLength={200} placeholder="Teléfono o email" value={f.contacto}
                  onChange={(e) => cambiar({ contacto: e.target.value })} />
              </div>
            ) : (
              <div className="campo">
                <label htmlFor="tercero-habitual">Qué le comprás habitualmente (opcional)</label>
                <select id="tercero-habitual" value={f.habitual} onChange={(e) => cambiar({ habitual: e.target.value })}>
                  <option value="">Elegir después</option>
                  {cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre} ({c.codigo})</option>)}
                </select>
                {elegida && <p className="ayuda terceros-elegida">Elegiste: {elegida.nombre} ({elegida.codigo})</p>}
              </div>
            )}
          </div>
          {error && <p className="aviso aviso--alerta" role="alert">{error}</p>}
          <div className="acciones">
            <button type="submit" className="boton boton--tinta" disabled={enviando}>{enviando ? 'Guardando…' : `Guardar ${t.singular}`}</button>
            <Link className="boton boton--secundario" href={enlaceTercero(rol, libro)}>Cancelar</Link>
          </div>
        </form>
        <section className="tarjeta terceros-previa" aria-labelledby="cuenta-nueva">
          <p className="etiqueta">/ En el plan de cuentas :</p>
          <h2 id="cuenta-nueva">Su cuenta corriente se crea sola</h2>
          <div className="terceros-cuenta">
            {general && <p><code>{general.codigo}</code> · {general.nombre}</p>}
            <p><strong>Subcuenta nueva: {nombre || 'se crea al guardar'}</strong></p>
          </div>
          <p>{['Imputable', 'Pesos', 'Admite saldo a favor'].map((dato) => <span key={dato} className="terceros-marca">{dato}</span>)}</p>
          <p className="ayuda">
            {t.previa} se ordenan en esta cuenta. La cuenta madre queda solo como agrupadora y no recibe asientos. No tenés que crear ni elegir la cuenta en el plan.
          </p>
        </section>
      </div>
    </div>
  );
}
