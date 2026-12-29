'use client';

import type { CuentaPlanCuentas, InicioStock } from '@finperz/motor';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { formatearCentavos } from '../formato-dinero';
import { accionCuentaPlan, type CuentaCreada, type ResultadoCuentaPlan } from './acciones';
import { CuentasCompras, nombreTipoGasto, type ModoCompra } from './cuentas-compras';

export type CuentaVistaPlan = Pick<CuentaPlanCuentas,
  'id' | 'padre_id' | 'codigo' | 'nombre' | 'tipo' | 'activa' | 'imputable' | 'es_base' | 'nombre_original'
  | 'subcuentas' | 'renglon_resultado' | 'proteccion' | 'moneda' | 'tipo_gasto' | 'cuenta_stock_id'> & Partial<Pick<CuentaPlanCuentas,
    'es_minima' | 'en_mapa_cobro' | 'saldo_centavos' | 'saldo_original_centavos' | 'admite_alta_libre' | 'admite_alta_por_tipo' | 'siguiente_codigo' | 'rol'>>;

type Dialogo =
  | { tipo: 'renombrar' | 'desactivar' | 'reactivar'; cuentaId: string }
  | { tipo: 'agregar'; padreId: string }
  | { tipo: 'bloqueo-desactivar' | 'bloqueo-reactivar'; cuentaId: string; motivo: string };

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
      {c.moneda && <span className="plan-marca plan-marca--moneda">{c.moneda}</span>}
    </>
  );
}

const MOTIVOS_PESOS: Record<string, string> = {
  'tiene renglones': 'tiene movimientos en pesos',
  'tiene subcuentas': 'tiene subcuentas',
  'es destino de un medio de pago': 'es destino de un medio de pago',
  'es contrapartida de una regla': 'es contrapartida de una regla',
  'se usa en el mapa de cobros': 'se usa en el mapa de cobros',
  'tiene propuestas pendientes': 'tiene propuestas pendientes',
};

function textoQuedoEnPesos(nombre: string, motivos: string[]) {
  if (motivos.length === 1 && motivos[0] === 'tiene renglones') {
    return `"${nombre}" ya tiene movimientos en pesos, así que queda en pesos.`;
  }
  if (motivos.length > 0) {
    return `"${nombre}" queda en pesos porque ${motivos.map((m) => MOTIVOS_PESOS[m] ?? m).join(' y ')}.`;
  }
  return `"${nombre}" quedó en pesos.`;
}

function DialogoCuenta({ libroId, dialogo, cuenta, padre, nombresRenglon, monedaBase, onCerrar, onListo }: {
  libroId: string; dialogo: Dialogo; cuenta: CuentaVistaPlan | null; padre: CuentaVistaPlan | null;
  nombresRenglon: Record<string, string>; monedaBase: string; onCerrar: () => void; onListo: (aviso: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const nombreRef = useRef<HTMLInputElement>(null);
  const cerrarRef = useRef<HTMLButtonElement>(null);
  const entendidoRef = useRef<HTMLButtonElement>(null);
  const cerrojo = useRef(false);
  const inicialBloqueo = dialogo.tipo === 'bloqueo-desactivar' || dialogo.tipo === 'bloqueo-reactivar' ? dialogo.motivo : null;
  const [nombre, setNombre] = useState(dialogo.tipo === 'renombrar' ? cuenta?.nombre ?? '' : '');
  const [moneda, setMoneda] = useState(monedaBase === 'USD' ? 'USD' : 'ARS');
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [bloqueo, setBloqueo] = useState<string | null>(inicialBloqueo);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    if (nombreRef.current) nombreRef.current.focus();
    else if (bloqueo) entendidoRef.current?.focus();
    else cerrarRef.current?.focus();
  }, [bloqueo]);

  const cerrar = () => { if (!enviando) onCerrar(); };
  const motivoReactivar = dialogo.tipo === 'bloqueo-reactivar' || dialogo.tipo === 'reactivar';
  const renglonPadre = padre && (padre.tipo === 'ingreso' || padre.tipo === 'egreso')
    ? (padre.renglon_resultado ? nombresRenglon[padre.renglon_resultado] ?? 'Sin renglón asignado' : 'Sin renglón asignado')
    : 'No va al Resultado';

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (cerrojo.current) return;
    const tipo = dialogo.tipo;
    const limpio = nombre.trim();
    if ((tipo === 'renombrar' || tipo === 'agregar') && (limpio.length < 1 || limpio.length > 120)) {
      setError('Escribí un nombre de 1 a 120 caracteres.');
      nombreRef.current?.focus();
      return;
    }
    cerrojo.current = true;
    setEnviando(true);
    setError(null);
    let r: ResultadoCuentaPlan;
    try {
      r = await accionCuentaPlan({
        tipo: tipo as 'renombrar' | 'desactivar' | 'reactivar' | 'agregar', libro_id: libroId, clave,
        ...(tipo === 'agregar'
          ? { padre_id: padre?.id, nombre: limpio, moneda }
          : { cuenta_id: cuenta?.id, ...(tipo === 'renombrar' ? { nombre: limpio } : {}) }),
      });
    } catch {
      cerrojo.current = false;
      setEnviando(false);
      setError('No pudimos guardar el cambio. Probá de nuevo.');
      return;
    }
    if (!r.ok) {
      cerrojo.current = false;
      setEnviando(false);
      const mensaje = r.error ?? 'No pudimos guardar el cambio. Probá de nuevo.';
      if (tipo === 'desactivar' || tipo === 'reactivar') setBloqueo(mensaje);
      else setError(mensaje);
      return;
    }
    const nombreFinal = r.nombre ?? cuenta?.nombre ?? limpio;
    const aviso = tipo === 'renombrar' ? `Nombre guardado: ${nombreFinal}.`
      : tipo === 'desactivar' ? `Cuenta desactivada: ${nombreFinal}.`
        : tipo === 'reactivar' ? `Cuenta reactivada: ${nombreFinal}.`
          : `Cuenta creada: ${r.codigo ? `${r.codigo} ` : ''}${nombreFinal}.`;
    onListo(aviso);
  }

  const titulo = bloqueo
    ? `No se puede ${motivoReactivar ? 'reactivar' : 'desactivar'} ${cuenta?.codigo ?? ''} ${cuenta?.nombre ?? ''}`
    : dialogo.tipo === 'renombrar' ? 'Renombrar cuenta'
      : dialogo.tipo === 'desactivar' ? 'Desactivar cuenta'
        : dialogo.tipo === 'reactivar' ? 'Reactivar cuenta'
          : `Nueva cuenta en ${padre?.codigo ?? ''} ${padre?.nombre ?? ''}`;
  const puedeMayor = cuenta && (cuenta.imputable || cuenta.subcuentas === 'opcional');
  const mayor = cuenta ? `/mayor?${new URLSearchParams({ libro: libroId, cuenta: cuenta.id }).toString()}` : '';
  return (
    <dialog ref={ref} className="plan-dialogo" aria-labelledby="plan-dialogo-titulo"
      onCancel={(evento) => { evento.preventDefault(); cerrar(); }}
      onClick={(evento) => { if (evento.target === ref.current) cerrar(); }}>
      {bloqueo ? (
        <div className="plan-dialogo-form">
          <h2 id="plan-dialogo-titulo">{titulo}</h2>
          <p className="aviso aviso--alerta" role="alert">{bloqueo}</p>
          {motivoReactivar
            ? (!bloqueo.includes('ya está activa') && <p className="ayuda">Mientras tanto la cuenta sigue inactiva y no se puede elegir en movimientos nuevos.</p>)
            : (puedeMayor && <p className="ayuda">Podés ver sus movimientos en el Libro mayor.</p>)}
          <div className="plan-dialogo-acciones">
            {!motivoReactivar && puedeMayor && (
              <Link className="boton boton--secundario" href={mayor}>Ver movimientos en el Libro mayor</Link>
            )}
            <button ref={entendidoRef} type="button" className="boton boton--secundario" onClick={cerrar}>Entendido</button>
          </div>
        </div>
      ) : (
        <form className="plan-dialogo-form" onSubmit={enviar} noValidate>
          <h2 id="plan-dialogo-titulo">{titulo}</h2>
          {cuenta && <p className="plan-dialogo-cuenta"><span className="plan-codigo">{cuenta.codigo}</span> {cuenta.nombre}</p>}
          {dialogo.tipo === 'renombrar' && (
            <>
              <div className="campo">
                <label htmlFor="plan-dialogo-nombre">Nombre nuevo</label>
                <input ref={nombreRef} id="plan-dialogo-nombre" type="text" maxLength={120} autoComplete="off" value={nombre}
                  onChange={(e) => { setNombre(e.target.value); setClave(crypto.randomUUID()); setError(null); }} />
              </div>
              <p className="ayuda">De 1 a 120 caracteres. El código no cambia y los movimientos siguen en esta cuenta.</p>
            </>
          )}
          {dialogo.tipo === 'desactivar' && (
            <>
              <p className="ayuda">La cuenta queda inactiva: no se puede elegir en movimientos nuevos y tampoco acepta reversas de asientos viejos. Los movimientos que ya tiene se conservan.</p>
              <p className="aviso">Para revertir un asiento viejo o volver a usarla, primero hay que reactivarla. La podés reactivar después, con el mismo código. Se puede seguir viendo si marcás «Ver desactivadas».</p>
            </>
          )}
          {dialogo.tipo === 'reactivar' && (
            <>
              <p className="ayuda">Vuelve a estar activa con el mismo código, nombre y renglón. Se puede elegir en movimientos nuevos y conserva su historial.</p>
              <p className="ayuda">Reactivar esta cuenta no reactiva el rubro de arriba: si está inactivo, primero reactivá ese.</p>
            </>
          )}
          {dialogo.tipo === 'agregar' && (
            <>
              <p className="ayuda">Va a quedar dentro de este rubro.</p>
              <div className="campo">
                <label htmlFor="plan-dialogo-nombre">Nombre</label>
                <input ref={nombreRef} id="plan-dialogo-nombre" type="text" maxLength={120} autoComplete="off" placeholder="Ej. Limpieza de vidrieras"
                  value={nombre} onChange={(e) => { setNombre(e.target.value); setClave(crypto.randomUUID()); setError(null); }} />
              </div>
              <div className="campo">
                <label htmlFor="plan-dialogo-moneda">Moneda</label>
                <select id="plan-dialogo-moneda" value={moneda} onChange={(e) => { setMoneda(e.target.value); setClave(crypto.randomUUID()); }}>
                  <option value="ARS">ARS</option><option value="USD">USD</option>
                </select>
              </div>
              <div className="plan-previa">
                <p><strong>Código estimado:</strong> {padre?.siguiente_codigo
                  ? <><span className="plan-codigo">{padre.siguiente_codigo}</span> · lo confirma el sistema al guardar.</>
                  : 'lo asigna el sistema al guardar.'}</p>
                <p><strong>Va al Resultado:</strong> {renglonPadre} · lo hereda de {padre?.codigo} {padre?.nombre}.</p>
                <p className="ayuda">No se elige el renglón: la cuenta lo hereda de arriba y no se cambia después.</p>
              </div>
            </>
          )}
          {error && <p className="aviso aviso--alerta" role="alert">{error}</p>}
          <div className="plan-dialogo-acciones">
            <button ref={cerrarRef} type="button" className="boton boton--secundario" onClick={cerrar} disabled={enviando}>Cancelar</button>
            <button type="submit" className={`boton ${dialogo.tipo === 'desactivar' ? 'boton--fuego' : 'boton--tinta'}`} disabled={enviando}>
              {enviando ? 'Guardando…' : dialogo.tipo === 'renombrar' ? 'Guardar nombre' : dialogo.tipo === 'desactivar' ? 'Desactivar cuenta' : dialogo.tipo === 'reactivar' ? 'Reactivar cuenta' : 'Crear cuenta'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

export function VistaPlanCuentas({ libroId, cuentas, nombresRenglon, soloLectura, mes, inicioStock = null, monedaBase = 'ARS', estadoEfectivo = null }: {
  libroId: string;
  cuentas: CuentaVistaPlan[];
  nombresRenglon: Record<string, string>;
  soloLectura: boolean;
  mes: string;
  inicioStock?: InicioStock | null;
  monedaBase?: string;
  estadoEfectivo?: { cuentaId: string; motivos: string[] } | null;
}) {
  const [busqueda, setBusqueda] = useState('');
  const [verInactivas, setVerInactivas] = useState(false);
  const [plegados, setPlegados] = useState<Record<string, boolean>>({});
  const [detalleId, setDetalleId] = useState<string | null>(null);
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const [mensaje, setMensaje] = useState('');
  const [compra, setCompra] = useState<ModoCompra | null>(null);
  const [creadas, setCreadas] = useState<CuentaCreada[]>([]);
  const [creandoDolares, setCreandoDolares] = useState(false);
  const origenFoco = useRef<string | null>(null);
  const volviendo = useRef(false);
  const focoVolver = useRef<string | null>(null);
  const enfocarTitulo = useRef(false);
  const tituloDetalle = useRef<HTMLHeadingElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (detalleId) {
      tituloDetalle.current?.focus();
    } else if (volviendo.current) {
      volviendo.current = false;
      if (origenFoco.current) document.getElementById(`plan-abrir-${origenFoco.current}`)?.focus();
    }
  }, [detalleId]);

  useEffect(() => {
    if (dialogo || compra) return;
    if (enfocarTitulo.current) {
      enfocarTitulo.current = false;
      (tituloDetalle.current ?? document.getElementById('plan-buscar'))?.focus();
      return;
    }
    if (!focoVolver.current) return;
    const id = focoVolver.current;
    focoVolver.current = null;
    (document.getElementById(id) ?? tituloDetalle.current ?? document.getElementById('plan-buscar'))?.focus();
  }, [dialogo, compra]);

  const porId = new Map(cuentas.map((c) => [c.id, c]));
  const hijos = new Map<string, CuentaVistaPlan[]>();
  for (const c of cuentas) {
    if (!c.padre_id) continue;
    const lista = hijos.get(c.padre_id);
    if (lista) lista.push(c);
    else hijos.set(c.padre_id, [c]);
  }
  const raices = cuentas.filter((c) => c.padre_id === null);

  // Cuentas de compras y gastos (#468): cada par se lee desde cualquiera de sus dos cuentas.
  const comprasDe = new Map(cuentas.flatMap((c) => (c.cuenta_stock_id ? [[c.cuenta_stock_id, c] as const] : [])));
  const parDe = (c: CuentaVistaPlan) => (c.cuenta_stock_id ? porId.get(c.cuenta_stock_id) : comprasDe.get(c.id)) ?? null;
  const mercaderias = cuentas.find((c) => c.rol === 'mercaderias') ?? null;
  const rubroCostos = porId.get(cuentas.find((c) => c.rol === 'cmv')?.padre_id ?? '') ?? null;
  const delPlan = (renglon: string) => cuentas.find((c) => c.es_base && c.activa && c.imputable && c.renglon_resultado === renglon);
  const yaEstan = [['Comisiones de apps', delPlan('comisiones_venta')], ['Gastos del banco', delPlan('bancarios')]] as const;
  const abrirCompra = (modo: ModoCompra, foco: string) => { focoVolver.current = foco; setMensaje(''); setCreadas([]); setCompra(modo); };
  const listaCompra = (cuentasListas: CuentaCreada[]) => {
    if (compra?.tipo === 'crear') {
      focoVolver.current = 'plan-creadas';
      setBusqueda('');
      setCreadas(cuentasListas);
    } else {
      focoVolver.current = null;
      enfocarTitulo.current = true;
      setMensaje(compra?.tipo === 'pasar' ? `Se creó ${cuentasListas[1]?.codigo} ${cuentasListas[1]?.nombre}. Las compras se siguen cargando acá.` : 'Guardamos qué se paga con esta cuenta.');
    }
    setCompra(null);
    router.refresh();
  };

  const cuentaPesos = estadoEfectivo ? porId.get(estadoEfectivo.cuentaId) ?? null : null;
  const padrePesos = cuentaPesos?.padre_id ? porId.get(cuentaPesos.padre_id) ?? null : null;
  const yaHayDolares = cuentaPesos
    ? cuentas.some((c) => c.activa && c.id !== cuentaPesos.id && c.padre_id === cuentaPesos.padre_id && c.moneda === 'USD')
    : false;
  const avisoPesos = cuentaPesos && estadoEfectivo && !yaHayDolares ? estadoEfectivo : null;
  async function crearCuentaDolares() {
    if (!padrePesos || creandoDolares) return;
    setCreandoDolares(true);
    setMensaje('');
    try {
      const r = await accionCuentaPlan({
        tipo: 'agregar', libro_id: libroId, padre_id: padrePesos.id,
        nombre: 'Efectivo en dólares', moneda: 'USD', clave: crypto.randomUUID(),
      });
      if (!r.ok) {
        setMensaje(r.error ?? 'No pudimos crear la cuenta en dólares. Probá de nuevo.');
        return;
      }
      setMensaje(`Cuenta creada: ${r.codigo ? `${r.codigo} ` : ''}${r.nombre ?? 'Efectivo en dólares'}.`);
      router.refresh();
    } catch {
      setMensaje('No pudimos crear la cuenta en dólares. Probá de nuevo.');
    } finally {
      setCreandoDolares(false);
    }
  }
  const esGrupo = (c: CuentaVistaPlan) => c.subcuentas === 'rubro' || (hijos.get(c.id)?.length ?? 0) > 0;
  const activasDebajo = (id: string): CuentaVistaPlan[] => (hijos.get(id) ?? []).flatMap((h) => [
    ...(h.activa ? [h] : []), ...activasDebajo(h.id),
  ]);
  const motivoBloqueo = (c: CuentaVistaPlan): string | null => {
    if (c.proteccion === 'minima') return 'La app la necesita para funcionar: no se puede renombrar ni desactivar.';
    if (c.proteccion === 'rol') return 'La app la necesita para funcionar: no se puede desactivar.';
    const activas = activasDebajo(c.id);
    if (activas.length) {
      const muestra = activas.slice(0, 3).map((a) => `${a.codigo} ${a.nombre}`).join(', ');
      return `Tiene cuentas activas adentro: ${muestra}${activas.length > 3 ? ` y ${activas.length - 3} más` : ''}. Desactivá primero esas cuentas.`;
    }
    if (c.en_mapa_cobro) return 'Se usa en el mapa de cobro. Cambiá ese mapa para que use otra cuenta y volvé a intentar.';
    if (c.tipo !== 'ingreso' && c.tipo !== 'egreso') {
      const conSaldo = (valor?: string) => !!valor && !/^-?0+$/.test(valor);
      if (conSaldo(c.saldo_centavos) || conSaldo(c.saldo_original_centavos)) {
        return 'Tiene saldo. Para desactivarla, primero tiene que quedar en cero.';
      }
    }
    return null;
  };
  const abrirAccion = (d: Dialogo, foco: string) => { focoVolver.current = foco; enfocarTitulo.current = false; setMensaje(''); setDialogo(d); };
  const listaAccion = (aviso: string) => {
    if (dialogo?.tipo === 'desactivar' || dialogo?.tipo === 'reactivar') { focoVolver.current = null; enfocarTitulo.current = true; }
    setMensaje(aviso); setDialogo(null); router.refresh();
  };
  const cuentaDialogo = dialogo ? porId.get(dialogo.tipo === 'agregar' ? dialogo.padreId : dialogo.cuentaId) ?? null : null;
  const dialogoEl = dialogo && cuentaDialogo
    ? <DialogoCuenta libroId={libroId} dialogo={dialogo} cuenta={dialogo.tipo === 'agregar' ? null : cuentaDialogo}
        padre={dialogo.tipo === 'agregar' ? cuentaDialogo : null} nombresRenglon={nombresRenglon}
        monedaBase={monedaBase} onCerrar={() => setDialogo(null)} onListo={listaAccion} />
    : null;
  const q = normalizar(busqueda.trim());
  const pagaDe = (c: CuentaVistaPlan) => (c.tipo === 'egreso' && !esGrupo(c) ? nombreTipoGasto(c.tipo_gasto) : null);
  const coincide = (c: CuentaVistaPlan) => normalizar(`${c.codigo} ${c.nombre} ${pagaDe(c) ?? ''}`).includes(q);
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
  const encontrado = q
    ? (visibles === 0 && grupos > 0
        ? (grupos === 1 ? '1 grupo encontrado sin cuentas.' : `${grupos} grupos encontrados sin cuentas.`)
        : (visibles === 1 ? '1 cuenta encontrada.' : `${visibles} cuentas encontradas.`))
    : `Mostrando ${visibles} de ${hojas.length} cuentas.`;
  const resumen = encontrado;

  const abrir = (id: string) => { origenFoco.current = id; setMensaje(''); setDetalleId(id); };
  const volver = () => { volviendo.current = true; setMensaje(''); setDetalleId(null); };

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
            {!soloLectura && c.admite_alta_libre && (
              <button type="button" className="plan-agregar" id={`plan-agregar-${c.id}`}
                aria-label={`Agregar cuenta en ${c.codigo} ${c.nombre}`}
                onClick={() => abrirAccion({ tipo: 'agregar', padreId: c.id }, `plan-agregar-${c.id}`)}>+ Agregar cuenta</button>
            )}
            {!soloLectura && !c.admite_alta_libre && c.admite_alta_por_tipo && (
              <Link className="plan-agregar" href={`/configuracion/cuentas/nueva?libro=${libroId}`}
                aria-label={`Nueva cuenta por tipo en ${c.codigo} ${c.nombre}`}>Nueva cuenta por tipo</Link>
            )}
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
            <span className="plan-marcas">
              {creadas.some((n) => n.id === c.id) && <span className="plan-marca plan-marca--activa">Nueva</span>}
              {pagaDe(c) && <span className="plan-marca">{pagaDe(c)}</span>}
              {parDe(c) && <span className="plan-marca">{c.cuenta_stock_id ? 'Lleva stock' : 'Stock'}</span>}
              <Marcas c={c} />
            </span>
          </span>
        </button>
      </div>
    );
  };

  if (compra && mercaderias && !soloLectura) {
    return <CuentasCompras libroId={libroId} modo={compra} general={mercaderias} rubroCostos={rubroCostos} mes={mes} inicio={inicioStock} onCerrar={() => setCompra(null)} onListo={listaCompra}
      yaEstan={yaEstan.flatMap(([para, c]) => (c ? [{ para, cuenta: c }] : []))} />;
  }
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
    const tieneCuentasDebajo = (hijos.get(cuenta.id)?.length ?? 0) > 0;
    const agrupadora = tieneCuentasDebajo;
    const textoMovimientos = puedeMayor
      ? (agrupadora
          ? 'El Libro mayor de esta cuenta incluye los movimientos de las cuentas de abajo.'
          : 'Los movimientos de esta cuenta están en el Libro mayor.')
      : (enGrupo && !tieneCuentasDebajo
          ? 'Todavía no tiene cuentas.'
          : 'Esta cuenta agrupa otras cuentas. Sus movimientos se consultan en cada cuenta de abajo.');
    const mayor = `/mayor?${new URLSearchParams({ libro: libroId, cuenta: cuenta.id }).toString()}`;
    const paga = pagaDe(cuenta);
    const par = parDe(cuenta);
    const puedeClasificar = !!mercaderias && !!paga && cuenta.imputable && cuenta.activa && !par;
    // Lo que el plan base trae sin clasificar no es algo que se pague, salvo los gastos extraordinarios.
    const noSePaga = cuenta.es_base && !cuenta.tipo_gasto && cuenta.renglon_resultado !== 'gastos_extraordinarios';
    const puedePasar = puedeClasificar && cuenta.tipo_gasto === 'mercaderia' && cuenta.padre_id === rubroCostos?.id && (cuenta.moneda ?? 'ARS') === 'ARS';
    return (
      <div className="plan-pagina">
        <button type="button" className="plan-volver" onClick={volver}>← Volver al plan de cuentas</button>
        <p className="plan-aviso" role="status">{mensaje}</p>
        {soloLectura && (
          <p className="aviso" role="note"><strong>Solo lectura.</strong> Podés ver esta cuenta y sus movimientos. Para renombrarla, desactivarla, reactivarla o crear cuentas, necesitás ser la persona dueña del libro.</p>
        )}
        <header className="plan-detalle-cab">
          <div>
            <p className="etiqueta">/ Configuración · Plan de cuentas :</p>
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
          {!soloLectura && (
            <div className="plan-acciones">
              {!cuenta.es_minima && cuenta.proteccion !== 'minima' && (
                <button type="button" id="plan-renombrar" className="boton boton--secundario boton--chico"
                  onClick={() => abrirAccion({ tipo: 'renombrar', cuentaId: cuenta.id }, 'plan-renombrar')}>Renombrar</button>
              )}
              {cuenta.activa && !cuenta.proteccion && (
                <button type="button" id="plan-desactivar" className="boton boton--secundario boton--chico plan-boton-peligro"
                  onClick={() => {
                    const motivo = motivoBloqueo(cuenta);
                    abrirAccion(motivo ? { tipo: 'bloqueo-desactivar', cuentaId: cuenta.id, motivo } : { tipo: 'desactivar', cuentaId: cuenta.id }, 'plan-desactivar');
                  }}>Desactivar cuenta</button>
              )}
              {!cuenta.activa && (
                <button type="button" id="plan-reactivar" className="boton boton--tinta boton--chico"
                  onClick={() => {
                    const motivo = padre && !padre.activa
                      ? `El rubro de arriba (${padre.codigo} ${padre.nombre}) está inactivo. Primero reactivá ese rubro y después esta cuenta.` : null;
                    abrirAccion(motivo ? { tipo: 'bloqueo-reactivar', cuentaId: cuenta.id, motivo } : { tipo: 'reactivar', cuentaId: cuenta.id }, 'plan-reactivar');
                  }}>Reactivar cuenta</button>
              )}
              {cuenta.admite_alta_libre && (
                <button type="button" id="plan-agregar" className="boton boton--tinta boton--chico"
                  onClick={() => abrirAccion({ tipo: 'agregar', padreId: cuenta.id }, 'plan-agregar')}>Agregar una cuenta</button>
              )}
              {!cuenta.admite_alta_libre && cuenta.admite_alta_por_tipo && (
                <Link id="plan-alta-tipo" className="boton boton--secundario boton--chico"
                  href={`/configuracion/cuentas/nueva?libro=${libroId}`}>Nueva cuenta por tipo</Link>
              )}
              {puedePasar && (
                <button type="button" id="plan-pasar" className="boton boton--tinta boton--chico"
                  onClick={() => abrirCompra({ tipo: 'pasar', cuenta }, 'plan-pasar')}>Empezar a llevar stock</button>
              )}
              {puedeClasificar && !puedePasar && !noSePaga && (!cuenta.es_base || !cuenta.tipo_gasto) && (
                <button type="button" id="plan-clasificar" className="boton boton--secundario boton--chico"
                  onClick={() => abrirCompra({ tipo: 'clasificar', cuenta }, 'plan-clasificar')}>Elegir qué se paga</button>
              )}
            </div>
          )}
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
            {paga && <div><dt>Qué se paga</dt><dd>{paga}{noSePaga && <p className="ayuda">No es algo que se paga: no hace falta clasificarla.</p>}</dd></div>}
            {(paga || par) && <div><dt>Lleva stock</dt><dd>{par ? 'Sí' : 'No'}</dd></div>}
            {par && <div><dt>Trabaja junto con</dt><dd>{par.codigo} {par.nombre}</dd></div>}
            {par && !cuenta.cuenta_stock_id && cuenta.saldo_centavos && (
              <div><dt>Saldo de hoy</dt><dd className="monto">{formatearCentavos(cuenta.saldo_centavos)}</dd></div>
            )}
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
          {par && <Link className="boton boton--secundario boton--chico" href={`/cierre/stock?${new URLSearchParams({ libro: libroId })}`}>Ver stock de fin de mes</Link>}
        </section>
        {dialogoEl}
      </div>
    );
  }

  return (
    <div className="plan-pagina">
      <header className="plan-cabecera">
        <div>
          <p className="etiqueta">/ Configuración · Plan de cuentas :</p>
          <h1 className="titulo">Plan de cuentas</h1>
          <p className="bajada">Todas las cuentas del libro, ordenadas por rubro. En las de egresos ves qué se paga con cada una.</p>
        </div>
        {!soloLectura && (
          <div className="plan-cabecera-acciones">
            {mercaderias && (
              <button type="button" id="plan-compras" className="boton boton--tinta"
                onClick={() => abrirCompra({ tipo: 'crear' }, 'plan-compras')}>Agregar cuenta de compras o gastos</button>
            )}
            <Link className="boton boton--secundario" href={`/configuracion/cuentas/nueva?libro=${libroId}`}>
              Nueva cuenta por tipo
            </Link>
          </div>
        )}
      </header>
      {soloLectura && (
        <p className="aviso" role="note"><strong>Solo lectura.</strong> Podés ver las cuentas y qué se paga con cada una. Para crearlas, clasificarlas, renombrarlas o desactivarlas necesitás ser la persona dueña del libro.</p>
      )}
      {creadas.length > 0 && (
        <p className="aviso" role="status" id="plan-creadas" tabIndex={-1}>
          <strong>{creadas.length > 1 ? 'Se crearon' : 'Se creó'} {creadas.map((c) => `${c.codigo} ${c.nombre}`).join(' y ')}.</strong>{' '}
          {creadas.length > 1 ? 'Las compras cargalas en la primera.' : 'Ya la podés elegir al cargar un pago.'}
        </p>
      )}
      {avisoPesos && cuentaPesos && (
        <div className="aviso plan-aviso-pesos" role="note" aria-label="Aviso de efectivo en otras monedas">
          <p><strong>{textoQuedoEnPesos(cuentaPesos.nombre, avisoPesos.motivos)}</strong> Para tus dólares, creá la cuenta <strong>&quot;Efectivo en dólares&quot;</strong>.</p>
          <p className="ayuda">Lo ya cargado no cambia.</p>
          {!soloLectura && padrePesos?.admite_alta_libre && (
            <div className="acciones">
              <button type="button" className="boton boton--fuego boton--chico" disabled={creandoDolares} onClick={crearCuentaDolares}>
                {creandoDolares ? 'Creando cuenta…' : 'Crear cuenta en dólares'}
              </button>
            </div>
          )}
        </div>
      )}
      <section className="plan-herramientas" aria-label="Buscar y filtrar cuentas">
        <div className="plan-busqueda">
          <label htmlFor="plan-buscar">Buscar</label>
          <input id="plan-buscar" type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Nombre, código o qué se paga" autoComplete="off" />
        </div>
        <label className="casilla plan-filtro" htmlFor="plan-inactivas">
          <input id="plan-inactivas" type="checkbox" checked={verInactivas}
            onChange={(e) => setVerInactivas(e.target.checked)} />
          <span>Ver desactivadas</span>
        </label>
      </section>
      <div className="plan-resumen-fila">
        <div className="plan-resumen-bloque">
          <p className="plan-resumen" role="status">{resumen}{mensaje ? ` ${mensaje}` : ''}</p>
          <p className="plan-pista" hidden={inactivasOcultas === 0}>
            <span>
              {inactivasOcultas === 1
                ? <>Queda <strong>1</strong> cuenta desactivada oculta: marcá «Ver desactivadas» para verla.</>
                : <>Quedan <strong>{inactivasOcultas}</strong> cuentas desactivadas ocultas: marcá «Ver desactivadas» para verlas.</>}
            </span>
          </p>
        </div>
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
      {dialogoEl}
    </div>
  );
}
