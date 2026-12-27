'use client';
import type { PropinasLibro } from '@finperz/motor';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { formatearCentavos } from '../../formato-dinero';
import { cambiarPropinas } from './acciones';
import './estilos-propinas.css';
const Check = () => <svg className="pr-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8" /></svg>;
const Alerta = () => <svg className="pr-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 3.5 20h17zM12 10v4M12 17h.01" /></svg>;
const fechaCorta = (fecha: string | null) => fecha ? `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}` : '';
const rangoFechas = (desde: string | null, hasta: string | null) => !desde ? '' : desde === hasta ? fechaCorta(desde) : `${fechaCorta(desde)} al ${fechaCorta(hasta)}`;
const fechaHora = (iso: string) => new Intl.DateTimeFormat('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(iso)).replace(/,\s*/, ' ');
const estadoTexto = (estado: string) => estado.replace('_', ' ');
const urlPropinasDe = (libroId: string) => `/configuracion/propinas?libro=${encodeURIComponent(libroId)}`;
function Lista({ items }: { items: ReactNode[] }) {
  return <ul className="pr-lista">{items.map((item, i) => <li key={i}><Check /><span>{item}</span></li>)}</ul>;
}
function ConfirmarCambio({ libroId, activar, texto }: { libroId: string; activar: boolean; texto: string }) {
  const router = useRouter();
  const [estado, accion, pendiente] = useActionState(cambiarPropinas, {});
  const [clave] = useState(() => crypto.randomUUID());
  const principal = urlPropinasDe(libroId);
  useEffect(() => { if (estado.bloqueada) router.refresh(); }, [estado, router]);
  return (
    <form action={accion} className="pr-acciones-form">
      <input type="hidden" name="libro_id" value={libroId} /><input type="hidden" name="clave" value={clave} />
      <input type="hidden" name="activar" value={activar ? 'si' : 'no'} /><input type="hidden" name="destino" value="config" />
      <button type="submit" className="boton boton--fuego" disabled={pendiente}>{pendiente ? 'Guardando…' : texto}</button>
      <Link className="boton boton--secundario" href={principal}>Volver</Link>
      {estado.error && <p className="error" role="alert">{estado.error}</p>}
    </form>
  );
}
function Confirmacion({ libroId, negocio, activar, titulo, intro, items, ayuda, texto }: {
  libroId: string; negocio: string; activar: boolean; titulo: string; intro: string; items: ReactNode[]; ayuda: string; texto: string;
}) {
  return (
    <div className="pr-vista">
      <Link className="enlace pr-volver" href={urlPropinasDe(libroId)}>← Volver a Propinas</Link>
      <header className="pr-cab">
        <p className="etiqueta">/ Configuración · Propinas :</p><h1 className="titulo">{titulo}</h1>
        <p className="bajada">Confirmá el cambio para {negocio}.</p>
      </header>
      <section className="tarjeta pr-panel" aria-labelledby="pr-confirmar">
        <p className="etiqueta">/ CONFIRMAR :</p><h2 id="pr-confirmar">{activar ? '¿Querés activar las propinas?' : '¿Querés desactivar las propinas?'}</h2>
        <p className="ayuda">{intro}</p><Lista items={items} /><p className="ayuda">{ayuda}</p>
        <ConfirmarCambio libroId={libroId} activar={activar} texto={texto} />
      </section>
    </div>
  );
}
export function VistaPropinas({ libroId, sujetoId, negocio, moneda, esDueno, detalle, paso }: {
  libroId: string; sujetoId: string; negocio: string; moneda: string; esDueno: boolean;
  detalle: PropinasLibro; paso: 'activar' | 'desactivar' | null;
}) {
  const urlPropinas = urlPropinasDe(libroId);
  const pasoActivo = esDueno ? paso : null;
  const activa = detalle.activadas;
  const esDetectada = activa && detalle.origen === 'detectada';
  const saldo = BigInt(detalle.saldo_centavos);
  const saldoNoCero = saldo !== 0n;
  const totalPendientes = detalle.pendientes_mp.cantidad + detalle.pendientes_caja.cantidad;
  const hayPendientes = totalPendientes > 0;
  const montoSaldo = formatearCentavos((saldo < 0n ? -saldo : saldo).toString(), { moneda });
  const saldoEtiqueta = saldo > 0n ? 'por entregar' : 'entregado de más';
  const codigo = detalle.cuenta_codigo ?? 'Propinas a distribuir';
  const chip = detalle.estado === 'desactivadas' ? 'Desactivadas'
    : detalle.estado === 'sin_responder' ? 'Activadas · sin responder'
      : detalle.origen === 'detectada' ? 'Activadas · detectada' : 'Activadas';
  if (pasoActivo === 'activar' && detalle.estado === 'desactivadas') {
    return <Confirmacion libroId={libroId} negocio={negocio} activar titulo="Activar propinas" texto="Sí, activar propinas"
      intro={`Al activarlas, ${negocio} vuelve a trabajar con propinas. Esto es lo que cambia:`} items={[
        <>Volvemos a evaluar lo que está en Revisar y nadie tocó. <strong>No se asienta nada solo</strong> ni se propone en meses cerrados.</>,
        <>Los selectores vuelven a ofrecer <strong>Propinas a distribuir ({codigo})</strong>.</>,
        <>Las propinas de Mercado Pago se proponen en grupo, sin nada elegido, y cada una se registra por separado.</>,
        <>Si Fudo informa una propina en una venta, se revisa con el día según corresponda.</>,
      ]} ayuda="Este cambio no crea, borra ni modifica asientos. Solo la persona dueña puede hacerlo y queda registrado quién y cuándo." />;
  }
  if (pasoActivo === 'desactivar' && detalle.estado === 'activadas' && (saldoNoCero || hayPendientes)) {
    return (
      <div className="pr-vista">
        <Link className="enlace pr-volver" href={urlPropinas}>← Volver a Propinas</Link>
        <header className="pr-cab">
          <p className="etiqueta">/ Configuración · Propinas :</p><h1 className="titulo">No se puede desactivar</h1>
          <p className="bajada">{saldo < 0n ? 'Se entregó más de lo registrado como cobrado en Propinas a distribuir. Primero se corrige y después se vuelve a intentar.'
            : saldoNoCero ? 'Hay plata en Propinas a distribuir. Primero se resuelve y después se vuelve a intentar.'
              : 'Hay propuestas de propinas pendientes. Primero se resuelven y después se vuelve a intentar.'}</p>
        </header>
        {saldoNoCero && (
          <>
            <div className="aviso pr-aviso-malo" role="alert">
              <Alerta /><div><h2>Propinas a distribuir tiene {montoSaldo} {saldoEtiqueta}</h2>
                <p>La cuenta <strong>{codigo}</strong> tiene <strong>{montoSaldo} {saldoEtiqueta}</strong>. Si apagáramos las propinas ahora, esa plata quedaría sin un lugar claro para compensarse.</p></div>
            </div>
            <section className="tarjeta pr-panel" aria-labelledby="pr-saldo-titulo">
              <p className="etiqueta">/ SALDO ACTUAL :</p><h2 id="pr-saldo-titulo">{codigo} · Propinas a distribuir</h2>
              <div className="pr-saldo-caja"><div><span>Propinas {saldo > 0n ? 'por entregar' : 'entregadas de más'}</span><strong>{montoSaldo}</strong></div></div>
              <p className="ayuda">La app no manda ese saldo sola a ingreso ni a gasto: lo tiene que resolver una persona.</p>
            </section>
            <section className="tarjeta pr-panel" aria-labelledby="pr-como">
              <p className="etiqueta">/ CÓMO RESOLVERLO :</p><h2 id="pr-como">Elegí el camino que corresponda</h2>
              <Lista items={saldo > 0n ? [
                <>Si la propina <strong>ya se entregó y falta registrarlo</strong>, registrá la entrega con su fecha (Propinas a distribuir / Caja). Se registra importando Movimientos de caja de Fudo, con «propina» en el comentario de la salida.</>,
                <>Si lo que entró <strong>no era propina</strong>, corregí el movimiento que la originó.</>,
                <>Si <strong>todavía no se entregó</strong>, entregala y registrala cuando la entregues para que Propinas a distribuir quede en $ 0,00.</>,
              ] : [
                <>Si la salida se cargó dos veces o no era de propinas, revertí ese asiento en Movimientos.</>,
                <>Si falta registrar una propina que sí entró, registrala.</>,
                <>Si se entregó de más, dejá las propinas activadas hasta que las próximas lo compensen.</>,
              ]} />
              <p>Volvé a Configuración › Propinas e intentá desactivar de nuevo. El saldo tiene que estar en cero, sin importar si quedó por entregar o entregado de más.</p>
              <div className="pr-estado-acciones"><Link className="boton boton--tinta" href={urlPropinas}>Volver a Propinas</Link>
                <button type="button" className="boton boton--secundario" disabled>Desactivar propinas</button></div>
            </section>
          </>
        )}
        {hayPendientes && (
          <>
            <div className="aviso pr-aviso-malo" role="alert">
              <Alerta /><div>
                <h2>Hay {totalPendientes} {totalPendientes === 1 ? 'propuesta' : 'propuestas'} de propinas pendientes</h2>
                <p>Mientras haya entradas de Mercado Pago o salidas de caja contra Propinas sin resolver, no se pueden desactivar las propinas.</p>
              </div>
            </div>
            <section className="tarjeta pr-panel" aria-labelledby="pr-pendientes">
              <p className="etiqueta">/ PROPUESTAS PENDIENTES :</p><h2 id="pr-pendientes">Qué falta resolver</h2>
              <ul className="pr-dudosas-lista">
                {detalle.pendientes_mp.cantidad > 0 && (
                  <li className="pr-dudosa">
                    <div className="pr-dudosa-datos">
                      <strong>{detalle.pendientes_mp.cantidad} {detalle.pendientes_mp.cantidad === 1 ? 'propina' : 'propinas'} de Mercado Pago</strong>
                      <span className="monto">{formatearCentavos(detalle.pendientes_mp.total_centavos, { moneda })} · {rangoFechas(detalle.pendientes_mp.desde, detalle.pendientes_mp.hasta)}</span>
                      <span>Hay {detalle.pendientes_mp.cantidad} sin resolver: se confirman o se marcan como «No es propina» en la bandeja.</span>
                    </div>
                    <Link className="boton boton--secundario boton--chico" href={`/bandeja?libro=${encodeURIComponent(libroId)}${detalle.pendientes_mp.desde ? `&mes=${detalle.pendientes_mp.desde.slice(0, 7)}` : ''}`}>Revisar en la bandeja</Link>
                  </li>
                )}
                {detalle.pendientes_caja.cantidad > 0 && (
                  <li className="pr-dudosa">
                    <div className="pr-dudosa-datos">
                      <strong>{detalle.pendientes_caja.cantidad === 1 ? 'Salida de caja de Fudo' : `${detalle.pendientes_caja.cantidad} salidas de caja de Fudo`}</strong>
                      <span className="monto">{formatearCentavos(detalle.pendientes_caja.total_centavos, { moneda })} · {rangoFechas(detalle.pendientes_caja.desde, detalle.pendientes_caja.hasta)}</span>
                      <span>Salida con el texto «propina»: falta que una persona elija la cuenta.</span>
                    </div>
                    <Link className="boton boton--secundario boton--chico" href={`/bandeja?libro=${encodeURIComponent(libroId)}${detalle.pendientes_caja.desde ? `&mes=${detalle.pendientes_caja.desde.slice(0, 7)}` : ''}`}>Ver en la bandeja</Link>
                  </li>
                )}
              </ul>
              <p className="ayuda">Las <strong>respuestas pendientes</strong> de propina en ventas de Fudo no impiden desactivar: no mueven plata. Dejan de preguntarse y la venta queda lista si no tiene otro freno.</p>
              <div className="pr-estado-acciones"><button type="button" className="boton boton--secundario" disabled>Desactivar propinas</button>
                <Link className="boton boton--secundario" href={urlPropinas}>Volver a Propinas</Link></div>
            </section>
          </>
        )}
      </div>
    );
  }
  if (pasoActivo === 'desactivar' && detalle.estado === 'activadas') {
    return <Confirmacion libroId={libroId} negocio={negocio} activar={false} titulo="Desactivar propinas" texto="Sí, desactivar propinas"
      intro={`Al desactivarlas, dejamos de proponer y registrar propinas en ${negocio}. Esto es lo que cambia:`} items={[
        <>Si Fudo informa una propina, <strong>no frena ni pregunta</strong>: se muestra una línea solo en el detalle de ese día.</>,
        <>Un movimiento de Mercado Pago que parece propina <strong>queda en Revisar</strong>; no se propone.</>,
        <>La cuenta Propinas a distribuir deja de ofrecerse en los selectores. <strong>No se borra ni se toca ningún asiento.</strong></>,
        <>Las respuestas pendientes de propina en ventas de Fudo dejan de preguntarse y no frenan la venta.</>,
      ]} ayuda="Para desactivar, Propinas a distribuir tiene que estar en $ 0,00 y no puede haber propuestas pendientes. Al confirmar se vuelve a controlar. Solo la persona dueña puede hacerlo y queda registrado quién y cuándo." />;
  }
  const bloqueoSaldoTexto = saldoNoCero ? `${montoSaldo} ${saldoEtiqueta} en Propinas a distribuir (${codigo})` : '';
  const bloqueoMpTexto = detalle.pendientes_mp.cantidad > 0
    ? `${detalle.pendientes_mp.cantidad} ${detalle.pendientes_mp.cantidad === 1 ? 'propina' : 'propinas'} de Mercado Pago ${detalle.pendientes_mp.cantidad === 1 ? 'pendiente' : 'pendientes'} de registrar` : '';
  const encontrado = [bloqueoSaldoTexto, bloqueoMpTexto].filter(Boolean).join(' y ');
  const textoDetectado = encontrado ? `Encontramos ${encontrado}. ` : 'Encontramos movimientos de propinas en la empresa. ';
  return (
    <div className="pr-vista">
      <header className="pr-cab">
        <p className="etiqueta">/ Configuración · {negocio} :</p><h1 className="titulo">Propinas</h1>
        <p className="bajada">Decidí si {negocio} trabaja con propinas. Esta opción vale para toda la empresa y solo la cambia la persona dueña.</p>
      </header>
      {!esDueno && (
        <div className="aviso pr-aviso-info" role="note">
          <Alerta /><div><h2>Solo la persona dueña puede cambiar esta opción</h2>
            <p>Podés consultar el estado de {negocio}. Para activar o desactivar las propinas, pedíselo a quien administra el negocio.</p></div>
        </div>
      )}
      <section className={`tarjeta pr-estado${!activa ? ' pr-estado--off' : esDetectada ? ' pr-estado--detectada' : ''}`} aria-labelledby="pr-estado-titulo">
        <div className="pr-estado-cab">
          <p className="etiqueta">/ ESTADO ACTUAL :</p>
          <span className="pr-chip" data-estado={activa ? 'on' : 'off'}><span className="pr-chip-dot" aria-hidden="true" />{chip}{!esDueno && ' · solo lectura'}</span>
        </div>
        {detalle.estado === 'sin_responder' ? (
          <>
            <h2 className="pr-estado-titulo" id="pr-estado-titulo">Las propinas siguen igual que hoy</h2>
            <p>Todavía no respondiste si {negocio} maneja propinas. Hasta que respondas, las propinas siguen igual que hoy.</p>
            <div className="pr-estado-acciones">
              {esDueno ? <Link className="boton boton--tinta" href={`/?sujeto=${encodeURIComponent(sujetoId)}&propinas=1`}>Responder la pregunta en Inicio</Link>
                : <button type="button" className="boton boton--secundario" disabled>Responder</button>}
              <span className="ayuda">Solo la persona dueña puede responder y cambiar esta opción.</span>
            </div>
          </>
        ) : activa ? (
          <>
            <h2 className="pr-estado-titulo" id="pr-estado-titulo">{esDetectada ? 'Ya usás propinas' : 'Las propinas están activadas'}</h2>
            {esDetectada ? <p>{textoDetectado}Por eso {negocio} quedó con las propinas activadas automáticamente.</p>
              : <p>{negocio} trabaja con propinas. Las de Mercado Pago se proponen en grupo y se registran <strong>de a una</strong>.</p>}
            <div className="pr-estado-acciones">
              {esDueno ? <Link className="boton boton--secundario" href={`${urlPropinas}&paso=desactivar`}>Desactivar propinas</Link>
                : <button type="button" className="boton boton--secundario" disabled>Desactivar propinas</button>}
              <span className="ayuda">{esDueno ? 'Solo la persona dueña puede cambiarlo.' : 'Deshabilitado: hace falta ser la persona dueña.'}</span>
            </div>
          </>
        ) : (
          <>
            <h2 className="pr-estado-titulo" id="pr-estado-titulo">Las propinas están desactivadas</h2>
            <p>{negocio} no registra propinas. Si Fudo informa una, <strong>no frena la venta ni pregunta</strong>: se muestra una línea solo en el detalle de ese día.</p>
            <div className="pr-estado-acciones">
              {esDueno ? <Link className="boton boton--tinta" href={`${urlPropinas}&paso=activar`}>Activar propinas</Link>
                : <button type="button" className="boton boton--secundario" disabled>Activar propinas</button>}
              <span className="ayuda">{esDueno ? 'Solo la persona dueña puede cambiarlo. Para activarlas no hace falta saldo ni propuestas pendientes.'
                : 'Deshabilitado: hace falta ser la persona dueña.'}</span>
            </div>
          </>
        )}
      </section>
      <div className="pr-dos-columnas">
        <section className="tarjeta pr-bloque" aria-labelledby="pr-que">
          <p className="etiqueta">{esDetectada ? '/ POR QUÉ QUEDÓ ASÍ :' : activa ? '/ QUÉ CAMBIA CON LAS PROPINAS ACTIVAS :' : '/ QUÉ PASA MIENTRAS ESTÁN DESACTIVADAS :'}</p>
          <h2 id="pr-que">{esDetectada ? 'La detectamos, no la respondiste' : activa ? 'Lo que ves mientras están encendidas' : 'La app no pregunta ni propone propinas'}</h2>
          {esDetectada ? (
            <>
              <p>Una empresa existente queda activada si ya tiene renglones en Propinas a distribuir, propuestas de propina de Mercado Pago o ventas de Fudo con propina. Entonces mostramos <strong>«Ya usás propinas»</strong> en lugar de preguntar.</p>
              {encontrado && <p className="ayuda">Si esta empresa no trabaja con propinas, primero resolvé {encontrado} y después desactivalas.</p>}
            </>
          ) : activa ? (
            <Lista items={[
              <>Las propinas de Mercado Pago se proponen en grupo, sin nada elegido, y <strong>cada una crea su propio asiento</strong>.</>,
              <>Revisamos las que informa Fudo y registramos las que llegan por Mercado Pago.</>,
              <>La cuenta <strong>Propinas a distribuir ({codigo})</strong> está disponible en los selectores.</>,
            ]} />
          ) : (
            <Lista items={[
              <>La venta se asienta <strong>sin la propina</strong> y no frena. El importe de la propina queda guardado como dato de la venta.</>,
              <>Si un movimiento de Mercado Pago parece propina, <strong>queda en Revisar</strong>. No se propone ni se descarta solo.</>,
              <>Las salidas de caja de Fudo con «propina» quedan sin cuenta para que una persona elija.</>,
              <>La cuenta Propinas a distribuir no se borra: se oculta de los selectores y sigue en reportes de meses con movimientos.</>,
            ]} />
          )}
        </section>
        <section className="tarjeta pr-bloque" aria-labelledby="pr-historial">
          <p className="etiqueta">/ HISTORIAL :</p><h2 id="pr-historial">{esDetectada ? 'Origen detectado' : 'Último cambio'}</h2>
          {esDetectada ? <p><strong>Activadas automáticamente</strong> al detectar propinas en la empresa · origen: detectada.</p>
            : detalle.en && detalle.por ? (
              <p><strong>{fechaHora(detalle.en)}</strong> · {detalle.estado === 'activadas' ? 'Activadas' : 'Desactivadas'} por {detalle.por_nombre ?? 'la persona dueña'} (persona dueña){detalle.anterior ? ` · antes: ${estadoTexto(detalle.anterior)}` : ''}.</p>
            ) : <p>Todavía no registramos un cambio de esta opción.</p>}
          <hr className="pr-separador" />
          <p className="ayuda">{esDetectada ? 'La detección no tocó asientos, propuestas ni movimientos. Solo completó el estado inicial de la empresa.'
            : activa ? 'Cambiar esta opción no crea, borra ni modifica asientos. Si la desactivás, los reportes de meses con movimientos siguen mostrando la cuenta.'
              : 'El historial de propinas anteriores queda igual. Si más adelante las activás, se vuelve a evaluar lo que está en Revisar y nadie tocó, sin asentar nada solo.'}</p>
        </section>
      </div>
    </div>
  );
}
