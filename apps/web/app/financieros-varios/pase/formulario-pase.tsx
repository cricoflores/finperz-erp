'use client';

import type { PasesCajaPendientes } from '@finperz/motor';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { avisoCajaAdmin } from '../../terceros/textos';
import { proyectarCajaAdmin } from '../../terceros/saldo-fecha';
import { formatearCentavos } from '../../formato-dinero';
import { confirmarPaseCajaAccion } from '../acciones';

const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');

export function FormularioPase({ libro, negocio, esDueno, datos }: { libro: string; negocio: string; esDueno: boolean; datos: PasesCajaPendientes }) {
  const { pendientes, hay_de_terceros: hayDeTerceros, caja_admin: caja } = datos;
  const [elegido, setElegido] = useState(pendientes.find((p) => !p.motivo_bloqueo)?.id ?? pendientes[0]?.id ?? '');
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const cerrojo = useRef(false);
  const volver = `/financieros-varios?${new URLSearchParams({ libro })}`;
  const pase = pendientes.find((p) => p.id === elegido);
  const bloqueado = !pase || Boolean(pase.motivo_bloqueo), salida = pase?.sentido === 'salida';
  const importe = pase ? BigInt(pase.importe_centavos) : 0n, saldoActual = caja ? BigInt(caja.saldo_actual_centavos) : 0n;
  const delta = salida ? importe : -importe, queda = saldoActual + delta;
  const primerNegativo = pase && caja && !salida
    ? proyectarCajaAdmin({ saldo_centavos: caja.saldo_actual_centavos, saldos_diarios: caja.saldos_diarios }, 'pago', pase.fecha, importe).primerDiaNegativo : null;
  const aviso = primerNegativo ? avisoCajaAdmin(primerNegativo.fecha, primerNegativo.saldo) : '';

  function elegir(id: string) { setElegido(id); setClave(crypto.randomUUID()); setError(''); }
  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (cerrojo.current || bloqueado) return;
    cerrojo.current = true; setEnviando(true); setError('');
    const r = await confirmarPaseCajaAccion(clave, { libro_id: libro, propuesta_id: pase!.id }).catch(() => ({ error: 'No pudimos anotar el pase. Probá de nuevo.' }));
    if (r && 'redirigir' in r && r.redirigir) { window.location.assign(r.redirigir); return; }
    if (!r?.error) return;
    setError(r.error); setEnviando(false); cerrojo.current = false;
  }

  const notaTerceros = hayDeTerceros && <p className="ayuda">Los que nombran a un cliente o proveedor se resuelven en la Bandeja.</p>;
  return (
    <div className="terceros varios">
      <Link className="enlace varios-volver" href={volver}>← Volver a movimientos varios</Link>
      <header>
        <p className="etiqueta">/ Movimientos financieros varios · Cajas :</p><h1 className="titulo">Pasar plata entre las cajas</h1>
        {pendientes.length > 0 && <p className="bajada">Elegí el movimiento de Fudo con el que pasaste la plata.</p>}
        {!esDueno && <p className="bajada">Entraste como profesional de {negocio}.</p>}
      </header>
      {pendientes.length === 0 ? (
        <section className="tarjeta terceros-vacio varios-vacia">
          <p className="etiqueta">/ De Fudo, sin resolver :</p><h2>No hay movimientos para elegir</h2>
          <p className="ayuda">El pase se carga primero en Fudo, porque ahí se mueve la caja local:</p>
          <ul className="varios-lista"><li>Si sacaste plata de la caja local, cargá una salida.</li><li>Si pusiste plata en la caja local, cargá una entrada.</li></ul>
          <p className="ayuda">Después volvé a importar Fudo y elegilo acá.</p>{notaTerceros}
          <div className="acciones"><Link className="boton boton--tinta" href={`/importar/fudo?${new URLSearchParams({ libro })}`}>Importar Fudo</Link><Link className="boton boton--secundario" href={volver}>Volver</Link></div>
        </section>
      ) : (
        <div className="terceros-alta terceros-movimiento varios-alta">
          <form className="tarjeta" noValidate onSubmit={enviar}>
            <fieldset className="campo">
              <legend className="leyenda">Movimientos de Fudo sin resolver</legend>
              <p className="ayuda">Son movimientos de la caja de Fudo. Elegí solo el que fue un pase entre cajas.</p>
              <div className="opciones varios-pases">
                {pendientes.map((p) => (
                  <label className="opcion" key={p.id}>
                    <input type="radio" name="pase" value={p.id} checked={elegido === p.id} disabled={Boolean(p.motivo_bloqueo)} onChange={() => elegir(p.id)} />
                    <span className="caja varios-pase">
                      <span><strong>{p.concepto}</strong><small>{fechaCorta(p.fecha)} · {p.sentido === 'salida' ? 'Salió de la caja local' : 'Entró a la caja local'}</small>{p.motivo_bloqueo && <small>{p.motivo_bloqueo}</small>}</span>
                      <span className="monto">{p.sentido === 'salida' ? formatearCentavos(-BigInt(p.importe_centavos)) : formatearCentavos(BigInt(p.importe_centavos), { conSigno: true })}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {notaTerceros}
            <div role="status">{aviso && <p className="aviso aviso--alerta">{aviso}</p>}</div>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="acciones"><button type="submit" className="boton boton--tinta" disabled={enviando || bloqueado}>{enviando ? 'Anotando…' : 'Anotar el pase'}</button><Link className="boton boton--secundario" href={volver}>Cancelar</Link></div>
          </form>
          <aside className="terceros-lado" aria-live="polite">
            {pase && (
              <section className="tarjeta terceros-previa">
                <p className="etiqueta">/ Cómo queda :</p><h2>{salida ? 'De la caja local a la caja administración' : 'De la caja administración a la caja local'}</h2>
                <dl className="terceros-queda"><div><dt>Caja administración ahora</dt><dd>{formatearCentavos(saldoActual)}</dd></div><div><dt>Este pase</dt><dd>{formatearCentavos(delta, { conSigno: true })}</dd></div><div><dt>Debería quedar</dt><dd>{formatearCentavos(queda)}</dd></div></dl>
                <p className="ayuda">La caja local ya coincide con Fudo. No es un gasto ni una venta.</p>
                <details><summary>Ver el asiento contable</summary><p className="ayuda"><strong>Debe</strong> {salida ? '1.1.01.07 Caja administración' : '1.1.01.01 Caja local'} / <strong>Haber</strong> {salida ? '1.1.01.01 Caja local' : '1.1.01.07 Caja administración'}</p></details>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
