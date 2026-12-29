'use client';

import {
  aceptaBancoDestino, controlYaFunciona, previsualizarMapaCobro, type CaminoCobro, type CuentaPlanMapa,
  type CuentaUsoMixtoMapa,
} from '@finperz/motor/mapa-cobro';
import Link from 'next/link';
import { Fragment, useActionState, useMemo, useState } from 'react';
import { CamposActivos } from '../../campos-activos';
import { Errores } from '../controles';
import type { EstructuraGuardada } from '../estructura/formulario';
import { guardarMapa, type EstadoMapa } from './acciones';

const NOMBRES_ECO: Record<string, string> = {
  empretienda: 'Empretienda', tiendanube: 'Tiendanube', wix: 'Wix', mercado_libre: 'Mercado Libre', shopify: 'Shopify',
};
const NOMBRES_DELIVERY: Record<string, string> = {
  rappi: 'Rappi', pedidosya: 'PedidosYa', mercado_pago_delivery: 'Mercado Pago Delivery', uber_eats: 'Uber Eats', glovo: 'Glovo',
};
const FLECHA: [string, string][] = [
  ['Caja contada', 'cobro'], ['Depósitos', 'depósito'], ['Transferencias', 'transferencia'], ['Cobros con punto', 'cobro'],
  ['Liberaciones', 'liberación'], ['Retiros', 'retiro'], ['Ventas contra lotes', 'lote'], ['Cuadre de la liquidación', 'liquidación'],
  ['Neto del procesador', 'acreditación'], ['Ventas contra el reporte', 'venta'], ['Cuadre y antigüedad', 'liquidación'],
  ['Neto', 'acreditación'], ['Todos los movimientos', '¿negocio o personal?'],
];
const etiquetaDeFlecha = (titulo: string) => FLECHA.find(([prefijo]) => titulo.startsWith(prefijo))?.[1] ?? 'control';
const cuandoDeControl = (canal: string, indice: number, funciona: boolean) => {
  const fuente = canal === 'efectivo' ? (indice === 0 ? 'caja' : 'bancos')
    : canal === 'mercado_pago' ? (indice < 2 ? 'billeteras' : 'bancos')
      : canal.startsWith('uso_mixto_') ? 'bancos y tarjetas'
        : ['pedidosya', 'rappi', 'uber_eats', 'mercado_pago_delivery'].includes(canal) ? 'liquidación a mano o CSV'
          : 'bancos';
  return funciona ? fuente : `Próximamente · ${fuente}`;
};
function destinosIniciales(caminos: CaminoCobro[], bancos: string[]) {
  const inicial: Record<string, string> = {};
  for (const camino of caminos) {
    const destino = camino.nodos.at(-1)?.nombre;
    if (aceptaBancoDestino(camino.canal) && destino && bancos.includes(destino)) inicial[camino.canal] = destino;
  }
  return inicial;
}

type Props = {
  libroId: string; estructura: EstructuraGuardada; mixtas: CuentaUsoMixtoMapa[]; plan: CuentaPlanMapa[];
  caminosGuardados: CaminoCobro[]; cantidadGuardada: number; avisos: string[]; rutaEstructura: string;
  sujetoId: string | null; claveInicial: string; esServicios: boolean;
};

export function FormularioMapa({
  libroId, estructura, mixtas, plan, caminosGuardados, cantidadGuardada, avisos, rutaEstructura, sujetoId, claveInicial, esServicios,
}: Props) {
  const [estado, enviar, pendiente] = useActionState<EstadoMapa, FormData>(guardarMapa, {});
  const [destinos, setDestinos] = useState<Record<string, string>>(() => destinosIniciales(caminosGuardados, estructura.bancos));
  const [modificado, setModificado] = useState(false);
  const pronostico = useMemo(() => previsualizarMapaCobro(estructura, mixtas, destinos, plan), [estructura, mixtas, destinos, plan]);
  const usaGuardado = caminosGuardados.length > 0 && !modificado;
  const caminos = usaGuardado ? caminosGuardados : pronostico.caminos;
  const cantidad = usaGuardado ? cantidadGuardada : pronostico.cantidad_controles;
  const anotados = [
    ...estructura.ecommerce.map((codigo) => `${NOMBRES_ECO[codigo] ?? codigo.replaceAll('_', ' ')} (e-commerce)`),
    ...estructura.delivery.filter((codigo) => codigo === 'glovo').map((codigo) => `${NOMBRES_DELIVERY[codigo] ?? codigo} (delivery)`),
  ];
  let numero = 0;
  const numerados = caminos.map((camino) => ({ ...camino, filas: camino.nodos.map((nodo, indice) => ({
    nodo, flecha: camino.flechas[indice] ? {
      ...camino.flechas[indice], numero: ++numero,
      cuando: cuandoDeControl(camino.canal, indice, controlYaFunciona(camino.flechas[indice])),
    } : null,
  })) }));
  const controles = numerados.flatMap((camino) => camino.filas.flatMap(({ flecha }) => (flecha ? [flecha] : [])));
  const destinosEnvio = Object.fromEntries(Object.entries(destinos).filter(([canal, banco]) => (
    aceptaBancoDestino(canal) && caminos.some((camino) => camino.canal === canal) && estructura.bancos.includes(banco)
  )));
  const datos = JSON.stringify({ libro_id: libroId, ...(sujetoId ? { sujeto_id: sujetoId } : {}), destinos: destinosEnvio });
  const cambiarDestino = (canal: string, banco: string) => {
    setDestinos((actuales) => ({ ...actuales, [canal]: banco }));
    setModificado(true);
  };

  return (
    <form action={enviar}>
      <CamposActivos>
      <input type="hidden" name="clave_idempotencia" value={claveInicial} />
      <input type="hidden" name="datos" value={datos} />
      <input type="hidden" name="servicios" value={esServicios ? 'si' : 'no'} />
      {avisos.length > 0 && <div className="mapa-avisos">{avisos.map((aviso) => <p className="aviso" key={aviso}>{aviso}</p>)}</div>}
      {estructura.locales.cantidad > 1 && (
        <p className="aviso" style={{ marginBlockEnd: 'var(--space-4)' }}>
          Varios locales llega después: por ahora el mapa no multiplica los controles por local.
        </p>
      )}
      <div className="mapa-grid">
        <div>
          {caminos.length === 0 && (
            <section className="tarjeta mapa-vacio" aria-labelledby="mapa-vacio-titulo">
              <h2 id="mapa-vacio-titulo">Todavía no elegiste por dónde te pagan.</h2>
              <p className="ayuda">
                Volvé al paso anterior y marcá al menos una forma de cobro. Con eso dibujamos el mapa.{' '}
                <Link className="enlace" href={rutaEstructura}>Cambiá tus respuestas</Link>.
              </p>
            </section>
          )}
          {numerados.map((camino) => (
            <section className="camino" key={camino.canal} aria-labelledby={`camino-${camino.canal}`}>
              <div className="camino-cabecera">
                <h2 id={`camino-${camino.canal}`}>{camino.nombre}</h2>
                {estructura.bancos.length >= 2 && aceptaBancoDestino(camino.canal) && (
                  <label className="mapa-destino">
                    <span>Acredita en</span>
                    <select aria-label={`Banco destino para ${camino.nombre}`} value={destinos[camino.canal] ?? estructura.bancos[0] ?? ''}
                      onChange={(evento) => cambiarDestino(camino.canal, evento.target.value)}>
                      {estructura.bancos.map((banco) => <option key={banco} value={banco}>{banco}</option>)}
                    </select>
                  </label>
                )}
              </div>
              <div className="cadena">
                {camino.filas.map(({ nodo, flecha }, indiceFila) => (
                  <Fragment key={`${camino.canal}-${indiceFila}`}>
                    <div className={`nodo${indiceFila === 0 ? ' origen' : ''}`}>
                      <strong>{nodo.nombre}</strong>
                      {nodo.cuenta_codigo && (
                        <span className="cuenta">{nodo.cuenta_codigo}{nodo.cuenta_nombre ? ` · ${nodo.cuenta_nombre}` : ''}</span>
                      )}
                    </div>
                    {flecha && (
                      <div className="flecha" aria-label={`Control ${flecha.numero}: ${flecha.titulo}`}>
                        <span className="n" aria-hidden="true">{flecha.numero}</span>
                        <span className="linea" aria-hidden="true" />
                        <span className="que">{etiquetaDeFlecha(flecha.titulo)}</span>
                      </div>
                    )}
                  </Fragment>
                ))}
              </div>
            </section>
          ))}
          {anotados.length > 0 && (
            <section className="tarjeta mapa-anotados" aria-labelledby="mapa-anotados-titulo">
              <h2 id="mapa-anotados-titulo">Anotado · llega después</h2>
              <p className="ayuda">{anotados.join(', ')}. No suma controles por ahora.</p>
            </section>
          )}
        </div>
        <aside className="controles tarjeta" aria-labelledby="mapa-controles-titulo">
          <div className="mapa-resumen">
            <span className="mapa-kpi">{cantidad}</span>
            <span className="ayuda">{cantidad === 1 ? 'control en tu cierre' : 'controles en tu cierre'}</span>
          </div>
          <h2 id="mapa-controles-titulo" className="solo-lectores">Controles</h2>
          <ol>
            {controles.map((control) => (
              <li key={control.id}>
                <span className="n" aria-hidden="true">{control.numero}</span>
                <div>
                  <span className="ayuda">{control.titulo}</span>
                  <span className="cuando">{control.cuando}</span>
                </div>
              </li>
            ))}
          </ol>
          <p className="ayuda">Los controles se van prendiendo a medida que conectamos cada fuente: la caja con Fudo primero, y los bancos y billeteras después.</p>
        </aside>
      </div>
      <p className="ayuda" style={{ marginBlockStart: 'var(--space-6)' }}>
        Lo que sale (proveedores, sueldos, tarjetas, préstamos) se suma al mapa cuando cargues esos pagos.{' '}
        ¿Falta un camino o sobra uno? <Link className="enlace" href={rutaEstructura}>Cambiá tus respuestas</Link>.
      </p>
      <Errores mensajes={estado.errores} />
      <div className="acciones">
        <Link className="boton boton--secundario" href={rutaEstructura}>Volver</Link>
        <button className="boton boton--fuego" type="submit" disabled={pendiente}>{pendiente ? 'Guardando…' : 'Está bien, seguir'}</button>
      </div>
      </CamposActivos>
    </form>
  );
}
