'use client';

import Link from 'next/link';
import { useActionState, useEffect, useState } from 'react';
import type { DescalceEspejo, EstadoMisFinanzas, PropuestaPersonalResumen } from '@finperz/motor';
import { CamposActivos } from '../campos-activos';
import { formatearCentavos, hoyArgentino, nombreMes } from '../formato-dinero';
import { DescalcesInversion } from './panel-descalce';
import { PanelAvisosReversa } from './panel-avisos-reversa';
import {
  confirmarPropuestaPersonalAccion,
  crearCategoriaGastoAccion,
  crearCuentaPersonalAccion,
  descartarPropuestaPersonalAccion,
  fijarPresupuestoPersonalAccion,
  inicializarMisFinanzasAccion,
  proponerPorChatAccion,
  registrarMovimientoPersonalAccion,
  registrarSaldosInicialesAccion,
  type EstadoAccionMisFinanzas,
} from './acciones';

type Seccion = 'cuentas' | 'categorias' | 'presupuesto';
type PanelAccion = 'ninguno' | 'manual' | 'chat' | 'cuenta' | 'saldos';

const inicial: EstadoAccionMisFinanzas = {};

function useClaveIdempotencia(resultado: EstadoAccionMisFinanzas) {
  const [clave, setClave] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (resultado.ok) setClave(crypto.randomUUID());
  }, [resultado]);
  return clave;
}

function esPropuestaEspejo(tipo: PropuestaPersonalResumen['tipo_movimiento']) {
  return tipo.endsWith('_espejo');
}

function centavosATextoPesos(centavos: string | null): string {
  if (!centavos) return '0';
  const n = BigInt(centavos);
  const enteros = n / 100n;
  const resto = n % 100n;
  return resto === 0n ? enteros.toString() : `${enteros},${resto.toString().padStart(2, '0')}`;
}

function formatearCuenta(centavos: string, moneda: string): string {
  return formatearCentavos(centavos, { moneda }).replace('USD', 'US$');
}

function segmentosBarra(porcentaje: number | null, excedido: boolean) {
  const llenos = porcentaje === null ? 0 : Math.min(10, Math.round(porcentaje / 10));
  return Array.from({ length: 10 }, (_, idx) => {
    const activo = idx < llenos;
    const clase = !activo
      ? 'mf-barra__segmento'
      : excedido
        ? 'mf-barra__segmento mf-barra__segmento--excedido'
        : 'mf-barra__segmento mf-barra__segmento--lleno';
    return <span key={idx} className={clase} aria-hidden="true" />;
  });
}

export function VistaMisFinanzas({ estado, descalces = [] }: { estado: EstadoMisFinanzas; descalces?: DescalceEspejo[] }) {
  const [seccion, setSeccion] = useState<Seccion>('cuentas');
  const [panel, setPanel] = useState<PanelAccion>('ninguno');
  const [tipoManual, setTipoManual] = useState<'gasto' | 'ingreso' | 'pago_tarjeta' | 'transferencia'>('gasto');
  const [tipoCuentaNueva, setTipoCuentaNueva] = useState<'bancos' | 'billetera_personal' | 'tarjetas_credito' | 'inversiones' | 'prestamo_personal'>('bancos');

  const [resActivar, enviarActivar, pendActivar] = useActionState(inicializarMisFinanzasAccion, inicial);
  const [resSaldos, enviarSaldos, pendSaldos] = useActionState(registrarSaldosInicialesAccion, inicial);
  const [resCuenta, enviarCuenta, pendCuenta] = useActionState(crearCuentaPersonalAccion, inicial);
  const [resCategoria, enviarCategoria, pendCategoria] = useActionState(crearCategoriaGastoAccion, inicial);
  const [resMov, enviarMov, pendMov] = useActionState(registrarMovimientoPersonalAccion, inicial);
  const [resChat, enviarChat, pendChat] = useActionState(proponerPorChatAccion, inicial);
  const [resConf, enviarConf, pendConf] = useActionState(confirmarPropuestaPersonalAccion, inicial);
  const [resDesc, enviarDesc, pendDesc] = useActionState(descartarPropuestaPersonalAccion, inicial);
  const [resPres, enviarPres, pendPres] = useActionState(fijarPresupuestoPersonalAccion, inicial);

  const claveActivar = useClaveIdempotencia(resActivar);
  const claveSaldos = useClaveIdempotencia(resSaldos);
  const claveCuenta = useClaveIdempotencia(resCuenta);
  const claveCategoria = useClaveIdempotencia(resCategoria);
  const claveMov = useClaveIdempotencia(resMov);
  const claveChat = useClaveIdempotencia(resChat);
  const claveConf = useClaveIdempotencia(resConf);
  const claveDesc = useClaveIdempotencia(resDesc);
  const clavePres = useClaveIdempotencia(resPres);

  if (!estado.inicializado) {
    return (
      <div>
        <div className="mf-cabecera">
          <div>
            <p className="etiqueta">/ Mis finanzas :</p>
            <h1 className="titulo">Tus finanzas personales, aparte del negocio</h1>
          </div>
          <Link className="boton boton--secundario boton--chico" href="/">
            Volver al negocio
          </Link>
        </div>
        <section className="mf-panel" aria-label="Activar Mis finanzas">
          <h2 className="subtitulo">Todavía no activaste Mis finanzas</h2>
          <p className="ayuda">
            Podés llevar tus cuentas personales, gastos diarios y presupuesto mensual en un espacio separado del negocio.
            Solo vos tenés acceso.
          </p>
          <form className="formulario" action={enviarActivar} aria-busy={pendActivar}>
            <input type="hidden" name="clave" value={claveActivar} />
            {resActivar.error && <p className="error" role="alert">{resActivar.error}</p>}
            <button type="submit" className="boton boton--fuego" disabled={pendActivar}>
              {pendActivar ? 'Activando…' : 'Activar Mis finanzas'}
            </button>
          </form>
        </section>
      </div>
    );
  }

  const libroId = estado.libro_id ?? '';
  const hoy = hoyArgentino();
  const cuentasMedios = estado.cuentas.filter((c) => c.grupo !== 'negocio' && c.moneda === 'ARS');
  const cuentasActivasPlata = estado.cuentas.filter((c) => c.tipo === 'activo' && c.grupo !== 'negocio' && c.moneda === 'ARS');
  const tarjetas = estado.cuentas.filter((c) => c.grupo === 'tarjeta' && c.moneda === 'ARS');

  return (
    <div>
      <div className="mf-cabecera">
        <div>
          <p className="etiqueta">/ Mis finanzas · {nombreMes(estado.mes)} :</p>
          <h1 className="titulo">Tus cuentas y gastos</h1>
        </div>
        <Link className="boton boton--secundario boton--chico" href="/">
          Volver al negocio
        </Link>
      </div>

      <section className="mf-resumen" aria-label="Resumen del mes">
        <div className="mf-kpi">
          <p className="etiqueta">/ Lo que entró :</p>
          <p className="mf-kpi__valor">
            {formatearCentavos(estado.total_ingresos_mes_centavos, { conSigno: true })}
          </p>
        </div>
        <div className="mf-kpi">
          <p className="etiqueta">/ Lo que gastaste :</p>
          <p className="mf-kpi__valor mf-monto--negativo">
            {BigInt(estado.total_gastos_mes_centavos) > 0n
              ? `− ${formatearCentavos(estado.total_gastos_mes_centavos)}`
              : formatearCentavos('0')}
          </p>
        </div>
      </section>

      <nav className="mf-nav" aria-label="Secciones de Mis finanzas">
        <button
          type="button"
          className={seccion === 'cuentas' ? 'mf-nav__tab mf-nav__tab--activa' : 'mf-nav__tab'}
          aria-pressed={seccion === 'cuentas'}
          onClick={() => setSeccion('cuentas')}
        >
          Mis cuentas
        </button>
        <button
          type="button"
          className={seccion === 'categorias' ? 'mf-nav__tab mf-nav__tab--activa' : 'mf-nav__tab'}
          aria-pressed={seccion === 'categorias'}
          onClick={() => setSeccion('categorias')}
        >
          Categorías de gasto
        </button>
        <button
          type="button"
          className={seccion === 'presupuesto' ? 'mf-nav__tab mf-nav__tab--activa' : 'mf-nav__tab'}
          aria-pressed={seccion === 'presupuesto'}
          onClick={() => setSeccion('presupuesto')}
        >
          Presupuesto
        </button>
      </nav>

      <div className="mf-acciones-rapidas">
        <button
          type="button"
          className="boton boton--fuego boton--chico"
          onClick={() => setPanel(panel === 'manual' ? 'ninguno' : 'manual')}
        >
          Cargar movimiento
        </button>
        <button
          type="button"
          className="boton boton--secundario boton--chico"
          onClick={() => setPanel(panel === 'chat' ? 'ninguno' : 'chat')}
        >
          Cargar por chat
        </button>
        <button
          type="button"
          className="boton boton--secundario boton--chico"
          onClick={() => setPanel(panel === 'cuenta' ? 'ninguno' : 'cuenta')}
        >
          Agregar cuenta
        </button>
        {!estado.saldos_iniciales_cargados && (
          <button
            type="button"
            className="boton boton--secundario boton--chico"
            onClick={() => setPanel(panel === 'saldos' ? 'ninguno' : 'saldos')}
          >
            Saldos iniciales
          </button>
        )}
      </div>

      <PanelAvisosReversa avisos={estado.avisos_reversa_negocio} />

      <DescalcesInversion iniciales={descalces} estado={estado} avisos={estado.avisos_reversa_negocio} />

      {panel === 'saldos' && !estado.saldos_iniciales_cargados && (
        <section className="mf-panel" aria-label="Cargar saldos iniciales">
          <h2 className="subtitulo">Saldos iniciales</h2>
          <p className="ayuda">
            Indicá con cuánta plata arrancás hoy en tus cuentas y cuánto tenés pendiente en tarjetas o préstamos.
            Las cuentas que dejés vacías arrancan en $ 0.
          </p>
          <p className="ayuda">Los saldos iniciales se cargan en pesos: las cuentas en dólares no se ofrecen acá.</p>
          <form className="formulario" action={enviarSaldos} aria-busy={pendSaldos}>
            <input type="hidden" name="libro_id" value={libroId} />
            <input type="hidden" name="clave" value={claveSaldos} />
            <div className="mf-form-inline">
              {cuentasMedios.map((c) => (
                <div key={c.id} className="campo">
                  <label htmlFor={`mf-saldo-${c.id}`}>
                    {c.nombre} ({c.grupo === 'tarjeta' || c.grupo === 'prestamo' ? 'pendiente' : 'disponible'})
                  </label>
                  <input
                    id={`mf-saldo-${c.id}`}
                    name={`saldo_${c.id}`}
                    type="text"
                    placeholder="Ej.: 150.000"
                  />
                </div>
              ))}
            </div>
            {resSaldos.error && <p className="error" role="alert">{resSaldos.error}</p>}
            {resSaldos.ok && <p className="ayuda">{resSaldos.ok}</p>}
            <button type="submit" className="boton boton--fuego" disabled={pendSaldos}>
              {pendSaldos ? 'Guardando…' : 'Guardar saldos iniciales'}
            </button>
          </form>
        </section>
      )}

      {panel === 'manual' && (
        <section className="mf-panel" aria-label="Cargar movimiento a mano">
          <h2 className="subtitulo">Cargar movimiento</h2>
          <p className="ayuda">Los movimientos se cargan en pesos: las cuentas en dólares no se ofrecen acá.</p>
          <form className="formulario" action={enviarMov} aria-busy={pendMov}>
            <input type="hidden" name="libro_id" value={libroId} />
            <input type="hidden" name="clave" value={claveMov} />
            <div className="mf-form-inline">
              <div className="campo">
                <label htmlFor="mf-tipo">Qué pasó</label>
                <select
                  id="mf-tipo"
                  name="tipo_movimiento"
                  value={tipoManual}
                  onChange={(e) => setTipoManual(e.target.value as typeof tipoManual)}
                >
                  <option value="gasto">Gasto</option>
                  <option value="ingreso">Ingreso</option>
                  <option value="pago_tarjeta">Pago de tarjeta</option>
                  <option value="transferencia">Movimiento entre cuentas</option>
                </select>
              </div>
              <div className="campo">
                <label htmlFor="mf-monto">Monto en pesos</label>
                <input id="mf-monto" name="monto" type="text" placeholder="Ej.: 12.500" required />
              </div>
              <div className="campo">
                <label htmlFor="mf-fecha">Fecha</label>
                <input id="mf-fecha" name="fecha" type="date" defaultValue={hoy} required />
              </div>
            </div>

            {tipoManual === 'gasto' && (
              <div className="mf-form-inline">
                <div className="campo">
                  <label htmlFor="mf-cat-gasto">Categoría de gasto</label>
                  <select id="mf-cat-gasto" name="cuenta_destino_id" required>
                    {estado.categorias_gasto.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="mf-medio-gasto">Con qué pagaste</label>
                  <select id="mf-medio-gasto" name="cuenta_origen_id" required>
                    {cuentasMedios.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {tipoManual === 'ingreso' && (
              <div className="mf-form-inline">
                <div className="campo">
                  <label htmlFor="mf-cat-ing">De dónde vino</label>
                  <select id="mf-cat-ing" name="cuenta_origen_id" required>
                    {estado.categorias_ingreso.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="mf-dest-ing">Dónde entró</label>
                  <select id="mf-dest-ing" name="cuenta_destino_id" required>
                    {cuentasActivasPlata.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {tipoManual === 'pago_tarjeta' && (
              <div className="mf-form-inline">
                <div className="campo">
                  <label htmlFor="mf-tarjeta">Tarjeta que pagaste</label>
                  <select id="mf-tarjeta" name="cuenta_destino_id" required>
                    {tarjetas.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="mf-desde-tarjeta">Desde qué cuenta</label>
                  <select id="mf-desde-tarjeta" name="cuenta_origen_id" required>
                    {cuentasActivasPlata.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {tipoManual === 'transferencia' && (
              <div className="mf-form-inline">
                <div className="campo">
                  <label htmlFor="mf-trans-origen">Desde</label>
                  <select id="mf-trans-origen" name="cuenta_origen_id" required>
                    {cuentasMedios.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="mf-trans-destino">Hacia</label>
                  <select id="mf-trans-destino" name="cuenta_destino_id" required>
                    {cuentasMedios.map((c) => (
                      <option key={c.id} value={c.id}>{c.nombre}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="campo">
              <label htmlFor="mf-desc">Nota (opcional)</label>
              <input id="mf-desc" name="descripcion" type="text" placeholder="Ej.: Compra semanal" maxLength={300} />
            </div>

            {resMov.error && <p className="error" role="alert">{resMov.error}</p>}
            {resMov.ok && <p className="ayuda">{resMov.ok}</p>}
            <button type="submit" className="boton boton--fuego" disabled={pendMov}>
              {pendMov ? 'Guardando…' : 'Guardar movimiento'}
            </button>
          </form>
        </section>
      )}

      {panel === 'chat' && (
        <section className="mf-panel" aria-label="Cargar por chat">
          <h2 className="subtitulo">Cargar por chat</h2>
          <p className="ayuda">
            Escribí qué pasó en tus palabras. Preparamos una propuesta y no guardamos nada hasta que la confirmes.
          </p>
          <p className="ayuda">
            El chat de «Mis finanzas» trabaja solo en pesos: si mencionás dólares o una cuenta en dólares, te avisa y no arma ninguna propuesta.
          </p>
          <p className="ayuda">
            Si escribís un pase entre tus cuentas en pesos, te propone la transferencia para que la confirmes.
          </p>
          <form className="formulario" action={enviarChat} aria-busy={pendChat}>
            <input type="hidden" name="libro_id" value={libroId} />
            <input type="hidden" name="clave" value={claveChat} />
            <div className="campo">
              <label htmlFor="mf-chat-texto">Contanos el movimiento</label>
              <input
                id="mf-chat-texto"
                name="texto"
                type="text"
                placeholder="Ej.: Gasté 12.500 en el súper con la Visa"
                maxLength={400}
                required
              />
            </div>
            {resChat.error && <p className="error" role="alert">{resChat.error}</p>}
            {resChat.ok && <p className="ayuda">{resChat.ok}</p>}
            <button type="submit" className="boton boton--fuego" disabled={pendChat}>
              {pendChat ? 'Armando propuesta…' : 'Armar propuesta'}
            </button>
          </form>
        </section>
      )}

      {panel === 'cuenta' && (
        <section className="mf-panel" aria-label="Agregar cuenta personal">
          <h2 className="subtitulo">Agregar cuenta</h2>
          <form className="formulario" action={enviarCuenta} aria-busy={pendCuenta}>
            <input type="hidden" name="libro_id" value={libroId} />
            <input type="hidden" name="clave" value={claveCuenta} />
            <div className="mf-form-inline">
              <div className="campo">
                <label htmlFor="mf-cta-tipo">Tipo</label>
                <select
                  id="mf-cta-tipo"
                  name="tipo_cuenta"
                  value={tipoCuentaNueva}
                  onChange={(e) => setTipoCuentaNueva(e.target.value as typeof tipoCuentaNueva)}
                >
                  <option value="bancos">Banco</option>
                  <option value="billetera_personal">Billetera</option>
                  <option value="tarjetas_credito">Tarjeta de crédito</option>
                  <option value="inversiones">Inversión</option>
                  <option value="prestamo_personal">Préstamo</option>
                </select>
              </div>
              <div className="campo">
                <label htmlFor="mf-cta-nombre">Nombre</label>
                <input id="mf-cta-nombre" name="nombre" type="text" placeholder="Ej.: Visa Banco Norte" maxLength={120} required />
              </div>
              {(tipoCuentaNueva === 'inversiones' || tipoCuentaNueva === 'prestamo_personal') && (
                <div className="campo">
                  <label htmlFor="mf-cta-plazo">Plazo</label>
                  <select id="mf-cta-plazo" name="plazo" defaultValue="corto">
                    <option value="corto">Hasta 12 meses</option>
                    <option value="largo">Más de 12 meses</option>
                  </select>
                </div>
              )}
            </div>
            {resCuenta.error && <p className="error" role="alert">{resCuenta.error}</p>}
            {resCuenta.ok && <p className="ayuda">{resCuenta.ok}</p>}
            <button type="submit" className="boton boton--fuego" disabled={pendCuenta}>
              {pendCuenta ? 'Agregando…' : 'Agregar cuenta'}
            </button>
          </form>
        </section>
      )}

      {estado.propuestas_pendientes.length > 0 && (
        <section className="mf-panel" aria-label="Propuestas para confirmar">
          <h2 className="subtitulo">Para confirmar</h2>
          {resConf.error && <p className="error" role="alert">{resConf.error}</p>}
          {resDesc.error && <p className="error" role="alert">{resDesc.error}</p>}
          <ul className="mf-lista">
            {estado.propuestas_pendientes.map((prop) => (
              <li key={prop.id} className="mf-lista__fila">
                <div>
                  <strong>{prop.texto_original}</strong>
                  <p className="ayuda">
                    {prop.tipo_movimiento === 'transferencia' ? (
                      `Pase entre cuentas: ${prop.cuenta_origen_nombre ?? 'A definir'} → ${prop.cuenta_destino_nombre ?? 'A definir'}`
                    ) : (
                      <>
                        {prop.cuenta_destino_nombre ? `${prop.cuenta_destino_nombre}` : 'A definir'}
                        {prop.cuenta_origen_nombre ? ` · ${prop.cuenta_origen_nombre}` : ''}
                      </>
                    )}
                    {' · '}
                    {formatearCentavos(prop.monto_centavos)}
                  </p>
                  {prop.tipo_movimiento === 'retiro_espejo' && prop.aviso_devolucion && (
                    <div className="aviso mf-aviso-retiro" role="note">
                      <p>
                        <strong>Te quedan puestos {formatearCentavos(prop.aviso_devolucion.puestos_centavos)}.</strong>{' '}
                        {prop.aviso_devolucion.hasta_centavos === '0'
                          ? 'Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.'
                          : `Hoy podés pedir hasta ${formatearCentavos(prop.aviso_devolucion.hasta_centavos)} porque el negocio arrancó debiendo más de lo que tenía.`}
                      </p>
                      <p>Las ganancias van por su camino: esto no las impide.</p>
                    </div>
                  )}
                </div>
                <div className="mf-form-inline">
                  <form action={enviarConf}>
                    <CamposActivos>
                    <input type="hidden" name="libro_id" value={libroId} />
                    <input type="hidden" name="propuesta_id" value={prop.id} />
                    <input type="hidden" name="clave" value={claveConf} />
                    {esPropuestaEspejo(prop.tipo_movimiento) && (
                      <select aria-label="Cuenta personal para esta operación" name="cuenta_personal_id" required>
                        {cuentasActivasPlata.map((c) => (
                          <option key={c.id} value={c.id}>{c.nombre}</option>
                        ))}
                      </select>
                    )}
                    {prop.tipo_movimiento === 'retiro_espejo' && (
                      <>
                        <input
                          aria-label="Como ganancia en pesos"
                          name="monto_ganancia"
                          type="text"
                          defaultValue={centavosATextoPesos(prop.monto_ganancia_sugerido_centavos)}
                          placeholder="Ganancia"
                        />
                        <input
                          aria-label="Como devolución de tu inversión en pesos"
                          name="monto_devolucion"
                          type="text"
                          defaultValue={centavosATextoPesos(prop.monto_devolucion_sugerido_centavos)}
                          placeholder="Devolución"
                        />
                      </>
                    )}
                    <button type="submit" className="boton boton--fuego boton--chico" disabled={pendConf}>
                      Confirmar
                    </button>
                    </CamposActivos>
                  </form>
                  <form action={enviarDesc}>
                    <input type="hidden" name="libro_id" value={libroId} />
                    <input type="hidden" name="propuesta_id" value={prop.id} />
                    <input type="hidden" name="clave" value={claveDesc} />
                    <button type="submit" className="boton boton--secundario boton--chico" disabled={pendDesc}>
                      Descartar
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {seccion === 'cuentas' && (
        <section aria-label="Mis cuentas">
          <div className="mf-grilla">
            {estado.cuentas.map((cta) => {
              const saldo = BigInt(cta.saldo_centavos);
              const textoTarjeta = cta.grupo === 'tarjeta' && saldo > 0n
                ? `Debés en ${cta.nombre}`
                : cta.etiqueta_saldo;
              return (
                <article key={cta.id} className="mf-tarjeta">
                  <p className="etiqueta">/ {textoTarjeta} :</p>
                  <h3>{cta.nombre}</h3>
                  <p className={cta.grupo === 'tarjeta' && saldo > 0n ? 'mf-monto mf-monto--negativo' : 'mf-monto'}>
                    {formatearCuenta(cta.saldo_centavos, cta.moneda)}
                  </p>
                  {cta.moneda !== 'ARS' && (
                    <p className="mf-monto-pesos">{formatearCentavos(cta.saldo_pesos_centavos)} al cargar</p>
                  )}
                </article>
              );
            })}
          </div>

          <div className="mf-panel" style={{ marginTop: 'var(--space-6)' }}>
            <h2 className="subtitulo">Movimientos del mes</h2>
            {estado.movimientos.length === 0 ? (
              <p className="ayuda">Todavía no cargaste movimientos este mes. Arrancá con el primero.</p>
            ) : (
              <ul className="mf-lista">
                {estado.movimientos.map((mov) => (
                  <li key={mov.id} className="mf-lista__fila">
                    <div>
                      <strong>{mov.descripcion}</strong>
                      <p className="ayuda">{mov.fecha}</p>
                    </div>
                    <span className={mov.suma_a_gasto ? 'mf-monto mf-monto--negativo' : 'mf-monto'}>
                      {mov.suma_a_gasto
                        ? `− ${formatearCentavos(mov.monto_centavos)}`
                        : mov.suma_a_ingreso
                          ? `+ ${formatearCentavos(mov.monto_centavos)}`
                          : formatearCentavos(mov.monto_centavos)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {seccion === 'categorias' && (
        <section aria-label="Categorías de gasto">
          <div className="mf-panel">
            <h2 className="subtitulo">Nueva categoría de gasto</h2>
            <form className="mf-form-inline" action={enviarCategoria} aria-busy={pendCategoria}>
              <input type="hidden" name="libro_id" value={libroId} />
              <input type="hidden" name="clave" value={claveCategoria} />
              <div className="campo">
                <label htmlFor="mf-cat-nueva">Nombre de la categoría</label>
                <input id="mf-cat-nueva" name="nombre" type="text" placeholder="Ej.: Mascotas" maxLength={80} required />
              </div>
              <button type="submit" className="boton boton--fuego" disabled={pendCategoria}>
                {pendCategoria ? 'Agregando…' : 'Agregar categoría'}
              </button>
            </form>
            {resCategoria.error && <p className="error" role="alert">{resCategoria.error}</p>}
          </div>

          <ul className="mf-lista">
            {estado.categorias_gasto.map((cat) => (
              <li key={cat.id} className="mf-lista__fila">
                <div>
                  <strong>{cat.nombre}</strong>
                  <p className="ayuda">Gastaste este mes</p>
                </div>
                <span className="mf-monto">
                  {formatearCentavos(cat.gastado_mes_centavos)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {seccion === 'presupuesto' && (
        <section aria-label="Presupuesto">
          <div className="mf-panel">
            <h2 className="subtitulo">Fijar presupuesto del mes</h2>
            <form className="mf-form-inline" action={enviarPres} aria-busy={pendPres}>
              <input type="hidden" name="libro_id" value={libroId} />
              <input type="hidden" name="clave" value={clavePres} />
              <input type="hidden" name="mes" value={estado.mes} />
              <div className="campo">
                <label htmlFor="mf-pres-cat">Categoría</label>
                <select id="mf-pres-cat" name="cuenta_id" required>
                  {estado.categorias_gasto.map((c) => (
                    <option key={c.id} value={c.id}>{c.nombre}</option>
                  ))}
                </select>
              </div>
              <div className="campo">
                <label htmlFor="mf-pres-monto">Tope mensual en pesos</label>
                <input id="mf-pres-monto" name="monto" type="text" placeholder="Ej.: 100.000" required />
              </div>
              <button type="submit" className="boton boton--fuego" disabled={pendPres}>
                {pendPres ? 'Guardando…' : 'Guardar presupuesto'}
              </button>
            </form>
            {resPres.error && <p className="error" role="alert">{resPres.error}</p>}
            {resPres.ok && <p className="ayuda">{resPres.ok}</p>}
          </div>

          <div className="mf-grilla">
            {estado.categorias_gasto.map((cat) => {
              const clase = cat.estado === 'excedido'
                ? 'mf-tarjeta mf-tarjeta--excedido'
                : cat.estado === 'aviso'
                  ? 'mf-tarjeta mf-tarjeta--alerta'
                  : 'mf-tarjeta';
              const restante = cat.restante_centavos !== null ? BigInt(cat.restante_centavos) : null;
              return (
                <article key={cat.id} className={clase}>
                  <h3>{cat.nombre}</h3>
                  <p className="ayuda">
                    Gastaste {formatearCentavos(cat.gastado_mes_centavos)}
                    {cat.presupuesto_mes_centavos ? ` de ${formatearCentavos(cat.presupuesto_mes_centavos)}` : ' · Sin presupuesto'}
                  </p>
                  {cat.presupuesto_mes_centavos && (
                    <>
                      <div className="mf-barra" aria-label={`Uso del presupuesto: ${cat.porcentaje_entero ?? 0}%`}>
                        {segmentosBarra(cat.porcentaje_entero, cat.estado === 'excedido')}
                      </div>
                      {restante !== null && restante >= 0n && (
                        <p className="ayuda">Te queda {formatearCentavos(restante)}</p>
                      )}
                      {restante !== null && restante < 0n && (
                        <p className="mf-excedido">Te pasaste por {formatearCentavos(-restante)}</p>
                      )}
                      {cat.estado === 'aviso' && (
                        <p className="mf-aviso">Aviso: llegaste al 80 % del presupuesto</p>
                      )}
                      {cat.estado === 'excedido' && (
                        <p className="mf-excedido">Te pasaste del presupuesto del mes</p>
                      )}
                    </>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
