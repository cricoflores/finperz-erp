import { consultarTercero, ErrorOperacion, esErrorObjetoFaltanteDb, listarCuentas, listarTerceros, type ActorOperacion } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo, type LibroActivo } from '../libro-actual';
import { AltaDeTercero } from './alta';
import { FichaDeTercero } from './ficha';
import { ListaDeTerceros } from './lista';
import { enlaceTercero, textos, type Rol } from './textos';
import './estilos-terceros.css';

export type Busqueda = Promise<{ libro?: string }>;

function Aviso({ titulo, texto, ruta, enlace }: { titulo: string; texto: string; ruta: string; enlace: string }) {
  return (
    <section className="tarjeta terceros-vacio">
      <h1>{titulo}</h1>
      <p>{texto}</p>
      <Link className="boton boton--secundario boton--chico" href={ruta}>{enlace}</Link>
    </section>
  );
}

async function conLibro(searchParams: Busqueda, contenido: (persona: ActorOperacion, libro: LibroActivo) => Promise<ReactNode>) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libro = await resolverLibroActivo(persona, (await searchParams).libro);
  if (!libro) redirect('/');
  let vista: ReactNode;
  try {
    vista = await contenido(persona, libro);
  } catch (error) {
    // Solo si falta la migración; permisos, conexión y redirecciones siguen su camino.
    if (!esErrorObjetoFaltanteDb(error)) throw error;
    vista = <Aviso titulo="Clientes y proveedores" ruta={`/?sujeto=${encodeURIComponent(libro.sujetoId)}`} enlace="Volver al Inicio"
      texto="Clientes y proveedores todavía no está habilitado en esta base de pruebas: falta aplicar la actualización de la base de datos." />;
  }
  return (
    <DisposicionLibro persona={persona} libroId={libro.libroId} sujetoId={libro.sujetoId}>
      <VistaDeSesion>{vista}</VistaDeSesion>
    </DisposicionLibro>
  );
}

export function PaginaLista({ rol, searchParams }: { rol: Rol; searchParams: Busqueda }) {
  return conLibro(searchParams, async (persona, libro) =>
    <ListaDeTerceros key={rol} lista={await listarTerceros(persona, libro.libroId, rol)} negocio={libro.negocio} esDueno={libro.esDueno} />);
}

export function PaginaAlta({ rol, searchParams }: { rol: Rol; searchParams: Busqueda }) {
  return conLibro(searchParams, async (persona, libro) => {
    const { plural } = textos[rol];
    if (!libro.esDueno) {
      return <Aviso titulo="Solo lectura" texto={`Solo la persona dueña del negocio puede cargar ${plural}. Vos podés consultarlos.`}
        ruta={enlaceTercero(rol, libro.libroId)} enlace={`Volver a ${plural}`} />;
    }
    const [lista, cuentas] = await Promise.all([
      listarTerceros(persona, libro.libroId, rol), rol === 'proveedor' ? listarCuentas(persona, libro.libroId) : [],
    ]);
    // Lo que se puede comprar sin pagar: egresos activos, en pesos e imputables. El stock es activo y queda afuera.
    const habituales = cuentas.filter((c) => c.tipo === 'egreso' && c.moneda === 'ARS' && c.imputable && c.activa)
      .map(({ id, codigo, nombre }) => ({ id, codigo, nombre }));
    return <AltaDeTercero key={`${rol}:${libro.libroId}`} rol={rol} libro={libro.libroId} general={lista.cuenta_general} cuentas={habituales} />;
  });
}

export function PaginaFicha({ rol, params, searchParams }: { rol: Rol; params: Promise<{ id: string }>; searchParams: Busqueda }) {
  return conLibro(searchParams, async (persona, libro) => {
    const { id } = await params;
    const ficha = await consultarTercero(persona, libro.libroId, id).catch((error: unknown) => {
      if (error instanceof ErrorOperacion && (error.codigo === 'no_encontrado' || error.codigo === 'entrada')) return null;
      throw error;
    });
    if (!ficha) {
      return <Aviso titulo={`No encontramos ese ${textos[rol].singular}`} texto="Puede ser de otro negocio o el enlace está incompleto."
        ruta={enlaceTercero(rol, libro.libroId)} enlace={`Volver a ${textos[rol].plural}`} />;
    }
    if (ficha.rol !== rol) redirect(enlaceTercero(ficha.rol, libro.libroId, id));
    return <FichaDeTercero ficha={ficha} esDueno={libro.esDueno} />;
  });
}
