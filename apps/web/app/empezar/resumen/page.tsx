import { consultarApertura, consultarEstructura, consultarMapaCobro, consultarSujeto } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario, rutaDelPaso } from '../cuestionario';
import { formatearCuit } from '../cuit';
import { type CuentaMixta, type EstructuraGuardada } from '../estructura/formulario';
import { Pasos } from '../pasos';

const formas: Record<string, string> = {
  persona_humana: 'A mi nombre', sociedad_de_hecho: 'Sociedad de hecho', sas: 'SAS', srl: 'SRL', sa: 'SA', sau: 'SAU', otra: 'Otra sociedad',
};
const tipos: Record<string, string> = { gastronomia: 'Gastronomía', comercio: 'Comercio', servicios: 'Servicios', otro: 'Otro' };
const condiciones: Record<string, string> = { monotributo: 'Monotributo', responsable_inscripto: 'Responsable inscripto', exento: 'Exento' };
const repartos: Record<string, string> = { ventas: 'según ventas', iguales: 'en partes iguales', fijo: 'porcentaje fijo' };
const puntosDeVenta: Record<string, string> = { fudo: 'Fudo', cucina: 'Cucina', maxirest: 'Maxirest', otro: 'Otro' };
const nombresCobros: Record<string, string> = {
  efectivo: 'Efectivo', transferencia: 'Transferencia', mercado_pago_qr: 'Mercado Pago QR',
  mercado_pago_point: 'Mercado Pago Point', payway: 'Payway', getnet: 'Getnet', nave: 'Nave',
};
const nombresEcommerce: Record<string, string> = {
  empretienda: 'Empretienda', tiendanube: 'Tiendanube', wix: 'Wix', mercado_libre: 'Mercado Libre', shopify: 'Shopify',
};
const nombresDelivery: Record<string, string> = {
  rappi: 'Rappi', pedidosya: 'PedidosYa', mercado_pago_delivery: 'Mercado Pago Delivery', uber_eats: 'Uber Eats', glovo: 'Glovo',
};
function nombreDelivery(codigo: string) {
  return nombresDelivery[codigo] ?? codigo.replaceAll('_', ' ');
}

type VistaEstructura = {
  estructura: EstructuraGuardada | null;
  cuentas: (CuentaMixta & { uso_mixto: boolean })[];
  fuente_ventas: 'fudo' | 'venta_manual' | null;
  ecommerce_anotado: string[];
  canales_del_mapa: { cobros: string[]; delivery: string[] };
  delivery_anotado: string[];
  avisos: string[];
};

export default async function Resumen() {
  const { persona, cuestionario: c } = await leerCuestionario();
  if (!c.negocio) redirect(c.siguiente_paso ? rutaDelPaso[c.siguiente_paso] : '/empezar');
  const sujeto = c.sujeto;
  const estructura = sujeto
    ? (await consultarEstructura(persona, sujeto.id)) as unknown as VistaEstructura
    : null;
  const estructuraGuardada = estructura?.estructura ?? null;
  let libroAbierto = false;
  let mapaGuardado = false;
  if (sujeto) {
    const detallePrincipal = (await consultarSujeto(persona, sujeto.id, null)) as unknown as { libros?: { id: string }[] };
    const libroId = detallePrincipal.libros?.[0]?.id;
    if (libroId) {
      const [apertura, mapa] = await Promise.all([
        consultarApertura(persona, libroId) as Promise<{ abierto?: boolean }>,
        consultarMapaCobro(persona, libroId) as Promise<{ caminos?: unknown[] }>,
      ]);
      libroAbierto = Boolean(apertura.abierto);
      mapaGuardado = (mapa.caminos?.length ?? 0) > 0;
    }
  }
  const avisos = [...(c.avisos ?? []), ...(estructura?.avisos ?? [])];
  const otros = await Promise.all(
    (c.otros_negocios ?? []).map(async (otro) => {
      const detalle = (await consultarSujeto(persona, otro.sujeto_id, null)) as unknown as {
        cuit: string | null; condicion_fiscal: { condicion: string } | null;
      };
      return { ...otro, faltanDatosFiscales: detalle.cuit === null || detalle.condicion_fiscal === null };
    }),
  );

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Pasos hechos={estructuraGuardada ? (mapaGuardado ? 5 : 4) : 3} />
        <p className="etiqueta">Resumen</p>
        <h1 className="titulo">{sujeto ? 'Guardamos tus respuestas y armamos tu base.' : 'Guardamos tus respuestas.'}</h1>
        <dl className="resumen">
          <div><dt>Nombre</dt><dd>{c.nombre}</dd></div>
          <div><dt>Profesionales invitados</dt><dd>{c.profesionales.length ? c.profesionales.map((p) => p.correo).join(', ') : 'Ninguno por ahora'}</dd></div>
          <div><dt>Finanzas personales</dt><dd>{c.finanzas?.lleva_finanzas_personales ? 'Sí' : 'Por ahora no'}</dd></div>
          {sujeto ? (
            <>
              <div><dt>Negocio</dt><dd>{sujeto.nombre}</dd></div>
              <div><dt>Tipo de negocio</dt><dd>{sujeto.tipo_negocio ? tipos[sujeto.tipo_negocio] ?? sujeto.tipo_negocio : '—'}</dd></div>
              <div><dt>Cómo está armado</dt><dd>{sujeto.forma ? formas[sujeto.forma] ?? sujeto.forma : '—'}</dd></div>
              {sujeto.socios.length > 0 && <div><dt>Socios</dt><dd>{sujeto.socios.length}</dd></div>}
              {sujeto.personas_que_retiran.length > 0 && (
                <div><dt>Otras personas que retiran</dt><dd>{sujeto.personas_que_retiran.map((p) => p.nombre).join(', ')}</dd></div>
              )}
              {sujeto.cuit && <div><dt>CUIT</dt><dd className="monto">{formatearCuit(sujeto.cuit)}</dd></div>}
              {sujeto.condicion && (
                <div><dt>Condición en IVA</dt><dd>{condiciones[sujeto.condicion] ?? sujeto.condicion}{sujeto.categoria ? `, categoría ${sujeto.categoria}` : ''}</dd></div>
              )}
              {sujeto.uso_mixto.length > 0 && <div><dt>Uso mixto</dt><dd>{sujeto.uso_mixto.map((u) => u.nombre).join(', ')}</dd></div>}
              {estructuraGuardada && (
                <>
                  <div>
                    <dt>Locales</dt>
                    <dd>
                      {estructuraGuardada.locales.cantidad === 0
                        ? 'Sin local'
                        : estructuraGuardada.locales.cantidad === 1
                          ? '1 local'
                          : `${estructuraGuardada.locales.cantidad} locales (${estructuraGuardada.locales.detalle.map((d) => d.nombre).join(', ')} · reparto ${repartos[estructuraGuardada.locales.reparto ?? 'ventas'] ?? estructuraGuardada.locales.reparto})`}
                    </dd>
                  </div>
                  <div>
                    <dt>Punto de venta</dt>
                    <dd>
                      {estructuraGuardada.punto_venta
                        ? `${puntosDeVenta[estructuraGuardada.punto_venta] ?? estructuraGuardada.punto_venta} (${estructura?.fuente_ventas === 'fudo' ? 'fuente del mapa' : 'venta cargada a mano'})`
                        : 'Venta cargada a mano'}
                      {estructuraGuardada.quiere_probar_punto_venta ? ' · anotado para probar el punto de venta de finperz' : ''}
                    </dd>
                  </div>
                  {estructura && estructura.cuentas.length > 0 && (
                    <div>
                      <dt>Cuentas del negocio</dt>
                      <dd>{estructura.cuentas.map((cuenta) => (cuenta.uso_mixto ? `${cuenta.nombre} (uso mixto)` : cuenta.nombre)).join(', ')}</dd>
                    </div>
                  )}
                  {estructura && estructura.canales_del_mapa.cobros.length > 0 && (
                    <div>
                      <dt>Por dónde cobrás</dt>
                      <dd>{estructura.canales_del_mapa.cobros.map((codigo) => nombresCobros[codigo] ?? codigo).join(', ')}</dd>
                    </div>
                  )}
                  {estructura && estructura.ecommerce_anotado.length > 0 && (
                    <div>
                      <dt>E-commerce</dt>
                      <dd>{estructura.ecommerce_anotado.map((codigo) => nombresEcommerce[codigo] ?? codigo).join(', ')} (anotado, llega después)</dd>
                    </div>
                  )}
                  {estructura && (estructura.canales_del_mapa.delivery.length > 0 || estructura.delivery_anotado.length > 0) && (
                    <div>
                      <dt>Delivery</dt>
                      <dd>
                        {[
                          ...estructura.canales_del_mapa.delivery.map(nombreDelivery),
                          ...estructura.delivery_anotado.map((codigo) => `${nombreDelivery(codigo)} (anotado, llega después)`),
                        ].join(', ')}
                      </dd>
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <div><dt>Negocio</dt><dd>No lo llevás por ahora</dd></div>
          )}
        </dl>
        {!sujeto && <p className="aviso">Como no llevás un negocio, no armamos mapa, stock ni apertura.</p>}
        {avisos.map((aviso) => <p className="aviso" key={aviso}>{aviso}</p>)}
        {c.pendientes.length > 0 && (
          <section aria-label="Pendientes">
            <h2 className="subtitulo">Pendientes</h2>
            <ul className="pendientes">
              {c.pendientes.map((p) => (
                <li key={p.codigo}>
                  {p.texto}
                  {p.codigo === 'datos_fiscales' && sujeto && (
                    <> · <Link className="enlace" href="/empezar/datos-fiscales">Completar datos fiscales</Link></>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {otros.length > 0 && (
          <section aria-label="Otras empresas">
            <h2 className="subtitulo">Otras empresas</h2>
            <ul className="pendientes">
              {otros.map((otro) => (
                <li key={otro.sujeto_id}>
                  <strong>{otro.nombre}</strong>
                  {otro.siguiente_paso === 'negocio' && (
                    <> · Pendiente de configurar · <Link className="enlace" href={`/empezar/negocio?sujeto=${encodeURIComponent(otro.sujeto_id)}`}>Configurar ahora</Link></>
                  )}
                  {otro.siguiente_paso === 'estructura' && (
                    <> · Falta tu estructura · <Link className="enlace" href={`/empezar/estructura?sujeto=${encodeURIComponent(otro.sujeto_id)}`}>Cargar estructura</Link></>
                  )}
                  {otro.siguiente_paso === null && !otro.faltanDatosFiscales && (
                    <> · Configurada · <Link className="enlace" href={`/empezar/estructura?sujeto=${encodeURIComponent(otro.sujeto_id)}`}>Editar estructura</Link></>
                  )}
                  {otro.siguiente_paso !== 'negocio' && otro.faltanDatosFiscales && (
                    <>
                      {' · '}Faltan tus datos fiscales
                      {' · '}<Link className="enlace" href={`/empezar/datos-fiscales?sujeto=${encodeURIComponent(otro.sujeto_id)}`}>Completar datos fiscales</Link>
                      {otro.siguiente_paso === null && (
                        <> · <Link className="enlace" href={`/empezar/estructura?sujeto=${encodeURIComponent(otro.sujeto_id)}`}>Editar estructura</Link></>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="ayuda">
          {libroAbierto
            ? 'El paso 6 (tu stock inicial) llega en una próxima versión.'
            : !estructuraGuardada
              ? 'Completá tu estructura para armar tu mapa de cobros. El paso 6 (tu stock inicial) llega en una próxima versión.'
              : mapaGuardado
                ? 'Tu mapa de cobros está listo. Solo queda pendiente el paso 6 (tu stock inicial), que llega en una próxima versión. Ya podés cargar tu primer día y abrir el libro.'
                : 'El paso 5 (tu mapa de cobros) ya está disponible. El paso 6 (tu stock inicial) llega en una próxima versión.'}
        </p>
        <div className="acciones">
          {!sujeto && <Link className="boton boton--secundario" href="/empezar/negocio">Volver</Link>}
          {sujeto && (
            <Link className="boton boton--secundario" href="/empezar/estructura">
              {estructuraGuardada ? 'Editar tu estructura' : 'Cargar tu estructura'}
            </Link>
          )}
          {sujeto && estructuraGuardada && !libroAbierto ? (
            mapaGuardado ? (
              <Link className="boton boton--fuego" href="/empezar/primer-dia">Cargar tu primer día</Link>
            ) : (
              <Link className="boton boton--fuego" href="/empezar/mapa">Armar tu mapa</Link>
            )
          ) : (
            <Link className="boton boton--tinta" href="/">Ir al inicio</Link>
          )}
        </div>
      </VistaDeSesion>
    </Disposicion>
  );
}
