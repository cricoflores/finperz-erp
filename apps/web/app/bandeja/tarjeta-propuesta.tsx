import type { listarPropuestas } from '@finperz/motor';
import Link from 'next/link';

import {
  BotonRevision, CostoConsumo, ElegirCliente, FormularioRevision, RevisionDeCuenta, type AlResolver, type Cuenta, type PersonaBandeja,
} from './formulario';
import { fechaNum, rutaDia, textoFaltaRevisarPropina } from './fudo-textos';

export type Propuesta = Awaited<ReturnType<typeof listarPropuestas>>[number];

const moneda = new Intl.NumberFormat('es-AR');
export function importe(centavos: string, sentido: Propuesta['sentido']) {
  const valor = BigInt(centavos);
  const signo = sentido === 'salida' ? '−' : '+';
  return `${signo} $ ${moneda.format(valor / 100n)},${(valor % 100n).toString().padStart(2, '0')}`;
}

function AccionesPropuesta({ propuesta, libro, cuentas, personas, propinaFrena, propinasActivadas = true, alResolver }: {
  propuesta: Propuesta; libro: string; cuentas: Cuenta[]; personas: PersonaBandeja[]; propinaFrena: boolean; propinasActivadas?: boolean; alResolver?: AlResolver;
}) {
  const formulario = { libroId: libro, propuestaId: propuesta.id, fecha: propuesta.fecha, alResolver };
  if (propuesta.aviso_bandeja) {
    return (
      <FormularioRevision {...formulario}>
        <p className="aviso" role="note">{propuesta.aviso_bandeja}</p>
        <BotonRevision accion="descartar_anulacion_consumo_interno">Descartar la anulación</BotonRevision>
      </FormularioRevision>
    );
  }
  if (propuesta.botones_bandeja) {
    return (
      <FormularioRevision {...formulario}>
        <div className="bandeja-botones">
          {[...propuesta.botones_bandeja].reverse().map(({ accion, etiqueta }) =>
            <BotonRevision key={accion} accion={accion} secundario={accion === 'no_fue_venta'}>{etiqueta}</BotonRevision>)}
        </div>
      </FormularioRevision>
    );
  }
  if (propuesta.medio_pago_estado === 'pendiente' || (propuesta.fudo_tipo === 'venta' && !propuesta.medio_pago_id)) {
    return (
      <div>
        <p className="aviso">Falta asignar el medio de pago.</p>
        <Link className="enlace" href={`/configuracion/fudo?libro=${encodeURIComponent(libro)}`}>Ir a Configuración de Fudo</Link>
      </div>
    );
  }
  if (propuesta.fudo_tipo === 'propina_mp') {
    return (
      <FormularioRevision {...formulario}>
        <div className="bandeja-botones">
          <BotonRevision accion="confirmar">Confirmar propina</BotonRevision>
          <BotonRevision accion="descartar_propina_mp" secundario>No es propina</BotonRevision>
        </div>
      </FormularioRevision>
    );
  }
  if (propuesta.fudo_tipo === 'consumo_interno') {
    return (
      <FormularioRevision {...formulario}>
        {propuesta.costo_centavos && BigInt(propuesta.costo_centavos) > 0n ? (
          <BotonRevision accion="confirmar">Confirmar</BotonRevision>
        ) : (
          <>
            <CostoConsumo />
            <BotonRevision accion="costo">Guardar el costo</BotonRevision>
          </>
        )}
      </FormularioRevision>
    );
  }
  if (propuesta.fudo_tipo === 'venta' || propuesta.fudo_tipo === 'anulacion') {
    // El día se confirma solo desde su vista, que antes muestra qué queda aparte y pide el sí si hay un desvío.
    const verDia = <Link className="boton boton--secundario" href={rutaDia(libro, propuesta.fecha)}>Ver el día</Link>;
    return (
      <FormularioRevision {...formulario}>
        {propuesta.medio_pago_tipo_destino === 'cuenta_corriente_clientes' && !propuesta.cliente_cuenta_id ? (
          <>
            <ElegirCliente cuentas={cuentas.filter((c) => c.tipo_cuenta === 'cc_clientes')} />
            <BotonRevision accion="cliente">Asignar cuenta del cliente</BotonRevision>
          </>
        ) : BigInt(propuesta.fudo_propina_centavos ?? '0') > 0n && !propuesta.propina_fudo_revisada && propinasActivadas ? (
          propinaFrena ? <BotonRevision accion="revisar_propina">Confirmar que la propina se toma de Mercado Pago</BotonRevision> : (
            <>
              <p className="ayuda">Propina informada: no frena el día ni entra en el asiento.</p>
              {verDia}
            </>
          )
        ) : verDia}
      </FormularioRevision>
    );
  }
  const admiteRegla = propuesta.fudo_tipo === 'gasto' || propuesta.fudo_tipo === 'movimiento_caja';
  return (
    <RevisionDeCuenta {...formulario} cuentas={cuentas} cuenta={propuesta.contrapartida_id}
      sentido={propuesta.sentido} personas={personas}
      proveedor={admiteRegla ? propuesta.proveedor : null} comentario={admiteRegla ? propuesta.comentario : null} />
  );
}

/** La tarjeta de un movimiento: la misma en «De a uno», en el día de Fudo y al resolver aparte uno de un grupo. */
export function TarjetaPropuesta({ propuesta, libro, cuentas, personas, puedeResolver, propinaFrena = false, propinasActivadas = true, alResolver }: {
  propuesta: Propuesta; libro: string; cuentas: Cuenta[]; personas: PersonaBandeja[]; puedeResolver: boolean; propinaFrena?: boolean; propinasActivadas?: boolean; alResolver?: AlResolver;
}) {
  const titulo = `propuesta-${propuesta.id}`;
  const origen = propuesta.formato === 'propuesta_ia' ? 'Asistente (MCP)'
    : propuesta.formato.startsWith('fudo_') ? 'Fudo' : propuesta.operacion_mp ? 'Mercado Pago' : 'Importación';
  const descripcion = propuesta.proveedor ?? (propuesta.comentario && propuesta.fudo_tipo === 'gasto' ? 'Gasto de Fudo' : propuesta.concepto);
  const faltaRevisarPropina = propinaFrena && propinasActivadas && !propuesta.propina_fudo_revisada
    && (propuesta.fudo_tipo === 'venta' || propuesta.fudo_tipo === 'anulacion');
  const textoPropina = textoFaltaRevisarPropina(propuesta.fudo_propina_centavos);
  return (
    <article className="tarjeta bandeja-renglon" aria-labelledby={titulo}>
      <div className="bandeja-cabecera">
        <div>
          <p className="etiqueta">{fechaNum(propuesta.fecha)} · {origen}{propuesta.hoja && ` · ${propuesta.hoja}`}</p>
          <h2 id={titulo}>{propuesta.titulo_bandeja ?? descripcion}</h2>
        </div>
        <span className={`monto${propuesta.sentido === 'salida' ? ' bandeja-egreso' : ''}`}>
          {importe(propuesta.importe_centavos, propuesta.sentido)}
        </span>
      </div>
      {propuesta.titulo_bandeja && <p>{propuesta.concepto}</p>}
      {propuesta.comentario && !descripcion.includes(propuesta.comentario) && <p className="ayuda">Comentario · {propuesta.comentario}</p>}
      {propuesta.medio_pago_nombre && <p className="ayuda">Medio de pago · {propuesta.medio_pago_nombre}</p>}
      {propuesta.persona_nombre && <p className="ayuda">Persona · {propuesta.persona_nombre}</p>}
      <p className="bandeja-cuenta">
        {propuesta.contrapartida_codigo ? (
          <>
            <strong>{propuesta.contrapartida_codigo} {propuesta.contrapartida_nombre}</strong>
            {' · Contra '}{propuesta.cuenta_origen_codigo} {propuesta.cuenta_origen_nombre}
          </>
        ) : faltaRevisarPropina ? textoPropina : 'Sin cuenta propuesta'}
      </p>
      {propuesta.estado === 'confirmada'
        ? <p className="ayuda">Confirmada</p>
        : puedeResolver
          ? <AccionesPropuesta propuesta={propuesta} libro={libro} cuentas={cuentas} personas={personas} propinaFrena={propinaFrena} propinasActivadas={propinasActivadas} alResolver={alResolver} />
          : propuesta.aviso_bandeja && <p className="aviso" role="note">{propuesta.aviso_bandeja}</p>}
    </article>
  );
}
