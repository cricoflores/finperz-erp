import type { FichaTercero } from '@finperz/motor';
import Link from 'next/link';

import { formatearCuit } from '../empezar/cuit';
import { etiquetasTipo } from '../etiquetas-asiento';
import { formatearCentavos } from '../formato-dinero';
import { EstadoDeTercero } from './estado';
import { absoluto, desdeEnFicha, enlaceMovimiento, enlaceTercero, fechaCorta, saldoCorrido, textos } from './textos';

export function FichaDeTercero({ ficha, esDueno, puedeAsentar, registrado }: {
  ficha: FichaTercero; esDueno: boolean; puedeAsentar: boolean; registrado: string | null;
}) {
  const { rol, libro_id: libro, movimientos } = ficha;
  const t = textos[rol];
  const alDia = ficha.sentido === 'al_dia';
  const habitual = ficha.cuenta_compra_habitual_nombre && `${ficha.cuenta_compra_habitual_nombre} (${ficha.cuenta_compra_habitual_codigo})`;
  const dato = rol === 'cliente' ? ficha.contacto : habitual;
  return (
    <div className="terceros">
      <Link className="enlace terceros-enlace" href={enlaceTercero(rol, libro)}>← Volver a {t.plural}</Link>
      {registrado && <p className="aviso" role="status">{registrado}</p>}
      <header className="terceros-cabecera">
        <div>
          <h1 className="titulo">{ficha.nombre}</h1>
          <p>
            <span className="terceros-marca">Cuenta corriente</span>{' '}
            {(alDia || !ficha.activa) && <span className="terceros-marca">{ficha.activa ? 'Al día' : 'Desactivado'}</span>}
          </p>
          {dato && <p className="ayuda">{t.dato}: {dato}</p>}
          {ficha.cuit && <p className="ayuda">CUIT <span className="monto">{formatearCuit(ficha.cuit)}</span></p>}
          <p className="ayuda">
            {ficha.cuenta_madre_codigo && <>Subcuenta de <code>{ficha.cuenta_madre_codigo}</code> · {ficha.cuenta_madre_nombre}. </>}
            <Link className="terceros-enlace" href={`/mayor?${new URLSearchParams({ libro, cuenta: ficha.cuenta_id })}`}>Ver <code>{ficha.cuenta_codigo}</code> en el Libro mayor</Link>
          </p>
        </div>
        <section className="tarjeta" aria-label="Saldo">
          <p className="etiqueta">/ {alDia ? 'Al día' : ficha.sentido === 'saldo_a_favor' ? 'Saldo a favor' : t.ficha} :</p>
          <p className="terceros-total">{absoluto(ficha.saldo_centavos)}</p>
          <p className="ayuda">{desdeEnFicha(ficha)}</p>
          {!ficha.activa && <p className="aviso" role="note">Este {t.singular} está desactivado. Su historia sigue guardada.</p>}
          {puedeAsentar && ficha.activa && (
            <div className="terceros-botones">
              {rol === 'cliente' ? <Link className="boton boton--tinta" href={enlaceMovimiento('cobro', libro, ficha.id)}>Registrar cobro</Link> : <>
                <Link className="boton boton--tinta" href={enlaceMovimiento('pago', libro, ficha.id)}>Registrar pago</Link>
                <Link className="boton boton--secundario" href={enlaceMovimiento('compra_sin_pagar', libro, ficha.id)}>Compra o servicio sin pagar</Link>
              </>}
            </div>
          )}
          {esDueno && (alDia || !ficha.activa) && <EstadoDeTercero rol={rol} libro={libro} id={ficha.id} activa={ficha.activa} />}
        </section>
      </header>
      <section className="tarjeta" aria-labelledby="movimientos-tercero">
        <div>
          <p className="etiqueta">/ Movimientos :</p>
          <h2 id="movimientos-tercero">{t.movimientos}</h2>
        </div>
        {movimientos.length === 0 ? <p>Todavía no hay movimientos en esta cuenta corriente.</p> : (
          <div className="tabla-scroll" role="region" aria-labelledby="movimientos-tercero" tabIndex={0}>
            <table className="tabla-fudo">
              <thead><tr><th scope="col">Fecha</th><th scope="col">Movimiento</th><th scope="col" className="tabla-num">Importe</th><th scope="col" className="tabla-num">Saldo</th></tr></thead>
              <tbody>
                {movimientos.map((m) => {
                  // El motor da debe − haber: en proveedores la compra es haber, y acá tiene que sumar.
                  const importe = rol === 'proveedor' ? -BigInt(m.importe_centavos) : BigInt(m.importe_centavos);
                  return (
                    <tr key={`${m.asiento_id}-${m.orden}`}>
                      <td className="monto">{fechaCorta(m.fecha)}</td>
                      <td>
                        {m.motivo}
                        <span className="ayuda">{m.tipo === 'reclasificacion' ? 'Reparto' : etiquetasTipo[m.tipo] ?? m.tipo} · <Link className="terceros-enlace" href={`/movimientos?${new URLSearchParams({ libro, asiento: m.asiento_id })}`}>Asiento {m.numero}</Link></span>
                      </td>
                      <td className="tabla-num monto">{formatearCentavos(importe, { conSigno: true })}</td>
                      <td className="tabla-num monto">{saldoCorrido(rol, m.saldo_centavos, m.sentido)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><th scope="row" colSpan={3}>Saldo de la cuenta</th><td className="tabla-num monto">{saldoCorrido(rol, ficha.saldo_centavos, ficha.sentido)}</td></tr></tfoot>
            </table>
          </div>
        )}
        <div className="ayuda">
          {alDia && <p>El saldo está en cero. La cuenta y su historial siguen guardados.</p>}
          <p>{t.calculo}</p>
          <p><strong>{t.contado}</strong></p>
        </div>
      </section>
      <section className="tarjeta" aria-labelledby="como-se-anota">
        <div>
          <p className="etiqueta">/ Cómo se anota :</p>
          <h2 id="como-se-anota">Cada movimiento tiene un solo efecto</h2>
        </div>
        <div className="terceros-reglas">
          {[t.suma, t.resta].map(([titulo, detalle], i) => (
            <div key={titulo}><span className="terceros-marca">{i === 0 ? 'Suma' : 'Resta'}</span><h3>{titulo}</h3><p className="ayuda">{detalle}</p></div>
          ))}
        </div>
        <p className="ayuda">{t.aclaracion}</p>
        <details>
          <summary>Ver el asiento contable</summary>
          {t.asientos.map(([debe, haber], i) => (
            <p key={debe} className="ayuda">{[t.suma, t.resta][i][0]}: Debe <strong>{debe}</strong> / Haber <strong>{haber}</strong></p>
          ))}
        </details>
      </section>
    </div>
  );
}
