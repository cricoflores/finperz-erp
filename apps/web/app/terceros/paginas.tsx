import {
  consultarAsiento, consultarPermiso, consultarTercero, consultarTipoMovimientoTercero, ErrorOperacion, esErrorObjetoFaltanteDb,
  listarOpcionesMovimientoTercero, listarTerceros, type ActorOperacion,
} from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { VistaDeSesion } from '../historial';
import { hoyArgentino } from '../formato-dinero';
import { resolverLibroActivo, type LibroActivo } from '../libro-actual';
import { AltaDeTercero } from './alta';
import { FichaDeTercero } from './ficha';
import { ListaDeTerceros } from './lista';
import { MovimientoDeTercero } from './movimiento';
import type { TipoMovimiento } from './saldo-fecha';
import { avisoRegistrado, enlaceTercero, textos, textosMovimiento, type Rol } from './textos';
import './estilos-terceros.css';

export type Busqueda = Promise<{ libro?: string; registrado?: string }>;
export type PaginaDeUno = { params: Promise<{ id: string }>; searchParams: Busqueda };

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
    const [lista, opciones] = await Promise.all([
      listarTerceros(persona, libro.libroId, rol), rol === 'proveedor' ? listarOpcionesMovimientoTercero(persona, libro.libroId) : null,
    ]);
    return <AltaDeTercero key={`${rol}:${libro.libroId}`} rol={rol} libro={libro.libroId} general={lista.cuenta_general} cuentas={opciones?.cuentas_egreso ?? []} />;
  });
}

/** Un permiso o un registro que no está es una respuesta posible; cualquier otro error sigue su camino. */
const siSePuede = <T,>(pedido: Promise<T>, ...esperados: ErrorOperacion['codigo'][]) => pedido.catch((error: unknown) => {
  if (error instanceof ErrorOperacion && esperados.includes(error.codigo)) return null;
  throw error;
});

/** La ficha pedida y si esta persona puede asentar; o el aviso de que no está, para mostrar en su lugar. */
async function leerFicha(rol: Rol, persona: ActorOperacion, libro: LibroActivo, id: string) {
  const ficha = await siSePuede(consultarTercero(persona, libro.libroId, id), 'no_encontrado', 'entrada');
  if (!ficha) {
    return { falta: <Aviso titulo={`No encontramos ese ${textos[rol].singular}`} texto="Puede ser de otro negocio o el enlace está incompleto."
      ruta={enlaceTercero(rol, libro.libroId)} enlace={`Volver a ${textos[rol].plural}`} /> };
  }
  if (ficha.rol !== rol) redirect(enlaceTercero(ficha.rol, libro.libroId, id));
  return { ficha, puedeAsentar: Boolean(await siSePuede(consultarPermiso(persona, libro.sujetoId, 'confirmar_propuestas'), 'prohibido')) };
}

export function PaginaFicha({ rol, params, searchParams }: { rol: Rol } & PaginaDeUno) {
  return conLibro(searchParams, async (persona, libro) => {
    const { ficha, puedeAsentar, falta } = await leerFicha(rol, persona, libro, (await params).id);
    if (!ficha) return falta;
    const { registrado } = await searchParams;
    // El enlace solo dice qué asiento mirar. Si no se comprueba que es un movimiento de esta ficha, no se anuncia nada.
    const tipo = registrado ? await siSePuede(consultarTipoMovimientoTercero(persona, libro.libroId, ficha.id, registrado), 'entrada') : null;
    const asiento = registrado && tipo ? await siSePuede(consultarAsiento(persona, registrado), 'no_encontrado') : null;
    const otra = asiento?.renglones.find((r) => r.cuenta_id !== ficha.cuenta_id);
    const cajaAdmin = otra?.rol === 'caja_admin' ? (await listarOpcionesMovimientoTercero(persona, libro.libroId)).caja_admin?.saldo_centavos : null;
    return <FichaDeTercero ficha={ficha} esDueno={libro.esDueno} puedeAsentar={puedeAsentar}
      registrado={tipo && asiento && avisoRegistrado(ficha, tipo, asiento, cajaAdmin)} />;
  });
}

export function PaginaMovimiento({ tipo, params, searchParams }: { tipo: TipoMovimiento } & PaginaDeUno) {
  const rol: Rol = tipo === 'cobro' ? 'cliente' : 'proveedor';
  return conLibro(searchParams, async (persona, libro) => {
    const { ficha, puedeAsentar, falta } = await leerFicha(rol, persona, libro, (await params).id);
    if (!ficha) return falta;
    const volver = { ruta: enlaceTercero(rol, libro.libroId, ficha.id), enlace: `Volver a la ficha de ${ficha.nombre}` };
    if (!puedeAsentar) return <Aviso titulo="Solo lectura" texto="No tenés permiso para registrar movimientos en este negocio. Vos podés consultarlos." {...volver} />;
    if (!ficha.activa) return <Aviso titulo={textosMovimiento[tipo].titulo} texto={`${ficha.nombre} está desactivado. Para registrar movimientos, primero hay que reactivarlo desde su ficha.`} {...volver} />;
    const { id, nombre, saldo_centavos, movimientos } = ficha;
    return <MovimientoDeTercero key={`${tipo}:${id}`} tipo={tipo} libro={libro.libroId} hoy={hoyArgentino()} habitual={ficha.cuenta_compra_habitual_id}
      opciones={await listarOpcionesMovimientoTercero(persona, libro.libroId)}
      cuenta={{ id, rol, nombre, saldo_centavos, movimientos: movimientos.map(({ fecha, importe_centavos }) => ({ fecha, importe_centavos })) }} />;
  });
}
