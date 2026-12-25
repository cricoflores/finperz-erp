import {
  consultarAlcanceLoteFudo, consultarBandeja, consultarDesvioMp, consultarPermiso, ErrorOperacion, listarCuentas,
  listarPersonasParaSalida, listarPropuestas, listarSucursales, listarTurnos,
} from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { formatearCentavos, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { listarLibrosVisibles } from '../libro-actual';
import { Paginacion, RangoVisible } from '../paginacion';
import { enArgentino } from '../tablero';
import { elegirMes } from './acciones';
import {
  BotonRevision, CostoConsumo, ElegirCliente, FormularioLote, FormularioRevision, RevisionDeCuenta, type Cuenta, type PersonaBandeja,
} from './formulario';
import { LoteImportado, type FilaLotePlanilla, type GrupoCuentas } from './lote-planilla';

type Propuesta = Awaited<ReturnType<typeof listarPropuestas>>[number];
type Aviso = Awaited<ReturnType<typeof consultarDesvioMp>>['avisos'][number];

const moneda = new Intl.NumberFormat('es-AR');
function importe(centavos: string, sentido: Propuesta['sentido']) {
  const valor = BigInt(centavos);
  const signo = sentido === 'salida' ? '−' : '+';
  return `${signo} $ ${moneda.format(valor / 100n)},${(valor % 100n).toString().padStart(2, '0')}`;
}

function mesArgentino() {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit',
  }).format(new Date());
}

function fechaHoraArgentina(valor: string) {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(valor)).replace(/,\s*/, ' a las ');
}

function AccionesPropuesta({ propuesta, libro, cuentas, personas }: {
  propuesta: Propuesta; libro: string; cuentas: Cuenta[]; personas: PersonaBandeja[];
}) {
  const formulario = { libroId: libro, propuestaId: propuesta.id, fecha: propuesta.fecha };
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
    return (
      <FormularioRevision {...formulario}>
        {propuesta.medio_pago_tipo_destino === 'cuenta_corriente_clientes' && !propuesta.cliente_cuenta_id ? (
          <>
            <ElegirCliente cuentas={cuentas.filter((c) => c.tipo_cuenta === 'cc_clientes')} />
            <BotonRevision accion="cliente">Asignar cuenta del cliente</BotonRevision>
          </>
        ) : BigInt(propuesta.fudo_propina_centavos ?? '0') > 0n && !propuesta.propina_fudo_revisada ? (
          <BotonRevision accion="revisar_propina">Confirmar que la propina se toma de Mercado Pago</BotonRevision>
        ) : (
          <BotonRevision accion="resumen">Confirmar el resumen del día</BotonRevision>
        )}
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

function TarjetaPropuesta({ propuesta, libro, cuentas, personas, puedeResolver }: {
  propuesta: Propuesta; libro: string; cuentas: Cuenta[]; personas: PersonaBandeja[]; puedeResolver: boolean;
}) {
  const titulo = `propuesta-${propuesta.id}`;
  const origen = propuesta.formato === 'propuesta_ia' ? 'Asistente (MCP)'
    : propuesta.formato.startsWith('fudo_') ? 'Fudo' : propuesta.operacion_mp ? 'Mercado Pago' : 'Importación';
  const descripcion = propuesta.proveedor ?? (propuesta.comentario && propuesta.fudo_tipo === 'gasto' ? 'Gasto de Fudo' : propuesta.concepto);
  return (
    <article className="tarjeta bandeja-renglon" aria-labelledby={titulo}>
      <div className="bandeja-cabecera">
        <div>
          <p className="etiqueta">{enArgentino(propuesta.fecha)} · {origen}{propuesta.hoja && ` · ${propuesta.hoja}`}</p>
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
        ) : 'Sin cuenta propuesta'}
      </p>
      {propuesta.estado === 'confirmada'
        ? <p className="ayuda">Confirmada</p>
        : puedeResolver
          ? <AccionesPropuesta propuesta={propuesta} libro={libro} cuentas={cuentas} personas={personas} />
          : propuesta.aviso_bandeja && <p className="aviso" role="note">{propuesta.aviso_bandeja}</p>}
    </article>
  );
}

function AvisosMercadoPago({ avisos, libro, mes }: { avisos: Aviso[]; libro: string; mes: string }) {
  return (
    <section className="bandeja-avisos" aria-labelledby="avisos-mp">
      <h2 id="avisos-mp">Avisos de Mercado Pago</h2>
      <p className="ayuda">Solo lectura. Estos avisos no bloquean el cierre ni cuentan como propuestas pendientes.</p>
      <form action={elegirMes} className="bandeja-botones bandeja-mes">
        <input type="hidden" name="libro" value={libro} />
        <div className="campo"><label htmlFor="mes-mp">Mes de los avisos</label><input id="mes-mp" type="month" name="mes" defaultValue={mes} required /></div>
        <button className="boton boton--secundario">Ver avisos</button>
      </form>
      {avisos.length > 0 ? (
        <ul className="bandeja-lista">
          {avisos.map((aviso) => (
            <li key={`${aviso.fecha}-${aviso.billetera_id}`} className="aviso">
              <p className="etiqueta">{enArgentino(aviso.fecha)} · {aviso.billetera}</p>
              <p>{aviso.mensaje}</p>
            </li>
          ))}
        </ul>
      ) : <p className="ayuda">No hay avisos para este mes.</p>}
    </section>
  );
}

// Hasta cinco días se nombran; con más, alcanza con el primero, el último y cuántos son.
function resumirFechas(fechas: string[]) {
  if (fechas.length <= 5) return fechas.map(enArgentino).join(', ');
  const [desde, hasta] = [fechas[0], fechas[fechas.length - 1]].map((f) => enArgentino(f).slice(0, 5));
  return `del ${desde} al ${hasta}, ${fechas.length} días`;
}

export default async function PaginaBandeja({ searchParams }: { searchParams: Promise<{ libro?: string; mes?: string; vista?: string; pagina?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { libro, mes: mesPedido, vista, pagina } = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = libro ? libros.find((l) => l.libroId === libro) : libros[0];
  if (!activo) redirect('/');

  const resueltos = vista === 'resueltos';
  const [bandeja, cuentasLibro, puedeResolver, personasSalida, sucursales, turnos] = await Promise.all([
    consultarBandeja(persona, activo.libroId, resueltos ? 'confirmada' : 'pendiente', { pagina }),
    listarCuentas(persona, activo.libroId),
    consultarPermiso(persona, activo.sujetoId, 'confirmar_propuestas').then(() => true).catch((error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
      throw error;
    }),
    listarPersonasParaSalida(persona, activo.libroId).then((r) => r.personas).catch(() => []),
    listarSucursales(persona, activo.libroId), listarTurnos(persona, activo.libroId),
  ]);
  const mes = typeof mesPedido === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(mesPedido) && !mesPedido.startsWith('0000')
    ? mesPedido : (bandeja.ultimo_mes ?? mesArgentino());
  const [{ avisos }, lote] = await Promise.all([
    consultarDesvioMp(persona, activo.libroId, mes),
    puedeResolver && !resueltos
      ? consultarAlcanceLoteFudo(persona, activo.libroId, mes, bandeja.propuestas.map((p) => p.id)) : Promise.resolve(null),
  ]);
  const cuentas = cuentasLibro.filter((c) => c.activa && c.imputable && c.moneda === activo.monedaBase);
  const hayCuentasEnDolares = cuentasLibro.some((c) => c.activa && c.imputable && c.moneda && c.moneda !== activo.monedaBase);
  const filas = bandeja.propuestas;
  const esCuentaDinero = (codigo: string) => /^(1\.1\.01\.|2\.1\.02\.)/.test(codigo);
  const gruposCuenta: GrupoCuentas[] = [
    { etiqueta: 'Egresos', cuentas: cuentas.filter((c) => c.tipo === 'egreso') },
    { etiqueta: 'Ingresos', cuentas: cuentas.filter((c) => c.tipo === 'ingreso') },
    { etiqueta: 'Activos, pasivos y patrimonio', cuentas: cuentas.filter((c) => !['egreso', 'ingreso'].includes(c.tipo) && !esCuentaDinero(c.codigo)) },
    { etiqueta: 'Otras cuentas de dinero (pase entre cuentas propias)', cuentas: cuentas.filter((c) => esCuentaDinero(c.codigo)) },
  ].map((grupo) => ({ ...grupo, cuentas: grupo.cuentas.map(({ id, codigo, nombre, tipo, rol, renglon_resultado }) => ({ id, codigo, nombre, tipo, rol: rol ?? null, renglon_resultado: renglon_resultado ?? null })) }))
    .filter((grupo) => grupo.cuentas.length > 0);
  const lotesPlanilla = new Map<string, typeof filas>();
  if (!resueltos) {
    for (const propuesta of filas) {
      if (propuesta.formato !== 'planilla_generica') continue;
      const clave = propuesta.importacion_id ?? '';
      lotesPlanilla.set(clave, [...(lotesPlanilla.get(clave) ?? []), propuesta]);
    }
  }
  const tarjetas = resueltos ? filas : filas.filter((propuesta) => propuesta.formato !== 'planilla_generica');
  const ruta = `/bandeja?${new URLSearchParams({ libro: activo.libroId, mes })}`;
  const rutaVista = resueltos ? `${ruta}&vista=resueltos` : ruta;

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes} mes={mes}>
      <VistaDeSesion>
        {libros.length > 1 && (
          <nav aria-label="Elegir negocio" className="acciones">
            {libros.map((item) => (
              <Link key={item.libroId} className="boton boton--secundario boton--chico"
                href={`/bandeja?libro=${encodeURIComponent(item.libroId)}`}
                aria-current={item.libroId === activo.libroId ? 'page' : undefined}>{item.negocio}</Link>
            ))}
          </nav>
        )}
        <p className="etiqueta">{activo.negocio}</p>
        <h1 className="titulo">Bandeja</h1>
        {!puedeResolver && <p className="ayuda">Podés ver las propuestas. Para resolverlas necesitás permiso para confirmar.</p>}
        {hayCuentasEnDolares && (
          <p className="ayuda">Las cuentas en dólares no se ofrecen en la bandeja: las propuestas solo se imputan a cuentas en pesos.</p>
        )}
        <nav className="acciones bandeja-menu" aria-label="Qué mostrar">
          <Link className={`boton boton--${resueltos ? 'secundario' : 'tinta'}`} href={ruta}
            aria-current={!resueltos ? 'page' : undefined}>Para revisar ({bandeja.pendientes_total})</Link>
          <Link className={`boton boton--${resueltos ? 'tinta' : 'secundario'}`} href={`${ruta}&vista=resueltos`}
            aria-current={resueltos ? 'page' : undefined}>Ya resueltos</Link>
        </nav>
        {lote && lote.elegibles.length > 0 && (
          <section className="tarjeta bandeja-lote" aria-labelledby="lote-titulo">
            <FormularioLote key={`${mes}-${bandeja.pagina}`} libroId={activo.libroId} mes={mes} pagina={bandeja.pagina} dias={lote.elegibles.length}
              observados={lote.observados.length} huella={lote.huella} propuestas={lote.propuestas}
              propuestasFuera={lote.propuestas_fuera} diasFuera={lote.dias_fuera}
              nombreMes={nombreMes(mes)} fechas={resumirFechas(lote.elegibles)} neto={formatearCentavos(lote.neto_centavos)} />
          </section>
        )}
        {[...lotesPlanilla].map(([importacionId, filasLote]) => {
          const resumen = bandeja.lotes_planilla?.find((lote) => lote.importacion_id === importacionId);
          if (!resumen) return null;
          const filasDelLote: FilaLotePlanilla[] = filasLote.map((p) => ({
            id: p.id, linea: p.linea, fecha: enArgentino(p.fecha), motivo: p.concepto, importe: importe(p.importe_centavos, p.sentido),
            salida: p.sentido === 'salida', cuentaOrigenId: p.cuenta_origen_id, cuentaOrigen: p.cuenta_origen_nombre,
            contrapartidaId: p.contrapartida_id ?? '', sugerida: Boolean(p.regla_id),
            sucursalId: p.sucursal_id ?? '', turnoId: p.turno_id ?? '', comunConfirmado: p.comun_confirmado, motivoComun: p.motivo_comun ?? '',
          }));
          return (
            <LoteImportado key={`${activo.libroId}:${importacionId}:${bandeja.pagina}`} libroId={activo.libroId}
              importacionId={importacionId}
              nombreArchivo={resumen.nombre_archivo}
              importadoEn={fechaHoraArgentina(resumen.importado_en)}
              pagina={bandeja.pagina} total={resumen.total} conCuenta={resumen.con_cuenta} huella={resumen.huella}
              filas={filasDelLote} grupos={gruposCuenta} puedeResolver={puedeResolver}
              sucursales={sucursales} turnos={turnos} />
          );
        })}
        {bandeja.total_paginas > 1 && <RangoVisible {...bandeja} />}
        <div className="bandeja-listado">
          {tarjetas.map((propuesta) =>
            <TarjetaPropuesta key={propuesta.id} propuesta={propuesta} libro={activo.libroId} cuentas={cuentas} personas={personasSalida} puedeResolver={puedeResolver} />)}
          {filas.length === 0 && (
            <p className="tarjeta">{resueltos ? 'Todavía no hay propuestas confirmadas.' : 'No queda nada para revisar.'}</p>
          )}
        </div>
        <Paginacion {...bandeja} enlace={(n) => (n > 1 ? `${rutaVista}&pagina=${n}` : rutaVista)} />
        <AvisosMercadoPago avisos={avisos} libro={activo.libroId} mes={mes} />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}
