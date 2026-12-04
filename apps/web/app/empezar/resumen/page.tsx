import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario, rutaDelPaso } from '../cuestionario';
import { Pasos } from '../pasos';

const formas: Record<string, string> = {
  persona_humana: 'A mi nombre', sociedad_de_hecho: 'Sociedad de hecho', sas: 'SAS', srl: 'SRL', sa: 'SA', sau: 'SAU', otra: 'Otra sociedad',
};
const tipos: Record<string, string> = { gastronomia: 'Gastronomía', comercio: 'Comercio', servicios: 'Servicios', otro: 'Otro' };
const condiciones: Record<string, string> = { monotributo: 'Monotributo', responsable_inscripto: 'Responsable inscripto', exento: 'Exento' };

export default async function Resumen() {
  const { cuestionario: c } = await leerCuestionario();
  if (!c.negocio) redirect(c.siguiente_paso ? rutaDelPaso[c.siguiente_paso] : '/empezar');
  const sujeto = c.sujeto;
  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Pasos hechos={3} />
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
              {sujeto.cuit && <div><dt>CUIT</dt><dd className="monto">{sujeto.cuit}</dd></div>}
              {sujeto.condicion && (
                <div><dt>Condición en IVA</dt><dd>{condiciones[sujeto.condicion] ?? sujeto.condicion}{sujeto.categoria ? `, categoría ${sujeto.categoria}` : ''}</dd></div>
              )}
              {sujeto.uso_mixto.length > 0 && <div><dt>Uso mixto</dt><dd>{sujeto.uso_mixto.map((u) => u.nombre).join(', ')}</dd></div>}
            </>
          ) : (
            <div><dt>Negocio</dt><dd>No lo llevás por ahora</dd></div>
          )}
        </dl>
        {!sujeto && <p className="aviso">Como no llevás un negocio, no armamos mapa, stock ni apertura.</p>}
        {c.avisos?.map((aviso) => <p className="aviso" key={aviso}>{aviso}</p>)}
        {c.pendientes.length > 0 && (
          <section aria-label="Pendientes">
            <h2 className="subtitulo">Pendientes</h2>
            <ul className="pendientes">{c.pendientes.map((p) => <li key={p.codigo}>{p.texto}</li>)}</ul>
          </section>
        )}
        <p className="ayuda">Los pasos 4 a 7 (tu estructura, tu mapa, tu stock y tu primer día) llegan en las próximas versiones.</p>
        <div className="acciones">
          {!sujeto && <Link className="boton boton--secundario" href="/empezar/negocio">Volver</Link>}
          <Link className="boton boton--tinta" href="/">Ir al inicio</Link>
        </div>
      </VistaDeSesion>
    </Disposicion>
  );
}
