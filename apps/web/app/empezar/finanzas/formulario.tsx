'use client';

import { useActionState, useId, useState } from 'react';
import { CamposActivos } from '../../campos-activos';
import { responderFinanzas } from '../acciones';
import { Acciones, Errores, ListaDeNombres, Opciones } from '../controles';
import type { Cuenta, Finanzas } from '../cuestionario';

type TipoMixto = 'banco' | 'billetera' | 'tarjeta';
const nombreDelTipo: Record<TipoMixto, string> = { banco: 'Banco', billetera: 'Billetera', tarjeta: 'Tarjeta' };

const clave = (c: Cuenta) => `${c.tipo}\u0000${c.nombre}`;
const delTipo = (cuentas: Cuenta[], tipo: Cuenta['tipo']) => cuentas.filter((c) => c.tipo === tipo).map((c) => c.nombre);

export function FormularioFinanzas({ guardadas }: { guardadas: Finanzas | null }) {
  const [estado, enviar, pendiente] = useActionState(responderFinanzas, {});
  const base = useId();
  const [lleva, elegirLleva] = useState<'si' | 'no' | null>(guardadas ? (guardadas.lleva_finanzas_personales ? 'si' : 'no') : null);
  const [personales, cambiarPersonales] = useState<Cuenta[]>(guardadas?.cuentas_personales ?? []);
  const personalesClaves = new Set(personales.map(clave));
  // Las cuentas de uso mixto que ya eran personales se marcan; las demás son propias de esta pregunta.
  const [mixtas, cambiarMixtas] = useState<Cuenta[]>(guardadas?.uso_mixto ?? []);
  const [usa, elegirUsa] = useState<'si' | 'no' | null>(guardadas ? (guardadas.uso_mixto.length ? 'si' : 'no') : null);
  const [tipoNuevo, elegirTipoNuevo] = useState<TipoMixto>('tarjeta');
  const [nombreNuevo, escribirNombreNuevo] = useState('');

  const personalesVigentes = lleva === 'si' ? personales : [];
  const candidatas = personalesVigentes.filter((c) => c.tipo !== 'inversion');
  const candidatasClaves = new Set(candidatas.map(clave));
  const propias = mixtas.filter((c) => !candidatasClaves.has(clave(c)));
  const marcadas = new Set(mixtas.map(clave));

  function cambiarLista(tipo: Cuenta['tipo'], nombres: string[]) {
    const otras = personales.filter((c) => c.tipo !== tipo);
    const nuevas = nombres.map((n) => ({ tipo, nombre: n }));
    cambiarPersonales([...otras, ...nuevas]);
    const quedan = new Set(nuevas.map(clave));
    // Si se quita una cuenta personal, deja de estar marcada como de uso mixto.
    cambiarMixtas(mixtas.filter((m) => m.tipo !== tipo || quedan.has(clave(m)) || !personalesClaves.has(clave(m))));
  }
  function marcar(cuenta: Cuenta, activa: boolean) {
    cambiarMixtas(activa ? [...mixtas, cuenta] : mixtas.filter((m) => clave(m) !== clave(cuenta)));
  }
  function agregarPropia() {
    const nuevo = nombreNuevo.trim();
    if (!nuevo) return;
    const cuenta = { tipo: tipoNuevo, nombre: nuevo };
    if (!marcadas.has(clave(cuenta))) cambiarMixtas([...mixtas, cuenta]);
    escribirNombreNuevo('');
  }

  const datos = JSON.stringify({
    lleva_finanzas_personales: lleva === 'si',
    cuentas_personales: personalesVigentes,
    uso_mixto: usa === 'si' ? mixtas : [],
  });

  return (
    <form className="formulario" action={enviar} aria-busy={pendiente} noValidate>
      <CamposActivos>
      <input type="hidden" name="datos" value={datos} />
      <Opciones leyenda="¿Llevás tus finanzas personales?" oculta nombre="lleva-personales" valor={lleva}
        alElegir={elegirLleva}
        opciones={[
          { valor: 'si', titulo: 'Sí', detalle: 'Te pregunto qué cuentas y tarjetas tenés.' },
          { valor: 'no', titulo: 'Por ahora no', detalle: 'Lo podés sumar cuando quieras.' },
        ]} />

      {lleva === 'si' && (
        <>
          <div className="tarjeta">
            <ListaDeNombres id={`${base}-bancos`} etiqueta="Bancos" ejemplo="Ej.: Banco Norte" valores={delTipo(personales, 'banco')}
              alCambiar={(v) => cambiarLista('banco', v)} />
            <ListaDeNombres id={`${base}-billeteras`} etiqueta="Billeteras virtuales" ejemplo="Ej.: Billetera Ejemplo"
              valores={delTipo(personales, 'billetera')} alCambiar={(v) => cambiarLista('billetera', v)} />
            <ListaDeNombres id={`${base}-inversion`} etiqueta="Cuentas de inversión" ejemplo="Ej.: Fondo común Ejemplo"
              valores={delTipo(personales, 'inversion')} alCambiar={(v) => cambiarLista('inversion', v)} />
            <ListaDeNombres id={`${base}-tarjetas`} etiqueta="Tarjetas de crédito" ejemplo="Ej.: Visa Banco Norte"
              valores={delTipo(personales, 'tarjeta')} alCambiar={(v) => cambiarLista('tarjeta', v)} />
          </div>
          <p className="aviso">
            Por ahora guardamos estas cuentas y las usamos para la plata que pasa entre vos y el negocio (cuenta particular del
            titular). El libro personal completo llega en una versión que viene.
          </p>
        </>
      )}

      <h2 className="subtitulo">Lo tuyo y lo del negocio</h2>
      <Opciones leyenda="¿Usás alguna cuenta o tarjeta personal también para el negocio?" nombre="usa-mixtas" valor={usa}
        alElegir={elegirUsa}
        opciones={[
          { valor: 'si', titulo: 'Sí', detalle: 'Una cuenta, billetera o tarjeta mía paga o cobra cosas del negocio.' },
          { valor: 'no', titulo: 'No', detalle: 'Lo mío y lo del negocio van separados.' },
        ]} />

      {usa === 'si' && (
        <div className="campo">
          <p className="ayuda">{candidatas.length ? 'Marcá las que correspondan o agregá otra.' : 'Agregala acá: no hace falta que lleves tus finanzas personales.'}</p>
          {(candidatas.length > 0 || propias.length > 0) && (
            <div className="verificaciones" role="group" aria-label="Cuentas de uso mixto">
              {candidatas.map((c) => (
                <label key={clave(c)}>
                  <input type="checkbox" checked={marcadas.has(clave(c))} onChange={(evento) => marcar(c, evento.target.checked)} />
                  {' '}{c.nombre}
                </label>
              ))}
              {propias.map((c) => (
                <label key={clave(c)} className="propia">
                  <input type="checkbox" checked disabled />
                  <span>{`${c.nombre} · ${nombreDelTipo[c.tipo as TipoMixto].toLowerCase()}`}</span>
                  <button type="button" aria-label={`Quitar ${c.nombre}`} onClick={() => marcar(c, false)}>×</button>
                </label>
              ))}
            </div>
          )}
          <div className="agregar agregar--ancho">
            <label className="solo-lectores" htmlFor={`${base}-tipo`}>Tipo</label>
            <select id={`${base}-tipo`} value={tipoNuevo} onChange={(evento) => elegirTipoNuevo(evento.target.value as TipoMixto)}>
              <option value="tarjeta">Tarjeta</option><option value="banco">Banco</option><option value="billetera">Billetera</option>
            </select>
            <label className="solo-lectores" htmlFor={`${base}-nombre`}>Nombre de la cuenta o tarjeta</label>
            <input id={`${base}-nombre`} type="text" placeholder="Ej.: Tarjeta Visa personal" value={nombreNuevo} maxLength={80}
              autoComplete="off" onChange={(evento) => escribirNombreNuevo(evento.target.value)}
              onKeyDown={(evento) => { if (evento.key === 'Enter') { evento.preventDefault(); agregarPropia(); } }} />
            <button type="button" className="boton boton--secundario boton--chico" onClick={agregarPropia}>Agregar</button>
          </div>
          <p className="ayuda">
            La que marques queda como de <strong>uso mixto</strong>: entra entera al libro del negocio, con todo su saldo, y ya te
            aparece cargada en los bancos, billeteras o tarjetas del negocio. Cada movimiento pasa por la bandeja
            «¿negocio o personal?». Lo tuyo va a tu cuenta particular: no es gasto ni venta del negocio, y no suma al monotributo.
          </p>
        </div>
      )}

      <Errores mensajes={estado.errores} />
      <Acciones atras="/empezar/vos" pendiente={pendiente} />
      </CamposActivos>
    </form>
  );
}
