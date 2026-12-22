'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';

import { formatearCentavos } from '../../formato-dinero';
import { seccionesPersonalizarMenu, type DefinicionItemMenu } from '../../menu-catalogo';
import { guardarMenuPersonalizado } from './acciones';
import './estilos-personalizar-menu.css';

export type UsoItemMenuVista = {
  saldo_centavos: string;
  cantidad_movimientos: number;
  tiene_datos: boolean;
};

function unidadDe(clave: string): [string, string] {
  if (clave === 'arqueo') return ['arqueo', 'arqueos'];
  if (clave === 'fudo') return ['propuesta de Fudo', 'propuestas de Fudo'];
  if (clave === 'importar-planilla') return ['propuesta de planilla', 'propuestas de planilla'];
  if (clave === 'diario' || clave === 'mayor' || clave === 'resultado') return ['asiento', 'asientos'];
  return ['movimiento', 'movimientos'];
}

function textoMovimientos(clave: string, cantidad: number) {
  const [singular, plural] = unidadDe(clave);
  return cantidad === 1 ? `1 ${singular}` : `${cantidad} ${plural}`;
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
  const [guardando, startTransition] = useTransition();
  const [pendiente, setPendiente] = useState<DefinicionItemMenu | null>(null);
  const [focoId, setFocoId] = useState<string | null>(null);
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const disparadorRef = useRef<HTMLButtonElement | null>(null);
  const contenidoRef = useRef<HTMLDivElement>(null);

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
        : document.querySelector<HTMLButtonElement>(`[data-item="${focoId}"]`);
      if (!elemento || (elemento instanceof HTMLButtonElement && elemento.disabled)) {
        cuadro = requestAnimationFrame(intentar);
        return;
      }
      elemento.focus();
      setFocoId(null);
    };
    cuadro = requestAnimationFrame(intentar);
    return () => {
      cancelado = true;
      cancelAnimationFrame(cuadro);
    };
  }, [focoId, ocultos]);

  const guardar = (nuevos: string[], nota: string, foco: string) => {
    setError(null);
    setMensaje('');
    startTransition(async () => {
      const res = await guardarMenuPersonalizado(libroId, nuevos);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOcultos(res.itemsOcultos);
      setMensaje(nota);
      setFocoId(foco);
      router.refresh();
    });
  };

  const cerrarDialogo = () => {
    const disparador = disparadorRef.current;
    if (dialogoRef.current?.open) dialogoRef.current.close();
    setPendiente(null);
    requestAnimationFrame(() => disparador?.focus());
  };

  const ocultar = (item: DefinicionItemMenu) => {
    const uso = usoPorItem[item.clave];
    if (!uso || !uso.tiene_datos) {
      guardar([...ocultos, item.clave], `${item.etiqueta}: oculto en el menú. No se borró nada.`, item.clave);
      return;
    }
    disparadorRef.current = document.querySelector<HTMLButtonElement>(`[data-item="${item.clave}"]`);
    setPendiente(item);
  };

  const ocultarIgual = () => {
    if (!pendiente) return;
    const item = pendiente;
    if (dialogoRef.current?.open) dialogoRef.current.close();
    setPendiente(null);
    guardar([...ocultos, item.clave], `${item.etiqueta}: oculto en el menú. No se borró nada.`, item.clave);
  };

  const mostrar = (item: DefinicionItemMenu) => {
    guardar(ocultos.filter((clave) => clave !== item.clave), `${item.etiqueta}: de vuelta en el menú.`, item.clave);
  };

  const mostrarTodo = () => {
    guardar([], 'Todo el menú está a la vista.', '__contenido');
  };

  const usoPendiente = pendiente ? usoPorItem[pendiente.clave] : null;
  const saldoPendiente = usoPendiente ? BigInt(usoPendiente.saldo_centavos) : 0n;
  const tieneSaldo = saldoPendiente !== 0n;
  const movimientos = usoPendiente?.cantidad_movimientos ?? 0;
  const cantidad = pendiente ? textoMovimientos(pendiente.clave, movimientos) : '';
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
          <button type="button" className="boton boton--secundario boton--chico" disabled={guardando} onClick={mostrarTodo}>
            Mostrar todo
          </button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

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
              ? `${esPasivo ? 'Saldo a pagar' : 'Saldo'} en la moneda base del libro${movimientos > 0 ? ` · ${cantidad}` : ''}.`
              : `${cantidad} ${movimientos === 1 ? 'registrado' : 'registrados'}.`}
          </p>
          <p className="ayuda" id="aviso-texto">
            Si lo ocultás no se borra nada: sigue contando en el libro, en el resultado y en el cierre. Solo deja
            de verse en el menú, y podés volver a mostrarlo cuando quieras.
          </p>
          <div className="acciones">
            <button type="button" className="boton boton--secundario" data-dejar-visible onClick={cerrarDialogo}>
              Dejarlo visible
            </button>
            <button type="button" className="boton boton--tinta" onClick={ocultarIgual}>
              Ocultar igual
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
