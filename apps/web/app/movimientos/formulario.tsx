'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useState } from 'react';

import { formatearCentavos } from '../formato-dinero';
import { registrarMovimientoManual, registrarSalidaPersona, revertirMovimiento, type EstadoAccion } from './acciones';

export type CuentaOpcion = {
  id: string;
  codigo: string;
  nombre: string;
  moneda: string | null;
};

export type PersonaSalidaOpcion = {
  clave: string;
  tipo: 'socio' | 'beneficiario';
  id: string;
  nombre: string;
  es_titular: boolean;
  opciones: { valor: string; etiqueta: string }[];
};

type FilaManual = {
  id: number;
  cuentaId: string;
  debe: string;
  haber: string;
};

function parsearCentavosSeguro(texto: string): bigint | null {
  const limpio = texto.trim();
  if (!limpio) return 0n;
  const partes = /^(\d{1,15})(?:,(\d{1,2}))?$/.exec(limpio);
  if (!partes) return null;
  return BigInt(partes[1]) * 100n + BigInt((partes[2] ?? '').padEnd(2, '0'));
}

const estadoInicial: EstadoAccion = { error: null };

export function FormularioMovimientoManual({
  libroId,
  fechaPorDefecto,
  cuentas,
  cuentasMedio = cuentas,
  personas = [],
}: {
  libroId: string;
  fechaPorDefecto: string;
  cuentas: CuentaOpcion[];
  cuentasMedio?: CuentaOpcion[];
  personas?: PersonaSalidaOpcion[];
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [modo, setModo] = useState<'cuentas' | 'persona'>('cuentas');
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [clavePersona, setClavePersona] = useState(() => crypto.randomUUID());
  const [personaClave, setPersonaClave] = useState('');
  const [clasificacion, setClasificacion] = useState('');
  const [filas, setFilas] = useState<FilaManual[]>([
    { id: 1, cuentaId: '', debe: '', haber: '' },
    { id: 2, cuentaId: '', debe: '', haber: '' },
  ]);
  const [estado, enviar, enviando] = useActionState(registrarMovimientoManual, estadoInicial);
  const [estadoPersona, enviarPersona, enviandoPersona] = useActionState(registrarSalidaPersona, estadoInicial);

  const personaElegida = personas.find((p) => p.clave === personaClave) ?? null;

  useEffect(() => {
    if (estado.asientoId) {
      setAbierto(false);
      setClave(crypto.randomUUID());
      setFilas([
        { id: 1, cuentaId: '', debe: '', haber: '' },
        { id: 2, cuentaId: '', debe: '', haber: '' },
      ]);
      router.push(`/movimientos?${new URLSearchParams({ libro: libroId, asiento: estado.asientoId })}`);
    }
  }, [estado.asientoId, libroId, router]);

  useEffect(() => {
    if (estadoPersona.asientoId) {
      setAbierto(false);
      setClavePersona(crypto.randomUUID());
      setPersonaClave('');
      setClasificacion('');
      router.push(`/movimientos?${new URLSearchParams({ libro: libroId, asiento: estadoPersona.asientoId })}`);
    }
  }, [estadoPersona.asientoId, libroId, router]);

  let totalDebe = 0n;
  let totalHaber = 0n;
  let hayInvalido = false;
  for (const fila of filas) {
    const d = parsearCentavosSeguro(fila.debe);
    const h = parsearCentavosSeguro(fila.haber);
    if (d === null || h === null) {
      hayInvalido = true;
    } else {
      totalDebe += d;
      totalHaber += h;
    }
  }
  const diferencia = totalDebe - totalHaber;

  function actualizar(id: number, campo: 'cuentaId' | 'debe' | 'haber', valor: string) {
    setFilas((actual) => actual.map((f) => (f.id === id ? { ...f, [campo]: valor } : f)));
  }

  function agregarFila() {
    setFilas((actual) => [...actual, { id: (actual.at(-1)?.id ?? 0) + 1, cuentaId: '', debe: '', haber: '' }]);
  }

  function quitarFila(id: number) {
    setFilas((actual) => (actual.length > 2 ? actual.filter((f) => f.id !== id) : actual));
  }

  return (
    <section className="tarjeta" aria-labelledby="titulo-carga-manual">
      <div className="mov-cabecera-bloque">
        <div>
          <p className="etiqueta">/ Carga manual :</p>
          <h2 id="titulo-carga-manual">Cargar movimiento a mano</h2>
        </div>
        <button
          type="button"
          className="boton boton--secundario boton--chico"
          onClick={() => setAbierto((v) => !v)}
          aria-expanded={abierto}
        >
          {abierto ? 'Cerrar formulario' : 'Nuevo movimiento manual'}
        </button>
      </div>

      {abierto && (
        <>
          {personas.length > 0 && (
            <div className="bandeja-botones" role="tablist" aria-label="Tipo de carga manual">
              <button
                type="button"
                role="tab"
                aria-selected={modo === 'cuentas'}
                className={`boton boton--chico ${modo === 'cuentas' ? '' : 'boton--secundario'}`}
                onClick={() => setModo('cuentas')}
              >
                Movimiento entre cuentas
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modo === 'persona'}
                className={`boton boton--chico ${modo === 'persona' ? '' : 'boton--secundario'}`}
                onClick={() => setModo('persona')}
              >
                Salida a una persona
              </button>
            </div>
          )}

          {modo === 'persona' && personas.length > 0 ? (
            <form action={enviarPersona} className="mov-form-manual">
              <input type="hidden" name="libro_id" value={libroId} />
              <input type="hidden" name="clave" value={clavePersona} />

              <div className="mov-campos-cabecera">
                <div className="campo">
                  <label htmlFor="salida-fecha">Fecha</label>
                  <input id="salida-fecha" name="fecha" type="date" defaultValue={fechaPorDefecto} required />
                </div>
                <div className="campo">
                  <label htmlFor="salida-persona">Persona</label>
                  <select
                    id="salida-persona"
                    name="persona"
                    value={personaClave}
                    onChange={(e) => {
                      setPersonaClave(e.target.value);
                      setClasificacion('');
                    }}
                    required
                  >
                    <option value="">Elegí una persona</option>
                    {personas.map((p) => (
                      <option key={p.clave} value={p.clave}>
                        {p.es_titular ? `${p.nombre} (titular)` : p.nombre}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {personaElegida && personaElegida.opciones.length > 0 && (
                <fieldset className="campo">
                  <legend>¿Qué es esto para {personaElegida.nombre}?</legend>
                  <div className="bandeja-botones">
                    {personaElegida.opciones.map((op) => (
                      <label key={op.valor}>
                        <input
                          type="radio"
                          name="clasificacion"
                          value={op.valor}
                          checked={clasificacion === op.valor}
                          onChange={(e) => setClasificacion(e.target.value)}
                          required
                        />{' '}
                        {op.etiqueta}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div className="mov-campos-cabecera">
                <div className="campo">
                  <label htmlFor="salida-medio">Sale de (Caja o Banco)</label>
                  <select id="salida-medio" name="cuenta_medio_id" defaultValue="" required>
                    <option value="">Elegí una cuenta</option>
                    {cuentasMedio.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.codigo} {c.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="salida-importe">Importe ($)</label>
                  <input id="salida-importe" name="importe" type="text" inputMode="decimal" placeholder="0,00" required />
                </div>
              </div>

              <div className="campo">
                <label htmlFor="salida-motivo">Motivo (opcional)</label>
                <input id="salida-motivo" name="motivo" type="text" maxLength={300} placeholder="Ej. Retiro en efectivo" />
              </div>

              {estadoPersona.error && <p className="aviso aviso--alerta" role="alert">{estadoPersona.error}</p>}

              <div className="acciones">
                <button type="submit" className="boton" disabled={enviandoPersona}>
                  {enviandoPersona ? 'Guardando…' : 'Guardar salida'}
                </button>
              </div>
            </form>
          ) : (
        <form action={enviar} className="mov-form-manual">
          <input type="hidden" name="libro_id" value={libroId} />
          <input type="hidden" name="clave" value={clave} />

          <div className="mov-campos-cabecera">
            <div className="campo">
              <label htmlFor="manual-fecha">Fecha</label>
              <input id="manual-fecha" name="fecha" type="date" defaultValue={fechaPorDefecto} required />
            </div>
            <div className="campo">
              <label htmlFor="manual-motivo">Motivo</label>
              <input id="manual-motivo" name="motivo" type="text" maxLength={300} placeholder="Ej. Pago de mantenimiento en efectivo" required />
            </div>
          </div>

          <div className="mov-renglones">
            {filas.map((fila, indice) => (
              <div key={fila.id} className="mov-renglon-grid">
                <div className="campo">
                  <label htmlFor={`cuenta-${fila.id}`}>Cuenta (renglón {indice + 1})</label>
                  <select
                    id={`cuenta-${fila.id}`}
                    name="cuenta_id"
                    value={fila.cuentaId}
                    onChange={(e) => actualizar(fila.id, 'cuentaId', e.target.value)}
                    required
                  >
                    <option value="">Elegí una cuenta</option>
                    {cuentas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.codigo} {c.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor={`debe-${fila.id}`}>Debe ($)</label>
                  <input
                    id={`debe-${fila.id}`}
                    name="debe"
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={fila.debe}
                    onChange={(e) => actualizar(fila.id, 'debe', e.target.value)}
                  />
                </div>
                <div className="campo">
                  <label htmlFor={`haber-${fila.id}`}>Haber ($)</label>
                  <input
                    id={`haber-${fila.id}`}
                    name="haber"
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={fila.haber}
                    onChange={(e) => actualizar(fila.id, 'haber', e.target.value)}
                  />
                </div>
                <div className="mov-quitar">
                  {filas.length > 2 && (
                    <button
                      type="button"
                      className="boton boton--secundario boton--chico"
                      onClick={() => quitarFila(fila.id)}
                    >
                      Quitar
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="mov-pie-manual">
            <button type="button" className="boton boton--secundario boton--chico" onClick={agregarFila}>
              Agregar renglón
            </button>
            <div className="mov-totales-vivos" aria-live="polite">
              <span>Debe: <strong className="monto">{hayInvalido ? '—' : formatearCentavos(totalDebe)}</strong></span>
              <span>Haber: <strong className="monto">{hayInvalido ? '—' : formatearCentavos(totalHaber)}</strong></span>
              <span>
                Diferencia:{' '}
                <strong className={`monto${diferencia !== 0n ? ' bandeja-egreso' : ''}`}>
                  {hayInvalido ? 'Revisá el formato (coma decimal)' : formatearCentavos(diferencia)}
                </strong>
              </span>
            </div>
          </div>

          {estado.error && <p className="aviso aviso--alerta" role="alert">{estado.error}</p>}

          <div className="acciones">
            <button type="submit" className="boton" disabled={enviando}>
              {enviando ? 'Guardando…' : 'Guardar movimiento'}
            </button>
          </div>
        </form>
          )}
        </>
      )}
    </section>
  );
}

export function FormularioReversa({
  libroId,
  asientoId,
  numeroAsiento,
  fechaPorDefecto,
}: {
  libroId: string;
  asientoId: string;
  numeroAsiento: number;
  fechaPorDefecto: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [estado, enviar, enviando] = useActionState(revertirMovimiento, estadoInicial);

  useEffect(() => {
    if (estado.asientoId) {
      setAbierto(false);
      setClave(crypto.randomUUID());
      router.push(`/movimientos?${new URLSearchParams({ libro: libroId, asiento: estado.asientoId })}`);
    }
  }, [estado.asientoId, libroId, router]);

  return (
    <div className="mov-reversa">
      <p className="ayuda">
        Un asiento registrado no se edita ni se borra (G1). Para corregir el asiento #{numeroAsiento}, registrá su reversa.
      </p>
      {!abierto ? (
        <button
          type="button"
          className="boton boton--secundario"
          onClick={() => setAbierto(true)}
        >
          Corregir con reversa
        </button>
      ) : (
        <form action={enviar} className="mov-form-reversa">
          <input type="hidden" name="asiento_id" value={asientoId} />
          <input type="hidden" name="clave" value={clave} />
          <div className="mov-campos-cabecera">
            <div className="campo">
              <label htmlFor="reversa-fecha">Fecha de la reversa</label>
              <input id="reversa-fecha" name="fecha" type="date" defaultValue={fechaPorDefecto} required />
            </div>
            <div className="campo">
              <label htmlFor="reversa-motivo">Motivo de la reversa</label>
              <input
                id="reversa-motivo"
                name="motivo"
                type="text"
                maxLength={300}
                defaultValue={`Reversa del asiento #${numeroAsiento}`}
                required
              />
            </div>
          </div>
          {estado.error && <p className="aviso aviso--alerta" role="alert">{estado.error}</p>}
          <div className="bandeja-botones">
            <button type="submit" className="boton" disabled={enviando}>
              {enviando ? 'Registrando reversa…' : 'Confirmar reversa'}
            </button>
            <button
              type="button"
              className="boton boton--secundario"
              onClick={() => setAbierto(false)}
              disabled={enviando}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
