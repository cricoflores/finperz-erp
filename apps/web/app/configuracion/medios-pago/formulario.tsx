'use client';

import { useActionState } from 'react';
import { CamposActivos } from '../../campos-activos';
import { guardarMedioPago, type EstadoMedioPago } from './acciones';

export type CuentaOpcion = {
  id: string;
  codigo: string;
  nombre: string;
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
  propuestas_pendientes: number;
};

const inicial: EstadoMedioPago = {};

function FilaMedioPago({
  libroId,
  medio,
  cuentas,
}: {
  libroId: string;
  medio: MedioPagoItem;
  cuentas: CuentaOpcion[];
}) {
  const [estado, accion, enviando] = useActionState(guardarMedioPago, inicial);
  const destinoInicial = medio.tipo_destino === 'cuenta_corriente_clientes'
    ? 'cuenta_corriente_clientes'
    : medio.tipo_destino === 'consumo_interno'
      ? 'consumo_interno'
      : (medio.cuenta_id ?? '');

  return (
    <form action={accion} className="tarjeta" data-medio={medio.nombre} data-estado={medio.estado}>
      <CamposActivos>
      <input type="hidden" name="libro_id" value={libroId} />
      <input type="hidden" name="nombre" value={medio.nombre} />
      <div className="medio-cabecera">
        <div>
          <strong>{medio.nombre}</strong>
          {medio.propuestas_pendientes > 0 && (
            <p className="ayuda">
              {medio.propuestas_pendientes === 1
                ? '1 renglón en la bandeja espera esta asignación.'
                : `${medio.propuestas_pendientes} renglones en la bandeja esperan esta asignación.`}
            </p>
          )}
        </div>
        <span className={medio.estado === 'pendiente' ? 'etiqueta medio-estado--pendiente' : 'etiqueta'}>
          {medio.estado === 'pendiente' ? 'Esperando asignación' : 'Asignado'}
        </span>
      </div>

      <div className="medio-campos">
        <div className="campo">
          <label htmlFor={`destino-${medio.id}`}>Destino</label>
          <select id={`destino-${medio.id}`} name="destino" defaultValue={destinoInicial} required>
            <option value="">Elegí un destino</option>
            <option value="cuenta_corriente_clientes">Cuenta corriente de clientes (subcuenta por persona)</option>
            <option value="consumo_interno">Consumo interno al costo (Publicidad / CMV)</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>
            ))}
          </select>
        </div>

        <div className="campo">
          <label htmlFor={`canal-${medio.id}`}>Canal</label>
          <select id={`canal-${medio.id}`} name="canal" defaultValue={medio.canal ?? ''} required>
            <option value="">Elegí un canal</option>
            <option value="salon">Salón</option>
            <option value="delivery">Delivery</option>
          </select>
        </div>

        <div className="medio-accion">
          <button type="submit" className="boton boton--tinta boton--chico" disabled={enviando}>
            {enviando ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>

      {estado.error && <p className="error" role="alert">{estado.error}</p>}
      {estado.ok && <p className="ayuda" role="status">{estado.ok}</p>}
      </CamposActivos>
    </form>
  );
}

function NuevoMedioPago({ libroId, cuentas }: { libroId: string; cuentas: CuentaOpcion[] }) {
  const [estado, accion, enviando] = useActionState(guardarMedioPago, inicial);

  return (
    <form action={accion} className="tarjeta tarjeta--interna">
      <CamposActivos>
      <input type="hidden" name="libro_id" value={libroId} />
      <p className="etiqueta">/ Agregar medio de pago :</p>
      <div className="medio-campos">
        <div className="campo">
          <label htmlFor="nuevo-nombre">Nombre en el punto de venta</label>
          <input id="nuevo-nombre" name="nombre" type="text" maxLength={120} placeholder="Ej. Efectivo, Mercado Pago QR" required />
        </div>

        <div className="campo">
          <label htmlFor="nuevo-destino">Destino</label>
          <select id="nuevo-destino" name="destino" defaultValue="" required>
            <option value="">Elegí un destino</option>
            <option value="cuenta_corriente_clientes">Cuenta corriente de clientes (subcuenta por persona)</option>
            <option value="consumo_interno">Consumo interno al costo (Publicidad / CMV)</option>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>
            ))}
          </select>
        </div>

        <div className="campo">
          <label htmlFor="nuevo-canal">Canal</label>
          <select id="nuevo-canal" name="canal" defaultValue="" required>
            <option value="">Elegí un canal</option>
            <option value="salon">Salón</option>
            <option value="delivery">Delivery</option>
          </select>
        </div>

        <div className="medio-accion">
          <button type="submit" className="boton boton--tinta boton--chico" disabled={enviando}>
            {enviando ? 'Guardando…' : 'Agregar'}
          </button>
        </div>
      </div>

      {estado.error && <p className="error" role="alert">{estado.error}</p>}
      {estado.ok && <p className="ayuda" role="status">{estado.ok}</p>}
      </CamposActivos>
    </form>
  );
}

export function ListaMediosPago({
  libroId,
  medios,
  cuentas,
}: {
  libroId: string;
  medios: MedioPagoItem[];
  cuentas: CuentaOpcion[];
}) {
  const pendientes = medios.filter((m) => m.estado === 'pendiente');

  return (
    <div className="formulario">
      {pendientes.length > 0 && (
        <div className="aviso" role="status">
          <strong>Control del cierre en Esperando.</strong>{' '}
          {pendientes.length === 1
            ? `Falta asignar destino y canal a «${pendientes[0].nombre}».`
            : `Falta asignar destino y canal a ${pendientes.length} medios: ${pendientes.map((m) => m.nombre).join(', ')}.`}
        </div>
      )}

      {medios.length === 0 ? (
        <p className="aviso" role="note">
          Todavía no hay medios de pago cargados. Importá un archivo de Fudo para detectarlos solos, o agregá el primero abajo.
        </p>
      ) : (
        <div className="formulario" aria-label="Medios de pago del negocio">
          {medios.map((medio) => (
            <FilaMedioPago key={medio.id} libroId={libroId} medio={medio} cuentas={cuentas} />
          ))}
        </div>
      )}

      <NuevoMedioPago libroId={libroId} cuentas={cuentas} />
    </div>
  );
}
