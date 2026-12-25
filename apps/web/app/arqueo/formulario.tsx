'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useState } from 'react';
import { CamposActivos } from '../campos-activos';
import { formatearCentavos } from '../formato-dinero';
import { registrarArqueo, saldoCajaALaFecha, type EstadoArqueo } from './acciones';

const estadoInicial: EstadoArqueo = { error: null };

function centavosDeEntrada(texto: string): bigint | null {
  const limpio = texto.trim();
  if (!/^\d{1,16}(?:,\d{1,2})?$/.test(limpio)) return null;
  const [entero, decimales = ''] = limpio.split(',');
  return BigInt(entero) * 100n + BigInt(decimales.padEnd(2, '0'));
}

const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');

export function FormularioArqueo({
  libroId, mes, moneda, fechaInicial, fechaArranque, saldoInicial, cuentaCaja,
}: {
  libroId: string; mes: string; moneda: string; fechaInicial: string; fechaArranque: string; saldoInicial: string;
  cuentaCaja: { id: string; codigo: string; nombre: string } | null;
}) {
  const router = useRouter();
  const [fecha, setFecha] = useState(fechaInicial);
  const [saldo, setSaldo] = useState(saldoInicial);
  const [cargandoSaldo, setCargandoSaldo] = useState(false);
  const [contado, setContado] = useState('');
  const [motivo, setMotivo] = useState('');
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [ultimoRegistrado, setUltimoRegistrado] = useState<string | null>(null);
  const [estado, enviar, enviando] = useActionState(registrarArqueo, estadoInicial);

  useEffect(() => { setSaldo(saldoInicial); }, [saldoInicial]);

  useEffect(() => {
    if (!fecha) return;
    let vigente = true;
    setCargandoSaldo(true);
    saldoCajaALaFecha(libroId, fecha)
      .then((respuesta) => { if (vigente && respuesta.ok) setSaldo(respuesta.saldo_centavos); })
      .catch(() => {})
      .finally(() => { if (vigente) setCargandoSaldo(false); });
    return () => { vigente = false; };
  }, [libroId, fecha]);

  useEffect(() => {
    if (!estado.registrado || estado.registrado.id === ultimoRegistrado) return;
    setUltimoRegistrado(estado.registrado.id);
    setClave(crypto.randomUUID());
    setContado('');
    setMotivo('');
    const mesRegistrado = estado.registrado.fecha.slice(0, 7);
    if (mesRegistrado !== mes) {
      router.push(`/arqueo?${new URLSearchParams({ libro: libroId, mes: mesRegistrado }).toString()}`);
    } else {
      router.refresh();
    }
  }, [estado.registrado, libroId, mes, router, ultimoRegistrado]);

  const contadoCentavos = centavosDeEntrada(contado);
  const diferencia = contadoCentavos === null ? null : contadoCentavos - BigInt(saldo);
  const hayDiferencia = diferencia !== null && diferencia !== 0n;
  const nombreCaja = cuentaCaja ? `${cuentaCaja.codigo} ${cuentaCaja.nombre}` : 'Caja';

  return (
    <section className="tarjeta mov-bloque" aria-labelledby="titulo-cargar-arqueo">
      <div>
        <p className="etiqueta">/ Cargar arqueo :</p>
        <h2 id="titulo-cargar-arqueo">Efectivo contado en Caja</h2>
      </div>
      <form action={enviar} className="mov-form-manual">
        <CamposActivos>
        <input type="hidden" name="libro_id" value={libroId} />
        <input type="hidden" name="clave" value={clave} />
        <div className="mov-campos-cabecera">
          <div className="campo">
            <label htmlFor="arqueo-fecha">Fecha</label>
            <input id="arqueo-fecha" name="fecha" type="date" value={fecha} min={fechaArranque}
              onChange={(evento) => setFecha(evento.target.value)} required />
          </div>
          <div className="campo">
            <label htmlFor="arqueo-contado">Efectivo contado ($)</label>
            <input id="arqueo-contado" name="contado" type="text" inputMode="decimal" value={contado}
              onChange={(evento) => setContado(evento.target.value)} placeholder="0,00" autoComplete="off" required
              aria-describedby="arqueo-contado-ayuda" />
            <p className="ayuda" id="arqueo-contado-ayuda">Contá sin las propinas en efectivo: no se registran en el libro. Si quedaron en el cajón, apartalas antes de contar.</p>
          </div>
        </div>
        <div className="cierre-saldos" aria-live="polite">
          <div className="tarjeta tarjeta--interna">
            <span className="etiqueta">/ Saldo de Caja según libro :</span>
            <strong className="monto">{cargandoSaldo ? '…' : formatearCentavos(saldo, { moneda })}</strong>
            <span className="ayuda">{nombreCaja} al {fechaCorta(fecha)}</span>
          </div>
          <div className="tarjeta tarjeta--interna">
            <span className="etiqueta">/ Efectivo contado :</span>
            <strong className="monto">{contadoCentavos === null ? '—' : formatearCentavos(contadoCentavos, { moneda })}</strong>
            <span className="ayuda">
              {diferencia === null ? 'Ingresá el efectivo contado.' : diferencia === 0n ? 'El arqueo cuadra en cero.' : diferencia < 0n ? 'Faltante de efectivo.' : 'Sobrante de efectivo.'}
            </span>
          </div>
          <div className="tarjeta tarjeta--interna">
            <span className="etiqueta">/ Diferencia estimada :</span>
            <strong className={`monto${diferencia !== null && diferencia < 0n ? ' bandeja-egreso' : ''}`}>
              {diferencia === null ? '—' : formatearCentavos(diferencia, { moneda, conSigno: true })}
            </strong>
            <span className="ayuda">Informativa. El cálculo final lo hace el servidor.</span>
          </div>
        </div>
        <div className="campo">
          <label htmlFor="arqueo-motivo">Motivo</label>
          <input id="arqueo-motivo" name="motivo" type="text" maxLength={300} value={motivo}
            onChange={(evento) => setMotivo(evento.target.value)} required={hayDiferencia}
            placeholder={hayDiferencia ? 'Ej. Vuelto mal dado' : 'Opcional si el arqueo cuadra'}
            aria-describedby="arqueo-motivo-ayuda" autoComplete="off" />
          <p className="ayuda" id="arqueo-motivo-ayuda">
            {hayDiferencia
              ? 'Obligatorio: hay una diferencia distinta de cero. Hasta 300 caracteres.'
              : 'Opcional si el arqueo cuadra en cero. Hasta 300 caracteres.'}
          </p>
        </div>
        {estado.error && <p className="aviso aviso--alerta" role="alert">{estado.error}</p>}
        {estado.registrado && (
          <p className="aviso" role="status">
            Arqueo registrado del {fechaCorta(estado.registrado.fecha)} con diferencia{' '}
            {formatearCentavos(estado.registrado.diferencia_centavos, { moneda, conSigno: true })}.
          </p>
        )}
        <div className="acciones">
          <button type="submit" className="boton" disabled={enviando || cargandoSaldo}>
            {enviando ? 'Registrando…' : 'Registrar arqueo'}
          </button>
        </div>
        </CamposActivos>
      </form>
    </section>
  );
}
