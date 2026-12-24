'use client';

import Link from 'next/link';
import { useActionState, useEffect, useState } from 'react';
import type { TipoCuentaDisponible } from '@finperz/motor';

import { CamposActivos } from '../../../campos-activos';
import { crearCuentaPorTipo, type EstadoNuevaCuenta } from './acciones';

const inicial: EstadoNuevaCuenta = {};

export function FormularioNuevaCuenta({
  libroId,
  monedaInicial = 'ARS',
  tipos,
}: {
  libroId: string;
  monedaInicial?: 'ARS' | 'USD';
  tipos: TipoCuentaDisponible[];
}) {
  const [estado, accion, enviando] = useActionState(crearCuentaPorTipo, inicial);
  const [tipoCodigo, setTipoCodigo] = useState(tipos[0]?.codigo ?? '');
  const [nombre, setNombre] = useState('');
  const [moneda, setMoneda] = useState<'ARS' | 'USD'>(monedaInicial);
  const [cobraQrPoint, setCobraQrPoint] = useState(true);
  const [claveIdempotencia, setClaveIdempotencia] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (estado.creadas) setClaveIdempotencia(crypto.randomUUID());
  }, [estado.creadas]);

  const tipoActual = tipos.find((t) => t.codigo === tipoCodigo) ?? tipos[0];
  const volverAlPlan = `/plan-de-cuentas?libro=${encodeURIComponent(libroId)}`;
  const esBilleteraMp = Boolean(tipoActual?.admite_par_cobro);
  const creaPar = esBilleteraMp && cobraQrPoint;
  const nombreVisible = nombre.trim() || (esBilleteraMp ? 'MP Local Centro' : 'Cliente Ejemplo');

  const lineasPrevia: { codigo: string; nombre: string }[] = tipoActual
    ? creaPar
      ? [
          { codigo: tipoActual.siguiente_codigo ?? '—', nombre: `${nombreVisible} · disponible` },
          { codigo: tipoActual.siguiente_codigo_secundario ?? '—', nombre: `${nombreVisible} · a acreditar` },
        ]
      : [{ codigo: tipoActual.siguiente_codigo ?? '—', nombre: nombreVisible }]
    : [];

  return (
    <form action={accion} className="tarjeta formulario">
      <CamposActivos>
      <input type="hidden" name="libro_id" value={libroId} />
      <input type="hidden" name="clave_idempotencia" value={claveIdempotencia} />

      <div className="campo">
        <label htmlFor="tipo-cuenta">Tipo de cuenta</label>
        <select
          id="tipo-cuenta"
          name="tipo_cuenta"
          value={tipoCodigo}
          onChange={(e) => {
            setTipoCodigo(e.target.value);
            setClaveIdempotencia(crypto.randomUUID());
          }}
          required
        >
          {tipos.map((t) => (
            <option key={t.codigo} value={t.codigo}>{t.nombre}</option>
          ))}
        </select>
      </div>

      <div className="campo">
        <label htmlFor="nombre-cuenta">Nombre</label>
        <input
          id="nombre-cuenta"
          name="nombre"
          type="text"
          maxLength={creaPar ? 80 : 120}
          value={nombre}
          onChange={(e) => {
            setNombre(e.target.value);
            setClaveIdempotencia(crypto.randomUUID());
          }}
          placeholder={esBilleteraMp ? 'MP Local Centro' : 'Cliente Ejemplo'}
          required
        />
      </div>

      <div className="campo">
        <label htmlFor="moneda-cuenta">Moneda</label>
        <select
          id="moneda-cuenta"
          name="moneda"
          value={moneda}
          onChange={(e) => {
            setMoneda(e.target.value as 'ARS' | 'USD');
            setClaveIdempotencia(crypto.randomUUID());
          }}
        >
          <option value="ARS">ARS</option>
          <option value="USD">USD</option>
        </select>
      </div>

      {esBilleteraMp && (
        <label className="casilla" htmlFor="cobra-qr-point">
          <input
            id="cobra-qr-point"
            name="cobra_qr_point"
            type="checkbox"
            checked={cobraQrPoint}
            onChange={(e) => setCobraQrPoint(e.target.checked)}
          />
          <span>Cobra con QR o Point</span>
        </label>
      )}

      <div className="previa-cuenta" aria-live="polite">
        <p className="leyenda">Se va a crear:</p>
        <ul className="previa-cuenta__lista">
          {lineasPrevia.map((linea) => (
            <li key={`${linea.codigo}-${linea.nombre}`}>
              <span className="monto">{linea.codigo}</span>
              <span>{linea.nombre}</span>
            </li>
          ))}
        </ul>
        <p className="ayuda">(el rubro y el código los pone el sistema según el tipo)</p>
      </div>

      {estado.error && <p className="error" role="alert">{estado.error}</p>}
      {estado.creadas && (
        <div className="aviso" role="status">
          <p className="leyenda">Cuenta creada:</p>
          <ul className="previa-cuenta__lista">
            {estado.creadas.map((c) => (
              <li key={c.codigo}>
                <span className="monto">{c.codigo}</span>
                <span>{c.nombre}</span>
              </li>
            ))}
          </ul>
          <Link className="boton boton--secundario" href={volverAlPlan}>Volver a Plan de cuentas</Link>
        </div>
      )}

      <div className="acciones">
        <Link className="boton boton--secundario" href={volverAlPlan}>
          Cancelar
        </Link>
        <button type="submit" className="boton" disabled={enviando}>
          {enviando ? 'Creando…' : 'Crear cuenta'}
        </button>
      </div>
      </CamposActivos>
    </form>
  );
}
