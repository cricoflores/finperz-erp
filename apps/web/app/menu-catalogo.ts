// Catálogo único del menú del negocio: claves, secciones y grupos como datos.
// Lo comparten el menú lateral y la pantalla «Personalizar menú».

export type ClaveMenuOcultable =
  | 'resumen'
  | 'cajas' | 'bancos' | 'plataformas-cobro' | 'plataformas-venta' | 'deliverys'
  | 'cheques-propios' | 'cheques-terceros'
  | 'compras' | 'arqueo' | 'financieros-varios'
  | 'pos'
  | 'productos-reventa' | 'productos-fabricacion'
  | 'diario' | 'mayor' | 'resultado'
  | 'fudo' | 'importar-planilla' | 'imp-bancos'
  | 'ia' | 'agentes';

export type ClaveMenu =
  | 'inicio' | 'bandeja' | 'cierre' | 'medios-pago' | 'nueva-cuenta' | 'personalizar-menu'
  | ClaveMenuOcultable;

export type DefinicionItemMenu = {
  clave: ClaveMenu;
  etiqueta: string;
  ruta?: string;
  params?: 'inicio' | 'libro' | 'mes';
  icono?: string;
  ariaLabel?: string;
  proximo?: boolean;
  fijo?: boolean;
  soloDueno?: boolean;
};

export type DefinicionGrupoMenu = {
  id: string;
  clave?: ClaveMenuOcultable;
  etiqueta: string;
  icono: string;
  proximo?: boolean;
  texto?: string;
  hijos: DefinicionItemMenu[];
};

export type DefinicionNodoMenu = DefinicionItemMenu | DefinicionGrupoMenu;

export type DefinicionSeccionMenu = {
  id: string;
  titulo?: string;
  descripcion?: string;
  aviso?: string;
  fija?: boolean;
  sinTituloMenu?: boolean;
  nodos: DefinicionNodoMenu[];
};

export function esGrupoMenu(nodo: DefinicionNodoMenu): nodo is DefinicionGrupoMenu {
  return 'hijos' in nodo;
}

const it = (clave: ClaveMenu, etiqueta: string, extra: Omit<DefinicionItemMenu, 'clave' | 'etiqueta'> = {}): DefinicionItemMenu =>
  ({ clave, etiqueta, ...extra });
const prox = (clave: ClaveMenuOcultable, etiqueta: string): DefinicionItemMenu =>
  it(clave, etiqueta, { proximo: true });

const GRUPO_TENENCIAS: DefinicionGrupoMenu = {
  id: 'tenencias', etiqueta: 'Mis tenencias', icono: 'tenencias',
  hijos: [
    prox('cajas', 'Cajas'), prox('bancos', 'Bancos'), prox('plataformas-cobro', 'Plataformas de cobro'),
    prox('plataformas-venta', 'Plataformas de venta'), prox('deliverys', 'Deliverys'),
    prox('cheques-propios', 'Cheques propios'), prox('cheques-terceros', 'Cheques de terceros'),
  ],
};

const GRUPO_PRODUCTOS: DefinicionGrupoMenu = {
  id: 'productos', etiqueta: 'Mis productos', icono: 'productos',
  hijos: [prox('productos-reventa', 'De reventa'), prox('productos-fabricacion', 'De fabricación propia')],
};

export const SECCIONES_MENU: readonly DefinicionSeccionMenu[] = [
  {
    id: 'inicio', fija: true,
    nodos: [
      it('inicio', 'Inicio', { ruta: '/', params: 'inicio', icono: 'inicio', fijo: true }),
      it('bandeja', 'Bandeja', { ruta: '/bandeja', params: 'mes', icono: 'bandeja', fijo: true }),
    ],
  },
  {
    id: 'mapa', titulo: 'Mapa de movimientos',
    nodos: [it('resumen', 'El resumen con los movimientos posibles', { icono: 'resumen', proximo: true })],
  },
  {
    id: 'finanzas', titulo: 'Finanzas',
    nodos: [
      GRUPO_TENENCIAS,
      it('compras', 'Compras', { icono: 'compras', proximo: true }),
      it('arqueo', 'Arqueos de caja', { ruta: '/arqueo', params: 'mes', icono: 'arqueo' }),
      it('financieros-varios', 'Movimientos financieros varios', { icono: 'varios', proximo: true }),
    ],
  },
  {
    id: 'ventas', titulo: 'Ventas',
    nodos: [it('pos', 'Punto de venta (POS)', { icono: 'ventas', proximo: true })],
  },
  { id: 'productos', titulo: 'Productos', nodos: [GRUPO_PRODUCTOS] },
  {
    id: 'contabilidad', titulo: 'Contabilidad y reportes',
    nodos: [
      it('diario', 'Libro diario', { ruta: '/movimientos', params: 'libro', icono: 'movimientos' }),
      it('mayor', 'Libro mayor', { ruta: '/mayor', params: 'mes', icono: 'mayor' }),
      it('resultado', 'Resultado', { ruta: '/resultado', params: 'mes', icono: 'resultado' }),
      it('cierre', 'Cierre del mes', { ruta: '/cierre', params: 'mes', icono: 'cierre', fijo: true }),
    ],
  },
  {
    id: 'importadores', titulo: 'Importadores', descripcion: 'Subir un archivo a mano',
    nodos: [
      {
        id: 'puntos-venta', etiqueta: 'Puntos de venta', icono: 'importar',
        hijos: [it('fudo', 'Fudo', { ruta: '/importar/fudo', params: 'libro', ariaLabel: 'Importar Fudo' })],
      },
      it('importar-planilla', 'Movimientos desde planilla', { ruta: '/importar/planilla', params: 'libro', icono: 'importar' }),
      it('imp-bancos', 'Bancos', { icono: 'banco', proximo: true }),
    ],
  },
  {
    id: 'conectores', titulo: 'Conectores', descripcion: 'Conexiones automáticas con clave',
    aviso: 'Todavía sin conexiones automáticas · llega en R2',
    nodos: [{
      id: 'ia', clave: 'ia', etiqueta: 'Inteligencia artificial', icono: 'ia', proximo: true,
      texto: 'Todavía no hay ninguna conexión de este tipo.', hijos: [],
    }],
  },
  {
    id: 'agentes', titulo: 'Agentes', sinTituloMenu: true,
    nodos: [it('agentes', 'Agentes', { icono: 'agentes', proximo: true })],
  },
  {
    id: 'configuracion', titulo: 'Configuración', fija: true,
    nodos: [
      it('medios-pago', 'Medios de pago', { ruta: '/configuracion/medios-pago', params: 'libro', icono: 'medios', fijo: true }),
      it('nueva-cuenta', 'Nueva cuenta', { ruta: '/configuracion/cuentas/nueva', params: 'libro', icono: 'cuenta', fijo: true, soloDueno: true }),
      it('personalizar-menu', 'Personalizar menú', { ruta: '/configuracion/personalizar-menu', params: 'libro', icono: 'ajustar', fijo: true, soloDueno: true }),
    ],
  },
];

export const CLAVES_MENU_OCULTABLES: readonly ClaveMenuOcultable[] = SECCIONES_MENU.flatMap((seccion) =>
  seccion.nodos.flatMap((nodo) => {
    if (esGrupoMenu(nodo)) {
      return [
        ...(nodo.clave ? [nodo.clave] : []),
        ...nodo.hijos.filter((hijo) => !hijo.fijo).map((hijo) => hijo.clave as ClaveMenuOcultable),
      ];
    }
    return nodo.fijo ? [] : [nodo.clave as ClaveMenuOcultable];
  }));

export function esClaveMenuOcultable(clave: string): clave is ClaveMenuOcultable {
  return (CLAVES_MENU_OCULTABLES as readonly string[]).includes(clave);
}

export type FilaPersonalizarMenu = { item: DefinicionItemMenu; grupo?: string };

// Filas de la pantalla «Personalizar menú»: secciones no fijas y todo lo que se puede ocultar.
export function seccionesPersonalizarMenu(): { seccion: DefinicionSeccionMenu; filas: FilaPersonalizarMenu[] }[] {
  return SECCIONES_MENU.filter((seccion) => !seccion.fija).map((seccion) => ({
    seccion,
    filas: seccion.nodos.flatMap((nodo): FilaPersonalizarMenu[] => {
      if (esGrupoMenu(nodo)) {
        if (nodo.clave) return [{ item: { clave: nodo.clave, etiqueta: nodo.etiqueta, proximo: nodo.proximo } }];
        return nodo.hijos.filter((hijo) => !hijo.fijo).map((item) => ({ item, grupo: nodo.etiqueta }));
      }
      return nodo.fijo ? [] : [{ item: nodo }];
    }),
  })).filter(({ filas }) => filas.length > 0);
}
