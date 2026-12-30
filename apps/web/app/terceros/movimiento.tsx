'use client';

import type { OpcionesMovimientoTercero } from '@finperz/motor';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { parsearImporteArgentino } from '../empezar/primer-dia/dinero';
import { formatearCentavos } from '../formato-dinero';
import { registrarMovimientoTerceroAccion } from './acciones';
import { aFavorPorFecha, proyectarCajaAdmin, proyectarCuenta, type CuentaDeTercero, type TipoMovimiento } from './saldo-fecha';
import { absoluto, avisoCajaAdmin, enlaceTercero, fechaCorta, textos, textosMovimiento } from './textos';

export function MovimientoDeTercero({ tipo, libro, cuenta, opciones, habitual, hoy }: {
  tipo: TipoMovimiento; libro: string; cuenta: CuentaDeTercero; opciones: OpcionesMovimientoTercero; habitual: string | null; hoy: string;
}) {
  const { id, rol, nombre } = cuenta;
  const t = textosMovimiento[tipo];
  const compra = tipo === 'compra_sin_pagar';
  const movimiento = t.miga.toLowerCase();
  const router = useRouter();
  // La habitual se sugiere solo si todavía se puede usar.
  const [f, setF] = useState(() => ({
    importe: '', cuenta: compra && opciones.cuentas_egreso.some((c) => c.id === habitual) ? habitual! : '', fecha: hoy, motivo: '', acepta: false,
  }));
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [intento, setIntento] = useState(false);
  const [falla, setFalla] = useState({ error: '', exceso: false });
  const [enviando, setEnviando] = useState(false);
  const cerrojo = useRef(false);
  const formulario = useRef<HTMLFormElement>(null);

  const importe = (/\d/.test(f.importe) && parsearImporteArgentino(f.importe)) || 0n;
  const { actual, queda, excedente } = proyectarCuenta(cuenta, tipo, importe);
  const excede = excedente > 0n || falla.exceso;
  const frenado = excede && !f.acepta;
  const local = !compra && f.cuenta === 'caja_local';
  const porFecha = compra ? null : aFavorPorFecha(cuenta, f.fecha, importe);
  const avisoFecha = porFecha && `Con esta fecha, la cuenta de ${nombre} queda con ${absoluto(porFecha.monto)} a favor ${textos[rol].favorDe} al ${fechaCorta(porFecha.fecha)}. Si fue un adelanto, podés registrarlo igual. Si te equivocaste de fecha, corregila antes de guardar.`;
  const elegida = opciones.medios_disponibles.find((c) => c.id === f.cuenta);
  const elegidaEgreso = opciones.cuentas_egreso.find((c) => c.id === f.cuenta);
  const tl = tipo === 'cobro' ? textosMovimiento.cobro : textosMovimiento.pago;
  const esCajaAdmin = !compra && Boolean(elegida?.es_caja_admin);
  const tipoCaja = tipo === 'cobro' ? 'cobro' : 'pago';
  const caja = esCajaAdmin && opciones.caja_admin ? proyectarCajaAdmin(opciones.caja_admin, tipoCaja, f.fecha, importe) : null;
  const avisoCaja = caja?.primerDiaNegativo
    ? avisoCajaAdmin(caja.primerDiaNegativo.fecha, caja.primerDiaNegativo.saldo) : '';
  const parcial = !excede && t.parcial;
  const errores = {
    importe: importe <= 0n && 'Poné un importe mayor que cero.', cuenta: !f.cuenta && t.sinCuenta, fecha: !f.fecha && 'Elegí la fecha.',
  };
  // El campo se describe con su error, si lo hay, y con su ayuda, si está a la vista.
  const mal = (campo: keyof typeof errores, ayuda?: string | false) => {
    const conError = Boolean(intento && errores[campo]);
    return { 'aria-invalid': conError || undefined, 'aria-describedby': [conError && `mov-${campo}-error`, ayuda].filter(Boolean).join(' ') || undefined };
  };
  const error = (campo: keyof typeof errores) => intento && errores[campo] && <p className="error" id={`mov-${campo}-error`} role="alert">{errores[campo]}</p>;
  const enlaceBandeja = `/bandeja?libro=${encodeURIComponent(libro)}&caja=local&desde_tercero=${rol}:${id}`;

  // Otro dato es otro pedido: la clave se repite solo si se reintenta lo mismo. Otro importe pide confirmar de nuevo.
  const cambiar = (dato: Partial<typeof f>) => {
    setF((antes) => ({ ...antes, ...dato, ...('importe' in dato ? { acepta: false } : {}) }));
    setFalla((antes) => ('acepta' in dato && antes.exceso ? antes : { error: '', exceso: false }));
    setClave(crypto.randomUUID());
  };

  // Un rechazo lleva el foco a lo que hay que mirar: la casilla si falta confirmar, el aviso si no.
  useEffect(() => {
    if (falla.error) formulario.current?.querySelector<HTMLElement>(falla.exceso ? '#mov-acepta' : '#mov-error')?.focus();
  }, [falla]);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (cerrojo.current || frenado || local) return;
    setIntento(true);
    const campo = (compra ? (['importe', 'cuenta', 'fecha'] as const) : (['cuenta', 'importe', 'fecha'] as const)).find((c) => errores[c]);
    if (campo) { formulario.current?.querySelector<HTMLElement>(`[name="${campo}"]`)?.focus(); return; }
    cerrojo.current = true;
    setEnviando(true);
    const motivo = f.motivo.trim();
    // Si sale bien, la acción vuelve a la ficha y esta pantalla se va.
    const r = await registrarMovimientoTerceroAccion(clave, {
      libro_id: libro, tercero_id: id, tipo_movimiento: tipo, cuenta_id: f.cuenta, fecha: f.fecha, importe_centavos: importe.toString(),
      ...(motivo ? { motivo } : {}), ...(excede ? { confirmar_exceso: true } : {}),
    }).catch(() => ({ error: 'No pudimos guardar el cambio. Probá de nuevo.', exceso: false }));
    if (!r?.error) return;
    setFalla({ error: r.error, exceso: Boolean(r.exceso) });
    if (r.exceso) { setF((antes) => ({ ...antes, acepta: false })); router.refresh(); }
    cerrojo.current = false;
    setEnviando(false);
  }

  const pregunta = !compra && (
    <fieldset className="campo" {...mal('cuenta')}>
      <legend className="leyenda">{t.cuenta}</legend>
      <div className="opciones">
        <label className="opcion" key="caja-local">
          <input type="radio" name="cuenta" value="caja_local" checked={local} onChange={() => cambiar({ cuenta: 'caja_local' })} />
          <span className="caja"><strong>Caja local</strong><small>La caja que llevás en Fudo</small></span>
        </label>
        {[...opciones.medios_disponibles].sort((a, b) => Number(b.es_caja_admin) - Number(a.es_caja_admin)).map((c) => (
          <label className="opcion" key={c.id}>
            <input type="radio" name="cuenta" value={c.id} checked={f.cuenta === c.id} onChange={() => cambiar({ cuenta: c.id })} />
            <span className="caja"><strong>{c.nombre}</strong>{c.es_caja_admin && <small>El efectivo que manejás fuera de Fudo</small>}</span>
          </label>
        ))}
      </div>
      {error('cuenta')}
      {!compra && tipo === 'cobro' && opciones.medios_disponibles.some((c) => c.es_mercado_pago) && (
        <p className="ayuda">Mercado Pago es solo para plata que ya está en tu saldo, por ejemplo una transferencia. Los cobros con QR o tarjeta, los descuentos al cobrar y los incobrables todavía no se registran desde acá.</p>
      )}
    </fieldset>
  );

  return (
    <div className="terceros">
      <Link className="enlace terceros-enlace" href={enlaceTercero(rol, libro, id)}>← Volver a la ficha de {nombre}</Link>
      <header>
        <p className="etiqueta">/ {textos[rol].titulo} · {t.miga} :</p>
        <h1 className="titulo">{t.titulo}</h1>
        <p><strong>{nombre}</strong> · {actual === 0n ? textos[rol].cero : `${actual > 0n ? textos[rol].ficha : textos[rol].favorSaldo} ${absoluto(actual)} al ${fechaCorta(hoy)}.`}</p>
      </header>
      <div className="terceros-alta terceros-movimiento">
        <form className="tarjeta" ref={formulario} noValidate onSubmit={enviar}>
          {pregunta}
          {!local && (
            <div className="campo">
              <label htmlFor="mov-importe">{t.importe}</label>
              <div className="terceros-importe"><span aria-hidden="true">$</span>
                <input id="mov-importe" name="importe" type="text" inputMode="decimal" autoComplete="off" value={f.importe} aria-required="true" {...mal('importe', parcial && 'mov-importe-ayuda')}
                  onChange={(e) => cambiar({ importe: e.target.value })} />
              </div>
              {parcial && <p className="ayuda" id="mov-importe-ayuda">{parcial}</p>}
              {error('importe')}
            </div>
          )}
          {compra ? (
            <div className="campo">
              <label htmlFor="mov-cuenta">{t.cuenta}</label>
              <select id="mov-cuenta" name="cuenta" value={f.cuenta} aria-required="true" {...mal('cuenta', 'mov-cuenta-ayuda')} onChange={(e) => cambiar({ cuenta: e.target.value })}>
                <option value="">Elegí la cuenta</option>
                {opciones.cuentas_egreso.map((c) => <option key={c.id} value={c.id}>{c.nombre} ({c.codigo})</option>)}
              </select>
              {elegidaEgreso && <p className="ayuda terceros-elegida">Elegiste: {elegidaEgreso.nombre} ({elegidaEgreso.codigo})</p>}
              {elegidaEgreso?.cuenta_stock_id && <p className="ayuda">Esta compra entra en el conteo de stock de fin de mes igual que una compra pagada.</p>}
              {error('cuenta')}
              <p className="ayuda" id="mov-cuenta-ayuda">Las compras pagadas en el momento no se cargan desde acá.</p>
            </div>
          ) : null}
          {!local && (
            <>
              <div className="terceros-par">
                <div className="campo">
                  <label htmlFor="mov-fecha">{t.fecha}</label>
                  <input id="mov-fecha" name="fecha" type="date" value={f.fecha} aria-required="true" {...mal('fecha')} onChange={(e) => cambiar({ fecha: e.target.value })} />
                  {error('fecha')}
                </div>
                <div className="campo">
                  <label htmlFor="mov-motivo">Detalle (opcional)</label>
                  <input id="mov-motivo" type="text" autoComplete="off" maxLength={300} value={f.motivo} onChange={(e) => cambiar({ motivo: e.target.value })} />
                </div>
              </div>
              <div role="status">
                {avisoFecha && !excede && <p className="aviso">{avisoFecha}</p>}
                {avisoCaja && <p className="aviso aviso--alerta terceros-aviso-caja">{avisoCaja}</p>}
              </div>
              {excede && (
                <div className="aviso aviso--alerta terceros-exceso">
                  <div role="alert">
                    {falla.exceso ? <p>{falla.error}</p> : (
                      <><p><strong>El {movimiento} es {absoluto(excedente)} más que la deuda</strong></p><p>{t.exceso(nombre, actual, importe, -queda)}</p></>
                    )}
                    {avisoFecha && <p>{avisoFecha}</p>}
                  </div>
                  <label className="casilla">
                    <input id="mov-acepta" type="checkbox" checked={f.acepta} disabled={enviando} onChange={(e) => cambiar({ acepta: e.target.checked })} />
                    Entiendo y quiero registrar el {movimiento} igual
                  </label>
                  {!f.acepta && <p>Marcá la casilla para confirmar el {movimiento} igual.</p>}
                </div>
              )}
              {falla.error && !falla.exceso && <p className="aviso aviso--alerta" id="mov-error" role="alert" tabIndex={-1}>{falla.error}</p>}
              <div className="acciones">
                <button type="submit" className="boton boton--tinta" disabled={enviando || frenado}>{enviando ? 'Guardando…' : `${t.boton}${excede ? ' igual' : ''}`}</button>
                <Link className="boton boton--secundario" href={enlaceTercero(rol, libro, id)}>Cancelar</Link>
              </div>
            </>
          )}
          {local && (
            <div className="terceros-local">
              <div className="aviso">
                <div>
                  <h3>La caja local se mueve desde Fudo</h3>
                  <p>{tl.enFudo} Cuando llega a finperz, en la Bandeja elegís la cuenta de {nombre} y baja {tl.baja}. Acá no se escribe el importe: así la caja local siempre coincide con Fudo.</p>
                </div>
              </div>
              <p className="ayuda">{tl.yaEsta}</p>
              <div className="acciones">
                <Link className="boton boton--tinta" href={enlaceBandeja}>Ir a la Bandeja</Link>
                <Link className="boton boton--secundario" href={enlaceTercero(rol, libro, id)}>Cancelar</Link>
              </div>
            </div>
          )}
        </form>
        <div className="terceros-lado">
          <section className="tarjeta terceros-previa" aria-labelledby="como-queda">
            <p className="etiqueta" id="como-queda">/ Cómo queda la cuenta :</p>
            <h2>{nombre}</h2>
            {local ? (
              <>
                <dl className="terceros-queda">
                  <div><dt>{textos[rol].ficha} hoy</dt><dd>{absoluto(actual)}</dd></div>
                </dl>
                <p className="ayuda">Baja cuando le asignes el movimiento en la Bandeja.</p>
              </>
            ) : (
              <>
                <dl className="terceros-queda">
                  <div><dt>Saldo actual{actual < 0n && ` · ${textos[rol].favorSaldo}`}</dt><dd>{absoluto(actual)}</dd></div>
                  <div><dt>{t.este}</dt><dd>{absoluto(importe)}</dd></div>
                  <div data-a-favor={queda < 0n || undefined}><dt>{queda < 0n ? `Saldo a favor ${textos[rol].favorDe}` : t.queda}</dt><dd>{absoluto(queda)}</dd></div>
                </dl>
                <p className="ayuda">{compra && actual < 0n && importe > 0n ? t.descuenta(nombre, actual, queda) : !compra && queda < 0n ? t.notaFavor : t.nota}</p>
              </>
            )}
          </section>
          {caja && (
            <section className="tarjeta terceros-previa" aria-labelledby="como-queda-caja">
              <p className="etiqueta" id="como-queda-caja">/ Cómo queda la caja :</p>
              <h2>Caja administración</h2>
              <dl className="terceros-queda">
                <div><dt>Hay ahora</dt><dd>{formatearCentavos(caja.actual)}</dd></div>
                <div><dt>{t.este}</dt><dd>{formatearCentavos(caja.movimiento, { conSigno: true })}</dd></div>
                <div><dt>Debería quedar</dt><dd>{formatearCentavos(caja.queda)}</dd></div>
              </dl>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
