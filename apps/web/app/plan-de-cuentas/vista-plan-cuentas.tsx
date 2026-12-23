'use client';

import type { CuentaPlanCuentas } from '@finperz/motor';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export type CuentaVistaPlan = Pick<CuentaPlanCuentas,
  'id' | 'padre_id' | 'codigo' | 'nombre' | 'tipo' | 'activa' | 'imputable' | 'es_base' | 'nombre_original'
  | 'subcuentas' | 'renglon_resultado' | 'proteccion' | 'moneda'>;

const TIPOS: Record<string, string> = {
  activo: 'Activo', pasivo: 'Pasivo', patrimonio: 'Patrimonio neto', ingreso: 'Ingreso', egreso: 'Egreso',
};
const normalizar = (texto: string) => texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const textoCuentas = (n: number) => (n === 0 ? 'Sin cuentas' : n === 1 ? '1 cuenta' : `${n} cuentas`);

function Flecha() {
  return <svg className="plan-flecha" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" /></svg>;
}

function Marcas({ c }: { c: CuentaVistaPlan }) {
  return (
    <>
      {!c.es_base && <span className="plan-marca plan-marca--propia">Propia</span>}
      {!c.activa && <span className="plan-marca plan-marca--inactiva">Inactiva</span>}
      {c.proteccion && <span className="plan-marca">Protegida</span>}
    </>
  );
}

export function VistaPlanCuentas({ libroId, cuentas, nombresRenglon, soloLectura }: {
  libroId: string;
  cuentas: CuentaVistaPlan[];
  nombresRenglon: Record<string, string>;
  soloLectura: boolean;
}) {
  const [busqueda, setBusqueda] = useState('');
  const [verInactivas, setVerInactivas] = useState(false);
  const [plegados, setPlegados] = useState<Record<string, boolean>>({});
  const [detalleId, setDetalleId] = useState<string | null>(null);
  const origenFoco = useRef<string | null>(null);
  const volviendo = useRef(false);
  const tituloDetalle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (detalleId) {
      tituloDetalle.current?.focus();
    } else if (volviendo.current) {
      volviendo.current = false;
      if (origenFoco.current) document.getElementById(`plan-abrir-${origenFoco.current}`)?.focus();
    }
  }, [detalleId]);

  const porId = new Map(cuentas.map((c) => [c.id, c]));
  const hijos = new Map<string, CuentaVistaPlan[]>();
  for (const c of cuentas) {
    if (!c.padre_id) continue;
    const lista = hijos.get(c.padre_id);
    if (lista) lista.push(c);
    else hijos.set(c.padre_id, [c]);
  }
  const raices = cuentas.filter((c) => c.padre_id === null);
  const esGrupo = (c: CuentaVistaPlan) => c.subcuentas === 'rubro' || (hijos.get(c.id)?.length ?? 0) > 0;
  const q = normalizar(busqueda.trim());
  const coincide = (c: CuentaVistaPlan) => normalizar(`${c.codigo} ${c.nombre}`).includes(q);
  const modoHijas = (c: CuentaVistaPlan, forzar: boolean) => forzar || (q !== '' && coincide(c));
  const memo = new Map<string, boolean>();
  // Sin búsqueda (o dentro del subárbol de un grupo que coincide) se filtra solo por activa.
  // Con búsqueda, un nodo se ve si coincide o si alguna hija visible coincide.
  const visible = (c: CuentaVistaPlan, forzar: boolean): boolean => {
    const clave = `${c.id}:${forzar ? 'todo' : 'filtro'}`;
    const guardado = memo.get(clave);
    if (guardado !== undefined) return guardado;
    let resultado: boolean;
    if (!esGrupo(c)) {
      resultado = (verInactivas || c.activa) && (forzar || q === '' || coincide(c));
    } else {
      const ch = hijos.get(c.id) ?? [];
      if (forzar || q === '' || coincide(c)) {
        resultado = c.activa || verInactivas || ch.some((h) => visible(h, true));
      } else {
        resultado = ch.some((h) => visible(h, false));
      }
    }
    memo.set(clave, resultado);
    return resultado;
  };
  const contar = (c: CuentaVistaPlan, forzar: boolean): number => {
    if (!esGrupo(c)) return visible(c, forzar) ? 1 : 0;
    const modo = modoHijas(c, forzar);
    return (hijos.get(c.id) ?? []).reduce((suma, h) => suma + contar(h, modo), 0);
  };
  const raicesVisibles = raices.filter((r) => visible(r, false));
  const contarGrupos = (c: CuentaVistaPlan, forzar: boolean): number => {
    if (!esGrupo(c) || !visible(c, forzar)) return 0;
    const modo = modoHijas(c, forzar);
    const propio = q !== '' && !forzar && coincide(c) ? 1 : 0;
    return propio + (hijos.get(c.id) ?? []).reduce((suma, h) => suma + contarGrupos(h, modo), 0);
  };
  const grupos = raicesVisibles.reduce((suma, r) => suma + contarGrupos(r, false), 0);
  const hojas = cuentas.filter((c) => !esGrupo(c));
  const visibles = raicesVisibles.reduce((suma, r) => suma + (esGrupo(r) ? contar(r, false) : 1), 0);
  const inactivasOcultas = verInactivas ? 0 : hojas.filter((c) => !c.activa).length;
  const ocultas = inactivasOcultas === 1 ? '1 desactivada oculta.' : `${inactivasOcultas} desactivadas ocultas.`;
  const encontrado = q
    ? (visibles === 0 && grupos > 0
        ? (grupos === 1 ? '1 grupo encontrado sin cuentas.' : `${grupos} grupos encontrados sin cuentas.`)
        : (visibles === 1 ? '1 cuenta encontrada.' : `${visibles} cuentas encontradas.`))
    : `Mostrando ${visibles} de ${hojas.length} cuentas.`;
  const resumen = `${encontrado}${inactivasOcultas ? ` ${ocultas}` : ''}`;

  const abrir = (id: string) => { origenFoco.current = id; setDetalleId(id); };
  const volver = () => { volviendo.current = true; setDetalleId(null); };

  const nodo = (c: CuentaVistaPlan, nivel: number, forzar: boolean): ReactNode => {
    if (!visible(c, forzar)) return null;
    if (esGrupo(c)) {
      const modo = modoHijas(c, forzar);
      const ch = (hijos.get(c.id) ?? []).filter((h) => visible(h, modo));
      const abierto = q !== '' || !plegados[c.id];
      const contenido = (
        <>
          <span className="plan-codigo">{c.codigo}</span>
          <span className={`plan-grupo-nombre${c.activa ? '' : ' plan-grupo-nombre--inactiva'}`}>{c.nombre}</span>
        </>
      );
      const cabecera = (
        <div className={nivel === 0 ? 'plan-rubro-cab' : 'plan-grupo-cab'}>
          {ch.length > 0
            ? <button type="button" className="plan-toggle" aria-expanded={abierto} aria-controls={`plan-grupo-${c.id}`}
                onClick={() => setPlegados((p) => ({ ...p, [c.id]: !p[c.id] }))}><Flecha />{contenido}</button>
            : <div className="plan-toggle plan-toggle--quiet">{contenido}</div>}
          <span className="plan-grupo-lado">
            <span className="plan-marcas"><Marcas c={c} /></span>
            <span className="plan-cuenta-num">{textoCuentas(contar(c, forzar))}</span>
            <button type="button" className="plan-detalle-btn" id={`plan-abrir-${c.id}`}
              aria-label={`Ver detalle de ${c.codigo} ${c.nombre}`} onClick={() => abrir(c.id)}>Detalle</button>
          </span>
        </div>
      );
      const cuerpo = abierto && ch.length > 0
        ? <div id={`plan-grupo-${c.id}`} className={nivel === 0 ? 'plan-rubro-cuerpo' : 'plan-grupo-cuerpo'}>
            {ch.map((h) => nodo(h, nivel + 1, modo))}
          </div>
        : null;
      return nivel === 0
        ? <section key={c.id} className="plan-rubro">{cabecera}{cuerpo}</section>
        : <div key={c.id} className="plan-grupo">{cabecera}{cuerpo}</div>;
    }
    const renglon = (c.tipo === 'ingreso' || c.tipo === 'egreso') && c.renglon_resultado
      ? nombresRenglon[c.renglon_resultado] ?? null : null;
    return (
      <div key={c.id} className="plan-cuenta-bloque">
        <button type="button" id={`plan-abrir-${c.id}`} className={`plan-fila${c.activa ? '' : ' plan-fila--inactiva'}`}
          aria-label={`Ver detalle de ${c.codigo} ${c.nombre}`} onClick={() => abrir(c.id)}>
          <span className="plan-codigo">{c.codigo}</span>
          <span className="plan-nombre">{c.nombre}</span>
          <span className="plan-fila-lado">
            {renglon && <span className="plan-renglon">Resultado: <strong>{renglon}</strong></span>}
            <span className="plan-marcas"><Marcas c={c} /></span>
          </span>
        </button>
      </div>
    );
  };

  const cuenta = detalleId ? porId.get(detalleId) : null;
  if (cuenta) {
    const padre = cuenta.padre_id ? porId.get(cuenta.padre_id) : null;
    const renglon = cuenta.renglon_resultado ? nombresRenglon[cuenta.renglon_resultado] ?? null : null;
    const esResultado = cuenta.tipo === 'ingreso' || cuenta.tipo === 'egreso';
    const origen = cuenta.es_base ? 'Del plan base' : 'Propia de este libro';
    const nombreBase = cuenta.es_base && cuenta.nombre_original && cuenta.nombre_original !== cuenta.nombre
      ? cuenta.nombre_original : null;
    const proteccion = cuenta.proteccion === 'minima'
      ? 'La app la necesita para funcionar: no se puede renombrar ni desactivar.'
      : cuenta.proteccion === 'rol' ? 'La app la necesita para funcionar: no se puede desactivar.' : null;
    const puedeMayor = cuenta.imputable || cuenta.subcuentas === 'opcional';
    const enGrupo = esGrupo(cuenta);
    const agrupadora = enGrupo || cuenta.subcuentas === 'opcional';
    const tieneCuentasDebajo = (hijos.get(cuenta.id)?.length ?? 0) > 0;
    const textoMovimientos = puedeMayor
      ? (agrupadora
          ? 'El Libro mayor de esta cuenta incluye los movimientos de las cuentas de abajo.'
          : 'Los movimientos de esta cuenta están en el Libro mayor.')
      : (enGrupo && !tieneCuentasDebajo
          ? 'Todavía no tiene cuentas.'
          : 'Esta cuenta agrupa otras cuentas. Sus movimientos se consultan en cada cuenta de abajo.');
    const mayor = `/mayor?${new URLSearchParams({ libro: libroId, cuenta: cuenta.id }).toString()}`;
    return (
      <div className="plan-pagina">
        <button type="button" className="plan-volver" onClick={volver}>← Volver al plan de cuentas</button>
        {soloLectura && (
          <p className="aviso" role="note"><strong>Solo lectura.</strong> Podés ver esta cuenta y sus movimientos. Para renombrarla, desactivarla, reactivarla o crear cuentas, necesitás ser la persona dueña del libro.</p>
        )}
        <header className="plan-detalle-cab">
          <div>
            <p className="etiqueta">/ Contabilidad y reportes · Plan de cuentas :</p>
            <div className="plan-detalle-titulo">
              <span className="plan-codigo plan-codigo--grande">{cuenta.codigo}</span>
              <h1 className="titulo" ref={tituloDetalle} tabIndex={-1}>{cuenta.nombre}</h1>
            </div>
            <div className="plan-marcas">
              <span className="plan-marca">{origen}</span>
              <span className={`plan-marca ${cuenta.activa ? 'plan-marca--activa' : 'plan-marca--inactiva'}`}>
                {cuenta.activa ? 'Activa' : 'Inactiva'}
              </span>
              {cuenta.proteccion && <span className="plan-marca">Cuenta protegida</span>}
              {cuenta.moneda && <span className="plan-marca">{cuenta.moneda}</span>}
            </div>
            {nombreBase && <p className="ayuda plan-original">Nombre en el plan base: <strong>{nombreBase}</strong></p>}
          </div>
        </header>
        {proteccion && <p className="aviso" role="note"><strong>Cuenta protegida.</strong> {proteccion}</p>}
        {!cuenta.activa && (
          <p className="aviso" role="note">
            Esta cuenta está inactiva: no se puede elegir en movimientos nuevos ni acepta reversas de asientos viejos.
            Se conserva su historial.
          </p>
        )}
        <section className="tarjeta plan-datos" aria-labelledby="plan-datos-titulo">
          <h2 className="plan-seccion-titulo" id="plan-datos-titulo">Datos de la cuenta</h2>
          <dl className="plan-dl">
            <div><dt>Código</dt><dd className="plan-codigo">{cuenta.codigo}</dd></div>
            <div><dt>Tipo</dt><dd>{TIPOS[cuenta.tipo] ?? cuenta.tipo}</dd></div>
            <div><dt>Rubro de arriba</dt><dd>{padre ? `${padre.codigo} ${padre.nombre}` : '—'}</dd></div>
            <div>
              <dt>Va al Resultado</dt>
              <dd>
                {enGrupo && esResultado
                  ? <>
                      Cada cuenta de abajo tiene su propio renglón.
                      {renglon && (
                        <p className="ayuda">
                          Las cuentas nuevas que se creen acá heredan: <strong>{renglon}</strong>.
                        </p>
                      )}
                    </>
                  : renglon
                    ? <>
                        <strong>{renglon}</strong>
                        <p className="ayuda">{cuenta.es_base
                          ? 'Lo define el plan base; no se cambia desde acá.'
                          : 'Lo hereda de la cuenta de arriba.'}</p>
                      </>
                    : esResultado ? 'Sin renglón asignado' : 'No va al Resultado'}
              </dd>
            </div>
            <div><dt>Moneda</dt><dd>{cuenta.moneda ?? '—'}</dd></div>
            <div><dt>Origen</dt><dd>{origen}</dd></div>
          </dl>
        </section>
        <section className="tarjeta plan-movimientos" aria-labelledby="plan-mov-titulo">
          <div>
            <h2 className="plan-seccion-titulo" id="plan-mov-titulo">Movimientos</h2>
            <p className="ayuda">{textoMovimientos}</p>
          </div>
          {puedeMayor && <Link className="boton boton--secundario boton--chico" href={mayor}>Ver movimientos en el Libro mayor</Link>}
        </section>
      </div>
    );
  }

  return (
    <div className="plan-pagina">
      <header className="plan-cabecera">
        <p className="etiqueta">/ Contabilidad y reportes · Plan de cuentas :</p>
        <h1 className="titulo">Plan de cuentas</h1>
        <p className="bajada">Todas las cuentas del libro, ordenadas por rubro. Tocá una cuenta para ver su detalle o ir a sus movimientos.</p>
      </header>
      {soloLectura && (
        <p className="aviso" role="note"><strong>Solo lectura.</strong> Podés ver el plan de cuentas. Para crear, renombrar o desactivar cuentas necesitás ser la persona dueña del libro.</p>
      )}
      <section className="plan-herramientas" aria-label="Buscar y filtrar cuentas">
        <div className="plan-busqueda">
          <label htmlFor="plan-buscar">Buscar</label>
          <input id="plan-buscar" type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Nombre o código. Ej. 5.3.01" autoComplete="off" />
        </div>
        <label className="casilla plan-filtro" htmlFor="plan-inactivas">
          <input id="plan-inactivas" type="checkbox" checked={verInactivas}
            onChange={(e) => setVerInactivas(e.target.checked)} />
          <span>Ver desactivadas</span>
        </label>
      </section>
      <div className="plan-resumen-fila">
        <p className="plan-resumen" role="status">{resumen}</p>
        <span className="etiqueta">/ {q ? 'Búsqueda' : 'Plan del negocio'} :</span>
      </div>
      <div className="plan-rubros">
        {raicesVisibles.length === 0
          ? (
              <div className="plan-vacio">
                <h2>{q ? `No encontramos cuentas con «${busqueda}».` : 'No hay cuentas para mostrar.'}</h2>
                <p className="ayuda">Probá con un código o un nombre. Si buscás una cuenta desactivada, marcá «Ver desactivadas».</p>
              </div>
            )
          : raicesVisibles.map((r) => nodo(r, 0, false))}
      </div>
    </div>
  );
}
