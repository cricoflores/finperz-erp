'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

import { formatearCentavos } from '../../formato-dinero';
import { seccionesPersonalizarMenu, type DefinicionItemOcultable } from '../../menu-catalogo';
import { guardarMenuPersonalizado } from './acciones';
import './estilos-personalizar-menu.css';

export type UsoItemMenuVista = {
  saldo_centavos: string;
  cantidad_movimientos: number;
  tiene_datos: boolean;
};

type Unidad = { singular: string; plural: string; femenino?: boolean };

function unidadDe(clave: string): Unidad {
  if (clave === 'arqueo') return { singular: 'arqueo', plural: 'arqueos' };
  if (clave === 'fudo' || clave === 'importar-planilla') return { singular: 'propuesta', plural: 'propuestas', femenino: true };
  if (clave === 'diario' || clave === 'mayor' || clave === 'resultado' || clave === 'plan-cuentas') return { singular: 'asiento', plural: 'asientos' };
  return { singular: 'movimiento', plural: 'movimientos' };
}

function textoMovimientos(clave: string, cantidad: number) {
  const unidad = unidadDe(clave);
  return cantidad === 1 ? `1 ${unidad.singular}` : `${cantidad} ${unidad.plural}`;
}

function textoRegistrados(clave: string, cantidad: number) {
  const unidad = unidadDe(clave);
  const participio = unidad.femenino
    ? (cantidad === 1 ? 'registrada' : 'registradas')
    : (cantidad === 1 ? 'registrado' : 'registrados');
  return `${textoMovimientos(clave, cantidad)} ${participio}.`;
}

function destaparElemento(elemento: Element) {
  const franja = document.querySelector<HTMLElement>('.personalizar-menu > .error');
  if (!franja) return;
  const cajaFranja = franja.getBoundingClientRect();
  const caja = elemento.getBoundingClientRect();
  const margen = 8;
  if (caja.top < cajaFranja.bottom + margen) {
    window.scrollBy(0, caja.top - cajaFranja.bottom - margen);
  }
}

export function VistaPersonalizarMenu({
  libroId,
  negocio,
  moneda,
  itemsOcultos,
  usoPorItem,
}: {
  libroId: string;
  negocio: string;
  moneda: 'ARS' | 'USD';
  itemsOcultos: string[];
  usoPorItem: Record<string, UsoItemMenuVista>;
}) {
  const router = useRouter();
  const secciones = seccionesPersonalizarMenu();
  const [ocultos, setOcultos] = useState(itemsOcultos);
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorAviso, setErrorAviso] = useState<string | null>(null);
  const [guardando, startTransition] = useTransition();
  const [pendiente, setPendiente] = useState<DefinicionItemOcultable | null>(null);
  const [focoId, setFocoId] = useState<string | null>(null);
  const guardandoRef = useRef(false);
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const disparadorRef = useRef<HTMLButtonElement | null>(null);
  const contenidoRef = useRef<HTMLDivElement>(null);
  const firmaServidor = itemsOcultos.join('\u0000');
  const firmaServidorRef = useRef(firmaServidor);
  const itemsServidorRef = useRef(itemsOcultos);

  useEffect(() => {
    if (firmaServidor === firmaServidorRef.current) return;
    firmaServidorRef.current = firmaServidor;
    itemsServidorRef.current = itemsOcultos;
    if (!guardandoRef.current) setOcultos(itemsOcultos);
  }, [firmaServidor, itemsOcultos]);

  useEffect(() => {
    if (!pendiente) return;
    const dialogo = dialogoRef.current;
    if (dialogo && !dialogo.open) dialogo.showModal();
    dialogo?.querySelector<HTMLButtonElement>('[data-dejar-visible]')?.focus();
  }, [pendiente]);

  useEffect(() => {
    if (!focoId) return;
    let cancelado = false;
    let cuadro = 0;
    const intentar = () => {
      if (cancelado) return;
      const elemento = focoId === '__contenido'
        ? contenidoRef.current
        : focoId === '__mostrar-todo'
          ? document.querySelector<HTMLButtonElement>('[data-mostrar-todo]')
          : document.querySelector<HTMLButtonElement>(`[data-item="${focoId}"]`);
      if (!elemento || (elemento instanceof HTMLButtonElement && elemento.disabled)) {
        cuadro = requestAnimationFrame(intentar);
        return;
      }
      elemento.focus();
      destaparElemento(elemento);
      setFocoId(null);
    };
    cuadro = requestAnimationFrame(intentar);
    return () => {
      cancelado = true;
      cancelAnimationFrame(cuadro);
    };
  }, [focoId, ocultos]);

  useEffect(() => {
    if (!error) return;
    const alEnfocar = (evento: FocusEvent) => {
      const objetivo = evento.target;
      if (
        objetivo instanceof HTMLElement
        && objetivo.matches('button, a')
        && objetivo.closest('.personalizar-menu')
        && !objetivo.closest('dialog')
      ) {
        destaparElemento(objetivo);
      }
    };
    document.addEventListener('focusin', alEnfocar);
    return () => document.removeEventListener('focusin', alEnfocar);
  }, [error]);

  useEffect(() => {
    if (!errorAviso || !pendiente) return;
    let cancelado = false;
    let cuadro = 0;
    const intentar = () => {
      if (cancelado) return;
      const boton = dialogoRef.current?.querySelector<HTMLButtonElement>('[data-dejar-visible]');
      if (!boton || boton.disabled) {
        cuadro = requestAnimationFrame(intentar);
        return;
      }
      boton.focus();
    };
    cuadro = requestAnimationFrame(intentar);
    return () => {
      cancelado = true;
      cancelAnimationFrame(cuadro);
    };
  }, [errorAviso, pendiente]);

  const guardar = (
    nuevos: string[],
    nota: string,
    foco: string,
    opciones: { enAviso?: boolean; focoError?: string; alExito?: () => void } = {},
  ) => {
    if (guardandoRef.current) return;
    guardandoRef.current = true;
    const { enAviso = false, focoError = foco, alExito } = opciones;
    setError(null);
    setErrorAviso(null);
    setMensaje('');
    startTransition(async () => {
      let ok = false;
      try {
        const res = await guardarMenuPersonalizado(libroId, [...new Set(nuevos)]);
        if (!res.ok) {
          if (enAviso) setErrorAviso(res.error);
          else {
            setError(res.error);
            setFocoId(focoError);
          }
          return;
        }
        ok = true;
        itemsServidorRef.current = res.itemsOcultos;
        setOcultos(res.itemsOcultos);
        setMensaje(nota);
        setFocoId(foco);
        alExito?.();
        router.refresh();
      } catch {
        const texto = 'No pudimos guardar el menú. Probá de nuevo.';
        if (enAviso) setErrorAviso(texto);
        else {
          setError(texto);
          setFocoId(focoError);
        }
      } finally {
        guardandoRef.current = false;
        if (!ok) setOcultos(itemsServidorRef.current);
      }
    });
  };

  const cerrarDialogo = () => {
    if (guardandoRef.current) return;
    const clave = pendiente?.clave;
    if (dialogoRef.current?.open) dialogoRef.current.close();
    setPendiente(null);
    setError(null);
    setErrorAviso(null);
    if (clave) setFocoId(clave);
    else requestAnimationFrame(() => disparadorRef.current?.focus());
  };

  const ocultar = (item: DefinicionItemOcultable) => {
    if (guardandoRef.current || ocultos.includes(item.clave)) return;
    setError(null);
    setErrorAviso(null);
    const uso = usoPorItem[item.clave];
    if (!uso || !uso.tiene_datos) {
      guardar([...ocultos, item.clave], `${item.etiqueta}: oculto en el menú. No se borró nada.`, item.clave);
      return;
    }
    disparadorRef.current = document.querySelector<HTMLButtonElement>(`[data-item="${item.clave}"]`);
    setPendiente(item);
  };

  const ocultarIgual = () => {
    if (!pendiente || guardandoRef.current || ocultos.includes(pendiente.clave)) return;
    const item = pendiente;
    dialogoRef.current?.focus();
    guardar([...ocultos, item.clave], `${item.etiqueta}: oculto en el menú. No se borró nada.`, item.clave, {
      enAviso: true,
      alExito: () => {
        if (dialogoRef.current?.open) dialogoRef.current.close();
        setPendiente(null);
        setErrorAviso(null);
      },
    });
  };

  const mostrar = (item: DefinicionItemOcultable) => {
    if (guardandoRef.current || !ocultos.includes(item.clave)) return;
    guardar(ocultos.filter((clave) => clave !== item.clave), `${item.etiqueta}: de vuelta en el menú.`, item.clave);
  };

  const mostrarTodo = () => {
    if (guardandoRef.current || ocultos.length === 0) return;
    guardar([], 'Todo el menú está a la vista.', '__contenido', { focoError: '__mostrar-todo' });
  };

  const usoPendiente = pendiente ? usoPorItem[pendiente.clave] : null;
  const saldoPendiente = usoPendiente ? BigInt(usoPendiente.saldo_centavos) : 0n;
  const tieneSaldo = saldoPendiente !== 0n;
  const movimientos = usoPendiente?.cantidad_movimientos ?? 0;
  const cantidad = pendiente ? textoMovimientos(pendiente.clave, movimientos) : '';
  const registrados = pendiente ? textoRegistrados(pendiente.clave, movimientos) : '';
  const esPasivo = saldoPendiente < 0n;

  return (
    <div className="personalizar-menu" ref={contenidoRef} tabIndex={-1}>
      <header className="personalizar-menu-encabezado">
        <p className="etiqueta">/ Configuración · {negocio} :</p>
        <h1 className="titulo">Personalizar menú</h1>
      </header>
      <p className="bajada">
        Ocultá lo que {negocio} no usa. Ocultar no borra datos: solo deja de verse en el menú, y lo volvés a
        mostrar desde acá. Inicio, Bandeja, Cierre del mes y Configuración quedan siempre a la vista.
      </p>
      <div className="personalizar-menu-barra">
        <p className="resultado" role="status">{mensaje}</p>
        {ocultos.length > 0 && (
          <button type="button" className="boton boton--secundario boton--chico" data-mostrar-todo disabled={guardando} onClick={mostrarTodo}>
            Mostrar todo
          </button>
        )}
      </div>
      {error && !pendiente && <p className="error" role="alert">{error}</p>}

      {secciones.map(({ seccion, filas }) => (
        <section key={seccion.id} className="tarjeta" aria-labelledby={seccion.titulo ? `personalizar-${seccion.id}` : undefined}>
          {seccion.titulo && <h2 id={`personalizar-${seccion.id}`}>{seccion.titulo}</h2>}
          <ul className="lista-menu">
            {filas.map(({ item, grupo }) => {
              const oculto = ocultos.includes(item.clave);
              const uso = usoPorItem[item.clave];
              const conSaldo = uso ? BigInt(uso.saldo_centavos) !== 0n : false;
              const conMovimientos = (uso?.cantidad_movimientos ?? 0) > 0;
              const datos = [
                grupo ?? '',
                conSaldo ? 'Tiene saldo' : conMovimientos ? 'Tiene movimientos' : '',
                item.proximo ? 'Próximo' : '',
              ].filter(Boolean);
              const detalle = oculto ? ['Oculto', ...datos].join(' · ') : datos.join(' · ');
              return (
                <li key={item.clave} data-oculto={oculto ? 'si' : 'no'}>
                  <span className="que">
                    <span>{item.etiqueta}</span>
                    {detalle && <small>{detalle}</small>}
                  </span>
                  <button
                    type="button"
                    className={`boton boton--chico ${oculto ? 'boton--tinta' : 'boton--secundario'}`}
                    data-item={item.clave}
                    aria-label={`${oculto ? 'Mostrar' : 'Ocultar'} ${item.etiqueta}`}
                    disabled={guardando}
                    onClick={() => (oculto ? mostrar(item) : ocultar(item))}
                  >
                    {oculto ? 'Mostrar' : 'Ocultar'}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {pendiente && (
        <dialog
          ref={dialogoRef}
          className="aviso-saldo"
          tabIndex={-1}
          aria-busy={guardando}
          aria-labelledby="aviso-titulo"
          aria-describedby="aviso-dato aviso-texto"
          onCancel={(evento) => {
            evento.preventDefault();
            cerrarDialogo();
          }}
          onClick={(evento) => {
            if (evento.target === dialogoRef.current) cerrarDialogo();
          }}
        >
          <p className="etiqueta">/ Antes de ocultar :</p>
          <h2 id="aviso-titulo">
            {pendiente.etiqueta} {tieneSaldo ? 'tiene saldo' : 'tiene movimientos'}
          </h2>
          {tieneSaldo && (
            <p className="dato">{formatearCentavos(esPasivo ? -saldoPendiente : saldoPendiente, { moneda })}</p>
          )}
          <p className="ayuda" id="aviso-dato">
            {tieneSaldo
              ? `${esPasivo ? 'Saldo actual a pagar' : 'Saldo actual'}${movimientos > 0 ? ` · ${cantidad}` : ''}.`
              : registrados}
          </p>
          <p className="ayuda" id="aviso-texto">
            Si lo ocultás no se borra nada: sigue contando en las cuentas, en el resultado y en el cierre. Solo deja
            de verse en el menú, y podés volver a mostrarlo cuando quieras.
          </p>
          {errorAviso && <p className="error" role="alert">{errorAviso}</p>}
          <div className="acciones">
            <button type="button" className="boton boton--secundario" data-dejar-visible disabled={guardando} onClick={cerrarDialogo}>
              Dejarlo visible
            </button>
            <button type="button" className="boton boton--tinta" disabled={guardando} onClick={ocultarIgual}>
              Ocultar igual
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
