'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';

export type EmpresaVisible = {
  libroId: string;
  sujetoId: string;
  negocio: string;
  tipoNegocio: string | null;
  esDueno: boolean;
};

const RUBROS: Record<string, string> = {
  gastronomia: 'Gastronomía',
  comercio: 'Comercio',
  servicios: 'Servicios',
  otro: 'Otro',
};

function rubroLegible(tipo: string | null) {
  return (tipo && RUBROS[tipo]) || 'Empresa';
}

function inicialesDe(nombre: string) {
  const palabras = nombre.trim().split(/\s+/).filter(Boolean);
  if (!palabras.length) return '??';
  if (palabras.length === 1) return palabras[0].slice(0, 2).toUpperCase();
  return `${palabras[0][0]}${palabras[1][0]}`.toUpperCase();
}

function tonoDe(nombre: string) {
  let suma = 0;
  for (const caracter of nombre) suma = (suma * 31 + (caracter.codePointAt(0) ?? 0)) % 5;
  return suma;
}

function Distintivo({ empresa }: { empresa: EmpresaVisible }) {
  return (
    <span className={`empresa-distintivo distintivo-tono-${tonoDe(empresa.negocio)}`} aria-hidden="true">
      {inicialesDe(empresa.negocio)}
    </span>
  );
}

function hrefParaEmpresa(ruta: string, consulta: string, empresa: EmpresaVisible) {
  if (ruta === '/') return `/?sujeto=${encodeURIComponent(empresa.sujetoId)}`;
  if (ruta === '/configuracion/cuentas/nueva' && !empresa.esDueno) {
    return `/?sujeto=${encodeURIComponent(empresa.sujetoId)}`;
  }
  const parametros = new URLSearchParams(consulta);
  parametros.delete('sujeto');
  parametros.set('libro', empresa.libroId);
  const query = parametros.toString();
  return `${ruta}${query ? `?${query}` : ''}`;
}

export function SelectorEmpresas({
  empresas,
  activaId,
  children,
}: {
  empresas: EmpresaVisible[];
  activaId: string;
  children?: ReactNode;
}) {
  const ruta = usePathname() ?? '/';
  const consulta = useSearchParams()?.toString() ?? '';
  const [abierto, setAbierto] = useState(false);
  const idLista = useId();
  const contenedor = useRef<HTMLDivElement>(null);
  const disparador = useRef<HTMLButtonElement>(null);
  const opciones = useRef<(HTMLAnchorElement | null)[]>([]);
  const enfocarAlAbrir = useRef(false);
  const activa = empresas.find((empresa) => empresa.libroId === activaId) ?? empresas[0];

  useEffect(() => {
    setAbierto(false);
  }, [ruta, consulta]);

  useEffect(() => {
    if (!abierto) return;
    const alSenalar = (evento: PointerEvent) => {
      if (!contenedor.current?.contains(evento.target as Node)) setAbierto(false);
    };
    document.addEventListener('pointerdown', alSenalar);
    return () => document.removeEventListener('pointerdown', alSenalar);
  }, [abierto]);

  useEffect(() => {
    if (!abierto || !enfocarAlAbrir.current) return;
    enfocarAlAbrir.current = false;
    const indice = Math.max(0, empresas.findIndex((empresa) => empresa.libroId === activaId));
    opciones.current[indice]?.focus();
  }, [abierto, empresas, activaId]);

  if (!activa) return <>{children}</>;

  const enfocarActiva = () => {
    const indice = Math.max(0, empresas.findIndex((empresa) => empresa.libroId === activaId));
    opciones.current[indice]?.focus();
  };

  const abrirConFoco = () => {
    enfocarAlAbrir.current = true;
    setAbierto(true);
  };

  const alPresionarDisparador = (evento: KeyboardEvent<HTMLButtonElement>) => {
    if (evento.key === 'ArrowDown') {
      evento.preventDefault();
      if (abierto) enfocarActiva();
      else abrirConFoco();
    } else if (evento.key === 'Escape' && abierto) {
      evento.preventDefault();
      evento.stopPropagation();
      evento.nativeEvent.stopImmediatePropagation();
      setAbierto(false);
      disparador.current?.focus();
    }
  };

  const alPresionarLista = (evento: KeyboardEvent<HTMLDivElement>) => {
    const items = opciones.current.filter((opcion): opcion is HTMLAnchorElement => Boolean(opcion));
    if (!items.length) return;
    const actual = items.indexOf(document.activeElement as HTMLAnchorElement);
    if (evento.key === 'Escape') {
      evento.preventDefault();
      evento.stopPropagation();
      evento.nativeEvent.stopImmediatePropagation();
      setAbierto(false);
      disparador.current?.focus();
    } else if (evento.key === 'ArrowDown') {
      evento.preventDefault();
      items[actual < 0 ? 0 : (actual + 1) % items.length].focus();
    } else if (evento.key === 'ArrowUp') {
      evento.preventDefault();
      items[actual < 0 ? items.length - 1 : (actual - 1 + items.length) % items.length].focus();
    } else if (evento.key === 'Home') {
      evento.preventDefault();
      items[0].focus();
    } else if (evento.key === 'End') {
      evento.preventDefault();
      items[items.length - 1].focus();
    }
  };

  const alSalirFoco = (evento: FocusEvent<HTMLDivElement>) => {
    if (!contenedor.current?.contains(evento.relatedTarget as Node | null)) setAbierto(false);
  };

  return (
    <>
      <nav className="rail-empresas" aria-label="Empresas">
        <ul className="rail-lista">
          {empresas.map((empresa) => {
            const esActiva = empresa.libroId === activaId;
            return (
              <li key={empresa.libroId}>
                <Link
                  href={hrefParaEmpresa(ruta, consulta, empresa)}
                  className="rail-empresa"
                  aria-label={empresa.negocio}
                  title={empresa.negocio}
                  aria-current={esActiva ? 'true' : undefined}
                  onClick={() => setAbierto(false)}
                >
                  <Distintivo empresa={empresa} />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="columna-menu">
        <div className="selector-empresa" ref={contenedor} onBlur={alSalirFoco}>
          <button
            ref={disparador}
            type="button"
            className="selector-actual"
            aria-expanded={abierto}
            aria-controls={idLista}
            aria-label={`${activa.negocio}, empresa activa`}
            title={activa.negocio}
            onClick={() => {
              if (abierto) setAbierto(false);
              else abrirConFoco();
            }}
            onKeyDown={alPresionarDisparador}
          >
            <Distintivo empresa={activa} />
            <span className="selector-texto">
              <strong>{activa.negocio}</strong>
              <small>Empresa activa</small>
            </span>
            <svg className="selector-chevron" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m7 10 5 5 5-5" />
            </svg>
          </button>

          {abierto && (
            <div id={idLista} className="selector-panel" onKeyDown={alPresionarLista}>
              <p className="selector-lista-titulo">Tus empresas</p>
              <ul className="selector-lista">
                {empresas.map((empresa, indice) => {
                  const esActiva = empresa.libroId === activaId;
                  const rubro = rubroLegible(empresa.tipoNegocio);
                  return (
                    <li key={empresa.libroId}>
                      <Link
                        ref={(elemento) => { opciones.current[indice] = elemento; }}
                        href={hrefParaEmpresa(ruta, consulta, empresa)}
                        className="selector-opcion"
                        aria-label={`${empresa.negocio}, ${rubro}${esActiva ? ', empresa activa' : ''}`}
                        title={empresa.negocio}
                        aria-current={esActiva ? 'true' : undefined}
                        onClick={() => setAbierto(false)}
                      >
                        <Distintivo empresa={empresa} />
                        <span className="selector-opcion-texto">
                          <strong>{empresa.negocio}</strong>
                          <small>{rubro}</small>
                        </span>
                        {esActiva && (
                          <svg className="selector-check" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="m5 12.5 4.2 4.2L19 6.8" />
                          </svg>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
        {children}
      </div>
    </>
  );
}
