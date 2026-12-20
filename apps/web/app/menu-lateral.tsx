'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

type Destino = {
  clave: string;
  href: string;
  etiqueta: string;
  icono: ReactNode;
  ariaLabel?: string;
  numero?: number;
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

export function MenuLateral({
  libroId,
  sujetoId,
  pendientes,
  esDueno,
  mes,
}: {
  libroId: string;
  sujetoId: string;
  pendientes: number;
  esDueno: boolean;
  mes?: string;
}) {
  const ruta = usePathname() ?? '';
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    setAbierto(false);
  }, [ruta]);

  const conQuery = (rutaBase: string, params: Record<string, string | undefined>) => {
    const busqueda = new URLSearchParams();
    for (const [clave, valor] of Object.entries(params)) {
      if (valor) busqueda.set(clave, valor);
    }
    const query = busqueda.toString();
    return query ? `${rutaBase}?${query}` : rutaBase;
  };

  const etiquetaBandeja = pendientes === 1 ? 'Bandeja, 1 pendiente' : `Bandeja, ${pendientes} pendientes`;

  const destinos: Destino[] = [
    {
      clave: 'inicio',
      href: conQuery('/', { sujeto: sujetoId, mes }),
      etiqueta: 'Inicio',
      icono: <IconoInicio />,
    },
    {
      clave: 'bandeja',
      href: conQuery('/bandeja', { libro: libroId, mes }),
      etiqueta: 'Bandeja',
      ariaLabel: etiquetaBandeja,
      numero: pendientes > 0 ? pendientes : undefined,
      icono: <IconoBandeja />,
    },
    {
      clave: 'movimientos',
      href: conQuery('/movimientos', { libro: libroId }),
      etiqueta: 'Movimientos',
      icono: <IconoMovimientos />,
    },
    {
      clave: 'mayor',
      href: conQuery('/mayor', { libro: libroId, mes }),
      etiqueta: 'Mayor',
      icono: <IconoMayor />,
    },
    {
      clave: 'resultado',
      href: conQuery('/resultado', { libro: libroId, mes }),
      etiqueta: 'Resultado',
      icono: <IconoResultado />,
    },
    {
      clave: 'importar-fudo',
      href: conQuery('/importar/fudo', { libro: libroId }),
      etiqueta: 'Importar Fudo',
      icono: <IconoImportarFudo />,
    },
    {
      clave: 'cierre',
      href: conQuery('/cierre', { libro: libroId, mes }),
      etiqueta: 'Cierre del mes',
      icono: <IconoCierre />,
    },
    {
      clave: 'arqueo',
      href: conQuery('/arqueo', { libro: libroId, mes }),
      etiqueta: 'Arqueos de caja',
      icono: <IconoArqueo />,
    },
    {
      clave: 'configuracion/medios-pago',
      href: conQuery('/configuracion/medios-pago', { libro: libroId }),
      etiqueta: 'Medios de pago',
      icono: <IconoMediosPago />,
    },
    ...(esDueno
      ? [{
          clave: 'configuracion/cuentas/nueva',
          href: conQuery('/configuracion/cuentas/nueva', { libro: libroId }),
          etiqueta: 'Nueva cuenta',
          icono: <IconoNuevaCuenta />,
        }]
      : []),
  ];

  const activa = (clave: string) => {
    if (clave === 'inicio') return ruta === '/';
    if (clave === 'importar-fudo') return ruta === '/importar/fudo' || ruta.startsWith('/importar/fudo/');
    if (clave === 'cierre') return ruta === '/cierre' || ruta.startsWith('/cierre/');
    if (clave === 'arqueo') return ruta === '/arqueo' || ruta.startsWith('/arqueo/');
    return ruta === `/${clave}` || ruta.startsWith(`/${clave}/`);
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
        {destinos.map((destino) => (
          <Link
            key={destino.clave}
            className="menu-lateral-item"
            href={destino.href}
            aria-label={destino.ariaLabel}
            aria-current={activa(destino.clave) ? 'page' : undefined}
          >
            {destino.icono}
            <span>{destino.etiqueta}</span>
            {destino.numero !== undefined && <span className="menu-lateral-num">{destino.numero}</span>}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
