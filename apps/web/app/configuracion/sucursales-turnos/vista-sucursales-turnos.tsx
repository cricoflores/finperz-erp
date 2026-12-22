'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { guardarCaja, guardarCatalogo, type ResultadoAccion } from './acciones';
import './estilos-sucursales-turnos.css';
type SucursalVista = { id: string; nombre: string; orden: number; activa: boolean };
type TurnoVista = { id: string; nombre: string; hora_desde: number | null; hora_hasta: number | null; orden: number; activa: boolean };
type CajaVista = { caja_fudo: string; sucursal_id: string | null; turno_id: string | null };
type Item = { id: string; nombre: string; activa: boolean; hora_desde?: number | null; hora_hasta?: number | null };
type Edicion = { tipo: 'sucursal' | 'turno'; id: string };
const HORA = (hora: number | null) => hora === null ? 'Sin horario' : `${String(hora).padStart(2, '0')}:00`;
const OpcionesHora = () => <>{Array.from({ length: 24 }, (_, hora) => <option key={hora} value={hora}>{HORA(hora)}</option>)}</>;
export function SucursalesTurnos({ libroId, sucursales, turnos, cajas: cajasIniciales, puedeGestionar, puedeAsignar }: {
  libroId: string; sucursales: SucursalVista[]; turnos: TurnoVista[]; cajas: CajaVista[];
  puedeGestionar: boolean; puedeAsignar: boolean;
}) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const cerrojo = useRef(false), dialogoRef = useRef<HTMLDialogElement>(null), focoVolver = useRef<string | null>(null);
  const [foco, setFoco] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState(''), [error, setError] = useState<string | null>(null);
  const [errorCaja, setErrorCaja] = useState<{ caja: string; mensaje: string } | null>(null);
  const [cajas, setCajas] = useState<CajaVista[]>(cajasIniciales);
  const [nuevaSucursal, setNuevaSucursal] = useState(''), [claveSucursal, setClaveSucursal] = useState(() => crypto.randomUUID());
  const [nuevoTurno, setNuevoTurno] = useState(''), [desdeNuevo, setDesdeNuevo] = useState(21), [hastaNuevo, setHastaNuevo] = useState(23);
  const [claveTurno, setClaveTurno] = useState(() => crypto.randomUUID());
  const [edicion, setEdicion] = useState<Edicion | null>(null), [nombreEdicion, setNombreEdicion] = useState('');
  const [desdeEdicion, setDesdeEdicion] = useState(21), [hastaEdicion, setHastaEdicion] = useState(23);
  const [claveEdicion, setClaveEdicion] = useState(() => crypto.randomUUID()), [errorDialogo, setErrorDialogo] = useState<string | null>(null);
  useEffect(() => { setCajas(cajasIniciales); }, [cajasIniciales]);
  useEffect(() => {
    if (!foco || pendiente) return;
    document.getElementById(foco)?.focus();
    setFoco(null);
  }, [foco, pendiente]);
  useEffect(() => {
    const dialogo = dialogoRef.current;
    if (!dialogo) return;
    if (edicion) { if (!dialogo.open) dialogo.showModal(); setFoco('sst-editar-nombre'); }
    else {
      if (dialogo.open) dialogo.close();
      if (focoVolver.current) { setFoco(focoVolver.current); focoVolver.current = null; }
    }
  }, [edicion]);
  function lanzar(llamada: () => Promise<ResultadoAccion>, alListo: (r: ResultadoAccion) => void, alFallo: () => void) {
    if (cerrojo.current) return;
    cerrojo.current = true; setMensaje(''); setError(null); setErrorCaja(null);
    iniciar(async () => {
      try { alListo(await llamada()); }
      catch { setMensaje(''); alFallo(); }
      finally { cerrojo.current = false; }
    });
  }
  function agregarSucursal(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault(); if (cerrojo.current) return;
    const nombre = nuevaSucursal.trim();
    if (!nombre) { setMensaje(''); setError('Escribí el nombre de la sucursal.'); setFoco('sst-nueva-sucursal'); return; }
    lanzar(() => guardarCatalogo({ libro_id: libroId, tipo: 'sucursal', nombre, clave: claveSucursal }), (r) => {
      if (!r.ok) { setError(r.error ?? 'No pudimos guardar la sucursal.'); setFoco(r.campo === 'nombre' ? 'sst-nueva-sucursal' : 'sst-error'); return; }
      setMensaje(`Agregado: ${nombre}.`); setNuevaSucursal(''); setClaveSucursal(crypto.randomUUID()); router.refresh(); setFoco('sst-nueva-sucursal');
    }, () => { setError('No pudimos guardar la sucursal. Revisá la conexión y probá de nuevo.'); setFoco('sst-nueva-sucursal'); });
  }
  function agregarTurno(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault(); if (cerrojo.current) return;
    const nombre = nuevoTurno.trim();
    if (!nombre) { setMensaje(''); setError('Escribí el nombre del turno.'); setFoco('sst-nuevo-turno'); return; }
    if (desdeNuevo === hastaNuevo) { setMensaje(''); setError('La hora de fin tiene que ser distinta de la de inicio.'); setFoco('sst-nuevo-turno-hasta'); return; }
    lanzar(() => guardarCatalogo({ libro_id: libroId, tipo: 'turno', nombre, hora_desde: desdeNuevo, hora_hasta: hastaNuevo, clave: claveTurno }), (r) => {
      if (!r.ok) { setError(r.error ?? 'No pudimos guardar el turno.'); setFoco(r.campo === 'nombre' ? 'sst-nuevo-turno' : r.campo === 'horario' ? 'sst-nuevo-turno-hasta' : 'sst-error'); return; }
      setMensaje(`Agregado: ${nombre}.`); setNuevoTurno(''); setDesdeNuevo(21); setHastaNuevo(23); setClaveTurno(crypto.randomUUID()); router.refresh(); setFoco('sst-nuevo-turno');
    }, () => { setError('No pudimos guardar el turno. Revisá la conexión y probá de nuevo.'); setFoco('sst-nuevo-turno'); });
  }
  function alternar(tipo: 'sucursal' | 'turno', item: Item) {
    if (cerrojo.current) return;
    const activa = !item.activa;
    lanzar(() => guardarCatalogo({ libro_id: libroId, tipo, id: item.id, activa, clave: crypto.randomUUID() }), (r) => {
      if (!r.ok) { setError(r.error ?? 'No pudimos guardar el cambio.'); setFoco('sst-error'); return; }
      setMensaje(activa ? `${item.nombre}: se puede volver a elegir.` : `${item.nombre}: ya no se puede elegir en movimientos nuevos. Lo que tenía cargado se sigue viendo.`);
      router.refresh(); setFoco(`sst-toggle-${tipo}-${item.id}`);
    }, () => { setError('No pudimos guardar el cambio. Revisá la conexión y probá de nuevo.'); setFoco(`sst-toggle-${tipo}-${item.id}`); });
  }
  function abrirEdicion(tipo: Edicion['tipo'], item: Item) {
    focoVolver.current = `sst-editar-${tipo}-${item.id}`;
    setNombreEdicion(item.nombre); setDesdeEdicion(item.hora_desde ?? 21); setHastaEdicion(item.hora_hasta ?? 23);
    setClaveEdicion(crypto.randomUUID()); setErrorDialogo(null); setEdicion({ tipo, id: item.id });
  }
  function cerrarEdicion() { if (cerrojo.current) return; setErrorDialogo(null); setEdicion(null); }
  function guardarEdicion(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault(); if (!edicion || cerrojo.current) return;
    const nombre = nombreEdicion.trim();
    if (!nombre) { setErrorDialogo('Escribí el nombre.'); setFoco('sst-editar-nombre'); return; }
    if (edicion.tipo === 'turno' && desdeEdicion === hastaEdicion) { setErrorDialogo('La hora de fin tiene que ser distinta de la de inicio.'); setFoco('sst-editar-hasta'); return; }
    setErrorDialogo(null);
    const datos = edicion.tipo === 'sucursal'
      ? { libro_id: libroId, tipo: 'sucursal' as const, id: edicion.id, nombre, clave: claveEdicion }
      : { libro_id: libroId, tipo: 'turno' as const, id: edicion.id, nombre, hora_desde: desdeEdicion, hora_hasta: hastaEdicion, clave: claveEdicion };
    lanzar(() => guardarCatalogo(datos), (r) => {
      if (!r.ok) { setErrorDialogo(r.error ?? 'No pudimos guardar el cambio.'); setFoco(r.campo === 'horario' ? 'sst-editar-hasta' : 'sst-editar-nombre'); return; }
      setErrorDialogo(null); setMensaje(`Guardado: ${nombre}.`); setEdicion(null); router.refresh();
    }, () => { setErrorDialogo('No pudimos guardar el cambio. Revisá la conexión y probá de nuevo.'); setFoco('sst-error-dialogo'); });
  }
  function cambiarCaja(caja: CajaVista, indice: number, campo: 'sucursal' | 'turno', valor: string) {
    if (cerrojo.current) return;
    const sucursalId = campo === 'sucursal' ? valor || null : caja.sucursal_id;
    const turnoId = !sucursalId ? null : campo === 'turno' ? valor || null : caja.turno_id;
    if (sucursalId === caja.sucursal_id && turnoId === caja.turno_id) return;
    const previas = cajas;
    setCajas((actuales) => actuales.map((item) => item.caja_fudo === caja.caja_fudo ? { ...item, sucursal_id: sucursalId, turno_id: turnoId } : item));
    const focoOk = campo === 'sucursal' ? `sst-caja-sucursal-${indice}` : `sst-caja-turno-${indice}`;
    const idError = `sst-error-caja-${indice}`;
    lanzar(() => guardarCaja({ libro_id: libroId, caja_fudo: caja.caja_fudo, sucursal_id: sucursalId, turno_id: turnoId, clave: crypto.randomUUID() }), (r) => {
      if (!r.ok) { setCajas(previas); setErrorCaja({ caja: caja.caja_fudo, mensaje: r.error ?? 'No pudimos guardar la asignación.' }); setFoco(idError); return; }
      setErrorCaja(null); setMensaje('Guardado. Vale para las ventas que importes desde ahora.'); router.refresh(); setFoco(focoOk);
    }, () => { setCajas(previas); setErrorCaja({ caja: caja.caja_fudo, mensaje: 'No pudimos guardar la asignación. Revisá la conexión y probá de nuevo.' }); setFoco(idError); });
  }
  const nombreSucursal = (id: string | null) => id ? sucursales.find((s) => s.id === id)?.nombre ?? 'Sin asignar' : 'Sin asignar';
  const nombreTurno = (id: string | null) => id ? turnos.find((t) => t.id === id)?.nombre ?? 'Sin turno' : 'Según la hora';
  const horarioTurno = (turno: TurnoVista) => turno.hora_desde === null || turno.hora_hasta === null ? 'Sin horario' : `De ${HORA(turno.hora_desde)} a ${HORA(turno.hora_hasta)}`;
  const fila = (tipo: 'sucursal' | 'turno', item: Item, detalle: string) => (
    <li key={item.id} className={item.activa ? 'sst-fila' : 'sst-fila sst-fila--inactiva'}>
      <span className="sst-que"><span>{item.nombre}</span><small>{detalle}</small></span>
      {puedeGestionar && (
        <span className="sst-acciones-fila">
          <button id={`sst-editar-${tipo}-${item.id}`} type="button" className="boton boton--secundario boton--chico" aria-label={`Editar ${item.nombre}`} disabled={pendiente} onClick={() => abrirEdicion(tipo, item)}>Editar</button>
          <button id={`sst-toggle-${tipo}-${item.id}`} type="button" className="boton boton--secundario boton--chico" aria-label={`${item.activa ? 'Desactivar' : 'Activar'} ${item.nombre}`} disabled={pendiente} onClick={() => alternar(tipo, item)}>{item.activa ? 'Desactivar' : 'Activar'}</button>
        </span>
      )}
    </li>
  );
  return (
    <div className="sst-vista">
      <p className="sst-mensaje" role="status" aria-live="polite">{mensaje}</p>
      {error && <p id="sst-error" className="aviso aviso--alerta" role="alert" tabIndex={-1}>{error}</p>}
      <section className="tarjeta sst-seccion" aria-labelledby="sst-sucursales">
        <h2 id="sst-sucursales">Sucursales</h2>
        {sucursales.length === 0 ? <p className="ayuda">Todavía no hay sucursales cargadas.</p> : <ul className="sst-lista">
          {sucursales.map((sucursal) => {
            const asignadas = cajas.filter((caja) => caja.sucursal_id === sucursal.id).map((caja) => caja.caja_fudo);
            const detalle = sucursal.activa ? (asignadas.length ? asignadas.map((nombre) => `${nombre} de Fudo`).join(', ') : 'Sin caja de Fudo') : 'Inactiva · conserva su historia';
            return fila('sucursal', sucursal, detalle);
          })}
        </ul>}
        {puedeGestionar && (
          <form className="sst-agregar" onSubmit={agregarSucursal} noValidate>
            <div className="campo"><label htmlFor="sst-nueva-sucursal">Nueva sucursal</label>
              <input id="sst-nueva-sucursal" type="text" maxLength={120} placeholder="Ej. Sur" autoComplete="off" value={nuevaSucursal}
                onChange={(e) => { setNuevaSucursal(e.target.value); setClaveSucursal(crypto.randomUUID()); }} /></div>
            <button type="submit" className="boton boton--tinta" disabled={pendiente}>{pendiente ? 'Guardando…' : 'Agregar sucursal'}</button>
          </form>
        )}
      </section>
      <section className="tarjeta sst-seccion" aria-labelledby="sst-turnos">
        <h2 id="sst-turnos">Turnos</h2>
        <p className="ayuda">Con el horario, las ventas de Fudo se asignan solas al turno que les toca. Los horarios no se pueden superponer.</p>
        {turnos.length === 0 ? <p className="ayuda">Todavía no hay turnos cargados.</p> : <ul className="sst-lista">
          {turnos.map((turno) => fila('turno', turno, turno.activa ? horarioTurno(turno) : `Inactiva · conserva su historia · ${horarioTurno(turno)}`))}
        </ul>}
        {puedeGestionar && (
          <form className="sst-agregar sst-agregar--turno" onSubmit={agregarTurno} noValidate>
            <div className="campo"><label htmlFor="sst-nuevo-turno">Nuevo turno</label>
              <input id="sst-nuevo-turno" type="text" maxLength={120} placeholder="Ej. Noche" autoComplete="off" value={nuevoTurno}
                onChange={(e) => { setNuevoTurno(e.target.value); setClaveTurno(crypto.randomUUID()); }} /></div>
            <div className="campo"><label htmlFor="sst-nuevo-turno-desde">Desde</label>
              <select id="sst-nuevo-turno-desde" value={desdeNuevo} onChange={(e) => { setDesdeNuevo(Number(e.target.value)); setClaveTurno(crypto.randomUUID()); }}><OpcionesHora /></select></div>
            <div className="campo"><label htmlFor="sst-nuevo-turno-hasta">Hasta</label>
              <select id="sst-nuevo-turno-hasta" value={hastaNuevo} onChange={(e) => { setHastaNuevo(Number(e.target.value)); setClaveTurno(crypto.randomUUID()); }}><OpcionesHora /></select></div>
            <button type="submit" className="boton boton--tinta" disabled={pendiente}>{pendiente ? 'Guardando…' : 'Agregar turno'}</button>
          </form>
        )}
      </section>
      <section className="tarjeta sst-seccion" aria-labelledby="sst-cajas">
        <h2 id="sst-cajas">Cajas de Fudo</h2>
        <p className="ayuda">Decí de qué sucursal es cada caja y las ventas entran asignadas. Elegí un turno solo si esa caja se usa siempre en el mismo; si no, se toma de la hora de la venta.</p>
        {cajas.length === 0 ? <p className="ayuda">Todavía no hay cajas de Fudo. Cuando importes ventas o gastos, aparecen acá.</p> : <ul className="sst-cajas">
          {cajas.map((caja, indice) => {
            const falta = !caja.sucursal_id;
            return (
              <li key={caja.caja_fudo}>
                <strong>{caja.caja_fudo}</strong>
                {puedeAsignar ? (
                  <>
                    <div className="campo"><label htmlFor={`sst-caja-sucursal-${indice}`}>Sucursal</label>
                      <select id={`sst-caja-sucursal-${indice}`} value={caja.sucursal_id ?? ''} disabled={pendiente} onChange={(e) => cambiarCaja(caja, indice, 'sucursal', e.target.value)}>
                        <option value="">Sin asignar</option>
                        {sucursales.filter((s) => s.activa || s.id === caja.sucursal_id).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                      </select></div>
                    <div className="campo"><label htmlFor={`sst-caja-turno-${indice}`}>Turno</label>
                      <select id={`sst-caja-turno-${indice}`} value={caja.turno_id ?? ''} disabled={pendiente || falta} onChange={(e) => cambiarCaja(caja, indice, 'turno', e.target.value)}>
                        <option value="">Según la hora</option>
                        {turnos.filter((t) => t.activa || t.id === caja.turno_id).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                      </select></div>
                  </>
                ) : (
                  <>
                    <div className="campo"><span className="sst-rotulo">Sucursal</span><p className="sst-valor">{nombreSucursal(caja.sucursal_id)}</p></div>
                    <div className="campo"><span className="sst-rotulo">Turno</span><p className="sst-valor">{falta ? 'Sin turno' : nombreTurno(caja.turno_id)}</p></div>
                  </>
                )}
                {falta && <p className="sst-falta">Falta asignar: sus ventas quedan sin sucursal.</p>}
                {errorCaja?.caja === caja.caja_fudo && <p id={`sst-error-caja-${indice}`} className="error sst-error-caja" role="alert" tabIndex={-1}>{errorCaja.mensaje}</p>}
              </li>
            );
          })}
        </ul>}
      </section>
      <dialog ref={dialogoRef} className="sst-dialogo" aria-labelledby="sst-dialogo-titulo" onCancel={(e) => { e.preventDefault(); cerrarEdicion(); }}>
        <form onSubmit={guardarEdicion} noValidate>
          <h2 id="sst-dialogo-titulo">{edicion?.tipo === 'turno' ? 'Editar turno' : 'Editar sucursal'}</h2>
          {edicion && (
            <>
              <div className="campo"><label htmlFor="sst-editar-nombre">Nombre</label>
                <input id="sst-editar-nombre" type="text" maxLength={120} autoComplete="off" value={nombreEdicion}
                  onChange={(e) => { setNombreEdicion(e.target.value); setClaveEdicion(crypto.randomUUID()); }} /></div>
              {edicion.tipo === 'turno' && (
                <div className="sst-horas">
                  <div className="campo"><label htmlFor="sst-editar-desde">Desde</label>
                    <select id="sst-editar-desde" value={desdeEdicion} onChange={(e) => { setDesdeEdicion(Number(e.target.value)); setClaveEdicion(crypto.randomUUID()); }}><OpcionesHora /></select></div>
                  <div className="campo"><label htmlFor="sst-editar-hasta">Hasta</label>
                    <select id="sst-editar-hasta" value={hastaEdicion} onChange={(e) => { setHastaEdicion(Number(e.target.value)); setClaveEdicion(crypto.randomUUID()); }}><OpcionesHora /></select></div>
                </div>
              )}
              {errorDialogo && <p id="sst-error-dialogo" className="error" role="alert" tabIndex={-1}>{errorDialogo}</p>}
            </>
          )}
          <div className="acciones sst-dialogo-acciones">
            <button type="button" className="boton boton--secundario" onClick={cerrarEdicion} disabled={pendiente}>Cancelar</button>
            <button type="submit" className="boton boton--tinta" disabled={pendiente}>{pendiente ? 'Guardando…' : 'Guardar'}</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
