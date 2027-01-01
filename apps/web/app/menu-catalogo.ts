// Catálogo único del menú del negocio: claves, secciones y grupos como datos.
// Lo comparten el menú lateral y la pantalla «Personalizar menú».
import type { ITEMS_MENU_RESERVADOS, ItemMenuOcultable } from '@finperz/motor';

export type ClaveMenuOcultable = ItemMenuOcultable;
export type ClaveMenuReservada = (typeof ITEMS_MENU_RESERVADOS)[number];
export type ClaveMenu = ClaveMenuOcultable | ClaveMenuReservada;

type BaseItemMenu = {
  etiqueta: string;
  ruta?: string;
  params?: 'inicio' | 'libro' | 'mes';
  icono?: string;
  ariaLabel?: string;
  proximo?: boolean;
  soloDueno?: boolean;
};

export type DefinicionItemOcultable = BaseItemMenu & { clave: ClaveMenuOcultable; fijo?: false };
export type DefinicionItemFijo = BaseItemMenu & { clave: ClaveMenuReservada; fijo: true };
export type DefinicionItemMenu = DefinicionItemOcultable | DefinicionItemFijo;

type BaseGrupoMenu = {
  id: string;
  etiqueta: string;
  icono: string;
  proximo?: boolean;
  texto?: string;
};

export type DefinicionGrupoMenu =
  | (BaseGrupoMenu & { clave: ClaveMenuOcultable; hijos?: never })
  | (BaseGrupoMenu & { clave?: never; hijos: DefinicionItemMenu[] });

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
  return 'id' in nodo;
}

function esItemOcultable(item: DefinicionItemMenu): item is DefinicionItemOcultable {
  return !item.fijo;
}

const it = (
  clave: ClaveMenuOcultable,
  etiqueta: string,
  extra: Omit<DefinicionItemOcultable, 'clave' | 'etiqueta'> = {},
): DefinicionItemOcultable => ({ clave, etiqueta, ...extra });

const fijo = (
  clave: ClaveMenuReservada,
  etiqueta: string,
  extra: Omit<DefinicionItemFijo, 'clave' | 'etiqueta' | 'fijo'> = {},
): DefinicionItemFijo => ({ clave, etiqueta, fijo: true, ...extra });

const prox = (clave: ClaveMenuOcultable, etiqueta: string): DefinicionItemOcultable =>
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
      fijo('inicio', 'Inicio', { ruta: '/', params: 'inicio', icono: 'inicio' }),
      fijo('bandeja', 'Bandeja', { ruta: '/bandeja', params: 'mes', icono: 'bandeja' }),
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
      it('clientes', 'Clientes', { ruta: '/clientes', params: 'libro', icono: 'clientes' }),
      it('proveedores', 'Proveedores', { ruta: '/proveedores', params: 'libro', icono: 'proveedores' }),
      it('compras', 'Compras', { icono: 'compras', proximo: true }),
      it('arqueo', 'Arqueos de caja', { ruta: '/arqueo', params: 'mes', icono: 'arqueo' }),
      it('financieros-varios', 'Movimientos financieros varios', { ruta: '/financieros-varios', params: 'libro', icono: 'varios' }),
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
      fijo('cierre', 'Cierre del mes', { ruta: '/cierre', params: 'mes', icono: 'cierre' }),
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
    aviso: 'Todavía sin conexiones automáticas · próximamente',
    nodos: [{
      id: 'ia', clave: 'ia', etiqueta: 'Inteligencia artificial', icono: 'ia', proximo: true,
      texto: 'Todavía no hay ninguna conexión de este tipo.',
    }],
  },
  {
    id: 'agentes', titulo: 'Agentes', sinTituloMenu: true,
    nodos: [it('agentes', 'Agentes', { icono: 'agentes', proximo: true })],
  },
  {
    id: 'configuracion', titulo: 'Configuración', fija: true,
    nodos: [
      fijo('medios-pago', 'Configuración de Fudo', { ruta: '/configuracion/fudo', params: 'libro', icono: 'medios' }),
      fijo('propinas', 'Propinas', { ruta: '/configuracion/propinas', params: 'libro', icono: 'propinas' }),
      fijo('plan-cuentas', 'Plan de cuentas', { ruta: '/plan-de-cuentas', params: 'libro', icono: 'cuentas' }),
      fijo('sucursales-turnos', 'Sucursales y turnos', { ruta: '/configuracion/sucursales-turnos', params: 'libro', icono: 'sucursales' }),
      fijo('inicio-libro', 'Inicio del libro', { ruta: '/configuracion/inicio-libro', params: 'libro', icono: 'calendario', soloDueno: true }),
      fijo('personalizar-menu', 'Personalizar menú', { ruta: '/configuracion/personalizar-menu', params: 'libro', icono: 'ajustar', soloDueno: true }),
      fijo('reiniciar-empresa', 'Reiniciar la empresa', { ruta: '/configuracion/reiniciar', params: 'libro', icono: 'reiniciar', soloDueno: true }),
    ],
  },
];

export const CLAVES_MENU_OCULTABLES: readonly ClaveMenuOcultable[] = SECCIONES_MENU.flatMap((seccion) =>
  seccion.nodos.flatMap((nodo): ClaveMenuOcultable[] => {
    if (esGrupoMenu(nodo)) {
      if (nodo.clave) return [nodo.clave];
      return nodo.hijos.flatMap((hijo) => (esItemOcultable(hijo) ? [hijo.clave] : []));
    }
    return esItemOcultable(nodo) ? [nodo.clave] : [];
  }));

export const CLAVES_MENU_RESERVADAS: readonly ClaveMenuReservada[] = SECCIONES_MENU.flatMap((seccion) =>
  seccion.nodos.flatMap((nodo): ClaveMenuReservada[] => {
    if (esGrupoMenu(nodo)) {
      if (nodo.clave) return [];
      return nodo.hijos.flatMap((hijo) => (esItemOcultable(hijo) ? [] : [hijo.clave]));
    }
    return esItemOcultable(nodo) ? [] : [nodo.clave];
  }));

export function esClaveMenuOcultable(clave: string): clave is ClaveMenuOcultable {
  return CLAVES_MENU_OCULTABLES.some((ocultable) => ocultable === clave);
}

export type FilaPersonalizarMenu = { item: DefinicionItemOcultable; grupo?: string };

// Filas de la pantalla «Personalizar menú»: secciones no fijas y todo lo que se puede ocultar.
export function seccionesPersonalizarMenu(): { seccion: DefinicionSeccionMenu; filas: FilaPersonalizarMenu[] }[] {
  return SECCIONES_MENU.filter((seccion) => !seccion.fija).map((seccion) => ({
    seccion,
    filas: seccion.nodos.flatMap((nodo): FilaPersonalizarMenu[] => {
      if (esGrupoMenu(nodo)) {
        if (nodo.clave) return [{ item: { clave: nodo.clave, etiqueta: nodo.etiqueta, proximo: nodo.proximo } }];
        return nodo.hijos.flatMap((item) => (esItemOcultable(item) ? [{ item, grupo: nodo.etiqueta }] : []));
      }
      return esItemOcultable(nodo) ? [{ item: nodo }] : [];
    }),
  })).filter(({ filas }) => filas.length > 0);
}
