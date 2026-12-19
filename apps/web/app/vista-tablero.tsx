import Link from 'next/link';
import { BLOQUES_INICIO, type ActorOperacion } from '@finperz/motor';
import type { ReactNode } from 'react';
import { EnlaceBandeja } from './bandeja/enlace';
import { Disposicion } from './disposicion';
import { VistaDeSesion } from './historial';
import { InicioModular } from './inicio/vista-inicio';
import { enArgentino, type Tablero } from './tablero';

function Salir() {
  return (
    <form method="post" action="/acceso/salir" className="salir">
      <button className="boton boton--secundario boton--chico">Salir</button>
    </form>
  );
}

function Foto({ etiqueta, titulo, children }: { etiqueta: string; titulo: string; children?: ReactNode }) {
  return (
    <section className="foto" aria-label="Tablero">
      <p className="etiqueta">/ {etiqueta} :</p>
      <h1 className="display">{titulo}</h1>
      <p className="foto-nota">
        Foto B&amp;N surrealista · placeholder. Encuadre horizontal, sujeto a la derecha y vacío a la izquierda para el título.
        Falta una imagen propia o con licencia libre.
      </p>
      {children}
    </section>
  );
}

// Tablero de quien respondió «No» al negocio: no hay mapa, stock ni apertura.
export function TableroSinNegocio({ nombre, llevaFinanzasPersonales }: { nombre: string; llevaFinanzasPersonales: boolean }) {
  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Foto etiqueta={nombre} titulo="Guardamos tus respuestas." />
        <div className="bloque-tinta">
          <ul className="hecho-lista">
            <li><span>{llevaFinanzasPersonales ? 'Tus cuentas personales quedaron anotadas.' : 'No cargaste cuentas: podés hacerlo cuando quieras.'}</span></li>
            <li><span>En esta versión finperz lleva el libro del negocio. Te avisamos cuando llegue el libro personal.</span></li>
          </ul>
          <div className="acciones acciones--tinta">
            <Link className="boton boton--secundario" href="/empezar/negocio">Tengo un negocio: cargarlo</Link>
          </div>
        </div>
        <Salir />
      </VistaDeSesion>
    </Disposicion>
  );
}

type NegocioOpcion = { id: string; nombre: string };

function SelectorNegocios({ negocios, activoId }: { negocios: NegocioOpcion[]; activoId: string }) {
  if (negocios.length <= 1) return null;
  return (
    <nav className="acciones" aria-label="Elegir negocio">
      {negocios.map((item) => (
        <Link
          key={item.id}
          href={`/?sujeto=${encodeURIComponent(item.id)}`}
          className={item.id === activoId ? 'boton boton--fuego boton--chico' : 'boton boton--secundario boton--chico'}
          aria-current={item.id === activoId ? 'page' : undefined}
        >
          {item.nombre}
        </Link>
      ))}
    </nav>
  );
}

export function TableroVacio({ persona, tablero }: { persona: ActorOperacion; tablero: Tablero }) {
  const { sujetoId, libroId, negocio, negocios, abierto, esDueno, apruebaCierre } = tablero;
  if (!abierto) {
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <SelectorNegocios negocios={negocios} activoId={sujetoId} />
          <Foto etiqueta={negocio} titulo="Este libro todavía no se abrió." />
          <nav className="acciones" aria-label="Menú del negocio">
            <EnlaceBandeja persona={persona} libroId={libroId} />
            <Link className="boton boton--secundario" href={`/movimientos?libro=${encodeURIComponent(libroId)}`}>
              Movimientos
            </Link>
            <Link className="boton boton--secundario" href={`/mayor?libro=${encodeURIComponent(libroId)}`}>
              Mayor
            </Link>
            <Link className="boton boton--secundario" href={`/resultado?libro=${encodeURIComponent(libroId)}`}>
              Resultado
            </Link>
            <Link className="boton boton--secundario" href={`/importar/fudo?libro=${encodeURIComponent(libroId)}`}>
              Importar Fudo
            </Link>
            <Link className="boton boton--secundario" href={`/configuracion/medios-pago?libro=${encodeURIComponent(libroId)}`}>
              Medios de pago
            </Link>
            {esDueno && (
              <Link className="boton boton--secundario" href={`/configuracion/cuentas/nueva?libro=${encodeURIComponent(libroId)}`}>
                Nueva cuenta
              </Link>
            )}
          </nav>
          <Salir />
        </VistaDeSesion>
      </Disposicion>
    );
  }
  if (tablero.mostrarInicioModular && tablero.inicio) {
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <SelectorNegocios negocios={negocios} activoId={sujetoId} />
          <nav className="acciones bandeja-menu" aria-label="Menú del negocio">
            <Link className="boton boton--secundario" href={`/?sujeto=${encodeURIComponent(sujetoId)}`} aria-current="page">
              Inicio
            </Link>
            <EnlaceBandeja persona={persona} libroId={libroId} />
            <Link className="boton boton--secundario" href={`/movimientos?libro=${encodeURIComponent(libroId)}`}>
              Movimientos
            </Link>
            <Link className="boton boton--secundario" href={`/mayor?libro=${encodeURIComponent(libroId)}&mes=${encodeURIComponent(tablero.inicio.mes)}`}>
              Mayor
            </Link>
            <Link className="boton boton--secundario" href={`/resultado?libro=${encodeURIComponent(libroId)}&mes=${encodeURIComponent(tablero.inicio.mes)}`}>
              Resultado
            </Link>
            <Link className="boton boton--secundario" href={`/importar/fudo?libro=${encodeURIComponent(libroId)}`}>
              Importar Fudo
            </Link>
            <Link className="boton boton--secundario" href={`/configuracion/medios-pago?libro=${encodeURIComponent(libroId)}`}>
              Medios de pago
            </Link>
            {esDueno && (
              <Link className="boton boton--secundario" href={`/configuracion/cuentas/nueva?libro=${encodeURIComponent(libroId)}`}>
                Nueva cuenta
              </Link>
            )}
            <Link className="boton boton--secundario" href={`/cierre?${new URLSearchParams({ libro: libroId, mes: tablero.inicio.mes })}`}>
              Cierre del mes
            </Link>
            <Link className="boton boton--secundario" href={`/arqueo?${new URLSearchParams({ libro: libroId, mes: tablero.inicio.mes })}`}>
              Arqueos de caja
            </Link>
          </nav>
          <InicioModular
            inicio={tablero.inicio}
            catalogo={BLOQUES_INICIO}
            sujetoId={sujetoId}
            negocio={negocio}
            esDueno={esDueno}
            apruebaCierre={apruebaCierre}
          />
          <Salir />
        </VistaDeSesion>
      </Disposicion>
    );
  }
  const { controles, fechaDeArranque, mes, pendientes } = tablero;
  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Foto etiqueta={negocio} titulo="Todavía no abriste ningún mes. Arrancá por el primero." />
        {!esDueno && (
          <p className="aviso" role="note">
            {apruebaCierre
              ? `Entraste como profesional de ${negocio}: ves todo y podés aprobar el cierre del mes con tu segundo factor.`
              : `Entraste como profesional de ${negocio}: ves todo, pero no podés aprobar el cierre del mes.`}
          </p>
        )}
        <div className="bloque-tinta">
          <ul className="hecho-lista" aria-label="Lo que ya está armado y lo que falta">
            <li><span>El libro arranca el {enArgentino(fechaDeArranque)}, con la apertura cuadrada.</span></li>
            <li><span>{controles === 1 ? '1 control armado' : `${controles} controles armados`} a partir de tu mapa.</span></li>
            {pendientes.map((pendiente) => (
              <li key={pendiente.codigo} data-pendiente={pendiente.codigo}>
                <span>
                  {pendiente.texto}
                  {pendiente.enlace && <>{' '}<Link className="enlace enlace--tinta" href={pendiente.enlace.ruta}>{pendiente.enlace.texto}</Link></>}
                </span>
              </li>
            ))}
          </ul>
          {esDueno && (
            <div className="acciones acciones--tinta">
              <button className="boton boton--fuego" disabled aria-describedby="abrir-mes-ayuda">Abrir {mes}</button>
              <p className="ayuda ayuda--tinta" id="abrir-mes-ayuda">Abrir el mes llega con el próximo recorrido: la caja.</p>
            </div>
          )}
        </div>
        <SelectorNegocios negocios={negocios} activoId={sujetoId} />
        <nav className="acciones" aria-label="Menú del negocio">
          <EnlaceBandeja persona={persona} libroId={libroId} />
          <Link className="boton boton--secundario" href={`/movimientos?libro=${encodeURIComponent(libroId)}`}>
            Movimientos
          </Link>
          <Link className="boton boton--secundario" href={`/mayor?libro=${encodeURIComponent(libroId)}`}>
            Mayor
          </Link>
          <Link className="boton boton--secundario" href={`/resultado?libro=${encodeURIComponent(libroId)}`}>
            Resultado
          </Link>
          <Link className="boton boton--secundario" href={`/importar/fudo?libro=${encodeURIComponent(libroId)}`}>
            Importar Fudo
          </Link>
          <Link className="boton boton--secundario" href={`/configuracion/medios-pago?libro=${encodeURIComponent(libroId)}`}>
            Medios de pago
          </Link>
          {esDueno && (
            <Link className="boton boton--secundario" href={`/configuracion/cuentas/nueva?libro=${encodeURIComponent(libroId)}`}>
              Nueva cuenta
            </Link>
          )}
          <Link className="boton boton--secundario" href={`/cierre?${new URLSearchParams({ libro: libroId, mes: fechaDeArranque.slice(0, 7) })}`}>
            Cierre del mes
          </Link>
          <Link className="boton boton--secundario" href={`/arqueo?${new URLSearchParams({ libro: libroId, mes: fechaDeArranque.slice(0, 7) })}`}>
            Arqueos de caja
          </Link>
        </nav>
        <Salir />
      </VistaDeSesion>
    </Disposicion>
  );
}
