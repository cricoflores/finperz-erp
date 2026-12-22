'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

type Destino = {
  clave: string;
  href: string;
  etiqueta: string;
  icono?: ReactNode;
  ariaLabel?: string;
  numero?: number;
};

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

const SUBITEMS_TENENCIAS: DestinoProximo[] = [
  { clave: 'cajas', etiqueta: 'Cajas' },
  { clave: 'bancos', etiqueta: 'Bancos' },
  { clave: 'plataformas-cobro', etiqueta: 'Plataformas de cobro' },
  { clave: 'plataformas-venta', etiqueta: 'Plataformas de venta' },
  { clave: 'deliverys', etiqueta: 'Deliverys' },
  { clave: 'cheques-propios', etiqueta: 'Cheques propios' },
  { clave: 'cheques-terceros', etiqueta: 'Cheques de terceros' },
];

const SUBITEMS_PRODUCTOS: DestinoProximo[] = [
  { clave: 'productos-reventa', etiqueta: 'De reventa' },
  { clave: 'productos-fabricacion', etiqueta: 'De fabricación propia' },
];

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

  useEffect(() => {
    if (!abierto) return;
    const alEscape = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape' && !evento.defaultPrevented) setAbierto(false);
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
      etiqueta: 'Libro diario',
      icono: <IconoMovimientos />,
    },
    {
      clave: 'mayor',
      href: conQuery('/mayor', { libro: libroId, mes }),
      etiqueta: 'Libro mayor',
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
      etiqueta: 'Fudo',
      ariaLabel: 'Importar Fudo',
    },
    {
      clave: 'importar-planilla',
      href: conQuery('/importar/planilla', { libro: libroId }),
      etiqueta: 'Movimientos desde planilla',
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
    if (clave === 'importar-planilla') return ruta === '/importar/planilla' || ruta.startsWith('/importar/planilla/');
    if (clave === 'cierre') return ruta === '/cierre' || ruta.startsWith('/cierre/');
    if (clave === 'arqueo') return ruta === '/arqueo' || ruta.startsWith('/arqueo/');
    return ruta === `/${clave}` || ruta.startsWith(`/${clave}/`);
  };

  const item = (clave: string, subitem = false) => {
    const destino = destinos.find((d) => d.clave === clave)!;
    return (
      <Link
        className={subitem ? 'menu-lateral-subitem' : 'menu-lateral-item'}
        href={destino.href}
        aria-label={destino.ariaLabel}
        aria-current={activa(destino.clave) ? 'page' : undefined}
      >
        {destino.icono}
        <span>{destino.etiqueta}</span>
        {destino.numero !== undefined && <span className="menu-lateral-num">{destino.numero}</span>}
      </Link>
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
        <section className="menu-lateral-seccion">
          <ul className="menu-lateral-lista">
            <li>{item('inicio')}</li>
            <li>{item('bandeja')}</li>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">MAPA DE MOVIMIENTOS</h2>
          </div>
          <ul className="menu-lateral-lista">
            <li>
              <ItemProximo destino={{ clave: 'resumen', etiqueta: 'El resumen con los movimientos posibles', icono: <IconoResumen /> }} />
            </li>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">FINANZAS</h2>
          </div>
          <ul className="menu-lateral-lista">
            <Grupo clave="tenencias" etiqueta="Mis tenencias" icono={<IconoTenencias />}>
              {SUBITEMS_TENENCIAS.map((destino) => (
                <li key={destino.clave}><ItemProximo destino={destino} subitem /></li>
              ))}
            </Grupo>
            <li><ItemProximo destino={{ clave: 'compras', etiqueta: 'Compras', icono: <IconoCompras /> }} /></li>
            <li>{item('arqueo')}</li>
            <li>
              <ItemProximo destino={{ clave: 'financieros-varios', etiqueta: 'Movimientos financieros varios', icono: <IconoVarios /> }} />
            </li>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">VENTAS</h2>
          </div>
          <ul className="menu-lateral-lista">
            <li><ItemProximo destino={{ clave: 'pos', etiqueta: 'Punto de venta (POS)', icono: <IconoVentas /> }} /></li>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">PRODUCTOS</h2>
          </div>
          <ul className="menu-lateral-lista">
            <Grupo clave="productos" etiqueta="Mis productos" icono={<IconoProductos />}>
              {SUBITEMS_PRODUCTOS.map((destino) => (
                <li key={destino.clave}><ItemProximo destino={destino} subitem /></li>
              ))}
            </Grupo>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">CONTABILIDAD Y REPORTES</h2>
          </div>
          <ul className="menu-lateral-lista">
            <li>{item('movimientos')}</li>
            <li>{item('mayor')}</li>
            <li>{item('resultado')}</li>
            <li>{item('cierre')}</li>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">IMPORTADORES</h2>
            <p className="menu-lateral-desc">Subir un archivo a mano</p>
          </div>
          <ul className="menu-lateral-lista">
            <Grupo clave="puntos-venta" etiqueta="Puntos de venta" icono={<IconoImportarFudo />} conActiva={activa('importar-fudo')}>
              <li>{item('importar-fudo', true)}</li>
            </Grupo>
            <li>{item('importar-planilla')}</li>
            <li><ItemProximo destino={{ clave: 'imp-bancos', etiqueta: 'Bancos', icono: <IconoBanco /> }} /></li>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">CONECTORES</h2>
            <p className="menu-lateral-desc">Conexiones automáticas con clave</p>
          </div>
          <p className="menu-lateral-aviso">Todavía sin conexiones automáticas · llega en R2</p>
          <ul className="menu-lateral-lista">
            <Grupo clave="ia" etiqueta="Inteligencia artificial" icono={<IconoInteligencia />} proximo>
              <li className="menu-lateral-aviso">Todavía no hay ninguna conexión de este tipo.</li>
            </Grupo>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <ul className="menu-lateral-lista">
            <li><ItemProximo destino={{ clave: 'agentes', etiqueta: 'Agentes', icono: <IconoAgentes /> }} /></li>
          </ul>
        </section>

        <section className="menu-lateral-seccion">
          <div className="menu-lateral-grupo-cab">
            <h2 className="menu-lateral-titulo">CONFIGURACIÓN</h2>
          </div>
          <ul className="menu-lateral-lista">
            <li>{item('configuracion/medios-pago')}</li>
            {esDueno && <li>{item('configuracion/cuentas/nueva')}</li>}
          </ul>
        </section>
      </nav>
    </aside>
  );
}
