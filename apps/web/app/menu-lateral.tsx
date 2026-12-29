'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

import {
  esClaveMenuOcultable, esGrupoMenu, SECCIONES_MENU,
  type DefinicionGrupoMenu, type DefinicionItemMenu, type DefinicionNodoMenu,
} from './menu-catalogo';
import { VersionYCambios } from './panel-cambios';

type DestinoProximo = {
  clave: string;
  etiqueta: string;
  icono?: ReactNode;
};

function IconoInicio() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function IconoBandeja() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 5.5h16v13H4z" />
      <path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20" />
    </svg>
  );
}

function IconoResumen() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="4.5" width="16" height="15" rx="2" />
      <path d="M8 9h8M8 12.5h8M8 16h5" />
    </svg>
  );
}

function IconoTenencias() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4 3.5 8.5 12 13l8.5-4.5z" />
      <path d="m3.5 12.5 8.5 4.5 8.5-4.5M3.5 16.5 12 21l8.5-4.5" />
    </svg>
  );
}

function IconoCompras() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7.5h16M4 7.5l2 12h12l2-12M9 11v4M15 11v4M8 7.5 9.5 4h5L16 7.5" />
    </svg>
  );
}

function IconoClientes() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="9" cy="8" r="3.2" />
      <circle cx="16.5" cy="9" r="2.5" />
      <path d="M3.5 19.5c.4-3.4 2.6-5.2 5.5-5.2s5.1 1.8 5.5 5.2M15.5 14.4c2.4.2 4.2 1.9 4.6 4.6" />
    </svg>
  );
}

function IconoProveedores() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9.5 5.2 5h13.6L20 9.5M4 9.5h16V19H4zM9.5 19v-5h5v5" />
    </svg>
  );
}

function IconoVentas() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 4.5h12v15l-3-2-3 2-3-2-3 2z" />
      <path d="M9 9h6M9 12.5h6" />
    </svg>
  );
}

function IconoProductos() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8 12 4l8 4v8.5L12 20.5l-8-4z" />
      <path d="m4 8 8 4 8-4M12 12v8.5" />
    </svg>
  );
}

function IconoInteligencia() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M11 5.5 12.8 10.7 18 12.5 12.8 14.3 11 19.5 9.2 14.3 4 12.5 9.2 10.7zM18.5 4v4M16.5 6h4" />
    </svg>
  );
}

function IconoAgentes() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4.5" y="8" width="15" height="11" rx="2" />
      <path d="M12 8V4.5M9 12.5v1.5M15 12.5v1.5M2.5 12v3M21.5 12v3" />
    </svg>
  );
}

function IconoVarios() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="6" cy="12" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="18" cy="12" r="1.4" />
    </svg>
  );
}

function IconoBanco() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3.5 9.5h17M5 9.5 12 5l7 4.5M6.5 9.5v7M10 9.5v7M14 9.5v7M17.5 9.5v7M4.5 19h15" />
    </svg>
  );
}

function IconoMovimientos() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8h14M15 5l3 3-3 3M20 16H6M9 13l-3 3 3 3" />
    </svg>
  );
}

function IconoMayor() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 4.5h11a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2z" />
      <path d="M5 16.5h13M9 8.5h6M9 12h4" />
    </svg>
  );
}

function IconoResultado() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 19.5h16" />
      <path d="M7 16v-5M12 16V7M17 16v-8" />
    </svg>
  );
}

function IconoPlanCuentas() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 6.5h16M8 12h12M12 17.5h8" />
      <path d="M4.7 12h.6M8.7 17.5h.6" />
    </svg>
  );
}

function IconoImportarFudo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 15V4M8.5 7.5 12 4l3.5 3.5" />
      <path d="M5 14v4.5h14V14" />
    </svg>
  );
}

function IconoCierre() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4M16 3v4M4 10h16M9 14.5l2 2 4-4" />
    </svg>
  );
}

function IconoArqueo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="6" width="17" height="12" rx="2" />
      <path d="M3.5 10h17M7 14.5h4" />
      <circle cx="16" cy="14.3" r="1.2" />
    </svg>
  );
}

function IconoMediosPago() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path d="M3.5 10h17M7 14.5h4" />
    </svg>
  );
}

function IconoPropinas() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.2v9.6M14.5 9.4c-.8-.8-4.7-1.1-4.7 1 0 2.2 4.8 1 4.8 3.1 0 2.1-4.1 1.9-4.9.8" />
    </svg>
  );
}

function IconoNuevaCuenta() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

function IconoMenu() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    </svg>
  );
}

function IconoSucursales() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10v9.5h16V10M3 10l2-5.5h14L21 10z" />
      <path d="M9.5 19.5V14h5v5.5" />
    </svg>
  );
}

function IconoAjustar() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9" />
      <circle cx="15" cy="7.5" r="2" />
      <circle cx="9" cy="16.5" r="2" />
    </svg>
  );
}

function IconoCalendario() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M8 3v4M16 3v4M4 10h16M9 14.5l2 2 4-4" />
    </svg>
  );
}

const ICONOS: Record<string, ReactNode> = {
  inicio: <IconoInicio />,
  bandeja: <IconoBandeja />,
  resumen: <IconoResumen />,
  tenencias: <IconoTenencias />,
  clientes: <IconoClientes />,
  proveedores: <IconoProveedores />,
  compras: <IconoCompras />,
  ventas: <IconoVentas />,
  productos: <IconoProductos />,
  ia: <IconoInteligencia />,
  agentes: <IconoAgentes />,
  varios: <IconoVarios />,
  banco: <IconoBanco />,
  movimientos: <IconoMovimientos />,
  mayor: <IconoMayor />,
  resultado: <IconoResultado />,
  cuentas: <IconoPlanCuentas />,
  importar: <IconoImportarFudo />,
  cierre: <IconoCierre />,
  arqueo: <IconoArqueo />,
  medios: <IconoMediosPago />,
  propinas: <IconoPropinas />,
  cuenta: <IconoNuevaCuenta />,
  sucursales: <IconoSucursales />,
  calendario: <IconoCalendario />,
  ajustar: <IconoAjustar />,
  reiniciar: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.2-5.1M7 3.5v3.8h3.8" /></svg>,
};

function iconoDe(clave?: string) {
  return clave ? ICONOS[clave] ?? null : null;
}

function MarcaProximo() {
  return (
    <>
      <span className="solo-lectura">, no disponible todavía</span>
      <span className="menu-lateral-proximo-marca" aria-hidden="true">Próximo</span>
    </>
  );
}

function ItemProximo({ destino, subitem = false }: { destino: DestinoProximo; subitem?: boolean }) {
  return (
    <span
      className={subitem ? 'menu-lateral-subitem menu-lateral-proximo' : 'menu-lateral-item menu-lateral-proximo'}
      data-proximo="true"
    >
      {destino.icono}
      <span>{destino.etiqueta}</span>
      <MarcaProximo />
    </span>
  );
}

// Arranca plegado, salvo que la pantalla actual esté adentro. Uno «Próximo» se despliega, pero no lleva a ningún lado.
function Grupo({ clave, etiqueta, icono, conActiva = false, proximo = false, children }: {
  clave: string;
  etiqueta: string;
  icono: ReactNode;
  conActiva?: boolean;
  proximo?: boolean;
  children: ReactNode;
}) {
  const [abierto, setAbierto] = useState(conActiva);
  useEffect(() => {
    if (conActiva) setAbierto(true);
  }, [conActiva]);
  return (
    <li>
      <button
        type="button"
        className={`menu-lateral-item menu-lateral-toggle${proximo ? ' menu-lateral-proximo' : ''}`}
        data-proximo={proximo || undefined}
        aria-expanded={abierto}
        aria-controls={`menu-lateral-${clave}`}
        onClick={() => setAbierto((valor) => !valor)}
      >
        {icono}
        <span>{etiqueta}</span>
        {proximo && <MarcaProximo />}
        <svg className="menu-lateral-flecha" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m7 10 5 5 5-5" />
        </svg>
      </button>
      <ul id={`menu-lateral-${clave}`} className="menu-lateral-subnivel" hidden={!abierto}>{children}</ul>
    </li>
  );
}

export function MenuLateral({
  libroId,
  sujetoId,
  pendientes,
  esDueno,
  itemsOcultos = [],
  reinicioHabilitado = false,
  mes,
}: {
  libroId: string;
  sujetoId: string;
  pendientes: number;
  esDueno: boolean;
  itemsOcultos?: string[];
  reinicioHabilitado?: boolean;
  mes?: string;
}) {
  const ruta = usePathname() ?? '';
  const [abierto, setAbierto] = useState(false);
  const ocultos: Set<string> = new Set(itemsOcultos.filter(esClaveMenuOcultable));

  useEffect(() => {
    setAbierto(false);
  }, [ruta]);

  useEffect(() => {
    if (!abierto) return;
    const alEscape = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape' && !evento.defaultPrevented && !document.querySelector('dialog[open]')) setAbierto(false);
    };
    document.addEventListener('keydown', alEscape);
    return () => document.removeEventListener('keydown', alEscape);
  }, [abierto]);

  const conQuery = (rutaBase: string, params: Record<string, string | undefined>) => {
    const busqueda = new URLSearchParams();
    for (const [clave, valor] of Object.entries(params)) {
      if (valor) busqueda.set(clave, valor);
    }
    const query = busqueda.toString();
    return query ? `${rutaBase}?${query}` : rutaBase;
  };

  const hrefDe = (item: DefinicionItemMenu) => {
    const rutaItem = item.ruta ?? '/';
    if (item.params === 'inicio') return conQuery(rutaItem, { sujeto: sujetoId, mes });
    if (item.params === 'mes') return conQuery(rutaItem, { libro: libroId, mes });
    return conQuery(rutaItem, { libro: libroId });
  };

  const activaRuta = (rutaItem: string) => {
    if (rutaItem === '/') return ruta === '/';
    if (rutaItem === '/plan-de-cuentas' && (ruta === '/configuracion/cuentas/nueva' || ruta.startsWith('/configuracion/cuentas/nueva/'))) {
      return true;
    }
    return ruta === rutaItem || ruta.startsWith(`${rutaItem}/`);
  };

  const etiquetaBandeja = pendientes === 1 ? 'Bandeja, 1 pendiente' : `Bandeja, ${pendientes} pendientes`;

  const visibleItem = (item: DefinicionItemMenu) =>
    !(item.soloDueno && !esDueno) && (item.fijo || !ocultos.has(item.clave));

  const visibleNodo = (nodo: DefinicionNodoMenu): boolean => {
    if (esGrupoMenu(nodo)) {
      if (nodo.clave) return !ocultos.has(nodo.clave);
      const hijos = nodo.hijos ?? [];
      return hijos.length === 0 || hijos.some(visibleItem);
    }
    return visibleItem(nodo);
  };

  const renderItem = (item: DefinicionItemMenu, subitem = false) => {
    if (item.proximo) {
      return (
        <ItemProximo
          destino={{ clave: item.clave, etiqueta: item.etiqueta, icono: subitem ? undefined : iconoDe(item.icono) }}
          subitem={subitem}
        />
      );
    }
    const esBandeja = item.clave === 'bandeja';
    const ocultosCount = ocultos.size;
    return (
      <Link
        className={subitem ? 'menu-lateral-subitem' : 'menu-lateral-item'}
        href={hrefDe(item)}
        aria-label={esBandeja ? etiquetaBandeja : item.ariaLabel}
        aria-current={activaRuta(item.ruta ?? '') ? 'page' : undefined}
      >
        {!subitem && iconoDe(item.icono)}
        <span>{item.etiqueta}</span>
        {esBandeja && pendientes > 0 && <span className="menu-lateral-num">{pendientes}</span>}
        {item.clave === 'personalizar-menu' && ocultosCount > 0 && (
          <span className="menu-lateral-num">{ocultosCount} {ocultosCount === 1 ? 'oculto' : 'ocultos'}</span>
        )}
      </Link>
    );
  };

  const renderGrupo = (grupo: DefinicionGrupoMenu) => {
    const hijos = grupo.hijos ?? [];
    const hijosVisibles = hijos.filter(visibleItem);
    const conActiva = hijosVisibles.some((hijo) => hijo.ruta && activaRuta(hijo.ruta));
    return (
      <Grupo
        key={grupo.id}
        clave={grupo.id}
        etiqueta={grupo.etiqueta}
        icono={iconoDe(grupo.icono)}
        conActiva={conActiva}
        proximo={grupo.proximo}
      >
        {hijos.length === 0
          ? <li className="menu-lateral-aviso">{grupo.texto}</li>
          : hijosVisibles.map((hijo) => <li key={hijo.clave}>{renderItem(hijo, true)}</li>)}
      </Grupo>
    );
  };

  return (
    <aside className="menu-lateral">
      <button
        type="button"
        className="menu-lateral-boton"
        aria-expanded={abierto}
        aria-controls="menu-lateral-negocio"
        onClick={() => setAbierto((valor) => !valor)}
      >
        <IconoMenu />
        <span>Menú</span>
      </button>
      <nav id="menu-lateral-negocio" className="menu-lateral-nav" data-abierto={abierto} aria-label="Menú del negocio">
        {SECCIONES_MENU.map((seccion) => {
          const nodosVisibles = seccion.nodos.filter((nodo) => visibleNodo(nodo) && (reinicioHabilitado || nodo.clave !== 'reiniciar-empresa'));
          if (nodosVisibles.length === 0) return null;
          return (
            <section key={seccion.id} className="menu-lateral-seccion">
              {seccion.titulo && !seccion.sinTituloMenu && (
                <div className="menu-lateral-grupo-cab">
                  <h2 className="menu-lateral-titulo">{seccion.titulo.toUpperCase()}</h2>
                  {seccion.descripcion && <p className="menu-lateral-desc">{seccion.descripcion}</p>}
                </div>
              )}
              {seccion.aviso && <p className="menu-lateral-aviso">{seccion.aviso}</p>}
              <ul className="menu-lateral-lista">
                {nodosVisibles.map((nodo) => (
                  esGrupoMenu(nodo)
                    ? renderGrupo(nodo)
                    : <li key={nodo.clave}>{renderItem(nodo)}</li>
                ))}
              </ul>
            </section>
          );
        })}
        <VersionYCambios />
      </nav>
    </aside>
  );
}
