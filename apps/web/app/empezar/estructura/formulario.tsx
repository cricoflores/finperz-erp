'use client';

import { useActionState, useId, useState, type FormEvent } from 'react';
import { CamposActivos } from '../../campos-activos';
import { guardarEstructura } from '../acciones';
import { CampoCuit } from '../campo-cuit';
import { Acciones, Errores, Opciones } from '../controles';
import { errorDeCuit, limpiarCuit } from '../cuit';

export type EstructuraGuardada = {
  locales: {
    cantidad: number;
    reparto?: 'ventas' | 'iguales' | 'fijo';
    detalle: { nombre: string; porcentaje_centesimos?: number }[];
  };
  punto_venta: 'fudo' | 'cucina' | 'maxirest' | 'otro' | null;
  quiere_probar_punto_venta: boolean;
  bancos: string[];
  billeteras: string[];
  billeteras_proveedor?: Record<string, 'mercado_pago' | 'otra'>;
  tarjetas: string[];
  cobros: string[];
  ecommerce: string[];
  delivery: string[];
};

export type CuentaMixta = { tipo: 'banco' | 'billetera' | 'tarjeta'; nombre: string };

type ModoCuit = 'mismo' | 'otro' | 'despues';
type Empresa = { nombre: string; modoCuit: ModoCuit; cuit: string };

const opcionesCobros = [
  { valor: 'efectivo', titulo: 'Efectivo', logo: false },
  { valor: 'transferencia', titulo: 'Transferencia', detalle: 'Directo al banco.', logo: false },
  { valor: 'mercado_pago_qr', titulo: 'Mercado Pago QR', detalle: 'Cobros con código QR.', logo: true },
  { valor: 'mercado_pago_point', titulo: 'Mercado Pago Point', detalle: 'Posnet de Mercado Pago.', logo: true },
  { valor: 'payway', titulo: 'Payway', detalle: 'Posnet con tarjetas.', logo: true },
  { valor: 'getnet', titulo: 'Getnet', detalle: 'Posnet con tarjetas.', logo: true },
  { valor: 'nave', titulo: 'Nave', detalle: 'Posnet con tarjetas.', logo: true },
] as const;

const opcionesEcommerce = [
  { valor: 'empretienda', titulo: 'Empretienda' },
  { valor: 'tiendanube', titulo: 'Tiendanube' },
  { valor: 'wix', titulo: 'Wix' },
  { valor: 'mercado_libre', titulo: 'Mercado Libre' },
  { valor: 'shopify', titulo: 'Shopify' },
] as const;

// Decisión de Cristian (#60): Glovo no entra en delivery.
const opcionesDelivery = [
  { valor: 'rappi', titulo: 'Rappi' },
  { valor: 'pedidosya', titulo: 'PedidosYa' },
  { valor: 'mercado_pago_delivery', titulo: 'Mercado Pago Delivery' },
  { valor: 'uber_eats', titulo: 'Uber Eats' },
] as const;

const nombresDeliveryGuardados: Record<string, string> = {
  rappi: 'Rappi',
  pedidosya: 'PedidosYa',
  mercado_pago_delivery: 'Mercado Pago Delivery',
  uber_eats: 'Uber Eats',
  glovo: 'Glovo',
};

function nombreDelivery(codigo: string) {
  return nombresDeliveryGuardados[codigo] ?? codigo.replaceAll('_', ' ');
}

function iniciales(nombre: string) {
  const sinParentesis = nombre.replace(/\(.*?\)/g, '');
  const palabras = sinParentesis.split(/\s+/).filter((p) => p && !/^(banco|de|del|la|el|y|o)$/i.test(p));
  const base = palabras.length ? palabras : nombre.trim().split(/\s+/).filter(Boolean);
  if (!base.length) return '??';
  return (base.length === 1 ? base[0].slice(0, 2) : `${base[0][0]}${base[1][0]}`).toUpperCase();
}

function normalizar(texto: string) {
  return texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const maxLocalesEnPantalla = 50;

// Entero positivo estricto: rechaza decimales como "6.5" o "6,5" en vez de truncarlos.
function enteroPositivo(texto: string): number | null {
  const limpio = texto.trim();
  if (!/^\d+$/.test(limpio)) return null;
  const valor = parseInt(limpio, 10);
  return Number.isSafeInteger(valor) && valor >= 1 ? valor : null;
}

// Conversión a centésimos enteros sin punto flotante. Devuelve null ante texto vacío o inválido
// para no convertirlo en 0 %; el servidor valida y rechaza cualquier valor inválido.
function centesimos(texto: string): number | null {
  const limpio = texto.trim().replace(/%$/, '').trim();
  if (!limpio) return null;
  const partes = /^(\d{1,3})(?:,(\d{1,2}))?$/.exec(limpio);
  return partes ? parseInt(partes[1], 10) * 100 + parseInt((partes[2] ?? '').padEnd(2, '0') || '0', 10) : null;
}

function mostrarCentesimos(valor: number) {
  const entero = Math.trunc(valor / 100);
  const decimales = valor % 100;
  return decimales ? `${entero},${String(decimales).padStart(2, '0')}` : String(entero);
}

function repartirIguales(cantidad: number) {
  const base = Math.trunc(10000 / cantidad);
  const resto = 10000 - base * cantidad;
  return Array.from({ length: cantidad }, (_, i) => mostrarCentesimos(base + (i < resto ? 1 : 0)));
}

function BuscadorDeCuentas({ id, etiqueta, ejemplo, catalogo, valores, mixtas, alCambiar }: {
  id: string; etiqueta: string; ejemplo: string; catalogo: string[]; valores: string[]; mixtas: string[];
  alCambiar: (valores: string[]) => void;
}) {
  const [texto, escribir] = useState('');
  const [abierto, abrir] = useState(false);
  const [activo, marcar] = useState(-1);
  const listaId = `${id}-lista`;
  const consulta = normalizar(texto.trim());
  const coincidencias = catalogo.filter((nombre) => !consulta || normalizar(nombre).includes(consulta)).slice(0, 8);
  const exacto = consulta !== '' && catalogo.some((nombre) => normalizar(nombre) === consulta);
  const sugerencias: { valor: string; etiqueta: string }[] = [
    ...coincidencias.map((nombre) => ({ valor: nombre, etiqueta: nombre })),
    ...(texto.trim() && !exacto ? [{ valor: texto.trim(), etiqueta: `Otro: ${texto.trim()}` }] : []),
  ];

  function agregar(nombreCrudo: string) {
    const nombre = nombreCrudo.trim();
    if (!nombre || valores.length >= 30) return;
    if (valores.some((v) => v.toLowerCase() === nombre.toLowerCase())) {
      escribir('');
      abrir(false);
      marcar(-1);
      return;
    }
    alCambiar([...valores, nombre]);
    escribir('');
    abrir(false);
    marcar(-1);
  }

  return (
    <div className="campo">
      <label htmlFor={id}>{etiqueta}</label>
      {(mixtas.length > 0 || valores.length > 0) && (
        <ul className="fichas" aria-label={etiqueta}>
          {mixtas.map((nombre) => (
            <li className="ficha--mixta" key={`mixta-${nombre}`}>
              <span className="logo-iniciales" aria-hidden="true">{iniciales(nombre)}</span>
              <span>{nombre}</span>
              <span className="etiqueta-mixta">Uso mixto</span>
            </li>
          ))}
          {valores.map((nombre) => (
            <li key={nombre}>
              <span className="logo-iniciales" aria-hidden="true">{iniciales(nombre)}</span>
              <span>{nombre}</span>
              <button type="button" aria-label={`Quitar ${nombre}`} onClick={() => alCambiar(valores.filter((v) => v !== nombre))}>×</button>
            </li>
          ))}
        </ul>
      )}
      <div className="buscador">
        <div className="agregar">
          <input id={id} type="text" role="combobox" aria-autocomplete="list" aria-expanded={abierto && sugerencias.length > 0}
            aria-controls={listaId} aria-activedescendant={activo >= 0 && sugerencias[activo] ? `${listaId}-${activo}` : undefined}
            autoComplete="off" maxLength={80} placeholder={ejemplo} value={texto}
            onFocus={() => { abrir(true); marcar(-1); }}
            onBlur={() => { setTimeout(() => abrir(false), 120); }}
            onChange={(evento) => { escribir(evento.target.value); abrir(true); marcar(-1); }}
            onKeyDown={(evento) => {
              if (evento.key === 'ArrowDown') {
                evento.preventDefault();
                abrir(true);
                marcar((previo) => Math.min(sugerencias.length - 1, previo + 1));
              } else if (evento.key === 'ArrowUp') {
                evento.preventDefault();
                marcar((previo) => Math.max(0, previo - 1));
              } else if (evento.key === 'Enter') {
                evento.preventDefault();
                if (abierto && activo >= 0 && sugerencias[activo]) agregar(sugerencias[activo].valor);
                else agregar(texto);
              } else if (evento.key === 'Escape') {
                abrir(false);
                marcar(-1);
              }
            }} />
          <button type="button" className="boton boton--secundario boton--chico" onClick={() => agregar(texto)}>Agregar</button>
        </div>
        {abierto && sugerencias.length > 0 && (
          <ul id={listaId} className="sugerencias" role="listbox" aria-label={`Sugerencias de ${etiqueta}`}>
            {sugerencias.map((opcion, indice) => (
              <li id={`${listaId}-${indice}`} key={opcion.etiqueta} role="option" aria-selected={indice === activo}
                onMouseDown={(evento) => { evento.preventDefault(); agregar(opcion.valor); }}>
                <span className="logo-iniciales" aria-hidden="true">{iniciales(opcion.valor)}</span>
                <span>{opcion.etiqueta}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function FormularioEstructura({
  sujetoId, nombreNegocio, puedeAgregarEmpresas, esMonotributo, estructuraInicial, catalogo, cuentasMixtas, deliveryAnotado, avisosServidor,
}: {
  sujetoId: string;
  nombreNegocio: string;
  puedeAgregarEmpresas: boolean;
  esMonotributo: boolean;
  estructuraInicial: EstructuraGuardada | null;
  catalogo: { bancos: string[]; billeteras: string[]; proveedoresBilleteras?: Record<string, 'mercado_pago' | 'otra'> };
  cuentasMixtas: CuentaMixta[];
  deliveryAnotado: string[];
  avisosServidor: string[];
}) {
  const [estado, enviar, pendiente] = useActionState(guardarEstructura, {});
  const base = useId();

  const localesIniciales = estructuraInicial?.locales.cantidad ?? 1;
  const detalleInicial = estructuraInicial?.locales.detalle ?? [];
  const limiteFilasLocales = Math.max(maxLocalesEnPantalla, localesIniciales, detalleInicial.length);
  const [tieneLocales, elegirTieneLocales] = useState<'si' | 'no'>(localesIniciales > 0 ? 'si' : 'no');
  const [cantidadLocales, elegirCantidadLocales] = useState<number>(localesIniciales > 0 ? localesIniciales : 1);
  const [modoMasLocales, elegirModoMasLocales] = useState<boolean>(localesIniciales >= 5);
  const [cantidadLocalesTexto, escribirCantidadLocalesTexto] = useState<string>(String(Math.max(5, localesIniciales || 5)));
  const [nombresLocales, cambiarNombresLocales] = useState<string[]>(() => {
    const total = Math.max(localesIniciales, detalleInicial.length, 1);
    return Array.from({ length: total }, (_, i) => detalleInicial[i]?.nombre ?? `Local ${i + 1}`);
  });
  const [reparto, elegirReparto] = useState<'ventas' | 'iguales' | 'fijo'>(estructuraInicial?.locales.reparto ?? 'ventas');
  const [porcentajesLocales, cambiarPorcentajesLocales] = useState<string[]>(() => {
    const total = Math.max(localesIniciales, detalleInicial.length, 2);
    if (detalleInicial.length > 1 && detalleInicial.every((d) => typeof d.porcentaje_centesimos === 'number')) {
      return Array.from({ length: total }, (_, i) => (detalleInicial[i]?.porcentaje_centesimos !== undefined ? mostrarCentesimos(detalleInicial[i].porcentaje_centesimos) : '0'));
    }
    return repartirIguales(total);
  });

  const [masEmpresas, elegirMasEmpresas] = useState<'si' | 'no'>('no');
  const [cantEmpresas, elegirCantEmpresas] = useState<number>(2);
  const [primeraEmpresa, elegirPrimeraEmpresa] = useState<number>(0);
  const [empresas, cambiarEmpresas] = useState<Empresa[]>(() =>
    Array.from({ length: 5 }, (_, i) => ({ nombre: i === 0 ? nombreNegocio : '', modoCuit: 'mismo', cuit: '' })));
  const [intentoEnvio, marcarIntentoEnvio] = useState(false);

  const [usaPos, elegirUsaPos] = useState<'si' | 'no'>(estructuraInicial?.punto_venta ? 'si' : 'no');
  const [pos, elegirPos] = useState<'fudo' | 'cucina' | 'maxirest' | 'otro'>(estructuraInicial?.punto_venta ?? 'fudo');
  const [quiereProbarPos, cambiarQuiereProbarPos] = useState<boolean>(estructuraInicial?.quiere_probar_punto_venta ?? false);

  const [bancos, cambiarBancos] = useState<string[]>(estructuraInicial?.bancos ?? []);
  const [billeteras, cambiarBilleteras] = useState<string[]>(estructuraInicial?.billeteras ?? []);
  const [tarjetas, cambiarTarjetas] = useState<string[]>(estructuraInicial?.tarjetas ?? []);
  const [nuevaTarjeta, escribirNuevaTarjeta] = useState('');

  const [cobros, cambiarCobros] = useState<string[]>(estructuraInicial?.cobros ?? []);
  const [tieneEcommerce, elegirTieneEcommerce] = useState<'si' | 'no'>((estructuraInicial?.ecommerce.length ?? 0) > 0 ? 'si' : 'no');
  const [ecommerce, cambiarEcommerce] = useState<string[]>(estructuraInicial?.ecommerce ?? []);
  const [tieneDelivery, elegirTieneDelivery] = useState<'si' | 'no'>((estructuraInicial?.delivery.length ?? 0) > 0 ? 'si' : 'no');
  const [delivery, cambiarDelivery] = useState<string[]>(() =>
    (estructuraInicial?.delivery ?? []).filter((codigo) => opcionesDelivery.some((o) => o.valor === codigo)));
  const [deliveryAnteriores, cambiarDeliveryAnteriores] = useState<string[]>(() =>
    deliveryAnotado.length
      ? deliveryAnotado
      : (estructuraInicial?.delivery ?? []).filter((codigo) => !opcionesDelivery.some((o) => o.valor === codigo)));

  const mixtasBancos = cuentasMixtas.filter((c) => c.tipo === 'banco').map((c) => c.nombre);
  const mixtasBilleteras = cuentasMixtas.filter((c) => c.tipo === 'billetera').map((c) => c.nombre);
  const mixtasTarjetas = cuentasMixtas.filter((c) => c.tipo === 'tarjeta').map((c) => c.nombre);

  const cantidadEscrita = modoMasLocales ? enteroPositivo(cantidadLocalesTexto) : cantidadLocales;
  const cantidadLocalesInvalida = tieneLocales === 'si' && modoMasLocales && (cantidadEscrita === null || cantidadEscrita < 5);
  const cantidadLocalesExcedeTope = tieneLocales === 'si' && modoMasLocales && cantidadEscrita !== null && cantidadEscrita > limiteFilasLocales;
  const filasLocalesVisibles = Math.min(cantidadLocales, limiteFilasLocales);

  const valoresPorcentajes = Array.from({ length: filasLocalesVisibles }, (_, i) => centesimos(porcentajesLocales[i] ?? ''));
  const hayPorcentajeInvalido = valoresPorcentajes.some((v) => v === null);
  const totalPorcentajes = valoresPorcentajes.reduce<number>((suma, v) => suma + (v ?? 0), 0);

  function alternar(lista: string[], codigo: string, guardar: (nueva: string[]) => void) {
    guardar(lista.includes(codigo) ? lista.filter((c) => c !== codigo) : [...lista, codigo]);
  }

  function actualizarCantidadLocales(nueva: number) {
    if (!Number.isInteger(nueva) || nueva < 1 || nueva > limiteFilasLocales) return;
    elegirCantidadLocales(nueva);
    cambiarNombresLocales((actuales) =>
      Array.from({ length: Math.max(actuales.length, nueva) }, (_, i) => actuales[i] ?? `Local ${i + 1}`));
    if (nueva > 1) {
      const nuevos = repartirIguales(nueva);
      cambiarPorcentajesLocales((actuales) =>
        Array.from({ length: Math.max(actuales.length, nueva) }, (_, i) => (i < nueva ? nuevos[i] : actuales[i] ?? '0')));
    }
  }

  function actualizarEmpresa(indice: number, cambio: Partial<Empresa>) {
    cambiarEmpresas((actuales) => actuales.map((e, i) => (i === indice ? { ...e, ...cambio } : e)));
  }

  function agregarTarjeta() {
    const nombre = nuevaTarjeta.trim();
    if (!nombre || tarjetas.length >= 30 || tarjetas.some((t) => t.toLowerCase() === nombre.toLowerCase())) {
      escribirNuevaTarjeta('');
      return;
    }
    cambiarTarjetas([...tarjetas, nombre]);
    escribirNuevaTarjeta('');
  }

  function armarDatos() {
    const cantidadCruda: number | string = tieneLocales !== 'si'
      ? 0
      : !modoMasLocales
        ? cantidadLocales
        : cantidadEscrita !== null && cantidadEscrita >= 5
          ? cantidadEscrita
          : cantidadLocalesTexto.trim();
    const cantidadValida = typeof cantidadCruda === 'number' ? cantidadCruda : 0;
    const filas = Math.min(cantidadValida, limiteFilasLocales);
    const estructura = {
      locales: typeof cantidadCruda !== 'number'
        ? { cantidad: cantidadCruda, detalle: [] }
        : cantidadCruda > 1
          ? {
            cantidad: cantidadCruda,
            reparto,
            detalle: Array.from({ length: filas }, (_, i) => {
              const textoPct = porcentajesLocales[i] ?? '';
              const pct = centesimos(textoPct);
              return {
                nombre: nombresLocales[i]?.trim() || `Local ${i + 1}`,
                ...(reparto === 'fijo' ? { porcentaje_centesimos: pct === null ? textoPct.trim() : pct } : {}),
              };
            }),
          }
          : { cantidad: cantidadCruda, detalle: [] },
      punto_venta: usaPos === 'si' ? pos : null,
      quiere_probar_punto_venta: quiereProbarPos,
      bancos,
      billeteras,
      ...(() => {
        const provInicial = estructuraInicial?.billeteras_proveedor ?? {};
        const provCatalogo = catalogo.proveedoresBilleteras ?? {};
        const proveedores: Record<string, 'mercado_pago' | 'otra'> = {};
        for (const b of billeteras) {
          const guardado = provInicial[b];
          if (guardado === 'mercado_pago' || guardado === 'otra') {
            proveedores[b] = guardado;
          } else if (provCatalogo[b] === 'mercado_pago') {
            proveedores[b] = 'mercado_pago';
          }
        }
        return Object.keys(proveedores).length ? { billeteras_proveedor: proveedores } : {};
      })(),
      tarjetas,
      cobros,
      ecommerce: tieneEcommerce === 'si' ? ecommerce : [],
      delivery: tieneDelivery === 'si' ? [...delivery, ...deliveryAnteriores] : [],
    };
    const bloqueEmpresas = puedeAgregarEmpresas && masEmpresas === 'si'
      ? {
        empresas: {
          primera: Math.min(primeraEmpresa, cantEmpresas - 1),
          negocios: empresas.slice(0, cantEmpresas).map((e, indice) => {
            const baseEmpresa: { nombre: string; cuit?: string | null } = { nombre: e.nombre.trim() };
            if (indice !== Math.min(primeraEmpresa, cantEmpresas - 1)) {
              if (e.modoCuit === 'otro') baseEmpresa.cuit = limpiarCuit(e.cuit);
              else if (e.modoCuit === 'despues') baseEmpresa.cuit = null;
            }
            return baseEmpresa;
          }),
        },
      }
      : {};
    return { sujeto_id: sujetoId, estructura, ...bloqueEmpresas };
  }

  function validarEnvio(evento: FormEvent<HTMLFormElement>) {
    if (!puedeAgregarEmpresas || masEmpresas !== 'si') return;
    const primera = Math.min(primeraEmpresa, cantEmpresas - 1);
    const hayCuitInvalido = empresas.slice(0, cantEmpresas).some(
      (e, i) => i !== primera && e.modoCuit === 'otro' && errorDeCuit(e.cuit, { requerido: true }) !== null,
    );
    if (hayCuitInvalido) {
      evento.preventDefault();
      marcarIntentoEnvio(true);
    }
  }

  return (
    <form className="formulario" action={enviar} onSubmit={validarEnvio} aria-busy={pendiente} noValidate>
      <CamposActivos>
      <input type="hidden" name="datos" value={JSON.stringify(armarDatos())} />

      {avisosServidor.map((aviso) => <p className="aviso" key={aviso}>{aviso}</p>)}

      <section className="tarjeta" aria-label="Locales">
        <Opciones leyenda="¿Tenés locales?" nombre="tiene-locales" valor={tieneLocales} alElegir={elegirTieneLocales}
          opciones={[
            { valor: 'si', titulo: 'Sí', detalle: 'Atiendo al público en uno o más locales.' },
            { valor: 'no', titulo: 'No', detalle: 'Vendo sin local (online, a domicilio, eventos).' },
          ]} />
        {tieneLocales === 'si' && (
          <div className="campo">
            <label htmlFor={`${base}-locales`}>¿Cuántos?</label>
            <select id={`${base}-locales`} value={modoMasLocales ? 'mas' : String(cantidadLocales)}
              onChange={(evento) => {
                const valor = evento.target.value;
                if (valor === 'mas') {
                  const baseMas = Math.max(5, cantidadLocales);
                  elegirModoMasLocales(true);
                  escribirCantidadLocalesTexto(String(baseMas));
                  actualizarCantidadLocales(baseMas);
                } else {
                  elegirModoMasLocales(false);
                  actualizarCantidadLocales(parseInt(valor, 10));
                }
              }}>
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4">4</option>
              <option value="mas">5 o más</option>
            </select>
            {modoMasLocales && (
              <div className="campo">
                <label htmlFor={`${base}-locales-exactos`}>Cantidad exacta de locales</label>
                <input id={`${base}-locales-exactos`} type="text" inputMode="numeric" autoComplete="off" value={cantidadLocalesTexto}
                  onChange={(evento) => {
                    const texto = evento.target.value;
                    escribirCantidadLocalesTexto(texto);
                    const parsed = enteroPositivo(texto);
                    if (parsed !== null && parsed >= 5 && parsed <= limiteFilasLocales) {
                      actualizarCantidadLocales(parsed);
                    }
                  }} />
                {cantidadLocalesInvalida && (
                  <p className="ayuda" data-testid="error-cantidad-locales">Indicá un número entero de 5 o más locales.</p>
                )}
                {cantidadLocalesExcedeTope && (
                  <p className="ayuda" data-testid="error-cantidad-locales">Podés cargar hasta {limiteFilasLocales} locales en esta pantalla.</p>
                )}
              </div>
            )}
            {filasLocalesVisibles > 1 && (
              <>
                <p className="aviso">
                  <strong>Lo anotamos: varios locales llega después.</strong> Así se va a ver: cada local con su caja, su punto de venta y su parte del mapa. El cierre es uno solo, con los controles de cada local.
                </p>
                {filasLocalesVisibles > 3 && esMonotributo && (
                  <p className="aviso aviso--alerta">
                    <strong>Ojo con el monotributo.</strong> Tiene un tope de locales (unidades de explotación). Con más de 3 podrías quedar excluido. Consultalo con tu contador.
                  </p>
                )}
                <div className="lista-filas">
                  {Array.from({ length: filasLocalesVisibles }, (_, i) => (
                    <div className="fila-local" key={i}>
                      <label htmlFor={`${base}-local-${i}`}>Local {i + 1}</label>
                      <input id={`${base}-local-${i}`} type="text" maxLength={120} value={nombresLocales[i] ?? ''}
                        onChange={(evento) => cambiarNombresLocales((actuales) => actuales.map((n, idx) => (idx === i ? evento.target.value : n)))} />
                    </div>
                  ))}
                </div>
                <Opciones leyenda="Los gastos de todos (alquiler central, sueldos de administración), ¿cómo los repartimos entre locales?"
                  nombre="reparto" valor={reparto} alElegir={elegirReparto}
                  opciones={[
                    { valor: 'ventas', titulo: 'Según lo que vende cada uno', detalle: 'Recomendado.' },
                    { valor: 'iguales', titulo: 'En partes iguales' },
                    { valor: 'fijo', titulo: 'Con un porcentaje fijo', detalle: 'Lo definís por local.' },
                  ]} />
                {reparto === 'fijo' && (
                  <div className="lista-filas">
                    {Array.from({ length: filasLocalesVisibles }, (_, i) => (
                      <div className="fila-porcentaje" key={i}>
                        <label htmlFor={`${base}-pct-${i}`}>Porcentaje de {nombresLocales[i]?.trim() || `Local ${i + 1}`}</label>
                        <input id={`${base}-pct-${i}`} className="monto" type="text" inputMode="decimal" value={porcentajesLocales[i] ?? ''}
                          onChange={(evento) => cambiarPorcentajesLocales((actuales) => actuales.map((p, idx) => (idx === i ? evento.target.value : p)))} />
                      </div>
                    ))}
                    <p className="ayuda monto" aria-live="polite" data-testid="total-locales">
                      {hayPorcentajeInvalido
                        ? 'Revisá los porcentajes: usá números con coma decimal (por ejemplo, 50 o 60,25).'
                        : totalPorcentajes === 10000
                          ? 'Suman 100 %.'
                          : `Suman ${mostrarCentesimos(totalPorcentajes)} %: tienen que sumar exactamente 100 %.`}
                    </p>
                  </div>
                )}
                <p className="ayuda">El reparto es para ver cuánto gana cada local: no se hacen asientos y el resultado del negocio no cambia.</p>
              </>
            )}
          </div>
        )}
      </section>

      {puedeAgregarEmpresas && (
        <section className="tarjeta" aria-label="Empresas">
          <Opciones leyenda="¿Tenés más de una empresa?" nombre="mas-empresas" valor={masEmpresas} alElegir={elegirMasEmpresas}
            opciones={[
              { valor: 'si', titulo: 'Sí', detalle: 'Cada una lleva su propio libro.' },
              { valor: 'no', titulo: 'No', detalle: 'Solo esta.' },
            ]} />
          {masEmpresas === 'si' && (
            <>
              <div className="campo">
                <label htmlFor={`${base}-cant-empresas`}>¿Cuántas, contando esta?</label>
                <select id={`${base}-cant-empresas`} value={String(cantEmpresas)}
                  onChange={(evento) => {
                    const cantidad = parseInt(evento.target.value, 10);
                    elegirCantEmpresas(cantidad);
                    if (primeraEmpresa >= cantidad) elegirPrimeraEmpresa(0);
                  }}>
                  <option value="2">2</option>
                  <option value="3">3</option>
                  <option value="4">4</option>
                  <option value="5">5</option>
                </select>
              </div>
              <fieldset className="campo">
                <legend className="leyenda">¿Cómo se llama cada una? Elegí cuál configuramos primero.</legend>
                <div className="lista-filas">
                  {empresas.slice(0, cantEmpresas).map((empresa, i) => (
                    <div className="fila-empresa" key={i}>
                      <div className="fila-empresa__cabecera">
                        <input type="radio" name="primera-empresa" checked={primeraEmpresa === i}
                          aria-label={`Configurar primero la empresa ${i + 1}`} onChange={() => elegirPrimeraEmpresa(i)} />
                        <input type="text" maxLength={160} value={empresa.nombre} placeholder={i === 0 ? nombreNegocio : `Empresa ${i + 1}`}
                          aria-label={`Nombre de la empresa ${i + 1}`}
                          onChange={(evento) => actualizarEmpresa(i, { nombre: evento.target.value })} />
                      </div>
                      {primeraEmpresa !== i && (
                        <div className="fila-empresa__cuit">
                          <label className="solo-lectores" htmlFor={`${base}-cuit-modo-${i}`}>Contribuyente de la empresa {i + 1}</label>
                          <select id={`${base}-cuit-modo-${i}`} value={empresa.modoCuit}
                            onChange={(evento) => actualizarEmpresa(i, { modoCuit: evento.target.value as ModoCuit })}>
                            <option value="mismo">Mismo contribuyente</option>
                            <option value="otro">Otro CUIT</option>
                            <option value="despues">Cargar CUIT después</option>
                          </select>
                          {empresa.modoCuit === 'otro' && (
                            <CampoCuit
                              id={`${base}-cuit-${i}`}
                              valor={empresa.cuit}
                              alCambiar={(nuevo) => actualizarEmpresa(i, { cuit: nuevo })}
                              ariaLabel={`CUIT de la empresa ${i + 1}`}
                              mostrarError={intentoEnvio}
                              requerido
                            />
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </fieldset>
              <p className="ayuda">
                Cada empresa arma su propio libro con este mismo cuestionario. Configuramos primero la que elijas; las demás quedan pendientes en el tablero para cuando quieras.
              </p>
            </>
          )}
        </section>
      )}

      <section className="tarjeta" aria-label="Punto de venta">
        <Opciones leyenda="¿Usás punto de venta?" nombre="usa-pos" valor={usaPos} alElegir={elegirUsaPos}
          opciones={[
            { valor: 'si', titulo: 'Sí', detalle: 'Cobro con un sistema de punto de venta.' },
            { valor: 'no', titulo: 'No', detalle: 'Anoto las ventas de otra forma.' },
          ]} />
        {usaPos === 'si' && (
          <Opciones leyenda="¿Qué punto de venta usás?" oculta nombre="pos" valor={pos} alElegir={elegirPos}
            opciones={[
              { valor: 'fudo', titulo: 'Fudo', detalle: 'Importamos ventas, gastos y movimientos de caja.' },
              { valor: 'cucina', titulo: 'Cucina', detalle: 'Lo anotamos. Por ahora cargás las ventas a mano.' },
              { valor: 'maxirest', titulo: 'Maxirest', detalle: 'Lo anotamos. Por ahora cargás las ventas a mano.' },
              { valor: 'otro', titulo: 'Otro', detalle: 'Cargás las ventas a mano o con una planilla.' },
            ]} />
        )}
        <div className="verificaciones">
          <label>
            <input type="checkbox" checked={quiereProbarPos} onChange={(evento) => cambiarQuiereProbarPos(evento.target.checked)} />
            <span>
              <strong>Quiero probar el punto de venta de finperz.</strong>{' '}
              <span className="ayuda">Llega después: te avisamos. Ventas y caja quedan en el mismo lugar que tu contabilidad.</span>
            </span>
          </label>
        </div>
      </section>

      <section className="tarjeta" aria-label="Bancos, billeteras y tarjetas">
        <BuscadorDeCuentas id={`${base}-bancos`} etiqueta="¿Qué bancos tiene tu negocio?" ejemplo="Buscá tu banco"
          catalogo={catalogo.bancos} valores={bancos} mixtas={mixtasBancos} alCambiar={cambiarBancos} />
        <BuscadorDeCuentas id={`${base}-billeteras`} etiqueta="¿Y billeteras virtuales?" ejemplo="Buscá tu billetera"
          catalogo={catalogo.billeteras} valores={billeteras} mixtas={mixtasBilleteras} alCambiar={cambiarBilleteras} />
        <div className="campo">
          <label htmlFor={`${base}-tarjetas`}>¿Tarjetas de crédito con las que pagás cosas del negocio?</label>
          {(mixtasTarjetas.length > 0 || tarjetas.length > 0) && (
            <ul className="fichas" aria-label="Tarjetas del negocio">
              {mixtasTarjetas.map((nombre) => (
                <li className="ficha--mixta" key={`mixta-${nombre}`}>
                  <span>{nombre}</span>
                  <span className="etiqueta-mixta">Uso mixto</span>
                </li>
              ))}
              {tarjetas.map((nombre) => (
                <li key={nombre}>
                  <span>{nombre}</span>
                  <button type="button" aria-label={`Quitar ${nombre}`} onClick={() => cambiarTarjetas(tarjetas.filter((t) => t !== nombre))}>×</button>
                </li>
              ))}
            </ul>
          )}
          <div className="agregar">
            <input id={`${base}-tarjetas`} type="text" maxLength={80} autoComplete="off" placeholder="Ej.: Visa Banco Sur"
              value={nuevaTarjeta} onChange={(evento) => escribirNuevaTarjeta(evento.target.value)}
              onKeyDown={(evento) => { if (evento.key === 'Enter') { evento.preventDefault(); agregarTarjeta(); } }} />
            <button type="button" className="boton boton--secundario boton--chico" onClick={agregarTarjeta}>Agregar</button>
          </div>
          <p className="ayuda">Las de uso mixto que marcaste en Tus finanzas ya aparecen acá.</p>
        </div>
      </section>

      <section className="tarjeta" aria-label="Cobros">
        <fieldset className="campo">
          <legend className="leyenda">¿Por dónde cobrás?</legend>
          <div className="opciones">
            {opcionesCobros.map((opcion) => (
              <label className="opcion" key={opcion.valor}>
                <input type="checkbox" checked={cobros.includes(opcion.valor)}
                  onChange={() => alternar(cobros, opcion.valor, cambiarCobros)} />
                <span className={opcion.logo ? 'caja caja--con-logo' : 'caja'}>
                  {opcion.logo ? (
                    <>
                      <span className="logo-iniciales" aria-hidden="true">{iniciales(opcion.titulo)}</span>
                      <span>
                        <strong>{opcion.titulo}</strong>
                        {'detalle' in opcion && <small>{opcion.detalle}</small>}
                      </span>
                    </>
                  ) : (
                    <>
                      <strong>{opcion.titulo}</strong>
                      {'detalle' in opcion && <small>{opcion.detalle}</small>}
                    </>
                  )}
                </span>
              </label>
            ))}
          </div>
          <p className="ayuda">Después vemos otros procesadores.</p>
        </fieldset>
      </section>

      <section className="tarjeta" aria-label="E-commerce">
        <Opciones leyenda="¿Tenés e-commerce?" nombre="tiene-ecommerce" valor={tieneEcommerce} alElegir={elegirTieneEcommerce}
          opciones={[
            { valor: 'si', titulo: 'Sí', detalle: 'Tienda online o marketplace.' },
            { valor: 'no', titulo: 'No' },
          ]} />
        {tieneEcommerce === 'si' && (
          <>
            <fieldset className="campo">
              <legend className="solo-lectores">Plataformas de e-commerce</legend>
              <div className="opciones">
                {opcionesEcommerce.map((opcion) => (
                  <label className="opcion" key={opcion.valor}>
                    <input type="checkbox" checked={ecommerce.includes(opcion.valor)}
                      onChange={() => alternar(ecommerce, opcion.valor, cambiarEcommerce)} />
                    <span className="caja caja--con-logo">
                      <span className="logo-iniciales" aria-hidden="true">{iniciales(opcion.titulo)}</span>
                      <span><strong>{opcion.titulo}</strong></span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="aviso">
              <strong>Lo anotamos: llega después.</strong> Cada tienda suma un camino a tu mapa (venta, comisión y retenciones, acreditación) cuando conectemos su importador.
            </p>
          </>
        )}
      </section>

      <section className="tarjeta" aria-label="Delivery">
        <Opciones leyenda="¿Tenés delivery?" nombre="tiene-delivery" valor={tieneDelivery} alElegir={elegirTieneDelivery}
          opciones={[
            { valor: 'si', titulo: 'Sí', detalle: 'Vendo por apps de delivery.' },
            { valor: 'no', titulo: 'No' },
          ]} />
        {tieneDelivery === 'si' && (
          <>
            <fieldset className="campo">
              <legend className="solo-lectores">Apps de delivery</legend>
              <div className="opciones">
                {opcionesDelivery.map((opcion) => (
                  <label className="opcion" key={opcion.valor}>
                    <input type="checkbox" checked={delivery.includes(opcion.valor)}
                      onChange={() => alternar(delivery, opcion.valor, cambiarDelivery)} />
                    <span className="caja caja--con-logo">
                      <span className="logo-iniciales" aria-hidden="true">{iniciales(opcion.titulo)}</span>
                      <span><strong>{opcion.titulo}</strong></span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="ayuda">
              Entran ahora, con la liquidación de cada app cargada a mano o con su CSV. Cada una suma un camino a tu mapa: la venta por lo que pagó el cliente, la comisión y las retenciones de la app, y lo que te acredita.
            </p>
            {deliveryAnteriores.length > 0 && (
              <div className="aviso" role="status">
                <p style={{ margin: 0 }}>
                  Tenías guardado <strong>{deliveryAnteriores.map((c) => `${nombreDelivery(c)} (anotado, llega después)`).join(', ')}</strong>. Lo conservamos al guardar salvo que elijas quitarlo.
                </p>
                <div className="acciones" style={{ marginBlockStart: 'var(--space-2)' }}>
                  {deliveryAnteriores.map((codigo) => (
                    <button key={codigo} type="button" className="boton boton--secundario boton--chico"
                      onClick={() => cambiarDeliveryAnteriores((actuales) => actuales.filter((c) => c !== codigo))}>
                      Quitar {nombreDelivery(codigo)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <Errores mensajes={estado.errores} />
      <Acciones atras="/empezar/resumen" pendiente={pendiente} siguiente="Guardar estructura" />
      </CamposActivos>
    </form>
  );
}
