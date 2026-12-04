import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../disposicion';
import { VistaDeSesion } from '../historial';
import { leerCuestionario, rutaDelPaso } from './cuestionario';

const momentos = [
  { titulo: 'Quién sos', texto: 'Tu nombre y si querés llevar tus finanzas personales.' },
  { titulo: 'Tu negocio', texto: 'Punto de venta, bancos y por dónde cobrás.' },
  { titulo: 'Tu mapa', texto: 'Por dónde entra la plata y qué se controla en cada paso.' },
  { titulo: 'Tu primer día', texto: 'Desde qué fecha arrancás y con qué saldos.' },
];

export default async function Bienvenida() {
  const { cuestionario } = await leerCuestionario();
  if (cuestionario.sujeto) redirect(cuestionario.siguiente_paso === 'estructura' ? '/empezar/estructura' : '/empezar/resumen');
  const siguiente = cuestionario.siguiente_paso ? rutaDelPaso[cuestionario.siguiente_paso] : null;
  const empezado = cuestionario.nombre !== null;
  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <section className="foto" aria-label="Bienvenida">
          <h1 className="display">Armemos tu finperz.</h1>
          <p className="bajada">
            Te hacemos unas preguntas cortas. Con eso dejamos listo tu libro, dibujamos por dónde entra tu plata y abrimos el
            primer mes. Te lleva menos de media hora y podés cambiar todo después.
          </p>
          <p className="foto-nota">
            Foto B&amp;N surrealista · placeholder. Encuadre horizontal, sujeto a la derecha y vacío a la izquierda para el título.
            Falta una imagen propia o con licencia libre.
          </p>
        </section>
        <ol className="momentos">
          {momentos.map((momento) => (
            <li key={momento.titulo}><h2>{momento.titulo}</h2><p>{momento.texto}</p></li>
          ))}
        </ol>
        <Link className="boton boton--fuego" href={empezado ? siguiente ?? '/empezar/resumen' : '/empezar/vos'}>
          {!empezado ? 'Empezar' : siguiente ? 'Seguir' : 'Ver tus respuestas'}
        </Link>
      </VistaDeSesion>
    </Disposicion>
  );
}
