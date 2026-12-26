'use client';

import { useActionState, useEffect, useRef, useState, type RefObject } from 'react';
import { CamposActivos } from '../../campos-activos';
import { guardarMedioPago, type EstadoMedioPago } from './acciones';

export type GrupoCuenta = 'efectivo' | 'acreditar' | 'bancos' | 'disponible' | 'otras';

export type CuentaOpcion = {
  id: string;
  codigo: string;
  nombre: string;
  grupo: GrupoCuenta;
};

export type MedioPagoItem = {
  id: string;
  nombre: string;
  tipo_destino: 'cuenta' | 'cuenta_corriente_clientes' | 'consumo_interno' | null;
  cuenta_id: string | null;
  cuenta_codigo: string | null;
  cuenta_nombre: string | null;
  canal: 'salon' | 'delivery' | null;
  estado: 'pendiente' | 'asignado';
  ventas_pendientes: number;
  dias_pendientes: number;
  dias_pendientes_fechas: string[];
};

export type AvisoCuenta = { codigo: string; nombre: string };
export type GuiaDestino = { efectivo?: string; acreditar?: string; delivery?: string; banco?: string };

const inicial: EstadoMedioPago = {};
const GRUPOS: [GrupoCuenta, string][] = [
  ['efectivo', 'Efectivo'],
  ['acreditar', 'Cuentas a acreditar'],
  ['bancos', 'Bancos'],
  ['disponible', 'Cuenta disponible de Mercado Pago'],
  ['otras', 'Otras cuentas'],
];

function cantidad(n: number, uno: string, varios: string) {
  return `${n} ${n === 1 ? uno : varios}`;
}

function destinoInicial(medio: MedioPagoItem) {
  if (medio.tipo_destino === 'cuenta_corriente_clientes') return 'cuenta_corriente_clientes';
  if (medio.tipo_destino === 'consumo_interno') return 'consumo_interno';
  return medio.cuenta_id ?? '';
}

function resumenDestino(medio: MedioPagoItem) {
  if (medio.tipo_destino === 'cuenta_corriente_clientes') return 'Cuenta corriente de clientes (subcuenta por persona)';
  if (medio.tipo_destino === 'consumo_interno') return 'Consumo interno al costo (Publicidad / CMV)';
  if (medio.cuenta_id) return `${medio.cuenta_codigo} · ${medio.cuenta_nombre}`;
  return 'Sin destino';
}

function AvisoDisponible({ aviso }: { aviso: AvisoCuenta }) {
  return (
    <div className="aviso aviso--alerta" role="alert">
      <strong>Vas a ver como disponible plata que todavía no se acreditó, y no se podrá controlar contra Mercado Pago.</strong>{' '}
      <span>Para las ventas de Fudo elegí la cuenta «a acreditar»: {aviso.codigo} · {aviso.nombre}.</span>
    </div>
  );
}

function SelectDestino({ id, cuentas, valor, cambiar, selectRef }: {
  id: string; cuentas: CuentaOpcion[]; valor: string; cambiar?: (valor: string) => void;
  selectRef?: RefObject<HTMLSelectElement | null>;
}) {
  return (
    <select ref={selectRef} id={id} name="destino" value={valor} onChange={cambiar ? (e) => cambiar(e.target.value) : undefined}
      defaultValue={cambiar ? undefined : valor} required>
      <option value="">Elegí un destino</option>
      <option value="cuenta_corriente_clientes">Cuenta corriente de clientes (subcuenta por persona)</option>
      <option value="consumo_interno">Consumo interno al costo (Publicidad / CMV)</option>
      {GRUPOS.map(([grupo, etiqueta]) => {
        const opciones = cuentas.filter((c) => c.grupo === grupo);
        return opciones.length > 0 && (
          <optgroup key={grupo} label={etiqueta}>
            {opciones.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
          </optgroup>
        );
      })}
    </select>
  );
}

function SelectCanal({ id, valor }: { id: string; valor: string }) {
  return (
    <select id={id} name="canal" defaultValue={valor} required>
      <option value="">Elegí un canal</option>
      <option value="salon">Salón</option>
      <option value="delivery">Delivery</option>
    </select>
  );
}

function FilaMedioPago({ libroId, medio, cuentas, disponibleAviso, puedeAsignar, onGuardado }: {
  libroId: string; medio: MedioPagoItem; cuentas: CuentaOpcion[]; disponibleAviso: Record<string, AvisoCuenta>;
  puedeAsignar: boolean; onGuardado: (mensaje: string) => void;
}) {
  const [estado, accion, enviando] = useActionState(async (previo: EstadoMedioPago, campos: FormData) => {
    try {
      const resultado = await guardarMedioPago(previo, campos);
      onGuardado(resultado.ok ?? '');
      return resultado;
    } catch (error) {
      onGuardado('');
      throw error;
    }
  }, inicial);
  const pendiente = medio.estado === 'pendiente';
  const [editando, setEditando] = useState(pendiente && puedeAsignar);
  const [destino, setDestino] = useState(destinoInicial(medio));
  const esTransferencia = /transfer/i.test(medio.nombre);
  const aviso = destino && !esTransferencia ? disponibleAviso[destino] : undefined;
  const avisoActual = !pendiente && !editando && !esTransferencia && medio.cuenta_id ? disponibleAviso[medio.cuenta_id] : undefined;
  const cambiarRef = useRef<HTMLButtonElement>(null);
  const destinoRef = useRef<HTMLSelectElement>(null);
  const enfocarDestino = useRef(false);
  const enfocarCambiar = useRef(false);

  useEffect(() => {
    if (estado.ok) setEditando(false);
  }, [estado]);
  useEffect(() => {
    if (editando && enfocarDestino.current) {
      enfocarDestino.current = false;
      destinoRef.current?.focus();
    } else if (!editando && enfocarCambiar.current) {
      enfocarCambiar.current = false;
      cambiarRef.current?.focus();
    }
  }, [editando]);

  return (
    <form action={accion} className="tarjeta" data-medio={medio.nombre} data-estado={medio.estado}>
      <CamposActivos>
        <input type="hidden" name="libro_id" value={libroId} />
        <input type="hidden" name="nombre" value={medio.nombre} />
        <div className="medio-cabecera">
          <div>
            <p className="etiqueta">{pendiente ? '/ Falta asignar :' : '/ Medio ya asignado :'}</p>
            <strong>{medio.nombre}</strong>
            {pendiente ? (
              <>
                <p className="ayuda">{puedeAsignar
                  ? 'Aparece en las ventas de Fudo. Elegí el destino y el canal.'
                  : 'Aparece en las ventas de Fudo. Falta asignar destino y canal.'}</p>
                {(medio.ventas_pendientes > 0 || medio.dias_pendientes > 0) && (
                  <p className="ayuda">
                    <strong>Frena {cantidad(medio.ventas_pendientes, 'venta', 'ventas')} en {cantidad(medio.dias_pendientes, 'día', 'días')}</strong> en la bandeja.
                  </p>
                )}
              </>
            ) : !editando ? (
              <p className="ayuda">{resumenDestino(medio)} · {medio.canal === 'delivery' ? 'Delivery' : 'Salón'}</p>
            ) : null}
          </div>
          <div className="acciones acciones--tinta">
            <span className={pendiente ? 'etiqueta medio-estado--pendiente' : 'etiqueta'}>
              {pendiente ? 'Esperando asignación' : editando ? 'Editando' : 'Asignado'}
            </span>
            {puedeAsignar && !pendiente && !editando && (
              <button ref={cambiarRef} type="button" className="boton boton--secundario boton--chico"
                onClick={() => { setDestino(destinoInicial(medio)); enfocarDestino.current = true; setEditando(true); }}>Cambiar</button>
            )}
          </div>
        </div>

        {!pendiente && !editando && avisoActual && <AvisoDisponible aviso={avisoActual} />}

        {editando && (
          <>
            <div className="medio-campos">
              <div className="campo">
                <label htmlFor={`destino-${medio.id}`}>Destino</label>
                <SelectDestino id={`destino-${medio.id}`} cuentas={cuentas} valor={destino} cambiar={setDestino} selectRef={destinoRef} />
              </div>
              <div className="campo">
                <label htmlFor={`canal-${medio.id}`}>Canal</label>
                <SelectCanal id={`canal-${medio.id}`} valor={medio.canal ?? ''} />
              </div>
              <div className="medio-accion">
                <button type="submit" className="boton boton--tinta boton--chico" disabled={enviando}>
                  {enviando ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
            </div>
            {aviso && <AvisoDisponible aviso={aviso} />}
            {!pendiente && (
              <>
                <p className="ayuda">
                  <strong>{medio.ventas_pendientes === 1 ? '1 venta pendiente pasa' : `${medio.ventas_pendientes} ventas pendientes pasan`}</strong>{' '}
                  a la cuenta nueva. Las ya confirmadas no cambian; si estaban mal, se corrigen con un asiento manual (Debe cuenta correcta / Haber cuenta anterior).
                </p>
                <div>
                  <button type="button" className="boton boton--secundario boton--chico"
                    onClick={() => { setDestino(destinoInicial(medio)); enfocarCambiar.current = true; setEditando(false); }}>Cancelar</button>
                </div>
              </>
            )}
          </>
        )}

        {estado.error && <p className="error" role="alert">{estado.error}</p>}
      </CamposActivos>
    </form>
  );
}

function NuevoMedioPago({ libroId, cuentas, disponibleAviso, onGuardado }: {
  libroId: string; cuentas: CuentaOpcion[]; disponibleAviso: Record<string, AvisoCuenta>;
  onGuardado: (mensaje: string) => void;
}) {
  const [estado, accion, enviando] = useActionState(async (previo: EstadoMedioPago, campos: FormData) => {
    try {
      const resultado = await guardarMedioPago(previo, campos);
      onGuardado(resultado.ok ?? '');
      return resultado;
    } catch (error) {
      onGuardado('');
      throw error;
    }
  }, inicial);
  const [destino, setDestino] = useState('');
  const [nombre, setNombre] = useState('');
  const aviso = destino && !/transfer/i.test(nombre) ? disponibleAviso[destino] : undefined;

  return (
    <form action={accion} className="tarjeta tarjeta--interna">
      <CamposActivos>
        <input type="hidden" name="libro_id" value={libroId} />
        <p className="etiqueta">/ Agregar medio de pago :</p>
        <div className="medio-campos">
          <div className="campo">
            <label htmlFor="nuevo-nombre">Nombre en el punto de venta</label>
            <input id="nuevo-nombre" name="nombre" type="text" maxLength={120} placeholder="Ej. Efectivo, Mercado Pago QR"
              value={nombre} onChange={(e) => setNombre(e.target.value)} required />
          </div>
          <div className="campo">
            <label htmlFor="nuevo-destino">Destino</label>
            <SelectDestino id="nuevo-destino" cuentas={cuentas} valor={destino} cambiar={setDestino} />
          </div>
          <div className="campo">
            <label htmlFor="nuevo-canal">Canal</label>
            <SelectCanal id="nuevo-canal" valor="" />
          </div>
          <div className="medio-accion">
            <button type="submit" className="boton boton--tinta boton--chico" disabled={enviando}>
              {enviando ? 'Guardando…' : 'Agregar'}
            </button>
          </div>
        </div>
        {aviso && <AvisoDisponible aviso={aviso} />}
        {estado.error && <p className="error" role="alert">{estado.error}</p>}
      </CamposActivos>
    </form>
  );
}

function GuiaDeDestino({ guia }: { guia: GuiaDestino }) {
  return (
    <section className="tarjeta medio-guia-tarjeta" aria-labelledby="guia-destino">
      <div className="medio-guia-cab">
        <p className="etiqueta">/ Guía de destino :</p>
        <h2 id="guia-destino" className="medio-guia-titulo">A qué cuenta va cada medio</h2>
      </div>
      <ul className="medio-guia">
        <li>
          <strong>Efectivo</strong>
          <span>Va a <strong>Caja{guia.efectivo ? ` · ${guia.efectivo}` : ''}</strong>. El canal se elige: puede ser <strong>Salón</strong> o <strong>Delivery</strong>.</span>
        </li>
        <li>
          <strong>Billetera o tarjeta</strong>
          <span>Va a su cuenta <strong>«a acreditar»</strong>. Nunca a la cuenta <strong>«disponible»</strong> de una billetera de Mercado Pago.{guia.acreditar ? ` Por ejemplo ${guia.acreditar}.` : ''}</span>
        </li>
        <li>
          <strong>App de delivery</strong>
          <span>Va a su cuenta <strong>«a acreditar»</strong>{guia.delivery ? `, por ejemplo ${guia.delivery},` : ''} y lleva canal <strong>Delivery</strong>.</span>
        </li>
        <li>
          <strong>Transferencia</strong>
          <span>Va a la cuenta donde entra la plata{guia.banco ? `, por ejemplo ${guia.banco}` : ''}. Si la transferencia entra a la billetera, va a su cuenta disponible.</span>
        </li>
        <li>
          <strong>Cuenta corriente de clientes</strong>
          <span>Va a la subcuenta de cada cliente; se elige en la bandeja.</span>
        </li>
        <li>
          <strong>Consumo interno</strong>
          <span>No es venta ni cobro. Se registra al costo: sube Publicidad y promociones y baja Costo de mercadería vendida.</span>
        </li>
      </ul>
    </section>
  );
}

export function ListaMediosPago({ libroId, medios, cuentas, guia, disponibleAviso, cuentasEnDolares = [], puedeAsignar }: {
  libroId: string; medios: MedioPagoItem[]; cuentas: CuentaOpcion[]; guia: GuiaDestino;
  disponibleAviso: Record<string, AvisoCuenta>; cuentasEnDolares?: AvisoCuenta[]; puedeAsignar: boolean;
}) {
  const [guardado, setGuardado] = useState('');
  const pendientes = medios.filter((m) => m.estado === 'pendiente');
  const asignados = medios.filter((m) => m.estado === 'asignado');
  const totalVentas = pendientes.reduce((suma, m) => suma + m.ventas_pendientes, 0);
  const totalDias = new Set(pendientes.flatMap((m) => m.dias_pendientes_fechas)).size;
  const fila = (medio: MedioPagoItem) => (
    <FilaMedioPago key={medio.id} libroId={libroId} medio={medio} cuentas={cuentas} disponibleAviso={disponibleAviso}
      puedeAsignar={puedeAsignar} onGuardado={setGuardado} />
  );

  return (
    <div className="formulario">
      {guardado && <p className="aviso" role="status" aria-live="polite">{guardado}</p>}
      {pendientes.length > 0 && (
        <section className="aviso aviso--alerta" role="status" aria-label="Falta asignar medios de pago">
          <strong>
            {pendientes.length === 1
              ? `Falta asignar 1 medio: ${pendientes[0].nombre}.`
              : `Faltan asignar ${pendientes.length} medios: ${pendientes.map((m) => m.nombre).join(', ')}.`}
          </strong>{' '}
          {totalVentas > 0
            ? <>Frena <strong>{cantidad(totalDias, 'día', 'días')}</strong> y <strong>{cantidad(totalVentas, 'venta', 'ventas')}</strong> en la bandeja. Las ventas de {totalDias === 1 ? 'ese día' : 'esos días'} quedan esperando hasta que {pendientes.length === 1 ? 'tenga' : 'tengan'} destino y canal.</>
            : puedeAsignar ? 'Elegí el destino y el canal para cada uno.' : 'Falta asignar destino y canal.'}
        </section>
      )}

      {pendientes.length > 0 && (
        <div className="formulario" aria-label="Medios sin asignar">{pendientes.map(fila)}</div>
      )}

      {cuentasEnDolares.map((cuenta) => (
        <div key={cuenta.codigo} className="aviso" role="note" aria-label={`Cuenta en dólares no disponible: ${cuenta.nombre}`}>
          <strong>«{cuenta.nombre}» no se puede elegir acá</strong>
          <p className="ayuda">
            La cuenta {cuenta.codigo} está en dólares y los medios de pago solo pueden ir a cuentas en pesos. Elegí otra cuenta.
          </p>
        </div>
      ))}

      <GuiaDeDestino guia={guia} />

      {medios.length === 0 ? (
        <p className="aviso" role="note">
          {puedeAsignar
            ? 'Todavía no hay medios de pago cargados. Importá un archivo de Fudo para detectarlos solos, o agregá el primero abajo.'
            : 'Todavía no hay medios de pago cargados.'}
        </p>
      ) : (
        <div className="formulario" aria-label="Medios ya asignados">
          {asignados.length === 0
            ? <p className="ayuda">Todavía no hay medios asignados.</p>
            : asignados.map(fila)}
        </div>
      )}

      {puedeAsignar ? (
        <NuevoMedioPago libroId={libroId} cuentas={cuentas} disponibleAviso={disponibleAviso} onGuardado={setGuardado} />
      ) : (
        <p className="aviso" role="note">
          Tenés acceso de solo lectura. Podés ver la configuración de Fudo, pero para cambiarla necesitás permiso para confirmar propuestas.
        </p>
      )}
    </div>
  );
}
